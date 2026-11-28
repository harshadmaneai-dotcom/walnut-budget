---
name: walnut-desktop-release
description: Build, package, sign and validate the Walnut Windows installer (Electron 45 + electron-builder 26 NSIS + electron-updater). Use for installer requests, electron-builder or NSIS failures, installer/installer.nsh and running-app checks, latest.yml/blockmap checks, SmartScreen or code-signing questions, upgrade/uninstall testing, and macOS DMG work.
license: MIT
metadata:
  category: packaging
  platform: windows
  project: walnut
---

# Walnut desktop build & release

## Knowledge (verified from this repo)

- Renderer: built `dist/**` loaded from disk via `win.loadFile(..., {hash:'dashboard'})`.
  Main/preload are TypeScript in `electron/`, compiled by `tsconfig.electron.json` to
  `dist-electron/` as CommonJS; `desktop:compile` also writes `dist-electron/package.json` with
  `{"type":"commonjs"}`. Skipping that step breaks the packaged app with an ESM error.
- electron-builder config lives inside `package.json` (`build`): `appId app.walnut.desktop`,
  `productName Walnut`, NSIS `oneClick:false`, `allowToChangeInstallationDirectory:true`,
  `artifactName Walnut-Setup-${version}.${ext}`, `include installer/installer.nsh`, output
  `release/`, `files: dist/**/*, dist-electron/**/*, !dist/updates/**/*`.
- `installer/installer.nsh` replaces electron-builder's running-app check. Two historical defects
  it fixes: PowerShell 5.1 `.Count` misses a single process, and a main process that outlives
  `quitAndInstall()` keeps files locked. It also deletes the legacy uninstaller registry values so
  a broken old uninstaller cannot block an upgrade. Keep all three behaviours.
- Updates: `electron-updater` with the GitHub provider, `autoDownload = false`,
  `autoInstallOnAppQuit = true`, check at 4 s and every 6 h, single-instance lock, every permission
  request denied. `release/latest.yml` is what the updater reads; the release **must** be the
  repo's "latest".
- Unsigned: there is no code-signing certificate, so Windows SmartScreen warns on first install.
  That is a distribution reality to document, not a build defect. macOS (`npm run desktop:mac`) has
  no signing/notarization either and can only be built on macOS.

## Instructions

1. `npm run preflight` first (it also flags a stale `release/`).
2. Delete or move the old `release/` output before building. A stale `latest.yml` from an older
   version misleads every later verification (this actually happened: 2.0.16 metadata next to a
   2.1.1 package).
3. `npm run desktop` (web build → `desktop:compile` → `npx electron-builder --win nsis`).
4. Verify before claiming success:
   - `release/Walnut-Setup-<version>.exe` exists, size is plausible (~80–130 MB), and
     `release/latest.yml` `version:` equals `package.json`, with `sha512` and a `.blockmap` present.
   - `release/win-unpacked/Walnut.exe` launches and the window shows the expected version
     (Settings → Desktop app reads `app.getVersion()` via preload).
   - Installer behaviour **warning:** NSIS keys the desktop shortcut, Start Menu entry and the
     Apps & Features uninstall entry by *product name*, not by install directory. Installing to a
     scratch directory with `/D=` and then uninstalling therefore deletes the shortcuts and
     uninstall entry of a real install that was already on the machine (this happened once).
     Prefer `release/win-unpacked/Walnut.exe` for launch checks. Test the installer itself only on
     a machine/user with no real install, or reinstall to the default location afterwards
     (`Walnut-Setup-<v>.exe /S`, no `/D`, which restores shortcuts + registry and keeps user data).
   - When the installer is tested, verify the version, that it launches, and that `%APPDATA%\Walnut`
     is retained.
   - Upgrade: install the previous version first, then the new one over it; the installer must
     close a running Walnut tree instead of failing with "Walnut cannot be closed".
5. In CI, desktop validation is: `--publish never`, copy to the stable `Walnut-Setup.exe` name, and
   `grep "version: $VERSION" latest.yml`. Never run `electron-builder --publish always` locally.

## Rules

- Do not switch to one-click, change `appId`/`productName`/`artifactName`, or add a second
  publisher of "latest" — both updaters read the same GitHub Release.
- Do not remove `installer/installer.nsh` or fall back to the built-in PowerShell check.
- Do not enable `autoDownload`; the user taps once on the update banner.
- Do not paste certificates or signing passwords into the repo; signing is absent by design today.

## Failure triage

NSIS/installer/updater errors → `walnut-build-troubleshooting`. Deep reference:
`docs/packaging/README.md`.
