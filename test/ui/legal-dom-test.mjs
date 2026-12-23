// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

// Isolated release-UI legal dialog test: jsdom + React + fake fetch only.
// NO real DSH page, NO real Host/plugin route, NO Steam command or network.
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

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/steam-test',
  pretendToBeVisual: true,
})
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'File', 'Blob', 'FormData', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'getComputedStyle', 'URL']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? dom.window : dom.window[key], configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
dom.window.URL.createObjectURL = () => 'blob:fake/legal'
dom.window.URL.revokeObjectURL = () => {}
dom.window.requestAnimationFrame = callback => { callback(0); return 1 }
const ReactDOMClient = requireLocal('react-dom/client')
const { act } = React

const clone = value => JSON.parse(JSON.stringify(value))
const sampleLegal = {
  program: {
    name: 'Test Studio',
    version: '0.5.0',
    license: 'GPL-3.0-only',
    copyright: 'Copyright (C) 2026 Test Author',
  },
  source: {
    repository: 'https://example.invalid/test/studio',
    tag: 'v0.5.0',
    releaseUrl: 'https://example.invalid/test/studio/releases/tag/v0.5.0',
    pluginSource: 'Corresponding source is bundled with this test package.',
    engine: 'SamRewritten v1.6.9 (unmodified test release)',
    engineSource: 'engine/source/test-source.tar.gz',
    engineSourceSha256: 'abc123',
  },
  documents: {
    notice: 'TEST STUDIO 0.5.0\nCopyright (C) 2026 Test Author\n\nThis program is free software: you can redistribute it.\n\nLine four with "quotes" and <angle> brackets.',
    gpl: 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n\n  Section 1. Source Code\n    The "source code" for a work means the preferred form.\n\n  Section 3. Protecting Users\' Legal Rights.\nEnd of test GPL text.',
    thirdParty: 'THIRD-PARTY COMPONENT A\nMIT License\n\nPermission is hereby granted, free of charge...\n\nCOMPONENT B\nApache License 2.0',
  },
}

let fake
function resetFake() {
  fake = {
    calls: [],
    legalMode: 'ready',
    legalDoc: clone(sampleLegal),
    pendingLegal: [],
    failApps: false,
    failStatus: false,
  }
}
resetFake()

const makeResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => clone(body),
})

dom.window.fetch = async (url, options = {}) => {
  const method = (options.method ?? 'GET').toUpperCase()
  const parsed = new URL(String(url), 'http://localhost')
  fake.calls.push({ method, url: String(url), path: parsed.pathname, search: parsed.search })
  await Promise.resolve()
  if (method !== 'GET') return makeResponse(405, { ok: false, error: { code: 'READ_ONLY_TEST', message: 'unexpected write' } })
  if (parsed.pathname === '/api/steam-achievements/status') {
    if (fake.failStatus) return makeResponse(500, { ok: false, error: { code: 'ENGINE_FAILED', message: 'status unavailable' } })
    return makeResponse(200, { ok: true, ready: true, version: '1.6.9', engine: 'fake', dataDir: 'C:\\FakeData\\DSH\\steam-achievement-studio' })
  }
  if (parsed.pathname === '/api/steam-achievements/apps') {
    if (fake.failApps) return makeResponse(500, { ok: false, error: { code: 'ENGINE_FAILED', message: 'Steam unavailable' } })
    return makeResponse(200, { ok: true, apps: [] })
  }
  if (parsed.pathname === '/api/steam-achievements/legal') {
    if (fake.legalMode === 'deferred') {
      return await new Promise(resolve => { fake.pendingLegal.push(resolve) })
    }
    if (fake.legalMode === 'error') {
      return makeResponse(500, { ok: false, error: { code: 'LEGAL_UNAVAILABLE', message: '无法读取开源许可与法律声明文件' } })
    }
    return makeResponse(200, { ok: true, ...clone(fake.legalDoc) })
  }
  if (parsed.pathname === '/api/steam-achievements/history') return makeResponse(200, { ok: true, entries: [] })
  return makeResponse(404, { ok: false, error: { code: 'NOT_FOUND', message: `unhandled fake route ${parsed.pathname}` } })
}

