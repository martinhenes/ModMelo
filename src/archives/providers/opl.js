'use strict';
/*
  The OPL Archive (opl.wafflenet.com): music for the Yamaha OPL chips (AdLib, Sound Blaster),
  every song logged to VGM (.vgz) and played by Game Music Emu. The whole site is one page that
  lists every artist with their originals and covers; there is no other index.

  The song files allow cross-origin requests but the page does not, so a web browser cannot
  read it: the list then comes from oplindex.json, a copy of the page's list made by
  scripts/opl-index.mjs (rerun it when the site gets a new release). The desktop and Android
  apps read the live page and use the copy only when the site does not answer.
*/
const { decode, text } = require('../html');
const { matcher } = require('../textindex');

const SITE = 'https://opl.wafflenet.com/';
const VGM = `${SITE}vgm/`;
const PAGE = 100;
const DAY = 24 * 60 * 60 * 1000;

// The page -> [{ name, alias, songs: [[path below vgm/ without ".vgz", title, chip, cover (0/1)]] }]
function parsePage(html) {
  const artists = [];
  for (const box of String(html).split('<div class="artist-box">').slice(1)) {
    const head = /<div class="artist-header"[^>]*>([\s\S]*?)<\/div>/.exec(box);
    if (!head) continue;
    const alias = /<span class="alias">\s*\(aka:\s*([\s\S]*?)\)\s*<\/span>/.exec(head[1]);
    let name = text(head[1].replace(/<span class="alias">[\s\S]*?<\/span>/, ''));
    if (name === '???') name = '';
    const songs = [];
    const covers = box.indexOf('class="artist-covers"');
    for (const m of box.matchAll(/<div class="song-line">([\s\S]*?)<\/div>\s*<\/?br\s*\/?>/g)) {
      const chip = /alt="([^"]*OPL[^"]*)"/.exec(m[1]);
      const href = /<a href="\.\/vgm\/([^"]+)\.vgz"/.exec(m[1]);
      const title = /<a href="javascript:[^"]*">([\s\S]*?)<\/a>/.exec(m[1]);
      if (!href) continue;
      songs.push([decode(href[1]), title ? text(title[1]) : decode(href[1]).split('/').pop(), chip ? chip[1] : '', covers >= 0 && m.index > covers ? 1 : 0]);
    }
    if (songs.length) artists.push({ name, alias: alias ? text(alias[1]) : '', songs });
  }
  return artists;
}

let live = null; // { at, artists }
async function artists(ctx) {
  if (live && Date.now() - live.at < DAY) return live.artists;
  try {
    const list = parsePage(await ctx.fetchText(SITE));
    if (list.length) {
      live = { at: Date.now(), artists: list };
      return list;
    }
  } catch {
    /* web version (no CORS on the page) or the site is down: the copy */
  }
  const copy = require('./oplindex.json');
  live = { at: Date.now(), artists: copy.artists.map(([name, alias, songs]) => ({ name, alias, songs })) };
  return live.artists;
}

const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const artistName = (a) => a.name || 'Unknown authors';

function songEntry(a, [path, title, chip, cover]) {
  const who = artistName(a);
  return {
    kind: 'file',
    name: a.name ? `${a.name} – ${title}` : title,
    url: `${VGM}${encPath(path)}.vgz`,
    fileName: `${path.split('/').pop()}.vgz`,
    item: 'opl', // AdLib music, not a console's (formats.FORMAT_GROUPS)
    title,
    artist: a.name,
    info: [who, cover ? 'Cover' : 'Original', chip].filter(Boolean).join(' · ')
  };
}

const paged = (entries, page) => {
  const pages = Math.max(1, Math.ceil(entries.length / PAGE));
  const p = Math.min(Math.max(1, page), pages);
  return { entries: entries.slice((p - 1) * PAGE, p * PAGE), page: p, pages };
};

module.exports = {
  id: 'opl',
  name: 'The OPL Archive (AdLib)',
  tagline: 'AdLib and Sound Blaster FM music (Yamaha OPL), as VGM',
  homepage: SITE,
  mark: 'OPL',
  color: '#0f766e',
  hosts: ['opl.wafflenet.com'],
  canSearch: true,
  items: ['opl'], // the formats it has (archives: search)
  canComposer: true,
  parsePage,

  // Top level: the artists (A–Z, unknown authors last); in an artist: originals, then covers
  async list(ctx, path = '', page = 1) {
    const all = await artists(ctx);
    if (!path) {
      const dirs = all
        .map((a, i) => ({ kind: 'dir', name: artistName(a), path: `a/${i}`, info: [a.alias, `${a.songs.length} ♫`].filter(Boolean).join(' · '), sortKey: a.name ? a.name.toLowerCase() : '￿' }))
        .sort((x, y) => x.sortKey.localeCompare(y.sortKey, undefined, { numeric: true }))
        .map(({ sortKey, ...d }) => d);
      return { entries: dirs, page: 1, pages: 1 };
    }
    const m = /^a\/(\d+)$/.exec(path);
    const a = m && all[Number(m[1])];
    if (!a) return { entries: [], page: 1, pages: 1 };
    return paged([...a.songs].sort((x, y) => x[3] - y[3]).map((s) => songEntry(a, s)), page);
  },

  // Song title and artist (with aliases); by composer: the artists whose name matches, and their songs
  async search(ctx, query, page = 1, { composer = false } = {}) {
    const m = matcher(query);
    if (!m.words.length) return { entries: [], page: 1, pages: 1 };
    const all = await artists(ctx);
    const dirs = [];
    const files = [];
    all.forEach((a, i) => {
      const who = `${artistName(a)} ${a.alias}`;
      const artistHit = m.test(who);
      if (artistHit) dirs.push({ kind: 'dir', name: artistName(a), path: `a/${i}`, info: [a.alias, `${a.songs.length} ♫`].filter(Boolean).join(' · ') });
      for (const s of a.songs) if (artistHit || (!composer && m.test(`${s[1]} ${who}`))) files.push(songEntry(a, s));
    });
    const res = paged(files, page);
    return { ...res, entries: res.page === 1 ? [...dirs, ...res.entries] : res.entries };
  }
};
