'use strict';
/*
  Remix64 (https://remix64.com/): the charts of C64 and Amiga remixes and of the remixes on
  scene albums, as voted by its visitors. Folders as on the site's Music menu:
    C64 charts / Amiga charts / Album charts  →  All time, 30 days, 2026 … 2000
  A chart is read 100 rows at a time (its list id "fl", found on the chart's first page, gives
  the longer pages). A C64 or Amiga remix links its file on Remix.Kwed.Org or AmigaRemix, which
  are reached by the remix number alone (/download.php/<n>, /listen/<n>) and downloaded through
  those archives. The album charts list songs of CDs and digital albums: each opens its album
  (album/<slug>) with the album's cover and track list. The site has no files of those (they are
  sold: the album links Spotify and the like), but many remixers put a version on Remix.Kwed.Org
  or AmigaRemix too: a song found there under the same remixer and title plays from there,
  with the album's cover; the others open the album (Spotify, else its page on the site).
  The few chart remixes with a file somewhere else open their page on the site.
*/
const { decode, text } = require('../html');
const kwed = require('./kwed.js');
const amigaremix = require('./amigaremix.js');

const BASE = 'https://remix64.com';
const LINES = 100;
const CHARTS = [
  { path: 'c64', name: 'C64 charts', info: 'Commodore 64 remixes' },
  { path: 'amiga', name: 'Amiga charts', info: 'Amiga remixes' },
  { path: 'scene-albums', name: 'Album charts', info: 'Remixes on scene albums (CD and digital)' }
];
const FIRST_YEAR = 2000;

// The kinds of chart in each folder: all time, the last 30 days and every year back to 2000
function periods() {
  const now = new Date().getFullYear();
  const out = [
    { path: 'all-time', name: 'All time' },
    { path: '30-days', name: '30 days' }
  ];
  for (let y = now; y >= FIRST_YEAR; y--) out.push({ path: String(y), name: String(y) });
  return out;
}

// The file of a chart entry, from its "Get it" link
function remixFile(href) {
  let m = /^https?:\/\/remix\.kwed\.org\/(?:remix|download\.php)\/(\d+)/i.exec(href);
  if (m) return { archiveId: 'kwed', url: `https://remix.kwed.org/download.php/${m[1]}` };
  m = /^https?:\/\/(?:www\.)?amigaremix\.com\/(?:remix|listen)\/(\d+)/i.exec(href);
  if (m) return { archiveId: 'amigaremix', url: `https://www.amigaremix.com/listen/${m[1]}` };
  return null;
}

