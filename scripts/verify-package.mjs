// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Dependency-free release verification for dsh-steam-achievement-studio.
 *
 *   node scripts/verify-package.mjs
 *
 * Runs in a fresh checkout/CI without installing anything. It checks the
 * manifest, shipped files, DSH metadata/detail docs, licensing/source-offer
 * artifacts, market index and basic repository hygiene of shipped files.
 * It does not publish anything and makes no network or Steam calls.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const passed = []

function check(name, condition, detail = '') {
  if (condition) passed.push(name)
  else errors.push(detail === '' ? name : `${name} — ${detail}`)
}
function read(relativePath) {
  return readFileSync(join(root, relativePath), 'utf8')
}
function buffer(relativePath) {
  return readFileSync(join(root, relativePath))
}
function exists(relativePath) {
  return existsSync(join(root, relativePath))
}
function sha256(relativePath) {
  return createHash('sha256').update(buffer(relativePath)).digest('hex')
}
function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}
function walkRelative(dir) {
  return walk(join(root, dir)).map(file => relative(root, file).replaceAll('\\', '/'))
}

const pkg = JSON.parse(read('package.json'))
const patch = read('cordis.patch.yml')
const NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/u
const GPL_SHA256 = '31839a82d5d1c53a482888783692cba6ddab56739e7f109b8e27a14522ded3a5'
const UPSTREAM_SHA256 = '5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15'
const ENGINE_SHA256 = 'fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348'

// ── Manifest / release metadata ────────────────────────────────────────────
check('package name is dsh-steam-achievement-studio', pkg.name === 'dsh-steam-achievement-studio', String(pkg.name))
check('package name is a valid npm name', NAME.test(pkg.name), pkg.name)
check('version is exact SemVer', SEMVER.test(pkg.version), pkg.version)
check('release version is 0.5.0', pkg.version === '0.5.0', String(pkg.version))
const changelog = read('CHANGELOG.md')
const changelogVersion = changelog.match(/^##\s+([0-9]+\.[0-9]+\.[0-9]+)/mu)?.[1]
check('CHANGELOG starts at the package version', changelogVersion === pkg.version, `${changelogVersion} != ${pkg.version}`)
check('package is not private', pkg.private !== true)
check('license is GPL-3.0-only', pkg.license === 'GPL-3.0-only', String(pkg.license))
check('description is present and substantial', typeof pkg.description === 'string' && pkg.description.length >= 80)
check('author is declared', typeof pkg.author === 'string' && pkg.author.length > 0)
check('keywords include dsh-plugin', Array.isArray(pkg.keywords) && pkg.keywords.includes('dsh-plugin'))
const expectedRepo = 'https://github.com/yasaxiwind/dsh-steam-achievement-studio'
check('repository points at the release repository', pkg.repository?.url === `git+${expectedRepo}.git`, String(pkg.repository?.url))
check('homepage points at the release repository', pkg.homepage === `${expectedRepo}#readme`, String(pkg.homepage))
check('bugs URL points at the release repository', pkg.bugs?.url === `${expectedRepo}/issues`, String(pkg.bugs?.url))
check('type is module', pkg.type === 'module')
check('DSH engine range declared', typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.length > 0, String(pkg.engines?.dsh))
check('Node engine range declared', typeof pkg.engines?.node === 'string' && pkg.engines.node.length > 0)
check('publish access is public', pkg.publishConfig?.access === 'public')
check('no runtime dependencies are required', pkg.dependencies === undefined || Object.keys(pkg.dependencies).length === 0)
check('test devDependencies are pinned', pkg.devDependencies?.react === '18.3.1' && pkg.devDependencies?.['react-dom'] === '18.3.1' && typeof pkg.devDependencies?.jsdom === 'string')
for (const script of ['test', 'test:syntax', 'verify:package', 'release:check', 'market:build', 'legal:build', 'release:assets']) {
  check(`npm script ${script} is declared`, typeof pkg.scripts?.[script] === 'string' && pkg.scripts[script].length > 0)
}
for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
  check(`no ${hook} lifecycle script`, pkg.scripts?.[hook] === undefined)
}
check('README installs this version', /dsh plugin add dsh-steam-achievement-studio@0\.5\.0/u.test(read('README.md')))
check('Chinese README installs this version', /dsh plugin add dsh-steam-achievement-studio@0\.5\.0/u.test(read('README.zh.md')))

