// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { EngineError } from '../../engine-bridge.mjs'
import { APP, OTHER_APP, setup, expectStudioError, confirm } from './helpers.mjs'

const S0 = {
  ACH_ALPHA: true, ACH_BRAVO: false, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
}

async function prepareRestore(t) {
  const ctx = await setup(t)
  const { bridge, service } = ctx
  const manual = await service.createManualBackup({ appId: APP })
  // Simulate the user playing / changing state after the manual backup.
  bridge.setAchieved(APP, 'ACH_ALPHA', false)
  bridge.setAchieved(APP, 'ACH_BRAVO', true)
  bridge.stats.set(APP, 9)
  const confirmation = await confirm(service, { action: 'restore', appId: APP, backupFile: manual.backup.file })
  return { ...ctx, manual, confirmation }
}

test('apply restore: selected backup -> pre-restore safety backup -> import -> readback -> history', async (t) => {
  const { bridge, service, manual, confirmation } = await prepareRestore(t)
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: false, ACH_BRAVO: true, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  })
  const callsBeforeApply = bridge.calls.length
  const result = await service.apply({ confirmToken: confirmation.confirmToken })

  assert.equal(result.success, true)
  assert.equal(result.action, 'restore')
  assert.equal(result.appId, APP)
  assert.equal(result.appName, 'Test Game')
  assert.equal(result.restoredFrom, manual.backup.file)
  assert.deepEqual(result.results, [])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 0, skipped: 0 })
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.unexpectedChanges, [])
  assert.equal(result.backup.auto, true)
  assert.equal(result.backup.reason, 'pre-restore')
  assert.match(result.backup.file, /^auto-pre-restore-100-\d{8}T\d{9}Z-[0-9a-f]{8}\.json$/)

  // Ordering: export current state (pre-restore snapshot) -> import chosen backup -> readback.
  assert.deepEqual(bridge.calls.slice(callsBeforeApply).map(call => call.op), ['exportApp', 'importBackup', 'listAchievements'])
  const importCall = bridge.calls.find(call => call.op === 'importBackup')
  assert.equal(importCall.appId, APP)
  assert.equal(importCall.path, manual.backup.path)
  assert.equal(path.isAbsolute(importCall.path), true)
  assert.equal(path.basename(importCall.path), manual.backup.file)

  // The pre-restore safety backup holds the state right before import.
  const preRaw = await fs.readFile(result.backup.path)
  assert.deepEqual(preRaw, bridge.exportSnapshots[1].raw, 'second export is the pre-restore snapshot')
  const preDoc = JSON.parse(preRaw.toString('utf8'))
  assert.equal(preDoc.apps[0].achievements.find(item => item.id === 'ACH_ALPHA').is_achieved, false)
  assert.equal(preDoc.apps[0].achievements.find(item => item.id === 'ACH_BRAVO').is_achieved, true)
  assert.equal(preDoc.apps[0].stats.find(item => item.id === 'stat_a').value.int, 9)

  // Achievements are back to the manual backup; protected entries were skipped.
  assert.deepEqual(bridge.achievementState(APP), S0)
  assert.equal(bridge.stats.get(APP), 0, 'import also restores writable stats (documented CLI behaviour)')
  assert.deepEqual(result.achievements.map(item => [item.id, item.isAchieved]), Object.entries(S0))

  assert.deepEqual(result.importSummary, {
    achievements_applied: 4,
    stats_applied: 1,
    skipped_protected: ['ach:ACH_DELTA', 'ach:ACH_ECHO'],
    skipped_unwriteable: [],
    errors: [],
    reset_would_help: false,
    error: null,
  })
  assert.match(result.message, /已从备份还原/)
  assert.match(result.message, /4 项成就/)
  assert.match(result.message, /1 项统计/)
  assert.match(result.message, /2 项受保护内容已跳过/)

  const history = await service.listHistory({ limit: 50 })
  assert.equal(history.length, 2)
  const entry = history[0]
  assert.deepEqual(entry, result.historyEntry)
  assert.equal(entry.action, 'restore')
  assert.deepEqual(entry.requestedIds, [])
  assert.deepEqual(entry.results, [])
  assert.deepEqual(entry.summary, { succeeded: 0, failed: 0, skipped: 0 })
  assert.equal(entry.backupFile, result.backup.file)
  assert.equal(entry.restoredFrom, manual.backup.file)
  assert.equal(entry.readbackMatched, true)
  assert.equal(entry.engineVersion, '1.6.9-test')
  assert.equal(entry.success, true)
  assert.deepEqual(entry.importSummary, result.importSummary)
  assert.equal(JSON.stringify(history).includes(confirmation.confirmToken), false)

  const backups = await service.listBackups(APP)
  assert.equal(backups.length, 2)
  assert.deepEqual(backups.map(item => item.file).sort(), [result.backup.file, manual.backup.file].sort())
  assert.equal(backups.find(item => item.file === result.backup.file).auto, true)
  assert.equal(backups.find(item => item.file === manual.backup.file).auto, false)
})

