# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub Security Advisories on the repository (`Security` → `Report a vulnerability`). If private advisories are unavailable, open an issue with the `security` label and keep exploit details minimal until a private channel is arranged. Include the DSH version, plugin version and clear reproduction steps. Do not include npm tokens, GitHub credentials, Steam credentials or real backup files.

## Security model

- **Manual-only writes.** The plugin registers no Agent tools, prompts, hooks, schedules or automatic/background write retries. Steam unlocks, relocks, restores and backup imports run only after explicit manual actions in the plugin UI. The maintainer's automated tests use a fake engine bridge and an isolated jsdom/Fake-fetch client; they never unlock, relock or restore a real Steam account.
- **Local data.** The plugin stores local backups and `history.jsonl` under the user's local DSH data directory (`%LOCALAPPDATA%\DSH\steam-achievement-studio` on Windows). It does not collect telemetry or upload achievements, stats, backups or credentials. When official artwork is enabled, the browser fetches public image URLs from Steam's CDN; the selected app/achievement IDs are part of those image URL requests. Choosing **Classic list (no images)** or turning artwork off makes no artwork requests.
- **No Steam credentials.** The plugin never asks for a Steam password, API key or Steam Guard code. SamRewritten is bundled and managed as a hidden local helper for the signed-in Steam client. The bridge verifies the bundled executable's SHA-256 against `engine/manifest.json` before first use in a Host lifetime.
- **Host routes.** All API routes under `/api/steam-achievements/` are registered as same-origin authenticated DSH Host routes. Request bodies are strictly parsed and size-limited. Write routes share a single busy lock. Confirmation tokens are 32-byte random values held only in Host memory, bound to action, AppID and explicit IDs or backup file, single-use, and expire after 120 seconds. Protected achievements are filtered out of previews, tokens, writes and pre-write re-filtering.
- **Backups and import/export.** Backups are local files with validated names; backups contain game achievement/stat data and should be kept private. Export downloads raw JSON through the browser. Import validates UTF-8 JSON shape, format version, a single matching AppID and size limits, then saves a new local backup; importing never writes Steam. Destructive restore (engine `import`) writes achievement states and writable stats from the chosen backup after confirmation and an automatic pre-restore backup; it does not restore historical unlock times.
- **Engine boundary.** The engine bridge only constructs explicit-ID unlock/lock batches (at most 200 IDs per engine call; the Host service uses batches of 50), validated backup export/import, and read-only list/status commands. Product-level "unlock all"/"relock all" actions use explicit-ID batches and never call engine all-commands. No Agent-facing surface can invoke these actions.

## Known limitations

- History (`history.jsonl`) is append-only without automatic rotation yet; large bulk operations can make it large.
- The `buildImportArgs` bridge function validates absolute normalized paths, backup filename syntax and embedded AppID but does not itself re-check that a path is inside the backups directory. HTTP clients cannot supply arbitrary paths; the Host always passes paths produced by the validated local store. This remains a defense-in-depth follow-up.
- Automated tests cannot prove how a real Steam installation/account behaves. Steam and game rules, account risk and manual verification remain the user's responsibility.
- The bundled engine is an unmodified third-party binary. Its provenance, hashes and corresponding source are documented in [BUILDING.md](./BUILDING.md), [NOTICE](./NOTICE) and `engine/manifest.json`.
