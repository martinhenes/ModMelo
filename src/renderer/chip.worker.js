/*
  Runs the native players (compiled to WebAssembly, see native/) off the UI thread.
  Each engine module in ./engines/<name>.js exports createEngine() and implements
  the interface from native/common/engine.h. Rendered audio is streamed to
  pcm.worklet.js through the "feed" MessagePort.

  Messages from the main thread:
    feed {port}                                   connect to the worklet
    load {engine, buf, ext, sampleRate, sub, limit, fade}
    start {sub}        seek {t}        limit {limit, fade}        stop
  Messages to the main thread: meta {...}, error {message}
*/
const BLOCK = 4096;
const modules = new Map();

let feed = null;
let m = null;
let rate = 48000;
let gen = 0;
let frames = 0;          // frames rendered in the current subsong
let limitFrames = 0;     // hard stop for songs without a known length
let fadeFrames = 0;
let ended = true;
let known = false;
let cfg = { limit: 180, fade: 4 };
let current = { sub: 0, subs: 1, duration: 0, info: {} };
let outPtr = 0;

function loadEngine(name) {
  if (!/^[a-z0-9]+$/.test(name)) throw new Error('Invalid engine');
  if (!modules.has(name)) modules.set(name, import(`./engines/${name}.js`).then((mod) => mod.default()));
  return modules.get(name);
}

function cstr(str) {
  const len = m.lengthBytesUTF8(str) + 1;
  const p = m._malloc(len);
  m.stringToUTF8(str, p, len);
  return p;
}

function readInfo() {
  try {
    return JSON.parse(m.UTF8ToString(m._eng_info()) || '{}');
  } catch {
    return {};
  }
}

function applyLimit() {
  const d = m ? m._eng_duration() : 0;
  known = d > 0;
  const len = known ? d : cfg.limit;
  limitFrames = Math.round(len * rate);
  fadeFrames = known ? 0 : Math.round(Math.min(cfg.fade, len / 4) * rate);
  current.duration = len;
}

function flush(base) {
  gen++;
  if (feed) feed.postMessage({ cmd: 'flush', gen, base });
}

function start(sub) {
  if (!m) return;
  const subs = m._eng_subsong_count();
  if (sub < 0 || sub >= subs) sub = 0;
  if (m._eng_start(sub) !== 0) throw new Error(m.UTF8ToString(m._eng_error()) || 'Subsong cannot be started');
  frames = 0;
  ended = false;
  current.sub = sub;
  current.subs = subs;
  current.info = readInfo();
  applyLimit();
  self.postMessage({ cmd: 'meta', sub, subs, duration: current.duration, known, info: current.info });
  flush(0);
}

function render(want) {
  if (!m || ended || !feed) return;
  if (!outPtr) outPtr = m._malloc(BLOCK * 8);
  let left = want;
  while (left > 0 && !ended) {
    const n = Math.min(BLOCK, left, limitFrames - frames);
    const got = n > 0 ? m._eng_render(outPtr, n) : 0;
    if (got <= 0) {
      ended = true;
      feed.postMessage({ cmd: 'eos', gen });
      break;
    }
    const data = m.HEAPF32.slice(outPtr >> 2, (outPtr >> 2) + got * 2);
    if (fadeFrames) {
      const fadeStart = limitFrames - fadeFrames;
      for (let i = 0; i < got; i++) {
        const f = frames + i;
        if (f >= fadeStart) {
          const g = Math.max(0, (limitFrames - f) / fadeFrames);
          data[i * 2] *= g;
          data[i * 2 + 1] *= g;
        }
      }
    }
    frames += got;
    left -= got;
    feed.postMessage({ cmd: 'chunk', gen, data }, [data.buffer]);
  }
}

async function load(d) {
  const mod = await loadEngine(d.engine);
  if (m) {
    m._eng_close();
    if (outPtr) m._free(outPtr);
  }
  m = mod;
  outPtr = 0;
  rate = d.sampleRate;
  cfg = { limit: d.limit || 180, fade: d.fade ?? 4 };
  // Optional extras (AdPlug): the song's real file name and companion files
  if (d.filename && m._eng_set_filename) {
    const fn = cstr(d.filename);
    m._eng_set_filename(fn);
    m._free(fn);
  }
  if (Array.isArray(d.files) && m._eng_add_file) {
    for (const f of d.files) {
      const data = new Uint8Array(f.data);
      const dp = m._malloc(data.length);
      m.HEAPU8.set(data, dp);
      const np = cstr(f.name);
      m._eng_add_file(np, dp, data.length);
      m._free(np);
      m._free(dp);
    }
  }
  const bytes = new Uint8Array(d.buf);
  const p = m._malloc(bytes.length);
  m.HEAPU8.set(bytes, p);
  const ext = cstr(d.ext || '');
  const rc = m._eng_open(p, bytes.length, ext, rate);
  m._free(p);
  m._free(ext);
  if (rc !== 0) {
    const msg = m.UTF8ToString(m._eng_error()) || 'File cannot be opened';
    m = null;
    throw new Error(msg);
  }
  const info = readInfo();
  const first = Number.isInteger(d.sub) ? d.sub : Number.isInteger(info.startSong) ? info.startSong : 0;
  start(first);
}

self.onmessage = async (e) => {
  const d = e.data;
  try {
    switch (d.cmd) {
      case 'feed':
        feed = d.port;
        feed.onmessage = (ev) => {
          if (ev.data.cmd === 'need' && ev.data.gen === gen) render(ev.data.frames);
        };
        break;
      case 'load':
        await load(d);
        break;
      case 'start':
        start(d.sub);
        break;
      case 'seek': {
        if (!m) break;
        const t = Math.max(0, Math.min(d.t, current.duration - 0.25));
        if (m._eng_seek(t) === 0) {
          frames = Math.round(t * rate);
          ended = false;
          flush(t);
        }
        break;
      }
      case 'limit':
        cfg = { limit: d.limit, fade: d.fade ?? cfg.fade };
        if (m && !known) {
          applyLimit();
          self.postMessage({ cmd: 'meta', sub: current.sub, subs: current.subs, duration: current.duration, known, info: current.info });
        }
        break;
      case 'stop':
        ended = true;
        flush(0);
        break;
      default:
    }
  } catch (err) {
    self.postMessage({ cmd: 'error', message: String((err && err.message) || err) });
  }
};
