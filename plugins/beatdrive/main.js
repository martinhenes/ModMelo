/* ==========================================================================
   ModMelo plugin: Beat Drive
   A drive in a retro sports car, kept in time by the music (WebGL 2). The tempo of
   the song is found from its sound; the road runs so that a pair of lamps goes by
   on each beat. Curves, hills, traffic to overtake, six places and a 16-bit look.
   With viz-kit/kit.js before it. Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;
  const { clamp, TAU } = K;

  // ------------------------------------------------------------------ settings
  const PALETTES = {
    sunset: { sky: '#2a1a5e', mid: '#c2417c', glow: '#ff9a56', sun: '#ffe08a', land: '#3c5a3a', neon: '#ff5fa8', neon2: '#ffd36a', car: '#e0162b' },
    synth: { sky: '#0a0524', mid: '#3a1070', glow: '#d62f96', sun: '#ffd24a', land: '#0c0724', neon: '#ff2fc0', neon2: '#22e0ff', car: '#e8ecf6' },
    city: { sky: '#03050f', mid: '#0c1636', glow: '#34406e', sun: '#dfe8ff', land: '#0c1018', neon: '#28d8ff', neon2: '#ff4a9e', car: '#f2b40c' },
    canyon: { sky: '#2b62b0', mid: '#e8a56a', glow: '#ffcf8a', sun: '#fff0c0', land: '#b0522a', neon: '#ff7a2c', neon2: '#ffe2a0', car: '#1c8fd8' },
    snow: { sky: '#040a20', mid: '#0f2a56', glow: '#4d7ea8', sun: '#eef5ff', land: '#a9c4e0', neon: '#7af0d0', neon2: '#ffc77a', car: '#d81e3c' },
    day: { sky: '#1d62e0', mid: '#58b0ff', glow: '#cfeeff', sun: '#fff6d0', land: '#3fa63a', neon: '#ffffff', neon2: '#ffe14a', car: '#e0162b' }
  };
  const DEFAULTS = {
    variant: 'coast', palette: 'sunset', reactivity: 1, punch: 1, bloom: 1,
    c_sky: '#2a1a5e', c_mid: '#c2417c', c_glow: '#ff9a56', c_sun: '#ffe08a', c_land: '#3c5a3a', c_neon: '#ff5fa8', c_neon2: '#ffd36a', c_car: '#e0162b',
    place: 'coast', speed: 1, curves: 1, hills: 1, traffic: 3, camera: 'auto', hud: true, wet: 0.5, pixels: false, lines: 224, loRes: false
  };
  const VARIANTS = {
    coast: {},
    synth: { palette: 'synth', place: 'grid', traffic: 2, wet: 0.35, bloom: 1.2 },
    city: { palette: 'city', place: 'city', traffic: 5, wet: 1, hills: 0.5, bloom: 1.15 },
    canyon: { palette: 'canyon', place: 'canyon', traffic: 2, wet: 0.08, hills: 1.3, bloom: 0.7 },
    snow: { palette: 'snow', place: 'forest', traffic: 2, wet: 0.45, curves: 1.2 },
    arcade: { palette: 'day', place: 'fields', traffic: 4, wet: 0.03, bloom: 0.4, hills: 1.3, pixels: true }
  };
  const opt = (value, en, cs) => ({ value, label: { en, cs } });
  const pick = (key, en, cs, options) => ({ key, type: 'select', label: { en, cs }, options, apply: () => ({ variant: 'custom' }) });
  const FIELDS = [
    K.heading('Drive', 'Jízda'),
    pick('place', 'Place', 'Krajina', [opt('coast', 'Coast', 'Pobřeží'), opt('grid', 'Neon grid', 'Neonová mřížka'), opt('city', 'City', 'Město'), opt('canyon', 'Canyon', 'Kaňon'), opt('forest', 'Snowy forest', 'Zasněžený les'), opt('fields', 'Fields', 'Louky')]),
    K.range('speed', 'Lamps per beat', 'Lampy na úder', 0.5, 2, 0.5, (v) => `${v}×`),
    K.range('curves', 'Curves', 'Zatáčky', 0, 1.6, 0.05),
    K.range('hills', 'Hills on the road', 'Kopce na silnici', 0, 1.6, 0.05),
    K.range('traffic', 'Other cars', 'Ostatní auta', 0, 6, 1, K.num),
    K.range('wet', 'Wet road', 'Mokrá silnice', 0, 1, 0.05),
    pick('camera', 'Camera', 'Kamera', [opt('auto', 'Changes by itself', 'Střídá se sama'), opt('chase', 'Behind the car', 'Za autem'), opt('low', 'Low', 'Nízko'), opt('high', 'High', 'Vysoko')]),
    K.heading('Picture', 'Obraz'),
    K.toggle('pixels', '16-bit pixels', '16bitové pixely'),
    K.range('lines', 'Lines of the picture', 'Řádky obrazu', 120, 360, 8, K.num, { show: (s) => s.pixels }),
    K.toggle('hud', 'Tempo and speed', 'Tempo a rychlost')
  ];

  // ------------------------------------------------------------------ tempo
  // The strength of the note starts (in three bands) about 94 times a second, taken from the
  // samples themselves and not from the frames of the picture, so a dropped frame does not hurt.
  // Its autocorrelation over the last 11 s gives the tempo; the low end folded by that tempo
  // gives where the beats are.
  /*tempo*/
  function tempo(audio) {
    const ctx = audio.context, sr = ctx.sampleRate, hop = Math.round(sr / 94), rate = sr / hop;
    const an = ctx.createAnalyser();
    an.fftSize = 8192;
    audio.source.connect(an);
    const buf = new Float32Array(an.fftSize), LEN = 1024, LAG = 400;
    const all = new Float32Array(LEN), low = new Float32Array(LEN), x = new Float32Array(LEN), y = new Float32Array(LEN), ac = new Float32Array(LAG + 2);
    const pole = (f) => 1 - Math.exp((-TAU * f) / sr);
    const k150 = pole(150), k300 = pole(300), k2500 = pole(2500), k5000 = pole(5000);
    let l1 = 0, l2 = 0, m1 = 0, m2 = 0, h1 = 0, eL = 0, eM = 0, eH = 0, eA = 0, inHop = 0, n = 0, count = 0;
    let lastT = ctx.currentTime, since = 0, peak = 1e-3, quiet = 1, cand = 0, votes = 0, err = 0;
    const prev = [[0, 0], [0, 0], [0, 0]], tops = [1e-3, 1e-3, 1e-3];
    const me = { bpm: 0, phase: 0, conf: 0, silent: true, energy: 0, beats: 0 };
    const rise = (i, v) => {
      tops[i] = Math.max(tops[i] * 0.9995, v, 1e-4);
      const e = Math.log(1 + (30 * v) / tops[i]), p = prev[i], r = Math.max(0, e - Math.max(p[0], p[1]));
      p[1] = p[0]; p[0] = e;
      return r;
    };
    function sample(v) {
      l1 += (v - l1) * k150; l2 += (l1 - l2) * k150;
      m1 += (v - m1) * k300; m2 += (v - m2) * k2500;
      h1 += (v - h1) * k5000;
      const m = m2 - m1, h = v - h1;
      eL += l2 * l2; eM += m * m; eH += h * h; eA += v * v;
      if (++inHop < hop) return;
      const q = (e) => Math.sqrt(e / hop), a = q(eA), L = rise(0, q(eL)), M = rise(1, q(eM)), H = rise(2, q(eH));
      const live = a > 0.0008 ? 1 : 0;
      all[n] = live * (L + 0.7 * M + 0.5 * H);
      low[n] = live * (L + 0.35 * M);
      n = (n + 1) % LEN; count++;
      peak = Math.max(peak * 0.99985, a);
      quiet = live ? 0 : quiet + 1 / rate;
      if (quiet > 1.5) count = 0; // a new song after a pause: listen from the start
      me.energy += (a / peak - me.energy) * 0.008;
      eL = eM = eH = eA = 0; inHop = 0;
    }
    const acAt = (l) => { const i = Math.floor(l); return i >= LAG ? 0 : ac[i] + (ac[i + 1] - ac[i]) * (l - i); };
    // how well a tempo fits: its beat, two, three and four beats
    const fit = (bpm) => { const P = (rate * 60) / bpm; return (0.8 * acAt(P) + 1.1 * acAt(2 * P) + 0.25 * acAt(3 * P) + 1.2 * acAt(4 * P)) / 3.35; };
    const likely = (bpm) => Math.exp(-0.5 * Math.pow(Math.log2(bpm / 122) / 0.75, 2));
    function estimate() {
      const N = Math.min(count, LEN);
      if (N < rate * 3) return;
      let mean = 0;
      for (let i = 0; i < N; i++) { x[i] = all[(n - N + i + LEN * 2) % LEN]; mean += x[i]; }
      mean /= N;
      // softened a little, as notes are never exactly on the hop
      let a = x[0] - mean;
      for (let i = 0; i < N; i++) { const b = x[i] - mean, c = i + 1 < N ? x[i + 1] - mean : 0; x[i] = 0.25 * a + 0.5 * b + 0.25 * c; a = b; }
      let zero = 1e-9;
      for (let i = 0; i < N; i++) zero += x[i] * x[i];
      const top = Math.min(LAG, Math.floor(N * 0.75));
      ac.fill(0);
      let ml = 0, zl = 1e-9;
      for (let i = 0; i < N; i++) { y[i] = low[(n - N + i + LEN * 2) % LEN]; ml += y[i] / N; }
      for (let i = 0, a = 0; i < N; i++) { const b = y[i] - ml, c = i + 1 < N ? y[i + 1] - ml : 0; y[i] = 0.25 * a + 0.5 * b + 0.25 * c; a = b; zl += y[i] * y[i]; }
      // the whole sound and its low end (drums and bass, which carry the beat) count the same
      for (let l = 20; l <= top; l++) {
        let s = 0, t = 0;
        for (let i = l; i < N; i++) { s += x[i] * x[i - l]; t += y[i] * y[i - l]; }
        ac[l] = (0.5 * s / zero + 0.5 * t / zl) * (N / (N - l));
      }
      let best = 0, at = 0;
      for (let b = 62; b <= 195; b += 0.5) { const s = fit(b) * likely(b); if (s > best) { best = s; at = b; } }
      if (!at) { me.conf *= 0.8; return; }
      // finer, by as many beats as fit
      const beats = Math.max(1, Math.floor(top / ((rate * 60) / at)));
      let fine = -1, bpm = at;
      for (let b = at * 0.985; b <= at * 1.015; b += 0.05) {
        let s = 0;
        for (let k = 1; k <= beats; k++) s += acAt((k * rate * 60) / b) * k;
        if (s > fine) { fine = s; bpm = b; }
      }
      const near = (p, q) => p && Math.abs(p / q - 1) < 0.03;
      if (near(me.bpm, bpm)) { me.bpm += (bpm - me.bpm) * 0.35; votes = 0; }
      else {
        votes = near(cand, bpm) ? votes + 1 : 1;
        cand = bpm;
        if (!me.bpm || (votes >= 4 && best > fit(me.bpm) * likely(me.bpm) * 1.08)) { me.bpm = bpm; votes = 0; }
      }
      me.conf += (clamp(fit(me.bpm) * 2.2, 0, 1) - me.conf) * 0.4;
      // where the beats are: the last 7 s laid over each other, the newest count most
      const P = (rate * 60) / me.bpm, B = 48, fold = new Float32Array(B), back = Math.min(N, Math.round(rate * 7));
      for (let i = 0; i < back; i++) {
        const age = i + 0.5 + inHop / hop, f = (((age / P) % 1) * B), j = Math.floor(f), k = f - j, v = low[(n - 1 - i + LEN * 2) % LEN] * Math.exp(-i / (rate * 4));
        fold[j % B] += v * (1 - k); fold[(j + 1) % B] += v * k;
      }
      let hi = -1, ph = 0;
      for (let j = 0; j < B; j++) {
        const s = fold[j] + 0.7 * (fold[(j + 1) % B] + fold[(j + B - 1) % B]) + 0.3 * (fold[(j + 2) % B] + fold[(j + B - 2) % B]);
        // of two about as strong places the one the lamps keep already
        const m = s * (1 + 0.3 * me.conf * Math.cos(TAU * (j / B - me.phase)));
        if (m > hi) { hi = m; ph = j / B; }
      }
      err = ((ph - me.phase + 1.5) % 1) - 0.5;
    }
    me.step = (dt) => {
      const now = ctx.currentTime, fresh = clamp(Math.round((now - lastT) * sr), 0, buf.length);
      lastT = now;
      an.getFloatTimeDomainData(buf);
      for (let i = buf.length - fresh; i < buf.length; i++) sample(buf[i]);
      if (!fresh) quiet += dt; // the sound itself stands
      me.silent = quiet > 0.35;
      since += dt;
      if (since > 0.4) { since = 0; if (!me.silent) estimate(); }
      const fix = err * (1 - Math.exp(-dt * 4));
      err -= fix;
      me.phase += (dt * (me.bpm || 100)) / 60 + fix;
      while (me.phase >= 1) { me.phase--; me.beats++; }
      if (me.phase < 0) { me.phase++; me.beats--; }
    };
    return me;
  }
  /*tempo end*/

  // ------------------------------------------------------------------ the world
  // A car is 0.44 wide. s runs along the road, d is how far ahead of the car.
  const GAP = 4.5; // from one lamp to the next
  const ROAD = 1.35, LANE = 0.9, FAR = 76;
  const BENDS = [[9, 0.021], [4.2, 0.047], [16, 0.0083], [0.5, 0.11]];
  const RISES = [[0.9, 0.06], [1.6, 0.031], [0.12, 0.17], [2.2, 0.012]];
  const PLACES = {
    //         hills left, right; flat to; sun azimuth, height, size; stripes, moon, stars, clouds, far mountains, skyline, kerb neon, land kind
    coast: { hill: [-1, 5], flat: 2.6, sun: [-0.2, 0.12, 0.15], look: [1, 0, 0.35, 1], back: [0.6, 0.6], kind: 0, neon: 0 },
    grid: { hill: [6, 6], flat: 3.2, sun: [0, 0.17, 0.21], look: [1, 0, 1, 0.15], back: [0.5, 1], kind: 1, neon: 1 },
    city: { hill: [0, 0], flat: 3, sun: [0.35, 0.36, 0.045], look: [0, 1, 0.7, 0.4], back: [0, 1.5], kind: 2, neon: 1 },
    canyon: { hill: [11, 9], flat: 3.4, sun: [0.18, 0.2, 0.06], look: [0, 0, 0, 0.6], back: [1.1, 0], kind: 3, neon: 0 },
    forest: { hill: [4.5, 5.5], flat: 2.6, sun: [-0.32, 0.33, 0.06], look: [0, 1, 1, 0.3], back: [1.5, 0], kind: 4, neon: 0 },
    fields: { hill: [2.6, 3.4], flat: 2.8, sun: [0.3, 0.4, 0.06], look: [0, 0, 0, 1.3], back: [0.8, 0], kind: 5, neon: 0 }
  };

  const WORLD = `
  uniform vec4 u_px[4], u_py[4];
  uniform float u_s, u_flat, u_level;
  uniform vec2 u_hill;
  uint mix2(uvec2 v) { v = v * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u; return v.x ^ (v.x >> 16u); }
  float rnd(vec2 p) { return float(mix2(uvec2(ivec2(floor(p)) + 40000)) & 65535u) / 65535.0; }
  float soft(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(rnd(i), rnd(i + vec2(1, 0)), f.x), mix(rnd(i + vec2(0, 1)), rnd(i + vec2(1, 1)), f.x), f.y);
  }
  float cloud(vec2 p) { return soft(p) * 0.5 + soft(p * 2.1 + 9.0) * 0.28 + soft(p * 4.3 + 3.0) * 0.15 + soft(p * 8.7) * 0.07; }
  vec2 path(float d) {
    vec2 r = vec2(0.0);
    for (int i = 0; i < 4; i++) {
      r.x += u_px[i].x * (sin(u_px[i].z + u_px[i].y * d) - u_px[i].w);
      r.y += u_py[i].x * (sin(u_py[i].z + u_py[i].y * d) - u_py[i].w);
    }
    return r;
  }
  float land(float x, float s) {
    float a = abs(x), amp = x < 0.0 ? u_hill.x : u_hill.y;
    if (amp < 0.0) return -0.4 * smoothstep(u_flat + 0.4, u_flat + 2.6, a);
    float r = smoothstep(u_flat, u_flat + 13.0, a);
    float n = soft(vec2(x * 0.21, s * 0.13)) * 0.62 + soft(vec2(x * 0.47 + 7.0, s * 0.31)) * 0.3 + soft(vec2(x, s * 0.7)) * 0.08;
    return amp * r * (0.12 + 1.15 * n * n + 0.18 * u_level * n);
  }`;

  const LIGHT = `
  uniform vec3 u_sky, u_mid, u_glow, u_sun, u_land, u_neon, u_neon2;
  uniform vec3 u_sunat; // azimuth, height, size
  uniform vec4 u_look;  // stripes, moon, stars, clouds
  uniform float u_beat, u_pulse, u_time, u_day;
  float az(vec3 d) { return atan(d.x, -d.z); }
  vec3 heaven(vec3 d) {
    float e = max(d.y, 0.0), a = az(d) - u_sunat.x;
    vec3 c = mix(u_glow, u_mid, smoothstep(0.0, 0.24, e));
    c = mix(c, u_sky, smoothstep(0.14, 0.62, e));
    float g = length(vec2(a, (d.y - u_sunat.y) * 1.3));
    return c + u_sun * u_glow * (0.55 * exp(-g * 5.0) + 0.16 * exp(-g * 1.7)) * (1.0 - 0.7 * u_look.y);
  }
  float sq(float x) { return x * x; }
  vec3 sunDir() { return normalize(vec3(sin(u_sunat.x), u_sunat.y * 1.4 + 0.12, -cos(u_sunat.x))); }`;

  const SKY = `in vec2 v_uv; out vec4 o; ${K.RAY} ${K.HIST} ${WORLD} ${LIGHT}
  uniform vec2 u_back; // far mountains, skyline
  uniform float u_snap, u_kind;
  void main() {
    vec3 d = ray(v_uv);
    float a = az(d), e = d.y / max(length(d.xz), 0.001);
    vec3 c = heaven(d);
    // stars: each in its own cell, the high notes make them twinkle
    if (u_look.z > 0.0 && e > 0.0) {
      vec2 g = vec2(a * 46.0, e * 52.0), id = floor(g), f = fract(g) - 0.5;
      float r = rnd(id), sz = r > 0.985 ? 0.11 : 0.055;
      vec2 off = (vec2(rnd(id + 71.0), rnd(id + 137.0)) - 0.5) * 0.7;
      float tw = 0.55 + 0.45 * sin(u_time * (1.0 + 3.0 * rnd(id + 13.0)) + r * 90.0);
      c += vec3(0.85, 0.92, 1.0) * step(0.86, r) * smoothstep(sz, 0.0, length(f - off)) * tw * (0.9 + 2.5 * u_snap) * u_look.z * smoothstep(0.06, 0.4, e);
    }
    // the sun, striped as it was in the eighties, or a moon
    vec2 q = vec2(a - u_sunat.x, e - u_sunat.y) / u_sunat.z;
    float R = length(q) / (1.0 + 0.05 * u_pulse), aa = fwidth(R) + 0.002;
    float disc = smoothstep(1.0 + aa, 1.0 - aa, R);
    if (u_look.y > 0.5) {
      float spots = soft(q * 2.6 + 4.0) * 0.6 + soft(q * 5.0) * 0.4;
      c = mix(c, u_sun * (0.75 + 0.55 * smoothstep(0.65, 0.35, spots)) * 1.3, disc);
      c += u_sun * 0.16 * exp(-max(R - 1.0, 0.0) * 1.1) * (1.0 - disc);
    } else {
      float cut = 1.0;
      if (u_look.x > 0.5 && q.y < 0.25) {
        float y = (0.25 - q.y) * 5.6, w = 0.12 + 0.42 * clamp((0.25 - q.y) / 1.25, 0.0, 1.0);
        float t = fract(y - u_time * 0.12), fw = fwidth(y);
        cut = smoothstep(w - fw, w + fw, t);
      }
      vec3 sc = mix(u_neon * 1.1, u_sun * 1.5, smoothstep(-0.9, 0.7, q.y)) * (1.05 + 0.4 * u_pulse);
      if (u_look.x < 0.5) sc = u_sun * 3.0;
      c = mix(c, sc, disc * cut);
    }
    // clouds in long flat layers, lit from below
    if (u_look.w > 0.0 && e > 0.015) {
      vec2 p = vec2(a * 3.2, 0.0) + vec2(u_time * 0.006, 0.0);
      float n = u_day > 0.5
        ? smoothstep(0.52, 0.66, cloud(vec2(a * 5.0 + u_time * 0.01, e * 13.0)) + 0.09 * sin(e * 34.0)) * smoothstep(0.05, 0.12, e)
        : smoothstep(0.5, 0.78, cloud(vec2(p.x, e * 26.0))) * smoothstep(0.02, 0.1, e);
      n *= smoothstep(0.75, 0.3, e);
      float under = smoothstep(0.45, 0.05, e);
      vec3 cc = u_day > 0.5 ? mix(vec3(0.62, 0.76, 0.95), vec3(1.25), smoothstep(0.35, 0.65, cloud(vec2(a * 5.0 + u_time * 0.01, e * 13.0 + 0.8)))) : mix(u_mid * 0.75, mix(u_glow, u_sun, 0.35) * 1.15, under);
      c = mix(c, cc, n * min(u_look.w, 1.0) * 0.75);
    }
    // two ranges of far mountains
    if (u_back.x > 0.0) for (int i = 0; i < 2; i++) {
      float f = float(i), x = a * (5.0 + 4.0 * f) + f * 17.0 + 30.0;
      float m = (soft(vec2(x, 3.0)) * 0.6 + soft(vec2(x * 2.3, 8.0)) * 0.27 + soft(vec2(x * 6.1, 5.0)) * 0.13) * (0.15 - 0.065 * f) * u_back.x;
      vec3 mc = mix(mix(u_sky, u_mid, 0.5) * 0.55 + u_land * 0.08, u_glow, (0.5 - 0.22 * f) * exp(-max(e, 0.0) * 14.0) + 0.12);
      if (u_kind > 3.5 && u_kind < 4.5) mc = mix(mc, u_land * 0.4, smoothstep(m * 0.45, m * 0.75, e + 0.02 * (soft(vec2(x * 9.0, 1.0)) - 0.5)));
      float w = fwidth(e) + 0.0006;
      c = mix(c, mc, smoothstep(m + w, m - w, e));
    }
    // a city on the horizon: each block of houses is a band of the spectrum
    if (u_back.y > 0.0) {
      float x = a * 34.0, id = floor(x), fx = fract(x);
      float band = abs(fract(id / 44.0) * 2.0 - 1.0);
      float lvl = hist(0.03 + 0.85 * band, 0.0).r;
      float near = exp(-sq(abs(a - u_sunat.x * 0.4) * (u_back.y > 1.2 ? 0.7 : 1.7)));
      float hh = (0.016 + 0.05 * rnd(vec2(id, 4.0)) * (0.5 + near)) * u_back.y + 0.05 * lvl * near;
      float in1 = step(e, hh) * step(0.05, fx) * step(fx, 0.95);
      vec2 wn = vec2(fx * 5.0, e * 230.0), wi = floor(wn), wf = fract(wn);
      float win = step(0.25, wf.x) * step(wf.x, 0.75) * step(0.3, wf.y) * step(wf.y, 0.8);
      float on = step(0.62, rnd(vec2(id * 7.0 + wi.x, wi.y)));
      vec3 b = mix(u_sky * 0.35, u_glow * 0.35, exp(-max(e, 0.0) * 30.0));
      vec3 wc = mix(u_neon2, u_neon, rnd(vec2(id, 9.0)));
      b += wc * win * on * (0.25 + 1.3 * lvl);
      b += wc * smoothstep(0.004, 0.0, hh - e) * lvl * 1.3;
      c = mix(c, b, in1 * step(0.0, e + 0.03));
    }
    o = vec4(c, 1.0);
  }`;

  // the ground: rows that lie still on the road, with the road, the sea and the hills on them
  const GROUND_V = `layout(location = 0) in vec2 a_p; uniform mat4 u_vp; ${WORLD}
  out vec3 v_w; out vec2 v_g;
  void main() {
    float d = a_p.y - fract(u_s / 0.5) * 0.5;
    vec2 c = path(d);
    v_g = vec2(a_p.x, d);
    v_w = vec3(c.x + a_p.x, c.y + land(a_p.x, u_s + d), -d);
    gl_Position = u_vp * vec4(v_w, 1.0);
  }`;
  const GROUND_F = `in vec3 v_w; in vec2 v_g; out vec4 o; ${K.HIST} ${WORLD} ${LIGHT}
  uniform vec3 u_eye; uniform float u_sm, u_wet, u_kind, u_neonk, u_lampk; uniform vec4 u_cars[7];
  float line(float x, float w) { float a = fwidth(x); return smoothstep(w + a, w - a * 0.5, abs(x)) * min(1.0, w * 2.0 / max(a, 1e-4) + 0.25); }
  float saw(float x, float w) { float a = min(fwidth(x), 0.5), f = abs(fract(x) - 0.5); return mix(smoothstep(w * 0.5 + a, w * 0.5 - a, f), w, smoothstep(0.2, 0.5, a)); }
  void main() {
    float x = v_g.x, d = v_g.y, ax = abs(x), s = u_sm + d;
    vec3 V = v_w - u_eye; float dist = length(V); V /= dist;
    vec3 n = normalize(cross(dFdx(v_w), dFdy(v_w))); if (n.y < 0.0) n = -n;
    vec3 L = sunDir(), c;
    vec3 amb = mix(u_mid, u_sky, 0.35) * 0.55 + u_glow * 0.2;
    // the lamps, one pair on each beat
    float ld = (fract(s / ${GAP} + 0.5) - 0.5) * ${GAP.toFixed(1)};
    float pool = exp(-ld * ld * 0.55) * exp(-sq(max(0.0, abs(ax - 0.95)) * 0.9));
    vec3 lampc = mix(u_neon2, vec3(1.0, 0.82, 0.55), 0.35) * u_lampk;
    float road = ${ROAD.toFixed(2)};
    if (ax < road + 0.16) {
      float gr = soft(vec2(x * 26.0, (u_s + d) * 9.0)) * 0.5 + soft(vec2(x * 5.0, (u_s + d) * 0.9)) * 0.5;
      vec3 as = mix(vec3(0.05, 0.05, 0.06), vec3(0.17, 0.17, 0.18), u_day) * (0.7 + 0.6 * gr);
      c = as * (amb * 1.5 + u_glow * 0.35);
      // what the wet road mirrors
      vec3 rn = normalize(vec3((soft(vec2(x * 9.0, s * 3.0)) - 0.5) * 0.09, 1.0, (soft(vec2(x * 7.0 + 5.0, s * 2.0)) - 0.5) * 0.12));
      vec3 r = reflect(V, rn); r.y = abs(r.y);
      float fr = 0.05 + 0.95 * pow(1.0 - max(dot(-V, vec3(0, 1, 0)), 0.0), 4.0);
      float puddle = smoothstep(0.35, 0.7, soft(vec2(x * 1.7, s * 0.35)));
      float w = u_wet * (0.45 + 0.55 * puddle);
      c += heaven(r) * fr * w * 0.75;
      float sa = (az(r) - u_sunat.x) / (u_sunat.z * 0.7 + 0.03);
      c += u_sun * mix(u_glow, vec3(1.0), 0.3) * exp(-sa * sa) * fr * w * (0.6 + 0.5 * u_pulse) * (u_look.y > 0.5 ? 0.6 : 1.3);
      c += lampc * pool * (0.1 + 0.18 * w) * (0.6 + 1.0 * u_pulse);
      vec2 lr = vec2((ax - road - 0.02) * 3.2, 0.0);
      c += lampc * w * exp(-lr.x * lr.x) * fr * exp(-abs(ld) * 0.5) * 0.9;
      if (u_neonk > 0.5) c += mix(u_neon, u_neon2, step(0.0, x)) * w * exp(-sq((road - ax) * 2.6)) * (0.12 + 0.35 * u_pulse);
      // paint: dashes on the half beats, edges, kerbs
      float dash = smoothstep(0.02, 0.05, 0.24 - abs(fract(s / ${(GAP / 2).toFixed(3)}) - 0.5));
      float far = exp(-dist * 0.012);
      float mark = line(ax - ${(LANE / 2).toFixed(2)}, 0.022) * dash + line(ax - road + 0.07, 0.02);
      vec3 white = mix(vec3(0.75), vec3(0.95), u_day) * (amb * 1.6 + u_glow * 0.5 + lampc * pool * 0.7);
      c = mix(c, white, clamp(mark * far, 0.0, 1.0));
      if (ax > road) {
        if (u_neonk > 0.5) c = mix(u_neon, u_neon2, step(0.0, x)) * (0.9 + 1.6 * hist(0.08, d * 0.012).g + 0.5 * u_pulse);
        else c = mix(vec3(0.62, 0.03, 0.04), vec3(0.8), smoothstep(-0.04, 0.04, sin(s * ${(TAU / (GAP / 4)).toFixed(4)}))) * (amb * 1.7 + u_glow * 0.55 + lampc * pool * 0.5);
      }
    } else if (u_kind < 0.5 && x < -u_flat - 1.25) { // the sea
      vec2 p = vec2(v_w.x - u_time * 0.12, s);
      float k = exp(-dist * 0.03);
      vec3 wn = normalize(vec3((soft(p * vec2(2.2, 1.1) + u_time * 0.35) - 0.5) * 0.35 * k + (soft(p * vec2(6.0, 3.0) - u_time * 0.5) - 0.5) * 0.2 * k, 1.0, (soft(p * vec2(1.7, 2.6) - u_time * 0.4) - 0.5) * 0.45 * k + (soft(p * 5.0) - 0.5) * 0.2 * k));
      vec3 r = reflect(V, wn); r.y = abs(r.y);
      float fr = 0.06 + 0.94 * pow(1.0 - max(dot(-V, wn), 0.0), 3.0);
      c = mix(u_sky * 0.35, heaven(r) * 0.8, fr);
      float sa = (az(r) - u_sunat.x) / 0.16;
      c += u_sun * u_glow * exp(-sa * sa) * smoothstep(0.55, 0.0, r.y) * (0.7 + 0.8 * u_pulse);
      float foam = smoothstep(0.55, 0.0, abs(-x - u_flat - 1.5 + 0.35 * sin(s * 0.7 + u_time) + 0.25 * soft(vec2(s * 2.0, u_time))));
      c += (amb + u_glow * 0.4) * foam * foam * 0.8;
    } else {
      float dif = max(dot(n, L), 0.0), back = 0.5 + 0.5 * n.y;
      float fine = soft(vec2(x * 3.0, (u_s + d) * 3.0)), band = step(0.5, fract(s / ${(GAP * 2).toFixed(1)}));
      vec3 g = u_land * (0.72 + 0.5 * fine);
      if (u_kind < 0.5) g = mix(x < 0.0 ? vec3(0.62, 0.44, 0.26) : mix(vec3(0.42, 0.33, 0.18), u_land, smoothstep(road + 0.3, road + 1.4, ax)), g, x < 0.0 ? 0.0 : 0.6) * (0.92 + 0.12 * band);
      else if (u_kind < 1.5) g = u_land;
      else if (u_kind < 2.5) g = vec3(0.05, 0.055, 0.07) * (0.8 + 0.4 * step(0.06, abs(fract(s / 1.125) - 0.5)));
      else if (u_kind < 3.5) { // layers of rock
        float h = v_w.y - path(d).y;
        float st = soft(vec2(h * 3.2 + 0.3 * fine, 2.0));
        g = mix(vec3(0.78, 0.47, 0.24), u_land, smoothstep(0.15, 0.9, h)) * (0.7 + 0.5 * mix(fine, st, smoothstep(0.2, 1.0, h)));
      } else if (u_kind < 4.5) g = mix(u_land, u_land * vec3(0.62, 0.74, 0.92), smoothstep(0.75, 0.4, n.y)) * (0.9 + 0.2 * fine);
      else g = u_land * (0.82 + 0.3 * band) * (0.85 + 0.3 * fine);
      c = g * (amb * back * 1.25 + (u_look.y > 0.5 ? vec3(0.25, 0.3, 0.42) : u_sun * 0.95) * dif);
      c += g * lampc * pool * 1.4;
      if (u_kind > 0.5 && u_kind < 1.5) {
        // the neon net: a beat runs away from the car as light, the hills carry the spectrum
        float net = max(saw(x / 1.5 + 0.5, 0.045), saw(s / ${(GAP / 3).toFixed(3)} + 0.5, 0.045));
        vec4 hh = hist(clamp((ax - 3.0) / 26.0, 0.0, 0.95), d * 0.014);
        c += mix(u_neon, u_neon2, smoothstep(3.0, 20.0, ax)) * net * (0.22 + 1.5 * hh.r * hh.r + 0.9 * hh.g) * exp(-dist * 0.012);
        c += u_neon * 0.05 * hh.r;
      }
      if (u_kind > 1.5 && u_kind < 2.5) c += mix(u_neon, u_neon2, rnd(vec2(floor(s / 9.0), sign(x)))) * 0.05 * exp(-(ax - road) * 0.35) * (0.5 + u_level);
    }
    // the cars: a shadow below, light in front, red behind
    for (int i = 0; i < 7; i++) {
      vec4 k = u_cars[i]; if (k.w < 0.5) break;
      vec2 q = vec2(x - k.x, d - k.y);
      c *= 1.0 - 0.82 * smoothstep(1.25, 0.75, length(q / vec2(0.29, 0.58)));
      if (ax < road + 0.6) {
        float b = q.y + 0.5;
        c += vec3(1.0, 0.03, 0.02) * k.z * exp(-sq(max(0.0, abs(q.x) - 0.1) * 7.0)) * (1.0 - smoothstep(-0.05, 0.05, b)) * exp(min(b, 0.0) * 3.4) * (0.08 + 0.26 * u_wet);
      }
      float f = q.y - 0.4;
      if (f > 0.0 && f < 16.0 && u_day < 0.5) {
        float wd = 0.12 + f * 0.13;
        float beam = exp(-sq((abs(q.x) - 0.13 - f * 0.012) / wd)) * smoothstep(0.0, 1.0, f) * exp(-f * 0.24);
        c += vec3(1.0, 0.92, 0.74) * beam * (i == 0 ? 0.2 : 0.09) * (ax < road ? 1.0 : 0.7);
      }
    }
    vec3 fd = normalize(vec3(V.x, 0.015, V.z));
    c = mix(heaven(fd), c, exp(-sq(dist * 0.021)));
    o = vec4(c, 1.0);
  }`;

  // things and cars share their light: what a face is made of is a number
  const M = { pole: 0, leaf: 1, neon: 2, neon2: 3, wall: 4, bulb: 5, paint: 6, glass: 7, black: 8, tail: 9, metal: 10, white: 11, snow: 12, bark: 13, rock: 14, flame: 15 };
  const THING_V = `layout(location = 0) in vec3 a_p; layout(location = 1) in vec3 a_n; layout(location = 2) in float a_m;
  layout(location = 3) in vec4 a_a; layout(location = 4) in vec4 a_b; uniform mat4 u_vp; uniform float u_sway; ${WORLD}
  out vec3 v_w, v_n, v_l; flat out float v_m; flat out vec4 v_b;
  void main() {
    // a_a: how far, across, turn, height; a_b: seed, width, depth, brightness
    vec3 p = a_p * vec3(a_b.y, a_a.w, a_b.z);
    p.x += u_sway * a_p.y * a_p.y * sin(u_s * 0.05 + a_b.x * 40.0) * 0.05;
    float c = cos(a_a.z), s = sin(a_a.z);
    p.xz = mat2(c, s, -s, c) * p.xz;
    v_n = a_n / vec3(a_b.y, a_a.w, a_b.z); v_n.xz = mat2(c, s, -s, c) * v_n.xz; v_n = normalize(v_n);
    vec2 r = path(a_a.x);
    v_w = vec3(r.x + a_a.y + p.x, r.y + land(a_a.y, u_s + a_a.x) + p.y, -a_a.x + p.z);
    v_l = a_p * vec3(a_b.y, a_a.w, a_b.z); v_m = a_m; v_b = vec4(a_b.x, a_a.w, a_a.x, a_b.w);
    gl_Position = u_vp * vec4(v_w, 1.0);
  }`;
  const CAR_V = `layout(location = 0) in vec3 a_p; layout(location = 1) in vec3 a_n; layout(location = 2) in float a_m;
  uniform mat4 u_vp, u_car; uniform vec4 u_carb;
  out vec3 v_w, v_n, v_l; flat out float v_m; flat out vec4 v_b;
  void main() { vec4 w = u_car * vec4(a_p, 1.0); v_w = w.xyz; v_n = normalize(mat3(u_car) * a_n); v_l = a_p; v_m = a_m; v_b = u_carb; gl_Position = u_vp * w; }`;
  const THING_F = `in vec3 v_w, v_n, v_l; flat in float v_m; flat in vec4 v_b; out vec4 o; ${K.HIST} ${WORLD} ${LIGHT}
  uniform vec3 u_eye, u_paint; uniform float u_brake, u_sm, u_lampk, u_kind, u_fire;
  void main() {
    vec3 V = v_w - u_eye; float dist = length(V); V /= dist;
    vec3 n = normalize(v_n); if (dot(n, V) > 0.0) n = -n;
    vec3 L = sunDir(), amb = mix(u_mid, u_sky, 0.35) * 0.55 + u_glow * 0.2, sunc = u_look.y > 0.5 ? vec3(0.25, 0.3, 0.42) : u_sun;
    float dif = max(dot(n, L), 0.0), up = 0.5 + 0.5 * n.y;
    // a lamp's light runs over what it goes by
    float ld = (fract((u_sm - v_w.z) / ${GAP} + 0.5) - 0.5) * ${GAP.toFixed(1)};
    vec3 lampc = mix(u_neon2, vec3(1.0, 0.82, 0.55), 0.35) * u_lampk;
    vec3 lit = amb * (0.5 + up) + sunc * dif * 0.9, c;
    int m = int(v_m + 0.5);
    float rim = pow(1.0 - max(dot(-V, n), 0.0), 3.0) * max(dot(V, L), 0.0);
    if (m == 0) c = vec3(0.06, 0.065, 0.08) * lit + u_glow * rim * 0.15;
    else if (m == 1) {
      vec3 g = u_kind < 0.5 ? vec3(0.07, 0.17, 0.06) : u_kind < 1.5 ? vec3(0.03, 0.02, 0.07) : u_kind < 4.5 ? vec3(0.05, 0.15, 0.08) : vec3(0.06, 0.28, 0.06);
      c = g * lit * (0.8 + 0.5 * v_b.x) + u_glow * g * 0.8 * max(dot(V, L), 0.0) + g * lampc * exp(-ld * ld * 0.8) * 0.5;
      if (u_kind > 0.5 && u_kind < 1.5) c += u_neon2 * (0.1 + 0.8 * v_b.w + 0.5 * u_pulse) * 0.35 * up;
    }
    else if (m == 2 || m == 3) c = (m == 2 ? u_neon : u_neon2) * (1.0 + 2.6 * v_b.w + 1.4 * u_pulse);
    else if (m == 4) { // a house: windows, lit up to the level of its band
      vec2 q = vec2(abs(n.x) > 0.5 ? v_l.z : v_l.x, v_l.y) * vec2(3.4, 3.0);
      vec2 id = floor(q), f = fract(q), aa = fwidth(q);
      float r = rnd(id + v_b.x * 900.0 + n.x * 31.0);
      float win = smoothstep(0.2 - aa.x, 0.2 + aa.x, f.x) * smoothstep(0.8 + aa.x, 0.8 - aa.x, f.x) * smoothstep(0.25 - aa.y, 0.25 + aa.y, f.y) * smoothstep(0.75 + aa.y, 0.75 - aa.y, f.y);
      win = mix(win, 0.3, smoothstep(0.35, 0.9, max(aa.x, aa.y))) * step(abs(n.y), 0.5);
      c = mix(vec3(0.05, 0.055, 0.08), vec3(0.09, 0.07, 0.08), v_b.x) * (lit * 1.3 + 0.05);
      float h = v_l.y / v_b.y, on = smoothstep(v_b.w + 0.02, v_b.w - 0.02, h);
      vec3 wc = mix(vec3(1.0, 0.72, 0.38), mix(u_neon, u_neon2, step(0.5, fract(v_b.x * 7.0))), step(0.45, v_b.x));
      c += wc * win * (step(0.72, r) * 0.35 + on * (0.25 + 0.75 * r) * 1.1);
      c += wc * smoothstep(0.012, 0.0, abs(h - 0.985)) * (0.3 + 1.6 * v_b.w);
    }
    else if (m == 5) c = mix(u_neon2, vec3(1.0, 0.85, 0.6), 0.5) * (u_day > 0.5 ? 0.9 : 3.0 + 6.0 * u_pulse);
    else if (m == 6) { // paint: clear coat over the colour, the sky and the lamps in it
      vec3 r = reflect(V, n);
      float fr = 0.06 + 0.94 * pow(1.0 - max(dot(-V, n), 0.0), 4.0);
      vec3 env = r.y > 0.0 ? heaven(r) : mix(u_glow * 0.3, vec3(0.012), smoothstep(0.0, -0.3, r.y));
      c = u_paint * (lit * 1.1 + 0.05) + env * (0.12 + 0.75 * fr);
      c += (u_paint * 0.5 + 0.3) * lampc * exp(-sq(ld * 2.4)) * max(n.y, 0.0) * (0.5 + 0.8 * u_pulse);
    }
    else if (m == 7) {
      vec3 r = reflect(V, n); float fr = 0.12 + 0.88 * pow(1.0 - max(dot(-V, n), 0.0), 3.0);
      c = vec3(0.008, 0.01, 0.015) + (r.y > 0.0 ? heaven(r) : u_glow * 0.1) * fr * 0.7 + lampc * exp(-sq(ld * 3.0)) * 0.35 * max(n.y, 0.0);
    }
    else if (m == 8) c = vec3(0.014) * (lit + 0.3);
    else if (m == 9) c = vec3(1.0, 0.035, 0.03) * (0.9 + v_b.w);
    else if (m == 10) c = vec3(0.35) * lit + heaven(reflect(V, n) * vec3(1, 0, 1) + vec3(0, 0.1, 0)) * 0.3;
    else if (m == 11) c = vec3(0.7) * (lit + 0.12);
    else if (m == 12) c = mix(vec3(0.05, 0.13, 0.1), u_land, smoothstep(0.1, 0.6, n.y)) * lit * 1.1 + u_land * lampc * exp(-ld * ld * 0.8) * 0.12;
    else if (m == 13) c = vec3(0.13, 0.08, 0.05) * lit + vec3(0.13, 0.08, 0.05) * lampc * exp(-ld * ld) * 0.6 + u_glow * rim * 0.12;
    else if (m == 14) c = u_land * lit * (0.75 + 0.4 * soft(vec2(v_l.y * 5.0, v_b.x * 9.0)));
    else c = mix(vec3(1.0, 0.35, 0.05), vec3(0.35, 0.6, 1.0), smoothstep(0.02, 0.12, v_l.z - 0.5)) * u_fire * 6.0;
    vec3 fd = normalize(vec3(V.x, 0.015, V.z));
    c = mix(heaven(fd), c, exp(-sq(dist * 0.021)));
    o = vec4(c, 1.0);
  }`;

  // 16-bit look: blocks, few colours with an ordered dither, a hint of the lines of the tube
  const PIXEL_F = `in vec2 v_uv; out vec4 o; uniform sampler2D u_t; uniform vec2 u_n; uniform float u_lod, u_block;
  void main() {
    vec2 q = v_uv * u_n, id = floor(q), f = fract(q);
    vec3 c = textureLod(u_t, (id + 0.5) / u_n, u_lod).rgb;
    ivec2 b = ivec2(id) & 3;
    int B[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    float t = (float(B[b.y * 4 + b.x]) + 0.5) / 16.0 - 0.5;
    c = (c - 0.5) * 1.08 + 0.5;
    c = floor(clamp(c, 0.0, 1.0) * 15.0 + 0.5 + t * 0.85) / 15.0;
    c *= 1.0 - 0.13 * smoothstep(0.3, 0.5, abs(f.y - 0.5)) * step(2.5, u_block);
    o = vec4(c, 1.0);
  }`;

  // ------------------------------------------------------------------ shapes
  function shape() {
    const v = [];
    const me = {
      v,
      tri(a, b, c, m) { const n = K.unit(K.cross(K.sub ? K.sub(b, a) : b.map((t, i) => t - a[i]), c.map((t, i) => t - a[i]))); for (const p of [a, b, c]) v.push(...p, ...n, m); },
      quad(a, b, c, d, m) { me.tri(a, b, c, m); me.tri(a, c, d, m); },
      box(x0, y0, z0, x1, y1, z1, m) {
        const p = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
        for (const [a, b, c, d] of [[1, 5, 7, 3], [4, 0, 2, 6], [2, 3, 7, 6], [0, 4, 5, 1], [4, 6, 7, 5], [1, 3, 2, 0]]) {
          const q = [p(a), p(b), p(c), p(d)];
          me.quad(...q, m);
        }
      },
      // rings of points joined to a tube
      loft(rings, m) { for (let i = 0; i + 1 < rings.length; i++) { const A = rings[i], B = rings[i + 1], N = A.length; for (let j = 0; j < N; j++) me.quad(A[j], A[(j + 1) % N], B[(j + 1) % N], B[j], typeof m === 'function' ? m(i, j) : m); } },
      ring(x, y, z, r, n) { return Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; }); },
      // normals away from the middle line of a closed shape
      outward(cx, cy, cz) {
        for (let i = 0; i < v.length; i += 21) {
          const mx = (v[i] + v[i + 7] + v[i + 14]) / 3 - cx, my = (v[i + 1] + v[i + 8] + v[i + 15]) / 3 - cy, mz = (v[i + 2] + v[i + 9] + v[i + 16]) / 3 - cz;
          if (mx * v[i + 3] + my * v[i + 4] + mz * v[i + 5] < 0) for (let k = 0; k < 3; k++) for (let j = 3; j < 6; j++) v[i + k * 7 + j] *= -1;
        }
        return me;
      }
    };
    return me;
  }
  const SHAPES = {
    palm() {
      const g = shape(), rings = [], at = (t) => [0.17 * t * t, t, 0];
      for (let i = 0; i <= 6; i++) { const t = i / 6, [x, y] = at(t); rings.push(g.ring(x, y, 0, 0.034 - 0.017 * t + (i === 0 ? 0.012 : 0), 6)); }
      g.loft(rings, M.bark);
      for (let f = 0; f < 11; f++) {
        const a = (f / 11) * TAU + 0.2, len = 0.4 + 0.07 * ((f * 7) % 3), lift = 0.16 + 0.08 * (f % 2);
        const P = (t) => [0.17 + Math.cos(a) * len * t, 1 + lift * Math.sin(t * 2.2) - 0.33 * t * t, Math.sin(a) * len * t];
        const sx = -Math.sin(a), sz = Math.cos(a);
        for (let i = 0; i < 8; i++) {
          const t = i / 8, p = P(t), q = P(t + 0.13), w = 0.105 * Math.sin(Math.PI * (0.16 + t * 0.8));
          for (const s of [-1, 1]) g.tri(p, q, [q[0] + sx * w * s + Math.cos(a) * 0.05, q[1] - w * 0.75, q[2] + sz * w * s + Math.sin(a) * 0.05], M.leaf);
        }
      }
      return g.v;
    },
    pine() {
      const g = shape();
      g.loft([g.ring(0, 0, 0, 0.035, 5), g.ring(0, 0.3, 0, 0.028, 5)], M.bark);
      for (let i = 0; i < 5; i++) { const y = 0.16 + i * 0.165, r = 0.26 - i * 0.045, base = g.ring(0, y, 0, r, 8), top = [0, y + 0.3 - i * 0.02, 0]; for (let j = 0; j < 8; j++) { const lo = (p, k) => [p[0], p[1] - (k % 2 ? 0.03 : 0), p[2]]; g.tri(lo(base[j], j), top, lo(base[(j + 1) % 8], j + 1), M.snow); } }
      return g.outward(0, 0.1, 0).v;
    },
    tree() {
      const g = shape();
      g.loft([g.ring(0, 0, 0, 0.05, 6), g.ring(0, 0.5, 0, 0.035, 6)], M.bark);
      const blob = (x, y, z, r) => { const R = [[0.15, -0.95], [0.8, -0.5], [1, 0.1], [0.72, 0.68], [0.1, 1]].map(([k, h]) => g.ring(x, y + h * r, z, r * k, 8)); g.loft(R, M.leaf); };
      blob(0, 0.72, 0, 0.27); blob(0.17, 0.6, 0.06, 0.18); blob(-0.17, 0.62, -0.05, 0.19);
      return g.outward(0, 0.65, 0).v;
    },
    cactus() {
      const g = shape(), col = (x, y0, y1, r) => g.loft([g.ring(x, y0, 0, r, 7), g.ring(x, y1 - r * 0.6, 0, r, 7), g.ring(x, y1, 0, r * 0.35, 7)], M.leaf);
      col(0, 0, 1, 0.09); col(0.27, 0.42, 0.82, 0.06); col(-0.25, 0.3, 0.62, 0.055);
      g.box(0, 0.4, -0.05, 0.3, 0.5, 0.05, M.leaf); g.box(-0.28, 0.28, -0.045, 0, 0.37, 0.045, M.leaf);
      return g.v;
    },
    rock() {
      const g = shape(), R = [[1, 0], [0.92, 0.3], [0.7, 0.38], [0.66, 0.92], [0.5, 1], [0.02, 1.01]];
      g.loft(R.map(([r, y], i) => g.ring(0, y, 0, r * 0.5, 9).map(([x, h, z], j) => { const k = 1 + 0.18 * Math.sin(j * 2.7 + (i > 1 ? 1 : 0)); return [x * k, h, z * k]; })), M.rock);
      return g.outward(0, 0.3, 0).v;
    },
    lamp() { // stands at the left; its arm goes over the road
      const g = shape();
      g.loft([g.ring(0, 0, 0, 0.022, 6), g.ring(0, 0.86, 0, 0.012, 6), g.ring(0.05, 0.95, 0, 0.011, 6), g.ring(0.16, 1, 0, 0.01, 6), g.ring(0.42, 1.01, 0, 0.009, 6)], M.pole);
      g.box(0.3, 0.992, -0.022, 0.46, 1.014, 0.022, M.pole);
      g.box(0.31, 0.982, -0.018, 0.45, 0.992, 0.018, M.bulb);
      return g.v;
    },
    gate() {
      const g = shape(), x = ROAD + 0.42;
      for (const s of [-1, 1]) { g.box(s * x - 0.06, 0, -0.06, s * x + 0.06, 1, 0.06, M.pole); g.box(s * (x - 0.075) - 0.012, 0.05, 0.05, s * (x - 0.075) + 0.012, 0.93, 0.075, s < 0 ? M.neon : M.neon2); }
      g.box(-x, 0.95, -0.06, x, 1.12, 0.06, M.pole);
      g.box(-x + 0.075, 0.93, 0.05, x - 0.075, 0.948, 0.075, M.neon);
      g.box(-x, 1.12, 0.05, x, 1.135, 0.075, M.neon2);
      for (let i = 0; i < 9; i++) { const c = (i - 4) * 0.3; g.quad([c - 0.09, 0.985, 0.065], [c + 0.02, 0.985, 0.065], [c + 0.09, 1.035, 0.065], [c - 0.02, 1.035, 0.065], M.neon2); g.quad([c - 0.02, 1.035, 0.065], [c + 0.09, 1.035, 0.065], [c + 0.02, 1.085, 0.065], [c - 0.09, 1.085, 0.065], M.neon2); }
      return g.v;
    },
    house() { const g = shape(); g.box(-0.5, 0, -0.5, 0.5, 1, 0.5, M.wall); return g.v; },
    sign() { const g = shape(); g.box(-0.02, 0, -0.02, 0.02, 0.62, 0.02, M.pole); g.box(-0.3, 0.6, -0.03, 0.3, 1, 0.03, M.black); for (const [a, b, c, d] of [[-0.3, 0.6, 0.3, 0.62], [-0.3, 0.98, 0.3, 1], [-0.3, 0.6, -0.285, 1], [0.285, 0.6, 0.3, 1]]) g.box(a, b, 0.03, c, d, 0.045, M.neon); for (let i = 0; i < 6; i++) g.box(-0.235 + i * 0.08, 0.66, 0.03, -0.18 + i * 0.08, 0.72 + 0.2 * Math.abs(Math.sin(i * 1.7 + 0.6)), 0.042, i % 2 ? M.neon : M.neon2); return g.v; }
  };
  // A wedge of the eighties, 0.44 wide and 0.98 long; +z is its back
  function carShape() {
    const g = shape();
    const st = [ // z, half width, sill, waist, top, half width of the top
      [-0.49, 0.165, 0.055, 0.075, 0.088, 0.15], [-0.43, 0.2, 0.045, 0.085, 0.108, 0.175], [-0.2, 0.208, 0.042, 0.108, 0.142, 0.178], [0.05, 0.212, 0.042, 0.122, 0.16, 0.18],
      [0.2, 0.222, 0.042, 0.128, 0.172, 0.188], [0.4, 0.224, 0.045, 0.13, 0.178, 0.192], [0.48, 0.21, 0.06, 0.125, 0.172, 0.186]];
    const ring = ([z, w, y0, y1, y2, wt]) => [[-w, y0, z], [-w * 1.01, y1, z], [-wt, y2, z], [-wt * 0.5, y2 + 0.006, z], [wt * 0.5, y2 + 0.006, z], [wt, y2, z], [w * 1.01, y1, z], [w, y0, z]];
    const R = st.map(ring);
    g.loft(R, (i, j) => (j === 7 ? M.black : M.paint));
    const cap = (r, m) => { for (let j = 1; j + 1 < r.length; j++) g.tri(r[0], r[j], r[j + 1], m); };
    cap(R[0], M.paint); cap(R[R.length - 1], M.black);
    // the cabin
    const b = [[-0.172, 0.15, -0.17], [0.172, 0.15, -0.17], [0.172, 0.172, 0.33], [-0.172, 0.172, 0.33]];
    const t = [[-0.122, 0.247, 0.03], [0.122, 0.247, 0.03], [0.118, 0.247, 0.17], [-0.118, 0.247, 0.17]];
    g.quad(...t, M.paint);
    for (let i = 0; i < 4; i++) g.quad(b[i], b[(i + 1) % 4], t[(i + 1) % 4], t[i], M.glass);
    g.outward(0, 0.11, 0);
    const lerp = (p, q, k) => p.map((v, i) => v + (q[i] - v) * k);
    // pillars and the slats over the rear window
    const rib = (p, q, w, m) => g.quad([p[0] - w, p[1] + 0.003, p[2] + 0.003], [p[0] + w, p[1] + 0.003, p[2] + 0.003], [q[0] + w, q[1] + 0.003, q[2] + 0.003], [q[0] - w, q[1] + 0.003, q[2] + 0.003], m);
    rib(b[3], t[3], 0.012, M.paint); rib(b[2], t[2], 0.012, M.paint); rib(b[0], t[0], 0.008, M.paint); rib(b[1], t[1], 0.008, M.paint);
    for (let i = 1; i < 6; i++) { const A = lerp(t[3], b[3], i / 6), B = lerp(t[2], b[2], i / 6); g.box(A[0] + 0.012, A[1] + 0.002, A[2] - 0.012, B[0] - 0.012, A[1] + 0.008, A[2] + 0.014, M.black); }
    // the back: lights behind a dark grille, a plate, a diffuser, exhausts, bumper
    const z = 0.481;
    g.box(-0.2, 0.112, z, 0.2, 0.158, z + 0.006, M.black);
    for (const s of [-1, 1]) {
      const X = (a, c, y0, y1, d, m) => g.box(Math.min(s * a, s * c), y0, z, Math.max(s * a, s * c), y1, z + d, m);
      X(0.072, 0.192, 0.118, 0.152, 0.01, M.tail);
      for (let i = 0; i < 3; i++) X(0.07, 0.194, 0.1245 + i * 0.0085, 0.1265 + i * 0.0085, 0.013, M.black);
      X(0.07, 0.105, 0.052, 0.07, 0.03, M.metal);
      X(0.076, 0.099, 0.056, 0.066, 0.032, M.black);
      X(0.165, 0.18, 0.176, 0.216, -0.03, M.paint); // the wing's feet
      X(0.2, 0.232, 0.135, 0.142, -0.2, M.black);
    }
    g.box(-0.205, 0.08, z - 0.01, 0.205, 0.11, z + 0.01, M.paint);
    g.box(-0.125, 0.032, z - 0.05, 0.125, 0.08, z - 0.012, M.black);
    for (let i = -2; i <= 2; i++) g.box(i * 0.026 - 0.003, 0.026, z - 0.05, i * 0.026 + 0.003, 0.078, z + 0.004, M.black);
    g.box(-0.05, 0.083, z + 0.01, 0.05, 0.107, z + 0.013, M.white);
    g.box(-0.214, 0.214, 0.42, 0.214, 0.226, 0.505, M.paint);
    g.box(-0.13, 0.2185, 0.503, 0.13, 0.2225, 0.508, M.tail);
    // side skirts, mirrors, wheels
    for (const s of [-1, 1]) {
      g.box(s > 0 ? 0.17 : -0.215, 0.165, -0.06, s > 0 ? 0.215 : -0.17, 0.187, -0.035, M.paint);
      for (const wz of [-0.3, 0.375]) {
        const r = wz > 0 ? 0.082 : 0.07, x0 = s * 0.135, x1 = s * (wz > 0 ? 0.236 : 0.226), n = 18;
        const c = (x, q) => Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU; return [x, r + Math.cos(a) * q, wz + Math.sin(a) * q]; });
        const A = c(x0, r), B = c(x1, r), C = c(x1 + s * 0.001, r * 0.62);
        g.loft([A, B], M.black);
        for (let i = 0; i < n; i++) { g.tri([x0, r, wz], A[i], A[(i + 1) % n], M.black); g.tri([x1, r, wz], B[i], B[(i + 1) % n], M.black); if (i % 2) g.tri([x1 + s * 0.002, r, wz], C[i], C[(i + 1) % n], M.metal); }
      }
    }
    const body = g.v.length / 7;
    for (const s of [-1, 1]) { const x = s * 0.0875, tip = [x, 0.061, 0.68]; const q = [[x - 0.012, 0.055, 0.51], [x + 0.012, 0.055, 0.51], [x + 0.012, 0.068, 0.51], [x - 0.012, 0.068, 0.51]]; for (let i = 0; i < 4; i++) g.tri(q[i], q[(i + 1) % 4], tip, M.flame); }
    return { v: g.v, body, all: g.v.length / 7 };
  }

  // the picture's page: the host's sound is needed for the tempo, which the kit does not pass on
  let page = null;
  const real = ModMelo.register;
  ModMelo.register = (def) => real.call(ModMelo, Object.assign({}, def, { view(h) { page = h; return def.view(h); } }));

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { coast: ['Sunset coast', 'Pobřeží při západu'], synth: ['Neon grid', 'Neonová mřížka'], city: ['Night city', 'Noční město'], canyon: ['Canyon', 'Kaňon'], snow: ['Snowy night', 'Zasněžená noc'], arcade: ['16-bit arcade', '16bitová arkáda'] },
    paletteNames: { sunset: ['Sunset', 'Západ slunce'], synth: ['Synthwave', 'Synthwave'], city: ['Night city', 'Noční město'], canyon: ['Desert', 'Poušť'], snow: ['Winter night', 'Zimní noc'], day: ['Summer day', 'Letní den'] },
    colours: { sky: ['Sky', 'Obloha'], mid: ['Lower sky', 'Níže na obloze'], glow: ['Horizon', 'Obzor'], sun: ['Sun', 'Slunce'], land: ['Land', 'Krajina'], neon: ['First neon', 'První neon'], neon2: ['Second neon and lamps', 'Druhý neon a lampy'], car: ['Car', 'Auto'] }
  }, ({ gl, music, post }) => {
    const beat = tempo(page.audio);
    const sky = K.program(gl, null, SKY), ground = K.program(gl, GROUND_V, GROUND_F), thing = K.program(gl, THING_V, THING_F), carp = K.program(gl, CAR_V, THING_F), pix = K.program(gl, null, PIXEL_F);
    const streaks = K.lines(gl, 700);

    // the ground's net: close columns at the road, wide ones far off
    const cols = [0];
    for (const c of [0.45, 0.9, ROAD, ROAD + 0.16, 1.9, 2.4, 3, 3.6, 4.3, 5.1, 6, 7, 8.2, 9.6, 11.2, 13, 15.2, 17.8, 21, 25, 30, 37, 46, 60]) cols.push(c, -c);
    cols.sort((a, b) => a - b);
    const net = [];
    for (let j = -8; j < FAR * 2; j++) for (let i = 0; i + 1 < cols.length; i++) {
      const a = cols[i], b = cols[i + 1], y = j / 2, z = y + 0.5;
      net.push(a, y, b, y, b, z, a, y, b, z, a, z);
    }
    const floor = K.mesh(gl, [{ data: new Float32Array(net), sizes: [2] }]);
    const car = carShape(), carMesh = K.mesh(gl, [{ data: new Float32Array(car.v), sizes: [3, 3, 1] }]);
    const MAX = 150, things = {};
    for (const k in SHAPES) {
      const v = SHAPES[k](), list = new Float32Array(MAX * 8);
      things[k] = { n: 0, list, count: v.length / 7, mesh: K.mesh(gl, [{ data: new Float32Array(v), sizes: [3, 3, 1] }, { data: list, sizes: [4, 4], each: 1, usage: gl.DYNAMIC_DRAW }]) };
    }
    const put = (k, d, x, turn, h, seed, w, dp, lit) => { const t = things[k]; if (t.n < MAX) t.list.set([d, x, turn, h, seed, w, dp, lit], t.n++ * 8); };
    const chance = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };

    // tempo and speed, in the corner
    const hud = document.createElement('div');
    hud.style.cssText = 'position:absolute;right:3.2%;bottom:15%;text-align:right;pointer-events:none;color:#fff;font:italic 700 13px/1.15 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.04em;opacity:.9';
    const big = hud.appendChild(document.createElement('div')), small = hud.appendChild(document.createElement('div'));
    page.root.appendChild(hud);
    let hudAt = 0;

    const rnd = K.random(77);
    const others = Array.from({ length: 6 }, (_, i) => ({ d: 10 + i * 11 + rnd() * 5, lane: Math.floor(rnd() * 3) - 1, k: 0.5 + rnd() * 0.22, x: 0, paint: ['#1a62d8', '#e8e8ea', '#f0a010', '#1fa05a', '#8a2be2', '#20242c'][i].replace('#', '') }));
    others.forEach((o) => { o.x = o.lane * LANE; const n = parseInt(o.paint, 16); o.rgb = [16, 8, 0].map((s) => Math.pow(((n >> s) & 255) / 255, 2.2)); });
    const dust = Array.from({ length: 130 }, () => ({ x: (rnd() - 0.5) * 11, y: 0.05 + rnd() * 3, d: rnd() * 26, k: rnd() }));

    let s = 300, u = 0, v = 0, gear = 1, gearWait = 0, laneX = 0, laneV = 0, lane = 0, laneWait = 0, brake = 0, kick = 0, jump = 0, jumpV = 0, fire = 0, lampFor = 1;
    let view = 0, viewT = 1, viewAt = 0, lastBeat = 0, cam0 = null, lean = 0, shotTex = null, shotW = 0, shotH = 0;
    const CAMS = { chase: [1.42, 0.56, 4.2, 0.2, 60], low: [1.08, 0.27, 5, 0.3, 72], high: [2.3, 1.25, 4.6, 0.1, 52] }, ORDER = ['chase', 'low', 'chase', 'high'];

    return ({ S, pal, dt, time, w, h, aspect, snap, hist, beat: hit }) => {
      const P = PLACES[S.place] || PLACES.coast;
      beat.step(dt);
      // ---- how fast: a lamp on each beat; two when a slower song is loud
      gearWait -= dt;
      if (gearWait < 0 && !beat.silent && beat.bpm && beat.conf > 0.3) {
        const e = beat.energy, was = gear;
        gear = e > 0.56 + (was > 1 ? -0.1 : 0) && beat.bpm < 128 ? 2 : 1;
        if (gear !== was) { gearWait = 6; if (gear > was) fire = 1; }
      }
      const rate = beat.silent ? 0 : (Math.max(beat.bpm, 60) / 60) * gear * S.speed;
      if (beat.silent) u += v * dt / GAP;
      else {
        // the road follows the beat: it runs a little faster or slower until lamps and beats meet
        const g = gear * S.speed, want = g >= 1 ? ((beat.phase * g) % 1 + 1) % 1 : (((beat.beats % 2) + beat.phase) * g) % 1;
        const have = ((u % 1) + 1) % 1, off = ((want - have + 1.5) % 1) - 0.5;
        const ready = clamp(v / (rate * GAP + 0.01), 0, 1);
        u += (v / GAP) * dt * (1 + clamp(off * 2.5, -0.3, 0.3) * (ready > 0.85 ? 1 : 0));
      }
      const goal = rate * GAP, pull = goal > v ? 1.1 : beat.silent ? 1.5 : 1.3;
      const v0 = v;
      v += (goal - v) * (1 - Math.exp(-dt * pull));
      if (goal === 0 && v < 0.02) v = 0;
      brake += ((goal < v - 1.2 ? 1 : 0) - brake) * (1 - Math.exp(-dt * 12));
      s = 300 + u * GAP;
      const acc = (v - v0) / dt;
      kick += (hit - kick) * (1 - Math.exp(-dt * 38));
      const sure = beat.silent ? 0 : beat.conf;
      // the light of the lamps: the beat of the tempo when it is sure of it, else what is heard
      const pulse = clamp(sure * Math.exp(-beat.phase * 4.2) * (0.35 + 0.65 * clamp(music.bass * 2, 0, 1)) + (1 - sure * 0.6) * kick * 0.8, 0, 1.2) * S.punch;
      fire = Math.max(0, fire - dt * 1.3);

      // ---- the road
      const px = new Float32Array(16), py = new Float32Array(16);
      BENDS.forEach(([a, f], i) => { const p = (s * f + i * 1.7) % TAU; px.set([a * S.curves, f, p, Math.sin(p)], i * 4); });
      RISES.forEach(([a, f], i) => { const p = (s * f + i * 2.3) % TAU; py.set([a * S.hills, f, p, Math.sin(p)], i * 4); });
      const sum = (q, d) => { let r = 0; for (let i = 0; i < 16; i += 4) r += q[i] * (Math.sin(q[i + 2] + q[i + 1] * d) - q[i + 3]); return r; };
      const slope = (q, d) => { let r = 0; for (let i = 0; i < 16; i += 4) r += q[i] * q[i + 1] * Math.cos(q[i + 2] + q[i + 1] * d); return r; };
      const bend = slope(px, 3) - slope(px, -1); // to the right when positive

      // ---- traffic and the lane to be in
      const N = Math.min(S.traffic, 6), cruise = Math.max(v, 6);
      for (let i = 0; i < N; i++) {
        const o = others[i];
        o.d += (cruise * o.k - v) * dt;
        for (let j = 0; j < N; j++) if (j !== i && others[j].lane === o.lane && others[j].d > o.d && others[j].d - o.d < 2.4) o.d -= dt * 1.5;
        if (o.d < -5 || o.d > FAR + 14) { o.d = o.d < -5 ? FAR - 4 + rnd() * 16 : FAR + 6; o.lane = Math.floor(rnd() * 3) - 1; o.k = 0.5 + rnd() * 0.22; }
        o.x += (o.lane * LANE - o.x) * Math.min(1, dt * 2);
      }
      const free = (l) => { let f = 40; for (let i = 0; i < N; i++) { const o = others[i]; if (o.lane === l) { if (o.d > -1.3 && o.d < 1.5) return -1; if (o.d > 0 && o.d < f) f = o.d; } } return f; };
      laneWait -= dt;
      if (laneWait < 0 && v > 1) {
        const here = free(lane);
        if (here < Math.max(5, v * 0.55)) {
          let to = lane, best = here;
          for (const l of [lane - 1, lane + 1]) if (Math.abs(l) <= 1) { const f = free(l); if (f > best + 1.5) { best = f; to = l; } }
          if (to !== lane) { lane = to; laneWait = 0.7; }
        } else if (lane !== 0 && free(0) > 24 && laneWait < -5) { lane = 0; laneWait = 0.7; }
      }
      const toX = lane * LANE + clamp(bend * 0.45, -0.16, 0.16);
      laneV += ((toX - laneX) * 16 - laneV * 7.2) * dt * Math.min(1, v / 4);
      laneV *= v < 0.3 ? 0.9 : 1;
      laneX += laneV * dt;
      // the body on its springs: a beat bounces it, a curve leans it
      if (beat.beats !== lastBeat) { lastBeat = beat.beats; if (!beat.silent) jumpV -= 0.1 * S.punch * (0.3 + music.bass); }
      jumpV += (-jump * 260 - jumpV * 13) * dt;
      jump += jumpV * dt;
      lean += (clamp(bend * 0.22 - laneV * 0.05, -0.1, 0.1) - lean) * (1 - Math.exp(-dt * 6));

      const matrix = (d, x, turn, roll, pitch, y) => {
        const a = -Math.atan(slope(px, d)) + turn, b = Math.atan(slope(py, d)) + pitch;
        const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cr = Math.cos(roll), sr = Math.sin(roll);
        // roll about z, pitch about x, turn about y
        const X = [cr, sr, 0], Y = [-sr, cr, 0], Z = [0, 0, 1];
        const m = [X, Y, Z].map(([p, q, r]) => { const y1 = q * cb - r * sb, z1 = q * sb + r * cb; return [p * ca + z1 * sa, y1, -p * sa + z1 * ca]; });
        return new Float32Array([...m[0], 0, ...m[1], 0, ...m[2], 0, sum(px, d) + x, sum(py, d) + y, -d, 1]);
      };

      // ---- the camera
      if (S.camera === 'auto') { if (beat.beats - viewAt >= 32 || beat.beats < viewAt) { viewAt = beat.beats; view = (view + 1) % ORDER.length; } }
      const C = CAMS[S.camera] || CAMS[ORDER[view]];
      if (!cam0) cam0 = C.slice();
      cam0 = cam0.map((q, i) => q + (C[i] - q) * (1 - Math.exp(-dt * 1.6)));
      const [behind, high, ahead, aim, fov] = cam0, fast = clamp(v / 24, 0, 1.3);
      const shake = fast * fast * 0.0022, ex = laneX * 0.86;
      const cam = K.camera({
        eye: [sum(px, -behind) + ex + Math.sin(time * 31) * shake, sum(py, -behind) + high + Math.sin(time * 37 + 1) * shake + 0.012 * kick, behind],
        target: [sum(px, ahead) * 0.9 + laneX * 0.55, sum(py, ahead) + aim, -ahead],
        fov: fov + 9 * fast + 1.6 * pulse, roll: clamp(-bend * 0.1, -0.05, 0.05), aspect, fit: 1.25, wide: 0.55
      });

      // ---- what stands by the road, by the number of its lamp: always the same there
      for (const k in things) things[k].n = 0;
      const first = Math.floor(s / GAP) - 1, day = S.palette === 'day' || S.palette === 'canyon' ? 1 : 0;
      for (let i = first; i * GAP - s < FAR; i++) {
        const d = i * GAP - s, R = (k) => chance(i, k), side = i % 2 ? 1 : -1;
        const gate = i % 16 === 0;
        if (gate) put('gate', d, 0, 0, 1.9, R(1), 1, 1, music.get(0.1));
        else if (S.place !== 'canyon' && S.place !== 'fields') { put('lamp', d, -ROAD - 0.36, 0, 1.75, R(2), 1.7, 1.7, 0); put('lamp', d, ROAD + 0.36, Math.PI, 1.75, R(3), 1.7, 1.7, 0); }
        if (S.place === 'coast') {
          put('palm', d + 1.6, -2.15 - R(4) * 0.4, R(5) * 6, 1.9 + R(6) * 0.9, R(7), 1.9, 1.9, 0);
          put('palm', d + 2.6, 2.4 + R(8) * 1.6, R(9) * 6, 1.7 + R(10) * 1.2, R(11), 1.9, 1.9, 0);
          if (R(12) > 0.4) put('palm', d + 0.5, 4.5 + R(13) * 4, R(14) * 6, 1.6 + R(15), R(16), 1.8, 1.8, 0);
          if (R(17) > 0.72) put('house', d, 7 + R(18) * 5, R(19), 0.8 + R(20) * 1.4, R(21), 1.8, 1.6, music.get(R(22) * 0.9) * 0.8);
        } else if (S.place === 'grid') {
          put('palm', d + GAP / 2, -2.5 - R(4) * 0.3, R(5) * 6, 2 + R(6) * 0.5, R(7), 2, 2, music.get(0.15 + 0.5 * R(8)));
          put('palm', d + GAP / 2, 2.5 + R(9) * 0.3, R(10) * 6, 2 + R(11) * 0.5, R(12), 2, 2, music.get(0.15 + 0.5 * R(13)));
          if (i % 8 === 4) put('sign', d + 1, side * 3.4, -side * 0.35, 2.2, R(14), 2.6, 2.6, music.get(0.3));
        } else if (S.place === 'city') {
          for (const q of [-1, 1]) for (let r = 0; r < 3; r++) {
            const k = q * 10 + r * 3;
            put('house', d + (r % 2) * 2, q * (4.1 + r * 4.4 + R(k) * 0.8), 0, (2.2 + 5 * R(k + 1) * R(k + 1)) * (1 + r * 0.75), R(k + 2), 2.4 + R(k + 40) * 1.2, 2.9 + R(k + 41), 0.08 + 0.95 * music.get(0.04 + 0.8 * chance(i, k + 50)));
          }
          if (i % 4 === 2) put('sign', d + 1.4, side * 2.35, -side * 0.3, 1.7, R(14), 1.9, 1.9, music.get(0.2 + 0.4 * R(15)));
        } else if (S.place === 'canyon') {
          for (const q of [-1, 1]) {
            if (R(4 + q) > 0.35) put('cactus', d + R(6 + q) * 3, q * (2.2 + R(8 + q) * 2.6), R(10 + q) * 6, 0.55 + R(12 + q) * 0.65, R(14 + q), 0.95, 0.95, 0);
            if (R(16 + q) > 0.72) put('rock', d, q * (8 + R(18 + q) * 9), R(20 + q) * 6, 3 + R(22 + q) * 5, R(24 + q), 4 + R(26 + q) * 4, 4 + R(28 + q) * 3, 0);
            if (R(36 + q) > 0.5) put('rock', d + 2, q * (2.3 + R(38 + q) * 3), R(40 + q) * 6, 0.2 + R(42 + q) * 0.35, R(44 + q), 0.6, 0.5, 0);
          }
        } else {
          const kind = S.place === 'forest' ? 'pine' : 'tree';
          for (const q of [-1, 1]) for (let r = 0; r < (kind === 'pine' ? 5 : 3); r++) {
            const k = q * 9 + r * 21;
            if (R(k) > (kind === 'pine' ? 0.12 : 0.35)) put(kind, d + R(k + 1) * GAP, q * (2.2 + r * (kind === 'pine' ? 1.35 : 2.4) + R(k + 2) * 1.2), R(k + 3) * 6, (kind === 'pine' ? 1.5 : 1.1) + R(k + 4) * 1.3, R(k + 5), kind === 'pine' ? 1.9 : 1.6, kind === 'pine' ? 1.9 : 1.6, 0);
          }
        }
      }
      lampFor = S.place === 'canyon' || S.place === 'fields' ? 0 : 1;

      // ---- draw
      const cars = new Float32Array(28);
      cars.set([laneX, 0, 0.8 + 2.4 * brake + 0.5 * pulse, 1], 0);
      const seen = [];
      for (let i = 0; i < N; i++) seen.push(others[i]);
      seen.forEach((o, i) => cars.set([o.x, o.d, 0.7, 1], (i + 1) * 4));
      const all = {
        ...hist, ...K.camUniforms(cam), u_px: px, u_py: py, u_s: s, u_sm: s % (GAP * 64), u_flat: P.flat, u_hill: P.hill, u_level: music.level,
        u_sky: pal.sky, u_mid: pal.mid, u_glow: pal.glow, u_sun: pal.sun, u_land: pal.land, u_neon: pal.neon, u_neon2: pal.neon2,
        u_sunat: P.sun, u_look: P.look, u_back: P.back, u_kind: P.kind, u_neonk: P.neon, u_beat: kick, u_pulse: pulse, u_snap: snap, u_time: time,
        u_day: day, u_lampk: lampFor, u_wet: S.wet, u_cars: cars, u_sway: 1
      };
      post.begin();
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);
      sky.use(all);
      post.quad();
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      ground.use(all);
      floor.draw(gl.TRIANGLES, net.length / 2);
      thing.use(all);
      for (const k in things) { const t = things[k]; if (t.n) { t.mesh.put(1, t.list, t.n * 8); t.mesh.draw(gl.TRIANGLES, t.count, t.n); } }
      const steer = clamp(-laneV * 0.16 - bend * 0.1, -0.22, 0.22);
      carp.use({ ...all, u_car: matrix(0, laneX, steer, lean, clamp(-acc * 0.0018, -0.02, 0.025), Math.max(-0.02, jump)), u_carb: [0, 0, 0, 0.7 + 5 * brake + 1.2 * pulse], u_paint: pal.car, u_fire: fire });
      carMesh.draw(gl.TRIANGLES, fire > 0.02 && Math.sin(time * 90) > -0.5 ? car.all : car.body);
      seen.forEach((o) => {
        if (o.d > FAR + 4) return;
        carp.use({ u_car: matrix(o.d, o.x, 0, 0, 0, 0), u_carb: [0, 0, 0, 0.8], u_paint: o.rgb, u_fire: 0 });
        carMesh.draw(gl.TRIANGLES, car.body);
      });
      // dust, or snow, drawn out by the speed
      streaks.clear();
      const snow = S.place === 'forest', col = snow ? [0.8, 0.9, 1] : pal.neon2.map((q) => q * 0.6 + 0.25);
      for (const p of dust) {
        p.d -= v * dt * 1.02;
        if (snow) { p.y -= dt * 0.5; if (p.y < 0) p.y += 3; }
        if (p.d < -1.2) { p.d += 27; p.x = (rnd() - 0.5) * 11; }
        const al = (snow ? 0.5 : 0.05 + 0.5 * music.high + 0.2 * kick) * (0.3 + p.k) * clamp((27 - p.d) / 8, 0, 1) * (snow ? 1 : clamp(v / 12, 0, 1)) * (day && !snow ? 0.25 : 1);
        const len = 0.02 + v * 0.016, X = sum(px, p.d) + p.x + laneX, Y = sum(py, p.d) + p.y;
        streaks.add(X, Y, -p.d, snow ? 0.007 : 0.004, col, al);
        streaks.add(sum(px, p.d + len) + p.x + laneX, sum(py, p.d + len) + p.y, -p.d - len, snow ? 0.007 : 0.004, col, al * 0.2);
        streaks.cut();
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      streaks.draw(cam, w, h);
      post.end({ bloom: S.bloom * (0.8 + 0.35 * pulse), fringe: 0.25 * fast, vignette: day ? 0.25 : 0.5, exposure: day ? 0.95 : 1.15, time });

      if (S.pixels) {
        const nH = Math.min(S.lines, h), size = h / nH;
        if (!shotTex) shotTex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, shotTex);
        if (shotW !== w || shotH !== h) {
          shotW = w; shotH = h;
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
        gl.generateMipmap(gl.TEXTURE_2D);
        pix.use({ u_t: [0, shotTex], u_n: [Math.round(w / size), nH], u_lod: Math.max(0, Math.log2(size) - 0.4), u_block: size });
        post.quad();
      }

      if (time > hudAt) {
        hudAt = time + 0.12;
        const cw = page.root.clientWidth;
        hud.style.display = S.hud && cw > 380 ? '' : 'none';
        hud.style.fontSize = `${clamp(cw / 82, 10, 24)}px`;
        big.style.cssText = `font-size:2.1em;text-shadow:0 0 .5em ${S.palette === 'custom' ? S.c_neon : PALETTES[S.palette].neon},0 1px 2px #000`;
        small.style.textShadow = '0 1px 3px #000';
        big.textContent = `${Math.round(v * 3.6 * 4.3)} km/h`;
        small.textContent = beat.silent || !beat.bpm ? '-- BPM' : `${Math.round(beat.bpm)} BPM`;
      }
    };
  });
})();
