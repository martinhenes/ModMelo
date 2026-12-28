/* ==========================================================================
   ModMelo plugin: Orbit EQ
   A spectrum of metal bars lit from inside, standing in a circle among
   graphite rings with LED strips, over a dark glossy floor (WebGL 2).
   With viz-kit/kit.js before it. Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;

  const PALETTES = {
    obsidian: { bg: '#141b22', metal: '#34363a', outer: '#38c8f0', inner: '#ff7a14' },
    studio: { bg: '#1a1c20', metal: '#404348', outer: '#cfe0ff', inner: '#ff5a2c' },
    emerald: { bg: '#0e1c18', metal: '#2a3630', outer: '#1cf0a0', inner: '#ffc030' },
    synth: { bg: '#1a1026', metal: '#352e44', outer: '#28d8ff', inner: '#ff34c8' },
    gold: { bg: '#1c150e', metal: '#3e342a', outer: '#ffd070', inner: '#ff6a18' },
    ice: { bg: '#0e1826', metal: '#303c4a', outer: '#70e0ff', inner: '#4878ff' }
  };
  const DEFAULTS = {
    variant: 'obsidian', palette: 'obsidian', reactivity: 1, punch: 1, bloom: 1,
    c_bg: '#141b22', c_metal: '#34363a', c_outer: '#38c8f0', c_inner: '#ff7a14',
    bars: 72, barHeight: 1, mirror: true, spin: 1, leds: 1, reflection: 1, spotlight: 1,
    tilt: 33, roll: 9, distance: 0.88, loRes: false
  };
  const VARIANTS = {
    obsidian: {},
    studio: { palette: 'studio', bars: 88, barHeight: 1.1, spotlight: 1.5, tilt: 34, roll: -8 },
    emerald: { palette: 'emerald', bars: 56, barHeight: 1.2, spin: 1.5, tilt: 40, roll: -12, distance: 0.96 },
    synth: { palette: 'synth', barHeight: 1.3, leds: 1.35, bloom: 1.3, spin: -1.3, tilt: 32 },
    gold: { palette: 'gold', bars: 64, spin: 0.6, tilt: 28, roll: 5, distance: 0.9 },
    top: { palette: 'ice', bars: 96, tilt: 66, roll: 0, barHeight: 1.2, distance: 1.12 }
  };

  const BAR_R = 1.72, FLOOR = -0.55;
  // r, half width, height, from, to (turns), LED: 0 none / 1 outer colour / 2 inner colour,
  // its side (1 outside, -1 inside), speed of turning, band 0..1, height over the floor
  const RINGS = [
    [0.6, 0.12, 0.13, 0, 1, 2, 1, 0, 0.02, 0],
    [0.92, 0.035, 0.07, 0.02, 0.3, 0, 1, 0.12, 0.2, 0],
    [0.92, 0.035, 0.07, 0.52, 0.78, 0, 1, 0.12, 0.25, 0],
    [1.2, 0.05, 0.08, 0.1, 0.72, 0, 1, -0.08, 0.3, 0],
    [1.47, 0.03, 0.06, 0.32, 0.6, 2, 1, 0.1, 0.35, 0],
    [2.08, 0.055, 0.1, 0.04, 0.4, 2, 1, -0.07, 0.15, 0.02],
    [2.08, 0.055, 0.1, 0.55, 0.86, 2, 1, -0.07, 0.4, 0.02],
    [2.32, 0.05, 0.09, 0, 1, 2, -1, 0, 0.1, 0],
    [2.56, 0.07, 0.11, 0, 1, 1, 1, 0, 0.06, -0.03],
    [2.84, 0.05, 0.09, 0.68, 0.93, 2, 1, 0.06, 0.5, 0.05],
    [2.84, 0.02, 0.05, 0.25, 0.42, 1, 1, 0.06, 0.7, 0.05],
    [3.2, 0.12, 0.12, 0.05, 0.36, 1, 1, 0.045, 0.03, 0],
    [3.2, 0.12, 0.12, 0.44, 0.62, 1, 1, 0.045, 0.6, 0],
    [3.2, 0.12, 0.12, 0.7, 0.97, 1, 1, 0.045, 0.8, 0]
  ];

  // a bent beam with bevelled edges and round ends: position, normal, (LED height, side)
  function ringMesh([r, hw, h, from, to, , side]) {
    const open = to - from < 1;
    const b = Math.min(0.018, hw * 0.4);
    // the outline of the cut: across (-1..1 of the width, minus the bevel), height, normal
    const cut = [[-1, 0, 0, -1, 0], [-1, 0, 0, -0, -1], [-1, 0, h - b, 0, -1], [-1, 1, h, 0.7, -0.7], [-1, 1, h, 1, 0], [1, 1, h, 1, 0], [1, 1, h, 0.7, 0.7], [1, 0, h - b, 0, 1], [1, 0, 0, 0, 1], [1, 0, 0, -1, 0], [-1, 0, 0, -1, 0]];
    const rows = [];
    const caps = open ? 8 : 0, n = Math.max(12, Math.round((to - from) * r * 90));
    const a0 = from * K.TAU, a1 = to * K.TAU, capA = hw / r;
    for (let i = 0; i <= caps; i++) if (open) { const f = (1 - i / caps) * Math.PI / 2; rows.push([a0 + capA * (1 - Math.sin(f)), Math.cos(f), -Math.sin(f)]); }
    for (let i = 0; i <= n; i++) rows.push([a0 + (open ? capA : 0) + (a1 - a0 - (open ? 2 * capA : 0)) * (i / n), 1, 0]);
    for (let i = 0; i <= caps; i++) if (open) { const f = (i / caps) * Math.PI / 2; rows.push([a1 - capA * (1 - Math.sin(f)), Math.cos(f), Math.sin(f)]); }
    const at = ([a, w, t], [s, bev, y, ny, nx]) => {
      const c = Math.cos(a), z = Math.sin(a), R = r + s * Math.max(0, hw * w - bev * b);
      const k = nx * w, tt = Math.abs(nx) * t;
      return [R * c, y, R * z, k * c - tt * z, ny, k * z + tt * c, y, Math.abs(nx) === 1 ? (Math.abs(t) > 0.02 ? 1 : (s === side ? 1 : 0)) : 0, (a - a0) / (a1 - a0)];
    };
    const v = [];
    for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < cut.length; j++) {
      const A = at(rows[i], cut[j]), B = at(rows[i + 1], cut[j]), C = at(rows[i], cut[j + 1]), D = at(rows[i + 1], cut[j + 1]);
      v.push(...A, ...B, ...C, ...C, ...B, ...D);
    }
    return new Float32Array(v);
  }
  // a box -1..1 across, 0..1 up, with the normals of its faces and a place on the face
  function boxMesh() {
    const v = [];
    const face = (o, a, b, n) => { const p = (s, t) => [o[0] + a[0] * s + b[0] * t, o[1] + a[1] * s + b[1] * t, o[2] + a[2] * s + b[2] * t, ...n, s, t]; v.push(...p(-1, 0), ...p(1, 0), ...p(-1, 1), ...p(-1, 1), ...p(1, 0), ...p(1, 1)); };
    face([0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
    face([0, 0, -1], [1, 0, 0], [0, 1, 0], [0, 0, -1]);
    face([1, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0]);
    face([-1, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    face([0, 1, -1], [1, 0, 0], [0, 0, 2], [0, 1, 0]);
    return new Float32Array(v);
  }

  const LIGHT = `${K.NOISE}
  uniform vec3 u_metal, u_outer, u_inner, u_bg;
  uniform float u_spot, u_level, u_beat, u_leds, u_out, u_time;
  // what the lit strips throw around them, as light from the nearest point of their circles
  vec3 strip(vec3 P, vec3 N, vec3 V, float r, float y, float k) {
    vec2 q = normalize(P.xz + 1e-4) * r;
    vec3 L = vec3(q.x, y, q.y) - P; float d = length(L); L /= d;
    float dif = max(dot(N, L) * 0.7 + 0.3, 0.0), sp = pow(max(dot(N, normalize(L + V)), 0.0), 30.0) * 1.5;
    return vec3((dif + sp) / (1.0 + k * d * d));
  }
  vec3 lit(vec3 P, vec3 N, vec3 V, float rough) {
    vec3 R = reflect(-V, N);
    vec3 key = normalize(vec3(-0.25, 1.0, -0.35));
    float grain = 0.3 + noise(P.xz * 60.0) * 0.15 + fbm(P.xz * 5.0) * 0.4;
    float f = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 c = u_metal * (0.08 + 0.42 * max(dot(N, key), 0.0) * (0.6 + 0.8 * grain)) * u_spot;
    c += vec3(0.75, 0.88, 1.0) * (pow(max(dot(R, key), 0.0), rough) * 0.12 + f * 0.1) * u_spot * (0.6 + 0.6 * grain);
    c += u_inner * u_metal * strip(P, N, V, ${BAR_R}, 0.25, 5.0) * (0.4 + 3.2 * u_level + 1.2 * u_beat) * u_leds;
    c += u_outer * u_metal * (strip(P, N, V, 3.34, 0.0, 14.0) + strip(P, N, V, 2.64, 0.0, 14.0)) * (0.8 + 3.5 * u_out) * u_leds;
    return c;
  }`;
  const VS_MIR = `uniform mat4 u_vp; uniform float u_mir;
  vec4 put(vec3 P) { return u_vp * vec4(P.x, u_mir > 0.5 ? ${(2 * FLOOR).toFixed(3)} - P.y : P.y, P.z, 1.0); }`;

  const FIELDS = [
    K.heading('Bars', 'Sloupce'),
    K.range('bars', 'Number of bars', 'Počet sloupců', 32, 120, 4, K.num),
    K.range('barHeight', 'Height', 'Výška', 0.4, 2, 0.05),
    K.toggle('mirror', 'Mirror the spectrum', 'Zrcadlit spektrum'),
    K.heading('Rings and light', 'Prstence a světlo'),
    K.range('spin', 'Turning', 'Otáčení', -3, 3, 0.1),
    K.range('leds', 'LED strips', 'LED pásky', 0.2, 2, 0.05),
    K.range('spotlight', 'Spotlight', 'Reflektor', 0, 2, 0.05),
    K.range('reflection', 'Reflection in the floor', 'Odraz v podlaze', 0, 2, 0.05),
    K.heading('Camera', 'Kamera'),
    K.range('tilt', 'Height above the rings', 'Výška nad prstenci', 15, 85, 1, (v) => `${Math.round(v)}°`),
    K.range('roll', 'Tilt', 'Náklon', -25, 25, 1, (v) => `${Math.round(v)}°`),
    K.range('distance', 'Distance', 'Vzdálenost', 0.6, 1.6, 0.05)
  ];

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { obsidian: ['Obsidian cyan & amber', 'Obsidián, azurová a jantar'], studio: ['Silver studio', 'Stříbrné studio'], emerald: ['Emerald & gold', 'Smaragd a zlato'], synth: ['Synthwave', 'Synthwave'], gold: ['Warm gold', 'Teplé zlato'], top: ['High orbit ice', 'Led z výšky'] },
    paletteNames: { obsidian: ['Cyan & amber', 'Azurová a jantar'], studio: ['Silver & red', 'Stříbrná a červená'], emerald: ['Emerald & gold', 'Smaragd a zlato'], synth: ['Cyan & magenta', 'Azurová a purpurová'], gold: ['Gold', 'Zlatá'], ice: ['Ice', 'Led'] },
    colours: { outer: ['Outer strips', 'Vnější pásky'], inner: ['Bars and inner strips', 'Sloupce a vnitřní pásky'], metal: ['Metal', 'Kov'], bg: ['Background', 'Pozadí'] }
  }, ({ gl, music, post }) => {
    const rings = RINGS.map((d) => { const data = ringMesh(d); return { d, count: data.length / 9, angle: 0, lift: 0, mesh: K.mesh(gl, [{ data, sizes: [3, 3, 3] }]) }; });
    const MAX = 120;
    const inst = new Float32Array(MAX * 4);
    const bars = K.mesh(gl, [{ data: boxMesh(), sizes: [3, 3, 2] }, { data: inst, sizes: [4], each: 1, usage: gl.DYNAMIC_DRAW }]);
    // the rail the bars stand on, in three pieces
    const rails = [[0.02, 0.3], [0.335, 0.66], [0.7, 0.985]].map(([a, b]) => { const d = [BAR_R, 0.115, 0.07, a, b, 0, 1]; const data = ringMesh(d); return { count: data.length / 9, mesh: K.mesh(gl, [{ data, sizes: [3, 3, 3] }]) }; });
    const pRing = K.program(gl, `layout(location=0) in vec3 a_p; layout(location=1) in vec3 a_n; layout(location=2) in vec3 a_l;
    ${VS_MIR} uniform float u_angle, u_lift; out vec3 v_p, v_n, v_l;
    void main() {
      float c = cos(u_angle), s = sin(u_angle); mat3 R = mat3(c, 0, s, 0, 1, 0, -s, 0, c);
      v_p = R * a_p + vec3(0, u_lift, 0); v_n = R * a_n; v_l = a_l; gl_Position = put(v_p);
    }`, `in vec3 v_p, v_n, v_l; out vec4 o; uniform vec3 u_eye, u_led; uniform float u_band; ${LIGHT} ${K.HIST}
    void main() {
      vec3 N = normalize(v_n), V = normalize(u_eye - v_p);
      vec3 c = lit(v_p, N, V, 26.0);
      // the music runs along the strip from its middle to both ends
      float age = abs(v_l.z - 0.5) * 0.7;
      vec4 h = hist(u_band, age);
      float on = 0.22 + 1.5 * h.x * h.x + 0.9 * h.y * h.y;
      float line = smoothstep(0.012, 0.018, v_l.x) * smoothstep(0.05, 0.043, v_l.x) * step(0.5, v_l.y);
      float near = exp(-abs(v_l.x - 0.03) * 26.0) * step(0.5, v_l.y);
      c += u_led * u_leds * on * (line * 7.0 + near * 0.35);
      o = vec4(c, 1.0);
    }`);
    const pBar = K.program(gl, `layout(location=0) in vec3 a_p; layout(location=1) in vec3 a_n; layout(location=2) in vec2 a_f; layout(location=3) in vec4 a_i;
    ${VS_MIR} uniform vec2 u_size; out vec3 v_p, v_n; out vec4 v_f; out float v_on;
    void main() {
      float c = cos(a_i.x), s = sin(a_i.x);
      vec3 q = vec3(a_p.x * u_size.x, 0.07 + a_p.y * a_i.y, a_p.z * u_size.y);
      mat3 R = mat3(-s, 0, c, 0, 1, 0, c, 0, s); // x along the circle, z outwards
      v_p = R * q + vec3(c, 0, s) * ${BAR_R}; v_n = R * a_n;
      v_f = vec4(a_f.x, a_f.y * a_i.y, a_i.y, abs(a_n.z)); v_on = a_i.z; gl_Position = put(v_p);
    }`, `in vec3 v_p, v_n; in vec4 v_f; in float v_on; out vec4 o; uniform vec3 u_eye; ${LIGHT}
    void main() {
      vec3 N = normalize(v_n), V = normalize(u_eye - v_p);
      vec3 c = lit(v_p, N, V, 14.0);
      float x = abs(v_f.x), aa = fwidth(v_f.x) * 1.2;
      float edge = min(v_f.y - 0.03, v_f.z - 0.075 - v_f.y);
      float slot = v_f.w * smoothstep(0.52 + aa, 0.52 - aa, x) * smoothstep(0.0, 0.012, edge);
      float up = v_f.y / max(v_f.z, 0.01);
      vec3 hot = mix(u_inner, vec3(1.0, 0.8, 0.5) * max(max(u_inner.r, u_inner.g), u_inner.b), (0.05 + 0.16 * v_on) * exp(-x * x * 6.0));
      hot *= 0.55 + 0.75 * exp(-x * x * 5.0);
      c = mix(c, hot * (0.3 + 2.3 * v_on * v_on + 0.5 * v_on) * mix(1.15, 0.5, up) * u_leds, slot);
      c += u_inner * 0.25 * v_on * exp(-max(x - 0.6, 0.0) * 9.0) * v_f.w * (1.0 - slot);
      c += vec3(0.7, 0.85, 1.0) * smoothstep(0.06, 0.0, v_f.z - v_f.y) * 0.05 * u_spot;
      o = vec4(c, 1.0);
    }`);
    const pBack = K.program(gl, null, `in vec2 v_uv; out vec4 o; uniform float u_aspect; ${K.RAY} ${LIGHT}
    uniform sampler2D u_ref; uniform float u_refl, u_wave;
    void main() {
      vec3 d = ray(v_uv);
      vec2 p = (v_uv - 0.5) * vec2(u_aspect, 1.0);
      float cone = exp(-pow(p.x / (0.2 + 0.55 * (0.5 - p.y)), 2.0)) * smoothstep(-0.35, 0.6, p.y);
      float haze = fbm(p * 2.6 + vec2(u_time * 0.03, -u_time * 0.02));
      vec3 c = u_bg * (0.2 + (0.9 * cone + 0.1) * (0.25 + haze) * 2.6 * u_spot);
      if (d.y < -0.01) {
        float t = (${FLOOR.toFixed(2)} - u_eye.y) / d.y; vec3 P = u_eye + d * t; float r = length(P.xz);
        // rings of ripples in the floor, pushed by the beat
        float w = sin(r * 13.0 - u_time * 2.0) * 0.004 + sin(r * 7.0 - u_time * 5.0) * 0.012 * u_wave * exp(-abs(r - 2.6) * 0.5);
        vec2 dir = normalize(P.xz) * w;
        vec3 ref = textureLod(u_ref, v_uv + dir, 2.6).rgb * 0.5 + textureLod(u_ref, v_uv + dir * 2.0, 4.2).rgb * 0.5;
        vec3 fl = u_bg * (0.12 + 0.9 * u_spot * exp(-r * r * 0.05)) * (0.7 + 0.4 * fbm(P.xz * 1.5));
        vec3 V = -d;
        fl += u_inner * strip(P, vec3(0, 1, 0), V, ${BAR_R}, 0.2, 3.0) * (0.02 + 0.22 * u_level + 0.08 * u_beat) * 0.5 * u_leds;
        fl += u_outer * strip(P, vec3(0, 1, 0), V, 3.3, 0.0, 5.0) * (0.02 + 0.14 * u_out + 0.08 * u_beat) * 0.45 * u_leds;
        fl += ref * 0.3 * u_refl;
        c = mix(c, fl, exp(-max(r - 3.0, 0.0) * 0.28) * smoothstep(0.0, 0.08, -d.y));
      }
      o = vec4(c, 1.0);
    }`);
    const dust = K.points(gl, 200);
    const rnd = K.random(11);
    const motes = Array.from({ length: 70 }, () => [(rnd() - 0.5) * 11, rnd() * 4 - 0.3, (rnd() - 0.5) * 9, rnd()]);
    let mirror = null, turn = 0, jump = 0, sway = 0;

    return ({ S, pal, dt, time, w, h, aspect, beat, hist }) => {
      if (!mirror || mirror.w !== w >> 1 || mirror.h !== h >> 1) { if (mirror) mirror.free(); mirror = K.target(gl, w >> 1, h >> 1, { depth: true, mips: true }); }
      jump += (beat - jump) * (1 - Math.exp(-dt * 30));
      turn += dt * S.spin * (0.35 + 1.6 * music.level + 3.2 * jump);
      sway += dt * (0.12 + 0.2 * music.level);
      const e = (S.tilt * Math.PI) / 180, yaw = Math.sin(sway) * 0.16, dist = 10.6 * S.distance * (1 - 0.045 * jump);
      const eye = [Math.sin(yaw) * Math.cos(e) * dist, Math.sin(e) * dist, Math.cos(yaw) * Math.cos(e) * dist];
      const cam = K.camera({ eye, target: [0, 0.1, 0], fov: 33, roll: (-S.roll * Math.PI) / 180, aspect, wide: 0.8 });
      const n = Math.min(MAX, S.bars);
      for (let i = 0; i < n; i++) {
        const f = i / n, x = S.mirror ? 1 - Math.abs(f * 2 - 1) : f;
        const v = music.get(x * 0.97) * (0.82 + 0.18 * Math.sin(i * 2.4));
        const o = i * 4;
        inst[o] = f * K.TAU + Math.PI * 0.75 + turn * 0.05;
        inst[o + 1] = 0.13 + (Math.pow(v, 1.5) * 1.75 + 0.05 * jump) * S.barHeight;
        inst[o + 2] = Math.min(1.4, v * 1.1 + 0.12 * jump);
      }
      bars.put(1, inst, n * 4);
      const common = {
        ...K.camUniforms(cam), ...hist, u_metal: pal.metal, u_outer: pal.outer, u_inner: pal.inner, u_bg: pal.bg,
        u_spot: S.spotlight, u_level: music.level, u_beat: jump, u_out: music.bass, u_leds: S.leds, u_time: time, u_aspect: aspect,
        u_size: [(Math.PI * BAR_R / n) * 0.7, 0.062]
      };
      const things = (mir) => {
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        const at = { ...common, u_mir: mir };
        pRing.use(at);
        rings.forEach((r) => {
          const d = r.d;
          const up = (music.get(d[8]) * 0.16 + jump * 0.12 * (d[0] / 3.2)) * (d[7] ? 1 : 0.5);
          if (!mir) r.lift += (up - r.lift) * (1 - Math.exp(-dt * 16));
          pRing.use({ u_angle: turn * d[7] * 3, u_lift: d[9] + r.lift, u_band: d[8], u_led: d[5] === 1 ? pal.outer : d[5] === 2 ? pal.inner : [0, 0, 0] });
          r.mesh.draw(gl.TRIANGLES, r.count);
        });
        pRing.use({ u_angle: -turn * 0.05 - Math.PI * 0.75, u_lift: 0, u_led: [0, 0, 0] });
        rails.forEach((r) => r.mesh.draw(gl.TRIANGLES, r.count));
        pBar.use(at);
        bars.draw(gl.TRIANGLES, 30, n);
      };
      mirror.bind();
      gl.depthMask(true);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      things(1);
      mirror.mip();
      post.begin();
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      pBack.use({ ...common, u_ref: [0, mirror.tex], u_refl: S.reflection, u_wave: jump + music.bass * 0.5 });
      post.quad();
      things(0);
      dust.clear();
      for (const m of motes) {
        const y = ((m[1] + 0.3 + time * (0.05 + 0.08 * m[3])) % 4) - 0.3;
        dust.add(m[0] + Math.sin(time * 0.3 + m[3] * 9) * 0.2, y, m[2], 0.006 + 0.007 * m[3], [0.6, 0.8, 1], (0.12 + 1.6 * music.high) * m[3]);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      dust.draw(cam, w, h);
      post.end({ bloom: S.bloom * (1 + 0.5 * jump), fringe: 0.25, vignette: 0.7, time });
    };
  });
})();
