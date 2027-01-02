/* ==========================================================================
   ModMelo plugin: Smoke Dancer
   Hundreds of thousands of grains on the graphics card fly after dancers one does
   not see, whirl in curl noise and throw shadows on each other, so they look like
   smoke. The music leads the dancers: a beat sends them somewhere else, each
   listens to its own part of the spectrum. The idea comes from "The Spirit" by
   Edan Kwan (MIT, github.com/edankwan/The-Spirit); the code is ModMelo's own.
   With viz-kit/kit.js before it (WebGL 2). Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;
  const { clamp, TAU } = K;

  // ------------------------------------------------------------------ settings
  const PALETTES = {
    pearl: { bg: '#3a3b40', c1: '#ffffff', c2: '#dfe6f2', c3: '#f6e8da', core: '#ffe2bd' },
    trio: { bg: '#262735', c1: '#ff5a4a', c2: '#2fb8ff', c3: '#ffd24a', core: '#ffffff' },
    ink: { bg: '#e9e4da', c1: '#2f56c8', c2: '#e8405a', c3: '#17a59c', core: '#3a50b8' },
    ember: { bg: '#120a08', c1: '#ff5a14', c2: '#ffb02a', c3: '#e01c3c', core: '#ffe9a8' },
    aurora: { bg: '#040812', c1: '#22f0a0', c2: '#4a7dff', c3: '#c24aff', core: '#d8fff0' },
    candy: { bg: '#3b2350', c1: '#ff7ac0', c2: '#7ae0ff', c3: '#ffe07a', core: '#ffffff' }
  };
  const DEFAULTS = {
    variant: 'pearl', palette: 'pearl', reactivity: 1, punch: 1, bloom: 0.8,
    c_bg: '#3a3b40', c_c1: '#ffffff', c_c2: '#dfe6f2', c_c3: '#f6e8da', c_core: '#ffe2bd',
    dancers: 1, amount: 18, dance: 1, whirl: 1, detail: 1, life: 1, burst: 1, size: 1, streak: 1,
    glow: false, shade: 1, ground: true, turn: 1, distance: 1, loRes: false
  };
  const VARIANTS = {
    pearl: {},
    trio: { palette: 'trio', dancers: 3, life: 0.9 },
    ink: { palette: 'ink', dancers: 3, life: 1.2, bloom: 0, shade: 0.7 },
    ember: { palette: 'ember', dancers: 1, glow: true, ground: true, burst: 1.5, life: 0.8, detail: 1.3, bloom: 1.3 },
    aurora: { palette: 'aurora', dancers: 3, glow: true, life: 1.5, whirl: 1.3, detail: 0.7, streak: 1.6, bloom: 1.2 },
    candy: { palette: 'candy', dancers: 3, size: 3, amount: 15, streak: 0, whirl: 0.8, burst: 1.3 }
  };
  const FIELDS = [
    K.heading('Dance', 'Tanec'),
    K.range('dancers', 'Dancers', 'Tanečníci', 1, 3, 1, K.num, { hint: { en: 'Three: basses, middle and highs each lead one', cs: 'Tři: každého vede jiná část spektra: basy, středy a výšky' } }),
    K.range('dance', 'Leaps on the beat', 'Skoky na úder', 0, 2, 0.05),
    K.range('burst', 'Bursts on the beat', 'Výbuchy na úder', 0, 2, 0.05),
    K.range('whirl', 'Whirl', 'Víření', 0, 2, 0.05),
    K.range('detail', 'Fineness of the whirls', 'Jemnost vírů', 0.4, 2, 0.05),
    K.heading('Smoke', 'Kouř'),
    K.range('amount', 'Grains', 'Zrnka', 15, 20, 1, (v) => `${Math.round(Math.pow(2, v) / 1000)} 000`),
    K.range('life', 'How long it lasts', 'Jak dlouho vydrží', 0.4, 2.5, 0.05),
    K.range('size', 'Size of a grain', 'Velikost zrnka', 0.4, 3, 0.05),
    K.range('streak', 'Drawn out by speed', 'Protažení rychlostí', 0, 3, 0.05),
    K.toggle('glow', 'Glowing', 'Svítící'),
    K.range('shade', 'Shadows', 'Stíny', 0, 1, 0.05, null, { show: (s) => !s.glow }),
    K.heading('Stage', 'Scéna'),
    K.toggle('ground', 'Floor', 'Podlaha'),
    K.range('turn', 'Turning', 'Otáčení', -3, 3, 0.1),
    K.range('distance', 'Distance', 'Vzdálenost', 0.5, 2, 0.05)
  ];

  // ------------------------------------------------------------------ shaders
  const FLOOR = -1.15, BOX = 4.2; // the light shines on a square this wide to each side
  const HI = 'precision highp sampler2D;\n';

  // where each grain goes next: xyz and the life left in w
  const SIM = `${HI}in vec2 v_uv; out vec4 o; ${K.HIST}
  uniform sampler2D u_pos;
  uniform vec3 u_now[3], u_was[3], u_push[3];
  uniform vec4 u_lead[3]; // how loud, its beat, radius, size of the whirls
  uniform float u_n, u_dt, u_time, u_whirl, u_detail, u_life, u_burst, u_calm;
  uvec3 shuffle(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }
  vec3 any3(ivec3 p) { return vec3(shuffle(uvec3(p + 32768)) & 65535u) / 65535.0; }
  // The curl of a field of three smooth noises: flow with no sources or drains, as in real
  // smoke. One look at the lattice gives all three with their slopes.
  vec3 curl(vec3 p) {
    vec3 c = floor(p), f = p - c;
    ivec3 i = ivec3(c);
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    vec3 a = any3(i), b = any3(i + ivec3(1, 0, 0)), d = any3(i + ivec3(0, 1, 0)), e = any3(i + ivec3(1, 1, 0));
    vec3 g = any3(i + ivec3(0, 0, 1)), h = any3(i + ivec3(1, 0, 1)), k = any3(i + ivec3(0, 1, 1)), l = any3(i + ivec3(1, 1, 1));
    vec3 dx = du.x * mix(mix(b - a, e - d, u.y), mix(h - g, l - k, u.y), u.z);
    vec3 dy = du.y * mix(mix(d - a, e - b, u.x), mix(k - g, l - h, u.x), u.z);
    vec3 dz = du.z * mix(mix(g - a, h - b, u.x), mix(k - d, l - e, u.x), u.y);
    return vec3(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
  }
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec4 q = texelFetch(u_pos, at, 0);
    int id = at.x + at.y * 2048, who = int(mod(float(id), u_n));
    vec3 r = any3(ivec3(at, 7));
    vec3 now = u_now[who], was = u_was[who];
    vec4 lead = u_lead[who];
    vec3 p = q.xyz;
    float life = q.w - u_dt / (1.7 * u_life) * mix(1.0, 0.45, u_calm);
    // Both ways are worked out and one is taken at the end, with no branch: when this was
    // an if, the smoke went out on a Pixel 8 (Mali) as if no grain was ever born again.
    // "Not alive" rather than "dead", so a grain that is not a number is born again too.
    bool alive = life > 0.0 && dot(p, p) < 1e4;
    // born around the dancer, spread over the way it made since the last picture
    vec3 n = any3(ivec3(at, int(fract(u_time * 0.013) * 60000.0) + 11));
    float a = n.x * ${TAU.toFixed(5)}, z = n.y * 2.0 - 1.0, s = sqrt(max(0.0, 1.0 - z * z));
    vec4 born = vec4(mix(was, now, n.z) + vec3(cos(a) * s, z, sin(a) * s) * lead.z * (0.55 + 0.45 * r.y), 0.5 + fract(r.z * 21.41 + n.x));
    vec3 to = now - p;
    float dist = length(to), young = clamp(life, 0.0, 1.0);
    // a grain listens to one band; its whirl is as strong as that band
    float lvl = hist(0.03 + 0.9 * r.y, min(dist * 0.12, 0.6)).r;
    vec3 v = to * (0.16 + 0.8 * young * young) * (1.0 - smoothstep(1.2, 4.2, dist)) * mix(1.0, 0.5, u_calm);
    float t = u_time * 0.16;
    vec3 c = p * 1.9 * u_detail * lead.w;
    vec3 w = curl(c + vec3(0.0, -t, t * 0.6)) + (0.32 + 0.45 * lvl) * curl(c.zxy * 2.3 + vec3(t * 1.7, 5.2, -t)) + (0.12 + 0.35 * (1.0 - young)) * curl(c.yzx * 5.1 + vec3(9.1, t * 2.6, 3.7));
    v += w * 0.62 * u_whirl * (0.4 + 0.75 * lead.x + 0.9 * lvl);
    // the beat blows the smoke off the dancer
    vec3 off = -to / max(dist, 0.05);
    v += (off * 1.5 + w * 0.7) * lead.y * u_burst * exp(-dist * dist * 2.6) * (0.35 + 1.3 * r.x);
    v += u_push[who] * 0.16 * young * exp(-dist * 1.4);
    v.y += 0.05 * u_calm;
    p += v * u_dt;
    float low = ${FLOOR.toFixed(2)} + 0.015 + 0.03 * r.z;
    p.y = max(p.y, low);
    o = alive ? vec4(p, life) : born;
  }`;

  const LIT = `
  uniform sampler2D u_map; uniform mat4 u_light; uniform float u_shade;
  float shadow(vec3 p, float spread, float soft, int n) {
    vec4 l = u_light * vec4(p, 1.0);
    vec3 s = l.xyz * 0.5 + 0.5;
    if (max(max(abs(l.x), abs(l.y)), abs(l.z)) > 0.99) return 1.0;
    float a = fract(sin(dot(p.xz, vec2(41.3, 289.1))) * 9731.7) * 6.28, sum = 0.0;
    for (int i = 0; i < n; i++) {
      float f = (float(i) + 0.5) / float(n), t = a + float(i) * 2.39996;
      float d = textureLod(u_map, s.xy + vec2(cos(t), sin(t)) * sqrt(f) * spread, 0.0).r;
      sum += smoothstep(0.0, soft, (s.z - d) * 2.0 - 0.002);
    }
    return 1.0 - u_shade * sum / float(n);
  }`;

  // the light's own look at the grains, as points
  const MAP_V = `${HI}uniform sampler2D u_pos; uniform mat4 u_light; uniform float u_w, u_pt;
  void main() {
    int id = gl_VertexID, w = int(u_w + 0.5);
    vec4 p = texelFetch(u_pos, ivec2(id % w, id / w), 0);
    gl_Position = u_light * vec4(p.xyz, 1.0);
    gl_PointSize = u_pt * smoothstep(0.0, 0.25, p.w) + 0.5;
  }`;
  const MAP_F = 'void main() {}';

  // the colour and light of each grain, once for all its three corners
  const INK = `${HI}in vec2 v_uv; out vec4 o; uniform sampler2D u_pos; uniform float u_n, u_glowk;
  uniform vec3 u_c1, u_c2, u_c3, u_core, u_sun, u_now[3]; uniform vec4 u_lead[3]; ${K.HIST} ${LIT}
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec4 p = texelFetch(u_pos, at, 0);
    int id = at.x + at.y * textureSize(u_pos, 0).x, who = int(mod(float(at.x + at.y * 2048), u_n));
    float h = fract(float(id) * 0.61803), h2 = fract(float(id) * 0.38197 + 0.3);
    float lvl = hist(0.03 + 0.9 * h, 0.0).r;
    float young = smoothstep(0.1, 1.1, p.w), dist = length(p.xyz - u_now[who]);
    vec3 own = who == 0 ? u_c1 : who == 1 ? u_c2 : u_c3;
    // one dancer alone wears all three colours, from the core out
    if (u_n < 1.5) own = mix(mix(u_c3, u_c2, smoothstep(0.0, 0.5, p.w)), u_c1, young);
    else if (u_n < 2.5) own = mix(u_c3, own, smoothstep(0.0, 0.5, p.w));
    float heat = exp(-dist * dist * 5.0) * (0.12 + 0.9 * u_lead[who].x * u_lead[who].x + 0.9 * u_lead[who].y);
    if (u_glowk > 0.5) {
      float e = (0.05 + 0.5 * lvl * lvl + 0.35 * u_lead[who].x) * (0.25 + 0.75 * young) + 0.5 * heat;
      o = vec4(mix(own, u_core, clamp(heat * 0.5, 0.0, 0.7)) * e, 1.0);
    } else {
      vec3 N = normalize(p.xyz - u_now[who] + 1e-4);
      // what lies right before the light, and how deep in the smoke it is
      float sh = shadow(p.xyz, 0.008, 0.07, 7) * mix(1.0, shadow(p.xyz, 0.03, 0.75, 6), 0.75), top = 0.74 + 0.26 * dot(N, u_sun);
      vec3 col = own * (0.66 + 0.5 * h * h) * mix(vec3(0.06, 0.066, 0.09), vec3(0.84, 0.815, 0.775), sh * sh * 0.6 + sh * 0.4) * top;
      col += u_core * own * (heat * 0.3 * (0.3 + 0.7 * sh) + lvl * lvl * 0.1 * sh);
      o = vec4(col, 1.0);
    }
  }`;

  // a grain is a triangle, drawn out along the way it flies
  const GRAIN_V = `${HI}uniform sampler2D u_pos, u_old, u_ink; uniform float u_w, u_size, u_streak, u_aspect, u_scale, u_px, u_glowk, u_dim; uniform mat4 u_vp;
  ${K.HIST}
  flat out vec4 v_c;
  void main() {
    int id = gl_VertexID / 3, k = gl_VertexID % 3, w = int(u_w + 0.5);
    ivec2 at = ivec2(id % w, id / w);
    vec4 p = texelFetch(u_pos, at, 0), q = texelFetch(u_old, at, 0);
    if (p.w > q.w) q = p; // just born
    vec4 a = u_vp * vec4(p.xyz, 1.0), b = u_vp * vec4(q.xyz, 1.0);
    float h = fract(float(id) * 0.61803), h2 = fract(float(id) * 0.38197 + 0.3);
    float lvl = hist(0.03 + 0.9 * h, 0.0).r;
    float s = u_size * (0.0042 + 0.0055 * h2 * h2) * smoothstep(0.0, 0.22, p.w) * (0.85 + 0.5 * lvl) * u_scale / max(a.w, 0.1);
    vec2 A = a.xy / a.w * vec2(u_aspect, 1.0), B = b.xy / max(b.w, 0.1) * vec2(u_aspect, 1.0), d = A - B;
    float L = min(length(d), 0.07);
    float turn = h * 6.283;
    d = L > 0.0008 ? normalize(d) : vec2(cos(turn), sin(turn));
    vec2 n = vec2(-d.y, d.x), c;
    float full = max(s, u_px), tail = L * u_streak;
    c = k == 0 ? -d * (full + tail) : d * full * 0.6 + n * full * (k == 1 ? 0.8 : -0.8);
    gl_Position = vec4((A + c) / vec2(u_aspect, 1.0) * a.w, a.z, a.w);
    if (a.w < 0.12 || p.w <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

    v_c = texelFetch(u_ink, at, 0);
    // a glowing grain drawn larger or longer than it is gives as much light as before
    if (u_glowk > 0.5) v_c.rgb *= s / full * s / (s + tail * 0.4) * u_dim;
  }`;
  const GRAIN_F = 'flat in vec4 v_c; out vec4 o; void main() { o = v_c; }';

  // the room: a floor that runs into the wall, with the shadow and the light of the dancers
  const ROOM = `${HI}in vec2 v_uv; out vec4 o; ${K.RAY} ${LIT}
  uniform vec3 u_bg, u_c1, u_c2, u_c3, u_now[3]; uniform vec4 u_lead[3]; uniform float u_n, u_floor, u_glowk, u_beat;
  void main() {
    vec3 d = ray(v_uv);
    float glow = smoothstep(1.1, 0.0, length((v_uv - vec2(0.5, 0.52)) * vec2(1.1, 1.0)));
    vec3 wall = u_bg * (0.62 + 0.5 * glow), c = wall;
    if (u_floor > 0.5 && d.y < -0.001) {
      float t = (${FLOOR.toFixed(2)} - u_eye.y) / d.y;
      vec3 p = u_eye + d * t;
      float far = length(p.xz), pool = exp(-far * far * 0.09);
      vec3 f = u_bg * (0.6 + 0.62 * pool);
      if (u_glowk < 0.5) f *= mix(0.3, 1.0, shadow(p, 0.022, 0.03, 20));
      for (int i = 0; i < 3; i++) {
        if (float(i) >= u_n) break;
        vec3 l = u_now[i] - p; float q = dot(l, l);
        vec3 k = i == 0 ? u_c1 : i == 1 ? u_c2 : u_c3;
        f += k * (u_glowk > 0.5 ? vec3(0.16) : 0.07 * u_bg) * (u_lead[i].x + 1.2 * u_lead[i].y) / (0.35 + q) * max(l.y, 0.0) / sqrt(q + 0.01);
      }
      c = mix(wall, f, exp(-far * 0.13) * smoothstep(0.0, 0.05, -d.y));
    }
    o = vec4(c, 1.0);
  }`;

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { pearl: ['White smoke', 'Bílý kouř'], trio: ['Three dancers', 'Tři tanečníci'], ink: ['Ink on paper', 'Inkoust na papíře'], ember: ['Fire spirit', 'Ohnivý duch'], aurora: ['Aurora', 'Polární záře'], candy: ['Confetti', 'Konfety'] },
    paletteNames: { pearl: ['Pearl', 'Perleť'], trio: ['Red, blue, yellow', 'Červená, modrá, žlutá'], ink: ['Ink', 'Inkoust'], ember: ['Fire', 'Oheň'], aurora: ['Aurora', 'Polární záře'], candy: ['Candy', 'Bonbony'] },
    colours: { bg: ['Room', 'Místnost'], c1: ['First colour', 'První barva'], c2: ['Second colour', 'Druhá barva'], c3: ['Third colour', 'Třetí barva'], core: ['Around the dancer', 'Kolem tanečníka'] }
  }, ({ gl, music, post }) => {
    const sim = K.program(gl, null, SIM), map = K.program(gl, MAP_V, MAP_F), grain = K.program(gl, GRAIN_V, GRAIN_F), tint = K.program(gl, null, INK), room = K.program(gl, null, ROOM);
    const none = gl.createVertexArray();

    // ---- the grains live in two textures, read one and write the other
    let W = 0, H = 0, sets = [], inks = null, fresh = true;
    const kinds = [];
    if (gl.getExtension('EXT_color_buffer_float')) kinds.push(gl.RGBA32F);
    kinds.push(gl.RGBA16F);
    function grains(bits, n) {
      const w = 1 << Math.ceil(bits / 2), h = 1 << Math.floor(bits / 2);
      if (w === W && h === H) return;
      W = w; H = h; fresh = true;
      if (inks) inks.free();
      inks = K.target(gl, w, h);
      for (const s of sets) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fb); }
      // the first grains: a ball around each dancer, of every age
      const first = new Float32Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const t = troupe[((i % w) + Math.floor(i / w) * 2048) % n].x, a = rnd() * TAU, y = rnd() * 2 - 1, r = Math.sqrt(1 - y * y), far = 0.13 * (0.55 + 0.45 * rnd());
        first.set([t[0] + Math.cos(a) * r * far, t[1] + y * far, t[2] + Math.sin(a) * r * far, rnd() * 1.5], i * 4);
      }
      for (const form of kinds) {
        sets = [0, 1].map(() => {
          const tex = gl.createTexture(), fb = gl.createFramebuffer();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, form, w, h, 0, gl.RGBA, gl.FLOAT, first);
          for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          return { tex, fb, ok: gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE };
        });
        if (sets[0].ok) return;
        for (const s of sets) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fb); }
      }
      throw new Error('This graphics card cannot compute the smoke');
    }

    // ---- the light from above, a little from the side: straight rays, so depth is even
    const SIDE = 1024;
    const mapTex = gl.createTexture(), mapFb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, mapTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SIDE, SIDE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, mapFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, mapTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    // it goes round with the camera, so it always shines from the upper left
    let sun = [0, 1, 0];
    const light = new Float32Array(16);
    function shine(turn) {
      sun = K.unit([Math.sin(turn) * 0.92, 1, Math.cos(turn) * 0.92]);
      const right = K.unit(K.cross([0, 1, 0], sun)), up = K.cross(sun, right);
      for (let i = 0; i < 3; i++) { light[i * 4] = right[i] / BOX; light[i * 4 + 1] = up[i] / BOX; light[i * 4 + 2] = -sun[i] / (BOX * 2); }
      light[15] = 1;
    }

    // ---- the dancers
    const HOME = [{ band: [0, 0.26], r: 1.15, low: -0.4, high: 0.75 }, { band: [0.24, 0.62], r: 1.25, low: -0.4, high: 0.95 }, { band: [0.6, 1], r: 1.35, low: 0, high: 1.15 }];
    const troupe = HOME.map((home, i) => ({ home, a: i * 2.1, way: i % 2 ? -1 : 1, x: [0, 0, 0], v: [0, 0, 0], was: [0, 0, 0], goal: [0, 0, 0], lvl: 0, mean: 0.2, kick: 0, wait: 0, tall: 0.5 }));
    const rnd = K.random(4242);
    let orbit = 0.4, push = 0, calm = 1, tip = 0;

    return ({ S, pal, dt, time, w, h, aspect, beat, snap, hist }) => {
      const n = clamp(Math.round(S.dancers), 1, 3);
      grains(clamp(Math.round(S.amount), 14, 20), n);
      const still = music.level < 0.012;
      calm += ((still ? 1 : 0) - calm) * (1 - Math.exp(-dt * (still ? 1.2 : 6)));
      push += (beat - push) * (1 - Math.exp(-dt * 40));

      troupe.forEach((t, i) => {
        if (i >= n) return;
        const [a, b] = n === 1 ? [0, 1] : n === 2 ? [i * 0.42, 0.42 + i * 0.58] : t.home.band;
        let s = 0, m = 0, top = 0;
        for (let j = 0; j < 14; j++) { const f = a + ((j + 0.5) / 14) * (b - a), v = music.get(f); s += v / 14; m += v * j; top += v; }
        const middle = top > 0.05 ? m / top / 13 : 0.4; // where in its bands the music lies: how high it dances
        t.lvl += (s - t.lvl) * (1 - Math.exp(-dt * (s > t.lvl ? 28 : 6)));
        t.wait -= dt;
        // a hit in its own bands; the bass dancer and one alone go by the beat
        const own = i === 0 || n === 1 ? beat > 0.92 : (n === 3 && i === 2 && snap > 0.92) || s > t.mean * 1.18 + 0.03;
        t.mean += (s - t.mean) * (1 - Math.exp(-dt * 1.8));
        if (own && t.wait < 0 && !still) {
          t.wait = i === 2 ? 0.2 : 0.24;
          t.kick = 1;
          // somewhere else around the stage, now and then back the way it came
          if (rnd() < 0.22) t.way = -t.way;
          t.a += t.way * (1.05 + rnd() * 1.25) * S.dance;
          t.tall = clamp(middle * 0.75 + rnd() * 0.45, 0, 1);
        }
        t.kick *= Math.exp(-dt * 6.5);
        t.a += dt * t.way * (0.22 + 1.5 * t.lvl) * (1 - 0.75 * calm);
        const r = t.home.r * (n === 1 ? 1.12 : 1) * (0.62 + 0.5 * t.lvl + 0.18 * Math.sin(time * 0.43 + i * 2)) * (1 - 0.45 * calm);
        const y = t.home.low + (t.home.high - t.home.low) * (0.25 + 0.75 * t.tall) + Math.sin(time * 1.1 + i * 2.2) * 0.12;
        t.goal = [Math.cos(t.a) * r, y * (1 - 0.6 * calm), Math.sin(t.a) * r * 0.8];
        // on a spring, so a leap starts at once and lands softly
        const stiff = 34 + 40 * t.lvl, soft = 2 * Math.sqrt(stiff) * 0.82, steps = dt > 0.03 ? 3 : 1, q = dt / steps;
        t.was = t.x.slice();
        for (let k = 0; k < steps; k++) for (let j = 0; j < 3; j++) { t.v[j] += ((t.goal[j] - t.x[j]) * stiff - t.v[j] * soft) * q; t.x[j] += t.v[j] * q; }
        if (fresh) t.was = t.x.slice();
      });
      const now = new Float32Array(9), was = new Float32Array(9), rush = new Float32Array(9), lead = new Float32Array(12);
      troupe.forEach((t, i) => {
        now.set(t.x, i * 3);
        was.set(t.was, i * 3);
        rush.set(t.v.map((v) => clamp(v, -6, 6)), i * 3);
        lead.set([t.lvl, t.kick * S.punch * (1 - calm), (n === 1 ? 0.17 : 0.13) * (0.72 + 0.75 * t.lvl + 0.35 * t.kick * S.punch), 1 + i * 0.22 * (n > 1 ? 1 : 0)], i * 4);
      });

      // ---- fly
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.viewport(0, 0, W, H);
      sets.reverse();
      gl.bindFramebuffer(gl.FRAMEBUFFER, sets[0].fb);
      sim.use({ ...hist, u_pos: [0, sets[1].tex], u_now: now, u_was: was, u_push: rush, u_lead: lead, u_n: n, u_dt: Math.min(dt, 0.04), u_time: time, u_whirl: S.whirl, u_detail: S.detail, u_life: S.life, u_burst: S.burst, u_calm: calm });
      post.quad();
      fresh = false;

      // ---- the shadows
      orbit += dt * 0.11 * S.turn * (1 + 0.9 * music.level);
      shine(orbit - 1.05);
      gl.bindVertexArray(none);
      const count = W * H, dense = Math.pow(2, (18 - Math.log2(count)) / 2.6) * S.size;
      if (!S.glow) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, mapFb);
        gl.viewport(0, 0, SIDE, SIDE);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        map.use({ u_pos: [0, sets[0].tex], u_light: light, u_w: W, u_pt: clamp(1.6 * dense, 1, 8) });
        gl.drawArrays(gl.POINTS, 0, count);
      }

      // ---- look
      tip += (clamp(music.bass, 0, 1) - tip) * (1 - Math.exp(-dt * 1.5));
      const far = 3.75 * S.distance * (1 - 0.035 * push), high = 0.62 + 0.28 * Math.sin(time * 0.13);
      const cam = K.camera({ eye: [Math.sin(orbit) * far, high, Math.cos(orbit) * far], target: [0, 0.02 + 0.05 * tip, 0], fov: 46, aspect, fit: 1.25, wide: 0.6 });
      const all = { ...K.camUniforms(cam), u_map: [2, mapTex], u_light: light, u_shade: S.glow ? 0 : S.shade, u_now: now, u_lead: lead, u_n: n, u_bg: pal.bg, u_c1: pal.c1, u_c2: pal.c2, u_c3: pal.c3, u_core: pal.core, u_glowk: S.glow ? 1 : 0, u_beat: push, u_sun: sun };
      gl.disable(gl.DEPTH_TEST);
      inks.bind();
      tint.use({ ...hist, ...all, u_pos: [0, sets[0].tex] });
      post.quad();
      post.begin();
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      room.use({ ...all, u_floor: S.ground ? 1 : 0 });
      post.quad();
      if (S.glow) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
      else { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); }
      gl.bindVertexArray(none);
      grain.use({ ...hist, ...all, u_pos: [0, sets[0].tex], u_old: [1, sets[1].tex], u_ink: [3, inks.tex], u_w: W, u_size: dense, u_streak: S.streak * 2.6 * Math.min(1.6, 0.0167 / dt), u_aspect: aspect, u_scale: 1 / cam.tan, u_px: 0.9 / h, u_dim: 0.5 * Math.pow(2, 18) / count / S.size });
      gl.drawArrays(gl.TRIANGLES, 0, count * 3);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      post.end({ bloom: S.bloom * (0.8 + 0.5 * push), fringe: 0.25 * push, vignette: S.palette === 'ink' ? 0.25 : 0.5, exposure: 1, time });
    };
  });
})();
