// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Durable local store for Steam Achievement Studio manual operations.
 *
 * Two kinds of state live in the per-user data directory:
 *   - backups/<generated-name>.json  raw bytes exported by the bundled engine,
 *                                    plus a sidecar .meta.json with display metadata
 *   - history.jsonl                   append-only user operation log
 *
 * The store never accepts a caller-supplied filesystem path. The only file
 * names it reads or writes are generated here (and re-validated against the
 * backup-name grammar on every read/restore path), so a request cannot escape
 * the data directory. No tokens or Steam credentials are ever persisted.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { EngineError } from './engine-bridge.mjs'

const MAX_APP_ID = 4_294_967_295
const MAX_BACKUP_BYTES = 64 * 1024 * 1024
const BACKUP_FILE_RE = /^(manual|auto-pre-unlock|auto-pre-lock|auto-pre-restore|imported)-([1-9]\d{0,9})-(\d{8}T\d{9}Z)-([0-9a-f]{8})\.json$/
const REASON_BY_PREFIX = Object.freeze({
  manual: 'manual',
  'auto-pre-unlock': 'pre-unlock',
  'auto-pre-lock': 'pre-lock',
  'auto-pre-restore': 'pre-restore',
  imported: 'imported',
})
const PREFIX_BY_REASON = Object.freeze({
  manual: 'manual',
  'pre-unlock': 'auto-pre-unlock',
  'pre-lock': 'auto-pre-lock',
  'pre-restore': 'auto-pre-restore',
  imported: 'imported',
})
const HISTORY_KEYS = Object.freeze([
  'id', 'createdAt', 'appId', 'appName', 'action', 'requestedIds', 'results', 'summary',
  'backupFile', 'restoredFrom', 'readbackMatched', 'engineVersion', 'message',
  'success', 'unexpectedChanges', 'importSummary',
])
const HISTORY_ACTIONS = new Set(['unlock', 'lock', 'restore', 'backup', 'unlock-all', 'lock-all', 'import-backup'])
/** Backup reasons whose snapshots are created automatically by an operation. */
function expectsAuto(reason) {
  return reason !== 'manual' && reason !== 'imported'
}

export class StudioError extends EngineError {
  constructor(message, code = 'INTERNAL_ERROR', status = 500, detail = {}) {
    super(message, code, detail)
    this.name = 'StudioError'
    this.status = status
  }
}

/** Platform data directory. Kept outside the plugin directory and workspace. */
export function resolveDataDir(env = process.env) {
  const local = typeof env?.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : ''
  if (local) return path.resolve(path.join(local, 'DSH', 'steam-achievement-studio'))
  return path.resolve(path.join(os.homedir(), '.dsh', 'steam-achievement-studio'))
}

