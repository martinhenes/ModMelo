'use strict';
const dirIndex = require('./dirindex');
const { searchIndex } = require('../textindex');

const BASE = 'https://ftp.modland.com/pub/modules/';
// allmods.zip: one line per module, "<size>\t<path below pub/modules/>", refreshed daily by Modland
const INDEX = { key: 'modland-allmods', urls: ['https://ftp.modland.com/allmods.zip'], kind: 'zip', encoding: 'utf-8', maxAgeDays: 7 };

module.exports = {
  id: 'modland',
  name: 'Modland',
  tagline: 'Hundreds of thousands of modules sorted by format and artist',
  homepage: 'https://ftp.modland.com/',
  mark: 'ml',
  color: '#1d4ed8',
  hosts: ['ftp.modland.com'],
  ...dirIndex({ bases: [BASE] }),

  canSearch: true,
  // the dice (index.js random): a sample of the whole index, through search
  randomFromIndex: true,
  canComposer: true,
  // Folder names are "<format>/<artist>/[<collection>/]<file>", so a search finds artists and formats too;
  // by composer only the artist folder counts
  search(ctx, query, page = 1, { composer = false, random = 0, wanted = null } = {}) {
    return searchIndex(ctx, INDEX, query, page, (line) => {
      const tab = line.indexOf('\t');
      if (tab < 1) return null;
      const size = parseInt(line.slice(0, tab), 10);
      return { path: line.slice(tab + 1), size: Number.isFinite(size) ? size : null };
    }, { base: BASE, dirs: true, field: composer ? (rec) => rec.path.split('/')[1] : null, random, wanted });
  }
};
