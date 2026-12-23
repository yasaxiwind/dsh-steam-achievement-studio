// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { APP, OTHER_APP, setup, expectStudioError, confirm } from './helpers.mjs'

test('confirm unlock filters protected / already-unlocked / not-found, dedupes and never writes', async (t) => {
  const { bridge, service } = await setup(t)
  const before = bridge.achievementState(APP)
  const result = await confirm(service, {
    action: 'unlock',
    appId: APP,
    achievementIds: ['ACH_BRAVO', 'ACH_ALPHA', 'ACH_DELTA', 'ACH_ECHO', 'ACH_MISSING', 'ACH_CHARLIE', 'ACH_BRAVO'],
  })
  assert.deepEqual(result.preview, {
    action: 'unlock',
    appId: APP,
    appName: 'Test Game',
    items: [
      { id: 'ACH_BRAVO', name: 'Bravo', current: false },
      { id: 'ACH_CHARLIE', name: 'Charlie', current: false },
    ],
    skipped: [
      { id: 'ACH_ALPHA', name: 'Alpha', reason: 'already-unlocked' },
      { id: 'ACH_DELTA', name: 'Delta', reason: 'protected' },
      { id: 'ACH_ECHO', name: 'Echo', reason: 'protected' },
      { id: 'ACH_MISSING', name: 'ACH_MISSING', reason: 'not-found' },
    ],
  })
  assert.ok(Date.parse(result.expiresAt) > Date.now())
  assert.equal(service.pendingConfirmationCount, 1)
  assert.equal(result.confirmToken.includes('.'), false)
  assert.equal(JSON.stringify(result.preview).includes(result.confirmToken), false)
  assert.equal(bridge.writeCalls().length, 0, 'confirmation must not call any write command')
  assert.equal(bridge.calls.some(call => call.op === 'exportApp'), false, 'confirmation must not export')
  assert.deepEqual(bridge.achievementState(APP), before, 'state untouched')
})

test('confirm lock chooses unlocked writable items and classifies every skip correctly', async (t) => {
  const { bridge, service } = await setup(t)
  const result = await confirm(service, {
    action: 'lock',
    appId: APP,
    achievementIds: ['ACH_BRAVO', 'ACH_ALPHA', 'ACH_DELTA', 'ACH_ECHO', 'ACH_MISSING', 'ACH_CHARLIE'],
  })
  assert.deepEqual(result.preview.items, [{ id: 'ACH_ALPHA', name: 'Alpha', current: true }])
  assert.deepEqual(result.preview.skipped, [
    { id: 'ACH_BRAVO', name: 'Bravo', reason: 'already-locked' },
    { id: 'ACH_DELTA', name: 'Delta', reason: 'protected' },
    { id: 'ACH_ECHO', name: 'Echo', reason: 'protected' },
    { id: 'ACH_MISSING', name: 'ACH_MISSING', reason: 'not-found' },
    { id: 'ACH_CHARLIE', name: 'Charlie', reason: 'already-locked' },
  ])
  assert.equal(bridge.writeCalls().length, 0)
})

test('confirm with nothing executable returns NOTHING_TO_DO 409 and issues no token', async (t) => {
  const { bridge, service } = await setup(t)
  for (const action of ['unlock', 'lock']) {
    const ids = action === 'unlock'
      ? ['ACH_ALPHA', 'ACH_DELTA', 'ACH_ECHO', 'ACH_MISSING']
      : ['ACH_BRAVO', 'ACH_CHARLIE', 'ACH_DELTA', 'ACH_ECHO', 'ACH_MISSING']
    await assert.rejects(
      service.createConfirmation({ action, appId: APP, achievementIds: ids }),
      error => {
        assert.equal(error.code, 'NOTHING_TO_DO')
        assert.equal(error.status, 409)
        assert.equal(error.message, '没有可执行的成就（可能已解锁、已锁定或受保护）')
        return true
      },
    )
  }
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(bridge.writeCalls().length, 0)
})

test('confirm validates the request body strictly', async (t) => {
  const { service, bridge } = await setup(t)
  const badBodies = [
    [null, 'INVALID_REQUEST'],
    [[], 'INVALID_REQUEST'],
    ['unlock', 'INVALID_REQUEST'],
    [{ appId: APP, achievementIds: ['ACH_BRAVO'] }, 'INVALID_ACTION'],
    // P2: unlock-all / lock-all are supported actions, but only with their exact
    // {action, appId, typedConfirmation} body shape (achievementIds is rejected).
    [{ action: 'unlock-all', appId: APP, achievementIds: ['ACH_BRAVO'] }, 'INVALID_REQUEST'],
    [{ action: 'lock-all', appId: APP, achievementIds: ['ACH_BRAVO'] }, 'INVALID_REQUEST'],
    [{ action: 'set-stat', appId: APP, achievementIds: ['ACH_BRAVO'] }, 'INVALID_ACTION'],
    [{ action: 'backup', appId: APP, achievementIds: ['ACH_BRAVO'] }, 'INVALID_ACTION'],
    [{ action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'], extra: true }, 'INVALID_REQUEST'],
    [{ action: 'unlock', appId: APP, achievementIds: ['ACH_BRAVO'], confirmToken: 'x' }, 'INVALID_REQUEST'],
    [{ action: 'unlock', appId: 0, achievementIds: ['ACH_BRAVO'] }, 'INVALID_APP_ID'],
    [{ action: 'unlock', appId: -1, achievementIds: ['ACH_BRAVO'] }, 'INVALID_APP_ID'],
    [{ action: 'unlock', appId: 1.5, achievementIds: ['ACH_BRAVO'] }, 'INVALID_APP_ID'],
    [{ action: 'unlock', appId: '100', achievementIds: ['ACH_BRAVO'] }, 'INVALID_APP_ID'],
    [{ action: 'unlock', appId: null, achievementIds: ['ACH_BRAVO'] }, 'INVALID_APP_ID'],
    [{ action: 'unlock', appId: 4294967296, achievementIds: ['ACH_BRAVO'] }, 'INVALID_APP_ID'],
    [{ action: 'lock', appId: APP, achievementIds: 'ACH_BRAVO' }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: null }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: [] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: [123] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: [''] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: ['   '] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: ['x'.repeat(257)] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: ['-stealth'] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: ['bad\u0000id'] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: ['bad\nid'] }, 'INVALID_ACHIEVEMENT_IDS'],
    [{ action: 'lock', appId: APP, achievementIds: Array.from({ length: 5001 }, () => 'X') }, 'INVALID_ACHIEVEMENT_IDS'],
  ]
  for (const [body, code] of badBodies) {
    await assert.rejects(service.createConfirmation(body), error => {
      assert.equal(error.code, code, `body ${JSON.stringify(body)} -> ${error.code} ${error.message}`)
      assert.equal(error.status, 400)
      return true
    })
  }
  assert.equal(service.pendingConfirmationCount, 0)
  assert.equal(bridge.writeCalls().length, 0)
})

