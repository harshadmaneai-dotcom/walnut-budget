---
name: walnut-build-troubleshooting
description: Diagnose Walnut build and packaging failures: missing JDK or Android SDK, Gradle/AGP errors, Capacitor sync drift, APK "App not installed", signature mismatch, nested update APK, NSIS running-app and upgrade failures, latest.yml/auto-update and update-feed problems. Use on any packaging error before changing configuration.
license: MIT
metadata:
  category: troubleshooting
  project: walnut
---

# Walnut build troubleshooting

Work outside-in: reproduce the exact command, read the first real error, check the environment,
then the project files. Prefer the smallest fix; never "fix" a signing or update problem by
loosening a check.

## Android

| Symptom | Cause | Fix |
| --- | --- | --- |
| `java`/`keytool` not found, `JAVA_HOME` unset | No JDK on this machine | `winget install EclipseAdoptium.Temurin.21.JDK`, reopen the shell; or point `JAVA_HOME` at an installed JDK 21 (Android Studio's `jbr` works). `npm run preflight` reports this. |
| `SDK location not found` | `android/local.properties` missing or wrong | `sdk.dir=C:/AndroidSdk/sdk` with forward slashes. It is gitignored; never commit it. |
| `platforms;android-36` missing | SDK incomplete | `sdkmanager "platforms;android-36" "build-tools;36.0.0"` with the SDK's `cmdline-tools`. |
| `cap sync` errors or stale web build inside the APK | Web bundle not rebuilt | `npm run apk:release` (it builds first). Never hand-edit `assets/public/**`. |
| Generated Gradle files look wrong | `cap sync` owns them | Re-run sync; edit `capacitor.config.ts`/web sources instead. |
| Gradle OOM / daemon issues | Memory/daemon on CI | Keep `-Xmx1536m`; CI uses `--no-daemon`. Do not disable the wrapper. |
| APK won't install: "App not installed" | Different signing key, install blocked, or Play Protect | `node scripts/android.mjs verify` for the cert; compare with the installed app (`apksigner verify --print-certs`); tell the user to allow installs from Walnut or install from the download page once. |
| Android refuses the update silently | Installed build signed by another key | Expected. The plugin reports `SIGNATURE_MISMATCH` and the UI sends the user to the download page for a one-time manual install. Never regenerate the keystore to "fix" it. |
| CI rejects signature | Cert changed or APK built with a different key | Restore `android/app/walnut-debug.jks`; the pinned value is `EXPECTED_APK_CERT` in `release.yml`. |
| CI: nested APK in bundle | `dist/updates` got copied | `npm run android:sync` deletes it; do not remove that step or ship the mirror inside the app. |
| versionCode/versionName mismatch | Hand-edited Gradle or a bumped version without re-sync | Fix `package.json`, rerun the build; never hardcode versions in Gradle. |

## Desktop / Windows

| Symptom | Cause | Fix |
| --- | --- | --- |
| Packaged app white screen / ESM error | `dist-electron/package.json` marker missing | Run `npm run desktop:compile`, not `tsc` alone. |
| `latest.yml` advertises an old version | Stale `release/` directory | Delete `release/` and rebuild; `npm run preflight` warns about this. |
| Installer says "Walnut cannot be closed" | A Walnut process (possibly elevated) holds files | `installer/installer.nsh` closes the tree with taskkill; if the app was run elevated the installer cannot close it — close it and retry. Do not revert to PowerShell's `.Count` check. |
| Upgrade blocked by old uninstaller | Walnut 2.0.14/2.0.15 shipped the broken check | The installer deletes legacy `UninstallString` values; keep that behaviour. |
| Updater error / no update found | Release not marked latest, missing `latest.yml`, or GitHub 403 | Check the release is latest, `latest.yml` version, and rate limits; the app also reads the site feed. |
| SmartScreen "unknown publisher" | Installer is unsigned | Document it; only a code-signing certificate changes it. |
| macOS build fails | Needs macOS + signing/notarization | Build on a Mac; this is unsupported from Windows. |

## Shared

- **update-feed mismatch** — the APK mirror, `latest.json`, and the GitHub release are published by
  one job. If they disagree, run the publish job again; never hand-edit `latest.json`.
- **Path and shell issues** — npm scripts run through `cmd.exe` on Windows; keep cross-platform
  logic in `scripts/*.mjs`, use forward slashes in config paths.
- **Lockfile drift** — use `npm ci` (CI) or `npm install` without changing versions; do not
  regenerate `package-lock.json` to make a build pass.

## Do not

- Open `assembleDebug` releases, disable `debuggable false`, or publish a debuggable APK.
- Regenerate/replace the keystore, change `applicationId`/`appId`, or bump the version scheme.
- Delete or rewrite a published tag or the "latest" flag to make a release look right.
- Comment out CI verification steps (signature pin, non-debuggable, nested-APK, feed checks) to get
  a green build.
- Commit keystores' replacement, secrets, `.env*`, or local `sdk.dir`.

Deep reference: `docs/packaging/troubleshooting.md`.
