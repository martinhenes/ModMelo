'use strict';
/*
  Turns a downloaded archive file into the music files inside it. Shared by the
  Electron main process and the Android build: Uint8Array in, [{ name, data }] out.
  ZIP (stored/deflate, via DecompressionStream) and LHA/LZH (./lha.js). A gzipped VGM
  (.vgz) comes out as the plain .vgm: the player reads the VGM header to send AdLib (OPL)
  logs to AdPlug and the rest to Game Music Emu, and cannot see it through gzip.
*/
const formats = require('../shared/formats');
const { extractLha } = require('./lha');

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function archiveKind(name, bytes) {
  // a song that is a zip itself (Renoise .xrns, played by an input plugin) is not unpacked
  const own = formats.extOf(name);
  if (own && own !== 'zip' && formats.trackKind(own).type === 'chip') return null;
  if (bytes && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) return 'zip';
  if (bytes && bytes.length > 22 && bytes[2] === 0x2d && bytes[3] === 0x6c && (bytes[4] === 0x68 || bytes[4] === 0x7a) && bytes[6] === 0x2d) return 'lha';
  const ext = formats.extOf(name);
  if (ext === 'vgz' && bytes && bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return 'vgz';
  if (ext === 'zip') return 'zip';
  if (ext === 'lha' || ext === 'lzh') return 'lha';
  return null;
}

/**
 * Amiga programs name modules with a prefix ("mod.Enigma", "med.song"); give such
 * files the usual suffix so the player recognises them. Returns the name unchanged
 * if it already ends in a playable extension.
 */
function playableName(name) {
  const base = name.split('/').pop();
  const fmt = formats.formatOf(base);
  if (!fmt) return null;
  if (formats.extOf(base) === fmt) return base;
  // Amiga style "mod.Title" -> "Title.mod"; other names keep theirs with the format added
  const m = /^([a-z0-9]{2,6})\.(.+)$/i.exec(base);
  if (m && formats.formatOf(`${m[1]}.x`) === fmt && !formats.formatOf(m[2])) return `${m[2]}.${fmt}`;
  // "song.s3m.xpk" -> "song.s3m"; another name of the format ("trash.mmd1") -> "trash.med"
  if (/\.xpk$/i.test(base)) return playableName(base.slice(0, -4));
  return `${base.replace(/\.[^.]+$/, '')}.${fmt}`;
}

async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const cancelled = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

async function extractZip(bytes, wanted, signal) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP: no central directory');
  const count = u16(bytes, eocd + 10);
  let o = u32(bytes, eocd + 16);
  const files = [];
  for (let k = 0; k < count && u32(bytes, o) === 0x02014b50; k++) {
    if (signal && signal.aborted) throw cancelled();
    const method = u16(bytes, o + 10);
    const csize = u32(bytes, o + 20);
    const size = u32(bytes, o + 24);
    const nlen = u16(bytes, o + 28);
    const xlen = u16(bytes, o + 30);
    const clen = u16(bytes, o + 32);
    const local = u32(bytes, o + 42);
    const name = new TextDecoder('latin1').decode(bytes.subarray(o + 46, o + 46 + nlen));
    o += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || !wanted(name) || u32(bytes, local) !== 0x04034b50) continue;
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    const raw = bytes.subarray(start, start + csize);
    try {
      if (method === 0) files.push({ name, data: raw.slice() });
      else if (method === 8) files.push({ name, data: (await inflateRaw(raw)).subarray(0, size) });
    } catch {
      /* damaged entry */
    }
  }
  return files;
}

/**
 * Music files inside an archive, renamed to playable names: [{ name, data }].
 * Returns null when `name`/`bytes` is not an archive. With an AbortSignal it stops
 * (throws an AbortError) when the signal is aborted.
 */
async function unpackMusic(name, bytes, signal) {
  const kind = archiveKind(name, bytes);
  if (!kind) return null;
  if (kind === 'vgz') {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const data = new Uint8Array(await new Response(stream).arrayBuffer());
      return [{ name: name.split('/').pop().replace(/\.vgz$/i, '.vgm'), data }];
    } catch {
      return [];
    }
  }
  const wanted = (n) => !!playableName(n);
  const files = kind === 'zip' ? await extractZip(bytes, wanted, signal) : extractLha(bytes, wanted);
  if (signal && signal.aborted) throw cancelled();
  const used = new Set();
  return files.filter((f) => !formats.otherFormat(f.name, f.data)).map((f) => {
    let out = playableName(f.name);
    for (let i = 2; used.has(out.toLowerCase()); i++) out = out.replace(/(\.[^.]+)$/, `-${i}$1`);
    used.add(out.toLowerCase());
    return { name: out, data: f.data };
  });
}

module.exports = { unpackMusic, archiveKind, playableName };
