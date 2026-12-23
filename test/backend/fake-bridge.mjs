// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * In-memory test double for EngineBridge. Mirrors the real CLI's observable
 * contract (export JSON, {id, success} write results, import summary array)
 * while never touching Steam or spawning a process.
 */
import { EngineError } from '../../engine-bridge.mjs'

const DEFAULT_STATE = {
  100: [
    { id: 'ACH_ALPHA', name: 'Alpha', isAchieved: true, protected: false },
    { id: 'ACH_BRAVO', name: 'Bravo', isAchieved: false, protected: false },
    { id: 'ACH_CHARLIE', name: 'Charlie', isAchieved: false, protected: false },
    { id: 'ACH_DELTA', name: 'Delta', isAchieved: false, protected: true },
    { id: 'ACH_ECHO', name: 'Echo', isAchieved: true, protected: true },
    { id: 'ACH_ZULU', name: 'Zulu', isAchieved: false, protected: false },
  ],
  200: [
    { id: 'B1', name: 'Other One', isAchieved: true, protected: false },
    { id: 'B2', name: 'Other Two', isAchieved: false, protected: false },
  ],
}

const DEFAULT_APPS = [
  { appId: 100, name: 'Test Game', appType: 'App', developer: 'Fake Studio', playtimeMinutes: 42, achievementCount: 6, unlockedCount: 2, lastPlayed: null, headerUrl: 'https://shared.steamstatic.com/test/100.jpg' },
  { appId: 200, name: 'Other Game', appType: 'App', developer: 'Fake Studio', playtimeMinutes: 7, achievementCount: 2, unlockedCount: 1, lastPlayed: null, headerUrl: 'https://shared.steamstatic.com/test/200.jpg' },
]

export function cloneState(initial = DEFAULT_STATE) {
  const out = new Map()
  for (const [appId, rows] of Object.entries(initial)) out.set(Number(appId), rows.map(row => ({ ...row })))
  return out
}

export class FakeBridge {
  constructor({ apps = DEFAULT_APPS, state = DEFAULT_STATE, exportNames = {} } = {}) {
    this.manifest = { version: '1.6.9-test' }
    this.apps = apps.map(app => ({ ...app }))
    this.states = cloneState(state)
    this.exportNames = { ...exportNames }
    this.stats = new Map()
    this.calls = []
    this.exportSnapshots = []
    this.exportError = null
    this.exportGate = null
    this.listAppsError = null
    this.listAchievementsErrorOnce = null
    this.onWrite = null
    this.onExport = null
    this.onImport = null
    this.failIds = new Set()
    this.unexpectedFlipIds = []
    this.writeSpawnError = null
    this.writeTimeout = false
    this.writeNoStateChange = false
    this.importSpawnError = null
    this.importTimeout = false
    this.importExitNonZero = 0
    this.importResultsOverride = null
    this.importNoop = false
    this.importErrors = []
    this.importSkipIds = new Set()
    this.disposed = false
  }

  /** Test helper: mutate fake Steam state directly (no engine call recorded). */
  setAchieved(appId, id, value) {
    const row = this.states.get(appId)?.find(item => item.id === id)
    if (!row) throw new Error(`unknown fake achievement ${appId}/${id}`)
    row.isAchieved = value
  }

  achievementState(appId) {
    const out = {}
    for (const row of this.states.get(appId) ?? []) out[row.id] = row.isAchieved
    return out
  }

  writeCalls() { return this.calls.filter(call => ['unlock', 'lock', 'importBackup'].includes(call.op)) }
  unlockCalls() { return this.calls.filter(call => call.op === 'unlock') }
  lockCalls() { return this.calls.filter(call => call.op === 'lock') }

  async status() {
    return { ok: true, ready: true, version: '1.6.9', engine: 'fake', expectedVersion: '1.6.9', platform: process.platform, arch: process.arch, binaryPresent: true, sha256Matches: true }
  }

  async listApps() {
    this.calls.push({ op: 'listApps' })
    if (this.listAppsError) { const error = this.listAppsError; this.listAppsError = null; throw error }
    return this.apps.map(app => ({ ...app }))
  }

