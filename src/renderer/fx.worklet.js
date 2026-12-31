/*
  The DSP of ModMelo's built-in plugins that Web Audio has no node for (effects.js builds
  the chain; the equalizer, compressor, reverb and convolution are Web Audio nodes there).
  One processor, 'mm-fx', runs one effect, chosen by processorOptions.type:

    stereo     mid/side width, bass kept in mono below a frequency
    crossfeed  Bauer stereo-to-binaural (the bs2b filter): hard-panned Amiga channels
               blended like speakers in a room, for headphones
    bass       psychoacoustic bass: harmonics of the bass plus a low shelf
    tape       asymmetric soft saturation and a gentle high roll-off
    exciter    harmonics of the highs added back on top
    bitcrush   fewer bits and a lower sample rate (sample and hold)
    limiter    lookahead peak limiter with a ceiling (never lets a peak through)
    denoise    spectral noise reduction: the noise floor of each frequency is learned
               while the music plays and pulled down (STFT, both channels linked)
    tuning     pitch shift to another concert pitch (A4 = 432 Hz…) at the same tempo
               (phase vocoder, both channels linked)

  Messages in:  { p: { …params } }   new parameter values (the full set of the effect)
                { stop: true }       the effect was switched off: stop processing
  Messages out: { gr: dB }           gain reduction of the limiter, ~ every 25 ms
*/

// RBJ biquad, transposed direct form II
class Biquad {
  constructor() {
    this.b0 = 1;
    this.b1 = this.b2 = this.a1 = this.a2 = 0;
    this.z1 = this.z2 = 0;
  }

