// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

// Isolated P2 client UI test: jsdom + Fake fetch backend. NO real DSH page,
// NO real Host/plugin route, NO SamRewritten process and NO Steam access.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// Resolve test-only tooling from this package's own node_modules. The UI test
// never depends on a machine temp directory, the repository cwd or the network.
const requireLocal = createRequire(import.meta.url)
const { JSDOM } = requireLocal('jsdom')
const React = requireLocal('react')
const CLIENT_PATH = fileURLToPath(new URL('../../client.js', import.meta.url))
const appId = 1001
const appName = 'Test Game'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/steam-test',
  pretendToBeVisual: true,
})
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'File', 'Blob', 'FormData', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'getComputedStyle', 'URL']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? dom.window : dom.window[key], configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let objectUrlSeq = 0
let downloads = []
dom.window.URL.createObjectURL = blob => {
  const url = `blob:fake/${++objectUrlSeq}`
  downloads.push({ url, blob, type: blob?.type ?? '' })
  return url
}
dom.window.URL.revokeObjectURL = () => {}
dom.window.requestAnimationFrame = callback => { callback(0); return 1 }
dom.window.HTMLAnchorElement.prototype.click = function () {
  const entry = downloads.find(item => item.url === this.href)
  if (entry) entry.download = this.download
  else downloads.push({ download: this.download, href: this.href })
}
const ReactDOMClient = requireLocal('react-dom/client')
const { act } = React

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const clone = value => JSON.parse(JSON.stringify(value))
const iso = () => new Date().toISOString()
let fake
let seq = 0
const catalog = {
  A_LOCK: { id: 'A_LOCK', name: 'First Steps', description: 'Locked one', globalPercent: 55.5, permission: 0 },
  A_LOCK2: { id: 'A_LOCK2', name: 'Rare Lock', description: 'Locked rare', globalPercent: 4.2, permission: 0 },
  A_DONE: { id: 'A_DONE', name: 'Already Done', description: 'Unlocked one', globalPercent: 80.0, permission: 0, unlockTime: 1700000000 },
  A_RARE: { id: 'A_RARE', name: 'Already Rare', description: 'Unlocked rare', globalPercent: 2.1, permission: 0, unlockTime: 1700003600 },
  A_PROT: { id: 'A_PROT', name: 'Protected One', description: 'Protected item', globalPercent: 12.5, permission: 1 },
}
const proto = id => ({ hasIcon: false, iconNormalUrl: null, iconLockedUrl: null, permission: 0, ...catalog[id] })
function initialAchievements() {
  return [
    { ...proto('A_LOCK'), isAchieved: false, unlockTime: null, protected: false },
    { ...proto('A_LOCK2'), isAchieved: false, unlockTime: null, protected: false },
    { ...proto('A_DONE'), isAchieved: true, protected: false },
    { ...proto('A_RARE'), isAchieved: true, protected: false },
    { ...proto('A_PROT'), isAchieved: false, unlockTime: null, protected: true },
  ]
}
function appDto(extra = {}) {
  return {
    appId: 1001, name: 'Test Game', appType: 'game', developer: 'Fake Dev', playtimeMinutes: 125,
    achievementCount: 5, unlockedCount: 2, lastPlayed: null, headerUrl: null, ...extra,
  }
}
function resetFake() {
  seq = 0
  downloads = []
  fake = {
    apps: [appDto(), { appId: 1002, name: 'Other Game', appType: 'game', developer: 'Other', playtimeMinutes: 0, achievementCount: 1, unlockedCount: 0, lastPlayed: null, headerUrl: null }],
    achievements: initialAchievements(),
    backups: [], history: [], tokens: new Map(), calls: [], downloads: [],
    otherAchievements: [{ ...proto('A_LOCK'), isAchieved: false, unlockTime: null, protected: false }],
  }
}
const dtoBackup = rec => {
  const { snapshot, ...dto } = rec
  return dto
}
function makeBackup(auto, reason) {
  const id = ++seq
  const prefix = reason === 'manual' ? 'manual' : reason === 'imported' ? 'imported' : `auto-${reason}`
  const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', 'T').replace('Z', 'Z')
  const file = `${prefix}-${appId}-${stamp}-${String(id).padStart(8, '0')}.json`
  return {
    file, appId, appName, createdAt: iso(), bytes: 6000 + id, auto,
    reason, path: `C:\\FakeData\\DSH\\steam-achievement-studio\\backups\\${file}`,
    snapshot: clone(fake.achievements),
  }
}
function pushHistory(entry) {
  const full = {
    id: `h-${++seq}`, createdAt: iso(), appId, appName, action: entry.action,
    requestedIds: entry.requestedIds ?? [], results: entry.results ?? [], summary: entry.summary ?? { succeeded: 0, failed: 0, skipped: 0 },
    backupFile: entry.backupFile ?? null, restoredFrom: entry.restoredFrom ?? null, readbackMatched: entry.readbackMatched ?? null,
    engineVersion: '1.6.9', message: entry.message ?? null, success: entry.success ?? true,
    unexpectedChanges: entry.unexpectedChanges ?? [], importSummary: entry.importSummary ?? null,
  }
  fake.history.push(full)
  return full
}
function exportContentFor(rec) {
  return JSON.stringify({
    format_version: 1,
    exported_at: rec.createdAt,
    apps: [{
      app_id: rec.appId, app_name: rec.appName,
      achievements: rec.snapshot.map(a => ({ id: a.id, is_achieved: a.isAchieved, permission: a.permission })),
      stats: [],
    }],
  }, null, 2)
}
function snapshotFromImport(content) {
  let parsed
  try { parsed = JSON.parse(content) } catch { throw Object.assign(new Error('备份内容不是有效的 JSON'), { status: 400, code: 'INVALID_BACKUP_FILE' }) }
  if (!parsed || typeof parsed !== 'object' || parsed.format_version !== 1 || !Array.isArray(parsed.apps) || parsed.apps.length !== 1
    || Number(parsed.apps[0]?.app_id) !== appId || !Array.isArray(parsed.apps[0]?.achievements)) {
    throw Object.assign(new Error('仅接受当前游戏的单游戏合法备份文件'), { status: 400, code: 'INVALID_BACKUP_FILE' })
  }
  const out = []
  for (const row of parsed.apps[0].achievements) {
    const base = catalog[row?.id]
    if (!base) throw Object.assign(new Error('备份包含未知成就'), { status: 400, code: 'INVALID_BACKUP_FILE' })
    const permission = Number(row.permission ?? 0)
    out.push({
      ...proto(row.id), permission, protected: permission !== 0, isAchieved: row.is_achieved === true,
      unlockTime: row.is_achieved === true ? base.unlockTime ?? 1700001000 : null,
    })
  }
  return out
}
function fakeError(status, code, message) {
  return { status, body: { ok: false, error: { code, message } } }
}
const ok = body => ({ status: 200, body: { ok: true, ...body } })
function currentApp(id) { return fake.apps.find(app => app.appId === id) ?? fake.apps[0] }