// ── Files whitelist and required shipped files ─────────────────────────────
const shipped = pkg.files ?? []
const requiredFiles = [
  'index.js', 'client.js', 'engine-bridge.mjs', 'manual-service.mjs', 'store.mjs',
  'engine/win32-x64/samrewritten-cli.exe', 'engine/manifest.json',
  'engine/source/SamRewritten-v1.6.9-source.tar.gz', 'engine/source/SOURCE_MANIFEST.json',
  'cordis.patch.yml', 'locale/en.json', 'locale/zh.json',
  'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'icon.svg',
  'README.md', 'README.zh.md', 'BUILDING.md', 'CHANGELOG.md', 'SECURITY.md', 'RELEASE.md', 'VERIFICATION.md',
  'LICENSE', 'NOTICE', 'THIRD_PARTY_LICENSES/README.md', 'legal/legal.json', 'market/index.json', 'market/README.md',
]
for (const file of requiredFiles) check(`${file} exists`, exists(file))
for (const entry of ['index.js', 'client.js', 'engine-bridge.mjs', 'manual-service.mjs', 'store.mjs', 'engine/win32-x64/samrewritten-cli.exe', 'engine/manifest.json', 'engine/source', 'cordis.patch.yml', 'locale/*.json', 'docs', 'legal', 'THIRD_PARTY_LICENSES', 'market', 'icon.svg', 'README.md', 'README.zh.md', 'BUILDING.md', 'CHANGELOG.md', 'SECURITY.md', 'RELEASE.md', 'VERIFICATION.md', 'LICENSE', 'NOTICE']) {
  check(`files includes ${entry}`, shipped.includes(entry), shipped.join(', '))
}
check('files does not ship tests/scripts/workflows/research', !shipped.some(entry => /^(test|scripts|\.github|research|dist|dist-release)/u.test(entry)), shipped.join(', '))
check('files does not ship node_modules or tarballs', !shipped.some(entry => /node_modules|\.tgz$/u.test(entry)))
const packlist = requiredFiles.every(file => exists(file))
check('all required shipped files exist', packlist)

