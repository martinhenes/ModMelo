'use strict';
/*
  Registry of internet radios shown on the Radio screen. Each provider in
  ./providers implements the contract in README-provider.md. Metadata is
  fetched by the main process (no CORS limits) and cached briefly so the UI
  can poll without hammering the stations.
*/
// Static requires so the Android build can bundle the providers (esbuild)
const PROVIDERS = [
  () => require('./providers/scenesat.js'),
  () => require('./providers/nectarine.js'),
  () => require('./providers/cvgm.js'),
  () => require('./providers/kohina.js'),
  () => require('./providers/arcaderadio.js'),
  () => require('./providers/rainwave.js'),
  () => require('./providers/rpgamers.js'),
  () => require('./providers/paralax-de.js'),
  () => require('./providers/ericade-radio.js'),
  () => require('./providers/hyperadio-ru.js'),
  () => require('./providers/slayradio.js')
];
const CACHE_MS = 10000;
// Stations that ask API clients to poll less often
const MIN_INTERVAL = { rainwave: 30000, scenesat: 20000 };

// ctx = { fetchJson(url), fetchText(url), postJson(url, body) }: Node fetch in Electron (./ctx), native HTTP on Android
function createRegistry(ctx) {
const providers = [];
for (const load of PROVIDERS) {
  try {
    const p = load();
    if (p && p.id && Array.isArray(p.channels) && typeof p.info === 'function') providers.push(p);
  } catch (err) {
    console.warn(`[radio] provider not available: ${err.message}`);
  }
}

const cache = new Map(); // key -> { at, data, pending }

function list() {
  return providers.map((p) => ({
    id: p.id,
    name: p.name,
    short: p.short || p.name,
    homepage: p.homepage || '',
    logo: p.logo || '',
    tagline: p.tagline || '',
    hasRequests: !!p.hasRequests,
    channels: p.channels.map((c) => ({
      id: c.id,
      name: c.name,
      streams: (c.streams || []).filter((s) => s && /^https?:\/\//.test(s.url))
    }))
  }));
}

async function info(radioId, channelId) {
  const p = providers.find((x) => x.id === radioId);
  if (!p) return { ok: false, error: 'unknown radio' };
  const ch = p.channels.find((c) => c.id === channelId) || p.channels[0];
  const key = `${p.id}:${ch.id}`;
  const hit = cache.get(key);
  const now = Date.now();
  const ttl = MIN_INTERVAL[p.id] || CACHE_MS;
  if (hit && hit.data && now - hit.at < ttl) return hit.data;
  if (hit && hit.pending) return hit.pending;
  const pending = (async () => {
    try {
      const data = await p.info(ctx, ch.id);
      const out = { ok: true, radioId: p.id, channelId: ch.id, fetchedAt: now / 1000, ...data };
      cache.set(key, { at: Date.now(), data: out });
      return out;
    } catch (err) {
      const out = { ok: false, radioId: p.id, channelId: ch.id, error: String((err && err.message) || err) };
      cache.set(key, { at: Date.now() - CACHE_MS / 2, data: out }); // retry a bit sooner after errors
      return out;
    }
  })();
  cache.set(key, { at: hit ? hit.at : 0, data: hit && hit.data, pending });
  const res = await pending;
  return res;
}

return { list, info };
}

module.exports = createRegistry;
