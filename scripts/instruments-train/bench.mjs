// Accuracy of the instrument detection: plays each module's MP3 through the app's instruments.worker.js
// (unchanged, in a vm, fed in blocks like the capture worklet does) and compares the numbered sources
// with the instruments of the module (prep.mjs).
//
//   node bench.mjs <list> [--set NAME=value,…] [--out results.jsonl] [--v]
//
// --set overrides the worker's tunables (ACT_ITERS, SHARE, PAIR_AT, GROUP_AT, NO_PAIRS…); INST_SRC=<dir>
// tests another copy of the worker and core.
//
// Scores (per module, then the mean):
//  - each instrument gets at most one source (optimal one-to-one assignment by F1 of "sounds" per frame);
//  - F1 weighted: by how long each instrument sounds; F1 instruments: every instrument counts the same
//    (one not given its own source scores 0); F1 sources: every source shown counts the same (one that
//    matches no instrument scores 0, so extra numbers cost);
//  - SCORE: the mean of the three.
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { SRC, RATE, caseDir, args, pool, list } from './common.mjs';
import { prepare } from './prep.mjs';

const TH = 50; // activation (0–255) from which a source counts as sounding: SHARE·50/64 of the frame

export function loadStereo(dir) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, 'mix.mp3'), '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const x = new Float32Array(new Uint8Array(raw).buffer);
  const n = x.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = x[2 * i];
    R[i] = x[2 * i + 1];
  }
  return { L, R };
}

// The worker as the app runs it; learning finishes before more audio comes (a fast device)
export function runWorker({ L, R }, set = {}, setup) {
  const out = [];
  const timers = [];
  const ctx = {
    console,
    postMessage: (msg) => out.push(msg),
    setTimeout: (fn) => timers.push(fn),
    importScripts: (name) => vm.runInContext(fs.readFileSync(path.join(SRC, name), 'utf8'), ctx, { filename: name }),
    ...set
  };
  ctx.self = ctx;
  if (setup) setup(ctx);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'instruments.worker.js'), 'utf8'), ctx, { filename: 'instruments.worker.js' });
  const port = {};
  ctx.onmessage({ data: { cmd: 'init', port } });
  ctx.onmessage({ data: { cmd: 'anchor', key: 'song', ctx: 0, media: 0, rate: 1, playing: true } });
  const BLOCK = 2048;
  for (let at = 0; at + BLOCK <= L.length; at += BLOCK) {
    port.onmessage({ data: { ct: at / RATE, rate: RATE, data: L.slice(at, at + BLOCK), right: R.slice(at, at + BLOCK) } });
    while (timers.length) timers.shift()();
  }
  return { out, ctx };
}

// 'frames' messages → per source number, its activation per frame (frames sent again replace the old)
function collect(msgs, frames) {
  const src = new Map();
  for (const m of msgs) {
    if (m.cmd !== 'frames') continue;
    const G = m.ids.length;
    if (m.redo) for (const a of src.values()) a.fill(0, m.j0, Math.min(frames, m.j0 + m.n));
    for (let g = 0; g < G; g++) {
      if (!src.has(m.ids[g])) src.set(m.ids[g], new Uint8Array(frames));
      const a = src.get(m.ids[g]);
      for (let i = 0; i < m.n; i++) if (m.j0 + i < frames) a[m.j0 + i] = m.act[i * G + g];
    }
  }
  return src;
}

const f1 = (tp, fp, fn) => (tp ? (2 * tp) / (2 * tp + fp + fn) : 0);

// Hungarian method, minimum cost, rectangular
function hungarian(cost) {
  const n = cost.length;
  const m = cost[0].length;
  const N = Math.max(n, m);
  const a = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => (i < n && j < m ? cost[i][j] : 0)));
  const u = new Array(N + 1).fill(0);
  const v = new Array(N + 1).fill(0);
  const p = new Array(N + 1).fill(0);
  const way = new Array(N + 1).fill(0);
  for (let i = 1; i <= N; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(N + 1).fill(Infinity);
    const used = new Array(N + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= N; j++)
        if (!used[j]) {
          const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      for (let j = 0; j <= N; j++)
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const res = new Array(n).fill(-1);
  for (let j = 1; j <= N; j++) if (p[j] - 1 < n && j - 1 < m) res[p[j] - 1] = j - 1;
  return res;
}

export function score(gt, msgs) {
  const T = gt.frames;
  const inst = gt.inst.map((i) => ({ ...i, a: Uint8Array.from(Buffer.from(i.act, 'base64')) }));
  const S = [...collect(msgs, T)]
    .map(([id, a]) => ({ id, on: Uint8Array.from(a, (v) => (v >= TH ? 1 : 0)) }))
    .filter((s) => s.on.some((v) => v));
  const I = inst.length;
  const sOn = S.map((s) => s.on.reduce((a, v) => a + v, 0));
  const F = inst.map((g) =>
    S.map((s, k) => {
      let tp = 0;
      for (let t = 0; t < T; t++) tp += g.a[t] & s.on[t];
      return f1(tp, sOn[k] - tp, g.on - tp);
    })
  );
  const assign = S.length ? hungarian(F.map((r) => r.map((x) => -x))) : new Array(I).fill(-1);
  const per = inst.map((g, i) => ({ n: g.n, name: g.name, on: g.on, rel: g.rel, src: assign[i] >= 0 ? S[assign[i]].id : null, f1: assign[i] >= 0 ? F[i][assign[i]] : 0 }));
  const w = inst.reduce((a, g) => a + g.on, 0);
  const f1W = per.reduce((a, p) => a + p.f1 * p.on, 0) / w;
  const f1Inst = per.reduce((a, p) => a + p.f1, 0) / I;
  const f1Src = S.length ? per.reduce((a, p) => a + p.f1, 0) / S.length : 0;
  return { score: (f1W + f1Inst + f1Src) / 3, f1W, f1Inst, f1Src, inst: I, sources: S.length, per };
}

export async function evalModule(file, set) {
  const gt = await prepare(file);
  const { out } = runWorker(loadStereo(caseDir(file)), set);
  return { file: path.basename(file), ...score(gt, out) };
}

const pct = (x) => (100 * x).toFixed(1).padStart(5);
export function summary(res, verbose) {
  if (verbose)
    for (const r of res)
      console.log(`${r.file.padEnd(36).slice(0, 36)} instruments ${String(r.inst).padStart(2)} sources ${String(r.sources).padStart(2)}  SCORE ${pct(r.score)}  F1 weighted ${pct(r.f1W)}  instruments ${pct(r.f1Inst)}  sources ${pct(r.f1Src)}`);
  const avg = (k) => res.reduce((a, r) => a + r[k], 0) / res.length;
  console.log(`${res.length} modules  SCORE ${pct(avg('score'))}  F1 weighted ${pct(avg('f1W'))}  instruments ${pct(avg('f1Inst'))}  sources ${pct(avg('f1Src'))}  (instruments ${avg('inst').toFixed(1)}, sources ${avg('sources').toFixed(1)})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { opt, rest } = args();
  const set = Object.fromEntries((opt.set || '').split(',').filter(Boolean).map((kv) => kv.split('=')));
  if (opt.one) {
    console.log(JSON.stringify(await evalModule(opt.one, set)));
  } else {
    const files = list(rest[0]);
    const res = await pool(fileURLToPath(import.meta.url), files, opt.set ? ['--set', opt.set] : []);
    if (opt.out) fs.writeFileSync(opt.out, res.map((r) => JSON.stringify(r)).join('\n') + '\n');
    summary(res, opt.v);
  }
}
