// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { EngineError } from '../../engine-bridge.mjs'
import { APP, setup, confirm, makeRows, bigState } from './p2-helpers.mjs'

const INITIAL_STATE = {
  ACH_ALPHA: true, ACH_BRAVO: false, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
}

test('L-3 selected unlock: state changed after confirmation skips the id, writes only still-eligible ids, honest false', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_CHARLIE'] })
  bridge.setAchieved(APP, 'ACH_BRAVO', true) // concurrent play unlocks Bravo after the preview
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, true, 'only attempted ids matter for readbackMatched')
  assert.deepEqual(result.unexpectedChanges, [])
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'skipped', reason: 'already-unlocked', before: true, after: true },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'success', reason: null, before: false, after: true },
  ])
  assert.deepEqual(result.summary, { succeeded: 1, failed: 0, skipped: 1 })
  assert.deepEqual(bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_CHARLIE'] }], 'filtered-out id never sent to engine')
  assert.equal(bridge.lockCalls().length, 0)
  assert.equal(bridge.exportSnapshots.length, 1)
  assert.match(result.message, /写入前回读发现实时状态已变化/)
  assert.match(result.message, /1 项已过滤未写入/)
  assert.match(result.message, /1 项已解锁/)
  assert.deepEqual(bridge.achievementState(APP), { ...INITIAL_STATE, ACH_BRAVO: true, ACH_CHARLIE: true })
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.equal(history[0].readbackMatched, true)
  assert.deepEqual(history[0].requestedIds, ['ACH_BRAVO', 'ACH_CHARLIE'])
  assert.deepEqual(history[0].results, result.results)
  assert.deepEqual(history[0].summary, { succeeded: 1, failed: 0, skipped: 1 })
  assert.equal(history[0].message, result.message)
})

test('L-3 pre-snapshot re-filter skips protected and missing-in-snapshot ids (before fallback, after null)', async (t) => {
  // Protected change after confirmation (unlock selection).
  const a = await setup(t)
  const unlockConfirm = await confirm(a.service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  a.bridge.states.get(APP).find(row => row.id === 'ACH_BRAVO').protected = true
  const protectedResult = await a.service.apply({ confirmToken: unlockConfirm.confirmToken })
  assert.equal(protectedResult.success, false)
  assert.equal(protectedResult.readbackMatched, true)
  assert.deepEqual(protectedResult.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'skipped', reason: 'protected', before: false, after: false },
  ])
  assert.deepEqual(protectedResult.summary, { succeeded: 0, failed: 0, skipped: 1 })
  assert.equal(a.bridge.writeCalls().length, 0, 'protected id never sent to engine')
  assert.equal(a.bridge.unlockCalls().length, 0)
  assert.equal(a.bridge.exportSnapshots.length, 1, 'backup still taken before inspecting the snapshot')
  assert.match(protectedResult.message, /实时状态已变化/)
  assert.match(protectedResult.message, /未执行任何写入命令/)
  assert.match(protectedResult.message, /1 项受保护/)

  // Protected change for a lock selection.
  const b = await setup(t)
  const lockConfirm = await confirm(b.service, { action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA'] })
  b.bridge.states.get(APP).find(row => row.id === 'ACH_ALPHA').protected = true
  const lockProtected = await b.service.apply({ confirmToken: lockConfirm.confirmToken })
  assert.equal(lockProtected.success, false)
  assert.deepEqual(lockProtected.results, [
    { id: 'ACH_ALPHA', name: 'Alpha', outcome: 'skipped', reason: 'protected', before: true, after: true },
  ])
  assert.equal(b.bridge.writeCalls().length, 0)
  assert.equal(lockProtected.backup.reason, 'pre-lock')
  assert.equal(lockProtected.readbackMatched, true)

  // Row removed between confirmation and pre-write snapshot: not-found uses pending fallback before, after null.
  const c = await setup(t)
  const missingConfirm = await confirm(c.service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_CHARLIE'] })
  c.bridge.states.get(APP).splice(c.bridge.states.get(APP).findIndex(row => row.id === 'ACH_BRAVO'), 1)
  const mixed = await c.service.apply({ confirmToken: missingConfirm.confirmToken })
  assert.equal(mixed.success, false)
  assert.equal(mixed.readbackMatched, true)
  assert.deepEqual(mixed.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'skipped', reason: 'not-found', before: false, after: null },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'success', reason: null, before: false, after: true },
  ])
  assert.deepEqual(mixed.summary, { succeeded: 1, failed: 0, skipped: 1 })
  assert.deepEqual(c.bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_CHARLIE'] }])
  assert.match(mixed.message, /1 项不存在/)

  // Nothing eligible because the only requested id vanished: zero writes, history honest.
  const d = await setup(t)
  const onlyConfirm = await confirm(d.service, { action: 'unlock', appId: APP, achievementIds: ['ACH_ZULU'] })
  d.bridge.states.get(APP).splice(d.bridge.states.get(APP).findIndex(row => row.id === 'ACH_ZULU'), 1)
  const gone = await d.service.apply({ confirmToken: onlyConfirm.confirmToken })
  assert.equal(gone.success, false)
  assert.equal(gone.readbackMatched, true)
  assert.deepEqual(gone.results, [
    { id: 'ACH_ZULU', name: 'Zulu', outcome: 'skipped', reason: 'not-found', before: false, after: null },
  ])
  assert.deepEqual(gone.summary, { succeeded: 0, failed: 0, skipped: 1 })
  assert.equal(d.bridge.writeCalls().length, 0)
  assert.match(gone.message, /实时状态已变化/)
  assert.match(gone.message, /未执行任何写入命令/)
  assert.equal((await d.service.listHistory({ limit: 5 })).length, 1)
})

