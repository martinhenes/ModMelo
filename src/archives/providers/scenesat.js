'use strict';
/*
  Recorded shows of SceneSat and its guest stations, through the SceneSat API
  (src/services/providers/scenesat.js): station, year, show. Shows are hours long (up to
  hundreds of MB), so they are streamed (stream: true), never downloaded.
*/
const { matcher } = require('../textindex');
const { inYears } = require('../years');

const PAGE = 100;
const OWN = 1; // SceneSat's own channel comes first
const yearOf = (r) => Number(/^(\d{4})-/.exec(r.startedAt)?.[1]) || null;
const newest = (a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : b.id - a.id);

function length(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

function entry(r, station) {
  return {
    kind: 'file',
    stream: true,
    name: r.title,
    title: r.title,
    artist: r.host || station,
    album: station,
    url: r.url,
    duration: r.duration,
    year: yearOf(r),
    info: [r.host && r.host !== station ? r.host : '', station, r.startedAt.slice(0, 10), r.duration ? length(r.duration) : ''].filter(Boolean).join(' · ')
  };
}

const paged = (list, page, map) => ({
  page,
  pages: Math.max(1, Math.ceil(list.length / PAGE)),
  entries: list.slice((page - 1) * PAGE, page * PAGE).map(map)
});

async function load(ctx) {
  const { channels, recordings } = await ctx.services.get('scenesat').library();
  const names = new Map(channels.map((c) => [c.id, c.title]));
  return { channels, recordings, toEntry: (r) => entry(r, names.get(r.channelId) || 'SceneSat') };
}

module.exports = {
  id: 'scenesat',
  name: 'SceneSat',
  tagline: 'Recorded shows of SceneSat and guest demoscene podcasts',
  homepage: 'https://scenesat.com/',
  mark: 'SAT',
  color: '#b45309',
  hosts: ['media.scenesat.com'],
  streams: true, // whole shows, played from the site: no downloads, not in the mix of all archives

  // '' stations, 'c/<channel>' its years, 'c/<channel>/<year>' the shows ('0': no date)
  async list(ctx, path = '', page = 1) {
    const { channels, recordings, toEntry } = await load(ctx);
    const [, id, year] = path.split('/');
    if (!id) {
      const count = new Map();
      for (const r of recordings) count.set(r.channelId, (count.get(r.channelId) || 0) + 1);
      const entries = channels
        .filter((c) => count.has(c.id))
        .sort((a, b) => (b.id === OWN) - (a.id === OWN) || a.title.localeCompare(b.title, 'en'))
        .map((c) => ({ kind: 'dir', name: c.title, path: `c/${c.id}`, info: String(count.get(c.id)) }));
      return { entries, page: 1, pages: 1 };
    }
    const own = recordings.filter((r) => String(r.channelId) === id);
    if (year === undefined) {
      const count = new Map();
      for (const r of own) count.set(yearOf(r) || 0, (count.get(yearOf(r) || 0) || 0) + 1);
      const entries = [...count.keys()].sort((a, b) => b - a)
        .map((y) => ({ kind: 'dir', name: y ? String(y) : '?', path: `c/${id}/${y}`, info: String(count.get(y)) }));
      return { entries, page: 1, pages: 1 };
    }
    return paged(own.filter((r) => String(yearOf(r) || 0) === year).sort(newest), page, toEntry);
  },

  canSearch: true,
  items: ['mp3'], // the formats it has (archives: search)
  // By year: when the show was on the air
  canYear: true,
  // Title, host, station and description; shows with every word in the title come first
  async search(ctx, query, page = 1, { year = null } = {}) {
    const { channels, recordings, toEntry } = await load(ctx);
    const names = new Map(channels.map((c) => [c.id, c.title]));
    const { test } = matcher(query);
    const hits = recordings
      .filter((r) => (!year || inYears(yearOf(r), year)) && (!query || test(`${r.title} ${r.host} ${names.get(r.channelId) || ''} ${r.description}`)))
      .map((r) => ({ r, first: query && test(r.title) ? 0 : 1 }))
      .sort((a, b) => a.first - b.first || newest(a.r, b.r))
      .map((x) => x.r);
    return paged(hits, page, toEntry);
  },

  // More about a show, found by its file: what the station wrote about it and its tracklist.
  // Some lists give no times (every song at 0): timed false. null: no longer in the archive.
  async details(ctx, url) {
    const api = ctx.services.get('scenesat');
    const r = (await api.library()).recordings.find((x) => x.url === url);
    if (!r) return null;
    let cues = (await api.cues(r.id)).filter((c) => c.title || c.artist);
    if (cues.length === 1 && cues[0].title === r.title) cues = []; // only the show itself
    return { description: r.description, cues, timed: cues.some((c) => c.start > 0) || (cues.length === 1 && cues[0].end != null) };
  },

  async random(ctx, n) {
    const { recordings, toEntry } = await load(ctx);
    const left = [...recordings];
    const out = [];
    while (left.length && out.length < n) out.push(toEntry(left.splice(Math.floor(Math.random() * left.length), 1)[0]));
    return { entries: out };
  }
};
