'use strict';
// RPGamers Network (RPGN) Game Music Radio — https://www.rpgamers.net/radio/
// Platform: custom PHP site in front of an Icecast 2.4 server (listen.rpgamers.net).
// No JSON API; the site's own player uses these public read-only endpoints:
//   /radio/do_metadata.php   -> "secondsRemaining||songId||Game - Track"  (plain text)
//   /radio/ajax_count.txt    -> HTML fragment with the current listener count
//   /radio/history           -> HTML table: "* Playing Now: …" + numbered recent songs (request icon = requested)
//   /radio/queue             -> HTML table: numbered pending listener requests (play next, in order)
//   /radio/request           -> full catalog (~700 KB, game -> tracks with song ids); used only,
//                               cached, to split "Game - Track" correctly when a game name contains " - ".
// Never touches voting.php, request submission or anything else that writes.

const BASE = 'https://www.rpgamers.net/radio/';
const CATALOG_TTL = 12 * 3600 * 1000;
const CATALOG_RETRY = 15 * 60 * 1000;

let catalog = null;        // { games: string[] (longest first), byId: Map<id, {game, track}> }
let catalogAt = 0;
let catalogPromise = null;

function decode(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => safeChar(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => safeChar(parseInt(n, 16)))
    .replace(/&(quot|apos|lt|gt|nbsp|amp);/g, (_, e) =>
      ({ quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', amp: '&' })[e]);
}
function safeChar(n) {
  try { return Number.isFinite(n) ? String.fromCodePoint(n) : ''; } catch { return ''; }
}
function stripTags(s) { return String(s || '').replace(/<[^>]*>/g, ' '); }
function clean(s) { return decode(stripTags(s)).replace(/\s+/g, ' ').trim(); }

// Fetch the catalog in the background; never blocks or breaks info().
function ensureCatalog(ctx) {
  const age = Date.now() - catalogAt;
  if (catalogPromise || (catalog && age < CATALOG_TTL) || (!catalog && catalogAt && age < CATALOG_RETRY)) {
    return catalogPromise || Promise.resolve(catalog);
  }
  catalogPromise = (async () => {
    try {
      const html = await ctx.fetchText(BASE + 'request');
      const games = new Set();
      const byId = new Map();
      // Walk the document in order: gameName headers followed by their trackNodes.
      const re = /class="gameName"[^>]*>([\s\S]*?)<\/div>|class="trackNode[^"]*"\s+id="(\d+)"[^>]*>\s*<span>([\s\S]*?)<\/span>/g;
      let game = '';
      let m;
      while ((m = re.exec(html))) {
        if (m[1] !== undefined) { game = clean(m[1]); if (game) games.add(game); }
        else if (game) byId.set(String(parseInt(m[2], 10)), { game, track: clean(m[3]) });
      }
      if (games.size) {
        catalog = { games: [...games].sort((a, b) => b.length - a.length), byId };
      }
    } catch { /* keep the old catalog, retry later */ }
    catalogAt = Date.now();
    catalogPromise = null;
    return catalog;
  })();
  return catalogPromise;
}

// "Game - Track" -> { album: game, title: track }
function splitTitle(full, songId) {
  full = clean(full);
  const key = songId ? String(parseInt(songId, 10)) : '';
  const e = catalog && key ? catalog.byId.get(key) : null;
  // Trust the id only if it agrees with the announced title (ids could be stale/mismatched).
  if (e && (!full || full === e.game + ' - ' + e.track)) return { title: e.track, album: e.game };
  if (catalog) {
    for (const g of catalog.games) {
      if (full.startsWith(g + ' - ')) return { title: full.slice(g.length + 3).trim(), album: g };
    }
  }
  const i = full.indexOf(' - ');
  if (i > 0) return { title: full.slice(i + 3).trim(), album: full.slice(0, i).trim() };
  return { title: full, album: '' };
}

function song(full, songId) {
  const s = splitTitle(full, songId);
  // The station is per-game; there is no composer/artist field, so the game is used as artist too.
  return { title: s.title, artist: s.album, album: s.album };
}

// Rows of the history/queue tables: <td colspan="2" class="left">…</td>
function tableCells(html) {
  const out = [];
  const re = /<td[^>]*class="left"[^>]*>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = re.exec(html || ''))) out.push(m[1]);
  return out;
}

