'use strict';
/*
  Every tag of an audio file, for the "All tags" list on the Now Playing screen.
  Takes music-metadata's result and turns its native tags (ID3v2.x, ID3v1, APEv2,
  Vorbis comments, iTunes MP4 atoms, RIFF INFO…) into plain text rows, grouped by
  tag format and in file order. Shared by the desktop and Android APIs.
*/

// ID3v2 frame names (v2.2 three-letter ids map onto the same names)
const ID3 = {
  TIT1: 'Grouping', TIT2: 'Title', TIT3: 'Subtitle', TPE1: 'Artist', TPE2: 'Album artist', TPE3: 'Conductor',
  TPE4: 'Remixed by', TALB: 'Album', TCOM: 'Composer', TEXT: 'Lyricist', TCON: 'Genre', TRCK: 'Track',
  TPOS: 'Disc', TYER: 'Year', TDAT: 'Date', TIME: 'Time', TDRC: 'Recording time', TDRL: 'Release time',
  TDOR: 'Original release', TORY: 'Original year', TOAL: 'Original album', TOPE: 'Original artist',
  TOLY: 'Original lyricist', TENC: 'Encoded by', TSSE: 'Encoder settings', TDEN: 'Encoding time',
  TBPM: 'BPM', TKEY: 'Initial key', TLAN: 'Language', TLEN: 'Length (ms)', TMED: 'Media type',
  TMOO: 'Mood', TCOP: 'Copyright', TPRO: 'Produced', TPUB: 'Publisher', TOWN: 'File owner',
  TRSN: 'Radio station', TRSO: 'Station owner', TSRC: 'ISRC', TSOA: 'Album sort order',
  TSOP: 'Artist sort order', TSOT: 'Title sort order', TSO2: 'Album artist sort order',
  TSOC: 'Composer sort order', TCMP: 'Compilation', TFLT: 'File type', TIPL: 'Involved people',
  TMCL: 'Musicians', IPLS: 'Involved people', COMM: 'Comment', USLT: 'Lyrics', SYLT: 'Synced lyrics',
  APIC: 'Picture', PIC: 'Picture', TXXX: 'User text', WXXX: 'User URL', WCOM: 'Commercial URL',
  WCOP: 'Copyright URL', WOAF: 'Audio file URL', WOAR: 'Artist URL', WOAS: 'Audio source URL',
  WORS: 'Radio station URL', WPAY: 'Payment URL', WPUB: 'Publisher URL', PCNT: 'Play count',
  POPM: 'Rating', PRIV: 'Private', UFID: 'Unique file id', GEOB: 'Object', MCDI: 'CD identifier',
  CHAP: 'Chapter', CTOC: 'Table of contents', RVA2: 'Volume adjustment',
  // ID3v2.2
  TT1: 'Grouping', TT2: 'Title', TT3: 'Subtitle', TP1: 'Artist', TP2: 'Album artist', TP3: 'Conductor',
  TP4: 'Remixed by', TAL: 'Album', TCM: 'Composer', TXT: 'Lyricist', TCO: 'Genre', TRK: 'Track',
  TPA: 'Disc', TYE: 'Year', TEN: 'Encoded by', TSS: 'Encoder settings', TBP: 'BPM', TCR: 'Copyright',
  TPB: 'Publisher', COM: 'Comment', ULT: 'Lyrics', TXX: 'User text', WXX: 'User URL', CNT: 'Play count',
  POP: 'Rating'
};

// MP4 / iTunes atoms
const MP4 = {
  '©nam': 'Title', '©ART': 'Artist', aART: 'Album artist', '©alb': 'Album', '©wrt': 'Composer',
  '©gen': 'Genre', gnre: 'Genre', '©day': 'Year', trkn: 'Track', disk: 'Disc', '©cmt': 'Comment',
  '©lyr': 'Lyrics', '©too': 'Encoder', '©enc': 'Encoded by', cprt: 'Copyright', covr: 'Picture',
  tmpo: 'BPM', cpil: 'Compilation', '©grp': 'Grouping', desc: 'Description', ldes: 'Long description',
  soal: 'Album sort order', soar: 'Artist sort order', sonm: 'Title sort order'
};

// RIFF INFO chunks (WAV)
const RIFF = {
  INAM: 'Title', IART: 'Artist', IPRD: 'Album', ICMT: 'Comment', ICRD: 'Date', IGNR: 'Genre',
  ISFT: 'Software', ICOP: 'Copyright', IENG: 'Engineer', ITRK: 'Track', IPRT: 'Track', ISBJ: 'Subject'
};

function nameOf(format, id) {
  const f = String(format);
  const key = String(id);
  if (f.startsWith('ID3v2')) {
    // "TXXX:description" / "COMM:lang" style ids from some parsers
    const base = key.split(':')[0];
    return ID3[base] || '';
  }
  if (f === 'iTunes' || f === 'MP4') return MP4[key] || '';
  if (f === 'exif' || f === 'RIFF' || f === 'INFO') return RIFF[key] || '';
  return '';
}

const PIC_TYPES = ['Other', 'Icon', 'Other icon', 'Front cover', 'Back cover', 'Leaflet', 'Media', 'Lead artist', 'Artist',
  'Conductor', 'Band', 'Composer', 'Lyricist', 'Recording location', 'During recording', 'During performance', 'Video capture',
  'Bright fish', 'Illustration', 'Band logo', 'Publisher logo'];

