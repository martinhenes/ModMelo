'use strict';
// Rainwave (https://rainwave.cc) — video game music radio with several stations and song elections.
//
// Read-only, anonymous endpoints only:
//   GET https://rainwave.cc/api4/info?sid=<sid>   (documented as GET + CORS, no API key needed)
//   GET https://relay.rainwave.cc/status-json.xsl (Icecast status of the official relay; listener counts)
// Never calls vote/request/fave/rate or anything that needs user_id + key.
//
// Politeness: Rainwave's /api4/info is what the web client polls; one request per station per
// song change (or every ~30 s at most) is plenty. The Icecast status is cached here for 60 s.

const BASE = 'https://rainwave.cc';
const RELAY = 'https://relay.rainwave.cc';

// sid → relay mount key. From /api4/stations (stable; API is declared frozen).
const STATIONS = [
  { sid: 5, id: 'all', name: 'All', key: 'all' },
  { sid: 1, id: 'game', name: 'Game', key: 'game' },
  { sid: 2, id: 'ocremix', name: 'OC ReMix', key: 'ocremix' },
  { sid: 3, id: 'covers', name: 'Covers', key: 'covers' },
  { sid: 4, id: 'chiptune', name: 'Chiptunes', key: 'chiptune' },
  { sid: 6, id: 'chill', name: 'Chill', key: 'chill' }
];

function streamsFor(key) {
  return [
    { id: 'ogg-112', label: 'Ogg Vorbis 112 kbps', codec: 'OGG', bitrate: 112, url: `${RELAY}/${key}.ogg` },
    { id: 'mp3-112', label: 'MP3 112 kbps', codec: 'MP3', bitrate: 112, url: `${RELAY}/${key}.mp3` }
  ];
}

// ---------- helpers (all tolerant of garbage input) ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return Number.isFinite(n) ? String.fromCodePoint(n) : m; } catch { return m; }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}
function str(v) {
  if (v === null || v === undefined) return null;
  const s = decode(String(v)).trim();
  return s ? s : null;
}
function num(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) ? n : null;
}
function arr(v) { return Array.isArray(v) ? v : []; }
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function abs(u) {
  const s = str(u);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  return BASE + (s.startsWith('/') ? '' : '/') + s;
}

function artists(song) {
  const names = arr(song.artists)
    .slice()
    .sort((a, b) => (num(obj(a).order) ?? 0) - (num(obj(b).order) ?? 0))
    .map((a) => str(obj(a).name))
    .filter(Boolean);
  if (names.length) return names.join(', ');
  return str(song.artist) || null;
}
function firstAlbum(song) { return obj(arr(song.albums)[0]); }
function artwork(song) {
  const art = str(firstAlbum(song).art);
  // Rainwave serves /album_art/<sid>_<albumId>_{120,240,320}.jpg; the bare path 404s.
  return art ? abs(art + '_320.jpg') : null;
}

function mapSong(song) {
  const s = obj(song);
  const album = firstAlbum(s);
  return {
    title: str(s.title),
    artist: artists(s),
    album: str(album.name),
    artwork: artwork(s),
    duration: num(s.length),
    requestedBy: str(s.elec_request_username)
  };
}

// The song that played / is playing in an event. Rainwave puts the winner at songs[0]
// (entry_position 0) once the election is used; fall back to the highest vote count.
function winner(event) {
  const songs = arr(obj(event).songs).map(obj);
  if (!songs.length) return null;
  const byPos = songs.find((s) => num(s.entry_position) === 0);
  if (byPos) return byPos;
  return songs.slice().sort((a, b) => (num(b.entry_votes) ?? 0) - (num(a.entry_votes) ?? 0))[0];
}

function isElection(event) {
  return /election/i.test(String(obj(event).type || '')) && arr(obj(event).songs).length > 1;
}

// ---------- Icecast listener counts (shared across channels, cached) ----------

