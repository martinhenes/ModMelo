/* ==========================================================================
   ModMelo plugin: Space Warp
   A flight through space at warp speed (WebGL 2): streaks of stars rushing past and the glowing
   clouds of a nebula round a tunnel, faster with the music, and in the middle a circular
   oscilloscope: the wave (or the spectrum) drawn round a ring. Its own code, no libraries.
   Licence: GPL-2.0-or-later (as ModMelo).

   Each frame: the scene (the nebula as a full-screen pass, then the stars as instanced streaks,
   their light added up) into a texture with mipmaps; then the picture: the scene with its glow
   (the coarse mipmaps) and colour fringes, the ring on top.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // ------------------------------------------------------------------ settings
  const PALETTES = {
    hyperspace: { bg: '#05030f', c: ['#2347ff', '#a03cff', '#ff7a1f'] },
    starfield: { bg: '#020206', c: ['#9fb6ff', '#ffffff', '#ffe2b8'] },
    inferno: { bg: '#090201', c: ['#a3110a', '#ff5a14', '#ffc13b'] },
    aurora: { bg: '#010607', c: ['#0f9e74', '#27e0ff', '#7b5cff'] },
    synth: { bg: '#0a0214', c: ['#ff2bd6', '#2bd9ff', '#8a3bff'] },
    ice: { bg: '#01040a', c: ['#1c5cff', '#5ee7ff', '#e0f4ff'] },
    gold: { bg: '#050302', c: ['#8a3d00', '#ffb02e', '#fff0c2'] },
    rainbow: { bg: '#030305', c: ['#ff0000', '#00ff00', '#0000ff'], rainbow: true }
  };

  const DEFAULTS = {
    variant: 'hyperspace',
    // flight
    speed: 0.5,
    musicBoost: 0.5,
    beatSurge: 0.3,
    stars: 5000,
    streak: 1,
    starBright: 1,
    starSize: 1,
    whiteCores: 0.6,
    hole: 0.6,
    // nebula
    nebula: true,
    nebulaBright: 1,
    nebulaDetail: 4,
    twist: 0.4,
    variety: 0.8,
    nebulaHole: 0.5,
    // camera
    roll: 0.06,
    wander: 0.4,
    bend: 0.5,
    lookX: 0,
    lookY: 0,
    fov: 75,
    shake: 0.25,
    // colour
    palette: 'hyperspace',
    custom1: '#2347ff',
    custom2: '#a03cff',
    custom3: '#ff7a1f',
    customBg: '#05030f',
    brightness: 1,
    hue: 0,
    saturation: 1,
    hueSpeed: 0,
    flash: 0.3,
    // the ring
    ring: true,
    ringMode: 'wave',
    ringRadius: 0.4,
    ringAmp: 0.14,
    ringSides: 8,
    ringRound: 0.3,
    ringMirror: true,
    ringSmooth: 0.15,
    ringDetail: 0.5,
    ringWidth: 1.4,
    ringGlow: 0.8,
    ringColor: 'white',
    ringCustom: '#ffffff',
    ringBright: 1,
    ringPulse: 0.5,
    ringSpin: 0,
    ringTilt: 0,
    ringDark: 0.7,
    // effects
    bloom: 1,
    aberration: 0.5,
    vignette: 0.5,
    grain: 0.03,
    loRes: false
  };

  const VARIANTS = {
    hyperspace: {},
    starfield: {
      palette: 'starfield', nebula: false, stars: 9000, streak: 0.7, starSize: 0.8, whiteCores: 1, hole: 0.2,
      ringMode: 'spectrum', ringSides: 0, ringAmp: 0.16, ringColor: 'white', roll: 0, bend: 0.2, aberration: 0.2
    },
    inferno: {
      palette: 'inferno', speed: 0.85, musicBoost: 0.8, twist: 0.9, ringColor: 'palette', ringSides: 6, ringRound: 0.4,
      ringMode: 'both', flash: 0.5, bloom: 1.3, nebulaBright: 1.2
    },
    aurora: {
      palette: 'aurora', speed: 0.3, twist: 1.4, roll: 0.12, wander: 0.8, ringSides: 0, ringMode: 'wave',
      ringColor: 'palette', ringSmooth: 0.6, stars: 3000, nebulaBright: 1.3
    },
    synth: {
      palette: 'synth', ringSides: 6, ringRound: 0.2, ringMode: 'spectrum', ringMirror: true, roll: -0.1, bend: 1,
      aberration: 1, ringColor: 'palette'
    },
    ice: {
      palette: 'ice', speed: 0.45, ringSides: 12, ringRound: 0.7, ringMode: 'both', variety: 0.4, hole: 0.9,
      nebulaHole: 0.8, ringDark: 0.85
    },
    gold: {
      palette: 'gold', speed: 0.4, stars: 4000, ringSides: 0, ringMode: 'wave', ringAmp: 0.11, ringColor: 'palette',
      twist: 0.2, roll: 0.03, variety: 0.5
    }
  };

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const own = () => ({ variant: 'custom' });
  const pct = (v) => `${Math.round(v * 100)} %`;
  const x2 = (v) => Number(v).toFixed(2);
  const deg = (v) => `${Math.round(v)}°`;
  const R = (key, en, cs, min, max, step, format, extra) => Object.assign({ key, type: 'range', label: L(en, cs), min, max, step, format, apply: own }, extra || {});
  const T = (key, en, cs, extra) => Object.assign({ key, type: 'toggle', label: L(en, cs), apply: own }, extra || {});
  const H = (en, cs) => ({ type: 'heading', label: L(en, cs) });
  const isCustom = (s) => s.palette === 'custom';
  const ringOn = (s) => s.ring;

  const FIELDS = [
    {
      key: 'variant', type: 'select', label: L('Variant', 'Varianta'),
      options: [
        opt('hyperspace', '1 · Hyperspace', '1 · Hyperprostor'), opt('starfield', '2 · Starfield', '2 · Hvězdné pole'),
        opt('inferno', '3 · Inferno', '3 · Peklo'), opt('aurora', '4 · Aurora', '4 · Polární záře'),
        opt('synth', '5 · Synthwave', '5 · Synthwave'), opt('ice', '6 · Ice', '6 · Led'), opt('gold', '7 · Gold', '7 · Zlato'),
        opt('custom', 'Own settings', 'Vlastní nastavení')
      ],
      apply: (v) => (VARIANTS[v] ? Object.assign({}, DEFAULTS, VARIANTS[v], { variant: v }) : { variant: v })
    },

    H('Flight', 'Let'),
    R('speed', 'Speed', 'Rychlost', 0, 4, 0.05, x2),
    R('musicBoost', 'Faster with the music', 'Zrychlení s hudbou', 0, 2, 0.05, pct),
    R('beatSurge', 'Surge on the beat', 'Zrychlení do rytmu', 0, 2, 0.05, pct),
    R('stars', 'Number of stars', 'Počet hvězd', 0, 12000, 100, (v) => `${v}`),
    R('streak', 'Length of the streaks', 'Délka šmouh', 0, 3, 0.05, x2),
    R('starSize', 'Thickness of the stars', 'Tloušťka hvězd', 0.2, 3, 0.05, x2),
    R('starBright', 'Brightness of the stars', 'Jas hvězd', 0, 3, 0.05, x2),
    R('whiteCores', 'White-hot cores', 'Bíle žhavé středy', 0, 1, 0.05, pct),
    R('hole', 'Empty middle', 'Prázdný střed', 0, 2, 0.05, x2, { hint: L('How far from the middle the stars fly', 'Jak daleko od středu hvězdy letí') }),

    H('Nebula', 'Mlhovina'),
    T('nebula', 'Clouds of the nebula', 'Mraky mlhoviny'),
    R('nebulaBright', 'Brightness', 'Jas', 0, 3, 0.05, x2, { show: (s) => s.nebula }),
    R('nebulaDetail', 'Detail', 'Podrobnost', 1, 5, 1, (v) => `${v}`, { show: (s) => s.nebula, hint: L('More is finer and needs more power', 'Víc je jemnější a potřebuje víc výkonu') }),
    R('twist', 'Twist', 'Zkroucení', -3, 3, 0.05, x2, { show: (s) => s.nebula }),
    R('variety', 'Mix of the colours', 'Míchání barev', 0, 2, 0.05, x2, { show: (s) => s.nebula }),
    R('nebulaHole', 'Dark middle', 'Tmavý střed', 0, 1.5, 0.05, x2, { show: (s) => s.nebula }),

    H('Camera', 'Kamera'),
    R('roll', 'Turning round', 'Otáčení', -1, 1, 0.01, x2),
    R('wander', 'Wandering', 'Bloudění', 0, 2, 0.05, x2, { hint: L('Where the tunnel goes moves slowly', 'Konec tunelu se pomalu posouvá') }),
    R('bend', 'Bends of the tunnel', 'Zatáčky tunelu', 0, 3, 0.05, x2),
    R('lookX', 'Looking left–right', 'Pohled vlevo–vpravo', -1, 1, 0.01, x2),
    R('lookY', 'Looking down–up', 'Pohled dolů–nahoru', -1, 1, 0.01, x2),
    R('fov', 'Field of view', 'Zorný úhel', 30, 140, 1, deg),
    R('shake', 'Shake on the beat', 'Otřes do rytmu', 0, 1, 0.05, pct),

    H('Colour', 'Barva'),
    {
      key: 'palette', type: 'select', label: L('Colours', 'Barvy'), apply: own,
      options: [
        opt('hyperspace', 'Hyperspace', 'Hyperprostor'), opt('starfield', 'White stars', 'Bílé hvězdy'), opt('inferno', 'Inferno', 'Peklo'),
        opt('aurora', 'Aurora', 'Polární záře'), opt('synth', 'Synthwave', 'Synthwave'), opt('ice', 'Ice', 'Led'), opt('gold', 'Gold', 'Zlato'),
        opt('rainbow', 'Rainbow', 'Duha'), opt('custom', 'Own colours', 'Vlastní barvy')
      ]
    },
    { key: 'custom1', type: 'color', label: L('Colour 1', 'Barva 1'), show: isCustom, apply: own },
    { key: 'custom2', type: 'color', label: L('Colour 2', 'Barva 2'), show: isCustom, apply: own },
    { key: 'custom3', type: 'color', label: L('Colour 3', 'Barva 3'), show: isCustom, apply: own },
    { key: 'customBg', type: 'color', label: L('Background', 'Pozadí'), show: isCustom, apply: own },
    R('brightness', 'Brightness', 'Jas', 0.2, 3, 0.05, x2),
    R('hue', 'Shift of the hue', 'Posun odstínu', -180, 180, 1, deg),
    R('saturation', 'Saturation', 'Sytost', 0, 2, 0.05, pct),
    R('hueSpeed', 'Turning of the colours', 'Otáčení barev', 0, 2, 0.05, x2),
    R('flash', 'Flash on the beat', 'Záblesk do rytmu', 0, 1, 0.05, pct),

    H('Circular oscilloscope', 'Kruhový osciloskop'),
    T('ring', 'The ring', 'Kruh'),
    {
      key: 'ringMode', type: 'select', label: L('It shows', 'Ukazuje'), apply: own, show: ringOn,
      options: [opt('wave', 'The wave', 'Vlnu'), opt('spectrum', 'The spectrum', 'Spektrum'), opt('both', 'Both', 'Obojí')]
    },
    R('ringRadius', 'Size', 'Velikost', 0.1, 0.9, 0.01, x2, { show: ringOn }),
    R('ringAmp', 'Height of the wave', 'Výška vlny', 0, 0.6, 0.005, x2, { show: ringOn }),
    R('ringSides', 'Corners', 'Rohy', 0, 12, 1, (v) => (Number(v) ? `${v}` : '○'), { show: ringOn, hint: L('0 = a circle', '0 = kruh') }),
    R('ringRound', 'Rounded corners', 'Zaoblení rohů', 0, 1, 0.01, pct, { show: (s) => s.ring && s.ringSides > 2 }),
    T('ringMirror', 'Mirrored left and right', 'Zrcadlově vlevo a vpravo', { show: ringOn }),
    R('ringDetail', 'Fine detail of the wave', 'Jemnost vlny', 0, 1, 0.01, pct, { show: (s) => s.ring && s.ringMode !== 'spectrum', hint: L('Less of the slow swells, more of the spikes', 'Méně pomalých vln, víc špiček') }),
    R('ringSmooth', 'Smoothness', 'Hladkost', 0, 1, 0.01, pct, { show: ringOn }),
    R('ringWidth', 'Thickness of the line', 'Tloušťka čáry', 0.5, 6, 0.1, (v) => Number(v).toFixed(1), { show: ringOn }),
    R('ringGlow', 'Glow', 'Záře', 0, 2, 0.05, x2, { show: ringOn }),
    {
      key: 'ringColor', type: 'select', label: L('Colour of the ring', 'Barva kruhu'), apply: own, show: ringOn,
      options: [opt('white', 'White', 'Bílá'), opt('palette', 'From the colours', 'Podle barev'), opt('custom', 'Own', 'Vlastní')]
    },
    { key: 'ringCustom', type: 'color', label: L('Own colour of the ring', 'Vlastní barva kruhu'), show: (s) => s.ring && s.ringColor === 'custom', apply: own },
    R('ringBright', 'Brightness of the ring', 'Jas kruhu', 0, 3, 0.05, x2, { show: ringOn }),
    R('ringPulse', 'Pulse with the bass', 'Pulzování s basy', 0, 2, 0.05, pct, { show: ringOn }),
    R('ringSpin', 'Spinning', 'Točení', -1, 1, 0.01, x2, { show: ringOn }),
    R('ringTilt', 'Turned', 'Natočení', -180, 180, 1, deg, { show: ringOn }),
    R('ringDark', 'Dark inside', 'Tma uvnitř', 0, 1, 0.01, pct, { show: ringOn }),


    H('Effects', 'Efekty'),
    R('bloom', 'Glow of the light', 'Záře světla', 0, 3, 0.05, x2),
    R('aberration', 'Colour fringes', 'Barevné okraje', 0, 3, 0.05, x2),
    R('vignette', 'Vignette', 'Vinětace', 0, 1, 0.01, pct),
    R('grain', 'Film grain', 'Zrno', 0, 0.3, 0.005, pct),
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
  ];

  // ------------------------------------------------------------------ shaders
  const FULL = `#version 300 es
  void main() {
    vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(p, 0.0, 1.0);
  }`;

  // a palette of three colours round a circle (c1 → c2 → c3 → c1), or the rainbow
  const PAL = `
  uniform vec3 u_c1, u_c2, u_c3;
  uniform float u_rainbow, u_hueT;
  vec3 pal(float x) {
    x = fract(x);
    if (u_rainbow > 0.5) return clamp(abs(fract(x + u_hueT + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    // each colour pure over most of its third, a short blend to the next (no muddy mixes)
    x *= 3.0;
    if (x < 1.0) return mix(u_c1, u_c2, smoothstep(0.55, 1.0, x));
    if (x < 2.0) return mix(u_c2, u_c3, smoothstep(0.55, 1.0, x - 1.0));
    return mix(u_c3, u_c1, smoothstep(0.55, 1.0, x - 2.0));
  }`;

  // the nebula: clouds stretched along the tunnel, coming towards the camera
  const NEB = `#version 300 es
  precision highp float;
  uniform vec2 u_res, u_vp;
  uniform float u_travel, u_detail, u_twist, u_variety, u_roll, u_bright, u_level, u_hole, u_f;
  uniform vec3 u_bg;
  ${PAL}
  out vec4 o;
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5, s = 0.0, n = 0.0;
    for (int i = 0; i < 5; i++) {
      if (float(i) >= u_detail) break;
      s += a * noise(p);
      n += a;
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return s / n;
  }
  void main() {
    vec2 p = (gl_FragCoord.xy * 2.0 - u_res) / u_res.y - u_vp;
    float c = cos(-u_roll), s = sin(-u_roll);
    p = mat2(c, s, -s, c) * p;
    float r = length(p);
    float a = atan(p.y, p.x);
    // a wall of clouds 3 units round the tunnel: the depth it is seen at, and so its place
    float z = 3.0 * u_f / max(r, 0.015);
    float a2 = a + u_twist * z * 0.012;
    vec3 q = vec3(cos(a2) * 2.4, sin(a2) * 2.4, (z + u_travel) * 0.06);
    float n = fbm(q);
    float n2 = fbm(q * vec3(1.6, 1.6, 0.6) + 7.3);
    float streak = pow(clamp(n * 2.1 - 0.8, 0.0, 1.0), 2.0);
    float glow = pow(clamp(n2 * 1.6 - 0.6, 0.0, 1.0), 3.0);
    float par = (n2 - 0.5) * u_variety * 4.0 + a / 6.2832 + z * 0.004;
    vec3 col = pal(par) * (streak * 2.2 + glow * 1.0);
    // dark far away in the middle, the clouds come out towards the edges
    col *= smoothstep(u_hole * 0.25, u_hole * 0.25 + 0.75, r) * u_bright * (0.65 + 0.9 * u_level);
    o = vec4(u_bg + col, 1.0);
  }`;

  // the stars: each a streak from where it is now back to where it was a moment ago
  const STAR_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec4 a_seed;
  uniform vec2 u_res, u_vp, u_bend;
  uniform float u_travel, u_len, u_depth, u_rmin, u_size, u_roll, u_f;
  out vec2 v_q;
  out float v_b;
  out float v_c;
  vec2 bent(vec2 w, float z) { return w + u_bend * z * z * 0.004; }
  void main() {
    int k = gl_VertexID;
    float z = mod(a_seed.z * u_depth - u_travel, u_depth) + 0.3;
    float zt = z + u_len;
    float ang = a_seed.x * 6.2832;
    float rad = u_rmin + 0.25 + pow(a_seed.y, 1.6) * 4.0;
    vec2 w = vec2(cos(ang), sin(ang)) * rad;
    vec2 Hd = bent(w, z) / z * u_f;
    vec2 Tl = bent(w, zt) / zt * u_f;
    float c = cos(u_roll), s = sin(u_roll);
    mat2 rot = mat2(c, s, -s, c);
    Hd = rot * Hd + u_vp;
    Tl = rot * Tl + u_vp;
    vec2 d = Hd - Tl;
    float len = length(d);
    vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float wid = max(u_size * (0.0015 + 0.012 / z), 1.6 / u_res.y);
    float along = (k == 0 || k == 1) ? 0.0 : 1.0;
    float side = (k == 0 || k == 2) ? -1.0 : 1.0;
    vec2 P = mix(Hd + dir * wid, Tl - dir * wid, along) + nrm * side * wid;
    gl_Position = vec4(P.x * u_res.y / u_res.x, P.y, 0.0, 1.0);
    v_q = vec2(along, side);
    // they come out of the dark far away and go past the camera
    v_b = smoothstep(u_depth + 0.3, u_depth * 0.55, z) * smoothstep(0.3, 0.9, z) * clamp(2.5 / z, 0.04, 1.6);
    v_c = a_seed.w;
  }`;

  const STAR_FS = `#version 300 es
  precision highp float;
  in vec2 v_q;
  in float v_b;
  in float v_c;
  uniform float u_bright, u_white;
  ${PAL}
  out vec4 o;
  void main() {
    float prof = exp(-v_q.y * v_q.y * 3.5);
    float along = pow(1.0 - v_q.x, 1.6);
    vec3 col = mix(pal(v_c), vec3(1.0), u_white * prof * prof * along);
    o = vec4(col * prof * along * v_b * u_bright, 1.0);
  }`;

  // the picture: the scene with its glow, and the ring
  const OUT = `#version 300 es
  precision highp float;
  uniform sampler2D u_scene, u_ring;
  uniform vec2 u_res, u_center;
  uniform float u_bloom, u_ca, u_vignette, u_grain, u_time, u_flash, u_maxLod, u_bright;
  uniform float u_ringOn, u_ringW, u_ringGlow, u_dark, u_ringBright;
  uniform vec3 u_ringCol;
  out vec4 o;
  float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
  // point i (0..511, round) of the ring
  vec2 ringPt(float i) {
    float t = (i + 0.5) / 512.0;
    float r = texture(u_ring, vec2(t, 0.5)).r;
    return r * vec2(cos(t * 6.2832), sin(t * 6.2832));
  }
  float seg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
    return length(pa - ba * h);
  }
  void main() {
    vec2 uv = gl_FragCoord.xy / u_res;
    // colour fringes: red out, blue in, more towards the edges
    vec2 off = (uv - 0.5) * u_ca * 0.012;
    vec3 col = vec3(texture(u_scene, uv + off).r, texture(u_scene, uv).g, texture(u_scene, uv - off).b);
    vec3 bl = textureLod(u_scene, uv, min(u_maxLod, 2.5)).rgb * 0.45 + textureLod(u_scene, uv, min(u_maxLod, 4.5)).rgb * 0.35
      + textureLod(u_scene, uv, min(u_maxLod, 6.5)).rgb * 0.3;
    col += bl * u_bloom;
    col *= u_bright;
    col += vec3(u_flash) * 0.3 * (0.5 + bl);

    // the ring in units of the shorter side: it fits a tall window too
    float unit = min(u_res.x, u_res.y);
    vec2 p = (gl_FragCoord.xy * 2.0 - u_res) / unit - u_center;
    float rho = length(p);
    float px = 2.0 / unit;
    vec3 add = vec3(0.0);
    if (u_ringOn > 0.5) {
      float a = fract(atan(p.y, p.x) / 6.2832 + 1.0);
      float rc = texture(u_ring, vec2(a, 0.5)).r;
      // the distance to the line: to the nearest of its segments round this angle (so spikes
      // stay as thick as the rest and their glow stays at the line)
      float i0 = floor(a * 512.0);
      vec2 prev = ringPt(i0 - 12.0);
      float d = 1e3;
      for (int k = -11; k <= 12; k++) {
        vec2 cur = ringPt(i0 + float(k));
        d = min(d, seg(p, prev, cur));
        prev = cur;
      }
      col *= 1.0 - u_dark * smoothstep(rc + 0.01, rc - 0.08, rho);
      float w = u_ringW * px * 0.5;
      float core = 1.0 - smoothstep(w, w + px * 1.2, d);
      float glow = exp(-d / (0.004 + 0.03 * u_ringGlow)) * u_ringGlow * 0.55 + exp(-d / (0.0025 + 0.004 * u_ringGlow)) * 0.5 * u_ringGlow;
      add += u_ringCol * (core + glow) * u_ringBright;
    }
    col += add;
    col = 1.0 - exp(-col * 1.15);
    col *= 1.0 - u_vignette * smoothstep(0.55, 1.7, length((uv - 0.5) * vec2(u_res.x / u_res.y, 1.0) * 2.0));
    col += (hash(gl_FragCoord.xy + fract(u_time * 7.13) * 113.0) - 0.5) * u_grain;
    o = vec4(max(col, 0.0), 1.0);
  }`;

  // ------------------------------------------------------------------ helpers
  const hexRgb = (h) => {
    const n = parseInt(String(h).replace('#', ''), 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };
  function adjust(c, a, s) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const g = [c[0] - l, c[1] - l, c[2] - l];
    const k = 0.57735;
    const cos = Math.cos(a), sin = Math.sin(a);
    const kg = k * (g[0] + g[1] + g[2]);
    const cr = [k * (g[2] - g[1]), k * (g[0] - g[2]), k * (g[1] - g[0])];
    return g.map((x, i) => Math.max(0, l + (x * cos + cr[i] * sin + k * kg * (1 - cos)) * s));
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  function program(gl, vs, fs, attrib) {
    const make = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
    if (attrib) gl.bindAttribLocation(p, 0, attrib);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const U = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name;
      U[name] = gl.getUniformLocation(p, name);
    }
    return { p, U };
  }

  const N = 512; // points of the ring
  const MAX_STARS = 12000;
  const DEPTH = 40;

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      const eff = (s) => (VARIANTS[s.variant] ? Object.assign({}, s, DEFAULTS, VARIANTS[s.variant], { variant: s.variant, loRes: !!s.loRes }) : Object.assign({}, DEFAULTS, s));
      let S = eff(host.settings);
      const root = host.root;
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
      root.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
      if (!gl) throw new Error('WebGL 2 is not available here');

      const neb = program(gl, FULL, NEB);
      const star = program(gl, STAR_VS, STAR_FS, 'a_seed');
      const out = program(gl, FULL, OUT);
      const vaoFull = gl.createVertexArray();

      // the stars: four random numbers each (angle, distance from the middle, depth, colour)
      const vaoStars = gl.createVertexArray();
      gl.bindVertexArray(vaoStars);
      const seeds = new Float32Array(MAX_STARS * 4);
      for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
      const sb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, sb);
      gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.bindVertexArray(null);

      // the ring's radius round the circle
      const ringData = new Float32Array(N);
      const ringTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, ringTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, N, 1, 0, gl.RED, gl.FLOAT, ringData);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      // the scene, with mipmaps for the glow
      let scene = null;
      function buildScene(w, h) {
        if (scene && scene.w === w && scene.h === h) return;
        if (scene) { gl.deleteTexture(scene.tex); gl.deleteFramebuffer(scene.fb); }
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
        gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, w, h);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        scene = { w, h, tex, fb, levels };
      }

      // the sound
      const audio = host.audio;
      const an = audio.context.createAnalyser();
      an.fftSize = 2048;
      an.smoothingTimeConstant = 0.5;
      an.minDecibels = -90;
      an.maxDecibels = -22;
      audio.source.connect(an);
      const bins = new Uint8Array(an.frequencyBinCount);
      const td = new Float32Array(an.fftSize);
      const binHz = audio.context.sampleRate / an.fftSize;
      const binOf = (f) => clamp(Math.round(f / binHz), 1, bins.length - 1);
      const BANDS = [[30, 150], [150, 800], [800, 4000], [4000, 12000]].map(([a, b]) => [binOf(a), binOf(b)]);
      const band = [0, 0, 0, 0];
      let level = 0, beat = 0, beatAvg = 0, sinceBeat = 1, gain = 0.3;
      const wave = new Float32Array(N), spec = new Float32Array(N), ring = new Float32Array(N), raw = new Float32Array(N);
      const sum = new Float64Array(N + 1);
      const low = new Float32Array(N), hp = new Float32Array(N);
      // the bin of each point of the ring's spectrum (a log scale)
      const specBin = (t) => binOf(40 * Math.pow(12000 / 40, clamp(t, 0, 1)));

      function listen(dt) {
        an.getByteFrequencyData(bins);
        for (let i = 0; i < 4; i++) {
          let s = 0;
          const [a, b] = BANDS[i];
          for (let k = a; k <= b; k++) s += bins[k];
          const x = clamp(Math.pow(s / (b - a + 1) / 255, 1.4) * 1.7, 0, 1.2);
          band[i] += (x - band[i]) * (x > band[i] ? 0.5 : 0.1);
        }
        level += ((band[0] + band[1] + band[2]) / 3 - level) * Math.min(1, dt * 4);
        sinceBeat += dt;
        beatAvg += (band[0] - beatAvg) * Math.min(1, dt * 1.5);
        if (band[0] > beatAvg * 1.3 + 0.06 && sinceBeat > 0.2) { beat = 1; sinceBeat = 0; }
        beat *= Math.exp(-dt * 5);
      }

      let spin = 0;
      function buildRing(dt) {
        // the wave, from a rising zero crossing so it stands still on a steady tone
        an.getFloatTimeDomainData(td);
        const span = 1024;
        let trig = 0;
        for (let i = 1; i < td.length - span; i++) if (td[i - 1] < 0 && td[i] >= 0) { trig = i; break; }
        let pk = 0;
        for (let i = 0; i < span; i++) pk = Math.max(pk, Math.abs(td[trig + i]));
        gain += (Math.max(0.05, pk) - gain) * (pk > gain ? 0.3 : 0.03);
        spin += dt * S.ringSpin * 0.5;
        const rot = (S.ringTilt / 360) + spin;
        // where on the wave and the spectrum each point of the ring is (0..1): mirrored, the
        // top is 0 and the bottom 1 on both sides; else once round, the ends joined
        for (let i = 0; i < N; i++) {
          const a = i / N;
          let t;
          if (S.ringMirror) t = Math.abs(((a - 0.25 - rot) % 1 + 1.5) % 1 - 0.5) * 2;
          else t = ((a - 0.25 - rot) % 1 + 1) % 1;
          const w = td[trig + Math.min(span - 1, Math.floor(t * span))] / gain;
          raw[i] = S.ringMirror ? w : w * Math.min(1, Math.min(t, 1 - t) * 12);
          const v = bins[specBin(S.ringMirror ? t : Math.abs(t * 2 - 1))] / 255;
          spec[i] = v > spec[i] ? v : spec[i] * 0.85 + v * 0.15;
        }
        // a mean of raw over i - r … i + r, round the circle
        sum[0] = 0;
        for (let i = 0; i < N; i++) sum[i + 1] = sum[i] + raw[i];
        const box = (i, r) => {
          let s = 0;
          const a = i - r, b = i + r + 1;
          if (a < 0) s += sum[N] - sum[N + a];
          if (b > N) s += sum[b - N];
          s += sum[Math.min(N, b)] - sum[Math.max(0, a)];
          return s / (2 * r + 1);
        };
        // fine detail: the slow swells (a wide mean) taken away; then smoothness across and in time
        for (let i = 0; i < N; i++) low[i] = box(i, 28);
        for (let i = 0; i < N; i++) hp[i] = raw[i] * (1 - S.ringDetail) + (raw[i] - low[i]) * 1.8 * S.ringDetail;
        sum[0] = 0;
        for (let i = 0; i < N; i++) sum[i + 1] = sum[i] + hp[i];
        const r = Math.round(S.ringSmooth * 10);
        const keep = Math.pow(S.ringSmooth * 0.8, dt * 60);
        for (let i = 0; i < N; i++) wave[i] = wave[i] * keep + box(i, r) * (1 - keep);
        // the shape: a circle, or a polygon with rounded corners, pulsing with the bass
        const n = Math.round(S.ringSides);
        const R0 = S.ringRadius * (1 + S.ringPulse * (band[0] * 0.12 + beat * 0.06));
        for (let i = 0; i < N; i++) {
          const ang = (i / N) * Math.PI * 2;
          let shape = 1;
          if (n >= 3) {
            const seg = (Math.PI * 2) / n;
            const x = ((ang - Math.PI / 2 - rot * Math.PI * 2) % seg + seg) % seg - seg / 2;
            const poly = Math.cos(Math.PI / n) / Math.cos(x);
            shape = 1 + (poly - 1) * (1 - S.ringRound) - (1 - S.ringRound) * 0.04;
          }
          // a soft limit: loud moments swell the ring, but not into huge lobes
          const w = Math.tanh(wave[i] * 1.1);
          const v = spec[i];
          const m = S.ringMode === 'spectrum' ? v * 1.6 : S.ringMode === 'both' ? w * 0.55 + v * 1.1 : w;
          ring[i] = Math.max(0.01, R0 * shape + S.ringAmp * m);
        }
        ringData.set(ring, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, ringTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 1, gl.RED, gl.FLOAT, ringData);
      }

      function resize() {
        const dpr = Math.min(2, window.devicePixelRatio || 1) * (S.loRes ? 0.5 : 1);
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      }

      const t0 = performance.now();
      let last = t0, travel = 0, roll = 0, camT = 0;
      const shake = [0, 0];
      function frame(now) {
        requestAnimationFrame(frame);
        const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
        last = now;
        const time = (now - t0) / 1000;
        resize();
        // the scene at three quarters of the size: it is soft anyway, and it is the costly part
        const sw = Math.max(1, Math.round(canvas.width * 0.75)), sh = Math.max(1, Math.round(canvas.height * 0.75));
        buildScene(sw, sh);
        listen(dt);
        buildRing(dt);

        // the flight
        const speed = S.speed * 7 * (1 + S.musicBoost * band[0] * 1.5) + S.beatSurge * beat * 25;
        travel += speed * dt;
        roll += S.roll * dt;
        camT += dt;
        const f = 1 / Math.tan((S.fov * Math.PI) / 360);
        const vp = [S.lookX * 0.6 + Math.sin(camT * 0.13) * S.wander * 0.18, S.lookY * 0.6 + Math.sin(camT * 0.17 + 1) * S.wander * 0.12];
        const bendA = camT * 0.09;
        const bend = [Math.cos(bendA) * S.bend, Math.sin(bendA * 1.3) * S.bend];
        const sk = beat * S.shake * 0.02;
        shake[0] = (Math.random() - 0.5) * sk;
        shake[1] = (Math.random() - 0.5) * sk;

        const pal = PALETTES[S.palette] || null;
        const hueA = ((S.hue + time * S.hueSpeed * 36) * Math.PI) / 180;
        const cols = (pal ? pal.c : [S.custom1, S.custom2, S.custom3]).map((h) => (pal && pal.rainbow ? hexRgb(h) : adjust(hexRgb(h), hueA, S.saturation)));
        const bg = hexRgb(pal ? pal.bg : S.customBg);
        const rainbow = pal && pal.rainbow ? 1 : 0;
        const hueT = S.hue / 360 + time * S.hueSpeed * 0.1;
        const palU = (U) => {
          gl.uniform3fv(U.u_c1, cols[0]);
          gl.uniform3fv(U.u_c2, cols[1]);
          gl.uniform3fv(U.u_c3, cols[2]);
          gl.uniform1f(U.u_rainbow, rainbow);
          gl.uniform1f(U.u_hueT, hueT);
        };

        // 1. the scene
        gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb);
        gl.viewport(0, 0, sw, sh);
        gl.disable(gl.BLEND);
        gl.bindVertexArray(vaoFull);
        gl.useProgram(neb.p);
        let U = neb.U;
        gl.uniform2f(U.u_res, sw, sh);
        gl.uniform2f(U.u_vp, vp[0] + shake[0], vp[1] + shake[1]);
        gl.uniform1f(U.u_travel, travel);
        gl.uniform1f(U.u_detail, S.nebula ? Math.round(S.nebulaDetail) : 0);
        gl.uniform1f(U.u_twist, S.twist);
        gl.uniform1f(U.u_variety, S.variety);
        gl.uniform1f(U.u_roll, roll);
        gl.uniform1f(U.u_bright, S.nebula ? S.nebulaBright : 0);
        gl.uniform1f(U.u_level, level);
        gl.uniform1f(U.u_hole, S.nebulaHole);
        gl.uniform1f(U.u_f, f);
        gl.uniform3fv(U.u_bg, bg);
        palU(U);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        const count = Math.min(MAX_STARS, Math.round(S.stars));
        if (count > 0) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.bindVertexArray(vaoStars);
          gl.useProgram(star.p);
          U = star.U;
          gl.uniform2f(U.u_res, sw, sh);
          gl.uniform2f(U.u_vp, vp[0] + shake[0], vp[1] + shake[1]);
          gl.uniform2f(U.u_bend, bend[0], bend[1]);
          gl.uniform1f(U.u_travel, travel);
          gl.uniform1f(U.u_len, Math.min(30, 0.04 + speed * S.streak * 0.06));
          gl.uniform1f(U.u_depth, DEPTH);
          gl.uniform1f(U.u_rmin, S.hole);
          gl.uniform1f(U.u_size, S.starSize);
          gl.uniform1f(U.u_roll, roll);
          gl.uniform1f(U.u_f, f);
          gl.uniform1f(U.u_bright, S.starBright);
          gl.uniform1f(U.u_white, S.whiteCores);
          palU(U);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
          gl.disable(gl.BLEND);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, scene.tex);
        gl.generateMipmap(gl.TEXTURE_2D);

        // 2. the picture
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.bindVertexArray(vaoFull);
        gl.useProgram(out.p);
        U = out.U;
        gl.uniform1i(U.u_scene, 0);
        gl.uniform1i(U.u_ring, 1);
        gl.uniform2f(U.u_res, canvas.width, canvas.height);
        gl.uniform2f(U.u_center, shake[0] * 0.5, shake[1] * 0.5);
        gl.uniform1f(U.u_bloom, S.bloom);
        gl.uniform1f(U.u_ca, S.aberration);
        gl.uniform1f(U.u_vignette, S.vignette);
        gl.uniform1f(U.u_grain, S.grain);
        gl.uniform1f(U.u_time, time);
        gl.uniform1f(U.u_flash, beat * S.flash);
        gl.uniform1f(U.u_maxLod, scene.levels - 1);
        gl.uniform1f(U.u_bright, S.brightness);
        gl.uniform1f(U.u_ringOn, S.ring ? 1 : 0);
        gl.uniform1f(U.u_ringW, S.ringWidth * Math.min(2, window.devicePixelRatio || 1));
        gl.uniform1f(U.u_ringGlow, S.ringGlow);
        gl.uniform1f(U.u_dark, S.ring ? S.ringDark : 0);
        gl.uniform1f(U.u_ringBright, S.ringBright);
        const rc = S.ringColor === 'custom' ? hexRgb(S.ringCustom) : S.ringColor === 'palette' ? cols[2].map((x, i) => Math.min(1, x * 0.7 + cols[1][i] * 0.3 + 0.15)) : [1, 1, 1];
        gl.uniform3fv(U.u_ringCol, rc);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      requestAnimationFrame(frame);

      host.onSettings((s) => {
        S = eff(s);
      });
      root.addEventListener('dblclick', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      });
    },

    settings: FIELDS
  });
})();
