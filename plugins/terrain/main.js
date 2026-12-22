/* ==========================================================================
   ModMelo plugin: Wave Terrain
   A 3D landscape of glowing points and lines (WebGL 2). The ground is the music's spectrum
   over time: the newest one at the front, the older ones further back, low notes in the middle
   (or at the left), with waves of their own rolling through it. Its own code, no libraries.
   Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // ------------------------------------------------------------------ settings
  const PALETTES = {
    aurora: { bg: '#05040c', c: ['#7b2cff', '#22d3ee', '#7dff4a', '#ffe14a'] },
    neon: { bg: '#07030f', c: ['#ff2bd6', '#8f3bff', '#2b7bff', '#00f0ff'] },
    ocean: { bg: '#020812', c: ['#0a3d91', '#1f8fd6', '#5ee7f0', '#e8ffff'] },
    fire: { bg: '#0b0302', c: ['#6e0b00', '#ff3d00', '#ffb300', '#fff3b0'] },
    mono: { bg: '#060708', c: ['#9aa4b8', '#e8ecf4', '#c4ccdc', '#ffffff'] },
    synthwave: { bg: '#0a0216', c: ['#ff2bd6', '#ff8a3d', '#ffe66d', '#00e5ff'] },
    cosmic: { bg: '#04030a', c: ['#3b1d8f', '#b14aff', '#ffcf5a', '#ff6ab0'] },
    forest: { bg: '#020a05', c: ['#0f6b3a', '#3ddc84', '#c6ff7a', '#2bd4c4'] }
  };

  const DEFAULTS = {
    variant: 'aurora',
    palette: 'aurora',
    custom1: '#7b2cff',
    custom2: '#22d3ee',
    custom3: '#7dff4a',
    custom4: '#ffe14a',
    colorIntensity: 1.2,
    colorReactivity: 1,
    colorWheel: 0.3,
    gridWidth: 140,
    gridDepth: 110,
    cellSize: 1,
    triangles: true,
    mirror: true,
    audioHeight: 7,
    waveHeight: 1.6,
    waveSpeed: 0.8,
    waveComplexity: 1,
    flow: 40,
    points: true,
    pointSize: 1.4,
    lines: true,
    lineOpacity: 0.35,
    fog: 0.7,
    cameraHeight: 6.5,
    rotation: 0.15,
    drift: 0.6,
    fov: 55,
    loRes: false
  };

  const VARIANTS = {
    aurora: {},
    neon: { palette: 'neon', pointSize: 2.2, lineOpacity: 0.18, waveComplexity: 0.6, cameraHeight: 7, rotation: -0.2 },
    ocean: { palette: 'ocean', mirror: false, audioHeight: 5, waveHeight: 2.4, waveSpeed: 0.5, waveComplexity: 0.4, triangles: false, pointSize: 1, lineOpacity: 0.45, rotation: 0.05 },
    fire: { palette: 'fire', audioHeight: 10, waveHeight: 1, colorReactivity: 1.6, flow: 70, cameraHeight: 11, triangles: true, lineOpacity: 0.3 },
    wire: { palette: 'mono', points: false, lines: true, lineOpacity: 0.55, triangles: true, colorIntensity: 0.9, colorWheel: 0, gridWidth: 90, gridDepth: 80, cellSize: 1.5 },
    stardust: { palette: 'cosmic', lines: false, points: true, pointSize: 1, gridWidth: 200, gridDepth: 180, cellSize: 0.7, colorWheel: 0.6, rotation: 0.3 },
    synthwave: { palette: 'synthwave', mirror: true, triangles: false, cameraHeight: 4, fov: 70, waveHeight: 0.6, audioHeight: 8, lineOpacity: 0.5, pointSize: 1, rotation: 0, drift: 0.2 },
    cosmic: { palette: 'cosmic', waveComplexity: 1.8, waveHeight: 2.4, rotation: 0.4, drift: 1.2, colorWheel: 0.8, cameraHeight: 13 }
  };

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const own = () => ({ variant: 'custom' });
  const pct = (v) => `${Math.round(v * 100)} %`;
  const x2 = (v) => Number(v).toFixed(2);
  const PAL_OPTS = [
    opt('aurora', 'Aurora', 'Polární záře'), opt('neon', 'Neon', 'Neon'), opt('ocean', 'Ocean', 'Oceán'), opt('fire', 'Fire', 'Oheň'),
    opt('mono', 'Silver', 'Stříbro'), opt('synthwave', 'Synthwave', 'Synthwave'), opt('cosmic', 'Cosmic', 'Vesmír'), opt('forest', 'Forest', 'Les'),
    opt('custom', 'Own colours', 'Vlastní barvy')
  ];

  const FIELDS = [
    {
      key: 'variant', type: 'select', label: L('Variant', 'Varianta'),
      options: [
        opt('aurora', '1 · Aurora mesh', '1 · Síť polární záře'), opt('neon', '2 · Neon dots', '2 · Neonové body'),
        opt('ocean', '3 · Ocean swell', '3 · Mořské vlny'), opt('fire', '4 · Lava', '4 · Láva'),
        opt('wire', '5 · Wireframe', '5 · Drátový model'), opt('stardust', '6 · Stardust', '6 · Hvězdný prach'),
        opt('synthwave', '7 · Synthwave', '7 · Synthwave'), opt('cosmic', '8 · Cosmic', '8 · Vesmír'),
        opt('custom', 'Own settings', 'Vlastní nastavení')
      ],
      apply: (v) => (VARIANTS[v] ? Object.assign({}, DEFAULTS, VARIANTS[v], { variant: v }) : { variant: v })
    },

    { type: 'heading', label: L('Colour', 'Barva') },
    { key: 'palette', type: 'select', label: L('Colours', 'Barvy'), options: PAL_OPTS, apply: own },
    { key: 'custom1', type: 'color', label: L('Colour 1', 'Barva 1'), show: (s) => s.palette === 'custom', apply: own },
    { key: 'custom2', type: 'color', label: L('Colour 2', 'Barva 2'), show: (s) => s.palette === 'custom', apply: own },
    { key: 'custom3', type: 'color', label: L('Colour 3', 'Barva 3'), show: (s) => s.palette === 'custom', apply: own },
    { key: 'custom4', type: 'color', label: L('Colour 4', 'Barva 4'), show: (s) => s.palette === 'custom', apply: own },
    { key: 'colorIntensity', type: 'range', label: L('Colour intensity', 'Intenzita barev'), min: 0.2, max: 3, step: 0.05, format: x2, apply: own },
    { key: 'colorReactivity', type: 'range', label: L('Colour reactivity', 'Reakce barev na hudbu'), min: 0, max: 2, step: 0.05, format: x2, apply: own },
    { key: 'colorWheel', type: 'range', label: L('Colour wheel', 'Otáčení barev'), min: 0, max: 2, step: 0.05, format: x2, apply: own },

    { type: 'heading', label: L('Grid', 'Mřížka') },
    { key: 'gridWidth', type: 'range', label: L('Grid width', 'Šířka mřížky'), min: 32, max: 220, step: 1, apply: own },
    { key: 'gridDepth', type: 'range', label: L('Grid depth', 'Hloubka mřížky'), min: 32, max: 220, step: 1, apply: own },
    { key: 'cellSize', type: 'range', label: L('Cell size', 'Velikost buňky'), min: 0.4, max: 2.5, step: 0.05, format: x2, apply: own },
    { key: 'triangles', type: 'toggle', label: L('Triangle mesh', 'Trojúhelníková síť'), hint: L('Diagonal lines too', 'Také úhlopříčky'), apply: own },
    { key: 'mirror', type: 'toggle', label: L('Bass in the middle', 'Basy uprostřed'), hint: L('The spectrum mirrored from the middle', 'Spektrum zrcadlené od středu'), apply: own },

    { type: 'heading', label: L('Waves', 'Vlny') },
    { key: 'audioHeight', type: 'range', label: L('Music height', 'Výška od hudby'), min: 0, max: 16, step: 0.1, format: (v) => Number(v).toFixed(1), apply: own },
    { key: 'waveHeight', type: 'range', label: L('Wave height', 'Výška vln'), min: 0, max: 6, step: 0.1, format: (v) => Number(v).toFixed(1), apply: own },
    { key: 'waveSpeed', type: 'range', label: L('Wave speed', 'Rychlost vln'), min: 0, max: 3, step: 0.05, format: x2, apply: own },
    { key: 'waveComplexity', type: 'range', label: L('Wave complexity', 'Složitost vln'), min: 0, max: 2, step: 0.05, format: x2, apply: own },
    { key: 'flow', type: 'range', label: L('Flow of the music', 'Tok hudby'), hint: L('How fast the spectrum moves to the back', 'Jak rychle spektrum odjíždí dozadu'), min: 5, max: 120, step: 1, apply: own },

    { type: 'heading', label: L('Look', 'Vzhled') },
    { key: 'points', type: 'toggle', label: L('Glowing points', 'Svítící body'), apply: own },
    { key: 'pointSize', type: 'range', label: L('Point size', 'Velikost bodů'), min: 0.3, max: 5, step: 0.05, format: x2, show: (s) => s.points, apply: own },
    { key: 'lines', type: 'toggle', label: L('Lines', 'Čáry'), apply: own },
    { key: 'lineOpacity', type: 'range', label: L('Line brightness', 'Jas čar'), min: 0.02, max: 1, step: 0.01, format: pct, show: (s) => s.lines, apply: own },
    { key: 'fog', type: 'range', label: L('Distance fog', 'Mlha v dálce'), min: 0, max: 1, step: 0.05, format: pct, apply: own },

    { type: 'heading', label: L('Camera', 'Kamera') },
    { key: 'cameraHeight', type: 'range', label: L('Height', 'Výška'), min: 1.5, max: 30, step: 0.5, format: (v) => Number(v).toFixed(1), apply: own },
    { key: 'rotation', type: 'range', label: L('Turning', 'Otáčení'), min: -1.5, max: 1.5, step: 0.05, format: x2, apply: own },
    { key: 'drift', type: 'range', label: L('Sway', 'Kolébání'), min: 0, max: 2, step: 0.05, format: x2, apply: own },
    { key: 'fov', type: 'range', label: L('Field of view', 'Zorný úhel'), min: 25, max: 100, step: 1, format: (v) => `${v}°`, apply: own },

    { type: 'heading', label: L('Other', 'Ostatní') },
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
  ];

  // ------------------------------------------------------------------ WebGL
  const VS = `#version 300 es
  precision highp float;
  in vec2 a_uv;
  uniform sampler2D u_hist;
  uniform float u_row, u_span, u_mirror;
  uniform vec2 u_size;
  uniform float u_audioH, u_waveH, u_time, u_waveT, u_complex, u_level;
  uniform mat4 u_mvp;
  uniform float u_pointSize, u_react, u_wheel, u_fog;
  out float v_s;
  out float v_c;
  out float v_fog;
  void main() {
    float x = u_mirror > 0.5 ? abs(a_uv.x * 2.0 - 1.0) : a_uv.x;
    float s = texture(u_hist, vec2(0.002 + x * 0.996, u_row - a_uv.y * u_span)).r;
    float X = (a_uv.x - 0.5) * u_size.x;
    float Z = -a_uv.y * u_size.y;
    float t = u_waveT;
    float w = sin(X * 0.32 + t) * cos(Z * 0.23 - t * 0.8)
      + 0.55 * u_complex * sin(X * 0.83 - Z * 0.57 + t * 1.6)
      + 0.3 * u_complex * u_complex * sin(X * 1.9 + Z * 1.45 - t * 2.4);
    // the far edges of the grid settle down, the music stands up in the middle of it
    float edge = smoothstep(0.0, 0.12, a_uv.x) * smoothstep(1.0, 0.88, a_uv.x);
    float h = pow(s, 1.6) * u_audioH * edge + w * u_waveH * (0.4 + u_level * 1.2);
    vec4 cp = u_mvp * vec4(X, h, Z, 1.0);
    gl_Position = cp;
    float d = max(cp.w, 0.5);
    gl_PointSize = clamp(u_pointSize * (0.7 + s * u_react * 1.6) * 40.0 / d, 1.0, 48.0);
    v_s = s;
    v_c = fract(a_uv.x * 0.55 + a_uv.y * 0.4 + s * u_react * 0.35 + h * 0.03 + u_time * u_wheel * 0.05);
    v_fog = mix(1.0, 1.0 - smoothstep(u_size.y * 0.25, u_size.y * 1.15, d), u_fog);
  }`;

  const FS = `#version 300 es
  precision mediump float;
  in float v_s;
  in float v_c;
  in float v_fog;
  uniform vec3 u_pal[4];
  uniform float u_int, u_alpha;
  uniform int u_kind;
  out vec4 o;
  vec3 pal(float c) {
    c = fract(c) * 4.0;
    int i = int(floor(c));
    float f = smoothstep(0.0, 1.0, fract(c));
    return mix(u_pal[i % 4], u_pal[(i + 1) % 4], f);
  }
  void main() {
    vec3 col = pal(v_c) * u_int * (0.45 + v_s * 1.3);
    float a = u_alpha * v_fog;
    if (u_kind == 0) {
      vec2 q = gl_PointCoord * 2.0 - 1.0;
      float r = dot(q, q);
      if (r > 1.0) discard;
      a *= exp(-r * 3.5) + 0.15 * (1.0 - r);
      col += vec3(0.35) * exp(-r * 18.0) * v_s;
    } else {
      a *= 0.35 + v_s * 0.9;
    }
    o = vec4(col * a, 1.0);
  }`;

  const hexRgb = (h) => {
    const n = parseInt(String(h).replace('#', ''), 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  // 4×4 matrices, column-major
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function lookAt(e, c, up) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
    let l = Math.hypot(zx, zy, zz) || 1;
    zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1;
    xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
  }
  function mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }

  const HIST = 256; // columns (frequencies) and rows (time) of the spectrum's history

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      // a named variant is all its own values (changing any of them makes the settings "own");
      // only the resolution is kept as set
      const eff = (s) => (VARIANTS[s.variant] ? Object.assign({}, s, DEFAULTS, VARIANTS[s.variant], { variant: s.variant, loRes: !!s.loRes }) : Object.assign({}, DEFAULTS, s));
      let S = eff(host.settings);
      const root = host.root;
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
      root.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: false });
      if (!gl) throw new Error('WebGL 2 is not available here');

      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
      gl.bindAttribLocation(prog, 0, 'a_uv');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const U = {};
      for (const n of ['u_hist', 'u_row', 'u_span', 'u_mirror', 'u_size', 'u_audioH', 'u_waveH', 'u_time', 'u_waveT', 'u_complex', 'u_level',
        'u_mvp', 'u_pointSize', 'u_react', 'u_wheel', 'u_fog', 'u_pal', 'u_int', 'u_alpha', 'u_kind']) U[n] = gl.getUniformLocation(prog, n);

      // the spectrum's history: one row per step of time, a ring
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, HIST, HIST, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(HIST * HIST));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.uniform1i(U.u_hist, 0);

      // the grid: points, and lines between them
      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      const ibo = gl.createBuffer();
      let grid = { cols: 0, rows: 0, tri: null, nIdx: 0, nPts: 0 };
      function buildGrid() {
        const cols = Math.round(S.gridWidth), rows = Math.round(S.gridDepth), tri = !!S.triangles;
        if (grid.cols === cols && grid.rows === rows && grid.tri === tri) return;
        const uv = new Float32Array(cols * rows * 2);
        for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
          uv[k++] = i / (cols - 1);
          uv[k++] = j / (rows - 1);
        }
        const idx = [];
        const at = (i, j) => j * cols + i;
        for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
          if (i + 1 < cols) idx.push(at(i, j), at(i + 1, j));
          if (j + 1 < rows) idx.push(at(i, j), at(i, j + 1));
          if (tri && i + 1 < cols && j + 1 < rows) idx.push(at(i, j), at(i + 1, j + 1));
        }
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
        grid = { cols, rows, tri, nIdx: idx.length, nPts: cols * rows };
      }

      // the sound: an analyser on what ModMelo plays, its spectrum on a log scale in HIST columns
      const audio = host.audio;
      const an = audio.context.createAnalyser();
      an.fftSize = 4096;
      an.smoothingTimeConstant = 0.55;
      an.minDecibels = -88;
      an.maxDecibels = -22;
      audio.source.connect(an);
      const bins = new Uint8Array(an.frequencyBinCount);
      const row = new Uint8Array(HIST);
      const binHz = audio.context.sampleRate / an.fftSize;
      const lo = new Int32Array(HIST), hi = new Int32Array(HIST);
      for (let k = 0; k < HIST; k++) {
        const f0 = 30 * Math.pow(16000 / 30, k / HIST), f1 = 30 * Math.pow(16000 / 30, (k + 1) / HIST);
        lo[k] = Math.min(bins.length - 1, Math.floor(f0 / binHz));
        hi[k] = Math.min(bins.length - 1, Math.max(lo[k], Math.ceil(f1 / binHz)));
      }
      const smooth = new Float32Array(HIST);
      const tmp = new Float32Array(HIST);
      let level = 0;
      let rowAt = 0; // the newest row
      let rowAcc = 0;
      function sample() {
        an.getByteFrequencyData(bins);
        let bass = 0;
        for (let k = 0; k < HIST; k++) {
          let m = 0;
          for (let b = lo[k]; b <= hi[k]; b++) if (bins[b] > m) m = bins[b];
          // up at once, down slowly: hills rather than needles
          smooth[k] = m > smooth[k] ? m : smooth[k] * 0.9 + m * 0.1;
          if (k < 48) bass += m;
        }
        for (let k = 0; k < HIST; k++) {
          let a = 0, n = 0;
          for (let j = -4; j <= 4; j++) {
            const q = k + j;
            if (q < 0 || q >= HIST) continue;
            const wgt = 5 - Math.abs(j);
            a += smooth[q] * wgt;
            n += wgt;
          }
          tmp[k] = a / n;
        }
        for (let k = 0; k < HIST; k++) row[k] = tmp[k];
        level += (bass / 48 / 255 - level) * 0.12;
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
      let last = t0;
      let waveT = 0;
      function frame(now) {
        requestAnimationFrame(frame);
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        const time = (now - t0) / 1000;
        waveT += dt * S.waveSpeed;
        buildGrid();
        const dpr = resize();

        sample();
        // the spectrum moves to the back at `flow` rows a second
        rowAcc += dt * S.flow;
        let steps = Math.min(HIST, Math.floor(rowAcc));
        rowAcc -= steps;
        while (steps-- > 0) {
          rowAt = (rowAt + 1) % HIST;
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rowAt, HIST, 1, gl.RED, gl.UNSIGNED_BYTE, row);
        }
        if (Math.floor(rowAcc) === 0) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rowAt, HIST, 1, gl.RED, gl.UNSIGNED_BYTE, row);

        const pal = PALETTES[S.palette] || null;
        const cols = pal ? pal.c : [S.custom1, S.custom2, S.custom3, S.custom4];
        const bg = hexRgb(pal ? pal.bg : '#05040c');
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(bg[0], bg[1], bg[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        const cell = 0.3 * S.cellSize;
        const W = (grid.cols - 1) * cell, D = (grid.rows - 1) * cell;
        const target = [0, 0, -D * 0.38];
        const yaw = time * S.rotation * 0.12 + Math.sin(time * 0.13) * S.drift * 0.35;
        const dist = D * 0.4 + 3;
        const eye = [target[0] + Math.sin(yaw) * dist, S.cameraHeight + Math.sin(time * 0.21) * S.drift * 0.8, target[2] + Math.cos(yaw) * dist];
        const proj = perspective((S.fov * Math.PI) / 180, canvas.width / canvas.height, 0.1, D * 3 + 60);
        const mvp = mul(proj, lookAt(eye, target, [0, 1, 0]));

        gl.useProgram(prog);
        gl.uniformMatrix4fv(U.u_mvp, false, mvp);
        gl.uniform1f(U.u_row, (rowAt + 0.5) / HIST);
        gl.uniform1f(U.u_span, 0.85);
        gl.uniform1f(U.u_mirror, S.mirror ? 1 : 0);
        gl.uniform2f(U.u_size, W, D);
        gl.uniform1f(U.u_audioH, S.audioHeight * Math.max(0.5, S.cellSize));
        gl.uniform1f(U.u_waveH, S.waveHeight * 0.5);
        gl.uniform1f(U.u_time, time);
        gl.uniform1f(U.u_waveT, waveT);
        gl.uniform1f(U.u_complex, S.waveComplexity);
        gl.uniform1f(U.u_level, level);
        gl.uniform1f(U.u_pointSize, S.pointSize * dpr);
        gl.uniform1f(U.u_react, S.colorReactivity);
        gl.uniform1f(U.u_wheel, S.colorWheel);
        gl.uniform1f(U.u_fog, S.fog);
        gl.uniform3fv(U.u_pal, cols.flatMap(hexRgb));
        gl.uniform1f(U.u_int, S.colorIntensity);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE); // light adds up: the glow
        gl.bindVertexArray(vao);
        if (S.lines && grid.nIdx) {
          gl.uniform1i(U.u_kind, 1);
          gl.uniform1f(U.u_alpha, S.lineOpacity);
          gl.drawElements(gl.LINES, grid.nIdx, gl.UNSIGNED_INT, 0);
        }
        if (S.points && grid.nPts) {
          gl.uniform1i(U.u_kind, 0);
          gl.uniform1f(U.u_alpha, 0.85);
          gl.drawArrays(gl.POINTS, 0, grid.nPts);
        }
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
