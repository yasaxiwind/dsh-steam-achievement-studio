// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { EngineError } from '../../engine-bridge.mjs'
import { APP, setup, expectStudioError, confirm, makeRows, bigState } from './p2-helpers.mjs'

const ROWS_120 = makeRows(120)
const IDS_120 = ROWS_120.map(row => row.id)

/** Fail the second bridge write according to the supplied spec; record every call. */
function failSecondCall(bridge, makeFailure) {
  let calls = 0
  bridge.onWrite = async (op, appId, ids) => {
    calls += 1
    bridge.__writeCount = calls
    if (calls === 2) return await makeFailure(op, appId, ids)
    return undefined
  }
}

test('non-fatal later-batch failures stop further batches and record honest per-item results', async (t) => {
  const cases = [
    {
      name: 'engine exit non-zero',
      fail: () => ({ code: 1, signal: null, timedOut: false, stdout: '', stderr: 'disk full', results: null, parseError: null }),
      cause: [/退出码 1/, /disk full/],
    },
    {
      name: 'engine timeout',
      fail: () => ({ code: null, signal: null, timedOut: true, stdout: '', stderr: '', results: null, parseError: 'ENGINE_TIMEOUT', errorMessage: 'Steam 引擎响应超时，已结束本次调用' }),
      cause: [/超时/],
    },
    {
      name: 'engine parse failure with exit 0',
      fail: () => ({ code: 0, signal: null, timedOut: false, stdout: '[bad', stderr: '', results: null, parseError: 'ENGINE_BAD_OUTPUT', errorMessage: 'bad output' }),
      cause: [/未返回可解析的逐项结果/, /bad output/],
    },
    {
      name: 'bridge returns null outcome',
      fail: () => null,
      cause: [/未返回结果/],
    },
    {
      name: 'non-fatal EngineError thrown',
      fail: () => { throw new EngineError('second batch exploded', 'ENGINE_EXIT') },
      cause: [/写入引擎调用失败/, /second batch exploded/],
    },
    {
      name: 'plain Error thrown',
      fail: () => { throw new Error('generic bridge failure') },
      cause: [/写入引擎调用失败/, /generic bridge failure/],
    },
  ]
  for (const entry of cases) {
    await t.test(entry.name, async (st) => {
      const { bridge, service } = await setup(st, { bridgeOptions: { state: bigState(120) } })
      const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
      failSecondCall(bridge, entry.fail)
      const result = await service.apply({ confirmToken: confirmation.confirmToken })

      assert.equal(result.success, false, entry.name)
      assert.equal(result.readbackMatched, false, entry.name)
      assert.equal(result.action, 'unlock')
      assert.equal(result.summary.succeeded, 50, entry.name)
      assert.equal(result.summary.failed, 50, entry.name)
      assert.equal(result.summary.skipped, 20, entry.name)
      assert.deepEqual(result.summary, { succeeded: 50, failed: 50, skipped: 20 }, entry.name)
      assert.equal(result.results.length, 120)
      for (let i = 0; i < 120; i += 1) {
        const row = result.results[i]
        assert.equal(row.id, IDS_120[i])
        assert.equal(row.before, false)
        if (i < 50) {
          assert.equal(row.outcome, 'success', `${entry.name} #${i}`)
          assert.equal(row.reason, null)
          assert.equal(row.after, true)
        } else if (i < 100) {
          assert.equal(row.outcome, 'failed', `${entry.name} #${i}`)
          assert.equal(row.reason, 'engine-failed', `${entry.name} #${i}`)
          assert.equal(row.after, false)
        } else {
          assert.equal(row.outcome, 'skipped', `${entry.name} #${i}`)
          assert.equal(row.reason, 'not-executed', `${entry.name} #${i}`)
          assert.equal(row.after, false)
        }
      }
      // Only batch 1 and the failing batch 2 were launched; batch 3 never ran.
      assert.equal(bridge.unlockCalls().length, 2, `${entry.name}: no third batch`)
      assert.deepEqual(bridge.unlockCalls().map(call => call.ids.length), [50, 50])
      assert.equal(bridge.__writeCount, 2)
      assert.equal(bridge.writeCalls().every(call => call.op === 'unlock'), true)
      assert.equal(bridge.exportSnapshots.length, 1, 'one pre-write backup')
      // State: batch 1 applied, batch 2/3 did not.
      const state = bridge.achievementState(APP)
      assert.equal(state[IDS_120[0]], true)
      assert.equal(state[IDS_120[49]], true)
      assert.equal(state[IDS_120[50]], false)
      assert.equal(state[IDS_120[119]], false)

      assert.equal(typeof result.message, 'string')
      for (const re of entry.cause) assert.match(result.message, re, `${entry.name}: cause in message`)
      assert.match(result.message, /另有 20 项未执行/, `${entry.name}: skipped-not-executed count in message`)
      assert.match(result.message, /写后回读显示 50 项未达到目标状态/, `${entry.name}: readback not-at-target in message`)

      const history = await service.listHistory({ limit: 10 })
      assert.equal(history.length, 1, `${entry.name}: history still recorded`)
      assert.equal(history[0].action, 'unlock')
      assert.equal(history[0].success, false)
      assert.equal(history[0].requestedIds.length, 120)
      assert.equal(history[0].results.length, 120)
      assert.deepEqual(history[0].summary, { succeeded: 50, failed: 50, skipped: 20 })
      assert.equal(history[0].message, result.message)
      assert.equal(history[0].backupFile, result.backup.file)
      assert.equal((await service.listBackups(APP)).length, 1)
    })
  }
})

