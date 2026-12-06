/*
  Tracker module player (MOD, XM, S3M, IT, …) inside an AudioWorklet, with two engines
  behind the same interface:
    - libopenmpt (WebAssembly, from the chiptune3 package): every module format
    - pt2-clone (8bitbubsy's ProTracker 2.3D replayer, native/engines/pt2): ProTracker
      MODs only, chosen in the settings; other files fall back to libopenmpt

  Messages in:  load {buf, engine}, play, pause, stop, seek {t}, orderRow {o, r},
                pattern {idx}, stereo {val}, mute {ch, on}, posRate {val}
  Messages out: meta, pos, pattern, end, err
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';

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

// pt2 is created on first use (after libopenmpt, whose table hook must not see it)
let pt2Promise = null;
const pt2Ready = () => (pt2Promise ||= ready.then(() => createPt2()));

// openmpt_module_ext_interface_interactive: set_channel_mute_status is entry 10
const IFACE_SET_CHANNEL_MUTE = 10;

const RENDER_STEREOSEPARATION = 2;
const RENDER_INTERPOLATIONFILTER = 3;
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
  constructor(bytes, stereo) {
    this.mod = 0;
    this.ext = 0;
    const filePtr = lib._malloc(bytes.byteLength);
    lib.HEAPU8.set(bytes, filePtr);
    this.ext = lib._openmpt_module_ext_create_from_memory(filePtr, bytes.byteLength, 0, 0, 0, 0, 0, 0, 0);
    this.mod = this.ext ? lib._openmpt_module_ext_get_module(this.ext) : 0;
    lib._free(filePtr);
    this.setMute = this.ext ? this.interactiveFn(IFACE_SET_CHANNEL_MUTE) : null;
    if (!this.mod) return;
    this.left = lib._malloc(4 * BLOCK);
    this.right = lib._malloc(4 * BLOCK);
    // Play once: repeating is handled by the app's playlist
    lib._openmpt_module_set_repeat_count(this.mod, 0);
    lib._openmpt_module_set_render_param(this.mod, RENDER_STEREOSEPARATION, stereo);
    lib._openmpt_module_set_render_param(this.mod, RENDER_INTERPOLATIONFILTER, 0);
    withStr('render.resampler.emulate_amiga', (k) => withStr('1', (v) => lib._openmpt_module_ctl_set(this.mod, k, v)));
    this.channels = lib._openmpt_module_get_num_channels(this.mod);
  }

  get ok() {
    return !!this.mod;
  }

  interactiveFn(index) {
    if (!wasmTable) return null;
    const size = 64;
    const iface = lib._malloc(size);
    try {
      const ok = withStr('interactive', (k) => lib._openmpt_module_ext_get_interface(this.ext, k, iface, size));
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
      canMute: !!this.setMute
    };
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
  }

  orderRow(o, r) {
    lib._openmpt_module_set_position_order_row(this.mod, o, r);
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
    this.setMute = null;
  }
}

// ---------------------------------------------------------------------------
// Engine: pt2-clone (ProTracker 2.3D), 4-channel ProTracker MODs
// ---------------------------------------------------------------------------
class Pt2Engine {
  constructor(pt, bytes, stereo) {
    this.pt = pt;
    this.channels = 4;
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

class TrackerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.eng = null;
    this.paused = true;
    this.tick = 0;
    this.posEvery = 6;
    this.stereo = 100;
    // Song time at which the current row started (for smooth pattern scrolling)
    this.rowKey = -1;
    this.rowT = 0;
    this.lastT = 0;
    this.port.onmessage = (e) => {
      const msg = e.data;
      const go = msg.cmd === 'load' && msg.engine === 'pt2' ? pt2Ready() : ready;
      go.then(() => this.onMessage(msg)).catch((err) => this.port.postMessage({ cmd: 'err', val: String(err) }));
    };
  }

  onMessage(msg) {
    switch (msg.cmd) {
      case 'load':
        this.load(msg.buf, msg.engine);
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
        this.markRow(true);
        this.postPos();
        break;
      case 'orderRow':
        if (this.eng) this.eng.orderRow(msg.o, msg.r);
        this.markRow(true);
        this.postPos();
        break;
      case 'pattern':
        if (this.eng) this.port.postMessage({ cmd: 'pattern', idx: msg.idx, rows: this.eng.patternRows(msg.idx) });
        break;
      case 'mute':
        if (this.eng) this.eng.mute(msg.ch, msg.on);
        break;
      case 'posRate':
        this.posEvery = Math.max(1, msg.val | 0);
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

  async load(buf, engine) {
    this.destroy();
    const bytes = new Uint8Array(buf);
    let eng = null;
    if (engine === 'pt2') {
      // ProTracker MODs only (4 channels); anything pt2-clone cannot load goes to libopenmpt
      const pt = await pt2Ready();
      eng = new Pt2Engine(pt, bytes, this.stereo);
      if (!eng.ok) eng = null;
    }
    if (!eng) eng = new OpenMptEngine(bytes, this.stereo);
    if (!eng.ok) {
      eng.destroy();
      this.port.postMessage({ cmd: 'err', val: 'Not a supported tracker module' });
      return;
    }
    this.eng = eng;
    this.port.postMessage({ cmd: 'meta', meta: eng.meta() });
    this.markRow(true);
    this.postPos();
  }

  // Called after each rendered block: when the row changed inside the block, it started
  // somewhere between the previous block's end and this one's (±1.3 ms at 48 kHz).
  markRow(jump = false) {
    if (!this.eng) return;
    const t = this.eng.time();
    const p = this.eng.pos();
    const key = p.order * 4096 + p.row;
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
      t: eng.time(),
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
    const n = this.eng.read(l, r, l.length);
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
