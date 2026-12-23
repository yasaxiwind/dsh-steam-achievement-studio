// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  StudioStore, StudioError, resolveDataDir, buildBackupFileName, parseBackupFileName,
  isSafeBackupFileName, parseExportForApp,
} from '../../store.mjs'

const APP = 100
const AT = new Date('2026-12-23T11:28:42.123Z')
const NAME = 'manual-100-20261223T112842123Z-deadbeef.json'
const RAW = Buffer.from(`${JSON.stringify({
  format_version: 1,
  exported_at: '2026-12-23T11:28:42Z',
  apps: [{
    app_id: APP,
    app_name: 'Sample',
    achievements: [{ id: 'A1', is_achieved: true, permission: 0 }, { id: 'A2', is_achieved: false, permission: 1 }],
    stats: [{ id: 's1', value: { int: 3 }, permission: 0 }],
  }],
}, null, 2)}\n`, 'utf8')

async function makeStore(t, now = () => new Date('2026-12-23T11:28:42.123Z')) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-steam-p1-store-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  return { dir, store: new StudioStore({ dataDir: dir, now }) }
}

test('resolveDataDir: LOCALAPPDATA on Windows, ~/.dsh fallback', () => {
  const local = 'C:\\FakeProfile\\AppData\\Local'
  assert.equal(resolveDataDir({ LOCALAPPDATA: local }), path.resolve(path.join(local, 'DSH', 'steam-achievement-studio')))
  assert.equal(resolveDataDir({ LOCALAPPDATA: '   ' }), path.resolve(path.join(os.homedir(), '.dsh', 'steam-achievement-studio')))
  assert.equal(resolveDataDir({}), path.resolve(path.join(os.homedir(), '.dsh', 'steam-achievement-studio')))
})

test('backup file names: generated grammar round-trips and rejects traversal/garbage', () => {
  for (const [reason, prefix, auto] of [
    ['manual', 'manual', false], ['pre-unlock', 'auto-pre-unlock', true],
    ['pre-lock', 'auto-pre-lock', true], ['pre-restore', 'auto-pre-restore', true],
  ]) {
    const name = buildBackupFileName({ reason, appId: APP, at: AT, randomHex: '0011aabb' })
    assert.equal(name, `${prefix}-100-20261223T112842123Z-0011aabb.json`)
    assert.equal(isSafeBackupFileName(name), true)
    const parsed = parseBackupFileName(name)
    assert.deepEqual(parsed, {
      file: name, prefix, reason, auto, appId: 100, createdAt: AT.toISOString(), createdAtMs: AT.getTime(), randomHex: '0011aabb',
    })
  }
  const bad = [
    '', '.', '..', '../manual-100-20261223T112842123Z-deadbeef.json', 'sub/manual-100-20261223T112842123Z-deadbeef.json',
    'manual-100-20261223T112842123Z-deadbeef.json/..', 'C:\\x\\manual-100-20261223T112842123Z-deadbeef.json',
    'manual-0-20261223T112842123Z-deadbeef.json', 'manual-100-20261223T112842123Z-DEADBEEF.json',
    'manual-100-20261223T112842123Z-deadbeef.json.meta.json', 'manual-100-20261223T112842123Z-deadbeef.txt',
    'manual-4294967296-20261223T112842123Z-deadbeef.json', 'auto-pre-unlock-all-100-20261223T112842123Z-deadbeef.json',
    'unknown-100-20261223T112842123Z-deadbeef.json', 'manual-100-20261323T112842123Z-deadbeef.json',
    'manual-100-20261223T112842123Z-deadbeef.json\0', 'x'.repeat(300),
  ]
  for (const name of bad) {
    assert.equal(isSafeBackupFileName(name), false, `should reject ${JSON.stringify(name)}`)
    assert.equal(parseBackupFileName(name), null)
  }
})

