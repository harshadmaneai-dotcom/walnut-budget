#!/usr/bin/env node
/**
 * Packaging preflight. Read-only: it inspects the environment, the version scheme, the signing
 * identity and leftover build output, then exits 1 if a hard requirement is missing.
 *
 *   npm run preflight
 *
 * Why this exists: every one of these failures used to surface as a cryptic Gradle or
 * electron-builder error, or worse, as a "successful" build that read stale metadata.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rows = [];
const add = (level, area, message, remedy) => rows.push({ level, area, message, remedy });
const pass = (area, message) => add('ok', area, message);
const warn = (area, message, remedy) => add('warn', area, message, remedy);
const fail = (area, message, remedy) => add('fail', area, message, remedy);

const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => existsSync(path.join(ROOT, p));
const probe = (command, args, options = {}) =>
  spawnSync(command, args, { encoding: 'utf8', windowsHide: true, ...options });

/** Newest version-named subdirectory, e.g. build-tools/36.0.0. */
function newestDir(parent) {
  if (!parent || !existsSync(parent)) return null;
  const versions = readdirSync(parent)
    .filter((name) => /^\d+(\.\d+)*$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return versions.length > 0 ? path.join(parent, versions[versions.length - 1]) : null;
}

/* ---------------------------------------------------------------- Node ---- */
const pinnedNode = exists('.nvmrc') ? read('.nvmrc').trim().split('.')[0] : null;
const nodeMajor = process.versions.node.split('.')[0];
if (pinnedNode && nodeMajor !== pinnedNode) {
  warn(
    'node',
    `node ${process.versions.node} is not the pinned ${pinnedNode}`,
    'CI builds releases with the pinned version; match it to keep local output comparable.',
  );
} else {
  pass('node', `node ${process.versions.node}`);
}

if (!existsSync(path.join(ROOT, 'node_modules'))) {
  fail('deps', 'node_modules is missing', 'run npm ci (or npm install)');
} else {
  pass('deps', 'node_modules present');
}

/* ------------------------------------------------------------- version ---- */
const pkg = JSON.parse(read('package.json'));
const version = /^(\d+)\.(\d+)\.(\d+)$/.exec(pkg.version);
if (!version) {
  fail('version', `package.json version "${pkg.version}" is not MAJOR.MINOR.PATCH`);
} else {
  const [major, minor, patch] = version.slice(1).map(Number);
  if (minor > 99 || patch > 99) {
    fail(
      'version',
      `${pkg.version} needs minor and patch below 100 to stay unique as a versionCode`,
      'bump the major instead, or the APK would alias the next major version.',
    );
  } else {
    pass('version', `${pkg.version} → versionCode ${major * 10000 + minor * 100 + patch}`);
  }
}

/* --------------------------------------------------------------- SDK ------ */
function sdkDir() {
  const localProps = exists('android/local.properties') ? read('android/local.properties') : '';
  const configured = /^sdk\.dir=(.+)$/m.exec(localProps)?.[1];
  for (const candidate of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, configured]) {
    if (!candidate) continue;
    const cleaned = candidate.trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
    if (existsSync(cleaned)) return cleaned;
  }
  return null;
}

const sdk = sdkDir();
let buildTools = null;
if (!sdk) {
  fail(
    'sdk',
    'Android SDK not found',
    'set sdk.dir in android/local.properties (it is gitignored), or export ANDROID_HOME.',
  );
} else {
  pass('sdk', sdk);
  const platform = path.join(sdk, 'platforms', 'android-36');
  if (!existsSync(platform)) {
    fail('sdk', 'platforms/android-36 is missing', 'sdkmanager "platforms;android-36"');
  } else {
    pass('sdk', 'platforms/android-36 installed');
  }
  buildTools = newestDir(path.join(sdk, 'build-tools'));
  const aapt2 = buildTools && path.join(buildTools, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
  if (!aapt2 || !existsSync(aapt2)) {
    fail('sdk', 'build-tools are missing (aapt2 not found)', 'sdkmanager "build-tools;36.0.0"');
  } else {
    pass('sdk', `build-tools ${path.basename(buildTools)}`);
  }
  const adb = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  if (!existsSync(adb)) {
    warn('sdk', 'platform-tools/adb is missing', 'install platform-tools; device install tests will not run.');
  } else {
    pass('sdk', 'adb available');
  }
}

/* ---------------------------------------------------------------- JDK ----- */
function findJavaHome() {
  const roots = [
    'C:/Program Files/Eclipse Adoptium',
    'C:/Program Files/Java',
    'C:/Program Files/Microsoft',
    'C:/Program Files/Android/Android Studio/jbr',
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Eclipse Adoptium'),
    path.join(process.env.USERPROFILE ?? '', '.jdks'),
  ];
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    candidates.push(root);
    try {
      for (const name of readdirSync(root)) candidates.push(path.join(root, name));
    } catch {
      // An unreadable install directory is simply skipped.
    }
  }
  const hasJava = (dir) =>
    existsSync(path.join(dir, 'bin', 'java.exe')) || existsSync(path.join(dir, 'bin', 'java'));
  return candidates.find(hasJava) ?? null;
}

