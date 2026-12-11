/*
  Export encoders for tracker-render.worker.js: interleaved stereo float PCM in, a finished
  file out. WAV and AIFF are written here; the compressed formats use one small WebAssembly
  module each (engines/enc-*.js, see native/engines/encoders), loaded only when needed.

  const enc = await createEncoder(format, settings, sampleRate, channels)
  enc.write(float32Interleaved, frames)   as many times as needed
  const bytes = enc.finish()              Uint8Array
*/

const LOADERS = {
  flac: () => import('./engines/enc-flac.js'),
  mp3: () => import('./engines/enc-mp3.js'),
  opus: () => import('./engines/enc-opus.js'),
  vorbis: () => import('./engines/enc-vorbis.js'),
  aac: () => import('./engines/enc-aac.js'),
  alac: () => import('./engines/enc-alac.js')
};

const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

// Chunks of bytes, joined at the end
class Bytes {
  constructor() {
    this.parts = [];
    this.length = 0;
  }
  push(u8) {
    this.parts.push(u8);
    this.length += u8.byteLength;
  }
  join(head) {
    const out = new Uint8Array(head.byteLength + this.length);
    out.set(head, 0);
    let at = head.byteLength;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.byteLength;
    }
    return out;
  }
}

const clamp = (v) => (v > 1 ? 1 : v < -1 ? -1 : v);
function toInt(v, bits) {
  const scale = 2 ** (bits - 1);
  const y = clamp(v) * scale;
  const x = y < 0 ? -Math.round(-y) : Math.round(y); // half away from zero, as enc_common.h
  return x > scale - 1 ? scale - 1 : x < -scale ? -scale : x;
}

// Interleaved float -> PCM bytes: 16 / 24-bit integer or 32-bit float, either byte order
function pcmBytes(pcm, n, bits, little) {
  const bytes = bits / 8;
  const out = new Uint8Array(n * bytes);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < n; i++) {
    const o = i * bytes;
    if (bits === 32) dv.setFloat32(o, pcm[i], little);
    else if (bits === 16) dv.setInt16(o, toInt(pcm[i], 16), little);
    else {
      const v = toInt(pcm[i], 24);
      if (little) {
        out[o] = v & 255;
        out[o + 1] = (v >> 8) & 255;
        out[o + 2] = (v >> 16) & 255;
      } else {
        out[o] = (v >> 16) & 255;
        out[o + 1] = (v >> 8) & 255;
        out[o + 2] = v & 255;
      }
    }
  }
  return out;
}

// WAV: 16 / 24-bit PCM or 32-bit float (WAVE_FORMAT_IEEE_FLOAT, with a 'fact' chunk)
function wavEncoder({ bits }, rate, ch) {
  bits = [16, 24, 32].includes(bits) ? bits : 16;
  const data = new Bytes();
  let frames = 0;
  return {
    write(pcm, n) {
      data.push(pcmBytes(pcm, n * ch, bits, true));
      frames += n;
    },
    finish() {
      const float = bits === 32;
      const fmtSize = float ? 18 : 16;
      const head = new DataView(new ArrayBuffer(12 + 8 + fmtSize + (float ? 12 : 0) + 8));
      const u8 = new Uint8Array(head.buffer);
      let o = 0;
      const tag = (s) => {
        u8.set(ascii(s), o);
        o += 4;
      };
      const u32 = (v) => {
        head.setUint32(o, v, true);
        o += 4;
      };
      const u16 = (v) => {
        head.setUint16(o, v, true);
        o += 2;
      };
      const block = ch * (bits / 8);
      tag('RIFF');
      u32(head.byteLength - 8 + data.length);
      tag('WAVE');
      tag('fmt ');
      u32(fmtSize);
      u16(float ? 3 : 1);
      u16(ch);
      u32(rate);
      u32(rate * block);
      u16(block);
      u16(bits);
      if (float) {
        u16(0);
        tag('fact');
        u32(4);
        u32(frames);
      }
      tag('data');
      u32(data.length);
      return data.join(u8);
    }
  };
}

// IEEE 754 80-bit extended (the sample rate in AIFF's COMM chunk), for a whole number
function extended80(v) {
  const out = new Uint8Array(10);
  if (!v) return out;
  const exp = Math.floor(Math.log2(v));
  out[0] = ((exp + 16383) >> 8) & 0x7f;
  out[1] = (exp + 16383) & 255;
  let m = BigInt(Math.round(v)) << BigInt(63 - exp); // mantissa with the explicit integer bit
  for (let i = 9; i >= 2; i--) {
    out[i] = Number(m & 255n);
    m >>= 8n;
  }
  return out;
}

