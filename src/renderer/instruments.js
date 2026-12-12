'use strict';
/*
  "Detect instruments" tab of the pattern view: the instruments of the song as
  numbered sources (1, 2, 3…) and exactly when each one sounds.

  The sound that plays goes from the visualizer source (viz.src) through
  capture.worklet.js to instruments.worker.js, which learns the spectral shapes of
  the song (a shape moves up and down with the note) and reports every 11.6 ms how
  strongly each source sounds and at which pitch. Results are kept per song, so
  jumping back shows (and plays over) what was already detected.

  The timeline shows at most INST.SPAN seconds and moves horizontally: the play
  position stays at INST.HEAD of the width while the music runs under it.
  Loaded before renderer.js; uses its globals (state, media, viz, T, …) at run time.
*/
const INST = {
  HOP: 256 / 22050, // seconds per frame (the worker's grid)
  CHUNK: 512, // frames per stored chunk
  COL: 0.1, // seconds per loudness column
  ON: 0.35, // strength (0..1) from which a source counts as sounding
  SPAN: 15, // longest stretch of time shown
  HEAD: 0.75, // play position, as a share of the width
  KEEP: 20, // songs whose results are kept in memory
  SAVE_EVERY: 15000, // ms between saves of a song's results while it plays
  COVERED: 0.97, // share of the next second already analysed from which no analysis runs
  PULSE: 100, // ms between looks at the playback while the tab is open (also with the window hidden)
  FORMAT: 1, // version of the saved results
  WAVE_H: 44,
  ROW_H: 30,
  ROW_GAP: 6,
  GUTTER: 58,
  AXIS_H: 22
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
  drawnSig: '',
  badge: '',

  // The tab is offered only for MP3 and WAV files (not modules, chip tunes or streams)
  applies() {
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

  // Called by patternView.show() while this tab is open
  show() {
    this.applyTab();
    this.ensure();
    this.redraw();
  },

  hide() {
    this.applyTab();
    this.release();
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

  // The tab is open in the pattern view (the window may be hidden)
  active() {
    return state.view === 'pattern' && this.tabOn();
  },

  visible() {
    return this.active() && !document.hidden;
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
    if (d.cmd !== 'state') song.dirty = true;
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
    if (!this.raf && !document.hidden) this.raf = requestAnimationFrame(() => this.frame());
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

  draw() {
    const wrap = $('#ivWrap');
    const cv = $('#ivCanvas');
    const song = this.song;
    const has = !!song;
    const dur = media.duration;
    const rows = this.rowsOf(song);
    const w = wrap.clientWidth;
    const t = this.t || 0;
    const sig = `${w}|${has}|${rows.length}|${t.toFixed(3)}|${dur}|${this.run}|${this.known}|${song && song.state}|${song && song.load}`;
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
    if (!has) {
      $('#ivSub').textContent = '';
      return;
    }
    if (sig === this.drawnSig) return;
    this.drawnSig = sig;
    const tr = currentTrack();
    const name = currentStation ? currentStation.name : tr ? tr.title : '';
    const nSrc = rows.length ? ` · ${T('iv.sources', { n: rows.length })}` : '';
    $('#ivSub').textContent = [name, (isFinite(dur) && dur > 0 ? `${fmtTime(t)} / ${fmtTime(dur)}` : fmtTime(t)) + nSrc].filter(Boolean).join(' · ');

    const c = this.colors();
    const rowsH = Math.max(1, rows.length) * (INST.ROW_H + INST.ROW_GAP);
    const h = INST.WAVE_H + 12 + rowsH + INST.AXIS_H;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.height = `${h}px`;
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    // Visible stretch of time (right of the gutter with the numbers)
    const x0 = INST.GUTTER;
    const tw = Math.max(10, w - x0);
    const finite = isFinite(dur) && dur > 0;
    const span = finite ? Math.min(INST.SPAN, Math.max(1, dur)) : INST.SPAN;
    let start = t - span * INST.HEAD;
    start = finite ? Math.max(0, Math.min(start, dur - span)) : Math.max(0, start);
    const end = start + span;
    this.view = { start, span, x0, w: tw };
    const X = (s) => x0 + ((s - start) / span) * tw;
    const rowsTop = INST.WAVE_H + 12;
    const bottom = rowsTop + rowsH - INST.ROW_GAP;

    // Grid: every second, stronger every 5
    for (let s = Math.ceil(start); s <= end; s++) {
      g.fillStyle = c.line;
      g.globalAlpha = s % 5 === 0 ? 1 : 0.45;
      g.fillRect(Math.round(X(s)), 0, 1, bottom);
    }
    g.globalAlpha = 1;

    // Loudness
    const colPx = (INST.COL / span) * tw;
    const barW = Math.max(1, Math.min(4, colPx * 0.55));
    const mid = INST.WAVE_H / 2;
    for (let col = Math.floor(start / INST.COL); col * INST.COL < end; col++) {
      const v = song.levels.get(col);
      if (v === undefined) continue;
      const at = (col + 0.5) * INST.COL;
      const bh = Math.max(2, v * (INST.WAVE_H - 4));
      g.fillStyle = at <= t ? c.accent : c.text3;
      g.globalAlpha = at <= t ? 0.9 : 0.55;
      g.beginPath();
      g.roundRect(X(at) - barW / 2, mid - bh / 2, barW, bh, barW / 2);
      g.fill();
    }
    g.globalAlpha = 1;

    // Sources: one row each; held sound faint, every onset (hit, new note) a bright stroke.
    // A source with notes draws them at their height within the row.
    const j0 = Math.max(0, Math.floor(start / INST.HOP));
    const j1 = Math.ceil(end / INST.HOP);
    const px = Math.max(1, Math.ceil(tw / 900));
    rows.forEach((r, i) => {
      const y = rowsTop + i * (INST.ROW_H + INST.ROW_GAP);
      const col = INST_COLORS[(r.id - 1) % INST_COLORS.length];
      g.fillStyle = c.track;
      g.beginPath();
      g.roundRect(x0, y, tw, INST.ROW_H, 5);
      g.fill();
      // Number and, for tonal sources, their range
      g.fillStyle = col;
      g.beginPath();
      g.roundRect(0, y + 4, 26, INST.ROW_H - 8, 6);
      g.fill();
      g.fillStyle = '#111';
      g.font = '700 12.5px system-ui, -apple-system, "Segoe UI", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(r.id), 13, y + INST.ROW_H / 2 + 0.5);
      if (r.pitched) {
        g.fillStyle = c.text3;
        g.font = '500 9.5px system-ui, -apple-system, "Segoe UI", sans-serif';
        g.textAlign = 'left';
        g.fillText(instNoteName(r.lo), 30, y + 9);
        g.fillText(instNoteName(r.hi), 30, y + INST.ROW_H - 8);
      }
      // Pitch range drawn: at least an octave, so single notes do not fill the row
      const lo = r.pitched ? Math.min(r.lo, (r.lo + r.hi) / 2 - 6) : 0;
      const hi = r.pitched ? Math.max(r.hi, (r.lo + r.hi) / 2 + 6) : 1;
      g.save();
      g.beginPath();
      g.roundRect(x0, y, tw, INST.ROW_H, 5);
      g.clip();
      g.fillStyle = col;
      let prev = 0;
      let prevPitch = 0;
      for (let j = j0 - 1; j <= j1; j++) {
        const v = this.at(song, r.id, j);
        if (!v) {
          prev = 0;
          continue;
        }
        const [a, p] = v;
        const onset = a >= INST.ON && (prev < INST.ON * 0.7 || (r.pitched && prev >= INST.ON && p !== prevPitch && Math.abs(p - prevPitch) <= 24));
        if (a >= INST.ON && j >= j0) {
          const x = X(j * INST.HOP);
          const strength = Math.min(1, a);
          if (r.pitched) {
            const yy = y + INST.ROW_H - 4 - ((p - lo) / Math.max(1, hi - lo)) * (INST.ROW_H - 8);
            g.globalAlpha = onset ? 1 : 0.3 + 0.35 * strength;
            g.fillRect(x - (onset ? 1 : 0), yy - (onset ? 3 : 1.5), onset ? 2 + px : px + 0.5, onset ? 6 : 3);
          } else {
            g.globalAlpha = onset ? 1 : 0.12 + 0.25 * strength;
            if (onset) g.fillRect(x - 1, y + 3, 2 + px, INST.ROW_H - 6);
            else g.fillRect(x, y + 8, px + 0.5, INST.ROW_H - 16);
          }
        }
        prev = a;
        prevPitch = p;
      }
      g.restore();
    });
    g.globalAlpha = 1;
    if (!rows.length) {
      g.font = '500 12.5px system-ui, -apple-system, "Segoe UI", sans-serif';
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
      g.fillText(msg, x0 + tw / 2, rowsTop + INST.ROW_H / 2, tw - 20);
    }

    // Time axis
    g.font = '500 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.fillStyle = c.text3;
    g.textBaseline = 'alphabetic';
    const step = tw / span >= 46 ? 1 : 2;
    for (let s = Math.ceil(start / step) * step; s <= end + 0.001; s += step) {
      const x = X(s);
      g.textAlign = x < x0 + 14 ? 'left' : x > w - 14 ? 'right' : 'center';
      g.fillText(fmtTime(s), x, bottom + 16);
    }

    // Play position
    g.fillStyle = c.text;
    g.fillRect(Math.round(X(t)) - 1, 0, 2, bottom);
  }
};
