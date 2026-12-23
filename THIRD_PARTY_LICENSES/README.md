# Third-party notices and license evidence

This directory is part of the `dsh-steam-achievement-studio` 0.5.0 distribution.
It collects the original license texts, copyright notices and verification
inventory for the third-party components in the bundled engine and its build
metadata. It is engineering compliance material, **not legal advice** and not a
guarantee that every conceivable notice obligation has been finally reviewed.
See the "Scope, evidence and open review points" section before relying on it.

## What is bundled

- **Plugin code**: this project's own Host/Client JavaScript is licensed
  GPL-3.0-only; see the root [LICENSE](../LICENSE) and [NOTICE](../NOTICE).
- **Engine binary**: `engine/win32-x64/samrewritten-cli.exe` is the unmodified
  official SamRewritten CLI **v1.6.9** Windows x64 release asset, GPL-3.0-only.
  The original upstream GPL-3.0-only text is duplicated at
  `licenses/upstream/GPL-3.0-only.txt` (SHA-256
  `31839a82d5d1c53a482888783692cba6ddab56739e7f109b8e27a14522ded3a5`).
  The unmodified official tag source archive is bundled at
  `engine/source/SamRewritten-v1.6.9-source.tar.gz`; see `BUILDING.md` and
  `engine/source/SOURCE_MANIFEST.json`.
- **Rust/C dependencies statically linked into the engine**, Rust toolchain
  standard-library code and build-time crates. Their original notices and
  license texts are collected below.

## Directory map

- `licenses/upstream/GPL-3.0-only.txt` — upstream GPL-3.0-only full text.
- `licenses/crates/<name>-<version>/…` — original license/copyright/notice
  files copied byte-for-byte from the verified `.crate` archives. All 471
  original files for the 256 crates that ship such files are retained (file
  names, nested paths and bytes unchanged). Four inactive platform-only crates
  have no license file inside their crates.io archive; no directory is
  fabricated for them (see below).
- `licenses/SPDX/*.txt` — standard SPDX license texts used for reference
  only (not a substitute for the original per-crate files). `SOURCES.tsv`
  inside that directory records retrieval URLs and hashes.
- `licenses/crate-status.csv`, `licenses/license-file-manifest.csv`,
  `licenses/runtime-file-list.txt`, `licenses/host-only-file-list.txt` — the
  original file-level and crate-level inventory generated from the checksummed
  archives. These are supporting evidence from the initial lockfile analysis.
- `manifests/final-runtime-crates.csv` / `.json` — 120 crates actually in the
  Windows CLI runtime tree (verified with real Cargo; see below).
- `manifests/final-host-crates.csv` / `.json` — 23 host-only build crates
  (build-dependencies/proc-macros), all with original notices. The three
  crates shared with runtime (`cfg-if 1.0.4`, `serde 1.0.228`,
  `serde_core 1.0.228`) are included in the runtime list and not duplicated.
- `manifests/final-unused-locked-crates.csv` / `.json` — 117 crates present in
  `Cargo.lock` but **not activated** by the CLI feature/target; 113 have
  original notice files bundled here for completeness, 4 do not.
- `manifests/cargo-tree-normal-build-default.txt`,
  `manifests/cargo-tree-vs-static.json`, `manifests/cargo-versions.txt` —
  recorded real Cargo tree and classification output.
- `licenses/rust-toolchain/1.100.1/` — Rust notices matching the official
  binary's embedded toolchain evidence (details below).
- `licenses/rust-toolchain/1.95.0-source-metadata/` — small project-level
  notices from the Rust 1.95.0 tag, retained as a transparency reference for
  the toolchain used to run Cargo metadata/tree (not the inferred binary
  builder; see below).
- `licenses/rust-toolchain/PROVENANCE.md` and `binary-evidence.json` —
  provenance for the Rust notices, including the byte-string evidence from the
  official executable and our supplemental retrieval record.
- `extra/aws-lc-sys/` — upstream license files for components referenced by
  `aws-lc-sys 0.41.0`, with provenance and a `referenced-not-compiled/` folder
  for test-only upstream notices.
- `SHA256SUMS.txt` — SHA-256 of every file in this directory (generated from
  the final files; verified by `npm run verify:package`).

## Crate license coverage (260 locked, 143 activated)

The upstream tag `v1.6.9` (`79b02ed036588c0989bdae73799af1a5625e09f0`) pins 260
registry crates in `Cargo.lock` (SHA-256
`06570b60a5b0a2cf0221e82931d54978612b246fdee3bd485ac523dc79188488`). Each `.crate`
archive was fetched from crates.io and its SHA-256 checked against the lockfile
(260/260 match), and each crate's declared license expression was compared with
its registry metadata (260/260 match).

The initial classification was a static dependency-tree analysis. It was then
independently re-run with a real portable Rust toolchain in `research`:
`rustc 1.95.0 (59807616e 2026-04-14)`, `cargo 1.95.0 (f2d3ce0bd 2026-03-21)`,
running in offline/locked mode with
`--no-default-features --features cli --target x86_64-pc-windows-msvc`:

