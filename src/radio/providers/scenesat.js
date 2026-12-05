'use strict';
// SceneSat Radio (https://scenesat.com/live) — demoscene radio.
//
// Public read-only sources (discovered from scenesat.com's own player JS / pages):
//   GET /api/player/nowplaying?channel=<id>  JSON: current track, started/duration/transition_at,
//       server clock (now), next/prev track, listeners, live flag, show {title, host}, requested_by
//   GET /history?channel=main                HTML: last ~100 played tracks (<li class="history-row">)
//   GET /queue?channel=main                  HTML: now / up next (with ISO ETA) / later rows + lengths
//   GET /api/schedule                        JSON: upcoming live shows & events
// SceneSat has no public song-request feature; "requested_by" on now playing is shown when present.
// History/queue pages only exist for the 'main' channel; 'compobg' has now playing only.

const BASE = 'https://scenesat.com';
const STREAMS = 'https://streams.scenesat.com';

// ---------- small helpers ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsaquo: '›', lsaquo: '‹', mdash: '—', ndash: '–', hellip: '…', rarr: '→' };
function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return Number.isFinite(n) ? String.fromCodePoint(n) : m; } catch { return m; }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v !== undefined ? v : m;
  });
}
function str(v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return decode(String(v)).replace(/\s+/g, ' ').trim();
}
function stripTags(html) { return str(String(html || '').replace(/<[^>]*>/g, ' ')); }
function num(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}
function posNum(v) { const n = num(v); return n !== null && n > 0 ? n : null; }
function absUrl(u) {
  const s = str(u);
  if (!s) return '';
  try { return new URL(s, BASE + '/').href; } catch { return ''; }
}
function mmss(s) { // "4:07" / "1:02:03" -> seconds
  const p = String(s || '').trim().split(':').map((x) => Number(x));
  if (p.length < 2 || p.length > 3 || p.some((x) => !Number.isFinite(x))) return null;
  return p.reduce((a, x) => a * 60 + x, 0);
}
function isoToUnix(s) {
  const t = Date.parse(String(s || ''));
  return Number.isFinite(t) ? Math.round(t / 1000) : null;
}
// "2026-12-01 13:03:45" read as if UTC (wall-clock seconds), offset applied by caller.
function naiveToUnix(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s || '').trim());
  if (!m) return null;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 1000);
}
// UTC offset (seconds) of a timezone at a given instant; fallback when the page gives none.
function tzOffset(tz, unix) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(new Date(unix * 1000));
    const g = (t) => +(parts.find((p) => p.type === t) || {}).value;
    return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) / 1000) - Math.floor(unix);
  } catch { return 3600; }
}
async function safe(p) { try { return await p; } catch { return null; } }

// Parses "<a href="/track/N"><strong>Title</strong></a> <span class="muted">— <a href="/artist/N">Artist</a></span>"
function parseEntry(html) {
  const t = /<strong[^>]*>([\s\S]*?)<\/strong>/i.exec(html);
  const a = /<span class="muted">\s*(?:—|&mdash;)?\s*([\s\S]*?)<\/span>/i.exec(html);
  const track = /href="(\/track\/\d+)"/i.exec(html);
  const artist = /href="(\/artist\/\d+)"/i.exec(html);
  return {
    title: t ? stripTags(t[1]) : stripTags(html),
    artist: a ? stripTags(a[1]).replace(/^—\s*/, '') : '',
    trackUrl: track ? BASE + track[1] : '',
    artistUrl: artist ? BASE + artist[1] : ''
  };
}

function parseHistory(html) {
  const rows = [];
  const re = /<li class="history-row[^"]*">([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = re.exec(html))) {
    const body = m[1];
    const time = /<time[^>]*datetime="([^"]+)"/i.exec(body);
    const entry = /<span class="history-row__entry">([\s\S]*)/i.exec(body);
    const e = parseEntry(entry ? entry[1] : body);
    if (!e.title) continue;
    rows.push({ ...e, wall: time ? time[1] : '' });
  }
  return rows;
}

