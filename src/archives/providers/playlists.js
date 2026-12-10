'use strict';
/*
  ModMelo online playlists, published on sampl.cz/modmelo/playlist/:
    index.json       { version, playlists: [{ id, title, description, count, source: { name, url }, updated, file }] }
    <file>.json      { version, id, title, description, source, updated,
                       tracks: [{ rank, title, artist, group, platform, votes, length, archive, url, fileName, size }],
                       notFound: [...] }
  A track names the archive its file comes from (archive) and is downloaded through that
  archive (its allowed hosts), so the playlist host only serves the lists.
*/
const BASE = 'https://sampl.cz/modmelo/playlist/';

const ARCHIVE_NAMES = { modland: 'Modland', hvsc: 'HVSC', sceneorg: 'Scene.org', modarchive: 'Modarchive', aminet: 'Aminet', amigaremix: 'Amiga Remix', kwed: 'KWED', cztunes: 'CZ tunes' };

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
  hosts: ['sampl.cz', 'www.sampl.cz'],
  base: BASE,
  // Not one of the Archives: the Playlist screen lists these lists among the user's own
  hidden: true,

  async list(ctx, path = '') {
    const lists = await index(ctx);
    if (!path) {
      return {
        entries: lists.map((p) => ({
          kind: 'dir',
          name: p.title,
          path: p.id,
          playlist: true,
          info: [p.count ? `${p.count} ♪` : '', p.source && p.source.name, p.updated].filter(Boolean).join(' · ')
        })),
        page: 1,
        pages: 1
      };
    }
    const meta = lists.find((p) => p.id === path);
    if (!meta) return { entries: [], page: 1, pages: 1 };
    const pl = await ctx.fetchJson(BASE + encodeURIComponent(meta.file));
    const tracks = Array.isArray(pl && pl.tracks) ? pl.tracks : [];
    return {
      playlist: { id: meta.id, title: pl.title || meta.title, description: pl.description || '', source: pl.source || null, updated: pl.updated || '' },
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
          info: [t.rank ? `#${t.rank}` : '', t.votes ? `${t.votes} votes` : '', t.group, ARCHIVE_NAMES[t.archive] || t.archive].filter(Boolean).join(' · ')
        })),
      page: 1,
      pages: 1
    };
  }
};
