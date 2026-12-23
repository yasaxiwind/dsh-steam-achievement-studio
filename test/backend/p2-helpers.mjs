// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * P2 test helpers. Every test runs against the in-memory FakeBridge and a
 * fresh OS temp directory; no real Steam/engine process and no real plugin
 * data directory is ever touched.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { FakeBridge } from './fake-bridge.mjs'
import { StudioStore } from '../../store.mjs'
import { ManualSteamService } from '../../manual-service.mjs'
import { apply } from '../../index.js'

export const APP = 100
export const OTHER_APP = 200

/** Build fake achievement rows for a stress/bulk test. */
export function makeRows(count, { prefix = 'ACH', achieved = false, protected: prot = false, namePrefix } = {}) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}_${String(index).padStart(5, '0')}`,
    name: `${namePrefix ?? prefix} ${index}`,
    isAchieved: achieved,
    protected: prot,
  }))
}

/** Fake bridge state for one heavily populated app. */
export function bigState(count, options = {}) {
  return { [APP]: makeRows(count, options), [OTHER_APP]: [{ id: 'B1', name: 'Other One', isAchieved: true, protected: false }] }
}

export async function setup(t, { bridgeOptions = {}, now } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-steam-p2-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  const bridge = new FakeBridge(bridgeOptions)
  const clock = typeof now === 'function' ? now : () => Date.now()
  const store = new StudioStore({ dataDir: dir, now: () => new Date(clock()) })
  const service = new ManualSteamService({ bridge, store, now: clock })
  return { dir, bridge, store, service, clock }
}

export async function expectStudioError(promise, code, status) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code, `expected code ${code}, got ${error.code}: ${error.message}`)
    if (status !== undefined) assert.equal(error.status, status, `expected status ${status}, got ${error.status}`)
    return true
  })
}

/** Create a confirmation and return its token + preview; asserts success. */
export async function confirm(service, body) {
  const result = await service.createConfirmation(body)
  assert.match(result.confirmToken, /^[A-Za-z0-9_-]{43}$/)
  return result
}

/**
 * Mount the plugin routes on a minimal fake ctx exactly like DSH's
 * connection.fetch.register contract, backed by a FakeBridge + temp dir.
 */
export async function mount(t, { bridgeOptions = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-steam-p2-routes-'))
  const bridge = new FakeBridge(bridgeOptions)
  const routes = new Map()
  const disposers = []
  const ctx = {
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    connection: {
      fetch: {
        register(definition) {
          assert.equal(routes.has(definition.path), false, `duplicate route path ${definition.path}`)
          routes.set(definition.path, definition)
          return () => { routes.delete(definition.path) }
        },
      },
    },
  }
  Object.defineProperty(ctx, 'tools', { get() { throw new Error('the Host plugin must not touch ctx.tools') } })
  apply(ctx, { bridge, dataDir: dir })
  t.after(async () => {
    for (const dispose of disposers.reverse()) { try { await dispose() } catch { /* ignore */ } }
    assert.equal(routes.size, 0, 'all route registrations were disposed')
    assert.equal(bridge.disposed, true, 'bridge disposed with the plugin')
    await fs.rm(dir, { recursive: true, force: true })
  })
  async function request(pathname, { method = 'GET', body, rawBody } = {}) {
    const routePath = new URL(pathname, 'http://localhost').pathname
    const def = routes.get(routePath)
    assert.ok(def, `route registered: ${routePath}`)
    assert.equal(def.methods.includes(method), true, `${method} allowed on ${routePath}`)
    const init = { method, headers: {} }
    if (rawBody !== undefined) { init.body = rawBody; init.headers['content-type'] = 'application/json' }
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json' }
    const response = await def.fetch(new Request(`http://127.0.0.1:61668${pathname}`, init))
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* leave null */ }
    return { status: response.status, text, json, headers: response.headers }
  }
  return { dir, bridge, routes, request }
}

/** Build a valid single-app export document (the CLI's backup JSON shape). */
export function exportDocument({
  appId = APP,
  appName = 'Imported Game',
  achievements = [
    { id: 'ACH_ALPHA', is_achieved: true, permission: 0 },
    { id: 'ACH_BRAVO', is_achieved: true, permission: 0 },
    { id: 'ACH_CHARLIE', is_achieved: false, permission: 0 },
    { id: 'ACH_DELTA', is_achieved: false, permission: 1 },
    { id: 'ACH_ECHO', is_achieved: true, permission: 1 },
    { id: 'ACH_ZULU', is_achieved: false, permission: 0 },
  ],
  stats = [{ id: 'stat_a', value: { int: 7 }, permission: 0 }],
} = {}) {
  return {
    format_version: 1,
    exported_at: '2026-12-23T11:28:42Z',
    apps: [{ app_id: appId, app_name: appName, achievements, stats }],
  }
}

export function exportText(options) {
  return `${JSON.stringify(exportDocument(options), null, 2)}\n`
}

export async function listFilesRecursive(dir) {
  const out = []
  async function walk(current) {
    let entries
    try { entries = await fs.readdir(current, { withFileTypes: true }) } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else out.push(full)
    }
  }
  await walk(dir)
  return out
}
