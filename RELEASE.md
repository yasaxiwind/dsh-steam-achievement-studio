# Release checklist — dsh-steam-achievement-studio 0.5.0

Everything below runs from this repository root (`dsh-steam-achievement-studio`).
**Nothing in this repository publishes automatically.** Commands marked
**publish** upload public content and must be run manually by the owner after
the review/sign-off gates below. The release-prep agent stopped before any of
those actions.

## 0. Release identity and prerequisites

- npm package: `dsh-steam-achievement-studio` (unscoped, public; registry returned 404 for this name at preparation time).
- GitHub repository (planned): `yasaxiwind/dsh-steam-achievement-studio` (GitHub API returned 404 for the repo name at preparation time; owner `yasaxiwind` taken from the existing `dsh-data-console` release setup — confirm this is the intended account before pushing).
- Version/tag: `0.5.0` / `v0.5.0`.
- License: `GPL-3.0-only`. Read `BUILDING.md`, `NOTICE`, `THIRD_PARTY_LICENSES/README.md` and `VERIFICATION.md` before publishing.
- GitHub repository settings after creation: add topic `dsh-plugin`; keep Issues enabled.
- Never commit tokens, `.npmrc`, backup files or real Steam data. Prefer npm Trusted Publishing (GitHub OIDC); if using a temporary granular token it must be scoped, short-lived, and revoked after publishing. Do not put it in git or logs.

## 1. Local preflight (safe; no upload)

```sh
npm ci --ignore-scripts
npm run release:check      # syntax + backend/UI tests + verify:package + market/legal snapshot checks
npm pack --dry-run          # inspect exact npm file list
npm run release:assets      # writes only ignored ./dist-release/
```

`release:assets` runs `npm pack --ignore-scripts` after `release:check`, then builds:

- `dist-release/dsh-steam-achievement-studio-0.5.0.tgz` — installable plugin package.
- `dist-release/dsh-steam-achievement-studio-0.5.0-source.tar.gz` — complete corresponding source snapshot (plugin source, extracted official SamRewritten v1.6.9 tag tree, upstream source archive, and the 256 locked `.crate` archives that carry upstream license files). The build script uses a matching local cache (`../research/license-prep/crates` or `SAS_VENDOR_CRATES_DIR`) when present; otherwise it downloads each crate from crates.io and verifies its Cargo.lock SHA-256, failing if any cannot be fetched or verified. Four inactive crates without notice files in their archives are omitted. This asset therefore works in CI as well as locally (network access to crates.io is required for a cold build).
- `dist-release/SamRewritten-v1.6.9-source.tar.gz` — original upstream tag archive.
- `dist-release/SHA256SUMS.txt` and `dist-release/RELEASE.json` — asset hashes and provenance.

Review `RELEASE.json` (including `gitCommit`/`gitDirty` after the commit below),
the `npm pack --dry-run` list, and `tar -tzf` of the source archive. **Do not
publish if the package is missing any of**:

- `LICENSE` (unchanged GPL-3.0-only full text) and final `NOTICE`;
- `THIRD_PARTY_LICENSES/README.md`, its checksum manifest, crate license files, SPDX texts, Rust toolchain notices and extra upstream notices;
- `engine/source/SamRewritten-v1.6.9-source.tar.gz` and `engine/source/SOURCE_MANIFEST.json` (with the expected hashes);
- `engine/win32-x64/samrewritten-cli.exe` matching `engine/manifest.json`, and `engine/manifest.json` saying `modified: false`;
- `legal/legal.json` matching the current `LICENSE`, `NOTICE` and third-party README;
- `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg`, `icon.svg`, `locale/{en,zh}.json`, `market/index.json`, READMEs and release docs.

`release:check` fails if any of those are stale or missing. Snapshot files are
regenerated with `npm run market:build` and `npm run legal:build` after
changing versions/metadata/notices.

## 2. Pre-push repository hygiene (required)

This repository was initialized locally for release preparation; no remote has
been pushed. Before pushing, verify what will be committed:

```powershell
git status --short
git ls-files
git log --oneline --decorate -3
git ls-files | Select-String -Pattern '(^|/)(\.env|\.npmrc|node_modules|dist-release|browser-screenshots|scratch|__pycache__|coverage)/|\.(tgz|log|pem|key|p12|pfx|bak)$'
git grep -n -I -E 'npm_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
git grep -n -I -E 'C:\\Users\\[^\\]+|D:\\[A-Za-z]|CNKI|重点外文|电动缸'
```