test('restore whose import is a no-op is reported failed via readbackMatched=false', async (t) => {
  const { bridge, service, manual, confirmation } = await prepareRestore(t)
  bridge.importNoop = true
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.results, [])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 0, skipped: 0 })
  assert.equal(result.restoredFrom, manual.backup.file)
  assert.match(result.message, /^还原失败：/)
  assert.match(result.message, /与备份不一致/)
  assert.equal(result.importSummary.achievements_applied, 4)
  assert.equal(result.achievements.find(item => item.id === 'ACH_ALPHA').isAchieved, false, 'state unchanged')
  const entry = (await service.listHistory({ limit: 5 }))[0]
  assert.equal(entry.action, 'restore')
  assert.equal(entry.success, false)
  assert.equal(entry.readbackMatched, false)
  assert.equal(entry.message, result.message)
})

test('restore import that reports errors / exits non-zero is failed and recorded', async (t) => {
  const { bridge, service, manual, confirmation } = await prepareRestore(t)
  bridge.importErrors = ['store failed: Steam did not store the changes']
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.equal(result.restoredFrom, manual.backup.file)
  assert.match(result.message, /^还原失败：/)
  assert.match(result.message, /退出码 1/)
  assert.match(result.message, /store failed/)
  assert.deepEqual(result.importSummary.errors, ['store failed: Steam did not store the changes'])
  assert.equal(result.importSummary.achievements_applied, 4)
  const entry = (await service.listHistory({ limit: 5 }))[0]
  assert.equal(entry.action, 'restore')
  assert.equal(entry.success, false)
  assert.equal(entry.readbackMatched, false)
  assert.deepEqual(entry.importSummary.errors, ['store failed: Steam did not store the changes'])
})

test('restore import exiting non-zero with no parseable output is failed, message includes stderr', async (t) => {
  const { bridge, service, manual, confirmation } = await prepareRestore(t)
  bridge.onImport = async () => ({
    code: 1, signal: null, timedOut: false, stdout: '', stderr: 'Failed to parse backup file: bad', results: null, parseError: null, errorMessage: null,
  })
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.equal(result.importSummary, null)
  assert.match(result.message, /退出码 1/)
  assert.match(result.message, /Failed to parse backup file: bad/)
  assert.equal(result.restoredFrom, manual.backup.file)
  const entry = (await service.listHistory({ limit: 5 }))[0]
  assert.equal(entry.action, 'restore')
  assert.equal(entry.importSummary, null)
  assert.equal(entry.readbackMatched, false)
  assert.equal(entry.success, false)
})

test('restore import timeout is honest and recorded', async (t) => {
  const { bridge, service, confirmation } = await prepareRestore(t)
  bridge.importTimeout = true
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.match(result.message, /超时/)
  const entry = (await service.listHistory({ limit: 5 }))[0]
  assert.equal(entry.action, 'restore')
  assert.equal(entry.success, false)
})

test('restore post-write readback failure is reported and recorded', async (t) => {
  const { bridge, service, manual, confirmation } = await prepareRestore(t)
  bridge.listAchievementsErrorOnce = new EngineError('readback exploded', 'ENGINE_EXIT')
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.achievements, [])
  assert.equal(result.importSummary.error, null)
  assert.equal(result.importSummary.achievements_applied, 4)
  assert.match(result.message, /回读失败/)
  assert.equal(result.restoredFrom, manual.backup.file)
  const entry = (await service.listHistory({ limit: 5 }))[0]
  assert.equal(entry.readbackMatched, false)
  assert.equal(entry.success, false)
})

