// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../../index.js'
import { EngineError } from '../../engine-bridge.mjs'
import { FakeBridge } from './fake-bridge.mjs'
import { APP, OTHER_APP } from './helpers.mjs'

async function mount(t, { bridgeOptions = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-steam-p1-routes-'))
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

test('plugin registers exactly the read + manual routes and disposes cleanly', async (t) => {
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
})

test('existing read-only GET routes keep their shapes and headers', async (t) => {
  const { request, dir } = await mount(t)
  for (const pathname of ['/api/steam-achievements/status', '/api/steam-achievements/apps', '/api/steam-achievements/achievements?appId=100']) {
    const result = await request(pathname)
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.equal(result.json.ok, true)
  }
  const status = await request('/api/steam-achievements/status')
  assert.equal(status.json.ready, true)
  assert.equal(status.json.version, '1.6.9')
  assert.equal(typeof status.json.dataDir, 'string')
  assert.equal(path.isAbsolute(status.json.dataDir), true)
  assert.equal(status.json.dataDir, dir)
  const apps = await request('/api/steam-achievements/apps')
  assert.equal(apps.json.apps.length, 2)
  assert.equal(apps.json.apps[0].appId, 100)
  assert.equal(apps.json.apps[0].name, 'Test Game')
  assert.equal(apps.json.apps[0].headerUrl, 'https://shared.steamstatic.com/test/100.jpg')
  const achievements = await request('/api/steam-achievements/achievements?appId=100')
  assert.equal(achievements.json.appId, 100)
  assert.equal(achievements.json.achievements.length, 6)
  assert.deepEqual(achievements.json.achievements[1], {
    id: 'ACH_BRAVO', name: 'Bravo', description: '', isAchieved: false, unlockTime: null, globalPercent: 50,
    permission: 0, protected: false, hasIcon: false, iconNormalUrl: null, iconLockedUrl: null,
  })
  for (const query of ['', '?appId=', '?appId=abc', '?appId=0', '?appId=-1', '?appId=1.5']) {
    const bad = await request(`/api/steam-achievements/achievements${query}`)
    assert.equal(bad.status, 400)
    assert.deepEqual(bad.json, { ok: false, error: { code: 'INVALID_APP_ID', message: 'AppID 必须是正整数' } })
  }
  // Read routes still map engine errors as before.
  const { bridge, request: request2 } = await mount(t)
  bridge.listAchievementsErrorOnce = new EngineError('engine boom', 'ENGINE_EXIT')
  const failed = await request2('/api/steam-achievements/achievements?appId=100')
  assert.equal(failed.status, 500)
  assert.deepEqual(failed.json, { ok: false, error: { code: 'ENGINE_EXIT', message: 'engine boom' } })
})

test('POST confirmations -> apply -> backups -> history end-to-end with no token leakage', async (t) => {
  const { bridge, request } = await mount(t)
  const confirm = await request('/api/steam-achievements/confirmations', {
    method: 'POST',
    body: { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_ALPHA', 'ACH_DELTA', 'ACH_MISSING'] },
  })
  assert.equal(confirm.status, 200)
  assert.equal(confirm.json.ok, true)
  const { confirmToken } = confirm.json
  assert.match(confirmToken, /^[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(confirm.json.preview.items, [{ id: 'ACH_BRAVO', name: 'Bravo', current: false }])
  assert.deepEqual(confirm.json.preview.skipped.map(item => item.reason), ['already-unlocked', 'protected', 'not-found'])
  assert.equal(bridge.writeCalls().length, 0, 'confirmation route never writes')
  // The token appears only in the confirmation POST response; never in any GET.
  for (const pathname of ['/api/steam-achievements/status', '/api/steam-achievements/apps', '/api/steam-achievements/achievements?appId=100', '/api/steam-achievements/backups?appId=100', '/api/steam-achievements/history']) {
    const read = await request(pathname)
    assert.equal(read.status, 200)
    assert.equal(read.text.includes(confirmToken), false, `token leaked by ${pathname}`)
    assert.equal(read.text.includes('confirmToken'), false)
  }

  const applied = await request('/api/steam-achievements/apply', { method: 'POST', body: { confirmToken } })
  assert.equal(applied.status, 200)
  assert.equal(applied.json.ok, true)
  assert.equal(applied.json.success, true)
  assert.equal(applied.json.action, 'unlock')
  assert.equal(applied.json.readbackMatched, true)
  assert.deepEqual(applied.json.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'success', reason: null, before: false, after: true },
  ])
  assert.equal(applied.json.backup.auto, true)
  assert.equal(applied.json.backup.reason, 'pre-unlock')
  assert.equal(applied.json.historyEntry.backupFile, applied.json.backup.file)
  assert.equal(bridge.unlockCalls().length, 1)

  const replay = await request('/api/steam-achievements/apply', { method: 'POST', body: { confirmToken } })
  assert.equal(replay.status, 409)
  assert.deepEqual(replay.json, { ok: false, error: { code: 'INVALID_TOKEN', message: '确认令牌无效或已使用，请重新确认' } })

  const backups1 = await request('/api/steam-achievements/backups?appId=100')
  assert.equal(backups1.status, 200)
  assert.equal(backups1.json.ok, true)
  assert.equal(backups1.json.appId, 100)
  assert.equal(backups1.json.backups.length, 1)
  assert.equal(backups1.json.backups[0].file, applied.json.backup.file)
  assert.equal(backups1.json.backups[0].reason, 'pre-unlock')
  assert.equal(path.isAbsolute(backups1.json.backups[0].path), true)
  assert.equal(backups1.text.includes(confirmToken), false)

  const manual = await request('/api/steam-achievements/backups', { method: 'POST', body: { appId: 100 } })
  assert.equal(manual.status, 200)
  assert.equal(manual.json.ok, true)
  assert.equal(manual.json.backup.auto, false)
  assert.equal(manual.json.backup.reason, 'manual')
  assert.equal(manual.json.historyEntry.action, 'backup')
  assert.equal(manual.json.historyEntry.backupFile, manual.json.backup.file)
  assert.equal(manual.json.historyEntry.readbackMatched, null)
  const backups2 = await request('/api/steam-achievements/backups?appId=100')
  assert.equal(backups2.json.backups.length, 2)
  assert.equal(backups2.json.backups.some(item => item.file === manual.json.backup.file), true)
  const otherBackups = await request('/api/steam-achievements/backups?appId=200')
  assert.deepEqual(otherBackups.json, { ok: true, appId: 200, backups: [] })

  // Restore through the routes uses the manual backup file.
  bridge.setAchieved(APP, 'ACH_BRAVO', false)
  const restoreConfirm = await request('/api/steam-achievements/confirmations', {
    method: 'POST', body: { action: 'restore', appId: 100, backupFile: manual.json.backup.file },
  })
  assert.equal(restoreConfirm.status, 200)
  assert.deepEqual(restoreConfirm.json.preview.items, [])
  assert.deepEqual(restoreConfirm.json.preview.skipped, [])
  assert.equal(restoreConfirm.json.preview.backup.file, manual.json.backup.file)
  const restored = await request('/api/steam-achievements/apply', { method: 'POST', body: { confirmToken: restoreConfirm.json.confirmToken } })
  assert.equal(restored.status, 200)
  assert.equal(restored.json.ok, true)
  assert.equal(restored.json.action, 'restore')
  assert.equal(restored.json.success, true)
  assert.equal(restored.json.restoredFrom, manual.json.backup.file)
  assert.deepEqual(restored.json.results, [])
  assert.deepEqual(restored.json.summary, { succeeded: 0, failed: 0, skipped: 0 })
  assert.equal(restored.json.importSummary.error, null)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, true)

  const history = await request('/api/steam-achievements/history')
  assert.equal(history.status, 200)
  assert.equal(history.json.ok, true)
  assert.equal(history.json.entries.length, 3)
  assert.deepEqual(history.json.entries.map(entry => entry.action), ['restore', 'backup', 'unlock'])
  assert.equal(history.text.includes(confirmToken), false)
  assert.equal(history.text.includes(restoreConfirm.json.confirmToken), false)
  assert.equal(history.text.includes('confirmToken'), false)
  for (const entry of history.json.entries) {
    for (const key of ['id', 'createdAt', 'appId', 'appName', 'action', 'requestedIds', 'results', 'summary', 'backupFile', 'restoredFrom', 'readbackMatched', 'engineVersion', 'message']) {
      assert.equal(key in entry, true, `history entry has ${key}`)
    }
  }
  const limited = await request('/api/steam-achievements/history?limit=1')
  assert.equal(limited.json.entries.length, 1)
  assert.equal(limited.json.entries[0].action, 'restore')
  const zeroLimit = await request('/api/steam-achievements/history?limit=0')
  assert.equal(zeroLimit.json.entries.length, 1)
  const hugeLimit = await request('/api/steam-achievements/history?limit=9999')
  assert.equal(hugeLimit.json.entries.length, 3)
  const filtered = await request('/api/steam-achievements/history?appId=200')
  assert.deepEqual(filtered.json.entries, [])
  const filteredOther = await request('/api/steam-achievements/history?appId=100&limit=2')
  assert.deepEqual(filteredOther.json.entries.map(entry => entry.action), ['restore', 'backup'])
})

test('route-level validation and error status mapping', async (t) => {
  const { request } = await mount(t)
  // Malformed / non-object JSON bodies.
  for (const rawBody of ['', '   ', '{bad', 'null', '[]', '"text"', '123']) {
    const result = await request('/api/steam-achievements/confirmations', { method: 'POST', rawBody })
    assert.equal(result.status, 400, `raw body ${JSON.stringify(rawBody)}`)
    assert.deepEqual(result.json, { ok: false, error: { code: 'INVALID_REQUEST', message: result.json.error.message } })
    assert.equal(result.headers.get('cache-control'), 'no-store')
  }
  const wrongBulkShape = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'unlock-all', appId: 100, achievementIds: ['X'] } })
  assert.equal(wrongBulkShape.status, 400)
  assert.equal(wrongBulkShape.json.ok, false)
  assert.equal(wrongBulkShape.json.error.code, 'INVALID_REQUEST')
  const unknownAction = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'set-stat', appId: 100, achievementIds: ['X'] } })
  assert.equal(unknownAction.status, 400)
  assert.equal(unknownAction.json.ok, false)
  assert.equal(unknownAction.json.error.code, 'INVALID_ACTION')
  assert.match(unknownAction.json.error.message, /不支持/)

  const extraConfirm = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'unlock', appId: 100, achievementIds: ['ACH_BRAVO'], confirmToken: 'x' } })
  assert.equal(extraConfirm.status, 400)
  assert.equal(extraConfirm.json.error.code, 'INVALID_REQUEST')

  const nothing = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'unlock', appId: 100, achievementIds: ['ACH_ALPHA', 'ACH_DELTA'] } })
  assert.equal(nothing.status, 409)
  assert.deepEqual(nothing.json, { ok: false, error: { code: 'NOTHING_TO_DO', message: '没有可执行的成就（可能已解锁、已锁定或受保护）' } })

  const badIds = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'lock', appId: 100, achievementIds: [] } })
  assert.equal(badIds.status, 400)
  assert.equal(badIds.json.error.code, 'INVALID_ACHIEVEMENT_IDS')

  const badApp = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'lock', appId: '100', achievementIds: ['ACH_ALPHA'] } })
  assert.equal(badApp.status, 400)
  assert.equal(badApp.json.error.code, 'INVALID_APP_ID')

  const traversal = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'restore', appId: 100, backupFile: '../secret.json' } })
  assert.equal(traversal.status, 400)
  assert.equal(traversal.json.error.code, 'INVALID_BACKUP_FILE')

  const missingBackup = await request('/api/steam-achievements/confirmations', { method: 'POST', body: { action: 'restore', appId: 100, backupFile: 'manual-100-20261223T112842123Z-deadbeef.json' } })
  assert.equal(missingBackup.status, 404)
  assert.equal(missingBackup.json.error.code, 'BACKUP_NOT_FOUND')

  const badToken = await request('/api/steam-achievements/apply', { method: 'POST', body: { confirmToken: 'not-a-token' } })
  assert.equal(badToken.status, 409)
  assert.equal(badToken.json.ok, false)
  assert.equal(badToken.json.error.code, 'INVALID_TOKEN')

  const missingToken = await request('/api/steam-achievements/apply', { method: 'POST', body: {} })
  assert.equal(missingToken.status, 409)
  assert.equal(missingToken.json.error.code, 'INVALID_TOKEN')

  const extraApply = await request('/api/steam-achievements/apply', { method: 'POST', body: { confirmToken: 'A'.repeat(43), appId: 100 } })
  assert.equal(extraApply.status, 400)
  assert.equal(extraApply.json.error.code, 'INVALID_REQUEST')

  const malformedApply = await request('/api/steam-achievements/apply', { method: 'POST', rawBody: '{"confirmToken":' })
  assert.equal(malformedApply.status, 400)
  assert.equal(malformedApply.json.error.code, 'INVALID_REQUEST')

  for (const [pathname, code] of [
    ['/api/steam-achievements/backups', 'INVALID_APP_ID'],
    ['/api/steam-achievements/backups?appId=', 'INVALID_APP_ID'],
    ['/api/steam-achievements/backups?appId=abc', 'INVALID_APP_ID'],
    ['/api/steam-achievements/backups?appId=0', 'INVALID_APP_ID'],
    ['/api/steam-achievements/backups?appId=4294967296', 'INVALID_APP_ID'],
  ]) {
    const result = await request(pathname)
    assert.equal(result.status, 400, pathname)
    assert.equal(result.json.ok, false)
    assert.equal(result.json.error.code, code)
  }
  for (const query of ['limit=abc', 'limit=-1', 'limit=1.5', 'appId=abc', 'appId=0', 'appId=']) {
    const result = await request(`/api/steam-achievements/history?${query}`)
    assert.equal(result.status, 400, query)
    assert.equal(result.json.ok, false)
  }
  const badLimit = await request('/api/steam-achievements/history?limit=abc')
  assert.equal(badLimit.json.error.code, 'INVALID_REQUEST')
  const badHistoryApp = await request('/api/steam-achievements/history?appId=abc')
  assert.equal(badHistoryApp.json.error.code, 'INVALID_APP_ID')

  for (const [body, status, code] of [
    [{ appId: '100' }, 400, 'INVALID_APP_ID'],
    [{ appId: 100, extra: true }, 400, 'INVALID_REQUEST'],
    [{}, 400, 'INVALID_APP_ID'],
  ]) {
    const result = await request('/api/steam-achievements/backups', { method: 'POST', body })
    assert.equal(result.status, status, JSON.stringify(body))
    assert.equal(result.json.error.code, code)
  }
  const badBackupJson = await request('/api/steam-achievements/backups', { method: 'POST', rawBody: 'not json' })
  assert.equal(badBackupJson.status, 400)
  assert.equal(badBackupJson.json.error.code, 'INVALID_REQUEST')
})

