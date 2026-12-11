/*
  Instrument separation: finds the instruments of the song that plays, live, and
  says when each one sounds (numbered sources, no names).

  capture.worklet.js sends the mixed-down audio over a MessagePort; the main thread
  says where in the song the AudioContext is (anchor). The audio is resampled to
  22.05 kHz and cut into semitone-band spectra every 11.6 ms (frames on a fixed grid
  of the song). From the frames heard so far the NMF learns K spectral templates;
  templates that are the same shape at another pitch are one source. Every new frame
  gets the activations of the templates (with the current templates fixed), and per
  source: how strongly it sounds (0–255) and at which pitch.

  Messages in:  { cmd: 'init', port }                    audio from the capture worklet
                { cmd: 'anchor', key, ctx, media, rate, playing }
                { cmd: 'seek', ctx }                     audio before ctx is from the old position
                { cmd: 'restore', key, model }           model saved with an earlier analysis
                { cmd: 'forget', key }
  Messages out: { cmd: 'state', state: 'learning' | 'ready', key }
                { cmd: 'groups', key, groups: [{ id, lo, hi, pitched }] }
                { cmd: 'model', key, model }             what restore takes back
                { cmd: 'frames', key, j0, n, ids: Int16Array(G), act: Uint8Array(n·G), pitch: Uint8Array(n·G) }
                { cmd: 'levels', key, c0, v: Float32Array }   loudness per COL seconds from column c0
*/
importScripts('instruments.core.js');
const { SR, FRAME, HOP, LOW, BANDS, Spec, initW, colSums, activate, Learner, group, pitchOf, peakiness, logTemplates } = self.InstCore;

const K = 24; // templates
const F = BANDS;
const FIRST_LEARN = Math.round((4 * SR) / HOP); // frames heard before the first templates
const RELEARN = Math.round((8 * SR) / HOP); // frames between refinements
const RESERVOIR = 1500; // frames kept for learning (a uniform sample of all heard)
const ITERS_FIRST = 120;
const ITERS_MORE = 30;
const ITERS_PER_TICK = 3;
const ACT_ITERS = 20;
const GROUP_AT = 0.92; // shift similarity from which two templates are one instrument
const COL = 0.1; // seconds per loudness column
const KEEP_SONGS = 20;
const JUMP = 0.25;
const RS_HALF = 32;
const RS_PHASES = 256;
const OUT_BATCH = 16;

let anchor = null;
let dropBefore = 0;
let seg = null;
let job = null; // { song, learner, left, first }
let ticking = false;
const songs = new Map();
const spec = new Spec();
const ratio = new Float32Array(F);

// ---------------------------------------------------------------------------
// Per song: templates, sources and the learning sample
// ---------------------------------------------------------------------------
function songFor(key) {
  let s = songs.get(key);
  if (!s) {
    s = {
      key,
      W: null,
      cs: null,
      ref: new Float32Array(K),
      h: new Float32Array(K).fill(0.01),
      res: new Float32Array(RESERVOIR * F),
      resN: 0,
      seen: 0,
      since: 0,
      pending: [], // frames heard before the first templates: { j, v }
      pitch: [],
      groups: [], // { id, members, lo, hi, pitched }
      grouping: null, // last grouping: { logs, groups }
      rise: new Float64Array(K), // per template: sum of rises of its activation
      mass: new Float64Array(K), // … and of the activation itself
      prevH: new Float32Array(K),
      nextId: 1,
      rnd: 12345,
      out: null
    };
    songs.set(key, s);
    if (songs.size > KEEP_SONGS) songs.delete(songs.keys().next().value);
  }
  return s;
}

function rand(s) {
  s.rnd ^= s.rnd << 13;
  s.rnd ^= s.rnd >>> 17;
  s.rnd ^= s.rnd << 5;
  return (s.rnd >>> 0) / 4294967296;
}

function addFrame(s, j, v) {
  // Reservoir sample of everything heard, so instruments of earlier parts stay known
  s.seen++;
  if (s.resN < RESERVOIR) s.res.set(v, s.resN++ * F);
  else {
    const r = Math.floor(rand(s) * s.seen);
    if (r < RESERVOIR) s.res.set(v, r * F);
  }
  s.since++;
  if (!s.W) {
    s.pending.push({ j, v });
    if (s.pending.length > 3000) s.pending.shift();
    if (s.seen >= FIRST_LEARN && !job) startLearning(s, true);
    return;
  }
  score(s, j, v);
  if (s.since >= RELEARN && !job) startLearning(s, false);
}

