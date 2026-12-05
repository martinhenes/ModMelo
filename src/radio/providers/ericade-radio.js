'use strict';
// Ericade Radio (https://ericade.radio/) — tracked music 24/7: Amiga and PC modules, chiptune, demoscene.
// The station's web player uses its JSON API at https://api.ericade.net/radio (read-only POST queries):
//   /v2/nowplaying   -> current song with length, artwork and page link (no token needed)
//   /v2/songhistory  -> recently played with unix start times      } need the anonymous visitor token
//   /v2/getnextup    -> the next song                              } that the player fetches from
//   /v2/requests     -> listener requests and their state          } /get-token/index.php (no account)
// Station 1 is the 24/7 music stream, station 2 "Best of" (past shows and Flashback podcasts).
// Write endpoints (requests, ratings, stars) are never called.

const API = 'https://api.ericade.net/radio';
const TOKEN_URL = 'https://radio.ericade.net/get-token/index.php';
const STATIONS = { main: 1, best: 2 };
const TOKEN_TTL = 30 * 60 * 1000;

function str(v) {
  if (v == null || typeof v === 'object') return '';
  return String(v).replace(/\s+/g, ' ').trim();
}
function num(v) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}
// Seconds from "223.8", "03:43" or "1:03:43"
function seconds(v) {
  const s = str(v);
  if (!s) return null;
  if (s.includes(':')) {
    const parts = s.split(':').map((x) => parseInt(x, 10));
    return parts.some((n) => !Number.isFinite(n)) ? null : parts.reduce((t, n) => t * 60 + n, 0) || null;
  }
  const n = num(s);
  return n ? Math.round(n) : null;
}

// "2026-12-04 08:26:48" on the station's clock (Sweden) -> unix seconds
function stationTime(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(str(v));
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  try {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Stockholm', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const p = Object.fromEntries(f.formatToParts(new Date(asUtc)).map((x) => [x.type, x.value]));
    const zoned = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return (asUtc - (zoned - asUtc)) / 1000;
  } catch {
    return null;
  }
}

// "Artist - Title" (request list) -> { artist, title }
function split(full) {
  const s = str(full);
  const i = s.indexOf(' - ');
  return i > 0 ? { artist: s.slice(0, i).trim(), title: s.slice(i + 3).trim() } : { artist: '', title: s };
}

let token = null;
let tokenAt = 0;
async function getToken(ctx, fresh) {
  if (!fresh && token && Date.now() - tokenAt < TOKEN_TTL) return token;
  const t = str(await ctx.fetchText(TOKEN_URL));
  token = /^[\w-]+\.[\w-]+\.[\w-]+$/.test(t) ? t : null;
  tokenAt = Date.now();
  return token;
}

// A query that needs the visitor token; one retry with a new token if it was refused
async function query(ctx, path, station, extra) {
  for (const fresh of [false, true]) {
    const t = await getToken(ctx, fresh);
    if (!t) return null;
    const res = await ctx.postJson(`${API}${path}`, { Token: t, StationID: station, ...extra });
    if (res && res.message === 'Failure' && /token/i.test(str(res.subcode))) continue;
    return res;
  }
  return null;
}

async function settle(p) {
  try { return await p; } catch { return null; }
}

module.exports = {
  id: 'ericade-radio',
  name: 'Ericade Radio',
  short: 'Ericade',
  homepage: 'https://ericade.radio/',
  logo: 'https://ericade.radio/images/ericade.png',
  tagline: 'Tracked music 24/7: modules, chiptune and the demoscene',
  hasRequests: true,
  channels: [
    {
      id: 'main',
      name: 'Ericade Radio',
      streams: [
        { id: 'mp3-main', label: 'MP3', codec: 'MP3', bitrate: 128, url: 'https://radio.ericade.net/sc/stream/1/' }
      ]
    },
    {
      id: 'best',
      name: 'Best of Ericade',
      streams: [
        { id: 'mp3-best', label: 'MP3', codec: 'MP3', bitrate: 128, url: 'https://radio.ericade.net/sc/stream/2/' }
      ]
    }
  ],

  async info(ctx, channelId) {
    const station = STATIONS[channelId] || STATIONS.main;
    const [np, hist, next, req] = await Promise.all([
      settle(ctx.postJson(`${API}/v2/nowplaying`, { StationID: station })),
      settle(query(ctx, '/v2/songhistory', station, { Limit: 20 })),
      settle(query(ctx, '/v2/getnextup', station)),
      // Requests are taken on the music stream only
      station === STATIONS.main ? settle(query(ctx, '/v2/requests', station, { Limit: 20 })) : null
    ]);

    const cur = np && Array.isArray(np.Tracks) ? np.Tracks[0] : null;
    let now = null;
    if (cur && str(cur.Title)) {
      const started = stationTime(cur.TrackUpdatedAt);
      now = {
        title: str(cur.Title),
        artist: str(cur.Artist),
        album: '',
        artwork: str(cur.Image),
        // The stream runs a few seconds behind the playout
        started: started != null ? started + (num(cur.StreamingOffset) || 0) : null,
        duration: seconds(cur.PlayLength) || seconds(cur.PlayLengthHR),
        listeners: null,
        requestedBy: '',
        url: str(cur.Slug),
        extra: str(cur.TrackerType) ? { format: str(cur.TrackerType) } : null
      };
    }

    const history = (hist && Array.isArray(hist.Tracks) ? hist.Tracks : [])
      .map((t) => ({
        title: str(t.Title),
        artist: str(t.Artist),
        album: '',
        started: num(t.TimeStamp),
        duration: seconds(t.Duration),
        requestedBy: ''
      }))
      .filter((t) => t.title && !(now && t.title === now.title && t.artist === now.artist))
      .slice(0, 20);

    const upcoming = (next && Array.isArray(next.NextUp) ? next.NextUp : [])
      .map((t) => ({ title: str(t.Title), artist: str(t.Artist), album: '', duration: null, requestedBy: '', eta: now && now.started && now.duration ? now.started + now.duration : null }))
      .filter((t) => t.title);

    const requests = req && Array.isArray(req.CurrentRequests)
      ? req.CurrentRequests
          .filter((r) => !/^played$/i.test(str(r.State)))
          .map((r) => ({ ...split(r.Song), requestedBy: '' }))
          .filter((r) => r.title)
      : null;

    return { now, history, upcoming, requests, listeners: null, live: null, serverTime: Date.now() / 1000 };
  }
};
