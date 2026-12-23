// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Build the bundled legal snapshot served read-only by the Host route
 * GET /api/steam-achievements/legal and displayed in the About & licenses UI.
 *
 *   node scripts/build-legal.mjs
 *   node scripts/build-legal.mjs --check
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outFile = join(root, 'legal', 'legal.json')
const read = rel => readFileSync(join(root, rel), 'utf8')
const pkg = JSON.parse(read('package.json'))
const engine = JSON.parse(read('engine/manifest.json'))
const source = JSON.parse(read('engine/source/SOURCE_MANIFEST.json'))
const license = read('LICENSE').replace(/\r\n/gu, '\n').trimEnd()
const notice = read('NOTICE').replace(/\r\n/gu, '\n').trimEnd()
const thirdParty = read('THIRD_PARTY_LICENSES/README.md').replace(/\r\n/gu, '\n').trimEnd()

const repository = (pkg.repository?.url ?? '').replace(/^git\+/u, '').replace(/\.git$/u, '')
const tag = `v${pkg.version}`

const data = {
  program: {
    name: pkg.name,
    title: 'Steam achievement studio',
    version: pkg.version,
    license: pkg.license,
    copyright: 'Copyright (C) 2026 yasaxiwind and contributors',
  },
  source: {
    repository,
    tag,
    releaseUrl: `${repository}/releases/tag/${tag}`,
    pluginSource: 'This package includes the editable plugin Host/Client JavaScript, locale, docs, legal and notice files, plus the bundled upstream engine source archive. Tests, release scripts, package metadata and the complete release-tree snapshot are in the tagged public repository and the GitHub Release source archive.',
    engine: `${engine.name} v${engine.version} (GPL-3.0-only, unmodified official upstream release)`,
    upstreamRepository: engine.upstream,
    upstreamTag: 'v1.6.9',
    upstreamCommit: source.upstreamCommit,
    engineSource: `engine/source/${source.sourceAsset}`,
    engineSourceSha256: source.sourceSha256,
    engineBinary: `engine/${engine.binary}`,
    engineBinarySha256: engine.sha256,
  },
  documents: {
    notice,
    gpl: license,
    thirdParty,
  },
}

const text = `${JSON.stringify(data, null, 2)}\n`
if (process.argv.includes('--check')) {
  if (!existsSync(outFile)) {
    console.error('legal/legal.json is missing; run npm run legal:build')
    process.exit(1)
  }
  if (readFileSync(outFile, 'utf8') !== text) {
    console.error('legal/legal.json is stale; run npm run legal:build and commit the result')
    process.exit(1)
  }
  console.log(`legal/legal.json is up to date (${text.length} chars)`)
  process.exit(0)
}
mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, text, 'utf8')
console.log(`wrote legal/legal.json (${text.length} chars)`)
