'use strict';
const { decode, text, maxPage } = require('../html');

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
  // By composer: remixes of the composer's tunes ("Original by …"), not remixes the composer made
  canComposer: true,
  // The site's own search (title, artist and the original tune), same page layout
  async search(ctx, query, page = 1, { composer = false, matches } = {}) {
    const res = await this.parse(ctx, `${BASE}/?q=${encodeURIComponent(query)}&p=${page}`, page);
    if (composer && matches) res.entries = res.entries.filter((e) => matches(e.info.replace(/^Original by\s*/i, '')));
    return res;
  },

  async parse(ctx, url, page) {
    const html = await ctx.fetchText(url);
    const entries = [];
    for (const m of html.matchAll(/<a href="(\/listen\/[^"]+)" class="surfer"([^>]*)>/g)) {
      const attr = (k) => {
        const a = new RegExp(`data-${k}="([^"]*)"`).exec(m[2]);
        return a ? decode(a[1]).trim() : '';
      };
      const title = attr('track-title');
      const artist = attr('track-artist');
      const original = text(decode(attr('title')).split(/<br\s*\/?>/i)[1] || '');
      entries.push({
        kind: 'file',
        name: artist && title ? `${artist} – ${title}` : attr('filename'),
        url: BASE + m[1],
        fileName: attr('filename'),
        title,
        artist,
        info: original
      });
    }
    // The page picker ends with "/ 44"
    const total = /<span class='text-nowrap'>\/\s*(\d+)<\/span>/.exec(html);
    return { entries, page, pages: total ? Number(total[1]) : maxPage(html, /[?&]p=(\d+)"/g) };
  }
};