function parseQueue(html) {
  const rows = [];
  const re = /<li class="queue-row\s+queue-row--(\w+)[^"]*">([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = re.exec(html))) {
    const kind = m[1], body = m[2];
    const track = /<span class="queue-row__track"[^>]*>([\s\S]*?)<\/span>\s*<span class="queue-row__timing">/i.exec(body);
    const e = parseEntry(track ? track[1] : body);
    if (!e.title) continue;
    const timing = /<span class="queue-row__timing">([\s\S]*?)<\/span>\s*$/i.exec(body.trim()) || /<span class="queue-row__timing">([\s\S]*)/i.exec(body);
    const t = timing ? timing[1] : '';
    const iso = /<time[^>]*datetime="([^"]+)"/i.exec(t);
    const clockDur = /data-queue-duration="(\d+)"/i.exec(t);
    const plain = [...t.replace(/<time[\s\S]*?<\/time>/gi, '').matchAll(/<span>\s*([\d:]+)\s*<\/span>/gi)].map((x) => x[1]);
    rows.push({
      kind, ...e,
      etaIso: iso ? iso[1] : '',
      duration: clockDur ? posNum(clockDur[1]) : (plain.length ? mmss(plain[plain.length - 1]) : null),
      requestedBy: (() => { const r = /(?:Requested|Queued) by\s+([^<]+)/i.exec(body); return r ? str(r[1]) : null; })()
    });
  }
  return rows;
}

function stream(channel, id, label, codec, bitrate, path) {
  return { id, label, codec, bitrate, url: `${STREAMS}/${channel}/${path}` };
}

