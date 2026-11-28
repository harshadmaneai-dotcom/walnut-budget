# Packaging troubleshooting

Symptom → cause → fix for this project. Work outside-in: reproduce the exact command, read the
first real error, run `npm run preflight`, then inspect. Prefer the smallest fix and never loosen a
signing or integrity check.

## Environment

| Symptom | Cause | Fix |
| --- | --- | --- |
| `'java' is not recognized`, `keytool` missing, `JAVA_HOME` unset | No JDK on the machine | `winget install EclipseAdoptium.Temurin.21.JDK`, reopen the shell. `scripts/android.mjs` also finds Android Studio's `jbr` and `~/.jdks`. |
| `SDK location not found` | `android/local.properties` missing | `sdk.dir=C:/AndroidSdk/sdk` (forward slashes). Gitignored — never commit it. |
| `Failed to install the following Android SDK packages` | SDK incomplete | `sdkmanager "platforms;android-36" "build-tools;36.0.0"` |
| `npm run android:sync` fails at `cap sync` | Web bundle missing/invalid | Run the build first (`npm run apk:release` does). Check `webDir: 'dist'` in `capacitor.config.ts`. |
| Gradle out of memory / daemon hangs | Default heap too small for the machine | Keep `org.gradle.jvmargs=-Xmx1536m`; CI runs `--no-daemon`. Do not remove the wrapper version pin. |

## Android build and install

| Symptom | Cause | Fix |
| --- | --- | --- |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Installed build signed by a different key | Expected and unfixable in place. The in-app updater reports `SIGNATURE_MISMATCH` and offers the download page for a one-time manual install. Never regenerate the keystore. |
| "App not installed" from a browser download | Install-from-Walnut blocked, different source, or Play Protect | Allow installs from Walnut; uninstall the foreign build once; retry. |
| CI: `APK is signed by …, not the pinned key` | Keystore or signing config changed | Restore `android/app/walnut-debug.jks`. The pin lives in `release.yml` (`EXPECTED_APK_CERT`). |
| CI: `the release APK is debuggable` | `debuggable true` or a debug variant was uploaded | Build `assembleRelease`; never change `debuggable false`. |
| CI: `the APK bundles a nested copy of the update mirror` | `dist/updates` was not deleted before `cap sync` | Keep the delete step in `android:sync`; never copy the mirror into assets. |
| `versionCode` rejected / wrong version installed | Gradle edited by hand, or minor/patch ≥ 100 | Bump `package.json` (preflight guards the ≤99 rule); re-sync and rebuild. |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | Installing an older APK over a newer build | Expected: Android requires a higher `versionCode`. Release forward with a new version; never try to downgrade an installed app. |
| Update check shows nothing | Feeds unreachable or rate-limited | Verify `https://walnut-budget.vercel.app/updates/latest.json`; GitHub's API allows 60 request/hour/IP. |

## Desktop / Windows

| Symptom | Cause | Fix |
| --- | --- | --- |
| White window in the packaged app | `dist-electron/package.json` (`{"type":"commonjs"}`) missing | Run `npm run desktop:compile`, not bare `tsc`. |
| `latest.yml` advertises an older version | Stale `release/` directory | Delete `release/` and rebuild; `npm run preflight` warns about this. |
| "Walnut cannot be closed" during install | A Walnut process holds the files (possibly elevated) | `installer/installer.nsh` taskkills the tree; an elevated instance must be closed by the user. Do not restore electron-builder's PowerShell check — PowerShell 5.1's `.Count` misses a single process. |
| Upgrade blocked by an old uninstaller | Walnut 2.0.14/2.0.15 shipped the broken check | The installer deletes legacy `UninstallString` values; keep that block. |
| Update check errors | Release not "latest", missing `latest.yml`, or GitHub 403 | Check the release is latest and `latest.yml` version; retry later for rate limits. |
| Desktop shortcut, Start Menu entry or Apps & Features row disappeared | A test install was made to a temporary `/D=` directory and then uninstalled. NSIS keys shortcuts and the uninstall entry by product name, not by folder, so the uninstall took the real install's entries with it. | Reinstall to the default location: `Walnut-Setup-<version>.exe /S` (no `/D`). App files and `%APPDATA%\Walnut` are untouched. Avoid temp-dir installs on a machine that already has Walnut. |
| SmartScreen "unknown publisher" | Installer is unsigned | Document it; only a certificate fixes it. |
| `npm run desktop:mac` fails | Needs macOS + signing | Build on a Mac; unsupported here. |

## Release pipeline

| Symptom | Cause | Fix |
| --- | --- | --- |
| `tag vX does not match package.json Y` | Tag pushed by hand | Use `npm run release`; delete only an unpublished tag, then re-release. |
| Release published but feed advertises the old version | Vercel deploy not triggered / mirror commit missing | Set `VERCEL_DEPLOY_HOOK` or deploy the site, then re-run the publish job. |
| `Timed out … waiting for vX` | Workflow failed or is queued | Inspect the failing job; re-run the workflow for that tag. |
| Release script refuses to run | Dirty tree, wrong branch, or local `main` diverged | Commit, switch to `main`, `git pull`, retry. |
| Two releases racing | Manual tag plus script | One release at a time; `concurrency: release` serialises but versions still collide. |

## Do not

- Regenerate or replace the keystore, change `applicationId`/`appId`, or alter the version scheme.
- Disable or delete CI gates: signature pin, non-debuggable check, nested-APK scan, feed
  verification, `make_latest`.
- Publish a GitHub Release by hand, move an installed tag, or hand-edit `public/updates/latest.json`.
- Ship `assembleDebug`, relax the updater's checksum/signature checks, or commit secrets/`.env*`.
- "Fix" a failure by upgrading Gradle, AGP, Electron or Capacitor as a side effect of a packaging
  task. Those are separate, deliberate changes.
