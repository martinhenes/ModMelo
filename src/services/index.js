'use strict';
/*
  APIs of services and radios (SceneSat…), one module each in ./providers, see README.md.
  A radio and an archive of the same service share its module, so also its request limit and
  what it has stored. Requests go through the platform's ctx (no CORS limits in the apps):

    ctx.fetchApi(url, headers) -> { status, retryAfter (seconds, 0 = not told), data }
    ctx.caches                 -> Cache Storage, or what stands in for it (optional)
*/
// Static requires so the bundles have them (esbuild)
const PROVIDERS = [
  () => require('./providers/scenesat.js')
];

const MINUTE = 60 * 1000;
const RETRIES = 2; // after 429 / 503
const MAX_WAIT_MS = 90 * 1000; // a service that asks for a longer pause gives an error instead

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The optional key of one service, kept on this device only: not in the settings, which sync
const keyName = (id) => `modmelo.service.${id}.key`;
const localKeys = {
  get(id) {
    try {
      return localStorage.getItem(keyName(id)) || '';
    } catch {
      return ''; // no storage
    }
  }
};

// Requests one after another, at most the service's number in one minute of the clock
function createLimiter({ now = Date.now, wait = sleep } = {}) {
  let minute = -1;
  let used = 0;
  let turn = Promise.resolve();
  return (perMinute) => {
    const mine = turn.then(async () => {
      let m = Math.floor(now() / MINUTE);
      if (m === minute && used >= perMinute) {
        await wait((m + 1) * MINUTE - now() + 500);
        m = Math.floor(now() / MINUTE);
      }
      if (m !== minute) {
        minute = m;
        used = 0;
      }
      used++;
    });
    turn = mine.catch(() => {});
    return mine;
  };
}

function createServices(ctx, { keys = localKeys, now = Date.now, wait = sleep } = {}) {
  const services = new Map();

  function client(p) {
    const limiter = createLimiter({ now, wait });
    const jobs = new Map(); // name -> the stored() refresh under way
    const memory = new Map(); // name -> { at, data }
    let badKey = ''; // a key the service refused: not sent again until it changes

    async function get(path, params = {}) {
      const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
      const url = `${p.base}${path}${q ? `?${q}` : ''}`;
      for (let tries = 0; ; tries++) {
        const saved = keys.get(p.id);
        const key = saved && saved !== badKey ? saved : '';
        await limiter(key ? p.perMinuteKey || p.perMinute : p.perMinute);
        const res = await ctx.fetchApi(url, key ? { Authorization: `Bearer ${key}` } : {});
        if (res.status >= 200 && res.status < 300) return res.data;
        if (key && (res.status === 401 || res.status === 403)) {
          badKey = key; // expired or revoked: the same data without it
          continue;
        }
        const pause = (res.retryAfter > 0 ? res.retryAfter : 5) * 1000;
        if ((res.status !== 429 && res.status !== 503) || tries >= RETRIES || pause > MAX_WAIT_MS) {
          throw new Error(`${p.name}: HTTP ${res.status}`);
        }
        await wait(pause);
      }
    }

    const storeKey = (name) => `https://service.modmelo.invalid/service-${p.id}-${name}.json`;
    async function readStore(name) {
      try {
        const hit = await (await ctx.caches.open('modmelo-services')).match(storeKey(name));
        return hit ? { at: Number(hit.headers.get('x-fetched-at')) || 0, data: await hit.json() } : null;
      } catch {
        return null; // no storage, or a damaged copy: fetched again
      }
    }
    async function writeStore(name, { at, data }) {
      try {
        const body = new Response(JSON.stringify(data), { headers: { 'x-fetched-at': String(at) } });
        await (await ctx.caches.open('modmelo-services')).put(storeKey(name), body);
      } catch {
        /* kept in memory only */
      }
    }

    // A large list kept on the device. One older than maxAgeMs is still given at once and
    // fetched again in the background; the first time the fetch is waited for.
    async function stored(name, maxAgeMs, load) {
      let hit = memory.get(name);
      if (!hit) {
        hit = await readStore(name);
        if (hit && !memory.has(name)) memory.set(name, hit);
      }
      if (hit && now() - hit.at < maxAgeMs) return hit.data;
      if (!jobs.has(name)) {
        const job = (async () => {
          const fresh = { data: await load(), at: now() };
          memory.set(name, fresh);
          await writeStore(name, fresh);
          return fresh.data;
        })();
        jobs.set(name, job);
        job.finally(() => jobs.delete(name)).catch(() => {});
      }
      return hit ? hit.data : jobs.get(name);
    }

    return { get, stored };
  }

  for (const load of PROVIDERS) {
    const p = load();
    services.set(p.id, p.create(client(p)));
  }
  return { get: (id) => services.get(id) || null };
}

module.exports = createServices;
module.exports.createLimiter = createLimiter;