let registered = null
let dictionaries = null
let root = null

const bootModule = async () => {
  if (registered) return
  const code = fs.readFileSync(CLIENT_PATH, 'utf8')
  let captured = null
  new Function('window', code)(Object.assign(dom.window, { __ModuleLoader__: { load(definition) { captured = definition } } }))
  assert.ok(captured, 'client module captured')
  const clientModule = captured.factory(specifier => {
    if (specifier === 'react') return React
    throw new Error(`unexpected require ${specifier}`)
  })
  registered = {}
  const ctx = {
    locale: {
      register(ns, dicts) { dictionaries = dicts; return () => {} },
      bind() { return makeT('zh') },
    },
    effect(fn) { fn() },
    slots: {
      inject(name, callback) { callback() },
      register(spec, component) { registered[`${spec.name}:${spec.id ?? spec.key}`] = component; return () => {} },
    },
  }
  clientModule.apply(ctx)
}

const makeT = lang => (key, params = {}) => {
  const template = dictionaries?.[lang]?.[key] ?? dictionaries?.zh?.[key] ?? key
  return String(template).replace(/\{(\w+)\}/g, (_, name) => (params[name] === undefined ? `{${name}}` : String(params[name])))
}

const flush = async (rounds = 3) => { for (let i = 0; i < rounds; i += 1) await new Promise(resolve => setTimeout(resolve, 0)) }
const actFlush = async fn => {
  await act(async () => {
    if (fn) await fn()
    await flush()
  })
  await flush()
}
const waitFor = async (predicate, timeout = 5000) => {
  const started = Date.now()
  for (;;) {
    if (predicate()) return
    if (Date.now() - started > timeout) throw new Error('waitFor timeout')
    await actFlush()
  }
}

const mount = async (lang = 'zh') => {
  if (root) { await actFlush(() => root.unmount()); root = null }
  dom.window.localStorage.clear()
  await bootModule()
  root = ReactDOMClient.createRoot(dom.window.document.getElementById('root'))
  const t = makeT(lang)
  await actFlush(() => root.render(React.createElement(registered['main:steam-achievements'], { t })))
  await waitFor(() => dom.window.document.querySelector('.sas-legal-open'))
  await waitFor(() => fake.calls.filter(call => call.path.endsWith('/status') || call.path.endsWith('/apps')).length >= 2)
  await actFlush()
  return t
}

const doc = () => dom.window.document
const rootEl = () => doc().getElementById('root')
const modal = () => doc().querySelector('.sas-modal')
const modalTitle = () => (doc().querySelector('.sas-modal-title')?.textContent ?? '').trim()
const modalFootButtons = () => Array.from(doc().querySelectorAll('.sas-modal-foot button'))
const legalButton = () => doc().querySelector('.sas-legal-open')
const tabs = () => Array.from(doc().querySelectorAll('.sas-legal-tabs .sas-seg-btn'))
const tabNamed = label => tabs().find(button => (button.textContent ?? '').trim() === label)
const legalPre = () => doc().querySelector('.sas-legal-text')
const legalCalls = () => fake.calls.filter(call => call.path === '/api/steam-achievements/legal')
const postCalls = () => fake.calls.filter(call => call.method === 'POST')

