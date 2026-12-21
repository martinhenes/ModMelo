'use strict';
/*
  Remix64 (https://remix64.com/): the charts of C64 and Amiga remixes and of the remixes on
  scene albums, as voted by its visitors. Folders as on the site's Music menu:
    C64 charts / Amiga charts / Album charts  →  All time, 30 days, 2026 … 2000
  A chart is read 100 rows at a time (its list id "fl", found on the chart's first page, gives
  the longer pages). A C64 or Amiga remix links its file on Remix.Kwed.Org or AmigaRemix, which
  are reached by the remix number alone (/download.php/<n>, /listen/<n>) and downloaded through
  those archives. The album charts list songs of CDs and digital albums: no file, the album's
  page opens on the site instead (as do the few remixes with a file somewhere else).
*/
const { decode, text } = require('../html');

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
    } else {
      // An album's song (or a remix kept elsewhere): its page on the site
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