- `dist/` and `dist-release/`, `node_modules/`, `*.log`, `*.tgz` (outside
  `engine/source/`) are ignored and must not be tracked.
- The tracked tree must not contain real Steam account data, real backups,
  personal screenshots, local absolute paths, tokens or credentials. The only
  Steam-related data in the repository is synthetic test fixtures and public
  source/license text.
- `engine/source/SamRewritten-v1.6.9-source.tar.gz` and the engine executable
  are intentionally tracked release inputs. Their hashes are checked by
  `verify:package`.
- If a tracked file ever contains a real token, revoke/rotate it immediately
  and rewrite history before pushing; deleting it in a later commit is not
  enough.

## 3. Commit and local tag

After all checks and the manual review are complete, create the release commit
and annotated tag locally. Do not publish from a dirty tree.

```powershell
git add <reviewed files>                  # avoid blindly `git add -A`
git commit -m "dsh-steam-achievement-studio 0.5.0"
git tag -a v0.5.0 -m "dsh-steam-achievement-studio 0.5.0"
git status --short                        # should be clean
```

`release:assets` was run before tagging in step 1; re-run it after the commit
so `RELEASE.json` records the released commit and `gitDirty: false` (it only
updates ignored `dist-release/`). If the commit changes tracked content, the
old tag is not yet published and can be moved locally; once pushed, never move
or reuse a public tag/version. The preparation state may already contain a
local `v0.5.0` tag created after the reviewed commit; verify with `git show v0.5.0`.

## 4. npm publish — **publish** (owner manual action)

Choose one path; do not run both simultaneously.

**A. GitHub Actions OIDC / NPM_TOKEN on tag** — recommended if the workflow
and npm trusted publisher/secret are configured. Pushing tag `v0.5.0` triggers
`.github/workflows/release.yml`: it runs tests/verification, rebuilds assets,
publishes to npm if this version does not already exist, and creates the GitHub
Release with assets. Configure npm Trusted Publishing for this repository and
workflow, or add a scoped `NPM_TOKEN` repository secret with bypass-2FA permission
for publishing only (do not reuse an account-level token).

```powershell
# publish: owner only, after review
git remote add origin https://github.com/yasaxiwind/dsh-steam-achievement-studio.git
git push -u origin main
git push origin v0.5.0
```

**B. Manual CLI publish** — if not using the workflow:

```powershell
# publish: owner only, after review
npm login                    # or configure a scoped granular token in the environment/CI
npm publish ./dist-release/dsh-steam-achievement-studio-0.5.0.tgz --access public
```

Then create the GitHub Release manually with the already-built assets from
`dist-release/` (see step 6). On a later tag push the workflow skips npm when
that version already exists and **leaves an existing GitHub Release and its
assets untouched**; if you need to replace/add assets on an existing Release,
upload the reviewed local `dist-release/` files manually. If you use path A
(tag push first), the workflow itself runs `release:assets` (fetching and
checksum-verifying crates from crates.io when no cache exists), publishes that
exact tarball, and then creates the Release with the CI-built assets. Choose
one path; do not mix them midway.

The workflow's npm step currently uses the repository secret `NPM_TOKEN`
(`NODE_AUTH_TOKEN`) with `--provenance`. npm Trusted Publishing (OIDC) is an
alternative, but its interaction with this workflow's `setup-node` auth setup
is not tested here; if you choose OIDC, configure npm's trusted publisher for
owner `yasaxiwind`, workflow `release.yml`, environment/repository as required
by npm, remove or conditionalize the `NODE_AUTH_TOKEN` env, and test a dry/pilot
run before relying on it. Never commit a token.

After publishing check:

```powershell
npm view dsh-steam-achievement-studio@0.5.0 version dist.tarball dist.integrity dist.shasum
```

Confirm the registry `dist.shasum`/`dist.integrity` match the `sha1`/`integrity`
fields recorded for `dsh-steam-achievement-studio-0.5.0.tgz` in
`dist-release/RELEASE.json` (the registry tarball is the verified local tarball).
If you used a temporary npm token, revoke it after verification.

## 5. Clean-profile install smoke — owner manual check

On a machine with DSH and Steam (or a disposable VM/profile):

```powershell
dsh plugin --profile release-smoke add ./dist-release/dsh-steam-achievement-studio-0.5.0.tgz
# after npm publish:
dsh plugin --profile release-smoke add dsh-steam-achievement-studio@0.5.0
```

