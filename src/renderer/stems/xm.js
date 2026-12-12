/*
  Stems by instrument, FastTracker 2 XM (up to 32 channels, or more from OpenMPT).

  An XM instrument owns its samples (none are shared), so one is isolated by silencing the
  sample data of every other instrument. XM sample data is delta-coded, 8 or 16 bit: all zero
  bytes decode to silence; for ModPlug's 4-bit ADPCM samples (the 16-byte delta table and the
  nibbles) zero bytes are silence too. Headers, envelopes, orders and patterns stay as they
  are, so every note and effect plays as in the original, only without sound.
*/

const SIG = 'Extended Module: ';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function isXm(b) {
  if (b.length < 336) return false;
  for (let i = 0; i < SIG.length; i++) if (b[i] !== SIG.charCodeAt(i)) return false;
  return true;
}

// Header, patterns and instruments with where their sample data is
function layout(b) {
  const headerSize = u32(b, 60);
  const songLen = u16(b, 64);
  const channels = u16(b, 68);
  const nPatterns = u16(b, 70);
  const nInstruments = u16(b, 72);
  if (!channels || channels > 127 || songLen > 256 || nPatterns > 256 || nInstruments > 256) return null;
  const orders = Array.from(b.subarray(80, 80 + Math.min(songLen, 256)));
  let o = 60 + headerSize;
  const patterns = [];
  for (let p = 0; p < nPatterns; p++) {
    if (o + 9 > b.length) return null;
    const head = u32(b, o);
    const rows = u16(b, o + 5) || 64;
    const size = u16(b, o + 7);
    patterns.push({ rows, data: o + head, size });
    o += head + size;
  }
  const instruments = [];
  for (let i = 0; i < nInstruments; i++) {
    if (o + 29 > b.length) break; // a truncated file: the instruments that are there
    const head = u32(b, o);
    let name = '';
    for (let k = 0; k < 22 && b[o + 4 + k]; k++) name += String.fromCharCode(b[o + 4 + k]);
    const nSamples = u16(b, o + 27);
    const sampleHead = nSamples ? u32(b, o + 29) || 40 : 0;
    let s = o + head;
    const lengths = [];
    for (let k = 0; k < nSamples; k++) {
      lengths.push(s + 4 <= b.length ? u32(b, s) : 0);
      s += sampleHead;
    }
    const dataStart = s;
    const dataLen = lengths.reduce((a, x) => a + x, 0);
    instruments.push({ index: i + 1, name: name.replace(/[^\x20-\x7e]/g, ' ').trim(), dataStart, dataLen });
    o = dataStart + dataLen;
  }
  return { channels, songLen, orders, patterns, instruments };
}

// Calls fn(channel, note, instrument) for each cell with something in it, pattern by pattern
// in song order (instrument 0: none in the cell)
function eachCell(b, L, fn) {
  for (let pos = 0; pos < L.songLen; pos++) {
    const pat = L.patterns[L.orders[pos]];
    if (!pat || !pat.size) continue; // missing or empty pattern
    let o = pat.data;
    const end = Math.min(b.length, pat.data + pat.size);
    for (let row = 0; row < pat.rows && o < end; row++) {
      for (let c = 0; c < L.channels && o < end; c++) {
        let note = 0;
        let ins = 0;
        const x = b[o++];
        if (x & 0x80) {
          if (x & 0x01) note = b[o++];
          if (x & 0x02) ins = b[o++];
          if (x & 0x04) o++;
          if (x & 0x08) o++;
          if (x & 0x10) o++;
        } else {
          note = x;
          ins = b[o];
          o += 4;
        }
        if (note || ins) fn(c, note, ins);
      }
    }
  }
}

export default {
  id: 'xm',

  detect: (b) => isXm(b) && !!layout(b),

  channels: (b) => layout(b).channels,

  // the instruments that have sample data
  instruments(b) {
    return layout(b)
      .instruments.filter((x) => x.dataLen > 0)
      .map(({ index, name }) => ({ index, name }));
  },

  // instrument -> the channels it plays notes in: a note without an instrument number plays
  // the channel's last one, as in FastTracker 2
  usage(b) {
    const L = layout(b);
    const used = new Map();
    const cur = new Array(L.channels).fill(0);
    eachCell(b, L, (c, note, ins) => {
      if (ins) cur[c] = ins;
      // a note plays the channel's instrument; an instrument number alone counts too
      if (((note >= 1 && note <= 96) || ins) && cur[c]) {
        if (!used.has(cur[c])) used.set(cur[c], new Set());
        used.get(cur[c]).add(c);
      }
    });
    return used;
  },

  // a copy in which only instrument `keep` sounds
  isolate(b, keep) {
    const out = new Uint8Array(b);
    for (const x of layout(b).instruments) {
      if (x.index !== keep) out.fill(0, Math.min(x.dataStart, out.length), Math.min(x.dataStart + x.dataLen, out.length));
    }
    return out;
  }
};
