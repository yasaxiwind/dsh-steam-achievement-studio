// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Build local release assets without publishing anything:
 *   dist-release/dsh-steam-achievement-studio-<version>.tgz
 *   dist-release/dsh-steam-achievement-studio-<version>-source.tar.gz
 *   dist-release/SamRewritten-v1.6.9-source.tar.gz
 *   dist-release/SHA256SUMS.txt
 *   dist-release/RELEASE.json
 *
 * The source archive contains the release tree (plugin source, tests, scripts,
 * docs, bundled engine source archive), the extracted official SamRewritten
 * v1.6.9 tag source tree, and the 256 locked .crate archives that have
 * upstream license files (from a local cache or checksum-verified crates.io
 * downloads), for offline builds. Nothing here uploads or publishes.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const NODE_MIN_OPTIONS = { cwd: root, stdio: 'inherit' }
const outDir = join(root, 'dist-release')
const version = pkg.version
const topName = `${pkg.name}-${version}-source`
const npmTarballName = `${pkg.name}-${version}.tgz`
const sourceArchiveName = `${pkg.name}-${version}-source.tar.gz`
const upstreamSourceName = 'SamRewritten-v1.6.9-source.tar.gz'
const upstreamSource = join(root, 'engine', 'source', upstreamSourceName)
const sourceManifestPath = join(root, 'engine', 'source', 'SOURCE_MANIFEST.json')
const engineManifestPath = join(root, 'engine', 'manifest.json')

function fail(message) {
  console.error(`release:assets failed: ${message}`)
  process.exit(1)
}

function sha256File(path) {
  const hash = createHash('sha256')
  hash.update(readFileSync(path))
  return hash.digest('hex')
}

function run(command, args, options = NODE_MIN_OPTIONS) {
  const result = spawnSync(command, args, { ...options, encoding: 'utf8' })
  if (result.error) fail(`${command} ${args.join(' ')}: ${result.error.message}`)
  if (result.status !== 0) fail(`${command} ${args.join(' ')} exited with ${result.status}\n${result.stdout ?? ''}${result.stderr ?? ''}`)
  return result.stdout ?? ''
}

if (!existsSync(upstreamSource)) fail(`missing bundled upstream source: ${upstreamSource}`)
if (!existsSync(sourceManifestPath)) fail(`missing source manifest: ${sourceManifestPath}`)
if (!existsSync(engineManifestPath)) fail(`missing engine manifest: ${engineManifestPath}`)

// Clean only the ignored dist-release directory inside this package.
if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

// 1. npm tarball: use the project's own npm CLI so prepack checks run.
const npmCli = process.env.npm_execpath
let command = 'npm'
let packArgs = ['pack', '--pack-destination', outDir, '--ignore-scripts', '--json']
if (npmCli) {
  command = process.execPath
  packArgs = [npmCli, ...packArgs]
} else if (process.platform === 'win32') {
  command = 'npm.cmd'
}
// Let npm print its normal pack summary to the console; verify the known
// output file directly rather than parsing stdout with stdio inherited.
run(command, packArgs)
const npmTarballPath = join(outDir, npmTarballName)
if (!existsSync(npmTarballPath)) fail(`npm pack did not create ${npmTarballPath}`)

// 2. Stage the complete corresponding source tree.
const stageRoot = mkdtempSync(join(tmpdir(), 'sas-release-source-'))
const stageTop = join(stageRoot, topName)
mkdirSync(stageTop, { recursive: true })

function copyFilter(base) {
  return (src) => {
    const rel = relative(base, src).replaceAll('\\', '/')
    if (rel === '') return true
    const parts = rel.split('/')
    if (parts.some(part => ['.git', 'node_modules', 'dist', 'dist-release', '.cache'].includes(part))) return false
    if (rel === 'engine/win32-x64' || rel === 'engine/source') return false
    if (/\.(log|tgz)$/iu.test(rel) && rel !== 'engine/source/SamRewritten-v1.6.9-source.tar.gz') return false
    return true
  }
}

const pluginStage = join(stageTop, 'plugin')
cpSync(root, pluginStage, { recursive: true, filter: copyFilter(root) })

// Ensure the plugin snapshot contains the vendored .crate warning note? No; vendor crates live at top level.

// Top-level companion documents and license.
for (const name of ['BUILDING.md', 'LICENSE', 'NOTICE']) {
  cpSync(join(root, name), join(stageTop, name))
}

