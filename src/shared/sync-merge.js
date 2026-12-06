'use strict';
/*
  Merging what two devices know (Google Drive sync). A sync document:

    { v: 1,
      favorites: [ track + favAt ],          favRemoved: { key: ms },
      playlists: [ { id, name, tracks, updated } ], plRemoved: { id: ms },
      settings: { … }, settingsAt: ms }

  Rules: a favorite stays when it was added after it was last removed (so removing on one
  device and adding on another both work); a playlist is the newer of the two copies
  (by `updated`) unless it was deleted after that; settings: the newer set wins.
  Removal marks older than TOMB_DAYS are forgotten.
*/

const TOMB_DAYS = 180;

// The same key the player uses to tell tracks apart
const trackKey = (t) => (t && ((t.remote && t.remote.url) || t.url || t.path || t.uri || t.src || t.id)) || '';

function mergeMarks(a = {}, b = {}, now = Date.now()) {
  const out = {};
  const cutoff = now - TOMB_DAYS * 864e5;
  for (const src of [a, b]) {
    for (const [k, t] of Object.entries(src || {})) {
      if (typeof t === 'number' && t > cutoff && !(out[k] >= t)) out[k] = t;
    }
  }
  return out;
}

function merge(local, remote, now = Date.now()) {
  const L = local || {};
  const R = remote || {};

  // Favorites: local order first, then what only the other side has (oldest first)
  const favRemoved = mergeMarks(L.favRemoved, R.favRemoved, now);
  const favs = new Map();
  for (const t of [...(L.favorites || []), ...(R.favorites || [])]) {
    const k = trackKey(t);
    if (!k) continue;
    const old = favs.get(k);
    if (!old || (t.favAt || 0) > (old.favAt || 0)) favs.set(k, old ? { ...t, _order: old._order } : { ...t, _order: favs.size });
  }
  const favorites = [...favs.entries()]
    .filter(([k, t]) => !(favRemoved[k] >= (t.favAt || 0)))
    .sort((a, b) => a[1]._order - b[1]._order)
    .map(([, t]) => {
      const { _order, ...rest } = t;
      return rest;
    });

  // Playlists: per id, the newer copy; deleted ones stay deleted unless changed later
  const plRemoved = mergeMarks(L.plRemoved, R.plRemoved, now);
  const pls = new Map();
  for (const p of [...(L.playlists || []), ...(R.playlists || [])]) {
    if (!p || !p.id) continue;
    const old = pls.get(p.id);
    if (!old || (p.updated || 0) > (old.updated || 0)) pls.set(p.id, p);
  }
  const playlists = [...pls.values()].filter((p) => !(plRemoved[p.id] >= (p.updated || 0)));

  // Settings: the newer set wins
  const useRemote = (R.settingsAt || 0) > (L.settingsAt || 0);
  // (keys only one side knows, e.g. from a newer app version, are kept)
  const settings = useRemote ? { ...(L.settings || {}), ...(R.settings || {}) } : { ...(R.settings || {}), ...(L.settings || {}) };
  const settingsAt = Math.max(L.settingsAt || 0, R.settingsAt || 0);

  return { v: 1, favorites, favRemoved, playlists, plRemoved, settings, settingsAt };
}

// Did merging change anything compared with `doc`? (to skip needless writes)
function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

module.exports = { merge, same, trackKey, TOMB_DAYS };
