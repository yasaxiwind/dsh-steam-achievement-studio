// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { EngineError, buildImportArgs } from '../../engine-bridge.mjs'
import {
  StudioStore, buildBackupFileName, parseBackupFileName, parseImportedExport,
} from '../../store.mjs'
import {
  APP, OTHER_APP, setup, mount, expectStudioError, exportText, exportDocument, listFilesRecursive,
} from './p2-helpers.mjs'

const HISTORY_KEYS = [
  'id', 'createdAt', 'appId', 'appName', 'action', 'requestedIds', 'results', 'summary',
  'backupFile', 'restoredFrom', 'readbackMatched', 'engineVersion', 'message',
  'success', 'unexpectedChanges', 'importSummary',
]

// ------------------------------------------------------------ content GET (service)

test('getBackupContent returns the exact stored backup JSON bytes as UTF-8 text without touching the engine', async (t) => {
  const { bridge, service, dir } = await setup(t)
  const manual = await service.createManualBackup({ appId: APP })
  const raw = await fs.readFile(manual.backup.path)
  const callsBefore = bridge.calls.length
  const result = await service.getBackupContent({ appId: APP, file: manual.backup.file })
  assert.deepEqual(Object.keys(result).sort(), ['appId', 'bytes', 'content', 'file'])
  assert.equal(result.appId, APP)
  assert.equal(result.file, manual.backup.file)
  assert.equal(result.bytes, raw.length)
  assert.equal(result.content, raw.toString('utf8'))
  JSON.parse(result.content)
  assert.equal(bridge.calls.length, callsBefore, 'content GET is a pure local read')
  assert.equal(JSON.stringify(result).includes('confirmToken'), false)
  assert.equal(JSON.stringify(result).includes(dir), false, 'path is not included in content payload')

  const canonical = await fs.realpath(dir)
  assert.equal(result.content.includes(canonical), false)
})

test('getBackupContent validates appId/file strictly and maps not-found/wrong-app/corrupt errors', async (t) => {
  const { service, dir } = await setup(t)
  const manual = await service.createManualBackup({ appId: APP })
  const other = await service.createManualBackup({ appId: OTHER_APP })
  for (const appId of [0, -1, 1.5, '100', null, undefined, Number.NaN, 4_294_967_296]) {
    await expectStudioError(service.getBackupContent({ appId, file: manual.backup.file }), 'INVALID_APP_ID', 400)
  }
  const badFiles = [
    '', '.', '..', '../x.json', 'a/b.json', 'a\\b.json', '/etc/passwd', 'notes.txt',
    `${manual.backup.file}.meta.json`, manual.backup.file.replace('.json', '.txt'),
    manual.backup.file.replace(/[0-9a-f]{8}\.json$/, 'DEADBEEF.json'),
    manual.backup.file.replace(/-100-/, '-0-'),
    42, null, undefined, {},
  ]
  for (const file of badFiles) {
    await expectStudioError(service.getBackupContent({ appId: APP, file }), 'INVALID_BACKUP_FILE', 400)
  }
  // Generated grammar but missing file.
  await expectStudioError(
    service.getBackupContent({ appId: APP, file: 'manual-100-20261223T000000000Z-deadbeef.json' }),
    'BACKUP_NOT_FOUND', 404,
  )
  // Real backup belonging to another app.
  await expectStudioError(service.getBackupContent({ appId: APP, file: other.backup.file }), 'BACKUP_NOT_FOUND', 404)
  await expectStudioError(service.getBackupContent({ appId: OTHER_APP, file: manual.backup.file }), 'BACKUP_NOT_FOUND', 404)
  // Corrupt bytes under a valid generated name.
  const full = path.join(dir, 'backups', manual.backup.file)
  const original = await fs.readFile(full)
  await fs.writeFile(full, 'not a backup json SECRET-GARBAGE')
  await expectStudioError(service.getBackupContent({ appId: APP, file: manual.backup.file }), 'INVALID_BACKUP_FILE', 400)
  await fs.writeFile(full, original)
  const restored = await service.getBackupContent({ appId: APP, file: manual.backup.file })
  assert.equal(restored.content, original.toString('utf8'))
})