function startLearning(s, first) {
  const T = s.resN;
  const V = s.res.slice(0, T * F);
  const W = first ? initW(F, K, 7) : s.W.slice();
  job = { song: s, learner: new Learner(V, T, F, K, W), left: first ? ITERS_FIRST : ITERS_MORE, first };
  s.since = 0;
  if (first) postMessage({ cmd: 'state', state: 'learning', key: s.key });
  tick();
}

// Learning runs a few iterations per turn of the event loop, so audio keeps coming in
function tick() {
  if (ticking || !job) return;
  ticking = true;
  setTimeout(() => {
    ticking = false;
    if (!job) return;
    const n = Math.min(ITERS_PER_TICK, job.left);
    for (let i = 0; i < n; i++) job.learner.step();
    job.left -= n;
    if (job.left <= 0) finishLearning();
    tick();
  }, 0);
}

function finishLearning() {
  const { song: s, learner, first } = job;
  job = null;
  s.W = learner.W;
  s.cs = colSums(s.W, F, K);
  // Level of "fully on" per template: a high percentile of its activations in the sample
  for (let k = 0; k < K; k++) {
    const col = [];
    for (let t = 0; t < learner.T; t++) col.push(learner.H[t * K + k]);
    col.sort((a, b) => a - b);
    const p = col[Math.floor(col.length * 0.98)] || 1e-6;
    s.ref[k] = first ? p : Math.max(p, s.ref[k] * 0.5);
  }
  regroup(s);
  if (first) postMessage({ cmd: 'state', state: 'ready', key: s.key });
  // Frames heard while the templates were being learned
  const pend = s.pending;
  s.pending = [];
  for (const p of pend) score(s, p.j, p.v);
  flush(s);
}

function regroup(s) {
  const ids = { next: s.nextId };
  const sharp = Array.from({ length: K }, (_, k) => (s.mass[k] > 0 ? s.rise[k] / s.mass[k] : 0));
  const { groups, pitch, logs, peak } = group(s.W, F, K, GROUP_AT, s.grouping, ids, sharp);
  s.nextId = ids.next;
  s.grouping = { logs, groups };
  adopt(s, groups, pitch, peak);
  // The learned model goes with the results, so a later visit continues with the same sources
  postMessage({
    cmd: 'model',
    key: s.key,
    model: {
      W: Array.from(s.W),
      ref: Array.from(s.ref),
      rise: Array.from(s.rise),
      mass: Array.from(s.mass),
      groups: groups.map(({ id, members }) => ({ id, members })),
      nextId: s.nextId
    }
  });
}

// Sources from groups of templates: their range of notes and whether they are tonal
function adopt(s, groups, pitch, peak) {
  s.pitch = pitch;
  const next = groups.map(({ id, members }) => {
    const ps = members.map((k) => LOW + pitch[k]);
    const peaky = members.reduce((a, k) => a + peak[k], 0) / members.length;
    const lo = Math.min(...ps);
    const hi = Math.max(...ps);
    return { id, members, lo, hi, pitched: members.length > 1 && hi - lo >= 2 && peaky >= 5 };
  });
  flush(s);
  s.groups = next;
  postMessage({ cmd: 'groups', key: s.key, groups: next.map(({ id, lo, hi, pitched }) => ({ id, lo, hi, pitched })) });
}

// A model saved with an earlier analysis of the song (see regroup)
function restore(key, m) {
  const s = songFor(key);
  if (s.W || !m || !m.W || m.W.length !== F * K) return;
  s.W = Float32Array.from(m.W);
  s.cs = colSums(s.W, F, K);
  s.ref.set(m.ref);
  s.rise.set(m.rise);
  s.mass.set(m.mass);
  s.nextId = m.nextId;
  const pitch = [];
  const peak = [];
  for (let k = 0; k < K; k++) {
    const w = s.W.subarray(k * F, (k + 1) * F);
    pitch.push(pitchOf(w, F));
    peak.push(peakiness(w));
  }
  s.grouping = { logs: logTemplates(s.W, F, K), groups: m.groups };
  adopt(s, m.groups, pitch, peak);
  postMessage({ cmd: 'state', state: 'ready', key });
  // Frames heard before the model arrived
  const pend = s.pending;
  s.pending = [];
  for (const p of pend) score(s, p.j, p.v);
  flush(s);
}