async function handleFake(method, url, body) {
  const parsed = new URL(url, 'http://localhost')
  const p = parsed.pathname
  const q = parsed.searchParams
  if (method === 'GET' && p === '/api/steam-achievements/status') {
    return ok({ ready: true, version: '1.6.9', dataDir: 'C:\\FakeData\\DSH\\steam-achievement-studio' })
  }
  if (method === 'GET' && p === '/api/steam-achievements/apps') return ok({ apps: clone(fake.apps) })
  if (method === 'GET' && p === '/api/steam-achievements/achievements') {
    const id = Number(q.get('appId'))
    const list = id === appId ? fake.achievements : id === 1002 ? fake.otherAchievements : null
    if (!list) return fakeError(404, 'BACKUP_NOT_FOUND', 'not found')
    return ok({ appId: id, achievements: clone(list) })
  }
  if (method === 'GET' && p === '/api/steam-achievements/backups') {
    const id = Number(q.get('appId'))
    return ok({ appId: id, backups: fake.backups.filter(rec => rec.appId === id).slice().reverse().map(dtoBackup) })
  }
  if (method === 'GET' && p === '/api/steam-achievements/backups/content') {
    const id = Number(q.get('appId'))
    const file = q.get('file')
    const rec = fake.backups.find(item => item.appId === id && item.file === file)
    if (!rec) return fakeError(404, 'BACKUP_NOT_FOUND', '备份不存在或不属于当前游戏')
    const content = exportContentFor(rec)
    return ok({ appId: id, file, bytes: content.length, content })
  }
  if (method === 'GET' && p === '/api/steam-achievements/history') {
    return ok({ entries: clone(fake.history.slice().reverse()) })
  }
  if (method === 'POST' && p === '/api/steam-achievements/backups') {
    const rec = makeBackup(false, 'manual')
    fake.backups.push(rec)
    const historyEntry = pushHistory({ action: 'backup', backupFile: rec.file, success: true })
    return ok({ backup: dtoBackup(rec), historyEntry })
  }
  if (method === 'POST' && p === '/api/steam-achievements/backups/import') {
    if (!body || typeof body !== 'object' || body.appId !== appId || typeof body.content !== 'string') {
      return fakeError(400, 'INVALID_REQUEST', '导入请求无效')
    }
    try {
      const snapshot = snapshotFromImport(body.content)
      const createdAt = iso()
      const file = `imported-${appId}-${createdAt.replace(/[-:.]/g, '')}-${String(++seq).padStart(8, '0')}.json`
      const rec = {
        file, appId, appName, createdAt, bytes: body.content.length, auto: false, reason: 'imported',
        path: `C:\\FakeData\\DSH\\steam-achievement-studio\\backups\\${file}`, snapshot,
      }
      fake.backups.push(rec)
      const historyEntry = pushHistory({
        action: 'import-backup', backupFile: rec.file, success: true,
        message: '已导入到本地备份列表，尚未写入或还原到 Steam；如需生效请在备份列表中另行确认还原',
      })
      return ok({ backup: dtoBackup(rec), historyEntry })
    } catch (error) {
      return fakeError(error.status ?? 400, error.code ?? 'INVALID_BACKUP_FILE', error.message)
    }
  }
  if (method === 'POST' && p === '/api/steam-achievements/confirmations') {
    const action = body?.action
    const targetId = body?.appId
    const app = currentApp(targetId)
    if (action === 'unlock-all' || action === 'lock-all') {
      const expected = `${action === 'unlock-all' ? 'UNLOCK' : 'LOCK'} ${targetId}`
      if (body.typedConfirmation !== expected) return fakeError(400, 'INVALID_CONFIRMATION', `确认短语不匹配，请输入 ${expected}（大写）`)
      const unlock = action === 'unlock-all'
      const items = []
      const skipped = []
      for (const item of fake.achievements) {
        if (item.protected) { skipped.push({ id: item.id, name: item.name, reason: 'protected' }); continue }
        if (unlock && item.isAchieved) { skipped.push({ id: item.id, name: item.name, reason: 'already-unlocked' }); continue }
        if (!unlock && !item.isAchieved) { skipped.push({ id: item.id, name: item.name, reason: 'already-locked' }); continue }
        items.push({ id: item.id, name: item.name, current: item.isAchieved })
      }
      if (items.length === 0) return fakeError(409, 'NOTHING_TO_DO', '没有可执行的成就（可能已解锁、已锁定或受保护）')
      const token = `TOKEN_${++seq}`
      fake.tokens.set(token, { action, appId: targetId, appName: app.name, executableIds: items.map(item => item.id), backupFile: null })
      return ok({ confirmToken: token, expiresAt: new Date(Date.now() + 120000).toISOString(), preview: { action, appId: targetId, appName: app.name, items, skipped } })
    }
    if (action === 'unlock' || action === 'lock') {
      const requestedIds = Array.isArray(body.achievementIds) ? body.achievementIds : []
      const unlock = action === 'unlock'
      const items = []
      const skipped = []
      for (const id of requestedIds) {
        const current = fake.achievements.find(item => item.id === id)
        if (!current) { skipped.push({ id, name: id, reason: 'not-found' }); continue }
        if (current.protected) { skipped.push({ id, name: current.name, reason: 'protected' }); continue }
        if (unlock && current.isAchieved) { skipped.push({ id, name: current.name, reason: 'already-unlocked' }); continue }
        if (!unlock && !current.isAchieved) { skipped.push({ id, name: current.name, reason: 'already-locked' }); continue }
        items.push({ id, name: current.name, current: current.isAchieved })
      }
      if (items.length === 0) return fakeError(409, 'NOTHING_TO_DO', '没有可执行的成就（可能已解锁、已锁定或受保护）')
      const token = `TOKEN_${++seq}`
      fake.tokens.set(token, { action, appId: targetId, appName: app.name, executableIds: items.map(item => item.id), backupFile: null })
      return ok({ confirmToken: token, expiresAt: new Date(Date.now() + 120000).toISOString(), preview: { action, appId: targetId, appName: app.name, items, skipped } })
    }
    if (action === 'restore') {
      const rec = fake.backups.find(item => item.appId === targetId && item.file === body.backupFile)
      if (!rec) return fakeError(404, 'BACKUP_NOT_FOUND', '备份不存在或不属于当前游戏')
      const token = `TOKEN_${++seq}`
      fake.tokens.set(token, { action: 'restore', appId: targetId, appName: app.name, executableIds: [], backupFile: rec.file })
      return ok({ confirmToken: token, expiresAt: new Date(Date.now() + 120000).toISOString(), preview: { action: 'restore', appId: targetId, appName: app.name, items: [], skipped: [], backup: dtoBackup(rec) } })
    }
    return fakeError(400, 'INVALID_REQUEST', '无效确认请求')
  }
  if (method === 'POST' && p === '/api/steam-achievements/apply') {
    const token = fake.tokens.get(body?.confirmToken)
    if (!token) return fakeError(409, 'INVALID_TOKEN', '确认令牌无效或已使用，请重新确认')
    fake.tokens.delete(body.confirmToken)
    const app = currentApp(token.appId)
    if (token.action === 'restore') {
      const target = fake.backups.find(item => item.file === token.backupFile)
      if (!target) return fakeError(404, 'BACKUP_NOT_FOUND', '备份不存在')
      const pre = makeBackup(true, 'pre-restore')
      fake.backups.push(pre)
      fake.achievements = clone(target.snapshot)
      const message = `已从备份还原：应用 ${fake.achievements.length} 项成就、0 项统计`
      const historyEntry = pushHistory({
        action: 'restore', backupFile: pre.file, restoredFrom: target.file, readbackMatched: true,
        success: true, message, importSummary: { achievements_applied: fake.achievements.length, stats_applied: 0, skipped_protected: [], skipped_unwriteable: [], errors: [], reset_would_help: false, error: null },
      })
      return ok({
        success: true, action: 'restore', appId: token.appId, appName: app.name, backup: dtoBackup(pre),
        restoredFrom: target.file, results: [], summary: { succeeded: 0, failed: 0, skipped: 0 }, readbackMatched: true,
        unexpectedChanges: [], message, achievements: clone(fake.achievements), historyEntry,
        importSummary: historyEntry.importSummary,
      })
    }
    const bulk = token.action === 'unlock-all' || token.action === 'lock-all'
    const unlock = token.action === 'unlock' || token.action === 'unlock-all'
    const pre = makeBackup(true, unlock ? 'pre-unlock' : 'pre-lock')
    fake.backups.push(pre)
    const results = []
    for (const id of token.executableIds) {
      const row = fake.achievements.find(item => item.id === id)
      const before = row ? row.isAchieved : false
      if (row) {
        row.isAchieved = unlock
        if (unlock) row.unlockTime = Math.floor(Date.now() / 1000)
        else row.unlockTime = null
      }
      results.push({ id, name: row?.name ?? id, outcome: 'success', reason: null, before, after: unlock })
    }
    const summary = { succeeded: results.length, failed: 0, skipped: 0 }
    const historyEntry = pushHistory({
      action: token.action, requestedIds: token.executableIds, results, summary,
      backupFile: pre.file, readbackMatched: true, success: true, message: null,
    })
    return ok({
      success: true, action: token.action, appId: token.appId, appName: app.name, backup: dtoBackup(pre),
      restoredFrom: null, results, summary, readbackMatched: true, unexpectedChanges: [], message: null,
      achievements: clone(fake.achievements), historyEntry, importSummary: null,
    })
  }
  return fakeError(404, 'NOT_FOUND', `unhandled fake route ${method} ${p}`)
}

