/*
  Renders a tracker module with the engine it plays with (libopenmpt, pt2-clone, libxmp or
  libmikmod) and the same options, off the audio thread, and encodes it as it goes to the
  chosen export format (export-encode.js: WAV, AIFF, FLAC, MP3, Opus, AAC, Ogg Vorbis, ALAC).
  Uses its own module instance, so the module that is playing is not disturbed.

  Message in:   { buf, sampleRate, stereo, muted: [channel indexes], engine, opts, ext,
                  format, settings }  (settings: the format's own, see EXPORT_FORMATS in renderer.js)
  Messages out: { cmd: 'progress', p }  (0…1)
                { cmd: 'done', bytes, seconds }  (bytes: ArrayBuffer of the file, transferred)
                { cmd: 'err', val }
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';
import createXmp from './engines/xmp.js';
import createMikmod from './engines/mikmod.js';
import { createEncoder } from './export-encode.js';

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

function render({ buf, sampleRate = 48000, stereo = 100, muted = [], opts = {} }, enc) {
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
    return pump(() => lib.HEAPF32, (l, r, n) => lib._openmpt_module_read_float_stereo(mod, sampleRate, n, l, r), left, right, sampleRate, duration, enc);
  } finally {
    lib._free(left);
    lib._free(right);
    lib._openmpt_module_ext_destroy(ext);
  }
}

// Pulls `read(left, right, frames)` until the end into the encoder, as interleaved stereo
function pump(heapF32, read, left, right, sampleRate, duration, enc) {
  const pcm = new Float32Array(CHUNK * 2);
  let frames = 0;
  let lastPost = 0;
  for (;;) {
    const n = read(left, right, CHUNK);
    if (!n) break;
    const heap = heapF32();
    const L = heap.subarray(left >> 2, (left >> 2) + n);
    const R = heap.subarray(right >> 2, (right >> 2) + n);
    for (let i = 0; i < n; i++) {
      pcm[i * 2] = L[i];
      pcm[i * 2 + 1] = R[i];
    }
    enc.write(pcm, n);
    frames += n;
    const now = Date.now();
    if (duration && now - lastPost > 100) {
      lastPost = now;
      postMessage({ cmd: 'progress', p: Math.min(1, frames / sampleRate / duration) });
    }
  }
  return frames / sampleRate;
}

// pt2-clone (ProTracker 2.3D): the same replay as playback with that engine
async function renderPt2({ buf, sampleRate = 48000, stereo = 100, muted = [], opts = {} }, enc) {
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
  const res = pump(() => pt.HEAPF32, (l, r, n) => pt._pt2_render(l, r, n), left, right, sampleRate, duration, enc);
  pt._pt2_close();
  return res;
}

// libxmp / libmikmod (trk_* interface)
async function renderTrk({ buf, sampleRate = 48000, stereo = 100, muted = [], engine, opts = {} }, enc) {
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
  const res = pump(() => m.HEAPF32, (l, r, n) => m._trk_render(l, r, n), left, right, sampleRate, m._trk_duration(), enc);
  m._trk_close();
  return res;
}

self.onmessage = (e) => {
  ready
    .then(async () => {
      const { engine, format = 'wav', settings = {}, sampleRate = 48000 } = e.data;
      // the encoder first: a module of its own, loaded for the chosen format only
      const enc = await createEncoder(format, settings, sampleRate, 2);
      let seconds = engine === 'pt2' ? await renderPt2(e.data, enc) : TRK_FACTORIES[engine] ? await renderTrk(e.data, enc) : null;
      if (seconds === null) seconds = render(engine === 'openmpt' ? e.data : { ...e.data, opts: {} }, enc);
      postMessage({ cmd: 'progress', p: 1 });
      const bytes = enc.finish().buffer;
      postMessage({ cmd: 'done', bytes, seconds }, [bytes]);
    })
    .catch((err) => postMessage({ cmd: 'err', val: String((err && err.message) || err) }));
};
