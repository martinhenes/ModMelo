// Checks the stem handlers against a stem archive of MODgor the STEMifinator (AmigaRemix.com):
// a folder with <song>_original.<ext>, <song>_inst-XX.<ext> and the rendered <song>_*.flac.
//   node scripts/test-stems.mjs ~/Downloads/4-mats.madness
// 1. isolate(original, XX) must give their _inst-XX file byte for byte;
// 2. planStems() must name the same renders as their FLAC files.
import fs from 'node:fs';
import path from 'node:path';
import { stemHandler, planStems } from '../src/renderer/stems/index.js';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/test-stems.mjs <MODgor stem folder>');
  process.exit(2);
}
const files = fs.readdirSync(dir);
const orig = files.find((f) => /_original\.[^.]+$/.test(f));
if (!orig) throw new Error('no *_original.* file');
const song = orig.replace(/_original\.[^.]+$/, '');
const ext = path.extname(orig).slice(1);
const bytes = new Uint8Array(fs.readFileSync(path.join(dir, orig)));
const h = stemHandler(bytes, ext);
if (!h) throw new Error(`no stem handler for ${orig}`);

let fail = 0;
const check = (ok, what) => {
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

// 1. the isolated modules
for (const f of files.filter((x) => x.includes('_inst-')).sort()) {
  const idx = parseInt(/_inst-([0-9A-F]+)\./i.exec(f)[1], 16);
  const want = fs.readFileSync(path.join(dir, f));
  const got = h.isolate(bytes, idx);
  check(Buffer.compare(Buffer.from(got), want) === 0, `isolate ${f}`);
}

// 2. the renders
const analysis = {
  channels: h.channels(bytes),
  instruments: h.instruments(bytes).map((x) => ({ ...x, channels: [...(h.usage(bytes).get(x.index) || [])].sort((a, b) => a - b) }))
};
const planned = planStems(analysis).map((r) => `${song}_${r.name}`).sort();
const rendered = files.filter((f) => f.endsWith('.flac')).map((f) => f.replace(/\.flac$/, '')).sort();
const missing = rendered.filter((x) => !planned.includes(x));
const extra = planned.filter((x) => !rendered.includes(x));
check(!missing.length && !extra.length, `plan: ${planned.length} renders${missing.length ? `, missing ${missing.join(' ')}` : ''}${extra.length ? `, extra ${extra.join(' ')}` : ''}`);

console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
