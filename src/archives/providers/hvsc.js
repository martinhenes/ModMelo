'use strict';
const dirIndex = require('./dirindex');
const { searchIndex } = require('../textindex');

const MIRRORS = ['https://hvsc.brona.dk/HVSC/C64Music/', 'https://www.prg.dtu.dk/HVSC/C64Music/'];
// Songlengths.md5 lists every tune: "; /MUSICIANS/H/Hubbard_Rob/Commando.sid" followed by
// "<md5>=3:55.594 1:01.288 …" (the length of each subsong)
const INDEX = {
  key: 'hvsc-songlengths',
  urls: MIRRORS.map((m) => `${m}DOCUMENTS/Songlengths.md5`),
  kind: 'plain',
  encoding: 'utf-8',
  maxAgeDays: 30
};

function lengthInfo(s) {
  const times = s.trim().split(/\s+/).filter(Boolean);
  if (!times.length) return '';
  const first = times[0].replace(/\.\d+$/, '');
  return times.length > 1 ? `${first} · ${times.length} subsongs` : first;
}

module.exports = {
  id: 'hvsc',
  name: 'HVSC (C64 SID)',
  tagline: 'High Voltage SID Collection: Commodore 64 music',
  homepage: 'https://www.hvsc.c64.org/',
  mark: '64',
  color: '#2563eb',
  hosts: ['hvsc.brona.dk', 'www.prg.dtu.dk'],
  ...dirIndex({ bases: MIRRORS, fileFilter: (name) => /\.sid$/i.test(name) }),

  canSearch: true,
  items: ['sid'], // the formats it has (archives: search)
  // the dice (index.js random): a sample of the whole index, through search
  randomFromIndex: true,
  canComposer: true,
  // By composer: only tunes in a musician's folder (MUSICIANS/<letter>/<Name>/…)
  search(ctx, query, page = 1, { composer = false, random = 0, wanted = null } = {}) {
    let last = null; // the entry of the tune whose length line comes next
    return searchIndex(ctx, INDEX, query, page, (line) => {
      if (line.startsWith('; /')) {
        last = null;
        const p = line.slice(3).trim();
        return {
          path: p,
          attach: (entry) => {
            last = entry;
          }
        };
      }
      const eq = line.indexOf('=');
      if (last && eq > 0 && /^[0-9a-f]{32}$/i.test(line.slice(0, eq))) {
        const len = lengthInfo(line.slice(eq + 1));
        if (len) last.info = last.info ? `${last.info} · ${len}` : len;
        last = null;
      }
      return null;
    }, {
      base: MIRRORS[0],
      dirs: true,
      field: composer ? (rec) => (rec.path.startsWith('MUSICIANS/') ? rec.path.split('/')[2] : '') : null,
      random,
      wanted
    });
  }
};
