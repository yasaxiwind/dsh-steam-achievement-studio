# Operating notes

These notes supplement the README. The DSH plugin-detail document
(`docs/DETAIL.md` / `docs/DETAIL.zh.md`) contains the single preview illustration
expected by DSH Plugin Manager. This page is the longer technical summary.

## Steam achievement studio `0.5.0` (manual only)

A native DeepSeek Harness page for browsing and manually managing a local Steam
library and its achievements. No Agent tools, prompts, hooks, timers or
automatic/background writes exist.

- **Bundled engine:** ships unmodified SamRewritten CLI v1.6.9 (win32-x64) and
  manages it as a hidden helper. Steam must be installed, running and signed in.
  The unmodified official tag source archive is bundled at
  `engine/source/SamRewritten-v1.6.9-source.tar.gz`; see `BUILDING.md`.
- **Views and artwork:** Gallery (poster wall + right-hand detail) and List.
  Page Settings stores view, artwork visibility and time display only in this
  browser. Artwork uses official Steam CDNs with header/monogram/vector
  fallbacks; Classic list (no images) makes zero artwork requests. Covers load
  eagerly; icons remain lazy.
- **Filters and selection:** All / Not unlocked / Unlocked / Rare (<10%) /
  Protected, plus achievement search; protected rows are tagged and disabled.
  Select individual rows or **Select current** for all visible non-protected
  results (up to 5,000 selected IDs per action).
- **Manual selected actions:** Unlock selected or Relock selected within one
  game. Confirmation dialogs start with focus on Cancel, trap Tab and never POST
  on Cancel/Escape/backdrop. The Host issues a one-time 120-second token after
  fresh preflight; if the live preview differs from the dialog or includes
  skipped items, the UI shows the Host's final list and asks again before
  applying. The engine receives explicit IDs only, in batches of at most 50
  (≤200 per bridge call).
- **Danger zone:** Collapsible section with Unlock all / Relock all. The user
  must type the exact `UNLOCK <AppID>` or `LOCK <AppID>` phrase; the Host
  validates it and performs only a read-only fresh preflight (≤5,000 eligible,
  else TOO_MANY). A final review screen shows the live items and skipped reasons
  before the user clicks the last confirmation. These actions never invoke
  engine `unlock-all`/`lock-all`; they batch explicit IDs. Relock-all only
  relocks currently unlocked non-protected achievements and does not clear stats
  or protected items. Partial batch failures stop further batches, mark
  remaining IDs `skipped: not-executed`, still read back and record honest
  history.
- **Backups:** manual backup, automatic pre-unlock/pre-lock/pre-restore
  snapshots. Per-game backup picker offers raw JSON export (browser download),
  import of a validated single-app export into a new `imported-…json` backup
  (`reason:'imported'`; no Steam write; `import-backup` history), and restore
  with a second confirmation. Restore applies achievement states and writable
  stats from the engine export (engine limitation), not historical unlock times;
  the UI states this before confirmation. Import/restore failure is reported
  honestly; read-back failure keeps the last UI list and shows the failure.
- **Settings:** appearance, time display (Local/UTC; applied to
  unlock/history/backup times), engine/Steam status with re-check, local data
  directory, Steam-language note, risk notice and no-agent/no-automation
  statement. Stored in `localStorage` key `dsh-steam-achievements:prefs:v1` as
  `{view, artwork, timeDisplay}`; older preferences load with `local` time.
- **About & licenses:** footer button opens a read-only dialog backed by
  `GET /api/steam-achievements/legal` and the bundled `legal/legal.json`. It
  shows the GPL-3.0-only program notice, copyright, warranty disclaimer, source
  access, full GPLv3 text and the third-party notices summary. The route takes
  no parameters and does not touch Steam or backups.
- **History:** local append-only `history.jsonl` with `backup`, `unlock`,
  `lock`, `restore`, `import-backup`, `unlock-all`, `lock-all` entries:
  timestamp, game, per-item outcomes/reasons (including `not-executed`),
  read-back status, backup/restore file names, engine version and honest failure
  messages. No automatic rollback; no rotation yet.
- **Data:** `%LOCALAPPDATA%\DSH\steam-achievement-studio\` contains `backups/`
  and `history.jsonl`; no credentials or confirmation tokens are persisted.
  Tokens exist only in Host memory.
- **Safety:** no Agent tools, prompts, hooks, schedules, automatic execution or
  background retries. One busy lock serializes confirmations/apply/manual
  backup/import; strict JSON bodies; validated backup filenames only; no
  arbitrary paths. All unlocking/relocking is performed by the user in the UI.
  Automated verification uses FakeBridge and an isolated jsdom fake-fetch client
  only; real writes are manual.
- **Known follow-ups / limits:** history rotation/streaming; read-only GET
  concurrency with writes; engine bridge import path whitelist
  defense-in-depth (HTTP cannot supply paths); pre-write snapshot re-filter is
  implemented for achievements; restore read-back compares the backup's
  permission-0 achievements; backup export contains game data and should be
  kept private. Selected-ID confirmations are capped at 5,000 IDs by the service
  and 256 KB by the JSON body (very long IDs reduce the practical count); import
  content is capped at 2,000,000 characters inside a 2.5 MiB JSON body
  (escape-heavy near-limit files can hit the transport cap first).
- **License:** GPL-3.0-only. Contains SamRewritten by PaulCombal and
  contributors (GPL-3.0-only). Unofficial project, not affiliated with or
  endorsed by Valve or SamRewritten. Artwork is loaded at runtime and not
  redistributed by this package. See `LICENSE`, `NOTICE`,
  `THIRD_PARTY_LICENSES/README.md`, and `BUILDING.md`.
