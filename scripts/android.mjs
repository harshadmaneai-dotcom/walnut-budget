#!/usr/bin/env node
/**
 * Android packaging helper, cross-platform (npm scripts run through cmd.exe on Windows, so the
 * wrapper and adb must be invoked from Node rather than a shell string).
 *
 *   node scripts/android.mjs release   gradlew assembleRelease
 *   node scripts/android.mjs bundle    gradlew bundleRelease (AAB; not used by the release pipeline)
 *   node scripts/android.mjs verify    local mirror of the release.yml APK gates
 *   node scripts/android.mjs install   adb install -r the release APK and launch it
 *
 * It never edits a version: package.json is the only version source (see AGENTS.md).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = path.join(ROOT, 'android');
const WIN = process.platform === 'win32';
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => existsSync(p);

const APK = path.join(ANDROID, 'app/build/outputs/apk/release/app-release.apk');
const AAB = path.join(ANDROID, 'app/build/outputs/bundle/release/app-release.aab');
const PACKAGE_ID = /applicationId\s+"([^"]+)"/.exec(read('android/app/build.gradle'))?.[1] ?? 'app.walnut.mobile';

function sdkDir() {
  const localProps = exists(path.join(ANDROID, 'local.properties'))
    ? readFileSync(path.join(ANDROID, 'local.properties'), 'utf8')
    : '';
  const configured = /^sdk\.dir=(.+)$/m.exec(localProps)?.[1];
  for (const candidate of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, configured]) {
    if (!candidate) continue;
    const cleaned = candidate.trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
    if (exists(cleaned)) return cleaned;
  }
  return null;
}

function newestDir(parent) {
  if (!parent || !exists(parent)) return null;
  const versions = readdirSync(parent)
    .filter((name) => /^\d+(\.\d+)*$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return versions.length > 0 ? path.join(parent, versions[versions.length - 1]) : null;
}

function findJavaHome() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  const roots = [
    'C:/Program Files/Eclipse Adoptium',
    'C:/Program Files/Java',
    'C:/Program Files/Android/Android Studio/jbr',
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Eclipse Adoptium'),
    path.join(process.env.USERPROFILE ?? '', '.jdks'),
  ];
  for (const root of roots) {
    if (!root || !exists(root)) continue;
    candidates.push(root);
    try {
      for (const name of readdirSync(root)) candidates.push(path.join(root, name));
    } catch {
      // Unreadable install directories are skipped.
    }
  }
  const hasJava = (dir) => exists(path.join(dir, 'bin', WIN ? 'java.exe' : 'java'));
  return candidates.find(hasJava) ?? null;
}

function need(condition, message, remedy) {
  if (condition) return;
  console.error(`\n✗ ${message}\n  → ${remedy}\n`);
  process.exit(1);
}

function gradle(task) {
  const javaHome = findJavaHome();
  need(
    javaHome || spawnSync('java', ['-version'], { encoding: 'utf8' }).status === 0,
    'No JDK found, so Gradle cannot run.',
    'winget install EclipseAdoptium.Temurin.21.JDK and reopen the shell (Android needs Java 21).',
  );

  // The project path contains spaces, so the .bat wrapper cannot be spawned through cmd
  // unquoted. Run exactly what gradlew runs — the wrapper's main class — with argument arrays,
  // which keeps spaces intact on every platform.
  const wrapperJar = path.join(ANDROID, 'gradle/wrapper/gradle-wrapper.jar');
  need(exists(wrapperJar), 'The Gradle wrapper JAR is missing.', 'Restore android/gradle/wrapper from git.');
  const java = javaHome ? path.join(javaHome, 'bin', WIN ? 'java.exe' : 'java') : 'java';

  console.log(`\n▸ gradle ${task}${javaHome ? `  (JAVA_HOME=${javaHome})` : ''}\n`);
  const result = spawnSync(
    java,
    [
      '-Dorg.gradle.appname=gradlew',
      '-classpath',
      wrapperJar,
      'org.gradle.wrapper.GradleWrapperMain',
      task,
      '--console=plain',
    ],
    {
      cwd: ANDROID,
      stdio: 'inherit',
      env: { ...process.env, ...(javaHome ? { JAVA_HOME: javaHome } : {}) },
    },
  );
  if (result.status !== 0) {
    console.error(`\n✗ gradlew ${task} failed (exit ${result.status}).`);
    console.error('  → See .agents/skills/walnut-build-troubleshooting/SKILL.md\n');
    process.exit(result.status ?? 1);
  }
  const artifact = task.startsWith('bundle') ? AAB : APK;
  need(
    exists(artifact),
    `Gradle succeeded but ${path.relative(ROOT, artifact)} does not exist.`,
    'Check the build variant and the output path in android/app/build.gradle.',
  );
  console.log(`\n✓ ${path.relative(ROOT, artifact)}  ${(statSync(artifact).size / 1024 / 1024).toFixed(1)} MB\n`);
}

/* --------------------------------------------------------------- verify ---- */
function zipEntries(file) {
  const buffer = readFileSync(file);
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip archive');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const names = [];
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    names.push(buffer.toString('utf8', offset + 46, offset + 46 + nameLength).replace(/\\/g, '/'));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

function verify() {
  need(exists(APK), 'No release APK to verify.', 'Run npm run apk:release first.');
  const sdk = sdkDir();
  need(sdk, 'Android SDK not found.', 'Set sdk.dir in android/local.properties.');
  const buildTools = newestDir(path.join(sdk, 'build-tools'));
  need(buildTools, 'No build-tools installed.', 'sdkmanager "build-tools;36.0.0"');
  const bin = (name) => path.join(buildTools, WIN ? `${name}.exe` : name);
  const aapt2 = bin('aapt2');
  const javaHome = findJavaHome();
  const java = javaHome ? path.join(javaHome, 'bin', WIN ? 'java.exe' : 'java') : 'java';
  // apksigner is a shell script/.bat on Windows; its JAR is the portable entry point and its
  // arguments (including this project's space-containing path) stay intact without a shell.
  const apksignerJar = path.join(buildTools, 'lib', 'apksigner.jar');
  need(exists(apksignerJar), 'apksigner.jar is missing from build-tools.', 'Reinstall build-tools;36.0.0.');
  const env = { ...process.env, ...(javaHome ? { JAVA_HOME: javaHome } : {}) };

  const pkg = JSON.parse(read('package.json'));
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  const expectedCode = major * 10000 + minor * 100 + patch;
  const pinned = /EXPECTED_APK_CERT:\s*([0-9A-Fa-f]{64})/.exec(
    read('.github/workflows/release.yml'),
  )?.[1]?.toUpperCase();

  const failures = [];
  const check = (label, ok, detail) => {
    console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(label);
  };

  console.log(`\nVerifying ${path.relative(ROOT, APK)} (${(statSync(APK).size / 1024 / 1024).toFixed(1)} MB)\n`);

  const badging = spawnSync(aapt2, ['dump', 'badging', APK], { encoding: 'utf8', env }).stdout ?? '';
  const versionName = /versionName='([^']*)'/.exec(badging)?.[1];
  const versionCode = /versionCode='([^']*)'/.exec(badging)?.[1];
  const limit = Number(/minSdkVersion:'(\d+)'/.exec(badging)?.[1]);
  const target = Number(/targetSdkVersion:'(\d+)'/.exec(badging)?.[1]);
  check('versionName matches package.json', versionName === pkg.version, `${versionName} vs ${pkg.version}`);
  check('versionCode matches the scheme', String(versionCode) === String(expectedCode), `${versionCode} vs ${expectedCode}`);
  console.log(`    minSdk ${limit}, targetSdk ${target}, package ${PACKAGE_ID}`);

  const tree = spawnSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', APK], {
    encoding: 'utf8',
    env,
  }).stdout ?? '';
  check('not debuggable', !/debuggable[^=]*=\s*true/i.test(tree));
  check(
    'install-packages permission present',
    /REQUEST_INSTALL_PACKAGES/.test(tree),
    'the in-app updater needs it',
  );

  let entries = [];
  try {
    entries = zipEntries(APK);
  } catch (error) {
    failures.push('APK readable');
    console.log(`  ✗ APK readable — ${error.message}`);
  }
  check(
    'no nested update APK in assets',
    !entries.some((name) => /^assets\/public\/updates\/.*\.apk$/i.test(name)),
  );
  check(
    'web bundle bundled',
    entries.some((name) => name === 'assets/public/index.html'),
    'cap sync must copy dist/',
  );

  const signed = spawnSync(java, ['-jar', apksignerJar, 'verify', '--print-certs', '--verbose', APK], {
    encoding: 'utf8',
    env,
  });
  const output = `${signed.stdout ?? ''}${signed.stderr ?? ''}`;
  check('apksigner verify exits 0', signed.status === 0);
  check('v2 signature scheme', /Verified using v2 scheme \(APK Signature Scheme v2\): true/.test(output));
  check('v3 signature scheme', /Verified using v3 scheme \(APK Signature Scheme v3\): true/.test(output));
  const signer = /SHA-256 digest:\s*([0-9A-Fa-f:]+)/.exec(output)?.[1]?.replace(/:/g, '').toUpperCase();
  check(
    'signer is the pinned certificate',
    Boolean(pinned) && signer === pinned,
    signer ? `${signer.slice(0, 16)}…` : 'no signer found',
  );

  if (failures.length > 0) {
    console.error(`\n✗ ${failures.length} check(s) failed: ${failures.join(', ')}\n`);
    process.exit(1);
  }
  console.log('\n✓ APK passes every gate the release workflow enforces.\n');
}

