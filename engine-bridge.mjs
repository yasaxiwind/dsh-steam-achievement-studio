// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Steam achievement studio — Engine bridge.
 *
 * Wraps the bundled SamRewritten CLI (unmodified GPL-3.0-only binary, see
 * engine/manifest.json). Read methods run --version, list-apps and
 * list-achievements. The write methods (unlock / lock / export / import) are
 * only reachable from the Host's manual service after a one-time user
 * confirmation token; this module registers no model-facing tool itself.
 *
 * Every argument is passed as an argv element with shell:false and
 * windowsHide:true. unlock/lock accept explicit validated achievement ids
 * (1–200) and never build an `unlock-all` / `lock-all` / stat / idle command.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const DEFAULT_ENGINE = `${HERE}engine/win32-x64/samrewritten-cli.exe`
const MANIFEST_PATH = `${HERE}engine/manifest.json`
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const STEAM_CDN_SUFFIX = '.steamstatic.com'
const PREFERRED_ICON_HOST = 'cdn.cloudflare.steamstatic.com'
const WRITE_TIMEOUT_MS = 120_000
const MAX_WRITE_IDS = 200
const MAX_APP_ID = 4_294_967_295
const IMPORT_FILE_RE = /^(manual|auto-pre-unlock|auto-pre-lock|auto-pre-restore|imported)-([1-9]\d{0,9})-(\d{8}T\d{9}Z)-([0-9a-f]{8})\.json$/

export class EngineError extends Error {
  constructor(message, code = 'ENGINE_ERROR', detail = {}) {
    super(message)
    this.name = 'EngineError'
    this.code = code
    this.detail = detail
  }
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Accept only https artwork URLs on Valve's official SteamStatic CDNs. */
function steamStaticUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null
  let url
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  const host = url.hostname.toLowerCase()
  if (host !== 'steamstatic.com' && !host.endsWith(STEAM_CDN_SUFFIX)) return null
  return url.href
}

/** Prefer Cloudflare's CDN host for achievement icons; on some networks the
 * legacy cdn.steamstatic.com edge is unreachable from the desktop renderer. */
function preferredIconUrl(value) {
  const safe = steamStaticUrl(value)
  if (!safe) return null
  try {
    const url = new URL(safe)
    if (url.hostname.toLowerCase() === 'cdn.steamstatic.com') url.hostname = PREFERRED_ICON_HOST
    return url.href
  } catch { return safe }
}

function normalizeUnlockTime(value) {
  const direct = finiteNumber(value)
  if (direct !== null) return direct
  if (value && typeof value === 'object') {
    const seconds = finiteNumber(value.secs_since_epoch ?? value.secs)
    if (seconds !== null) return seconds
  }
  return null
}

function friendlyEngineError(detail, fallback = 'Steam 引擎调用失败') {
  if (/is not on this account|not owned|does not own/i.test(detail)) {
    return 'Steam 没有返回这款游戏的数据：该 AppID 可能不属于当前账号，或尚未在本机安装/初始化。'
  }
  if (/steam connection failed|could not connect to steam|steam (?:client )?(?:is )?not running|steam.*not.*running|not logged.?in/i.test(detail)) {
    return '无法连接 Steam。请先启动 Steam 客户端并登录，然后点击“重试”。'
  }
  if (/no such file|not found/i.test(detail)) {
    return '我没有找到本项目对应的 Steam 数据；请确认游戏确实在 Steam 库中，或先启动一次该游戏。'
  }
  return detail ? `${fallback}：${detail}` : fallback
}

function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return
  try {
    if (process.platform === 'win32') {
      // The bundled CLI can create orchestrator/app helper children. Kill only
      // the tree rooted at our own child pid; never kill by image name.
      const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        shell: false,
        stdio: 'ignore',
      })
      killer.on('error', () => { try { process.kill(pid) } catch {} })
    } else {
      try { process.kill(pid, 'SIGKILL') } catch {}
    }
  } catch {
    try { process.kill(pid) } catch {}
  }
}

