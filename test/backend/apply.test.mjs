// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { EngineError } from '../../engine-bridge.mjs'
import { APP, OTHER_APP, setup, expectStudioError, confirm } from './helpers.mjs'

const BRAVO_CHARLIE = ['ACH_BRAVO', 'ACH_CHARLIE', 'ACH_ALPHA', 'ACH_DELTA', 'ACH_MISSING']

test('apply unlock: preflight token -> pre-write backup -> explicit unlock -> readback -> history', async (t) => {
  const { bridge, service, store, dir } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: BRAVO_CHARLIE })
  assert.deepEqual(confirmation.preview.items.map(item => item.id), ['ACH_BRAVO', 'ACH_CHARLIE'])
  const callsBeforeApply = bridge.calls.length

  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.equal(result.action, 'unlock')
  assert.equal(result.appId, APP)
  assert.equal(result.appName, 'Test Game')
  assert.equal(result.restoredFrom, null)
  assert.equal(result.importSummary, null)
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'success', reason: null, before: false, after: true },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'success', reason: null, before: false, after: true },
  ])
  assert.deepEqual(result.summary, { succeeded: 2, failed: 0, skipped: 0 })
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.unexpectedChanges, [])
  assert.equal(result.message, null)

  // Ordering: export (backup) happens before the write; readback happens after.
  const applyCalls = bridge.calls.slice(callsBeforeApply).map(call => call.op)
  assert.deepEqual(applyCalls, ['exportApp', 'unlock', 'listAchievements'])
  assert.deepEqual(bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_BRAVO', 'ACH_CHARLIE'] }])
  assert.equal(bridge.lockCalls().length, 0)

  // Exact ids: filtered/protected/already/unknown never reach the engine.
  const written = bridge.unlockCalls()[0].ids
  assert.deepEqual(written, ['ACH_BRAVO', 'ACH_CHARLIE'])
  for (const forbidden of ['ACH_ALPHA', 'ACH_DELTA', 'ACH_ECHO', 'ACH_MISSING']) assert.equal(written.includes(forbidden), false)

  // Final state: only requested writable achievements changed.
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: true, ACH_BRAVO: true, ACH_CHARLIE: true, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  })
  assert.equal(result.achievements.length, 6)
  assert.equal(result.achievements.find(item => item.id === 'ACH_BRAVO').isAchieved, true)

  // Backup holds the original pre-write export bytes verbatim.
  assert.equal(result.backup.auto, true)
  assert.equal(result.backup.reason, 'pre-unlock')
  assert.equal(result.backup.appId, APP)
  assert.equal(result.backup.appName, 'Test Game')
  assert.match(result.backup.file, /^auto-pre-unlock-100-\d{8}T\d{9}Z-[0-9a-f]{8}\.json$/)
  assert.equal(result.backup.path, join(dir, 'backups', result.backup.file))
  const saved = await fs.readFile(result.backup.path)
  assert.deepEqual(saved, bridge.exportSnapshots[0].raw)
  assert.equal(result.backup.bytes, saved.length)
  const preSnapshot = JSON.parse(saved.toString('utf8'))
  assert.equal(preSnapshot.apps[0].achievements.find(item => item.id === 'ACH_BRAVO').is_achieved, false, 'snapshot is pre-write state')

  // History entry persisted and complete; no token anywhere.
  const history = await service.listHistory({ limit: 50 })
  assert.equal(history.length, 1)
  assert.deepEqual(history[0], result.historyEntry)
  assert.equal(history[0].action, 'unlock')
  assert.deepEqual(history[0].requestedIds, ['ACH_BRAVO', 'ACH_CHARLIE'])
  assert.deepEqual(history[0].results, result.results)
  assert.deepEqual(history[0].summary, { succeeded: 2, failed: 0, skipped: 0 })
  assert.equal(history[0].backupFile, result.backup.file)
  assert.equal(history[0].restoredFrom, null)
  assert.equal(history[0].readbackMatched, true)
  assert.equal(history[0].engineVersion, '1.6.9-test')
  assert.equal(history[0].success, true)
  const rawHistory = await fs.readFile(store.historyFile, 'utf8')
  assert.equal(rawHistory.includes(confirmation.confirmToken), false)
  assert.equal(rawHistory.trim().split('\n').length, 1)
  assert.equal(JSON.stringify(history).includes(confirmation.confirmToken), false)
  const backups = await service.listBackups(APP)
  assert.deepEqual(backups, [result.backup])
  assert.deepEqual(await service.listBackups(OTHER_APP), [])
})

