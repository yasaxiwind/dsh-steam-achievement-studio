// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Manual write orchestration for Steam Achievement Studio.
 *
 * Every write is a two-step, user-driven flow:
 *   1. createConfirmation() preflights against the live engine and returns a
 *      one-time random token bound to { action, appId, executableIds } (or the
 *      chosen backup file for restore). Tokens live only in this process's
 *      memory, expire after 120 s and are never written anywhere.
 *   2. apply() consumes the token (deleting it before any work), takes a
 *      pre-write backup via the read-only engine export, runs exactly the
 *      bound explicit-id command, reads achievements back, computes honest
 *      per-item results, and appends a history entry.
 *
 * There is no scheduler, timer, queue, retry loop or agent-facing surface in
 * this module. Operations are serialized with a single in-flight flag so two
 * writes (or an export/write) never share the engine at once.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { EngineError } from './engine-bridge.mjs'
import { StudioError, StudioStore, isSafeBackupFileName, parseExportForApp, parseImportedExport } from './store.mjs'

const MAX_APP_ID = 4_294_967_295
const MAX_ACHIEVEMENT_IDS = 5000
const MAX_BULK_EXECUTABLE = 5000
const WRITE_BATCH_SIZE = 50
const MAX_IMPORT_CONTENT_CHARS = 2_000_000
const MAX_ID_LENGTH = 256
const TOKEN_TTL_MS = 120_000
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
const ACTION_VALUES = new Set(['unlock', 'lock', 'restore', 'unlock-all', 'lock-all'])
const BULK_ACTION_VALUES = new Set(['unlock-all', 'lock-all'])
const FATAL_ENGINE_CODES = new Set(['ENGINE_SPAWN', 'ENGINE_MISSING', 'ENGINE_INTEGRITY', 'ENGINE_DISPOSED'])
const ZERO_SUMMARY = Object.freeze({ succeeded: 0, failed: 0, skipped: 0 })
const NOTHING_TO_DO_MESSAGE = '没有可执行的成就（可能已解锁、已锁定或受保护）'
const BUSY_MESSAGE = '另一项操作正在执行，请稍候'
const IMPORT_MESSAGE = '已导入到本地备份列表，尚未写入或还原到 Steam；如需生效请在备份列表中另行确认还原'

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

function truncate(text, max = 240) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function assertBodyObject(body) {
  if (!isPlainObject(body)) throw new StudioError('请求体必须是 JSON 对象', 'INVALID_REQUEST', 400)
}

function assertExactKeys(body, allowed) {
  const extra = Object.keys(body).filter(key => !allowed.includes(key))
  if (extra.length > 0) throw new StudioError(`请求包含不支持的字段：${extra.join('、')}`, 'INVALID_REQUEST', 400)
}

function validateAppId(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_APP_ID) {
    throw new StudioError(`AppID 必须是 1 到 ${MAX_APP_ID} 之间的整数`, 'INVALID_APP_ID', 400)
  }
  return value
}

/** Validate + de-duplicate (first occurrence wins) a requested id list. */
function validateAchievementIds(value) {
  if (!Array.isArray(value)) throw new StudioError('achievementIds 必须是字符串数组', 'INVALID_ACHIEVEMENT_IDS', 400)
  if (value.length === 0) throw new StudioError('achievementIds 不能为空', 'INVALID_ACHIEVEMENT_IDS', 400)
  if (value.length > MAX_ACHIEVEMENT_IDS) {
    throw new StudioError(`一次最多选择 ${MAX_ACHIEVEMENT_IDS} 个成就`, 'INVALID_ACHIEVEMENT_IDS', 400)
  }
  const seen = new Set()
  const out = []
  for (const raw of value) {
    if (typeof raw !== 'string') throw new StudioError('成就 ID 必须是字符串', 'INVALID_ACHIEVEMENT_IDS', 400)
    if (raw.length === 0 || raw.length > MAX_ID_LENGTH) {
      throw new StudioError(`成就 ID 长度必须在 1 到 ${MAX_ID_LENGTH} 个字符之间`, 'INVALID_ACHIEVEMENT_IDS', 400)
    }
    if (raw.trim().length === 0) throw new StudioError('成就 ID 不能为空白', 'INVALID_ACHIEVEMENT_IDS', 400)
    if (/[\u0000-\u001f\u007f]/.test(raw)) throw new StudioError('成就 ID 含有非法控制字符', 'INVALID_ACHIEVEMENT_IDS', 400)
    if (raw.startsWith('-')) throw new StudioError('成就 ID 不能以连字符开头', 'INVALID_ACHIEVEMENT_IDS', 400)
    if (!seen.has(raw)) { seen.add(raw); out.push(raw) }
  }
  return out
}

function sanitizeAppName(value, appId) {
  if (typeof value === 'string') {
    const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200)
    if (cleaned) return cleaned
  }
  return `App ${appId}`
}

function isProtectedAchievement(item) {
  return item.protected === true || Number(item.permission ?? 0) !== 0
}

