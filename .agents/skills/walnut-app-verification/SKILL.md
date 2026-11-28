---
name: walnut-app-verification
description: Prove a Walnut artifact is actually usable before reporting success: APK/AAB and installer integrity, version and signature checks, install/launch, data persistence, upgrade paths, and stating honestly what could not be tested. Use after any build, before saying a release or artifact is ready.
license: MIT
metadata:
  category: quality
  project: walnut
---

# Walnut artifact verification

A green compile is not a shippable artifact. Every claim below needs evidence from a command you
ran, not an inference from the build log.

## Checklist (stop at the first failure and fix the cause)

**Both platforms**

- [ ] `npm run preflight` passes (environment, version scheme, keystore fingerprint, stale output).
- [ ] `npm run typecheck` and `npm test` pass.
- [ ] Artifact filename and version match `package.json`; size is plausible for the format.
- [ ] What CI would check locally also passes (see the released-workflow gates).

**Android**

- [ ] `node scripts/android.mjs verify` — `versionName`, `versionCode`, `debuggable=false`,
      no nested update APK, v2+v3 signatures, signer matches the pinned certificate.
- [ ] Install over the previous build (`adb install -r`), launch, and confirm the version shown in
      Settings → Android app equals the build.
- [ ] Data survives: sign in or create a local entry before upgrading, then relaunch after the
      reinstall; the entry is still there.
- [ ] Critical native paths still work: update banner/check (if the network allows), UPI settings
      card opens, notification-access state reads correctly.

**Desktop**

- [ ] `release/Walnut-Setup-<version>.exe` exists with a `.blockmap`; `latest.yml` version matches.
- [ ] Installer installs into a scratch directory, the app launches, Settings shows the version.
- [ ] Upgrade over the previous version works and closes a running instance.
- [ ] Uninstall removes the app tree; user data (`%APPDATA%\Walnut`) behaves as intended.

## What cannot be proven here — say so explicitly

| Surface | Why | How to phrase |
| --- | --- | --- |
| Physical Android device | Only the `walnut` emulator is available | "Installed and launched on the emulator; not tested on a physical device." |
| SmartScreen / code signing | Installer is unsigned | "Unsigned installer; SmartScreen will warn." |
| macOS DMG | Requires macOS + signing | "Not built or tested on macOS." |
| End-to-end auto-update | Requires publishing a tag/release | "Update feed and updater logic reviewed; no live update was performed." |
| Play Protect / store review | No Play distribution | "Sideload-only distribution; no store review." |

## Reporting format

1. **Built** — exact command and artifact path.
2. **Verified** — each check with the command output that proves it (version numbers, cert
   fingerprint, install result).
3. **Not tested** — from the table above, plus anything the environment blocked.
4. **Next step** — what remains for a human (physical device, release tag, store listing).

Never describe an artifact as "ready", "working" or "tested" beyond the rows you actually executed.
