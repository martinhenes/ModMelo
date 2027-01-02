'use strict';

/* global Hls */
// window.api is provided by src/tauri/tauri-api.js (desktop) or src/mobile/android-api.js
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
// The mini player's layout: a window under 240 px high. Android has no such window (a phone
// held sideways with the keyboard up is that short), so there it never applies; its build
// (scripts/build-android.mjs) takes the same queries out of styles.css.
const MINI_MQ = window.api && window.api.noMini ? 'not all' : '(max-height: 240px)';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  playlist: [],
  currentId: null,
  selected: new Set(),
  anchorId: null,
  selecting: false,
  shuffle: false,
  repeat: 'off', // off | all | one
  volume: 0.8,
  muted: false,
  view: 'home',
  filter: '',
  history: [],
  shuffleDone: new Set(), // shuffle: the songs of the playlist played in this round (each once)
  stats: {}, // play counts: trackKey -> { n, first, last, t: the track (snapshot, for playing it) }
  radioStats: {}, // listening to radios: channel key (radioStatKey) -> { n: listens, sec, first, last, st: name, logo, track }
  playLog: [], // every counted play (the play history, up to PLAY_LOG_MAX): [time (ms), trackKey], oldest first
  playlists: [], // saved playlists: { id, name, tracks }
  favorites: [], // track snapshots marked with the heart; shown as the Favorites playlist
  // Google sync bookkeeping: when favorites / playlists were removed, when settings changed
  sync: { favRemoved: {}, plRemoved: {}, settingsAt: 0 },
  // Offline (this device only, not synced): the playlists kept on the device ({ id: true }) and
  // the downloaded file of each of their songs from an archive or online list, by trackKey
  offline: { lists: {}, files: {} },
  activePlaylist: null, // id of the saved playlist currently loaded (null = unsaved)
  mini: false,
  alwaysOnTop: false,
  settings: {
    accent: 'blue',
    density: 'comfortable',
    textSize: 1, // the text of the whole app, times this (TEXT_SIZES); of this device, not synced
    fade: true,
    barVu: true,
    smoothAnim: false,
    pvScroll: 'smooth', // pattern view while following: smooth | row | page
    pvCompact: false, // pattern view shows only the note of each cell (fits many more channels)
    pvMixer: false, // the pattern view shows the mixer instead of the patterns
    pvLiveCh: 8, // channels of the live analysis of ordinary audio: 4 | 8 | 16 | 32
    pvTab: 'patterns', // pattern view tab: patterns | inst (instrument detection)
    instDetect: false, // the instrument detection tab is offered (experimental; off: nothing of it runs)
    arScope: [], // archives ticked for searching (empty: the open archive)
    arComposer: false, // archive search by composer only
    arFmtOff: [], // formats the archive search leaves out (items of formatGroups)
    arYear: '', // archive search only music of these years: '2026' or '1985-1990' ('' any year)
    arHist: [], // the last archive searches, newest first (AR_HIST_MAX)
    arCleared: false, // the search field was emptied (its ×): it stays empty, no last search in it
    vizPanels: null, // the Visualizer's panels shown, the graphs in their order (vizPanels; null = all)
    vizInput: 'player', // the Visualizer's source: 'player' or 'mic' (an audio input, vizInput)
    vizInputDevice: '', // that input's deviceId ('' = the system's default)
    vizSizes: null, // the Visualizer's borders dragged: { rows: { panel: share }, vu: px } (vizPanels)
    vizPopTop: {}, // { spec, scope }: the Analyzer's view in a window of its own stays on top
    vizPopBounds: {}, // { spec, scope }: [x, y, width, height] of that window last time (screen pixels)
    arHintSeen: false, // the archive's left / right click hint was dismissed
    npHintSeen: false, // the Now Playing hint for the song menu (right click) was dismissed
    arAutoNext: true, // a song played from an archive (left click) is followed by the next one of its list
    arPerPage: 0, // entries on one page of an archive's list: 0 = as the archive gives them, else 25…200
    stRange: '7d', // Statistics chart: 12h | 24h | 7d | 30d | 3m
    stChart: true, // Statistics: the chart is shown (the button next to the bin hides it)
    miniViz: 'spec', // mini player's visualization: spec (spectrum) | scope (oscilloscope)
    miniVizOn: true, // the mini player shows that visualization
    vizOverlay: 'modern', // over a full-screen visualization: modern (the song and a thin line) | classic (the player bar) | orbit (orbit.js) | none | ext:<id> (a plugin for the full screen instead of it)
    vizClock: false, // the time of day over a full-screen visualization
    vizClockLook: null, // its look where changed: { color, clear, shadow, soft, font, weight, size, secs, h12 } (vizClock.LOOK)
    vizTicker: true, // a plugin's headlines (RSS) run over a full-screen visualization
    vizDemo: 'off', // the demo mode of the full screen: off | variants (of the visualization shown) | random (visualizers, each with a random variant)
    vizToolsSec: 5, // full screen: seconds without a move or a tap after which the buttons go (vizTools)
    vizToolsKeep: false, // full screen: the buttons stay, as transparent as vizToolsClear (%) says
    vizToolsClear: 60,
    vizDemoSec: 20, // seconds after which the demo mode changes it
    vizTitle: 'fit', // a title too long for it (modern): fit (smaller letters) | scroll (slides to its end and back)
    nowViz: 'scope', // Now Playing's visualization: scope (the small oscilloscope) | spec | anscope (the Visualizer's) | ext:<plugin>
    stTab: 'top', // Statistics tab: top (most played) | history (every play, newest first) | radio (time per channel)
    colWidths: {}, // side columns dragged to a width of the user's own: radio | archives | pvSamples -> px
    tagsCollapsed: false, // Now Playing: the All tags list is folded away (open by default)
    tracklistCollapsed: false, // Now Playing: the tracklist of a recorded show is folded away
    ratingCollapsed: false, // Now Playing: the rating and reviews are folded away
    upNextCollapsed: false, // Now Playing: the Up next list is folded away
    autoUpdate: true, // new versions download and install by themselves (updater)
    updateRc: false, // release candidates too (updater; the switch is hidden until asked for)
    radioStreams: {}, // "radioId:channelId" -> the stream (quality) last chosen or played there
    techOpen: false, // Now Playing: all the details of the song are shown (More), not only the format line
    modStereo: 100,
    fxOn: true, // built-in plugins: master switch (each plugin is also switched in fx)
    fx: null, // built-in plugins: { order, on, p } (effects.js fills it in)
    fxProf: null, // built-in plugins saved for one song or one kind of player (effects.js, Profiles)
    modEngine: 'openmpt', // .mod files (kept for older versions; trackerEngines.mod wins)
    trackerEngines: {}, // module format -> engine: 'openmpt' | 'pt2' | 'xmp' | 'mikmod' (MOD_ENGINES)
    engineOpts: {}, // engine -> its options changed from the defaults
    exportFormat: 'wav', // pattern view Export ▾: wav | flac | mp3 | opus | aac | vorbis | alac | aiff
    exportOpts: {}, // export format -> its settings changed from the defaults
    exportOutput: 'mix', // Export ▾ output: mix (one file) | channels (a file per channel) | instruments (stems)
    exportInstChannels: true, // stems by instrument: also a file per channel the instrument plays in
    exportInstModules: false, // stems by instrument: also the original and the isolated modules
    chipLength: 180,
    searchSites: null, // song menu search places [{ name, url with {q}, {t} or {a} }]; null = YouTube, Google, DuckDuckGo
    specType: 0,
    scopeType: 0,
    specSpeed: 1, // Analyzer spectrum: 0 slow, 1 normal, 2 fast, 3 instant (SPEC_SPEEDS)
    specPalettes: {}, // spectrum type id -> colour profile (index in Visualizers.palettes; 0 its own)
    customPal: null, // the custom profile: { dir: 'v' | 'h', stops: [{ p: 0..1, c: '#rrggbb' }] } (null: the default one)
    autoSubsong: true,
    sidebar: 'auto', // auto | rail | full
    uiMode: 'simple', // simple | advanced (simple.js); state saved before it came: advanced (loadState). This device only, not synced
    simpleOffer: false, // who came from a version without the simple view: offer it once on a touch screen (simple.js)
    lang: 'en'
  }
};

const VIEW_TITLES = {
  home: 'nav.home',
  now: 'nav.now',
  playlist: 'nav.playlist',
  pattern: 'nav.pattern',
  radio: 'nav.radio',
  archives: 'nav.archives',
  analyzer: 'nav.analyzer',
  stats: 'nav.stats',
  plugins: 'nav.plugins',
  settings: 'nav.settings'
};
const VIEW_ORDER = ['now', 'radio', 'archives', 'playlist', 'pattern', 'analyzer', 'settings', 'stats', 'plugins', 'home'];

const audio = new Audio();
audio.preload = 'auto';
audio.crossOrigin = 'anonymous';
// WebKit (the desktop build on macOS and Linux) has no captureStream(), so the analyzer
// routes files through Web Audio. Live streams cannot go that way in WebKit (they would
// turn silent), so they get an element of their own that plays straight to the speakers.
// Everywhere else this is the same element as `audio`.
const NO_CAPTURE = !('captureStream' in HTMLMediaElement.prototype);
const streamAudio = NO_CAPTURE ? new Audio() : audio;
streamAudio.preload = 'auto';
const isAudioEl = (m) => m === audio || m === streamAudio;

// Tracker modules (MOD/XM/S3M/IT…) are rendered by libopenmpt in an AudioWorklet.
// The engine mimics the parts of HTMLMediaElement the player uses.
class TrackerEngine extends EventTarget {
  constructor() {
    super();
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.loaded = false;
    this.meta = null;
    this.pos = null;
    this.node = null;
    this.gain = null;
    this.patterns = new Map();
    this.waiters = new Map();
    this._t = 0;
    this._dur = NaN;
    this._vol = 1;
    this._muted = false;
    this._init = null;
    this._load = null;
    this._lastTimeEvt = 0;
    // Pattern text comes from a worker of its own (tracker-patterns.worker.js): formatting it in
    // the worklet held up the audio thread and the sound dropped out
    this._bytes = null; // the module that plays, for that worker
    this._patGen = 0;
    this._patLoaded = 0; // the _patGen the worker has the module of
    this._patWorker = null;
    this._patFailed = 0; // the _patGen the worker could not open (-1: no worker at all)
  }

  init() {
    this._init ||= (async () => {
      vizEnsure();
      const ctx = viz.ctx;
      await ctx.audioWorklet.addModule('tracker.worklet.js');
      this.node = new AudioWorkletNode(ctx, 'sampl-tracker', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2]
      });
      this.gain = ctx.createGain();
      this.node.connect(this.gain);
      this.gain.connect(FX.input()); // built-in plugins (effects.js), then the speakers
      this.node.port.onmessage = (e) => this.onMessage(e.data);
      this.post('stereo', { val: state.settings.modStereo });
      this.post('posRate', { val: trackerPosRate() });
      this.post('loop', { on: !!this.loop });
      this.applyVolume();
    })();
    return this._init;
  }

  post(cmd, extra = {}, transfer) {
    if (this.node) this.node.port.postMessage({ cmd, ...extra }, transfer || []);
  }

  emit(type) {
    this.dispatchEvent(new Event(type));
  }

  // Repeat one: the engine goes on over the song's end by itself, without a gap (syncLoop)
  setLoop(on) {
    if (on === this.loop) return;
    this.loop = on;
    this.post('loop', { on });
  }

  // Options of one engine (MOD_ENGINES); applied at once when that engine is playing
  setOpts(engine, opts) {
    this.post('opts', { engine, opts });
  }

  async load(url, engine = 'openmpt', ext = '', opts = null) {
    await this.init();
    this.stop();
    const res = await fetch(url);
    if (!res.ok) throw new Error(T('err.load', { status: res.status }));
    const buf = await res.arrayBuffer();
    this.url = url; // kept for Export WAV, which renders its own copy
    this._bytes = buf.slice(0); // buf itself goes to the worklet
    return new Promise((resolve, reject) => {
      this._load = { resolve, reject };
      if (opts) this.post('opts', { engine, opts });
      this.post('load', { buf, engine, ext }, [buf]);
    });
  }

  onMessage(d) {
    if (d.cmd === 'pos') {
      // Positions of the previous module may still be on their way while the next one loads
      if (this._load) return;
      this._t = d.t;
      this.pos = d;
      this.emit('position');
      const now = performance.now();
      if (now - this._lastTimeEvt > 240) {
        this._lastTimeEvt = now;
        this.emit('timeupdate');
      }
    } else if (d.cmd === 'meta') {
      this._patGen++;
      this.meta = d.meta;
      this._dur = d.meta.duration || NaN;
      this._t = 0;
      this.loaded = true;
      if (this._load) this._load.resolve(d.meta);
      this._load = null;
      this.emit('durationchange');
    } else if (d.cmd === 'pattern') {
      this.gotPattern(d.idx, d.rows);
    } else if (d.cmd === 'loop') {
      if (!this._load) this.emit('looped');
    } else if (d.cmd === 'end') {
      this.paused = true;
      this.ended = true;
      this.emit('pause');
      this.emit('ended');
    } else if (d.cmd === 'err') {
      this.error = { code: 4, message: d.val };
      if (this._load) {
        this._load.reject(new Error(d.val));
        this._load = null;
      } else {
        this.emit('error');
      }
    }
  }

  play() {
    if (!this.loaded) return Promise.reject(new Error(T('err.notLoaded')));
    if (viz.ctx.state === 'suspended') viz.ctx.resume();
    if (this.ended) {
      this.post('seek', { t: 0 });
      this.ended = false;
    }
    this.paused = false;
    this.post('play');
    this.emit('play');
    this.emit('playing');
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.post('pause');
    this.emit('pause');
  }

  stop() {
    const wasPlaying = !this.paused;
    this.post('stop');
    this.paused = true;
    this.ended = false;
    this.loaded = false;
    this.meta = null;
    this.pos = null;
    this.error = null;
    this.patterns.clear();
    this._t = 0;
    this._dur = NaN;
    if (wasPlaying) this.emit('pause');
  }

  get currentTime() {
    return this._t;
  }

  set currentTime(t) {
    this._t = t;
    this.post('seek', { t });
  }

  get duration() {
    return this._dur;
  }

  get volume() {
    return this._vol;
  }

  set volume(v) {
    this._vol = v;
    this.applyVolume();
  }

  get muted() {
    return this._muted;
  }

  set muted(m) {
    this._muted = m;
    this.applyVolume();
  }

  applyVolume() {
    if (this.gain) this.gain.gain.value = this._muted ? 0 : this._vol;
  }

  setOrderRow(o, r) {
    this.post('orderRow', { o, r });
  }

  setChannelMute(ch, on) {
    this.post('mute', { ch, on });
  }

  // The mixer (meta.canVol, canPan, canTempo say whether the engine does it)
  setChannelVol(ch, val) {
    this.post('chVol', { ch, val });
  }

  setChannelPan(ch, val) {
    this.post('chPan', { ch, val });
  }

  setTempo(val) {
    this.post('tempo', { val });
  }

  setPitch(val) {
    this.post('pitch', { val });
  }

  setStereo(val) {
    this.post('stereo', { val });
  }

  gotPattern(idx, rows) {
    this.patterns.set(idx, rows);
    const w = this.waiters.get(idx);
    if (w) {
      this.waiters.delete(idx);
      w.forEach((fn) => fn(rows));
    }
  }

  getPattern(idx) {
    if (this.patterns.has(idx)) return Promise.resolve(this.patterns.get(idx));
    return new Promise((resolve) => {
      const list = this.waiters.get(idx);
      if (list) list.push(resolve);
      else {
        this.waiters.set(idx, [resolve]);
        this.requestPattern(idx);
      }
    });
  }

  requestPattern(idx) {
    const gen = this._patGen;
    if (this._patFailed === gen || this._patFailed < 0 || !this.meta || typeof Worker !== 'function') {
      this.post('pattern', { idx }); // the worklet formats it (it stalls the audio briefly)
      return;
    }
    if (!this._patWorker) {
      this._patWorker = new Worker('tracker-patterns.worker.js', { type: 'module' });
      this._patWorker.onmessage = (e) => {
        const d = e.data;
        if (d.gen !== this._patGen) return;
        if (d.cmd === 'pattern') this.gotPattern(d.idx, d.rows);
        else if (d.cmd === 'err') this.patternFallback(d.gen);
      };
      this._patWorker.onerror = () => {
        this._patWorker.terminate();
        this._patWorker = null;
        this.patternFallback(-1);
      };
    }
    if (this._patLoaded !== gen) {
      if (!this._bytes) return this.patternFallback(gen);
      this._patLoaded = gen;
      const buf = this._bytes;
      this._bytes = null; // handed over: the worker keeps it until the next song
      this._patWorker.postMessage({ cmd: 'load', gen, engine: this.meta.engine, buf }, [buf]);
    }
    this._patWorker.postMessage({ cmd: 'pattern', gen, idx });
  }

  // The worker cannot open this module (or does not run): the worklet answers what is waiting
  patternFallback(gen) {
    this._patFailed = gen;
    for (const idx of this.waiters.keys()) this.post('pattern', { idx });
  }
}

const tracker = new TrackerEngine();

// Chiptune / emulated formats (SID, NSF, SPC, VGM, AdLib, YM, SNDH, HVL, …) and
// extra codecs. A Worker runs the WebAssembly build of the original library and
// streams PCM into an AudioWorklet. Same element-like API as TrackerEngine.
const ENGINE_LIBS = {
  gme: 'Game Music Emu 0.6.5',
  sidplayfp: 'libsidplayfp 3.1.2 · reSIDfp 1.3.0',
  adplug: 'AdPlug 2.4',
  hively: 'HivelyTracker replayer 1.9',
  stsound: 'StSound (Leonard)',
  tfmx: 'libtfmxaudiodecoder 1.0.14',
  asap: 'ASAP 8.0.1',
  pt3: 'pt3player (Volutar) · Ayumi',
  ayreg: 'Ayumi · LH5 (StSound)',
  zxtune: 'ZXTune r5112 · Ayumi',
  psgplay: 'psgplay 1.0.1',
  decoders: 'minimp3 · WavPack 5.9 · Speex 1.2.1 · QOA'
};

class ChipEngine extends EventTarget {
  constructor() {
    super();
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.loaded = false;
    this.node = null;
    this.gain = null;
    this.worker = null;
    this.meta = null; // {sub, subs, duration, known, info}
    this.engineName = '';
    this._t = 0;
    this._vol = 1;
    this._muted = false;
    this._init = null;
    this._load = null;
    this._lastTimeEvt = 0;
    this._gen = 0;
  }

  init() {
    this._init ||= (async () => {
      vizEnsure();
      const ctx = viz.ctx;
      await ctx.audioWorklet.addModule('pcm.worklet.js');
      this.node = new AudioWorkletNode(ctx, 'sampl-pcm', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.gain = ctx.createGain();
      this.node.connect(this.gain);
      this.gain.connect(FX.input()); // built-in plugins (effects.js), then the speakers
      this.startWorker();
      this.node.port.onmessage = (e) => this.onWorklet(e.data);
      this.applyVolume();
    })();
    return this._init;
  }

  // The engines run in a Worker that feeds pcm.worklet.js through a MessageChannel; an
  // external input plugin ('plugin:<id>', extplugins.js) runs in a page of its own that speaks
  // the same messages
  startWorker(engine = '') {
    const plugin = String(engine).startsWith('plugin:') ? engine.slice(7) : '';
    this.workerKind = plugin ? engine : 'worker';
    this.worker = plugin ? extPlugins.inputWorker(plugin) : new Worker('chip.worker.js', { type: 'module' });
    const ch = new MessageChannel();
    this.worker.postMessage({ cmd: 'feed', port: ch.port1 }, [ch.port1]);
    this.node.port.postMessage({ cmd: 'feed', port: ch.port2 }, [ch.port2]);
    this.worker.onmessage = (e) => this.onWorker(e.data);
    this.worker.onerror = (e) => this.fail(e.message || 'Player error');
    // a new worker: the snapshots again, if they are wanted
    if (this.regsUsers && this.regsUsers.size) this.worker.postMessage({ cmd: 'regs', on: true });
    if (this.loop) this.worker.postMessage({ cmd: 'loop', on: true });
  }

  // A file that never finished loading may have the engine stuck (it runs synchronously in
  // the Worker, so later messages would wait behind it forever): stop that Worker, take a new one
  restartWorker(engine = '') {
    if (this.worker) this.worker.terminate();
    if (this._load) {
      this._load.reject(new Error('cancelled'));
      this._load = null;
    }
    this.startWorker(engine);
  }

  emit(type) {
    this.dispatchEvent(new Event(type));
  }

  fail(message) {
    this.error = { code: 4, message };
    if (this._load) {
      this._load.reject(new Error(message));
      this._load = null;
    } else {
      this.emit('error');
    }
  }

  // Register snapshots from the worker while someone wants them: the SID / AY view ('view'),
  // visualizer plugins that follow the voices ('ext', extPlugins.syncVoices)
  useRegs(who, on) {
    this.regsUsers ||= new Set();
    const was = this.regsUsers.size > 0;
    if (on) this.regsUsers.add(who);
    else this.regsUsers.delete(who);
    const now = this.regsUsers.size > 0;
    if (now === was) return;
    if (this.worker) this.worker.postMessage({ cmd: 'regs', on: now });
    if (!now) {
      sidView.clear();
      ayView.clear();
    }
  }

  // Repeat one: the song goes on over its end without a gap (syncLoop)
  setLoop(on) {
    if (on === !!this.loop) return;
    this.loop = on;
    if (this.worker) this.worker.postMessage({ cmd: 'loop', on });
    if (!on && this.node) this.node.port.postMessage({ cmd: 'once' }); // the end may be queued already
  }

  sidMuted(sid, voice) {
    return !!(this.sidMutes && this.sidMutes.has(sid * 4 + voice));
  }

  setSidMute(sid, voice, on) {
    this.sidMutes ||= new Set();
    if (on) this.sidMutes.add(sid * 4 + voice);
    else this.sidMutes.delete(sid * 4 + voice);
    if (this.worker) this.worker.postMessage({ cmd: 'mute', sid, voice, on });
    if (ayView.on) ayView.kick();
    else sidView.kick();
  }

  // The song time heard now: the last position from the worklet plus the time since. With repeat
  // one it runs on over the repeats, as the times of the register snapshots do
  heardTime() {
    if (this.paused || !this._tAt) return this._heard ?? this._t;
    return (this._heard ?? this._t) + Math.min(0.3, (performance.now() - this._tAt) / 1000);
  }

  // Engine options ([[key, value]…], see SID_ENGINES); applied to the song that plays
  setOpts(opts) {
    if (this.worker && this.loaded) this.worker.postMessage({ cmd: 'opts', opts, t: this._t });
  }

  // name: the song's real file name (on the web and Android the path is not one)
  async load(url, engine, ext, sub, filePath, opts = null, name = '') {
    await this.init();
    const kind = String(engine).startsWith('plugin:') ? engine : 'worker';
    // the previous file is still loading (maybe stuck), or another kind of engine plays this one
    if (this._load || kind !== this.workerKind) this.restartWorker(engine);
    this.stop();
    const res = await fetch(url);
    if (!res.ok) throw new Error(T('err.load', { status: res.status }));
    const buf = await res.arrayBuffer();
    // Files some formats load from the song's folder: AdLib banks, the samples of a two-file TFMX song
    const files = (engine === 'adplug' || engine === 'tfmx') && filePath ? await api.companions(filePath) : [];
    const filename = name || (filePath ? filePath.split(/[\\/]/).pop() : '');
    this.engineName = engine;
    this.sidMutes = new Set(); // the engine starts every file with all voices on
    // Decoded audio files queue more (nothing to hear at once after a change); see pcm.worklet.js
    this.node.port.postMessage({ cmd: 'buffer', seconds: engine === 'decoders' ? 4 : 1 });
    return new Promise((resolve, reject) => {
      this._load = { resolve, reject };
      this.worker.postMessage({
        cmd: 'load', engine, ext, buf, sub, filename, files, opts,
        sampleRate: viz.ctx.sampleRate,
        limit: state.settings.chipLength,
        fade: 4
      }, [buf]);
    });
  }

  onWorker(d) {
    if (d.cmd === 'meta') {
      this.meta = d;
      this.loaded = true;
      this.ended = false;
      if (!d.keep) {
        this._heard = 0;
        this._t = 0; // keep: the same subsong set up again (engine options)
        sidView.clear();
        ayView.clear();
      }
      this._gen++;
      if (this._load) {
        this._load.resolve(d);
        this._load = null;
      }
      this.emit('durationchange');
      this.emit('subsong');
      this.emit('timeupdate');
    } else if (d.cmd === 'regs') {
      (d.kind === 'ay' ? ayView : sidView).push(d);
    } else if (d.cmd === 'error') {
      this.fail(d.message);
    }
  }

  onWorklet(d) {
    if (d.cmd === 'pos') {
      this._t = d.t;
      this._heard = d.heard;
      this._tAt = performance.now();
      this.underruns = d.under; // dropouts of the PCM queue (diagnostics)
      const now = performance.now();
      if (now - this._lastTimeEvt > 240) {
        this._lastTimeEvt = now;
        this.emit('timeupdate');
      }
    } else if (d.cmd === 'loop') {
      this._t = 0;
      this.emit('timeupdate');
      this.emit('looped');
    } else if (d.cmd === 'ended') {
      if (this.paused) return;
      // Continue with the next subsong before moving on in the playlist
      if (state.settings.autoSubsong && this.meta && this.meta.sub + 1 < this.meta.subs && state.repeat !== 'one') {
        this.setSubsong(this.meta.sub + 1);
        return;
      }
      this.paused = true;
      this.ended = true;
      this.node.port.postMessage({ cmd: 'pause' });
      this.emit('pause');
      this.emit('ended');
    }
  }

  play() {
    if (!this.loaded) return Promise.reject(new Error(T('err.notLoaded')));
    if (viz.ctx.state === 'suspended') viz.ctx.resume();
    if (this.ended) {
      this.ended = false;
      this.worker.postMessage({ cmd: 'start', sub: this.meta.sub });
    }
    this.paused = false;
    this.node.port.postMessage({ cmd: 'play' });
    this.emit('play');
    this.emit('playing');
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.node.port.postMessage({ cmd: 'pause' });
    this.emit('pause');
  }

  stop() {
    const wasPlaying = !this.paused;
    if (this.worker) this.worker.postMessage({ cmd: 'stop' });
    if (this.node) this.node.port.postMessage({ cmd: 'pause' });
    this.paused = true;
    this.ended = false;
    this.loaded = false;
    this.meta = null;
    this.error = null;
    this._t = 0;
    if (wasPlaying) this.emit('pause');
  }

  setSubsong(n) {
    if (!this.loaded || !this.meta) return;
    const subs = this.meta.subs;
    this.worker.postMessage({ cmd: 'start', sub: ((n % subs) + subs) % subs });
  }

  setLimit(seconds) {
    if (this.worker) this.worker.postMessage({ cmd: 'limit', limit: seconds, fade: 4 });
  }

  get currentTime() {
    return this._t;
  }

  set currentTime(t) {
    this._t = t;
    this._heard = t;
    if (this.worker) this.worker.postMessage({ cmd: 'seek', t });
  }

  get duration() {
    return this.meta ? this.meta.duration : NaN;
  }

  get volume() {
    return this._vol;
  }

  set volume(v) {
    this._vol = v;
    this.applyVolume();
  }

  get muted() {
    return this._muted;
  }

  set muted(m) {
    this._muted = m;
    this.applyVolume();
  }

  applyVolume() {
    if (this.gain) this.gain.gain.value = this._muted ? 0 : this._vol;
  }
}

const chip = new ChipEngine();

// Repeat one: whatever plays goes on over the end of the song by itself, without the gap that
// ending and starting it again would make. Not for a live stream, nor when the sleep timer
// waits for the end of the song. Called when any of it changes and before a song loads.
function loopWanted() {
  return state.repeat === 'one' && !!state.currentId && !currentStation && !sleepTimer.songEnd;
}

function syncLoop() {
  const on = loopWanted();
  tracker.setLoop(on);
  chip.setLoop(on);
  cue.loop = on;
  const t = currentTrack();
  // (an MP3 ends once and goes on in the decoder, see pcmDecoded)
  audio.loop = on && !!t && !isStreamSource() && !pcmDecoded(t);
}

// One track of a CUE/TOC sheet: a section [start, end) of a longer file
// (e.g. a whole CD image). Exposes time relative to the track start.
class CueEngine extends EventTarget {
  constructor() {
    super();
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.crossOrigin = 'anonymous';
    this.start = 0;
    this.end = null;
    this.loaded = false;
    this.ended = false;
    this.timer = 0;
    for (const type of ['play', 'pause', 'playing', 'waiting', 'canplay', 'durationchange', 'timeupdate', 'error']) {
      this.el.addEventListener(type, () => {
        if (type === 'timeupdate') this.checkEnd();
        if (type === 'play') this.watch(true);
        if (type === 'pause') this.watch(false);
        this.dispatchEvent(new Event(type));
      });
    }
    this.el.addEventListener('ended', () => this.finish());
  }

  watch(on) {
    clearInterval(this.timer);
    if (on && this.end) this.timer = setInterval(() => this.checkEnd(), 40);
  }

  checkEnd() {
    if (this.end && !this.ended && this.el.currentTime >= this.end - 0.02) {
      if (this.loop) this.el.currentTime = this.start; // repeat one, without stopping
      else this.finish();
    }
  }

  finish() {
    if (this.ended) return;
    this.ended = true;
    this.el.pause();
    this.dispatchEvent(new Event('ended'));
  }

  load(url, start, end) {
    this.stop();
    this.start = start || 0;
    this.end = end || null;
    return new Promise((resolve, reject) => {
      const ok = () => {
        cleanup();
        this.el.currentTime = this.start;
        this.loaded = true;
        resolve();
      };
      const bad = () => {
        cleanup();
        reject(new Error(T('err.cue')));
      };
      const cleanup = () => {
        this.el.removeEventListener('loadedmetadata', ok);
        this.el.removeEventListener('error', bad);
      };
      this.el.addEventListener('loadedmetadata', ok);
      this.el.addEventListener('error', bad);
      this.el.src = url;
    });
  }

  play() {
    if (this.ended) {
      this.ended = false;
      this.el.currentTime = this.start;
    }
    return this.el.play();
  }

  pause() {
    this.el.pause();
  }

  stop() {
    clearInterval(this.timer);
    if (this.loaded || this.el.getAttribute('src')) {
      this.el.pause();
      this.el.removeAttribute('src');
      this.el.load();
    }
    this.loaded = false;
    this.ended = false;
  }

  get paused() {
    return this.el.paused;
  }

  get error() {
    return this.el.error;
  }

  get currentTime() {
    return Math.max(0, this.el.currentTime - this.start);
  }

  set currentTime(t) {
    this.ended = false;
    this.el.currentTime = this.start + Math.max(0, t);
  }

  get duration() {
    const end = this.end || this.el.duration;
    return isFinite(end) ? end - this.start : NaN;
  }

  get volume() {
    return this.el.volume;
  }

  set volume(v) {
    this.el.volume = v;
  }

  get muted() {
    return this.el.muted;
  }

  set muted(m) {
    this.el.muted = m;
  }
}

const cue = new CueEngine();
const engines = [...new Set([audio, streamAudio, tracker, chip, cue])];
let media = audio; // the engine currently in use
let hls = null;
let currentStation = null; // a radio stream played directly from the Radio screen (not from the playlist)
let looseTrack = null; // a song played straight from an archive (left click), not added to the playlist
// The archive list it was played from: when it ends the next song of that list follows.
// { files: the list's playable files as they were when clicked, at: index, pre: prefetch }
let looseQueue = null;
// A dropped live stream is connected again (reconnectStream): after 1, 2, 4, 8 s, then every
// STREAM_RETRY_MAX_MS, for up to STREAM_RETRY_FOR_MS; at once when the network comes back
const STREAM_RETRY_MAX_MS = 15000;
const STREAM_RETRY_FOR_MS = 30 * 60 * 1000;
const STREAM_STALL_MS = 12000; // a playing stream whose time stands still this long has dropped
// live: the stream played, so a failure now is a lost connection; since: when it was lost;
// again: the next playStation / playTrack is the reconnect itself (not the user's choice)
const streamRetry = { n: 0, since: 0, timer: 0, live: false, again: false, run: null };
const PRECACHE_AHEAD = 3; // online-playlist songs downloaded ahead of the one that plays (prefetchRemote)
const isLoose = (id = state.currentId) => !!looseTrack && looseTrack.id === id;
let seeking = false;
let loadToken = 0;
let corsFallback = false; // true when the current stream had to be loaded without CORS
let streamRetried = false; // the current load of a stream is the second try: an error now is final
let liveOffset = null; // stream position when listening started (Ogg/Icecast positions are arbitrary)
const coverCache = new Map(); // track id -> full-size cover data URL ('' = none)
const thumbCache = new Map(); // track id -> 96px thumbnail data URL ('' = none)


// ---------------------------------------------------------------------------
// Utils
// ---------------------------------------------------------------------------
function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function fmtRate(hz) {
  if (!hz) return '';
  const k = hz / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)} kHz`;
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function uid() {
  return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random());
}

function hashHue(str) {
  let h = 0;
  for (const ch of String(str || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function initials(str) {
  const words = String(str || '').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  return ((words[0] || '?')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
}

// Asks yes / no. window.confirm answers at once in a browser, but in the desktop app (Tauri's
// dialog plugin) it shows a native dialog and returns a promise: always awaited here, so an
// action never runs before the answer
async function ask(msg) {
  try {
    return !!(await confirm(msg));
  } catch {
    return false; // no dialog could be shown: nothing is done without an answer
  }
}

let lastToast = { msg: '', at: 0 };
function toast(msg, kind = '') {
  // the same message twice at once (a failed start is reported by play() and by the element)
  const now = Date.now();
  if (msg === lastToast.msg && now - lastToast.at < 2000) return;
  lastToast = { msg, at: now };
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, kind === 'error' || kind === 'long' ? 5000 : 2400);
}

function setRangeFill(input) {
  const min = +input.min || 0;
  const max = +input.max || 100;
  const p = ((+input.value - min) / (max - min)) * 100;
  input.style.setProperty('--p', `${p}%`);
}

// Easter egg: Fluke73's music (Tony "Fluke73" Wirén) has his picture as its cover, wherever it
// comes from: tags, archives, playlists, file names or a radio's now playing
const FLUKE73_ART = 'img/fluke73.jpg';
const FLUKE73_RE = /fluke[\s_-]*73/i;
const isFluke73 = (...texts) => texts.some((x) => typeof x === 'string' && FLUKE73_RE.test(x));
const trackIsFluke73 = (t) => !!t && isFluke73(t.artist, t.fileName, t.path, t.url, t.remote && t.remote.url, t.remote && t.remote.fileName);
const fluke73Art = () => new URL(FLUKE73_ART, location.href).href;

function setBg(el, url) {
  if (url) {
    el.style.backgroundImage = `url("${String(url).replace(/"/g, '%22')}")`;
    el.classList.add('has-img');
  } else {
    el.style.backgroundImage = '';
    el.classList.remove('has-img');
  }
}

// Now Playing: the Up next list folded away or open (remembered on this device)
function applyUpNextFold() {
  const folded = !!state.settings.upNextCollapsed;
  $('#upNextBox').classList.toggle('collapsed', folded);
  $('#upNextToggle').setAttribute('aria-expanded', String(!folded));
}

function currentTrack() {
  return state.playlist.find((t) => t.id === state.currentId) || (isLoose() ? looseTrack : null);
}

function isStreamSource() {
  return !!currentStation || currentTrack()?.type === 'stream';
}

function isLive() {
  return isStreamSource() || !isFinite(media.duration);
}

// File name for display (Android tracks carry it; content:// URIs are encoded)
// A path's last part decoded when it is a URI (Android content://…); a file name with a
// "%" of its own ("chi%.mod") is no valid escape and stays as it is
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const fileNameOf = (t) => t.fileName || safeDecode((t.path || '').split(/[\\/]/).pop() || '').split(/[\\/:]/).pop();

const isFileTrack = (t) => !!t && (t.type === 'local' || t.type === 'module' || t.type === 'chip');

function mediaUrl(track) {
  if (api.mediaUrl && isFileTrack(track)) return api.mediaUrl(track); // Android: content:// via the WebView server
  if (isFileTrack(track) && track.path) return `sampl://media/${encodeURIComponent(track.path)}${track.cdda ? '?cdda=1' : ''}`;
  return track.src;
}

function streamFormat(url, fallback) {
  if (fallback) return fallback;
  const m = /\.([a-z0-9]{2,5})(?:$|[?#])/i.exec(url || '');
  if (!m) return 'Stream';
  const ext = m[1].toLowerCase();
  return { m3u8: 'HLS', aac: 'AAC', mp3: 'MP3', ogg: 'OGG', opus: 'Opus', flac: 'FLAC', pls: 'PLS', m3u: 'M3U' }[ext] || ext.toUpperCase();
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
let saveTimer = null;
let saveBlocked = false; // set while an import replaces the saved state (the page reloads)
// What is saved (also at once, before the audio watchdog reloads the page)
function stateSnapshot() {
  return {
    version: 2,
    playlist: state.playlist.map(({ error, ...t }) => t),
    currentId: isLoose() ? null : state.currentId,
    keep: looseTrack && looseTrack.path ? [{ path: looseTrack.path }] : [], // its file is kept (web version)
    playlists: state.playlists,
    activePlaylist: state.activePlaylist,
    favorites: state.favorites,
    sync: state.sync,
    offline: state.offline,
    shuffle: state.shuffle,
    shuffleDone: [...state.shuffleDone],
    stats: state.stats,
    radioStats: state.radioStats,
    playLog: state.playLog,
    repeat: state.repeat,
    volume: state.volume,
    muted: state.muted,
    view: state.view,
    settings: state.settings
  };
}

function scheduleSave() {
  syncView.noteSettings();
  offline.changed();
  clearTimeout(saveTimer);
  if (saveBlocked) return;
  saveTimer = setTimeout(() => api.saveState(stateSnapshot()), 400);
}

// BP SoundMon played in the chip worker in one version: its songs are tracker modules now
function upgradeTrack(t) {
  if (t && t.type === 'chip' && t.engine === 'soundmon') {
    t.type = 'module';
    delete t.engine;
  }
  return t;
}

async function loadState() {
  const s = await api.loadState();
  if (!s) return;
  state.playlist = Array.isArray(s.playlist) ? s.playlist.map(upgradeTrack) : [];
  state.currentId = s.currentId || null;
  state.playlists = Array.isArray(s.playlists)
    ? s.playlists.filter((p) => p && p.id && typeof p.name === 'string' && Array.isArray(p.tracks))
    : [];
  state.favorites = Array.isArray(s.favorites) ? s.favorites.filter((t) => t && typeof t === 'object') : [];
  if (s.sync && typeof s.sync === 'object') {
    state.sync = { favRemoved: s.sync.favRemoved || {}, plRemoved: s.sync.plRemoved || {}, settingsAt: Number(s.sync.settingsAt) || 0 };
  }
  if (s.offline && typeof s.offline === 'object') {
    state.offline = {
      lists: s.offline.lists && typeof s.offline.lists === 'object' ? s.offline.lists : {},
      files: s.offline.files && typeof s.offline.files === 'object' ? s.offline.files : {}
    };
  }
  state.activePlaylist =
    s.activePlaylist === PL_FAV || s.activePlaylist === PL_OFFLINE || state.playlists.some((p) => p.id === s.activePlaylist) ? s.activePlaylist : null;
  state.shuffle = !!s.shuffle;
  state.shuffleDone = new Set(Array.isArray(s.shuffleDone) ? s.shuffleDone : []);
  if (s.stats && typeof s.stats === 'object') state.stats = s.stats;
  if (s.radioStats && typeof s.radioStats === 'object') state.radioStats = s.radioStats;
  if (Array.isArray(s.playLog)) state.playLog = prunePlayLog(s.playLog.filter((x) => Array.isArray(x) && x[0] > 0));
  state.repeat = ['off', 'all', 'one'].includes(s.repeat) ? s.repeat : 'off';
  state.volume = typeof s.volume === 'number' ? s.volume : 0.8;
  state.muted = !!s.muted;
  if (VIEW_ORDER.includes(s.view)) state.view = s.view;
  if (s.settings && typeof s.settings === 'object') Object.assign(state.settings, s.settings);
  // who had ModMelo before the simple view keeps the one they know
  if (!s.settings || !s.settings.uiMode) {
    state.settings.uiMode = 'advanced';
    state.settings.simpleOffer = true;
  }
  // Re-read technical info for tracks saved by older versions
  for (const t of state.playlist) {
    if (isFileTrack(t) && t.metaLoaded && t.metaVersion !== META_VERSION) t.metaLoaded = false;
  }
}

// ---------------------------------------------------------------------------
// Playlist management
// ---------------------------------------------------------------------------
function addTracks(tracks, { playFirst = false } = {}) {
  if (!tracks || !tracks.length) return;
  state.playlist.push(...tracks);
  renderPlaylist();
  scheduleSave();
  queueMetadata();
  toast(tracks.length === 1 ? T('toast.added', { title: tracks[0].title }) : T('toast.addedN', { n: tracks.length }), 'ok');
  if (playFirst) playTrack(tracks[0].id);
  else if (!state.currentId && media.paused && !currentStation) selectCurrent(tracks[0].id);
  else renderNow();
}

function selectCurrent(id) {
  state.currentId = id;
  updateNowPlaying();
  renderPlaylist();
}

function removeTracks(ids) {
  const set = new Set(ids);
  if (!set.size) return;
  const curIdx = state.playlist.findIndex((t) => t.id === state.currentId);
  const removingCurrent = set.has(state.currentId);
  state.playlist = state.playlist.filter((t) => !set.has(t.id));
  for (const id of set) {
    state.selected.delete(id);
    coverCache.delete(id);
    thumbCache.delete(id);
  }
  state.history = state.history.filter((id) => !set.has(id));
  if (removingCurrent) {
    stopPlayback();
    const next = state.playlist[Math.min(curIdx, state.playlist.length - 1)];
    state.currentId = next ? next.id : null;
    updateNowPlaying();
    loadCover(currentTrack());
  }
  renderPlaylist();
  scheduleSave();
}

async function clearPlaylist() {
  if (!state.playlist.length) return;
  if (!(await ask(T('confirm.clear')))) return;
  const loose = isLoose(); // a song played from an archive is not in the list: it plays on
  if (!currentStation && !loose) stopPlayback();
  state.playlist = [];
  if (!loose) state.currentId = null;
  state.history = [];
  state.shuffleDone.clear();
  state.selected.clear();
  coverCache.clear();
  thumbCache.clear();
  updateNowPlaying();
  renderPlaylist();
  scheduleSave();
  toast(T('toast.cleared'));
}

// ---------------------------------------------------------------------------
// Saved playlists
// ---------------------------------------------------------------------------
const PL_NEW = '__new__';
const PL_FAV = '__fav__';
const PL_OFFLINE = '__offline__'; // All offline songs (offline.tracks)

// Favorites behave like a saved playlist that always exists and cannot be deleted
const favPlaylist = () => ({ id: PL_FAV, name: T('fav.name'), tracks: state.favorites });

function activeSaved() {
  if (state.activePlaylist === PL_FAV) return favPlaylist();
  if (state.activePlaylist === PL_OFFLINE) return offlinePlaylist();
  return state.playlists.find((p) => p.id === state.activePlaylist) || null;
}

const trackSnapshot = (tracks) => tracks.map(({ error, ...t }) => t);
// The archive URL identifies a song from an online playlist before and after it is downloaded
const trackKey = (t) => (t.remote && t.remote.url) || t.url || t.path || t.uri || t.src || t.id;

// ---------------------------------------------------------------------------
// Offline: a playlist kept on the device (the cloud button by the playlist picker) has every
// song of it downloaded ahead, so it plays without the internet. Local files are on the device
// already; a song from an archive or an online list is downloaded (api.archiveGet with keep:
// on Android into files/offline, which the system does not clear like its cache; the desktop
// app's archive cache and the web version's stored files stay anyway) and its file is kept in
// state.offline.files by trackKey. A song plays from that file first (offline.apply).
// All offline songs (PL_OFFLINE) lists the songs of every kept playlist that are on the device.
// ---------------------------------------------------------------------------
const offline = {
  job: null, // { done, total, failed } while downloading
  again: false,
  timer: 0,

  on(id) {
    return !!(id && state.offline.lists[id]);
  },

  listOf(id) {
    return id === PL_FAV ? favPlaylist() : state.playlists.find((p) => p.id === id) || null;
  },

  // where a song comes from, to download it: { archiveId, url, name, fileName } or null
  source(t) {
    if (t.type === 'remote') return t.archiveId && t.url ? { archiveId: t.archiveId, url: t.url, name: t.title, fileName: t.fileName } : null;
    const o = t.remote || t.origin;
    return o && o.archiveId && o.url ? { archiveId: o.archiveId, url: o.url, name: o.name || t.title, fileName: o.fileName || t.fileName } : null;
  },

  // must it be downloaded to play without the internet? (a stream never plays offline)
  needs(t) {
    if (t.type === 'remote') return true;
    return !!(isFileTrack(t) && api.volatileFile && api.volatileFile(t.path || t.uri) && this.source(t));
  },

  file(t) {
    return (t && state.offline.files[trackKey(t)]) || null;
  },

  // is it on the device?
  has(t) {
    if (!t || t.type === 'stream' || t.type === 'recording') return false;
    return this.needs(t) ? !!this.file(t) : isFileTrack(t);
  },

  // the songs of the kept playlists, each once (no streams)
  tracks() {
    const seen = new Set();
    const out = [];
    for (const id of Object.keys(state.offline.lists)) {
      const l = this.listOf(id);
      for (const t of (l && l.tracks) || []) {
        if (t.type === 'stream' || t.type === 'recording') continue;
        const k = trackKey(t);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(t);
      }
    }
    return out;
  },

  // { total, here } of one playlist: its songs that can be kept, and those on the device
  count(id) {
    const l = id === PL_OFFLINE ? { tracks: this.tracks() } : this.listOf(id);
    const songs = ((l && l.tracks) || []).filter((t) => t.type !== 'stream');
    return { total: songs.length, here: songs.filter((t) => this.has(t)).length };
  },

  async set(id, on) {
    if (!id || id === PL_OFFLINE) return;
    if (on) {
      state.offline.lists[id] = true;
      if (api.keepStorage) api.keepStorage(); // the web version: storage the browser does not clear
    } else {
      delete state.offline.lists[id];
      this.prune();
    }
    scheduleSave();
    renderPlaylistPicker();
    renderPlaylist();
    if (on) this.sync();
  },

  // the files no kept playlist needs any more go (on Android their copies too)
  prune() {
    const keep = new Set(this.tracks().map(trackKey));
    for (const [k, f] of Object.entries(state.offline.files)) {
      if (keep.has(k)) continue;
      delete state.offline.files[k];
      if (api.offlineRemove) Promise.resolve(api.offlineRemove(f)).catch(() => {});
    }
  },

  // a playlist changed (any save): what came in is downloaded, what went out is dropped
  changed() {
    if (!Object.keys(state.offline.lists).length) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.prune();
      this.sync();
    }, 3000);
  },

  // Downloads what the kept playlists still miss, one song after another
  async sync() {
    if (this.job) {
      this.again = true;
      return;
    }
    if (navigator.onLine === false) return;
    const todo = this.tracks().filter((t) => this.needs(t) && !this.file(t));
    if (!todo.length) return;
    const job = (this.job = { done: 0, total: todo.length, failed: 0 });
    this.render();
    for (const t of todo) {
      const key = trackKey(t);
      if (!this.tracks().some((x) => trackKey(x) === key)) {
        job.done++;
        continue; // its playlist is not kept any more
      }
      const src = this.source(t);
      try {
        const res = await api.archiveGet(src.archiveId, { url: src.url, name: src.name, fileName: src.fileName, keep: true });
        const got = res && res.ok && res.tracks && (res.tracks.find((x) => x.fileName === t.fileName) || res.tracks[0]);
        if (got) {
          const { id, error, ...f } = got;
          state.offline.files[key] = f;
          scheduleSave();
        } else job.failed++;
      } catch {
        job.failed++;
        if (navigator.onLine === false) break; // the internet went: the rest when it is back
      }
      job.done++;
      this.render();
    }
    this.job = null;
    this.render();
    renderPlaylistPicker();
    if (job.failed) toast(T('off.failed', { n: job.failed }), 'error');
    if (this.again) {
      this.again = false;
      this.sync();
    }
  },

  // A song of a kept playlist plays from its file on the device: true when it does
  apply(track) {
    const f = this.file(track);
    if (!f) return false;
    if (track.type === 'remote') adoptFile(track, f);
    else if (f.path || f.uri) Object.assign(track, { path: f.path, uri: f.uri, src: f.src });
    return true;
  },

  // the line under the playlist picker: what of the playlist shown is on the device
  render() {
    const btn = $('#plOffline');
    const line = $('#plOfflineState');
    if (!btn || !line) return;
    const id = state.activePlaylist;
    const can = !!(id && (id === PL_FAV || state.playlists.some((p) => p.id === id)));
    const on = this.on(id);
    btn.classList.toggle('hidden', !can);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = T(on ? 'off.keepOn' : 'off.keep');
    let text = '';
    if (on || id === PL_OFFLINE) {
      const c = this.count(id);
      text = this.job ? T('off.downloading', { done: this.job.done, total: this.job.total }) : T('off.state', { here: c.here, total: c.total });
      if (!this.job && c.here < c.total && navigator.onLine === false) text += ` · ${T('off.waiting')}`;
    }
    line.textContent = text;
    line.classList.toggle('hidden', !text);
  }
};

// All offline songs: a list that always exists, as Favorites, of what is on the device
const offlinePlaylist = () => ({ id: PL_OFFLINE, name: T('off.all'), tracks: offline.tracks().filter((t) => offline.has(t)) });

// True when the playlist on screen differs from what was saved under its name
function playlistDirty() {
  const saved = activeSaved();
  if (!saved) return state.playlist.length > 0;
  if (saved.tracks.length !== state.playlist.length) return true;
  return saved.tracks.some((t, i) => trackKey(t) !== trackKey(state.playlist[i]));
}

// ---------------------------------------------------------------------------
// Online playlists (sampl.cz/modmelo/playlist/, read through the hidden "playlists" archive).
// Opening one keeps a copy among the saved playlists (id "online:<id>", with `online` set),
// refreshed each time it is opened, so it also works offline. It cannot be overwritten or
// deleted: saving it makes a local copy.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// The dice (Archives): a playlist of songs picked at random from one archive, or from all of
// them (the dice at the top), in place of the playlist on screen, and played. It is not saved
// (settings.randomMix names it); the dice again makes a new one. Songs download when they play.
// ---------------------------------------------------------------------------
const RANDOM_SONGS = 30;
const RANDOM_WAIT_MS = 70 * 1000;

const randomMix = {
  busy: null, // the archive id (or 'all') whose dice is rolling

  async make(id) {
    if (this.busy) return;
    const all = id === 'all';
    // whole shows (SceneSat) are not mixed with songs; their own dice picks them
    const list = (archivesView.list || []).filter((a) => !all || !a.streams);
    const one = all ? null : list.find((a) => a.id === id);
    if (!all && !one) return;
    // a list of the user's own that is not saved is not thrown away unasked (a random one is)
    const ours = !state.activePlaylist && state.settings.randomMix;
    if (!ours && playlistDirty() && !(await ask(T('pls.confirmDiscard')))) return;
    this.busy = id;
    this.render();
    toast(T('ar.diceBusy'));
    try {
      let entries = [];
      if (all) {
        // a share of each archive (a slow or silent one does not hold up the others for long)
        const per = Math.ceil(RANDOM_SONGS / Math.max(1, list.length)) + 1;
        const got = await Promise.all(list.map((a) => Promise.race([
          api.archiveRandom(a.id, per).catch(() => null),
          new Promise((r) => setTimeout(() => r(null), RANDOM_WAIT_MS))
        ])));
        const pools = got.filter((r) => r && r.ok).map((r) => r.entries);
        // taken in turns, so every archive that answered is in it
        for (let i = 0; entries.length < RANDOM_SONGS && pools.some((p) => i < p.length); i++) {
          for (const p of pools) if (p[i] && entries.length < RANDOM_SONGS) entries.push(p[i]);
        }
        for (let i = entries.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [entries[i], entries[j]] = [entries[j], entries[i]];
        }
      } else {
        const res = await api.archiveRandom(id, RANDOM_SONGS);
        if (!res || !res.ok) throw new Error((res && res.error) || '?');
        entries = res.entries;
      }
      if (!entries.length) {
        toast(T('ar.diceNone'), 'error');
        return;
      }
      const name = all ? T('ar.diceNameAll') : T('ar.diceName', { name: one.name });
      const tracks = entries.map((e) => remoteTrack(e));
      if (!currentStation && !isLoose()) stopPlayback();
      looseTrack = null;
      state.playlist = tracks;
      state.activePlaylist = null;
      state.settings.randomMix = { id, name };
      state.currentId = tracks[0].id;
      state.shuffleDone.clear();
      state.history = [];
      state.selected.clear();
      renderPlaylist();
      renderPlaylistPicker();
      scheduleSave();
      toast(T('pls.loaded', { name: `🎲 ${name}` }), 'ok');
      playTrack(tracks[0].id);
    } catch (err) {
      toast(T('ar.error', { error: (err && err.message) || String(err) }), 'error');
    } finally {
      this.busy = null;
      this.render();
    }
  },

  // the dice that rolls spins
  render() {
    for (const b of $$('[data-dice]')) b.classList.toggle('busy', b.dataset.dice === this.busy);
    for (const b of $$('[data-dice]')) b.disabled = !!this.busy && b.dataset.dice !== this.busy;
  }
};

const ONLINE_PREFIX = 'online:';
const isOnlineId = (id) => typeof id === 'string' && id.startsWith(ONLINE_PREFIX);
const online = { lists: [], loaded: false, loading: null };

function loadOnlineLists(force = false) {
  if (online.loading || (online.loaded && !force)) return online.loading;
  online.loading = (async () => {
    try {
      const res = await api.archiveBrowse('playlists', '', 1);
      if (res && res.ok) {
        online.lists = res.entries.filter((e) => e.kind === 'dir').map((e) => ({ id: ONLINE_PREFIX + e.path, name: e.name, info: e.info || '' }));
        online.loaded = true;
      }
    } catch (err) {
      console.warn('online playlists', err);
    } finally {
      online.loading = null;
      renderPlaylistPicker();
      carLibrary.sync();
    }
  })();
  return online.loading;
}

// Download an online playlist into its saved copy; false when it could not be fetched
async function refreshOnlinePlaylist(id) {
  const res = await api.archiveBrowse('playlists', id.slice(ONLINE_PREFIX.length), 1).catch(() => null);
  const pl = res && res.ok && res.playlist;
  if (!pl) return false;
  const tracks = res.entries.filter((e) => e.kind === 'file' && e.playable && e.archiveId).map((e) => remoteTrack(e));
  let target = state.playlists.find((p) => p.id === id);
  if (!target) {
    target = { id, name: pl.title, tracks: [] };
    state.playlists.push(target);
  }
  // the songs, or only the list's picture they carry (added or changed later)
  const sig = (t) => `${trackKey(t)}\t${t.art || ''}`;
  const changed = trackSnapshot(tracks).map(sig).join('\n') !== target.tracks.map(sig).join('\n');
  target.name = pl.title;
  target.online = { id: pl.id, updated: pl.updated || '', description: pl.description || '', source: pl.source || null };
  if (changed) {
    target.tracks = trackSnapshot(tracks);
    target.updated = Date.now();
    syncView.changed();
  }
  return true;
}

function renderPlaylistPicker() {
  const sel = $('#plSelect');
  if (!sel) return;
  if (!online.loaded && !online.loading) loadOnlineLists();
  const active = activeSaved();
  const dirty = playlistDirty();
  const opt = (id, label) => `<option value="${esc(id)}">${esc(label)}</option>`;
  const mine = [];
  const mix = state.settings.randomMix;
  if (!active) mine.push(opt('', mix && mix.name && state.playlist.length ? `🎲 ${mix.name}` : T('pls.unsaved')));
  const favMark = state.activePlaylist === PL_FAV && dirty ? ' •' : '';
  mine.push(opt(PL_FAV, `♥ ${T('fav.name')}${favMark} (${T('pls.count', { n: state.favorites.length })})`));
  // All offline songs, once a playlist is kept on the device
  if (Object.keys(state.offline.lists).length || state.activePlaylist === PL_OFFLINE) {
    const offMark = state.activePlaylist === PL_OFFLINE && dirty ? ' •' : '';
    mine.push(opt(PL_OFFLINE, `⇣ ${T('off.all')}${offMark} (${T('pls.count', { n: offline.count(PL_OFFLINE).here })})`));
  }
  const byName = (a, b) => a.name.localeCompare(b.name, I18N.lang, { sensitivity: 'base' });
  for (const p of state.playlists.filter((x) => !x.online).sort(byName)) {
    const mark = p.id === state.activePlaylist && dirty ? ' •' : '';
    mine.push(opt(p.id, `${p.name}${mark} (${T('pls.count', { n: p.tracks.length })})`));
  }
  mine.push(opt(PL_NEW, T('pls.new')));
  // Online: what the server lists, plus copies of lists it no longer has (still playable)
  const onl = new Map(online.lists.map((o) => [o.id, { id: o.id, name: o.name, n: null }]));
  for (const p of state.playlists.filter((x) => x.online)) onl.set(p.id, { id: p.id, name: p.name, n: p.tracks.length });
  const onlineOpts = [...onl.values()].sort(byName).map((o) => {
    const mark = o.id === state.activePlaylist && dirty ? ' •' : '';
    return opt(o.id, `🌐 ${o.name}${mark}${o.n != null ? ` (${T('pls.count', { n: o.n })})` : ''}`);
  });
  if (!onlineOpts.length) onlineOpts.push(`<option value="" disabled>${esc(T(online.loading ? 'pls.onlineLoading' : 'pls.onlineNone'))}</option>`);
  sel.innerHTML = `<optgroup label="${esc(T('pls.mine'))}">${mine.join('')}</optgroup><optgroup label="${esc(T('pls.online'))}">${onlineOpts.join('')}</optgroup>`;
  sel.value = active ? active.id : '';
  $('#plDelete').disabled = !active || active.id === PL_FAV || active.id === PL_OFFLINE || !!active.online;
  $('#plRename').disabled = $('#plDelete').disabled;
  $('#plShare').disabled = !state.playlist.some((t) => shareSource(t));
  renderPlaylistKind(active);
  offline.render();
}

// Shows whether the list on screen is one of the user's own or an online one (and where from)
function renderPlaylistKind(active) {
  const isOnline = !!(active && active.online);
  const kind = $('#plKind');
  kind.classList.toggle('online', isOnline);
  kind.querySelector('use').setAttribute('href', isOnline ? '#i-globe' : active && active.id === PL_FAV ? '#i-heart' : '#i-list');
  kind.querySelector('span').textContent = T(isOnline ? 'pls.kindOnline' : 'pls.kindLocal');
  kind.title = T(isOnline ? 'pls.kindOnlineTip' : 'pls.kindLocalTip');
  const box = $('#plOnline');
  box.classList.toggle('hidden', !isOnline);
  if (!isOnline) return;
  const o = active.online;
  const src = o.source && o.source.name
    ? `${esc(T('pls.source'))} ${/^https:\/\//.test(o.source.url || '') ? `<a href="${esc(o.source.url)}" target="_blank" rel="noopener">${esc(o.source.name)}</a>` : esc(o.source.name)}`
    : '';
  box.innerHTML = [o.description && `<span class="pl-online-desc">${esc(o.description)}</span>`, src, o.updated && esc(T('pls.updatedOn', { date: o.updated }))].filter(Boolean).join(' · ');
}

function openSavePlaylistDialog() {
  if (!state.playlist.length) {
    toast(T('pls.emptyErr'), 'error');
    return;
  }
  const active = activeSaved();
  // An online playlist is saved as a local copy of its own
  $('#plName').value = active ? (active.online ? T('pls.copyName', { name: active.name }) : active.name) : '';
  openPlaylistNameDialog('save');
}

// The name dialog, to save the list (save) or to rename the saved one shown (rename)
function openPlaylistNameDialog(mode) {
  const dlg = $('#plDialog');
  dlg.dataset.mode = mode;
  $('#plDialogTitle').textContent = T(mode === 'rename' ? 'pls.renameTitle' : 'pls.saveTitle');
  $('#plDialogBtn').textContent = T(mode === 'rename' ? 'pls.renameBtn' : 'pls.saveBtn');
  dlg.showModal();
  $('#plName').focus();
  $('#plName').select();
}

// The saved playlist shown gets a new name (not the favourites, not an online list); the list
// on screen stays as it is, saved or not
function openRenamePlaylistDialog() {
  const active = activeSaved();
  if (!active || active.id === PL_FAV || active.online) return;
  $('#plName').value = active.name;
  openPlaylistNameDialog('rename');
}

function renameSavedPlaylist(name) {
  name = name.trim();
  const active = activeSaved();
  if (!name || !active || active.id === PL_FAV || active.online) return false;
  if (name === active.name) return true;
  const taken = state.playlists.find((p) => p.id !== active.id && !p.online && p.name.toLowerCase() === name.toLowerCase());
  if (taken || name.toLowerCase() === T('fav.name').toLowerCase()) {
    toast(T('pls.nameTaken', { name }), 'error');
    return false;
  }
  active.name = name;
  active.updated = Date.now(); // the newer one wins when syncing (sync-merge.js)
  renderPlaylistPicker();
  scheduleSave();
  syncView.changed();
  toast(T('pls.renamed', { name }), 'ok');
  return true;
}

async function savePlaylistAs(name) {
  name = name.trim();
  if (!name) return false;
  if (state.activePlaylist === PL_FAV && name.toLowerCase() === T('fav.name').toLowerCase()) {
    const before = new Map(state.favorites.map((f) => [trackKey(f), f.favAt || 0]));
    state.favorites = trackSnapshot(state.playlist).map((f) => ({ ...f, favAt: before.get(trackKey(f)) || Date.now() }));
    const now = new Set(state.favorites.map(trackKey));
    for (const k of before.keys()) if (!now.has(k)) state.sync.favRemoved[k] = Date.now();
    syncView.changed();
    renderPlaylistPicker();
    updateFavButton();
    scheduleSave();
    toast(T('pls.saved', { name: T('fav.name') }), 'ok');
    return true;
  }
  let target = state.playlists.find((p) => !p.online && p.name.toLowerCase() === name.toLowerCase());
  if (target && target.id !== state.activePlaylist && !(await ask(T('pls.confirmOverwrite', { name: target.name })))) return false;
  if (!target) {
    target = { id: uid(), name, tracks: [] };
    state.playlists.push(target);
  }
  target.name = name;
  target.tracks = trackSnapshot(state.playlist);
  target.updated = Date.now();
  state.activePlaylist = target.id;
  renderPlaylistPicker();
  scheduleSave();
  syncView.changed();
  toast(T('pls.saved', { name }), 'ok');
  return true;
}

async function loadSavedPlaylist(id) {
  let asked = false;
  if (isOnlineId(id)) {
    // Ask before the download, so the answer is not followed by a wait
    asked = playlistDirty();
    if (asked && !(await ask(T('pls.confirmDiscard')))) {
      renderPlaylistPicker();
      return;
    }
    $('#plSelect').disabled = true;
    const ok = await refreshOnlinePlaylist(id).finally(() => {
      $('#plSelect').disabled = false;
    });
    const cached = state.playlists.find((p) => p.id === id);
    if (!ok && !cached) {
      toast(T('pls.onlineErr'), 'error');
      renderPlaylistPicker();
      return;
    }
    if (!ok) toast(T('pls.onlineOffline'));
  }
  const target = id === PL_NEW ? null : id === PL_FAV ? favPlaylist() : id === PL_OFFLINE ? offlinePlaylist() : state.playlists.find((p) => p.id === id);
  if (id !== PL_NEW && !target) return;
  // An online list is always loaded fresh (it may just have been updated)
  if (!isOnlineId(id) && target && target.id === state.activePlaylist && !playlistDirty()) return;
  if (!asked && playlistDirty() && !(await ask(T('pls.confirmDiscard')))) {
    renderPlaylistPicker();
    return;
  }
  const loose = isLoose(); // a song played from an archive is not in the list: it plays on
  if (!currentStation && !loose) stopPlayback();
  // Fresh ids so the loaded copy never shares identity with the saved one
  state.playlist = target ? trackSnapshot(target.tracks).map((t) => ({ ...t, id: uid() })) : [];
  state.activePlaylist = target ? target.id : null;
  state.settings.randomMix = null;
  if (!loose) state.currentId = state.playlist.length ? state.playlist[0].id : null;
  state.shuffleDone.clear();
  state.history = [];
  state.selected.clear();
  coverCache.clear();
  thumbCache.clear();
  updateNowPlaying();
  loadCover(currentTrack());
  renderPlaylist();
  scheduleSave();
  queueMetadata();
  toast(target ? T('pls.loaded', { name: target.name }) : T('pls.newToast'), 'ok');
}

// ---------------------------------------------------------------------------
// Google sync (Settings → Account): favorites, saved playlists and settings in the app's
// hidden folder on the user's Google Drive, merged with what this computer has
// (rules in src/shared/sync-merge.js). Desktop only for now.
// ---------------------------------------------------------------------------
// Settings that follow the user; window layout and similar stay per computer
const SYNC_SETTINGS = ['accent', 'density', 'fade', 'barVu', 'miniVizOn', 'miniViz', 'nowViz', 'vizOverlay', 'vizClock', 'vizClockLook', 'vizTicker', 'vizTitle', 'vizDemo', 'vizDemoSec', 'vizToolsSec', 'vizToolsKeep', 'vizToolsClear', 'smoothAnim', 'pvScroll', 'pvCompact', 'pvLiveCh', 'arScope', 'arComposer', 'arYear',
  'modStereo', 'modEngine', 'trackerEngines', 'engineOpts', 'chipLength', 'searchSites', 'specType', 'scopeType', 'specSpeed', 'specPalettes', 'customPal', 'autoSubsong', 'arAutoNext', 'arPerPage', 'instDetect', 'lang', 'radio', 'radioStreams', 'fxOn', 'fx', 'fxProf'];

// ---------------------------------------------------------------------------
// Sync through a folder of the user's own (Settings → Account), beside or instead of Google:
// a NAS share, Syncthing, Nextcloud, Dropbox… Every device keeps one file of its own in it,
// modmelo-sync-<platform>-<id>.json, and reads the others' (merged as with Google, see
// src/shared/sync-merge.js). Each file has one writer, so the program that copies the folder
// between devices never has two versions of one file to choose from.
// settings.syncFolder = { id (path / Android tree URI), name }, settings.syncDevice = its file id
// ---------------------------------------------------------------------------
const folderSync = {
  f: (window.api && api.syncFolder) || null,
  busy: false,
  again: false,
  lastAt: 0,
  error: '',
  timer: 0,
  others: 0, // other devices' files read at the last sync

  folder() {
    const f = state.settings.syncFolder;
    return this.f && f && typeof f.id === 'string' && f.id ? f : null;
  },

  myName() {
    let d = state.settings.syncDevice;
    if (typeof d !== 'string' || !/^[a-z0-9-]{4,40}$/.test(d)) {
      d = `${String(api.platform || 'pc').toLowerCase().replace(/[^a-z0-9]/g, '') || 'pc'}-${Math.random().toString(36).slice(2, 8)}`;
      state.settings.syncDevice = d;
      scheduleSave();
    }
    return `modmelo-sync-${d}.json`;
  },

  changed() {
    if (!this.folder()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.now(), 8000);
  },

  async now() {
    const folder = this.folder();
    if (!folder) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.busy = true;
    this.error = '';
    this.render();
    const { merge, same } = this.f;
    try {
      const mine = this.myName();
      const names = await this.f.list(folder.id);
      const local = syncView.localDoc();
      let merged = local;
      let own = null;
      this.others = 0;
      for (const name of names) {
        let doc = null;
        try {
          doc = JSON.parse(await this.f.read(folder.id, name));
        } catch {
          continue; // half copied or not ours: the next sync reads it again
        }
        if (!doc || typeof doc !== 'object') continue;
        if (name === mine) own = doc;
        else this.others++;
        merged = merge(merged, doc);
      }
      if (!same(merged, merge(local, null))) syncView.apply(merged);
      if (!own || !same(merge(own, null), merged)) {
        const doc = { ...merged, savedAt: Date.now(), app: `ModMelo ${appInfo && appInfo.version ? appInfo.version : ''}`.trim(), device: api.platform || '' };
        await this.f.write(folder.id, mine, JSON.stringify(doc));
      }
      this.lastAt = Date.now();
    } catch (err) {
      this.error = (err && err.message) || String(err);
    } finally {
      this.busy = false;
      this.render();
      if (this.again) {
        this.again = false;
        this.now();
      }
    }
  },

  async pick() {
    try {
      const f = await this.f.pick();
      if (!f) return;
      state.settings.syncFolder = f;
      scheduleSave();
      this.lastAt = 0;
      await this.now();
      if (!this.error) toast(T('fsync.started', { name: f.name }), 'ok');
    } catch (err) {
      this.error = (err && err.message) || String(err);
      this.render();
    }
  },

  async stop() {
    if (!(await ask(T('fsync.confirmStop')))) return;
    state.settings.syncFolder = null;
    scheduleSave();
    this.error = '';
    this.lastAt = 0;
    this.render();
  },

  render() {
    const box = $('#fsync');
    if (!box) return;
    box.classList.toggle('hidden', !this.f);
    if (!this.f) return;
    const f = this.folder();
    const err = this.error ? `<div class="err">${esc(T('sync.error', { error: this.error }))}</div>` : '';
    if (!f) {
      $('#fsyncState').innerHTML = err;
      $('#fsyncActions').innerHTML = `<button class="btn primary" data-fsync="pick">${esc(T('fsync.pick'))}</button>`;
      return;
    }
    const when = this.busy ? T('sync.syncing') : this.lastAt ? T('sync.last', { time: new Date(this.lastAt).toLocaleTimeString(I18N.lang, { hour: '2-digit', minute: '2-digit' }) }) : '';
    const others = this.lastAt && !this.busy ? T('fsync.others', { n: this.others }) : '';
    $('#fsyncState').innerHTML = `<span class="avatar folder"><svg><use href="#i-folder"/></svg></span>
      <span class="who"><b title="${esc(f.id)}">${esc(f.name)}</b><span class="muted">${esc([when, others].filter(Boolean).join(' · '))}</span>${err}</span>`;
    $('#fsyncActions').innerHTML = `<button class="btn" data-fsync="now"${this.busy ? ' disabled' : ''}>${esc(T('sync.now'))}</button>
      <button class="btn" data-fsync="pick">${esc(T('fsync.change'))}</button>
      <button class="link-btn" data-fsync="stop">${esc(T('fsync.stop'))}</button>`;
  },

  init() {
    this.render();
    if (!this.f) return;
    $('#fsyncActions').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fsync]');
      if (!b) return;
      const a = b.dataset.fsync;
      if (a === 'pick') this.pick();
      else if (a === 'now') this.now();
      else if (a === 'stop') this.stop();
    });
    if (this.folder()) this.now();
    // the other devices' changes come in through the folder: look again now and then
    setInterval(() => this.now(), 5 * 60 * 1000);
    const back = () => {
      if (this.folder() && Date.now() - this.lastAt > 60 * 1000) this.now();
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && back());
  }
};

const syncView = {
  g: (window.api && api.google) || null,
  account: null,
  busy: false,
  again: false,
  signingIn: false,
  lastAt: 0,
  error: '',
  fileId: null,
  timer: 0,
  settingsHash: null,

  enabled() {
    return !!(this.g && this.g.configured);
  },

  pickSettings() {
    const out = {};
    for (const k of SYNC_SETTINGS) if (state.settings[k] !== undefined) out[k] = state.settings[k];
    return out;
  },

  // Called before each save: a changed synced setting gets a new time stamp
  noteSettings() {
    const h = JSON.stringify(this.pickSettings());
    if (this.settingsHash !== null && h !== this.settingsHash) {
      state.sync.settingsAt = Date.now();
      this.changed();
    }
    this.settingsHash = h;
  },

  localDoc() {
    return {
      v: 1,
      favorites: state.favorites,
      favRemoved: state.sync.favRemoved,
      playlists: state.playlists,
      plRemoved: state.sync.plRemoved,
      settings: this.pickSettings(),
      settingsAt: state.sync.settingsAt
    };
  },

  apply(doc) {
    const langBefore = state.settings.lang;
    state.favorites = doc.favorites;
    state.playlists = doc.playlists;
    state.sync = { favRemoved: doc.favRemoved, plRemoved: doc.plRemoved, settingsAt: doc.settingsAt };
    for (const k of SYNC_SETTINGS) if (doc.settings && doc.settings[k] !== undefined) state.settings[k] = doc.settings[k];
    if (!PV_SCROLL_MODES.includes(state.settings.pvScroll)) state.settings.pvScroll = 'smooth'; // "ease" from 1.6.1 and older
    if (state.activePlaylist && state.activePlaylist !== PL_FAV && !state.playlists.some((p) => p.id === state.activePlaylist)) state.activePlaylist = null;
    this.settingsHash = JSON.stringify(this.pickSettings());
    applySettings();
    FX.refresh();
    tracker.setStereo(state.settings.modStereo);
    if (tracker.meta) tracker.setOpts(tracker.meta.engine, engineOpts(tracker.meta.engine));
    applySidOpts();
    enginePop.refresh();
    chip.setLimit(state.settings.chipLength);
    if (state.settings.lang !== langBefore) applyLanguage();
    renderPlaylistPicker();
    updateFavButton();
    if (archivesView.list) archivesView.renderScope();
    scheduleSave();
  },

  // A local change: sync a little later, so several changes go in one write
  changed() {
    folderSync.changed();
    if (!this.account) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.now(), 8000);
  },

  async now() {
    if (!this.account) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.busy = true;
    this.error = '';
    this.render();
    try {
      const remote = await this.g.read();
      this.fileId = remote.id;
      const local = this.localDoc();
      const merged = this.g.merge(local, remote.doc);
      if (!this.g.same(merged, this.g.merge(local, null))) this.apply(merged);
      const core = remote.doc ? this.g.merge(remote.doc, null) : null;
      if (!core || !this.g.same(core, merged)) {
        this.fileId = await this.g.write({ ...merged, savedAt: Date.now(), app: `ModMelo ${appInfo && appInfo.version ? appInfo.version : ''}`.trim() }, this.fileId);
      }
      this.lastAt = Date.now();
    } catch (err) {
      if (err && (err.code === 'signed_out' || /not signed in/.test(err.message))) this.account = null;
      this.error = (err && err.message) || String(err);
    } finally {
      this.busy = false;
      this.render();
      if (this.again) {
        this.again = false;
        this.now();
      }
    }
  },

  async signIn() {
    this.signingIn = true;
    this.error = '';
    this.render();
    try {
      this.account = await this.g.signIn();
      toast(T('sync.signedIn', { email: this.account.email }), 'ok');
      this.signingIn = false;
      await this.now();
    } catch (err) {
      const msg = (err && err.message) || String(err);
      if (msg !== 'cancelled') this.error = msg === 'timeout' ? T('sync.timeout') : msg;
    } finally {
      this.signingIn = false;
      this.render();
    }
  },

  async signOut() {
    if (!(await ask(T('sync.confirmSignOut')))) return;
    await this.g.signOut();
    this.account = null;
    this.fileId = null;
    this.lastAt = 0;
    this.render();
  },

  async removeRemote() {
    if (!(await ask(T('sync.confirmRemove')))) return;
    try {
      await this.g.removeRemote();
      this.fileId = null;
      await this.g.signOut();
      this.account = null;
      toast(T('sync.removed'), 'ok');
    } catch (err) {
      toast(T('sync.error', { error: (err && err.message) || String(err) }), 'error');
    }
    this.render();
  },

  render() {
    const st = $('#syncState');
    const act = $('#syncActions');
    if (!st) return;
    if (!this.enabled()) {
      st.innerHTML = `<span class="muted">${esc(T(this.g ? 'sync.notConfigured' : 'sync.unavailable'))}</span>`;
      act.innerHTML = '';
      return;
    }
    const err = this.error ? `<div class="err">${esc(T('sync.error', { error: this.error }))}</div>` : '';
    if (this.signingIn) {
      st.innerHTML = `<span class="spinner"></span><span>${esc(T('sync.waiting'))}</span>`;
      act.innerHTML = `<button class="btn" data-sync="cancel">${esc(T('sync.cancel'))}</button>`;
      return;
    }
    if (!this.account) {
      st.innerHTML = err;
      act.innerHTML = `<button class="btn primary" data-sync="signin">${esc(T('sync.signIn'))}</button>`;
      return;
    }
    const a = this.account;
    const when = this.busy ? T('sync.syncing') : this.lastAt ? T('sync.last', { time: new Date(this.lastAt).toLocaleTimeString(I18N.lang, { hour: '2-digit', minute: '2-digit' }) }) : '';
    st.innerHTML = `<span class="avatar">${esc((a.name || a.email || '?').trim().charAt(0).toUpperCase())}</span>
      <span class="who"><b>${esc(a.name || a.email)}</b><span class="muted">${esc(a.name ? a.email : '')}${a.name && when ? ' · ' : ''}${esc(when)}</span>${err}</span>`;
    act.innerHTML = `<button class="btn" data-sync="now"${this.busy ? ' disabled' : ''}>${esc(T('sync.now'))}</button>
      <button class="btn" data-sync="signout">${esc(T('sync.signOut'))}</button>
      <button class="link-btn" data-sync="remove">${esc(T('sync.remove'))}</button>`;
  },

  async init() {
    this.settingsHash = JSON.stringify(this.pickSettings());
    $('#syncActions').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sync]');
      if (!b) return;
      const a = b.dataset.sync;
      if (a === 'signin') this.signIn();
      else if (a === 'cancel') this.g.cancelSignIn();
      else if (a === 'now') this.now();
      else if (a === 'signout') this.signOut();
      else if (a === 'remove') this.removeRemote();
    });
    if (!this.enabled()) return this.render();
    this.account = await this.g.account().catch(() => null);
    this.render();
    if (!this.account) return;
    this.now();
    // Pick up changes made on other computers
    setInterval(() => this.now(), 5 * 60 * 1000);
    window.addEventListener('focus', () => {
      if (Date.now() - this.lastAt > 60 * 1000) this.now();
    });
  }
};

// ---------------------------------------------------------------------------
// Favorites (heart in the player bar)
// ---------------------------------------------------------------------------
function isFavorite(t) {
  if (!t) return false;
  const k = trackKey(t);
  return state.favorites.some((f) => trackKey(f) === k);
}

// Radio stations played from the Radio screen are not tracks, so they cannot be favorites
const favTarget = () => (currentStation ? null : currentTrack());

function updateFavButton() {
  const btn = $('#btnFav');
  if (!btn) return;
  const t = favTarget();
  const on = isFavorite(t);
  btn.disabled = !t;
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.title = T(on ? 'fav.remove' : 'tip.fav');
  enginePop.refresh();
}

function toggleFavorite() {
  const t = favTarget();
  if (!t) return;
  const k = trackKey(t);
  if (isFavorite(t)) {
    state.favorites = state.favorites.filter((f) => trackKey(f) !== k);
    state.sync.favRemoved[k] = Date.now();
    toast(T('fav.removed', { title: t.title }));
  } else {
    state.favorites.push(...trackSnapshot([t]).map((f) => ({ ...f, favAt: Date.now() })));
    toast(T('fav.added', { title: t.title }), 'ok');
    const btn = $('#btnFav');
    btn.classList.remove('pop');
    void btn.offsetWidth; // restart the animation
    btn.classList.add('pop');
  }
  updateFavButton();
  renderPlaylistPicker();
  scheduleSave();
  syncView.changed();
}

// ---------------------------------------------------------------------------
// Sharing a playlist: the songs on screen that come from an archive are written to a JSON file
// that the playlists page on sampl.cz (SHARE_URL, its Add playlist dialog) takes and, once it has checked it, publishes as
// an online playlist. Only the archive's address of a song goes in: a local file (a path, a
// content:// URI, a file of the web version) is left out, even when it was downloaded from an
// archive and still knows where from (track.remote). The same song twice is written once.
// ---------------------------------------------------------------------------
const SHARE_URL = 'https://sampl.cz/modmelo/playlists/#add';
const SHARE_FORMAT = 'modmelo-playlist';

// { archiveId, url, fileName } of a song an archive has, or null (a local file, a stream)
function shareSource(t) {
  if (!t || t.type === 'stream') return null;
  const o = t.type === 'remote' ? t : t.remote;
  if (!o || typeof o.archiveId !== 'string' || typeof o.url !== 'string' || !/^https:\/\//i.test(o.url)) return null;
  return { archiveId: o.archiveId, url: o.url, fileName: o.fileName || '' };
}

function sharePlaylistDoc(name, tracks) {
  const seen = new Set();
  const out = [];
  for (const t of tracks) {
    const src = shareSource(t);
    if (!src || seen.has(src.url)) continue;
    seen.add(src.url);
    out.push({ archiveId: src.archiveId, url: src.url, fileName: src.fileName, title: String(t.title || '').slice(0, 200), artist: String(t.artist || '').slice(0, 200) });
  }
  return {
    doc: { format: SHARE_FORMAT, version: 1, app: `ModMelo ${(appInfo && appInfo.version) || ''}`.trim(), name, exported: new Date().toISOString(), tracks: out },
    left: tracks.filter((t) => !shareSource(t)).length // local files and streams (a song twice is not counted)
  };
}

async function exportSharedPlaylist() {
  const active = activeSaved();
  const mix = state.settings.randomMix;
  const name = (active && active.name) || (mix && mix.name) || T('pls.unsaved');
  const { doc, left } = sharePlaylistDoc(name, state.playlist);
  if (!doc.tracks.length) {
    toast(T('pls.shareNone'), 'error');
    return;
  }
  const file = `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'playlist'}.modmelo.json`;
  const text = JSON.stringify(doc, null, 1);
  try {
    if (!api.saveText) throw new Error('?');
    const where = await api.saveText(file, text);
    if (!where) return; // cancelled
  } catch (err) {
    toast(T('pls.shareFail', { err: (err && err.message) || String(err) }), 'error');
    return;
  }
  const msg = T('pls.shareDone', { n: doc.tracks.length }) + (left ? ` ${T('pls.shareLeft', { n: left })}` : '');
  if (await ask(`${msg}\n\n${T('pls.shareOpen')}`)) api.openExternal(SHARE_URL);
}

async function deleteSavedPlaylist() {
  const active = activeSaved();
  if (!active || active.id === PL_FAV) return;
  if (!(await ask(T('pls.confirmDelete', { name: active.name })))) return;
  state.playlists = state.playlists.filter((p) => p.id !== active.id);
  state.sync.plRemoved[active.id] = Date.now();
  syncView.changed();
  state.activePlaylist = null;
  renderPlaylistPicker();
  scheduleSave();
  toast(T('pls.deleted', { name: active.name }));
}

function playNext(ids) {
  const set = new Set(ids);
  const moving = state.playlist.filter((t) => set.has(t.id) && t.id !== state.currentId);
  if (!moving.length) return;
  state.playlist = state.playlist.filter((t) => !set.has(t.id) || t.id === state.currentId);
  const at = state.playlist.findIndex((t) => t.id === state.currentId) + 1;
  state.playlist.splice(at, 0, ...moving);
  renderPlaylist();
  scheduleSave();
  toast(moving.length === 1 ? T('toast.queued', { title: moving[0].title }) : T('toast.queuedN', { n: moving.length }), 'ok');
}

function makeStreamTrack(url, title, extra = {}) {
  let name = title;
  if (!name) {
    try {
      const u = new URL(url);
      name = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname);
    } catch {
      name = url;
    }
  }
  return {
    id: uid(),
    type: 'stream',
    src: url,
    title: name,
    artist: extra.artist || T('info.internetStream'),
    album: extra.album || '',
    duration: 0,
    favicon: extra.favicon || '',
    stationUuid: extra.stationUuid || '',
    codec: extra.codec || '',
    bitrate: extra.bitrate || null,
    metaLoaded: true
  };
}

function applyMeta(track, m) {
  // Songs from online playlists keep the playlist's title and artist
  if (m.title && !track.curated) track.title = m.title;
  if (m.artist && !track.curated) track.artist = m.artist;
  if (m.album && !track.albumKept) track.album = m.album;
  if (m.duration) track.duration = m.duration;
  track.codec = m.codec || '';
  track.container = m.container || '';
  track.bitrate = m.bitrate || null;
  track.sampleRate = m.sampleRate || null;
  track.bits = m.bitsPerSample || null;
  track.channels = m.channels || null;
  track.lossless = m.lossless;
  track.year = m.year || null;
  if (m.engine && track.type === 'chip') track.engine = m.engine;
  if (m.module || m.chip) track.metaLoaded = true;
}

function applyChipMeta(track, meta) {
  const info = meta.info || {};
  const clean = (x) => (typeof x === 'string' ? x.trim() : '');
  if (clean(info.title) && !track.curated) track.title = clean(info.title);
  if (clean(info.artist) && !track.curated) track.artist = clean(info.artist);
  if ((clean(info.album) || clean(info.game)) && !track.albumKept) track.album = clean(info.album) || clean(info.game);
  if (meta.known) track.duration = meta.duration;
  if (clean(info.format)) track.codec = clean(info.format);
  if (info.channels) track.channels = info.channels;
  if (info.sampleRate) track.sampleRate = info.sampleRate;
  if (info.bitsPerSample) track.bits = info.bitsPerSample;
  track.subsongs = meta.subs;
  updateRow(track);
  renderSummary();
  scheduleSave();
}

function applyModuleMeta(track, meta) {
  if (meta.title && meta.title.trim() && !track.curated) track.title = meta.title.trim();
  if (meta.artist && !track.curated) track.artist = meta.artist;
  if (meta.duration) track.duration = meta.duration;
  track.codec = meta.typeLong || track.codec;
  track.container = (meta.type || track.container || 'MOD').toUpperCase();
  track.channels = meta.channels.length;
  track.tracker = meta.tracker || '';
  track.samples = meta.samples.filter((x) => x.trim()).length;
  updateRow(track);
  renderSummary();
  scheduleSave();
}

// Read tags of local files one by one (covers are loaded lazily, see thumbnails).
// META_VERSION: a track read by an older version is read again (3: the true length of a
// constant-bitrate MP3, which was taken from the first megabyte only)
const META_VERSION = 3;
let metaRunning = false;
async function queueMetadata() {
  if (metaRunning) return;
  metaRunning = true;
  try {
    let n = 0;
    let todo = [];
    let pending;
    // the tracks to read, taken again when the list ran out (tracks added meanwhile)
    const nextPending = () => {
      while (todo.length) {
        const t = todo.shift();
        if (!t.metaLoaded) return t; // a track removed meanwhile is harmless (no row)
      }
      todo = (looseTrack ? [...state.playlist, looseTrack] : state.playlist).filter((t) => isFileTrack(t) && !t.metaLoaded);
      return todo.shift();
    };
    while ((pending = nextPending())) {
      const m = await api.readMeta(pending.path, false);
      pending.metaLoaded = true;
      pending.metaVersion = META_VERSION;
      if (m.ok) applyMeta(pending, m);
      updateRow(pending);
      if (pending.id === state.currentId) updateNowPlaying();
      if (++n % 25 === 0) renderSummary();
    }
    renderSummary();
    renderUpNext();
    scheduleSave();
  } finally {
    metaRunning = false;
  }
}

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------
function teardownHls() {
  if (hls) {
    hls.destroy();
    hls = null;
  }
  if (mseStream) {
    mseStream.stop();
    mseStream = null;
  }
}

// MP3 radio on Windows: WebView2 hands an MP3 stream set as the element's src to Windows' own
// media stack, which takes 10–30 s (and FLAC a while) before it plays; Ogg, which it decodes
// itself, starts at once. Fed through Media Source Extensions, MP3 goes through Chromium's own
// parser and starts in a moment. The stream is fetched here and appended as it comes; what
// was played more than a minute ago is dropped. A stream that ends or breaks counts as lost
// (the usual reconnect). Only for MP3 (other types keep the element's own loading).
let mseStream = null;
const MSE_MP3 = !!(api.mseMp3 && window.MediaSource && MediaSource.isTypeSupported('audio/mpeg'));

function playMp3Mse(el, res, token, ctrl) {
  const ms = new MediaSource();
  const blob = URL.createObjectURL(ms);
  let stopped = false;
  const lost = () => {
    if (stopped || token !== loadToken) return;
    stopped = true;
    if (!streamLost()) handlePlaybackError(T('err.network'));
  };
  ms.addEventListener('sourceopen', async () => {
    URL.revokeObjectURL(blob);
    let sb;
    try {
      sb = ms.addSourceBuffer('audio/mpeg');
      sb.mode = 'sequence';
    } catch {
      return lost();
    }
    const queue = [];
    const pump = () => {
      if (stopped || sb.updating || !queue.length || ms.readyState !== 'open') return;
      // what was played long ago goes first
      if (sb.buffered.length && el.currentTime - sb.buffered.start(0) > 90) {
        sb.remove(sb.buffered.start(0), el.currentTime - 30);
        return;
      }
      const chunk = queue.length === 1 ? queue[0] : new Uint8Array(queue.reduce((n, c) => n + c.length, 0));
      if (queue.length > 1) {
        let at = 0;
        for (const c of queue) {
          chunk.set(c, at);
          at += c.length;
        }
      }
      queue.length = 0;
      try {
        sb.appendBuffer(chunk);
      } catch {
        lost();
      }
    };
    sb.addEventListener('updateend', pump);
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        queue.push(value);
        pump();
      }
    } catch {
      /* aborted or dropped */
    }
    lost();
  }, { once: true });
  el.src = blob;
  return {
    stop() {
      stopped = true;
      ctrl.abort();
    }
  };
}

// Make `next` the active engine and silence the others
function switchEngine(next) {
  syncLoop();
  for (const eng of [tracker, chip, cue]) if (eng !== next) eng.stop();
  if (next !== streamAudio) streamTap.stop();
  for (const el of new Set([audio, streamAudio])) {
    if (el === next) continue;
    if (hls && hls.media === el) teardownHls();
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  media = next;
  updateSubsongControls();
}

function hasSource() {
  return isAudioEl(media) ? !!(media.getAttribute('src') || hls) : !!media.loaded;
}

function stopPlayback() {
  loadToken++;
  teardownHls();
  streamTap.stop();
  tracker.stop();
  chip.stop();
  cue.stop();
  media = audio;
  for (const el of new Set([audio, streamAudio])) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  setLoading(false);
  updatePlayButton();
  updateTime();
}

// A stream the desktop app's proxy has not got playing in this time plays from its own address
// instead (without the analyzer), and so does every later stream from that host in this run.
// Seen on Windows, where some radios took very long through the proxy and not on their own.
const STREAM_DIRECT_MS = 6000;
const directHosts = new Set();
// The app's own proxy on this device adds the CORS headers itself, whatever the station sends
const viaOwnProxy = (u) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/p\//i.test(u);
const hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '';
  }
};

async function loadSource(src, isStream, { cors = true, direct = false } = {}) {
  const token = ++loadToken;
  teardownHls();
  liveOffset = null;
  const el = isStream ? streamAudio : audio;
  if (media !== el) switchEngine(el);
  else syncLoop();
  setLoading(true);
  const host = isStream && typeof src === 'string' ? hostOf(src) : '';
  const goDirect = isStream && (direct || (host && directHosts.has(host)));
  if (goDirect) cors = false; // the station's own server may send no CORS headers
  corsFallback = streamRetried = !cors;
  let url = src;
  if (isStream) {
    const tap = streamTap.supported && el !== audio && !goDirect ? uid() : null;
    url = await api.resolveStream(src, goDirect ? { direct: true } : tap ? { tap } : undefined);
    if (token !== loadToken) return false;
    // The second try of a proxied stream keeps CORS: the first one failed for another reason
    // (the network, a slow server), and without CORS there would be nothing to analyze
    if (viaOwnProxy(url)) {
      cors = true;
      corsFallback = false;
    }
    // Only proxied streams have a tap (HLS goes through hls.js)
    if (tap && /\/p\/[^?]*\?.*[?&]tap=/.test(url)) streamTap.start(tap);
    else if (el !== audio) streamTap.unsupported();
  } else {
    streamTap.stop();
  }
  el.crossOrigin = cors ? 'anonymous' : null;
  if (!cors) el.removeAttribute('crossorigin');
  const isHls = /\.m3u8($|\?)/i.test(url);
  if (isHls && window.Hls && Hls.isSupported()) {
    hls = new Hls({ enableWorker: true, lowLatencyMode: false });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (data.fatal) {
        teardownHls();
        handlePlaybackError('HLS stream error');
      }
    });
    hls.loadSource(url);
    hls.attachMedia(el);
  } else if (isStream && MSE_MP3 && (await (async () => {
    // fetched here first: an MP3 goes through Media Source Extensions (see playMp3Mse)
    const ctrl = new AbortController();
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (token !== loadToken) {
        ctrl.abort();
        return true;
      }
      if (!res.ok || !res.body || !/^audio\/(mpeg|mp3|x-mpeg)/i.test(res.headers.get('content-type') || '')) {
        ctrl.abort();
        return false;
      }
      mseStream = playMp3Mse(el, res, token, ctrl);
      return true;
    } catch {
      return false; // no CORS (the station's own address) or no answer: the element tries
    }
  })())) {
    if (token !== loadToken) return false;
  } else {
    el.src = url;
    // through the proxy and still silent after a while: the station's own address
    if (isStream && !goDirect && host && url !== src) {
      setTimeout(() => {
        if (token !== loadToken || el.paused || el.error || el.readyState >= 3) return;
        directHosts.add(host);
        loadSource(src, true, { direct: true });
      }, STREAM_DIRECT_MS);
    }
  }
  el.volume = state.settings.fade ? 0 : state.volume;
  try {
    await el.play();
    if (state.settings.fade) fadeTo(state.volume, 260);
  } catch (err) {
    if (token !== loadToken) return false;
    if (err && err.name === 'AbortError') return false;
    if (isStream && streamLost()) return false; // a stream that played: its connection dropped
    // The first failure of a stream is retried by the 'error' handler.
    if (!streamRetried && isStream && !hls && el.error) return false;
    handlePlaybackError(err && err.message);
    return false;
  }
  vizAttach();
  return true;
}

// ---------------------------------------------------------------------------
// Export (pattern view): renders the playing module with the channels muted in the
// pattern view left out, in a worker with its own engine instance, and encodes it there
// to the format picked in the Export ▾ popup (each format with its own settings)
// ---------------------------------------------------------------------------
let moduleExport = null;

const XP_RATES_PCM = [22050, 32000, 44100, 48000, 88200, 96000, 192000];
const xpRate = (rates, def = 48000) => ({
  key: 'rate', label: 'xp.rate', kind: 'select', def, options: rates.map((r) => [r, `=${+(r / 1000).toFixed(2)} kHz`]) // 22.05 kHz
});
const XP_BITS = { key: 'bits', label: 'xp.bits', kind: 'select', def: 16, options: [[16, 'xp.bits16'], [24, 'xp.bits24'], [32, 'xp.bits32f']], hint: 'xp.bitsHint' };
const XP_BITS_INT = { key: 'bits', label: 'xp.bits', kind: 'select', def: 16, options: [[16, 'xp.bits16'], [24, 'xp.bits24']] };
const xpKbps = (list) => list.map((k) => [k, `=${k} kbit/s`]);
// Vorbis quality -> its nominal bitrate (stereo, 44.1 kHz), shown next to the slider
const VORBIS_KBPS = { '-1': 45, 0: 64, 1: 80, 2: 96, 3: 112, 4: 128, 5: 160, 6: 192, 7: 224, 8: 256, 9: 320, 10: 500 };
// Option: as the engine options (key, label, kind 'select' | 'range' | 'toggle', def), plus
// `when(settings)`: shown only then. `kind` of the format: pcm (uncompressed), lossless, lossy.
const EXPORT_FORMATS = {
  wav: { name: 'WAV', ext: 'wav', mime: 'audio/wav', kind: 'pcm', desc: 'xp.wav', opts: [XP_BITS, xpRate(XP_RATES_PCM)] },
  flac: { name: 'FLAC', ext: 'flac', mime: 'audio/flac', kind: 'lossless', desc: 'xp.flac', opts: [
    { key: 'level', label: 'xp.level', kind: 'range', min: 0, max: 8, step: 1, def: 5, hint: 'xp.levelHint' },
    XP_BITS_INT, xpRate(XP_RATES_PCM)
  ] },
  mp3: { name: 'MP3', ext: 'mp3', mime: 'audio/mpeg', kind: 'lossy', desc: 'xp.mp3', opts: [
    { key: 'mode', label: 'xp.mode', kind: 'select', def: 'cbr', options: [['cbr', 'xp.cbr'], ['vbr', 'xp.vbr']], hint: 'xp.modeHint' },
    { key: 'bitrate', label: 'xp.bitrate', kind: 'select', def: 320, options: xpKbps([128, 160, 192, 224, 256, 320]), when: (s) => s.mode !== 'vbr' },
    { key: 'quality', label: 'xp.quality', kind: 'select', def: 2, when: (s) => s.mode === 'vbr', hint: 'xp.mp3QualityHint',
      options: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((q) => [q, `=V${q} (~${[245, 225, 190, 175, 165, 130, 115, 100, 85, 65][q]} kbit/s)`]) },
    xpRate([32000, 44100, 48000])
  ] },
  opus: { name: 'Opus', ext: 'opus', mime: 'audio/ogg', kind: 'lossy', desc: 'xp.opus', opts: [
    { key: 'bitrate', label: 'xp.bitrate', kind: 'select', def: 160, options: xpKbps([64, 96, 128, 160, 192, 256]) },
    { key: 'vbr', label: 'xp.opusVbr', kind: 'toggle', def: true, hint: 'xp.opusVbrHint' },
    { ...xpRate([48000, 24000, 16000, 12000, 8000]), hint: 'xp.opusRateHint' }
  ] },
  aac: { name: 'AAC', ext: 'm4a', mime: 'audio/mp4', kind: 'lossy', desc: 'xp.aac', opts: [
    { key: 'bitrate', label: 'xp.bitrate', kind: 'select', def: 256, options: xpKbps([96, 128, 160, 192, 256, 320]) },
    xpRate([32000, 44100, 48000])
  ] },
  vorbis: { name: 'Ogg Vorbis', ext: 'ogg', mime: 'audio/ogg', kind: 'lossy', desc: 'xp.vorbis', opts: [
    { key: 'quality', label: 'xp.quality', kind: 'range', min: -1, max: 10, step: 1, def: 6, hint: 'xp.vorbisQualityHint',
      show: (v) => `q${v} · ~${VORBIS_KBPS[v]} kbit/s` },
    xpRate([22050, 32000, 44100, 48000])
  ] },
  alac: { name: 'ALAC', ext: 'm4a', mime: 'audio/mp4', kind: 'lossless', desc: 'xp.alac', opts: [XP_BITS_INT, xpRate(XP_RATES_PCM)] },
  aiff: { name: 'AIFF', ext: 'aiff', mime: 'audio/aiff', kind: 'pcm', desc: 'xp.aiff', opts: [XP_BITS, xpRate(XP_RATES_PCM)] }
};

function exportFormat() {
  const f = state.settings.exportFormat;
  return EXPORT_FORMATS[f] ? f : 'wav';
}

// The settings of a format: its defaults with what was changed on top
function exportOpts(fmt) {
  const saved = (state.settings.exportOpts || {})[fmt] || {};
  const out = {};
  for (const o of EXPORT_FORMATS[fmt].opts) {
    const v = saved[o.key];
    const ok = v !== undefined && (o.kind !== 'select' || o.options.some((x) => x[0] === v));
    out[o.key] = ok ? v : o.def;
  }
  return out;
}

function setExportOpt(fmt, key, value) {
  const all = { ...(state.settings.exportOpts || {}) };
  all[fmt] = { ...(all[fmt] || {}), [key]: value };
  setSetting('exportOpts', all);
}

// Roughly how big the file will be (lossless and VBR formats: no guess)
function exportSizeGuess(fmt, s, seconds) {
  if (!(seconds > 0)) return 0;
  const k = EXPORT_FORMATS[fmt].kind;
  if (k === 'pcm') return seconds * s.rate * 2 * (s.bits / 8);
  if (fmt === 'mp3' && s.mode !== 'vbr') return (seconds * s.bitrate * 1000) / 8;
  if (fmt === 'aac' || fmt === 'opus') return (seconds * s.bitrate * 1000) / 8;
  return 0;
}

// "Space Debris (ch 1,2,4).flac": the channels that are heard, numbered from 1
function exportFileName(base, channels, muted, ext) {
  const clean = String(base || 'module').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'module';
  if (!muted.length) return `${clean}.${ext}`;
  const heard = [];
  for (let c = 0; c < channels; c++) if (!muted.includes(c)) heard.push(c + 1);
  const list = heard.join(',');
  return `${clean} (${list.length <= 40 ? `ch ${list}` : `${heard.length} of ${channels} ch`}).${ext}`;
}

// "Space Debris - 03 Bass.flac": a channel's own file next to the one picked in the save
// dialog (`path`), numbered from 1, with the channel's name from the module when it has one
function stemPath(path, ch, channels, chName, ext) {
  const base = path.replace(/\.[^.\\/]*$/, '');
  const nn = String(ch + 1).padStart(Math.max(2, String(channels).length), '0');
  const name = String(chName || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  return `${base} - ${nn}${name ? ` ${name}` : ''}.${ext}`;
}

// The channels a stem export writes: those heard (not muted in the pattern view)
function stemChannels() {
  const meta = tracker.meta;
  if (!meta || !meta.canMute) return [];
  const muted = exportMuted();
  return meta.channels.map((_, c) => c).filter((c) => !muted.includes(c));
}

const EXPORT_OUTPUTS = ['mix', 'channels', 'instruments'];
// (exportStems: the older on/off setting of "Separate tracks")
const exportOutput = () => (EXPORT_OUTPUTS.includes(state.settings.exportOutput) ? state.settings.exportOutput : state.settings.exportStems ? 'channels' : 'mix');
const exportStemsOn = () => exportOutput() === 'channels';

// A cancellable export of many files: cancel() stops every render under way
function exportJob() {
  const job = {
    cancelled: false,
    workers: new Set(),
    cancel() {
      if (job.cancelled) return;
      job.cancelled = true;
      for (const x of job.workers) x.stop();
      job.workers.clear();
    }
  };
  return job;
}
const cancelledError = () => Object.assign(new Error('cancelled'), { cancelled: true });

// `isolate`: an instrument rendered alone (stems/); `job`: the exportJob it belongs to
function renderModule(buf, muted, format, settings, onProgress, { isolate = null, job = null, fileChannels = false } = {}) {
  return new Promise((resolve, reject) => {
    if (job && job.cancelled) {
      reject(cancelledError());
      return;
    }
    const w = new Worker('tracker-render.worker.js', { type: 'module' });
    const entry = { stop: () => done(reject, cancelledError()) };
    if (job) job.workers.add(entry);
    const done = (fn, v) => {
      w.terminate();
      if (job) job.workers.delete(entry);
      fn(v);
    };
    w.onmessage = (e) => {
      const d = e.data;
      if (d.cmd === 'progress') onProgress(d.p);
      else if (d.cmd === 'done') done(resolve, d);
      else if (d.cmd === 'err') done(reject, new Error(d.val));
    };
    w.onerror = (e) => done(reject, new Error(e.message || 'Worker error'));
    const engine = (tracker.meta && tracker.meta.engine) || 'openmpt';
    w.postMessage({
      buf, sampleRate: Number(settings.rate) || 48000, stereo: state.settings.modStereo, muted, engine,
      opts: engineOpts(engine), ext: moduleFormat(currentTrack()), format, settings, isolate, fileChannels
    }, [buf]);
  });
}

function exportMuted() {
  const meta = tracker.meta;
  return meta && meta.canMute ? [...patternView.muted].sort((a, b) => a - b) : [];
}

async function exportModule(fmt = exportFormat()) {
  if (moduleExport || !api.saveDialog || media !== tracker || !tracker.meta || !tracker.url) return;
  if (exportOutput() === 'instruments') return exportModuleInstruments(fmt);
  if (exportStemsOn() && tracker.meta.canMute) return exportModuleStems(fmt);
  const meta = tracker.meta;
  const f = EXPORT_FORMATS[fmt];
  const settings = exportOpts(fmt);
  const t = currentTrack();
  const muted = exportMuted();
  if (muted.length >= meta.channels.length) {
    toast(T('pv.exportAllMuted'), 'error');
    return;
  }
  const name = exportFileName((meta.title && meta.title.trim()) || (t && t.title), meta.channels.length, muted, f.ext);
  const path = await api.saveDialog(name, { name: f.name, ext: f.ext });
  if (!path) return;
  const btn = $('#pvExport');
  const label = $('#pvExportLabel');
  moduleExport = { path };
  btn.disabled = true;
  btn.classList.add('busy');
  const showP = (p) => {
    label.textContent = T('pv.exporting', { p: Math.round(p * 100) });
  };
  showP(0);
  try {
    const res = await fetch(tracker.url);
    if (!res.ok) throw new Error(T('err.load', { status: res.status }));
    const { bytes } = await renderModule(await res.arrayBuffer(), muted, fmt, settings, showP);
    showP(1);
    await api.writeBytes(path, new Uint8Array(bytes), f.mime);
    toast(T('pv.exported', { name: path.split(/[\\/]/).pop() }), 'ok');
  } catch (err) {
    toast(T('pv.exportFail', { err: (err && err.message) || String(err) }), 'error');
  } finally {
    moduleExport = null;
    btn.disabled = false;
    btn.classList.remove('busy');
    label.textContent = T('pv.export');
  }
}

// Separate tracks: every channel heard rendered alone (the others muted) into a file of its
// own, a few at a time in parallel workers. Channels that stay silent the whole song (empty
// in the module) are not saved.
async function exportModuleStems(fmt) {
  const meta = tracker.meta;
  const f = EXPORT_FORMATS[fmt];
  const settings = exportOpts(fmt);
  const t = currentTrack();
  const chans = stemChannels();
  if (!chans.length) {
    toast(T('pv.exportAllMuted'), 'error');
    return;
  }
  const total = meta.channels.length;
  const name = exportFileName((meta.title && meta.title.trim()) || (t && t.title), total, [], f.ext);
  const path = await api.saveDialog(name, { name: f.name, ext: f.ext });
  if (!path) return;
  const btn = $('#pvExport');
  const label = $('#pvExportLabel');
  const job = exportJob();
  moduleExport = { path, job };
  btn.classList.add('busy');
  btn.title = T('pv.exportCancel');
  const prog = new Array(chans.length).fill(0);
  let lastP = -1;
  const showP = () => {
    const p = Math.round((prog.reduce((a, b) => a + b, 0) / prog.length) * 100);
    if (p === lastP) return;
    lastP = p;
    label.textContent = T('pv.exporting', { p });
  };
  showP();
  let saved = 0;
  let silent = 0;
  let first = '';
  try {
    const res = await fetch(tracker.url);
    if (!res.ok) throw new Error(T('err.load', { status: res.status }));
    const buf = await res.arrayBuffer();
    const all = meta.channels.map((_, c) => c);
    // each worker holds an engine and an encoder of its own: a few at a time
    const parallel = Math.max(1, Math.min(4, chans.length, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    let next = 0;
    const run = async () => {
      while (next < chans.length && !job.cancelled) {
        const i = next++;
        const ch = chans[i];
        const out = await renderModule(buf.slice(0), all.filter((c) => c !== ch), fmt, settings, (p) => {
          prog[i] = p;
          showP();
        }, { job });
        prog[i] = 1;
        showP();
        if (!(out.peak > 0)) {
          silent++;
          continue;
        }
        const file = stemPath(path, ch, total, meta.channels[ch], f.ext);
        await api.writeBytes(api.web ? file.split(/[\\/]/).pop() : file, new Uint8Array(out.bytes), f.mime);
        if (!first) first = file.split(/[\\/]/).pop();
        saved++;
      }
    };
    await Promise.all(Array.from({ length: parallel }, run));
    if (job.cancelled) throw cancelledError();
    if (!saved) throw new Error(T('pv.stemsAllSilent'));
    let msg = saved === 1 ? T('pv.exported', { name: first }) : T('pv.exportedStems', { n: saved });
    if (silent) msg += ` · ${T('pv.stemsSilent', { n: silent })}`;
    toast(msg, 'ok');
  } catch (err) {
    job.cancel();
    const done = saved ? ` (${T('pv.exportedStems', { n: saved })})` : '';
    if (err && err.cancelled) toast(T('pv.exportCancelled') + done);
    else toast(T('pv.exportFail', { err: ((err && err.message) || String(err)) + done }), 'error');
  } finally {
    moduleExport = null;
    btn.classList.remove('busy');
    btn.title = T('pv.exportTip');
    label.textContent = T('pv.export');
  }
}

// ---------------------------------------------------------------------------
// Stems by instrument (docs/stem-export-analysis.md): the module is analysed by its format's
// handler (stems/), every instrument is rendered alone (the others silenced in the file, so
// every engine can do it) per channel it plays in and in all of them, plus the whole song.
// Into a folder on the desktop, one ZIP in the web version.
// ---------------------------------------------------------------------------
const stemInfo = { url: null, promise: null, result: null };

// The playing module's analysis, read once per song: { handler, analysis, bytes, ext, lib }
// ({ handler: null } when its format has no stem handler yet)
function stemAnalysis() {
  if (media !== tracker || !tracker.url) return Promise.resolve({ handler: null });
  if (stemInfo.url === tracker.url && stemInfo.promise) return stemInfo.promise;
  stemInfo.url = tracker.url;
  stemInfo.result = null;
  const url = tracker.url;
  const ext = moduleFormat(currentTrack());
  stemInfo.promise = (async () => {
    const lib = await import('./stems/index.js');
    const res = await fetch(url);
    if (!res.ok) throw new Error(T('err.load', { status: res.status }));
    const bytes = new Uint8Array(await res.arrayBuffer());
    const handler = lib.stemHandler(bytes, ext);
    if (!handler) return { handler: null };
    const usage = handler.usage(bytes);
    const instruments = handler.instruments(bytes).map((x) => ({ ...x, channels: [...(usage.get(x.index) || [])].sort((a, b) => a - b) }));
    return { handler, analysis: { channels: handler.channels(bytes), instruments }, bytes, ext, lib };
  })().catch(() => ({ handler: null }));
  stemInfo.promise.then((r) => {
    if (stemInfo.url !== url) return;
    stemInfo.result = r;
    if (exportPop.open) exportPop.render();
  });
  return stemInfo.promise;
}

// The renders for the current settings (muted pattern-view channels left out; the pattern
// view numbers channels as the engine does, the plan as the file does)
function stemPlan(info) {
  const perChannel = state.settings.exportInstChannels !== false && !!(tracker.meta && tracker.meta.canMute);
  const engine = (tracker.meta && tracker.meta.engine) || 'openmpt';
  const skip = info.lib.channelMapper(info.handler, info.bytes, engine).fromEngine(exportMuted());
  return info.lib.planStems(info.analysis, { skip, perChannel });
}

// "Space Debris": the song's name as files and folders may carry it
function exportSongName() {
  const t = currentTrack();
  const meta = tracker.meta || {};
  return exportFileName((meta.title && meta.title.trim()) || (t && t.title), 0, [], 'x').slice(0, -2);
}

async function exportModuleInstruments(fmt) {
  const f = EXPORT_FORMATS[fmt];
  const settings = exportOpts(fmt);
  const info = await stemAnalysis();
  if (!info.handler) {
    toast(T('xp.instNone'), 'error');
    return;
  }
  const plan = stemPlan(info);
  if (plan.length <= 1) {
    toast(T('pv.exportAllMuted'), 'error');
    return;
  }
  const song = exportSongName();
  // where to: a new folder (desktop) or one ZIP download (web)
  let dir = null;
  let zip = null;
  if (api.exportFolder) {
    dir = await api.exportFolder(song);
    if (!dir) return;
  } else if (api.web) {
    zip = (await import('./stems/zip.js')).createZip();
  } else return;
  let zipBytes = 0;
  const write = async (name, bytes, mime) => {
    if (zip) {
      // a ZIP without ZIP64 ends at 4 GB (and it is all in memory until it is saved)
      zipBytes += bytes.length + 100;
      if (zipBytes > 0xffff0000) throw new Error(T('xp.instTooBig'));
      zip.add(`${song}/${name}`, bytes);
    }
    else await api.writeBytes(api.joinPath(dir, name), bytes, mime);
  };

  const btn = $('#pvExport');
  const label = $('#pvExportLabel');
  const job = exportJob();
  moduleExport = { job };
  btn.classList.add('busy');
  btn.title = T('pv.exportCancel');
  const prog = new Array(plan.length).fill(0);
  let finished = 0;
  let lastText = '';
  const showP = () => {
    const p = Math.round((prog.reduce((a, b) => a + b, 0) / prog.length) * 100);
    const text = T('pv.exportingN', { i: Math.min(plan.length, finished + 1), n: plan.length, p });
    if (text !== lastText) label.textContent = lastText = text;
  };
  showP();
  let saved = 0;
  let silent = 0;
  try {
    if (state.settings.exportInstModules) {
      const modExt = info.ext || 'mod';
      await write(`${song}_original.${modExt}`, info.bytes, 'application/octet-stream');
      saved++;
      for (const idx of [...new Set(plan.filter((r) => r.isolate != null).map((r) => r.isolate))]) {
        const id = idx.toString(16).toUpperCase().padStart(2, '0');
        await write(`${song}_inst-${id}.${modExt}`, info.handler.isolate(info.bytes, idx), 'application/octet-stream');
        saved++;
      }
    }
    const parallel = Math.max(1, Math.min(4, plan.length, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    let next = 0;
    const run = async () => {
      while (next < plan.length && !job.cancelled) {
        const i = next++;
        const r = plan[i];
        const out = await renderModule(info.bytes.slice().buffer, r.muted, fmt, settings, (p) => {
          prog[i] = p;
          showP();
        }, { isolate: r.isolate, job, fileChannels: true });
        prog[i] = 1;
        finished++;
        showP();
        // an instrument that never sounds (its notes all cut, say) is left out; the song is not
        if (r.isolate != null && !(out.peak > 0)) {
          silent++;
          continue;
        }
        await write(`${song}_${r.name}.${f.ext}`, new Uint8Array(out.bytes), f.mime);
        saved++;
      }
    };
    await Promise.all(Array.from({ length: parallel }, run));
    if (job.cancelled) throw cancelledError();
    if (zip) await api.writeBytes(`${song}.zip`, zip.finish(), 'application/zip');
    let msg = T('pv.exportedFiles', { n: saved, dir: zip ? `${song}.zip` : dir.split(/[\\/]/).pop() });
    if (silent) msg += ` · ${T('pv.stemsSilent', { n: silent })}`;
    toast(msg, 'ok');
  } catch (err) {
    job.cancel();
    if (err && err.cancelled) toast(T('pv.exportCancelled'));
    else toast(T('pv.exportFail', { err: (err && err.message) || String(err) }), 'error');
  } finally {
    moduleExport = null;
    btn.classList.remove('busy');
    btn.title = T('pv.exportTip');
    label.textContent = T('pv.export');
  }
}

// The Export ▾ popup under the button: the formats with what each is for, the chosen
// one's settings and the button that saves the file
const exportPop = {
  open: false,

  init() {
    this.el = $('#exportPop');
    this.btn = $('#pvExport');
    this.btn.addEventListener('click', () => {
      if (moduleExport) {
        if (moduleExport.job) moduleExport.job.cancel(); // a stem export: the button stops it
        return;
      }
      if (this.open) this.close();
      else this.show();
    });
    this.el.addEventListener('click', (e) => {
      const out = e.target.closest('[data-xout]');
      if (out && !out.disabled) {
        setSetting('exportOutput', out.dataset.xout);
        this.render();
        return;
      }
      const pick = e.target.closest('[data-fmt]');
      if (pick) {
        setSetting('exportFormat', pick.dataset.fmt);
        this.render();
        const on = this.el.querySelector(`[data-fmt="${pick.dataset.fmt}"]`);
        if (on) on.focus();
        return;
      }
      if (e.target.closest('[data-reset]')) {
        const all = { ...(state.settings.exportOpts || {}) };
        delete all[exportFormat()];
        setSetting('exportOpts', all);
        this.render();
        return;
      }
      if (e.target.closest('[data-go]')) {
        this.close();
        exportModule(exportFormat());
      }
    });
    this.el.addEventListener('change', (e) => this.onInput(e.target, true));
    this.el.addEventListener('input', (e) => this.onInput(e.target, false));
    // arrow keys move through the formats like a radio group
    this.el.addEventListener('keydown', (e) => {
      const cur = e.target.closest('[data-fmt]');
      if (!cur || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const ids = Object.keys(EXPORT_FORMATS);
      const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
      const next = ids[(ids.indexOf(cur.dataset.fmt) + step + ids.length) % ids.length];
      setSetting('exportFormat', next);
      this.render();
      this.el.querySelector(`[data-fmt="${next}"]`).focus();
    });
    document.addEventListener('pointerdown', (e) => {
      if (this.open && !this.el.contains(e.target) && !this.btn.contains(e.target)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (this.open && e.key === 'Escape') {
        e.stopPropagation();
        this.close();
        this.btn.focus();
      }
    }, true);
    window.addEventListener('resize', () => this.open && this.place());
  },

  show() {
    if (moduleExport) return;
    this.open = true;
    this.el.classList.remove('hidden');
    this.btn.classList.add('on');
    this.btn.setAttribute('aria-expanded', 'true');
    this.render();
    const on = this.el.querySelector('.xp-fmt.on');
    if (on) on.focus();
  },

  close() {
    this.open = false;
    this.el.classList.add('hidden');
    this.btn.classList.remove('on');
    this.btn.setAttribute('aria-expanded', 'false');
  },

  // Under the button, its right edge with the button's, kept inside the window
  place() {
    const r = this.btn.getBoundingClientRect();
    const w = this.el.offsetWidth;
    this.el.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
    this.el.style.top = `${r.bottom + 6}px`;
    this.el.style.bottom = '';
    this.el.style.maxHeight = `${Math.max(200, window.innerHeight - r.bottom - 14)}px`;
  },

  onInput(el, committed) {
    if (el.dataset && el.dataset.xinst) {
      if (!committed) return;
      setSetting(el.dataset.xinst === 'modules' ? 'exportInstModules' : 'exportInstChannels', el.checked);
      this.render();
      return;
    }
    const key = el.dataset && el.dataset.xopt;
    if (!key) return;
    const fmt = exportFormat();
    const o = EXPORT_FORMATS[fmt].opts.find((x) => x.key === key);
    if (!o) return;
    if (o.kind === 'range') {
      el.nextElementSibling.textContent = o.show ? o.show(Number(el.value)) : el.value;
      setRangeFill(el);
    }
    if (!committed) return;
    const value = o.kind === 'toggle' ? el.checked : o.kind === 'range' ? Number(el.value) : o.options[Number(el.value)][0];
    setExportOpt(fmt, key, value);
    this.render(); // options shown only for some values (MP3 CBR / VBR), the size guess
  },

  render() {
    const fmt = exportFormat();
    const f = EXPORT_FORMATS[fmt];
    const s = exportOpts(fmt);
    const label = (x) => (x.startsWith('=') ? x.slice(1) : T(x));
    let html = `<div class="xp-list" role="radiogroup" aria-label="${esc(T('xp.format'))}">`;
    for (const [id, x] of Object.entries(EXPORT_FORMATS)) {
      const on = id === fmt;
      const badge = x.kind === 'lossy' ? '' : `<span class="xp-badge">${esc(T(x.kind === 'pcm' ? 'xp.pcm' : 'xp.lossless'))}</span>`;
      html += `<button type="button" class="xp-fmt${on ? ' on' : ''}" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-fmt="${id}" aria-label="${esc(`${x.name} (.${x.ext}) – ${T(x.desc)}`)}">
        <span class="xp-name">${esc(x.name)} <span class="xp-ext mono">.${x.ext}</span>${badge}</span>
        <span class="xp-desc">${esc(T(x.desc))}</span></button>`;
    }
    html += `</div><div class="ep-sec">${esc(T('xp.settings', { name: f.name }))}</div><div class="ep-opts">`;
    for (const o of f.opts) {
      if (o.when && !o.when(s)) continue;
      const v = s[o.key];
      const hint = o.hint ? `<span class="ep-hint">${esc(T(o.hint))}</span>` : '';
      const lab = `<span class="ep-lab">${esc(T(o.label))}${hint}</span>`;
      const aria = `aria-label="${esc(T(o.label))}"`;
      if (o.kind === 'toggle') {
        html += `<label class="ep-row">${lab}<span class="ep-ctl"><span class="switch"><input type="checkbox" data-xopt="${o.key}"${v ? ' checked' : ''} ${aria} /><span></span></span></span></label>`;
      } else if (o.kind === 'range') {
        html += `<label class="ep-row">${lab}<span class="ep-ctl ep-range xp-range"><input type="range" min="${o.min}" max="${o.max}" step="${o.step}" value="${v}" data-xopt="${o.key}" ${aria} /><span class="ep-val mono">${esc(o.show ? o.show(v) : v)}</span></span></label>`;
      } else {
        const items = o.options.map((x, i) => `<option value="${i}"${x[0] === v ? ' selected' : ''}>${esc(label(x[1]))}</option>`).join('');
        html += `<label class="ep-row">${lab}<span class="ep-ctl"><select class="select" data-xopt="${o.key}" ${aria}>${items}</select></span></label>`;
      }
    }
    html += '</div>';
    // Output: the mix in one file, a file per channel, or stems by instrument
    const meta = media === tracker ? tracker.meta : null;
    const canMute = !meta || !!meta.canMute;
    let out = exportOutput();
    if (out === 'channels' && !canMute) out = 'mix';
    const outBtn = (id, key, off) => `<button type="button" data-xout="${id}" class="${id === out ? 'active' : ''}" aria-pressed="${id === out}"${off ? ' disabled' : ''}>${esc(T(key))}</button>`;
    const outHint = { mix: 'xp.outMixHint', channels: canMute ? 'xp.stemsHint' : 'xp.stemsNoMute', instruments: 'xp.instHint' }[out];
    html += `<div class="ep-sec">${esc(T('xp.output'))}</div><div class="ep-opts xp-out">
      <div class="segmented" role="group" aria-label="${esc(T('xp.output'))}">${outBtn('mix', 'xp.outMix')}${outBtn('channels', 'xp.outChannels', !canMute)}${outBtn('instruments', 'xp.outInstruments')}</div>
      <div class="ep-hint xp-out-hint">${esc(T(outHint))}</div>`;
    let files = 1; // renders (for the size)
    let saving = 1; // files saved (renders and modules)
    let ready = true;
    const notes = [];
    if (out === 'channels' && meta) {
      files = stemChannels().length;
      notes.push(T('xp.stemsNote', { n: files }));
    }
    if (out === 'instruments') {
      const toggle = (key, on, label, hint, off) => `<label class="ep-row${off ? ' off' : ''}"><span class="ep-lab">${esc(T(label))}<span class="ep-hint">${esc(T(hint))}</span></span>
        <span class="ep-ctl"><span class="switch"><input type="checkbox" data-xinst="${key}"${on ? ' checked' : ''}${off ? ' disabled' : ''} aria-label="${esc(T(label))}" /><span></span></span></span></label>`;
      html += toggle('channels', canMute && state.settings.exportInstChannels !== false, 'xp.instPerChannel', canMute ? 'xp.instPerChannelHint' : 'xp.stemsNoMute', !canMute);
      html += toggle('modules', !!state.settings.exportInstModules, 'xp.instModules', 'xp.instModulesHint');
      const info = meta && stemInfo.url === tracker.url ? stemInfo.result : null;
      if (meta && !info) {
        stemAnalysis();
        notes.push(T('xp.instLoading'));
        ready = false;
      } else if (meta && !info.handler) {
        notes.push(`!${T('xp.instNone')}`);
        ready = false;
      } else if (meta) {
        const plan = stemPlan(info);
        files = plan.length;
        const mods = state.settings.exportInstModules ? 1 + new Set(plan.filter((r) => r.isolate != null).map((r) => r.isolate)).size : 0;
        const where = api.exportFolder ? exportSongName() : `${exportSongName()}.zip`;
        saving = files + mods;
        notes.push(T(api.exportFolder ? 'xp.instNote' : 'xp.instNoteZip', { n: saving, name: where }));
      }
    }
    html += '</div>';
    for (const n of notes) html += `<div class="ep-note${n[0] === '!' ? ' warn' : ''}">${esc(n[0] === '!' ? n.slice(1) : n)}</div>`;
    const muted = meta ? exportMuted() : [];
    if (muted.length) html += `<div class="ep-note">${esc(T('xp.mutedNote', { n: muted.length }))}</div>`;
    const size = exportSizeGuess(fmt, s, media === tracker ? tracker.duration : 0) * files;
    // the web version keeps the whole ZIP in memory
    if (out === 'instruments' && !api.exportFolder && size > 1024 ** 3) html += `<div class="ep-note warn">${esc(T('xp.instBig'))}</div>`;
    const goLabel = out === 'instruments' && ready && meta ? T('xp.saveInst', { n: saving }) : T(out === 'mix' ? 'xp.save' : 'xp.saveStems', { name: f.name });
    html += `<div class="xp-foot"><button type="button" class="link-btn" data-reset>${esc(T('ep.reset'))}</button>
      <span class="xp-size mono">${size ? esc(`≈ ${fmtBytes(size)}`) : ''}</span>
      <button type="button" class="btn primary" data-go${ready ? '' : ' disabled'}><svg><use href="#i-save"/></svg><span>${esc(goLabel)}</span></button></div>`;
    this.el.setAttribute('aria-label', T('xp.title'));
    this.el.innerHTML = html;
    this.el.querySelectorAll('input[type="range"]').forEach(setRangeFill);
    this.place();
  }
};

// ---------------------------------------------------------------------------
// Mixer (pattern view, instead of the patterns): the song's channels as strips of a mixing
// desk – a fader (channel volume), level meter, pan knob, mute and solo – under the master
// knobs (volume, stereo width, tempo, pitch). Mutes are the pattern view's own (the export leaves out the same channels); volume,
// pan, tempo and pitch need a player that can set them: the mixer is there only when it can
// set the channel volumes (meta.canVol); the knobs that cannot turn say so (canPan, canTempo).
const MX_COLORS = ['#3ad6c5', '#9b7bff', '#3d9bff', '#ffd23f', '#b6f03c', '#ff5c9a', '#ff4d4d', '#45e08a', '#4fb4ff', '#ff9a3c'];
const MX_KNOBS = {
  vol: { min: 0, max: 1, step: 0.02, def: 0.8 },
  stereo: { min: 0, max: 100, step: 5, def: 100 },
  tempo: { min: 0.5, max: 1.5, step: 0.05, def: 1 },
  pitch: { min: -12, max: 12, step: 1, def: 0 }
};
const MX_RING = 11; // LEDs around a knob
const MX_METER = 20; // LEDs per channel meter

const mixerView = {
  meta: null,
  vol: [], // channel volumes 0…1 (patternView keeps them with the mutes)
  pan: [], // -1 … 1
  tempo: 1,
  pitch: 0,
  lv: [],
  raf: 0,
  muteKey: '',
  drag: null,

  get on() {
    return !!state.settings.pvMixer;
  },

  // Whether the song's player can set the channel volumes: only then is there a mixer
  get able() {
    const m = patternView.active() && this.src.meta;
    return !!(m && m.canVol);
  },

  // The mixer is showing (in the pattern view)
  get shown() {
    return this.on && this.able;
  },

  get src() {
    return patternView.src;
  },

  bind() {
    this.el = $('#mixerView');
    $('#pvMixer').addEventListener('click', () => this.toggle());
    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.mute != null) patternView.toggleMute(Number(b.dataset.mute));
      else if (b.dataset.solo != null) patternView.solo(Number(b.dataset.solo));
      this.sync();
    });
    // right click on a strip: that channel alone, as on the pattern view's header
    this.el.addEventListener('contextmenu', (e) => {
      const s = e.target.closest('.mx-strip');
      if (!s) return;
      e.preventDefault();
      if (!this.canMute()) return;
      patternView.solo(Number(s.dataset.ch));
      this.sync();
    });
    // faders and knobs: drag up / down, the wheel, arrow keys; a double click resets
    this.el.addEventListener('pointerdown', (e) => {
      const c = e.target.closest('[data-ctl]');
      if (!c || c.classList.contains('off') || e.button !== 0) return;
      e.preventDefault();
      c.focus();
      c.setPointerCapture(e.pointerId);
      const fader = c.dataset.ctl === 'fader';
      this.drag = { c, y: e.clientY, v: this.get(c), fader };
      // a click on a fader's track moves the cap there
      if (fader && !e.target.closest('.mx-cap')) {
        const r = c.querySelector('.mx-track').getBoundingClientRect();
        this.set(c, 1 - (e.clientY - r.top) / r.height, true);
        this.drag.v = this.get(c);
      }
    });
    this.el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const { min, max } = this.range(d.c);
      const px = d.fader ? d.c.querySelector('.mx-track').getBoundingClientRect().height : 160;
      const k = e.shiftKey ? 0.25 : 1;
      this.set(d.c, d.v + ((d.y - e.clientY) / px) * (max - min) * k);
    });
    const end = () => {
      if (!this.drag) return;
      this.commit(this.drag.c);
      this.drag = null;
    };
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
    this.el.addEventListener('dblclick', (e) => {
      const c = e.target.closest('[data-ctl]');
      if (!c || c.classList.contains('off')) return;
      this.set(c, this.range(c).def, true);
    });
    this.el.addEventListener('wheel', (e) => {
      const c = e.target.closest('[data-ctl]');
      if (!c || c.classList.contains('off')) return;
      e.preventDefault();
      const { step } = this.range(c);
      this.set(c, this.get(c) + (e.deltaY < 0 ? step : -step), true);
    }, { passive: false });
    document.addEventListener('visibilitychange', () => this.kick());
    this.el.addEventListener('keydown', (e) => {
      const c = e.target.closest('[data-ctl]');
      if (!c || c.classList.contains('off')) return;
      const { min, max, step, def } = this.range(c);
      const to = { ArrowUp: this.get(c) + step, ArrowRight: this.get(c) + step, ArrowDown: this.get(c) - step, ArrowLeft: this.get(c) - step, Home: min, End: max, Delete: def }[e.key];
      if (to == null) return;
      e.preventDefault();
      e.stopPropagation();
      this.set(c, to, true);
    });
  },

  toggle(on = !this.on) {
    setSetting('pvMixer', on);
    this.apply();
  },

  // Shows the mixer or the patterns
  apply() {
    const on = this.shown;
    $('.pv').classList.toggle('mixer-on', on);
    this.label();
    if (on) {
      if (this.meta !== this.src.meta) this.render();
      this.kick();
    } else {
      patternView.layout();
      patternView.kick();
    }
  },

  // The button: Mixer from the patterns, Patterns from the mixer; none without a mixer
  label() {
    const on = this.shown;
    const b = $('#pvMixer');
    b.classList.toggle('hidden', !this.able);
    b.setAttribute('aria-pressed', String(on));
    b.title = T(on ? 'pv.patternsTip' : 'pv.mixerTip');
    b.querySelector('use').setAttribute('href', on ? '#i-grid' : '#i-sliders');
    b.querySelector('span').textContent = T(on ? 'nav.pattern' : 'pv.mixer');
    $('#pvMixerN').classList.toggle('hidden', on);
  },

  visible() {
    return this.shown && state.view === 'pattern' && !document.hidden && !instView.tabOn() && patternView.active();
  },

  kick() {
    if (!this.raf && this.visible()) this.raf = requestAnimationFrame(() => this.frame());
  },

  canMute() {
    return !!(this.meta && this.meta.canMute);
  },

  // A new song: every channel at full volume and centred, the song's own tempo and pitch
  resetChannels(n) {
    this.vol = new Array(n).fill(1);
    this.pan = new Array(n).fill(0);
    this.tempo = 1;
    this.pitch = 0;
  },

  // Range of a control: a knob of MX_KNOBS, a channel fader (0…1) or pan knob (-1…1)
  range(c) {
    const k = c.dataset.ctl;
    if (k === 'fader') return { min: 0, max: 1, step: 0.02, def: 1 };
    if (k === 'pan') return { min: -1, max: 1, step: 0.1, def: 0 };
    return MX_KNOBS[k];
  },

  get(c) {
    const k = c.dataset.ctl;
    const ch = Number(c.dataset.ch);
    if (k === 'fader') return this.vol[ch];
    if (k === 'pan') return this.pan[ch];
    if (k === 'vol') return state.volume;
    if (k === 'stereo') return state.settings.modStereo;
    if (k === 'tempo') return this.tempo;
    return this.pitch;
  },

  set(c, v, commit = false) {
    const { min, max, step } = this.range(c);
    v = Math.min(max, Math.max(min, Math.round(v / step) * step));
    v = Number(v.toFixed(4));
    const k = c.dataset.ctl;
    const ch = Number(c.dataset.ch);
    if (k === 'fader') {
      this.vol[ch] = v;
      this.src.setChannelVol(ch, v);
    } else if (k === 'pan') {
      this.pan[ch] = v;
      this.src.setChannelPan(ch, v);
    } else if (k === 'vol') setVolume(v);
    else if (k === 'stereo') {
      state.settings.modStereo = v;
      tracker.setStereo(v);
    } else if (k === 'tempo') {
      this.tempo = v;
      this.src.setTempo(v);
    } else {
      this.pitch = v;
      this.src.setPitch(2 ** (v / 12));
    }
    this.show(c);
    if (commit) this.commit(c);
  },

  commit(c) {
    if (c.dataset.ctl === 'stereo') setSetting('modStereo', state.settings.modStereo);
  },

  // A control's look and its readout
  show(c) {
    const { min, max } = this.range(c);
    const v = this.get(c);
    const k = c.dataset.ctl;
    const f = (v - min) / (max - min);
    c.setAttribute('aria-valuenow', String(v));
    c.setAttribute('aria-valuetext', this.text(k, v));
    if (k === 'fader') {
      c.querySelector('.mx-cap').style.bottom = `calc(10px + ${f.toFixed(4)} * (100% - 20px))`; // within the track
      return;
    }
    c.querySelector('.mx-dial').style.transform = `rotate(${(-135 + f * 270).toFixed(1)}deg)`;
    // the ring: lit up to the value; pan, tempo and pitch from the centre (their default)
    const lit = Math.round(f * (MX_RING - 1));
    const mid = (MX_RING - 1) / 2;
    const fromMid = k === 'pan' || k === 'tempo' || k === 'pitch';
    c.querySelectorAll('.mx-led').forEach((led, i) => {
      const on = fromMid ? (lit >= mid ? i >= mid && i <= lit : i <= mid && i >= lit) : i <= lit && f > 0;
      led.classList.toggle('lit', on);
    });
    const cell = this.el.querySelector(`[data-cell="${k}"]`);
    if (cell) cell.textContent = this.text(k, v);
  },

  text(k, v) {
    if (k === 'fader' || k === 'vol') return `${Math.round(v * 100)} %`;
    if (k === 'pan') return v === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`;
    if (k === 'stereo') return `${v} %`;
    if (k === 'tempo') return `${Math.round(v * 100)} %`;
    return `${v > 0 ? '+' : ''}${v} ${T('mx.semitones')}`;
  },

  knob(k, cls, ch, label, can, tip) {
    const leds = Array.from({ length: MX_RING }, (_, i) => {
      const a = ((-135 + (i * 270) / (MX_RING - 1)) * Math.PI) / 180;
      return `<i class="mx-led" style="left:${(50 + Math.sin(a) * 46).toFixed(1)}%;top:${(50 - Math.cos(a) * 46).toFixed(1)}%"></i>`;
    }).join('');
    const { min, max } = this.range({ dataset: { ctl: k } });
    return `<div class="mx-knob ${cls}${can ? '' : ' off'}" data-ctl="${k}"${ch != null ? ` data-ch="${ch}"` : ''} role="slider" tabindex="${can ? 0 : -1}"
      aria-label="${esc(label)}" aria-valuemin="${min}" aria-valuemax="${max}"${can ? '' : ' aria-disabled="true"'} title="${esc(tip)}">${leds}<span class="mx-dial"><b></b></span></div>`;
  },

  render() {
    const m = this.src.meta;
    this.meta = m;
    if (!m) {
      this.el.innerHTML = '';
      return;
    }
    const n = m.channels.length;
    if (this.vol.length !== n || patternView.mixMeta !== m) {
      this.resetChannels(n);
      patternView.mixMeta = m;
    }
    this.lv = new Array(n * 2).fill(0);
    const can = this.canMute();
    const canPan = !!m.canPan;
    const canTempo = !!m.canTempo;
    const noTip = T('mx.notWithPlayer');
    const cells = [['vol', 'mx.volume'], ['stereo', 'mx.stereo'], ['tempo', 'mx.tempo'], ['pitch', 'mx.pitch']];
    const canKnob = { vol: true, stereo: true, tempo: canTempo, pitch: canTempo };
    const leds = (count, cls) => Array.from({ length: count }, () => `<i class="${cls}"></i>`).join('');
    let html = `<div class="mx-panel">
      <div class="mx-masters">
        <div class="mx-cells mono">${cells.map(([k, key]) => `<div class="mx-cell${canKnob[k] ? '' : ' off'}"><span>${esc(T(key))}</span><b data-cell="${k}"></b></div>`).join('')}</div>
        <div class="mx-knobs">${cells.map(([k, key]) => this.knob(k, 'big', null, T(key), canKnob[k], canKnob[k] ? T(`${key}Tip`) : noTip)).join('')}</div>
      </div>
      <div class="mx-label mono"><span>${esc(T('mx.channels'))}</span></div>
      <div class="mx-strips">`;
    for (let c = 0; c < n; c++) {
      const name = (m.channels[c] || '').trim() || T('mx.channel', { n: c + 1 });
      const color = MX_COLORS[c % MX_COLORS.length];
      html += `<div class="mx-strip" data-ch="${c}" style="--ch:${color}">
        <i class="mx-stripe"></i>
        <div class="mx-name mono ellip" title="${esc(name)}">${esc(name)}</div>
        <div class="mx-ms">
          <button type="button" class="mx-key mono" data-mute="${c}"${can ? '' : ' disabled'}>m</button>
          <button type="button" class="mx-key mono" data-solo="${c}"${can ? '' : ' disabled'}>s</button>
        </div>
        <div class="mx-faderbox">
          <div class="mx-fader" data-ctl="fader" data-ch="${c}" role="slider" tabindex="0" aria-orientation="vertical"
            aria-label="${esc(T('mx.chVolume', { name }))}" aria-valuemin="0" aria-valuemax="1" title="${esc(T('mx.faderTip'))}">
            <span class="mx-scale"></span><span class="mx-track"></span><span class="mx-cap"></span>
          </div>
          <div class="mx-meter" aria-hidden="true">${leds(MX_METER, 'mx-seg')}</div>
        </div>
        ${this.knob('pan', 'small', c, T('mx.chPan', { name }), canPan, canPan ? T('mx.panTip') : noTip)}
      </div>`;
    }
    html += '</div></div>';
    this.el.innerHTML = html;
    this.el.setAttribute('aria-label', T('pv.mixer'));
    this.meters = [...this.el.querySelectorAll('.mx-meter')].map((mt) => [...mt.children]);
    this.el.querySelectorAll('[data-ctl]').forEach((c) => this.show(c));
    this.muteKey = null;
    this.sync();
  },

  // The strips' mute and solo state (also after a click on a pattern view header)
  sync() {
    if (!this.meta) return;
    const muted = patternView.muted;
    const key = [...muted].join(',');
    if (key === this.muteKey) return;
    this.muteKey = key;
    const can = this.canMute();
    this.el.querySelectorAll('.mx-strip').forEach((s, c) => {
      const off = muted.has(c);
      const solo = patternView.soloed(c);
      s.classList.toggle('muted', off);
      const mb = s.querySelector('[data-mute]');
      const sb = s.querySelector('[data-solo]');
      mb.classList.toggle('on', off);
      mb.setAttribute('aria-pressed', String(off));
      mb.title = can ? T(off ? 'pv.unmute' : 'pv.mute') : '';
      sb.classList.toggle('on', solo);
      sb.setAttribute('aria-pressed', String(solo));
      sb.title = can ? T(solo ? 'mx.unsolo' : 'mx.solo') : '';
    });
  },

  // n of the LEDs lit
  light(segs, f) {
    const n = Math.round(Math.min(1, Math.max(0, f)) * segs.length);
    for (let i = 0; i < segs.length; i++) {
      const on = i < n;
      if (segs[i].classList.contains('lit') !== on) segs[i].classList.toggle('lit', on);
    }
  },

  frame() {
    this.raf = 0;
    if (!this.visible()) return;
    const src = this.src;
    if (src.meta !== this.meta) this.render();
    this.sync();
    const p = src.pos;
    const playing = !media.paused;
    for (let c = 0; c < this.meters.length; c++) {
      let v = 0;
      for (let k = 0; k < 2; k++) {
        const i = c * 2 + k;
        const target = playing && p && p.vu ? Math.min(1, Math.sqrt(p.vu[i] || 0) * 1.4) : 0;
        this.lv[i] += (target - this.lv[i]) * 0.4;
        v = Math.max(v, this.lv[i]);
      }
      this.light(this.meters[c], patternView.muted.has(c) ? 0 : v);
    }
    this.raf = requestAnimationFrame(() => this.frame());
  }
};

// ---------------------------------------------------------------------------
// Players for tracker modules. Each format can play with any engine that knows it; the
// choice and each engine's options are set in the popup next to the ♥ (and the .MOD one
// in Settings). A file the chosen engine cannot open plays with libopenmpt.
// ---------------------------------------------------------------------------
// Formats only libxmp plays (its ProWizard loaders), not libopenmpt
const TRK_ONLY_XMP = ['prorunner', 'musx', 'coco'];
// Only libmikmod plays its own format
const TRK_ONLY_MIKMOD = ['uni'];
// BP SoundMon: only its own player knows it
const TRK_ONLY_SOUNDMON = ['bp', 'bp1', 'bp2', 'bp3'];
const TRK_FORMATS_XMP = ['mod', 'nst', 'xm', 's3m', 'it', '669', 'mtm', 'okt', 'stm', 'ult', 'far', 'mdl', 'ptm', 'dbm', 'gdm', 'umx', 'psm', 'imf', 'amf', 'stx', 'med', 'sfx', 'dsym', 'gmc', ...TRK_ONLY_XMP];
const TRK_FORMATS_MIKMOD = [...'mod nst xm s3m it 669 mtm okt stm ult far med umx amf dsm gdm imf stx'.split(' '), ...TRK_ONLY_MIKMOD];
const ONOFF = [[false, 'opt.off'], [true, 'opt.on']];
// Option: key, label, kind ('select' | 'toggle' | 'range'), default; `reload`: applies by
// opening the module again at the same spot; options can be limited to some formats (fmt);
// `perFormat`: kept for each format apart (a replay mode for MOD means nothing for XM)
const MOD_ENGINES = {
  openmpt: {
    name: 'libopenmpt',
    lib: 'libopenmpt 0.8.11',
    desc: 'eng.openmpt',
    formats: null, // every module format…
    skip: [...TRK_ONLY_XMP, ...TRK_ONLY_MIKMOD, ...TRK_ONLY_SOUNDMON], // …but these
    opts: [
      { key: 'resampler', label: 'ep.resampler', kind: 'select', def: 'amiga', options: [
        ['amiga', 'opt.amigaAuto'], ['a500', '=Amiga 500'], ['a1200', '=Amiga 1200'], ['unfiltered', 'opt.amigaRaw'],
        ['none', 'opt.nearest'], ['linear', 'opt.linear'], ['cubic', 'opt.cubic'], ['sinc', 'opt.sinc']
      ], hint: 'ep.resamplerHint' },
      { key: 'ramp', label: 'ep.ramp', kind: 'select', def: -1, options: [[-1, 'opt.auto'], [0, 'opt.off'], [2, 'opt.soft'], [5, 'opt.medium'], [10, 'opt.strong']] }
    ]
  },
  pt2: {
    name: 'ProTracker 2.3D',
    lib: 'pt2-clone 1.94',
    desc: 'eng.pt2',
    formats: ['mod'],
    opts: [
      { key: 'model', label: 'ep.model', kind: 'select', def: 'a1200', options: [['a1200', '=Amiga 1200'], ['a500', '=Amiga 500']], hint: 'ep.modelHint' },
      { key: 'led', label: 'ep.led', kind: 'select', def: 'song', options: [['song', 'opt.song'], ['off', 'opt.alwaysOff'], ['on', 'opt.alwaysOn']] },
      { key: 'vblank', label: 'ep.vblank', kind: 'toggle', def: false, reload: true, hint: 'ep.vblankHint' }
    ]
  },
  xmp: {
    name: 'libxmp',
    lib: 'libxmp 4.7.4',
    desc: 'eng.xmp',
    formats: TRK_FORMATS_XMP,
    opts: [
      { key: 'interp', label: 'ep.interp', kind: 'select', def: 1, options: [[0, 'opt.nearest'], [1, 'opt.linear'], [2, 'opt.spline']] },
      { key: 'paula', label: 'ep.paula', kind: 'toggle', def: false, hint: 'ep.paulaHint' },
      { key: 'mode', label: 'ep.mode', kind: 'select', def: 0, reload: true, perFormat: true, options: [
        [0, 'opt.auto'],
        [1, '=Generic MOD', ['mod', 'nst']], [2, '=NoiseTracker', ['mod', 'nst']], [3, '=ProTracker', ['mod', 'nst']],
        [4, '=Generic S3M', ['s3m']], [5, '=Scream Tracker 3', ['s3m']], [6, '=Scream Tracker 3 + GUS', ['s3m']],
        [7, '=Generic XM', ['xm']], [8, '=FastTracker 2', ['xm']],
        [9, '=Impulse Tracker', ['it']], [10, '=Impulse Tracker (sample mode)', ['it']]
      ] },
      { key: 'vblank', label: 'ep.vblank', kind: 'toggle', def: false, reload: true, perFormat: true, hint: 'ep.vblankHint', fmt: ['mod', 'nst'] }
    ]
  },
  mikmod: {
    name: 'MikMod',
    lib: 'libmikmod 3.3.16',
    desc: 'eng.mikmod',
    formats: TRK_FORMATS_MIKMOD,
    opts: [
      { key: 'interp', label: 'ep.interp', kind: 'select', def: 1, reload: true, options: [[0, 'opt.nearest'], [1, 'opt.linear']] },
      { key: 'hq', label: 'ep.hq', kind: 'toggle', def: true, reload: true, hint: 'ep.hqHint' },
      { key: 'reverb', label: 'ep.reverb', kind: 'range', def: 0, min: 0, max: 15, step: 1, reload: true },
      { key: 'surround', label: 'ep.surround', kind: 'toggle', def: false, reload: true },
      { key: 'lowpass', label: 'ep.lowpass', kind: 'toggle', def: false, reload: true }
    ]
  },
  soundmon: {
    name: 'BP SoundMon',
    lib: 'SoundMon player from NostalgicPlayer (C port)',
    desc: 'eng.soundmon',
    formats: TRK_ONLY_SOUNDMON,
    opts: [{ key: 'filter', label: 'ep.amigaFilter', kind: 'toggle', def: false, hint: 'ep.amigaFilterHint' }]
  }
};

// C64 SID: three emulations inside the sidplayfp engine (native/engines/sidplayfp), set with
// eng_set_option(id, value): 0 picks the emulation (`emu`), the options carry their `id`
// (`scale` turns the slider's value into the engine's)
const SID_COMMON = [
  { key: 'model', id: 1, label: 'ep.sidModel', kind: 'select', def: 0, options: [[0, 'opt.tuneSays'], [1, '=MOS 6581'], [2, '=MOS 8580']] },
  { key: 'clock', id: 2, label: 'ep.clock', kind: 'select', def: 0, options: [[0, 'opt.tuneSays'], [1, '=PAL'], [2, '=NTSC']] },
  { key: 'filter', id: 3, label: 'ep.filter', kind: 'toggle', def: true }
];
const SID_QUALITY = [
  { key: 'digiboost', id: 4, label: 'ep.digiboost', kind: 'toggle', def: false, hint: 'ep.digiboostHint' },
  { key: 'resample', id: 5, label: 'ep.resample', kind: 'toggle', def: true, hint: 'ep.resampleHint' }
];
const SID_ENGINES = {
  residfp: {
    name: 'reSIDfp',
    lib: 'libresidfp 1.3.0',
    desc: 'eng.residfp',
    emu: 0,
    opts: [
      ...SID_COMMON,
      { key: 'curve6581', id: 6, label: 'ep.curve6581', kind: 'range', def: 50, min: 0, max: 100, step: 5, scale: 0.01, hint: 'ep.curveHint' },
      { key: 'range6581', id: 8, label: 'ep.range6581', kind: 'range', def: 50, min: 0, max: 100, step: 5, scale: 0.01 },
      { key: 'curve8580', id: 7, label: 'ep.curve8580', kind: 'range', def: 50, min: 0, max: 100, step: 5, scale: 0.01 },
      { key: 'cws', id: 9, label: 'ep.cws', kind: 'select', def: 0, options: [[0, 'opt.average'], [1, 'opt.weak'], [2, 'opt.strong']], hint: 'ep.cwsHint' },
      ...SID_QUALITY
    ]
  },
  resid: {
    name: 'reSID',
    lib: 'reSID 1.0 (VICE)',
    desc: 'eng.resid',
    emu: 1,
    opts: [
      ...SID_COMMON,
      { key: 'bias', id: 10, label: 'ep.bias', kind: 'range', def: 0, min: -500, max: 500, step: 25, hint: 'ep.biasHint' },
      ...SID_QUALITY
    ]
  },
  sidlite: {
    name: 'SIDLite',
    lib: 'libsidplayfp 3.1.2',
    desc: 'eng.sidlite',
    emu: 2,
    opts: [...SID_COMMON]
  }
};

// The other chip players (one per format): their options, set with eng_set_option(id, value)
// like the SID ones. Id 100 (CHIP_WIDTH) is done by chip.worker.js itself: the output's stereo width.
const CHIP_WIDTH = { key: 'width', id: 100, label: 'ep.width', kind: 'range', def: 100, min: 0, max: 200, step: 10, scale: 0.01, hint: 'ep.widthHint' };
const CHIP_ENGINES = {
  gme: {
    name: 'Game Music Emu',
    lib: ENGINE_LIBS.gme,
    desc: 'eng.gme',
    opts: [
      { key: 'echo', id: 1, label: 'ep.echo', kind: 'range', def: 0, min: 0, max: 100, step: 5, scale: 0.01, hint: 'ep.echoHint' },
      { key: 'tempo', id: 2, label: 'ep.tempo', kind: 'range', def: 100, min: 50, max: 200, step: 5, scale: 0.01, hint: 'ep.tempoHint' },
      { key: 'accuracy', id: 3, label: 'ep.accuracy', kind: 'toggle', def: false, hint: 'ep.accuracyHint' },
      CHIP_WIDTH
    ]
  },
  asap: {
    name: 'ASAP',
    lib: ENGINE_LIBS.asap,
    desc: 'eng.asap',
    opts: [
      { key: 'silence', id: 1, label: 'ep.silence', kind: 'select', def: 0, options: [[0, 'opt.off'], [3, '=3 s'], [5, '=5 s'], [10, '=10 s']], hint: 'ep.silenceHint' },
      CHIP_WIDTH
    ]
  },
  tfmx: {
    name: 'libtfmxaudiodecoder',
    lib: ENGINE_LIBS.tfmx,
    desc: 'eng.tfmx',
    opts: [
      { key: 'pan', id: 1, label: 'ep.stereo', kind: 'range', def: 50, min: 0, max: 100, step: 5, hint: 'ep.panHint' },
      { key: 'filter', id: 2, label: 'ep.amigaFilter', kind: 'toggle', def: false, hint: 'ep.amigaFilterHint' }
    ]
  },
  pt3: {
    name: 'pt3player',
    lib: ENGINE_LIBS.pt3,
    desc: 'eng.pt3',
    opts: [
      { key: 'chip', id: 1, label: 'ep.psgChip', kind: 'select', def: 0, options: [[0, '=AY-3-8912'], [1, '=Yamaha YM2149']], hint: 'ep.psgChipHint' },
      { key: 'layout', id: 2, label: 'ep.layout', kind: 'select', def: 0, options: [[0, '=ABC'], [1, '=ACB'], [2, '=BAC'], [3, 'opt.mono']], hint: 'ep.layoutHint' },
      { key: 'clock', id: 3, label: 'ep.chipClock', kind: 'select', def: 0, options: [[0, '=ZX Spectrum 128 · 1.77 MHz'], [1, '=Pentagon · 1.75 MHz'], [2, '=Atari ST · 2 MHz']] }
    ]
  },
  ayreg: {
    name: 'AY register dumps',
    lib: ENGINE_LIBS.ayreg,
    desc: 'eng.ayreg',
    opts: [
      { key: 'chip', id: 1, label: 'ep.psgChip', kind: 'select', def: 0, options: [[0, 'opt.song'], [1, '=AY-3-8912'], [2, '=Yamaha YM2149']], hint: 'ep.psgChipHint' },
      { key: 'layout', id: 2, label: 'ep.layout', kind: 'select', def: 0, options: [[0, 'opt.song'], [1, '=ABC'], [2, '=ACB'], [3, '=BAC'], [4, 'opt.mono']], hint: 'ep.layoutHint' },
      { key: 'clock', id: 3, label: 'ep.chipClock', kind: 'select', def: 0, options: [[0, 'opt.song'], [1, '=ZX Spectrum 128 · 1.77 MHz'], [2, '=Pentagon · 1.75 MHz'], [3, '=Atari ST · 2 MHz']] },
      { key: 'rate', id: 4, label: 'ep.playerRate', kind: 'select', def: 0, options: [[0, 'opt.song'], [1, '=50 Hz'], [2, '=Pentagon · 48.83 Hz']], hint: 'ep.playerRateHint' }
    ]
  },
  zxtune: {
    name: 'ZXTune',
    lib: ENGINE_LIBS.zxtune,
    desc: 'eng.zxtune',
    opts: [
      { key: 'chip', id: 1, label: 'ep.psgChip', kind: 'select', def: 0, options: [[0, '=AY-3-8912'], [2, '=Yamaha YM2149']], hint: 'ep.psgChipHint' },
      { key: 'layout', id: 2, label: 'ep.layout', kind: 'select', def: 0, options: [[0, '=ABC'], [2, '=ACB'], [3, '=BAC'], [4, 'opt.mono']], hint: 'ep.layoutHint' },
      { key: 'clock', id: 3, label: 'ep.chipClock', kind: 'select', def: 0, options: [[0, '=ZX Spectrum 128 · 1.77 MHz'], [2, '=Pentagon · 1.75 MHz'], [3, '=Atari ST · 2 MHz']] },
      { key: 'rate', id: 4, label: 'ep.playerRate', kind: 'select', def: 0, options: [[0, '=50 Hz'], [2, '=Pentagon · 48.83 Hz']], hint: 'ep.playerRateHint' }
    ]
  },
  hively: {
    name: 'HivelyTracker',
    lib: ENGINE_LIBS.hively,
    desc: 'eng.hively',
    opts: [
      { key: 'stereo', id: 1, label: 'ep.stereo', kind: 'select', def: 0, options: [[0, 'opt.mono'], [1, '=25 %'], [2, '=50 %'], [3, '=75 %'], [4, '=100 %']] }
    ]
  },
  stsound: {
    name: 'StSound',
    lib: ENGINE_LIBS.stsound,
    desc: 'eng.stsound',
    opts: [{ key: 'lowpass', id: 1, label: 'ep.lowpass', kind: 'toggle', def: true, hint: 'ep.ymLowpassHint' }]
  },
  psgplay: {
    name: 'psgplay',
    lib: ENGINE_LIBS.psgplay,
    desc: 'eng.psgplay',
    opts: [
      { key: 'mix', id: 1, label: 'ep.mix', kind: 'select', def: 0, options: [[0, 'opt.mixSt'], [1, 'opt.mixLinear'], [2, 'opt.mixStereo'], [3, 'opt.mixWide']], hint: 'ep.mixHint' }
    ]
  },
  adplug: {
    name: 'AdPlug',
    lib: ENGINE_LIBS.adplug,
    desc: 'eng.adplug',
    opts: [
      { key: 'emu', id: 1, label: 'ep.oplEmu', kind: 'select', def: 0, options: [[0, '=Nuked OPL3'], [1, '=DOSBox (Woody OPL)'], [2, '=Ken Silverman (OPL2)']], hint: 'ep.oplEmuHint' },
      CHIP_WIDTH
    ]
  }
};
const ENGINES = { ...MOD_ENGINES, ...SID_ENGINES, ...CHIP_ENGINES };

// A chip player's options in eng_set_option's form: [[id, value]…]
function chipOptionList(id) {
  const e = CHIP_ENGINES[id];
  if (!e) return null;
  const opts = engineOpts(id, id);
  return e.opts.map((o) => {
    const v = opts[o.key];
    return [o.id, typeof v === 'boolean' ? (v ? 1 : 0) : Number(v) * (o.scale || 1)];
  });
}

// A chip player's options changed: the song that plays with it gets them
function applyChipOpts(id) {
  const t = currentTrack();
  if (media === chip && chip.loaded && t && t.type === 'chip' && !isSidTrack(t) && t.engine === id) chip.setOpts(chipOptionList(id));
}

// The SID options for the engine in eng_set_option's form: [[id, value]…]
function sidOptionList(id) {
  const e = SID_ENGINES[id] || SID_ENGINES.residfp;
  const opts = engineOpts(id in SID_ENGINES ? id : 'residfp', 'sid');
  return [[0, e.emu], ...e.opts.map((o) => {
    const v = opts[o.key];
    return [o.id, typeof v === 'boolean' ? (v ? 1 : 0) : Number(v) * (o.scale || 1)];
  })];
}

const isSidTrack = (t) => !!t && t.type === 'chip' && t.engine === 'sidplayfp';

// The format key of a track for the player choice: 'sid' for C64 music, else the module format
function formatOf(track) {
  if (isSidTrack(track)) return 'sid';
  return track && track.type === 'module' ? moduleFormat(track) : '';
}

// The format key of a module: its extension, or the Amiga prefix ("mod.title")
function moduleFormat(track) {
  if (!track) return '';
  if (track.format) return track.format;
  const name = String(fileNameOf(track) || track.path || '').toLowerCase();
  const m = /^(mod|xm|s3m|it|med|okt|bp|bp1|bp2|bp3)\.[^.]+$/.exec(name);
  if (m) return m[1];
  const ext = /\.([a-z0-9]+)$/.exec(name);
  return ext ? ext[1] : (track.container || 'mod').toLowerCase();
}

function enginesForFormat(fmt) {
  if (fmt === 'sid') return Object.keys(SID_ENGINES);
  return Object.keys(MOD_ENGINES).filter((id) => {
    const e = MOD_ENGINES[id];
    return (!e.formats || e.formats.includes(fmt)) && !(e.skip && e.skip.includes(fmt));
  });
}

// The engine chosen for a format (the first one when none was chosen or it does not know the format)
function engineForFormat(fmt) {
  const map = state.settings.trackerEngines || {};
  const list = enginesForFormat(fmt);
  const pick = map[fmt] || (fmt === 'mod' ? state.settings.modEngine : '') || list[0];
  return list.includes(pick) ? pick : list[0];
}

function modEngineFor(track) {
  return engineForFormat(moduleFormat(track));
}

const currentFormat = () => formatOf(currentTrack()) || 'mod';
const optStoreKey = (o, fmt) => (o.perFormat ? `${o.key}:${fmt}` : o.key);

// The options of an engine for a format: defaults with the user's changes
function engineOpts(id, fmt = currentFormat()) {
  const out = {};
  const saved = (state.settings.engineOpts && state.settings.engineOpts[id]) || {};
  for (const o of (ENGINES[id] || { opts: [] }).opts) {
    const v = o.fmt && !o.fmt.includes(fmt) ? undefined : saved[optStoreKey(o, fmt)];
    out[o.key] = v !== undefined ? v : o.def;
  }
  return out;
}

// A SID engine's options changed: the song that plays gets them (the worker restarts the
// emulation at the same spot when needed)
function applySidOpts() {
  if (media === chip && chip.loaded && isSidTrack(currentTrack())) chip.setOpts(sidOptionList(engineForFormat('sid')));
}

function setEngineForFormat(fmt, id) {
  state.settings.trackerEngines = { ...(state.settings.trackerEngines || {}), [fmt]: id };
  if (fmt === 'mod') state.settings.modEngine = id; // also read by older versions (sync)
  setSetting('trackerEngines', state.settings.trackerEngines);
  if (fmt === 'sid') applySidOpts();
  else reloadModule(true);
}

function setEngineOpt(id, key, value, fmt = currentFormat()) {
  const o = ENGINES[id].opts.find((x) => x.key === key);
  if (!o) return;
  const all = { ...(state.settings.engineOpts || {}) };
  all[id] = { ...(all[id] || {}), [optStoreKey(o, fmt)]: value };
  setSetting('engineOpts', all);
  if (SID_ENGINES[id]) {
    if (engineForFormat('sid') === id) applySidOpts();
    return;
  }
  if (CHIP_ENGINES[id]) {
    applyChipOpts(id);
    return;
  }
  tracker.setOpts(id, engineOpts(id, fmt));
  if (o.reload && tracker.meta && tracker.meta.engine === id) reloadModule(false);
}

// Back to the defaults: the engine's shared options and its per-format ones for this format
function resetEngineOpts(id, fmt = currentFormat()) {
  const all = { ...(state.settings.engineOpts || {}) };
  const saved = { ...(all[id] || {}) };
  const before = JSON.stringify(engineOpts(id, fmt));
  for (const o of ENGINES[id].opts) Reflect.deleteProperty(saved, optStoreKey(o, fmt));
  all[id] = saved;
  setSetting('engineOpts', all);
  if (SID_ENGINES[id]) {
    if (before !== JSON.stringify(engineOpts(id, fmt))) applySidOpts();
    return;
  }
  if (CHIP_ENGINES[id]) {
    if (before !== JSON.stringify(engineOpts(id, fmt))) applyChipOpts(id);
    return;
  }
  tracker.setOpts(id, engineOpts(id, fmt));
  if (before !== JSON.stringify(engineOpts(id, fmt)) && tracker.meta && tracker.meta.engine === id) reloadModule(false);
}

// The engine or a setting that needs a fresh start changed while a module plays: open it
// again (with the engine now chosen), at the same spot
async function reloadModule(onlyIfEngineChanged) {
  const t = currentTrack();
  if (!t || t.type !== 'module' || media !== tracker || !tracker.meta) return;
  if (onlyIfEngineChanged && tracker.meta.engine === modEngineFor(t)) return;
  const at = tracker.currentTime;
  const wasPlaying = !tracker.paused;
  await playTrack(t.id, { fromHistory: true });
  if (media === tracker && tracker.loaded) {
    tracker.currentTime = at;
    if (!wasPlaying) pausePlayback();
  }
  if (enginePop.open) enginePop.render();
}

function engineLabel(meta) {
  const e = meta && MOD_ENGINES[meta.engine];
  if (!e) return `libopenmpt ${meta ? meta.library : ''}`.trim();
  return meta.engine === 'openmpt' ? `libopenmpt ${meta.library || ''}`.trim() : meta.engine === 'pt2' ? `${e.name} · ${e.lib}` : meta.library || e.lib;
}

// The popup next to the ♥: the player for the current track's format (a choice for tracker
// modules) and the options of the chosen one. Without a track it shows the .MOD players.
const enginePop = {
  open: false,
  ctx: null,

  init() {
    this.el = $('#enginePop');
    this.btn = $('#btnEngine');
    this.btn.addEventListener('click', () => (this.open ? this.close() : this.show()));
    this.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-reset]') && this.ctx && this.ctx.engine) {
        resetEngineOpts(this.ctx.engine, this.ctx.fmt);
        if (this.ctx.kind === 'choice' && this.ctx.fmt !== 'sid') {
          setSetting('modStereo', 100);
          tracker.setStereo(100);
        }
        this.render();
      }
      // a song of an external input plugin: the plugin's own settings window (extplugins.js)
      const plug = e.target.closest('[data-plugset]');
      if (plug) {
        this.close();
        extPlugins.openSettings(plug.dataset.plugset);
      }
    });
    this.el.addEventListener('change', (e) => this.onInput(e.target, true));
    this.el.addEventListener('input', (e) => this.onInput(e.target, false));
    document.addEventListener('pointerdown', (e) => {
      if (this.open && !this.inWindow() && !this.el.contains(e.target) && !this.btn.contains(e.target)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (this.open && e.key === 'Escape') {
        e.stopPropagation();
        this.close();
        this.btn.focus();
      }
    }, true);
    window.addEventListener('resize', () => this.open && this.place());
  },

  show() {
    // the mini player has no room for it: a window of its own there
    if (matchMedia(MINI_MQ).matches && !this.openWindow()) return;
    this.open = true;
    this.el.classList.remove('hidden');
    this.btn.classList.add('on');
    this.btn.setAttribute('aria-expanded', 'true');
    this.render();
  },

  close() {
    this.open = false;
    if (this.inWindow()) {
      const w = this.win;
      this.win = null;
      this.home();
      w.close();
      if (api.closeView) api.closeView(this.winTitle);
    }
    this.el.classList.add('hidden');
    this.btn.classList.remove('on');
    this.btn.setAttribute('aria-expanded', 'false');
  },

  // ---- the window of its own (mini player): the same element, moved into that window's page ----
  win: null,
  winTitle: '',

  inWindow() {
    return !!(this.win && !this.win.closed);
  },

  // The element back in the player's page (the window closed)
  home() {
    if (this.el.ownerDocument !== document) document.body.appendChild(document.adoptNode(this.el));
  },

  openWindow() {
    if (this.inWindow()) {
      this.win.focus();
      return false;
    }
    this.winTitle = `${T('tip.engine')} · ModMelo`;
    this.winPlaced = false;
    const w = window.open('', 'modmelo-engine', 'popup,width=360,height=420');
    if (!w) return true; // no window: the popup as it is
    this.win = w;
    const bar = api.platform === 'darwin' && !!api.dragView;
    const d = w.document;
    d.open();
    d.write(`<!DOCTYPE html><html class="${esc(document.documentElement.className)}" lang="${esc(document.documentElement.lang || 'en')}"><head><meta charset="utf-8"><title>${esc(this.winTitle)}</title>
      <link rel="stylesheet" href="${esc(new URL('styles.css', location.href).href)}">
      <style>
        html, body { height: auto; min-height: 100%; overflow: auto; background: var(--panel-2); }
        body { margin: 0; display: block; -webkit-user-select: none; user-select: none; }
        .engine-pop { position: static; width: auto; max-width: none; max-height: none !important; border: 0; border-radius: 0; box-shadow: none; padding: 12px 14px 10px; }
        .top { height: var(--tb-h, 36px); display: flex; align-items: center; padding: 0 12px 0 78px; border-bottom: 1px solid var(--line); background: var(--bg); font-size: 13px; font-weight: 650; color: var(--text); cursor: default; }
      </style></head><body class="${esc(document.body.className)}">${bar ? `<header class="top">${esc(T('tip.engine'))}</header>` : ''}</body></html>`);
    d.close();
    const head = d.querySelector('.top');
    if (head) head.addEventListener('mousedown', (e) => e.button === 0 && e.detail < 2 && api.dragView(this.winTitle));
    d.addEventListener('keydown', (e) => e.key === 'Escape' && this.close());
    d.body.appendChild(d.adoptNode(this.el));
    // closed by the system: the element comes home
    w.addEventListener('pagehide', () => setTimeout(() => {
      if (this.win === w && w.closed) {
        this.win = null;
        this.home();
        this.close();
      }
    }, 0));
    const watch = setInterval(() => {
      if (this.win === w && !w.closed) return;
      clearInterval(watch);
      if (this.win === w) {
        this.win = null;
        this.home();
        this.close();
      }
    }, 500);
    return true;
  },

  // The window as tall as what it shows (the desktop app opens it hidden: shown here)
  async fitWindow() {
    const w = this.win;
    if (!this.inWindow()) return;
    const need = Math.ceil(w.document.documentElement.scrollHeight);
    if (api.viewBounds && api.showView) {
      for (let i = 0; i < 12 && this.win === w; i++) {
        const b = await api.viewBounds(this.winTitle);
        if (b) {
          // its measure of a pixel of the page (macOS: the main screen's, main.rs: Desk)
          const k = w.innerWidth ? b[2] / w.innerWidth : 0;
          const dpr = k > 0.5 && k < 5 ? k : w.devicePixelRatio || 1;
          const avail = (w.screen.availHeight || 900) * dpr - 40;
          // under the mini player when it opens (not over it); later only its height follows
          await api.showView(this.winTitle, [b[0], b[1], b[2], Math.min(avail, Math.round(need * dpr))], !this.winPlaced);
          if (!this.winPlaced && api.setViewOwner) await api.setViewOwner(this.winTitle); // always over the player
          this.winPlaced = true;
          return;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    } else {
      try {
        w.resizeBy(0, need - w.innerHeight);
      } catch {
        /* the browser keeps its size */
      }
    }
  },

  refresh() {
    if (this.open) this.render();
  },

  // Above the button, kept inside the window (in a window of its own: that window fits it)
  place() {
    if (this.inWindow()) {
      this.el.style.left = this.el.style.bottom = this.el.style.maxHeight = '';
      this.fitWindow();
      return;
    }
    const r = this.btn.getBoundingClientRect();
    const w = this.el.offsetWidth;
    this.el.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    this.el.style.bottom = `${Math.max(8, window.innerHeight - r.top + 8)}px`;
    this.el.style.maxHeight = `${Math.max(160, r.top - 16)}px`;
  },

  onInput(el, committed) {
    if (el.dataset && el.dataset.sleep !== undefined) {
      if (committed) sleepTimer.set(el.value === 'song' ? 'song' : Number(el.value));
      return;
    }
    if (el.dataset && el.dataset.fxMaster !== undefined) {
      if (committed) {
        FX.setMaster(el.checked);
        this.render();
      }
      return;
    }
    const ctx = this.ctx;
    if (!ctx || !el.dataset) return;
    if (el.dataset.engineSelect !== undefined) {
      if (committed && ctx.kind === 'choice' && engineForFormat(ctx.fmt) !== el.value) setEngineForFormat(ctx.fmt, el.value);
      if (committed) this.render();
      return;
    }
    if (el.dataset.stereo !== undefined) {
      const v = Number(el.value);
      el.nextElementSibling.textContent = `${v} %`;
      setRangeFill(el);
      state.settings.modStereo = v;
      tracker.setStereo(v);
      if (committed) setSetting('modStereo', v);
      return;
    }
    const key = el.dataset.opt;
    if (!key || !committed) {
      if (key && el.type === 'range') {
        el.nextElementSibling.textContent = el.value;
        setRangeFill(el);
      }
      return; // sliders apply on release
    }
    const o = ENGINES[ctx.engine].opts.find((x) => x.key === key);
    if (!o) return;
    const value = o.kind === 'toggle' ? el.checked : o.kind === 'range' ? Number(el.value) : o.options[Number(el.value)][0];
    setEngineOpt(ctx.engine, key, value, ctx.fmt);
  },

  context() {
    const t = currentTrack();
    if (!t || t.type === 'module' || isSidTrack(t)) {
      const fmt = t ? formatOf(t) : 'mod';
      return { kind: 'choice', fmt, track: t, engine: engineForFormat(fmt) };
    }
    // a chip player with options: its own settings (options kept per player)
    if (t.type === 'chip' && CHIP_ENGINES[t.engine]) return { kind: 'chip', fmt: t.engine, track: t, engine: t.engine };
    return { kind: 'other', track: t };
  },

  label(x) {
    return x.startsWith('=') ? x.slice(1) : T(x);
  },

  // At the bottom: the built-in plugins on or off (the master switch), with what is on
  fxHtml() {
    const on = FX.masterOn();
    const chain = FX.describe();
    const what = on ? chain || T('ep.fxNone') : T('ep.fxOff');
    return `<div class="ep-sec">${esc(T('fx.title'))}</div>
      <label class="ep-row ep-fx"><span class="ep-lab">${esc(T('ep.fxOn'))}<span class="ep-hint">${esc(what)}</span></span>
      <span class="ep-ctl"><span class="switch"><input type="checkbox" data-fx-master${on ? ' checked' : ''} aria-label="${esc(T('fx.title'))}" /><span></span></span></span></label>`;
  },

  render() {
    const ctx = (this.ctx = this.context());
    const t = ctx.track;
    let html = '';
    if (ctx.kind === 'other') {
      const plug = t.type === 'chip' && String(t.engine || '').startsWith('plugin:') ? t.engine.slice(7) : '';
      const rec = plug && extPlugins.rec(plug);
      const lib = plug ? (rec && rec.name) || plug : t.type === 'chip' ? ENGINE_LIBS[t.engine] || t.engine : T('ep.webview');
      html = `<div class="ep-engine-pick"><select class="select" disabled aria-label="${esc(T('ep.title', { fmt: codecName(t) }))}"><option>${esc(lib)}</option></select></div>
        ${plug ? `<button type="button" class="btn" data-plugset="${esc(plug)}"><svg><use href="#i-gear"/></svg><span>${esc(T('full.pluginSettings'))}</span></button>` : `<div class="ep-note">${esc(T('ep.only'))}</div>`}${this.fxHtml()}${sleepTimer.html()}`;
      this.el.innerHTML = html;
      this.place();
      return;
    }
    const fmt = ctx.fmt;
    const sid = fmt === 'sid';
    const choice = ctx.kind === 'choice';
    const playing = choice && !sid && t && media === tracker && tracker.meta ? tracker.meta : null;
    // The players for this format in a select box, the chosen one's description below it
    const items = (choice ? enginesForFormat(fmt) : [ctx.engine])
      .map((id) => {
        const e = ENGINES[id];
        const label = e.lib.startsWith(e.name) ? e.lib : `${e.name} (${e.lib})`;
        return `<option value="${id}"${id === ctx.engine ? ' selected' : ''}>${esc(label)}</option>`;
      })
      .join('');
    const title = T('ep.title', { fmt: choice ? `.${fmt.toUpperCase()}` : codecName(t) });
    html += `<div class="ep-engine-pick"><select class="select" data-engine-select${choice ? '' : ' disabled'} aria-label="${esc(title)}">${items}</select>
      <div class="ep-edesc">${esc(T(ENGINES[ctx.engine].desc))}</div></div>`;
    if (playing && playing.engine !== ctx.engine) {
      html += `<div class="ep-note warn">${esc(T('ep.fallback', { name: MOD_ENGINES[ctx.engine].name }))}</div>`;
    }
    const eng = ENGINES[ctx.engine];
    const opts = engineOpts(ctx.engine, fmt);
    html += `<div class="ep-sec">${esc(T('ep.settings', { name: eng.name }))}</div><div class="ep-opts">`;
    if (choice && !sid) {
      // shared by the module players
      const st = state.settings.modStereo;
      html += `<label class="ep-row"><span class="ep-lab">${esc(T('ep.stereo'))}</span>
      <span class="ep-ctl ep-range"><input type="range" min="0" max="100" step="5" value="${st}" data-stereo aria-label="${esc(T('ep.stereo'))}" /><span class="ep-val mono">${st} %</span></span></label>`;
    }
    for (const o of eng.opts) {
      if (o.fmt && !o.fmt.includes(fmt)) continue;
      const v = opts[o.key];
      const hint = o.hint ? `<span class="ep-hint">${esc(T(o.hint))}</span>` : '';
      const lab = `<span class="ep-lab">${esc(T(o.label))}${hint}</span>`;
      if (o.kind === 'toggle') {
        html += `<label class="ep-row">${lab}<span class="ep-ctl"><span class="switch"><input type="checkbox" data-opt="${o.key}"${v ? ' checked' : ''} aria-label="${esc(T(o.label))}" /><span></span></span></span></label>`;
      } else if (o.kind === 'range') {
        html += `<label class="ep-row">${lab}<span class="ep-ctl ep-range"><input type="range" min="${o.min}" max="${o.max}" step="${o.step}" value="${v}" data-opt="${o.key}" aria-label="${esc(T(o.label))}" /><span class="ep-val mono">${v}</span></span></label>`;
      } else {
        const items = o.options
          .map((x, i) => [x, i])
          .filter(([x]) => !x[2] || x[2].includes(fmt))
          .map(([x, i]) => `<option value="${i}"${x[0] === v ? ' selected' : ''}>${esc(this.label(x[1]))}</option>`)
          .join('');
        html += `<label class="ep-row">${lab}<span class="ep-ctl"><select class="select" data-opt="${o.key}" aria-label="${esc(T(o.label))}">${items}</select></span></label>`;
      }
    }
    html += '</div>';
    html += `<div class="ep-foot"><button type="button" class="link-btn" data-reset>${esc(T('ep.reset'))}</button></div>`;
    html += this.fxHtml() + sleepTimer.html();
    this.el.innerHTML = html;
    this.el.querySelectorAll('input[type="range"]').forEach(setRangeFill);
    this.place();
  }
};

async function loadModule(track) {
  const token = ++loadToken;
  switchEngine(tracker);
  corsFallback = false;
  setLoading(true);
  try {
    const engine = modEngineFor(track);
    const meta = await tracker.load(mediaUrl(track), engine, moduleFormat(track), engineOpts(engine, moduleFormat(track)));
    if (token !== loadToken) return false;
    applyModuleMeta(track, meta);
    tracker.muted = state.muted;
    tracker.volume = state.settings.fade ? 0 : state.volume;
    await tracker.play();
    if (state.settings.fade) fadeTo(state.volume, 260);
    setLoading(false);
    vizAttach();
    updateNowPlaying();
    patternView.reset();
    return true;
  } catch (err) {
    if (token !== loadToken) return false;
    setLoading(false);
    handlePlaybackError(err && err.message);
    return false;
  }
}

async function loadCue(track) {
  const token = ++loadToken;
  switchEngine(cue);
  corsFallback = false;
  setLoading(true);
  try {
    await cue.load(mediaUrl(track), track.cueStart, track.cueEnd);
    if (token !== loadToken) return false;
    cue.muted = state.muted;
    cue.volume = state.settings.fade ? 0 : state.volume;
    await cue.play();
    if (state.settings.fade) fadeTo(state.volume, 260);
    setLoading(false);
    if (!track.duration && isFinite(cue.duration)) {
      track.duration = cue.duration;
      updateRow(track);
      renderSummary();
      scheduleSave();
    }
    vizAttach();
    updateNowPlaying();
    return true;
  } catch (err) {
    if (token !== loadToken) return false;
    setLoading(false);
    handlePlaybackError(err && err.message);
    return false;
  }
}

// WebKit (macOS / Linux desktop) plays an <audio> element through Web Audio
// (createMediaElementSource, as it has no captureStream), and MP3 stutters that way.
// There MP3 is decoded in the chip worker (minimp3) and played from seconds of queued PCM.
const PCM_DECODED = new Set(['mp3']);
// Elsewhere only for repeat one: an <audio> element is silent for a few milliseconds each time
// it goes back to the start, the decoder goes on right after the last sample.
const undecodable = new Set(); // ids of the MP3s it could not open: the element plays them
const pcmDecoded = (t) => t.type === 'local' && t.cueStart == null && (NO_CAPTURE || (loopWanted() && !undecodable.has(t.id))) &&
  PCM_DECODED.has(t.format || fileNameOf(t).split('.').pop().toLowerCase());

async function loadChip(track, sub, engine = track.engine) {
  const token = ++loadToken;
  switchEngine(chip);
  corsFallback = false;
  setLoading(true);
  try {
    const ext = track.format || fileNameOf(track).split('.').pop().toLowerCase();
    // The VGM header picks the engine (AdLib/OPL logs: AdPlug, the rest: GME); a song played
    // right after it was added (an archive download) has not had its header read yet
    if (ext === 'vgm' && !track.metaLoaded && track.path) {
      const m = await api.readMeta(track.path, false).catch(() => null);
      if (token !== loadToken) return false;
      if (m && m.ok) applyMeta(track, m);
    }
    const opts = isSidTrack(track) ? sidOptionList(engineForFormat('sid')) : chipOptionList(engine);
    const meta = await chip.load(mediaUrl(track), engine, ext, sub, track.path, opts, fileNameOf(track));
    if (token !== loadToken) return false;
    applyChipMeta(track, meta);
    chip.muted = state.muted;
    chip.volume = state.settings.fade ? 0 : state.volume;
    await chip.play();
    if (state.settings.fade) fadeTo(state.volume, 260);
    setLoading(false);
    vizAttach();
    updateNowPlaying();
    return true;
  } catch (err) {
    if (token !== loadToken) return false;
    if (engine === 'decoders' && !NO_CAPTURE && !undecodable.has(track.id)) {
      undecodable.add(track.id);
      return loadSource(mediaUrl(track), false);
    }
    setLoading(false);
    handlePlaybackError(err && err.message);
    return false;
  }
}

// Next (the button, the full screen, the end of a song) goes over songs that cannot play: each
// says why, and the one after it is tried, up to SKIP_MAX in a row (the network may be down). A
// song picked by hand stays, with its message.
const SKIP_MAX = 10;
let skipping = null; // { id, auto, n }: the song next() started, until it plays

function skipFailed() {
  const s = skipping;
  skipping = null;
  if (!s || s.id !== state.currentId || s.n >= Math.min(SKIP_MAX, state.playlist.length - 1)) return;
  next(s.auto, s.n + 1);
}

async function playTrack(id, { fromHistory = false, skip = null } = {}) {
  skipping = skip && { id, ...skip };
  streamRetryTake(); // a stream waiting to reconnect: something else plays now
  const track = state.playlist.find((t) => t.id === id) || (isLoose(id) ? looseTrack : null);
  if (!track) return;
  if (track !== looseTrack) {
    looseTrack = null;
    state.shuffleDone.add(id);
  }
  playCount = { track, counted: false };
  // something else plays now: an archive still downloading to be played is not wanted any more
  archivesView.cancelPlayJob();
  if (!fromHistory && state.currentId && state.currentId !== id) {
    state.history.push(state.currentId);
    if (state.history.length > 200) state.history.shift();
  }
  currentStation = null;
  track.error = false;
  state.currentId = id;
  updateNowPlaying();
  renderPlaylist();
  if (state.view === 'stats') statsView.render();
  renderRadioView();
  scheduleSave();
  instView.trackChanged();
  if (track.type === 'remote') {
    // A song from an online playlist: download it now (often already prefetched)
    setLoading(true);
    try {
      await resolveRemote(track);
    } catch (err) {
      if (state.currentId !== id) return;
      setLoading(false);
      track.error = true;
      updateRow(track);
      toast(T('err.cantPlay', { name: track.title }) + ' ' + ((err && err.message) || ''), 'error');
      skipFailed();
      return;
    }
    if (state.currentId !== id) return;
    renderPlaylist();
  }
  if (isFileTrack(track)) offline.apply(track); // a song of a kept playlist: its copy on the device
  if (api.ensureFile && isFileTrack(track)) {
    // Android: a song of the archive cache that the system has emptied is fetched again
    try {
      if (await api.ensureFile(track, { onFetch: () => setLoading(true) })) {
        updateRow(track);
        scheduleSave();
      }
    } catch (err) {
      // Android took the access to the file back: say what to do instead of "Failed to fetch"
      if (err && err.code === 'noaccess') {
        if (state.currentId !== id) return;
        setLoading(false);
        track.error = true;
        updateRow(track);
        updatePlayButton();
        toast(T('err.noAccess', { name: track.title || fileNameOf(track) }), 'error');
        skipFailed();
        return;
      }
      console.warn('ensureFile', track.title, err);
    }
    if (state.currentId !== id) return;
  }
  loadCover(track);
  if (trackIsPacman(track)) runPacman();
  turrican.toggle(trackIsTurrican(track));
  prefetchRemote();
  upgradeTrack(track);
  FX.useFor(track); // its plugin profile, before it sounds
  if (track.type === 'module') await loadModule(track);
  else if (track.type === 'chip') await loadChip(track);
  else if (pcmDecoded(track)) await loadChip(track, undefined, 'decoders');
  else if (track.cueStart != null) await loadCue(track);
  else await loadSource(mediaUrl(track), track.type === 'stream');
  refreshRadios();
}

// ---------------------------------------------------------------------------
// Remote tracks (online playlists): only a reference to an archive file until they are
// played; then the file is downloaded (and cached) and the track becomes a normal one.
// The next one in the list is fetched ahead so playback goes on without a gap.
// ---------------------------------------------------------------------------
const remoteJobs = new Map(); // track id -> promise

// A recorded show of an archive (SceneSat): hours long, so it plays from its site instead of
// being downloaded. Unlike a stream it has a length and an end: it seeks like a file.
function recordingTrack(e) {
  return {
    id: uid(),
    type: 'recording',
    arc: e.archiveId,
    src: e.url,
    title: e.title || e.name,
    artist: e.artist || '',
    album: e.album || '',
    duration: e.duration || 0,
    info: e.info || '',
    ...(e.art ? { art: e.art } : {}),
    metaLoaded: true
  };
}

function remoteTrack(e, extra = {}) {
  if (e.stream) return recordingTrack(e);
  return {
    id: uid(),
    type: 'remote',
    archiveId: e.archiveId,
    url: e.url,
    fileName: e.fileName || '',
    title: e.title || e.name,
    artist: e.artist || '',
    info: e.info || '',
    ...(e.art ? { art: e.art } : {}),
    ...(e.album ? { album: e.album } : {}),
    curated: true,
    ...extra
  };
}

// A song of an online list becomes the file it was downloaded to (got: a track of that file),
// keeping its own title, artist, cover and where it came from
function adoptFile(track, got) {
  const keep = { id: track.id, title: track.title || got.title, artist: track.artist || got.artist, info: track.info, curated: true, remote: { archiveId: track.archiveId, url: track.url, fileName: track.fileName } };
  if (track.art) keep.art = track.art;
  if (track.album) Object.assign(keep, { album: track.album, albumKept: true });
  for (const k of Object.keys(track)) delete track[k];
  Object.assign(track, got, keep);
}

function resolveRemote(track) {
  if (track.type !== 'remote') return Promise.resolve(track);
  // kept on the device (offline): no download
  if (offline.apply(track)) {
    scheduleSave();
    return Promise.resolve(track);
  }
  if (remoteJobs.has(track.id)) return remoteJobs.get(track.id);
  const job = (async () => {
    const res = await api.archiveGet(track.archiveId, { url: track.url, name: track.title, fileName: track.fileName });
    if (!res || !res.ok || !res.tracks || !res.tracks.length) {
      const key = { 'no-music': 'ar.errNoMusic', unsupported: 'ar.unsupported', 'too-large': 'ar.errTooLarge', missing: 'ar.errMissing' }[res && res.error];
      throw new Error(key ? T(key) : (res && res.error) || '?');
    }
    adoptFile(track, res.tracks[0]);
    scheduleSave();
    queueMetadata();
    return track;
  })();
  remoteJobs.set(track.id, job);
  job.catch(() => {}).finally(() => remoteJobs.delete(track.id));
  return job;
}

// Precaching: while a song plays, the next PRECACHE_AHEAD online-playlist songs are downloaded
// in the background, one after another in the order they will play (with shuffle the songs
// already drawn, see shuffleAhead), so skipping on does not wait for a download either
let precacheRun = 0;
async function prefetchRemote() {
  if (isLoose()) return; // an archive song: its own list follows (prefetchLoose)
  const run = ++precacheRun;
  for (const id of upcomingIds().slice(0, PRECACHE_AHEAD)) {
    if (run !== precacheRun) return; // another song plays now: its own run takes over
    const t = state.playlist.find((x) => x.id === id);
    if (!t || t.type !== 'remote') continue;
    try {
      await resolveRemote(t);
      updateRow(t);
    } catch {
      /* this one fails when it plays, with a message; go on with the next */
    }
  }
}

// ---------------------------------------------------------------------------
// Play counts (the Statistics page): a song counts once it has played 30 seconds (or half
// of a shorter one). Kept by trackKey with a copy of the track, so it can be played again.
// ---------------------------------------------------------------------------
const PLAY_COUNT_S = 30;
const PLAY_LOG_MAX = 20000; // plays kept in the history (the oldest go first); ~1–2 MB saved
let playCount = null; // { track, counted } for the song that plays

function prunePlayLog(log) {
  return log.length > PLAY_LOG_MAX ? log.slice(log.length - PLAY_LOG_MAX) : log;
}

function countPlay() {
  const p = playCount;
  if (!p || p.counted || media.paused || currentTrack() !== p.track) return;
  const dur = media.duration;
  const need = dur > 0 && isFinite(dur) ? Math.min(PLAY_COUNT_S, dur / 2) : PLAY_COUNT_S;
  if ((media.currentTime || 0) < need) return;
  p.counted = true;
  const t = p.track;
  const key = trackKey(t);
  const now = Date.now();
  const e = state.stats[key] || (state.stats[key] = { n: 0, first: now });
  e.n++;
  e.last = now;
  state.playLog.push([now, key]);
  state.playLog = prunePlayLog(state.playLog);
  const { id, error, ...copy } = t;
  e.t = copy;
  scheduleSave();
  if (state.view === 'stats') statsView.render();
}

// Radio listening (Statistics → Radio): the listens and the time per channel. Only time that
// sounded counts: it follows the play position, held to the clock, as a live position may jump
// (the first one of an Ogg stream, a reconnect). A listen counts after 30 seconds, as a song
// does; the same channel again within 10 minutes (a pause, a call, a lost network, another
// quality) goes on with the same listen.
const RADIO_SAME_LISTEN_MS = 600000;
const RADIO_SAVE_MS = 60000;
const radioListen = { key: null, sec: 0, counted: false, heard: 0, at: 0, pos: 0, src: null, savedAt: 0, dirty: false };

// The live stream that plays, as the statistics keep it: { key, st } or null
function radioStatOf() {
  const pr = playingRadio();
  if (pr) {
    const radio = radioById(pr.radioId);
    const ch = channelOf(radio, pr.channelId);
    const st = radio && ch ? stationFor(radio, ch, '') : null;
    const t = currentTrack();
    const name = st ? st.name : currentStation ? currentStation.name : (t && t.title) || pr.radioId;
    const logo = st ? st.favicon : currentStation ? currentStation.favicon : t && t.favicon;
    return { key: rkey(pr.radioId, ch ? ch.id : pr.channelId), st: { radioId: pr.radioId, channelId: ch ? ch.id : pr.channelId, name, logo: logo || '' } };
  }
  const t = currentTrack();
  if (!t || !liveStreamPlays()) return null; // an internet stream of the user's own, from the playlist
  const { id, error, ...track } = t;
  return { key: `url:${trackKey(t)}`, st: { name: t.title || t.src, logo: t.favicon || '', track } };
}

function countRadio() {
  const L = radioListen;
  if (media.paused) return;
  const now = Date.now();
  const pos = media.currentTime || 0;
  const source = currentStation || currentTrack();
  const wall = (now - L.at) / 1000;
  const step = source === L.src ? Math.min(pos - L.pos, wall + 1) : 0;
  L.at = now;
  L.pos = pos;
  L.src = source;
  if (!(step > 0)) return;
  const r = radioStatOf();
  if (!r) return;
  if (r.key !== L.key || now - L.heard > RADIO_SAME_LISTEN_MS) Object.assign(L, { key: r.key, sec: 0, counted: false });
  L.heard = now;
  L.sec += step;
  if (!L.counted && L.sec < PLAY_COUNT_S) return;
  const e = state.radioStats[r.key] || (state.radioStats[r.key] = { n: 0, sec: 0, first: now });
  const first = !L.counted;
  if (first) {
    L.counted = true;
    e.n++;
  }
  e.sec += first ? L.sec : step;
  e.last = now;
  e.st = r.st;
  L.dirty = true;
  if (first || now - L.savedAt >= RADIO_SAVE_MS) saveRadioListen();
}

// Saved once a minute and when the playing stops, not at every step
function saveRadioListen() {
  if (!radioListen.dirty) return;
  radioListen.dirty = false;
  radioListen.savedAt = Date.now();
  scheduleSave();
  if (state.view === 'stats' && state.settings.stTab === 'radio') statsView.render();
}

// A song played without adding it to the playlist (an archive file, left click)
function playLoose(track, queue = null) {
  looseTrack = track;
  looseQueue = queue;
  playTrack(track.id);
  queueMetadata();
}

// A song named in the address of the web version (the preview on sampl.cz/modmelo/playlists):
//   ?song=<https URL of an archive file>[&archive=<archive id>][&title=…][&artist=…]
// It plays at once, without being added to the playlist. Without archive= every archive is
// asked whether the address is one of its hosts (only an archive's own files can be played).
// The parameters leave the address afterwards, so a reload does not start the song again.
//   ?playlist=<id of an online playlist>[&pk=<preview key>]
// loads that online playlist and plays it from its first song. With pk (the admin of
// sampl.cz/modmelo/playlists, for a shared list not published yet) the list is read with the
// key and loaded as a list of its own, not saved among the online ones.
const URL_PARAMS = ['song', 'archive', 'title', 'artist', 'playlist', 'pk'];
// the web version served from the site's /modmelo/ (or a copy of it for testing) reads its own server
const PLAYLIST_BASE = typeof location !== 'undefined' && location.pathname.startsWith('/modmelo/') ? `${location.origin}/modmelo/playlist/` : 'https://sampl.cz/modmelo/playlist/';

async function playSongParam() {
  if (api.platform !== 'web') return;
  let q;
  try {
    q = new URL(location.href).searchParams;
  } catch {
    return;
  }
  const url = q.get('song');
  const list = q.get('playlist');
  if (!url && !list) return;
  try {
    const clean = new URL(location.href);
    for (const k of URL_PARAMS) clean.searchParams.delete(k);
    history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
  } catch {
    /* keep the address */
  }
  if (!url) return playPlaylistParam(list, q.get('pk'));
  const fileName = (() => {
    try {
      return decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    } catch {
      return '';
    }
  })();
  const title = (q.get('title') || '').slice(0, 200) || fileName.replace(/\.[^.]+$/, '') || url;
  const fail = () => toast(T('err.cantPlay', { name: title }), 'error');
  if (!/^https:\/\//i.test(url)) return fail();
  const wanted = q.get('archive');
  const ids = wanted ? [wanted] : ((await api.archiveList().catch(() => [])) || []).map((a) => a.id).concat('cztunes', 'playlists');
  const entry = { url, name: title, fileName };
  setLoading(true);
  for (const id of [...new Set(ids)]) {
    const res = await api.archiveGet(id, entry).catch(() => null);
    if (res && res.error === 'not allowed') continue;
    setLoading(false);
    if (!res || !res.ok || !res.tracks || !res.tracks.length) return fail();
    const track = remoteTrack({ archiveId: id, url, fileName, title, artist: (q.get('artist') || '').slice(0, 200) });
    adoptFile(track, res.tracks[0]);
    playLoose(track);
    return;
  }
  setLoading(false);
  fail();
}

async function playPlaylistParam(id, key) {
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id || '')) return toast(T('pls.onlineErr'), 'error');
  if (!key) {
    // a published list: the online playlist itself, picked as in the playlist picker
    await loadSavedPlaylist(ONLINE_PREFIX + id);
    if (state.activePlaylist === ONLINE_PREFIX + id && state.playlist.length) playTrack(state.playlist[0].id);
    return;
  }
  let pl;
  try {
    const res = await fetch(`${PLAYLIST_BASE}${id}.json?preview=${encodeURIComponent(key)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    pl = await res.json();
  } catch (err) {
    return toast(`${T('pls.onlineErr')} (${(err && err.message) || err})`, 'error');
  }
  const tracks = (Array.isArray(pl && pl.tracks) ? pl.tracks : [])
    .filter((t) => t && typeof t.url === 'string' && (t.archive || t.archiveId))
    .map((t) => remoteTrack({ archiveId: t.archiveId || t.archive, url: t.url, fileName: t.fileName, title: t.title, artist: t.artist, art: artOf(t) || artOf(pl) }));
  if (!tracks.length) return toast(T('pls.onlineErr'), 'error');
  if (playlistDirty() && !(await ask(T('pls.confirmDiscard')))) return;
  if (!currentStation && !isLoose()) stopPlayback();
  looseTrack = null;
  state.playlist = tracks;
  state.activePlaylist = null;
  state.settings.randomMix = { id: 'playlists', name: String(pl.title || id).slice(0, 80) };
  state.currentId = tracks[0].id;
  state.shuffleDone.clear();
  state.history = [];
  state.selected.clear();
  renderPlaylist();
  renderPlaylistPicker();
  scheduleSave();
  toast(T('pls.loaded', { name: state.settings.randomMix.name }), 'ok');
  playTrack(tracks[0].id);
}

// While a song played from an archive plays: download the next one of its list now, so it
// starts right away when this one ends or the listener skips on
function prefetchLoose() {
  const q = looseQueue;
  if (!q || q.pre || !isLoose() || !hasSource() || !(state.settings.arAutoNext || q.tracks)) return;
  const e = q.files[q.at + 1];
  if (!e) return;
  if (q.tracks) {
    q.pre = { e };
    if (e.type === 'remote') resolveRemote(e).catch(() => {}); // it says so when it plays
    return;
  }
  q.pre = { e, job: archivesView.download(e).catch((err) => ({ ok: false, error: String((err && err.message) || err) })) };
}

// The next (step 1) or previous (−1) song of the archive list, skipping any that fail
async function looseAdvance(step) {
  const q = looseQueue;
  if (q.tracks) {
    // the songs of a playlist picked in the car (carPlaylists.play)
    let at = q.at + step;
    if (state.repeat === 'all') at = (at + q.files.length) % q.files.length;
    if (!q.files[at]) return false;
    playLoose(q.files[at], { ...q, at, pre: null });
    return true;
  }
  const id = state.currentId;
  for (let at = q.at + step; at >= 0 && at < q.files.length; at += step) {
    const e = q.files[at];
    const pre = q.pre && q.pre.e === e ? q.pre.job : null;
    const tracks = await archivesView.get(e, true, { files: q.files, at, pre: null }, pre);
    if (tracks.length) return true;
    if (state.currentId !== id || looseQueue !== q) return true; // something else plays now
  }
  return false;
}

async function playStation(station) {
  streamRetryTake();
  currentStation = station;
  keepStream(station.radioId, station.channelId, station.streamId);
  FX.useFor(null, station);
  looseTrack = null;
  playCount = null;
  state.currentId = null;
  renderPlaylist();
  if (state.view === 'stats') statsView.render();
  renderRadioView();
  updateNowPlaying();
  instView.trackChanged();
  setCover(station.favicon || null);
  await loadSource(station.url, true);
  refreshRadios();
}

function handlePlaybackError(detail) {
  setLoading(false);
  updatePlayButton();
  const track = currentTrack();
  // Mac App Store build: a local song in a folder the sandbox keeps out asks for that folder
  if (api.sandboxed && track && !track.accessAsked && typeof track.path === 'string' && track.path.startsWith('/')) {
    const id = track.id;
    api.accessState(track.path).then(async (st) => {
      if (st === 'denied') {
        track.accessAsked = true; // once per run: a "no" is not asked again for every song
        accessDlg.show([await api.accessRoot(track.path)], id);
      } else playbackErrorToast(detail);
    });
    return;
  }
  playbackErrorToast(detail);
}

function playbackErrorToast(detail) {
  const track = currentTrack();
  const name = track ? track.title : currentStation ? currentStation.name : 'zdroj';
  if (track) {
    track.error = true;
    updateRow(track);
  }
  let msg = T('err.cantPlay', { name });
  const code = media.error && media.error.code;
  const known = translateEngineError(detail);
  if (known) msg += ` ${known}`;
  else if (code === 4) msg += ` ${T('err.format')}`;
  else if (code === 2) msg += ` ${T('err.network')}`;
  else if (detail && !/no supported source/i.test(detail)) msg += ` ${detail}`;
  toast(msg, 'error');
  skipFailed();
}

// Mac App Store build: the folders to allow (after an import, or for a song that could not be
// read), each with a button that asks for it; once all are allowed the waiting song plays
const accessDlg = {
  folders: [],
  allowed: new Set(),
  playId: null,

  init() {
    this.dlg = $('#accessDialog');
    $('#accessList').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-allow]');
      if (!b) return;
      const want = this.folders[Number(b.dataset.allow)];
      const got = await api.allowFolder(want);
      if (!got) return;
      // the folder picked may be another one (or the same one by another path): which of the
      // folders can be read now
      await this.check();
      if (this.folders.every((f) => this.allowed.has(f))) this.close();
    });
    $('#accessDone').addEventListener('click', () => this.close());
    this.dlg.addEventListener('cancel', () => this.done());
  },

  async show(folders, playId = null) {
    this.folders = [...new Set(folders)];
    this.allowed = new Set();
    this.playId = playId;
    await this.check(); // folders allowed before need nothing
    if (this.folders.every((f) => this.allowed.has(f))) return this.done();
    if (!this.dlg.open) this.dlg.showModal();
  },

  async check() {
    for (const f of this.folders) if ((await api.accessState(f)) === 'ok') this.allowed.add(f);
    this.render();
  },

  render() {
    const home = (p) => p.replace(/^\/Users\/[^/]+/, '~');
    $('#accessList').innerHTML = this.folders
      .map((f, i) => `<div class="acc-row"><span class="acc-path mono" title="${esc(f)}">${esc(home(f))}</span>${
        this.allowed.has(f)
          ? `<span class="acc-ok">✓ ${esc(T('acc.allowed'))}</span>`
          : `<button class="btn" type="button" data-allow="${i}">${esc(T('acc.allow'))}</button>`
      }</div>`)
      .join('');
  },

  close() {
    this.dlg.close();
    this.done();
  },

  done() {
    if (state.settings.accessAsk && state.settings.accessAsk.length) setSetting('accessAsk', []);
    const id = this.playId;
    this.playId = null;
    if (id && this.allowed.size && state.playlist.some((t) => t.id === id)) playTrack(id);
  }
};

// Windows: Settings → Data folder (src-tauri/src/datadir.rs): the default one, one beside the
// portable program or any other
const dataFolder = {
  busy: false,

  async init() {
    if (!api.dataFolder) return;
    const d = await api.dataFolder.get();
    if (!d) return;
    $('#dataRow').classList.remove('hidden');
    $('#dataDir').textContent = d.dir;
    $('#btnDataDefault').classList.toggle('hidden', !d.custom && !d.missing);
    $('#btnDataBeside').classList.toggle('hidden', !d.beside);
    $('#btnDataDefault').addEventListener('click', () => this.change(null));
    $('#btnDataBeside').addEventListener('click', () => this.change(d.beside));
    $('#btnDataPick').addEventListener('click', async () => {
      const dir = await api.dataFolder.pick();
      if (typeof dir === 'string' && dir) this.change(dir);
    });
    if (d.missing) toast(T('data.missing', { dir: d.missing }), 'error');
  },

  async change(dir) {
    if (this.busy) return;
    this.busy = true;
    try {
      const to = await api.dataFolder.check(dir);
      if (!to || !(await ask(T(to.has ? 'data.use' : 'data.move', { dir: to.dir })))) return;
      // all saved first; then nothing is written to the old place any more
      clearTimeout(saveTimer);
      await api.saveState(stateSnapshot());
      saveBlocked = true;
      toast(T('data.moving'));
      if (await api.dataFolder.set(dir === null ? null : to.dir)) return; // it starts again
      $('#btnDataDefault').classList.add('hidden');
    } catch (err) {
      const why = String((err && err.message) || err);
      toast(why === 'inside' || why === 'busy' ? T('data.other') : T('data.fail', { err: why }), 'error');
    } finally {
      this.busy = false;
    }
    saveBlocked = false;
    scheduleSave();
  }
};

// Mac App Store build: Settings → import of the data of the version from the website
async function importOldData() {
  const res = await api.importOldData();
  if (!res) return;
  if (!res.ok) {
    toast(T('imp.noData'), 'error');
    return;
  }
  const n = Array.isArray(res.state.playlist) ? res.state.playlist.length : 0;
  const lists = Array.isArray(res.state.playlists) ? res.state.playlists.length : 0;
  if (!(await ask(T('imp.confirm', { tracks: n, lists })))) return;
  res.state.settings = { ...(res.state.settings || {}), accessAsk: res.roots };
  // the page's own state must not overwrite the imported one before the reload
  saveBlocked = true;
  clearTimeout(saveTimer);
  await api.importOldDataCommit(res.dir, res.state);
  location.reload();
}

// Smooth volume ramp used for the "smooth pause" setting
// Timer-driven, not requestAnimationFrame: the Android WebView stops delivering frames
// whenever it is not drawing (screen off, app switching) while still reporting the page
// as visible, which left a fade-in stuck at volume 0 – streams played silently.
// A cancelled fade's promise never resolves, so an interrupted pause-fade does not pause.
let fadeTimer = null;
function cancelFade() {
  clearTimeout(fadeTimer);
  fadeTimer = null;
}
// A fade that never ended (its play() did not come back, another action stopped it, Android
// held the page's timers) left the sound at its start, 0, while the bar showed the volume:
// the music played silently until the bar was touched. While something plays and no fade
// runs, the sound is brought back to the bar's volume (from updateTime, a few times a second).
function keepVolume() {
  if (fadeTimer || media.paused || !hasSource()) return;
  if (Math.abs((media.volume || 0) - state.volume) > 0.002) media.volume = state.volume;
}

function fadeTo(target, ms) {
  cancelFade();
  if (document.hidden) {
    media.volume = target;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const el = media;
    const from = el.volume;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      el.volume = from + (target - from) * k;
      if (k < 1) {
        fadeTimer = setTimeout(step, 16);
      } else {
        fadeTimer = null;
        resolve();
      }
    };
    step();
  });
}

// Android, a phone or VoIP call (PlaybackService watches the audio mode): pause, keep the
// music from starting again by itself during the call (the WebView did that after a few
// minutes), and play on when the call is over if the call was what paused it.
const callPause = {
  on: false,
  paused: false,
  bound: false,
  pauseAt: 0, // the media's last pause
  userAt: 0, // the user's last pause (pausePlayback)
  start() {
    this.on = true;
    // the WebView pauses its media for the ringing call by itself, a moment earlier
    const justPaused = media.paused && Date.now() - this.pauseAt < 4000 && this.pauseAt > this.userAt + 300;
    if (!this.bound) {
      this.bound = true;
      media.addEventListener('play', () => {
        // started during a call, but not by the user's own tap: stop it again
        const tap = navigator.userActivation && navigator.userActivation.isActive;
        if (this.on && !tap) media.pause();
        else if (this.on) this.paused = false;
      });
    }
    if (!media.paused) {
      this.paused = true;
      pausePlayback();
    } else if (justPaused && hasSource()) this.paused = true;
  },
  end() {
    this.on = false;
    if (this.paused) {
      this.paused = false;
      // togglePlay: a radio reconnects instead of playing the stale buffer
      if (media.paused && hasSource()) togglePlay();
    }
  }
};

async function pausePlayback() {
  callPause.userAt = Date.now();
  streamRetryReset(); // the listener stopped it: no reconnecting
  if (media.paused) return;
  if (state.settings.fade) {
    await fadeTo(0, 180);
    media.pause();
    media.volume = state.volume;
  } else {
    media.pause();
  }
}

async function resumePlayback() {
  if (state.settings.fade) media.volume = 0;
  try {
    await media.play();
    if (state.settings.fade) fadeTo(state.volume, 220);
  } catch (e) {
    media.volume = state.volume;
    handlePlaybackError(e.message);
  }
}

function togglePlay() {
  if (!hasSource()) {
    const t = currentTrack() || state.playlist[0];
    if (currentStation) playStation(currentStation);
    else if (t) playTrack(t.id);
    else showView('radio');
    return;
  }
  if (media.paused) {
    if (isStreamSource()) {
      // Reconnect live streams after a pause instead of playing stale buffer
      if (currentStation) playStation(currentStation);
      else playTrack(state.currentId, { fromHistory: true });
    } else {
      resumePlayback();
    }
  } else {
    pausePlayback();
  }
}

function upcomingIds() {
  const ids = state.playlist.map((t) => t.id);
  if (state.shuffle && !isLoose()) {
    // The songs already drawn (shuffleAhead), then the rest of this round in list order
    const drawn = shuffleAhead();
    const rest = ids.filter((id) => !drawn.includes(id) && id !== state.currentId && !state.shuffleDone.has(id));
    return [...drawn, ...rest];
  }
  const idx = ids.indexOf(state.currentId);
  return idx < 0 ? ids : ids.slice(idx + 1).concat(state.repeat === 'all' ? ids.slice(0, idx) : []);
}

// Shuffle: the songs of this round still to play; when the round is over, a new round of all
// but the song that plays (only with Repeat all, or when the listener skips on: wrap)
function shuffleLeft(wrap) {
  const ids = state.playlist.map((t) => t.id);
  const left = ids.filter((id) => id !== state.currentId && !state.shuffleDone.has(id));
  if (left.length) return { left, newRound: false };
  if (!wrap) return { left: [], newRound: false };
  return { left: ids.filter((id) => id !== state.currentId), newRound: true };
}

// Shuffle: the next PRECACHE_AHEAD songs are drawn ahead, while the current one plays, so they
// can be downloaded (prefetchRemote) and Up next shows them in that order; next() plays the
// first. When it plays, the queue moves on by one and is topped up with a new draw.
let shuffleQueue = null; // { after: id of the song the queue follows, ids }
function shuffleAhead() {
  if (!state.shuffle || state.playlist.length < 2) return [];
  const { left } = shuffleLeft(state.repeat === 'all');
  let q = shuffleQueue;
  // the first drawn song plays now: the rest of the queue still holds
  if (q && q.after !== state.currentId && q.ids[0] === state.currentId) q = { after: state.currentId, ids: q.ids.slice(1) };
  const ids = q && q.after === state.currentId ? q.ids.filter((id) => left.includes(id)) : [];
  const pool = left.filter((id) => !ids.includes(id));
  while (ids.length < PRECACHE_AHEAD && pool.length) ids.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  shuffleQueue = { after: state.currentId, ids };
  return ids.slice();
}

// skipped: how many songs in a row could not play (skipFailed)
function next(auto = false, skipped = 0) {
  if (auto && sleepTimer.atSongEnd()) return; // the sleep timer's "end of this song"
  if (auto && state.repeat === 'one' && state.currentId) {
    // (the end is heard here only when the song could not go on over it, see syncLoop)
    const t = currentTrack();
    if (t && media === audio && pcmDecoded(t)) {
      loadChip(t, undefined, 'decoders'); // from now on without a gap
      return;
    }
    media.currentTime = 0;
    media.play();
    return;
  }
  // a radio played from the Radio screen: the next channel (the car's or headset's Next too)
  if (!auto && stepStation(1)) return;
  // a song played from an archive: the next one of its list, not the playlist (also when
  // the playlist is empty)
  if (isLoose() && looseQueue && (!auto || state.settings.arAutoNext || looseQueue.tracks)) {
    looseAdvance(1).then((ok) => ok || updatePlayButton());
    return;
  }
  if (auto && isLoose()) {
    updatePlayButton(); // a song played from an archive ends there, the playlist does not start
    return;
  }
  const ids = state.playlist.map((t) => t.id);
  if (!ids.length) return;
  let nextId;
  if (state.shuffle && ids.length > 1) {
    // Each song once per round: only those not played yet in this one
    const { left, newRound } = shuffleLeft(!auto || state.repeat === 'all');
    if (!left.length) {
      updatePlayButton(); // the whole list has played
      return;
    }
    if (newRound) {
      state.shuffleDone.clear(); // a new round
      if (state.currentId) state.shuffleDone.add(state.currentId);
    }
    // the song drawn ahead (and maybe already downloaded), if it is still to play
    const drawn = newRound ? null : shuffleAhead()[0];
    nextId = drawn && left.includes(drawn) ? drawn : left[Math.floor(Math.random() * left.length)];
  } else {
    const idx = ids.indexOf(state.currentId);
    if (idx + 1 < ids.length) nextId = ids[idx + 1];
    else if (state.repeat === 'all' || !auto) nextId = ids[0];
    else {
      updatePlayButton();
      return;
    }
  }
  playTrack(nextId, { skip: { auto, n: skipped } });
}

// A live stream (a radio station, an internet stream in the playlist) has no end: when it
// stops, errors or stands still, its connection dropped (a train, a phone moving between
// networks). Once it has played, it is connected again instead of the playlist moving on, and
// again until the network is back; the listener ends it with pause or another song
// (streamRetry: top). A stream that never played reports its error as before.

function liveStreamPlays() {
  if (currentStation) return true;
  const t = currentTrack();
  // an URL to a file is a stream track too, but it has a length and ends like a file
  return !!t && t.type === 'stream' && !(media.duration > 0 && isFinite(media.duration));
}

function onEnded() {
  if (liveStreamPlays()) reconnectStream();
  else next(true);
}

function streamRetryReset() {
  clearTimeout(streamRetry.timer);
  Object.assign(streamRetry, { n: 0, since: 0, timer: 0, live: false, again: false, run: null });
}

// At the start of playStation / playTrack: keeps the retry state only for a reconnect
function streamRetryTake() {
  const again = streamRetry.again;
  streamRetry.again = false;
  if (!again) streamRetryReset();
}

// A failure of the stream that plays: true when it is handled by connecting again
function streamLost() {
  if (!streamRetry.live || !isStreamSource()) return false;
  reconnectStream();
  return true;
}

function reconnectStream() {
  if (streamRetry.timer) return; // already waiting to reconnect
  const now = Date.now();
  if (!streamRetry.since) {
    streamRetry.since = now;
    toast(T('radio.reconnecting'));
  }
  if (now - streamRetry.since > STREAM_RETRY_FOR_MS) {
    streamRetryReset();
    media.pause();
    setLoading(false);
    updatePlayButton();
    toast(T('err.streamLost'), 'error');
    return;
  }
  const station = currentStation;
  const id = state.currentId;
  setLoading(true);
  streamRetry.run = () => {
    streamRetry.timer = 0;
    streamRetry.run = null;
    if (currentStation !== station || state.currentId !== id) return; // something else plays now
    streamRetry.again = true;
    if (station) playStation(station);
    else if (id) playTrack(id, { fromHistory: true });
  };
  streamRetry.timer = setTimeout(streamRetry.run, Math.min(STREAM_RETRY_MAX_MS, 1000 * 2 ** streamRetry.n++));
}

// The network is back: the waiting reconnect goes now
window.addEventListener('online', () => {
  offline.sync(); // what kept playlists still miss
  offline.render();
  if (!streamRetry.timer || !streamRetry.run) return;
  clearTimeout(streamRetry.timer);
  streamRetry.run();
});

// Back on air: a live stream that plays counts as connected (from now on a failure reconnects)
function streamPlaying() {
  if (!isStreamSource() || !liveStreamPlays()) return;
  if (streamRetry.since) toast(T('radio.reconnected'));
  Object.assign(streamRetry, { n: 0, since: 0, live: true });
  streamStall.at = Date.now();
  streamStall.t = media.currentTime;
}

// A stalled connection (no data, but not closed either) is noticed by the play time standing
// still while the stream should play
const streamStall = { at: 0, t: 0 };
setInterval(() => {
  if (!streamRetry.live || streamRetry.timer || !isStreamSource() || media.paused) return;
  const now = Date.now();
  if (media.currentTime !== streamStall.t) {
    streamStall.t = media.currentTime;
    streamStall.at = now;
  } else if (now - streamStall.at > STREAM_STALL_MS) {
    streamStall.at = now;
    reconnectStream();
  }
}, 2000);

// What Next (dir 1) or Previous (-1) would play now, for their tooltips; the same choices as
// next() and prev(), without playing (shuffle's song drawn ahead is the one next() takes):
// { song } | { restart: song } | { random: true } | null
function skipTarget(dir) {
  const label = (t) => (t ? [t.artist, t.title || t.name || t.fileName].filter(Boolean).join(' – ') : '');
  if (currentStation) {
    const to = stationStep(dir);
    return to ? { song: to.st.name } : null;
  }
  if (dir < 0 && media.currentTime > 3 && !isLive() && currentTrack()) return { restart: label(currentTrack()) };
  if (isLoose() && looseQueue) {
    const e = looseQueue.files[looseQueue.at + dir];
    if (e) return { song: label(e) };
    if (dir > 0) return null;
  }
  const ids = state.playlist.map((t) => t.id);
  if (!ids.length) return null;
  const byId = (id) => state.playlist.find((t) => t.id === id);
  if (dir > 0 && state.shuffle && ids.length > 1) {
    const { left, newRound } = shuffleLeft(true);
    if (!left.length) return null;
    const drawn = newRound ? null : shuffleAhead()[0];
    return drawn && left.includes(drawn) ? { song: label(byId(drawn)) } : { random: true };
  }
  if (dir < 0 && state.shuffle && state.history.length) {
    const id = state.history[state.history.length - 1];
    if (ids.includes(id)) return { song: label(byId(id)) };
  }
  const idx = ids.indexOf(state.currentId);
  const id = dir > 0 ? ids[(idx + 1) % ids.length] : idx > 0 ? ids[idx - 1] : ids[ids.length - 1];
  return { song: label(byId(id)) };
}

// The tooltip of Next / Previous: the song it would play, then the button and its keys
function skipTip(btn, dir) {
  const base = T(dir > 0 ? 'tip.next' : 'tip.prev');
  let to = null;
  try {
    to = skipTarget(dir);
  } catch {
    /* the plain tooltip */
  }
  const line = !to ? '' : to.restart != null ? T('tip.restartSong', { song: to.restart }) : to.random ? T('tip.nextRandom') : to.song ? to.song : '';
  btn.title = line ? `${line}\n${base}` : base;
}

function prev() {
  if (stepStation(-1)) return;
  if (media.currentTime > 3 && !isLive()) {
    media.currentTime = 0;
    return;
  }
  if (isLoose() && looseQueue && looseQueue.at > 0) {
    looseAdvance(-1);
    return;
  }
  const ids = state.playlist.map((t) => t.id);
  if (!ids.length) return;
  if (state.shuffle && state.history.length) {
    const id = state.history.pop();
    if (ids.includes(id)) return playTrack(id, { fromHistory: true });
  }
  const idx = ids.indexOf(state.currentId);
  const prevId = idx > 0 ? ids[idx - 1] : ids[ids.length - 1];
  playTrack(prevId, { fromHistory: true });
}

function setVolume(v) {
  cancelFade();
  state.volume = Math.min(1, Math.max(0, v));
  media.volume = state.volume;
  if (state.volume > 0 && state.muted) state.muted = false;
  for (const eng of engines) eng.muted = state.muted;
  const bar = $('#volumeBar');
  bar.value = Math.round(state.volume * 100);
  setRangeFill(bar);
  updateMuteIcon();
  renderSignalPath();
  scheduleSave();
}

function toggleMute() {
  state.muted = !state.muted;
  for (const eng of engines) eng.muted = state.muted;
  updateMuteIcon();
  renderSignalPath();
  scheduleSave();
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  // a new round starts with the song that plays
  state.shuffleDone.clear();
  if (state.shuffle && state.currentId && !isLoose()) state.shuffleDone.add(state.currentId);
  shuffleQueue = null;
  updateModeButtons();
  renderUpNext();
  prefetchRemote();
  scheduleSave();
  toast(T(state.shuffle ? 'toast.shuffleOn' : 'toast.shuffleOff'));
}

function cycleRepeat() {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  syncLoop();
  updateModeButtons();
  renderUpNext();
  scheduleSave();
  toast(T({ off: 'toast.repeatOff', all: 'toast.repeatAll', one: 'toast.repeatOne' }[state.repeat]));
}

// ---------------------------------------------------------------------------
// Covers & thumbnails
// ---------------------------------------------------------------------------
async function makeThumb(dataUrl) {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bmp = await createImageBitmap(blob, { resizeWidth: 96, resizeHeight: 96, resizeQuality: 'medium' });
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 96;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return '';
  }
}

async function fetchCover(track) {
  if (coverCache.has(track.id)) return coverCache.get(track.id);
  const m = await api.readMeta(track.path, true);
  const cover = (m.ok && m.cover) || '';
  coverCache.set(track.id, cover);
  if (m.ok && !track.codec) applyMeta(track, m);
  if (!thumbCache.has(track.id)) {
    thumbCache.set(track.id, cover ? await makeThumb(cover) : '');
    updateThumb(track);
  }
  return cover;
}

async function loadCover(track) {
  setCover(null);
  if (!track) return;
  if (trackIsFluke73(track)) {
    setCover(FLUKE73_ART);
    return;
  }
  // an album's cover from the archive goes before the file's own
  if (artOf(track)) {
    setCover(artOf(track));
    return;
  }
  if (track.type !== 'local') {
    if (track.favicon) setCover(track.favicon);
    return;
  }
  const cover = await fetchCover(track);
  if (state.currentId === track.id && !currentStation) {
    setCover(cover || null);
    renderNow();
  }
}

let coverNow = ''; // the cover shown, also for the media notification and the car
function setCover(url) {
  // a song without a cover: the tile with its file type and archive (as in the car and the
  // system's media controls) instead of the empty note
  const t = url || currentStation ? null : currentTrack();
  const shown = url || (t ? tileArt(carTiles.forTrack(t)) : '');
  for (const el of [$('#cover'), $('#npCover'), ...vizInfos().map((i) => i.el().querySelector('.vi-cover'))]) setBg(el, shown || null);
  orbit.cover(shown);
  if ((url || '') === coverNow) return;
  coverNow = url || '';
  extPlugins.syncTrack();
  syncMediaSession();
  // the system's media controls (macOS, Windows, Linux, the web): a cover found later
  // (a file's own) replaces the tile
  if ('mediaSession' in navigator && navigator.mediaSession.metadata && (currentTrack() || currentStation)) {
    navigator.mediaSession.metadata.artwork = osArtwork(coverNow || nowInfo().art, currentTrack());
  }
}

// The artwork for the system's media controls: the cover, or for a song without one the tile
// with its file type and archive (carTiles), drawn here. On Android the native side draws it.
const tileArtCache = new Map();
function osArtwork(art, t) {
  if (art && /^(https?:|data:)/.test(art)) return [{ src: art, sizes: '512x512' }];
  if (api.platform === 'android') return [];
  const tile = tileArt(carTiles.forTrack(t));
  return tile ? [{ src: tile, sizes: '512x512', type: 'image/jpeg' }] : [];
}

// "tile:<from>|<to>|<text colour>|<text>|<small text>" as a JPEG data: URL (as ArtProvider.drawTile)
function tileArt(spec) {
  if (!spec || !spec.startsWith('tile:')) return '';
  if (tileArtCache.has(spec)) return tileArtCache.get(spec);
  const p = spec.slice(5).split('|');
  if (p.length !== 5 || !p.slice(0, 3).every((c) => /^#[0-9a-f]{6}$/i.test(c)) || !p[3]) return '';
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  if (!g) return '';
  const grad = g.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, p[0]);
  grad.addColorStop(1, p[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const sub = !!p[4];
  g.fillStyle = p[2];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const sizes = [0.46, 0.46, 0.4, 0.31, 0.25];
  g.font = `700 ${Math.round(size * sizes[Math.min([...p[3]].length, 5) - 1])}px ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace`;
  g.fillText(p[3], size / 2, size * (sub ? 0.45 : 0.5));
  if (sub) {
    g.globalAlpha = 0.78;
    g.font = `700 ${Math.round(size * 0.15)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText(p[4], size / 2, size * 0.8);
  }
  const url = cv.toDataURL('image/jpeg', 0.9); // no transparency: far smaller than a PNG
  if (tileArtCache.size > 40) tileArtCache.delete(tileArtCache.keys().next().value);
  tileArtCache.set(spec, url);
  return url;
}

// Thumbnails for visible playlist rows are loaded lazily, one at a time.
// Only small 96px versions are kept for rows that are not playing.
const thumbQueue = [];
let thumbBusy = false;
const thumbObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    thumbObserver.unobserve(e.target);
    const t = state.playlist.find((x) => x.id === e.target.dataset.id);
    if (t && t.type === 'local' && !thumbCache.has(t.id)) thumbQueue.push(t);
  }
  pumpThumbs();
}, { root: null, rootMargin: '200px' });

async function pumpThumbs() {
  if (thumbBusy) return;
  thumbBusy = true;
  try {
    while (thumbQueue.length) {
      const t = thumbQueue.shift();
      if (thumbCache.has(t.id) || !state.playlist.includes(t)) continue;
      const m = await api.readMeta(t.path, true);
      thumbCache.set(t.id, m.ok && m.cover ? await makeThumb(m.cover) : '');
      updateThumb(t);
    }
  } finally {
    thumbBusy = false;
  }
}

// A cover named by the archive a song came from (a Remix64 album's): an https image
const artOf = (t) => (t && typeof t.art === 'string' && /^https:\/\/[^'"()\s]+$/.test(t.art) ? t.art : '');

function thumbHtml(t) {
  if (trackIsFluke73(t)) return `<span class="r-thumb" style="background-image:url('${FLUKE73_ART}')"></span>`;
  if (artOf(t)) return `<span class="r-thumb" style="background-image:url('${esc(artOf(t))}')"></span>`;
  const th = thumbCache.get(t.id);
  if (th) return `<span class="r-thumb" style="background-image:url('${th}')"></span>`;
  if (t.type === 'stream') {
    return t.favicon
      ? `<span class="r-thumb" style="--h:220;background-image:url('${esc(t.favicon)}')"></span>`
      : '<span class="r-thumb" style="--h:220"><svg><use href="#i-globe"/></svg></span>';
  }
  if (t.type === 'module') return `<span class="r-thumb mod">${esc(codecName(t).slice(0, 3))}</span>`;
  if (t.type === 'chip') return `<span class="r-thumb chip" style="--h:${hashHue(t.engine || 'chip')}">${esc(codecName(t).slice(0, 4))}</span>`;
  return `<span class="r-thumb" style="--h:${hashHue(t.album || t.artist || t.title)}">${esc(initials(t.album || t.title))}</span>`;
}

function updateThumb(t) {
  const row = rowOf(t.id);
  if (row) row.querySelector('.r-thumb').outerHTML = thumbHtml(t);
  if (upNextIds.includes(t.id)) renderUpNext();
}

// ---------------------------------------------------------------------------
// Rendering – player bar
// ---------------------------------------------------------------------------
function setLoading(on) {
  $('#spinner').classList.toggle('hidden', !on);
}

// Android: keep the media notification / lock screen in sync (native foreground service)
let mediaSyncTimer = 0;
function syncMediaSession() {
  if (!api.mediaUpdate) return;
  if (mediaSyncTimer) return;
  mediaSyncTimer = 1;
  // Coalesce updates without timers (timers are throttled while the screen is off)
  Promise.resolve().then(() => {
    mediaSyncTimer = 0;
    const info = nowInfo();
    const active = hasSource() || !!currentTrack() || !!currentStation;
    api.mediaUpdate({
      active,
      playing: !media.paused && !media.ended,
      // made with Web Audio (a module, a chiptune): the native side holds the audio focus,
      // which the WebView takes only for its <audio> elements (Android Auto needs it)
      webaudio: !isAudioEl(media),
      title: info.title,
      artist: info.artist,
      album: info.album,
      duration: isLive() ? 0 : media.duration || 0,
      position: media.currentTime || 0,
      // without a cover: a tile with the file type and the archive (the car shows a grey box)
      art: coverNow || carTiles.forTrack(currentTrack())
    });
    carLibrary.sync();
  });
}

// Android Auto: the archives, a folder at a time. The car asks for a folder ("browse" with its
// id): "ar" for the list of archives, "ar/<archive>/<page>/<path>" for a folder of one. The
// answer goes back with api.mediaBrowseResult; a song in it is "arf:<folder id>#<index>" and
// plays as a click in the Archives view would (the folder's songs follow it).
const CAR_AR_MAX = 300;
const carArchives = {
  folders: new Map(), // folder id -> its entries, the last few
  async entries(node) {
    if (this.folders.has(node)) return this.folders.get(node);
    const m = /^ar\/([^/]+)\/(\d+)\/(.*)$/s.exec(node);
    if (!m) return null;
    const [, archiveId, page, path] = m;
    const res = await api.archiveBrowse(archiveId, path, Number(page)).catch(() => null);
    if (!res || !res.ok) return null;
    const entries = res.entries.slice(0, CAR_AR_MAX);
    for (const e of entries) e.archiveId ||= archiveId;
    const out = { archiveId, page: Number(page), pages: res.pages || 1, path, entries };
    this.folders.set(node, out);
    if (this.folders.size > 20) this.folders.delete(this.folders.keys().next().value);
    return out;
  },
  async browse(node) {
    node = String(node || '');
    let items = [];
    try {
      if (node === 'ar') {
        const list = sortArchives(await api.archiveList().catch(() => []));
        items = list.map((a) => ({ id: `ar/${a.id}/1/`, title: a.name, subtitle: a.tagline || '', browsable: true }));
      } else {
        const f = await this.entries(node);
        if (f) {
          f.entries.forEach((e, i) => {
            if (e.kind === 'dir') items.push({ id: `ar/${f.archiveId}/1/${e.path}`, title: e.label || trOr(e.key, e.name), subtitle: e.info || '', browsable: true });
            else if (e.kind === 'file' && e.playable && !e.web) {
              const title = e.title || e.name;
              const sub = e.artist || e.info || '';
              items.push({ id: `arf:${node}#${i}`, title, subtitle: sub === title ? '' : sub, art: artOf(e) || carTiles.forEntry(e) });
            }
          });
          if (f.page < f.pages) items.push({ id: `ar/${f.archiveId}/${f.page + 1}/${f.path}`, more: true, page: f.page + 1, pages: f.pages, browsable: true });
        }
      }
    } catch {
      /* the car gets an empty folder */
    }
    api.mediaBrowseResult(node, items);
  },
  async play(id) {
    const at = id.lastIndexOf('#');
    const f = await this.entries(id.slice(4, at));
    const e = f && f.entries[Number(id.slice(at + 1))];
    if (!e) return;
    archivesView.list ||= (await api.archiveList().catch(() => [])) || [];
    const files = f.entries.filter((x) => x.kind === 'file' && x.playable && !x.web);
    archivesView.get(e, true, { files, at: files.indexOf(e), pre: null });
  }
};

// Android Auto: the playlists of the picker (saved, offline, online). The car gets their names
// with carLibrary; the songs of one when its folder "pls/<playlist id>" is opened. A song comes
// back as "plt:<playlist id>#<index>".
const carPlaylists = {
  list() {
    const byName = (a, b) => a.title.localeCompare(b.title, I18N.lang, { sensitivity: 'base' });
    const item = (id, title, n) => ({ id: `pls/${id}`, title, ...(n == null ? {} : { n }) });
    const own = state.playlists.filter((p) => !p.online).map((p) => item(p.id, p.name, p.tracks.length)).sort(byName);
    if (Object.keys(state.offline.lists).length) own.unshift(item(PL_OFFLINE, T('off.all'), offline.count(PL_OFFLINE).here));
    const onl = new Map(online.lists.map((o) => [o.id, item(o.id, o.name)]));
    for (const p of state.playlists.filter((x) => x.online)) onl.set(p.id, item(p.id, p.name, p.tracks.length));
    return [...own, ...[...onl.values()].sort(byName)];
  },
  get(id) {
    return id === PL_OFFLINE ? offlinePlaylist() : state.playlists.find((p) => p.id === id) || null;
  },
  async browse(node) {
    const id = node.slice(4);
    if (isOnlineId(id)) {
      // up to date when the net answers soon, else the copy from the last time
      const fresh = refreshOnlinePlaylist(id).catch(() => false);
      await (this.get(id) ? Promise.race([fresh, new Promise((r) => setTimeout(r, 4000))]) : fresh);
      scheduleSave();
    }
    const p = this.get(id);
    const items = (p ? p.tracks : []).slice(0, CAR_MAX).map((t, i) => ({
      id: `plt:${id}#${i}`,
      title: String(t.title || t.fileName || ''),
      subtitle: String(t.artist || ''),
      art: artOf(t) || carTiles.forTrack(t)
    }));
    api.mediaBrowseResult(node, items);
  },
  // The playlist opens in the player and plays from the song, unless the list on the phone has
  // changes not saved: that one stays, and the picked playlist plays beside it (looseQueue)
  async play(mediaId) {
    const at = mediaId.lastIndexOf('#');
    const id = mediaId.slice(4, at);
    const i = Number(mediaId.slice(at + 1));
    const p = this.get(id);
    const song = p && p.tracks[i];
    if (!song) return;
    const key = trackKey(song);
    if (state.activePlaylist !== id && !playlistDirty()) await loadSavedPlaylist(id);
    if (state.activePlaylist === id) {
      const same = state.playlist[i] && trackKey(state.playlist[i]) === key ? state.playlist[i] : state.playlist.find((t) => trackKey(t) === key);
      if (same) return playTrack(same.id);
    }
    const files = trackSnapshot(p.tracks).map((t) => ({ ...t, id: uid() }));
    playLoose(files[i], { tracks: true, files, at: i, pre: null });
  }
};

// Android Auto: the current playlist, the Favorites and the online radios to pick from in the
// car (the native side keeps them for browsing). Sent only when they changed; the car asks
// again ("library") when it opens its list. A pick comes back as "playId" with pl:<track id>,
// fav:<index in the Favorites> or radio:<radio id>:<channel id>.
const CAR_MAX = 500;

// Android Auto: a picture for a song without a cover, drawn by the native side (ArtProvider):
// its file type in large letters and, when it came from an archive, the archive's mark, in the
// archive's colour; without an archive the colours of the playlist's own tiles (thumbHtml).
// "tile:<from>|<to>|<text colour>|<text>|<small text>"
const carTiles = {
  archives: null, // archive id -> { mark, color }
  loading: false,
  load() {
    if (this.archives || this.loading || !api.archiveList) return;
    this.loading = true;
    Promise.resolve(api.archiveList())
      .then((list) => {
        this.archives = new Map((list || []).map((a) => [a.id, { mark: a.mark || '', color: a.color || '' }]));
        carLibrary.sent = ''; // the lists again, now with the archives' colours
        syncMediaSession();
        if (!coverNow) setCover(null); // a tile shown now: with the archive's colours
        if (!api.mediaUpdate && 'mediaSession' in navigator && navigator.mediaSession.metadata && currentTrack()) {
          navigator.mediaSession.metadata.artwork = osArtwork(coverNow || nowInfo().art, currentTrack());
        }
      })
      .catch(() => {})
      .finally(() => (this.loading = false));
  },
  hex(h, s, l) {
    s /= 100;
    l /= 100;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  },
  darker(hex) {
    const n = parseInt(hex.slice(1), 16);
    const d = (v) => Math.round(v * 0.45).toString(16).padStart(2, '0');
    return `#${d(n >> 16)}${d((n >> 8) & 255)}${d(n & 255)}`;
  },
  clean: (s, max) => String(s || '').replace(/[|\n]/g, ' ').trim().slice(0, max),
  // archiveId, ext (file type), kind ('module' | 'chip' | other), hueOf (for other files)
  make({ archiveId, type, kind, hueOf, engine }) {
    this.load();
    const text = this.clean(type, 5).toUpperCase() || '♪';
    const a = archiveId && this.archives && this.archives.get(archiveId);
    if (a && /^#[0-9a-f]{6}$/i.test(a.color)) return `tile:${a.color}|${this.darker(a.color)}|#ffffff|${text}|${this.clean(a.mark, 4)}`;
    if (kind === 'module') return `tile:#3a2f08|#171305|#ffd84d|${text}|`;
    if (kind === 'chip') {
      const h = hashHue(engine || 'chip');
      return `tile:${this.hex(h, 55, 24)}|${this.hex(h, 60, 12)}|${this.hex(h, 90, 75)}|${text}|`;
    }
    const h = hashHue(hueOf || text);
    return `tile:${this.hex(h, 45, 34)}|${this.hex(h, 50, 18)}|#f2f2f2|${text}|`;
  },
  forTrack(t) {
    if (!t) return '';
    if (t.type === 'stream') return '';
    return this.make({
      archiveId: t.arc || (t.remote && t.remote.archiveId) || t.archiveId || '',
      type: codecName(t),
      kind: t.type,
      engine: t.engine,
      hueOf: t.album || t.artist || t.title
    });
  },
  forEntry(e) {
    const name = String(e.fileName || e.name || '');
    const m = /\.([a-z0-9]{1,5})$/i.exec(name);
    const ext = e.ext || (m ? m[1] : '');
    return this.make({ archiveId: e.archiveId || '', type: ext, kind: '', hueOf: ext });
  },
  // a radio without a logo: its initials on a tile of its own colour, as on the Radio screen
  forRadio(r) {
    const h = hashHue(r.id);
    return `tile:${this.hex(h, 55, 30)}|${this.hex(h, 60, 14)}|${this.hex(h, 90, 80)}|${this.clean(initials(r.short), 3)}|`;
  }
};

const carLibrary = {
  sent: '',
  sync() {
    if (!api.mediaLibrary) return;
    // the cover a song has from its archive or online list (a file's own cover stays on the phone)
    const brief = (t) => ({ title: String(t.title || t.fileName || ''), artist: String(t.artist || ''), art: artOf(t) || carTiles.forTrack(t) });
    const saved = activeSaved();
    const lib = {
      name: saved ? saved.name : '',
      playlists: carPlaylists.list(),
      playlist: state.playlist.slice(0, CAR_MAX).map((t) => ({ id: t.id, ...brief(t) })),
      favorites: state.favorites.slice(0, CAR_MAX).map(brief),
      radios: radios.flatMap((r) =>
        r.channels.map((ch) => ({
          id: `${r.id}:${ch.id}`,
          title: r.channels.length > 1 ? `${r.short} – ${ch.name}` : r.name,
          artist: r.channels.length > 1 ? r.name : '',
          art: /^https:\/\//.test(r.logo || '') ? r.logo : carTiles.forRadio(r)
        }))
      )
    };
    const text = JSON.stringify(lib);
    if (text === this.sent) return;
    this.sent = text;
    api.mediaLibrary(lib);
  },
  async play(mediaId) {
    const id = String(mediaId || '');
    if (id.startsWith('arf:')) return carArchives.play(id);
    if (id.startsWith('plt:')) return carPlaylists.play(id);
    if (id.startsWith('radio:')) {
      const [rid, ...rest] = id.slice(6).split(':');
      const radio = radioById(rid);
      const ch = radio && channelOf(radio, rest.join(':'));
      const stream = ch ? lastStream(radio, ch) : '';
      const st = ch ? stationFor(radio, ch, stream) : null;
      if (!st) return;
      state.settings.radio = { id: radio.id, ch: ch.id, stream };
      scheduleSave();
      playStation(st);
      return;
    }
    if (id.startsWith('pl:')) {
      const tid = id.slice(3);
      if (state.playlist.some((t) => t.id === tid)) playTrack(tid);
      return;
    }
    if (!id.startsWith('fav:')) return;
    const fav = state.favorites[Number(id.slice(4))];
    if (!fav) return;
    const key = trackKey(fav);
    const inList = () => state.playlist.find((t) => trackKey(t) === key);
    // The Favorites become the playlist, unless the list has changes not saved: then the song
    // plays on its own, so nothing is lost without asking (no dialogs while driving)
    if (state.activePlaylist !== PL_FAV && !playlistDirty()) await loadSavedPlaylist(PL_FAV);
    const t = state.activePlaylist === PL_FAV ? inList() : null;
    if (t) playTrack(t.id);
    else playLoose({ ...trackSnapshot([fav])[0], id: uid() });
  }
};

function updatePlayButton() {
  syncMediaSession();
  const playing = !media.paused && !media.ended;
  $('#iconPlay').classList.toggle('hidden', playing);
  $('#iconPause').classList.toggle('hidden', !playing);
  document.body.classList.toggle('paused', !playing);
  orbit.play();
  for (const f of [vizFull, ...vizWins]) f.zones.sync();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  extPlugins.syncTrack();
  if (!playing) updater.whenIdle();
}

function updateMuteIcon() {
  orbit.volume();
  const muted = state.muted || state.volume === 0;
  $('#iconVol').classList.toggle('hidden', muted);
  $('#iconMuted').classList.toggle('hidden', !muted);
}

function updateModeButtons() {
  $('#btnShuffle').classList.toggle('on', state.shuffle);
  $('#btnRepeat').classList.toggle('on', state.repeat !== 'off');
  $('#repeatOne').classList.toggle('hidden', state.repeat !== 'one');
}

function codecName(t) {
  if (t.type === 'module') return (t.container || 'MOD').toUpperCase();
  if (t.type === 'chip') return (t.container || (t.path || '').split('.').pop() || 'CHIP').toUpperCase();
  const raw = t.codec || t.container || '';
  const c = raw.toUpperCase();
  if (/LAYER 3|MP3/.test(c)) return 'MP3';
  if (/ALAC/.test(c)) return 'ALAC';
  if (/AAC/.test(c)) return 'AAC';
  if (/FLAC/.test(c)) return 'FLAC';
  if (/OPUS/.test(c)) return 'Opus';
  if (/VORBIS/.test(c)) return 'Vorbis';
  if (/PCM/.test(c)) return 'PCM';
  if (/CD-DA/.test(c)) return 'CD-DA';
  return raw.split(/[ /]/)[0] || 'Audio';
}

function trackTechShort(t) {
  if (!t) return '';
  if (t.type === 'stream') return [streamFormat(t.src, t.codec), t.bitrate ? `${t.bitrate} kbps` : ''].filter(Boolean).join(' ');
  if (t.type === 'recording') return ''; // its info line says it
  if (t.type === 'module') return [codecName(t), t.channels ? `${t.channels}ch` : ''].filter(Boolean).join(' ');
  if (t.type === 'chip') return [codecName(t), t.subsongs > 1 ? T('info.subsongs', { n: t.subsongs }) : ''].filter(Boolean).join(' · ');
  const fmt = t.codec || t.container ? codecName(t) : '';
  const rate = t.sampleRate ? fmtRate(t.sampleRate) : '';
  const bits = t.bits ? `${t.bits}-bit` : t.bitrate ? `${t.bitrate} kbps` : '';
  return [fmt, [rate, bits].filter(Boolean).join('/')].filter(Boolean).join(' ');
}

function nowInfo() {
  const t = currentTrack();
  const info = { title: T('player.nothing'), artist: T('player.pick'), album: '', art: '', tech: '' };
  if (t) {
    info.title = t.title;
    info.artist = t.artist || (t.type === 'module' ? T('info.trackerModule') : t.type === 'chip' ? t.codec || 'Chiptune' : t.type === 'local' ? T('info.unknownArtist') : T('pill.stream'));
    info.album = t.album || '';
    info.art = trackIsFluke73(t) ? fluke73Art() : t.type === 'stream' ? t.favicon : artOf(t) || coverCache.get(t.id) || '';
    info.tech = trackTechShort(t);
  } else if (currentStation) {
    info.title = currentStation.name;
    info.artist = T('info.internetRadio');
    info.art = currentStation.favicon;
    info.tech = [currentStation.codec, currentStation.bitrate ? `${currentStation.bitrate} kbps` : ''].filter(Boolean).join(' ');
  }
  const ri = playingRadioInfo();
  if (ri && ri.ok && ri.now && ri.now.title) {
    const radio = radioById(ri.radioId);
    info.title = ri.now.title;
    info.artist = radioArtist(ri.now, radio) || (radio ? radio.short : '');
    info.album = currentStation ? currentStation.name : radio ? radio.name : '';
    info.station = info.album || (radio ? radio.short : '');
    info.live = ri.live && ri.live.show && ri.live.show !== ri.now.title ? `${T('radio.live')} · ${ri.live.show}${ri.live.dj ? ` (${ri.live.dj})` : ''}` : '';
    if (ri.now.artwork) info.art = ri.now.artwork;
    if (isFluke73(ri.now.artist, ri.now.title)) info.art = fluke73Art();
  }
  // A recorded show: the song on the air at this moment, the show above it (as with a radio)
  const cue = recView.song();
  if (cue) {
    info.title = cue.title || cue.artist;
    info.artist = cue.title ? cue.artist : '';
    info.album = info.station = t.title;
  }
  return info;
}

function updateNowPlaying() {
  updateSubsongControls();
  updateFavButton();
  tagView.update();
  rateView.update();
  recView.update();
  syncMediaSession();
  const t = currentTrack();
  const info = nowInfo();
  $('#nowTitle').textContent = info.title;
  $('#nowArtist').textContent = [info.artist, info.album].filter(Boolean).join(' · ');
  for (const i of vizInfos()) i.song(info.title, info.artist || info.album || '');
  orbit.song(info.title, info.artist || info.album || '');
  extPlugins.syncTrack();
  $('#nowTech').innerHTML = info.tech ? `<span class="dot"></span>${esc(info.tech)}` : '';
  const rinf = playingRadioInfo();
  if (rinf && rinf.ok && rinf.now && isFluke73(rinf.now.artist, rinf.now.title)) setCover(FLUKE73_ART);
  else if (rinf && rinf.ok && rinf.now && rinf.now.artwork) setCover(rinf.now.artwork);
  else if (currentStation) setCover(currentStation.favicon || null);
  else if (!t) setCover(null);
  else if (trackIsFluke73(t)) setCover(FLUKE73_ART); // at once, also while an archive song downloads
  document.title = t || currentStation ? `${info.title} – ModMelo` : 'ModMelo';
  $('#radioLiveDot').classList.toggle('hidden', !playingRadio() || media.paused);
  $('#patternDot').classList.toggle('hidden', !(t && t.type === 'module'));

  if ('mediaSession' in navigator && (t || currentStation)) {
    const artwork = osArtwork(info.art, t);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: info.title,
      artist: info.artist,
      album: info.album,
      artwork
    });
  }
  renderNow();
}

// ---------------------------------------------------------------------------
// Song info: copy it or look it up. A right click on a song wherever it shows (the player bar,
// Now Playing, the radio's song and its lists, the playlist, Up next) opens this menu; the copy
// buttons (radio, Now Playing) copy at once. The search places are a setting (searchSites):
// a name and a URL in which {q} stands for the song (artist and title), {t} for the title
// and {a} for the artist, editable in Settings → General.
// ---------------------------------------------------------------------------
const SEARCH_SITES = [
  { name: 'YouTube', url: 'https://www.youtube.com/results?search_query={q}' },
  { name: 'Google', url: 'https://www.google.com/search?q={q}' },
  { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q={q}' }
];
const searchSites = () => {
  const own = state.settings.searchSites;
  return Array.isArray(own) ? own.filter((s) => s && s.name && validSearchUrl(s.url)) : SEARCH_SITES;
};
// Archive search by year: '2026', '1985-1990', '1985–90' -> { from, to }, or null
function parseYears(str) {
  const m = /^\s*(\d{4})\s*(?:[-–—.]+\s*(\d{2,4}))?\s*$/.exec(String(str || ''));
  if (!m) return null;
  const from = Number(m[1]);
  let to = m[2] ? Number(m[2]) : from;
  if (m[2] && m[2].length === 2) to = Math.floor(from / 100) * 100 + to;
  if (m[2] && m[2].length === 3) return null;
  const y = from <= to ? { from, to } : { from: to, to: from };
  return y.from >= 1950 && y.to <= 2100 ? y : null;
}
const yearsText = (y) => (y ? (y.from === y.to ? String(y.from) : `${y.from}–${y.to}`) : '');

const validSearchUrl = (u) => typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u.trim()) && /\{[qta]\}/.test(u);

// "Original: X" (Remix.Kwed.Org) or "Original by X" (Amiga Remix) in a song's info line
function composerOf(info) {
  const m = /Original(?:\s+by)?:?\s*([^·]+)/i.exec(String(info || ''));
  return m ? m[1].trim() : '';
}

// { title, artist, composer } of a playlist track (also an archive song played on its own)
function trackSong(t) {
  if (!t) return null;
  return { title: t.title || '', artist: t.artist || '', composer: t.composer || composerOf(t.info) };
}

// What plays now: the radio's current song when it tells, else the track
function songNow() {
  const ri = playingRadioInfo();
  if (ri && ri.ok && ri.now && ri.now.title) return { title: ri.now.title, artist: ri.now.artist || '', composer: '' };
  if (currentStation) return { title: currentStation.name, artist: '', composer: '', station: true };
  return trackSong(currentTrack());
}

// The song of the radio shown on the Radio screen (its song now)
function radioSongShown() {
  const sel = selectedRadio();
  const inf = sel && radioInfo.get(rkey(sel.radio.id, sel.ch.id));
  const now = inf && inf.ok ? inf.now : null;
  return now && now.title ? { title: now.title, artist: now.artist || '', composer: '' } : null;
}

const songText = (s) => {
  const main = [s.artist, s.title].filter(Boolean).join(' – ');
  return s.composer && s.composer !== s.artist ? `${main} (${T('song.original', { name: s.composer })})` : main;
};
const songQuery = (s) => [s.artist, s.title].filter(Boolean).join(' ');

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // older web views: through a selected text field
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } finally {
      ta.remove();
    }
  }
  toast(T('song.copied', { text: text.length > 80 ? `${text.slice(0, 79)}…` : text }));
}

// What {q} (artist and title), {t} (title) and {a} (artist; the original's composer when the
// song names no artist) in a search place's URL stand for
const songFields = (s) => ({ q: songQuery(s), t: s.title || '', a: s.artist || s.composer || '' });

// A place whose URL asks for the title or the artist is offered only when the song has it
const siteFits = (site, s) => {
  const f = songFields(s);
  return [...site.url.matchAll(/\{([qta])\}/g)].every((m) => f[m[1]]);
};

function searchSong(site, s) {
  const f = songFields(s);
  const url = site.url.trim().replace(/\{([qta])\}/g, (m, k) => encodeURIComponent(f[k]));
  if (api.openExternal) api.openExternal(url);
  else window.open(url, '_blank', 'noopener');
}

// The song under a right click, and what else the menu may offer for that spot
function songAt(target) {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  let hit;
  if ((hit = el.closest('#rdSongs li[data-i]'))) {
    const x = radioSongs[Number(hit.dataset.i)];
    return x && x.title ? { song: { title: x.title, artist: x.artist || '', composer: '' } } : null;
  }
  if (el.closest('.radio-card .radio-body, #rArt')) {
    const s = radioSongShown();
    return s ? { song: s } : null;
  }
  if ((hit = el.closest('#playlistBody .row'))) {
    const t = state.playlist.find((x) => x.id === hit.dataset.id);
    return t ? { song: trackSong(t), track: t } : null;
  }
  if ((hit = el.closest('#upNext li[data-id]'))) {
    const t = state.playlist.find((x) => x.id === hit.dataset.id);
    return t ? { song: trackSong(t), track: t } : null;
  }
  // The player bar and the whole song part of Now Playing (cover, scope, title, details,
  // rating, tags, signal path)
  if (el.closest('#player .pl-now, #view-now .now-art-col, #view-now .now-info')) {
    const s = songNow();
    return s && s.title && !s.station ? { song: s } : null;
  }
  return null;
}

// Sleep timer (at the bottom of the player's settings, enginePop; what is left shows on their button): the music fades out and stops after
// the minutes chosen, or at the end of the song that plays. Not kept over a restart.
const SLEEP_MINUTES = [15, 30, 45, 60, 90, 120];
const SLEEP_FADE_MS = 10000;
const sleepTimer = {
  end: 0, // when it stops (Date.now() ms), 0 = off
  mins: 0, // the minutes chosen
  songEnd: false, // at the end of the song that plays
  timer: null,

  init() {
    this.btn = $('#btnEngine');
    this.render();
  },

  on() {
    return !!this.end || this.songEnd;
  },

  // its row in the player's settings
  html() {
    const live = !!currentStation || isStreamSource();
    const opt = (v, label, on) => `<option value="${v}"${on ? ' selected' : ''}>${esc(label)}</option>`;
    return `<div class="ep-sec">${esc(T('tip.sleep'))}</div>
      <label class="ep-row"><span class="ep-lab"><span class="ep-sleep"><svg><use href="#i-moon"/></svg><span data-sleep-left>${esc(this.left() || T('full.demoOff'))}</span></span></span>
      <span class="ep-ctl"><select class="select" data-sleep aria-label="${esc(T('tip.sleep'))}">${opt(0, T('full.demoOff'), !this.on())}${SLEEP_MINUTES.map((n) => opt(n, T('sleep.min', { n }), !!this.end && this.mins === n)).join('')}${live && !this.songEnd ? '' : opt('song', T('sleep.songEnd'), this.songEnd)}</select></span></label>`;
  },

  set(v) {
    clearInterval(this.timer);
    this.timer = null;
    this.end = typeof v === 'number' && v > 0 ? Date.now() + v * 60000 : 0;
    this.mins = this.end ? v : 0;
    this.songEnd = v === 'song';
    syncLoop();
    if (this.end) this.timer = setInterval(() => this.tick(), 1000);
    if (this.on()) toast(this.songEnd ? T('sleep.setSong') : T('sleep.set', { n: v }));
    this.render();
  },

  // Throttled timers in the background still land within a minute, and the fade starts
  // where it should have (it is shorter then, or none)
  tick() {
    if (!this.end) return;
    const ms = this.end - Date.now();
    if (ms <= SLEEP_FADE_MS) this.stop(Math.max(0, ms));
    else this.render();
  },

  async stop(fadeMs = SLEEP_FADE_MS) {
    this.set(0);
    if (media.paused) return;
    if (fadeMs > 300) await fadeTo(0, fadeMs);
    await pausePlayback();
    media.volume = state.volume;
  },

  // next(auto) at the end of a song: true when the timer stops the music there
  atSongEnd() {
    if (!this.songEnd) return false;
    this.set(0);
    updatePlayButton();
    return true;
  },

  left() {
    if (this.songEnd) return T('sleep.songEnd');
    if (!this.end) return '';
    return fmtTime(Math.max(0, Math.round((this.end - Date.now()) / 1000)));
  },

  render() {
    if (!this.btn) return;
    const on = this.on();
    this.btn.classList.toggle('sleeping', on);
    const badge = $('#sleepLeft');
    const mins = this.end ? Math.max(1, Math.ceil((this.end - Date.now()) / 60000)) : 0;
    badge.textContent = this.songEnd ? '♪' : mins ? String(mins) : '';
    badge.classList.toggle('hidden', !on);
    this.btn.title = on ? `${T('tip.engine')} · ${T('tip.sleep')}: ${this.left()}` : T('tip.engine');
    // the settings are open: the time runs there, and the choice goes back when it is over
    const left = enginePop.open && enginePop.el.querySelector('[data-sleep-left]');
    if (left) {
      left.textContent = this.left() || T('full.demoOff');
      enginePop.el.querySelector('[data-sleep]').value = this.songEnd ? 'song' : String(this.mins);
    }
  }
};

const songMenu = {
  el: null,

  init() {
    this.el = document.createElement('div');
    this.el.className = 'ctx-menu hidden';
    this.el.setAttribute('role', 'menu');
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = this.acts[Number(b.dataset.act)];
      this.close();
      if (act) act.run();
    });
    this.el.addEventListener('keydown', (e) => {
      const items = [...this.el.querySelectorAll('[data-act]')];
      const at = items.indexOf(document.activeElement);
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        items[(at + step + items.length) % items.length].focus();
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (!this.el.classList.contains('hidden') && !this.el.contains(e.target)) this.close();
    }, true);
    window.addEventListener('blur', () => this.close());
    window.addEventListener('resize', () => this.close());
    document.addEventListener('scroll', () => this.close(), true);
    // The song menu wherever a song shows (the archive list keeps its own right click: add)
    document.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return; // handled where it happened (a drag in the playlist)
      // links, text fields and selected text keep the system menu (open link, copy the selection)
      if (e.target instanceof Element && e.target.closest('a[href], input, textarea, select')) return;
      const sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim() && e.target instanceof Node && sel.containsNode(e.target, true)) return;
      const at = songAt(e.target);
      const hasSong = !!(at && at.song && (at.song.title || at.song.artist));
      // the mini player and the thin bar: the system's menu, with the plugins' master switch
      const mini = api.nativeMenu && matchMedia(MINI_MQ).matches && e.target instanceof Element && e.target.closest('#player');
      if (!hasSong && !mini) return;
      e.preventDefault();
      if (mini) this.showNative(hasSong ? at : null);
      else this.show(at, e.clientX, e.clientY);
    });
  },

  showNative(at) {
    const on = FX.masterOn();
    const chain = FX.describe();
    const acts = [{ label: chain && on ? `${T('fx.title')}: ${chain}` : T('fx.title'), check: on, run: () => FX.setMaster(!on) }];
    if (at) acts.push('sep', ...this.actions(at));
    api.nativeMenu(acts).catch(() => {});
  },

  show(at, x, y) {
    const acts = this.actions(at);
    this.render(acts, x, y);
  },

  // What the menu offers for a song
  actions({ song, track }) {
    const acts = [
      { label: T('song.copy'), hint: songText(song), run: () => copyText(songText(song)) },
      song.title && song.artist ? { label: T('song.copyTitle'), run: () => copyText(song.title) } : null,
      song.artist && song.title ? { label: T('song.copyArtist'), run: () => copyText(song.artist) } : null,
      'sep',
      // every archive at once (Archives screen), by the title, the artist or the original's composer
      song.title ? { label: T('song.findInArchives', { text: song.title }), run: () => archivesView.searchAll(song.title) } : null,
      song.artist ? { label: T('song.findInArchives', { text: song.artist }), run: () => archivesView.searchAll(song.artist) } : null,
      song.composer && song.composer !== song.artist
        ? { label: T('song.findRemixesOf', { name: song.composer }), run: () => archivesView.searchAll(song.composer, { composer: true }) }
        : null,
      'sep',
      ...searchSites().filter((site) => siteFits(site, song)).map((site) => ({ label: T('song.searchOn', { site: site.name }), run: () => searchSong(site, song) })),
      { label: T('song.editSearch'), muted: true, run: () => openSearchSettings() }
    ];
    // a playlist song from this computer: the old right click (show the file) stays at hand
    if (track && track.path && api.platform !== 'web' && !api.mobile && !String(track.path).startsWith('web-file:')) {
      acts.push('sep', { label: T('song.showFile'), run: () => api.showItem(track.path) });
    }
    return acts.filter(Boolean);
  },

  render(acts, x, y) {
    this.acts = [];
    this.el.innerHTML = acts
      .filter(Boolean)
      .map((a) => {
        if (a === 'sep') return '<div class="ctx-sep" role="separator"></div>';
        this.acts.push(a);
        return `<button type="button" role="menuitem" data-act="${this.acts.length - 1}" class="${a.muted ? 'muted' : ''}">
          <span class="ellip">${esc(a.label)}</span>${a.hint ? `<span class="ctx-hint ellip">${esc(a.hint)}</span>` : ''}
        </button>`;
      })
      .join('');
    this.el.classList.remove('hidden');
    const r = this.el.getBoundingClientRect();
    this.el.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`;
    this.el.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`;
    const first = this.el.querySelector('[data-act]');
    if (first) first.focus({ preventScroll: true });
  },

  close() {
    if (this.el) this.el.classList.add('hidden');
  }
};

// Onboarding: the first time Now Playing shows a song, what the right click on it offers,
// until "Got it" (touch screens: tap and hold)
function renderNowHint() {
  const el = $('#npHint');
  if (state.settings.npHintSeen || !songNow() || songNow().station) {
    el.classList.add('hidden');
    return;
  }
  if (!el.classList.contains('hidden')) return;
  const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  const mouse = touch ? '' : `<svg class="ar-mouse" viewBox="0 0 24 32" aria-hidden="true">
    <path class="on" d="M12 12V2A10 10 0 0 1 22 12Z"/>
    <rect x="2" y="2" width="20" height="28" rx="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <path d="M12 2v10M2 12h20" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const item = (b, span) => `<div><b>${esc(T(b))}</b><span>${esc(T(span))}</span></div>`;
  el.innerHTML = `<div class="ar-hint-title">${esc(T(touch ? 'np.hintTitleTouch' : 'np.hintTitle'))}</div>
    ${mouse}
    <div class="np-hint-items">
      ${item('np.hintCopy', 'np.hintCopyDesc')}
      ${item('np.hintArchives', 'np.hintArchivesDesc')}
      ${item('np.hintWeb', 'np.hintWebDesc')}
    </div>
    <div class="np-hint-foot"><span>${esc(T('np.hintWhere', { now: T('nav.now'), playlist: T('nav.playlist'), upnext: T('now.upNext'), radio: T('nav.radio') }))}</span><button type="button" class="btn primary" data-hint-ok>${esc(T('ar.hintOk'))}</button></div>`;
  el.classList.remove('hidden');
}

// Settings → General at the search places (the song menu's "Edit search places…"): Settings
// opens on the tab used last, so General is chosen first; the mini player goes back to the full window
function openSearchSettings() {
  if (state.mini) api.setMini(false);
  showView('settings');
  const tab = $('#settingsTabs .tab[data-tab="general"]');
  if (tab && !tab.classList.contains('active')) tab.click();
  const row = $('#searchSitesRow');
  if (!row) return;
  requestAnimationFrame(() => {
    row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
  });
}

// Settings → General: the search places (name + URL with {q}, {t} or {a}); empty or broken rows are left
// out when saved, and Reset brings back YouTube, Google and DuckDuckGo. The handle in front of a
// row drags it to another place (or the arrow keys on it); the song menu lists them in that order
const searchSitesView = {
  init() {
    const box = $('#searchSites');
    box.addEventListener('change', () => this.save(true));
    box.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm]');
      if (!rm) return;
      rm.closest('.ss-row').remove();
      this.save();
    });
    this.bindDrag(box);
    $('#searchSitesAdd').addEventListener('click', () => {
      box.insertAdjacentHTML('beforeend', this.row({ name: '', url: 'https://' }));
      box.lastElementChild.querySelector('input').focus();
    });
    $('#searchSitesReset').addEventListener('click', () => {
      setSetting('searchSites', null);
      this.render();
    });
    this.render();
  },

  // The row follows the pointer and the others make room; it moves in the page only when dropped
  // (a finger's events stop when its element is taken out of the page)
  bindDrag(box) {
    let d = null;
    const move = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dy = Math.min(d.max, Math.max(d.min, e.clientY - d.y0 + d.sc.scrollTop - d.top0));
      d.row.style.transform = `translateY(${dy}px)`;
      const mid = d.mids[d.from] + dy;
      d.to = d.mids.filter((m, i) => i !== d.from && (i < d.from ? m < mid : m <= mid)).length;
      d.rows.forEach((r, i) => {
        if (i === d.from) return;
        const by = i > d.from && i <= d.to ? -d.step : i < d.from && i >= d.to ? d.step : 0;
        r.style.transform = by ? `translateY(${by}px)` : '';
      });
    };
    const end = (e, drop) => {
      if (!d || (e && e.pointerId !== d.id)) return;
      const { rows, row, from, to } = d;
      d = null;
      box.classList.remove('sorting');
      row.classList.remove('dragging');
      for (const r of rows) r.style.transform = '';
      if (!drop || to === from) return;
      rows[to][to > from ? 'after' : 'before'](row);
      this.save();
    };
    box.addEventListener('pointerdown', (e) => {
      const h = e.target.closest('.ss-grip');
      if (!h || d || e.button !== 0) return;
      e.preventDefault(); // no text selection
      if (document.activeElement && box.contains(document.activeElement)) document.activeElement.blur(); // its change is saved
      const row = h.closest('.ss-row');
      const rows = [...box.querySelectorAll('.ss-row')];
      const rects = rows.map((r) => r.getBoundingClientRect());
      const from = rows.indexOf(row);
      let sc = box.parentElement;
      while (sc && sc !== document.documentElement && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      sc ||= document.documentElement;
      d = {
        id: e.pointerId, row, rows, from, to: from, y0: e.clientY, sc, top0: sc.scrollTop,
        mids: rects.map((r) => r.top + r.height / 2),
        step: rects[from].height + (parseFloat(getComputedStyle(box).rowGap) || 0),
        min: rects[0].top - rects[from].top,
        max: rects[rects.length - 1].bottom - rects[from].bottom
      };
      h.setPointerCapture(e.pointerId);
      box.classList.add('sorting');
      row.classList.add('dragging');
    });
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', (e) => end(e, true));
    box.addEventListener('pointercancel', (e) => end(e, false));
    box.addEventListener('keydown', (e) => {
      const h = e.target.closest('.ss-grip');
      if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      e.stopPropagation(); // not the volume
      const row = h.closest('.ss-row');
      const up = e.key === 'ArrowUp';
      const other = up ? row.previousElementSibling : row.nextElementSibling;
      if (!other || d) return;
      other[up ? 'before' : 'after'](row);
      h.focus();
      this.save();
    });
  },

  // What is wrong with a row: null when it is fine (or still empty), else the message and the field
  problem(name, url) {
    if (!name && url === 'https://') return null;
    if (!name) return { field: 'name', msg: T('song.siteErrName') };
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return { field: 'url', msg: T('song.siteErrUrl') };
    if (!/\{[qta]\}/.test(url)) return { field: 'url', msg: T('song.siteErrSlot') };
    return null;
  },

  row(s) {
    return `<div class="ss-row">
      <button type="button" class="ss-grip" title="${esc(T('song.siteMove'))}" aria-label="${esc(T('song.siteMove'))}"><svg><use href="#i-grip"/></svg></button>
      <input class="ss-name" type="text" value="${esc(s.name)}" placeholder="${esc(T('song.siteName'))}" spellcheck="false">
      <input class="ss-url mono" type="url" value="${esc(s.url)}" placeholder="https://…?q={q}" spellcheck="false">
      <button type="button" class="icon-btn danger" data-rm title="${esc(T('song.siteRemove'))}" aria-label="${esc(T('song.siteRemove'))}"><svg><use href="#i-x"/></svg></button>
      <div class="ss-tip" role="alert"></div>
    </div>`;
  },

  render() {
    $('#searchSites').innerHTML = searchSites().map((s) => this.row(s)).join('');
  },

  save(fresh = false) {
    const rows = [...$$('#searchSites .ss-row')].map((r) => ({
      name: r.querySelector('.ss-name').value.trim(),
      url: r.querySelector('.ss-url').value.trim(),
      el: r
    }));
    // a row that is not right says why in a bubble under the field: right after a change, and
    // again while the pointer or the focus is on it
    for (const r of rows) {
      const p = this.problem(r.name, r.url);
      const tip = r.el.querySelector('.ss-tip');
      r.el.classList.toggle('bad', !!p);
      r.el.classList.toggle('bad-name', !!p && p.field === 'name');
      for (const inp of r.el.querySelectorAll('input')) inp.title = p ? p.msg : '';
      tip.textContent = p ? p.msg : '';
      clearTimeout(r.el.tipTimer);
      r.el.classList.toggle('tip-now', !!(p && fresh));
      if (p && fresh) r.el.tipTimer = setTimeout(() => r.el.classList.toggle('tip-now', false), 4000);
    }
    const keep = rows.filter((r) => r.name && validSearchUrl(r.url)).map(({ name, url }) => ({ name, url }));
    state.settings.searchSites = keep;
    scheduleSave();
  }
};

// ---------------------------------------------------------------------------
// A recorded show (Now Playing): what the station wrote about it and its tracklist, from the
// archive it comes from (api.archiveDetails; SceneSat). The song on the air now is shown as the
// song playing (nowInfo), and a click on a song goes to it. Nothing is shown between songs
// with a known end (talk), nor for a list without times.
// ---------------------------------------------------------------------------
const recView = {
  key: null, // address of the show the box is for
  data: null, // { description, cues, timed }, null while loading or when there is none
  at: -1, // index of the song on the air

  track() {
    const t = currentStation ? null : currentTrack();
    return t && t.type === 'recording' ? t : null;
  },

  song() {
    const t = this.track();
    if (!t || !this.data || t.src !== this.key) return null;
    const c = this.data.cues[this.at];
    return c && c.title !== t.title ? c : null; // the station's own name for the whole show is no song
  },

  update() {
    const t = this.track();
    const key = t ? t.src : null;
    if (key === this.key) return;
    this.key = key;
    this.data = null;
    this.at = -1;
    this.render();
    if (!t || !api.archiveDetails) return;
    api.archiveDetails(t.arc, t.src).then((d) => {
      if (this.key !== key) return; // something else plays by now
      this.data = d;
      this.render();
      this.tick();
    }).catch((err) => {
      console.warn('show details', err);
      if (this.key === key) this.key = null; // asked for again when it is played or shown next
    });
  },

  // The play position moved
  tick() {
    const d = this.data;
    if (!d || !d.timed || !this.track()) return;
    const now = media.currentTime || 0;
    let at = -1;
    for (let i = 0; i < d.cues.length && d.cues[i].start <= now; i++) at = i;
    if (at >= 0 && d.cues[at].end != null && now >= d.cues[at].end) at = -1;
    if (at === this.at) return;
    this.at = at;
    this.mark();
    updateNowPlaying();
  },

  mark() {
    const list = $('#showList');
    list.querySelectorAll('.on').forEach((li) => li.classList.remove('on'));
    const li = list.children[this.at];
    if (!li) return;
    li.classList.add('on');
    if (!list.matches(':hover')) list.scrollTop = li.offsetTop - list.clientHeight / 3;
  },

  render() {
    const d = this.data;
    const cues = (d && d.cues) || [];
    $('#npAbout').textContent = (d && d.description) || '';
    $('#npAbout').classList.toggle('hidden', !(d && d.description));
    $('#showBox').classList.toggle('hidden', !cues.length);
    $('#showNote').classList.toggle('hidden', !d || d.timed);
    $('#showPill').textContent = String(cues.length);
    const text = (c) => `<span><span class="un-title">${esc(c.title || c.artist)}</span>${c.title && c.artist ? `<br /><span class="un-artist">${esc(c.artist)}</span>` : ''}</span>`;
    $('#showList').innerHTML = cues
      .map((c, i) => d.timed
        ? `<li><button type="button" data-cue="${i}" title="${esc(T('show.seek'))}"><span class="un-dur">${fmtTime(c.start)}</span>${text(c)}</button></li>`
        : `<li><span class="show-row"><span class="un-dur">${i + 1}</span>${text(c)}</span></li>`)
      .join('');
  },

  bind() {
    $('#showToggle').addEventListener('click', () => {
      const fold = !$('#showBox').classList.contains('collapsed');
      $('#showBox').classList.toggle('collapsed', fold);
      setSetting('tracklistCollapsed', fold);
      if (!fold) this.mark();
    });
    $('#showList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cue]');
      const c = b && this.data && this.data.cues[Number(b.dataset.cue)];
      if (!c || !isFinite(media.duration)) return;
      media.currentTime = Math.min(c.start, media.duration);
      updateTime();
    });
  }
};

// ---------------------------------------------------------------------------
// Rating and reviews (Now Playing): what listeners think of a song from an archive that has
// votes (Remix64 for Remix.Kwed.Org and Amiga Remix, The Mod Archive, ZX-Art; see
// src/archives/ratings.js), with links to vote and write a review on the site itself
// ---------------------------------------------------------------------------
const rateView = {
  key: null, // archive id + URL of the song the box shows
  data: null, // the rating, null while loading or when there is none

  // { archiveId, url } of the song that plays, if it came from an archive
  source() {
    const t = currentStation ? null : currentTrack();
    if (!t || !api.archiveRating) return null;
    if (t.type === 'remote') return { archiveId: t.archiveId, url: t.url };
    if (t.remote && t.remote.archiveId && t.remote.url) return { archiveId: t.remote.archiveId, url: t.remote.url };
    return null;
  },

  toggle() {
    const open = $('#rateBox').classList.contains('collapsed');
    $('#rateBox').classList.toggle('collapsed', !open);
    setSetting('ratingCollapsed', !open);
  },

  update() {
    const src = this.source();
    const key = src ? `${src.archiveId} ${src.url}` : null;
    if (key === this.key) return;
    this.key = key;
    this.data = null;
    $('#rateBox').classList.add('hidden');
    if (!src) return;
    api.archiveRating(src.archiveId, src.url).then((r) => {
      if (this.key !== key) return; // another song by now
      this.data = r && (r.score != null || (r.reviews && r.reviews.length)) ? r : null;
      this.render();
    }).catch(() => {});
  },

  render() {
    const r = this.data;
    $('#rateBox').classList.toggle('hidden', !r);
    if (!r) return;
    const pill = $('#ratePill');
    pill.textContent = r.source;
    pill.classList.remove('hidden');
    const fill = r.score != null && r.scoreMax ? Math.max(0, Math.min(100, (r.score / r.scoreMax) * 100)) : null;
    const meta = [
      r.votes ? T('rate.votes', { n: r.votes }) : '',
      r.rank ? T('rate.rank', { n: r.rank }) : '',
      r.reviewerScore != null ? T('rate.reviewer', { score: `${r.reviewerScore} / 10` }) : '',
      r.plays ? T('rate.plays', { n: r.plays }) : ''
    ].filter(Boolean);
    const reviews = (r.reviews || [])
      .map((v) => `<li>
        <div class="rv-head"><b>${esc(v.by)}</b><span>${esc(v.date)}</span>${v.score != null ? `<span class="rv-score">${esc(`${v.score} / ${v.scoreMax || 6}`)}</span>` : ''}</div>
        <div class="rv-text">${esc(v.text)}</div>
      </li>`)
      .join('');
    const links = [
      r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(T('rate.vote'))} ↗</a>` : '',
      r.reviewsUrl && r.reviewsUrl !== r.url ? `<a href="${esc(r.reviewsUrl)}" target="_blank" rel="noopener">${esc(T('rate.allReviews'))} ↗</a>` : ''
    ].filter(Boolean);
    $('#rateBody').innerHTML = `
      ${r.score != null ? `<div class="rate-score">
        <span class="rate-num">${esc(r.scoreText)}</span>
        ${r.verdict ? `<span class="rate-verdict">${esc(r.verdict)}</span>` : ''}
        ${meta.length ? `<span class="rate-meta">${esc(meta.join(' · '))}</span>` : ''}
      </div>
      ${fill != null ? `<div class="rate-bar"><span style="width:${fill.toFixed(1)}%"></span></div>` : ''}` : `<div class="rate-note">${esc(T('rate.none'))}</div>`}
      ${reviews ? `<ol class="rate-reviews">${reviews}</ol>` : r.reviewCount === 0 && r.score != null ? `<div class="rate-note">${esc(T('rate.noReviews'))}</div>` : ''}
      ${links.length ? `<div class="rate-links">${links.join('')}</div>` : ''}`;
  }
};

// ---------------------------------------------------------------------------
// All tags (Now Playing): every tag of the file (ID3v2/ID3v1/APE/Vorbis/MP4…),
// read on demand when the list is open
// ---------------------------------------------------------------------------
const tagView = {
  key: null, // path of the track the data belongs to
  data: null,
  loading: false,

  track() {
    const t = currentStation ? null : currentTrack();
    return t && t.type === 'local' && t.path && !t.cdda && api.readTags ? t : null;
  },

  open() {
    return !$('#tagBox').classList.contains('collapsed');
  },

  toggle() {
    const open = !this.open();
    $('#tagBox').classList.toggle('collapsed', !open);
    setSetting('tagsCollapsed', !open);
    this.update();
  },

  update() {
    const t = this.track();
    $('#tagBox').classList.toggle('hidden', !t);
    if (!t) return;
    if (t.path !== this.key) {
      this.key = t.path;
      this.data = null;
      this.loading = false;
    }
    if (this.open() && !this.data && !this.loading) this.load(t.path);
    else this.render();
  },

  async load(path) {
    this.loading = true;
    this.render();
    const res = await api.readTags(path).catch((err) => ({ ok: false, error: String(err) }));
    if (this.key !== path) return;
    this.loading = false;
    this.data = res || { ok: false, error: '?' };
    this.render();
  },

  render() {
    const d = this.data;
    const pill = $('#tagPill');
    const n = d && d.ok ? d.groups.reduce((s, g) => s + g.rows.length, 0) : 0;
    pill.textContent = String(n);
    pill.classList.toggle('hidden', !n);
    const body = $('#tagBody');
    if (this.loading || !d) {
      body.innerHTML = `<div class="tag-note">${esc(T('now.tagsLoading'))}</div>`;
      return;
    }
    if (!d.ok) {
      body.innerHTML = `<div class="tag-note">${esc(T('now.tagsError', { error: d.error || '?' }))}</div>`;
      return;
    }
    const list = (rows) =>
      `<dl class="tag-list">${rows
        .map((r) => `<div><dt title="${esc(r.id || r.name)}">${esc(r.name || r.id)}${r.name && r.id ? `<span class="tag-id">${esc(r.id)}</span>` : ''}</dt><dd>${esc(r.value)}</dd></div>`)
        .join('')}</dl>`;
    body.innerHTML = [
      ...(d.groups.length ? d.groups.map((g) => `<div class="tag-group"><div class="label-sm">${esc(g.format)}</div>${list(g.rows)}</div>`) : [`<div class="tag-note">${esc(T('now.tagsNone'))}</div>`]),
      d.format.length ? `<div class="tag-group"><div class="label-sm">${esc(T('now.tagsFile'))}</div>${list(d.format)}</div>` : '',
      d.partial ? `<div class="tag-note">${esc(T('now.tagsPartial'))}</div>` : ''
    ].join('');
  }
};

// Writing the same text again still invalidates layout, so skip unchanged values
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function updateTime() {
  const dur = media.duration;
  const live = isLive();
  let cur = media.currentTime || 0;
  if (live && isAudioEl(media)) {
    if (liveOffset === null && cur > 0) liveOffset = cur;
    cur = Math.max(0, cur - (liveOffset || 0));
  }
  const hasSrc = hasSource();
  keepVolume();
  prefetchLoose();
  recView.tick();
  countPlay();
  countRadio();
  setText($('#timeCur'), fmtTime(cur));
  setText($('#timeDur'), live ? (hasSrc ? T('time.live') : '0:00') : fmtTime(dur));
  const bar = $('#seekBar');
  bar.disabled = live || !dur;
  if (!seeking) {
    const v = live || !dur ? 0 : Math.round((cur / dur) * 1000);
    if (Number(bar.value) !== v || !bar.style.getPropertyValue('--p')) {
      bar.value = v;
      setRangeFill(bar);
    }
  }
  for (const i of vizInfos()) i.time(cur, dur, live);
  orbit.time(cur, dur, live);
  extPlugins.syncPos();
}

// The size of a song's file for Now playing: asked for once, then kept on the track
const sizeAsked = new WeakSet();
function trackSize(t) {
  if (!t || !isFileTrack(t) || !api.fileSize) return 0;
  if (t.size > 0) return t.size;
  if (!sizeAsked.has(t) && (t.path || t.uri)) {
    sizeAsked.add(t);
    Promise.resolve(api.fileSize(t.path || t.uri))
      .then((n) => {
        if (!(n > 0)) return;
        t.size = n;
        if (currentTrack() === t) renderNow();
        scheduleSave();
      })
      .catch(() => {});
  }
  return 0;
}

// The folder the song is in, its last part ("Tim Follin"): of a song from an archive the folder
// in the archive (its own file is in the app's cache), else of the file's path or URI ('' when
// it has none to show, as a file of the website version)
function trackFolder(t) {
  if (!t) return '';
  const url = (t.remote && t.remote.url) || (t.origin && t.origin.url) || '';
  let p = '';
  if (url) {
    try {
      p = decodeURIComponent(new URL(url).pathname);
    } catch {
      return '';
    }
  } else {
    p = safeDecode(String(t.path || t.uri || ''));
    if (/\/archive-cache\/|^web-file:/.test(p)) return ''; // unpacked from a package, or no path
  }
  // Android document URIs end in "primary:Music/Tim Follin/song.mod"
  const parts = p.replace(/\\/g, '/').split(/[/:]/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : '';
}

// ---------------------------------------------------------------------------
// Rendering – now playing view
// ---------------------------------------------------------------------------
function renderNow() {
  const t = currentTrack();
  const has = !!(t || currentStation);
  $('#view-now').classList.toggle('is-empty', !has);
  $('#btnNowFull').disabled = !has; // no visualization there without a song
  if (!has) return;
  const info = nowInfo();
  renderNowHint();
  $('#npTitle').textContent = info.title;
  $('#npArtist').textContent = info.artist;
  // A radio song: the station goes in a small label above the song, as on the Radio screen's card
  const kicker = info.station ? [info.station, info.live].filter(Boolean).join(' · ') : '';
  $('#npKicker').classList.toggle('hidden', !kicker);
  $('#npKickerText').textContent = kicker;
  $('#npKickerDot').classList.toggle('hidden', media.paused || !!(t && t.type === 'recording')); // a recording is not live
  $('#npAlbum').textContent = t && t.type === 'recording' ? t.info : info.station ? '' : [info.album, t && t.year].filter(Boolean).join(' · ');

  const badge = $('#npBadge');
  const stream = isStreamSource();
  let badgeText;
  let fmtLine = '';
  const mod = t && t.type === 'module';
  const mm = mod && media === tracker ? tracker.meta : null;
  const isChip = t && t.type === 'chip';
  const cm = isChip && media === chip ? chip.meta : null;
  const ci = (cm && cm.info) || {};
  renderSubsongs(cm);
  if (isChip) {
    badgeText = codecName(t);
    fmtLine = [ci.system, ci.chip].filter(Boolean).join(' · ') || t.codec || '';
  } else if (mod) {
    badgeText = codecName(t);
    fmtLine = [t.channels ? T('fmt.channels', { n: t.channels }) : '', t.codec].filter(Boolean).join(' · ');
  } else if (stream) {
    badgeText = currentStation ? currentStation.codec : streamFormat(t.src, t.codec);
    fmtLine = [currentStation?.bitrate || t?.bitrate ? `${currentStation?.bitrate || t.bitrate} kbps` : '', T('fmt.liveStream')].filter(Boolean).join(' / ');
  } else {
    badgeText = codecName(t);
    fmtLine = [t.sampleRate ? fmtRate(t.sampleRate) : '', t.bits ? `${t.bits}-bit` : t.bitrate ? `${t.bitrate} kbps` : ''].filter(Boolean).join(' / ');
  }
  badge.textContent = badgeText || '—';
  badge.className = `fmt-badge${isChip ? ' chip' : mod ? ' module' : stream ? ' live' : t && t.lossless ? ' lossless' : ''}`;
  $('#npPatternLink').classList.toggle('hidden', !mod);
  $('#npFmtLine').textContent = fmtLine;

  const ch = (n) => (n === 1 ? T('ch.mono') : n === 2 ? T('ch.stereo') : n ? T('fmt.channels', { n }) : '—');
  // the file: its size and the folder it is in
  const fileRows = () => {
    const folder = trackFolder(t);
    return [[T('tech.size'), fmtBytes(trackSize(t)) || '—'], [T('tech.folder'), folder ? `/${folder}/` : '—']];
  };
  const rows = isChip
    ? [
        [T('tech.format'), ci.format || t.codec || codecName(t)],
        [T('tech.system'), ci.system || '—'],
        [T('tech.chip'), ci.chip || '—'],
        [T('tech.subsong'), cm ? `${cm.sub + 1} / ${cm.subs}` : '—'],
        [T('tech.author'), t.artist || ci.artist || '—'],
        [T('tech.length'), cm ? (cm.known ? fmtTime(cm.duration) : T('tech.limit', { time: fmtTime(cm.duration) })) : t.duration ? fmtTime(t.duration) : '—'],
        ...fileRows()
      ]
    : mod
    ? [
        [T('tech.format'), t.codec || codecName(t)],
        [T('tech.channels'), t.channels ? String(t.channels) : '—'],
        [T('tech.patterns'), mm ? String(mm.patternRows.length) : '—'],
        [T('tech.orders'), mm ? String(mm.orders.length) : '—'],
        [T('tech.tracker'), (mm && mm.tracker) || t.tracker || '—'],
        [T('tech.length'), t.duration ? fmtTime(t.duration) : '—'],
        ...fileRows()
      ]
    : stream
    ? [
        [T('tech.format'), badgeText || '—'],
        [T('tech.bitrate'), currentStation?.bitrate || t?.bitrate ? `${currentStation?.bitrate || t.bitrate} kbps` : '—'],
        [T('tech.length'), T('tech.live')],
        [T('tech.source'), (() => { try { return new URL(currentStation ? currentStation.url : t.src).hostname; } catch { return '—'; } })()],
        [T('tech.output'), viz.ctx ? fmtRate(viz.ctx.sampleRate) : '—'],
        [T('tech.analysis'), T(corsFallback ? 'tech.unavailable' : 'tech.active')]
      ]
    : t.type === 'recording'
    ? [
        [T('tech.length'), t.duration ? fmtTime(t.duration) : '—'],
        [T('tech.source'), (() => { try { return new URL(t.src).hostname; } catch { return '—'; } })()],
        [T('tech.output'), viz.ctx ? fmtRate(viz.ctx.sampleRate) : '—']
      ]
    : [
        [T('tech.sampleRate'), t.sampleRate ? fmtRate(t.sampleRate) : '—'],
        [T('tech.bitDepth'), t.bits ? `${t.bits}-bit` : '—'],
        [T('tech.bitrate'), t.bitrate ? `${t.bitrate} kbps` : '—'],
        [T('tech.format'), t.container || t.codec || '—'],
        [T('tech.length'), t.duration ? fmtTime(t.duration) : '—'],
        [T('tech.channels'), ch(t.channels)],
        ...fileRows()
      ];
  $('#npTech').innerHTML = rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd title="${esc(v)}">${esc(v)}</dd></div>`).join('');
  renderSignalPath();
  renderUpNext();
}

function renderSignalPath() {
  const t = currentTrack();
  if (!t && !currentStation) return;
  const stream = isStreamSource();
  const outRate = viz.ctx ? viz.ctx.sampleRate : null;
  if (t && t.type === 'chip') {
    const cm = media === chip ? chip.meta : null;
    const ci = (cm && cm.info) || {};
    const steps = [
      { name: T('sp.source'), desc: [codecName(t), ci.system].filter(Boolean).join(' · '), sub: ci.chip || '' },
      { name: T('sp.emulator'), desc: `${t.engine === 'sidplayfp' && ci.emulation ? `libsidplayfp 3.1.2 · ${ci.emulation}` : ENGINE_LIBS[t.engine] || t.engine} · WebAssembly`, sub: T('sp.worker') },
      { name: T('sp.volume'), desc: volumeDesc(), sub: cm && !cm.known ? T('sp.noLength', { time: fmtTime(cm.duration) }) : '' },
      fxStep(),
      { name: T('sp.output'), desc: outputDesc(outRate), sub: T('sp.direct') }
    ].filter(Boolean);
    $('#signalPath').innerHTML = steps
      .map((x) => `<li><div class="sp-name">${esc(x.name)}</div><div class="sp-desc">${esc(x.desc)}</div>${x.sub ? `<div class="sp-sub">${esc(x.sub)}</div>` : ''}</li>`)
      .join('');
    $('#signalPill').textContent = T('pill.emulation');
    return;
  }
  if (t && t.type === 'module') {
    const mm = media === tracker ? tracker.meta : null;
    const steps = [
      { name: T('sp.source'), desc: `${codecName(t)} · ${T('fmt.channels', { n: t.channels || 0 })}`, sub: t.samples ? T('sp.namedSamples', { n: t.samples }) : '' },
      { name: T('sp.player'), desc: `${engineLabel(mm)} · WebAssembly`, sub: !mm || mm.engine === 'openmpt' ? T('sp.amiga', { pct: state.settings.modStereo }) : `${T('ep.stereo')} ${state.settings.modStereo} %` },
      { name: T('sp.volume'), desc: volumeDesc(), sub: state.settings.fade ? T('sp.fade') : '' },
      fxStep(),
      { name: T('sp.output'), desc: outputDesc(outRate), sub: T('sp.direct') }
    ].filter(Boolean);
    $('#signalPath').innerHTML = steps
      .map((x) => `<li><div class="sp-name">${esc(x.name)}</div><div class="sp-desc">${esc(x.desc)}</div>${x.sub ? `<div class="sp-sub">${esc(x.sub)}</div>` : ''}</li>`)
      .join('');
    $('#signalPill').textContent = T('pill.tracker');
    return;
  }
  const srcRate = !stream && t ? t.sampleRate : null;
  const fmt = $('#npBadge').textContent;
  const steps = [];
  steps.push({
    name: T('sp.source'),
    desc: stream || t.type === 'recording'
      ? `${fmt} · ${T('sp.internetStream')}`
      : `${fmt} · ${T(t.channels === 1 ? 'ch.mono' : 'ch.stereo')}`,
    sub: stream ? (currentStation ? currentStation.name : 'HTTP') : [srcRate ? fmtRate(srcRate) : '', t.bits ? `${t.bits}-bit` : ''].filter(Boolean).join(' · ')
  });
  steps.push({ name: T('sp.decoder'), desc: hls ? 'HLS (hls.js) → Chromium' : 'Chromium / FFmpeg', sub: T('sp.float') });
  steps.push({
    name: T('sp.volume'),
    desc: volumeDesc(),
    sub: state.settings.fade ? T('sp.fade') : ''
  });
  if (fxStep()) steps.push(fxStep());
  steps.push({
    name: T('sp.output'),
    desc: outputDesc(outRate),
    sub: srcRate && outRate ? (srcRate === outRate ? T('sp.noResample') : T('sp.resampled', { rate: fmtRate(srcRate) })) : ''
  });
  $('#signalPath').innerHTML = steps
    .map((s) => `<li><div class="sp-name">${esc(s.name)}</div><div class="sp-desc">${esc(s.desc)}</div>${s.sub ? `<div class="sp-sub">${esc(s.sub)}</div>` : ''}</li>`)
    .join('');
  $('#signalPill').textContent = T(stream ? 'pill.stream' : t && t.lossless ? 'pill.lossless' : 'pill.lossy');
}

// Built-in plugins in the signal path: their chain, or why it does not apply to this source
function fxStep() {
  if (!FX.hasActive()) return null;
  return { name: T('sp.fx'), desc: FX.describe(), sub: FX.appliesNow() ? '' : T('sp.fxNA') };
}

function volumeDesc() {
  return state.muted ? T('sp.muted') : T('sp.software', { pct: Math.round(state.volume * 100) });
}

function outputDesc(outRate) {
  return `${T('sp.device')}${outRate ? ` · ${fmtRate(outRate)}` : ''}`;
}

// Engines report some errors as fixed texts; show them in the UI language
function translateEngineError(detail) {
  if (!detail) return '';
  if (/^RSID/.test(detail)) return T('err.rsidRom');
  if (/^Unsupported file/i.test(detail)) return T('err.unsupported');
  if (/supported tracker module/i.test(detail)) return T('err.badModule');
  if (/cannot be opened/i.test(detail)) return T('err.openFailed');
  if (/subsong cannot be started/i.test(detail)) return T('err.subsong');
  if (/^Invalid engine|Player error/i.test(detail)) return T('err.engine');
  return '';
}

function renderSubsongs(cm) {
  const box = $('#npSubsongs');
  const show = !!(cm && cm.subs > 1);
  box.classList.toggle('hidden', !show);
  if (!show) return;
  const names = (cm.info && cm.info.subsongNames) || [];
  const name = names[cm.sub] ? ` · ${names[cm.sub]}` : '';
  $('#npSubLabel').textContent = `${T('sub.label', { n: cm.sub + 1, total: cm.subs })}${name}`;
}

// Subsong buttons in the player bar: only for files with more than one subsong
function updateSubsongControls() {
  const cm = media === chip && chip.loaded ? chip.meta : null;
  const show = !!(cm && cm.subs > 1);
  $('#btnSubPrev').classList.toggle('hidden', !show);
  $('#btnSubNext').classList.toggle('hidden', !show);
  $('#subCount').textContent = show ? `${cm.sub + 1}/${cm.subs}` : '';
  extPlugins.syncTrack();
  if (show) {
    const label = T('sub.label', { n: cm.sub + 1, total: cm.subs });
    $('#btnSubPrev').title = `${T('tip.prevSub')} · ${label}`;
    $('#btnSubNext').title = `${T('tip.nextSub')} · ${label}`;
  }
}

function changeSubsong(delta) {
  if (media !== chip || !chip.meta || chip.meta.subs < 2) return false;
  chip.setSubsong(chip.meta.sub + delta);
  return true;
}

let upNextIds = [];
function renderUpNext() {
  orbit.queue();
  const list = $('#upNext');
  upNextIds = upcomingIds().slice(0, 12);
  if (!upNextIds.length) {
    list.innerHTML = `<li class="upnext-empty">${T(state.playlist.length ? 'up.end' : 'up.empty')}</li>`;
    return;
  }
  const byId = new Map(state.playlist.map((t) => [t.id, t]));
  list.innerHTML = upNextIds
    .map((id) => {
      const t = byId.get(id);
      const dur = t.type === 'stream' ? T('time.live') : t.duration ? fmtTime(t.duration) : '';
      return `<li data-id="${esc(id)}" title="${esc(T('tip.dblPlay'))}">
        <div class="ellip"><div class="un-title ellip">${esc(t.title)}</div><div class="un-artist ellip">${esc(t.artist || '—')}</div></div>
        <span class="un-dur">${dur}</span>
        <button class="un-rm" data-remove="${esc(id)}" title="Odebrat"><svg><use href="#i-x"/></svg></button>
      </li>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// Rendering – playlist
// ---------------------------------------------------------------------------
function trackMatches(t, f) {
  if (!f) return true;
  return [t.title, t.artist, t.album, t.path, t.src].some((v) => v && v.toLowerCase().includes(f));
}

function rowHtml(t, i) {
  const playing = t.id === state.currentId;
  const num = playing && !media.paused ? '<span class="eq"><i></i><i></i><i></i></span>' : String(i + 1);
  const dur = t.type === 'stream' ? '<span class="tag live">LIVE</span>' : t.duration ? fmtTime(t.duration) : '–';
  const sub = t.type === 'stream'
    ? t.artist || T('pill.stream')
    : t.type === 'recording'
    ? t.info || t.artist
    : t.type === 'remote'
    ? [t.artist, t.info].filter(Boolean).join(' · ')
    : t.type === 'module' || t.type === 'chip'
    ? [t.artist || fileNameOf(t), trackTechShort(t)].filter(Boolean).join(' · ')
    : [t.artist || T('info.unknownArtist'), trackTechShort(t)].filter(Boolean).join(' · ');
  // Downloaded songs from an online playlist still show where they come from (rank, votes…)
  const subLine = t.curated && t.type !== 'remote' && t.info ? `${sub} · ${t.info}` : sub;
  return `
    <span class="r-num">${num}</span><span class="r-chk"><svg><use href="#i-check"/></svg></span>
    ${thumbHtml(t)}
    <div class="r-main">
      <div class="r-title">${t.type === 'stream' ? '<span class="tag">WEB</span>' : t.type === 'remote' ? `<span class="tag" title="${esc(T('pl.remoteTip'))}">☁</span>` : ''}<span class="ellip">${esc(t.title)}</span></div>
      <div class="r-sub">${esc(subLine)}</div>
    </div>
    <span class="r-album">${esc(t.album)}</span>
    <span class="r-dur">${dur}</span>
    <button class="r-rm" data-remove="${esc(t.id)}" title="Odebrat"><svg><use href="#i-x"/></svg></button>`;
}

function rowClass(t) {
  return [
    'row',
    t.id === state.currentId ? 'playing' : '',
    state.selected.has(t.id) ? 'selected' : '',
    t.error ? 'error' : ''
  ].join(' ');
}

// The playlist's rows by track id (looking a row up in a long list is then instant)
const rowEls = new Map();
const rowOf = (id) => {
  const row = rowEls.get(id);
  return row && row.isConnected ? row : null;
};

// The playlist keeps its place: through a re-render (a song played, tags read) and while
// another page is shown. WebKit (the macOS app) forgets the scroll position of a hidden
// list and can drop it when the rows are replaced, so it is kept here and put back.
let playlistScroll = 0;
const playlistShown = () => state.view === 'playlist';

function restorePlaylistScroll() {
  const wrap = $('#listWrap');
  if (playlistShown() && wrap.scrollTop !== playlistScroll) wrap.scrollTop = playlistScroll;
}

function renderPlaylist() {
  const body = $('#playlistBody');
  if (playlistShown()) playlistScroll = $('#listWrap').scrollTop;
  const f = state.filter.trim().toLowerCase();
  const frag = document.createDocumentFragment();
  thumbObserver.disconnect();
  rowEls.clear();
  state.playlist.forEach((t, i) => {
    if (!trackMatches(t, f)) return;
    const row = document.createElement('div');
    row.dataset.id = t.id;
    row.className = rowClass(t);
    row.title = t.path || t.src;
    row.setAttribute('role', 'option');
    row.innerHTML = safeRowHtml(t, i);
    if (t.type === 'local' && !thumbCache.has(t.id)) thumbObserver.observe(row);
    rowEls.set(t.id, row);
    frag.appendChild(row);
  });
  body.replaceChildren(frag);
  restorePlaylistScroll();
  body.classList.toggle('selecting', state.selecting);
  const empty = state.playlist.length === 0;
  $('#playlistEmpty').classList.toggle('show', empty);
  renderSummary();
  renderSelection();
  renderUpNext();
  renderPlaylistPicker();
  restorePlaylistScroll();
}

// One odd entry must not break the whole list (and with it playback): it gets a plain row
function safeRowHtml(t, i) {
  try {
    return rowHtml(t, i);
  } catch (err) {
    console.error('playlist row', err);
    return `<span class="r-title">${esc(String(t.title || t.path || t.src || '?'))}</span>`;
  }
}

function updateRow(t) {
  const row = rowOf(t.id);
  if (!row) return;
  row.innerHTML = safeRowHtml(t, state.playlist.indexOf(t));
  row.className = rowClass(t);
}

function renderSummary() {
  const n = state.playlist.length;
  $('#playlistCount').textContent = n;
  let text = T('pl.none');
  if (n) {
    const total = state.playlist.reduce((s, t) => s + (t.duration || 0), 0);
    const streams = state.playlist.filter((t) => t.type === 'stream').length;
    const parts = [T('pl.items', { n })];
    if (total) parts.push(fmtTime(total));
    if (streams) parts.push(T('pl.streams', { n: streams }));
    text = parts.join(' · ');
  }
  $('#playlistSummary').textContent = text;
  $('#setPlaylistInfo').textContent = text;
}

function renderSelection() {
  const n = state.selected.size;
  document.querySelectorAll('#playlistBody .row').forEach((row) => {
    row.classList.toggle('selected', state.selected.has(row.dataset.id));
  });
  $('#playlistBody').classList.toggle('selecting', state.selecting);
  $('#btnSelectMode').classList.toggle('on', state.selecting);
  const show = n > 0 && (state.selecting || n > 1);
  $('#actionBar').classList.toggle('hidden', !show);
  $('#abCount').textContent = T('sel.count', { n });
}

// A letter typed in a list (Archives, Playlist, Radio) goes to the first item starting with it;
// letters typed quickly one after another (within TYPE_JUMP_MS) to the first starting with
// all of them; the same letter again to the next item with it. Accents and leading signs
// ("[", "#", quotes) are left out. In the playlist the item gets selected (Enter plays it), in
// Archives and Radio marked (Enter opens or plays it, as a click).
const TYPE_JUMP_MS = 900;
const typeJump = {
  typed: '',
  at: 0,
  cur: null,
  norm: (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^[^\p{L}\p{N}]+/u, ''),
  // the list of the screen shown: [{ el, label, id? }]
  items() {
    if (state.view === 'playlist') {
      return [...document.querySelectorAll('#playlistBody .row')].map((el) => ({ el, id: el.dataset.id, label: (el.querySelector('.r-title .ellip') || el.querySelector('.r-title') || el).textContent }));
    }
    if (state.view === 'archives') {
      return [...document.querySelectorAll('#arEntries .ar-row[data-i]')].map((el) => ({ el, label: (el.querySelector('.ar-name') || el).textContent }));
    }
    if (state.view === 'radio') {
      return [...document.querySelectorAll('#view-radio .rl-item[data-radio]')].map((el) => ({ el, label: (el.querySelector('.rl-name') || el).textContent }));
    }
    return null;
  },
  key(e) {
    if (e.key.length !== 1 || !/\p{L}/u.test(e.key)) return false;
    const list = this.items();
    if (!list || !list.length) return false;
    const ch = this.norm(e.key);
    const now = performance.now();
    this.typed = now - this.at < TYPE_JUMP_MS ? this.typed + ch : ch;
    this.at = now;
    const labels = list.map((x) => this.norm(x.label));
    const at = this.cur ? list.findIndex((x) => x.el === this.cur) : -1;
    let hit = -1;
    if ([...this.typed].every((c) => c === ch)) {
      // one letter (again and again): the next item with it after the marked one
      for (let k = 1; k <= list.length && hit < 0; k++) {
        const i = (at + k) % list.length;
        if (labels[i].startsWith(ch)) hit = i;
      }
    } else {
      hit = labels.findIndex((l) => l.startsWith(this.typed));
    }
    if (hit < 0) return true; // nothing starts so: the letter is still taken (no shortcut)
    this.mark(list[hit]);
    return true;
  },
  mark(item) {
    document.querySelectorAll('.kbd-cur').forEach((el) => el.classList.remove('kbd-cur'));
    this.cur = item.el;
    if (item.id) {
      state.selected.clear();
      state.selected.add(item.id);
      state.anchorId = item.id;
      renderSelection();
    } else {
      item.el.classList.add('kbd-cur');
    }
    item.el.scrollIntoView({ block: 'nearest' });
  },
  // Enter in Archives / Radio on the marked row: as a click on it
  enter() {
    if (state.view !== 'archives' && state.view !== 'radio') return false;
    const el = this.cur;
    if (!el || !el.isConnected || !el.classList.contains('kbd-cur')) return false;
    el.click();
    return true;
  }
};

function visibleIds() {
  return [...document.querySelectorAll('#playlistBody .row')].map((r) => r.dataset.id);
}

function selectRow(id, e) {
  const multi = state.selecting || e.metaKey || e.ctrlKey;
  if (e.shiftKey && state.anchorId) {
    const ids = visibleIds();
    const a = ids.indexOf(state.anchorId);
    const b = ids.indexOf(id);
    if (a >= 0 && b >= 0) {
      if (!multi) state.selected.clear();
      ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => state.selected.add(x));
    }
  } else if (multi) {
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    state.anchorId = id;
  } else {
    state.selected.clear();
    state.selected.add(id);
    state.anchorId = id;
  }
  renderSelection();
}

// Move songs (in their playlist order) before or after another song
function moveTracks(ids, targetId, after) {
  const set = new Set(ids);
  if (set.has(targetId)) return;
  const moving = state.playlist.filter((t) => set.has(t.id));
  const rest = state.playlist.filter((t) => !set.has(t.id));
  const at = rest.findIndex((t) => t.id === targetId);
  if (!moving.length || at < 0) return;
  rest.splice(after ? at + 1 : at, 0, ...moving);
  if (rest.every((t, i) => t === state.playlist[i])) return;
  state.playlist = rest;
  renderPlaylist();
  scheduleSave();
}

// Alt+↑ / Alt+↓: the selected songs (or the playing one) one place up or down
function nudgeTracks(dir) {
  const ids = state.selected.size ? selectedInOrder() : state.currentId ? [state.currentId] : [];
  if (!ids.length) return;
  const set = new Set(ids);
  const list = state.playlist;
  const idx = ids.map((id) => list.findIndex((t) => t.id === id));
  const edge = dir < 0 ? Math.min(...idx) : Math.max(...idx);
  const neighbour = list[edge + dir];
  if (!neighbour || set.has(neighbour.id)) return;
  moveTracks(ids, neighbour.id, dir > 0);
  const row = rowOf(ids[dir < 0 ? 0 : ids.length - 1]);
  if (row) row.scrollIntoView({ block: 'nearest' });
}

function selectedInOrder() {
  return state.playlist.filter((t) => state.selected.has(t.id)).map((t) => t.id);
}

function exitSelecting() {
  state.selecting = false;
  state.selected.clear();
  renderSelection();
}

// ---------------------------------------------------------------------------
// Radio screen: several demoscene / game music radios (providers in src/radio)
// ---------------------------------------------------------------------------
let radios = [];
const radioInfo = new Map(); // "radioId:channelId" -> info from the provider
let radioTimer = null;
let radioTab = 'upcoming';
const rkey = (id, ch) => `${id}:${ch}`;

function radioById(id) {
  return radios.find((r) => r.id === id) || null;
}

function channelOf(radio, chId) {
  return radio ? radio.channels.find((c) => c.id === chId) || radio.channels[0] : null;
}

// The radio the user is looking at on the Radio screen
function selectedRadio() {
  const sel = state.settings.radio || {};
  const radio = radioById(sel.id) || radios[0] || null;
  const ch = channelOf(radio, sel.ch);
  return radio && ch ? { radio, ch } : null;
}

// The stream (quality) last chosen or played on a radio's channel, if it still has it
function lastStream(radio, ch) {
  const id = (state.settings.radioStreams || {})[rkey(radio.id, ch.id)];
  return ch.streams.some((s) => s.id === id) ? id : ch.streams[0] ? ch.streams[0].id : '';
}

function keepStream(radioId, chId, streamId) {
  if (!radioId || !chId || !streamId) return;
  const all = state.settings.radioStreams || (state.settings.radioStreams = {});
  if (all[rkey(radioId, chId)] === streamId) return;
  all[rkey(radioId, chId)] = streamId;
  scheduleSave();
}

function stationFor(radio, ch, streamId) {
  const stream = ch.streams.find((s) => s.id === streamId) || ch.streams[0];
  if (!stream) return null;
  return {
    uuid: `${radio.id}:${ch.id}:${stream.id}`,
    radioId: radio.id,
    channelId: ch.id,
    streamId: stream.id,
    name: radio.channels.length > 1 ? `${radio.short} – ${ch.name}` : radio.name,
    url: stream.url,
    codec: stream.codec,
    bitrate: stream.bitrate,
    favicon: radio.logo,
    quality: stream.label
  };
}

// Which radio is currently playing (direct or as a playlist entry)?
function playingRadio() {
  if (currentStation && currentStation.radioId) return { radioId: currentStation.radioId, channelId: currentStation.channelId };
  const t = currentTrack();
  if (!t || t.type !== 'stream') return null;
  if (t.radioId) return { radioId: t.radioId, channelId: t.channelId };
  if (/^scenesat/.test(t.stationUuid || '') || /streams\.scenesat\.com/i.test(t.src)) return { radioId: 'scenesat', channelId: 'main' };
  return null;
}

function playingRadioInfo() {
  const pr = playingRadio();
  return pr ? radioInfo.get(rkey(pr.radioId, pr.channelId)) || null : null;
}

function stationToTrack(s) {
  const radio = radioById(s.radioId);
  return {
    ...makeStreamTrack(s.url, s.name, {
      artist: radio ? radio.name : T('info.internetRadio'),
      favicon: s.favicon,
      stationUuid: s.uuid,
      codec: s.codec,
      bitrate: s.bitrate
    }),
    radioId: s.radioId,
    channelId: s.channelId
  };
}

// The most used first, on the screens and in the car: the radios and their channels by the time
// listened, the archives by the songs played from them; what was never played keeps its place
// after them. Not while a radio plays: Next goes through the channels in this order, and a list
// does not move under the finger.
function sortRadios() {
  if (playingRadio() && !media.paused) return;
  const sec = (r, c) => (state.radioStats[rkey(r.id, c.id)] || {}).sec || 0;
  const all = (r) => r.channels.reduce((n, c) => n + sec(r, c), 0);
  radios = radios
    .map((r) => ({ ...r, channels: [...r.channels].sort((a, b) => sec(r, b) - sec(r, a)) }))
    .sort((a, b) => all(b) - all(a));
}

function sortArchives(list) {
  const plays = {};
  for (const e of Object.values(state.stats)) {
    if (!e || !e.t) continue;
    const id = statsView.sourceOf(e.t);
    plays[id] = (plays[id] || 0) + (e.n || 0);
  }
  return [...(list || [])].sort((a, b) => (plays[b.id] || 0) - (plays[a.id] || 0));
}

async function loadRadios() {
  radios = await api.radioList();
  sortRadios();
  carLibrary.sync();
  renderRadioView();
  refreshRadios();
}

// A radio song's artist line: the artist and album, without an album that only repeats the station's name
function radioArtist(now, radio) {
  const names = radio ? [radio.name, radio.short].filter(Boolean).map((n) => String(n).toLowerCase()) : [];
  const album = now.album && !names.includes(String(now.album).toLowerCase()) ? now.album : '';
  return uniqJoin([now.artist, album]);
}

// "Game · Game" -> "Game" (some radios put the game name in both fields)
function uniqJoin(parts) {
  const out = [];
  for (const p of parts) if (p && !out.some((q) => q.toLowerCase() === String(p).toLowerCase())) out.push(p);
  return out.join(' · ');
}

// Provider taglines are English; use a translation when there is one
function radioTagline(r) {
  const key = `radio.tag.${r.id}`;
  const v = T(key);
  return v === key ? r.tagline : v;
}

function songLine(x) {
  if (!x) return '–';
  return [x.artist, x.title].filter(Boolean).join(' – ') || '–';
}

function clockTime(sec) {
  if (!sec) return '';
  return new Date(sec * 1000).toLocaleTimeString(I18N.lang, { hour: '2-digit', minute: '2-digit' });
}

function renderRadioList() {
  const box = $('#radioList');
  if (!radios.length) {
    box.innerHTML = `<div class="muted tiny rl-empty">${esc(T('radio.loadingStations'))}</div>`;
    return;
  }
  const sel = selectedRadio();
  const pr = playingRadio();
  box.innerHTML = radios
    .map((r) => {
      const ch = sel && sel.radio.id === r.id ? sel.ch : r.channels[0];
      const inf = radioInfo.get(rkey(r.id, ch.id));
      const line = inf && inf.ok && inf.now ? songLine(inf.now) : radioTagline(r);
      const logo = r.logo
        ? `<span class="rl-logo" style="background-image:url('${esc(r.logo)}')"></span>`
        : `<span class="rl-logo txt" style="--h:${hashHue(r.id)}">${esc(initials(r.short))}</span>`;
      const playing = pr && pr.radioId === r.id && !media.paused;
      const playTip = playing ? T('radio.stop') : `${T('radio.listen')}: ${r.name}`;
      return `<div class="rl-item${sel && sel.radio.id === r.id ? ' active' : ''}" data-radio="${esc(r.id)}" title="${esc(r.name)}" role="button" tabindex="0">
        ${logo}
        <span class="rl-text"><span class="rl-name">${esc(r.short)}${playing ? '<span class="live-dot"></span>' : ''}</span><span class="rl-line">${esc(line || '')}</span></span>
        <button type="button" class="rl-play${playing ? ' on' : ''}" data-play-radio="${esc(r.id)}" title="${esc(playTip)}" aria-label="${esc(playTip)}"><svg class="f"><use href="#${playing ? 'i-pause' : 'i-play'}"/></svg></button>
      </div>`;
    })
    .join('');
}

let radioSongs = []; // the songs the radio list shows (songMenu)
function renderRadioDetail() {
  const sel = selectedRadio();
  if (!sel) return;
  const { radio, ch } = sel;
  const inf = radioInfo.get(rkey(radio.id, ch.id));
  setBg($('#rdLogo'), radio.logo);
  $('#rdName').textContent = radio.name;
  $('#rdTag').textContent = radioTagline(radio);
  $('#rdHome').href = radio.homepage || '#';
  $('#rdHome').classList.toggle('hidden', !radio.homepage);

  // channels (e.g. Rainwave stations)
  const chBox = $('#rdChannels');
  chBox.classList.toggle('hidden', radio.channels.length < 2);
  chBox.innerHTML = radio.channels
    .map((c) => `<button class="chip${c.id === ch.id ? ' active' : ''}" data-ch="${esc(c.id)}">${esc(c.name)}</button>`)
    .join('');

  // streams
  const selStream = (state.settings.radio && state.settings.radio.stream) || '';
  $('#rdStream').innerHTML = ch.streams
    .map((s) => `<option value="${esc(s.id)}"${s.id === selStream ? ' selected' : ''}>${esc(s.label || `${s.codec} ${s.bitrate || ''}`)}</option>`)
    .join('');
  const pr = playingRadio();
  const isThis = pr && pr.radioId === radio.id && pr.channelId === ch.id;
  const playingNow = isThis && !media.paused;
  $('#rdPlay').querySelector('use').setAttribute('href', playingNow ? '#i-pause' : '#i-play');
  $('#rdPlayLabel').textContent = T(playingNow ? 'radio.stop' : 'radio.listen');

  // now playing
  const now = inf && inf.ok ? inf.now : null;
  $('#rLabel').textContent = inf && inf.ok && inf.live && inf.live.show
    ? `${T('radio.live')} · ${inf.live.show}${inf.live.dj ? ` (${inf.live.dj})` : ''}`
    : T('radio.nowPlaying');
  // Loading only until the first answer: a radio that tells nothing about its songs says so
  $('#rTitle').textContent = now && now.title ? now.title : inf ? T('radio.noInfo') : T('radio.loading');
  $('#rArtist').textContent = now ? radioArtist(now, radio) : '';
  $('#rReq').textContent = now && now.requestedBy ? T('radio.requestedBy', { name: now.requestedBy }) : '';
  const listeners = inf && inf.ok ? (inf.listeners ?? (now && now.listeners)) : null;
  $('#rListeners').textContent = listeners != null ? T('radio.listeners', { n: listeners }) : '';
  setBg($('#rArt'), now && isFluke73(now.artist, now.title) ? FLUKE73_ART : (now && now.artwork) || radio.logo || '');
  tickRadio();

  // tabs and lists
  const hasReq = radio.hasRequests && inf && inf.ok && Array.isArray(inf.requests);
  $('#rdReqTab').classList.toggle('hidden', !radio.hasRequests);
  if (radioTab === 'requests' && !radio.hasRequests) radioTab = 'upcoming';
  const lists = {
    upcoming: (inf && inf.ok && inf.upcoming) || [],
    history: (inf && inf.ok && inf.history) || [],
    requests: (hasReq && inf.requests) || []
  };
  const count = (n) => (n ? ` ${n}` : '');
  $('#rdNUp').textContent = count(lists.upcoming.length);
  $('#rdNHist').textContent = count(lists.history.length);
  $('#rdNReq').textContent = count(lists.requests.length);
  $$('#rdTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.rtab === radioTab));
  const items = lists[radioTab];
  radioSongs = items.slice(0, 30);
  $('#rdSongs').innerHTML = items.length
    ? items
        .slice(0, 30)
        .map((x, i) => {
          const time = radioTab === 'history' ? clockTime(x.started) : x.eta ? clockTime(x.eta) : String(i + 1);
          return `<li data-i="${i}">
            <span class="rs-time mono">${esc(time)}</span>
            <span class="rs-main"><span class="rs-title ellip">${esc(x.title || '–')}</span><span class="rs-artist ellip">${esc(uniqJoin([x.artist, x.album]))}</span></span>
            ${x.requestedBy ? `<span class="rs-req ellip" title="${esc(T('radio.requestedBy', { name: x.requestedBy }))}">↳ ${esc(x.requestedBy)}</span>` : '<span></span>'}
            <span class="rs-dur mono">${x.duration ? fmtTime(x.duration) : ''}</span>
          </li>`;
        })
        .join('')
    : `<li class="rs-empty">${esc(T(inf && !inf.ok ? 'radio.noInfo' : radioTab === 'requests' && radio.hasRequests && !hasReq ? 'radio.noRequestList' : 'radio.emptyList'))}</li>`;
  $('#rdStatus').textContent = inf && inf.ok && inf.fetchedAt ? T('radio.updated', { time: clockTime(inf.fetchedAt) }) : '';
}

function renderRadioView() {
  renderRadioList();
  simpleMode.renderRadios();
  renderRadioDetail();
}

function tickRadio() {
  const sel = selectedRadio();
  const inf = sel ? radioInfo.get(rkey(sel.radio.id, sel.ch.id)) : null;
  const now = inf && inf.ok ? inf.now : null;
  const serverNow = Date.now() / 1000 - ((inf && inf.clientOffset) || 0);
  const endsAt = now && now.extra && (now.extra.endsAt || now.extra.ends);
  if (now && (!now.started || !now.duration) && endsAt) {
    // Only the remaining time is known (e.g. RPGamers): show a countdown
    $('#rProgress').style.width = '0';
    $('#rTime').textContent = T('radio.remaining', { time: fmtTime(Math.max(0, endsAt - serverNow)) });
    return;
  }
  if (now && now.started && !now.duration) {
    // Only the start is known (e.g. Radio PARALAX): show how long the song has been playing
    $('#rProgress').style.width = '0';
    $('#rTime').textContent = fmtTime(Math.max(0, serverNow - now.started));
    return;
  }
  if (!now || !now.started || !now.duration) {
    $('#rProgress').style.width = '0';
    $('#rTime').textContent = '';
    return;
  }
  const elapsed = Math.min(now.duration, Math.max(0, serverNow - now.started));
  $('#rProgress').style.width = `${(elapsed / now.duration) * 100}%`;
  $('#rTime').textContent = `${fmtTime(elapsed)} / ${fmtTime(now.duration)}`;
}

// Poll the providers: the selected radio while the Radio screen is open, all
// radios for the list, and always the radio that is playing.
async function refreshRadios() {
  clearTimeout(radioTimer);
  const keys = new Map();
  const pr = playingRadio();
  if (pr) keys.set(rkey(pr.radioId, pr.channelId), pr);
  if (state.view === 'radio' || state.view === 'home') {
    const sel = state.view === 'radio' ? selectedRadio() : null;
    for (const r of state.view === 'radio' ? radios : radios.slice(0, SIMPLE_RADIOS)) {
      const ch = sel && sel.radio.id === r.id ? sel.ch : r.channels[0];
      keys.set(rkey(r.id, ch.id), { radioId: r.id, channelId: ch.id });
    }
  }
  await Promise.all(
    [...keys.values()].map(async ({ radioId, channelId }) => {
      const r = await api.radioInfo(radioId, channelId);
      if (r && r.ok) r.clientOffset = Date.now() / 1000 - (r.serverTime || Date.now() / 1000);
      const old = radioInfo.get(rkey(radioId, channelId));
      if (r && (r.ok || !old || !old.ok)) radioInfo.set(rkey(radioId, channelId), r);
    })
  );
  if (state.view === 'radio' || state.view === 'home') renderRadioView();
  if (pr) updateNowPlaying();
  // Next poll: 15 s, or right after the current song of the playing radio ends
  let delay = 15000;
  const inf = playingRadioInfo();
  if (inf && inf.ok && inf.now) {
    const n = inf.now;
    const endsAt = n.started && n.duration ? n.started + n.duration : n.extra && (n.extra.endsAt || n.extra.ends);
    if (endsAt) {
      const end = (endsAt - (Date.now() / 1000 - (inf.clientOffset || 0))) * 1000 + 2000;
      if (end > 1500) delay = Math.min(delay, end);
    }
  }
  radioTimer = setTimeout(refreshRadios, keys.size ? delay : 30000);
}

// Next / Previous while a radio of the Radio screen plays: the next or previous channel, in the
// screen's order (each radio's channels, then the next radio's), round the end; the Radio
// screen shows it. False when no such radio plays (the playlist's own Next goes on).
// The channel Next / Previous goes to from the radio that plays: { radio, ch, stream, st } or null
function stationStep(dir) {
  const cs = currentStation;
  if (!cs || !cs.radioId || !radios.length) return null;
  const all = radios.flatMap((r) => r.channels.map((ch) => ({ radio: r, ch })));
  if (all.length < 2) return null;
  const at = all.findIndex((x) => x.radio.id === cs.radioId && x.ch.id === cs.channelId);
  const { radio, ch } = all[(Math.max(at, 0) + dir + all.length) % all.length];
  const stream = lastStream(radio, ch);
  const st = stationFor(radio, ch, stream);
  return st ? { radio, ch, stream, st } : null;
}

function stepStation(dir) {
  const to = stationStep(dir);
  if (!to) return false;
  const { radio, ch, stream, st } = to;
  state.settings.radio = { id: radio.id, ch: ch.id, stream };
  scheduleSave();
  playStation(st);
  return true;
}

function selectRadio(id, ch) {
  const radio = radioById(id);
  if (!radio) return;
  const c = channelOf(radio, ch);
  state.settings.radio = { id: radio.id, ch: c.id, stream: lastStream(radio, c) };
  scheduleSave();
  renderRadioView();
  refreshRadios();
}

// The play button of a station in the list: plays it at once (its channel and stream as last
// chosen, else the first) and opens it, so its detail shows what plays; pauses it when it plays
function toggleRadioFromList(id) {
  const radio = radioById(id);
  if (!radio) return;
  const pr = playingRadio();
  if (pr && pr.radioId === id && !media.paused) {
    pausePlayback();
    return;
  }
  const saved = state.settings.radio && state.settings.radio.id === id ? state.settings.radio : null;
  const ch = channelOf(radio, saved ? saved.ch : pr && pr.radioId === id ? pr.channelId : undefined);
  const stream = saved && saved.ch === ch.id ? saved.stream : lastStream(radio, ch);
  const st = stationFor(radio, ch, stream);
  if (!st) return;
  if (!saved || saved.ch !== ch.id) {
    state.settings.radio = { id: radio.id, ch: ch.id, stream };
    scheduleSave();
    renderRadioView();
    refreshRadios();
  }
  playStation(st);
}

function toggleSelectedRadio() {
  const sel = selectedRadio();
  if (!sel) return;
  const pr = playingRadio();
  const isThis = pr && pr.radioId === sel.radio.id && pr.channelId === sel.ch.id;
  if (isThis && !media.paused) {
    pausePlayback();
    return;
  }
  const st = stationFor(sel.radio, sel.ch, $('#rdStream').value);
  if (st) playStation(st);
}

function bindRadio() {
  $('#radioList').addEventListener('click', (e) => {
    const play = e.target.closest('[data-play-radio]');
    if (play) {
      toggleRadioFromList(play.dataset.playRadio);
      return;
    }
    const b = e.target.closest('[data-radio]');
    if (b) selectRadio(b.dataset.radio);
  });
  // a station item is a role="button" element: Enter and Space open it
  $('#radioList').addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.target.closest('[data-play-radio]')) return;
    const b = e.target.closest('[data-radio]');
    if (!b) return;
    e.preventDefault();
    selectRadio(b.dataset.radio);
  });
  $('#rdChannels').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ch]');
    const sel = selectedRadio();
    if (b && sel) selectRadio(sel.radio.id, b.dataset.ch);
  });
  $('#rdStream').addEventListener('change', (e) => {
    const sel = selectedRadio();
    if (state.settings.radio) state.settings.radio.stream = e.target.value;
    if (sel) keepStream(sel.radio.id, sel.ch.id, e.target.value);
    scheduleSave();
    // This radio is the one on: it goes on in the quality just picked (paused, it comes
    // back in it, as play after a pause connects again)
    const cs = currentStation;
    if (sel && cs && cs.radioId === sel.radio.id && cs.channelId === sel.ch.id && cs.streamId !== e.target.value) {
      const st = stationFor(sel.radio, sel.ch, e.target.value);
      if (!st) return;
      if (!media.paused) playStation(st);
      else {
        currentStation = st;
        updateNowPlaying();
      }
    }
  });
  $('#rdPlay').addEventListener('click', toggleSelectedRadio);
  $('#rdAdd').addEventListener('click', () => {
    const sel = selectedRadio();
    const st = sel && stationFor(sel.radio, sel.ch, $('#rdStream').value);
    if (st) addTracks([stationToTrack(st)]);
  });
  $('#rdTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rtab]');
    if (!b) return;
    radioTab = b.dataset.rtab;
    renderRadioDetail();
  });
  setInterval(tickRadio, 1000);
}

// ---------------------------------------------------------------------------
// Side columns of a width of your own: the station list (Radio), the archive list (Archives)
// and the samples (Patterns) follow the window (a CSS clamp) until the handle at their edge is
// dragged; the width is kept per column, a double click on the handle goes back to automatic.
// Arrow keys move a focused handle (Shift: faster).
// ---------------------------------------------------------------------------
const COL_SPLITS = {
  radio: { layout: '#view-radio .radio-layout', prop: '--list-w', side: 'left', min: 160, max: 560 },
  archives: { layout: '#view-archives .radio-layout', prop: '--list-w', side: 'left', min: 160, max: 560 },
  pvSamples: { layout: '#view-pattern .pv-body', prop: '--side-w', side: 'right', min: 120, max: 520 }
};

const colSplits = {
  init() {
    for (const [key, c] of Object.entries(COL_SPLITS)) {
      const layout = $(c.layout);
      if (!layout) continue;
      const h = document.createElement('div');
      h.className = `col-split ${c.side}`;
      h.dataset.split = key;
      h.tabIndex = 0;
      h.setAttribute('role', 'separator');
      h.setAttribute('aria-orientation', 'vertical');
      layout.appendChild(h);
      this.bind(h, layout, key, c);
    }
    this.apply();
  },

  // the saved widths (also after settings arrive from sync)
  apply() {
    const w = state.settings.colWidths || {};
    for (const [key, c] of Object.entries(COL_SPLITS)) {
      const layout = $(c.layout);
      if (!layout) continue;
      if (w[key] > 0) layout.style.setProperty(c.prop, `${w[key]}px`);
      else layout.style.removeProperty(c.prop);
      const h = layout.querySelector('.col-split');
      if (h) h.title = T('ui.colSplit');
    }
  },

  // the column's width now, as laid out
  width(layout, c) {
    const col = c.side === 'left' ? layout.firstElementChild : layout.querySelector('.pv-samples-box');
    return col ? col.getBoundingClientRect().width : 0;
  },

  set(layout, key, c, w, save) {
    const max = Math.min(c.max, layout.getBoundingClientRect().width - 320);
    const px = Math.round(Math.max(c.min, Math.min(max, w)));
    layout.style.setProperty(c.prop, `${px}px`);
    if (save) setSetting('colWidths', { ...(state.settings.colWidths || {}), [key]: px });
  },

  bind(h, layout, key, c) {
    h.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      h.classList.add('drag');
      document.body.classList.add('col-resizing');
      const r = layout.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(layout).paddingLeft) || 0;
      const move = (ev) => {
        const w = c.side === 'left' ? ev.clientX - r.left - pad - 7 : r.right - ev.clientX - 4;
        this.set(layout, key, c, w, false);
      };
      const up = () => {
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', up);
        h.removeEventListener('pointercancel', up);
        h.classList.remove('drag');
        document.body.classList.remove('col-resizing');
        this.set(layout, key, c, this.width(layout, c), true);
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
      h.addEventListener('pointercancel', up);
    });
    h.addEventListener('dblclick', () => {
      const all = { ...(state.settings.colWidths || {}) };
      delete all[key];
      setSetting('colWidths', all);
      this.apply();
    });
    h.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const step = (e.shiftKey ? 48 : 16) * (e.key === 'ArrowRight' ? 1 : -1) * (c.side === 'left' ? 1 : -1);
      this.set(layout, key, c, this.width(layout, c) + step, true);
    });
  }
};

// ---------------------------------------------------------------------------
// Visualizer (spectrum, oscilloscope, VU) — analyses a captured copy of the
// output so playback itself never depends on Web Audio.
// ---------------------------------------------------------------------------
const viz = {
  gen: 0, // the loop's generation: a frame asked for in an older one is dropped (vizRaf)
  ctx: null,
  stream: null,
  src: null,
  trackId: null,
  an: null,
  anL: null,
  anR: null,
  splitter: null,
  freq: null,
  tdL: null,
  tdR: null,
  specPeak: null,
  vu: { l: -90, r: -90, pl: -90, pr: -90, plT: 0, prT: 0 },
  stats: { level: -90, peak: -90, peakT: 0, note: '', freq: 0, width: 0, at: 0 },
  raf: 0,
  lastActive: 0,
  accent: '#2f7bff'
};

// How quickly the Analyzer's spectrum follows the music: the analyser's smoothing over time,
// its window (4096 points react sooner to drum hits, 8192 resolve the bass better) and how fast
// bars and peak caps fall (a factor on the visualizations' rates, which are made for 60 fps)
const SPEC_SPEEDS = [
  { smooth: 0.85, fft: 8192, fall: 0.6 },
  { smooth: 0.72, fft: 8192, fall: 1 },
  { smooth: 0.45, fft: 4096, fall: 2 },
  { smooth: 0.15, fft: 4096, fall: 3.5 }
];
const specSpeed = () => SPEC_SPEEDS[state.settings.specSpeed] || SPEC_SPEEDS[1];

function vizApplySpeed() {
  if (!viz.an) return;
  const sp = specSpeed();
  viz.an.smoothingTimeConstant = sp.smooth;
  if (viz.an.fftSize !== sp.fft) {
    viz.an.fftSize = sp.fft;
    viz.freq = new Float32Array(viz.an.frequencyBinCount).fill(-120);
  }
}

function vizEnsure() {
  if (viz.ctx) return;
  // Android: 'interactive'. With 'playback' the WebView takes a big output buffer and, over
  // Bluetooth (A2DP), renders ahead of what the speaker plays as soon as the audio thread has
  // real work (a module): parts are thrown away and the music speeds up, slows down and skips
  // notes (measured on a Motorola edge 50 ultra, Android 17: 'playback' ran 7–25 % ahead and
  // gathered up to 12 s, 'interactive' stayed within 30 ms with the same load).
  // 'interactive' is also what every web page gets by default in Chrome on Android. Numbers in
  // between (40, 80 ms) were tried: the WebView suspended such a context by itself.
  const ctx = new AudioContext({ latencyHint: api.platform === 'android' ? 'interactive' : 'playback' });
  viz.ctx = ctx;
  viz.an = ctx.createAnalyser();
  viz.an.fftSize = 8192;
  viz.an.smoothingTimeConstant = 0.72;
  viz.an.minDecibels = -110;
  viz.an.maxDecibels = 0;
  viz.splitter = ctx.createChannelSplitter(2);
  viz.anL = ctx.createAnalyser();
  viz.anR = ctx.createAnalyser();
  viz.anL.fftSize = viz.anR.fftSize = 2048;
  viz.anL.smoothingTimeConstant = viz.anR.smoothingTimeConstant = 0;
  const sink = ctx.createGain();
  sink.gain.value = 0;
  viz.an.connect(sink);
  viz.anL.connect(sink);
  viz.anR.connect(sink);
  sink.connect(ctx.destination);
  viz.splitter.connect(viz.anL, 0);
  viz.splitter.connect(viz.anR, 1);
  viz.freq = new Float32Array(viz.an.frequencyBinCount);
  vizApplySpeed();
  viz.tdL = new Float32Array(viz.anL.fftSize);
  viz.tdR = new Float32Array(viz.anR.fftSize);
}

// ---------------------------------------------------------------------------
// Audio clock watchdog (Android). Everything that plays renders at the AudioContext's sample
// rate, so the song runs exactly as fast as the context's clock. Some phones consume the
// sound at another rate than the context was made for – typically after the output changed
// (Bluetooth headphones, another device) and the system stream came back at 44.1 instead of
// 48 kHz – and the music then runs fast (or slow) and the pattern view loses it.
// While something plays, the context's clock is compared with real time. When it is clearly
// off: first the context is suspended and resumed (the system stream is opened again); if
// that does not help, the page is loaded again with a fresh audio context and the song goes
// on where it was (resume, below).
// ---------------------------------------------------------------------------
const CLOCK_WINDOW = 6; // seconds measured
const CLOCK_TOL = 0.03; // 3 % off: far more than any clock drift, far less than 44.1 vs 48 kHz
// A clock that runs fast is always acted on (the music speeds up: the deep buffer over
// Bluetooth, a wrong rate). A slow one only when it is steadily slow, as a wrong rate makes
// it (44.1 instead of 48 kHz: 0.919× all the time): over SLOW_SPAN seconds, each of its
// SLOW_PARTS parts slow and all within SLOW_SPREAD of each other. A clock that is slow by
// fits and starts – the output stopping now and then for a moment, as some phones do to save
// power (seen on a Xiaomi, Android 14: 0.70–0.97× in 6 s, the speakers' clock along with it)
// – is not mended by a fresh start: the page was loaded again every few minutes for nothing.
const SLOW_SPAN = 30;
const SLOW_PARTS = 5;
const SLOW_SPREAD = 0.006;

// samples: [{ p: real time s, c: context time s }] in order, no gaps. The rate when the clock
// is steadily slow over the last SLOW_SPAN seconds, 0 when it is not, null while too little
// has been measured to tell.
function clockSteadilySlow(samples) {
  const last = samples[samples.length - 1];
  if (!last || last.p - samples[0].p < SLOW_SPAN) return null;
  // the sample nearest to a moment
  const at = (t) => samples.reduce((a, b) => (Math.abs(b.p - t) < Math.abs(a.p - t) ? b : a));
  const start = last.p - SLOW_SPAN;
  const rates = [];
  for (let i = 0; i < SLOW_PARTS; i++) {
    const a = at(start + (SLOW_SPAN * i) / SLOW_PARTS);
    const b = at(start + (SLOW_SPAN * (i + 1)) / SLOW_PARTS);
    if (b.p - a.p < 1) return 0;
    rates.push((b.c - a.c) / (b.p - a.p));
  }
  if (rates.some((r) => r >= 1 - CLOCK_TOL) || Math.max(...rates) - Math.min(...rates) > SLOW_SPREAD) return 0;
  const a = at(start);
  return (last.c - a.c) / (last.p - a.p);
}
const RESUME_KEY = 'modmelo-resume';
const clockWatch = {
  samples: [],
  long: [], // the last SLOW_SPAN seconds and a little, for a slow clock
  bad: 0,
  slowNoted: 0,
  timer: 0,

  get on() {
    return api.platform === 'android';
  },

  start() {
    if (!this.on || this.timer) return;
    this.timer = setInterval(() => this.tick(), 2000);
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      // another output (headphones in or out): measure afresh
      navigator.mediaDevices.addEventListener('devicechange', () => this.reset());
    }
    document.addEventListener('visibilitychange', () => this.reset());
  },

  reset() {
    this.samples = [];
    this.long = [];
    this.bad = 0;
  },

  // Is the context's clock running, and is something playing through it?
  running() {
    const c = viz.ctx;
    return !!(c && c.state === 'running' && media && !media.paused && !media.seeking && hasSource());
  },

  // Something should be heard: a song plays (the context may be stuck)
  wanted() {
    return !!(viz.ctx && media && !media.paused && !media.seeking && hasSource());
  },

  tick() {
    const c = viz.ctx;
    // The sound stands while a song plays: the context suspended by the WebView, or its clock
    // stopped (an output that did not start, mostly over Bluetooth). A few seconds happen when
    // the output opens; after 8 s it is woken, after 16 s the audio starts afresh.
    const ct = c ? c.currentTime : 0;
    const stalled = this.wanted() && (c.state !== 'running' || ct === this.lastCt);
    this.lastCt = ct;
    if (stalled) {
      this.stallSince ||= performance.now();
      const stood = (performance.now() - this.stallSince) / 1000;
      if (stood >= 8 && !this.woke) {
        this.woke = true;
        audioDiag.event(`watchdog: no sound for ${Math.round(stood)} s (context ${c.state}), waking it`);
        c.resume().catch(() => {});
      } else if (stood >= 16) {
        this.stallSince = performance.now();
        audioDiag.event(`watchdog: no sound for ${Math.round(stood)} s, restarting the audio`);
        this.restart(0);
      }
      this.reset();
      return;
    }
    this.stallSince = 0;
    this.woke = false;
    if (!this.running()) {
      this.reset();
      return;
    }
    const s = { p: performance.now() / 1000, c: c.currentTime };
    const h = this.samples;
    // a gap (the page was frozen, a seek, a new song) says nothing about the rate
    const last = h[h.length - 1];
    if (last && (s.p - last.p > 10 || s.c < last.c)) {
      h.length = 0;
      this.long = [];
    }
    h.push(s);
    while (h.length > 2 && s.p - h[1].p >= CLOCK_WINDOW) h.shift();
    const lg = this.long;
    lg.push(s);
    while (lg.length > 2 && s.p - lg[1].p >= SLOW_SPAN + 2) lg.shift();
    const first = h[0];
    if (s.p - first.p < CLOCK_WINDOW) return;
    let rate = (s.c - first.c) / (s.p - first.p);
    if (Math.abs(rate - 1) <= CLOCK_TOL) {
      this.bad = 0;
      return;
    }
    if (rate < 1) {
      // slow: only when it is steadily so (a wrong rate), not by fits and starts
      this.bad = 0;
      const steady = clockSteadilySlow(lg);
      if (steady === null) return; // measured too briefly yet
      if (!steady) {
        if (performance.now() - this.slowNoted > 60000) {
          this.slowNoted = performance.now();
          audioDiag.event(`watchdog: clock at ${rate.toFixed(3)}× by fits and starts, left alone`);
        }
        return;
      }
      rate = steady;
    } else if (++this.bad < 2) return; // fast: twice in a row (12 s) before anything is done
    console.warn(`audio clock runs at ${rate.toFixed(3)}× real time`);
    audioDiag.event(`watchdog: clock at ${rate.toFixed(3)}×, restarting the audio`);
    this.reset();
    this.restart(rate);
  },

  // A fresh start of the audio, from the same place (at most once in 10 minutes). Suspending
  // and resuming the context is not tried: over Bluetooth the WebView's output then often did
  // not start again (resume() never finished) and the music stopped altogether.
  restart(rate) {
    const lastAt = Number(sessionStorage.getItem(`${RESUME_KEY}-at`)) || 0;
    if (Date.now() - lastAt < 10 * 60 * 1000) {
      audioDiag.event('watchdog: restarted less than 10 minutes ago, not again');
      return;
    }
    patternView.clockOff = null;
    audioDiag.save(); // before the page goes
    this.reload(rate);
  },

  // Loads the page again and plays on from the same place (resume() on start-up)
  reload(rate) {
    const t = media.currentTime || 0;
    const loose = isLoose() ? looseTrack : null;
    const info = { id: state.currentId, t, loose, view: state.view, rate };
    try {
      sessionStorage.setItem(RESUME_KEY, JSON.stringify(info));
      sessionStorage.setItem(`${RESUME_KEY}-at`, String(Date.now()));
    } catch {
      return; // nowhere to keep the place: better wrong speed than a lost song
    }
    clearTimeout(saveTimer);
    Promise.race([Promise.resolve(api.saveState(stateSnapshot())), new Promise((r) => setTimeout(r, 1500))]).finally(() => location.reload());
  },

  // Start-up after reload(): the same song from the same place
  async resume() {
    let info = null;
    try {
      info = JSON.parse(sessionStorage.getItem(RESUME_KEY) || 'null');
      sessionStorage.removeItem(RESUME_KEY);
    } catch {
      return;
    }
    if (!info || !info.id) return;
    if (info.loose && info.loose.id === info.id) looseTrack = info.loose;
    const track = state.playlist.find((t) => t.id === info.id) || (looseTrack && looseTrack.id === info.id ? looseTrack : null);
    if (!track) return;
    console.warn(`audio restarted (its clock ran at ${Number(info.rate).toFixed(3)}× real time)`);
    audioDiag.event(`restarted by the watchdog (clock was ${Number(info.rate).toFixed(3)}×)`);
    await playTrack(track.id);
    if (state.currentId === track.id && info.t > 0 && !media.paused) media.currentTime = info.t;
  }
};

// ---------------------------------------------------------------------------
// Playback log (Settings → About → Copy playback log): what the audio clock did, second by
// second, around the moments the sound goes wrong on a phone (music that speeds up and slows
// down, skips notes). Each second: the context's render clock and the speakers' clock
// (getOutputTimestamp) against real time, how far rendering runs ahead of the speakers, PCM
// dropouts. Events (sleep, wake, output changes, the watchdog, anomalies) are kept between
// starts in localStorage; the per-second samples of the last 10 minutes only in memory.
// ---------------------------------------------------------------------------
const AUDIO_LOG_KEY = 'modmelo.audiolog';
const audioDiag = {
  samples: [],
  events: [],
  last: null,
  timer: 0,
  bad: { n: 0, at: 0, worst: 0 },

  start() {
    if (this.timer) return;
    try {
      this.events = JSON.parse(localStorage.getItem(AUDIO_LOG_KEY) || '[]');
    } catch {
      this.events = [];
    }
    this.event(`start ${navigator.userAgent.replace(/^Mozilla\/5\.0 /, '')}`);
    document.addEventListener('visibilitychange', () => this.event(`page ${document.visibilityState}`));
    window.addEventListener('pageshow', (e) => e.persisted && this.event('page restored'));
    window.addEventListener('freeze', () => this.event('page frozen'));
    window.addEventListener('resume', () => this.event('page resumed'));
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => this.event('output devices changed'));
    }
    this.timer = setInterval(() => this.tick(), 1000);
  },

  event(text) {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const line = `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${d.toTimeString().slice(0, 8)} ${text}`;
    this.events.push(line);
    if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.save(), 1000);
  },

  save() {
    clearTimeout(this.saveT);
    try {
      localStorage.setItem(AUDIO_LOG_KEY, JSON.stringify(this.events));
    } catch {
      /* full: the log is not worth more */
    }
  },

  // the context is made later (on the first sound): watch its state once it exists
  watchCtx(c) {
    if (!c || c.mmDiag) return;
    c.mmDiag = true;
    this.event(`audio context ${c.sampleRate} Hz, base latency ${Math.round((c.baseLatency || 0) * 1000)} ms`);
    c.addEventListener('statechange', () => {
      this.event(`audio context ${c.state}`);
      // suspended by the WebView itself while playing (not by the watchdog): wake it again
      if (c.state === 'suspended' && !media.paused) {
        setTimeout(() => {
          if (c.state === 'suspended' && !media.paused) {
            this.event('audio context suspended while playing: resuming');
            c.resume().catch(() => {});
          }
        }, 300);
      }
    });
  },

  engine() {
    if (!hasSource()) return '-';
    if (media === chip) return `chip:${chip.engineName}`;
    if (media === tracker) return 'tracker';
    return playingRadio() ? 'radio' : 'audio';
  },

  tick() {
    const c = viz.ctx;
    if (!c) return;
    this.watchCtx(c);
    const ot = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    const s = {
      p: performance.now() / 1000,
      c: c.currentTime,
      oc: ot && ot.contextTime,
      op: ot && ot.performanceTime / 1000,
      u: (chip.underruns || 0) + (tracker.underruns || 0),
      st: c.state,
      vis: document.visibilityState[0],
      play: !media.paused,
      out: Math.round((c.outputLatency || 0) * 1000)
    };
    const l = this.last;
    this.last = s;
    if (!l) return;
    const dp = s.p - l.p;
    s.dp = dp;
    s.r = dp > 0 ? (s.c - l.c) / dp : 0; // render clock / real time
    s.o = s.op && l.op && s.op > l.op ? (s.oc - l.oc) / (s.op - l.op) : null; // speakers' clock
    s.ahead = s.oc != null ? s.c - s.oc : null; // rendered, not yet heard (s)
    s.du = s.u - l.u;
    const ps = c.playbackStats;
    s.pu = ps ? ps.underrunEvents : null; // the WebView's own output dropouts (counted from the start)
    s.dpu = ps && l.pu != null ? Math.max(0, s.pu - l.pu) : 0;
    this.samples.push(s);
    if (this.samples.length > 600) this.samples.shift();
    // anomalies while something plays: summed up per 10 s, so the log stays readable
    if (!s.play || s.st !== 'running' || dp > 3) return;
    // rendering comes in bursts (±10 % a second is normal): its 5-second average counts, and
    // the speakers' own clock, which should not move at all
    const w = this.samples.slice(-5);
    const avg = w.length === 5 && w.every((x) => x.play && x.dp < 3) ? (w[4].c - w[0].c + w[0].r * w[0].dp) / w.reduce((a, x) => a + x.dp, 0) : 1;
    const off = Math.max(Math.abs(avg - 1), s.o != null ? Math.abs(s.o - 1) : 0);
    // ahead: a steady lead is only latency; growing is the fault (sound thrown away)
    const grew = w.length === 5 && s.ahead != null && w[0].ahead != null ? s.ahead - w[0].ahead : 0;
    const wrong = off > 0.03 || s.du > 0 || grew > 0.25;
    if (wrong) {
      if (!this.bad.n) this.bad.at = Date.now();
      this.bad.n++;
      this.bad.worst = Math.max(this.bad.worst, off);
      this.bad.du = (this.bad.du || 0) + s.du;
      this.bad.ahead = Math.max(this.bad.ahead || 0, s.ahead || 0);
    }
    if (this.bad.n && Date.now() - this.bad.at >= 10000) {
      const b = this.bad;
      this.event(`WRONG ${b.n}/10 s (${this.engine()}, ${s.vis === 'v' ? 'visible' : 'hidden'}): clock off ${Math.round(b.worst * 100)} %, dropouts ${b.du}, ahead ${Math.round(b.ahead * 1000)} ms`);
      this.bad = { n: 0, at: 0, worst: 0 };
    }
  },

  text() {
    const c = viz.ctx;
    const head = [
      `ModMelo ${(appInfo && appInfo.version) || ''} ${api.platform}`,
      navigator.userAgent,
      c ? `context ${c.sampleRate} Hz, ${c.state}, base ${Math.round((c.baseLatency || 0) * 1000)} ms, output ${Math.round((c.outputLatency || 0) * 1000)} ms` : 'no audio context',
      c && c.playbackStats ? `output dropouts ${c.playbackStats.underrunEvents} (${Math.round(c.playbackStats.underrunDuration * 1000)} ms) in ${Math.round(c.playbackStats.totalDuration)} s` : '',
      `now: ${this.engine()}, ${media.paused ? 'paused' : 'playing'}`
    ];
    const f = (v, d = 3) => (v == null ? '-' : v.toFixed(d));
    const rows = this.samples.slice(-180).map((s) =>
      [new Date(performance.timeOrigin + s.p * 1000).toTimeString().slice(0, 8), s.vis, s.play ? 'P' : '-', s.st[0], f(s.dp, 2), f(s.r), f(s.o), s.ahead == null ? '-' : Math.round(s.ahead * 1000), s.du, s.dpu || 0, s.out].join(' ')
    );
    return [...head, '', '== events', ...this.events.slice(-150), '', '== last 3 min: time vis play state dt render speakers ahead(ms) pcm-dropouts output-dropouts outlat(ms)', ...rows].join('\n');
  }
};

function vizDetach() {
  if (!viz.src) return;
  try {
    // Sources that also feed the speakers: only unhook the analysers
    if (viz.src === tracker.node || viz.src === chip.node || viz.src.mmElementSource || viz.src.mmInput) {
      viz.src.disconnect(viz.an);
      viz.src.disconnect(viz.splitter);
    } else {
      FX.uncapture(viz.src);
      viz.src.disconnect();
    }
  } catch {
    /* already disconnected */
  }
  viz.src = null;
  viz.trackId = null;
}

// ---------------------------------------------------------------------------
// Stream tap (WebKit): live streams play in their own <audio> element, which Web Audio
// only hears as silence. The local proxy hands a copy of the same bytes to /t/…; they
// are decoded here (WebCodecs) and tap.worklet.js plays them into the analysers at the
// element's position. MP3 and AAC (ADTS) streams; others leave the analyzer empty.
// ---------------------------------------------------------------------------
const MP3_KBPS = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-x': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
};
const MP3_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

// Frame at offset i of b: { len, codec, rate, channels } or null
function audioFrameAt(b, i) {
  if (i + 7 > b.length || b[i] !== 0xff) return null;
  const b1 = b[i + 1];
  if ((b1 & 0xf6) === 0xf0) {
    // AAC in ADTS
    const profile = (b[i + 2] >> 6) + 1;
    const rate = ADTS_RATES[(b[i + 2] >> 2) & 0xf];
    const channels = ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6);
    const len = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
    if (!rate || !channels || len < 7) return null;
    return { len, codec: `mp4a.40.${profile}`, rate, channels };
  }
  if ((b1 & 0xe0) !== 0xe0) return null;
  const ver = (b1 >> 3) & 3;
  const layer = (b1 >> 1) & 3;
  if (ver === 1 || layer !== 1) return null; // MPEG audio layer III only
  const kbps = MP3_KBPS[ver === 3 ? '1-3' : '2-x'][b[i + 2] >> 4];
  const rate = (MP3_RATES[ver] || [])[(b[i + 2] >> 2) & 3];
  if (!kbps || !rate) return null;
  const pad = (b[i + 2] >> 1) & 1;
  const len = Math.floor(((ver === 3 ? 144 : 72) * kbps * 1000) / rate) + pad;
  return { len, codec: 'mp3', rate, channels: b[i + 3] >> 6 === 3 ? 1 : 2 };
}

const streamTap = {
  supported: NO_CAPTURE && typeof AudioDecoder === 'function' && !!api.tapUrl,
  node: null,
  id: null,
  status: null, // null | 'on' | 'unsupported'
  abort: null,
  decoder: null,
  outFrames: 0,
  timer: 0,

  async ensureNode() {
    vizEnsure();
    if (!this.node) {
      await viz.ctx.audioWorklet.addModule('tap.worklet.js');
      this.node ||= new AudioWorkletNode(viz.ctx, 'sampl-stream-tap', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    }
    return this.node;
  },

  stop() {
    if (this.abort) this.abort.abort();
    this.abort = null;
    try {
      if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    } catch {
      /* closed */
    }
    this.decoder = null;
    clearInterval(this.timer);
    this.timer = 0;
    if (this.node) this.node.port.postMessage({ cmd: 'reset' });
    this.id = null;
    this.status = null;
  },

  // The stream in streamAudio cannot be analysed (format, HLS, no decoder)
  unsupported() {
    this.stop();
    this.status = 'unsupported';
  },

  sync() {
    if (!this.node || !this.id) return;
    this.node.port.postMessage({
      cmd: 'sync',
      t: streamAudio.currentTime,
      ct: viz.ctx.currentTime,
      playing: media === streamAudio && !streamAudio.paused && streamAudio.readyState >= 3
    });
  },

  async start(id) {
    this.stop();
    this.id = id;
    this.status = 'on';
    const abort = new AbortController();
    this.abort = abort;
    try {
      await this.ensureNode();
      if (this.id !== id) return;
      this.timer = setInterval(() => this.sync(), 250);
      vizAttach();
      const res = await fetch(api.tapUrl(id), { signal: abort.signal });
      if (!res.ok || !res.body) throw new Error(`tap ${res.status}`);
      if (/ogg|flac|opus|vorbis|wav/i.test(res.headers.get('content-type') || '')) throw new Error('format');
      await this.read(res.body.getReader(), id);
    } catch {
      if (this.id === id && !abort.signal.aborted) {
        this.unsupported();
        vizAttach();
      }
    }
  },

  async read(reader, id) {
    let pending = new Uint8Array(0);
    let config = null;
    let inFrames = 0;
    let seen = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done || this.id !== id) return;
      seen += value.length;
      const b = new Uint8Array(pending.length + value.length);
      b.set(pending);
      b.set(value, pending.length);
      let i = 0;
      while (i < b.length) {
        const f = audioFrameAt(b, i);
        // A frame counts once the next one starts right after it (guards against false syncs)
        if (!f) {
          i++;
          continue;
        }
        if (i + f.len + 7 > b.length) break;
        const g = audioFrameAt(b, i + f.len);
        if (!g || g.codec !== f.codec || g.rate !== f.rate) {
          i++;
          continue;
        }
        if (!config || config.codec !== f.codec || config.rate !== f.rate || config.channels !== f.channels) {
          config = f;
          this.openDecoder(f, id);
          inFrames = 0;
        }
        const samples = f.codec === 'mp3' ? (f.rate >= 32000 ? 1152 : 576) : 1024;
        this.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((inFrames / f.rate) * 1e6), data: b.subarray(i, i + f.len) }));
        inFrames += samples;
        i += f.len;
      }
      pending = b.slice(i);
      if (!config && seen > 256 * 1024) throw new Error('format'); // no MP3/AAC frames found
    }
  },

  openDecoder(f, id) {
    try {
      if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    } catch {
      /* closed */
    }
    this.outFrames = 0;
    this.decoder = new AudioDecoder({
      output: (ad) => {
        if (this.id === id) this.deliver(ad);
        ad.close();
      },
      error: () => {
        if (this.id === id) {
          this.unsupported();
          vizAttach();
        }
      }
    });
    this.decoder.configure({ codec: f.codec, sampleRate: f.rate, numberOfChannels: f.channels });
  },

  deliver(ad) {
    const n = ad.numberOfFrames;
    const chans = ad.numberOfChannels;
    // Copy in the decoder's own layout (WebKit gives zeros when asked to convert), then
    // split interleaved data and scale integers to ±1
    const fmt = String(ad.format || 'f32-planar');
    const planar = fmt.endsWith('-planar');
    const base = fmt.replace('-planar', '');
    const Ctor = { f32: Float32Array, s16: Int16Array, s32: Int32Array, u8: Uint8Array }[base] || Float32Array;
    const scale = { s16: 1 / 32768, s32: 1 / 2147483648, u8: 1 / 128 }[base];
    const plane = (ch) => {
      const raw = new Ctor(planar ? n : n * chans);
      ad.copyTo(raw, { planeIndex: planar ? ch : 0 });
      if (!planar || base !== 'f32') {
        const out = new Float32Array(n);
        const stride = planar ? 1 : chans;
        const off = planar ? 0 : ch;
        for (let k = 0; k < n; k++) {
          const v = raw[k * stride + off];
          out[k] = scale ? (base === 'u8' ? (v - 128) * scale : v * scale) : v;
        }
        return out;
      }
      return raw;
    };
    const l = plane(0);
    const r = chans > 1 ? plane(1) : l;
    const transfer = r === l ? [l.buffer] : [l.buffer, r.buffer];
    this.node.port.postMessage({ cmd: 'pcm', start: this.outFrames, rate: ad.sampleRate, l, r }, transfer);
    this.outFrames += n;
  }
};
for (const ev of ['play', 'playing', 'pause', 'waiting', 'seeked']) streamAudio.addEventListener(ev, () => streamTap.sync());

// ---------------------------------------------------------------------------
// The Visualizer's source (its panels' settings): what the player plays, or an audio input – a
// microphone, a sound card's line-in, a virtual device that carries other apps' sound. The
// input feeds the analysers and the plugins in place of the player (viz.src); it is never
// played, so the speakers do not feed it back. state.settings.vizInput: 'player' | 'mic',
// vizInputDevice: the input's deviceId ('' = the system's default).
// ---------------------------------------------------------------------------
const vizInput = {
  stream: null,
  node: null,
  error: '',
  devices: [],
  starting: null,

  get able() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  },

  get wanted() {
    return state.settings.vizInput === 'mic';
  },

  live() {
    return !!this.node;
  },

  async listDevices() {
    try {
      this.devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    } catch {
      this.devices = [];
    }
    return this.devices;
  },

  async start() {
    if (!this.able) return false;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      vizEnsure();
      if (viz.ctx.state === 'suspended') viz.ctx.resume().catch(() => {});
      this.release();
      const id = state.settings.vizInputDevice || '';
      try {
        // the sound as it comes: no echo cancelling, noise removal or level evening out
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } }
        });
        if (!this.wanted) {
          s.getTracks().forEach((t) => t.stop());
          return false;
        }
        this.stream = s;
        this.node = viz.ctx.createMediaStreamSource(s);
        this.node.mmInput = true;
        this.error = '';
        // the device went (unplugged): back to the player
        s.getAudioTracks().forEach((t) => t.addEventListener('ended', () => this.set('player')));
        await this.listDevices(); // with the permission the devices have their names
        vizAttach();
        vizStart();
        return true;
      } catch (err) {
        this.error = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError') ? T('vin.denied') : err && err.name === 'NotFoundError' ? T('vin.none') : String((err && err.message) || err);
        toast(this.error, 'error');
        if (state.settings.vizInput === 'mic') setSetting('vizInput', 'player');
        return false;
      } finally {
        this.starting = null;
        renderVizInput();
      }
    })();
    return this.starting;
  },

  release() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.node) {
      try {
        this.node.disconnect();
      } catch {
        /* gone */
      }
      if (viz.src === this.node) {
        viz.src = null;
        viz.trackId = null;
      }
    }
    this.stream = null;
    this.node = null;
  },

  // 'player' or 'mic', and the input to use
  set(mode, device) {
    if (device !== undefined) setSetting('vizInputDevice', device);
    setSetting('vizInput', mode);
    if (mode === 'mic') this.start();
    else {
      this.release();
      if (hasSource()) vizAttach();
      renderVizInput();
    }
  }
};

// The panels button lit while an input is the source, its tooltip says which
function renderVizInput() {
  const b = $('#btnVizPanels');
  if (!b) return;
  const on = vizInput.live();
  b.classList.toggle('on', on);
  const dev = on && vizInput.devices.find((d) => d.deviceId === (state.settings.vizInputDevice || 'default'));
  b.title = on ? `${T('tip.vizPanels')} · ${T('vin.listening', { name: (dev && dev.label) || T('vin.input') })}` : T('tip.vizPanels');
}

function vizAttach() {
  // an input is the source: the player's sound does not go to the analysers
  if (vizInput.node) {
    if (viz.src !== vizInput.node) {
      vizDetach();
      vizInput.node.connect(viz.an);
      vizInput.node.connect(viz.splitter);
      viz.src = vizInput.node;
    }
    vizStart();
    return;
  }
  try {
    vizEnsure();
    if (viz.ctx.state === 'suspended') viz.ctx.resume();
    if (media === tracker || media === chip) {
      if (media.node && viz.src !== media.node) {
        vizDetach();
        media.node.connect(viz.an);
        media.node.connect(viz.splitter);
        viz.src = media.node;
      }
      return;
    }
    const el = media === cue ? cue.el : media === streamAudio ? streamAudio : audio;
    if (NO_CAPTURE && el === streamAudio && el !== audio) {
      // Live stream in WebKit: it plays straight to the speakers; the analyzer gets the
      // decoded copy from the stream tap, or stays empty when there is none
      const node = streamTap.status === 'on' ? streamTap.node : null;
      if (!node) vizDetach();
      else if (viz.src !== node) {
        vizDetach();
        node.connect(viz.an);
        node.connect(viz.splitter);
        viz.src = node;
        streamTap.sync();
      }
      return;
    }
    if (!el.captureStream) {
      // WebKit (macOS / Linux desktop) has no captureStream(): route the element through
      // Web Audio instead. It then plays through the AudioContext, so it is connected to
      // the speakers once and stays connected; only the analysers are re-wired.
      viz.elSources ||= new Map();
      let es = viz.elSources.get(el);
      if (!es) {
        es = viz.ctx.createMediaElementSource(el);
        es.mmElementSource = true;
        es.connect(FX.input());
        viz.elSources.set(el, es);
      }
      if (viz.src !== es) {
        vizDetach();
        es.connect(viz.an);
        es.connect(viz.splitter);
        viz.src = es;
      }
      return;
    }
    viz.streams ||= new Map();
    let stream = viz.streams.get(el);
    if (!stream) {
      stream = el.captureStream();
      stream.addEventListener('addtrack', () => vizAttach());
      viz.streams.set(el, stream);
    }
    // Each new source adds a fresh track to the captured stream; use the newest.
    const tracks = stream.getAudioTracks().filter((t) => t.readyState === 'live');
    const track = tracks[tracks.length - 1];
    if (!track || (track.id === viz.trackId && viz.src)) return;
    for (const old of tracks) if (old !== track) old.stop();
    vizDetach();
    viz.src = viz.ctx.createMediaStreamSource(new MediaStream([track]));
    viz.src.connect(viz.an);
    viz.src.connect(viz.splitter);
    viz.trackId = track.id;
    FX.capture(el, viz.src); // with plugins on, this copy is what is heard
  } catch {
    /* analyser unavailable for this source */
  } finally {
    const tapMissing = NO_CAPTURE && media === streamAudio && streamAudio !== audio && streamTap.status !== 'on';
    $('#anHint').classList.toggle('hidden', !corsFallback && !tapMissing);
    $('#anHint span').textContent = T(corsFallback ? 'an.cors' : 'an.streamNA');
    renderSignalPath();
    vizStart();
  }
}

function vizStart() {
  viz.lastActive = performance.now();
  if (!viz.raf) viz.raf = vizRaf();
}

// The next frame of the loop: from a pop-out window's clock while one is open (it keeps
// running with the player's window minimised or hidden), else from this window's. A frame
// asked for before the clock changed (a pop-out closed) is dropped: viz.gen moved on.
function vizRaf() {
  const gen = viz.gen;
  return vizPop.clock().requestAnimationFrame(() => {
    if (gen === viz.gen) vizFrame(performance.now());
  }) || 1;
}

function fitCanvas(c) {
  const dpr = (c.ownerDocument.defaultView || window).devicePixelRatio || 1;
  const w = Math.max(1, Math.round(c.clientWidth * dpr));
  const h = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return { w, h, dpr };
}

const isShown = (el) => el.offsetParent !== null && el.clientWidth > 0;
const toDb = (x) => (x > 1e-6 ? 20 * Math.log10(x) : -120);

// Every animated frame makes the whole window composite again, which is what costs CPU and
// GPU while music plays. Visualizations therefore run at 30 frames a second; with
// "Smooth animations" on, the Analyzer and Pattern screens use the full display rate.
// The tracker worklet reports position and channel VU every N audio blocks of 128 frames:
// ~60x a second for the smooth pattern view, ~15x elsewhere (time and seek bar only).
// Positions ~60 a second while the pattern view or a plugin that follows the voices needs them
const trackerPosRate = () => (state.view === 'pattern' || modVoices.want ? 6 : 24);

function vizFrame(now) {
  viz.raf = 0;
  const playing = vizInput.live() || !media.paused; // an input sounds all the time
  if (playing) viz.lastActive = now;
  const active = playing || now - viz.lastActive < 1500;
  const onAnalyzer = state.view === 'analyzer';
  const pops = vizPop.live();
  const full = (onAnalyzer || pops.length > 0) && state.settings.smoothAnim;
  // Falling bars move by the time since the last frame (30 or 60 fps, or a frame late)
  viz.fall = specSpeed().fall * Math.min(4, Math.max(0.25, (now - (viz.drawnAt || now - 16.7)) / 16.7));
  viz.drawnAt = now;
  const ready = viz.ctx && viz.src;

  if (ready) {
    viz.anL.getFloatTimeDomainData(viz.tdL);
    viz.anR.getFloatTimeDomainData(viz.tdR);
    // The 8192-point spectrum is only shown (and used for the tone) on the Analyzer screen,
    // and in the mini player when that shows a spectrum
    const miniSpec = miniViz.cur() === 'spec' && isShown($('#miniVizCanvas'));
    const nowSpec = nowViz.cur() === 'spec' && isShown($('#scopeSmall'));
    if (onAnalyzer || miniSpec || nowSpec || orbit.on || pops.some((p) => p.kind === 'spec')) viz.an.getFloatFrequencyData(viz.freq);
    if (!playing) {
      viz.tdL.fill(0);
      viz.tdR.fill(0);
      viz.freq.fill(-120);
    }
  }
  // Mono sources have a silent right channel: mirror the left one
  let sumR = 0;
  if (ready) for (let i = 0; i < viz.tdR.length; i += 16) sumR += Math.abs(viz.tdR[i]);
  const tdR = ready && sumR === 0 ? viz.tdL : viz.tdR;

  updateLevels(ready, tdR, now);

  const spec = $('#specCanvas');
  const scope = $('#scopeCanvas');
  const vu = $('#vuCanvas');
  const small = $('#scopeSmall');
  const barVu = $('#barVu');
  const mini = $('#miniVizCanvas');
  // the small oscilloscope has no types: the demo mode shows the Visualizer's
  const nowK = nowViz.cur() === 'scope' && vizDemo.types.scope !== undefined ? 'anscope' : nowViz.cur();
  const nowOwn = isShown(small) && (nowK === 'spec' || nowK === 'anscope');
  if (isShown(spec) || isShown(scope) || isShown(mini) || nowOwn || pops.length) {
    const env = vizEnv(ready, tdR, now);
    // a pop-out window: the Analyzer's type and colours, its own memory (peaks, history)
    for (const p of pops) {
      if (!isShown(p.canvas)) continue; // under a plugin of the demo mode
      const pe = { ...env, mem: (key, init) => env.mem(`pop:${p.kind}:${key}`, init) };
      const type = p.full.demo.type(p.kind); // its own demo mode's
      if (p.kind === 'scope') SCOPE_TYPES[type]?.draw(p.canvas, pe);
      else {
        if (p.full.demo.types.spec !== undefined) pe.pal = palAt(specPaletteIdx((SPEC_TYPES[type] || SPEC_TYPES[0]).id));
        SPEC_TYPES[type]?.draw(p.canvas, pe);
      }
    }
    if (isShown(spec)) SPEC_TYPES[vizDemo.type('spec')]?.draw(spec, env);
    if (isShown(scope)) SCOPE_TYPES[vizDemo.type('scope')]?.draw(scope, env);
    // the mini player's: the Analyzer's type and colours of the one it shows
    if (isShown(mini)) {
      // compact: without scales and labels; its own memory (peaks, history) apart from the Analyzer's
      const me = { ...env, compact: true, mem: (key, init) => env.mem(`mini:${key}`, init) };
      if (miniViz.cur() === 'scope') SCOPE_TYPES[vizDemo.type('scope')]?.draw(mini, me);
      else SPEC_TYPES[vizDemo.type('spec')]?.draw(mini, me);
    }
    // Now Playing's, when it shows the Visualizer's spectrum or oscilloscope: their type and
    // colours, its own memory; without scales while it is small
    if (nowOwn) {
      const ne = { ...env, compact: small.clientHeight < 150, mem: (key, init) => env.mem(`now:${key}`, init) };
      if (nowK === 'spec') SPEC_TYPES[vizDemo.type('spec')]?.draw(small, ne);
      else SCOPE_TYPES[vizDemo.type('scope')]?.draw(small, ne);
    }
  }
  if (isShown(vu)) drawVu(vu, false);
  if (isShown(small) && nowK === 'scope') drawScope(small, ready ? viz.tdL : null, ready ? tdR : null, false);
  if (state.settings.barVu && isShown(barVu)) drawVu(barVu, true);
  if (state.view === 'analyzer') updateStats(now);
  orbit.frame(now);

  if (active) scheduleViz(full);
}

// At the reduced rate, sleep on a timer between frames instead of waking up on every
// display refresh only to skip it.
function scheduleViz(full) {
  if (full) {
    viz.raf = vizRaf();
    return;
  }
  const gen = viz.gen;
  viz.raf = atReducedRate(() => {
    if (gen === viz.gen) viz.raf = vizRaf();
  }, vizPop.clock());
}

// All reduced-rate loops wake on the same 30 Hz clock, so the pattern view and the meters
// land in the same display frame instead of making the window composite twice as often.
function atReducedRate(fn, win = window) {
  const period = 1000 / 30;
  return win.setTimeout(fn, period - (performance.now() % period)) || 1;
}

// ---------------------------------------------------------------------------
// The Visualizer screen's panels (the view keeps its old id, 'analyzer'): which of them it
// shows and the graphs' order (state.settings.vizPanels: the ids shown, the graphs in their
// order from the top; null = the built-in ones). The readings are a line at the top and the VU
// meter a column on the right; the graphs share the height, the first one a bit more. A
// panel left out is not drawn (isShown). The graphs are the spectrum, the oscilloscope and
// each imported visualizer plugin ('ext:<id>': its page in the panel, extPlugins.syncPanels).
// The Hi-Fi mode (hifi.js) takes the same choice: its VU meters for 'vu', its LCD for
// 'stats'; its layout has the spectrum and the oscilloscope in their places and no plugins.
// ---------------------------------------------------------------------------
const VIZ_BUILTIN = ['stats', 'spec', 'scope', 'vu'];
const VIZ_PANEL_EL = { stats: '#view-analyzer .stats', spec: '.spec-panel', scope: '.scope-panel-big', vu: '.vu-panel' };
const VIZ_PANEL_LABEL = { stats: 'hifi.lcd', spec: 'hifi.spec', scope: 'hifi.scope', vu: 'hifi.vu' };
const vizIsExt = (k) => k.startsWith('ext:');
const vizIsGraph = (k) => k === 'spec' || k === 'scope' || vizIsExt(k);
const vizPanels = {
  // every panel there is: the built-in ones and the visualizer plugins imported
  all() {
    const ext = typeof extPlugins !== 'undefined' ? extPlugins.visualizers().map((v) => `ext:${v.id}`) : [];
    return ['stats', 'spec', 'scope', ...ext, 'vu'];
  },

  // The panels chosen, in order. Nothing chosen yet: the built-in ones, less what the Hi-Fi
  // mode of version 1.7.5 left out (state.settings.hifi)
  list() {
    const all = this.all();
    const v = state.settings.vizPanels;
    if (Array.isArray(v)) return v.filter((k, i) => typeof k === 'string' && all.includes(k) && v.indexOf(k) === i);
    const h = state.settings.hifi || {};
    return VIZ_BUILTIN.filter((k) => h[k === 'stats' ? 'lcd' : k] !== false);
  },
  // the panels on the screen: the Hi-Fi layout has no place for plugins
  shown() {
    return this.hifi() ? this.list().filter((k) => !vizIsExt(k)) : this.list();
  },
  graphs(list = this.list()) {
    return list.filter(vizIsGraph);
  },
  hifi() {
    return typeof hifiMode !== 'undefined' && hifiMode.on;
  },
  label(k) {
    if (!vizIsExt(k)) return T(VIZ_PANEL_LABEL[k]);
    const r = extPlugins.rec(k.slice(4));
    return (r && r.name) || k.slice(4);
  },
  el(k) {
    return vizIsExt(k) ? [...$$('.an-grid .ext-panel')].find((e) => e.dataset.ext === k.slice(4)) : $(VIZ_PANEL_EL[k]);
  },

  // A panel for each visualizer plugin imported (its page comes in extPlugins.syncPanels)
  ensureExt() {
    const grid = $('.an-grid');
    const vis = extPlugins.visualizers();
    for (const e of $$('.an-grid .ext-panel')) if (!vis.some((v) => v.id === e.dataset.ext)) e.remove();
    vis.forEach((v, i) => {
      let e = this.el(`ext:${v.id}`);
      if (!e) {
        e = document.createElement('div');
        e.className = 'card an-panel ext-panel';
        e.dataset.ext = v.id;
        e.innerHTML =
          '<div class="ext-box"></div>' +
          '<div class="viz-tools"><button type="button" class="icon-btn viz-set-btn" aria-haspopup="menu" aria-expanded="false"><svg><use href="#i-gear"/></svg></button>' +
          '<button type="button" class="icon-btn viz-full-btn"><svg><use href="#i-fullscreen"/></svg></button>' +
          '<button type="button" class="icon-btn viz-pop-btn"><svg><use href="#i-popout"/></svg></button></div>' +
          '<div class="viz-popped hidden"><span class="ext-popped"></span><button type="button" class="btn ext-back"><svg><use href="#i-popin"/></svg><span></span></button></div>';
        // its window: the plugin's switch in Plugins is that window (toggle opens it within the click)
        e.querySelector('.viz-pop-btn').addEventListener('click', () => {
          if (vizFull.el === e) vizFull.exit();
          extPlugins.toggle(v.id, true);
        });
        e.querySelector('.viz-full-btn').addEventListener('click', () => vizFull.toggle(e));
        e.querySelector('.ext-back').addEventListener('click', () => extPlugins.toggle(v.id, false));
        grid.appendChild(e);
        vizTools.poke(e); // its buttons go after a while, as the others'
      }
      e.style.gridArea = `ext${i}`;
      const pop = e.querySelector('.viz-pop-btn');
      pop.title = T('an.popOut');
      pop.classList.toggle('hidden', !vizPop.able);
      vizFull.label(e);
      e.querySelector('.ext-popped').textContent = T('an.popped');
      e.querySelector('.ext-back').title = T('an.popInTip');
      e.querySelector('.ext-back span').textContent = T('an.popIn');
      vizName.sync(e);
    });
  },
  area(k) {
    if (!vizIsExt(k)) return k;
    const e = this.el(k);
    return e ? e.style.gridArea.split(' ')[0] : k;
  },

  apply() {
    if (typeof extPlugins !== 'undefined') this.ensureExt();
    const on = this.shown();
    for (const k of this.all()) {
      const e = this.el(k);
      if (e) e.classList.toggle('an-off', !on.includes(k));
    }
    const g = this.graphs(on);
    const vu = on.includes('vu');
    const grid = $('.an-grid');
    // the Hi-Fi mode has its VU meters above, not in the grid
    grid.classList.toggle('hidden', !g.length && (!vu || this.hifi()));
    this.layout();
    if (typeof hifiMode !== 'undefined') hifiMode.applyParts();
    if (typeof extPlugins !== 'undefined') extPlugins.syncPanels();
  },

  // ---- the sizes: the borders between the panels are dragged (bindResize) ----
  // state.settings.vizSizes = { rows: { panel id: its share of the height }, vu: px }; a panel
  // not dragged yet: the first graph 1, the others 0.7; the VU column 76 px (56 when narrow)
  ROW_MIN: 90,
  sizes() {
    const z = this.draft || state.settings.vizSizes || {};
    return { rows: z.rows && typeof z.rows === 'object' ? z.rows : {}, vu: Number.isFinite(z.vu) ? z.vu : 0 };
  },
  weight(k, i, z = this.sizes()) {
    const w = z.rows[k];
    return Number.isFinite(w) && w > 0 ? w : i ? 0.7 : 1;
  },

  // The grid's tracks for the panels shown and their sizes
  layout() {
    const grid = $('.an-grid');
    const on = this.shown();
    const g = this.graphs(on);
    const vu = on.includes('vu');
    const z = this.sizes();
    const set = (k, v) => grid.style.setProperty(k, v);
    if (z.vu) set('--vu-w', `${Math.round(z.vu)}px`);
    else grid.style.removeProperty('--vu-w');
    if (!g.length) {
      set('--an-areas', '"vu"');
      set('--an-rows', 'minmax(160px, 1fr)');
      set('--an-cols', 'minmax(0, 1fr)');
    } else {
      set('--an-areas', g.map((k) => `"${this.area(k)}${vu ? ' vu' : ''}"`).join(' '));
      // the default heights as before (the first graph at least 160 px); dragged: shares
      const dragged = g.some((k) => Number.isFinite(z.rows[k]));
      set('--an-rows', g.map((k, i) => (dragged ? `minmax(${this.ROW_MIN}px, ${this.weight(k, i, z).toFixed(4)}fr)` : i ? 'minmax(110px, .7fr)' : 'minmax(160px, 1fr)')).join(' '));
      set('--an-cols', vu ? 'minmax(0, 1fr) var(--vu-w)' : 'minmax(0, 1fr)');
    }
  },

  // Which border the pointer is on: a gap between two graphs (rows) or before the VU column
  edgeAt(x, y) {
    const grid = $('.an-grid');
    if (this.hifi() || grid.classList.contains('hidden')) return null;
    const on = this.shown();
    const g = this.graphs(on).map((k) => ({ k, r: this.el(k).getBoundingClientRect() }));
    const vuEl = on.includes('vu') && g.length ? $('.vu-panel') : null;
    if (vuEl) {
      const v = vuEl.getBoundingClientRect();
      const right = Math.max(...g.map((o) => o.r.right));
      if (x >= right - 2 && x <= v.left + 2 && y >= v.top && y <= v.bottom) return { kind: 'col', vu: v };
    }
    for (let i = 0; i + 1 < g.length; i++) {
      const a = g[i].r;
      const b = g[i + 1].r;
      if (y >= a.bottom - 2 && y <= b.top + 2 && x >= a.left && x <= a.right) return { kind: 'row', a: g[i].k, b: g[i + 1].k, ra: a, rb: b, i };
    }
    return null;
  },

  bindResize() {
    const grid = $('.an-grid');
    let drag = null;
    grid.addEventListener('pointermove', (e) => {
      if (drag) return;
      const edge = e.target === grid ? this.edgeAt(e.clientX, e.clientY) : null;
      grid.style.cursor = edge ? (edge.kind === 'col' ? 'col-resize' : 'row-resize') : '';
    });
    grid.addEventListener('pointerleave', () => {
      if (!drag) grid.style.cursor = '';
    });
    grid.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target !== grid) return;
      const edge = this.edgeAt(e.clientX, e.clientY);
      if (!edge) return;
      e.preventDefault();
      const z = this.sizes();
      const g = this.graphs(this.shown());
      // every graph gets its share now, so that the others keep their heights
      const rows = { ...z.rows };
      g.forEach((k, i) => {
        rows[k] = this.weight(k, i, z);
      });
      if (edge.kind === 'row') {
        // the shares follow the heights the two panels have now
        const sum = rows[edge.a] + rows[edge.b];
        const h = edge.ra.height + edge.rb.height;
        rows[edge.a] = (sum * edge.ra.height) / h;
        rows[edge.b] = sum - rows[edge.a];
        drag = { ...edge, y0: e.clientY, sum, h, ha: edge.ra.height };
      } else drag = { ...edge, x0: e.clientX, w0: edge.vu.width, max: Math.min(320, grid.clientWidth * 0.45) };
      this.draft = { rows, vu: z.vu };
      grid.setPointerCapture(e.pointerId);
      document.documentElement.classList.add('viz-resizing');
      document.documentElement.style.cursor = drag.kind === 'col' ? 'col-resize' : 'row-resize';
    });
    grid.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const d = this.draft;
      if (drag.kind === 'row') {
        const ha = Math.min(drag.h - this.ROW_MIN, Math.max(this.ROW_MIN, drag.ha + e.clientY - drag.y0));
        d.rows[drag.a] = (drag.sum * ha) / drag.h;
        d.rows[drag.b] = drag.sum - d.rows[drag.a];
      } else d.vu = Math.min(drag.max, Math.max(40, drag.w0 - (e.clientX - drag.x0)));
      this.layout();
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      document.documentElement.classList.remove('viz-resizing');
      document.documentElement.style.cursor = '';
      grid.style.cursor = '';
      const d = this.draft;
      this.draft = null;
      setSetting('vizSizes', { rows: d.rows, vu: d.vu ? Math.round(d.vu) : 0 });
    };
    grid.addEventListener('pointerup', end);
    grid.addEventListener('pointercancel', end);
    // a double click on a border: the sizes it divides as at first
    grid.addEventListener('dblclick', (e) => {
      if (e.target !== grid) return;
      const edge = this.edgeAt(e.clientX, e.clientY);
      if (!edge) return;
      const z = this.sizes();
      if (edge.kind === 'col') setSetting('vizSizes', { rows: z.rows, vu: 0 });
      else setSetting('vizSizes', { rows: {}, vu: z.vu });
    });
  },

  // The window of the choice: a switch for each panel, arrows for the graphs' order
  open() {
    const old = $('#vizSet');
    if (old) old.remove();
    const d = document.createElement('dialog');
    d.id = 'vizSet';
    d.className = 'viz-set';
    const render = (focus, k0) => {
      const on = this.list();
      const g = this.graphs(on);
      const fixed = this.hifi();
      // the graphs shown in their order, then the rest; the Hi-Fi layout: no plugins
      const graphs = [...g, ...this.graphs(this.all()).filter((k) => !g.includes(k))].filter((k) => !fixed || !vizIsExt(k));
      const row = (k, i) => {
        const name = esc(this.label(k));
        const shown = on.includes(k);
        const mv = (dir, off) =>
          `<button type="button" class="icon-btn fx-mv ${dir}" data-mv="${dir}" data-k="${esc(k)}" title="${esc(T(`fx.${dir}`))}" aria-label="${esc(T(`fx.${dir}`))}"${off ? ' disabled' : ''}><svg><use href="#i-chev"/></svg></button>`;
        const moves = i === undefined || fixed ? '' : `<span class="fx-moves">${mv('up', !shown || i === 0)}${mv('down', !shown || i >= g.length - 1)}</span>`;
        // one panel at least stays
        const last = shown && on.length === 1;
        const tag = vizIsExt(k) ? ` <span class="viz-set-tag">${esc(T('viz.plugin'))}</span>` : '';
        return `<div class="set-row"><span class="set-label">${name}${tag}</span>${moves}<label class="switch"><input type="checkbox" data-k="${esc(k)}" aria-label="${name}"${shown ? ' checked' : ''}${last ? ' disabled' : ''} /><span></span></label></div>`;
      };
      const more = fixed ? '' : `<p class="viz-set-more"><button type="button" class="link-btn" data-more>${esc(T('viz.more'))}</button></p>`;
      // the source: the player, or an input (the system's default, or one of them by name)
      const cur = state.settings.vizInput === 'mic' ? `mic:${state.settings.vizInputDevice || ''}` : 'player';
      const opts = [['player', T('vin.player')], ['mic:', T('vin.default')]];
      vizInput.devices.forEach((dv, i) => {
        if (dv.deviceId && dv.deviceId !== 'default') opts.push([`mic:${dv.deviceId}`, dv.label || T('vin.inputN', { n: i + 1 })]);
      });
      if (!opts.some(([v]) => v === cur)) opts.push([cur, T('vin.input')]);
      const source = vizInput.able
        ? `<div class="viz-set-source"><label class="set-label" for="vizSource">${esc(T('vin.source'))}</label><select class="select" id="vizSource">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select><p class="muted tiny">${esc(T('vin.hint'))}</p></div>`
        : '';
      d.innerHTML = `<h3>${esc(T('viz.title'))}</h3>${source}<p class="muted tiny">${esc(T(fixed ? 'viz.hintHifi' : 'viz.hint'))}</p><div class="viz-set-list">${row('stats')}${graphs.map(row).join('')}${row('vu')}</div>${more}<div class="viz-set-btns"><button type="button" class="btn primary" data-close>${esc(T('hifi.done'))}</button></div>`;
      // the control just used keeps the focus (or the row's other one, when it went disabled)
      if (focus) (d.querySelector(`${focus}:not(:disabled)`) || d.querySelector(`[data-k="${CSS.escape(k0)}"]:not(:disabled)`))?.focus();
    };
    render();
    document.body.appendChild(d);
    // the inputs' names, when the system gives them (after the first permission)
    if (vizInput.able) vizInput.listDevices().then(() => d.isConnected && render());
    d.addEventListener('change', (e) => {
      if (e.target.id === 'vizSource') {
        const v = e.target.value;
        if (v === 'player') vizInput.set('player');
        else vizInput.set('mic', v.slice(4));
        return;
      }
      const t = e.target.closest('input[data-k]');
      if (!t) return;
      const k = t.dataset.k;
      const on = this.list().filter((x) => x !== k);
      if (t.checked) on.push(k);
      setSetting('vizPanels', on);
      render(`input[data-k="${CSS.escape(k)}"]`, k);
    });
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mv]');
      if (b) {
        const k = b.dataset.k;
        const on = this.list();
        const g = this.graphs(on);
        const i = g.indexOf(k);
        const j = i + (b.dataset.mv === 'up' ? -1 : 1);
        if (i < 0 || j < 0 || j >= g.length) return;
        [g[i], g[j]] = [g[j], g[i]];
        setSetting('vizPanels', [...on.filter((x) => !vizIsGraph(x)), ...g]);
        render(`[data-mv="${b.dataset.mv}"][data-k="${CSS.escape(k)}"]`, k);
        return;
      }
      if (e.target.closest('[data-more]')) {
        d.close();
        setSetting('plugTab', 'external');
        showView('plugins');
        $('#plugTabs .tab[data-plug="external"]')?.click();
        return;
      }
      if (e.target.closest('[data-close]') || e.target === d) d.close();
    });
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }
};

// ---------------------------------------------------------------------------
// The Analyzer's spectrum and oscilloscope in a window of their own: the button in the
// panel's corner opens it, the one in the window's corner (or closing it) brings the view
// back. window.open gives an empty page of this origin (in Tauri: main_window in main.rs
// and window.open in tauri-api.js); this page draws into its canvas in its own loop, so no
// audio data has to travel between windows.
// A panel of the Visualizer over the whole screen: the panel covers the player's window and the
// window goes full screen (api.setFullscreen in the desktop app, the page's own full screen in
// a browser and on Android). Back: its button, Escape (also from a plugin's page: extPlugins),
// another screen of the player, or the system ending the full screen (macOS: its green button)
const vizFull = {
  win: window,
  doc: document,
  get menu() {
    return vizFullMenu;
  },
  get demo() {
    return vizDemo;
  },
  get clock() {
    return vizClock;
  },
  get zones() {
    return vizZones;
  },
  settings: (id) => extPlugins.openSettings(id),
  title: () => '', // of a window of its own (vizWin)

  // to another screen: the window leaves the full screen for a moment, the panel stays over it
  async move(screen) {
    const el = this.el;
    if (!el) return;
    this.settled = false; // the system's end of the full screen is not the user's now
    await api.fullscreenTo(this.title(), screen);
    await new Promise((r) => setTimeout(r, 400));
    if (this.el !== el) return;
    this.settled = true;
    if (this === vizFull) this.native = true; // (of a window's: a function)
    vizStart();
  },
  el: null,
  native: false, // the window went full screen for it (and goes back with it)
  settled: false, // past the system's animation into full screen

  label(el) {
    const b = el && el.querySelector('.viz-full-btn');
    if (!b) return;
    const on = this.el === el;
    b.title = T(on ? 'an.fullscreenExit' : 'an.fullscreen');
    b.setAttribute('aria-label', b.title);
    b.querySelector('use').setAttribute('href', on ? '#i-fullscreen-exit' : '#i-fullscreen');
    vizName.sync(el);
  },

  // A quick swipe across a full-screen visualization with a finger: to the left the next song (or
  // radio channel), to the right the one before. Over a plugin its page tells (ext-boot.js: swipe)
  // Down: back from the full screen, as with a video
  swipe(dir, down = false) {
    if (!this.el) return;
    if (down) return this.exit();
    if (dir < 0) next(false);
    else prev();
    vizTools.poke(this.el);
  },

  bindSwipe(el) {
    if (el.swipeBound) return;
    el.swipeBound = true;
    // touch events: a pointer's are cancelled once the browser takes an upright move for scrolling
    let start = null;
    el.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      const skip = this.el !== el || e.touches.length > 1 || e.target.closest('button, .viz-tools, .now-viz-menu');
      start = skip ? null : { x: t.clientX, y: t.clientY, t: e.timeStamp };
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y, dt = e.timeStamp - start.t;
      const fromTop = start.y < 48; // the system's own swipe, which shows its bars
      start = null;
      if (dt > 700) return;
      if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) this.swipe(dx);
      else if (!fromTop && dy > 90 && dy > 2 * Math.abs(dx)) this.swipe(0, true);
    }, { passive: true });
    el.addEventListener('touchcancel', () => (start = null));
  },

  // the plugin only for the full screen that is chosen as its look, '' when none is (or it went)
  look() {
    const v = String(state.settings.vizOverlay || '');
    return v.startsWith('ext:') && extPlugins.fullOnly(v.slice(4)) ? v.slice(4) : '';
  },

  // another look chosen in the menu, while in the full screen: to that plugin, or from it back to
  // the visualization it came over
  relook() {
    const el = this.el;
    if (!el) return;
    const id = this.look();
    const base = this.only(el) ? el.vizFrom : el;
    if (id) {
      if (!this.only(el) || el.dataset.ext !== id) extPlugins.openFull(id, base);
    } else if (this.only(el) && base && base.isConnected) this.enter(base);
  },

  async enter(el) {
    if (!this.only(el) && this.look()) return extPlugins.openFull(this.look(), el);
    // from one to another: the window stays in the full screen
    const kept = !!this.el && this.native;
    if (this.el) this.exit(true);
    this.bindSwipe(el);
    this.el = el;
    this.settled = false;
    el.classList.add('viz-full');
    this.label(el);
    this.overlay();
    vizTools.poke(el);
    vizStart(); // drawn again at its new size, also with nothing playing
    vizDemo.start();
    this.native = kept;
    try {
      if (api.setFullscreen) {
        if (!(await api.isFullscreen())) {
          await api.setFullscreen(true);
          this.native = true;
        }
      } else if (document.fullscreenEnabled && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        this.native = true;
      }
    } catch {
      /* the panel still covers the window */
    }
    setTimeout(() => {
      if (this.el !== el) return;
      this.settled = true;
      vizStart();
    }, 1200);
  },

  // Now Playing's visualization over the whole screen, from any screen of the player (the button in
  // the top bar); with its end back to where it was started
  from: '',
  fromDesk: false,
  now() {
    if (!currentTrack() && !currentStation) return;
    const from = state.view;
    const id = nowViz.cur();
    // shown in a window of its own: back into the player first
    if (id.startsWith('ext:') && extPlugins.wins[`view:${id.slice(4)}`]) extPlugins.toggle(id.slice(4), false);
    // over the Amiga theme's desktop: the player's own views come to the front meanwhile
    this.fromDesk = amigaMode.on && !amigaMode.out;
    if (this.fromDesk) amigaMode.leave();
    if (from !== 'now') this.quietly('now');
    this.enter($('#nowViz'));
    this.from = from === 'now' ? '' : from;
  },

  // another screen, which the way back does not remember
  quietly(view) {
    const was = backNav.going;
    backNav.going = true;
    try {
      showView(view);
    } finally {
      backNav.going = was;
    }
  },

  async exit(stay = false) {
    const el = this.el;
    if (!el) return;
    this.el = null;
    vizDemo.stop();
    el.classList.remove('viz-full', 'cursor-idle');
    vizFullMenu.close();
    this.overlay();
    vizTools.cursor(el, false);
    this.label(el);
    vizTools.poke(el);
    vizStart();
    if (this.only(el)) extPlugins.fullGone(el.dataset.ext);
    if (!stay && this.fromDesk) {
      this.fromDesk = false;
      if (state.view === 'now') amigaMode.back();
    }
    if (!stay && this.from) {
      const back = this.from;
      this.from = '';
      if (state.view === 'now') this.quietly(back); // not when another screen ended it
    }
    if (stay || !this.native) return;
    this.native = false;
    try {
      if (api.setFullscreen) await api.setFullscreen(false);
      else if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* already back */
    }
  },

  toggle(el) {
    return this.el === el ? this.exit() : this.enter(el);
  },

  // a plugin made only for the full screen, a picture of its own: nothing goes over it, and it
  // takes no part in the demo mode (extPlugins.openFull)
  only: (el) => !!el && el.classList.contains('ext-full-only'),

  // what goes over the full-screen panel (settings.vizOverlay): modern, classic or none
  overlay() {
    const set = state.settings.vizOverlay || 'modern';
    const v = this.only(this.el) ? 'none' : !this.el ? '' : set.startsWith('ext:') ? 'modern' : set;
    document.body.classList.toggle('viz-full-on', !!this.el);
    extTicker.place();
    document.body.classList.toggle('viz-full-modern', v === 'modern');
    document.body.classList.toggle('viz-full-classic', v === 'classic');
    document.body.classList.toggle('viz-full-orbit', v === 'orbit');
    orbit.set(v === 'orbit');
    vizInfo.on = v === 'modern';
    $('#vizInfo').classList.toggle('hidden', !vizInfo.on);
    if (vizInfo.on) {
      vizInfo.paint();
      vizInfo.time(media.currentTime || 0, media.duration, isLive());
    }
    // the panel's buttons above the player bar
    if (v === 'classic') document.body.style.setProperty('--viz-bar-h', `${$('#player').offsetHeight}px`);
    vizClock.set(!!this.el && !this.only(this.el));
    vizZones.sync();
  },

  bind() {
    for (const b of $$('.viz-full-btn')) {
      const panel = b.closest('.an-panel, .now-viz');
      if (panel.classList.contains('ext-panel')) continue; // ensureExt
      b.addEventListener('click', () => this.toggle(panel));
    }
    vizDblClick(document, (panel) => this.toggle(panel));
    document.addEventListener(
      'keydown',
      (e) => {
        if (this.el && e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (vizFullMenu.open) vizFullMenu.close(); // first the menu or a plugin's settings, then the full screen
          else if (!extPlugins.closeSettings()) this.exit();
        }
      },
      true
    );
    // a click beside a plugin's settings closes them (over a plugin's page: extPlugins, 'press')
    document.addEventListener('pointerdown', (e) => {
      if (this.el && !e.composedPath().some((n) => n.classList && n.classList.contains('ext-overlay'))) extPlugins.closeSettings();
    });
    // the full screen ended by the system: the panel goes back too
    document.addEventListener('fullscreenchange', () => {
      if (this.el && this.native && !api.setFullscreen && !document.fullscreenElement) {
        this.native = false;
        this.exit();
      }
    });
    let t = 0;
    window.addEventListener('resize', () => {
      if (this.el) vizStart();
      if (!this.el || !this.native || !api.isFullscreen) return;
      clearTimeout(t);
      t = setTimeout(async () => {
        if (this.el && this.native && this.settled && !(await api.isFullscreen())) {
          this.native = false;
          this.exit();
        }
      }, 500);
    });
  }
};

// A shortcut pressed where the player does not see it (a plugin's page, a window of its own with a
// visualization): only those of the playback, the volume and the views, nothing that deletes or opens
function playerKey(k) {
  const mod = !!(k.ctrl || k.meta);
  if (typeof k.key !== 'string' || !/^( |Arrow(Left|Right|Up|Down)|[1-8,.msrlf])$/i.test(k.key)) return false;
  if (mod && !/^Arrow(Left|Right)$/.test(k.key)) return false;
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, ctrlKey: !!k.ctrl, metaKey: !!k.meta, shiftKey: !!k.shift, bubbles: true, cancelable: true }));
  return true;
}

// A double click on a visualization: its full screen, or back from it, as with its button (over a
// plugin's page: extPlugins, 'full'). A single click on the spectrum and the oscilloscope shows
// their next type, so it waits a moment for the second one.
const VIZ_DBL = 280;
function vizClicks(canvas, step) {
  let t = 0;
  canvas.addEventListener('click', (e) => {
    clearTimeout(t);
    if (e.detail < 2 && !canvas.closest('.viz-full')) t = setTimeout(step, VIZ_DBL); // there: vizZones
  });
}
function vizDblClick(doc, toggle) {
  doc.addEventListener('dblclick', (e) => {
    const panel = e.target.closest('.an-panel, .now-viz');
    if (!panel || !panel.querySelector('.viz-full-btn') || panel.classList.contains('popped')) return;
    if (e.target.closest('button, input, select, a, .viz-tools, .now-viz-menu, .viz-popped')) return;
    e.preventDefault();
    toggle(panel);
  });
}

// A finger that scrolls a list and comes over a slider does not change it: the slider moves only
// once the finger goes clearly sideways (a tap still sets it). Only where there is something to
// scroll, so the song's position and the volume answer at once. The plugins' settings have the
// same (slideGuard in ext-boot.js: a page of its own, a change here belongs there too).
function bindSlideGuard() {
  let g = null; // { el, value, x, y, way: '' | 'slide' | 'scroll' }
  const scrolls = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return true;
    }
    return false;
  };
  const opt = { capture: true, passive: true };
  document.addEventListener('pointerdown', (e) => {
    const el = e.target;
    g = e.pointerType === 'touch' && el.matches && el.matches('input[type="range"]') && scrolls(el) ? { el, value: el.value, x: e.clientX, y: e.clientY, way: '' } : null;
  }, opt);
  document.addEventListener('pointermove', (e) => {
    if (!g || g.way) return;
    const [dx, dy] = [Math.abs(e.clientX - g.x), Math.abs(e.clientY - g.y)];
    if (Math.max(dx, dy) >= 8) g.way = dx > dy * 1.5 ? 'slide' : 'scroll';
  }, opt);
  document.addEventListener('pointerup', () => {
    if (!g || g.way) return;
    const { el, value, want } = g; // a tap: what the slider wanted at the touch
    g = null;
    if (want === undefined || want === value) return;
    el.value = want;
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  }, opt);
  document.addEventListener('pointercancel', () => {
    if (g && !g.way) g.way = 'scroll';
  }, opt);
  for (const type of ['input', 'change']) {
    document.addEventListener(type, (e) => {
      if (!g || e.target !== g.el || g.way === 'slide') return;
      if (g.el.value !== g.value) g.want = g.el.value;
      g.el.value = g.value;
      e.stopImmediatePropagation();
    }, true);
  }
}

// The buttons of a panel show while the mouse moves over it (or a finger touches it) and go
// after IDLE ms of nothing; over a full-screen panel after settings.vizToolsSec, and the pointer
// goes too. With settings.vizToolsKeep the full screen's buttons only fade (styles.css: .keep).
// The full screen's menu sets it (vizFullMenu.renderTools). A plugin's page
// says when the mouse moves over it (extPlugins: 'activity'), as its events stay in its iframe
const vizTools = {
  IDLE: 1000,
  SECS: [1, 30, 1], // settings.vizToolsSec: from, to, step
  CLEAR: [0, 90, 5], // settings.vizToolsClear
  finger: false, // the last touch of the screen was a finger's

  // a number of the settings within its limits
  num(key, [lo, hi], def) {
    const n = Number(state.settings[key]);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
  },
  secs() {
    return this.num('vizToolsSec', this.SECS, 5);
  },
  clear() {
    return this.num('vizToolsClear', this.CLEAR, 60);
  },

  poke(panel) {
    const t = panel && panel.querySelector('.viz-tools');
    const name = panel && panel.querySelector('.viz-name');
    if (!t && !name) return;
    if (panel.classList.contains('viz-full')) vizFullOf(panel).zones.sync();
    const zones = panel.querySelector('.viz-zones');
    for (const x of [t, name, zones]) if (x) x.classList.remove('idle');
    if (t) {
      t.classList.toggle('keep', !!state.settings.vizToolsKeep);
      t.style.setProperty('--idle', String(1 - this.clear() / 100));
    }
    if (panel.classList.contains('cursor-idle')) {
      panel.classList.remove('cursor-idle');
      this.cursor(panel, false);
    }
    clearTimeout(panel.vizIdle);
    panel.vizIdle = setTimeout(() => {
      // not while the mouse rests on the buttons themselves or a menu of theirs is open (a button
      // tapped with a finger stays :hover until the next tap elsewhere)
      if ((!this.finger && t && t.matches(':hover')) || panel.classList.contains('menu-open')) {
        this.poke(panel);
        return;
      }
      for (const x of [t, panel.querySelector('.viz-name'), panel.querySelector('.viz-zones')]) if (x) x.classList.add('idle');
      if (panel.classList.contains('viz-full')) {
        panel.classList.add('cursor-idle');
        this.cursor(panel, true);
      }
    }, panel.classList.contains('viz-full') ? this.secs() * 1000 : this.IDLE);
  },

  // the pointer over a plugin's page: only that page can hide it
  cursor(panel, hide) {
    for (const f of panel.querySelectorAll('.ext-box .frame')) if (f.contentWindow) f.contentWindow.postMessage({ mm: 1, type: 'cursor', hide: !!hide }, '*');
  },

  pokeAll() {
    for (const p of $$('.an-grid .an-panel')) this.poke(p);
  },

  bind() {
    const who = (e) => {
      if (e.pointerType) this.finger = e.pointerType === 'touch';
    };
    for (const type of ['pointerdown', 'pointermove']) document.addEventListener(type, who, { capture: true, passive: true });
    const on = (e) => {
      const p = e.target.closest && e.target.closest('.an-panel, .now-viz, .pl-viz');
      if (p) this.poke(p);
    };
    for (const el of [$('.an-grid'), $('#nowViz'), $('#miniViz')]) {
      if (!el) continue;
      el.addEventListener('pointermove', on);
      el.addEventListener('pointerdown', on);
      el.addEventListener('focusin', on);
    }
  }
};

// The name over every panel with a visualization, top left: what it shows, and under it the
// variant shown (a plugin's page tells it: ext-boot.js, 'variant'; of the spectrum and the
// oscilloscope their type). It comes and goes with the panel's buttons (vizTools).
const vizName = {
  of(panel) {
    const id = vizFullMenu.pluginOf(panel);
    const demo = vizFullOf(panel).demo;
    if (id) {
      const r = extPlugins.rec(id);
      const p = demo.covers(panel) ? demo.page : Object.values(extPlugins.wins).find((w) => (w.panel || w.w) && !w.demo && w.el === panel && w.id === id);
      return { name: (r && r.name) || id, variant: (p && p.variant) || '', id };
    }
    if (panel.classList.contains('vu-panel')) return { name: 'VU', variant: '' };
    const host = vizHosts.find((h) => h.el() === panel);
    const cur = host ? host.cur() : panel.classList.contains('spec-panel') ? 'spec' : 'scope';
    const kind = cur === 'spec' ? 'spec' : 'scope';
    // Now playing's small oscilloscope has no types (but in the demo mode)
    const plain = host === nowViz && cur === 'scope' && demo.types.scope === undefined;
    const list = kind === 'spec' ? SPEC_TYPES : SCOPE_TYPES;
    const type = plain ? null : list[demo.type(kind)] || list[0];
    return { name: T(kind === 'spec' ? 'an.spectrum' : 'an.scope'), variant: type ? T(`vis.${kind}.${type.id}`) : '', lr: kind === 'scope' && !!type && demo.type('scope') === 0 };
  },

  sync(panel) {
    if (!panel) return;
    if (panel === vizFull.el) orbit.name();
    let el = panel.querySelector(':scope > .viz-name');
    if (!el) {
      el = document.createElement('div');
      el.className = 'viz-name idle';
      el.innerHTML = '<b></b><span></span>';
      panel.appendChild(el);
    }
    const o = this.of(panel);
    setText(el.firstChild, o.name);
    setText(el.lastChild, o.variant);
    el.classList.toggle('lr', !!o.lr); // the colours of the left and the right channel
    // the gear: the plugin's settings, in full screen the menu of the full screen
    panel.classList.toggle('has-plugin', !!o.id);
    const gear = panel.querySelector('.viz-set-btn');
    if (gear) {
      gear.title = T(panel.classList.contains('viz-full') ? 'full.settings' : 'ext.settings');
      gear.setAttribute('aria-label', gear.title);
    }
  },

  syncAll() {
    for (const p of $$('.an-grid .an-panel, #nowViz, #miniViz')) this.sync(p);
    for (const f of vizWins) if (f.el) this.sync(f.el);
  }
};

// A visualization chooser: a panel that shows one of several visualizations: its own drawn ones
// (the small oscilloscope, the Visualizer's spectrum or oscilloscope with their type and colours)
// or a visualizer plugin, its page in the panel as in a panel of the Visualizer
// (extPlugins.syncHosts). Its buttons (top right, gone after a while as a panel's): the previous
// one, a menu of them all, the next one (and full screen where the panel has it).
// o: { key (its setting), el, canvas, box, popped, back, pick, prev, next, pop, menu (selectors),
//      kind ('now' | 'mini': the plugin page's key), own() (its own visualizations),
//      seen() (the panel is on the screen), tall(k) (as tall as a picture) }
function vizChooser(o) {
  return {
    o,
    open: false,
    kind: o.kind,
    el: () => $(o.el),
    box: () => $(o.box),

    list() {
      const out = o.own();
      if (typeof extPlugins !== 'undefined') for (const v of extPlugins.visualizers()) out.push({ k: `ext:${v.id}`, label: v.name, ext: true });
      return out;
    },

    // the one shown: the one chosen, while it is there (a plugin taken away: the first one)
    cur() {
      const l = this.list();
      const k = state.settings[o.key];
      return l.some((x) => x.k === k) ? k : l[0].k;
    },

    seen() {
      const el = this.el();
      // full screen (position: fixed) has no offsetParent: it is seen all the same
      return !!el && o.seen() && (isShown(el) || el.classList.contains('viz-full'));
    },

    set(k) {
      if (vizDemo.covers(this.el())) {
        vizDemo.uncover();
        vizDemo.wait(); // the one chosen, for the time set
      }
      if (k !== state.settings[o.key]) setSetting(o.key, k);
    },

    step(d) {
      const l = this.list();
      const i = Math.max(0, l.findIndex((x) => x.k === this.cur()));
      this.set(l[(i + d + l.length) % l.length].k);
    },

    apply() {
      const el = this.el();
      if (!el) return;
      const k = this.cur();
      const ext = k.startsWith('ext:');
      // a plugin's box and whether its page is in a window of its own: extPlugins.syncHosts
      el.classList.toggle('tall', !!(o.tall && o.tall(k)));
      $(o.canvas).classList.toggle('hidden', ext);
      if (!ext) {
        el.classList.remove('popped');
        $(o.box).classList.add('hidden');
        $(o.popped).classList.add('hidden');
      }
      const item = this.list().find((x) => x.k === k);
      const pick = $(o.pick);
      pick.title = `${T('now.viz.choose')}: ${item ? item.label : ''}`;
      pick.setAttribute('aria-label', pick.title);
      pick.querySelector('use').setAttribute('href', k === 'spec' ? '#i-stats' : '#i-wave');
      if (this.open) this.render();
      if (typeof extPlugins !== 'undefined') extPlugins.syncHosts();
      vizName.sync(el);
      if (typeof vizStart === 'function') vizStart(); // drawn at once, also with nothing playing
    },

    render() {
      const cur = this.cur();
      const item = (x) =>
        `<button type="button" role="menuitemradio" aria-checked="${x.k === cur}" data-k="${esc(x.k)}"><span class="nvm-dot"></span><span>${esc(x.label)}</span></button>`;
      const l = this.list();
      const own = l.filter((x) => !x.ext);
      const ext = l.filter((x) => x.ext);
      $(o.menu).innerHTML =
        own.map(item).join('') +
        (ext.length ? `<div class="nvm-head">${esc(T('now.viz.plugins'))}</div>${ext.map(item).join('')}` : '') +
        `<div class="nvm-sep"></div><button type="button" class="nvm-more" data-more>${esc(T('viz.more'))}</button>`;
    },

    show() {
      this.open = true;
      this.render();
      $(o.menu).classList.remove('hidden');
      $(o.pick).setAttribute('aria-expanded', 'true');
      this.el().classList.add('menu-open');
      const on = $(`${o.menu} [aria-checked="true"]`) || $(`${o.menu} button`);
      if (on) on.focus({ preventScroll: true });
    },

    close() {
      if (!this.open) return;
      this.open = false;
      $(o.menu).classList.add('hidden');
      $(o.pick).setAttribute('aria-expanded', 'false');
      this.el().classList.remove('menu-open');
    },

    bind() {
      const el = this.el();
      if (!el) return;
      $(o.prev).addEventListener('click', () => this.step(-1));
      $(o.next).addEventListener('click', () => this.step(1));
      $(o.pick).addEventListener('click', () => (this.open ? this.close() : this.show()));
      const pop = $(o.pop);
      pop.classList.toggle('hidden', !vizPop.able);
      pop.addEventListener('click', () => {
        if (vizFull.el === el) vizFull.exit();
        const k = this.cur();
        if (k.startsWith('ext:')) extPlugins.toggle(k.slice(4), true);
        else vizPop.open(k === 'spec' ? 'spec' : 'scope');
      });
      $(o.back).addEventListener('click', () => {
        const k = this.cur();
        if (k.startsWith('ext:')) extPlugins.toggle(k.slice(4), false);
      });
      const menu = $(o.menu);
      menu.addEventListener('click', (e) => {
        if (e.target.closest('[data-more]')) {
          this.close();
          if (state.mini && api.setMini) api.setMini(false); // the plugins are in the full window
          setSetting('plugTab', 'external');
          showView('plugins');
          const tab = $('#plugTabs .tab[data-plug="external"]');
          if (tab) tab.click();
          return;
        }
        const b = e.target.closest('[data-k]');
        if (!b) return;
        this.set(b.dataset.k);
        this.close();
      });
      menu.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const bs = [...menu.querySelectorAll('button')];
        const i = bs.indexOf(document.activeElement);
        const nx = bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length];
        if (nx) nx.focus();
      });
      document.addEventListener('pointerdown', (e) => {
        if (!this.open) return;
        const path = e.composedPath();
        if (!path.includes(menu) && !path.includes($(o.pick))) this.close();
      });
      document.addEventListener(
        'keydown',
        (e) => {
          if (this.open && e.key === 'Escape') {
            e.stopPropagation();
            this.close();
            $(o.pick).focus();
          }
        },
        true
      );
      this.apply();
      vizTools.poke(el);
    }
  };
}

// Now Playing's: the small oscilloscope it always had (a strip), or the others (as tall as a picture)
const nowViz = vizChooser({
  key: 'nowViz',
  kind: 'now',
  el: '#nowViz',
  canvas: '#scopeSmall',
  box: '#nowVizBox',
  popped: '#nowVizPopped',
  back: '#nowVizBack',
  pick: '#nowVizPick',
  prev: '#nowVizPrev',
  next: '#nowVizNext',
  pop: '#nowVizPop',
  menu: '#nowVizMenu',
  own: () => [
    { k: 'scope', label: T('now.viz.scope') },
    { k: 'spec', label: T('now.viz.spec') },
    { k: 'anscope', label: T('now.viz.anScope') }
  ],
  seen: () => state.view === 'now' && !state.mini && !state.strip,
  tall: (k) => k !== 'scope'
});

// The mini player's: the Visualizer's spectrum or oscilloscope, or a plugin
const miniViz = vizChooser({
  key: 'miniViz',
  kind: 'mini',
  el: '#miniViz',
  canvas: '#miniVizCanvas',
  box: '#miniVizBox',
  popped: '#miniVizPopped',
  back: '#miniVizBack',
  pick: '#miniVizPick',
  prev: '#miniVizPrev',
  next: '#miniVizNext',
  pop: '#miniVizPop',
  menu: '#miniVizMenu',
  own: () => [
    { k: 'spec', label: T('now.viz.spec') },
    { k: 'scope', label: T('now.viz.anScope') }
  ],
  seen: () => state.mini && state.settings.miniVizOn !== false
});

const vizHosts = [nowViz, miniViz];

// Full screen: what goes over the visualization (settings.vizOverlay): modern (the song's title
// and artist large, a thin line of where it is with its time), classic (the player bar as the
// theme draws it) or none. The gear among a full-screen panel's buttons opens a menu of them,
// with the plugin's settings when the panel shows a plugin.
const VI_TITLE_MIN = 14; // px: a title that would need smaller letters than this slides
const vizInfo = {
  on: false,
  ro: null,
  el: () => $('#vizInfo'),
  title: '',
  artist: '',

  song(title, artist) {
    this.title = title || '';
    this.artist = artist || '';
    if (this.on) this.paint();
  },

  paint() {
    const el = this.el();
    const t = el.querySelector('.vi-title');
    if (!t.firstElementChild || t.textContent !== this.title) {
      const span = document.createElement('span'); // the text, which can slide
      span.className = 'marq';
      span.textContent = this.title;
      t.replaceChildren(span);
    }
    setText(el.querySelector('.vi-artist'), this.artist);
    this.fit();
    if (!this.ro) {
      this.ro = new ResizeObserver(() => this.fit()); // the screen turned, the window resized
      this.ro.observe(t);
    }
  },

  // A title longer than its room (settings.vizTitle): smaller letters so all of it fits, or the
  // full size sliding to its end and back; one that fits keeps the full size
  fit() {
    const t = this.el().querySelector('.vi-title');
    const span = t.firstElementChild;
    if (!this.on || !span) return;
    t.style.fontSize = '';
    const room = t.clientWidth;
    if (!room) return;
    let over = span.offsetWidth - room;
    if (over > 0 && state.settings.vizTitle !== 'scroll') {
      // measured again after each step: small letters are set wider than their size tells
      let size = parseFloat(getComputedStyle(t).fontSize);
      for (let i = 0; i < 6 && over > 0 && size > VI_TITLE_MIN; i++) {
        size = Math.max(VI_TITLE_MIN, Math.floor(((size * (room - 1)) / span.offsetWidth) * 10) / 10);
        t.style.fontSize = `${size}px`;
        over = span.offsetWidth - room;
      }
    }
    if (over > 0) {
      const dist = over + 2;
      t.style.setProperty('--marq-dist', `-${dist}px`);
      // about 30 px a second while moving, which takes 64 % of each pass
      t.style.setProperty('--marq-dur', `${Math.max(5, dist / 30 / 0.64).toFixed(1)}s`);
    }
    t.classList.toggle('marquee', over > 0);
  },

  get full() {
    return vizFull;
  },
  drag: null, // the line held: { id: the pointer, song, p: where, 0–1 }

  // The line pressed or dragged: the time there shows, the song goes there when it is let go.
  // #vizInfo lets clicks through to the visualization, only the line takes them (styles.css)
  bind() {
    const line = this.el().querySelector('.vi-line');
    const length = () => (isLive() || !(media.duration > 0) ? 0 : media.duration);
    const at = (e) => {
      const r = line.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
    };
    const show = () => {
      vizTools.poke(this.full.el); // the buttons stay meanwhile
      this.paintTime(this.drag.p * length(), length(), false);
    };
    const end = (go) => (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      line.classList.remove('held');
      // not in another song that began meanwhile
      if (go && length() && d.song === state.currentId) media.currentTime = d.p * length();
      updateTime();
    };
    line.addEventListener('pointerdown', (e) => {
      if (this.drag || e.button || !length()) return;
      e.preventDefault();
      line.setPointerCapture(e.pointerId);
      line.classList.add('held');
      this.drag = { id: e.pointerId, song: state.currentId, p: at(e) };
      show();
    });
    line.addEventListener('pointermove', (e) => {
      if (!this.drag) return vizTools.poke(this.full.el);
      if (e.pointerId !== this.drag.id) return;
      this.drag.p = at(e);
      show();
    });
    line.addEventListener('pointerup', end(true));
    line.addEventListener('pointercancel', end(false));
  },

  time(cur, dur, live) {
    if (this.on && !this.drag) this.paintTime(cur, dur, live);
  },

  paintTime(cur, dur, live) {
    const el = this.el();
    setText(el.querySelector('.vi-cur'), fmtTime(cur));
    setText(el.querySelector('.vi-dur'), live ? T('time.live') : fmtTime(dur));
    const p = live || !dur ? 0 : Math.max(0, Math.min(1, cur / dur));
    el.querySelector('.vi-line').style.setProperty('--p', `${(p * 100).toFixed(2)}%`);
    el.classList.toggle('live', !!live);
  }
};

// The time of day over a full-screen visualization (settings.vizClock), whatever draws it and
// whichever look goes over it: in the upper half, clear of the panel's buttons and its name above
// and of the song or the player bar below; in Orbit in the middle of its round window. Not over a
// plugin made only for the full screen: that is a picture of its own (with its own clock, as
// Automotive Fullscreen has).
const vizClock = {
  get full() {
    return vizFull;
  },
  on: false,
  t: 0,
  size: 1,
  pixels: false, // the pixel fonts are loaded
  ro: null,
  el: () => $('#vizClock'),
  // what stands at the bottom of the screen, '' when nothing does
  below: () => (vizInfo.on ? '#vizInfo .vi-row' : document.body.classList.contains('viz-full-classic') ? '#player' : ''),

  set(over) {
    const on = over && !!state.settings.vizClock;
    this.el().classList.toggle('hidden', !on);
    this.on = on;
    clearTimeout(this.t);
    if (!on) {
      if (this.ro) this.ro.disconnect();
      this.ro = null;
      return;
    }
    if (!this.ro) {
      // the screen turned, the window resized, the song's title or the player bar higher
      this.ro = new ResizeObserver(() => this.place());
      for (const sel of ['.viz-full', '#vizInfo', '#player']) {
        const x = this.full.doc.querySelector(sel);
        if (x) this.ro.observe(x);
      }
    }
    this.dress();
  },

  // How it looks (settings.vizClockLook): only what differs from these; read with bad values out
  LOOK: { color: '#ffffff', clear: 34, shadow: 100, soft: 100, font: 'system', weight: 300, size: 100, secs: false, h12: false },
  RANGES: { clear: [0, 90, 2], shadow: [0, 200, 5], soft: [20, 200, 5], weight: [100, 900, 100], size: [40, 200, 5] },
  COLORS: ['#ffffff', '#ffd9a0', '#ffb547', '#ff6b6b', '#7ee787', '#6cb6ff', '#000000'],
  FONTS: {
    system: ['System', '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI Variable Display", "Segoe UI", Roboto, system-ui, sans-serif'],
    rounded: ['Rounded', 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Varela Round", Nunito, system-ui, sans-serif'],
    serif: ['Serif', 'ui-serif, "New York", Georgia, "Noto Serif", serif'],
    mono: ['Mono', 'ui-monospace, "SF Mono", Menlo, Consolas, "Roboto Mono", monospace'],
    narrow: ['Narrow', '"Avenir Next Condensed", "Bahnschrift Condensed", "Arial Narrow", "Roboto Condensed", sans-serif-condensed, sans-serif'],
    block: ['Block', 'Impact, "Arial Black", "Roboto Black", sans-serif'],
    // the pixel fonts of the headlines' scroller (demoscroll.js), of one weight
    amiga: ['Amiga', '"Demo Topaz", monospace', true],
    c64: ['C64', '"Demo C64", monospace', true]
  },

  look() {
    const v = state.settings.vizClockLook || {};
    const o = { ...this.LOOK };
    if (/^#[0-9a-f]{6}$/i.test(v.color)) o.color = v.color.toLowerCase();
    if (Object.hasOwn(this.FONTS, v.font)) o.font = v.font;
    for (const [k, [lo, hi]] of Object.entries(this.RANGES)) if (Number.isFinite(v[k])) o[k] = Math.min(hi, Math.max(lo, v[k]));
    o.secs = v.secs === true;
    o.h12 = v.h12 === true;
    return o;
  },

  // one thing of it changed; done: kept too (not while a slider moves)
  change(k, v, done = true) {
    const o = { ...this.look(), [k]: v };
    for (const x of Object.keys(o)) if (o[x] === this.LOOK[x]) delete o[x];
    state.settings.vizClockLook = Object.keys(o).length ? o : null;
    if (done) return setSetting('vizClockLook', state.settings.vizClockLook);
    for (const c of [vizClock, ...[...vizWins].map((f) => f.clock)]) c.dress();
  },

  // the pixel fonts come from files, into the page the clock is in
  async loadFonts() {
    const { doc, win } = this.full;
    await demoScroll.fonts();
    if (doc !== document && !doc.clockFonts) {
      doc.clockFonts = Promise.all(['Demo Topaz', 'Demo C64'].map(async (name) => {
        doc.fonts.add(await new win.FontFace(name, `url("${new URL(`fonts/${DEMO_FONT_FILES[name]}`, location.href)}")`).load());
      })).catch((err) => console.warn('fonts of the clock', err));
    }
    await doc.clockFonts;
  },

  ratio: 84 / 290, // the picture's height to its width
  dress() {
    if (!this.on) return;
    const o = this.look();
    const [, family, pixel] = this.FONTS[o.font];
    const weight = pixel ? 400 : o.weight;
    const svg = this.el().querySelector('svg');
    const t = svg.querySelector('text');
    // !important: a theme with letters of its own does not change it
    for (const [k, v] of [['font-family', family], ['font-weight', weight], ['fill', o.color]]) t.style.setProperty(k, String(v), 'important');
    // the glow stands out from the digits: dark, light around dark digits
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(o.color.slice(i, i + 2), 16));
    const set = (cls, k, v) => svg.querySelector(cls).setAttribute(k, v);
    set('.vc-tint', 'flood-color', 0.299 * r + 0.587 * g + 0.114 * b < 90 ? '#fff' : '#000');
    set('.vc-near', 'stdDeviation', (4.5 * o.soft) / 100);
    set('.vc-far', 'stdDeviation', (12 * o.soft) / 100);
    set('.vc-near-a', 'slope', (0.7 * o.shadow) / 100);
    set('.vc-far-a', 'slope', (1.5 * o.shadow) / 100);
    set('.vc-digits-a', 'slope', 1 - o.clear / 100);
    this.tick();
    // the picture as large as the digits of this font: 8 is the widest, so it does not move
    const now = t.textContent;
    t.textContent = now.replace(/\d/g, '8');
    const w = t.getComputedTextLength() + 20;
    t.textContent = now;
    const c = (this.ctx ||= document.createElement('canvas').getContext('2d'));
    c.font = `${weight} 100px ${family}`;
    const m = c.measureText('0123456789');
    const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + 10;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    t.setAttribute('x', w / 2);
    t.setAttribute('y', m.actualBoundingBoxAscent + 5);
    const f = svg.querySelector('filter');
    for (const [k, v] of [['x', -80], ['y', -80], ['width', w + 160], ['height', h + 160]]) f.setAttribute(k, v);
    this.ratio = h / w;
    this.size = o.size / 100;
    this.place();
    if (pixel && !this.pixels) this.loadFonts().then(() => {
      this.pixels = true;
      this.dress();
    });
  },

  tick() {
    clearTimeout(this.t);
    if (!this.on) return;
    const o = this.look();
    const d = new Date();
    const h = d.getHours();
    const two = (n) => String(n).padStart(2, '0');
    const was = this.el().querySelector('text').textContent.length;
    const now = `${o.h12 ? h % 12 || 12 : two(h)}:${two(d.getMinutes())}${o.secs ? `:${two(d.getSeconds())}` : ''}`;
    setText(this.el().querySelector('text'), now);
    // at the next minute; looked at more often, as a computer that slept holds its timers
    const ms = d.getTime();
    this.t = setTimeout(() => this.tick(), o.secs ? 1000 - (ms % 1000) + 10 : Math.min(10000, 60000 - (ms % 60000) + 20));
    if (was && was !== now.length) this.dress(); // 9:59, 10:00
  },

  // the free height between the panel's buttons and the song or the player bar: [from, to]
  room() {
    const { doc, win, el } = this.full;
    const tools = el.querySelector('.viz-tools');
    const sel = this.below();
    const under = sel && doc.querySelector(sel);
    // the name has two lines
    return [(tools ? tools.getBoundingClientRect().top : 20) + 60, (under ? under.getBoundingClientRect().top : win.innerHeight) - 14];
  },

  // the part of the window left free by a settings sheet, the lower or the right half
  area() {
    const { win, doc } = this.full;
    const [W, H] = [win.innerWidth, win.innerHeight];
    const sheet = doc.querySelector('body > .ext-overlay.half, body > .viz-full-menu.sheet:not(.hidden)');
    if (!sheet) return [W, H];
    const r = sheet.getBoundingClientRect();
    return W > H ? [r.left, H] : [W, r.top];
  },

  // in the middle of the screen; higher or lower only where it would not fit there
  place() {
    if (!this.on || !this.full.el) return;
    const s = this.el().style;
    // as high as asked for, less where it would not fit
    const put = (x, y, h) => {
      const w = h / this.ratio;
      s.left = `${x - w / 2}px`;
      s.top = `${y - h / 2}px`;
      s.width = `${w}px`;
      s.height = `${h}px`;
      s.visibility = h < 20 ? 'hidden' : ''; // no room for it
    };
    if (orbit.on && this.full === vizFull) {
      const u = orbit.u;
      return put(orbit.cx, orbit.cy, Math.min(191 * this.size, 690 * this.ratio, 420) * u);
    }
    const [W, H] = this.area();
    const [top, low] = this.room();
    const bottom = Math.min(low, H - 14);
    const wish = Math.min(H * 0.45, Math.max(420, W * 0.6) * 0.29) * this.size;
    const h = Math.max(0, Math.min(bottom - top, wish, (W - 24) * this.ratio));
    put(W / 2, Math.max(top + h / 2, Math.min(bottom - h / 2, H / 2)), h);
  }
};

// A click on a full-screen visualization, whatever draws it and whichever look goes over it: on its
// left third the song before, in the middle play or pause, on its right third the next song. Thin
// signs in the three parts show with the panel's buttons (vizTools): the middle one what a click
// does now, play, pause, or stop for a radio. Orbit has buttons of its own: no signs there, and a
// click beside its buttons does nothing. A click waits a moment, as a double one ends the full screen; one that only closes a menu
// does nothing more. A finger has no hover to show the signs first: its tap only shows them, and
// one while they show does it. Not over a plugin made only for the full screen, it has its own controls.
const vizZones = {
  get full() {
    return vizFull;
  },
  t: 0,
  at: 0, // when the last click came
  last: { x: 0, y: 0 }, // and where
  todo: null, // what it does, once no second one came
  closing: false, // the press closes something open
  blind: false, // a finger's press while the signs were hidden: it only shows them
  down: null,

  now() {
    if (media.paused || media.ended || !hasSource()) return 'play';
    return isStreamSource() ? 'stop' : 'pause';
  },

  // the signs of the panel, made with the first full screen
  sync() {
    const panel = this.full.el;
    if (!panel || vizFull.only(panel)) return;
    let el = panel.querySelector(':scope > .viz-zones');
    if (!el) {
      el = panel.ownerDocument.createElement('div');
      el.className = 'viz-zones idle';
      el.setAttribute('aria-hidden', 'true');
      const sign = (d) => `<i><svg viewBox="0 0 100 100">${d}</svg></i>`;
      el.innerHTML =
        sign('<path d="M62 0L12 50L62 100M88 0L38 50L88 100"/>') +
        sign('<path data-is="play" d="M25 0L75 50L25 100"/><path data-is="pause" d="M32 0V100M68 0V100"/><path data-is="stop" d="M12 12H88V88H12z"/>') +
        sign('<path d="M12 0L62 50L12 100M38 0L88 50L38 100"/>');
      panel.appendChild(el);
    }
    const now = this.now();
    if (el.dataset.now !== now) el.dataset.now = now;
    // in the middle, as the clock they take the place of
    const [W, H] = this.full.clock.area();
    const [top, low] = this.full.clock.room();
    const bottom = Math.min(low, H - 14);
    const h = Math.max(0, Math.min(bottom - top, H * 0.22, W * 0.2));
    el.style.setProperty('--h', `${h}px`);
    el.style.setProperty('--y', `${Math.max(top, Math.min(bottom - h, H / 2 - h / 2))}px`);
  },

  // x: in the window's pixels
  part(x) {
    return Math.max(0, Math.min(2, Math.floor((x / Math.max(1, this.full.win.innerWidth)) * 3)));
  },

  // the part under the mouse lights up a little, over its whole height
  over(x) {
    const el = this.full.el && this.full.el.querySelector(':scope > .viz-zones');
    const part = this.part(x);
    if (el) [...el.children].forEach((c, i) => c.classList.toggle('over', i === part));
  },

  click(x, y) {
    const panel = this.full.el;
    if (!panel || vizFull.only(panel) || this.closing) return;
    const part = this.part(x);
    const now = performance.now();
    const second = Math.hypot(x - this.last.x, y - this.last.y) < 25 && now - this.at < VIZ_DBL;
    this.at = second ? 0 : now;
    this.last = { x, y };
    if (orbit.on && this.full === vizFull) return vizTools.poke(panel);
    if (second) { // a double click: the full screen ends
      clearTimeout(this.t);
      this.todo = null;
      return;
    }
    this.run(); // one still waiting is not lost with the next one
    if (this.blind) {
      vizTools.poke(panel);
      return;
    }
    // seen at once, before the wait for a second click is over
    const el = panel.querySelector(':scope > .viz-zones');
    if (el && el.children[part].animate) el.children[part].animate([{ backgroundColor: 'rgba(255, 255, 255, .22)' }, { backgroundColor: 'rgba(255, 255, 255, 0)' }], 450);
    vizTools.poke(panel);
    this.todo = () => {
      if (this.full.el !== panel) return;
      if (part < 1) prev();
      else if (part > 1) next(false);
      // with nothing to play it would leave for the radios
      else if (hasSource() || currentStation || currentTrack() || state.playlist.length) togglePlay();
      vizTools.poke(panel);
    };
    this.t = setTimeout(() => this.run(), VIZ_DBL);
  },

  run() {
    clearTimeout(this.t);
    const todo = this.todo;
    this.todo = null;
    if (todo) todo();
  },

  bind() {
    const { doc } = this.full;
    // before what is open closes with this press (capture)
    doc.addEventListener('pointerdown', (e) => {
      this.down = { x: e.clientX, y: e.clientY };
      // and before the press shows the signs (vizTools)
      const signs = this.full.el && this.full.el.querySelector(':scope > .viz-zones');
      this.blind = e.pointerType === 'touch' && !!signs && signs.classList.contains('idle');
      this.closing = this.full.menu.open || Object.values(extPlugins.wins).some((p) => p.mode === 'settings' && (this.full === vizFull || p.full === this.full)) || !!doc.querySelector('.ctx-menu:not(.hidden), .engine-pop:not(.hidden), .pal-pop:not(.hidden)');
    }, true);
    doc.addEventListener('click', (e) => {
      const panel = this.full.el;
      if (!panel || !panel.contains(e.target) || e.button) return;
      if (e.target.closest('button, input, select, a, .viz-tools, .now-viz-menu, .ext-overlay')) return;
      if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 10) return;
      this.click(e.clientX, e.clientY);
    });
    doc.addEventListener('pointermove', (e) => {
      if (this.full.el && this.full.el.contains(e.target)) this.over(e.clientX);
    }, { passive: true });
  }
};

// The demo mode of the full screen (settings.vizDemo): every settings.vizDemoSec seconds another
// variant of the visualization shown (variants: a plugin's own ones, ext-boot.js: demo; of the
// spectrum and the oscilloscope their types) or another visualizer plugin with a variant picked
// at random (random). Nothing of it is saved: the settings and the choice of the panel stay, and
// come back with the end of the full screen. A plugin comes in a page over the panel's own one
// (.demo-box), which fades in once it draws; then the page under it goes.
const vizDemo = {
  get full() {
    return vizFull;
  },
  tag: '', // of the pages' keys: a window's own (vizWin)
  SECS: [5, 120, 5], // the slider in the menu: from, to, step
  t: 0,
  gen: 0, // of the pages' keys
  cover: false, // the page of the demo is over the panel's own visualization
  page: null, // the plugin's page shown by the demo
  next: null, // the one that is loading
  none: new Set(), // plugins without variants, or that failed: not in the random ones
  bag: [], // the random ones still to come, so each comes once before any again
  types: {}, // spec, scope: the type shown instead of the one set
  changed: null, // the panel's own page, shown with another variant than the one set

  mode() {
    const m = state.settings.vizDemo;
    return m === 'variants' || m === 'random' ? m : 'off';
  },
  secs() {
    const n = Math.round(Number(state.settings.vizDemoSec));
    return n > 0 ? Math.min(this.SECS[1], Math.max(this.SECS[0], n)) : 20;
  },
  covers(el) {
    return this.cover && this.full.el === el;
  },
  type(kind) {
    return this.types[kind] ?? state.settings[kind === 'spec' ? 'specType' : 'scopeType'];
  },

  // the full screen begins, or the mode or the time changed; now: the first change at once
  start(now = false) {
    clearTimeout(this.t);
    if (this.mode() === 'off' || vizFull.only(this.full.el)) return this.stop();
    if (!this.full.el) return;
    if (now) this.step();
    this.wait();
  },
  wait(ms = this.secs() * 1000) {
    clearTimeout(this.t);
    this.t = setTimeout(() => {
      if (!this.full.el || this.mode() === 'off') return;
      // not while its settings are open, or nobody sees it
      const busy = this.full.doc.hidden || Object.values(extPlugins.wins).some((p) => p.mode === 'settings');
      if (!busy) this.step();
      this.wait();
    }, ms);
  },
  stop() {
    clearTimeout(this.t);
    this.uncover();
    this.restore();
  },

  // the page a plugin has in the full-screen panel now
  shown() {
    if (this.page) return this.page;
    return Object.values(extPlugins.wins).find((p) => (p.panel || p.w) && !p.demo && p.el === this.full.el) || null;
  },

  step() {
    if (this.next) return; // still loading
    if (this.mode() === 'random') {
      const id = this.pick();
      if (id) return this.load(id);
    }
    const p = this.shown();
    if (p) {
      if (!p.demo) this.changed = p;
      p.frame.contentWindow?.postMessage({ mm: 1, type: 'demo', pick: this.mode() === 'random' ? 'other' : 'next' }, '*');
      return;
    }
    const host = vizHosts.find((h) => h.el() === this.full.el);
    const kind = (host ? host.cur() === 'spec' : this.full.el.classList.contains('spec-panel')) ? 'spec' : 'scope';
    const n = (kind === 'spec' ? SPEC_TYPES : SCOPE_TYPES).length;
    this.types[kind] = (this.type(kind) + 1) % n;
    vizName.syncAll();
    vizStart();
  },

  // another plugin than the one shown, '' when there is none
  pick() {
    const cur = vizFullMenu.pluginOf(this.full.el);
    const pool = extPlugins.visualizers().map((v) => v.id).filter((id) => id !== cur && !this.none.has(id));
    this.bag = this.bag.filter((id) => pool.includes(id));
    if (!this.bag.length) this.bag = pool;
    return this.bag.length ? this.bag.splice(Math.floor(Math.random() * this.bag.length), 1)[0] : '';
  },

  load(id, hand = false) {
    const box = this.full.doc.createElement('div');
    box.className = 'ext-box demo-box';
    this.full.el.appendChild(box);
    const kind = `demo${this.tag}${++this.gen}`;
    extPlugins.mountPanel(this.full.el, id, kind, box, true);
    const p = extPlugins.wins[`${kind}:${id}`];
    if (!p) return box.remove();
    p.box = box;
    p.hand = hand;
    this.next = p;
    p.late = setTimeout(() => this.failed(p), 15000);
  },

  // the one chosen by hand (orbit.step), as its settings have it; '': the panel's own again
  byHand(id) {
    if (this.next) {
      this.drop(this.next);
      this.next = null;
    }
    if (!id) this.uncover();
    else if (!this.page || this.page.id !== id) this.load(id, true);
    vizName.sync(this.full.el);
    this.wait();
  },

  // what a page says of its variants
  told(p, d) {
    if (p.demo && !p.hand && !(d.n > 1)) this.failed(p);
  },

  // its code runs: a moment to draw, then over the one before
  ready(p) {
    if (this.next !== p) return;
    clearTimeout(p.late);
    setTimeout(() => {
      if (this.next !== p) return;
      p.box.classList.add('on');
      if (this.full.el.classList.contains('cursor-idle')) vizTools.cursor(this.full.el, true);
      setTimeout(() => {
        if (this.next !== p) return;
        const old = this.page;
        this.next = null;
        this.page = p;
        this.cover = true;
        // the panel's own page goes, and comes back as it is set (a window's own stays under it)
        if (this.full === vizFull) this.changed = null;
        this.full.el.classList.add('demo-cover');
        if (old) this.drop(old);
        extPlugins.syncPanels();
        vizName.sync(p.el);
        if (this.full.menu.open) this.full.menu.render(); // the settings of the plugin shown
        this.wait();
      }, 900);
    }, 500);
  },

  // no variants, or it does not run: another one
  failed(p) {
    this.none.add(p.id);
    if (this.next === p) {
      this.next = null;
      this.drop(p);
      if (this.full.el && this.mode() === 'random') this.step();
    } else if (this.page === p) this.wait(1000);
  },

  drop(p) {
    clearTimeout(p.late);
    if (extPlugins.wins[p.key] === p) extPlugins.unmountPanel(p);
    p.box.remove();
  },

  // the panel's own visualization again
  uncover() {
    const el = (this.page || this.next || {}).el;
    const { page, next } = this;
    this.page = this.next = null;
    this.cover = false;
    if (page) this.drop(page);
    if (next) this.drop(next);
    if (!el) return;
    el.classList.remove('demo-cover');
    extPlugins.syncPanels();
    vizName.sync(el);
    vizStart();
  },

  // the page shown as its settings say
  restore() {
    this.types = {};
    vizName.syncAll();
    const p = this.page || this.changed;
    this.changed = null;
    if (!p || extPlugins.wins[p.key] !== p) return;
    const r = extPlugins.rec(p.id);
    p.frame.contentWindow?.postMessage({ mm: 1, type: 'settings', settings: (r && r.settings) || {} }, '*');
  }
};

const vizFullMenu = {
  get full() {
    return vizFull;
  },
  box: () => $('#vizFullMenu'),
  screens: [], // the computer's screens (the desktop app), to move the full screen to another

  async findScreens() {
    if (!api.screens) return;
    const l = await api.screens(this.full.title());
    this.screens = l.length > 1 && l.some((s) => s.here) ? l : [];
    if (!this.open || !this.screens.length) return;
    this.render();
    this.place();
  },
  open: false,
  page: '', // 'clock': the look of the time of day instead of the menu; 'tools': the buttons
  btn: null,

  // the plugin a full-screen panel shows, or ''
  pluginOf(panel) {
    if (!panel) return '';
    const own = vizFullOf(panel).demo;
    if (own.covers(panel)) return own.page.id;
    if (panel.classList.contains('ext-panel')) return panel.dataset.ext || '';
    const host = vizHosts.find((h) => h.el() === panel);
    const k = host ? host.cur() : '';
    return k.startsWith('ext:') ? k.slice(4) : '';
  },

  tick: '<span class="nvm-check"><svg viewBox="0 0 24 24"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg></span>',
  // the settings pages are sheets over half the screen with a cross, as a plugin's settings
  // (.ext-overlay.half): their title
  head: (key) => `<header class="nvm-title"><span>${esc(T(key))}</span><button type="button" class="nvm-x" data-sheetclose aria-label="${esc(T('tip.close'))}"><svg viewBox="0 0 24 24">${EXT_ICON_X}</svg></button></header>`,

  // the look of the time of day (vizClock.LOOK), opened by the gear beside its switch
  renderClock() {
    const o = vizClock.look();
    const range = (k, label, show) => {
      const [lo, hi, by] = vizClock.RANGES[k];
      return `<label class="nvm-range"><span>${esc(T(label))}</span><output>${show(o[k])}</output><input type="range" min="${lo}" max="${hi}" step="${by}" value="${o[k]}" data-ck="${k}"></label>`;
    };
    const pc = (v) => `${v} %`;
    const check = (k, label) => `<button type="button" role="menuitemcheckbox" aria-checked="${o[k]}" data-cc="${k}"><span>${esc(T(label))}</span>${this.tick}</button>`;
    this.box().innerHTML =
      this.head('full.clockSet') +
      `<div class="nvm-lab">${esc(T('full.clockColor'))}</div><div class="nvm-sw">${vizClock.COLORS.map((c) => `<button type="button" role="menuitemradio" aria-checked="${c === o.color}" aria-label="${c}" data-cv="${c}" style="--c:${c}"></button>`).join('')}<input type="color" value="${o.color}" data-ck="color" aria-label="${esc(T('full.clockColor'))}"></div>` +
      range('clear', 'full.clockClear', pc) + range('shadow', 'full.clockShadow', pc) + range('soft', 'full.clockSoft', pc) +
      `<div class="nvm-lab">${esc(T('full.clockFont'))}</div><div class="nvm-fonts">${Object.entries(vizClock.FONTS).map(([k, [name, family, px]]) => `<button type="button" role="menuitemradio" class="${px ? 'px' : ''}" aria-checked="${k === o.font}" title="${name}" aria-label="${name}" data-cf="${k}" style="font-family:${esc(family)} !important">12:45</button>`).join('')}</div>` +
      (vizClock.FONTS[o.font][2] ? '' : range('weight', 'full.clockWeight', String)) + range('size', 'full.clockSize', pc) +
      check('secs', 'full.clockSecs') + check('h12', 'full.clock12') +
      `<button type="button" role="menuitem" data-clockreset><span>${esc(T('ep.reset'))}</span></button>`;
    vizClock.loadFonts.call(this.full.clock); // their samples
  },

  // how long the buttons show, or that they stay (vizTools)
  renderTools() {
    const keep = !!state.settings.vizToolsKeep;
    const range = (key, label, [lo, hi, by], v, show) =>
      `<label class="nvm-range"><span>${esc(T(label))}</span><output>${esc(show)}</output><input type="range" min="${lo}" max="${hi}" step="${by}" value="${v}" data-tool="${key}"></label>`;
    this.box().innerHTML =
      this.head('full.tools') +
      range('vizToolsSec', 'full.toolsSec', vizTools.SECS, vizTools.secs(), this.toolShow('vizToolsSec', vizTools.secs())) +
      `<button type="button" role="menuitemcheckbox" aria-checked="${keep}" data-toolskeep><span>${esc(T('full.toolsKeep'))}</span>${this.tick}</button>` +
      (keep ? range('vizToolsClear', 'full.toolsClear', vizTools.CLEAR, vizTools.clear(), this.toolShow('vizToolsClear', vizTools.clear())) : '');
  },
  toolShow: (key, v) => (key === 'vizToolsSec' ? T('full.demoSec', { n: v }) : `${v} %`),

  render() {
    this.box().classList.toggle('sheet', !!this.page);
    if (this.page === 'clock') return this.renderClock();
    if (this.page === 'tools') return this.renderTools();
    // a window of its own has no player bar for the classic look
    const own = this.full !== vizFull;
    const set = state.settings.vizOverlay || 'modern';
    const only = vizFull.only(this.full.el);
    // the plugins only for the full screen are looks too, over the player's own window
    const plugs = own ? [] : extPlugins.fullscreens();
    const cur = only ? `ext:${this.full.el.dataset.ext}` : set.startsWith('ext:') || (own && ['classic', 'orbit'].includes(set)) ? 'modern' : set;
    const item = (v, label) =>
      `<button type="button" role="menuitemradio" aria-checked="${v === cur}" data-ov="${v}"><span class="nvm-dot"></span><span>${esc(T(label))}</span></button>`;
    const demo = this.full.demo.mode();
    const dm = (v, label) =>
      `<button type="button" role="menuitemradio" aria-checked="${v === demo}" data-demo="${v}"><span class="nvm-dot"></span><span>${esc(T(label))}</span></button>`;
    const [lo, hi, by] = vizDemo.SECS;
    const id = this.pluginOf(this.full.el);
    // opened by its switch, a plugin has no visualization to go back to
    const look = only && !this.full.el.vizFrom ? '' : `<div class="nvm-head">${esc(T('full.look'))}</div>` +
      item('modern', 'full.modern') + (own ? '' : item('classic', 'full.classic') + item('orbit', 'full.orbit')) + item('none', 'full.none') +
      plugs.map((p) => `<button type="button" role="menuitemradio" aria-checked="${cur === `ext:${p.id}`}" data-ov="ext:${esc(p.id)}"><span class="nvm-dot"></span><span>${esc(p.name)}</span></button>`).join('');
    // a plugin only for the full screen is a picture of its own: no clock goes over it (vizClock)
    const clock = only ? '' : `<div class="nvm-sep"></div><div class="nvm-row"><button type="button" role="menuitem" class="nvm-gear" data-clockset title="${esc(T('full.clockSet'))}" aria-label="${esc(T('full.clockSet'))}"><svg class="nvm-ico"><use href="#i-gear"/></svg></button><button type="button" role="menuitemcheckbox" aria-checked="${!!state.settings.vizClock}" data-clock><span>${esc(T('full.clock'))}</span>${this.tick}</button></div>`;
    const tools = `<div class="nvm-sep"></div><button type="button" role="menuitem" data-tools><svg class="nvm-ico"><use href="#i-gear"/></svg><span>${esc(T('full.tools'))}</span></button>`;
    // the demo mode is the visualization's: under its settings, last
    const auto = only ? '' : `${id ? '' : '<div class="nvm-sep"></div>'}<div class="nvm-head">${esc(T('full.demo'))}</div>` +
      dm('off', 'full.demoOff') + dm('variants', 'full.demoVariants') + dm('random', 'full.demoRandom') +
      (demo === 'off' ? '' : `<label class="nvm-range"><span>${esc(T('full.demoEvery'))}</span><output>${esc(T('full.demoSec', { n: this.full.demo.secs() }))}</output><input type="range" min="${lo}" max="${hi}" step="${by}" value="${this.full.demo.secs()}" data-demosec></label>`);
    const rest = tools +
      this.screens.map((s, i, all) => (s.here ? '' : `<div class="nvm-sep"></div><button type="button" role="menuitem" data-screen="${i}"><svg class="nvm-ico"><use href="#i-popout"/></svg><span>${esc(T('full.monitor'))}${all.length > 2 ? ` · ${s.w} × ${s.h}` : ''}</span></button>`)).join('') +
      (extTicker.on() ? `<div class="nvm-sep"></div><button type="button" role="menuitem" data-ticker><svg class="nvm-ico"><use href="#i-list"/></svg><span>${esc(T(state.settings.vizTicker === false ? 'full.tickerShow' : 'full.tickerHide'))}</span></button>${state.settings.vizTicker === false ? '' : `<button type="button" role="menuitem" data-plugset="${esc(extTicker.plugin())}"><svg class="nvm-ico"><use href="#i-gear"/></svg><span>${esc(T('full.tickerSettings'))}</span></button>`}` : '') +
      (id ? `<div class="nvm-sep"></div><button type="button" role="menuitem" data-plugset="${esc(id)}"><svg class="nvm-ico"><use href="#i-gear"/></svg><span>${esc(T('full.pluginSettings'))}</span></button>` : '') +
      auto;
    this.box().innerHTML = look ? look + clock + rest : rest.replace('<div class="nvm-sep"></div>', '');
  },

  show(btn) {
    this.btn = btn;
    this.open = true;
    this.page = '';
    this.screens = [];
    this.findScreens();
    this.render();
    this.box().classList.remove('hidden');
    this.place();
    btn.setAttribute('aria-expanded', 'true');
    if (this.full.el) this.full.el.classList.add('menu-open');
    const on = this.box().querySelector('[aria-checked="true"]');
    if (on) on.focus({ preventScroll: true });
  },

  // next to its gear, never over it: above it at the bottom of the screen, below it at the top
  place() {
    if (!this.open || !this.btn) return;
    const m = this.box();
    const r = this.btn.getBoundingClientRect();
    m.style.left = '';
    this.full.clock.place(); // in the half a sheet leaves, or back in the middle
    if (this.page) {
      Object.assign(m.style, { right: '', top: '', bottom: '', maxHeight: '' }); // styles.css: .sheet
      return;
    }
    m.style.right = `${Math.max(8, this.full.win.innerWidth - r.right)}px`;
    if (r.top > this.full.win.innerHeight / 2) {
      m.style.top = 'auto';
      m.style.bottom = `${this.full.win.innerHeight - r.top + 8}px`;
      m.style.maxHeight = `${r.top - 16}px`;
    } else {
      m.style.bottom = 'auto';
      m.style.top = `${r.bottom + 8}px`;
      m.style.maxHeight = `${this.full.win.innerHeight - r.bottom - 16}px`;
    }
  },

  close() {
    if (!this.open) return;
    this.open = false;
    this.box().classList.add('hidden');
    this.full.clock.place();
    if (this.btn) this.btn.setAttribute('aria-expanded', 'false');
    for (const p of this.full.doc.querySelectorAll('.menu-open')) if (!p.matches('.now-viz') || !nowViz.open) p.classList.remove('menu-open');
    if (this.full.el) vizTools.poke(this.full.el);
  },

  bind() {
    this.full.doc.addEventListener('click', (e) => {
      const b = e.target.closest('.viz-set-btn');
      if (!b) return;
      const panel = b.closest('.an-panel, .now-viz, .pl-viz');
      if (panel !== this.full.el) {
        const id = this.pluginOf(panel);
        if (id) extPlugins.openSettings(id);
        return;
      }
      if (this.open && this.btn === b) this.close();
      else this.show(b);
    });
    const m = this.box();
    m.addEventListener('click', (e) => {
      const ov = e.target.closest('[data-ov]');
      if (ov) {
        // closed at once: classic moves the panel's buttons up (above the player bar), under
        // where the menu was
        this.close();
        setSetting('vizOverlay', ov.dataset.ov);
        if (this.full === vizFull) vizFull.relook();
        return;
      }
      const dm = e.target.closest('[data-demo]');
      if (dm) {
        const v = dm.dataset.demo;
        setSetting('vizDemo', v);
        this.full.demo.start(true); // seen at once, the menu stays
        this.render();
        this.place();
        m.querySelector(`[data-demo="${v}"]`)?.focus({ preventScroll: true });
        return;
      }
      // the page of the clock's look: what is chosen shows at once, the menu stays. Drawn again
      // at the same place, with the focus back on what was pressed
      const again = (sel) => {
        const y = m.scrollTop;
        this.render();
        this.place();
        m.scrollTop = y;
        m.querySelector(sel)?.focus({ preventScroll: true });
      };
      if (e.target.closest('[data-clockset]')) {
        this.page = 'clock';
        if (!state.settings.vizClock) setSetting('vizClock', true); // to see what changes
        m.scrollTop = 0;
        return again('[data-sheetclose]');
      }
      if (e.target.closest('[data-sheetclose]')) return this.close();
      if (e.target.closest('[data-tools]')) {
        this.page = 'tools';
        m.scrollTop = 0;
        return again('[data-sheetclose]');
      }
      if (e.target.closest('[data-toolskeep]')) {
        setSetting('vizToolsKeep', !state.settings.vizToolsKeep);
        vizTools.poke(this.full.el);
        return again('[data-toolskeep]');
      }
      if (e.target.closest('[data-clockreset]')) {
        setSetting('vizClockLook', null);
        return again('[data-clockreset]');
      }
      const ck = e.target.closest('[data-cv], [data-cf], [data-cc]');
      if (ck) {
        const { cv, cf, cc } = ck.dataset;
        if (cc) vizClock.change(cc, !vizClock.look()[cc]);
        else vizClock.change(cv ? 'color' : 'font', cv || cf);
        return again(cv ? `[data-cv="${cv}"]` : cf ? `[data-cf="${cf}"]` : `[data-cc="${cc}"]`);
      }
      if (e.target.closest('[data-clock]')) {
        setSetting('vizClock', !state.settings.vizClock); // seen at once, the menu stays
        this.render();
        m.querySelector('[data-clock]')?.focus({ preventScroll: true });
        return;
      }
      const scr = e.target.closest('button[data-screen]'); // (the body has a data-screen too: showView)
      if (scr) {
        this.close();
        this.full.move(Number(scr.dataset.screen));
        return;
      }
      if (e.target.closest('[data-ticker]')) {
        this.close(); // the panel's buttons move with it
        setSetting('vizTicker', state.settings.vizTicker === false);
        return;
      }
      const ps = e.target.closest('[data-plugset]');
      if (ps) {
        this.close();
        this.full.demo.restore(); // what the form shows; the demo waits while it is open
        this.full.settings(ps.dataset.plugset);
      }
    });
    const clockInput = (e, done) => {
      const k = e.target.dataset.ck;
      if (!k) return;
      vizClock.change(k, k === 'color' ? e.target.value : Number(e.target.value), done);
      const out = e.target.closest('.nvm-range')?.querySelector('output');
      if (out) out.textContent = k === 'weight' ? e.target.value : `${e.target.value} %`;
      for (const b of k === 'color' ? m.querySelectorAll('[data-cv]') : []) b.setAttribute('aria-checked', String(b.dataset.cv === e.target.value));
    };
    m.addEventListener('input', (e) => clockInput(e, false));
    m.addEventListener('change', (e) => clockInput(e, true));
    m.addEventListener('input', (e) => {
      if (e.target.matches('[data-demosec]')) e.target.closest('.nvm-range').querySelector('output').textContent = T('full.demoSec', { n: e.target.value });
      const tool = e.target.dataset.tool;
      if (tool) e.target.closest('.nvm-range').querySelector('output').textContent = this.toolShow(tool, e.target.value);
    });
    m.addEventListener('change', (e) => {
      if (e.target.dataset.tool) {
        setSetting(e.target.dataset.tool, Number(e.target.value));
        vizTools.poke(this.full.el);
      }
      if (!e.target.matches('[data-demosec]')) return;
      setSetting('vizDemoSec', Number(e.target.value));
      this.full.demo.start();
    });
    m.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const bs = [...m.querySelectorAll('button, input')];
      const i = bs.indexOf(this.full.doc.activeElement);
      const nx = bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length];
      if (nx) nx.focus();
    });
    this.full.doc.addEventListener('pointerdown', (e) => {
      if (!this.open) return;
      const path = e.composedPath();
      if (!path.includes(m) && !path.some((n) => n.classList && n.classList.contains('viz-set-btn'))) this.close();
    });
    this.full.win.addEventListener('resize', () => this.place());
  }
};

// The full screen of a window of its own (vizPop, extPlugins.openWindow), on the screen the window
// is on: the same look as in the player's window (the song, the name, the buttons, the menu with
// the demo mode), drawn by the same code into the window's page with the player's styles. It goes
// independently of the player's own full screen. The system's button (macOS: the green one)
// brings the same.
const vizWins = new Set(); // the open windows' full screens
const vizFullOf = (panel) => [...vizWins].find((f) => f.panel === panel) || vizFull;
const vizInfos = () => [vizInfo, ...[...vizWins].filter((f) => f.el).map((f) => f.info)];
let vizWinN = 0;

// the window's visualization, and the parts of its full screen (hidden until then)
const vizWinPanel = (cls, inner, data = '') => `<div class="pop-panel an-panel ${cls}"${data}>${inner}</div>`;
const vizWinCss = `
  .pop-panel { flex: 1; min-height: 0; width: 100%; position: relative; }
  .pop-panel > canvas, .pop-panel > .ext-box, .pop-panel .frame { position: absolute; inset: 0; width: 100%; height: 100%; }
  html:not(.wf) .viz-tools, html:not(.wf) .viz-name, html:not(.wf) #vizInfo, html:not(.wf) #vizClock, html:not(.wf) #vizFullMenu { display: none !important; }
  html.wf body > .top, html.wf body > .bar, html.wf body > .float, html.wf body > .pin { display: none !important; }
  .wf-icons { display: none; }`;
const vizWinIcon = (id) => `<svg viewBox="0 0 24 24">${$(`#${id}`).innerHTML}</svg>`;

// o: { w, title() (the window's), back() (into the player), step(d) (the type before or after) }
function vizWin(o) {
  const { w } = o;
  const doc = w.document;
  const panel = doc.querySelector('.pop-panel');
  const own = [...doc.querySelectorAll('style:not(.wf-keep)')]; // the window's own look
  const f = {
    win: w,
    doc,
    panel,
    el: null,
    settled: false,
    title: o.title,
    move: vizFull.move,

    // a plugin's settings beside the visualization, in this window
    settings: (id) => extPlugins.openSettings(id, f),

    async native(on) {
      try {
        if (api.viewFullscreen) return await api.viewFullscreen(o.title(), on);
        if (on === true) await doc.documentElement.requestFullscreen();
        else if (on === false && doc.fullscreenElement) await doc.exitFullscreen();
      } catch {
        /* the visualization still covers the window */
      }
      return !!doc.fullscreenElement;
    },

    // the player's styles (with its theme) instead of the window's own
    dress(on) {
      let css = doc.querySelector('.wf-css');
      for (const s of own) s.media = on ? 'not all' : '';
      if (!on) {
        if (css) css.remove();
        const tk = doc.querySelector('.ext-ticker');
        if (tk) {
          extTicker.scroll(tk, false);
          tk.remove();
        }
        doc.documentElement.className = '';
        delete doc.documentElement.dataset.theme;
        doc.body.className = '';
        return;
      }
      if (!css) {
        css = doc.createElement('style');
        css.className = 'wf-css';
        doc.head.prepend(css);
      }
      const rules = (s) => {
        try {
          return [...s.cssRules].map((x) => x.cssText).join('\n');
        } catch {
          return '';
        }
      };
      css.textContent = [...document.styleSheets].map(rules).join('\n');
      doc.documentElement.className = `${document.documentElement.className} wf`;
      doc.documentElement.dataset.theme = document.documentElement.dataset.theme || '';
      this.overlay();
    },

    overlay() {
      if (!this.el) return;
      const modern = state.settings.vizOverlay !== 'none';
      const keep = [...document.body.classList].filter((c) => /^(accent|density)-/.test(c));
      doc.body.className = [...keep, 'viz-full-on', modern ? 'viz-full-modern' : ''].join(' ').trim();
      extTicker.window(doc);
      this.info.on = modern;
      this.info.el().classList.toggle('hidden', !modern);
      this.clock.set(true);
      this.zones.sync();
      if (!modern) return;
      this.info.title = vizInfo.title;
      this.info.artist = vizInfo.artist;
      const [from, to] = [$('#viCover'), doc.querySelector('.vi-cover')];
      to.style.backgroundImage = from.style.backgroundImage;
      to.classList.toggle('has-img', from.classList.contains('has-img'));
      this.info.paint();
      this.info.time(media.currentTime || 0, media.duration, isLive());
    },

    async enter() {
      if (this.el) return;
      this.el = panel;
      this.settled = false;
      panel.classList.add('viz-full');
      this.dress(true);
      vizName.sync(panel);
      vizTools.poke(panel);
      vizStart();
      this.demo.start();
      if (!(await this.native())) await this.native(true);
      setTimeout(() => {
        if (!this.el) return;
        this.settled = true;
        this.info.fit();
        vizStart();
      }, 1200);
    },

    async exit() {
      if (!this.el) return;
      this.el = null;
      this.demo.stop();
      this.menu.close();
      this.closeSettings();
      panel.classList.remove('viz-full', 'cursor-idle', 'menu-open');
      vizTools.cursor(panel, false);
      this.info.on = false;
      this.clock.set(false);
      this.dress(false);
      vizStart();
      await this.native(false);
    },

    toggle() {
      return this.el ? this.exit() : this.enter();
    },

    closeSettings() {
      const open = Object.values(extPlugins.wins).filter((p) => p.full === f);
      for (const p of open) extPlugins.close(p.key);
      return open.length > 0;
    },

    // the window closes
    gone() {
      if (!vizWins.has(f)) return;
      this.demo.stop();
      this.closeSettings();
      this.clock.set(false);
      this.el = null;
      vizWins.delete(f);
    }
  };
  const mine = (proto, more) => Object.assign(Object.create(proto, { full: { value: f } }), more);
  f.info = mine(vizInfo, { on: false, ro: null, drag: null, el: () => doc.querySelector('#vizInfo') });
  f.clock = mine(vizClock, { on: false, t: 0, ro: null, pixels: false, el: () => doc.querySelector('#vizClock'), below: () => (f.info.on ? '#vizInfo .vi-row' : '') });
  f.zones = mine(vizZones, { t: 0, at: 0, last: { x: 0, y: 0 }, todo: null, closing: false, blind: false, down: null });
  f.demo = mine(vizDemo, { tag: `w${++vizWinN}-`, t: 0, gen: 0, cover: false, page: null, next: null, none: new Set(), bag: [], types: {}, changed: null });
  f.menu = mine(vizFullMenu, { open: false, page: '', btn: null, box: () => doc.querySelector('#vizFullMenu') });

  const btn = (cls, icon, tip) => `<button type="button" class="icon-btn ${cls}" title="${esc(T(tip))}" aria-label="${esc(T(tip))}"><svg><use href="#${icon}"/></svg></button>`;
  panel.insertAdjacentHTML('beforeend', `<div class="viz-tools idle">${o.step ? btn('now-viz-step prev', 'i-chev', 'now.viz.prev') + btn('now-viz-step next', 'i-chev', 'now.viz.next') : ''}${btn('viz-set-btn', 'i-gear', 'full.settings')}${btn('viz-full-btn', 'i-fullscreen-exit', 'an.fullscreenExit')}${btn('viz-pop-btn', 'i-popin', 'an.popInTip')}</div>`);
  const icons = ['i-chev', 'i-gear', 'i-fullscreen-exit', 'i-popin', 'i-music', 'i-list', 'i-popout'].map((id) => $(`#${id}`).outerHTML).join('');
  doc.body.insertAdjacentHTML('beforeend', `${$('#vizInfo').outerHTML}${$('#vizClock').outerHTML}<div class="now-viz-menu viz-full-menu hidden" id="vizFullMenu" role="menu"></div><svg class="wf-icons">${icons}</svg>`);
  const keep = doc.createElement('style');
  keep.className = 'wf-keep';
  keep.textContent = vizWinCss;
  doc.head.appendChild(keep);

  const at = (sel, fn) => {
    const b = doc.querySelector(sel);
    if (b) b.addEventListener('click', fn);
  };
  at('.go-full', () => f.enter());
  vizDblClick(doc, () => f.toggle());
  at('.viz-tools .viz-full-btn', () => f.exit());
  at('.viz-tools .viz-pop-btn', async () => {
    await f.exit();
    if (api.viewFullscreen) await new Promise((r) => setTimeout(r, 900)); // the system's animation
    o.back();
  });
  for (const [sel, d] of [['.prev', -1], ['.next', 1]]) {
    at(`.viz-tools ${sel}`, () => {
      f.demo.types = {};
      f.demo.start();
      o.step(d);
    });
  }
  f.menu.bind();
  f.zones.bind();
  f.info.bind();
  const poke = () => f.el && vizTools.poke(panel);
  for (const type of ['pointermove', 'pointerdown', 'focusin']) panel.addEventListener(type, poke);
  doc.addEventListener('pointerdown', (e) => {
    if (f.el && !e.composedPath().some((n) => n.classList && n.classList.contains('ext-overlay'))) f.closeSettings();
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') {
      // the player's shortcuts work in this window too
      const typed = e.target.closest && e.target.closest('input, select, textarea');
      if (/^f$/i.test(e.key) && !e.ctrlKey && !e.metaKey) { // its own full screen
        if (e.defaultPrevented || e.altKey || typed || e.repeat) return;
        e.preventDefault();
        f.toggle(panel);
        return;
      }
      if (!e.defaultPrevented && !e.altKey && !f.menu.open && !typed && playerKey({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey })) e.preventDefault();
      return;
    }
    if (!f.el) return;
    e.preventDefault();
    if (f.menu.open) f.menu.close();
    else if (!f.closeSettings()) f.exit();
  });
  // the full screen begun or ended by the system
  let t = 0;
  w.addEventListener('resize', () => {
    vizStart();
    if (!api.viewFullscreen) return;
    clearTimeout(t);
    t = setTimeout(async () => {
      const on = await f.native();
      if (on && !f.el) f.enter();
      else if (!on && f.el && f.settled) f.exit();
    }, 300);
  });
  doc.addEventListener('fullscreenchange', () => {
    if (!api.viewFullscreen && f.el && f.settled && !doc.fullscreenElement) f.exit();
  });
  w.addEventListener('pagehide', () => f.gone());
  vizWins.add(f);
  return f;
}

const POP_ICON_IN = '<path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4M20 4l-8 8M12 6v6h6"/>';
const POP_ICON_PIN = '<path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z"/>';
const vizPop = {
  wins: {}, // kind ('spec' | 'scope') -> { kind, w, canvas }

  // Not on the phone: there is no second window there
  get able() {
    return !api.mobile && typeof window.open === 'function';
  },

  panel(kind) {
    return $(kind === 'spec' ? '.spec-panel' : '.scope-panel-big');
  },

  // The open windows; one closed by the system is brought back here
  live() {
    const out = [];
    for (const kind of Object.keys(this.wins)) {
      const p = this.wins[kind];
      if (!p.w || p.w.closed) this.closed(kind);
      else out.push(p);
    }
    return out;
  },

  // Whose clock runs the loop (a window of its own keeps going with this one hidden)
  clock() {
    for (const kind of Object.keys(this.wins)) {
      const w = this.wins[kind].w;
      if (w && !w.closed) return w;
    }
    return window;
  },

  bind() {
    for (const b of $$('.viz-pop-btn')) {
      if (!b.dataset.pop) continue; // a plugin's panel: ensureExt
      b.classList.toggle('hidden', !this.able);
      b.addEventListener('click', () => {
        if (vizFull.el === this.panel(b.dataset.pop)) vizFull.exit();
        this.open(b.dataset.pop);
      });
    }
    for (const b of $$('[data-pop-back]')) b.addEventListener('click', () => this.back(b.dataset.popBack));
    // the player goes: its windows go with it
    window.addEventListener('pagehide', () => this.closeAll());
  },

  title(kind) {
    return `${T(kind === 'spec' ? 'an.spectrum' : 'an.scope')} · ModMelo`;
  },

  open(kind) {
    const have = this.wins[kind];
    if (have && have.w && !have.w.closed) {
      have.w.focus();
      return;
    }
    const src = this.panel(kind).querySelector('canvas');
    const r = src.getBoundingClientRect();
    const width = Math.round(Math.max(480, r.width));
    const height = Math.round(Math.max(260, r.height));
    // over the middle of the player, within the screen (in Tauri main.rs places it: place_view)
    const sx = screen.availLeft || 0;
    const sy = screen.availTop || 0;
    const fit = (v, lo, span, size) => Math.round(Math.min(Math.max(v, lo), lo + Math.max(0, span - size)));
    let left = fit(window.screenX + (window.outerWidth - width) / 2, sx, screen.availWidth, width);
    let top = fit(window.screenY + (window.outerHeight - height) / 2, sy, screen.availHeight, height);
    // where it was last time: the browser takes it as asked (the desktop app: showView below)
    const was = this.savedBounds(kind);
    let size = `width=${width},height=${height}`;
    if (was && !api.showView) {
      [left, top] = was;
      size = `width=${was[2]},height=${was[3]}`;
    }
    const w = window.open('', `modmelo-${kind}`, `popup,${size},left=${left},top=${top}`);
    if (!w) {
      toast(T('an.popFail'), 'error');
      return;
    }
    const cbg = getComputedStyle(src).backgroundColor;
    const bg = cbg && cbg !== 'rgba(0, 0, 0, 0)' ? cbg : getComputedStyle(this.panel(kind)).backgroundColor || '#0d0e12';
    // the pin looks like the one in the player's top bar, in the app's own colours
    const css = getComputedStyle(document.documentElement);
    const v = (name, def) => css.getPropertyValue(name).trim() || def;
    // On macOS the window has the player's kind of title bar: the system's buttons over the
    // page and a bar of its own (title, pin), which moves the window (main.rs: main_window)
    const bar = api.platform === 'darwin' && !!api.dragView;
    const pinHtml = api.setViewOnTop ? `<button type="button" class="pin" aria-pressed="false"><svg viewBox="0 0 24 24">${POP_ICON_PIN}</svg></button>` : '';
    const d = w.document;
    d.open();
    d.write(`<!DOCTYPE html><html lang="${esc(document.documentElement.lang || 'en')}"><head><meta charset="utf-8"><title>${esc(this.title(kind))}</title><style>
      html, body { margin: 0; height: 100%; overflow: hidden; background: ${bg}; }
      body { display: flex; flex-direction: column; font-family: ${css.fontFamily || getComputedStyle(document.body).fontFamily}; -webkit-user-select: none; user-select: none; }
      canvas { display: block; width: 100%; flex: 1; min-height: 0; cursor: pointer; }
      .top { flex: none; height: ${v('--tb-h', '36px')}; display: flex; align-items: center; gap: 6px; padding: 0 8px 0 78px;
        background: ${v('--bg', '#0d0e12')}; border-bottom: 1px solid ${v('--line', '#24272f')}; cursor: default; }
      .ttl { flex: 1; min-width: 0; font-size: 13px; font-weight: 650; color: ${v('--text', '#eceef2')}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-left: 2px; }
      .bar { position: fixed; right: 12px; bottom: 12px; display: flex; gap: 6px; }
      button { width: 30px; height: 30px; padding: 0; display: grid; place-items: center;
        border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 8px; background: rgba(10, 12, 18, 0.6); color: #c9cdd8;
        cursor: pointer; opacity: 0.6; transition: opacity 0.15s, background 0.15s; }
      body:hover button, button:focus-visible { opacity: 1; }
      button:hover { background: rgba(40, 44, 56, 0.9); color: #fff; }
      .pin { position: fixed; top: 8px; right: 8px; width: 28px; height: 28px; border: 0; border-radius: 7px;
        background: transparent; color: ${v('--text-2', '#a3a8b4')}; opacity: 1; }
      .top .pin { position: static; flex: none; }
      .pin:hover { background: ${v('--hover', '#21242c')}; color: ${v('--text', '#e8eaf0')}; }
      .pin.on { color: ${v('--accent', '#2f7bff')}; background: ${v('--accent-soft', 'rgba(47, 123, 255, 0.16)')}; }
      svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    </style></head><body>${bar ? `<header class="top"><span class="ttl"></span>${pinHtml}</header>` : pinHtml}${vizWinPanel(kind === 'spec' ? 'spec-panel' : '', '<canvas></canvas>')}<div class="bar"><button type="button" class="go-full">${vizWinIcon('i-fullscreen')}</button><button type="button" class="back"><svg viewBox="0 0 24 24">${POP_ICON_IN}</svg></button></div></body></html>`);
    d.close();
    const canvas = d.querySelector('canvas');
    const head = d.querySelector('.top');
    if (head) {
      // the bar moves the window, as the player's top bar does
      head.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.detail > 1 || e.target.closest('button')) return;
        api.dragView(this.title(kind));
      });
    }
    d.querySelector('.back').addEventListener('click', () => this.back(kind));
    const pin = d.querySelector('.pin');
    if (pin) pin.addEventListener('click', () => this.pin(kind, !this.pinned(kind)));
    // as on the Analyzer: a click on the view shows the next type
    vizClicks(canvas, () => stepVisType(kind, 1));
    w.addEventListener('pagehide', () => setTimeout(() => this.live(), 0));
    const full = vizWin({ w, title: () => this.title(kind), back: () => this.back(kind), step: (n) => stepVisType(kind, n) });
    this.wins[kind] = { kind, w, canvas, full };
    this.label(this.wins[kind]);
    // pinned last time: on top again (the window gets its title a moment after it opens)
    if (this.pinned(kind)) this.applyPin(kind, true);
    this.reveal(kind, was);
    this.watchBounds();
    this.panel(kind).classList.add('popped');
    $(`[data-popped="${kind}"]`).classList.remove('hidden');
    this.restart();
    w.focus();
  },

  // ---- where each window was: settings.vizPopBounds = { kind: [x, y, width, height] } ----
  savedBounds(kind) {
    const b = (state.settings.vizPopBounds || {})[kind];
    return Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(n)) ? b : null;
  },

  // The desktop app opens the window hidden: shown once it is where it was (or in the middle
  // of the player); it gets the title that finds it a moment after it opens
  async reveal(kind, was) {
    if (!api.showView) return;
    for (let i = 0; i < 12; i++) {
      if (!this.wins[kind]) return;
      if (await api.showView(this.title(kind), was)) {
        // always over the player's window, as every window of the player
        if (api.setViewOwner) await api.setViewOwner(this.title(kind));
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  },

  async boundsNow(p) {
    if (!p || !p.w || p.w.closed || p.full.el) return null;
    if (api.viewBounds) return api.viewBounds(this.title(p.kind));
    const w = p.w;
    return [w.screenX, w.screenY, w.innerWidth, w.innerHeight];
  },

  // Kept while the windows are open (a window closed by the system or the player quitting
  // gives no word first), and once more as one closes by its own button
  async keepBounds(kind) {
    const b = await this.boundsNow(this.wins[kind]);
    if (!b || b.some((n) => !Number.isFinite(n)) || b[2] < 100 || b[3] < 60) return;
    const old = this.savedBounds(kind);
    if (old && old.every((n, i) => n === b[i])) return;
    state.settings.vizPopBounds = { ...(state.settings.vizPopBounds || {}), [kind]: b.map(Math.round) };
    scheduleSave();
  },

  watchBounds() {
    if (this.boundsTimer) return;
    this.boundsTimer = setInterval(() => {
      const kinds = Object.keys(this.wins);
      if (!kinds.length) {
        clearInterval(this.boundsTimer);
        this.boundsTimer = 0;
        return;
      }
      for (const k of kinds) this.keepBounds(k);
    }, 1000);
  },

  // The window's own button: close it, the view is back in the Analyzer
  async back(kind) {
    const p = this.wins[kind];
    await this.keepBounds(kind);
    this.shut(kind, p);
    this.closed(kind);
    window.focus();
  },

  closed(kind) {
    const p = this.wins[kind];
    if (!p) return;
    p.full.gone();
    this.wins = Object.fromEntries(Object.entries(this.wins).filter(([k]) => k !== kind));
    this.panel(kind).classList.remove('popped');
    $(`[data-popped="${kind}"]`).classList.add('hidden');
    for (const k of [...vizMem.keys()]) if (k.startsWith(`pop:${kind}:`)) vizMem.delete(k);
    this.restart();
  },

  closeAll() {
    for (const p of Object.values(this.wins)) this.shut(p.kind, p);
  },

  // The page's close() is enough in a browser; Tauri needs telling (by the window's title)
  shut(kind, p) {
    if (p && p.w && !p.w.closed) p.w.close();
    if (api.closeView) api.closeView(this.title(kind));
  },

  // A frame waiting on a window that is gone never comes: start the loop on the right clock
  restart() {
    viz.gen = (viz.gen || 0) + 1;
    viz.raf = 0;
    vizStart();
  },

  // The pin in the window's corner: always on top of other windows (kept for next time)
  pinned(kind) {
    return !!(state.settings.vizPopTop || {})[kind];
  },

  pin(kind, on) {
    setSetting('vizPopTop', { ...(state.settings.vizPopTop || {}), [kind]: on });
    const p = this.wins[kind];
    if (p) this.label(p);
    this.applyPin(kind, on);
  },

  // The system finds the window by its title, which it gets a moment after opening: tried
  // again for a short while until it is there
  async applyPin(kind, on, tries = 10) {
    if (!api.setViewOnTop) return;
    for (let i = 0; i < tries; i++) {
      if (!this.wins[kind]) return;
      if (await api.setViewOnTop(this.title(kind), on)) return;
      await new Promise((r) => setTimeout(r, 150));
    }
  },

  // The window's buttons: tooltips in the language of the app, the pin's state
  label(p) {
    if (!p.w || p.w.closed) return;
    const d = p.w.document;
    const ttl = d.querySelector('.ttl');
    if (ttl) ttl.textContent = T(p.kind === 'spec' ? 'an.spectrum' : 'an.scope');
    const back = d.querySelector('.back');
    back.title = T('an.popInTip');
    back.setAttribute('aria-label', T('an.popInTip'));
    const full = d.querySelector('.go-full');
    full.title = T('an.fullscreen');
    full.setAttribute('aria-label', full.title);
    const pin = d.querySelector('.pin');
    if (!pin) return;
    const on = this.pinned(p.kind);
    pin.classList.toggle('on', on);
    pin.setAttribute('aria-pressed', String(on));
    pin.title = T(on ? 'an.popUnpinTip' : 'an.popPinTip');
    pin.setAttribute('aria-label', pin.title);
  },

  // The language changed: the windows' titles and tooltips
  relabel() {
    for (const p of Object.values(this.wins)) {
      if (!p.w || p.w.closed) continue;
      p.w.document.title = this.title(p.kind);
      this.label(p);
    }
  }
};


// Analyzer display types: 1 = built-in views below, the rest come from visualizers.js
const SPEC_TYPES = [
  { id: 'area', draw: (c, e) => drawSpectrum(c, e.ready, e.pal, e.compact), peaks: true },
  ...((window.Visualizers && window.Visualizers.spectrum) || [])
];
const SCOPE_TYPES = [
  { id: 'line', draw: (c, e) => drawScope(c, e.ready ? e.tdL : null, e.ready ? e.tdR : null, true) },
  ...((window.Visualizers && window.Visualizers.scope) || [])
];
const vizMem = new Map();

// Colour profiles of the spectrum views (visualizers.js); chosen per type
const PALETTES = (window.Visualizers && window.Visualizers.palettes) || [{ id: 'original' }];
const specTypeId = () => (SPEC_TYPES[vizDemo.type('spec')] || SPEC_TYPES[0]).id;
const specPaletteIdx = (id = specTypeId()) => {
  const i = Number((state.settings.specPalettes || {})[id]) || 0;
  return i >= 0 && i < PALETTES.length ? i : 0;
};
// The colour profile at index i (the custom one with the user's gradient)
const palAt = (i) => (window.Visualizers && window.Visualizers.makePal ? window.Visualizers.makePal(i, viz.accent, state.settings.customPal) : null);
const specPal = () => palAt(specPaletteIdx());
// A profile's name, with its direction: ↕ along the level, ↔ along the frequencies
function palLabel(i) {
  const p = PALETTES[i] || PALETTES[0];
  const pal = palAt(i);
  return pal ? `${T(`pal.${p.name}`)} ${pal.dir === 'h' ? '↔' : '↕'}` : T('pal.original');
}

function vizEnv(ready, tdR, now) {
  return {
    ready,
    playing: !media.paused,
    now,
    fall: viz.fall || 1, // multiplies the per-frame rates at which bars and peaks fall
    pal: specPal(), // the colour profile of the spectrum type shown (null: its own colours)
    freq: viz.freq,
    binHz: viz.ctx ? viz.ctx.sampleRate / viz.an.fftSize : 1,
    sampleRate: viz.ctx ? viz.ctx.sampleRate : 48000,
    tdL: viz.tdL,
    tdR,
    accent: viz.accent,
    // Per-channel spectra are only computed when a view asks for them
    chan() {
      if (!viz.freqL) {
        viz.freqL = new Float32Array(viz.anL.frequencyBinCount);
        viz.freqR = new Float32Array(viz.anR.frequencyBinCount);
      }
      viz.anL.getFloatFrequencyData(viz.freqL);
      viz.anR.getFloatFrequencyData(viz.freqR);
      if (media.paused) {
        viz.freqL.fill(-120);
        viz.freqR.fill(-120);
      }
      const mono = tdR === viz.tdL;
      return { L: viz.freqL, R: mono ? viz.freqL : viz.freqR, binHz: viz.ctx.sampleRate / viz.anL.fftSize };
    },
    mem(key, init) {
      if (!vizMem.has(key)) vizMem.set(key, init());
      return vizMem.get(key);
    }
  };
}

// Mini player and thin bar: a song title longer than its room slides slowly to its end
// and back, so all of it can be read. Re-measured when the title or the room changes.
const titleMarquee = {
  small: window.matchMedia(MINI_MQ),
  init() {
    const el = $('#nowTitle');
    new MutationObserver(() => this.update()).observe(el, { childList: true, characterData: true, subtree: true });
    new ResizeObserver(() => this.update()).observe(el);
    this.small.addEventListener('change', () => this.update());
    this.update();
  },
  update() {
    const el = $('#nowTitle');
    // the title's text in one span that can slide (put back after every new title)
    let span = el.firstElementChild;
    if (!(el.childNodes.length === 1 && span && span.classList.contains('marq'))) {
      span = document.createElement('span');
      span.className = 'marq';
      span.append(...el.childNodes);
      el.append(span);
      return; // the observer comes back for the measuring
    }
    const over = span.offsetWidth - el.clientWidth; // the text's own width (sliding does not change it)
    const on = this.small.matches && over > 2;
    if (on) {
      const dist = Math.ceil(over) + 2;
      if (el.style.getPropertyValue('--marq-dist') !== `-${dist}px`) {
        el.style.setProperty('--marq-dist', `-${dist}px`);
        // slowly: about 16 px a second while moving, which takes 64 % of each pass
        el.style.setProperty('--marq-dur', `${Math.max(5, dist / 16 / 0.64).toFixed(1)}s`);
      }
    }
    el.classList.toggle('marquee', on);
  }
};

function renderVisTypes() {
  const note = (kind, list, i) => ($(`#${kind}Canvas`).title = T(`vis.${kind}.${(list[i] || list[0]).id}.note`));
  note('spec', SPEC_TYPES, state.settings.specType);
  note('scope', SCOPE_TYPES, state.settings.scopeType);
  const pal = specPal();
  const pick = $('#specPalPick');
  pick.title = `${T('tip.palPick')}: ${palLabel(specPaletteIdx())}`;
  pick.setAttribute('aria-label', pick.title);
  $('#specPalSw').style.background = pal ? pal.swatch : '';
  $('#specPalSw').classList.toggle('own', !pal);
  vizName.syncAll();
}

// The colour profile i for the spectrum type shown
function setPalette(i) {
  const map = { ...(state.settings.specPalettes || {}) };
  map[specTypeId()] = i;
  state.settings.specPalettes = map;
  viz.specPeak = null;
  renderVisTypes();
  vizStart();
  scheduleSave();
  palPop.refresh();
}

// The colour profiles in a list with their gradients (a click on the profile's name opens it);
// the gear next to the last one, Custom, opens its editor: the direction, the points of the
// gradient on its axis (a click on the axis adds one, a point is dragged along it) and the colour
// of the point chosen.
const palPop = {
  open: false,
  editing: false,
  sel: 0, // the point chosen in the editor

  init() {
    this.el = $('#palPop');
    this.btn = $('#specPalPick');
    this.btn.addEventListener('click', () => (this.open ? this.close() : this.show(false)));
    this.el.addEventListener('click', (e) => this.onClick(e));
    this.el.addEventListener('input', (e) => {
      if (e.target.id === 'peColor') this.setStop({ c: e.target.value });
      if (e.target.id === 'pePeak') {
        this.saveCustom({ ...this.custom(), peak: e.target.value });
        this.el.querySelector('.pe-peak-own')?.classList.add('hidden');
        this.el.querySelector('.pe-peak-reset')?.classList.remove('hidden');
      }
    });
    this.el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    // by the event's path: a click in the editor redraws it, and its target is gone by then
    document.addEventListener('pointerdown', (e) => {
      const path = e.composedPath();
      if (this.open && !path.includes(this.el) && !path.includes(this.btn)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (this.open && e.key === 'Escape') {
        e.stopPropagation();
        if (this.editing) {
          this.editing = false;
          this.render();
        } else {
          this.close();
          this.btn.focus();
        }
      }
    }, true);
    window.addEventListener('resize', () => this.open && this.place());
  },

  show(edit) {
    this.open = true;
    this.editing = !!edit;
    this.el.classList.remove('hidden');
    this.btn.setAttribute('aria-expanded', 'true');
    this.btn.closest('.an-panel').classList.add('menu-open'); // its buttons stay
    this.render();
    const on = this.el.querySelector(this.editing ? '.pe-stop.on' : '.pal-item.on');
    if (on) {
      on.scrollIntoView({ block: 'nearest' });
      on.focus({ preventScroll: true });
    }
  },

  close() {
    this.open = false;
    this.editing = false;
    this.el.classList.add('hidden');
    this.btn.closest('.an-panel').classList.remove('menu-open');
    this.btn.setAttribute('aria-expanded', 'false');
  },

  refresh() {
    if (this.open) this.render();
  },

  // Under the profile's name, or above it when it fits only there; in a small window on the
  // side with more room, scrolling, so the name stays in view. Kept inside the window.
  place() {
    const r = this.btn.getBoundingClientRect();
    const el = this.el;
    el.style.maxHeight = 'none';
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(r.left - 8, window.innerWidth - w - 8))}px`;
    const below = window.innerHeight - r.bottom - 14;
    const above = r.top - 14;
    const down = h <= below || (h > above && below >= above);
    const room = Math.max(120, down ? below : above);
    el.style.maxHeight = `${room}px`;
    const top = down ? r.bottom + 6 : r.top - 6 - Math.min(h, room);
    el.style.top = `${Math.max(8, top)}px`;
  },

  custom() {
    return window.Visualizers.cleanCustom(state.settings.customPal);
  },

  // A changed custom gradient: saved, shown in the Analyzer and the mini player at once
  saveCustom(def) {
    state.settings.customPal = def;
    renderVisTypes();
    vizStart();
    scheduleSave();
  },

  render() {
    if (this.editing) this.renderEditor();
    else this.renderList();
    this.place();
  },

  renderList() {
    const cur = specPaletteIdx();
    const rows = PALETTES.map((p, i) => {
      const pal = palAt(i);
      const sw = pal ? `<span class="pal-sw" style="background:${pal.swatch}"></span>` : '<span class="pal-sw own"></span>';
      const gear = p.custom
        ? `<button class="pal-gear" type="button" data-edit title="${esc(T('pal.editTip'))}" aria-label="${esc(T('pal.editTip'))}"><svg><use href="#i-gear"/></svg></button>`
        : '';
      return `<div class="pal-row"><button class="pal-item${i === cur ? ' on' : ''}" type="button" role="option" aria-selected="${i === cur}" data-pal="${i}"><span class="pal-no mono">${i + 1}</span>${sw}<span class="pal-name">${esc(palLabel(i))}</span></button>${gear}</div>`;
    });
    this.el.setAttribute('aria-label', T('an.colors'));
    this.el.innerHTML = `<div class="pal-list" role="listbox" aria-label="${esc(T('an.colors'))}">${rows.join('')}</div>`;
  },

  renderEditor() {
    const def = this.custom();
    this.sel = Math.max(0, Math.min(def.stops.length - 1, this.sel));
    const st = def.stops[this.sel];
    const ends = def.dir === 'h' ? ['20 Hz', '20 kHz'] : ['−96 dB', '0 dB'];
    const dirBtn = (d, key) => `<button type="button" data-dir="${d}" class="${def.dir === d ? 'active' : ''}" aria-pressed="${def.dir === d}">${esc(T(key))}</button>`;
    const stops = def.stops.map((x, k) => `<button class="pe-stop${k === this.sel ? ' on' : ''}" type="button" data-stop="${k}" style="left:${(x.p * 100).toFixed(2)}%;--c:${x.c}" aria-label="${esc(T('pal.color'))} ${k + 1}: ${x.c}, ${Math.round(x.p * 100)} %"></button>`);
    this.el.setAttribute('aria-label', T('pal.editor'));
    this.el.innerHTML = `
      <div class="pe-head"><button class="vs-btn pe-back" type="button" data-back title="${esc(T('pal.back'))}" aria-label="${esc(T('pal.back'))}"><svg><use href="#i-chev"/></svg></button><b>${esc(T('pal.editor'))}</b></div>
      <div class="pe-row pe-dir-row"><span class="pe-lab">${esc(T('pal.dir'))}</span><div class="segmented pe-dir">${dirBtn('v', 'pal.vertical')}${dirBtn('h', 'pal.horizontal')}</div></div>
      <div class="pe-axis" data-axis><div class="pe-bar" style="background:${palAt(PALETTES.length - 1).swatch}"></div>${stops.join('')}</div>
      <div class="pe-ends mono"><span>${ends[0]}</span><span>${ends[1]}</span></div>
      <div class="pe-hint">${esc(T('pal.axisHint'))}</div>
      <div class="pe-row pe-point">
        <span class="pe-lab">${esc(T('pal.color'))}</span>
        <input type="color" id="peColor" value="${st.c}" aria-label="${esc(T('pal.color'))}">
        <span class="mono pe-pos">${Math.round(st.p * 100)} %</span>
        <button class="btn pe-remove" type="button" data-remove ${def.stops.length <= 2 ? 'disabled' : ''}><svg><use href="#i-trash"/></svg><span>${esc(T('pal.removePoint'))}</span></button>
      </div>${this.peakRow(def)}`;
  },

  // The peak markers' colour: only for a spectrum type that draws them
  peakRow(def) {
    const type = SPEC_TYPES[state.settings.specType] || SPEC_TYPES[0];
    if (!type.peaks) return '';
    // set: a button back to the type's own colour; not set: a note that it is the type's own
    const reset = `<button class="btn pe-peak-reset${def.peak ? '' : ' hidden'}" type="button" data-peak-reset>${esc(T('pal.peakDefault'))}</button>`
      + `<span class="pe-peak-own${def.peak ? ' hidden' : ''}">${esc(T('pal.peakOwn'))}</span>`;
    return `
      <div class="pe-row pe-peak">
        <span class="pe-lab">${esc(T('pal.peaks'))}</span>
        <input type="color" id="pePeak" value="${def.peak || '#ffffff'}" aria-label="${esc(T('pal.peaks'))}">
        ${reset}
      </div>`;
  },

  // While a point is dragged or its colour picked: the bar, the point and its position only
  // (redrawing all of it would drop the drag and close the colour picker)
  updateEditor(def) {
    const bar = this.el.querySelector('.pe-bar');
    if (!bar) return;
    bar.style.background = palAt(PALETTES.length - 1).swatch;
    const st = def.stops[this.sel];
    const h = this.el.querySelector(`.pe-stop[data-stop="${this.sel}"]`);
    if (h && st) {
      h.style.left = `${(st.p * 100).toFixed(2)}%`;
      h.style.setProperty('--c', st.c);
    }
    const pos = this.el.querySelector('.pe-pos');
    if (pos && st) pos.textContent = `${Math.round(st.p * 100)} %`;
  },

  // Changes the chosen point; the points stay in order (the chosen one follows its place)
  setStop(change) {
    const def = this.custom();
    const st = { ...def.stops[this.sel], ...change };
    def.stops[this.sel] = st;
    const sorted = def.stops.slice().sort((a, b) => a.p - b.p);
    const moved = sorted.indexOf(st) !== this.sel;
    this.sel = sorted.indexOf(st);
    def.stops = sorted;
    this.saveCustom(def);
    if (moved) {
      // the handles are numbered by place: renumber them without redrawing (a drag goes on)
      this.el.querySelectorAll('.pe-stop').forEach((b, k) => {
        b.dataset.stop = k;
        b.classList.toggle('on', k === this.sel);
        b.style.left = `${(sorted[k].p * 100).toFixed(2)}%`;
        b.style.setProperty('--c', sorted[k].c);
      });
    }
    this.updateEditor(def);
  },

  onClick(e) {
    const item = e.target.closest('[data-pal]');
    if (item) {
      setPalette(Number(item.dataset.pal));
      return;
    }
    if (e.target.closest('[data-edit]')) {
      if (specPaletteIdx() !== PALETTES.length - 1) setPalette(PALETTES.length - 1);
      this.editing = true;
      this.render();
      return;
    }
    if (e.target.closest('[data-back]')) {
      this.editing = false;
      this.render();
      return;
    }
    const dir = e.target.closest('[data-dir]');
    if (dir) {
      this.saveCustom({ ...this.custom(), dir: dir.dataset.dir });
      this.render();
      return;
    }
    if (e.target.closest('[data-peak-reset]')) {
      this.saveCustom({ ...this.custom(), peak: null });
      this.render();
      return;
    }
    if (e.target.closest('[data-remove]')) {
      const def = this.custom();
      if (def.stops.length > 2) {
        def.stops.splice(this.sel, 1);
        this.sel = Math.min(this.sel, def.stops.length - 1);
        this.saveCustom(def);
        this.render();
      }
    }
  },

  // On the axis: a point is chosen and dragged; elsewhere on it a new point is added (with the
  // colour the gradient has there) and dragged on from there
  onPointerDown(e) {
    const axis = e.target.closest('[data-axis]');
    if (!axis || e.button !== 0) return;
    e.preventDefault();
    const r = axis.getBoundingClientRect();
    const at = (x) => Math.max(0, Math.min(1, (x - r.left) / r.width));
    const stop = e.target.closest('[data-stop]');
    if (stop) {
      this.sel = Number(stop.dataset.stop);
    } else {
      const def = this.custom();
      const p = at(e.clientX);
      const [cr, cg, cb] = palAt(PALETTES.length - 1).rgb(p);
      const c = `#${[cr, cg, cb].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      def.stops.push({ p, c });
      def.stops.sort((a, b) => a.p - b.p);
      this.sel = def.stops.findIndex((x) => x.p === p && x.c === c);
      this.saveCustom(def);
    }
    this.render();
    const handle = this.el.querySelector(`.pe-stop[data-stop="${this.sel}"]`);
    if (!handle) return;
    handle.focus({ preventScroll: true });
    const target = this.el.querySelector('[data-axis]');
    target.setPointerCapture(e.pointerId);
    const move = (ev) => this.setStop({ p: at(ev.clientX) });
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      this.render(); // the chosen point's colour and its remove button
      const h = this.el.querySelector(`.pe-stop[data-stop="${this.sel}"]`);
      if (h) h.focus({ preventScroll: true });
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  },

  // In the list the arrows go from profile to profile; a chosen point moves with the arrows
  // (Shift: 10 %), Delete removes it. These keys stay here (not seeking or the volume).
  onKey(e) {
    if (e.key.startsWith('Arrow')) e.stopPropagation();
    const item = e.target.closest('.pal-item, .pal-gear');
    if (item && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      e.stopPropagation();
      const all = [...this.el.querySelectorAll('.pal-item')];
      const i = all.indexOf(e.target.closest('.pal-row').querySelector('.pal-item'));
      const to = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (to) to.focus();
      return;
    }
    const h = e.target.closest('.pe-stop');
    if (!h) return;
    if (e.key === 'Delete' || e.key === 'Backspace') e.stopPropagation();
    this.sel = Number(h.dataset.stop);
    const def = this.custom();
    const step = e.shiftKey ? 0.1 : 0.01;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const p = def.stops[this.sel].p + (e.key === 'ArrowLeft' ? -step : step);
      this.setStop({ p: Math.max(0, Math.min(1, Math.round(p * 1000) / 1000)) });
      const now = this.el.querySelector(`.pe-stop[data-stop="${this.sel}"]`);
      if (now) now.focus({ preventScroll: true });
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && def.stops.length > 2) {
      e.preventDefault();
      def.stops.splice(this.sel, 1);
      this.sel = Math.min(this.sel, def.stops.length - 1);
      this.saveCustom(def);
      this.render();
      const now = this.el.querySelector(`.pe-stop[data-stop="${this.sel}"]`);
      if (now) now.focus({ preventScroll: true });
    }
  }
};

function stepVisType(kind, delta) {
  const key = kind === 'spec' ? 'specType' : 'scopeType';
  const n = (kind === 'spec' ? SPEC_TYPES : SCOPE_TYPES).length;
  state.settings[key] = (((state.settings[key] + delta) % n) + n) % n;
  renderVisTypes();
  vizStart();
  scheduleSave();
  if (kind === 'spec') palPop.refresh(); // each spectrum type has its own profile
}

function rmsPeak(buf) {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    sum += v * v;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
  }
  return [Math.sqrt(sum / buf.length), peak];
}

function updateLevels(ready, tdR, now) {
  const v = viz.vu;
  const [rl, pl] = ready ? rmsPeak(viz.tdL) : [0, 0];
  const [rr, pr] = ready ? rmsPeak(tdR) : [0, 0];
  const fall = 1.2; // dB per frame
  v.l = Math.max(toDb(rl) + 3, v.l - fall);
  v.r = Math.max(toDb(rr) + 3, v.r - fall);
  const dpl = toDb(pl);
  const dpr = toDb(pr);
  if (dpl >= v.pl || now - v.plT > 900) { v.pl = Math.max(dpl, v.pl - 0.6); if (dpl >= v.pl) v.plT = now; }
  if (dpr >= v.pr || now - v.prT > 900) { v.pr = Math.max(dpr, v.pr - 0.6); if (dpr >= v.pr) v.prT = now; }

  const s = viz.stats;
  s.level = Math.max(toDb(Math.sqrt((rl * rl + rr * rr) / 2)), s.level - 0.8);
  const pk = Math.max(dpl, dpr);
  if (pk >= s.peak || now - s.peakT > 1500) {
    s.peak = pk;
    s.peakT = now;
  }
  if (ready) {
    // Stereo width = side energy relative to mid energy
    let m = 0;
    let sd = 0;
    for (let i = 0; i < viz.tdL.length; i += 2) {
      const a = viz.tdL[i];
      const b = tdR[i];
      m += (a + b) * (a + b);
      sd += (a - b) * (a - b);
    }
    s.width = m > 1e-9 ? Math.min(200, Math.round((Math.sqrt(sd) / Math.sqrt(m)) * 100)) : 0;
  }
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'H'];
function dominantNote() {
  if (!viz.ctx || !viz.src) return null;
  const binHz = viz.ctx.sampleRate / viz.an.fftSize;
  const lo = Math.floor(40 / binHz);
  const hi = Math.min(viz.freq.length - 2, Math.ceil(4200 / binHz));
  let best = lo;
  for (let i = lo; i <= hi; i++) if (viz.freq[i] > viz.freq[best]) best = i;
  if (viz.freq[best] < -72) return null;
  // Parabolic interpolation around the peak bin
  const a = viz.freq[best - 1];
  const b = viz.freq[best];
  const c = viz.freq[best + 1];
  const p = (0.5 * (a - c)) / (a - 2 * b + c || 1);
  const f = (best + p) * binHz;
  const n = Math.round(12 * Math.log2(f / 440) + 69);
  return { f, name: `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}` };
}

function updateStats(now) {
  const s = viz.stats;
  if (now - s.at < 110) return;
  s.at = now;
  const fmt = (db) => (db <= -89 ? '−∞' : db.toFixed(1).replace('-', '−'));
  $('#stLevel').textContent = fmt(s.level);
  $('#stPeak').textContent = fmt(s.peak);
  const sounds = vizInput.live() || !media.paused; // an input sounds while the player stands
  const note = sounds ? dominantNote() : null;
  $('#stNote').textContent = note ? note.name : '–';
  $('#stFreq').textContent = note ? `${Math.round(note.f)} Hz` : 'Hz';
  $('#stWidth').textContent = sounds && s.level > -80 ? `${s.width} %` : '–';
}

function drawSpectrum(c, ready, pal, compact) {
  const { w, h, dpr } = fitCanvas(c);
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  // compact (the mini player's): the curve alone, without the dB and Hz scales
  const padL = compact ? 0 : 30 * dpr;
  const padB = compact ? 0 : 16 * dpr;
  const pw = w - padL - 4 * dpr;
  const ph = h - padB - 4 * dpr;
  const fMin = 20;
  const fMax = 20000;
  const dbMin = -96;
  const xOf = (f) => padL + (Math.log(f / fMin) / Math.log(fMax / fMin)) * pw;
  const yOf = (db) => 4 * dpr + (Math.max(dbMin, Math.min(0, db)) / dbMin) * ph;

  g.font = `${10 * dpr}px ui-monospace, Menlo, monospace`;
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(255,255,255,0.06)';
  g.fillStyle = 'rgba(160,166,180,0.7)';
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (let db = 0; db >= dbMin && !compact; db -= 24) {
    const y = Math.round(yOf(db)) + 0.5;
    g.beginPath();
    g.moveTo(padL, y);
    g.lineTo(w, y);
    g.stroke();
    g.fillText(String(db), padL - 5 * dpr, y);
  }
  g.textAlign = 'center';
  g.textBaseline = 'top';
  for (const f of compact ? [] : [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = Math.round(xOf(f)) + 0.5;
    g.beginPath();
    g.moveTo(x, 4 * dpr);
    g.lineTo(x, 4 * dpr + ph);
    g.stroke();
    g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x, h - padB + 3 * dpr);
  }
  if (!ready) return;

  const binHz = viz.ctx.sampleRate / viz.an.fftSize;
  const step = Math.max(1, Math.round(2 * dpr));
  const cols = Math.ceil(pw / step);
  if (!viz.specPeak || viz.specPeak.length !== cols) viz.specPeak = new Float32Array(cols).fill(-120);
  const pts = new Float32Array(cols);
  for (let i = 0; i < cols; i++) {
    const f0 = fMin * Math.pow(fMax / fMin, (i * step) / pw);
    const f1 = fMin * Math.pow(fMax / fMin, ((i + 1) * step) / pw);
    let b0 = Math.floor(f0 / binHz);
    const b1 = Math.max(b0, Math.min(viz.freq.length - 1, Math.floor(f1 / binHz)));
    let v = -120;
    for (; b0 <= b1; b0++) if (viz.freq[b0] > v) v = viz.freq[b0];
    pts[i] = v;
    viz.specPeak[i] = Math.max(v, viz.specPeak[i] - 0.35 * (viz.fall || 1));
  }
  const fLine = [padL, 0, padL + pw, 0];
  const lLine = [0, 4 * dpr + ph, 0, 4 * dpr];
  let grad;
  if (pal) grad = pal.grad(g, fLine, lLine, 0.12, 0.75);
  else {
    grad = g.createLinearGradient(0, 4 * dpr, 0, 4 * dpr + ph);
    grad.addColorStop(0, hexA(viz.accent, 0.75));
    grad.addColorStop(1, hexA(viz.accent, 0.12));
  }
  g.beginPath();
  g.moveTo(padL, yOf(dbMin));
  for (let i = 0; i < cols; i++) g.lineTo(padL + i * step, yOf(pts[i]));
  g.lineTo(padL + (cols - 1) * step, yOf(dbMin));
  g.closePath();
  g.fillStyle = grad;
  g.fill();
  g.beginPath();
  for (let i = 0; i < cols; i++) g[i ? 'lineTo' : 'moveTo'](padL + i * step, yOf(pts[i]));
  g.strokeStyle = pal ? pal.grad(g, fLine, lLine, 0.85, 1) : viz.accent;
  g.lineWidth = 1.6 * dpr;
  g.stroke();
  g.beginPath();
  for (let i = 0; i < cols; i++) g[i ? 'lineTo' : 'moveTo'](padL + i * step, yOf(viz.specPeak[i]));
  g.strokeStyle = pal && pal.peak ? hexA(pal.peak, 0.85) : 'rgba(255,255,255,0.55)';
  g.lineWidth = 1 * dpr;
  g.stroke();
}

function drawScope(c, l, r, stereo) {
  const { w, h, dpr } = fitCanvas(c);
  const g = c.getContext('2d');
  g.fillStyle = '#0a1324';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#142443';
  g.lineWidth = 1;
  for (let i = 1; i < 8; i++) {
    const x = Math.round((i * w) / 8) + 0.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }
  g.strokeStyle = '#1d3360';
  g.beginPath();
  g.moveTo(0, Math.round(h / 2) + 0.5);
  g.lineTo(w, Math.round(h / 2) + 0.5);
  g.stroke();
  if (!l) return;
  // Trigger on a rising zero crossing so the waveform stands still
  const n = Math.floor(l.length / 2);
  let start = 0;
  for (let i = 1; i < n; i++) {
    if (l[i - 1] < 0 && l[i] >= 0) {
      start = i;
      break;
    }
  }
  const line = (buf, color, alpha, mix) => {
    g.beginPath();
    for (let x = 0; x < w; x++) {
      const idx = start + Math.floor((x / w) * n);
      const v = mix ? (buf[idx] + mix[idx]) / 2 : buf[idx];
      const y = h / 2 - v * (h / 2) * 0.92;
      g[x ? 'lineTo' : 'moveTo'](x, y);
    }
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = 1.4 * dpr;
    g.stroke();
    g.globalAlpha = 1;
  };
  if (stereo) {
    line(r, '#ffb547', 0.8);
    line(l, viz.accent, 1);
  } else {
    line(l, '#9db8ff', 1, r);
  }
}

function drawVu(c, tiny) {
  const { w, h, dpr } = fitCanvas(c);
  const g = c.getContext('2d');
  const dbMin = -60;
  const k = (db) => Math.max(0, Math.min(1, (db - dbMin) / -dbMin));
  const gap = tiny ? 2 * dpr : 8 * dpr;
  const labelH = tiny ? 0 : 14 * dpr;
  const bw = (w - gap * 3) / 2;
  const top = tiny ? 0 : 2 * dpr;
  const bh = h - labelH - top;
  if (tiny) {
    // The bar meter is a few pixels tall: redraw only when a bar actually changes height
    const key = `${w}x${h}:${Math.round(k(viz.vu.l) * bh)},${Math.round(k(viz.vu.r) * bh)}`;
    if (c.dataset.vu === key) return;
    c.dataset.vu = key;
  }
  g.clearRect(0, 0, w, h);
  const grad = g.createLinearGradient(0, top + bh, 0, top);
  grad.addColorStop(0, '#1fbf5f');
  grad.addColorStop(0.62, '#9be22d');
  grad.addColorStop(0.82, '#f5d020');
  grad.addColorStop(1, '#ff4d4d');
  const bars = [
    [viz.vu.l, viz.vu.pl, 'L'],
    [viz.vu.r, viz.vu.pr, 'R']
  ];
  bars.forEach(([lvl, pk, name], i) => {
    const x = gap + i * (bw + gap);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(x, top, bw, bh);
    const lh = k(lvl) * bh;
    g.fillStyle = grad;
    g.fillRect(x, top + bh - lh, bw, lh);
    if (!tiny) {
      // segment gaps like a hardware meter
      g.fillStyle = 'rgba(20,22,27,0.9)';
      for (let y = top + bh; y > top; y -= 4 * dpr) g.fillRect(x, y, bw, 1 * dpr);
      const py = top + bh - k(pk) * bh;
      g.fillStyle = '#fff';
      g.fillRect(x, py, bw, 2 * dpr);
      g.fillStyle = 'rgba(160,166,180,0.8)';
      g.font = `${10 * dpr}px ui-monospace, Menlo, monospace`;
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      g.fillText(name, x + bw / 2, h);
    }
  });
}

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(47,123,255,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------------------------------------------------------------------------
// Pattern view (tracker modules)
// ---------------------------------------------------------------------------
// Drawn on a 2D canvas every animation frame. The pattern scrolls smoothly between
// rows: the worklet reports when each row started (song time), and the view shows the
// song time that is reaching the speakers right now (position minus output latency).
// How the pattern view follows the song (see patternView.followCenter)
const PV_SCROLL_MODES = ['smooth', 'row', 'page'];

// A cell starts with its note ("C-5", "===", "..."): what the compressed view keeps
const NOTE_CHARS = 3;

const PV = {
  font: 12,
  rowH: 18,
  headH: 34,
  bg: '#06080c',
  headBg: '#0c1018',
  headLine: '#1f2738',
  headSep: '#1a2130',
  cellSep: '#141a26',
  beat: '#0d121b',
  measure: '#131a27',
  bar: '#1b3366',
  barLine: '#2f5cc0',
  rn: '#4f6fae',
  rnBeat: '#6d8fd0',
  rnMeasure: '#9db8ff',
  chName: '#f5c400',
  mutedBg: '#2a1015',
  mutedName: '#ff5d6c',
  dotBright: '#5d7bb8',
  colors: { dot: '#2a3346', n: '#e9eef8', m: '#ff7b8a', i: '#5aa8ff', u: '#3ddc84', v: '#3ddc84', e: '#f5b342', f: '#ffd98a', x: '#cfd6e4' }
};

// libopenmpt describes every character of a formatted cell with a highlight code
// (n = note, i = instrument, v/u = volume, e/f = effect…); runs of the same code
// become one coloured text segment: [charOffset, text, colour].
function cellSegments(txt, hl) {
  const segs = [];
  let i = 0;
  while (i < txt.length) {
    const c = hl[i] || ' ';
    let j = i + 1;
    while (j < txt.length && (hl[j] || ' ') === c) j++;
    const raw = txt.slice(i, j);
    if (raw.trim()) {
      const key = /^[.\s]+$/.test(raw) ? 'dot' : c === ' ' ? 'x' : /[a-z]/i.test(c) && PV.colors[c] ? c : 'x';
      segs.push([i, raw, PV.colors[key]]);
    }
    i = j;
  }
  return segs;
}

// ---------------------------------------------------------------------------
// SID view: on the Patterns screen while C64 music plays, instead of the patterns.
// Oscilloscopes on top (the output and each voice: its waveform at its pulse width, as
// loud as its envelope; click a voice to mute it), the tune's data and the registers of
// every SID chip below. The worker sends the registers every 10 ms of song time; the view
// shows the moment that is heard.
// ---------------------------------------------------------------------------
const SV = {
  // envelope times in seconds (attack; decay and release take three times as long)
  attack: [0.002, 0.008, 0.016, 0.024, 0.038, 0.056, 0.068, 0.08, 0.1, 0.25, 0.5, 0.8, 1, 3, 5, 8],
  notes: ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'],
  waves: [[0x10, 'Tri'], [0x20, 'Saw'], [0x40, 'Pulse'], [0x80, 'Noise']]
};

const svHex = (n, d) => n.toString(16).toUpperCase().padStart(d, '0');

const sidView = {
  on: false,
  raf: 0,
  snaps: [], // [{t, regs: Uint8Array(32 * sids)}], oldest first
  gen: -1,
  env: [], // per voice: { lvl 0..1, stage 'a' | 'd' | 'r', gate }
  envT: -1, // song time the envelopes have reached
  built: '', // the layout that is built: number of chips + meta
  cells: new Map(), // element -> last text (to touch the DOM only on changes)
  td: null,
  noise: null,

  applies() {
    return media === chip && chip.loaded && isSidTrack(currentTrack());
  },

  bind() {
    this.wrap = $('#sidView');
    this.wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sid]');
      if (!b) return;
      const sid = Number(b.dataset.sid);
      const voice = Number(b.dataset.voice);
      chip.setSidMute(sid, voice, !chip.sidMuted(sid, voice));
    });
    new ResizeObserver(() => this.on && this.kick()).observe(this.wrap);
    document.addEventListener('visibilitychange', () => this.on && this.kick());
  },

  show() {
    const v = $('#view-pattern');
    v.classList.add('sid-mode');
    v.classList.remove('is-empty', 'pv-live');
    if (!this.on) {
      this.on = true;
      chip.useRegs('view', true);
    }
    this.kick();
  },

  hide() {
    $('#view-pattern').classList.remove('sid-mode');
    this.stop();
  },

  stop() {
    if (this.on) chip.useRegs('view', false);
    this.on = false;
    this.built = ''; // the AY view may use the page next
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  },

  kick() {
    if (!this.raf) this.raf = requestAnimationFrame(() => this.frame());
  },

  frame() {
    this.raf = 0;
    if (state.view !== 'pattern' || !this.applies()) {
      this.hide();
      return;
    }
    if (instView.tabOn()) {
      this.stop();
      return;
    }
    if (document.hidden) return;
    this.draw();
    if (!chip.paused) this.kick();
  },

  // Snapshots from the worker (chip.onWorker)
  push(d) {
    if (d.gen < this.gen) return;
    if (d.gen > this.gen) {
      this.gen = d.gen;
      this.snaps = [];
    }
    const size = d.chips * d.size;
    for (let i = 0; i < d.times.length; i++) this.snaps.push({ t: d.times[i], regs: d.data.subarray(i * size, (i + 1) * size) });
    if (this.snaps.length > 600) this.snaps.splice(0, this.snaps.length - 600);
  },

  clear() {
    this.snaps = [];
    this.env = [];
    this.envT = -1;
  },

  // The registers of the moment that is heard; the envelopes follow every snapshot up to it
  current() {
    const t = chip.heardTime();
    let best = null;
    for (const s of this.snaps) {
      if (s.t > t + 0.005) break;
      if (s.t > this.envT) {
        const dt = this.envT >= 0 && s.t - this.envT < 0.2 ? s.t - this.envT : 0.01;
        this.envelopes(s.regs, dt);
        this.envT = s.t;
      }
      best = s;
    }
    if (best && best.t < this.envT - 0.5) this.envT = best.t; // went back (seek)
    let i = 0;
    while (i < this.snaps.length - 1 && this.snaps[i + 1].t < t - 0.5) i++;
    if (i) this.snaps.splice(0, i);
    return best || this.snaps[0] || null;
  },

  // Envelopes are not readable on the SID: followed from the gate bit and the ADSR values
  envelopes(regs, dt) {
    for (let v = 0; v < (regs.length / 32) * 3; v++) {
      const b = (v / 3 | 0) * 32 + (v % 3) * 7;
      const e = (this.env[v] ||= { lvl: 0, stage: 'r', gate: false });
      const gate = !!(regs[b + 4] & 1);
      if (gate && !e.gate) e.stage = 'a';
      if (!gate && e.gate) e.stage = 'r';
      e.gate = gate;
      const s = (regs[b + 6] >> 4) / 15;
      if (e.stage === 'a') {
        e.lvl += dt / SV.attack[regs[b + 5] >> 4];
        if (e.lvl >= 1) {
          e.lvl = 1;
          e.stage = 'd';
        }
      } else if (e.stage === 'd') {
        e.lvl = Math.max(s, e.lvl - dt / (SV.attack[regs[b + 5] & 15] * 3));
      } else {
        e.lvl = Math.max(0, e.lvl - dt / (SV.attack[regs[b + 6] & 15] * 3));
      }
    }
  },

  noteName(freqReg, clock) {
    if (!freqReg) return '···';
    const midi = Math.round(69 + 12 * Math.log2((freqReg * clock) / 16777216 / 440));
    if (midi < 0 || midi > 127) return '···';
    return `${SV.notes[midi % 12]}${Math.floor(midi / 12) - 1}`;
  },

  waveName(ctrl) {
    const w = SV.waves.filter(([bit]) => ctrl & bit).map(([, n]) => n);
    return w.length ? w.join('+') : '—';
  },

  // Sets text only when it changed
  set(el, txt) {
    if (this.cells.get(el) !== txt) {
      this.cells.set(el, txt);
      el.textContent = txt;
    }
  },

  // ---- the page, built again when the tune (or its number of chips) changes
  build(sids) {
    const meta = chip.meta;
    const info = (meta && meta.info) || {};
    const t = currentTrack();
    this.cells.clear();
    const chips = info.chips && info.chips.length ? info.chips : [{ addr: 0xd400, model: '6581' }];
    const dl = (k, v) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`;
    const voices = [];
    for (let s = 0; s < sids; s++) {
      for (let v = 0; v < 3; v++) {
        voices.push(`<button type="button" class="sv-voice" data-sid="${s}" data-voice="${v}">
          <span class="sv-voice-h"><b>CH${s * 3 + v + 1}</b><span class="sv-vnote mono"></span><span class="sv-vwave"></span><span class="sv-vmute">${esc(T('sv.muted'))}</span></span>
          <span class="sv-voice-b"><canvas class="sv-vcanvas"></canvas><span class="sv-env"><i></i></span></span>
        </button>`);
      }
    }
    const rows = [['note', T('sv.note')], ['freq', T('sv.freq')], ['pw', T('sv.pw')], ['adsr', 'ADSR'], ['wave', T('sv.wave')], ['ctrl', T('sv.ctrl')]];
    const tables = [];
    for (let s = 0; s < sids; s++) {
      const c = chips[s] || chips[0];
      tables.push(`<div class="sv-chip pv-side">
        <div class="sv-chip-h"><span class="label-sm">SID ${s + 1}</span><span class="sv-chip-sub mono">$${svHex(c.addr || 0xd400, 4)} · ${esc(c.model)}</span>
          <button type="button" class="sv-dig" data-sid="${s}" data-voice="3" title="${esc(T('sv.samplesTip'))}">${esc(T('sv.samples'))}</button></div>
        <table class="sv-regs mono"><thead><tr><th></th>${[0, 1, 2].map((v) => `<th>CH${s * 3 + v + 1}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([k, l]) => `<tr data-row="${k}"><th>${esc(l)}</th>${[0, 1, 2].map(() => '<td></td>').join('')}</tr>`).join('')}</tbody></table>
        <div class="sv-filter pv-status"></div>
      </div>`);
    }
    const sub = meta && meta.subs > 1 ? T('sub.label', { n: meta.sub + 1, total: meta.subs }) : '';
    this.wrap.innerHTML = `
      <div class="pv-top">
        <div class="pv-name"><span class="fmt-badge chip">SID</span>
          <div class="ellip"><div class="pv-title ellip">${esc(info.title || (t && t.title) || '')}</div>
          <div class="pv-type ellip">${esc([info.artist, info.copyright, sub].filter(Boolean).join(' · '))}</div></div></div>
      </div>
      <div class="sv-scopes">
        <div class="sv-out"><span class="sv-cap label-sm">${esc(T('sv.output'))}</span><canvas class="sv-ocanvas"></canvas></div>
        <div class="sv-voices">${voices.join('')}</div>
      </div>
      <div class="sv-body">
        <div class="pv-side sv-info">
          <div class="label-sm pv-side-h">${esc(T('sv.tune'))}</div>
          <dl class="tech sv-tech">
            ${dl(T('sv.format'), info.format || 'SID')}
            ${dl(T('sv.load'), `$${svHex(info.loadAddr || 0, 4)}`)}
            ${dl(T('sv.init'), `$${svHex(info.initAddr || 0, 4)}`)}
            ${dl(T('sv.play'), info.playAddr ? `$${svHex(info.playAddr, 4)}` : T('sv.irq'))}
            ${dl(T('sv.chips'), chips.map((c) => `$${svHex(c.addr || 0xd400, 4)} ${c.model}`).join(', '))}
            ${dl(T('sv.compat'), info.compat || 'C64')}
            ${dl(T('sv.clock'), `${info.clockUsed || 'PAL'} · ${info.speed === 'CIA' ? 'CIA' : 'VBlank'}`)}
            ${dl(T('sv.size'), `${(info.dataLen || 0).toLocaleString()} B`)}
            ${dl(T('sv.c64Len'), `${(info.c64Len || 0).toLocaleString()} B`)}
          </dl>
        </div>
        <div class="sv-chips">${tables.join('')}</div>
      </div>`;
    this.out = this.wrap.querySelector('.sv-ocanvas');
    this.voiceEls = [...this.wrap.querySelectorAll('.sv-voice')].map((el) => ({
      el,
      note: el.querySelector('.sv-vnote'),
      wave: el.querySelector('.sv-vwave'),
      canvas: el.querySelector('.sv-vcanvas'),
      env: el.querySelector('.sv-env i')
    }));
    this.chipEls = [...this.wrap.querySelectorAll('.sv-chip')].map((el) => ({
      el,
      dig: el.querySelector('.sv-dig'),
      rows: Object.fromEntries(rows.map(([k]) => [k, [...el.querySelectorAll(`tr[data-row="${k}"] td`)]])),
      cols: [0, 1, 2].map((v) => [...el.querySelectorAll(`tbody td:nth-child(${v + 2}), thead th:nth-child(${v + 2})`)]),
      filter: el.querySelector('.sv-filter')
    }));
  },

  draw() {
    const meta = chip.meta;
    const info = (meta && meta.info) || {};
    const snap = this.current();
    const sids = snap ? Math.max(1, snap.regs.length / 32) : (info.chips && info.chips.length) || 1;
    const key = `${sids}|${meta && meta.sub}|${info.title}|${info.emulation}`;
    if (this.built !== key || !this.wrap.firstElementChild) {
      this.built = key;
      this.build(sids);
    }
    const regs = snap ? snap.regs : new Uint8Array(sids * 32);
    const clock = info.clockUsed === 'NTSC' ? 1022727 : 985248;
    const accent = viz.accent || '#2f7bff';

    this.scope(this.out, accent);
    this.voiceEls.forEach((ve, v) => {
      const s = v / 3 | 0;
      const b = s * 32 + (v % 3) * 7;
      const ctrl = regs[b + 4];
      const muted = chip.sidMuted(s, v % 3);
      const lvl = muted ? 0 : (this.env[v] || { lvl: 0 }).lvl;
      ve.el.classList.toggle('muted', muted);
      ve.el.classList.toggle('gate', !muted && !!(ctrl & 1));
      this.set(ve.note, this.noteName(regs[b] | (regs[b + 1] << 8), clock));
      this.set(ve.wave, this.waveName(ctrl));
      ve.env.style.transform = `scaleY(${lvl.toFixed(3)})`;
      this.voiceScope(ve.canvas, ctrl, ((regs[b + 2] | (regs[b + 3] << 8)) & 0xfff) / 4096, lvl, v, accent);
    });

    this.chipEls.forEach((ce, s) => {
      const R = regs.subarray(s * 32, s * 32 + 32);
      ce.dig.classList.toggle('off', chip.sidMuted(s, 3));
      for (let v = 0; v < 3; v++) {
        const b = v * 7;
        const freq = R[b] | (R[b + 1] << 8);
        const ctrl = R[b + 4];
        this.set(ce.rows.note[v], this.noteName(freq, clock));
        this.set(ce.rows.freq[v], svHex(freq, 4));
        this.set(ce.rows.pw[v], svHex((R[b + 2] | (R[b + 3] << 8)) & 0xfff, 3));
        this.set(ce.rows.adsr[v], svHex(R[b + 5], 2) + svHex(R[b + 6], 2));
        this.set(ce.rows.wave[v], this.waveName(ctrl));
        // control bits: test, ring, sync, gate
        const bits = [[0x08, 'T'], [0x04, 'R'], [0x02, 'S'], [0x01, 'G']].map(([bit, l]) => `<i class="${ctrl & bit ? 'on' : ''}">${l}</i>`).join('');
        const cell = ce.rows.ctrl[v];
        if (this.cells.get(cell) !== bits) {
          this.cells.set(cell, bits);
          cell.innerHTML = bits;
        }
        const quiet = !(ctrl & 1);
        const muted = chip.sidMuted(s, v);
        for (const el of ce.cols[v]) {
          el.classList.toggle('quiet', quiet);
          el.classList.toggle('muted', muted);
        }
      }
      const cutoff = (R[0x15] & 7) | (R[0x16] << 3);
      const mode = R[0x18] >> 4;
      const modeTxt = [mode & 1 ? 'LP' : '', mode & 2 ? 'BP' : '', mode & 4 ? 'HP' : ''].filter(Boolean).join('+') || T('opt.off');
      const routed = [0, 1, 2].filter((v) => R[0x17] & (1 << v)).map((v) => `CH${s * 3 + v + 1}`).join(', ') || '—';
      const f = `<span>${esc(T('sv.filter'))} <b>${esc(modeTxt)}</b></span><span>${esc(T('sv.cutoff'))} <b>${svHex(cutoff, 3)}</b></span><span>${esc(T('sv.resonance'))} <b>${R[0x17] >> 4}</b></span><span>${esc(T('sv.routed'))} <b>${esc(routed)}</b></span><span>${esc(T('sv.volume'))} <b>${R[0x18] & 15}</b></span>`;
      if (this.cells.get(ce.filter) !== f) {
        this.cells.set(ce.filter, f);
        ce.filter.innerHTML = f;
      }
    });
  },

  // Canvas at the device's resolution; returns the context and the size in CSS pixels
  fit(canvas) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    return { c, w, h };
  },

  grid(c, w, h) {
    c.strokeStyle = '#141a26';
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < 8; i++) {
      const x = Math.round((w * i) / 8) + 0.5;
      c.moveTo(x, 0);
      c.lineTo(x, h);
    }
    c.moveTo(0, Math.round(h / 2) + 0.5);
    c.lineTo(w, Math.round(h / 2) + 0.5);
    c.stroke();
  },

  // The output, from the analyser (same as the oscilloscope on Now Playing)
  scope(canvas, color) {
    const { c, w, h } = this.fit(canvas);
    if (!w || !h) return;
    this.grid(c, w, h);
    if (!viz.anL) return;
    const n = viz.anL.fftSize;
    if (!this.td || this.td.length !== n) this.td = new Float32Array(n);
    viz.anL.getFloatTimeDomainData(this.td);
    const d = this.td;
    let s = 0; // start at a rising zero crossing, so the picture stands still
    for (let i = 1; i < n / 2; i++) {
      if (d[i - 1] < 0 && d[i] >= 0) {
        s = i;
        break;
      }
    }
    const len = Math.floor(n / 2);
    c.strokeStyle = color;
    c.lineWidth = 1.6;
    c.lineJoin = 'round';
    c.beginPath();
    for (let i = 0; i < len; i++) {
      const v = chip.paused ? 0 : Math.max(-1, Math.min(1, d[s + i] * 1.8));
      const x = (i / (len - 1)) * w;
      const y = h / 2 - v * (h / 2 - 3);
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.stroke();
  },

  // Two periods of the voice's waveform, drawn from its registers
  voiceScope(canvas, ctrl, duty, lvl, v, color) {
    const { c, w, h } = this.fit(canvas);
    if (!w || !h) return;
    this.grid(c, w, h);
    if (!this.noise) this.noise = Float32Array.from({ length: 256 }, () => Math.random() * 2 - 1);
    const steps = Math.max(40, Math.floor(w / 1.5));
    const amp = (h / 2 - 3) * lvl;
    const shift = Math.floor(performance.now() / 33) * 7 + v * 31;
    c.strokeStyle = lvl > 0.02 ? color : '#2c3446';
    c.lineWidth = 1.6;
    c.lineJoin = 'round';
    c.beginPath();
    for (let i = 0; i <= steps; i++) {
      const p = ((i / steps) * 2) % 1;
      let val = 0;
      let parts = 0;
      if (ctrl & 0x10) { val += p < 0.5 ? p * 4 - 1 : 3 - p * 4; parts++; }
      if (ctrl & 0x20) { val += p * 2 - 1; parts++; }
      if (ctrl & 0x40) { val += p < duty ? 1 : -1; parts++; }
      if (ctrl & 0x80) { val += this.noise[(i + shift) & 255]; parts++; }
      if (parts > 1) val /= parts;
      if (ctrl & 0x08) val = 0; // test bit: the oscillator stands still
      const x = (i / steps) * w;
      const y = h / 2 - val * amp;
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.stroke();
  }
};

// ---------------------------------------------------------------------------
// AY view: the same screen for the AY-3-8910 / YM2149 (ZX Spectrum, Amstrad CPC, Atari ST):
// oscilloscopes of the output and of channels A, B, C of every chip (drawn from the registers:
// the tone's square and the noise, as loud as the volume or the envelope; click a channel to
// mute it), the tune's data and the registers of every chip (TurboSound: two). The engines
// send a snapshot every 10 ms of song time, see native/common/ay_regs.h.
// ---------------------------------------------------------------------------
const AY = {
  size: 20,
  // envelope shapes R13 0..15
  shapes: ['╲▁▁▁', '╲▁▁▁', '╲▁▁▁', '╲▁▁▁', '╱▁▁▁', '╱▁▁▁', '╱▁▁▁', '╱▁▁▁', '╲╲╲╲', '╲▁▁▁', '╲╱╲╱', '╲▔▔▔', '╱╱╱╱', '╱▔▔▔', '╱╲╱╲', '╱▁▁▁'],
  // the shapes' three segments: 0 falling, 1 rising, 2 low, 3 high (as ay_env_level)
  segs: [[0, 2, 2], [0, 2, 2], [0, 2, 2], [0, 2, 2], [1, 2, 2], [1, 2, 2], [1, 2, 2], [1, 2, 2],
    [0, 0, 0], [0, 2, 2], [0, 1, 0], [0, 3, 3], [1, 1, 1], [1, 3, 3], [1, 0, 1], [1, 2, 2]]
};

const ayHz = (hz) => (!isFinite(hz) || hz <= 0 ? '—' : hz >= 10000 ? `${(hz / 1000).toFixed(1)} kHz` : hz >= 100 ? `${Math.round(hz)} Hz` : `${hz.toFixed(1)} Hz`);
const ayMHz = (clock) => `${(clock / 1e6).toFixed(clock % 1000 ? 4 : 2)} MHz`;

// ---------------------------------------------------------------------------
// The voices of the chip music that is heard, for visualizer plugins (host.onVoices,
// extPlugins.syncVoices): SID and AY from the register snapshots at the time heard. null when
// no such music plays. A voice: { chip, ch, note (MIDI number with its fraction; null without
// a pitch), level 0..1 (the SID's envelope as sidView follows it, the AY's volume or envelope),
// gate, noise, wave (SID: 'tri' | 'saw' | 'pulse' | 'noise' joined by '+'; AY: 'tone' |
// 'noise' | 'tone+noise' | 'env'), muted }
// ---------------------------------------------------------------------------
// Voices of a tracker module for visualizer plugins (chipVoices, kind 'mod'): each channel's
// note is the last one its pattern gave it (the rows between two positions read too), its level
// the engine's channel VU, both at what is heard now (positions queued by their audio time, as
// the pattern view does). The pitch is the note's: slides and vibrato do not show.
const MOD_NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const modVoices = {
  want: false,
  q: [], // positions { ct, order, pattern, row, vu }, oldest first
  gen: -1,
  ch: [], // per channel { note, ins, used }
  last: null, // the position read up to: { order, row }

  use(on) {
    if (on === this.want) return;
    this.want = on;
    this.q = [];
    tracker.post('posRate', { val: trackerPosRate() });
  },

  onPosition() {
    if (!this.want || media !== tracker || !tracker.pos) return;
    const p = tracker.pos;
    this.q.push({ ct: p.ct, order: p.order, pattern: p.pattern, row: p.row, vu: p.vu });
    if (this.q.length > 240) this.q.splice(0, this.q.length - 240);
  },

  // The position coming out of the speakers now
  heard() {
    const q = this.q;
    if (!q.length) return null;
    const c = viz.ctx;
    let now = c ? c.currentTime - (c.outputLatency || 0) - (c.baseLatency || 0) : Infinity;
    const ts = c && c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    if (ts && ts.contextTime > 0) now = ts.contextTime;
    let i = q.length - 1;
    while (i > 0 && q[i].ct > now) i--;
    const e = q[i];
    if (i > 1) q.splice(0, i - 1); // the older ones are done
    return e;
  },

  // One row: the notes and instruments it gives the channels ("C-5 01 .. A0F", "===" off)
  apply(rows, r) {
    const row = rows && rows[r];
    if (!row) return;
    row.forEach((cell, c) => {
      const text = String((cell && cell[0]) || '');
      const st = (this.ch[c] ||= { note: null, ins: 0, used: false });
      const m = /^([A-G])([-#])(\d)/.exec(text);
      if (m) {
        st.note = m[3] * 12 + MOD_NOTE[m[1]] + (m[2] === '#' ? 1 : 0);
        st.used = true;
      } else if (/^(===|\^\^\^)/.test(text)) st.note = null;
      const ins = parseInt(text.slice(4, 7), 10);
      if (ins > 0) st.ins = ins;
    });
  },

  // Read the rows from the last position to e; false while its pattern is not here yet
  advance(e) {
    const rows = tracker.patterns.get(e.pattern);
    if (!rows) {
      tracker.getPattern(e.pattern);
      return false;
    }
    const l = this.last;
    let from = e.row;
    if (l && l.order === e.order && e.row > l.row && e.row - l.row <= 32) from = l.row + 1;
    else if (l && e.order !== l.order && e.row <= 8) from = 0; // the next pattern: its first rows
    else if (l && l.order === e.order && l.row === e.row) return true;
    for (let r = from; r <= e.row; r++) this.apply(rows, r);
    this.last = { order: e.order, row: e.row };
    // the next pattern, ready before it plays
    const next = tracker.meta && tracker.meta.orders ? tracker.meta.orders[e.order + 1] : undefined;
    if (next != null && next >= 0 && next < 0xfe) tracker.getPattern(next);
    return true;
  },

  frame() {
    const meta = tracker.meta;
    if (!meta) return null;
    const gen = tracker._patGen;
    if (gen !== this.gen) {
      this.gen = gen;
      this.ch = [];
      this.last = null;
      this.q = [];
    }
    const e = this.heard();
    if (e) this.advance(e);
    const n = meta.channels ? meta.channels.length : 0;
    const names = meta.instruments && meta.instruments.some((x) => x && x.trim()) ? meta.instruments : meta.samples || [];
    const voices = [];
    for (let c = 0; c < n; c++) {
      const st = this.ch[c] || { note: null, ins: 0, used: false };
      const muted = patternView.muted.has(c);
      const vu = e && e.vu ? Math.max(e.vu[c * 2] || 0, e.vu[c * 2 + 1] || 0) : 0;
      voices.push({
        chip: 0,
        ch: c,
        note: st.note,
        level: muted || tracker.paused ? 0 : Math.min(1, vu ** 0.75),
        gate: st.note != null,
        noise: false,
        wave: st.ins ? String(names[st.ins - 1] || '').trim() || `#${st.ins}` : '',
        used: st.used,
        muted
      });
    }
    const model = meta.typeLong || String(meta.type || 'MOD').toUpperCase();
    return { gen, paused: !!tracker.paused, kind: 'mod', chips: 1, models: [model], voices };
  }
};

function chipVoices() {
  if (media === tracker) return modVoices.frame();
  const midi = (hz) => (hz > 0 ? 69 + 12 * Math.log2(hz / 440) : null);
  const base = { gen: chip._gen, paused: !!chip.paused };
  if (sidView.applies()) {
    const snap = sidView.current();
    if (!snap) return { ...base, kind: 'sid', chips: 0, models: [], voices: [] };
    const info = (chip.meta && chip.meta.info) || {};
    const clock = info.clockUsed === 'NTSC' ? 1022727 : 985248;
    const sids = Math.max(1, snap.regs.length / 32);
    const models = Array.from({ length: sids }, (_, s) => ((info.chips && (info.chips[s] || info.chips[0])) || {}).model || '6581');
    const voices = [];
    for (let v = 0; v < sids * 3; v++) {
      const s = (v / 3) | 0;
      const b = s * 32 + (v % 3) * 7;
      const R = snap.regs;
      const ctrl = R[b + 4];
      const freq = R[b] | (R[b + 1] << 8);
      const waves = SV.waves.filter(([bit]) => ctrl & bit).map(([, n]) => n.toLowerCase());
      const muted = chip.sidMuted(s, v % 3);
      const env = (sidView.env[v] || { lvl: 0 }).lvl;
      voices.push({
        chip: s,
        ch: v % 3,
        note: freq ? midi((freq * clock) / 16777216) : null,
        // the test bit (8) or no waveform: silent
        level: muted || ctrl & 8 || !waves.length ? 0 : env,
        gate: !!(ctrl & 1),
        noise: waves.length === 1 && waves[0] === 'noise',
        wave: waves.join('+'),
        muted
      });
    }
    return { ...base, kind: 'sid', chips: sids, models, voices };
  }
  if (ayView.applies()) {
    const snap = ayView.current();
    if (!snap) return { ...base, kind: 'ay', chips: 0, models: [], voices: [] };
    const n = Math.max(1, snap.regs.length / 20);
    const models = [];
    const voices = [];
    for (let c = 0; c < n; c++) {
      const st = ayView.parse(snap.regs.subarray(c * 20, c * 20 + 20));
      models.push(st.ym ? 'YM2149' : 'AY-3-8910');
      st.ch.forEach((v, i) => {
        const muted = chip.sidMuted(c, i);
        const sounds = v.tone || v.noise;
        voices.push({
          chip: c,
          ch: i,
          note: v.tone && v.period ? midi(st.clock / (16 * v.period)) : null,
          level: muted || !sounds ? 0 : v.lvl,
          gate: sounds && v.lvl > 0,
          noise: v.noise && !v.tone,
          wave: v.envOn ? 'env' : v.tone && v.noise ? 'tone+noise' : v.tone ? 'tone' : v.noise ? 'noise' : '',
          muted
        });
      });
    }
    return { ...base, kind: 'ay', chips: n, models, voices };
  }
  return null;
}

const ayView = Object.assign(Object.create(sidView), {
  on: false,
  raf: 0,
  snaps: [], // [{t, regs: Uint8Array(20 * chips)}], oldest first
  gen: -1,
  env: [],
  envT: -1,
  built: '',
  cells: new Map(),
  td: null,
  noise: null,

  applies() {
    const info = chip.meta && chip.meta.info;
    return media === chip && chip.loaded && !!(info && info.ay);
  },

  // clicks (mute) are handled by sidView.bind on the same element
  bind() {
    this.wrap = $('#sidView');
    new ResizeObserver(() => this.on && this.kick()).observe(this.wrap);
    document.addEventListener('visibilitychange', () => this.on && this.kick());
  },

  envelopes() {}, // the engines report the envelope's level

  // A chip's registers as the view needs them
  parse(R) {
    const clock = (R[16] | (R[17] << 8) | (R[18] << 16) | (R[19] << 24)) >>> 0 || 1773400;
    const env = R[14] / 31;
    return {
      clock,
      ym: !!(R[15] & 1),
      noiseP: R[6] & 31,
      envP: R[11] | (R[12] << 8),
      shape: R[13] & 15,
      envLvl: R[14],
      mixer: R[7],
      ch: [0, 1, 2].map((i) => {
        const period = R[i * 2] | ((R[i * 2 + 1] & 15) << 8);
        const envOn = !!(R[8 + i] & 16);
        return {
          period,
          tone: !(R[7] & (1 << i)),
          noise: !(R[7] & (8 << i)),
          envOn,
          vol: R[8 + i] & 15,
          lvl: envOn ? env : (R[8 + i] & 15) / 15
        };
      })
    };
  },

  noteOf(period, clock) {
    if (!period) return '···';
    const midi = Math.round(69 + 12 * Math.log2(clock / (16 * period) / 440));
    if (midi < 0 || midi > 127) return '···';
    return `${SV.notes[midi % 12]}${Math.floor(midi / 12) - 1}`;
  },

  modeOf(c) {
    const m = [c.tone ? 'T' : '', c.noise ? 'N' : ''].filter(Boolean).join('+') || '—';
    return c.envOn ? `${m} · E` : m;
  },

  chName(s, i, chips) {
    return `${chips > 1 ? s + 1 : ''}${'ABC'[i]}`;
  },

  // ---- the page, built again when the tune (or its number of chips) changes
  build(chips, st0) {
    const meta = chip.meta;
    const info = (meta && meta.info) || {};
    const t = currentTrack();
    this.cells.clear();
    const dl = (k, v) => (v ? `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>` : '');
    const ym = st0 ? st0.ym : /YM/i.test(info.chip || '');
    const chipName = ym ? 'YM2149' : 'AY-3-8912';
    const beeper = info.channels === 4; // an .ay file: the ZX Spectrum's beeper too
    const voices = [];
    for (let s = 0; s < chips; s++) {
      for (let v = 0; v < 3; v++) {
        voices.push(`<button type="button" class="sv-voice" data-sid="${s}" data-voice="${v}">
          <span class="sv-voice-h"><b>${this.chName(s, v, chips)}</b><span class="sv-vnote mono"></span><span class="sv-vwave"></span><span class="sv-vmute">${esc(T('sv.muted'))}</span></span>
          <span class="sv-voice-b"><canvas class="sv-vcanvas"></canvas><span class="sv-env"><i></i></span></span>
        </button>`);
      }
    }
    const rows = [['note', T('sv.note')], ['period', T('ay.period')], ['freq', T('sv.freq')], ['vol', T('sv.volume')], ['mix', T('ay.mixer')]];
    const tables = [];
    for (let s = 0; s < chips; s++) {
      const cols = [0, 1, 2].map((v) => this.chName(s, v, chips));
      tables.push(`<div class="sv-chip pv-side">
        <div class="sv-chip-h"><span class="label-sm">${ym ? 'YM' : 'AY'} ${s + 1}</span><span class="sv-chip-sub mono"></span>
          ${beeper && !s ? `<button type="button" class="sv-dig" data-sid="0" data-voice="3" title="${esc(T('ay.beeperTip'))}">${esc(T('ay.beeper'))}</button>` : ''}</div>
        <table class="sv-regs ay-regs mono"><thead><tr><th></th>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([k, l]) => `<tr data-row="${k}"><th>${esc(l)}</th>${[0, 1, 2].map(() => '<td></td>').join('')}</tr>`).join('')}</tbody></table>
        <div class="sv-filter pv-status"></div>
      </div>`);
    }
    const sub = meta && meta.subs > 1 ? T('sub.label', { n: meta.sub + 1, total: meta.subs }) : '';
    const name = (meta && meta.subs > 1 && info.subsongNames && info.subsongNames[meta.sub]) || '';
    const clock = st0 ? st0.clock : 0;
    this.wrap.innerHTML = `
      <div class="pv-top">
        <div class="pv-name"><span class="fmt-badge chip">${ym ? 'YM' : 'AY'}</span>
          <div class="ellip"><div class="pv-title ellip">${esc(info.title || (t && t.title) || '')}</div>
          <div class="pv-type ellip">${esc([info.artist, info.copyright, name, sub].filter(Boolean).join(' · '))}</div></div></div>
      </div>
      <div class="sv-scopes">
        <div class="sv-out"><span class="sv-cap label-sm">${esc(T('sv.output'))}</span><canvas class="sv-ocanvas"></canvas></div>
        <div class="sv-voices">${voices.join('')}</div>
      </div>
      <div class="sv-body">
        <div class="pv-side sv-info">
          <div class="label-sm pv-side-h">${esc(T('sv.tune'))}</div>
          <dl class="tech sv-tech">
            ${dl(T('sv.format'), info.format || '')}
            ${dl(T('ay.system'), info.system || '')}
            ${dl(T('ay.chip'), chips > 1 ? `${chips}× ${chipName} (TurboSound)` : chipName)}
            ${dl(T('sv.clock'), clock ? ayMHz(clock) : '')}
            ${dl(T('ay.channels'), String(chips * 3 + (beeper ? 1 : 0)))}
            ${dl(T('ay.timer'), info.timer || '')}
            ${dl(T('ay.player'), info.player || '')}
            ${dl(T('ay.comment'), info.comment || '')}
          </dl>
        </div>
        <div class="sv-chips">${tables.join('')}</div>
      </div>`;
    this.out = this.wrap.querySelector('.sv-ocanvas');
    this.voiceEls = [...this.wrap.querySelectorAll('.sv-voice')].map((el) => ({
      el,
      note: el.querySelector('.sv-vnote'),
      wave: el.querySelector('.sv-vwave'),
      canvas: el.querySelector('.sv-vcanvas'),
      env: el.querySelector('.sv-env i')
    }));
    this.chipEls = [...this.wrap.querySelectorAll('.sv-chip')].map((el) => ({
      el,
      sub: el.querySelector('.sv-chip-sub'),
      dig: el.querySelector('.sv-dig'),
      rows: Object.fromEntries(rows.map(([k]) => [k, [...el.querySelectorAll(`tr[data-row="${k}"] td`)]])),
      cols: [0, 1, 2].map((v) => [...el.querySelectorAll(`tbody td:nth-child(${v + 2}), thead th:nth-child(${v + 2})`)]),
      status: el.querySelector('.sv-filter')
    }));
  },

  draw() {
    const meta = chip.meta;
    const info = (meta && meta.info) || {};
    const snap = this.current();
    const chips = snap ? Math.max(1, snap.regs.length / AY.size) : 1;
    const regs = snap ? snap.regs : new Uint8Array(chips * AY.size);
    const st = [];
    for (let s = 0; s < chips; s++) st.push(this.parse(regs.subarray(s * AY.size, (s + 1) * AY.size)));
    const key = `ay|${chips}|${meta && meta.sub}|${info.title}|${info.chip}|${st[0].ym}|${snap ? st[0].clock : 0}`;
    if (this.built !== key || !this.wrap.firstElementChild) {
      this.built = key;
      this.build(chips, snap ? st[0] : null);
    }
    const accent = viz.accent || '#2f7bff';

    this.scope(this.out, accent);
    this.voiceEls.forEach((ve, v) => {
      const s = v / 3 | 0;
      const c = st[s].ch[v % 3];
      const muted = chip.sidMuted(s, v % 3);
      const lvl = muted ? 0 : c.lvl;
      ve.el.classList.toggle('muted', muted);
      ve.el.classList.toggle('gate', !muted && lvl > 0 && (c.tone || c.noise || c.envOn));
      this.set(ve.note, c.tone ? this.noteOf(c.period, st[s].clock) : '···');
      this.set(ve.wave, this.modeOf(c));
      ve.env.style.transform = `scaleY(${lvl.toFixed(3)})`;
      this.ayScope(ve.canvas, st[s], c, lvl, v, accent);
    });

    this.chipEls.forEach((ce, s) => {
      const S = st[s];
      this.set(ce.sub, `${S.ym ? 'YM2149' : 'AY-3-8912'} · ${ayMHz(S.clock)}`);
      if (ce.dig) ce.dig.classList.toggle('off', chip.sidMuted(0, 3));
      for (let v = 0; v < 3; v++) {
        const c = S.ch[v];
        this.set(ce.rows.note[v], this.noteOf(c.period, S.clock));
        this.set(ce.rows.period[v], svHex(c.period, 3));
        this.set(ce.rows.freq[v], c.period ? ayHz(S.clock / (16 * c.period)) : '—');
        this.set(ce.rows.vol[v], c.envOn ? `E ${S.envLvl >> 1}` : String(c.vol));
        // mixer: tone, noise, envelope
        const bits = [[c.tone, 'T'], [c.noise, 'N'], [c.envOn, 'E']].map(([on, l]) => `<i class="${on ? 'on' : ''}">${l}</i>`).join('');
        const cell = ce.rows.mix[v];
        if (this.cells.get(cell) !== bits) {
          this.cells.set(cell, bits);
          cell.innerHTML = bits;
        }
        const quiet = !c.lvl || !(c.tone || c.noise || c.envOn);
        const muted = chip.sidMuted(s, v);
        for (const el of ce.cols[v]) {
          el.classList.toggle('quiet', quiet);
          el.classList.toggle('muted', muted);
        }
      }
      const f = `<span>${esc(T('ay.noise'))} <b>${svHex(S.noiseP, 2)}</b> ${esc(ayHz(S.clock / (16 * Math.max(1, S.noiseP))))}</span>` // period 0 runs as 1
        + `<span>${esc(T('ay.envelope'))} <b>${svHex(S.envP, 4)}</b> ${esc(ayHz(S.clock / (256 * Math.max(1, S.envP))))}</span>`
        + `<span>${esc(T('ay.shape'))} <b class="ay-shape">${AY.shapes[S.shape]}</b> ${svHex(S.shape, 1)}</span>`
        + `<span>${esc(T('ay.level'))} <b>${S.envLvl >> 1}</b></span>`
        + `<span>${esc(T('ay.mixer'))} <b>${svHex(S.mixer, 2)}</b></span>`;
      if (this.cells.get(ce.status) !== f) {
        this.cells.set(ce.status, f);
        ce.status.innerHTML = f;
      }
    });
  },

  // Level of an envelope shape at x (0..2: two of its repeating periods), -1..1
  envWave(shape, x) {
    const i = 32 + Math.min(63, Math.floor(x * 32));
    const seg = AY.segs[shape][i >> 5];
    const k = i & 31;
    const lvl = seg === 0 ? 31 - k : seg === 1 ? k : seg === 2 ? 0 : 31;
    return (lvl / 31) * 2 - 1;
  },

  // Two periods of the channel's tone (square), noise where it is on, as loud as its level;
  // with neither, the envelope itself when it runs fast enough to be heard (a "buzzer")
  ayScope(canvas, S, c, lvl, v, color) {
    const { c: g, w, h } = this.fit(canvas);
    if (!w || !h) return;
    this.grid(g, w, h);
    if (!this.noise) this.noise = Float32Array.from({ length: 256 }, () => Math.random() * 2 - 1);
    const steps = Math.max(40, Math.floor(w / 1.5));
    const amp = (h / 2 - 3) * lvl;
    const shift = Math.floor(performance.now() / 33) * 7 + v * 31;
    const buzzer = !c.tone && !c.noise && c.envOn && S.envP > 0 && S.envP < 512 && [8, 10, 12, 14].includes(S.shape);
    // noise steps over the picture: as many as fit in two tone periods, or a fixed number
    const nSteps = c.tone ? Math.max(2, Math.min(steps, (2 * c.period) / Math.max(1, S.noiseP))) : 24;
    g.strokeStyle = lvl > 0.02 ? color : '#2c3446';
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      let val = 0;
      if (buzzer) val = this.envWave(S.shape, x * 2);
      else if (c.tone || c.noise) {
        const tone = !c.tone || (x * 2) % 1 < 0.5;
        const noise = !c.noise || this.noise[(Math.floor(x * nSteps) + shift) & 255] > 0;
        val = tone && noise ? 1 : -1;
      }
      const px = x * w;
      const y = h / 2 - val * (buzzer ? h / 2 - 3 : amp);
      if (i) g.lineTo(px, y);
      else g.moveTo(px, y);
    }
    g.stroke();
  }
});

const patternView = {
  metaKey: null,
  follow: true,
  clockOff: null,
  muted: new Set(), // channels switched off by clicking their header
  pats: new Map(), // pattern index -> rows of cells of segments
  pending: new Set(),
  hist: [], // recent positions from the worklet: { t, rowT, order, pattern, row, speed, tempo, at }
  vu: [],
  shownOrder: -1,
  shownPattern: -1,
  scrollRow: -1,
  statusText: '',
  statusAt: 0,
  raf: 0,
  colW: 4,
  cw: 7.2,
  dpr: 1,
  W: 0,
  H: 0,
  names: [],
  ctx: null,
  mono: 'monospace',

  bind() {
    const sc = $('#pvScroll');
    this.ctx = $('#pvCanvas').getContext('2d', { alpha: false });
    this.mono = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace';
    $('#pvFollow').addEventListener('change', (e) => {
      this.follow = e.target.checked;
      this.kick();
    });
    $('#pvExport').classList.toggle('hidden', !api.saveDialog);
    exportPop.init();
    mixerView.bind();
    $('#pvCompact').addEventListener('change', (e) => {
      setSetting('pvCompact', e.target.checked);
      this.layout();
      this.kick();
    });
    $$('#pvScrollSeg button').forEach((b) =>
      b.addEventListener('click', () => {
        setSetting('pvScroll', b.dataset.scroll);
        this.sm = null;
        // Choosing a mode means following the song again
        if (!this.follow) {
          this.follow = true;
          $('#pvFollow').checked = true;
        }
        this.kick();
      })
    );
    $('#pvOrders').addEventListener('click', (e) => {
      const li = e.target.closest('[data-order]');
      if (li && this.src.loaded) this.jump(Number(li.dataset.order), 0);
    });
    $('#pvCanvas').addEventListener('click', (e) => {
      const c = this.headChannel(e.offsetX, e.offsetY);
      if (c >= 0) this.toggleMute(c);
    });
    // right click on a channel's header: that channel alone (again: all channels)
    $('#pvCanvas').addEventListener('contextmenu', (e) => {
      const c = this.headChannel(e.offsetX, e.offsetY);
      if (c < 0) return;
      e.preventDefault();
      this.solo(c);
    });
    $('#pvCanvas').addEventListener('mousemove', (e) => {
      const c = this.headChannel(e.offsetX, e.offsetY);
      const cv = $('#pvCanvas');
      cv.style.cursor = c >= 0 ? 'pointer' : '';
      cv.title = c >= 0 ? this.headTip(c) : '';
    });
    $('#pvCanvas').addEventListener('dblclick', (e) => {
      const hit = this.hitRow(e.offsetY);
      if (hit && this.src.loaded) this.jump(hit.order, hit.row);
    });
    sc.addEventListener('wheel', (e) => {
      if (this.follow && !media.paused && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        this.follow = false;
        $('#pvFollow').checked = false;
      }
    }, { passive: true });
    sc.addEventListener('scroll', () => this.kick(), { passive: true });
    new ResizeObserver(() => {
      this.layout();
      this.kick();
    }).observe(sc);
    document.addEventListener('visibilitychange', () => this.kick());
  },

  // What the view shows: the tracker engine, or the live analysis of other audio
  get src() {
    return media === tracker ? tracker : liveSrc;
  },

  active() {
    if (sidView.applies() || ayView.applies()) return false; // the SID or AY view instead
    return media === tracker ? !!(tracker.loaded && tracker.meta) : liveSrc.isOn();
  },

  visible() {
    return state.view === 'pattern' && !document.hidden && !instView.tabOn() && this.active() && !mixerView.shown;
  },

  reset() {
    this.metaKey = null;
    this.pats.clear();
    this.pending.clear();
    this.hist = [];
    this.shownOrder = -1;
    this.shownPattern = -1;
    this.scrollRow = -1;
    if (state.view === 'pattern') this.show();
  },

  show() {
    const regView = sidView.applies() ? sidView : ayView.applies() ? ayView : null;
    if (instView.tabOn()) {
      // Instrument detection: the patterns (or the SID / AY view) stay as they are, hidden
      sidView.stop();
      ayView.stop();
      $('#view-pattern').classList.toggle('sid-mode', !!regView);
      $('#view-pattern').classList.toggle('is-empty', !this.active() && !regView);
      instView.show();
      return;
    }
    instView.hide();
    if (regView) {
      (regView === sidView ? ayView : sidView).stop();
      regView.show();
      return;
    }
    sidView.hide();
    ayView.hide();
    const on = this.active();
    $('#view-pattern').classList.toggle('is-empty', !on);
    $('#view-pattern').classList.toggle('pv-live', on && this.src === liveSrc);
    if (on && this.src === liveSrc) liveSrc.tick();
    if (!on) return;
    if (this.metaKey !== this.src.meta) this.renderMeta();
    if (!this.hist.length && this.src.pos) this.record(this.src.pos);
    mixerView.apply(); // the mixer, or the patterns laid out and drawn
  },

  renderMeta() {
    const m = this.src.meta;
    this.metaKey = m;
    this.pats.clear();
    this.pending.clear();
    this.hist = [];
    this.colW = 4;
    this.sm = null;
    // Mutes live in the worklet until another module loads
    if (this.muteMeta !== m) {
      this.muted.clear();
      this.muteMeta = m;
    }
    this.shownOrder = -1;
    this.shownPattern = -1;
    this.vu = new Array(m.channels.length * 2).fill(0);
    const t = currentTrack();
    $('#pvTitle').textContent = (m.title && m.title.trim()) || (t ? t.title : 'Modul');
    $('#pvType').textContent = [m.typeLong || m.type, T('fmt.channels', { n: m.channels.length }), m.tracker].filter(Boolean).join(' · ');
    $('#pvMixerN').textContent = m.channels.length;
    const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    $('#pvOrders').innerHTML = m.orders
      .map((p, i) => `<li data-order="${i}"><span class="o-i">${hex(i)}</span><span class="o-p">${p >= 0xfe ? (p === 0xfe ? '++' : '--') : hex(p)}</span></li>`)
      .join('');
    const list = m.instruments.length ? m.instruments : m.samples;
    $('#pvSamplesTitle').textContent = T(m.instruments.length ? 'pv.instruments' : 'pv.samples');
    $('#pvSamples').innerHTML = list
      .map((n, i) => `<li><span class="o-i">${m.instNums ? m.instNums[i] : hex(i + 1)}</span><span class="s-n">${esc(n) || '&nbsp;'}</span></li>`)
      .join('');
  },

  // Channel under a point in the header row, or -1
  headChannel(x, y) {
    if (!this.src.meta || !this.src.meta.canMute || y >= PV.headH || x < this.rnW) return -1;
    const c = Math.floor((x - this.rnW + $('#pvScroll').scrollLeft) / this.cellW);
    return c >= 0 && c < this.src.meta.channels.length ? c : -1;
  },

  toggleMute(c) {
    const on = !this.muted.has(c);
    if (on) this.muted.add(c);
    else this.muted.delete(c);
    this.src.setChannelMute(c, on);
    $('#pvCanvas').title = this.headTip(c);
    this.kick();
    if (!this.raf && this.visible()) this.draw();
  },

  // Every channel heard again
  unmuteAll() {
    for (const c of [...this.muted]) this.toggleMute(c);
    if (exportPop.open) exportPop.render();
  },

  // Is channel c the only one heard?
  soloed(c) {
    const n = this.src.meta ? this.src.meta.channels.length : 0;
    return n > 1 && !this.muted.has(c) && this.muted.size === n - 1;
  },

  // Channel c alone; when it is alone already, every channel again
  solo(c) {
    const n = this.src.meta.channels.length;
    const all = !this.soloed(c);
    for (let i = 0; i < n; i++) {
      const mute = all && i !== c;
      if (mute === this.muted.has(i)) continue;
      if (mute) this.muted.add(i);
      else this.muted.delete(i);
      this.src.setChannelMute(i, mute);
    }
    $('#pvCanvas').title = this.headTip(c);
    this.kick();
    if (!this.raf && this.visible()) this.draw();
    if (exportPop.open) exportPop.render(); // the muted channels it leaves out
  },

  // The header's tooltip: what a click and a right click do
  headTip(c) {
    return `${T(this.muted.has(c) ? 'pv.unmute' : 'pv.mute')} · ${T(this.soloed(c) ? 'pv.unsoloTip' : 'pv.soloTip')}`;
  },

  jump(order, row) {
    this.src.setOrderRow(order, row);
    this.hist = [];
    this.sm = null;
  },

  // ---- pattern data
  ensurePattern(idx) {
    if (idx < 0 || this.pats.has(idx) || this.pending.has(idx)) return;
    const meta = this.src.meta;
    this.pending.add(idx);
    this.src.getPattern(idx).then((rows) => {
      this.pending.delete(idx);
      if (this.src.meta !== meta || !rows) return;
      let w = this.colW;
      for (const row of rows) for (const [txt] of row) w = Math.max(w, txt.length);
      this.pats.set(idx, rows.map((row) => row.map(([txt, hl]) => cellSegments(txt, hl))));
      if (w !== this.colW) {
        this.colW = w;
        this.layout();
      }
      this.kick();
    });
  },

  // Pattern played before/after the given order position (skipping "+++" markers)
  orderStep(order, dir) {
    const o = this.src.meta.orders;
    for (let i = order + dir; i >= 0 && i < o.length; i += dir) {
      if (o[i] === 0xfe) continue;
      if (o[i] === 0xff) return null;
      return { order: i, pattern: o[i] };
    }
    return null;
  },

  // ---- geometry
  // Characters shown per cell: the whole cell, or only the note ("C-5") when compressed
  get cellChars() {
    return state.settings.pvCompact ? NOTE_CHARS : this.colW;
  },

  get cellW() {
    return Math.round(this.cellChars * this.cw + 17);
  },

  get rnW() {
    return Math.round(3 * this.cw + 12);
  },

  layout() {
    if (!this.ctx || !this.src.meta) return;
    const sc = $('#pvScroll');
    const W = sc.clientWidth;
    const H = sc.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const cv = $('#pvCanvas');
    if (W !== this.W || H !== this.H || dpr !== this.dpr) {
      this.W = W;
      this.H = H;
      this.dpr = dpr;
      cv.width = Math.max(1, Math.round(W * dpr));
      cv.height = Math.max(1, Math.round(H * dpr));
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
    }
    const g = this.ctx;
    g.font = `${PV.font}px ${this.mono}`;
    this.cw = g.measureText('0000000000').width / 10;
    const nch = this.src.meta.channels.length;
    const cellW = this.cellW;
    // Channel names cut to the column width once, not every frame
    g.font = `650 11px ${this.mono}`;
    this.names = this.src.meta.channels.map((name, i) => {
      let s = name || (state.settings.pvCompact ? String(i + 1) : `CH ${i + 1}`);
      while (s.length > 1 && g.measureText(s).width > cellW - 14) s = s.slice(0, -1);
      return s;
    });
    const rows = (this.shownPattern >= 0 && this.src.meta.patternRows[this.shownPattern]) || 64;
    const sp = $('#pvSpacer');
    sp.style.width = `${Math.max(W, this.rnW + nch * cellW)}px`;
    sp.style.height = `${H + (rows - 1) * PV.rowH}px`;
  },

  // Top of the centre row (where the playing row sits while following)
  get centerY() {
    return Math.round(PV.headH + (this.H - PV.headH) / 2 - PV.rowH / 2);
  },

  hitRow(y) {
    const v = this.frameState;
    if (!v || y < PV.headH) return null;
    const r = Math.floor(v.center + (y - this.centerY) / PV.rowH);
    const n = this.src.meta.patternRows[v.pattern] || 0;
    if (r >= 0 && r < n) return { order: v.order, row: r };
    return null;
  },

  // ---- timing
  record(p) {
    const last = this.hist[this.hist.length - 1];
    if (last && (p.t < last.t - 0.05 || p.t > last.t + 1)) this.hist = []; // seek / loop / restart
    this.hist.push({ t: p.t, ct: p.ct, rowT: p.rowT ?? p.t, order: p.order, pattern: p.pattern, row: p.row, speed: p.speed, tempo: p.tempo, at: performance.now() });
    while (this.hist.length > 2 && this.hist[0].t < p.t - 2) this.hist.shift();
  },

  latency() {
    const c = viz.ctx;
    return c ? (c.baseLatency || 0) + (c.outputLatency || 0) : 0;
  },

  // Song time that is coming out of the speakers right now. The audio clock
  // (getOutputTimestamp) is steady, unlike the arrival times of worklet messages.
  audibleTime(frameNow = performance.now()) {
    const h = this.hist;
    const last = h[h.length - 1];
    const c = viz.ctx;
    if (c && c.getOutputTimestamp && last.ct != null) {
      const ts = c.getOutputTimestamp();
      if (ts.contextTime > 0 && ts.performanceTime > 0) {
        // Offset between the audio clock and the page clock, smoothed: the raw
        // timestamp pair only refreshes once per audio callback
        const off = ts.contextTime - ts.performanceTime / 1000;
        if (this.clockOff == null || Math.abs(off - this.clockOff) > 0.05) this.clockOff = off;
        else this.clockOff += (off - this.clockOff) * 0.05;
        const now = this.clockOff + frameNow / 1000;
        let i = h.length - 1;
        while (i > 0 && h[i].ct > now) i--;
        const e = h[i];
        return e.t + Math.min(0.1, Math.max(-0.1, now - e.ct));
      }
    }
    return Math.min(last.t + 0.1, last.t + (frameNow - last.at) / 1000) - this.latency();
  },

  // What is audible now: { pattern, order, row, frac }
  position(frameNow) {
    if (this.src === liveSrc) return liveSrc.position();
    const h = this.hist;
    if (!h.length) return null;
    const last = h[h.length - 1];
    const t = media.paused ? last.t : this.audibleTime(frameNow);
    let i = h.length - 1;
    while (i > 0 && h[i].t > t) i--;
    const e = h[i];
    // Row length from speed/tempo; the measured length (next row start) only when
    // the tempo gives none. Measured starts are quantised to audio blocks.
    let dur = e.tempo > 0 ? (e.speed * 2.5) / e.tempo : 0;
    if (!(dur > 0)) {
      for (let j = i + 1; j < h.length; j++) {
        if (h[j].rowT !== e.rowT) {
          dur = h[j].rowT - e.rowT;
          break;
        }
      }
    }
    if (!(dur > 0)) dur = 0.12;
    const frac = media.paused ? 0 : Math.min(1.5, Math.max(0, (t - e.rowT) / dur));
    return { pattern: e.pattern, order: e.order, row: e.row, frac, rate: 1 / dur };
  },

  // The row shown at the centre line while following, per scroll mode:
  //   smooth  scrolls continuously at the song's row rate
  //   row     jumps one row at a time, like a tracker
  //   page    the page stands still and the bar walks down it; the next page replaces it
  followCenter(pos, n, next, frameNow) {
    const mode = state.settings.pvScroll;
    if (mode === 'smooth') return this.smoothCenter(pos, n, next, frameNow);
    this.sm = null;
    if (mode === 'page') {
      const visible = Math.max(1, Math.floor((this.H - PV.headH) / PV.rowH));
      const top = Math.floor(pos.row / visible) * visible;
      // Puts row `top` right under the channel header
      return top + (this.centerY - PV.headH) / PV.rowH;
    }
    return pos.row;
  },

  // Scroll at the song's row rate and pull gently towards the measured position, so
  // small timing errors never show up as a hitch. Jumps (seek, Bxx/Dxx) snap.
  smoothCenter(pos, n, next, frameNow) {
    const target = pos.row + pos.frac;
    const s = this.sm;
    let center = target;
    const dt = s && frameNow != null ? (frameNow - s.at) / 1000 : 0;
    if (s && !media.paused && dt > 0 && dt < 0.1) {
      let prev = s.center;
      if (pos.order !== s.order) prev = s.nextOrder === pos.order ? prev - s.n : null;
      if (prev != null) {
        const pred = prev + dt * pos.rate;
        center = pred + (target - pred) * 0.12;
        if (Math.abs(center - target) > 0.5) center = target;
      }
    }
    this.sm = { center, order: pos.order, nextOrder: next ? next.order : -1, n, at: frameNow };
    return center;
  },

  // ---- render loop
  kick() {
    if (!this.raf && this.visible()) this.raf = requestAnimationFrame((ts) => this.frame(ts));
  },

  // `ts` is the frame's vsync time, so successive frames advance by exactly one refresh
  frame(ts) {
    this.raf = 0;
    if (!this.visible()) return;
    if (this.src === liveSrc) {
      liveSrc.tick();
      // the instrument detection found another source: its channels change
      if (this.metaKey !== liveSrc.meta) {
        this.renderMeta();
        this.layout();
      }
    }
    this.draw(ts);
    this.drawnAt = performance.now();
    const settling = this.vu.some((v) => v > 0.002);
    if (media.paused && !settling) return;
    if (state.settings.smoothAnim) {
      this.raf = requestAnimationFrame((t) => this.frame(t));
      return;
    }
    // 30 frames a second: sleep on a timer instead of waking up on every display refresh
    this.raf = atReducedRate(() => {
      this.raf = requestAnimationFrame((t) => this.frame(t));
    });
  },

  onPosition() {
    const p = this.src.pos;
    // With the instrument tab open the patterns are not shown (and their meta is not read,
    // so show() would run again on every position report)
    if (!p || !this.active() || instView.tabOn()) return;
    if (this.metaKey !== this.src.meta) {
      if (state.view === 'pattern') this.show();
      else return;
    }
    this.record(p);
    if (state.view !== 'pattern') return;
    this.updateStatus(p);
    this.kick();
  },

  updateStatus(p) {
    const now = performance.now();
    if (now - this.statusAt < 100) return;
    this.statusAt = now;
    const m = this.src.meta;
    const rows = m.patternRows[p.pattern] || 64;
    const two = (n) => String(n).padStart(2, '0');
    const html = [
      `${esc(T('pv.speed'))} <b>${p.speed}</b> @ <b>${p.tempo}</b>`,
      `<b>${Math.round(p.bpm)}</b> BPM`,
      `${esc(T('pv.order'))} <b>${two(p.order)}</b>/${two(m.orders.length - 1)}`,
      `${esc(T('pv.row'))} <b>${two(p.row)}</b>/${two(rows - 1)}`,
      `${esc(T('pv.voices'))} <b>${p.voices}</b>`,
      `<b>${fmtTime(p.t)}</b>.${two(Math.floor((p.t % 1) * 10) * 10)}`
    ].map((x) => `<span>${x}</span>`).join('');
    if (html !== this.statusText) {
      this.statusText = html;
      $('#pvStatus').innerHTML = html;
    }
  },

  draw(frameNow) {
    const pos = this.position(frameNow);
    if (!pos) return;
    const m = this.src.meta;
    const g = this.ctx;
    const sc = $('#pvScroll');
    const { W, H, dpr } = this;
    const rowH = PV.rowH;
    const n = m.patternRows[pos.pattern] || 64;

    if (pos.pattern !== this.shownPattern) {
      this.shownPattern = pos.pattern;
      this.layout();
      $('#pvPatNo').textContent = pos.pattern.toString(16).toUpperCase().padStart(2, '0');
    }
    if (pos.order !== this.shownOrder) {
      const ol = $('#pvOrders');
      ol.querySelector('.cur')?.classList.remove('cur');
      const li = ol.children[pos.order];
      if (li) {
        li.classList.add('cur');
        li.scrollIntoView({ block: 'nearest' });
      }
      this.shownOrder = pos.order;
    }
    const next = this.orderStep(pos.order, 1);
    const prev = this.orderStep(pos.order, -1);
    this.ensurePattern(pos.pattern);
    if (next) this.ensurePattern(next.pattern);
    if (prev) this.ensurePattern(prev.pattern);

    // Vertical position: smooth while following, the scrollbar otherwise
    let center;
    if (this.follow) {
      center = this.followCenter(pos, n, next, frameNow);
      if (pos.row !== this.scrollRow) {
        this.scrollRow = pos.row;
        sc.scrollTop = pos.row * rowH;
      }
    } else {
      center = sc.scrollTop / rowH;
      this.scrollRow = -1;
    }
    this.frameState = { center, pattern: pos.pattern, order: pos.order };
    const cy = this.centerY;
    const sx = sc.scrollLeft;
    const cellW = this.cellW;
    const rnW = this.rnW;
    const nch = m.channels.length;
    const ch0 = Math.max(0, Math.floor((sx) / cellW));
    const ch1 = Math.min(nch - 1, Math.floor((sx + W - rnW) / cellW));
    const beat = m.rowsPerBeat || 4;
    const measure = m.rowsPerMeasure || 16;
    const cur = this.pats.get(pos.pattern);
    const nxt = next && this.pats.get(next.pattern);
    const prv = prev && this.pats.get(prev.pattern);

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = PV.bg;
    g.fillRect(0, 0, W, H);

    const r0 = Math.floor(center - (cy - PV.headH) / rowH) - 1;
    const r1 = Math.ceil(center + (H - cy) / rowH) + 1;
    // The playing row: fixed in the middle while following (it walks down the page in
    // page mode), at its place otherwise
    const barY = this.follow && state.settings.pvScroll !== 'page' ? cy : Math.round(cy + (pos.row - center) * rowH);
    const rowsToDraw = [];
    for (let r = r0; r <= r1; r++) {
      let data = null;
      let rr = r;
      let dim = false;
      if (r >= 0 && r < n) data = cur;
      else if (r >= n && nxt) {
        rr = r - n;
        data = nxt;
        dim = true;
      } else if (r < 0 && prv) {
        rr = r + prv.length;
        data = prv;
        dim = true;
      }
      if (!data || rr < 0 || rr >= data.length) continue;
      const y = Math.round(cy + (r - center) * rowH);
      rowsToDraw.push([y, rr, data[rr], dim]);
    }

    // Row backgrounds
    const gridW = Math.min(W, rnW + nch * cellW - sx);
    for (const [y, rr] of rowsToDraw) {
      if (rr % measure === 0) g.fillStyle = PV.measure;
      else if (rr % beat === 0) g.fillStyle = PV.beat;
      else continue;
      g.fillRect(0, y, gridW, rowH);
    }
    // Column separators
    g.fillStyle = PV.cellSep;
    for (let c = ch0; c <= ch1; c++) g.fillRect(rnW + c * cellW - sx, PV.headH, 1, H - PV.headH);

    // Cells
    g.font = `${PV.font}px ${this.mono}`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    const cw = this.cw;
    const chars = this.cellChars;
    const drawCells = (list, bright) => {
      for (const [y, , cells, dim] of list) {
        const rowAlpha = dim ? 0.35 : 1;
        const ty = y + rowH / 2 + 0.5;
        for (let c = ch0; c <= ch1; c++) {
          const segs = cells[c];
          if (!segs) continue;
          g.globalAlpha = this.muted.has(c) ? rowAlpha * 0.3 : rowAlpha;
          const x = rnW + c * cellW - sx + 9;
          for (const [off, txt, col] of segs) {
            if (off >= chars) break;
            g.fillStyle = bright ? (col === PV.colors.dot ? PV.dotBright : '#fff') : col;
            g.fillText(off + txt.length > chars ? txt.slice(0, chars - off) : txt, x + off * cw, ty);
          }
        }
      }
      g.globalAlpha = 1;
    };
    drawCells(rowsToDraw, false);
    // The playing-row bar: whatever scrolls through it is redrawn bright, clipped to it
    g.save();
    g.beginPath();
    g.rect(0, barY, gridW, rowH);
    g.clip();
    g.fillStyle = PV.bar;
    g.fillRect(0, barY, gridW, rowH);
    g.fillStyle = PV.cellSep;
    for (let c = ch0; c <= ch1; c++) g.fillRect(rnW + c * cellW - sx, barY, 1, rowH);
    drawCells(rowsToDraw.filter(([y]) => y > barY - rowH && y < barY + rowH), true);
    g.restore();
    g.fillStyle = PV.barLine;
    g.fillRect(0, barY, gridW, 1);
    g.fillRect(0, barY + rowH - 1, gridW, 1);

    // Row numbers (pinned left)
    const digits = n > 100 ? 3 : 2;
    g.textAlign = 'right';
    g.fillStyle = PV.bg;
    g.fillRect(0, PV.headH, rnW, H - PV.headH);
    const drawNumbers = (list, bright) => {
      for (const [y, rr, , dim] of list) {
        if (!bright) {
          g.fillStyle = rr % measure === 0 ? PV.measure : rr % beat === 0 ? PV.beat : PV.bg;
          g.fillRect(0, y, rnW, rowH);
        }
        g.globalAlpha = dim ? 0.35 : 1;
        g.fillStyle = bright ? '#fff' : rr % measure === 0 ? PV.rnMeasure : rr % beat === 0 ? PV.rnBeat : PV.rn;
        g.fillText(String(rr).padStart(digits, '0'), rnW - 6, y + rowH / 2 + 0.5);
        g.globalAlpha = 1;
      }
    };
    drawNumbers(rowsToDraw, false);
    g.save();
    g.beginPath();
    g.rect(0, barY, rnW, rowH);
    g.clip();
    g.fillStyle = PV.bar;
    g.fillRect(0, barY, rnW, rowH);
    drawNumbers(rowsToDraw.filter(([y]) => y > barY - rowH && y < barY + rowH), true);
    g.restore();
    g.fillStyle = PV.barLine;
    g.fillRect(0, barY, rnW, 1);
    g.fillRect(0, barY + rowH - 1, rnW, 1);

    this.drawHead(ch0, ch1, sx);
  },

  drawHead(ch0, ch1, sx) {
    const g = this.ctx;
    const { W } = this;
    const cellW = this.cellW;
    const rnW = this.rnW;
    const hh = PV.headH;
    g.fillStyle = PV.headBg;
    g.fillRect(0, 0, W, hh);
    g.fillStyle = PV.headLine;
    g.fillRect(0, hh - 1, W, 1);
    // VU levels ease towards the latest values like the old 70 ms CSS transition
    const p = this.src.pos;
    const playing = !media.paused;
    for (let i = 0; i < this.vu.length; i++) {
      const target = playing && p && p.vu ? Math.min(1, Math.sqrt(p.vu[i] || 0) * 1.4) : 0;
      this.vu[i] += (target - this.vu[i]) * 0.4;
    }
    g.font = `650 11px ${this.mono}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let c = ch0; c <= ch1; c++) {
      const x = rnW + c * cellW - sx;
      const off = this.muted.has(c);
      if (off) {
        g.fillStyle = PV.mutedBg;
        g.fillRect(x, 0, cellW, hh - 1);
      }
      g.fillStyle = PV.headSep;
      g.fillRect(x, 0, 1, hh - 1);
      g.fillStyle = off ? PV.mutedName : PV.chName;
      g.fillText(this.names[c] || '', x + cellW / 2, 12);
      if (off) {
        // "muted" strike line under the name instead of the VU meters
        g.fillRect(x + 8, 23, cellW - 16, 2);
        continue;
      }
      const bw = cellW - 16;
      for (let k = 0; k < 2; k++) {
        const lvl = this.vu[c * 2 + k] || 0;
        if (lvl <= 0.002) continue;
        const grad = g.createLinearGradient(x + 8, 0, x + 8 + bw, 0);
        grad.addColorStop(0, '#8a7400');
        grad.addColorStop(0.7, '#ffd400');
        grad.addColorStop(1, '#fff27a');
        g.fillStyle = grad;
        g.fillRect(x + 8, 22 + k * 4, bw * lvl, 3);
      }
    }
    g.fillStyle = PV.headBg;
    g.fillRect(0, 0, rnW, hh - 1);
  }
};
// ---------------------------------------------------------------------------
// Experimental: live "tracker" transcription of ordinary audio (MP3, FLAC, streams…)
// Rows of 120 ms (speed 6 @ 125 BPM, as in a ProTracker module) are written from the
// analyser's spectrum while the pattern view is open:
//   pitched channels  the strongest tones per register; a tone keeps its channel while it
//                     sounds ("..."), ends with "===", a new tone takes a free channel
//   drum channels     sudden rises of energy in the kick / snare / hi-hat bands
// It is an estimate from the mix, not real separation of the instruments.
// ---------------------------------------------------------------------------
const LIVE_ROW = 0.12;
const LIVE_LAYOUTS = {
  4: ['bass', 'lead', 'chrd', 'perc'],
  8: ['kick', 'snare', 'hihat', 'bass', 'lead', 'chrd', 'chrd', 'high'],
  16: ['kick', 'snare', 'hihat', 'bass', 'bass', 'lead', ...Array(8).fill('chrd'), 'high', 'high'],
  32: ['kick', 'snare', 'hihat', 'bass', 'bass', 'bass', 'lead', ...Array(19).fill('chrd'), ...Array(6).fill('high')]
};
// role -> [instrument number, name, register group or drum band]
const LIVE_ROLES = {
  bass: [1, 'BASS', 'bass'],
  lead: [2, 'LEAD', 'mid'],
  chrd: [3, 'CHRD', 'mid'],
  perc: [4, 'PERC', 'perc'],
  kick: [5, 'KICK', 'kick'],
  snare: [6, 'SNARE', 'snare'],
  hihat: [7, 'HIHAT', 'hihat'],
  high: [8, 'HIGH', 'high']
};
const LIVE_INSTRUMENTS = ['Bass 40–165 Hz', 'Lead 165–2000 Hz', 'Chord 165–2000 Hz', 'Perc > 2 kHz', 'Kick 40–120 Hz', 'Snare 1.5–4 kHz', 'Hi-hat 7–14 kHz', 'High 2–4 kHz'];
// MIDI note ranges of the pitched registers
const LIVE_RANGE = { bass: [28, 51], mid: [52, 95], high: [96, 107] };
// Frequency bands of the drum detectors (Hz)
const LIVE_BANDS = { kick: [40, 120], snare: [1500, 4000], hihat: [7000, 14000], perc: [2000, 10000] };
const LIVE_NOTES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
const LIVE_EMPTY = ['... .. ...', '          '];

const liveSrc = {
  loaded: true,
  meta: null,
  pos: null,
  key: null,
  rows: new Map(), // pattern*64 + row -> cells [txt, hl]
  lastRow: -1,
  voices: [], // per channel: { note, db } or null
  bands: {}, // drum band -> { prev, avg }
  vu: [],
  spec: null,
  sal: new Float32Array(128),
  det: null, // sources of the instrument detection shown as the channels, or null (estimate from the spectrum)
  detOn: 0, // … of them sounding now
  detVer: -1,
  detAt: 0,

  bind() {
    $$('#pvLiveCh button').forEach((b) =>
      b.addEventListener('click', () => {
        setSetting('pvLiveCh', Number(b.dataset.ch));
        this.key = null;
        patternView.show();
      })
    );
  },

  // Audio files and streams; an MP3 can play as decoded PCM through the chip engine (pcmDecoded)
  isOn() {
    if (media === chip) {
      const t = currentTrack();
      return !!(chip.loaded && t && t.type === 'local' && chip.engineName === 'decoders');
    }
    return (isAudioEl(media) || media === cue) && hasSource();
  },

  layout() {
    return LIVE_LAYOUTS[state.settings.pvLiveCh] || LIVE_LAYOUTS[8];
  },

  // The instrument detection's sources for the song that plays (Settings → Instrument detection,
  // MP3 and WAV), once it has told some apart; null: the channels are estimated from the spectrum
  detSources() {
    if (!instView.applies()) return null;
    const song = instView.song;
    if (!song || song.key !== instView.songKey()) return null;
    const rows = instView.rowsOf(song).slice(0, 32);
    return rows.length ? { song, rows } : null;
  },

  // A new song, stream or channel count (or another source found) starts a fresh "module"
  ensureMeta() {
    const t = currentTrack();
    const det = this.detSources();
    const key = `${(t && t.id) || ''}|${(currentStation && currentStation.url) || ''}|${det ? 'det:' + det.rows.map((r) => `${r.id}${r.pitched ? 't' : ''}`).join(',') : state.settings.pvLiveCh}`;
    if (key === this.key && this.meta) {
      if (det) this.det = det;
      return;
    }
    this.key = key;
    this.det = det;
    this.detVer = -1;
    $('#view-pattern').classList.toggle('pv-det', !!det);
    if (det) {
      this.ensureDetMeta(t, det);
      return;
    }
    const roles = this.layout();
    const count = {};
    const names = roles.map((r) => {
      const n = LIVE_ROLES[r][1];
      const same = roles.filter((x) => x === r).length;
      count[r] = (count[r] || 0) + 1;
      return same > 1 ? `${n} ${count[r]}` : n;
    });
    const dur = media.duration;
    const pats = isFinite(dur) && dur > 0 ? Math.max(1, Math.ceil(dur / (64 * LIVE_ROW))) : 256;
    this.meta = {
      title: currentStation ? currentStation.name : t ? t.title : '',
      type: 'LIVE',
      typeLong: T('pv.liveType'),
      tracker: T('pv.liveNote'),
      channels: names,
      orders: Array.from({ length: pats }, (_, i) => i % 256),
      patternRows: new Array(256).fill(64),
      instruments: LIVE_INSTRUMENTS,
      samples: [],
      canMute: false,
      rowsPerBeat: 4,
      rowsPerMeasure: 16
    };
    this.rows.clear();
    this.voices = roles.map(() => null);
    this.vu = new Array(roles.length * 2).fill(0);
    this.bands = {};
    this.lastRow = -1;
    this.pos = null;
  },

  ensureDetMeta(t, det) {
    const dur = media.duration;
    const pats = isFinite(dur) && dur > 0 ? Math.max(1, Math.ceil(dur / (64 * LIVE_ROW))) : 256;
    this.meta = {
      title: t ? t.title : '',
      type: 'LIVE',
      typeLong: T('pv.detType'),
      tracker: T('pv.detNote'),
      channels: det.rows.map((r) => `#${r.id}`),
      orders: Array.from({ length: pats }, (_, i) => i % 256),
      patternRows: new Array(256).fill(64),
      // the instrument column carries the source's number
      instruments: det.rows.map((r) => (r.pitched ? T('pv.detTonal', { n: r.id, lo: instNoteName(r.lo), hi: instNoteName(r.hi) }) : T('pv.detPerc', { n: r.id }))),
      instNums: det.rows.map((r) => String(r.id).padStart(2, '0')),
      samples: [],
      canMute: false,
      rowsPerBeat: 4,
      rowsPerMeasure: 16
    };
    this.rows.clear();
    this.voices = det.rows.map(() => null);
    this.vu = new Array(det.rows.length * 2).fill(0);
    this.bands = {};
    this.lastRow = -1;
    this.pos = null;
  },

  // Row abs (LIVE_ROW seconds) from the detection: a note where a source starts to sound or moves to
  // another pitch, a note-off where it stops; empty where nothing changes or nothing is analysed yet
  detCells(abs) {
    const { song, rows } = this.det;
    const j0 = Math.floor((abs * LIVE_ROW) / INST.HOP);
    const j1 = Math.floor(((abs + 1) * LIVE_ROW) / INST.HOP);
    return rows.map((r) => {
      const before = instView.at(song, r.id, j0 - 1);
      let prevA = before ? before[0] : 0;
      let prevP = before ? before[1] : 0;
      let seen = false;
      let note = null;
      let off = false;
      let peak = 0;
      for (let j = j0; j < j1; j++) {
        const v = instView.at(song, r.id, j);
        if (!v) continue;
        seen = true;
        const [a, p] = v;
        const on = a >= INST.ON;
        if (on && (prevA < INST.ON * 0.7 || (r.pitched && prevA >= INST.ON && p !== prevP && Math.abs(p - prevP) <= 24)) && !note) note = p;
        if (on && a > peak) peak = a;
        if (!on && prevA >= INST.ON) off = true;
        prevA = a;
        prevP = p;
      }
      if (!seen) return LIVE_EMPTY;
      if (note !== null) {
        const name = LIVE_NOTES[note % 12] + (Math.floor(note / 12) - 1);
        const vol = Math.max(1, Math.min(64, Math.round(Math.min(1, peak / 1.2) * 64)));
        return [`${name} ${String(r.id).padStart(2, '0')} C${vol.toString(16).toUpperCase().padStart(2, '0')}`, 'nnn ii eff'];
      }
      if (off && prevA < INST.ON) return ['=== .. ...', 'mmm       '];
      return LIVE_EMPTY;
    });
  },

  // The rows of the last seconds again, as the detection fills them in (and redoes them after
  // it has learned more); the levels of the channels at time t
  detTick(abs, t) {
    const { song, rows } = this.det;
    const now = performance.now();
    if (song.ver !== this.detVer && now - this.detAt >= 150) {
      this.detVer = song.ver;
      this.detAt = now;
      const back = Math.ceil(14 / LIVE_ROW);
      for (let r = Math.max(0, abs - back); r <= abs; r++) this.store(r, this.detCells(r));
    }
    const j = Math.floor(t / INST.HOP);
    this.detOn = 0;
    rows.forEach((r, c) => {
      const v = instView.at(song, r.id, j);
      if (v && v[0] >= INST.ON) this.detOn++;
      const a = v ? Math.min(1, v[0] / 1.2) : 0;
      this.vu[c * 2] = this.vu[c * 2 + 1] = a * a;
    });
  },

  getPattern(p) {
    const out = [];
    for (let r = 0; r < 64; r++) {
      const abs = p * 64 + r;
      out.push(this.det ? this.detCells(abs) : this.rows.get(abs) || this.meta.channels.map(() => LIVE_EMPTY));
    }
    return Promise.resolve(out);
  },

  // Order and row double as a time position: jumping there seeks
  setOrderRow(order, row) {
    if (!isFinite(media.duration)) return;
    media.currentTime = Math.min(media.duration - 0.05, (order * 64 + row) * LIVE_ROW);
  },

  setChannelMute() {},

  position() {
    const t = Math.max(0, media.currentTime || 0);
    const abs = Math.floor(t / LIVE_ROW);
    const pat = Math.floor(abs / 64) % 256;
    return { pattern: pat, order: Math.floor(abs / 64) % this.meta.orders.length, row: abs % 64, frac: media.paused ? 0 : t / LIVE_ROW - abs, rate: 1 / LIVE_ROW };
  },

  // Called every frame the pattern view draws: writes the rows the music has reached
  tick() {
    if (!this.isOn()) return;
    this.ensureMeta();
    const t = Math.max(0, media.currentTime || 0);
    const abs = Math.floor(t / LIVE_ROW);
    if (this.det) {
      this.detTick(abs, t);
      this.lastRow = abs;
    } else if (abs !== this.lastRow && !media.paused) {
      if (abs < this.lastRow || abs - this.lastRow > 8) this.voices = this.voices.map(() => null); // seek
      else for (let r = this.lastRow + 1; r < abs; r++) this.store(r, null); // frames skipped
      this.store(abs, this.analyse());
      this.lastRow = abs;
    }
    const pat = Math.floor(abs / 64) % 256;
    this.pos = {
      t,
      order: Math.floor(abs / 64) % this.meta.orders.length,
      pattern: pat,
      row: abs % 64,
      speed: 6,
      tempo: 125,
      bpm: 125,
      voices: this.det ? this.detOn : this.voices.filter(Boolean).length,
      vu: this.vu
    };
    if (state.view === 'pattern') patternView.updateStatus(this.pos);
  },

  store(abs, cells) {
    const pat = Math.floor(abs / 64) % 256;
    const row = abs % 64;
    const c = cells || this.meta.channels.map(() => LIVE_EMPTY);
    this.rows.set(pat * 64 + row, c);
    // Update the view's copy of the pattern in place. Dropping it to have it fetched again
    // left a frame without rows (the fetch is asynchronous): the grid flickered.
    const shown = patternView.pats.get(pat);
    if (shown) shown[row] = c.map(([txt, hl]) => cellSegments(txt, hl));
  },

  // ---- analysis of the current spectrum into one row
  analyse() {
    const roles = this.layout();
    const cells = roles.map(() => LIVE_EMPTY);
    if (!viz.ctx || !viz.src) return cells;
    // An analyser of its own without smoothing (the shared one blurs drum hits for the
    // visualizations), fed from whatever source is playing
    if (!this.an) {
      this.an = viz.ctx.createAnalyser();
      this.an.fftSize = 8192;
      this.an.smoothingTimeConstant = 0.25;
      this.an.minDecibels = -110;
      this.an.maxDecibels = 0;
    }
    if (this.anSrc !== viz.src) {
      try {
        if (this.anSrc) this.anSrc.disconnect(this.an);
      } catch {
        /* already gone */
      }
      viz.src.connect(this.an);
      this.anSrc = viz.src;
    }
    const n = this.an.frequencyBinCount;
    if (!this.spec || this.spec.length !== n) this.spec = new Float32Array(n);
    const db = this.spec;
    this.an.getFloatFrequencyData(db);
    const binHz = viz.ctx.sampleRate / this.an.fftSize;

    // Strength of each semitone (dB): the loudest bin within ±half a semitone
    const sal = this.sal;
    sal.fill(-140);
    let top = -140;
    for (let m = 24; m <= 108; m++) {
      const f = 440 * Math.pow(2, (m - 69) / 12);
      const b0 = Math.max(1, Math.floor((f * 0.9715) / binHz));
      const b1 = Math.min(n - 1, Math.max(b0, Math.ceil((f * 1.0293) / binHz)));
      let v = -140;
      for (let b = b0; b <= b1; b++) if (db[b] > v) v = db[b];
      sal[m] = v;
      if (v > top) top = v;
    }
    // Peaks, strongest first; weaker peaks at harmonic distances of a stronger one are overtones
    const found = [];
    for (let m = 25; m < 108; m++) {
      const v = sal[m];
      if (v > -72 && v > top - 36 && v > sal[m - 1] && v >= sal[m + 1]) found.push({ m, db: v });
    }
    found.sort((a, b) => b.db - a.db);
    const peaks = [];
    for (const p of found) {
      const overtone = peaks.some((k) => [12, 19, 24, 28, 31, 36].includes(p.m - k.m) && p.db < k.db - 3);
      if (!overtone) peaks.push(p);
    }

    const volHex = (d) => Math.max(1, Math.min(64, Math.round(((d + 78) / 52) * 64))).toString(16).toUpperCase().padStart(2, '0');
    const noteCell = (m, inst, d) => {
      const name = LIVE_NOTES[m % 12] + (Math.floor(m / 12) - 1);
      return [`${name} ${String(inst).padStart(2, '0')} C${volHex(d)}`, 'nnn ii eff'];
    };
    const setVu = (c, lvl) => {
      const v = Math.max(0, Math.min(1, lvl));
      this.vu[c * 2] = this.vu[c * 2 + 1] = (v / 1.4) ** 2;
    };
    for (let c = 0; c < roles.length; c++) setVu(c, 0);

    // Pitched registers: keep each sounding tone in its channel, give new tones free channels
    for (const group of ['bass', 'mid', 'high']) {
      const [lo, hi] = LIVE_RANGE[group];
      const chans = roles.map((r, c) => (LIVE_ROLES[r][2] === group ? c : -1)).filter((c) => c >= 0);
      if (!chans.length) continue;
      const avail = peaks.filter((p) => p.m >= lo && p.m <= hi).slice(0, chans.length);
      const taken = new Set();
      const freed = new Set();
      for (const c of chans) {
        const v = this.voices[c];
        if (!v) continue;
        const p = avail.find((x) => !taken.has(x) && Math.abs(x.m - v.note) <= 1);
        if (p) {
          taken.add(p);
          if (p.db > v.db + 6) cells[c] = noteCell(p.m, LIVE_ROLES[roles[c]][0], p.db); // struck again
          this.voices[c] = { note: v.note, db: p.db, miss: 0 };
          setVu(c, (p.db + 80) / 55);
        } else if (v.miss < 1) {
          // Missing for one row only (vibrato, a quiet moment): keep it
          this.voices[c] = { ...v, miss: v.miss + 1 };
        } else {
          cells[c] = ['=== .. ...', 'mmm       '];
          this.voices[c] = null;
          freed.add(c);
        }
      }
      for (const p of avail) {
        if (taken.has(p)) continue;
        const c = chans.find((x) => !this.voices[x] && !freed.has(x));
        if (c === undefined) break;
        this.voices[c] = { note: p.m, db: p.db, miss: 0 };
        cells[c] = noteCell(p.m, LIVE_ROLES[roles[c]][0], p.db);
        setVu(c, (p.db + 80) / 55);
      }
    }

    // Drums: a sudden rise of energy in the band against the last row and the recent average
    roles.forEach((r, c) => {
      const band = LIVE_BANDS[LIVE_ROLES[r][2]];
      if (!band) return;
      const b0 = Math.max(1, Math.floor(band[0] / binHz));
      const b1 = Math.min(n - 1, Math.ceil(band[1] / binHz));
      let e = 0;
      for (let b = b0; b <= b1; b++) e += Math.pow(10, db[b] / 10);
      e /= b1 - b0 + 1;
      const st = (this.bands[r] ||= { prev: e, avg: e });
      const level = 10 * Math.log10(e + 1e-14);
      if (e > st.prev * 1.8 && e > st.avg * 1.4 && level > -75) {
        cells[c] = noteCell(r === 'kick' ? 36 : r === 'snare' ? 38 : r === 'hihat' ? 42 : 39, LIVE_ROLES[r][0], level + 12);
        setVu(c, (level + 85) / 50);
      }
      st.prev = e;
      st.avg += (e - st.avg) * 0.15;
    });
    return cells;
  }
};


// ---------------------------------------------------------------------------
// Online archives (Modarchive, Modland, Aminet, scene.org, remixes, HVSC)
// ---------------------------------------------------------------------------
// Translated text for a provider string, or the provider's own English text
function trOr(key, fallback) {
  const v = key ? T(key) : key;
  return v && v !== key ? v : fallback;
}

function fmtBytes(n) {
  if (!(n > 0)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Statistics: the songs played most (state.stats, counted by countPlay), filtered by source
// (an archive, local files, streams) and type. A click plays the song without adding it
// to the playlist; a song from an archive is downloaded again when it is not cached.
// The Radio tab lists the radio channels by the time listened (state.radioStats, countRadio).
// ---------------------------------------------------------------------------
const STAT_TYPES = { module: 'st.tModule', chip: 'st.tChip', local: 'st.tAudio', stream: 'st.tStream' };
const STAT_TOP = 200;
const STAT_RANGES = ['12h', '24h', '7d', '30d', '3m'];
const STAT_HISTORY_SHOWN = 500; // history rows on the page (the newest)

const statsView = {
  source: '', // '' all | '@local' | '@stream' | archive id
  type: '', // '' all | module | chip | local | stream
  archives: null, // [{ id, name }] for the source names

  sourceOf(t) {
    const a = (t.remote && t.remote.archiveId) || t.arc || t.archiveId;
    return a || (t.type === 'stream' ? '@stream' : '@local');
  },
  typeOf(t) {
    return t.type === 'remote' ? 'local' : STAT_TYPES[t.type] ? t.type : 'local';
  },
  sourceName(src) {
    if (src === '@local') return T('st.local');
    if (src === '@stream') return T('st.tStream');
    const a = (this.archives || []).find((x) => x.id === src);
    return a ? a.name : src;
  },
  formatOf(t) {
    if (t.type === 'stream') return streamFormat(t.src, t.codec);
    const name = (t.remote && t.remote.fileName) || t.fileName || t.path || t.url || t.src || '';
    const ext = t.format || (/\.([a-z0-9]{1,5})$/i.exec(name.split(/[?#]/)[0]) || [])[1] || '';
    return ext.toUpperCase();
  },

  async show() {
    if (!this.archives) {
      this.archives = (await api.archiveList().catch(() => [])) || [];
    }
    this.render();
  },

  entries() {
    return Object.entries(state.stats)
      .filter(([, e]) => e && e.t && e.n > 0)
      .map(([key, e]) => ({ key, ...e }));
  },

  render() {
    const all = this.entries();
    const totalPlays = all.reduce((n, e) => n + e.n, 0);
    $('#stSummary').textContent = all.length ? `${T('st.songs', { n: all.length })} · ${T('st.plays', { n: totalPlays })}` : T('st.sub');
    // the filters offer what is there
    const sources = [...new Set(all.map((e) => this.sourceOf(e.t)))];
    if (this.source && !sources.includes(this.source)) this.source = '';
    const types = Object.keys(STAT_TYPES).filter((k) => all.some((e) => this.typeOf(e.t) === k));
    if (this.type && !types.includes(this.type)) this.type = '';
    const opt = (v, label, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(label)}</option>`;
    const named = sources.map((src) => [src, this.sourceName(src)]).sort((a, b) => (a[0][0] === '@') - (b[0][0] === '@') || a[1].localeCompare(b[1]));
    $('#stSource').innerHTML = opt('', T('st.allSources'), !this.source) + named.map(([v, l]) => opt(v, l, v === this.source)).join('');
    $('#stType').innerHTML = opt('', T('st.allTypes'), !this.type) + types.map((k) => opt(k, T(STAT_TYPES[k]), k === this.type)).join('');
    $('#stClear').disabled = !all.length && !Object.keys(state.radioStats).length;
    const tab = ['history', 'radio'].includes(state.settings.stTab) ? state.settings.stTab : 'top';
    document.querySelectorAll('#stTabs [data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    });
    const clearHist = $('#stClearHistory');
    clearHist.classList.toggle('hidden', tab !== 'history');
    clearHist.disabled = !state.playLog.length;
    // the filters and the graph are about songs
    for (const id of ['#stSource', '#stType', '#stChartToggle']) $(id).classList.toggle('hidden', tab === 'radio');

    this.renderChart();
    if (tab === 'radio') {
      this.renderRadios();
      return;
    }
    if (tab === 'history') {
      this.renderHistory();
      return;
    }
    $('#stHistoryNote').classList.add('hidden');
    const list = all
      .filter((e) => this.matches(e.t))
      .sort((a, b) => b.n - a.n || (b.last || 0) - (a.last || 0))
      .slice(0, STAT_TOP);
    const cur = currentTrack();
    const curKey = cur ? trackKey(cur) : null;
    const day = new Intl.DateTimeFormat(I18N.lang, { day: 'numeric', month: 'short', year: 'numeric' });
    const time = new Intl.DateTimeFormat(I18N.lang, { hour: '2-digit', minute: '2-digit' });
    const today = new Date().toDateString();
    const when = (ms) => (ms ? (new Date(ms).toDateString() === today ? time.format(ms) : day.format(ms)) : '');
    $('#stList').innerHTML = list
      .map((e, i) => {
        const t = e.t;
        const fmt = this.formatOf(t);
        const sub = [t.artist, this.sourceName(this.sourceOf(t))].filter(Boolean).join(' · ');
        return `<li class="st-row${e.key === curKey ? ' on' : ''}" data-key="${esc(e.key)}" title="${esc(T('st.playTip'))}">
          <span class="st-rank mono">${i + 1}</span>
          <span class="st-text"><span class="st-title">${esc(t.title || fileNameOf(t) || '?')}</span>
            <span class="st-sub">${fmt ? `<span class="st-badge mono">${esc(fmt)}</span>` : ''}${esc(sub)}</span></span>
          <span class="st-count"><span class="st-n mono">${e.n}×</span><span class="st-last">${esc(when(e.last))}</span></span>
        </li>`;
      })
      .join('');
    const empty = $('#stEmpty');
    empty.textContent = all.length ? T('st.none') : T('st.empty');
    empty.classList.toggle('hidden', list.length > 0);
  },

  matches(t) {
    return (!this.source || this.sourceOf(t) === this.source) && (!this.type || this.typeOf(t) === this.type);
  },

  // History: every play, newest first, under a heading per day (the filters apply)
  renderHistory() {
    const plays = [];
    for (let i = state.playLog.length - 1; i >= 0 && plays.length < STAT_HISTORY_SHOWN; i--) {
      const [at, key] = state.playLog[i];
      const e = state.stats[key];
      if (e && e.t && this.matches(e.t)) plays.push({ at, key, e });
    }
    const total = this.source || this.type
      ? state.playLog.filter(([, key]) => state.stats[key] && this.matches(state.stats[key].t)).length
      : state.playLog.length;
    const lang = I18N.lang;
    const fTime = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' });
    const fDay = new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const dayOf = (ms) => new Date(ms).toDateString();
    const today = dayOf(Date.now());
    const yesterday = dayOf(Date.now() - 864e5);
    const cur = currentTrack();
    const curKey = cur ? trackKey(cur) : null;
    let lastDay = '';
    let html = '';
    for (const { at, key, e } of plays) {
      const d = dayOf(at);
      if (d !== lastDay) {
        lastDay = d;
        const label = d === today ? T('st.today') : d === yesterday ? T('st.yesterday') : fDay.format(at);
        html += `<li class="st-day">${esc(label)}</li>`;
      }
      const t = e.t;
      const fmt = this.formatOf(t);
      const sub = [t.artist, this.sourceName(this.sourceOf(t))].filter(Boolean).join(' · ');
      html += `<li class="st-row st-hist${key === curKey ? ' on' : ''}" data-key="${esc(key)}" title="${esc(T('st.playTip'))}">
        <span class="st-time mono">${esc(fTime.format(at))}</span>
        <span class="st-text"><span class="st-title">${esc(t.title || fileNameOf(t) || '?')}</span>
          <span class="st-sub">${fmt ? `<span class="st-badge mono">${esc(fmt)}</span>` : ''}${esc(sub)}</span></span>
        <span class="st-count"><span class="st-last" title="${esc(T('st.timesPlayed'))}">${e.n}×</span></span>
      </li>`;
    }
    $('#stList').innerHTML = html;
    const note = $('#stHistoryNote');
    note.textContent = total > plays.length ? T('st.historyMore', { shown: plays.length, n: total }) : '';
    note.classList.toggle('hidden', !(total > plays.length));
    const empty = $('#stEmpty');
    empty.textContent = state.playLog.length ? T('st.none') : T('st.historyEmpty');
    empty.classList.toggle('hidden', plays.length > 0);
  },

  // "45 min", "12 h 5 min", in the user's language
  listenTime(sec) {
    const unit = (n, u) => new Intl.NumberFormat(I18N.lang, { style: 'unit', unit: u, unitDisplay: 'short' }).format(n);
    const min = Math.max(1, Math.round(sec / 60));
    const h = Math.floor(min / 60);
    return [h ? unit(h, 'hour') : '', min % 60 || !h ? unit(min % 60, 'minute') : ''].filter(Boolean).join(' ');
  },

  // Radio: the channels by the time listened, with the number of listens
  renderRadios() {
    const list = Object.entries(state.radioStats)
      .filter(([, e]) => e && e.st && e.n > 0)
      .map(([key, e]) => ({ key, ...e }))
      .sort((a, b) => b.sec - a.sec || (b.last || 0) - (a.last || 0));
    const sum = (k) => list.reduce((n, e) => n + (e[k] || 0), 0);
    $('#stSummary').textContent = list.length ? `${this.listenTime(sum('sec'))} · ${T('st.listens', { n: sum('n') })}` : T('nav.radio');
    const cur = hasSource() ? radioStatOf() : null;
    const day = new Intl.DateTimeFormat(I18N.lang, { day: 'numeric', month: 'short', year: 'numeric' });
    const time = new Intl.DateTimeFormat(I18N.lang, { hour: '2-digit', minute: '2-digit' });
    const today = new Date().toDateString();
    $('#stList').innerHTML = list
      .map((e, i) => {
        const radio = radioById(e.st.radioId);
        const name = e.st.name || '?';
        const logo = (radio && radio.logo) || e.st.logo;
        const pic = logo
          ? `<span class="rl-logo" style="background-image:url('${esc(logo)}')"></span>`
          : `<span class="rl-logo txt" style="--h:${hashHue(e.st.radioId || name)}">${esc(initials(radio ? radio.short : name))}</span>`;
        const last = new Date(e.last).toDateString() === today ? time.format(e.last) : day.format(e.last);
        return `<li class="st-row st-radio${cur && cur.key === e.key ? ' on' : ''}" data-radio-key="${esc(e.key)}" title="${esc(`${T('radio.listen')}: ${name}`)}">
          <span class="st-rank mono">${i + 1}</span>
          ${pic}
          <span class="st-text"><span class="st-title">${esc(name)}</span>
            <span class="st-sub">${esc(T('st.listens', { n: e.n }))}</span></span>
          <span class="st-count"><span class="st-n mono">${esc(this.listenTime(e.sec))}</span><span class="st-last">${esc(last)}</span></span>
        </li>`;
      })
      .join('');
    $('#stHistoryNote').classList.add('hidden');
    const empty = $('#stEmpty');
    empty.textContent = T('st.radioEmpty');
    empty.classList.toggle('hidden', list.length > 0);
  },

  playRadio(key) {
    const e = state.radioStats[key];
    if (!e || !e.st) return;
    if (e.st.track) {
      playLoose({ ...e.st.track, id: uid() });
      return;
    }
    const radio = radioById(e.st.radioId);
    const ch = radio && radio.channels.find((c) => c.id === e.st.channelId);
    const stream = ch ? lastStream(radio, ch) : '';
    const st = ch ? stationFor(radio, ch, stream) : null;
    if (!st) return;
    state.settings.radio = { id: radio.id, ch: ch.id, stream };
    scheduleSave();
    playStation(st);
  },

  async clearHistory() {
    if (!state.playLog.length || !(await ask(T('st.confirmClearHistory')))) return;
    state.playLog = [];
    scheduleSave();
    this.render();
  },

  // Plays over time (state.playLog, with the filters): one bar per hour, day or week
  rangeSpec() {
    const H = 36e5;
    const D = 864e5;
    const now = new Date();
    const hour = new Date(now);
    hour.setMinutes(0, 0, 0);
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    // bars: [start, end) in ms; days follow the calendar (summer time included)
    const hours = (n) => Array.from({ length: n }, (_, i) => hour.getTime() - (n - 1 - i) * H).map((a) => [a, a + H]);
    const days = (n, size = 1) =>
      Array.from({ length: n }, (_, i) => {
        const a = new Date(day);
        a.setDate(a.getDate() - (n - 1 - i) * size - (size - 1));
        const b = new Date(a);
        b.setDate(b.getDate() + size);
        return [a.getTime(), b.getTime()];
      });
    switch (state.settings.stRange) {
      case '12h': return { unit: 'hour', bars: hours(12), every: 2 };
      case '24h': return { unit: 'hour', bars: hours(24), every: 4 };
      case '30d': return { unit: 'day', bars: days(30), every: 5 };
      case '3m': return { unit: 'week', bars: days(13, 7), every: 2 };
      default: return { unit: 'day', bars: days(7), every: 1 };
    }
  },

  renderChart() {
    const box = $('#stChart');
    // shown or hidden with the button in the header
    const shown = state.settings.stChart !== false && state.settings.stTab !== 'radio';
    const toggle = $('#stChartToggle');
    toggle.classList.toggle('on', shown);
    toggle.setAttribute('aria-pressed', String(shown));
    toggle.title = T(shown ? 'st.hideChart' : 'st.showChart');
    box.classList.toggle('hidden', !shown);
    if (!shown) {
      box.innerHTML = '';
      this.chart = null;
      return;
    }
    const range = STAT_RANGES.includes(state.settings.stRange) ? state.settings.stRange : '7d';
    const { unit, bars, every } = this.rangeSpec();
    const counts = bars.map(() => 0);
    const from = bars[0][0];
    const to = bars[bars.length - 1][1];
    for (const [at, key] of state.playLog) {
      if (at < from || at >= to) continue;
      const e = state.stats[key];
      if (e && e.t && !this.matches(e.t)) continue;
      if (!e && (this.source || this.type)) continue; // cleared from the counts: only in "all"
      const i = bars.findIndex(([a, b]) => at >= a && at < b);
      if (i >= 0) counts[i]++;
    }
    const total = counts.reduce((a, b) => a + b, 0);
    const lang = I18N.lang;
    const fHour = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' });
    const fDay = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'numeric' });
    const fWeekday = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    const fFull = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'numeric' });
    const tick = ([a]) => (unit === 'hour' ? fHour.format(a) : range === '7d' ? fWeekday.format(a) : fDay.format(a));
    const span = ([a, b]) =>
      unit === 'hour' ? `${fFull.format(a)} ${fHour.format(a)}–${fHour.format(b)}`
        : unit === 'day' ? fFull.format(a)
          : `${fDay.format(a)} – ${fDay.format(b - 1)}`;

    // geometry: the box's own width, plot below the range buttons
    const W = Math.max(280, Math.round(box.clientWidth || 600) - 28);
    const Hh = 150;
    const L = 28;
    const B = 20;
    const T0 = 8;
    const plotW = W - L - 4;
    const plotH = Hh - B - T0;
    const max = Math.max(...counts);
    // a few whole-number gridlines
    const step = max <= 4 ? 1 : Math.ceil(max / 4 / (max > 40 ? 10 : max > 20 ? 5 : 2)) * (max > 40 ? 10 : max > 20 ? 5 : 2);
    const top = Math.max(step, Math.ceil(max / step) * step);
    const y = (v) => T0 + plotH - (v / top) * plotH;
    const slot = plotW / bars.length;
    const bw = Math.max(2, Math.min(28, slot - 2)); // a 2px gap between bars
    let grid = '';
    for (let v = 0; v <= top; v += step) {
      grid += `<line x1="${L}" x2="${W - 4}" y1="${y(v)}" y2="${y(v)}" class="${v ? 'st-grid' : 'st-base'}"/>`;
      grid += `<text x="${L - 6}" y="${y(v) + 3.5}" class="st-ylab" text-anchor="end">${v}</text>`;
    }
    let marks = '';
    let hits = ''; // the hover targets, drawn under the bars
    bars.forEach((r, i) => {
      const x = L + i * slot + (slot - bw) / 2;
      const v = counts[i];
      if (v) {
        const h = Math.max(2, y(0) - y(v));
        const rad = Math.min(4, bw / 2, h);
        const yt = y(0) - h;
        // rounded data end at the top, square at the baseline
        marks += `<path class="st-col" d="M${x},${y(0)}V${yt + rad}Q${x},${yt} ${x + rad},${yt}H${x + bw - rad}Q${x + bw},${yt} ${x + bw},${yt + rad}V${y(0)}Z"/>`;
      }
      const last = i === bars.length - 1;
      if ((bars.length - 1 - i) % every === 0) marks += `<text x="${L + i * slot + slot / 2}" y="${Hh - 5}" class="st-xlab${last ? ' now' : ''}" text-anchor="middle">${esc(tick(r))}</text>`;
      // the hover target: the whole column
      hits += `<rect class="st-hit" x="${L + i * slot}" y="${T0}" width="${slot}" height="${plotH}" data-i="${i}"/>`;
    });
    const btn = (r) => `<button type="button" class="${r === range ? 'active' : ''}" data-range="${r}" aria-pressed="${r === range}">${esc(T(`st.r${r}`))}</button>`;
    box.innerHTML = `<div class="st-chart-head">
        <div><div class="label-sm">${esc(T('st.chart'))}</div><div class="st-total"><b class="mono">${total}</b> ${esc(T('st.inRange', { n: total }))}</div></div>
        <div class="segmented" role="group" aria-label="${esc(T('st.chart'))}">${STAT_RANGES.map(btn).join('')}</div>
      </div>
      <div class="st-plot">
        <svg viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="${esc(`${T('st.chart')}: ${total} ${T('st.inRange', { n: total })}`)}">${grid}${hits}${marks}</svg>
        <div class="st-tip hidden" id="stTip"></div>
        ${total ? '' : `<div class="st-nodata">${esc(T('st.noneInRange'))}</div>`}
      </div>`;
    this.chart = { bars, counts, span, slot, L };
  },

  // Played as a song of its own (not added to the playlist)
  play(key) {
    const e = state.stats[key];
    if (!e || !e.t) return;
    const t = e.t;
    const track = t.remote && t.remote.url
      ? { ...remoteTrack({ archiveId: t.remote.archiveId, url: t.remote.url, fileName: t.remote.fileName, title: t.title, artist: t.artist }), arc: t.remote.archiveId }
      : { ...t, id: uid() };
    playLoose(track);
  },

  async clear() {
    if (!Object.keys(state.stats).length && !Object.keys(state.radioStats).length) return;
    if (!(await ask(T('st.confirmClear')))) return;
    state.stats = {};
    state.radioStats = {};
    Object.assign(radioListen, { key: null, dirty: false });
    state.playLog = [];
    scheduleSave();
    this.render();
  },

  bind() {
    $('#stSource').addEventListener('change', (ev) => {
      this.source = ev.target.value;
      this.render();
    });
    $('#stType').addEventListener('change', (ev) => {
      this.type = ev.target.value;
      this.render();
    });
    $('#stList').addEventListener('click', (ev) => {
      const row = ev.target.closest('[data-key]');
      if (row) this.play(row.dataset.key);
      const radio = ev.target.closest('[data-radio-key]');
      if (radio) this.playRadio(radio.dataset.radioKey);
    });
    $('#stClear').addEventListener('click', () => this.clear());
    $('#stTabs').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-tab]');
      if (!b) return;
      setSetting('stTab', b.dataset.tab);
      $('#stList').scrollTop = 0;
      this.render();
    });
    $('#stClearHistory').addEventListener('click', () => this.clearHistory());
    $('#stChartToggle').addEventListener('click', () => {
      setSetting('stChart', state.settings.stChart === false);
      this.renderChart();
    });
    const chart = $('#stChart');
    chart.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-range]');
      if (!b) return;
      setSetting('stRange', b.dataset.range);
      this.render();
    });
    // hover: the bar's period and its count
    chart.addEventListener('pointermove', (ev) => {
      const hit = ev.target.closest('.st-hit');
      const tip = $('#stTip');
      if (!tip) return;
      chart.querySelectorAll('.st-hit.on').forEach((r) => r !== hit && r.classList.remove('on'));
      if (!hit || !this.chart) {
        tip.classList.add('hidden');
        return;
      }
      hit.classList.add('on');
      const i = Number(hit.dataset.i);
      const n = this.chart.counts[i];
      tip.innerHTML = `<div class="st-tip-when">${esc(this.chart.span(this.chart.bars[i]))}</div><div><b class="mono">${n}</b> ${esc(T('st.inRange', { n }))}</div>`;
      tip.classList.remove('hidden');
      const plot = tip.parentElement.getBoundingClientRect();
      const x = ev.clientX - plot.left;
      tip.style.left = `${Math.max(4, Math.min(plot.width - tip.offsetWidth - 4, x - tip.offsetWidth / 2))}px`;
    });
    chart.addEventListener('pointerleave', () => {
      const tip = $('#stTip');
      if (tip) tip.classList.add('hidden');
      chart.querySelectorAll('.st-hit.on').forEach((r) => r.classList.remove('on'));
    });
    window.addEventListener('resize', () => {
      if (state.view === 'stats') this.renderChart();
    });
  }
};

const AR_HIST_MAX = 5; // searches kept in the archive search history
// Pages of an archive's list as the user wants them (Settings: songs per page). Archives give
// pages of their own size (Modland and the other file indexes 100, the web sites what their
// pages hold); with a size chosen, a page here is put together from the archive's pages that
// hold it, fetched at once (the archives keep them for a while, so paging back costs nothing).
// The number of pages is exact once the archive's last page has come, an estimate before.
const AR_PER_PAGE = [0, 25, 50, 100, 200];
// A page of a search without the formats left out (off). Sites search by their own rules and send
// them too; a page with nothing else on it is passed over, a few at most, in the direction of way
async function filteredArchive(fetchPage, page, per, off, way = 1) {
  if (!off || !off.length) return pagedArchive(fetchPage, page, per);
  const no = new Set(off);
  for (let n = 0; ; n++) {
    const res = await pagedArchive(fetchPage, page, per);
    if (!res || !res.ok) return res;
    const entries = res.entries.filter((e) => e.kind === 'dir' || !no.has(api.formatItem(e)));
    page = res.page || page;
    if (entries.length || n >= 3 || page + way < 1 || page + way > res.pages) return { ...res, entries };
    page += way;
  }
}

async function pagedArchive(fetchPage, page, per) {
  if (!per) return fetchPage(page);
  const first = await fetchPage(1);
  if (!first || !first.ok) return first;
  const pages = Math.max(1, first.pages || 1);
  const s1 = first.entries.length;
  if (!s1 || pages === 1) {
    const all = first.entries;
    return { ...first, entries: all.slice((page - 1) * per, page * per), page, pages: Math.max(1, Math.ceil(all.length / per)) };
  }
  // the first page may differ (folders before the files); the others are of one size
  const second = await fetchPage(2);
  if (!second || !second.ok) return second;
  const s2 = second.entries.length || s1;
  const pageAt = (i) => (i < s1 ? 1 : 2 + Math.floor((i - s1) / s2)); // the archive page of entry i
  const offset = (p) => (p === 1 ? 0 : s1 + (p - 2) * s2);
  const start = (page - 1) * per;
  const from = Math.min(pages, pageAt(start));
  const to = Math.min(pages, pageAt(start + per - 1));
  const got = new Map([[1, first], [2, second]]);
  const want = [];
  for (let p = from; p <= to; p++) if (!got.has(p)) want.push(p);
  if (!got.has(pages)) want.push(pages); // the last page: how many there are in all
  const answers = await Promise.all(want.map((p) => fetchPage(p).catch((err) => ({ ok: false, error: String(err) }))));
  answers.forEach((r, i) => got.set(want[i], r));
  const bad = [...got.values()].find((r) => !r || !r.ok);
  if (bad) return bad;
  const entries = [];
  for (let p = from; p <= to; p++) entries.push(...got.get(p).entries);
  const skip = start - offset(from);
  const total = offset(pages) + got.get(pages).entries.length;
  return { ...first, entries: entries.slice(skip, skip + per), page, pages: Math.max(1, Math.ceil(total / per)) };
}

const archivesView = {
  list: null, // [{ id, name, tagline, homepage, mark, color, canSearch }]
  sel: null,
  stack: [], // where we came from: [{ path, page, query, label }]
  cur: { path: '', page: 1, query: '', label: '' },
  data: null,
  loadToken: 0,
  busy: new Set(),

  async show() {
    if (!this.list) {
      this.list = sortArchives(await api.archiveList().catch(() => []));
      if (!this.sel && this.list.length) this.select(this.list[0].id);
    } else this.list = sortArchives(this.list);
    this.renderList();
    // A list that was hidden (another screen) has lost its scroll: put it back
    if (this.data && this.data.ok) this.restoreScroll();
  },

  // A search from the song menu: in the archives ticked in the scope menu, or in every archive
  // that can search when none is ticked; the Archives screen opens with the results grouped by
  // archive. composer: remixes of that composer's tunes instead (archives that can do that).
  async searchAll(query, { composer = false } = {}) {
    const q = String(query || '').trim();
    if (!q) return;
    showView('archives');
    if (!this.list) await this.show();
    const year = this.years();
    const ticked = new Set(simpleMode.on ? [] : state.settings.arScope || []);
    const can = (this.list || []).filter((a) => a.canSearch && (!composer || a.canComposer) && (!year || a.canYear));
    const mine = can.filter((a) => ticked.has(a.id));
    const ids = (mine.length ? mine : can).map((a) => a.id);
    if (!ids.length) return;
    $('#arQuery').value = q;
    this.toggleScopeMenu(false);
    const off = this.fmtOff();
    if (ids.length > 1) this.go({ query: q, label: q, composer, year, off, multi: ids });
    else this.go({ query: q, label: q, composer, year, off, archiveId: ids[0] });
  },

  // Scroll position of the open level (each level keeps its own, see go/back)
  restoreScroll() {
    const box = $('#arEntries');
    const want = this.cur.scroll || 0;
    this.restoring = true;
    requestAnimationFrame(() => {
      box.scrollTop = want;
      requestAnimationFrame(() => {
        this.restoring = false;
      });
    });
  },

  // Redraw only the rows of one file (download indicator), not the whole list: keeps the
  // scroll and stays fast in folders with thousands of entries
  refreshRows(url) {
    const res = this.data;
    if (!res || !res.ok) return;
    res.entries.forEach((e, i) => {
      if (e.url !== url) return;
      const row = $(`#arEntries [data-i="${i}"]`);
      if (!row) return;
      row.outerHTML = this.rowHtml(e, i);
      this.rateObserve($(`#arEntries [data-i="${i}"]`));
    });
  },

  // Listeners' ratings on the rows (src/archives/ratings.js): ZX-Art lists them; for the
  // archives that keep them on a page of their own, a song's score is asked for only once its
  // row is on screen, two at a time, and kept for the session
  rates: new Map(), // `${archiveId} ${url}` -> { source, score, scoreMax, scoreText, votes } | null
  ratePending: new Set(),
  rateQueue: [],
  rateRunning: 0,
  rateObs: null,

  rateKey(e) {
    const id = e && e.kind === 'file' && (e.archiveId || this.cur.archiveId || this.sel);
    return id ? `${id} ${e.url}` : null;
  },

  rateHtml(e) {
    const r = e.rating || this.rates.get(this.rateKey(e));
    if (!r || r.score == null) return '';
    const f = r.scoreMax ? Math.max(0, Math.min(1, r.score / r.scoreMax)) : 0;
    const txt = r.scoreMax === 100 ? `${r.score}%` : `${r.score}/${r.scoreMax}`;
    const tip = [`${r.source}: ${r.scoreText || txt}`, r.votes ? T('rate.votes', { n: r.votes }) : ''].filter(Boolean).join(' · ');
    return `<span class="ar-score${f >= 0.8 ? ' hi' : f < 0.5 ? ' lo' : ''}" title="${esc(tip)}">★ ${esc(txt)}</span>`;
  },

  // A new list on screen: its rows that may have a rating wait until they are seen
  rateWatch() {
    if (!api.archiveRating || !api.archiveRatable || typeof IntersectionObserver === 'undefined') return;
    const box = $('#arEntries');
    if (!this.rateObs) {
      this.rateObs = new IntersectionObserver((seen) => {
        for (const it of seen) {
          if (!it.isIntersecting) continue;
          this.rateObs.unobserve(it.target);
          this.rateAsk(this.data && this.data.entries[Number(it.target.dataset.i)]);
        }
      }, { root: box, rootMargin: '150px 0px' });
    }
    this.rateObs.disconnect();
    for (const q of this.rateQueue) this.ratePending.delete(q.k); // the old list's, not asked yet
    this.rateQueue = [];
    box.querySelectorAll('.ar-row.file[data-i]').forEach((row) => this.rateObserve(row));
  },

  rateObserve(row) {
    if (!row || !this.rateObs || !this.data || !this.data.entries) return;
    const e = this.data.entries[Number(row.dataset.i)];
    const k = this.rateKey(e);
    if (!k || e.rating || this.rates.has(k) || this.ratePending.has(k)) return;
    if (!api.archiveRatable(k.slice(0, k.indexOf(' ')), e.url)) return;
    this.rateObs.observe(row);
  },

  rateAsk(e) {
    const k = this.rateKey(e);
    if (!k || this.rates.has(k) || this.ratePending.has(k)) return;
    this.ratePending.add(k);
    this.rateQueue.push({ k, id: k.slice(0, k.indexOf(' ')), url: e.url });
    this.rateNext();
  },

  rateNext() {
    while (this.rateRunning < 2 && this.rateQueue.length) {
      const { k, id, url } = this.rateQueue.shift();
      this.rateRunning++;
      api.archiveRating(id, url, { quick: true })
        .then((r) => this.rates.set(k, r && r.score != null ? r : null))
        .catch(() => this.rates.set(k, null))
        .finally(() => {
          this.rateRunning--;
          this.ratePending.delete(k);
          this.ratePaint(k);
          this.rateNext();
        });
    }
  },

  // The score arrived: into the rows of that song, if they are still on screen
  ratePaint(k) {
    const res = this.data;
    if (!res || !res.entries) return;
    res.entries.forEach((e, i) => {
      if (this.rateKey(e) !== k) return;
      const slot = $(`#arEntries [data-i="${i}"] .ar-rate`);
      if (slot) slot.innerHTML = this.rateHtml(e);
    });
  },

  archive(id = this.sel) {
    return this.list && this.list.find((a) => a.id === id);
  },

  // Archives a search goes to: the ones ticked in the scope menu, or the open one; in the simple
  // view, which has no such menu, all of them (and no year or composer: years, byComposer)
  scope() {
    if (simpleMode.on) return (this.list || []).filter((a) => a.canSearch).map((a) => a.id);
    const ids = (state.settings.arScope || []).filter((id) => { const a = this.archive(id); return a && a.canSearch; });
    return ids.length ? ids : this.sel ? [this.sel] : [];
  },

  years: () => (simpleMode.on ? null : parseYears(state.settings.arYear)),
  byComposer: () => !simpleMode.on && !!state.settings.arComposer,
  // the formats left out, none in the simple view
  fmtOff: () => (simpleMode.on || !Array.isArray(state.settings.arFmtOff) ? [] : state.settings.arFmtOff),
  fmtOpen: new Set(), // groups unfolded in the menu

  fmtName: (id) => ({ amiga: 'Amiga', c64: 'Commodore 64', atari: 'Atari', zx: 'ZX Spectrum' })[id] || T(`ar.fmt.${id}`),

  // What a search with these formats left out looks for: its groups when they are whole
  fmtText(off) {
    const no = new Set(off);
    const some = api.formatGroups.filter((g) => g.id !== 'pack' && g.items.some((x) => !no.has(x[0])));
    const whole = some.every((g) => g.items.every((x) => !no.has(x[0])));
    if (whole && some.length && some.length < 4) return some.map((g) => this.fmtName(g.id)).join(', ');
    const items = some.flatMap((g) => g.items.filter((x) => !no.has(x[0])));
    return items.length && items.length < 4 ? items.map((x) => x[0].toUpperCase()).join(', ') : T('ar.fmtSome');
  },

  renderFmt() {
    const no = new Set(this.fmtOff());
    const label = (x) => ({ zxrec: 'OGG (ZX-Art)', opl: 'VGM (OPL)' })[x] || x.toUpperCase();
    $('#arFmtList').innerHTML = api.formatGroups.map((g) => {
      const on = g.items.filter((x) => !no.has(x[0])).length;
      const open = this.fmtOpen.has(g.id);
      const hint = g.id === 'pack' ? `<span class="ar-scope-hint">${esc(T('ar.fmt.packHint'))}</span>` : '';
      return `<div class="ar-fmt-row"><label class="ar-scope-opt"><input type="checkbox" data-fmt-group="${g.id}"${on === g.items.length ? ' checked' : ''}${on && on < g.items.length ? ' data-some' : ''} /> <span>${esc(this.fmtName(g.id))}${hint}</span></label>${
        g.id === 'pack' ? '' : `<button type="button" class="link-btn" data-fmt-only="${g.id}">${esc(T('ar.fmtOnly'))}</button>`}${
        g.items.length > 1 ? `<button type="button" class="icon-btn" data-fmt-open="${g.id}" aria-expanded="${open}" aria-label="${esc(this.fmtName(g.id))}"><svg><use href="#i-chev"/></svg></button>` : '<span style="width:24px"></span>'}</div>${
        open ? `<div class="ar-fmt-items">${g.items.map((x) => `<button type="button" data-fmt="${x[0]}" aria-pressed="${!no.has(x[0])}" title="${esc(x.join(' '))}">${esc(label(x[0]))}</button>`).join('')}</div>` : ''}`;
    }).join('');
    for (const x of $$('#arFmtList [data-some]')) x.indeterminate = true;
    $('#arFmtBtn').classList.toggle('on', no.size > 0);
  },

  bindFmt() {
    if (!api.formatGroups) return $('#arFmtBtn').classList.add('hidden');
    const ids = (g) => g.items.map((x) => x[0]);
    const all = api.formatGroups.flatMap(ids);
    const group = (id) => ids(api.formatGroups.find((g) => g.id === id));
    const set = (off, sel) => {
      setSetting('arFmtOff', all.filter((x) => off.has(x)));
      const y = $('#arFmt').scrollTop;
      this.renderFmt();
      $('#arFmt').scrollTop = y;
      if (sel) $(`#arFmtList ${sel}`)?.focus({ preventScroll: true });
    };
    $('#arFmtBtn').addEventListener('click', () => this.toggleScopeMenu(undefined, 'arFmt'));
    $('#arFmt').addEventListener('change', (ev) => {
      const id = ev.target.dataset.fmtGroup;
      if (!id) return;
      const off = new Set(this.fmtOff());
      for (const x of group(id)) off[ev.target.checked ? 'delete' : 'add'](x);
      set(off, `[data-fmt-group="${id}"]`);
    });
    $('#arFmt').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      ev.stopPropagation(); // drawn again, the button is no longer in the menu: not a click beside it
      const { fmtAll, fmtOnly, fmtOpen, fmt } = b.dataset;
      const off = new Set(this.fmtOff());
      if (fmtAll) return set(new Set(fmtAll === '1' ? [] : all));
      if (fmtOnly) {
        // the packages stay as they are: what is in them is not known
        const keep = new Set([...group(fmtOnly), ...(off.has('pack') ? [] : ['pack'])]);
        return set(new Set(all.filter((x) => !keep.has(x))), `[data-fmt-only="${fmtOnly}"]`);
      }
      if (fmtOpen) {
        if (!this.fmtOpen.delete(fmtOpen)) this.fmtOpen.add(fmtOpen);
        return set(off, `[data-fmt-open="${fmtOpen}"]`);
      }
      if (fmt) {
        if (!off.delete(fmt)) off.add(fmt);
        set(off, `[data-fmt="${fmt}"]`);
      }
    });
  },

  // With a year: those of scope() that know dates, or else every archive that does
  yearScope() {
    const ids = this.scope().filter((id) => (this.archive(id) || {}).canYear);
    return ids.length ? ids : (this.list || []).filter((a) => a.canSearch && a.canYear).map((a) => a.id);
  },

  renderScope() {
    const ids = this.scope();
    const ticked = new Set(ids);
    const year = parseYears(state.settings.arYear);
    // With a year, archives without dates are dimmed: the search leaves them out
    $('#arScopeList').innerHTML = (this.list || [])
      .filter((a) => a.canSearch)
      .map((a) => `<label class="ar-scope-opt${year && !a.canYear ? ' no-year' : ''}"${year && !a.canYear ? ` title="${esc(T('ar.noYear'))}"` : ''}><input type="checkbox" data-scope="${esc(a.id)}"${ticked.has(a.id) ? ' checked' : ''} /> <span>${esc(a.name)}</span></label>`)
      .join('');
    $('#arComposer').checked = !!state.settings.arComposer;
    if (api.formatGroups) $('#arFmtBtn').classList.toggle('on', this.fmtOff().length > 0);
    if (document.activeElement !== $('#arYear')) $('#arYear').value = state.settings.arYear || '';
    $('#arYear').classList.remove('invalid');
    $('#arYearClear').classList.toggle('hidden', !state.settings.arYear);
    const n = year ? this.yearScope().length : ids.length;
    $('#arScopeN').textContent = String(n);
    $('#arScopeN').classList.toggle('hidden', n < 2);
    $('#arScopeBtn').classList.toggle('on', n > 1 || !!state.settings.arComposer || !!year);
    $('#arQuery').placeholder = simpleMode.on ? T('home.searchPh') : year
      ? T('ar.searchYear', { years: yearsText(year) })
      : n > 1 ? T('ar.searchN', { n }) : state.settings.arComposer ? T('ar.searchComposer') : T('ar.searchPh');
  },

  // The last few searches, offered under the search field (the system's own form history
  // is off there: it kept every search ever made and grew past the window)
  // The search field: the query of the level shown, else what was typed or searched last
  // (Settings keeps the last searches: after a restart the newest one is there), unless the
  // field was emptied (arCleared)
  keepQuery(q = '') {
    const el = $('#arQuery');
    if (q) el.value = q;
    else if (!el.value.trim() && !state.settings.arCleared) {
      const hist = Array.isArray(state.settings.arHist) ? state.settings.arHist : [];
      el.value = typeof hist[0] === 'string' ? hist[0] : '';
    }
  },

  remember(q) {
    if (state.settings.arCleared) setSetting('arCleared', false);
    const old = Array.isArray(state.settings.arHist) ? state.settings.arHist : [];
    const k = q.toLowerCase();
    setSetting('arHist', [q, ...old.filter((h) => typeof h === 'string' && h.toLowerCase() !== k)].slice(0, AR_HIST_MAX));
    this.renderHist();
  },

  renderHist() {
    const hist = Array.isArray(state.settings.arHist) ? state.settings.arHist.slice(0, AR_HIST_MAX) : [];
    $('#arQueryHist').innerHTML = hist.map((h) => `<option value="${esc(h)}"></option>`).join('');
  },

  // id: the menu of the archives or of the formats (arFmt); one of them at a time
  toggleScopeMenu(open, id = 'arScope') {
    open ??= $(`#${id}`).classList.contains('hidden');
    if (open) this[id === 'arFmt' ? 'renderFmt' : 'renderScope']();
    for (const x of ['arScope', 'arFmt']) {
      $(`#${x}`).classList.toggle('hidden', !open || x !== id);
      $(`#${x}Btn`).setAttribute('aria-expanded', String(!!open && x === id));
    }
    // In a short window the menu scrolls instead of going under the player
    if (open) {
      const menu = $(`#${id}`);
      const bottom = ($('#player') && $('#player').getBoundingClientRect().top) || window.innerHeight;
      menu.style.maxHeight = `${Math.max(160, bottom - menu.getBoundingClientRect().top - 10)}px`;
    }
  },

  select(id) {
    if (this.sel === id && this.data) return;
    this.sel = id;
    this.stack = [];
    this.cur = { path: '', page: 1, query: '', label: '' };
    // the text searched last stays in the field, to look for it in this archive too
    this.keepQuery();
    this.renderList();
    this.load();
  },

  renderList() {
    const diceTip = esc(T('ar.diceTip'));
    $('#arList').innerHTML = (this.list || [])
      .map((a) => `<div class="rl-row"><button class="rl-item${a.id === this.sel ? ' active' : ''}" data-archive="${esc(a.id)}">
        <span class="rl-logo txt" style="background:${esc(a.color)};color:#fff">${esc(a.mark)}</span>
        <span class="rl-text"><span class="rl-name">${esc(a.name)}</span><span class="rl-line">${esc(trOr(`ar.tag.${a.id}`, a.tagline))}</span></span>
      </button><button type="button" class="icon-btn rl-dice${randomMix.busy === a.id ? ' busy' : ''}" data-dice="${esc(a.id)}" title="${diceTip}" aria-label="${diceTip}"><svg><use href="#i-dice"/></svg></button></div>`)
      .join('');
    const a = this.archive();
    if (!a) return;
    $('#arLogo').textContent = a.mark;
    $('#arLogo').style.background = a.color;
    $('#arLogo').style.color = '#fff';
    $('#arName').textContent = a.name;
    $('#arTag').textContent = trOr(`ar.tag.${a.id}`, a.tagline);
    $('#arHome').href = a.homepage;
    // The search box stays while other archives are ticked for searching
    $('#arSearch').classList.toggle('hidden', !a.canSearch && this.scope().length < 2);
    this.renderScope();
  },

  // The archive whose results are at the top of a search in several archives (its heading
  // at or above the top of the list); null at the very top
  groupAtTop() {
    if (!this.data || !this.data.multi) return null;
    const box = $('#arEntries');
    if (box.scrollTop < 4) return null;
    const top = box.getBoundingClientRect().top + 8;
    let id = null;
    for (const h of box.querySelectorAll('.ar-group[data-group]')) {
      if (h.getBoundingClientRect().top <= top) id = h.dataset.group;
      else break;
    }
    return id;
  },

  go(next, push = true) {
    // A new search in several archives from such a list keeps the archive that was in view
    if (next.multi && !next.anchor && this.cur.multi) {
      const at = this.groupAtTop();
      if (at) next = { ...next, anchor: at };
    }
    // The level we leave keeps exactly where the list was (also if its scroll event is pending)
    if (push && !this.restoring && this.data && this.data.ok) this.cur.scroll = $('#arEntries').scrollTop;
    if (push) this.stack.push(this.cur);
    this.cur = { path: '', page: 1, query: '', label: '', ...next };
    this.load();
  },

  // The page size changed (Settings): the list on screen starts again at its first page
  repage() {
    if (!this.cur || (!this.cur.path && !this.cur.query && !this.cur.year && !this.cur.multi && !this.data)) return;
    this.cur = { ...this.cur, page: 1, scroll: 0 };
    if (this.data) this.load();
  },

  back() {
    if (!this.stack.length) return;
    // the simple view has no archive to go back to under the results
    if (simpleMode.on && this.stack.length === 1) return showView('home');
    this.cur = this.stack.pop();
    this.keepQuery(this.cur.query);
    this.load();
  },

  async load() {
    if (this.cur.multi) return this.loadMulti();
    const a = this.archive(this.cur.archiveId || this.sel);
    if (!a) return;
    const token = ++this.loadToken;
    const { path, page, query, composer, year, off, way } = this.cur;
    $('#arStatus').textContent = T('ar.loading');
    this.restoring = true; // clearing the list scrolls it to the top: not the user's doing
    $('#arEntries').innerHTML = '';
    $('#arPager').classList.add('hidden');
    $('#arAddAll').classList.add('hidden');
    this.renderBar();
    const fetchPage = (p) => (query || year ? api.archiveSearch(a.id, query || '', p, { composer: !!composer, year, off }) : api.archiveBrowse(a.id, path, p));
    const res = await filteredArchive(fetchPage, page, state.settings.arPerPage || 0, query || year ? off : null, way);
    if (token !== this.loadToken) return;
    if (res && res.ok && off && off.length) this.cur.page = res.page; // pages without them were passed over
    if (res && res.ok) for (const e of res.entries) e.archiveId ||= a.id;
    this.data = res;
    if (!res || !res.ok) {
      $('#arStatus').textContent = T('ar.error', { error: (res && res.error) || '?' });
      this.restoring = false;
      return;
    }
    $('#arStatus').textContent = res.entries.length ? '' : off && off.length && res.pages > res.page
      ? T('ar.countMore', { n: 0 }) : T(off && off.length ? 'ar.emptyFmt' : 'ar.empty');
    this.renderEntries();
    this.restoreScroll();
  },

  // One search in several archives at once: each archive's first page, in groups that
  // fill in as the answers come (archives with a file index may first download it)
  async loadMulti() {
    if (simpleMode.on) return this.loadFlat();
    const token = ++this.loadToken;
    const { query, composer, multi, year, off } = this.cur;
    $('#arStatus').textContent = '';
    $('#arPager').classList.add('hidden');
    $('#arAddAll').classList.add('hidden');
    this.renderBar();
    const groups = multi.map((id) => ({ id, res: null }));
    // the archive that was in view before this search: its results are scrolled to as soon as
    // they come (the next archive that found something, if it found nothing) and kept at the top
    // while the archives above it still answer; until the user scrolls
    const anchor = this.cur.anchor && !this.cur.scroll ? multi.indexOf(this.cur.anchor) : -1;
    const since = Date.now();
    const toAnchor = () => {
      if (anchor < 0 || this.userScrollAt > since || !groups[anchor].res) return;
      const box = $('#arEntries');
      const done = (id) => groups[multi.indexOf(id)].res;
      const ids = multi.slice(anchor);
      const head = ids.map((id) => done(id) && box.querySelector(`.ar-group[data-group="${CSS.escape(id)}"]`)).find(Boolean);
      if (!head) return;
      // a sticky heading shows where it sticks: its place in the list is that of its first row
      const at = head.nextElementSibling || head;
      const y = at.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - (at === head ? 0 : head.offsetHeight);
      this.cur.scroll = Math.max(0, Math.round(y));
      box.scrollTop = this.cur.scroll;
    };
    const publish = () => {
      if (token !== this.loadToken) return;
      const entries = [];
      for (const g of groups) if (g.res && g.res.ok) for (const e of g.res.entries) entries.push({ ...e, archiveId: g.id });
      this.data = { ok: true, multi: true, groups, entries, page: 1, pages: 1 };
      this.renderEntries();
      toAnchor();
    };
    this.restoring = true;
    publish();
    await Promise.all(
      groups.map(async (g) => {
        const fetchPage = (p) => api.archiveSearch(g.id, query || '', p, { composer: !!composer, year, off });
        g.res = (await filteredArchive(fetchPage, 1, state.settings.arPerPage || 0, off).catch((err) => ({ ok: false, error: String(err) }))) || { ok: false, error: '?' };
        publish();
      })
    );
    if (token === this.loadToken) this.restoreScroll();
  },

  // The same search in the simple view: one list of songs that can be played, the archives taken in
  // turns, folders after them. It waits a moment for the archives, so that the list does not move
  // under the finger; what comes later goes to its end.
  async loadFlat() {
    const token = ++this.loadToken;
    const { query, multi } = this.cur;
    $('#arStatus').textContent = T('ar.loading');
    $('#arPager').classList.add('hidden');
    $('#arAddAll').classList.add('hidden');
    this.restoring = true;
    $('#arEntries').innerHTML = '';
    this.data = null;
    this.renderBar();
    const entries = [];
    let came = [];
    let left = multi.length;
    let waited = false;
    const publish = () => {
      if (token !== this.loadToken || (left && !waited)) return;
      for (const kind of [(e) => e.kind === 'file' && e.playable, (e) => e.kind === 'dir']) {
        const lists = came.map((l) => l.filter(kind));
        for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) entries.push(l[i]);
      }
      came = [];
      this.data = { ok: true, multi: true, flat: true, groups: [], entries, page: 1, pages: 1 };
      this.renderEntries();
      $('#arStatus').textContent = left ? T('ar.loading') : entries.length ? '' : T('ar.empty');
      if (!left) this.restoreScroll();
    };
    setTimeout(() => {
      waited = true;
      if (came.some((l) => l.length)) publish();
    }, 3500);
    await Promise.all(multi.map(async (id) => {
      const fetchPage = (p) => api.archiveSearch(id, query, p, { composer: false, year: null });
      const res = await pagedArchive(fetchPage, 1, state.settings.arPerPage || 0).catch(() => null);
      left--;
      if (res && res.ok) came.push(res.entries.map((e) => ({ ...e, archiveId: id })));
      publish();
    }));
  },

  // Breadcrumb: every level above the current one is a link back to it (stack index);
  // the archive's name stands for the top level.
  renderBar() {
    const a = this.archive();
    const name = (s) => {
      if (!s.query && !s.year) return s.label;
      // A search opened from combined results names its archive
      const where = !s.multi && s.archiveId && (s.fromMulti || s.archiveId !== this.sel) ? ` · ${(this.archive(s.archiveId) || {}).name || ''}` : '';
      const what = s.query ? `${T(s.composer ? 'ar.resultsComposer' : 'ar.results')}: “${s.query}”` : T('ar.yearResults');
      return `${what}${s.year ? ` · ${yearsText(s.year)}` : ''}${s.off && s.off.length ? ` · ${this.fmtText(s.off)}` : ''}${where}`;
    };
    const levels = [
      { label: a ? a.name : '', at: 0 },
      ...this.stack.slice(1).map((s, i) => ({ label: name(s), at: i + 1 }))
    ].slice(simpleMode.on ? 1 : 0);
    const parts = this.stack.length ? levels.filter((l) => l.label) : [];
    const here = this.stack.length ? name(this.cur) : a ? a.name : '';
    $('#arCrumb').innerHTML = [
      ...parts.map((l) => `<button class="ar-crumb-link" data-level="${l.at}" title="${esc(l.label)}">${esc(l.label)}</button>`),
      here ? `<span class="ar-crumb-here" title="${esc(here)}">${esc(here)}</span>` : ''
    ]
      .filter(Boolean)
      .join('<span class="ar-crumb-sep">/</span>');
    $('#arBack').disabled = !this.stack.length;
  },

  // Return to a level of the breadcrumb, dropping everything below it
  jump(level) {
    if (!(level >= 0 && level < this.stack.length)) return;
    this.cur = this.stack[level];
    this.stack = this.stack.slice(0, level);
    this.keepQuery(this.cur.query);
    this.load();
  },

  renderEntries() {
    const res = this.data;
    if (!res || !res.ok) return;
    if (res.multi) return this.renderGroups();
    const box = $('#arEntries');
    const keep = box.scrollTop;
    box.innerHTML = res.entries.map((e, i) => this.rowHtml(e, i)).join('');
    box.scrollTop = keep;
    this.rateWatch();
    this.renderHint();
    const many = res.pages > 1;
    $('#arPager').classList.toggle('hidden', !many);
    $('#arPage').textContent = T('ar.page', { page: res.page, pages: res.pages });
    $('#arPrev').disabled = res.page <= 1;
    $('#arNext').disabled = res.page >= res.pages;
    $('#arAddAll').classList.toggle('hidden', !res.entries.some((e) => e.kind === 'file' && e.playable));
  },

  // Onboarding: the first time an archive's list shows, what the left and right click do,
  // until "Got it" (touch screens: tap and hold)
  renderHint() {
    const el = $('#arHint');
    if (state.settings.arHintSeen) {
      el.classList.add('hidden');
      return;
    }
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    const mouse = (side) => touch ? '' : `<svg class="ar-mouse" viewBox="0 0 24 32" aria-hidden="true">
      <path class="on" d="${side === 'left' ? 'M12 12V2A10 10 0 0 0 2 12Z' : 'M12 12V2A10 10 0 0 1 22 12Z'}"/>
      <rect x="2" y="2" width="20" height="28" rx="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <path d="M12 2v10M2 12h20" stroke="currentColor" stroke-width="1.6"/></svg>`;
    const item = (side, key, desc) => `<div class="ar-hint-item">${mouse(side)}<div><b>${esc(T(key))}</b><span>${esc(T(desc))}</span></div></div>`;
    el.innerHTML = `<div class="ar-hint-title">${esc(T('ar.hintTitle'))}</div>
      ${item('left', touch ? 'ar.hintTap' : 'ar.hintLeft', 'ar.hintLeftDesc')}
      ${item('right', touch ? 'ar.hintHold' : 'ar.hintRight', 'ar.hintRightDesc')}
      <button type="button" class="btn primary" data-hint-ok>${esc(T('ar.hintOk'))}</button>`;
    el.classList.remove('hidden');
  },

  renderGroups() {
    const res = this.data;
    let i = 0;
    const box = $('#arEntries');
    const keep = box.scrollTop;
    if (res.flat) {
      box.innerHTML = res.entries.map((e, n) => this.rowHtml(e, n)).join('');
      box.scrollTop = keep;
      this.rateWatch();
      return;
    }
    // An archive that found nothing is left out; when none found anything, one line says so
    const html = res.groups
      .map((g) => {
        const a = this.archive(g.id) || { name: g.id, mark: '?', color: '#334155' };
        const r = g.res;
        // (with formats left out, a later page may have some)
        if (r && r.ok && !r.entries.length && !(r.pages > r.page && this.cur.off && this.cur.off.length)) return '';
        const files = r && r.ok ? r.entries.filter((e) => e.kind === 'file').length : 0;
        const count = !r ? T('ar.loading') : !r.ok ? '' : r.pages > 1 ? T('ar.countMore', { n: files }) : T('ar.count', { n: files });
        const more = r && r.ok && r.pages > 1 ? `<button class="link-btn" data-open="${esc(g.id)}">${esc(T('ar.openAll'))} ›</button>` : '';
        const head = `<li class="ar-group" data-group="${esc(g.id)}"><span class="rl-logo txt" style="background:${esc(a.color)};color:#fff">${esc(a.mark)}</span>${esc(a.name)}<span class="ar-group-n">${esc(count)}</span>${more}</li>`;
        let body = '';
        if (r && !r.ok) body = `<li class="ar-group-msg">${esc(T('ar.error', { error: r.error || '?' }))}</li>`;
        else if (r) body = r.entries.map(() => this.rowHtml(res.entries[i], i++)).join('');
        return head + body;
      })
      .join('');
    box.innerHTML = html || (res.groups.every((g) => g.res) ? `<li class="ar-group-msg">${esc(T(this.cur.off && this.cur.off.length ? 'ar.emptyFmt' : 'ar.empty'))}</li>` : '');
    box.scrollTop = keep;
    this.rateWatch();
    $('#arAddAll').classList.toggle('hidden', !res.entries.some((e) => e.kind === 'file' && e.playable));
    this.renderHint();
  },

  rowHtml(e, i) {
    const art = artOf(e) ? `<span class="ar-art" style="background-image:url('${esc(artOf(e))}')"></span>` : '';
    if (e.kind === 'dir') {
      return `<li class="ar-row dir" data-i="${i}">${art || '<svg><use href="#i-folder"/></svg>'}
        <span class="ar-text"><span class="ar-name">${esc(trOr(e.key, e.name))}</span>${e.info ? `<span class="ar-info">${esc(e.info)}</span>` : ''}</span><span></span><span></span></li>`;
    }
    // a song with no file to play (an album's song on Remix64): its page opens on the web
    if (e.web) {
      let host = '';
      try {
        host = new URL(e.web).hostname.replace(/^www\./, '');
      } catch {
        /* no host then */
      }
      return `<li class="ar-row file web" data-i="${i}" title="${esc(T('ar.webTip', { host }))}">
      ${art || '<svg><use href="#i-link"/></svg>'}
      <span class="ar-text"><span class="ar-name">${esc(e.name)}</span>${e.info ? `<span class="ar-info">${esc(e.info)}</span>` : ''}</span>
      <span class="ar-end"><span class="ar-web">${esc(host)} ↗</span></span><span></span>
    </li>`;
    }
    const off = !e.playable;
    const busy = this.busy.has(e.url);
    return `<li class="ar-row file${off ? ' off' : ''}${busy ? ' busy' : ''}" data-i="${i}" title="${esc(off ? T('ar.unsupported') : T('ar.playTip'))}">
      ${art && !busy ? art : `<svg><use href="#${busy ? 'i-repeat' : 'i-music'}"/></svg>`}
      <span class="ar-text"><span class="ar-name">${esc(e.name)}${e.pack ? `<span class="ar-pack">${esc(e.ext.toUpperCase())}</span>` : ''}</span>${e.info ? `<span class="ar-info">${esc(e.info)}</span>` : ''}</span>
      <span class="ar-end"><span class="ar-rate">${this.rateHtml(e)}</span><span class="ar-size">${esc(fmtBytes(e.size))}</span></span>
      ${off ? '<span></span>' : `<button class="icon-btn ar-add" data-add="${i}" title="${esc(T('ar.addTip'))}"><svg><use href="#i-plus"/></svg></button>`}
    </li>`;
  },

  // Download (cached by the main process), then play or just add. A download to play is
  // cancelled when something else is played or another one is clicked (cancelPlayJob);
  // clicking a file that is still downloading cancels it too.
  playJob: null, // { url, ctrl }
  cancelPlayJob(exceptUrl) {
    if (this.playJob && this.playJob.url !== exceptUrl) {
      this.playJob.ctrl.abort();
      this.playJob = null;
    }
  },

  // The file from its archive (cached), without playing or adding it
  download(e, signal) {
    const a = this.archive(e.archiveId || this.cur.archiveId || this.sel);
    if (!a) return Promise.resolve({ ok: false, error: '?' });
    if (e.stream) return Promise.resolve({ ok: true, tracks: [recordingTrack({ ...e, archiveId: a.id })] });
    return api.archiveGet(a.id, { url: e.url, name: e.name, fileName: e.fileName || '' }, signal ? { signal } : undefined);
  },

  // The list a left-clicked song was played from, for the songs that follow it
  queueFrom(e) {
    const files = ((this.data && this.data.entries) || []).filter((x) => x.kind === 'file' && x.playable);
    const at = files.indexOf(e);
    return at < 0 ? null : { files, at, pre: null };
  },

  // play: true plays it (not added; `queue`: the list it is played from, `pre`: its download
  // already under way), false adds it to the playlist, null only returns the tracks
  async get(e, play, queue = null, pre = null) {
    if (!e || !e.playable) return [];
    if (this.busy.has(e.url)) {
      if (play && this.playJob && this.playJob.url === e.url) this.cancelPlayJob(); // a second click stops it
      return [];
    }
    const ctrl = new AbortController();
    if (play) {
      this.cancelPlayJob();
      this.playJob = { url: e.url, ctrl };
    }
    this.busy.add(e.url);
    this.refreshRows(e.url);
    try {
      const res = await (pre || this.download(e, ctrl.signal));
      if (ctrl.signal.aborted || (res && res.error === 'cancelled')) return [];
      if (this.playJob && this.playJob.ctrl === ctrl) this.playJob = null; // done: its own playTrack must not cancel it
      if (!res || !res.ok) {
        const key = { 'no-music': 'ar.errNoMusic', unsupported: 'ar.unsupported', 'too-large': 'ar.errTooLarge', missing: 'ar.errMissing' }[res && res.error];
        toast(key ? T(key) : T('ar.error', { error: (res && res.error) || '?' }), 'error');
        return [];
      }
      const tracks = res.tracks || [];
      const archiveId = e.archiveId || this.cur.archiveId || this.sel;
      for (const t of tracks) {
        // where it came from: the statistics' source, and how to download it again
        t.arc = archiveId;
        if (tracks.length === 1 && !e.stream) t.remote = { archiveId, url: e.url, fileName: e.fileName || '' };
        // Remix sites know title and artist better than the file name
        if (e.title && tracks.length === 1) t.title = e.title;
        if (e.artist && tracks.length === 1) t.artist = e.artist;
        // an album's song (Remix64): its cover and album
        if (artOf(e)) t.art = e.art;
        if (e.album && tracks.length === 1) {
          t.album = e.album;
          t.albumKept = true; // the file's own tags name the site, not the album
        }
      }
      // left click: played, not added; right click / +: added to the playlist
      if (tracks.length && play) playLoose(tracks[0], queue);
      else if (tracks.length && play !== null) addTracks(tracks);
      return tracks;
    } finally {
      if (this.playJob && this.playJob.ctrl === ctrl) this.playJob = null;
      this.busy.delete(e.url);
      this.refreshRows(e.url);
    }
  },

  async addAll() {
    const files = ((this.data && this.data.entries) || []).filter((e) => e.kind === 'file' && e.playable);
    const all = [];
    $('#arAddAll').disabled = true;
    for (const e of files) all.push(...(await this.get(e, null)));
    if (all.length) addTracks(all);
    $('#arAddAll').disabled = false;
  },

  bind() {
    $('#arDiceAll').addEventListener('click', () => randomMix.make('all'));
    $('#arList').addEventListener('click', (ev) => {
      const dice = ev.target.closest('[data-dice]');
      if (dice) return randomMix.make(dice.dataset.dice);
      const b = ev.target.closest('[data-archive]');
      if (b) this.select(b.dataset.archive);
    });
    $('#arEntries').addEventListener('click', (ev) => {
      const add = ev.target.closest('[data-add]');
      const row = ev.target.closest('[data-i]');
      const open = ev.target.closest('[data-open]');
      if (open && (this.cur.query || this.cur.year)) {
        this.go({ query: this.cur.query, label: this.cur.query, composer: this.cur.composer, year: this.cur.year, archiveId: open.dataset.open, fromMulti: true });
        return;
      }
      if (!row || !this.data) return;
      const e = this.data.entries[Number(row.dataset.i)];
      if (!e) return;
      if (e.kind === 'dir') {
        // A folder found in another archive's results opens in that archive
        if (e.archiveId && e.archiveId !== this.sel) {
          this.sel = e.archiveId;
          this.renderList();
        }
        this.go({ path: e.path, label: e.label || trOr(e.key, e.name) });
      }
      else if (e.web) {
        if (api.openExternal) api.openExternal(e.web);
        else window.open(e.web, '_blank', 'noopener');
      }
      else if (add) this.get(e, false);
      else this.get(e, true, this.queueFrom(e));
    });
    // Right click on a song: add it to the playlist without playing (instead of the menu)
    $('#arEntries').addEventListener('contextmenu', (ev) => {
      const row = ev.target.closest('.ar-row[data-i]');
      if (!row || !this.data) return;
      ev.preventDefault();
      const e = this.data.entries[Number(row.dataset.i)];
      if (e && e.kind === 'file') this.get(e, false);
    });
    $('#arHint').addEventListener('click', (ev) => {
      if (!ev.target.closest('[data-hint-ok]')) return;
      setSetting('arHintSeen', true);
      this.renderHint();
    });
    $('#arBack').addEventListener('click', () => this.back());
    // the user's own scrolling (wheel, touch, keys, the scroll bar): no list moves it afterwards
    for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown']) {
      $('#arEntries').addEventListener(type, () => (this.userScrollAt = Date.now()), { passive: true });
    }
    $('#arEntries').addEventListener('scroll', () => {
      if (!this.restoring && state.view === 'archives') this.cur.scroll = $('#arEntries').scrollTop;
    }, { passive: true });
    $('#arCrumb').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-level]');
      if (b) this.jump(Number(b.dataset.level));
    });
    $('#arPrev').addEventListener('click', () => this.go({ ...this.cur, page: this.cur.page - 1, way: -1 }, false));
    $('#arNext').addEventListener('click', () => this.go({ ...this.cur, page: this.cur.page + 1, way: 1 }, false));
    $('#arAddAll').addEventListener('click', () => this.addAll());
    $('#arSearch').addEventListener('submit', (ev) => {
      ev.preventDefault();
      this.toggleScopeMenu(false);
      const q = $('#arQuery').value.trim();
      const year = this.years();
      // With a year the text may be empty: everything of those years
      if (!q && !year) return;
      // the suggestions of earlier searches go away: WebKit keeps them open after Enter, and
      // remember() below changes their list, which opens them again while the field has the
      // focus. Out of the field and without its list for a moment (the list comes back for the
      // next search); the results can then be gone through with the keys
      const qEl = $('#arQuery');
      qEl.removeAttribute('list');
      qEl.blur();
      $('#arYear').blur();
      setTimeout(() => qEl.setAttribute('list', 'arQueryHist'), 150);
      if (q) this.remember(q);
      const ids = year ? this.yearScope() : this.scope();
      const composer = !!q && this.byComposer();
      const off = this.fmtOff();
      if (ids.length > 1) this.go({ query: q, label: q, composer, year, off, multi: ids });
      else if (ids.length) this.go({ query: q, label: q, composer, year, off, archiveId: ids[0] });
    });
    this.renderHist();
    // Emptied (the field's ×, or the text deleted): it stays so, a new search fills it again
    $('#arQuery').addEventListener('input', (ev) => {
      const empty = !ev.target.value.trim();
      if (empty !== !!state.settings.arCleared) setSetting('arCleared', empty);
    });
    // Enter searches from the text and from the year (a form with two text fields and no
    // submit button is not sent by Enter on its own)
    for (const id of ['#arQuery', '#arYear']) {
      $(id).addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' || ev.isComposing) return;
        ev.preventDefault();
        $('#arSearch').requestSubmit();
      });
    }
    $('#arScopeBtn').addEventListener('click', () => this.toggleScopeMenu());
    this.bindFmt();
    // Tick every searchable archive, or clear the list (back to the open archive alone)
    const setScope = (ids) => { setSetting('arScope', ids); this.renderScope(); this.renderList(); };
    $('#arScopeAll').addEventListener('click', () => setScope((this.list || []).filter((a) => a.canSearch).map((a) => a.id)));
    $('#arScopeNone').addEventListener('click', () => setScope([]));
    // Year: saved while typed when it reads as years (or is cleared); marked when it does not
    const setYear = (v) => {
      setSetting('arYear', v);
      this.renderScope();
      this.renderList();
    };
    $('#arYear').addEventListener('input', (ev) => {
      const v = ev.target.value.trim();
      const ok = !v || !!parseYears(v);
      ev.target.classList.toggle('invalid', !ok);
      if (ok && v !== (state.settings.arYear || '')) setYear(v);
    });
    $('#arYearNow').addEventListener('click', () => setYear(String(new Date().getFullYear())));
    $('#arYearClear').addEventListener('click', () => setYear(''));
    $('#arScope').addEventListener('change', (ev) => {
      const t = ev.target;
      if (t.id === 'arYear') return;
      if (t.id === 'arComposer') setSetting('arComposer', t.checked);
      else if (t.dataset.scope) {
        const ids = [...$$('#arScopeList [data-scope]')].filter((x) => x.checked).map((x) => x.dataset.scope);
        setSetting('arScope', ids);
      }
      this.renderScope();
      this.renderList();
    });
    document.addEventListener('click', (ev) => {
      if ((!$('#arScope').classList.contains('hidden') || !$('#arFmt').classList.contains('hidden')) && !ev.target.closest('.ar-search')) this.toggleScopeMenu(false);
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && (!$('#arScope').classList.contains('hidden') || !$('#arFmt').classList.contains('hidden'))) this.toggleScopeMenu(false);
    });
  }
};

// ---------------------------------------------------------------------------
// Views, layout & settings
// ---------------------------------------------------------------------------
// What the easter eggs' characters stand on (y in the window): the player bar's top line, or the
// window's bottom edge when the bar is hidden, too high up, or under a full-screen visualization
function eggGround(height) {
  const player = $('.player');
  const pr = !vizFull.el && player && player.offsetParent ? player.getBoundingClientRect() : null;
  return pr && pr.top > height ? pr.top : innerHeight;
}

// Easter egg (a click on Fluke73's picture): a lemming floats down under its umbrella onto the
// player bar and walks to and fro, turning round at the window's edges. After LEM_LIFE ms of
// walking it stops, counts down 5…1 over its head, says "oh no" and explodes. Sprites:
// img/lemming.png, 16×16 frames (walk right 0–7, fall 8–11, umbrella 12–19, oh no 20–35,
// explosion 36–49, digits 1–5 50–54, walk left 55–62), drawn at LEM_SCALE; the original pace,
// one step every LEM_TICK ms
const LEM_SCALE = 3;
const LEM_TICK = 60;
const LEM_LIFE = 120000;
const LEM_MAX = 20;
const LEM_FRAMES = 63;
const LEM_UMBRELLA = [15, 16, 17, 18, 19, 18, 17, 16];
const LEM_SECOND = Math.round(1000 / LEM_TICK);
let lemLayer = null;

function spawnLemming(clientX) {
  if (!lemLayer) {
    lemLayer = document.createElement('div');
    lemLayer.className = 'lemmings';
    document.body.appendChild(lemLayer);
  }
  if (lemLayer.childElementCount >= LEM_MAX) return;
  const S = LEM_SCALE;
  const size = 16 * S;
  const sprite = (el, frame) => {
    el.style.width = el.style.height = `${size}px`;
    el.style.backgroundSize = `${LEM_FRAMES * size}px ${size}px`;
    el.style.backgroundPosition = `${-frame * size}px 0`;
  };
  const el = document.createElement('div');
  el.className = 'lemming';
  sprite(el, 8);
  const count = document.createElement('div'); // the countdown digit over its head
  count.className = 'lemming-count';
  count.style.top = `${-11 * S}px`;
  count.style.left = `${Math.round(2.5 * S)}px`; // the digits sit 2.5 px left of the standing lemming's middle
  lemLayer.appendChild(el);
  // It stands on the player bar (or the window's bottom edge), also after the window is resized
  const ground = () => eggGround(size) - size;
  let x = Math.round(clientX - size / 2);
  let y = -size;
  let phase = 'fall';
  let n = 0; // ticks in the current phase
  let walked = 0; // ticks spent walking
  let dir = 1; // 1 right, -1 left
  let last = performance.now();
  let acc = 0;
  const draw = (frame) => {
    el.style.backgroundPosition = `${-frame * size}px 0`;
    el.style.transform = `translate(${x}px, ${y}px)`;
  };
  const step = () => {
    if (phase === 'fall') {
      draw(8 + (n % 4));
      y += 3 * S;
      if (++n >= 8) { phase = 'open'; n = 0; }
    } else if (phase === 'open' || phase === 'float') {
      draw(phase === 'open' ? 12 + n : LEM_UMBRELLA[n % LEM_UMBRELLA.length]);
      y = Math.min(y + 2 * S, ground());
      n++;
      if (phase === 'open' && n >= 3) { phase = 'float'; n = 0; }
      if (y >= ground()) { phase = 'walk'; n = 0; }
    } else if (phase === 'walk') {
      y = ground();
      x = Math.max(0, Math.min(x, innerWidth - size)); // also when the window got smaller
      draw((dir > 0 ? 0 : 55) + (n % 8));
      n++;
      if (++walked * LEM_TICK >= LEM_LIFE) {
        phase = 'count';
        n = 0;
        el.appendChild(count);
        return true;
      }
      x += dir * S;
      if ((dir > 0 && x + size >= innerWidth) || (dir < 0 && x <= 0)) dir = -dir;
    } else if (phase === 'count') {
      const left = 5 - Math.floor(n / LEM_SECOND);
      draw(20); // standing still
      sprite(count, 49 + left);
      if (++n >= 5 * LEM_SECOND) {
        count.remove();
        phase = 'ohno';
        n = 0;
      }
    } else if (phase === 'ohno') {
      draw(20 + n);
      if (++n >= 16) { phase = 'boom'; n = 0; }
    } else {
      if (n >= 14) return false;
      draw(36 + n);
      n++;
    }
    return true;
  };
  const frame = (now) => {
    if (!el.isConnected) return;
    acc += Math.min(now - last, 1000);
    last = now;
    while (acc >= LEM_TICK) {
      acc -= LEM_TICK;
      if (!step()) {
        el.remove();
        return;
      }
    }
    requestAnimationFrame(frame);
  };
  step();
  requestAnimationFrame(frame);
}

// Easter egg (a song with "pacman" in its name): a yellow chomper runs along the player bar's
// top line (standing on it, like the lemmings) from the left, eating the dots there, out past the right
// edge; two seconds later it comes back the other way with six red ghosts chasing it
const PACMAN_RE = /pac[\s_-]*man/i;
const trackIsPacman = (t) => !!t && [t.title, t.artist, t.fileName, t.path, t.url].some((x) => typeof x === 'string' && PACMAN_RE.test(x));
const PAC_SIZE = 44;
const PAC_SPEED = 130; // px per second
const PAC_PAUSE = 2000;
const PAC_GHOSTS = 6;
const PAC_LEAD = 220; // px between the chomper and the first ghost
const PAC_GAP = 56; // px between the ghosts
let pacOn = false;

function runPacman() {
  if (pacOn) return;
  pacOn = true;
  const layer = document.createElement('div');
  layer.className = 'pacman';
  // standing on the player bar's top line or the window's bottom edge (eggGround), kept there
  // when the window changes or a visualization goes full screen
  const lane = document.createElement('div');
  lane.className = 'pacman-lane';
  layer.appendChild(lane);
  document.body.appendChild(layer);
  const svg = (cls, w, inner) => {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = `<svg viewBox="0 0 ${w} ${w}" width="${PAC_SIZE}" height="${PAC_SIZE}">${inner}</svg>`;
    lane.appendChild(el);
    return el;
  };
  // the dots: across the window (the whole screen, should it get wider), every 28 px
  const dots = [];
  for (let x = 14; x < Math.max(innerWidth, screen.width); x += 28) {
    const d = document.createElement('i');
    d.className = 'pacman-dot';
    d.style.left = `${x - 4}px`;
    d.style.top = `${PAC_SIZE / 2 - 4}px`;
    lane.appendChild(d);
    dots.push({ x, el: d });
  }
  const chomper = svg('pacman-sprite', 22, '<path fill="#ffd400"/>');
  const mouth = chomper.querySelector('path');
  const ghost = '<path fill="#ff2a2a" d="M2 22V11a9 9 0 0 1 18 0v11l-3-3-3 3-3-3-3 3-3-3-3 3z"/>' +
    '<circle cx="8" cy="10" r="3" fill="#fff"/><circle cx="15" cy="10" r="3" fill="#fff"/>' +
    '<circle cx="6.8" cy="10.5" r="1.5" fill="#1d3bff"/><circle cx="13.8" cy="10.5" r="1.5" fill="#1d3bff"/>';
  const ghosts = Array.from({ length: PAC_GHOSTS }, () => svg('pacman-sprite', 22, ghost));
  const place = (el, x, flip = false) => {
    el.style.transform = `translateX(${Math.round(x - PAC_SIZE / 2)}px)${flip ? ' scaleX(-1)' : ''}`;
  };
  // the mouth opens and closes; the chomper faces right (flipped: left)
  const chomp = (t) => {
    const a = (Math.abs(Math.sin(t / 70)) * 40 + 4) * (Math.PI / 180);
    const c = 11;
    const ex = c + Math.cos(a) * 10;
    const ey = Math.sin(a) * 10;
    mouth.setAttribute('d', `M${c} ${c}L${ex.toFixed(2)} ${(c - ey).toFixed(2)}A10 10 0 1 0 ${ex.toFixed(2)} ${(c + ey).toFixed(2)}Z`);
  };
  ghosts.forEach((g) => (g.style.visibility = 'hidden'));
  const start = performance.now();
  let last = start;
  let x = -PAC_SIZE;
  let backAt = 0; // when it comes back; 0: still on the way out
  const frame = (now) => {
    const step = ((now - last) / 1000) * PAC_SPEED;
    last = now;
    chomp(now - start);
    lane.style.transform = `translateY(${Math.round(eggGround(PAC_SIZE) - PAC_SIZE)}px)`;
    if (!backAt) {
      // to the right, eating
      x += step;
      place(chomper, x);
      for (const d of dots) if (d.el.isConnected && d.x <= x + 8) d.el.remove();
      if (x > innerWidth + PAC_SIZE) {
        backAt = now + PAC_PAUSE;
        chomper.style.visibility = 'hidden';
        for (const d of dots) d.el.remove();
      }
    } else if (now >= backAt) {
      // back to the left, the ghosts on its heels
      if (chomper.style.visibility) {
        chomper.style.visibility = '';
        x = innerWidth + PAC_SIZE;
      } else x -= step;
      place(chomper, x, true);
      ghosts.forEach((g, i) => {
        g.style.visibility = '';
        place(g, x + PAC_LEAD + i * PAC_GAP);
      });
      if (x + PAC_LEAD + (PAC_GHOSTS - 1) * PAC_GAP < -PAC_SIZE) {
        layer.remove();
        pacOn = false;
        return;
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Easter egg (a song with "turrican" in its name): while it is the current song, a soldier runs
// on the player bar's top line from one edge of the window to the other and back, and now and
// then jumps. Sprites: img/turrican.png, 32×41 frames (stand 0, jump 1, crouch 2, run 3–16),
// drawn at TUR_SCALE, facing right (mirrored when running left)
const TURRICAN_RE = /turrican/i;
const trackIsTurrican = (t) => !!t && [t.title, t.artist, t.fileName, t.path, t.url].some((x) => typeof x === 'string' && TURRICAN_RE.test(x));
const TUR_SCALE = 2;
const TUR_W = 32;
const TUR_H = 41;
const TUR_FRAMES = 17;
const TUR_RUN = [3, 16]; // first and last run frame
const TUR_JUMP = 1;
const TUR_SPEED = 120; // px per second
const TUR_FPS = 16; // run frames per second
const TUR_JUMP_MS = 650;
const TUR_JUMP_PX = 70;

const turrican = {
  el: null,
  raf: 0,

  // On while the song is playing; off with the next song
  toggle(on) {
    if (on && !this.el) this.start();
    else if (!on && this.el) this.stop();
  },

  start() {
    const w = TUR_W * TUR_SCALE;
    const h = TUR_H * TUR_SCALE;
    const layer = document.createElement('div');
    layer.className = 'turrican';
    const el = document.createElement('div');
    el.className = 'turrican-man';
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.backgroundSize = `${TUR_FRAMES * w}px ${h}px`;
    layer.appendChild(el);
    document.body.appendChild(layer);
    this.el = layer;
    let x = -w;
    let dir = 1;
    let last = performance.now();
    let runT = 0;
    let jumpAt = last + 1500 + Math.random() * 3000;
    let jumpT = -1;
    const frame = (now) => {
      if (this.el !== layer) return;
      const dt = Math.min(now - last, 100);
      last = now;
      x += (dir * TUR_SPEED * dt) / 1000;
      // turns round once it is out past an edge
      if (dir > 0 && x > innerWidth) dir = -1;
      else if (dir < 0 && x < -w) dir = 1;
      if (jumpT < 0 && now >= jumpAt) jumpT = 0;
      let lift = 0;
      let f;
      if (jumpT >= 0) {
        jumpT += dt;
        const p = jumpT / TUR_JUMP_MS;
        lift = 4 * TUR_JUMP_PX * p * (1 - p); // a parabola up and down
        f = TUR_JUMP;
        if (p >= 1) {
          jumpT = -1;
          lift = 0;
          jumpAt = now + 2000 + Math.random() * 4000;
        }
      } else {
        runT += dt;
        f = TUR_RUN[0] + (Math.floor((runT * TUR_FPS) / 1000) % (TUR_RUN[1] - TUR_RUN[0] + 1));
      }
      // standing on the player bar's top line (or the window's bottom edge when it is hidden)
      const ground = eggGround(h);
      el.style.backgroundPosition = `${-f * w}px 0`;
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(ground - h - lift)}px)${dir < 0 ? ' scaleX(-1)' : ''}`;
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  },

  stop() {
    cancelAnimationFrame(this.raf);
    this.el.remove();
    this.el = null;
  }
};

// Easter egg (24–26 December by the device's own date, every year): a string of lights hangs
// from the player bar's top line, snow falls for a minute and melts on that line, and a small
// "Merry Christmas" note stands at its right end for a few seconds (again at each start). A click
// on a bulb brings the note and some snow back; the note's × puts it all away until next Christmas (settings.xmasOff,
// the year). Only the bulbs and the note take clicks; none of it is in the mini player or the
// thin bar. For a look on other days: ?xmas in the address (web) or modmeloXmas() in the console
// (modmeloXmas(false): off, modmeloXmas(null): by the date again)
const XMAS_GAP = 46; // px between the bulbs
const XMAS_DIP = 5; // px the wire sags between its hooks
const XMAS_SNOW_MS = 60000; // the first snowfall
const XMAS_MORE_MS = 20000; // more after a click on a bulb
const XMAS_NOTE_MS = 12000;
const XMAS_COLORS = ['var(--accent)', '#ffcf3f', '#ff4d5e', '#2fd58f'];
const isXmasDay = (d) => d.getMonth() === 11 && d.getDate() >= 24 && d.getDate() <= 26;
const XMAS_TREE = '<svg class="xmas-tree" viewBox="0 0 20 22" aria-hidden="true">' +
  '<path fill="#2fb36f" d="M10 3 15 9.5h-2.6L17 15h-3l4 4.5H2l4-4.5H3l4.6-5.5H5z"/>' +
  '<rect x="8.6" y="19.5" width="2.8" height="2.5" fill="#9a6a3c"/>' +
  '<path fill="#ffcf3f" d="m10 .2.9 1.9 2 .2-1.5 1.3.5 2-1.9-1.1-1.9 1.1.5-2L7.1 2.3l2-.2z"/>' +
  '<circle cx="8" cy="12" r="1.1" fill="#ff4d5e"/><circle cx="12.4" cy="16" r="1.1" fill="#ffcf3f"/>' +
  '<circle cx="11.6" cy="8.6" r="1" fill="var(--accent)"/><circle cx="6.6" cy="17" r="1" fill="var(--accent)"/></svg>';

const xmas = {
  forced: null, // true / false from ?xmas or modmeloXmas(); null: by the date
  el: null,
  lights: null,
  note: null,
  canvas: null,
  flakes: [],
  snowUntil: 0,
  raf: 0,
  noteTimer: 0,
  width: 0,
  ro: null,

  init() {
    try {
      if (new URL(location.href).searchParams.has('xmas')) this.forced = true;
    } catch {
      /* no address to read */
    }
    window.modmeloXmas = (on = true) => {
      this.forced = on === null ? null : !!on;
      this.check();
      return this.forced === null ? 'by date' : this.forced;
    };
    this.check();
    setInterval(() => this.check(), 10 * 60000); // into Christmas over midnight, and out of it
  },

  wanted() {
    if (this.forced !== null) return this.forced;
    const d = new Date();
    return isXmasDay(d) && state.settings.xmasOff !== d.getFullYear();
  },

  check() {
    try {
      const on = this.wanted();
      if (on && !this.el) this.start();
      else if (!on && this.el) this.stop();
    } catch (err) {
      console.warn('xmas', err); // a decoration: never in the way of the music
    }
  },

  start() {
    const el = document.createElement('div');
    el.className = 'xmas';
    el.innerHTML = '<canvas class="xmas-snow"></canvas><svg class="xmas-lights" aria-hidden="true"></svg>' +
      `<div class="xmas-note" role="status">${XMAS_TREE}<span data-i18n="xmas.greeting">${esc(T('xmas.greeting'))}</span>` +
      `<button class="icon-btn xmas-x" type="button" data-i18n-title="xmas.dismiss" title="${esc(T('xmas.dismiss'))}" aria-label="${esc(T('xmas.dismiss'))}"><svg><use href="#i-x"/></svg></button></div>`;
    document.body.appendChild(el);
    this.el = el;
    this.lights = el.querySelector('.xmas-lights');
    this.note = el.querySelector('.xmas-note');
    this.canvas = el.querySelector('.xmas-snow');
    this.width = 0;
    this.lights.addEventListener('click', (e) => {
      const b = e.target instanceof Element && e.target.closest('.xmas-bulb');
      if (!b) return;
      b.classList.remove('pop');
      void b.getBoundingClientRect(); // the bounce again on the next click
      b.classList.add('pop');
      this.showNote();
      this.snow(XMAS_MORE_MS);
    });
    el.querySelector('.xmas-x').addEventListener('click', () => this.dismiss());
    this.place = this.place.bind(this);
    window.addEventListener('resize', this.place);
    const player = $('.player');
    if (player && window.ResizeObserver) {
      this.ro = new ResizeObserver(this.place);
      this.ro.observe(player);
    }
    this.place();
    this.showNote();
    this.snow(XMAS_SNOW_MS);
  },

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearTimeout(this.noteTimer);
    window.removeEventListener('resize', this.place);
    if (this.ro) this.ro.disconnect();
    this.ro = null;
    this.el.remove();
    this.el = this.lights = this.note = this.canvas = null;
    this.flakes = [];
    this.snowUntil = 0;
  },

  // Until next Christmas (on other days a forced look only goes off)
  dismiss() {
    const d = new Date();
    if (isXmasDay(d)) {
      state.settings.xmasOff = d.getFullYear();
      scheduleSave();
      this.forced = null;
    } else this.forced = false;
    this.stop();
  },

  // The player bar's place, or null when it is not to be seen (the Amiga desktop has none)
  bar() {
    const player = $('.player');
    if (!player || !player.offsetParent || document.documentElement.classList.contains('amiga-desk')) return null;
    const r = player.getBoundingClientRect();
    return r.width > 0 && r.top > 40 ? r : null;
  },

  // The lights along the bar's top line, the note over its right end
  place() {
    if (!this.el) return;
    const r = this.bar();
    this.lights.style.display = r ? '' : 'none';
    if (r) {
      const w = Math.round(r.width);
      // Inside the bar's top edge, over its padding; where the position bar runs along that edge
      // (the phone layout) the lights hang just above it instead, and take no clicks there
      const seek = $('#seekBar');
      const sr = seek && seek.offsetParent ? seek.getBoundingClientRect() : null;
      const tight = !!sr && sr.top - r.top < XMAS_DIP + 16;
      this.el.classList.toggle('tight', tight);
      const top = tight ? r.top - XMAS_DIP - 13 : r.top;
      this.lights.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(top)}px)`;
      if (w !== this.width) this.drawLights(w);
      this.note.style.right = `${Math.round(innerWidth - r.right + 14)}px`;
      this.note.style.bottom = `${Math.round(innerHeight - top + (tight ? 6 : 10))}px`;
    } else {
      this.note.style.right = '14px';
      this.note.style.bottom = '14px';
    }
  },

  drawLights(w) {
    this.width = w;
    const n = Math.max(1, Math.round(w / XMAS_GAP));
    const g = w / n;
    let wire = 'M0 0';
    let bulbs = '';
    for (let i = 0; i < n; i++) {
      const x0 = i * g;
      const cx = x0 + g / 2;
      wire += `Q${cx.toFixed(1)} ${2 * XMAS_DIP} ${(x0 + g).toFixed(1)} 0`;
      const c = XMAS_COLORS[i % XMAS_COLORS.length];
      const y = XMAS_DIP;
      bulbs += `<g class="xmas-bulb" style="--c:${c};--d:${((i * 0.37) % 1.9).toFixed(2)}s;transform-origin:${cx.toFixed(1)}px ${y}px">` +
        `<circle class="xmas-hit" cx="${cx.toFixed(1)}" cy="${y + 5}" r="7"/>` +
        `<circle class="xmas-glow" cx="${cx.toFixed(1)}" cy="${y + 5.5}" r="6.5"/>` +
        `<rect class="xmas-cap" x="${(cx - 1.6).toFixed(1)}" y="${y - 0.5}" width="3.2" height="2.6" rx=".6"/>` +
        `<ellipse class="xmas-glass" cx="${cx.toFixed(1)}" cy="${y + 5.2}" rx="2.9" ry="3.8"/></g>`;
    }
    this.lights.style.width = `${w}px`; // not the icons' 18 px
    this.lights.style.height = `${XMAS_DIP + 16}px`;
    this.lights.setAttribute('viewBox', `0 0 ${w} ${XMAS_DIP + 16}`);
    this.lights.innerHTML = `<path class="xmas-wire" d="${wire}"/>${bulbs}`;
  },

  showNote() {
    this.note.classList.add('show');
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.note && this.note.classList.remove('show'), XMAS_NOTE_MS);
  },

  // Snow over the window for ms more: it lands on the player bar's top line and melts there
  snow(ms) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.snowUntil = Math.max(this.snowUntil, performance.now() + ms);
    this.el.classList.add('twinkle');
    if (this.raf) return;
    const cv = this.canvas;
    const ctx = cv.getContext('2d');
    // white flakes on a dark theme, icy blue ones on a light one
    const bg = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g) || [0, 0, 0];
    const light = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2] > 140;
    const rgb = light ? '120, 160, 210' : '255, 255, 255';
    let last = performance.now();
    let w = 0;
    let h = 0;
    const frame = (now) => {
      if (!this.el) return;
      const dt = Math.min(now - last, 100) / 1000;
      last = now;
      const dpr = window.devicePixelRatio || 1;
      if (w !== innerWidth || h !== innerHeight) {
        w = innerWidth;
        h = innerHeight;
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const r = this.bar();
      const want = Math.round(Math.min(110, Math.max(25, (w * h) / 11000)));
      if (now < this.snowUntil && this.flakes.length < want && Math.random() < dt * want * 0.35) {
        const s = 0.8 + Math.random() * 1.8;
        this.flakes.push({ x: Math.random() * w, y: -4, s, vy: 14 + s * 16 + Math.random() * 10, ph: Math.random() * 6.3, sw: 8 + Math.random() * 18, x0: 0, melt: 0 });
      }
      const live = [];
      for (const f of this.flakes) {
        if (f.melt) {
          f.melt -= dt;
          if (f.melt <= 0) continue;
        } else {
          f.y += f.vy * dt;
          f.ph += dt * 1.3;
          const x = f.x + Math.sin(f.ph) * f.sw * 0.3;
          const ground = r && x >= r.left && x <= r.right ? r.top - f.s * 0.6 : h + 8;
          if (f.y >= ground) {
            if (ground > h) continue;
            f.y = ground;
            f.melt = 2.5 + Math.random() * 2; // seconds on the line
          }
        }
        const x = f.x + Math.sin(f.ph) * f.sw * 0.3;
        ctx.globalAlpha = f.melt ? Math.min(1, f.melt / 2) * 0.85 : 0.85;
        ctx.fillStyle = `rgb(${rgb})`;
        ctx.beginPath();
        ctx.arc(x, f.y, f.s, 0, 6.2832);
        ctx.fill();
        live.push(f);
      }
      this.flakes = live;
      if (!live.length && now >= this.snowUntil) {
        ctx.clearRect(0, 0, w, h);
        this.raf = 0;
        this.el.classList.remove('twinkle');
        return;
      }
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }
};

// The Plugins page's tabs: built-in plugins and external ones (extplugins.js)
function bindPlugTabs() {
  const pick = (tab) => {
    $$('#plugTabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.plug === tab));
    $$('#view-plugins .plug-page').forEach((p) => p.classList.toggle('active', p.dataset.plug === tab));
    $$('#view-plugins .plug-sub').forEach((p) => p.classList.toggle('hidden', p.dataset.plug !== tab));
  };
  pick(state.settings.plugTab === 'external' ? 'external' : 'builtin');
  $$('#plugTabs .tab').forEach((t) => t.addEventListener('click', () => {
    setSetting('plugTab', t.dataset.plug);
    pick(t.dataset.plug);
    if (t.dataset.plug === 'external') extPlugins.shown();
  }));
}

// Android Back (MainActivity.java asks window.modmeloBack): one step back inside the app —
// a plugin overlay, a dialog, a popup or menu (whatever Escape closes), the search, then the
// views visited before. With nothing left, a first Back shows a hint and a second one within
// 2 s sends the app to the background ('handled' | 'hint' | 'minimize').
const backNav = { stack: [], going: false, hintAt: 0 };

// whether Escape changed something on the page (a popup or menu closed)
function backByEscape() {
  const seen = new Map();
  const mo = new MutationObserver(() => {});
  mo.observe(document.body, { attributes: true, attributeOldValue: true, childList: true, subtree: true, attributeFilter: ['class', 'open', 'hidden', 'style'] });
  const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
  const recs = mo.takeRecords();
  mo.disconnect();
  for (const r of recs) {
    if (r.type === 'childList') {
      if (r.removedNodes.length) return true;
      continue;
    }
    const k = r.target;
    if (!seen.has(k)) seen.set(k, new Map());
    const m = seen.get(k);
    if (!m.has(r.attributeName)) m.set(r.attributeName, r.oldValue);
  }
  for (const [el, m] of seen) for (const [a, old] of m) if (el.getAttribute(a) !== old) return true;
  return false;
}

// Home (Android top bar): close what is open over the page and go to Now playing; Back
// from there leaves the app (twice), as from the first screen
function goHome() {
  document.querySelectorAll('.ext-overlay .x').forEach((x) => x.click());
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  for (let i = 0; i < 5 && backByEscape(); i++);
  backNav.going = true;
  try {
    showView(simpleMode.on ? 'home' : 'now');
  } finally {
    backNav.going = false;
  }
  backNav.stack = [];
}

window.modmeloBack = () => {
  try {
    const ov = [...document.querySelectorAll('.ext-overlay')].pop();
    if (ov) {
      ov.querySelector('.x').click();
      return 'handled';
    }
    const dlg = [...document.querySelectorAll('dialog[open]')].pop();
    if (dlg) {
      const ev = new Event('cancel', { cancelable: true });
      if (dlg.dispatchEvent(ev)) dlg.close();
      return 'handled';
    }
    if (backByEscape()) return 'handled';
    const search = $('#searchInput');
    if (state.filter || (search && search.value)) {
      search.value = '';
      state.filter = '';
      search.blur();
      searchBox.sync();
      renderPlaylist();
      return 'handled';
    }
    while (backNav.stack.length) {
      const v = backNav.stack.pop();
      if (v !== state.view && VIEW_TITLES[v]) {
        backNav.going = true;
        try {
          showView(v);
        } finally {
          backNav.going = false;
        }
        return 'handled';
      }
    }
  } catch (e) {
    console.warn('back', e);
  }
  const now = Date.now();
  if (now - backNav.hintAt < 2000) {
    backNav.hintAt = 0;
    return 'minimize';
  }
  backNav.hintAt = now;
  toast(T('app.backAgain'));
  return 'hint';
};

// The search in the top bar: a magnifier, which a click or Ctrl/Cmd+F opens into the field. It
// closes when it is left empty; with a word in it it stays, as the playlist is filtered by it.
const searchBox = {
  show(on) {
    $('#searchBox').classList.toggle('open', on);
    $('#btnSearch').classList.toggle('open', on);
    $('#btnSearch').setAttribute('aria-expanded', String(on));
  },

  open() {
    this.show(true);
    $('#searchInput').focus();
    $('#searchInput').select();
  },

  sync() {
    const input = $('#searchInput');
    this.show(!!input.value || document.activeElement === input);
  }
};

function showView(view) {
  if (!VIEW_TITLES[view]) return;
  view = simpleMode.view(view);
  if (!backNav.going && state.view !== view) {
    backNav.stack.push(state.view);
    if (backNav.stack.length > 30) backNav.stack.shift();
  }
  state.view = view;
  tracker.post('posRate', { val: trackerPosRate() });
  $$('.nav-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === simpleMode.navOf(view)));
  document.body.dataset.screen = view;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  $('#viewTitle').textContent = T(simpleMode.title(state.view));
  $('#btnVizPanels').classList.toggle('hidden', view !== 'analyzer');
  if (vizFull.el && !vizFull.el.closest(`#view-${view}`)) vizFull.exit(); // its screen went
  extPlugins.syncPanels(); // a plugin's page in a panel runs only while the panel is seen
  if (view === 'analyzer') vizTools.pokeAll(); // its buttons show for a moment
  if (view === 'now') vizTools.poke($('#nowViz'));
  $('#app').classList.remove('drawer-open');
  if (view === 'archives') archivesView.show();
  if (view === 'radio') {
    sortRadios();
    renderRadioView();
    refreshRadios();
  }
  if (view === 'home') {
    simpleMode.renderRadios();
    refreshRadios();
  }
  if (view === 'now') renderNow();
  if (view === 'pattern') patternView.show();
  if (view === 'playlist') restorePlaylistScroll();
  if (view === 'stats') statsView.show();
  if (view === 'plugins') {
    FX.show();
    if (state.settings.plugTab === 'external') extPlugins.shown();
  }
  vizStart();
  scheduleSave();
}

function applyLayout() {
  const app = $('#app');
  const w = window.innerWidth;
  const pref = state.settings.sidebar;
  const drawer = w < 520;
  const rail = !drawer && (pref === 'rail' || (pref === 'auto' && w < (simpleMode.on ? 680 : 900)));
  app.classList.toggle('drawer', drawer);
  app.classList.toggle('rail', rail);
  if (!drawer) app.classList.remove('drawer-open');
}

function toggleSidebar() {
  const app = $('#app');
  if (app.classList.contains('drawer')) {
    app.classList.toggle('drawer-open');
    return;
  }
  state.settings.sidebar = app.classList.contains('rail') ? 'full' : 'rail';
  applyLayout();
  scheduleSave();
}

const TEXT_SIZES = [0.9, 1, 1.15, 1.3];
const textSize = () => (TEXT_SIZES.includes(state.settings.textSize) ? state.settings.textSize : 1);

function applySettings() {
  if ($('.col-split')) colSplits.apply(); // widths that came with synced settings
  const s = state.settings;
  const body = document.body;
  for (const c of [...body.classList]) if (c.startsWith('accent-') || c.startsWith('density-')) body.classList.remove(c);
  if (s.accent !== 'blue') body.classList.add(`accent-${s.accent}`);
  body.classList.add(`density-${s.density}`);
  document.documentElement.style.setProperty('--fs', textSize());
  $$('#textSizeSeg button').forEach((b) => {
    const on = Number(b.dataset.size) === textSize();
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  body.classList.toggle('no-bar-vu', !s.barVu);
  simpleMode.apply();
  $('#npTech').classList.toggle('hidden', !s.techOpen);
  $('#npTechMore').classList.toggle('open', !!s.techOpen);
  $('#npTechMore').setAttribute('aria-expanded', String(!!s.techOpen));
  body.classList.toggle('no-mini-viz', s.miniVizOn === false);
  for (const h of vizHosts) h.apply();
  if (vizFull.el) vizFull.overlay();
  for (const f of vizWins) f.overlay();
  $$('.swatch').forEach((b) => b.classList.toggle('active', b.dataset.accent === s.accent));
  $$('#densitySeg button').forEach((b) => b.classList.toggle('active', b.dataset.density === s.density));
  $('#pvCompact').checked = !!s.pvCompact;
  $$('#pvLiveCh button').forEach((b) => b.classList.toggle('active', Number(b.dataset.ch) === s.pvLiveCh));
  $$('#pvScrollSeg button').forEach((b) => {
    const on = b.dataset.scroll === s.pvScroll;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  $('#setFade').checked = s.fade;
  $$('#stereoSeg button').forEach((b) => b.classList.toggle('active', Number(b.dataset.stereo) === s.modStereo));
  $('#modEngineSelect').value = engineForFormat('mod');
  $$('#chipLenSeg button').forEach((b) => b.classList.toggle('active', Number(b.dataset.len) === s.chipLength));
  $('#setAutoSub').checked = s.autoSubsong;
  $('#setArAutoNext').checked = s.arAutoNext !== false;
  $('#setArPerPage').value = String(AR_PER_PAGE.includes(s.arPerPage) ? s.arPerPage : 0);
  $('#setInstDetect').checked = !!s.instDetect;
  $('#setBarVu').checked = s.barVu;
  $('#setMiniViz').checked = s.miniVizOn !== false;
  $('#setVizTitle').value = s.vizTitle === 'scroll' ? 'scroll' : 'fit';
  $('#setSmooth').checked = s.smoothAnim;
  $('#setSpecSpeed').value = String(s.specSpeed);
  vizApplySpeed();
  vizPanels.apply();
  viz.accent = getComputedStyle(body).getPropertyValue('--accent').trim() || '#2f7bff';
  viz.specPeak = null;
  applyLayout();
  vizStart();
}

function setSetting(key, value) {
  state.settings[key] = value;
  applySettings();
  renderSignalPath();
  scheduleSave();
}

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------
let appInfo = null;

const ABOUT_BARS = [8, 34, 22, 18, 14, 6, 12, 26, 26, 22, 38, 8, 30, 18, 10, 8, 16, 30, 30, 26, 10, 30, 14, 6, 10, 14, 22, 8, 34, 28, 26, 10, 18, 10, 12, 18, 26];
function renderAboutWave() {
  const wave = $('#aboutWave');
  if (!wave || wave.childElementCount) return;
  wave.innerHTML = ABOUT_BARS.map((h, i) => `<i style="height:${h}px;animation-delay:-${((i * 0.37) % 1.6).toFixed(2)}s"></i>`).join('');
}

function renderAbout() {
  renderAboutWave();
  if (!appInfo) return;
  const i = appInfo;
  $('#aboutInfo').textContent = i.electron
    ? T('about.info', { version: i.version, electron: i.electron, chrome: i.chrome, platform: i.platform, arch: i.arch, data: i.userData })
    : `${i.version ? `v${i.version}\n` : ''}${i.platform} ${i.arch}`.trim();
}

// ---------------------------------------------------------------------------
// New versions. Each build's api.update finds and fetches them (desktop: tauri-api.js and
// src-tauri/src/update.rs; Android: android-api.js and Updater.java; web: web-api.js, a newer
// player on the server); here: when to look, download and put the new version in place.
//   kind  auto    downloads and installs (desktop: on Restart or at the next start; Android:
//                 once nothing plays and the app is in the background)
//         reload  the web player: loads again once nothing plays and the tab is hidden
//         manual  only says that a new version is out (portable Windows program)
//         store   the Mac App Store updates it; dev: a debug build. No checks.
// ---------------------------------------------------------------------------
const UPDATE_EVERY = 6 * 3600 * 1000;
const updater = {
  kind: '',
  state: 'idle', // idle | checking | latest | available | downloading | ready | installed | error
  info: null,
  progress: 0,
  error: '',
  noteClosed: '',
  applying: false,
  needsTap: false,
  rcShown: false, // the switch for release candidates: seven clicks on the version
  rcClicks: 0,

  async init() {
    const u = api.update;
    this.kind = u ? await u.kind().catch(() => '') : '';
    $('#updCheck').addEventListener('click', () => this.check(true));
    $('#updApply').addEventListener('click', () => this.apply());
    $('#updNoteApply').addEventListener('click', () => this.apply());
    $('#updNoteClose').addEventListener('click', () => {
      this.noteClosed = this.state + (this.info ? this.info.version : '');
      this.render();
    });
    $('#updAuto').addEventListener('change', (e) => {
      setSetting('autoUpdate', e.target.checked);
      if (e.target.checked && this.state === 'available' && this.kind !== 'manual') this.download();
      else this.whenIdle();
    });
    let last = 0;
    $('#aboutInfo').addEventListener('click', () => {
      const now = Date.now();
      this.rcClicks = now - last < 1500 ? this.rcClicks + 1 : 1;
      last = now;
      if (this.rcClicks < 7 || this.rcShown || !(api.update && api.update.candidates) || this.kind !== 'auto') return;
      this.rcShown = true;
      getSelection().removeAllRanges(); // quick clicks select the text
      this.render();
      $('#updRcRow').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    $('#updRc').addEventListener('change', (e) => {
      setSetting('updateRc', e.target.checked);
      this.rcShown = true;
      this.recheck();
    });
    if (u && u.onStatus) {
      u.onStatus((st, msg) => {
        this.applying = false;
        // Android wants its install screen, which an app out of sight cannot show: the note
        // waits for a tap instead of trying again in the background
        if (st === 'confirm' && document.hidden) this.needsTap = true;
        if (st === 'failed') {
          this.error = msg || '';
          toast(T('upd.failed', { error: msg || '' }), 'error');
        }
        this.render();
      });
    }
    // Android and the web: the moment nothing plays and no one looks
    document.addEventListener('visibilitychange', () => this.whenIdle());
    this.render();
    if (!['auto', 'reload', 'manual'].includes(this.kind)) return;
    setTimeout(() => this.check(false), 15000);
    setInterval(() => this.check(false), UPDATE_EVERY);
  },

  playing: () => !media.paused && !media.ended,

  // Release candidates on or off: look again. A candidate not installed yet is dropped when they
  // are off; a download under way is looked at once it is done (download)
  async recheck() {
    if (['checking', 'downloading'].includes(this.state) || this.applying || this.state === 'installed') return;
    if (this.state === 'ready' && (state.settings.updateRc || !this.unwanted())) return;
    if (api.update.discard) await api.update.discard().catch(() => {});
    this.state = 'idle';
    this.info = null;
    await this.check(false);
  },
  unwanted() {
    return !state.settings.updateRc && !!this.info && /-/.test(this.info.version);
  },

  async check(byHand) {
    if (!['auto', 'reload', 'manual'].includes(this.kind)) return;
    if (['checking', 'downloading'].includes(this.state) || this.applying) return;
    if (['ready', 'installed'].includes(this.state)) {
      if (byHand) this.render();
      return;
    }
    this.state = 'checking';
    this.error = '';
    this.render();
    try {
      const rc = !!state.settings.updateRc;
      const info = await api.update.check(rc);
      // switched meanwhile: what was found is of the other kind
      if (rc !== !!state.settings.updateRc) {
        this.state = 'idle';
        return this.recheck();
      }
      if (!info) {
        this.state = 'latest';
        this.render();
        return;
      }
      this.info = info;
      this.state = 'available';
      this.render();
      if (this.kind !== 'manual' && (state.settings.autoUpdate || byHand)) await this.download();
    } catch (e) {
      this.state = 'error';
      this.error = String((e && e.message) || e || '');
      this.render();
      if (byHand) toast(T('upd.checkFailed'), 'error');
    }
  },

  async download() {
    if (this.state === 'downloading') return;
    this.state = 'downloading';
    this.progress = 0;
    this.render();
    try {
      const r = await api.update.download((done, total) => {
        this.progress = total > 0 ? Math.min(1, done / total) : 0;
        this.renderProgress();
      }, !!state.settings.updateRc);
      this.state = r === 'none' ? 'latest' : r === 'installed' ? 'installed' : 'ready';
      if (this.state === 'ready' && this.unwanted()) return this.recheck();
      this.render();
      this.whenIdle();
    } catch (e) {
      this.state = 'error';
      this.error = String((e && e.message) || e || '');
      this.render();
    }
  },

  // Android and the web put the new version in place by themselves once nothing plays and
  // the app is out of sight; the desktop app waits for Restart (or the next start)
  whenIdle() {
    if (this.state !== 'ready' || this.applying || !state.settings.autoUpdate) return;
    if (!['reload', 'auto'].includes(this.kind) || !api.update.whenIdle) return;
    if (this.playing() || !document.hidden || this.needsTap) return;
    this.apply();
  },

  async apply() {
    if (!['ready', 'installed'].includes(this.state) && !(this.kind === 'manual' && this.info)) return;
    if (this.kind === 'manual') {
      if (api.openExternal) api.openExternal('https://sampl.cz/modmelo/');
      return;
    }
    this.applying = true;
    this.render();
    try {
      await api.update.apply(this.info && this.info.version);
      // Android: the system installer takes it from here (and ends the app); the rest
      // restart or load again before this line matters
    } catch (e) {
      this.applying = false;
      this.error = String((e && e.message) || e || '');
      toast(T('upd.failed', { error: this.error }), 'error');
      this.render();
    }
  },

  // The label of the button that puts the new version in place
  applyLabel() {
    if (this.kind === 'manual') return T('upd.download');
    if (this.kind === 'reload') return T('upd.reload');
    if (api.update && api.update.whenIdle) return T('upd.install');
    return T('upd.restart');
  },

  text() {
    const v = this.info ? this.info.version : '';
    switch (this.state) {
      case 'checking':
        return T('upd.checking');
      case 'latest':
        return T('upd.latest');
      case 'available':
        return this.kind === 'manual' ? T('upd.availableManual', { version: v }) : T('upd.available', { version: v });
      case 'downloading':
        return T('upd.downloading', { version: v, pct: Math.round(this.progress * 100) });
      case 'ready':
        if (this.kind === 'reload') return T('upd.available', { version: v });
        return this.applying ? T('upd.installing', { version: v }) : T('upd.ready', { version: v });
      case 'installed':
        return T('upd.installed', { version: v });
      case 'error':
        return T('upd.error');
      default:
        return '';
    }
  },

  renderProgress() {
    const box = $('#updBarProgress');
    box.classList.toggle('hidden', this.state !== 'downloading');
    $('#updProgress').style.width = `${Math.round(this.progress * 100)}%`;
    $('#updState').textContent = this.text();
  },

  render() {
    const k = this.kind;
    const on = ['auto', 'reload', 'manual'].includes(k);
    $('#aboutUpd').classList.toggle('hidden', !on && k !== 'store');
    $('#updCheck').classList.toggle('hidden', !on);
    $('#updCheck').disabled = ['checking', 'downloading'].includes(this.state) || this.applying;
    $('#updAutoRow').classList.toggle('hidden', !on || k === 'manual');
    $('#updAuto').checked = !!state.settings.autoUpdate;
    $('#updRcRow').classList.toggle('hidden', k !== 'auto' || !(api.update && api.update.candidates) || !(this.rcShown || state.settings.updateRc));
    $('#updRc').checked = !!state.settings.updateRc;
    $('#updAutoLabel').textContent = T(k === 'reload' ? 'upd.autoWeb' : 'upd.auto');
    this.renderProgress();
    if (k === 'store') $('#updState').textContent = T({ android: 'upd.play', ios: 'upd.appstore' }[api.platform] || 'upd.store');
    if (this.state === 'error' && this.error) $('#updState').title = this.error;
    else $('#updState').removeAttribute('title');
    const canApply = ['ready', 'installed'].includes(this.state) || (k === 'manual' && this.state === 'available');
    const apply = $('#updApply');
    apply.classList.toggle('hidden', !canApply);
    apply.textContent = this.applyLabel();
    apply.disabled = this.applying;
    // the note over the player: a version to put in place (until closed)
    const note = $('#updNote');
    const key = this.state + (this.info ? this.info.version : '');
    const show = canApply && this.noteClosed !== key;
    note.classList.toggle('hidden', !show);
    if (show) {
      $('#updNoteText').textContent = this.text();
      const b = $('#updNoteApply');
      b.textContent = this.applyLabel();
      b.disabled = this.applying;
    }
  }
};

function fillLanguageSelect() {
  const sel = $('#setLang');
  sel.innerHTML = I18N.languages.map(([code, name]) => `<option value="${code}">${esc(name)}</option>`).join('');
  sel.value = I18N.lang;
}

const MAIN_STRING_KEYS = ['dlg.addFiles', 'dlg.addFolder', 'dlg.exportFolder', 'dlg.importData', 'dlg.allowFolder', 'dlg.syncFolder', 'dlg.dataFolder', 'flt.all', 'flt.modules', 'flt.chip', 'flt.cd', 'flt.any', 'cue.track'];

// Re-render everything that was built from translated strings
function applyLanguage() {
  I18N.setLang(state.settings.lang);
  vizPop.relabel();
  for (const h of vizHosts) h.apply(); // their buttons' titles and menus in the new language
  if (vizFullMenu.open) vizFullMenu.render();
  if (orbit.on) orbit.words();
  updater.render();
  $('#setLang').value = I18N.lang;
  $('#viewTitle').textContent = T(simpleMode.title(state.view));
  $('#seekBar').setAttribute('aria-label', T('player.position'));
  $('#volumeBar').setAttribute('aria-label', T('sp.volume'));
  renderVisTypes();
  renderPlaylist();
  updateNowPlaying();
  updateTime();
  renderRadioView();
  if (archivesView.list) {
    archivesView.renderBar();
    archivesView.renderEntries();
  }
  applyWindowState({ mini: state.mini, alwaysOnTop: state.alwaysOnTop });
  if (state.view === 'pattern') {
    patternView.metaKey = null;
    patternView.show();
  }
  if (exportPop.open) exportPop.render();
  mixerView.label();
  if (mixerView.visible()) mixerView.render();
  palPop.refresh();
  if (state.view === 'stats') statsView.render();
  if ($('.col-split')) colSplits.apply(); // the handles' tooltip
  renderAbout();
  FX.refresh();
  api.setStrings(Object.fromEntries(MAIN_STRING_KEYS.map((k) => [k, T(k)])));
}

function applyWindowState(s) {
  state.mini = !!s.mini;
  state.strip = !!s.strip;
  state.alwaysOnTop = !!s.alwaysOnTop;
  document.body.classList.toggle('mini', state.mini);
  document.body.classList.toggle('strip', state.strip);
  if (amigaMode.on) amigaMode.show(); // no desktop in the mini player and the thin bar
  $('#btnPin').classList.toggle('on', state.alwaysOnTop);
  $('#wbPin').classList.toggle('on', state.alwaysOnTop);
  $('#setOnTop').checked = state.alwaysOnTop;
  $('#btnMini').title = T(state.mini ? 'tip.bigWindow' : 'tip.mini');
  // a plugin's page runs only in the panels on the screen (the mini player's or the full window's)
  if (typeof extPlugins !== 'undefined') extPlugins.syncPanels();
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
async function addFiles() {
  addTracks(await api.openFiles());
}

async function addFolder() {
  addTracks(await api.openFolder());
}

function openUrlDialog() {
  $('#urlInput').value = '';
  $('#urlName').value = '';
  $('#urlDialog').showModal();
  $('#urlInput').focus();
}

function runAction(a) {
  if (a === 'addFiles') addFiles();
  else if (a === 'addFolder') addFolder();
  else if (a === 'addUrl') openUrlDialog();
  else if (a === 'goRadio') showView('radio');
  else if (a === 'mini') api.setMini(true);
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
function bindEvents() {
  // Navigation & layout
  $$('.nav-item[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  $$('[data-view-link]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.viewLink)));
  $$('[data-action]').forEach((b) => b.addEventListener('click', () => {
    $('#app').classList.remove('drawer-open');
    runAction(b.dataset.action);
  }));
  simpleMode.bind();
  $('#btnSidebar').addEventListener('click', toggleSidebar);
  $('#btnVizPanels').addEventListener('click', () => vizPanels.open());
  vizPanels.bindResize();
  $('#btnHome').addEventListener('click', goHome);
  $('#copyAudioLog').addEventListener('click', () => copyText(audioDiag.text()));
  $('#main').addEventListener('click', () => $('#app').classList.remove('drawer-open'));
  window.addEventListener('resize', applyLayout);
  $('#btnMini').addEventListener('click', () => api.setMini(!state.mini));
  $('#btnMiniExit').addEventListener('click', () => api.setMini(false));
  // The thin bar (desktop): from the mini player, back to it, and its own close button
  $('#btnStrip').classList.toggle('hidden', !api.setStrip);
  document.querySelectorAll('.desktop-only').forEach((el) => el.classList.toggle('hidden', !api.setStrip));
  $('#btnStrip').addEventListener('click', () => api.setStrip && api.setStrip(true));
  $('#btnStripMini').addEventListener('click', () => api.setStrip && api.setStrip(false));
  // no text in it (the views' own labels: L / R, M, ±1 and the like)
  $('#miniVizCanvas').getContext('2d').fillText = () => {};
  titleMarquee.init();
  $('#btnStripClose').addEventListener('click', () => api.closeWindow && api.closeWindow());
  $('#btnPin').addEventListener('click', () => api.setAlwaysOnTop(!state.alwaysOnTop));
  // the mini player's and the thin bar's own title bar
  document.body.classList.toggle('has-winbar', !!api.minimizeWindow);
  $('#wbPin').addEventListener('click', () => api.setAlwaysOnTop(!state.alwaysOnTop));
  $('#wbStrip').addEventListener('click', () => api.setStrip && api.setStrip(true));
  $('#wbMini').addEventListener('click', () => api.setStrip && api.setStrip(false));
  $('#wbFull').addEventListener('click', () => api.setMini(false));
  $('#btnStripTop').addEventListener('click', () => api.setStrip && api.setStrip(true));
  $('#wbMin').addEventListener('click', () => api.minimizeWindow && api.minimizeWindow());
  $('#wbClose').addEventListener('click', () => api.closeWindow && api.closeWindow());
  $('#cover').addEventListener('click', () => showView('now'));
  // A click on Fluke73's picture (wherever it shows) drops a lemming
  document.addEventListener('click', (e) => {
    const art = e.target instanceof Element && e.target.closest('#cover, #npCover, #rArt, .r-thumb');
    if (art && art.style.backgroundImage.includes(FLUKE73_ART)) spawnLemming(e.clientX);
  });
  if (api.platform === 'darwin') {
    $('.topbar').addEventListener('dblclick', (e) => {
      if (e.target === e.currentTarget || e.target.id === 'viewTitle') api.toggleMaximize();
    });
  }
  api.onWindowState(applyWindowState);

  // Search filters the playlist
  const search = $('#searchInput');
  search.addEventListener('input', () => {
    state.filter = search.value;
    if (state.view !== 'playlist') showView('playlist');
    renderPlaylist();
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      search.value = '';
      state.filter = '';
      renderPlaylist();
      search.blur();
      searchBox.sync();
    }
  });
  search.addEventListener('blur', () => searchBox.sync());
  $('#btnSearch').addEventListener('click', () => searchBox.open());
  $('#btnNowFull').addEventListener('click', () => vizFull.now());

  // Player controls
  $('#btnPlay').addEventListener('click', togglePlay);
  $('#btnNext').addEventListener('click', () => next(false));
  $('#btnPrev').addEventListener('click', prev);
  // their tooltips name the song they would play, worked out as the pointer comes
  for (const [id, dir] of [['#btnNext', 1], ['#btnPrev', -1]]) {
    for (const ev of ['mouseenter', 'focus']) $(id).addEventListener(ev, (e) => skipTip(e.currentTarget, dir));
  }
  $('#btnShuffle').addEventListener('click', toggleShuffle);
  $('#btnRepeat').addEventListener('click', cycleRepeat);
  $('#btnMute').addEventListener('click', toggleMute);
  $('#btnFav').addEventListener('click', toggleFavorite);
  enginePop.init();
  palPop.init();
  accessDlg.init();
  if (api.sandboxed) {
    $('#importRow').classList.remove('hidden');
    $('#btnImportData').addEventListener('click', importOldData);
  }
  dataFolder.init();

  const vol = $('#volumeBar');
  vol.addEventListener('input', () => setVolume(vol.value / 100));
  $('.pl-right').addEventListener('wheel', (e) => {
    e.preventDefault();
    setVolume(state.volume + (e.deltaY < 0 ? 0.05 : -0.05));
  }, { passive: false });

  const seek = $('#seekBar');
  seek.addEventListener('input', () => {
    seeking = true;
    setRangeFill(seek);
    if (isFinite(media.duration)) $('#timeCur').textContent = fmtTime((seek.value / 1000) * media.duration);
  });
  seek.addEventListener('change', () => {
    if (isFinite(media.duration)) media.currentTime = (seek.value / 1000) * media.duration;
    seeking = false;
  });

  // Playback events from both engines; events of the inactive one are ignored
  const on = (type, fn) => {
    for (const eng of engines) eng.addEventListener(type, (e) => { if (eng === media) fn(e); });
  };
  on('timeupdate', updateTime);
  on('durationchange', () => {
    updateTime();
    syncMediaSession(); // the song's length for the notification and the car
    const t = currentTrack();
    if (t && t.type === 'local' && isFinite(audio.duration) && Math.abs((t.duration || 0) - audio.duration) > 1) {
      t.duration = audio.duration;
      updateRow(t);
      renderSummary();
      renderNow();
      scheduleSave();
    }
  });
  const onPlayState = () => {
    updatePlayButton();
    refreshPlayingRow();
    $('#radioLiveDot').classList.toggle('hidden', !playingRadio() || media.paused);
    if (state.view === 'radio' || state.view === 'home') renderRadioView();
    if (!media.paused) {
      vizAttach();
      if (viz.ctx && viz.ctx.state === 'suspended') viz.ctx.resume();
    }
    vizStart();
  };
  on('play', onPlayState);
  on('pause', onPlayState);
  on('pause', saveRadioListen);
  on('pause', () => (callPause.pauseAt = Date.now()));
  on('playing', () => {
    setLoading(false);
    skipping = null;
    streamPlaying();
    vizAttach();
    if (state.view === 'pattern') patternView.show(); // live analysis of ordinary audio
  });
  on('waiting', () => setLoading(true));
  on('canplay', () => setLoading(false));
  on('ended', onEnded);
  on('looped', syncMediaSession); // the position of the notification and the car
  on('position', () => {
    patternView.onPosition();
    modVoices.onPosition();
  });
  for (const el of new Set([audio, streamAudio])) el.addEventListener('error', () => {
    if (media !== el || !el.getAttribute('src') || hls) return;
    if (streamLost()) return; // a stream that played: its connection dropped
    // A stream that fails gets one more try, without CORS unless it goes through the app's own proxy
    const t = currentTrack();
    if (!streamRetried && isStreamSource()) {
      loadSource(currentStation ? currentStation.url : t.src, true, { cors: false });
      return;
    }
    handlePlaybackError();
  });
  for (const eng of [tracker, chip, cue]) {
    eng.addEventListener('error', () => {
      if (media === eng) handlePlaybackError(eng.error && eng.error.message);
    });
  }
  chip.addEventListener('subsong', () => {
    if (media !== chip) return;
    const t = currentTrack();
    if (t && chip.meta) applyChipMeta(t, chip.meta);
    updateTime();
    updateNowPlaying();
  });

  // Playlist interactions
  const body = $('#playlistBody');
  body.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.row');
    if (row && !e.target.closest('button')) playTrack(row.dataset.id);
  });
  body.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      e.stopPropagation();
      removeTracks(state.selected.has(rm.dataset.remove) && state.selected.size > 1 ? [...state.selected] : [rm.dataset.remove]);
      return;
    }
    const row = e.target.closest('.row');
    if (!row) return;
    if (e.target.closest('.r-chk')) {
      selectRow(row.dataset.id, { metaKey: true });
      return;
    }
    selectRow(row.dataset.id, e);
  });
  body.addEventListener('contextmenu', (e) => {
    if (drag) {
      e.preventDefault(); // a long press on a touch screen starts a move, not the menu
      return;
    }
    // the song menu (songMenu) handles the rest, with Show the file for a file of this computer
  });
  $('#listWrap').addEventListener('scroll', () => {
    if (playlistShown()) playlistScroll = $('#listWrap').scrollTop;
  }, { passive: true });
  $('#listWrap').addEventListener('click', (e) => {
    if (e.target === e.currentTarget && !state.selecting) {
      state.selected.clear();
      renderSelection();
    }
  });

  // Reorder by dragging a song (pointer events, so mouse, touch and pen all work; HTML5
  // drag & drop does nothing on touch screens and clashes with file drops in the desktop app).
  // Mouse: press and move. Touch: hold the song a moment, then move (a quick swipe scrolls).
  // Selected songs move together; near the list's top or bottom edge the list scrolls.
  const wrap = $('#listWrap');
  const DRAG_START = 6; // px before a mouse press becomes a drag
  const HOLD_MS = 350; // touch: how long to hold a song before it can be moved
  const EDGE = 56; // px from the list's edge where it scrolls by itself
  let drag = null;
  let swallowClick = false;

  const clearMarks = () => body.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'));

  function dragTarget(x, y) {
    let row = document.elementFromPoint(x, y);
    row = row && row.closest ? row.closest('#playlistBody .row') : null;
    if (row) {
      const r = row.getBoundingClientRect();
      return { row, after: y > r.top + r.height / 2 };
    }
    // below the last song: to the end
    const rows = body.querySelectorAll('.row');
    const last = rows[rows.length - 1];
    if (last && y > last.getBoundingClientRect().bottom) return { row: last, after: true };
    return null;
  }

  function markTarget() {
    clearMarks();
    drag.target = dragTarget(drag.x, drag.y);
    if (drag.target && !drag.ids.includes(drag.target.row.dataset.id)) drag.target.row.classList.add(drag.target.after ? 'drop-after' : 'drop-before');
  }

  function startDrag() {
    drag.active = true;
    try {
      body.setPointerCapture(drag.pointerId);
    } catch {
      /* the pointer is gone already */
    }
    body.classList.add('reordering');
    for (const id of drag.ids) {
      const r = rowOf(id);
      if (r) r.classList.add('dragging');
    }
    const first = state.playlist.find((t) => t.id === drag.ids[0]);
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'drag-ghost';
    drag.ghost.textContent = drag.ids.length > 1 ? T('pls.count', { n: drag.ids.length }) : (first && first.title) || '';
    document.body.appendChild(drag.ghost);
    moveGhost();
    markTarget();
    const tick = () => {
      if (!drag || !drag.active) return;
      const r = wrap.getBoundingClientRect();
      const up = drag.y < r.top + EDGE ? r.top + EDGE - drag.y : 0;
      const down = drag.y > r.bottom - EDGE ? drag.y - (r.bottom - EDGE) : 0;
      if (up || down) {
        wrap.scrollTop += (down - up) * 0.35;
        markTarget();
      }
      drag.raf = requestAnimationFrame(tick);
    };
    drag.raf = requestAnimationFrame(tick);
  }

  function moveGhost() {
    if (drag.ghost) drag.ghost.style.transform = `translate(${drag.x + 14}px, ${drag.y - 14}px)`;
  }

  function endDrag(drop) {
    const d = drag;
    drag = null;
    if (!d) return;
    clearTimeout(d.hold);
    if (!d.active) return;
    cancelAnimationFrame(d.raf);
    if (d.ghost) d.ghost.remove();
    clearMarks();
    body.classList.remove('reordering');
    body.querySelectorAll('.dragging').forEach((r) => r.classList.remove('dragging'));
    swallowClick = true; // the click that ends a drag does not select or play
    setTimeout(() => (swallowClick = false), 0);
    if (drop && d.target) moveTracks(d.ids, d.target.row.dataset.id, d.target.after);
  }

  // Shift/Cmd/Ctrl+click picks songs: the browser must not extend a text selection with it
  body.addEventListener('mousedown', (e) => {
    if ((e.shiftKey || e.metaKey || e.ctrlKey) && e.target.closest('.row')) {
      e.preventDefault();
      const sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed) sel.removeAllRanges();
    }
  });
  body.addEventListener('pointerdown', (e) => {
    if (drag || e.button !== 0 || state.filter.trim()) return;
    const row = e.target.closest('.row');
    if (!row || e.target.closest('button, input, a, .r-chk')) return;
    const id = row.dataset.id;
    const ids = state.selected.has(id) && state.selected.size > 1 ? selectedInOrder() : [id];
    drag = { ids, pointerId: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, touch: e.pointerType !== 'mouse', active: false };
    if (drag.touch) {
      drag.hold = setTimeout(() => {
        if (!drag || drag.active) return;
        if (navigator.vibrate) navigator.vibrate(12);
        startDrag();
      }, HOLD_MS);
    }
  });
  body.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    const moved = Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > DRAG_START;
    if (!drag.active) {
      if (!moved) return;
      if (drag.touch) {
        endDrag(false); // moved before the hold: the finger scrolls the list
        return;
      }
      startDrag();
    }
    moveGhost();
    markTarget();
  });
  body.addEventListener('pointerup', (e) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(true);
  });
  body.addEventListener('pointercancel', () => endDrag(false));
  // While a song is moved by touch the page must not scroll
  body.addEventListener('touchmove', (e) => {
    if (drag && drag.active) e.preventDefault();
  }, { passive: false });
  body.addEventListener('click', (e) => {
    if (!swallowClick) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  window.addEventListener('keydown', (e) => {
    if (drag && e.key === 'Escape') {
      e.stopPropagation();
      endDrag(false);
    }
  }, true);

  $('#btnClear').addEventListener('click', clearPlaylist);
  $('#btnSelectMode').addEventListener('click', () => {
    if (state.selecting) exitSelecting();
    else {
      state.selecting = true;
      renderSelection();
    }
  });
  $('#abSelectAll').addEventListener('click', () => {
    const ids = visibleIds();
    const all = ids.every((id) => state.selected.has(id));
    if (all) state.selected.clear();
    else ids.forEach((id) => state.selected.add(id));
    renderSelection();
  });
  $('#abPlay').addEventListener('click', () => {
    const ids = selectedInOrder();
    if (ids.length) playTrack(ids[0]);
  });
  $('#abPlayNext').addEventListener('click', () => playNext(selectedInOrder()));
  $('#abRemove').addEventListener('click', () => {
    removeTracks(selectedInOrder());
    exitSelecting();
  });
  $('#abClose').addEventListener('click', exitSelecting);

  // Up next
  $('#upNext').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) removeTracks([rm.dataset.remove]);
  });
  $('#upNext').addEventListener('dblclick', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li && !e.target.closest('button')) playTrack(li.dataset.id);
  });
  $$('[data-vis-step]').forEach((b) => b.addEventListener('click', () => stepVisType(b.dataset.kind, Number(b.dataset.visStep))));
  vizPop.bind();
  vizFull.bind();
  vizTools.bind();
  bindSlideGuard();
  nowViz.bind();
  miniViz.bind();
  vizFullMenu.bind();
  vizZones.bind();
  vizInfo.bind();
  extPlugins.bind();
  bindPlugTabs();
  vizClicks($('#specCanvas'), () => stepVisType('spec', 1));
  vizClicks($('#scopeCanvas'), () => stepVisType('scope', 1));
  $('#signalToggle').addEventListener('click', () => $('#signalBox').classList.toggle('collapsed'));
  $('#npTechMore').addEventListener('click', () => setSetting('techOpen', !state.settings.techOpen));
  $('#tagToggle').addEventListener('click', () => tagView.toggle());
  $('#rateToggle').addEventListener('click', () => rateView.toggle());
  $('#upNextToggle').addEventListener('click', () => {
    setSetting('upNextCollapsed', !state.settings.upNextCollapsed);
    applyUpNextFold();
  });
  songMenu.init();
  sleepTimer.init();
  searchSitesView.init();
  $('#rCopy').addEventListener('click', () => {
    const s = radioSongShown();
    if (s) copyText(songText(s));
  });
  $('#npHint').addEventListener('click', (e) => {
    if (!e.target.closest('[data-hint-ok]')) return;
    setSetting('npHintSeen', true);
    renderNowHint();
  });
  $('#npCopy').addEventListener('click', () => {
    const s = songNow();
    if (s && s.title) copyText(songText(s));
  });
  recView.bind();
  $('#showBox').classList.toggle('collapsed', !!state.settings.tracklistCollapsed);
  $('#rateBox').classList.toggle('collapsed', !!state.settings.ratingCollapsed);
  applyUpNextFold();
  $('#tagBox').classList.toggle('collapsed', !!state.settings.tagsCollapsed);
  $('#npPatternLink').addEventListener('click', () => showView('pattern'));
  patternView.bind();
  sidView.bind();
  ayView.bind();
  instView.bind();
  liveSrc.bind();
  archivesView.bind();
  statsView.bind();

  // File drop from the OS
  const overlay = $('#dropOverlay');
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    overlay.classList.add('show');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.classList.remove('show');
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('show');
    addDroppedPaths([...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean));
  });
  async function addDroppedPaths(paths) {
    if (!paths.length) return;
    const tracks = await api.scanPaths(paths);
    if (!tracks.length) toast(T('err.dropNone'), 'error');
    else addTracks(tracks);
  }
  // Tauri delivers dropped files as native paths instead of drop events
  if (api.onFileDrop) {
    api.onFileDrop((type, paths) => {
      if (type === 'enter' || type === 'over') overlay.classList.add('show');
      else overlay.classList.remove('show');
      if (type === 'drop') addDroppedPaths(paths);
    });
  }

  // Radio
  bindRadio();
  colSplits.init();

  // Settings
  $$('#settingsTabs .tab').forEach((tab) => tab.addEventListener('click', () => {
    $$('#settingsTabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
    $$('.tab-page').forEach((p) => p.classList.toggle('active', p.dataset.page === tab.dataset.tab));
  }));
  $$('.swatch').forEach((b) => b.addEventListener('click', () => setSetting('accent', b.dataset.accent)));
  $$('#textSizeSeg button').forEach((b) => b.addEventListener('click', () => setSetting('textSize', Number(b.dataset.size))));
  $$('#densitySeg button').forEach((b) => b.addEventListener('click', () => setSetting('density', b.dataset.density)));
  $$('#chipLenSeg button').forEach((b) => b.addEventListener('click', () => {
    setSetting('chipLength', Number(b.dataset.len));
    chip.setLimit(state.settings.chipLength);
  }));
  $('#setAutoSub').addEventListener('change', (e) => setSetting('autoSubsong', e.target.checked));
  $('#setArAutoNext').addEventListener('change', (e) => setSetting('arAutoNext', e.target.checked));
  $('#setArPerPage').addEventListener('change', (e) => {
    setSetting('arPerPage', Number(e.target.value) || 0);
    archivesView.repage();
  });
  $('#setInstDetect').addEventListener('change', (e) => {
    setSetting('instDetect', e.target.checked);
    // the tab appears or goes away (and with it, when it was open, all of its work)
    if (state.view === 'pattern') patternView.show();
    else instView.applyTab();
  });
  $('#npSubPrev').addEventListener('click', () => changeSubsong(-1));
  $('#btnSubPrev').addEventListener('click', () => changeSubsong(-1));
  $('#btnSubNext').addEventListener('click', () => changeSubsong(1));
  $('#npSubNext').addEventListener('click', () => changeSubsong(1));
  $('#modEngineSelect').addEventListener('change', (e) => setEngineForFormat('mod', e.target.value));
  $$('#stereoSeg button').forEach((b) => b.addEventListener('click', () => {
    setSetting('modStereo', Number(b.dataset.stereo));
    tracker.setStereo(state.settings.modStereo);
  }));
  $('#setFade').addEventListener('change', (e) => setSetting('fade', e.target.checked));
  $('#setBarVu').addEventListener('change', (e) => setSetting('barVu', e.target.checked));
  $('#setMiniViz').addEventListener('change', (e) => setSetting('miniVizOn', e.target.checked));
  $('#setVizTitle').addEventListener('change', (e) => setSetting('vizTitle', e.target.value));
  $('#setSmooth').addEventListener('change', (e) => {
    setSetting('smoothAnim', e.target.checked);
    vizStart();
  });
  $('#setSpecSpeed').addEventListener('change', (e) => setSetting('specSpeed', Number(e.target.value)));
  $('#setLang').addEventListener('change', (e) => {
    state.settings.lang = e.target.value;
    applyLanguage();
    scheduleSave();
  });
  $('#setOnTop').addEventListener('change', (e) => api.setAlwaysOnTop(e.target.checked));
  $('#setClear').addEventListener('click', clearPlaylist);

  // Saved playlists
  const plDlg = $('#plDialog');
  $('#plSelect').addEventListener('change', (e) => loadSavedPlaylist(e.target.value));
  $('#plSave').addEventListener('click', openSavePlaylistDialog);
  $('#plDelete').addEventListener('click', deleteSavedPlaylist);
  $('#plRename').addEventListener('click', openRenamePlaylistDialog);
  $('#plShare').addEventListener('click', exportSharedPlaylist);
  $('#plOffline').addEventListener('click', () => offline.set(state.activePlaylist, !offline.on(state.activePlaylist)));
  $('#plCancel').addEventListener('click', () => plDlg.close());
  $('#plForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (plDlg.dataset.mode === 'rename') {
      if (renameSavedPlaylist($('#plName').value)) plDlg.close();
      return;
    }
    savePlaylistAs($('#plName').value).then((ok) => ok && plDlg.close());
  });

  // URL dialog
  const dlg = $('#urlDialog');
  $('#urlCancel').addEventListener('click', () => dlg.close());
  $('#urlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('#urlInput').value.trim();
    if (!/^https?:\/\//i.test(url)) {
      toast(T('err.url'), 'error');
      return;
    }
    const t = makeStreamTrack(url, $('#urlName').value.trim());
    dlg.close();
    addTracks([t], { playFirst: e.submitter && e.submitter.value === 'play' });
  });

  // Keyboard shortcuts (in the lists – Archives, Playlist, Radio – a letter jumps to the first
  // item starting with it, see typeJump; the toggles M S R L and F, the full
  // screen, are Shift+letter there)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'f') {
      e.preventDefault();
      searchBox.open();
      return;
    }
    if (mod && key === 'm' && e.shiftKey && api.setStrip) {
      e.preventDefault();
      api.setStrip(!state.strip); // the thin bar
      return;
    }
    if (mod && key === 'm') {
      e.preventDefault();
      api.setMini(!state.mini);
      return;
    }
    if (tag === 'input' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (tag === 'textarea' || dlg.open) return;
    switch (e.key) {
      case ' ':
        e.preventDefault();
        togglePlay();
        return;
      case 'ArrowRight':
        e.preventDefault();
        if (mod) next(false);
        else if (!isLive()) media.currentTime = Math.min(media.duration, media.currentTime + 5);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        if (mod) prev();
        else if (!isLive()) media.currentTime = Math.max(0, media.currentTime - 5);
        return;
      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey && state.view === 'playlist') nudgeTracks(-1);
        else setVolume(state.volume + 0.05);
        return;
      case 'ArrowDown':
        e.preventDefault();
        if (e.altKey && state.view === 'playlist') nudgeTracks(1);
        else setVolume(state.volume - 0.05);
        return;
      case 'Enter': {
        // a row reached by its letter in Archives / Radio: as a click on it
        if (typeJump.enter()) {
          e.preventDefault(); // not also a click on a button that has the focus
          return;
        }
        const ids = selectedInOrder();
        if (ids.length) playTrack(ids[0]);
        return;
      }
      case 'Delete':
      case 'Backspace':
        if (state.selected.size && state.view === 'playlist') removeTracks(selectedInOrder());
        return;
      case 'Escape':
        if (state.selected.size || state.selecting) exitSelecting();
        $('#app').classList.remove('drawer-open');
        return;
      default:
    }
    if (mod && key === 'a' && state.view === 'playlist') {
      e.preventDefault();
      visibleIds().forEach((id) => state.selected.add(id));
      renderSelection();
    } else if (mod && key === 'o') {
      e.preventDefault();
      addFiles();
    } else if (mod && key === 'u') {
      e.preventDefault();
      openUrlDialog();
    } else if (!mod && (e.key === ',' || e.key === '.')) {
      changeSubsong(e.key === '.' ? 1 : -1);
    } else if (!mod && /^[1-8]$/.test(e.key)) {
      showView((simpleMode.on ? SIMPLE_VIEWS : VIEW_ORDER)[Number(e.key) - 1]);
    } else if (!mod && !e.altKey && key === 'f' && vizFull.el) {
      if (!e.repeat) vizFull.exit(); // no list is seen under it
    } else if (!mod && !e.altKey && !(e.shiftKey && 'msrlf'.includes(key)) && typeJump.key(e)) {
      e.preventDefault();
    } else if (!mod && key === 'm') toggleMute();
    else if (!mod && key === 's') toggleShuffle();
    else if (!mod && key === 'r') cycleRepeat();
    else if (!mod && key === 'l') toggleFavorite();
    else if (!mod && !e.altKey && key === 'f' && !e.repeat && !state.mini && !state.strip) vizFull.now();
  });

  // Android notification / lock screen / headset buttons
  if (api.onMediaAction) {
    api.onMediaAction((action, id) => {
      if (action === 'playId') carLibrary.play(id);
      else if (action === 'browse') String(id || '').startsWith('pls/') ? carPlaylists.browse(id) : carArchives.browse(id);
      else if (action === 'library') {
        sortRadios();
        syncMediaSession(); // a car connected: the song, the lists
      }
      else if (action === 'call') callPause.start();
      else if (action === 'callend') callPause.end();
      else if (action === 'play') togglePlay();
      else if (action === 'pause') pausePlayback();
      else if (action === 'toggle') togglePlay();
      else if (action === 'next') next(false);
      else if (action === 'prev') prev();
      else if (action === 'stop') pausePlayback();
    });
  }

  // OS media keys (MPRIS, Control Center, SMTC)
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => togglePlay());
    ms.setActionHandler('pause', () => pausePlayback());
    ms.setActionHandler('previoustrack', () => prev());
    ms.setActionHandler('nexttrack', () => next(false));
    try {
      ms.setActionHandler('seekto', (d) => {
        if (!isLive()) media.currentTime = d.seekTime;
      });
    } catch { /* not supported */ }
  }
}

function refreshPlayingRow() {
  const t = currentTrack();
  if (t) updateRow(t);
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
async function init() {
  document.body.classList.add(`platform-${api.platform}`);
  if (api.mobile) document.body.classList.add('platform-mobile'); // Android and iOS
  await loadState();
  setTimeout(() => offline.sync(), 6000); // what kept playlists still miss, once the player is up
  if (vizInput.wanted) setTimeout(() => vizInput.start(), 1500); // the Visualizer listens to an input again
  // Android: the access to single files no list needs any more goes back (the system's limit)
  if (api.releaseUnusedGrants) setTimeout(() => Promise.resolve(api.releaseUnusedGrants()).catch(() => {}), 20000);
  window.addEventListener('offline', () => offline.render());
  fillLanguageSelect();
  FX.init(); // before the engines get their volume: it takes over the <audio> volume in Chromium
  FX.useFor(currentTrack());
  bindEvents();
  applySettings();
  applyLanguage();
  const clampType = (v, n) => (Number.isInteger(v) && v >= 0 && v < n ? v : 0);
  if (!PV_SCROLL_MODES.includes(state.settings.pvScroll)) state.settings.pvScroll = 'smooth'; // "ease" (Glide) from 1.6.1 and older
  state.settings.specType = clampType(state.settings.specType, SPEC_TYPES.length);
  state.settings.scopeType = clampType(state.settings.scopeType, SCOPE_TYPES.length);
  renderVisTypes();
  for (const eng of engines) {
    eng.volume = state.volume;
    eng.muted = state.muted;
  }
  const vol = $('#volumeBar');
  vol.value = Math.round(state.volume * 100);
  setRangeFill(vol);
  setRangeFill($('#seekBar'));
  updateMuteIcon();
  updateModeButtons();
  updatePlayButton();
  renderPlaylist();
  loadRadios();
  showView(simpleMode.on && state.view === 'archives' ? 'home' : state.view); // its search is not kept
  updateNowPlaying();
  updateTime();
  loadCover(currentTrack());
  queueMetadata();
  api.appInfo().then((i) => {
    appInfo = i;
    renderAbout();
  });
  updater.init();
  syncView.init();
  folderSync.init();
  clockWatch.start();
  audioDiag.start();
  clockWatch.resume();
  // Mac App Store build, after an import: ask for the folders of its local songs
  const ask = state.settings.accessAsk;
  if (api.sandboxed && Array.isArray(ask) && ask.length) accessDlg.show(ask);
  playSongParam();
  xmas.init();
  simpleMode.offer();
}

init();
