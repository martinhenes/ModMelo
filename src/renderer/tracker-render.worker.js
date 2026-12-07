/*
  Renders a tracker module to a 16-bit stereo WAV with the engine it plays with (libopenmpt,
  pt2-clone, libxmp or libmikmod) and the same options, off the audio thread. Uses its own
  module instance, so the module that is playing is not disturbed.

  Message in:   { buf, sampleRate, stereo, muted: [channel indexes], engine, opts, ext }
  Messages out: { cmd: 'progress', p }  (0…1)
                { cmd: 'done', wav, seconds }  (wav: ArrayBuffer, transferred)
                { cmd: 'err', val }
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';
import createXmp from './engines/xmp.js';
import createMikmod from './engines/mikmod.js';

// Same as tracker.worklet.js: channel muting goes through libopenmpt's "interactive"
// extension, whose function pointers need the wasm table the build does not export.
let lib = null;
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

const IFACE_SET_CHANNEL_MUTE = 10;
const RENDER_STEREOSEPARATION = 2;
const RENDER_INTERPOLATIONFILTER = 3;
const RENDER_VOLUMERAMPING = 4;
// The same tables as tracker.worklet.js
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
const TRK_PARAMS = {
  xmp: { interp: 1, paula: 2, mode: 3, vblank: 4 },
  mikmod: { interp: 1, hq: 2, reverb: 3, surround: 4, lowpass: 5 }
};
const TRK_FACTORIES = { xmp: createXmp, mikmod: createMikmod };
const CHUNK = 16384; // frames per read

function withStr(s, fn) {
  const p = lib._malloc(s.length + 1);
  for (let i = 0; i < s.length; i++) lib.HEAPU8[p + i] = s.charCodeAt(i) & 0xff;
  lib.HEAPU8[p + s.length] = 0;
  try {
    return fn(p);
  } finally {
    lib._free(p);
  }
}

function muteFn(ext) {
  if (!wasmTable) return null;
  const size = 64;
  const iface = lib._malloc(size);
  try {
    const ok = withStr('interactive', (k) => lib._openmpt_module_ext_get_interface(ext, k, iface, size));
    if (!ok) return null;
    const b = lib.HEAPU8;
    const o = iface + IFACE_SET_CHANNEL_MUTE * 4;
    const ptr = (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    return wasmTable.get(ptr) || null;
  } catch {
    return null;
  } finally {
    lib._free(iface);
  }
}

function wavHeader(frames, rate) {
  const dataBytes = frames * 4;
  const h = new DataView(new ArrayBuffer(44));
  const ascii = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  h.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  h.setUint32(16, 16, true);
  h.setUint16(20, 1, true); // PCM
  h.setUint16(22, 2, true); // stereo
  h.setUint32(24, rate, true);
  h.setUint32(28, rate * 4, true);
  h.setUint16(32, 4, true);
  h.setUint16(34, 16, true);
  ascii(36, 'data');
  h.setUint32(40, dataBytes, true);
  return new Uint8Array(h.buffer);
}

function render({ buf, sampleRate = 48000, stereo = 100, muted = [], opts = {} }) {
  const bytes = new Uint8Array(buf);
  const filePtr = lib._malloc(bytes.byteLength);
  lib.HEAPU8.set(bytes, filePtr);
  const ext = lib._openmpt_module_ext_create_from_memory(filePtr, bytes.byteLength, 0, 0, 0, 0, 0, 0, 0);
  lib._free(filePtr);
  const mod = ext ? lib._openmpt_module_ext_get_module(ext) : 0;
  if (!mod) throw new Error('Not a supported tracker module');
  const left = lib._malloc(4 * CHUNK);
  const right = lib._malloc(4 * CHUNK);
  try {
    // The same settings as playback (tracker.worklet.js), so the file sounds the same
    lib._openmpt_module_set_repeat_count(mod, 0);
    lib._openmpt_module_set_render_param(mod, RENDER_STEREOSEPARATION, stereo);
    const [amiga, type, taps] = OPENMPT_RESAMPLERS[opts.resampler] || OPENMPT_RESAMPLERS.amiga;
    withStr('render.resampler.emulate_amiga', (k) => withStr(String(amiga), (v) => lib._openmpt_module_ctl_set(mod, k, v)));
    withStr('render.resampler.emulate_amiga_type', (k) => withStr(type, (v) => lib._openmpt_module_ctl_set(mod, k, v)));
    lib._openmpt_module_set_render_param(mod, RENDER_INTERPOLATIONFILTER, taps);
    lib._openmpt_module_set_render_param(mod, RENDER_VOLUMERAMPING, Number.isFinite(opts.ramp) ? opts.ramp : -1);
    const channels = lib._openmpt_module_get_num_channels(mod);
    if (muted.length) {
      const setMute = muteFn(ext);
      if (!setMute) throw new Error('Channel muting is not available');
      for (const c of muted) if (c >= 0 && c < channels) setMute(ext, c, 1);
    }
    const duration = lib._openmpt_module_get_duration_seconds(mod) || 0;
    const chunks = [];
    let frames = 0;
    let lastPost = 0;
    for (;;) {
      const n = lib._openmpt_module_read_float_stereo(mod, sampleRate, CHUNK, left, right);
      if (!n) break;
      const L = lib.HEAPF32.subarray(left >> 2, (left >> 2) + n);
      const R = lib.HEAPF32.subarray(right >> 2, (right >> 2) + n);
      const pcm = new Int16Array(n * 2);
      for (let i = 0; i < n; i++) {
        const l = Math.max(-1, Math.min(1, L[i]));
        const r = Math.max(-1, Math.min(1, R[i]));
        pcm[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff;
        pcm[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff;
      }
      chunks.push(pcm);
      frames += n;
      const now = Date.now();
      if (duration && now - lastPost > 100) {
        lastPost = now;
        postMessage({ cmd: 'progress', p: Math.min(1, frames / sampleRate / duration) });
      }
    }
    const out = new Uint8Array(44 + frames * 4);
    out.set(wavHeader(frames, sampleRate), 0);
    let at = 44;
    for (const c of chunks) {
      out.set(new Uint8Array(c.buffer), at);
      at += c.byteLength;
    }
    return { wav: out.buffer, seconds: frames / sampleRate };
  } finally {
    lib._free(left);
    lib._free(right);
    lib._openmpt_module_ext_destroy(ext);
  }
}

// Pulls `read(left, right, frames)` until the end into a 16-bit WAV
function encode(heapF32, read, left, right, sampleRate, duration) {
  const chunks = [];
  let frames = 0;
  let lastPost = 0;
  for (;;) {
    const n = read(left, right, CHUNK);
    if (!n) break;
    const heap = heapF32();
    const L = heap.subarray(left >> 2, (left >> 2) + n);
    const R = heap.subarray(right >> 2, (right >> 2) + n);
    const pcm = new Int16Array(n * 2);
    for (let i = 0; i < n; i++) {
      const l = Math.max(-1, Math.min(1, L[i]));
      const r = Math.max(-1, Math.min(1, R[i]));
      pcm[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff;
      pcm[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff;
    }
    chunks.push(pcm);
    frames += n;
    const now = Date.now();
    if (duration && now - lastPost > 100) {
      lastPost = now;
      postMessage({ cmd: 'progress', p: Math.min(1, frames / sampleRate / duration) });
    }
  }
  const out = new Uint8Array(44 + frames * 4);
  out.set(wavHeader(frames, sampleRate), 0);
  let at = 44;
  for (const c of chunks) {
    out.set(new Uint8Array(c.buffer), at);
    at += c.byteLength;
  }
  return { wav: out.buffer, seconds: frames / sampleRate };
}

// pt2-clone (ProTracker 2.3D): the same replay as playback with that engine
async function renderPt2({ buf, sampleRate = 48000, stereo = 100, muted = [], opts = {} }) {
  const pt = await createPt2();
  const bytes = new Uint8Array(buf);
  pt._pt2_vblank(opts.vblank ? 1 : 0);
  pt._pt2_model(opts.model === 'a500' ? 1 : 0);
  pt._pt2_led(opts.led === 'off' ? 1 : opts.led === 'on' ? 2 : 0);
  const p = pt._malloc(bytes.byteLength);
  pt.HEAPU8.set(bytes, p);
  const ok = pt._pt2_open(p, bytes.byteLength, sampleRate) === 0;
  pt._free(p);
  if (!ok) return null; // not a ProTracker MOD: libopenmpt renders it
  pt._pt2_stereo(stereo);
  for (const c of muted) pt._pt2_mute(c, 1);
  const duration = pt._pt2_duration();
  const left = pt._malloc(4 * CHUNK);
  const right = pt._malloc(4 * CHUNK);
  const res = encode(() => pt.HEAPF32, (l, r, n) => pt._pt2_render(l, r, n), left, right, sampleRate, duration);
  pt._pt2_close();
  return res;
}

// libxmp / libmikmod (trk_* interface)
async function renderTrk({ buf, sampleRate = 48000, stereo = 100, muted = [], engine, opts = {} }) {
  const m = await TRK_FACTORIES[engine]();
  const bytes = new Uint8Array(buf);
  m._trk_set(0, stereo);
  for (const [key, id] of Object.entries(TRK_PARAMS[engine])) {
    const v = opts[key];
    if (v !== undefined) m._trk_set(id, typeof v === 'boolean' ? (v ? 1 : 0) : Number(v) || 0);
  }
  const p = m._malloc(bytes.byteLength);
  m.HEAPU8.set(bytes, p);
  const ok = m._trk_open(p, bytes.byteLength, sampleRate) === 0;
  m._free(p);
  if (!ok) return null;
  for (const c of muted) m._trk_mute(c, 1);
  const left = m._malloc(4 * CHUNK);
  const right = m._malloc(4 * CHUNK);
  const res = encode(() => m.HEAPF32, (l, r, n) => m._trk_render(l, r, n), left, right, sampleRate, m._trk_duration());
  m._trk_close();
  return res;
}

self.onmessage = (e) => {
  ready
    .then(async () => {
      const { engine } = e.data;
      const done = engine === 'pt2' ? await renderPt2(e.data) : TRK_FACTORIES[engine] ? await renderTrk(e.data) : null;
      const { wav, seconds } = done || render(engine === 'openmpt' ? e.data : { ...e.data, opts: {} });
      postMessage({ cmd: 'done', wav, seconds }, [wav]);
    })
    .catch((err) => postMessage({ cmd: 'err', val: String((err && err.message) || err) }));
};
