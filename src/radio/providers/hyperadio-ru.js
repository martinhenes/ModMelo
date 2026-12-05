'use strict';
// Hyperadio (https://stream.hyperadio.ru/) — demoscene music 24/7: modules, SID, ZX Spectrum, podcasts.
// Public, read-only JSON endpoints of the station's own player page:
//   /api/nowplaying.php  -> current song, the next song, listeners, server clock ("HH:MM")
//   /api/lastplayed.php  -> recently played, newest first
//   /api/requests.php    -> listener request queue (an array, often empty)
// Times are the server's local wall clock without a zone; the offset to UTC is worked out from
// the server clock that nowplaying reports.

const BASE = 'https://stream.hyperadio.ru';

function str(v) {
  if (v == null || typeof v === 'object') return '';
  return String(v).replace(/\s+/g, ' ').trim();
}

// "02:59" or "1:02:59" -> seconds
function seconds(v) {
  const parts = str(v).split(':').map((x) => parseInt(x, 10));
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((t, n) => t * 60 + n, 0) || null;
}

// Titles of tracker and chip files often end in the file name:
// "Knight Rider (TFG) (1985 The Fall Guys ___)_Knight_Rider_TFG.sid" -> "Knight Rider (TFG) (1985 The Fall Guys ___)"
const FILE_EXT = /\.(sid|mod|xm|s3m|it|mptm|ay|ym|sndh|nsf|spc|vgm|vgz|ahx|hvl|mp3|ogg|flac)$/i;
function cleanTitle(v) {
  let s = str(v);
  if (FILE_EXT.test(s)) s = s.replace(/\)_[^\s]*$/, ')').replace(FILE_EXT, '');
  return s.trim();
}
function cleanArtist(v) {
  const s = str(v);
  return /^unknown$/i.test(s) ? '' : s;
}

// Server clock offset from UTC in minutes, from its "HH:MM" and our UTC time
function zoneOffset(serverHM) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(str(serverHM));
  if (!m) return null;
  const now = new Date();
  let diff = (+m[1] * 60 + +m[2]) - (now.getUTCHours() * 60 + now.getUTCMinutes());
  if (diff < -720) diff += 1440;
  if (diff > 840) diff -= 1440;
  return Math.round(diff / 15) * 15;
}

// "2026-12-04 12:24:30" in server time -> unix seconds
function unix(v, offset) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(str(v));
  if (!m || offset == null) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 - offset * 60;
}

async function settle(p) {
  try { return await p; } catch { return null; }
}

module.exports = {
  id: 'hyperadio-ru',
  name: 'Hyperadio',
  short: 'Hyperadio',
  homepage: 'https://stream.hyperadio.ru/',
  logo: 'https://stream.hyperadio.ru/api/favicon.php',
  tagline: 'Demoscene music 24/7',
  hasRequests: true,
  channels: [
    {
      id: 'main',
      name: 'Hyperadio',
      streams: [
        { id: 'ogg-192', label: 'Ogg Vorbis 192 kbps', codec: 'OGG', bitrate: 192, url: `${BASE}/live2` },
        { id: 'mp3-128', label: 'MP3 128 kbps', codec: 'MP3', bitrate: 128, url: `${BASE}/live` }
      ]
    }
  ],

  async info(ctx) {
    const [np, last, req] = await Promise.all([
      settle(ctx.fetchJson(`${BASE}/api/nowplaying.php`)),
      settle(ctx.fetchJson(`${BASE}/api/lastplayed.php`)),
      settle(ctx.fetchJson(`${BASE}/api/requests.php`))
    ]);
    const offset = np ? zoneOffset(np.serverTime) : null;
    const listeners = np && Number.isFinite(parseInt(np.listeners, 10)) ? parseInt(np.listeners, 10) : null;

    const now = np && str(np.title)
      ? {
          title: cleanTitle(np.title),
          artist: cleanArtist(np.artist),
          album: str(np.album),
          artwork: '',
          started: unix(np.lastPlayed, offset),
          duration: seconds(np.duration),
          listeners,
          requestedBy: '',
          url: '',
          extra: null
        }
      : null;

    let history = (Array.isArray(last) ? last : []).map((t) => ({
      title: cleanTitle(t && t.title),
      artist: cleanArtist(t && t.artist),
      album: str(t && t.album),
      started: unix(t && t.startTime, offset),
      duration: seconds(t && t.duration),
      requestedBy: ''
    })).filter((t) => t.title);
    // lastplayed starts with the song that is playing now
    if (now && history.length && history[0].title === now.title && history[0].artist === now.artist) history = history.slice(1);

    const upcoming = np && str(np.nextTitle)
      ? [{ title: cleanTitle(np.nextTitle), artist: cleanArtist(np.nextArtist), album: '', duration: seconds(np.nextDuration), requestedBy: '', eta: now && now.started && now.duration ? now.started + now.duration : null }]
      : [];

    const requests = Array.isArray(req)
      ? req.slice(0, 20).map((r) => ({
          title: cleanTitle(r && (r.title || r.castTitle)),
          artist: cleanArtist(r && r.artist),
          requestedBy: str(r && (r.requestedBy || r.name || r.nick))
        })).filter((r) => r.title)
      : null;

    return {
      now,
      history: history.slice(0, 20),
      upcoming,
      requests,
      listeners,
      live: null,
      serverTime: Date.now() / 1000
    };
  }
};
