'use strict';
/*
  ZXArt (zxart.ee): ZX Spectrum music through the site's public JSON API
  (https://zxart.ee/api/…, parameters as name:value path segments; the site's API page
  documents them). The API, the original files and the site's OGG
  renders all allow cross-origin requests, so this works in the web version too.

  A tune plays from its original file when ModMelo has a player for the format
  (Pro Tracker 3 / Vortex Tracker, TurboSound included, AY, the PSG and VTX register dumps and
  Fuxoft's FXM, which the API lists without a type); every other format
  (beeper, SAA, FM…) plays the OGG recording ZXArt made of it.
*/
const API = 'https://zxart.ee/api/';
const PAGE = 100;
const SORTS = {
  top: ['votes,desc', 'Top rated', 'ar.cat.topscore'],
  played: ['plays,desc', 'Most played', 'ar.cat.mostplayed'],
  new: ['date,desc', 'Newest', 'ar.cat.newest']
};
// Played from the original file: the type the API reports -> the original's extensions -> the
// extension it is played as (TurboSound is two PT3 modules in one .pt3 or .ts file). A tune
// without a type is looked up by its file's extension (FXM).
const NATIVE = {
  PT3: [['pt3', 'mt3'], 'pt3'],
  TS: [['pt3', 'ts'], 'pt3'],
  AY: [['ay'], 'ay'],
  PSG: [['psg'], 'psg'],
  VTX: [['vtx'], 'vtx'],
  FXM: [['fxm'], 'fxm'],
  ...Object.fromEntries(['pt1', 'pt2', 'stc', 'st3', 'stp', 'asc', 'sqt', 'psc', 'ftc', 'gtr'].map((x) => [x.toUpperCase(), [[x], x]]))
};

