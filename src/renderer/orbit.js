// ---------------------------------------------------------------------------
// Orbit: a look of the full screen (settings.vizOverlay 'orbit', vizFull in renderer.js). The
// visualization goes on in a round window in the middle; around it a ring with the time (drag it
// to seek) and the spectrum, on the ring the buttons, beside it the song, the choice of the
// visualization, what plays next and the volume. The colours are those of the cover.
// The panel itself stays where it is, over the whole screen: only what it draws is cut to the
// circle (styles.css, .viz-full-orbit), so a plugin's page is not loaded again. #orbit is under
// the panel (the ground, the ring, the spectrum), #orbitUi over it (what is pressed).
// All places are in units of the picture 1920 × 1080 it was drawn in, from the middle of the ring.
// ---------------------------------------------------------------------------
const orbit = {
  on: false,
  live: false,
  dur: 0,
  drag: null, // where the ring is dragged to, 0–1
  BARS: 90, // of the spectrum on each side
  R: 406, // the ring of the time
  FROM: 0.72 * Math.PI, // its ends, from the lower left over the top to the lower right
  TO: 2.28 * Math.PI,

  at(p, r = this.R) {
    const a = this.FROM + (this.TO - this.FROM) * p;
    return [r * Math.cos(a), r * Math.sin(a)];
  },

  // ------------------------------------------------------------------ the page
  build() {
    if (this.back) return;
    const [x0, y0] = this.at(0);
    const [x1, y1] = this.at(1);
    const arc = `M${x0} ${y0}A${this.R} ${this.R} 0 1 1 ${x1} ${y1}`;
    // triangles stand in the middle by their weight (a third of their height), not by their edges
    const skip = (d) => this.glass(`<path transform="scale(${d} 1)" d="M-17.5-15L3.5 0L-17.5 15zM3.5-15L24.5 0L3.5 15z"/>`);
    const step = (d) => `<svg viewBox="-26 -26 52 52"><path transform="scale(${d} 1)" d="M-4.2-9L8.4 0L-4.2 9z"/></svg>`;
    this.back = document.createElement('div');
    this.back.id = 'orbit';
    this.back.className = 'hidden';
    this.back.innerHTML = '<div class="ob-glow"></div><canvas class="ob-bars"></canvas><div class="ob-ring"></div>';
    this.ui = document.createElement('div');
    this.ui.id = 'orbitUi';
    this.ui.className = 'hidden';
    this.ui.innerHTML = `
      <div class="ob-lens"></div>
      <svg class="ob-time" viewBox="-540 -540 1080 1080">
        <defs>
          <radialGradient id="obGlass" cx=".5" cy=".62" r=".6"><stop class="ob-g-in"/><stop class="ob-g-mid" offset=".5"/><stop class="ob-g-out" offset="1"/></radialGradient>
          <radialGradient id="obLit" cx=".5" cy=".62" r=".6"><stop class="ob-l-in"/><stop class="ob-l-mid" offset=".42"/><stop class="ob-l-out" offset="1"/></radialGradient>
          <linearGradient id="obLine" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#f4f4f4"/><stop offset=".5" stop-color="#777"/><stop offset="1" stop-color="#bbb"/></linearGradient>
          <linearGradient id="obSky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity=".1"/></linearGradient>
          <linearGradient id="obOval" x1="0" y1="0" x2=".35" y2="1"><stop stop-color="#fff" stop-opacity=".98"/><stop offset="1" stop-color="#fff" stop-opacity=".22"/></linearGradient>
          <radialGradient id="obGlint"><stop stop-color="#fff"/><stop offset=".35" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
        </defs>
        <path class="ob-groove" d="${arc}"/><path class="ob-past" pathLength="1000" d="${arc}"/><circle class="ob-knob" r="15"/>
        <path class="ob-grab" d="${arc}" role="slider" aria-valuemin="0"/>
      </svg>
      <button type="button" class="ob-btn ob-prev">${skip(-1)}</button>
      <button type="button" class="ob-btn ob-play">${this.glass('<path class="ob-i-play" d="M-9-18.5L17.5 0L-9 18.5z"/><path class="ob-i-pause" d="M-13.5-16.5h9.5v33h-9.5zM4-16.5h9.5v33h-9.5z"/>')}</button>
      <button type="button" class="ob-btn ob-next">${skip(1)}</button>
      <section class="ob-song"><div class="ob-cover"></div><h2></h2><p class="ob-artist"></p><p class="ob-clock"><b></b><span></span></p></section>
      <aside class="ob-side">
        <section class="ob-viz"><h3></h3><p class="ob-name"></p><div><button type="button" class="ob-btn ob-vprev">${step(-1)}</button><button type="button" class="ob-btn ob-vnext">${step(1)}</button></div></section>
        <section class="ob-queue"><h3></h3><ul></ul></section>
        <section class="ob-vol"><h3><span></span><output></output></h3><input type="range" min="0" max="100"></section>
      </aside>`;
    document.body.append(this.back, this.ui);
    const q = (s) => this.ui.querySelector(s);
    this.el = {
      bars: this.back.querySelector('.ob-bars'), glow: this.back.querySelector('.ob-glow'),
      past: q('.ob-past'), knob: q('.ob-knob'), grab: q('.ob-grab'), title: q('.ob-song h2'), artist: q('.ob-artist'), cover: q('.ob-cover'),
      cur: q('.ob-clock b'), len: q('.ob-clock span'), name: q('.ob-name'), queue: q('.ob-queue'), list: q('.ob-queue ul'), vol: q('.ob-vol input'), volOut: q('.ob-vol output')
    };
    this.levels = new Float32Array(this.BARS);
    this.bind(q);
  },

  // A button on the ring: a glass dome in a metal rim (the rim is the button's background), the
  // icon under the glass and the reflections over it. The gradients are in .ob-time
  glass(icon) {
    return `<svg viewBox="-50 -50 100 100">
      <circle class="ob-rim" r="49.4"/><circle r="42.4" fill="url(#obLine)"/><circle r="41.4" fill="#0b0b0c"/><circle class="ob-dome" r="40"/>
      <g class="ob-icon">${icon}</g>
      <path d="M-39.9 2.5A40 40 0 0 1 39.7-5Q2-15-39.9 2.5z" fill="url(#obSky)"/>
      <path d="M-37 15.2A40 40 0 0 0 37 15.2A42 34 0 0 1-37 15.2z" fill="#fff" opacity=".13"/>
      <ellipse rx="15.5" ry="9.6" transform="translate(-16.5-24.5)rotate(-31)" fill="url(#obOval)"/>
      <path d="M-39.9 1.5A40 40 0 0 1-37.6-13.5L-30.5-2.5Q-36.5-.8-39.9 1.5zM39.8-3.5A40 40 0 0 1 39.6 5.5Q34 3 28 3.4Q35.5 1.5 39.8-3.5z" fill="#fff" opacity=".42"/>
      <ellipse rx="10" ry="4.2" transform="translate(19.5 34.2)rotate(-29.7)" fill="url(#obGlint)"/>
    </svg>`;
  },

  bind(q) {
    const click = (sel, fn) =>
      q(sel).addEventListener('click', (e) => {
        fn();
        if (e.detail) e.currentTarget.blur(); // the next key is for the player, not for this button
      });
    click('.ob-prev', () => prev());
    click('.ob-play', () => togglePlay());
    click('.ob-next', () => next(false));
    click('.ob-vprev', () => this.step(-1));
    click('.ob-vnext', () => this.step(1));
    this.el.vol.addEventListener('input', () => setVolume(this.el.vol.value / 100));
    this.el.vol.addEventListener('change', () => this.el.vol.blur());
    this.el.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (b) playTrack(b.dataset.id);
    });
    // the ring: where on it the pointer is, as a part of the song
    const g = this.el.grab;
    const part = (e) => {
      const b = this.back.getBoundingClientRect();
      let a = Math.atan2(e.clientY - b.top - this.cy, e.clientX - b.left - this.cx);
      if (a < Math.PI / 2) a += 2 * Math.PI;
      return Math.min(1, Math.max(0, (a - this.FROM) / (this.TO - this.FROM)));
    };
    const move = (e) => {
      if (this.drag === null) return;
      const p = part(e);
      // over the gap at the bottom it stays at its end instead of jumping to the other
      this.drag = Math.abs(p - this.drag) > 0.6 ? Math.round(this.drag) : p;
      this.paintTime(this.drag * this.dur);
    };
    g.addEventListener('pointerdown', (e) => {
      if (this.live || !this.dur || e.button) return;
      g.setPointerCapture(e.pointerId);
      this.drag = part(e);
      this.paintTime(this.drag * this.dur);
    });
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', () => {
      if (this.drag === null) return;
      const to = this.drag * this.dur;
      this.drag = null;
      if (isFinite(media.duration)) media.currentTime = Math.min(to, media.duration);
      updateTime();
    });
    g.addEventListener('pointercancel', () => {
      this.drag = null;
      updateTime();
    });
    this.ui.addEventListener('pointermove', () => vizFull.el && vizTools.poke(vizFull.el));
    this.ro = new ResizeObserver(() => this.layout());
  },

  // ------------------------------------------------------------------ on and off (vizFull.overlay)
  set(on) {
    if (on) this.build();
    if (!this.back) return;
    if (on && this.panel !== vizFull.el) {
      this.ro.disconnect();
      this.panel = vizFull.el;
      this.ro.observe(this.panel);
    }
    if (on === this.on) {
      if (on) this.name();
      return;
    }
    this.on = on;
    this.back.classList.toggle('hidden', !on);
    this.ui.classList.toggle('hidden', !on);
    if (!on) {
      this.ro.disconnect();
      this.panel = null;
      this.drag = null;
      return;
    }
    this.words();
    this.layout();
    this.song();
    this.cover(this.shown);
    this.play();
    this.volume();
    this.queue();
    this.name();
    updateTime();
    vizStart();
  },

  words() {
    const w = (sel, key) => {
      const b = this.ui.querySelector(sel);
      b.title = T(key);
      b.setAttribute('aria-label', b.title);
    };
    w('.ob-prev', 'tip.prev');
    w('.ob-play', 'tip.play');
    w('.ob-next', 'tip.next');
    w('.ob-vprev', 'now.viz.prev');
    w('.ob-vnext', 'now.viz.next');
    this.el.vol.setAttribute('aria-label', T('keys.volume'));
    this.ui.querySelector('.ob-viz h3').textContent = T('nav.analyzer');
    this.ui.querySelector('.ob-queue h3').textContent = T('now.upNext');
    this.ui.querySelector('.ob-vol h3 span').textContent = T('keys.volume');
  },

  // A wide screen: the song left of the ring, the rest right of it. An upright or a square one:
  // the ring at the top, the song and the choice of the visualization under it
  layout() {
    if (!this.on || !this.panel) return;
    const r = this.panel.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const css = getComputedStyle(this.back);
    const pad = ['Top', 'Right', 'Bottom', 'Left'].map((s) => parseFloat(css[`padding${s}`]) || 0);
    const w = r.width - pad[1] - pad[3];
    const h = r.height - pad[0] - pad[2];
    const tall = w / h < 1.3;
    const u = tall ? Math.min(w / 1100, (h * 0.6) / 1080) : Math.min(w / 1920, h / 1080);
    this.cx = pad[3] + w / 2;
    const under = tall && w < 700 ? 44 : 0; // a phone: the panel's buttons stand over the ring
    this.cy = pad[0] + (tall ? under + 550 * u : h / 2);
    this.u = u;
    const left = h - under - 1080 * u; // under the ring
    for (const el of [this.back, this.ui]) {
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
      el.classList.toggle('tall', tall);
      el.classList.toggle('roomy', tall && left > 395); // the next songs too, two or three
      // a larger upright screen: what is under the ring grows with it, on a monitor the volume too
      el.classList.toggle('two', w < 700 ? left < 480 : left < 760 * u);
      el.classList.toggle('vol', tall && w >= 700 && left > 800 * u);
      el.style.setProperty('--ob-s', `${w < 700 ? 0.8 : Math.max(0.8, 1.4 * u)}px`);
      el.classList.toggle('small', !tall && u < 0.5); // a phone on its side: no list, no volume
    }
    // for the panel too, which cuts its picture by them
    const s = document.body.style;
    s.setProperty('--ob-u', `${u}px`);
    s.setProperty('--ob-x', `${this.cx}px`);
    s.setProperty('--ob-y', `${this.cy}px`);
    this.fit();
    this.draw(0);
    vizStart();
    vizClock.place(); // in the middle of the ring
  },

  // ------------------------------------------------------------------ the song
  song(title, artist) {
    if (title !== undefined) {
      this.title = title || '';
      this.artist = artist || '';
    }
    if (!this.on) return;
    setText(this.el.title, this.title || '');
    setText(this.el.artist, this.artist || '');
    this.fit();
  },

  // a long title: smaller letters, down to half; then it is cut (the CSS)
  fit() {
    const t = this.el.title;
    const tall = this.ui.classList.contains('tall');
    const top = Math.max(tall ? 26 : 20, (tall ? 84 : 76) * this.u);
    const lines = tall ? 2 : 3;
    for (let size = top; ; size *= 0.92) {
      t.style.fontSize = `${size.toFixed(1)}px`;
      if (size < Math.max(15, top * 0.5) || (t.scrollHeight <= size * 1.04 * lines + 2 && t.scrollWidth <= t.clientWidth + 1)) break;
    }
  },

  cover(url) {
    this.shown = url || '';
    if (!this.on) return;
    setBg(this.el.cover, this.shown || null);
    this.tint(this.shown);
  },

  // The colours from the cover: its three main hues. The brightest is the light (the time, the
  // button), the others the spectrum's tips and the ground
  async tint(url) {
    if (this.tinted === url) return;
    this.tinted = url;
    let hues = [[265, 0.55, 0.3], [335, 0.6, 0.45], [34, 0.9, 0.66]];
    if (url) {
      try {
        const img = new Image();
        img.src = /^(data|blob):/.test(url) ? url : await extPlugins.smallCover(url);
        await img.decode();
        if (this.tinted !== url) return; // another song meanwhile
        const c = document.createElement('canvas');
        c.width = c.height = 32;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 32, 32);
        hues = this.hues(g.getImageData(0, 0, 32, 32).data);
      } catch {
        if (this.tinted !== url) return;
      }
    }
    const [a, b, c] = [...hues].sort((x, y) => y[2] - x[2]);
    const hsl = (h, s, l) => `hsl(${Math.round((h + 360) % 360)} ${Math.round(Math.min(1, s) * 100)}% ${l}%)`;
    const vivid = (x) => (x[1] < 0.12 ? x[1] : Math.max(0.62, x[1])); // a grey cover stays grey
    this.light = hsl(a[0], vivid(a), 70);
    this.tip = hsl(b[0], vivid(b) * 0.9, 60);
    const set = {
      light: this.light, lamp: hsl(a[0], vivid(a), 86), tip: this.tip, soft: hsl(b[0], vivid(b) * 0.5, 80),
      g1: hsl(b[0], vivid(b) * 0.8, 28), g2: hsl(c[0], vivid(c) * 0.75, 30), g3: hsl(a[0], vivid(a) * 0.8, 42), deep: hsl(a[0], vivid(a) * 0.8, 20), ground: hsl(c[0], vivid(c) * 0.6, 6)
    };
    for (const [k, v] of Object.entries(set)) for (const el of [this.back, this.ui]) el.style.setProperty(`--ob-${k}`, v);
    this.fill = null;
    this.draw(0);
  },

  // [hue, saturation, lightness] of the three main hues of a small picture
  hues(px) {
    const bins = Array.from({ length: 18 }, () => ({ w: 0, x: 0, y: 0, s: 0, l: 0 }));
    let sat = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b] = [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2;
      const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
      sat += d;
      if (d < 0.06) continue;
      const h = 60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4);
      const o = bins[Math.floor(h / 20) % 18];
      o.w += d;
      o.x += d * Math.cos((h * Math.PI) / 180);
      o.y += d * Math.sin((h * Math.PI) / 180);
      o.s += d * Math.min(1, s);
      o.l += d * l;
    }
    if (sat / (px.length / 4) < 0.04) return [[230, 0.06, 0.3], [230, 0.06, 0.45], [40, 0.08, 0.7]];
    const all = bins.filter((o) => o.w).sort((a, b) => b.w - a.w).map((o) => [(Math.atan2(o.y, o.x) * 180) / Math.PI, o.s / o.w, o.l / o.w, o.w]);
    const far = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    const out = [];
    for (const x of all) if (out.length < 3 && x[3] > all[0][3] * 0.06 && out.every((y) => far(x[0], y[0]) > 24)) out.push(x);
    // a cover of one colour: its neighbours
    const [h, s, l] = out[0];
    if (out.length < 2) out.push([h - 38, s * 0.9, l * 0.8]);
    if (out.length < 3) out.push([h + 42, s * 0.8, l * 0.6]);
    return out;
  },

  // ------------------------------------------------------------------ the time
  time(cur, dur, live) {
    this.dur = !live && isFinite(dur) && dur > 0 ? dur : 0;
    this.live = !!live;
    if (this.on && this.drag === null) this.paintTime(cur);
  },

  paintTime(cur) {
    const e = this.el;
    const p = this.dur ? Math.min(1, Math.max(0, cur / this.dur)) : 0;
    setText(e.cur, fmtTime(cur));
    setText(e.len, this.live ? T('time.live') : this.dur ? `/ ${fmtTime(this.dur)}` : '');
    const key = `${this.dur ? p.toFixed(4) : 'x'}`;
    if (key === this.timeKey) return;
    this.timeKey = key;
    this.ui.classList.toggle('no-seek', !this.dur);
    e.past.setAttribute('stroke-dasharray', `${(p * 1000).toFixed(1)} 2000`);
    const [x, y] = this.at(p);
    e.knob.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
    e.grab.setAttribute('aria-valuemax', Math.round(this.dur));
    e.grab.setAttribute('aria-valuenow', Math.round(cur));
    e.grab.setAttribute('aria-valuetext', fmtTime(cur));
  },

  // ------------------------------------------------------------------ the controls
  play() {
    if (this.on) this.ui.classList.toggle('playing', !media.paused && !media.ended);
  },

  volume() {
    if (!this.on) return;
    const v = state.muted ? 0 : Math.round(state.volume * 100);
    this.el.vol.value = v;
    this.el.vol.style.setProperty('--p', `${v}%`);
    setText(this.el.volOut, `${v} %`);
  },

  queue() {
    if (!this.on) return;
    const byId = new Map(state.playlist.map((t) => [t.id, t]));
    const l = currentStation ? [] : upcomingIds().slice(0, 3).map((id) => byId.get(id)).filter(Boolean);
    this.el.queue.classList.toggle('hidden', !l.length);
    this.el.list.innerHTML = l
      .map((t) => `<li><button type="button" data-id="${esc(t.id)}">${thumbHtml(t)}<span><b>${esc(t.title)}</b><i>${esc(t.artist || codecName(t) || '')}</i></span></button></li>`)
      .join('');
  },

  name() {
    if (!this.on || !vizFull.el) return;
    const o = vizName.of(vizFull.el);
    setText(this.el.name, [o.name, o.variant].filter(Boolean).join(', '));
  },

  // The visualization before or after. Of a panel that has a choice of them (Now Playing, the mini
  // player) as with its arrows; over a panel of the Visualizer the plugins come one after another
  // as in the demo mode, and with the end of the full screen the panel is as it was
  step(d) {
    const el = vizFull.el;
    if (!el) return;
    const host = vizHosts.find((h) => h.el() === el);
    if (host) return host.step(d);
    const own = el.dataset.ext || '';
    const list = ['', ...extPlugins.visualizers().map((v) => v.id).filter((id) => id !== own)];
    const now = vizDemo.next || vizDemo.page;
    const i = Math.max(0, list.indexOf(now ? now.id : ''));
    vizDemo.byHand(list[(i + d + list.length) % list.length]);
  },

  // ------------------------------------------------------------------ the spectrum
  // From vizFrame: the bass at the top, the treble at both lower ends
  frame(now) {
    if (!this.on) return;
    const dt = Math.min(0.1, (now - (this.then || now)) / 1000);
    this.then = now;
    this.draw(dt);
  },

  draw(dt) {
    if (!this.on || !this.u) return;
    const f = viz.freq;
    const n = f ? f.length : 0;
    const hz = viz.ctx ? viz.ctx.sampleRate / 2 / n : 0;
    const L = this.levels;
    let bass = 0;
    for (let i = 0; i < this.BARS; i++) {
      let v = 0;
      if (n && hz) {
        const lo = (40 * Math.pow(320, i / this.BARS)) / hz;
        const hi = (40 * Math.pow(320, (i + 1) / this.BARS)) / hz;
        const k = Math.floor(lo);
        let db = f[k] + ((f[k + 1] ?? -120) - f[k]) * (lo - k); // between two values in the bass
        for (let b = Math.ceil(lo); b < hi && b < n; b++) db = Math.max(db, f[b]);
        v = Math.min(1, Math.max(0, (db + 78 + 16 * (i / this.BARS)) / 62)); // the treble is quieter
        v *= v;
      }
      L[i] = v > L[i] ? L[i] + (v - L[i]) * Math.min(1, dt * 40) : Math.max(v, L[i] - dt * 1.6);
      if (i < 12) bass += L[i] / 12;
    }
    const c = this.el.bars;
    const { w, h, dpr } = fitCanvas(c);
    const g = c.getContext('2d');
    const u = this.u * dpr;
    if (!this.fill || this.fillAt !== u) {
      this.fillAt = u;
      this.fill = g.createRadialGradient(0, 0, 452 * u, 0, 0, 532 * u);
      this.fill.addColorStop(0, this.light || '#ffcf7d');
      this.fill.addColorStop(1, this.tip || '#e23d8a');
    }
    g.clearRect(0, 0, w, h);
    g.save();
    g.translate(w / 2, h / 2);
    g.strokeStyle = this.fill;
    g.lineWidth = 8 * u;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < this.BARS; i++) {
      const a = ((i + 0.5) / this.BARS) * 0.87 * Math.PI; // from the top
      const s = Math.sin(a), k = Math.cos(a), to = 460 + L[i] * 70;
      for (const d of [-1, 1]) {
        g.moveTo(d * s * 456 * u, -k * 456 * u);
        g.lineTo(d * s * to * u, -k * to * u);
      }
    }
    g.stroke();
    g.restore();
    this.el.glow.style.opacity = (0.6 + 0.4 * Math.min(1, bass * 1.2)).toFixed(3);
  }
};
