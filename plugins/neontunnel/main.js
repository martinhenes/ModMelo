/* ==========================================================================
   ModMelo plugin: Neon Tunnel
   A flight through a corridor of dark metal bulkheads edged with neon, with
   laser beams, the sound wave in a circle and pieces of crystal (WebGL 2).
   With viz-kit/kit.js before it. Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;

  const PALETTES = {
    cyber: { c1: '#4aa8ff', c2: '#e04cf0', wall: '#3a3460', core: '#ffb8ff' },
    sunset: { c1: '#ff9a30', c2: '#ff2c84', wall: '#70304c', core: '#ffe8b0' },
    matrix: { c1: '#28f090', c2: '#18b0e8', wall: '#205848', core: '#d8ffe8' },
    ice: { c1: '#80e0ff', c2: '#4070ff', wall: '#304c78', core: '#f0faff' },
    ruby: { c1: '#ff3454', c2: '#ffa830', wall: '#6c2834', core: '#ffe0c8' },
    violet: { c1: '#b060ff', c2: '#38e0ff', wall: '#483470', core: '#f0e0ff' }
  };
  const DEFAULTS = {
    variant: 'cyber', palette: 'cyber', reactivity: 1, punch: 1, bloom: 1,
    c_c1: '#4aa8ff', c_c2: '#e04cf0', c_wall: '#3a3460', c_core: '#ffb8ff',
    sides: 8, speed: 1, boost: 1, neon: 1, walls: 1, windows: true,
    lasers: 1, laserCount: 14, wave: true, waveSize: 1, crystals: 12, core: 1, fringe: 0.3, loRes: false
  };
  const VARIANTS = {
    cyber: {},
    hex: { palette: 'violet', sides: 6, laserCount: 12, speed: 1.2 },
    warp: { palette: 'ice', speed: 2.2, boost: 1.6, lasers: 1.4, fringe: 1.2, laserCount: 16 },
    grid: { palette: 'sunset', sides: 4, laserCount: 10, walls: 1.3 },
    matrix: { palette: 'matrix', laserCount: 8, crystals: 20, speed: 0.8 },
    ruby: { palette: 'ruby', sides: 10, waveSize: 1.4, core: 1.3 }
  };
  const FIELDS = [
    K.heading('Tunnel', 'Tunel'),
    K.range('sides', 'Sides', 'Počet stran', 4, 12, 1, K.num),
    K.range('speed', 'Speed', 'Rychlost', 0, 4, 0.1),
    K.range('boost', 'Faster with the music', 'Zrychlení hudbou', 0, 2, 0.05),
    K.range('neon', 'Neon', 'Neony', 0.2, 2, 0.05),
    K.range('walls', 'Light on the walls', 'Světlo na stěnách', 0, 2, 0.05),
    K.toggle('windows', 'Waves in the side walls', 'Vlny v bočních stěnách'),
    K.heading('Lasers and wave', 'Lasery a vlna'),
    K.range('lasers', 'Lasers', 'Lasery', 0, 2, 0.05),
    K.range('laserCount', 'Number of lasers', 'Počet laserů', 0, 16, 1, K.num),
    K.toggle('wave', 'Sound wave in a circle', 'Zvuková vlna v kruhu'),
    K.range('waveSize', 'Size of the wave', 'Velikost vlny', 0.3, 2, 0.05, null, { show: (s) => s.wave }),
    K.range('crystals', 'Crystals', 'Krystaly', 0, 30, 1, K.num),
    K.range('core', 'Light at the end', 'Světlo na konci', 0, 2, 0.05),
    K.range('fringe', 'Colour fringes', 'Barevné okraje', 0, 2, 0.05)
  ];

  const STEP = 0.57; // from one bulkhead to the next
  const FS = `in vec2 v_uv; out vec4 o; ${K.HIST} ${K.NOISE}
  uniform vec3 u_c1, u_c2, u_wall, u_core;
  uniform vec2 u_scale, u_mid;
  uniform float u_n, u_travel, u_time, u_beat, u_snap, u_bass, u_level, u_neon, u_walls, u_win, u_coreK, u_nl, u_roll;
  uniform vec4 u_laser[16]; // angle, how bright, from, to
  const float L = ${STEP}, RI = 1.0, RO = 1.26, TH = 0.17;
  float line(float d, float w) { return exp(-d * d / (w * w)); }
  float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
  vec3 hue(float x) { return mix(u_c1, u_c2, smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(x))); }
  void main() {
    vec2 p = (v_uv * 2.0 - 1.0) * u_scale - u_mid;
    float cr = cos(u_roll), sr = sin(u_roll);
    p = mat2(cr, sr, -sr, cr) * p;
    float rad = length(p);
    vec2 q = p / vec2(1.12, 1.0);
    float seg = 6.2831853 / u_n, side = floor(atan(q.y, q.x) / seg + 0.5), an = side * seg;
    float m = max(dot(q, vec2(cos(an), sin(an))), 1e-3);
    float s = dot(q, vec2(-sin(an), cos(an))) / m / tan(seg * 0.5); // -1..1 along the side
    float c = fract(u_travel), base = floor(u_travel);
    float k = ceil(RI / (m * L) + c), zk = (k - c) * L, zi = RI / m, id = k + base;
    float zp = zk - L, z, lit;
    vec3 col = vec3(0.0);
    float ang = an + s * seg * 0.5, turn = 1.6 * cos(ang * 2.0 + 0.6) + 1.1 * sin(ang); // without a seam at the left
    // the light of a bulkhead's neon: its band, and the beat running down the tunnel
    vec4 near = hist(fract(id * 0.381) * 0.8, zk * 0.1), prev = hist(fract((id - 1.0) * 0.381) * 0.8, zp * 0.1);
    float ek = 0.3 + 1.5 * near.x + 1.2 * near.y, ep = 0.3 + 1.5 * prev.x + 1.2 * prev.y;
    if (zi < zp + TH && k > 1.0) { // the inner lip of the last bulkhead
      z = zi; float t = (z - zp) / TH;
      float rib = smoothstep(0.02, 0.04, abs(abs(s) - 0.7)) * 0.6 + 0.4;
      col = u_wall * (0.05 + 0.5 * exp(-t * 3.0) * ep) * rib;
      col += hue(turn * 2.0 + id) * ep * exp(-t * 6.0) * 0.22 * u_walls;
      col *= 0.55 + 0.45 * step(0.12, abs(fract(s * 6.0) - 0.5));
      col += hue(turn + 2.0) * line(t - 0.8, 0.05) * 0.4 * ek;
    } else if (m * zk <= RO) { // its face
      z = zk; float t = (m * zk - RI) / (RO - RI);
      float g = smoothstep(0.0, 0.02, abs(t - 0.42)) * (0.35 + 0.65 * smoothstep(0.0, 0.015, abs(abs(s) - 0.52)));
      float plate = 0.6 + 0.4 * hash(vec2(id, side * 3.0 + floor((s + 1.0) * 2.0)));
      float sheen = 0.5 + 0.5 * sin(turn * 3.0 + id * 1.7 + z);
      float rim = line(t - 0.45, 0.012) + line(abs(s) - 0.535, 0.006) + line(t - 0.93, 0.02);
      float streak = 0.4 + 0.6 * smoothstep(0.35, 0.75, fbm(vec2(s * 7.0 + id * 3.0, t * 1.2 + id)));
      col = u_wall * (0.05 + 0.2 * sheen * plate * streak) * g + u_wall * rim * (0.35 + 0.5 * ek);
      col += hue(turn * 1.5 + id) * ek * (exp(-t * 11.0) * 0.5 + exp(-t * 3.5) * 0.09 * streak + 0.012 * plate) * g * u_walls;
      float led = line(t - 0.72, 0.03) * step(abs(s), 0.36) * step(0.4, hash(vec2(side, id * 1.3)));
      col += hue(turn * 2.0 + id + 1.0) * led * 2.0 * ek;
    } else { // the wall behind it
      z = RO / m; float zz = z / L + c + base, cell = floor(zz), t = fract(zz);
      vec2 uv = vec2(t - 0.62, s * 0.5) * vec2(1.0, 1.4);
      float d = box(uv, vec2(0.24, 0.52)), d2 = box(uv, vec2(0.17, 0.42));
      float plate = 0.5 + 0.5 * hash(vec2(cell, side));
      float w0 = hist(fract(cell * 0.381) * 0.8, z * 0.1).x;
      float bevel = line(d, 0.012) + 0.5 * line(d2, 0.01);
      vec3 near1 = hue(turn * 1.5 + cell);
      col = u_wall * (0.04 + 0.1 * plate + 0.1 * smoothstep(0.02, -0.1, d)) * smoothstep(0.0, 0.012, abs(d));
      float ribs = smoothstep(0.1, 0.16, abs(fract(s * 5.0 + 0.5) - 0.5));
      col *= mix(0.45, 1.0, d < 0.0 ? 1.0 : ribs);
      float gloss = smoothstep(0.4, 0.8, fbm(vec2(s * 5.0 + cell * 7.0, zz * 1.5)));
      col += near1 * (0.015 + 0.3 * (0.4 * ek + 0.6 * ep) * (exp(-t * 9.0) + exp(-(1.0 - t) * 11.0)) + 0.16 * gloss * ep) * (0.25 + 0.75 * plate) * u_walls;
      col += near1 * bevel * (0.12 + 0.6 * w0) * 0.8;
      // small lit signs and slits
      float pick = hash(vec2(cell * 1.7, side + 9.0));
      if (pick > 0.55) col += hue(turn + pick * 9.0) * step(box(uv - vec2(0.0, (pick - 0.77) * 1.4), vec2(0.13, 0.012)), 0.0) * (0.4 + 3.0 * w0);
      // windows with a net of waves, on the two sides
      bool wide = abs(cos(an)) > 0.8;
      if (u_win > 0.5 && wide && d < 0.0) {
        float x = s * 1.0;
        vec4 hw = hist(clamp(abs(x), 0.0, 1.0) * 0.9, abs(t - 0.62) * 0.9);
        float amp = (0.08 + 1.1 * hw.x) * 0.16;
        vec2 gr = vec2(t * 15.0, (x + amp * sin(t * 9.0 + x * 4.0 - u_time * 3.0)) * 11.0);
        vec2 aa = max(fwidth(gr), 0.001), gd = abs(fract(gr) - 0.5);
        float net = max(smoothstep(0.05 + aa.x, 0.05, 0.5 - gd.x), smoothstep(0.05 + aa.y, 0.05, 0.5 - gd.y)) * clamp(1.4 - max(aa.x, aa.y) * 1.6, 0.0, 1.0);
        col = mix(col * 0.3, hue(x * 3.0 + cell) * net * (0.25 + 2.6 * hw.x + 0.7 * u_beat), 0.9);
      }
      col *= 0.5 + 0.5 * smoothstep(0.0, 0.2, t);
    }
    col *= exp(-z * 0.14);
    // the neon edges themselves: a tube and its glow, on each bulkhead in sight
    for (int i = 1; i <= 16; i++) {
      float zz = (float(i) - c) * L; if (zz < 0.02) continue;
      float idn = float(i) + base;
      vec4 h = hist(fract(idn * 0.381) * 0.8, zz * 0.1);
      float e = (0.3 + 1.7 * h.x * h.x + 1.1 * h.y * h.y) * u_neon;
      float wd = 0.0075 / zz + 0.0007, d = m - RI * 1.015 / zz;
      float gap = 1.0 - 0.75 * smoothstep(0.03, 0.0, abs(abs(s) - 0.8)) * step(0.5, fract(idn * 0.5));
      vec3 h1 = hue(turn * 1.5 + idn * 0.9);
      float far = exp(-zz * 0.1) * smoothstep(0.0, 0.5, zz);
      col += (mix(h1, vec3(1.0), 0.25) * line(d, wd) * 3.4 * gap + h1 * wd / (abs(d) + wd * 2.0) * 0.12 * exp(-abs(d) * zz * 7.0)) * e * far;
      float d3 = m - RI * 1.16 / zz;
      col += hue(turn * 1.5 + idn + 2.0) * line(d3, wd * 0.35) * e * far * 0.7;
    }
    // lasers from the vanishing point
    for (int i = 0; i < 16; i++) {
      if (float(i) >= u_nl) break;
      vec4 l = u_laser[i]; vec2 d = vec2(cos(l.x), sin(l.x));
      float al = dot(p, d), ac = dot(p, vec2(-d.y, d.x));
      if (al < l.z) continue;
      float wd = 0.0014 + 0.0062 * al * (0.5 + 0.5 * fract(float(i) * 0.618));
      float body = smoothstep(l.z, l.z + 0.05, al) * smoothstep(l.w + 0.02, l.w, al);
      vec3 lc = i % 2 == 0 ? u_c1 : u_c2;
      col += (mix(lc, vec3(1.0), 0.45) * line(ac, wd) * 2.2 + lc * line(ac, wd * 4.0) * 0.28) * l.y * body;
    }
    // the light at the end
    float star = 0.006 / (rad * rad + 0.0016) * (0.22 + 0.5 * u_level + 0.8 * u_beat);
    float ray = pow(0.5 + 0.5 * sin(atan(p.y, p.x) * 8.0), 20.0) * 0.03 / (rad + 0.03);
    col += u_core * (star + ray * (0.4 + 1.6 * u_beat)) * u_coreK;
    col += u_core * u_wall * exp(-rad * 3.5) * (0.1 + 0.5 * u_beat) * u_coreK;
    o = vec4(min(col, 30.0), 1.0);
  }`;

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { cyber: ['Cyber octagon', 'Kybernetický osmiúhelník'], hex: ['Violet hexagon', 'Fialový šestiúhelník'], warp: ['Ice warp', 'Ledový průlet'], grid: ['Sunset square', 'Čtverec za soumraku'], matrix: ['Matrix green', 'Zelený matrix'], ruby: ['Ruby decagon', 'Rubínový desetiúhelník'] },
    paletteNames: { cyber: ['Blue & magenta', 'Modrá a purpurová'], sunset: ['Sunset', 'Soumrak'], matrix: ['Green', 'Zelená'], ice: ['Ice', 'Led'], ruby: ['Ruby', 'Rubín'], violet: ['Violet', 'Fialová'] },
    colours: { c1: ['First colour', 'První barva'], c2: ['Second colour', 'Druhá barva'], wall: ['Walls', 'Stěny'], core: ['Light at the end', 'Světlo na konci'] }
  }, ({ gl, music, post }) => {
    const prog = K.program(gl, null, FS);
    const pen = K.lines(gl, 9000), dots = K.points(gl, 700);
    const rnd = K.random(5);
    const lasers = Array.from({ length: 16 }, (_, i) => ({ a: ((i * 0.381966 * 2) % 1) * K.TAU, band: (i * 0.618) % 0.95, len: 0.7 + rnd() * 3, from: 0.02 + rnd() * rnd() * 0.5, on: 0, drift: (rnd() - 0.5) * 0.1 }));
    const las = new Float32Array(64);
    // crystals: two pointed ends and a belt of five or six
    const crystals = Array.from({ length: 30 }, () => {
      const n = 5 + Math.floor(rnd() * 2), belt = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * K.TAU, r = 0.6 + rnd() * 0.5; belt.push([Math.cos(a) * r, (rnd() - 0.5) * 0.5, Math.sin(a) * r]); }
      const a = rnd() * K.TAU, r = 0.42 + rnd() * 0.42;
      return { belt, top: [0.1, 1 + rnd() * 0.7, 0], bot: [-0.1, -0.9 - rnd() * 0.5, 0.1], x: Math.cos(a) * r * 1.15, y: Math.sin(a) * r, z: rnd() * 5, s: 0.05 + rnd() * 0.075, a: rnd() * 6, b: rnd() * 6, va: rnd() - 0.5, vb: rnd() - 0.5, band: rnd() * 0.9, c: rnd() < 0.5 };
    });
    const sparks = Array.from({ length: 260 }, () => { const a = rnd() * K.TAU, r = 0.25 + rnd() * 0.7; return { x: Math.cos(a) * r, y: Math.sin(a) * r, z: rnd() * 6, k: rnd() }; });
    let travel = 0, roll = 0, kick = 0;

    return ({ S, pal, dt, time, w, h, aspect, beat, snap, hist }) => {
      kick += (beat - kick) * (1 - Math.exp(-dt * 35));
      const v = S.speed * (0.7 + S.boost * (1.4 * music.bass + 3.4 * kick));
      travel += dt * v;
      roll = Math.sin(time * 0.17) * 0.12 + Math.sin(time * 0.4) * 0.03;
      const cam = K.camera({ eye: [0, 0, 0], target: [0, 0, -1], fov: 90 - 7 * kick, aspect, fit: 1.35 });
      const mid = [Math.sin(time * 0.31) * 0.05, Math.cos(time * 0.23) * 0.04];
      const n = Math.min(16, S.laserCount);
      lasers.forEach((l, i) => {
        const lvl = music.get(l.band);
        const want = 0.1 + 1.3 * lvl * lvl + (i % 2 ? 0.45 : 0.1) * kick + (i % 3 === 0 ? 0.8 * snap : 0);
        l.on += (want - l.on) * (1 - Math.exp(-dt * (want > l.on ? 45 : 9)));
        l.a += dt * l.drift * (0.4 + 2 * music.level);
        las.set([l.a, l.on * S.lasers, l.from, l.from + l.len * (0.35 + 1.2 * lvl) + 0.8 * kick], i * 4);
      });
      post.begin();
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      prog.use({
        ...hist, u_c1: pal.c1, u_c2: pal.c2, u_wall: pal.wall, u_core: pal.core, u_scale: [cam.tan * aspect, cam.tan], u_mid: mid, u_roll: roll,
        u_n: S.sides, u_travel: travel, u_time: time, u_beat: kick, u_snap: snap, u_bass: music.bass, u_level: music.level,
        u_neon: S.neon, u_walls: S.walls, u_win: S.windows ? 1 : 0, u_coreK: S.core, u_nl: n, u_laser: las
      });
      post.quad();

      pen.clear();
      dots.clear();
      const hot = (c, k) => c.map((x) => x + (1 - x) * k);
      const A = hot(pal.c1, 0.25), B = hot(pal.c2, 0.25);
      const Z = -1.6; // the wave stands here
      if (S.wave) for (let ring = 0; ring < 2; ring++) {
        const N = 1400, R = ring ? 0.66 : 1.13, z = ring ? Z * 1.35 : Z, amp = (ring ? 0.18 : 0.42) * S.waveSize;
        for (let i = 0; i <= N; i++) {
          const f = (i % N) / N, th = f * K.TAU + Math.PI / 2;
          // eight bursts around the circle, each the size of its band, the same left and right
          const half = 1 - Math.abs(f * 2 - 1), slot = half * 4;
          const near = Math.abs(slot - Math.round(slot)) * 2;
          const lvl = music.get(0.02 + (Math.round(slot) / 4) * 0.8);
          const env = Math.exp(-near * near * 7) * (0.06 + 1.05 * lvl) + 0.05 * music.get(half * 0.9) + 0.02;
          const osc = Math.sin(i * 1.9) * 0.75 + music.wave[(i * 3) & 2047] * 1.2;
          const r = R + env * amp * osc + kick * 0.05;
          const mixc = 0.5 + 0.5 * Math.sin(th * 2 + time * 0.4 + ring * 2);
          pen.add((Math.cos(th) * r) * 1.08 + mid[0] * -Z, Math.sin(th) * r + mid[1] * -Z, z, 0.0042, [0, 1, 2].map((j) => A[j] * mixc + B[j] * (1 - mixc)), (ring ? 0.5 : 0.9) * (0.45 + 1.3 * lvl + 0.8 * kick));
        }
        pen.cut();
      }
      for (let i = 0; i < S.crystals; i++) {
        const c = crystals[i];
        c.z -= dt * v * STEP * 0.75;
        if (c.z < 0.25) c.z += 5;
        const lvl = music.get(c.band);
        c.a += dt * c.va * (0.6 + 5 * lvl);
        c.b += dt * c.vb * (0.6 + 5 * lvl);
        const ca = Math.cos(c.a), sa = Math.sin(c.a), cb = Math.cos(c.b), sb = Math.sin(c.b), sz = c.s * (1 + 0.6 * lvl + 0.25 * kick);
        const P = ([x, y, z]) => { const X = x * ca - y * sa, Y = x * sa + y * ca, Zz = z * cb - X * sb; return [c.x + (X * cb + z * sb) * sz + mid[0] * c.z, c.y + Y * sz + mid[1] * c.z, -c.z + Zz * sz]; };
        const top = P(c.top), bot = P(c.bot), belt = c.belt.map(P);
        const col = c.c ? A : B, al = (0.28 + 1.3 * lvl) * K.clamp((c.z - 0.25) * 2, 0, 1) * Math.exp(-c.z * 0.2);
        const put = (...q) => { q.forEach((x) => pen.add(x[0], x[1], x[2], 0.0022, col, al)); pen.cut(); };
        put(...belt, belt[0]);
        belt.forEach((b, j) => { put(top, b, bot); if (j % 2) put(b, belt[(j + 2) % belt.length]); });
        [top, bot, ...belt].forEach((x) => dots.add(x[0], x[1], x[2], 0.009, hot(col, 0.5), al * 1.6));
      }
      for (const s of sparks) {
        s.z -= dt * v * STEP;
        if (s.z < 0.15) s.z += 6;
        const len = 0.03 + 0.05 * v, al = (0.1 + 1.4 * music.high + 0.5 * kick) * s.k * Math.exp(-s.z * 0.25);
        pen.add(s.x, s.y, -s.z, 0.0016, s.k > 0.5 ? A : B, al);
        pen.add(s.x, s.y, -s.z - len, 0.0016, s.k > 0.5 ? A : B, al * 0.1);
        pen.cut();
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      pen.draw(cam, w, h);
      dots.draw(cam, w, h);
      post.end({ bloom: S.bloom * (1 + 0.6 * kick), fringe: S.fringe * (1 + 2 * kick), vignette: 0.55, time });
    };
  });
})();