test('apply lock: only the chosen unlocked writable item is locked; backup reason pre-lock', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, {
    action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA', 'ACH_BRAVO', 'ACH_DELTA', 'ACH_ECHO', 'ACH_MISSING'],
  })
  assert.deepEqual(confirmation.preview.items.map(item => item.id), ['ACH_ALPHA'])
  assert.deepEqual(confirmation.preview.skipped.map(item => item.reason), ['already-locked', 'protected', 'protected', 'not-found'])
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.equal(result.action, 'lock')
  assert.deepEqual(result.results, [
    { id: 'ACH_ALPHA', name: 'Alpha', outcome: 'success', reason: null, before: true, after: false },
  ])
  assert.deepEqual(bridge.lockCalls(), [{ op: 'lock', appId: APP, ids: ['ACH_ALPHA'] }])
  assert.equal(bridge.unlockCalls().length, 0)
  assert.equal(result.backup.reason, 'pre-lock')
  assert.equal(result.backup.auto, true)
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: false, ACH_BRAVO: false, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  })
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history[0].action, 'lock')
  assert.equal(history[0].readbackMatched, true)
  assert.equal(history[0].success, true)
})

test('engine reports success but readback is unchanged -> failed / readback-mismatch, honest 200-style result', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.writeNoStateChange = true
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'failed', reason: 'readback-mismatch', before: false, after: false },
  ])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 1, skipped: 0 })
  assert.match(result.message, /未达到目标状态/)
  assert.equal(result.achievements.find(item => item.id === 'ACH_BRAVO').isAchieved, false)
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.equal(history[0].readbackMatched, false)
  assert.equal(history[0].message, result.message)
  assert.deepEqual(history[0].results, result.results)
  assert.equal((await service.listBackups(APP)).length, 1, 'backup still recorded for the attempt')
})

test('partial engine failure records success for one item and engine-failed for the other', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_CHARLIE'] })
  bridge.failIds.add('ACH_CHARLIE')
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'success', reason: null, before: false, after: true },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'failed', reason: 'engine-failed', before: false, after: false },
  ])
  assert.deepEqual(result.summary, { succeeded: 1, failed: 1, skipped: 0 })
  assert.match(result.message, /引擎未确认 1 项/)
  assert.match(result.message, /回读显示 1 项未达到目标状态/)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, true)
  assert.equal(bridge.achievementState(APP).ACH_CHARLIE, false)
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.deepEqual(history[0].summary, { succeeded: 1, failed: 1, skipped: 0 })
  assert.deepEqual(history[0].results, result.results)
})

test('engine exit non-zero reports every item failed, still reads back and records the failure', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_CHARLIE'] })
  bridge.onWrite = async () => ({
    code: 1, signal: null, timedOut: false, stdout: '', stderr: 'Steam did not store the achievements', results: null, parseError: null,
  })
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.results.map(item => [item.id, item.outcome, item.reason, item.after]), [
    ['ACH_BRAVO', 'failed', 'engine-failed', false],
    ['ACH_CHARLIE', 'failed', 'engine-failed', false],
  ])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 2, skipped: 0 })
  assert.match(result.message, /退出码 1/)
  assert.match(result.message, /Steam did not store the achievements/)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, false)
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.equal(history[0].engineVersion, '1.6.9-test')
})

test('engine exit non-zero with target state reached: readbackMatched true but outcome/success remain false', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.onWrite = async (op, appId, ids) => {
    bridge.setAchieved(appId, ids[0], true)
    return { code: 1, signal: null, timedOut: false, stdout: '', stderr: 'store failed', results: [{ id: ids[0], success: true }], parseError: null }
  }
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.readbackMatched, true)
  assert.equal(result.success, false)
  assert.equal(result.results[0].outcome, 'failed')
  assert.equal(result.results[0].reason, 'engine-failed')
  assert.equal(result.results[0].after, true)
  assert.equal(result.message.includes('退出码 1'), true)
  assert.equal((await service.listHistory({ limit: 5 }))[0].readbackMatched, true)
  assert.equal((await service.listHistory({ limit: 5 }))[0].success, false)
})

