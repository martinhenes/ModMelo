// Assembles the phone web bundle (mobile/www, the same for Android and iOS) from the desktop
// renderer: copies src/renderer, the vendor scripts, bundles src/mobile/android-api.js
// (window.api for Android and iOS) and wires it into index.html.
// Then: npx cap sync android, or npx cap sync ios
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { fixBootHash } from './ext-boot-hash.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const www = path.join(root, 'mobile', 'www');

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });
fs.cpSync(path.join(root, 'src', 'renderer'), www, { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules/hls.js/dist/hls.min.js'), path.join(www, 'vendor/hls.min.js'));
fs.copyFileSync(path.join(root, 'node_modules/chiptune3/libopenmpt.worklet.js'), path.join(www, 'vendor/libopenmpt.worklet.js'));

// No mini player on the phone (Android, iOS): its layout (a window under 240 px high) is taken out, or a phone
// held sideways would switch to it when the keyboard comes up, hide the search field and close
// the keyboard again. What stands for "not the mini player" then holds at any height.
const cssFile = path.join(www, 'styles.css');
const css = fs.readFileSync(cssFile, 'utf8');
const androidCss = css.replaceAll('(max-height: 240px)', '(max-height: 0px)').replaceAll('(min-height: 241px)', '(min-height: 0px)');
if (androidCss === css) throw new Error('styles.css: the mini player queries were not found');
fs.writeFileSync(cssFile, androidCss);

await build({
  entryPoints: [path.join(root, 'src/mobile/android-api.js')],
  outfile: path.join(www, 'mobile-api.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120', 'safari15'], // the Android WebView, iOS's WKWebView
  minify: true,
  legalComments: 'none',
  logLevel: 'warning'
});

let html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
if (!/name="viewport"/.test(html)) {
  html = html.replace('<meta charset="utf-8" />', '<meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no" />');
}
html = html.replace('<script src="vendor/hls.min.js"></script>', '<script src="mobile-api.js"></script>\n  <script src="vendor/hls.min.js"></script>');
fs.writeFileSync(path.join(www, 'index.html'), html);
fixBootHash(www); // the plugins' runtime, by its hash in the CSP (ext-boot-hash.mjs)

const size = (p) => (fs.statSync(path.join(www, p)).size / 1024).toFixed(0) + ' KB';
console.log(`mobile/www ready · mobile-api.js ${size('mobile-api.js')} · engines ${fs.readdirSync(path.join(www, 'engines')).length - 1} files`);
