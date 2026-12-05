// Headless test: node native/test/render.mjs <engine> <file> [seconds] [subsong]
// Loads src/renderer/engines/<engine>.js, renders audio and prints info + levels.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [engineName, file, secs = '5', sub = '0'] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { default: createEngine } = await import(pathToFileURL(path.join(root, 'src/renderer/engines', `${engineName}.js`)).href);
const m = await createEngine();
const data = fs.readFileSync(file);
const ext = path.extname(file).slice(1).toLowerCase();
const ptr = m._malloc(data.length);
m.HEAPU8.set(data, ptr);
const extLen = m.lengthBytesUTF8(ext) + 1;
const extPtr = m._malloc(extLen);
m.stringToUTF8(ext, extPtr, extLen);
const SR = 48000;
const rc = m._eng_open(ptr, data.length, extPtr, SR);
m._free(ptr);
if (rc !== 0) {
  console.log(JSON.stringify({ ok: false, rc, error: m.UTF8ToString(m._eng_error()) }));
  process.exit(1);
}
const subs = m._eng_subsong_count();
m._eng_start(Number(sub));
const info = JSON.parse(m.UTF8ToString(m._eng_info()) || '{}');
const N = 4096;
const buf = m._malloc(N * 8);
let frames = 0, sum = 0, peak = 0, ended = false;
const target = Number(secs) * SR;
const t0 = Date.now();
while (frames < target) {
  const n = m._eng_render(buf, N);
  if (n <= 0) { ended = true; break; }
  const f = m.HEAPF32.subarray(buf >> 2, (buf >> 2) + n * 2);
  for (let i = 0; i < f.length; i++) { const v = f[i]; sum += v * v; const a = Math.abs(v); if (a > peak) peak = a; }
  frames += n;
}
const rms = Math.sqrt(sum / Math.max(1, frames * 2));
let seek = null;
if (m._eng_seek(1.0) === 0) { const n = m._eng_render(buf, N); seek = n > 0 ? 'ok' : 'ended'; }
console.log(JSON.stringify({ ok: true, subsongs: subs, duration: m._eng_duration(), rendered: +(frames / SR).toFixed(2), ended,
  rmsDb: +(20 * Math.log10(rms || 1e-9)).toFixed(1), peak: +peak.toFixed(3), seek, speed: +((frames / SR) / ((Date.now() - t0) / 1000 || 1e-3)).toFixed(1) + 'x', info }));
m._eng_close();
