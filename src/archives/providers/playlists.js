'use strict';
/*
  ModMelo online playlists, published on sampl.cz/modmelo/playlist/:
    index.json       { version, playlists: [{ id, title, description, count, source: { name, url }, updated, file, art }] }
    <file>.json      { version, id, title, description, source, updated, art,
                       tracks: [{ rank, title, artist, group, platform, votes, length, archive, url, fileName, size }],
                       notFound: [...] }
  A track names the archive its file comes from (archive) and is downloaded through that
  archive (its allowed hosts), so the playlist host only serves the lists.
  Lists people shared (ModMelo's "Export for sharing", added at sampl.cz/modmelo/playlists/,
  checked there) are in the same index, with ids "u-…" and `shared: true`.
  art: the list's picture (an https image, a square from sampl.cz/modmelo/playlist/art/), given
  to every song of the list that has no cover of its own (a track's own "art" goes first): the
  player shows it in the rows, Now playing and the system's media controls.

  Beside them, live lists read from the charts of Remix64 (remix64.com) each time they are
  opened: the C64 and Amiga remixes voted best of all time (top 100) and of the last 30 days.
  Every chart entry links its remix on Remix.Kwed.Org (C64) or AmigaRemix (Amiga), whose files
  are reached by the remix number alone (/download.php/<n>, /listen/<n>).
*/
const { decode, text } = require('../html');
const BASE = 'https://sampl.cz/modmelo/playlist/';