test('parseExportForApp validates format and ownership', () => {
  const { parsed, app } = parseExportForApp(RAW, APP)
  assert.equal(parsed.format_version, 1)
  assert.equal(app.app_id, APP)
  assert.equal(parseExportForApp(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), RAW]), APP).app.app_id, APP, 'UTF-8 BOM tolerated')
  const cases = [
    [Buffer.from('not json'), 'INVALID_BACKUP_FILE', 400],
    [Buffer.from(JSON.stringify({ format_version: 2, apps: [] })), 'INVALID_BACKUP_FILE', 400],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: {} })), 'INVALID_BACKUP_FILE', 400],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ app_id: 200, achievements: [], stats: [] }] })), 'BACKUP_NOT_FOUND', 404],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ app_id: APP, achievements: [] }] })), 'INVALID_BACKUP_FILE', 400],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ app_id: APP, achievements: [{ id: 'x', is_achieved: 'yes', permission: 0 }], stats: [] }] })), 'INVALID_BACKUP_FILE', 400],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ app_id: APP, achievements: [{ id: '', is_achieved: true, permission: 0 }], stats: [] }] })), 'INVALID_BACKUP_FILE', 400],
    [Buffer.from(JSON.stringify({ format_version: 1, apps: [{ app_id: APP, achievements: [], stats: [] }] })), null],
  ]
  for (const [raw, code] of cases) {
    if (code === null) { assert.doesNotThrow(() => parseExportForApp(raw, APP)); continue }
    assert.throws(() => parseExportForApp(raw, APP), error => {
      assert.equal(error.code, code)
      return true
    })
  }
  assert.throws(() => parseExportForApp('string', APP), error => error.code === 'INVALID_BACKUP_FILE' && error.status === 400)
  assert.throws(() => parseExportForApp(RAW, 0), error => error.code === 'INVALID_APP_ID')
})

test('saveBackup writes raw bytes + sidecar under the data dir; list/read round-trip', async (t) => {
  const { dir, store } = await makeStore(t)
  // Empty store: list returns [] and does not create directories by itself.
  assert.deepEqual(await store.listBackups(APP), [])
  assert.deepEqual(await store.readHistory({ limit: 10 }), [])
  assert.equal(await fs.stat(dir).then(stat => stat.isDirectory()), true)

  const saved = await store.saveBackup({ appId: APP, appName: 'Test Game', raw: RAW, auto: false, reason: 'manual', createdAt: AT })
  assert.equal(path.dirname(saved.path), path.join(dir, 'backups'))
  assert.match(saved.file, /^manual-100-20261223T112842123Z-[0-9a-f]{8}\.json$/)
  assert.deepEqual(await fs.readFile(saved.path), RAW, 'raw export bytes stored verbatim')
  assert.equal(saved.bytes, RAW.length)
  assert.equal(saved.appName, 'Test Game')
  assert.equal(saved.createdAt, AT.toISOString())
  assert.equal(saved.auto, false)
  const sidecar = JSON.parse(await fs.readFile(`${saved.path}.meta.json`, 'utf8'))
  assert.equal(sidecar.file, saved.file)
  assert.equal(sidecar.appId, APP)

  const listed = await store.listBackups(APP)
  assert.deepEqual(listed, [saved])
  assert.deepEqual(await store.listBackups(200), [])
  const read = await store.readBackup(APP, saved.file)
  assert.deepEqual(read.backup, saved)
  assert.deepEqual(read.raw, RAW)
  assert.equal(read.app.app_id, APP)
})

test('saveBackup validates arguments and never overwrites an existing backup', async (t) => {
  const { store } = await makeStore(t)
  const first = await store.saveBackup({ appId: APP, appName: 'Test Game', raw: RAW, auto: false, reason: 'manual', createdAt: AT })
  const second = await store.saveBackup({ appId: APP, appName: 'Test Game', raw: RAW, auto: false, reason: 'manual', createdAt: AT })
  assert.notEqual(first.file, second.file)
  assert.equal((await store.listBackups(APP)).length, 2)
  await assert.rejects(store.saveBackup({ appId: APP, appName: 'x', raw: RAW, auto: true, reason: 'manual', createdAt: AT }), error => error.code === 'INVALID_REQUEST')
  await assert.rejects(store.saveBackup({ appId: APP, appName: 'x', raw: RAW, auto: false, reason: 'pre-unlock', createdAt: AT }), error => error.code === 'INVALID_REQUEST')
  await assert.rejects(store.saveBackup({ appId: APP, appName: 'x', raw: Buffer.from('bad'), auto: false, reason: 'manual', createdAt: AT }), error => error.code === 'INVALID_BACKUP_FILE')
  await assert.rejects(store.saveBackup({ appId: 0, appName: 'x', raw: RAW, auto: false, reason: 'manual', createdAt: AT }), error => error.code === 'INVALID_APP_ID')
})