const clientPromiseLoad = async () => {
  const code = fs.readFileSync(CLIENT_PATH, 'utf8')
  let captured = null
  const windowForCode = dom.window
  new Function('window', code)(Object.assign(windowForCode, { __ModuleLoader__: { load(definition) { captured = definition } } }))
  if (!captured) throw new Error('module not captured')
  return captured
}
let registered = null
let dictionaries = null
let currentT = null
const bootModule = async () => {
  if (registered) return
  const captured = await clientPromiseLoad()
  const clientModule = captured.factory(specifier => {
    if (specifier === 'react') return React
    throw new Error('unexpected require ' + specifier)
  })
  registered = {}
  const ctx = {
    locale: {
      register(ns, dicts) { dictionaries = dicts; return () => {} },
      bind() {
        return (key, params = {}) => {
          const template = dictionaries?.zh?.[key] ?? dictionaries?.en?.[key] ?? key
          return String(template).replace(/\{(\w+)\}/g, (_, name) => params[name] === undefined ? `{${name}}` : String(params[name]))
        }
      },
    },
    effect(fn) { fn() },
    slots: { inject(name, callback) { callback() }, register(spec, component) { registered[`${spec.name}:${spec.id ?? spec.key}`] = component; return () => {} } },
  }
  clientModule.apply(ctx)
  currentT = ctx.locale.bind()
}
dom.window.fetch = async (url, options = {}) => {
  const method = (options.method ?? 'GET').toUpperCase()
  let body = null
  try { if (options.body) body = JSON.parse(options.body) } catch {}
  const entry = { method, url: String(url), body: clone(body) }
  fake.calls.push(entry)
  await Promise.resolve()
  let result
  try { result = await handleFake(method, String(url), body) } catch (error) { result = fakeError(500, 'FAKE_ERROR', error?.message ?? String(error)) }
  entry.status = result.status
  return { ok: result.status >= 200 && result.status < 300, status: result.status, json: async () => clone(result.body) }
}

