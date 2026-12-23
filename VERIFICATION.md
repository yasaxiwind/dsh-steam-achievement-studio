# Verification record — dsh-steam-achievement-studio 0.5.0

Last updated: 2026-12-23 (release preparation; no public publish performed).
This record describes checks actually run for `0.5.0`. It is sanitized: no real
Steam account data, backups, tokens or local user paths are included.

## Summary

| Check | Result |
|---|---|
| `npm run test:syntax` (`node --check` on 5 runtime JS/MJS files) | **passed (5/5)** |
| Backend tests (`node --test test/backend/*.test.mjs`) | **129/129 passed** — P1 58 + P2 66 + legal host/static 5 |
| UI: `test/ui/dom-test.mjs` (jsdom + Fake fetch) | **6/6 scenarios passed** |
| UI: `test/ui/legal-dom-test.mjs` (About & licenses) | **5/5 scenarios passed** |
| UI: `test/ui/ssr-smoke.mjs` (ReactDOMServer initial render) | **2/2 checks passed** |
| `npm test` total | **exit 0** |
| `npm run verify:package` | **passed (208 checks)** — manifest, files, locale/detail docs, legal snapshot, notices, source hashes, hygiene scan |
| `npm run release:check` | **passed** (tests + verify:package + market snapshot + legal snapshot up to date) |
| `npm pack --dry-run` / `npm pack` | passed; expected file whitelist only |
| `npm run release:assets` | passed; creates npm tarball, source archive, upstream source asset, `SHA256SUMS.txt`, `RELEASE.json` under ignored `dist-release/` |
| Real Cargo metadata/tree (offline/locked, Rust 1.95.0) | **passed** (see below) |
| Real Steam writes during release prep | **none** — no unlock/relock/restore/import executed by automation |

Environment: Windows x64, Node `v24.21.0`, npm `11.19.0`, git `2.56.1.windows.1`,
DSH `0.3.0-rc.4` from earlier live testing, upstream SamRewritten `v1.6.9`.
Test devDependencies are pinned in `package.json` (`react 18.3.1`,
`react-dom 18.3.1`, `jsdom 31.3.0`) and are test-only; no runtime dependencies
are installed or shipped. `test/`, `scripts/`, `.github/`, devDependencies and
build outputs are outside the npm `files` whitelist.

## Automated tests (self-contained, offline)

All tests live under `test/` in this repository and run from a clean checkout
with only `npm ci --ignore-scripts`. They use synthetic fixtures, fake engine
bridges, temporary directories and a Fake `fetch` — **never** the real Steam
CLI, real plugin routes, real backups or a real browser session.

### Backend (129 tests)

- **P1 regression tests (58)**: engine bridge safety/arg construction, store,
  confirmations/tokens, apply/backup/read-back semantics, routes and validation,
  read-only lists/backups/history.
- **P2 tests (66)**: explicit-ID batching (50 per batch, 201/5000 boundaries),
  danger-zone typed phrase (`UNLOCK/LOCK <appId>`) strict Host validation and
  fresh live-list preflight with no engine all-commands, batch failure modes
  and `skipped: not-executed`, pre-write snapshot re-filtering (L-3),
  backup content export/import validation and isolation, imported-backup restore
  path in fake mode, status `dataDir`, request body/error mappings, static
  no-agent/no-automation/no-all-command checks.
- **Legal dialog host/static tests (5)**: new read-only
  `GET /api/steam-achievements/legal` returns the bundled `legal/legal.json`
  without accepting query input or writing files; missing/invalid file maps to
  safe error; static assertions keep 223 symmetric zh/en dictionary keys, GET-only
  method, no links/navigation, and the existing security pattern narrows
  `node:fs` use in `index.js` to the read-only legal snapshot.

### UI (jsdom + React 18 + Fake fetch; no real DSH page)

- `test/ui/dom-test.mjs` **6/6**: read-only mount/filter/rare/protected/select
  current/settings/time/status; selected unlock with Cancel/Escape sending no
  POST and Cancel initial focus; selected relock and live-preview mismatch
  second review (no apply before final confirm); danger-zone disabled phrase,
  exact typed phrase, read-only live preflight, review then apply, explicit-ID
  request body only; manual backup/export download/invalid import notice/valid
  import/restore confirmation; P2 history labels and skipped reasons.
