// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

// Isolated SSR smoke test: ReactDOMServer renders the plugin's registered main
// slot with the client bundle's real dictionaries. No browser, no DSH page, no
// Host/plugin route, no Steam access and no network. Test tooling resolves from
// this package's own node_modules, never from a machine temp directory/cwd.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const requireLocal = createRequire(import.meta.url)
const React = requireLocal('react')
const { renderToString } = requireLocal('react-dom/server')
const CLIENT_PATH = fileURLToPath(new URL('../../client.js', import.meta.url))

let passed = 0
const failures = []
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.log(`FAIL ${name}: ${error?.stack ?? error}`)
  }
}

let captured = null
let dictionaries = null
let registered = {}
let ctx = null
let t = null
let html = ''
let warnings = []

await test('SSR bundle: module captured, both slots registered, zh/en dictionaries exposed', async () => {
  const code = fs.readFileSync(CLIENT_PATH, 'utf8')
  const storage = new Map()
  const localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
  }
  const windowStub = {
    __ModuleLoader__: { load(definition) { captured = definition } },
    localStorage,
    addEventListener() {},
    removeEventListener() {},
    fetch() { throw new Error('network is not expected during SSR smoke') },
  }
  new Function('window', code)(windowStub)
  assert.ok(captured, 'module was captured')
  assert.equal(captured.id, 'dsh-steam-achievement-studio')
  const clientModule = captured.factory(specifier => {
    if (specifier === 'react') return React
    throw new Error(`unexpected require: ${specifier}`)
  })
  registered = {}
  ctx = {
    locale: {
      register(ns, dicts) { dictionaries = dicts; return () => {} },
      bind() {
        return (key, params = {}) => {
          const template = dictionaries?.zh?.[key] ?? dictionaries?.en?.[key] ?? key
          return String(template).replace(/\{(\w+)\}/g, (_, name) => (params[name] === undefined ? `{${name}}` : String(params[name])))
        }
      },
    },
    effect(fn) { fn() },
    slots: {
      inject(name, callback) { callback() },
      register(spec, component) { registered[`${spec.name}:${spec.id ?? spec.key}`] = component; return () => {} },
    },
  }
  clientModule.apply(ctx)
  assert.equal(typeof registered['main:steam-achievements'], 'function', 'main slot registered')
  assert.equal(typeof registered['sidebar.panellist:steam-achievements'], 'function', 'sidebar slot registered')
  assert.equal(typeof dictionaries?.zh?.['page.title'], 'string', 'zh dictionary registered')
  assert.equal(typeof dictionaries?.en?.['page.title'], 'string', 'en dictionary registered')
  assert.equal(dictionaries.zh['page.title'], 'Steam 成就工坊')
  assert.equal(Object.keys(dictionaries.zh).length, 223, 'zh dictionary has 223 keys')
  assert.equal(Object.keys(dictionaries.en).length, 223, 'en dictionary has 223 keys')
  t = ctx.locale.bind('dsh-steam-achievement-studio')
  assert.equal(t('page.badge'), 'P2 手动')
})

await test('SSR render: main slot renders the initial page with no React warnings', async () => {
  assert.equal(typeof registered['main:steam-achievements'], 'function', 'main slot available from the first test')
  const originalError = console.error
  warnings = []
  console.error = (...args) => { warnings.push(args.map(String).join(' ').slice(0, 300)) }
  try {
    html = renderToString(React.createElement(registered['main:steam-achievements'], { t }))
  } finally {
    console.error = originalError
  }
  assert.equal(warnings.length, 0, `React SSR warnings: ${warnings.join(' | ')}`)
  assert.ok(Buffer.byteLength(html, 'utf8') > 0, 'SSR html is non-empty')
  for (const expected of ['Steam 成就工坊', 'P2 手动', '关于与开源许可']) {
    assert.equal(html.includes(expected), true, `missing rendered text: ${expected}`)
  }
  // The rendered page is static markup only: no external links/images and no
  // inline event handlers that would imply client-only executable content.
  assert.equal(/<a\b|<img\b|<iframe\b/i.test(html), false, 'SSR markup contains no links or embedded frames/images')
  assert.equal(/\son[a-z]+\s*=\s*["']/i.test(html), false, 'SSR markup contains no inline event handler attributes')
})

if (failures.length > 0) {
  for (const item of failures) console.log(`FAILED ${item.name}\n${item.error?.stack ?? item.error}`)
}
console.log(`\nSSR RESULT passed=${passed} failed=${failures.length}`)
if (failures.length > 0) process.exitCode = 1
