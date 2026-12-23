// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { EngineError } from '../../engine-bridge.mjs'
import { StudioStore } from '../../store.mjs'
import { APP, OTHER_APP, setup, expectStudioError } from './helpers.mjs'

test('manual backup saves the raw export, lists it, and appends a backup history entry', async (t) => {
  let clock = Date.UTC(2026, 11, 23, 12, 0, 0)
  const { bridge, service, store, dir } = await setup(t, { now: () => clock })
  const result = await service.createManualBackup({ appId: APP })
  assert.match(result.backup.file, /^manual-100-20261223T120000000Z-[0-9a-f]{8}\.json$/)
  assert.equal(result.backup.appId, APP)
  assert.equal(result.backup.appName, 'Test Game')
  assert.equal(result.backup.createdAt, '2026-12-23T12:00:00.000Z')
  assert.equal(result.backup.auto, false)
  assert.equal(result.backup.reason, 'manual')
  assert.equal(result.backup.bytes, bridge.exportSnapshots[0].raw.length)
  assert.equal(result.backup.path, path.join(dir, 'backups', result.backup.file))
  assert.deepEqual(await fs.readFile(result.backup.path), bridge.exportSnapshots[0].raw)
  assert.equal(bridge.writeCalls().length, 0)
  assert.deepEqual(bridge.calls.map(call => call.op), ['exportApp', 'listApps'])

  const expectedEntry = {
    id: result.historyEntry.id,
    createdAt: '2026-12-23T12:00:00.000Z',
    appId: APP,
    appName: 'Test Game',
    action: 'backup',
    requestedIds: [],
    results: [],
    summary: { succeeded: 0, failed: 0, skipped: 0 },
    backupFile: result.backup.file,
    restoredFrom: null,
    readbackMatched: null,
    engineVersion: '1.6.9-test',
    message: null,
    success: true,
    unexpectedChanges: [],
    importSummary: null,
  }
  assert.deepEqual(result.historyEntry, expectedEntry)
  assert.deepEqual(await service.listHistory({ limit: 50 }), [expectedEntry])
  assert.deepEqual(await service.listBackups(APP), [result.backup])
  assert.deepEqual(await service.listBackups(OTHER_APP), [])
  const rawHistory = await fs.readFile(store.historyFile, 'utf8')
  assert.equal(rawHistory.trim().split('\n').length, 1)
  assert.equal(rawHistory.includes('confirmToken'), false)
})

test('backup app name prefers export app_name over the app list', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { exportNames: { 100: 'Exported Game Name' } } })
  const result = await service.createManualBackup({ appId: APP })
  assert.equal(result.backup.appName, 'Exported Game Name')
  assert.deepEqual(bridge.calls.map(call => call.op), ['exportApp'])
  assert.equal(result.historyEntry.appName, 'Exported Game Name')
})

test('manual backup failure returns BACKUP_FAILED and leaves no file or history', async (t) => {
  const { bridge, service, store } = await setup(t)
  bridge.exportError = new EngineError('export exploded', 'ENGINE_EXIT')
  await assert.rejects(service.createManualBackup({ appId: APP }), error => {
    assert.equal(error.code, 'BACKUP_FAILED')
    assert.equal(error.status, 500)
    assert.match(error.message, /^备份失败：/)
    return true
  })
  assert.equal((await service.listHistory({ limit: 10 })).length, 0)
  assert.deepEqual(await service.listBackups(APP), [])
  assert.deepEqual(await fs.readdir(store.backupsDir).catch(() => []), [])
  assert.equal(bridge.writeCalls().length, 0)
})

test('manual backup validates its body strictly', async (t) => {
  const { service } = await setup(t)
  for (const [body, code] of [
    [null, 'INVALID_REQUEST'],
    [[], 'INVALID_REQUEST'],
    [{}, 'INVALID_APP_ID'],
    [{ appId: '100' }, 'INVALID_APP_ID'],
    [{ appId: 0 }, 'INVALID_APP_ID'],
    [{ appId: APP, extra: 1 }, 'INVALID_REQUEST'],
    [{ appId: APP, backupFile: 'x' }, 'INVALID_REQUEST'],
  ]) {
    await expectStudioError(service.createManualBackup(body), code, 400)
  }
})