/* -------------------------------------------------------------- install ---- */
function adbPath() {
  const sdk = sdkDir();
  const fromSdk = sdk && path.join(sdk, 'platform-tools', WIN ? 'adb.exe' : 'adb');
  return fromSdk && exists(fromSdk) ? fromSdk : WIN ? 'adb.exe' : 'adb';
}

function adb(args, options = {}) {
  return spawnSync(adbPath(), args, { encoding: 'utf8', ...options });
}

function connectedDevice() {
  const out = adb(['devices']).stdout ?? '';
  return out
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts[0] && parts[1] === 'device')?.[0];
}

function startEmulator() {
  const sdk = sdkDir();
  const emulator = sdk && path.join(sdk, 'emulator', WIN ? 'emulator.exe' : 'emulator');
  need(exists(emulator ?? ''), 'No device connected and no emulator installed.', 'Start an emulator or connect a phone with adb.');
  const avd = process.env.WALNUT_AVD ?? 'walnut';
  console.log(`▸ starting emulator "${avd}" (first boot can take a minute) …`);
  spawn(emulator, ['-avd', avd, '-no-boot-anim', '-no-snapshot-save'], {
    detached: true,
    stdio: 'ignore',
  }).unref();
  adb(['wait-for-device'], { timeout: 180_000 });
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const booted = (adb(['shell', 'getprop', 'sys.boot_completed']).stdout ?? '').trim();
    if (booted === '1') return;
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 2000)']);
  }
  need(false, 'The emulator did not finish booting.', 'Start it manually (emulator -avd walnut) and retry.');
}

