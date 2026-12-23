# Rust toolchain and standard-library notices — provenance (final release state)

Date: 2026-12-23. This file describes the Rust-related notices actually bundled
for `dsh-steam-achievement-studio` 0.5.0. It supersedes earlier draft notes that
listed the Rust 1.100.1 generated notices as missing. It is engineering
provenance, not legal advice.

## 1. Evidence about the official bundled binary

- Binary: `engine/win32-x64/samrewritten-cli.exe`, 7,304,704 bytes, SHA-256
  `fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348`. This is
  the unmodified official SamRewritten v1.6.9 release asset. It was not run,
  rebuilt or modified for this release preparation.
- Read-only byte strings in the binary contain the rustc commit hash
  `20ddd01716a87c0fcf06ae4752d85a4abc15bcdf` 201 times, source paths under
  `/rustc/<hash>/library/{alloc,core,std,panic_unwind}/...`, and
  `rustc-demangle-0.1.28\src\{v0,lib,legacy}.rs`. The hash is the official Rust
  tag **1.100.1** (`rustc 1.100.1 (20ddd0171 2026-11-25)`, release directory
  `2026-11-27`). Rust 1.100.1's `Cargo.lock` fixes `rustc-demangle` at `0.1.28`.
- Upstream SamRewritten's `Cargo.toml` sets `rust-version = "1.95"`; that is a
  minimum supported version. The official upstream release workflow used
  `rustup update stable`, so a newer stable compiler is consistent with the
  source. This embedded-string evidence strongly identifies Rust 1.100.1 as
  the binary's toolchain family; it is not a reproducible-build proof and no
  upstream build log was available.

## 2. Rust 1.100.1 notices bundled in `1.100.1/`

Official components were downloaded from `static.rust-lang.org` and verified
against the xz hashes in the official `channel-rust-1.100.1.toml`:

| Source component | Archive size / SHA-256 | Bundled files |
|---|---|---|
| `https://static.rust-lang.org/dist/2026-11-27/rustc-1.100.1-x86_64-pc-windows-msvc.tar.xz` | 77,822,808 bytes / `89d7f3846c892f5c025dfbb8b9a0291895cf51c80441b9e9e4a1139b7218ea6c` | `rust/COPYRIGHT.html` (14,304,607 bytes, SHA-256 `d5a611d33c23248dec086ca86ce6123ecfc26b2b9666e34beaa4dda012d53e4b`), `rust/COPYRIGHT-library.html` (1,512,515 bytes, SHA-256 `626556344c12679d7cab2c1aa2ce80de01937b62c2c88c62f0650a469be18799`), `rust/README.md`, `rust/licenses/*.txt` (12 standard license texts) |
| `https://static.rust-lang.org/dist/2026-11-27/cargo-1.100.1-x86_64-pc-windows-msvc.tar.xz` | 9,830,032 bytes / `2b11b1e1838b7a4725d3a1c9a8ada9224725a288a7aefaa2f63a172f2428fc1c` | `cargo/LICENSE-APACHE`, `cargo/LICENSE-MIT`, `cargo/LICENSE-THIRD-PARTY` (68,430 bytes, SHA-256 `cbc759b1f17a2ac38fe3eb9e9563b1a08ba0f900611c49faaf68b46907b6d898`), `cargo/README.md` |
| `https://static.crates.io/crates/rustc-demangle/rustc-demangle-0.1.28.crate` | 30,857 bytes / `b74b56ffa8bb2830709a538c2cbcae9aa062db0d2a42563bfb09bdaae44020eb` (matches Rust 1.100.1 `Cargo.lock`) | `rustc-demangle-0.1.28/{LICENSE-APACHE,LICENSE-MIT,README.md,Cargo.toml,CHANGELOG.md}` and `CRATE_PROVENANCE.txt` |

Project-level files copied from official `rust-lang/rust` tag `1.100.1` are at
the root of `1.100.1/`: `COPYRIGHT` (1,571 B), `LICENSE-APACHE` (9,723 B),
`LICENSE-MIT` (1,068 B), `README.md`, `Cargo.lock`, `fetch-log.json` and
`src_version` (`1.100.1`). Rust is dual-licensed Apache-2.0 OR MIT, copyright
The Rust Project Contributors; `COPYRIGHT.html` aggregates third-party
notices and `COPYRIGHT-library.html` covers the Rust Standard Library subset.
Both generated HTML files list `rustc-demangle-0.1.28` and
`COPYRIGHT.html` records it as included in libstd.

The generated `COPYRIGHT.html` / `COPYRIGHT-library.html` are the 1.100.1
counterparts to the toolchain license dump; they are included unmodified and
may be viewed in a browser. Cargo is a build tool, not embedded in the engine
executable; its 1.100.1 notices are included for completeness.

## 3. Cargo 1.95.0 verification and `1.95.0-source-metadata/`

Separately from the official binary's evidence, a portable Rust **1.95.0**
toolchain (`rustc 1.95.0 (59807616e 2026-04-14)`, `cargo 1.95.0 (f2d3ce0bd
2026-03-21)`) was used for read-only Cargo metadata/tree verification of the
upstream tag source, offline and locked for `x86_64-pc-windows-msvc` with
`--no-default-features --features cli`. It exited 0 without compiling or
linking and confirmed 120 runtime + 23 host-only crates (26 host scope, 3
shared with runtime), 117 locked-but-inactive crates, and zero differences
from the static classification. See `THIRD_PARTY_LICENSES/manifests/` for
recorded outputs (paths sanitized).

`1.95.0-source-metadata/` contains small project-level files from the Rust
1.95.0 tag (COPYRIGHT, LICENSE-APACHE, LICENSE-MIT, README, Cargo.lock,
fetch-log) as a transparency reference for that verification toolchain. It is
not presented as the official binary's builder; generated HTML from the
temporary 1.95.0 install is intentionally not shipped here.

## 4. Open review points (not hidden)

1. `compiler_builtins` was not found as a separate version string in the
   executable, is not a package in the Rust root `Cargo.lock`, and does not
   appear as a string in the two generated HTML notices. Rust's own
   documentation notes that compiler-builtins/standard-library components need
   review against the toolchain-generated `COPYRIGHT-library.html`; the
   maintainer/legal reviewer should confirm whether this generated notice is
   sufficient for all statically linked toolchain code. This directory does not
   claim the coverage has been independently audited.
2. The Cargo metadata/tree run was performed with 1.95.0, not 1.100.1 (an
   attempt to install 1.100.1 via rustup timed out, so the official 1.100.1
   docs components were downloaded separately and their xz hashes verified).
   Re-running Cargo tree under 1.100.1 is recommended; the lockfile is the same.
3. No MSVC/Rust 1.100.1 build was performed; byte-for-byte reproducibility of
   the official binary is not claimed.
4. The earlier research-stage logs (including the temporary 1.95.0 generated
   docs and failed 1.100.1 rustup attempt) are not part of this npm package.
