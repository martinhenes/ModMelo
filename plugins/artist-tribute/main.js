/* ==========================================================================
   ModMelo plugin: Artist Tribute
   Six famous paintings moved by the music, each in its own way: Hokusai's Great
   Wave, van Gogh's Starry Night, Mondrian's Composition, Klimt's Tree of Life,
   Kandinsky's Composition VIII and Munch's Scream. Without music nothing moves
   and it is the painting as it was. A painting is a scene (its size, how it
   moves, how it is drawn); all but the wave share one way: a small picture says
   where each point is taken from and how much light it gets, the painting is
   then drawn through it. With pictures.js before it (ARTIST_PICTURES).
   All the paintings are in the public domain. Licence: GPL-2.0-or-later.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ------------------------------------------------------------------ settings
  const DEFAULTS = { variant: 'wave', reactivity: 1, fit: 'auto', loRes: false };
  const NAMES = {
    wave: L('Hokusai: The Great Wave', 'Hokusai: Velká vlna'),
    starry: L('Van Gogh: The Starry Night', 'Van Gogh: Hvězdná noc'),
    mondrian: L('Mondrian: Composition', 'Mondrian: Kompozice'),
    klimt: L('Klimt: The Tree of Life', 'Klimt: Strom života'),
    kandinsky: L('Kandinsky: Composition VIII', 'Kandinsky: Kompozice VIII'),
    scream: L('Munch: The Scream', 'Munch: Výkřik')
  };
  const FIELDS = [
    { key: 'variant', type: 'select', label: L('Painting', 'Obraz'), options: Object.keys(NAMES).map((k, i) => ({ value: k, label: L(`${i + 1} · ${NAMES[k].en}`, `${i + 1} · ${NAMES[k].cs}`) })) },
    { key: 'reactivity', type: 'range', label: L('Reaction to the music', 'Reakce na hudbu'), min: 0, max: 2, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
    { key: 'fit', type: 'select', label: L('Size', 'Velikost'), options: [{ value: 'auto', label: L('By the painting', 'Podle obrazu') }, { value: 'fill', label: L('Fill the window', 'Vyplnit okno') }, { value: 'whole', label: L('The whole painting', 'Celý obraz') }] },
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
  ];

  // ------------------------------------------------------------------ the music
  // N bands from 45 Hz to 12 kHz, 0..1 against the loudest of the last seconds and against their own
  // average, so a quiet song moves the sea as well as a loud one; beat and snap jump to 1 and fade
  const N = 32;
  function listen(host) {
    const { context, source } = host.audio;
    const an = context.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0;
    source.connect(an);
    const F = new Float32Array(an.frequencyBinCount), hz = context.sampleRate / an.fftSize;
    const prev = new Float32Array(N), avg = new Float32Array(N), db = new Float32Array(N);
    let top = -60, mLow = 0.02, mHigh = 0.02, tBeat = 9, tSnap = 9;
    const mean = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += me.band[i]; return s / (b - a); };
    const me = {
      band: new Float32Array(N), bass: 0, mid: 0, high: 0, level: 0, beat: 0, snap: 0, hitBeat: false, hitSnap: false,
      get(x) { const f = clamp(x, 0, 1) * (N - 1), i = Math.floor(f), k = f - i; return me.band[i] * (1 - k) + me.band[Math.min(N - 1, i + 1)] * k; },
      step(dt, gain) {
        an.getFloatFrequencyData(F);
        let max = -200, low = 0, high = 0;
        for (let i = 0; i < N; i++) {
          const a = (45 * Math.pow(12000 / 45, i / N)) / hz, b = (45 * Math.pow(12000 / 45, (i + 1) / N)) / hz;
          let v = -200;
          for (let k = Math.floor(a); k <= Math.max(b, Math.floor(a) + 1) && k < F.length; k++) if (F[k] > v) v = F[k];
          v = (Number.isFinite(v) ? v : -200) + (i / N) * 20; // music falls towards the highs
          db[i] = v;
          if (v > max) max = v;
        }
        top = Math.max(top - dt * 3, max, -72);
        const slow = 1 - Math.exp(-dt * 1.4), up = 1 - Math.exp(-dt * 40), down = 1 - Math.exp(-dt * 7);
        for (let i = 0; i < N; i++) {
          const l = clamp((db[i] - top + 40) / 40, 0, 1), rise = Math.max(0, l - prev[i]);
          prev[i] = l;
          if (i < 8) low += rise / 8; else if (i > 19) high += rise / 12;
          const want = clamp((l * l * 0.42 + clamp((l - avg[i]) * 3.2, 0, 1) * 0.8) * gain, 0, 1.2);
          avg[i] += (l - avg[i]) * slow;
          me.band[i] += (want - me.band[i]) * (want > me.band[i] ? up : down);
        }
        tBeat += dt; tSnap += dt;
        me.beat *= Math.exp(-dt * 5); me.snap *= Math.exp(-dt * 8);
        me.hitBeat = low > mLow * 1.7 + 0.025 && tBeat > 0.19;
        me.hitSnap = high > mHigh * 1.7 + 0.025 && tSnap > 0.12;
        if (me.hitBeat) { me.beat = 1; tBeat = 0; }
        if (me.hitSnap) { me.snap = 1; tSnap = 0; }
        mLow += (low - mLow) * slow; mHigh += (high - mHigh) * slow;
        me.bass = mean(0, 8); me.mid = mean(8, 20); me.high = mean(20, N); me.level = mean(0, N);
      }
    };
    return me;
  }

  // ------------------------------------------------------------------ drawing
  const HEAD = '#version 300 es\nprecision highp float;\n';
  const NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;
  // Catmull-Rom in nine reads, with a little more bite: the strokes stay sharp on a big screen
  const PIC = `
  vec3 pic(vec2 uv) {
    vec2 p = uv * S, c = floor(p - 0.5) + 0.5, f = p - c;
    vec2 w0 = f * (-0.65 + f * (1.3 - 0.65 * f)), w3 = f * f * (-0.65 + 0.65 * f);
    vec2 w1 = 1.0 + f * f * (-2.35 + 1.35 * f), w2 = 1.0 - w0 - w1 - w3, w12 = w1 + w2, t = w2 / w12;
    vec2 a = (c - 1.0) / S, b = (c + t) / S, d = (c + 2.0) / S;
    vec3 r = texture(u_plate, vec2(a.x, a.y)).rgb * w0.x * w0.y + texture(u_plate, vec2(b.x, a.y)).rgb * w12.x * w0.y + texture(u_plate, vec2(d.x, a.y)).rgb * w3.x * w0.y
      + texture(u_plate, vec2(a.x, b.y)).rgb * w0.x * w12.y + texture(u_plate, b).rgb * w12.x * w12.y + texture(u_plate, vec2(d.x, b.y)).rgb * w3.x * w12.y
      + texture(u_plate, vec2(a.x, d.y)).rgb * w0.x * w3.y + texture(u_plate, vec2(b.x, d.y)).rgb * w12.x * w3.y + texture(u_plate, d).rgb * w3.x * w3.y;
    return clamp(r, 0.0, 1.0);
  }
  // the paint runs: two copies of the picture slide along its strokes, one fades as it starts anew
  vec3 running(vec2 uv, vec2 fl) {
    if (dot(fl, fl) < 0.02) return pic(uv);
    float n = noise(uv * S * 0.012) * 0.8, a = fract(u_phase + n), b = fract(u_phase + n + 0.5); // not everywhere at once
    return mix(pic(uv - fl * (a - 0.5) / S), pic(uv - fl * (b - 0.5) / S), smoothstep(0.2, 0.8, abs(2.0 * a - 1.0)));
  }`;
  const FLOW = `
  // the paint runs: two copies of the picture slide along its strokes, one fades as it starts
  // anew; the way is followed in STEPS short pieces, so a long one still bends with the strokes
  vec2 back(vec2 uv, float k) {
    for (int i = 0; i < STEPS; i++) uv -= (texture(u_run, uv).xy * 2.0 - 254.0 / 255.0) * u_flow * k / float(STEPS) / S;
    return uv;
  }
  vec3 bending(vec2 uv) {
    vec2 fl = (texture(u_run, uv).xy * 2.0 - 254.0 / 255.0) * u_flow;
    if (dot(fl, fl) < 0.02) return pic(uv);
    float n = noise(uv * S * 0.012) * 0.8, a = fract(u_phase + n), b = fract(u_phase + n + 0.5); // not everywhere at once
    return mix(pic(back(uv, a - 0.5)), pic(back(uv, b - 0.5)), smoothstep(0.2, 0.8, abs(2.0 * a - 1.0)));
  }`;

  function program(gl, vs, fs) {
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, HEAD + src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader error');
      gl.attachShader(id, sh);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id) || 'link error');
    const at = {};
    return {
      // numbers, vectors (arrays), whole lists of numbers (Float32Array) and textures
      use(v) {
        gl.useProgram(id);
        for (const k in v) {
          if (!(k in at)) at[k] = gl.getUniformLocation(id, k);
          if (!at[k]) continue;
          if (typeof v[k] === 'number') gl.uniform1f(at[k], v[k]);
          else if (v[k] instanceof Float32Array) gl.uniform1fv(at[k], v[k]);
          else if (v[k].tex) { gl.activeTexture(gl.TEXTURE0 + v[k].unit); gl.bindTexture(gl.TEXTURE_2D, v[k].tex); gl.uniform1i(at[k], v[k].unit); }
          else gl[`uniform${v[k].length}fv`](at[k], v[k]);
        }
      }
    };
  }
  const picture = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('The picture did not load')); i.src = src; });
  function texture(gl, img, unit, small) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (img.data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (small) gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT], [gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { tex, unit };
  }
  // the pixels of an image, made w wide
  function pixels(img, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  }

  // a value on a spring: it follows with some weight and swings a little past
  const spring = (stiff, damp) => ({ x: 0, v: 0, to(goal, dt) { for (let n = Math.ceil(dt / 0.012), q = dt / n; n > 0; n--) { this.v += ((goal - this.x) * stiff - this.v * damp) * q; this.x += this.v * q; } return this.x; } });

  // A net of points over a picture of W by H, and what is worked out on it
  const CELL = 8;
  function netOf(W, H) {
    const NX = Math.ceil(W / CELL) + 1, NY = Math.ceil(H / CELL) + 1, NP = NX * NY;
    const blur = (a, times) => {
      for (; times > 0; times--) {
        for (const [d, n, m, s] of [[1, NX, NY, NX], [NX, NY, NX, 1]]) {
          const o = a.slice();
          for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const k = j * s + i * d; a[k] = (o[i ? k - d : k] + 2 * o[k] + o[i < n - 1 ? k + d : k]) / 4; }
        }
      }
      return a;
    };
    // Which way the paint runs at each point: along the strokes (their direction from the
    // brightness of the picture), of the two ways the one nearer to toward(x, y, k) -> [x, y, how much];
    // base: so much it runs straight toward there, or it would stand where the strokes are unclear
    function currents(img, toward, soft = 4, base = 0) {
      const w = W >> 1, h = H >> 1, d = pixels(img, w, h);
      const lum = (x, y) => { const i = (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4; return d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; };
      const xx = new Float32Array(NP), yy = new Float32Array(NP), xy = new Float32Array(NP);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const gx = lum(x + 1, y) - lum(x - 1, y), gy = lum(x, y + 1) - lum(x, y - 1);
        const k = Math.min(NY - 1, Math.round((y * 2) / CELL)) * NX + Math.min(NX - 1, Math.round((x * 2) / CELL));
        xx[k] += gx * gx; yy[k] += gy * gy; xy[k] += gx * gy;
      }
      [xx, yy, xy].forEach((a) => blur(a, soft));
      const fx = new Float32Array(NP), fy = new Float32Array(NP);
      for (let k = 0; k < NP; k++) {
        const a = 0.5 * Math.atan2(2 * xy[k], xx[k] - yy[k]) + Math.PI / 2;
        const sure = Math.hypot(xx[k] - yy[k], 2 * xy[k]) / (xx[k] + yy[k] + 200);
        const tx = Math.cos(a), ty = Math.sin(a), [gx, gy, much] = toward((k % NX) * CELL, Math.floor(k / NX) * CELL, k);
        const s = (Math.sign(tx * gx + ty * gy) || 1) * sure * much, b = (base * much) / (Math.hypot(gx, gy) || 1);
        fx[k] = tx * s + gx * b; fy[k] = ty * s + gy * b;
      }
      return [blur(fx, 3), blur(fy, 3)];
    }
    return { NX, NY, NP, blur, currents };
  }

  // ================================================================== Hokusai: The Great Wave
  // The print lies on the net; the wave, its claws of foam, the swell in front and the boats move
  // its points. The drops in the sky were taken out of the picture and fly on their own.
  const PARTS = {
    big: [[0, 262], [30, 243], [80, 195], [135, 145], [190, 112], [240, 92], [300, 78], [345, 76], [385, 92], [430, 105], [468, 145], [472, 175], [530, 190], [545, 215], [573, 245], [558, 290], [540, 325], [510, 322], [490, 297], [455, 297], [430, 272], [395, 262], [370, 285], [358, 335], [372, 400], [410, 460], [450, 492], [380, 470], [340, 425], [290, 408], [240, 450], [180, 500], [120, 527], [50, 535], [0, 535]],
    claw: [[330, 88], [385, 90], [430, 103], [470, 143], [474, 175], [532, 188], [577, 245], [562, 292], [542, 329], [508, 326], [490, 300], [455, 300], [430, 275], [400, 264], [390, 215], [350, 165]],
    front: [[0, 535], [50, 535], [120, 527], [180, 500], [240, 450], [290, 408], [340, 425], [380, 470], [450, 495], [495, 528], [560, 548], [640, 562], [760, 548], [850, 510], [942, 470], [942, 721], [0, 721]],
    right: [[942, 375], [900, 425], [850, 480], [780, 515], [700, 540], [600, 556], [500, 532], [600, 640], [942, 721]],
    fuji: [[498, 528], [545, 512], [585, 498], [622, 462], [660, 503], [692, 522], [650, 532], [600, 524], [560, 512], [530, 540]]
  };
  // the boats: their shape, and where their stem and stern sit on the water
  const BOATS = [
    { poly: [[0, 414], [22, 424], [80, 452], [160, 482], [184, 492], [142, 522], [110, 529], [60, 525], [20, 482], [0, 447]], a: [20, 470], b: [150, 505] },
    { poly: [[528, 500], [545, 505], [600, 523], [700, 518], [780, 498], [805, 455], [880, 412], [893, 382], [905, 382], [938, 371], [940, 387], [915, 414], [860, 472], [790, 512], [720, 542], [640, 555], [600, 547]], a: [580, 530], b: [880, 440] },
    { poly: [[366, 550], [385, 556], [430, 597], [500, 622], [690, 638], [750, 616], [830, 619], [802, 647], [740, 674], [640, 688], [540, 692], [480, 672], [420, 622], [383, 587]], a: [420, 610], b: [780, 650] }
  ];
  // where the great wave throws its spray from
  const TIPS = [[572, 250], [560, 232], [541, 322], [515, 320], [541, 207], [470, 168], [466, 142], [460, 296], [440, 292], [395, 262], [500, 300], [430, 118]];

  const PRINT_V = `layout(location=0) in vec2 a_uv; layout(location=1) in vec3 a_p; layout(location=2) in vec2 a_flow;
  uniform vec4 u_view; out vec2 v_uv, v_flow; out float v_glow;
  void main() { v_uv = a_uv; v_flow = a_flow; v_glow = a_p.z; gl_Position = vec4(a_p.xy * u_view.xy + u_view.zw, 0.0, 1.0); }`;
  const PRINT_F = `in vec2 v_uv, v_flow; in float v_glow; out vec4 o;
  uniform sampler2D u_plate, u_sky; uniform float u_flow, u_phase, u_flash, u_scale, u_fade;
  const vec2 S = vec2(942.0, 721.0);
  ${NOISE}
  ${PIC}
  void main() {
    vec3 c = running(v_uv, v_flow * u_flow);
    float sky = smoothstep(0.3, 0.7, texture(u_sky, v_uv).r);
    // light in the blue of the water, each stripe with its own part of the spectrum
    float blue = smoothstep(0.12, 0.42, c.b - c.r) * (1.0 - sky), deep = blue * (1.0 - smoothstep(0.25, 0.6, c.g));
    float g = v_glow;
    c = mix(c, vec3(0.10, 0.36, 0.86), deep * clamp(g * 0.75, 0.0, 0.85));
    c += (blue - deep) * g * vec3(0.05, 0.13, 0.15);
    c *= 1.0 + sky * u_flash * vec3(1.0, 0.9, 0.75) * (0.55 + 0.45 * smoothstep(0.9, 0.0, v_uv.y));
    // washi: long fibres and fine grain, in the size of the screen
    vec2 p = v_uv * S * u_scale;
    c *= 1.0 + (noise(p * 0.9) - 0.5) * 0.045 + (noise(p * vec2(0.05, 0.4)) - 0.5) * 0.018;
    o = vec4(c, u_fade);
  }`;
  const DROP_V = `layout(location=0) in vec4 a_d; uniform vec4 u_view; uniform float u_px; out float v_a, v_r;
  void main() { gl_Position = vec4(a_d.xy * u_view.xy + u_view.zw, 0.0, 1.0); v_r = a_d.z * u_px; v_a = a_d.w; gl_PointSize = v_r * 2.0 + 3.0; }`;
  const DROP_F = `in float v_a, v_r; out vec4 o; uniform float u_fade;
  void main() {
    float d = length(gl_PointCoord - 0.5) * (v_r * 2.0 + 3.0);
    float a = smoothstep(v_r + 0.9, v_r - 0.6, d);
    vec3 c = vec3(0.945, 0.935, 0.89) * (1.0 - 0.04 * smoothstep(v_r * 0.55, v_r, d));
    o = vec4(c, a * v_a * u_fade);
    if (o.a < 0.01) discard;
  }`;
  async function waveScene(gl, music) {
    const W = 942, H = 721, { NX, NY, NP, blur, currents } = netOf(W, H);
    const inside = (p, x, y) => {
      let c = false;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
      return c;
    };
    const mask = (poly, soft) => {
      const a = new Float32Array(NP);
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) if (inside(poly, clamp(i * CELL + u * 2.6, 0.1, W - 0.1), clamp(j * CELL + v * 2.6, 0.1, H - 0.1))) a[j * NX + i] += 1 / 9;
      return blur(a, soft);
    };
    const sample = (a, x, y) => {
      const fx = clamp(x / CELL, 0, NX - 1.001), fy = clamp(y / CELL, 0, NY - 1.001), i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * NX + i;
      return (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + NX] * (1 - u) + a[k + NX + 1] * u) * v;
    };

    const P = ARTIST_PICTURES.wave;
    const [plate, sky] = await Promise.all([picture(P.plate), picture(P.mask)]);
    const texPlate = texture(gl, plate, 0), texSky = texture(gl, sky, 1);
    const m = { big: mask(PARTS.big, 5), claw: mask(PARTS.claw, 6), front: mask(PARTS.front, 5), right: mask(PARTS.right, 9), fuji: mask(PARTS.fuji, 1), boat: BOATS.map((b) => mask(b.poly, 1)) };
    const [flowX, flowY] = currents(plate, (x, y, k) => {
      const water = clamp(m.big[k] + m.front[k] + m.right[k], 0, 1) * (1 - 0.7 * m.claw[k]) * (1 - clamp(m.boat[0][k] + m.boat[1][k] + m.boat[2][k] + m.fuji[k], 0, 1) ** 0.5);
      return m.big[k] > 0.5 ? [330 - y, x - 420, water] : [-1, 0.15, water]; // up the hollow of the wave and over
    });

    // ---- the net
    const fixed = new Float32Array(NP * 4), live = new Float32Array(NP * 3), idx = new Uint16Array((NX - 1) * (NY - 1) * 6);
    for (let k = 0; k < NP; k++) fixed.set([Math.min(1, ((k % NX) * CELL) / W), Math.min(1, (Math.floor(k / NX) * CELL) / H), flowX[k], flowY[k]], k * 4);
    for (let j = 0, n = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) { const k = j * NX + i; for (const v of [k, k + 1, k + NX, k + 1, k + NX + 1, k + NX]) idx[n++] = v; }
    const net = gl.createVertexArray();
    gl.bindVertexArray(net);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, fixed, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 16, 8);
    const liveBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, liveBuf);
    gl.bufferData(gl.ARRAY_BUFFER, live, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

    // ---- the drops of the print (each with a home to come back to) and new spray
    const SPRAY = 600, all = P.drops.length + SPRAY;
    const home = P.drops.map(([x, y, r], i) => ({ x, y, r, ox: 0, oy: 0, vx: 0, vy: 0, s: 1, k: ((i * 7919) % 101) / 101 }));
    const spray = Array.from({ length: SPRAY }, () => ({ life: 0, x: 0, y: 0, vx: 0, vy: 0, r: 1 }));
    let nextSpray = 0;
    const dropData = new Float32Array(all * 4), dropBuf = gl.createBuffer(), dropNet = gl.createVertexArray();
    gl.bindVertexArray(dropNet);
    gl.bindBuffer(gl.ARRAY_BUFFER, dropBuf);
    gl.bufferData(gl.ARRAY_BUFFER, dropData, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    gl.bindVertexArray(null);
    const print = program(gl, PRINT_V, PRINT_F), drop = program(gl, DROP_V, DROP_F);

    // ---- how the picture moves
    const surge = spring(30, 6), lean = spring(46, 5), swell = spring(22, 5), heave = spring(16, 4), pitch = BOATS.map((b, i) => spring(26 - i * 4, 3));
    const M = { surge: 0, lean: 0, swell: 0, heave: 0, high: 0, alive: 0, t: 0, claw: 0 };
    const out = [0, 0];
    // how far the water carries the point x, y with these masks
    function water(x, y, big, claw, front, right) {
      let dx = 0, dy = 0;
      if (big > 0.002) {
        const h = clamp((560 - y) / 480, 0, 1);
        dx += big * (M.surge * 40 * h * h + M.lean * 32 * h * h);
        dy -= big * (M.surge * 54 + M.lean * 6) * h;
        const r = 2.6 * M.alive; // it breathes from its foot to the crest
        dx += big * r * Math.sin(y * 0.021 + M.t * 1.7); dy += big * r * Math.cos(x * 0.017 + y * 0.012 + M.t * 1.7);
      }
      if (claw > 0.002) {
        const a = M.claw * 0.32 * claw, X = x - 392, Y = y - 205; // the crest curls over
        dx += X * (Math.cos(a) - 1) - Y * Math.sin(a); dy += X * Math.sin(a) + Y * (Math.cos(a) - 1);
        const q = claw * M.high * 9;
        dx += q * Math.sin(y * 0.11 + M.t * 13 + x * 0.05); dy += q * Math.cos(x * 0.12 - M.t * 11);
      }
      if (front > 0.002) {
        const peak = Math.exp(-(((x - 290) / 150) ** 2)) * clamp((640 - y) / 220, 0, 1);
        dy -= front * (M.swell * 46 * peak + music.get((x / W) * 0.92 + 0.02) * 34 * (1 - peak * 0.7));
        const r = front * (1.2 + 5.5 * music.level) * M.alive, p = x * 0.016 + y * 0.008 + M.t * 1.5;
        dx += r * Math.cos(p); dy += r * Math.sin(p); // water goes round as a wave passes
      }
      if (right > 0.002) {
        dy -= right * M.heave * 38 * clamp((x - 560) / 380, 0, 1);
        dx -= right * M.heave * 7;
      }
      out[0] = dx; out[1] = dy;
    }
    const waterAt = (x, y) => water(x, y, sample(m.big, x, y), sample(m.claw, x, y), sample(m.front, x, y), sample(m.right, x, y));
    const rnd = Math.random;
    // the stripe of the great wave's hollow a point is on: from its foot over the crest, 0..1
    const stripe = new Float32Array(NP);
    for (let k = 0; k < NP; k++) {
      const x = (k % NX) * CELL, y = Math.floor(k / NX) * CELL;
      stripe[k] = m.big[k] > 0.5 ? clamp((Math.hypot(x - 430, (y - 330) * 0.9) - 55) / 380, 0, 1) : x / W;
    }

    let phase = 0, count = 0;
    function step(dt, now) {
      const R = now.R;
      M.alive = now.alive; M.t = now.t;
      M.surge = surge.to(clamp(music.bass * 1.15 + music.beat * 0.3 * R - 0.12 * M.alive, -0.2, 1.3), dt);
      M.lean = lean.to(music.beat * R, dt);
      M.swell = swell.to(music.mid * 1.2 - 0.1 * M.alive, dt);
      M.heave = heave.to((music.level * 1.3 - 0.35 * M.alive) + 0.35 * M.alive * Math.sin(M.t * 1.3), dt);
      M.high += (music.high - M.high) * (1 - Math.exp(-dt * 14));
      M.claw = clamp((M.surge * 0.55 + M.lean * 0.45), -0.3, 1.05);
      phase = (phase + dt * (0.35 + 0.9 * music.level)) % 1;

      // ---- the boats lie on the water as it is under their stem and stern, and pitch at a beat
      const boats = BOATS.map((b, i) => {
        waterAt(b.a[0], b.a[1]); const ax = out[0], ay = out[1];
        waterAt(b.b[0], b.b[1]); const bx = out[0], by = out[1];
        const w = b.b[0] - b.a[0];
        const nod = pitch[i].to((music.beat * (i % 2 ? -0.5 : 0.5) + Math.sin(M.t * (1.6 + i * 0.3) + i * 2) * 0.45 * (0.3 + music.level)) * M.alive, dt) * 0.085;
        const a = clamp((by - ay) / w, -0.12, 0.12) * 0.8 + nod;
        return { cx: (b.a[0] + b.b[0]) / 2, cy: (b.a[1] + b.b[1]) / 2, dx: (ax + bx) / 2, dy: (ay + by) / 2 - Math.abs(nod) * 40, c: Math.cos(a) - 1, s: Math.sin(a) };
      });

      // ---- the net
      for (let k = 0, j = 0; j < NY; j++) {
        const y = Math.min(H, j * CELL), ey = ease(0, 50, H - y);
        for (let i = 0; i < NX; i++, k++) {
          const x = Math.min(W, i * CELL);
          water(x, y, m.big[k], m.claw[k], m.front[k], m.right[k]);
          let dx = out[0], dy = out[1];
          for (let b = 0; b < 3; b++) {
            const w = m.boat[b][k];
            if (w < 0.004) continue;
            const q = boats[b], X = x - q.cx, Y = y - q.cy;
            dx += (q.dx + X * q.c - Y * q.s - dx) * w; dy += (q.dy + X * q.s + Y * q.c - dy) * w;
          }
          const keep = 1 - m.fuji[k];
          live[k * 3] = x + dx * keep * ease(0, 70, Math.min(x, W - x));
          live[k * 3 + 1] = y + dy * keep * ey;
          live[k * 3 + 2] = music.get(stripe[k]) * (0.75 + 0.5 * music.beat);
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, liveBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, live);

      // ---- the drops
      let n = 0;
      const put = (x, y, r, a) => { dropData[n * 4] = x; dropData[n * 4 + 1] = y; dropData[n * 4 + 2] = r; dropData[n * 4 + 3] = a; n++; };
      const kick = music.hitBeat ? R : 0, snap = music.hitSnap ? R : 0;
      for (const d of home) {
        if (kick) { // away from the lip of the wave, the nearer the harder
          const X = d.x - 430, Y = d.y - 262, l = Math.hypot(X, Y) || 1, f = kick * (110 + 380 * Math.exp(-l / 170)) * (0.45 + d.k * 0.9) / Math.sqrt(0.55 + d.r * 0.4);
          d.vx += (X / l) * f * 0.75 + (rnd() - 0.4) * 30 * kick; d.vy += (Y / l) * f * 0.35 - f * 0.75;
        }
        if (snap && rnd() < 0.4) { d.vx += (rnd() - 0.35) * 260 * snap; d.vy -= rnd() * 240 * snap; }
        const b = music.get(clamp((d.x - 360) / 440, 0, 1));
        // between the beats each goes round on its own way, the louder the wider, and hops with its band
        const way = M.t * (1.3 + d.k * 2.2) * (d.k > 0.5 ? 1 : -1) + d.k * 40, wide = (6 + (22 + 40 * d.k) * music.level * Math.min(1.3, R)) * M.alive;
        const gx = Math.cos(way) * wide, gy = Math.sin(way) * wide * 0.7 - b * (26 + 60 * d.k);
        d.vx += ((gx - d.ox) * 17 - d.vx * 2.6) * dt; d.vy += ((gy - d.oy) * 17 - d.vy * 2.6) * dt;
        d.ox += d.vx * dt; d.oy += d.vy * dt;
        d.s += (1 + b * 1.2 - d.s) * (1 - Math.exp(-dt * 16));
        put(d.x + d.ox, d.y + d.oy, d.r * d.s, 1);
      }
      let fresh = 0;
      if (music.hitBeat) fresh += 34; else if (music.hitSnap) fresh += 14;
      if (rnd() < dt * music.high * 70) fresh += 1 + Math.floor(rnd() * 2); // a fine spray with the high notes
      for (fresh = Math.round(fresh * R); fresh > 0; fresh--) {
        const p = spray[nextSpray = (nextSpray + 1) % SPRAY];
        const t = rnd() < 0.82 ? TIPS[Math.floor(rnd() * TIPS.length)] : [250 + rnd() * 90, 415 + rnd() * 12];
        waterAt(t[0], t[1]);
        const g = 0.5 + rnd() * 0.9;
        Object.assign(p, { life: 1, x: t[0] + out[0] + (rnd() - 0.5) * 12, y: t[1] + out[1] + (rnd() - 0.5) * 10, vx: (30 + rnd() * 280) * g, vy: (-270 * rnd() - 40) * g, r: 0.8 + rnd() * rnd() * 3.6 });
      }
      for (const p of spray) {
        if (p.life <= 0) continue;
        p.vy += 250 * dt; p.vx *= Math.exp(-dt * 0.5);
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.life -= dt * 0.42;
        if (p.y > 500 + p.r * 14) p.life -= dt * 6; // it falls into the sea
        if (p.life > 0) put(p.x, p.y, p.r, Math.min(1, p.life * 5));
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, dropBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, dropData, 0, n * 4);
      count = n;
    }
    function draw(v) {
      gl.bindVertexArray(net);
      print.use({ u_plate: texPlate, u_sky: texSky, u_view: v.view, u_fade: v.fade, u_flow: 26 * M.alive * (0.35 + 0.9 * music.level), u_phase: phase, u_flash: 0.1 * v.now.flash, u_scale: v.scale });
      gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(dropNet);
      drop.use({ u_px: v.zoom, u_view: v.view, u_fade: v.fade });
      gl.drawArrays(gl.POINTS, 0, count);
    }
    return { W, H, plate, crest: true, step, draw };
  }

  // ================================================================== the other paintings
  // FIELD: vec4 field(vec2 p) for the point p of the picture: how far from it (in its pixels) the
  // paint is taken from, and two amounts of light. LIGHT: vec3 light(...) puts that light on the
  // colour. Both get the bands of the music (band(0..1)) and the scene's own numbers u_e.
  const QUAD_V = 'layout(location=0) in vec2 a_p; uniform vec4 u_view; uniform vec2 u_size; out vec2 v_uv; void main() { v_uv = a_p; gl_Position = vec4(a_p * u_size * u_view.xy + u_view.zw, 0.0, 1.0); }';
  const f1 = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));
  const vec4s = (name, rows) => `const vec4 ${name}[${rows.length}] = vec4[](${rows.map((r) => `vec4(${[0, 1, 2, 3].map((i) => f1(r[i] || 0)).join(',')})`).join(',')});\n`;
  function painted(id, def) {
    return async (gl, music, soft) => {
      const P = ARTIST_PICTURES[id], W = P.w, H = P.h, n = def.values || 1;
      const [plate, mask] = await Promise.all([picture(P.plate), P.mask ? picture(P.mask) : null]);
      const shared = `uniform float u_t, u_alive, u_beat, u_bass, u_mid, u_high, u_level, u_phase, u_flow, u_fade; uniform float u_b[${N}], u_e[${n}]; uniform sampler2D u_plate, u_mask;
      const vec2 S = vec2(${W}.0, ${H}.0);
      float band(float x) { float f = clamp(x, 0.0, 1.0) * ${N - 1}.0; int i = int(f); return mix(u_b[i], u_b[min(i + 1, ${N - 1})], fract(f)); }
      // the bands around x together: for light over a soft ground, where single ones would draw lines
      float wide(float x) { float s = 0.0; for (int i = -4; i <= 4; i++) s += band(x + float(i) * 0.05); return s / 9.0; }
      ${NOISE}\n${def.lists || ''}`;
      // without float targets the field is kept in bytes: half a pixel fine, enough
      const pack = soft ? 'o = f;' : 'o = vec4(f.xy / 128.0 + 0.5, f.zw * 0.25);', unpack = soft ? '' : 'f = vec4((f.xy - 0.5) * 128.0, f.zw * 4.0);';
      const field = program(gl, QUAD_V, `in vec2 v_uv; out vec4 o; ${shared}\n${def.FIELD}\nvoid main() { vec4 f = field(v_uv * S); ${pack} }`);
      const show = program(gl, QUAD_V, `in vec2 v_uv; out vec4 o; uniform sampler2D u_field, u_run; const int STEPS = ${def.steps || 1}; ${shared}\n${PIC}\n${FLOW}\n${def.LIGHT}
      void main() {
        vec4 f = texture(u_field, v_uv); ${unpack}
        vec2 uv = v_uv + f.xy / S;
        vec3 c = bending(uv);
        o = vec4(clamp(light(c, uv * S, f, uv), 0.0, 1.0), u_fade);
      }`);
      const net = netOf(W, H), run = { width: net.NX, height: net.NY, data: new Uint8Array(net.NP * 4).fill(127) };
      if (def.toward) {
        const m = pixels(mask, net.NX, net.NY), [x, y] = net.currents(plate, (px, py, k) => def.toward(px, py, m[k * 4] / 255, m[k * 4 + 1] / 255, m[k * 4 + 2] / 255), 8, 0.35);
        for (let k = 0; k < net.NP; k++) { run.data[k * 4] = Math.round(127 + 127 * clamp(x[k], -1, 1)); run.data[k * 4 + 1] = Math.round(127 + 127 * clamp(y[k], -1, 1)); }
      }
      const tex = { u_plate: texture(gl, plate, 0), u_mask: texture(gl, mask || plate, 1, true), u_run: texture(gl, run, 2) };
      const fw = Math.round(W * 0.6), fh = Math.round(H * 0.6), into = gl.createFramebuffer(), way = { tex: gl.createTexture(), unit: 3 };
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, way.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, soft ? gl.RGBA16F : gl.RGBA8, fw, fh, 0, gl.RGBA, soft ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, way.tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const quad = gl.createVertexArray();
      gl.bindVertexArray(quad);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      const e = new Float32Array(n), act = def.act ? def.act(e) : () => {};
      let phase = 0, high = 0;
      return {
        W, H, plate,
        step(dt, now) {
          phase = (phase + dt * (0.3 + 0.9 * music.level + (def.surge || 0) * now.flash)) % 1;
          high += (music.high - high) * (1 - Math.exp(-dt * 14));
          act(dt, now, music);
        },
        draw(v) {
          const all = { u_t: v.now.t, u_alive: v.now.alive, u_beat: v.now.flash, u_bass: v.now.bass, u_mid: v.now.mid, u_high: high, u_level: v.now.warm, u_phase: phase, u_flow: (def.flow || 0) * v.now.alive * (0.4 + 0.9 * music.level), u_b: music.band, u_e: e, u_size: [W, H], u_plate: tex.u_plate, u_mask: tex.u_mask };
          gl.disable(gl.BLEND);
          gl.disable(gl.SCISSOR_TEST);
          gl.bindVertexArray(quad);
          gl.bindFramebuffer(gl.FRAMEBUFFER, into);
          gl.viewport(0, 0, fw, fh);
          field.use(Object.assign({ u_view: [2 / W, 2 / H, -1, -1] }, all));
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, v.w, v.h);
          if (v.box) gl.enable(gl.SCISSOR_TEST);
          gl.enable(gl.BLEND);
          show.use(Object.assign({ u_view: v.view, u_fade: v.fade, u_run: tex.u_run, u_field: way }, all));
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      };
    };
  }
  // rings that run out from a place: their ages in u_e from the number at on, one more with each beat
  function rings(e, at, count) {
    let next = 0;
    e.fill(9, at, at + count);
    return (dt, music) => {
      for (let i = 0; i < count; i++) e[at + i] = Math.min(9, e[at + i] + dt);
      if (music.hitBeat) { e[at + next] = 0; next = (next + 1) % count; }
    };
  }

  // ------------------------------------------------------------------ van Gogh: The Starry Night
  // the strokes of the sky run and its two whirls wind up, each beat sends a gust of light across
  // it, stars and the moon beat and throw rings, the cypress burns like a flame, the hills roll,
  // the windows of the village light up
  const STARS = [[103, 36, 52], [242, 27, 30], [367, 32, 40], [441, 55, 30], [661, 73, 58], [249, 151, 44], [766, 201, 54], [347, 280, 31], [36, 392, 28], [132, 416, 38], [379, 462, 78], [990, 146, 128]];
  const WHIRLS = [[552, 292, 175], [738, 400, 105]];
  const starry = {
    values: STARS.length + 7, flow: 72, steps: 5, surge: 0.9,
    lists: vec4s('STARS', STARS) + vec4s('WHIRLS', WHIRLS),
    toward(x, y, sky, tree) {
      if (tree > 0.25) return [0.05, -1, tree > 0.9 ? 0.2 : 0]; // inside only, or it would tear
      sky *= clamp((x - 12) / 110, 0, 1) * clamp((1068 - x) / 60, 0, 1) * clamp((y + 10) / 40, 0, 1); // nothing comes in over the edge
      for (const [a, b, r] of STARS) if (Math.hypot(x - a, y - b) < r * 1.35) return [b - y, x - a, sky];
      for (const [a, b, r] of WHIRLS) if (Math.hypot(x - a, y - b) < r) return [b - y, x - a, sky];
      return [1, 0.1, sky];
    },
    act(e) {
      const s = [...STARS, 0, 0].map((_, i) => (i < STARS.length ? spring(170, 11) : spring(14, 2.4))), gust = rings(e, 14, 5);
      return (dt, now, music) => {
        for (let i = 0; i < STARS.length; i++) e[i] = s[i].to(i === 11 ? now.bass * 0.8 + now.flash * 0.4 : music.get(0.08 + ((i * 5) % 11) / 12) * 1.2 + now.flash * 0.25, dt);
        for (let i = 0; i < 2; i++) e[12 + i] = s[12 + i].to((now.bass * 1.5 + now.flash * 0.9 - 0.5 * now.alive) * (i ? 1.25 : 1) + Math.sin(now.t * 0.9 + i * 2) * 0.45 * now.alive, dt);
        gust(dt, music);
      };
    },
    FIELD: `vec4 field(vec2 p) {
      vec3 m = textureLod(u_mask, p / S, 2.0).rgb;
      vec2 d = vec2(0.0); float glow = 0.0, wind = 0.0;
      for (int i = 0; i < 2; i++) {
        vec2 q = p - WHIRLS[i].xy; float l = dot(q, q) / (WHIRLS[i].z * WHIRLS[i].z);
        if (l < 1.0) { float a = -u_e[12 + i] * 0.62 * (1.0 - l) * (1.0 - l); d += vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) - q; }
      }
      for (int i = 0; i < 12; i++) {
        vec2 q = p - STARS[i].xy; float r = STARS[i].z, l = length(q) / r;
        if (l < 2.2) {
          float e = u_e[i], w = max(0.0, 1.0 - l * l / 1.96);
          d -= q * w * w * clamp(e, -0.25, 1.4) * 0.36;
          d += q / max(l * r, 1.0) * sin(l * 9.0 - u_t * 6.0) * e * 3.6 * w;
          glow += e * (exp(-l * l * 1.3) + 0.45 * w * smoothstep(0.35, 1.0, sin(l * 9.0 - u_t * 6.0)));
        }
      }
      // a slow swell through the whole sky
      d += vec2(sin(p.y * 0.013 + u_t), cos(p.x * 0.011 + u_t * 1.1)) * 6.0 * u_alive * (0.5 + u_mid);
      // gusts: each beat sends one from the left, it lifts the strokes and lights them
      for (int i = 0; i < 5; i++) {
        float age = u_e[14 + i];
        if (age < 3.0) { float x = (p.x + 70.0 * sin(p.y * 0.011 + float(i) * 1.7) + 90.0 - age * 520.0) / 75.0, g = exp(-x * x) * smoothstep(3.0, 1.2, age) * min(1.0, u_alive * 1.4); wind += g; d += vec2(-7.0, 11.0) * g; }
      }
      d *= m.r * smoothstep(-10.0, 70.0, p.x) * smoothstep(1085.0, 1040.0, p.x);
      // the flame of the cypress: still at its foot, wild at the top
      float h = clamp((866.0 - p.y) / 820.0, 0.0, 1.0);
      d.x += m.g * h * (sin(p.y * 0.021 + u_t * 3.1) * (7.0 + 17.0 * u_bass) + sin(p.y * 0.05 + u_t * 6.3) * (2.0 + 7.0 * u_high)) * u_alive;
      d.y += m.g * h * (13.0 * u_beat + 10.0 * u_bass);
      // hills and trees breathe
      float ground = 1.0 - clamp(m.r + m.g, 0.0, 1.0);
      d.y += ground * (sin(p.x * 0.014 - u_t * 1.9) * 7.0 * u_mid + sin(p.x * 0.03 - u_t * 3.0) * 4.0 * u_bass) * smoothstep(866.0, 760.0, p.y);
      return vec4(d, glow, min(wind, 1.5) * m.r * u_alive);
    }`,
    LIGHT: `vec3 light(vec3 c, vec2 p, vec4 f, vec2 uv) {
      vec3 m = texture(u_mask, uv).rgb; float l = dot(c, vec3(0.3, 0.59, 0.11));
      c += (1.0 - c) * f.w * smoothstep(0.25, 0.75, l) * vec3(0.24, 0.34, 0.40); // the strokes under a gust
      float warm = smoothstep(-0.05, 0.25, c.r - c.b);
      c += (1.0 - c) * m.r * min(f.z, 1.3) * (0.12 + 0.42 * l) * mix(vec3(0.55, 0.8, 1.0), vec3(1.0, 0.85, 0.35), warm);
      // the light strokes of the sky flicker, each with a band of its own
      c += (1.0 - c) * m.r * smoothstep(0.35, 0.75, l) * wide(noise(p * 0.02 + u_t * 0.15)) * 0.36 * vec3(0.7, 0.9, 1.0);
      // windows, and their shine on the houses
      float on = band(0.2 + 0.7 * hash(floor(p / 34.0))) * 1.3;
      float shine = textureLod(u_mask, uv, 3.5).b * smoothstep(690.0, 730.0, p.y);
      c = mix(c, vec3(1.0, 0.86, 0.30), m.b * smoothstep(690.0, 730.0, p.y) * clamp(on, 0.0, 0.9));
      c += shine * on * vec3(1.0, 0.62, 0.16) * 0.9;
      return c;
    }`
  };

  // ------------------------------------------------------------------ Mondrian: Composition
  // the black lines slide and stay straight, the fields brighten, a beat paints a square into a
  // light field, small blocks of colour run along the lines as in his Broadway Boogie Woogie
  const COLS = [[101, 0], [218, 1], [335, 0], [566, 1], [711, 1], [855, 0]], ROWS = [[97, 0], [330, 1], [563, 1], [682, 0], [796, 1], [859, 0]];
  // the lines as they are painted: middle, from, to (upright ones first)
  const LINES = [[101, 105, 879], [218, 12, 90], [335, 571, 893], [566, 4, 866], [711, 339, 555], [855, 21, 890], [97, 18, 848], [330, 18, 93], [330, 574, 847], [563, 105, 848], [682, 11, 900], [796, 110, 558], [859, 343, 848]];
  const AREAS = [[0, 0, 209, 89, 1], [227, 0, 557, 89, 1], [574, 0, 847, 91, 0], [0, 106, 93, 321, 1], [110, 108, 557, 555, 0], [574, 109, 847, 321, 0], [0, 339, 93, 673, 1], [574, 339, 702, 555, 1], [720, 339, 847, 555, 1], [864, 20, 900, 673, 1], [343, 573, 557, 673, 1], [574, 573, 847, 673, 1], [0, 691, 93, 900, 0], [343, 691, 557, 788, 1], [574, 691, 847, 850, 0], [110, 805, 327, 900, 1], [343, 868, 847, 900, 1], [864, 691, 900, 900, 0]];
  const mondrian = {
    values: 12 + 18 * 3,
    lists: vec4s('AREAS', AREAS) + vec4s('LINES', LINES) + `const float KX[6] = float[](${COLS.map((v) => f1(v[0])).join(',')}), KY[6] = float[](${ROWS.map((v) => f1(v[0])).join(',')});\n`,
    act(e) {
      const s = Array.from({ length: 12 }, () => spring(60, 6)), white = AREAS.map((a, i) => (a[4] ? i : -1)).filter((i) => i >= 0);
      const reach = [20, 26, 30, 24, 30, 9, 16, 26, 22, 22, 15, 9];
      let turn = 0, last = -1;
      e.fill(9, 30, 48);
      return (dt, now, music) => {
        if (music.hitBeat) turn++;
        for (let i = 0; i < 12; i++) {
          const v = music.get(((i * 5) % 12) / 12) * 1.1 + now.flash * 0.35;
          e[i] = clamp(s[i].to(v * ((i + turn) % 2 ? 1 : -1) * Math.min(1, now.R), dt), -1.15, 1.15) * reach[i];
        }
        for (let i = 0; i < 18; i++) {
          e[12 + i] = music.get(((i * 7) % 18) / 18);
          e[30 + i] = Math.min(9, e[30 + i] + dt);
        }
        if ((music.hitBeat || (music.hitSnap && Math.random() < 0.35)) && now.R > 0) {
          let k; do k = white[Math.floor(Math.random() * white.length)]; while (k === last);
          last = k; e[30 + k] = 0; e[48 + k] = Math.floor(Math.random() * 3);
        }
      };
    },
    FIELD: `float slide(float p, int from) {
      float a = 0.0, da = 0.0; // the last edge passed: where it is now, how far it went
      for (int i = 0; i < 6; i++) {
        float k = from == 0 ? KX[i] : KY[i], d = u_e[from + i], b = k - 11.0 + d;
        if (p < b) return -mix(da, d, (p - a) / (b - a));
        if (p < b + 22.0) return -d;
        a = b + 22.0; da = d;
      }
      return -mix(da, 0.0, clamp((p - a) / (900.0 - a), 0.0, 1.0));
    }
    vec4 field(vec2 p) { return vec4(slide(p.x, 0), slide(p.y, 6), 0.0, 0.0); }`,
    LIGHT: `vec3 paint(float k) { return k < 0.5 ? vec3(0.95, 0.80, 0.05) : k < 1.5 ? vec3(0.86, 0.14, 0.10) : k < 2.5 ? vec3(0.03, 0.30, 0.55) : vec3(0.86, 0.89, 0.92); }
    vec3 light(vec3 c, vec2 p, vec4 f, vec2 uv) {
      float l = dot(c, vec3(0.3, 0.59, 0.11)), weave = 0.93 + 0.14 * (l - 0.5) * 0.3 + 0.05 * noise(p * vec2(1.1, 0.35));
      for (int i = 0; i < 18; i++) {
        vec4 r = AREAS[i];
        if (p.x < r.x || p.y < r.y || p.x > r.z || p.y > r.w) continue;
        float e = u_e[12 + i], age = u_e[30 + i];
        vec2 half_ = (r.zw - r.xy) * 0.5, q = abs(p - (r.xy + r.zw) * 0.5) / half_; float in_ = max(q.x, q.y);
        if (min(c.r, min(c.g, c.b)) < 0.55 && l > 0.12) c = c * (1.0 + e * (0.45 - 0.25 * in_)) + c * smoothstep(0.03, 0.0, abs(in_ - fract(u_t * 0.35)) - 0.02) * e * 0.18;
        else if (l > 0.55 && age < 2.0) {
          float size = (1.0 - exp(-age * 11.0)) * smoothstep(1.5, 0.35, age), a = smoothstep(size * 0.86 + 0.01, size * 0.86 - 0.01, in_) * step(0.02, size) * min(1.0, u_alive * 1.5);
          c = mix(c, paint(u_e[48 + i]) * weave, a);
        }
      }
      // blocks on the lines
      for (int i = 0; i < 13; i++) {
        vec4 n = LINES[i]; bool up = i < 6;
        float x = up ? p.x : p.y, y = up ? p.y : p.x;
        if (abs(x - n.x) > 6.2 || y < n.y + 3.0 || y > n.z - 3.0 || l > 0.35) continue;
        float s = (y + u_t * (i % 2 == 0 ? 46.0 : -46.0)) / 19.0, k = floor(s), h = hash(vec2(k, float(i) + 3.0));
        float on = smoothstep(0.0, 0.12, band(fract(h * 7.3)) * 1.25 * u_alive - 0.36 - h * 0.35) * step(abs(fract(s) - 0.5), 0.33);
        c = mix(c, paint(floor(hash(vec2(k, float(i) + 9.0)) * 3.99)) * weave, on);
      }
      return c;
    }`
  };

  // ------------------------------------------------------------------ Klimt: The Tree of Life
  // every spiral winds up with its band (big ones with the basses), a beat sends gold from the
  // trunk along the branches, the ornaments of the robes glitter, gold dust rises
  // each spiral: where, how big, which way it winds
  const SPIRALS = [[200,28,35,1], [242,16,18,-1], [292,39,42,1], [330,62,11,-1], [366,26,30,1], [420,38,18,1], [482,33,35,1], [360,75,19,-1], [402,90,25,-1], [471,78,25,-1], [526,69,35,-1], [548,110,19,-1], [238,111,46,1], [309,105,32,-1], [320,142,18,-1], [188,84,11,-1], [177,146,18,-1], [278,174,39,1], [375,168,46,1], [426,148,18,-1], [424,188,21,-1], [501,152,50,1], [202,194,37,1], [555,224,28,-1], [255,225,12,1], [322,254,41,1], [429,254,41,-1], [368,256,19,1], [498,258,30,1], [206,278,34,1], [232,254,11,-1], [350,278,12,-1], [384,290,16,1], [578,22,23,-1], [656,40,50,-1], [730,39,23,-1], [786,26,28,-1], [856,42,37,-1], [909,16,16,1], [910,50,14,1], [952,36,32,-1], [612,94,27,1], [792,80,16,1], [735,98,25,-1], [663,134,23,-1], [710,124,12,-1], [603,176,35,-1], [778,174,39,-1], [717,196,28,-1], [831,200,12,-1], [664,274,32,-1], [766,268,35,1], [832,256,35,-1], [878,291,12,1], [642,306,16,1], [278,334,34,-1], [219,356,18,-1], [333,320,18,-1], [360,357,35,1], [436,316,27,1], [522,344,39,1], [261,400,37,1], [312,396,16,1], [420,394,30,1], [468,399,21,1], [327,436,14,-1], [298,476,27,1], [374,468,42,1], [444,471,35,1], [609,332,25,-1], [754,312,18,-1], [717,348,25,-1], [820,322,16,1], [790,363,35,-1], [876,340,25,1], [636,398,27,-1], [854,388,16,-1], [850,412,14,-1], [714,424,35,1], [826,440,16,1], [675,458,19,-1], [778,471,42,-1], [855,478,30,-1], [32,33,28,1], [130,27,32,1], [16,104,23,1], [22,154,32,1], [52,262,28,-1], [39,213,12,1], [56,316,12,-1], [24,354,39,-1], [22,483,30,-1], [164,170,12,1], [170,242,11,-1], [1020,33,28,-1], [1110,42,32,-1], [1023,93,18,-1], [1070,87,34,-1], [1062,159,18,-1], [1131,104,19,-1], [1126,158,23,-1], [1074,218,11,1], [1096,266,25,1], [1098,315,18,1], [1122,356,30,-1], [1098,398,11,1], [1132,484,30,-1]];
  const klimt = {
    values: SPIRALS.length + 5,
    lists: vec4s('SPIRALS', SPIRALS) + `const int NS = ${SPIRALS.length};\n`,
    act(e) {
      const n = SPIRALS.length, s = SPIRALS.map(([, , r]) => spring(150 - r * 1.8, 7)), pulse = rings(e, n, 5);
      return (dt, now, music) => {
        for (let i = 0; i < n; i++) {
          const [x, , r, way] = SPIRALS[i], v = music.get(clamp(1.02 - r / 46 + ((i * 7) % 10 - 5) * 0.02, 0, 1));
          e[i] = s[i].to((v * 1.5 + now.flash * 0.35 + Math.sin(now.t * 0.9 + x * 0.01) * 0.16 * now.alive), dt) * way;
        }
        pulse(dt, music);
      };
    },
    FIELD: `vec4 field(vec2 p) {
      vec3 m = textureLod(u_mask, p / S, 2.0).rgb; vec2 d = vec2(0.0); float e = 0.0;
      for (int i = 0; i < NS; i++) {
        vec4 s = SPIRALS[i]; vec2 q = p - s.xy; float l = dot(q, q) / (s.z * s.z);
        if (l < 1.0) { float w = (1.0 - l) * (1.0 - l), a = -u_e[i] * 1.15 * w; d += vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) - q - q * abs(u_e[i]) * 0.10 * w; e += abs(u_e[i]) * (1.0 - l); }
      }
      float robes = max(m.r, m.g);
      d *= 1.0 - robes;
      // the crown moves in a light wind, the two robes sway from the ground
      float h = clamp((575.0 - p.y) / 560.0, 0.0, 1.0);
      d += (1.0 - robes) * (1.0 - m.b) * h * vec2(sin(p.y * 0.008 + p.x * 0.004 + u_t), cos(p.x * 0.010 + u_t * 0.8)) * 4.0 * u_alive * (0.4 + u_mid);
      d.x += robes * h * h * (sin(u_t * 1.4 + step(576.0, p.x) * 2.0) * 7.0 * (0.4 + u_bass) + sin(p.y * 0.03 + u_t * 2.4) * 2.0) * u_alive;
      return vec4(d, e, 0.0);
    }`,
    LIGHT: `vec3 light(vec3 c, vec2 p, vec4 f, vec2 uv) {
      vec3 m = texture(u_mask, uv).rgb; float robes = max(m.r, m.g), l = dot(c, vec3(0.3, 0.59, 0.11));
      float branch = (1.0 - smoothstep(0.55, 0.74, l)) * smoothstep(0.12, 0.3, c.r - c.b) * (1.0 - robes) * smoothstep(585.0, 565.0, p.y);
      // gold on the wound spirals and in the pulses from the trunk
      float far = length((p - vec2(567.0, 500.0)) * vec2(1.0, 1.15)) / 640.0, run = 0.0;
      for (int i = 0; i < 5; i++) { float a = u_e[NS + i], w = (far - a * 0.95) / 0.075; if (a < 1.6) run += exp(-w * w) * (1.0 - a / 1.6); }
      float gold = branch * (f.z * 0.55 + run * 1.1 * u_alive);
      c += gold * vec3(0.55, 0.33, 0.04);
      // ornaments: each its own band; what shines is the paint itself
      vec2 g = p / 17.0, i0 = floor(g); float near = 9.0, id = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 k = i0 + vec2(x, y), o = k + 0.2 + 0.6 * vec2(hash(k), hash(k + 7.7)) - g; float q = dot(o, o); if (q < near) { near = q; id = hash(k + 3.1); } }
      float orn = max(robes, max(m.b, smoothstep(572.0, 582.0, p.y)));
      float face = max(smoothstep(46.0, 34.0, length((p - vec2(156.0, 85.0)) * vec2(1.0, 0.8))), smoothstep(48.0, 36.0, length(p - vec2(880.0, 105.0))));
      face = max(face, m.r * smoothstep(222.0, 196.0, p.y)); // and her shoulders
      float e = band(id) * orn * (1.0 - face);
      c = mix(vec3(l), c, 1.0 + 0.25 * e) * (1.0 + e * mix(0.75, 0.12, smoothstep(0.3, 0.8, l)));
      // sparks of gold leaf with the highs, dust that rises
      vec2 s = p / 7.0, sk = floor(s); float h = hash(sk), tw = fract(h * 13.0 + u_t * 0.7);
      c += (branch + orn * 0.5 * (1.0 - face)) * step(0.90, h) * smoothstep(0.5, 0.0, length(fract(s) - 0.5)) * smoothstep(0.25, 0.0, abs(tw - 0.5)) * u_high * 2.2 * vec3(1.0, 0.82, 0.4);
      for (int n = 0; n < 2; n++) {
        vec2 q = vec2(p.x + sin(p.y * 0.012 + u_t + float(n)) * 12.0, p.y + u_t * (34.0 + 22.0 * float(n))) / (52.0 - 16.0 * float(n)), k = floor(q);
        float a = hash(k + float(n) * 31.0); vec2 o = fract(q) - 0.25 - 0.5 * vec2(hash(k + 5.0), hash(k + 9.0));
        c += step(0.62, a) * smoothstep(0.055, 0.0, length(o)) * u_alive * (0.25 + 1.2 * band(a)) * vec3(0.75, 0.55, 0.2) * (1.0 - face);
      }
      return c;
    }`
  };

  // ------------------------------------------------------------------ Kandinsky: Composition VIII
  // he painted music: the circles beat, the lines are strings that get plucked, the arches fill
  // like the bars of a spectrum, the chequered wings light up
  const K = 0.62, scaled = (rows) => rows.map((r) => r.map((v) => Math.round(v * K * 10) / 10));
  const CIRCLES = scaled([[244, 274, 204], [391, 482, 77], [201, 995, 71], [776, 1215, 58], [995, 427, 68], [991, 283, 17], [1098, 129, 28], [1327, 203, 33], [1193, 350, 26], [1440, 655, 50], [1334, 656, 60], [1538, 297, 71], [1782, 250, 46], [1786, 372, 46], [1926, 289, 37], [1609, 602, 67], [1498, 1073, 58], [1728, 1174, 97], [1257, 155, 38], [1668, 99, 18], [1849, 1255, 38]]);
  const STRINGS = scaled([[588, 143, 838, 258], [665, 130, 665, 494], [612, 261, 735, 259], [625, 287, 750, 283], [215, 687, 930, 490], [525, 1279, 878, 1038], [584, 1359, 833, 1115], [823, 1105, 1020, 1107], [824, 1146, 1030, 1147], [668, 357, 365, 675], [668, 357, 1220, 840],
    [1195, 32, 877, 1233], [1195, 32, 1567, 1298], [1006, 130, 1355, 352], [1015, 213, 1355, 352], [1190, 882, 1190, 1400], [1363, 782, 1720, 1155], [1357, 1072, 1677, 1072], [1456, 1229, 1700, 1225], [1590, 710, 2000, 1338], [1388, 0, 1388, 258], [635, 864, 1226, 752], [612, 948, 1158, 787],
    [1084, 1028, 1905, 412], [1512, 682, 1916, 810], [262, 862, 585, 1040], [1365, 955, 1145, 1195], [1310, 870, 1115, 1075], [1789, 541, 2000, 546], [1783, 588, 2000, 593], [1784, 637, 2000, 643], [1869, 475, 1865, 718], [1918, 475, 1916, 718], [1967, 475, 1967, 720], [1045, 525, 1250, 420], [1020, 575, 1360, 397]]);
  const ARCHES = scaled([[937, 944, 85], [1108, 944, 84], [1282, 944, 85], [1456, 944, 84]]);
  const kandinsky = {
    values: CIRCLES.length + STRINGS.length + 4,
    lists: vec4s('CIRCLES', CIRCLES) + vec4s('STRINGS', STRINGS) + vec4s('ARCHES', ARCHES) + `const int NC = ${CIRCLES.length}, NL = ${STRINGS.length};\n`,
    act(e) {
      const nc = CIRCLES.length, nl = STRINGS.length, c = CIRCLES.map((v) => spring(v[2] > 90 ? 130 : 190, v[2] > 90 ? 13 : 12)), a = ARCHES.map(() => spring(150, 9));
      const amp = new Float32Array(nl), len = STRINGS.map(([x, y, u, v]) => Math.hypot(u - x, v - y));
      let time = 0;
      return (dt, now, music) => {
        time += dt;
        for (let i = 0; i < nc; i++) e[i] = c[i].to(i === 0 ? now.bass * 0.7 + music.beat * 0.6 * now.R : music.get(clamp(1.0 - CIRCLES[i][2] / 60 + ((i * 3) % 7 - 3) * 0.05, 0.04, 0.96)) * 1.2, dt);
        for (let i = 0; i < nl; i++) {
          const v = music.get(clamp(1.02 - len[i] / 640, 0, 1));
          amp[i] = Math.max(amp[i] * Math.exp(-dt * 3.2), v * 0.95, (music.hitBeat && i % 3 === 0) || (music.hitSnap && i % 3 === 1) ? Math.min(1.2, now.R) : 0);
          e[nc + i] = amp[i] * Math.sin(time * (26 + 9000 / (len[i] + 160)) + i) * Math.min(6.5, 2.2 + len[i] * 0.014);
        }
        for (let i = 0; i < 4; i++) e[nc + nl + i] = a[i].to(music.get(0.1 + i * 0.25) * 1.1 + (music.beat * 0.25 * now.R), dt);
      };
    },
    FIELD: `vec4 field(vec2 p) {
      vec2 d = vec2(0.0); float glow = 0.0, inner = 0.0;
      for (int i = 0; i < NL; i++) {
        vec2 a = STRINGS[i].xy, b = STRINGS[i].zw - a; float n = length(b); b /= n;
        vec2 q = p - a; float t = dot(q, b) / n, s = dot(q, vec2(-b.y, b.x));
        if (t > 0.0 && t < 1.0 && abs(s) < 34.0) d -= vec2(-b.y, b.x) * u_e[NC + i] * sin(t * 3.14159) * (i % 2 == 0 ? 1.0 : 0.65 + 0.7 * cos(t * 3.14159)) * exp(-s * s / 170.0);
      }
      for (int i = 0; i < NC; i++) {
        vec4 r = CIRCLES[i]; float e = u_e[i], k = i == 0 ? 0.13 : i == 1 || i == 9 || i == 10 ? 0.10 : i == 17 ? 0.2 : 0.34;
        vec2 at = vec2(sin(u_t * 0.9 + float(i) * 2.1), cos(u_t * 1.1 + float(i) * 1.7)) * u_alive * min(5.0, 1.5 + r.z * 0.06) * (i == 0 ? 0.4 : 1.0) * (0.5 + e);
        vec2 q = p - r.xy; float l = length(q) / r.z;
        if (l < 2.0) {
          float w = 1.0 - smoothstep(1.05, i == 1 ? 1.3 : 1.95, l), big = 1.0 / (1.0 + max(e, -0.3) * k) - 1.0;
          vec2 go = q * big - at;
          if (i == 10) { float a = -e * 0.7; w = 1.0 - smoothstep(1.02, 1.35, l); go += vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) - q; }
          d = mix(d, go, w);
          inner += e * (1.0 - smoothstep(0.95, 1.1, l));
        }
        glow += e * exp(-max(l - 1.0, 0.0) * 2.6) * smoothstep(0.9, 1.08, l) * step(l, 3.0);
      }
      return vec4(d, inner, glow);
    }`,
    LIGHT: `vec3 light(vec3 c, vec2 p, vec4 f, vec2 uv) {
      vec3 m = texture(u_mask, uv).rgb; float l = dot(c, vec3(0.3, 0.59, 0.11)), hi = max(c.r, max(c.g, c.b)), sat = hi - min(c.r, min(c.g, c.b));
      // the paint of the circles glows, the black ones let a little light in
      c = mix(vec3(l), c, 1.0 + 0.45 * f.z * smoothstep(0.1, 0.3, sat)) * (1.0 + 0.34 * f.z * smoothstep(0.1, 0.3, sat));
      // the halos: more colour, over the canvas around
      c = clamp(mix(vec3(l), c, 1.0 + 1.6 * f.w), 0.0, 1.0) + f.w * vec3(0.03, 0.0, -0.05);
      // the arches fill with colour from below, each with its quarter of the spectrum
      for (int i = 0; i < 4; i++) {
        vec4 r = ARCHES[i]; vec2 q = (p - r.xy) / r.z; float e = u_e[NC + NL + i];
        vec3 dye = i == 0 ? vec3(0.62, 0.45, 0.82) : i == 1 ? vec3(1.0, 0.80, 0.15) : i == 2 ? vec3(0.95, 0.30, 0.20) : vec3(0.22, 0.60, 0.88);
        c = mix(c, c * dye, smoothstep(0.97, 0.93, length(q)) * step(q.y, -0.02) * smoothstep(-0.02, 0.02, q.y + e * 1.1) * smoothstep(0.7, 0.85, l) * u_alive);
      }
      // the chequered wings: a bar of light climbs each, its cells in his colours
      float a = dot(p - vec2(316.0, 614.0), normalize(vec2(322.0, -301.0))) / 441.0, b = p.y < 230.0 && p.x > 960.0 ? (p.x - 900.0) / 340.0 : (p.y - 180.0) / 415.0;
      float t = m.r > m.g ? a : b, cell = floor(t * 11.0), on = smoothstep(0.02, 0.16, band(clamp(t, 0.0, 1.0) * 0.9) * 1.2 - 0.12) * max(m.r, m.g);
      float pick = hash(vec2(cell, floor(u_t * 0.5) + (m.r > m.g ? 0.0 : 5.0)));
      vec3 dye = pick < 0.25 ? vec3(1.0, 0.80, 0.12) : pick < 0.5 ? vec3(0.95, 0.33, 0.22) : pick < 0.75 ? vec3(0.25, 0.62, 0.90) : vec3(0.60, 0.40, 0.78);
      c = mix(c, c * dye * 1.12, on * smoothstep(0.72, 0.86, l) * 0.95);
      c = mix(c, c * 1.35, on * smoothstep(0.1, 0.3, sat) * 0.8);
      return c;
    }`
  };

  // ------------------------------------------------------------------ Munch: The Scream
  // the scream runs through nature: rings from the mouth with each beat, the bands of the sky heave
  // with the spectrum, fjord and hills flow, the head trembles and the mouth opens, two men walk on
  const scream = {
    values: 6, flow: 24,
    toward: (x, y, sky, land) => (sky > land ? [1, 0.05, sky] : x > 560 && y > 480 ? [0.3, -1, land * 0.9] : [1, 0.12, land]),
    act(e) {
      const pulse = rings(e, 0, 5), mouth = spring(130, 11);
      return (dt, now, music) => { pulse(dt, music); e[5] = mouth.to(music.mid * 1.1 + now.flash * 0.7, dt); };
    },
    FIELD: `const vec2 MOUTH = vec2(483.0, 700.0), HEAD = vec2(488.0, 655.0);
    vec4 field(vec2 p) {
      vec3 m = textureLod(u_mask, p / S, 2.0).rgb; vec2 d = vec2(0.0), out_ = p - MOUTH; float r = length(out_), ring = 0.0;
      // the sky: long waves, higher where the band of that height is loud
      float y = p.y / 340.0, a = 4.0 + 34.0 * wide(0.05 + 0.8 * clamp(1.0 - y, 0.0, 1.0));
      d.y += m.r * a * (sin(p.x * 0.0075 + p.y * 0.006 - u_t * 1.5) + 0.45 * sin(p.x * 0.017 - p.y * 0.011 + u_t * 2.1)) * u_alive * smoothstep(-10.0, 60.0, p.y);
      d.x += m.r * a * 0.4 * cos(p.y * 0.02 + u_t) * u_alive;
      // fjord and hills go round slowly
      d += m.g * (5.0 + 15.0 * u_bass) * vec2(sin(p.y * 0.012 + u_t * 1.2), cos(p.x * 0.010 + p.y * 0.006 - u_t * 1.4)) * u_alive * 0.75;
      float free = 1.0 - m.b * 0.85;
      for (int i = 0; i < 5; i++) {
        float age = u_e[i]; if (age > 1.9) continue;
        float w = (r - 60.0 - age * 640.0) / (34.0 + age * 26.0), k = exp(-w * w) * (1.0 - age / 1.9) * min(1.0, u_alive * 1.4);
        d -= out_ / max(r, 1.0) * k * 24.0 * free; ring += k * free;
      }
      // the figure: it sways from the ground, trembles with the highs; the head swells, the mouth opens
      if (p.x > 240.0) {
        float h = clamp((1144.0 - p.y) / 620.0, 0.0, 1.0);
        d.x += m.b * h * h * (sin(u_t * 1.7 + p.y * 0.006) * (5.0 + 16.0 * u_bass) + sin(u_t * 23.0) * 3.2 * u_high) * u_alive;
        d.y += m.b * h * 9.0 * u_beat;
        vec2 q = (p - HEAD) / vec2(95.0, 135.0); float l = dot(q, q);
        if (l < 1.0) d -= (p - HEAD) * (1.0 - l) * (1.0 - l) * 0.13 * u_e[5];
        q = (p - MOUTH) / vec2(34.0, 52.0); l = dot(q, q);
        if (l < 1.0) d -= (p - MOUTH) * (1.0 - l) * vec2(0.28, 0.46) * clamp(u_e[5], -0.2, 1.4);
      } else d.y -= m.b * abs(sin(u_t * 2.6 + step(56.0, p.x) * 1.4)) * -9.0 * u_alive * (0.4 + u_mid) * smoothstep(640.0, 420.0, p.y);
      return vec4(d, ring, 0.0);
    }`,
    LIGHT: `vec3 light(vec3 c, vec2 p, vec4 f, vec2 uv) {
      vec3 m = texture(u_mask, uv).rgb; float l = dot(c, vec3(0.3, 0.59, 0.11));
      float e = wide(0.05 + 0.8 * clamp(1.0 - p.y / 340.0, 0.0, 1.0)) * 1.2;
      // red and yellow of the sky burn, blue and green lines of the land shine
      c = mix(vec3(l), c, 1.0 + 0.55 * e * m.r) * (1.0 + 0.32 * e * m.r + 0.12 * u_beat * m.r);
      c = mix(vec3(l), c, 1.0 + 0.9 * u_mid * m.g) * (1.0 + 0.30 * wide(noise(p * 0.012 + u_t * 0.2)) * m.g);
      c *= 1.0 + 0.24 * f.z;
      return c;
    }`
  };

  const SCENES = { wave: waveScene, starry: painted('starry', starry), mondrian: painted('mondrian', mondrian), klimt: painted('klimt', klimt), kandinsky: painted('kandinsky', kandinsky), scream: painted('scream', scream) };

  // behind a painting shown whole: itself, out of focus and dark, with the shadow of the picture
  const BACK_F = `in vec2 v_uv; out vec4 o; uniform sampler2D u_small; uniform vec4 u_box; uniform vec2 u_px; uniform float u_fade, u_level; ${NOISE}
  void main() {
    vec2 z = vec2(textureSize(u_small, 0)), p = v_uv * z - 0.5, i = floor(p), f = p - i;
    vec2 g0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, g3 = f * f * f / 6.0, g1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, g2 = 1.0 - g0 - g1 - g3;
    vec2 a = g0 + g1, b = g2 + g3, u = (i - 0.5 + g1 / a) / z, w = (i + 1.5 + g3 / b) / z;
    vec3 c = (texture(u_small, u).rgb * a.x + texture(u_small, vec2(w.x, u.y)).rgb * b.x) * a.y + (texture(u_small, vec2(u.x, w.y)).rgb * a.x + texture(u_small, w).rgb * b.x) * b.y;
    vec2 q = abs(gl_FragCoord.xy - u_box.xy) - u_box.zw; float far = length(max(q, 0.0)) / u_px.y;
    c *= (0.36 + 0.14 * u_level) * (1.0 - 0.55 * exp(-far * 26.0));
    o = vec4(c + (hash(gl_FragCoord.xy) - 0.5) / 160.0, u_fade);
  }`;

  // ------------------------------------------------------------------ the view
  async function view(host) {
    let S = Object.assign({}, DEFAULTS, host.settings);
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;background:#15130f';
    host.root.appendChild(canvas);
    host.root.addEventListener('dblclick', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (host.root.requestFullscreen) host.root.requestFullscreen().catch(() => {});
    });
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: false });
    if (!gl) throw new Error('WebGL 2 is not available here');
    const soft = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    const music = listen(host), back = program(gl, QUAD_V, BACK_F);
    const corner = gl.createVertexArray();
    gl.bindVertexArray(corner);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // a painting is made when it is first asked for, and kept
    const made = {};
    const scene = (id) => made[id] || (made[id] = SCENES[id](gl, music, soft).then((s) => {
      const c = document.createElement('canvas');
      c.width = 24; c.height = Math.round((24 * s.H) / s.W);
      const g = c.getContext('2d');
      // down in halves, or most of the picture would be left out
      let from = s.plate, w = s.W, h = s.H;
      while (w > 60) { const t = document.createElement('canvas'); w = t.width = w >> 1; h = t.height = Math.max(1, h >> 1); t.getContext('2d').drawImage(from, 0, 0, w, h); from = t; }
      g.drawImage(from, 0, 0, c.width, c.height);
      s.small = texture(gl, c, 4);
      return s;
    }));
    const id = () => (SCENES[S.variant] ? S.variant : 'wave');
    let cur = await scene(id()), old = null, fade = 1, asked = id();
    host.onSettings((s) => {
      S = Object.assign({}, DEFAULTS, s);
      const want = asked = id();
      scene(want).then((next) => { if (want === asked && next !== cur) { old = cur; cur = next; fade = 0; } });
    });

    const now = { R: 1, alive: 0, t: 0, flash: 0, bass: 0, mid: 0, warm: 0 };
    let last = performance.now(), still = 1, pan = 0;
    function show(s, a, w, h, k) {
      // a painting that would lose too much of itself is shown whole
      const most = Math.max(w / s.W, h / s.H), least = Math.min(w / s.W, h / s.H);
      const whole = S.fit === 'whole' || (S.fit !== 'fill' && least / most < 0.66);
      const zoom = whole ? least * 0.94 : most * (1.004 + 0.012 * now.flash);
      const over = Math.max(0, s.H - h / zoom), side = Math.max(0, s.W - w / zoom);
      const cx = whole ? s.W / 2 : s.W / 2 - side * (s.crest ? 0.10 + 0.22 * Math.cos(pan) : 0.42 * Math.cos(pan));
      const cy = whole ? s.H / 2 : s.H / 2 - over * (ease(0.08, 0.6, 0.5 + 0.5 * Math.cos(pan)) - 0.5) * 0.96; // longer at the top
      const vx = (2 * zoom) / w, vy = (-2 * zoom) / h;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (whole) {
        gl.bindVertexArray(corner);
        back.use({ u_view: [2, -2, -1, 1], u_size: [1, 1], u_small: s.small, u_box: [w / 2, h / 2, (s.W * zoom) / 2, (s.H * zoom) / 2], u_px: [w, h], u_fade: a, u_level: now.warm });
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(Math.round(w / 2 - (s.W * zoom) / 2), Math.round(h / 2 - (s.H * zoom) / 2), Math.round(s.W * zoom), Math.round(s.H * zoom));
      }
      s.draw({ view: [vx, vy, -cx * vx, -cy * vy], zoom, scale: Math.max(1, zoom / k), fade: a, now, w, h, box: whole });
      gl.disable(gl.SCISSOR_TEST);
      gl.bindVertexArray(null);
    }
    function frame(time) {
      requestAnimationFrame(frame);
      const dt = clamp((time - last) / 1000, 0.001, 0.05);
      last = time;
      music.step(dt, S.reactivity);
      const quiet = music.level < 0.012;
      still += ((quiet ? 1 : 0) - still) * (1 - Math.exp(-dt * (quiet ? 1.1 : 5)));
      now.R = Math.min(1.5, S.reactivity);
      now.alive = (1 - still) * Math.min(1, now.R * 1.5);
      now.t += dt * (0.5 + 0.9 * music.level) * (1 - 0.9 * still);
      const hit = music.beat * now.R, near = (r) => 1 - Math.exp(-dt * r);
      now.flash += (hit - now.flash) * near(hit > now.flash ? 45 : 7);
      now.bass += (music.bass - now.bass) * near(music.bass > now.bass ? 30 : 8);
      now.mid += (music.mid - now.mid) * near(music.mid > now.mid ? 25 : 8);
      now.warm += (music.level - now.warm) * near(6);
      pan += dt * 0.11 * (1 - still * 0.8) * Math.min(1, now.R * 1.5); // with no reaction the painting hangs still
      if (old && (fade += dt / 1.1) >= 1) { fade = 1; old = null; }
      cur.step(dt, now);
      if (old) old.step(dt, now);

      let k = Math.min(2, window.devicePixelRatio || 1) * (S.loRes ? 0.5 : 1);
      const cw = Math.max(16, canvas.clientWidth), ch = Math.max(16, canvas.clientHeight);
      k = Math.min(k, Math.sqrt(4e6 / (cw * ch)));
      const w = Math.round(cw * k), h = Math.round(ch * k);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.SCISSOR_TEST);
      if (old) show(old, 1, w, h, k);
      show(cur, old ? fade * fade * (3 - 2 * fade) : 1, w, h, k);
    }
    requestAnimationFrame(frame);
  }

  ModMelo.register({ defaults: DEFAULTS, settings: FIELDS, view });
})();
