/*
  Stems by instrument, Scream Tracker 3 S3M (up to 32 channels; PCM samples and AdLib
  instruments).

  The unit is the instrument (a PCM sample or an AdLib voice), as the patterns name it.
  Others are silenced without touching notes or effects:
  - PCM: silent data, as the file stores samples (Ffi 1: signed, 0 is silence; Ffi 2:
    unsigned, 0x80 / 0x8000). A packed (DP30 ADPCM) sample, which hardly exists, gets
    length 0 instead.
  - AdLib: the carrier (and with additive synthesis the modulator) at full attenuation
    (total level 63). A volume command only adds attenuation, so it stays silent.
  The default volume is no use: the patterns' volume column sets the channel volume directly.
*/

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

const readName = (b, o, n) => {
  let s = '';
  for (let k = 0; k < n && b[o + k]; k++) s += String.fromCharCode(b[o + k]);
  return s.replace(/[^\x20-\x7e]/g, ' ').trim();
};

function layout(b) {
  if (b.length < 96 || b[44] !== 0x53 || b[45] !== 0x43 || b[46] !== 0x52 || b[47] !== 0x4d) return null; // "SCRM"
  const nOrders = u16(b, 32);
  const nIns = u16(b, 34);
  const nPat = u16(b, 36);
  const unsigned = u16(b, 42) === 2;
  if (96 + nOrders + (nIns + nPat) * 2 > b.length || nIns > 255 || nPat > 256) return null;
  const chset = Array.from(b.subarray(64, 96)); // < 16 PCM, 16..31 AdLib, ≥ 128 off
  const orders = Array.from(b.subarray(96, 96 + nOrders));
  const p = 96 + nOrders;
  const insPtr = Array.from({ length: nIns }, (_, i) => u16(b, p + i * 2) * 16);
  const patPtr = Array.from({ length: nPat }, (_, i) => u16(b, p + nIns * 2 + i * 2) * 16);
  const instruments = insPtr.map((off, i) => {
    if (!off || off + 80 > b.length) return { index: i + 1, off: 0 };
    const type = b[off];
    const x = { index: i + 1, off, type, name: readName(b, off + 48, 28) };
    if (type === 1) {
      const flags = b[off + 31];
      x.data = ((b[off + 13] << 16) | u16(b, off + 14)) * 16;
      x.length = u32(b, off + 16);
      x.packed = b[off + 30] === 1;
      x.wide = !!(flags & 4);
      x.bytes = x.length * (flags & 4 ? 2 : 1) * (flags & 2 ? 2 : 1);
    }
    return x;
  });
  return { unsigned, chset, orders, instruments, patPtr };
}

// Calls fn(channel, note, instrument) for every cell with a note or instrument, pattern by
// pattern in song order
function eachCell(b, L, fn) {
  for (const p of stopAtEnd(L.orders)) {
    const off = L.patPtr[p];
    if (!off || off + 2 > b.length) continue;
    let o = off + 2;
    const end = Math.min(b.length, off + Math.max(2, u16(b, off)) + 2);
    for (let row = 0; row < 64 && o < end; ) {
      const what = b[o++];
      if (!what) {
        row++;
        continue;
      }
      const c = what & 31;
      let note = 255;
      let ins = 0;
      if (what & 32) {
        note = b[o];
        ins = b[o + 1];
        o += 2;
      }
      if (what & 64) o++;
      if (what & 128) o += 2;
      if (note !== 255 || ins) fn(c, note, ins);
    }
  }
}

// the song's patterns up to the end marker (255), skipping "+++" (254)
function stopAtEnd(orders) {
  const out = [];
  for (const p of orders) {
    if (p === 255) break;
    if (p !== 254) out.push(p);
  }
  return out;
}

const sounds = (x) => x.off && (x.type === 1 ? x.length > 0 : x.type >= 2 && x.type <= 7);

export default {
  id: 's3m',

  detect: (b) => !!layout(b),

  // channels as the file numbers them, up to the last one switched on
  channels(b) {
    const L = layout(b);
    let n = 0;
    L.chset.forEach((v, c) => {
      if (v < 32) n = c + 1;
    });
    return Math.max(1, n);
  },

  instruments(b) {
    return layout(b).instruments.filter(sounds).map(({ index, name }) => ({ index, name }));
  },

  // instrument -> the channels it plays in (a note without an instrument plays the channel's
  // last one); channels switched off are not played. A channel too many only costs a render:
  // a silent one is not saved.
  usage(b) {
    const L = layout(b);
    const used = new Map();
    const cur = new Uint8Array(32);
    eachCell(b, L, (c, note, ins) => {
      if (L.chset[c] >= 32) return;
      if (ins) cur[c] = ins;
      // a note plays the channel's instrument; an instrument number alone counts too (with a
      // tone portamento it changes the sample under the playing note)
      if ((note < 254 || ins) && cur[c]) {
        if (!used.has(cur[c])) used.set(cur[c], new Set());
        used.get(cur[c]).add(c);
      }
    });
    return used;
  },

  // libmikmod numbers only the channels that are on and appear in a pattern, one after the
  // other (its S3M loader's remap); the others keep the file's numbers
  engineChannels(b, engine) {
    if (engine !== 'mikmod') return null;
    const L = layout(b);
    const seen = new Array(32).fill(false);
    // every channel byte of every pattern, played or not (a channel with only effects counts)
    for (const off of L.patPtr) {
      if (!off || off + 2 > b.length) continue;
      let o = off + 2;
      const end = Math.min(b.length, off + Math.max(2, u16(b, off)) + 2);
      for (let row = 0; row < 64 && o < end; ) {
        const what = b[o++];
        if (!what) {
          row++;
          continue;
        }
        seen[what & 31] = true;
        o += (what & 32 ? 2 : 0) + (what & 64 ? 1 : 0) + (what & 128 ? 2 : 0);
      }
    }
    let n = 0;
    return seen.map((s, c) => (s && L.chset[c] < 32 ? n++ : -1));
  },

  // a copy in which only instrument `keep` sounds
  isolate(b, keep) {
    const L = layout(b);
    const out = new Uint8Array(b);
    for (const x of L.instruments) {
      if (x.index === keep || !x.off) continue;
      if (x.type === 1) {
        if (x.packed) {
          out[x.off + 16] = out[x.off + 17] = out[x.off + 18] = out[x.off + 19] = 0; // length 0
          continue;
        }
        const from = Math.min(x.data, out.length);
        const to = Math.min(x.data + x.bytes, out.length);
        if (!L.unsigned) out.fill(0, from, to);
        else if (!x.wide) out.fill(0x80, from, to);
        else for (let o = from; o + 1 < to; o += 2) {
          out[o] = 0;
          out[o + 1] = 0x80;
        }
      } else if (x.type >= 2 && x.type <= 7) {
        // OPL registers at +16: [2] modulator KSL/TL, [3] carrier KSL/TL, [10] feedback /
        // connection. The carrier is what is heard; the modulator only with additive
        // synthesis (connection bit 1). In FM its output feeds the carrier and its feedback
        // history carries on into the channel's next note, so it is left alone there
        // (attenuating it too: 0.16 off on a test song instead of 0.04).
        out[x.off + 19] |= 0x3f;
        if (b[x.off + 26] & 1) out[x.off + 18] |= 0x3f;
      }
    }
    return out;
  }
};
