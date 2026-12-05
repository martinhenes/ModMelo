'use strict';
/*
  Format tables and header parsing shared by the Electron main process and the
  Android build (no Node.js APIs: everything works on Uint8Array bytes).
*/

// Formats played by WebAssembly engines in the renderer (list follows Open Cubic Player).
// 'openmpt' = tracker modules with pattern view; the rest run in chip.worker.js.
const ENGINE_FORMATS = {
  openmpt: 'mod xm s3m it mptm 669 med mtm okt stm ult far ams dmf mdl nst ptm wow umx dbm dsm psm gdm',
  gme: 'nsf nsfe gbs gym hes kss sap spc vgm vgz ay',
  sidplayfp: 'sid psid rsid',
  adplug: 'a2m a2t adl amd bam bmf cff cmf d00 dfm dmo dro dtm got hsc hsq sqx sdb agd ha2 hsp imf wlf adlib jbm ksm lds m mad mdi mid sci laa mkj msc mtk mtr mus mdy ims pis plx rac raw rad rix mkf rol sa2 sat sng sop xad xms xsm',
  hively: 'hvl ahx',
  stsound: 'ym',
  psgplay: 'sndh',
  decoders: 'mp1 mp2 wv spx qoa'
};

// Played natively by Chromium
const NATIVE_AUDIO = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  webm: 'audio/webm',
  weba: 'audio/webm'
};

const ENGINE_BY_EXT = new Map();
for (const [engine, list] of Object.entries(ENGINE_FORMATS)) {
  for (const ext of list.split(' ')) ENGINE_BY_EXT.set(ext, engine);
}

const FORMAT_NAMES = {
  sid: 'Commodore 64 SID', psid: 'Commodore 64 SID', rsid: 'Commodore 64 RSID',
  nsf: 'Nintendo NSF', nsfe: 'Nintendo NSFe', gbs: 'Game Boy GBS', gym: 'Sega Genesis GYM',
  hes: 'PC Engine HES', kss: 'MSX KSS', sap: 'Atari 8-bit SAP', spc: 'Super Nintendo SPC',
  vgm: 'Video Game Music', vgz: 'Video Game Music', ay: 'ZX Spectrum AY', ym: 'Atari ST YM',
  sndh: 'Atari ST SNDH', hvl: 'HivelyTracker', ahx: 'AHX', mp1: 'MPEG-1 Layer I',
  mp2: 'MPEG-1 Layer II', wv: 'WavPack', spx: 'Speex', qoa: 'QOA'
};

