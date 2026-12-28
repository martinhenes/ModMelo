/* ==========================================================================
   ModMelo plugin: Ferro Sphere
   A ball of liquid metal covered with spikes, each listening to its own band,
   in rings of dust that carry the music round it (WebGL 2).
   With viz-kit/kit.js before it. Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const K = VizKit;

  const PALETTES = {
    chrome: { bg: '#141a38', c1: '#30c8f0', c2: '#8050f0', c3: '#f070d8' },
    mercury: { bg: '#1a1e28', c1: '#c8d8f0', c2: '#6880b0', c3: '#ffffff' },
    plasma: { bg: '#24103c', c1: '#ff38c0', c2: '#6c28ff', c3: '#28e0ff' },
    gold: { bg: '#241808', c1: '#ffb030', c2: '#e85018', c3: '#fff0b0' },
    emerald: { bg: '#08241c', c1: '#28f0a8', c2: '#1878f0', c3: '#c0ff70' },
    crimson: { bg: '#2a0c14', c1: '#ff3050', c2: '#8820f0', c3: '#ffa040' }
  };
  const DEFAULTS = {
    variant: 'chrome', palette: 'chrome', reactivity: 1, punch: 1, bloom: 1,
    c_bg: '#141a38', c_c1: '#30c8f0', c_c2: '#8050f0', c_c3: '#f070d8',
    spikes: 260, length: 1, sharp: 1, shine: 1, spin: 1,
    rings: 3, dust: 24000, ribbons: true, tilt: 14, rays: 1, nebula: 1, distance: 1, loRes: false
  };
  const VARIANTS = {
    chrome: {},
    mercury: { palette: 'mercury', spikes: 160, sharp: 0.75, rays: 0.7, tilt: -12 },
    plasma: { palette: 'plasma', spikes: 280, length: 1.25, sharp: 1.3, rings: 4, rays: 1.5 },
    gold: { palette: 'gold', spikes: 180, spin: 0.6, tilt: 22 },
    emerald: { palette: 'emerald', spikes: 240, rings: 2, tilt: -20, nebula: 1.4 },
    crimson: { palette: 'crimson', spikes: 130, length: 1.5, sharp: 1.6, spin: 1.6 }
  };
  const FIELDS = [
    K.heading('Sphere', 'Koule'),
    K.range('spikes', 'Number of spikes', 'Počet ostnů', 60, 360, 10, K.num),
    K.range('length', 'Length of the spikes', 'Délka ostnů', 0.3, 2, 0.05),
    K.range('sharp', 'Sharpness', 'Ostrost', 0.5, 2, 0.05),
    K.range('shine', 'Shine', 'Lesk', 0.3, 2, 0.05),
    K.range('spin', 'Turning', 'Otáčení', -3, 3, 0.1),
    K.heading('Rings of dust', 'Prstence prachu'),
    K.range('rings', 'Rings', 'Prstence', 0, 4, 1, K.num),
    K.range('dust', 'Grains', 'Zrnka', 2000, 40000, 1000, K.num, { show: (s) => s.rings > 0 }),
    K.toggle('ribbons', 'Threads of light', 'Světelná vlákna'),
    K.range('tilt', 'Tilt', 'Náklon', -40, 40, 1, (v) => `${Math.round(v)}°`),
    K.heading('Space', 'Okolí'),
    K.range('rays', 'Rays', 'Paprsky', 0, 2, 0.05),
    K.range('nebula', 'Nebula', 'Mlhovina', 0, 2, 0.05),
    K.range('distance', 'Distance', 'Vzdálenost', 0.6, 1.6, 0.05)
  ];

  const DUST = 40000, MAXS = 360;
  const RINGS = [1.72, 2.3, 3.0, 3.7];

  // an even ball of triangles: an icosahedron split six times
  function ball(level) {
    const t = (1 + Math.sqrt(5)) / 2;
    const P = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(K.unit);
    let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let l = 0; l < level; l++) {
      const mid = new Map(), next = [];
      const m = (a, b) => {
        const k = a < b ? a * 1e6 + b : b * 1e6 + a;
        if (!mid.has(k)) { mid.set(k, P.length); P.push(K.unit([P[a][0] + P[b][0], P[a][1] + P[b][1], P[a][2] + P[b][2]])); }
        return mid.get(k);
      };
      for (const [a, b, c] of F) { const x = m(a, b), y = m(b, c), z = m(c, a); next.push([a, x, z], [b, y, x], [c, z, y], [x, y, z]); }
      F = next;
    }
    return { P, F };
  }

  K.register({
    PALETTES, DEFAULTS, VARIANTS, fields: FIELDS,
    variantNames: { chrome: ['Iridescent chrome', 'Duhový chrom'], mercury: ['Mercury', 'Rtuť'], plasma: ['Plasma', 'Plazma'], gold: ['Liquid gold', 'Tekuté zlato'], emerald: ['Emerald', 'Smaragd'], crimson: ['Crimson', 'Karmín'] },
    paletteNames: { chrome: ['Cyan, violet & pink', 'Azurová, fialová a růžová'], mercury: ['Silver', 'Stříbrná'], plasma: ['Magenta & cyan', 'Purpurová a azurová'], gold: ['Gold', 'Zlatá'], emerald: ['Emerald', 'Smaragd'], crimson: ['Crimson', 'Karmín'] },
    colours: { c1: ['First light', 'První světlo'], c2: ['Second light', 'Druhé světlo'], c3: ['Third light', 'Třetí světlo'], bg: ['Space', 'Okolí'] }
  }, ({ gl, music, post }) => {
    const { P, F } = ball(6);
    const near = new Float32Array(P.length * 4);
    const pos = new Float32Array(P.length * 3);
    P.forEach((p, i) => pos.set(p, i * 3));
    const skin = K.mesh(gl, [{ data: pos, sizes: [3] }, { data: near, sizes: [4], usage: gl.DYNAMIC_DRAW }]);
    gl.bindVertexArray(skin.vao);
    const idx = new Uint16Array(F.length * 3);
    F.forEach((f, i) => idx.set(f, i * 3));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    // the spikes: evenly over the ball; each point of the skin knows its four nearest
    const spikeTex = gl.createTexture();
    const spikeData = new Float32Array(MAXS * 4);
    gl.bindTexture(gl.TEXTURE_2D, spikeTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, MAXS, 1, 0, gl.RGBA, gl.FLOAT, spikeData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    let spikes = [], count = 0;
    function place(n) {
      count = n;
      const rnd = K.random(77);
      spikes = Array.from({ length: n }, (_, i) => {
        const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963 + (rnd() - 0.5) * 0.12;
        const dir = K.unit([Math.cos(a) * r, y + (rnd() - 0.5) * 0.03, Math.sin(a) * r]);
        return { dir, band: (i * 0.618034) % 1 * 0.92, len: 0.8 + rnd() * 0.4, h: 0.1, v: 0 };
      });
      spikes.forEach((s, i) => spikeData.set(s.dir, i * 4));
      const best = [0, 0, 0, 0], bd = [0, 0, 0, 0];
      for (let i = 0; i < P.length; i++) {
        bd.fill(-2);
        const p = P[i];
        for (let k = 0; k < n; k++) {
          const c = spikes[k].dir, d = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
          if (d <= bd[3]) continue;
          let j = 3;
          while (j > 0 && bd[j - 1] < d) { bd[j] = bd[j - 1]; best[j] = best[j - 1]; j--; }
          bd[j] = d; best[j] = k;
        }
        near.set(best, i * 4);
      }
      skin.put(1, near);
    }

    const pSkin = K.program(gl, `layout(location=0) in vec3 a_p; layout(location=1) in vec4 a_near;
    uniform mat4 u_vp; uniform sampler2D u_spikes; uniform float u_size, u_sharp, u_pulse; uniform vec3 u_rx, u_ry, u_rz;
    out vec3 v_p, v_n; out float v_h, v_t;
    vec4 S[4];
    vec2 bump(vec3 p) { // how far out, and how near a tip
      float sw = 0.0, sh = 0.0, m = 0.0;
      for (int i = 0; i < 4; i++) { float d = length(p - S[i].xyz) / u_size; m += exp(-d * 11.0); float w = exp(-d * d * 4.5); sw += w; sh += w * S[i].w; }
      m = max(-log(m) / 11.0, 0.0); // the nearest tip, with the valleys a little rounded
      float t = exp(-pow(m, 1.75) * 2.4 * u_sharp);
      return vec2(sh / sw * (t - 0.12), t);
    }
    void main() {
      for (int i = 0; i < 4; i++) S[i] = texelFetch(u_spikes, ivec2(int(a_near[i]), 0), 0);
      vec3 a = normalize(cross(a_p, abs(a_p.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))), b = cross(a_p, a);
      const float E = 0.012;
      vec2 h = bump(a_p);
      vec3 pa = normalize(a_p + a * E), pb = normalize(a_p + b * E);
      vec3 q = a_p * (1.0 + h.x), qa = pa * (1.0 + bump(pa).x), qb = pb * (1.0 + bump(pb).x);
      vec3 n = normalize(cross(qa - q, qb - q)); if (dot(n, a_p) < 0.0) n = -n;
      mat3 R = mat3(u_rx, u_ry, u_rz);
      v_p = R * q * u_pulse; v_n = R * n; v_h = h.x; v_t = h.y;
      gl_Position = u_vp * vec4(v_p, 1.0);
    }`, `in vec3 v_p, v_n; in float v_h, v_t; out vec4 o;
    uniform vec3 u_eye, u_c1, u_c2, u_c3, u_bg; uniform float u_shine, u_beat, u_level, u_time; ${K.NOISE}
    float soft(vec3 R, vec3 d, float a, float b) { return smoothstep(a, b, dot(R, normalize(d))); }
    vec3 around(vec3 R) { // the lamps the metal reflects
      float w = noise(R.xy * 3.0 + u_time * 0.15) * 0.25;
      vec3 c = u_bg * (0.25 + 0.4 * max(R.y, 0.0));
      c += u_c1 * soft(R, vec3(-0.9, 0.55, 0.35), 0.72, 0.93 + w * 0.12) * 2.0;
      c += u_c2 * soft(R, vec3(0.85, 0.35, 0.45), 0.66, 0.97) * 2.2;
      c += u_c3 * soft(R, vec3(0.7, -0.65, 0.35), 0.8, 0.97) * 1.9;
      c += u_c1 * soft(R, vec3(0.1, 1.0, 0.25), 0.82, 0.95) * 1.5;
      c += mix(u_c1, u_c3, 0.5) * exp(-pow((R.y + R.x * 0.35 - 0.12 + w) * 9.0, 2.0)) * 0.8 * smoothstep(-0.3, 0.6, R.z);
      c += vec3(1.0) * soft(R, vec3(-0.35, 0.75, 0.6), 0.955, 0.985) * 3.4;
      c += vec3(1.0) * soft(R, vec3(0.6, 0.2, 0.8), 0.975, 0.992) * 2.2;
      return c;
    }
    void main() {
      vec3 N = normalize(v_n), V = normalize(u_eye - v_p), R = reflect(-V, N);
      float nv = max(dot(N, V), 0.0), f = pow(1.0 - nv, 3.0);
      // a thin film: the hue turns with the angle and the height
      vec3 film = 0.5 + 0.5 * cos(6.2832 * (nv * 1.15 + v_t * 0.35 + vec3(0.0, 0.33, 0.67)) + 2.6);
      vec3 tint = mix(vec3(0.85), film, 0.5);
      vec3 e = around(R);
      vec3 c = e * tint * u_shine * (0.16 + 0.95 * smoothstep(0.02, 0.62, v_t)) * (0.7 + 0.35 * u_level + 0.2 * u_beat);
      c += mix(u_c1, u_c3, 0.5 + 0.5 * R.x) * f * 0.4 * (0.6 + u_level) * smoothstep(0.05, 0.5, v_t);
      c += mix(u_c2, u_c3, 0.5 + 0.5 * N.y) * pow(1.0 - v_t, 7.0) * (0.05 + 0.75 * u_beat); // the beat glows in the valleys
      c += mix(u_c1, vec3(1.0), 0.4) * pow(v_t, 9.0) * smoothstep(0.2, 0.5, v_h) * 1.0;
      o = vec4(c, 1.0);
    }`);

    const rnd = K.random(31);
    const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 0.9;
    const grains = new Float32Array(DUST * 6);
    for (let i = 0; i < DUST; i++) grains.set([rnd() * K.TAU, i % 4, Math.floor(rnd() * 5), gauss() * (rnd() < 0.3 ? 2 : 0.25), gauss() * (rnd() < 0.3 ? 2 : 0.25), rnd()], i * 6);
    const dust = K.mesh(gl, [{ data: grains, sizes: [3, 3] }]);
    // where a thread of ring r is at the angle a (the same for the grains and the threads)
    const pDust = K.program(gl, `layout(location=0) in vec3 a_a; layout(location=1) in vec3 a_b;
    uniform mat4 u_vp; uniform float u_time, u_turn, u_scale, u_nr, u_beat; uniform vec4 u_radius; uniform vec3 u_c1, u_c2, u_c3; out vec4 v_c; ${K.HIST}
    void main() {
      v_c = vec4(0.0); gl_PointSize = 1.0; gl_Position = vec4(2.0);
      if (a_a.y >= u_nr) return;
      int ri = int(a_a.y); float r0 = u_radius[ri];
      float a = a_a.x + u_turn * (1.7 / r0) * (0.85 + 0.3 * a_b.z), k = a_a.z;
      vec4 h = hist(abs(fract(a / 6.2831853 + 0.25) * 2.0 - 1.0) * 0.9, float(ri) * 0.09);
      float str = (k - 2.0) * 0.055;
      float r = r0 + str * (1.0 + sin(a * 2.0 + k + u_time * 0.4)) + a_b.x * (0.045 + 0.06 * h.x) + 0.10 * sin(a * 3.0 + u_time * 0.3 + k * 1.3) * (0.3 + h.x) + 0.13 * h.x * h.x + 0.08 * h.y;
      float y = 0.07 * sin(a * 2.0 - u_time * 0.5 + k * 1.1) + a_b.y * (0.03 + 0.07 * h.x) + 0.2 * h.x * h.x * sin(a * 9.0 + k * 1.7 + float(ri));
      vec3 p = vec3(cos(a) * r, y, sin(a) * r);
      gl_Position = u_vp * vec4(p, 1.0);
      float tw = 0.5 + 0.5 * sin(u_time * (2.0 + 5.0 * a_b.z) + a_b.z * 90.0);
      float s = (0.0035 + 0.0065 * pow(a_b.z, 6.0)) * (1.0 + 0.7 * h.x + 0.4 * h.y) * u_scale / gl_Position.w;
      vec3 c = mix(u_c1, u_c3, 0.5 + 0.5 * sin(a * 1.0 + k * 1.4 + 1.0));
      c = mix(c, vec3(1.0), 0.25 * a_b.z);
      float dense = smoothstep(-0.7, 0.9, sin(a + float(ri) * 1.9 + u_time * 0.1));
      v_c = vec4(c, (0.3 + 1.6 * h.x + 0.5 * h.y) * (0.45 + 0.8 * tw) * (0.25 + 0.75 * dense) * min(1.0, s * s * 0.5));
      gl_PointSize = clamp(s * 2.0, 1.5, 24.0);
    }`, `in vec4 v_c; out vec4 o;
    void main() { float d = length(gl_PointCoord - 0.5) * 2.0; o = vec4(v_c.rgb * v_c.a * exp(-d * d * 3.0) * smoothstep(1.05, 0.6, d) * 1.6, 0.0); }`);

    const pSpace = K.program(gl, null, `in vec2 v_uv; out vec4 o; uniform vec3 u_bg, u_c1, u_c2, u_c3; uniform float u_aspect, u_time, u_beat, u_level, u_rays, u_neb, u_roll, u_ball; ${K.NOISE} ${K.HIST}
    void main() {
      vec2 p = (v_uv * 2.0 - 1.0) * vec2(u_aspect, 1.0);
      float r = length(p), a = atan(p.y, p.x);
      vec2 q = p * 0.8 + vec2(u_time * 0.008, 0.0);
      float n = fbm(q * 1.3 + 3.0), n2 = fbm(q * 2.4 + n * 2.2 + 11.0);
      float cloud = smoothstep(0.42, 0.95, n * 0.55 + n2 * 0.6);
      vec3 c = u_bg * (0.12 + 0.25 * n);
      c += mix(u_c2, u_c3, smoothstep(0.3, 0.8, n2)) * cloud * 0.13 * u_neb * (0.6 + 1.1 * u_level);
      c += u_c1 * smoothstep(0.5, 1.0, fbm(q * 1.8 + 30.0)) * 0.10 * u_neb;
      // rays that leave the ball with each sound and fly outwards
      float out_ = max(r - u_ball, 0.0);
      float ray = 0.0; vec2 dir = p / max(r, 1e-3);
      float fine = noise(dir * 9.0 + u_time * 0.12) * noise(dir * 23.0 - u_time * 0.2);
      vec4 h = hist(abs(a) / 3.14159 * 0.9, out_ * 0.35);
      ray = smoothstep(0.12, 0.6, fine) * (0.12 + 1.1 * h.x * h.x + 0.9 * h.y) * exp(-out_ * 2.1);
      c += mix(u_c1, u_c2, 0.5 + 0.5 * sin(a * 2.0 + 0.5)) * ray * u_rays * 0.6;
      c += mix(u_c2, u_c1, 0.4) * exp(-out_ * 4.5) * (0.05 + 0.35 * u_beat) * u_rays;
      for (int i = 0; i < 3; i++) { // stars
        float s = 26.0 + 30.0 * float(i); vec2 g = p * s + float(i) * 17.0, id = floor(g), f = fract(g) - 0.5;
        float hh = hash(id); if (hh < 0.96) continue;
        vec2 off = (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.6;
        float b = (hh - 0.96) / 0.04;
        c += mix(vec3(0.7, 0.85, 1.0), u_c3, hash(id + 1.0) * 0.6) * exp(-dot(f - off, f - off) * 90.0) * b * b * (0.6 + 0.5 * sin(u_time * (1.0 + 3.0 * b) + hh * 99.0)) * 1.3;
      }
      o = vec4(c, 1.0);
    }`);
    const pen = K.lines(gl, 4000);
    let ax = 0, ay = 0, turn = 0, kick = 0, pulse = 0, vp = 0, wave = 9, seen = 0, axis = [0, 1, 0];

    return ({ S, pal, dt, time, w, h, aspect, beat, hist }) => {
      if (count !== S.spikes) place(Math.min(MAXS, S.spikes));
      if (music.beats !== seen) { seen = music.beats; wave = 0; const a = seen * 2.4; axis = K.unit([Math.cos(a), Math.sin(seen * 1.3) * 0.7, Math.sin(a) + 0.8]); }
      wave += dt;
      kick += (beat - kick) * (1 - Math.exp(-dt * 40));
      vp += ((kick * 0.07 + music.bass * 0.05 - pulse) * 420 - vp * 17) * Math.min(dt, 0.03);
      pulse += vp * Math.min(dt, 0.03);
      ay += dt * S.spin * (0.12 + 0.35 * music.level + 0.7 * kick);
      ax += dt * S.spin * 0.05;
      turn += dt * (0.16 + 0.7 * music.level + 1.6 * kick);
      // each spike is a spring pulled by its band; a beat runs over the ball as a wave
      const m = Math.min(dt, 0.03);
      spikes.forEach((s, i) => {
        const d = Math.acos(K.clamp(K.dot(s.dir, axis), -1, 1));
        const run = Math.exp(-Math.pow((d - wave * 7) * 1.6, 2)) * Math.exp(-wave * 1.6) * S.punch;
        const v = music.get(s.band);
        const want = (0.17 + 0.36 * Math.pow(v, 1.6) + 0.15 * run + 0.02 * kick) * S.length * s.len;
        s.v += ((want - s.h) * 900 - s.v * 36) * m;
        s.h = Math.max(0.02, s.h + s.v * m);
        spikeData[i * 4 + 3] = s.h * Math.min(1, Math.sqrt(220 / count) * 1.05);
      });
      gl.bindTexture(gl.TEXTURE_2D, spikeTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAXS, 1, gl.RGBA, gl.FLOAT, spikeData);

      const e = 0.27 + Math.sin(time * 0.13) * 0.05, dist = 6.6 * S.distance * (1 - 0.03 * kick);
      const cam = K.camera({ eye: [0, Math.sin(e) * dist, Math.cos(e) * dist], target: [0, 0, 0], fov: 35, roll: (-S.tilt * Math.PI) / 180, aspect, wide: 0.85 });
      const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
      const col = { u_bg: pal.bg, u_c1: pal.c1, u_c2: pal.c2, u_c3: pal.c3 };
      post.begin();
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      pSpace.use({ ...col, ...hist, u_aspect: aspect, u_time: time, u_beat: kick, u_level: music.level, u_rays: S.rays, u_neb: S.nebula, u_ball: 0.95 / (dist * cam.tan) });
      post.quad();
      gl.enable(gl.DEPTH_TEST);
      pSkin.use({
        ...col, u_vp: cam.vp, u_eye: cam.eye, u_spikes: [2, spikeTex], u_size: 0.52 * Math.sqrt((4 * Math.PI) / count) * 1.12, u_sharp: S.sharp,
        u_pulse: 1.0 + pulse, u_rx: [cy, sx * sy, -cx * sy], u_ry: [0, cx, sx], u_rz: [sy, -sx * cy, cx * cy],
        u_shine: S.shine, u_beat: kick, u_level: music.level, u_time: time
      });
      gl.bindVertexArray(skin.vao);
      gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      if (S.rings > 0) {
        pDust.use({ ...col, ...hist, u_vp: cam.vp, u_time: time, u_turn: turn, u_scale: h / 2 / cam.tan, u_nr: S.rings, u_beat: kick, u_radius: RINGS });
        dust.draw(gl.POINTS, Math.min(DUST, Math.round(S.dust)));
      }
      pen.clear();
      if (S.ribbons) for (let r = 0; r < S.rings; r++) for (let k = 0; k < 3; k++) {
        const N = 220, off = turn * 0.5 + k * 2.1 + r, span = K.TAU * (0.5 + 0.18 * k);
        for (let i = 0; i <= N; i++) {
          const f = i / N, a = off + f * span;
          const x = Math.abs(((a / K.TAU + 0.25) % 1) * 2 - 1) * 0.9;
          let v = 0;
          for (let j = -4; j <= 4; j++) v += music.get(x + j * 0.022) / 9;
          const R = RINGS[r] + 0.13 * Math.sin(a * 2 + k * 2 + time * 0.35) + 0.2 * v * v;
          const y = (0.10 + 0.34 * v) * Math.sin(a * (3 + k) - time * (0.8 + 0.3 * k) + r) + 0.05 * kick * Math.sin(a * 6);
          const al = Math.pow(Math.sin(f * Math.PI), 1.5) * (0.07 + 0.55 * v + 0.3 * kick);
          pen.add(Math.cos(a) * R, y, Math.sin(a) * R, 0.004 + 0.009 * v, k === 1 ? pal.c3 : k ? pal.c2 : pal.c1, al);
        }
        pen.cut();
      }
      pen.draw(cam, w, h);
      post.end({ bloom: S.bloom * (0.9 + 0.5 * kick), fringe: 0.12, vignette: 0.6, time });
    };
  });
})();