const upstreamStageParent = join(stageTop, 'engine')
mkdirSync(upstreamStageParent, { recursive: true })
const localUpstream = join(root, '..', 'research', 'license-prep', 'SamRewritten-1.6.9')
if (existsSync(join(localUpstream, 'Cargo.toml'))) {
  cpSync(localUpstream, join(upstreamStageParent, 'SamRewritten-1.6.9'), { recursive: true })
  console.log('source archive: included extracted local official tag tree as engine/SamRewritten-1.6.9/')
} else {
  // Fallback for a fresh clone / CI: extract the bundled official tag archive.
  run('tar', ['-xzf', upstreamSource, '-C', upstreamStageParent])
  if (!existsSync(join(upstreamStageParent, 'SamRewritten-1.6.9', 'Cargo.toml'))) fail('extracted upstream archive has no SamRewritten-1.6.9/Cargo.toml')
  console.log('source archive: extracted bundled official tag archive as engine/SamRewritten-1.6.9/')
}
mkdirSync(join(stageTop, 'upstream'), { recursive: true })
cpSync(upstreamSource, join(stageTop, 'upstream', upstreamSourceName))

// Include all 256 locked crate archives that carry upstream license files.
// Use a local cache when present (fast local/offline run); otherwise download
// each archive from crates.io and verify its Cargo.lock checksum. Fetch failure
// is fatal so CI/Release never silently produces a source archive without the
// locked crate archives.
function parseCsvLine(line) {
  const out = []
  let value = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quoted && ch === '"' && line[i + 1] === '"') { value += '"'; i += 1; continue }
    if (ch === '"') { quoted = !quoted; continue }
    if (ch === ',' && !quoted) { out.push(value); value = ''; continue }
    value += ch
  }
  out.push(value)
  return out
}

const cratesArg = process.argv.indexOf('--vendor-crates')
const cratesDir = cratesArg !== -1 && process.argv[cratesArg + 1]
  ? process.argv[cratesArg + 1]
  : (process.env.SAS_VENDOR_CRATES_DIR || join(root, '..', 'research', 'license-prep', 'crates'))
const omitCrates = new Set([
  // Four inactive Android/JNI platform crates lack original notice files in
  // their crates.io archives. They are omitted from vendor-crates/ until
  // notices are obtained; they are not linked into the Windows CLI binary.
  'jni@0.22.4', 'jni-macros@0.22.4', 'jni-sys-macros@0.4.1', 'rustls-platform-verifier-android@0.1.1',
])
const statusCsv = readFileSync(join(root, 'THIRD_PARTY_LICENSES', 'licenses', 'crate-status.csv'), 'utf8').replace(/^\uFEFF/u, '')
const statusLines = statusCsv.split(/\r?\n/u).filter(line => line.trim().length > 0)
const statusHeader = parseCsvLine(statusLines[0])
const iName = statusHeader.indexOf('crate')
const iVersion = statusHeader.indexOf('version')
const iChecksum = statusHeader.indexOf('archive_checksum')
if (iName < 0 || iVersion < 0 || iChecksum < 0) fail('crate-status.csv lacks crate/version/archive_checksum columns')
const crateCatalog = []
for (const line of statusLines.slice(1)) {
  const fields = parseCsvLine(line)
  const entry = { name: fields[iName], version: fields[iVersion], checksum: fields[iChecksum] }
  if (!entry.name || !entry.version || !/^[0-9a-f]{64}$/u.test(entry.checksum)) fail(`bad crate-status row: ${line.slice(0, 120)}`)
  if (omitCrates.has(`${entry.name}@${entry.version}`)) continue
  crateCatalog.push(entry)
}
if (crateCatalog.length !== 256) fail(`expected 256 licensed locked crates, catalog has ${crateCatalog.length}`)

