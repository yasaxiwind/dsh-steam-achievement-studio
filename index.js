// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Steam achievement studio — Host half.
 *
 * Read routes serve the library/achievement data. The POST routes are the
 * user-driven manual workflow (confirmation -> apply -> backup/history) and
 * are consumed only by the plugin's own same-origin browser page. There are
 * intentionally NO agent tools, prompts, hooks, schedules, timers or queues
 * in this module; writes require a one-time in-memory confirmation token.
 * The bundled SamRewritten CLI is invoked on demand with windowsHide and only
 * with explicit validated arguments. Artwork is loaded by the page directly
 * from official SteamStatic CDNs, so the Host never fetches or caches it.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { EngineBridge, EngineError } from './engine-bridge.mjs'
import { ManualSteamService } from './manual-service.mjs'
import { StudioError, StudioStore, resolveDataDir } from './store.mjs'

export const name = 'steam-achievement-studio'
export const inject = ['connection']

const MAX_BODY_CHARS = 256 * 1024
// Import carries a whole export document (content <= 2,000,000 characters);
// allow JSON escaping overhead while keeping other POST bodies at 256 KB.
const MAX_IMPORT_BODY_CHARS = 2_621_440
const MAX_APP_ID = 4_294_967_295
// GPLv3 Appropriate Legal Notices / third-party licenses bundled in the
// package. Read-only, parsed once per process; never written from a route.
const LEGAL_PATH = fileURLToPath(new URL('./legal/legal.json', import.meta.url))
let legalCache = null

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readLegalDocument() {
  if (legalCache) return legalCache
  let parsed
  try {
    parsed = JSON.parse(readFileSync(LEGAL_PATH, 'utf8'))
  } catch {
    throw new EngineError('无法读取开源许可与法律声明文件', 'LEGAL_UNAVAILABLE')
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.program) || !isPlainObject(parsed.documents)) {
    throw new EngineError('开源许可与法律声明文件格式无效', 'LEGAL_UNAVAILABLE')
  }
  legalCache = parsed
  return legalCache
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function errorStatus(error) {
  if (error instanceof StudioError && Number.isInteger(error.status)) return error.status
  const code = error?.code
  if (code === 'INVALID_APP_ID') return 400
  if (code === 'ENGINE_DISPOSED') return 503
  if (code === 'ENGINE_TIMEOUT') return 504
  return 500
}

function route(handler) {
  return async (request) => {
    try {
      const value = await handler(request)
      return jsonResponse(200, { ok: true, ...value })
    } catch (error) {
      const e = error instanceof EngineError ? error : new EngineError('Steam 成就服务内部错误')
      const code = e.code ?? 'INTERNAL_ERROR'
      return jsonResponse(errorStatus(e), { ok: false, error: { code: String(code), message: e.message } })
    }
  }
}

/** Strict JSON object body parser for the POST routes (bounded size). */
async function readJsonBody(request, maxChars = MAX_BODY_CHARS) {
  let text
  try {
    text = await request.text()
  } catch {
    throw new StudioError('无法读取请求体', 'INVALID_REQUEST', 400)
  }
  if (typeof text !== 'string') throw new StudioError('无法读取请求体', 'INVALID_REQUEST', 400)
  if (text.length > maxChars) throw new StudioError('请求体过大', 'INVALID_REQUEST', 413)
  if (text.trim().length === 0) throw new StudioError('请求体必须是 JSON 对象', 'INVALID_REQUEST', 400)
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw new StudioError('请求体不是合法的 JSON', 'INVALID_REQUEST', 400)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new StudioError('请求体必须是 JSON 对象', 'INVALID_REQUEST', 400)
  }
  return value
}

/** Query-string AppID used by the new GET routes (positive 32-bit integer). */
function parseAppIdQuery(raw) {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw)) {
    throw new StudioError('AppID 必须是正整数', 'INVALID_APP_ID', 400)
  }
  const appId = Number(raw)
  if (!Number.isSafeInteger(appId) || appId < 1 || appId > MAX_APP_ID) {
    throw new StudioError('AppID 必须是正整数', 'INVALID_APP_ID', 400)
  }
  return appId
}