```text
cargo tree --offline --locked --target x86_64-pc-windows-msvc \
  --no-default-features --features cli -e normal,build \
  --prefix none --no-dedupe --format "{p}|{l}|{r}"
```

Result: 144 unique packages including the root SamRewritten package = **143
registry crates**: **120 runtime**, host build scope 26 (3 overlap runtime, **23
host-only**), and **117 locked but inactive**. The actual and static sets match
package-for-package with zero differences in either direction; declared
licenses from metadata and `cargo tree` also have zero mismatches. The 120
runtime crates and 23 host-only crates all have original notice files bundled
here. Notable activation facts:

- `aws-lc-rs 1.17.0` → `aws-lc-sys 0.41.0`, `rustls 0.23.40`,
  `tokio-rustls 0.26.4`, `reqwest 0.13.3` and `rustls-platform-verifier 0.7.0`
  are in the runtime tree.
- `ring`, `quinn`, `r-efi`, `webpki-root-certs`, `jni`, `jni-macros`,
  `jni-sys-macros` and `rustls-platform-verifier-android` are **not** in the
  Windows CLI tree (`cargo tree -i` returned nothing).
- The toolchain used for this Cargo metadata/tree check is 1.95.0 (the
  manifest MSRV). This is not a compiled rebuild and was not run with 1.100.1;
  see the Rust section for the evidence about the actual official binary.

### The four locked crates without upstream license files

`jni@0.22.4`, `jni-macros@0.22.4`, `jni-sys-macros@0.4.1` and
`rustls-platform-verifier-android@0.1.1` declare `MIT OR Apache-2.0` in their
crate metadata but their published crates.io archives contain no LICENSE,
COPYRIGHT or NOTICE text. All four are Android/JNI-related and are
**locked but not activated** in the Windows CLI build; they are not statically
linked into the bundled executable. Their records remain in
`manifests/final-unused-locked-crates.csv` with empty license-file lists, and
they are not marked as verified original notices. If a future build enables
them, obtain the notices from the corresponding upstream repositories/tags
before distributing that build. No source archive generated for this release
includes those four `.crate` archives.

## Rust toolchain and standard-library notices

The official binary contains 201 byte-string occurrences of the Rust commit
hash `20ddd01716a87c0fcf06ae4752d85a4abc15bcdf`, plus
`/rustc/<hash>/library/{alloc,core,std,panic_unwind}/...` paths and
`rustc-demangle-0.1.28` source paths. That commit is the official Rust
**1.100.1** tag (`rustc 1.100.1 (20ddd0171 2026-11-25)`). The upstream
`Cargo.toml` field `rust-version = "1.95"` is a minimum supported version, not
a claim that the official release binary was built with 1.95.0. This is strong
embedded-string evidence, not a reproducible-build proof or an upstream build
log.

Included under `licenses/rust-toolchain/1.100.1/`:

- `rust/COPYRIGHT.html` (14,304,607 bytes, SHA-256
  `d5a611d33c23248dec086ca86ce6123ecfc26b2b9666e34beaa4dda012d53e4b`) and
  `rust/COPYRIGHT-library.html` (1,512,515 bytes, SHA-256
  `626556344c12679d7cab2c1aa2ce80de01937b62c2c88c62f0650a469be18799`) —
  generated license/copyright notices extracted from the official
  `rustc-1.100.1-x86_64-pc-windows-msvc` component (`tar.xz` SHA-256
  `89d7f3846c892f5c025dfbb8b9a0291895cf51c80441b9e9e4a1139b7218ea6c`,
  matching the official channel manifest). Also `rust/README.md` and
  `rust/licenses/*.txt` (12 standard texts). The `COPYRIGHT-library.html`
  covers the Rust standard library subset relevant to the statically linked
  `std`/`core`/`alloc`/`panic_unwind` code.
- `cargo/{LICENSE-APACHE,LICENSE-MIT,LICENSE-THIRD-PARTY,README.md}` from the
  official `cargo-1.100.1-x86_64-pc-windows-msvc` component (`tar.xz` SHA-256
  `2b11b1e1838b7a4725d3a1c9a8ada9224725a288a7aefaa2f63a172f2428fc1c`,
  matching the channel manifest) — build-tool notices kept for completeness;
  cargo itself is not embedded in the plugin's engine executable.
- `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT`, `README.md`, `Cargo.lock`,
  `src_version` — project-level files from the `rust-lang/rust` tag 1.100.1;
  Rust is dual Apache-2.0 OR MIT with copyright by The Rust Project
  Contributors and third-party notices aggregated in `COPYRIGHT.html`.
- `rustc-demangle-0.1.28/{LICENSE-APACHE,LICENSE-MIT,README.md,Cargo.toml,CHANGELOG.md}`
  — original files from the official `rustc-demangle-0.1.28.crate` (SHA-256
  `b74b56ffa8bb2830709a538c2cbcae9aa062db0d2a42563bfb09bdaae44020eb`, matching
  Rust 1.100.1 `Cargo.lock`). The executable contains references to this
  version's source paths.

