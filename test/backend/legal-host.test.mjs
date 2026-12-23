// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

// Isolated Host tests for GET /api/steam-achievements/legal.
// No real DSH page/plugin route, no engine invocation, no Steam access.
// Invalid-file cases run against a temporary copy; the real package is untouched.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, readFileSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { apply as applyOriginal } from '../../index.js'

const PLUGIN_DIR = fileURLToPath(new URL('../../', import.meta.url))
const INDEX_PATH = path.join(PLUGIN_DIR, 'index.js')
const LEGAL_PATH = path.join(PLUGIN_DIR, 'legal', 'legal.json')
const INDEX_SOURCE = readFileSync(INDEX_PATH, 'utf8')
const LEGAL_ROUTE = '/api/steam-achievements/legal'

function fakeBridge() {
  return {
    disposed: false,
    dispose() { this.disposed = true },
    async status() { return { ready: true, version: '1.6.9', engine: 'fake' } },
    async listApps() { return [] },
    async listAchievements() { return [] },
  }
}

async function makeTemp(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

async function mount(apply, dataDir) {
  const routes = new Map()
  const disposers = []
  const bridge = fakeBridge()
  const ctx = {
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    connection: {
      fetch: {
        register(definition) {
          assert.equal(routes.has(definition.path), false, `duplicate route ${definition.path}`)
          routes.set(definition.path, definition)
          return () => { routes.delete(definition.path) }
        },
      },
    },
  }
  Object.defineProperty(ctx, 'tools', { get() { throw new Error('Host plugin must not touch ctx.tools') } })
  apply(ctx, { bridge, dataDir })
  function close() {
    for (const dispose of disposers.reverse()) dispose()
    assert.equal(routes.size, 0, 'all routes disposed')
    assert.equal(bridge.disposed, true, 'bridge disposed')
  }
  return { routes, close }
}

async function get(routes, pathname) {
  const routePath = new URL(pathname, 'http://localhost').pathname
  const definition = routes.get(routePath)
  assert.ok(definition, `route registered: ${routePath}`)
  assert.equal(definition.methods.includes('GET'), true, `GET allowed on ${routePath}`)
  const response = await definition.fetch(new Request(`http://127.0.0.1:61668${pathname}`, { method: 'GET' }))
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* leave null */ }
  return { status: response.status, headers: response.headers, text, json }
}

test('Host registers the legal GET route and serves the bundled legal document verbatim', async (t) => {
  const dataDir = await makeTemp(t, 'dsh-steam-legal-host-')
  const legalBefore = statSync(LEGAL_PATH)
  const legalFilesBefore = readdirSync(path.dirname(LEGAL_PATH)).sort()
  const bundled = JSON.parse(readFileSync(LEGAL_PATH, 'utf8'))
  const { routes, close } = await mount(applyOriginal, dataDir)
  t.after(close)

  const definition = routes.get(LEGAL_ROUTE)
  assert.ok(definition, 'legal route exists')
  assert.deepEqual(definition.methods, ['GET'], 'legal route is read-only GET')
  assert.equal(definition.requestBody, 'buffered')
  assert.equal(routes.size, 10, 'nine previous routes + legal')
  assert.equal([...routes.values()].filter(def => def.methods.includes('POST')).length, 4, 'no new POST route')

  const first = await get(routes, LEGAL_ROUTE)
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(first.headers.get('cache-control'), 'no-store')
  assert.deepEqual(first.json, { ok: true, ...bundled })
  assert.equal(first.json.ok, true)
  assert.equal(typeof first.json.program, 'object')
  assert.equal(typeof first.json.documents, 'object')

  // Query strings are ignored: no caller-selected path, file or mode.
  for (const query of [
    '?path=../../package.json',
    '?file=/.env',
    '?appId=100&cmd=unlock',
    '?source=arbitrary',
  ]) {
    const probed = await get(routes, `${LEGAL_ROUTE}${query}`)
    assert.equal(probed.status, 200, query)
    assert.deepEqual(probed.json, first.json, query)
  }

  // The route only reads: source file, directory listing and timestamps stay put.
  const legalAfter = statSync(LEGAL_PATH)
  assert.equal(legalAfter.size, legalBefore.size)
  assert.equal(legalAfter.mtimeMs, legalBefore.mtimeMs)
  assert.deepEqual(readdirSync(path.dirname(LEGAL_PATH)).sort(), legalFilesBefore)
})

