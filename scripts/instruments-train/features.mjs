// Input of the neural model: the spectra the worker computes (instruments.core.js Spec), of the module's MP3
// at 22.05 kHz, left then right, on the frame grid of gt.json (frame j centred on j·HOP). Stored per module as
// feat.u8: frames × (2·BANDS) bytes, log10 of the band value from −4 to 0.5 in 256 steps.
//   node features.mjs <list>          (parallel; modules that have feat.u8 are skipped)
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { SRC, caseDir, args, pool, list } from './common.mjs';

const require = createRequire(import.meta.url);
const { Spec, SR, FRAME, HOP, BANDS } = require(path.join(SRC, 'instruments.core.js'));
export const LOG_LO = -4;
export const LOG_SPAN = 4.5;

export function features(file) {
  const dir = caseDir(file);
  const out = path.join(dir, 'feat.u8');
  if (fs.existsSync(out)) return { file: path.basename(file), skipped: true };
  const gt = JSON.parse(fs.readFileSync(path.join(dir, 'gt.json')));
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, 'mix.mp3'), '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const x = new Float32Array(new Uint8Array(raw).buffer);
  const n = x.length / 2;
  const ch = [new Float32Array(n + FRAME), new Float32Array(n + FRAME)];
  for (let i = 0; i < n; i++) {
    ch[0][i + FRAME / 2] = x[2 * i];
    ch[1][i + FRAME / 2] = x[2 * i + 1];
  }
  const T = gt.frames;
  const F = 2 * BANDS;
  const q = new Uint8Array(T * F);
  const spec = new Spec();
  const v = new Float32Array(F);
  for (let t = 0; t < T; t++) {
    const off = t * HOP;
    if (off + FRAME > ch[0].length) break;
    spec.frame(ch[0], off, v, 0);
    spec.frame(ch[1], off, v, BANDS);
    for (let f = 0; f < F; f++) q[t * F + f] = Math.max(0, Math.min(255, Math.round(((Math.log10(v[f]) - LOG_LO) / LOG_SPAN) * 255)));
  }
  fs.writeFileSync(out, q);
  return { file: path.basename(file), frames: T };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { opt, rest } = args();
  if (opt.one) console.log(JSON.stringify(features(opt.one)));
  else {
    const files = list(rest[0]).filter((f) => fs.existsSync(path.join(caseDir(f), 'gt.json')));
    const res = await pool(fileURLToPath(import.meta.url), files);
    console.log(`${res.filter((r) => !r.skipped).length} new, ${res.length} of ${files.length} modules`);
  }
}
