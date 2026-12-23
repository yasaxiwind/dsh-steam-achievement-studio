// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { EngineError } from '../../engine-bridge.mjs'
import {
  APP, OTHER_APP, setup, expectStudioError, confirm, makeRows, bigState, listFilesRecursive,
} from './p2-helpers.mjs'

const P2_IDS_51 = makeRows(51).map(row => row.id)

function batchSizes(calls) { return calls.map(call => call.ids.length) }

test('selected unlock with 51 ids executes 2 sequential batches of 50 + 1 and succeeds', async (t) => {
  const { bridge, service, store } = await setup(t, { bridgeOptions: { state: bigState(51) } })
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: P2_IDS_51 })
  assert.deepEqual(confirmation.preview.items.map(item => item.id), P2_IDS_51)
  assert.deepEqual(confirmation.preview.skipped, [])
  assert.equal(bridge.writeCalls().length, 0, 'confirmation never writes')

  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.equal(result.action, 'unlock')
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.unexpectedChanges, [])
  assert.equal(result.message, null)
  assert.deepEqual(result.summary, { succeeded: 51, failed: 0, skipped: 0 })
  assert.deepEqual(result.results.map(item => item.id), P2_IDS_51)
  assert.equal(result.results.every(item => item.outcome === 'success' && item.reason === null && item.before === false && item.after === true), true)

  const calls = bridge.unlockCalls()
  assert.equal(calls.length, 2, '51 executable ids -> two bridge calls')
  assert.deepEqual(batchSizes(calls), [50, 1])
  assert.deepEqual(calls.flatMap(call => call.ids), P2_IDS_51)
  assert.equal(calls.every(call => call.appId === APP && call.ids.length <= 50), true)
  assert.equal(calls.every(call => new Set(call.ids).size === call.ids.length), true)
  assert.equal(bridge.lockCalls().length, 0)
  assert.equal(bridge.exportSnapshots.length, 1, 'exactly one pre-write backup')
  assert.equal(result.backup.reason, 'pre-unlock')
  assert.equal((await service.listBackups(APP)).length, 1)
  assert.deepEqual(bridge.calls.map(call => call.op), ['listAchievements', 'listApps', 'exportApp', 'unlock', 'unlock', 'listAchievements'])
  assert.equal(bridge.achievementState(APP)['ACH_00050'], true)
  assert.equal(bridge.achievementState(APP)['ACH_00000'], true)

  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'unlock')
  assert.equal(history[0].requestedIds.length, 51)
  assert.deepEqual(history[0].requestedIds, P2_IDS_51)
  assert.equal(history[0].results.length, 51)
  assert.equal(history[0].success, true)
  assert.equal(history[0].backupFile, result.backup.file)
  const rawHistory = await (await import('node:fs')).promises.readFile(store.historyFile, 'utf8')
  assert.equal(rawHistory.includes(confirmation.confirmToken), false)
})

test('selected unlock with 201 ids executes 5 sequential batches of 50,50,50,50,1', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(201) } })
  const ids = makeRows(201).map(row => row.id)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ids })
  assert.equal(confirmation.preview.items.length, 201)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.deepEqual(result.summary, { succeeded: 201, failed: 0, skipped: 0 })
  const calls = bridge.unlockCalls()
  assert.equal(calls.length, 5)
  assert.deepEqual(batchSizes(calls), [50, 50, 50, 50, 1])
  assert.deepEqual(calls.flatMap(call => call.ids), ids)
  assert.equal(calls.every(call => call.ids.length <= 50 && call.ids.length <= 200), true)
  assert.equal(calls.some(call => call.op !== 'unlock'), false, 'bulk product action still uses explicit-id unlock commands')
  assert.equal(result.results.length, 201)
  assert.equal(result.achievements.every(item => item.isAchieved === true), true)
})