let relayCache = { at: 0, data: null };
async function relayListeners(ctx, key) {
  try {
    if (!relayCache.data || Date.now() - relayCache.at > 60000) {
      relayCache = { at: Date.now(), data: await ctx.fetchJson(`${RELAY}/status-json.xsl`) };
    }
  } catch {
    relayCache = { at: Date.now(), data: relayCache.data }; // don't hammer on failure
  }
  let sources = obj(obj(relayCache.data).icestats).source;
  if (!Array.isArray(sources)) sources = sources ? [sources] : [];
  let total = 0;
  let found = false;
  for (const src of sources.map(obj)) {
    const m = String(src.listenurl || '').match(/\/([^/?#]+)\.(mp3|ogg)(?:$|[?#])/i);
    if (m && m[1] === key) {
      const n = num(src.listeners);
      if (n !== null) { total += n; found = true; }
    }
  }
  return found ? total : null;
}

// ---------- provider ----------

module.exports = {
  id: 'rainwave',
  name: 'Rainwave',
  short: 'Rainwave',
  homepage: 'https://rainwave.cc/all/',
  logo: 'https://rainwave.cc/static/images4/android/256.png',
  tagline: 'Video game music radio: soundtracks, OC ReMix, covers and chiptunes. Listeners vote on every next song.',
  hasRequests: true,
  channels: STATIONS.map((s) => ({ id: s.id, name: s.name, sid: s.sid, streams: streamsFor(s.key) })),

  async info(ctx, channelId) {
    const station = STATIONS.find((s) => s.id === channelId || String(s.sid) === String(channelId)) || STATIONS[0];
    const empty = {
      now: null, history: [], upcoming: [], requests: null, listeners: null, live: null,
      serverTime: Math.floor(Date.now() / 1000)
    };

    let d;
    const [infoRes, listeners] = await Promise.all([
      ctx.fetchJson(`${BASE}/api4/info?sid=${station.sid}&current_listeners=true`).then(
        (v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
      relayListeners(ctx, station.key).catch(() => null)
    ]);
    if (!infoRes.ok || !infoRes.v || typeof infoRes.v !== 'object') {
      return { ...empty, listeners };
    }
    d = infoRes.v;

    const serverTime = num(obj(d.api_info).time) ?? empty.serverTime;
    const cur = obj(d.sched_current);
    const curSong = winner(cur);

    // ----- now -----
    let now = null;
    if (curSong) {
      const m = mapSong(curSong);
      const started = num(cur.start_actual) ?? num(cur.start);
      const album = firstAlbum(curSong);
      now = {
        title: m.title,
        artist: m.artist,
        album: m.album,
        artwork: m.artwork,
        started,
        duration: m.duration ?? num(cur.length),
        listeners,
        requestedBy: m.requestedBy,
        url: abs(curSong.url) || `${BASE}/${station.key}/`,
        extra: {
          station: station.name,
          sid: station.sid,
          eventId: num(cur.id),
          eventType: str(cur.type),
          eventName: str(cur.name),
          election: isElection(cur),
          votes: num(curSong.entry_votes),
          songId: num(curSong.id),
          albumId: num(album.id),
          rating: num(curSong.rating),
          albumRating: num(album.rating),
          groups: arr(curSong.groups).map((g) => str(obj(g).name)).filter(Boolean),
          linkText: str(curSong.link_text),
          registeredListeners: Array.isArray(d.current_listeners) ? d.current_listeners.length : null,
          ends: num(cur.end) ?? (started !== null && m.duration !== null ? started + m.duration : null)
        }
      };
    }

    // ----- history (most recent first; API already orders it that way) -----
    const history = arr(d.sched_history)
      .map(obj)
      .map((ev) => {
        const s = winner(ev);
        if (!s) return null;
        const m = mapSong(s);
        return {
          title: m.title, artist: m.artist, album: m.album, artwork: m.artwork,
          started: num(ev.start_actual), duration: m.duration ?? num(ev.length), requestedBy: m.requestedBy
        };
      })
      .filter(Boolean)
      .sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
      .slice(0, 20);

    // ----- upcoming: elections list their candidate songs -----
    // `start` on future events is not wall-clock usable, so ETAs are chained from the current end.
    let eta = now ? now.extra.ends : null;
    const upcoming = [];
    for (const ev of arr(d.sched_next).map(obj)) {
      const songs = arr(ev.songs).map(obj);
      const election = isElection(ev);
      const evLen = num(ev.length);
      songs.forEach((s, i) => {
        const m = mapSong(s);
        upcoming.push({
          title: m.title, artist: m.artist, album: m.album, artwork: m.artwork,
          duration: m.duration, requestedBy: m.requestedBy, eta,
          extra: {
            eventId: num(ev.id),
            eventType: str(ev.type),
            eventName: str(ev.name),
            election,
            candidate: election ? i + 1 : null,
            candidates: election ? songs.length : null,
            votes: num(s.entry_votes),
            votingOpen: ev.voting_allowed === true
          }
        });
      });
      const len = evLen ?? num(obj(winner(ev)).length);
      eta = eta !== null && len !== null ? eta + len : null;
      if (upcoming.length >= 20) break;
    }

    // ----- request line (public, read-only) -----
    let requests = null;
    if (Array.isArray(d.request_line)) {
      requests = d.request_line
        .map(obj)
        .sort((a, b) => (num(a.position) ?? 0) - (num(b.position) ?? 0))
        .map((r) => {
          const song = obj(r.song);
          return {
            title: str(song.title),           // null = user is in line but has no eligible song yet
            artist: null,                      // request line only exposes title + album
            album: str(song.album_name),
            requestedBy: str(r.username),
            position: num(r.position)
          };
        })
        .filter((r) => r.requestedBy || r.title);
    }

    // ----- live / special events -----
    let live = null;
    const type = String(cur.type || '');
    // (Named non-DJ events such as Power Hours stay in now.extra.eventName.)
    if (cur.dj || /dj|live/i.test(type)) {
      const dj = cur.dj && typeof cur.dj === 'object' ? str(cur.dj.name || cur.dj.username) : str(cur.dj);
      live = { show: str(cur.name) || str(type), dj };
    }

    return {
      now,
      history,
      upcoming: upcoming.slice(0, 20),
      requests,
      listeners,
      live,
      serverTime
    };
  }
};