// ------------------------------------------------------------ content GET (route)

test('GET /backups/content returns {ok:true, appId, file, bytes, content} and safe errors over HTTP', async (t) => {
  const { bridge, request, dir } = await mount(t)
  const manual = await request('/api/steam-achievements/backups', { method: 'POST', body: { appId: APP } })
  assert.equal(manual.status, 200)
  const file = manual.json.backup.file
  const raw = await fs.readFile(path.join(dir, 'backups', file))
  const callsBefore = bridge.calls.length
  const content = await request(`/api/steam-achievements/backups/content?appId=100&file=${encodeURIComponent(file)}`)
  assert.equal(content.status, 200)
  assert.equal(content.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(content.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Object.keys(content.json).sort(), ['appId', 'bytes', 'content', 'file', 'ok'])
  assert.equal(content.json.ok, true)
  assert.equal(content.json.appId, APP)
  assert.equal(content.json.file, file)
  assert.equal(content.json.bytes, raw.length)
  assert.equal(content.json.content, raw.toString('utf8'))
  assert.equal(content.text.includes('confirmToken'), false)
  assert.equal(bridge.calls.length, callsBefore, 'GET content never calls the engine')

  for (const query of [
    `?file=${encodeURIComponent(file)}`,
    `?appId=abc&file=${encodeURIComponent(file)}`,
    `?appId=0&file=${encodeURIComponent(file)}`,
    `?appId=-1&file=${encodeURIComponent(file)}`,
    `?appId=1.5&file=${encodeURIComponent(file)}`,
    `?appId=4294967296&file=${encodeURIComponent(file)}`,
    `?appId=&file=${encodeURIComponent(file)}`,
  ]) {
    const bad = await request(`/api/steam-achievements/backups/content${query}`)
    assert.equal(bad.status, 400, query)
    assert.equal(bad.json.ok, false)
    assert.equal(bad.json.error.code, 'INVALID_APP_ID', query)
    assert.equal(bad.json.content, undefined)
  }
  for (const badFile of [
    '', '%2e%2e%2fsecret.json', '..%5C..%5Csecret.json', '%2Fetc%2Fpasswd',
    `${encodeURIComponent(file)}.meta.json`, 'notes.txt', 'x.json',
    encodeURIComponent(file.replace(/[0-9a-f]{8}\.json$/, 'DEADBEEF.json')),
  ]) {
    const bad = await request(`/api/steam-achievements/backups/content?appId=100&file=${badFile}`)
    assert.equal(bad.status, 400, `file=${badFile}`)
    assert.deepEqual(bad.json.ok, false)
    assert.equal(bad.json.error.code, 'INVALID_BACKUP_FILE', `file=${badFile}`)
    assert.equal(bad.text.includes('SECRET'), false)
  }
  const missing = await request('/api/steam-achievements/backups/content?appId=100&file=manual-100-20261223T000000000Z-deadbeef.json')
  assert.equal(missing.status, 404)
  assert.equal(missing.json.ok, false)
  assert.equal(missing.json.error.code, 'BACKUP_NOT_FOUND')

  const other = await request('/api/steam-achievements/backups', { method: 'POST', body: { appId: OTHER_APP } })
  const wrongApp = await request(`/api/steam-achievements/backups/content?appId=100&file=${encodeURIComponent(other.json.backup.file)}`)
  assert.equal(wrongApp.status, 404)
  assert.equal(wrongApp.json.error.code, 'BACKUP_NOT_FOUND')
  // Corrupt backup of app 100 -> 400 and no raw/corrupt body in the error.
  const second = await request('/api/steam-achievements/backups', { method: 'POST', body: { appId: APP } })
  await fs.writeFile(path.join(dir, 'backups', second.json.backup.file), 'CORRUPT-SECRET-MARKER')
  const corrupt = await request(`/api/steam-achievements/backups/content?appId=100&file=${encodeURIComponent(second.json.backup.file)}`)
  assert.equal(corrupt.status, 400)
  assert.equal(corrupt.json.ok, false)
  assert.equal(corrupt.json.error.code, 'INVALID_BACKUP_FILE')
  assert.equal(corrupt.text.includes('CORRUPT-SECRET-MARKER'), false)
})

// ------------------------------------------------------------ import (service/route)

test('import backup saves a NEW imported-* local backup verbatim, appends import-backup history, never touches the engine', async (t) => {
  const { bridge, service, store, dir } = await setup(t)
  const content = exportText({ appId: APP, appName: 'Imported Game' })
  const bytes = Buffer.from(content, 'utf8')
  const result = await service.importBackup({ appId: APP, content })
  assert.deepEqual(Object.keys(result).sort(), ['backup', 'historyEntry'])
  assert.deepEqual(Object.keys(result.backup).sort(), ['appId', 'appName', 'auto', 'bytes', 'createdAt', 'file', 'path', 'reason'])
  assert.match(result.backup.file, /^imported-100-\d{8}T\d{9}Z-[0-9a-f]{8}\.json$/)
  assert.equal(result.backup.appId, APP)
  assert.equal(result.backup.appName, 'Imported Game')
  assert.equal(result.backup.auto, false)
  assert.equal(result.backup.reason, 'imported')
  assert.equal(result.backup.bytes, bytes.length)
  assert.equal(result.backup.path, path.join(dir, 'backups', result.backup.file))
  assert.equal(Number.isFinite(Date.parse(result.backup.createdAt)), true)
  assert.deepEqual(await fs.readFile(result.backup.path), bytes, 'imported content stored verbatim')
  const sidecar = JSON.parse(await fs.readFile(`${result.backup.path}.meta.json`, 'utf8'))
  assert.equal(sidecar.file, result.backup.file)
  assert.equal(sidecar.appId, APP)
  assert.equal(sidecar.reason, 'imported')
  assert.equal(sidecar.auto, false)
  assert.equal(sidecar.appName, 'Imported Game')
  assert.equal(sidecar.createdAt, result.backup.createdAt)
  assert.equal(sidecar.bytes, bytes.length)

  assert.equal(bridge.calls.length, 0, 'non-empty app_name: no engine/list call at all for import')
  assert.equal(bridge.writeCalls().length, 0)
  assert.equal(bridge.exportSnapshots.length, 0)
  assert.equal(bridge.importBackupCalls, undefined)
  assert.equal(service.pendingConfirmationCount, 0, 'import needs no confirmation token')
  assert.equal(service.isBusy, false)

  const h = result.historyEntry
  assert.deepEqual(Object.keys(h).sort(), [...HISTORY_KEYS].sort())
  assert.equal(typeof h.id, 'string')
  assert.equal(Number.isFinite(Date.parse(h.createdAt)), true)
  assert.equal(h.appId, APP)
  assert.equal(h.appName, 'Imported Game')
  assert.equal(h.action, 'import-backup')
  assert.deepEqual(h.requestedIds, [])
  assert.deepEqual(h.results, [])
  assert.deepEqual(h.summary, { succeeded: 0, failed: 0, skipped: 0 })
  assert.equal(h.backupFile, result.backup.file)
  assert.equal(h.restoredFrom, null)
  assert.equal(h.readbackMatched, null)
  assert.equal(h.engineVersion, '1.6.9-test')
  assert.equal(h.success, true)
  assert.deepEqual(h.unexpectedChanges, [])
  assert.equal(h.importSummary, null)
  assert.match(h.message, /本地备份/)
  assert.match(h.message, /Steam/)
  assert.match(h.message, /尚未|未写入|未还原/)

  assert.deepEqual(await service.listHistory({ limit: 10 }), [h])
  const rawHistory = await fs.readFile(store.historyFile, 'utf8')
  assert.equal(rawHistory.includes('confirmToken'), false)
  assert.equal(rawHistory.includes('"action":"import-backup"'), true)

  // Appears in the list for its app only, with the same DTO fields and reason imported.
  const listed = await service.listBackups(APP)
  assert.deepEqual(listed, [result.backup])
  assert.deepEqual(await service.listBackups(OTHER_APP), [])
  assert.equal(JSON.stringify(listed).includes('confirmToken'), false)
})

test('imported backup is restorable through the existing confirmation/apply restore flow', async (t) => {
  const { bridge, service } = await setup(t)
  const content = exportText({ appId: APP, appName: 'Imported Game' })
  const imported = await service.importBackup({ appId: APP, content })
  // Diverged live state: Alpha/Charlie locked, Bravo unlocked-ahead? Zulu achieved.
  bridge.setAchieved(APP, 'ACH_ALPHA', false)
  bridge.setAchieved(APP, 'ACH_BRAVO', false)
  bridge.setAchieved(APP, 'ACH_ZULU', true)
  bridge.stats.set(APP, 99)

  // Imported backup names are accepted by the real engine-bridge argv builder too.
  const args = buildImportArgs(imported.backup.path, APP)
  assert.deepEqual(args, ['--stealth', 'import', '--app-id', '100', imported.backup.path])
  assert.throws(() => buildImportArgs(imported.backup.path, OTHER_APP), error => error.code === 'INVALID_BACKUP_FILE')

  const confirmation = await service.createConfirmation({ action: 'restore', appId: APP, backupFile: imported.backup.file })
  assert.equal(confirmation.preview.action, 'restore')
  assert.equal(confirmation.preview.backup.file, imported.backup.file)
  assert.equal(confirmation.preview.backup.reason, 'imported')
  assert.equal(confirmation.preview.backup.auto, false)
  assert.equal(confirmation.preview.backup.bytes, imported.backup.bytes)
  assert.equal(bridge.writeCalls().length, 0, 'restore confirmation is a pure local read')

  const restored = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(restored.success, true)
  assert.equal(restored.action, 'restore')
  assert.equal(restored.restoredFrom, imported.backup.file)
  assert.equal(restored.backup.reason, 'pre-restore')
  const importCalls = bridge.calls.filter(call => call.op === 'importBackup')
  assert.equal(importCalls.length, 1)
  assert.equal(importCalls[0].appId, APP)
  assert.equal(importCalls[0].path, imported.backup.path)
  assert.equal(restored.importSummary.achievements_applied, 4)
  assert.equal(restored.importSummary.stats_applied, 1)
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: true, ACH_BRAVO: true, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  })
  assert.equal(bridge.stats.get(APP), 7)
  // The imported file is still listed and intact after restore.
  const listed = await service.listBackups(APP)
  assert.equal(listed.some(item => item.file === imported.backup.file && item.reason === 'imported' && item.auto === false), true)
  assert.deepEqual(await fs.readFile(imported.backup.path), Buffer.from(content, 'utf8'))
  const history = await service.listHistory({ limit: 10 })
  assert.deepEqual(history.map(entry => entry.action), ['restore', 'import-backup'])
  assert.equal(history[0].restoredFrom, imported.backup.file)
})