test('Host legal route source is read-only and path-fixed', () => {
  assert.equal(INDEX_SOURCE.includes("path: '/api/steam-achievements/legal'"), true)
  assert.equal(INDEX_SOURCE.includes("fileURLToPath(new URL('./legal/legal.json', import.meta.url))"), true)
  assert.equal(INDEX_SOURCE.includes('readFileSync(LEGAL_PATH'), true)
  assert.equal(/writeFile|appendFile|createWriteStream|renameSync|unlinkSync|mkdirSync/.test(INDEX_SOURCE), false, 'index.js must not write files')
  assert.equal((INDEX_SOURCE.match(/readFileSync\(/g) ?? []).length, 1, 'one read-only bundled-file read')
  const start = INDEX_SOURCE.indexOf("path: '/api/steam-achievements/legal'")
  const block = INDEX_SOURCE.slice(start, INDEX_SOURCE.indexOf('\n    },', start))
  assert.equal(/\brequest\b|searchParams|writeFile|appendFile/.test(block), false, 'legal route ignores request input and never writes')
  assert.equal(/postJson|['"]POST['"]/.test(block), false, 'legal route is GET only')
})

test('Host legal route fails closed with 500 when legal.json is missing or malformed, then caches parsed JSON', async (t) => {
  const tempRoot = await makeTemp(t, 'dsh-steam-legal-copy-')
  const pluginCopy = path.join(tempRoot, 'plugin')
  await fs.mkdir(path.join(pluginCopy, 'legal'), { recursive: true })
  for (const file of ['index.js', 'engine-bridge.mjs', 'manual-service.mjs', 'store.mjs']) {
    await fs.copyFile(path.join(PLUGIN_DIR, file), path.join(pluginCopy, file))
  }
  const copiedIndex = path.join(pluginCopy, 'index.js')
  const copiedLegal = path.join(pluginCopy, 'legal', 'legal.json')
  const { apply: applyCopy } = await import(pathToFileURL(copiedIndex).href)
  const { routes, close } = await mount(applyCopy, await makeTemp(t, 'dsh-steam-legal-data-'))
  t.after(close)

  // Missing file.
  let result = await get(routes, LEGAL_ROUTE)
  assert.equal(result.status, 500)
  assert.equal(result.json.ok, false)
  assert.equal(result.json.error.code, 'LEGAL_UNAVAILABLE')
  assert.equal(result.text.includes(pluginCopy.replace(/\\/g, '\\\\')), false, 'error does not leak filesystem paths')

  // Malformed JSON and wrong top-level shapes.
  for (const raw of [
    '{bad json',
    'null',
    '[]',
    '"text"',
    '{}',
    '{"program":{},"documents":[]}',
    '{"program":null,"documents":{}}',
    '{"program":{},"documents":"text"}',
    '{"program":[],"documents":{}}',
    '{"documents":{}}',
    '{"program":{}}',
  ]) {
    await fs.writeFile(copiedLegal, raw, 'utf8')
    result = await get(routes, LEGAL_ROUTE)
    assert.equal(result.status, 500, raw)
    assert.equal(result.json.ok, false, raw)
    assert.equal(result.json.error.code, 'LEGAL_UNAVAILABLE', raw)
  }

  // Valid document is served from the temporary copy.
  const firstDoc = {
    program: { name: 'Temp Plugin', version: '9.9.9', license: 'GPL-3.0-only', copyright: 'Copyright Temp' },
    source: { repository: 'https://example.invalid/temp', tag: 'v9.9.9' },
    documents: { notice: 'NOTICE ONE', gpl: 'GPL ONE', thirdParty: 'THIRD ONE' },
  }
  await fs.writeFile(copiedLegal, JSON.stringify(firstDoc), 'utf8')
  result = await get(routes, LEGAL_ROUTE)
  assert.equal(result.status, 200)
  assert.deepEqual(result.json, { ok: true, ...firstDoc })

  // Parsed JSON is cached per process: changing the file needs a restart/new process.
  await fs.writeFile(copiedLegal, JSON.stringify({ ...firstDoc, documents: { ...firstDoc.documents, notice: 'NOTICE TWO' } }), 'utf8')
  const cached = await get(routes, LEGAL_ROUTE)
  assert.equal(cached.status, 200)
  assert.equal(cached.json.documents.notice, 'NOTICE ONE')

  // Returned object is a copy; mutating one response cannot poison the cache.
  cached.json.documents.notice = 'mutated by caller'
  const again = await get(routes, LEGAL_ROUTE)
  assert.equal(again.json.documents.notice, 'NOTICE ONE')
})
