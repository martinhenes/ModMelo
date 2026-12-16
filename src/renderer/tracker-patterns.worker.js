/*
  Pattern text for the pattern view, off the audio thread. Formatting a pattern takes
  milliseconds (thousands of cells, each a string from the engine); done inside
  tracker.worklet.js it held up the audio thread and the sound dropped out.
  This worker opens its own copy of the module with the engine that plays it
  (tracker.worklet.js reports it in meta.engine), so the text is the same.

  Messages in:  load {gen, engine, buf}   the song that now plays
                pattern {gen, idx}
  Messages out: pattern {gen, idx, rows}  rows: [row][channel] = [text, highlight]
                err {gen, val}
*/
import libopenmptPromise from './vendor/libopenmpt.worklet.js';
import createPt2 from './engines/pt2.js';
import createXmp from './engines/xmp.js';
import createMikmod from './engines/mikmod.js';
import createSoundmon from './engines/soundmon.js';

const FACTORIES = { pt2: createPt2, xmp: createXmp, mikmod: createMikmod, soundmon: createSoundmon };
const instances = {};
let lib = null;
const ready = libopenmptPromise().then((m) => {
  lib = m;
});
const engineReady = (name) => (FACTORIES[name] ? (instances[name] ||= ready.then(() => FACTORIES[name]())) : ready);
const RATE = 48000; // the engines want one to open a module; the text does not depend on it

function takeStr(ptr) {
  if (!ptr) return '';
  const s = lib.UTF8ToString(ptr);
  lib._openmpt_free_string(ptr);
  return s;
}

// One open module: { patternRows(idx), close() }
function openOpenMpt(bytes) {
  const p = lib._malloc(bytes.byteLength);
  lib.HEAPU8.set(bytes, p);
  // Opened the way tracker.worklet.js opens it
  const ext = lib._openmpt_module_ext_create_from_memory(p, bytes.byteLength, 0, 0, 0, 0, 0, 0, 0);
  const mod = ext ? lib._openmpt_module_ext_get_module(ext) : 0;
  lib._free(p);
  if (!mod) {
    if (ext) lib._openmpt_module_ext_destroy(ext);
    return null;
  }
  const channels = lib._openmpt_module_get_num_channels(mod);
  return {
    patternRows(idx) {
      const rows = lib._openmpt_module_get_pattern_num_rows(mod, idx);
      const out = [];
      for (let r = 0; r < rows; r++) {
        const row = [];
        for (let c = 0; c < channels; c++) {
          row.push([
            takeStr(lib._openmpt_module_format_pattern_row_channel(mod, idx, r, c, 0, 1)),
            takeStr(lib._openmpt_module_highlight_pattern_row_channel(mod, idx, r, c, 0, 1))
          ]);
        }
        out.push(row);
      }
      return out;
    },
    close: () => lib._openmpt_module_ext_destroy(ext)
  };
}

function openPt2(pt, bytes) {
  const p = pt._malloc(bytes.byteLength);
  pt.HEAPU8.set(bytes, p);
  const ok = pt._pt2_open(p, bytes.byteLength, RATE) === 0;
  pt._free(p);
  if (!ok) return null;
  return {
    patternRows(idx) {
      const out = [];
      for (let r = 0; r < 64; r++) {
        const row = [];
        for (let c = 0; c < 4; c++) row.push([pt.UTF8ToString(pt._pt2_cell(idx, r, c, 0)), pt.UTF8ToString(pt._pt2_cell(idx, r, c, 1))]);
        out.push(row);
      }
      return out;
    },
    close: () => pt._pt2_close()
  };
}

function openTrk(m, bytes) {
  const p = m._malloc(bytes.byteLength);
  m.HEAPU8.set(bytes, p);
  const ok = m._trk_open(p, bytes.byteLength, RATE) === 0;
  m._free(p);
  if (!ok) return null;
  const info = JSON.parse(m.UTF8ToString(m._trk_info()));
  return {
    patternRows(idx) {
      const rows = info.patternRows[idx] || 64;
      const out = [];
      for (let r = 0; r < rows; r++) {
        const row = [];
        for (let c = 0; c < info.channels; c++) row.push([m.UTF8ToString(m._trk_cell(idx, r, c, 0)), m.UTF8ToString(m._trk_cell(idx, r, c, 1))]);
        out.push(row);
      }
      return out;
    },
    close: () => m._trk_close()
  };
}

let gen = 0;
let song = null; // Promise of the open module of `gen`

async function open(engine, buf) {
  const bytes = new Uint8Array(buf);
  const eng = await engineReady(engine);
  const s = engine === 'pt2' ? openPt2(eng, bytes) : FACTORIES[engine] ? openTrk(eng, bytes) : openOpenMpt(bytes);
  if (!s) throw new Error('Not a supported tracker module');
  return s;
}

self.onmessage = (e) => {
  const d = e.data;
  if (d.cmd === 'load') {
    const prev = song;
    gen = d.gen;
    // Engines with one module at a time (pt2, trk): close the previous one first
    song = (prev ? prev.then((s) => s.close(), () => {}) : Promise.resolve()).then(() => open(d.engine, d.buf));
    song.catch((err) => postMessage({ cmd: 'err', gen: d.gen, val: String((err && err.message) || err) }));
  } else if (d.cmd === 'pattern') {
    if (d.gen !== gen || !song) return;
    const g = gen;
    song.then((s) => {
      if (g === gen) postMessage({ cmd: 'pattern', gen: g, idx: d.idx, rows: s.patternRows(d.idx) });
    }, () => {});
  }
};
