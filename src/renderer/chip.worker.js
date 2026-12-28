/*
  Runs the native players (compiled to WebAssembly, see native/) off the UI thread.
  Each engine module in ./engines/<name>.js exports createEngine() and implements
  the interface from native/common/engine.h. Rendered audio is streamed to
  pcm.worklet.js through the "feed" MessagePort.

  Messages from the main thread:
    feed {port}                                   connect to the worklet
    load {engine, buf, ext, sampleRate, sub, limit, fade, opts}
    start {sub}        seek {t}        limit {limit, fade}        stop
    loop {on}          repeat one: the song goes on over its end without a gap (see goRound)
    regs {on}          SID / AY view: snapshots of the chip registers (every 10 ms of song time)
    mute {sid, voice, on}   voice of a chip on/off: SID voice (3 = samples), AY channel A-C
                            (3 = the beeper of an .ay file)
    opts {opts: [[key, value]…], t}  engine options (eng_set_option, SID only so far); those that
                                   need a restart set the emulation up again and come back here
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
let loop = false;        // repeat one
let goesOn = false;      // the engine plays on over the song's end by itself
let past = 0;            // frames of the passes before this one (repeat one)
let made = 0;            // frames since the engine started: with none it cannot start again
let quiet = 0;           // frames of silence at the end of what was rendered
let regsOn = false;      // the SID or AY view wants register snapshots
let regsPtr = 0;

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

// Engine options: [[key, value]…]; true when one of them needs eng_reconfigure().
// OPT_WIDTH is the worker's own: the stereo width of the engine's output (0 mono .. 2 wide)
const OPT_WIDTH = 100;
let width = 1;
function setOptions(list) {
  let restart = false;
  if (!Array.isArray(list)) return false;
  for (const [k, v] of list) {
    if (k === OPT_WIDTH) width = Math.max(0, Number(v) || 0);
    else if (m && m._eng_set_option && m._eng_set_option(k, Number(v)) === 1) restart = true;
  }
  return restart;
}

// Repeat one. An engine that can go on over the end of a song by itself does (OPT_LOOP): from
// the song's own loop point, with every voice sounding on. So does a song without a length
// (SID, NSF…): it never ends, and is not faded out then. Any other starts again, right after
// its last sample. True: there is more to render.
const OPT_LOOP = 90;
const SILENT = 0.002;   // peak to peak: some chips rest at a level that is not 0
const QUIET_END = 3;    // seconds of silence in a song that went on over its end: it had stopped
function setLoop() {
  goesOn = !!m && !!m._eng_set_option && m._eng_set_option(OPT_LOOP, loop ? 1 : 0) === 2;
}

function goRound(stopped) {
  if (!loop || !made) return false;
  const restart = stopped || (known && !goesOn) || quiet >= Math.min(2 * rate, frames);
  if (restart && m._eng_start(current.sub) !== 0) return false;
  if (restart) made = quiet = 0;
  if (frames) feed.postMessage({ cmd: 'loop', gen });
  past += frames;
  frames = 0;
  return true;
}

function listen(data) {
  let lo = data[0], hi = data[0], lo2 = data[1], hi2 = data[1];
  for (let i = 2; i < data.length; i += 2) {
    if (data[i] < lo) lo = data[i]; else if (data[i] > hi) hi = data[i];
    if (data[i + 1] < lo2) lo2 = data[i + 1]; else if (data[i + 1] > hi2) hi2 = data[i + 1];
  }
  quiet = hi - lo < SILENT && hi2 - lo2 < SILENT ? quiet + data.length / 2 : 0;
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
  past = 0;
  quiet = 0;
  made = base > 0 ? 1 : 0;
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
    const got = n > 0 ? (regsOn && (m._eng_sid_regs || m._eng_ay_regs) ? renderWithRegs(n) : m._eng_render(outPtr, n)) : 0;
    if (got <= 0) {
      if (goRound(n > 0)) continue;
      ended = true;
      feed.postMessage({ cmd: 'eos', gen });
      break;
    }
    const data = m.HEAPF32.slice(outPtr >> 2, (outPtr >> 2) + got * 2);
    if (loop) {
      listen(data);
      if (past && quiet >= QUIET_END * rate && goRound(true)) continue;
    }
    if (fadeFrames && !loop) {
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
    if (width !== 1) {
      for (let i = 0; i < got * 2; i += 2) {
        const mid = (data[i] + data[i + 1]) / 2;
        const side = ((data[i] - data[i + 1]) / 2) * width;
        data[i] = mid + side;
        data[i + 1] = mid - side;
      }
    }
    frames += got;
    made += got;
    left -= got;
    feed.postMessage({ cmd: 'chunk', gen, data }, [data.buffer]);
  }
}

// Renders n frames in 10 ms steps and posts the chip registers after each one, with the song
// time they belong to (the UI shows the snapshot of the time it hears; over repeats it goes on).
// SID: 32 bytes per chip; AY: 20 bytes per chip (native/common/ay_regs.h)
function renderWithRegs(n) {
  if (!regsPtr) regsPtr = m._malloc(128);
  const sid = !!m._eng_sid_regs;
  const size = sid ? 32 : 20;
  const step = Math.max(64, Math.round(rate / 100));
  const snaps = [];
  let chips = 0;
  let got = 0;
  while (got < n) {
    const k = m._eng_render(outPtr + got * 8, Math.min(step, n - got));
    if (k <= 0) break;
    got += k;
    const c = sid ? m._eng_sid_regs(regsPtr) : m._eng_ay_regs(regsPtr);
    if (c !== chips && snaps.length) break; // the number of chips changed: send what there is
    chips = c;
    snaps.push((past + frames + got) / rate, m.HEAPU8.slice(regsPtr, regsPtr + chips * size));
  }
  if (snaps.length && chips) {
    const times = new Float64Array(snaps.length / 2);
    const data = new Uint8Array(times.length * chips * size);
    for (let i = 0; i < times.length; i++) {
      times[i] = snaps[i * 2];
      data.set(snaps[i * 2 + 1], i * chips * size);
    }
    self.postMessage({ cmd: 'regs', gen, kind: sid ? 'sid' : 'ay', chips, size, times, data }, [times.buffer, data.buffer]);
  }
  return got;
}

async function load(d) {
  const mod = await loadEngine(d.engine);
  if (m) {
    m._eng_close();
    if (outPtr) m._free(outPtr);
    if (regsPtr) m._free(regsPtr);
  }
  m = mod;
  outPtr = 0;
  regsPtr = 0;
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
  setLoop();
  width = 1; // unless the options say otherwise
  setOptions(d.opts);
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
      case 'loop':
        loop = !!d.on;
        setLoop();
        break;
      case 'regs':
        regsOn = !!d.on;
        break;
      case 'mute':
        if (m && m._eng_mute) m._eng_mute(d.sid, d.voice, d.on ? 1 : 0);
        break;
      case 'opts': {
        if (!setOptions(d.opts) || !m || !m._eng_reconfigure) break;
        // the emulation is set up again: same subsong, back to the same time
        const t = Number.isFinite(d.t) ? d.t : frames / rate; // the time heard now (the UI's)
        if (m._eng_reconfigure() !== 0) throw new Error(m.UTF8ToString(m._eng_error()) || 'Player error');
        current.info = readInfo();
        applyLimit(); // an option can change the length (the player rate of AY dumps)
        self.postMessage({ cmd: 'meta', sub: current.sub, subs: current.subs, duration: current.duration, known, info: current.info, keep: true });
        const at = Math.max(0, Math.min(t, current.duration - 0.25));
        if (at > 0 && m._eng_seek(at) === 0) frames = Math.round(at * rate);
        else frames = 0;
        ended = false;
        flush(frames / rate);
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