test('unrelated achievement changing during the write is reported as unexpectedChanges and fails readbackMatched', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.unexpectedFlipIds = ['ACH_ZULU']
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.readbackMatched, false)
  assert.equal(result.success, false)
  assert.deepEqual(result.unexpectedChanges, [{ id: 'ACH_ZULU', from: false, to: true }])
  assert.deepEqual(result.summary, { succeeded: 1, failed: 0, skipped: 0 })
  assert.match(result.message, /1 项其他成就状态发生变化/)
  assert.equal(result.results[0].outcome, 'success')
  const history = await service.listHistory({ limit: 5 })
  assert.deepEqual(history[0].unexpectedChanges, [{ id: 'ACH_ZULU', from: false, to: true }])
  assert.equal(history[0].success, false)
  assert.equal(history[0].readbackMatched, false)
})

test('failed post-write readback marks items readback-failed with after=null and empty achievements', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_CHARLIE'] })
  bridge.listAchievementsErrorOnce = new EngineError('readback exploded', 'ENGINE_EXIT')
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'failed', reason: 'readback-failed', before: false, after: null },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'failed', reason: 'readback-failed', before: false, after: null },
  ])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 2, skipped: 0 })
  assert.deepEqual(result.achievements, [])
  assert.deepEqual(result.unexpectedChanges, [])
  assert.match(result.message, /回读失败/)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, true, 'write did happen; only readback failed')
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].readbackMatched, false)
  assert.equal(history[0].results[0].after, null)
})

test('engine timeout after invocation returns failed results and records history', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.writeTimeout = true
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.results[0].outcome, 'failed')
  assert.equal(result.results[0].reason, 'engine-failed')
  assert.equal(result.results[0].after, false)
  assert.match(result.message, /超时/)
  assert.equal((await service.listHistory({ limit: 5 })).length, 1)
})

test('pre-write backup failure aborts with BACKUP_FAILED 500, calls no write and records no history', async (t) => {
  const { bridge, service, store } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.exportError = new EngineError('export exploded', 'ENGINE_EXIT')
  await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
    assert.equal(error.code, 'BACKUP_FAILED')
    assert.equal(error.status, 500)
    assert.match(error.message, /写前备份失败/)
    assert.match(error.message, /未调用写入命令/)
    return true
  })
  assert.equal(bridge.exportSnapshots.length, 0)
  assert.equal(bridge.writeCalls().length, 0)
  assert.deepEqual(await service.listBackups(APP), [])
  assert.equal(await fs.readdir(store.backupsDir).catch(() => []).then(list => list.length), 0)
  assert.equal((await service.listHistory({ limit: 10 })).length, 0)
  assert.equal(service.pendingConfirmationCount, 0)
  await expectStudioError(service.apply({ confirmToken: confirmation.confirmToken }), 'INVALID_TOKEN', 409)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, false)
})

test('invalid export payload also counts as backup failure and never writes', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA'] })
  bridge.onExport = async () => ({ raw: Buffer.from('{"not":"an export"}', 'utf8'), parsed: {} })
  await expectStudioError(service.apply({ confirmToken: confirmation.confirmToken }), 'BACKUP_FAILED', 500)
  assert.equal(bridge.writeCalls().length, 0)
  assert.equal((await service.listHistory({ limit: 5 })).length, 0)
  assert.equal((await service.listBackups(APP)).length, 0)
})

test('engine spawn failure after backup propagates 502, records no history, keeps backup and consumes token', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.writeSpawnError = new EngineError('spawn nope', 'ENGINE_SPAWN')
  await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
    assert.equal(error.code, 'ENGINE_SPAWN')
    assert.equal(error.status, 502)
    assert.match(error.message, /无法启动 Steam 引擎/)
    return true
  })
  assert.equal(bridge.writeCalls().length, 1)
  assert.equal(bridge.writeCalls()[0].op, 'unlock')
  const backups = await service.listBackups(APP)
  assert.equal(backups.length, 1)
  assert.equal(backups[0].reason, 'pre-unlock')
  assert.equal((await service.listHistory({ limit: 10 })).length, 0)
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, false)
  assert.equal(service.pendingConfirmationCount, 0)
  await expectStudioError(service.apply({ confirmToken: confirmation.confirmToken }), 'INVALID_TOKEN', 409)
})
