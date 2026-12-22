'use strict';
// ---------------------------------------------------------------------------
// Hi-Fi mode: the player as a stereo system of the hi-fi era. A theme with "layout": "hifi"
// (extplugins.js) turns it on; the theme's CSS gives the look (brushed metal, chrome, LCD),
// this file the parts that move: two analogue VU meters, the readings moved into an LCD panel
// beside them, a stereo width bar and a volume knob, and the maker's plate in the top bar.
// Everything it adds goes away again when the theme is turned off.
// ---------------------------------------------------------------------------

// VU meter: 0 VU is -6 on the meter level the player keeps (viz.vu, which runs about 3 dB over
// the Analyzer's RMS Level): music mastered loud then sits around 0 VU, chip tunes lower. The
// scale runs -20..+3 VU and, as on a real meter, the needle's position follows the voltage, not
// the decibels
const HIFI_VU_REF = -6;
const HIFI_VU_MIN = -20;
const HIFI_VU_MAX = 3;
const HIFI_VU_TICKS = [-20, -10, -7, -5, -3, -1, 0, 1, 3];
const HIFI_VU_RISE = 0.3; // seconds the needle takes, as a real VU meter's

const hifiMode = {
  on: false,
  raf: 0,
  els: null,
  needle: { l: 0, r: 0 },
  lastT: 0,

  // What the Analyzer shows in the Hi-Fi mode (state.settings.hifi): the VU meters, the
  // readings' LCD panel, the spectrum, the oscilloscope
  PARTS: ['vu', 'lcd', 'spec', 'scope'],
  parts() {
    const h = (state.settings && state.settings.hifi) || {};
    const o = {};
    for (const k of this.PARTS) o[k] = h[k] !== false;
    return o;
  },
  applyParts() {
    const o = this.parts();
    for (const k of this.PARTS) document.documentElement.classList.toggle(`hifi-no-${k}`, this.on && !o[k]);
  },

  openSettings() {
    const old = document.getElementById('hifiSet');
    if (old) old.remove();
    const d = document.createElement('dialog');
    d.id = 'hifiSet';
    d.className = 'hifi-set';
    const o = this.parts();
    const row = (k) =>
      `<label class="set-row"><span class="set-label">${esc(T(`hifi.${k}`))}</span><span class="switch"><input type="checkbox" data-hifi="${k}"${o[k] ? ' checked' : ''} /><span></span></span></label>`;
    d.innerHTML = `<h3>${esc(T('hifi.title'))}</h3><p class="muted tiny">${esc(T('hifi.hint'))}</p>${this.PARTS.map(row).join('')}<div class="hifi-set-btns"><button type="button" class="btn primary" data-hifi-close>${esc(T('hifi.done'))}</button></div>`;
    document.body.appendChild(d);
    d.addEventListener('change', (e) => {
      const t = e.target.closest('[data-hifi]');
      if (!t) return;
      setSetting('hifi', { ...this.parts(), [t.dataset.hifi]: t.checked });
      this.applyParts();
    });
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-hifi-close]') || e.target === d) d.close();
    });
    d.addEventListener('close', () => d.remove());
    d.showModal();
  },

  set(on) {
    on = !!on;
    if (on === this.on) return;
    this.on = on;
    document.documentElement.classList.toggle('hifi', on);
    this.applyParts();
    if (on) this.build();
    else this.teardown();
  },

  build() {
    const make = (tag, cls, html) => {
      const e = document.createElement(tag);
      e.className = cls;
      if (html) e.innerHTML = html;
      return e;
    };
    const els = {};
    // the maker's plate, in the top bar
    const tb = document.querySelector('.topbar');
    els.head = make(
      'div',
      'hifi-head',
      '<div class="hifi-brand"><b>ModMelo</b><span>MUSIC PLAYER &amp; RADIO</span></div>' +
        '<div class="hifi-series">REFERENCE <i>Hi-Fi</i> SERIES</div>' +
        '<div class="hifi-system">STEREO MUSIC SYSTEM <span class="hifi-sysbars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></div>'
    );
    if (tb) tb.insertBefore(els.head, tb.querySelector('.tb-title'));
    // the meter bridge: two VU meters and the readings as an LCD panel
    const an = document.querySelector('#view-analyzer .analyzer');
    const stats = an && an.querySelector('.stats');
    if (an && stats) {
      els.bridge = make('div', 'hifi-bridge', '<div class="hifi-vu"><canvas data-ch="l"></canvas></div><div class="hifi-vu"><canvas data-ch="r"></canvas></div>');
      an.insertBefore(els.bridge, stats);
      els.stats = stats;
      els.statsNext = stats.nextSibling;
      stats.classList.add('hifi-lcd');
      els.bridge.appendChild(stats);
      els.vu = [...els.bridge.querySelectorAll('canvas')];
    }
    // stereo width as a bar of segments under its number
    const w = document.getElementById('stWidth');
    if (w) {
      els.wbar = make('div', 'hifi-wbar', '<i></i>'.repeat(20));
      w.closest('.stat').appendChild(els.wbar);
    }
    // the volume knob, in place of the slider (which stays, hidden, for the keyboard and the rest)
    const bar = document.getElementById('volumeBar');
    if (bar) {
      els.knob = make('div', 'hifi-knob', '<div class="hk-cap"><i class="hk-mark"></i></div>');
      els.knob.tabIndex = 0;
      els.knob.setAttribute('role', 'slider');
      els.knob.setAttribute('aria-label', bar.getAttribute('aria-label') || 'Volume');
      els.knob.setAttribute('aria-valuemin', '0');
      els.knob.setAttribute('aria-valuemax', '100');
      bar.parentNode.insertBefore(els.knob, bar.nextSibling);
      this.bindKnob(els.knob);
    }
    this.els = els;
    this.look(true);
    this.lastT = performance.now();
    const loop = (t) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this.raf = requestAnimationFrame(loop);
  },

  // The Analyzer's spectrum as on the front panel: LED bars in the accent colour (teal). What
  // was chosen before comes back when the mode goes, unless it was changed in the meantime.
  look(on) {
    if (typeof viz !== 'undefined') viz.accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#2f7bff';
    if (typeof SPEC_TYPES === 'undefined' || typeof PALETTES === 'undefined') return;
    const led = SPEC_TYPES.findIndex((t) => t.id === 'led');
    const acc = PALETTES.findIndex((p) => p.id === 'accent');
    if (led < 0 || acc < 0) return;
    const s = state.settings;
    if (on) {
      this.prev = { type: s.specType, pal: (s.specPalettes || {}).led };
      s.specType = led;
      s.specPalettes = { ...(s.specPalettes || {}), led: acc };
    } else if (this.prev && s.specType === led && (s.specPalettes || {}).led === acc) {
      s.specType = this.prev.type;
      const map = { ...(s.specPalettes || {}) };
      if (this.prev.pal == null) delete map.led;
      else map.led = this.prev.pal;
      s.specPalettes = map;
    }
    if (!on) this.prev = null;
    if (typeof renderVisTypes === 'function') renderVisTypes();
    if (typeof vizStart === 'function') vizStart();
    if (typeof scheduleSave === 'function') scheduleSave();
  },

  teardown() {
    cancelAnimationFrame(this.raf);
    this.look(false);
    const els = this.els;
    this.els = null;
    if (!els) return;
    if (els.stats) {
      els.stats.classList.remove('hifi-lcd');
      const an = document.querySelector('#view-analyzer .analyzer');
      if (an) an.insertBefore(els.stats, els.statsNext && els.statsNext.parentNode === an ? els.statsNext : an.firstChild);
    }
    for (const k of ['head', 'bridge', 'wbar', 'knob']) if (els[k]) els[k].remove();
  },

  // Turned like a real one: drag up or to the right for louder, the wheel, the arrow keys
  bindKnob(k) {
    let drag = null;
    k.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      k.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, v: state.volume };
      e.preventDefault();
    });
    k.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const d = (e.clientX - drag.x - (e.clientY - drag.y)) / 220;
      setVolume(drag.v + d);
    });
    const end = () => (drag = null);
    k.addEventListener('pointerup', end);
    k.addEventListener('pointercancel', end);
    k.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        setVolume(state.volume - Math.sign(e.deltaY) * 0.03);
      },
      { passive: false }
    );
    k.addEventListener('keydown', (e) => {
      const step = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05, PageUp: 0.1, PageDown: -0.1 }[e.key];
      if (step == null) return;
      e.preventDefault();
      e.stopPropagation();
      setVolume(state.volume + step);
    });
    k.addEventListener('dblclick', () => toggleMute());
  },

  frame(t) {
    const els = this.els;
    if (!els) return;
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    // the knob shows the volume however it was changed: -135° .. +135°
    if (els.knob) {
      const v = state.muted ? 0 : state.volume;
      els.knob.style.setProperty('--hk', `${-135 + 270 * v}deg`);
      els.knob.setAttribute('aria-valuenow', String(Math.round(state.volume * 100)));
      els.knob.classList.toggle('muted', !!state.muted);
    }
    if (state.view !== 'analyzer' || !els.vu) return;
    // the needles: towards the level in about 300 ms, as a real meter
    const k = 1 - Math.exp(-dt / (HIFI_VU_RISE / 2.2));
    const lv = (db) => {
      const vu = Math.max(HIFI_VU_MIN - 2, Math.min(HIFI_VU_MAX + 1, (Number.isFinite(db) ? db : -90) - HIFI_VU_REF));
      return this.pos(vu);
    };
    const v = viz && viz.vu ? viz.vu : { l: -90, r: -90 };
    const playing = typeof media !== 'undefined' && media && !media.paused;
    this.needle.l += ((playing ? lv(v.l) : this.pos(HIFI_VU_MIN - 2)) - this.needle.l) * k;
    this.needle.r += ((playing ? lv(v.r) : this.pos(HIFI_VU_MIN - 2)) - this.needle.r) * k;
    this.drawVu(els.vu[0], 'L', this.needle.l);
    this.drawVu(els.vu[1], 'R', this.needle.r);
    // stereo width: its number, as segments
    if (els.wbar) {
      const n = parseFloat(String(document.getElementById('stWidth').textContent).replace(',', '.'));
      const lit = Number.isFinite(n) ? Math.round(Math.max(0, Math.min(100, n)) / 5) : 0;
      if (els.wbar.dataset.lit !== String(lit)) {
        els.wbar.dataset.lit = String(lit);
        [...els.wbar.children].forEach((c, i) => c.classList.toggle('on', i < lit));
      }
    }
  },

  // position on the scale 0..1 for a VU value (by voltage)
  pos(vu) {
    const p = (x) => Math.pow(10, x / 20);
    return (p(vu) - p(HIFI_VU_MIN)) / (p(HIFI_VU_MAX) - p(HIFI_VU_MIN));
  },

  drawVu(c, name, at) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = c.clientWidth;
    const ch = c.clientHeight;
    if (!cw || !ch) return;
    if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
      c.width = Math.round(cw * dpr);
      c.height = Math.round(ch * dpr);
    }
    const g = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    // the face: warm light behind paper
    const face = g.createRadialGradient(w / 2, h * 0.9, h * 0.1, w / 2, h * 0.7, Math.max(w, h));
    face.addColorStop(0, '#fff1c4');
    face.addColorStop(0.55, '#f3cf7d');
    face.addColorStop(1, '#c9902f');
    g.fillStyle = face;
    g.fillRect(0, 0, w, h);
    // the arc: -48° .. +48° around a pivot below the face
    const cx = w / 2;
    const cy = h * 1.04;
    const r = Math.min(w * 0.6, h * 0.74);
    const a0 = (-48 * Math.PI) / 180;
    const a1 = (48 * Math.PI) / 180;
    const ang = (p) => a0 + (a1 - a0) * p - Math.PI / 2;
    const zero = this.pos(0);
    g.lineCap = 'butt';
    g.lineWidth = 2 * dpr;
    g.strokeStyle = '#2a1d08';
    g.beginPath();
    g.arc(cx, cy, r, ang(0), ang(zero));
    g.stroke();
    g.lineWidth = 5 * dpr;
    g.strokeStyle = '#c0161b';
    g.beginPath();
    g.arc(cx, cy, r - 1.5 * dpr, ang(zero), ang(1));
    g.stroke();
    // ticks and numbers
    const fs = Math.max(8, Math.round(h * 0.11));
    g.font = `500 ${fs}px "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const t of HIFI_VU_TICKS) {
      const p = this.pos(t);
      const a = ang(p);
      const red = t > 0;
      g.strokeStyle = red ? '#c0161b' : '#2a1d08';
      g.lineWidth = (t === 0 ? 2.2 : 1.4) * dpr;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      g.lineTo(cx + Math.cos(a) * (r + h * 0.07), cy + Math.sin(a) * (r + h * 0.07));
      g.stroke();
      g.fillStyle = red ? '#c0161b' : '#2a1d08';
      const lr = r + h * 0.14;
      const label = t > 0 ? `+${t}` : t === 0 ? '0' : String(Math.abs(t) === 20 ? '−20' : Math.abs(t));
      g.fillText(label, cx + Math.cos(a) * lr, cy + Math.sin(a) * lr);
    }
    // small ticks between
    g.lineWidth = 1 * dpr;
    g.strokeStyle = '#2a1d08';
    for (let x = -19; x < 3; x++) {
      if (HIFI_VU_TICKS.includes(x)) continue;
      const a = ang(this.pos(x));
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      g.lineTo(cx + Math.cos(a) * (r + h * 0.035), cy + Math.sin(a) * (r + h * 0.035));
      g.stroke();
    }
    g.fillStyle = '#2a1d08';
    g.font = `600 ${Math.round(h * 0.15)}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText('VU', cx, h * 0.62);
    g.font = `700 ${Math.round(h * 0.12)}px "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'left';
    g.fillText(name, w * 0.07, h * 0.86);
    // the needle, with a soft shadow on the face
    const na = ang(Math.max(-0.02, Math.min(1.04, at)));
    const tip = r + h * 0.05;
    g.save();
    g.shadowColor = 'rgba(0,0,0,.35)';
    g.shadowBlur = 3 * dpr;
    g.shadowOffsetX = 2 * dpr;
    g.shadowOffsetY = 2 * dpr;
    g.strokeStyle = '#141414';
    g.lineWidth = 1.6 * dpr;
    g.beginPath();
    g.moveTo(cx + Math.cos(na) * h * 0.2, cy + Math.sin(na) * h * 0.2);
    g.lineTo(cx + Math.cos(na) * tip, cy + Math.sin(na) * tip);
    g.stroke();
    g.restore();
    // the pivot's cover
    const pv = g.createRadialGradient(cx, h, 0, cx, h, h * 0.22);
    pv.addColorStop(0, '#3a3a3a');
    pv.addColorStop(1, '#111');
    g.fillStyle = pv;
    g.beginPath();
    g.arc(cx, h, h * 0.2, Math.PI, 0);
    g.fill();
    // glass: a faint reflection across the top
    const gl = g.createLinearGradient(0, 0, 0, h * 0.5);
    gl.addColorStop(0, 'rgba(255,255,255,.28)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl;
    g.fillRect(0, 0, w, h * 0.5);
  }
};
