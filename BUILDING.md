# Building and corresponding source

This document explains how `dsh-steam-achievement-studio` is built, where its
Corresponding Source lives, and how the bundled engine relates to upstream
SamRewritten. It is engineering information, not legal advice.

## Plugin (Host + Client)

The DSH plugin is hand-written JavaScript/ES modules. There is **no transpiler,
bundler or generated-code step**: `index.js`, `client.js`, `engine-bridge.mjs`,
`manual-service.mjs` and `store.mjs` are the preferred editable sources and are
shipped as-is in the npm tarball. `cordis.patch.yml`, `locale/*.json`,
`docs/*`, `icon.svg`, `legal/*` and `THIRD_PARTY_LICENSES/*` are also source /
notice assets.

Development and release checks (Node.js 20 or newer; release preparation used
Node v24.21.0 and npm 11.x):

```sh
npm ci --ignore-scripts       # installs test-only devDependencies (React, jsdom)
npm test                      # syntax + backend fake tests + jsdom/Fake-fetch UI smoke
npm run verify:package        # manifest, locales, docs, licenses, notices, hashes
npm run release:check         # tests + package verification + market/legal snapshots
npm pack                      # dsh-steam-achievement-studio-0.5.0.tgz
npm run release:assets        # local tarball + full source archive + SHA256SUMS.txt + RELEASE.json
```

`--ignore-scripts` is safe: this project has no install/postinstall lifecycle
scripts that build native code. `npm pack` runs only the local `prepack`
check (`test:syntax` and `verify:package`). The release scripts never publish.

Generated snapshots in git are reproducible with:

- `npm run market:build` → `market/index.json`
- `npm run legal:build` → `legal/legal.json` (from `NOTICE`, `LICENSE`,
  `THIRD_PARTY_LICENSES/README.md` and the release metadata constants)

## Bundled engine: SamRewritten v1.6.9

- Upstream project: <https://github.com/PaulCombal/SamRewritten> (GPL-3.0-only).
  This plugin is an unofficial integration and is not affiliated with or
  endorsed by the SamRewritten project or Valve.
- Bundled binary: `engine/win32-x64/samrewritten-cli.exe`, 7,304,704 bytes,
  SHA-256 `fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348`.
  It is the unmodified executable extracted from the official release asset
  `SamRewritten-windows-x86_64.zip` (SHA-256
  `79be7473b673015b418c3b00bb8762053db5ffdd25db4df905dbe08be36aa854`).
  `engine/manifest.json` records these values; the Host bridge verifies the
  binary hash against that manifest before first use in a Host lifetime.
- Exact upstream source: tag `v1.6.9`, commit
  `79b02ed036588c0989bdae73799af1a5625e09f0`. The **unmodified official source
  archive** is bundled in the npm package at
  `engine/source/SamRewritten-v1.6.9-source.tar.gz` (1,828,380 bytes, SHA-256
  `5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15`,
  192 files under `SamRewritten-1.6.9/`). `engine/source/SOURCE_MANIFEST.json`
  records its provenance, hashes and `modified: false`.
- The old `master` snapshot sometimes found in research notes is **not** the
  v1.6.9 source: it differs in `src/backend/stats_access.rs`. Use the tag
  archive bundled here.
- We made no modifications to upstream SamRewritten. No patch is distributed.

### Rebuilding the engine (upstream instructions)

The release preparation did not rebuild the binary or independently reproduce
its bytes. The bundled binary is the official upstream release asset, and the
tag source is provided for inspection, modification and rebuilding. Upstream's
recorded CLI build command (see `SamRewritten-1.6.9/.github/workflows/build_release.yml`)
is:

```sh
cargo build --release --locked --no-default-features --features cli --target x86_64-pc-windows-msvc
```

Requirements from the upstream tag: Rust **1.95** or newer (edition 2024),
the `x86_64-pc-windows-msvc` target and a Windows MSVC linker/toolchain. Use
`--no-default-features --features cli`; the default `gui` feature pulls in
GTK4/libadwaita and is not the feature set used by the bundled CLI. Build on a
copy of the upstream source, not inside this plugin's installed directory.
`--locked` uses the upstream `Cargo.lock` (SHA-256
`06570b60a5b0a2cf0221e82931d54978612b246fdee3bd485ac523dc79188488`, 260 locked
registry crates). Release builds are generally not guaranteed bit-for-bit
reproducible because toolchains, Windows SDK/MSVC versions and binary metadata
can affect output. Any locally rebuilt binary will normally have a different
SHA-256; do not overwrite the bundled binary and claim byte identity unless you
have reproduced the hash and updated `engine/manifest.json`/release metadata
accordingly.

Release verification notes: see [VERIFICATION.md](./VERIFICATION.md) for what
was actually checked in this release preparation. A real portable Rust 1.95.0
toolchain was used only to run `cargo metadata`/`cargo tree` offline with the
upstream lockfile; that confirmed the activated dependency set
(120 runtime + 23 host-only + 117 locked inactive). It did not compile or link
the engine. Read-only byte strings in the official binary include the Rust
commit `20ddd01716a87c0fcf06ae4752d85a4abc15bcdf` (201 occurrences) and
`rustc-demangle-0.1.28`; that commit is Rust tag **1.100.1**, so the official
binary was evidently built with a newer stable toolchain than the 1.95 minimum
supported version. The corresponding Rust 1.100.1 generated license notices
and demangle originals are bundled under `THIRD_PARTY_LICENSES/`. The upstream
`rustc` used to build the official binary was not recorded by upstream, and
our cargo verification was not re-run under 1.100.1; `RELEASE.json` therefore
keeps `rustcVersionActual` null rather than claiming a verified local rebuild.
No MSVC linker build was performed.

## Corresponding Source and notices

Release assets and package contents:

1. **npm tarball** `dsh-steam-achievement-studio-0.5.0.tgz` — installable DSH
   plugin, including plugin source, engine binary, bundled official upstream
   source archive, `LICENSE`, `NOTICE`, `legal/legal.json` and
   `THIRD_PARTY_LICENSES/`.
2. **Source archive** `dsh-steam-achievement-studio-0.5.0-source.tar.gz`
   (GitHub Release asset) — full release tree (`plugin/`), extracted official
   SamRewritten tag tree (`engine/SamRewritten-1.6.9/`), the original upstream
   source archive (`upstream/`), `BUILDING.md`, `LICENSE`, `NOTICE`, and
   `vendor-crates/` with the 256 locked `.crate` archives that carry upstream
   license files, for offline audit/review. `npm run release:assets` uses a
   local cache when its checksum matches, otherwise downloads each archive from
   crates.io and verifies it against `Cargo.lock` (failure is fatal; the source
   archive is never silently produced without them). Four inactive
   Android/JNI-related locked crates whose published archives have no license
   text are omitted; their sources remain retrievable from crates.io by
   `Cargo.lock` checksum and they are not activated in the Windows CLI build.
3. **Upstream source asset** `SamRewritten-v1.6.9-source.tar.gz` — the original
   official tag archive, byte-identical to the upstream download.
4. **`SHA256SUMS.txt` and `RELEASE.json`** — hashes of assets and release
   provenance. `RELEASE.json` is generated after the tarballs/archive, so it is
   not embedded inside them.

The GPL-3.0-only license and third-party attribution/notices are documented in
[LICENSE](./LICENSE), [NOTICE](./NOTICE) and
[THIRD_PARTY_LICENSES/README.md](./THIRD_PARTY_LICENSES/README.md). The plugin
UI includes an **About & licenses** dialog showing the GPLv3 program notice and
third-party summaries, backed by the read-only `legal/legal.json` snapshot.