const abs = (href) => (/^https?:\/\//i.test(href) ? href : BASE + (href.startsWith('/') ? '' : '/') + href);
const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

function parse(html) {
  const entries = [];
  for (const row of String(html).split(/<tr class="tabCell\d fancy_row/).slice(1)) {
    const cells = row.split(/<td[^>]*>/).slice(1).map((c) => c.replace(/<\/td>[\s\S]*$/, ''));
    if (cells.length < 8) continue;
    const rank = parseInt(text(cells[0]), 10) || null;
    const released = text(cells[1]);
    const titleLink = /<a href="([^"]+)"/.exec(cells[2]);
    const title = text(cells[2].replace(/<span class="mix_has_[^"]*"[^>]*>[^<]*<\/span>/g, ''));
    const artist = text(cells[3]);
    const length = text(cells[4]);
    const composer = text(cells[6]);
    const score = text(cells[7]).replace(/\s+/g, '');
    const get = /<a\s+href="([^"]+)"[^>]*title="([^"]*)"/.exec(cells[5]);
    const file = get && /^Download at/i.test(decode(get[2])) ? remixFile(decode(get[1])) : null;
    const year = /(\d{4})$/.exec(released);
    const base = {
      name: artist ? `${artist} – ${title}` : title,
      title,
      artist,
      composer,
      year: year ? Number(year[1]) : null
    };
    if (file) {
      entries.push({
        ...base,
        kind: 'file',
        url: file.url,
        archiveId: file.archiveId,
        fileName: `${safe(artist ? `${artist} - ${title}` : title) || 'remix'}.mp3`,
        info: [rank && `#${rank}`, score, composer && `Original: ${composer}`, length, released].filter(Boolean).join(' · ')
      });
    } else if (get && /^\/albums\/[^/]+\/?$/.test(decode(get[1]))) {
      // An album's song: the album, as a folder
      const slug = decode(get[1]).split('/').filter(Boolean)[1];
      const album = decode(get[2]).replace(/^(Audio CD|Digital Album)\s*:?\s*/i, '');
      const img = /<img src="([^"]+)"/.exec(cells[5]);
      entries.push({
        kind: 'dir',
        name: base.name,
        path: `album/${slug}`,
        label: album,
        art: img ? abs(decode(img[1])).replace(/\/images\/sizes\/\d+x\d+\//, '/images/') : '',
        info: [rank && `#${rank}`, score, album, composer && `Original: ${composer}`, length].filter(Boolean).join(' · ')
      });
    } else {
      // A remix kept somewhere else: its page on the site
      const album = get ? decode(get[2]).replace(/^(Audio CD|Digital Album|Direct download from)\s*:?\s*/i, '') : '';
      const web = get ? abs(decode(get[1])) : titleLink ? abs(decode(titleLink[1])) : '';
      if (!web) continue;
      entries.push({
        ...base,
        kind: 'file',
        url: web,
        web,
        fileName: '',
        info: [rank && `#${rank}`, score, album && !/^https?:/i.test(album) ? album : '', composer && `Original: ${composer}`, length].filter(Boolean).join(' · ')
      });
    }
  }
  const rows = /Rows\s+\d+\s*-\s*\d+\s+of\s+(\d+)/i.exec(text(html));
  return { entries, total: rows ? Number(rows[1]) : null };
}

const lists = new Map(); // chart path -> its list id (fl)

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

// The free versions of one remixer's songs on Remix.Kwed.Org (its list by remixer, searched
// by the longest word of the name) and AmigaRemix (its search), the remixer's own only
async function freeVersions(ctx, act) {
  const want = norm(act);
  if (!want) return [];
  const word = String(act).split(/[^\p{L}\p{N}]+/u).sort((a, b) => b.length - a.length)[0] || act;
  const tries = [];
  for (const page of [1, 2]) {
    tries.push(
      ctx.fetchText(`${kwed.base}/?page=${page}&chart=&view=arranger&search=${encodeURIComponent(word)}`).then((html) => ({ id: 'kwed', r: kwed.parsePage(html, page) }), () => null),
      amigaremix.search(ctx, act, page).then((r) => ({ id: 'amigaremix', r }), () => null)
    );
  }
  const out = [];
  const seen = new Set();
  for (const got of await Promise.all(tries)) {
    for (const e of (got && got.r && got.r.entries) || []) {
      if (e.kind !== 'file' || seen.has(e.url) || !norm(e.artist).includes(want)) continue;
      seen.add(e.url);
      out.push({ ...e, archiveId: got.id });
    }
  }
  return out;
}

// The free version of an album's song: the same title (the archives often add the album's
// name in brackets, or a part such as " - Title"), the album named there first
function pick(free, title, albumName) {
  const b = norm(title);
  if (!b) return null;
  const tag = norm(albumName);
  const hits = free.filter((e) => {
    const a = norm(String(e.title || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' '));
    const whole = norm(e.title);
    return a === b || whole === b || (b.length >= 5 && (a.startsWith(b) || whole.startsWith(b))) || (a.length >= 5 && b.startsWith(a));
  });
  return hits.find((e) => tag && norm(e.title).includes(tag)) || hits[0] || null;
}