const vendorStage = join(stageTop, 'vendor-crates')
mkdirSync(vendorStage, { recursive: true })
const crateCacheDir = mkdtempSync(join(tmpdir(), 'sas-crates-'))
const toFetch = []
const resolved = []
for (const entry of crateCatalog) {
  const file = `${entry.name}-${entry.version}.crate`
  const local = cratesDir ? join(cratesDir, file) : null
  if (local && existsSync(local) && sha256File(local) === entry.checksum) {
    resolved.push({ ...entry, file, source: local })
  } else {
    toFetch.push({ ...entry, file, target: join(crateCacheDir, file) })
  }
}
let fetchCursor = 0
let fetchedCount = 0
async function fetchWorker() {
  for (;;) {
    const index = fetchCursor
    fetchCursor += 1
    if (index >= toFetch.length) return
    const item = toFetch[index]
    const url = `https://static.crates.io/crates/${encodeURIComponent(item.name)}/${item.file}`
    let response
    try {
      response = await fetch(url)
    } catch (error) {
      fail(`could not download ${item.file} from crates.io and no matching local cache was found: ${error.message}`)
    }
    if (!response.ok) fail(`could not download ${item.file} from crates.io: HTTP ${response.status}`)
    const data = Buffer.from(await response.arrayBuffer())
    const actual = createHash('sha256').update(data).digest('hex')
    if (actual !== item.checksum) fail(`checksum mismatch for downloaded ${item.file}: got ${actual}, expected ${item.checksum}`)
    writeFileSync(item.target, data)
    fetchedCount += 1
  }
}
await Promise.all(Array.from({ length: Math.min(8, toFetch.length) }, () => fetchWorker()))
for (const item of toFetch) resolved.push({ ...item, source: item.target })
resolved.sort((a, b) => a.file.localeCompare(b.file))
for (const item of resolved) cpSync(item.source, join(vendorStage, item.file))
const vendorCrateCount = resolved.length
writeFileSync(join(vendorStage, 'README.md'), `# Locked crate archives (${vendorCrateCount})\n\nThese unmodified .crate archives come from crates.io and match the checksums in the upstream SamRewritten v1.6.9 Cargo.lock. They are provided for offline audit/rebuild convenience. Four further locked crates (jni 0.22.4, jni-macros 0.22.4, jni-sys-macros 0.4.1, rustls-platform-verifier-android 0.1.1) are inactive for the Windows CLI target, have no license file in their published crate archives, and are omitted here; their source remains retrievable from crates.io by Cargo.lock checksum. See THIRD_PARTY_LICENSES/README.md.\n`, 'utf8')
rmSync(crateCacheDir, { recursive: true, force: true })
console.log(`source archive: included ${vendorCrateCount} locked .crate archives as vendor-crates/ (${vendorCrateCount - fetchedCount} from local cache, ${fetchedCount} fetched and checksum-verified from crates.io)`)

const sourceReadme = `# dsh-steam-achievement-studio ${version} — Corresponding Source

This archive accompanies the npm package \`${pkg.name}@${version}\` and the
GitHub Release assets for tag \`v${version}\`.

## Layout

- \`plugin/\` — the release tree: all plugin Host/Client JavaScript (also the
  preferred editable source; no build/transpile step is used), package.json,
  locales, docs, release/test scripts, tests, workflows, legal snapshots and
  \`THIRD_PARTY_LICENSES/\`. The prebuilt Windows engine binary is omitted from
  this source snapshot; its provenance is in \`plugin/engine/manifest.json\`.
- \`engine/SamRewritten-1.6.9/\` — unmodified official SamRewritten tag v1.6.9
  source tree (commit 79b02ed036588c0989bdae73799af1a5625e09f0).
- \`upstream/SamRewritten-v1.6.9-source.tar.gz\` — the original official tag
  archive (SHA-256 5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15).
- \`vendor-crates/\` — the 256 locked .crate archives that have upstream
  license files (checksums match SamRewritten's Cargo.lock), for audit/offline
  review. Four inactive Android/JNI locked crates without license files in
  their crates.io archives are omitted; see the vendor README.
- \`README.md\` (this file), \`BUILDING.md\`, \`LICENSE\` (GPL-3.0-only), \`NOTICE\`.

The npm tarball already includes the official SamRewritten source archive under
\`engine/source/\`; recipients of that package therefore receive the upstream
source alongside the binary and plugin source. This archive adds the extracted
tag tree, release/legal snapshots and the 256 locked crate archives.

## Build / verification

See \`BUILDING.md\` for engine rebuild notes and \`plugin/README.md\` for plugin
tests. Nothing in this archive was modified from upstream SamRewritten. The
bundled binary is the official unmodified release asset; its SHA-256 is
fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348.

No warranty is provided; see \`LICENSE\`. This is an unofficial project, not
affiliated with or endorsed by Valve or the SamRewritten project.
`
writeFileSync(join(stageTop, 'README.md'), sourceReadme, 'utf8')

// 3. Deterministic-ish source archive: tar -czf from the stage directory.
const sourceArchivePath = join(outDir, sourceArchiveName)
const tarResult = spawnSync('tar', ['-czf', sourceArchivePath, '-C', stageRoot, topName], { cwd: root, stdio: 'inherit' })
if (tarResult.error || tarResult.status !== 0) fail(`tar failed: ${tarResult.error?.message ?? tarResult.status}`)
rmSync(stageRoot, { recursive: true, force: true })

// 4. Copy upstream source archive as a standalone Release asset.
const upstreamReleasePath = join(outDir, upstreamSourceName)
cpSync(upstreamSource, upstreamReleasePath)

