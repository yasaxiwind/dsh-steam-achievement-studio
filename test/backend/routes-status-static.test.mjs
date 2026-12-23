// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  StudioStore, buildBackupFileName, parseBackupFileName, parseImportedExport, parseExportForApp,
} from '../../store.mjs'
import { APP, OTHER_APP, mount, exportText, exportDocument, makeRows, listFilesRecursive } from './p2-helpers.mjs'

const PLUGIN_DIR = fileURLToPath(new URL('../../', import.meta.url))

async function makeTempDir(t, prefix = 'dsh-steam-p2-store-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  return dir
}

// ------------------------------------------------------------------ routes / status

test('plugin registers exactly the P2 route surface, all buffered, and disposes cleanly', async (t) => {
  const { routes } = await mount(t)
  const summary = Object.fromEntries([...routes.values()].map(def => [def.path, { methods: def.methods, requestBody: def.requestBody }]))
  assert.deepEqual(summary, {
    '/api/steam-achievements/status': { methods: ['GET'], requestBody: 'buffered' },
    '/api/steam-achievements/apps': { methods: ['GET'], requestBody: 'buffered' },
    '/api/steam-achievements/achievements': { methods: ['GET'], requestBody: 'buffered' },
    '/api/steam-achievements/confirmations': { methods: ['POST'], requestBody: 'buffered' },
    '/api/steam-achievements/apply': { methods: ['POST'], requestBody: 'buffered' },
    '/api/steam-achievements/backups': { methods: ['GET', 'POST'], requestBody: 'buffered' },
    '/api/steam-achievements/backups/content': { methods: ['GET'], requestBody: 'buffered' },
    '/api/steam-achievements/backups/import': { methods: ['POST'], requestBody: 'buffered' },
    '/api/steam-achievements/history': { methods: ['GET'], requestBody: 'buffered' },
    '/api/steam-achievements/legal': { methods: ['GET'], requestBody: 'buffered' },
  })
  assert.equal(routes.size, 10)
})