test('import app name resolution: export app_name, else module lookup, else App <id>; control chars sanitized', async (t) => {
  // Empty export app_name -> module lookup through bridge.listApps.
  const a = await setup(t)
  const looked = await a.service.importBackup({ appId: APP, content: exportText({ appId: APP, appName: '' }) })
  assert.equal(looked.backup.appName, 'Test Game')
  assert.equal(looked.historyEntry.appName, 'Test Game')
  assert.deepEqual(a.bridge.calls.map(call => call.op), ['listApps'])
  assert.equal(a.bridge.writeCalls().length, 0)

  // Whitespace-only app_name -> lookup too.
  const b = await setup(t)
  const spaced = await b.service.importBackup({ appId: APP, content: exportText({ appId: APP, appName: '   ' }) })
  assert.equal(spaced.backup.appName, 'Test Game')
  assert.deepEqual(b.bridge.calls.map(call => call.op), ['listApps'])

  // Lookup failure -> App <id> fallback (still success, no engine write).
  const c = await setup(t)
  c.bridge.listAppsError = new EngineError('list apps exploded', 'ENGINE_EXIT')
  const fallback = await c.service.importBackup({ appId: APP, content: exportText({ appId: APP, appName: '' }) })
  assert.equal(fallback.backup.appName, 'App 100')
  assert.equal(fallback.historyEntry.appName, 'App 100')
  assert.deepEqual(c.bridge.calls.map(call => call.op), ['listApps'])
  assert.equal(c.bridge.writeCalls().length, 0)
  assert.equal((await c.service.listBackups(APP))[0].appName, 'App 100')
  assert.equal((await c.service.listHistory({ limit: 5 }))[0].appName, 'App 100')

  // Non-empty export app_name wins over the app list and control chars are sanitized.
  const d = await setup(t)
  const sanitized = await d.service.importBackup({ appId: APP, content: exportText({ appId: APP, appName: 'X\u0000Y\nZ\tGame' }) })
  assert.equal(sanitized.backup.appName, 'X Y Z Game')
  assert.equal(sanitized.historyEntry.appName, 'X Y Z Game')
  assert.equal(d.bridge.calls.length, 0)
})