Open a separate profile, check Plugins lists **Steam 成就工坊 / Steam achievement studio**
and its icon, open the panel, verify read-only UI, settings, backup list/export
of a synthetic/local backup, **About & licenses** dialog with GPLv3 and notices,
and close/reopen. Do not run destructive unlock/relock/restore on an account you
cannot afford to lose; any real write remains the owner's manual decision. Record
the result in `VERIFICATION.md` if this smoke test is performed before release.
Remove the smoke profile and tarball-copied plugin afterwards.

## 6. GitHub repository, tag and Release — **publish** (owner only)

```powershell
# publish: creates public remote state
git remote add origin https://github.com/yasaxiwind/dsh-steam-achievement-studio.git
git push -u origin main
git push origin v0.5.0
```

If not using the workflow to create the Release, create it after the tag is
pushed and attach **all** release assets from `dist-release/`:

- `dsh-steam-achievement-studio-0.5.0.tgz`
- `dsh-steam-achievement-studio-0.5.0-source.tar.gz`
- `SamRewritten-v1.6.9-source.tar.gz`
- `SHA256SUMS.txt`
- `RELEASE.json`

```powershell
# publish: owner only
gh release create v0.5.0 `
  dist-release/dsh-steam-achievement-studio-0.5.0.tgz `
  dist-release/dsh-steam-achievement-studio-0.5.0-source.tar.gz `
  dist-release/SamRewritten-v1.6.9-source.tar.gz `
  dist-release/SHA256SUMS.txt `
  dist-release/RELEASE.json `
  --title "dsh-steam-achievement-studio 0.5.0" `
  --notes-file release-notes.md
```

Do not create the Release with only the npm tarball: the source archive,
upstream source archive, checksums and release metadata are part of the
license/source-offer package. Check the published asset list and download one
asset to verify its SHA-256 matches `SHA256SUMS.txt`.

## 7. DSH marketplace listings — **publish** (owner only, optional)

- **Self-hosted index**: `market/index.json` is a format-1 DSH market index.
  After tag `v0.5.0` is public, use
  `https://raw.githubusercontent.com/yasaxiwind/dsh-steam-achievement-studio/v0.5.0/market/index.json`
  under **Plugins → Discover → Index sources**. It can also be served by jsDelivr.
- **awesome-dsh-plugin**: the repository must be public, have topic
  `dsh-plugin`, and be at least one day old. Open a PR that adds **exactly one**
  new YAML file `data/plugins/yasaxiwind__dsh-steam-achievement-studio.yml` with
  only `url`, `name`, `category`, `description.en`, `description.zh` (see
  `market/README.md` for the prepared content). Do not edit generated READMEs
  or add generated npm/version/tarball fields. After merge, the nightly probe
  maps npm automatically; allow 1–2 days for catalog/site lag and do not open
  duplicate PRs.

## 8. Post-release checks and rollback notes

- `npm view dsh-steam-achievement-studio@0.5.0` shows the version and the
  registry tarball hash matches `RELEASE.json`.
- GitHub `v0.5.0` tag and Release exist; all assets are present and match
  `SHA256SUMS.txt`; release workflow/CI status is green.
- A clean-profile install from the registry succeeds (step 5).
- Marketplace listing (if submitted) points at `yasaxiwind/dsh-steam-achievement-studio`
  and eventually reports `npm`/`version` mapped by the nightly probe.
- npm versions are immutable. If a defect is found after publishing, do not
  reuse `0.5.0`; prepare `0.5.1` with a new changelog entry and assets.
  `npm unpublish` requires interactive owner authentication and should not be
  attempted with a bypass-2FA publish token.
- Revoke any temporary npm token used for publishing; keep GitHub credentials
  private.

## License gate (do not skip)

Before any **publish** command, confirm:

1. `LICENSE` is the unchanged GPL-3.0-only text and `NOTICE` reflects the final
   distribution (no draft/placeholder wording).
2. The npm tarball contains `engine/source/SamRewritten-v1.6.9-source.tar.gz`,
   `NOTICE`, `legal/legal.json` and `THIRD_PARTY_LICENSES/`; the GitHub Release
   contains the source archive and upstream source archive alongside the binary
   tarball.
3. `THIRD_PARTY_LICENSES/README.md` accurately states the scope, evidence,
   included notices and remaining limitations (unmodified upstream binary,
   no independent rebuild, known platform-only crates, Rust toolchain notices,
   aws-lc extra notices). This is engineering preparation, not legal advice.
4. The UI **About & licenses** dialog loads the final GPL/third-party notices
   (read-only legal route) and the owner has reviewed them.
5. The owner has manually reviewed `VERIFICATION.md`, the hygiene scan and the
   final assets. Do not use `--ignore-scripts` as an excuse to skip review of
   the published file list.