test('a fatal spawn/integrity/disposed error in a LATER batch is recorded honestly instead of thrown away', async (t) => {
  for (const code of ['ENGINE_SPAWN', 'ENGINE_MISSING', 'ENGINE_INTEGRITY', 'ENGINE_DISPOSED']) {
    await t.test(code, async (st) => {
      const { bridge, service } = await setup(st, { bridgeOptions: { state: bigState(60) } })
      const ids = makeRows(60).map(row => row.id)
      const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ids })
      failSecondCall(bridge, () => { throw new EngineError(`later batch ${code}`, code) })
      const result = await service.apply({ confirmToken: confirmation.confirmToken }) // must resolve, not reject
      assert.equal(result.success, false)
      assert.equal(result.readbackMatched, false)
      assert.deepEqual(result.summary, { succeeded: 50, failed: 10, skipped: 0 })
      assert.deepEqual(result.results.slice(0, 50).every(item => item.outcome === 'success' && item.after === true), true)
      assert.deepEqual(result.results.slice(50).map(item => [item.outcome, item.reason, item.before, item.after]),
        Array.from({ length: 10 }, () => ['failed', 'engine-failed', false, false]))
      assert.equal(result.results.length, 60)
      assert.equal(bridge.unlockCalls().length, 2)
      assert.match(result.message, /后续批次无法启动 Steam 引擎/)
      assert.match(result.message, new RegExp(`later batch ${code}`))
      assert.match(result.message, /写后回读显示 10 项未达到目标状态/)
      assert.equal(bridge.achievementState(APP)[ids[0]], true)
      assert.equal(bridge.achievementState(APP)[ids[50]], false)
      const history = await service.listHistory({ limit: 10 })
      assert.equal(history.length, 1, 'history is not discarded when a later batch cannot start')
      assert.equal(history[0].success, false)
      assert.equal(history[0].summary.failed, 10)
      assert.equal(history[0].backupFile, result.backup.file)
      assert.equal((await service.listBackups(APP)).length, 1)
    })
  }
})

test('later fatal batch with never-attempted trailing batch marks those ids skipped/not-executed', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(120) } })
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
  failSecondCall(bridge, () => { throw new EngineError('spawn later', 'ENGINE_SPAWN') })
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.success, false)
  assert.deepEqual(result.summary, { succeeded: 50, failed: 50, skipped: 20 })
  assert.deepEqual(result.results.slice(100).map(item => [item.outcome, item.reason, item.before, item.after]),
    Array.from({ length: 20 }, () => ['skipped', 'not-executed', false, false]))
  assert.equal(bridge.unlockCalls().length, 2)
  assert.match(result.message, /后续批次无法启动 Steam 引擎/)
  assert.match(result.message, /另有 20 项未执行/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
})

