'use strict';
const dirIndex = require('./dirindex');
const { searchIndex } = require('../textindex');

const BASE = 'https://www.sampl.cz/modmelo/archiv/moduly/';
// moduly.txt.gz: one line per file, "<size>\t<path below moduly/>", rebuilt on the server
// (cztunes-index) whenever the folder changes
const INDEX = { key: 'cztunes-moduly', urls: ['https://www.sampl.cz/modmelo/archiv/moduly.txt.gz'], kind: 'gzip', encoding: 'utf-8', maxAgeDays: 1 };

module.exports = {
  id: 'cztunes',
  name: 'CZ tunes',
  tagline: 'Modules from the Czech scene, sorted by artist',
  homepage: BASE,
  mark: 'cz',
  color: '#b91c1c',
  hosts: ['www.sampl.cz'],
  ...dirIndex({ bases: [BASE] }),

  canSearch: true,
  // the dice (index.js random): a sample of the whole index, through search
  randomFromIndex: true,
  canComposer: true,
  // Folders are "<artist>/[<collection>/]<file>"; by composer only the artist folder counts
  search(ctx, query, page = 1, { composer = false, random = 0, wanted = null } = {}) {
    return searchIndex(ctx, INDEX, query, page, (line) => {
      const tab = line.indexOf('\t');
      if (tab < 1) return null;
      const size = parseInt(line.slice(0, tab), 10);
      return { path: line.slice(tab + 1), size: Number.isFinite(size) ? size : null };
    }, { base: BASE, dirs: true, field: composer ? (rec) => rec.path.split('/')[0] : null, random, wanted });
  }
};
