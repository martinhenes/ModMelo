'use strict';
/*
  ASMA, the Atari SAP Music Archive (asma.atari.org): Atari 8-bit (POKEY) music as .sap
  files, played by ASAP. Browsing is the site's plain directory listing of /asma/
  (Composers, Games, Groups, Misc, Unknown). Search reads asmadb/asmadb.js, the database
  the site's own ASMA DB page loads: one line per tune,
    {"filePath": "Composers/Aki/Atari_Style.sap", "title": "…", "author": "<?> (Aki)", "date": "2013", …}
  The site allows cross-origin requests, so this works in the web version too.
*/
const dirIndex = require('./dirindex');
const { searchIndex } = require('../textindex');
const { firstYear, inYears } = require('../years');

const BASE = 'https://asma.atari.org/asma/';
const INDEX = { key: 'asma-asmadb', urls: ['https://asma.atari.org/asmadb/asmadb.js'], kind: 'plain', encoding: 'utf-8', maxAgeDays: 7 };
// Not music: the archive's own documents
const SKIP_DIRS = new Set(['Docs']);

const listing = dirIndex({ bases: [BASE], fileFilter: (name) => /\.sap$/i.test(name) });
// "<?> (Aki)" -> "Aki"; "Jakub Husak (JHusak)" stays
const authorOf = (s) => String(s || '').replace(/^<\?>\s*\((.*)\)$/, '$1').replace(/<\?>/g, '?').trim();

module.exports = {
  id: 'asma',
  name: 'ASMA (Atari 8-bit)',
  tagline: 'Atari SAP Music Archive: Atari XL/XE POKEY music',
  homepage: 'https://asma.atari.org/',
  mark: 'SAP',
  color: '#c2410c',
  hosts: ['asma.atari.org'],

  async list(ctx, path = '', page = 1) {
    const res = await listing.list(ctx, path, page);
    if (!path) res.entries = res.entries.filter((e) => !(e.kind === 'dir' && SKIP_DIRS.has(e.name)));
    // Names are written with "_" for spaces ("Anschuetz_Eric", "Fruity_Pete_Game_Over.sap")
    for (const e of res.entries) e.name = e.name.replace(/_/g, ' ');
    return res;
  },

  canSearch: true,
  items: ['sap'], // the formats it has (archives: search)
  // the dice (index.js random): a sample of the whole index, through search
  randomFromIndex: true,
  canComposer: true,
  // By year: the tune's "date" (the year it was written)
  canYear: true,
  // Title, author and path; by composer only the author field
  search(ctx, query, page = 1, { composer = false, year = null, random = 0, wanted = null } = {}) {
    return searchIndex(ctx, INDEX, query, page, (line) => {
      const i = line.indexOf('{"filePath"');
      if (i < 0 || i > 3) return null;
      let r;
      try {
        r = JSON.parse(line.slice(i).replace(/,\s*$/, ''));
      } catch {
        return null;
      }
      if (!r.filePath || !/\.sap$/i.test(r.filePath)) return null;
      const author = authorOf(r.author);
      return {
        path: r.filePath,
        year: firstYear(r.date),
        size: Number(r.fileSize) || null,
        text: `${r.title || ''} ${author}`,
        author,
        info: [author, r.date, r.filePath.split('/').slice(0, -1).join(' / ').replace(/_/g, ' ')].filter(Boolean).join(' · '),
        attach: (entry) => {
          if (r.title) {
            entry.name = author ? `${author} – ${r.title}` : r.title;
            entry.fileName = r.filePath.split('/').pop();
            entry.title = r.title;
          }
          if (author && author !== '?') entry.artist = author;
        }
      };
    }, { base: BASE, field: composer ? (rec) => rec.author : null, filter: year ? (rec) => inYears(rec.year, year) : null, random, wanted });
  }
};
