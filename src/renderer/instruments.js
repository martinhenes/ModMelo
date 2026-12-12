'use strict';
/*
  Instrument detection (Settings → Instrument detection) for MP3 and WAV files in the
  pattern view: the instruments of the song as numbered sources (1, 2, 3…) and exactly
  when each one sounds. Runs while the pattern view shows such a file, on either tab: the
  Patterns tab draws the sources as channels (liveSrc in renderer.js), the Timeline tab the
  whole song, a lane per source.

  The sound that plays goes from the visualizer source (viz.src) through
  capture.worklet.js to instruments.worker.js, which learns the spectral shapes of
  the song (a shape moves up and down with the note) and reports every 11.6 ms how
  strongly each source sounds and at which pitch. Results are kept per song, so
  jumping back shows (and plays over) what was already detected.

  The timeline fits the whole song to its width; it zooms in (Ctrl/⌘ + wheel, pinch, the
  buttons) and then follows the play position, unless moved by hand a moment ago.
  Loaded before renderer.js; uses its globals (state, media, viz, T, …) at run time.
*/
const INST = {
  HOP: 256 / 22050, // seconds per frame (the worker's grid)
  CHUNK: 512, // frames per stored chunk
  COL: 0.1, // seconds per loudness column
  ON: 0.35, // strength (0..1) from which a source counts as sounding
  SPAN: 15, // length shown for a song without a known length
  KEEP: 20, // songs whose results are kept in memory
  SAVE_EVERY: 15000, // ms between saves of a song's results while it plays
  COVERED: 0.97, // share of the next second already analysed from which no analysis runs
  PULSE: 100, // ms between looks at the playback while the tab is open (also with the window hidden)
  FORMAT: 1, // version of the saved results
  GUTTER: 64, // width of the source numbers left of the timeline
  RULER_H: 30, // time labels and the band of what is analysed, above the lanes
  LANE_GAP: 6,
  LANE_DRUM: 30, // height of a lane without notes (drums, noise)
  LANE_MIN: 30, // … and the limits of a lane with notes, SEMI px per semitone in between
  LANE_MAX: 92,
  SEMI: 3,
  WAVE_LANE: 44, // loudness of the whole song, below the lanes
  MAX_PPS: 240, // closest zoom: pixels per second
  HAND_MS: 4000, // after the timeline was moved by hand it does not follow the play position for this long
  BASE_EVERY: 200 // ms between redraws of the lanes while new frames come in
};

const INST_COLORS = ['#e0a553', '#ae7ede', '#5b9be0', '#47c1a0', '#d9739f', '#e0834f', '#5fc7d9', '#8fbf5a', '#ff6b81', '#c9a6ff', '#f2d15c', '#7fd1b9', '#ff9f6b', '#9fb4ff', '#d6d6d6', '#b0e07a'];
const INST_NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const instNoteName = (m) => INST_NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

// Saved results: files in the app's data folder on the desktop (window.api.analysisSave),
// the browser's Cache Storage on the web and on Android
const instStore = {
  async name(key) {
    const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(key));
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
  url: (name) => `${location.origin}/modmelo-analysis/${name}`,
  async load(key) {
    const name = await this.name(key);
    if (api.analysisLoad) return api.analysisLoad(name);
    const res = await (await caches.open('modmelo-analysis')).match(this.url(name));
    return res ? new Uint8Array(await res.arrayBuffer()) : null;
  },
  async save(key, bytes) {
    const name = await this.name(key);
    if (api.analysisSave) return api.analysisSave(name, bytes);
    await (await caches.open('modmelo-analysis')).put(this.url(name), new Response(bytes));
    return true;
  }
};

async function instGzip(bytes, how) {
  const Stream = how === 'in' ? window.CompressionStream : window.DecompressionStream;
  if (!Stream) return null;
  const out = new Blob([bytes]).stream().pipeThrough(new Stream('gzip'));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

// Song → bytes: "MMIA", header length (u32), JSON header, then per chunk the frames analysed
// and per source strength + pitch, then the loudness columns; gzipped where possible
async function instEncode(song, dur) {
  const parts = [];
  const chunks = [];
  for (const [c, ch] of [...song.chunks].sort((a, b) => a[0] - b[0])) {
    const ids = [...ch.src.keys()];
    chunks.push([c, ids]);
    parts.push(ch.have);
    for (const id of ids) parts.push(ch.src.get(id).act, ch.src.get(id).pitch);
  }
  const cols = [...song.levels.keys()].sort((a, b) => a - b);
  const runs = [];
  for (const c of cols) {
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === c) last[1]++;
    else runs.push([c, 1]);
  }
  parts.push(Uint8Array.from(cols, (c) => Math.round(song.levels.get(c) * 255)));
  const header = new TextEncoder().encode(
    JSON.stringify({ v: INST.FORMAT, chunk: INST.CHUNK, dur, groups: [...song.groups.values()], model: song.model, chunks, levels: runs })
  );
  const size = 8 + header.length + parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(size);
  out.set([0x4d, 0x4d, 0x49, 0x41]);
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);
  let at = 8 + header.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return (await instGzip(out, 'in').catch(() => null)) || out;
}

