/*
  Stems by instrument, Impulse Tracker IT (up to 64 channels; also from Schism Tracker and
  OpenMPT).

  The unit is what the patterns' instrument column names: an instrument in instrument mode,
  a sample in sample mode. Others are silenced without touching notes or effects, by silent
  sample data wherever possible (signed: 0, unsigned: 0x80 / 0x8000), else by a global volume
  of 0 that no pattern command can raise:
  - instrument mode: the samples only other instruments play get silent data; an instrument
    with a sample that cannot be silenced so (IT 2.14/2.15 compressed, or shared with the
    kept instrument) gets GbV 0 (old-format instruments, which have no GbV: GvL 0 on those
    samples).
  - sample mode: every other sample gets silent data, a compressed one GvL 0.
*/

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

const readName = (b, o, n) => {
  let s = '';
  for (let k = 0; k < n && b[o + k]; k++) s += String.fromCharCode(b[o + k]);
  return s.replace(/[^\x20-\x7e]/g, ' ').trim();
};

function layout(b) {
  if (b.length < 192 || tag(b, 0) !== 'IMPM') return null;
  const nOrders = u16(b, 32);
  const nIns = u16(b, 34);
  const nSmp = u16(b, 36);
  const nPat = u16(b, 38);
  const cmwt = u16(b, 42);
  const flags = u16(b, 44);
  const instrumentMode = !!(flags & 4);
  let o = 192;
  if (o + nOrders + (nIns + nSmp + nPat) * 4 > b.length) return null;
  const orders = Array.from(b.subarray(o, o + nOrders));
  o += nOrders;
  const insOff = Array.from({ length: nIns }, (_, i) => u32(b, o + i * 4));
  o += nIns * 4;
  const smpOff = Array.from({ length: nSmp }, (_, i) => u32(b, o + i * 4));
  o += nSmp * 4;
  const patOff = Array.from({ length: nPat }, (_, i) => u32(b, o + i * 4));

  const samples = smpOff.map((off, i) => {
    if (!off || off + 80 > b.length || tag(b, off) !== 'IMPS') return { index: i + 1, off: 0, length: 0 };
    const flg = b[off + 18];
    const bytesPer = (flg & 2 ? 2 : 1) * (flg & 4 ? 2 : 1);
    return {
      index: i + 1,
      off,
      name: readName(b, off + 20, 26),
      has: !!(flg & 1),
      compressed: !!(flg & 8),
      wide: !!(flg & 2),
      signed: !!(b[off + 46] & 1),
      bigEndian: !!(b[off + 46] & 2),
      length: u32(b, off + 48),
      data: u32(b, off + 72),
      bytes: u32(b, off + 48) * bytesPer
    };
  });
  const instruments = insOff.map((off, i) => {
    if (!off || off + 64 + 240 > b.length || tag(b, off) !== 'IMPI') return { index: i + 1, off: 0, uses: new Set() };
    const uses = new Set(); // the samples its keyboard plays
    for (let k = 0; k < 120; k++) {
      const s = b[off + 64 + k * 2 + 1];
      if (s) uses.add(s);
    }
    return { index: i + 1, off, name: readName(b, off + 32, 26), uses, newFormat: cmwt >= 0x200 };
  });
  // the channel count: as far as the patterns go (an engine ignores mutes past its own)
  return { instrumentMode, orders, samples, instruments, patOff, channels: 0 };
}

// Calls fn(channel, note, instrument) for every cell with a note or instrument, pattern by
// pattern in song order; returns the highest channel seen + 1
function eachCell(b, L, fn) {
  let maxCh = 0;
  const lastMask = new Uint8Array(64);
  const lastNote = new Uint8Array(64);
  const lastIns = new Uint8Array(64);
  for (const p of L.orders) {
    if (p === 255) break; // end of song
    if (p === 254 || p >= L.patOff.length) continue; // "+++" skip marker
    const off = L.patOff[p];
    if (!off || off + 8 > b.length) continue; // empty pattern
    const len = u16(b, off);
    const rows = u16(b, off + 2);
    let o = off + 8;
    const end = Math.min(b.length, o + len);
    for (let row = 0; row < rows && o < end; ) {
      const cv = b[o++];
      if (!cv) {
        row++;
        continue;
      }
      const c = (cv - 1) & 63;
      const mask = cv & 0x80 ? (lastMask[c] = b[o++]) : lastMask[c];
      let note = -1;
      let ins = 0;
      if (mask & 1) note = lastNote[c] = b[o++];
      if (mask & 2) ins = lastIns[c] = b[o++];
      if (mask & 4) o++;
      if (mask & 8) o += 2;
      if (mask & 16) note = lastNote[c];
      if (mask & 32) ins = lastIns[c];
      if (c + 1 > maxCh) maxCh = c + 1;
      if (note >= 0 || ins) fn(c, note, ins);
    }
  }
  return maxCh;
}