test('GET /status includes top-level dataDir (absolute store path) alongside bridge status, without tokens', async (t) => {
  const { request, dir, bridge } = await mount(t)
  const status = await request('/api/steam-achievements/status')
  assert.equal(status.status, 200)
  assert.equal(status.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(status.headers.get('cache-control'), 'no-store')
  assert.equal(status.json.ok, true)
  assert.equal(status.json.ready, true)
  assert.equal(status.json.version, '1.6.9')
  assert.equal(status.json.engine, 'fake')
  assert.equal(status.json.expectedVersion, '1.6.9')
  assert.equal(status.json.platform, process.platform)
  assert.equal(status.json.arch, process.arch)
  assert.equal(status.json.binaryPresent, true)
  assert.equal(status.json.sha256Matches, true)
  assert.equal(status.json.dataDir, dir)
  assert.equal(path.isAbsolute(status.json.dataDir), true)
  assert.equal(status.text.includes('confirmToken'), false)
  assert.equal(bridge.writeCalls().length, 0)
  for (const pathname of ['/api/steam-achievements/apps', '/api/steam-achievements/achievements?appId=100', '/api/steam-achievements/backups?appId=100', '/api/steam-achievements/history']) {
    const read = await request(pathname)
    assert.equal(read.status, 200)
    assert.equal(read.text.includes('confirmToken'), false, pathname)
  }
})

test('route error mapping for P2: INVALID_CONFIRMATION 400, TOO_MANY 409, import content errors 400/413', async (t) => {
  const { request, bridge } = await mount(t, { bridgeOptions: { state: { [APP]: makeRows(5001) } } })
  const wrongPhrase = await request('/api/steam-achievements/confirmations', {
    method: 'POST', body: { action: 'unlock-all', appId: APP, typedConfirmation: 'unlock 100' },
  })
  assert.equal(wrongPhrase.status, 400)
  assert.equal(wrongPhrase.json.ok, false)
  assert.equal(wrongPhrase.json.error.code, 'INVALID_CONFIRMATION')
  assert.match(wrongPhrase.json.error.message, /UNLOCK 100/)
  assert.equal(bridge.writeCalls().length, 0)

  const tooMany = await request('/api/steam-achievements/confirmations', {
    method: 'POST', body: { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' },
  })
  assert.equal(tooMany.status, 409)
  assert.equal(tooMany.json.ok, false)
  assert.equal(tooMany.json.error.code, 'TOO_MANY')

  const goodImport = await request('/api/steam-achievements/backups/import', {
    method: 'POST', body: { appId: APP, content: exportText({ appId: APP }) },
  })
  assert.equal(goodImport.status, 200)
  assert.equal(goodImport.json.ok, true)

  for (const [body, status, code] of [
    [{ appId: '100', content: exportText({ appId: APP }) }, 400, 'INVALID_APP_ID'],
    [{ appId: APP, content: 'not json' }, 400, 'INVALID_BACKUP_FILE'],
    [{ appId: APP, content: '' }, 400, 'INVALID_BACKUP_FILE'],
    [{ appId: APP, content: exportText({ appId: OTHER_APP }) }, 400, 'INVALID_BACKUP_FILE'],
    [{ appId: APP, content: exportText({ appId: APP }), extra: 1 }, 400, 'INVALID_REQUEST'],
    [{ appId: APP, content: 7 }, 400, 'INVALID_REQUEST'],
    [{ appId: APP, content: 'x'.repeat(2_000_001) }, 413, 'INVALID_REQUEST'],
  ]) {
    const result = await request('/api/steam-achievements/backups/import', { method: 'POST', body })
    assert.equal(result.status, status, JSON.stringify(body).slice(0, 80))
    assert.equal(result.json.ok, false)
    assert.equal(result.json.error.code, code)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.equal(result.text.includes('confirmToken'), false)
  }
  // Non-JSON / non-object bodies on the import route.
  for (const rawBody of ['', '{bad', 'null', '[]', '"text"', '42']) {
    const result = await request('/api/steam-achievements/backups/import', { method: 'POST', rawBody })
    assert.equal(result.status, 400, JSON.stringify(rawBody))
    assert.equal(result.json.error.code, 'INVALID_REQUEST')
  }
  assert.equal(bridge.writeCalls().length, 0)
  assert.equal(bridge.exportSnapshots.length, 0, 'only import route ran (no export/write on the fake bridge)')
})

test('route body limits: import accepts up to 2,000,000-char content; >2.5MB body and >256KB other POSTs are 413', async (t) => {
  const { request, dir, bridge } = await mount(t, { bridgeOptions: { state: { [APP]: makeRows(2) } } })
  const base = exportText({ appId: APP, appName: 'HTTP Boundary' })
  const maxContent = `${base}${' '.repeat(2_000_000 - base.length)}`
  assert.equal(maxContent.length, 2_000_000)
  const accepted = await request('/api/steam-achievements/backups/import', { method: 'POST', body: { appId: APP, content: maxContent } })
  assert.equal(accepted.status, 200, accepted.text.slice(0, 200))
  assert.equal(accepted.json.ok, true)
  assert.equal(accepted.json.backup.bytes, 2_000_000)
  assert.equal(accepted.json.backup.reason, 'imported')

  // Content one character over the 2,000,000 limit (body still under the ~2.5MB route limit).
  const overContent = await request('/api/steam-achievements/backups/import', {
    method: 'POST', body: { appId: APP, content: `${maxContent} ` },
  })
  assert.equal(overContent.status, 413)
  assert.equal(overContent.json.ok, false)
  assert.equal(overContent.json.error.code, 'INVALID_REQUEST')

  // Body over the ~2.5MB import route limit.
  const hugeBody = await request('/api/steam-achievements/backups/import', {
    method: 'POST', rawBody: JSON.stringify({ appId: APP, content: 'x'.repeat(2_700_000) }),
  })
  assert.equal(hugeBody.status, 413)
  assert.equal(hugeBody.json.ok, false)
  assert.equal(hugeBody.json.error.code, 'INVALID_REQUEST')

  // Other POST routes keep their 256KB limit, even with content that import would accept.
  const bigPad = 'y'.repeat(300 * 1024)
  for (const [pathname, body] of [
    ['/api/steam-achievements/confirmations', { action: 'unlock', appId: APP, achievementIds: ['ACH_00001'], pad: bigPad }],
    ['/api/steam-achievements/apply', { confirmToken: 'A'.repeat(43), pad: bigPad }],
    ['/api/steam-achievements/backups', { appId: APP, pad: bigPad }],
  ]) {
    const result = await request(pathname, { method: 'POST', rawBody: JSON.stringify(body) })
    assert.equal(result.status, 413, pathname)
    assert.equal(result.json.ok, false)
    assert.equal(result.json.error.code, 'INVALID_REQUEST')
  }
  // A 300KB content is fine at the route level for import (256KB limit does not apply there).
  const midContent = `${base}${' '.repeat(300 * 1024 - base.length)}`
  const mid = await request('/api/steam-achievements/backups/import', { method: 'POST', body: { appId: APP, content: midContent } })
  assert.equal(mid.status, 200)
  assert.equal(mid.json.ok, true)

  assert.equal(bridge.writeCalls().length, 0)
  const files = (await listFilesRecursive(path.join(dir, 'backups'))).filter(name => name.endsWith('.json') && !name.endsWith('.meta.json'))
  assert.equal(files.length, 2, 'only the two accepted imports were saved')
})

// ------------------------------------------------------------------ store extensions

test('store backup grammar supports imported-* names (auto false, reason imported) and rejects malformed ones', () => {
  const at = new Date('2026-12-23T11:28:42.123Z')
  const name = buildBackupFileName({ reason: 'imported', appId: APP, at, randomHex: '0011aabb' })
  assert.equal(name, 'imported-100-20261223T112842123Z-0011aabb.json')
  assert.deepEqual(parseBackupFileName(name), {
    file: name, prefix: 'imported', reason: 'imported', auto: false, appId: APP,
    createdAt: at.toISOString(), createdAtMs: at.getTime(), randomHex: '0011aabb',
  })
  for (const bad of [
    '', '.', '..', '../imported-100-20261223T112842123Z-0011aabb.json',
    'sub/imported-100-20261223T112842123Z-0011aabb.json', 'C:\\x\\imported-100-20261223T112842123Z-0011aabb.json',
    'imported-0-20261223T112842123Z-0011aabb.json', 'imported-4294967296-20261223T112842123Z-0011aabb.json',
    'imported-100-20261223T112842123Z-0011AABB.json', 'imported-100-20261223T112842123Z-0011aabb.json.meta.json',
    'imported-100-20261223T112842123Z-0011aabb.txt', 'imported-all-100-20261223T112842123Z-0011aabb.json',
    'imported-100-20261223T112842123Z-0011aabb.json\0', 'imported-100-20261323T112842123Z-0011aabb.json',
  ]) {
    assert.equal(parseBackupFileName(bad), null, `should reject ${JSON.stringify(bad)}`)
  }
})

test('store saveBackup persists imported backups with auto=false (rejects auto=true) and read/list round-trip', async (t) => {
  const dir = await makeTempDir(t)
  const at = new Date('2026-12-23T11:28:42.123Z')
  const store = new StudioStore({ dataDir: dir, now: () => at })
  const raw = Buffer.from(exportText({ appId: APP, appName: 'Sample' }), 'utf8')
  await assert.rejects(
    store.saveBackup({ appId: APP, appName: 'Sample', raw, auto: true, reason: 'imported', createdAt: at }),
    error => error.code === 'INVALID_REQUEST' && error.status === 400,
  )
  await assert.rejects(
    store.saveBackup({ appId: APP, appName: 'Sample', raw, auto: false, reason: 'pre-unlock', createdAt: at }),
    error => error.code === 'INVALID_REQUEST',
  )
  await assert.rejects(
    store.saveBackup({ appId: APP, appName: 'Sample', raw, auto: false, reason: 'bogus', createdAt: at }),
    error => error.code === 'INVALID_REQUEST',
  )
  const saved = await store.saveBackup({ appId: APP, appName: 'Sample', raw, auto: false, reason: 'imported', createdAt: at })
  assert.match(saved.file, /^imported-100-20261223T112842123Z-[0-9a-f]{8}\.json$/)
  assert.equal(saved.reason, 'imported')
  assert.equal(saved.auto, false)
  assert.equal(saved.createdAt, at.toISOString())
  assert.equal(saved.bytes, raw.length)
  assert.equal(path.dirname(saved.path), path.join(dir, 'backups'))
  assert.deepEqual(await fs.readFile(saved.path), raw)
  assert.deepEqual(await store.listBackups(APP), [saved])
  assert.deepEqual(await store.listBackups(OTHER_APP), [])
  const read = await store.readBackup(APP, saved.file)
  assert.deepEqual(read.backup, saved)
  assert.deepEqual(read.raw, raw)
  // A second imported backup never overwrites the first.
  const second = await store.saveBackup({ appId: APP, appName: 'Sample', raw, auto: false, reason: 'imported', createdAt: at })
  assert.notEqual(saved.file, second.file)
  assert.equal((await store.listBackups(APP)).length, 2)
})

test('parseImportedExport requires a valid single-app export matching the app strictly', () => {
  const doc = exportDocument({ appId: APP, appName: 'Imported' })
  const raw = Buffer.from(JSON.stringify(doc), 'utf8')
  const ok = parseImportedExport(raw, APP)
  assert.equal(ok.app.app_id, APP)
  assert.equal(ok.app.app_name, 'Imported')
  assert.deepEqual(ok.bytes, raw)
  assert.equal(ok.parsed.format_version, 1)
  // Uint8Array input is accepted too; BOM tolerated.
  assert.equal(parseImportedExport(new Uint8Array(raw), APP).app.app_id, APP)
  assert.equal(parseImportedExport(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), raw]), APP).app.app_id, APP)

  const bad = [
    [Buffer.from('not json'), APP],
    [Buffer.from(JSON.stringify({ ...doc, format_version: 2 })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1 })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [doc.apps[0], doc.apps[0]] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [doc.apps[0], exportDocument({ appId: OTHER_APP }).apps[0]] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [exportDocument({ appId: OTHER_APP }).apps[0]] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ ...doc.apps[0], app_id: String(APP) }] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ ...doc.apps[0], achievements: null }] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ ...doc.apps[0], stats: null }] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ ...doc.apps[0], achievements: [{ id: 'A', is_achieved: 'yes', permission: 0 }] }] })), APP],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ ...doc.apps[0], achievements: [{ id: 'A', is_achieved: true, permission: 1.5 }] }] })), APP],
    [Buffer.from([0xff, 0xfe, 0xfd]), APP],
    [Buffer.from('{"format_version":1,"apps":[],"x":"\ud800"}', 'utf8'), APP],
    [Buffer.alloc(0), APP],
  ]
  for (const [input, appId] of bad) {
    assert.throws(() => parseImportedExport(input, appId), error => {
      assert.equal(error.code, 'INVALID_BACKUP_FILE', `${error.code}: ${error.message}`)
      assert.equal(error.status, 400)
      assert.equal(typeof error.message, 'string')
      return true
    })
  }
  assert.throws(() => parseImportedExport('string', APP), error => error.code === 'INVALID_BACKUP_FILE')
  assert.throws(() => parseImportedExport(raw, 0), error => error.code === 'INVALID_APP_ID')
  // Existing export parser behaviour is unchanged (multi-app exports are still readable for its own callers).
  assert.equal(parseExportForApp(Buffer.from(JSON.stringify({ format_version: 1, apps: [doc.apps[0], exportDocument({ appId: OTHER_APP }).apps[0]] })), APP).app.app_id, APP)
})

