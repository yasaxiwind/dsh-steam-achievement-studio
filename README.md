# Steam achievement studio — DSH plugin

A native, **manual-only** Steam achievement manager for DeepSeek Harness (DSH).
It bundles the SamRewritten CLI v1.6.9 for Windows x64 as a hidden helper:
browse and filter your Steam library, manage selected achievements, review
guarded bulk actions, and keep local backups, restore points and history.

**Current release: `0.5.0`** · [Changelog](./CHANGELOG.md) · [Verification](./VERIFICATION.md) · [Release checklist](./RELEASE.md)
**License: [GPL-3.0-only](./LICENSE)** · [Source code](https://github.com/yasaxiwind/dsh-steam-achievement-studio) · [Third-party notices](./THIRD_PARTY_LICENSES/README.md)

![Steam achievement studio: poster gallery, achievement list and unlocked medals (synthetic illustration)](docs/preview.svg)

> The preview is a self-contained, text-free illustration, not a screenshot of
> anyone's Steam library. No real account data, cover art or personal
> information is embedded in this repository.

## What it does

- **Browse your Steam library** in a poster gallery or a compact list, with a
  right-hand achievement detail panel and progress counts.
- **Find achievements** with All / Not unlocked / Unlocked / **Rare (<10%)** /
  Protected filters and search across names, descriptions and IDs. Official
  Steam cover/icon artwork is optional and uses safe fallbacks; **Classic list
  (no images)** makes zero artwork requests.
- **Select manually** one or many non-protected achievements, or **Select
  current** for every visible non-protected result under the active filter.
  Protected rows are clearly tagged and disabled.
- **Unlock selected / Relock selected** after an explicit confirmation dialog.
  A one-time, 120-second, action-and-ID-bound token is issued only after a
  fresh Steam preflight. If the live preview differs from the dialog or has
  skipped items, the UI shows the final list and asks you to confirm again.
  Every unlock/relock is written only after an automatic local pre-write
  backup, using batches of at most 50 explicit achievement IDs, followed by a
  read-back check and an honest per-item result. Partial failures stop further
  batches and record unstarted IDs as `skipped: not-executed`; success is never
  reported for a partial or unverified write.
- **Danger zone: Unlock all / Relock all** is a separate collapsed section,
  never a primary action. It requires typing the exact `UNLOCK <AppID>` or
  `LOCK <AppID>` phrase, then performs a **read-only live-list preflight** and
  shows a final review of every item and skipped reason; nothing is written
  until you confirm that review. These actions iterate **explicit IDs in
  batches of 50**; they never invoke engine all-commands. Relock-all relocks
  only currently unlocked non-protected achievements and does **not** clear
  stats, locked achievements or protected items. Up to 5,000 eligible IDs are
  accepted per all-action.
- **Backups, export/import and restore**: manual backups and automatic
  pre-unlock/pre-lock/pre-restore snapshots live in a local data directory.
  Each backup can be exported as raw JSON through the browser, and a validated
  single-game export can be imported as a new local backup
  (`imported-….json`). **Importing never writes Steam**; a backup is only
  applied after a separate restore confirmation. Restore recovers achievement
  unlock states **and writable stat values** from the backup (the engine's
  `import` behavior); it does **not** restore historical unlock times. The
  dialog states this and creates a fresh pre-restore backup first.
- **Operation history**: local append-only `history.jsonl` records backups,
  unlocks, relocks, restores, imports and bulk actions, including per-item
  outcomes/reasons and read-back status. View recent entries from **History**.
- **Settings and risk notice**: local/UTC time display, engine and Steam status
  with re-check, local data directory, Steam-language note, artwork/view
  preferences, risk notice and the no-automation statement.
- **About & licenses**: a read-only dialog in the page footer shows the
  GPL-3.0-only notice, copyright, warranty disclaimer, corresponding-source
  locations, full GPLv3 text and the third-party notices summary.

## Install

Requirements:

- Windows x64 with Steam installed, running and signed in.
- DeepSeek Harness with plugin support (`engines.dsh: >=0.3.0-rc.4 <0.4.0`;
  tested with DSH `0.3.0-rc.4`).
- Node.js is only needed to run repository checks/tests, not to use the plugin.

From the public release:

```sh
dsh plugin add dsh-steam-achievement-studio@0.5.0
```

or open **Settings → Plugins → + Add plugin** and enter the package name.
Alternatively install the GitHub Release tarball
`dsh-steam-achievement-studio-0.5.0.tgz`:

```sh
dsh plugin add ./dsh-steam-achievement-studio-0.5.0.tgz
```

Open **Steam 成就工坊 / Steam achievement studio** from the sidebar. For local
development you can link this checkout with `dsh plugin add .`; use a separate
profile for development so your main profile is not affected by reloads.

## Using it

1. **Open a game** from the gallery or list. The detail panel shows progress
   and the achievement rows. Tick only the non-protected achievements you want.
2. **Unlock selected** or **Relock selected** opens a confirmation dialog with
   the game, action, items, automatic backup note and account-risk warning.
   The initial focus is **Cancel**; Cancel, Escape or clicking the backdrop
   never sends a confirmation or write request.
3. After confirming, a changed live state triggers a **final review** dialog
   listing the exact items and skipped reasons before a second confirmation.
   Results show successes/failures/skips, read-back status and backup filename.
4. **Danger zone → Unlock all / Relock all** follows the same pattern with the
   exact typed phrase:
   - Unlock all: `UNLOCK <AppID>` (for example `UNLOCK 123456`)
   - Relock all: `LOCK <AppID>`
   The phrase is case-sensitive and single-spaced. The check button stays
   disabled for a wrong phrase, and the Host also rejects invalid phrases.
   The live review is read-only; you must still confirm the final list.
5. **Backup / Restore backup**: create a manual backup, export any row, or
   import a valid single-game export file. Every row can be restored after the
   separate confirmation dialog. Importing only adds a local backup and an
   `import-backup` history entry.
6. **Settings**: choose local or UTC time (also localizes history and backup
   times), switch artwork/views, re-check engine status, and read the risk
   notice. **About & licenses** in the footer opens the legal notices.

### Risk and fair use

Manually changing Steam achievements may violate the Steam Subscriber
Agreement or individual game rules and can carry account risk. This project
does not claim it is safe or ban-proof, does not bypass protected
achievements, and is not an anti-cheat bypass. Use it only with games/accounts
where you understand and accept the risk. Do not use it on VAC-protected,
competitive online or other important accounts.

**No Agent tools, prompts, hooks, schedules, timers or automatic/background
writes exist in this plugin.** Every unlock, relock, bulk action, restore and
import is initiated by you in the UI. The automated tests use a fake engine
bridge and an isolated fake-fetch/jsdom UI only; they never touch Steam, your
real achievements or your real plugin data. Real write verification was done
manually by the maintainer. Backups contain game state and should be kept
private; do not upload them to public repositories or include them in bug
reports.

## Data and privacy

Local data lives under `%LOCALAPPDATA%\DSH\steam-achievement-studio\`
(fallback `~/.dsh/steam-achievement-studio/` when `LOCALAPPDATA` is absent):

- `backups/` — raw SamRewritten export JSON with `.meta.json` sidecars.
- `history.jsonl` — append-only local history.

No telemetry, accounts, Steam passwords or API keys are collected. When
artwork is enabled, the browser loads public images from Steam's CDN; the
selected AppID/achievement IDs appear in those image URLs. Turning artwork off
or choosing **Classic list (no images)** avoids all artwork requests. Confirmation
tokens exist only in Host memory. No data is uploaded by the plugin.

## Limitations and known follow-ups

- History is append-only and not rotated yet; bulk operations can produce large
  entries, and reads load the history file before applying `limit`.
- The bridge's `buildImportArgs` function accepts only validated local paths
  produced by the store, but does not itself re-check that a path is inside the
  backups directory (defense-in-depth; HTTP cannot supply arbitrary paths).
- Selected-ID confirmations are capped at 5,000 IDs by the service and 256 KB
  by the JSON transport body; unusually long IDs reduce the practical count in
  one request (`413 INVALID_REQUEST`). Imported backup content is capped at
  2,000,000 characters in a 2.5 MiB JSON body, so escape-heavy content near
  the limit may hit the transport cap first. Normal exports are far smaller.
- Read-only GET routes do not share the write busy lock.
- Restore read-back compares the backup's permission-0 achievements and does
  not clear achievements added after the backup was taken. Stats restored by
  the engine are reported separately in the restore summary.
- Automated tests cannot prove behavior against every real Steam/game setup.
  The bundled engine is third-party software; see [BUILDING.md](./BUILDING.md)
  and [VERIFICATION.md](./VERIFICATION.md) for what was and was not rebuilt or
  verified. Real manual verification in P2 passed for the maintainer; always
  keep your own backups and use a low-risk test game first.

## Licensing and corresponding source

This project is licensed under **GNU GPL v3.0 only** (`GPL-3.0-only`). It
includes the unmodified **SamRewritten CLI v1.6.9** by PaulCombal and
contributors, also GPL-3.0-only. This is an unofficial project and is not
affiliated with or endorsed by Valve Corporation or the SamRewritten project.
Steam is a trademark of Valve Corporation.

- **Full license**: [LICENSE](./LICENSE) (also shown in the About & licenses dialog).
- **Attribution, warranty disclaimer and third-party notices**: [NOTICE](./NOTICE) and [THIRD_PARTY_LICENSES/README.md](./THIRD_PARTY_LICENSES/README.md). The directory contains original license files for locked Cargo crates, SPDX texts, Rust toolchain notices, and additional upstream notices; see its README for scope and known evidence gaps.
- **Complete corresponding source**: the npm package bundles the unmodified
  official SamRewritten v1.6.9 tag source archive at
  `engine/source/SamRewritten-v1.6.9-source.tar.gz` (tag `v1.6.9`, commit
  `79b02ed036588c0989bdae73799af1a5625e09f0`, SHA-256
  `5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15`). The plugin's
  own Host/Client JavaScript is preferred-form editable source and is included
  in the npm package and public repository; [BUILDING.md](./BUILDING.md)
  explains the layout and engine rebuild command. GitHub Release assets also
  include `dsh-steam-achievement-studio-0.5.0-source.tar.gz` (complete source
  tree with extracted upstream tree and the 256 locked `.crate` archives that
  carry upstream license files; release scripts use a local cache or download
  and checksum-verify them from crates.io. Four inactive Android/JNI crates
  without notices in their archives are omitted).
- The engine binary is the unmodified official SamRewritten release asset
  (`fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348`); its
  provenance and the limits of our rebuild verification are documented in
  [BUILDING.md](./BUILDING.md). Source and license materials are engineering
  compliance artifacts, not a legal opinion; review them before distributing.

## Development and verification

```sh
npm ci --ignore-scripts   # test-only devDependencies: react, react-dom, jsdom
npm test                  # syntax + 129 backend fake tests + 11 jsdom/fake-fetch UI scenarios + SSR smoke
npm run verify:package    # manifest, shipped whitelist, locales/detail docs, notices, hashes
npm run release:check     # test + verify + market/legal snapshot checks
npm pack                  # local release tarball
npm run release:assets    # local tarball + source archive + SHA256SUMS.txt + RELEASE.json
```

The tests never invoke a real Steam write, never need a Steam login, and do not
modify `%LOCALAPPDATA%\DSH\steam-achievement-studio`. See
[VERIFICATION.md](./VERIFICATION.md) for the release verification record and
[SECURITY.md](./SECURITY.md) for the security model. Release actions that
upload anything are documented separately in [RELEASE.md](./RELEASE.md) and are
never run automatically by tests or build scripts.

## Credits

- [SamRewritten](https://github.com/PaulCombal/SamRewritten) by PaulCombal and
  contributors — GPL-3.0-only, bundled unmodified for the CLI helper.
- Steam library/achievement names and artwork are read at runtime from the
  user's local Steam client and Valve's public CDN; no Steam artwork is
  redistributed in this package.
- Built for [DeepSeek Harness](https://github.com/deepseek-ai) plugin support.