test('POST /backups/import works over HTTP and the backup appears in list/content/restore routes', async (t) => {
  const { bridge, request } = await mount(t)
  const content = exportText({ appId: APP, appName: 'Imported Game' })
  const imported = await request('/api/steam-achievements/backups/import', { method: 'POST', body: { appId: APP, content } })
  assert.equal(imported.status, 200)
  assert.equal(imported.json.ok, true)
  assert.equal(imported.json.backup.reason, 'imported')
  assert.equal(imported.json.backup.auto, false)
  assert.match(imported.json.backup.file, /^imported-100-\d{8}T\d{9}Z-[0-9a-f]{8}\.json$/)
  assert.equal(imported.json.historyEntry.action, 'import-backup')
  assert.equal(imported.json.historyEntry.backupFile, imported.json.backup.file)
  assert.equal(bridge.writeCalls().length, 0, 'import route never writes to Steam')
  assert.equal(bridge.exportSnapshots.length, 0)

  const listed = await request('/api/steam-achievements/backups?appId=100')
  assert.equal(listed.status, 200)
  assert.deepEqual(listed.json.backups, [imported.json.backup])
  assert.equal(listed.text.includes('confirmToken'), false)
  const other = await request('/api/steam-achievements/backups?appId=200')
  assert.deepEqual(other.json.backups, [])

  const contentResponse = await request(`/api/steam-achievements/backups/content?appId=100&file=${encodeURIComponent(imported.json.backup.file)}`)
  assert.equal(contentResponse.status, 200)
  assert.equal(contentResponse.json.content, content)

  const history = await request('/api/steam-achievements/history')
  assert.equal(history.status, 200)
  assert.deepEqual(history.json.entries, [imported.json.historyEntry])
  assert.equal(history.text.includes('confirmToken'), false)
  const filtered = await request('/api/steam-achievements/history?appId=200')
  assert.deepEqual(filtered.json.entries, [])

  // Restore the imported backup through the routes.
  bridge.setAchieved(APP, 'ACH_BRAVO', false)
  bridge.setAchieved(APP, 'ACH_ZULU', true)
  const confirmRestore = await request('/api/steam-achievements/confirmations', {
    method: 'POST', body: { action: 'restore', appId: 100, backupFile: imported.json.backup.file },
  })
  assert.equal(confirmRestore.status, 200)
  assert.equal(confirmRestore.json.preview.backup.reason, 'imported')
  const applied = await request('/api/steam-achievements/apply', { method: 'POST', body: { confirmToken: confirmRestore.json.confirmToken } })
  assert.equal(applied.status, 200)
  assert.equal(applied.json.ok, true)
  assert.equal(applied.json.success, true)
  assert.equal(applied.json.restoredFrom, imported.json.backup.file)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, true)
  assert.equal(bridge.achievementState(APP).ACH_ZULU, false)
})