test('selected batching counts executable ids after preflight filtering and supports lock', async (t) => {
  // 51 requested, one already achieved -> 50 executable -> exactly one batch.
  const state = { [APP]: makeRows(51) }
  state[APP][0].isAchieved = true
  const a = await setup(t, { bridgeOptions: { state } })
  const ids = makeRows(51).map(row => row.id)
  const confirmation = await confirm(a.service, { action: 'unlock', appId: APP, achievementIds: ids })
  assert.equal(confirmation.preview.items.length, 50)
  assert.deepEqual(confirmation.preview.skipped, [{ id: ids[0], name: state[APP][0].name, reason: 'already-unlocked' }])
  const result = await a.service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.deepEqual(batchSizes(a.bridge.unlockCalls()), [50])
  assert.equal(a.bridge.unlockCalls()[0].ids.includes(ids[0]), false, 'filtered id never sent to engine')

  // 60 unlocked rows -> lock in 2 batches of 50 + 10.
  const b = await setup(t, { bridgeOptions: { state: bigState(60, { achieved: true }) } })
  const lockIds = makeRows(60).map(row => row.id)
  const lockConfirmation = await confirm(b.service, { action: 'lock', appId: APP, achievementIds: lockIds })
  assert.equal(lockConfirmation.preview.items.length, 60)
  const lockResult = await b.service.apply({ confirmToken: lockConfirmation.confirmToken })
  assert.equal(lockResult.success, true)
  assert.equal(lockResult.action, 'lock')
  assert.equal(lockResult.backup.reason, 'pre-lock')
  assert.deepEqual(batchSizes(b.bridge.lockCalls()), [50, 10])
  assert.equal(b.bridge.unlockCalls().length, 0)
  assert.deepEqual(b.bridge.lockCalls().flatMap(call => call.ids), lockIds)
  assert.equal(Object.values(b.bridge.achievementState(APP)).every(value => value === false), true)
  assert.equal((await b.service.listHistory({ limit: 5 }))[0].action, 'lock')
})

test('small selected sets keep the single-call shape (<=50 ids in one call)', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_CHARLIE'] })
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.deepEqual(bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_BRAVO', 'ACH_CHARLIE'] }])
  assert.equal(bridge.writeCalls().length, 1)
})

test('selected cap is 5000 ids: 5001 rejected before engine work; 5000 accepted at confirmation', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(5001) } })
  const tooMany = makeRows(5001).map(row => row.id)
  await assert.rejects(service.createConfirmation({ action: 'unlock', appId: APP, achievementIds: tooMany }), error => {
    assert.equal(error.code, 'INVALID_ACHIEVEMENT_IDS')
    assert.equal(error.status, 400)
    assert.match(error.message, /5000/)
    return true
  })
  assert.equal(bridge.calls.length, 0, 'over-cap request rejected before listAchievements')
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(bridge.writeCalls().length, 0)
  const ok = await confirm(service, { action: 'unlock', appId: APP, achievementIds: tooMany.slice(0, 5000) })
  assert.equal(ok.preview.items.length, 5000)
  assert.equal(service.pendingConfirmationCount, 1)
})

