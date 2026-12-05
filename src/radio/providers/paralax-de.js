'use strict';
// Radio PARALAX (https://www.radio-paralax.de/) — chiptune and video game remixes, from Germany.
// The streams run on SHOUTcast 2.6, whose public, read-only status endpoints are used:
//   /stats?sid=1&json=1         -> current song title ("Artist - Title"), listeners
//   /played?sid=1&type=json     -> recently played, newest first, with unix start times
// Song titles carry no duration and there is no public upcoming list or request queue.

const SERVER = 'https://ssl.radio-paralax.de:8443';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeChar(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => safeChar(parseInt(d, 10), m))
    .replace(/&([a-z]+);/gi, (m, n) => (ENTITIES[n.toLowerCase()] != null ? ENTITIES[n.toLowerCase()] : m));
}
function safeChar(code, fallback) {
  try { return String.fromCodePoint(code); } catch { return fallback; }
}
function str(v) {
  if (v == null || typeof v === 'object') return '';
  return decode(v).replace(/\s+/g, ' ').trim();
}
function num(v) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

// SHOUTcast titles are "Artist - Title"; the first " - " splits them
function split(full) {
  const s = str(full);
  const i = s.indexOf(' - ');
  return i > 0 ? { artist: s.slice(0, i).trim(), title: s.slice(i + 3).trim() } : { artist: '', title: s };
}

async function settle(p) {
  try { return await p; } catch { return null; }
}

module.exports = {
  id: 'paralax-de',
  name: 'Radio PARALAX',
  short: 'PARALAX',
  homepage: 'https://www.radio-paralax.de/',
  logo: 'https://www.radio-paralax.de/wp-content/uploads/2018/06/banner_125_125.jpg',
  tagline: 'Chiptune and video game remixes',
  hasRequests: false,
  channels: [
    {
      id: 'main',
      name: 'Radio PARALAX',
      streams: [
        { id: 'mp3-192', label: 'MP3 192 kbps', codec: 'MP3', bitrate: 192, url: `${SERVER}/` },
        { id: 'aac-48', label: 'AAC+ 48 kbps', codec: 'AAC', bitrate: 48, url: `${SERVER}/stream/2/` }
      ]
    }
  ],

  async info(ctx) {
    const [stats, played] = await Promise.all([
      settle(ctx.fetchJson(`${SERVER}/stats?sid=1&json=1`)),
      settle(ctx.fetchJson(`${SERVER}/played?sid=1&type=json`))
    ]);
    const listeners = stats ? num(stats.currentlisteners) : null;

    const plays = (Array.isArray(played) ? played : [])
      .map((p) => ({ ...split(p && p.title), started: num(p && p.playedat) }))
      .filter((p) => p.title);

    // The newest play is the current song; fall back to the stats title
    let now = null;
    const current = stats && stats.songtitle ? split(stats.songtitle) : null;
    if (plays.length && (!current || plays[0].title === current.title)) {
      now = { ...plays[0], album: '', artwork: '', duration: null, listeners, requestedBy: '', url: '', extra: null };
      plays.shift();
    } else if (current && current.title) {
      now = { ...current, album: '', artwork: '', started: null, duration: null, listeners, requestedBy: '', url: '', extra: null };
    }

    return {
      now,
      // Each song ran until the next one started
      history: plays.slice(0, 20).map((p, i) => {
        const end = i === 0 ? (now && now.started) : plays[i - 1].started;
        return {
          title: p.title,
          artist: p.artist,
          album: '',
          started: p.started,
          duration: end && p.started && end > p.started ? end - p.started : null,
          requestedBy: ''
        };
      }),
      upcoming: [],
      requests: null,
      listeners,
      live: null,
      serverTime: Date.now() / 1000
    };
  }
};