test('store history retains unlock-all, lock-all and import-backup actions with the existing whitelist', async (t) => {
  const dir = await makeTempDir(t)
  const store = new StudioStore({ dataDir: dir })
  const base = {
    createdAt: '2026-12-23T12:00:00.000Z', appId: APP, appName: 'Test Game', requestedIds: [], results: [],
    summary: { succeeded: 0, failed: 0, skipped: 0 }, backupFile: null, restoredFrom: null, readbackMatched: null,
    engineVersion: '1.6.9-test', message: null, success: true, unexpectedChanges: [], importSummary: null,
  }
  for (const [id, action] of [['h1', 'unlock-all'], ['h2', 'lock-all'], ['h3', 'import-backup'], ['h4', 'backup'], ['h5', 'restore']]) {
    await store.appendHistory({ ...base, id, action, confirmToken: 'SECRET-TOKEN', password: 'hunter2' })
  }
  await store.appendHistory({ ...base, id: 'h6', action: 'bogus' })
  const history = await store.readHistory({ limit: 50 })
  assert.deepEqual(history.map(entry => [entry.id, entry.action]), [
    ['h5', 'restore'], ['h4', 'backup'], ['h3', 'import-backup'], ['h2', 'lock-all'], ['h1', 'unlock-all'],
  ])
  for (const entry of history) {
    assert.equal('confirmToken' in entry, false)
    assert.equal('password' in entry, false)
  }
  assert.equal((await fs.readFile(store.historyFile, 'utf8')).includes('SECRET-TOKEN'), true, 'raw append log exists')
  assert.equal(JSON.stringify(history).includes('SECRET-TOKEN'), false)
  const filtered = await store.readHistory({ limit: 50, appId: OTHER_APP })
  assert.deepEqual(filtered, [])
})

