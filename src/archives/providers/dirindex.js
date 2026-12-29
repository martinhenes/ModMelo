'use strict';
// Shared provider logic for archives that are plain HTTP directory listings
// (Modland, HVSC, scene.org): the path is the URL path below `bases[i]`.
// fileBase: the base of the files' addresses, when not the one that answered (see sceneorg.js)
const { parseDirListing } = require('../html');

module.exports = function dirIndex({ bases, fileBase = '', fileFilter = () => true }) {
  async function fetchFirst(ctx, path) {
    let lastErr;
    for (const base of bases) {
      try {
        return { base, html: await ctx.fetchText(base + path) };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  return {
    async list(ctx, path = '') {
      const { base, html } = await fetchFirst(ctx, path);
      const entries = [];
      for (const e of parseDirListing(html)) {
        if (e.dir) entries.push({ kind: 'dir', name: e.name, path: path + e.href });
        else if (fileFilter(e.name)) entries.push({ kind: 'file', name: e.name, url: (fileBase || base) + path + e.href, size: e.size });
      }
      // Folders first, each group in natural order
      entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.kind === 'dir' ? -1 : 1));
      return { entries, page: 1, pages: 1 };
    }
  };
};