async function album(ctx, slug) {
  const page = `${BASE}/albums/${encodeURIComponent(slug)}/`;
  const html = await ctx.fetchText(page);
  const og = /<meta property="og:image" content="([^"]+)"/.exec(html);
  const art = og ? abs(decode(og[1])) : '';
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html);
  const name = h1 ? text(h1[1]) : slug;
  const shop = /href="(https:\/\/open\.spotify\.com\/[^"]+)"/.exec(html);
  const listAt = html.search(/Track list<\/h1>/);
  const tracks = [];
  for (const row of (listAt >= 0 ? html.slice(listAt) : '').split(/<tr>/).slice(1)) {
    const cells = row.split(/<td[^>]*>/).slice(1).map((c) => c.replace(/<\/td>[\s\S]*$/, ''));
    if (cells.length < 6 || /class="tabHead"/.test(row)) continue;
    const link = /<a href="([^"]+)"/.exec(cells[2]);
    tracks.push({
      no: text(cells[0]),
      title: text(cells[2]),
      artist: text(cells[3]),
      length: text(cells[4]),
      score: text(cells[5]).replace(/\s+/g, ''),
      page: link ? abs(decode(link[1])) : page
    });
    if (/<\/table>/.test(row)) break;
  }
  // the album's remixers, each looked up once
  const acts = [...new Set(tracks.map((t) => t.artist).filter(Boolean))].slice(0, 6);
  const free = new Map();
  await Promise.all(acts.map(async (a) => free.set(a, await freeVersions(ctx, a).catch(() => []))));
  const where = { kwed: 'Remix.Kwed.Org', amigaremix: 'AmigaRemix' };
  const entries = tracks.map((t) => {
    const hit = pick(free.get(t.artist) || [], t.title, name);
    const base = { name: t.artist ? `${t.artist} – ${t.title}` : t.title, title: t.title, artist: t.artist, art, album: name };
    if (hit) {
      return {
        ...base,
        kind: 'file',
        url: hit.url,
        archiveId: hit.archiveId,
        fileName: hit.fileName,
        info: [t.no, t.score, t.length, `free version on ${where[hit.archiveId]}`].filter(Boolean).join(' · ')
      };
    }
    const web = shop ? decode(shop[1]) : t.page;
    return { ...base, kind: 'file', url: web, web, fileName: '', info: [t.no, t.score, t.length, 'on the album only'].filter(Boolean).join(' · ') };
  });
  return { entries, page: 1, pages: 1, album: { name, art, url: page } };
}

module.exports = {
  id: 'remix64',
  name: 'Remix64',
  tagline: 'Remix charts: C64, Amiga and scene albums',
  homepage: `${BASE}/`,
  mark: 'R64',
  color: '#c2410c',
  hosts: ['remix64.com'],

  async list(ctx, path = '', page = 1) {
    const parts = String(path || '').split('/').filter(Boolean);
    if (!parts.length) {
      return { entries: CHARTS.map((c) => ({ kind: 'dir', name: c.name, path: c.path, info: c.info })), page: 1, pages: 1 };
    }
    if (parts[0] === 'album' && parts[1]) return album(ctx, parts[1]);
    const chart = CHARTS.find((c) => c.path === parts[0]);
    if (!chart) return { entries: [], page: 1, pages: 1 };
    if (parts.length === 1) {
      return { entries: periods().map((p) => ({ kind: 'dir', name: p.name, path: `${chart.path}/${p.path}` })), page: 1, pages: 1 };
    }
    const where = `${BASE}/charts/${chart.path}/${parts[1]}/`;
    let fl = lists.get(where);
    let first = null;
    if (!fl) {
      first = await ctx.fetchText(where);
      const m = /[?&;]fl=([a-z0-9]+)/i.exec(first);
      if (m) lists.set(where, (fl = m[1]));
    }
    // without a list id, the chart's first page (25 rows) is all there is
    const res = fl ? parse(await ctx.fetchText(`${where}?fl=${fl}&lines=${LINES}&p=${page}&o=position&d=a`)) : parse(first);
    const pages = fl && res.total ? Math.max(1, Math.ceil(res.total / LINES)) : 1;
    return { entries: res.entries, page, pages };
  }
};