- `test/ui/legal-dom-test.mjs` **5/5**: footer opens About & licenses with a
  single GET `/legal` and no POST; loading → ready metadata and three tabs
  (summary / full GPL-3.0-only / third-party) with plain-text notices; error and
  retry; works when Steam status/apps endpoints fail, closes settings, never
  stacks over another modal; English locale rendering and symmetric runtime
  dictionaries; closing while loading aborts/ignores late response.
- `test/ui/ssr-smoke.mjs` **2/2**: client module registers sidebar + main
  slots and exposes zh/en dictionaries; initial server render has no React
  warnings.

Real write behavior (actual unlock/relock/restore against a live Steam account)
is not automated here. P2 functional behavior was verified manually by the
maintainer in the local DSH/Steam environment, and P2 manual verification was
reported successful; release preparation itself performed no real writes.

## Engine, source and license verification

### Bundled binary and upstream source

- `engine/win32-x64/samrewritten-cli.exe`: 7,304,704 bytes; SHA-256
  `fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348`; matches
  `engine/manifest.json` (`version 1.6.9`, `modified:false`,
  `license:GPL-3.0-only`, release asset SHA-256
  `79be7473b673015b418c3b00bb8762053db5ffdd25db4df905dbe08be36aa854`).
- `engine/source/SamRewritten-v1.6.9-source.tar.gz`: unmodified official tag
  archive, 1,828,380 bytes, SHA-256
  `5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15`; tar scan
  confirms top-level `SamRewritten-1.6.9/` and 192 files. Tag commit
  `79b02ed036588c0989bdae73799af1a5625e09f0`.
- `verify:package` repeats the binary/upstream SHA-256 and tar checks; release
  assets are built from the final release tree and checksummed. Final asset
  hashes live in `dist-release/RELEASE.json` and `SHA256SUMS.txt` (not embedded
  inside the archives to avoid self-reference).

### Real Cargo dependency-tree check

A portable official Rust **1.95.0** toolchain (installed outside the plugin,
under `research/license-final/toolchain`, not system-wide) was used read-only
against the unmodified upstream tag tree with the upstream lockfile:

```text
rustc 1.95.0 (59807616e 2026-04-14) / cargo 1.95.0 (f2d3ce0bd 2026-03-21)
cargo fetch --locked --target x86_64-pc-windows-msvc
cargo metadata --offline ...
cargo tree --offline --locked --target x86_64-pc-windows-msvc \
  --no-default-features --features cli -e normal,build \
  --prefix none --no-dedupe --format "{p}|{l}|{r}"
```

All exited 0; `Cargo.lock` stayed unchanged (SHA-256
`06570b60a5b0a2cf0221e82931d54978612b246fdee3bd485ac523dc79188488`). Results:
144 unique packages including root SamRewritten = **143 registry crates**:
**120 runtime**, build-host scope 26 (3 shared with runtime: `cfg-if 1.0.4`,
`serde 1.0.228`, `serde_core 1.0.228`; **23 host-only**), and **117 locked but
inactive**. This matched the earlier static classification package-for-package
with zero differences; Cargo metadata vs tree license declarations had zero
mismatches. `aws-lc-sys 0.41.0` (via `aws-lc-rs 1.17.0`) and `rustls 0.23.40`
are confirmed runtime. `ring`, `quinn`, `r-efi`, `webpki-root-certs`, `jni`,
`jni-macros`, `jni-sys-macros` and `rustls-platform-verifier-android` are not in
the Windows CLI tree. This was metadata/tree verification only: **no Rust/C
compile, link, MSVC or NASM build was performed**; it was run under 1.95.0, not
1.100.1.

### Rust toolchain evidence