const javaHome = findJavaHome();
const javaVersion = (() => {
  if (javaHome) {
    const out = probe(path.join(javaHome, 'bin', 'java'), ['-version']);
    return out.status === 0 ? `${out.stdout}${out.stderr}` : '';
  }
  const out = probe('java', ['-version']);
  return out.status === 0 ? `${out.stdout}${out.stderr}` : '';
})();
const javaMajor = /version "(\d+)/.exec(javaVersion)?.[1] ?? null;

if (!javaVersion) {
  fail(
    'jdk',
    'No JDK found (java is not on PATH and JAVA_HOME is unset)',
    'winget install EclipseAdoptium.Temurin.21.JDK — then reopen the shell. Android needs Java 21.',
  );
} else if (Number(javaMajor) < 21) {
  fail(
    'jdk',
    `Java ${javaMajor} found, Android needs 21`,
    'install a JDK 21 and point JAVA_HOME at it (Android Studio’s jbr also works).',
  );
} else {
  pass('jdk', `Java ${javaMajor}${javaHome ? ` at ${javaHome}` : ' on PATH'}`);
}

const keytool = javaHome
  ? path.join(javaHome, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool')
  : 'keytool';

/* ------------------------------------------------------------ signing ----- */
const KEYSTORE = 'android/app/walnut-debug.jks';
const gradle = exists('android/app/build.gradle') ? read('android/app/build.gradle') : '';
const storePassword = /storePassword\s+['"]([^'"]+)['"]/.exec(gradle)?.[1];
const keyAlias = /keyAlias\s+['"]([^'"]+)['"]/.exec(gradle)?.[1];
const pinned = /EXPECTED_APK_CERT:\s*([0-9A-Fa-f]{64})/.exec(
  exists('.github/workflows/release.yml') ? read('.github/workflows/release.yml') : '',
)?.[1]?.toUpperCase();

if (!exists(KEYSTORE)) {
  fail(
    'signing',
    `${KEYSTORE} is missing`,
    'restore it from git history. Never generate a new key: Android refuses updates from another signer.',
  );
} else if (!javaVersion || !storePassword || !keyAlias) {
  warn('signing', 'keystore present, fingerprint not checked', 'install a JDK to run keytool.');
} else {
  const listed = probe(keytool, [
    '-list',
    '-v',
    '-keystore',
    path.join(ROOT, KEYSTORE),
    '-storepass',
    storePassword,
    '-alias',
    keyAlias,
  ]);
  const fingerprint = /(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}/.exec(listed.stdout ?? '')?.[0]?.replace(
    /:/g,
    '',
  ).toUpperCase();
  if (!fingerprint) {
    warn('signing', 'could not read the keystore certificate', 'check the alias/password in build.gradle.');
  } else if (!pinned) {
    warn('signing', 'EXPECTED_APK_CERT not found in release.yml', 'CI would not gate on the certificate.');
  } else if (fingerprint !== pinned) {
    fail(
      'signing',
      `keystore signs as ${fingerprint}, CI pins ${pinned}`,
      'restore the committed keystore. A changed certificate breaks every installed app’s update path.',
    );
  } else {
    pass('signing', `keystore matches the pinned certificate ${fingerprint.slice(0, 16)}…`);
  }
}

/* ------------------------------------------------------- stale output ----- */
const latestYml = path.join(ROOT, 'release', 'latest.yml');
if (existsSync(latestYml)) {
  const advertised = /^version:\s*(\S+)/m.exec(readFileSync(latestYml, 'utf8'))?.[1];
  if (advertised && advertised !== pkg.version) {
    warn(
      'output',
      `release/latest.yml advertises ${advertised}, package is ${pkg.version}`,
      'delete release/ before the next desktop build; stale metadata misleads verification.',
    );
  } else if (advertised) {
    pass('output', `release/latest.yml matches ${advertised}`);
  }
}
if (exists('dist/updates')) {
  warn(
    'output',
    'dist/updates exists (APK mirror copy)',
    'npm run android:sync deletes it before cap sync; never ship it inside the APK.',
  );
}

/* ---------------------------------------------------------------- git ----- */
const status = probe('git', ['status', '--porcelain'], { cwd: ROOT });
if (status.status === 0 && (status.stdout ?? '').trim()) {
  warn('git', 'working tree is dirty', 'npm run release refuses a dirty tree; commit before releasing.');
}
const branch = probe('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT });
if (branch.status === 0) {
  const name = (branch.stdout ?? '').trim();
  if (name !== 'main') warn('git', `on branch ${name}`, 'releases are cut from main only.');
  else pass('git', 'on main');
}

/* -------------------------------------------------------------- report ---- */
const symbol = { ok: '✓', warn: '!', fail: '✗' };
console.log('\nWalnut packaging preflight\n');
for (const row of rows) {
  console.log(`  ${symbol[row.level]} ${row.area.padEnd(8)} ${row.message}`);
  if (row.remedy) console.log(`      → ${row.remedy}`);
}
const failures = rows.filter((row) => row.level === 'fail').length;
const warnings = rows.filter((row) => row.level === 'warn').length;
console.log(
  `\n${failures === 0 ? 'Ready to package' : `${failures} blocker(s) to fix`}, ${warnings} warning(s).\n`,
);
process.exit(failures === 0 ? 0 : 1);