// AIFF: 16 / 24-bit big-endian PCM; 32-bit float as AIFF-C ('fl32')
function aiffEncoder({ bits }, rate, ch) {
  bits = [16, 24, 32].includes(bits) ? bits : 16;
  const data = new Bytes();
  let frames = 0;
  return {
    write(pcm, n) {
      data.push(pcmBytes(pcm, n * ch, bits, false));
      frames += n;
    },
    finish() {
      const aifc = bits === 32;
      const name = ascii('32-bit floating point');
      const pstr = 1 + name.length + ((1 + name.length) % 2); // Pascal string, padded to even
      const commSize = 18 + (aifc ? 4 + pstr : 0);
      const size = 12 + (aifc ? 12 : 0) + 8 + commSize + 16;
      const head = new DataView(new ArrayBuffer(size));
      const u8 = new Uint8Array(head.buffer);
      let o = 0;
      const tag = (s) => {
        u8.set(ascii(s), o);
        o += 4;
      };
      const u32 = (v) => {
        head.setUint32(o, v);
        o += 4;
      };
      const u16 = (v) => {
        head.setUint16(o, v);
        o += 2;
      };
      tag('FORM');
      u32(size - 8 + data.length);
      tag(aifc ? 'AIFC' : 'AIFF');
      if (aifc) {
        tag('FVER');
        u32(4);
        u32(0xa2805140); // AIFF-C version 1
      }
      tag('COMM');
      u32(commSize);
      u16(ch);
      u32(frames);
      u16(bits);
      u8.set(extended80(rate), o);
      o += 10;
      if (aifc) {
        tag('fl32');
        u8[o] = name.length;
        u8.set(name, o + 1);
        o += pstr;
      }
      tag('SSND');
      u32(8 + data.length);
      u32(0); // offset
      u32(0); // block size
      return data.join(u8);
    }
  };
}

