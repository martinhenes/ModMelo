/* ==========================================================================
   ModMelo: what the plugins Orbit EQ, Neon Tunnel, Ferro Sphere and Crystal
   Ridge share ("vendor" in their plugin.json): listening to the music, an HDR
   picture with bloom, glowing lines and points, the camera, the settings.
   A change here is a new version of all four.
   Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
const VizKit = (function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------------ settings
  const own = () => ({ variant: 'custom' });
  const pct = (v) => `${Math.round(v * 100)} %`;
  const num = (v) => `${Math.round(v)}`;
  const range = (key, en, cs, min, max, step, format, extra) =>
    Object.assign({ key, type: 'range', label: L(en, cs), min, max, step, format: format || pct, apply: own }, extra || {});
  const toggle = (key, en, cs) => ({ key, type: 'toggle', label: L(en, cs), apply: own });
  const heading = (en, cs) => ({ type: 'heading', label: L(en, cs) });

  // def: { DEFAULTS, VARIANTS, PALETTES, variantNames, paletteNames: { id: [en, cs] },
  // colours: { key of the palette: [en, cs] }, fields }
  function fields(def) {
    const options = (names, en, cs) => [
      ...Object.entries(names).map(([value, n], i) => ({ value, label: names === def.variantNames ? L(`${i + 1} · ${n[0]}`, `${i + 1} · ${n[1]}`) : L(n[0], n[1]) })),
      { value: 'custom', label: L(en, cs) }
    ];
    return [
      {
        key: 'variant', type: 'select', label: L('Variant', 'Varianta'),
        options: options(def.variantNames, 'Own settings', 'Vlastní nastavení'),
        apply: (v) => (def.VARIANTS[v] ? Object.assign({}, def.DEFAULTS, def.VARIANTS[v], { variant: v }) : { variant: v })
      },
      heading('Music', 'Hudba'),
      range('reactivity', 'Reaction to the music', 'Reakce na hudbu', 0.2, 2, 0.05),
      range('punch', 'Beats', 'Údery', 0, 2, 0.05),
      heading('Colour', 'Barva'),
      { key: 'palette', type: 'select', label: L('Palette', 'Paleta'), options: options(def.paletteNames, 'Own colours', 'Vlastní barvy'), apply: own },
      ...Object.entries(def.colours).map(([k, n]) => ({ key: `c_${k}`, type: 'color', label: L(n[0], n[1]), show: (s) => s.palette === 'custom', apply: own })),
      range('bloom', 'Glow', 'Záře', 0, 2, 0.05),
      ...def.fields,
      heading('Other', 'Ostatní'),
      { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
    ];
  }

  // a colour as light (linear), which the shaders count in
  function rgb(hex) {
    const n = parseInt(String(hex || '#000000').slice(1), 16) || 0;
    return [16, 8, 0].map((s) => Math.pow(((n >> s) & 255) / 255, 2.2));
  }

  // ------------------------------------------------------------------ the music
  // Bands from 45 Hz to 13 kHz, each 0..1 against what the song itself does: how loud it is next
  // to the loudest of the last seconds, and above all how far it is over its own average. So a
  // dense module moves as much as a sparse one. beat (the low end) and snap (the high end) jump
  // to 1 at a hit and fade. All times are in seconds, so 30 and 60 frames a second look alike.
  const ROWS = 128;
  function listen(host, gl, N) {
    const { context, source } = host.audio;
    const an = context.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0;
    source.connect(an);
    const F = new Float32Array(an.frequencyBinCount);
    const wave = new Float32Array(an.fftSize);
    const hz = context.sampleRate / an.fftSize;
    const at = (i) => (45 * Math.pow(13000 / 45, i / N)) / hz;
    const db = new Float32Array(N), prev = new Float32Array(N), avg = new Float32Array(N);
    const band = new Float32Array(N), hit = new Float32Array(N);
    const row = new Uint8Array(N * 4);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    let top = -60, owed = 0, meanLow = 0.02, meanHigh = 0.02, sinceBeat = 9, sinceSnap = 9;
    const low = Math.round(N * 0.24), high = Math.round(N * 0.62);
    const me = {
      N, band, hit, wave, tex, head: 0, bass: 0, mid: 0, high: 0, level: 0, beat: 0, snap: 0, beats: 0,
      // a band at x (0..1), between two bands
      get(x) {
        const f = clamp(x, 0, 1) * (N - 1), i = Math.floor(f), k = f - i;
        return band[i] * (1 - k) + band[Math.min(N - 1, i + 1)] * k;
      },
      step(dt, gain) {
        an.getFloatFrequencyData(F);
        an.getFloatTimeDomainData(wave);
        let max = -200;
        for (let i = 0; i < N; i++) {
          const a = at(i), b = at(i + 1);
          let v = -200;
          if (b - a < 1.5) { // narrower than a bin: between two
            const k = Math.floor(a);
            v = F[k] + (F[k + 1] - F[k]) * (a - k);
          } else for (let k = Math.floor(a); k <= b; k++) if (F[k] > v) v = F[k];
          if (!Number.isFinite(v)) v = -200;
          v += (i / N) * 20; // music falls towards the highs
          db[i] = v;
          if (v > max) max = v;
        }
        top = Math.max(top - dt * 3, max, -72);
        let fLow = 0, fHigh = 0;
        const slow = 1 - Math.exp(-dt * 1.6), up = 1 - Math.exp(-dt * 55), down = 1 - Math.exp(-dt * 8.5);
        const fade = Math.exp(-dt * 7);
        for (let i = 0; i < N; i++) {
          const l = clamp((db[i] - top + 40) / 40, 0, 1);
          const rise = Math.max(0, l - prev[i]);
          prev[i] = l;
          if (i < low) fLow += rise / low;
          else if (i >= high) fHigh += rise / (N - high);
          const over = clamp((l - avg[i]) * 3.4, 0, 1);
          avg[i] += (l - avg[i]) * slow;
          const want = clamp((l * l * 0.42 + over * 0.8) * gain, 0, 1.25);
          band[i] += (want - band[i]) * (want > band[i] ? up : down);
          hit[i] = Math.max(hit[i] * fade, clamp(rise * 4 * gain, 0, 1));
        }
        sinceBeat += dt;
        sinceSnap += dt;
        me.beat *= Math.exp(-dt * 5.5);
        me.snap *= Math.exp(-dt * 9);
        if (fLow > meanLow * 1.7 + 0.025 && sinceBeat > 0.17) { me.beat = 1; me.beats++; sinceBeat = 0; }
        if (fHigh > meanHigh * 1.7 + 0.025 && sinceSnap > 0.1) { me.snap = 1; sinceSnap = 0; }
        meanLow += (fLow - meanLow) * slow;
        meanHigh += (fHigh - meanHigh) * slow;
        const mean = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += band[i]; return s / (b - a); };
        me.bass = mean(0, low);
        me.mid = mean(low, high);
        me.high = mean(high, N);
        me.level = mean(0, N);
        for (let i = 0; i < N; i++) {
          row[i * 4] = clamp(band[i], 0, 1) * 255;
          row[i * 4 + 1] = me.beat * 255;
          row[i * 4 + 2] = clamp(me.bass, 0, 1) * 255;
          row[i * 4 + 3] = clamp(me.high, 0, 1) * 255;
        }
        // the last two seconds, 60 rows a second, for what runs through the picture
        owed = Math.min(owed + dt * 60, 8);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        while (owed >= 1) {
          owed--;
          me.head = (me.head + 1) % ROWS;
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, me.head, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        }
      }
    };
    return me;
  }
  // the same in a shader: hist(band 0..1, seconds ago) = band, beat, bass, high
  const HIST = `
  uniform sampler2D u_hist;
  uniform float u_head;
  vec4 hist(float x, float age) {
    return textureLod(u_hist, vec2(x, (u_head + 0.5 - min(age, 2.0) * 60.0) / ${ROWS}.0), 0.0);
  }`;

  // ------------------------------------------------------------------ WebGL
  const HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\n';
  const FULL = `out vec2 v_uv;
  void main() {
    v_uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(v_uv * 2.0 - 1.0, 0.0, 1.0);
  }`;

  function program(gl, vs, fs) {
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs || FULL], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, HEAD + src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader error');
      gl.attachShader(id, sh);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id) || 'link error');
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(id, i);
      at[u.name.replace('[0]', '')] = { loc: gl.getUniformLocation(id, u.name), type: u.type, many: u.size > 1 };
    }
    return {
      // uniforms by name; a texture is [unit, texture]; names the shader does not use are skipped
      use(values) {
        gl.useProgram(id);
        for (const k in values) {
          const u = at[k];
          if (!u) continue;
          const v = values[k];
          if (u.type === gl.SAMPLER_2D) {
            gl.activeTexture(gl.TEXTURE0 + v[0]);
            gl.bindTexture(gl.TEXTURE_2D, v[1]);
            gl.uniform1i(u.loc, v[0]);
            gl.activeTexture(gl.TEXTURE0);
          } else if (u.type === gl.FLOAT) { if (u.many) gl.uniform1fv(u.loc, v); else gl.uniform1f(u.loc, v); }
          else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v);
          else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.loc, v);
          else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, v);
          else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.loc, false, v);
        }
        return this;
      }
    };
  }

  // a vertex array: parts = [{ data, sizes: [3, 3], each (1 = per instance), usage }]; the
  // attributes are numbered in order
  function mesh(gl, parts) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    let n = 0;
    const bufs = parts.map((p) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, p.data, p.usage || gl.STATIC_DRAW);
      const stride = p.sizes.reduce((a, b) => a + b, 0) * 4;
      let off = 0;
      for (const s of p.sizes) {
        gl.enableVertexAttribArray(n);
        gl.vertexAttribPointer(n, s, gl.FLOAT, false, stride, off);
        if (p.each) gl.vertexAttribDivisor(n, 1);
        off += s * 4;
        n++;
      }
      return buf;
    });
    gl.bindVertexArray(null);
    return {
      vao,
      put(i, data, len) {
        gl.bindBuffer(gl.ARRAY_BUFFER, bufs[i]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, len || data.length);
      },
      draw(mode, count, instances) {
        gl.bindVertexArray(vao);
        if (instances === undefined) gl.drawArrays(mode, 0, count);
        else gl.drawArraysInstanced(mode, 0, count, instances);
      }
    };
  }

  const smoothTex = (gl, min) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  // a picture to draw into (HDR where it can be), with a depth buffer and mipmaps if asked
  function target(gl, w, h, o = {}) {
    const hdr = gl.vizHdr;
    const levels = o.mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, hdr ? gl.RGBA16F : gl.RGBA8, w, h);
    smoothTex(gl, o.mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let rb = null;
    if (o.depth) {
      rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    return {
      w, h, tex, fb,
      bind() { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, w, h); },
      mip() { gl.bindTexture(gl.TEXTURE_2D, tex); gl.generateMipmap(gl.TEXTURE_2D); },
      free() { gl.deleteTexture(tex); gl.deleteFramebuffer(fb); if (rb) gl.deleteRenderbuffer(rb); }
    };
  }

  // The picture in light (HDR, edges smoothed by multisampling), then bloom from a chain of
  // smaller and smaller copies, a film curve, colour fringes, vignette and grain
  function post(gl) {
    const empty = gl.createVertexArray();
    const down = program(gl, null, `in vec2 v_uv; out vec4 o; uniform sampler2D u_t; uniform vec2 u_px; uniform float u_first;
    vec3 s(float x, float y) { vec3 c = min(textureLod(u_t, v_uv + vec2(x, y) * u_px, 0.0).rgb, 40.0); return u_first > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25) : c; }
    void main() {
      vec3 c = s(0., 0.) * 0.125 + (s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.)) * 0.125
        + (s(-2., 0.) + s(2., 0.) + s(0., -2.) + s(0., 2.)) * 0.0625 + (s(-2., -2.) + s(2., -2.) + s(-2., 2.) + s(2., 2.)) * 0.03125;
      o = vec4(max(c, 0.0), 1.0);
    }`);
    const up = program(gl, null, `in vec2 v_uv; out vec4 o; uniform sampler2D u_t; uniform vec2 u_px; uniform float u_k;
    vec3 s(float x, float y) { return textureLod(u_t, v_uv + vec2(x, y) * u_px, 0.0).rgb; }
    void main() {
      vec3 c = s(0., 0.) * 4. + (s(-1., 0.) + s(1., 0.) + s(0., -1.) + s(0., 1.)) * 2. + s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.);
      o = vec4(c / 16.0 * u_k, 1.0);
    }`);
    const last = program(gl, null, `in vec2 v_uv; out vec4 o; uniform sampler2D u_t, u_b; uniform float u_bloom, u_fringe, u_vign, u_expo, u_time;
    vec3 film(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
    void main() {
      vec2 c = v_uv - 0.5;
      vec2 d = c * dot(c, c) * 0.03 * u_fringe;
      vec3 a = vec3(texture(u_t, v_uv + d).r, texture(u_t, v_uv).g, texture(u_t, v_uv - d).b);
      a += texture(u_b, v_uv).rgb * u_bloom;
      a = film(a * u_expo * (1.0 - u_vign * smoothstep(0.1, 0.75, dot(c, c) * 1.6)));
      a = pow(a, vec3(1.0 / 2.2));
      a += (fract(sin(dot(gl_FragCoord.xy + fract(u_time) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
      o = vec4(a, 1.0);
    }`);
    let W = 0, H = 0, scene = null, chain = [], ms = null, rbs = [];
    const quad = () => { gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    const me = {
      quad,
      get scene() { return scene.tex; },
      size(w, h) {
        if (w === W && h === H) return false;
        W = w; H = h;
        if (scene) { scene.free(); chain.forEach((c) => c.free()); gl.deleteFramebuffer(ms); rbs.forEach((r) => gl.deleteRenderbuffer(r)); }
        scene = target(gl, w, h, { mips: true });
        chain = [];
        for (let i = 0, a = w, b = h; i < 7 && Math.min(a, b) > 6; i++) { a = Math.max(1, a >> 1); b = Math.max(1, b >> 1); chain.push(target(gl, a, b)); }
        const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
        ms = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
        rbs = [[gl.vizHdr ? gl.RGBA16F : gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([f, a]) => {
          const rb = gl.createRenderbuffer();
          gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, f, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, rb);
          return rb;
        });
        return true;
      },
      begin() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
        gl.viewport(0, 0, W, H);
        gl.depthMask(true);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      },
      // what is drawn so far, as the texture `scene` (with mipmaps, for glass to look through)
      grab(mips) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fb);
        gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (mips) scene.mip();
        gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
      },
      end(o) {
        me.grab(false);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        let from = scene;
        chain.forEach((c, i) => { c.bind(); down.use({ u_t: [0, from.tex], u_px: [1 / from.w, 1 / from.h], u_first: i ? 0 : 1 }); quad(); from = c; });
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        for (let i = chain.length - 1; i > 0; i--) {
          chain[i - 1].bind();
          up.use({ u_t: [0, chain[i].tex], u_px: [1 / chain[i].w, 1 / chain[i].h], u_k: 0.82 });
          quad();
        }
        gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        last.use({ u_t: [0, scene.tex], u_b: [1, chain[0].tex], u_bloom: 0.11 * o.bloom, u_fringe: o.fringe || 0, u_vign: o.vignette === undefined ? 0.6 : o.vignette, u_expo: o.exposure || 1, u_time: o.time });
        quad();
      }
    };
    return me;
  }

  // Glowing lines (strips of points; width in the world's units, never under a pixel) and soft
  // points, both given anew each frame and added to the picture
  const STRIDE = 8;
  function glow(gl, max) {
    const data = new Float32Array((max + 1) * STRIDE);
    let n = 0;
    return {
      data,
      get n() { return n; },
      clear() { n = 0; },
      add(x, y, z, w, c, a) {
        if (n >= max) return;
        const i = n++ * STRIDE;
        data[i] = x; data[i + 1] = y; data[i + 2] = z; data[i + 3] = w;
        data[i + 4] = c[0]; data[i + 5] = c[1]; data[i + 6] = c[2]; data[i + 7] = a;
      },
      cut() { this.add(0, 0, 0, 0, [0, 0, 0], -1); } // ends a line
    };
  }
  function lines(gl, max) {
    const g = glow(gl, max);
    const vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, g.data, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, STRIDE * 4, i * 16); // the point and the next one
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    const p = program(gl, `layout(location = 0) in vec4 a_p; layout(location = 1) in vec4 a_c; layout(location = 2) in vec4 a_q; layout(location = 3) in vec4 a_d;
    uniform mat4 u_vp; uniform vec2 u_half; uniform float u_scale; out vec4 v_c; out float v_s;
    void main() {
      float s = (gl_VertexID & 1) == 0 ? -1.0 : 1.0, e = gl_VertexID < 2 ? 0.0 : 1.0;
      vec4 A = u_vp * vec4(a_p.xyz, 1.0), B = u_vp * vec4(a_q.xyz, 1.0);
      v_c = vec4(0.0); v_s = 0.0;
      if (min(A.w, B.w) < 0.05 || a_c.a < 0.0 || a_d.a < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec2 d = (B.xy / B.w - A.xy / A.w) * u_half;
      d = dot(d, d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0);
      vec4 P = e < 0.5 ? A : B;
      float w = (e < 0.5 ? a_p.w : a_q.w) * u_scale / P.w;
      v_c = e < 0.5 ? a_c : a_d;
      v_c.a *= min(1.0, w / 0.9);
      w = max(w, 0.9);
      v_s = s * 3.0;
      P.xy += vec2(-d.y, d.x) * s * 3.0 * w / u_half * P.w;
      gl_Position = P;
    }`, `in vec4 v_c; in float v_s; out vec4 o;
    void main() { o = vec4(v_c.rgb * v_c.a * (exp(-v_s * v_s * 1.8) + 0.05 * exp(-v_s * v_s * 0.45)), 0.0); }`);
    g.draw = (cam, w, h) => {
      if (g.n < 2) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, g.data, 0, g.n * STRIDE);
      p.use({ u_vp: cam.vp, u_half: [w / 2, h / 2], u_scale: (h / 2) / cam.tan });
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.n - 1);
    };
    return g;
  }
  function points(gl, max) {
    const g = glow(gl, max);
    const m = mesh(gl, [{ data: g.data, sizes: [4, 4], usage: gl.DYNAMIC_DRAW }]);
    const p = program(gl, `layout(location = 0) in vec4 a_p; layout(location = 1) in vec4 a_c;
    uniform mat4 u_vp; uniform float u_scale; out vec4 v_c;
    void main() {
      gl_Position = u_vp * vec4(a_p.xyz, 1.0);
      float s = a_p.w * u_scale / max(gl_Position.w, 0.1);
      v_c = a_c; v_c.a *= min(1.0, s * s / 2.0);
      gl_PointSize = clamp(s * 2.0, 2.0, 60.0);
    }`, `in vec4 v_c; out vec4 o;
    void main() { float d = length(gl_PointCoord - 0.5) * 2.0; o = vec4(v_c.rgb * v_c.a * (exp(-d * d * 5.0) * smoothstep(1.0, 0.7, d)), 0.0); }`);
    g.draw = (cam, w, h) => {
      if (!g.n) return;
      m.put(0, g.data, g.n * STRIDE);
      p.use({ u_vp: cam.vp, u_scale: (h / 2) / cam.tan });
      m.draw(gl.POINTS, g.n);
    };
    return g;
  }

  // ------------------------------------------------------------------ camera
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function camera({ eye, target: to, fov, roll = 0, aspect, fit = 1.6, wide = 0.6 }) {
    const f = unit(sub(to, eye));
    let r = unit(cross(f, [0, 1, 0])), u = cross(r, f);
    const c = Math.cos(roll), s = Math.sin(roll);
    [r, u] = [r.map((v, i) => v * c + u[i] * s), u.map((v, i) => v * c - r[i] * s)];
    // a window taller than `fit` sees more above and below instead of cutting the sides off
    // (and a strip, as a panel in the Visualizer, comes closer, down to `wide`)
    const tan = Math.tan((fov * Math.PI) / 360) * Math.max(1, Math.min(3, fit / aspect)) * Math.max(wide, Math.min(1, Math.sqrt(2.6 / aspect)));
    const near = 0.05, far = 80, sx = 1 / (tan * aspect), sy = 1 / tan, a = -(far + near) / (far - near), b = (-2 * far * near) / (far - near);
    const x = -dot(r, eye), y = -dot(u, eye), z = dot(f, eye);
    const vp = new Float32Array(16);
    for (let i = 0; i < 4; i++) {
      const R = i < 3 ? r[i] : x, U = i < 3 ? u[i] : y, B = i < 3 ? -f[i] : z;
      vp[i * 4] = R * sx; vp[i * 4 + 1] = U * sy; vp[i * 4 + 2] = B * a + (i === 3 ? b : 0); vp[i * 4 + 3] = -B;
    }
    return { eye, vp, tan, fwd: f, right: r.map((v) => v * tan * aspect), up: u.map((v) => v * tan) };
  }
  // the ray of a pixel, in a full-screen shader
  const RAY = `
  uniform vec3 u_eye, u_fwd, u_right, u_up;
  vec3 ray(vec2 uv) { vec2 p = uv * 2.0 - 1.0; return normalize(u_fwd + u_right * p.x + u_up * p.y); }`;
  const camUniforms = (c) => ({ u_eye: c.eye, u_fwd: c.fwd, u_right: c.right, u_up: c.up, u_vp: c.vp });

  const NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return v; }`;

  // random numbers that are the same each time
  function random(seed) {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  }

  // ------------------------------------------------------------------ the plugin
  // init(tools) makes the scene and returns draw(frame)
  function register(def, init) {
    ModMelo.register({
      defaults: def.DEFAULTS,
      settings: fields(def),
      view(host) {
        const eff = (s) => (def.VARIANTS[s.variant]
          ? Object.assign({}, def.DEFAULTS, def.VARIANTS[s.variant], { variant: s.variant, loRes: !!s.loRes })
          : Object.assign({}, def.DEFAULTS, s));
        let S = eff(host.settings);
        host.onSettings((s) => { S = eff(s); });
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
        host.root.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
        if (!gl) throw new Error('WebGL 2 is not available here');
        gl.vizHdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
        const music = listen(host, gl, def.bands || 64);
        const picture = post(gl);
        const draw = init({ gl, music, post: picture });
        const first = Object.values(def.PALETTES)[0];
        let last = performance.now(), time = 0;
        function frame(now) {
          requestAnimationFrame(frame);
          const dt = clamp((now - last) / 1000, 0.001, 0.1);
          last = now;
          time += dt;
          // no more than 2.6 million pixels, however big the screen: the rest is not seen
          let k = Math.min(2, window.devicePixelRatio || 1) * (S.loRes ? 0.5 : 1);
          const cw = Math.max(16, canvas.clientWidth), ch = Math.max(16, canvas.clientHeight);
          k = Math.min(k, Math.sqrt(2.6e6 / (cw * ch)));
          const w = Math.round(cw * k), h = Math.round(ch * k);
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
          picture.size(w, h);
          music.step(dt, S.reactivity);
          const from = def.PALETTES[S.palette];
          const pal = {};
          for (const c in first) pal[c] = rgb(from ? from[c] : S[`c_${c}`] || first[c]);
          draw({ S, pal, dt, time, w, h, aspect: w / h, beat: music.beat * S.punch, snap: music.snap * S.punch, hist: { u_hist: [7, music.tex], u_head: music.head } });
        }
        requestAnimationFrame(frame);
        host.root.addEventListener('dblclick', () => {
          if (document.fullscreenElement) document.exitFullscreen();
          else if (host.root.requestFullscreen) host.root.requestFullscreen().catch(() => {});
        });
      }
    });
  }

  return { register, range, toggle, heading, num, pct, clamp, TAU, HIST, RAY, NOISE, program, mesh, target, lines, points, camera, camUniforms, random, unit, dot, cross };
})();
