'use strict';
/*
  Search in an archive's full file list ("index"): Modland's allmods.zip, HVSC's
  Songlengths.md5, scene.org's filelist.txt.gz, Aminet's INDEX.gz.

  These lists are large (up to ~50 MB of text), so they are never held in memory.
  The platform keeps the downloaded file compressed (desktop: a file in user data,
  Android: Cache Storage) and ctx.indexText(spec) streams it back as decoded text
  chunks. Here the chunks are split into lines and matched one by one; only the
  best `KEEP` hits stay in memory. Shared by Electron and Android (no Node APIs).

  spec = { key, urls: [...], kind: 'zip' | 'gzip' | 'plain', encoding, maxAgeDays }
*/

const PAGE_SIZE = 100;
const KEEP = 1000; // best file hits kept for paging
const KEEP_DIRS = 40;

// ---------------------------------------------------------------------------
// ZIP: where the (first) entry's compressed data is. readRange(start, end) -> Uint8Array
// ---------------------------------------------------------------------------
async function zipEntryRange(readRange, size) {
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  // End of central directory record: last 22 bytes plus up to 64 KB of comment
  const tailStart = Math.max(0, size - 22 - 65535);
  const tail = await readRange(tailStart, size);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const cdOffset = u32(tail, eocd + 16);
  const cd = await readRange(cdOffset, cdOffset + 46);
  if (u32(cd, 0) !== 0x02014b50) throw new Error('bad zip directory');
  const method = u16(cd, 10);
  const compSize = u32(cd, 20);
  const localOffset = u32(cd, 42);
  const local = await readRange(localOffset, localOffset + 30);
  if (u32(local, 0) !== 0x04034b50) throw new Error('bad zip entry');
  const start = localOffset + 30 + u16(local, 26) + u16(local, 28);
  if (method !== 0 && method !== 8) throw new Error(`zip method ${method} not supported`);
  return { start, end: start + compSize, method };
}

// ---------------------------------------------------------------------------
// Lines from text chunks
// ---------------------------------------------------------------------------
async function* lines(chunks) {
  let rest = '';
  for await (const chunk of chunks) {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    for (const l of parts) yield l.endsWith('\r') ? l.slice(0, -1) : l;
  }
  if (rest) yield rest;
}

// ---------------------------------------------------------------------------
// Matching: every word of the query must occur (case-insensitive, "_" counts as a space).
// Punctuation is ignored as a fallback, so "4mat" finds "4-Mat" and "r-type" finds "RType".
// ---------------------------------------------------------------------------
const norm = (s) => String(s).toLowerCase().replace(/[_\s]+/g, ' ');
const bare = (s) => s.replace(/[^\p{L}\p{N}]+/gu, '');

function matcher(query) {
  const words = norm(query).split(' ').filter(Boolean);
  const bareWords = words.map(bare);
  return {
    words,
    test: (hay) => {
      const h = norm(hay);
      let hb = null;
      return words.every((w, i) => h.includes(w) || (bareWords[i] && (hb ??= bare(h)).includes(bareWords[i])));
    }
  };
}

const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const prettyPath = (p) => p.replace(/_/g, ' ').split('/').filter(Boolean).join(' / ');

