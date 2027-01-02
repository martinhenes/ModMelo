'use strict';
const { decode, text, maxPage } = require('../html');
const { byDate } = require('../years');

// The date a remix was published: "16/12/26" (day/month/two-digit year; the site began in 1999)
function dateOf(cell) {
  const m = /(\d{2})\/(\d{2})\/(\d{2})/.exec(cell || '');
  if (!m) return null;
  const yy = Number(m[3]);
  return { year: yy >= 90 ? 1900 + yy : 2000 + yy, text: `${yy >= 90 ? 19 : 20}${m[3]}-${m[2]}-${m[1]}` };
}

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
    const date = dateOf(cells[0]);
    entries.push({
      year: date ? date.year : null,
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
      info: [composer && `Original: ${composer}`, decode(a[1]).split(' / ').slice(0, 2).join(' · '), date ? date.text : ''].filter(Boolean).join(' · ')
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
  items: ['mp3'], // the formats it has (archives: search)
  // By composer: remixes of the composer's tunes, not remixes the composer made
  canComposer: true,

  // A page of the site's list as entries (Remix64 reads the remixes of one remixer with it)
  parsePage: parse,
  base: BASE,

  async list(ctx, _path = '', page = 1) {
    return parse(await ctx.fetchText(`${BASE}/?page=${page}`), page);
  },

  // By year: the date the remix was published here (newest first)
  canYear: true,

  async search(ctx, query, page = 1, { composer = false, matches, year = null } = {}) {
    const at = async (p) => parse(await ctx.fetchText(`${BASE}/?page=${p}&chart=&view=date&search=${encodeURIComponent(query)}`), p);
    const res = year ? await byDate(at, year) : await at(page);
    if (composer && matches) res.entries = res.entries.filter((e) => matches(e.composer));
    return res;
  }
};
