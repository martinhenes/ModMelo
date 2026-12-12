// Training data for the pair model: the worker listens to a module without grouping; its templates are
// labelled with the instrument whose sounding they match best (F1 ≥ 0.1, others are left out), and every
// pair of labelled templates gives a row: the features of core's pairFeatures, then 1 (one instrument) or 0.
//   node pairs.mjs <list>          → <cache>/<module>/pairs.json
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { SRC, caseDir, args, pool, list } from './common.mjs';
import { prepare } from './prep.mjs';
import { runWorker, loadStereo } from './bench.mjs';

const require = createRequire(import.meta.url);
const C = require(path.join(SRC, 'instruments.core.js'));

export async function pairsOf(file) {
  const gt = await prepare(file);
  const dir = caseDir(file);
  const frames = new Map();
  const { ctx } = runWorker(loadStereo(dir), { NO_PAIRS: 1, GROUP_AT: 2 }, (c) => {
    c.onFrame = (j, v) => frames.set(j, v);
  });
  const s = vm.runInContext('songs.get("song")', ctx);
  const K = vm.runInContext('K', ctx);
  const F = s.W.length / K;
  const W = s.W;
  const cs = C.colSums(W, F, K);
  const T = gt.frames;
  // when each final template sounds, over the whole module
  const on = Array.from({ length: K }, () => new Uint8Array(T));
  const h = new Float32Array(K).fill(0.01);
  const ratio = new Float32Array(F);
  for (let t = 0; t < T; t++) {
    const v = frames.get(t);
    if (!v) continue;
    let tot = 0;
    for (let f = 0; f < F; f++) tot += v[f];
    for (let k = 0; k < K; k++) if (h[k] < (tot / F) * 1e-3) h[k] = (tot / F) * 1e-3;
    C.activate(W, F, K, v, h, 20, cs, ratio);
    for (let k = 0; k < K; k++) on[k][t] = (h[k] * cs[k]) / tot >= C.ON ? 1 : 0;
  }
  const inst = gt.inst.map((g) => Buffer.from(g.act, 'base64'));
  const label = [];
  for (let k = 0; k < K; k++) {
    const n = on[k].reduce((a, x) => a + x, 0);
    let best = -1;
    let bf = 0;
    inst.forEach((a, i) => {
      let tp = 0;
      for (let t = 0; t < T; t++) tp += a[t] & on[k][t];
      const f = (2 * tp) / (n + gt.inst[i].on + 1e-9);
      if (f > bf) {
        bf = f;
        best = i;
      }
    });
    label.push(bf >= 0.1 ? best : -1);
  }
  const { M, pan } = vm.runInContext('mid', ctx)(W);
  const { X } = C.pairFeatures(M, C.BANDS, K, s.stats, pan);
  const rows = [];
  let n = 0;
  for (let i = 0; i < K; i++)
    for (let j = i + 1; j < K; j++) {
      const x = X[n++];
      if (label[i] >= 0 && label[j] >= 0) rows.push([...x, label[i] === label[j] ? 1 : 0]);
    }
  fs.writeFileSync(path.join(dir, 'pairs.json'), JSON.stringify({ rows }));
  return { file: path.basename(file), templates: K, labelled: label.filter((x) => x >= 0).length, pairs: rows.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { opt, rest } = args();
  if (opt.one) console.log(JSON.stringify(await pairsOf(opt.one)));
  else {
    const res = await pool(fileURLToPath(import.meta.url), list(rest[0]));
    console.log(`${res.length} modules, ${res.reduce((a, r) => a + r.pairs, 0)} pairs`);
  }
}
