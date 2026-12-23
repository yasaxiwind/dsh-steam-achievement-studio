// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildAchievementWriteArgs, buildExportArgs, buildImportArgs, parseJsonArrayOutput,
  normalizeEngineAchievementIds, EngineError,
} from '../../engine-bridge.mjs'

const PLUGIN_DIR = fileURLToPath(new URL('../../', import.meta.url))
const VALID_BACKUP = 'auto-pre-unlock-100-20261223T112842123Z-deadbeef.json'

function expectEngineError(fn, code) {
  assert.throws(fn, error => {
    assert.equal(error instanceof EngineError, true)
    assert.equal(error.code, code, `${error.code}: ${error.message}`)
    return true
  })
}

test('write argv builders only emit explicit-id unlock/lock and never unlock-all/lock-all', () => {
  assert.deepEqual(buildAchievementWriteArgs('unlock', 100, ['ACH_A', 'ACH_B']), ['--stealth', 'unlock', '100', 'ACH_A', 'ACH_B'])
  assert.deepEqual(buildAchievementWriteArgs('lock', 100, ['ACH_A']), ['--stealth', 'lock', '100', 'ACH_A'])
  assert.deepEqual(buildAchievementWriteArgs('unlock', 100, ['ACH_A', 'ACH_A', 'ACH_B']), ['--stealth', 'unlock', '100', 'ACH_A', 'ACH_B'])
  for (const verb of ['unlock-all', 'lock-all', 'set-stat', 'idle', 'import', 'export', 'UNLOCK', '', null, undefined, 42]) {
    expectEngineError(() => buildAchievementWriteArgs(verb, 100, ['ACH_A']), 'INVALID_ACTION')
  }
  for (const appId of [0, -1, 1.5, '100', null, undefined, NaN, 4_294_967_296]) {
    expectEngineError(() => buildAchievementWriteArgs('unlock', appId, ['ACH_A']), 'INVALID_APP_ID')
  }
  for (const ids of [null, 'ACH_A', [], Array.from({ length: 201 }, (_, index) => `A${index}`), [1], [''], ['   '], ['x'.repeat(257)], ['-stealth'], ['--'], ['bad\u0000id'], ['bad\nid']]) {
    expectEngineError(() => buildAchievementWriteArgs('unlock', 100, ids), 'INVALID_ACHIEVEMENT_IDS')
  }
  // 200 ids is the inclusive maximum and is passed through as separate argv items.
  const many = Array.from({ length: 200 }, (_, index) => `ACH_${index}`)
  const args = buildAchievementWriteArgs('unlock', 100, many)
  assert.equal(args.length, 3 + 200)
  assert.deepEqual(args.slice(0, 3), ['--stealth', 'unlock', '100'])
  assert.equal(args.includes('unlock-all'), false)
  assert.equal(args.includes('--all'), false)
  // Ids that merely contain a dash inside are allowed (positional, not option-like).
  assert.deepEqual(normalizeEngineAchievementIds(['ACH-1', 'ACH-2']), ['ACH-1', 'ACH-2'])
})

test('export/import argv builders validate app and path strictly', () => {
  assert.deepEqual(buildExportArgs(424242), ['--stealth', 'export', '424242'])
  for (const appId of [0, -1, 1.5, '100', null, 4_294_967_296]) expectEngineError(() => buildExportArgs(appId), 'INVALID_APP_ID')

  const dir = path.resolve(os.tmpdir(), 'dsh-import-argv-test', 'backups')
  const validPath = path.join(dir, VALID_BACKUP)
  assert.deepEqual(buildImportArgs(validPath, 100), ['--stealth', 'import', '--app-id', '100', validPath])
  // A different app id than the one encoded in the validated filename is refused.
  expectEngineError(() => buildImportArgs(validPath, 200), 'INVALID_BACKUP_FILE')
  const badPaths = [
    null, undefined, 42, '', 'relative/' + VALID_BACKUP, `${dir}\\..\\${VALID_BACKUP}`,
    path.join(dir, 'notes.txt'),
    path.join(dir, VALID_BACKUP.replace('.json', '.json.bak')),
    path.join(dir, 'manual-100-20261223T112842123Z-DEADBEEF.json'),
    path.join(dir, 'x'.repeat(1100) + '.json'),
    `${validPath}\0`,
  ]
  for (const bad of badPaths) expectEngineError(() => buildImportArgs(bad, 100), 'INVALID_BACKUP_FILE')
  // A user-supplied arbitrary path, even an absolute .json one, is never accepted.
  expectEngineError(() => buildImportArgs(path.resolve(os.tmpdir(), 'evil.json'), 100), 'INVALID_BACKUP_FILE')
})

