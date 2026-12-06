/*
  Renders a tracker module to a 16-bit stereo WAV with libopenmpt (or pt2-clone for a .mod
  that plays with it), off the audio thread. Uses its own module instance, so the module
  that is playing is not disturbed.

  Message in:   { buf, sampleRate, stereo, muted: [channel indexes], engine: 'openmpt' | 'pt2' }
  Messages out: { cmd: 'progress', p }  (0…1)
                { cmd: 'done', wav, seconds }  (wav: ArrayBuffer, transferred)
                { cmd: 'err', val }
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';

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

function render({ buf, sampleRate = 48000, stereo = 100, muted = [] }) {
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
    lib._openmpt_module_set_render_param(mod, RENDER_INTERPOLATIONFILTER, 0);
    withStr('render.resampler.emulate_amiga', (k) => withStr('1', (v) => lib._openmpt_module_ctl_set(mod, k, v)));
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

// pt2-clone (ProTracker 2.3D): the same replay as playback with that engine
async function renderPt2({ buf, sampleRate = 48000, stereo = 100, muted = [] }) {
  const pt = await createPt2();
  const bytes = new Uint8Array(buf);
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
  const chunks = [];
  let frames = 0;
  let lastPost = 0;
  for (;;) {
    const n = pt._pt2_render(left, right, CHUNK);
    if (!n) break;
    const L = pt.HEAPF32.subarray(left >> 2, (left >> 2) + n);
    const R = pt.HEAPF32.subarray(right >> 2, (right >> 2) + n);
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
  pt._pt2_close();
  const out = new Uint8Array(44 + frames * 4);
  out.set(wavHeader(frames, sampleRate), 0);
  let at = 44;
  for (const c of chunks) {
    out.set(new Uint8Array(c.buffer), at);
    at += c.byteLength;
  }
  return { wav: out.buffer, seconds: frames / sampleRate };
}

self.onmessage = (e) => {
  ready
    .then(async () => {
      const done = e.data.engine === 'pt2' ? await renderPt2(e.data) : null;
      const { wav, seconds } = done || render(e.data);
      postMessage({ cmd: 'done', wav, seconds }, [wav]);
    })
    .catch((err) => postMessage({ cmd: 'err', val: String((err && err.message) || err) }));
};
