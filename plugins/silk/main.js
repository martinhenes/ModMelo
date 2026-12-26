/* ==========================================================================
   ModMelo plugin: Silk Waves
   A ribbon of a hundred thin glowing lines, waved by the music (WebGL 2): it twists as it goes,
   so its lines spread apart and meet in bright knots, in a gradient of colours from one side to
   the other, over a starry sky with the soft glow of a nebula and drifting dust.
   Its own code, no libraries.
   Licence: GPL-2.0-or-later (as ModMelo).

   Each frame: the shape of each ribbon in a small texture (its middle line, its half width and
   its twist at 256 places across, made from the music), then every line as a thin strip of
   triangles, their light added up, into a texture with mipmaps; then the picture: the sky
   (stars, dust, glows), the lines and their glow from the coarse mipmaps.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // ------------------------------------------------------------------ settings
  // five colours from left to right, and the sky
  const PALETTES = {
    nebula: { bg: '#03051a', c: ['#3a6dff', '#2fe0ff', '#7a3cff', '#ff3ccf', '#ffb36b'] },
    ocean: { bg: '#010814', c: ['#0a3d91', '#1f8fd6', '#36e0e8', '#9ff3ff', '#ffffff'] },
    sunset: { bg: '#0c0310', c: ['#5b1a8f', '#c2268f', '#ff4f5e', '#ff9a3c', '#ffd66b'] },
    aurora: { bg: '#020a0c', c: ['#14b37d', '#3df0b0', '#29c6e6', '#6c5cff', '#c44bff'] },
    neon: { bg: '#07020f', c: ['#ff2bd6', '#a83bff', '#2b7bff', '#00f0ff', '#ff2bd6'] },
    fire: { bg: '#0b0302', c: ['#6e0b00', '#ff3d00', '#ff8a00', '#ffc23d', '#fff1b0'] },
    silver: { bg: '#04050a', c: ['#6b7486', '#b9c2d6', '#ffffff', '#b9c2d6', '#6b7486'] },
    rainbow: { bg: '#030308', c: ['#ff3b3b', '#ffd23b', '#3bff8a', '#3bb4ff', '#b43bff'] },
    dusk: { bg: '#070312', c: ['#e8c95a', '#ff9a6a', '#ff5f9e', '#e64bd0', '#a54bff'] },
    ice: { bg: '#02060c', c: ['#ffffff', '#bfe9ff', '#5cc8ff', '#2a7bff', '#bfe9ff'] },
    lava: { bg: '#080100', c: ['#3a0000', '#b3120a', '#ff4a00', '#ffb300', '#fff3c0'] },
    toxic: { bg: '#020802', c: ['#0c5c1a', '#2bff5a', '#c8ff2b', '#2bffd2', '#0c5c1a'] },
    candy: { bg: '#0b0410', c: ['#ff7ac8', '#ffd1ec', '#9bf3ff', '#c7a0ff', '#ff7ac8'] },
    gold: { bg: '#050302', c: ['#6b4400', '#c8901e', '#ffd66b', '#fff3c4', '#c8901e'] },
    blood: { bg: '#050002', c: ['#4a0010', '#c4002e', '#ff2a4f', '#ff9aa8', '#c4002e'] }
  };

  const DEFAULTS = {
    variant: 'p1',
    // ribbon
    lines: 71,
    lineWidth: 0.8,
    ribbonWidth: 0.18,
    widthWave: 0.22,
    twist: 0,
    twistSpeed: 0.25,
    edges: 0.9,
    depth: 0.5,
    ribbons: 1,
    spread: 0.35,
    strands: 0,
    layout: 'line',
    radius: 0.55,
    mirror: false,
    dashes: 0,
    // motion
    waveMode: 'flow',
    waveHeight: 0.4,
    waveCount: 1,
    speed: 0.4,
    reaction: 1,
    bassSwell: 0.6,
    smooth: 0.6,
    idle: 0.5,
    // camera
    angle: 0,
    posY: 0,
    zoom: 1,
    perspective: 0.5,
    sway: 0.3,
    // colour
    palette: 'dusk',
    custom1: '#3a6dff',
    custom2: '#2fe0ff',
    custom3: '#7a3cff',
    custom4: '#ff3ccf',
    custom5: '#ffb36b',
    customBg: '#03051a',
    brightness: 1,
    hue: 0,
    saturation: 1,
    hueSpeed: 0,
    colorFlow: 0,
    // sky
    stars: 0.6,
    twinkle: 0.5,
    dust: 0.5,
    glows: 0.7,
    // effects
    bloom: 0.8,
    vignette: 0.5,
    grain: 0.02,
    loRes: false
  };

  // numbered variants: 1 is the default (a flat ribbon, no twist); the others change it a lot
  const VARIANTS = {
    p1: {},
    p2: { angle: 90, ribbons: 3, spread: 0.55, palette: 'aurora', strands: 0.35, lines: 60, ribbonWidth: 0.25, waveHeight: 0.25, glows: 1.2 },
    p3: { layout: 'circle', radius: 0.5, ribbonWidth: 0.4, lines: 150, lineWidth: 0.6, palette: 'nebula', perspective: 1, twist: 1 },
    p4: { zoom: 0.5, ribbons: 3, spread: 0.3, palette: 'rainbow', stars: 1, dust: 1 },
    p5: { waveMode: 'wave', lines: 16, ribbonWidth: 0.03, lineWidth: 1.4, palette: 'toxic', mirror: true, smooth: 0.3 },
    p6: { hueSpeed: 1, palette: 'rainbow', colorFlow: 0.5, strands: 0.5, lines: 90 },
    p7: { reaction: 2, bassSwell: 2, speed: 1.5, waveCount: 3, palette: 'lava', waveHeight: 0.6, strands: 0.3 },
    p8: { layout: 'circle', dashes: 1, palette: 'rainbow', lines: 40, ribbonWidth: 0.2, radius: 0.6 },
    p9: { dashes: 0.6, twist: 1, palette: 'nebula', colorFlow: 0.3, ribbonWidth: 0.25 },
    p10: { palette: 'blood', strands: 0.6, lines: 80, waveHeight: 0.5, twist: 0.8, glows: 1.5 },
    p11: { angle: 90, strands: 1, lines: 60, palette: 'fire', ribbonWidth: 0.15 },
    p12: { layout: 'circle', ribbons: 4, spread: 0.12, palette: 'rainbow', radius: 0.45, lines: 20 },
    p13: { layout: 'circle', strands: 1, dashes: 0.8, lines: 120, lineWidth: 0.6, palette: 'lava', radius: 0.35, ribbonWidth: 0.4 }
  };

  // their names in the list (the keys stay p1…p13, as saved settings have them)
  const VARIANT_NAMES = {
    p1: ['Calm silk', 'Klidné hedvábí'],
    p2: ['Aurora curtain', 'Záclona polární záře'],
    p3: ['Nebula ring', 'Prstenec mlhoviny'],
    p4: ['Distant rainbow', 'Vzdálená duha'],
    p5: ['Mirrored oscilloscope', 'Zrcadlový osciloskop'],
    p6: ['Rainbow threads', 'Duhová vlákna'],
    p7: ['Lava storm', 'Lávová bouře'],
    p8: ['Ring of pulses', 'Prstenec pulzů'],
    p9: ['Pulsing silk', 'Pulzující hedvábí'],
    p10: ['Crimson threads', 'Karmínová vlákna'],
    p11: ['Fire curtain', 'Ohnivá záclona'],
    p12: ['Four rings', 'Čtyři prstence'],
    p13: ['Fireworks', 'Ohňostroj']
  };

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const own = () => ({ variant: 'custom' });
  const pct = (v) => `${Math.round(v * 100)} %`;
  const x2 = (v) => Number(v).toFixed(2);
  const deg = (v) => `${Math.round(v)}°`;
  const R = (key, en, cs, min, max, step, format, extra) => Object.assign({ key, type: 'range', label: L(en, cs), min, max, step, format, apply: own }, extra || {});
  const H = (en, cs) => ({ type: 'heading', label: L(en, cs) });
  const isCustom = (s) => s.palette === 'custom';

  const FIELDS = [
    {
      key: 'variant', type: 'select', label: L('Variant', 'Varianta'),
      options: Object.keys(VARIANTS).map((k, i) => opt(k, `${i + 1} · ${VARIANT_NAMES[k][0]}`, `${i + 1} · ${VARIANT_NAMES[k][1]}`)).concat(opt('custom', 'Own settings', 'Vlastní nastavení')),
      apply: (v) => (VARIANTS[v] ? Object.assign({}, DEFAULTS, VARIANTS[v], { variant: v }) : { variant: v })
    },

    H('Ribbon', 'Stuha'),
    R('lines', 'Number of lines', 'Počet čar', 8, 200, 1, (v) => `${v}`),
    R('lineWidth', 'Thickness of a line', 'Tloušťka čáry', 0.4, 4, 0.05, x2),
    R('ribbonWidth', 'Width of the ribbon', 'Šířka stuhy', 0.02, 0.7, 0.01, x2),
    R('widthWave', 'Wider and narrower', 'Rozšiřování a zužování', 0, 1, 0.01, pct),
    R('twist', 'Twists across', 'Zkroucení', 0, 5, 0.05, x2, { hint: L('Half turns from one side to the other', 'Půlotáčky zleva doprava') }),
    R('twistSpeed', 'Speed of the twist', 'Rychlost kroucení', -2, 2, 0.01, x2),
    R('edges', 'Brighter edges', 'Světlejší okraje', 0, 1, 0.01, pct),
    R('depth', 'Depth', 'Hloubka', 0, 1, 0.01, pct, { hint: L('The near side of the ribbon brighter than the far one', 'Bližší strana stuhy jasnější než vzdálená') }),
    R('ribbons', 'Number of ribbons', 'Počet stuh', 1, 6, 1, (v) => `${v}`),
    R('spread', 'Space between the ribbons', 'Rozestup stuh', 0, 1, 0.01, x2, { show: (s) => s.ribbons > 1 }),
    R('strands', 'Loose threads', 'Rozvolněná vlákna', 0, 1, 0.01, pct, { hint: L('Each line waves a little on its own, as hair or threads', 'Každá čára se vlní trochu po svém, jako vlasy nebo nitě') }),
    R('dashes', 'Pulses along the lines', 'Pulzy po čarách', 0, 1, 0.01, pct),
    {
      key: 'layout', type: 'select', label: L('Shape of the ribbon', 'Tvar stuhy'), apply: own,
      options: [opt('line', 'Across the screen', 'Přes obrazovku'), opt('circle', 'A ring', 'Prstenec')]
    },
    R('radius', 'Size of the ring', 'Velikost prstence', 0.15, 1.2, 0.01, x2, { show: (s) => s.layout === 'circle' }),
    { key: 'mirror', type: 'toggle', label: L('Mirrored', 'Zrcadlově'), hint: L('A copy turned upside down', 'Kopie obrácená vzhůru nohama'), apply: own },

    H('Motion', 'Pohyb'),
    {
      key: 'waveMode', type: 'select', label: L('Shape', 'Tvar'), apply: own,
      options: [opt('flow', 'Waves of the music', 'Vlny hudby'), opt('wave', 'The wave (oscilloscope)', 'Vlna (osciloskop)'), opt('spectrum', 'The spectrum', 'Spektrum')]
    },
    R('waveHeight', 'Height of the waves', 'Výška vln', 0, 1, 0.01, x2),
    R('waveCount', 'Number of waves', 'Počet vln', 0.3, 4, 0.05, x2, { show: (s) => s.waveMode === 'flow' }),
    R('speed', 'Speed', 'Rychlost', 0, 3, 0.01, x2, { show: (s) => s.waveMode === 'flow' }),
    R('reaction', 'Reaction to the music', 'Reakce na hudbu', 0, 2, 0.05, pct),
    R('bassSwell', 'Wider with the bass', 'Rozšíření s basy', 0, 2, 0.05, pct),
    R('idle', 'Movement in silence', 'Pohyb v tichu', 0, 1, 0.05, pct, { show: (s) => s.waveMode === 'flow' }),
    R('smooth', 'Smoothness', 'Hladkost', 0, 1, 0.01, pct),

    H('Camera', 'Kamera'),
    R('angle', 'Turned', 'Natočení', -90, 90, 1, deg),
    R('posY', 'Height on the screen', 'Výška na obrazovce', -0.8, 0.8, 0.01, x2),
    R('zoom', 'Zoom', 'Přiblížení', 0.4, 2.5, 0.01, x2),
    R('perspective', 'Perspective', 'Perspektiva', 0, 1.5, 0.01, x2),
    R('sway', 'Sway', 'Kolébání', 0, 1, 0.01, pct),

    H('Colour', 'Barva'),
    {
      key: 'palette', type: 'select', label: L('Colours', 'Barvy'), apply: own,
      options: [
        opt('dusk', 'Dusk', 'Soumrak'), opt('nebula', 'Nebula', 'Mlhovina'), opt('ocean', 'Ocean', 'Oceán'), opt('ice', 'Ice', 'Led'), opt('lava', 'Lava', 'Láva'),
        opt('toxic', 'Toxic', 'Jed'), opt('candy', 'Candy', 'Bonbón'), opt('gold', 'Gold', 'Zlato'), opt('blood', 'Blood', 'Krev'), opt('sunset', 'Sunset', 'Západ slunce'), opt('aurora', 'Aurora', 'Polární záře'),
        opt('neon', 'Neon', 'Neon'), opt('fire', 'Fire', 'Oheň'), opt('silver', 'Silver', 'Stříbro'), opt('rainbow', 'Rainbow', 'Duha'),
        opt('custom', 'Own colours', 'Vlastní barvy')
      ]
    },
    { key: 'custom1', type: 'color', label: L('Colour 1 (left)', 'Barva 1 (vlevo)'), show: isCustom, apply: own },
    { key: 'custom2', type: 'color', label: L('Colour 2', 'Barva 2'), show: isCustom, apply: own },
    { key: 'custom3', type: 'color', label: L('Colour 3', 'Barva 3'), show: isCustom, apply: own },
    { key: 'custom4', type: 'color', label: L('Colour 4', 'Barva 4'), show: isCustom, apply: own },
    { key: 'custom5', type: 'color', label: L('Colour 5 (right)', 'Barva 5 (vpravo)'), show: isCustom, apply: own },
    { key: 'customBg', type: 'color', label: L('Sky', 'Obloha'), show: isCustom, apply: own },
    R('brightness', 'Brightness', 'Jas', 0.2, 3, 0.05, x2),
    R('hue', 'Shift of the hue', 'Posun odstínu', -180, 180, 1, deg),
    R('saturation', 'Saturation', 'Sytost', 0, 2, 0.05, pct),
    R('hueSpeed', 'Turning of the colours', 'Otáčení barev', 0, 2, 0.05, x2),
    R('colorFlow', 'Colours flowing', 'Plynutí barev', -1, 1, 0.01, x2, { hint: L('The gradient moves along the ribbon', 'Přechod barev se posouvá po stuze') }),

    H('Sky', 'Obloha'),
    R('stars', 'Stars', 'Hvězdy', 0, 1, 0.01, pct),
    R('twinkle', 'Twinkling', 'Třpyt', 0, 1, 0.01, pct, { show: (s) => s.stars > 0 }),
    R('dust', 'Drifting dust', 'Poletující prach', 0, 1, 0.01, pct),
    R('glows', 'Glow of the nebula', 'Záře mlhoviny', 0, 2, 0.05, x2),

    H('Effects', 'Efekty'),
    R('bloom', 'Glow of the lines', 'Záře čar', 0, 3, 0.05, x2),
    R('vignette', 'Vignette', 'Vinětace', 0, 1, 0.01, pct),
    R('grain', 'Film grain', 'Zrno', 0, 0.3, 0.005, pct),
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
  ];

  // ------------------------------------------------------------------ shaders
  const SEG = 255; // segments of a line (the ribbon texture has SEG + 1 places)

  // five colours from left (0) to right (1)
  const PAL = `
  uniform vec3 u_pal[5];
  vec3 pal(float x) {
    x = clamp(x, 0.0, 1.0) * 4.0;
    int i = int(min(floor(x), 3.0));
    return mix(u_pal[i], u_pal[i + 1], smoothstep(0.0, 1.0, x - float(i)));
  }`;

  // a line: strip of triangles along the ribbon at its place s (-1..1) across it
  const LINE_VS = `#version 300 es
  precision highp float;
  uniform sampler2D u_rib;
  uniform vec2 u_res;
  uniform float u_lines, u_ribbons, u_used, u_halfW, u_persp, u_angle, u_zoom, u_posY, u_edges, u_depth;
  uniform float u_time, u_strands, u_circle, u_radius, u_span;
  out float v_side;
  out float v_x;
  out float v_b;
  out float v_r;
  out float v_h;
  float hash1(float n) { return fract(sin(n * 12.9898 + 4.1) * 43758.5453); }
  // the place on the screen (height units, -1..1) of the point at u (0..1 along) and s
  // (-1..1 across) of a line of ribbon rib; flip -1: the mirrored copy
  vec3 at(float u, float s, float rib, float line, float flip) {
    vec4 d = texture(u_rib, vec2((u * ${SEG}.0 + 0.5) / ${SEG + 1}.0, (rib + 0.5) / u_ribbons));
    float y = d.x + d.y * s * cos(d.z);
    float z = d.y * s * sin(d.z);
    // loose threads: each line a small wave of its own
    if (u_strands > 0.0) {
      float h1 = hash1(line + rib * 311.0), h2 = hash1(line * 1.7 + 5.0 + rib * 97.0), h3 = hash1(line * 3.1 + 11.0);
      float k1 = u_circle > 0.5 ? floor(1.0 + h1 * 4.0) : 1.0 + h1 * 2.5;
      y += u_strands * (d.y * 1.4 + 0.05) * (0.4 + 0.6 * h2) * sin(u * 6.2832 * k1 + u_time * (0.4 + h2 * 1.2) + h3 * 6.2832);
    }
    y *= flip;
    float k = 1.0 / (1.0 + z * u_persp);
    vec2 p;
    if (u_circle > 0.5) {
      float a = u * 6.2832;
      p = vec2(cos(a), sin(a)) * (u_radius + y * 0.5) * k * u_zoom;
    } else {
      p = vec2((u * 2.0 - 1.0) * u_span, y) * k * u_zoom;
    }
    float c = cos(u_angle), sn = sin(u_angle);
    p = mat2(c, sn, -sn, c) * p + vec2(0.0, u_posY);
    return vec3(p, z);
  }
  void main() {
    float per = u_lines * u_used;
    float inst = float(gl_InstanceID);
    float flip = inst >= per ? -1.0 : 1.0;
    inst = mod(inst, per);
    float line = mod(inst, u_lines);
    float rib = floor(inst / u_lines);
    float s = u_lines > 1.0 ? line / (u_lines - 1.0) * 2.0 - 1.0 : 0.0;
    float i = float(gl_VertexID / 2);
    float side = float(gl_VertexID % 2) * 2.0 - 1.0;
    float u = i / ${SEG}.0;
    float du = 1.0 / ${SEG}.0;
    vec3 p = at(u, s, rib, line, flip);
    // the direction of the line from its neighbours (one-sided at its ends: round a twisted
    // ring a line's end meets another line's start)
    vec2 t = at(min(1.0, u + du), s, rib, line, flip).xy - at(max(0.0, u - du), s, rib, line, flip).xy;
    t = length(t) > 1e-6 ? normalize(t) : vec2(1.0, 0.0);
    vec2 n = vec2(-t.y, t.x);
    vec2 q = p.xy + n * side * u_halfW * 2.0 / u_res.y;
    gl_Position = vec4(q.x * u_res.y / u_res.x, q.y, 0.0, 1.0);
    v_side = side;
    v_x = u_circle > 0.5 ? u * 2.0 : u; // round a ring the gradient goes there and back
    v_r = rib + (flip < 0.0 ? 0.5 : 0.0);
    v_h = hash1(line * 7.3 + rib * 13.0 + (flip < 0.0 ? 3.0 : 0.0));
    // the edges of the ribbon brighter, its near side brighter than the far one
    float edge = mix(1.0, 0.35 + 0.65 * s * s, u_edges);
    v_b = edge * clamp(1.0 - p.z * u_depth * 2.5, 0.25, 1.8);
  }`;

  const LINE_FS = `#version 300 es
  precision highp float;
  in float v_side;
  in float v_x;
  in float v_b;
  in float v_r;
  in float v_h;
  uniform float u_bright, u_flow, u_lineA, u_dashes, u_time;
  ${PAL}
  out vec4 o;
  void main() {
    float prof = smoothstep(1.0, 0.15, abs(v_side));
    float x = v_x + u_flow + v_r * 0.13;
    x = 1.0 - abs(fract(x * 0.5) * 2.0 - 1.0); // there and back again: the gradient may flow
    // pulses: bright dashes running along each line, each line at its own pace
    float dash = 1.0;
    if (u_dashes > 0.0) {
      float ph = fract(v_x * (4.0 + v_h * 8.0) - u_time * (0.25 + v_h * 0.6) + v_h * 7.0);
      dash = mix(1.0, smoothstep(0.0, 0.06, ph) * smoothstep(0.45, 0.12, ph) * 2.2, u_dashes);
    }
    o = vec4(pal(x) * prof * v_b * u_bright * u_lineA * dash, 1.0);
  }`;

  const FULL = `#version 300 es
  void main() {
    vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(p, 0.0, 1.0);
  }`;

  // the picture: the sky, the lines and their glow
  const OUT = `#version 300 es
  precision highp float;
  uniform sampler2D u_scene;
  uniform vec2 u_res;
  uniform vec3 u_bg;
  uniform float u_time, u_stars, u_twinkle, u_dust, u_glows, u_level, u_bloom, u_vignette, u_grain, u_maxLod;
  ${PAL}
  out vec4 o;
  float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
  // points scattered in cells of size 1/dens: each cell has one with a chance of 'amount'
  float dots(vec2 p, float dens, float amount, float size, float tw, float seed) {
    vec2 g = p * dens;
    vec2 id = floor(g);
    float h = hash(id + seed);
    if (h > amount) return 0.0;
    vec2 c = vec2(hash(id + seed + 3.1), hash(id + seed + 7.7)) * 0.8 + 0.1;
    float d = length(fract(g) - c) / dens;
    float b = 0.35 + 0.65 * hash(id + seed + 11.3);
    b *= 1.0 - tw + tw * (0.5 + 0.5 * sin(u_time * (1.0 + 3.0 * h) + h * 50.0));
    return b * smoothstep(size, 0.0, d);
  }
  void main() {
    vec2 uv = gl_FragCoord.xy / u_res;
    float aspect = u_res.x / u_res.y;
    vec2 p = (uv * 2.0 - 1.0) * vec2(aspect, 1.0);
    float px = 2.0 / u_res.y;
    // the sky: its colour, a little lighter in the middle, and two glows in the ribbon's colours
    vec3 col = u_bg * (1.0 + 0.35 * max(0.0, 1.0 - length(p) * 0.6));
    float g1 = exp(-dot(p - vec2(-0.45 * aspect, -0.15), p - vec2(-0.45 * aspect, -0.15)) * 1.6);
    float g2 = exp(-dot(p - vec2(0.3 * aspect, 0.1), p - vec2(0.3 * aspect, 0.1)) * 1.6);
    col += (pal(0.15) * g1 + pal(0.7) * g2) * u_glows * (0.06 + 0.08 * u_level);
    // stars, and dust drifting slowly
    float st = dots(p, 18.0, u_stars * 0.35, px * 1.6, u_twinkle, 0.0) + dots(p, 40.0, u_stars * 0.25, px * 1.1, u_twinkle, 5.0);
    col += vec3(0.85, 0.9, 1.0) * st * 0.7;
    vec2 dp = p + vec2(u_time * 0.012, sin(u_time * 0.07) * 0.03);
    float du = dots(dp, 9.0, u_dust * 0.5, px * 2.2, 0.3, 21.0) + dots(dp * 1.7 + vec2(u_time * 0.01, 0.0), 9.0, u_dust * 0.4, px * 1.6, 0.3, 33.0);
    col += vec3(0.8, 0.85, 1.0) * du * 0.35;
    // the lines with their glow
    vec3 ln = texture(u_scene, uv).rgb;
    vec3 bl = textureLod(u_scene, uv, min(u_maxLod, 2.5)).rgb * 0.5 + textureLod(u_scene, uv, min(u_maxLod, 4.5)).rgb * 0.35
      + textureLod(u_scene, uv, min(u_maxLod, 6.5)).rgb * 0.3;
    col += ln + bl * u_bloom;
    col = 1.0 - exp(-col * 1.2);
    col *= 1.0 - u_vignette * smoothstep(0.55, 1.7, length(p / vec2(aspect, 1.0) * vec2(1.2, 1.0)));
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

  function program(gl, vs, fs) {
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
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const U = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
      U[name] = gl.getUniformLocation(p, name);
    }
    return { p, U };
  }

  const N = SEG + 1; // places across a ribbon
  const MAX_RIB = 6;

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

      const line = program(gl, LINE_VS, LINE_FS);
      const out = program(gl, FULL, OUT);
      const vao = gl.createVertexArray();

      // each ribbon's shape: per place across, its middle (y), half width, twist and a spare
      const rib = new Float32Array(N * MAX_RIB * 4);
      const ribTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, ribTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N, MAX_RIB, 0, gl.RGBA, gl.FLOAT, rib);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      // the lines, with mipmaps for their glow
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
      an.smoothingTimeConstant = 0.6;
      an.minDecibels = -90;
      an.maxDecibels = -22;
      audio.source.connect(an);
      const bins = new Uint8Array(an.frequencyBinCount);
      const td = new Float32Array(an.fftSize);
      const binHz = audio.context.sampleRate / an.fftSize;
      const binOf = (f) => clamp(Math.round(f / binHz), 1, bins.length - 1);
      const BANDS = [[30, 150], [150, 800], [800, 4000], [4000, 12000]].map(([a, b]) => [binOf(a), binOf(b)]);
      const band = [0, 0, 0, 0];
      let level = 0, gain = 0.3;
      const ph = [0, 1.7, 3.1, 0.6, 2.2];
      const raw = new Float32Array(N), sum = new Float64Array(N + 1);
      const mid = Array.from({ length: MAX_RIB }, () => new Float32Array(N));

      function listen(dt) {
        an.getByteFrequencyData(bins);
        for (let i = 0; i < 4; i++) {
          let s = 0;
          const [a, b] = BANDS[i];
          for (let k = a; k <= b; k++) s += bins[k];
          const x = clamp(Math.pow(s / (b - a + 1) / 255, 1.4) * 1.7, 0, 1.2);
          band[i] += (x - band[i]) * (x > band[i] ? 0.35 : 0.06);
        }
        level += ((band[0] + band[1] + band[2]) / 3 - level) * Math.min(1, dt * 3);
      }

      // the middle line of the ribbon across the screen: -1..1, from the music
      function shape(dt, time, r) {
        const m = S.reaction;
        if (S.waveMode === 'wave') {
          if (r === 0) {
            an.getFloatTimeDomainData(td);
            let trig = 0;
            for (let i = 1; i < td.length / 2; i++) if (td[i - 1] < 0 && td[i] >= 0) { trig = i; break; }
            const span = 1024;
            let pk = 0;
            for (let i = 0; i < span; i++) pk = Math.max(pk, Math.abs(td[trig + i]));
            gain += (Math.max(0.05, pk) - gain) * (pk > gain ? 0.3 : 0.03);
            for (let i = 0; i < N; i++) raw[i] = Math.tanh((td[trig + Math.floor((i / N) * span)] / gain) * m);
          }
        } else if (S.waveMode === 'spectrum') {
          if (r === 0) {
            let mean = 0;
            for (let i = 0; i < N; i++) {
              const t = Math.abs(i / (N - 1) * 2 - 1); // bass in the middle
              raw[i] = bins[binOf(40 * Math.pow(12000 / 40, 1 - t))] / 255;
              mean += raw[i];
            }
            mean /= N;
            for (let i = 0; i < N; i++) raw[i] = Math.tanh((raw[i] - mean) * 2.5 * m);
          }
        } else {
          const f = S.waveCount * Math.PI * 2;
          const o = r * 1.3;
          const a0 = (band[0] * 0.9 * m + S.idle * 0.55), a1 = (band[1] * 0.55 * m + S.idle * 0.2), a2 = band[2] * 0.3 * m, a3 = band[3] * 0.15 * m;
          // round a ring every wave goes round a whole number of times (no seam)
          const ring = S.layout === 'circle';
          const kk = ring ? [Math.max(1, Math.round(S.waveCount * 2)), Math.max(2, Math.round(S.waveCount * 3)) + 1, 5, 9].map((k) => k * Math.PI * 2) : [f * 0.75, f * 1.6, f * 3.4, f * 7.1];
          for (let i = 0; i < N; i++) {
            const x = i / (N - 1);
            raw[i] = a0 * Math.sin(x * kk[0] + ph[0] + o) + a1 * Math.sin(x * kk[1] - ph[1] + o * 0.7)
              + a2 * Math.sin(x * kk[2] + ph[2] - o) + a3 * Math.sin(x * kk[3] - ph[3]);
          }
        }
        // smooth across (heavily for the wave and the spectrum) and in time
        const rad = S.waveMode === 'flow' ? 0 : Math.round(4 + S.smooth * 28);
        sum[0] = 0;
        for (let i = 0; i < N; i++) sum[i + 1] = sum[i] + raw[i];
        const keep = Math.pow(0.3 + S.smooth * 0.65, dt * 60);
        const out = mid[r];
        for (let i = 0; i < N; i++) {
          const a = Math.max(0, i - rad), b = Math.min(N, i + rad + 1);
          out[i] = out[i] * keep + ((sum[b] - sum[a]) / (b - a)) * (1 - keep);
        }
        return out;
      }

      let twist = 0;
      function buildRibbons(dt, time) {
        const sp = dt * S.speed;
        ph[0] += sp * 1.0; ph[1] += sp * 1.45; ph[2] += sp * 2.3; ph[3] += sp * 3.7; ph[4] += sp * 0.6;
        twist += dt * S.twistSpeed;
        const n = Math.round(S.ribbons);
        const sway = Math.sin(time * 0.11) * S.sway * 0.12;
        for (let r = 0; r < n; r++) {
          const m = shape(dt, time, r);
          const off = n > 1 ? (r - (n - 1) / 2) * S.spread : 0;
          const wBase = S.ribbonWidth * (1 + S.bassSwell * band[0] * 0.8);
          for (let i = 0; i < N; i++) {
            const x = i / (N - 1);
            const k = (r * N + i) * 4;
            const ring = S.layout === 'circle';
            // softer towards the sides of the screen, so the ribbon comes in from the edges;
            // round a ring the wave and the spectrum go there and back (no seam)
            const edge = ring ? 1 : 0.45 + 0.55 * Math.sin(Math.PI * x);
            const j = ring && S.waveMode !== 'flow' ? Math.round(Math.abs(x * 2 - 1) * (N - 1)) : i;
            const mm = S.waveMode === 'flow' ? m[i] : m[(j + r * 23) % N];
            rib[k] = off + sway + S.waveHeight * Math.tanh(mm * 1.1) * edge * 1.15;
            rib[k + 1] = wBase * (1 - S.widthWave * 0.5 + S.widthWave * 0.5 * Math.sin(x * Math.PI * 2 * (ring ? 1 : 0.9) + ph[4] + r));
            rib[k + 2] = x * Math.PI * (ring ? Math.round(S.twist) : S.twist) + twist * Math.PI + r * 1.1;
            rib[k + 3] = 1;
          }
        }
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, ribTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, MAX_RIB, gl.RGBA, gl.FLOAT, rib);
      }

      function resize() {
        const dpr = Math.min(2, window.devicePixelRatio || 1) * (S.loRes ? 0.5 : 1);
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        return dpr;
      }

      const t0 = performance.now();
      let last = t0, flow = 0;
      function frame(now) {
        requestAnimationFrame(frame);
        const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
        last = now;
        const time = (now - t0) / 1000;
        const dpr = resize();
        buildScene(canvas.width, canvas.height);
        listen(dt);
        buildRibbons(dt, time);
        flow += dt * S.colorFlow * 0.1;

        const pal = PALETTES[S.palette] || null;
        const hueA = ((S.hue + time * S.hueSpeed * 36) * Math.PI) / 180;
        const cols = (pal ? pal.c : [S.custom1, S.custom2, S.custom3, S.custom4, S.custom5]).map((h) => adjust(hexRgb(h), hueA, S.saturation));
        const flat = cols.flat();
        const bg = hexRgb(pal ? pal.bg : S.customBg);
        const lines = Math.round(S.lines), n = Math.round(S.ribbons);

        // 1. the lines
        gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb);
        gl.viewport(0, 0, scene.w, scene.h);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(vao);
        gl.useProgram(line.p);
        let U = line.U;
        gl.uniform1i(U.u_rib, 1);
        gl.uniform2f(U.u_res, scene.w, scene.h);
        gl.uniform1f(U.u_lines, lines);
        gl.uniform1f(U.u_ribbons, MAX_RIB);
        gl.uniform1f(U.u_halfW, (S.lineWidth * 0.5 + 0.8) * dpr);
        gl.uniform1f(U.u_persp, S.perspective * 1.5);
        gl.uniform1f(U.u_angle, (S.angle * Math.PI) / 180);
        gl.uniform1f(U.u_zoom, S.zoom);
        gl.uniform1f(U.u_used, n);
        gl.uniform1f(U.u_time, time);
        gl.uniform1f(U.u_strands, S.strands);
        gl.uniform1f(U.u_dashes, S.dashes);
        gl.uniform1f(U.u_circle, S.layout === 'circle' ? 1 : 0);
        gl.uniform1f(U.u_radius, S.radius);
        // across the whole screen, also turned or seen from further away (its ends never show)
        const aspect = scene.w / scene.h;
        gl.uniform1f(U.u_span, (S.angle ? Math.hypot(aspect, 1) * 1.05 : aspect * 1.08) / Math.min(1, S.zoom));
        gl.uniform1f(U.u_posY, S.posY);
        gl.uniform1f(U.u_edges, S.edges);
        gl.uniform1f(U.u_depth, S.depth);
        gl.uniform1f(U.u_bright, S.brightness);
        gl.uniform1f(U.u_flow, flow);
        // thin lines: the more of them, the less light each, so the ribbon keeps its brightness
        gl.uniform1f(U.u_lineA, clamp(45 / lines, 0.15, 1.2) * Math.min(1, S.lineWidth));
        gl.uniform3fv(U.u_pal, flat);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (SEG + 1), lines * n * (S.mirror ? 2 : 1));
        gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, scene.tex);
        gl.generateMipmap(gl.TEXTURE_2D);

        // 2. the picture
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(out.p);
        U = out.U;
        gl.uniform1i(U.u_scene, 0);
        gl.uniform2f(U.u_res, canvas.width, canvas.height);
        gl.uniform3fv(U.u_bg, bg);
        gl.uniform1f(U.u_time, time);
        gl.uniform1f(U.u_stars, S.stars);
        gl.uniform1f(U.u_twinkle, S.twinkle);
        gl.uniform1f(U.u_dust, S.dust);
        gl.uniform1f(U.u_glows, S.glows);
        gl.uniform1f(U.u_level, level);
        gl.uniform1f(U.u_bloom, S.bloom);
        gl.uniform1f(U.u_vignette, S.vignette);
        gl.uniform1f(U.u_grain, S.grain);
        gl.uniform1f(U.u_maxLod, scene.levels - 1);
        gl.uniform3fv(U.u_pal, flat);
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
