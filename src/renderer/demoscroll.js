'use strict';
/*
  The headlines of a plugin (extTicker in extplugins.js) over a full-screen visualization as a
  scroller of the demos of the Amiga and the C64: big letters of a pixel font, a gradient of
  colour bars, a wave. Drawn on a canvas; the plugin gives the look (host.ticker.set: full).

  How a frame is made: the letters in white on one line (mask), the gradient over them and a black
  shadow under them (line), then the line in narrow upright slices, each moved up or down (the
  wave). The letters of a pixel font are read from the font once at its own size, every pixel
  either on or off, and drawn enlarged: at a multiple of its own size pixel by pixel, at any other
  size enlarged to the next multiple and brought down from there, so its pixels stay alike.
*/
const DEMO_FONTS = {
  // px: the size at which a pixel of the font is a pixel of the screen: 8 x 16 with each line of a
  // letter twice. wide: a letter's width by its height: the Amiga's high resolution (narrow), the
  // C64's square letters. down: Topaz has its base line lower than the others
  amiga: { family: 'Demo Topaz', px: 16, wide: 0.5, down: 2 },
  c64: { family: '"Demo C64 Extra", "Demo C64"', px: 16, wide: 1 },
  demo: { family: '"Demo C64 Extra", "Demo C64"', px: 16, wide: 1, round: true },
  block: { family: 'Impact, "Arial Black", "Roboto Condensed", system-ui, sans-serif', weight: 900 },
  text: { family: 'system-ui, sans-serif', weight: 600 }
};
const DEMO_FONT_FILES = { 'Demo Topaz': 'Topaz_a1200_v1.0.ttf', 'Demo C64': 'PetMe642Y.ttf', 'Demo C64 Extra': 'C64Extra2Y.ttf' };
const DEMO_MOTIONS = ['straight', 'sine', 'double', 'letters'];

