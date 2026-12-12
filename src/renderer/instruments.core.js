/*
  Instrument separation core: everything that does not depend on where it runs
  (worker in the app, Node for tests).

  The idea: an instrument has its own spectral shape, which moves up and down
  with the note it plays. So
  - Spec: magnitude spectrogram in semitone bands (22.05 kHz, 2048-sample frames,
    hop 256 = 11.6 ms), so that a change of pitch is a shift along the bands
  - NMF: non-negative matrix factorisation V ≈ W·H (Kullback-Leibler) learns K
    spectral templates from the song itself; each one ends up as roughly one
    note of one instrument, or one drum
  - group(): templates that are shifted copies of each other (the same shape at
    another pitch) belong to the same instrument and are joined into one source
*/
(function (root) {
  'use strict';

  const SR = 22050;
  const FRAME = 2048;
  const HOP = 256;
  const BINS = FRAME / 2 + 1;
  const LOW = 28; // lowest band: MIDI note (E1, 41 Hz)
  const BANDS = 96; // semitones up to MIDI 123 (~9.9 kHz)
  const EPS = 1e-9;
  let TONAL = 5; // peakiness from which a template counts as a tone

  const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // -------------------------------------------------------------------------
  // Spectrogram in semitone bands
  // -------------------------------------------------------------------------
  class Spec {
    constructor() {
      this.win = new Float32Array(FRAME);
      for (let i = 0; i < FRAME; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
      // Each band: triangle one semitone wide on each side (in log frequency)
      this.bands = [];
      for (let b = 0; b < BANDS; b++) {
        const c = midiHz(LOW + b);
        let w = [];
        let first = -1;
        for (let j = 1; j < BINS; j++) {
          const f = (j * SR) / FRAME;
          const v = 1 - Math.abs(Math.log2(f / c)) * 12;
          if (v <= 0) continue;
          if (first < 0) first = j;
          while (first + w.length < j) w.push(0);
          w.push(v);
        }
        if (!w.length) {
          first = Math.round((c * FRAME) / SR);
          w = [1];
        }
        const sum = w.reduce((a, x) => a + x, 0);
        this.bands.push({ first, w: Float32Array.from(w, (x) => x / sum) });
      }
      this.re = new Float64Array(FRAME);
      this.im = new Float64Array(FRAME);
      this.cos = new Float64Array(FRAME / 2);
      this.sin = new Float64Array(FRAME / 2);
      for (let i = 0; i < FRAME / 2; i++) {
        this.cos[i] = Math.cos((2 * Math.PI * i) / FRAME);
        this.sin[i] = -Math.sin((2 * Math.PI * i) / FRAME);
      }
      this.rev = new Uint16Array(FRAME);
      const bits = Math.log2(FRAME);
      for (let i = 0; i < FRAME; i++) {
        let r = 0;
        for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
        this.rev[i] = r;
      }
      this.mag = new Float64Array(BINS);
    }

    // FRAME samples from pcm[off] → BANDS magnitudes in out[outOff…]
    frame(pcm, off, out, outOff = 0) {
      const { re, im, win, rev } = this;
      for (let i = 0; i < FRAME; i++) {
        re[rev[i]] = pcm[off + i] * win[i];
        im[rev[i]] = 0;
      }
      for (let size = 2; size <= FRAME; size <<= 1) {
        const half = size >> 1;
        const step = FRAME / size;
        for (let s = 0; s < FRAME; s += size) {
          for (let k = 0; k < half; k++) {
            const c = this.cos[k * step];
            const n = this.sin[k * step];
            const a = s + k;
            const b = a + half;
            const tr = re[b] * c - im[b] * n;
            const ti = re[b] * n + im[b] * c;
            re[b] = re[a] - tr;
            im[b] = im[a] - ti;
            re[a] += tr;
            im[a] += ti;
          }
        }
      }
      const mag = this.mag;
      for (let j = 0; j < BINS; j++) mag[j] = Math.sqrt(re[j] * re[j] + im[j] * im[j]);
      for (let b = 0; b < BANDS; b++) {
        const { first, w } = this.bands[b];
        let v = 0;
        for (let i = 0; i < w.length; i++) v += w[i] * mag[first + i];
        // Square root: quiet sounds (hi-hats) still weigh in the factorisation
        out[outOff + b] = Math.sqrt(v) + 1e-4;
      }
    }
  }

  // -------------------------------------------------------------------------
  // NMF (KL divergence, multiplicative updates). W: F×K column-major by
  // component (W[k*F + f]), H: K×T (H[t*K + k]), V: T×F (V[t*F + f]).
  // -------------------------------------------------------------------------
  function seeded(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 4294967296;
    };
  }

  function initW(F, K, seed = 1) {
    const rnd = seeded(seed);
    const W = new Float32Array(F * K);
    for (let k = 0; k < K; k++) {
      let s = 0;
      for (let f = 0; f < F; f++) s += W[k * F + f] = 0.1 + rnd();
      for (let f = 0; f < F; f++) W[k * F + f] /= s;
    }
    return W;
  }

  // Activations of one frame v (F) for fixed W, refining h (K) in place
  function activate(W, F, K, v, h, iters, colSum, ratio) {
    for (let it = 0; it < iters; it++) {
      for (let f = 0; f < F; f++) {
        let s = EPS;
        for (let k = 0; k < K; k++) s += W[k * F + f] * h[k];
        ratio[f] = v[f] / s;
      }
      for (let k = 0; k < K; k++) {
        let num = 0;
        const o = k * F;
        for (let f = 0; f < F; f++) num += W[o + f] * ratio[f];
        h[k] *= num / colSum[k];
      }
    }
  }

  const colSums = (W, F, K) => {
    const c = new Float32Array(K);
    for (let k = 0; k < K; k++) {
      let s = 0;
      for (let f = 0; f < F; f++) s += W[k * F + f];
      c[k] = s + EPS;
    }
    return c;
  };

  // A learning run over the frames V (T×F), resumable a few iterations at a time
  class Learner {
    constructor(V, T, F, K, W, H) {
      this.V = V;
      this.T = T;
      this.F = F;
      this.K = K;
      this.W = W;
      this.H = H || new Float32Array(T * K).fill(0.1);
      this.R = new Float32Array(T * F);
    }

    ratio() {
      const { V, W, H, R, T, F, K } = this;
      for (let t = 0; t < T; t++) {
        const ho = t * K;
        const vo = t * F;
        for (let f = 0; f < F; f++) {
          let s = EPS;
          for (let k = 0; k < K; k++) s += W[k * F + f] * H[ho + k];
          R[vo + f] = V[vo + f] / s;
        }
      }
    }

    step() {
      const { W, H, R, T, F, K } = this;
      // H ← H ∘ (Wᵀ R) / colsum(W)
      this.ratio();
      const cs = colSums(W, F, K);
      for (let t = 0; t < T; t++) {
        const ro = t * F;
        for (let k = 0; k < K; k++) {
          let num = 0;
          const o = k * F;
          for (let f = 0; f < F; f++) num += W[o + f] * R[ro + f];
          H[t * K + k] *= num / cs[k];
        }
      }
      // W ← W ∘ (R Hᵀ) / rowsum(H), then columns of W sum to 1
      this.ratio();
      const num = new Float32Array(F * K);
      const hs = new Float32Array(K);
      for (let t = 0; t < T; t++) {
        const ro = t * F;
        for (let k = 0; k < K; k++) {
          const hv = H[t * K + k];
          if (hv < 1e-12) continue;
          hs[k] += hv;
          const o = k * F;
          for (let f = 0; f < F; f++) num[o + f] += R[ro + f] * hv;
        }
      }
      for (let k = 0; k < K; k++) {
        const o = k * F;
        let s = 0;
        for (let f = 0; f < F; f++) s += W[o + f] *= num[o + f] / (hs[k] + EPS);
        s += EPS;
        for (let f = 0; f < F; f++) W[o + f] /= s;
        for (let t = 0; t < T; t++) H[t * K + k] *= s;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Templates → instruments
  // -------------------------------------------------------------------------
  // Pitch of a template: the band where its harmonic series is strongest
  const HARM = [0, 12, 19, 24, 28, 31];
  function pitchOf(w, F) {
    let best = 0;
    let at = 0;
    for (let p = 0; p < F; p++) {
      let s = 0;
      for (let i = 0; i < HARM.length; i++) if (p + HARM[i] < F) s += w[p + HARM[i]] * Math.pow(0.8, i);
      if (s > best) {
        best = s;
        at = p;
      }
    }
    return at;
  }

  // Similarity of two templates allowing a shift of up to ±maxShift bands (log shape, cosine)
  function shiftSimilarity(a, b, F, maxShift = 30, minOverlap = 0.6) {
    let best = -1;
    for (let d = -maxShift; d <= maxShift; d++) {
      const n = F - Math.abs(d);
      if (n < F * minOverlap) continue;
      let ab = 0;
      let aa = 0;
      let bb = 0;
      for (let i = 0; i < n; i++) {
        const x = d >= 0 ? a[i + d] : a[i];
        const y = d >= 0 ? b[i] : b[i - d];
        ab += x * y;
        aa += x * x;
        bb += y * y;
      }
      const c = ab / (Math.sqrt(aa * bb) + EPS);
      if (c > best) best = c;
    }
    return best;
  }

  // Log-compressed templates (0..2, relative to each template's peak)
  function logTemplates(W, F, K) {
    const logs = [];
    for (let k = 0; k < K; k++) {
      const w = W.subarray(k * F, (k + 1) * F);
      let m = 0;
      for (let f = 0; f < F; f++) if (w[f] > m) m = w[f];
      logs.push(Float32Array.from(w, (x) => Math.log10(x / (m + EPS) + 0.01) + 2));
    }
    return logs;
  }

  function cosine(a, b) {
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i < a.length; i++) {
      ab += a[i] * b[i];
      aa += a[i] * a[i];
      bb += b[i] * b[i];
    }
    return ab / (Math.sqrt(aa * bb) + EPS);
  }

  // Harmonic templates have sharp peaks; drums and noise are broad
  function peakiness(w) {
    let m = 0;
    let sum = 0;
    for (let f = 0; f < w.length; f++) {
      if (w[f] > m) m = w[f];
      sum += w[f];
    }
    return m / (sum / w.length + EPS);
  }

  // Timbre of a tonal template: strengths of its first harmonics relative to the
  // fundamental, which do not depend on the note (log, 0..2)
  const PARTIALS = [1, 2, 3, 4, 5, 6, 7, 8].map((h) => Math.round(12 * Math.log2(h)));
  function harmonicProfile(w, p) {
    const out = new Float32Array(PARTIALS.length);
    let m = EPS;
    for (let i = 0; i < PARTIALS.length; i++) {
      const f = p + PARTIALS[i];
      // the strongest band within ±1 semitone of the partial
      let v = 0;
      for (let d = -1; d <= 1; d++) if (f + d >= 0 && f + d < w.length && w[f + d] > v) v = w[f + d];
      out[i] = v;
      if (v > m) m = v;
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.log10(out[i] / m + 0.01) + 2;
    return out;
  }

  // Similarity of every pair of templates (sharp[k]: how abruptly template k's activation
  // rises, relative to its mean; percussive sounds are high). Tonal (peaky) ones: same harmonic profile,
  // at whatever pitch. Drums and noise (broad): same outline, at (almost) the same place.
  // A tonal and a broad template are never one instrument.
  function simMatrix(logs, W, F, pitch, sharp) {
    const K = logs.length;
    const peak = [];
    const prof = [];
    for (let k = 0; k < K; k++) {
      const w = W.subarray(k * F, (k + 1) * F);
      peak.push(peakiness(w));
      prof.push(harmonicProfile(w, pitch[k]));
    }
    const S = [];
    for (let i = 0; i < K; i++) {
      S.push(new Float32Array(K).fill(1));
      for (let j = 0; j < i; j++) {
        const ti = peak[i] >= TONAL;
        const tj = peak[j] >= TONAL;
        let v = 0;
        if (ti && tj) v = cosine(prof[i], prof[j]);
        else if (!ti && !tj) v = shiftSimilarity(logs[i], logs[j], F, 2, 0.9);
        // A drum hit and a held note: different instruments even if the spectra agree
        if (sharp && sharp[i] > 0 && sharp[j] > 0 && Math.abs(Math.log(sharp[i] / sharp[j])) > Math.log(1.8)) v = 0;
        S[i][j] = S[j][i] = v;
      }
    }
    return { S, peak };
  }

  // Joins groups (arrays of components) while the lowest similarity between two is at least
  // `threshold`; the merged group keeps the place of the first
  function agglomerate(groups, S, threshold) {
    for (;;) {
      let best = -Infinity;
      let bi = -1;
      let bj = -1;
      for (let i = 0; i < groups.length; i++) {
        for (let j = i + 1; j < groups.length; j++) {
          // complete linkage: every pair must be alike, so groups do not chain
          let s = Infinity;
          for (const x of groups[i]) for (const y of groups[j]) if (S[x][y] < s) s = S[x][y];
          if (s > best) {
            best = s;
            bi = i;
            bj = j;
          }
        }
      }
      if (best < threshold || bi < 0) return groups;
      groups[bi] = groups[bi].concat(groups[bj]);
      groups.splice(bj, 1);
    }
  }

  // Groups of components whose templates are shifted copies of each other.
  // prev: { logs, groups: [{ id, members }] } of the last grouping, so that sources keep
  // their numbers: a template that barely changed stays in its source; the others are
  // placed again. Returns { groups: [{ id, members }], pitch, logs }, `nextId` advanced.
  function group(W, F, K, threshold, prev, ids, sharp) {
    const logs = logTemplates(W, F, K);
    const pitch = [];
    for (let k = 0; k < K; k++) pitch.push(pitchOf(W.subarray(k * F, (k + 1) * F), F));
    const { S, peak } = simMatrix(logs, W, F, pitch, sharp);
    let list;
    if (!prev || !prev.groups.length) {
      list = agglomerate(Array.from({ length: K }, (_, k) => [k]), S, threshold).map((members) => ({ id: 0, members }));
    } else {
      const keep = new Map(); // id -> members
      const loose = [];
      for (const g of prev.groups) {
        for (const k of g.members) {
          if (cosine(prev.logs[k], logs[k]) >= 0.85) {
            if (!keep.has(g.id)) keep.set(g.id, []);
            keep.get(g.id).push(k);
          } else loose.push(k);
        }
      }
      list = [...keep].map(([id, members]) => ({ id, members }));
      for (const k of loose) list.push({ id: 0, members: [k] });
      // Join what belongs together; the lower number survives
      list.sort((a, b) => (a.id || 1e9) - (b.id || 1e9));
      const merged = agglomerate(list.map((g) => g.members), S, threshold);
      list = merged.map((members) => {
        const own = list.filter((g) => g.id && g.members.some((k) => members.includes(k))).map((g) => g.id);
        return { id: own.length ? Math.min(...own) : 0, members };
      });
    }
    for (const g of list) if (!g.id) g.id = ids.next++;
    list.sort((a, b) => a.id - b.id);
    return { groups: list, pitch, logs, peak };
  }

  // -------------------------------------------------------------------------
  // Learned grouping: which templates are one instrument, from features of a pair
  // (shape, harmonic profile, attack, and how the two behave in time). The weights
  // come from modules whose instruments are known (scripts/instruments-train).
  // -------------------------------------------------------------------------
  const ON = 0.05; // share of a frame from which a template counts as sounding
  const NEAR = 3; // frames: an offset and an onset this close are one note following another

  // Per template, while listening: how often it sounds, starts, sounds together with another
  // template, and starts when another one stops (a channel playing the next note of the same instrument)
  class Stats {
    constructor(K) {
      this.K = K;
      this.n = 0; // frames gathered
      this.on = new Float64Array(K);
      this.onsets = new Float64Array(K);
      this.rise = new Float64Array(K);
      this.mass = new Float64Array(K);
      this.co = new Float64Array(K * K);
      this.succ = new Float64Array(K * K);
      this.prev = new Uint8Array(K);
      this.prevX = new Float32Array(K);
      this.ons = []; // onsets of the last NEAR frames
      this.offs = [];
    }

    // x: share of the frame per template
    add(x) {
      const { K, prev, co, succ } = this;
      this.n++;
      const on = [];
      const onset = [];
      const off = [];
      for (let k = 0; k < K; k++) {
        const o = x[k] >= ON ? 1 : 0;
        if (o) {
          on.push(k);
          this.on[k]++;
          if (!prev[k]) {
            onset.push(k);
            this.onsets[k]++;
          }
        } else if (prev[k]) off.push(k);
        const d = x[k] - this.prevX[k];
        if (d > 0) this.rise[k] += d;
        this.mass[k] += x[k];
        this.prevX[k] = x[k];
        prev[k] = o;
      }
      for (let a = 0; a < on.length; a++) for (let b = a + 1; b < on.length; b++) co[on[a] * K + on[b]]++;
      // a template stopping as another starts (now or in the last NEAR frames, either order)
      for (const i of off) {
        for (const j of onset) if (i !== j) succ[Math.min(i, j) * K + Math.max(i, j)]++;
        for (const past of this.ons) for (const j of past) if (i !== j) succ[Math.min(i, j) * K + Math.max(i, j)]++;
      }
      for (const j of onset) for (const past of this.offs) for (const i of past) if (i !== j) succ[Math.min(i, j) * K + Math.max(i, j)]++;
      this.ons.push(onset);
      this.offs.push(off);
      if (this.ons.length > NEAR) {
        this.ons.shift();
        this.offs.shift();
      }
    }

    // A template replaced by a new one: what was gathered about it no longer applies
    reset(k) {
      const K = this.K;
      this.on[k] = this.onsets[k] = this.rise[k] = this.mass[k] = 0;
      for (let i = 0; i < K; i++) this.co[Math.min(i, k) * K + Math.max(i, k)] = this.succ[Math.min(i, k) * K + Math.max(i, k)] = 0;
    }

    toJSON() {
      return { K: this.K, n: this.n, on: Array.from(this.on), onsets: Array.from(this.onsets), rise: Array.from(this.rise), mass: Array.from(this.mass), co: Array.from(this.co), succ: Array.from(this.succ) };
    }

    static from(o) {
      const s = new Stats(o.K);
      for (const k of ['on', 'onsets', 'rise', 'mass', 'co', 'succ']) if (o[k] && o[k].length === s[k].length) s[k].set(o[k]);
      s.n = o.n || 0;
      return s;
    }
  }

  // Features of every pair i < j of templates
  function pairFeatures(W, F, K, stats, pan) {
    const logs = logTemplates(W, F, K);
    const pitch = [];
    const peak = [];
    const prof = [];
    for (let k = 0; k < K; k++) {
      const w = W.subarray(k * F, (k + 1) * F);
      pitch.push(pitchOf(w, F));
      peak.push(peakiness(w));
      prof.push(harmonicProfile(w, pitch[k]));
    }
    const sharp = Array.from({ length: K }, (_, k) => (stats.rise[k] + 1e-3) / (stats.mass[k] + 1e-2));
    const X = [];
    for (let i = 0; i < K; i++)
      for (let j = i + 1; j < K; j++) {
        const ti = peak[i] >= TONAL;
        const tj = peak[j] >= TONAL;
        const co = stats.co[i * K + j];
        const oi = stats.on[i];
        const oj = stats.on[j];
        X.push([
          ti && tj ? cosine(prof[i], prof[j]) : 0,
          shiftSimilarity(logs[i], logs[j], F, 24, 0.6),
          shiftSimilarity(logs[i], logs[j], F, 2, 0.9),
          ti && tj ? 1 : 0,
          !ti && !tj ? 1 : 0,
          Math.abs(pitch[i] - pitch[j]) / 12,
          Math.abs(Math.log(sharp[i] / sharp[j])),
          co / (oi + oj - co + 1),
          stats.succ[i * K + j] / (stats.onsets[i] + stats.onsets[j] + 1),
          Math.abs(Math.log((oi + 1) / (oj + 1))),
          co / (Math.min(oi, oj) + 1),
          Math.log1p(Math.min(oi, oj)) / 5,
          pan ? Math.abs(pan[i] - pan[j]) : 0
        ]);
      }
    return { X, pitch, peak, logs };
  }

  // Probability that two templates are one instrument, from standardised features: a small network
  // (one hidden tanh layer: W1, b1, w2, b2) or a logistic regression (w, b)
  function pairProb(model, x) {
    const D = x.length;
    const z = new Float64Array(D);
    for (let i = 0; i < D; i++) z[i] = (x[i] - model.mu[i]) / model.sd[i];
    let o;
    if (model.W1) {
      o = model.b2;
      for (let j = 0; j < model.b1.length; j++) {
        let a = model.b1[j];
        for (let i = 0; i < D; i++) a += model.W1[j * D + i] * z[i];
        o += model.w2[j] * Math.tanh(a);
      }
    } else {
      o = model.b;
      for (let i = 0; i < D; i++) o += model.w[i] * z[i];
    }
    return 1 / (1 + Math.exp(-o));
  }

  // Groups by average linkage of the learned probabilities; joins while the best pair of groups is at
  // least `at`, and further, the closest first, until there are no more than `max` groups.
  // prev / ids as in group(): sources keep their numbers.
  function groupLearned(W, F, K, stats, model, at, max, prev, ids, pan) {
    const { X, pitch, peak, logs } = pairFeatures(W, F, K, stats, pan);
    const P = [];
    for (let i = 0; i < K; i++) P.push(new Float32Array(K).fill(1));
    let n = 0;
    for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) P[i][j] = P[j][i] = pairProb(model, X[n++]);
    const avg = (a, b) => {
      let s = 0;
      for (const x of a) for (const y of b) s += P[x][y];
      return s / (a.length * b.length);
    };
    let list = Array.from({ length: K }, (_, k) => ({ id: 0, members: [k] }));
    for (;;) {
      let best = -1;
      let bi = -1;
      let bj = -1;
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const v = avg(list[i].members, list[j].members);
          if (v > best) {
            best = v;
            bi = i;
            bj = j;
          }
        }
      if (bi < 0 || (best < at && list.length <= max)) break;
      list[bi] = { id: 0, members: list[bi].members.concat(list[bj].members) };
      list.splice(bj, 1);
    }
    // Numbers stay: a new group takes the number of the old source it shares the most templates with
    // (a template keeps its place when the model is refined), the largest overlaps first
    if (prev && prev.groups.length) {
      const pairs = [];
      list.forEach((g, gi) =>
        prev.groups.forEach((o) => {
          const n = g.members.filter((k) => o.members.includes(k)).length;
          if (n) pairs.push([n, gi, o.id]);
        })
      );
      pairs.sort((a, b) => b[0] - a[0]);
      const taken = new Set();
      for (const [, gi, id] of pairs) {
        if (list[gi].id || taken.has(id)) continue;
        list[gi].id = id;
        taken.add(id);
      }
    }
    // a number belongs to one source only
    const seen = new Set();
    for (const g of list) {
      if (g.id && seen.has(g.id)) g.id = 0;
      if (g.id) seen.add(g.id);
    }
    for (const g of list) if (!g.id) g.id = ids.next++;
    list.sort((a, b) => a.id - b.id);
    return { groups: list, pitch, logs, peak, P };
  }

  // Trained pair model (scripts/instruments-train: 136 four-channel modules, stereo); null: grouping by shape alone
  const PAIRS = {"mu":[0.8048,0.6381,0.4059,0.975,0.0001,1.6888,0.2455,0.0446,0.0986,0.9351,0.1341,1.1488,0.6854],"sd":[0.1922,0.1635,0.1993,0.1562,0.0111,1.2361,0.1959,0.0631,0.0807,0.8037,0.1549,0.1729,0.5099],"W1":[-0.601,-0.3291,0.7681,0.2002,0.0987,0.8873,0.217,0.019,-0.2269,-0.1503,0.7248,0.2313,0.281,-0.0441,0.0777,-0.1499,-0.21,0.1059,0.0941,-0.0586,0.1025,-0.081,-0.0922,0.0263,-0.0117,-0.0841,0.003,0.0425,0.2185,-0.1035,-0.0359,0.1634,-0.0063,0.0512,-0.0309,0.1637,0.0773,0.1196,-0.158,-0.0145,0.242,0.2412,0.7254,0.1153,-0.0607,-0.582,1.3429,0.5824,-0.7032,0.0083,-0.3722,-0.5123,-0.2749,0.594,0.0877,0.6474,-0.2099,-1.049,0.0501,0.0462,-0.0521,0.1277,0.0193,0.4388,-1.1172,-0.4138,-0.2393,-0.3451,0.4673,-0.0145,-0.3361,-0.5712,-0.4624,0.6684,0.0834,0.0672,-1.5929,0.2336,0.3414,0.1424,-0.9124,-0.1945,0.0446,-0.3988,-0.0053,0.2666,-0.8999,-0.3021,0.0929,0.2776,0.4164,0.1502,1.1918,0.8331,-0.0892,0.0331,0.4741,0.1189,0.2443,-0.3841,0.4271,-0.2346,1.3867,0.2503,-0.2383,0.4158,0.1309,0.1257,0.1835,-0.1272,0.8546,0.4232,0.1452,-1.0618,0.0833,-0.8803,-0.5856,0.2771,-0.2846,0.4167,-0.0306,0.0493,0.0048,0.1515,0.9654,-1.582,-0.3674,0.575,-0.3833,0.2131,0.1369,0.1275,0.2211,0.1777,-0.0363,0.1678,-0.0313,-0.1436,0.1216,0.1792,-0.0104,0.0518,-0.192,0.1439,-0.0556,-0.2307,-0.1572,0.0454,-0.0901,-0.1052,0.0656,0.045,0.1181,-0.0203,0.1223,-0.0797,0.0103,0.2107,-0.4295,0.6558,-0.0646,0.272,-0.2947,-0.1789,-0.2482,0.3515,0.3015,-0.479,-0.9823,0.1429,0.5187,-0.3251,-0.2186,0.0984,-0.1644,-0.8166,0.5116,-0.1807,-0.9556,-0.0177,-0.0543,-0.7828,0.1461,-0.28,-0.4876,-0.3404,-0.1133,0.0403,-0.0829,0.3153,0.5072,-0.536,0.5266,-1.1337,0.2211,-0.0751,-0.0242,0.0523,0.1029,-0.0402,-0.2511,0.1997,0.1756,0.0652,-0.0146,0.0818,0.0008,0.0247],"b1":[1.7838,-0.0232,0.0987,1.9983,-1.3494,-0.6671,1.5352,-1.1515,1.0783,-0.501,-0.0082,0.0312,-0.785,-0.0732,-0.9848,0.1574],"w2":[-0.629,0.0234,0.0189,0.6564,0.5103,0.3563,-0.4271,0.468,0.3488,0.5052,0.0278,0.0025,-0.2928,0.2471,0.7727,-0.0289],"b2":0.5434};

  const api = { PAIRS, SR, FRAME, HOP, LOW, BANDS, ON, Spec, Stats, initW, colSums, activate, Learner, group, groupLearned, pairFeatures, pairProb, shiftSimilarity, pitchOf, logTemplates, peakiness };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.InstCore = api;
})(typeof self !== 'undefined' ? self : this);
