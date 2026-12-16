/*
  Renders a tracker module with the engine it plays with (libopenmpt, pt2-clone, libxmp or
  libmikmod) and the same options, off the audio thread, and encodes it as it goes to the
  chosen export format (export-encode.js: WAV, AIFF, FLAC, MP3, Opus, AAC, Ogg Vorbis, ALAC).
  Uses its own module instance, so the module that is playing is not disturbed.

  Every engine is an adapter in ENGINES: open(bytes, args) gives a session
    { duration, mute(channel), read(frames) -> [left, right, n] (n = 0 at the end), close() }
  or null when the engine cannot open the file (libopenmpt then renders it). A new engine only
  needs an adapter here; one with the trk_* interface (native/engines/trk/trk_common.h) only an
  entry in TRK_FACTORIES. That is all a stem export needs from an engine as well: one instrument
  is isolated in the file itself (stems/, before the engine sees it), channels by muting.

  Messages in:
    { buf, sampleRate, stereo, muted: [channel indexes], engine, opts, ext, format, settings,
      isolate, fileChannels }  (settings: the format's own, see EXPORT_FORMATS in renderer.js;
                  isolate: an instrument number, rendered alone, see stems/index.js;
                  fileChannels: `muted` numbers channels as the file does, not the engine)
    { cmd: 'analyze', buf, ext }  the module's instruments and the channels each plays in
  Messages out:
    { cmd: 'progress', p }  (0…1)
    { cmd: 'done', bytes, seconds, duration, peak }  (bytes: ArrayBuffer of the file, transferred;
      duration: the length the engine worked out; seconds: what was rendered
      peak: the loudest sample, 0 for silence: an empty channel of a stem export)
    { cmd: 'analysis', format, channels, instruments: [{ index, name, channels: [...] }] } or
    { cmd: 'analysis', format: null }  (no stem support for this file)
    { cmd: 'err', val }
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';
import createXmp from './engines/xmp.js';
import createMikmod from './engines/mikmod.js';
import createSoundmon from './engines/soundmon.js';
import { createEncoder } from './export-encode.js';
import { stemHandler, channelMapper } from './stems/index.js';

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

// openmpt_module_ext_interface_interactive: entry 8 set_channel_volume, 10 set_channel_mute_status
const IFACE_SET_CHANNEL_VOLUME = 8;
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
  mikmod: { interp: 1, hq: 2, reverb: 3, surround: 4, lowpass: 5 },
  soundmon: { filter: 1 }
};
const TRK_FACTORIES = { xmp: createXmp, mikmod: createMikmod, soundmon: createSoundmon };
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

function interactiveFn(ext, entry) {
  if (!wasmTable) return null;
  const size = 64;
  const iface = lib._malloc(size);
  try {
    const ok = withStr('interactive', (k) => lib._openmpt_module_ext_get_interface(ext, k, iface, size));
    if (!ok) return null;
    const b = lib.HEAPU8;
    const o = iface + entry * 4;
    const ptr = (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    return wasmTable.get(ptr) || null;
  } catch {
    return null;
  } finally {
    lib._free(iface);
  }
}

// The file copied into a wasm module's memory for `fn(pointer, size)`
function withBytes(m, bytes, fn) {
  const p = m._malloc(bytes.byteLength);
  m.HEAPU8.set(bytes, p);
  try {
    return fn(p, bytes.byteLength);
  } finally {
    m._free(p);
  }
}

// read(frames) of a wasm engine that renders into two float buffers of its own memory
function floatReader(m, render) {
  const left = m._malloc(4 * CHUNK);
  const right = m._malloc(4 * CHUNK);
  return {
    read(frames) {
      const n = render(left, right, Math.min(frames, CHUNK));
      const heap = m.HEAPF32;
      return [heap.subarray(left >> 2, (left >> 2) + n), heap.subarray(right >> 2, (right >> 2) + n), n];
    },
    free() {
      m._free(left);
      m._free(right);
    }
  };
}

// ---------------------------------------------------------------------------
// Engine adapters
// ---------------------------------------------------------------------------
const ENGINES = {
  // libopenmpt: opens every module format (the fallback of the others)
  openmpt(bytes, { sampleRate, stereo, opts }) {
    const ext = withBytes(lib, bytes, (p, n) => lib._openmpt_module_ext_create_from_memory(p, n, 0, 0, 0, 0, 0, 0, 0));
    const mod = ext ? lib._openmpt_module_ext_get_module(ext) : 0;
    if (!mod) {
      if (ext) lib._openmpt_module_ext_destroy(ext);
      throw new Error('Not a supported tracker module');
    }
    // The same settings as playback (tracker.worklet.js), so the file sounds the same
    lib._openmpt_module_set_repeat_count(mod, 0);
    lib._openmpt_module_set_render_param(mod, RENDER_STEREOSEPARATION, stereo);
    const [amiga, type, taps] = OPENMPT_RESAMPLERS[opts.resampler] || OPENMPT_RESAMPLERS.amiga;
    withStr('render.resampler.emulate_amiga', (k) => withStr(String(amiga), (v) => lib._openmpt_module_ctl_set(mod, k, v)));
    withStr('render.resampler.emulate_amiga_type', (k) => withStr(type, (v) => lib._openmpt_module_ctl_set(mod, k, v)));
    lib._openmpt_module_set_render_param(mod, RENDER_INTERPOLATIONFILTER, taps);
    lib._openmpt_module_set_render_param(mod, RENDER_VOLUMERAMPING, Number.isFinite(opts.ramp) ? opts.ramp : -1);
    const channels = lib._openmpt_module_get_num_channels(mod);
    const buf = floatReader(lib, (l, r, n) => lib._openmpt_module_read_float_stereo(mod, sampleRate, n, l, r));
    // In S3M libopenmpt plays a muted channel as Scream Tracker 3 does: without its effects
    // (tempo, jumps), so the song's timing changes; a channel volume of 0 silences it and
    // keeps the effects. Other formats: the mute (IT's channel volume commands could raise
    // a channel volume again).
    const s3m = bytes.length > 48 && bytes[44] === 0x53 && bytes[45] === 0x43 && bytes[46] === 0x52 && bytes[47] === 0x4d;
    let setMute;
    return {
      duration: lib._openmpt_module_get_duration_seconds(mod) || 0,
      mute(c) {
        setMute ||= interactiveFn(ext, s3m ? IFACE_SET_CHANNEL_VOLUME : IFACE_SET_CHANNEL_MUTE);
        if (!setMute) throw new Error('Channel muting is not available');
        if (c >= 0 && c < channels) setMute(ext, c, s3m ? 0 : 1);
      },
      read: buf.read,
      close() {
        buf.free();
        lib._openmpt_module_ext_destroy(ext);
      }
    };
  },

  // pt2-clone (ProTracker 2.3D): the same replay as playback with that engine
  async pt2(bytes, { sampleRate, stereo, opts }) {
    const pt = await createPt2();
    pt._pt2_vblank(opts.vblank ? 1 : 0);
    pt._pt2_model(opts.model === 'a500' ? 1 : 0);
    pt._pt2_led(opts.led === 'off' ? 1 : opts.led === 'on' ? 2 : 0);
    if (withBytes(pt, bytes, (p, n) => pt._pt2_open(p, n, sampleRate)) !== 0) return null; // not a ProTracker MOD
    pt._pt2_stereo(stereo);
    const buf = floatReader(pt, (l, r, n) => pt._pt2_render(l, r, n));
    return {
      duration: pt._pt2_duration(),
      mute: (c) => pt._pt2_mute(c, 1),
      read: buf.read,
      close() {
        buf.free();
        pt._pt2_close();
      }
    };
  },

  xmp: (bytes, args) => trkSession('xmp', bytes, args),
  mikmod: (bytes, args) => trkSession('mikmod', bytes, args),
  soundmon: (bytes, args) => trkSession('soundmon', bytes, args)
};

// An engine with the trk_* interface (libxmp, libmikmod and any later one built that way)
async function trkSession(engine, bytes, { sampleRate, stereo, opts }) {
  const m = await TRK_FACTORIES[engine]();
  m._trk_set(0, stereo);
  for (const [key, id] of Object.entries(TRK_PARAMS[engine] || {})) {
    const v = opts[key];
    if (v !== undefined) m._trk_set(id, typeof v === 'boolean' ? (v ? 1 : 0) : Number(v) || 0);
  }
  if (withBytes(m, bytes, (p, n) => m._trk_open(p, n, sampleRate)) !== 0) return null;
  const buf = floatReader(m, (l, r, n) => m._trk_render(l, r, n));
  return {
    duration: m._trk_duration(),
    mute: (c) => m._trk_mute(c, 1),
    read: buf.read,
    close() {
      buf.free();
      m._trk_close();
    }
  };
}

// The engine's session, or libopenmpt's (without the other engine's options) when the chosen
// one cannot open the file
async function openSession(engine, bytes, args) {
  const open = engine !== 'openmpt' && ENGINES[engine];
  const s = open ? await open(bytes, args) : null;
  if (s) return { ...s, engine };
  return { ...ENGINES.openmpt(bytes, engine === 'openmpt' ? args : { ...args, opts: {} }), engine: 'openmpt' };
}

// A song an engine keeps playing past its end (libmikmod follows some loops for ever) stops
// this long after the length the engine itself worked out; with no length, after an hour
const OVERRUN_S = 2;
const MAX_S = 3600;

// libopenmpt's length of the song (it sees through loops), as a second limit for the others
function openmptDuration(bytes) {
  const ext = withBytes(lib, bytes, (p, n) => lib._openmpt_module_ext_create_from_memory(p, n, 0, 0, 0, 0, 0, 0, 0));
  if (!ext) return 0;
  try {
    const mod = lib._openmpt_module_ext_get_module(ext);
    if (!mod) return 0;
    lib._openmpt_module_set_repeat_count(mod, 0);
    return lib._openmpt_module_get_duration_seconds(mod) || 0;
  } finally {
    lib._openmpt_module_ext_destroy(ext);
  }
}

// Pulls the session until the end into the encoder, as interleaved stereo
function pump(session, sampleRate, enc, limit = 0) {
  const pcm = new Float32Array(CHUNK * 2);
  const { duration } = session;
  const lengths = [duration, limit].filter((x) => x > 0 && x < MAX_S);
  const maxFrames = Math.ceil((lengths.length ? Math.min(...lengths) + OVERRUN_S : MAX_S) * sampleRate);
  let frames = 0;
  let lastPost = 0;
  while (frames < maxFrames) {
    const [L, R, n] = session.read(Math.min(CHUNK, maxFrames - frames));
    if (!n) break;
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

async function renderFile(data) {
  const { engine, format = 'wav', settings = {}, sampleRate = 48000, stereo = 100, opts = {}, ext, isolate, fileChannels } = data;
  let { muted = [] } = data;
  let bytes = new Uint8Array(data.buf);
  // a stem: `isolate` is an instrument, `muted` the file's channel numbers (fileChannels)
  const h = isolate != null || fileChannels ? stemHandler(bytes, ext) : null;
  if (isolate != null) {
    if (!h) throw new Error('Stems by instrument are not available for this format');
    bytes = h.isolate(bytes, isolate);
  }
  // the encoder first: a module of its own, loaded for the chosen format only
  const encoder = await createEncoder(format, settings, sampleRate, 2);
  let peak = 0;
  const enc = {
    write(pcm, n) {
      for (let i = 0; i < n * 2; i++) {
        const a = Math.abs(pcm[i]);
        if (a > peak) peak = a;
      }
      encoder.write(pcm, n);
    }
  };
  const session = await openSession(engine, bytes, { sampleRate, stereo, opts });
  if (fileChannels && h) muted = channelMapper(h, bytes, session.engine).toEngine(muted);
  let seconds;
  const { duration } = session;
  try {
    for (const c of muted) session.mute(c);
    seconds = pump(session, sampleRate, enc, engine === 'openmpt' ? 0 : openmptDuration(bytes));
  } finally {
    session.close();
  }
  postMessage({ cmd: 'progress', p: 1 });
  const out = encoder.finish().buffer;
  postMessage({ cmd: 'done', bytes: out, seconds, duration, peak }, [out]);
}

function analyze({ buf, ext }) {
  const bytes = new Uint8Array(buf);
  const h = stemHandler(bytes, ext);
  if (!h) return postMessage({ cmd: 'analysis', format: null });
  const usage = h.usage(bytes);
  const instruments = h.instruments(bytes).map((x) => ({ ...x, channels: [...(usage.get(x.index) || [])].sort((a, b) => a - b) }));
  postMessage({ cmd: 'analysis', format: h.id, channels: h.channels(bytes), instruments });
}

self.onmessage = (e) => {
  ready
    .then(() => (e.data.cmd === 'analyze' ? analyze(e.data) : renderFile(e.data)))
    .catch((err) => postMessage({ cmd: 'err', val: String((err && err.message) || err) }));
};
