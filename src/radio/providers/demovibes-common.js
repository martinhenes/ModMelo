'use strict';
// Shared read-only metadata parser for radios running the Demovibes software
// (Nectarine / scenestream.net, CVGM.net). Not a provider itself (no `id` export).
//
// Endpoints used (all public, GET only):
//   <base>/xml/queue/       now playing + queue (= user requests) + history
//   <base>/xml/song/<id>/   song details (platform, type, length, rating) — now playing only, cached
//   <base>/xml/online/      count of logged-in site users (not stream listeners)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeOnce(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return Number.isFinite(cp) ? String.fromCodePoint(cp) : m; } catch { return m; }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// Decode XML/HTML entities; a second pass handles the double-escaped text Demovibes sometimes emits.
function decode(s) {
  if (s == null) return '';
  let out = String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  out = decodeOnce(out);
  if (/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/i.test(out)) out = decodeOnce(out);
  return out.replace(/\s+/g, ' ').trim();
}

function attrs(str) {
  const o = {};
  if (!str) return o;
  const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(str))) o[m[1]] = decode(m[3] !== undefined ? m[3] : m[4]);
  return o;
}

// All <tag ...>inner</tag> occurrences (non-nested tags only).
function tags(xml, tag) {
  const out = [];
  if (!xml) return out;
  const re = new RegExp(`<${tag}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  let m;
  while ((m = re.exec(xml))) out.push({ attrs: attrs(m[1]), inner: m[2] || '', text: decode(m[2] || '') });
  return out;
}

function first(xml, tag) { return tags(xml, tag)[0] || null; }

function section(xml, tag) {
  const m = xml && xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? m[1] : '';
}

// "4:42" / "1:02:03" / "282" → seconds
function parseLength(s) {
  if (!s) return null;
  const parts = String(s).trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  const v = parts.reduce((acc, n) => acc * 60 + n, 0);
  return v > 0 ? v : null;
}

function parseTime(s) {
  if (!s) return null;
  let str = String(s).trim();
  // "2026-12-01 11:52:40" (no zone) → assume UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(str)) str = str.replace(' ', 'T') + 'Z';
  const t = Date.parse(str);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

function parseEntry(e, base) {
  const inner = e.inner;
  const artists = tags(inner, 'artist').map((a) => a.text).filter(Boolean);
  const groups = tags(inner, 'group').map((g) => g.text).filter(Boolean);
  const song = first(inner, 'song');
  const req = first(inner, 'requester');
  const songId = song && song.attrs.id ? song.attrs.id : null;
  const names = artists.length ? artists : groups;
  return {
    title: (song && song.text) || '',
    artist: names.join(', '),
    album: null,
    started: parseTime(first(inner, 'playstart') && first(inner, 'playstart').text),
    duration: parseLength(song && song.attrs.length),
    requestedBy: (req && req.text) || null,
    songId,
    url: songId ? `${base}/song/${songId}/` : null,
    requestTime: parseTime(e.attrs.request_time),
    requesterFlag: (req && req.attrs.flag) || null,
    artistIds: tags(inner, 'artist').map((a) => a.attrs.id).filter(Boolean)
  };
}

function parseQueue(xml, base) {
  const list = (tag) => tags(section(xml, tag), 'entry').map((e) => parseEntry(e, base));
  return { now: list('now')[0] || null, queue: list('queue'), history: list('history') };
}

function parseSong(xml, origin) {
  if (!xml || !/<song[\s>]/.test(xml)) return null;
  const txt = (t) => { const x = first(xml, t); return x ? x.text : ''; };
  const rating = first(xml, 'rating');
  const platform = first(xml, 'platform');
  // song type lives outside <links> (each link also has a nested <type>)
  const type = first(xml.replace(/<links>[\s\S]*?<\/links>/g, ''), 'type');
  const links = tags(section(xml, 'links'), 'link').map((l) => {
    const url = first(l.inner, 'url');
    const name = first(l.inner, 'name');
    let href = url ? url.text : '';
    if (href && href.startsWith('/')) href = origin + href;
    return href ? { url: href, name: name ? name.text : '' } : null;
  }).filter(Boolean);
  return {
    title: txt('title') || null,
    length: parseLength(txt('songlength')),
    platform: platform ? platform.text || null : null,
    type: type ? type.text || null : null,
    info: txt('info') || null,
    rating: rating && rating.text ? Number(rating.text) || null : null,
    votes: rating && rating.attrs.votes ? Number(rating.attrs.votes) || 0 : null,
    groups: tags(section(xml, 'groups'), 'group').map((g) => g.text).filter(Boolean),
    labels: tags(section(xml, 'labels'), 'label').map((g) => g.text).filter(Boolean),
    tags: tags(section(xml, 'tags'), 'tag').map((g) => g.text).filter(Boolean),
    links
  };
}

// Play times in the queue are absolute, so a cached snapshot can be moved forward in time:
// songs whose scheduled start has passed become "now", the previous one goes to history.
function advance(parsed, nowSec) {
  let now = parsed.now;
  const queue = parsed.queue.slice();
  const history = parsed.history.slice();
  while (queue.length && queue[0].started && queue[0].started <= nowSec) {
    if (now) history.unshift(now);
    now = queue.shift();
  }
  return { now, queue, history };
}

/**
 * Build an info(ctx, channelId) implementation for a Demovibes site.
 * @param {object} opts
 * @param {string} opts.base       e.g. 'https://scenestream.net/demovibes' (no trailing slash)
 * @param {boolean} [opts.songDetails=true]  fetch /xml/song/<id>/ for the now-playing song
 * @param {boolean} [opts.onlineUsers=true]  fetch /xml/online/ for the logged-in user count
 * @param {number} [opts.max=20]
 */
function createInfo(opts) {
  const base = String(opts.base).replace(/\/+$/, '');
  const origin = new URL(base).origin;
  const max = opts.max || 20;
  const songCache = new Map(); // songId -> details (song metadata is static)
  const STALE_MAX = opts.staleMaxSec || 600;
  let lastGood = null; // { at, parsed } — served (advanced in time) when the site is slow/down

  async function songDetails(ctx, id) {
    if (!id || opts.songDetails === false) return null;
    if (songCache.has(id)) return songCache.get(id);
    try {
      const d = parseSong(await ctx.fetchText(`${base}/xml/song/${encodeURIComponent(id)}/`), origin);
      if (songCache.size > 200) songCache.clear();
      songCache.set(id, d);
      return d;
    } catch { return null; }
  }

  async function onlineCount(ctx) {
    if (opts.onlineUsers === false) return null;
    try {
      const c = first(await ctx.fetchText(`${base}/xml/online/`), 'count');
      const n = c ? parseInt(c.text, 10) : NaN;
      return Number.isFinite(n) ? n : null;
    } catch { return null; }
  }

  return async function info(ctx /* , channelId */) {
    const result = {
      now: null, history: [], upcoming: [], requests: [],
      listeners: null, live: null, serverTime: Math.floor(Date.now() / 1000)
    };
    let parsed;
    try {
      parsed = parseQueue(await ctx.fetchText(`${base}/xml/queue/`), base);
      lastGood = { at: result.serverTime, parsed };
    } catch (err) {
      if (!lastGood || result.serverTime - lastGood.at > STALE_MAX) {
        result.requests = null;
        result.error = String(err && err.message || err);
        return result;
      }
      // Site timed out (Nectarine is sometimes very slow): reuse the last queue, advanced by the clock.
      parsed = advance(lastGood.parsed, result.serverTime);
      result.stale = true;
    }

    const n = parsed.now;
    const [det, online] = await Promise.all([songDetails(ctx, n && n.songId), onlineCount(ctx)]);

    if (n) {
      result.now = {
        title: n.title || (det && det.title) || '',
        artist: n.artist,
        album: null,
        artwork: null,
        started: n.started,
        duration: n.duration || (det && det.length) || null,
        listeners: null,
        requestedBy: n.requestedBy,
        url: n.url,
        extra: {
          songId: n.songId,
          platform: det ? det.platform : null,
          type: det ? det.type : null,
          info: det ? det.info : null,
          rating: det ? det.rating : null,
          votes: det ? det.votes : null,
          groups: det ? det.groups : [],
          labels: det ? det.labels : [],
          tags: det ? det.tags : [],
          links: det ? det.links : [],
          requestTime: n.requestTime,
          requesterFlag: n.requesterFlag,
          siteUsersOnline: online
        }
      };
    }

    const slim = (e) => ({ title: e.title, artist: e.artist, album: null, started: e.started, duration: e.duration, requestedBy: e.requestedBy, url: e.url });
    result.history = parsed.history
      .sort((a, b) => (b.started || 0) - (a.started || 0))
      .slice(0, max).map(slim);
    result.upcoming = parsed.queue.slice(0, max).map((e) => ({
      title: e.title, artist: e.artist, album: null, duration: e.duration,
      requestedBy: e.requestedBy, eta: e.started, url: e.url
    }));
    // In Demovibes every queued song was requested by a user, so the queue is the request list.
    result.requests = result.upcoming.map((e) => ({
      title: e.title, artist: e.artist, requestedBy: e.requestedBy, eta: e.eta, duration: e.duration
    }));
    return result;
  };
}

module.exports = { createInfo, advance, parseQueue, parseSong, parseLength, parseTime, decode };
