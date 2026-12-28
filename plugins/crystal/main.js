/* ==========================================================================
   ModMelo plugin: Crystal Ridge
   Clear crystals that bend the light behind them, growing and
   lighting up with the music on a ground of broken glass (WebGL 2).
   With viz-kit/kit.js before it. Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;

  const PALETTES = {
    quartz: { bg: '#12262e', glow: '#ffa040', glass: '#d0e8f0', beam: '#5ab8d0' },
    aurora: { bg: '#0c2a28', glow: '#38f0a8', glass: '#c0f8f0', beam: '#50b0f0' },
    amethyst: { bg: '#1e1432', glow: '#e058ff', glass: '#e0d0ff', beam: '#8068f0' },
    glacier: { bg: '#10243a', glow: '#58b8ff', glass: '#e0f4ff', beam: '#90d8ff' },
    amber: { bg: '#2a180c', glow: '#ff7818', glass: '#ffe0b0', beam: '#e09848' },
    rose: { bg: '#2c121e', glow: '#ff6090', glass: '#ffe0e8', beam: '#f090b8' }
  };
  const DEFAULTS = {
    variant: 'quartz', palette: 'quartz', reactivity: 1, punch: 1, bloom: 1,
    c_bg: '#12262e', c_glow: '#ffa040', c_glass: '#d0e8f0', c_beam: '#5ab8d0',
    crystals: 44, height: 1, inner: 1, rainbow: 1,
    ground: 1, embers: 220, mist: 1, sway: 1, distance: 1, loRes: false
  };
  const VARIANTS = {
    quartz: {},
    aurora: { palette: 'aurora', rainbow: 1.4, mist: 1.4 },
    amethyst: { palette: 'amethyst', height: 1.2, inner: 1.3 },
    glacier: { palette: 'glacier', rainbow: 0.6, crystals: 56, embers: 120, mist: 1.5 },
    amber: { palette: 'amber', inner: 1.5, embers: 380, rainbow: 0.7 },
    rose: { palette: 'rose', crystals: 36, distance: 0.9 }
  };
  const FIELDS = [
    K.heading('Crystals', 'Krystaly'),
    K.range('crystals', 'Number of crystals', 'Počet krystalů', 8, 64, 1, K.num),
    K.range('height', 'Height', 'Výška', 0.5, 1.6, 0.05),
    K.range('inner', 'Light inside', 'Vnitřní světlo', 0, 2, 0.05),
    K.range('rainbow', 'Rainbow', 'Duha', 0, 2, 0.05),
    K.heading('Around', 'Okolí'),
    K.range('ground', 'Movement of the ground', 'Pohyb povrchu', 0, 2, 0.05),
    K.range('embers', 'Sparks', 'Jiskry', 0, 500, 10, K.num),
    K.range('mist', 'Mist', 'Mlha', 0, 2, 0.05),
    K.heading('Camera', 'Kamera'),
    K.range('sway', 'Movement', 'Pohyb', 0, 2, 0.05),
    K.range('distance', 'Distance', 'Vzdálenost', 0.7, 1.5, 0.05)
  ];

  // a six-sided crystal of radius 1: place, normal, across the face (-1..1), 1 = the tip part;
  // y 0..1 is the body, 1..2 the tip
  function crystalMesh() {
    const v = [], ap = Math.cos(Math.PI / 6);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * K.TAU, b = ((i + 1) / 6) * K.TAU, m = (a + b) / 2;
      const A = [Math.cos(a), Math.sin(a)], B = [Math.cos(b), Math.sin(b)], n = [Math.cos(m), Math.sin(m)];
      const p = (c, y, s) => v.push(c[0], y, c[1], n[0], 0, n[1], s, 0);
      p(A, 0, -1); p(B, 0, 1); p(A, 1, -1); p(A, 1, -1); p(B, 0, 1); p(B, 1, 1);
      const t = (c, y, s) => v.push(c[0], y, c[1], n[0], ap / 1.7, n[1], s, 1);
      t(A, 1, -1); t(B, 1, 1); t([0, 0], 2, 0);
    }
    return new Float32Array(v);
  }

  const RAINBOW = `vec3 rainbow(float x) { x = fract(x); return clamp(vec3(abs(x * 6.0 - 3.0) - 1.0, 2.0 - abs(x * 6.0 - 2.0), 2.0 - abs(x * 6.0 - 4.0)), 0.0, 1.0); }`;
  // the ground, the same for everything that stands on it
  const GROUND = `uniform float u_time, u_ground, u_beat; uniform vec4 u_lights[4];
  float ground(vec2 p) {
    float h = (noise(p * 0.55 + vec2(u_time * 0.05, 3.0)) - 0.5) * 0.75 + (noise(p * 1.5 + 9.0) - 0.5) * 0.26;
    float r = length(p - vec2(0.7, 0.2)), v = hist(0.03, r * 0.16).x;
    h += sin(r * 4.0 - u_time * 1.5) * 0.02 + (v * v * 0.24 + 0.05 * hist(0.5, r * 0.12).x) * u_ground * exp(-r * 0.28) * sin(r * 2.6 - u_time * 5.0);
    return h * smoothstep(5.2, 2.5, p.y) - 0.12;
  }`;
  const LAMPS = `vec3 lamps(vec3 P, vec3 N) { // the lights inside the groups of crystals
    vec3 c = vec3(0.0);
    for (int i = 0; i < 4; i++) { vec3 L = vec3(u_lights[i].x, 0.25, u_lights[i].y) - P; float d = length(L); c += u_glow * u_lights[i].z * (0.35 + 0.65 * max(dot(N, L / d), 0.0)) / (0.35 + 2.6 * d * d); }
    return c;
  }`;
  const BACK = `uniform vec3 u_bg, u_beam, u_glow, u_glass; uniform float u_mist, u_level;
  vec3 back(vec3 d) { // what is behind it all, by the direction
    float n = fbm(d.xy * vec2(2.5, 4.0) + vec2(u_time * 0.02, 0.0));
    float beam = exp(-pow((d.x - 0.15 - d.y * 0.10) / (0.045 + 0.24 * max(0.33 - d.y, 0.0)), 2.0)) * smoothstep(-0.15, 0.35, d.y);
    vec3 c = u_bg * (0.10 + 0.25 * n * smoothstep(0.35, -0.2, d.y)) + u_beam * beam * (0.3 + 0.6 * n) * (0.6 + 1.0 * u_level);
    c += u_beam * 0.07 * u_mist * smoothstep(0.2, 0.9, fbm(vec2(d.x * 3.0 + u_time * 0.03, d.y * 9.0))) * exp(-pow((d.y + 0.16) * 6.0, 2.0)) * (0.5 + u_level);
    return c;
  }`;

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { quartz: ['Clear quartz', 'Čirý křemen'], aurora: ['Aurora', 'Polární záře'], amethyst: ['Amethyst', 'Ametyst'], glacier: ['Glacier', 'Ledovec'], amber: ['Amber', 'Jantar'], rose: ['Rose quartz', 'Růženín'] },
    paletteNames: { quartz: ['Clear & gold', 'Čirá a zlatá'], aurora: ['Aurora', 'Polární záře'], amethyst: ['Amethyst', 'Ametyst'], glacier: ['Ice', 'Led'], amber: ['Amber', 'Jantar'], rose: ['Rose', 'Růžová'] },
    colours: { glow: ['Light inside', 'Vnitřní světlo'], glass: ['Glass', 'Sklo'], beam: ['Light from above', 'Světlo shora'], bg: ['Background', 'Pozadí'] }
  }, ({ gl, music, post }) => {
    const rnd = K.random(2024);
    // the ground: shards of uneven size, denser near the camera
    const NX = 104, NZ = 64, grid = [];
    for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
      const z = 4.6 - Math.pow(j / NZ, 1.25) * 15, wide = 5.4 + (4.6 - z) * 0.75;
      grid.push([((i + (rnd() - 0.5) * 0.85) / NX * 2 - 1) * wide, z + (rnd() - 0.5) * 0.2 * (1 + j / NZ * 2)]);
    }
    const tri = [];
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      for (const t of rnd() < 0.5 ? [[a, b, c], [b, d, c]] : [[a, b, d], [a, d, c]]) { const k = rnd(); t.forEach((q, n) => tri.push(...grid[q], n, k)); }
    }
    const land = K.mesh(gl, [{ data: new Float32Array(tri), sizes: [4] }]);
    // the crystals: a big group in front on the left, one on the right, one between
    // them further back, small ones far away
    const GROUPS = [[-1.95, 1.2, 1.05, 0.95, 1.0], [2.05, -0.35, 1.05, 0.8, 1.0], [0.2, -1.5, 0.95, 0.6, 0.85], [3.0, 2.0, 0.6, 0.5, 0.6], [-3.9, -2.2, 0.9, 0.5, 0.45], [4.6, -2.4, 0.9, 0.5, 0.5]];
    const ORDER = [0, 1, 2, 0, 1, 2, 0, 1, 3, 0, 2, 1, 4, 0, 2, 5];
    const stones = Array.from({ length: 64 }, (_, i) => {
      const g = ORDER[i % ORDER.length], G = GROUPS[g], a = rnd() * K.TAU, d = Math.sqrt(rnd()), big = Math.pow(1 - i / 80, 1.6) * (0.55 + 0.45 * rnd());
      const s = G[4];
      return { g, x: G[0] + Math.cos(a) * d * G[2], z: G[1] + Math.sin(a) * d * G[3], h: (0.22 + 1.05 * big) * s, r: (0.075 + 0.085 * big + 0.03 * rnd()) * Math.sqrt(s), tx: (rnd() - 0.5) * 0.26 + Math.cos(a) * d * 0.14, tz: (rnd() - 0.5) * 0.12, a: rnd() * 6, band: (i * 0.618) % 0.9, v: 0 };
    });
    const inst = new Float32Array(64 * 12);
    const glass = K.mesh(gl, [{ data: crystalMesh(), sizes: [3, 3, 2] }, { data: inst, sizes: [4, 4, 4], each: 1, usage: gl.DYNAMIC_DRAW }]);
    const pBack = K.program(gl, null, `in vec2 v_uv; out vec4 o; uniform float u_time; ${K.RAY} ${K.NOISE} ${BACK} void main() { o = vec4(back(ray(v_uv)), 1.0); }`);
    const pLand = K.program(gl, `layout(location=0) in vec4 a_v; uniform mat4 u_vp; uniform float u_wide; ${K.NOISE} ${K.HIST} ${GROUND} out vec3 v_p, v_b; flat out float v_k;
    void main() { vec2 q = vec2(a_v.x * u_wide, a_v.y); v_p = vec3(q.x, ground(q), q.y); v_b = vec3(equal(ivec3(int(a_v.z)), ivec3(0, 1, 2))); v_k = a_v.w; gl_Position = u_vp * vec4(v_p, 1.0); }`,
    `in vec3 v_p, v_b; flat in float v_k; out vec4 o; uniform vec3 u_eye; uniform float u_time, u_rain, u_beat, u_high; uniform vec4 u_lights[4]; ${K.NOISE} ${K.HIST} ${BACK} ${RAINBOW} ${LAMPS}
    // broken panes under the surface: how near a crack is, and which piece this is
    vec2 shard(vec2 p) {
      vec2 i = floor(p), f = fract(p); float a = 9.0, b = 9.0, id = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), o_ = vec2(hash(i + g), hash(i + g + 31.7)); vec2 r = g + o_ - f; float d = abs(r.x) + abs(r.y) * 0.8 + 0.3 * r.x; d = max(d, length(r) * 0.9); if (d < a) { b = a; a = d; id = hash(i + g + 5.3); } else if (d < b) b = d; }
      return vec2(b - a, id);
    }
    void main() {
      vec3 N = normalize(cross(dFdx(v_p), dFdy(v_p))); if (N.y < 0.0) N = -N;
      N = normalize(N + (vec3(hash(vec2(v_k, 1.0)), 0.5, hash(vec2(v_k, 2.0))) - 0.5) * 0.5);
      vec2 wob = vec2(noise(v_p.xz * 5.0 + v_k * 40.0), noise(v_p.zx * 5.0 + v_k * 70.0)) - 0.5;
      N = normalize(N + vec3(wob.x, 0.0, wob.y) * 0.75); // the panes are not flat: the light runs over them
      vec3 V = normalize(u_eye - v_p), R = reflect(-V, N);
      float dist = length(u_eye - v_p), f = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
      vec3 lam = lamps(v_p, N);
      vec3 c = u_bg * (0.02 + 0.05 * v_k) + back(R) * (0.12 + 1.0 * f);
      vec3 In = normalize(refract(-V, N, 0.7)); // what is seen inside the glass, at two depths
      for (int i = 0; i < 2; i++) {
        vec3 Q = v_p + In * (0.16 + 0.3 * float(i)) / max(-In.y, 0.3); vec2 s = shard(Q.xz * (2.1 + 1.3 * float(i)) + float(i) * 13.0);
        float crack = smoothstep(0.07, 0.0, s.x), g = pow(0.5 + 0.5 * sin(s.y * 40.0 + dot(Q.xz, vec2(3.0, 5.0)) + dot(V.xz, vec2(9.0, 4.0))), 7.0);
        vec3 tone = mix(u_glass, rainbow(s.y * 3.0 + s.x * 2.0 + Q.x * 0.4), 0.6 * min(u_rain, 1.4));
        c += (tone * (g * 0.10 + crack * 0.05) * (0.5 + 1.3 * u_level) + lam * (0.7 * g + 0.45 * crack)) * exp(-dist * 0.07);
      }
      // panes that catch the light from above, white or split into colours
      float hit = pow(max(dot(R, normalize(vec3(0.25, 0.8, -0.55))), 0.0), 60.0);
      float hue = v_k * 3.0 + dot(v_p.xz, vec2(1.6, 1.1)) + N.x * 3.0;
      c += mix(u_beam, u_glass, 0.5) * hit * (0.7 + 1.6 * u_level);
      c += mix(u_glass, rainbow(hue), 0.7) * u_rain * pow(max(dot(R, normalize(vec3(-0.15, 0.7, -0.7))), 0.0), 30.0) * smoothstep(0.55, 0.75, v_k) * (0.3 + 1.6 * u_high);
      c += lam * (0.06 + 0.3 * v_k * v_k);
      // the light thrown through the crystals: bright threads with colours at their edges
      vec2 q = v_p.xz * 2.6 + N.xz * 0.8; float w = fbm(q + u_time * 0.08);
      float ca = pow(1.0 - abs(sin(w * 11.0)), 9.0);
      c += (mix(vec3(1.0), rainbow(w * 4.0 + v_k), 0.75 * min(u_rain, 1.0)) * ca) * dot(lam, vec3(0.4)) * 1.1;
      vec3 aa = fwidth(v_b); float e = min(min(v_b.x / aa.x, v_b.y / aa.y), v_b.z / aa.z);
      vec4 h = hist(fract(v_k * 7.0) * 0.9, length(v_p.xz) * 0.12);
      c += (mix(u_glass, rainbow(hue + 0.3), 0.35 * min(u_rain, 1.0)) * (0.015 + 0.26 * h.x * h.x + 0.08 * h.y) * (0.3 + 1.2 * v_k) + lam * 0.25) * smoothstep(1.5, 0.2, e) * exp(-dist * 0.08);
      c = mix(back(normalize(v_p - u_eye)), c, exp(-pow(dist * 0.095, 3.0)));
      o = vec4(c, 1.0);
    }`);
    const GLASS = `uniform sampler2D u_scene; uniform vec2 u_res; uniform vec3 u_eye, u_vx, u_vy; uniform float u_time, u_rain, u_beat, u_inner; uniform vec4 u_lights[4];
    ${K.NOISE} ${BACK} ${RAINBOW} ${LAMPS}
    vec3 through(vec3 n, float k, float lod) { // the scene behind, bent; red less than blue
      vec2 uv = gl_FragCoord.xy / u_res, d = -vec2(dot(n, u_vx), dot(n, u_vy)) * k * vec2(u_res.y / u_res.x, 1.0);
      return vec3(textureLod(u_scene, uv + d * 0.86, lod).r, textureLod(u_scene, uv + d, lod).g, textureLod(u_scene, uv + d * 1.16, lod).b);
    }
    vec3 room(vec3 R) { // soft lamps the glass reflects
      vec3 c = back(R) * 1.6;
      c += u_glass * smoothstep(0.75, 0.96, dot(R, normalize(vec3(0.35, 0.8, 0.45)))) * 1.1;
      c += u_beam * smoothstep(0.82, 0.97, dot(R, normalize(vec3(-0.85, 0.25, 0.4)))) * 1.0;
      c += u_glass * smoothstep(0.90, 0.99, dot(R, normalize(vec3(0.9, 0.1, 0.35)))) * 0.8;
      return c;
    }`;
    const pGlass = K.program(gl, `layout(location=0) in vec3 a_p; layout(location=1) in vec3 a_n; layout(location=2) in vec2 a_f;
    layout(location=3) in vec4 a_i; layout(location=4) in vec4 a_j; layout(location=5) in vec4 a_k; uniform mat4 u_vp; uniform vec3 u_eye; ${K.NOISE} ${K.HIST} ${GROUND}
    out vec3 v_p, v_n, v_l, v_d; out vec4 v_f; out vec2 v_on;
    void main() {
      float r = a_i.w, H = a_i.z, tip = r * 1.7;
      float c = cos(a_j.z), s = sin(a_j.z);
      vec3 l = vec3(a_p.x * r, a_p.y <= 1.0 ? a_p.y * H : H + (a_p.y - 1.0) * tip, a_p.z * r);
      vec3 X = vec3(c, 0, s), Z = vec3(-s, 0, c), Y = normalize(vec3(a_j.x, 1.0, a_j.y));
      X = normalize(X - Y * dot(X, Y)); Z = cross(X, Y);
      mat3 R = mat3(X, Y, Z);
      vec3 o0 = vec3(a_i.x, ground(a_i.xy) - 0.1, a_i.y);
      v_p = o0 + R * l; v_n = R * normalize(a_n);
      v_l = vec3(l.x, l.y, l.z) / r; v_d = (v_p - u_eye) * R; // the eye's ray, as the crystal sees it
      v_f = vec4(a_f, l.y, H + tip); v_on = a_k.xy;
      gl_Position = u_vp * vec4(v_p, 1.0);
    }`, `in vec3 v_p, v_n, v_l, v_d; in vec4 v_f; in vec2 v_on; out vec4 o; ${GLASS}
    void main() {
      vec3 N = normalize(v_n), V = normalize(u_eye - v_p); float nv = max(dot(N, V), 0.0), f = 0.04 + 0.96 * pow(1.0 - nv, 4.0);
      // the ray goes on inside to the far face: its edges and light are seen through the near one
      vec3 D = normalize(v_d); D = normalize(vec3(D.x, D.y * 0.8, D.z) + vec3(-v_l.x, 0.0, -v_l.z) * 0.25);
      float t = 1e3, side = 0.0, across = 0.0;
      for (int i = 0; i < 6; i++) {
        float a = (float(i) + 0.5) * 1.0471976; vec2 n = vec2(cos(a), sin(a)); float dn = dot(n, D.xz);
        if (dn < 1e-3) continue; float tt = (0.8660254 - dot(n, v_l.xz)) / dn;
        if (tt < t) { t = tt; side = float(i); across = dot(v_l.xz + D.xz * tt, vec2(-n.y, n.x)) * 2.0; }
      }
      float yb = v_f.z + D.y * t * v_f.w * 0.12;
      float ab = (side + 0.5) * 1.0471976; vec3 nb = vec3(cos(ab), 0.0, sin(ab));
      vec3 c = through(N * 0.6 + vec3(nb.x, 0.2, nb.z) * 0.4, 0.13, 1.6) * mix(vec3(1.0), u_glass, 0.5) * (0.5 + 0.45 * fract(side * 0.381));
      float up = clamp(v_f.z / v_f.w, 0.0, 1.0);
      // light inside: from the root up, higher when its band plays; veins and bubbles in it
      float vein = fbm(vec2(across * 1.6 + side * 5.0, yb * 5.0 + v_on.y * 9.0));
      float lit = exp(-up * mix(7.0, 2.6, clamp(v_on.x, 0.0, 1.0))) * (0.2 + 1.0 * v_on.x * v_on.x + 0.3 * u_beat);
      vec3 hot = mix(u_glow, vec3(1.0, 0.92, 0.75), 0.25 * lit);
      c += hot * lit * (0.35 + 1.1 * vein * vein * 2.0) * u_inner;
      float backEdge = smoothstep(0.90, 0.99, abs(across));
      c += (u_glass * 0.22 + hot * lit * 0.9 * u_inner) * backEdge * (0.4 + 0.6 * nv);
      c *= 0.82 + 0.3 * smoothstep(-0.9, 0.9, across); // each far face has its shade
      // colours where the light splits, moving with the angle
      float hue = across * 0.35 + yb * 0.7 + side * 0.21 + dot(N, V) * 0.8;
      float patch_ = smoothstep(0.5, 0.75, noise(vec2(across * 1.5 + side * 7.0, yb * 3.0 + v_on.y * 20.0)));
      c += rainbow(hue) * patch_ * u_rain * (0.05 + 0.2 * v_on.x) * (0.4 + 0.6 * u_level);
      c += room(reflect(-V, N)) * (f * 1.0 + 0.05);
      // the edges
      float aa = fwidth(v_f.x) * 1.3, ed = smoothstep(1.0 - 0.05 - aa, 1.0 - aa * 0.4, abs(v_f.x));
      c += mix(u_glass, hot, clamp(lit * 0.6, 0.0, 1.0)) * ed * (0.3 + 0.8 * v_on.x + 0.2 * u_beat) * (0.5 + 0.8 * up);
      c += u_glass * v_f.y * (0.03 + 0.10 * smoothstep(0.3, 1.0, N.x * 0.5 + N.y));
      c = mix(back(normalize(v_p - u_eye)), c, exp(-pow(length(u_eye - v_p) * 0.085, 3.0)));
      o = vec4(c, 0.84);
    }`);
    const sparks = K.points(gl, 520);
    const motes = Array.from({ length: 500 }, () => { const g = GROUPS[Math.floor(rnd() * 4)]; const wide = rnd() < 0.5; return { x: wide ? (rnd() - 0.5) * 9 : g[0] + (rnd() - 0.5) * 2, z: wide ? 3 - rnd() * 7 : g[1] + (rnd() - 0.5) * 1.4, y: rnd() * 3, k: rnd(), p: rnd() * 6 }; });
    const lights = new Float32Array(16);
    let kick = 0, sway = 0, lift = 0;

    return ({ S, pal, dt, time, w, h, aspect, beat, snap, hist }) => {
      kick += (beat - kick) * (1 - Math.exp(-dt * 40));
      sway += dt * (0.1 + 0.25 * music.level) * S.sway;
      const dist = 7.3 * S.distance * (1 - 0.025 * kick), yaw = Math.sin(sway) * 0.13 * S.sway;
      const eye = [Math.sin(yaw) * dist + 0.1, 2.15 + Math.sin(sway * 0.7) * 0.18 * S.sway, Math.cos(yaw) * dist];
      const cam = K.camera({ eye, target: [0.25, 0.42, 0], fov: 36, roll: Math.sin(sway * 0.5) * 0.015, aspect });
      GROUPS.slice(0, 4).forEach((g, i) => {
        const v = [music.bass, music.mid, music.high, music.mid][i];
        lights.set([g[0], g[1], (0.12 + 1.5 * v + 1.1 * kick * (i < 2 ? 1 : 0.5)) * g[4] * S.inner, 0], i * 4);
      });
      const common = {
        ...K.camUniforms(cam), ...hist, u_bg: pal.bg, u_beam: pal.beam, u_glow: pal.glow, u_glass: pal.glass, u_time: time, u_ground: S.ground, u_beat: kick,
        u_level: music.level, u_high: music.high, u_mist: S.mist, u_rain: S.rainbow, u_lights: lights, u_inner: S.inner, u_res: [w, h],
        u_vx: K.unit(cam.right), u_vy: K.unit(cam.up), u_scene: [3, post.scene]
      };
      post.begin();
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      pBack.use(common);
      post.quad();
      gl.enable(gl.DEPTH_TEST);
      pLand.use({ ...common, u_wide: Math.max(1, aspect / 2) }); // to both edges of a strip
      land.draw(gl.TRIANGLES, tri.length / 4);
      post.grab(true); // the glass looks through at this

      const n = Math.min(64, S.crystals);
      const order = stones.slice(0, n).sort((a, b) => ((a.x - eye[0]) ** 2 + (a.z - eye[2]) ** 2 < (b.x - eye[0]) ** 2 + (b.z - eye[2]) ** 2 ? 1 : -1));
      order.forEach((s, i) => {
        const v = music.get(s.band);
        s.v += (v - s.v) * (1 - Math.exp(-dt * (v > s.v ? 40 : 10)));
        inst.set([s.x, s.z, s.h * S.height * (0.68 + 1.05 * s.v + 0.14 * kick), s.r, s.tx, s.tz, s.a, 0, Math.min(1.3, s.v + 0.15 * kick), s.band, 0, 0], i * 12);
      });
      glass.put(1, inst, n * 12);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE);
      gl.enable(gl.CULL_FACE);
      gl.frontFace(gl.CW);
      pGlass.use(common);
      glass.draw(gl.TRIANGLES, 54, n);
      gl.frontFace(gl.CCW);
      gl.disable(gl.CULL_FACE);
      lift += dt * (0.12 + 0.5 * music.level + 1.3 * kick);
      sparks.clear();
      motes.slice(0, S.embers).forEach((m) => {
        const y = ((m.y + lift * (0.4 + 0.6 * m.k)) % 3) * (0.55 + 0.45 * m.k), tw = 0.5 + 0.5 * Math.sin(time * (2 + 4 * m.k) + m.p);
        const al = Math.min(1, y * 4) * Math.min(1, Math.max(0, 2.7 - y)) * (0.25 + tw) * (0.35 + 1.8 * music.high + 1.1 * kick + 0.6 * snap);
        sparks.add(m.x + Math.sin(time * 0.5 + m.p + y) * 0.16, y - 0.1, m.z, 0.007 + 0.022 * Math.pow(m.k, 6), m.p > 5.2 ? pal.glass : pal.glow, al);
      });
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      sparks.draw(cam, w, h);
      post.end({ bloom: S.bloom * (0.9 + 0.5 * kick), fringe: 0.2, vignette: 0.75, time });
    };
  });
})();