test('L-3 selected unlock with zero eligible at pre-write: no engine write at all, readback and history still recorded', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.setAchieved(APP, 'ACH_BRAVO', true)
  const callsBeforeApply = bridge.calls.length
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, true, 'readback known + zero attempted + no unexpected changes')
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'skipped', reason: 'already-unlocked', before: true, after: true },
  ])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 0, skipped: 1 })
  assert.deepEqual(result.unexpectedChanges, [])
  assert.deepEqual(bridge.calls.slice(callsBeforeApply).map(call => call.op), ['exportApp', 'listAchievements'],
    'only the pre-write backup export and readback; no write command')
  assert.equal(bridge.unlockCalls().length, 0)
  assert.equal(bridge.lockCalls().length, 0)
  assert.equal(bridge.exportSnapshots.length, 1)
  assert.equal((await service.listBackups(APP)).length, 1)
  assert.match(result.message, /实时状态已变化/)
  assert.match(result.message, /没有可写入的成就/)
  assert.match(result.message, /未执行任何写入命令/)
  assert.equal(result.historyEntry.success, false)
  assert.equal(result.historyEntry.readbackMatched, true)
  assert.deepEqual(result.historyEntry.results, result.results)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.deepEqual(history[0].requestedIds, ['ACH_BRAVO'])
  assert.equal(history[0].success, false)
  assert.equal(history[0].backupFile, result.backup.file)
  assert.equal(result.achievements.find(item => item.id === 'ACH_BRAVO').isAchieved, true)

  // The lock counterpart: already locked at pre-write snapshot.
  const lockCtx = await setup(t)
  const lockConfirm = await confirm(lockCtx.service, { action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA'] })
  lockCtx.bridge.setAchieved(APP, 'ACH_ALPHA', false)
  const locked = await lockCtx.service.apply({ confirmToken: lockConfirm.confirmToken })
  assert.equal(locked.success, false)
  assert.equal(locked.readbackMatched, true)
  assert.equal(locked.action, 'lock')
  assert.deepEqual(locked.results, [
    { id: 'ACH_ALPHA', name: 'Alpha', outcome: 'skipped', reason: 'already-locked', before: false, after: false },
  ])
  assert.deepEqual(locked.summary, { succeeded: 0, failed: 0, skipped: 1 })
  assert.equal(lockCtx.bridge.writeCalls().length, 0)
  assert.equal(locked.backup.reason, 'pre-lock')
  assert.match(locked.message, /未执行任何写入命令/)
  assert.equal((await lockCtx.service.listHistory({ limit: 5 }))[0].action, 'lock')
})

