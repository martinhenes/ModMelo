'use strict';

/*
  Extra analyzer views. Every view is { name, note, draw(canvas, env) } where env holds
  the current analyser data (see vizEnv() in renderer.js):
    ready, playing, now, dpr-independent data:
    freq (dB, Float32Array), binHz, chan() -> {L, R, binHz} per-channel spectra,
    tdL / tdR (time domain, -1..1), sampleRate, accent (#rrggbb), mem(key, init)
    fall: multiplies per-frame fall rates (the Spectrum speed setting and the time since the
    last frame), so bars fall alike at 30 and 60 fps
    pal: the colour profile chosen for this spectrum type (makePal), null = the type's own colours
  Spectrum type 1 and oscilloscope type 1 live in renderer.js (drawSpectrum / drawScope).
*/
(function () {
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const DB_MIN = -90;
  const norm = (db) => clamp((db - DB_MIN) / -DB_MIN, 0, 1);
  // Tighter range for bar displays so typical music fills more of the height
  const normBar = (db) => clamp((db + 80) / 68, 0, 1);

  // Slow automatic gain for the oscilloscope views: quiet music still fills the screen
  function autoGain(env, key, ...bufs) {
    const m = env.mem(`gain:${key}`, () => ({ g: 1 }));
    if (!env.ready || !env.playing) return m.g;
    let peak = 0;
    for (const b of bufs) for (let i = 0; i < b.length; i += 4) { const a = b[i] < 0 ? -b[i] : b[i]; if (a > peak) peak = a; }
    const target = clamp(0.85 / Math.max(peak, 0.03), 1, 8);
    m.g += (target - m.g) * (target < m.g ? 0.3 : 0.03);
    return m.g;
  }
  const SCOPE_BG = '#0a1324';

  // ---------------------------------------------------------------- Colour profiles
  // Chosen per spectrum type next to the type switch. dir 'h': the colour runs along the
  // frequencies (bass → treble); 'v': along the level (quiet → loud). 'original' keeps each
  // type's own look; 'accent' follows the app's accent colour.
  const PALETTES = [
    { id: 'original' },
    { id: 'accent', name: 'accent', dir: 'v' },
    { id: 'rainbow', name: 'rainbow', dir: 'h', stops: ['#ff3b3b', '#ff9a1f', '#ffe14a', '#3ee07a', '#22d3ee', '#3b6cff', '#a855f7'] },
    { id: 'rainbowV', name: 'rainbow', dir: 'v', stops: ['#a855f7', '#3b6cff', '#22d3ee', '#3ee07a', '#ffe14a', '#ff9a1f', '#ff3b3b'] },
    { id: 'fire', name: 'fire', dir: 'v', stops: ['#6e0b00', '#c81e00', '#ff5a00', '#ffb300', '#fff3b0'] },
    { id: 'ocean', name: 'ocean', dir: 'v', stops: ['#0a2f6b', '#0a6fb5', '#1fb6d6', '#7fe8f0', '#e8ffff'] },
    { id: 'neon', name: 'neon', dir: 'h', stops: ['#ff2bd6', '#8f3bff', '#2b7bff', '#00f0ff'] },
    { id: 'sunset', name: 'sunset', dir: 'h', stops: ['#5b21b6', '#c2207a', '#ff5e3a', '#ffb238', '#ffe66d'] },
    { id: 'aurora', name: 'aurora', dir: 'h', stops: ['#00e0a0', '#00b8c8', '#3a7bff', '#9b5cff', '#ff5cc8'] },
    { id: 'vu', name: 'vu', dir: 'v', stops: ['#1fd28f', '#1fd28f', '#a6e22e', '#ffd23f', '#ff8a2b', '#ff3b3b'] },
    { id: 'ice', name: 'ice', dir: 'v', stops: ['#1e40af', '#3b82f6', '#93c5fd', '#e0f2fe', '#ffffff'] },
    { id: 'synthwave', name: 'synthwave', dir: 'v', stops: ['#4c1d95', '#8b1eff', '#ff2bd6', '#ff6ec7', '#00f0ff'] },
    { id: 'viridis', name: 'viridis', dir: 'h', stops: ['#482878', '#3b528b', '#21918c', '#5ec962', '#fde725'] },
    { id: 'magma', name: 'magma', dir: 'v', stops: ['#3b0f70', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf'] },
    { id: 'amber', name: 'amber', dir: 'v', stops: ['#7a4200', '#b86e00', '#ffb000', '#ffd68a'] },
    { id: 'phosphor', name: 'phosphor', dir: 'v', stops: ['#0f6b26', '#14a33a', '#3dff6e', '#c8ffd4'] },
    { id: 'silver', name: 'silver', dir: 'v', stops: ['#4b5160', '#8a91a0', '#c9ced8', '#ffffff'] },
    // the user's own: its direction and points come with makePal (custom)
    { id: 'custom', name: 'custom', dir: 'v', custom: true }
  ];

  // A custom gradient as given (settings): { dir: 'v' | 'h', stops: [{ p: 0..1, c: '#rrggbb' }],
  // peak: '#rrggbb' (the colour of the peak markers; none: each type's own) }, made safe: at least
  // two points, sorted, positions within 0..1
  const CUSTOM_DEFAULT = { dir: 'v', stops: [{ p: 0, c: '#1e3a8a' }, { p: 0.5, c: '#22d3ee' }, { p: 1, c: '#f0abfc' }] };
  function cleanCustom(def) {
    const ok = def && Array.isArray(def.stops) ? def.stops.filter((x) => x && /^#[0-9a-f]{6}$/i.test(x.c) && Number.isFinite(x.p)) : [];
    const stops = ok.map((x) => ({ p: clamp(x.p, 0, 1), c: x.c.toLowerCase() })).sort((a, b) => a.p - b.p);
    const peak = def && /^#[0-9a-f]{6}$/i.test(def.peak) ? def.peak.toLowerCase() : null;
    if (stops.length < 2) return { dir: def && def.dir === 'h' ? 'h' : 'v', stops: CUSTOM_DEFAULT.stops.map((x) => ({ ...x })), peak };
    return { dir: def.dir === 'h' ? 'h' : 'v', stops, peak };
  }

  const hexRgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    const n = m ? parseInt(m[1], 16) : 0x2f7bff;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

  const palCache = new Map();
  let customPal = null; // the last custom one made ({ key, pal }); it changes as it is edited
  // The profile at index idx (accent: the app's accent colour; custom: the user's gradient),
  // or null for 'original'
  function makePal(idx, accent, custom) {
    const p = PALETTES[idx];
    if (!p || !p.dir) return null;
    const def = p.custom ? cleanCustom(custom) : null;
    const key = p.custom ? JSON.stringify(def) : `${idx}|${p.id === 'accent' ? accent : ''}`;
    if (p.custom ? customPal && customPal.key === key : palCache.has(key)) return p.custom ? customPal.pal : palCache.get(key);
    const dir = p.custom ? def.dir : p.dir;
    const a = hexRgb(accent);
    const stops = p.custom
      ? def.stops.map((x) => hexRgb(x.c))
      : p.id === 'accent' ? [mixRgb(a, [0, 0, 0], 0.55), a, mixRgb(a, [255, 255, 255], 0.75)] : p.stops.map(hexRgb);
    // where each colour sits (0..1): evenly spread, or as the user placed them
    const pos = p.custom ? def.stops.map((x) => x.p) : stops.map((_, k) => k / (stops.length - 1));
    const rgb = (t) => {
      const x = clamp(t, 0, 1);
      if (x <= pos[0]) return stops[0];
      for (let k = 0; k < pos.length - 1; k++) {
        if (x <= pos[k + 1]) return mixRgb(stops[k], stops[k + 1], pos[k + 1] > pos[k] ? (x - pos[k]) / (pos[k + 1] - pos[k]) : 1);
      }
      return stops[stops.length - 1];
    };
    const css = (t, al = 1) => {
      const [r, g, b] = rgb(t);
      return `rgba(${r},${g},${b},${al})`;
    };
    let lut = null;
    const pal = {
      id: p.id,
      dir,
      peak: def ? def.peak : null, // the peak markers' colour (custom), or null: the type's own
      rgb,
      css,
      // Colour of a point at fT along the frequencies and lT along the level
      pick: (fT, lT, al = 1) => css(dir === 'h' ? fT : lT, al),
      // Canvas gradient along the frequency line f or the level line l ([x0, y0, x1, y1], quiet
      // end first). Along the level the opacity goes from aLow to aHigh; along the frequencies
      // it is their mean. Without a level line a 'v' profile paints its loud colour.
      grad(g, f, l, aLow = 1, aHigh = aLow) {
        const line = dir === 'h' ? f : l;
        if (!line) return css(0.8, aHigh);
        const gr = g.createLinearGradient(line[0], line[1], line[2], line[3]);
        // finer steps for the user's gradient, whose points may sit close together
        const steps = p.custom ? 32 : 8;
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          gr.addColorStop(t, css(t, dir === 'h' ? (aLow + aHigh) / 2 : aLow + (aHigh - aLow) * t));
        }
        return gr;
      },
      // 256 colours by intensity, dark at the quiet end (spectrogram)
      lut() {
        if (lut) return lut;
        lut = new Uint8ClampedArray(256 * 3);
        for (let i = 0; i < 256; i++) {
          const t = i / 255;
          const dim = t < 0.35 ? (t / 0.35) * (t / 0.35) * (3 - 2 * (t / 0.35)) : 1;
          const c = rgb(t);
          for (let j = 0; j < 3; j++) lut[i * 3 + j] = c[j] * dim;
        }
        return lut;
      },
      // CSS gradient for the swatch in the switch
      swatch: `linear-gradient(90deg, ${stops.map((c, k) => `rgb(${c.join(',')}) ${(pos[k] * 100).toFixed(1)}%`).join(', ')})`
    };
    if (p.custom) customPal = { key, pal };
    else palCache.set(key, pal);
    return pal;
  }

  function fit(c) {
    const dpr = (c.ownerDocument.defaultView || window).devicePixelRatio || 1;
    const w = Math.max(1, Math.round(c.clientWidth * dpr));
    const h = Math.max(1, Math.round(c.clientHeight * dpr));
    let resized = false;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      resized = true;
    }
    return { w, h, dpr, g: c.getContext('2d'), resized };
  }

  function rgba(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    const n = m ? parseInt(m[1], 16) : 0x2f7bff;
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  // Max dB per logarithmic band between fMin and fMax
  function bands(env, n, fMin = 20, fMax = 20000, src = env.freq, binHz = env.binHz) {
    const out = new Float32Array(n).fill(-120);
    if (!env.ready || !src) return out;
    const ratio = fMax / fMin;
    const last = src.length - 1;
    for (let i = 0; i < n; i++) {
      const f0 = fMin * Math.pow(ratio, i / n);
      const f1 = fMin * Math.pow(ratio, (i + 1) / n);
      let b0 = Math.min(last, Math.floor(f0 / binHz));
      const b1 = Math.min(last, Math.max(b0, Math.floor(f1 / binHz)));
      let v = -120;
      for (; b0 <= b1; b0++) if (src[b0] > v) v = src[b0];
      out[i] = v;
    }
    return out;
  }

  const fmtHz = (f) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 0 : 1)}k` : String(Math.round(f)));

  // =========================================================== Spectrum views

  // 2 · LED: segmented rainbow bars with peak caps, glow and reflection
  function led(c, env) {
    const { w, h, dpr, g } = fit(c);
    g.clearRect(0, 0, w, h);
    // compact (the mini player's): twice as many bars, each half as wide
    const n = env.compact ? clamp(Math.floor(w / (12 * dpr)), 24, 64) : clamp(Math.floor(w / (24 * dpr)), 12, 32);
    const fMin = 25;
    const fMax = 20000;
    const m = env.mem(`led${n}`, () => ({ lvl: new Float32Array(n), pk: new Float32Array(n), pkT: new Float32Array(n) }));
    const b = bands(env, n, fMin, fMax);
    // compact (the mini player's): no axis below the bars
    const padX = env.compact ? 2 * dpr : 12 * dpr;
    const top = env.compact ? 3 * dpr : 6 * dpr;
    const base = env.compact ? h - 2 * dpr : Math.round(h * 0.68);
    const segH = Math.max(2 * dpr, Math.round((base - top) / 34));
    const gap = Math.max(1, Math.round(segH * 0.5));
    const step = segH + gap;
    const segs = Math.max(4, Math.floor((base - top) / step));
    const colW = (w - 2 * padX) / n;
    const barW = Math.max(2, colW * 0.74);
    const hue = (i) => (235 - (i / Math.max(1, n - 1)) * 305 + 360) % 360;
    const P = env.pal;

    for (let i = 0; i < n; i++) {
      const v = normBar(b[i]);
      m.lvl[i] = Math.max(v, m.lvl[i] - 0.02 * env.fall);
      if (m.lvl[i] >= m.pk[i]) {
        m.pk[i] = m.lvl[i];
        m.pkT[i] = env.now;
      } else if (env.now - m.pkT[i] > 700) {
        m.pk[i] = Math.max(m.lvl[i], m.pk[i] - 0.012 * env.fall);
      }
    }

    // soft coloured glow behind the loud bars
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const lv = m.lvl[i];
      if (lv < 0.08) continue;
      const cx = padX + colW * (i + 0.5);
      const cy = base - lv * (base - top) * 0.7;
      const r = colW * (1.6 + lv * 2.2);
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      const fT = i / Math.max(1, n - 1);
      grad.addColorStop(0, P ? P.pick(fT, lv, 0.16 * lv) : `hsla(${hue(i)},100%,55%,${0.16 * lv})`);
      grad.addColorStop(1, P ? P.pick(fT, lv, 0) : `hsla(${hue(i)},100%,55%,0)`);
      g.fillStyle = grad;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    g.globalCompositeOperation = 'source-over';

    const refTop = base + 22 * dpr;
    const refSegs = Math.max(0, Math.floor((h - refTop) / step));
    for (let i = 0; i < n; i++) {
      const x = Math.round(padX + colW * i + (colW - barW) / 2);
      const lit = Math.round(m.lvl[i] * segs);
      const pk = Math.round(m.pk[i] * segs);
      const hh = hue(i);
      const fT = i / Math.max(1, n - 1);
      for (let s = 0; s < segs; s++) {
        const y = base - (s + 1) * step + gap;
        const lT = (s + 1) / segs;
        if (s < lit) {
          const k = s / segs;
          g.fillStyle = P ? P.pick(fT, lT) : `hsl(${hh},${95 - k * 25}%,${48 + k * 36}%)`;
        } else if (s === pk - 1 && pk > lit) {
          g.fillStyle = P ? P.peak || P.pick(fT, lT) : `hsl(${hh},100%,88%)`;
        } else {
          g.fillStyle = P ? P.pick(fT, lT, 0.13) : `hsla(${hh},70%,40%,0.13)`;
        }
        g.fillRect(x, y, barW, segH);
      }
      // reflection
      for (let s = 0; s < Math.min(refSegs, segs); s++) {
        const y = refTop + s * step;
        const a = 0.28 * (1 - s / Math.max(1, refSegs));
        const lT = (s + 1) / segs;
        if (P) g.fillStyle = P.pick(fT, lT, s < lit ? a : a * 0.18);
        else g.fillStyle = s < lit ? `hsla(${hh},90%,55%,${a})` : `hsla(${hh},70%,40%,${a * 0.18})`;
        g.fillRect(x, y, barW, segH);
      }
    }

    // axis with a rainbow line and frequency labels
    if (env.compact) return;
    const axis = g.createLinearGradient(padX, 0, w - padX, 0);
    for (let k = 0; k <= 6; k++) axis.addColorStop(k / 6, P ? P.pick(k / 6, 0.8) : `hsl(${(235 - k * 50.8 + 360) % 360},90%,60%)`);
    g.fillStyle = axis;
    g.fillRect(padX, base + 3 * dpr, w - 2 * padX, Math.max(1, 1.5 * dpr));
    g.font = `${10 * dpr}px ui-monospace, Menlo, monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const xOf = (f) => padX + (Math.log(f / fMin) / Math.log(fMax / fMin)) * (w - 2 * padX);
    let lastRight = -Infinity;
    for (const f of [30, 100, 250, 480, 800, 2000, 4500, 7600, 12000, 20000]) {
      const x = xOf(f);
      if (x < padX + 8 * dpr || x > w - padX - 4 * dpr) continue;
      const half = g.measureText(fmtHz(f)).width / 2;
      if (x - half < lastRight + 6 * dpr) continue; // skip labels that would overlap
      lastRight = x + half;
      const hh = (235 - ((x - padX) / (w - 2 * padX)) * 305 + 360) % 360;
      g.fillStyle = P ? P.pick((x - padX) / (w - 2 * padX), 0.8) : `hsl(${hh},80%,65%)`;
      g.fillRect(Math.round(x), base + 3 * dpr, Math.max(1, dpr), 5 * dpr);
      g.fillText(fmtHz(f), x, base + 9 * dpr);
    }
  }

  // 3 · 1/3-octave bars with falling peak caps
  function octaves(c, env) {
    const { w, h, dpr, g } = fit(c);
    g.clearRect(0, 0, w, h);
    // compact (the mini player's): twice as many bars (sixth-octave bands), each half as wide
    const n = env.compact ? 62 : 31;
    const m = env.mem(`oct${n}`, () => ({ lvl: new Float32Array(n), pk: new Float32Array(n), vel: new Float32Array(n) }));
    const b = bands(env, n, 20, 20000);
    const padL = 6 * dpr;
    const padB = env.compact ? 0 : 14 * dpr;
    const ph = h - padB - 4 * dpr;
    const colW = (w - 2 * padL) / n;
    const barW = Math.max(1, colW - (env.compact ? Math.max(1, 1.5 * dpr) : Math.max(2, 3 * dpr)));
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = 1;
    for (let k = 1; k < 4; k++) {
      const y = Math.round(4 * dpr + (ph * k) / 4) + 0.5;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    let grad;
    if (env.pal) grad = env.pal.grad(g, [padL, 0, w - padL, 0], [0, 4 * dpr + ph, 0, 4 * dpr], 0.55, 1);
    else {
      grad = g.createLinearGradient(0, 4 * dpr + ph, 0, 4 * dpr);
      grad.addColorStop(0, rgba(env.accent, 0.35));
      grad.addColorStop(0.7, rgba(env.accent, 0.9));
      grad.addColorStop(1, '#ffffff');
    }
    g.font = `${9 * dpr}px ui-monospace, Menlo, monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (let i = 0; i < n; i++) {
      const v = normBar(b[i]);
      const keep = Math.pow(0.9, env.fall);
      m.lvl[i] = Math.max(v, m.lvl[i] * keep + v * (1 - keep), m.lvl[i] - 0.025 * env.fall);
      if (m.lvl[i] >= m.pk[i]) {
        m.pk[i] = m.lvl[i];
        m.vel[i] = 0;
      } else {
        m.vel[i] += 0.0009 * env.fall;
        m.pk[i] = Math.max(m.lvl[i], m.pk[i] - m.vel[i] * env.fall);
      }
      const x = padL + i * colW + (colW - barW) / 2;
      const bh = m.lvl[i] * ph;
      g.fillStyle = grad;
      g.beginPath();
      g.roundRect(x, 4 * dpr + ph - bh, barW, Math.max(1, bh), [Math.min(barW / 2, 3 * dpr), Math.min(barW / 2, 3 * dpr), 0, 0]);
      g.fill();
      g.fillStyle = (env.pal && env.pal.peak) || '#fff';
      g.fillRect(x, 4 * dpr + ph - m.pk[i] * ph - 2 * dpr, barW, 2 * dpr);
      if (i % 3 === 1) {
        g.fillStyle = 'rgba(160,166,180,0.7)';
        g.fillText(fmtHz(20 * Math.pow(1000, (i + 0.5) / n)), x + barW / 2, h - padB + 3 * dpr);
      }
    }
  }

  // 4 · Spectrogram (waterfall, time flows to the left)
  const PALETTE = (() => {
    const stops = [[0, 0, 0, 0], [0.18, 10, 10, 60], [0.38, 80, 20, 140], [0.58, 200, 40, 90], [0.76, 250, 130, 30], [0.9, 255, 220, 60], [1, 255, 255, 230]];
    const pal = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let k = 0;
      while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
      const [t0, r0, g0, b0] = stops[k];
      const [t1, r1, g1, b1] = stops[k + 1];
      const f = (t - t0) / (t1 - t0 || 1);
      pal[i * 3] = r0 + (r1 - r0) * f;
      pal[i * 3 + 1] = g0 + (g1 - g0) * f;
      pal[i * 3 + 2] = b0 + (b1 - b0) * f;
    }
    return pal;
  })();

  function spectrogram(c, env) {
    const { w, h, dpr, g } = fit(c);
    if (h < 8) return; // a panel folded for a moment would squash the history
    // whole pixels: with a fractional dpr (Android 2.625, Windows 125 %) the buffer's width would
    // never equal pw and it would be made anew on every frame
    const padL = env.compact ? 0 : Math.round(30 * dpr);
    const pw = Math.max(1, w - padL);
    const m = env.mem('sg', () => ({ buf: null, t: 0 }));
    // Another size (the phone turned, full screen): the history moves over, the newest at the right,
    // stretched to the new height so that the frequencies still fit the scale. The buffer never gets
    // narrower, so what a narrow view cuts off is back when it widens again.
    if (!m.buf || m.buf.width < pw || m.buf.height !== h) {
      const old = m.buf;
      m.buf = document.createElement('canvas');
      m.buf.width = Math.max(pw, old ? old.width : 0);
      m.buf.height = h;
      const ng = m.buf.getContext('2d');
      ng.fillStyle = '#000';
      ng.fillRect(0, 0, m.buf.width, h);
      if (old) ng.drawImage(old, m.buf.width - old.width, 0, old.width, h);
    }
    const bw = m.buf.width;
    const bg = m.buf.getContext('2d');
    if (env.playing || env.now - m.t < 1200) {
      if (env.playing) m.t = env.now;
      const stepX = Math.max(1, Math.round(dpr));
      bg.drawImage(m.buf, -stepX, 0);
      const col = bg.createImageData(stepX, h);
      const LUT = env.pal ? env.pal.lut() : PALETTE;
      const fMin = 30;
      const fMax = 20000;
      for (let y = 0; y < h; y++) {
        const f = fMin * Math.pow(fMax / fMin, 1 - y / (h - 1));
        const bin = Math.min(env.freq ? env.freq.length - 1 : 0, Math.round(f / env.binHz));
        const v = env.ready && env.playing ? norm(env.freq[bin]) : 0;
        const p = Math.round(Math.pow(v, 1.4) * 255) * 3;
        for (let x = 0; x < stepX; x++) {
          const o = (y * stepX + x) * 4;
          col.data[o] = LUT[p];
          col.data[o + 1] = LUT[p + 1];
          col.data[o + 2] = LUT[p + 2];
          col.data[o + 3] = 255;
        }
      }
      bg.putImageData(col, bw - stepX, 0);
    }
    g.clearRect(0, 0, w, h);
    g.drawImage(m.buf, bw - pw, 0, pw, h, padL, 0, pw, h);
    if (env.compact) return;
    g.font = `${10 * dpr}px ui-monospace, Menlo, monospace`;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(160,166,180,0.75)';
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const y = (1 - Math.log(f / 30) / Math.log(20000 / 30)) * (h - 1);
      g.fillText(fmtHz(f), padL - 5 * dpr, y);
      g.fillRect(padL - 3 * dpr, Math.round(y), 3 * dpr, 1);
    }
  }

  // 5 · Radial: mirrored bars around a pulsing circle
  function radial(c, env) {
    const { w, h, dpr, g } = fit(c);
    g.clearRect(0, 0, w, h);
    const half = 48;
    const m = env.mem('rad', () => ({ lvl: new Float32Array(half), rot: 0, bass: 0 }));
    const b = bands(env, half, 30, 16000);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 6 * dpr;
    const sx = clamp(w / h, 1, 2.4); // stretch horizontally on wide panels
    let bass = 0;
    for (let i = 0; i < half; i++) {
      m.lvl[i] = Math.max(normBar(b[i]), m.lvl[i] - 0.03 * env.fall);
      if (i < 6) bass += m.lvl[i] / 6;
    }
    m.bass = Math.max(bass, m.bass - 0.02 * env.fall);
    if (env.playing) m.rot += 0.002;
    const r0 = R * (0.3 + m.bass * 0.08);
    const len = R - r0;
    g.save();
    g.translate(cx, cy);
    g.scale(sx, 1);
    g.translate(-cx, -cy);
    // center
    const cg = g.createRadialGradient(cx, cy, 0, cx, cy, r0);
    const P = env.pal;
    cg.addColorStop(0, P ? P.css(0.25, 0.35 + m.bass * 0.4) : rgba(env.accent, 0.35 + m.bass * 0.4));
    cg.addColorStop(1, P ? P.css(0.25, 0.02) : rgba(env.accent, 0.02));
    g.fillStyle = cg;
    g.beginPath();
    g.arc(cx, cy, r0 * 0.96, 0, Math.PI * 2);
    g.fill();
    g.lineCap = 'round';
    const total = half * 2;
    const width = Math.max(1.5 * dpr, ((Math.PI * 2 * r0) / total) * 0.55) / Math.sqrt(sx);
    for (let k = 0; k < total; k++) {
      const i = k < half ? k : total - 1 - k; // mirror
      const a = m.rot + (k / total) * Math.PI * 2 - Math.PI / 2;
      const l = 2 * dpr + m.lvl[i] * len;
      const hue = (200 + (i / half) * 160) % 360;
      g.strokeStyle = P ? P.pick(i / (half - 1), m.lvl[i]) : `hsl(${hue},90%,${55 + m.lvl[i] * 20}%)`;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * (r0 + l), cy + Math.sin(a) * (r0 + l));
      g.stroke();
    }
    g.restore();
    g.lineCap = 'butt';
  }

  // 6 · Stereo mirror: left channel up, right channel down
  function stereoMirror(c, env) {
    const { w, h, dpr, g } = fit(c);
    g.clearRect(0, 0, w, h);
    const n = 72;
    const m = env.mem('mir', () => ({ l: new Float32Array(n), r: new Float32Array(n) }));
    const ch = env.ready ? env.chan() : null;
    const bl = ch ? bands(env, n, 30, 18000, ch.L, ch.binHz) : new Float32Array(n).fill(-120);
    const br = ch ? bands(env, n, 30, 18000, ch.R, ch.binHz) : new Float32Array(n).fill(-120);
    for (let i = 0; i < n; i++) {
      const vl = norm(bl[i]);
      const vr = norm(br[i]);
      const rise = Math.pow(0.4, env.fall);
      m.l[i] = vl > m.l[i] ? m.l[i] * rise + vl * (1 - rise) : Math.max(vl, m.l[i] - 0.025 * env.fall);
      m.r[i] = vr > m.r[i] ? m.r[i] * rise + vr * (1 - rise) : Math.max(vr, m.r[i] - 0.025 * env.fall);
    }
    const mid = h / 2;
    const amp = mid - 6 * dpr;
    const xOf = (i) => (i / (n - 1)) * w;
    const curve = (arr, dir, color) => {
      g.beginPath();
      g.moveTo(0, mid);
      for (let i = 0; i < n; i++) {
        const x = xOf(i);
        const y = mid - dir * arr[i] * amp;
        if (i === 0) g.lineTo(x, y);
        else {
          const px = xOf(i - 1);
          const py = mid - dir * arr[i - 1] * amp;
          g.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        }
      }
      g.lineTo(w, mid);
      g.closePath();
      const P = env.pal;
      if (P) g.fillStyle = P.grad(g, [0, 0, w, 0], [0, mid, 0, mid - dir * amp], 0.05, 0.75);
      else {
        const grad = g.createLinearGradient(0, mid, 0, mid - dir * amp);
        grad.addColorStop(0, rgba(color, 0.05));
        grad.addColorStop(1, rgba(color, 0.75));
        g.fillStyle = grad;
      }
      g.fill();
      g.strokeStyle = P ? P.grad(g, [0, 0, w, 0], [0, mid, 0, mid - dir * amp], 1) : color;
      g.lineWidth = 1.5 * dpr;
      g.stroke();
    };
    curve(m.l, 1, env.accent);
    curve(m.r, -1, '#ffb547');
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.fillRect(0, Math.round(mid), w, 1);
    g.font = `600 ${10 * dpr}px ui-monospace, Menlo, monospace`;
    g.textBaseline = 'top';
    g.fillStyle = env.pal ? env.pal.css(0.85) : env.accent;
    g.fillText('L', 6 * dpr, 4 * dpr);
    g.textBaseline = 'bottom';
    g.fillStyle = env.pal ? env.pal.css(0.85) : '#ffb547';
    g.fillText('R', 6 * dpr, h - 3 * dpr);
  }

  // 7 · Ridges: spectrum history in pseudo 3D
  function ridges(c, env) {
    const { w, h, dpr, g } = fit(c);
    g.clearRect(0, 0, w, h);
    const n = 64;
    const rows = 28;
    const m = env.mem('ridge', () => ({ hist: [], tick: 0 }));
    if (env.playing || !m.hist.length) {
      if (++m.tick % 2 === 0 || !m.hist.length) {
        const b = bands(env, n, 30, 16000);
        const row = new Float32Array(n);
        for (let i = 0; i < n; i++) row[i] = norm(b[i]);
        m.hist.unshift(row);
        if (m.hist.length > rows) m.hist.pop();
      }
    }
    const front = h - 6 * dpr;
    const backY = h * 0.18;
    const amp = h * 0.42;
    for (let k = m.hist.length - 1; k >= 0; k--) {
      const t = k / (rows - 1); // 0 = front, 1 = back
      const y0 = front - (front - backY) * Math.pow(t, 0.85);
      const scale = 1 - t * 0.45;
      const x0 = (w - w * scale) / 2;
      const row = m.hist[k];
      g.beginPath();
      g.moveTo(x0, y0);
      for (let i = 0; i < n; i++) {
        const x = x0 + (i / (n - 1)) * w * scale;
        const taper = Math.sin((i / (n - 1)) * Math.PI) ** 0.6;
        g.lineTo(x, y0 - row[i] * amp * scale * (0.35 + 0.65 * taper));
      }
      g.lineTo(x0 + w * scale, y0);
      g.closePath();
      g.fillStyle = '#0b0d12';
      g.fill();
      const a = 0.25 + (1 - t) * 0.75;
      if (!env.pal) g.strokeStyle = rgba(env.accent, a);
      else if (env.pal.dir === 'h') g.strokeStyle = env.pal.grad(g, [x0, 0, x0 + w * scale, 0], null, a);
      else g.strokeStyle = env.pal.css(1 - t * 0.85, a); // the front rows loud
      g.lineWidth = (1 + (1 - t)) * dpr * 0.8;
      g.stroke();
    }
  }

  // =========================================================== Oscilloscope views

  function fade(g, w, h, a) {
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = `rgba(10,19,36,${a})`;
    g.fillRect(0, 0, w, h);
  }

  function solid(g, w, h, color = SCOPE_BG) {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
  }

  // 2 · Goniometer (mid/side vectorscope) with correlation meter
  function goniometer(c, env) {
    const { w, h, dpr, g, resized } = fit(c);
    if (resized) solid(g, w, h);
    fade(g, w, h, 0.28);
    const cy = (h - 12 * dpr) / 2;
    const cx = w / 2;
    const R = Math.min(w / 2, cy) - 6 * dpr;
    g.strokeStyle = '#1d3360';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - R, cy);
    g.lineTo(cx + R, cy);
    g.moveTo(cx, cy - R);
    g.lineTo(cx, cy + R);
    g.moveTo(cx - R * 0.707, cy - R * 0.707);
    g.lineTo(cx + R * 0.707, cy + R * 0.707);
    g.moveTo(cx + R * 0.707, cy - R * 0.707);
    g.lineTo(cx - R * 0.707, cy + R * 0.707);
    g.stroke();
    g.font = `${9 * dpr}px ui-monospace, Menlo, monospace`;
    g.fillStyle = 'rgba(120,150,210,0.8)';
    g.textAlign = 'center';
    g.fillText('M', cx, cy - R + 9 * dpr);
    g.fillText('L', cx - R * 0.707 + 8 * dpr, cy - R * 0.707 + 10 * dpr);
    g.fillText('R', cx + R * 0.707 - 8 * dpr, cy - R * 0.707 + 10 * dpr);
    if (!env.ready) return;
    const L = env.tdL;
    const Rr = env.tdR;
    const gain = autoGain(env, 'gonio', L, Rr);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = rgba(env.accent, 0.55);
    let sLR = 0;
    let sLL = 0;
    let sRR = 0;
    const sz = Math.max(1, 1.3 * dpr);
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      const r = Rr[i];
      sLR += l * r;
      sLL += l * l;
      sRR += r * r;
      const x = cx + (r - l) * 0.707 * R * gain;
      const y = cy - (l + r) * 0.707 * R * gain;
      g.fillRect(x, y, sz, sz);
    }
    g.globalCompositeOperation = 'source-over';
    // correlation bar
    const corr = sLL > 1e-9 && sRR > 1e-9 ? sLR / Math.sqrt(sLL * sRR) : 0;
    const by = h - 7 * dpr;
    const bw = Math.min(w * 0.6, 260 * dpr);
    const bx = cx - bw / 2;
    g.fillStyle = '#16264a';
    g.fillRect(bx, by, bw, 3 * dpr);
    g.fillStyle = corr < 0 ? '#ff5c6c' : '#2fd58f';
    const px = bx + ((corr + 1) / 2) * bw;
    g.fillRect(Math.min(px, cx), by, Math.abs(px - cx), 3 * dpr);
    g.fillStyle = '#fff';
    g.fillRect(px - dpr, by - 2 * dpr, 2 * dpr, 7 * dpr);
    g.fillStyle = 'rgba(120,150,210,0.8)';
    g.textAlign = 'left';
    g.fillText('-1', bx - 16 * dpr, by + 4 * dpr);
    g.textAlign = 'right';
    g.fillText('+1', bx + bw + 16 * dpr, by + 4 * dpr);
  }

  // 3 · Lissajous: X = left, Y = right, neon trail with a slowly shifting hue
  function lissajous(c, env) {
    const { w, h, dpr, g, resized } = fit(c);
    if (resized) solid(g, w, h, '#05060a');
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(5,6,10,0.18)';
    g.fillRect(0, 0, w, h);
    if (!env.ready) return;
    const m = env.mem('liss', () => ({ hue: 190 }));
    if (env.playing) m.hue = (m.hue + 0.25) % 360;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 4 * dpr;
    const L = env.tdL;
    const Rr = env.tdR;
    const gain = autoGain(env, 'liss', L, Rr);
    const sx = clamp(w / h, 1, 2.4);
    g.globalCompositeOperation = 'lighter';
    for (const [width, alpha] of [[5 * dpr, 0.08], [1.4 * dpr, 0.7]]) {
      g.beginPath();
      for (let i = 0; i < L.length; i += 2) {
        const x = cx + L[i] * R * gain * sx;
        const y = cy - Rr[i] * R * gain;
        g[i ? 'lineTo' : 'moveTo'](x, y);
      }
      g.strokeStyle = `hsla(${m.hue},100%,62%,${alpha})`;
      g.lineWidth = width;
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  }

  function trigger(buf) {
    const n = buf.length >> 1;
    for (let i = 1; i < n; i++) if (buf[i - 1] < 0 && buf[i] >= 0) return i;
    return 0;
  }

  // 4 · Phosphor: green CRT trace with afterglow and scanlines
  function phosphor(c, env) {
    const { w, h, dpr, g, resized } = fit(c);
    if (resized) solid(g, w, h, '#020a04');
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(2,10,4,0.32)';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(40,120,60,0.18)';
    g.lineWidth = 1;
    for (let i = 1; i < 10; i++) {
      const x = Math.round((i * w) / 10) + 0.5;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }
    for (let i = 1; i < 6; i++) {
      const y = Math.round((i * h) / 6) + 0.5;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    if (env.ready) {
      const L = env.tdL;
      const R = env.tdR;
      const start = trigger(L);
      const n = L.length >> 1;
      const gain = autoGain(env, 'phos', L, R);
      g.globalCompositeOperation = 'lighter';
      for (const [width, color] of [[7 * dpr, 'rgba(60,255,120,0.07)'], [3 * dpr, 'rgba(80,255,140,0.18)'], [1.2 * dpr, 'rgba(190,255,200,0.95)']]) {
        g.beginPath();
        for (let x = 0; x < w; x++) {
          const i = start + Math.floor((x / w) * n);
          const v = (L[i] + R[i]) / 2;
          g[x ? 'lineTo' : 'moveTo'](x, h / 2 - v * gain * h * 0.45);
        }
        g.strokeStyle = color;
        g.lineWidth = width;
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
    g.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 0; y < h; y += 3 * dpr) g.fillRect(0, y, w, Math.max(1, dpr));
    const vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.35)');
    g.fillStyle = vg;
    g.fillRect(0, 0, w, h);
  }

  // 5 · Split: left and right channel in separate lanes, filled
  function split(c, env) {
    const { w, h, dpr, g } = fit(c);
    solid(g, w, h);
    const lane = h / 2;
    const gain = env.ready ? autoGain(env, 'split', env.tdL, env.tdR) : 1;
    const draw = (buf, y0, color, label) => {
      const mid = y0 + lane / 2;
      g.strokeStyle = '#1d3360';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, Math.round(mid) + 0.5);
      g.lineTo(w, Math.round(mid) + 0.5);
      g.stroke();
      g.font = `600 ${10 * dpr}px ui-monospace, Menlo, monospace`;
      g.fillStyle = color;
      g.textBaseline = 'top';
      g.fillText(label, 6 * dpr, y0 + 4 * dpr);
      if (!buf) return;
      const start = trigger(buf);
      const n = buf.length >> 1;
      const amp = lane * 0.44 * gain;
      g.beginPath();
      g.moveTo(0, mid);
      for (let x = 0; x < w; x++) {
        const i = start + Math.floor((x / w) * n);
        g.lineTo(x, mid - buf[i] * amp);
      }
      g.lineTo(w, mid);
      g.closePath();
      g.fillStyle = rgba(color, 0.22);
      g.fill();
      g.beginPath();
      for (let x = 0; x < w; x++) {
        const i = start + Math.floor((x / w) * n);
        g[x ? 'lineTo' : 'moveTo'](x, mid - buf[i] * amp);
      }
      g.strokeStyle = color;
      g.lineWidth = 1.4 * dpr;
      g.stroke();
    };
    draw(env.ready ? env.tdL : null, 0, env.accent, 'L');
    draw(env.ready ? env.tdR : null, lane, '#ffb547', 'R');
    g.fillStyle = '#16264a';
    g.fillRect(0, Math.round(lane), w, 1);
  }

  // 6 · Polar: the waveform wrapped around a circle
  function polar(c, env) {
    const { w, h, dpr, g, resized } = fit(c);
    if (resized) solid(g, w, h);
    fade(g, w, h, 0.35);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 4 * dpr;
    const r0 = R * 0.55;
    g.strokeStyle = '#1d3360';
    g.lineWidth = 1;
    g.beginPath();
    g.ellipse(cx, cy, r0 * clamp(w / h, 1, 2.4), r0, 0, 0, Math.PI * 2);
    g.stroke();
    if (!env.ready) return;
    const m = env.mem('polar', () => ({ rot: 0 }));
    if (env.playing) m.rot += 0.004;
    const gain = autoGain(env, 'polar', env.tdL, env.tdR);
    const sx = clamp(w / h, 1, 2.4);
    const ring = (buf, color, phase) => {
      const n = buf.length;
      g.beginPath();
      for (let k = 0; k <= 360; k++) {
        const i = Math.floor((k / 360) * (n - 1));
        const a = m.rot + phase + (k / 360) * Math.PI * 2;
        const r = r0 + buf[i] * gain * R * 0.4;
        g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r * sx, cy + Math.sin(a) * r);
      }
      g.strokeStyle = color;
      g.lineWidth = 1.5 * dpr;
      g.stroke();
    };
    g.globalCompositeOperation = 'lighter';
    ring(env.tdR, 'rgba(255,181,71,0.75)', Math.PI);
    ring(env.tdL, rgba(env.accent, 0.95), 0);
    g.globalCompositeOperation = 'source-over';
  }

  // 7 · Envelope: min/max per column like a DAW clip, RMS core inside
  function envelope(c, env) {
    const { w, h, dpr, g } = fit(c);
    solid(g, w, h);
    const mid = h / 2;
    g.fillStyle = '#16264a';
    g.fillRect(0, Math.round(mid), w, 1);
    if (!env.ready) return;
    const L = env.tdL;
    const R = env.tdR;
    const n = L.length;
    const cols = Math.max(8, Math.floor(w / (2 * dpr)));
    const per = n / cols;
    const colW = w / cols;
    const amp = h * 0.46 * autoGain(env, 'env', L, R);
    const grad = g.createLinearGradient(0, mid - amp, 0, mid + amp);
    grad.addColorStop(0, rgba(env.accent, 0.95));
    grad.addColorStop(0.5, rgba(env.accent, 0.35));
    grad.addColorStop(1, rgba(env.accent, 0.95));
    for (let k = 0; k < cols; k++) {
      let mn = 1;
      let mx = -1;
      let sum = 0;
      const a = Math.floor(k * per);
      const b = Math.max(a + 1, Math.floor((k + 1) * per));
      for (let i = a; i < b; i++) {
        const v = (L[i] + R[i]) / 2;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / (b - a));
      const x = k * colW;
      g.fillStyle = grad;
      g.fillRect(x, mid - mx * amp, Math.max(1, colW - dpr * 0.5), Math.max(1, (mx - mn) * amp));
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(x, mid - rms * amp, Math.max(1, colW - dpr * 0.5), Math.max(1, rms * 2 * amp));
    }
  }

  window.Visualizers = {
    palettes: PALETTES,
    makePal,
    cleanCustom,
    spectrum: [
      // peaks: the type draws peak markers (their colour can be set in the custom profile)
      { id: 'led', draw: led, peaks: true },
      { id: 'octaves', draw: octaves, peaks: true },
      { id: 'spectrogram', draw: spectrogram },
      { id: 'radial', draw: radial },
      { id: 'stereo', draw: stereoMirror },
      { id: 'ridges', draw: ridges }
    ],
    scope: [
      { id: 'goniometer', draw: goniometer },
      { id: 'lissajous', draw: lissajous },
      { id: 'phosphor', draw: phosphor },
      { id: 'split', draw: split },
      { id: 'polar', draw: polar },
      { id: 'envelope', draw: envelope }
    ]
  };
})();
