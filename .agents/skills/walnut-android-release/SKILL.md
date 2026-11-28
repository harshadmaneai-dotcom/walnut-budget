---
name: walnut-android-release
description: Build, sign, verify, install and update the Walnut Android APK (Capacitor 8 + Gradle, committed keystore, versionCode = major*10000+minor*100+patch). Use for any APK or AAB request, version/versionCode change, signing or signature-mismatch problem, emulator install/launch test, native plugin change, or Android release debugging.
license: MIT
metadata:
  category: packaging
  platform: android
  project: walnut
---

# Walnut Android build & release

## Knowledge (verified from this repo)

- App id `app.walnut.mobile`; `minSdk 24`, `targetSdk 36`, `compileSdk 36`; Java 21; AGP 8.13.0;
  Gradle wrapper 8.14.3 (`android/gradle/wrapper/gradle-wrapper.properties`). Do not upgrade the
  wrapper or AGP as part of a packaging task.
- SDK path comes from `android/local.properties` (`sdk.dir=C:/AndroidSdk/sdk`, gitignored).
  There is no JDK on PATH on this machine unless one was installed; `npm run preflight` reports it.
- Version: `android/app/build.gradle` parses `../package.json`. `versionName` is the package
  version; `versionCode` is `major*10000 + minor*100 + patch` (2.1.1 → 20101). Minor/patch ≥ 100
  would collide with the next major — preflight rejects that.
- Signing: the keystore is `android/app/walnut-debug.jks`, tracked on purpose, alias `walnut`,
  password `walnut`. The `release` signing config uses it with v1+v2+v3 enabled. Its certificate is
  pinned in CI as `EXPECTED_APK_CERT`
  (`D2FFD9F3…973C0`). Changing the key breaks every installed app's ability to update.
- `release` build type: `debuggable false`, `minifyEnabled false`.
- Native code is real, not decorative: `ApkUpdaterPlugin` (DownloadManager update with SHA-256 +
  signature checks), `UpiTrackerPlugin`, `UpiNotificationListener` (notification access),
  `MainActivity` registers both plugins manually. `android/app/src/main/assets/capacitor.plugins.json`
  is `[]` and correct — manual registration does not use it. Manifest carries
  `REQUEST_INSTALL_PACKAGES`, a `FileProvider`, and the notification-listener service metadata.
- Artifact: `android/app/build/outputs/apk/release/app-release.apk` (AAB:
  `…/bundle/release/app-release.aab`). CI publishes it as `Walnut.apk` and `Walnut-<version>.apk`.

## Instructions

1. `npm run preflight` — stop and fix the environment if it fails; it names the exact command.
2. `npm run apk:release` (runs web build → deletes `dist/updates` → `cap sync` → `assembleRelease`).
   For an AAB only, `npm run apk:bundle`. Never `assembleDebug` for distribution.
3. `node scripts/android.mjs verify` — mirrors the CI gates locally: `versionName`/`versionCode`,
   `debuggable=false`, no `assets/public/updates/*.apk`, v2+v3 signatures, signer SHA-256 equals the
   pinned certificate. A release that fails any of these must not be handed out.
4. `npm run apk:install` (boots the `walnut` AVD if needed, `adb install -r`, launches
   `app.walnut.mobile/.MainActivity`), then `adb shell dumpsys package app.walnut.mobile | grep -E
   'versionName|versionCode'` and confirm the version you just built.
5. Upgrade path: install the previous APK, sign in / create a local entry, then install the new one
   with `-r`; confirm the app still launches and the data is intact. A signature mismatch is not a
   build bug — it means the installed build came from another key.
6. Report what ran and what did not (physical device, Play Protect, installer interaction).

## Rules

- Do not bump `versionCode` by hand in Gradle; bump `package.json` (or `npm run release`).
- Do not add nested APKs or `dist/updates` to the bundle; do not relax the signature/checksum
  checks in `ApkUpdaterPlugin` to make an install "work".
- Do not edit generated files (`capacitor.settings.gradle`, `capacitor.build.gradle`,
  `assets/public/**`); edit the web sources and `cap sync` again.
- Adding a native plugin: implement or install it, register it in `MainActivity` (or rely on
  Capacitor auto-registration for official plugins), run `cap sync`, rebuild, and verify the plugin
  is present at runtime with `adb logcat | grep -i capacitor`.

## Failure triage

Gradle/JDK/SDK/sync/signature errors → use `walnut-build-troubleshooting`. Deep reference:
`docs/packaging/README.md`.