const click = async element => {
  assert.ok(element, 'element to click exists')
  await actFlush(() => { element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })) })
}
const keyEscape = async () => {
  await actFlush(() => { dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
}
const resolvePendingLegal = async () => {
  const resolve = fake.pendingLegal.shift()
  assert.ok(resolve, 'a pending /legal request exists')
  await actFlush(() => { resolve(makeResponse(200, { ok: true, ...clone(fake.legalDoc) })) })
}
const backdropMouseDown = async () => {
  const backdrop = doc().querySelector('.sas-modal-backdrop')
  assert.ok(backdrop, 'backdrop exists')
  await actFlush(() => { backdrop.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
}
const openLegalReady = async () => {
  fake.legalMode = 'ready'
  const before = legalCalls().length
  await click(legalButton())
  await waitFor(() => modal() && legalPre())
  assert.equal(legalCalls().length, before + 1)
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

await test('1. opened from footer: GET-only loading -> ready, metadata, three tabs, plain-text notices, no POST', async () => {
  await mount('zh')
  assert.equal(legalButton().textContent.trim(), '关于与开源许可')
  assert.equal(legalButton().disabled, false)
  assert.equal(legalButton().getAttribute('aria-haspopup'), 'dialog')
  assert.equal(postCalls().length, 0)

  fake.legalMode = 'deferred'
  const beforeOpen = fake.calls.length
  await click(legalButton())
  await waitFor(() => modal() && fake.pendingLegal.length === 1)
  assert.equal(modalTitle(), '关于与开源许可')
  assert.equal(doc().querySelectorAll('.sas-modal').length, 1)
  assert.equal(modal().getAttribute('role'), 'dialog')
  assert.equal(modal().getAttribute('aria-modal'), 'true')
  assert.equal(modal().getAttribute('aria-label'), '关于与开源许可')
  assert.match(modal().textContent, /正在读取许可与开源信息/)
  assert.ok(modal().querySelector('.sas-modal-center[role="status"]'), 'loading status line')
  assert.equal(legalPre(), null, 'no document before the response arrives')
  assert.equal(doc().activeElement, doc().querySelector('.sas-modal-head .sas-icon-btn'), 'initial focus is the header close button')
  const duringLoad = fake.calls.slice(beforeOpen)
  assert.deepEqual(duringLoad.map(call => [call.method, call.path]), [['GET', '/api/steam-achievements/legal']])
  assert.equal(legalButton().disabled, true, 'footer button disabled behind the dialog')

  await resolvePendingLegal()
  await waitFor(() => legalPre())
  assert.equal(legalPre().textContent, sampleLegal.documents.notice, 'notice shown verbatim, line breaks preserved')
  assert.equal(legalPre().tagName, 'PRE')
  assert.equal(legalPre().getAttribute('tabindex'), '0', 'scrollable text is keyboard focusable')

  const meta = doc().querySelector('.sas-legal-meta')
  assert.ok(meta, 'program/source info card rendered')
  const metaText = meta.textContent
  for (const expected of [
    'Test Studio', '版本', '0.5.0', '许可证', 'GPL-3.0-only', '版权', 'Copyright (C) 2026 Test Author',
    '源码仓库', 'https://example.invalid/test/studio', '源码标签', 'v0.5.0',
    '内置引擎', 'SamRewritten v1.6.9 (unmodified test release)', '引擎源码', 'engine/source/test-source.tar.gz',
  ]) {
    assert.equal(metaText.includes(expected), true, `metadata shows ${expected}`)
  }
  assert.equal(modal().querySelectorAll('a').length, 0, 'no clickable external links in the legal dialog')
  assert.equal(modal().querySelectorAll('img, iframe, object, embed').length, 0)

  assert.deepEqual(tabs().map(button => button.textContent.trim()), ['摘要', 'GPL-3.0-only', '第三方许可'])
  assert.deepEqual(tabs().map(button => button.getAttribute('aria-pressed')), ['true', 'false', 'false'])
  assert.deepEqual(tabs().map(button => button.classList.contains('active')), [true, false, false])
  assert.match(modal().textContent, /本软件的法律声明/)
  assert.equal(legalCalls().length, 1)

  // Tab switches never fetch or write.
  await click(tabNamed('GPL-3.0-only'))
  assert.equal(legalPre().textContent, sampleLegal.documents.gpl, 'full GPL text shown')
  assert.deepEqual(tabs().map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false'])
  assert.match(modal().textContent, /安装包的 LICENSE 文件/)
  assert.equal(legalCalls().length, 1)
  assert.equal(postCalls().length, 0)

  await click(tabNamed('第三方许可'))
  assert.equal(legalPre().textContent, sampleLegal.documents.thirdParty)
  assert.deepEqual(tabs().map(button => button.getAttribute('aria-pressed')), ['false', 'false', 'true'])
  assert.equal(legalCalls().length, 1)
  assert.equal(postCalls().length, 0)

  await click(tabNamed('摘要'))
  assert.equal(legalPre().textContent, sampleLegal.documents.notice)

  // Close via header X: only closes, never fetches/writes.
  const callsBeforeClose = fake.calls.length
  await click(doc().querySelector('.sas-modal-head .sas-icon-btn'))
  await waitFor(() => !modal())
  assert.equal(fake.calls.length, callsBeforeClose, 'close issues no request at all')
  assert.equal(legalButton().disabled, false)
  assert.equal(postCalls().length, 0)

  // Reopen: fresh GET, default tab resets to summary; Escape closes.
  fake.legalMode = 'deferred'
  await click(legalButton())
  await waitFor(() => modal() && fake.pendingLegal.length === 1)
  assert.match(modal().textContent, /正在读取许可与开源信息/)
  await resolvePendingLegal()
  await waitFor(() => legalPre())
  assert.deepEqual(tabs().map(button => button.getAttribute('aria-pressed')), ['true', 'false', 'false'], 'tab resets to summary')
  assert.equal(legalCalls().length, 2)
  await keyEscape()
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 2, 'Escape issues no request')
  assert.equal(legalButton().disabled, false)

  // Reopen: footer Close button.
  await openLegalReady()
  await click(modalFootButtons().find(button => button.textContent.trim() === '关闭'))
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 3)

  // Reopen: inner mousedown stays open; backdrop mousedown closes.
  await openLegalReady()
  await actFlush(() => { legalPre().dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
  assert.ok(modal(), 'mousedown inside the dialog does not close it')
  await backdropMouseDown()
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 4, 'backdrop close issues no request')
  assert.equal(postCalls().length, 0, 'no POST anywhere in the flow')

  const css = doc().querySelector('style').textContent
  const legalTextRule = css.match(/\.sas-legal-text\{[^}]*\}/)?.[0] ?? ''
  for (const declaration of ['white-space:pre-wrap', 'overflow:auto', 'max-height:', 'overflow-wrap:anywhere']) {
    assert.equal(legalTextRule.includes(declaration), true, `stylesheet has ${declaration}`)
  }
})

await test('2. error state shows title/message/hint + retry; retry shows loading then ready; close works; no POST', async () => {
  await mount('zh')
  fake.legalMode = 'error'
  await click(legalButton())
  await waitFor(() => modal() && /无法读取开源许可与法律声明文件/.test(modal().textContent))
  assert.equal(modalTitle(), '关于与开源许可')
  assert.equal(doc().querySelectorAll('.sas-modal').length, 1)
  assert.equal(legalPre(), null, 'no document panel on error')
  assert.ok(modal().querySelector('[role="alert"]'), 'error title announced')
  assert.match(modal().textContent, /无法读取许可与开源信息/)
  assert.match(modal().textContent, /请确认插件安装完整后重试/)
  assert.match(modal().textContent, /只读取本地许可文件，不会修改任何 Steam 数据/)
  const retry = modal().querySelector('.sas-legal-retry')
  assert.ok(retry, 'retry button exists')
  assert.equal(retry.textContent.trim(), '重试')
  assert.equal(retry.classList.contains('primary'), true)
  assert.equal(modalFootButtons().length, 1, 'footer close remains available')
  assert.equal(modalFootButtons()[0].textContent.trim(), '关闭')
  assert.equal(doc().activeElement, doc().querySelector('.sas-modal-head .sas-icon-btn'), 'initial focus stays on header close')
  assert.equal(legalCalls().length, 1)
  assert.equal(postCalls().length, 0)

  // Retry enters loading, then renders the document.
  fake.legalMode = 'deferred'
  await click(retry)
  await waitFor(() => fake.pendingLegal.length === 1 && /正在读取许可与开源信息/.test(modal().textContent))
  assert.equal(legalCalls().length, 2)
  assert.equal(legalCalls().every(call => call.method === 'GET'), true)
  await resolvePendingLegal()
  await waitFor(() => legalPre())
  assert.equal(legalPre().textContent, sampleLegal.documents.notice)
  assert.deepEqual(tabs().map(button => button.getAttribute('aria-pressed')), ['true', 'false', 'false'])
  assert.equal(postCalls().length, 0)

  await click(doc().querySelector('.sas-modal-head .sas-icon-btn'))
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 2, 'close in ready state does not refetch')

  // Error can also be dismissed via Escape without writing.
  fake.legalMode = 'error'
  await click(legalButton())
  await waitFor(() => modal() && modal().querySelector('.sas-legal-retry'))
  await keyEscape()
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 3)
  assert.equal(postCalls().length, 0)
})

await test('3. works when Steam status/apps fail, closes settings on open, and never stacks over another dialog', async () => {
  fake.failApps = true
  fake.failStatus = true
  await mount('zh')
  await waitFor(() => /Steam is unavailable|Steam 暂不可用|Steam 当前不可用/.test(rootEl().textContent) || doc().querySelector('.sas-state'))
  assert.equal(legalButton().disabled, false, 'legal button does not depend on Steam data')
  assert.equal(postCalls().length, 0)

  // Settings open -> opening legal closes the settings popover.
  const settingsButton = Array.from(doc().querySelectorAll('button')).find(button => (button.textContent ?? '').trim() === '设置')
  assert.ok(settingsButton, 'settings button exists even with Steam unavailable')
  await click(settingsButton)
  assert.ok(doc().querySelector('.sas-settings-pop'), 'settings popover open')
  fake.legalMode = 'ready'
  const before = fake.calls.length
  await click(legalButton())
  await waitFor(() => modal() && legalPre())
  assert.equal(doc().querySelector('.sas-settings-pop'), null, 'settings closed when legal opened')
  const openedCalls = fake.calls.slice(before)
  assert.deepEqual(openedCalls.map(call => [call.method, call.path]), [['GET', '/api/steam-achievements/legal']])
  assert.match(legalPre().textContent, /TEST STUDIO 0\.5\.0/)
  await keyEscape()
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 1)

  // Another modal open: programmatic click on the footer button is ignored.
  const historyButton = Array.from(doc().querySelectorAll('button')).find(button => button.getAttribute('title') === '操作记录')
  assert.ok(historyButton)
  assert.equal(historyButton.disabled, false)
  await click(historyButton)
  await waitFor(() => modal() && modalTitle() === '操作记录')
  await click(legalButton())
  await actFlush()
  assert.equal(modalTitle(), '操作记录', 'history dialog stays; legal does not stack')
  assert.equal(doc().querySelector('.sas-legal-tabs'), null)
  assert.equal(legalCalls().length, 1, 'ignored click made no /legal request')
  await keyEscape()
  await waitFor(() => !modal())
  assert.equal(postCalls().length, 0)

  // With legal open, the background reaches neither dialogs nor settings.
  await openLegalReady()
  assert.equal(historyButton.disabled, true, 'background history disabled behind legal')
  assert.equal(settingsButton.disabled, true, 'background settings disabled behind legal')
  await click(settingsButton)
  assert.equal(doc().querySelector('.sas-settings-pop'), null)
  assert.equal(modalTitle(), '关于与开源许可')
  const callsWhileOpen = fake.calls.length
  await click(historyButton)
  assert.equal(modalTitle(), '关于与开源许可')
  assert.equal(fake.calls.length, callsWhileOpen, 'disabled background controls issue no requests')
  // Header close has focus; footer close is the last modal control.
  assert.equal(doc().activeElement, doc().querySelector('.sas-modal-head .sas-icon-btn'))
  await keyEscape()
  await waitFor(() => !modal())
  assert.equal(postCalls().length, 0)
})

await test('4. English locale renders all dialog text; dictionaries remain symmetric at runtime', async () => {
  await mount('en')
  assert.equal(legalButton().textContent.trim(), 'About & licenses')
  assert.equal(legalButton().getAttribute('title'), 'About & licenses')
  fake.legalMode = 'deferred'
  await click(legalButton())
  await waitFor(() => modal() && fake.pendingLegal.length === 1)
  assert.equal(modalTitle(), 'About & licenses')
  assert.match(modal().textContent, /Loading license and open-source information/)
  await resolvePendingLegal()
  await waitFor(() => legalPre())
  assert.equal(legalPre().textContent, sampleLegal.documents.notice)
  for (const expected of ['Version', 'License', 'Copyright', 'Source repository', 'Source tag', 'Bundled engine', 'Engine source', '0.5.0', 'GPL-3.0-only', 'https://example.invalid/test/studio']) {
    assert.equal(doc().querySelector('.sas-legal-meta').textContent.includes(expected), true, `en metadata shows ${expected}`)
  }
  assert.deepEqual(tabs().map(button => button.textContent.trim()), ['Summary', 'GPL-3.0-only', 'Third-party notices'])
  assert.match(modal().textContent, /Legal notices for this software/)
  await click(tabNamed('GPL-3.0-only'))
  assert.equal(legalPre().textContent, sampleLegal.documents.gpl)
  assert.match(modal().textContent, /also included as LICENSE in the installation package/)
  await click(tabNamed('Third-party notices'))
  assert.equal(legalPre().textContent, sampleLegal.documents.thirdParty)
  assert.match(modal().textContent, /Licenses and notices for the bundled third-party components/)
  await click(modalFootButtons().find(button => button.textContent.trim() === 'Close'))
  await waitFor(() => !modal())
  assert.equal(legalCalls().length, 1)
  assert.equal(postCalls().length, 0)

  const zhKeys = Object.keys(dictionaries.zh)
  const enKeys = Object.keys(dictionaries.en)
  assert.equal(zhKeys.length, 223)
  assert.equal(enKeys.length, 223)
  assert.deepEqual(zhKeys.filter(key => !enKeys.includes(key)), [])
  assert.deepEqual(enKeys.filter(key => !zhKeys.includes(key)), [])
  for (const key of enKeys) {
    assert.equal(typeof dictionaries.en[key], 'string')
    assert.ok(dictionaries.en[key].length > 0, `non-empty en value: ${key}`)
    assert.equal(typeof dictionaries.zh[key], 'string')
    assert.ok(dictionaries.zh[key].length > 0, `non-empty zh value: ${key}`)
  }
})

await test('5. closing while loading aborts/ignores the late response; reopening shows fresh loading then ready', async () => {
  await mount('zh')
  fake.legalMode = 'deferred'
  await click(legalButton())
  await waitFor(() => modal() && fake.pendingLegal.length === 1)
  await click(doc().querySelector('.sas-modal-head .sas-icon-btn'))
  await waitFor(() => !modal())
  assert.equal(legalButton().disabled, false)
  // Late response after close must not reopen or render a dialog.
  const lateResolve = fake.pendingLegal.shift()
  await actFlush(() => { lateResolve(makeResponse(200, { ok: true, ...clone(fake.legalDoc) })) })
  assert.equal(modal(), null, 'late response ignored after close')
  // Reopen fetches again and shows loading before data.
  await click(legalButton())
  await waitFor(() => modal() && fake.pendingLegal.length === 1)
  assert.match(modal().textContent, /正在读取许可与开源信息/)
  assert.equal(legalPre(), null)
  await resolvePendingLegal()
  await waitFor(() => legalPre())
  assert.equal(legalCalls().length, 2)
  assert.equal(postCalls().length, 0)
})

if (root) { await actFlush(() => root.unmount()); root = null }
console.log(`\nLEGAL DOM RESULT passed=${passed} failed=${failures.length}`)
if (failures.length > 0) {
  for (const item of failures) console.log(`FAILED ${item.name}\n${item.error?.stack ?? item.error}`)
  process.exitCode = 1
}
