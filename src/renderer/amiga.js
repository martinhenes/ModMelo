'use strict';

/*
  Amiga mode: the player as windows on an Amiga Workbench screen, in the manner of the module
  players of the early 90s. A theme turns it on ("layout": "amiga" in its entry; extplugins.js
  applyTheme calls amigaMode.set). The windows are the player's own parts:
    player    time and position in its title, name and type, two rows of buttons, the playlist
    info      name, type, size, comment and the samples or instruments of a module
    spectrum, mono, filled   the scopes (the Analyzer's analysers, drawn in black on grey)
    prefs     settings ModMelo has (repeat, shuffle, stereo, player for .MOD, endless length,
              subsongs, smooth pause, the scopes), with Save, Use and Cancel
  The player starts in its usual views, in the theme's look; the button "Workbench" in the top bar
  opens the desktop. Its icons lead back to a view (archives, radio, plugins, settings), the gadget
  at the right of its title to the last one. Window places are kept in settings.amigaWins.
  Not on Android: no room for windows there.
*/
const AMIGA_WINS = {
  player: { title: '', x: 470, y: 96, w: 300, h: 400, open: true, resize: true },
  info: { title: 'Info', x: 100, y: 96, w: 350, h: 380, open: true, resize: true },
  prefs: { title: 'Prefs', x: 790, y: 6, w: 450, h: 480, open: false },
  spectrum: { title: 'SpectrumScope', x: 100, y: 500, w: 340, h: 170, open: true, resize: true },
  mono: { title: 'MonoScope', x: 466, y: 500, w: 340, h: 170, open: true, resize: true },
  filled: { title: 'Filled MonoScope', x: 832, y: 500, w: 340, h: 170, open: false, resize: true }
};

// the floppy-disk icon of the desktop (drawn here, 4 colours)
const AMIGA_DISK = `<svg viewBox="0 0 32 32" width="40" height="40" shape-rendering="crispEdges">
  <rect x="3" y="3" width="26" height="26" fill="#000"/><rect x="5" y="5" width="22" height="22" fill="#fff"/>
  <rect x="9" y="5" width="14" height="9" fill="#000"/><rect x="18" y="6" width="3" height="6" fill="#fff"/>
  <rect x="8" y="17" width="16" height="10" fill="#6688bb"/><rect x="10" y="19" width="12" height="1" fill="#fff"/>
  <rect x="10" y="22" width="12" height="1" fill="#fff"/></svg>`;