  set(type, f, q, gainDb, sr) {
    const w = (2 * Math.PI * Math.min(Math.max(f, 5), sr * 0.49)) / sr;
    const c = Math.cos(w);
    const s = Math.sin(w);
    const al = s / (2 * q);
    const A = Math.pow(10, (gainDb || 0) / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lp') {
      b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al;
    } else if (type === 'hp') {
      b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al;
    } else if (type === 'ls') {
      const sq = 2 * Math.sqrt(A) * al;
      b0 = A * (A + 1 - (A - 1) * c + sq); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - sq);
      a0 = A + 1 + (A - 1) * c + sq; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - sq;
    } else {
      // high shelf
      const sq = 2 * Math.sqrt(A) * al;
      b0 = A * (A + 1 + (A - 1) * c + sq); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - sq);
      a0 = A + 1 - (A - 1) * c + sq; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - sq;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }

  run(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

const dbToGain = (db) => Math.pow(10, db / 20);
const Q = Math.SQRT1_2;

// --- Stereo enhancer ------------------------------------------------------------------
class Stereo {
  constructor(sr) {
    this.sr = sr;
    this.lp = new Biquad();
  }

  set(p) {
    this.w = p.width / 100;
    this.mono = p.bassMono;
    this.lp.set('lp', Math.max(20, this.mono), Q, 0, this.sr);
    // Wider than the original makes it louder: keep the level about the same
    this.g = this.w > 1 ? 1 / Math.sqrt((1 + this.w * this.w) / 2) : 1;
  }

  run(L, R, oL, oR, n) {
    const { w, g, lp } = this;
    const mono = this.mono > 0;
    for (let i = 0; i < n; i++) {
      const m = (L[i] + R[i]) * 0.5;
      let s = (L[i] - R[i]) * 0.5;
      if (mono) s -= lp.run(s);
      s *= w;
      oL[i] = (m + s) * g;
      oR[i] = (m - s) * g;
    }
  }
}

// --- Crossfeed (bs2b) -----------------------------------------------------------------
class Crossfeed {
  constructor(sr) {
    this.sr = sr;
    this.loL = this.loR = this.hiL = this.hiR = this.asL = this.asR = 0;
  }

  set(p) {
    const sr = this.sr;
    const feed = p.feed;
    const GB_lo = feed * -5 / 6 - 3;
    const GB_hi = feed / 6 - 3;
    const G_lo = dbToGain(GB_lo);
    const G_hi = 1 - dbToGain(GB_hi);
    const Fc_hi = p.fcut * Math.pow(2, (GB_lo - 20 * Math.log10(G_hi)) / 12);
    let x = Math.exp((-2 * Math.PI * p.fcut) / sr);
    this.a0_lo = G_lo * (1 - x);
    this.b1_lo = x;
    x = Math.exp((-2 * Math.PI * Fc_hi) / sr);
    this.a0_hi = 1 - G_hi * (1 - x);
    this.a1_hi = -x;
    this.b1_hi = x;
    this.gain = 1 / (1 - G_hi + G_lo);
  }

  run(L, R, oL, oR, n) {
    const { a0_lo, b1_lo, a0_hi, a1_hi, b1_hi, gain } = this;
    let { loL, loR, hiL, hiR, asL, asR } = this;
    for (let i = 0; i < n; i++) {
      const l = L[i];
      const r = R[i];
      loL = a0_lo * l + b1_lo * loL;
      loR = a0_lo * r + b1_lo * loR;
      hiL = a0_hi * l + a1_hi * asL + b1_hi * hiL;
      hiR = a0_hi * r + a1_hi * asR + b1_hi * hiR;
      asL = l;
      asR = r;
      oL[i] = (hiL + loR) * gain;
      oR[i] = (hiR + loL) * gain;
    }
    // keep denormals away
    this.loL = Math.abs(loL) < 1e-20 ? 0 : loL;
    this.loR = Math.abs(loR) < 1e-20 ? 0 : loR;
    this.hiL = Math.abs(hiL) < 1e-20 ? 0 : hiL;
    this.hiR = Math.abs(hiR) < 1e-20 ? 0 : hiR;
    this.asL = asL;
    this.asR = asR;
  }
}

// --- Bass enhancer --------------------------------------------------------------------
class Bass {
  constructor(sr) {
    this.sr = sr;
    this.lp1 = new Biquad();
    this.lp2 = new Biquad();
    this.hp = new Biquad();
    this.top = new Biquad();
    this.shL = new Biquad();
    this.shR = new Biquad();
  }

  set(p) {
    const sr = this.sr;
    const f = p.freq;
    this.lp1.set('lp', f, Q, 0, sr);
    this.lp2.set('lp', f, Q, 0, sr);
    // keep only the harmonics: above the fundamental, below its 4th harmonic
    this.hp.set('hp', f * 1.2, Q, 0, sr);
    this.top.set('lp', f * 4, Q, 0, sr);
    this.shL.set('ls', f, Q, p.boost, sr);
    this.shR.set('ls', f, Q, p.boost, sr);
    this.amt = (p.harm / 100) * 1.6;
  }

  run(L, R, oL, oR, n) {
    const { lp1, lp2, hp, top, shL, shR, amt } = this;
    for (let i = 0; i < n; i++) {
      const b = lp2.run(lp1.run((L[i] + R[i]) * 0.5));
      // even (rectified) and odd (soft clip) harmonics
      const h = top.run(hp.run(Math.abs(b) * 0.8 + Math.tanh(b * 3) * 0.35));
      const add = h * amt;
      oL[i] = shL.run(L[i]) + add;
      oR[i] = shR.run(R[i]) + add;
    }
  }
}

// --- Tape saturation ------------------------------------------------------------------
class Tape {
  constructor(sr) {
    this.sr = sr;
    this.toneL = new Biquad();
    this.toneR = new Biquad();
    this.dcL = new Biquad();
    this.dcR = new Biquad();
  }

  set(p) {
    this.drive = dbToGain(p.drive);
    this.bias = (p.bias / 100) * 0.5;
    this.biasOff = Math.tanh(this.bias);
    // makeup so that louder drive is not just louder
    this.makeup = dbToGain(p.out) / Math.sqrt(this.drive);
    this.toneL.set('lp', p.tone, 0.6, 0, this.sr);
    this.toneR.set('lp', p.tone, 0.6, 0, this.sr);
    this.dcL.set('hp', 12, Q, 0, this.sr);
    this.dcR.set('hp', 12, Q, 0, this.sr);
  }

  run(L, R, oL, oR, n) {
    const { drive, bias, biasOff, makeup, toneL, toneR, dcL, dcR } = this;
    for (let i = 0; i < n; i++) {
      const l = Math.tanh(L[i] * drive + bias) - biasOff;
      const r = Math.tanh(R[i] * drive + bias) - biasOff;
      oL[i] = dcL.run(toneL.run(l)) * makeup;
      oR[i] = dcR.run(toneR.run(r)) * makeup;
    }
  }
}

// --- Exciter --------------------------------------------------------------------------
class Exciter {
  constructor(sr) {
    this.sr = sr;
    this.f = [0, 1, 2, 3].map(() => new Biquad());
  }

  set(p) {
    for (const f of this.f) f.set('hp', p.freq, Q, 0, this.sr);
    this.drive = 1 + (p.drive / 100) * 12;
    this.amt = (p.amount / 100) * 0.6;
  }

  run(L, R, oL, oR, n) {
    const [aL, bL, aR, bR] = this.f;
    const { drive, amt } = this;
    for (let i = 0; i < n; i++) {
      const hl = bL.run(Math.tanh(aL.run(L[i]) * drive) / drive * 2);
      const hr = bR.run(Math.tanh(aR.run(R[i]) * drive) / drive * 2);
      oL[i] = L[i] + hl * amt;
      oR[i] = R[i] + hr * amt;
    }
  }
}

// --- Bitcrusher -----------------------------------------------------------------------
class Bitcrush {
  constructor(sr) {
    this.sr = sr;
    this.ph = 1;
    this.hl = this.hr = 0;
  }

  set(p) {
    this.levels = Math.pow(2, p.bits - 1);
    this.step = Math.min(1, p.rate / this.sr);
    this.mix = p.mix / 100;
  }

  run(L, R, oL, oR, n) {
    const { levels, step, mix } = this;
    const dry = 1 - mix;
    for (let i = 0; i < n; i++) {
      this.ph += step;
      if (this.ph >= 1) {
        this.ph -= 1;
        this.hl = Math.round(L[i] * levels) / levels;
        this.hr = Math.round(R[i] * levels) / levels;
      }
      oL[i] = L[i] * dry + this.hl * mix;
      oR[i] = R[i] * dry + this.hr * mix;
    }
  }
}

// --- Limiter --------------------------------------------------------------------------
// The gain needed by each sample is the minimum over a window that looks ahead of the
// (delayed) output; averaging that over the lookahead gives a smooth gain curve that is
// still never above what any peak in the window needs.
class Limiter {
  constructor(sr, post) {
    this.post = post;
    const N = Math.max(8, Math.round(sr * 0.005));
    this.N = N;
    this.sr = sr;
    this.dl = new Float32Array(N + 1);
    this.dr = new Float32Array(N + 1);
    this.avg = new Float64Array(N + 1);
    this.sum = N + 1;
    this.avg.fill(1);
    this.pos = 0;
    this.t = 0;
    // monotonic deque of (time, required gain) over the last N + 2 samples
    const cap = N + 4;
    this.qt = new Float64Array(cap);
    this.qv = new Float32Array(cap);
    this.cap = cap;
    this.qh = 0;
    this.qn = 0;
    this.rel = 1;
    this.minG = 1;
    this.blocks = 0;
  }

  set(p) {
    this.ceil = dbToGain(p.ceiling);
    this.inG = dbToGain(p.input);
    this.relC = Math.exp(-1 / ((p.release / 1000) * this.sr));
  }

  run(L, R, oL, oR, n) {
    const { N, dl, dr, avg, qt, qv, cap, ceil, inG, relC } = this;
    const span = N + 1;
    let { pos, t, qh, qn, rel, sum, minG } = this;
    for (let i = 0; i < n; i++, t++) {
      const l = L[i] * inG;
      const r = R[i] * inG;
      const pk = Math.max(Math.abs(l), Math.abs(r));
      const need = pk > ceil ? ceil / pk : 1;
      while (qn && qv[(qh + qn - 1) % cap] >= need) qn--;
      qt[(qh + qn) % cap] = t;
      qv[(qh + qn) % cap] = need;
      qn++;
      while (qt[qh] < t - span) {
        qh = (qh + 1) % cap;
        qn--;
      }
      const m = qv[qh];
      // release: rise back slowly, drop at once
      rel = Math.min(m, 1 - (1 - rel) * relC);
      sum += rel - avg[pos];
      avg[pos] = rel;
      const g = Math.min(1, sum / span);
      if (g < minG) minG = g;
      const yl = dl[pos] * g;
      const yr = dr[pos] * g;
      dl[pos] = l;
      dr[pos] = r;
      pos = pos + 1 === span ? 0 : pos + 1;
      oL[i] = yl > ceil ? ceil : yl < -ceil ? -ceil : yl;
      oR[i] = yr > ceil ? ceil : yr < -ceil ? -ceil : yr;
    }
    // the running sum drifts with float rounding: rebuild it now and then
    if (t % 65536 < n) {
      sum = 0;
      for (let k = 0; k < span; k++) sum += avg[k];
    }
    Object.assign(this, { pos, t, qh, qn, rel, sum });
    if (++this.blocks >= 8) {
      this.blocks = 0;
      this.post({ gr: minG < 1 ? 20 * Math.log10(minG) : 0 });
      minG = 1;
    }
    this.minG = minG;
  }
}

// --- STFT ------------------------------------------------------------------------------
// A sliding STFT with a sqrt-Hann window on both sides, `over` frames overlapping (4: 75 %);
// frame() of the subclass turns inL / inR (the last N samples) into outL / outR (added on).
// Left and right go through one complex FFT (L + iR).
class Stft {
  constructor(sr, N, over = 4) {
    this.N = N;
    this.hop = N / over;
    this.sc = 2 / (N * over); // the windows (sqrt-Hann²) add up to over / 2; the inverse FFT needs 1/N
    this.sr = sr;
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    // bit reversal and twiddles
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float32Array(N / 2);
    this.sin = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / N);
      this.sin[i] = Math.sin((2 * Math.PI * i) / N);
    }
    this.inL = new Float32Array(N);
    this.inR = new Float32Array(N);
    this.outL = new Float32Array(N);
    this.outR = new Float32Array(N);
    this.re = new Float32Array(N);
    this.im = new Float32Array(N);
    this.fill = 0; // samples gathered since the last frame
    this.rd = 0; // read position in out*
  }

  fft(re, im, inverse) {
    const { N, rev } = this;
    for (let i = 0; i < N; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sgn = inverse ? 1 : -1;
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1;
      const step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step];
          const wi = sgn * this.sin[k * step];
          const a = s + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  run(L, R, oL, oR, n) {
    const { N, hop, inL, inR, outL, outR } = this;
    for (let i = 0; i < n; i++) {
      // input: a sliding window of the last N samples
      inL[N - hop + this.fill] = L[i];
      inR[N - hop + this.fill] = R[i];
      oL[i] = outL[this.rd];
      oR[i] = outR[this.rd];
      this.rd++;
      if (++this.fill === hop) {
        this.fill = 0;
        // out: what has been read moves out, the rest moves up
        outL.copyWithin(0, hop);
        outR.copyWithin(0, hop);
        outL.fill(0, N - hop);
        outR.fill(0, N - hop);
        this.rd = 0;
        this.frame();
        inL.copyWithin(0, hop);
        inR.copyWithin(0, hop);
      }
    }
  }
}

