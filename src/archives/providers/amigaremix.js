'use strict';
const { decode, text, maxPage } = require('../html');
const { byDate } = require('../years');

const BASE = 'https://www.amigaremix.com';

module.exports = {
  id: 'amigaremix',
  name: 'Amiga Remix',
  tagline: 'Remixes of Amiga game and demo music (MP3)',
  homepage: `${BASE}/`,
  mark: 'AR',
  color: '#15803d',
  hosts: ['www.amigaremix.com', 'amigaremix.com'],

  // Newest first, 40 per page. The site keeps the last search in its session (cookie) and
  // filters "?p=" by it too, so the listing says "no search" (empty q) every time.
  list(ctx, _path = '', page = 1) {
    return this.parse(ctx, `${BASE}/?q=&p=${page}`, page);
  },

  canSearch: true,
  items: ['mp3'], // the formats it has (archives: search)
  // By composer: remixes of the composer's tunes ("Original by …"), not remixes the composer made
  canComposer: true,
  // By year: the date the remix was published here (lists are newest first)
  canYear: true,
  // The site's own search (title, artist and the original tune), same page layout
  async search(ctx, query, page = 1, { composer = false, matches, year = null } = {}) {
    const at = (p) => this.parse(ctx, `${BASE}/?q=${encodeURIComponent(query)}&p=${p}`, p);
    const res = year ? await byDate(at, year) : await at(page);
    if (composer && matches) res.entries = res.entries.filter((e) => matches(e.composer));
    return res;
  },

  async parse(ctx, url, page) {
    const html = await ctx.fetchText(url);
    const entries = [];
    // One row per remix: the date it was published ("2026-12-06"), then the link
    // (phones get another layout: a <div class="remix row …"> instead of the table's row)
    for (const row of html.split(/<(?:tr|div) class="remix[ "]/).slice(1)) {
      const m = /<a href="(\/listen\/[^"]+)" class="surfer"([^>]*)>/.exec(row);
      if (!m) continue;
      const date = /class="scroll-target"><\/a>\s*(\d{4})-(\d{2})-(\d{2})/.exec(row);
      const attr = (k) => {
        const a = new RegExp(`data-${k}="([^"]*)"`).exec(m[2]);
        return a ? decode(a[1]).trim() : '';
      };
      const title = attr('track-title');
      const artist = attr('track-artist');
      const original = text(decode(attr('title')).split(/<br\s*\/?>/i)[1] || '');
      entries.push({
        year: date ? Number(date[1]) : null,
        composer: original.replace(/^Original by\s*/i, ''),
        kind: 'file',
        name: artist && title ? `${artist} – ${title}` : attr('filename'),
        url: BASE + m[1],
        fileName: attr('filename'),
        title,
        artist,
        info: [original, date ? `${date[1]}-${date[2]}-${date[3]}` : ''].filter(Boolean).join(' · ')
      });
    }
    // The page picker ends with "/ 44"
    const total = /<span class='text-nowrap'>\/\s*(\d+)<\/span>/.exec(html);
    return { entries, page, pages: total ? Number(total[1]) : maxPage(html, /[?&]p=(\d+)"/g) };
  }
};