test('readBackup rejects unsafe/wrong-app/corrupt files and sidecar tampering', async (t) => {
  const { store } = await makeStore(t)
  const saved = await store.saveBackup({ appId: APP, appName: 'Test Game', raw: RAW, auto: false, reason: 'manual', createdAt: AT })
  for (const bad of ['', '../x.json', 'a/b.json', 'C:\\x.json', 42, null, NAME.replace('.json', '.txt')]) {
    await assert.rejects(store.readBackup(APP, bad), error => error.code === 'INVALID_BACKUP_FILE' && error.status === 400)
  }
  await assert.rejects(store.readBackup(APP, 'manual-100-20261223T000000000Z-deadbeef.json'), error => error.code === 'BACKUP_NOT_FOUND' && error.status === 404)
  await assert.rejects(store.readBackup(200, saved.file), error => error.code === 'BACKUP_NOT_FOUND' && error.status === 404)
  // Corrupt raw content.
  const original = await fs.readFile(saved.path)
  await fs.writeFile(saved.path, 'garbage')
  await assert.rejects(store.readBackup(APP, saved.file), error => error.code === 'INVALID_BACKUP_FILE' && error.status === 400)
  await fs.writeFile(saved.path, original)
  // Sidecar mismatch is detected.
  const metaPath = `${saved.path}.meta.json`
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'))
  await fs.writeFile(metaPath, JSON.stringify({ ...meta, appId: 200 }))
  await assert.rejects(store.readBackup(APP, saved.file), error => error.code === 'INVALID_BACKUP_FILE' && error.status === 400)
  assert.deepEqual(await store.listBackups(APP), [], 'mismatched sidecar entries are not listed as this app backups')
  // Delete sidecar -> list/read still work from filename + raw data.
  await fs.rm(metaPath)
  const listed = await store.listBackups(APP)
  assert.equal(listed.length, 1)
  assert.equal(listed[0].file, saved.file)
  assert.equal(listed[0].appName, 'Sample', 'falls back to export app_name')
  assert.equal(listed[0].createdAt, AT.toISOString(), 'falls back to filename timestamp')
  const read = await store.readBackup(APP, saved.file)
  assert.equal(read.backup.appName, 'Sample')
})

test('unrelated files in backups/ are ignored, never served or listed', async (t) => {
  const { dir, store } = await makeStore(t)
  const saved = await store.saveBackup({ appId: APP, appName: 'Test Game', raw: RAW, auto: false, reason: 'manual', createdAt: AT })
  const backupsDir = path.join(dir, 'backups')
  await fs.writeFile(path.join(backupsDir, 'notes.txt'), 'hello')
  await fs.writeFile(path.join(backupsDir, 'manual-100-20261223T112842123Z-deadbeef.json.bak'), 'hello')
  await fs.mkdir(path.join(backupsDir, 'manual-200-20261223T112842123Z-deadbeef.json'))
  assert.deepEqual((await store.listBackups(APP)).map(item => item.file), [saved.file])
  assert.deepEqual(await store.listBackups(200), [])
})

test('append-only history: one JSON object per line, readable without a sidecar, tolerant of missing file', async (t) => {
  const { dir, store } = await makeStore(t)
  assert.deepEqual(await store.readHistory(), [])
  const entry = { id: 'e1', createdAt: AT.toISOString(), appId: APP, appName: 'Test Game', action: 'backup', requestedIds: [], results: [], summary: { succeeded: 0, failed: 0, skipped: 0 }, backupFile: NAME, restoredFrom: null, readbackMatched: null, engineVersion: '1.6.9', message: null }
  await store.appendHistory(entry)
  await store.appendHistory({ ...entry, id: 'e2', action: 'unlock', appId: 200 })
  const text = await fs.readFile(path.join(dir, 'history.jsonl'), 'utf8')
  assert.equal(text.split('\n').filter(Boolean).length, 2)
  assert.deepEqual((await store.readHistory({ limit: 10 })).map(item => item.id), ['e2', 'e1'])
  assert.deepEqual((await store.readHistory({ limit: 10, appId: APP })).map(item => item.id), ['e1'])
  assert.deepEqual((await store.readHistory({ limit: 1 })).map(item => item.id), ['e2'])
})

test('StudioError carries code/status and remains an EngineError', () => {
  const error = new StudioError('msg', 'SOME_CODE', 409)
  assert.equal(error.code, 'SOME_CODE')
  assert.equal(error.status, 409)
  assert.equal(error.name, 'StudioError')
  assert.equal(error instanceof Error, true)
})