function install() {
  need(exists(APK), 'No release APK to install.', 'Run npm run apk:release first.');
  if (!connectedDevice()) startEmulator();
  const device = connectedDevice();
  need(device, 'No adb device.', 'Connect a phone or start the walnut emulator.');

  console.log(`\n▸ adb install -r on ${device}`);
  const installed = adb(['install', '-r', APK], { stdio: 'inherit' });
  if (installed.status !== 0) {
    console.error('\n✗ Install failed. "INSTALL_FAILED_UPDATE_INCOMPATIBLE" means the installed build');
    console.error('  was signed by a different key — see walnut-build-troubleshooting. Do not change the keystore.\n');
    process.exit(installed.status ?? 1);
  }
  adb(['shell', 'am', 'start', '-n', `${PACKAGE_ID}/.MainActivity`], { stdio: 'inherit' });
  const dump = adb(['shell', 'dumpsys', 'package', PACKAGE_ID]).stdout ?? '';
  const versionName = /versionName=(\S+)/.exec(dump)?.[1];
  const versionCode = /versionCode=(\d+)/.exec(dump)?.[1];
  console.log(`\n✓ installed ${PACKAGE_ID} versionName=${versionName} versionCode=${versionCode}\n`);
}

const command = process.argv[2] ?? 'release';
if (command === 'release') gradle('assembleRelease');
else if (command === 'bundle') gradle('bundleRelease');
else if (command === 'verify') verify();
else if (command === 'install') install();
else {
  console.error('Usage: node scripts/android.mjs <release|bundle|verify|install>');
  process.exit(2);
}