// ---------------------------------------------------------------------------
// MP4 (.m4a) for the raw AAC and ALAC packets: one track, all samples in one chunk
// ---------------------------------------------------------------------------
function box(type, ...parts) {
  const size = 8 + parts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  out.set(ascii(type), 4);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
const fullBox = (type, version, flags, ...parts) => box(type, u8s([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
const u8s = (a) => Uint8Array.from(a);
function be(bytes, ...vals) {
  // be(4, a, b, …): big-endian integers of `bytes` bytes each
  const out = new Uint8Array(bytes * vals.length);
  const dv = new DataView(out.buffer);
  vals.forEach((v, i) => {
    if (bytes === 4) dv.setUint32(i * 4, v >>> 0);
    else if (bytes === 2) dv.setUint16(i * 2, v);
    else out[i] = v;
  });
  return out;
}
// MPEG-4 descriptor: tag, size (one byte is enough here), payload
const desc = (tag, ...parts) => {
  const len = parts.reduce((s, p) => s + p.byteLength, 0);
  return u8s([tag, 0x80, 0x80, 0x80, len, ...parts.flatMap((p) => [...p])]);
};

function mp4({ codec, rate, ch, sizes, frameLen, lastLen, delay = 0, total, config, data, bits = 16 }) {
  const n = sizes.length;
  const mediaDur = (n - 1) * frameLen + lastLen;
  const playDur = total;
  const matrix = be(4, 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const mvhd = fullBox('mvhd', 0, 0, be(4, 0, 0, rate, playDur, 0x10000), be(2, 0x100, 0), be(4, 0, 0), matrix, be(4, 0, 0, 0, 0, 0, 0, 2));
  const tkhd = fullBox('tkhd', 0, 7, be(4, 0, 0, 1, 0, playDur, 0, 0), be(2, 0, 0, 0x100, 0), matrix, be(4, 0, 0));
  const elst = fullBox('elst', 0, 0, be(4, 1, playDur, delay, 0x10000));
  const mdhd = fullBox('mdhd', 0, 0, be(4, 0, 0, rate, mediaDur), be(2, 0x55c4, 0)); // 'und'
  const hdlr = fullBox('hdlr', 0, 0, be(4, 0), ascii('soun'), be(4, 0, 0, 0), ascii('SoundHandler\0'));
  const smhd = fullBox('smhd', 0, 0, be(2, 0, 0));
  const dinf = box('dinf', fullBox('dref', 0, 0, be(4, 1), fullBox('url ', 0, 1)));
  // AudioSampleEntry: 16.16 sample rate (ALAC above 65535 Hz keeps it in its own config)
  const entryHead = (type) => [be(1, 0, 0, 0, 0, 0, 0), be(2, 1), be(4, 0, 0), be(2, ch, bits, 0, 0), be(4, (rate > 65535 ? 0 : rate) * 65536)];
  let entry;
  if (codec === 'aac') {
    const bytes = sizes.reduce((s, v) => s + v, 0);
    const avg = Math.round((bytes * 8 * rate) / Math.max(1, mediaDur));
    let maxRate = 0;
    // the largest bitrate over one second (the "max bitrate" of the decoder config)
    const win = Math.max(1, Math.round(rate / frameLen));
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += sizes[i];
      if (i >= win) sum -= sizes[i - win];
      maxRate = Math.max(maxRate, sum * 8);
    }
    const maxSize = Math.max(...sizes);
    const dcd = desc(4, u8s([0x40, 0x15]), be(1, (maxSize >> 16) & 255, (maxSize >> 8) & 255, maxSize & 255), be(4, maxRate, avg), desc(5, config));
    const esds = fullBox('esds', 0, 0, desc(3, be(2, 1), u8s([0]), dcd, desc(6, u8s([2]))));
    entry = box('mp4a', ...entryHead(), esds);
  } else {
    entry = box('alac', ...entryHead(), fullBox('alac', 0, 0, config));
  }
  const stsd = fullBox('stsd', 0, 0, be(4, 1), entry);
  const stts = lastLen === frameLen || n < 2
    ? fullBox('stts', 0, 0, be(4, 1, n, n === 1 ? lastLen : frameLen))
    : fullBox('stts', 0, 0, be(4, 2, n - 1, frameLen, 1, lastLen));
  const stsc = fullBox('stsc', 0, 0, be(4, 1, 1, n, 1));
  const stsz = fullBox('stsz', 0, 0, be(4, 0, n), be(4, ...sizes));
  const build = (offset) => {
    const stco = fullBox('stco', 0, 0, be(4, 1, offset));
    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const minf = box('minf', smhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, box('edts', elst), mdia);
    return box('moov', mvhd, trak);
  };
  const ftyp = box('ftyp', ascii('M4A '), be(4, 0), ascii('M4A mp42isom'));
  const moovLen = build(0).byteLength;
  const moov = build(ftyp.byteLength + moovLen + 8);
  const head = new Uint8Array(ftyp.byteLength + moov.byteLength + 8);
  head.set(ftyp, 0);
  head.set(moov, ftyp.byteLength);
  const dv = new DataView(head.buffer);
  dv.setUint32(ftyp.byteLength + moov.byteLength, data.byteLength + 8);
  head.set(ascii('mdat'), ftyp.byteLength + moov.byteLength + 4);
  const out = new Uint8Array(head.byteLength + data.byteLength);
  out.set(head, 0);
  out.set(data, head.byteLength);
  return out;
}

// ---------------------------------------------------------------------------
// The WebAssembly encoders (all with the interface of native/engines/encoders/enc_common.h)
// ---------------------------------------------------------------------------
async function wasmEncoder(format, s, rate, ch) {
  const m = await (await LOADERS[format]()).default();
  // enc_open(rate, channels, a, b, c): the format's own settings
  const args = {
    flac: [s.level, s.bits, 0],
    mp3: [s.mode === 'vbr' ? 1 : 0, s.bitrate, s.quality],
    opus: [s.bitrate, s.vbr === false ? 0 : 1, 0],
    vorbis: [s.quality, 0, 0],
    aac: [s.bitrate, 0, 0],
    alac: [s.bits, 0, 0]
  }[format].map((v) => Number(v) || 0);
  const rc = m._enc_open(rate, ch, ...args);
  if (rc !== 0) {
    m._enc_close();
    throw new Error(`${format.toUpperCase()} encoder: unsupported settings (${rc})`);
  }
  let cap = 0;
  let ptr = 0;
  let frames = 0;
  return {
    write(pcm, n) {
      if (n * ch > cap) {
        if (ptr) m._free(ptr);
        cap = n * ch;
        ptr = m._malloc(cap * 4);
      }
      m.HEAPF32.set(pcm.subarray(0, n * ch), ptr >> 2);
      if (m._enc_write(ptr, n) < 0) throw new Error(`${format.toUpperCase()} encoder failed`);
      frames += n;
    },
    finish() {
      try {
        if (m._enc_finish() < 0) throw new Error(`${format.toUpperCase()} encoder failed`);
        const data = m.HEAPU8.slice(m._enc_data(), m._enc_data() + m._enc_size());
        if (format !== 'aac' && format !== 'alac') return data;
        const count = m._enc_packets();
        const sizes = Array.from(m.HEAPU32.subarray(m._enc_packet_sizes() >> 2, (m._enc_packet_sizes() >> 2) + count));
        const config = m.HEAPU8.slice(m._enc_config(), m._enc_config() + m._enc_config_size());
        if (format === 'alac') {
          const lastLen = frames - (count - 1) * 4096;
          return mp4({ codec: 'alac', rate, ch, sizes, frameLen: 4096, lastLen, total: frames, config, data, bits: Number(s.bits) === 24 ? 24 : 16 });
        }
        return mp4({ codec: 'aac', rate, ch, sizes, frameLen: 1024, lastLen: 1024, delay: m._enc_delay(), total: frames, config, data });
      } finally {
        if (ptr) m._free(ptr);
        m._enc_close();
      }
    }
  };
}

export async function createEncoder(format, settings, rate, ch = 2) {
  const s = settings || {};
  if (format === 'wav') return wavEncoder({ bits: Number(s.bits) }, rate, ch);
  if (format === 'aiff') return aiffEncoder({ bits: Number(s.bits) }, rate, ch);
  if (LOADERS[format]) return wasmEncoder(format, s, rate, ch);
  throw new Error(`Unknown export format: ${format}`);
}
