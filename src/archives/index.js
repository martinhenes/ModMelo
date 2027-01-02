'use strict';
/*
  Online music archives shown on the Archives screen. Each provider in ./providers
  lists folders/files of one site (see README-provider.md); listings are fetched by
  the main process (Android: native HTTP), so there are no CORS limits, and cached
  for a few minutes. Downloading and unpacking happen in tauri-api.js / android-api.js.
*/
// Static requires so the Android build can bundle the providers (esbuild)
const PROVIDERS = [
  () => require('./providers/playlists.js'),
  () => require('./providers/modarchive.js'),
  () => require('./providers/modland.js'),
  () => require('./providers/aminet.js'),
  () => require('./providers/sceneorg.js'),
  () => require('./providers/scenesat.js'),
  () => require('./providers/amigaremix.js'),
  () => require('./providers/kwed.js'),
  () => require('./providers/remix64.js'),
  () => require('./providers/hvsc.js'),
  () => require('./providers/cztunes.js'),
  () => require('./providers/zxart.js'),
  () => require('./providers/amp.js'),
  () => require('./providers/asma.js'),
  () => require('./providers/opl.js')
];
const formats = require('../shared/formats');
const { playableName } = require('./unpack');
const { matcher } = require('./textindex');
const { ratingFor, brief } = require('./ratings');
const { cleanYears } = require('./years');

const CACHE_MS = 5 * 60 * 1000;
// The dice: how long one archive may take to choose its songs (an index downloaded the first
// time takes longest), and how many songs one stop of a walk through the folders gives
const RANDOM_MS = 60 * 1000;
const WALK_TAKE = 4;
const PACKAGES = new Set(['lha', 'lzh', 'zip']);
const CACHE_MAX = 200;
// Ratings change slowly and the lists ask for one a song: kept longer, apart from the listings
const RATE_MS = 6 * 60 * 60 * 1000;
const RATE_MAX = 3000;