/** Human-readable required confirmation phrase for dangerous bulk actions. */
function bulkConfirmationPhrase(action, appId) {
  return `${action === 'unlock-all' ? 'UNLOCK' : 'LOCK'} ${appId}`
}

function indexAchievements(list) {
  const map = new Map()
  if (!Array.isArray(list)) return map
  for (const item of list) {
    if (item && typeof item.id === 'string' && item.id.length > 0 && !map.has(item.id)) map.set(item.id, item)
  }
  return map
}

function countSummary(results) {
  const summary = { succeeded: 0, failed: 0, skipped: 0 }
  for (const result of results) {
    if (result.outcome === 'success') summary.succeeded += 1
    else if (result.outcome === 'failed') summary.failed += 1
    else if (result.outcome === 'skipped') summary.skipped += 1
  }
  return summary
}

function normalizeImportSummary(entry) {
  const strings = (value, maxItems = 100) => Array.isArray(value)
    ? value.filter(item => typeof item === 'string').slice(0, maxItems).map(item => item.slice(0, 300))
    : []
  return {
    achievements_applied: Number.isInteger(entry.achievements_applied) ? entry.achievements_applied : 0,
    stats_applied: Number.isInteger(entry.stats_applied) ? entry.stats_applied : 0,
    skipped_protected: strings(entry.skipped_protected),
    skipped_unwriteable: strings(entry.skipped_unwriteable),
    errors: strings(entry.errors),
    reset_would_help: entry.reset_would_help === true,
    error: typeof entry.error === 'string' ? entry.error.slice(0, 500) : null,
  }
}

export class ManualSteamService {
  constructor({
    bridge,
    store,
    now = () => Date.now(),
    tokenTtlMs = TOKEN_TTL_MS,
    randomBytesFn = randomBytes,
    randomIdFn = randomUUID,
  } = {}) {
    if (!bridge || typeof bridge.listAchievements !== 'function') throw new TypeError('bridge is required')
    this.bridge = bridge
    this.store = store ?? new StudioStore()
    this.now = now
    this.tokenTtlMs = tokenTtlMs
    this.randomBytesFn = randomBytesFn
    this.randomIdFn = randomIdFn
    this.pending = new Map()
    this.busy = false
  }

  get pendingConfirmationCount() { return this.pending.size }
  get isBusy() { return this.busy }

