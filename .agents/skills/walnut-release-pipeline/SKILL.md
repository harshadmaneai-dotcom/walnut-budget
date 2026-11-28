---
name: walnut-release-pipeline
description: Run, inspect, repair or roll back a Walnut release: scripts/release.mjs, the tag-triggered .github/workflows/release.yml, version bump, GitHub Release assets, the APK mirror in public/updates and latest.json update feed. Use when preparing a release, a tag workflow failed, updaters do not see a new version, or a published release must be corrected.
license: MIT
metadata:
  category: release
  project: walnut
---

# Walnut release pipeline

## Knowledge (verified from this repo)

`npm run release [patch|minor|major|x.y.z] [--dry-run]` (`scripts/release.mjs`) requires: branch
`main`, clean tree, local `main` equal to `origin/main`, `android/app/walnut-debug.jks` present,
then runs `typecheck` + `test`, writes the version into `package.json` **and**
`package-lock.json`, commits `Release v<version>`, tags `v<version>`, pushes both, and waits up to
35 minutes for the release assets `latest.yml`, `Walnut-Setup.exe`, `Walnut.apk`. It then verifies
`latest.yml` advertises the version, the release has all three assets, GitHub's "latest" is this
tag, and warns if `https://walnut-budget.vercel.app/updates/latest.json` lags.

`.github/workflows/release.yml` (tag `v*` or manual dispatch, `concurrency: release`):

1. **verify** — tag name must equal `package.json` version (this is why you never tag by hand).
2. **android** — Node 22, Java 21, installs `platforms;android-36`, `ELECTRON_SKIP_BINARY_DOWNLOAD=1`,
   `npm run android:sync` with `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` repo variables,
   `assembleRelease`, then fails on: wrong `versionName`, wrong `versionCode`, `debuggable=true`,
   a nested `assets/public/updates/*.apk`, missing v2/v3 signature schemes, or a signer SHA-256
   different from `EXPECTED_APK_CERT`.
3. **desktop** — Node 22 on `windows-latest`, `npm ci`, web build, `desktop:compile`,
   `electron-builder --win nsis --publish never`, copies the versioned exe to `Walnut-Setup.exe`,
   asserts `latest.yml` version.
4. **publish** — `softprops/action-gh-release` with `make_latest: true` and six files (APK ×2,
   installer ×2, blockmap, latest.yml); verifies the live release with retries (APK 200, latest.yml
   version, `/releases/latest` tag); mirrors the APK into `public/updates/Walnut-<v>.apk` +
   `Walnut.apk`, regenerates `latest.json` (`version`, `apk`, `bytes`, `sha256`), commits that to
   `main`; optionally triggers `VERCEL_DEPLOY_HOOK`; then waits up to 8 minutes for the live feed to
   advertise the version and for both APK URLs to answer 200.

Both apps read that one release: desktop through `latest.yml`, Android through `latest.json` +
mirrored APK, with the GitHub release as fallback. The site feed exists because GitHub's API allows
60 unauthenticated requests/hour/IP and mobile carrier NAT shares addresses.

## Instructions

1. Preconditions: `npm run preflight` (includes the signing fingerprint check), then
   `npm run release patch --dry-run` to see the bump without changing anything.
2. Real release: `npm run release patch` and follow it to completion; do not run a second release
   concurrently (`concurrency: release` serialises them, but versions would collide).
3. If the workflow fails: read the failing job (verify/android/desktop/publish). Fix the cause,
   then re-run the workflow for the same tag; the release script can be re-run afterwards but will
   refuse a duplicate version — bump again only if the version never published.
4. If the feed lags after a successful publish, deploy the site (or set `VERCEL_DEPLOY_HOOK`) and
   re-run the publish job; the workflow intentionally fails rather than leaving phones on the
   rate-limited GitHub path.
5. Confirm the finished state: release assets present, `latest.json` version/sha256/size correct,
   both mirror URLs 200, and `npm run preflight` clean on the new version.

## Rules

- Never publish a GitHub Release by hand, never delete/refresh the "latest" flag elsewhere, never
  move a tag that users may have installed.
- Never ship a release without `latest.yml` and `Walnut.apk` — one platform would be stranded.
- Never edit `public/updates/latest.json` by hand; it is generated from the published APK bytes.
- A bad release is fixed forward with a new patch version. Installed apps cannot downgrade, and
  pulling a release leaves users without a feed. Only remove a release that no user could have
  installed yet (a publish job that failed verification before the mirror commit).
- Rollback of code: `git revert <commit>` + a new patch release. Rollback of docs/config edits
  that never shipped: plain `git checkout`.
