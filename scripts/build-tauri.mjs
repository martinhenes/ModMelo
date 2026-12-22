// Assembles the desktop web bundle (www-tauri) for Tauri from the shared renderer:
// copies src/renderer and the vendor scripts, bundles src/tauri/tauri-api.js
// (window.api on top of Tauri) and loads it before renderer.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { fixBootHash } from './ext-boot-hash.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const www = path.join(root, 'www-tauri');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Google OAuth client (optional): environment variables, or google-oauth.local.json in the
// project folder ({ "clientId": "…", "clientSecret": "…" }, git-ignored) for local builds
let googleLocal = {};
try {
  googleLocal = JSON.parse(fs.readFileSync(path.join(root, 'google-oauth.local.json'), 'utf8'));
} catch {
  /* not there: sync stays off unless the environment has the client */
}
const googleId = process.env.MODMELO_GOOGLE_CLIENT_ID || googleLocal.clientId || '';
const googleSecret = process.env.MODMELO_GOOGLE_CLIENT_SECRET || googleLocal.clientSecret || '';

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });
fs.cpSync(path.join(root, 'src', 'renderer'), www, { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules/hls.js/dist/hls.min.js'), path.join(www, 'vendor/hls.min.js'));
fs.copyFileSync(path.join(root, 'node_modules/chiptune3/libopenmpt.worklet.js'), path.join(www, 'vendor/libopenmpt.worklet.js'));

await build({
  entryPoints: [path.join(root, 'src/tauri/tauri-api.js')],
  outfile: path.join(www, 'tauri-api.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['safari15', 'chrome110'],
  minify: true,
  legalComments: 'none',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Google sign-in for sync (optional): an OAuth client of type "Desktop app"
    __GOOGLE_CLIENT_ID__: JSON.stringify(googleId),
    __GOOGLE_CLIENT_SECRET__: JSON.stringify(googleSecret)
  },
  logLevel: 'warning'
});

let html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
html = html.replace('<script src="vendor/hls.min.js"></script>', '<script src="tauri-api.js"></script>\n  <script src="vendor/hls.min.js"></script>');
if (!html.includes('tauri-api.js')) throw new Error('index.html: vendor/hls.min.js script tag not found');
fs.writeFileSync(path.join(www, 'index.html'), html);
fixBootHash(www); // the plugins' runtime, by its hash in the CSP (ext-boot-hash.mjs)

const size = (p) => (fs.statSync(path.join(www, p)).size / 1024).toFixed(0) + ' KB';
console.log(`www-tauri ready · tauri-api.js ${size('tauri-api.js')}`);
