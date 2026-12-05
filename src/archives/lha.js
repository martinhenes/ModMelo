'use strict';
/*
  Minimal LHA/LZH extractor (pure JS, Uint8Array in, files out) for Aminet packages.
  Supports header levels 0, 1 and 2 and the methods -lh0- (stored), -lh5-, -lh6- and
  -lh7- (static Huffman + LZ77, as in LHa for UNIX). Other methods are skipped.
*/

const NC = 510; // literals 0..255 + match lengths
const NT = 19; // code-length codes
const TBIT = 5;
const CBIT = 9;
const THRESHOLD = 3;

const METHODS = {
  '-lh5-': { dicbit: 13, pbit: 4 },
  '-lh6-': { dicbit: 15, pbit: 5 },
  '-lh7-': { dicbit: 16, pbit: 5 }
};

class BitReader {
  constructor(bytes, start, end) {
    this.b = bytes;
    this.pos = start;
    this.end = end;
    this.buf = 0; // up to 32 bits, MSB first
    this.n = 0;
  }

  fill(need) {
    while (this.n < need) {
      const byte = this.pos < this.end ? this.b[this.pos] : 0;
      this.pos++;
      this.buf = ((this.buf << 8) | byte) >>> 0;
      this.n += 8;
    }
  }

  bits(k) {
    if (k === 0) return 0;
    this.fill(k);
    const v = (this.buf >>> (this.n - k)) & ((1 << k) - 1);
    this.n -= k;
    this.buf &= this.n ? (1 << this.n) - 1 : 0;
    return v;
  }

  bit() {
    return this.bits(1);
  }
}

// Canonical Huffman decoder from code lengths (shorter codes first, then by symbol)
class Huffman {
  constructor(lengths, single = -1) {
    this.single = single;
    if (single >= 0) return;
    this.counts = new Uint16Array(17);
    for (const l of lengths) if (l) this.counts[l]++;
    const offs = new Uint16Array(18);
    for (let l = 1; l <= 16; l++) offs[l + 1] = offs[l] + this.counts[l];
    this.symbols = new Uint16Array(lengths.length);
    for (let s = 0; s < lengths.length; s++) if (lengths[s]) this.symbols[offs[lengths[s]]++] = s;
  }