const isBytes = (v) => v instanceof Uint8Array || (typeof ArrayBuffer !== 'undefined' && v instanceof ArrayBuffer);
const byteLen = (v) => (v instanceof ArrayBuffer ? v.byteLength : v.length);

function imageSize(d) {
  // PNG IHDR / JPEG SOFn: enough to say "600 × 600"
  if (d.length > 24 && d[0] === 0x89 && d[1] === 0x50) return `${(d[16] << 24) | (d[17] << 16) | (d[18] << 8) | d[19]} × ${(d[20] << 24) | (d[21] << 16) | (d[22] << 8) | d[23]}`;
  for (let i = 2; i + 9 < d.length && d[0] === 0xff; ) {
    if (d[i] !== 0xff) break;
    const m = d[i + 1];
    const len = (d[i + 2] << 8) | d[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return `${(d[i + 7] << 8) | d[i + 8]} × ${(d[i + 5] << 8) | d[i + 6]}`;
    i += 2 + len;
  }
  return '';
}

const kb = (n) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);

// One tag value as text
function show(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (isBytes(v)) return `‹${kb(byteLen(v))} binary›`;
  if (Array.isArray(v)) return v.map(show).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    // Picture (APIC, covr, METADATA_BLOCK_PICTURE)
    if (v.data && isBytes(v.data) && (v.format || v.type)) {
      const d = v.data instanceof Uint8Array ? v.data : new Uint8Array(v.data);
      const type = typeof v.type === 'number' ? PIC_TYPES[v.type] || '' : v.type || '';
      return [type, String(v.format || '').replace(/^image\//, '').toUpperCase(), imageSize(d), kb(d.length), v.description].filter(Boolean).join(' · ');
    }
    // Comment / lyrics / user text: { language, descriptor|description, text }
    if ('text' in v) {
      const label = [v.language && v.language !== 'XXX' ? v.language : '', v.descriptor || v.description].filter(Boolean).join(' ');
      const text = typeof v.text === 'string' ? v.text : show(v.text);
      return label ? `[${label}] ${text}` : text;
    }
    // Track / disc numbers
    if ('no' in v && 'of' in v) return v.no != null ? (v.of ? `${v.no} / ${v.of}` : String(v.no)) : '';
    // Rating (POPM)
    if ('rating' in v) return [v.email, v.rating != null ? `${v.rating}/255` : '', v.counter != null ? `${v.counter}×` : ''].filter(Boolean).join(' · ');
    // Private / unique id: owner + binary
    if ('owner_identifier' in v || 'owner' in v) return [v.owner_identifier || v.owner, v.data ? `‹${kb(byteLen(v.data))}›` : ''].filter(Boolean).join(' ');
    if ('url' in v) return [v.description, v.url].filter(Boolean).join(' · ');
    const parts = [];
    for (const [k, x] of Object.entries(v)) {
      const s = show(x);
      if (s) parts.push(`${k}: ${s}`);
    }
    return parts.join(' · ');
  }
  return String(v);
}

const LONG = 2000;
// music-metadata's names for some tag formats, as people know them
const GROUP_NAMES = { exif: 'RIFF INFO', vorbis: 'Vorbis comments', iTunes: 'MP4 / iTunes', asf: 'ASF / WMA', AIFF: 'AIFF' };

/*
  meta: music-metadata result. Returns
    { groups: [{ format, rows: [{ id, name, value }] }], format: [{ name, value }] }
*/
function allTags(meta) {
  const groups = [];
  for (const [format, tags] of Object.entries((meta && meta.native) || {})) {
    const rows = [];
    for (const t of tags || []) {
      let value = show(t.value).replace(/\u0000+/g, ' / ').trim();
      if (!value) continue;
      if (value.length > LONG) value = `${value.slice(0, LONG)}…`;
      // TXXX:description ids carry the description in the id
      const id = String(t.id);
      rows.push({ id, name: nameOf(format, id), value });
    }
    if (rows.length) groups.push({ format: GROUP_NAMES[format] || format, rows });
  }
  const f = (meta && meta.format) || {};
  const fmt = [
    ['Container', f.container],
    ['Codec', f.codec],
    ['Codec profile', f.codecProfile],
    ['Tool', f.tool],
    ['Tag types', (f.tagTypes || []).join(', ')],
    ['Sample rate', f.sampleRate ? `${f.sampleRate} Hz` : ''],
    ['Bit depth', f.bitsPerSample ? `${f.bitsPerSample} bit` : ''],
    ['Channels', f.numberOfChannels],
    ['Bitrate', f.bitrate ? `${Math.round(f.bitrate / 1000)} kbps` : ''],
    ['Lossless', typeof f.lossless === 'boolean' ? (f.lossless ? 'yes' : 'no') : ''],
    ['Duration', f.duration ? `${f.duration.toFixed(2)} s` : ''],
    ['Track gain', f.trackGain != null ? `${f.trackGain} dB` : ''],
    ['Album gain', f.albumGain != null ? `${f.albumGain} dB` : '']
  ]
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([name, value]) => ({ name, value: String(value) }));
  return { groups, format: fmt };
}

module.exports = { allTags };
