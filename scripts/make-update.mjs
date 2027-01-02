#!/usr/bin/env node
// Signs a release's update packages and writes the update manifest (latest.json) that every
// ModMelo checks: the desktop apps through tauri-plugin-updater (src-tauri/src/update.rs), the
// Android app through Updater.java. Run it on the folder of release files, then upload the
// folder's contents (packages, .sig files and latest.json) to sampl.cz/modmelo/downloads/,
// latest.json last. A release candidate (X.Y.Z-rc.N) gets rc.json instead: only those who switched
// candidates on read it, and latest.json stays as it is.
//
//   node scripts/make-update.mjs <folder> [--version X.Y.Z] [--base URL]
//
// --base: where the files will be (default https://sampl.cz/modmelo/downloads/); for tests.
//
// The folder holds the files as on the download page (the CI artifacts and the APK):
//   ModMelo-X.Y.Z-arm64.app.tar.gz, ModMelo-X.Y.Z-x64.app.tar.gz   macOS (the app, for updates)
//   ModMelo-Setup-X.Y.Z.exe                                         Windows installer
//   ModMelo-X.Y.Z-x86_64.AppImage, ModMelo-X.Y.Z-arm64.AppImage     Linux
//   ModMelo-X.Y.Z-amd64.deb, ModMelo-X.Y.Z-arm64.deb
//   ModMelo-X.Y.Z.apk                                               Android
// A missing file leaves its system out of the manifest (it then hears of no update).
// The key is scripts/updater.key (not in git): without it no update can be signed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const bi = args.indexOf('--base');
const BASE = bi >= 0 ? args[bi + 1].replace(/\/?$/, '/') : 'https://sampl.cz/modmelo/downloads/';
const dir = args.find((a, i) => !a.startsWith('--') && !['--version', '--base'].includes(args[i - 1]));
const vi = args.indexOf('--version');
const version = vi >= 0 ? args[vi + 1] : JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!dir || !fs.existsSync(dir)) {
  console.error('Usage: node scripts/make-update.mjs <folder> [--version X.Y.Z]');
  process.exit(2);
}
const key = path.join(root, 'scripts/updater.key');
if (!fs.existsSync(key)) {
  console.error('scripts/updater.key is missing: updates cannot be signed');
  process.exit(1);
}

// manifest key → file (tauri-plugin-updater looks for {os}-{arch}-{bundle} first, then {os}-{arch})
const PLATFORMS = {
  'darwin-aarch64-app': `ModMelo-${version}-arm64.app.tar.gz`,
  'darwin-aarch64': `ModMelo-${version}-arm64.app.tar.gz`,
  'darwin-x86_64-app': `ModMelo-${version}-x64.app.tar.gz`,
  'darwin-x86_64': `ModMelo-${version}-x64.app.tar.gz`,
  'windows-x86_64-nsis': `ModMelo-Setup-${version}.exe`,
  'linux-x86_64-appimage': `ModMelo-${version}-x86_64.AppImage`,
  'linux-aarch64-appimage': `ModMelo-${version}-arm64.AppImage`,
  'linux-x86_64-deb': `ModMelo-${version}-amd64.deb`,
  'linux-aarch64-deb': `ModMelo-${version}-arm64.deb`
};

const signed = new Map();
function signature(file) {
  if (signed.has(file)) return signed.get(file);
  const f = path.join(dir, file);
  execFileSync('npx', ['tauri', 'signer', 'sign', '-f', key, '-p', '', '--app-version', version, f], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  const sig = fs.readFileSync(`${f}.sig`, 'utf8').trim();
  signed.set(file, sig);
  return sig;
}

const platforms = {};
for (const [k, file] of Object.entries(PLATFORMS)) {
  if (!fs.existsSync(path.join(dir, file))) {
    console.warn(`– ${k}: ${file} missing, left out`);
    continue;
  }
  platforms[k] = { url: BASE + encodeURIComponent(file), signature: signature(file) };
  console.log(`✓ ${k}: ${file}`);
}

// The release notes: the version's section of CHANGELOG.md, as plain text
function notes() {
  const text = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  // a candidate: the section of the version it is for, or what is not released yet
  const heads = version.includes('-') ? [`${version} `, `${version.split('-')[0]} `, 'Unreleased'] : [`${version} `];
  const start = heads.map((h) => text.indexOf(`\n## ${h}`)).find((i) => i >= 0) ?? -1;
  if (start < 0) return '';
  const end = text.indexOf('\n## ', start + 4);
  return text
    .slice(text.indexOf('\n', start + 1) + 1, end < 0 ? undefined : end)
    .replace(/\*\*/g, '')
    .trim();
}

const manifest = {
  version,
  notes: notes(),
  pub_date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  changelog: 'https://github.com/martinhenes/ModMelo/blob/main/CHANGELOG.md',
  platforms
};
const apk = `ModMelo-${version}.apk`;
if (fs.existsSync(path.join(dir, apk))) {
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, apk))).digest('hex');
  manifest.android = { url: BASE + encodeURIComponent(apk), sha256 };
  console.log(`✓ android: ${apk}`);
} else {
  console.warn(`– android: ${apk} missing, left out`);
}
const out = version.includes('-') ? 'rc.json' : 'latest.json';
fs.writeFileSync(path.join(dir, out), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${out} for ${version}: ${Object.keys(platforms).length} desktop entries${manifest.android ? ' + Android' : ''}`);