// The API reads "name:value" segments and "a=b;c=d" filters: those characters cannot be in a value
const clean = (q) => String(q || '').replace(/[/\\;,=:%?#]+/g, ' ').replace(/\s+/g, ' ').trim();

function url(params) {
  return API + Object.entries({ language: 'eng', ...params }).map(([k, v]) => `${k}:${encodeURIComponent(v).replace(/%2C/g, ',').replace(/%3D/g, '=').replace(/%3B/g, ';')}`).join('/');
}

async function query(ctx, params) {
  const res = await ctx.fetchJson(url(params));
  if (!res || res.responseStatus !== 'success') throw new Error('ZXArt did not answer');
  return { items: (res.responseData && res.responseData[params.export]) || [], total: Number(res.totalAmount) || 0 };
}

const pages = (total) => Math.max(1, Math.ceil(total / PAGE));
const fileBase = (s) => {
  let n = s;
  try {
    n = decodeURIComponent(s);
  } catch {
    /* keep it */
  }
  return n.replace(/\.[^.]+$/, '');
};

// Author names of a page of tunes (the tunes only carry author ids), remembered for the session
const names = new Map();
async function authorNames(ctx, tunes) {
  const want = [...new Set(tunes.flatMap((t) => t.authorIds || []))].filter((id) => !names.has(id));
  if (want.length) {
    try {
      const { items } = await query(ctx, { export: 'author', limit: want.length, filter: `authorId=${want.join(',')}` });
      for (const a of items) names.set(a.id, a.title);
    } catch {
      /* the tunes still list, without their authors */
    }
  }
}

function tuneEntry(t) {
  const artist = (t.authorIds || []).map((id) => names.get(id)).filter(Boolean).join(', ');
  const origExt = (/\.(\w+)$/.exec(t.originalFileName || '') || [])[1];
  const type = String(t.type || (origExt && NATIVE[origExt.toUpperCase()] ? origExt : '')).toUpperCase();
  const native = NATIVE[type];
  const ext = native && origExt && native[0].includes(origExt.toLowerCase()) ? native[1] : '';
  const base = t.originalFileName ? fileBase(t.originalFileName) : `${t.id}`;
  let fileUrl;
  let fileName;
  if (ext && t.originalUrl) {
    fileUrl = t.originalUrl;
    fileName = `${base}.${ext}`;
  } else if (t.mp3FilePath) {
    fileUrl = t.mp3FilePath;
    fileName = `${base}.${(/\.(\w+)$/.exec(t.mp3FilePath) || [, 'ogg'])[1].toLowerCase()}`;
  } else {
    // No recording and no player: listed, but not playable
    fileUrl = t.originalUrl || t.url;
    fileName = t.originalFileName ? fileBase(t.originalFileName) + '.' + type.toLowerCase() : `${t.id}.${type.toLowerCase()}`;
  }
  return {
    kind: 'file',
    name: artist ? `${artist} – ${t.title || base}` : t.title || base,
    url: fileUrl,
    fileName,
    ...(ext && t.originalUrl ? {} : { item: 'zxrec' }), // a Spectrum tune all the same (formats.FORMAT_GROUPS)
    title: t.title || '',
    artist,
    // the listeners' average vote (0: none yet), shown in the list without asking again
    rating: Number(t.rating) > 0 ? { source: 'ZX-Art', score: Number(t.rating), scoreMax: 5, scoreText: `${Number(t.rating)} / 5`, votes: 0 } : null,
    info: [type && (ext ? type : `${type} → OGG`), t.year, t.time && t.time.replace(/\.\d+$/, ''), t.compo && t.partyPlace ? `${t.partyPlace}. ${t.compo}` : ''].filter(Boolean).join(' · ')
  };
}

async function tunes(ctx, params, page) {
  const { items, total } = await query(ctx, { export: 'zxMusic', limit: PAGE, start: (page - 1) * PAGE, ...params });
  await authorNames(ctx, items);
  return { entries: items.map(tuneEntry), page, pages: pages(total) };
}

function authorEntry(a) {
  names.set(a.id, a.title);
  const n = Number(a.tunesQuantity) || 0;
  return {
    kind: 'dir',
    name: a.title,
    path: `author/${a.id}`,
    info: [a.realName, a.country, n ? `${n} ♫` : ''].filter(Boolean).join(' · ')
  };
}

module.exports = {
  id: 'zxart',
  name: 'ZXArt (ZX Spectrum)',
  tagline: 'ZX Spectrum music: AY, beeper and more, with composers',
  homepage: 'https://zxart.ee/eng/music/',
  mark: 'ZX',
  color: '#7c3aed',
  hosts: ['zxart.ee', 'music.zxart.ee'],
  canSearch: true,
  items: ['@zx'], // the formats it has (archives: search)
  canComposer: true,
  // By year: the API's own filter (the year the tune was written)
  canYear: true,

  async list(ctx, path = '', page = 1) {
    if (!path) {
      return {
        entries: [
          ...Object.entries(SORTS).map(([p, [, name, key]]) => ({ kind: 'dir', name, key, path: p })),
          { kind: 'dir', name: 'Composers', key: 'ar.cat.composers', path: 'authors' }
        ],
        page: 1,
        pages: 1
      };
    }
    if (SORTS[path]) return tunes(ctx, { order: SORTS[path][0], filter: 'zxMusicAll' }, page);
    if (path === 'authors') {
      const { items, total } = await query(ctx, { export: 'author', limit: PAGE, start: (page - 1) * PAGE, order: 'title,asc', filter: 'authorOfItemType=authorMusic' });
      return { entries: items.map(authorEntry), page, pages: pages(total) };
    }
    const m = /^author\/(\d+)$/.exec(path);
    if (m) return tunes(ctx, { order: 'votes,desc', filter: `authorId=${m[1]}` }, page);
    return { entries: [], page: 1, pages: 1 };
  },

  // Title search (title and the title inside the file); by composer: the composers whose
  // nickname or real name matches, then their tunes, best rated first
  // year: only tunes of those years (zxMusicYear takes a list); without a text, all of them
  async search(ctx, q, page = 1, { composer = false, year = null } = {}) {
    const text = clean(q);
    const years = year ? `zxMusicYear=${Array.from({ length: year.to - year.from + 1 }, (_, i) => year.from + i).join(',')}` : '';
    const withYears = (f) => [f, years].filter(Boolean).join(';');
    if (!text) return years ? tunes(ctx, { order: 'votes,desc', filter: withYears('zxMusicAll') }, page) : { entries: [], page: 1, pages: 1 };
    if (!composer) return tunes(ctx, { order: 'votes,desc', filter: withYears(`zxMusicTitleSearch=${text}`) }, page);
    const { items } = await query(ctx, { export: 'author', limit: 50, start: 0, order: 'title,asc', filter: `authorSearch=${text};authorOfItemType=authorMusic` });
    if (!items.length) return { entries: [], page: 1, pages: 1 };
    const dirs = items.map(authorEntry);
    const res = await tunes(ctx, { order: 'votes,desc', filter: withYears(`authorId=${items.slice(0, 20).map((a) => a.id).join(',')}`) }, page);
    return { ...res, entries: page === 1 ? [...dirs, ...res.entries] : res.entries };
  }
};