// ------------------------------------------------------------------ static safety checks

test('static constraints: no agent surfaces, timers, network clients, all-in-one commands, or extra write paths in Host code', async () => {
  const files = ['index.js', 'manual-service.mjs', 'store.mjs', 'engine-bridge.mjs']
  const sources = Object.fromEntries(await Promise.all(files.map(async file => [file, await fs.readFile(path.join(PLUGIN_DIR, file), 'utf8')])))
  for (const [file, source] of Object.entries(sources)) {
    assert.equal(/\bctx\.tools\b|\btools\.register\b|\bctx\.on\s*\(|\bctx\.commands\b|\bctx\.prompts\b|\bctx\.agents\b|\bctx\.schedule\b/.test(source), false, `${file} must not touch agent/command/schedule surfaces`)
    assert.equal(/\bsetInterval\b|\bsetImmediate\b|clearInterval|clearImmediate/.test(source), false, `${file} must not contain interval/immediate timers`)
    assert.equal(/\bnode:http\b|\bnode:https\b|\bnode:net\b|\bundici\b|\bXMLHttpRequest\b|\bWebSocket\b/.test(source), false, `${file} must not open network clients`)
    assert.equal(/\bnode:cron\b|\bnode-cron\b|\bcron\b/.test(source), false, `${file} must not contain a scheduler`)
    assert.equal(/console\.(log|error|warn|info|debug)/.test(source), false, `${file} must not log request bodies/tokens`)
    assert.equal(/['"]set-stat['"]|['"]idle['"]|['"]unlock_all['"]|['"]lock_all['"]|['"]--all['"]/.test(source), false, `${file} must not contain an all-in-one/stat/idle command literal`)
    assert.equal(/\bunlockAll\b|\blockAll\b|unlockAllAchievements|lockAllAchievements/.test(source), false, `${file} must not define/call an all-in-one bridge method`)
  }
  // engine-bridge must not even mention the literal all-in-one commands.
  assert.equal(/['"]unlock-all['"]|['"]lock-all['"]/.test(sources['engine-bridge.mjs']), false, 'engine-bridge.mjs must never contain an unlock-all/lock-all command literal')
  // Timers: only engine-bridge's two process-timeout guards, none anywhere else.
  for (const file of ['index.js', 'manual-service.mjs', 'store.mjs']) {
    assert.equal(/\bsetTimeout\b/.test(sources[file]), false, `${file} must not use timers at all`)
  }
  assert.equal((sources['engine-bridge.mjs'].match(/\bsetTimeout\b/g) ?? []).length, 2)
  assert.equal(/\bchild_process\b/.test(sources['index.js'] + sources['manual-service.mjs'] + sources['store.mjs']), false, 'only engine-bridge spawns processes')
  // manual-service.mjs never touches the filesystem directly (store is the only writer).
  assert.equal(/\bnode:fs\b/.test(sources['manual-service.mjs']), false, 'service does no direct filesystem I/O')

  // index.js may read exactly one bundled file: legal/legal.json, read-only and
  // path-fixed relative to the module. No writes and no caller-selected path.
  const indexSource = sources['index.js']
  assert.equal(indexSource.includes("import { readFileSync } from 'node:fs'"), true, 'index.js imports only readFileSync from node:fs')
  assert.equal(indexSource.includes("import { fileURLToPath } from 'node:url'"), true, 'index.js resolves the bundled legal path from import.meta.url')
  assert.equal(indexSource.includes("fileURLToPath(new URL('./legal/legal.json', import.meta.url))"), true, 'legal path is fixed inside the package')
  assert.equal(indexSource.includes('readFileSync(LEGAL_PATH, \'utf8\')'), true, 'index.js reads only the fixed legal path')
  assert.equal((indexSource.match(/\breadFileSync\s*\(/g) ?? []).length, 1, 'index.js has exactly one read-only file read')
  assert.equal(/\bnode:fs\b/.test(indexSource.replace("import { readFileSync } from 'node:fs'", '')), false, 'no other node:fs import in index.js')
  assert.equal(/\bwriteFile\w*\b|\bappendFile\w*\b|\bcreateWriteStream\b|\brenameSync\b|\bunlinkSync\b|\bmkdirSync\b|\bcopyFileSync\b|\bopenSync\b|\bwriteSync\b|\btruncateSync\b|\brmSync\b/.test(indexSource), false, 'index.js must never write or mutate files')
  assert.equal(/\b(?:readFile|readdir|stat|lstat|exists|access|realpath|copyFile|rename|mkdir|rm|rmdir|unlink|open|chmod|chown|symlink|link)Sync\b/.test(indexSource.replace(/\breadFileSync\b/g, '')), false, 'index.js must not use any other filesystem API')
  const legalReadArg = indexSource.match(/\breadFileSync\(([^)]*)\)/)?.[1] ?? ''
  assert.equal(legalReadArg, "LEGAL_PATH, 'utf8'", 'readFileSync is passed only the constant bundled path, never request/query data')
  const legalRouteStart = indexSource.indexOf("path: '/api/steam-achievements/legal'")
  assert.ok(legalRouteStart > 0, 'index.js registers the legal GET route')
  const legalRouteBlock = indexSource.slice(legalRouteStart, indexSource.indexOf('\n    },', legalRouteStart))
  assert.equal(/\brequest\b|searchParams|writeFile|appendFile|readFileSync|postJson|['"]POST['"]/.test(legalRouteBlock), false, 'legal route ignores request/query input, reads only cached data and never writes')

  assert.equal(sources['store.mjs'].includes('confirmToken'), false)
  assert.equal(/\btoken\b/i.test(sources['store.mjs']), false)

  // The manual service may reach the bridge only through the known methods; writes use explicit-id unlock/lock.
  const usedBridgeMethods = [...sources['manual-service.mjs'].matchAll(/this\.bridge\??\.([A-Za-z_$][\w$]*)/g)].map(match => match[1])
  assert.deepEqual([...new Set(usedBridgeMethods)].sort(), ['exportApp', 'importBackup', 'listAchievements', 'listApps', 'lock', 'manifest', 'unlock'])
  assert.equal(sources['manual-service.mjs'].includes('this.bridge.unlock(appId, batch)'), true)
  assert.equal(sources['manual-service.mjs'].includes('this.bridge.lock(appId, batch)'), true)
  assert.equal(/this\.bridge\??\.(?:unlock|lock)\([^)]*all/i.test(sources['manual-service.mjs']), false)
  // Bridge is only called on demand; no auto retry/queue loops around write invocations.
  assert.equal(/\bwhile\s*\([^)]*(?:retry|attempt)/i.test(sources['manual-service.mjs']), false)
  // engine-bridge still only builds explicit-id writes.
  assert.equal(sources['engine-bridge.mjs'].includes("['--stealth', verb, String(appId), ...list]"), true)
  for (const literal of ["'unlock-all'", '"unlock-all"', "'lock-all'", '"lock-all"', "'set-stat'", '"set-stat"', "'idle'", '"idle"', "'--all'", '"--all"']) {
    assert.equal(sources['engine-bridge.mjs'].includes(literal), false, `engine-bridge must not build ${literal}`)
  }
  assert.equal(sources['engine-bridge.mjs'].includes("verb !== 'unlock' && verb !== 'lock'"), true, 'write verb restricted to unlock/lock')
  assert.equal(sources['engine-bridge.mjs'].includes("['--stealth', verb, String(appId), ...list]"), true, 'write argv is explicit-id only')

  // index.js only registers same-origin fetch routes; exactly the known POST routes exist.
  assert.equal(sources['index.js'].includes('connection.fetch.register'), true)
  assert.equal(sources['index.js'].includes("export const inject = ['connection']"), true)
  for (const marker of ['createGoal', 'subagent', 'agent_teams', 'ctx.hook', 'toolChoice']) {
    assert.equal(sources['index.js'].includes(marker), false, `index.js must not reference ${marker}`)
  }
  const routePaths = [...sources['index.js'].matchAll(/path:\s*'([^']+)'/g)].map(match => match[1])
  assert.deepEqual(routePaths, [
    '/api/steam-achievements/status',
    '/api/steam-achievements/apps',
    '/api/steam-achievements/achievements',
    '/api/steam-achievements/confirmations',
    '/api/steam-achievements/apply',
    '/api/steam-achievements/backups',
    '/api/steam-achievements/backups/content',
    '/api/steam-achievements/backups/import',
    '/api/steam-achievements/history',
    '/api/steam-achievements/legal',
  ])
  const postMethods = [...sources['index.js'].matchAll(/methods:\s*\[([^\]]*)\]/g)].map(match => match[1]).filter(value => value.includes('POST'))
  assert.equal(postMethods.length, 4, 'POST allowed on confirmations, apply, backups, backups/import only')
  assert.equal(postMethods.every(value => value === "'POST'" || value === "'GET', 'POST'"), true)

  // No runtime dependencies; devDependencies are only the pinned offline test
  // tooling (React + jsdom), and the test suite is not part of the npm package.
  const pkg = JSON.parse(await fs.readFile(path.join(PLUGIN_DIR, 'package.json'), 'utf8'))
  assert.equal(Object.prototype.hasOwnProperty.call(pkg, 'dependencies'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(pkg, 'optionalDependencies'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(pkg, 'peerDependencies'), false)
  assert.deepEqual(Object.keys(pkg.devDependencies ?? {}).sort(), ['jsdom', 'react', 'react-dom'])
  for (const [dep, version] of Object.entries(pkg.devDependencies ?? {})) {
    assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/, `${dep} is pinned to an exact version for offline tests`)
  }
  assert.equal(pkg.type, 'module')
  assert.equal(Array.isArray(pkg.files), true)
  for (const entry of pkg.files ?? []) {
    assert.equal(entry === 'test' || entry.startsWith('test/') || entry.includes('/test/'), false, `test/ must not be published: ${entry}`)
  }
  const gitignore = await fs.readFile(path.join(PLUGIN_DIR, '.gitignore'), 'utf8')
  assert.equal(/^\s*\/?test\/?\s*$/m.test(gitignore), false, '.gitignore must not exclude test/')
})
