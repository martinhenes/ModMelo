/*
  Stems by instrument, ProTracker MOD and its relatives (31 samples with a tag: M.K., M!K!,
  FLT4, xCHN, xxCH…; 15 samples: Ultimate Soundtracker / NoiseTracker without a tag).

  A sample is isolated by silencing the PCM data of all the others (signed 8-bit: 0 is
  silence). Lengths, loops, volumes, orders and patterns stay as they are, so every note and
  effect plays as in the original, only without sound: the same file as MODgor the
  STEMifinator (AmigaRemix) writes, byte for byte.
*/

const MOD_TAGS_4 = ['M.K.', 'M!K!', 'M&K!', 'N.T.', 'FLT4', '4CHN'];
const MOD_TAGS_8 = ['OKTA', 'OCTA', 'CD81'];

const tagAt = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

function channelsOfTag(tag) {
  if (MOD_TAGS_4.includes(tag)) return 4;
  if (MOD_TAGS_8.includes(tag)) return 8;
  let m = /^(\d)CHN$/.exec(tag);
  if (m) return Number(m[1]);
  m = /^(\d\d)C[HN]$/.exec(tag);
  if (m) return Number(m[1]);
  m = /^TDZ(\d)$/.exec(tag);
  if (m) return Number(m[1]);
  return 0;
}

// Where everything is: { samples, channels, songLen, orders, patterns, patternOff, sampleOff }
// or null when the file is not a MOD this handler knows (FLT8 keeps its patterns in halves)
function layout(b) {
  if (b.length < 600) return null;
  let samples = 31;
  let channels = b.length >= 1084 ? channelsOfTag(tagAt(b, 1080)) : 0;
  if (!channels) {
    if (b.length >= 1084 && tagAt(b, 1080) === 'FLT8') return null;
    samples = 15; // no tag: the old 15-sample format
    channels = 4;
  }
  if (channels < 1 || channels > 32) return null;
  const head = 20 + samples * 30;
  const songLen = b[head];
  if (songLen < 1 || songLen > 128) return null;
  const orders = Array.from(b.subarray(head + 2, head + 2 + 128));
  if (orders.some((p) => p > 127 && samples === 15)) return null;
  // like ProTracker: as many patterns as the highest one in the whole order list
  const patterns = Math.max(...orders.map((p) => p & 127)) + 1;
  const patternOff = head + 2 + 128 + (samples === 31 ? 4 : 0);
  const sampleOff = patternOff + patterns * 64 * channels * 4;
  if (sampleOff > b.length) return null;
  return { samples, channels, songLen, orders, patterns, patternOff, sampleOff };
}

function sampleHeaders(b, L) {
  const out = [];
  for (let i = 0; i < L.samples; i++) {
    const o = 20 + i * 30;
    let name = '';
    for (let k = 0; k < 22 && b[o + k]; k++) name += String.fromCharCode(b[o + k]);
    out.push({ index: i + 1, name: name.replace(/[^\x20-\x7e]/g, ' ').trim(), length: ((b[o + 22] << 8) | b[o + 23]) * 2 });
  }
  return out;
}

export default {
  id: 'mod',

  detect(b, ext) {
    const L = layout(b);
    if (!L) return false;
    // without a tag only the extension says it is a (15-sample) MOD
    return L.samples === 31 || /^(mod|nst|stk|m15)$/i.test(ext || '');
  },

  channels: (b) => layout(b).channels,

  // the samples that have sound data
  instruments(b) {
    return sampleHeaders(b, layout(b))
      .filter((s) => s.length > 2)
      .map(({ index, name }) => ({ index, name }));
  },

  // sample -> the channels it is played in, over the positions the song plays
  usage(b) {
    const L = layout(b);
    const used = new Map();
    const rowBytes = L.channels * 4;
    for (let pos = 0; pos < L.songLen; pos++) {
      const pat = L.orders[pos] & 127;
      for (let row = 0; row < 64; row++) {
        for (let c = 0; c < L.channels; c++) {
          const o = L.patternOff + pat * 64 * rowBytes + row * rowBytes + c * 4;
          if (o + 3 >= b.length) continue;
          const smp = (b[o] & 0xf0) | (b[o + 2] >> 4);
          if (!smp || smp > L.samples) continue;
          if (!used.has(smp)) used.set(smp, new Set());
          used.get(smp).add(c);
        }
      }
    }
    return used;
  },

  // a copy in which only sample `keep` sounds
  isolate(b, keep) {
    const L = layout(b);
    const out = new Uint8Array(b);
    let off = L.sampleOff;
    for (const s of sampleHeaders(b, L)) {
      if (s.index !== keep) out.fill(0, Math.min(off, out.length), Math.min(off + s.length, out.length));
      off += s.length;
    }
    return out;
  }
};