// --- Noise reduction ------------------------------------------------------------------
const BIN_SMOOTH = 0.8;
const MIN_BIAS = 2;
// The gain is the same for both channels and real, so one inverse FFT gives both back.
class Denoise extends Stft {
  constructor(sr) {
    super(sr, sr > 64000 ? 2048 : 1024);
    const { N } = this;
    const bins = N / 2 + 1;
    this.pow = new Float32Array(bins);
    this.noise = new Float32Array(bins);
    this.gain = new Float32Array(bins).fill(1);
    this.frames = 0;
    // Minimum statistics: the noise of a bin is the lowest its (smoothed) power has been
    // over the last ~3.2 s, kept as SUBS minima of ~0.4 s each. A note held perfectly
    // steady for longer would count as noise; music rarely holds one that long.
    this.SUBS = 8;
    this.subLen = Math.max(4, Math.round((0.4 * sr) / this.hop));
    this.sub = Array.from({ length: this.SUBS }, () => new Float32Array(bins).fill(Infinity));
    this.cur = new Float32Array(bins).fill(Infinity);
    this.subPos = 0;
    this.subN = 0;
  }

  set(p) {
    this.floor = dbToGain(-p.reduce);
    this.over = 1 + (p.sens / 100) * 3;
  }

  frame() {
    const { N, win, re, im, inL, inR, pow, noise, gain, floor, over, cur, sub } = this;
    for (let i = 0; i < N; i++) {
      re[i] = inL[i] * win[i];
      im[i] = inR[i] * win[i];
    }
    // digital silence (and the first, partly empty windows) says nothing about the noise
    let energy = 0;
    for (let i = 0; i < N; i += 4) energy += Math.abs(inL[i]) + Math.abs(inR[i]);
    const learn = this.frames >= 4 && energy > N * 1e-6;
    this.fft(re, im, false);
    const half = N / 2;
    const first = this.frames === 0;
    for (let k = 0; k <= half; k++) {
      const j = (N - k) % N;
      const p = (re[k] * re[k] + im[k] * im[k] + re[j] * re[j] + im[j] * im[j]) * 0.25;
      pow[k] = first ? p : pow[k] * BIN_SMOOTH + p * (1 - BIN_SMOOTH);
      if (learn && pow[k] < cur[k]) cur[k] = pow[k];
      let m = cur[k];
      for (let s = 0; s < sub.length; s++) if (sub[s][k] < m) m = sub[s][k];
      // the minimum of a fluctuating power is below its mean: lift it back (nothing learned
      // yet: no noise)
      noise[k] = m === Infinity ? 0 : m * MIN_BIAS;
      const g = Math.max(floor, 1 - (over * noise[k]) / (pow[k] + 1e-20));
      // fall quickly, recover a little slower: fewer "musical noise" twitters
      gain[k] = g < gain[k] ? g : gain[k] * 0.5 + g * 0.5;
    }
    this.frames++;
    if (learn && ++this.subN >= this.subLen) {
      this.subN = 0;
      sub[this.subPos].set(cur);
      this.subPos = (this.subPos + 1) % sub.length;
      cur.fill(Infinity);
    }
    for (let k = 0; k <= half; k++) {
      const g = gain[k];
      re[k] *= g; im[k] *= g;
      if (k && k < half) {
        re[N - k] *= g; im[N - k] *= g;
      }
    }
    this.fft(re, im, true);
    // sqrt-Hann² at 75 % overlap sums to 2; the inverse FFT needs 1/N
    const sc = 1 / (N * 2);
    const { outL, outR } = this;
    for (let i = 0; i < N; i++) {
      outL[i] += re[i] * win[i] * sc;
      outR[i] += im[i] * win[i] * sc;
    }
  }
}

