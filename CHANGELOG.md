# Changelog

All notable changes to `dsh-steam-achievement-studio` are documented here.
The project is licensed under **GPL-3.0-only**; see [LICENSE](./LICENSE), [NOTICE](./NOTICE) and [THIRD_PARTY_LICENSES/README.md](./THIRD_PARTY_LICENSES/README.md).

## 0.5.0 — 2026-12-23

First public-release candidate. This is the manual-only Steam achievement manager for DeepSeek Harness with the P2 feature set and release/licensing preparation.

### Added

- **About & open-source licenses dialog** in the UI: displays the GPL-3.0-only program notice, copyright, warranty disclaimer, corresponding-source access, the full GPLv3 text and the third-party notices summary. Backed by a read-only same-origin `GET /api/steam-achievements/legal` route that serves the bundled `legal/legal.json` snapshot.
- **Release checklist automation**: `npm test`, `npm run verify:package`, `npm run release:check`, `npm run market:build` and `npm run release:assets`.
- **Self-hosted DSH market index** in `market/index.json` and marketplace entry notes in `RELEASE.md`.
- **Bundled corresponding source**: the unmodified official SamRewritten v1.6.9 source archive (tag/commit and SHA-256 recorded in `engine/source/SOURCE_MANIFEST.json`) ships in the npm package under `engine/source/`, and the full release source archive includes the upstream tree and locked crate archives for offline build/review.
- **Third-party notices**: `THIRD_PARTY_LICENSES/` contains the upstream GPL text, original license files for the locked Cargo crates, SPDX texts, Rust toolchain notices and additional upstream notices where available; see the directory README for scope, counts and known evidence gaps.
- **Release documentation**: `README.zh.md`, `CHANGELOG.md`, `VERIFICATION.md`, `SECURITY.md`, `RELEASE.md`, `BUILDING.md`, `docs/DETAIL.md`/`docs/DETAIL.zh.md` with a self-contained preview illustration.

### Changed

- Package metadata is ready for npm/GitHub release: `version` is `0.5.0`, `private` removed, `publishConfig.access = "public"`, repository/homepage/bugs/keywords/author fields filled for `yasaxiwind/dsh-steam-achievement-studio`, and the `files` whitelist includes the bundled engine source, notices and legal snapshot.
- Locale detail documents are localized (`docs/DETAIL.md` for English, `docs/DETAIL.zh.md` for Chinese) and contain the single DSH detail feature image; the longer operating notes live in the READMEs and [docs/OPERATIONS.md](./docs/OPERATIONS.md).
- The About dialog is reachable from the page footer; it is read-only and never calls Steam or SamRewritten.

### Security / behavior notes

- Same as P2: no Agent tools, prompts, hooks, timers, schedules or automatic/background writes. All Steam unlocks/relocks/restores are manual UI actions; the user alone performs them.
- Unlock/relock/restore/import behavior is unchanged from `0.4.0-p2.0`. The new legal route is GET-only and accepts no parameters. No achievement state, stats or backup data is touched by the About dialog.
- Real unlock/relock/restore verification in P2 was performed manually by the maintainer; automated tests use FakeBridge and an isolated jsdom/Fake-fetch client only.

## 0.4.0-p2.0 — 2026-12-23

P2 usable slice (local test version before public release).

- Added rare (<10%) filter, select-all-current for visible non-protected results, selection cap raised to 5,000 IDs.
- Added guarded danger-zone Unlock all / Relock all with exact typed phrase (`UNLOCK <AppID>` / `LOCK <AppID>`), read-only live preflight list, second confirmation, explicit-ID batches of 50 (never engine all-commands), and honest partial-failure handling (`skipped: not-executed`).
- Added backup export/download and import of a validated single-game backup into local backup list (`imported-…json`, no Steam write); restore confirmation explains stats restoration and no unlock-time history restoration.
- Added time display (local/UTC), engine/Steam status, local data path, Steam-language note and risk/no-automation notice in Settings.
- Hardened preview reconciliation (fail-closed on missing/mismatched preview; second review), pre-write snapshot re-filtering, Cancel-focused modals and Tab trapping.

## 0.3.0-p1.0 — 2026-12-23

P1 vertical slice.

- Native DSH page with library gallery/list, official Steam artwork with placeholders, achievement search/filter, protected rows disabled.
- Selected unlock/relock with confirmation dialog, one-time 120 s Host token, automatic pre-write backup, read-back verification and local history.
- Local manual backup, backup list, restore confirmation, operation history; GPL-3.0-only project license and bundled SamRewritten v1.6.9 CLI manifest/hash verification.

## 0.1.0-p0.0 — 2026-12-22

- P0 feasibility and engine packaging: bundled SamRewritten v1.6.9 CLI, manifest with SHA-256 checks, engine bridge prototype and proof that the CLI works as a hidden helper. Not published.
