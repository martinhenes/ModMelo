'use strict';
/*
  Format tables and header parsing shared by the Electron main process and the
  Android build (no Node.js APIs: everything works on Uint8Array bytes).
*/

// Formats played by WebAssembly engines in the renderer (list follows Open Cubic Player).
// 'openmpt' = tracker modules with pattern view; the rest run in chip.worker.js.
const ENGINE_FORMATS = {
  // tracker modules (prorunner musx coco: libxmp only, uni: libmikmod only, see TRK_ONLY_XMP and
  // TRK_ONLY_MIKMOD in the renderer; ftm: Face The Music, see otherFormat; Brian Postma's
  // SoundMon 1.0, 2.0/2.1 "V.2" and 2.2 "V.3" (bp, also as a "bp." / "bp3." prefix): its own player)
  openmpt: 'mod xm s3m it mptm 669 med mtm okt stm ult far ams dmf mdl nst ptm wow umx dbm dsm psm gdm digi symmod mt2 sfx dsym amf mo3 ftm gt2 gtk gmc c67 mms puma tcb musx coco uni prorunner bp bp1 bp2 bp3',
  gme: 'nsf nsfe gbs gym hes kss spc vgm vgz ay',
  // Atari 8-bit (ASAP is the reference SAP player, type D digimusic included; Atari "fc" is left to TFMX)
  asap: 'sap cmc cm3 cmr cms dmc dlt mpt mpd md1 md2 rmt tmc tm8 tm2',
  sidplayfp: 'sid psid rsid',
  adplug: 'a2m a2t adl amd bam bmf cff cmf d00 dfm dmo dro dtm got hsc hsq sqx sdb agd ha2 hsp imf wlf adlib jbm ksm lds m mad mdi mid sci laa mkj msc mtk mtr mus mdy ims pis plx rac raw rad rix mkf rol sa2 sat sng sop xad xms xsm',
  hively: 'hvl ahx',
  // Hippel TFMX (+ COSO, 7V), Future Composer, MCMD, Huelsbeck TFMX (mdat + smpl), Dynamic Synthesizer
  tfmx: 'tfx tfm mdat tfmx hip hipc hip7 mcmd fc fc3 fc4 fc13 fc14 smod sog soc s7g dns',
  stsound: 'ym',
  // ZX Spectrum Pro Tracker 3 / Vortex Tracker II
  pt3: 'pt3',
  // ZX Spectrum AY register dumps and Fuxoft AY Language
  ayreg: 'psg vtx fxm',
  // ZX Spectrum tracker modules (Pro Sound Maker's .psm is left to Epic's PSM)
  zxtune: 'pt1 pt2 stc st1 st3 st13 stp stp2 asc as0 sqt psc ftc gtr',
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

// Formats of the external input plugins that are on (extplugins.js in the renderer): ext ->
// engine 'plugin:<id>', and their names. The app's own engines keep their formats.
const PLUGIN_EXTS = new Map();
function setPluginFormats(map, names = {}) {
  for (const [ext, engine] of PLUGIN_EXTS) {
    if (ENGINE_BY_EXT.get(ext) === engine) ENGINE_BY_EXT.delete(ext);
    if (FORMAT_NAMES[ext] === PLUGIN_EXTS_NAMES.get(ext)) delete FORMAT_NAMES[ext];
  }
  PLUGIN_EXTS.clear();
  PLUGIN_EXTS_NAMES.clear();
  for (const [ext, engine] of Object.entries(map || {})) {
    if (!/^[a-z0-9]{1,10}$/.test(ext) || !/^plugin:[a-z0-9._-]+$/.test(engine) || ENGINE_BY_EXT.has(ext)) continue;
    ENGINE_BY_EXT.set(ext, engine);
    PLUGIN_EXTS.set(ext, engine);
    if (names[ext] && !FORMAT_NAMES[ext]) {
      FORMAT_NAMES[ext] = String(names[ext]);
      PLUGIN_EXTS_NAMES.set(ext, FORMAT_NAMES[ext]);
    }
  }
}
const PLUGIN_EXTS_NAMES = new Map();

// Tracker modules known by more than their extension
const MODULE_NAMES = {
  okt: 'Oktalyzer', sfx: 'SoundFX', dsym: 'Digital Symphony', mo3: 'MO3', ftm: 'Face The Music', gt2: 'Graoumf Tracker 2',
  gtk: 'Graoumf Tracker', gmc: 'Game Music Creator', c67: 'Composer 670', mms: 'MultiMedia Sound', puma: 'Pumatracker',
  tcb: 'TCB Tracker', musx: 'Archimedes Tracker', coco: 'Coconizer', uni: 'MikMod UNITRK'
};

const FORMAT_NAMES = {
  sid: 'Commodore 64 SID', psid: 'Commodore 64 SID', rsid: 'Commodore 64 RSID',
  nsf: 'Nintendo NSF', nsfe: 'Nintendo NSFe', gbs: 'Game Boy GBS', gym: 'Sega Genesis GYM',
  hes: 'PC Engine HES', kss: 'MSX KSS', sap: 'Atari 8-bit SAP', cmc: 'Chaos Music Composer', rmt: 'Raster Music Tracker', tmc: 'Theta Music Composer', mpt: 'Music ProTracker', spc: 'Super Nintendo SPC',
  vgm: 'Video Game Music', vgz: 'Video Game Music', ay: 'ZX Spectrum AY', ym: 'Atari ST YM',
  sndh: 'Atari ST SNDH', hvl: 'HivelyTracker', ahx: 'AHX', mp1: 'MPEG-1 Layer I',
  mp2: 'MPEG-1 Layer II', wv: 'WavPack', spx: 'Speex', qoa: 'QOA',
  pt3: 'Pro Tracker 3 (ZX Spectrum)', psg: 'ZX Spectrum PSG', vtx: 'Vortex VTX', fxm: 'Fuxoft AY Language',
  pt1: 'Pro Tracker 1 (ZX Spectrum)', pt2: 'Pro Tracker 2 (ZX Spectrum)', stc: 'Sound Tracker (ZX Spectrum)', st1: 'Sound Tracker (ZX Spectrum)',
  st3: 'Sound Tracker 3 (ZX Spectrum)', st13: 'Sound Tracker 3 (ZX Spectrum)', stp: 'Sound Tracker Pro (ZX Spectrum)', stp2: 'Sound Tracker Pro (ZX Spectrum)',
  asc: 'ASC Sound Master (ZX Spectrum)', as0: 'ASC Sound Master (ZX Spectrum)', sqt: 'SQ Tracker (ZX Spectrum)', psc: 'Pro Sound Creator (ZX Spectrum)',
  ftc: 'Fast Tracker (ZX Spectrum)', gtr: 'Global Tracker (ZX Spectrum)',
  tfx: 'TFMX', tfm: 'TFMX', mdat: 'TFMX', tfmx: 'TFMX', dns: 'Dynamic Synthesizer', mcmd: 'MCMD',
  hip: 'Hippel TFMX', sog: 'Hippel TFMX', hipc: 'Hippel COSO', soc: 'Hippel COSO', hip7: 'Hippel 7V', s7g: 'Hippel 7V',
  fc: 'Future Composer', fc3: 'Future Composer', fc4: 'Future Composer', fc13: 'Future Composer', fc14: 'Future Composer', smod: 'Future Composer'
};

// The formats by platform, for the filter of the archive search (renderer: archivesView). One item
// is one or more extensions shown as its first one; its name there is the item's id. Every format
// the app plays is in one of them. Ids that are no extension: zxrec (ZX-Art's recordings of tunes
// no player here plays), opl (VGM logs of AdLib music), pack (archives with music inside) and
// other (the rest: formats of the plugins, files the app does not play).
const FORMAT_GROUPS = Object.entries({
  amiga: 'mod nst,med,okt,sfx,dbm,digi,symmod,puma,gmc,prorunner,ftm,mms,ahx,hvl,bp bp1 bp2 bp3,tfx tfm mdat tfmx,hip sog,hipc soc,hip7 s7g,fc fc3 fc4 fc13 fc14 smod,mcmd,dns',
  pc: 'xm,s3m,it mptm,mo3,stm,mtm,669,ult,far,ams,amf,dmf,mdl,ptm,wow,umx,dsm,psm,gdm,mt2,c67,uni',
  c64: 'sid psid rsid',
  atari: 'sap,cmc cm3 cmr cms dmc,dlt,mpt mpd,md1 md2,rmt,tmc tm8 tm2,ym,sndh,tcb,gt2 gtk,musx,coco,dsym',
  zx: 'pt3,pt2,pt1,stc st1 st3 st13,stp stp2,asc as0,sqt,psc,ftc,gtr,ay,psg,vtx,fxm,zxrec',
  console: 'nsf nsfe,spc,gbs,gym,vgm vgz,hes,kss',
  adlib: 'opl,mid mdi,rol,imf wlf,adl,a2m a2t,rad,d00,cmf,hsc hsq hsp,amd,bam,bmf,cff,dfm,dmo,dro,dtm,got,sqx,sdb,agd,ha2,adlib,jbm,ksm,lds,m,mad,sci,laa,mkj,msc,mtk,mtr,mus,mdy,ims,pis,plx,rac,raw,rix,mkf,sa2,sat,sng,sop,xad,xms,xsm',
  rec: 'mp3,ogg oga,flac,m4a mp4 aac,opus,wav,webm weba,mp1 mp2,wv,spx,qoa',
  other: 'other',
  pack: 'pack'
}).map(([id, list]) => ({ id, items: list.split(',').map((x) => x.split(' ')) }));
const ITEM_OF = new Map(FORMAT_GROUPS.flatMap((g) => g.items.flatMap((x) => x.map((ext) => [ext, x[0]]))));

/** The item of FORMAT_GROUPS an archive's entry (or a file's name) belongs to */
function formatItem(e) {
  if (typeof e === 'string') e = { name: e };
  if (e.item) return e.item; // the archive knows better than the file's name
  if (e.stream) return 'mp3'; // a whole show (SceneSat)
  const name = e.fileName || e.name;
  return ITEM_OF.get(formatOf(name)) || (isPackage(name) ? 'pack' : 'other');
}

/** Lowercase extension without the dot ("song.MOD" -> "mod"). */
function extOf(name) {
  const m = /\.([^./\\]+)$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

function isAudioExt(ext) {
  return ENGINE_BY_EXT.has(ext) || Object.prototype.hasOwnProperty.call(NATIVE_AUDIO, ext);
}

// Other names of a format, as an extension or an Amiga-style prefix ("OSS.song", "ok.jimi"):
// OctaMED (MMD0–3, SoundStudio), Oktalyzer, StarTrekker/FastTracker 1 MODs, AHX (formerly THX)
const FORMAT_ALIASES = {
  mmd0: 'med', mmd1: 'med', mmd2: 'med', mmd3: 'med', oss: 'med', ocss: 'med', med6: 'med', med8: 'med',
  ok: 'okt', okta: 'okt', dsyn: 'dsym', fst: 'mod', thx: 'ahx', pru1: 'prorunner', pru2: 'prorunner'
};
// Not music even when the name starts like a format ("it.txt", "mod.info")
const NOT_MUSIC = new Set('txt nfo diz doc ini info md pdf htm html jpg jpeg png gif iff ilbm lha lzh zip exe samp smpl sam smp'.split(' '));
// Extensions that are never an Amiga-style prefix ("uni.dat", "coco.names" are not music)
const NO_PREFIX = new Set('dsym dsyn amf mo3 gt2 gtk c67 mms musx coco uni pt1 pt2 stc st1 st3 st13 stp stp2 asc as0 sqt psc ftc gtr'.split(' '));
const knownFormat = (s) => (isAudioExt(s) ? s : FORMAT_ALIASES[s] || '');

/**
 * The format a file is played as ('' when it is not music the app plays): its extension,
 * an alias of it, or the Amiga-style prefix ("XM.song", "MED.title"). XPK-packed modules
 * ("song.s3m.xpk") are unpacked by libopenmpt, so they count as the format inside.
 */
function formatOf(name) {
  let base = String(name || '').split(/[\\/]/).pop();
  if (/\.xpk$/i.test(base)) {
    base = base.slice(0, -4);
    const inner = formatOf(base);
    return ENGINE_BY_EXT.get(inner) === 'openmpt' ? inner : '';
  }
  const ext = extOf(base);
  const byExt = knownFormat(ext);
  if (byExt) return byExt;
  if (NOT_MUSIC.has(ext)) return '';
  const m = /^([a-z0-9]{2,6})\.(.+)$/i.exec(base);
  const prefix = m ? m[1].toLowerCase() : '';
  return prefix && !NO_PREFIX.has(prefix) ? knownFormat(prefix) : '';
}

/**
 * A file whose name says a format the app plays, but which is another one: ".ftm" is Face The
 * Music (Amiga, played) and FamiTracker (NES, not played), ".asc" is ASC Sound Master (ZX
 * Spectrum) and plain text (signatures, AsciiDoc). mayBeOther(name): its content has to
 * be looked at; otherFormat(name, bytes): the first OTHER_HEAD bytes say it is the other one;
 * otherByUrl(url): an archive's folder says so before anything is downloaded.
 */
const OTHER_HEAD = 32;
const mayBeOther = (name) => ['ftm', 'asc'].includes(formatOf(name));
function otherFormat(name, bytes) {
  if (!mayBeOther(name)) return false;
  const head = latin1(bytes, 0, OTHER_HEAD);
  // a module has its tempo and offsets there, never text alone
  return formatOf(name) === 'ftm' ? /^(Dn-)?FamiTracker /.test(head) : /^[\t\n\r\x20-\xff]*$/.test(head);
}
const otherByUrl = (url) => /\/FamiTracker\/.*\.ftm$/i.test(String(url || ''));

/**
 * Possible names of the sample file that goes with a two-file song (Huelsbeck TFMX,
 * Dynamic Synthesizer): "mdat.X" -> "smpl.X", "X.mdat" -> "X.smpl", "X.tfx" -> "X.sam".
 * Empty for every other file. The prefix keeps its case ("MDAT.X" -> "SMPL.X").
 */
function sampleFileNames(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const pre = /^(mdat|mdst|dns)\.(.+)$/i.exec(base);
  if (pre) {
    const p = pre[1].toLowerCase();
    const want = p === 'dns' ? 'smp' : p === 'mdst' ? 'smst' : 'smpl';
    return [(pre[1] === pre[1].toUpperCase() ? want.toUpperCase() : want) + '.' + pre[2]];
  }
  const m = /^(.+)\.(mdat|tfx|tfm|tfmx)$/i.exec(base);
  if (m) return [`${m[1]}.smpl`, `${m[1]}.sam`, `${m[1]}.SMPL`, `${m[1]}.SAM`];
  return [];
}

// The sample file's URLs next to a song's URL (same folder)
function sampleFileUrls(url) {
  const m = /^(.*\/)([^/?#]+)$/.exec(String(url || ''));
  if (!m) return [];
  let name;
  try {
    name = decodeURIComponent(m[2]);
  } catch {
    return [];
  }
  return sampleFileNames(name).map((n) => m[1] + encodeURIComponent(n));
}

// Archives the app unpacks (the music inside is added): ZIP and Amiga LHA / LZH
const PACKAGE_EXTS = ['zip', 'lha', 'lzh'];
const isPackage = (name) => PACKAGE_EXTS.includes(extOf(String(name || '').split(/[\\/]/).pop()));

// What folder scans let through (the app then checks formatOf / isPackage): extensions,
// archives, and prefixes as "xm."
function scanPatterns() {
  const names = [...ENGINE_BY_EXT.keys(), ...Object.keys(NATIVE_AUDIO), ...Object.keys(FORMAT_ALIASES)];
  return [...names, 'xpk', ...PACKAGE_EXTS, ...names.map((n) => `${n}.`)];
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
  let codec = MODULE_NAMES[ext.toLowerCase()] || `${EXT} module`;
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
  } else if (/^BP\d?$/.test(EXT) && /^(BPSM|V\.[23])/.test(latin1(bytes, 26, 30))) {
    title = cstr(bytes, 0, 26);
    const v = latin1(bytes, 26, 29);
    codec = v === 'V.3' ? 'BP SoundMon 3' : v === 'V.2' ? 'BP SoundMon 2' : 'BP SoundMon 1';
    channels = 4;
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
  FORMAT_GROUPS,
  formatItem,
  ENGINE_FORMATS,
  NATIVE_AUDIO,
  ENGINE_BY_EXT,
  FORMAT_NAMES,
  extOf,
  isAudioExt,
  formatOf,
  OTHER_HEAD,
  mayBeOther,
  otherFormat,
  otherByUrl,
  scanPatterns,
  PACKAGE_EXTS,
  isPackage,
  sampleFileNames,
  sampleFileUrls,
  trackKind,
  setPluginFormats,
  moduleHeader,
  chipHeader,
  parsePlaylistText
};
