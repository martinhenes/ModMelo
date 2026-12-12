// Trains the pair model (which templates are one instrument) on the rows of pairs.mjs: a small network,
// one hidden tanh layer, Adam, classes balanced, every module weighing the same.
//   node train-pairs.mjs <train list…> [--val list] [--hidden 16] [--epochs 30] [--write]
// --write puts the model into src/renderer/instruments.core.js (const PAIRS).
import fs from 'fs';
import path from 'path';
import { caseDir, args, list, ROOT } from './common.mjs';

const { opt, rest } = args();
const H = +opt.hidden || 16;
const EPOCHS = +opt.epochs || 30;
const LR = 0.01;
const L2 = 1e-4;

function load(lists) {
  const rows = [];
  for (const l of lists)
    for (const f of list(l)) {
      const p = path.join(caseDir(f), 'pairs.json');
      if (!fs.existsSync(p)) continue;
      const r = JSON.parse(fs.readFileSync(p)).rows;
      for (const x of r) rows.push({ x: x.slice(0, -1), y: x.at(-1), w: 300 / r.length });
    }
  return rows;
}

const tr = load(rest);
const va = opt.val ? load([opt.val]) : [];
if (!tr.length) throw new Error('no pairs: run pairs.mjs on the lists first');
const D = tr[0].x.length;
const mu = new Array(D).fill(0);
const sd = new Array(D).fill(0);
for (const r of tr) r.x.forEach((v, i) => (mu[i] += v / tr.length));
for (const r of tr) r.x.forEach((v, i) => (sd[i] += (v - mu[i]) ** 2 / tr.length));
for (let i = 0; i < D; i++) sd[i] = Math.sqrt(sd[i]) || 1;
const z = (x) => x.map((v, i) => (v - mu[i]) / sd[i]);
const pos = tr.reduce((a, r) => a + r.w * r.y, 0);
const neg = tr.reduce((a, r) => a + r.w * (1 - r.y), 0);
const cw = [0.5 / (neg / (pos + neg)), 0.5 / (pos / (pos + neg))];
let seed = 7;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296 - 0.5;
};
const W1 = Array.from({ length: H * D }, () => (rnd() * 2) / Math.sqrt(D));
const b1 = new Array(H).fill(0);
const w2 = Array.from({ length: H }, () => (rnd() * 2) / Math.sqrt(H));
const b2 = [0];
const params = [W1, b1, w2, b2];
const m1 = params.map((p) => new Array(p.length).fill(0));
const m2 = params.map((p) => new Array(p.length).fill(0));
const Z = tr.map((r) => z(r.x));
const sig = (t) => 1 / (1 + Math.exp(-t));
const hid = new Float64Array(H);
function forward(x) {
  let o = b2[0];
  for (let j = 0; j < H; j++) {
    let a = b1[j];
    for (let i = 0; i < D; i++) a += W1[j * D + i] * x[i];
    hid[j] = Math.tanh(a);
    o += w2[j] * hid[j];
  }
  return o;
}
const idx = tr.map((_, i) => i);
let step = 0;
for (let ep = 0; ep < EPOCHS; ep++) {
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor((rnd() + 0.5) * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  for (let bs = 0; bs < idx.length; bs += 256) {
    const g = params.map((p) => new Array(p.length).fill(0));
    let W = 0;
    for (const n of idx.slice(bs, bs + 256)) {
      const r = tr[n];
      const x = Z[n];
      const e = (sig(forward(x)) - r.y) * r.w * cw[r.y];
      W += r.w;
      g[3][0] += e;
      for (let j = 0; j < H; j++) {
        g[2][j] += e * hid[j];
        const d = e * w2[j] * (1 - hid[j] * hid[j]);
        g[1][j] += d;
        for (let i = 0; i < D; i++) g[0][j * D + i] += d * x[i];
      }
    }
    step++;
    const c1 = 1 - 0.9 ** step;
    const c2 = 1 - 0.999 ** step;
    params.forEach((p, pi) => {
      for (let i = 0; i < p.length; i++) {
        const gi = g[pi][i] / W + (pi === 3 ? 0 : L2 * p[i]);
        m1[pi][i] = 0.9 * m1[pi][i] + 0.1 * gi;
        m2[pi][i] = 0.999 * m2[pi][i] + 0.001 * gi * gi;
        p[i] -= (LR * (m1[pi][i] / c1)) / (Math.sqrt(m2[pi][i] / c2) + 1e-8);
      }
    });
  }
}

function report(rows, name) {
  if (!rows.length) return;
  const sc = rows.map((r) => [sig(forward(z(r.x))), r.y]).sort((a, b) => a[0] - b[0]);
  let sumPos = 0;
  let nP = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  sc.forEach(([p, y], i) => {
    if (y) {
      sumPos += i + 1;
      nP++;
    }
    if (p >= 0.5 && y) tp++;
    else if (p >= 0.5) fp++;
    else if (y) fn++;
  });
  const auc = (sumPos - (nP * (nP + 1)) / 2) / (nP * (sc.length - nP));
  console.log(`${name}: ${rows.length} pairs  AUC ${auc.toFixed(3)}  precision ${(tp / (tp + fp)).toFixed(3)}  recall ${(tp / (tp + fn)).toFixed(3)}`);
}
report(tr, 'train');
report(va, 'val');

const r4 = (a) => a.map((x) => +x.toFixed(4));
const model = { mu: r4(mu), sd: r4(sd), W1: r4(W1), b1: r4(b1), w2: r4(w2), b2: +b2[0].toFixed(4) };
if (opt.write) {
  const core = path.join(ROOT, 'src/renderer/instruments.core.js');
  const src = fs.readFileSync(core, 'utf8');
  const re = /(\n  const PAIRS = )(.*);\n/;
  if (!re.test(src)) throw new Error('const PAIRS not found in instruments.core.js');
  fs.writeFileSync(core, src.replace(re, (_, a) => `${a}${JSON.stringify(model)};\n`));
  console.log('written to', core);
} else console.log(JSON.stringify(model));