test('unlock-all preview filters by fresh list order, binds token to all eligible ids, and applies explicit unlock batches', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  assert.match(confirmation.confirmToken, /^[A-Za-z0-9_-]{43}$/)
  assert.ok(Date.parse(confirmation.expiresAt) > Date.now())
  assert.deepEqual(confirmation.preview, {
    action: 'unlock-all',
    appId: APP,
    appName: 'Test Game',
    items: [
      { id: 'ACH_BRAVO', name: 'Bravo', current: false },
      { id: 'ACH_CHARLIE', name: 'Charlie', current: false },
      { id: 'ACH_ZULU', name: 'Zulu', current: false },
    ],
    skipped: [
      { id: 'ACH_ALPHA', name: 'Alpha', reason: 'already-unlocked' },
      { id: 'ACH_DELTA', name: 'Delta', reason: 'protected' },
      { id: 'ACH_ECHO', name: 'Echo', reason: 'protected' },
    ],
  })
  assert.equal(Object.keys(confirmation).sort().join(','), 'confirmToken,expiresAt,preview')
  assert.equal(bridge.writeCalls().length, 0, 'confirmation is read-only')
  assert.equal(bridge.exportSnapshots.length, 0, 'confirmation does not export')
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: true, ACH_BRAVO: false, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  })

  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.equal(result.action, 'unlock-all')
  assert.equal(result.appId, APP)
  assert.equal(result.appName, 'Test Game')
  assert.equal(result.restoredFrom, null)
  assert.equal(result.importSummary, null)
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.unexpectedChanges, [])
  assert.equal(result.message, null)
  assert.deepEqual(result.summary, { succeeded: 3, failed: 0, skipped: 0 })
  assert.deepEqual(result.results, [
    { id: 'ACH_BRAVO', name: 'Bravo', outcome: 'success', reason: null, before: false, after: true },
    { id: 'ACH_CHARLIE', name: 'Charlie', outcome: 'success', reason: null, before: false, after: true },
    { id: 'ACH_ZULU', name: 'Zulu', outcome: 'success', reason: null, before: false, after: true },
  ])
  assert.deepEqual(Object.keys(result).sort(), [
    'achievements', 'action', 'appId', 'appName', 'backup', 'historyEntry', 'importSummary',
    'message', 'readbackMatched', 'restoredFrom', 'results', 'success', 'summary', 'unexpectedChanges',
  ])
  assert.deepEqual(bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_BRAVO', 'ACH_CHARLIE', 'ACH_ZULU'] }])
  assert.equal(bridge.lockCalls().length, 0)
  assert.equal(bridge.writeCalls().length, 1)
  assert.equal(bridge.writeCalls()[0].op, 'unlock')
  assert.deepEqual([...new Set(bridge.writeCalls().map(call => call.op))], ['unlock'])
  assert.equal(bridge.exportSnapshots.length, 1, 'one pre-write backup')
  assert.equal(result.backup.reason, 'pre-unlock')
  assert.equal(result.backup.auto, true)
  assert.equal(result.backup.appName, 'Test Game')
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: true, ACH_BRAVO: true, ACH_CHARLIE: true, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: true,
  }, 'protected ACH_DELTA stays locked; already unlocked ACH_ALPHA/ECHO untouched')

  const history = await service.listHistory({ limit: 10 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'unlock-all')
  assert.deepEqual(history[0].requestedIds, ['ACH_BRAVO', 'ACH_CHARLIE', 'ACH_ZULU'])
  assert.deepEqual(history[0].results, result.results)
  assert.deepEqual(history[0].summary, result.summary)
  assert.equal(history[0].success, true)
  assert.equal(history[0].backupFile, result.backup.file)
  assert.equal(history[0].restoredFrom, null)
  assert.equal(history[0].importSummary, null)
  assert.deepEqual(await service.listBackups(APP), [result.backup])
})

test('lock-all relocks only eligible writable achievements and records action lock-all with pre-lock backup', async (t) => {
  const { bridge, service } = await setup(t)
  const confirmation = await confirm(service, { action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100' })
  assert.deepEqual(confirmation.preview, {
    action: 'lock-all',
    appId: APP,
    appName: 'Test Game',
    items: [{ id: 'ACH_ALPHA', name: 'Alpha', current: true }],
    skipped: [
      { id: 'ACH_BRAVO', name: 'Bravo', reason: 'already-locked' },
      { id: 'ACH_CHARLIE', name: 'Charlie', reason: 'already-locked' },
      { id: 'ACH_DELTA', name: 'Delta', reason: 'protected' },
      { id: 'ACH_ECHO', name: 'Echo', reason: 'protected' },
      { id: 'ACH_ZULU', name: 'Zulu', reason: 'already-locked' },
    ],
  })
  assert.equal(bridge.writeCalls().length, 0)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.equal(result.action, 'lock-all')
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(result.results, [
    { id: 'ACH_ALPHA', name: 'Alpha', outcome: 'success', reason: null, before: true, after: false },
  ])
  assert.deepEqual(bridge.lockCalls(), [{ op: 'lock', appId: APP, ids: ['ACH_ALPHA'] }])
  assert.equal(bridge.unlockCalls().length, 0)
  assert.equal(result.backup.reason, 'pre-lock')
  assert.equal(result.backup.auto, true)
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: false, ACH_BRAVO: false, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  }, 'protected ACH_ECHO stays achieved')
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'lock-all')
  assert.deepEqual(history[0].requestedIds, ['ACH_ALPHA'])
  assert.equal(history[0].success, true)
})

