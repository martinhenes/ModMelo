// Headless test of a trk_* tracker engine (xmp, mikmod):
//   node native/test/trk.mjs <engine> <file> [seconds] [param=value ...]
// Renders audio and prints info, levels, the first cells and a seek check.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [engineName, file, secs = '5', ...params] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { default: create } = await import(pathToFileURL(path.join(root, 'src/renderer/engines', `${engineName}.js`)).href);
const m = await create();
const SR = 48000;
for (const p of params) { const [k, v] = p.split('=').map(Number); m._trk_set(k, v); }
const data = fs.readFileSync(file);
const ptr = m._malloc(data.length);
m.HEAPU8.set(data, ptr);
const rc = m._trk_open(ptr, data.length, SR);
m._free(ptr);
if (rc !== 0) { console.log(JSON.stringify({ ok: false, rc })); process.exit(1); }
const info = JSON.parse(m.UTF8ToString(m._trk_info()));
const N = 1024;
const L = m._malloc(N * 4), R = m._malloc(N * 4);
let frames = 0, sum = 0, peak = 0, ended = false, rows = new Set();
const t0 = Date.now();
while (frames < Number(secs) * SR) {
  const n = m._trk_render(L, R, N);
  if (n <= 0) { ended = true; break; }
  for (const b of [L, R]) {
    const f = m.HEAPF32.subarray(b >> 2, (b >> 2) + n);
    for (let i = 0; i < n; i++) { const v = f[i]; sum += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
  }
  rows.add(`${m._trk_order()}:${m._trk_row()}`);
  frames += n;
}
const ms = Date.now() - t0;
const pos = { t: +m._trk_position().toFixed(2), order: m._trk_order(), pattern: m._trk_pattern(), row: m._trk_row(), speed: m._trk_speed(), tempo: m._trk_tempo(), voices: m._trk_voices(), vu0: +m._trk_vu(0).toFixed(2) };
m._trk_seek(30);
const afterSeek = { t: +m._trk_position().toFixed(2), order: m._trk_order(), row: m._trk_row(), got: m._trk_render(L, R, N) };
const cells = [0, 1, 2, 3].map((r) => Array.from({ length: Math.min(4, info.channels) }, (_, c) => m.UTF8ToString(m._trk_cell(info.orders[0], r, c, 0))).join(' | '));
const mask = m.UTF8ToString(m._trk_cell(info.orders[0], 0, 0, 1));
console.log(JSON.stringify({ ok: true, duration: +m._trk_duration().toFixed(2), rendered: +(frames / SR).toFixed(2), ended, rows: rows.size,
  rmsDb: +(20 * Math.log10(Math.sqrt(sum / Math.max(1, frames * 2)) || 1e-9)).toFixed(1), peak: +peak.toFixed(3), speed: +((frames / SR) / (ms / 1000 || 1e-3)).toFixed(0) + 'x',
  pos, afterSeek, title: info.title, type: info.type, channels: info.channels, samples: info.samples.length, instruments: info.instruments.length,
  orders: info.orders.length, patterns: info.patternRows.length, library: info.library }, null, 0));
console.log(cells.join('\n'));
console.log(mask);
m._trk_close();