const demoScroll = {
  FONTS: Object.keys(DEMO_FONTS),
  loaded: null,

  // What a plugin asks for, made safe; null: the plain line of headlines
  clean(o) {
    if (!o || typeof o !== 'object' || !DEMO_FONTS[o.font]) return null;
    const num = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) && v !== null ? Number(v) : d));
    const colors = (Array.isArray(o.colors) ? o.colors : []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 12);
    return {
      font: o.font,
      size: num(o.size, 16, 200, 48),
      colors: colors.length ? colors : ['#ffffff'],
      cycle: o.cycle === true,
      motion: DEMO_MOTIONS.includes(o.motion) ? o.motion : 'straight',
      wave: num(o.wave, 0, 200, 30),
      speed: num(o.speed, 20, 1000, 180)
    };
  },

  fonts() {
    this.loaded ||= Promise.all(
      Object.entries(DEMO_FONT_FILES).map(async ([name, file]) => {
        const f = new FontFace(name, `url("fonts/${file}")`);
        document.fonts.add(await f.load());
      })
    ).catch((err) => console.warn('fonts of the ticker', err));
    return this.loaded;
  },

  // A letter of a pixel font as a small picture: { c (canvas), w, h } in the font's own pixels
  glyphs: new Map(),
  glyph(font, ch) {
    const key = font + ch;
    let g = this.glyphs.get(key);
    if (g) return g;
    // Topaz has the letters of western Europe: the others from the C64's, as narrow
    const f = font === 'amiga' && ch > '\u00ff' ? { ...DEMO_FONTS.c64, wide: DEMO_FONTS.amiga.wide } : DEMO_FONTS[font];
    const c = document.createElement('canvas');
    const x = c.getContext('2d', { willReadFrequently: true });
    x.font = `${f.px}px ${f.family}`;
    const w = Math.max(1, Math.round(x.measureText(ch).width));
    const H = f.px + 8; // room for accents over the capitals and what hangs under the line
    c.width = w;
    c.height = H;
    x.font = `${f.px}px ${f.family}`;
    x.textBaseline = 'alphabetic';
    x.fillStyle = '#fff';
    x.fillText(ch, 0, 16 + (f.down || 0));
    const px = x.getImageData(0, 0, w, H).data;
    let bits = [];
    for (let y = 0; y < H; y++) bits.push(Array.from({ length: w }, (_, i) => (px[(y * w + i) * 4 + 3] > 127 ? 1 : 0)));
    if (f.round) {
      // the letters as 8 x 8, twice as fine; lines that are not doubled (the small accents of the
      // letters C64 Extra adds) stay as they are
      const raw = bits;
      bits = this.round(raw.filter((_, y) => y % 2 === 0));
      for (let y = 0; y < H; y += 2) {
        if (raw[y].join() === raw[y + 1].join()) continue;
        for (const k of [y, y + 1]) bits[k] = raw[k].flatMap((b) => [b, b]);
      }
      bits = this.round(bits);
    }
    const bw = bits[0].length;
    const out = document.createElement('canvas');
    out.width = bw;
    out.height = bits.length;
    const o = out.getContext('2d');
    o.fillStyle = '#fff';
    bits.forEach((row, y) => row.forEach((b, i) => b && o.fillRect(i, y, 1, 1)));
    g = { c: out, w: (w / 8) * f.wide, h: H / 16 }; // in heights of a letter
    this.glyphs.set(key, g);
    return g;
  },

  // The letter enlarged pixel by pixel to at least H pixels high (kept for the size last drawn)
  enlarged(g, H) {
    const k = Math.ceil(H / g.c.height);
    if (!g.big || g.big.k !== k) {
      const c = document.createElement('canvas');
      c.width = g.c.width * k;
      c.height = g.c.height * k;
      const x = c.getContext('2d');
      x.imageSmoothingEnabled = false;
      x.drawImage(g.c, 0, 0, c.width, c.height);
      g.big = { k, c };
    }
    return g.big.c;
  },

  // twice as fine with the corners of the slants filled (Scale2x)
  round(b) {
    const at = (y, x) => (b[y] && b[y][x]) || 0;
    const out = [];
    for (let y = 0; y < b.length; y++) {
      const r0 = [], r1 = [];
      for (let x = 0; x < b[0].length; x++) {
        const p = at(y, x), u = at(y - 1, x), d = at(y + 1, x), l = at(y, x - 1), r = at(y, x + 1);
        r0.push(l === u && l !== d && u !== r ? u : p, u === r && u !== l && r !== d ? r : p);
        r1.push(d === l && d !== r && l !== u ? l : p, r === d && r !== u && d !== l ? d : p);
      }
      out.push(r0, r1);
    }
    return out;
  },

  // Puts a scroller into the ticker's element (of any window of the player's); { set, stop }
  start(el) {
    const doc = el.ownerDocument;
    const win = doc.defaultView;
    const canvas = doc.createElement('canvas');
    canvas.className = 'tk-demo';
    el.appendChild(canvas);
    el.classList.add('demo');
    const out = canvas.getContext('2d');
    const scratch = () => document.createElement('canvas').getContext('2d');
    const mask = scratch(), shade = scratch(), line = scratch(), bars = scratch();
    const measure = scratch();
    let items = [], look = null, chars = [], total = 0, pos = 0, last = 0, raf = 0, t = 0;
    let hover = -1, still = false, dead = false, ready = false, key = '';
    let geo = null;

    // the text letter by letter: where each is, in heights of a letter
    function lay() {
      const was = total;
      const f = DEMO_FONTS[look.font];
      if (!f.px) measure.font = `${f.weight} 100px ${f.family}`;
      chars = [];
      total = 0;
      items.forEach((it, n) => {
        const text = `${it.source ? `${it.source.toUpperCase()}: ` : ''}${it.text}`;
        const add = (s, item) => {
          for (const ch of s) {
            const w = f.px ? demoScroll.glyph(look.font, ch).w : measure.measureText(ch).width / 100;
            chars.push({ ch, x: total, w, item });
            total += w;
          }
        };
        add(text, n);
        add('  ***  ', -1);
      });
      if (was) pos *= total / was; // goes on where it was
    }

    // the sizes, and the gradient as a strip of bars
    function size() {
      const dpr = win.devicePixelRatio || 1;
      const W = win.innerWidth, vh = win.innerHeight;
      const k = `${W}x${vh}@${dpr}`;
      if (geo && geo.k === k) return;
      const f = DEMO_FONTS[look.font];
      let h = Math.min(look.size, vh * 0.25) * dpr;
      if (f.px) h = Math.max(16, Math.round(h));
      const p = h / 16; // a line of the font
      const amp = look.motion === 'straight' ? 0 : Math.min(look.wave, vh * 0.25) * dpr;
      const lineH = Math.ceil(h * 1.5 + 2 * p);
      const full = Math.ceil(lineH + 2 * amp + 8 * dpr);
      geo = { k, dpr, W, h, p, amp, lineH, full, w: Math.round(W * dpr) };
      canvas.width = geo.w;
      canvas.height = full;
      canvas.style.height = `${full / dpr}px`;
      for (const c of [mask, shade, line]) {
        c.canvas.width = geo.w;
        c.canvas.height = lineH;
      }
      doc.body.style.setProperty('--tk-h', `${Math.ceil(full / dpr)}px`);
      const cols = look.cycle ? [...look.colors, ...look.colors.slice(0, 1)] : look.colors;
      const barH = f.px ? p : Math.max(1, dpr);
      const n = Math.max(1, Math.round(lineH / barH));
      bars.canvas.width = 1;
      bars.canvas.height = n;
      // the colours over the height of the letters (what is over and under them: the ends)
      const top = look.cycle ? 0 : (h * (f.px ? 0.125 : 0.3)) / lineH;
      const g = bars.createLinearGradient(0, n * top, 0, look.cycle ? n : n * (top + (h * 0.875) / lineH));
      cols.forEach((c, i) => g.addColorStop(cols.length > 1 ? i / (cols.length - 1) : 0, c));
      bars.fillStyle = g;
      bars.fillRect(0, 0, 1, n);
    }

    function frame(now) {
      if (dead) return;
      raf = win.requestAnimationFrame(frame);
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (!ready || !chars.length) return;
      size();
      const { dpr, h, p, amp, lineH, full, w } = geo;
      const f = DEMO_FONTS[look.font];
      if (!still) {
        pos = (pos + (look.speed * dpr * dt) / h) % total;
        t += dt;
      }
      // the letters
      mask.globalCompositeOperation = 'source-over';
      mask.clearRect(0, 0, w, lineH);
      const even = h % 16 === 0; // a pixel of the font is a whole number of the screen's
      mask.imageSmoothingEnabled = !even;
      if (!f.px) {
        mask.font = `${f.weight} ${h}px ${f.family}`;
        mask.textBaseline = 'alphabetic';
        mask.fillStyle = '#fff';
      }
      const seen = [];
      let lo = 0, hi = chars.length - 1;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (chars[m].x <= pos) lo = m;
        else hi = m - 1;
      }
      let base = -pos;
      for (let i = lo; ; i++) {
        if (i === chars.length) {
          i = 0;
          base += total;
        }
        const c = chars[i];
        const x = Math.round((base + c.x) * h);
        if (x >= w) break;
        const cw = Math.round((base + c.x + c.w) * h) - x;
        seen.push({ x, w: cw, item: c.item });
        if (c.ch === ' ') continue;
        if (f.px) {
          const g = demoScroll.glyph(look.font, c.ch);
          const gh = Math.round(g.h * h);
          mask.drawImage(even ? g.c : demoScroll.enlarged(g, gh), x, 0, cw, gh);
        } else mask.fillText(c.ch, x, h * 1.1);
      }
      canvas.seen = seen;
      // black under them, a pixel of the font down and to the right
      shade.globalCompositeOperation = 'copy';
      shade.drawImage(mask.canvas, 0, 0);
      shade.globalCompositeOperation = 'source-in';
      shade.fillStyle = '#000';
      shade.fillRect(0, 0, w, lineH);
      // the gradient on them, moving when it cycles
      mask.globalCompositeOperation = 'source-atop';
      mask.imageSmoothingEnabled = false;
      const off = look.cycle ? ((t * 0.35) % 1) * lineH : 0;
      mask.drawImage(bars.canvas, 0, -off, w, lineH);
      if (off) mask.drawImage(bars.canvas, 0, lineH - off, w, lineH);
      const s = Math.max(1, Math.round(p * (f.wide === 1 && !f.round ? 2 : 1)));
      line.globalCompositeOperation = 'copy';
      line.drawImage(shade.canvas, s, s);
      line.globalCompositeOperation = 'source-over';
      line.drawImage(mask.canvas, 0, 0);
      // the wave
      out.clearRect(0, 0, w, full);
      const mid = 2 * dpr + amp;
      if (!amp) out.drawImage(line.canvas, 0, Math.round(mid));
      else if (look.motion === 'letters') {
        for (const c of seen) {
          const y = Math.round(mid - Math.abs(Math.sin(c.x / (h * 3.2) + t * 3.4)) * 2 * amp + amp);
          const x0 = Math.max(0, c.x), x1 = Math.min(w, c.x + c.w);
          if (x1 > x0) out.drawImage(line.canvas, x0, 0, x1 - x0, lineH, x0, y, x1 - x0, lineH);
        }
      } else {
        const step = Math.max(Math.round(2 * dpr), Math.ceil(w / 700));
        const u = (2 * Math.PI) / (900 * dpr);
        for (let x = 0; x < w; x += step) {
          const a = look.motion === 'double' ? 0.6 * Math.sin(x * u + t * 2.3) + 0.4 * Math.sin(x * u * 2.7 - t * 3.1) : Math.sin(x * u + t * 2.3);
          const n = Math.min(step, w - x);
          out.drawImage(line.canvas, x, 0, n, lineH, x, Math.round(mid + a * amp), n, lineH);
        }
      }
    }

    // still under the mouse, a click opens the headline there
    const at = (e) => {
      const x = (e.clientX - canvas.getBoundingClientRect().left) * (geo ? geo.dpr : 1);
      const c = (canvas.seen || []).find((q) => x >= q.x && x < q.x + q.w);
      return c ? c.item : -1;
    };
    canvas.addEventListener('pointermove', (e) => {
      still = e.pointerType === 'mouse';
      const n = at(e);
      if (n === hover) return;
      hover = n;
      const url = n >= 0 && items[n] ? items[n].url : '';
      canvas.style.cursor = url ? 'pointer' : '';
      canvas.title = url || '';
    });
    canvas.addEventListener('pointerleave', () => {
      still = false;
      hover = -1;
    });
    canvas.addEventListener('click', (e) => {
      const it = items[at(e)];
      if (it && it.url) extOpenUrl(it.url);
    });

    demoScroll.fonts().then(() => {
      ready = true;
      if (look) lay();
    });
    raf = win.requestAnimationFrame(frame);
    return {
      set(list, l) {
        const k = JSON.stringify([list, l.font]);
        look = l;
        geo = null;
        if (k !== key) {
          key = k;
          items = list;
          if (ready) lay();
        }
      },
      stop() {
        dead = true;
        win.cancelAnimationFrame(raf);
        canvas.remove();
        el.classList.remove('demo');
        doc.body.style.removeProperty('--tk-h');
      }
    };
  }
};
