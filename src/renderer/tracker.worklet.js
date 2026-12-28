/*
  Tracker module player (MOD, XM, S3M, IT, …) inside an AudioWorklet, with four engines
  behind the same interface (the user picks one per format):
    - libopenmpt (WebAssembly, from the chiptune3 package): every module format
    - pt2-clone (8bitbubsy's ProTracker 2.3D replayer, native/engines/pt2): ProTracker MODs
    - libxmp and libmikmod (native/engines/trk, the shared trk_* interface)
  A file the chosen engine cannot load plays with libopenmpt.

  Messages in:  load {buf, engine, ext}, play, pause, stop, seek {t}, orderRow {o, r},
                pattern {idx}, stereo {val}, opts {engine, opts}, mute {ch, on}, posRate {val},
                loop {on} (repeat one: over the end without a gap), chVol {ch, val}, chPan {ch, val}, tempo {val}, pitch {val} (the mixer; meta says which work)
  Messages out: meta, pos, pattern, loop, end, err
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';
import createXmp from './engines/xmp.js';
import createMikmod from './engines/mikmod.js';
import createSoundmon from './engines/soundmon.js';

let lib = null;
// libopenmpt's "interactive" extension (channel mute…) is a struct of function
// pointers; calling them needs the wasm function table, which the build does not
// export. Keep the instance it creates so its table is reachable.
let wasmTable = null;
const OrigInstance = WebAssembly.Instance;
const origInstantiate = WebAssembly.instantiate;
const grabTable = (inst) => {
  if (!wasmTable && inst && inst.exports) wasmTable = Object.values(inst.exports).find((v) => v instanceof WebAssembly.Table) || null;
};
WebAssembly.Instance = class extends OrigInstance {
  constructor(...args) {
    super(...args);
    grabTable(this);
  }
};
WebAssembly.instantiate = async (...args) => {
  const r = await origInstantiate.apply(WebAssembly, args);
  grabTable(r.instance || r);
  return r;
};
const ready = libopenmptPromise().then((m) => {
  lib = m;
}).finally(() => {
  WebAssembly.Instance = OrigInstance;
  WebAssembly.instantiate = origInstantiate;
});

// The other engines are created on first use (after libopenmpt, whose table hook must not see them)
const FACTORIES = { pt2: createPt2, xmp: createXmp, mikmod: createMikmod, soundmon: createSoundmon };
const instances = {};
const engineReady = (name) => (FACTORIES[name] ? (instances[name] ||= ready.then(() => FACTORIES[name]())) : ready);

// openmpt_module_ext_interface_interactive: entries of its struct of function pointers
const IFACE_SET_TEMPO_FACTOR = 2;
const IFACE_SET_PITCH_FACTOR = 4;
const IFACE_SET_CHANNEL_VOLUME = 8;
const IFACE_SET_CHANNEL_MUTE = 10;
// openmpt_module_ext_interface_interactive2: set_channel_panning is entry 2
const IFACE2_SET_CHANNEL_PANNING = 2;

const RENDER_STEREOSEPARATION = 2;
const RENDER_INTERPOLATIONFILTER = 3;
const RENDER_VOLUMERAMPING = 4;
// Resampler choice -> [emulate Amiga, Amiga type, interpolation filter taps]
const OPENMPT_RESAMPLERS = {
  amiga: [1, 'auto', 0],
  a500: [1, 'a500', 0],
  a1200: [1, 'a1200', 0],
  unfiltered: [1, 'unfiltered', 0],
  none: [0, 'auto', 1],
  linear: [0, 'auto', 2],
  cubic: [0, 'auto', 4],
  sinc: [0, 'auto', 8]
};
const BLOCK = 128;

function cstr(s) {
  const ptr = lib._malloc(s.length + 1);
  for (let i = 0; i < s.length; i++) lib.HEAPU8[ptr + i] = s.charCodeAt(i) & 0xff;
  lib.HEAPU8[ptr + s.length] = 0;
  return ptr;
}

// Strings returned by libopenmpt are heap allocated and must be freed
function takeStr(ptr) {
  if (!ptr) return '';
  const s = lib.UTF8ToString(ptr);
  lib._openmpt_free_string(ptr);
  return s;
}

function withStr(s, fn) {
  const p = cstr(s);
  try {
    return fn(p);
  } finally {
    lib._free(p);
  }
}

// ---------------------------------------------------------------------------
// Engine: libopenmpt
// ---------------------------------------------------------------------------
class OpenMptEngine {
  constructor(bytes, stereo, opts = {}) {
    this.mod = 0;
    this.ext = 0;
    const filePtr = lib._malloc(bytes.byteLength);
    lib.HEAPU8.set(bytes, filePtr);
    this.ext = lib._openmpt_module_ext_create_from_memory(filePtr, bytes.byteLength, 0, 0, 0, 0, 0, 0, 0);
    this.mod = this.ext ? lib._openmpt_module_ext_get_module(this.ext) : 0;
    lib._free(filePtr);
    this.setMute = this.ext ? this.interactiveFn(IFACE_SET_CHANNEL_MUTE) : null;
    this.setVol = this.ext ? this.interactiveFn(IFACE_SET_CHANNEL_VOLUME) : null;
    // libopenmpt hands out an interface only for its exact struct size: interactive2 grew
    // from 6 functions (0.6) to 7 (0.7: set_current_tempo2)
    this.setPan = this.ext ? this.interactiveFn(IFACE2_SET_CHANNEL_PANNING, 'interactive2', 28) || this.interactiveFn(IFACE2_SET_CHANNEL_PANNING, 'interactive2', 24) : null;
    this.setTempo = this.ext ? this.interactiveFn(IFACE_SET_TEMPO_FACTOR) : null;
    this.setPitch = this.ext ? this.interactiveFn(IFACE_SET_PITCH_FACTOR) : null;
    this.vols = new Map(); // the mixer's channel volumes and pans: a seek resets them in libopenmpt
    this.pans = new Map();
    if (!this.mod) return;
    this.left = lib._malloc(4 * BLOCK);
    this.right = lib._malloc(4 * BLOCK);
    this.loop(false);
    lib._openmpt_module_set_render_param(this.mod, RENDER_STEREOSEPARATION, stereo);
    this.setOpts(opts);
    this.channels = lib._openmpt_module_get_num_channels(this.mod);
  }

  // opts: { resampler: see OPENMPT_RESAMPLERS, ramp: -1 (default) | 0 (off) … 10 }
  setOpts(opts) {
    const [amiga, type, taps] = OPENMPT_RESAMPLERS[opts.resampler] || OPENMPT_RESAMPLERS.amiga;
    const ctl = (key, val) => withStr(key, (k) => withStr(val, (v) => lib._openmpt_module_ctl_set(this.mod, k, v)));
    ctl('render.resampler.emulate_amiga', String(amiga));
    ctl('render.resampler.emulate_amiga_type', type);
    lib._openmpt_module_set_render_param(this.mod, RENDER_INTERPOLATIONFILTER, taps);
    lib._openmpt_module_set_render_param(this.mod, RENDER_VOLUMERAMPING, Number.isFinite(opts.ramp) ? opts.ramp : -1);
  }

  get ok() {
    return !!this.mod;
  }

  // size: sizeof the interface struct (4 bytes per function pointer); interactive has 16
  interactiveFn(index, name = 'interactive', size = 64) {
    if (!wasmTable) return null;
    const iface = lib._malloc(size);
    try {
      const ok = withStr(name, (k) => lib._openmpt_module_ext_get_interface(this.ext, k, iface, size));
      if (!ok) return null;
      const b = lib.HEAPU8;
      const o = iface + index * 4;
      const ptr = (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
      return wasmTable.get(ptr) || null;
    } catch {
      return null;
    } finally {
      lib._free(iface);
    }
  }

  meta() {
    const m = this.mod;
    const get = (key) => withStr(key, (k) => takeStr(lib._openmpt_module_get_metadata(m, k)));
    const names = (count, fn) => Array.from({ length: count }, (_, i) => takeStr(fn(m, i)));
    const numPatterns = lib._openmpt_module_get_num_patterns(m);
    return {
      engine: 'openmpt',
      duration: lib._openmpt_module_get_duration_seconds(m),
      title: get('title'),
      artist: get('artist'),
      type: get('type'),
      typeLong: get('type_long'),
      container: get('container_long'),
      tracker: get('tracker'),
      message: get('message'),
      channels: names(this.channels, lib._openmpt_module_get_channel_name),
      samples: names(lib._openmpt_module_get_num_samples(m), lib._openmpt_module_get_sample_name),
      instruments: names(lib._openmpt_module_get_num_instruments(m), lib._openmpt_module_get_instrument_name),
      orders: Array.from({ length: lib._openmpt_module_get_num_orders(m) }, (_, i) => lib._openmpt_module_get_order_pattern(m, i)),
      patternRows: Array.from({ length: numPatterns }, (_, i) => lib._openmpt_module_get_pattern_num_rows(m, i)),
      rowsPerBeat: numPatterns ? lib._openmpt_module_get_pattern_rows_per_beat(m, 0) : 4,
      rowsPerMeasure: numPatterns ? lib._openmpt_module_get_pattern_rows_per_measure(m, 0) : 16,
      library: withStr('library_version', (k) => takeStr(lib._openmpt_get_string(k))),
      canMute: !!this.setMute,
      canVol: !!this.setVol,
      canPan: !!this.setPan,
      canTempo: !!(this.setTempo && this.setPitch)
    };
  }

  // Repeat one: on from the song's restart position, all voices sounding on. Else the song
  // plays once (the app's playlist goes on)
  loop(on) {
    lib._openmpt_module_set_repeat_count(this.mod, on ? -1 : 0);
  }

  timeOf(order, row) {
    return lib._openmpt_module_get_time_at_position(this.mod, order, row);
  }

  // Up to n frames into l / r; returns the frames written (0 = end of song)
  read(l, r, n) {
    const got = lib._openmpt_module_read_float_stereo(this.mod, sampleRate, n, this.left, this.right);
    if (!got) return 0;
    const heap = lib.HEAPF32;
    l.set(heap.subarray(this.left >> 2, (this.left >> 2) + got));
    r.set(heap.subarray(this.right >> 2, (this.right >> 2) + got));
    return got;
  }

  time() {
    return lib._openmpt_module_get_position_seconds(this.mod);
  }

  pos() {
    const m = this.mod;
    return {
      order: lib._openmpt_module_get_current_order(m),
      pattern: lib._openmpt_module_get_current_pattern(m),
      row: lib._openmpt_module_get_current_row(m),
      speed: lib._openmpt_module_get_current_speed(m),
      tempo: lib._openmpt_module_get_current_tempo(m),
      bpm: lib._openmpt_module_get_current_estimated_bpm(m),
      voices: lib._openmpt_module_get_current_playing_channels(m)
    };
  }

  vu(out) {
    for (let c = 0; c < this.channels; c++) {
      out[c * 2] = lib._openmpt_module_get_current_channel_vu_left(this.mod, c);
      out[c * 2 + 1] = lib._openmpt_module_get_current_channel_vu_right(this.mod, c);
    }
  }

  seek(t) {
    lib._openmpt_module_set_position_seconds(this.mod, t);
    this.reapply();
  }

  orderRow(o, r) {
    lib._openmpt_module_set_position_order_row(this.mod, o, r);
    this.reapply();
  }

  // val 0…1 (of the channel's own volume)
  chVol(ch, val) {
    if (!this.setVol || ch < 0 || ch >= this.channels) return;
    this.vols.set(ch, val);
    this.setVol(this.ext, ch, val);
  }

  // val -1 (left) … 1 (right); the song's own panning commands still move it
  chPan(ch, val) {
    if (!this.setPan || ch < 0 || ch >= this.channels) return;
    this.pans.set(ch, val);
    this.setPan(this.ext, ch, val);
  }

  tempo(val) {
    if (this.setTempo) this.setTempo(this.ext, val);
  }

  pitch(val) {
    if (this.setPitch) this.setPitch(this.ext, val);
  }

  reapply() {
    for (const [c, v] of this.vols) this.setVol(this.ext, c, v);
    for (const [c, v] of this.pans) this.setPan(this.ext, c, v);
  }

  patternRows(idx) {
    const m = this.mod;
    const rows = lib._openmpt_module_get_pattern_num_rows(m, idx);
    const out = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < this.channels; c++) {
        row.push([
          takeStr(lib._openmpt_module_format_pattern_row_channel(m, idx, r, c, 0, 1)),
          takeStr(lib._openmpt_module_highlight_pattern_row_channel(m, idx, r, c, 0, 1))
        ]);
      }
      out.push(row);
    }
    return out;
  }

  mute(ch, on) {
    if (this.setMute && ch >= 0 && ch < this.channels) this.setMute(this.ext, ch, on ? 1 : 0);
  }

  stereo(val) {
    lib._openmpt_module_set_render_param(this.mod, RENDER_STEREOSEPARATION, val);
  }

  destroy() {
    if (this.ext) lib._openmpt_module_ext_destroy(this.ext);
    else if (this.mod) lib._openmpt_module_destroy(this.mod);
    if (this.left) lib._free(this.left);
    if (this.right) lib._free(this.right);
    this.mod = this.ext = this.left = this.right = 0;
    this.setMute = this.setVol = this.setPan = this.setTempo = this.setPitch = null;
  }
}

// ---------------------------------------------------------------------------
// Engine: pt2-clone (ProTracker 2.3D), 4-channel ProTracker MODs
// ---------------------------------------------------------------------------
class Pt2Engine {
  constructor(pt, bytes, stereo, opts = {}) {
    this.pt = pt;
    this.channels = 4;
    // model and timing are read when the module is opened
    pt._pt2_vblank(opts.vblank ? 1 : 0);
    this.setOpts(opts);
    const p = pt._malloc(bytes.byteLength);
    pt.HEAPU8.set(bytes, p);
    this.loaded = pt._pt2_open(p, bytes.byteLength, sampleRate) === 0;
    pt._free(p);
    if (!this.loaded) return;
    pt._pt2_stereo(stereo);
    this.left = pt._malloc(4 * BLOCK);
    this.right = pt._malloc(4 * BLOCK);
    this.info = JSON.parse(pt.UTF8ToString(pt._pt2_info()));
    this.duration = pt._pt2_duration();
  }

  get ok() {
    return this.loaded;
  }

  // opts: { model: 'a500' | 'a1200', led: 'song' | 'off' | 'on', vblank (on the next load) }
  setOpts(opts) {
    this.pt._pt2_model(opts.model === 'a500' ? 1 : 0);
    this.pt._pt2_led(opts.led === 'off' ? 1 : opts.led === 'on' ? 2 : 0);
  }

  meta() {
    const info = this.info;
    return {
      engine: 'pt2',
      duration: this.duration,
      title: (info.title || '').trim(),
      artist: '',
      type: 'mod',
      typeLong: 'ProTracker MOD',
      container: '',
      tracker: 'ProTracker 2.3D',
      message: '',
      channels: ['', '', '', ''],
      samples: info.samples,
      instruments: [],
      orders: info.orders,
      patternRows: Array.from({ length: info.patterns }, () => 64),
      rowsPerBeat: 4,
      rowsPerMeasure: 16,
      library: 'pt2-clone 1.94',
      canMute: true
    };
  }

  read(l, r, n) {
    const pt = this.pt;
    const got = pt._pt2_render(this.left, this.right, n);
    if (!got) return 0;
    const heap = pt.HEAPF32;
    l.set(heap.subarray(this.left >> 2, (this.left >> 2) + got));
    r.set(heap.subarray(this.right >> 2, (this.right >> 2) + got));
    return got;
  }

  loop(on) {
    this.pt._pt2_loop(on ? 1 : 0);
  }

  time() {
    return this.pt._pt2_position();
  }

  pos() {
    const pt = this.pt;
    let voices = 0;
    for (let c = 0; c < 4; c++) if (pt._pt2_vu(c) > 0.01) voices++;
    const bpm = pt._pt2_bpm();
    return { order: pt._pt2_order(), pattern: pt._pt2_pattern(), row: pt._pt2_row(), speed: pt._pt2_speed(), tempo: bpm, bpm, voices };
  }

  vu(out) {
    // ProTracker pans channels 1 and 4 left, 2 and 3 right
    for (let c = 0; c < 4; c++) {
      const v = this.pt._pt2_vu(c);
      const left = c === 0 || c === 3;
      out[c * 2] = left ? v : v * 0.5;
      out[c * 2 + 1] = left ? v * 0.5 : v;
    }
  }

  seek(t) {
    this.pt._pt2_seek(t);
  }

  orderRow(o, r) {
    this.pt._pt2_set_order_row(o, r);
  }

  patternRows(idx) {
    const pt = this.pt;
    const out = [];
    for (let r = 0; r < 64; r++) {
      const row = [];
      for (let c = 0; c < 4; c++) row.push([pt.UTF8ToString(pt._pt2_cell(idx, r, c, 0)), pt.UTF8ToString(pt._pt2_cell(idx, r, c, 1))]);
      out.push(row);
    }
    return out;
  }

  mute(ch, on) {
    this.pt._pt2_mute(ch, on ? 1 : 0);
  }

  stereo(val) {
    this.pt._pt2_stereo(val);
  }

  destroy() {
    const pt = this.pt;
    if (this.loaded) pt._pt2_close();
    if (this.left) pt._free(this.left);
    if (this.right) pt._free(this.right);
    this.left = this.right = 0;
    this.loaded = false;
  }
}

// ---------------------------------------------------------------------------
// Engines with the trk_* interface (native/engines/trk): libxmp, libmikmod, BP SoundMon
// ---------------------------------------------------------------------------
// Option name -> trk_set parameter of each engine (0 is the stereo separation)
const TRK_PARAMS = {
  xmp: { interp: 1, paula: 2, mode: 3, vblank: 4 },
  mikmod: { interp: 1, hq: 2, reverb: 3, surround: 4, lowpass: 5 },
  soundmon: { filter: 1 }
};

class TrkEngine {
  constructor(name, m, bytes, stereo, opts = {}, ext = '') {
    this.name = name;
    this.m = m;
    this.ext = ext;
    m._trk_set(0, stereo);
    this.setOpts(opts);
    const p = m._malloc(bytes.byteLength);
    m.HEAPU8.set(bytes, p);
    this.loaded = m._trk_open(p, bytes.byteLength, sampleRate) === 0;
    m._free(p);
    if (!this.loaded) return;
    this.left = m._malloc(4 * BLOCK);
    this.right = m._malloc(4 * BLOCK);
    this.info = JSON.parse(m.UTF8ToString(m._trk_info()));
    this.channels = this.info.channels;
    this.duration = m._trk_duration();
  }

  get ok() {
    return this.loaded;
  }

  setOpts(opts) {
    const ids = TRK_PARAMS[this.name] || {};
    for (const [key, id] of Object.entries(ids)) {
      const v = opts[key];
      if (v !== undefined) this.m._trk_set(id, typeof v === 'boolean' ? (v ? 1 : 0) : Number(v) || 0);
    }
  }

  meta() {
    const info = this.info;
    return {
      engine: this.name,
      duration: this.duration,
      title: (info.title || '').trim(),
      artist: '',
      type: this.ext || 'mod',
      typeLong: (info.type || '').trim(),
      container: '',
      tracker: '',
      message: '',
      channels: Array.from({ length: this.channels }, () => ''),
      samples: info.samples,
      instruments: info.instruments,
      orders: info.orders,
      patternRows: info.patternRows,
      rowsPerBeat: 4,
      rowsPerMeasure: 16,
      library: info.library,
      canMute: true
    };
  }

  read(l, r, n) {
    const m = this.m;
    const got = m._trk_render(this.left, this.right, n);
    if (!got) return 0;
    const heap = m.HEAPF32;
    l.set(heap.subarray(this.left >> 2, (this.left >> 2) + got));
    r.set(heap.subarray(this.right >> 2, (this.right >> 2) + got));
    return got;
  }

  loop(on) {
    this.m._trk_set(90, on ? 1 : 0);
  }

  time() {
    return this.m._trk_position();
  }

  pos() {
    const m = this.m;
    const tempo = m._trk_tempo();
    return { order: m._trk_order(), pattern: m._trk_pattern(), row: m._trk_row(), speed: m._trk_speed(), tempo, bpm: tempo, voices: m._trk_voices() };
  }

  vu(out) {
    // no per-voice panning from these engines: the Amiga's LRRL layout for 4 channels, both sides otherwise
    for (let c = 0; c < this.channels; c++) {
      const v = this.m._trk_vu(c);
      if (this.channels === 4) {
        const left = c === 0 || c === 3;
        out[c * 2] = left ? v : v * 0.5;
        out[c * 2 + 1] = left ? v * 0.5 : v;
      } else {
        out[c * 2] = out[c * 2 + 1] = v;
      }
    }
  }

  seek(t) {
    this.m._trk_seek(t);
  }

  orderRow(o, r) {
    this.m._trk_set_order_row(o, r);
  }

  patternRows(idx) {
    const m = this.m;
    const rows = this.info.patternRows[idx] || 64;
    const out = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < this.channels; c++) row.push([m.UTF8ToString(m._trk_cell(idx, r, c, 0)), m.UTF8ToString(m._trk_cell(idx, r, c, 1))]);
      out.push(row);
    }
    return out;
  }

  mute(ch, on) {
    this.m._trk_mute(ch, on ? 1 : 0);
  }

  stereo(val) {
    this.m._trk_set(0, val);
  }

  destroy() {
    const m = this.m;
    if (this.loaded) m._trk_close();
    if (this.left) m._free(this.left);
    if (this.right) m._free(this.right);
    this.left = this.right = 0;
    this.loaded = false;
  }
}

class TrackerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.eng = null;
    this.paused = true;
    this.tick = 0;
    this.posEvery = 6;
    this.stereo = 100;
    this.opts = {}; // engine name -> its options
    // Song time at which the current row started (for smooth pattern scrolling)
    this.rowKey = -1;
    this.rowT = 0;
    this.lastT = 0;
    this.loop = false; // repeat one
    this.back = 0;     // seconds taken off the engine's time, which runs on over the repeats
    this.length = 0;
    this.rowTimes = new Map(); // row played -> its time in the song (where a repeat lands)
    this.port.onmessage = (e) => {
      const msg = e.data;
      const go = msg.cmd === 'load' ? engineReady(msg.engine) : ready;
      go.then(() => this.onMessage(msg)).catch((err) => this.port.postMessage({ cmd: 'err', val: String(err) }));
    };
  }

  onMessage(msg) {
    switch (msg.cmd) {
      case 'load':
        this.load(msg.buf, msg.engine, msg.ext);
        break;
      case 'play':
        if (this.eng) this.paused = false;
        break;
      case 'pause':
        this.paused = true;
        break;
      case 'stop':
        this.destroy();
        break;
      case 'seek':
        if (this.eng) this.eng.seek(msg.t);
        this.back = 0;
        this.markRow(true);
        this.postPos();
        break;
      case 'orderRow':
        if (this.eng) this.eng.orderRow(msg.o, msg.r);
        this.markRow(true);
        this.postPos();
        break;
      case 'loop':
        this.loop = !!msg.on;
        if (this.eng) this.eng.loop(this.loop);
        break;
      case 'pattern':
        if (this.eng) this.port.postMessage({ cmd: 'pattern', idx: msg.idx, rows: this.eng.patternRows(msg.idx) });
        break;
      case 'mute':
        if (this.eng) this.eng.mute(msg.ch, msg.on);
        break;
      case 'chVol':
      case 'chPan':
      case 'tempo':
      case 'pitch':
        // the mixer; engines without it leave it out (meta.canVol, canPan, canTempo)
        if (this.eng && this.eng[msg.cmd]) {
          if (msg.ch == null) this.eng[msg.cmd](msg.val);
          else this.eng[msg.cmd](msg.ch, msg.val);
        }
        break;
      case 'posRate':
        this.posEvery = Math.max(1, msg.val | 0);
        break;
      case 'opts':
        this.opts[msg.engine] = msg.opts || {};
        if (this.eng && this.engName === msg.engine) this.eng.setOpts(this.opts[msg.engine]);
        break;
      case 'stereo':
        this.stereo = msg.val;
        if (this.eng) this.eng.stereo(msg.val);
        break;
      default:
    }
  }

  destroy() {
    this.paused = true;
    if (this.eng) this.eng.destroy();
    this.eng = null;
  }

  async load(buf, engine, ext) {
    this.destroy();
    const bytes = new Uint8Array(buf);
    let eng = null;
    let name = engine;
    try {
      if (engine === 'pt2') {
        // ProTracker MODs only (4 channels); anything pt2-clone cannot load goes to libopenmpt
        eng = new Pt2Engine(await engineReady('pt2'), bytes, this.stereo, this.opts.pt2);
      } else if (TRK_PARAMS[engine]) {
        eng = new TrkEngine(engine, await engineReady(engine), bytes, this.stereo, this.opts[engine], ext);
      }
    } catch {
      eng = null;
    }
    if (eng && !eng.ok) {
      eng.destroy();
      eng = null;
    }
    if (!eng) {
      name = 'openmpt';
      eng = new OpenMptEngine(bytes, this.stereo, this.opts.openmpt);
    }
    this.engName = name;
    if (!eng.ok) {
      eng.destroy();
      this.port.postMessage({ cmd: 'err', val: 'Not a supported tracker module' });
      return;
    }
    this.eng = eng;
    eng.loop(this.loop);
    const meta = eng.meta();
    this.length = meta.duration || 0;
    this.back = 0;
    this.rowTimes.clear();
    this.port.postMessage({ cmd: 'meta', meta });
    this.markRow(true);
    this.postPos();
  }

  // Called after each rendered block: when the row changed inside the block, it started
  // somewhere between the previous block's end and this one's (±1.3 ms at 48 kHz).
  markRow(jump = false) {
    if (!this.eng) return;
    let t = this.eng.time() - this.back;
    const p = this.eng.pos();
    const key = p.order * 4096 + p.row;
    // The song went round: a row that has played (or was skipped by a seek), at its end
    if (this.loop && !jump && key !== this.rowKey && this.length > 0 && t >= this.length - 0.05) {
      const at = (this.eng.timeOf ? this.eng.timeOf(p.order, p.row) : this.rowTimes.get(key)) || 0;
      if (at < t - 0.5) { // (else the last row of the song, a little late)
        this.back += t - at;
        t = at;
        jump = true;
        this.port.postMessage({ cmd: 'loop' });
      }
    }
    if (key !== this.rowKey && !this.rowTimes.has(key)) this.rowTimes.set(key, t);
    if (jump) {
      this.rowT = t;
    } else if (key !== this.rowKey) {
      this.rowT = (this.lastT + t) / 2;
    }
    this.rowKey = key;
    this.lastT = t;
  }

  postPos() {
    if (!this.eng) return;
    const eng = this.eng;
    const vu = new Float32Array(eng.channels * 2);
    eng.vu(vu);
    this.port.postMessage({
      cmd: 'pos',
      t: eng.time() - this.back,
      ...eng.pos(),
      rowT: this.rowT,
      // AudioContext time at which the song reaches `t` (end of the block just rendered)
      ct: currentTime + BLOCK / sampleRate,
      vu
    }, [vu.buffer]);
  }

  process(_inputs, outputs) {
    if (!this.eng || this.paused) return true;
    const [l, r] = outputs[0];
    let n = this.eng.read(l, r, l.length);
    if (n < l.length && this.loop && this.lastT > 0) {
      // Repeat one, and the song stopped for good (a command of its own, an engine that cannot
      // go round): from the start, in the same block
      this.eng.seek(0);
      this.back = 0;
      n += this.eng.read(l.subarray(n), r.subarray(n), l.length - n);
      this.markRow(true);
      if (n) this.port.postMessage({ cmd: 'loop' });
    }
    if (n === 0) {
      this.paused = true;
      this.postPos();
      this.port.postMessage({ cmd: 'end' });
      return true;
    }
    this.markRow();
    // Position updates: every 6 blocks (~60/s at 48 kHz) while the pattern view is open,
    // less often otherwise (set by the UI with 'posRate')
    if (++this.tick % this.posEvery === 0) this.postPos();
    return true;
  }
}

registerProcessor('sampl-tracker', TrackerProcessor);
