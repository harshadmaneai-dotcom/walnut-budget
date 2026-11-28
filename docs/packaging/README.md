# Packaging architecture

Walnut is one web bundle (`dist/`) shipped three ways: the Vercel site, a Capacitor Android app,
and an Electron desktop app. This document is the reference for building, signing, verifying and
releasing it. Procedures live in `.agents/skills/`; this is the depth behind them.

```
package.json (version)  ──▶  vite build (__APP_VERSION__)  ──▶  dist/
                                   │                            │
                     electron-builder (NSIS)                  cap sync
                                   │                            │
                        release/Walnut-Setup-<v>.exe      android/app/src/main/assets/public
                                   │                            │
                                   │                     gradlew assembleRelease
                                   │                            │
                                   ▼                            ▼
                        GitHub Release v<version>  ◀── release.yml
                                   │
                ┌──────────────────┴──────────────────┐
      latest.yml (electron-updater)        Walnut.apk + public/updates/latest.json
                │                                     │
        desktop checks/install               Android feed + mirrored APK
```

## Prerequisites

| Need | Detail |
| --- | --- |
| Node 22 | Pinned in `.nvmrc`; CI uses the same major. Newer local Node builds the same bundle. |
| Java 21 | Required by AGP 8.13 / Capacitor 8. `winget install EclipseAdoptium.Temurin.21.JDK`. `JAVA_HOME` is optional: the scripts find a JDK 21 (including Android Studio's `jbr`). |
| Android SDK | `C:/AndroidSdk/sdk`, referenced by the gitignored `android/local.properties`. Needs `platforms;android-36`, `build-tools;36.0.0`, `platform-tools`. |
| Emulator (optional) | AVD named `walnut` (x86_64). `npm run apk:install` boots it when nothing is connected. |
| Keystore | `android/app/walnut-debug.jks`, tracked on purpose. Its certificate is the app's identity. |

Run `npm run preflight` before packaging. It checks Node, dependencies, the version scheme, the
Android SDK, the JDK, the keystore fingerprint against the value pinned in
`.github/workflows/release.yml`, stale build output, and the git state. It is read-only and exits
non-zero on a blocker.

## Commands

| Command | What it does |
| --- | --- |
| `npm run preflight` | Environment, version, signing and stale-output check. |
| `npm run build` | Typecheck + production bundle in `dist/`. |
| `npm run android:sync` | Web build, delete `dist/updates`, then `cap sync android`. |
| `npm run apk:release` | Preflight → sync → `assembleRelease` (signed release APK). |
| `npm run apk:bundle` | Same, but `bundleRelease` (AAB, for a Play Store path that does not exist yet). |
| `node scripts/android.mjs verify` | Local mirror of the CI APK gates. |
| `npm run apk:install` | `adb install -r` + launch, prints the installed version. |
| `npm run desktop` | Web build → Electron compile → NSIS installer in `release/`. |
| `npm run desktop:dev` | Build and run the desktop app unpackaged. |
| `npm run desktop:mac` | DMG; must run on macOS, unsigned. |
| `npm run release patch` | Bump, tag, push; CI builds and publishes both platforms. |

## Artifacts

| Artifact | Path | Notes |
| --- | --- | --- |
| Web bundle | `dist/` | Relative asset paths, loaded from disk by Electron. |
| APK | `android/app/build/outputs/apk/release/app-release.apk` | Published as `Walnut.apk` and `Walnut-<version>.apk`. |
| AAB | `android/app/build/outputs/bundle/release/app-release.aab` | Only for a future Play release. |
| Installer | `release/Walnut-Setup-<version>.exe` | Plus `Walnut-Setup.exe` (stable name), `.blockmap`, `latest.yml`. |
| Update feed | `public/updates/latest.json` | Generated from the published bytes: `version`, `apk`, `bytes`, `sha256`. |
| APK mirror | `public/updates/Walnut-<version>.apk`, `Walnut.apk` | Served by Vercel; committed by CI. |

## Versioning

`package.json.version` is the only source. `android/app/build.gradle` derives
`versionName` = that version and `versionCode` = `major*10000 + minor*100 + patch`
(2.1.1 → 20101). Minor and patch must stay below 100 or the code would collide with the next
major; preflight enforces this. Electron and the web bundle read the same value, so a release
cannot ship mismatched builds.

## Signing

- **Android:** `release` build type signs with the committed `walnut-debug.jks` (alias `walnut`) with
  v1+v2+v3. CI pins the certificate (`EXPECTED_APK_CERT`) and fails if it changes, because Android
  refuses an update signed by a different key. The keystore password is a documented weakness; the
  fix is re-encrypting the **same** key (`keytool -importkeystore`), never generating a new one.
- **Desktop:** unsigned. Windows SmartScreen warns on first install; only a code-signing certificate
  changes that, and none is configured. macOS signing/notarization is also absent.

## Verification matrix

| Check | Local | CI | Device |
| --- | --- | --- | --- |
| Typecheck + unit tests | ✅ `npm run typecheck`, `npm test` | ✅ release + ci workflow | — |
| Version/versionCode match | ✅ `android.mjs verify` | ✅ aapt2 badging | ✅ `dumpsys package` |
| Not debuggable | ✅ `android.mjs verify` | ✅ manifest xmltree | — |
| No nested update APK | ✅ `android.mjs verify` | ✅ unzip scan | — |
| v2/v3 signature + pinned cert | ✅ `apksigner --print-certs` | ✅ | — |
| Install / launch | ✅ AVD `walnut` | — | ⚠️ physical device untested |
| Data persistence across upgrade | ✅ emulator | — | ⚠️ untested |
| Installer install / upgrade / uninstall | ✅ silent flags — never to a temp `/D=` dir on a machine with a real install (see troubleshooting) | build only | — |
| SmartScreen reputation | ❌ needs a certificate | ❌ | ❌ |
| Live auto-update | ❌ needs a published tag | gate checks assets/feed | ❌ |

Anything marked ⚠️/❌ must be reported as untested, not implied.

## Release flow

`npm run release <bump>` → `scripts/release.mjs` (clean `main`, in sync, keystore present,
typecheck + tests, version written to `package.json` and the lockfile, commit `Release v<version>`,
tag, push, wait for assets) → `.github/workflows/release.yml` (verify tag, build APK with gates,
build NSIS installer, publish one release as "latest", mirror the APK + feed to `public/updates`,
deploy the site, verify the live feed) → both in-app updaters see it.

## Troubleshooting and limits

- No physical Android device, Play Store listing, or Apple notarization in this project.
- Windows installer size (~120 MB) is Electron itself; the APK is small because Android supplies
  the WebView.
- The update feed exists because GitHub's API allows 60 unauthenticated requests/hour/IP, which
  mobile carrier NAT exhausts; the site feed is primary and GitHub is the fallback.
- Symptom → cause → fix: `docs/packaging/troubleshooting.md`.

## Skills

`AGENTS.md` routes packaging work to five skills in `.agents/skills/`:
`walnut-android-release`, `walnut-desktop-release`, `walnut-release-pipeline`,
`walnut-build-troubleshooting`, `walnut-app-verification`. They are discovered from
`.agents/skills/<name>/SKILL.md` (project skills take precedence; `.claude/skills/` is equivalent)
and appear as `/skill:<name>`. A new session reloads them; `AGENTS.md` is read at session start, so
the routing works even when the runtime does not surface a skill list.
