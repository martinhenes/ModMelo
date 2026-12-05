'use strict';
// Small HTML helpers for the archive providers (no DOM: runs in Node and in the Android bundle)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const text = (s) => decode(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function safeDecodeURI(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// "342K", "1.2 MiB", "12345" → bytes (approximate), else null
function parseSize(s) {
  const m = /^(\d+(?:\.\d+)?)\s*([KMG])?(?:i?B)?$/i.exec(String(s || '').trim());
  if (!m) return null;
  const mult = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[(m[2] || '').toUpperCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}

/**
 * Entries of an Apache/nginx/lighttpd directory index page:
 * [{ name, href, dir, size }] (parent, sort and absolute links skipped).
 */
function parseDirListing(html) {
  const out = [];
  const seen = new Set();
  for (const chunk of String(html).split(/<tr[\s>]|\n/i)) {
    const m = /<a\s[^>]*href="([^"]+)"[^>]*>/i.exec(chunk);
    if (!m) continue;
    const href = decode(m[1]);
    if (/^(\?|\/|\.\.|#|[a-z]+:)/i.test(href) || seen.has(href)) continue;
    seen.add(href);
    const dir = href.endsWith('/');
    const name = safeDecodeURI(dir ? href.slice(0, -1) : href);
    const after = text(chunk.slice(m.index + m[0].length).replace(/^[^<]*<\/a>/i, ''));
    let size = null;
    if (!dir) {
      const sm = /(?:^|\s)(\d+(?:\.\d+)?\s?[KMG](?:i?B)?|\d{3,})(?:\s|$)/i.exec(after.replace(/\d{4}-\w{2,3}-\d{2}\s+\d{2}:\d{2}/, ''));
      if (sm) size = parseSize(sm[1]);
    }
    out.push({ name, href, dir, size });
  }
  return out;
}

const maxPage = (html, re) => {
  let max = 1;
  for (const m of String(html).matchAll(re)) max = Math.max(max, Number(m[1]) || 1);
  return max;
};

module.exports = { decode, text, parseSize, parseDirListing, maxPage, safeDecodeURI };