function parseJsonOutput(stdout) {
  const text = stdout.replace(/^\uFEFF/, '').trim()
  if (!text) throw new EngineError('引擎没有返回数据', 'ENGINE_EMPTY_OUTPUT')
  try {
    return JSON.parse(text)
  } catch {
    // Be liberal about accidental leading diagnostic lines while keeping JSON
    // decoding strict; stdout from the CLI is expected to be pure JSON.
    const starts = [text.indexOf('['), text.indexOf('{')].filter(index => index >= 0)
    if (starts.length === 0) throw new EngineError('引擎输出的不是有效 JSON', 'ENGINE_BAD_OUTPUT', { sample: text.slice(0, 240) })
    const start = Math.min(...starts)
    try {
      return JSON.parse(text.slice(start))
    } catch {
      throw new EngineError('引擎输出的 JSON 无法解析', 'ENGINE_BAD_OUTPUT', { sample: text.slice(start, start + 240) })
    }
  }
}

function normalizeApp(raw) {
  return {
    appId: finiteNumber(raw?.app_id),
    name: typeof raw?.app_name === 'string' && raw.app_name.trim() ? raw.app_name : `App ${raw?.app_id ?? '?'}`,
    appType: typeof raw?.app_type === 'string' ? raw.app_type : null,
    developer: typeof raw?.developer === 'string' ? raw.developer : null,
    playtimeMinutes: finiteNumber(raw?.playtime_minutes),
    achievementCount: finiteNumber(raw?.achievement_count),
    unlockedCount: finiteNumber(raw?.unlocked_achievement_count),
    lastPlayed: finiteNumber(raw?.last_played),
  }
}

function normalizeAchievement(raw) {
  const permission = finiteNumber(raw?.permission) ?? 0
  return {
    id: String(raw?.id ?? ''),
    name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name : String(raw?.id ?? '未知成就'),
    description: typeof raw?.description === 'string' ? raw.description : '',
    isAchieved: raw?.is_achieved === true,
    unlockTime: normalizeUnlockTime(raw?.unlock_time),
    globalPercent: finiteNumber(raw?.global_achieved_percent),
    permission,
    protected: permission !== 0,
  }
}

export function assertEngineAppId(appId) {
  if (!Number.isInteger(appId) || appId < 1 || appId > MAX_APP_ID) {
    throw new EngineError('无效的 AppID', 'INVALID_APP_ID')
  }
  return appId
}

/**
 * Validate an explicit achievement-id list for a write command. Besides being
 * non-empty strings (<=256 chars), ids may not contain control characters or
 * start with "-" so they can never look like another CLI option.
 */
export function normalizeEngineAchievementIds(ids) {
  if (!Array.isArray(ids)) throw new EngineError('成就 ID 列表必须是数组', 'INVALID_ACHIEVEMENT_IDS')
  if (ids.length < 1 || ids.length > MAX_WRITE_IDS) {
    throw new EngineError(`每次写入需要 1 到 ${MAX_WRITE_IDS} 个成就 ID`, 'INVALID_ACHIEVEMENT_IDS')
  }
  const seen = new Set()
  const out = []
  for (const id of ids) {
    if (typeof id !== 'string' || id.length < 1 || id.length > 256 || id.trim().length === 0) {
      throw new EngineError('成就 ID 必须是非空字符串且不超过 256 个字符', 'INVALID_ACHIEVEMENT_IDS')
    }
    if (/[\u0000-\u001f\u007f]/.test(id)) throw new EngineError('成就 ID 含有非法控制字符', 'INVALID_ACHIEVEMENT_IDS')
    if (id.startsWith('-')) throw new EngineError('成就 ID 不能以连字符开头', 'INVALID_ACHIEVEMENT_IDS')
    if (!seen.has(id)) { seen.add(id); out.push(id) }
  }
  return out
}

/** Build the argv for an explicit-id unlock/lock (never unlock-all/lock-all). */
export function buildAchievementWriteArgs(verb, appId, ids) {
  assertEngineAppId(appId)
  if (verb !== 'unlock' && verb !== 'lock') throw new EngineError('不支持的写入命令', 'INVALID_ACTION')
  const list = normalizeEngineAchievementIds(ids)
  return ['--stealth', verb, String(appId), ...list]
}

export function buildExportArgs(appId) {
  assertEngineAppId(appId)
  return ['--stealth', 'export', String(appId)]
}

/**
 * Only an absolute path inside the plugin's own backups directory (validated
 * by the store and re-checked here from its generated basename) reaches the
 * CLI. User-supplied arbitrary paths never do.
 */
