'use strict';
/*
  AMP, Amiga Music Preservation (amp.dascene.net), through its JSON API (https://amp.dascene.net/api/,
  the 404 answer of that address documents every call).

  SWITCHED OFF (enabled: false): the API is only for clients the AMP staff have allowed. The
  server knows them by their User-Agent and blocks other clients (and then the whole address
  for a while); the website itself sits behind a browser check. Known conditions for an allowed
  app: its own User-Agent, at most 5 requests per 10 seconds, no bulk downloads. Before turning
  this on, ask the AMP staff, put the User-Agent they expect into the desktop/Android ctx, and
  keep the request count low (every call below is one request; a composer search is 1 + up to 3).

  The API sends no cross-origin headers and a page cannot set its User-Agent, so AMP can never
  work in the web version.
*/
const API = 'https://amp.dascene.net/api/';
const MAX_AUTHORS = 3;

const q = (params) => Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const get = (ctx, call, params = {}) => ctx.fetchJson(`${API}${call}${Object.keys(params).length ? '?' + q(params) : ''}`);

const authorsOf = (m) => (Array.isArray(m.authors) ? m.authors.map((a) => a && a.composer_handle).filter(Boolean).join(' & ') : '');

function moduleEntry(m) {
  if (!m || !m.module_id) return null;
  const name = m.module_name || `#${m.module_id}`;
  const type = String(m.module_type || '').toLowerCase();
  const artist = authorsOf(m);
  return {
    kind: 'file',
    name: artist ? `${artist} – ${name}` : name,
    url: m.download_link && /^https:\/\/amp\.dascene\.net\//.test(m.download_link) ? m.download_link : `https://amp.dascene.net/module/${m.module_id}`,
    // The download has no name in its address: the type gives the player its format
    fileName: `${name.replace(/[\\/:*?"<>|]/g, '_')}.${type || 'mod'}`,
    title: name,
    artist,
    size: Number(m.file_size) || null,
    info: [m.module_type, m.duration && m.duration !== '00:00' ? m.duration : '', m.tracker].filter(Boolean).join(' · ')
  };
}

function composerEntry(c) {
  if (!c || !c.composer_id) return null;
  const country = Array.isArray(c.country) ? c.country.map((x) => x && x.country_name).filter(Boolean).join(', ') : '';
  return {
    kind: 'dir',
    name: c.composer_handle || `#${c.composer_id}`,
    path: `composer/${c.composer_id}`,
    info: [country, c.module_count ? `${c.module_count} ♫` : ''].filter(Boolean).join(' · ')
  };
}

const files = (list) => (Array.isArray(list) ? list : []).map(moduleEntry).filter(Boolean);

module.exports = {
  id: 'amp',
  enabled: false,
  name: 'AMP (Amiga)',
  tagline: 'Amiga Music Preservation: Amiga modules by composer',
  homepage: 'https://amp.dascene.net/',
  mark: 'AMP',
  color: '#1d4ed8',
  hosts: ['amp.dascene.net'],
  canSearch: true,
  canComposer: true,

  async list(ctx, path = '', page = 1) {
    if (!path) {
      return {
        entries: [
          { kind: 'dir', name: 'Newest', key: 'ar.cat.newest', path: 'latest' },
          { kind: 'dir', name: 'Composers', key: 'ar.cat.composers', path: 'composers' }
        ],
        page: 1,
        pages: 1
      };
    }
    if (path === 'latest') return { entries: files(await get(ctx, 'get_latest_modules')), page: 1, pages: 1 };
    if (path === 'composers') {
      const res = await get(ctx, 'browse_composers', { page, per_page: 50 });
      return { entries: ((res && res.items) || []).map(composerEntry).filter(Boolean), page, pages: Number(res && res.total_pages) || 1 };
    }
    const m = /^composer\/(\d+)$/.exec(path);
    if (m) return { entries: files(await get(ctx, 'get_modules_by_author', { index: m[1] })), page: 1, pages: 1 };
    return { entries: [], page: 1, pages: 1 };
  },

  // Module names ('*' is the API's wildcard); by composer: handles, then their modules
  async search(ctx, query, page = 1, { composer = false } = {}) {
    const text = String(query || '').replace(/\*/g, ' ').trim();
    if (!composer) {
      const res = await get(ctx, 'search_modules_paged', { search: `*${text.slice(0, 60)}*`, page });
      return { entries: files(res && res.modules), page, pages: Number(res && res.total_page) || 1 };
    }
    if (text.length < 2) return { entries: [], page: 1, pages: 1 };
    const authors = (await get(ctx, 'search_by_handle', { search: text.slice(0, 31), match: 'false' })) || [];
    const dirs = authors.map(composerEntry).filter(Boolean);
    const lists = await Promise.all(dirs.slice(0, MAX_AUTHORS).map((d) => get(ctx, 'get_modules_by_author', { index: d.path.split('/')[1] }).catch(() => [])));
    return { entries: [...dirs, ...lists.flatMap(files)], page: 1, pages: 1 };
  }
};
