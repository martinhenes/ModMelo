/*
  Tracker module player (MOD, XM, S3M, IT, …) running libopenmpt (WebAssembly,
  from the chiptune3 package) inside an AudioWorklet.

  Messages in:  load {buf}, play, pause, stop, seek {t}, orderRow {o, r},
                pattern {idx}, stereo {val}, mute {ch, on}
  Messages out: meta, pos, pattern, end, err
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';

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

class TrackerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mod = 0;
    this.ext = 0;
    this.setMute = null;
    this.left = 0;
    this.right = 0;
    this.paused = true;
    this.tick = 0;
    this.posEvery = 6;
    this.channels = 0;
    this.stereo = 100;
    // Song time at which the current row started (for smooth pattern scrolling)
    this.rowKey = -1;
    this.rowT = 0;
    this.lastT = 0;
    this.port.onmessage = (e) => {
      ready.then(() => this.onMessage(e.data)).catch((err) => this.port.postMessage({ cmd: 'err', val: String(err) }));
    };
  }

  onMessage(msg) {
    switch (msg.cmd) {
      case 'load':
        this.load(msg.buf);
        break;
      case 'play':
        if (this.mod) this.paused = false;
        break;
      case 'pause':
        this.paused = true;
        break;
      case 'stop':
        this.destroy();
        break;
      case 'seek':
        if (this.mod) lib._openmpt_module_set_position_seconds(this.mod, msg.t);
        this.markRow(true);
        this.postPos();
        break;
      case 'orderRow':
        if (this.mod) lib._openmpt_module_set_position_order_row(this.mod, msg.o, msg.r);
        this.markRow(true);
        this.postPos();
        break;
      case 'pattern':
        this.sendPattern(msg.idx);
        break;
      case 'mute':
        if (this.setMute && msg.ch >= 0 && msg.ch < this.channels) this.setMute(this.ext, msg.ch, msg.on ? 1 : 0);
        break;
      case 'posRate':
        this.posEvery = Math.max(1, msg.val | 0);
        break;
      case 'stereo':
        this.stereo = msg.val;
        if (this.mod) lib._openmpt_module_set_render_param(this.mod, RENDER_STEREOSEPARATION, msg.val);
        break;
      default:
    }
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

  destroy() {
    this.paused = true;
    if (this.ext) lib._openmpt_module_ext_destroy(this.ext);
    else if (this.mod) lib._openmpt_module_destroy(this.mod);
    this.ext = 0;
    this.setMute = null;
    if (this.left) lib._free(this.left);
    if (this.right) lib._free(this.right);
    this.mod = this.left = this.right = 0;
  }

  load(buf) {
    this.destroy();
    const bytes = new Uint8Array(buf);
    const filePtr = lib._malloc(bytes.byteLength);
    lib.HEAPU8.set(bytes, filePtr);
    this.ext = lib._openmpt_module_ext_create_from_memory(filePtr, bytes.byteLength, 0, 0, 0, 0, 0, 0, 0);
    this.mod = this.ext ? lib._openmpt_module_ext_get_module(this.ext) : 0;
    lib._free(filePtr);
    this.setMute = this.ext ? this.interactiveFn(IFACE_SET_CHANNEL_MUTE) : null;
    if (!this.mod) {
      this.port.postMessage({ cmd: 'err', val: 'Not a supported tracker module' });
      return;
    }
    this.left = lib._malloc(4 * BLOCK);
    this.right = lib._malloc(4 * BLOCK);
    // Play once: repeating is handled by the app's playlist
    lib._openmpt_module_set_repeat_count(this.mod, 0);
    lib._openmpt_module_set_render_param(this.mod, RENDER_STEREOSEPARATION, this.stereo);
    lib._openmpt_module_set_render_param(this.mod, RENDER_INTERPOLATIONFILTER, 0);
    withStr('render.resampler.emulate_amiga', (k) => withStr('1', (v) => lib._openmpt_module_ctl_set(this.mod, k, v)));
    this.channels = lib._openmpt_module_get_num_channels(this.mod);
    this.port.postMessage({ cmd: 'meta', meta: this.meta() });
    this.markRow(true);
    this.postPos();
  }

  meta() {
    const m = this.mod;
    const get = (key) => withStr(key, (k) => takeStr(lib._openmpt_module_get_metadata(m, k)));
    const names = (count, fn) => Array.from({ length: count }, (_, i) => takeStr(fn(m, i)));
    const numPatterns = lib._openmpt_module_get_num_patterns(m);
    return {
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

  sendPattern(idx) {
    if (!this.mod) return;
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
    this.port.postMessage({ cmd: 'pattern', idx, rows: out });
  }

  // Called after each rendered block: when the row changed inside the block, it started
  // somewhere between the previous block's end and this one's (±1.3 ms at 48 kHz).
  markRow(jump = false) {
    const m = this.mod;
    if (!m) return;
    const t = lib._openmpt_module_get_position_seconds(m);
    const key = lib._openmpt_module_get_current_order(m) * 4096 + lib._openmpt_module_get_current_row(m);
    if (jump) {
      this.rowT = t;
    } else if (key !== this.rowKey) {
      this.rowT = (this.lastT + t) / 2;
    }
    this.rowKey = key;
    this.lastT = t;
  }

  postPos() {
    if (!this.mod) return;
    const m = this.mod;
    const vu = new Float32Array(this.channels * 2);
    for (let c = 0; c < this.channels; c++) {
      vu[c * 2] = lib._openmpt_module_get_current_channel_vu_left(m, c);
      vu[c * 2 + 1] = lib._openmpt_module_get_current_channel_vu_right(m, c);
    }
    this.port.postMessage({
      cmd: 'pos',
      t: lib._openmpt_module_get_position_seconds(m),
      order: lib._openmpt_module_get_current_order(m),
      pattern: lib._openmpt_module_get_current_pattern(m),
      row: lib._openmpt_module_get_current_row(m),
      speed: lib._openmpt_module_get_current_speed(m),
      tempo: lib._openmpt_module_get_current_tempo(m),
      bpm: lib._openmpt_module_get_current_estimated_bpm(m),
      voices: lib._openmpt_module_get_current_playing_channels(m),
      rowT: this.rowT,
      // AudioContext time at which the song reaches `t` (end of the block just rendered)
      ct: currentTime + BLOCK / sampleRate,
      vu
    }, [vu.buffer]);
  }

  process(_inputs, outputs) {
    if (!this.mod || this.paused) return true;
    const [l, r] = outputs[0];
    const n = lib._openmpt_module_read_float_stereo(this.mod, sampleRate, l.length, this.left, this.right);
    if (n === 0) {
      this.paused = true;
      this.postPos();
      this.port.postMessage({ cmd: 'end' });
      return true;
    }
    const heap = lib.HEAPF32;
    l.set(heap.subarray(this.left >> 2, (this.left >> 2) + n));
    r.set(heap.subarray(this.right >> 2, (this.right >> 2) + n));
    this.markRow();
    // Position updates: every 6 blocks (~60/s at 48 kHz) while the pattern view is open,
    // less often otherwise (set by the UI with 'posRate')
    if (++this.tick % this.posEvery === 0) this.postPos();
    return true;
  }
}

registerProcessor('sampl-tracker', TrackerProcessor);
