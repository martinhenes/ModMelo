/* Automotive Fullscreen (up to 1.7 Horizon Drive) – a panoramic car display for ModMelo's full
   screen, by UseNameXpired (MIT licence).
   The title, its cover, the spectrum and the time line on the display of a car,
   with its controls below. Canvas 2D for what is seen, real (clear) buttons over it for what is
   pressed. */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const FONT = 'system-ui, sans-serif';

  // The four colours of the display: also its variants, so the demo mode goes through them
  const COLOURS = {
    ice: { glow: '#4fd8ff', name: L('Ice blue', 'Ledově modrá') },
    amber: { glow: '#ff9a4d', name: L('Amber', 'Jantarová') },
    green: { glow: '#8dff7a', name: L('Green', 'Zelená') },
    pink: { glow: '#ff6fb5', name: L('Pink', 'Růžová') }
  };
  const colour = (v) => (COLOURS[v] ? { variant: v, glow: COLOURS[v].glow } : { variant: v });

  const TEXT = {
    none: L('No music', 'Nic nehraje'),
    seat: L('SEAT', 'SEDADLO'),
    fan: L('FAN', 'VĚTRÁK'),
    colour: L('Colour', 'Barva'),
    spectrum: L('Spectrum', 'Spektrum'),
    pulse: L('Bass pulse', 'Pulz basů'),
    car: L('Car controls', 'Ovládání auta'),
    dim: L('Background', 'Pozadí'),
    on: L('On', 'Zap.'),
    off: L('Off', 'Vyp.'),
    prev: L('Previous song', 'Předchozí skladba'),
    play: L('Play or pause', 'Přehrát nebo pozastavit'),
    next: L('Next song', 'Další skladba'),
    options: L('Display options', 'Volby displeje'),
    cooler: L('Cooler', 'Chladněji'),
    warmer: L('Warmer', 'Tepleji'),
    left: L('left', 'vlevo'),
    right: L('right', 'vpravo'),
    seatHeat: L('Seat heating', 'Vyhřívání sedadla'),
    fanSpeed: L('Fan speed', 'Rychlost větráku')
  };

  // ------------------------------------------------------------------ where things are
  // Three arrangements of the same display, each in units of its own. y counts from the top of
  // the block with the music; the bar of the car is at the bottom of the window.
  // art: middle and size; ctl: the three buttons (middle, y, radius, distance)
  const WIDE = {
    w: 1200, h: 450, bar: 90,
    art: [210, 225, 300], x: 420, tw: 740, title: [150, 40], artist: [192, 26],
    spec: [320, 90], line: 360, times: [405, 22], ctl: [790, 415, 28, 80], gear: [1165, 32],
    // the bar: its height, the line of its texts, and where on it each thing is
    box: 78, temp: [47, 120, 1080], seat: [47, 310, 890], fan: [47, 450], clock: [47, 600]
  };
  const TALL = {
    w: 640, h: 900, bar: 154,
    art: [320, 270, 440], x: 50, tw: 540, title: [570, 40], artist: [612, 26],
    spec: [745, 100], line: 780, times: [826, 24], ctl: [320, 850, 34, 96], gear: [598, 32],
    box: 142, temp: [52, 120, 520], seat: [112, 95, 545], fan: [112, 250], clock: [112, 400]
  };
  const MINI = {
    w: 720, h: 300, bar: 0,
    art: [140, 150, 220], x: 280, tw: 400, title: [82, 36], artist: [114, 24],
    spec: [184, 56], line: 200, times: [246, 24], ctl: [480, 248, 28, 72], gear: [690, 32]
  };

  function layout(w, h, s, open, tools) {
    const mini = w < 430 && h < 300;
    const base = mini ? MINI : w / h < 1.1 ? TALL : WIDE;
    const bar = s.car && !mini ? base.bar : 0;
    // the options stand beside the wide display and lie over the others
    const side = open && base === WIDE;
    const W = side ? 1440 : base.w;
    const high = base === WIDE ? 540 : base.h + bar;
    const k = Math.min(w / W, h / high);
    const H = h / k;
    const x0 = (w / k - W) / 2;
    const y0 = base === WIDE ? (H - 540) / 2 : (H - bar - base.h) / 2;
    // in a panel the player shows its own buttons in this corner (while the mouse moves): the
    // gear is under them, and the title leaves it room
    let gy = y0 + base.gear[1];
    if (tools) gy = clamp(64 / k, gy, y0 + (base === MINI ? 100 : 105));
    const low = gy - y0 > 70;
    const panelH = 430;
    const roof = side ? Math.max(8, H - bar - panelH - 8) : Math.max(8, H - panelH - 8);
    return {
      ...base, k, H, x0, y0, W, side, mini, bar, gy,
      titleW: low && base !== TALL ? base.tw - 50 : base.tw,
      gx: x0 + base.gear[0],
      px: side ? x0 + 1210 : x0 + base.w - 230 - (mini ? 40 : 0),
      py: Math.min(side ? y0 + 10 + (gy - y0 - base.gear[1]) : gy + 30, roof),
      panelK: Math.min(1, (H - 16) / panelH),
      // the bar goes from edge to edge of the display, the things on it spread out with it
      barY: H - bar + (bar ? bar - base.box - 4 : 0),
      bw: W
    };
  }

  function view(host) {
    const T = (key) => host.t(TEXT[key]);
    const root = host.root;
    root.style.background = '#000';
    root.style.overflow = 'hidden';
    const style = document.createElement('style');
    style.textContent = `
      .hd-back, .hd-face { position: absolute; display: block; pointer-events: none; }
      .hd-face { inset: 0; width: 100%; height: 100%; }
      .hd-btn { position: absolute; box-sizing: border-box; margin: 0; padding: 0; border: 0; background: none;
        -webkit-appearance: none; appearance: none; border-radius: 12px; cursor: pointer; outline: none;
        touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
      .hd-btn.round { border-radius: 50%; }
      .hd-btn[hidden] { display: none; }
      @media (hover: hover) { .hd-btn:hover { background: rgba(255, 255, 255, .08); } }
      .hd-btn:active { background: rgba(255, 255, 255, .18); }
      .hd-btn:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }`;
    root.appendChild(style);
    const back = document.createElement('canvas'); // the art, enlarged and blurred
    back.className = 'hd-back';
    const canvas = document.createElement('canvas');
    canvas.className = 'hd-face';
    root.append(back, canvas);
    const ctx = canvas.getContext('2d');

    // ---------------------------------------------------------------- the music
    const { context, source } = host.audio;
    const analyser = context.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.8;
    source.connect(analyser);
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const hz = context.sampleRate / analyser.fftSize;
    const bassBins = Math.max(1, Math.round(150 / hz));
    const BARS = 48;
    // where each bar begins and ends, in bins: a logarithmic scale up to 0.7 of the range
    const edges = Array.from({ length: BARS + 1 }, (_, i) => 2 * Math.pow(bins.length * 0.35, (i + 1) / (BARS + 1)));
    const at = (x) => {
      const i = Math.floor(x);
      return bins[i] + (bins[Math.min(i + 1, bins.length - 1)] - bins[i]) * (x - i);
    };
    function barLevel(i) {
      let v = Math.max(at(edges[i]), at((edges[i] + edges[i + 1]) / 2)); // between bins in the bass
      for (let b = Math.ceil(edges[i]); b < edges[i + 1]; b++) v = Math.max(v, bins[b]);
      return v / 255;
    }

    // ---------------------------------------------------------------- the song and its time
    // The player says which song plays and where in it it is (track.position), when the song
    // changes, stops or is moved; in between the time is counted here.
    let dirty = true;       // something changed: draw, also when nothing moves
    let track = null;
    let from = null;        // the time in the song at `since`, null when not known
    let since = 0;
    const playing = () => !!(track && track.playing);
    const now = () => performance.now() / 1000;
    const total = () => (track && track.duration > 0 && isFinite(track.duration) ? track.duration : 0);
    function elapsed() {
      if (from === null) return null;
      const t = from + (playing() ? now() - since : 0);
      return total() ? Math.min(t, total()) : t;
    }
    host.onTrack((next) => {
      track = next;
      from = next && Number.isFinite(next.position) ? next.position : null;
      since = now();
      dirty = true;
    });

    // The player's own shortcuts, which this page passes on to it: that is how the buttons play
    // and change the song
    const press = (key, ctrlKey = false) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));

    // ---------------------------------------------------------------- settings, options
    let s = host.settings;
    let open = false; // the options, of this window only
    host.onSettings((next) => { s = next; relayout(); });
    const set = (patch) => host.set(patch);
    const flip = (key) => () => set({ [key]: !s[key] });
    const onOff = (key) => () => T(s[key] ? 'on' : 'off');
    const ids = Object.keys(COLOURS);
    const rows = [
      ['colour', () => set(colour(ids[(ids.findIndex((c) => COLOURS[c].glow === s.glow) + 1) % ids.length])), null],
      ['spectrum', flip('spectrum'), onOff('spectrum')],
      ['pulse', flip('pulse'), onOff('pulse')],
      ['car', flip('car'), onOff('car')],
      ['dim', () => set({ dim: s.dim >= 85 ? 25 : s.dim + 15 }), () => s.dim + ' %']
    ];

    // ---------------------------------------------------------------- the buttons
    // Clear buttons over what is drawn: a quick second click on one is a click (elsewhere two
    // clicks are the player's full screen), and they work from the keyboard. place(l) gives the
    // middle and the size in units of the layout, or null when there is none.
    const buttons = [];
    function button(label, run, place, round = false) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = round ? 'hd-btn round' : 'hd-btn';
      el.title = label;
      el.setAttribute('aria-label', label);
      el.addEventListener('click', (e) => {
        run();
        if (e.detail) el.blur(); // the next key is for the player, not for this button
      });
      el.addEventListener('keydown', (e) => { if (e.key === ' ') e.stopPropagation(); });
      root.appendChild(el);
      buttons.push({ el, place });
    }
    const rowY = (l, what) => l[what][0] - 8; // the middle of a line of texts on the bar
    const spread = (l, x) => l.x0 + (x * l.bw) / l.w; // a place on the bar
    for (const [i, key, run] of [[-1, 'prev', () => press('ArrowLeft', true)], [0, 'play', () => press(' ')], [1, 'next', () => press('ArrowRight', true)]]) {
      button(T(key), run, (l) => [l.x0 + l.ctl[0] + i * l.ctl[3], l.y0 + l.ctl[1], l.ctl[2] * 2 + 8], true);
    }
    ['left', 'right'].forEach((key, side) => {
      for (const [sign, name] of [[-1, 'cooler'], [1, 'warmer']]) {
        button(`${T(name)} (${T(key)})`, () => set({ [key]: clamp(s[key] + sign * 0.5, 16, 28) }),
          (l) => l.bar && [spread(l, l.temp[side + 1]) + sign * 80, l.barY + rowY(l, 'temp'), 60]);
      }
    });
    ['seatL', 'seatR'].forEach((key, side) => {
      button(`${T('seatHeat')} (${T(side ? 'right' : 'left')})`, () => set({ [key]: (s[key] + 1) % 4 }),
        (l) => l.bar && [spread(l, l.seat[side + 1]), l.barY + rowY(l, 'seat'), 110, 60]);
    });
    button(T('fanSpeed'), () => set({ fan: (s.fan + 1) % 6 }), (l) => l.bar && [spread(l, l.fan[1]), l.barY + rowY(l, 'fan'), 130, 60]);
    rows.forEach(([key, run], i) => {
      button(T(key), run, (l) => open && [l.px + 110 * l.panelK, l.py + (61 + i * 82) * l.panelK, 200 * l.panelK, 78 * l.panelK]);
    });
    button(T('options'), () => { open = !open; relayout(); }, (l) => [l.gx, l.gy, 56], true);

    // ---------------------------------------------------------------- the size
    let tools = true; // a panel of the player, with buttons of its own over the corner
    try { tools = !window.parent.opener; } catch { /* not to be known */ }
    let l = null;
    let scale = 1;
    function relayout() {
      const w = root.clientWidth;
      const h = root.clientHeight;
      if (!w || !h) return;
      // sharp on high-density screens, but never more than 8 million pixels
      scale = Math.min(window.devicePixelRatio || 1, Math.sqrt(8e6 / (w * h)));
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      l = layout(w, h, s, open, tools);
      const big = Math.max(w, h) * 1.2;
      back.style.cssText = `width:${big}px;height:${big}px;left:${(w - big) / 2}px;top:${(h - big) / 2}px;opacity:${s.dim / 100}`;
      for (const b of buttons) {
        const r = b.place(l);
        b.el.hidden = !r;
        if (!r) continue;
        const [x, y, bw, bh = bw] = r;
        Object.assign(b.el.style, { left: `${(x - bw / 2) * l.k}px`, top: `${(y - bh / 2) * l.k}px`, width: `${bw * l.k}px`, height: `${bh * l.k}px` });
      }
      dirty = true;
    }
    // a canvas of a new size is empty: drawn at once, so it does not blink while a window is dragged
    new ResizeObserver(() => { relayout(); paint(); }).observe(root);

    // ---------------------------------------------------------------- the art
    // The picture the player shows for the song (track.cover). An older ModMelo gives none: then,
    // and when nothing plays, one is painted from the title.
    const art = document.createElement('canvas');
    art.width = art.height = 600;
    back.width = back.height = 150;
    let artKey;
    function paintArt(text) {
      const g = art.getContext('2d');
      g.setTransform(2, 0, 0, 2, 0, 0);
      let n = 7;
      for (const c of text) n = (n * 31 + c.charCodeAt(0)) >>> 0;
      const rnd = () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
      const hue = rnd() * 360;
      g.fillStyle = `hsl(${hue}, 60%, 30%)`;
      g.fillRect(0, 0, 300, 300);
      for (let i = 0; i < 9; i++) {
        g.fillStyle = `hsla(${hue + rnd() * 140}, 80%, 60%, 0.6)`;
        g.beginPath();
        g.arc(rnd() * 300, rnd() * 300, 30 + rnd() * 90, 0, Math.PI * 2);
        g.fill();
      }
      blurArt();
    }
    function pickArt(name) {
      const cover = track && track.cover;
      if (cover === null) return; // on its way: the last one stays for that moment
      const key = cover ? cover : `paint:${name}`;
      if (key === artKey) return;
      artKey = key;
      if (!cover) return paintArt(name);
      const img = new Image();
      img.onload = () => {
        if (artKey !== key) return; // another song meanwhile
        const g = art.getContext('2d');
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, art.width, art.height);
        blurArt();
        dirty = true;
      };
      img.onerror = () => { if (artKey === key) { paintArt(name); dirty = true; } };
      img.src = cover;
    }
    // Blurred once a song, by hand: a canvas in WebKit (macOS, iOS) has no filter, and elsewhere
    // a blur of the whole window in each frame is slow. Three box blurs are as good as a gaussian.
    function blurArt() {
      const N = back.width;
      const g = back.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(art, 0, 0, N, N);
      const img = g.getImageData(0, 0, N, N);
      let a = Float32Array.from(img.data);
      let b = new Float32Array(a.length);
      const pass = (r, step, line) => {
        for (let j = 0; j < N; j++) {
          for (let c = 0; c < 3; c++) {
            const o = j * line + c;
            const px = (i) => a[o + clamp(i, 0, N - 1) * step];
            let sum = 0;
            for (let i = -r; i <= r; i++) sum += px(i);
            for (let i = 0; i < N; i++) {
              b[o + i * step] = sum / (2 * r + 1);
              sum += px(i + r + 1) - px(i - r);
            }
          }
        }
        [a, b] = [b, a];
      };
      for (const r of [3, 4, 4]) {
        pass(r, 4, N * 4);
        pass(r, N * 4, 4);
      }
      for (let i = 0; i < a.length; i++) if (i % 4 < 3) img.data[i] = a[i] + 0.5;
      g.putImageData(img, 0, 0);
    }

    // ---------------------------------------------------------------- drawing
    function text(str, x, y, size, color, align = 'left', weight = '') {
      ctx.font = `${weight} ${size}px ${FONT}`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(str, x, y);
    }
    // a sign in the middle of its button: by what is drawn, as each font places it elsewhere
    function sign(str, x, y, size, color) {
      ctx.font = ` ${size}px ${FONT}`;
      ctx.textAlign = 'left';
      const m = ctx.measureText(str);
      text(str, x + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2, size, color);
    }
    // a long title: smaller letters first, then cut with …, never squeezed
    const fits = new Map();
    function line(str, x, y, size, width, color, weight = '') {
      const key = [str, size, Math.round(width), weight].join('|');
      let f = fits.get(key);
      if (!f) {
        const wide = (t, z) => { ctx.font = `${weight} ${z}px ${FONT}`; return ctx.measureText(t).width; };
        const z = clamp((size * width) / Math.max(1, wide(str, size)), size * 0.7, size);
        let t = str;
        if (wide(t, z) > width + 0.5) {
          const all = [...str];
          let a = 0, b = all.length;
          while (a < b) {
            const m = (a + b + 1) >> 1;
            if (wide(all.slice(0, m).join('').trimEnd() + '…', z) <= width) a = m;
            else b = m - 1;
          }
          t = all.slice(0, a).join('').trimEnd() + '…';
        }
        if (fits.size > 40) fits.clear();
        fits.set(key, (f = [t, z]));
      }
      text(f[0], x, y, f[1], color, 'left', weight);
    }
    function box(x, y, w, h, r, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
      else {
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
      }
      ctx.fill();
    }
    const time = (t) => {
      const h = Math.floor(t / 3600);
      const m = Math.floor(t / 60) % 60;
      const sec = String(Math.floor(t % 60)).padStart(2, '0');
      return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
    };
    const clock = new Intl.DateTimeFormat(host.lang || undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const degrees = new Intl.NumberFormat(host.lang || undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

    function drawControls() {
      const [mid, cy, r, step] = l.ctl;
      const y = l.y0 + cy;
      const z = r / 28; // the signs grow with the circles
      ctx.strokeStyle = ctx.fillStyle = '#fff';
      ctx.lineWidth = 2;
      const tri = (x, dir) => {
        ctx.beginPath();
        ctx.moveTo(x - 7 * dir * z, y - 10 * z);
        ctx.lineTo(x + 7 * dir * z, y);
        ctx.lineTo(x - 7 * dir * z, y + 10 * z);
        ctx.fill();
      };
      for (const i of [-1, 0, 1]) {
        const x = l.x0 + mid + i * step;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        if (i) { tri(x + (i * 7 / 3 - 7) * z, i); tri(x + (i * 7 / 3 + 7) * z, i); } // by their weight, not by their edges
        else if (playing()) {
          ctx.fillRect(x - 9 * z, y - 11 * z, 6 * z, 22 * z);
          ctx.fillRect(x + 3 * z, y - 11 * z, 6 * z, 22 * z);
        } else tri(x + 9.8 / 3 * z, 1.4);
      }
    }

    function drawBar() {
      const y = l.barY;
      box(l.x0, y, l.bw, l.box, 24, '#161d2b');
      ['left', 'right'].forEach((key, side) => {
        const x = spread(l, l.temp[side + 1]);
        const b = y + l.temp[0];
        sign('\u2212', x - 80, y + rowY(l, 'temp'), 40, '#6db8ff');
        text(degrees.format(s[key]) + '\u00b0', x, b, 30, '#fff', 'center');
        sign('+', x + 80, y + rowY(l, 'temp'), 40, '#ff7a6b');
      });
      ['seatL', 'seatR'].forEach((key, side) => {
        const x = spread(l, l.seat[side + 1]);
        const b = y + l.seat[0];
        text(T('seat'), x, b, 20, s[key] ? '#ff9a4d' : '#8c9bb5', 'center');
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i < s[key] ? '#ff9a4d' : '#344058';
          ctx.fillRect(x - 33 + i * 23, b + 10, 20, 5);
        }
      });
      text(`${T('fan')} ${s.fan}`, spread(l, l.fan[1]), y + l.fan[0], 24, '#8c9bb5', 'center');
      text(clock.format(new Date()), spread(l, l.clock[1]), y + l.clock[0], 30, '#fff', 'center');
    }

    function drawOptions() {
      sign(open ? '\u00d7' : '\u2699', l.gx, l.gy, 30, '#fff');
      if (!open) return;
      ctx.save();
      ctx.translate(l.px, l.py);
      ctx.scale(l.panelK, l.panelK);
      // beside the display as glass; over it darker, so what is under it does not disturb
      box(0, 0, 220, 430, 24, l.side ? '#161d2bdd' : '#161d2bf5');
      rows.forEach(([key, , value], i) => {
        const y = 20 + i * 82;
        text(T(key), 110, y + 24, 22, '#8c9bb5', 'center');
        if (value) text(value(), 110, y + 56, 22, s.glow, 'center');
        else {
          ctx.fillStyle = s.glow;
          ctx.fillRect(80, y + 38, 60, 20);
        }
      });
      ctx.restore();
    }

    let quiet = false;
    let shown = ''; // the texts that change by themselves
    function draw() {
      requestAnimationFrame(draw);
      paint();
    }
    function paint() {
      if (!l) return;
      if (Math.abs(Math.min(window.devicePixelRatio || 1, Math.sqrt(8e6 / (root.clientWidth * root.clientHeight || 1))) - scale) > 0.001) relayout(); // moved to another screen
      analyser.getByteFrequencyData(bins);
      const silent = !bins.some((v) => v);
      const t = elapsed();
      const all = total();
      const was = t === null ? '--:--' : time(t);
      const face = `${was}|${clock.format(new Date())}`;
      // nothing moves (paused, silent): the picture on the screen is still right
      if (silent && quiet && !dirty && !playing() && face === shown) return;
      quiet = silent;
      shown = face;
      dirty = false;

      let bass = 0;
      for (let i = 0; i < bassBins; i++) bass += bins[i];
      bass = Math.pow(bass / bassBins / 255, 3);

      const name = track ? track.title || track.file || track.station || T('none') : T('none');
      const artist = (track && track.artist) || '';
      pickArt(track ? name + artist : 'No music');

      const k = l.k * scale;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      const x = l.x0 + l.x;
      const y = l.y0;

      // the art, growing a little with the bass
      const size = l.art[2] * (1 + (s.pulse ? bass * 0.047 : 0));
      ctx.drawImage(art, l.x0 + l.art[0] - size / 2, y + l.art[1] - size / 2, size, size);

      line(name, x, y + l.title[0], l.title[1], l.titleW, '#fff', '600');
      line(artist, x, y + l.artist[0], l.artist[1], l.titleW, '#c3cde0');

      if (s.spectrum) {
        ctx.fillStyle = s.glow;
        const step = (l.tw * 1.0075) / BARS;
        for (let i = 0; i < BARS; i++) {
          const v = barLevel(i) * l.spec[1];
          ctx.fillRect(x + i * step, y + l.spec[0] - v, step * 0.645, v + 2);
        }
      }

      // time line
      ctx.fillStyle = '#ffffff40';
      ctx.fillRect(x, y + l.line, l.tw, 8);
      ctx.fillStyle = s.glow;
      if (all && t !== null) ctx.fillRect(x, y + l.line, (l.tw * t) / all, 8);
      text(was, x, y + l.times[0], l.times[1], '#fff');
      text(all ? time(all) : '--:--', x + l.tw, y + l.times[0], l.times[1], '#fff', 'right');

      drawControls();
      if (l.bar) drawBar();
      drawOptions();
    }

    relayout();
    requestAnimationFrame(draw);
  }

  ModMelo.register({
    defaults: { variant: 'ice', glow: '#4fd8ff', left: 20, right: 20, seatL: 0, seatR: 0, fan: 2, spectrum: true, car: true, pulse: true, dim: 55 },
    view,
    settings: [
      { type: 'heading', label: L('Look', 'Vzhled') },
      {
        key: 'variant', type: 'select', label: L('Colour', 'Barva'),
        options: [...Object.entries(COLOURS).map(([value, c]) => ({ value, label: c.name })), { value: 'custom', label: L('Own colour', 'Vlastní barva') }],
        apply: colour
      },
      { key: 'glow', type: 'color', label: L('Accent colour', 'Barva zvýraznění'), apply: (glow) => ({ glow, variant: 'custom' }) },
      { key: 'dim', type: 'range', min: 25, max: 85, step: 15, label: L('Background brightness', 'Jas pozadí'), format: (v) => v + ' %' },
      { type: 'heading', label: L('On the display', 'Na displeji') },
      { key: 'spectrum', type: 'toggle', label: L('Spectrum', 'Spektrum') },
      { key: 'pulse', type: 'toggle', label: L('Bass pulse', 'Pulz basů'), hint: L('The picture grows a little with the bass', 'Obrázek se s basy trochu zvětší') },
      { key: 'car', type: 'toggle', label: L('Car controls', 'Ovládání auta'), hint: L('Temperature, seats and fan: only for the look', 'Teplota, sedadla a větrák: jen na ozdobu') }
    ]
  });
})();
