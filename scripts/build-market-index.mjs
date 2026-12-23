// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Generate `market/index.json`, a format-1 DSH plugin market index with one
 * entry for this package. Host it at an HTTPS URL (raw GitHub, jsDelivr,
 * GitHub Pages) and add it under Plugins -> Discover -> Index sources.
 *
 *   node scripts/build-market-index.mjs
 *   node scripts/build-market-index.mjs --check   # fail if the file is stale
 *
 * `publishTimestamp` is deterministic for reproducible release checks. Pass
 * SOURCE_DATE_EPOCH to override it with the actual publish time.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outFile = join(root, 'market', 'index.json')
const DEFAULT_PUBLISH_TIMESTAMP = 1798030800 // 2026-12-23T13:00:00Z, release preparation epoch

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const en = JSON.parse(readFileSync(join(root, 'locale', 'en.json'), 'utf8'))
const zh = JSON.parse(readFileSync(join(root, 'locale', 'zh.json'), 'utf8'))
const icon = readFileSync(join(root, 'icon.svg'))
const iconUrl = `data:image/svg+xml;base64,${icon.toString('base64')}`

if (Buffer.from(iconUrl.split(',')[1], 'base64').length > 32 * 1024) {
  throw new Error('icon exceeds the 32 KiB inline limit of the market index format')
}

function plainRepository(value) {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const url = value.replace(/^git\+/u, '').replace(/\.git$/u, '')
  if (!/^https?:\/\//u.test(url)) return undefined
  return url
}

const repository = plainRepository(pkg.repository?.url)
const epoch = Number(process.env.SOURCE_DATE_EPOCH)
const publishTimestamp = Number.isInteger(epoch) && epoch > 0 ? epoch : DEFAULT_PUBLISH_TIMESTAMP

const index = {
  format: 1,
  title: { en: 'Steam achievement studio', zh: 'Steam 成就工坊' },
  description: {
    en: 'A manual-only Steam achievement manager for DeepSeek Harness: browse and filter achievements, unlock or relock selected items, review guarded bulk actions, back up, export/import/restore and inspect local history.',
    zh: 'DeepSeek Harness 的纯手动 Steam 成就管理器：浏览与筛选成就、解锁或重新锁定所选项目、带实时核对与二次确认的危险区操作、自动写前备份、导入导出与还原、本地操作记录。',
  },
  metadata: {
    categories: {
      tools: { title: { en: 'Tools', zh: '工具' } },
    },
    labels: {
      'local-first': { title: { en: 'Local-first', zh: '本地优先' } },
      'manual-only': { title: { en: 'Manual-only', zh: '仅手动' } },
      'no-agent-tools': { title: { en: 'No agent tools', zh: '无 Agent 工具' } },
    },
    sortKeys: {},
  },
  plugins: [{
    name: pkg.name,
    title: { en: en.meta.title, zh: zh.meta.title },
    description: { en: en.meta.description, zh: zh.meta.description },
    icon: iconUrl,
    author: typeof pkg.author === 'string' ? pkg.author : pkg.author?.name,
    homepage: pkg.homepage,
    repository: repository === undefined ? undefined : { url: repository },
    metadata: {
      category: 'tools',
      keywords: Array.isArray(pkg.keywords) ? pkg.keywords : [],
      labels: ['local-first', 'manual-only', 'no-agent-tools'],
    },
    versions: [{
      version: pkg.version,
      publishTimestamp,
      source: { type: 'npm' },
      engines: typeof pkg.engines?.dsh === 'string' ? { dsh: pkg.engines.dsh } : {},
    }],
  }],
}

const text = `${JSON.stringify(index, null, 2)}\n`

if (process.argv.includes('--check')) {
  if (!existsSync(outFile)) {
    console.error('market/index.json is missing; run npm run market:build')
    process.exit(1)
  }
  const current = readFileSync(outFile, 'utf8')
  if (current !== text) {
    console.error('market/index.json is stale; run npm run market:build and commit the result')
    process.exit(1)
  }
  console.log('market/index.json is up to date')
  process.exit(0)
}

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, text, 'utf8')
console.log(`wrote market/index.json for ${pkg.name}@${pkg.version}`)