// ── Exports / bundle / Client manifest ──────────────────────────────────────
for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
  if (target.includes('*')) continue
  const targetPath = target.replace(/^\.\//u, '')
  check(`export ${subpath} points at ${targetPath}`, exists(targetPath))
}
check('dsh.bundle.patch is declared', pkg.dsh?.bundle?.patch === './cordis.patch.yml')
check('patch references the package name', patch.includes(pkg.name), pkg.name)
check('patch inserts the steam-achievement-studio id', /id:\s*steam-achievement-studio/u.test(patch))
check('patch does not use a local alias', !patch.includes('@local/'))
check('Host export name matches patch id', /export const name\s*=\s*['"]steam-achievement-studio['"]/u.test(read('index.js')))
check('client platform is web', pkg.dsh?.client?.platform === 'web', String(pkg.dsh?.client?.platform))
check('client loads immediately', pkg.dsh?.client?.immediately === true)
const injects = pkg.dsh?.client?.inject ?? []
check('client injects expected DSH modules', JSON.stringify(injects) === JSON.stringify([
  '@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-sidebar',
]), injects.join(', '))
const client = read('client.js')
check('client uses window.__ModuleLoader__.load', client.includes('window.__ModuleLoader__.load'))
check('client registers import and source component', client.includes("const SLOT_ID = 'steam-achievements'") && client.includes('function SteamPage'))
check('client contains About & licenses trigger', client.includes("t('legal.open')") && client.includes('LegalDialog'))
const index = read('index.js')
check('Host registers legal route', index.includes("'/api/steam-achievements/legal'"))
check('Host contains no Agent tool registration', !/\b(registerTool|defineTool|ctx\.tools|tools\.register|agentTools)\b/u.test(index))
check('Host contains no timers for automatic writes', !/\bsetInterval\s*\(|setTimeout\s*\([^)]*(?:apply|unlock|lock|restore)/u.test(index))

// ── Locales, meta details, docs and SVGs ───────────────────────────────────
const localeFiles = readdirSync(join(root, 'locale')).filter(name => name.endsWith('.json'))
check('English and Chinese locales exist', localeFiles.includes('en.json') && localeFiles.includes('zh.json'), localeFiles.join(', '))
const localeObjects = {}
for (const file of localeFiles) {
  const raw = buffer(join('locale', file))
  check(`${file} is UTF-8 without BOM`, !(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf))
  let locale
  try { locale = JSON.parse(raw.toString('utf8')) } catch (error) { check(`${file} parses as JSON`, false, error.message); continue }
  localeObjects[file] = locale
  check(`${file} has meta.title`, typeof locale.meta?.title === 'string' && locale.meta.title.length > 0)
  check(`${file} has meta.description`, typeof locale.meta?.description === 'string' && locale.meta.description.length >= 80)
  check(`${file} has meta.detail`, typeof locale.meta?.detail === 'string' && locale.meta.detail.length > 0, String(locale.meta?.detail))
  const detailPath = locale.meta?.detail
  if (typeof detailPath === 'string') {
    check(`${file} detail document exists`, exists(detailPath), detailPath)
    if (exists(detailPath)) {
      const doc = read(detailPath).replace(/\r\n/gu, '\n').trim()
      const lines = doc.split('\n').filter(line => line.trim().length > 0)
      check(`${file} detail document is exactly one image line`, lines.length === 1 && /^!\[[^\]]+\]\(preview\.svg\)$/u.test(lines[0]), doc.slice(0, 160))
      check(`${file} detail document references preview.svg`, doc.includes('(preview.svg)'))
    }
  }
}
check('English detail uses docs/DETAIL.md', localeObjects['en.json']?.meta?.detail === 'docs/DETAIL.md')
check('Chinese detail uses docs/DETAIL.zh.md', localeObjects['zh.json']?.meta?.detail === 'docs/DETAIL.zh.md')
check('client has matching Chinese/English legal UI labels', /'legal\.open': '关于与开源许可'/u.test(client) && /'legal\.open': 'About & licenses'/u.test(client) && /'legal\.title':/u.test(client))
const preview = read('docs/preview.svg')
check('preview.svg is SVG 640x300', /^<svg[^>]*\bwidth="640"[^>]*\bheight="300"[^>]*\bviewBox="0 0 640 300"/u.test(preview.trimStart()))
check('preview.svg is self-contained (no scripts/styles/text/foreignObject/image)', !/<(script|style|text|foreignObject|image)\b/iu.test(preview) && !/\son[a-z]+\s*=/iu.test(preview) && !/href="(?:https?:)?\/\//iu.test(preview))
check('preview.svg is under 1 MiB', statSync(join(root, 'docs', 'preview.svg')).size <= 1024 * 1024)
check('preview.svg has accessible label', /role="img"/u.test(preview) && /aria-label="[^"]+"/u.test(preview))
const icon = read('icon.svg')
check('icon.svg is an SVG', icon.trimStart().startsWith('<svg'))
check('icon.svg has no scripts/styles/text', !/<(script|style|text|foreignObject)\b/iu.test(icon) && !/\son[a-z]+\s*=/iu.test(icon))
check('icon.svg is under 256 KiB', statSync(join(root, 'icon.svg')).size <= 256 * 1024)

// ── License, notices, engine source and legal snapshot ─────────────────────
check('LICENSE is the unmodified GPL-3.0-only text', sha256('LICENSE') === GPL_SHA256, sha256('LICENSE'))
check('LICENSE contains GPLv3 heading', /GNU GENERAL PUBLIC LICENSE/u.test(read('LICENSE')) && /Version 3, 29 June 2007/u.test(read('LICENSE')))
const notice = read('NOTICE')
check('NOTICE names GPL-3.0-only', notice.includes('GPL-3.0-only'))
check('NOTICE identifies SamRewritten and unmodified engine', notice.includes('SamRewritten') && /unmodified/iu.test(notice))
check('NOTICE disclaims affiliation', /not affiliated/iu.test(notice) && /not endorsed/iu.test(notice))
check('NOTICE includes corresponding source location', /Corresponding Source/iu.test(notice) && notice.includes('engine/source/SamRewritten-v1.6.9-source.tar.gz'))
check('NOTICE source wording distinguishes the npm package from the Release source archive', /Tests, release scripts, package\s+metadata\/lockfile and the complete release-tree snapshot are included in the\s+public repository at tag v0\.5\.0 and in the GitHub Release source archive/u.test(notice))
check('NOTICE has no draft/placeholders', !/being prepared|not yet a public distribution|PLACEHOLDER|TODO/iu.test(notice))
for (const f of ['LICENSE', 'NOTICE', 'THIRD_PARTY_LICENSES/README.md', 'README.md', 'README.zh.md', 'BUILDING.md', 'CHANGELOG.md', 'SECURITY.md', 'RELEASE.md', 'VERIFICATION.md', 'docs/OPERATIONS.md']) {
  check(`${f} exists for license/release docs`, exists(f))
}
const engineManifest = JSON.parse(read('engine/manifest.json'))
check('engine manifest version is 1.6.9', engineManifest.version === '1.6.9')
check('engine manifest license is GPL-3.0-only', engineManifest.license === 'GPL-3.0-only')
check('engine manifest says unmodified', engineManifest.modified === false)
check('engine manifest binary hash matches executable', sha256(join('engine', engineManifest.binary)) === engineManifest.sha256, sha256(join('engine', engineManifest.binary)))
check('bundled engine hash is the expected official binary', engineManifest.sha256 === ENGINE_SHA256, String(engineManifest.sha256))
check('engine manifest upstream is SamRewritten', engineManifest.upstream === 'https://github.com/PaulCombal/SamRewritten')
const sourceManifest = JSON.parse(read('engine/source/SOURCE_MANIFEST.json'))
const upstreamRel = `engine/source/${sourceManifest.sourceAsset}`
check('upstream source asset exists', exists(upstreamRel))
check('upstream source hash matches manifest', exists(upstreamRel) && sha256(upstreamRel) === sourceManifest.sourceSha256, exists(upstreamRel) ? sha256(upstreamRel) : 'missing')
check('upstream source hash is the expected official tag archive', sourceManifest.sourceSha256 === UPSTREAM_SHA256, String(sourceManifest.sourceSha256))
check('upstream source commit is v1.6.9 tag commit', sourceManifest.upstreamCommit === '79b02ed036588c0989bdae73799af1a5625e09f0', String(sourceManifest.upstreamCommit))
check('upstream source is unmodified', sourceManifest.modified === false)
check('source manifest license file hash matches plugin LICENSE', sourceManifest.licenseFileSha256 === GPL_SHA256)
let tarFiles = 0
let tarTopOk = false
if (exists(upstreamRel)) {
  try {
    const tar = gunzipSync(buffer(upstreamRel))
    for (let offset = 0; offset + 512 <= tar.length;) {
      const header = tar.subarray(offset, offset + 512)
      if (header.every(byte => byte === 0)) break
      const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/u, '')
      if (!tarTopOk && name.startsWith('SamRewritten-1.6.9/')) tarTopOk = true
      const sizeText = header.subarray(124, 136).toString('ascii').replace(/\0.*$/u, '').trim()
      const size = parseInt(sizeText || '0', 8)
      const type = String.fromCharCode(header[156] || 48)
      if (type === '0' || type === '\0') tarFiles += 1
      offset += 512 + Math.ceil(size / 512) * 512
    }
    check('upstream source archive is the v1.6.9 tag tree (192 files)', tarTopOk && tarFiles === sourceManifest.sourceFileCount && tarFiles === 192, `${tarFiles} files`)
  } catch (error) {
    check('upstream source archive is a readable tar.gz', false, error.message)
  }
}

// Third-party notice bundle
check('third-party notice README exists', exists('THIRD_PARTY_LICENSES/README.md'))
const thirdPartyReadme = read('THIRD_PARTY_LICENSES/README.md')
check('third-party README identifies GPL-3.0-only and crate scope', /GPL-3\.0-only/u.test(thirdPartyReadme) && /Cargo\.lock/u.test(thirdPartyReadme) && /260/u.test(thirdPartyReadme))
check('third-party README names the upstream source archive', thirdPartyReadme.includes('SamRewritten-v1.6.9-source.tar.gz'))
check('third-party README does not claim legal advice/completion', /not legal advice/iu.test(thirdPartyReadme))
check('third-party GPL copy exists and matches', exists('THIRD_PARTY_LICENSES/licenses/upstream/GPL-3.0-only.txt') && sha256('THIRD_PARTY_LICENSES/licenses/upstream/GPL-3.0-only.txt') === GPL_SHA256)
for (const f of ['THIRD_PARTY_LICENSES/licenses/crate-status.csv', 'THIRD_PARTY_LICENSES/licenses/license-file-manifest.csv', 'THIRD_PARTY_LICENSES/licenses/runtime-file-list.txt', 'THIRD_PARTY_LICENSES/licenses/host-only-file-list.txt']) {
  check(`third-party inventory ${f} exists`, exists(f))
}
const crateStatusPath = 'THIRD_PARTY_LICENSES/licenses/crate-status.csv'
let crateStatusRows = 0
if (exists(crateStatusPath)) {
  const rows = read(crateStatusPath).trim().split(/\r?\n/u)
  crateStatusRows = Math.max(0, rows.length - 1)
  check('crate status inventory covers 260 locked crates', crateStatusRows === 260, String(crateStatusRows))
}
const cratesDir = join(root, 'THIRD_PARTY_LICENSES', 'licenses', 'crates')
const crateDirs = existsSync(cratesDir) ? readdirSync(cratesDir, { withFileTypes: true }).filter(d => d.isDirectory()).length : 0
check('license texts for locked crates are bundled', crateDirs >= 256, String(crateDirs))
const spdxDir = join(root, 'THIRD_PARTY_LICENSES', 'licenses', 'SPDX')
const spdxFiles = existsSync(spdxDir) ? readdirSync(spdxDir).filter(name => name.endsWith('.txt')).length : 0
check('SPDX standard license texts are bundled', spdxFiles >= 8, String(spdxFiles))
check('Rust toolchain notice directory is bundled', exists('THIRD_PARTY_LICENSES/licenses/rust-toolchain') && walkRelative('THIRD_PARTY_LICENSES/licenses/rust-toolchain').length > 0)
check('third-party checksum manifest exists', exists('THIRD_PARTY_LICENSES/SHA256SUMS.txt'))
if (exists('THIRD_PARTY_LICENSES/SHA256SUMS.txt')) {
  const lines = read('THIRD_PARTY_LICENSES/SHA256SUMS.txt').trim().split(/\r?\n/u).filter(Boolean)
  let bad = []
  for (const line of lines) {
    const match = line.match(/^([0-9a-f]{64})  (.+)$/u)
    if (!match) { bad.push(line); continue }
    const rel = match[2]
    const full = resolve(root, 'THIRD_PARTY_LICENSES', rel)
    if (!full.startsWith(resolve(root, 'THIRD_PARTY_LICENSES') + sep) || !existsSync(full) || sha256File(full) !== match[1]) bad.push(rel)
  }
  check('third-party checksum manifest entries all verify', lines.length >= 200 && bad.length === 0, `${lines.length} lines, bad: ${bad.slice(0, 3).join('; ')}`)
}
// Legal snapshot must be exactly reproducible from root docs.
const legal = JSON.parse(read('legal/legal.json'))
check('legal snapshot program name/version/license', legal.program?.name === pkg.name && legal.program?.version === pkg.version && legal.program?.license === 'GPL-3.0-only')
check('legal snapshot includes copyright', typeof legal.program?.copyright === 'string' && legal.program.copyright.includes('2026'))
check('legal snapshot source URLs use release tag', legal.source?.repository === expectedRepo && legal.source?.tag === `v${pkg.version}` && legal.source?.releaseUrl === `${expectedRepo}/releases/tag/v${pkg.version}`)
check('legal snapshot source note distinguishes package files from tests/scripts in the Release source archive', /This package includes the editable plugin Host\/Client JavaScript/u.test(legal.source?.pluginSource ?? '') && /Tests, release scripts, package metadata and the complete release-tree snapshot are in the tagged public repository/u.test(legal.source?.pluginSource ?? ''))
check('legal snapshot notice matches NOTICE', legal.documents?.notice === notice.replace(/\r\n/gu, '\n').trimEnd())
check('legal snapshot GPL matches LICENSE', legal.documents?.gpl === read('LICENSE').replace(/\r\n/gu, '\n').trimEnd())
check('legal snapshot third-party matches README', legal.documents?.thirdParty === thirdPartyReadme.replace(/\r\n/gu, '\n').trimEnd())
check('legal snapshot has no placeholder text', !/PLACEHOLDER|will be generated here/iu.test(read('legal/legal.json')))

// Market index
const market = JSON.parse(read('market/index.json'))
const entry = market.plugins?.[0]
check('market index format is 1', market.format === 1)
check('market entry name matches package', entry?.name === pkg.name)
check('market index version matches package', entry?.versions?.[0]?.version === pkg.version, String(entry?.versions?.[0]?.version))
check('market entry repository matches package', entry?.repository?.url === expectedRepo, String(entry?.repository?.url))
check('market entry homepage matches package', entry?.homepage === pkg.homepage)
check('market entry icon is inline SVG data URL', typeof entry?.icon === 'string' && entry.icon.startsWith('data:image/svg+xml;base64,'))
check('market entry has en+zh title and description', typeof entry?.title?.en === 'string' && typeof entry?.title?.zh === 'string' && typeof entry?.description?.en === 'string' && typeof entry?.description?.zh === 'string')

// ── Shipped-file hygiene scan ───────────────────────────────────────────────
const shippedTextExt = /\.(?:js|mjs|json|yml|yaml|md|svg|txt|csv|tsv|html)$/iu
const shippedFiles = [
  ...shipped.filter(entry => !entry.includes('*') && !entry.includes('/') && exists(entry)).filter(file => statSync(join(root, file)).isFile()),
  ...walkRelative('locale'), ...walkRelative('docs'), ...walkRelative('legal'), ...walkRelative('market'),
  ...walkRelative('engine/source').filter(f => /\.(json|txt|md)$/iu.test(f)),
  ...walkRelative('THIRD_PARTY_LICENSES'),
]
const uniqueShippedFiles = [...new Set(shippedFiles)].filter(file => {
  if (!exists(file)) return false
  const base = file.split('/').pop()
  return shippedTextExt.test(file) || /^(?:LICEN[CS]E|COPYING|COPYRIGHT|NOTICE|AUTHORS|README|UNLICENSE|PATENTS)/iu.test(base)
})
const forbiddenNeedles = [
  ['local Windows user path', /[CD]:\\\\?Users\\\\?Thunder|D:[\\/]+Thunder/iu],
  ['npm token-like string', /\bnpm_[A-Za-z0-9]{20,}\b/u],
  ['GitHub token-like string', /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/u],
  ['OpenAI-like secret', /\bsk-[A-Za-z0-9]{20,}\b/u],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/u],
]
const hygieneHits = []
for (const file of uniqueShippedFiles) {
  const text = read(file)
  for (const [label, pattern] of forbiddenNeedles) {
    if (pattern.test(text)) hygieneHits.push(`${file}: ${label}`)
  }
}
check('shipped text files contain no local user paths or secret-like tokens', hygieneHits.length === 0, hygieneHits.slice(0, 5).join('; '))
check('shipped files contain no tests/scripts/workflows path', !uniqueShippedFiles.some(file => /^(?:test|scripts|\.github|research|dist-release)\//u.test(file)))
check('shipped file count is substantial and license set is present', uniqueShippedFiles.length > 300, String(uniqueShippedFiles.length))

// ── Sources/readme assertions ───────────────────────────────────────────────
const readme = read('README.md')
check('README links GPL-3.0-only license', readme.includes('GPL-3.0-only') && readme.includes('LICENSE'))
check('README links third-party notices', readme.includes('THIRD_PARTY_LICENSES'))
check('README explains bundled source', readme.includes('engine/source/SamRewritten-v1.6.9-source.tar.gz'))
check('README links preview illustration', readme.includes('docs/preview.svg'))
check('README states manual-only/no agent tools', /manual-only|manual only/iu.test(readme) && /no agent tools|no Agent/iu.test(readme))
check('README mentions Steam risk', /risk|Subscriber Agreement/iu.test(readme))
check('README mentions About & licenses dialog', /About|licenses/iu.test(readme) && /GPL-3\.0-only/u.test(readme))
const verification = read('VERIFICATION.md')
check('VERIFICATION.md records 0.5.0 checks', verification.includes('0.5.0') && /P1.*58|58.*P1/isu.test(verification) && /66/u.test(verification))
check('VERIFICATION.md states real writes were manual/not automated', /manual/iu.test(verification) && /FakeBridge|fake bridge|fake engine\s+bridges?/iu.test(verification))
const releaseDoc = read('RELEASE.md')
check('RELEASE.md documents npm/GitHub/market steps', /npm publish/u.test(releaseDoc) && /gh release create|GitHub Release/iu.test(releaseDoc) && /awesome-dsh-plugin/u.test(releaseDoc))
check('RELEASE.md marks publish actions and source assets', /publish/iu.test(releaseDoc) && releaseDoc.includes('dsh-steam-achievement-studio-0.5.0-source.tar.gz') && releaseDoc.includes('v0.5.0'))
const building = read('BUILDING.md')
check('BUILDING.md documents engine rebuild command', building.includes('cargo build --release --locked --no-default-features --features cli --target x86_64-pc-windows-msvc'))
check('BUILDING.md is honest about no rebuild', /did not rebuild|not rebuilt/iu.test(building))

if (errors.length > 0) {
  console.error(`package verification failed (${errors.length}):`)
  for (const error of errors) console.error(`  x ${error}`)
  process.exit(1)
}
console.log(`package verification passed (${passed.length} checks)`)
if (process.argv.includes('--verbose')) for (const name of passed) console.log(`  + ${name}`)
console.log(`  shipped text files scanned: ${uniqueShippedFiles.length}; crates with bundled notices: ${crateDirs}; locked crates inventoried: ${crateStatusRows}`)
