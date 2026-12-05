// Companion-file test for the AdPlug engine.
// node native/engines/adplug/test-companions.mjs [song files...] [--secs N]
// For each song: eng_close -> eng_set_filename(name) -> eng_add_file(companion...) -> eng_open,
// then renders and prints duration / rmsDb. Each song is also tried without companions
// for comparison. Companions = sibling files with a companion extension.
// Without arguments the AdPlug test songs that need companions are used, plus
// renamed variants that check the case-insensitive lookup.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const testmus = path.join(root, 'native/src/adplug/test/testmus');
const COMPANION_EXT = new Set(['bnk', 'dat', '003', 'ins', 'snd', 'tim', 'tbr']);

const args = process.argv.slice(2);
let secs = 10;
const si = args.indexOf('--secs');
if (si >= 0) { secs = Number(args[si + 1]); args.splice(si, 2); }

// [file on disk, name given to the engine]
const cases = args.length ? args.map(f => [path.resolve(f), path.basename(f)]) : [
  'HIP_D.ROL', 'BEGIN.KSM', 'ice_thnk.sci', 'SONG1.sng', 'go-_-go.ims', 'revival.ims', 'tafa.mus', 'lines1.mus',
].map(n => [path.join(testmus, n), n]).concat([
  [path.join(testmus, 'ice_thnk.sci'), 'ICE_THNK.SCI'],   // prefix "ICE" vs icepatch.003
  [path.join(testmus, 'tafa.mus'), 'Tafa.MUS'],           // looks for Tafa.snd/tim, file is tafa.tim
  [path.join(testmus, 'HIP_D.ROL'), 'hip_d.rol'],
]);

const { default: createEngine } = await import(pathToFileURL(path.join(root, 'src/renderer/engines/adplug.js')).href);
const m = await createEngine();
const SR = 48000;

function cstr(s) {
  const n = m.lengthBytesUTF8(s) + 1;
  const p = m._malloc(n);
  m.stringToUTF8(s, p, n);
  return p;
}
function withBytes(data, fn) {
  const p = m._malloc(Math.max(1, data.length));
  m.HEAPU8.set(data, p);
  try { return fn(p); } finally { m._free(p); }
}

function run(file, name, companions) {
  m._eng_close();
  const np = cstr(name); m._eng_set_filename(np); m._free(np);
  for (const c of companions) {
    const cp = cstr(path.basename(c));
    const rc = withBytes(fs.readFileSync(c), p => m._eng_add_file(cp, p, fs.statSync(c).size));
    m._free(cp);
    if (rc !== 0) return { ok: false, error: `eng_add_file(${path.basename(c)}) = ${rc}` };
  }
  const data = fs.readFileSync(file);
  const ext = path.extname(name).slice(1).toLowerCase();
  const ep = cstr(ext);
  const rc = withBytes(data, p => m._eng_open(p, data.length, ep, SR));
  m._free(ep);
  if (rc !== 0) return { ok: false, error: m.UTF8ToString(m._eng_error()) };
  const info = JSON.parse(m.UTF8ToString(m._eng_info()));
  const N = 4096, buf = m._malloc(N * 8);
  let frames = 0, sum = 0, peak = 0;
  while (frames < secs * SR) {
    const n = m._eng_render(buf, N);
    if (n <= 0) break;
    const f = m.HEAPF32.subarray(buf >> 2, (buf >> 2) + n * 2);
    for (let i = 0; i < f.length; i++) { sum += f[i] * f[i]; peak = Math.max(peak, Math.abs(f[i])); }
    frames += n;
  }
  m._free(buf);
  const rms = Math.sqrt(sum / Math.max(1, frames * 2));
  return { ok: true, duration: +m._eng_duration().toFixed(1), rmsDb: +(20 * Math.log10(rms || 1e-9)).toFixed(1),
    peak: +peak.toFixed(3), format: info.format, instruments: info.instruments };
}

for (const [file, name] of cases) {
  const dir = path.dirname(file);
  const companions = fs.readdirSync(dir)
    .filter(f => COMPANION_EXT.has(path.extname(f).slice(1).toLowerCase()))
    .map(f => path.join(dir, f));
  const without = run(file, name, []);
  const withC = run(file, name, companions);
  console.log(JSON.stringify({ song: name, companionsAdded: companions.length,
    without: without.ok ? { rmsDb: without.rmsDb, duration: without.duration } : { error: without.error }, with: withC }));
}
m._eng_close();