function compactTimestamp(date) {
  const iso = date.toISOString()
  // 2026-12-23T11:28:42.123Z -> 20261223T112842123Z
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}${iso.slice(20, 23)}Z`
}

function parseCompactTimestamp(compact) {
  if (typeof compact !== 'string' || !/^\d{8}T\d{9}Z$/.test(compact)) return null
  const ms = Date.UTC(
    Number(compact.slice(0, 4)), Number(compact.slice(4, 6)) - 1, Number(compact.slice(6, 8)),
    Number(compact.slice(9, 11)), Number(compact.slice(11, 13)), Number(compact.slice(13, 15)),
    Number(compact.slice(15, 18)),
  )
  if (!Number.isFinite(ms)) return null
  const check = new Date(ms)
  if (Number.isNaN(check.getTime())) return null
  if (compactTimestamp(check) !== compact) return null
  return ms
}

/** Strict parser for generated backup file names (never a user path). */
export function parseBackupFileName(file) {
  if (typeof file !== 'string' || file.length === 0 || file.length > 200) return null
  if (file !== path.basename(file) || file.includes('/') || file.includes('\\') || file.includes('\0')) return null
  if (file === '.' || file === '..') return null
  const match = BACKUP_FILE_RE.exec(file)
  if (!match) return null
  const createdAtMs = parseCompactTimestamp(match[3])
  if (createdAtMs === null) return null
  const appId = Number(match[2])
  if (!Number.isSafeInteger(appId) || appId < 1 || appId > MAX_APP_ID) return null
  const reason = REASON_BY_PREFIX[match[1]]
  return {
    file,
    prefix: match[1],
    reason,
    auto: expectsAuto(reason),
    appId,
    createdAt: new Date(createdAtMs).toISOString(),
    createdAtMs,
    randomHex: match[4],
  }
}

export function isSafeBackupFileName(file) {
  return parseBackupFileName(file) !== null
}

export function buildBackupFileName({ reason, appId, at = new Date(), randomHex }) {
  const prefix = PREFIX_BY_REASON[reason]
  if (!prefix) throw new StudioError('备份原因不合法', 'INVALID_REQUEST', 400)
  if (!Number.isInteger(appId) || appId < 1 || appId > MAX_APP_ID) throw new StudioError('无效的 AppID', 'INVALID_APP_ID', 400)
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) throw new StudioError('无效的备份时间', 'INVALID_REQUEST', 400)
  const hex = typeof randomHex === 'string' && /^[0-9a-f]{8}$/.test(randomHex) ? randomHex : randomBytes(4).toString('hex')
  return `${prefix}-${appId}-${compactTimestamp(date)}-${hex}.json`
}

function sanitizeAppName(value, appId) {
  if (typeof value === 'string') {
    const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200)
    if (cleaned) return cleaned
  }
  return `App ${appId}`
}

function assertAppIdValue(appId) {
  if (!Number.isInteger(appId) || appId < 1 || appId > MAX_APP_ID) {
    throw new StudioError('AppID 必须是 1 到 4294967295 之间的整数', 'INVALID_APP_ID', 400)
  }
}

/**
 * Parse and validate raw export bytes for one app. The bundled CLI writes
 * `{ format_version: 1, exported_at, apps: [{ app_id, app_name, achievements,
 * stats }] }`. We keep the original bytes but require the part we later rely
 * on (achievement ids / achieved flags / permissions) to be well formed.
 */
export function parseExportForApp(raw, appId) {
  assertAppIdValue(appId)
  let bytes
  if (Buffer.isBuffer(raw)) bytes = raw
  else if (raw instanceof Uint8Array) bytes = Buffer.from(raw)
  else throw new StudioError('备份数据格式不正确', 'INVALID_BACKUP_FILE', 400)
  if (bytes.length === 0 || bytes.length > MAX_BACKUP_BYTES) throw new StudioError('备份数据为空或过大', 'INVALID_BACKUP_FILE', 400)
  let parsed
  try {
    parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new StudioError('备份内容不是有效的 JSON', 'INVALID_BACKUP_FILE', 400)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.format_version !== 1) {
    throw new StudioError('备份内容格式版本不受支持', 'INVALID_BACKUP_FILE', 400)
  }
  if (!Array.isArray(parsed.apps)) throw new StudioError('备份内容缺少 apps 列表', 'INVALID_BACKUP_FILE', 400)
  const app = parsed.apps.find(item => item && typeof item === 'object' && Number(item.app_id) === appId)
  if (!app) throw new StudioError('备份不包含该游戏的数据', 'BACKUP_NOT_FOUND', 404)
  if (!Array.isArray(app.achievements) || !Array.isArray(app.stats)) {
    throw new StudioError('备份内容缺少成就或统计数据', 'INVALID_BACKUP_FILE', 400)
  }
  for (const achievement of app.achievements) {
    if (!achievement || typeof achievement !== 'object' || typeof achievement.id !== 'string' || achievement.id.length === 0
      || achievement.id.length > 256 || typeof achievement.is_achieved !== 'boolean'
      || (achievement.permission !== undefined && !Number.isInteger(achievement.permission))) {
      throw new StudioError('备份中的成就条目格式不正确', 'INVALID_BACKUP_FILE', 400)
    }
  }
  return { parsed, app }
}

/**
 * Strict validation for a user-imported local backup. In addition to the
 * regular export validation (format_version 1, valid achievement rows), the
 * document must contain exactly one app and it must be the requested app.
 */
export function parseImportedExport(raw, appId) {
  assertAppIdValue(appId)
  let bytes
  if (Buffer.isBuffer(raw)) bytes = raw
  else if (raw instanceof Uint8Array) bytes = Buffer.from(raw)
  else throw new StudioError('备份数据格式不正确', 'INVALID_BACKUP_FILE', 400)
  if (bytes.length === 0 || bytes.length > MAX_BACKUP_BYTES) {
    throw new StudioError('备份数据为空或过大', 'INVALID_BACKUP_FILE', 400)
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new StudioError('备份内容不是有效的 UTF-8 文本', 'INVALID_BACKUP_FILE', 400)
  }
  let result
  try {
    result = parseExportForApp(bytes, appId)
  } catch (error) {
    if (error instanceof StudioError && error.code === 'BACKUP_NOT_FOUND') {
      throw new StudioError('备份文件不包含该 AppID 的游戏数据', 'INVALID_BACKUP_FILE', 400)
    }
    throw error
  }
  const { parsed, app } = result
  if (!Array.isArray(parsed.apps) || parsed.apps.length !== 1 || app.app_id !== appId) {
    throw new StudioError('备份文件必须且只能包含该 AppID 的一个游戏', 'INVALID_BACKUP_FILE', 400)
  }
  return { parsed, app, bytes }
}

/** In-memory-only read model for a stored backup. */
function publicBackup(meta) {
  return {
    file: meta.file,
    appId: meta.appId,
    appName: meta.appName,
    createdAt: meta.createdAt,
    bytes: meta.bytes,
    auto: meta.auto,
    reason: meta.reason,
    path: meta.path,
  }
}

function sanitizeHistoryEntry(raw) {
  const out = {}
  for (const key of HISTORY_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) out[key] = raw[key]
  }
  return out
}

export class StudioStore {
  constructor({ dataDir = resolveDataDir(), now = () => new Date() } = {}) {
    if (typeof dataDir !== 'string' || dataDir.trim().length === 0) throw new TypeError('dataDir must be a non-empty string')
    this.dataDir = path.resolve(dataDir)
    this.backupsDir = path.join(this.dataDir, 'backups')
    this.historyFile = path.join(this.dataDir, 'history.jsonl')
    this.now = typeof now === 'function' ? now : () => new Date()
    this.historyQueue = Promise.resolve()
  }

  async ensureLayout() {
    await fs.mkdir(this.backupsDir, { recursive: true, mode: 0o700 })
    // Windows ignores POSIX modes; chmod best-effort keeps POSIX hosts tight.
    await fs.chmod(this.dataDir, 0o700).catch(() => {})
    await fs.chmod(this.backupsDir, 0o700).catch(() => {})
  }

  #backupPath(file) {
    const parsed = parseBackupFileName(file)
    if (!parsed) throw new StudioError('备份文件名不合法', 'INVALID_BACKUP_FILE', 400)
    const full = path.join(this.backupsDir, parsed.file)
    if (path.dirname(full) !== this.backupsDir) throw new StudioError('备份文件名不合法', 'INVALID_BACKUP_FILE', 400)
    return full
  }

  /**
   * Save one raw export snapshot. Never overwrites an existing backup; retries
   * a fresh random suffix on the (unlikely) collision.
   */
  async saveBackup({ appId, appName, raw, auto, reason, createdAt = this.now() }) {
    assertAppIdValue(appId)
    if (!PREFIX_BY_REASON[reason]) throw new StudioError('备份原因不合法', 'INVALID_REQUEST', 400)
    if (auto !== expectsAuto(reason)) throw new StudioError('备份参数不一致', 'INVALID_REQUEST', 400)
    let bytes
    if (Buffer.isBuffer(raw)) bytes = raw
    else if (raw instanceof Uint8Array) bytes = Buffer.from(raw)
    else throw new StudioError('备份数据格式不正确', 'INVALID_BACKUP_FILE', 400)
    if (bytes.length === 0 || bytes.length > MAX_BACKUP_BYTES) throw new StudioError('备份数据为空或过大', 'INVALID_BACKUP_FILE', 400)
    const { app } = parseExportForApp(bytes, appId)
    const date = createdAt instanceof Date ? createdAt : new Date(createdAt)
    if (Number.isNaN(date.getTime())) throw new StudioError('无效的备份时间', 'INVALID_REQUEST', 400)
    const resolvedName = sanitizeAppName(
      typeof appName === 'string' && appName.trim() ? appName : (typeof app.app_name === 'string' && app.app_name.trim() ? app.app_name : null),
      appId,
    )
    await this.ensureLayout()
    let lastError = null
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const file = buildBackupFileName({ reason, appId, at: date })
      const full = this.#backupPath(file)
      try {
        await fs.writeFile(full, bytes, { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if (error?.code === 'EEXIST') { lastError = error; continue }
        throw new StudioError(`无法写入备份文件：${error?.message ?? error}`, 'STORE_FAILED', 500)
      }
      const meta = {
        meta_version: 1,
        file,
        appId,
        appName: resolvedName,
        createdAt: date.toISOString(),
        bytes: bytes.length,
        auto,
        reason,
      }
      try {
        await fs.writeFile(`${full}.meta.json`, JSON.stringify(meta), { flag: 'wx', mode: 0o600 })
        await fs.chmod(full, 0o600).catch(() => {})
        await fs.chmod(`${full}.meta.json`, 0o600).catch(() => {})
      } catch (error) {
        await fs.unlink(full).catch(() => {})
        await fs.unlink(`${full}.meta.json`).catch(() => {})
        throw new StudioError(`无法写入备份元数据：${error?.message ?? error}`, 'STORE_FAILED', 500)
      }
      return publicBackup({ ...meta, path: full })
    }
    throw new StudioError(`无法生成唯一的备份文件名：${lastError?.message ?? 'too many collisions'}`, 'STORE_FAILED', 500)
  }

  /** Read one stored backup for a given app; wrong-app/corrupt files are rejected. */
  async readBackup(appId, file) {
    assertAppIdValue(appId)
    if (!isSafeBackupFileName(file)) throw new StudioError('备份文件名不合法（只能是备份目录内的文件名）', 'INVALID_BACKUP_FILE', 400)
    const parsedName = parseBackupFileName(file)
    if (parsedName.appId !== appId) throw new StudioError('未找到该游戏的本地备份', 'BACKUP_NOT_FOUND', 404)
    const full = this.#backupPath(file)
    let stat
    try {
      stat = await fs.lstat(full)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') throw new StudioError('未找到该游戏的本地备份', 'BACKUP_NOT_FOUND', 404)
      throw new StudioError(`无法读取备份文件：${error?.message ?? error}`, 'STORE_FAILED', 500)
    }
    if (!stat.isFile()) throw new StudioError('未找到该游戏的本地备份', 'BACKUP_NOT_FOUND', 404)
    let raw
    try {
      raw = await fs.readFile(full)
    } catch (error) {
      if (error?.code === 'ENOENT') throw new StudioError('未找到该游戏的本地备份', 'BACKUP_NOT_FOUND', 404)
      throw new StudioError(`无法读取备份文件：${error?.message ?? error}`, 'STORE_FAILED', 500)
    }
    const { parsed, app } = parseExportForApp(raw, appId)
    let sidecar = null
    try {
      const text = await fs.readFile(`${full}.meta.json`, 'utf8')
      const value = JSON.parse(text)
      if (value && typeof value === 'object' && !Array.isArray(value)) sidecar = value
    } catch (error) {
      if (error?.code !== 'ENOENT') sidecar = null
    }
    if (sidecar) {
      if (sidecar.file !== file || Number(sidecar.appId) !== appId) {
        throw new StudioError('备份元数据与文件不匹配', 'INVALID_BACKUP_FILE', 400)
      }
    }
    const createdAtMs = sidecar && typeof sidecar.createdAt === 'string' && Number.isFinite(Date.parse(sidecar.createdAt))
      ? Date.parse(sidecar.createdAt) : parsedName.createdAtMs
    const appName = sanitizeAppName(
      sidecar && typeof sidecar.appName === 'string' && sidecar.appName.trim()
        ? sidecar.appName
        : (typeof app.app_name === 'string' ? app.app_name : null),
      appId,
    )
    const backup = publicBackup({
      file,
      appId,
      appName,
      createdAt: new Date(createdAtMs).toISOString(),
      bytes: raw.length,
      auto: parsedName.auto,
      reason: parsedName.reason,
      path: full,
    })
    return { backup, raw, parsed, app }
  }

  /** Newest-first backups for one app only. Corrupt/orphaned entries are skipped. */
  async listBackups(appId) {
    assertAppIdValue(appId)
    let entries
    try {
      entries = await fs.readdir(this.backupsDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return []
      throw new StudioError(`无法读取备份目录：${error?.message ?? error}`, 'STORE_FAILED', 500)
    }
    const found = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const parsedName = parseBackupFileName(entry.name)
      if (!parsedName || parsedName.appId !== appId) continue
      const full = this.#backupPath(entry.name)
      let stat
      try { stat = await fs.lstat(full) } catch { continue }
      if (!stat.isFile()) continue
      let sidecar = null
      try {
        const value = JSON.parse(await fs.readFile(`${full}.meta.json`, 'utf8'))
        if (value && typeof value === 'object' && !Array.isArray(value)) sidecar = value
      } catch { sidecar = null }
      if (sidecar && (sidecar.file !== entry.name || Number(sidecar.appId) !== appId)) continue
      let appName = null
      let createdAtMs = null
      if (sidecar) {
        if (typeof sidecar.appName === 'string' && sidecar.appName.trim()) appName = sidecar.appName
        if (typeof sidecar.createdAt === 'string' && Number.isFinite(Date.parse(sidecar.createdAt))) createdAtMs = Date.parse(sidecar.createdAt)
      }
      if (!appName || createdAtMs === null) {
        // Sidecar absent/unreadable: fall back to the validated file's own data.
        try {
          const raw = await fs.readFile(full)
          const { app } = parseExportForApp(raw, appId)
          if (!appName) appName = sanitizeAppName(typeof app.app_name === 'string' ? app.app_name : null, appId)
          if (createdAtMs === null) createdAtMs = parsedName.createdAtMs
        } catch { continue }
      }
      found.push({
        ...publicBackup({
          file: entry.name,
          appId,
          appName: sanitizeAppName(appName, appId),
          createdAt: new Date(createdAtMs).toISOString(),
          bytes: stat.size,
          auto: parsedName.auto,
          reason: parsedName.reason,
          path: full,
        }),
        _sortMs: createdAtMs,
      })
    }
    found.sort((a, b) => (b._sortMs - a._sortMs) || (a.file < b.file ? 1 : a.file > b.file ? -1 : 0))
    return found.map(({ _sortMs, ...backup }) => backup)
  }

  /** Append one entry to history.jsonl without ever revealing write errors as data. */
  async appendHistory(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('history entry must be an object')
    const line = `${JSON.stringify(entry)}\n`
    const run = this.historyQueue.catch(() => {}).then(async () => {
      await this.ensureLayout()
      await fs.appendFile(this.historyFile, line, { encoding: 'utf8', mode: 0o600 })
      await fs.chmod(this.historyFile, 0o600).catch(() => {})
    })
    this.historyQueue = run.catch(() => {})
    return run
  }

  /** Newest-first history, optionally filtered by appId then limited. */
  async readHistory({ limit = 50, appId = null } = {}) {
    if (appId !== null) assertAppIdValue(appId)
    const max = Number.isInteger(limit) && limit > 0 ? limit : 50
    let text
    try {
      text = await fs.readFile(this.historyFile, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return []
      throw new StudioError(`无法读取历史记录：${error?.message ?? error}`, 'STORE_FAILED', 500)
    }
    const lines = text.split('\n')
    const out = []
    for (let index = lines.length - 1; index >= 0 && out.length < max; index -= 1) {
      const line = lines[index].trim()
      if (!line) continue
      let raw
      try { raw = JSON.parse(line) } catch { continue }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      if (typeof raw.id !== 'string' || !HISTORY_ACTIONS.has(raw.action)) continue
      if (!Number.isInteger(raw.appId)) continue
      if (appId !== null && raw.appId !== appId) continue
      out.push(sanitizeHistoryEntry(raw))
    }
    return out
  }
}
