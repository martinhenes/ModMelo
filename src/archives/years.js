'use strict';
/*
  Search by year (Archives → search options → Year). opts.year = { from, to } reaches the
  providers with canYear; each filters in its own way:
    zxart       the API's own year filter (the year the tune was written)
    asma        the "date" field of the tune database
    amigaremix  the date the remix was published on the site (newest first)
    kwed        the same
  For the two sites listed newest first, byDate() finds the pages of those years without
  reading the whole list: a binary search for the first page that reaches them, then the
  following pages until they are older.
*/

const MAX_COLLECT_PAGES = 15; // pages read past the first one of the years
const MAX_ENTRIES = 500;

// A year range from the renderer (numbers), checked
function cleanYears(y) {
  if (!y || typeof y !== 'object') return null;
  const from = Math.trunc(Number(y.from));
  const to = Math.trunc(Number(y.to));
  if (!(from >= 1950 && to <= 2100 && from <= to)) return null;
  return { from, to };
}

const inYears = (year, y) => year != null && year >= y.from && year <= y.to;

// The first four-digit year in a text ("1986", "1986-87", "c. 1990")
function firstYear(s) {
  const m = /\b(19\d\d|20\d\d)\b/.exec(String(s || ''));
  return m ? Number(m[1]) : null;
}

/*
  Entries of a list sorted newest first, from the years y.
  fetchPage(page) -> { entries: [{ …, year }], pages }
*/
async function byDate(fetchPage, y) {
  const got = new Map();
  const get = async (p) => {
    if (!got.has(p)) got.set(p, await fetchPage(p));
    return got.get(p);
  };
  const lastYear = (res) => {
    const ys = res.entries.map((e) => e.year).filter((v) => v != null);
    return ys.length ? ys[ys.length - 1] : null;
  };
  const first = await get(1);
  const pages = Math.max(1, Number(first.pages) || 1);
  // The first page whose last entry is not newer than the years
  let start = 1;
  const l1 = lastYear(first);
  if (l1 != null && l1 > y.to) {
    let lo = 2;
    let hi = pages;
    start = pages + 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const ly = lastYear(await get(mid));
      if (ly == null || ly <= y.to) {
        start = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
  }
  const entries = [];
  for (let p = start; p <= pages && p < start + MAX_COLLECT_PAGES && entries.length < MAX_ENTRIES; p++) {
    const res = await get(p);
    for (const e of res.entries) if (inYears(e.year, y)) entries.push(e);
    const ly = lastYear(res);
    if (ly != null && ly < y.from) break;
  }
  return { entries: entries.slice(0, MAX_ENTRIES), page: 1, pages: 1 };
}

module.exports = { cleanYears, inYears, firstYear, byDate };
