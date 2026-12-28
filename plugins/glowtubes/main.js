/* ==========================================================================
   ModMelo plugin: Glow Tubes
   Bundles of thin shining tubes that fly after a head one does not see, lit by
   coloured lamps that travel in them; their light falls on the wall behind. The
   music leads the head, and what it plays runs along the tubes from the head to
   the tail. The motif comes from "Tubes Cursor" by Kevin Levron
   (codepen.io/soju22/pen/qEbdVjK); none of its code is used, all here is
   ModMelo's own.
   With viz-kit/kit.js before it (WebGL 2). Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;
  const { clamp, TAU } = K;

  // ------------------------------------------------------------------ settings
  // t: the tubes, l: the lamps
  const PALETTES = {
    neon: { bg: '#07060a', t1: '#ff5cf0', t2: '#4fd02c', t3: '#6a55e6', l1: '#ff1489', l2: '#ff8b2b', l3: '#6dff52', l4: '#3f9fff' },
    ice: { bg: '#03080f', t1: '#bfe9ff', t2: '#2f8dff', t3: '#5af0e0', l1: '#2a6bff', l2: '#9be8ff', l3: '#19d3c5', l4: '#6f7bff' },
    fire: { bg: '#0c0403', t1: '#ff7a1e', t2: '#ffc34a', t3: '#e2281e', l1: '#ff4a10', l2: '#ffb52e', l3: '#ff1f3d', l4: '#ffd98a' },
    three: { bg: '#05060c', t1: '#ff3b50', t2: '#27c4ff', t3: '#ffcf3a', l1: '#ff3048', l2: '#1f9dff', l3: '#ffc02a', l4: '#ffffff' },
    chrome: { bg: '#0b0c10', t1: '#d5dae4', t2: '#8f98aa', t3: '#f2e6d4', l1: '#ffffff', l2: '#5c8dff', l3: '#ff9a5c', l4: '#c8d4ff' },
    violet: { bg: '#080312', t1: '#a34dff', t2: '#ff4fc3', t3: '#3f6bff', l1: '#7b2dff', l2: '#ff3fa8', l3: '#2f7dff', l4: '#ff8fe0' },
    jungle: { bg: '#030a06', t1: '#38e07a', t2: '#d8f04a', t3: '#12a89a', l1: '#1fff8a', l2: '#c8ff3a', l3: '#0fd0c0', l4: '#fff0a0' },
    rainbow: { bg: '#050508', t1: '#ff2f4f', t2: '#2fe06a', t3: '#3a6bff', l1: '#ff4a3a', l2: '#ffd23a', l3: '#2fe0b0', l4: '#9a4aff' }
  };
  const DEFAULTS = {
    variant: 'neon', palette: 'neon', reactivity: 1, punch: 1, bloom: 1.3,
    path: 'dance', bundles: 1, speed: 1.2, leap: 1, mouse: true,
    tubes: 60, thick: 0.6, long: 1.15, spread: 1, loose: 1, twist: 1, tremble: 1, mirror: 1,
    lamps: 1, shine: 0.5, metal: 0.7, flow: 0.4, wall: 1, distance: 1, loRes: false
  };
  for (const [k, v] of Object.entries(PALETTES.neon)) DEFAULTS[`c_${k}`] = v;
  const VARIANTS = {
    neon: {},
    ice: { palette: 'ice', path: 'wave', tubes: 90, thick: 0.45, spread: 1.5, loose: 1.5, long: 1.4, tremble: 1.6, bloom: 1.2 },
    fire: { palette: 'fire', path: 'orbit', tubes: 60, thick: 0.7, long: 1.1, leap: 1.5, shine: 0.8, tremble: 1.4, spread: 1.2, bloom: 1.2 },
    three: { palette: 'three', bundles: 3, tubes: 60, thick: 0.8, spread: 0.8, flow: 0 },
    chrome: { palette: 'chrome', path: 'eight', tubes: 14, thick: 3.2, spread: 1.7, loose: 0.7, twist: 1.6, tremble: 0.3, shine: 0.05, metal: 1, lamps: 1.5, bloom: 0.7, flow: 0 },
    kaleido: { palette: 'violet', path: 'dance', mirror: 6, tubes: 24, thick: 0.8, long: 0.9, speed: 0.8, lamps: 0.7, distance: 1.1 },
    braid: { palette: 'jungle', path: 'eight', tubes: 27, thick: 1.5, spread: 1.1, loose: 0.15, twist: 3, long: 1.5, tremble: 0.4, metal: 0.8, shine: 0.3 },
    rainbow: { palette: 'rainbow', path: 'orbit', bundles: 2, mirror: 2, tubes: 48, thick: 0.9, flow: 1.6, shine: 0.7, long: 1.3 }
  };
  const FIELDS = [
    K.heading('Movement', 'Pohyb'),
    {
      key: 'path', type: 'select', label: { en: 'Path', cs: 'Dráha' }, apply: () => ({ variant: 'custom' }),
      options: [
        { value: 'dance', label: { en: 'Dance: a leap on each beat', cs: 'Tanec: s úderem skok jinam' } },
        { value: 'eight', label: { en: 'Figure of eight', cs: 'Osmička' } },
        { value: 'orbit', label: { en: 'Circles', cs: 'Kroužení' } },
        { value: 'wave', label: { en: 'Side to side, as high as the notes', cs: 'Ze strany na stranu, výš s vyššími tóny' } }
      ]
    },
    K.range('bundles', 'Bundles', 'Svazky', 1, 3, 1, K.num, { hint: { en: 'Three: basses, middle and highs each lead one', cs: 'Tři: každý vede jiná část spektra: basy, středy a výšky' } }),
    K.range('mirror', 'Mirrored', 'Zrcadlení', 1, 8, 1, (v) => `${Math.round(v)}×`),
    K.range('speed', 'Speed', 'Rychlost', 0.2, 2, 0.05),
    K.range('leap', 'Leaps on the beat', 'Skoky na úder', 0, 2, 0.05),
    K.toggle('mouse', 'Follows the mouse when it moves', 'Letí za myší, když se hýbe'),
    K.heading('Tubes', 'Trubičky'),
    K.range('tubes', 'Number', 'Počet', 6, 120, 1, K.num),
    K.range('thick', 'Thickness', 'Tloušťka', 0.3, 5, 0.05),
    K.range('long', 'Length', 'Délka', 0.4, 2, 0.05),
    K.range('spread', 'Width of the bundle', 'Šířka svazku', 0.2, 3, 0.05),
    K.range('loose', 'Looseness', 'Rozevlátost', 0, 2, 0.05),
    K.range('twist', 'Twist', 'Zkroucení', 0, 4, 0.05),
    K.range('tremble', 'Trembling with the highs', 'Chvění s výškami', 0, 2, 0.05),
    K.heading('Light', 'Světlo'),
    K.range('lamps', 'Lamps', 'Lampy', 0, 2, 0.05),
    K.range('shine', 'Own light of the tubes', 'Vlastní svit trubiček', 0, 2, 0.05),
    K.range('metal', 'Metal', 'Kov', 0, 1, 0.05),
    K.range('flow', 'Colours running along', 'Barvy běžící po délce', 0, 2, 0.05),
    K.range('wall', 'Light on the wall', 'Světlo na stěně', 0, 2, 0.05),
    K.range('distance', 'Distance', 'Vzdálenost', 0.5, 2, 0.05)
  ];

  // ------------------------------------------------------------------ shaders
  const P = 56;            // points of a tube's spine, moved here
  const RINGS = P * 3;     // rings of the drawn tube, on a smooth curve through them
  const SIDES = 7;
  const MAX = 120;
  const LAMPS = 12;        // four in each bundle
  const WALL = -1.4;

  // a copy of the picture turned (and every other one flipped) round the middle
  const TURN = `
  vec3 turned(vec3 p, vec3 m) { p.x *= m.z; return vec3(p.x * m.x - p.y * m.y, p.x * m.y + p.y * m.x, p.z); }
  vec3 back(vec3 p, vec3 m) { return vec3((p.x * m.x + p.y * m.y) * m.z, p.y * m.x - p.x * m.y, p.z); }`;

  const TUBE_V = `precision highp sampler2D;
  layout(location = 0) in vec2 a_at; // ring, side
  uniform sampler2D u_spine; uniform mat4 u_vp; uniform vec3 u_eye, u_m;
  uniform float u_n, u_heads, u_thick, u_delay, u_px, u_scale, u_punch;
  ${K.HIST} ${TURN}
  out vec3 v_p, v_n; flat out float v_id; out float v_s, v_lvl, v_beat, v_dim;
  vec3 at(int i) { return texelFetch(u_spine, ivec2(clamp(i, 0, ${P - 1}), gl_InstanceID), 0).xyz; }
  void main() {
    float s = a_at.x / ${RINGS - 1}.0, f = s * ${P - 1}.0;
    int i = min(int(f), ${P - 2});
    float t = f - float(i);
    vec3 a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    vec3 k1 = c - a, k2 = 2.0 * a - 5.0 * b + 4.0 * c - d, k3 = 3.0 * (b - c) + d - a;
    vec3 p = b + 0.5 * t * (k1 + t * (k2 + t * k3)), way = k1 + t * (2.0 * k2 + 3.0 * t * k3);
    way = normalize(way + vec3(1e-5, 2e-5, 1e-5));
    // each tube listens to one band; what it heard a while ago is further from the head
    float id = float(gl_InstanceID), x = fract((id + 0.5) * 0.61803);
    float per = 1.0 / u_heads, who = mod(id, u_heads);
    vec4 h = hist(u_heads > 1.5 ? (who + x) * per : x, s * u_delay);
    v_lvl = h.r; v_beat = h.g * u_punch;
    vec3 eye = back(u_eye, u_m), to = eye - p;
    float dist = length(to);
    float r = 0.0125 * u_thick * (0.65 + 0.7 * fract(id * 0.7549)) * (0.6 + 1.0 * v_lvl + 0.55 * v_beat);
    r *= sqrt(clamp(s * 40.0, 0.0, 1.0)) * pow(1.0 - s, 0.55);
    // never thinner than a pixel; then it shines less instead
    float least = u_px * dist / u_scale;
    v_dim = clamp(r / least, 0.0, 1.0);
    if (r > 0.0) r = max(r, least);
    vec3 n1 = normalize(cross(way, to) + vec3(0.0, 1e-5, 0.0)), n2 = cross(n1, way);
    float g = a_at.y * ${(TAU / SIDES).toFixed(6)};
    v_n = n1 * cos(g) + n2 * sin(g);
    v_p = p + v_n * r;
    v_id = id; v_s = s;
    gl_Position = u_vp * vec4(turned(v_p, u_m), 1.0);
  }`;
  const TUBE_F = `in vec3 v_p, v_n; flat in float v_id; in float v_s, v_lvl, v_beat, v_dim; out vec4 o;
  uniform vec3 u_eye, u_m, u_t1, u_t2, u_t3, u_bg, u_lamp[${LAMPS}], u_light[${LAMPS}];
  uniform float u_heads, u_shine, u_metal, u_flow, u_time;
  ${TURN}
  vec3 paint(float x) { x = fract(x) * 3.0; return x < 1.0 ? mix(u_t1, u_t2, smoothstep(0.0, 1.0, x)) : x < 2.0 ? mix(u_t2, u_t3, smoothstep(0.0, 1.0, x - 1.0)) : mix(u_t3, u_t1, smoothstep(0.0, 1.0, x - 2.0)); }
  void main() {
    vec3 N = normalize(v_n), V = normalize(back(u_eye, u_m) - v_p);
    float who = mod(v_id, u_heads);
    // one bundle wears all three colours, of more each has its own
    float x = u_heads > 1.5 ? (who + 0.12 * sin(v_id * 2.4)) / 3.0 : floor(mod(v_id, 3.0)) / 3.0;
    vec3 own = paint(x + 1.0 + u_flow * (v_s * 0.8 - u_time * 0.12));
    float edge = pow(1.0 - max(dot(N, V), 0.0), 3.0), gloss = mix(28.0, 90.0, u_metal);
    vec3 c = own * u_bg * 0.6;
    for (int i = 0; i < ${LAMPS}; i++) {
      if (float(i) >= u_heads * 4.0) break;
      vec3 L = u_lamp[i] - v_p; float q = dot(L, L); L /= sqrt(q + 1e-4);
      vec3 l = u_light[i] / (0.1 + q * 1.6);
      float spec = pow(max(dot(N, normalize(L + V)), 0.0), gloss) * gloss * 0.05;
      float wrap = max(dot(N, L) * 0.7 + 0.3, 0.0);
      c += l * (own * wrap * mix(0.5, 0.16, u_metal) + mix(vec3(0.5), own * 0.85 + 0.12, u_metal) * (spec + edge * 0.5 * wrap));
    }
    // its own light: the music on its way to the tail
    float glow = 0.12 + 1.9 * v_lvl * v_lvl + 1.5 * v_beat * v_beat + 0.7 * exp(-v_s * 14.0);
    c += own * u_shine * glow * (0.7 + 0.6 * max(dot(N, V), 0.0));
    o = vec4(c * v_dim * (1.0 - 0.75 * v_s), 1.0);
  }`;

  // the wall behind, lit by the lamps; small, as it is soft anyway
  const WALL_F = `in vec2 v_uv; out vec4 o; ${K.RAY} ${TURN}
  uniform vec3 u_bg, u_ms[8], u_lamp[${LAMPS}], u_light[${LAMPS}]; uniform float u_heads, u_copies, u_wall;
  void main() {
    vec3 d = ray(v_uv), p = u_eye + d * ((${WALL.toFixed(1)} - u_eye.z) / min(d.z, -0.05)), c = vec3(0.0);
    for (int m = 0; m < 8; m++) {
      if (float(m) >= u_copies) break;
      vec3 q = back(p, u_ms[m]);
      for (int i = 0; i < ${LAMPS}; i++) {
        if (float(i) >= u_heads * 4.0) break;
        vec3 l = u_lamp[i] - q; float r = dot(l, l);
        c += u_light[i] * max(l.z, 0.3) / (r * r + 1.0);
      }
    }
    o = vec4(u_bg + c * u_wall * 0.3, 1.0);
  }`;
  const SHOW_F = 'in vec2 v_uv; out vec4 o; uniform sampler2D u_t; void main() { o = vec4(texture(u_t, v_uv).rgb, 1.0); }';

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { neon: ['Neon', 'Neon'], ice: ['Ice threads', 'Ledová vlákna'], fire: ['Ring of fire', 'Ohnivý kruh'], three: ['Three bundles', 'Tři svazky'], chrome: ['Chrome', 'Chrom'], kaleido: ['Kaleidoscope', 'Kaleidoskop'], braid: ['Green braid', 'Zelený cop'], rainbow: ['Rainbow pair', 'Duhový pár'] },
    paletteNames: { neon: ['Neon', 'Neon'], ice: ['Ice', 'Led'], fire: ['Fire', 'Oheň'], three: ['Red, blue, yellow', 'Červená, modrá, žlutá'], chrome: ['Chrome', 'Chrom'], violet: ['Violet', 'Fialová'], jungle: ['Jungle', 'Džungle'], rainbow: ['Rainbow', 'Duha'] },
    colours: { bg: ['Wall', 'Stěna'], t1: ['Tubes 1', 'Trubičky 1'], t2: ['Tubes 2', 'Trubičky 2'], t3: ['Tubes 3', 'Trubičky 3'], l1: ['Lamp 1', 'Lampa 1'], l2: ['Lamp 2', 'Lampa 2'], l3: ['Lamp 3', 'Lampa 3'], l4: ['Lamp 4', 'Lampa 4'] }
  }, ({ gl, music, post }) => {
    const tube = K.program(gl, TUBE_V, TUBE_F), wall = K.program(gl, null, WALL_F), show = K.program(gl, null, SHOW_F);

    // ---- one tube of rings, drawn as many times as there are tubes
    const at = new Float32Array(RINGS * SIDES * 2), idx = new Uint16Array((RINGS - 1) * SIDES * 6);
    for (let r = 0, n = 0; r < RINGS; r++) for (let s = 0; s < SIDES; s++) {
      at.set([r, s], (r * SIDES + s) * 2);
      if (r === RINGS - 1) continue;
      const a = r * SIDES + s, b = r * SIDES + ((s + 1) % SIDES);
      idx.set([a, b, a + SIDES, b, b + SIDES, a + SIDES], n);
      n += 6;
    }
    const shape = K.mesh(gl, [{ data: at, sizes: [2] }]);
    gl.bindVertexArray(shape.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    // ---- the spines: a row of points for each tube
    const spine = new Float32Array(MAX * P * 4), tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, P, MAX, 0, gl.RGBA, gl.FLOAT, spine);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);

    // ---- the mouse over the picture, -1..1; forgotten a moment after it stops
    const mouse = { x: 0, y: 0, seen: -9, pull: 0 };
    let clock = 0;
    gl.canvas.addEventListener('pointermove', (e) => {
      const b = gl.canvas.getBoundingClientRect();
      mouse.x = ((e.clientX - b.left) / b.width) * 2 - 1;
      mouse.y = 1 - ((e.clientY - b.top) / b.height) * 2;
      mouse.seen = clock;
    });

    // ---- the heads
    const rnd = K.random(2718);
    const each = Array.from({ length: MAX }, () => ({ a: rnd() * TAU, r: Math.sqrt(rnd()), lag: rnd() * 2 - 1, f: 7 + rnd() * 9, p: rnd() * TAU }));
    const heads = [0, 1, 2].map((i) => ({ x: [0, 0, 0], v: [0, 0, 0], a: i * 2.4, phase: (i * TAU) / 3, goal: [0, 0, 0], lvl: 0, mean: 0.2, kick: 0, wait: 0, tone: 0.5 }));
    const lamp = new Float32Array(LAMPS * 3), light = new Float32Array(LAMPS * 3);
    let calm = 1, push = 0, spin = 0, flow = 0, fresh = true, small = null, born = 0, was = 0;

    return ({ S, pal, dt, time, w, h, aspect, beat, snap, hist }) => {
      clock = time;
      const n = clamp(Math.round(S.bundles), 1, 3), count = clamp(Math.round(S.tubes), n, MAX), copies = clamp(Math.round(S.mirror), 1, 8);
      const ease = (k) => 1 - Math.exp(-dt * k);
      const still = music.level < 0.012;
      calm += ((still ? 1 : 0) - calm) * ease(still ? 1.2 : 6);
      push += (beat - push) * ease(40);
      flow += dt * (0.5 + 2 * music.level);

      // ---- the camera sways a little, a beat pulls it closer
      const far = 5 * S.distance * (1 - 0.03 * push);
      const cam = K.camera({ eye: [Math.sin(time * 0.17) * 0.5, Math.sin(time * 0.23) * 0.25, far], target: [0, 0, 0], fov: 42, aspect, fit: 1.2, wide: 0.6 });
      // the room for the heads: the picture at the middle; mirrored, the nearest slice of it
      const high = cam.tan * far, wide = high * aspect;
      const X = copies > 2 ? Math.min(wide, high) * 0.75 : wide * 0.76, Y = copies > 2 ? X : high * 0.76;

      mouse.pull += ((S.mouse && time - mouse.seen < 1.6 ? 1 : 0) - mouse.pull) * ease(5);

      // ---- the heads fly
      heads.forEach((b, i) => {
        if (i >= n) return;
        const from = i / n, size = 1 / n;
        let s = 0, m = 0, all = 0;
        for (let j = 0; j < 14; j++) { const v = music.get(from + ((j + 0.5) / 14) * size); s += v / 14; m += v * j; all += v; }
        b.tone += ((all > 0.05 ? m / all / 13 : 0.5) - b.tone) * ease(9);
        b.lvl += (s - b.lvl) * ease(s > b.lvl ? 28 : 6);
        b.wait -= dt;
        const own = i === 0 ? beat > 0.9 * S.punch && beat > 0 : (i === 2 && snap > 0.9 * S.punch && snap > 0) || s > b.mean * 1.18 + 0.03;
        b.mean += (s - b.mean) * ease(1.8);
        if (own && b.wait < 0 && !still) {
          b.wait = 0.24;
          b.kick = 1;
          b.a += (1.7 + rnd() * 1.6) * (rnd() < 0.3 ? -1 : 1);
          const r = 0.35 + 0.65 * rnd();
          b.goal = [Math.cos(b.a) * r, Math.sin(b.a) * r, (rnd() - 0.5) * 1.6];
        }
        b.kick *= Math.exp(-dt * 6);
        b.phase += dt * S.speed * (0.9 + 2.3 * b.lvl + 2.6 * b.kick * S.leap) * (1 - 0.45 * calm);
        const f = b.phase, loud = 0.72 + 0.35 * b.lvl;
        let x, y, z;
        if (S.path === 'eight') {
          x = Math.sin(f) * loud * 1.05; y = Math.sin(f * 2) * 0.72 * loud; z = Math.cos(f) * 0.9;
        } else if (S.path === 'orbit') {
          const r = 0.62 + 0.45 * b.lvl + 0.2 * b.kick * S.leap;
          x = Math.cos(f * 1.35) * r; y = Math.sin(f * 1.35) * r; z = Math.sin(f * 0.8 + i) * 0.8;
        } else if (S.path === 'wave') {
          x = Math.sin(f * 0.8) * 1.12; y = (b.tone - 0.42) * 2.6 * (1 - calm) + 0.38 * Math.sin(f * 2.7); z = Math.cos(f * 0.8) * 0.8;
        } else {
          const k = Math.min(1.2, S.leap) * (1 - calm), q = 0.8 - 0.2 * k;
          x = Math.cos(f * 1.25) * q + b.goal[0] * 1.05 * k; y = Math.sin(f * 1.6 + i) * q + b.goal[1] * 0.95 * k; z = Math.sin(f * 0.9) * 0.6 + b.goal[2] * 0.5 * k;
        }
        const pull = mouse.pull * (i ? 0.75 : 1);
        x = x * X * (1 - pull) + mouse.x * wide * pull + pull * 0.2 * Math.cos(f * 2 + i * 2);
        y = y * Y * (1 - pull) + mouse.y * high * pull + pull * 0.2 * Math.sin(f * 2 + i * 2);
        z *= 1 - pull;
        // on a spring, so a leap starts at once and lands softly
        const stiff = 60 + 60 * b.lvl, soft = 2 * Math.sqrt(stiff) * 0.8, steps = Math.ceil(dt / 0.012), q = dt / steps;
        [x, y, z].forEach((g, j) => {
          if (fresh) b.x[j] = g;
          for (let k = 0; k < steps; k++) { b.v[j] += ((g - b.x[j]) * stiff - b.v[j] * soft) * q; b.x[j] += b.v[j] * q; }
        });
      });

      // ---- each point goes after the one before it, each tube a little faster or slower
      if (n !== was) { was = n; born = 0; } // the bundles are dealt anew
      const delay = 1.15 * S.long;
      spin += dt * S.twist * (1.3 + 2.6 * music.mid) * (1 - 0.6 * calm);
      const steps = Math.ceil(dt / 0.009), q = dt / steps;
      for (let i = 0; i < count; i++) {
        const e = each[i], b = heads[i % n], o = i * P * 4;
        const lvl = music.get(((i + 0.5) * 0.61803) % 1);
        const r = S.spread * e.r * (0.12 + 0.2 * b.lvl + 0.3 * b.kick * S.punch), a = e.a + spin * (0.75 + 0.5 * e.r);
        const shake = S.tremble * 0.16 * lvl * music.high;
        const gx = b.x[0] + Math.cos(a) * r + Math.sin(time * e.f * 2.1 + e.p) * shake;
        const gy = b.x[1] + Math.sin(a) * r + Math.cos(time * e.f * 2.7 + e.p) * shake;
        const gz = b.x[2] + Math.sin(a * 0.7 + e.p) * r;
        if (i >= born) for (let j = 0; j < P; j++) { spine[o + j * 4] = gx; spine[o + j * 4 + 1] = gy; spine[o + j * 4 + 2] = gz; }
        const k = 1 - Math.exp((-q * P) / (delay * (1 + 0.38 * S.loose * e.lag)));
        const hx = spine[o], hy = spine[o + 1], hz = spine[o + 2];
        for (let t = 1; t <= steps; t++) {
          for (let j = o + (P - 1) * 4; j > o; j -= 4) {
            spine[j] += (spine[j - 4] - spine[j]) * k;
            spine[j + 1] += (spine[j - 3] - spine[j + 1]) * k;
            spine[j + 2] += (spine[j - 2] - spine[j + 2]) * k;
          }
          const u = t / steps;
          spine[o] = hx + (gx - hx) * u; spine[o + 1] = hy + (gy - hy) * u; spine[o + 2] = hz + (gz - hz) * u;
        }
      }
      born = count;
      fresh = false;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, P, count, gl.RGBA, gl.FLOAT, spine);

      // ---- the lamps, spread along each bundle and going round it
      const cols = [pal.l1, pal.l2, pal.l3, pal.l4];
      for (let i = 0; i < n * 4; i++) {
        const b = Math.floor(i / 4), l = i % 4, j = Math.round((0.03 + 0.25 * l) * (P - 1));
        let x = 0, y = 0, z = 0, m = 0;
        for (let t = b; t < count && m < 8; t += n, m++) { const o = (t * P + j) * 4; x += spine[o]; y += spine[o + 1]; z += spine[o + 2]; }
        const a = time * 1.7 + l * 1.9 + b, r = 0.24 + 0.12 * S.spread;
        lamp.set([x / m + Math.cos(a) * r, y / m + Math.sin(a) * r, z / m + 0.3], i * 3);
        // of one bundle each lamp has its own bands; of more, each bundle has its colour
        const lvl = n > 1 ? heads[b].lvl * (1 - 0.15 * l) : music.get(0.06 + l * 0.27);
        const on = S.lamps * (0.1 + 0.12 * (1 - calm) + 1.1 * lvl * lvl + 0.35 * lvl + 0.7 * push * (l === 0 ? 1 : 0.35)) * (n > 1 ? 0.8 : 1);
        light.set((n > 1 ? cols[b] : cols[l]).map((c) => c * on), i * 3);
      }

      // ---- draw
      const turns = Array.from({ length: copies }, (_, m) => {
        const flip = copies > 1 && m % 2 ? -1 : 1, a = copies === 2 ? 0 : (m * TAU) / copies;
        return [Math.cos(a), Math.sin(a), flip];
      });
      const all = { ...hist, ...K.camUniforms(cam), u_heads: n, u_lamp: lamp, u_light: light, u_bg: pal.bg };
      const sw = Math.max(8, Math.round(w / 8)), sh = Math.max(8, Math.round(h / 8));
      if (!small || small.w !== sw || small.h !== sh) { if (small) small.free(); small = K.target(gl, sw, sh); }
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      small.bind();
      const ms = new Float32Array(24);
      turns.forEach((m, i) => ms.set(m, i * 3));
      wall.use({ ...all, u_ms: ms, u_copies: copies, u_wall: S.wall / Math.sqrt(copies) });
      post.quad();

      post.begin();
      gl.depthMask(false);
      show.use({ u_t: [0, small.tex] });
      post.quad();
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      for (const m of turns) {
        tube.use({ ...all, u_m: m, u_spine: [0, tex], u_t1: pal.t1, u_t2: pal.t2, u_t3: pal.t3, u_n: count, u_thick: S.thick, u_delay: delay, u_px: 0.7, u_scale: (h / 2) / cam.tan, u_punch: S.punch, u_shine: S.shine, u_metal: S.metal, u_flow: S.flow, u_time: flow });
        gl.bindVertexArray(shape.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0, count);
      }
      gl.disable(gl.DEPTH_TEST);
      post.end({ bloom: S.bloom * (1 + 0.5 * push), fringe: 0.4 * push, vignette: 0.55, exposure: 1.1, time });
    };
  });
})();
