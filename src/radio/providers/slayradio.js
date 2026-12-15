'use strict';
// SLAY Radio (https://www.slayradio.org/) — C64 remixes and SID music, live shows, since 1999.
// Public, read-only JSON endpoint of the station's own site (CORS open):
//   /api.php?query=nowplaying -> current song (start time, duration, listeners, requester,
//                                album cover), the next song and when it starts, live show flag
// There is no public history or request list, so the history is the songs this provider has
// seen play since the app started. The streams are plain HTTP (Icecast/SHOUTcast relays).

const BASE = 'https://www.slayradio.org';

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
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Songs seen playing, newest first (the API has no history of its own)
const seen = [];
function remember(song) {
  if (!song.title || !song.started) return;
  if (seen.length && seen[0].started === song.started && seen[0].title === song.title) return;
  seen.unshift(song);
  seen.length = Math.min(seen.length, 21);
}

module.exports = {
  id: 'slayradio',
  name: 'SLAY Radio',
  short: 'SLAY',
  homepage: 'https://www.slayradio.org/',
  logo: 'https://www.slayradio.org/images/fb_icon_220_new.jpeg',
  tagline: 'C64 remixes, SID music and live shows',
  hasRequests: false,
  channels: [
    {
      id: 'main',
      name: 'SLAY Radio',
      streams: [
        { id: 'mp3-128', label: 'MP3 128 kbps (relay 4, http)', codec: 'MP3', bitrate: 128, url: 'http://relay4.slayradio.org:8000/' },
        { id: 'mp3-128-r1', label: 'MP3 128 kbps (relay 1, http)', codec: 'MP3', bitrate: 128, url: 'http://relay1.slayradio.org:8000/' },
        { id: 'aac-128', label: 'AAC 128 kbps (http)', codec: 'AAC', bitrate: 128, url: 'http://relay4.slayradio.org:8300/' },
        { id: 'mp3-56', label: 'MP3 56 kbps (http)', codec: 'MP3', bitrate: 56, url: 'http://relay4.slayradio.org:8100/' }
      ]
    }
  ],

  async info(ctx) {
    let d = null;
    try {
      const res = await ctx.fetchJson(`${BASE}/api.php?query=nowplaying`);
      d = res && !res.error && res.data && typeof res.data === 'object' ? res.data : null;
    } catch {
      d = null;
    }
    if (!d) return { now: null, history: seen.slice(1, 21), upcoming: [], requests: null, listeners: null, live: null, serverTime: Date.now() / 1000 };

    const listeners = num(d.listeners);
    const live = Number(d.live) === 1;
    const picture = str(d.picture);
    const now = {
      title: str(d.title),
      artist: str(d.artist),
      album: str(d.album),
      artwork: picture ? `${BASE}/images/album-covers/${encodeURIComponent(picture)}` : '',
      started: num(d.date_played),
      duration: live ? null : num(d.duration),
      listeners,
      requestedBy: str(d.requestedBy),
      url: !live && d.id ? `${BASE}/songinfo/${encodeURIComponent(d.id)}` : '',
      extra: d.albumyear && str(d.albumyear) !== '0' ? { year: str(d.albumyear) } : null
    };
    if (!live) remember({ title: now.title, artist: now.artist, album: now.album, started: now.started, duration: now.duration, requestedBy: now.requestedBy });

    const next = d.next_song && typeof d.next_song === 'object' && Number(d.next_song.live) !== 1 ? d.next_song : null;
    const history = (seen.length && seen[0].started === now.started ? seen.slice(1) : seen.slice()).slice(0, 20);

    return {
      now,
      history,
      upcoming: next && str(next.title)
        ? [{ title: str(next.title), artist: str(next.artist), album: str(next.album), duration: null, requestedBy: '', eta: num(d.next_song_date) }]
        : [],
      requests: null,
      listeners,
      // Live shows: "title" is the show, "artist" the DJ
      live: live ? { show: now.title, dj: now.artist } : null,
      serverTime: Date.now() / 1000
    };
  }
};