export function buildImportArgs(backupPath, appId) {
  assertEngineAppId(appId)
  if (typeof backupPath !== 'string' || backupPath.length === 0 || backupPath.length > 1024 || backupPath.includes('\0')) {
    throw new EngineError('备份文件路径不合法', 'INVALID_BACKUP_FILE')
  }
  if (!path.isAbsolute(backupPath) || path.normalize(backupPath) !== backupPath) {
    throw new EngineError('备份文件路径必须是规范化的绝对路径', 'INVALID_BACKUP_FILE')
  }
  const base = path.basename(backupPath)
  const match = IMPORT_FILE_RE.exec(base)
  if (!match || Number(match[2]) !== appId) {
    throw new EngineError('备份文件路径不合法', 'INVALID_BACKUP_FILE')
  }
  // clap accepts the global --stealth before the subcommand and --app-id
  // before the positional FILE (verified with `import --help`).
  return ['--stealth', 'import', '--app-id', String(appId), backupPath]
}

/**
 * Write commands emit a JSON array. `unlock`/`lock` may also print one
 * "Failed to ..." diagnostic line per item to stdout before the array, so look
 * for a line that begins the JSON array and parse to the end.
 */
export function parseJsonArrayOutput(stdout) {
  const text = String(stdout ?? '').replace(/^\uFEFF/, '').trim()
  if (!text) throw new EngineError('引擎没有返回数据', 'ENGINE_EMPTY_OUTPUT')
  const re = /^[ \t]*\[/gm
  let match
  while ((match = re.exec(text)) !== null) {
    const candidate = text.slice(match.index)
    try {
      const value = JSON.parse(candidate)
      if (Array.isArray(value)) return value
    } catch { /* keep looking for the next line that starts a JSON array */ }
  }
  try {
    const value = JSON.parse(text)
    if (Array.isArray(value)) return value
  } catch { /* fall through to the error below */ }
  throw new EngineError('引擎输出的不是有效的 JSON 数组', 'ENGINE_BAD_OUTPUT', { sample: text.slice(0, 240) })
}

export class EngineBridge {
  constructor(options = {}) {
    this.enginePath = options.enginePath ?? DEFAULT_ENGINE
    this.manifestPath = options.manifestPath ?? MANIFEST_PATH
    this.manifest = JSON.parse(readFileSync(this.manifestPath, 'utf8'))
    this.active = new Set()
    this.verified = null
    this.disposed = false
  }

  async #verify() {
    if (this.verified) return this.verified
    this.verified = (async () => {
      if (!existsSync(this.enginePath)) {
        throw new EngineError('插件包缺少内置 Steam 引擎文件', 'ENGINE_MISSING', { expectedVersion: this.manifest.version })
      }
      const bytes = await import('node:fs').then(fs => fs.promises.readFile(this.enginePath))
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (digest.toLowerCase() !== String(this.manifest.sha256).toLowerCase()) {
        throw new EngineError('内置 Steam 引擎校验失败，已停止调用', 'ENGINE_INTEGRITY', {
          expected: this.manifest.sha256,
          actual: digest,
        })
      }
      return true
    })()
    try {
      return await this.verified
    } catch (error) {
      this.verified = null
      throw error
    }
  }

  async #run(args, { timeoutMs = 30_000 } = {}) {
    if (this.disposed) throw new EngineError('插件正在停用，引擎已关闭', 'ENGINE_DISPOSED')
    await this.#verify()
    return await new Promise((resolve, reject) => {
      let settled = false
      let timedOut = false
      const stdoutChunks = []
      let receivedBytes = 0
      let stderr = ''
      const child = spawn(this.enginePath, args, {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      })
      this.active.add(child)
      const finish = (result, error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        clearTimeout(guard)
        this.active.delete(child)
        if (error) reject(error)
        else resolve(result)
      }
      child.stdout.on('data', chunk => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
        receivedBytes += buffer.length
        if (receivedBytes > MAX_OUTPUT_BYTES) {
          killTree(child.pid)
          finish(null, new EngineError('Steam 引擎返回数据过大', 'ENGINE_OUTPUT_LIMIT'))
          return
        }
        stdoutChunks.push(buffer)
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', error => finish(null, new EngineError('无法启动内置 Steam 引擎', 'ENGINE_SPAWN', { cause: String(error?.message ?? error) })))
      child.on('close', (code, signal) => {
        const stdoutBytes = Buffer.concat(stdoutChunks)
        finish({ code, signal, stdout: stdoutBytes.toString('utf8'), stdoutBytes, stderr, timedOut })
      })
      const timer = setTimeout(() => {
        timedOut = true
        killTree(child.pid)
      }, timeoutMs)
      const guard = setTimeout(() => {
        finish(null, new EngineError('Steam 引擎停止响应，已结束本次调用', 'ENGINE_TIMEOUT', { timeoutMs }))
      }, timeoutMs + 6_000)
      timer.unref?.()
      guard.unref?.()
    })
  }

  async #json(args, options = {}) {
    const result = await this.#run(args, options)
    if (result.timedOut) {
      throw new EngineError('Steam 引擎响应超时，已取消本次只读请求', 'ENGINE_TIMEOUT', { timeoutMs: options.timeoutMs ?? 30_000 })
    }
    if (result.code !== 0) {
      const detail = (result.stderr || result.stdout || '').trim().slice(0, 600)
      throw new EngineError(friendlyEngineError(detail), 'ENGINE_EXIT', { exitCode: result.code, detail })
    }
    return parseJsonOutput(result.stdout)
  }

  async status() {
    const base = {
      engine: 'SamRewritten CLI',
      expectedVersion: this.manifest.version,
      platform: process.platform,
      arch: process.arch,
      binaryPresent: existsSync(this.enginePath),
      sha256Matches: false,
    }
    try {
      await this.#verify()
      base.sha256Matches = true
      const result = await this.#run(['--version'], { timeoutMs: 10_000 })
      if (result.code !== 0) {
        const detail = (result.stderr || result.stdout || '').trim().slice(0, 300)
        throw new EngineError(friendlyEngineError(detail, '无法读取引擎版本'), 'ENGINE_VERSION', { detail })
      }
      const version = (result.stdout.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/) ?? [])[0] ?? null
      return {
        ok: true,
        ready: version === this.manifest.version,
        version,
        ...base,
        ...(version === this.manifest.version ? {} : { problem: `引擎版本不匹配（期望 ${this.manifest.version}，实际 ${version ?? '未知'}）` }),
      }
    } catch (error) {
      const e = error instanceof EngineError ? error : new EngineError(String(error?.message ?? error))
      return { ok: false, ready: false, ...base, error: { code: e.code, message: e.message } }
    }
  }

  /**
   * Read-only app listing. We deliberately do NOT pass --with-achievements:
   * on the verification account that per-app scan ran past 180 s for 872 apps,
   * while the plain list completes in about a second. Achievement data is
   * loaded on demand for the one game the user selects.
   */
  async listApps() {
    const raw = await this.#json(['--stealth', 'list-apps'], { timeoutMs: 30_000 })
    if (!Array.isArray(raw)) throw new EngineError('引擎返回的游戏列表格式不正确', 'ENGINE_BAD_OUTPUT')
    const headers = new Map()
    for (const item of raw) {
      const appId = finiteNumber(item?.app_id)
      const artUrl = steamStaticUrl(item?.image_url)
      if (Number.isInteger(appId) && appId > 0 && artUrl) headers.set(appId, artUrl)
    }
    return raw
      .map(normalizeApp)
      .filter(app => Number.isInteger(app.appId) && app.appId > 0)
      .map(app => ({ ...app, headerUrl: headers.get(app.appId) ?? null }))
  }

  /** Read-only achievement listing for one owned app. */
  async listAchievements(appId) {
    if (!Number.isInteger(appId) || appId <= 0 || appId > 4_294_967_295) {
      throw new EngineError('无效的 AppID', 'INVALID_APP_ID')
    }
    const raw = await this.#json(['--stealth', 'list-achievements', String(appId)], { timeoutMs: 45_000 })
    if (!Array.isArray(raw)) throw new EngineError('引擎返回的成就列表格式不正确', 'ENGINE_BAD_OUTPUT')
    const normalized = []
    for (const item of raw) {
      const achievement = normalizeAchievement(item)
      if (achievement.id.length === 0) continue
      const iconNormal = preferredIconUrl(item?.icon_normal)
      const iconLocked = preferredIconUrl(item?.icon_locked)
      normalized.push({
        ...achievement,
        hasIcon: Boolean(iconNormal || iconLocked),
        iconNormalUrl: iconNormal,
        iconLockedUrl: iconLocked,
      })
    }
    return normalized
  }

  /**
   * Run a write command with the longer 120 s timeout and resolve with a
   * structured outcome instead of throwing after the process was started.
   * Spawn/verification errors and disposal still propagate (the engine never
   * ran). A post-start timeout is reported as { timedOut: true } so the manual
   * service can read back and record an honest partial result.
   */
  async #runWrite(args) {
    let result
    try {
      result = await this.#run(args, { timeoutMs: WRITE_TIMEOUT_MS })
    } catch (error) {
      if (error instanceof EngineError && (error.code === 'ENGINE_TIMEOUT' || error.code === 'ENGINE_OUTPUT_LIMIT')) {
        return {
          code: null,
          signal: null,
          timedOut: error.code === 'ENGINE_TIMEOUT',
          stdout: '',
          stderr: '',
          results: null,
          parseError: error.code,
          errorMessage: error.message,
        }
      }
      throw error
    }
    if (result.timedOut) {
      return {
        code: result.code,
        signal: result.signal,
        timedOut: true,
        stdout: result.stdout,
        stderr: result.stderr,
        results: null,
        parseError: 'ENGINE_TIMEOUT',
        errorMessage: 'Steam 引擎响应超时，已结束本次调用',
      }
    }
    let results = null
    let parseError = null
    let errorMessage = null
    try {
      results = parseJsonArrayOutput(result.stdout)
    } catch (error) {
      parseError = error instanceof EngineError ? (error.code ?? 'ENGINE_BAD_OUTPUT') : 'ENGINE_BAD_OUTPUT'
      errorMessage = error instanceof EngineError ? error.message : null
    }
    return {
      code: result.code,
      signal: result.signal,
      timedOut: false,
      stdout: result.stdout,
      stderr: result.stderr,
      results,
      parseError,
      errorMessage,
    }
  }

  /** Explicit-id unlock. Never constructs unlock-all. */
  async unlock(appId, ids) {
    return await this.#runWrite(buildAchievementWriteArgs('unlock', appId, ids))
  }

  /** Explicit-id lock (re-lock). Never constructs lock-all. */
  async lock(appId, ids) {
    return await this.#runWrite(buildAchievementWriteArgs('lock', appId, ids))
  }

  /**
   * Read-only snapshot of one app. Returns both the original stdout bytes
   * (saved verbatim as the backup) and the validated parsed document.
   */
  async exportApp(appId) {
    const result = await this.#run(buildExportArgs(appId), { timeoutMs: WRITE_TIMEOUT_MS })
    if (result.timedOut) {
      throw new EngineError('Steam 引擎导出备份超时，已结束本次调用', 'ENGINE_TIMEOUT', { timeoutMs: WRITE_TIMEOUT_MS })
    }
    if (result.code !== 0) {
      const detail = (result.stderr || result.stdout || '').trim().slice(0, 600)
      throw new EngineError(friendlyEngineError(detail, '导出备份失败'), 'ENGINE_EXIT', { exitCode: result.code, detail })
    }
    const parsed = parseJsonOutput(result.stdout)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.apps)
      || !parsed.apps.some(app => app && Number(app.app_id) === appId)) {
      throw new EngineError('引擎返回的备份格式不正确', 'ENGINE_BAD_OUTPUT')
    }
    const raw = Buffer.isBuffer(result.stdoutBytes) ? result.stdoutBytes : Buffer.from(result.stdout, 'utf8')
    return { raw, parsed }
  }

  /**
   * Restore one previously validated local backup file for one app. The path
   * must be an absolute, normalized, generated backup filename whose embedded
   * appId matches; callers (store/manual service) only pass files they own.
   */
  async importBackup(backupPath, appId) {
    return await this.#runWrite(buildImportArgs(backupPath, appId))
  }

  /** Terminate any in-flight helper process trees owned by this bridge. */
  dispose() {
    this.disposed = true
    for (const child of this.active) killTree(child.pid)
    this.active.clear()
  }
}