test('route maps manual backup failure to 500 BACKUP_FAILED', async (t) => {
  const { bridge, request } = await mount(t)
  bridge.exportError = new EngineError('export exploded', 'ENGINE_EXIT')
  const result = await request('/api/steam-achievements/backups', { method: 'POST', body: { appId: 100 } })
  assert.equal(result.status, 500)
  assert.equal(result.json.ok, false)
  assert.equal(result.json.error.code, 'BACKUP_FAILED')
  assert.match(result.json.error.message, /^备份失败：/)
  const history = await request('/api/steam-achievements/history')
  assert.deepEqual(history.json.entries, [])
})

test('route passes appId=OTHER isolation and POST body size limit', async (t) => {
  const { request } = await mount(t)
  const other = await request('/api/steam-achievements/backups', { method: 'POST', body: { appId: OTHER_APP } })
  assert.equal(other.status, 200)
  assert.equal(other.json.backup.appId, OTHER_APP)
  assert.equal(other.json.backup.appName, 'Other Game')
  const list100 = await request('/api/steam-achievements/backups?appId=100')
  assert.deepEqual(list100.json.backups, [])
  const list200 = await request('/api/steam-achievements/backups?appId=200')
  assert.equal(list200.json.backups.length, 1)

  const huge = await request('/api/steam-achievements/confirmations', {
    method: 'POST',
    rawBody: JSON.stringify({ action: 'unlock', appId: 100, achievementIds: ['ACH_BRAVO'], pad: 'x'.repeat(300 * 1024) }),
  })
  assert.equal(huge.status, 413)
  assert.equal(huge.json.error.code, 'INVALID_REQUEST')
})