let root = null
const flush = async (rounds = 3) => { for (let i = 0; i < rounds; i += 1) await new Promise(resolve => setTimeout(resolve, 0)) }
const actFlush = async (fn) => {
  await act(async () => {
    if (fn) await fn()
    await flush()
  })
  await flush()
}
const mount = async (prefs = null) => {
  if (root) { await actFlush(() => root.unmount()); root = null }
  dom.window.localStorage.clear()
  if (prefs) dom.window.localStorage.setItem('dsh-steam-achievements:prefs:v1', JSON.stringify(prefs))
  await bootModule()
  root = ReactDOMClient.createRoot(dom.window.document.getElementById('root'))
  await actFlush(() => root.render(React.createElement(registered['main:steam-achievements'], { t: currentT })))
  return currentT
}
const text = () => dom.window.document.getElementById('root').textContent ?? ''
const buttons = () => Array.from(dom.window.document.querySelectorAll('button'))
const modal = () => dom.window.document.querySelector('.sas-modal')
const modalTitle = () => (dom.window.document.querySelector('.sas-modal-title')?.textContent ?? '').trim()
const modalFootButtons = () => Array.from(dom.window.document.querySelectorAll('.sas-modal-foot button'))
const click = async element => {
  assert.ok(element, 'element to click exists')
  await actFlush(() => { element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })) })
}
const clickButton = async (scope, predicate, label) => {
  const list = Array.from(scope.querySelectorAll('button'))
  const found = list.find(predicate)
  assert.ok(found, `button not found: ${label}`)
  assert.equal(found.disabled, false, `button disabled: ${label}`)
  await click(found)
  return found
}
const buttonWithText = (scope, includes) => Array.from(scope.querySelectorAll('button')).find(button => (button.textContent ?? '').includes(includes))
const clickText = async (scope, includes) => await clickButton(scope, button => (button.textContent ?? '').includes(includes), includes)
const setTextInput = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  await actFlush(() => {
    setter.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}
const waitFor = async (predicate, timeout = 5000) => {
  const started = Date.now()
  for (;;) {
    if (predicate()) return
    if (Date.now() - started > timeout) throw new Error('waitFor timeout')
    await actFlush()
  }
}
const openTestGame = async () => {
  const card = Array.from(dom.window.document.querySelectorAll('.sas-poster-card')).find(node => (node.getAttribute('title') ?? '') === appName)
  assert.ok(card, 'Test Game gallery card exists')
  await click(card)
  await waitFor(() => dom.window.document.querySelectorAll('.sas-check').length === 5)
}
const checkboxFor = idOrName => Array.from(dom.window.document.querySelectorAll('.sas-check')).find(input => {
  const label = input.getAttribute('aria-label') ?? ''
  const name = catalog[idOrName]?.name ?? idOrName
  return label.includes(name)
})
const posts = pathName => fake.calls.filter(call => call.method === 'POST' && call.url.split('?')[0].endsWith(pathName))
const confirmCancel = async () => {
  const cancel = modalFootButtons().find(button => (button.textContent ?? '').trim() === '取消')
  assert.ok(cancel, 'cancel button in modal')
  await click(cancel)
  await waitFor(() => !modal())
}
const clickModalPrimary = async () => {
  const primary = Array.from(dom.window.document.querySelectorAll('.sas-modal-foot button.primary')).find(button => !button.disabled)
  assert.ok(primary, 'enabled modal primary button')
  await click(primary)
}

let passed = 0
const failures = []
async function test(name, fn) {
  resetFake()
  dom.window.localStorage.clear()
  try {
    await fn()
    passed += 1
    console.log(`PASS ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.log(`FAIL ${name}: ${error?.stack ?? error}`)
  }
}

await bootModule()

await test('1. read-only mount, search/filter including rare, protected disabled, select-all current, settings/time/status', async () => {
  const t = await mount()
  await waitFor(() => dom.window.document.querySelectorAll('.sas-poster-card').length === 2)
  assert.match(text(), /P2 手动/)
  assert.match(text(), /Steam 成就工坊/)
  await openTestGame()
  const chips = Array.from(dom.window.document.querySelectorAll('.sas-detail-tools .sas-chip'))
  const rareChip = chips.find(chip => (chip.textContent ?? '').includes('稀有'))
  assert.ok(rareChip, 'rare filter chip exists')
  assert.equal(fake.calls.filter(call => call.method === 'POST').length, 0, 'mount/write buttons untouched')
  const protectedCheckbox = checkboxFor('A_PROT')
  assert.equal(protectedCheckbox.disabled, true, 'protected checkbox disabled')
  await click(rareChip)
  assert.equal(dom.window.document.querySelectorAll('.sas-ach-list .sas-ach').length, 2, 'rare filter shows 2 unlocked rare items')
  // back to all
  await click(chips.find(chip => (chip.textContent ?? '').startsWith('全部')))
  const selectAllButton = buttonWithText(dom.window.document.querySelector('.sas-write-info'), '全选当前')
  assert.ok(selectAllButton, 'select all current button')
  await click(selectAllButton)
  assert.match(dom.window.document.querySelector('.sas-write-count').textContent, /已选 4 项/)
  const selectedNames = Array.from(dom.window.document.querySelectorAll('.sas-check')).filter(input => input.checked)
  assert.equal(selectedNames.length, 4)
  assert.equal(selectedNames.some(input => (input.getAttribute('aria-label') ?? '').includes('Protected One')), false)
  assert.equal(posts('/confirmations').length + posts('/apply').length, 0)
  // filters/search smoke
  const search = dom.window.document.querySelector('.sas-detail-tools .sas-input')
  await setTextInput(search, 'rare')
  assert.equal(dom.window.document.querySelectorAll('.sas-ach-list .sas-ach').length, 2)
  await setTextInput(search, '')
  // settings popover: time, status, dataDir, risk
  const settingsButton = buttons().find(button => (button.textContent ?? '').trim() === '设置')
  await click(settingsButton)
  assert.ok(dom.window.document.querySelector('.sas-settings-pop'))
  assert.match(dom.window.document.querySelector('.sas-settings-pop').textContent, /本地数据目录/)
  assert.match(dom.window.document.querySelector('.sas-data-path').textContent, /FakeData/)
  assert.match(dom.window.document.querySelector('.sas-settings-pop').textContent, /风险告知/)
  assert.match(dom.window.document.querySelector('.sas-settings-pop').textContent, /不提供 Agent 工具/)
  const timeUtc = Array.from(dom.window.document.querySelectorAll('.sas-settings-pop .sas-seg-btn')).find(button => (button.textContent ?? '') === 'UTC 时间')
  await click(timeUtc)
  const stored = JSON.parse(dom.window.localStorage.getItem('dsh-steam-achievements:prefs:v1'))
  assert.equal(stored.timeDisplay, 'utc')
  assert.match(dom.window.document.querySelector('.sas-ach-list').textContent, /UTC/)
  const detectButton = buttonWithText(dom.window.document.querySelector('.sas-settings-pop'), '重新检测')
  const beforeStatus = fake.calls.filter(call => call.url.includes('/status')).length
  await click(detectButton)
  await waitFor(() => fake.calls.filter(call => call.url.includes('/status')).length > beforeStatus)
  // close via header X
  await click(dom.window.document.querySelector('.sas-settings-head .sas-icon-btn'))
  await waitFor(() => !dom.window.document.querySelector('.sas-settings-pop'))
})

await test('2. selected unlock: Escape/cancel never POST; modal focus starts on Cancel; confirm applies; result updates state', async () => {
  await mount()
  await waitFor(() => dom.window.document.querySelectorAll('.sas-poster-card').length === 2)
  await openTestGame()
  await click(checkboxFor('A_LOCK'))
  await clickText(dom.window.document.querySelector('.sas-write-actions'), '解锁所选')
  await waitFor(() => modal() && modalTitle() === '确认解锁成就')
  assert.match(modal().textContent, /风险/)
  assert.match(modal().textContent, /First Steps/)
  const cancel = modalFootButtons().find(button => (button.textContent ?? '').trim() === '取消')
  assert.equal(dom.window.document.activeElement, cancel, 'initial focus is Cancel, not confirm')
  await click(cancel)
  await waitFor(() => !modal())
  assert.equal(posts('/confirmations').length, 0)
  assert.equal(posts('/apply').length, 0)
  // open again and cancel with Escape
  await clickText(dom.window.document.querySelector('.sas-write-actions'), '解锁所选')
  await waitFor(() => modal())
  await actFlush(() => { dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  await waitFor(() => !modal())
  assert.equal(posts('/confirmations').length, 0)
  // confirm (selection remains)
  await clickText(dom.window.document.querySelector('.sas-write-actions'), '解锁所选')
  await waitFor(() => modal())
  await clickModalPrimary()
  await waitFor(() => modalTitle() === '操作结果')
  assert.match(modal().textContent, /成功 1 项/)
  assert.match(modal().textContent, /回读校验一致/)
  assert.match(modal().textContent, /auto-pre-unlock/)
  assert.equal(posts('/confirmations').length, 1)
  assert.equal(posts('/apply').length, 1)
  assert.deepEqual(posts('/confirmations')[0].body, { action: 'unlock', appId, achievementIds: ['A_LOCK'] })
  assert.deepEqual(posts('/apply')[0].body, { confirmToken: 'TOKEN_1' })
  await clickModalPrimary() // Done
  await waitFor(() => !modal())
  // UI and fake state updated
  assert.equal(fake.achievements.find(item => item.id === 'A_LOCK').isAchieved, true)
  const row = Array.from(dom.window.document.querySelectorAll('.sas-ach')).find(node => node.textContent.includes('First Steps'))
  assert.match(row.textContent, /已解锁/)
  assert.equal(checkboxFor('A_LOCK').checked, false, 'selection cleared after apply')
  assert.equal(dom.window.document.querySelector('.sas-detail-progress').textContent.includes('3 / 5'), true)
})

await test('3. selected relock works; external state change triggers Host preview review before any apply', async () => {
  await mount()
  await waitFor(() => dom.window.document.querySelectorAll('.sas-poster-card').length === 2)
  await openTestGame()
  await click(checkboxFor('A_DONE'))
  await clickText(dom.window.document.querySelector('.sas-write-actions'), '锁定所选')
  await waitFor(() => modal() && modalTitle() === '确认重新锁定成就')
  assert.match(modal().textContent, /Already Done/)
  await clickModalPrimary()
  await waitFor(() => modalTitle() === '操作结果')
  assert.deepEqual(posts('/confirmations').at(-1).body, { action: 'lock', appId, achievementIds: ['A_DONE'] })
  assert.match(modal().textContent, /成功 1 项/)
  await clickModalPrimary()
  await waitFor(() => !modal())
  assert.equal(fake.achievements.find(item => item.id === 'A_DONE').isAchieved, false)
  // mismatch review: select two locked rows, then mutate server state before confirming
  fake.calls.length = 0
  await click(checkboxFor('A_LOCK'))
  await click(checkboxFor('A_LOCK2'))
  // wait React checkbox state
  await actFlush()
  await clickText(dom.window.document.querySelector('.sas-write-actions'), '解锁所选')
  await waitFor(() => modal() && modalTitle() === '确认解锁成就')
  assert.match(modal().textContent, /First Steps/)
  assert.match(modal().textContent, /Rare Lock/)
  // external change: A_LOCK2 becomes unlocked between dialog and confirmation
  fake.achievements.find(item => item.id === 'A_LOCK2').isAchieved = true
  await clickModalPrimary()
  await waitFor(() => modalTitle() === '请再次确认最终修改清单')
  assert.equal(posts('/confirmations').length, 1)
  assert.equal(posts('/apply').length, 0, 'no apply while waiting for review confirmation')
  const reviewText = modal().textContent
  assert.match(reviewText, /将修改 1 项；跳过 1 项/)
  assert.match(reviewText, /实时状态与刚才的选择不同/)
  assert.match(reviewText, /First Steps/)
  assert.match(reviewText, /Rare Lock — 已解锁/)
  const reviewCancel = modalFootButtons().find(button => (button.textContent ?? '').trim() === '取消')
  assert.equal(dom.window.document.activeElement, reviewCancel)
  await clickModalPrimary() // final confirm
  await waitFor(() => modalTitle() === '操作结果')
  assert.equal(posts('/apply').length, 1)
  assert.match(posts('/apply')[0].body.confirmToken, /^TOKEN_\d+$/)
  assert.match(modal().textContent, /成功 1 项/)
  await clickModalPrimary()
  await waitFor(() => !modal())
})

await test('4. danger zone: typed phrase required, live review first, explicit batches only, no literal all command', async () => {
  await mount()
  await waitFor(() => dom.window.document.querySelectorAll('.sas-poster-card').length === 2)
  await openTestGame()
  const toggle = dom.window.document.querySelector('.sas-danger-toggle')
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  await click(toggle)
  assert.ok(dom.window.document.querySelector('.sas-danger-body'))
  assert.match(dom.window.document.querySelector('.sas-danger-body').textContent, /受保护成就/)
  await clickText(dom.window.document.querySelector('.sas-danger-actions'), '解锁全部')
  await waitFor(() => modal() && modalTitle() === '危险操作：解锁全部成就')
  assert.match(modal().textContent, /UNLOCK 1001/)
  const input = modal().querySelector('input[type="text"]')
  assert.ok(input)
  assert.equal(dom.window.document.activeElement, input, 'danger phrase input focused')
  let checkButton = buttonWithText(dom.window.document.querySelector('.sas-modal-foot'), '核对实时清单')
  assert.equal(checkButton.disabled, true, 'empty phrase disables check')
  await setTextInput(input, 'unlock 1001')
  assert.equal(buttonWithText(dom.window.document.querySelector('.sas-modal-foot'), '核对实时清单').disabled, true, 'lowercase rejected')
  assert.match(modal().textContent, /完全一致/)
  await setTextInput(input, 'UNLOCK 1001 ')
  assert.equal(buttonWithText(dom.window.document.querySelector('.sas-modal-foot'), '核对实时清单').disabled, false, 'trimmed phrase accepted client-side')
  await setTextInput(input, 'UNLOCK 1001')
  checkButton = buttonWithText(dom.window.document.querySelector('.sas-modal-foot'), '核对实时清单')
  assert.equal(checkButton.disabled, false)
  await click(checkButton)
  await waitFor(() => modalTitle() === '请再次确认最终修改清单')
  assert.equal(posts('/confirmations').length, 1)
  assert.deepEqual(posts('/confirmations')[0].body, { action: 'unlock-all', appId, typedConfirmation: 'UNLOCK 1001' })
  assert.equal(posts('/apply').length, 0, 'danger preflight never applies before final review confirm')
  const review = modal().textContent
  assert.match(review, /将修改 2 项；跳过 3 项/)
  assert.match(review, /First Steps/)
  assert.match(review, /Rare Lock/)
  assert.match(review, /Protected One — 受保护/)
  assert.match(review, /Already Done — 已解锁/)
  const finalCancel = modalFootButtons().find(button => (button.textContent ?? '').trim() === '取消')
  assert.equal(dom.window.document.activeElement, finalCancel, 'review initial focus is Cancel')
  const finalPrimary = Array.from(dom.window.document.querySelectorAll('.sas-modal-foot button.primary')).find(button => !button.disabled)
  assert.match(finalPrimary.textContent, /确认解锁 2 项/)
  await click(finalPrimary)
  await waitFor(() => modalTitle() === '操作结果')
  assert.equal(posts('/apply').length, 1)
  assert.match(modal().textContent, /成功 2 项/)
  await clickModalPrimary()
  await waitFor(() => !modal())
  assert.equal(fake.achievements.find(item => item.id === 'A_LOCK').isAchieved, true)
  assert.equal(fake.achievements.find(item => item.id === 'A_LOCK2').isAchieved, true)
  assert.equal(fake.achievements.find(item => item.id === 'A_PROT').isAchieved, false)
  assert.equal(fake.achievements.find(item => item.id === 'A_DONE').isAchieved, true, 'already unlocked stayed untouched')
  // lock-all: wrong phrase disabled; correct phrase flows through review and apply
  fake.calls.length = 0
  await clickText(dom.window.document.querySelector('.sas-danger-actions'), '重新锁定全部')
  await waitFor(() => modal() && modalTitle() === '危险操作：重新锁定全部成就')
  const lockInput = modal().querySelector('input[type="text"]')
  await setTextInput(lockInput, 'LOCK 1001')
  await click(buttonWithText(dom.window.document.querySelector('.sas-modal-foot'), '核对实时清单'))
  await waitFor(() => modalTitle() === '请再次确认最终修改清单')
  assert.match(modal().textContent, /将修改 4 项；跳过 1 项/)
  assert.match(modal().textContent, /Already Done/)
  assert.match(modal().textContent, /Already Rare/)
  const lockPrimary = Array.from(dom.window.document.querySelectorAll('.sas-modal-foot button.primary')).find(button => !button.disabled)
  assert.match(lockPrimary.textContent, /确认重新锁定 4 项/)
  await click(lockPrimary)
  await waitFor(() => modalTitle() === '操作结果')
  assert.deepEqual(posts('/confirmations')[0].body, { action: 'lock-all', appId, typedConfirmation: 'LOCK 1001' })
  assert.match(modal().textContent, /成功 4 项/)
  await clickModalPrimary()
  await waitFor(() => !modal())
  assert.deepEqual(fake.achievements.map(item => [item.id, item.isAchieved]), [['A_LOCK', false], ['A_LOCK2', false], ['A_DONE', false], ['A_RARE', false], ['A_PROT', false]])
  assert.equal(fake.calls.some(call => JSON.stringify(call.body ?? '').match(/unlock-all\s+/i)), false)
  assert.equal(fake.calls.some(call => call.url.includes('/apply') && call.body && Object.keys(call.body).join(',') !== 'confirmToken'), false)
})

await test('5. manual backup, export download, import validation, imported list entry and restore confirmation', async () => {
  await mount()
  await waitFor(() => dom.window.document.querySelectorAll('.sas-poster-card').length === 2)
  await openTestGame()
  // manual backup
  await click(dom.window.document.querySelector('.sas-detail-actions button'))
  await waitFor(() => modalTitle() === '备份完成')
  assert.match(modal().textContent, /manual-1001-/)
  assert.match(modal().textContent, /FakeData/)
  await clickModalPrimary()
  await waitFor(() => !modal())
  assert.equal(posts('/backups').length, 1)
  // open picker
  const detailButtons = Array.from(dom.window.document.querySelectorAll('.sas-detail-actions button'))
  await click(detailButtons.find(button => (button.textContent ?? '').includes('还原备份')))
  await waitFor(() => dom.window.document.querySelectorAll('.sas-backup-item').length === 1)
  const row = dom.window.document.querySelector('.sas-backup-item')
  assert.match(row.textContent, /手动备份/)
  assert.match(row.textContent, /导出/)
  assert.ok(dom.window.document.querySelector('.sas-modal .sas-input-wrap, .sas-modal input[type="file"]'))
  // export
  await clickText(row, '导出')
  await waitFor(() => downloads.length > 0)
  assert.match(downloads[0].download, /^manual-1001-.*\.json$/)
  const exportedBlob = downloads[0].blob
  const exportedText = await exportedBlob.text()
  assert.match(exportedText, /"format_version": 1/)
  await waitFor(() => dom.window.document.querySelector('.sas-backup-list'))
  assert.match(dom.window.document.querySelector('.sas-modal-body').textContent, /已导出备份/)
  // invalid import: JSON-invalid file
  const fileInput = dom.window.document.querySelector('.sas-modal input[type="file"]')
  const badFile = new dom.window.File(['{not json'], 'bad.json', { type: 'application/json' })
  if (typeof badFile.text !== 'function') Object.defineProperty(badFile, 'text', { value: async () => '{not json' })
  let files = [badFile]
  Object.defineProperty(fileInput, 'files', { value: files, configurable: true })
  await actFlush(() => { fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await waitFor(() => posts('/backups/import').length === 1)
  await waitFor(() => /仅接受当前游戏的单游戏合法备份文件|备份内容不是有效的 JSON/.test(dom.window.document.querySelector('.sas-modal-body').textContent))
  assert.equal(dom.window.document.querySelectorAll('.sas-backup-item').length, 1)
  // valid import: exported content
  const goodFile = new dom.window.File([exportedText], 'manual.json', { type: 'application/json' })
  if (typeof goodFile.text !== 'function') Object.defineProperty(goodFile, 'text', { value: async () => exportedText })
  files = [goodFile]
  Object.defineProperty(fileInput, 'files', { value: files, configurable: true })
  await actFlush(() => { fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await waitFor(() => dom.window.document.querySelectorAll('.sas-backup-item').length === 2)
  const body = posts('/backups/import').at(-1).body
  assert.equal(body.appId, appId)
  assert.match(body.content, /"format_version": 1/)
  assert.match(dom.window.document.querySelector('.sas-modal-body').textContent, /已导入到本地备份列表/)
  const importedRow = Array.from(dom.window.document.querySelectorAll('.sas-backup-item')).find(item => item.textContent.includes('导入的备份'))
  assert.ok(importedRow, 'imported backup visible with imported label')
  assert.equal(fake.backups.filter(rec => rec.reason === 'imported').length, 1)
  // restore the manual baseline (all non-imported state at baseline: A_DONE/A_RARE unlocked)
  fake.achievements.find(item => item.id === 'A_LOCK').isAchieved = true // external drift before restore
  const manualRow = Array.from(dom.window.document.querySelectorAll('.sas-backup-item')).find(item => item.textContent.includes('手动备份'))
  await clickText(manualRow, '还原此备份')
  await waitFor(() => modal() && modalTitle() === '确认还原备份')
  assert.match(modal().textContent, /当前成就解锁状态与可写统计值/)
  assert.match(modal().textContent, /不会恢复历史解锁时间/)
  const restoreCancel = modalFootButtons().find(button => (button.textContent ?? '').trim() === '取消')
  assert.equal(dom.window.document.activeElement, restoreCancel)
  await clickModalPrimary()
  await waitFor(() => modalTitle() === '操作结果')
  assert.match(modal().textContent, /已还原备份并重新读取成就状态/)
  assert.match(modal().textContent, /应用 5 项成就、0 项统计/)
  assert.deepEqual(posts('/confirmations').at(-1).body.action, 'restore')
  assert.equal(posts('/apply').length, 1)
  await clickModalPrimary()
  await waitFor(() => !modal())
  assert.equal(fake.achievements.find(item => item.id === 'A_LOCK').isAchieved, false, 'restore restored baseline')
  assert.equal(fake.achievements.find(item => item.id === 'A_DONE').isAchieved, true)
})

await test('6. history shows P2 actions and skipped reasons; export then close backup picker', async () => {
  await mount()
  await waitFor(() => dom.window.document.querySelectorAll('.sas-poster-card').length === 2)
  await openTestGame()
  // create history via manual backup + import
  await click(dom.window.document.querySelector('.sas-detail-actions button'))
  await waitFor(() => modalTitle() === '备份完成')
  await clickModalPrimary()
  await waitFor(() => !modal())
  // open picker, export, then close it normally
  await click(Array.from(dom.window.document.querySelectorAll('.sas-detail-actions button')).find(button => (button.textContent ?? '').includes('还原备份')))
  await waitFor(() => dom.window.document.querySelectorAll('.sas-backup-item').length === 1)
  await clickText(dom.window.document.querySelector('.sas-backup-item'), '导出')
  await waitFor(() => downloads.length > 0)
  await click(dom.window.document.querySelector('.sas-modal-head .sas-icon-btn'))
  await waitFor(() => !modal())
  // history: manual backup only now; add synthetic entries through fake state for rendering P2 labels
  const pre = { ...makeBackup(true, 'pre-unlock'), snapshot: clone(initialAchievements()) }
  fake.backups.push(pre)
  pushHistory({ action: 'unlock-all', requestedIds: ['A_LOCK', 'A_LOCK2'], results: [
    { id: 'A_LOCK', name: 'First Steps', outcome: 'success', reason: null, before: false, after: true },
    { id: 'A_LOCK2', name: 'Rare Lock', outcome: 'skipped', reason: 'not-executed', before: false, after: false },
  ], summary: { succeeded: 1, failed: 0, skipped: 1 }, backupFile: pre.file, readbackMatched: true, success: false, message: '有 1 项未执行' })
  pushHistory({ action: 'import-backup', backupFile: 'imported-1001-x.json', success: true, message: '已导入到本地备份列表，尚未写入或还原到 Steam' })
  await click(buttons().find(button => (button.getAttribute('title') ?? '') === '操作记录'))
  await waitFor(() => dom.window.document.querySelectorAll('.sas-history-entry').length === 3)
  const historyText = dom.window.document.querySelector('.sas-modal').textContent
  assert.match(historyText, /导入备份/)
  assert.match(historyText, /解锁全部/)
  assert.match(historyText, /成功 1 · 失败 0 · 跳过 1/)
  assert.equal(dom.window.document.activeElement, dom.window.document.querySelector('.sas-modal-head .sas-icon-btn'), 'history initial focus close')
  const entry = Array.from(dom.window.document.querySelectorAll('.sas-history-entry')).find(node => node.textContent.includes('解锁全部'))
  await click(entry.querySelector('summary'))
  assert.match(entry.textContent, /前序批次失败，未执行/)
  assert.match(entry.textContent, /回读一致/)
  await click(dom.window.document.querySelector('.sas-modal-head .sas-icon-btn'))
  await waitFor(() => !dom.window.document.querySelector('.sas-modal'))
})

await dom.window.localStorage.clear()
if (root) { await actFlush(() => root.unmount()); root = null }
console.log(`\nDOM RESULT passed=${passed} failed=${failures.length}`)
if (failures.length > 0) {
  for (const item of failures) console.log(`FAILED ${item.name}\n${item.error?.stack ?? item.error}`)
  process.exitCode = 1
}