// Every channel any pattern has a byte for (played or not), as libmikmod's loader counts them
function channelsInPatterns(b, L) {
  const seen = new Array(64).fill(false);
  const lastMask = new Uint8Array(64);
  for (const off of L.patOff) {
    if (!off || off + 8 > b.length) continue;
    const rows = u16(b, off + 2);
    let o = off + 8;
    const end = Math.min(b.length, o + u16(b, off));
    for (let row = 0; row < rows && o < end; ) {
      const cv = b[o++];
      if (!cv) {
        row++;
        continue;
      }
      const c = (cv - 1) & 63;
      seen[c] = true;
      const mask = cv & 0x80 ? (lastMask[c] = b[o++]) : lastMask[c];
      o += (mask & 1 ? 1 : 0) + (mask & 2 ? 1 : 0) + (mask & 4 ? 1 : 0) + (mask & 8 ? 2 : 0);
    }
  }
  return seen;
}

export default {
  id: 'it',

  detect: (b) => !!layout(b),

  channels(b) {
    const L = layout(b);
    return Math.max(1, eachCell(b, L, () => {}));
  },

  // instruments (instrument mode) or samples (sample mode) that can sound
  instruments(b) {
    const L = layout(b);
    if (!L.instrumentMode) return L.samples.filter((s) => s.has && s.length > 0).map(({ index, name }) => ({ index, name }));
    const sounding = new Set(L.samples.filter((s) => s.has && s.length > 0).map((s) => s.index));
    return L.instruments.filter((x) => x.off && [...x.uses].some((s) => sounding.has(s))).map(({ index, name }) => ({ index, name }));
  },

  // unit -> the channels it plays notes in (a note without an instrument number plays the
  // channel's last one)
  usage(b) {
    const L = layout(b);
    const used = new Map();
    const cur = new Uint8Array(64);
    eachCell(b, L, (c, note, ins) => {
      if (ins) cur[c] = ins;
      // a note plays the channel's instrument; an instrument number alone counts too
      if (((note >= 0 && note < 120) || ins) && cur[c]) {
        if (!used.has(cur[c])) used.set(cur[c], new Set());
        used.get(cur[c]).add(c);
      }
    });
    return used;
  },

  // libmikmod numbers only the channels that appear in a pattern, one after the other (its IT
  // loader's remap); the others keep the file's numbers
  engineChannels(b, engine) {
    if (engine !== 'mikmod') return null;
    let n = 0;
    return channelsInPatterns(b, layout(b)).map((s) => (s ? n++ : -1));
  },

  // A copy in which only `keep` (instrument or sample, as the module works) sounds.
  // Silent sample data is preferred to a volume of 0: libmikmod treats a silenced voice
  // differently (the stems then do not add up: 0.17 off on a test song, 0.04 with silent
  // data), libopenmpt and libxmp take either. A volume of 0 only where the data cannot be
  // silenced: compressed samples, and samples the kept instrument shares with others.
  isolate(b, keep) {
    const L = layout(b);
    const out = new Uint8Array(b);
    const silence = (s) => {
      if (!s.off || !s.has || !s.data) return true; // nothing to play
      if (s.compressed) return false;
      const from = Math.min(s.data, out.length);
      const to = Math.min(s.data + s.bytes, out.length);
      if (s.signed) out.fill(0, from, to);
      else if (!s.wide) out.fill(0x80, from, to); // unsigned 8-bit: 0x80 is silence
      else for (let o = from; o + 1 < to; o += 2) {
        out[o] = s.bigEndian ? 0x80 : 0;
        out[o + 1] = s.bigEndian ? 0 : 0x80; // unsigned 16-bit: 0x8000
      }
      return true;
    };
    if (L.instrumentMode) {
      const kept = L.instruments[keep - 1];
      const keepSamples = kept ? kept.uses : new Set();
      const silent = new Map(); // sample -> silenced by its data
      for (const s of L.samples) silent.set(s.index, !keepSamples.has(s.index) && silence(s));
      for (const x of L.instruments) {
        if (x.index === keep || !x.off) continue;
        // an instrument whose samples could not all be silenced: its global volume
        if ([...x.uses].some((i) => !silent.get(i)) && x.newFormat) out[x.off + 24] = 0; // GbV
      }
      // old-format instruments (IT < 2.0) have no GbV: their samples' global volume instead
      for (const s of L.samples) {
        if (!s.off || keepSamples.has(s.index) || silent.get(s.index)) continue;
        if (L.instruments.some((x) => x.index !== keep && x.off && !x.newFormat && x.uses.has(s.index))) out[s.off + 17] = 0; // GvL
      }
    } else {
      for (const s of L.samples) {
        if (s.index === keep || !s.off) continue;
        if (!silence(s)) out[s.off + 17] = 0; // GvL
      }
    }
    return out;
  }
};