test('backups are listed newest-first per app only, with absolute paths', async (t) => {
  let clock = Date.UTC(2026, 11, 23, 12, 0, 0)
  const { service, dir } = await setup(t, { now: () => clock })
  const first = await service.createManualBackup({ appId: APP })
  clock += 1500
  const second = await service.createManualBackup({ appId: APP })
  clock += 1500
  const other = await service.createManualBackup({ appId: OTHER_APP })
  clock += 1500
  const third = await service.createManualBackup({ appId: APP })
  const listed = await service.listBackups(APP)
  assert.deepEqual(listed.map(item => item.file), [third.backup.file, second.backup.file, first.backup.file])
  assert.equal(listed.every(item => item.appId === APP), true)
  assert.equal(listed.every(item => item.path === path.join(dir, 'backups', item.file)), true)
  assert.equal(listed.every(item => item.auto === false && item.reason === 'manual'), true)
  const otherList = await service.listBackups(OTHER_APP)
  assert.deepEqual(otherList.map(item => item.file), [other.backup.file])
  assert.equal(otherList[0].appName, 'Other Game')
})

test('history is append-only, newest-first, filterable by appId, limit-clamped and survives reload', async (t) => {
  let clock = Date.UTC(2026, 11, 23, 12, 0, 0)
  const { bridge, service, store, dir } = await setup(t, { now: () => clock })
  const manualA = await service.createManualBackup({ appId: APP }) // 0
  clock += 1000
  const c1 = await service.createConfirmation({ action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  clock += 1000
  const applied1 = await service.apply({ confirmToken: c1.confirmToken }) // history at t+2000
  clock += 1000
  const manualOther = await service.createManualBackup({ appId: OTHER_APP }) // t+3000
  clock += 1000
  const c3 = await service.createConfirmation({ action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA'] })
  clock += 1000
  const applied2 = await service.apply({ confirmToken: c3.confirmToken }) // t+5000
  clock += 1000
  const manualB = await service.createManualBackup({ appId: APP }) // t+6000

  const all = await service.listHistory({ limit: 100 })
  assert.deepEqual(all.map(entry => entry.id), [
    manualB.historyEntry.id, applied2.historyEntry.id, manualOther.historyEntry.id,
    applied1.historyEntry.id, manualA.historyEntry.id,
  ])
  assert.deepEqual(all.map(entry => entry.action), ['backup', 'lock', 'backup', 'unlock', 'backup'])
  assert.deepEqual(all.map(entry => entry.createdAt), [
    '2026-12-23T12:00:06.000Z', '2026-12-23T12:00:05.000Z', '2026-12-23T12:00:03.000Z',
    '2026-12-23T12:00:02.000Z', '2026-12-23T12:00:00.000Z',
  ])
  const appOnly = await service.listHistory({ limit: 100, appId: APP })
  assert.deepEqual(appOnly.map(entry => entry.id), [
    manualB.historyEntry.id, applied2.historyEntry.id, applied1.historyEntry.id, manualA.historyEntry.id,
  ])
  const limited = await service.listHistory({ limit: 2 })
  assert.deepEqual(limited.map(entry => entry.id), [manualB.historyEntry.id, applied2.historyEntry.id])
  assert.deepEqual((await service.listHistory({ limit: 0 })).map(entry => entry.id), [manualB.historyEntry.id])
  assert.equal((await service.listHistory({ limit: 100000 })).length, 5)

  // Persistence: a fresh store reads the same JSONL file.
  const store2 = new StudioStore({ dataDir: dir })
  const { ManualSteamService } = await import('../../manual-service.mjs')
  const service2 = new ManualSteamService({ bridge, store: store2 })
  assert.deepEqual(await service2.listHistory({ limit: 100 }), all)
  assert.deepEqual(await service2.listBackups(APP), await service.listBackups(APP))
  const lines = (await fs.readFile(store.historyFile, 'utf8')).trim().split('\n')
  assert.equal(lines.length, 5)
  for (const line of lines) assert.doesNotThrow(() => JSON.parse(line))
})

test('history reader skips malformed lines and filters non-whitelisted fields', async (t) => {
  const { service, store } = await setup(t)
  await service.createManualBackup({ appId: APP })
  const withExtras = {
    id: 'manual-extra', createdAt: '2026-12-23T12:00:00.000Z', appId: APP, appName: 'X', action: 'backup',
    requestedIds: [], results: [], summary: { succeeded: 0, failed: 0, skipped: 0 }, backupFile: null,
    restoredFrom: null, readbackMatched: null, engineVersion: null, message: null,
    confirmToken: 'SECRET-TOKEN', password: 'hunter2', steamUser: 'someone',
  }
  await fs.appendFile(store.historyFile, `not-json\n\n{"id":"bad-action","action":"bogus","appId":100}\n${JSON.stringify(withExtras)}\n`)
  const history = await service.listHistory({ limit: 50 })
  assert.equal(history.length, 2)
  assert.equal(history[0].id, 'manual-extra')
  assert.equal('confirmToken' in history[0], false)
  assert.equal('password' in history[0], false)
  assert.equal('steamUser' in history[0], false)
  assert.equal(JSON.stringify(history).includes('SECRET-TOKEN'), false)
})