`1.95.0-source-metadata/` retains the Rust 1.95.0 tag project files used for
transparency about the toolchain that performed the real `cargo metadata/tree`
verification. Generated HTML notices from a temporary 1.95.0 install are not
shipped as if they described the binary; the 1.100.1 developer-facing docs and
demangle crate above were downloaded from `static.rust-lang.org` and
`static.crates.io` and hash-checked during release preparation. See
`licenses/rust-toolchain/PROVENANCE.md` for full retrieval records.

**Open review points for Rust:** `compiler_builtins` was not found as a
separate version string in the executable and is not a package in the Rust
root `Cargo.lock`; whether the generated `COPYRIGHT-library.html` and
`COPYRIGHT.html` fully cover all static standard-library/compiler-builtins
notices should be confirmed by the maintainer/legal reviewer. Also, the Cargo
tree classification was executed with 1.95.0; re-running it under 1.100.1 is
recommended (not performed here), and the executable was not rebuilt locally
with MSVC/Rust 1.100.1.

## aws-lc-sys 0.41.0 embedded components

`aws-lc-sys 0.41.0` is in the runtime tree. Its crate archive contains three
license-like originals (top-level `LICENSE`, `aws-lc/LICENSE`,
`aws-lc/third_party/fiat/LICENSE`) which are included in
`licenses/crates/aws-lc-sys-0.41.0/`. The crate provenance points to
`aws-lc-rs` commit `2201001603…` (tag `aws-lc-sys/v0.41.0` / `v1.17.0`), whose
`aws-lc` submodule pin is `44766fa7daa88e5afc7fc6de3311c48eeeb02f39`, matching the
crate's metadata commit hash.

The crate's include rules omit two separate third-party license files that its
main `LICENSE` references. They were retrieved from the same upstream commit
and are included under `extra/aws-lc-sys/upstream-aws-lc-44766fa/`:

- `third_party/s2n-bignum/s2n-bignum-imported/LICENSE` — 12,053 bytes, SHA-256
  `41c6380384dc6065456d01405ef0b43e5fe39ba1bccc4ec67801cc66142728e5`
  (SPDX `Apache-2.0 OR ISC or MIT-0` with texts).
- `third_party/jitterentropy/jitterentropy-library/LICENSE` — 1,782 bytes,
  SHA-256 `088d208b9d22530691f1e9406a85dd7f6f5a42e3cf23d3d6df6582408e3840f7`
  (BSD-3-Clause chosen by Amazon plus GPL-2.0 alternative notice).
- Upstream `LICENSE` and `third_party/fiat/LICENSE` cross-check copies.
- `referenced-not-compiled/` keeps `googletest/LICENSE` and
  `wycheproof_testvectors/LICENSE` for test/build-only upstream components that
  are not linked into libcrypto/libssl according to the main license.

**Open review points for aws-lc-sys:** `mlkem-native`/`mldsa-native` code is
merged into `aws-lc` source files without separate upstream license files (the
main `LICENSE` and source SPDX headers cover them); the `prebuilt-nasm` objects
enabled by `aws-lc-rs` were not separately audited; BoringSSL/OpenSSL historical
contributions and other notices rely on the main `LICENSE`; and no MSVC/NASM
build was run to enumerate actually compiled C objects. This is not a claim
that every embedded component has been independently verified. See
`extra/aws-lc-sys/PROVENANCE.md`, `fetch-log.json` and
`provenance-upstream-git.txt`.

## Scope, evidence and open review points

- This directory and the root notices were prepared for release v0.5.0 from
  original archives and official upstream sources; all files are for
  attribution/license compliance and may be freely redistributed under their
  respective licenses. They do not change the GPL-3.0-only license of the
  plugin or bundled engine.
- The bundled engine binary is the unmodified official upstream asset; it was
  not rebuilt by this release preparation. No claim of byte-for-byte
  reproducible builds is made. The full upstream tag source is bundled in the
  npm package and GitHub Release assets, and the extracted tree is in the
  release source archive.
- Steam artwork, Steam client code/runtime, DSH runtime and Windows/Microsoft
  VC++ runtime libraries are not included in this package and are not covered
  by this directory. Runtime artwork is fetched from Valve's public CDNs only
  when the user enables it.
- Test-only npm devDependencies (React, React DOM, jsdom) and the test suite are
  not included in the npm package tarball.
- Known evidence limits that should be reviewed before/with legal counsel:
  the four inactive crates without original notice files; Rust
  `compiler_builtins`/standard-library aggregate coverage and the unbuilt
  1.100.1 toolchain reproducibility; aws-lc embedded component/minimal
  prebuilt object coverage; and the allocation of GPL-3.0-only obligations when
  redistributing the complete plugin + engine combination. This README is not a
  legal opinion; it records what was collected and what remains open.

## Verification

`npm run verify:package` (or `npm run release:check`) checks this README's key
claims, the bundled GPL text and engine/source hashes, the presence of the
inventory, the active runtime and host notice directories, and every entry in
`SHA256SUMS.txt`. It is dependency-free and contacts no network or Steam.
