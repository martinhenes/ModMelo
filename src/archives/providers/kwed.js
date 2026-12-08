'use strict';
const { decode, text, maxPage } = require('../html');

const BASE = 'https://remix.kwed.org';

function parse(html, page) {
  const entries = [];
  for (const row of html.split(/<tr id="/).slice(1)) {
    const a = /<a rel="noindex,nofollow" title="([^"]*)" href="(\/download\.php\/\d+\/[^"]+)" class="download">([^<]*)<\/a>/.exec(row);
    if (!a) continue;
    const cells = row.split(/<td[^>]*>/).slice(1).map((c) => text(c.replace(/<\/td>[\s\S]*$/, '')));
    const title = text(a[3]);
    const arranger = cells[2] || '';
    const composer = cells[3] || '';
    entries.push({
      composer,
      kind: 'file',
      name: arranger ? `${arranger} – ${title}` : title,
      url: BASE + a[2],
      fileName: (() => {
        try {
          return decodeURIComponent(a[2].split('/').pop());
        } catch {
          return a[2].split('/').pop();
        }
      })(),
      title,
      artist: arranger,
      info: [composer && `Original: ${composer}`, decode(a[1]).split(' / ').slice(0, 2).join(' · ')].filter(Boolean).join(' · ')
    });
  }
  return { entries, page, pages: maxPage(html, /[?&;]page=(\d+)/g) };
}

module.exports = {
  id: 'kwed',
  name: 'KWED Remix (C64)',
  tagline: 'Remix.Kwed.Org: remixes of Commodore 64 music (MP3)',
  homepage: `${BASE}/`,
  mark: 'RKO',
  color: '#0284c7',
  hosts: ['remix.kwed.org'],
  canSearch: true,
  // By composer: remixes of the composer's tunes, not remixes the composer made
  canComposer: true,

  async list(ctx, _path = '', page = 1) {
    return parse(await ctx.fetchText(`${BASE}/?page=${page}`), page);
  },

  async search(ctx, query, page = 1, { composer = false, matches } = {}) {
    const res = parse(await ctx.fetchText(`${BASE}/?page=${page}&chart=&view=date&search=${encodeURIComponent(query)}`), page);
    if (composer && matches) res.entries = res.entries.filter((e) => matches(e.composer));
    return res;
  }
};
