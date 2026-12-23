/* ==========================================================================
   ModMelo plugin: Chip Keyboard
   The notes of chip music on piano keyboards: every voice of a SID or an AY chip lights the
   key it plays in a colour of its own, as bright as it sounds, and leaves a trail above the
   keys that follows its exact pitch (slides and vibrato show as they are). The notes come from
   the chip's registers (host.onVoices, plugin API 3), not from the sound, so they are exact.
   Tracker modules (MOD, XM, S3M, IT…, plugin API 5): a channel is a voice, its note the one
   its pattern gave it; only the channels that have played show.
   Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });
  const opt = (value, en, cs) => ({ value, label: L(en, cs) });

  // ------------------------------------------------------------------ settings
  const DEFAULTS = {
    style: 'modern', // modern | retro | neon
    palette: 'auto', // auto | vivid | c64 | zx | pastel | accent
    layout: 'chip', // chip (a keyboard per chip) | voice (a keyboard per voice) | one
    range: 'auto', // auto | five | seven | full
    trail: 'short', // off | short | long
    boxes: true, // the voices' boxes below the keyboards
    labels: true, // octave names on the C keys
    glow: true
  };

  // Voice colours, nine of them (three chips of three voices)
  const PALETTES = {
    vivid: ['#ff4d6d', '#ffb703', '#3ddc84', '#4cc9f0', '#b388ff', '#ff8fab', '#f9f871', '#00f5d4', '#ff7b00'],
    // the C64's own colours
    c64: ['#aaff66', '#0088ff', '#eeee77', '#cc44cc', '#aaffee', '#dd8855', '#ff7777', '#00cc55', '#bbbbbb'],
    // the ZX Spectrum's bright colours
    zx: ['#ff2a2a', '#2aff2a', '#2affff', '#ffff2a', '#ff2aff', '#4a6bff', '#ffffff', '#ff9a2a', '#9a2aff'],
    pastel: ['#ffadad', '#ffd6a5', '#caffbf', '#9bf6ff', '#bdb2ff', '#ffc6ff', '#fdffb6', '#a0c4ff', '#d0f4de']
  };

  const FIELDS = [
    { type: 'heading', label: L('Look', 'Vzhled') },
    {
      key: 'style', type: 'select', label: L('Style', 'Styl'),
      options: [opt('modern', 'Modern', 'Moderní'), opt('retro', 'Retro 8-bit', 'Retro 8bit'), opt('neon', 'Neon', 'Neon')]
    },
    {
      key: 'palette', type: 'select', label: L('Voice colours', 'Barvy hlasů'),
      hint: L('By the chip: C64 colours for the SID, ZX Spectrum colours for the AY, vivid for modules', 'Podle čipu: barvy C64 pro SID, barvy ZX Spectra pro AY, výrazné pro moduly'),
      options: [
        opt('auto', 'By the chip', 'Podle čipu'), opt('vivid', 'Vivid', 'Výrazné'), opt('c64', 'Commodore 64', 'Commodore 64'),
        opt('zx', 'ZX Spectrum', 'ZX Spectrum'), opt('pastel', 'Pastel', 'Pastelové'), opt('accent', "The player's colour", 'Barva přehrávače')
      ]
    },
    {
      key: 'layout', type: 'select', label: L('Keyboards', 'Klávesnice'),
      options: [opt('chip', 'One for each chip (a module: one)', 'Jedna pro každý čip (modul: jedna)'), opt('voice', 'One for each voice (up to 8)', 'Jedna pro každý hlas (nejvýš 8)'), opt('one', 'One for all voices', 'Jedna pro všechny hlasy')]
    },
    {
      key: 'range', type: 'select', label: L('Range', 'Rozsah'),
      hint: L('By the song: grows by octaves to the notes it plays', 'Podle skladby: roste po oktávách podle not, které hraje'),
      options: [opt('auto', 'By the song', 'Podle skladby'), opt('five', '5 octaves (C2–B6)', '5 oktáv (C2–H6)'), opt('seven', '7 octaves (C1–B7)', '7 oktáv (C1–H7)'), opt('full', '9 octaves (C0–B8)', '9 oktáv (C0–H8)')]
    },
    {
      key: 'trail', type: 'select', label: L('Trails', 'Stopy'),
      hint: L('Above the keys: the notes rise as they played, at their exact pitch', 'Nad klávesami: noty stoupají, jak hrály, v přesné výšce tónu'),
      options: [opt('off', 'Off', 'Vypnuté'), opt('short', 'Short', 'Krátké'), opt('long', 'Long', 'Dlouhé')]
    },
    { type: 'heading', label: L('Show', 'Zobrazit') },
    { key: 'boxes', type: 'toggle', label: L('Voices', 'Hlasy'), hint: L('A box for each voice with its note and waveform', 'Okénko pro každý hlas s notou a vlnou') },
    { key: 'labels', type: 'toggle', label: L('Octave names', 'Názvy oktáv'), hint: L('C2, C3… under the keys', 'C2, C3… pod klávesami') },
    { key: 'glow', type: 'toggle', label: L('Glow', 'Záře') }
  ];

  const RANGES = { five: [36, 95], seven: [24, 107], full: [12, 119] };
  const TRAIL = { off: 0, short: 2.5, long: 7 };
  const NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
  const WHITE = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6]; // index of a white key in its octave
  const BLACK_AT = { 1: 0.93, 3: 2.07, 6: 3.9, 8: 5, 10: 6.1 }; // a black key's centre, in white keys
  const isBlack = (n) => WHITE[((n % 12) + 12) % 12] < 0;
  const noteName = (n) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

  const STYLES = {
    modern: { bg: null, white: '#e7eaf0', whiteEdge: '#b9bfcc', black: '#1b1e25', blackTop: '#2b2f39', gap: 1, radius: 3, font: '600 11px system-ui, sans-serif', text: null, box: null, boxLine: null },
    retro: { bg: '#000000', white: '#ffffff', whiteEdge: '#000000', black: '#000000', blackTop: '#000000', gap: 2, radius: 0, font: 'bold 12px ui-monospace, Menlo, monospace', text: '#c8c8ff', box: '#000000', boxLine: '#bbbbbb', upper: true },
    neon: { bg: '#04040a', white: '#10121f', whiteEdge: '#3b4272', black: '#04040a', blackTop: '#2c3258', gap: 1, radius: 2, font: '600 11px system-ui, sans-serif', text: '#8a90b8', box: '#0b0c16', boxLine: '#2a2e48', outline: true }
  };

  // '#rrggbb' + alpha -> rgba()
  function rgba(hex, a) {
    const h = hex.replace('#', '');
    const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
  }
  // the accent in nine shades for the 'accent' palette
  function shades(hex) {
    const h = hex.replace('#', '');
    const v = parseInt(h, 16);
    const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    return [1, 0.75, 1.25, 0.6, 1.45, 0.85, 1.15, 0.5, 1.35].map((k) => {
      const f = (c) => Math.max(0, Math.min(255, Math.round(k > 1 ? c + (255 - c) * (k - 1) : c * k)));
      return `#${[f(r), f(g), f(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    });
  }

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      let S = Object.assign({}, DEFAULTS, host.settings);
      const theme = host.theme || {};
      const root = host.root;
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
      root.appendChild(canvas);
      const ctx = canvas.getContext('2d');

      let frame = null; // the last voices from the player
      let gen = -1; // the song they belong to
      let lo = 36, hi = 95; // the range shown (auto)
      const hist = []; // per voice: [{ t, n (exact note), a (level) }], oldest first
      // the voices shown: all of a chip; of a module the channels that have played a note
      const shown = () => (frame ? frame.voices.map((v, i) => (frame.kind !== 'mod' || v.used ? i : -1)).filter((i) => i >= 0) : []);
      let clock = 0; // time of the trails: stands while the music is paused
      let lastNow = performance.now();
      // the trails' time goes on at each frame drawn and each frame of voices that comes
      const tick = () => {
        const now = performance.now();
        if (!(frame && frame.paused)) clock += Math.min(0.25, (now - lastNow) / 1000);
        lastNow = now;
      };
      let W = 0, H = 0, dpr = 1;
      const noVoices = typeof host.onVoices !== 'function';

      if (!noVoices) {
        host.onVoices((f) => {
          if (f && f.gen !== gen) {
            gen = f.gen;
            hist.length = 0;
            lo = 36;
            hi = 95;
          }
          tick();
          frame = f;
          if (!f) return;
          // the trails get the moment the frame came
          f.voices.forEach((v, i) => {
            const h = (hist[i] ||= []);
            const on = v.note != null && !v.noise && v.level > 0.02;
            const pt = { t: clock, n: on ? v.note : null, a: on ? v.level : 0 };
            // frames that come together (a busy moment): the later one stands for that moment
            if (h.length && clock - h[h.length - 1].t < 0.012) h[h.length - 1] = pt;
            else h.push(pt);
            const keep = TRAIL.long + 0.5;
            while (h.length && h[0].t < clock - keep) h.shift();
            // the range by the song: whole octaves around what plays
            if (on && S.range === 'auto') {
              const n = Math.round(v.note);
              if (n < lo && n >= 12) lo = Math.floor(n / 12) * 12;
              if (n > hi && n <= 119) hi = Math.floor(n / 12) * 12 + 11;
            }
          });
        });
      }
      host.onSettings((s) => {
        S = Object.assign({}, DEFAULTS, s);
      });

      const resize = () => {
        dpr = Math.min(2, window.devicePixelRatio || 1);
        W = root.clientWidth;
        H = root.clientHeight;
        canvas.width = Math.max(1, Math.round(W * dpr));
        canvas.height = Math.max(1, Math.round(H * dpr));
      };
      new ResizeObserver(resize).observe(root);
      resize();

      const colours = () => {
        let p = S.palette;
        if (p === 'accent') return shades(theme.accent || '#2f7bff');
        if (p === 'auto') p = frame && frame.kind === 'ay' ? 'zx' : frame && frame.kind === 'sid' ? 'c64' : 'vivid';
        return PALETTES[p] || PALETTES.vivid;
      };
      const range = () => (S.range === 'auto' ? [lo, hi] : RANGES[S.range] || RANGES.five);

      // ---- one keyboard: its keys from lo to hi in the box (x, y, w, h), voices lit on it
      function keyboard(x, y, w, h, voices, st, cols, [klo, khi]) {
        const whites = [];
        for (let n = klo; n <= khi; n++) if (!isBlack(n)) whites.push(n);
        const kw = w / whites.length;
        const whiteX = (n) => (Math.floor(n / 12) - Math.floor(klo / 12)) * 7 + WHITE[n % 12] - WHITE[klo % 12];
        // the x of an exact pitch (fractions between keys): for the trails
        const pitchX = (note) => {
          const n = Math.max(klo, Math.min(khi + 0.99, note));
          const k = Math.floor(n);
          const f = n - k;
          const cx = (m) => (isBlack(m) ? x + (Math.floor(m / 12) * 7 - Math.floor(klo / 12) * 7 + BLACK_AT[m % 12] - WHITE[klo % 12]) * kw : x + (whiteX(m) + 0.5) * kw);
          return cx(k) + (cx(Math.min(k + 1, khi)) - cx(k)) * f;
        };
        // which voices sound on each key
        const lit = new Map();
        for (const v of voices) {
          const s = frame && frame.voices[v];
          if (!s || s.note == null || s.noise || s.level <= 0.02) continue;
          const n = Math.max(klo, Math.min(khi, Math.round(s.note)));
          if (!lit.has(n)) lit.set(n, []);
          lit.get(n).push({ c: cols[v % cols.length], a: s.level });
        }
        const r = Math.min(st.radius, kw / 4);
        const fillKey = (kx, ky, kwid, kh, base, list) => {
          ctx.fillStyle = base;
          roundRect(kx, ky, kwid, kh, r);
          ctx.fill();
          if (!list) return;
          // more voices on one key: side by side
          const part = kwid / list.length;
          list.forEach((o, i) => {
            ctx.save();
            if (S.glow && !st.upper) {
              ctx.shadowColor = o.c;
              ctx.shadowBlur = (st.outline ? 18 : 10) * o.a;
            }
            ctx.fillStyle = rgba(o.c, 0.35 + 0.65 * o.a);
            roundRect(kx + part * i, ky, part, kh, i === 0 || i === list.length - 1 ? r : 0);
            ctx.fill();
            ctx.restore();
          });
        };
        // white keys
        for (const n of whites) {
          const kx = x + whiteX(n) * kw;
          fillKey(kx + st.gap / 2, y, kw - st.gap, h, st.white, lit.get(n));
          if (st.outline) {
            ctx.strokeStyle = st.whiteEdge;
            ctx.lineWidth = 1;
            roundRect(kx + st.gap / 2 + 0.5, y + 0.5, kw - st.gap - 1, h - 1, r);
            ctx.stroke();
          }
          if (S.labels && n % 12 === 0 && kw >= 9 && h > 26) {
            ctx.fillStyle = lit.get(n) ? '#000' : st.outline ? st.text : 'rgba(0,0,0,.45)';
            ctx.font = `${Math.min(11, Math.max(8, kw * 0.6)) | 0}px ${st.upper ? 'ui-monospace, Menlo, monospace' : 'system-ui, sans-serif'}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`C${n / 12 - 1}`, kx + kw / 2, y + h - 3);
          }
        }
        // black keys
        const bw = kw * 0.62;
        const bh = h * 0.62;
        for (let n = klo; n <= khi; n++) {
          if (!isBlack(n)) continue;
          const cx = x + (Math.floor(n / 12) * 7 - Math.floor(klo / 12) * 7 + BLACK_AT[n % 12] - WHITE[klo % 12]) * kw;
          const list = lit.get(n);
          fillKey(cx - bw / 2, y, bw, bh, st.black, list);
          if (!list && !st.outline && st.blackTop !== st.black) {
            ctx.fillStyle = st.blackTop;
            ctx.fillRect(cx - bw / 2 + 2, y, bw - 4, bh * 0.82);
          }
          if (st.outline) {
            ctx.strokeStyle = st.blackTop;
            ctx.lineWidth = 1;
            roundRect(cx - bw / 2 + 0.5, y + 0.5, bw - 1, bh - 1, r);
            ctx.stroke();
          }
        }
        return { pitchX, kw };
      }

      // ---- the trails above a keyboard: the voices' pitch over time, rising. Each moment is a
      // bar at its exact pitch, so a held note is a column, an arpeggio its notes side by side
      // and a vibrato or a slide fine steps
      function trails(x, y, w, h, voices, cols, kb, st) {
        const span = TRAIL[S.trail] || 0;
        if (!span || h < 8) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        const lw = Math.max(2, kb.kw * 0.55);
        const glow = S.glow && !st.upper;
        for (const v of voices) {
          const pts = hist[v];
          if (!pts || pts.length < 2) continue;
          const c = cols[v % cols.length];
          // the halos first (the glow), then the bars; edges on whole device pixels, so that
          // the bars of one voice meet without seams
          const snap = (v) => Math.round(v * dpr) / dpr;
          for (const pass of glow ? [0, 1] : [1]) {
            for (let i = 0; i + 1 < pts.length; i++) {
              const a = pts[i];
              if (a.n == null) continue;
              // from this moment (higher: older) down to the next one
              const y0 = snap(y + h - ((clock - a.t) / span) * h);
              const y1 = snap(y + h - ((clock - pts[i + 1].t) / span) * h);
              if (y1 < y || y1 <= y0) continue;
              const age = (clock - a.t) / span;
              const alpha = Math.max(0, (0.3 + 0.7 * a.a) * (1 - age * 0.85));
              const cx = kb.pitchX(a.n);
              if (pass === 0) {
                ctx.fillStyle = rgba(c, alpha * 0.16);
                ctx.fillRect(snap(cx - lw), y0, snap(lw * 2), y1 - y0);
              } else {
                ctx.fillStyle = rgba(c, alpha);
                ctx.fillRect(snap(cx - lw / 2), y0, snap(lw), y1 - y0);
              }
            }
          }
          // where it is now: a bright point at the keys
          const last = pts[pts.length - 1];
          if (last.n != null && last.a > 0) {
            ctx.fillStyle = rgba(c, 0.5 + 0.5 * last.a);
            if (glow) {
              ctx.shadowColor = c;
              ctx.shadowBlur = 10;
            }
            ctx.beginPath();
            if (st.upper) ctx.rect(kb.pitchX(last.n) - lw / 2, y + h - lw * 0.6, lw, lw * 0.6);
            else ctx.arc(kb.pitchX(last.n), y + h - 1, lw * 0.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;
          }
        }
        ctx.restore();
      }

      // ---- the voices' boxes: number, note, waveform; lit while the voice sounds
      function boxes(x, y, w, h, st, cols, fg) {
        const vs = frame ? frame.voices : [];
        const ids = shown();
        if (!ids.length) return;
        const chips = frame.chips || 1;
        const per = Math.ceil(ids.length / chips);
        const gapChip = 14;
        const cw = (w - gapChip * (chips - 1)) / chips;
        const label = h > 40 ? 14 : 0;
        ctx.textBaseline = 'middle';
        for (let c = 0; c < chips; c++) {
          const cx = x + c * (cw + gapChip);
          if (label) {
            ctx.fillStyle = fg;
            ctx.font = st.font;
            ctx.textAlign = 'center';
            const name = frame.kind === 'mod' ? frame.models[0] || 'Module' : `${frame.kind === 'ay' ? (frame.models[c] || 'AY') : 'SID'} ${chips > 1 ? c + 1 : ''}`.trim();
            const model = frame.kind === 'sid' && frame.models[c] ? ` · ${frame.models[c]}` : '';
            const t = name + model;
            ctx.fillText(st.upper ? t.toUpperCase() : t, cx + cw / 2, y + 6);
          }
          const bw = cw / per;
          for (let i = 0; i < per; i++) {
            const vi = ids[c * per + i];
            const v = vs[vi];
            if (!v) continue;
            const bx = cx + i * bw + 2;
            const by = y + label;
            const bh = h - label;
            const col = cols[vi % cols.length];
            const sounds = v.level > 0.02;
            ctx.save();
            ctx.fillStyle = st.box || rgba(theme.panel || '#14161b', 1);
            ctx.strokeStyle = sounds ? col : st.boxLine || theme.line2 || '#30343e';
            ctx.lineWidth = st.upper ? 2 : 1;
            if (sounds && S.glow && !st.upper) {
              ctx.shadowColor = col;
              ctx.shadowBlur = 10 * v.level;
            }
            roundRect(bx, by, bw - 4, bh, st.upper ? 0 : 6);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
            // its level as a bar along the bottom
            ctx.fillStyle = rgba(col, v.muted ? 0.2 : 0.85);
            ctx.fillRect(bx + 3, by + bh - 4, Math.max(0, (bw - 10) * v.level), 2);
            const note = v.muted ? '—' : v.noise ? (st.upper ? 'NOISE' : 'noise') : v.note != null && sounds ? noteName(Math.round(v.note)) : '···';
            const text = (bw < 46 ? [note] : [String(vi + 1), note, bw > 110 && !v.noise ? v.wave || '' : '']).filter(Boolean).join('  ');
            ctx.fillStyle = sounds ? col : fg;
            ctx.globalAlpha = v.muted ? 0.4 : 1;
            ctx.font = st.font;
            ctx.textAlign = 'center';
            // a long instrument name: cut to the box
            let t = st.upper ? text.toUpperCase() : text;
            const room = bw - 14;
            if (ctx.measureText(t).width > room) {
              while (t.length > 1 && ctx.measureText(`${t}…`).width > room) t = t.slice(0, -1);
              t = `${t.trimEnd()}…`;
            }
            ctx.fillText(t, bx + (bw - 4) / 2, by + (bh - 3) / 2);
            ctx.globalAlpha = 1;
          }
        }
      }

      function roundRect(x, y, w, h, r) {
        ctx.beginPath();
        if (r > 0 && ctx.roundRect) ctx.roundRect(x, y, w, h, [0, 0, r, r]);
        else ctx.rect(x, y, w, h);
      }

      // ---- the groups of voices, each with its keyboard
      function groups() {
        const ids = shown();
        const chips = (frame && frame.chips) || 1;
        if (!ids.length) return [{ voices: [] }];
        // a keyboard per voice up to 8 of them; more share one
        if (S.layout === 'voice' && ids.length <= 8) return ids.map((i) => ({ voices: [i] }));
        if (S.layout !== 'chip' || chips < 2) return [{ voices: ids }];
        const per = Math.ceil(frame.voices.length / chips);
        return Array.from({ length: chips }, (_, c) => ({ voices: ids.filter((i) => Math.floor(i / per) === c) }));
      }

      function draw() {
        tick();
        const st = STYLES[S.style] || STYLES.modern;
        const cols = colours();
        const fg = st.text || theme.text3 || '#6b7080';
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = st.bg || theme.bg || '#0d0e12';
        ctx.fillRect(0, 0, W, H);

        const pad = Math.max(6, Math.min(16, W * 0.02));
        const boxH = S.boxes && shown().length ? Math.min(58, Math.max(30, H * 0.14)) : 0;
        const areaH = H - pad * 2 - (boxH ? boxH + pad : 0);
        const gs = groups();
        const gGap = gs.length > 1 ? Math.max(6, pad * 0.8) : 0;
        const gh = (areaH - gGap * (gs.length - 1)) / gs.length;
        const rng = range();
        let whites = 0;
        for (let n = rng[0]; n <= rng[1]; n++) if (!isBlack(n)) whites++;
        const w = W - pad * 2;
        // keys about five times as tall as wide, the rest for the trails
        const span = TRAIL[S.trail] || 0;
        const keyH = Math.max(20, Math.min(gh * (span ? 0.5 : 1), (w / whites) * 5.2, 150));
        gs.forEach((g, i) => {
          const gy = pad + i * (gh + gGap);
          const ky = gy + gh - keyH;
          const kb = keyboard(pad, ky, w, keyH, g.voices, st, cols, rng);
          if (span) trails(pad, gy, w, ky - gy - 2, g.voices, cols, kb, st);
          // a line under the trails, as on a stage
          if (span && ky - gy > 8) {
            ctx.fillStyle = st.upper ? '#888' : rgba(theme.line2 || '#30343e', 1);
            ctx.fillRect(pad, ky - 2, w, st.upper ? 2 : 1);
          }
        });
        if (boxH) boxes(pad, H - pad - boxH, w, boxH, st, cols, fg);

        // nothing to show: say what it is for
        if (noVoices || !frame || !frame.voices.length) {
          const msg = noVoices
            ? host.t(L('This plugin needs a newer ModMelo.', 'Tento plugin potřebuje novější ModMelo.'))
            : host.t(L('Play SID or AY music (C64, ZX Spectrum, Amstrad CPC, Atari ST…) or a tracker module (MOD, XM, S3M, IT): its notes light up here.', 'Pusťte hudbu pro SID nebo AY (C64, ZX Spectrum, Amstrad CPC, Atari ST…) nebo modul z trackeru (MOD, XM, S3M, IT): její noty se tu rozsvítí.'));
          ctx.fillStyle = st.text || theme.text2 || '#a3a8b4';
          ctx.font = st.font;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const ty = Math.max(pad + 14, pad + (gh - keyH) / 2);
          wrap(st.upper ? msg.toUpperCase() : msg, W / 2, ty, W - pad * 4, 16);
        }
        requestAnimationFrame(draw);
      }

      function wrap(text, x, y, max, lh) {
        const words = text.split(' ');
        const lines = [];
        let line = '';
        for (const w of words) {
          const t = line ? `${line} ${w}` : w;
          if (ctx.measureText(t).width > max && line) {
            lines.push(line);
            line = w;
          } else line = t;
        }
        if (line) lines.push(line);
        lines.forEach((l, i) => ctx.fillText(l, x, y + (i - (lines.length - 1) / 2) * lh));
      }

      requestAnimationFrame(draw);
      // a double click: full screen
      root.addEventListener('dblclick', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      });
    },

    settings: FIELDS
  });
})();