async function settle(p) { try { return await p; } catch { return null; } }

module.exports = {
  id: 'rpgamers',
  name: 'RPGamers Network Game Music Radio',
  short: 'RPGN Radio',
  homepage: 'https://www.rpgamers.net/radio/',
  logo: 'https://www.rpgamers.net/apple-touch-icon-precomposed.png',
  tagline: 'Video game soundtracks from 8-bit to today, listener requests 24/7',
  hasRequests: true,
  channels: [
    {
      id: 'main',
      name: 'RPGN Radio',
      streams: [
        { id: 'mp3', label: 'MP3', codec: 'MP3', bitrate: null, url: 'https://listen.rpgamers.net/rpgn' },
        { id: 'mp3-http', label: 'MP3 (HTTP)', codec: 'MP3', bitrate: null, url: 'http://listen.rpgamers.net/rpgn' }
      ]
    }
  ],

  async info(ctx, channelId) { // eslint-disable-line no-unused-vars
    const nowSec = Math.floor(Date.now() / 1000);
    const cat = ensureCatalog(ctx);
    const [meta, count, hist, queue] = await Promise.all([
      settle(ctx.fetchText(BASE + 'do_metadata.php?x=' + nowSec)),
      settle(ctx.fetchText(BASE + 'ajax_count.txt?x=' + nowSec)),
      settle(ctx.fetchText(BASE + 'history')),
      settle(ctx.fetchText(BASE + 'queue'))
    ]);
    // Give a cold catalog load a short head start so the first answer is split correctly.
    if (!catalog) await Promise.race([cat, new Promise((r) => setTimeout(r, 3000))]);

    // Listeners
    let listeners = null;
    if (count) {
      const m = /radio_listeners_count[^>]*>\s*([\d,]+)/.exec(count) || /Listeners:\s*([\d,]+)/i.exec(count);
      if (m) listeners = parseInt(m[1].replace(/,/g, ''), 10);
      if (!Number.isFinite(listeners)) listeners = null;
    }

    // Now playing: "remaining||songId||Game - Track"
    let nowFull = '', songId = null, remaining = null;
    if (meta && meta.includes('||')) {
      const parts = meta.trim().split('||');
      const r = parseInt(parts[0], 10);
      remaining = Number.isFinite(r) && r >= 0 ? r : null;
      songId = /^\d+$/.test((parts[1] || '').trim()) && parts[1].trim() !== '0' ? parts[1].trim() : null;
      nowFull = clean(parts.slice(2).join('||'));
    }

    // History
    const history = [];
    let historyNow = '';
    let nowRequested = false;
    if (hist) {
      for (const cell of tableCells(hist)) {
        const requested = /request\.png|Requested by Listener/i.test(cell);
        const text = clean(cell);
        const pm = /^\*?\s*Playing Now:\s*(.+)$/i.exec(text);
        if (pm) { historyNow = pm[1]; nowRequested = requested; continue; }
        const hm = /^\d+\.\s*(.+)$/.exec(text);
        if (!hm || history.length >= 20) continue;
        history.push({
          ...song(hm[1]), started: null, duration: null,
          requestedBy: requested ? 'listener' : null
        });
      }
    }
    if (!nowFull) nowFull = historyNow;
    if (historyNow && nowFull && historyNow !== nowFull) nowRequested = false; // pages out of sync

    // Pending listener requests (they play next, in this order)
    let requests = null;
    if (queue) {
      requests = [];
      for (const cell of tableCells(queue)) {
        const qm = /^\d+\.\s*(.+)$/.exec(clean(cell));
        if (qm && requests.length < 50) requests.push({ ...song(qm[1]), requestedBy: 'listener' });
      }
    }

    const nowSong = nowFull ? song(nowFull, songId) : { title: '', artist: '', album: '' };
    return {
      now: {
        title: nowSong.title,
        artist: nowSong.artist,
        album: nowSong.album,
        artwork: '',
        started: null,
        duration: null,
        listeners,
        requestedBy: nowRequested ? 'listener' : null,
        url: 'https://www.rpgamers.net/radio/',
        extra: {
          songId,
          rawTitle: nowFull,
          remaining,
          endsAt: remaining != null ? nowSec + remaining : null
        }
      },
      history,
      upcoming: [],
      requests,
      listeners,
      live: null,
      serverTime: nowSec
    };
  }
};
