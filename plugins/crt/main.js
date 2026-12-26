/* ==========================================================================
   ModMelo plugin: CRT Close-up
   The music on the glass of a CRT seen from very near (WebGL 2): a line of the wave and bars of
   the spectrum drawn by the beam in scanlines, lit phosphors of a shadow mask, an aperture
   grille or a slot mask, and the depth of field of a lens: only a band of the screen is sharp,
   the rest melts into bokeh. Its own code, no libraries.
   Licence: GPL-2.0-or-later (as ModMelo).

   Two passes each frame:
   1. the picture: one texel per spot of the screen (cols × rows, rows = scanlines), the wave in
      red, the bars in green, snow in blue; it keeps what it had (phosphor afterglow) and gets
      mipmaps, which the blur reads;
   2. the camera: a ray from each pixel to the plane of the glass (z = 0); there the scanline
      and the phosphors of the mask, sharp or blurred by how far the point is from the focus.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // ------------------------------------------------------------------ settings
  const PALETTES = {
    amber: { bg: '#040201', c: ['#8a3a00', '#ffa31a', '#fff1c4'] },
    ice: { bg: '#010309', c: ['#0b3a8f', '#2fc4ff', '#e8fbff'] },
    neon: { bg: '#07020f', c: ['#7a2cff', '#ff2bd6', '#ffd9f6'] },
    phosphor: { bg: '#010502', c: ['#0b5d1e', '#39ff6a', '#e4ffe8'] },
    ember: { bg: '#060100', c: ['#7a0d00', '#ff4512', '#ffd791'] },
    emerald: { bg: '#010605', c: ['#0b5e4a', '#2fe0b0', '#e0fff6'] },
    sunset: { bg: '#07020a', c: ['#5b1a8f', '#ff5e7a', '#ffd36b'] },
    mono: { bg: '#030303', c: ['#4a4f59', '#c8ccd4', '#ffffff'] },
    rainbow: { bg: '#030305', c: ['#ff0000', '#00ff00', '#0000ff'], rainbow: true }
  };

  const DEFAULTS = {
    variant: 'amber',
    // picture
    waveMode: 'smooth',
    wave: true,
    waveHeight: 0.42,
    waveOffset: -0.12,
    waveThickness: 2.2,
    waveFreq: 1,
    waveSpeed: 0.6,
    waveIdle: 0.45,
    waveSmooth: 0.55,
    waveBright: 1,
    bars: true,
    barsHeight: 0.55,
    barsCenter: 0.42,
    barsWidth: 0.3,
    barsTaper: 0.75,
    barWidth: 1,
    barsGap: false,
    barsMirror: true,
    barsDown: 0,
    barsFall: 1,
    peaks: false,
    barsBright: 0.8,
    afterglow: 0.35,
    // screen
    maskType: 'shadow',
    maskDensity: 1,
    maskStrength: 0.9,
    phosphorSize: 0.82,
    scanlines: 0.65,
    beamWidth: 1,
    convergence: 0.2,
    lines: 80,
    screenWidth: 5,
    screenBeyond: true,
    blackLevel: 0.035,
    rollBar: 0.12,
    snow: 0.02,
    wobble: 0.1,
    glass: 0.3,
    // colour
    palette: 'amber',
    custom1: '#8a3a00',
    custom2: '#ffa31a',
    custom3: '#fff1c4',
    customBg: '#040201',
    colorMode: 'glow',
    brightness: 1.3,
    whiteHot: 0.5,
    hue: 0,
    saturation: 1,
    hueSpeed: 0,
    ambient: 0.3,
    // camera
    camMode: 'drift',
    camSpeed: 1,
    camAmount: 1,
    camYaw: -45,
    camPitch: 4,
    camRoll: -4,
    camDist: 1.15,
    camShift: -0.08,
    camHeight: 0.05,
    fov: 50,
    followWave: 0.35,
    beatZoom: 0.25,
    beatShake: 0.1,
    mouse: true,
    // focus
    focus: 1,
    aperture: 0.45,
    focusDrift: 0.25,
    bokeh: true,
    // effects
    bloom: 0.9,
    fog: 0.2,
    vignette: 0.55,
    grain: 0.04,
    loRes: false
  };

  const VARIANTS = {
    amber: {},
    trinitron: {
      palette: 'ice', maskType: 'grille', camMode: 'orbit', camYaw: -38, camPitch: 2, camRoll: 0, camDist: 1.7,
      waveMode: 'flow', barsMirror: false, barsCenter: 0.5, barsWidth: 0.85, barsTaper: 0.25, barsHeight: 0.55,
      colorMode: 'height', aperture: 0.4, rollBar: 0.2
    },
    arcade: {
      palette: 'neon', maskType: 'slot', camMode: 'cinematic', barWidth: 2, barsGap: true, barsDown: 0.6, peaks: true,
      barsWidth: 0.6, barsCenter: 0.5, barsTaper: 0.4, colorMode: 'width', waveThickness: 1.6, camDist: 1.8, camYaw: -40,
      convergence: 0.35, bloom: 1.1
    },
    scope: {
      palette: 'phosphor', maskType: 'grille', waveMode: 'scope', bars: false, waveOffset: 0, waveHeight: 0.6,
      waveThickness: 1.5, afterglow: 0.8, camMode: 'handheld', camYaw: -24, camPitch: 0, camRoll: 0, camDist: 1.6,
      camShift: 0, camHeight: 0, followWave: 0, lines: 130, aperture: 0.35, rollBar: 0.25, snow: 0.05
    },
    ember: {
      palette: 'ember', maskType: 'shadow', waveMode: 'flow', camMode: 'dolly', barsHeight: 0.95, barsWidth: 0.5,
      barsDown: 0.35, bloom: 1.3, aperture: 0.6, camYaw: -50, camDist: 1.7
    },
    rainbow: {
      palette: 'rainbow', maskType: 'shadow', colorMode: 'width', camMode: 'push', barsMirror: false, barsCenter: 0.5,
      barsWidth: 0.9, barsTaper: 0.3, barWidth: 3, barsGap: true, peaks: true, hueSpeed: 0.3, camYaw: -30, camDist: 2
    },
    led: {
      palette: 'amber', maskType: 'led', phosphorSize: 0.7, maskDensity: 1, scanlines: 0, convergence: 0, rollBar: 0,
      snow: 0, wobble: 0, glass: 0.1, lines: 90, camDist: 2.2, aperture: 0.6, beamWidth: 1
    }
  };

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const own = () => ({ variant: 'custom' });
  const pct = (v) => `${Math.round(v * 100)} %`;
  const x2 = (v) => Number(v).toFixed(2);
  const x1 = (v) => Number(v).toFixed(1);
  const deg = (v) => `${Math.round(v)}°`;
  const R = (key, en, cs, min, max, step, format, extra) => Object.assign({ key, type: 'range', label: L(en, cs), min, max, step, format, apply: own }, extra || {});
  const T = (key, en, cs, extra) => Object.assign({ key, type: 'toggle', label: L(en, cs), apply: own }, extra || {});
  const H = (en, cs) => ({ type: 'heading', label: L(en, cs) });
  const isCustom = (s) => s.palette === 'custom';

  const FIELDS = [
    {
      key: 'variant', type: 'select', label: L('Variant', 'Varianta'),
      options: [
        opt('amber', '1 · Amber close-up', '1 · Jantar zblízka'), opt('trinitron', '2 · Trinitron', '2 · Trinitron'),
        opt('arcade', '3 · Arcade', '3 · Automat'), opt('scope', '4 · Oscilloscope', '4 · Osciloskop'),
        opt('ember', '5 · Embers', '5 · Žhavé uhlíky'), opt('rainbow', '6 · Rainbow', '6 · Duha'),
        opt('led', '7 · LED wall', '7 · LED stěna'),
        opt('custom', 'Own settings', 'Vlastní nastavení')
      ],
      apply: (v) => (VARIANTS[v] ? Object.assign({}, DEFAULTS, VARIANTS[v], { variant: v }) : { variant: v })
    },

    H('Camera', 'Kamera'),
    {
      key: 'camMode', type: 'select', label: L('Movement', 'Pohyb'), apply: own,
      options: [
        opt('static', 'Still', 'Stojí'), opt('drift', 'Floating', 'Vznášení'), opt('orbit', 'Swinging around', 'Kývání do stran'),
        opt('dolly', 'Along the screen', 'Jízda podél obrazovky'), opt('push', 'In and out', 'Přibližování a vzdalování'),
        opt('cinematic', 'Film shot', 'Filmový záběr'), opt('handheld', 'Handheld', 'Z ruky'), opt('spin', 'Turning round', 'Otáčení dokola')
      ]
    },
    R('camSpeed', 'Speed of the movement', 'Rychlost pohybu', 0, 3, 0.05, x2, { show: (s) => s.camMode !== 'static' }),
    R('camAmount', 'Amount of the movement', 'Rozsah pohybu', 0, 2, 0.05, x2, { show: (s) => s.camMode !== 'static' }),
    R('camYaw', 'Angle to the screen', 'Úhel k obrazovce', -85, 85, 1, deg, { hint: L('0° straight on; the more, the more along the glass', '0° zpříma; čím víc, tím víc podél skla') }),
    R('camPitch', 'Looking up or down', 'Pohled nahoru a dolů', -60, 60, 1, deg),
    R('camRoll', 'Tilt', 'Náklon', -45, 45, 1, deg),
    R('camDist', 'Distance', 'Vzdálenost', 0.3, 8, 0.05, x2),
    R('camShift', 'Place on the screen (left–right)', 'Místo na obrazovce (vlevo–vpravo)', -1, 1, 0.01, x2),
    R('camHeight', 'Place on the screen (down–up)', 'Místo na obrazovce (dole–nahoře)', -1, 1, 0.01, x2),
    R('fov', 'Field of view', 'Zorný úhel', 15, 110, 1, deg),
    R('followWave', 'Follows the line', 'Sleduje čáru', 0, 1, 0.05, pct, { hint: L('The camera looks where the wave goes', 'Kamera se dívá, kam jde vlna') }),
    R('beatZoom', 'Punch on the beat', 'Přiblížení do rytmu', 0, 1, 0.05, pct),
    R('beatShake', 'Shake on the beat', 'Otřes do rytmu', 0, 1, 0.05, pct),
    T('mouse', 'Look round with the mouse', 'Rozhlížení myší', { hint: L('Drag to turn, wheel to come nearer; it goes back by itself', 'Tažením otáčet, kolečkem přiblížit; samo se vrátí') }),

    H('Focus and blur', 'Ostření a rozostření'),
    R('aperture', 'Blur (aperture)', 'Rozostření (clona)', 0, 1, 0.01, pct, { hint: L('How fast the screen goes out of focus outside the sharp band', 'Jak rychle se obrazovka mimo ostrý pás rozostří') }),
    R('focus', 'Focus distance', 'Vzdálenost zaostření', 0.3, 3, 0.01, x2, { hint: L('1 = the place the camera looks at', '1 = místo, kam se kamera dívá') }),
    R('focusDrift', 'Focus breathing', 'Dýchání zaostření', 0, 1, 0.05, pct, { hint: L('The focus slowly goes nearer and further', 'Zaostření pomalu jde blíž a dál') }),
    T('bokeh', 'Round bokeh', 'Kulaté bokeh', { hint: L('Bright spots out of focus become discs (needs more power)', 'Světla mimo ostrost se rozpijí do kroužků (víc výkonu)') }),

    H('Screen', 'Obrazovka'),
    {
      key: 'maskType', type: 'select', label: L('Mask', 'Maska'), apply: own,
      options: [
        opt('shadow', 'Shadow mask (dots in triangles)', 'Stínová maska (body v trojicích)'),
        opt('grille', 'Aperture grille (stripes, Trinitron)', 'Štěrbinová mřížka (pruhy, Trinitron)'),
        opt('slot', 'Slot mask (TV)', 'Štěrbinová maska (televize)'),
        opt('led', 'LED dots', 'LED body')
      ]
    },
    R('lines', 'Scanlines on the screen', 'Počet řádků obrazovky', 40, 240, 1, (v) => `${v}`),
    R('screenWidth', 'Width of the screen', 'Šířka obrazovky', 1.5, 12, 0.1, x1, { hint: L('Times its height', 'Kolikrát víc než výška') }),
    R('maskDensity', 'Phosphors per line', 'Luminoforů na řádek', 0.5, 3, 0.05, x2),
    R('phosphorSize', 'Size of the phosphors', 'Velikost luminoforů', 0.3, 1, 0.01, pct),
    R('maskStrength', 'Strength of the mask', 'Síla masky', 0, 1, 0.01, pct),
    R('scanlines', 'Scanlines', 'Řádkování', 0, 1, 0.01, pct, { show: (s) => s.maskType !== 'led' }),
    R('beamWidth', 'Width of the beam', 'Šířka paprsku', 0.4, 2, 0.05, x2, { show: (s) => s.maskType !== 'led' }),
    R('convergence', 'Colour misalignment', 'Rozladění barev (konvergence)', 0, 1.5, 0.01, x2, { show: (s) => s.maskType !== 'led' }),
    R('blackLevel', 'Black level', 'Úroveň černé', 0, 0.3, 0.005, pct, { hint: L('The unlit phosphors seen faintly', 'Nesvítící luminofory slabě vidět') }),
    R('glass', 'Reflections on the glass', 'Odlesky na skle', 0, 1, 0.01, pct),
    R('rollBar', 'Rolling bar', 'Ujíždějící pruh', 0, 1, 0.01, pct),
    R('snow', 'Snow', 'Šum (sníh)', 0, 1, 0.01, pct),
    R('wobble', 'Unsteady picture', 'Neklidný obraz', 0, 1, 0.01, pct),
    T('screenBeyond', 'The glass beyond the picture', 'Sklo i mimo obraz'),

    H('Colour', 'Barva'),
    {
      key: 'palette', type: 'select', label: L('Colours', 'Barvy'), apply: own,
      options: [
        opt('amber', 'Amber', 'Jantar'), opt('ice', 'Ice', 'Led'), opt('neon', 'Neon', 'Neon'), opt('phosphor', 'Green phosphor', 'Zelený luminofor'),
        opt('ember', 'Embers', 'Uhlíky'), opt('emerald', 'Emerald', 'Smaragd'), opt('sunset', 'Sunset', 'Západ slunce'),
        opt('mono', 'Black and white', 'Černobílá'), opt('rainbow', 'Rainbow', 'Duha'), opt('custom', 'Own colours', 'Vlastní barvy')
      ]
    },
    { key: 'custom1', type: 'color', label: L('Dark', 'Tmavá'), show: isCustom, apply: own },
    { key: 'custom2', type: 'color', label: L('Middle', 'Střední'), show: isCustom, apply: own },
    { key: 'custom3', type: 'color', label: L('Bright', 'Světlá'), show: isCustom, apply: own },
    { key: 'customBg', type: 'color', label: L('Background', 'Pozadí'), show: isCustom, apply: own },
    {
      key: 'colorMode', type: 'select', label: L('Colours by', 'Barvy podle'), apply: own,
      options: [
        opt('glow', 'Brightness', 'Jasu'), opt('height', 'Height', 'Výšky'), opt('width', 'Place across', 'Místa zleva doprava'),
        opt('cycle', 'Flowing', 'Plynou')
      ]
    },
    R('brightness', 'Brightness', 'Jas', 0.2, 3, 0.05, x2),
    R('whiteHot', 'White-hot cores', 'Bíle žhavé středy', 0, 1.5, 0.05, x2),
    R('hue', 'Shift of the hue', 'Posun odstínu', -180, 180, 1, deg),
    R('saturation', 'Saturation', 'Sytost', 0, 2, 0.05, pct),
    R('hueSpeed', 'Turning of the colours', 'Otáčení barev', 0, 2, 0.05, x2),
    R('ambient', 'Light of the room', 'Světlo v místnosti', 0, 1, 0.05, pct, { hint: L('The whole picture glows with the music', 'Celý obraz prosvítá s hudbou') }),

    H('Wave', 'Vlna'),
    T('wave', 'The line of the wave', 'Čára vlny'),
    {
      key: 'waveMode', type: 'select', label: L('Shape', 'Tvar'), apply: own, show: (s) => s.wave || s.bars,
      options: [
        opt('smooth', 'Smooth waves of the music', 'Hladké vlny hudby'), opt('flow', 'Flowing loudness', 'Plynoucí hlasitost'),
        opt('scope', 'Oscilloscope', 'Osciloskop')
      ]
    },
    R('waveHeight', 'Height', 'Výška', 0, 1.2, 0.01, x2),
    R('waveOffset', 'Position', 'Poloha', -0.9, 0.9, 0.01, x2),
    R('waveThickness', 'Thickness', 'Tloušťka', 0.6, 8, 0.1, x1, { show: (s) => s.wave }),
    R('waveFreq', 'Number of waves', 'Počet vln', 0.2, 4, 0.05, x2),
    R('waveSpeed', 'Speed', 'Rychlost', 0, 3, 0.05, x2, { show: (s) => s.waveMode !== 'scope' }),
    R('waveIdle', 'Movement in silence', 'Pohyb v tichu', 0, 1, 0.05, pct, { show: (s) => s.waveMode !== 'scope' }),
    R('waveSmooth', 'Smoothness', 'Hladkost', 0, 1, 0.01, pct),
    R('waveBright', 'Brightness of the line', 'Jas čáry', 0, 2, 0.05, x2, { show: (s) => s.wave }),

    H('Spectrum bars', 'Sloupce spektra'),
    T('bars', 'Bars', 'Sloupce'),
    R('barsHeight', 'Height', 'Výška', 0.05, 2, 0.01, x2, { show: (s) => s.bars }),
    R('barsCenter', 'Place', 'Místo', 0, 1, 0.01, pct, { show: (s) => s.bars }),
    R('barsWidth', 'Width', 'Šířka', 0.05, 1, 0.01, pct, { show: (s) => s.bars }),
    R('barsTaper', 'Lower at the ends', 'Nižší na krajích', 0, 1, 0.01, pct, { show: (s) => s.bars }),
    R('barWidth', 'Width of a bar (spots)', 'Šířka sloupce (body)', 1, 8, 1, (v) => `${v}`, { show: (s) => s.bars }),
    T('barsGap', 'Gaps between bars', 'Mezery mezi sloupci', { show: (s) => s.bars && s.barWidth > 1 }),
    T('barsMirror', 'Bass in the middle', 'Basy uprostřed', { show: (s) => s.bars }),
    R('barsDown', 'Below the line', 'Pod čárou', 0, 1, 0.01, pct, { show: (s) => s.bars }),
    R('barsFall', 'Falling speed', 'Rychlost padání', 0.1, 4, 0.05, x2, { show: (s) => s.bars }),
    T('peaks', 'Peaks', 'Špičky', { show: (s) => s.bars }),
    R('barsBright', 'Brightness of the bars', 'Jas sloupců', 0, 2, 0.05, x2, { show: (s) => s.bars }),
    R('afterglow', 'Afterglow of the phosphors', 'Dosvit luminoforů', 0, 1, 0.01, pct),

    H('Effects', 'Efekty'),
    R('bloom', 'Glow', 'Záře', 0, 2.5, 0.05, x2),
    R('fog', 'Darker far away', 'Tmavší v dálce', 0, 1, 0.01, pct),
    R('vignette', 'Vignette', 'Vinětace', 0, 1, 0.01, pct),
    R('grain', 'Film grain', 'Zrno', 0, 0.3, 0.005, pct),
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
  ];

  // ------------------------------------------------------------------ shaders
  const VS = `#version 300 es
  void main() {
    vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(p, 0.0, 1.0);
  }`;

  // 1. the picture on the screen, one texel per spot
  const PIC = `#version 300 es
  precision highp float;
  uniform sampler2D u_prev, u_data;
  uniform vec2 u_cells;
  uniform float u_decay, u_thick, u_wave, u_bars, u_barsH, u_down, u_nb, u_mirror, u_barA, u_barB, u_barW, u_gap, u_peaks, u_taper;
  uniform float u_snow, u_wobble, u_time;
  out vec4 o;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  void main() {
    vec2 cell = floor(gl_FragCoord.xy);
    float v = (cell.y + 0.5) / u_cells.y * 2.0 - 1.0;
    float px = 2.0 / u_cells.y;
    // an unsteady picture: the lines shift a little sideways
    float wob = u_wobble * (sin(v * 7.0 + u_time * 2.3) * 0.6 + sin(v * 31.0 - u_time * 9.1) * 0.4) * 0.6 / u_cells.x;
    float u = (cell.x + 0.5) / u_cells.x + wob;
    float yw = texture(u_data, vec2(u, 0.5 / 3.0)).r;
    float dv = v - yw;
    float wave = 0.0;
    if (u_wave > 0.5) {
      float d = dv / (u_thick * px);
      wave = exp(-d * d);
    }
    float bars = 0.0;
    if (u_bars > 0.5 && u > u_barA && u < u_barB) {
      float colA = floor(u_barA * u_cells.x);
      float ncol = max(1.0, floor(u_barB * u_cells.x) - colA);
      float local = floor(u * u_cells.x) - colA;
      float lc = u_mirror > 0.5 ? floor(abs(local + 0.5 - ncol * 0.5)) : local;
      float bi = min(u_nb - 1.0, floor(lc / u_barW));
      float x = clamp((local + 0.5) / ncol, 0.0, 1.0);
      float taper = mix(1.0, pow(sin(3.14159 * x), 0.7), u_taper);
      float h = texture(u_data, vec2((bi + 0.5) / 512.0, 1.5 / 3.0)).r * u_barsH * taper;
      float pk = texture(u_data, vec2((bi + 0.5) / 512.0, 2.5 / 3.0)).r * u_barsH * taper;
      bool gap = u_gap > 0.5 && u_barW >= 2.0 && mod(lc, u_barW) >= u_barW - 1.0;
      if (!gap) {
        if (dv >= 0.0 && dv <= h) bars = 0.35 + 0.65 * dv / max(h, px);
        else if (dv < 0.0 && -dv <= h * u_down) bars = 0.5 * (1.0 + dv / max(h * u_down, px));
        if (u_peaks > 0.5 && pk > px && abs(dv - pk - px * 1.5) < px * 0.6) bars = 1.0;
      }
    }
    // the picture fades out at its edges
    float edge = smoothstep(0.0, 0.05, u) * smoothstep(1.0, 0.95, u) * smoothstep(1.0, 0.94, abs(v));
    wave *= edge;
    bars *= edge;
    float snow = u_snow > 0.0 ? pow(hash(cell + floor(u_time * 60.0) * vec2(0.37, 0.61)), 8.0) * u_snow * 2.0 : 0.0;
    vec4 prev = texelFetch(u_prev, ivec2(cell), 0);
    o = vec4(max(wave, prev.r * u_decay - 0.004), max(bars, prev.g * u_decay - 0.004), snow * edge, 1.0);
  }`;

  // 2. the camera looking at the glass
  const CAM = `#version 300 es
  precision highp float;
  uniform sampler2D u_tex;
  uniform vec2 u_res, u_cells, u_panel;
  uniform vec3 u_eye, u_fwd, u_right, u_up;
  uniform float u_tanHalf, u_time, u_maxLod;
  uniform int u_maskType, u_colorMode;
  uniform float u_maskDen, u_maskStr, u_fill, u_scan, u_beam, u_conv, u_black, u_roll, u_glass, u_beyond;
  uniform float u_bright, u_waveBr, u_barsBr, u_white, u_bloom, u_ambient, u_level;
  uniform float u_focus, u_aperture, u_bokeh, u_fog, u_vignette, u_grain, u_rainbow, u_hueT;
  uniform vec3 u_c1, u_c2, u_c3, u_bg;
  out vec4 o;

  float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

  vec3 pal(float x) {
    x = clamp(x, 0.0, 1.0);
    if (u_rainbow > 0.5) return clamp(abs(fract(x * 0.85 + u_hueT + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return x < 0.5 ? mix(u_c1, u_c2, smoothstep(0.0, 1.0, x * 2.0)) : mix(u_c2, u_c3, smoothstep(0.0, 1.0, x * 2.0 - 1.0));
  }

  // the light of the picture: s from the texture, q its place (0..1)
  vec3 shade(vec4 s, vec2 q) {
    float I = s.r * u_waveBr + s.g * u_barsBr;
    float par;
    if (u_colorMode == 0) par = clamp(I * 0.75, 0.0, 1.0);
    else if (u_colorMode == 1) par = abs(q.y * 2.0 - 1.0);
    else if (u_colorMode == 2) par = q.x;
    else par = fract(q.x * 1.3 + q.y * 0.3 - u_time * 0.08);
    vec3 c = pal(par) * I;
    c += vec3(smoothstep(0.55, 1.6, I)) * u_white * 0.8;
    c += vec3(s.b);
    float rb = 0.5 + 0.5 * sin((q.y - u_time * 0.11) * 6.2832);
    rb *= rb; rb *= rb;
    c *= 1.0 + u_roll * (0.35 * rb - 0.12);
    return c * u_bright;
  }

  vec3 chan(float i) { return i < 0.5 ? vec3(1.0, 0.0, 0.0) : i < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0); }

  // the phosphors at p (one triad across a unit), aa the softness in phosphor widths;
  // each colour gives 1 on average
  vec3 mask(vec2 p, float aa) {
    if (u_maskType == 0) {
      // shadow mask: round dots, red, green and blue in triangles
      float dy = 0.288675;
      float r = floor(p.y / dy);
      float odd = mod(r, 2.0);
      float x = p.x * 3.0 - 0.5 * odd;
      vec2 f = vec2(fract(x) - 0.5, (fract(p.y / dy) - 0.5) * 0.866);
      float rad = 0.5 * u_fill;
      float s = 1.0 - smoothstep(rad - aa, rad + aa, length(f));
      float cov = 3.14159 * rad * rad / 0.866;
      return chan(mod(floor(x) + 2.0 * odd, 3.0)) * s * 3.0 / cov;
    }
    if (u_maskType == 3) {
      // LED: white round dots
      vec2 f = fract(p) - 0.5;
      float rad = 0.5 * u_fill;
      float a = aa / 3.0;
      float s = 1.0 - smoothstep(rad - a, rad + a, length(f));
      return vec3(s / (3.14159 * rad * rad));
    }
    // aperture grille: stripes; slot mask: stripes broken into slots, every other triad shifted
    float x = p.x * 3.0;
    float s = 1.0 - smoothstep(0.5 * u_fill - aa, 0.5 * u_fill + aa, abs(fract(x) - 0.5));
    float cov = u_fill;
    if (u_maskType == 2) {
      float y = abs(fract(p.y + 0.5 * mod(floor(p.x), 2.0)) - 0.5);
      float hy = 0.41;
      float a = aa / 3.0;
      s *= 1.0 - smoothstep(hy - a, hy + a, y);
      cov *= 0.82;
    }
    return chan(mod(floor(x), 3.0)) * s * 3.0 / cov;
  }

  // a scanline: the three beams of row r at x, red and blue a little off (convergence)
  vec3 rowLight(float r, float x) {
    float y = (r + 0.5) / u_cells.y;
    float dx = u_conv / u_cells.x;
    vec2 q = vec2(x, y);
    float cr = shade(textureLod(u_tex, vec2(x - dx, y), 0.0), q).r;
    vec3 cg = shade(textureLod(u_tex, q, 0.0), q);
    float cb = shade(textureLod(u_tex, vec2(x + dx, y), 0.0), q).b;
    return vec3(cr, cg.g, cb);
  }

  float beamW(vec3 c) { return u_beam * (0.15 + 0.17 * clamp(dot(c, vec3(0.33)) / max(u_bright, 0.2), 0.0, 1.5)); }

  void main() {
    vec2 p = (gl_FragCoord.xy * 2.0 - u_res) / u_res.y;
    vec3 rd = normalize(u_fwd + (p.x * u_right + p.y * u_up) * u_tanHalf);
    vec3 light = vec3(0.0);
    if (rd.z < -1e-4) {
      float t = -u_eye.z / rd.z;
      vec3 P = u_eye + rd * t;
      vec2 uv = P.xy / u_panel + 0.5;
      vec2 c = uv * u_cells;
      // how big a pixel is on the glass, and how much the lens blurs there (both in spots)
      float foot = max(length(dFdx(c)), length(dFdy(c)));
      float blur = min(48.0, u_aperture * abs(t - u_focus) / u_focus * u_cells.y / u_panel.y);
      float soft = max(foot, blur);
      // the picture's own rectangle (the glass may go on beyond it)
      float dEdge = min(min(c.x, u_cells.x - c.x), min(c.y, u_cells.y - c.y));
      float onGlass = u_beyond > 0.5 ? 1.0 : smoothstep(-soft - 0.5, 0.5, dEdge);

      // sharp: its scanline (analog along the line), the beam's profile across it
      float k = smoothstep(0.3, 1.1, soft);
      vec3 sharp = vec3(0.0);
      if (k < 0.999) {
        float ry = floor(c.y);
        float fy = fract(c.y) - 0.5;
        vec3 L0 = rowLight(ry, uv.x);
        vec3 L1 = rowLight(fy < 0.0 ? ry - 1.0 : ry + 1.0, uv.x);
        float s0 = beamW(L0), s1 = beamW(L1);
        float d1 = 1.0 - abs(fy);
        vec3 lines = L0 * exp(-0.5 * fy * fy / (s0 * s0)) / (s0 * 2.5066) + L1 * exp(-0.5 * d1 * d1 / (s1 * s1)) / (s1 * 2.5066);
        float scan = u_maskType == 3 ? 0.0 : u_scan;
        sharp = mix(L0, lines, scan * (1.0 - smoothstep(0.25, 0.7, soft)));
      }
      // blurred: the picture spread over a disc (bokeh) or smoothly
      vec3 soft3 = vec3(0.0);
      float lod = clamp(log2(max(1.0, soft)), 0.0, u_maxLod);
      if (k > 0.001) {
        vec4 s;
        if (u_bokeh > 0.5 && blur > 1.5) {
          float l2 = clamp(log2(max(1.0, blur * 0.45)), 0.0, u_maxLod);
          s = textureLod(u_tex, uv, l2);
          for (int i = 0; i < 16; i++) {
            float a = float(i) * 2.39996;
            float rr = sqrt((float(i) + 0.5) / 16.0);
            s += textureLod(u_tex, uv + vec2(cos(a), sin(a)) * rr * blur / u_cells, l2);
          }
          s /= 17.0;
        } else s = textureLod(u_tex, uv, lod);
        soft3 = shade(s, uv);
      }
      vec3 pic = mix(sharp, soft3, k);

      // the mask: sharp phosphors, their average where they are too small or blurred
      float ph = soft * u_maskDen * 3.0;
      vec3 m = mix(mask(c * u_maskDen, max(ph * 0.5, 0.03)), vec3(1.0), smoothstep(0.35, 1.2, ph));
      // bright phosphors bloom over the dark mask around them (as on a real tube and in a camera)
      float lum = dot(pic, vec3(0.3333));
      float km = smoothstep(0.35, 1.2, ph);
      m = mix(vec3(1.0), m, u_maskStr * (1.0 - 0.7 * smoothstep(0.08, 1.4, lum)));
      // a lit mask cannot be as bright on the display as the light spread out of focus: the
      // blurred part a little darker, so the sharp band is not a dark stripe in it
      pic *= 1.0 - 0.3 * u_maskStr * km;

      // glow in the glass (halation), from coarse mipmaps; it lights the phosphors around too
      vec4 g = textureLod(u_tex, uv, min(u_maxLod, lod + 2.0)) * 0.55 + textureLod(u_tex, uv, min(u_maxLod, lod + 4.0)) * 0.45;
      vec3 glow = shade(g, uv) * u_bloom * 0.55;
      vec3 black = vec3(u_black) * mix(vec3(0.8, 0.75, 0.7), u_c2, 0.3);
      light = ((pic + glow * 0.6) * m + glow * 0.4 + black * mix(vec3(1.0), m, 0.5)) * onGlass;

      // reflections of the room on the glass, more at a glancing angle
      vec3 rr = reflect(rd, vec3(0.0, 0.0, 1.0));
      float fres = 0.04 + 0.96 * pow(1.0 - abs(rd.z), 5.0);
      vec2 w = rr.xy - vec2(0.45, 0.35);
      float env = smoothstep(-0.2, 1.0, rr.y) * 0.35 + 0.65 * exp(-dot(w, w) * 2.5);
      light += vec3(0.55, 0.6, 0.7) * env * fres * u_glass * 0.5;

      // darker far away
      float fd = t * u_fog * 0.25;
      light /= 1.0 + fd * fd;
    }
    vec3 col = u_bg + pal(0.55) * u_level * u_ambient * 0.12;
    col += 1.0 - exp(-light * 1.25);
    float vg = length(p * vec2(0.75, 1.0));
    col *= 1.0 - u_vignette * smoothstep(0.45, 1.55, vg);
    col += (hash(gl_FragCoord.xy + fract(u_time * 7.13) * 113.0) - 0.5) * u_grain;
    o = vec4(max(col, 0.0), 1.0);
  }`;

  // ------------------------------------------------------------------ helpers
  const hexRgb = (h) => {
    const n = parseInt(String(h).replace('#', ''), 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };
  // a colour's hue turned by a (radians) round the grey axis and its saturation scaled by s
  function adjust(c, a, s) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const g = [c[0] - l, c[1] - l, c[2] - l];
    const k = 0.57735;
    const cos = Math.cos(a), sin = Math.sin(a);
    const kg = k * (g[0] + g[1] + g[2]);
    const cr = [k * (g[2] - g[1]), k * (g[0] - g[2]), k * (g[1] - g[0])]; // k × g
    return g.map((x, i) => Math.max(0, l + (x * cos + cr[i] * sin + k * kg * (1 - cos)) * s));
  }
  const norm = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  function program(gl, fs) {
    const make = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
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

  const N = 512; // points of the wave across the screen, and the most bars

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      // a named variant is all its own values (changing any of them makes the settings "own");
      // only the resolution is kept as set
      const eff = (s) => (VARIANTS[s.variant] ? Object.assign({}, s, DEFAULTS, VARIANTS[s.variant], { variant: s.variant, loRes: !!s.loRes }) : Object.assign({}, DEFAULTS, s));
      let S = eff(host.settings);
      const root = host.root;
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
      root.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
      if (!gl) throw new Error('WebGL 2 is not available here');

      const pic = program(gl, PIC);
      const cam = program(gl, CAM);
      const vao = gl.createVertexArray();

      // the data of the music: the wave's height across (row 0), the bars (1) and their peaks (2)
      const data = new Float32Array(N * 3);
      const dataTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, dataTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, N, 3, 0, gl.RED, gl.FLOAT, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      // the picture: two textures in turn (each keeps the last one's afterglow), with mipmaps
      let scr = null;
      function buildScreen() {
        const rows = Math.round(S.lines), cols = Math.max(8, Math.round(S.lines * S.screenWidth));
        if (scr && scr.cols === cols && scr.rows === rows) return;
        if (scr) for (const b of scr.buf) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fb); }
        const levels = Math.floor(Math.log2(Math.max(cols, rows))) + 1;
        const buf = [0, 1].map(() => {
          const tex = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, cols, rows);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          const fb = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          return { tex, fb };
        });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        scr = { cols, rows, levels, buf, cur: 0 };
      }

      // the sound
      const audio = host.audio;
      const an = audio.context.createAnalyser();
      an.fftSize = 4096;
      an.smoothingTimeConstant = 0.5;
      an.minDecibels = -90;
      an.maxDecibels = -22;
      audio.source.connect(an);
      const bins = new Uint8Array(an.frequencyBinCount);
      const td = new Float32Array(an.fftSize);
      const binHz = audio.context.sampleRate / an.fftSize;
      const binOf = (f) => clamp(Math.round(f / binHz), 1, bins.length - 1);
      const BANDS = [[30, 150], [150, 600], [600, 2500], [2500, 10000]].map(([a, b]) => [binOf(a), binOf(b)]);
      const band = [0, 0, 0, 0];
      const bandSlow = [0, 0, 0, 0];
      const wy = new Float32Array(N); // the wave as drawn
      const raw = new Float32Array(N);
      const sum = new Float64Array(N + 1);
      const hist = new Float32Array(N); // "flowing loudness": newest on the right
      let histAcc = 0;
      const ph = [0, 1.3, 2.1, 0.7];
      const barH = new Float32Array(N), peak = new Float32Array(N), peakHold = new Float32Array(N);
      let nbLast = 0;
      let level = 0, beat = 0, beatAvg = 0, sinceBeat = 1, scopeGain = 0.3;

      function listen(dt, time) {
        an.getByteFrequencyData(bins);
        for (let i = 0; i < 4; i++) {
          let s = 0;
          const [a, b] = BANDS[i];
          for (let k = a; k <= b; k++) s += bins[k];
          const x = clamp(Math.pow(s / (b - a + 1) / 255, 1.4) * 1.7, 0, 1.2);
          band[i] += (x - band[i]) * (x > band[i] ? 0.45 : 0.08);
          bandSlow[i] += (band[i] - bandSlow[i]) * Math.min(1, dt * 0.8);
        }
        level += ((band[0] + band[1] + band[2]) / 3 - level) * Math.min(1, dt * 4);
        // a beat: the bass well above its average
        sinceBeat += dt;
        beatAvg += (band[0] - beatAvg) * Math.min(1, dt * 1.5);
        if (band[0] > beatAvg * 1.3 + 0.06 && sinceBeat > 0.2) { beat = 1; sinceBeat = 0; }
        beat *= Math.exp(-dt * 5);

        // the wave
        const aspect = S.screenWidth;
        const idle = S.waveIdle;
        if (S.waveMode === 'scope') {
          an.getFloatTimeDomainData(td);
          const span = clamp(Math.round(600 / S.waveFreq), 48, 2048);
          let trig = 0;
          for (let i = 1; i < td.length - span; i++) if (td[i - 1] < 0 && td[i] >= 0) { trig = i; break; }
          let pk = 0;
          for (let i = 0; i < span; i++) pk = Math.max(pk, Math.abs(td[trig + i]));
          scopeGain += (Math.max(0.08, pk) - scopeGain) * (pk > scopeGain ? 0.3 : 0.02);
          for (let i = 0; i < N; i++) raw[i] = td[trig + Math.floor((i / N) * span)] / scopeGain;
        } else if (S.waveMode === 'flow') {
          histAcc += dt * S.waveSpeed * 60;
          const steps = Math.min(N, Math.floor(histAcc));
          histAcc -= steps;
          const val = clamp((band[0] - bandSlow[0]) * 3.2 + (band[1] - bandSlow[1]) * 1.8 + (band[2] - bandSlow[2]) + Math.sin(time * 1.3) * idle * 0.35, -1.2, 1.2);
          if (steps > 0) {
            hist.copyWithin(0, steps);
            for (let i = N - steps; i < N; i++) hist[i] = val;
          }
          for (let i = 0; i < N; i++) raw[i] = hist[i];
        } else {
          const sp = dt * S.waveSpeed;
          ph[0] += sp * 1.1; ph[1] += sp * 1.7; ph[2] += sp * 2.6; ph[3] += sp * 3.9;
          const f = S.waveFreq;
          for (let i = 0; i < N; i++) {
            const x = (i / (N - 1)) * aspect * f;
            raw[i] = (band[0] * 0.8 + idle * 0.35) * Math.sin(x * 1.3 + ph[0])
              + (band[1] * 0.55 + idle * 0.1) * Math.sin(x * 2.9 - ph[1])
              + band[2] * 0.32 * Math.sin(x * 6.1 + ph[2])
              + band[3] * 0.18 * Math.sin(x * 11.7 - ph[3]);
          }
        }
        // smooth across, then in time
        const r = S.waveMode === 'smooth' ? 0 : Math.round(S.waveSmooth * 14);
        const keep = Math.pow(S.waveSmooth * 0.92, dt * 60);
        sum[0] = 0;
        for (let i = 0; i < N; i++) sum[i + 1] = sum[i] + raw[i];
        for (let i = 0; i < N; i++) {
          const a = Math.max(0, i - r), b = Math.min(N, i + r + 1);
          const y = S.waveOffset + S.waveHeight * ((sum[b] - sum[a]) / (b - a));
          wy[i] = wy[i] * keep + y * (1 - keep);
        }
        data.set(wy, 0);

        // the bars: the spectrum on a log scale, up at once, down at its falling speed
        if (S.bars) {
          const cols = scr.cols;
          const a = clamp(S.barsCenter - S.barsWidth / 2, 0, 1), b = clamp(S.barsCenter + S.barsWidth / 2, 0, 1);
          const ncol = Math.max(1, Math.floor(b * cols) - Math.floor(a * cols));
          const nb = clamp(Math.ceil((S.barsMirror ? ncol / 2 : ncol) / S.barWidth), 1, N);
          nbLast = nb;
          for (let i = 0; i < nb; i++) {
            const f0 = 35 * Math.pow(16000 / 35, i / nb), f1 = 35 * Math.pow(16000 / 35, (i + 1) / nb);
            const k0 = binOf(f0), k1 = Math.max(k0, binOf(f1));
            let m = 0;
            for (let k = k0; k <= k1; k++) if (bins[k] > m) m = bins[k];
            const v = Math.pow(m / 255, 1.5);
            barH[i] = v > barH[i] ? v : Math.max(v, barH[i] - dt * S.barsFall * 1.1);
            if (barH[i] >= peak[i]) { peak[i] = barH[i]; peakHold[i] = 0.5; }
            else if ((peakHold[i] -= dt) < 0) peak[i] = Math.max(barH[i], peak[i] - dt * S.barsFall * 0.4);
          }
          data.set(barH, N);
          data.set(peak, N * 2);
        }
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, dataTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 3, gl.RED, gl.FLOAT, data);
      }

      // the mouse: drag to look round, the wheel to come nearer; it all goes back slowly
      const look = { yaw: 0, pitch: 0, zoom: 0, drag: null };
      canvas.addEventListener('pointerdown', (e) => {
        if (!S.mouse) return;
        look.drag = { x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!look.drag) return;
        look.yaw += (e.clientX - look.drag.x) * 0.005;
        look.pitch += (e.clientY - look.drag.y) * 0.004;
        look.drag = { x: e.clientX, y: e.clientY };
      });
      const up = () => { look.drag = null; };
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('wheel', (e) => {
        if (!S.mouse) return;
        e.preventDefault();
        look.zoom = clamp(look.zoom + e.deltaY * 0.0012, -1.5, 1.5);
      }, { passive: false });

      // the camera, from its settings and its movement
      let camT = 0, aimY = 0;
      function camera(dt, W) {
        camT += dt * S.camSpeed;
        const t = camT, am = S.camAmount, D = Math.PI / 180;
        let yaw = S.camYaw * D, pitch = S.camPitch * D, roll = S.camRoll * D, dist = S.camDist, fov = S.fov;
        let tx = S.camShift * W * 0.5, ty = S.camHeight;
        switch (S.camMode) {
          case 'drift':
            yaw += Math.sin(t * 0.13) * 0.2 * am;
            pitch += Math.sin(t * 0.19 + 1) * 0.07 * am;
            roll += Math.sin(t * 0.11 + 2) * 0.04 * am;
            dist *= 1 + Math.sin(t * 0.1 + 2) * 0.15 * am;
            tx += Math.sin(t * 0.07) * W * 0.06 * am;
            ty += Math.sin(t * 0.09 + 0.5) * 0.12 * am;
            break;
          case 'orbit':
            yaw += Math.sin(t * 0.16) * 0.75 * am;
            pitch += Math.sin(t * 0.08) * 0.05 * am;
            break;
          case 'dolly':
            tx += Math.sin(t * 0.05) * W * 0.32 * am;
            break;
          case 'push':
            dist *= Math.exp(Math.sin(t * 0.12) * 0.6 * am);
            break;
          case 'cinematic':
            yaw += Math.sin(t * 0.07) * 0.5 * am;
            pitch += Math.sin(t * 0.05 + 1) * 0.12 * am;
            roll += Math.sin(t * 0.06 + 2) * 0.08 * am;
            dist *= Math.exp(Math.sin(t * 0.045 + 0.5) * 0.4 * am);
            tx += Math.sin(t * 0.035) * W * 0.2 * am;
            break;
          case 'handheld': {
            const n = (a, b, c) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.7) * 0.3 + Math.sin(t * c + 4.1) * 0.1;
            yaw += n(0.9, 2.3, 5.1) * 0.025 * am;
            pitch += n(1.1, 2.9, 6.3) * 0.02 * am;
            roll += n(0.7, 1.9, 4.7) * 0.015 * am;
            dist *= 1 + n(0.5, 1.3, 3.7) * 0.03 * am;
            break;
          }
          case 'spin':
            roll += t * 0.12 * am;
            break;
        }
        // where the line is, the camera looks (if asked)
        const u = clamp(tx / W + 0.5, 0, 1);
        aimY += (wy[Math.round(u * (N - 1))] - aimY) * Math.min(1, dt * 1.5);
        ty += aimY * S.followWave;
        // the beat
        fov *= 1 - beat * S.beatZoom * 0.12;
        yaw += (Math.random() - 0.5) * beat * S.beatShake * 0.04;
        pitch += (Math.random() - 0.5) * beat * S.beatShake * 0.04;
        // the mouse, going back by itself
        if (!look.drag) {
          const back = Math.exp(-dt * 0.6);
          look.yaw *= back; look.pitch *= back; look.zoom *= back;
        }
        yaw = clamp(yaw + look.yaw, -1.5, 1.5);
        pitch = clamp(pitch + look.pitch, -1.35, 1.35);
        dist *= Math.exp(look.zoom);
        const target = [tx, ty, 0];
        const eye = [tx + Math.sin(yaw) * Math.cos(pitch) * dist, ty + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist];
        const fwd = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
        let right = norm(cross(fwd, [0, 1, 0]));
        let upv = cross(right, fwd);
        const cr = Math.cos(roll), sr = Math.sin(roll);
        [right, upv] = [right.map((x, i) => x * cr + upv[i] * sr), upv.map((x, i) => x * cr - right[i] * sr)];
        const focus = dist * S.focus * (1 + Math.sin(t * 0.21) * 0.35 * S.focusDrift);
        return { eye, fwd, right, up: upv, fov, focus };
      }

      function resize() {
        const dpr = Math.min(2, window.devicePixelRatio || 1) * (S.loRes ? 0.5 : 1);
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      }

      const MASKS = { shadow: 0, grille: 1, slot: 2, led: 3 };
      const CMODES = { glow: 0, height: 1, width: 2, cycle: 3 };
      const t0 = performance.now();
      let last = t0;
      function frame(now) {
        requestAnimationFrame(frame);
        const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
        last = now;
        const time = (now - t0) / 1000;
        resize();
        buildScreen();
        listen(dt, time);

        // 1. the picture
        const src = scr.buf[scr.cur], dst = scr.buf[1 - scr.cur];
        scr.cur = 1 - scr.cur;
        gl.bindVertexArray(vao);
        gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
        gl.viewport(0, 0, scr.cols, scr.rows);
        gl.useProgram(pic.p);
        let U = pic.U;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform1i(U.u_prev, 0);
        gl.uniform1i(U.u_data, 1);
        gl.uniform2f(U.u_cells, scr.cols, scr.rows);
        gl.uniform1f(U.u_decay, S.afterglow > 0 ? Math.pow(0.01, dt / (0.03 + S.afterglow * 1.4)) : 0);
        gl.uniform1f(U.u_thick, S.waveThickness);
        gl.uniform1f(U.u_wave, S.wave ? 1 : 0);
        gl.uniform1f(U.u_bars, S.bars ? 1 : 0);
        gl.uniform1f(U.u_barsH, S.barsHeight);
        gl.uniform1f(U.u_down, S.barsDown);
        gl.uniform1f(U.u_nb, nbLast || 1);
        gl.uniform1f(U.u_mirror, S.barsMirror ? 1 : 0);
        gl.uniform1f(U.u_barA, clamp(S.barsCenter - S.barsWidth / 2, 0, 1));
        gl.uniform1f(U.u_barB, clamp(S.barsCenter + S.barsWidth / 2, 0, 1));
        gl.uniform1f(U.u_barW, Math.round(S.barWidth));
        gl.uniform1f(U.u_gap, S.barsGap ? 1 : 0);
        gl.uniform1f(U.u_peaks, S.peaks ? 1 : 0);
        gl.uniform1f(U.u_taper, S.barsTaper);
        gl.uniform1f(U.u_snow, S.snow);
        gl.uniform1f(U.u_wobble, S.wobble);
        gl.uniform1f(U.u_time, time);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, dst.tex);
        gl.generateMipmap(gl.TEXTURE_2D);

        // 2. the camera
        const Hh = 2, Ww = 2 * S.screenWidth;
        const c = camera(dt, Ww);
        const pal = PALETTES[S.palette] || null;
        const hueA = ((S.hue + time * S.hueSpeed * 36) * Math.PI) / 180;
        const cols = (pal ? pal.c : [S.custom1, S.custom2, S.custom3]).map((h) => (pal && pal.rainbow ? hexRgb(h) : adjust(hexRgb(h), hueA, S.saturation)));
        const bg = hexRgb(pal ? pal.bg : S.customBg);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(cam.p);
        U = cam.U;
        gl.uniform1i(U.u_tex, 0);
        gl.uniform2f(U.u_res, canvas.width, canvas.height);
        gl.uniform2f(U.u_cells, scr.cols, scr.rows);
        gl.uniform2f(U.u_panel, Ww, Hh);
        gl.uniform3fv(U.u_eye, c.eye);
        gl.uniform3fv(U.u_fwd, c.fwd);
        gl.uniform3fv(U.u_right, c.right);
        gl.uniform3fv(U.u_up, c.up);
        gl.uniform1f(U.u_tanHalf, Math.tan((c.fov * Math.PI) / 360));
        gl.uniform1f(U.u_time, time);
        gl.uniform1f(U.u_maxLod, scr.levels - 1);
        gl.uniform1i(U.u_maskType, MASKS[S.maskType] != null ? MASKS[S.maskType] : 0);
        gl.uniform1i(U.u_colorMode, CMODES[S.colorMode] || 0);
        gl.uniform1f(U.u_maskDen, S.maskDensity);
        gl.uniform1f(U.u_maskStr, S.maskStrength);
        gl.uniform1f(U.u_fill, S.phosphorSize);
        gl.uniform1f(U.u_scan, S.scanlines);
        gl.uniform1f(U.u_beam, S.beamWidth);
        gl.uniform1f(U.u_conv, S.maskType === 'led' ? 0 : S.convergence);
        gl.uniform1f(U.u_black, S.blackLevel);
        gl.uniform1f(U.u_roll, S.rollBar);
        gl.uniform1f(U.u_glass, S.glass);
        gl.uniform1f(U.u_beyond, S.screenBeyond ? 1 : 0);
        gl.uniform1f(U.u_bright, S.brightness);
        gl.uniform1f(U.u_waveBr, S.waveBright);
        gl.uniform1f(U.u_barsBr, S.barsBright);
        gl.uniform1f(U.u_white, S.whiteHot);
        gl.uniform1f(U.u_bloom, S.bloom);
        gl.uniform1f(U.u_ambient, S.ambient);
        gl.uniform1f(U.u_level, level);
        gl.uniform1f(U.u_focus, c.focus);
        gl.uniform1f(U.u_aperture, S.aperture * 0.36);
        gl.uniform1f(U.u_bokeh, S.bokeh ? 1 : 0);
        gl.uniform1f(U.u_fog, S.fog);
        gl.uniform1f(U.u_vignette, S.vignette);
        gl.uniform1f(U.u_grain, S.grain);
        gl.uniform1f(U.u_rainbow, pal && pal.rainbow ? 1 : 0);
        gl.uniform1f(U.u_hueT, S.hue / 360 + time * S.hueSpeed * 0.1);
        gl.uniform3fv(U.u_c1, cols[0]);
        gl.uniform3fv(U.u_c2, cols[1]);
        gl.uniform3fv(U.u_c3, cols[2]);
        gl.uniform3fv(U.u_bg, bg);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      requestAnimationFrame(frame);

      host.onSettings((s) => {
        S = eff(s);
      });
      // a double click: full screen
      root.addEventListener('dblclick', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      });
    },

    settings: FIELDS
  });
})();