// --- Tuning -----------------------------------------------------------------------------
// The pitch times a4 / 440 at the same tempo (A = 432 Hz: a third of a semitone lower).
// Phase vocoder with peak shifting (Laroche & Dolson): each spectral peak moves together
// with the bins around it, by whole bins, and a phase rotation it carries from frame to
// frame gives the exact frequency. Peaks and phases come from L + R and both channels get
// the same shift and rotation, so the stereo image stays as it was. At 440 Hz nothing moves
// and the STFT gives back the input exactly.
const princ = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

class Tuning extends Stft {
  constructor(sr) {
    super(sr, sr > 64000 ? 4096 : 2048, 8);
    const bins = this.N / 2 + 1;
    const f = () => new Float32Array(bins);
    Object.assign(this, {
      lr: f(), li: f(), rr: f(), ri: f(), // the spectra of L and R
      yl: f(), yli: f(), yr: f(), yri: f(), // shifted
      pw: f(), ph: f(), prevPh: f(), rot: f(), prevRot: f(),
      peaks: new Int32Array(bins),
      r: 1
    });
  }

  set(p) {
    this.r = (Number(p.a4) || 440) / 440;
  }

  frame() {
    const { N, hop, win, re, im, inL, inR, lr, li, rr, ri, yl, yli, yr, yri, pw, ph, prevPh, peaks, r } = this;
    for (let i = 0; i < N; i++) {
      re[i] = inL[i] * win[i];
      im[i] = inR[i] * win[i];
    }
    this.fft(re, im, false);
    const half = N / 2;
    let max = 0;
    for (let k = 0; k <= half; k++) {
      const j = (N - k) % N;
      // Z = L + iR: L = (Z[k] + conj Z[N-k]) / 2, R = (Z[k] - conj Z[N-k]) / 2i
      lr[k] = (re[k] + re[j]) * 0.5; li[k] = (im[k] - im[j]) * 0.5;
      rr[k] = (im[k] + im[j]) * 0.5; ri[k] = (re[j] - re[k]) * 0.5;
      pw[k] = lr[k] * lr[k] + li[k] * li[k] + rr[k] * rr[k] + ri[k] * ri[k];
      ph[k] = Math.atan2(li[k] + ri[k], lr[k] + rr[k]);
      if (pw[k] > max) max = pw[k];
      yl[k] = yli[k] = yr[k] = yri[k] = 0;
    }
    // peaks: higher than two bins on each side, at most 70 dB under the loudest
    let np = 0;
    const floor = max * 1e-7;
    for (let k = 2; k <= half - 2; k++) {
      const p = pw[k];
      if (p > floor && p > pw[k - 1] && p >= pw[k + 1] && p > pw[k - 2] && p >= pw[k + 2]) peaks[np++] = k;
    }
    if (!np) peaks[np++] = Math.max(1, Math.min(half - 1, pw.indexOf(max)));
    const { rot, prevRot } = this;
    const binW = (2 * Math.PI) / N;
    let lo = 0;
    for (let q = 0; q < np; q++) {
      const p = peaks[q];
      // the region of a peak reaches to the quietest bin before the next peak
      let hi = half;
      if (q + 1 < np) {
        hi = p;
        for (let k = p + 1; k < peaks[q + 1]; k++) if (pw[k] < pw[hi]) hi = k;
      }
      // the peak's true frequency (rad / sample) from its phase advance since the last frame
      const w = binW * p + princ(ph[p] - prevPh[p] - hop * binW * p) / hop;
      // moved by whole bins; (-1)^s keeps the window's centre where it was, so a peak
      // that moves on to the next bin does not flip
      const exact = (w * (r - 1)) / binW;
      const s = Math.round(exact);
      const t = princ(prevRot[p] + hop * w * (r - 1));
      const th = t + (s & 1 ? Math.PI : 0);
      // the part of a bin the shift could not move turns within each window: the frames add up
      // a little weaker (the Hann window's response that far off its centre), made up here
      const dl = Math.abs(exact - s);
      const g = dl > 1e-4 ? ((1 - dl * dl) * Math.PI * dl) / Math.sin(Math.PI * dl) : 1;
      const c = Math.cos(th) * g;
      const si = Math.sin(th) * g;
      for (let k = lo; k <= hi; k++) {
        rot[k] = t;
        const d = k + s;
        if (d < 0 || d > half) continue;
        yl[d] += lr[k] * c - li[k] * si; yli[d] += lr[k] * si + li[k] * c;
        yr[d] += rr[k] * c - ri[k] * si; yri[d] += rr[k] * si + ri[k] * c;
      }
      lo = hi + 1;
    }
    prevPh.set(ph);
    this.rot = prevRot;
    this.prevRot = rot;
    // back to Z = L + iR; DC and Nyquist stay real
    for (let k = 0; k <= half; k++) {
      if (k === 0 || k === half) {
        re[k] = yl[k];
        im[k] = yr[k];
        continue;
      }
      re[k] = yl[k] - yri[k]; im[k] = yli[k] + yr[k];
      re[N - k] = yl[k] + yri[k]; im[N - k] = yr[k] - yli[k];
    }
    this.fft(re, im, true);
    const { sc } = this;
    const { outL, outR } = this;
    for (let i = 0; i < N; i++) {
      outL[i] += re[i] * win[i] * sc;
      outR[i] += im[i] * win[i] * sc;
    }
  }
}