// Bytes → { groups, model, chunks, levels }, or null when they are not results of this version
async function instDecode(bytes, dur) {
  let b = bytes;
  if (b[0] === 0x1f && b[1] === 0x8b) b = await instGzip(b, 'out');
  if (!b || b.length < 8 || b[0] !== 0x4d || b[1] !== 0x4d || b[2] !== 0x49 || b[3] !== 0x41) return null;
  const len = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + len)));
  // Another version, or another file under the same name
  if (h.v !== INST.FORMAT || h.chunk !== INST.CHUNK || Math.abs(h.dur - dur) > 1) return null;
  let at = 8 + len;
  const take = (n) => {
    const v = b.slice(at, at + n);
    at += n;
    return v;
  };
  const chunks = new Map();
  for (const [c, ids] of h.chunks) {
    const ch = { have: take(INST.CHUNK), src: new Map() };
    for (const id of ids) ch.src.set(id, { act: take(INST.CHUNK), pitch: take(INST.CHUNK) });
    chunks.set(c, ch);
  }
  const levels = new Map();
  for (const [c0, n] of h.levels) for (let i = 0; i < n; i++) levels.set(c0 + i, take(1)[0] / 255);
  return { groups: h.groups, model: h.model, chunks, levels };
}

const instView = {
  songs: new Map(), // key -> song (see songFor)
  worker: null,
  node: null,
  nodeSrc: null,
  capturing: false,
  starting: null,
  error: '',
  raf: 0,
  key: null,
  song: null,
  rawT: -1,
  rawAt: 0,
  prevT: -1,
  view: null, // what was drawn last: { start, span, x0, w } for pointer → time
  zoom: null, // pixels per second; null: the whole song fits the width
  start: 0, // time at the left edge of the timeline
  handAt: 0, // when the timeline was last moved or zoomed by hand
  base: null, // the lanes, drawn when the data or the view changed (the play position goes on top)
  baseSig: '',
  baseAt: 0,
  drawnSig: '',
  badge: '',

  // Only when turned on in the settings, and for files (MP3, WAV; not modules, chip tunes or streams)
  applies() {
    if (!state.settings.instDetect) return false;
    const t = currentTrack();
    if (!t || currentStation || t.type === 'stream' || t.type === 'module' || t.type === 'chip') return false;
    const ext = String(fileNameOf(t) || '').split('.').pop().toLowerCase();
    return ext === 'mp3' || ext === 'wav' || ext === 'wave';
  },

  tabOn() {
    return state.settings.pvTab === 'inst' && this.applies();
  },

  // Another song: the tab may appear or go away (and with it the view it shows)
  trackChanged() {
    if (state.view === 'pattern' && $('#view-pattern').classList.contains('tab-inst') !== this.tabOn()) patternView.show();
    else this.applyTab();
  },

  bind() {
    $$('#pvTabs [data-pvtab]').forEach((b) => b.addEventListener('click', () => this.setTab(b.dataset.pvtab)));
    const cv = $('#ivCanvas');
    let dragging = false;
    const seekAt = (e) => {
      const v = this.view;
      if (!v || !isFinite(media.duration) || !hasSource()) return;
      const r = cv.getBoundingClientRect();
      const x = e.clientX - r.left - v.x0;
      const t = Math.max(0, Math.min(media.duration - 0.05, v.start + (x / v.w) * v.span));
      media.currentTime = t;
      this.seeked(t);
    };
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      cv.setPointerCapture(e.pointerId);
      seekAt(e);
    });
    cv.addEventListener('pointermove', (e) => dragging && seekAt(e));
    const end = () => {
      dragging = false;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    // Sideways (trackpad, Shift + wheel) moves along the song; Ctrl/⌘ + wheel or a pinch zooms
    // around the pointer; up and down scroll the lanes
    cv.addEventListener(
      'wheel',
      (e) => {
        const v = this.view;
        if (!v) return;
        const pps = v.w / v.span;
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const x = e.clientX - cv.getBoundingClientRect().left - v.x0;
          this.zoomTo(pps * Math.exp(-e.deltaY * 0.01), v.start + x / pps, x);
        } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
          e.preventDefault();
          this.start = v.start + (e.deltaX || e.deltaY) / pps;
          this.handAt = performance.now();
          this.redraw();
        }
      },
      { passive: false }
    );
    $$('#ivZoom [data-zoom]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = this.view;
        if (!v) return;
        const pps = v.w / v.span;
        const z = b.dataset.zoom;
        if (z === 'fit') {
          this.zoom = null;
          this.handAt = 0;
          this.redraw();
          return;
        }
        // around the play position when it is in sight, else around the middle
        const t = this.t || 0;
        const at = t >= v.start && t <= v.start + v.span ? t : v.start + v.span / 2;
        this.zoomTo(pps * (z === 'in' ? 2 : 0.5), at, (at - v.start) * pps);
      })
    );
    new ResizeObserver(() => this.redraw()).observe($('#ivWrap'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.save(this.song);
      this.kick();
    });
    window.addEventListener('pagehide', () => this.save(this.song));
    this.applyTab();
  },

  setTab(tab) {
    if (state.settings.pvTab === tab) return;
    state.settings.pvTab = tab;
    scheduleSave();
    patternView.show();
  },

  applyTab() {
    const on = this.tabOn();
    $('#pvTabs').hidden = !this.applies();
    $('#view-pattern').classList.toggle('tab-inst', on);
    $$('#pvTabs [data-pvtab]').forEach((b) => {
      const sel = b.dataset.pvtab === (on ? 'inst' : 'patterns');
      b.classList.toggle('active', sel);
      b.setAttribute('aria-selected', String(sel));
    });
  },

  // Called by patternView.show() while the Timeline tab is open
  show() {
    this.applyTab();
    this.ensure();
    this.redraw();
  },

  // The Patterns tab is open (or the view went away): the analysis goes on wherever the pattern
  // view shows a file it applies to, since the patterns are drawn from its sources too
  hide() {
    this.applyTab();
    if (this.active()) this.kick();
    else this.release();
  },

  // Away from the tab nothing of it may run: the results are saved, the worker ends and the
  // capture node leaves the audio graph (through which the music itself plays on WebKit).
  // Coming back starts them again with the learned models. A hidden or covered window is not
  // away: while the tab is open the analysis goes on, only the drawing waits for the screen.
  release() {
    this.gen = (this.gen || 0) + 1;
    this.starting = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearInterval(this.timer);
    this.timer = 0;
    this.setCapture(false);
    this.save(this.song);
    if (this.node) {
      try {
        this.node.port.postMessage({ cmd: 'on', on: false });
        this.node.disconnect();
      } catch {
        /* already disconnected */
      }
      this.node = null;
    }
    if (this.mute) {
      try {
        this.mute.disconnect();
      } catch {
        /* already disconnected */
      }
      this.mute = null;
    }
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.capturing = false;
    this.nodeSrc = null;
    // Worker-side state is gone: songs without a model learn again; their results stay
    for (const song of this.songs.values()) if (!song.model) song.state = '';
  },

  // The pattern view shows a file the detection applies to, on either tab (the window may be hidden)
  active() {
    return state.view === 'pattern' && this.applies();
  },

  // The Timeline is on screen
  visible() {
    return this.active() && this.tabOn() && !document.hidden;
  },

  // ---- worker and audio tap
  ensure() {
    if (this.worker || this.starting) return;
    const gen = (this.gen = (this.gen || 0) + 1);
    this.starting = (async () => {
      try {
        vizEnsure();
        await viz.ctx.audioWorklet.addModule('capture.worklet.js');
        if (gen !== this.gen) return; // left the tab meanwhile
        this.worker = new Worker('instruments.worker.js');
        this.worker.onmessage = (e) => this.onWorker(e.data);
        this.worker.onerror = (e) => {
          this.error = e.message || 'worker';
          this.redraw();
        };
        this.node = new AudioWorkletNode(viz.ctx, 'sampl-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        // Pulled by the graph through a silent gain; nothing reaches the speakers
        this.mute = viz.ctx.createGain();
        this.mute.gain.value = 0;
        this.node.connect(this.mute);
        this.mute.connect(viz.ctx.destination);
        const ch = new MessageChannel();
        this.node.port.postMessage({ cmd: 'port', port: ch.port1 }, [ch.port1]);
        this.worker.postMessage({ cmd: 'init', port: ch.port2 }, [ch.port2]);
        for (const song of this.songs.values()) if (song.model) this.worker.postMessage({ cmd: 'restore', key: song.key, model: song.model });
      } catch (err) {
        this.error = String((err && err.message) || err);
      } finally {
        if (gen === this.gen) this.starting = null;
      }
      this.redraw();
    })();
  },

  setCapture(on) {
    if (on && this.node && viz.src !== this.nodeSrc) {
      this.unhook();
      try {
        viz.src.connect(this.node);
        this.nodeSrc = viz.src;
      } catch {
        on = false;
      }
    }
    if (on === this.capturing || !this.node) return;
    this.capturing = on;
    this.node.port.postMessage({ cmd: 'on', on });
    if (!on) {
      if (this.worker) this.worker.postMessage({ cmd: 'anchor', key: this.key, ctx: 0, media: 0, rate: 1, playing: false });
      this.unhook();
    }
  },

  unhook() {
    if (!this.nodeSrc) return;
    try {
      this.nodeSrc.disconnect(this.node);
    } catch {
      /* already disconnected */
    }
    this.nodeSrc = null;
  },

  seeked(t) {
    this.prevT = t;
    this.rawT = t;
    this.rawAt = performance.now();
    if (this.worker && viz.ctx) this.worker.postMessage({ cmd: 'seek', ctx: viz.ctx.currentTime });
    this.redraw();
  },

  // ---- results
  onWorker(d) {
    const song = this.songFor(d.key);
    if (d.cmd === 'state') {
      song.state = d.state;
    } else if (d.cmd === 'groups') {
      for (const g of d.groups) {
        const old = song.groups.get(g.id);
        song.groups.set(g.id, { ...g, peak: old ? old.peak : 0 });
      }
    } else if (d.cmd === 'model') {
      song.model = d.model;
    } else if (d.cmd === 'frames') {
      this.store(song, d);
    } else if (d.cmd === 'levels') {
      for (let i = 0; i < d.v.length; i++) song.levels.set(d.c0 + i, d.v[i]);
    }
    if (d.cmd !== 'state') {
      song.dirty = true;
      song.ver = (song.ver || 0) + 1;
    }
    this.drawnSig = '';
  },

  // Frames already known keep their values: what was detected the first time stays, unless the
  // worker sends them again (redo) after it learned the song's sounds better
  store(song, d) {
    const G = d.ids.length;
    for (let i = 0; i < d.n; i++) {
      const j = d.j0 + i;
      const c = Math.floor(j / INST.CHUNK);
      const at = j - c * INST.CHUNK;
      let ch = song.chunks.get(c);
      if (!ch) {
        ch = { have: new Uint8Array(INST.CHUNK), src: new Map() };
        song.chunks.set(c, ch);
      }
      if (ch.have[at] && !d.redo) continue;
      if (ch.have[at]) for (const row of ch.src.values()) row.act[at] = 0;
      ch.have[at] = 1;
      for (let g = 0; g < G; g++) {
        const id = d.ids[g];
        let row = ch.src.get(id);
        if (!row) {
          row = { act: new Uint8Array(INST.CHUNK), pitch: new Uint8Array(INST.CHUNK) };
          ch.src.set(id, row);
        }
        const a = d.act[i * G + g];
        row.act[at] = a;
        row.pitch[at] = d.pitch[i * G + g];
        const meta = song.groups.get(id);
        if (meta && a > meta.peak) meta.peak = a;
      }
    }
  },

  songFor(key) {
    let s = this.songs.get(key);
    if (!s) {
      s = {
        key,
        state: '',
        groups: new Map(),
        chunks: new Map(),
        levels: new Map(),
        model: null,
        file: null, // what the results are saved under (null: not saved, e.g. live radio)
        load: 'wait', // saved results: wait (for the duration) | loading | done
        dur: NaN,
        dirty: false,
        saving: false,
        savedAt: 0
      };
      this.songs.set(key, s);
      if (this.songs.size > INST.KEEP) {
        const old = this.songs.keys().next().value;
        this.songs.delete(old);
        if (this.worker) this.worker.postMessage({ cmd: 'forget', key: old });
      }
    }
    return s;
  },

  songKey() {
    const t = currentTrack();
    if (currentStation) return `st|${currentStation.url}`;
    return t ? `tr|${t.id}` : null;
  },

  // Name of the saved results: the song itself (file, address, CUE track), not the playlist entry,
  // so the same song added again finds them too
  fileKey() {
    if (currentStation) return null;
    const t = currentTrack();
    return t ? `${t.path || t.src || t.id}|${t.cueStart || 0}` : null;
  },

  // ---- saved results
  async loadSaved(song) {
    song.load = 'loading';
    const dur = media.duration;
    try {
      const bytes = await instStore.load(song.file);
      const got = bytes && bytes.length ? await instDecode(bytes, dur) : null;
      if (got) {
        for (const g of got.groups) song.groups.set(g.id, g);
        for (const [c, ch] of got.chunks) if (!song.chunks.has(c)) song.chunks.set(c, ch);
        for (const [c, v] of got.levels) if (!song.levels.has(c)) song.levels.set(c, v);
        song.model = got.model;
        song.state = 'ready';
        song.savedAt = performance.now();
        if (got.model && this.worker) this.worker.postMessage({ cmd: 'restore', key: song.key, model: got.model });
      }
    } catch {
      /* unreadable: analyse again */
    }
    song.load = 'done';
    song.ver = (song.ver || 0) + 1;
    this.redraw();
  },

  async save(song) {
    if (!song || !song.file || !song.dirty || song.saving || song.load !== 'done') return;
    const dur = song.dur; // the song's own length: media may already play the next one
    if (!isFinite(dur) || dur <= 0 || !song.chunks.size) return;
    song.saving = true;
    song.dirty = false;
    try {
      await instStore.save(song.file, await instEncode(song, dur));
      song.savedAt = performance.now();
    } catch {
      song.dirty = true;
    }
    song.saving = false;
  },

  // Share of the frames from t to t + len already analysed
  covered(song, t, len) {
    const dur = media.duration;
    const end = isFinite(dur) ? Math.min(t + len, dur - 0.15) : t + len;
    const j0 = Math.max(0, Math.floor(t / INST.HOP));
    const j1 = Math.floor(end / INST.HOP);
    if (j1 <= j0) return 1;
    let n = 0;
    for (let j = j0; j < j1; j++) {
      const ch = song.chunks.get(Math.floor(j / INST.CHUNK));
      if (ch && ch.have[j % INST.CHUNK]) n++;
    }
    return n / (j1 - j0);
  },

  // ---- render loop
  redraw() {
    this.drawnSig = '';
    this.kick();
  },

  // Listening runs on a timer, which goes on with the window hidden or covered (where animation
  // frames stop); drawing runs on animation frames
  kick() {
    if (!this.active()) {
      if (this.worker || this.starting || this.timer) this.release();
      return;
    }
    if (!this.timer) this.timer = setInterval(() => this.pulse(), INST.PULSE);
    if (!this.raf && this.visible()) this.raf = requestAnimationFrame(() => this.frame());
  },

  pulse() {
    if (!this.active()) {
      this.release();
      return;
    }
    if (!this.worker && !this.starting) this.ensure();
    this.tick();
  },

  frame() {
    this.raf = 0;
    if (!this.visible()) return; // the timer keeps listening
    this.pulse();
    if (!this.active()) return;
    // 30 frames a second is plenty for a 15 s timeline, unless smooth animations are on
    const now = performance.now();
    if (state.settings.smoothAnim || now - (this.drawnAt || 0) >= 30) {
      this.drawnAt = now;
      this.draw();
    }
    this.raf = requestAnimationFrame(() => this.frame());
  },

  // Song position, smoothed between the engine's position reports
  now() {
    const raw = Math.max(0, media.currentTime || 0);
    const at = performance.now();
    if (raw !== this.rawT) {
      this.rawT = raw;
      this.rawAt = at;
    }
    return media.paused ? raw : this.rawT + Math.min(0.5, (at - this.rawAt) / 1000);
  },

  tick() {
    const has = hasSource();
    const key = has ? this.songKey() : null;
    if (key !== this.key) {
      this.save(this.song);
      this.key = key;
      this.song = key ? this.songFor(key) : null;
      if (this.song && this.song.load === 'wait') this.song.file = this.fileKey();
      this.prevT = -1;
      this.drawnSig = '';
      this.zoom = null;
      this.start = 0;
    }
    const t = this.now();
    const song = this.song;
    const playing = has && !media.paused;
    const dur = media.duration;
    if (song && isFinite(dur) && dur > 0) song.dur = dur;
    if (song && song.load === 'wait') {
      // Saved results are looked up once the length is known (it tells files apart);
      // a stream without an end is not saved
      if (song.file && isFinite(dur) && dur > 0) this.loadSaved(song);
      else if (!song.file || (!isFinite(dur) && t > 2)) song.load = 'done';
    }
    if (playing && !viz.src) vizAttach();
    // Only what has not been analysed yet is analysed
    const known = !!song && song.load === 'done' && this.covered(song, t, 1) >= INST.COVERED;
    const run = playing && !!viz.src && !!this.node && !this.error && !!song && song.load === 'done' && !known;
    this.known = known;
    if (song && song.dirty && (!playing || performance.now() - song.savedAt > INST.SAVE_EVERY)) this.save(song);
    this.setCapture(run);
    if (run) {
      // A jump the engine made (seek bar, keyboard, next pattern…)
      // (against the time that passed: with the window hidden the timer may come once a second or less)
      const at = performance.now();
      const expect = this.prevT + ((at - this.prevAt) / 1000) * (media.playbackRate || 1);
      if (this.prevT >= 0 && Math.abs(t - expect) > 1) this.seeked(t);
      this.prevT = t;
      this.prevAt = at;
      this.worker.postMessage({ cmd: 'anchor', key, ctx: viz.ctx.currentTime, media: t, rate: media.playbackRate || 1, playing: true });
    }
    this.t = t;
    this.playing = playing;
    this.run = run;
  },

  // ---- drawing
  colors() {
    const cs = getComputedStyle(document.body);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    return {
      text: v('--text', '#eceef2'),
      text2: v('--text-2', '#a3a8b4'),
      text3: v('--text-3', '#6b7080'),
      track: v('--panel-2', '#1a1d23'),
      line: v('--line', '#24272f'),
      accent: v('--accent', '#2f7bff')
    };
  },

  // Sources that have sounded clearly somewhere in the song, by number
  rowsOf(song) {
    if (!song) return [];
    return [...song.groups.values()].filter((g) => g.peak >= INST.ON * 200 * 1.4).sort((a, b) => a.id - b.id);
  },

  statusText(song) {
    if (this.error) return ['error', T('iv.st.error')];
    if (this.starting) return ['loading', T('iv.st.loading')];
    if (!song) return ['', ''];
    if (this.known) return ['done', T('iv.st.saved')];
    if (this.playing && !viz.src) return ['error', T('iv.st.noaudio')];
    if (song.load === 'loading') return ['loading', T('iv.st.loading')];
    if (this.run && song.state !== 'ready') return ['loading', T('iv.st.learning')];
    return this.run ? ['live', T('iv.st.listening')] : ['paused', T('iv.st.paused')];
  },

  // Strength (0..1) and pitch of source id at frame j, or null when not analysed
  at(song, id, j) {
    const c = Math.floor(j / INST.CHUNK);
    const ch = song.chunks.get(c);
    if (!ch) return null;
    const i = j - c * INST.CHUNK;
    if (!ch.have[i]) return null;
    const row = ch.src.get(id);
    return row ? [row.act[i] / 200, row.pitch[i]] : [0, 0];
  },

  // Zoom to pps pixels per second, keeping time `at` at x pixels from the left of the timeline
  zoomTo(pps, at, x) {
    const v = this.view;
    if (!v) return;
    const fit = v.w / Math.max(1, this.total || v.span);
    const z = Math.max(fit, Math.min(INST.MAX_PPS, pps));
    this.zoom = z <= fit * 1.001 ? null : z;
    this.start = at - x / z;
    this.handAt = performance.now();
    this.redraw();
  },

  // A lane with notes is as tall as its range of notes needs
  laneH(r) {
    if (!r.pitched) return INST.LANE_DRUM;
    return Math.max(INST.LANE_MIN, Math.min(INST.LANE_MAX, (r.hi - r.lo + 4) * INST.SEMI));
  },

  // Notes of source id between frames j0 and j1: fn({ j, p, peak }, end) for every stretch in which it
  // sounds at one pitch (a source without notes: every stretch it sounds)
  notes(song, id, pitched, j0, j1, fn) {
    let n = null;
    const close = (j) => {
      if (n) fn(n, j);
      n = null;
    };
    for (let c = Math.floor(j0 / INST.CHUNK); c <= Math.floor(j1 / INST.CHUNK); c++) {
      const ch = song.chunks.get(c);
      const row = ch && ch.src.get(id);
      const base = c * INST.CHUNK;
      if (!row) {
        close(Math.max(j0, base));
        continue;
      }
      const a0 = Math.max(0, j0 - base);
      const a1 = Math.min(INST.CHUNK - 1, j1 - base);
      for (let i = a0; i <= a1; i++) {
        const a = ch.have[i] ? row.act[i] / 200 : 0;
        const p = row.pitch[i];
        const on = a >= INST.ON;
        if (n && (!on || (pitched && p !== n.p))) close(base + i);
        if (!on) continue;
        if (!n) n = { j: base + i, p, peak: a };
        else if (a > n.peak) n.peak = a;
      }
    }
    close(j1 + 1);
  },

  draw() {
    const wrap = $('#ivWrap');
    const cv = $('#ivCanvas');
    const song = this.song;
    const has = !!song;
    const dur = media.duration;
    const rows = this.rowsOf(song);
    const w = wrap.clientWidth;
    const t = this.t || 0;
    const [bcls, btxt] = this.statusText(song);
    const badge = `${bcls}|${btxt}`;
    if (badge !== this.badge) {
      this.badge = badge;
      const b = $('#ivBadge');
      b.className = `iv-badge ${bcls}`;
      b.textContent = btxt;
      b.classList.toggle('hidden', !btxt);
    }
    $('#ivEmpty').classList.toggle('hidden', has);
    cv.classList.toggle('hidden', !has);
    $('#ivZoom').classList.toggle('hidden', !has);
    if (!has) {
      $('#ivSub').textContent = '';
      return;
    }
    const finite = isFinite(dur) && dur > 0;
    const total = (this.total = finite ? dur : Math.max(INST.SPAN, t + 5));
    const x0 = INST.GUTTER;
    const tw = Math.max(10, w - x0 - 4);
    const fit = tw / total;
    const pps = this.zoom ? Math.max(fit, Math.min(INST.MAX_PPS, this.zoom)) : fit;
    const span = tw / pps;
    // Follows the play position, unless the timeline was moved by hand a moment ago
    let start = this.start;
    if (this.playing && performance.now() - this.handAt > INST.HAND_MS && (t < start || t > start + span * 0.92)) start = t - span * 0.08;
    start = this.start = Math.max(0, Math.min(start, total - span));
    this.view = { start, span, x0, w: tw };

    const lanes = rows.map((r) => this.laneH(r));
    const lanesH = Math.max(INST.LANE_DRUM, lanes.reduce((a, x) => a + x + INST.LANE_GAP, 0));
    const h = INST.RULER_H + lanesH + INST.WAVE_LANE + 6;
    const dpr = window.devicePixelRatio || 1;
    const shape = `${w}|${h}|${dpr}|${start.toFixed(4)}|${pps.toFixed(5)}|${rows.map((r) => `${r.id}:${r.lo}:${r.hi}:${r.pitched ? 1 : 0}`).join(',')}|${this.error}|${song.state}|${this.playing && !viz.src}`;
    const sig = `${shape}|${song.ver || 0}|${t.toFixed(3)}|${this.run}|${this.known}|${song.load}`;
    if (sig === this.drawnSig) return;
    this.drawnSig = sig;
    const tr = currentTrack();
    const name = currentStation ? currentStation.name : tr ? tr.title : '';
    const nSrc = rows.length ? ` · ${T('iv.sources', { n: rows.length })}` : '';
    $('#ivSub').textContent = [name, (finite ? `${fmtTime(t)} / ${fmtTime(dur)}` : fmtTime(t)) + nSrc].filter(Boolean).join(' · ');

    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.height = `${h}px`;
    }
    // The lanes: again when the view changed, and at most every BASE_EVERY ms while frames come in
    const now = performance.now();
    const baseSig = `${shape}|${song.ver || 0}`;
    if (!this.base || (baseSig !== this.baseSig && (!this.baseSig.startsWith(shape + '|') || now - this.baseAt >= INST.BASE_EVERY))) {
      this.drawBase(song, rows, lanes, { w, h, dpr, x0, tw, start, span, pps });
      this.baseSig = baseSig;
      this.baseAt = now;
    } else if (baseSig !== this.baseSig) this.drawnSig = ''; // newer frames: soon
    const g = cv.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(this.base, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Play position
    const x = x0 + (t - start) * pps;
    if (x >= x0 - 1 && x <= x0 + tw + 1) {
      g.fillStyle = this.colors().text;
      g.fillRect(Math.round(x) - 1, 4, 2, h - 8);
    }
  },

  drawBase(song, rows, lanes, { w, h, dpr, x0, tw, start, span, pps }) {
    const cv = (this.base ||= document.createElement('canvas'));
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const c = this.colors();
    const end = start + span;
    const X = (s) => x0 + (s - start) * pps;
    const font = (wt, px) => `${wt} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const j0 = Math.max(0, Math.floor(start / INST.HOP));
    const j1 = Math.ceil(end / INST.HOP);
    const lanesTop = INST.RULER_H;
    const lanesH = Math.max(INST.LANE_DRUM, lanes.reduce((a, x) => a + x + INST.LANE_GAP, 0));
    const waveTop = lanesTop + lanesH;

    // What is analysed: a band along the top
    g.fillStyle = c.track;
    g.fillRect(x0, 2, tw, 4);
    g.fillStyle = c.accent;
    g.globalAlpha = 0.7;
    let runX = -1;
    let lastX = -1;
    const flush = () => {
      if (runX >= 0) g.fillRect(runX, 2, Math.max(1, lastX - runX + 1), 4);
      runX = -1;
    };
    for (let cI = Math.floor(j0 / INST.CHUNK); cI <= Math.floor(j1 / INST.CHUNK); cI++) {
      const ch = song.chunks.get(cI);
      if (!ch) {
        flush();
        continue;
      }
      for (let i = 0; i < INST.CHUNK; i++) {
        const j = cI * INST.CHUNK + i;
        if (j < j0 || j > j1) continue;
        const px = Math.floor(X(j * INST.HOP));
        if (!ch.have[i]) flush();
        else {
          if (runX < 0) runX = px;
          lastX = px;
        }
      }
    }
    flush();
    g.globalAlpha = 1;

    // Time: labels a readable distance apart, finer ticks between
    const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((x) => x * pps >= 64) || 600;
    const minor = step / 5;
    g.font = font(500, 11);
    g.textBaseline = 'alphabetic';
    // whole multiples of the tick, so the labels never drift
    for (let k = Math.ceil(start / minor - 1e-9); k * minor <= end + 1e-6; k++) {
      const s = k * minor;
      const x = Math.round(X(s));
      const major = k % 5 === 0;
      g.fillStyle = c.line;
      g.globalAlpha = major ? 0.9 : minor * pps >= 6 ? 0.45 : 0;
      g.fillRect(x, major ? 8 : 20, 1, major ? h - 10 : 6);
      if (major) {
        g.globalAlpha = 1;
        g.fillStyle = c.text3;
        g.textAlign = x < x0 + 16 ? 'left' : x > x0 + tw - 16 ? 'right' : 'center';
        g.fillText(fmtTime(Math.round(s)), x, 21);
      }
    }
    g.globalAlpha = 1;

    // Lanes: a source with notes draws them at their height, one without notes a bar per sound,
    // as tall as it is strong
    let y = lanesTop;
    rows.forEach((r, i) => {
      const lh = lanes[i];
      const col = INST_COLORS[(r.id - 1) % INST_COLORS.length];
      g.fillStyle = c.track;
      g.beginPath();
      g.roundRect(x0, y, tw, lh, 5);
      g.fill();
      g.fillStyle = col;
      g.beginPath();
      g.roundRect(0, y + Math.max(0, (lh - 22) / 2), 26, Math.min(22, lh), 6);
      g.fill();
      g.fillStyle = '#111';
      g.font = font(700, 12.5);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(r.id), 13, y + lh / 2 + 0.5);
      if (r.pitched) {
        g.fillStyle = c.text3;
        g.font = font(500, 9.5);
        g.textAlign = 'left';
        g.fillText(instNoteName(r.hi), 30, y + 8);
        g.fillText(instNoteName(r.lo), 30, y + lh - 7);
      }
      g.save();
      g.beginPath();
      g.roundRect(x0, y, tw, lh, 5);
      g.clip();
      g.fillStyle = col;
      if (r.pitched) {
        const lo = Math.min(r.lo, (r.lo + r.hi) / 2 - 6);
        const hi = Math.max(r.hi, (r.lo + r.hi) / 2 + 6);
        const nh = Math.max(3, Math.min(6, (lh - 6) / (hi - lo + 1)));
        this.notes(song, r.id, true, j0, j1, (n, e) => {
          const x = X(n.j * INST.HOP);
          const nw = Math.max(1.5, (e - n.j) * INST.HOP * pps - 0.5);
          const yy = y + lh - 3 - nh - ((n.p - lo) / Math.max(1, hi - lo)) * (lh - 6 - nh);
          g.globalAlpha = 0.45 + 0.55 * Math.min(1, n.peak);
          if (nw > 4) {
            g.beginPath();
            g.roundRect(x, yy, nw, nh, 1.5);
            g.fill();
          } else g.fillRect(x, yy, nw, nh);
        });
      } else {
        this.notes(song, r.id, false, j0, j1, (n, e) => {
          const x = X(n.j * INST.HOP);
          const len = (e - n.j) * INST.HOP * pps;
          const bh = Math.max(3, Math.min(1, n.peak) * (lh - 6));
          const bw = Math.max(1.5, Math.min(len, 0.06 * pps));
          g.globalAlpha = 0.18;
          if (len > bw) g.fillRect(x + bw, y + lh - 3 - bh * 0.45, len - bw, bh * 0.45);
          g.globalAlpha = 0.95;
          g.fillRect(x, y + lh - 3 - bh, bw, bh);
        });
      }
      g.restore();
      g.globalAlpha = 1;
      y += lh + INST.LANE_GAP;
    });
    if (!rows.length) {
      g.font = font(500, 12.5);
      g.fillStyle = c.text3;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const msg = this.error
        ? `${T('iv.st.error')}: ${this.error}`
        : this.playing && !viz.src
          ? T('iv.noaudio')
          : song.state !== 'ready'
            ? T('iv.learning')
            : T('iv.listening');
      g.fillText(msg, x0 + tw / 2, lanesTop + INST.LANE_DRUM / 2, tw - 20);
    }

    // Loudness of the song: the loudest 0.1 s column under each pixel, mirrored
    const wh = INST.WAVE_LANE - 8;
    const mid = waveTop + 4 + wh / 2;
    g.fillStyle = c.accent;
    g.globalAlpha = 0.7;
    const peak = new Float32Array(Math.ceil(tw) + 2);
    for (let col = Math.floor(start / INST.COL); col * INST.COL < end; col++) {
      const v = song.levels.get(col);
      if (v === undefined) continue;
      const px = Math.floor(X((col + 0.5) * INST.COL) - x0);
      if (px >= 0 && px < peak.length && v > peak[px]) peak[px] = v;
    }
    const bw = Math.max(1, Math.min(3, INST.COL * pps * 0.6));
    for (let px = 0; px < peak.length; px++) {
      const v = peak[px];
      if (!v) continue;
      const bh = Math.max(1.5, v * wh);
      g.fillRect(x0 + px - bw / 2, mid - bh / 2, bw, bh);
    }
    g.globalAlpha = 1;
  }
};