/** Lowercase extension without the dot ("song.MOD" -> "mod"). */
function extOf(name) {
  const m = /\.([^./\\]+)$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

function isAudioExt(ext) {
  return ENGINE_BY_EXT.has(ext) || Object.prototype.hasOwnProperty.call(NATIVE_AUDIO, ext);
}

/** Track type for a file: 'module' (libopenmpt), 'chip' (worker engine) or 'local' (Chromium). */
function trackKind(ext) {
  const engine = ENGINE_BY_EXT.get(ext);
  if (engine === 'openmpt') return { type: 'module' };
  if (engine) return { type: 'chip', engine };
  return { type: 'local' };
}

function latin1(bytes, a, b) {
  let s = '';
  for (let i = a; i < Math.min(b, bytes.length); i++) s += String.fromCharCode(bytes[i]);
  return s;
}

const cstr = (bytes, a, b) => latin1(bytes, a, b).replace(/\0.*$/s, '').trim();
const u32 = (bytes, o) => (o + 4 <= bytes.length ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0 : 0);

/** Title/format of tracker modules from the first 1084 bytes. */
function moduleHeader(bytes, ext) {
  const EXT = ext.toUpperCase();
  let title = '';
  let codec = `${EXT} module`;
  let channels = null;
  if (latin1(bytes, 0, 17) === 'Extended Module: ') {
    title = cstr(bytes, 17, 37);
    codec = 'FastTracker 2 XM';
  } else if (latin1(bytes, 0, 4) === 'IMPM') {
    title = cstr(bytes, 4, 30);
    codec = 'Impulse Tracker IT';
  } else if (latin1(bytes, 44, 48) === 'SCRM') {
    title = cstr(bytes, 0, 28);
    codec = 'Scream Tracker S3M';
  } else if (EXT === 'MOD') {
    title = cstr(bytes, 0, 20);
    const tag = latin1(bytes, 1080, 1084);
    if (/^(M\.K\.|M!K!|FLT4|4CHN)$/.test(tag)) channels = 4;
    else if (/^\dCHN$/.test(tag)) channels = Number(tag[0]);
    else if (/^\d\dCH$/.test(tag)) channels = Number(tag.slice(0, 2));
    else if (['FLT8', 'OCTA', 'OKTA', 'CD81'].includes(tag)) channels = 8;
    codec = channels === 4 ? 'ProTracker MOD' : 'MOD';
  }
  return { ok: true, title: title || null, codec, container: EXT, channels, module: true };
}

/** Title/author of chip formats from the first 256 bytes (+ OPL VGM detection). */
function chipHeader(bytes, ext) {
  const engine = ENGINE_BY_EXT.get(ext);
  const res = {
    ok: true,
    chip: true,
    codec: FORMAT_NAMES[ext] || (engine === 'adplug' ? `AdLib ${ext.toUpperCase()}` : ext.toUpperCase()),
    container: ext.toUpperCase()
  };
  const magic = latin1(bytes, 0, 4);
  if ((magic === 'PSID' || magic === 'RSID') && /^(sid|psid|rsid)$/.test(ext)) {
    Object.assign(res, { title: cstr(bytes, 0x16, 0x36), artist: cstr(bytes, 0x36, 0x56), year: cstr(bytes, 0x56, 0x76) });
  } else if (latin1(bytes, 0, 5) === 'NESM\x1a') {
    Object.assign(res, { title: cstr(bytes, 0x0e, 0x2e), artist: cstr(bytes, 0x2e, 0x4e), year: cstr(bytes, 0x4e, 0x6e) });
  } else if (latin1(bytes, 0, 3) === 'GBS') {
    Object.assign(res, { title: cstr(bytes, 0x10, 0x30), artist: cstr(bytes, 0x30, 0x50), year: cstr(bytes, 0x50, 0x70) });
  } else if (latin1(bytes, 0, 27) === 'SNES-SPC700 Sound File Data') {
    Object.assign(res, { title: cstr(bytes, 0x2e, 0x4e), album: cstr(bytes, 0x4e, 0x6e), artist: cstr(bytes, 0xb1, 0xd1) });
  } else if (magic === 'Vgm ' && ext === 'vgm') {
    // AdLib VGM logs (YM3812 / YMF262 only) are played by AdPlug like in OCP;
    // Game Music Emu handles the Sega/SN76489 ones.
    const ver = u32(bytes, 0x08);
    const clock = (o) => u32(bytes, o) & 0x3fffffff;
    const opl = ver >= 0x151 && (clock(0x50) || clock(0x5c));
    if (opl && !clock(0x0c) && !clock(0x2c)) {
      res.engine = 'adplug';
      res.codec = clock(0x5c) ? 'VGM (Yamaha OPL3)' : 'VGM (Yamaha OPL2)';
    }
  }
  for (const k of ['title', 'artist', 'album', 'year']) if (!res[k]) delete res[k];
  return res;
}

/** First stream URL in a .pls / .m3u / .asx / .xspf radio playlist. */
function parsePlaylistText(text) {
  const pls = text.match(/^\s*File\d+\s*=\s*(\S+)/im);
  if (pls) return pls[1].trim();
  const asx = text.match(/<ref\s+href\s*=\s*"([^"]+)"/i) || text.match(/<location>\s*([^<\s]+)\s*<\/location>/i);
  if (asx) return asx[1].trim();
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (/^https?:\/\//i.test(l)) return l;
  }
  return null;
}

module.exports = {
  ENGINE_FORMATS,
  NATIVE_AUDIO,
  ENGINE_BY_EXT,
  FORMAT_NAMES,
  extOf,
  isAudioExt,
  trackKind,
  moduleHeader,
  chipHeader,
  parsePlaylistText
};