module.exports = {
  id: 'scenesat',
  name: 'SceneSat Radio',
  short: 'SceneSat',
  homepage: 'https://scenesat.com/live',
  logo: 'https://scenesat.com/assets/img/sputnik_placeholder.png',
  tagline: 'Orbiting the demoscene: live shows and scene music',
  hasRequests: false,
  channels: [
    {
      id: 'main', name: 'SceneSat Main',
      streams: [
        stream('main', 'flac', 'FLAC lossless (Ogg)', 'FLAC', null, 'lossless.flac'),
        stream('main', 'mp3-320', 'MP3 320 kbps', 'MP3', 320, 'hq.mp3'),
        stream('main', 'mp3-160', 'MP3 160 kbps', 'MP3', 160, 'standard.mp3'),
        stream('main', 'aac-mobile', 'AAC (mobile)', 'AAC', 128, 'mobile.aac'),
        { id: 'hls', label: 'HLS (adaptive AAC)', codec: 'HLS', bitrate: null, url: `${STREAMS}/hls/main/index.m3u8` }
      ]
    },
    {
      id: 'compobg', name: 'Compo Backgrounds',
      streams: [
        stream('compobg', 'mp3-320', 'MP3 320 kbps', 'MP3', 320, 'hq.mp3'),
        { id: 'hls', label: 'HLS (AAC)', codec: 'HLS', bitrate: null, url: `${STREAMS}/hls/compobg/index.m3u8` }
      ]
    }
  ],

  async info(ctx, channelId) {
    const ch = this.channels.some((c) => c.id === channelId) ? channelId : 'main';
    const q = encodeURIComponent(ch);
    const isMain = ch === 'main';
    const [np, histHtml, queueHtml, sched] = await Promise.all([
      safe(ctx.fetchJson(`${BASE}/api/player/nowplaying?channel=${q}`)),
      isMain ? safe(ctx.fetchText(`${BASE}/history?channel=${q}`)) : null,
      isMain ? safe(ctx.fetchText(`${BASE}/queue?channel=${q}`)) : null,
      safe(ctx.fetchJson(`${BASE}/api/schedule`))
    ]);
    const d = np && typeof np === 'object' && np.ok !== false ? np : {};

    const serverTime = posNum(d.now) || Date.now() / 1000;
    const isLive = Number(d.live) === 1;
    const show = d.show && typeof d.show === 'object' ? d.show : null;
    const showTitle = show ? str(show.title) : '';
    const showHost = show ? str(show.host) : '';
    const listeners = num(d.listeners);
    const started = posNum(d.started);
    const duration = posNum(d.duration);
    const trackId = posNum(d.track_id);
    const nowTitle = str(d.title);
    const nowArtist = str(d.artist);

    // Upcoming shows/events (schedule) — kept in now.extra.
    const schedule = (sched && Array.isArray(sched.entries) ? sched.entries : []).slice(0, 10).map((e) => ({
      title: str(e && e.title),
      starts: isoToUnix(e && e.starts_at),
      ends: isoToUnix(e && e.ends_at),
      status: str(e && e.status) || null,
      artwork: absUrl(e && e.artwork),
      url: absUrl(e && e.website_url)
    })).filter((e) => e.title);

    const now = {
      title: nowTitle,
      artist: nowArtist,
      album: str(d.album),
      artwork: absUrl(d.artwork),
      started,
      duration,
      listeners,
      requestedBy: str(d.requested_by) || null,
      url: trackId && d.item_kind === 'track' ? `${BASE}/track/${trackId}` : `${BASE}/live`,
      extra: {
        channel: str(d.channel_name) || ch,
        kind: str(d.item_kind) || null,
        explicit: d.explicit === true,
        transitionAt: posNum(d.transition_at),
        artistUrl: posNum(d.act_id) ? `${BASE}/artist/${posNum(d.act_id)}` : '',
        schedule
      }
    };

    // ---- upcoming: queue page (main) else next_* from now playing ----
    let upcoming = [];
    let pageOffset = null; // server wall-clock UTC offset (s), learned from ISO ETAs on the queue page
    const qrows = queueHtml ? parseQueue(queueHtml) : [];
    let eta = posNum(d.transition_at) || (started && duration ? started + duration : null);
    for (const r of qrows) {
      if (r.kind === 'now') continue;
      const iso = r.etaIso ? isoToUnix(r.etaIso) : null;
      if (r.etaIso && pageOffset === null) {
        const off = /([+-])(\d{2}):?(\d{2})$/.exec(r.etaIso);
        if (off) pageOffset = (off[1] === '-' ? -1 : 1) * (+off[2] * 3600 + +off[3] * 60);
        else if (/Z$/i.test(r.etaIso)) pageOffset = 0;
      }
      const rowEta = iso || eta;
      upcoming.push({ title: r.title, artist: r.artist, album: '', duration: r.duration, requestedBy: r.requestedBy, eta: rowEta ? Math.round(rowEta) : null });
      eta = rowEta && r.duration ? rowEta + r.duration : null;
    }
    if (!upcoming.length && str(d.next_title)) {
      const t = posNum(d.transition_at) || (started && duration ? started + duration : null);
      upcoming.push({ title: str(d.next_title), artist: str(d.next_artist), album: '', duration: null, requestedBy: null, eta: t ? Math.round(t) : null });
    }
    upcoming = upcoming.slice(0, 20);

    // ---- history: /history page (main) else prev_* from now playing ----
    let history = [];
    const hrows = histHtml ? parseHistory(histHtml) : [];
    if (hrows.length) {
      let offset = pageOffset;
      if (offset === null && started) {
        // Calibrate the page's wall clock against the current track's start time.
        const cur = hrows.find((r) => r.title === nowTitle && r.wall);
        const w = cur ? naiveToUnix(cur.wall) : null;
        if (w !== null) {
          const o = Math.round((w - started) / 900) * 900;
          if (Math.abs(o) <= 14 * 3600) offset = o;
        }
      }
      if (offset === null) offset = tzOffset('Europe/Amsterdam', serverTime);
      const items = hrows.map((r) => {
        const w = naiveToUnix(r.wall);
        return { title: r.title, artist: r.artist, started: w !== null ? w - offset : null };
      });
      // Drop the row(s) that are the current track.
      let i = 0;
      while (i < items.length && ((started && items[i].started !== null && items[i].started >= started - 5) ||
        (i === 0 && items[i].title === nowTitle && items[i].artist === nowArtist))) i++;
      const past = items.slice(i, i + 21);
      let newerStart = started || null;
      for (let k = 0; k < past.length && history.length < 20; k++) {
        const it = past[k];
        const dur = newerStart && it.started ? newerStart - it.started : null;
        history.push({ title: it.title, artist: it.artist, album: '', started: it.started, duration: dur && dur > 0 && dur < 4 * 3600 ? dur : null, requestedBy: null });
        newerStart = it.started;
      }
    } else if (str(d.prev_title)) {
      history.push({ title: str(d.prev_title), artist: str(d.prev_artist), album: '', started: null, duration: null, requestedBy: null });
    }

    return {
      now,
      history,
      // During a live show the payload still carries the paused automation queue; the site hides it too.
      upcoming: isLive ? [] : upcoming,
      requests: null,
      listeners,
      live: isLive || showTitle ? { show: showTitle || nowTitle || 'Live', dj: showHost || (isLive ? nowArtist : '') || null } : null,
      serverTime
    };
  }
};