function parseHistoryQuery(url) {
  let limit = 50
  if (url.searchParams.has('limit')) {
    const raw = url.searchParams.get('limit') ?? ''
    if (!/^\d+$/.test(raw)) throw new StudioError('limit 必须是整数', 'INVALID_REQUEST', 400)
    limit = Math.min(200, Math.max(1, Number(raw)))
  }
  let appId = null
  if (url.searchParams.has('appId')) appId = parseAppIdQuery(url.searchParams.get('appId') ?? '')
  return { limit, appId }
}

export function apply(ctx, config = {}) {
  // Do not add a Config schema: these options exist only for controlled test
  // harnesses / engine path injection, not as user-facing tunables.
  // Hidden test hooks: config.enginePath, config.bridge (test double),
  // config.dataDir (temporary store directory).
  const bridge = config?.bridge ?? new EngineBridge(config?.enginePath ? { enginePath: config.enginePath } : {})
  ctx.effect(() => () => { try { bridge.dispose?.() } catch { /* disposal is best-effort */ } }, 'steam-achievement-studio: dispose engine bridge')
  const store = config?.store ?? new StudioStore({ dataDir: config?.dataDir ?? resolveDataDir() })
  const service = new ManualSteamService({ bridge, store })

  const routes = [
    {
      path: '/api/steam-achievements/status',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async () => {
        const status = await bridge.status()
        return { ...(status && typeof status === 'object' ? status : {}), dataDir: store.dataDir }
      }),
    },
    {
      path: '/api/steam-achievements/apps',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async () => {
        const apps = await bridge.listApps()
        return { apps }
      }),
    },
    {
      path: '/api/steam-achievements/achievements',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        const url = new URL(request.url, 'http://localhost')
        const rawAppId = url.searchParams.get('appId') ?? ''
        if (!/^[1-9]\d{0,9}$/.test(rawAppId)) {
          throw new EngineError('AppID 必须是正整数', 'INVALID_APP_ID')
        }
        const appId = Number(rawAppId)
        const achievements = await bridge.listAchievements(appId)
        return { appId, achievements }
      }),
    },
    {
      path: '/api/steam-achievements/confirmations',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        const body = await readJsonBody(request)
        return await service.createConfirmation(body)
      }),
    },
    {
      path: '/api/steam-achievements/apply',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        const body = await readJsonBody(request)
        return await service.apply(body)
      }),
    },
    {
      // One exact fetch route per pathname; GET lists, POST takes a manual backup.
      path: '/api/steam-achievements/backups',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        if (request.method === 'POST') {
          const body = await readJsonBody(request)
          return await service.createManualBackup(body)
        }
        const url = new URL(request.url, 'http://localhost')
        const rawAppId = url.searchParams.get('appId') ?? ''
        const appId = parseAppIdQuery(rawAppId)
        const backups = await service.listBackups(appId)
        return { appId, backups }
      }),
    },
    {
      path: '/api/steam-achievements/backups/content',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        const url = new URL(request.url, 'http://localhost')
        const appId = parseAppIdQuery(url.searchParams.get('appId') ?? '')
        const file = url.searchParams.get('file') ?? ''
        return await service.getBackupContent({ appId, file })
      }),
    },
    {
      path: '/api/steam-achievements/backups/import',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        const body = await readJsonBody(request, MAX_IMPORT_BODY_CHARS)
        return await service.importBackup(body)
      }),
    },
    {
      path: '/api/steam-achievements/history',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async (request) => {
        const url = new URL(request.url, 'http://localhost')
        const { limit, appId } = parseHistoryQuery(url)
        const entries = await service.listHistory({ limit, appId })
        return { entries }
      }),
    },
    {
      // Read-only legal/about data from the package; ignores all query input.
      path: '/api/steam-achievements/legal',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async () => {
        const legal = readLegalDocument()
        return { ...legal }
      }),
    },
  ]

  for (const definition of routes) {
    ctx.effect(
      () => ctx.connection.fetch.register(definition),
      `steam-achievement-studio: route ${definition.path}`,
    )
  }
}