test('L-3 selected lock: one id locked concurrently is skipped while the other still relocks', async (t) => {
  const state = {
    [APP]: [
      { id: 'A', name: 'A', isAchieved: true, protected: false },
      { id: 'B', name: 'B', isAchieved: true, protected: false },
      { id: 'C', name: 'C', isAchieved: false, protected: false },
    ],
  }
  const { bridge, service } = await setup(t, { bridgeOptions: { state } })
  const confirmation = await confirm(service, { action: 'lock', appId: APP, achievementIds: ['A', 'B'] })
  bridge.setAchieved(APP, 'A', false)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.results, [
    { id: 'A', name: 'A', outcome: 'skipped', reason: 'already-locked', before: false, after: false },
    { id: 'B', name: 'B', outcome: 'success', reason: null, before: true, after: false },
  ])
  assert.deepEqual(result.summary, { succeeded: 1, failed: 0, skipped: 1 })
  assert.deepEqual(bridge.lockCalls(), [{ op: 'lock', appId: APP, ids: ['B'] }])
  assert.equal(bridge.unlockCalls().length, 0)
  assert.deepEqual(result.achievements.map(item => [item.id, item.isAchieved]), [['A', false], ['B', false], ['C', false]])
})

test('L-3 unlock-all: ids that became achieved/protected are skipped and never sent; Zulu alone is written', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  assert.deepEqual(confirmation.preview.items.map(item => item.id), ['ACH_BRAVO', 'ACH_CHARLIE', 'ACH_ZULU'])
  bridge.setAchieved(APP, 'ACH_BRAVO', true)
  bridge.states.get(APP).find(row => row.id === 'ACH_CHARLIE').protected = true
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.action, 'unlock-all')
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'skipped', reason: 'already-unlocked', before: true, after: true },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'skipped', reason: 'protected', before: false, after: false },
    { id: 'ACH_ZULU', name: 'Zulu', outcome: 'success', reason: null, before: false, after: true },
  ])
  assert.deepEqual(result.summary, { succeeded: 1, failed: 0, skipped: 2 })
  assert.deepEqual(bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_ZULU'] }])
  assert.equal(bridge.lockCalls().length, 0)
  assert.equal(bridge.exportSnapshots.length, 1)
  assert.equal(result.backup.reason, 'pre-unlock')
  assert.match(result.message, /2 项已过滤未写入/)
  assert.match(result.message, /1 项已解锁/)
  assert.match(result.message, /1 项受保护/)
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: true, ACH_BRAVO: true, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: true,
  })
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'unlock-all')
  assert.equal(history[0].success, false)
  assert.equal(history[0].readbackMatched, true)
  assert.deepEqual(history[0].requestedIds, ['ACH_BRAVO', 'ACH_CHARLIE', 'ACH_ZULU'])
  assert.equal(history[0].results.length, 3)
  assert.deepEqual(history[0].summary, { succeeded: 1, failed: 0, skipped: 2 })
})

