'use strict';
// Kohina (https://www.kohina.com/) — hand-picked chip tunes from classic computers and consoles:
// SID, Amiga, Atari ST, arcade, NES, Mega Drive, PC… The streams run on Icecast behind
// kohina.brona.dk (HTTPS); its web player reads /stats.json, which is used here:
//   { history: [[startUnix, "Artist - Title - … - Platform", seconds, …], …]  oldest first, the
//     last one plays now
//     queue:   [["Artist - Title - … - Platform", seconds, …], …]          the next songs in order
//     listeners: [now, …], server: { Now: ISO time, Delay: ms } }
// No requests, no artwork.

const STREAMS = 'https://kohina.brona.dk/icecast';
const STATS = 'https://player.kohina.com/stats.json';

function str(v) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}
function num(v) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

// "Chris Hülsbeck - Turrican 2 - The Great Bath (Level 2.3) - Amiga": the first part is the
// composer, the last the machine (shown as the album), the rest the title
function split(full) {
  const parts = str(full).split(' - ').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) return { artist: parts[0], title: parts.slice(1, -1).join(' – '), album: parts[parts.length - 1] };
  if (parts.length === 2) return { artist: parts[0], title: parts[1], album: '' };
  return { artist: '', title: parts[0] || '', album: '' };
}

module.exports = {
  id: 'kohina',
  name: 'Kohina',
  short: 'Kohina',
  homepage: 'https://www.kohina.com/',
  logo: '',
  tagline: 'Old school game and demo music',
  hasRequests: false,
  channels: [
    {
      id: 'main',
      name: 'Kohina',
      streams: [
        { id: 'aac', label: 'AAC', codec: 'AAC', bitrate: null, url: `${STREAMS}/stream.aac` },
        { id: 'ogg-128', label: 'Ogg Vorbis 128 kbps', codec: 'OGG', bitrate: 128, url: `${STREAMS}/stream.ogg` }
      ]
    }
  ],

  async info(ctx) {
    const s = await ctx.fetchJson(STATS);
    const parsed = Date.parse(s && s.server && s.server.Now);
    const serverTime = Number.isFinite(parsed) ? parsed / 1000 : Date.now() / 1000;
    const plays = (Array.isArray(s && s.history) ? s.history : [])
      .filter((h) => Array.isArray(h) && str(h[1]))
      .map((h) => ({ ...split(h[1]), started: num(h[0]), duration: num(h[2]) }));
    const listeners = Array.isArray(s && s.listeners) ? num(s.listeners[0]) : null;

    const cur = plays.length ? plays[plays.length - 1] : null;
    const now = cur
      ? { title: cur.title, artist: cur.artist, album: cur.album, artwork: '', started: cur.started, duration: cur.duration, listeners, requestedBy: '', url: '', extra: null }
      : null;

    // The queue follows the current song, one after the other
    let eta = cur && cur.started && cur.duration ? cur.started + cur.duration : null;
    const upcoming = (Array.isArray(s && s.queue) ? s.queue : [])
      .filter((q) => Array.isArray(q) && str(q[0]))
      .slice(0, 20)
      .map((q) => {
        const item = { ...split(q[0]), duration: num(q[1]), requestedBy: '', eta };
        eta = eta != null && item.duration != null ? eta + item.duration : null;
        return item;
      });

    return {
      now,
      history: plays
        .slice(0, -1)
        .reverse()
        .slice(0, 20)
        .map((p) => ({ title: p.title, artist: p.artist, album: p.album, started: p.started, duration: p.duration, requestedBy: '' })),
      upcoming,
      requests: null,
      listeners,
      live: null,
      serverTime
    };
  }
};
