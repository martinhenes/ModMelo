'use strict';
// ArcadeRadio (https://www.arcaderadio.com/) — retro video game & anime music.
// Hosted by ReliaStream on Centova Cast (cc-web) in front of Icecast 2.4.4 with Centova AutoDJ.
// Public, read-only endpoints used:
//   Centova widget RPC  /external/rpc.php?m=streaminfo.get   -> now playing, artwork, listeners, source state
//   Centova widget RPC  /external/rpc.php?m=recenttracks.get -> recently played (with unix start times)
//   Icecast             /proxy/arcaderadio/status-json.xsl   -> per-mount listeners, live mount detection
// Centova only exposes a request *submission* form (write) — there is no public request queue or
// upcoming list, so upcoming is [] and requests is null.

const SERVER = 'https://server10.reliastream.com';
const USER = 'arcaderadio';
const RPC = `${SERVER}/external/rpc.php`;
const MP3_MOUNT = '/stream2';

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
function absUrl(u) {
  const s = str(u);
  if (!s) return '';
  try { return new URL(s, 'https://arcaderadio.com/').href.replace(/^http:\/\//i, 'https://'); } catch { return ''; }
}

// Artist field holds "<PLATFORM> <Game>" (e.g. "NEO GEO CD Art Of Fighting"); expose the game as album.
const PLATFORMS = [
  'NEO GEO CD', 'NEO GEO', 'SEGA CD', 'SEGA SATURN', 'SEGA GENESIS', 'SEGA MASTER SYSTEM', 'GENESIS',
  'TURBO GRAFX CD', 'TURBO GRAFX', 'TURBOGRAFX', 'PC ENGINE', 'DREAMCAST', 'NINTENDO 64', 'N64',
  'SUPER NINTENDO', 'SNES', 'NES', 'GAMECUBE', 'PSX', 'PS1', 'PS2', 'PLAYSTATION', 'ARCADE', '3DO', 'JAGUAR'
];
function splitGame(artist) {
  for (const p of PLATFORMS) {
    if (artist.toUpperCase().startsWith(p + ' ') && artist.length > p.length + 1) {
      return { platform: p, game: artist.slice(p.length).trim() };
    }
  }
  return { platform: '', game: artist };
}

function same(a, b) {
  return a && b && a.title.toLowerCase() === b.title.toLowerCase() && a.artist.toLowerCase() === b.artist.toLowerCase();
}

async function settle(p) {
  try { return await p; } catch { return null; }
}

module.exports = {
  id: 'arcaderadio',
  name: 'Arcade Radio',
  short: 'Arcade Radio',
  homepage: 'https://www.arcaderadio.com/',
  logo: 'https://www.arcaderadio.com/images/arcaderadio_gamepad.png',
  tagline: 'Retro video game soundtracks and anime music',
  hasRequests: false,
  channels: [
    {
      id: 'main',
      name: 'Arcade Radio',
      streams: [
        { id: 'mp3-192', label: 'MP3 192 kbps', codec: 'MP3', bitrate: 192, url: `${SERVER}/proxy/${USER}/stream2` },
        { id: 'aac-64', label: 'AAC 64 kbps', codec: 'AAC', bitrate: 64, url: `${SERVER}/proxy/${USER}/stream` }
      ]
    }
  ],

  async info(ctx, channelId) { // eslint-disable-line no-unused-vars
    const q = `username=${USER}&charset=&rid=${USER}`;
    const [si, rt, ice] = await Promise.all([
      settle(ctx.fetchJson(`${RPC}?m=streaminfo.get&${q}&mountpoint=${encodeURIComponent(MP3_MOUNT)}`)),
      settle(ctx.fetchJson(`${RPC}?m=recenttracks.get&${q}&mountpoint=&limit=21`)),
      settle(ctx.fetchJson(`${SERVER}/proxy/${USER}/status-json.xsl`))
    ]);

    const info = (si && Array.isArray(si.data) && si.data[0] && typeof si.data[0] === 'object') ? si.data[0] : {};
    const track = (info.track && typeof info.track === 'object') ? info.track : {};

    // Recent tracks: data = [ [ {artist,title,album,image,time}, ... ], ... ]
    let recent = [];
    if (rt && Array.isArray(rt.data) && Array.isArray(rt.data[0])) {
      recent = rt.data[0]
        .filter((t) => t && typeof t === 'object')
        .map((t) => ({
          artist: str(t.artist),
          title: str(t.title),
          album: str(t.album),
          image: absUrl(t.image),
          started: num(t.time)
        }))
        .filter((t) => t.title || t.artist);
    }

    // Now playing
    let artist = str(track.artist);
    let title = str(track.title);
    if (!title && !artist) {
      const raw = str(info.song || info.rawmeta);
      const i = raw.indexOf(' - ');
      if (i > 0) { artist = raw.slice(0, i).trim(); title = raw.slice(i + 3).trim(); } else title = raw;
    }
    if (!title && !artist && recent[0]) ({ artist, title } = recent[0]);
    const nowItem = { artist, title };

    let started = num(track.started);
    let history = recent;
    if (recent[0] && same(recent[0], nowItem)) {
      if (started == null) started = recent[0].started;
      history = recent.slice(1);
    }

    // Icecast stats: total listeners and live-source detection
    let iceListeners = null;
    let liveSource = null;
    const sources = ice && ice.icestats ? ice.icestats.source : null;
    const list = Array.isArray(sources) ? sources : (sources && typeof sources === 'object' ? [sources] : []);
    for (const s of list) {
      if (!s || typeof s !== 'object') continue;
      const l = num(s.listeners);
      if (l != null) iceListeners = (iceListeners || 0) + l;
      const url = str(s.listenurl);
      if (/\/(stream2_)?live$/.test(url) && (s.server_name || s.title)) liveSource = s;
    }
    const listeners = num(info.listenertotal) != null ? num(info.listenertotal) : iceListeners;

    const live = liveSource
      ? { show: str(liveSource.server_name) || str(liveSource.title) || 'Live', dj: null }
      : null;

    const album = str(track.album);
    const { platform, game } = splitGame(artist);
    const playlist = track.playlist && typeof track.playlist === 'object' ? str(track.playlist.title) : '';
    const duration = num(track.length);

    // Durations of history items are derived from the next track's start time (Centova gives none).
    const withDur = [];
    let nextStart = started;
    for (const h of history.slice(0, 20)) {
      const d = (nextStart != null && h.started != null && nextStart > h.started) ? nextStart - h.started : null;
      const g = splitGame(h.artist);
      withDur.push({
        title: h.title,
        artist: h.artist,
        album: h.album || (g.platform ? g.game : ''),
        started: h.started,
        duration: d != null && d < 3600 ? d : null,
        requestedBy: null,
        artwork: h.image
      });
      nextStart = h.started;
    }

    return {
      now: {
        title,
        artist,
        album: album || (platform ? game : ''),
        artwork: absUrl(track.imageurl) || (recent[0] && same(recent[0], nowItem) ? recent[0].image : ''),
        started,
        duration: duration && duration > 0 ? duration : null,
        listeners,
        requestedBy: null,
        url: 'https://www.arcaderadio.com/',
        extra: {
          platform: platform || null,
          playlist: playlist || null,
          autodj: str(info.autodj) || null,
          server: str(info.server) || null,
          maxListeners: num(info.maxlisteners)
        }
      },
      history: withDur,
      upcoming: [],
      requests: null,
      listeners,
      live,
      serverTime: Date.now() / 1000
    };
  }
};