test('unlock-all filters protected/achieved rows in list order and uses explicit-id batches only', async (t) => {
  const rows = makeRows(60)
  for (let i = 0; i < 10; i += 1) rows[i].isAchieved = true
  rows[10].protected = true // protected + locked
  rows[11].protected = true
  rows[11].isAchieved = true // protected + achieved
  const { bridge, service } = await setup(t, { bridgeOptions: { state: { [APP]: rows } } })
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  const expectedSkipped = [
    ...rows.slice(0, 10).map(row => ({ id: row.id, name: row.name, reason: 'already-unlocked' })),
    { id: rows[10].id, name: rows[10].name, reason: 'protected' },
    { id: rows[11].id, name: rows[11].name, reason: 'protected' },
  ]
  assert.deepEqual(confirmation.preview.skipped, expectedSkipped)
  const eligibleIds = rows.slice(12).map(row => row.id)
  assert.deepEqual(confirmation.preview.items.map(item => item.id), eligibleIds)
  assert.equal(confirmation.preview.items.length, 48)
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.deepEqual(batchSizes(bridge.unlockCalls()), [48], '48 eligible ids fit in one batch')
  assert.deepEqual(bridge.unlockCalls()[0].ids, eligibleIds)
  assert.equal(bridge.unlockCalls()[0].ids.some(id => rows.slice(0, 12).some(row => row.id === id)), false)
  assert.equal(bridge.achievementState(APP)[rows[10].id], false, 'protected locked row untouched')
  assert.equal(bridge.achievementState(APP)[rows[11].id], true, 'protected achieved row untouched')
  assert.equal(result.results.length, 48)
})