Read-only byte scan of the official executable found 201 occurrences of rustc
commit `20ddd01716a87c0fcf06ae4752d85a4abc15bcdf` (Rust tag **1.100.1**) plus
`/rustc/<hash>/library/{alloc,core,std,panic_unwind}` and `rustc-demangle-0.1.28`
paths. The upstream `rust-version = "1.95"` is an MSRV, not proof that the
official release was built with 1.95.0. Official Rust 1.100.1 developer
documentation components were downloaded and hash-checked against the official
channel manifest; `COPYRIGHT.html` (14,304,607 bytes, SHA-256 `d5a611d3…e4b`)
and `COPYRIGHT-library.html` (1,512,515 bytes, SHA-256 `62655634…799`), cargo
notices and Rust license texts are bundled under `THIRD_PARTY_LICENSES/`.
`rustc-demangle-0.1.28.crate` (SHA-256
`b74b56ffa8bb2830709a538c2cbcae9aa062db0d2a42563bfb09bdaae44020eb`) matched
Rust 1.100.1's `Cargo.lock`; its original LICENSE-APACHE/LICENSE-MIT/README are
bundled. Remaining review limits: `compiler_builtins` was not separately
identified in the generated HTML/lock/exe strings; the official binary was not
rebuilt with MSVC/Rust 1.100.1; Cargo tree was not re-run under 1.100.1.

### License/notice bundle checks

- `LICENSE` is the unmodified GPL-3.0-only text, SHA-256
  `31839a82d5d1c53a482888783692cba6ddab56739e7f109b8e27a14522ded3a5`; `NOTICE` is
  finalized and includes corresponding-source locations, upstream attribution,
  copyright, warranty and non-affiliation statements.
- `THIRD_PARTY_LICENSES/` includes the upstream GPL copy, 256 crate notice
  directories with 471 original notice files (all 120 runtime + 23 host-only
  crates covered; 113 inactive crates with upstream notices also included),
  final runtime/host/inactive manifests, real Cargo tree evidence, Rust
  1.100.1 notices and demangle originals, and aws-lc-sys upstream extras
  (s2n-bignum and jitterentropy LICENSE files recovered from the matching
  upstream aws-lc commit; test-only googletest/wycheproof notices marked
  not-compiled). `THIRD_PARTY_LICENSES/SHA256SUMS.txt` checksums every file in
  the directory and is verified by `verify:package`.
- Four inactive Android/JNI-related locked crates (`jni 0.22.4`,
  `jni-macros 0.22.4`, `jni-sys-macros 0.4.1`,
  `rustls-platform-verifier-android 0.1.1`) lack original license files in
  their crates.io archives; they are not linked into the Windows CLI binary and
  are recorded without false "verified" status. They are omitted from the
  vendor-crates source bundle until notices are obtained.
- Open review points are documented in `THIRD_PARTY_LICENSES/README.md`,
  `BUILDING.md` and the research license reports: compiler_builtins/standard
  library notice coverage; aws-lc `mlkem-native`/`mldsa-native`, historical
  contributions and prebuilt-nasm object coverage; absence of an independent
  MSVC rebuild; legal review of GPL obligations for combined distribution.
  This release preparation is engineering evidence, not a legal opinion or a
  claim of "fully compliant".

## Live/real-environment status

- No real unlock/relock/restore/import or backup POST was executed during
  release preparation or its tests. Real gameplay/account data was not used in
  the repository or in synthetic fixtures.
- P2 live read-only UI probing (before this release-prep, archived in the
  research workspace) confirmed the real page loaded and read-only paths
  worked with zero POSTs. After adding the About & licenses dialog in 0.5.0,
  the UI is verified through the isolated React/jsdom tests and backend route
  tests; **the current release candidate's real DSH UI rendering (including the
  About dialog, icon, light/dark themes and packaged tarball in a clean DSH
  profile) remains for the owner's manual review/installation smoke**, as
  documented in `RELEASE.md`. No claim of real-device visual verification is
  made here beyond what the owner performs.

## What is intentionally not done in this repository's checks

- No `npm publish`, `git push`, GitHub repository creation, GitHub Release, PR
  or marketplace submission. Those are marked **publish** in `RELEASE.md` and
  require the owner's explicit action and credentials.
- No real Steam/account writes, no real account data in the repository, and no
  automated browser session with real credentials.
- No claim that the bundled official binary is byte-reproducible from source on
  this machine (no MSVC build was attempted).