test('confirm accepts exactly 5000 requested ids (P2 cap) and rejects 5001', async (t) => {
  const { service } = await setup(t)
  const ids = ['ACH_BRAVO', ...Array.from({ length: 4999 }, (_, index) => `EXTRA_${index}`)]
  const result = await confirm(service, { action: 'unlock', appId: APP, achievementIds: ids })
  assert.deepEqual(result.preview.items.map(item => item.id), ['ACH_BRAVO'])
  assert.equal(result.preview.skipped.length, 4999)
  await expectStudioError(
    service.createConfirmation({ action: 'unlock', appId: APP, achievementIds: [...ids, 'ONE_MORE'] }),
    'INVALID_ACHIEVEMENT_IDS', 400,
  )
})

test('restore confirmation validates the selected local backup and calls no engine', async (t) => {
  const { bridge, service, dir } = await setup(t)
  const manual = await service.createManualBackup({ appId: APP })
  const engineCallsBefore = bridge.calls.length
  const result = await confirm(service, { action: 'restore', appId: APP, backupFile: manual.backup.file })
  assert.deepEqual(result.preview.items, [])
  assert.deepEqual(result.preview.skipped, [])
  assert.equal(result.preview.action, 'restore')
  assert.equal(result.preview.appId, APP)
  assert.equal(result.preview.appName, 'Test Game')
  assert.equal(result.preview.backup.file, manual.backup.file)
  assert.equal(result.preview.backup.appId, APP)
  assert.equal(result.preview.backup.auto, false)
  assert.equal(result.preview.backup.reason, 'manual')
  assert.equal(result.preview.backup.bytes, manual.backup.bytes)
  assert.equal(result.preview.backup.path, path.join(dir, 'backups', manual.backup.file))
  assert.equal(bridge.calls.length, engineCallsBefore, 'restore confirmation is a pure local read')

  // Malformed / path-like names are rejected as 400.
  for (const backupFile of ['', '../x.json', 'a/b.json', 'a\\b.json', '/etc/passwd', '.', '..', 'manual-100.json', 'notes.txt', 42, null, 'manual-100-20261223T000000000Z-DEADBEEF.json']) {
    await expectStudioError(
      service.createConfirmation({ action: 'restore', appId: APP, backupFile }),
      'INVALID_BACKUP_FILE', 400,
    )
  }
  // Well-formed name that does not exist -> 404.
  await expectStudioError(
    service.createConfirmation({ action: 'restore', appId: APP, backupFile: 'manual-100-20261223T000000000Z-deadbeef.json' }),
    'BACKUP_NOT_FOUND', 404,
  )
  // A real backup of another app is not visible/valid for this app.
  const other = await service.createManualBackup({ appId: OTHER_APP })
  await expectStudioError(
    service.createConfirmation({ action: 'restore', appId: APP, backupFile: other.backup.file }),
    'BACKUP_NOT_FOUND', 404,
  )
  // Extra / missing fields are rejected.
  await expectStudioError(
    service.createConfirmation({ action: 'restore', appId: APP, backupFile: manual.backup.file, achievementIds: [] }),
    'INVALID_REQUEST', 400,
  )
  await expectStudioError(
    service.createConfirmation({ action: 'restore', appId: APP }),
    'INVALID_BACKUP_FILE', 400,
  )
  // Corrupt content under a valid name -> 400; content of another app -> 404.
  const full = path.join(dir, 'backups', manual.backup.file)
  const original = await fs.readFile(full)
  await fs.writeFile(full, 'not json at all')
  await expectStudioError(service.createConfirmation({ action: 'restore', appId: APP, backupFile: manual.backup.file }), 'INVALID_BACKUP_FILE', 400)
  await fs.writeFile(full, await fs.readFile(path.join(dir, 'backups', other.backup.file)))
  await expectStudioError(service.createConfirmation({ action: 'restore', appId: APP, backupFile: manual.backup.file }), 'BACKUP_NOT_FOUND', 404)
  await fs.writeFile(full, original)
  // Back to valid after restoring the original bytes.
  const again = await confirm(service, { action: 'restore', appId: APP, backupFile: manual.backup.file })
  assert.equal(again.preview.backup.file, manual.backup.file)
  assert.equal(bridge.writeCalls().length, 0)
})