test('dangerous actions require the exact typed phrase; all mismatches are 400 INVALID_CONFIRMATION before engine work', async (t) => {
  const { bridge, service } = await setup(t)
  for (const action of ['unlock-all', 'lock-all']) {
    const word = action === 'unlock-all' ? 'UNLOCK' : 'LOCK'
    const badBodies = [
      { action, appId: APP },
      { action, appId: APP, typedConfirmation: '' },
      { action, appId: APP, typedConfirmation: null },
      { action, appId: APP, typedConfirmation: 100 },
      { action, appId: APP, typedConfirmation: ['UNLOCK 100'] },
      { action, appId: APP, typedConfirmation: `${word.toLowerCase()} 100` },
      { action, appId: APP, typedConfirmation: `${word}  100` },
      { action, appId: APP, typedConfirmation: ` ${word} 100` },
      { action, appId: APP, typedConfirmation: `${word} 100 ` },
      { action, appId: APP, typedConfirmation: `${word} 200` },
      { action, appId: APP, typedConfirmation: `${word}${APP}` },
      { action, appId: APP, typedConfirmation: `${word}\t100` },
      { action, appId: APP, typedConfirmation: `${word}-all 100` },
    ]
    for (const body of badBodies) {
      await assert.rejects(service.createConfirmation(body), error => {
        assert.equal(error.code, 'INVALID_CONFIRMATION', `body ${JSON.stringify(body)} -> ${error.code} ${error.message}`)
        assert.equal(error.status, 400)
        assert.equal(error.message.includes(`${word} 100`), true, `message names required phrase: ${error.message}`)
        assert.equal(error.message.includes(`${word} <AppID>`), true, `message states required shape: ${error.message}`)
        return true
      })
    }
  }
  assert.equal(bridge.calls.length, 0, 'no engine/list call happened for any invalid phrase')
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(bridge.writeCalls().length, 0)

  // Exact-key and appId validation still applies to the bulk body shape.
  for (const [body, code] of [
    [{ action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100', achievementIds: ['ACH_BRAVO'] }, 'INVALID_REQUEST'],
    [{ action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100', extra: 1 }, 'INVALID_REQUEST'],
    [{ action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100', confirmToken: 'x' }, 'INVALID_REQUEST'],
    [{ action: 'unlock-all', typedConfirmation: 'UNLOCK 100' }, 'INVALID_APP_ID'],
    [{ action: 'unlock-all', appId: '100', typedConfirmation: 'UNLOCK 100' }, 'INVALID_APP_ID'],
    [{ action: 'unlock-all', appId: 0, typedConfirmation: 'UNLOCK 0' }, 'INVALID_APP_ID'],
    [{ action: 'lock-all', appId: 4294967296, typedConfirmation: 'LOCK 4294967296' }, 'INVALID_APP_ID'],
    [{ action: 'unlock-all', appId: 1.5, typedConfirmation: 'UNLOCK 1.5' }, 'INVALID_APP_ID'],
  ]) {
    await expectStudioError(service.createConfirmation(body), code, 400)
  }
  assert.equal(bridge.calls.length, 0)
  assert.equal(service.pendingConfirmationCount, 0)
})

test('nothing eligible for unlock-all/lock-all is NOTHING_TO_DO 409 and issues no token', async (t) => {
  const state = {
    [APP]: [
      { id: 'A', name: 'A', isAchieved: true, protected: false },
      { id: 'P', name: 'P', isAchieved: false, protected: true },
    ],
  }
  const { bridge, service } = await setup(t, { bridgeOptions: { state } })
  await expectStudioError(service.createConfirmation({ action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' }), 'NOTHING_TO_DO', 409)
  assert.equal(bridge.writeCalls().length, 0)
  assert.equal(service.pendingConfirmationCount, 0)

  const lockedState = {
    [APP]: [
      { id: 'A', name: 'A', isAchieved: false, protected: false },
      { id: 'E', name: 'E', isAchieved: true, protected: true },
    ],
  }
  const second = await setup(t, { bridgeOptions: { state: lockedState } })
  await expectStudioError(second.service.createConfirmation({ action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100' }), 'NOTHING_TO_DO', 409)
  assert.equal(second.bridge.writeCalls().length, 0)
  assert.equal(second.service.pendingConfirmationCount, 0)
})

test('bulk safety cap: 5001 eligible -> TOO_MANY 409; 5000 eligible accepted and executed in 100 batches of 50', async (t) => {
  const tooManyState = { [APP]: makeRows(5001) }
  const tooManyCtx = await setup(t, { bridgeOptions: { state: tooManyState } })
  await assert.rejects(
    tooManyCtx.service.createConfirmation({ action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' }),
    error => {
      assert.equal(error.code, 'TOO_MANY')
      assert.equal(error.status, 409)
      assert.match(error.message, /5000/)
      assert.match(error.message, /5001/)
      return true
    },
  )
  assert.equal(tooManyCtx.service.pendingConfirmationCount, 0)
  assert.equal(tooManyCtx.bridge.writeCalls().length, 0)
  assert.equal(tooManyCtx.bridge.exportSnapshots.length, 0)

  const lockTooMany = await setup(t, { bridgeOptions: { state: { [APP]: makeRows(5001, { achieved: true }) } } })
  await expectStudioError(
    lockTooMany.service.createConfirmation({ action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100' }),
    'TOO_MANY', 409,
  )

  // Exactly 5000 writable rows + 1 protected row: cap counts executable ids only.
  const boundaryRows = makeRows(5001)
  boundaryRows[5000].protected = true
  const boundary = await setup(t, { bridgeOptions: { state: { [APP]: boundaryRows } } })
  const confirmation = await confirm(boundary.service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  assert.equal(confirmation.preview.items.length, 5000)
  assert.deepEqual(confirmation.preview.skipped, [{ id: boundaryRows[5000].id, name: boundaryRows[5000].name, reason: 'protected' }])
  const result = await boundary.service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, true)
  assert.deepEqual(result.summary, { succeeded: 5000, failed: 0, skipped: 0 })
  assert.equal(result.results.length, 5000)
  const calls = boundary.bridge.unlockCalls()
  assert.equal(calls.length, 100)
  assert.equal(calls.every(call => call.ids.length === 50), true)
  assert.deepEqual(calls.flatMap(call => call.ids), makeRows(5000).map(row => row.id))
  assert.equal(boundary.bridge.achievementState(APP)[boundaryRows[5000].id], false)
  assert.equal(boundary.bridge.exportSnapshots.length, 1)
  const history = await boundary.service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'unlock-all')
  assert.equal(history[0].requestedIds.length, 5000)
  assert.equal(history[0].success, true)
})

test('busy lock covers bulk confirmations, import and apply; tokens survive BUSY', async (t) => {
  const { bridge, service } = await setup(t)
  const first = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  const second = await confirm(service, { action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100' })
  let releaseGate
  const gate = new Promise(resolve => { releaseGate = resolve })
  let startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  let firstWrite = true
  bridge.onWrite = async () => {
    if (firstWrite) {
      firstWrite = false
      startedResolve()
      await gate
    }
    return undefined
  }
  const running = service.apply({ confirmToken: first.confirmToken })
  await started
  assert.equal(service.isBusy, true)
  await expectStudioError(service.createConfirmation({ action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' }), 'BUSY', 409)
  await expectStudioError(service.createConfirmation({ action: 'lock-all', appId: APP, typedConfirmation: 'LOCK 100' }), 'BUSY', 409)
  await expectStudioError(service.createManualBackup({ appId: APP }), 'BUSY', 409)
  await expectStudioError(service.importBackup({ appId: APP, content: '{}' }), 'BUSY', 409)
  await expectStudioError(service.apply({ confirmToken: second.confirmToken }), 'BUSY', 409)
  assert.equal(service.pendingConfirmationCount, 1, 'second bulk token survives BUSY')
  assert.equal(bridge.exportSnapshots.length, 1, 'pre-write backup happened before the gated write')
  releaseGate()
  const firstResult = await running
  assert.equal(firstResult.success, true)
  assert.equal(service.isBusy, false)
  const secondResult = await service.apply({ confirmToken: second.confirmToken })
  assert.equal(secondResult.success, true)
  assert.equal(secondResult.action, 'lock-all')
  assert.deepEqual(bridge.lockCalls(), [{ op: 'lock', appId: APP, ids: ['ACH_ALPHA'] }])
  assert.equal(service.pendingConfirmationCount, 0)
})

test('pre-write backup failure for unlock-all is BACKUP_FAILED 500, consumes token, no write/history', async (t) => {
  const { bridge, service, store } = await setup(t)
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  bridge.exportError = new EngineError('export exploded', 'ENGINE_EXIT')
  await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
    assert.equal(error.code, 'BACKUP_FAILED')
    assert.equal(error.status, 500)
    assert.match(error.message, /写前备份失败/)
    return true
  })
  assert.equal(bridge.writeCalls().length, 0)
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal((await service.listHistory({ limit: 5 })).length, 0)
  assert.deepEqual(await listFilesRecursive(store.backupsDir).catch(() => []), [])
})