test('import rejects bad bodies/content with safe JSON errors and creates no file or history', async (t) => {
  const { bridge, service, store, dir } = await setup(t)
  const valid = exportText({ appId: APP, appName: 'Imported Game' })
  const beforeCalls = bridge.calls.length
  const cases = [
    [null, 'INVALID_REQUEST', 400],
    [[], 'INVALID_REQUEST', 400],
    ['x', 'INVALID_REQUEST', 400],
    [42, 'INVALID_REQUEST', 400],
    [{}, 'INVALID_APP_ID', 400],
    [{ content: valid }, 'INVALID_APP_ID', 400],
    [{ appId: '100', content: valid }, 'INVALID_APP_ID', 400],
    [{ appId: 0, content: valid }, 'INVALID_APP_ID', 400],
    [{ appId: -1, content: valid }, 'INVALID_APP_ID', 400],
    [{ appId: 1.5, content: valid }, 'INVALID_APP_ID', 400],
    [{ appId: 4_294_967_296, content: valid }, 'INVALID_APP_ID', 400],
    [{ appId: APP }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: null }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: 123 }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: [] }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: {} }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: valid, extra: true }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: valid, confirmToken: 'x' }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: valid, backupFile: 'x' }, 'INVALID_REQUEST', 400],
    [{ appId: APP, content: '' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: '   \n\t ' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: 'x'.repeat(2_000_001) }, 'INVALID_REQUEST', 413],
    [{ appId: APP, content: `${valid}${' '.repeat(2_000_000)}` }, 'INVALID_REQUEST', 413],
    [{ appId: APP, content: 'not json' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: 'null' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: '[]' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: '"text"' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: '{}' }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: JSON.stringify({ format_version: 2, apps: [] }) }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: JSON.stringify({ format_version: 1, apps: {} }) }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: JSON.stringify({ format_version: 1, apps: [] }) }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: JSON.stringify({ format_version: 1 }) }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: JSON.stringify(exportDocument({ appId: OTHER_APP })) }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({
        format_version: 1,
        apps: [exportDocument({ appId: APP }).apps[0], exportDocument({ appId: OTHER_APP }).apps[0]],
      }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({
        format_version: 1,
        apps: [exportDocument({ appId: APP }).apps[0], exportDocument({ appId: APP }).apps[0]],
      }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({ format_version: 1, apps: [{ ...exportDocument({ appId: APP }).apps[0], app_id: '100' }] }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({ format_version: 1, apps: [{ ...exportDocument({ appId: APP }).apps[0], app_name: 'x', achievements: {}, stats: [] }] }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({ format_version: 1, apps: [{ ...exportDocument({ appId: APP }).apps[0], app_name: 'x', achievements: [], stats: null }] }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({
        format_version: 1,
        apps: [{ app_id: APP, app_name: 'x', achievements: [{ id: 'A', is_achieved: 'yes', permission: 0 }], stats: [] }],
      }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({
        format_version: 1,
        apps: [{ app_id: APP, app_name: 'x', achievements: [{ id: '', is_achieved: true, permission: 0 }], stats: [] }],
      }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{
      appId: APP,
      content: JSON.stringify({
        format_version: 1,
        apps: [{ app_id: APP, app_name: 'x', achievements: [{ id: 'A', is_achieved: true, permission: 1.5 }], stats: [] }],
      }),
    }, 'INVALID_BACKUP_FILE', 400],
    [{ appId: APP, content: '{"format_version":1,"apps":[],"x":"\ud800"}' }, 'INVALID_BACKUP_FILE', 400],
  ]
  for (const [body, code, status] of cases) {
    await assert.rejects(service.importBackup(body), error => {
      assert.equal(error.code, code, `body ${JSON.stringify(body)?.slice(0, 90)} -> ${error.code} ${error.message}`)
      assert.equal(error.status, status, `body ${JSON.stringify(body)?.slice(0, 90)}`)
      assert.equal(error instanceof EngineError, true)
      assert.equal(typeof error.message, 'string')
      return true
    })
  }
  assert.equal(bridge.calls.length, beforeCalls, 'invalid imports never call the engine or app lookup')
  assert.equal(bridge.writeCalls().length, 0)
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(service.isBusy, false)
  assert.deepEqual(await service.listBackups(APP), [])
  assert.deepEqual(await service.listBackups(OTHER_APP), [])
  assert.deepEqual(await service.listHistory({ limit: 50 }), [])
  assert.deepEqual(await listFilesRecursive(path.join(dir, 'backups')), [], 'no backup file or sidecar was created')
  assert.equal(await fs.stat(store.historyFile).then(() => true, () => false), false, 'no history file was created')
})

test('import content boundary: exactly 2,000,000 characters is accepted; BOM-prefixed UTF-8 is accepted', async (t) => {
  const a = await setup(t)
  const base = exportText({ appId: APP, appName: 'Boundary Game' })
  const padded = `${base}${' '.repeat(2_000_000 - base.length)}`
  assert.equal(padded.length, 2_000_000)
  const max = await a.service.importBackup({ appId: APP, content: padded })
  assert.equal(max.backup.reason, 'imported')
  assert.equal(max.backup.bytes, Buffer.byteLength(padded, 'utf8'))
  assert.equal((await a.service.listHistory({ limit: 5 }))[0].action, 'import-backup')

  const b = await setup(t)
  const bom = `\uFEFF${exportText({ appId: APP, appName: 'BOM Game' })}`
  const result = await b.service.importBackup({ appId: APP, content: bom })
  assert.equal(result.backup.appName, 'BOM Game')
  assert.deepEqual(await fs.readFile(result.backup.path), Buffer.from(bom, 'utf8'), 'BOM bytes preserved verbatim')
  assert.equal(await b.service.getBackupContent({ appId: APP, file: result.backup.file }).then(item => item.content), bom)
})

test('import is serialized by the busy lock: valid import during a gated apply gets BUSY 409, then succeeds', async (t) => {
  const { bridge, service, dir } = await setup(t)
  const confirmation = await (await import('./helpers.mjs')).confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  let releaseGate
  const gate = new Promise(resolve => { releaseGate = resolve })
  let startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  bridge.onWrite = async () => { startedResolve(); await gate; return undefined }
  const running = service.apply({ confirmToken: confirmation.confirmToken })
  await started
  assert.equal(service.isBusy, true)
  const content = exportText({ appId: APP, appName: 'Busy Import' })
  await expectStudioError(service.importBackup({ appId: APP, content }), 'BUSY', 409)
  // GET content is a pure local read: it keeps its own not-found error even while busy.
  await expectStudioError(
    service.getBackupContent({ appId: APP, file: 'manual-100-20261223T000000000Z-deadbeef.json' }),
    'BACKUP_NOT_FOUND', 404,
  )
  const backupsDuringBusy = await service.listBackups(APP)
  assert.equal(backupsDuringBusy.some(item => item.reason === 'imported'), false, 'no imported backup created during busy')
  assert.equal(backupsDuringBusy.length, 1, 'only the in-flight apply pre-write backup exists so far')
  assert.equal((await service.listHistory({ limit: 10 })).length, 0)
  releaseGate()
  const applied = await running
  assert.equal(applied.success, true)
  const imported = await service.importBackup({ appId: APP, content })
  assert.equal(imported.backup.reason, 'imported')
  assert.equal((await service.listBackups(APP)).length, 2, 'pre-unlock backup + imported backup')
  assert.equal((await service.listBackups(APP)).some(item => item.reason === 'imported'), true)
  assert.equal((await service.listHistory({ limit: 10 })).map(entry => entry.action).join(','), 'import-backup,unlock')
  assert.equal(dir.length > 0, true)
})