// Activations of frame j → strength and pitch per source
function score(s, j, v) {
  const h = s.h;
  let total = 0;
  for (let f = 0; f < F; f++) total += v[f];
  const floor = (total / F) * 1e-3;
  for (let k = 0; k < K; k++) if (h[k] < floor) h[k] = floor;
  activate(s.W, F, K, v, h, ACT_ITERS, s.cs, ratio);
  for (let k = 0; k < K; k++) {
    const x = h[k] / (s.ref[k] + 1e-12);
    const d = x - s.prevH[k];
    if (d > 0) s.rise[k] += d;
    s.mass[k] += x;
    s.prevH[k] = x;
  }
  const G = s.groups.length;
  let o = s.out;
  if (o && (o.j0 + o.n !== j || o.gen !== s.groups)) {
    flush(s);
    o = null;
  }
  if (!o) o = s.out = { j0: j, n: 0, G, gen: s.groups, act: new Uint8Array(OUT_BATCH * G), pitch: new Uint8Array(OUT_BATCH * G) };
  for (let g = 0; g < G; g++) {
    let best = 0;
    let bk = s.groups[g].members[0];
    for (const k of s.groups[g].members) {
      const x = h[k] / (s.ref[k] + 1e-12);
      if (x > best) {
        best = x;
        bk = k;
      }
    }
    o.act[o.n * G + g] = Math.min(255, Math.round(200 * best));
    o.pitch[o.n * G + g] = LOW + s.pitch[bk];
  }
  o.n++;
  if (o.n === OUT_BATCH) flush(s);
}

function flush(s) {
  const o = s.out;
  s.out = null;
  if (!o || !o.n) return;
  const ids = Int16Array.from(o.gen.map((g) => g.id));
  const act = o.act.slice(0, o.n * o.G);
  const pitch = o.pitch.slice(0, o.n * o.G);
  postMessage({ cmd: 'frames', key: s.key, j0: o.j0, n: o.n, ids, act, pitch }, [act.buffer, pitch.buffer]);
}

// ---------------------------------------------------------------------------
// Resampling to 22.05 kHz (windowed sinc)
// ---------------------------------------------------------------------------
const tables = new Map();
function rsTable(rate) {
  if (tables.has(rate)) return tables.get(rate);
  const fc = Math.min(SR * 0.47, rate * 0.47) / rate;
  const taps = RS_HALF * 2;
  const t = new Float32Array(RS_PHASES * taps);
  for (let ph = 0; ph < RS_PHASES; ph++) {
    const frac = ph / RS_PHASES;
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const d = i - RS_HALF + 1 - frac;
      const x = 2 * fc * d;
      const sinc = d === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.42 + 0.5 * Math.cos((Math.PI * d) / RS_HALF) + 0.08 * Math.cos((2 * Math.PI * d) / RS_HALF);
      const v = Math.abs(d) >= RS_HALF ? 0 : 2 * fc * sinc * w;
      t[ph * taps + i] = v;
      sum += v;
    }
    for (let i = 0; i < taps; i++) t[ph * taps + i] /= sum;
  }
  tables.set(rate, t);
  return t;
}

// ---------------------------------------------------------------------------
// Segments: stretches of continuous playback
// ---------------------------------------------------------------------------
function newSeg(key, t0, rate) {
  if (seg) flush(seg.song);
  seg = {
    key,
    song: songFor(key),
    t0,
    rate,
    ratio: rate / SR,
    table: rsTable(rate),
    inp: new Float32Array(rate * 2),
    inBase: 0,
    inLen: 0,
    outN: 0,
    pcm: new Float32Array(SR * 4),
    pcmBase: 0,
    pcmLen: 0,
    end: t0,
    frame: Math.ceil((t0 * SR) / HOP - 1e-6),
    col: Math.ceil(t0 / COL - 1e-6),
    levels: []
  };
}

const segIndex = (t) => Math.round((t - seg.t0) * SR);