test('parseJsonArrayOutput handles plain JSON and failure diagnostic lines before the array', () => {
  assert.deepEqual(parseJsonArrayOutput('[{"id":"A","success":true}]'), [{ id: 'A', success: true }])
  assert.deepEqual(parseJsonArrayOutput('\uFEFF[\n  {\n    "id": "A",\n    "success": false\n  }\n]\n'), [{ id: 'A', success: false }])
  const noisy = 'Failed to unlock achievement A [weird]\nFailed to unlock achievement B\n[\n  {\n    "id": "A",\n    "success": false\n  },\n  {\n    "id": "B",\n    "success": true\n  }\n]\n'
  assert.deepEqual(parseJsonArrayOutput(noisy), [{ id: 'A', success: false }, { id: 'B', success: true }])
  assert.deepEqual(parseJsonArrayOutput('prefix noise\n[\n {"app_id":100,"achievements_applied":2,"stats_applied":1,"skipped_protected":[],"skipped_unwriteable":[],"errors":[],"reset_would_help":false}\n]\n'),
    [{ app_id: 100, achievements_applied: 2, stats_applied: 1, skipped_protected: [], skipped_unwriteable: [], errors: [], reset_would_help: false }])
  expectEngineError(() => parseJsonArrayOutput(''), 'ENGINE_EMPTY_OUTPUT')
  expectEngineError(() => parseJsonArrayOutput('hello world'), 'ENGINE_BAD_OUTPUT')
  expectEngineError(() => parseJsonArrayOutput('{"id":"A","success":true}'), 'ENGINE_BAD_OUTPUT')
  expectEngineError(() => parseJsonArrayOutput('[not json'), 'ENGINE_BAD_OUTPUT')
  expectEngineError(() => parseJsonArrayOutput('[1,2] trailing garbage'), 'ENGINE_BAD_OUTPUT')
})

test('static constraints: no agent surfaces, timers, schedulers, network clients or all-in-one commands in new Host code', async () => {
  const files = ['index.js', 'manual-service.mjs', 'store.mjs', 'engine-bridge.mjs']
  const sources = Object.fromEntries(await Promise.all(files.map(async file => [file, await fs.readFile(path.join(PLUGIN_DIR, file), 'utf8')])))
  for (const [file, source] of Object.entries(sources)) {
    assert.equal(/\bctx\.tools\b|\btools\.register\b|\bctx\.on\s*\(|\bctx\.commands\b|\bctx\.prompts\b|\bctx\.agents\b|\bctx\.schedule\b/.test(source), false, `${file} must not touch agent/command/schedule surfaces`)
    assert.equal(/\bsetInterval\b|\bsetImmediate\b|clearInterval|clearImmediate/.test(source), false, `${file} must not contain interval/immediate timers`)
    assert.equal(/\bnode:http\b|\bnode:https\b|\bnode:net\b|\bundici\b|\bXMLHttpRequest\b|\bWebSocket\b/.test(source), false, `${file} must not open network clients`)
    // P2 adds product actions named unlock-all / lock-all (executed as batched
    // explicit-id unlock/lock), so those two action identifiers are expected in
    // manual-service/store. The engine bridge and every other all-in-one/stat/
    // idle command literal must stay absent from all Host files.
    assert.equal(/['"]set-stat['"]|['"]idle['"]|['"]unlock_all['"]|['"]lock_all['"]|['"]--all['"]/.test(source), false, `${file} must not contain an all-in-one/stat/idle command literal`)
    if (file === 'engine-bridge.mjs') {
      assert.equal(/['"]unlock-all['"]|['"]lock-all['"]/.test(source), false, 'engine-bridge.mjs must never contain an unlock-all/lock-all command literal')
    }
    // Writes may only reach the bridge through the explicit-id unlock/lock methods.
    assert.equal(/\.(?:unlockAll|lockAll|unlockAllAchievements|lockAllAchievements)\b/.test(source), false, `${file} must not call an all-in-one bridge method`)
    assert.equal(/\bcron\b|\bnode-cron\b|\bsetTimeout\([^)]*,\s*(?:[0-9]+|_?[0-9]+)\)\s*;\s*\/\/\s*schedule/.test(source), false, `${file} must not contain a scheduler`)
  }
  for (const file of ['index.js', 'manual-service.mjs', 'store.mjs']) {
    assert.equal(/\bsetTimeout\b/.test(sources[file]), false, `${file} must not use timers at all`)
  }
  // Only engine-bridge's existing single-call timeout guard uses setTimeout.
  assert.equal((sources['engine-bridge.mjs'].match(/\bsetTimeout\b/g) ?? []).length, 2)
  // Agent-facing registration surfaces are absent from index.js; the only
  // registration call is connection.fetch.register for same-origin routes.
  assert.equal(sources['index.js'].includes('connection.fetch.register'), true)
  assert.equal(sources['index.js'].includes("export const inject = ['connection']"), true)
  for (const marker of ['createGoal', 'subagent', 'agent_teams', 'ctx.hook', 'toolChoice']) {
    assert.equal(sources['index.js'].includes(marker), false, `index.js must not reference ${marker}`)
  }
  // Tokens never enter the store module (history/backups) by design.
  assert.equal(sources['store.mjs'].includes('confirmToken'), false)
  assert.equal(/\btoken\b/i.test(sources['store.mjs']), false)
  // The manual service never logs tokens or request bodies.
  assert.equal(/console\.(log|error|warn|info|debug)/.test(sources['manual-service.mjs'] + sources['store.mjs'] + sources['index.js']), false)
})
