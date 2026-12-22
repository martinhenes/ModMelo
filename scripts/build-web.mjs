// Assembles the web version (www-web) from the desktop renderer: copies src/renderer and the
// vendor scripts, bundles src/web/web-api.js (window.api for a plain browser) and loads it
// before renderer.js. The folder is static: serve it from any path.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { fixBootHash } from './ext-boot-hash.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const www = path.join(root, 'www-web');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });
fs.cpSync(path.join(root, 'src', 'renderer'), www, { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules/hls.js/dist/hls.min.js'), path.join(www, 'vendor/hls.min.js'));
fs.copyFileSync(path.join(root, 'node_modules/chiptune3/libopenmpt.worklet.js'), path.join(www, 'vendor/libopenmpt.worklet.js'));

await build({
  entryPoints: [path.join(root, 'src/web/web-api.js')],
  outfile: path.join(www, 'web-api.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'firefox115', 'safari16'],
  minify: true,
  legalComments: 'none',
  define: { __MODMELO_VERSION__: JSON.stringify(version) },
  logLevel: 'warning'
});

let html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
// Not linked from anywhere and not for search engines
html = html.replace('<meta charset="utf-8" />', '<meta charset="utf-8" />\n  <meta name="robots" content="noindex, nofollow" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />');
html = html.replace('<script src="vendor/hls.min.js"></script>', '<script src="web-api.js"></script>\n  <script src="vendor/hls.min.js"></script>');
fs.writeFileSync(path.join(www, 'index.html'), html);
fixBootHash(www); // the plugins' runtime, by its hash in the CSP (ext-boot-hash.mjs)
// What an open page compares itself with to know that a newer player is up (update in web-api.js)
fs.writeFileSync(path.join(www, 'version.json'), JSON.stringify({ version }) + '\n');

const size = (p) => (fs.statSync(path.join(www, p)).size / 1024).toFixed(0) + ' KB';
console.log(`www-web ready · ModMelo ${version} · web-api.js ${size('web-api.js')}`);