test('pre-restore safety backup failure aborts before import and records no restore history', async (t) => {
  const { bridge, service, confirmation, manual } = await prepareRestore(t)
  const callsBefore = bridge.calls.length
  const stateBefore = bridge.achievementState(APP)
  bridge.exportError = new EngineError('pre-restore export failed', 'ENGINE_EXIT')
  await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
    assert.equal(error.code, 'BACKUP_FAILED')
    assert.equal(error.status, 500)
    assert.match(error.message, /还原前安全备份失败/)
    return true
  })
  assert.equal(bridge.calls.slice(callsBefore).some(call => call.op === 'importBackup'), false)
  assert.deepEqual(bridge.achievementState(APP), stateBefore)
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1, 'only the original manual backup entry remains')
  assert.equal(history[0].action, 'backup')
  const backups = await service.listBackups(APP)
  assert.equal(backups.length, 1)
  assert.equal(backups[0].file, manual.backup.file)
  assert.equal(service.pendingConfirmationCount, 0)
  await expectStudioError(service.apply({ confirmToken: confirmation.confirmToken }), 'INVALID_TOKEN', 409)
})

test('restore aborts with 404 before any engine call if the selected backup vanished after confirmation', async (t) => {
  const { bridge, service, confirmation, manual, store } = await prepareRestore(t)
  const callsBefore = bridge.calls.length
  await fs.rm(manual.backup.path)
  await fs.rm(`${manual.backup.path}.meta.json`).catch(() => {})
  await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
    assert.equal(error.code, 'BACKUP_NOT_FOUND')
    assert.equal(error.status, 404)
    return true
  })
  assert.equal(bridge.calls.length, callsBefore, 'no export and no import may run after the selected backup vanished')
  assert.equal(bridge.writeCalls().length, 0)
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'backup')
  assert.equal(service.pendingConfirmationCount, 0)
  await expectStudioError(service.apply({ confirmToken: confirmation.confirmToken }), 'INVALID_TOKEN', 409)
  assert.equal(await fs.stat(store.backupsDir).then(stat => stat.isDirectory()), true)
})

test('import spawn failure after pre-restore backup propagates 502 without restore history', async (t) => {
  const { bridge, service, confirmation } = await prepareRestore(t)
  bridge.importSpawnError = new EngineError('spawn import failed', 'ENGINE_SPAWN')
  await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
    assert.equal(error.code, 'ENGINE_SPAWN')
    assert.equal(error.status, 502)
    assert.match(error.message, /无法启动 Steam 引擎执行还原/)
    return true
  })
  const backups = await service.listBackups(APP)
  assert.equal(backups.length, 2, 'pre-restore safety backup remains on disk')
  assert.equal(backups.filter(item => item.reason === 'pre-restore').length, 1)
  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'backup')
  assert.equal(service.pendingConfirmationCount, 0)
})

test('restore token is bound to its app and backup file; another app is untouched', async (t) => {
  const { bridge, service } = await setup(t)
  const manualOther = await service.createManualBackup({ appId: OTHER_APP })
  bridge.setAchieved(OTHER_APP, 'B1', false)
  bridge.setAchieved(OTHER_APP, 'B2', true)
  const state100 = bridge.achievementState(APP)
  await expectStudioError(
    service.createConfirmation({ action: 'restore', appId: APP, backupFile: manualOther.backup.file }),
    'BACKUP_NOT_FOUND', 404,
  )
  const confirmation = await confirm(service, { action: 'restore', appId: OTHER_APP, backupFile: manualOther.backup.file })
  assert.equal(confirmation.preview.appName, 'Other Game')
  await expectStudioError(
    service.apply({ confirmToken: confirmation.confirmToken, appId: APP, backupFile: manualOther.backup.file }),
    'INVALID_REQUEST', 400,
  )
  assert.equal(service.pendingConfirmationCount, 1)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.equal(result.appId, OTHER_APP)
  assert.equal(result.appName, 'Other Game')
  assert.equal(result.restoredFrom, manualOther.backup.file)
  assert.equal(bridge.achievementState(OTHER_APP).B1, true)
  assert.equal(bridge.achievementState(OTHER_APP).B2, false)
  assert.deepEqual(bridge.achievementState(APP), state100, 'app 100 untouched')
  const importCall = bridge.calls.find(call => call.op === 'importBackup')
  assert.deepEqual({ appId: importCall.appId, path: importCall.path }, { appId: OTHER_APP, path: manualOther.backup.path })
})