function append(data) {
  const s = seg;
  if (s.inLen + data.length > s.inp.length) {
    const grown = new Float32Array(Math.max(s.inp.length * 2, s.inLen + data.length));
    grown.set(s.inp.subarray(0, s.inLen));
    s.inp = grown;
  }
  s.inp.set(data, s.inLen);
  s.inLen += data.length;
  s.end += data.length / s.rate;

  const taps = RS_HALF * 2;
  const avail = s.inBase + s.inLen;
  let x = s.outN * s.ratio;
  while (Math.floor(x) + RS_HALF < avail) {
    const i0 = Math.floor(x);
    const row = Math.min(RS_PHASES - 1, Math.round((x - i0) * RS_PHASES)) * taps;
    let v = 0;
    const first = i0 - RS_HALF + 1 - s.inBase;
    for (let i = 0; i < taps; i++) {
      const jj = first + i;
      if (jj >= 0) v += s.inp[jj] * s.table[row + i];
    }
    if (s.pcmLen === s.pcm.length) {
      const grown = new Float32Array(s.pcm.length * 2);
      grown.set(s.pcm);
      s.pcm = grown;
    }
    s.pcm[s.pcmLen++] = v;
    s.outN++;
    x = s.outN * s.ratio;
  }
  const keepFrom = Math.max(0, Math.floor(x) - RS_HALF - s.inBase);
  if (keepFrom > 4096) {
    s.inp.copyWithin(0, keepFrom, s.inLen);
    s.inLen -= keepFrom;
    s.inBase += keepFrom;
  }
  analyse();
}

function analyse() {
  const s = seg;
  const top = s.pcmBase + s.pcmLen;
  // Spectra on the song's grid; frame j is centred on j·HOP/SR
  for (;;) {
    const n = segIndex((s.frame * HOP) / SR) - FRAME / 2;
    if (n < 0) {
      s.frame++;
      continue;
    }
    if (n + FRAME > top) break;
    const v = new Float32Array(F);
    spec.frame(s.pcm, n - s.pcmBase, v, 0);
    addFrame(s.song, s.frame, v);
    s.frame++;
  }
  // Loudness columns
  for (;;) {
    const a = segIndex(s.col * COL);
    const b = segIndex((s.col + 1) * COL);
    if (a < 0) {
      s.col++;
      continue;
    }
    if (b > top) break;
    let sum = 0;
    for (let n = a; n < b; n++) {
      const v = s.pcm[n - s.pcmBase];
      sum += v * v;
    }
    const rms = Math.sqrt(sum / Math.max(1, b - a));
    s.levels.push(Math.min(1, (rms / 0.3) ** 0.85));
    s.col++;
  }
  if (s.levels.length) {
    const v = Float32Array.from(s.levels);
    postMessage({ cmd: 'levels', key: s.key, c0: s.col - v.length, v }, [v.buffer]);
    s.levels = [];
  }
  const need = Math.min(segIndex((s.frame * HOP) / SR) - FRAME / 2, segIndex(s.col * COL));
  const drop = need - s.pcmBase;
  if (drop > SR) {
    s.pcm.copyWithin(0, drop, s.pcmLen);
    s.pcmLen -= drop;
    s.pcmBase += drop;
  }
}

function onBlock({ ct, rate, data }) {
  const a = anchor;
  if (!a || !a.playing || !a.key || ct < dropBefore) return;
  let t = a.media + (ct - a.ctx) * a.rate;
  if (t < 0) return;
  if (!seg && t < 0.05) t = 0;
  if (!seg || seg.key !== a.key || seg.rate !== rate || Math.abs(t - seg.end) > JUMP) newSeg(a.key, t, rate);
  append(data);
}

onmessage = (e) => {
  const d = e.data;
  if (d.cmd === 'init') {
    d.port.onmessage = (m) => onBlock(m.data);
  } else if (d.cmd === 'anchor') {
    if (!d.playing && seg) flush(seg.song);
    anchor = d;
  } else if (d.cmd === 'seek') {
    dropBefore = d.ctx;
    if (seg) flush(seg.song);
    seg = null;
  } else if (d.cmd === 'restore') {
    restore(d.key, d.model);
  } else if (d.cmd === 'forget') {
    songs.delete(d.key);
    if (job && job.song.key === d.key) job = null;
  }
};