test('non-fatal failure in the very FIRST batch stops further batches and records skipped/not-executed', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(120) } })
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
  let calls = 0
  bridge.onWrite = async () => {
    calls += 1
    if (calls === 1) {
      return { code: 1, signal: null, timedOut: false, stdout: '', stderr: 'first batch refused', results: null, parseError: null }
    }
    return undefined
  }
  const result = await service.apply({ confirmToken: confirmation.confirmToken }) // must resolve, not throw
  assert.equal(calls, 1, 'no later batch was launched')
  assert.equal(bridge.unlockCalls().length, 1)
  assert.equal(bridge.unlockCalls()[0].ids.length, 50)
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.summary, { succeeded: 0, failed: 50, skipped: 70 })
  assert.equal(result.results.length, 120)
  assert.deepEqual(result.results.slice(0, 50).every(item => item.outcome === 'failed' && item.reason === 'engine-failed' && item.after === false), true)
  assert.deepEqual(result.results.slice(50).every(item => item.outcome === 'skipped' && item.reason === 'not-executed' && item.before === false && item.after === false), true)
  assert.match(result.message, /退出码 1/)
  assert.match(result.message, /first batch refused/)
  assert.match(result.message, /另有 70 项未执行/)
  assert.match(result.message, /写后回读显示 50 项未达到目标状态/)
  assert.equal(Object.values(bridge.achievementState(APP)).some(Boolean), false, 'nothing changed')
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.deepEqual(history[0].summary, { succeeded: 0, failed: 50, skipped: 70 })
  assert.equal((await service.listBackups(APP)).length, 1)
})

test('unlock-all with 120 eligible ids stops at a failing second batch and records bulk history honestly', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(120) } })
  const confirmation = await confirm(service, { action: 'unlock-all', appId: APP, typedConfirmation: 'UNLOCK 100' })
  assert.equal(confirmation.preview.items.length, 120)
  failSecondCall(bridge, () => ({ code: 1, signal: null, timedOut: false, stdout: '', stderr: 'bulk batch failed', results: null, parseError: null }))
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(result.action, 'unlock-all')
  assert.equal(result.success, false)
  assert.deepEqual(result.summary, { succeeded: 50, failed: 50, skipped: 20 })
  assert.equal(bridge.unlockCalls().length, 2)
  assert.equal(bridge.lockCalls().length, 0)
  assert.equal(result.backup.reason, 'pre-unlock')
  assert.match(result.message, /bulk batch failed/)
  assert.match(result.message, /另有 20 项未执行/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'unlock-all')
  assert.equal(history[0].success, false)
  assert.equal(history[0].requestedIds.length, 120)
  assert.equal(history[0].results.length, 120)
  assert.equal(Object.values(bridge.achievementState(APP)).filter(Boolean).length, 50)
})

test('a fatal error in the FIRST batch keeps P1 behavior: throws StudioError 502/503, keeps backup, no history', async (t) => {
  for (const [code, status] of [['ENGINE_SPAWN', 502], ['ENGINE_MISSING', 502], ['ENGINE_INTEGRITY', 502], ['ENGINE_DISPOSED', 503]]) {
    await t.test(`${code} -> ${status}`, async (st) => {
      const { bridge, service, store } = await setup(st, { bridgeOptions: { state: bigState(120) } })
      const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
      bridge.onWrite = async () => { throw new EngineError(`first batch ${code}`, code) }
      await assert.rejects(service.apply({ confirmToken: confirmation.confirmToken }), error => {
        assert.equal(error.code, code)
        assert.equal(error.status, status)
        assert.match(error.message, /无法启动 Steam 引擎执行写入，已中止/)
        return true
      })
      assert.equal(bridge.__writeCount, undefined)
      assert.equal(bridge.unlockCalls().length, 1, 'only the first batch was attempted')
      assert.equal(bridge.lockCalls().length, 0)
      const backups = await service.listBackups(APP)
      assert.equal(backups.length, 1, 'pre-write backup is kept for the failed attempt')
      assert.equal(backups[0].reason, 'pre-unlock')
      assert.equal((await service.listHistory({ limit: 10 })).length, 0, 'no history entry for a write that never started')
      assert.equal(Object.values(bridge.achievementState(APP)).some(Boolean), false, 'no state changed')
      await expectStudioError(service.apply({ confirmToken: confirmation.confirmToken }), 'INVALID_TOKEN', 409)
      assert.equal((await service.listHistory({ limit: 10 })).length, 0)
      const files = await (await import('node:fs')).promises.readdir(store.backupsDir)
      assert.equal(files.filter(name => name.endsWith('.json') && !name.endsWith('.meta.json')).length, 1)
    })
  }
})

test('readback failure after all batches: every attempted id is readback-failed with after=null, history kept', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(120) } })
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
  bridge.listAchievementsErrorOnce = new EngineError('readback exploded', 'ENGINE_EXIT')
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(bridge.unlockCalls().length, 3, 'all three batches ran; only the readback failed')
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.summary, { succeeded: 0, failed: 120, skipped: 0 })
  assert.equal(result.results.length, 120)
  assert.equal(result.results.every(item => item.outcome === 'failed' && item.reason === 'readback-failed' && item.before === false && item.after === null), true)
  assert.deepEqual(result.achievements, [])
  assert.deepEqual(result.unexpectedChanges, [])
  assert.match(result.message, /写后回读失败/)
  assert.match(result.message, /readback exploded/)
  assert.equal(Object.values(bridge.achievementState(APP)).every(Boolean), true, 'writes did happen')
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.equal(history[0].readbackMatched, false)
  assert.equal(history[0].results[119].after, null)
})

