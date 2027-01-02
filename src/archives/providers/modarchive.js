'use strict';
const { decode, text, maxPage } = require('../html');

const SITE = 'https://modarchive.org/index.php?';
const CHARTS = [
  ['chart/tophits', 'Most downloaded', 'ar.cat.tophits'],
  ['chart/topscore', 'Top rated', 'ar.cat.topscore'],
  ['chart/featured', 'Featured', 'ar.cat.featured'],
  ['genres', 'Genres', 'ar.cat.genres']
];

// Modules on a result/chart page, in page order, with titles where the page has them
function modules(html) {
  const titles = new Map();
  for (const m of html.matchAll(/href="module\.php\?(\d+)"[^>]*>([^<]+)<\/a>/g)) if (!titles.has(m[1])) titles.set(m[1], text(m[2]));
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/https:\/\/api\.modarchive\.org\/downloads\.php\?moduleid=(\d+)#([^"]+)"/g)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const file = decode(m[2]);
    const title = titles.get(m[1]);
    out.push({
      kind: 'file',
      name: file,
      url: `https://api.modarchive.org/downloads.php?moduleid=${m[1]}`,
      fileName: file,
      title: title && title !== file ? title : '',
      info: title && title !== file ? title : `#${m[1]}`
    });
  }
  return out;
}

module.exports = {
  id: 'modarchive',
  name: 'Modarchive.org',
  tagline: 'The Mod Archive: charts, genres and search',
  homepage: 'https://modarchive.org/',
  mark: 'MA',
  color: '#4d7c0f',
  hosts: ['api.modarchive.org'],
  canSearch: true,
  items: ['@amiga', '@pc', 'imf'], // the formats it has (archives: search)
  canComposer: true,

  async list(ctx, path = '', page = 1) {
    if (!path) return { entries: CHARTS.map(([p, name, key]) => ({ kind: 'dir', name, key, path: p })), page: 1, pages: 1 };
    if (path === 'genres') {
      const html = await ctx.fetchText(`${SITE}request=view_genres`);
      const entries = [];
      const seen = new Set();
      for (const m of html.matchAll(/query=(\d+)&amp;request=search&amp;search_type=genre">([^<]+)</g)) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        entries.push({ kind: 'dir', name: text(m[2]), path: `genre/${m[1]}` });
      }
      return { entries, page: 1, pages: 1 };
    }
    let url;
    if (path.startsWith('chart/')) url = `${SITE}request=view_chart&query=${encodeURIComponent(path.slice(6))}&page=${page}`;
    else if (path.startsWith('genre/')) url = `${SITE}query=${encodeURIComponent(path.slice(6))}&request=search&search_type=genre&page=${page}`;
    else return { entries: [], page: 1, pages: 1 };
    const html = await ctx.fetchText(url);
    return { entries: modules(html), page, pages: Math.max(maxPage(html, /[?&;]page=(\d+)/g), maxPage(html, /<option value="(\d+)"/g)) };
  },

  async search(ctx, query, page = 1, { composer = false } = {}) {
    if (composer) return this.searchArtists(ctx, query, page);
    let html = await ctx.fetchText(`${SITE}request=search&query=${encodeURIComponent(query)}&submit=Find&search_type=filename_or_songtitle&page=${page}`);
    // With nothing found the page says so and offers random modules ("Or perhaps enjoy some
    // of these..."): those are not results
    if (/no results were found/i.test(html)) return { entries: [], page: 1, pages: 1 };
    const cut = html.search(/<h1>\s*Or perhaps enjoy/i);
    if (cut >= 0) html = html.slice(0, cut);
    return { entries: modules(html), page, pages: Math.max(maxPage(html, /[?&;]page=(\d+)/g), maxPage(html, /<option value="(\d+)"/g)) };
  },

  // The dice: a search that finds nothing offers ten random modules ("Or perhaps enjoy some
  // of these..."); a few such pages give `n` (one request for ten, not one for each)
  async random(ctx, n) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < Math.ceil(n / 10) + 2 && out.length < n; i++) {
      const nothing = `zq${Math.random().toString(36).slice(2, 10)}`;
      const html = await ctx.fetchText(`${SITE}request=search&query=${nothing}&submit=Find&search_type=filename_or_songtitle`);
      const at = html.search(/<h1>\s*Or perhaps enjoy/i);
      if (at < 0) break;
      for (const e of modules(html.slice(at))) {
        if (seen.has(e.url)) continue;
        seen.add(e.url);
        out.push(e);
      }
    }
    return { entries: out };
  },

  // By composer: the artists whose name matches, then the modules credited to them
  // (up to MAX_ARTISTS artists; page N is page N of each artist's list)
  async searchArtists(ctx, query, page) {
    const MAX_ARTISTS = 4;
    const html = await ctx.fetchText(`${SITE}request=search&query=${encodeURIComponent(query)}&submit=Find&search_type=search_artist`);
    const artists = [];
    for (const m of html.matchAll(/<a href="member\.php\?(\d+)" class='search-result-link'>([^<]+)/g)) {
      if (!artists.some((a) => a.id === m[1])) artists.push({ id: m[1], name: text(m[2]) });
    }
    const lists = await Promise.all(
      artists.slice(0, MAX_ARTISTS).map(async (a) => {
        try {
          const h = await ctx.fetchText(`${SITE}request=view_artist_modules&query=${a.id}&page=${page}`);
          return { entries: modules(h).map((e) => ({ ...e, info: [a.name, e.info].filter(Boolean).join(' · ') })), pages: maxPage(h, /[?&;]page=(\d+)/g) };
        } catch {
          return { entries: [], pages: 1 };
        }
      })
    );
    return { entries: lists.flatMap((l) => l.entries), page, pages: Math.max(1, ...lists.map((l) => l.pages)) };
  }
};