const TYPES = { stereo: Stereo, crossfeed: Crossfeed, bass: Bass, tape: Tape, exciter: Exciter, bitcrush: Bitcrush, limiter: Limiter, denoise: Denoise, tuning: Tuning };

class FxProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { type, p } = options.processorOptions || {};
    const C = TYPES[type] || Stereo;
    this.fx = new C(sampleRate, (msg) => this.port.postMessage(msg));
    this.fx.set(p || {});
    this.zero = new Float32Array(128);
    this.port.onmessage = (e) => {
      if (e.data && e.data.p) this.fx.set(e.data.p);
      if (e.data && e.data.stop) this.stopped = true;
    };
  }

  process(inputs, outputs) {
    if (this.stopped) return false; // switched off: let the node go
    const out = outputs[0];
    const n = out[0].length;
    const inp = inputs[0] || [];
    if (this.zero.length !== n) this.zero = new Float32Array(n);
    const L = inp[0] || this.zero;
    const R = inp[1] || L;
    this.fx.run(L, R, out[0], out[1] || out[0], n);
    return true;
  }
}

registerProcessor('mm-fx', FxProcessor);

/*
  'mm-vst': a VST3 plug-in in the chain. The plug-in runs in the host process (vst.worker.js
  carries the audio there and back), so its output arrives some time later. The output is the
  input delayed by a fixed `latency` (frames): the processed sound when it has arrived for that
  moment, else the unprocessed sound of the same moment (the host is late, busy or gone; the
  music never stops). Blocks go out in chunks of CHUNK frames.

  Messages in (node port): { link: MessagePort }   the worker's end for this plug-in
  Messages in (node port): { stop }                the plug-in was unloaded
  Messages in (link):      { pos, l, r }           processed audio from frame `pos`
  Messages out (node port): { late }               blocks that came too late, now and then
*/
const CHUNK = 512;
const RING = 1 << 15;
const MASK = RING - 1;

class VstProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.latency = Math.min(RING - 4 * CHUNK, Math.max(CHUNK * 2, o.latency || 3072));
    this.t = 0; // frames through so far
    this.dryL = new Float32Array(RING);
    this.dryR = new Float32Array(RING);
    this.wetL = new Float32Array(RING);
    this.wetR = new Float32Array(RING);
    this.at = new Float64Array(RING).fill(-1); // the frame each wet sample belongs to
    this.cl = new Float32Array(CHUNK);
    this.cr = new Float32Array(CHUNK);
    this.fill = 0;
    this.silent = 0; // silent chunks in a row (none are sent after a while)
    this.late = 0;
    this.link = null;
    this.zero = new Float32Array(128);
    this.port.onmessage = (e) => {
      if (e.data && e.data.stop) this.stopped = true;
      if (e.data && e.data.link) {
        this.link = e.data.link;
        this.link.onmessage = (m) => this.receive(m.data);
      }
    };
  }

  receive(d) {
    const { pos, l, r } = d;
    // too late to be heard: the moment has already been played unprocessed
    if (pos + l.length <= this.t - this.latency) {
      this.late++;
      return;
    }
    for (let k = 0; k < l.length; k++) {
      const p = pos + k;
      const i = p & MASK;
      this.wetL[i] = l[k];
      this.wetR[i] = r[k];
      this.at[i] = p;
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const n = out[0].length;
    const inp = inputs[0] || [];
    if (this.zero.length !== n) this.zero = new Float32Array(n);
    const L = inp[0] || this.zero;
    const R = inp[1] || L;
    const oL = out[0];
    const oR = out[1] || out[0];
    if (this.stopped) return false; // unloaded: let the node go
    const { dryL, dryR, wetL, wetR, at, latency } = this;
    for (let i = 0; i < n; i++) {
      const t = this.t + i;
      const w = t & MASK;
      dryL[w] = L[i];
      dryR[w] = R[i];
      this.cl[this.fill] = L[i];
      this.cr[this.fill] = R[i];
      if (++this.fill === CHUNK) this.flush(t + 1 - CHUNK);
      const p = t - latency;
      if (p < 0) {
        oL[i] = 0;
        oR[i] = 0;
        continue;
      }
      const j = p & MASK;
      if (at[j] === p) {
        oL[i] = wetL[j];
        oR[i] = wetR[j];
      } else {
        oL[i] = dryL[j];
        oR[i] = dryR[j];
      }
    }
    this.t += n;
    if (this.late && (this.t & 0x3ffff) < n) {
      this.port.postMessage({ late: this.late });
      this.late = 0;
    }
    return true;
  }

  flush(pos) {
    this.fill = 0;
    let quiet = true;
    for (let k = 0; k < CHUNK; k += 4) {
      if (this.cl[k] !== 0 || this.cr[k] !== 0) {
        quiet = false;
        break;
      }
    }
    this.silent = quiet ? this.silent + 1 : 0;
    // long silence (paused): stop sending after ~4 s, so a reverb tail still rings out
    if (!this.link || this.silent * CHUNK > sampleRate * 4) return;
    const l = this.cl;
    const r = this.cr;
    this.cl = new Float32Array(CHUNK);
    this.cr = new Float32Array(CHUNK);
    this.link.postMessage({ pos, l, r }, [l.buffer, r.buffer]);
  }
}

registerProcessor('mm-vst', VstProcessor);
