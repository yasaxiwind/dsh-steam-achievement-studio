// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { APP, OTHER_APP, setup, expectStudioError, confirm } from './helpers.mjs'

test('confirmation token is one-time: replay and forgery are rejected without extra writes', async (t) => {
  const { bridge, service, store } = await setup(t)
  const { confirmToken } = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  assert.equal(service.pendingConfirmationCount, 1)

  const applied = await service.apply({ confirmToken })
  assert.equal(applied.success, true)
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(bridge.unlockCalls().length, 1)

  await expectStudioError(service.apply({ confirmToken }), 'INVALID_TOKEN', 409)
  assert.equal(bridge.unlockCalls().length, 1, 'replay must not execute another write')
  assert.equal(bridge.exportSnapshots.length, 1, 'replay must not create another backup')

  // Unknown / malformed / wrong-typed tokens.
  for (const bad of ['A'.repeat(43), 'short', '', 123, null, { token: 'x' }, 'A'.repeat(43) + 'B']) {
    await expectStudioError(service.apply({ confirmToken: bad }), 'INVALID_TOKEN', 409)
  }
  await expectStudioError(service.apply({}), 'INVALID_TOKEN', 409)
  await expectStudioError(service.apply({ confirmToken: 'A'.repeat(43), appId: 200 }), 'INVALID_REQUEST', 400)
  await expectStudioError(service.apply({ confirmToken: 'A'.repeat(43), action: 'lock' }), 'INVALID_REQUEST', 400)
  await expectStudioError(service.apply(null), 'INVALID_REQUEST', 400)
  await expectStudioError(service.apply([]), 'INVALID_REQUEST', 400)

  // Exactly one history entry, and neither it nor the history file contains the token.
  const history = await service.listHistory({ limit: 50 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'unlock')
  const rawHistory = await (await import('node:fs')).promises.readFile(store.historyFile, 'utf8')
  assert.equal(rawHistory.includes(confirmToken), false)
  assert.equal(JSON.stringify(history).includes(confirmToken), false)
})

test('confirmation token expires at 120 s: TOKEN_EXPIRED 410, then replay INVALID_TOKEN', async (t) => {
  let clock = 1_800_000_000_000
  const { bridge, service } = await setup(t, { now: () => clock })
  const first = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  assert.equal(first.expiresAt, new Date(clock + 120_000).toISOString())

  clock += 119_999
  const second = await confirm(service, { action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA'] })
  // second expires at (old clock) + 120000; first still valid for 1 ms.
  assert.equal(second.expiresAt, new Date(clock + 120_000).toISOString())

  // A token exactly at its expiry instant is expired and deleted.
  clock = Date.parse(second.expiresAt)
  await expectStudioError(service.apply({ confirmToken: second.confirmToken }), 'TOKEN_EXPIRED', 410)
  assert.equal(service.pendingConfirmationCount, 1)
  await expectStudioError(service.apply({ confirmToken: second.confirmToken }), 'INVALID_TOKEN', 409)
  assert.equal(bridge.writeCalls().length, 0)

  // The first token expired 1 ms earlier; it must now be reported expired too.
  await expectStudioError(service.apply({ confirmToken: first.confirmToken }), 'TOKEN_EXPIRED', 410)
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(bridge.writeCalls().length, 0)
})

test('token is bound to its own action/appId/ids; apply cannot override the binding', async (t) => {
  const { bridge, service } = await setup(t)
  const token100 = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO', 'ACH_ALPHA', 'ACH_DELTA'] })
  const token200 = await confirm(service, { action: 'lock', appId: OTHER_APP, achievementIds: ['B1', 'B2'] })
  assert.equal(token100.preview.appName, 'Test Game')
  assert.equal(token200.preview.appName, 'Other Game')

  // Attempting to add/override fields does not consume or change the token.
  await expectStudioError(
    service.apply({ confirmToken: token100.confirmToken, appId: OTHER_APP, action: 'lock', achievementIds: ['B1'] }),
    'INVALID_REQUEST', 400,
  )
  await expectStudioError(service.apply({ confirmToken: token100.confirmToken, achievementIds: ['ACH_ZULU'] }), 'INVALID_REQUEST', 400)
  await expectStudioError(service.apply({ confirmToken: token100.confirmToken, backupFile: 'x' }), 'INVALID_REQUEST', 400)
  assert.equal(service.pendingConfirmationCount, 2)

  // The app-200 token only touches app 200 and only B1, never the app-100 selection.
  const result200 = await service.apply({ confirmToken: token200.confirmToken })
  assert.equal(result200.appId, OTHER_APP)
  assert.deepEqual(result200.results.map(item => item.id), ['B1'])
  assert.deepEqual(bridge.lockCalls(), [{ op: 'lock', appId: OTHER_APP, ids: ['B1'] }])
  assert.equal(bridge.achievementState(OTHER_APP).B1, false)
  assert.equal(bridge.achievementState(OTHER_APP).B2, false)
  assert.deepEqual(bridge.achievementState(APP), {
    ACH_ALPHA: true, ACH_BRAVO: false, ACH_CHARLIE: false, ACH_DELTA: false, ACH_ECHO: true, ACH_ZULU: false,
  })

  // The app-100 token executes exactly the executable ids it was bound to.
  const result100 = await service.apply({ confirmToken: token100.confirmToken })
  assert.equal(result100.appId, APP)
  assert.deepEqual(bridge.unlockCalls(), [{ op: 'unlock', appId: APP, ids: ['ACH_BRAVO'] }])
  assert.equal(result100.results[0].id, 'ACH_BRAVO')
  assert.equal(bridge.achievementState(APP).ACH_ZULU, false, 'unrequested id must not be unlocked')
  assert.equal(bridge.achievementState(APP).ACH_ALPHA, true, 'already-unlocked item stays untouched')
})

test('a second apply while one is running gets BUSY without consuming its token', async (t) => {
  const { bridge, service } = await setup(t)
  const first = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'] })
  const second = await confirm(service, { action: 'lock', appId: APP, achievementIds: ['ACH_ALPHA'] })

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

  await assert.rejects(service.apply({ confirmToken: second.confirmToken }), error => {
    assert.equal(error.code, 'BUSY')
    assert.equal(error.status, 409)
    assert.equal(error.message, '另一项操作正在执行，请稍候')
    return true
  })
  // Busy precedes token validity: even an unknown token sees BUSY while busy.
  await expectStudioError(service.apply({ confirmToken: 'A'.repeat(43) }), 'BUSY', 409)
  await expectStudioError(service.createConfirmation({ action: 'unlock', appId: OTHER_APP, achievementIds: ['B2'] }), 'BUSY', 409)
  await expectStudioError(service.createManualBackup({ appId: OTHER_APP }), 'BUSY', 409)
  assert.equal(service.pendingConfirmationCount, 1, 'second token must survive a BUSY rejection')
  assert.equal(bridge.unlockCalls().length, 1, 'the first write command is in flight, still gated before it changes state')
  assert.equal(bridge.achievementState(APP).ACH_BRAVO, false, 'gated write has not changed state yet')
  assert.equal(bridge.lockCalls().length, 0)

  releaseGate()
  const firstResult = await running
  assert.equal(firstResult.success, true)
  assert.equal(service.isBusy, false)
  assert.equal(bridge.unlockCalls().length, 1)

  // The untouched second token still works after the first apply finishes.
  const secondResult = await service.apply({ confirmToken: second.confirmToken })
  assert.equal(secondResult.success, true)
  assert.deepEqual(bridge.lockCalls(), [{ op: 'lock', appId: APP, ids: ['ACH_ALPHA'] }])
  assert.equal(service.pendingConfirmationCount, 0)
})