  #now() {
    const value = Number(this.now())
    if (!Number.isFinite(value)) throw new StudioError('内部时钟不可用', 'INTERNAL_ERROR', 500)
    return value
  }

  #iso(ms) { return new Date(ms).toISOString() }

  async #withBusy(fn) {
    if (this.busy) throw new StudioError(BUSY_MESSAGE, 'BUSY', 409)
    this.busy = true
    try {
      return await fn()
    } finally {
      this.busy = false
    }
  }

  #pruneExpired(nowMs) {
    for (const [token, pending] of this.pending) {
      if (nowMs >= pending.expiresAt) this.pending.delete(token)
    }
  }

  #issueToken(payload) {
    const nowMs = this.#now()
    this.#pruneExpired(nowMs)
    let token
    let guard = 0
    do {
      const bytes = this.randomBytesFn(32)
      token = Buffer.from(bytes).toString('base64url')
      guard += 1
    } while ((!TOKEN_RE.test(token) || this.pending.has(token)) && guard < 16)
    if (!TOKEN_RE.test(token) || this.pending.has(token)) {
      throw new StudioError('无法生成确认令牌', 'INTERNAL_ERROR', 500)
    }
    const expiresAt = nowMs + this.tokenTtlMs
    const pending = { ...payload, token, createdAt: nowMs, expiresAt }
    this.pending.set(token, pending)
    return pending
  }

  #engineVersion() {
    const version = this.bridge?.manifest?.version
    return typeof version === 'string' ? version : null
  }

  async #lookupAppName(appId) {
    try {
      const apps = await this.bridge.listApps()
      if (Array.isArray(apps)) {
        const found = apps.find(app => app && Number(app.appId) === appId)
        if (found && typeof found.name === 'string' && found.name.trim()) {
          return sanitizeAppName(found.name, appId)
        }
      }
    } catch { /* name lookup is best-effort; the write flow uses its own engine calls */ }
    return null
  }

  async #readAchievements(appId) {
    try {
      const list = await this.bridge.listAchievements(appId)
      if (!Array.isArray(list)) return { list: null, error: new Error('引擎返回的成就列表格式不正确') }
      return { list, error: null }
    } catch (error) {
      return { list: null, error }
    }
  }

  // ------------------------------------------------------------------ confirm

  async createConfirmation(body) {
    assertBodyObject(body)
    if (typeof body.action !== 'string' || !ACTION_VALUES.has(body.action)) {
      throw new StudioError('不支持的操作类型（仅支持 unlock、lock、unlock-all、lock-all、restore）', 'INVALID_ACTION', 400)
    }
    const action = body.action
    if (action === 'restore') {
      assertExactKeys(body, ['action', 'appId', 'backupFile'])
      const appId = validateAppId(body.appId)
      const backupFile = body.backupFile
      if (typeof backupFile !== 'string' || backupFile.length === 0 || backupFile.length > 200 || !isSafeBackupFileName(backupFile)) {
        throw new StudioError('备份文件名不合法（只能是本插件备份目录内的文件名）', 'INVALID_BACKUP_FILE', 400)
      }
      return await this.#withBusy(async () => {
        const record = await this.store.readBackup(appId, backupFile)
        const pending = this.#issueToken({
          action: 'restore',
          appId,
          appName: record.backup.appName,
          executableIds: [],
          names: {},
          before: {},
          backupFile,
        })
        return {
          confirmToken: pending.token,
          expiresAt: this.#iso(pending.expiresAt),
          preview: {
            action: 'restore',
            appId,
            appName: record.backup.appName,
            items: [],
            skipped: [],
            backup: record.backup,
          },
        }
      })
    }

    if (BULK_ACTION_VALUES.has(action)) {
      assertExactKeys(body, ['action', 'appId', 'typedConfirmation'])
      const appId = validateAppId(body.appId)
      const requiredPhrase = bulkConfirmationPhrase(action, appId)
      if (typeof body.typedConfirmation !== 'string' || body.typedConfirmation !== requiredPhrase) {
        const shape = action === 'unlock-all' ? 'UNLOCK <AppID>' : 'LOCK <AppID>'
        throw new StudioError(
          `危险操作确认短语不正确：请输入“${requiredPhrase}”（格式：${shape}，全部大写，AppID 与单词之间只有一个空格）`,
          'INVALID_CONFIRMATION',
          400,
        )
      }
      return await this.#withBusy(async () => {
        const achievements = await this.bridge.listAchievements(appId)
        if (!Array.isArray(achievements)) throw new StudioError('引擎返回的成就列表格式不正确', 'ENGINE_BAD_OUTPUT', 502)
        const items = []
        const skipped = []
        const seen = new Set()
        for (const current of achievements) {
          if (!current || typeof current.id !== 'string' || current.id.length === 0 || seen.has(current.id)) continue
          seen.add(current.id)
          const id = current.id
          const name = typeof current.name === 'string' && current.name.trim() ? current.name : id
          if (isProtectedAchievement(current)) { skipped.push({ id, name, reason: 'protected' }); continue }
          const achieved = current.isAchieved === true
          if (action === 'unlock-all') {
            if (achieved) skipped.push({ id, name, reason: 'already-unlocked' })
            else items.push({ id, name, current: false })
          } else if (achieved) {
            items.push({ id, name, current: true })
          } else {
            skipped.push({ id, name, reason: 'already-locked' })
          }
        }
        if (items.length > MAX_BULK_EXECUTABLE) {
          throw new StudioError(
            `一次最多批量处理 ${MAX_BULK_EXECUTABLE} 个可执行成就，当前游戏有 ${items.length} 个，已拒绝`,
            'TOO_MANY',
            409,
          )
        }
        if (items.length === 0) throw new StudioError(NOTHING_TO_DO_MESSAGE, 'NOTHING_TO_DO', 409)
        const appName = (await this.#lookupAppName(appId)) ?? `App ${appId}`
        const pending = this.#issueToken({
          action,
          appId,
          appName,
          executableIds: items.map(item => item.id),
          names: Object.fromEntries(items.map(item => [item.id, item.name])),
          before: Object.fromEntries(items.map(item => [item.id, item.current])),
        })
        return {
          confirmToken: pending.token,
          expiresAt: this.#iso(pending.expiresAt),
          preview: { action, appId, appName, items, skipped },
        }
      })
    }

    assertExactKeys(body, ['action', 'appId', 'achievementIds'])
    const appId = validateAppId(body.appId)
    const requestedIds = validateAchievementIds(body.achievementIds)
    return await this.#withBusy(async () => {
      const achievements = await this.bridge.listAchievements(appId)
      if (!Array.isArray(achievements)) throw new StudioError('引擎返回的成就列表格式不正确', 'ENGINE_BAD_OUTPUT', 502)
      const byId = indexAchievements(achievements)
      const items = []
      const skipped = []
      for (const id of requestedIds) {
        const current = byId.get(id)
        if (!current) { skipped.push({ id, name: id, reason: 'not-found' }); continue }
        const name = typeof current.name === 'string' && current.name.trim() ? current.name : id
        if (isProtectedAchievement(current)) { skipped.push({ id, name, reason: 'protected' }); continue }
        const achieved = current.isAchieved === true
        if (action === 'unlock' && achieved) { skipped.push({ id, name, reason: 'already-unlocked' }); continue }
        if (action === 'lock' && !achieved) { skipped.push({ id, name, reason: 'already-locked' }); continue }
        items.push({ id, name, current: achieved })
      }
      if (items.length === 0) throw new StudioError(NOTHING_TO_DO_MESSAGE, 'NOTHING_TO_DO', 409)
      const appName = (await this.#lookupAppName(appId)) ?? `App ${appId}`
      const pending = this.#issueToken({
        action,
        appId,
        appName,
        executableIds: items.map(item => item.id),
        names: Object.fromEntries(items.map(item => [item.id, item.name])),
        before: Object.fromEntries(items.map(item => [item.id, item.current])),
      })
      return {
        confirmToken: pending.token,
        expiresAt: this.#iso(pending.expiresAt),
        preview: { action, appId, appName, items, skipped },
      }
    })
  }

  // -------------------------------------------------------------------- apply

  async apply(body) {
    assertBodyObject(body)
    assertExactKeys(body, ['confirmToken'])
    return await this.#withBusy(async () => {
      const confirmToken = body.confirmToken
      if (typeof confirmToken !== 'string' || confirmToken.length === 0 || confirmToken.length > 512 || !TOKEN_RE.test(confirmToken)) {
        throw new StudioError('确认令牌无效或已使用，请重新确认', 'INVALID_TOKEN', 409)
      }
      const nowMs = this.#now()
      const pending = this.pending.get(confirmToken)
      if (!pending) throw new StudioError('确认令牌无效或已使用，请重新确认', 'INVALID_TOKEN', 409)
      if (nowMs >= pending.expiresAt) {
        this.pending.delete(confirmToken)
        throw new StudioError('确认令牌已过期，请重新确认', 'TOKEN_EXPIRED', 410)
      }
      // One-time: the token is gone before any backup or engine work starts.
      this.pending.delete(confirmToken)
      if (pending.action === 'restore') return await this.#executeRestore(pending)
      return await this.#executeAchievements(pending)
    })
  }

  /**
   * Export the current state and persist it as a backup. Throws on any
   * failure; callers decide how to frame it (BACKUP_FAILED for user flows).
   */
  async #createBackup({ appId, appNameHint, auto, reason, resolveName = false }) {
    const exported = await this.bridge.exportApp(appId)
    if (!exported || typeof exported !== 'object') throw new EngineError('备份导出没有返回数据', 'ENGINE_BAD_OUTPUT')
    let raw
    if (Buffer.isBuffer(exported.raw)) raw = exported.raw
    else if (exported.raw instanceof Uint8Array) raw = Buffer.from(exported.raw)
    else throw new EngineError('备份导出返回的数据格式不正确', 'ENGINE_BAD_OUTPUT')
    const { parsed, app } = parseExportForApp(raw, appId)
    const exportedName = typeof app.app_name === 'string' && app.app_name.trim() ? app.app_name : null
    const hint = typeof appNameHint === 'string' && appNameHint.trim() ? appNameHint : null
    const lookedUp = !exportedName && !hint && resolveName ? await this.#lookupAppName(appId) : null
    const appName = sanitizeAppName(exportedName ?? hint ?? lookedUp, appId)
    const nowMs = this.#now()
    const backup = await this.store.saveBackup({
      appId,
      appName,
      raw,
      auto,
      reason,
      createdAt: new Date(nowMs),
    })
    return { backup, raw, parsed, app }
  }

  async #appendHistory(historyEntry) {
    try {
      await this.store.appendHistory(historyEntry)
    } catch (error) {
      throw new StudioError(
        `历史记录写入失败（操作本身可能已经执行，请刷新核对备份与成就状态）：${truncate(errorText(error), 200)}`,
        'HISTORY_FAILED',
        500,
      )
    }
  }

  async #executeAchievements(pending) {
    const { action, appId, appName, executableIds, names } = pending
    const unlockLike = action === 'unlock' || action === 'unlock-all'
    const target = unlockLike
    const backupReason = unlockLike ? 'pre-unlock' : 'pre-lock'
    const ids = [...executableIds]

    let pre
    try {
      pre = await this.#createBackup({ appId, appNameHint: appName, auto: true, reason: backupReason })
    } catch (error) {
      throw new StudioError(
        `写前备份失败，已中止，未调用写入命令：${truncate(errorText(error), 300)}`,
        'BACKUP_FAILED',
        500,
        { causeCode: error instanceof EngineError ? error.code : null },
      )
    }

    // Pre-write state comes from the just-saved export snapshot (authoritative
    // for this moment); the confirm-time preview state is only a fallback.
    const beforeMap = new Map()
    const snapshot = new Map()
    for (const achievement of pre.app.achievements) {
      if (achievement && typeof achievement.id === 'string' && !beforeMap.has(achievement.id)) {
        const achieved = achievement.is_achieved === true
        beforeMap.set(achievement.id, achieved)
        snapshot.set(achievement.id, {
          achieved,
          permission: achievement.permission === undefined ? 0 : Number(achievement.permission),
        })
      }
    }

    // Pre-write snapshot re-filter: the live state may have moved on since the
    // confirmation was issued (concurrent play, protection change, ...). Never
    // send an id that is no longer eligible at this moment to the engine.
    const filteredBeforeWrite = new Map()
    const eligible = []
    for (const id of ids) {
      const snap = snapshot.get(id)
      const fallbackBefore = pending.before?.[id] === true
      if (!snap) {
        filteredBeforeWrite.set(id, { reason: 'not-found', before: fallbackBefore })
      } else if (snap.permission !== 0) {
        filteredBeforeWrite.set(id, { reason: 'protected', before: snap.achieved })
      } else if (target && snap.achieved) {
        filteredBeforeWrite.set(id, { reason: 'already-unlocked', before: snap.achieved })
      } else if (!target && !snap.achieved) {
        filteredBeforeWrite.set(id, { reason: 'already-locked', before: snap.achieved })
      } else {
        eligible.push(id)
      }
    }

    // Execute the eligible ids in explicit-id batches of at most
    // WRITE_BATCH_SIZE (well under the engine's 200-id per-call limit). Stop
    // launching further batches after the first failing batch. A fatal spawn
    // error in the very first batch aborts before anything was written (P1
    // behavior); one after an earlier batch already ran is recorded honestly.
    const attempted = new Map()
    let stopCause = null
    for (let offset = 0; offset < eligible.length; offset += WRITE_BATCH_SIZE) {
      const batch = eligible.slice(offset, offset + WRITE_BATCH_SIZE)
      const batchIndex = offset / WRITE_BATCH_SIZE
      let outcome = null
      let invocationError = null
      let fatalLater = false
      try {
        outcome = unlockLike
          ? await this.bridge.unlock(appId, batch)
          : await this.bridge.lock(appId, batch)
      } catch (error) {
        if (error instanceof EngineError && FATAL_ENGINE_CODES.has(error.code)) {
          if (batchIndex === 0) {
            throw new StudioError(
              `无法启动 Steam 引擎执行写入，已中止：${truncate(error.message, 200)}`,
              error.code,
              error.code === 'ENGINE_DISPOSED' ? 503 : 502,
            )
          }
          fatalLater = true
          stopCause = `后续批次无法启动 Steam 引擎，已停止执行：${truncate(error.message, 200)}`
        } else {
          invocationError = error
        }
      }
      const normalizedOutcome = outcome && typeof outcome === 'object' ? outcome : null
      const reportedRows = normalizedOutcome && Array.isArray(normalizedOutcome.results) ? normalizedOutcome.results : null
      const reportedById = new Map()
      if (reportedRows) {
        for (const row of reportedRows) {
          if (row && typeof row.id === 'string' && !reportedById.has(row.id)) reportedById.set(row.id, row.success === true)
        }
      }
      const engineConfirmed = Boolean(normalizedOutcome) && !invocationError
        && normalizedOutcome.timedOut !== true
        && normalizedOutcome.code === 0
        && reportedRows !== null
      for (const id of batch) attempted.set(id, { reportedById, engineConfirmed })

      if (!engineConfirmed) {
        let cause = null
        if (fatalLater) {
          cause = stopCause
        } else if (invocationError) {
          cause = `写入引擎调用失败：${truncate(errorText(invocationError), 200)}`
        } else if (!normalizedOutcome) {
          cause = '写入引擎未返回结果'
        } else if (normalizedOutcome.timedOut === true) {
          cause = '写入引擎响应超时，已结束本次调用'
        } else if (normalizedOutcome.code !== 0) {
          const detail = truncate(normalizedOutcome.stderr || normalizedOutcome.errorMessage || '', 240)
          cause = `写入引擎返回失败（退出码 ${normalizedOutcome.code}）${detail ? `：${detail}` : ''}`
        } else if (!reportedRows) {
          const detail = normalizedOutcome.errorMessage || normalizedOutcome.parseError || '输出无法解析'
          cause = `写入引擎未返回可解析的逐项结果（${truncate(detail, 120)}）`
        }
        if (cause) {
          stopCause = cause
          break
        }
      }
    }

    // Read back regardless of how the write ended, so the record is honest.
    const readback = await this.#readAchievements(appId)
    const afterList = readback.list
    const readbackError = readback.error
    const afterMap = indexAchievements(afterList)
    const afterKnown = afterList !== null

    const results = ids.map(id => {
      const afterEntry = afterMap.get(id)
      const after = afterKnown ? (afterEntry ? afterEntry.isAchieved === true : null) : null
      const readbackName = afterEntry && typeof afterEntry.name === 'string' && afterEntry.name.trim() ? afterEntry.name : null
      const name = readbackName ?? names?.[id] ?? id
      const filtered = filteredBeforeWrite.get(id)
      if (filtered) {
        return { id, name, outcome: 'skipped', reason: filtered.reason, before: filtered.before, after }
      }
      const before = snapshot.has(id) ? snapshot.get(id).achieved : (pending.before?.[id] === true)
      const attempt = attempted.get(id)
      if (!attempt) {
        return { id, name, outcome: 'skipped', reason: 'not-executed', before, after }
      }
      const reached = after !== null && after === target
      const reported = attempt.engineConfirmed && attempt.reportedById.get(id) === true
      let resultOutcome
      let reason
      if (reported && reached) {
        resultOutcome = 'success'
        reason = null
      } else {
        resultOutcome = 'failed'
        if (!reported) reason = 'engine-failed'
        else if (!afterKnown) reason = 'readback-failed'
        else reason = 'readback-mismatch'
      }
      return { id, name, outcome: resultOutcome, reason, before, after }
    })

    const unexpectedChanges = []
    if (afterKnown) {
      const executableSet = new Set(ids)
      const allIds = new Set([...beforeMap.keys(), ...afterMap.keys()])
      for (const id of allIds) {
        if (executableSet.has(id)) continue
        const from = beforeMap.has(id) ? beforeMap.get(id) : null
        const to = afterMap.has(id) ? afterMap.get(id).isAchieved === true : null
        if (from !== to) unexpectedChanges.push({ id, from, to })
      }
      unexpectedChanges.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    }

    const summary = countSummary(results)
    const attemptedIds = [...attempted.keys()]
    const itemsReached = afterKnown && attemptedIds.every(id => {
      const entry = afterMap.get(id)
      if (!entry) return false
      return target ? entry.isAchieved === true : entry.isAchieved !== true
    })
    const readbackMatchedFinal = Boolean(itemsReached) && unexpectedChanges.length === 0
    const success = readbackMatchedFinal && summary.failed === 0 && summary.skipped === 0 && summary.succeeded === results.length

    let message = null
    if (!success) {
      const parts = []
      const attemptedResults = results.filter(result => attempted.has(result.id))
      const preWriteSkipped = results.filter(result => filteredBeforeWrite.has(result.id))
      const notExecuted = results.filter(result => result.outcome === 'skipped' && result.reason === 'not-executed')
      if (stopCause) parts.push(stopCause)
      if (preWriteSkipped.length > 0) {
        const counts = {}
        for (const item of preWriteSkipped) counts[item.reason] = (counts[item.reason] ?? 0) + 1
        const bits = []
        if (counts['already-unlocked']) bits.push(`${counts['already-unlocked']} 项已解锁`)
        if (counts['already-locked']) bits.push(`${counts['already-locked']} 项已锁定`)
        if (counts.protected) bits.push(`${counts.protected} 项受保护`)
        if (counts['not-found']) bits.push(`${counts['not-found']} 项不存在`)
        const detail = bits.length > 0 ? `（${bits.join('、')}）` : ''
        if (attemptedResults.length === 0) {
          parts.push(`写入前回读发现实时状态已变化，没有可写入的成就：${preWriteSkipped.length} 项已过滤${detail}，未执行任何写入命令`)
        } else {
          parts.push(`写入前回读发现实时状态已变化，${preWriteSkipped.length} 项已过滤未写入${detail}`)
        }
      }
      if (notExecuted.length > 0) parts.push(`因批次中止，另有 ${notExecuted.length} 项未执行`)
      if (!stopCause) {
        const notConfirmed = attemptedResults.filter(result => result.reason === 'engine-failed').length
        if (notConfirmed > 0) parts.push(`写入引擎未确认 ${notConfirmed} 项写入成功`)
      }
      if (readbackError) parts.push(`写后回读失败：${truncate(errorText(readbackError), 180)}`)
      else if (afterKnown) {
        const notAtTarget = attemptedResults.filter(result => result.after !== null && result.after !== target).length
        if (notAtTarget > 0) parts.push(`写后回读显示 ${notAtTarget} 项未达到目标状态`)
        if (unexpectedChanges.length > 0) parts.push(`回读发现 ${unexpectedChanges.length} 项其他成就状态发生变化`)
      }
      message = truncate(parts.join('；') || '操作未成功', 600)
    }

    const historyEntry = {
      id: this.randomIdFn(),
      createdAt: this.#iso(this.#now()),
      appId,
      appName,
      action,
      requestedIds: [...ids],
      results: results.map(result => ({
        id: result.id,
        name: result.name,
        outcome: result.outcome,
        reason: result.reason,
        before: result.before,
        after: result.after,
      })),
      summary,
      backupFile: pre.backup.file,
      restoredFrom: null,
      readbackMatched: readbackMatchedFinal,
      engineVersion: this.#engineVersion(),
      message,
      success,
      unexpectedChanges,
      importSummary: null,
    }
    await this.#appendHistory(historyEntry)

    return {
      success,
      action,
      appId,
      appName,
      backup: pre.backup,
      restoredFrom: null,
      results: historyEntry.results,
      summary,
      readbackMatched: readbackMatchedFinal,
      unexpectedChanges,
      message,
      achievements: afterList ?? [],
      historyEntry,
      importSummary: null,
    }
  }

  async #executeRestore(pending) {
    const { appId, appName, backupFile } = pending

    // Re-validate the selected backup before touching the engine again. A
    // missing/replaced file aborts before the pre-restore snapshot is taken.
    const selected = await this.store.readBackup(appId, backupFile)

    let pre
    try {
      pre = await this.#createBackup({ appId, appNameHint: appName, auto: true, reason: 'pre-restore' })
    } catch (error) {
      throw new StudioError(
        `还原前安全备份失败，已中止，未执行还原：${truncate(errorText(error), 300)}`,
        'BACKUP_FAILED',
        500,
        { causeCode: error instanceof EngineError ? error.code : null },
      )
    }

    let outcome = null
    let invocationError = null
    try {
      outcome = await this.bridge.importBackup(selected.backup.path, appId)
    } catch (error) {
      if (error instanceof EngineError && FATAL_ENGINE_CODES.has(error.code)) {
        throw new StudioError(
          `无法启动 Steam 引擎执行还原，已中止：${truncate(error.message, 200)}`,
          error.code,
          error.code === 'ENGINE_DISPOSED' ? 503 : 502,
        )
      }
      invocationError = error
    }
    const normalizedOutcome = outcome && typeof outcome === 'object' ? outcome : null
    const rows = normalizedOutcome && Array.isArray(normalizedOutcome.results) ? normalizedOutcome.results : null
    const entry = rows ? rows.find(row => row && typeof row === 'object' && Number(row.app_id) === appId) ?? null : null
    const importSummary = entry ? normalizeImportSummary(entry) : null

    let importFailure = null
    if (invocationError) {
      importFailure = `引擎调用失败：${truncate(errorText(invocationError), 200)}`
    } else if (!normalizedOutcome) {
      importFailure = '还原引擎未返回结果'
    } else if (normalizedOutcome.timedOut === true) {
      importFailure = '还原引擎响应超时，已结束本次调用'
    } else if (normalizedOutcome.code !== 0) {
      const bits = []
      if (importSummary) {
        if (importSummary.errors.length > 0) bits.push(importSummary.errors.slice(0, 3).join('；'))
        if (importSummary.error) bits.push(importSummary.error)
      }
      const stderrDetail = truncate(normalizedOutcome.stderr || normalizedOutcome.errorMessage || '', 220)
      if (stderrDetail) bits.push(stderrDetail)
      importFailure = `import 返回失败（退出码 ${normalizedOutcome.code}）${bits.length > 0 ? `：${truncate(bits.join('；'), 300)}` : ''}`
    } else if (!rows) {
      importFailure = `import 输出无法解析（${truncate(normalizedOutcome.errorMessage || normalizedOutcome.parseError || '未知错误', 160)}）`
    } else if (!entry) {
      importFailure = 'import 结果中没有该游戏的摘要'
    } else if (importSummary.error || importSummary.errors.length > 0) {
      importFailure = `import 报告错误：${truncate([importSummary.error, ...importSummary.errors].filter(Boolean).slice(0, 3).join('；'), 300)}`
    }

    const readback = await this.#readAchievements(appId)
    const afterList = readback.list
    const readbackError = readback.error
    const afterMap = indexAchievements(afterList)
    let mismatchedTargets = []
    if (afterList !== null) {
      for (const target of selected.app.achievements) {
        if (!target || typeof target.id !== 'string') continue
        if (Number(target.permission ?? 0) !== 0) continue
        const afterEntry = afterMap.get(target.id)
        if (!afterEntry || (afterEntry.isAchieved === true) !== (target.is_achieved === true)) mismatchedTargets.push(target.id)
      }
    }
    const readbackMatched = Boolean(importFailure === null && afterList !== null && mismatchedTargets.length === 0)
    const success = readbackMatched

    let message
    if (success) {
      const bits = [`已从备份还原：应用 ${importSummary.achievements_applied} 项成就、${importSummary.stats_applied} 项统计`]
      if (importSummary.skipped_protected.length > 0) bits.push(`${importSummary.skipped_protected.length} 项受保护内容已跳过`)
      if (importSummary.skipped_unwriteable.length > 0) bits.push(`${importSummary.skipped_unwriteable.length} 项不可写统计已跳过`)
      message = truncate(bits.join('；'), 500)
    } else {
      const parts = []
      if (importFailure) parts.push(importFailure)
      if (readbackError) parts.push(`写后回读失败：${truncate(errorText(readbackError), 180)}`)
      else if (mismatchedTargets.length > 0) parts.push(`回读显示 ${mismatchedTargets.length} 项可写成就与备份不一致`)
      message = truncate(`还原失败：${parts.join('；') || '未达到备份状态'}`, 600)
    }

    const historyEntry = {
      id: this.randomIdFn(),
      createdAt: this.#iso(this.#now()),
      appId,
      appName,
      action: 'restore',
      requestedIds: [],
      results: [],
      summary: { ...ZERO_SUMMARY },
      backupFile: pre.backup.file,
      restoredFrom: backupFile,
      readbackMatched,
      engineVersion: this.#engineVersion(),
      message,
      success,
      unexpectedChanges: [],
      importSummary,
    }
    await this.#appendHistory(historyEntry)

    return {
      success,
      action: 'restore',
      appId,
      appName,
      backup: pre.backup,
      restoredFrom: backupFile,
      results: [],
      summary: { ...ZERO_SUMMARY },
      readbackMatched,
      unexpectedChanges: [],
      message,
      achievements: afterList ?? [],
      historyEntry,
      importSummary,
    }
  }

  // ------------------------------------------------------------ manual backup

  async createManualBackup(body) {
    assertBodyObject(body)
    assertExactKeys(body, ['appId'])
    const appId = validateAppId(body.appId)
    return await this.#withBusy(async () => {
      let created
      try {
        created = await this.#createBackup({
          appId,
          appNameHint: null,
          auto: false,
          reason: 'manual',
          resolveName: true,
        })
      } catch (error) {
        throw new StudioError(
          `备份失败：${truncate(errorText(error), 300)}`,
          'BACKUP_FAILED',
          500,
          { causeCode: error instanceof EngineError ? error.code : null },
        )
      }
      const historyEntry = {
        id: this.randomIdFn(),
        createdAt: this.#iso(this.#now()),
        appId,
        appName: created.backup.appName,
        action: 'backup',
        requestedIds: [],
        results: [],
        summary: { ...ZERO_SUMMARY },
        backupFile: created.backup.file,
        restoredFrom: null,
        readbackMatched: null,
        engineVersion: this.#engineVersion(),
        message: null,
        success: true,
        unexpectedChanges: [],
        importSummary: null,
      }
      await this.#appendHistory(historyEntry)
      return { backup: created.backup, historyEntry }
    })
  }

  async listBackups(appId) {
    const id = validateAppId(appId)
    return await this.store.listBackups(id)
  }

  // ------------------------------------------------- local backup content/import

  /**
   * Return the raw stored JSON text of one generated backup of one app. This is
   * a pure local read: no engine command, no token, no write.
   */
  async getBackupContent({ appId, file } = {}) {
    const id = validateAppId(appId)
    const record = await this.store.readBackup(id, file)
    const content = record.raw.toString('utf8')
    return { appId: id, file: record.backup.file, bytes: record.raw.length, content }
  }

  /**
   * Import a validated single-app export document as a NEW local backup
   * (reason 'imported'). This never talks to Steam and never restores anything:
   * the user can select the resulting backup later through the normal restore
   * confirmation/apply flow.
   */
  async importBackup(body) {
    assertBodyObject(body)
    assertExactKeys(body, ['appId', 'content'])
    const appId = validateAppId(body.appId)
    if (!Object.prototype.hasOwnProperty.call(body, 'content') || typeof body.content !== 'string') {
      throw new StudioError('content 必须是备份文件的 JSON 文本', 'INVALID_REQUEST', 400)
    }
    const content = body.content
    return await this.#withBusy(async () => {
      if (content.length === 0 || content.trim().length === 0) {
        throw new StudioError('备份内容不能为空', 'INVALID_BACKUP_FILE', 400)
      }
      if (content.length > MAX_IMPORT_CONTENT_CHARS) {
        throw new StudioError(`备份内容过长（最多 ${MAX_IMPORT_CONTENT_CHARS} 个字符）`, 'INVALID_REQUEST', 413)
      }
      const bytes = Buffer.from(content, 'utf8')
      if (bytes.toString('utf8') !== content) {
        throw new StudioError('备份内容不是有效的 UTF-8 文本', 'INVALID_BACKUP_FILE', 400)
      }
      const imported = parseImportedExport(bytes, appId)
      let appNameHint = typeof imported.app.app_name === 'string' && imported.app.app_name.trim()
        ? imported.app.app_name
        : null
      if (!appNameHint) appNameHint = await this.#lookupAppName(appId)
      let saved
      try {
        saved = await this.store.saveBackup({
          appId,
          appName: appNameHint,
          raw: bytes,
          auto: false,
          reason: 'imported',
          createdAt: new Date(this.#now()),
        })
      } catch (error) {
        if (error instanceof StudioError) throw error
        throw new StudioError(`无法保存导入的本地备份：${truncate(errorText(error), 300)}`, 'STORE_FAILED', 500)
      }
      const historyEntry = {
        id: this.randomIdFn(),
        createdAt: this.#iso(this.#now()),
        appId,
        appName: saved.appName,
        action: 'import-backup',
        requestedIds: [],
        results: [],
        summary: { ...ZERO_SUMMARY },
        backupFile: saved.file,
        restoredFrom: null,
        readbackMatched: null,
        engineVersion: this.#engineVersion(),
        message: IMPORT_MESSAGE,
        success: true,
        unexpectedChanges: [],
        importSummary: null,
      }
      await this.#appendHistory(historyEntry)
      return { backup: saved, historyEntry }
    })
  }

  async listHistory({ limit = 50, appId = null } = {}) {
    let safeLimit = Number.isFinite(limit) ? Math.trunc(limit) : 50
    if (safeLimit < 1) safeLimit = 1
    if (safeLimit > 200) safeLimit = 200
    let filterId = null
    if (appId !== null && appId !== undefined) filterId = validateAppId(appId)
    return await this.store.readHistory({ limit: safeLimit, appId: filterId })
  }
}
