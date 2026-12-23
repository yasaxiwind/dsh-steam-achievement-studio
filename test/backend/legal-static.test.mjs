// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

// Static contracts for the release-UI legal dialog (read-only source checks).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = fileURLToPath(new URL('../../', import.meta.url))
const source = readFileSync(path.join(PLUGIN_DIR, 'client.js'), 'utf8')

function dictionaryKeys(block) {
  return [...block.matchAll(/^\s*'([^']+)':\s*(?:'|\")/gm)].map(match => match[1])
}

const zhStart = source.indexOf('    const zh = {')
const enStart = source.indexOf('    const en = {')
const cssStart = source.indexOf('    const CSS = `')
assert.ok(zhStart > 0 && enStart > zhStart && cssStart > enStart)
const zhBlock = source.slice(zhStart, enStart)
const enBlock = source.slice(enStart, cssStart)
const zhKeys = dictionaryKeys(zhBlock)
const enKeys = dictionaryKeys(enBlock)

test('zh/en dictionaries stay symmetric with all 201 existing keys plus 22 legal keys', () => {
  assert.equal(zhKeys.length, 223)
  assert.equal(enKeys.length, 223)
  assert.equal(new Set(zhKeys).size, zhKeys.length, 'no duplicate zh keys')
  assert.equal(new Set(enKeys).size, enKeys.length, 'no duplicate en keys')
  assert.deepEqual(zhKeys.filter(key => !enKeys.includes(key)), [])
  assert.deepEqual(enKeys.filter(key => !zhKeys.includes(key)), [])
  for (const prefix of [
    'nav.label', 'page.title', 'settings.title', 'library.title', 'detail.loading', 'action.confirmUnlock',
    'danger.unlockTitle', 'backup.button', 'restore.title', 'history.button', 'outcome.success',
    'reason.protected', 'state.locked', 'time.hours', 'error.unknown',
  ]) {
    assert.equal(zhKeys.includes(prefix), true, `existing zh key kept: ${prefix}`)
    assert.equal(enKeys.includes(prefix), true, `existing en key kept: ${prefix}`)
  }
  const legalKeys = [
    'legal.open', 'legal.title', 'legal.tabsLabel', 'legal.tabSummary', 'legal.tabGpl', 'legal.tabThirdParty',
    'legal.loading', 'legal.errorTitle', 'legal.errorBody', 'legal.retry', 'legal.close',
    'legal.versionLabel', 'legal.licenseLabel', 'legal.copyrightLabel', 'legal.repositoryLabel', 'legal.tagLabel',
    'legal.engineLabel', 'legal.engineSourceLabel', 'legal.summaryNote', 'legal.gplNote', 'legal.thirdPartyNote',
    'legal.emptyDocument',
  ]
  assert.equal(legalKeys.length, 22)
  assert.deepEqual(zhKeys.filter(key => key.startsWith('legal.')).sort(), legalKeys.slice().sort())
  assert.deepEqual(enKeys.filter(key => key.startsWith('legal.')).sort(), legalKeys.slice().sort())
  for (const key of legalKeys) {
    assert.equal(new RegExp(`'${key.replace('.', '\\.')}':\\s*'[^']+'`).test(zhBlock), true, `zh value for ${key}`)
    assert.equal(new RegExp(`'${key.replace('.', '\\.')}':\\s*'[^']+'`).test(enBlock), true, `en value for ${key}`)
  }
  assert.equal(zhBlock.includes("'legal.open': '关于与开源许可'"), true)
  assert.equal(enBlock.includes("'legal.open': 'About & licenses'"), true)
  assert.equal(zhBlock.includes("'legal.tabGpl': 'GPL-3.0-only'"), true)
  assert.equal(enBlock.includes("'legal.tabGpl': 'GPL-3.0-only'"), true)
  // Plugin metadata files stay valid JSON.
  for (const lang of ['zh', 'en']) {
    const meta = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'locale', `${lang}.json`), 'utf8'))
    assert.equal(typeof meta.meta?.title, 'string')
    assert.equal(typeof meta.meta?.description, 'string')
  }
})