  decode(br) {
    if (this.single >= 0) return this.single;
    let code = 0;
    let first = 0;
    let index = 0;
    for (let l = 1; l <= 16; l++) {
      code |= br.bit();
      const count = this.counts[l];
      if (code - first < count) return this.symbols[index + code - first];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('LHA: bad Huffman code');
  }
}

function readPtLen(br, nn, nbit, special) {
  const n = br.bits(nbit);
  if (n === 0) return new Huffman(null, br.bits(nbit));
  const len = new Uint8Array(nn);
  let i = 0;
  while (i < n && i < nn) {
    let c = br.bits(3);
    if (c === 7) while (br.bit()) c++;
    len[i++] = c;
    if (i === special) {
      let z = br.bits(2);
      while (z-- > 0 && i < nn) len[i++] = 0;
    }
  }
  return new Huffman(len);
}

function readCLen(br, pt) {
  const n = br.bits(CBIT);
  if (n === 0) return new Huffman(null, br.bits(CBIT));
  const len = new Uint8Array(NC);
  let i = 0;
  while (i < n && i < NC) {
    let c = pt.decode(br);
    if (c <= 2) {
      if (c === 0) c = 1;
      else if (c === 1) c = br.bits(4) + 3;
      else c = br.bits(CBIT) + 20;
      while (c-- > 0 && i < NC) len[i++] = 0;
    } else {
      len[i++] = c - 2;
    }
  }
  return new Huffman(len);
}

function decodeLh(bytes, start, end, size, { dicbit, pbit }) {
  const out = new Uint8Array(size);
  const br = new BitReader(bytes, start, end);
  const np = dicbit + 1;
  let o = 0;
  let block = 0;
  let cTree = null;
  let pTree = null;
  while (o < size) {
    if (block === 0) {
      block = br.bits(16);
      const pt = readPtLen(br, NT, TBIT, 3);
      cTree = readCLen(br, pt);
      pTree = readPtLen(br, np, pbit, -1);
    }
    block--;
    const c = cTree.decode(br);
    if (c < 256) {
      out[o++] = c;
      continue;
    }
    const len = c - 256 + THRESHOLD;
    let p = pTree.decode(br);
    if (p > 1) p = (1 << (p - 1)) + br.bits(p - 1);
    let from = o - p - 1;
    if (from < 0) throw new Error('LHA: bad match distance');
    for (let k = 0; k < len && o < size; k++) out[o++] = out[from++];
  }
  return out;
}

// -lh1- (LHarc 1.x): 4 KB window, adaptive Huffman for literals/lengths (Okumura's
// LZHUF) and a fixed code for the upper 6 bits of the match position.
const LH1_CHARS = 314; // 256 literals + match lengths 3..60
const LH1_T = LH1_CHARS * 2 - 1;
const LH1_R = LH1_T - 1;
const LH1_MAX_FREQ = 0x8000;
// Upper position bits: 1 code of 3 bits, 3 of 4, 8 of 5, 12 of 6, 24 of 7, 16 of 8
const LH1_POS = new Huffman(Array.from({ length: 64 }, (_, i) => (i < 1 ? 3 : i < 4 ? 4 : i < 12 ? 5 : i < 24 ? 6 : i < 48 ? 7 : 8)));

function decodeLh1(bytes, start, end, size) {
  const freq = new Uint32Array(LH1_T + 1);
  const prnt = new Int32Array(LH1_T + LH1_CHARS);
  const son = new Int32Array(LH1_T);
  for (let i = 0; i < LH1_CHARS; i++) {
    freq[i] = 1;
    son[i] = i + LH1_T;
    prnt[i + LH1_T] = i;
  }
  for (let i = 0, j = LH1_CHARS; j <= LH1_R; i += 2, j++) {
    freq[j] = freq[i] + freq[i + 1];
    son[j] = i;
    prnt[i] = prnt[i + 1] = j;
  }
  freq[LH1_T] = 0xffff;
  prnt[LH1_R] = 0;

  const reconst = () => {
    let j = 0;
    for (let i = 0; i < LH1_T; i++) {
      if (son[i] >= LH1_T) {
        freq[j] = (freq[i] + 1) >> 1;
        son[j] = son[i];
        j++;
      }
    }
    for (let i = 0, k, j2 = LH1_CHARS; j2 < LH1_T; i += 2, j2++) {
      const f = (freq[j2] = freq[i] + freq[i + 1]);
      for (k = j2 - 1; f < freq[k]; k--);
      k++;
      freq.copyWithin(k + 1, k, j2);
      freq[k] = f;
      son.copyWithin(k + 1, k, j2);
      son[k] = i;
    }
    for (let i = 0; i < LH1_T; i++) {
      const k = son[i];
      if (k >= LH1_T) prnt[k] = i;
      else prnt[k] = prnt[k + 1] = i;
    }
  };

  const update = (sym) => {
    if (freq[LH1_R] === LH1_MAX_FREQ) reconst();
    let c = prnt[sym + LH1_T];
    do {
      const k = ++freq[c];
      let l = c + 1;
      if (k > freq[l]) {
        while (k > freq[++l]);
        l--;
        freq[c] = freq[l];
        freq[l] = k;
        const i = son[c];
        prnt[i] = l;
        if (i < LH1_T) prnt[i + 1] = l;
        const j = son[l];
        son[l] = i;
        prnt[j] = c;
        if (j < LH1_T) prnt[j + 1] = c;
        son[c] = j;
        c = l;
      }
    } while ((c = prnt[c]) !== 0);
  };

  const br = new BitReader(bytes, start, end);
  const out = new Uint8Array(size);
  let o = 0;
  while (o < size) {
    let c = son[LH1_R];
    while (c < LH1_T) c = son[c + br.bit()];
    c -= LH1_T;
    update(c);
    if (c < 256) {
      out[o++] = c;
      continue;
    }
    const len = c - 256 + THRESHOLD;
    const p = (LH1_POS.decode(br) << 6) | br.bits(6);
    let from = o - p - 1;
    // The LHarc window starts filled with spaces
    for (let k = 0; k < len && o < size; k++, from++) out[o++] = from < 0 ? 0x20 : out[from];
  }
  return out;
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const latin1 = (b, a, n) => {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[a + i]);
  return s;
};

// Extended headers (levels 1 and 2): [size u16][type][data…]; size counts the whole header
function readExt(b, o, firstSize, info) {
  let size = firstSize;
  let total = 0;
  while (size > 0 && o + size <= b.length) {
    const type = b[o];
    if (type === 0x01) info.name = latin1(b, o + 1, size - 3);
    else if (type === 0x02) info.dir = latin1(b, o + 1, size - 3).replace(/\xff/g, '/');
    total += size;
    const next = u16(b, o + size - 2);
    o += size;
    size = next;
  }
  return total;
}

/** Lists and extracts the files of an LHA archive: [{ name, data }]. */
function extractLha(bytes, wanted = () => true) {
  const files = [];
  let o = 0;
  while (o + 22 < bytes.length) {
    const level = bytes[o + 20];
    if (bytes[o] === 0) break;
    const method = latin1(bytes, o + 2, 5);
    if (!/^-l[hz][0-9a-z ]-$/.test(method)) break;
    let packed = u32(bytes, o + 7);
    const size = u32(bytes, o + 11);
    const info = { name: '', dir: '' };
    let dataStart;
    if (level === 0 || level === 1) {
      const hsize = bytes[o];
      const nameLen = bytes[o + 21];
      info.name = latin1(bytes, o + 22, nameLen);
      dataStart = o + hsize + 2;
      if (level === 1) {
        const ext = readExt(bytes, dataStart, u16(bytes, o + hsize), info);
        dataStart += ext;
        packed -= ext;
      }
    } else if (level === 2) {
      const hsize = u16(bytes, o);
      readExt(bytes, o + 26, u16(bytes, o + 24), info);
      dataStart = o + hsize;
    } else {
      break;
    }
    // Amiga LhA stores the file comment after a NUL in the name field
    const name = (info.dir ? `${info.dir}/` : '') + info.name.split('\0')[0].replace(/\\/g, '/');
    const end = Math.min(bytes.length, dataStart + packed);
    if (wanted(name) && size > 0) {
      try {
        let data = null;
        if (method === '-lh0-' || method === '-lz4-') data = bytes.slice(dataStart, dataStart + size);
        else if (method === '-lh1-') data = decodeLh1(bytes, dataStart, end, size);
        else if (METHODS[method]) data = decodeLh(bytes, dataStart, end, size, METHODS[method]);
        if (data) files.push({ name, data });
      } catch {
        /* damaged entry: skip it */
      }
    }
    o = dataStart + packed;
  }
  return files;
}

module.exports = { extractLha };
