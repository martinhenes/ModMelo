'use strict';
const dirIndex = require('./dirindex');
const { searchIndex } = require('../textindex');
const formats = require('../../shared/formats');
const { playableName } = require('../unpack');

// files.scene.org itself has no plain listing; its mirrors do. Asked in this order.
const MIRRORS = ['https://http.hu.scene.org/', 'https://http.us.scene.org/pub/scene.org/'];
// A song's address is always the one on the US mirror, whichever mirror it comes from: saved
// playlists, the download cache and older versions of the app (shared playlists) know it by that
const BASE = `${MIRRORS[1]}music/`;
// filelist.txt.gz lists the whole archive, one "./<path>" per line; only music/ is searched
const INDEX = {
  key: 'sceneorg-filelist',
  urls: MIRRORS.map((m) => `${m}filelist.txt.gz`),
  kind: 'gzip',
  encoding: 'windows-1252',
  maxAgeDays: 7
};
const PREFIX = './music/';
const PACKAGES = new Set(['zip', 'lha', 'lzh']);

module.exports = {
  id: 'sceneorg',
  name: 'Scene.org',
  tagline: 'The demoscene file archive: music disks, compos and artists',
  homepage: 'https://files.scene.org/',
  mark: 'S',
  color: '#525252',
  hosts: ['http.hu.scene.org', 'http.us.scene.org'],
  mirrors: MIRRORS,
  ...dirIndex({ bases: MIRRORS.map((m) => `${m}music/`), fileBase: BASE }),

  canSearch: true,
  canComposer: true,
  // By composer: only files in an artist's folder (artists/<name>/…) whose name matches
  search(ctx, query, page = 1, { composer = false } = {}) {
    return searchIndex(ctx, INDEX, query, page, (line) => (line.startsWith(PREFIX) ? { path: line.slice(PREFIX.length) } : null), {
      base: BASE,
      dirs: true,
      // Music and packages only, not the .nfo, .txt and .exe files around them
      keep: (name) => PACKAGES.has(formats.extOf(name)) || !!playableName(name),
      field: composer ? (rec) => (rec.path.startsWith('artists/') ? rec.path.split('/')[1] : '') : null
    });
  }
};