/*
  Scan an index and return one page of results in the archive entry format.
    parse(line) -> null | { path, size?, info?, attach? }   path: '/'-separated, relative to the archive base
    opts.base   -> URL base that `path` (encoded) is appended to
    opts.dirs   -> also offer matching folders (as browsable entries)
    opts.dirPath(dir) -> the browse path of a folder (default: encoded path + '/')
    opts.keep(name) -> false to leave a file out (e.g. not music)
    opts.field(rec) -> the text the query must match (default: path and text); e.g. only the
                       artist folder when searching by composer
    opts.filter(rec) -> false to leave a record out (e.g. not of the years searched); with a
                       filter the query may be empty
    opts.random -> n: instead of searching, n files picked at random from the whole index
                   (the archive's dice: one pass, an even sample, only n kept in memory)
*/
async function searchIndex(ctx, spec, query, page, parse, opts) {
  if (typeof ctx.indexText !== 'function') throw new Error('search is not available here');
  if (opts.random) return randomFromIndex(ctx, spec, parse, opts);
  const m = matcher(query);
  // opts.filter(rec): only records it accepts; with one, an empty query lists them all
  if (!m.words.length && !opts.filter) return { entries: [], page: 1, pages: 1 };
  const files = [];
  const dirs = new Map();
  let total = 0;
  let worst = Infinity;

  for await (const line of lines(ctx.indexText(spec))) {
    const rec = parse(line);
    if (!rec || !rec.path) continue;
    if (opts.filter && !opts.filter(rec)) continue;
    if (!m.test(opts.field ? opts.field(rec) || '' : rec.path + (rec.text ? ' ' + rec.text : ''))) continue;
    const slash = rec.path.lastIndexOf('/');
    const name = rec.path.slice(slash + 1);
    const dir = slash > 0 ? rec.path.slice(0, slash) : '';
    // ctx.keepFile(name): the formats searched for; a folder shows when it has one of them
    if (ctx.keepFile && !ctx.keepFile(name)) continue;

    // The highest folder whose own path matches the whole query (an artist, a format…)
    if (opts.dirs && dirs.size < KEEP_DIRS && dir) {
      const segs = dir.split('/');
      for (let i = segs.length; i > 0; i--) {
        const d = segs.slice(0, i).join('/');
        if (!m.test(d)) break;
        if (!m.test(segs.slice(0, i - 1).join('/')) || i === 1) {
          if (!dirs.has(d)) dirs.set(d, true);
          break;
        }
      }
    }
    if (opts.keep && !opts.keep(name)) continue;
    total++;
    // Rank: all words in the file name (or its description) first
    const score = m.test(name + (rec.text ? ' ' + rec.text : '')) ? 2 : 1;
    if (files.length >= KEEP && score <= worst) continue;
    const entry = {
      kind: 'file',
      name,
      url: opts.base + encPath(rec.path),
      size: rec.size != null ? rec.size : null,
      info: rec.info != null ? rec.info : prettyPath(dir)
    };
    if (rec.attach) rec.attach(entry);
    files.push({ score, entry });
    if (files.length > KEEP) {
      // Drop one of the lowest-ranked hits (the latest of them keeps file order stable)
      let k = files.length - 1;
      for (let i = files.length - 1; i >= 0; i--) if (files[i].score < files[k].score) k = i;
      files.splice(k, 1);
    }
    if (files.length >= KEEP) worst = Math.min(...files.map((f) => f.score));
  }

  files.sort((a, b) => b.score - a.score);
  const dirEntries = page === 1
    ? [...dirs.keys()].map((d) => {
        const i = d.lastIndexOf('/');
        return { kind: 'dir', name: d.slice(i + 1).replace(/_/g, ' '), path: opts.dirPath ? opts.dirPath(d) : encPath(d) + '/', info: i > 0 ? prettyPath(d.slice(0, i)) : '' };
      })
    : [];
  const pages = Math.max(1, Math.ceil(files.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  return {
    entries: [...dirEntries, ...files.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE).map((f) => f.entry)],
    page: p,
    pages,
    total
  };
}

// opts.random files of the index at random (reservoir sampling), in the entry format above
async function randomFromIndex(ctx, spec, parse, opts) {
  const n = opts.random;
  const pick = [];
  let seen = 0;
  for await (const line of lines(ctx.indexText(spec))) {
    const rec = parse(line);
    if (!rec || !rec.path) continue;
    if (opts.filter && !opts.filter(rec)) continue;
    const slash = rec.path.lastIndexOf('/');
    const name = rec.path.slice(slash + 1);
    if (opts.keep && !opts.keep(name)) continue;
    if (opts.wanted && !opts.wanted(name)) continue;
    const entry = {
      kind: 'file',
      name,
      url: opts.base + encPath(rec.path),
      size: rec.size != null ? rec.size : null,
      info: rec.info != null ? rec.info : prettyPath(slash > 0 ? rec.path.slice(0, slash) : '')
    };
    // attach may fill the entry in from the lines that follow (HVSC lengths)
    if (rec.attach) rec.attach(entry);
    seen++;
    if (pick.length < n) pick.push(entry);
    else {
      const j = Math.floor(Math.random() * seen);
      if (j < n) pick[j] = entry;
    }
  }
  return { entries: pick, page: 1, pages: 1, total: seen };
}

module.exports = { zipEntryRange, lines, matcher, searchIndex, PAGE_SIZE };
