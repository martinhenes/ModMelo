'use strict';
const dirIndex = require('./dirindex');
const { searchIndex } = require('../textindex');
const formats = require('../../shared/formats');
const { playableName } = require('../unpack');

const BASE = 'https://http.us.scene.org/pub/scene.org/music/';
// filelist.txt.gz lists the whole archive, one "./<path>" per line; only music/ is searched
const INDEX = {
  key: 'sceneorg-filelist',
  urls: ['https://http.us.scene.org/pub/scene.org/filelist.txt.gz'],
  kind: 'gzip',
  encoding: 'windows-1252',
  maxAgeDays: 7
};
const PREFIX = './music/';
const PACKAGES = new Set(['zip', 'lha', 'lzh']);

// files.scene.org itself has no plain listing; its US mirror does
module.exports = {
  id: 'sceneorg',
  name: 'Scene.org',
  tagline: 'The demoscene file archive: music disks, compos and artists',
  homepage: 'https://files.scene.org/',
  mark: 'S',
  color: '#525252',
  hosts: ['http.us.scene.org'],
  ...dirIndex({ bases: [BASE] }),

  canSearch: true,
  search(ctx, query, page = 1) {
    return searchIndex(ctx, INDEX, query, page, (line) => (line.startsWith(PREFIX) ? { path: line.slice(PREFIX.length) } : null), {
      base: BASE,
      dirs: true,
      // Music and packages only, not the .nfo, .txt and .exe files around them
      keep: (name) => PACKAGES.has(formats.extOf(name)) || !!playableName(name)
    });
  }
};