test('L-3 lock-all where everything already became locked: zero writes, honest structured failure and history', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100' })
  assert.deepEqual(confirmation.preview.items.map(item => item.id), ['ACH_ALPHA'])
  bridge.setAchieved(APP, 'ACH_ALPHA', false)
  const callsBeforeApply = bridge.calls.length
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.action, 'lock-all')
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.results, [
    { id: 'ACH_ALPHA', name: 'Alpha', outcome: 'skipped', reason: 'already-locked', before: false, after: false },
  ])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 0, skipped: 1 })
  assert.equal(bridge.writeCalls().length, 0)
  assert.deepEqual(bridge.calls.slice(callsBeforeApply).map(call => call.op), ['exportApp', 'listAchievements'])
  assert.equal(result.backup.reason, 'pre-lock')
  assert.match(result.message, /实时状态已变化/)
  assert.match(result.message, /没有可写入的成就/)
  assert.match(result.message, /未执行任何写入命令/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'lock-all')
  assert.equal(history[0].success, false)
  assert.deepEqual(history[0].requestedIds, ['ACH_ALPHA'])
  assert.deepEqual(history[0].results, result.results)
})

test('L-3 re-filter changes batch boundaries: 60 confirmed, 12 already unlocked at pre-write -> one batch of 48', async (t) => {
  const rows = makeRows(60)
  const ids = rows.map(row => row.id)
  const { bridge, service } = await setup(t, { bridgeOptions: { state: { [APP]: rows } } })
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  assert.equal(confirmation.preview.items.length, 60)
  for (const id of ids.slice(0, 12)) bridge.setAchieved(APP, id, true)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, true)
  const calls = bridge.unlockCalls()
  assert.equal(calls.length, 1, '48 eligible ids fit in a single batch')
  assert.deepEqual(calls[0].ids, ids.slice(12))
  assert.equal(calls[0].ids.length, 48)
  assert.equal(calls[0].ids.some(id => ids.slice(0, 12).includes(id)), false)
  assert.deepEqual(result.summary, { succeeded: 48, failed: 0, skipped: 12 })
  assert.equal(result.results.slice(0, 12).every(item => item.outcome === 'skipped' && item.reason === 'already-unlocked' && item.before === true && item.after === true), true)
  assert.equal(result.results.slice(12).every(item => item.outcome === 'success' && item.before === false && item.after === true), true)
  assert.match(result.message, /12 项已过滤未写入/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].requestedIds.length, 60)
  assert.equal(history[0].results.length, 60)
  assert.equal(history[0].success, false)
})

test('L-3 readback failing after everything was filtered: readbackMatched false and message names readback failure', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  bridge.setAchieved(APP, 'ACH_BRAVO', true)
  bridge.onExport = async () => {
    bridge.listAchievementsErrorOnce = new EngineError('readback exploded', 'ENGINE_EXIT')
    return undefined
  }
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false, 'readback unknown fails readbackMatched even with zero attempted ids')
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'skipped', reason: 'already-unlocked', before: true, after: null },
  ])
  assert.deepEqual(result.summary, { succeeded: 0, failed: 0, skipped: 1 })
  assert.equal(bridge.writeCalls().length, 0)
  assert.match(result.message, /实时状态已变化/)
  assert.match(result.message, /未执行任何写入命令/)
  assert.match(result.message, /写后回读失败/)
  assert.match(result.message, /readback exploded/)
  assert.equal(result.historyEntry.readbackMatched, false)
  assert.equal((await service.listHistory({ limit: 5 }))[0].readbackMatched, false)
})

test('L-3 bulk with >50 eligible and 12 already achieved: remaining 48 fit one batch (no empty/extra batches)', async (t) => {
  const state = bigState(60)
  const { bridge, service } = await setup(t, { bridgeOptions: { state } })
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  for (let i = 0; i < 12; i += 1) bridge.setAchieved(APP, makeRows(60)[i].id, true)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.equal(bridge.unlockCalls().length, 1)
  assert.equal(bridge.unlockCalls()[0].ids.length, 48)
  assert.equal(result.summary.succeeded, 48)
  assert.equal(result.summary.skipped, 12)
  assert.equal(bridge.exportSnapshots.length, 1)
  assert.equal(Object.values(bridge.achievementState(APP)).filter(Boolean).length, 60)
})