  async listAchievements(appId) {
    this.calls.push({ op: 'listAchievements', appId })
    if (this.listAchievementsErrorOnce) {
      const error = this.listAchievementsErrorOnce
      this.listAchievementsErrorOnce = null
      throw error
    }
    const rows = this.states.get(appId)
    if (!rows) throw new EngineError('Steam 没有返回这款游戏的数据：该 AppID 可能不属于当前账号，或尚未在本机安装/初始化。', 'ENGINE_EXIT', { exitCode: 1 })
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      description: '',
      isAchieved: row.isAchieved === true,
      unlockTime: row.isAchieved ? 1_700_000_000 : null,
      globalPercent: 50,
      permission: row.protected ? 1 : 0,
      protected: row.protected === true,
      hasIcon: false,
      iconNormalUrl: null,
      iconLockedUrl: null,
    }))
  }

  #exportDocument(appId) {
    const rows = this.states.get(appId)
    if (!rows) throw new EngineError('Steam 没有返回这款游戏的数据', 'ENGINE_EXIT', { exitCode: 1 })
    return {
      format_version: 1,
      exported_at: '2026-12-23T00:00:00Z',
      apps: [{
        app_id: appId,
        app_name: this.exportNames[appId] ?? '',
        achievements: rows.map(row => ({ id: row.id, is_achieved: row.isAchieved === true, permission: row.protected ? 1 : 0 })),
        stats: [{ id: 'stat_a', value: { int: this.stats.get(appId) ?? 0 }, permission: 0 }],
      }],
    }
  }

  async exportApp(appId) {
    this.calls.push({ op: 'exportApp', appId })
    if (this.exportGate) await this.exportGate
    if (this.onExport) {
      const custom = await this.onExport(appId, this)
      if (custom !== undefined) return custom
    }
    if (this.exportError) throw this.exportError
    const parsed = this.#exportDocument(appId)
    const raw = Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
    this.exportSnapshots.push({ appId, raw, parsed })
    return { raw, parsed }
  }

  #setState(op, appId, id) {
    const row = this.states.get(appId)?.find(item => item.id === id)
    if (!row || row.protected) return false
    row.isAchieved = op === 'unlock'
    return true
  }

  async #write(op, appId, ids) {
    const call = { op, appId, ids: [...ids] }
    this.calls.push(call)
    if (this.onWrite) {
      const custom = await this.onWrite(op, appId, ids, this)
      if (custom !== undefined) return custom
    }
    if (this.writeSpawnError) {
      const error = this.writeSpawnError
      this.writeSpawnError = null
      throw error
    }
    if (this.writeTimeout) {
      return { code: null, signal: null, timedOut: true, stdout: '', stderr: '', results: null, parseError: 'ENGINE_TIMEOUT', errorMessage: 'Steam 引擎响应超时，已结束本次调用' }
    }
    const results = []
    for (const id of ids) {
      const row = this.states.get(appId)?.find(item => item.id === id)
      const success = Boolean(row && !row.protected && !this.failIds.has(id))
      if (success && !this.writeNoStateChange) this.#setState(op, appId, id)
      results.push({ id, success })
    }
    for (const id of this.unexpectedFlipIds) {
      const row = this.states.get(appId)?.find(item => item.id === id)
      if (row && !row.protected && !ids.includes(id)) row.isAchieved = !row.isAchieved
    }
    return { code: 0, signal: null, timedOut: false, stdout: JSON.stringify(results), stderr: '', results, parseError: null }
  }

  async unlock(appId, ids) { return await this.#write('unlock', appId, ids) }
  async lock(appId, ids) { return await this.#write('lock', appId, ids) }

  async importBackup(backupPath, appId) {
    this.calls.push({ op: 'importBackup', appId, path: backupPath })
    if (this.onImport) {
      const custom = await this.onImport(backupPath, appId, this)
      if (custom !== undefined) return custom
    }
    if (this.importSpawnError) {
      const error = this.importSpawnError
      this.importSpawnError = null
      throw error
    }
    if (this.importTimeout) {
      return { code: null, signal: null, timedOut: true, stdout: '', stderr: '', results: null, parseError: 'ENGINE_TIMEOUT', errorMessage: 'Steam 引擎响应超时，已结束本次调用' }
    }
    if (this.importExitNonZero) {
      return { code: this.importExitNonZero, signal: null, timedOut: false, stdout: '', stderr: 'simulated import failure', results: this.importResultsOverride, parseError: null }
    }
    const parsed = JSON.parse((await import('node:fs')).readFileSync(backupPath, 'utf8'))
    const app = parsed.apps.find(item => item.app_id === appId)
    if (!app) throw new EngineError('No matching apps to import.', 'ENGINE_EXIT', { exitCode: 1 })
    const summary = {
      achievements_applied: 0,
      stats_applied: 0,
      skipped_protected: [],
      skipped_unwriteable: [],
      errors: [...this.importErrors],
      reset_would_help: false,
    }
    for (const stat of app.stats ?? []) {
      if ((stat.permission & 2) !== 0) { summary.skipped_protected.push(`stat:${stat.id}`); continue }
      const value = stat.value?.int ?? stat.value?.float ?? 0
      this.stats.set(appId, value)
      summary.stats_applied += 1
    }
    for (const ach of app.achievements) {
      if (ach.permission !== 0) { summary.skipped_protected.push(`ach:${ach.id}`); continue }
      if (!this.importNoop && !this.importSkipIds.has(ach.id)) {
        const row = this.states.get(appId)?.find(item => item.id === ach.id)
        if (row && !row.protected) row.isAchieved = ach.is_achieved === true
      }
      summary.achievements_applied += 1
    }
    const code = summary.errors.length > 0 ? 1 : 0
    return { code, signal: null, timedOut: false, stdout: '', stderr: '', results: [{ app_id: appId, ...summary }], parseError: null }
  }

  dispose() { this.disposed = true }
}