// the transport buttons' symbols: pixel shapes on a 16×12 grid, drawn centred in the button
const amigaIcon = (rects) => `<svg class="aw-ico" viewBox="0 0 16 12" width="16" height="12" shape-rendering="crispEdges">${rects
  .map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`)
  .join('')}</svg>`;
// a triangle of rows, pointing right (dir 1) or left (dir -1), from column x
const amigaTri = (x, dir, size = 5) => {
  const r = [];
  for (let i = 0; i < size; i++) {
    const w = size - i;
    const y0 = 1 + i;
    const y1 = 11 - i - 1;
    r.push([dir > 0 ? x + i : x + size - 1 - i, y0, 1, y1 - y0 + 1]);
    void w;
  }
  return r;
};
const AMIGA_ICON = {
  prev: amigaIcon([[1, 1, 2, 10], ...amigaTri(3, -1), ...amigaTri(8, -1)]),
  subPrev: amigaIcon([[3, 1, 2, 10], ...amigaTri(6, -1)]),
  rew: amigaIcon([...amigaTri(2, -1), ...amigaTri(8, -1)]),
  play: amigaIcon([...amigaTri(5, 1, 6)]),
  ff: amigaIcon([...amigaTri(3, 1), ...amigaTri(9, 1)]),
  subNext: amigaIcon([...amigaTri(5, 1), [11, 1, 2, 10]]),
  next: amigaIcon([...amigaTri(3, 1), ...amigaTri(8, 1), [13, 1, 2, 10]]),
  pause: amigaIcon([[4, 2, 3, 8], [9, 2, 3, 8]]),
  eject: amigaIcon([...[0, 1, 2, 3, 4].map((i) => [3 + i, 6 - i, 10 - i * 2, 1]), [3, 8, 10, 2]]),
  info: amigaIcon([[7, 0, 2, 2], [6, 4, 3, 1], [7, 5, 2, 5], [6, 10, 4, 1]])
};

const amigaMode = {
  on: false,
  out: true, // the usual views are shown, the desktop waits for its button
  el: null,
  wins: {},
  z: 10,
  timer: 0,
  raf: 0,
  sel: null, // the picked row of the playlist window
  sig: '',

  get able() {
    return typeof api !== 'undefined' && !api.mobile;
  },

  // ------------------------------------------------------------------ on / off
  set(on) {
    on = !!on && this.able;
    if (on === this.on) return;
    this.on = on;
    if (on) {
      this.build();
      this.out = true;
    } else if (this.el) {
      this.stop();
      this.el.remove();
      this.el = null;
      this.wins = {};
      const b = document.getElementById('btnWorkbench');
      if (b) b.remove();
    }
    this.show();
  },

  // The mini player and the thin bar (and any window as short as they are) have no room for
  // the desktop: there the theme's player shows as it is, the desktop waits for the full window
  compact() {
    return document.body.classList.contains('mini') || document.body.classList.contains('strip') || matchMedia(MINI_MQ).matches;
  },

  show() {
    if (!this.mq) {
      this.mq = matchMedia(MINI_MQ);
      this.mq.addEventListener('change', () => this.on && this.show());
    }
    const desk = this.on && !this.out && !this.compact();
    document.documentElement.classList.toggle('amiga-desk', desk);
    if (this.el) this.el.classList.toggle('hidden', !desk);
    const b = document.getElementById('btnWorkbench');
    if (b) b.classList.toggle('hidden', !this.on || desk);
    if (desk) this.start();
    else this.stop();
  },

  // an icon: the usual view, with the way back in the top bar
  leave(view) {
    this.out = true;
    this.show();
    if (view) showView(view);
  },

  back() {
    this.out = false;
    this.show();
  },

  // ------------------------------------------------------------------ the screen
  build() {
    const el = document.createElement('div');
    el.id = 'amiga';
    el.className = 'amiga';
    // the third: only in the simple or in the advanced view (simple.css)
    const icons = [
      ['home', T('nav.home'), 'simple-only'],
      ['archives', T('nav.archives'), 'adv'],
      ['radio', T('nav.radio')],
      ['playlist', T('nav.playlist')],
      ['plugins', T('nav.plugins'), 'adv'],
      ['settings', T('nav.settings')]
    ];
    el.innerHTML = `<div class="am-screen-title"><span>ModMelo ${esc((typeof appInfo !== 'undefined' && appInfo && appInfo.version) || '')} · Amiga Workbench</span><button type="button" class="am-gadget am-depth" title="${esc(T('ar.back'))}" aria-label="${esc(T('ar.back'))}"></button></div>
      <div class="am-icons">${icons.map(([v, l, cls = '']) => `<button type="button" class="am-icon ${cls}" data-view="${v}">${AMIGA_DISK}<span>${esc(l)}</span></button>`).join('')}</div>`;
    document.body.appendChild(el);
    this.el = el;
    el.addEventListener('dblclick', (e) => {
      const ic = e.target.closest('.am-icon');
      if (ic) this.leave(ic.dataset.view);
    });
    el.addEventListener('click', (e) => {
      const ic = e.target.closest('.am-icon');
      if (ic) {
        el.querySelectorAll('.am-icon').forEach((x) => x.classList.toggle('sel', x === ic));
        return;
      }
    });
    el.querySelector('.am-screen-title .am-depth').addEventListener('click', () => this.leave());
    // the way to the desktop from the usual views
    if (!document.getElementById('btnWorkbench')) {
      const b = document.createElement('button');
      b.id = 'btnWorkbench';
      b.type = 'button';
      b.className = 'btn hidden';
      b.textContent = 'Workbench';
      b.addEventListener('click', () => this.back());
      const top = document.querySelector('.topbar');
      if (top) top.appendChild(b);
    }
    for (const id of Object.keys(AMIGA_WINS)) {
      const st = this.saved(id);
      if (st.open) this.open(id);
    }
  },

  // the screen title bar's height (taller on macOS, for the window's own buttons)
  titleH() {
    const t = this.el && this.el.querySelector('.am-screen-title');
    return t ? t.offsetHeight : 22;
  },

  saved(id) {
    const def = AMIGA_WINS[id];
    const s = (state.settings.amigaWins || {})[id] || {};
    return { x: s.x ?? def.x, y: s.y ?? def.y, w: s.w ?? def.w, h: s.h ?? def.h, open: s.open ?? def.open };
  },

  keep(id, patch) {
    const all = { ...(state.settings.amigaWins || {}) };
    all[id] = { ...this.saved(id), ...patch };
    state.settings.amigaWins = all;
    scheduleSave();
  },

  // ------------------------------------------------------------------ windows
  open(id) {
    if (this.wins[id]) {
      this.front(this.wins[id]);
      return;
    }
    const def = AMIGA_WINS[id];
    const st = this.saved(id);
    const w = document.createElement('div');
    w.className = `aw aw-${id}${def.resize ? ' aw-resize' : ''}`;
    w.dataset.win = id;
    w.style.left = `${st.x}px`;
    w.style.top = `${Math.max(this.titleH(), st.y)}px`;
    w.style.width = `${st.w}px`;
    w.style.height = `${st.h}px`;
    w.innerHTML = `<div class="aw-title"><button type="button" class="aw-close" aria-label="Close"></button><span class="aw-t">${esc(def.title)}</span><button type="button" class="aw-depth" aria-label="Depth"></button></div><div class="aw-body"></div>${def.resize ? '<div class="aw-size"></div>' : ''}`;
    this.el.appendChild(w);
    const p = { id, el: w, body: w.querySelector('.aw-body'), title: w.querySelector('.aw-t') };
    this.wins[id] = p;
    this.front(p);
    w.addEventListener('pointerdown', () => this.front(p), true);
    w.querySelector('.aw-close').addEventListener('click', () => this.close(id));
    w.querySelector('.aw-depth').addEventListener('click', (e) => {
      e.stopPropagation();
      this.back2(p);
    });
    this.drag(p, w.querySelector('.aw-title'), false);
    if (def.resize) this.drag(p, w.querySelector('.aw-size'), true);
    this[`fill_${id}`](p);
    this.keep(id, { open: true });
    this.sig = '';
  },

  close(id) {
    const p = this.wins[id];
    if (!p) return;
    p.el.remove();
    delete this.wins[id];
    this.keep(id, { open: false });
  },

  front(p) {
    p.el.style.zIndex = String(++this.z);
    for (const o of Object.values(this.wins)) o.el.classList.toggle('active', o === p);
  },

  // the depth gadget: to the back of the others
  back2(p) {
    const zs = Object.values(this.wins).map((o) => Number(o.el.style.zIndex) || 0);
    p.el.style.zIndex = String(Math.min(...zs) - 1);
  },

  // moving by the title bar, sizing by the corner
  drag(p, handle, size) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const r = p.el.getBoundingClientRect();
      const host = this.el.getBoundingClientRect();
      const sx = e.clientX;
      const sy = e.clientY;
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        if (size) {
          p.el.style.width = `${Math.max(180, r.width + ev.clientX - sx)}px`;
          p.el.style.height = `${Math.max(90, r.height + ev.clientY - sy)}px`;
        } else {
          const x = Math.min(Math.max(0, r.left - host.left + ev.clientX - sx), host.width - 60);
          const y = Math.min(Math.max(this.titleH(), r.top - host.top + ev.clientY - sy), host.height - 24);
          p.el.style.left = `${x}px`;
          p.el.style.top = `${y}px`;
        }
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        const b = p.el.getBoundingClientRect();
        this.keep(p.id, { x: Math.round(b.left - host.left), y: Math.round(b.top - host.top), w: Math.round(b.width), h: Math.round(b.height) });
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  },

  // ------------------------------------------------------------------ the player window
  fill_player(p) {
    const B = (cmd, label, tip) => `<button type="button" class="aw-btn" data-cmd="${cmd}" title="${esc(tip)}">${label}</button>`;
    p.body.innerHTML = `
      <div class="aw-box aw-np"><div>Name: <span class="aw-name"></span></div><div>Type: <span class="aw-type"></span></div></div>
      <div class="aw-row aw-transport">
        ${B('prev', AMIGA_ICON.prev, T('tip.prev'))}${B('subPrev', AMIGA_ICON.subPrev, 'Previous subsong')}${B('rew', AMIGA_ICON.rew, '−10 s')}${B('play', AMIGA_ICON.play, T('tip.play'))}${B('ff', AMIGA_ICON.ff, '+10 s')}${B('subNext', AMIGA_ICON.subNext, 'Next subsong')}${B('next', AMIGA_ICON.next, T('tip.next'))}${B('pause', AMIGA_ICON.pause, 'Pause')}${B('eject', AMIGA_ICON.eject, T('tip.addFiles'))}${B('info', AMIGA_ICON.info, 'Info')}
      </div>
      <div class="aw-row aw-tools">
        <span class="aw-slider aw-vol" title="${esc(document.getElementById('volumeBar')?.getAttribute('aria-label') || 'Volume')}"><span class="aw-knob"></span></span>
        ${B('new', 'New', T('tip.clear'))}${B('add', 'Add', T('tip.addFolder'))}${B('del', 'Del', 'Delete')}${B('prg', 'Prg', T('nav.playlist'))}${B('mix', 'M', T('tip.shuffle'))}${B('rep', 'S', T('tip.repeat'))}${B('prefs', 'Pr', 'Prefs')}
      </div>
      <div class="aw-list-wrap aw-sunken"><div class="aw-list"></div></div>`;
    p.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cmd]');
      if (b) this.cmd(b.dataset.cmd);
      const row = e.target.closest('.aw-li');
      if (row) {
        this.sel = row.dataset.id;
        p.body.querySelectorAll('.aw-li').forEach((x) => x.classList.toggle('sel', x === row));
      }
    });
    p.body.addEventListener('dblclick', (e) => {
      const row = e.target.closest('.aw-li');
      if (row) playTrack(row.dataset.id);
    });
    // the volume: a horizontal proportional gadget
    const vol = p.body.querySelector('.aw-vol');
    const setFrom = (ev) => {
      const r = vol.getBoundingClientRect();
      setVolume(Math.min(1, Math.max(0, (ev.clientX - r.left - 6) / (r.width - 12))));
      this.update();
    };
    vol.addEventListener('pointerdown', (ev) => {
      vol.setPointerCapture(ev.pointerId);
      setFrom(ev);
      const mv = (e2) => setFrom(e2);
      const up = () => {
        vol.removeEventListener('pointermove', mv);
        vol.removeEventListener('pointerup', up);
      };
      vol.addEventListener('pointermove', mv);
      vol.addEventListener('pointerup', up);
    });
  },

  cmd(c) {
    const t = currentTrack();
    const sub = (d) => {
      if (media === chip && chip.meta && chip.meta.subs > 1) chip.setSubsong(chip.meta.sub + d);
    };
    const seek = (d) => {
      if (isFinite(media.duration)) media.currentTime = Math.min(Math.max(0, media.currentTime + d), Math.max(0, media.duration - 0.5));
    };
    switch (c) {
      case 'prev': prev(); break;
      case 'next': next(false); break;
      case 'subPrev': sub(-1); break;
      case 'subNext': sub(1); break;
      case 'rew': seek(-10); break;
      case 'ff': seek(10); break;
      case 'play':
        if (media.paused) {
          if (t) togglePlay();
          else if (state.playlist.length) playTrack(state.playlist[0].id);
        }
        break;
      case 'pause': if (!media.paused) togglePlay(); break;
      case 'eject': addFiles(); break;
      case 'add': addFolder(); break;
      case 'new': clearPlaylist(); break;
      case 'del': if (this.sel) removeTracks([this.sel]); break;
      case 'prg': this.leave('playlist'); break;
      case 'mix': toggleShuffle(); break;
      case 'rep': cycleRepeat(); break;
      case 'prefs': this.open('prefs'); break;
      case 'info': this.wins.info ? this.close('info') : this.open('info'); break;
      default:
    }
    this.update();
  },

  // ------------------------------------------------------------------ the info window
  fill_info(p) {
    p.body.innerHTML = '<div class="aw-list-wrap aw-sunken"><div class="aw-info"></div></div>';
  },

  infoLines() {
    const t = currentTrack();
    if (!t) return [['Name:', '–']];
    const m = media === tracker && tracker.meta ? tracker.meta : null;
    const lines = [['Name:', t.title || fileNameOf(t)], ['Type:', codecName(t)]];
    if (t.size) lines.push(['Size:', String(t.size)]);
    if (t.artist) lines.push(['Author:', t.artist]);
    lines.push(['Comment:', '']);
    const names = m ? (m.samples || []).concat(m.instruments && m.instruments.length ? [] : []) : [];
    const msg = m && m.message ? m.message.split(/\r?\n/) : [];
    if (names.some((x) => x && x.trim())) names.forEach((n, i) => lines.push([String(i + 1).padStart(2, '0'), n || '']));
    else msg.forEach((n, i) => lines.push([String(i + 1).padStart(2, '0'), n]));
    return lines;
  },

  // ------------------------------------------------------------------ the scopes
  fill_spectrum(p) {
    p.body.innerHTML = '<div class="aw-scope aw-sunken"><canvas></canvas></div>';
    p.canvas = p.body.querySelector('canvas');
  },
  fill_mono(p) {
    this.fill_spectrum(p);
  },
  fill_filled(p) {
    this.fill_spectrum(p);
  },

  drawScopes() {
    const ids = ['spectrum', 'mono', 'filled'].filter((id) => this.wins[id]);
    if (!ids.length || typeof viz === 'undefined' || !viz.an) return;
    const playing = !media.paused;
    for (const id of ids) {
      const c = this.wins[id].canvas;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (!w || !h) continue;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const g = c.getContext('2d');
      g.fillStyle = '#aaaaaa';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#000';
      g.strokeStyle = '#000';
      if (!playing) continue;
      if (id === 'spectrum') {
        const bars = Number(state.settings.amigaBars) || 64;
        const n = viz.an.frequencyBinCount;
        this.fbuf = this.fbuf && this.fbuf.length === n ? this.fbuf : new Uint8Array(n);
        viz.an.getByteFrequencyData(this.fbuf);
        const bw = w / bars;
        const top = Math.min(n, Math.floor(n * 0.5));
        for (let i = 0; i < bars; i++) {
          // a log scale of frequencies, as the ear hears
          const a = Math.floor(Math.pow(top, i / bars));
          const b = Math.max(a + 1, Math.floor(Math.pow(top, (i + 1) / bars)));
          let m = 0;
          for (let k = a; k < b; k++) if (this.fbuf[k] > m) m = this.fbuf[k];
          const bh = Math.round((m / 255) * (h - 2));
          g.fillRect(Math.round(i * bw) + 1, h - bh, Math.max(1, Math.round(bw) - 1), bh);
        }
      } else {
        const an = viz.anL || viz.an;
        const n = an.fftSize;
        this.tbuf = this.tbuf && this.tbuf.length === n ? this.tbuf : new Float32Array(n);
        an.getFloatTimeDomainData(this.tbuf);
        const step = this.tbuf.length / w;
        const mid = h / 2;
        if (id === 'mono') {
          g.lineWidth = 2;
          g.beginPath();
          for (let x = 0; x < w; x++) {
            const v = this.tbuf[Math.floor(x * step)] || 0;
            const y = mid - v * mid * 0.95;
            if (x) g.lineTo(x, y);
            else g.moveTo(x, y);
          }
          g.stroke();
        } else {
          for (let x = 0; x < w; x++) {
            let m = 0;
            for (let k = Math.floor(x * step); k < Math.floor((x + 1) * step); k++) {
              const a = Math.abs(this.tbuf[k] || 0);
              if (a > m) m = a;
            }
            const hh = Math.max(1, Math.round(m * mid * 0.95));
            g.fillRect(x, mid - hh, 1, hh * 2);
          }
        }
      }
    }
  },

  // ------------------------------------------------------------------ the prefs window
  fill_prefs(p) {
    const s = state.settings;
    this.prefsWas = {
      repeat: state.repeat,
      shuffle: state.shuffle,
      stereo: s.modStereo,
      fade: !!s.fade,
      autoSub: !!s.autoSubsong,
      len: s.chipLength,
      engine: (document.getElementById('modEngineSelect') || {}).value
    };
    p.body.innerHTML = `<div class="aw-prefs aw-sunken">
      <div class="ap-row"><span>Play</span><button type="button" class="aw-cycle" data-p="repeat"></button></div>
      <div class="ap-row"><span>Random play</span><button type="button" class="aw-check" data-p="shuffle"></button></div>
      <div class="ap-row"><span>Stereo level</span><button type="button" class="aw-cycle" data-p="stereo"></button></div>
      <div class="ap-row"><span>Player for .MOD</span><button type="button" class="aw-cycle" data-p="engine"></button></div>
      <div class="ap-row"><span>Endless tracks</span><button type="button" class="aw-cycle" data-p="len"></button></div>
      <div class="ap-row"><span>Play all subsongs</span><button type="button" class="aw-check" data-p="autoSub"></button></div>
      <div class="ap-row"><span>Smooth pause</span><button type="button" class="aw-check" data-p="fade"></button></div>
      <div class="ap-head">Scopes:</div>
      <div class="ap-row"><span>Spectrum</span><button type="button" class="aw-check" data-p="w:spectrum"></button></div>
      <div class="ap-row"><span>Mono</span><button type="button" class="aw-check" data-p="w:mono"></button></div>
      <div class="ap-row"><span>Filled mono</span><button type="button" class="aw-check" data-p="w:filled"></button></div>
      <div class="ap-row"><span>No. of bars</span><button type="button" class="aw-cycle" data-p="bars"></button></div>
    </div>
    <div class="aw-row ap-foot">${['Save', 'Use', 'Cancel'].map((x) => `<button type="button" class="aw-btn" data-pf="${x}">${x}</button>`).join('')}</div>`;
    p.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-p]');
      if (b) {
        this.pref(b.dataset.p);
        this.renderPrefs();
      }
      const f = e.target.closest('[data-pf]');
      if (f) {
        if (f.dataset.pf === 'Cancel') this.prefsRevert();
        this.close('prefs');
      }
    });
    this.renderPrefs();
  },

  // the controls of the usual settings page do the work (their handlers stay the one place)
  pref(k) {
    const s = state.settings;
    const click = (sel) => {
      const el = document.querySelector(sel);
      if (el) el.click();
    };
    const cycle = (list, cur) => list[(list.indexOf(cur) + 1) % list.length];
    if (k === 'repeat') cycleRepeat();
    else if (k === 'shuffle') toggleShuffle();
    else if (k === 'stereo') click(`#stereoSeg button[data-stereo="${cycle([100, 60, 30], s.modStereo)}"]`);
    else if (k === 'len') click(`#chipLenSeg button[data-len="${cycle([120, 180, 300, 600], s.chipLength)}"]`);
    else if (k === 'engine') {
      const sel = document.getElementById('modEngineSelect');
      if (sel) {
        const opts = [...sel.options].map((o) => o.value);
        sel.value = cycle(opts, sel.value);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (k === 'fade' || k === 'autoSub') {
      const el = document.getElementById(k === 'fade' ? 'setFade' : 'setAutoSub');
      if (el) {
        el.checked = !el.checked;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (k === 'bars') setSetting('amigaBars', cycle([16, 32, 64, 128], Number(s.amigaBars) || 64));
    else if (k.startsWith('w:')) {
      const id = k.slice(2);
      if (this.wins[id]) this.close(id);
      else this.open(id);
    }
  },

  prefsRevert() {
    const w = this.prefsWas;
    if (!w) return;
    let guard = 3;
    while (state.repeat !== w.repeat && guard--) cycleRepeat();
    if (state.shuffle !== w.shuffle) toggleShuffle();
    const s = state.settings;
    if (s.modStereo !== w.stereo) document.querySelector(`#stereoSeg button[data-stereo="${w.stereo}"]`)?.click();
    if (s.chipLength !== w.len) document.querySelector(`#chipLenSeg button[data-len="${w.len}"]`)?.click();
    for (const [key, id] of [['fade', 'setFade'], ['autoSub', 'setAutoSub']]) {
      const el = document.getElementById(id);
      if (el && el.checked !== w[key]) {
        el.checked = w[key];
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    const sel = document.getElementById('modEngineSelect');
    if (sel && w.engine && sel.value !== w.engine) {
      sel.value = w.engine;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  },

  renderPrefs() {
    const p = this.wins.prefs;
    if (!p) return;
    const s = state.settings;
    const sel = document.getElementById('modEngineSelect');
    const v = {
      repeat: { all: 'List repeatedly', one: 'Repeat song', off: 'Play list once' }[state.repeat],
      stereo: `${s.modStereo === 100 ? 'Amiga (100 %)' : `${s.modStereo} %`}`,
      engine: sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '',
      len: fmtTime(s.chipLength || 180),
      bars: String(Number(s.amigaBars) || 64)
    };
    const c = {
      shuffle: state.shuffle,
      autoSub: !!s.autoSubsong,
      fade: !!s.fade,
      'w:spectrum': !!this.wins.spectrum,
      'w:mono': !!this.wins.mono,
      'w:filled': !!this.wins.filled
    };
    p.body.querySelectorAll('.aw-cycle').forEach((b) => (b.textContent = v[b.dataset.p] || ''));
    p.body.querySelectorAll('.aw-check').forEach((b) => b.classList.toggle('on', !!c[b.dataset.p]));
  },

  // ------------------------------------------------------------------ keeping up
  update() {
    const t = currentTrack();
    const pw = this.wins.player;
    if (pw) {
      const idx = t ? state.playlist.indexOf(t) + 1 : 0;
      const cur = isFinite(media.currentTime) ? media.currentTime : 0;
      const mm = Math.floor(cur / 60);
      const ss = Math.floor(cur % 60);
      pw.title.textContent = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}  #${idx}/${state.playlist.length}`;
      pw.body.querySelector('.aw-name').textContent = t ? t.title || fileNameOf(t) : '';
      pw.body.querySelector('.aw-type').textContent = t ? codecName(t) : '';
      const knob = pw.body.querySelector('.aw-knob');
      if (knob) knob.style.left = `calc(${Math.round(state.volume * 100)}% - ${Math.round(state.volume * 16)}px)`;
      // the list again only when it changed
      const sig = `${state.playlist.length}:${state.currentId}:${state.playlist.map((x) => x.id).join(',')}`;
      if (sig !== this.sig) {
        this.sig = sig;
        const list = pw.body.querySelector('.aw-list');
        list.innerHTML = state.playlist
          .map((x) => `<div class="aw-li${x.id === state.currentId ? ' cur' : ''}${x.id === this.sel ? ' sel' : ''}" data-id="${esc(x.id)}">${esc((x.artist ? `${x.artist}/` : '') + (x.title || fileNameOf(x)))}</div>`)
          .join('');
        const curEl = list.querySelector('.aw-li.cur');
        if (curEl) curEl.scrollIntoView({ block: 'nearest' });
      }
      pw.el.querySelectorAll('[data-cmd="mix"]').forEach((b) => b.classList.toggle('on', state.shuffle));
      pw.el.querySelectorAll('[data-cmd="rep"]').forEach((b) => b.classList.toggle('on', state.repeat !== 'off'));
    }
    const iw = this.wins.info;
    if (iw) {
      const lines = this.infoLines();
      const key = JSON.stringify(lines);
      if (key !== iw.key) {
        iw.key = key;
        iw.body.querySelector('.aw-info').innerHTML = lines.map(([a, b]) => `<div class="ai-l"><span>${esc(a)}</span> ${esc(b)}</div>`).join('');
      }
    }
    if (this.wins.prefs) this.renderPrefs();
  },

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.update(), 250);
    this.update();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.drawScopes();
    };
    this.raf = requestAnimationFrame(loop);
  },

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
};