// A search text as archives can take it. Song titles carry separators ("Double Dragon II -
// Atmosphere") and sites read some characters as operators: a dash before a word excludes it
// (Amiga Remix, KWED), quotes, brackets, + * ~ < > @ change the search. Those go; a dash inside
// a word ("R-Type", "4-Mat") stays.
function tidyQuery(q) {
  return String(q || '')
    .replace(/["“”„«»()[\]{}<>*+~@|]+/g, ' ')
    .replace(/(^|\s)[-–—:/,;.!?&]+(?=\s|$)/g, '$1')
    .replace(/(^|\s)[-–—]+(?=\S)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// ctx = { fetchText(url), fetchJson(url), services } (services: src/services)
function createArchives(ctx) {
  const providers = [];
  for (const load of PROVIDERS) {
    try {
      const p = load();
      // enabled: false keeps a provider out until it may be used (see amp.js)
      if (p && p.id && typeof p.list === 'function' && p.enabled !== false) providers.push(p);
    } catch (err) {
      console.warn(`[archives] provider not available: ${err.message}`);
    }
  }
  const byId = (id) => providers.find((p) => p.id === id);
  const allowedUrl = (p, url) => {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && (p.hosts || []).includes(u.hostname);
    } catch {
      return false;
    }
  };
  // The formats an archive has (p.items; '@zx': all of a group), [] when it may have any
  const itemsOf = (p) => (p.items || []).flatMap((x) => (x[0] === '@' ? formats.FORMAT_GROUPS.find((g) => g.id === x.slice(1)).items.map((i) => i[0]) : [x]));
  const cache = new Map();
  const rates = new Map(); // `${quick}|${id}|${url}` -> { at, data }

  async function cached(key, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
    const data = await fn();
    cache.set(key, { at: Date.now(), data });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return data;
  }

  const shuffled = (a) => {
    const out = [...a];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };

  // A walk through an archive's folders at random: from the top, a random folder (and a
  // random page of a long one) until a page with songs, of which a few are taken; again until
  // there are `n`. The listings come from the same cache as browsing.
  async function walk(p, n, started) {
    const out = [];
    const seen = new Set();
    const page = async (path, pg) => clean(await cached(`${p.id}|${path}|${pg}`, () => p.list(ctx, path, pg)), p);
    for (let tries = 0; out.length < n && tries < n * 2 && Date.now() - started < RANDOM_MS; tries++) {
      let path = '';
      for (let depth = 0; depth < 8; depth++) {
        let res;
        try {
          res = await page(path, 1);
          if (res.pages > 1) {
            const pg = 1 + Math.floor(Math.random() * res.pages);
            if (pg > 1) res = await page(path, pg);
          }
        } catch (err) {
          // a folder that does not answer: another way next time; nothing answers at all: give up
          if (!path) throw err;
          break;
        }
        const files = res.entries.filter((e) => e.kind === 'file' && e.playable && !seen.has(e.url));
        const dirs = res.entries.filter((e) => e.kind === 'dir');
        if (files.length && (!dirs.length || Math.random() * (files.length + dirs.length) < files.length)) {
          for (const f of shuffled(files).slice(0, WALK_TAKE)) {
            seen.add(f.url);
            out.push(f);
          }
          break;
        }
        if (!dirs.length) break;
        path = dirs[Math.floor(Math.random() * dirs.length)].path;
      }
    }
    return out;
  }

  const clean = (res, p) => ({
    ok: true,
    archiveId: p.id,
    page: Math.max(1, Number(res.page) || 1),
    pages: Math.max(1, Number(res.pages) || 1),
    playlist: res.playlist || null,
    entries: (res.entries || [])
      .filter((e) => e && e.name && (e.kind === 'dir' ? typeof e.path === 'string' : /^https:\/\//.test(e.url || '')))
      // A file from another archive (online playlists) is downloaded through that archive,
      // so it must be one this build has and the URL one of its hosts
      .filter((e) => e.kind === 'dir' || !e.archiveId || e.archiveId === p.id || (byId(e.archiveId) && allowedUrl(byId(e.archiveId), e.url)))
      .map((e) => {
        if (e.kind === 'dir') return e;
        // A whole show played from its site (SceneSat), only from the hosts the archive declares
        if (e.stream) return { ...e, ext: '', pack: false, playable: allowedUrl(p, e.url) };
        // What the player can do with the file: play it, or unpack the music inside
        const fname = e.fileName || e.name;
        const ext = formats.extOf(fname);
        const pack = PACKAGES.has(ext);
        return { ...e, ext, pack, playable: pack || (!!playableName(fname) && !formats.otherByUrl(e.url)) };
      })
  });

  return {
    // Hidden providers (the online playlists, shown on the Playlist screen) are only browsed
    list() {
      return providers.filter((p) => !p.hidden).map((p) => ({
        id: p.id,
        name: p.name,
        tagline: p.tagline || '',
        homepage: p.homepage || '',
        mark: p.mark || p.name.slice(0, 2),
        color: p.color || '#334155',
        streams: !!p.streams, // its entries are streamed, not downloaded
        canSearch: typeof p.search === 'function' && !!p.canSearch,
        canComposer: typeof p.search === 'function' && !!p.canComposer,
        canYear: typeof p.search === 'function' && !!p.canYear
      }));
    },

    // The dice: `n` playable songs of this archive at random, { ok, archiveId, entries }.
    // An archive with a full file list samples all of it; The Mod Archive asks the site; any
    // other walks its folders at random (a random page of each, a few songs per stop).
    async random(id, n = 30) {
      const p = byId(id);
      if (!p || p.hidden) return { ok: false, error: 'unknown archive' };
      const wanted = (name) => PACKAGES.has(formats.extOf(name)) || !!playableName(name);
      const started = Date.now();
      try {
        let entries;
        if (p.randomFromIndex && typeof ctx.indexText === 'function') entries = (await p.search(ctx, '', 1, { random: n * 2, wanted })).entries;
        else if (typeof p.random === 'function') {
          entries = (await p.random(ctx, n * 2).catch(() => ({ entries: [] }))).entries;
          // the site gave fewer than asked: the rest from a walk through its folders
          if (entries.length < n) entries = [...entries, ...(await walk(p, n - entries.length, started))];
        }
        else entries = await walk(p, n, started);
        const seen = new Set();
        const files = clean({ entries }, p).entries.filter((e) => e.kind === 'file' && e.playable && !seen.has(e.url) && seen.add(e.url));
        return { ok: true, archiveId: id, entries: shuffled(files).slice(0, n).map((e) => ({ ...e, archiveId: id })) };
      } catch (err) {
        return { ok: false, archiveId: id, error: String((err && err.message) || err) };
      }
    },

    // Listeners' rating and reviews of a song of this archive (ratings.js); null when the
    // archive has none for it
    // quick: only the score (see ratings.js brief), for the rows of the archive lists
    async rating(id, url, { quick = false } = {}) {
      const fn = ratingFor(id, url, quick);
      if (!fn) return null;
      const hit = (q) => {
        const h = rates.get(`${q}|${id}|${url}`);
        return h && Date.now() - h.at < RATE_MS ? h : null;
      };
      const have = hit(quick) || (quick && hit(false));
      if (have) return quick ? brief(have.data) : have.data;
      try {
        const data = await fn(ctx);
        rates.set(`${quick}|${id}|${url}`, { at: Date.now(), data });
        if (rates.size > RATE_MAX) rates.delete(rates.keys().next().value);
        return quick ? brief(data) : data;
      } catch {
        return null;
      }
    },
    ratable: (id, url) => !!ratingFor(id, url),

    // More about a song of an archive that has it (SceneSat): { description, cues: [{ start, end,
    // title, artist }], timed }, or null
    async details(id, url) {
      const p = byId(id);
      if (!p || typeof p.details !== 'function' || !allowedUrl(p, url)) return null;
      return cached(`${id}|details|${url}`, () => p.details(ctx, url));
    },

    async browse(id, path = '', page = 1) {
      const p = byId(id);
      if (!p) return { ok: false, error: 'unknown archive' };
      try {
        return clean(await cached(`${id}|${path}|${page}`, () => p.list(ctx, String(path || ''), Number(page) || 1)), p);
      } catch (err) {
        return { ok: false, archiveId: id, error: String((err && err.message) || err) };
      }
    },

    // opts.composer: only music by a composer whose name matches (providers with canComposer)
    // opts.year: { from, to }, only music of those years (providers with canYear); with a
    // year the query may be empty (everything of those years)
    // opts.off: formats to leave out (items of formats.FORMAT_GROUPS). An archive with a file list
    // of its own is searched without them; one that has nothing else (p.items) is not asked. What
    // the others send still has them: the caller leaves them out (renderer: filteredArchive)
    async search(id, query, page = 1, opts = {}) {
      const p = byId(id);
      if (!p || typeof p.search !== 'function') return { ok: false, error: 'search not available' };
      const q = tidyQuery(query).slice(0, 100);
      const year = p.canYear ? cleanYears(opts && opts.year) : null;
      if (!q && !year) return { ok: true, archiveId: id, page: 1, pages: 1, entries: [] };
      const composer = !!q && !!(opts && opts.composer) && !!p.canComposer;
      const sopts = composer ? { composer, matches: matcher(q).test } : {};
      const off = new Set(Array.isArray(opts && opts.off) ? opts.off : []);
      if (off.size && itemsOf(p).every((x) => off.has(x)) && itemsOf(p).length) return { ok: true, archiveId: id, page: 1, pages: 1, entries: [] };
      let sctx = ctx;
      if (off.size) {
        sctx = Object.create(ctx);
        sctx.keepFile = (name) => !off.has(formats.formatItem(name));
      }
      if (year) sopts.year = year;
      const yk = year ? `${year.from}-${year.to}` : '';
      try {
        const res = clean(await cached(`${id}|?${q}|${composer ? 'c' : ''}|${yk}|${page}|${[...off].sort()}`, () => p.search(sctx, q, Number(page) || 1, sopts)), p);
        // Sites that find any of the words (Amiga Remix) list by date: what has all the words
        // comes first, the rest keeps its order
        if (q && !composer && res.entries.length > 1) {
          const all = matcher(q).test;
          const has = (e) => (all(`${e.name} ${e.fileName || ''} ${e.title || ''} ${e.info || ''}`) ? 0 : 1);
          res.entries = res.entries.map((e, i) => [has(e), i, e]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]);
        }
        return res;
      } catch (err) {
        return { ok: false, archiveId: id, error: String((err && err.message) || err) };
      }
    },

    // Downloads are only allowed from the hosts an archive declares
    allowed(id, url) {
      const p = byId(id);
      return !!p && !p.streams && typeof url === 'string' && allowedUrl(p, url);
    },

    // Download a file with get(url), from the archive's mirrors in their order (p.mirrors: the
    // same tree under several addresses). Returns { url, data }: the address that had it and what
    // get gave. When none has it, the error is the first mirror's.
    async download(id, url, get, stopped = () => false) {
      const mirrors = (byId(id) || {}).mirrors || [];
      const own = mirrors.find((m) => url.startsWith(m));
      const urls = own ? mirrors.map((m) => m + url.slice(own.length)) : [url];
      let firstErr = null;
      for (const u of urls) {
        try {
          return { url: u, data: await get(u) };
        } catch (err) {
          firstErr ||= err;
          if (stopped() || /cancelled|too-large/.test(String((err && err.message) || err))) throw err;
        }
      }
      throw firstErr;
    }
  };
}

module.exports = createArchives;
module.exports.tidyQuery = tidyQuery;