test('LegalDialog is a read-only modal using existing trap/focus helpers and variables-only CSS', () => {
  const dialogStart = source.indexOf('    function LegalDialog(')
  const pageStart = source.indexOf('    function SteamPage(')
  assert.ok(dialogStart > 0 && pageStart > dialogStart)
  const dialog = source.slice(dialogStart, pageStart)
  assert.equal(dialog.includes("h(ModalBackdrop, { closeable: true, onClose }"), true)
  assert.equal(dialog.includes("className: 'sas-modal wide', role: 'dialog', 'aria-modal': 'true'"), true)
  assert.equal(dialog.includes('autoFocus: true'), true, 'header close button receives initial focus')
  assert.equal(dialog.includes('onKeyDown: trapModalFocus'), true)
  assert.equal(dialog.includes("className: 'sas-legal-text'"), true)
  assert.equal(dialog.includes("'aria-pressed': active.id === item.id"), true)
  for (const kind of ['summary', 'gpl', 'thirdParty']) {
    assert.equal(dialog.includes(`id: '${kind}'`), true, `tab ${kind}`)
  }
  assert.equal(/window\.open|<a\b|href|target:|postJson|fetch\(|XMLHttpRequest|window\.location/.test(dialog), false, 'no links, navigation or writes in the dialog')
  assert.equal((dialog.match(/className: 'sas-modal wide'/g) ?? []).length, 1, 'one modal element')
  assert.equal(dialog.includes("h('pre',"), true, 'documents render in a preformatted scroll region')
  assert.equal(dialog.includes('tabIndex: 0'), true, 'legal text is keyboard scrollable')
  assert.equal(dialog.includes("className: 'sas-btn sas-legal-close'"), true, 'footer close button')

  // Client only fetches /legal with requestJson (GET); no POST path touches it.
  assert.equal(source.includes('requestJson(`${API}/legal`, { signal: controller.signal })'), true)
  assert.equal(/postJson\([^)]*\/legal/.test(source), false)
  assert.equal(/method:\s*['"]POST['"][^\n]*\/legal/.test(source), false)
  assert.equal(source.includes('if (legalOpen) { setLegalOpen(false); return }'), true, 'Escape closes legal first')
  assert.equal(source.includes('const libraryLocked = busy || Boolean(dialog) || Boolean(backupPicker) || historyOpen || legalOpen'), true)
  assert.equal(source.includes("const openLegal = () => {"), true)
  assert.equal(source.includes("if (busy || legalOpen || dialog || backupPicker || historyOpen) return"), true, 'no stacked dialogs')

  const css = source.slice(cssStart, source.indexOf('\n`', cssStart))
  const legalCss = [...css.matchAll(/^\.sas-legal[^\n]*$/gm)].map(match => match[0]).join('\n')
  assert.ok(legalCss.includes('.sas-legal-text{'))
  const textRule = legalCss.match(/\.sas-legal-text\{[^}]*\}/)?.[0] ?? ''
  for (const declaration of ['white-space:pre-wrap', 'overflow:auto', 'max-height:', 'overflow-wrap:anywhere', 'user-select:text', 'background:var(--dsw-alias-bg-base)', 'color:var(--dsw-alias-label-primary)']) {
    assert.equal(textRule.includes(declaration), true, `legal text CSS: ${declaration}`)
  }
  const legalCssWithoutWhiteSpaceProperty = legalCss.replace(/white-space:[a-z-]+/g, '')
  assert.equal(/#[0-9a-fA-F]{3,8}\b|\bwhite\b|\bblack\b/.test(legalCssWithoutWhiteSpaceProperty), false, 'legal styles use theme variables only')
  assert.equal(css.includes('@media (max-width:600px){.sas-legal-meta-row'), true, 'narrow-screen layout for meta rows')
})
