/* ==========================================================================
   ModMelo plugin: Bounce
   White balls of many sizes jumping to the music on a floor of the same colour, lit as in a
   photo studio (WebGL 2): a soft key light and the light of the sky, soft shadows, the shade
   where a ball meets the floor or another ball, the floor's light on the balls' undersides, a
   gloss with reflections, a floor that goes on into the background, and a lens's depth of field.
   Each ball listens to a band of the sound (the big ones to the bass, the small ones to the
   highs) and jumps when a note starts there; it lands, is squashed, and bounces.
   Its own code, no libraries.
   Licence: GPL-2.0-or-later (as ModMelo).

   Each frame: the balls are moved here (their jumps, bounces and knocks against each other),
   then the scene is traced in one pass, ball by ball, exactly (no steps along the ray), into a
   texture with mipmaps; then the picture: its blur by the distance from the focus, the vignette
   and the grain.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // ------------------------------------------------------------------ settings
  // the colour of the balls and of the floor
  const COLOURS = {
    white: '#f2f2ef',
    cream: '#f1e7d6',
    grey: '#c4c6ca',
    sand: '#dcc7a6',
    pink: '#f1c4ce',
    mint: '#c3e6d4',
    sky: '#c4d8ef',
    graphite: '#2b2d31'
  };

  const DEFAULTS = {
    variant: 'studio',
    // balls
    count: 16,
    size: 1,
    smallest: 0.3,
    layout: 'scatter',
    spacing: 1.2,
    // motion
    jump: 1,
    sensitivity: 1,
    gravity: 1,
    bounciness: 0.3,
    squash: 0.6,
    together: 0.5,
    wander: 0.15,
    idle: 0.25,
    // camera
    height: 28,
    turn: 20,
    zoom: 1,
    fov: 35,
    orbit: 0.04,
    sway: 0.25,
    // light and surface
    colour: 'white',
    customBall: '#f2f2ef',
    customFloor: '#f2f2ef',
    lightTurn: -40,
    lightHeight: 52,
    softness: 0.5,
    light: 1,
    sky: 1,
    warmth: 0.2,
    gloss: 0.35,
    roughness: 0.3,
    floorGloss: 0,
    exposure: 1,
    // effects
    dof: 0.35,
    focus: 0,
    vignette: 0.25,
    grain: 0.015,
    smooth: true,
    loRes: false
  };

  const VARIANTS = {
    studio: {},
    porcelain: { gloss: 0.85, roughness: 0.1, floorGloss: 0.25, count: 12, lightHeight: 60 },
    chalk: { gloss: 0, softness: 1, light: 0.55, sky: 1.5, warmth: 0, dof: 0.2 },
    row: { layout: 'row', count: 12, height: 14, turn: 0, orbit: 0, sway: 0.15, spacing: 1.1, smallest: 0.22, lightTurn: -55, dof: 0.45 },
    above: { height: 82, turn: 0, orbit: 0.02, lightHeight: 30, softness: 0.35, count: 22, dof: 0, zoom: 0.95 },
    macro: { zoom: 0.5, fov: 24, height: 9, dof: 1, focus: 0, count: 18, turn: 35, orbit: 0.02 },
    pearls: { count: 40, size: 0.6, smallest: 0.45, gloss: 0.75, roughness: 0.12, colour: 'cream', spacing: 1.1, height: 34 },
    giants: { count: 5, size: 1.8, smallest: 0.45, spacing: 1.3, jump: 0.8, squash: 0.8, height: 20 },
    afternoon: { colour: 'cream', warmth: 1, lightHeight: 14, lightTurn: -70, softness: 0.3, sky: 0.7, height: 24 },
    graphite: { colour: 'graphite', gloss: 0.9, roughness: 0.18, floorGloss: 0.35, warmth: -0.2, lightHeight: 45, count: 14 },
    carousel: { layout: 'ring', count: 18, orbit: 0.18, height: 32, spacing: 1.15, smallest: 0.4 },
    clay: { colour: 'sand', gloss: 0.05, roughness: 0.8, softness: 0.75, warmth: 0.5, squash: 1, bounciness: 0.15 }
  };

  const VARIANT_NAMES = {
    studio: ['White studio', 'Bílé studio'],
    porcelain: ['Porcelain', 'Porcelán'],
    chalk: ['Chalk', 'Křída'],
    row: ['A row like a spectrum', 'Řada jako spektrum'],
    above: ['From above', 'Shora'],
    macro: ['Macro', 'Makro'],
    pearls: ['Pearls', 'Perly'],
    giants: ['Giants', 'Obři'],
    afternoon: ['Late afternoon', 'Pozdní odpoledne'],
    graphite: ['Graphite', 'Grafit'],
    carousel: ['Carousel', 'Kolotoč'],
    clay: ['Clay', 'Hlína']
  };

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const own = () => ({ variant: 'custom' });
  const pct = (v) => `${Math.round(v * 100)} %`;
  const x2 = (v) => Number(v).toFixed(2);
  const deg = (v) => `${Math.round(v)}°`;
  const R = (key, en, cs, min, max, step, format, extra) => Object.assign({ key, type: 'range', label: L(en, cs), min, max, step, format, apply: own }, extra || {});
  const H = (en, cs) => ({ type: 'heading', label: L(en, cs) });
  const isCustom = (s) => s.colour === 'custom';

  const FIELDS = [
    {
      key: 'variant', type: 'select', label: L('Variant', 'Varianta'),
      options: Object.keys(VARIANTS).map((k, i) => opt(k, `${i + 1} · ${VARIANT_NAMES[k][0]}`, `${i + 1} · ${VARIANT_NAMES[k][1]}`)).concat(opt('custom', 'Own settings', 'Vlastní nastavení')),
      apply: (v) => (VARIANTS[v] ? Object.assign({}, DEFAULTS, VARIANTS[v], { variant: v }) : { variant: v })
    },

    H('Balls', 'Kuličky'),
    R('count', 'Number of balls', 'Počet kuliček', 1, 40, 1, (v) => `${v}`),
    R('size', 'Size of the biggest', 'Velikost největší', 0.3, 2.5, 0.01, x2),
    R('smallest', 'The smallest against the biggest', 'Nejmenší proti největší', 0.1, 1, 0.01, pct),
    {
      key: 'layout', type: 'select', label: L('Placed', 'Rozmístění'), apply: own,
      options: [opt('scatter', 'Scattered', 'Rozházené'), opt('row', 'In a row, big to small', 'V řadě od velké po malou'), opt('ring', 'In a ring', 'Do kruhu')]
    },
    R('spacing', 'Space between them', 'Rozestupy', 1, 3, 0.01, x2),

    H('Motion', 'Pohyb'),
    R('jump', 'Height of the jumps', 'Výška skoků', 0, 3, 0.01, x2),
    R('sensitivity', 'Sensitivity to the music', 'Citlivost na hudbu', 0, 2, 0.01, pct, { hint: L('The big balls jump to the bass, the small ones to the highs', 'Velké kuličky skáčou na basy, malé na výšky') }),
    R('together', 'Jumping together', 'Skáčou spolu', 0, 1, 0.01, pct, { hint: L('How many of the balls listening to one sound jump at once', 'Kolik z kuliček, které poslouchají jeden zvuk, skočí naráz') }),
    R('gravity', 'Gravity', 'Gravitace', 0.3, 2.5, 0.01, x2, { hint: L('More: quicker and lower jumps', 'Víc: rychlejší a nižší skoky') }),
    R('bounciness', 'Bouncing after landing', 'Odskakování po dopadu', 0, 0.85, 0.01, pct),
    R('squash', 'Squashed when landing', 'Splácnutí při dopadu', 0, 1.5, 0.01, pct),
    R('wander', 'Wandering about', 'Toulání po podlaze', 0, 1, 0.01, pct),
    R('idle', 'Hops in silence', 'Poskakování v tichu', 0, 1, 0.01, pct),

    H('Camera', 'Kamera'),
    R('height', 'Seen from above', 'Pohled shora', 3, 89, 1, deg),
    R('turn', 'Turned', 'Natočení', -180, 180, 1, deg),
    R('zoom', 'Distance', 'Vzdálenost', 0.35, 2.5, 0.01, x2),
    R('fov', 'Field of view', 'Zorný úhel', 12, 75, 1, deg),
    R('orbit', 'Going round', 'Obíhání', -0.5, 0.5, 0.01, x2),
    R('sway', 'Sway', 'Kolébání', 0, 1, 0.01, pct),

    H('Light and surface', 'Světlo a povrch'),
    {
      key: 'colour', type: 'select', label: L('Colour', 'Barva'), apply: own,
      options: [
        opt('white', 'White', 'Bílá'), opt('cream', 'Cream', 'Smetanová'), opt('grey', 'Light grey', 'Světle šedá'), opt('sand', 'Sand', 'Písková'),
        opt('pink', 'Pink', 'Růžová'), opt('mint', 'Mint', 'Mátová'), opt('sky', 'Sky blue', 'Nebesky modrá'), opt('graphite', 'Graphite', 'Grafitová'),
        opt('custom', 'Own colours', 'Vlastní barvy')
      ]
    },
    { key: 'customBall', type: 'color', label: L('Balls', 'Kuličky'), show: isCustom, apply: own },
    { key: 'customFloor', type: 'color', label: L('Floor', 'Podlaha'), show: isCustom, apply: own },
    R('lightTurn', 'Light from the side', 'Světlo ze strany', -180, 180, 1, deg),
    R('lightHeight', 'Height of the light', 'Výška světla', 5, 89, 1, deg),
    R('softness', 'Soft shadows', 'Měkké stíny', 0, 1, 0.01, pct),
    R('light', 'Strength of the light', 'Síla světla', 0, 2, 0.01, x2),
    R('sky', 'Light all around', 'Světlo okolí', 0, 2, 0.01, x2),
    R('warmth', 'Warm and cold', 'Teplé a studené', -1, 1, 0.01, x2, { hint: L('Warm light and cool shadows, or the other way round', 'Teplé světlo a chladné stíny, nebo naopak') }),
    R('gloss', 'Gloss', 'Lesk', 0, 1, 0.01, pct),
    R('roughness', 'Roughness', 'Drsnost', 0.04, 1, 0.01, pct, { show: (s) => s.gloss > 0 }),
    R('floorGloss', 'Reflections in the floor', 'Odrazy v podlaze', 0, 1, 0.01, pct),
    R('exposure', 'Exposure', 'Expozice', 0.3, 2, 0.01, x2),

    H('Lens', 'Objektiv'),
    R('dof', 'Depth of field', 'Hloubka ostrosti', 0, 1, 0.01, pct, { hint: L('Blur in front of and behind the focus', 'Rozostření před a za zaostřením') }),
    R('focus', 'Focus', 'Zaostření', -1, 1, 0.01, x2, { show: (s) => s.dof > 0, hint: L('Nearer or further than the middle', 'Blíž nebo dál než střed') }),
    R('vignette', 'Vignette', 'Vinětace', 0, 1, 0.01, pct),
    R('grain', 'Film grain', 'Zrno', 0, 0.1, 0.001, pct),
    { key: 'smooth', type: 'toggle', label: L('Smooth edges', 'Hladké okraje'), hint: L('Four rays a pixel: finer, but harder work for the graphics', 'Čtyři paprsky na pixel: jemnější, ale víc práce pro grafiku') },
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') }
  ];

  // ------------------------------------------------------------------ shaders
  const MAXB = 40;

  const FULL = `#version 300 es
  void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  // the scene: the colour (tone mapped) and, in alpha, how much out of focus it is
  const SCENE = `#version 300 es
  precision highp float;
  #define MAXB ${MAXB}
  uniform vec2 u_res;
  uniform vec4 u_b[MAXB];    // centre, radius
  uniform vec4 u_s[MAXB];    // its shape: scale across, up, across; the radius of its shadow
  uniform int u_n;
  uniform vec3 u_cam, u_fwd, u_right, u_up;
  uniform float u_tan;
  uniform vec3 u_L, u_lcol, u_sky, u_albB, u_albF;
  uniform float u_k, u_gloss, u_rough, u_fgloss, u_expo, u_fog, u_focus, u_dof, u_samples, u_frame;
  out vec4 o;

  // a ball (an ellipsoid when squashed): the distance along the ray, or -1
  float iBall(vec3 ro, vec3 rd, int i) {
    vec3 s = u_s[i].xyz * u_b[i].w;
    vec3 q = (ro - u_b[i].xyz) / s, d = rd / s;
    float A = dot(d, d), B = dot(q, d), C = dot(q, q) - 1.0;
    float h = B * B - A * C;
    if (h < 0.0) return -1.0;
    float t = (-B - sqrt(h)) / A;
    return t;
  }
  vec3 nBall(vec3 p, int i) {
    vec3 s = u_s[i].xyz * u_b[i].w;
    return normalize((p - u_b[i].xyz) / (s * s));
  }

  // the nearest: a ball (its number) or the floor (-1); t < 0: nothing
  float trace(vec3 ro, vec3 rd, out int id) {
    float t = 1e9;
    id = -2;
    if (rd.y < 0.0) { float tf = -ro.y / rd.y; if (tf > 0.0) { t = tf; id = -1; } }
    for (int i = 0; i < u_n; i++) {
      float ti = iBall(ro, rd, i);
      if (ti > 1e-4 && ti < t) { t = ti; id = i; }
    }
    return id == -2 ? -1.0 : t;
  }

  // a soft shadow from a sphere (after Inigo Quilez)
  float sphShadow(vec3 ro, vec3 rd, vec4 sph) {
    vec3 oc = ro - sph.xyz;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - sph.w * sph.w;
    float h = b * b - c;
    float d = sqrt(max(0.0, sph.w * sph.w - h)) - sph.w;
    float t = -b - sqrt(max(h, 0.0));
    return t < 0.0 ? 1.0 : smoothstep(0.0, 1.0, 2.5 * u_k * d / t);
  }
  float shadow(vec3 p, int self) {
    float s = 1.0;
    for (int i = 0; i < u_n; i++) {
      if (i == self) continue;
      s *= sphShadow(p, u_L, vec4(u_b[i].xyz, u_b[i].w * u_s[i].w));
    }
    return s;
  }

  // how much of the sky a sphere hides from a point (after Inigo Quilez)
  float sphOcc(vec3 pos, vec3 nor, vec4 sph) {
    vec3 di = sph.xyz - pos;
    float l = length(di);
    if (l > sph.w * 6.0) return 0.0;
    float nl = dot(nor, di / l);
    float h = max(l / sph.w, 1.0005);
    float h2 = h * h;
    float k2 = 1.0 - h2 * nl * nl;
    float res = max(0.0, nl) / h2;
    if (k2 > 0.001) {
      res = nl * acos(clamp(-nl * sqrt((h2 - 1.0) / max(1e-4, 1.0 - nl * nl)), -1.0, 1.0)) - sqrt(k2 * (h2 - 1.0));
      res = res / h2 + atan(sqrt(k2 / (h2 - 1.0)));
      res /= 3.141593;
    }
    return clamp(res, 0.0, 1.0);
  }
  float occl(vec3 p, vec3 n, int self) {
    float a = 1.0;
    for (int i = 0; i < u_n; i++) {
      if (i == self) continue;
      a *= 1.0 - sphOcc(p, n, vec4(u_b[i].xyz, u_b[i].w * u_s[i].w));
    }
    return a;
  }

  // the floor far away, in full light: also the background, so the floor goes on into it
  vec3 far() { return u_albF * (u_lcol * max(u_L.y, 0.0) + u_sky); }
  vec3 back(vec3 rd) { return far() * (1.0 + 0.04 * clamp(rd.y, 0.0, 1.0)); }
  vec3 fogged(vec3 c, vec3 p) { return mix(c, far(), 1.0 - exp(-u_fog * dot(p.xz, p.xz))); }
  // what a glossy ball sees around it: the studio a little darker than the floor, and the light
  // itself as a bright softbox
  vec3 studio(vec3 rd) {
    vec3 c = far() * mix(0.62, 0.9, smoothstep(-0.1, 0.8, rd.y));
    float w = mix(0.16, 0.35, u_rough);
    c += u_lcol * 1.6 * smoothstep(cos(w), cos(w * 0.55), dot(rd, u_L));
    return c;
  }

  // light from the floor on the underside of a ball: in its shadow near the floor
  vec3 bounce(vec3 p, int i) {
    float near = smoothstep(0.0, 1.0, p.y / max(0.05, u_b[i].w));
    return u_albF * (u_lcol * max(u_L.y, 0.0) * mix(0.15, 0.7, near) + u_sky * mix(0.35, 0.8, near));
  }

  float ggx(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (3.141593 * d * d); }

  // a point seen in a reflection: lit without its shadows, to keep it cheap
  vec3 cheap(vec3 ro, vec3 rd) {
    int id;
    float t = trace(ro, rd, id);
    if (t < 0.0) return studio(rd);
    vec3 p = ro + rd * t;
    // the floor in a reflection: its shadows, without the shade round the balls
    if (id == -1) return fogged(u_albF * (u_lcol * max(u_L.y, 0.0) * shadow(p, -1) + u_sky), p);
    vec3 n = nBall(p, id);
    return u_albB * (u_lcol * max(dot(n, u_L), 0.0) + u_sky * (0.5 + 0.5 * n.y) + bounce(p, id) * (0.5 - 0.5 * n.y));
  }

  vec3 shade(vec3 ro, vec3 rd, out float tHit) {
    int id;
    float t = trace(ro, rd, id);
    tHit = t < 0.0 ? 1e4 : t;
    if (t < 0.0) return back(rd);
    vec3 p = ro + rd * t;
    vec3 v = -rd;
    if (id == -1) {
      // the floor
      float sh = shadow(p, -1);
      float ao = occl(p, vec3(0, 1, 0), -1);
      vec3 c = u_albF * (u_lcol * max(u_L.y, 0.0) * sh + u_sky * ao);
      if (u_fgloss > 0.0) {
        vec3 r = reflect(rd, vec3(0, 1, 0));
        float f = 0.04 + 0.96 * pow(1.0 - max(v.y, 0.0), 5.0);
        int rid;
        float rt = trace(p + vec3(0, 1e-3, 0), r, rid);
        // only the balls are seen in it (the rest is the same floor and background)
        if (rt > 0.0 && rid >= 0) {
          vec3 rc = cheap(p + vec3(0, 1e-3, 0), r);
          c = mix(c, rc * ao, clamp(u_fgloss * (0.25 + f), 0.0, 1.0) * exp(-rt * 0.15));
        }
      }
      return fogged(c, p);
    }
    // a ball
    vec3 n = nBall(p, id);
    float nl = max(dot(n, u_L), 0.0);
    float sh = nl > 0.0 ? shadow(p + n * 1e-3, id) : 0.0;
    float ao = occl(p, n, id);
    vec3 amb = u_sky * (0.5 + 0.5 * n.y) + bounce(p, id) * (0.5 - 0.5 * n.y);
    vec3 c = u_albB * (u_lcol * nl * sh + amb * ao);
    if (u_gloss > 0.0) {
      float nv = max(dot(n, v), 1e-3);
      float f = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
      vec3 h = normalize(u_L + v);
      float a = u_rough * u_rough;
      float spec = ggx(max(dot(n, h), 0.0), a) * nl * sh / (4.0 * nv * max(nl, 1e-3) + 1e-3) * nl;
      c += u_lcol * spec * mix(0.04, 1.0, f) * u_gloss * 0.9;
      // the reflection, softened toward the light around by the roughness
      vec3 rc = cheap(p + n * 1e-3, reflect(rd, n));
      vec3 env = far() * 0.8;
      rc = mix(rc, env * ao, clamp(u_rough * 1.1, 0.0, 0.9));
      c = mix(c, rc, f * u_gloss);
    }
    return c;
  }

  vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

  vec3 ray(vec2 px) {
    vec2 uv = (2.0 * px - u_res) / u_res.y;
    return normalize(u_fwd + (uv.x * u_right + uv.y * u_up) * u_tan);
  }

  void main() {
    vec3 col;
    float t;
    int ns = int(u_samples);
    // four rays a pixel on a turned grid, but only where they see different things (the edges
    // of the balls): elsewhere one is enough
    vec2 J[4] = vec2[4](vec2(-0.375, 0.125), vec2(0.125, 0.375), vec2(0.375, -0.125), vec2(-0.125, -0.375));
    bool edge = false;
    if (ns > 1) {
      int id0;
      trace(u_cam, ray(gl_FragCoord.xy + J[0]), id0);
      for (int k = 1; k < 4; k++) {
        int idk;
        trace(u_cam, ray(gl_FragCoord.xy + J[k]), idk);
        if (idk != id0) edge = true;
      }
    }
    if (edge) {
      vec3 sum = vec3(0.0);
      float tSum = 0.0;
      for (int k = 0; k < 4; k++) {
        float tk;
        sum += aces(shade(u_cam, ray(gl_FragCoord.xy + J[k]), tk) * u_expo);
        tSum += min(tk, 200.0);
      }
      col = sum * 0.25;
      t = tSum * 0.25;
    } else {
      col = aces(shade(u_cam, ray(gl_FragCoord.xy), t) * u_expo);
      t = min(t, 200.0);
    }
    // out of focus: grows with the distance from the focus, as with a lens
    float coc = u_dof * abs(t - u_focus) / max(t, 0.01);
    o = vec4(pow(col, vec3(1.0 / 2.2)), clamp(coc, 0.0, 1.0));
  }`;

  // the picture: blur by how much out of focus, vignette, grain
  const OUT = `#version 300 es
  precision highp float;
  uniform sampler2D u_scene;
  uniform vec2 u_res;
  uniform float u_maxLod, u_vignette, u_grain, u_time, u_blur;
  out vec4 o;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec2 uv = gl_FragCoord.xy / u_res;
    vec4 s0 = texture(u_scene, uv);
    // a blurred ball in front reaches over a sharp one behind: the coarse level's blur counts
    float coc = max(s0.a, textureLod(u_scene, uv, 3.0).a * 0.85);
    vec3 c = s0.rgb;
    if (u_blur > 0.0 && coc > 0.02) {
      float lod = min(u_maxLod, coc * u_blur);
      float r = exp2(lod) * 0.6;
      vec3 acc = vec3(0.0);
      float a0 = hash(gl_FragCoord.xy) * 6.2832;
      for (int i = 0; i < 6; i++) {
        float a = a0 + float(i) * 1.0472;
        acc += textureLod(u_scene, uv + vec2(cos(a), sin(a)) * r / u_res, lod).rgb;
      }
      c = mix(c, acc / 6.0, smoothstep(0.02, 0.25, coc));
    }
    vec2 q = uv - 0.5;
    c *= 1.0 - u_vignette * 0.55 * smoothstep(0.2, 0.85, length(q * vec2(u_res.x / u_res.y, 1.0)) * 0.9);
    c += (hash(gl_FragCoord.xy + fract(u_time) * 97.0) - 0.5) * u_grain;
    o = vec4(c, 1.0);
  }`;

  // ------------------------------------------------------------------ helpers
  const hexRgb = (h) => {
    const n = parseInt(String(h).replace('#', ''), 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };
  const lin = (c) => c.map((x) => Math.pow(x, 2.2));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // a random number from a seed, the same every time (the balls keep their sizes and places)
  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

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

  // ------------------------------------------------------------------ the sound
  const NB = 12; // bands, from the bass up

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      const eff = (s) => (VARIANTS[s.variant] ? Object.assign({}, s, DEFAULTS, VARIANTS[s.variant], { variant: s.variant, loRes: !!s.loRes, smooth: s.smooth !== false }) : Object.assign({}, DEFAULTS, s));
      let S = eff(host.settings);
      const root = host.root;
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
      root.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
      if (!gl) throw new Error('WebGL 2 is not available here');

      const scene = program(gl, FULL, SCENE);
      const out = program(gl, FULL, OUT);
      const vao = gl.createVertexArray();

      let tgt = null;
      function buildTarget(w, h) {
        if (tgt && tgt.w === w && tgt.h === h) return;
        if (tgt) { gl.deleteTexture(tgt.tex); gl.deleteFramebuffer(tgt.fb); }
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
        tgt = { w, h, tex, fb, levels };
      }

      // the sound: twelve bands from 40 Hz to 12 kHz, each with its start of a note
      const audio = host.audio;
      const an = audio.context.createAnalyser();
      an.fftSize = 2048;
      an.smoothingTimeConstant = 0.25;
      an.minDecibels = -90;
      an.maxDecibels = -20;
      audio.source.connect(an);
      const bins = new Uint8Array(an.frequencyBinCount);
      const binHz = audio.context.sampleRate / an.fftSize;
      const binOf = (f) => clamp(Math.round(f / binHz), 1, bins.length - 1);
      const BAND = [];
      for (let i = 0; i < NB; i++) {
        const a = 40 * Math.pow(12000 / 40, i / NB), b = 40 * Math.pow(12000 / 40, (i + 1) / NB);
        BAND.push([binOf(a), Math.max(binOf(a), binOf(b) - 1)]);
      }
      const en = new Float32Array(NB), slow = new Float32Array(NB), prev = new Float32Array(NB), cool = new Float32Array(NB);
      const hit = new Float32Array(NB);
      let level = 0;

      function listen(dt) {
        an.getByteFrequencyData(bins);
        let all = 0;
        const sens = Math.max(0.05, S.sensitivity);
        for (let i = 0; i < NB; i++) {
          let s = 0;
          const [a, b] = BAND[i];
          for (let k = a; k <= b; k++) s += bins[k];
          const e = Math.pow(s / (b - a + 1) / 255, 1.3);
          en[i] = e;
          all += e;
          cool[i] -= dt;
          hit[i] = 0;
          // a note starts: clearly over the band's recent level and still rising
          const over = e - slow[i] * 1.12;
          if (over > 0.05 / sens && e - prev[i] > 0.012 / sens && cool[i] <= 0) {
            hit[i] = clamp((over * sens) / 0.22, 0.25, 1);
            cool[i] = 0.11;
          }
          slow[i] += (e - slow[i]) * Math.min(1, dt * 4);
          prev[i] = e;
        }
        level += (all / NB - level) * Math.min(1, dt * 3);
      }

      // ------------------------------------------------------------------ the balls
      let balls = [];
      let areaR = 4, rMax = 1, built = '';
      function build() {
        const key = [S.count, S.size, S.smallest, S.layout, S.spacing].join('|');
        if (key === built) return;
        built = key;
        const n = Math.round(clamp(S.count, 1, MAXB));
        const rnd = rng(7 + n * 31);
        rMax = S.size;
        // sizes from the biggest to the smallest, more of the small ones
        const sizes = [];
        for (let i = 0; i < n; i++) {
          const f = n === 1 ? 0 : i / (n - 1);
          const jitter = n > 2 ? (rnd() - 0.5) * 0.25 * (1 - S.smallest) : 0;
          sizes.push(S.size * clamp(1 - (1 - S.smallest) * Math.pow(f, 0.7) + jitter, S.smallest * 0.9, 1));
        }
        sizes.sort((a, b) => b - a);
        const old = balls;
        balls = sizes.map((r, i) => {
          const o = old[i];
          return {
            r,
            // its band: the biggest the lowest
            band: Math.min(NB - 1, Math.floor((i / Math.max(1, n)) * NB * 0.92)),
            pick: rnd(),
            x: 0, z: 0, hx: 0, hz: 0,
            y: o ? o.y : 0, vy: o ? o.vy : 0, vx: 0, vz: 0,
            sq: 0, sqv: 0
          };
        });
        const gap = S.spacing;
        if (S.layout === 'row') {
          const w = balls.reduce((a, b) => a + b.r * 2 * gap, 0);
          let x = -w / 2;
          for (const b of balls) { x += b.r * gap; b.hx = x; b.hz = 0; x += b.r * gap; }
          areaR = w / 2;
        } else if (S.layout === 'ring') {
          const c = balls.reduce((a, b) => a + b.r * 2 * gap, 0);
          const rad = Math.max(c / (2 * Math.PI), S.size * 1.2);
          // big and small taking turns round the ring
          const order = balls.map((b, i) => (i % 2 ? balls[n - 1 - (i >> 1)] : balls[i >> 1])).filter((b, i, a) => a.indexOf(b) === i);
          let a = 0;
          for (const b of order) { a += (b.r * gap) / rad; b.hx = Math.cos(a) * rad; b.hz = Math.sin(a) * rad; a += (b.r * gap) / rad; }
          areaR = rad + S.size;
        } else {
          // scattered: the biggest first, each where it does not touch the others
          let A = Math.sqrt(balls.reduce((a, b) => a + b.r * b.r, 0)) * gap * 1.25 + S.size * 0.5;
          for (let i = 0; i < n; i++) {
            const b = balls[i];
            let ok = false;
            for (let tries = 0; tries < 400 && !ok; tries++) {
              const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * Math.max(0, A - b.r);
              b.hx = Math.cos(a) * d;
              b.hz = Math.sin(a) * d;
              ok = true;
              for (let j = 0; j < i; j++) {
                const o = balls[j];
                if (Math.hypot(o.hx - b.hx, o.hz - b.hz) < (o.r + b.r) * gap) { ok = false; break; }
              }
              if (tries % 80 === 79) A *= 1.08;
            }
          }
          areaR = 0;
          for (const b of balls) areaR = Math.max(areaR, Math.hypot(b.hx, b.hz) + b.r);
        }
        for (const b of balls) { b.x = b.hx; b.z = b.hz; }
      }

      // the movement, in small steps
      function move(dt) {
        const g = 55 * S.gravity * Math.max(0.3, rMax);
        const quiet = level < 0.03;
        for (const b of balls) {
          // a note in its band: up (only from the floor, or just over it)
          const hBand = hit[b.band];
          const low = b.y < b.r * 0.3 && b.vy <= 0.5 * b.r;
          if (hBand > 0 && low && b.pick < 0.25 + 0.75 * S.together + (1 - S.together) * 0.5 * hBand) {
            kick(b, hBand, g);
          } else if (S.idle > 0 && quiet && low && Math.random() < S.idle * dt * 0.6) {
            kick(b, 0.25 + Math.random() * 0.3, g);
          }
          // a new choice which of the band's balls go with the next note
          if (hBand > 0) b.pick = Math.random();
        }
        const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
        const h = dt / steps;
        for (let s = 0; s < steps; s++) step(h, g);
      }

      function kick(b, strength, g) {
        const top = S.jump * (0.3 + 0.7 * strength) * (0.35 * rMax + 0.75 * b.r);
        if (top <= 0.001) return;
        b.vy = Math.sqrt(2 * g * top);
        // stretched as it leaves
        b.sqv -= 6 * S.squash * strength;
        if (S.wander > 0) {
          const a = Math.random() * Math.PI * 2, v = S.wander * b.vy * 0.22;
          b.vx += Math.cos(a) * v;
          b.vz += Math.sin(a) * v;
        }
      }

      function step(h, g) {
        const n = balls.length;
        for (const b of balls) {
          b.vy -= g * h;
          b.y += b.vy * h;
          if (b.y <= 0) {
            b.y = 0;
            if (b.vy < 0) {
              const v = -b.vy;
              // squashed by the blow, more by a big one
              b.sqv += (v / Math.sqrt(g * Math.max(0.05, b.r))) * 7 * S.squash;
              b.vy = v * S.bounciness > Math.sqrt(g * b.r) * 0.25 ? v * S.bounciness : 0;
            }
          }
          // the squash springs back (a little up and down, slower on a big ball)
          const k = 900 / Math.max(0.3, b.r), c = 22 / Math.sqrt(Math.max(0.3, b.r));
          b.sqv += (-k * b.sq - c * b.sqv) * h;
          b.sq += b.sqv * h;
          // on the floor: it slows down, and goes back to its place a little
          const onFloor = b.y < 0.01;
          const drag = onFloor ? 2.2 : 0.3;
          b.vx -= b.vx * drag * h;
          b.vz -= b.vz * drag * h;
          const home = (onFloor ? 1.2 : 0.2) * (1 - S.wander * 0.85);
          b.vx += (b.hx - b.x) * home * h;
          b.vz += (b.hz - b.z) * home * h;
          b.x += b.vx * h;
          b.z += b.vz * h;
          // not too far away
          const d = Math.hypot(b.x, b.z), lim = areaR * 1.6 + 1;
          if (d > lim) { b.x *= lim / d; b.z *= lim / d; b.vx *= -0.4; b.vz *= -0.4; }
        }
        // they never go through each other (seen from above), so they never meet in the air
        for (let i = 0; i < n; i++) {
          const a = balls[i];
          for (let j = i + 1; j < n; j++) {
            const b = balls[j];
            const dx = b.x - a.x, dz = b.z - a.z, min = a.r + b.r;
            const d2 = dx * dx + dz * dz;
            if (d2 >= min * min) continue;
            const d = Math.sqrt(d2) || 1e-4, nx = dx / d, nz = dz / d;
            const ma = a.r * a.r * a.r, mb = b.r * b.r * b.r, push = min - d;
            a.x -= nx * push * (mb / (ma + mb));
            a.z -= nz * push * (mb / (ma + mb));
            b.x += nx * push * (ma / (ma + mb));
            b.z += nz * push * (ma / (ma + mb));
            const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
            if (rv < 0) {
              const j2 = (-1.6 * rv) / (1 / ma + 1 / mb);
              a.vx -= (j2 / ma) * nx;
              a.vz -= (j2 / ma) * nz;
              b.vx += (j2 / mb) * nx;
              b.vz += (j2 / mb) * nz;
            }
          }
        }
      }

      const ub = new Float32Array(MAXB * 4), us = new Float32Array(MAXB * 4);
      function pack() {
        for (let i = 0; i < balls.length; i++) {
          const b = balls[i];
          // squashed (sq > 0) flat and wide, stretched (sq < 0) tall; the same volume
          const q = clamp(b.sq * 0.08, -0.22, 0.38) * Math.min(1.5, S.squash);
          const sy = 1 - q, sx = 1 / Math.sqrt(sy);
          ub[i * 4] = b.x;
          ub[i * 4 + 1] = b.y + b.r * sy;
          ub[i * 4 + 2] = b.z;
          ub[i * 4 + 3] = b.r;
          us[i * 4] = sx;
          us[i * 4 + 1] = sy;
          us[i * 4 + 2] = sx;
          us[i * 4 + 3] = Math.cbrt(sx * sx * sy);
        }
      }

      function resize() {
        const dpr = Math.min(1.5, window.devicePixelRatio || 1) * (S.loRes ? 0.5 : 1);
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      }

      const t0 = performance.now();
      let last = t0, orbit = 0;
      function frame(now) {
        requestAnimationFrame(frame);
        const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
        last = now;
        const time = (now - t0) / 1000;
        resize();
        buildTarget(canvas.width, canvas.height);
        build();
        listen(dt);
        move(dt);
        pack();

        // the camera: round the middle, from above at its angle
        orbit += dt * S.orbit * 0.6;
        const sway = S.sway;
        const az = (S.turn * Math.PI) / 180 + orbit + sway * 0.12 * Math.sin(time * 0.21);
        const el = clamp(((S.height + sway * 3 * Math.sin(time * 0.17 + 1)) * Math.PI) / 180, 0.03, 1.55);
        const aspect = canvas.width / canvas.height;
        const tanH = Math.tan((S.fov * Math.PI) / 360);
        const fit = (areaR + rMax * 0.6) / tanH / Math.min(1, aspect * 0.9);
        const dist = S.zoom * fit * (0.62 + 0.5 * Math.sin(el));
        const target = [0, rMax * 0.55 * Math.cos(el), 0];
        const cam = [target[0] + dist * Math.cos(el) * Math.sin(az), target[1] + dist * Math.sin(el), target[2] + dist * Math.cos(el) * Math.cos(az)];
        const fwd = norm([target[0] - cam[0], target[1] - cam[1], target[2] - cam[2]]);
        const right = norm(cross(fwd, [0, 1, 0]));
        const up = cross(right, fwd);

        // the light
        const la = (S.lightTurn * Math.PI) / 180 + az, le = (S.lightHeight * Math.PI) / 180;
        const Ld = [Math.cos(le) * Math.sin(la), Math.sin(le), Math.cos(le) * Math.cos(la)];
        const w = S.warmth;
        const warm = [1 + 0.12 * w, 1, 1 - 0.18 * w], cold = [1 - 0.1 * w, 1, 1 + 0.16 * w];
        const lI = S.light * 2.4, sI = S.sky * 0.6;
        const lcol = warm.map((x) => x * lI), sky = cold.map((x) => x * sI);
        // exposed for the floor in full light, whatever the light (white stays white)
        const floorIrr = lI * Math.max(Ld[1], 0) + sI;
        const expo = (S.exposure * 2) / Math.max(0.05, floorIrr);
        const ball = lin(hexRgb(S.colour === 'custom' ? S.customBall : COLOURS[S.colour] || COLOURS.white));
        const floor = lin(hexRgb(S.colour === 'custom' ? S.customFloor : COLOURS[S.colour] || COLOURS.white));

        // 1. the scene
        gl.bindFramebuffer(gl.FRAMEBUFFER, tgt.fb);
        gl.viewport(0, 0, tgt.w, tgt.h);
        gl.bindVertexArray(vao);
        gl.useProgram(scene.p);
        let U = scene.U;
        gl.uniform2f(U.u_res, tgt.w, tgt.h);
        gl.uniform4fv(U.u_b, ub);
        gl.uniform4fv(U.u_s, us);
        gl.uniform1i(U.u_n, balls.length);
        gl.uniform3fv(U.u_cam, cam);
        gl.uniform3fv(U.u_fwd, fwd);
        gl.uniform3fv(U.u_right, right);
        gl.uniform3fv(U.u_up, up);
        gl.uniform1f(U.u_tan, tanH);
        gl.uniform3fv(U.u_L, Ld);
        gl.uniform3fv(U.u_lcol, lcol);
        gl.uniform3fv(U.u_sky, sky);
        gl.uniform3fv(U.u_albB, ball);
        gl.uniform3fv(U.u_albF, floor);
        // soft: a big light (a blurry shadow), hard: a small one
        gl.uniform1f(U.u_k, 0.6 + 14 * Math.pow(1 - S.softness, 2));
        gl.uniform1f(U.u_gloss, S.gloss);
        gl.uniform1f(U.u_rough, S.roughness);
        gl.uniform1f(U.u_fgloss, S.floorGloss);
        gl.uniform1f(U.u_expo, expo);
        gl.uniform1f(U.u_fog, 1 / Math.pow(areaR * 2.6 + 6, 2));
        gl.uniform1f(U.u_focus, dist * (1 + 0.45 * S.focus));
        gl.uniform1f(U.u_dof, S.dof * 0.9);
        gl.uniform1f(U.u_samples, S.smooth ? 4 : 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tgt.tex);
        gl.generateMipmap(gl.TEXTURE_2D);

        // 2. the picture
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(out.p);
        U = out.U;
        gl.uniform1i(U.u_scene, 0);
        gl.uniform2f(U.u_res, canvas.width, canvas.height);
        gl.uniform1f(U.u_maxLod, Math.min(5, tgt.levels - 1));
        gl.uniform1f(U.u_blur, S.dof > 0 ? 6 * Math.min(1, canvas.height / 700) + 1 : 0);
        gl.uniform1f(U.u_vignette, S.vignette);
        gl.uniform1f(U.u_grain, S.grain);
        gl.uniform1f(U.u_time, time);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      requestAnimationFrame(frame);

      host.onSettings((s) => {
        const was = S.variant;
        S = eff(s);
        // another variant: seen from its own side again
        if (S.variant !== was) orbit = 0;
      });
      root.addEventListener('dblclick', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      });
    },

    settings: FIELDS
  });
})();
