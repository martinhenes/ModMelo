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

  const api = { SR, FRAME, HOP, LOW, BANDS, Spec, initW, colSums, activate, Learner, group, shiftSimilarity, pitchOf, logTemplates, peakiness };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.InstCore = api;
})(typeof self !== 'undefined' ? self : this);
