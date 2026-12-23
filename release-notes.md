# dsh-steam-achievement-studio 0.5.0

First public-release candidate of the manual-only Steam achievement manager for DeepSeek Harness.

## What's changed

- **About & licenses** dialog with GPL-3.0-only notice, copyright, warranty disclaimer, source access, full GPLv3 text and third-party notices summary, backed by read-only `GET /api/steam-achievements/legal`.
- **Release-ready package metadata**: `dsh-steam-achievement-studio@0.5.0`, public npm metadata, repository/homepage/bugs links, self-hosted `market/index.json`, localized DSH detail documents and preview illustration, release scripts/workflows/documentation.
- **Corresponding source bundled**:
  - npm package now includes the unmodified official SamRewritten v1.6.9 source archive (`engine/source/SamRewritten-v1.6.9-source.tar.gz`, SHA-256 `5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15`).
  - GitHub Release includes `dsh-steam-achievement-studio-0.5.0-source.tar.gz` with the plugin tree, extracted upstream tag tree, upstream source archive and the 256 locked crate archives with upstream license files (checked against Cargo.lock; downloaded and checksum-verified from crates.io when not cached locally).
- **Third-party notices** under `THIRD_PARTY_LICENSES/`: upstream GPL text, crate license originals, SPDX texts, Rust toolchain notices, upstream notices for embedded components and a checksum manifest. See its README for scope and evidence limits.
- **Release documentation**: English and Chinese READMEs, `CHANGELOG.md`, `VERIFICATION.md`, `SECURITY.md`, `RELEASE.md`, `BUILDING.md`.

The functional feature set from the manual-tested P2 build is unchanged: gallery/list, filters (including rare), select-current, selected unlock/relock with live-preview reconciliation, guarded danger-zone unlock-all/relock-all with typed phrase + read-only live review + final confirmation + explicit-ID batches of 50, automatic pre-write backups, read-back checks, backup export/import/restore, time display/status settings, local history and risk notice.

## Install

```sh
dsh plugin add dsh-steam-achievement-studio@0.5.0
```

or install `dsh-steam-achievement-studio-0.5.0.tgz` from this Release.

## Compatibility

- DeepSeek Harness `>=0.3.0-rc.4 <0.4.0` (tested with DSH `0.3.0-rc.4`).
- Windows x64 with Steam installed, running and signed in.
- npm: <https://www.npmjs.com/package/dsh-steam-achievement-studio>.

## License and source

GPL-3.0-only. Includes unmodified SamRewritten CLI v1.6.9 by PaulCombal and contributors (GPL-3.0-only); unofficial integration, not affiliated with or endorsed by Valve Corporation or the SamRewritten project. Full license in `LICENSE`, attribution/warranty/third-party notices in `NOTICE` and `THIRD_PARTY_LICENSES/README.md`, complete corresponding source as listed above and in `BUILDING.md`.

## Safety

All Steam writes are manual UI actions. No Agent tools, timers, schedules or automatic retries exist. Manually changing achievements can carry account risk and may violate Steam or game rules; use only where you accept that risk. Backups contain game state and should be kept private. Restore applies achievement states and writable stats from the backup and does not restore historical unlock times.