test('readback unchanged after all batches: every attempted id is readback-mismatch and batches still all run', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(120) } })
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
  bridge.writeNoStateChange = true
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(bridge.unlockCalls().length, 3)
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.summary, { succeeded: 0, failed: 120, skipped: 0 })
  assert.equal(result.results.every(item => item.outcome === 'failed' && item.reason === 'readback-mismatch' && item.after === false), true)
  assert.match(result.message, /写后回读显示 120 项未达到目标状态/)
  assert.equal((await service.listHistory({ limit: 5 })).length, 1)
})

test('one failed row inside a successful batch does not stop later batches', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(120) } })
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: IDS_120 })
  bridge.failIds.add(IDS_120[51])
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(bridge.unlockCalls().length, 3, 'row-level failure is not a batch failure')
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.summary, { succeeded: 119, failed: 1, skipped: 0 })
  const failed = result.results.filter(item => item.outcome === 'failed')
  assert.deepEqual(failed, [{ id: IDS_120[51], name: ROWS_120[51].name, outcome: 'failed', reason: 'engine-failed', before: false, after: false }])
  assert.equal(result.results.filter(item => item.outcome === 'success').length, 119)
  assert.match(result.message, /写入引擎未确认 1 项写入成功/)
  assert.match(result.message, /写后回读显示 1 项未达到目标状态/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.deepEqual(history[0].summary, { succeeded: 119, failed: 1, skipped: 0 })
})

test('later batch exits non-zero after changing state: target reached gives readbackMatched true but success false', async (t) => {
  const { bridge, service } = await setup(t, { bridgeOptions: { state: bigState(60) } })
  const ids = makeRows(60).map(row => row.id)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ids })
  let count = 0
  bridge.onWrite = async (op, appId, batch) => {
    count += 1
    if (count === 2) {
      for (const id of batch) bridge.setAchieved(appId, id, true) // steam did store it, exit code lies
      return {
        code: 1, signal: null, timedOut: false, stdout: JSON.stringify(batch.map(id => ({ id, success: true }))), stderr: 'store failed',
        results: batch.map(id => ({ id, success: true })), parseError: null,
      }
    }
    return undefined
  }
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(bridge.unlockCalls().length, 2)
  assert.equal(result.readbackMatched, true, 'every attempted id reached target and nothing else changed')
  assert.equal(result.success, false, 'engine exit non-zero still fails the batch and overall success')
  assert.deepEqual(result.summary, { succeeded: 50, failed: 10, skipped: 0 })
  assert.deepEqual(result.results.slice(50).map(item => [item.outcome, item.reason, item.after]),
    Array.from({ length: 10 }, () => ['failed', 'engine-failed', true]))
  assert.match(result.message, /退出码 1/)
  assert.match(result.message, /store failed/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history[0].readbackMatched, true)
  assert.equal(history[0].success, false)
})

test('an unrelated achievement changing outside the token set is reported as unexpectedChanges across batches', async (t) => {
  const extra = { id: 'ACH_ZULU_OUTSIDE', name: 'Outside', isAchieved: false, protected: false }
  const rows = [...makeRows(60), extra]
  const { bridge, service } = await setup(t, { bridgeOptions: { state: { [APP]: rows } } })
  const ids = makeRows(60).map(row => row.id)
  const confirmation = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ids })
  let flipped = false
  bridge.onWrite = async () => {
    if (!flipped) { flipped = true; bridge.setAchieved(APP, extra.id, true) }
    return undefined
  }
  const result = await service.apply({ confirmToken: confirmation.confirmToken })
  assert.equal(bridge.unlockCalls().length, 2)
  assert.equal(result.success, false)
  assert.equal(result.readbackMatched, false)
  assert.deepEqual(result.results.slice(0, 60).map(item => item.outcome), Array.from({ length: 60 }, () => 'success'))
  assert.deepEqual(result.unexpectedChanges, [{ id: extra.id, from: false, to: true }])
  assert.deepEqual(result.summary, { succeeded: 60, failed: 0, skipped: 0 })
  assert.match(result.message, /回读发现 1 项其他成就状态发生变化/)
  const history = await service.listHistory({ limit: 5 })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, false)
  assert.deepEqual(history[0].unexpectedChanges, [{ id: extra.id, from: false, to: true }])
})
