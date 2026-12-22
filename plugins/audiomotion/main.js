
/* ==========================================================================
   ModMelo plugin: audioMotion
   The visualizer above (audioMotion-analyzer by Henrique Avila Vianna, AGPL-3.0-or-later)
   in a ModMelo window, with presets, extra colour gradients and a settings window.
   This glue code is under the same licence. Source: this file, unminified.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // Extra gradients beside the library's own (classic, prism, rainbow, orangered, steelblue)
  const GRADIENTS = {
    ocean: { bgColor: '#071422', colorStops: ['#e8ffff', { color: '#7fe8f0', pos: 0.25 }, { color: '#1fb6d6', pos: 0.55 }, '#0a2f6b'] },
    fire: { bgColor: '#140805', colorStops: ['#fff3b0', { color: '#ffb300', pos: 0.3 }, { color: '#ff5a00', pos: 0.6 }, '#6e0b00'] },
    neon: { bgColor: '#0b0618', dir: 'h', colorStops: ['#ff2bd6', '#8f3bff', '#2b7bff', '#00f0ff'] },
    sunset: { bgColor: '#1a0d1f', colorStops: ['#ffe66d', '#ffb238', '#ff5e3a', '#c2207a', '#5b21b6'] },
    aurora: { bgColor: '#06141a', dir: 'h', colorStops: ['#00e0a0', '#00b8c8', '#3a7bff', '#9b5cff', '#ff5cc8'] },
    phosphor: { bgColor: '#030a05', colorStops: ['#c8ffd4', '#3dff6e', '#14a33a', '#0f6b26'] },
    amber: { bgColor: '#0d0700', colorStops: ['#ffd68a', '#ffb000', '#b86e00', '#7a4200'] },
    vu: { bgColor: '#0a0c10', colorStops: [{ color: '#ff3b3b', level: 1 }, { color: '#ffd23f', level: 0.8, pos: 0.15 }, { color: '#1fd28f', level: 0.55, pos: 0.4 }, '#1fd28f'] }
  };

  const DEFAULTS = {
    preset: 'bands',
    mode: 3,
    gradient: 'classic',
    colorMode: 'gradient',
    channelLayout: 'single',
    frequencyScale: 'log',
    weightingFilter: '',
    ledBars: true,
    trueLeds: false,
    lumiBars: false,
    alphaBars: false,
    outlineBars: false,
    roundBars: false,
    radial: false,
    spinSpeed: 0,
    reflex: 'none',
    mirror: 0,
    showPeaks: true,
    fadePeaks: false,
    peakLine: false,
    showScaleX: true,
    showScaleY: false,
    noteLabels: false,
    barSpace: 0.25,
    smoothing: 0.5,
    lineWidth: 2,
    fillAlpha: 0.3,
    minFreq: 30,
    maxFreq: 16000,
    linearAmplitude: false,
    showBgColor: true,
    showFPS: false,
    loRes: false,
    background: 'none',
    bgDim: 0.3,
    bgReact: true
  };

  // Presets: groups of settings, as a starting point
  const PRESETS = {
    bands: { mode: 3, gradient: 'classic', ledBars: true, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: true, barSpace: 0.25, channelLayout: 'single', frequencyScale: 'log', showScaleX: true },
    reflex: { mode: 5, gradient: 'prism', ledBars: false, lumiBars: false, alphaBars: true, outlineBars: false, radial: false, reflex: 'reflex', mirror: 0, showPeaks: true, barSpace: 0.2, channelLayout: 'single', frequencyScale: 'log', showScaleX: false },
    mirror: { mode: 6, gradient: 'neon', ledBars: false, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'mirrored', mirror: -1, showPeaks: false, barSpace: 0.3, channelLayout: 'single', frequencyScale: 'log', showScaleX: false },
    radial: { mode: 4, gradient: 'rainbow', ledBars: false, lumiBars: false, alphaBars: false, outlineBars: false, radial: true, spinSpeed: 1, reflex: 'none', mirror: 0, showPeaks: true, barSpace: 0.1, channelLayout: 'single', frequencyScale: 'log', showScaleX: false },
    graph: { mode: 10, gradient: 'steelblue', lineWidth: 2, fillAlpha: 0.3, ledBars: false, lumiBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: true, channelLayout: 'single', frequencyScale: 'log', showScaleX: true },
    stereo: { mode: 6, gradient: 'orangered', ledBars: true, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: true, barSpace: 0.25, channelLayout: 'dual-vertical', frequencyScale: 'log', showScaleX: true },
    lumi: { mode: 2, gradient: 'aurora', ledBars: false, lumiBars: true, alphaBars: false, outlineBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: false, barSpace: 0.1, channelLayout: 'single', frequencyScale: 'bark', showScaleX: false },
    hires: { mode: 0, gradient: 'prism', ledBars: false, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'reflex', mirror: 0, showPeaks: true, channelLayout: 'single', frequencyScale: 'log', showScaleX: true }
  };

  // The demos of audioMotion-analyzer (audiomotion.dev/demo: fluid, multi, overlay), with their
  // own names. What the settings window has no field for goes to the library as it is (EXTRA).
  const LIB = {
    mode: 0, gradient: 'classic', colorMode: 'gradient', channelLayout: 'single', frequencyScale: 'log', weightingFilter: '',
    ledBars: false, trueLeds: true, lumiBars: false, alphaBars: false, outlineBars: false, roundBars: false, radial: false,
    spinSpeed: 0, reflex: 'none', mirror: 0, showPeaks: true, fadePeaks: false, peakLine: false, showScaleX: true,
    barSpace: 0.1, smoothing: 0.5, lineWidth: 0, fillAlpha: 1, minFreq: 20, maxFreq: 22000, linearAmplitude: false, showBgColor: true
  };
  const EXTRA_KEYS = ['reflexRatio', 'reflexAlpha', 'reflexBright', 'reflexFit', 'gradientLeft', 'gradientRight', 'linearBoost', 'radialInvert', 'minDecibels', 'maxDecibels', 'ansiBands'];
  const EXTRA = {};
  // the demos run 'overlay' over a video or page; here the window is its own, so it is left out
  const demo = (id, o) => {
    const set = Object.assign({}, LIB);
    const extra = {};
    for (const [k, v] of Object.entries(o || {})) {
      if (EXTRA_KEYS.includes(k)) extra[k] = v;
      else if (k in LIB) set[k] = v;
    }
    PRESETS[id] = set;
    EXTRA[id] = extra;
  };
  demo('demoDefaults', {});
  demo('fluidLeds', { mode: 6, alphaBars: false, ansiBands: true, barSpace: 0.5, colorMode: 'gradient', frequencyScale: 'log', gradient: 'classic', ledBars: true, maxFreq: 20000, minFreq: 25, mirror: 0, reflexRatio: 0, showBgColor: true, showPeaks: true, trueLeds: true });
  demo('fluidMirrorWave', { mode: 10, fillAlpha: 0.6, gradient: 'rainbow', lineWidth: 1.5, maxFreq: 20000, minFreq: 30, mirror: -1, reflexAlpha: 1, reflexBright: 1, reflexRatio: 0.5, showPeaks: false, showScaleX: false });
  demo('fluidRadial', { mode: 5, barSpace: 0.1, gradient: 'prism', maxFreq: 20000, minFreq: 20, radial: true, showBgColor: true, showPeaks: true, spinSpeed: 1 });
  demo('fluidBark', { mode: 0, frequencyScale: 'bark', gradient: 'rainbow', linearAmplitude: true, linearBoost: 1.8, maxFreq: 20000, minFreq: 20, reflexAlpha: 0.25, reflexBright: 1, reflexFit: true, reflexRatio: 0.3, showPeaks: true, showScaleX: true, weightingFilter: 'D' });
  demo('fluidDual', { mode: 10, channelLayout: 'dual-combined', fillAlpha: 0.25, frequencyScale: 'bark', gradientLeft: 'steelblue', gradientRight: 'orangered', linearAmplitude: true, linearBoost: 1.8, lineWidth: 1.5, maxFreq: 20000, minFreq: 20, reflexRatio: 0, showPeaks: false, weightingFilter: 'D' });
  demo('fluidRound', { mode: 2, barSpace: 0.25, colorMode: 'bar-level', frequencyScale: 'log', gradient: 'prism', linearAmplitude: true, linearBoost: 1.6, maxFreq: 16000, minFreq: 30, reflexRatio: 0.5, reflexAlpha: 1, roundBars: true, showPeaks: false, showScaleX: false, smoothing: 0.7, weightingFilter: 'D' });
  demo('fluidTest1', { mode: 10, gradient: 'rainbow', reflexRatio: 0.4, showBgColor: true, showPeaks: true, showScaleX: false, mirror: -1, maxFreq: 8000, minFreq: 20, lineWidth: 2, fillAlpha: 0.2 });
  demo('fluidTest2', { mode: 2, barSpace: 0.1, channelLayout: 'dual-vertical', gradientLeft: 'steelblue', gradientRight: 'orangered', ledBars: true, reflexRatio: 0, showPeaks: true, showScaleX: false, maxFreq: 16000, minFreq: 20 });
  demo('fluidTest3', { mode: 6, barSpace: 0.4, frequencyScale: 'log', linearAmplitude: true, linearBoost: 1, maxDecibels: -35, minDecibels: -85, maxFreq: 12000, minFreq: 60, showPeaks: false, showScaleX: false, weightingFilter: 'D' });
  demo('multiMain', { mode: 6, barSpace: 0.4, frequencyScale: 'bark', ledBars: true, linearAmplitude: true, linearBoost: 1.6, maxFreq: 20000, minFreq: 30, reflexRatio: 0.1, reflexAlpha: 0.25, weightingFilter: 'D' });
  demo('multiGraph', { mode: 10, channelLayout: 'dual-combined', fillAlpha: 0.3, gradientLeft: 'steelblue', gradientRight: 'orangered', linearAmplitude: true, linearBoost: 1.2, lineWidth: 0, maxFreq: 16000, minFreq: 30, peakLine: true, showScaleX: false, showPeaks: true, weightingFilter: 'D' });
  demo('multiLumi', { mode: 2, barSpace: 0.1, gradient: 'prism', lumiBars: true, minDecibels: -60, maxDecibels: -30, maxFreq: 16000, minFreq: 30, showBgColor: false, showPeaks: false, showScaleX: false, weightingFilter: 'D' });
  // the multiple instances demo itself: the three above in one window
  PRESETS.multi = Object.assign({}, PRESETS.multiMain);
  EXTRA.multi = EXTRA.multiMain;
  const MULTI = ['multiGraph', 'multiLumi'];
  demo('overlayLeds', { mode: 3, barSpace: 0.5, colorMode: 'gradient', gradient: 'classic', ledBars: true, maxFreq: 16000, reflexRatio: 0, showBgColor: true, showPeaks: true });
  demo('overlayMirrorWave', { mode: 10, fillAlpha: 0.6, gradient: 'rainbow', lineWidth: 2, maxFreq: 16000, reflexAlpha: 1, reflexBright: 1, reflexRatio: 0.5, showBgColor: false, showPeaks: false });
  demo('overlayRadialInverse', { mode: 3, barSpace: 0.25, fillAlpha: 0.5, gradient: 'prism', linearAmplitude: true, linearBoost: 1.8, lineWidth: 1.5, maxDecibels: -30, maxFreq: 16000, radial: true, radialInvert: true, showBgColor: true, showPeaks: true, spinSpeed: 2, outlineBars: true, weightingFilter: 'D' });
  demo('overlayReflex', { mode: 5, barSpace: 0.25, colorMode: 'bar-level', gradient: 'prism', maxFreq: 16000, reflexAlpha: 0.5, reflexFit: true, reflexRatio: 0.3, showBgColor: false, showPeaks: true });

  // ------------------------------------------------------------------ backgrounds
  // Drawn live behind the analyzer (which then draws with a transparent background), at half
  // resolution. Each one: (ctx, w, h) => draw(t seconds, e 0..1 bass energy).
  const rnd = (a, b) => a + Math.random() * (b - a);
  const BACKGROUNDS = {
    // stars flying at you, soft nebulae drifting behind them
    space(ctx, w, h) {
      const stars = Array.from({ length: 420 }, () => ({ x: rnd(-1, 1), y: rnd(-1, 1), z: rnd(0.05, 1) }));
      const neb = [
        { c: '120, 60, 220', x: 0.3, y: 0.4, r: 0.55 },
        { c: '30, 140, 220', x: 0.72, y: 0.6, r: 0.5 },
        { c: '220, 60, 140', x: 0.55, y: 0.25, r: 0.35 }
      ];
      let last = 0;
      return (t, e) => {
        const dt = Math.min(0.05, t - last || 0.016);
        last = t;
        ctx.fillStyle = '#02030a';
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'lighter';
        for (const n of neb) {
          const x = (n.x + 0.06 * Math.sin(t * 0.05 + n.r * 9)) * w;
          const y = (n.y + 0.05 * Math.cos(t * 0.04 + n.x * 7)) * h;
          const g = ctx.createRadialGradient(x, y, 0, x, y, n.r * Math.max(w, h));
          g.addColorStop(0, `rgba(${n.c}, ${0.22 + 0.15 * e})`);
          g.addColorStop(1, `rgba(${n.c}, 0)`);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
        const speed = 0.12 + 0.9 * e;
        const cx = w / 2;
        const cy = h / 2;
        const k = Math.max(w, h) * 0.5;
        for (const s of stars) {
          const pz = s.z;
          s.z -= speed * dt;
          if (s.z <= 0.02) {
            s.x = rnd(-1, 1);
            s.y = rnd(-1, 1);
            s.z = 1;
            continue;
          }
          const x = cx + (s.x / s.z) * k;
          const y = cy + (s.y / s.z) * k;
          const px = cx + (s.x / pz) * k;
          const py = cy + (s.y / pz) * k;
          const b = Math.min(1, (1 - s.z) * 1.3);
          ctx.strokeStyle = `rgba(220, 235, 255, ${b})`;
          ctx.lineWidth = Math.max(0.6, (1 - s.z) * 2.2);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
      };
    },

    // the sea at night: a moon, its path of light on the water, waves rolling in layers
    sea(ctx, w, h) {
      const stars = Array.from({ length: 120 }, () => ({ x: Math.random(), y: Math.random() * 0.5, a: Math.random() }));
      return (t, e) => {
        const sky = ctx.createLinearGradient(0, 0, 0, h * 0.55);
        sky.addColorStop(0, '#020615');
        sky.addColorStop(1, '#0c2244');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);
        for (const s of stars) {
          ctx.fillStyle = `rgba(255, 255, 255, ${0.3 + 0.5 * Math.abs(Math.sin(t * 0.7 + s.a * 9))})`;
          ctx.fillRect(s.x * w, s.y * h, 1, 1);
        }
        const mx = w * 0.7;
        const my = h * 0.22;
        const mr = Math.min(w, h) * 0.07;
        const glow = ctx.createRadialGradient(mx, my, mr * 0.5, mx, my, mr * 5);
        glow.addColorStop(0, 'rgba(200, 220, 255, .35)');
        glow.addColorStop(1, 'rgba(200, 220, 255, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef3ff';
        ctx.beginPath();
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
        ctx.fill();
        const horizon = h * 0.55;
        const layers = 7;
        for (let i = 0; i < layers; i++) {
          const f = i / (layers - 1);
          const y0 = horizon + f * f * (h - horizon) * 1.05;
          const amp = (2 + f * 14) * (1 + e * 1.5);
          const len = 60 + f * 200;
          const sp = 0.4 + f * 0.9;
          const c = Math.round(18 + f * 22);
          ctx.fillStyle = `rgb(${c * 0.3}, ${c * 0.9}, ${c * 2.2})`;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let x = 0; x <= w; x += 6) {
            const y = y0 + Math.sin(x / len + t * sp + i) * amp + Math.sin(x / (len * 0.43) - t * sp * 1.3) * amp * 0.4;
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.fill();
          // the moon's light on this layer's crest
          for (let x = mx - 80 - f * 120; x < mx + 80 + f * 120; x += 4) {
            const y = y0 + Math.sin(x / len + t * sp + i) * amp + Math.sin(x / (len * 0.43) - t * sp * 1.3) * amp * 0.4;
            const a = (1 - Math.abs(x - mx) / (80 + f * 120)) * (0.5 + 0.5 * Math.sin(x * 0.3 + t * 3 + i)) * 0.6;
            ctx.fillStyle = `rgba(220, 235, 255, ${a})`;
            ctx.fillRect(x, y, 3, 1.5);
          }
        }
      };
    },

    // the northern lights: curtains of light swaying over a dark sky
    aurora(ctx, w, h) {
      const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), a: Math.random() }));
      const bands = [
        { c: [40, 255, 160], y: 0.38, s: 0.13, f: 1.0 },
        { c: [40, 200, 255], y: 0.3, s: 0.09, f: 1.4 },
        { c: [170, 90, 255], y: 0.22, s: 0.07, f: 0.8 }
      ];
      return (t, e) => {
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, '#01030a');
        sky.addColorStop(1, '#04121a');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);
        for (const s of stars) {
          ctx.fillStyle = `rgba(255, 255, 255, ${0.2 + 0.4 * Math.abs(Math.sin(t * 0.5 + s.a * 9))})`;
          ctx.fillRect(s.x * w, s.y * h, 1, 1);
        }
        ctx.globalCompositeOperation = 'lighter';
        for (const b of bands) {
          for (let x = 0; x < w; x += 3) {
            const u = x / w;
            const yy = (b.y + 0.08 * Math.sin(u * 5 * b.f + t * 0.3) + 0.04 * Math.sin(u * 13 + t * 0.7 * b.f)) * h;
            const len = h * (0.25 + 0.15 * Math.sin(u * 7 + t * 0.4) + 0.25 * e);
            const a = (0.2 + 0.14 * Math.sin(u * 23 + t * 1.3 * b.f)) * (1 + e);
            const g = ctx.createLinearGradient(0, yy, 0, yy + len);
            g.addColorStop(0, `rgba(${b.c[0]}, ${b.c[1]}, ${b.c[2]}, 0)`);
            g.addColorStop(0.2, `rgba(${b.c[0]}, ${b.c[1]}, ${b.c[2]}, ${a})`);
            g.addColorStop(1, `rgba(${b.c[0]}, ${b.c[1]}, ${b.c[2]}, 0)`);
            ctx.fillStyle = g;
            ctx.fillRect(x, yy, 3, len);
          }
        }
        ctx.globalCompositeOperation = 'source-over';
      };
    },

    // the demoscene's plasma: sines added up, the palette cycling
    plasma(ctx, w, h) {
      const W = 160;
      const H = 90;
      const off = document.createElement('canvas');
      off.width = W;
      off.height = H;
      const oc = off.getContext('2d');
      const img = oc.createImageData(W, H);
      const pal = Array.from({ length: 256 }, (_, i) => {
        const a = (i / 256) * Math.PI * 2;
        return [128 + 127 * Math.sin(a), 128 + 127 * Math.sin(a + 2.1), 128 + 127 * Math.sin(a + 4.2)].map(Math.round);
      });
      let shift = 0;
      return (t, e) => {
        shift += 1 + e * 6;
        const d = img.data;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const v = Math.sin(x / 9 + t) + Math.sin(y / 7 - t * 0.8) + Math.sin((x + y) / 13 + t * 0.6) + Math.sin(Math.hypot(x - W / 2 - 30 * Math.sin(t * 0.3), y - H / 2) / 8 - t);
            const c = pal[(Math.floor((v + 4) * 32) + Math.floor(shift)) & 255];
            const k = (y * W + x) * 4;
            d[k] = c[0] * 0.38;
            d[k + 1] = c[1] * 0.3;
            d[k + 2] = c[2] * 0.45;
            d[k + 3] = 255;
          }
        }
        oc.putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(off, 0, 0, w, h);
      };
    },

    // synthwave: a striped sun setting behind mountains, a neon grid running at you
    synthwave(ctx, w, h) {
      const stars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random() * 0.45 }));
      const peaks = Array.from({ length: 24 }, (_, i) => 0.05 + 0.12 * Math.abs(Math.sin(i * 1.7)) + 0.06 * Math.random());
      return (t, e) => {
        const hz = h * 0.58;
        const sky = ctx.createLinearGradient(0, 0, 0, hz);
        sky.addColorStop(0, '#0a0220');
        sky.addColorStop(0.7, '#3a0a4a');
        sky.addColorStop(1, '#7a1a5a');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, hz);
        ctx.fillStyle = 'rgba(255,255,255,.7)';
        for (const s of stars) ctx.fillRect(s.x * w, s.y * h, 1, 1);
        // the sun, its lower half cut in stripes
        const sr = Math.min(w, h) * (0.2 + 0.03 * e);
        const sx = w / 2;
        const sy = hz - sr * 0.35;
        const sg = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
        sg.addColorStop(0, '#ffe66d');
        sg.addColorStop(0.5, '#ff7b54');
        sg.addColorStop(1, '#ff2b8a');
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = sg;
        ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
        ctx.fillStyle = '#3a0a4a';
        for (let i = 0; i < 7; i++) {
          const yy = sy + sr * (0.05 + i * 0.14) + ((t * 8) % (sr * 0.14));
          ctx.fillRect(sx - sr, yy, sr * 2, 1.5 + i * 1.2);
        }
        ctx.restore();
        // mountains
        ctx.fillStyle = '#12021e';
        ctx.beginPath();
        ctx.moveTo(0, hz);
        peaks.forEach((p, i) => ctx.lineTo((i / (peaks.length - 1)) * w, hz - p * h * 0.5));
        ctx.lineTo(w, hz);
        ctx.fill();
        // the floor and its grid
        ctx.fillStyle = '#07010f';
        ctx.fillRect(0, hz, w, h - hz);
        ctx.strokeStyle = `rgba(255, 60, 220, ${0.55 + 0.4 * e})`;
        ctx.lineWidth = 1;
        const vp = w / 2;
        for (let i = -20; i <= 20; i++) {
          ctx.beginPath();
          ctx.moveTo(vp + i * 4, hz);
          ctx.lineTo(vp + i * w * 0.12, h);
          ctx.stroke();
        }
        const z0 = (t * (0.6 + e * 2)) % 1;
        for (let i = 0; i < 14; i++) {
          const z = i + 1 - z0;
          const y = hz + (h - hz) * (1 / z) * 0.9;
          if (y > h) continue;
          ctx.globalAlpha = Math.min(1, 1.4 / z);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      };
    },

    // the fire of the PlayStation Doom: each cell takes the heat of one below it, a little to the
    // side and a little cooler, so flames lick upwards and flicker
    fire(ctx, w, h) {
      const W = 160;
      const H = 100;
      const heat = new Uint8Array(W * H);
      const off = document.createElement('canvas');
      off.width = W;
      off.height = H;
      const oc = off.getContext('2d');
      const img = oc.createImageData(W, H);
      // black, deep red, orange, yellow, white
      const stops = [[0, 0, 0, 0], [20, 50, 0, 0], [55, 160, 20, 0], [100, 235, 80, 0], [160, 255, 160, 20], [220, 255, 225, 110], [255, 255, 250, 190]];
      const pal = Array.from({ length: 256 }, (_, i) => {
        let k = 0;
        while (k < stops.length - 2 && i > stops[k + 1][0]) k++;
        const [a0, ...c0] = stops[k];
        const [a1, ...c1] = stops[k + 1];
        const f = Math.min(1, Math.max(0, (i - a0) / (a1 - a0)));
        return c0.map((v, j) => Math.round(v + (c1[j] - v) * f));
      });
      const spread = (e) => {
        for (let x = 0; x < W; x++) heat[(H - 1) * W + x] = 255;
        const cool = 3.8 - e * 1.8; // louder bass: higher flames
        for (let y = 1; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const src = y * W + x;
            const r = Math.floor(Math.random() * 3);
            const dst = src - W - r + 1;
            const v = heat[src] - Math.random() * cool * (r + 0.5);
            heat[dst < 0 ? 0 : dst] = v < 0 ? 0 : v;
          }
        }
      };
      // already burning when it shows
      for (let i = 0; i < 160; i++) spread(0);
      return (t, e) => {
        spread(e);
        const d = img.data;
        for (let i = 0; i < W * H; i++) {
          const c = pal[heat[i]];
          d[i * 4] = c[0];
          d[i * 4 + 1] = c[1];
          d[i * 4 + 2] = c[2];
          d[i * 4 + 3] = 255;
        }
        oc.putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(off, 0, 0, w, h);
      };
    }
  };

  // A background behind the analyzer(s) in el; returns stop()
  function startBackground(el, s, energy) {
    const make = BACKGROUNDS[s.background];
    if (!make) return () => {};
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:0;pointer-events:none';
    el.prepend(c);
    const ctx = c.getContext('2d');
    let draw = null;
    let w = 0;
    let h = 0;
    let raf = 0;
    let smooth = 0;
    const t0 = performance.now();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const nw = Math.max(1, Math.round(el.clientWidth / 2));
      const nh = Math.max(1, Math.round(el.clientHeight / 2));
      if (nw !== w || nh !== h) {
        w = c.width = nw;
        h = c.height = nh;
        draw = make(ctx, w, h);
      }
      const e = s.bgReact ? energy() : 0;
      smooth += (e - smooth) * 0.25;
      draw((performance.now() - t0) / 1000, Math.min(1, smooth * 1.6));
      if (s.bgDim > 0) {
        ctx.fillStyle = `rgba(0, 0, 0, ${s.bgDim})`;
        ctx.fillRect(0, 0, w, h);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      c.remove();
    };
  }

  const REFLEX = {
    none: { reflexRatio: 0 },
    reflex: { reflexRatio: 0.4, reflexAlpha: 0.25, reflexBright: 1 },
    mirrored: { reflexRatio: 0.5, reflexAlpha: 1, reflexBright: 1 }
  };

  // The library's options from the plugin's settings
  function options(s) {
    const o = {};
    for (const k of Object.keys(DEFAULTS)) if (!['preset', 'reflex', 'background', 'bgDim', 'bgReact'].includes(k)) o[k] = s[k];
    Object.assign(o, REFLEX[s.reflex] || REFLEX.none);
    // the library's own values, unless a demo preset sets them (EXTRA)
    o.mode = Number(o.mode);
    o.mirror = Number(o.mirror);
    if (!GRADIENT_NAMES.includes(o.gradient)) o.gradient = 'classic';
    Object.assign(o, { reflexFit: true, gradientLeft: o.gradient, gradientRight: o.gradient, linearBoost: 1, radialInvert: false, minDecibels: -85, maxDecibels: -25, ansiBands: false }, EXTRA[s.preset] || {});
    // a background: the analyzer draws over it, with its own background off
    o.overlay = !!BACKGROUNDS[s.background];
    if (o.overlay) {
      o.showBgColor = false;
      o.bgAlpha = 0;
    }
    if (o.minFreq >= o.maxFreq) o.maxFreq = Math.min(22000, o.minFreq * 2);
    // the radial view has no LEDs, reflex or the frequency scale's area at the bottom
    if (o.radial) o.reflexRatio = 0;
    return o;
  }

  const GRADIENT_NAMES = ['classic', 'prism', 'rainbow', 'orangered', 'steelblue', ...Object.keys(GRADIENTS), 'accent'];

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const hz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} kHz` : `${v} Hz`);
  const isBars = (s) => Number(s.mode) !== 10;

  const FIELDS = [
    { type: 'heading', label: L('Look', 'Vzhled') },
    {
      key: 'preset', type: 'select', label: L('Preset', 'Předvolba'),
      options: [
        opt('bands', 'Octave bands with LEDs', 'Oktávová pásma s LED'),
        opt('reflex', 'Bars with reflection', 'Sloupce s odrazem'),
        opt('mirror', 'Mirrored neon', 'Zrcadlový neon'),
        opt('radial', 'Radial, spinning', 'Kruhový, otáčivý'),
        opt('graph', 'Line graph', 'Čárový graf'),
        opt('stereo', 'Stereo, left above right', 'Stereo, levý nad pravým'),
        opt('lumi', 'Luminance bars', 'Svítící sloupce'),
        opt('hires', 'High resolution', 'Vysoké rozlišení'),
        opt('demoDefaults', 'Demo: Defaults', 'Demo: Výchozí'),
        opt('fluidLeds', 'Demo: Classic LED bars', 'Demo: Klasické LED sloupce'),
        opt('fluidMirrorWave', 'Demo: Mirror wave', 'Demo: Zrcadlová vlna'),
        opt('fluidRadial', 'Demo: Radial spectrum', 'Demo: Kruhové spektrum'),
        opt('fluidBark', 'Demo: Bark scale + linear amplitude', 'Demo: Barkova stupnice + lineární amplituda'),
        opt('fluidDual', 'Demo: Dual channel combined', 'Demo: Dva kanály přes sebe'),
        opt('fluidRound', 'Demo: Round bars, coloured by level', 'Demo: Zaoblené sloupce barvené podle úrovně'),
        opt('fluidTest1', 'Demo: Reflection + mirror', 'Demo: Odraz + zrcadlení'),
        opt('fluidTest2', 'Demo: Dual LED bars', 'Demo: Dvojité LED sloupce'),
        opt('fluidTest3', 'Demo: Gradient samples', 'Demo: Ukázka přechodů'),
        opt('multi', 'Demo: Multiple instances (three in one)', 'Demo: Tři analyzátory v jednom'),
        opt('multiMain', 'Demo: Multiple – main (Bark LEDs)', 'Demo: Více – hlavní (Bark LED)'),
        opt('multiGraph', 'Demo: Multiple – stereo graph', 'Demo: Více – stereo graf'),
        opt('multiLumi', 'Demo: Multiple – luminance bars', 'Demo: Více – svítící sloupce'),
        opt('overlayLeds', 'Demo: Overlay – classic LEDs', 'Demo: Překryv – klasické LED'),
        opt('overlayMirrorWave', 'Demo: Overlay – mirror wave', 'Demo: Překryv – zrcadlová vlna'),
        opt('overlayRadialInverse', 'Demo: Overlay – radial inverse', 'Demo: Překryv – obrácený kruh'),
        opt('overlayReflex', 'Demo: Overlay – reflex bars', 'Demo: Překryv – sloupce s odrazem'),
        opt('custom', 'Own settings', 'Vlastní nastavení')
      ],
      apply: (v) => (PRESETS[v] ? Object.assign({ preset: v }, PRESETS[v]) : { preset: v })
    },
    {
      key: 'mode', type: 'select', label: L('Mode', 'Režim'),
      options: [
        opt(0, 'Discrete frequencies', 'Jednotlivé frekvence'),
        opt(1, '1/24 octave bands', 'Pásma 1/24 oktávy'),
        opt(2, '1/12 octave bands', 'Pásma 1/12 oktávy'),
        opt(3, '1/8 octave bands', 'Pásma 1/8 oktávy'),
        opt(4, '1/6 octave bands', 'Pásma 1/6 oktávy'),
        opt(5, '1/4 octave bands', 'Pásma 1/4 oktávy'),
        opt(6, '1/3 octave bands', 'Pásma 1/3 oktávy'),
        opt(7, 'Half octave bands', 'Pásma 1/2 oktávy'),
        opt(8, 'Full octave bands', 'Celooktávová pásma'),
        opt(10, 'Line / area graph', 'Čárový / plošný graf')
      ],
      apply: () => ({ preset: 'custom' })
    },
    {
      key: 'gradient', type: 'select', label: L('Colours', 'Barvy'),
      options: [
        opt('classic', 'Classic', 'Klasické'), opt('prism', 'Prism', 'Hranol'), opt('rainbow', 'Rainbow', 'Duha'),
        opt('orangered', 'Orange red', 'Oranžovočervená'), opt('steelblue', 'Steel blue', 'Ocelově modrá'),
        opt('ocean', 'Ocean', 'Oceán'), opt('fire', 'Fire', 'Oheň'), opt('neon', 'Neon', 'Neon'), opt('sunset', 'Sunset', 'Západ slunce'),
        opt('aurora', 'Aurora', 'Polární záře'), opt('phosphor', 'Phosphor', 'Fosfor'), opt('amber', 'Amber', 'Jantar'),
        opt('vu', 'VU meter', 'VU metr'), opt('accent', "ModMelo's accent colour", 'Barva zvýraznění ModMela')
      ]
    },
    {
      key: 'colorMode', type: 'select', label: L('Colouring', 'Barvení'),
      options: [opt('gradient', 'Along the gradient', 'Podle přechodu'), opt('bar-index', 'Each bar its colour', 'Každý sloupec svou barvou'), opt('bar-level', 'By the level', 'Podle úrovně')]
    },
    {
      key: 'reflex', type: 'select', label: L('Reflection', 'Odraz'),
      options: [opt('none', 'None', 'Žádný'), opt('reflex', 'Reflection', 'Odraz'), opt('mirrored', 'Mirrored', 'Zrcadlený')],
      show: (s) => !s.radial, apply: () => ({ preset: 'custom' })
    },
    {
      key: 'mirror', type: 'select', label: L('Mirror sideways', 'Zrcadlení do stran'),
      options: [opt(0, 'Off', 'Vypnuto'), opt(-1, 'To the left', 'Doleva'), opt(1, 'To the right', 'Doprava')],
      apply: () => ({ preset: 'custom' })
    },
    { key: 'ledBars', type: 'toggle', label: L('LED bars', 'LED sloupce'), show: (s) => isBars(s) && !s.radial, apply: () => ({ preset: 'custom' }) },
    { key: 'trueLeds', type: 'toggle', label: L('LEDs in real colours', 'LED ve skutečných barvách'), show: (s) => isBars(s) && s.ledBars && !s.radial },
    { key: 'lumiBars', type: 'toggle', label: L('Luminance bars', 'Svítící sloupce'), show: (s) => isBars(s) && !s.radial, apply: () => ({ preset: 'custom' }) },
    { key: 'alphaBars', type: 'toggle', label: L('Transparent bars', 'Průhledné sloupce'), show: isBars },
    { key: 'outlineBars', type: 'toggle', label: L('Outlined bars', 'Obrysové sloupce'), show: isBars },
    { key: 'roundBars', type: 'toggle', label: L('Round bars', 'Zaoblené sloupce'), show: isBars },
    { key: 'radial', type: 'toggle', label: L('Radial', 'Kruhový'), apply: () => ({ preset: 'custom' }) },
    { key: 'spinSpeed', type: 'range', label: L('Spin', 'Otáčení'), min: -5, max: 5, step: 0.5, show: (s) => s.radial },
    { key: 'barSpace', type: 'range', label: L('Space between bars', 'Mezera mezi sloupci'), min: 0, max: 0.9, step: 0.05, format: (v) => `${Math.round(v * 100)} %`, show: (s) => isBars(s) && Number(s.mode) > 0 },
    { key: 'lineWidth', type: 'range', label: L('Line width', 'Tloušťka čáry'), min: 0, max: 5, step: 0.5, show: (s) => !isBars(s) },
    { key: 'fillAlpha', type: 'range', label: L('Fill', 'Výplň'), min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)} %`, show: (s) => !isBars(s) },

    { type: 'heading', label: L('Background', 'Pozadí') },
    {
      key: 'background', type: 'select', label: L('Background', 'Pozadí'),
      options: [
        opt('none', 'None', 'Žádné'), opt('space', 'Space', 'Vesmír'), opt('sea', 'Sea at night', 'Noční moře'),
        opt('aurora', 'Northern lights', 'Polární záře'), opt('plasma', 'Plasma', 'Plasma'),
        opt('synthwave', 'Synthwave sunset', 'Synthwave západ slunce'), opt('fire', 'Fire', 'Oheň')
      ]
    },
    { key: 'bgDim', type: 'range', label: L('Darken', 'Ztmavení'), min: 0, max: 0.8, step: 0.05, format: (v) => `${Math.round(v * 100)} %`, show: (s) => s.background && s.background !== 'none' },
    { key: 'bgReact', type: 'toggle', label: L('Moves with the bass', 'Hýbe se s basy'), show: (s) => s.background && s.background !== 'none' },

    { type: 'heading', label: L('Peaks and scales', 'Špičky a stupnice') },
    { key: 'showPeaks', type: 'toggle', label: L('Peaks', 'Špičky') },
    { key: 'fadePeaks', type: 'toggle', label: L('Fading peaks', 'Mizející špičky'), show: (s) => s.showPeaks },
    { key: 'peakLine', type: 'toggle', label: L('Peak line', 'Čára špiček'), show: (s) => s.showPeaks && !isBars(s) },
    { key: 'showScaleX', type: 'toggle', label: L('Frequency scale', 'Stupnice frekvencí') },
    { key: 'noteLabels', type: 'toggle', label: L('Notes instead of frequencies', 'Noty místo frekvencí'), show: (s) => s.showScaleX },
    { key: 'showScaleY', type: 'toggle', label: L('Level scale', 'Stupnice úrovně'), show: (s) => !s.radial },
    { key: 'showBgColor', type: 'toggle', label: L("Gradient's background", 'Pozadí přechodu') },

    { type: 'heading', label: L('Analysis', 'Analýza') },
    {
      key: 'channelLayout', type: 'select', label: L('Channels', 'Kanály'),
      options: [opt('single', 'Together', 'Dohromady'), opt('dual-combined', 'Left and right overlaid', 'Levý a pravý přes sebe'), opt('dual-vertical', 'Left above right', 'Levý nad pravým'), opt('dual-horizontal', 'Left beside right', 'Levý vedle pravého')],
      apply: () => ({ preset: 'custom' })
    },
    {
      key: 'frequencyScale', type: 'select', label: L('Frequency scale', 'Frekvenční stupnice'),
      options: [opt('log', 'Logarithmic', 'Logaritmická'), opt('bark', 'Bark', 'Bark'), opt('mel', 'Mel', 'Mel'), opt('linear', 'Linear', 'Lineární')]
    },
    {
      key: 'weightingFilter', type: 'select', label: L('Weighting', 'Vážení'),
      options: [opt('', 'None', 'Žádné'), opt('A', 'A'), opt('B', 'B'), opt('C', 'C'), opt('D', 'D'), opt('468', 'ITU-R 468')]
    },
    { key: 'minFreq', type: 'range', label: L('Lowest frequency', 'Nejnižší frekvence'), min: 20, max: 200, step: 10, format: hz },
    { key: 'maxFreq', type: 'range', label: L('Highest frequency', 'Nejvyšší frekvence'), min: 4000, max: 22000, step: 1000, format: hz },
    { key: 'smoothing', type: 'range', label: L('Smoothing', 'Vyhlazení'), min: 0, max: 0.95, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
    { key: 'linearAmplitude', type: 'toggle', label: L('Linear amplitude', 'Lineární amplituda') },

    { type: 'heading', label: L('Other', 'Ostatní') },
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') },
    { key: 'showFPS', type: 'toggle', label: L('Frames per second', 'Snímky za sekundu') }
  ];
  // fields that are part of a preset: changing them makes the settings "own"
  for (const f of FIELDS) {
    if (f.key && !f.apply && f.key !== 'preset' && ['gradient', 'barSpace', 'frequencyScale', 'showScaleX', 'showPeaks', 'alphaBars', 'outlineBars'].includes(f.key)) f.apply = () => ({ preset: 'custom' });
  }

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      const el = host.root;
      el.style.background = '#000';
      const audio = host.audio;
      const accent = host.theme && host.theme.accent ? host.theme.accent : '#2f7bff';
      let ams = [];
      let multi = null;
      const make = (box, s) => {
        const am = new AudioMotionAnalyzer(box, {
          source: audio.source,
          connectSpeakers: false,
          overlay: false,
          ...options(s),
          gradient: 'classic', gradientLeft: 'classic', gradientRight: 'classic' // the plugin's own gradients exist only once registered, below
        });
        for (const [name, g] of Object.entries(GRADIENTS)) am.registerGradient(name, g);
        am.registerGradient('accent', { bgColor: host.theme && host.theme.bg ? host.theme.bg : '#0d0e12', colorStops: ['#ffffff', { color: accent, pos: 0.35 }, accent] });
        am.setOptions(options(s));
        return am;
      };
      // the multiple instances demo: the main analyzer on the left, two small ones on the right
      // (on a narrow window: above each other)
      let stopBg = () => {};
      let bgKey = '';
      const cur = Object.assign({}, DEFAULTS, host.settings);
      const energy = () => (ams[0] ? ams[0].getEnergy('bass') : 0);
      const background = (s) => {
        Object.assign(cur, s);
        if (cur.background === bgKey) return;
        stopBg();
        bgKey = cur.background;
        stopBg = startBackground(el, cur, energy);
      };
      const build = (s) => {
        for (const am of ams) am.destroy();
        ams = [];
        stopBg();
        bgKey = '';
        el.textContent = '';
        // the layers below sit in el: it must be a positioned box (keep its own positioning)
        if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
        multi = s.preset === 'multi';
        if (!multi) {
          const box = document.createElement('div');
          box.style.cssText = 'position:absolute;inset:0;z-index:1';
          el.appendChild(box);
          ams.push(make(box, s));
          background(s);
          return;
        }
        el.style.display = 'grid';
        el.style.gap = '4px';
        const wide = el.clientWidth >= el.clientHeight;
        el.style.gridTemplate = wide ? '1fr 1fr / 2fr 1fr' : '2fr 1fr 1fr / 1fr';
        const boxes = [0, 1, 2].map(() => {
          const d = document.createElement('div');
          d.style.minWidth = '0';
          d.style.minHeight = '0';
          d.style.position = 'relative';
          el.appendChild(d);
          return d;
        });
        if (wide) boxes[0].style.gridRow = '1 / span 2';
        for (const b of boxes) b.style.zIndex = '1';
        ams.push(make(boxes[0], s));
        MULTI.forEach((id, i) => ams.push(make(boxes[i + 1], Object.assign({}, s, PRESETS[id], { preset: id }))));
        background(s);
      };
      const apply = (s) => {
        s = Object.assign({}, DEFAULTS, s);
        if ((s.preset === 'multi') !== multi) {
          el.style.display = '';
          build(s);
        } else {
          ams[0].setOptions(options(s));
          // the small ones of the multiple instances demo follow the background
          if (multi) MULTI.forEach((id, i) => ams[i + 1].setOptions(options(Object.assign({}, s, PRESETS[id], { preset: id }))));
          background(s);
        }
      };
      build(Object.assign({}, DEFAULTS, host.settings));
      host.onSettings(apply);
      // a double click: full screen
      el.addEventListener('dblclick', () => (ams[0] ? (multi ? el.requestFullscreen && el.requestFullscreen() : ams[0].toggleFullscreen()) : null));
    },

    settings: FIELDS
  });
})();