// Only an https picture: the player puts it into style attributes and the media controls
const httpsArt = (a) => (typeof a === 'string' && /^https:\/\/[^'"()\s]+$/.test(a) ? a : '');

const ARCHIVE_NAMES = { modland: 'Modland', hvsc: 'HVSC', sceneorg: 'Scene.org', modarchive: 'Modarchive', aminet: 'Aminet', amigaremix: 'Amiga Remix', kwed: 'KWED', cztunes: 'CZ tunes' };

const R64 = 'https://remix64.com/charts/';
const REMIX64 = [
  { id: 'remix64-c64-all-time', chart: 'c64/all-time', title: 'Remix64: C64 remixes, all-time chart', description: 'The 100 C64 remixes voted best of all time on Remix64, played from Remix.Kwed.Org.' },
  { id: 'remix64-amiga-all-time', chart: 'amiga/all-time', title: 'Remix64: Amiga remixes, all-time chart', description: 'The 100 Amiga remixes voted best of all time on Remix64, played from AmigaRemix.' },
  { id: 'remix64-c64-30-days', chart: 'c64/30-days', title: 'Remix64: C64 remixes, last 30 days', description: 'The C64 remixes voted best on Remix64 in the last 30 days, played from Remix.Kwed.Org.' },
  { id: 'remix64-amiga-30-days', chart: 'amiga/30-days', title: 'Remix64: Amiga remixes, last 30 days', description: 'The Amiga remixes voted best on Remix64 in the last 30 days, played from AmigaRemix.' }
];

// The file of a chart entry, from its "Get it" link
function remixFile(href) {
  let m = /^https?:\/\/remix\.kwed\.org\/(?:remix|download\.php)\/(\d+)/i.exec(href);
  if (m) return { archive: 'kwed', url: `https://remix.kwed.org/download.php/${m[1]}` };
  m = /^https?:\/\/(?:www\.)?amigaremix\.com\/(?:remix|listen)\/(\d+)/i.exec(href);
  if (m) return { archive: 'amigaremix', url: `https://www.amigaremix.com/listen/${m[1]}` };
  return null;
}

function parseChart(html) {
  const out = [];
  for (const row of String(html).split(/<tr class="tabCell\d fancy_row/).slice(1)) {
    const cells = row.split(/<td[^>]*>/).slice(1).map((c) => c.replace(/<\/td>[\s\S]*$/, ''));
    if (cells.length < 8) continue;
    const get = /<a href="([^"]+)"[^>]*title="Download at/.exec(cells[5]);
    const file = get && remixFile(decode(get[1]));
    if (!file) continue;
    const title = text(cells[2].replace(/<span class="mix_has_[^"]*"[^>]*>[^<]*<\/span>/g, ''));
    const artist = text(cells[3]);
    const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    out.push({
      rank: parseInt(text(cells[0]), 10) || null,
      title,
      artist,
      composer: text(cells[6]),
      score: text(cells[7]).replace(/\s+/g, ''),
      archive: file.archive,
      url: file.url,
      fileName: `${safe(artist ? `${artist} - ${title}` : title) || 'remix'}.mp3`
    });
  }
  return out;
}

// A chart's first page has 25 entries; with its list id (fl) it gives 100 at once
async function chart(ctx, c) {
  const first = await ctx.fetchText(`${R64}${c.chart}/`);
  const fl = /[?&;]fl=([a-z0-9]+)/i.exec(first);
  if (fl) {
    try {
      const all = parseChart(await ctx.fetchText(`${R64}${c.chart}/?fl=${fl[1]}&lines=100&p=1&o=position&d=a`));
      if (all.length) return all;
    } catch {
      /* the first page then */
    }
  }
  return parseChart(first);
}

async function index(ctx) {
  const data = await ctx.fetchJson(`${BASE}index.json`);
  return Array.isArray(data && data.playlists) ? data.playlists.filter((p) => p && p.id && p.file) : [];
}

module.exports = {
  id: 'playlists',
  name: 'ModMelo playlists',
  tagline: 'Curated playlists, played from the archives',
  homepage: BASE,
  mark: '♫',
  color: '#0f766e',
  hosts: ['sampl.cz', 'www.sampl.cz', 'remix64.com'],
  base: BASE,
  // Not one of the Archives: the Playlist screen lists these lists among the user's own
  hidden: true,

  async list(ctx, path = '') {
    const r64 = REMIX64.find((c) => c.id === path);
    if (r64) {
      const tracks = await chart(ctx, r64);
      return {
        playlist: { id: r64.id, title: r64.title, description: r64.description, source: { name: 'Remix64', url: `${R64}${r64.chart}/` }, updated: new Date().toISOString().slice(0, 10) },
        entries: tracks.map((t) => ({
          kind: 'file',
          name: t.artist ? `${t.artist} – ${t.title}` : t.title,
          url: t.url,
          fileName: t.fileName,
          title: t.title,
          artist: t.artist,
          size: null,
          archiveId: t.archive,
          info: [t.rank ? `#${t.rank}` : '', t.score, t.composer && `Original: ${t.composer}`, ARCHIVE_NAMES[t.archive]].filter(Boolean).join(' · ')
        })),
        page: 1,
        pages: 1
      };
    }
    // the lists on sampl.cz; the Remix64 charts stay when that host does not answer
    let lists = [];
    let failed = null;
    try {
      lists = await index(ctx);
    } catch (err) {
      failed = err;
    }
    if (!path) {
      return {
        entries: [
          ...lists.map((p) => ({
            kind: 'dir',
            name: p.title,
            path: p.id,
            playlist: true,
            info: [p.count ? `${p.count} ♪` : '', p.source && p.source.name, p.updated].filter(Boolean).join(' · ')
          })),
          ...REMIX64.map((c) => ({ kind: 'dir', name: c.title, path: c.id, playlist: true, info: 'Remix64 · live' }))
        ],
        page: 1,
        pages: 1
      };
    }
    if (failed) throw failed;
    const meta = lists.find((p) => p.id === path);
    if (!meta) return { entries: [], page: 1, pages: 1 };
    const pl = await ctx.fetchJson(BASE + encodeURIComponent(meta.file));
    const tracks = Array.isArray(pl && pl.tracks) ? pl.tracks : [];
    const art = httpsArt(pl && pl.art) || httpsArt(meta.art);
    return {
      playlist: { id: meta.id, title: pl.title || meta.title, description: pl.description || '', source: pl.source || null, updated: pl.updated || '', ...(art ? { art } : {}) },
      entries: tracks
        .filter((t) => t && t.url && t.archive)
        .map((t) => ({
          kind: 'file',
          name: t.artist ? `${t.artist} – ${t.title}` : t.title,
          url: t.url,
          fileName: t.fileName || '',
          title: t.title || '',
          artist: t.artist || '',
          size: Number(t.size) || null,
          // Downloaded through the archive that has the file
          archiveId: t.archive,
          ...(httpsArt(t.art) || art ? { art: httpsArt(t.art) || art } : {}),
          info: [t.rank ? `#${t.rank}` : '', t.votes ? `${t.votes} votes` : '', t.group, ARCHIVE_NAMES[t.archive] || t.archive].filter(Boolean).join(' · ')
        })),
      page: 1,
      pages: 1
    };
  }
};