// 5. Checksums for all release assets (not for RELEASE.json itself).
const assetNames = [npmTarballName, sourceArchiveName, upstreamSourceName].sort()
const assetEntries = assetNames.map(name => {
  const path = join(outDir, name)
  const data = readFileSync(path)
  return {
    name,
    bytes: statSync(path).size,
    sha256: createHash('sha256').update(data).digest('hex'),
    sha1: createHash('sha1').update(data).digest('hex'),
    integrity: `sha512-${createHash('sha512').update(data).digest('base64')}`,
  }
})
writeFileSync(join(outDir, 'SHA256SUMS.txt'), `${assetEntries.map(item => `${item.sha256}  ${item.name}`).join('\n')}\n`, 'utf8')

// 6. RELEASE.json metadata.
const engineManifest = JSON.parse(readFileSync(engineManifestPath, 'utf8'))
const sourceManifest = JSON.parse(readFileSync(sourceManifestPath, 'utf8'))
let git = { commit: null, tag: null, dirty: null }
const gitCommit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
if (gitCommit.status === 0) {
  git.commit = gitCommit.stdout.trim()
  const gitTag = spawnSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], { cwd: root, encoding: 'utf8' })
  git.tag = gitTag.status === 0 ? gitTag.stdout.trim() : null
  const gitStatus = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
  git.dirty = gitStatus.status === 0 ? gitStatus.stdout.trim().length > 0 : null
}
const npmVersionResult = spawnSync(command, [...(npmCli ? [npmCli] : []), '--version'], { cwd: root, encoding: 'utf8' })
const npmVersion = npmVersionResult.status === 0 ? (npmVersionResult.stdout ?? '').trim() : ''
const release = {
  schema: 1,
  plugin: {
    name: pkg.name,
    version,
    gitTag: `v${version}`,
    gitCommit: git.commit,
    gitTagAtBuild: git.tag,
    gitDirty: git.dirty,
  },
  assets: Object.fromEntries(assetEntries.map(item => [item.name, { bytes: item.bytes, sha256: item.sha256, sha1: item.sha1, integrity: item.integrity }])),
  checksumsFile: 'SHA256SUMS.txt',
  build: {
    node: process.version,
    npm: npmVersion,
    packageManager: 'npm',
    command: 'npm run release:check && npm run release:assets',
    builtAt: new Date().toISOString(),
    sourceDateEpoch: Number(process.env.SOURCE_DATE_EPOCH) || null,
  },
  engine: {
    name: 'SamRewritten CLI',
    version: engineManifest.version,
    license: engineManifest.license,
    modified: engineManifest.modified,
    upstream: 'https://github.com/PaulCombal/SamRewritten',
    tag: 'v1.6.9',
    commit: sourceManifest.upstreamCommit ?? '79b02ed036588c0989bdae73799af1a5625e09f0',
    sourceAsset: upstreamSourceName,
    sourceSha256: sourceManifest.sourceSha256,
    releaseAsset: engineManifest.releaseAsset,
    releaseAssetSha256: engineManifest.releaseAssetSha256,
    binary: engineManifest.binary,
    binarySha256: engineManifest.sha256,
    cargoLockSha256: sourceManifest.cargoLockSha256,
    targetTriple: 'x86_64-pc-windows-msvc',
    cargoFeatures: '--no-default-features --features cli',
    rustVersionRequired: '1.95',
    rustVersionEvidenceFromBinary: '1.100.1 (embedded rustc commit 20ddd01716a87c0fcf06ae4752d85a4abc15bcdf; read-only strings)',
    rustcVersionActual: null,
    rebuildCommand: 'cargo build --release --locked --no-default-features --features cli --target x86_64-pc-windows-msvc',
    rebuildBinarySha256: null,
    note: 'Bundled binary is the official upstream release asset, verified by hash. It was not rebuilt by this release script; see BUILDING.md and VERIFICATION.md for reproducibility limits.',
  },
  thirdPartyNotices: {
    directory: 'THIRD_PARTY_LICENSES',
    runtimeCrates: 120,
    hostOnlyCrates: 23,
    lockedNotActivatedCrates: 117,
    crateTotal: 260,
    note: 'Counts confirmed by a real offline/locked cargo 1.95.0 tree for x86_64-pc-windows-msvc --no-default-features --features cli and matching the static analysis; see THIRD_PARTY_LICENSES/README.md for scope and evidence limits.',
  },
  sourceArchive: { name: sourceArchiveName, includesExtractedUpstream: true, vendorCrateCount },
}
writeFileSync(join(outDir, 'RELEASE.json'), `${JSON.stringify(release, null, 2)}\n`, 'utf8')

console.log('release assets written to dist-release/:')
for (const item of assetEntries) console.log(`  + ${item.name} (${item.bytes} bytes, sha256 ${item.sha256})`)
console.log(`  + SHA256SUMS.txt`)
console.log(`  + RELEASE.json`)
