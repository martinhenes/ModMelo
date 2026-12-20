'use strict';
const { decode, text, parseSize, maxPage } = require('../html');
const { searchIndex } = require('../textindex');

const BASE = 'https://aminet.net/';
// INDEX.gz: every package, "<file>  <section>  <size>  <age>  <description>"; only mods/ is searched
const INDEX = { key: 'aminet-index', urls: [`${BASE}INDEX.gz`], kind: 'gzip', encoding: 'windows-1252', maxAgeDays: 7 };
const ROW = /^(\S+)\s+(mods\/\S+)\s+(\S+)\s+\d+\s+(.*)$/;

module.exports = {
  id: 'aminet',
  name: 'Aminet',
  tagline: 'The Amiga software archive: tens of thousands of modules',
  homepage: BASE,
  mark: 'A',
  color: '#b45309',
  hosts: ['aminet.net'],

  async list(ctx, path = '', page = 1) {
    if (!path) {
      // Music sections: "<a href="mods/4mat">mods/4mat</a> - Mods by 4mat (71 packages)"
      const html = await ctx.fetchText(`${BASE}tree?path=mods`);
      const entries = [];
      for (const m of html.matchAll(/<a href="(mods\/[\w.-]+)">[^<]*<\/a>\s*-\s*([^<]*?)\s*\((\d+) packages?\)/g)) {
        entries.push({ kind: 'dir', name: m[1].slice(5), path: m[1], info: `${decode(m[2])} · ${m[3]}` });
      }
      return { entries, page: 1, pages: 1 };
    }
    const html = await ctx.fetchText(`${BASE}${path}?page=${page}`);
    const entries = [];
    for (const row of html.split(/<tr class="[a-z]+row pkg_row"/).slice(1)) {
      const link = /<a href="(\/[^"]+\.(?:lha|lzh|zip|lzx|mod|mp3))">([^<]+)<\/a>/i.exec(row);
      if (!link) continue;
      const size = /class="size_col"><font[^>]*>([^<]+)</.exec(row);
      const desc = /<a href="\/package\/[^"]+">([^<]*)<\/a>/.exec(row);
      const date = />(\d{4}-\d{2}-\d{2})</.exec(row);
      entries.push({
        kind: 'file',
        name: decode(link[2]),
        url: BASE + link[1].slice(1),
        size: size ? parseSize(size[1]) : null,
        info: [desc ? text(desc[1]) : '', date ? date[1] : ''].filter(Boolean).join(' · ')
      });
    }
    return { entries, page, pages: maxPage(html, new RegExp(`href="/${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?page=(\\d+)"`, 'g')) };
  },

  canSearch: true,
  // the dice (index.js random): a sample of the whole index, through search
  randomFromIndex: true,
  canComposer: true,
  // Matches the package name, its section (mods/<artist or style>) and its description;
  // by composer only the section, which is the artist's own for most musicians
  search(ctx, query, page = 1, { composer = false, random = 0, wanted = null } = {}) {
    return searchIndex(ctx, INDEX, query, page, (line) => {
      const m = ROW.exec(line);
      if (!m) return null;
      const desc = m[4].replace(/\s+/g, ' ').trim();
      return { path: `${m[2]}/${m[1]}`, text: desc, size: parseSize(m[3]), info: [m[2].slice(5), desc].filter(Boolean).join(' · ') };
    }, {
      base: BASE,
      dirs: true,
      dirPath: (d) => (d.startsWith('mods/') ? d : null),
      field: composer ? (rec) => rec.path.split('/')[1] : null,
      random,
      wanted
    });
  }
};
