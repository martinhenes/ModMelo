/*
  Web browser implementation of window.api (the desktop app gets it from src/tauri/tauri-api.js,
  Android from src/mobile/android-api.js). Bundled by scripts/build-web.mjs into
  www-web/web-api.js and loaded before renderer.js.

  Files picked or dropped are kept in IndexedDB (as Blobs) so the playlist survives a reload;
  they get object URLs for playback. Radios and archives go through fetch(). Services that
  send no CORS headers are read through ModMelo's proxy on sampl.cz (NO_CORS below; the
  server side is docs/web-proxy-nginx.conf), the rest directly.
*/
import { parseBuffer, selectCover } from 'music-metadata';
import formats from '../shared/formats.js';
import { allTags } from '../shared/tags.js';
import createRegistry from '../radio/index.js';
import { createWebIndexStore } from '../mobile/indexstore-web.js';
import createArchives from '../archives/index.js';
import createServices from '../services/index.js';
import { unpackMusic, playableName } from '../archives/unpack.js';

/* global __MODMELO_VERSION__ */
const VERSION = typeof __MODMELO_VERSION__ === 'string' ? __MODMELO_VERSION__ : '';
const HEAD_BYTES = 1024 * 1024; // tags and covers are read from the start of the file
const STATE_KEY = 'modmelo.web.state';
const FILE_PREFIX = 'web-file:';

// ---------------------------------------------------------------------------
// Files: Blobs in IndexedDB, object URLs while the page is open
// ---------------------------------------------------------------------------
const DB_NAME = 'modmelo-web';
let dbPromise = null;
function db() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function dbRun(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('files', mode);
    const out = fn(tx.objectStore('files'));
    tx.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const files = new Map(); // id -> { name, blob, url, at: when it was stored this session }

function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
}

function remember(name, blob, id = uuid()) {
  files.set(id, { name, blob, url: null, at: Date.now() });
  dbRun('readwrite', (s) => s.put({ id, name, blob })).catch(() => {}); // storage full: this session only
  return id;
}

// The sample file of a two-file song (TFMX mdat + smpl) is stored under the song's id + this
const SAMPLES_SUFFIX = '~samples';
const fileOf = (path) => (typeof path === 'string' && path.startsWith(FILE_PREFIX) ? files.get(path.slice(FILE_PREFIX.length)) : null);

function urlOf(path) {
  const f = fileOf(path);
  if (!f) return '';
  f.url ||= URL.createObjectURL(f.blob);
  return f.url;
}

// Every stored file back into memory (Blobs from IndexedDB stay on disk until read)
async function restoreFiles() {
  try {
    const all = await dbRun('readonly', (s) => s.getAll());
    for (const r of all || []) if (!files.has(r.id)) files.set(r.id, { name: r.name, blob: r.blob, url: null });
  } catch {
    /* no IndexedDB (private window): nothing to restore */
  }
}

// Files no list refers to any more are dropped (some time after a save). A file stored after
// this state was taken is kept: a song downloaded ahead (precaching) is in the next state only.
let gcTimer = 0;
function collectGarbage(state) {
  clearTimeout(gcTimer);
  const taken = Date.now();
  gcTimer = setTimeout(() => {
    const used = new Set();
    const add = (t) => t && typeof t.path === 'string' && t.path.startsWith(FILE_PREFIX) && used.add(t.path.slice(FILE_PREFIX.length));
    (state.playlist || []).forEach(add);
    (state.favorites || []).forEach(add);
    (state.playlists || []).forEach((p) => (p.tracks || []).forEach(add));
    (state.keep || []).forEach(add); // a song that plays without being in a list (from an archive)
    Object.values((state.offline && state.offline.files) || {}).forEach(add); // kept for offline
    for (const [id, f] of files) {
      if (used.has(id) || (id.endsWith(SAMPLES_SUFFIX) && used.has(id.slice(0, -SAMPLES_SUFFIX.length)))) continue;
      if (f.at && f.at >= taken - 1000) continue;
      if (f.url) URL.revokeObjectURL(f.url);
      files.delete(id);
      dbRun('readwrite', (s) => s.delete(id)).catch(() => {});
    }
  }, 5000);
}

function makeTrack(name, id) {
  const ext = formats.formatOf(name);
  const path = FILE_PREFIX + id;
  return {
    id: uuid(),
    ...formats.trackKind(ext),
    format: ext,
    path,
    fileName: name,
    src: path,
    title: name.replace(/\.[^.]+$/, ''),
    artist: '',
    album: '',
    duration: 0,
    metaLoaded: false
  };
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

// Picked or dropped files -> tracks (only the formats the app plays); a ZIP / LHA adds the
// music inside it, at its place in the list
async function tracksOf(list) {
  const out = [];
  const loose = [];
  const flush = () => {
    out.push(...looseTracks(loose));
    loose.length = 0;
  };
  for (const f of [...list].sort(byName)) {
    if (!formats.isPackage(f.name) || formats.formatOf(f.name)) {
      // Another format under the same extension (FamiTracker .ftm)
      if (formats.mayBeOther(f.name) && formats.otherFormat(f.name, new Uint8Array(await f.slice(0, formats.OTHER_HEAD).arrayBuffer()))) continue;
      loose.push(f);
      continue;
    }
    flush();
    try {
      const music = await unpackMusic(f.name, new Uint8Array(await f.arrayBuffer()));
      for (const m of music || []) out.push(makeTrack(m.name, remember(m.name, new Blob([m.data]))));
    } catch (err) {
      console.warn('unpack', f.name, err);
    }
  }
  flush();
  return out;
}

function looseTracks(list) {
  const all = [...list];
  // Sample files picked with their song (TFMX "mdat.X" + "smpl.X") go with it
  const byLower = new Map(all.map((f) => [f.name.toLowerCase(), f]));
  return all
    .filter((f) => formats.formatOf(f.name))
    .sort(byName)
    .map((f) => {
      const id = remember(f.name, f);
      const smp = formats.sampleFileNames(f.name).map((n) => byLower.get(n.toLowerCase())).find(Boolean);
      if (smp) remember(smp.name, smp, id + SAMPLES_SUFFIX);
      return makeTrack(f.name, id);
    });
}

const AUDIO_EXTS = [...formats.ENGINE_BY_EXT.keys(), ...Object.keys(formats.NATIVE_AUDIO)];

function pick({ folder = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (folder) input.webkitdirectory = true;
    // Amiga-style names ("XM.song") have no extension to filter by: those are picked with a folder
    else input.accept = [...AUDIO_EXTS, ...formats.scanPatterns().filter((x) => !x.endsWith('.') && !AUDIO_EXTS.includes(x))].map((e) => `.${e}`).join(','); // archives included
    input.style.display = 'none';
    let done = false;
    const finish = (list) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(tracksOf(list || []));
    };
    input.addEventListener('change', () => finish(input.files));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

// Dropped files: the renderer asks for a "path" of each File, then scans those paths
const dropped = new Map(); // pseudo path -> File
function pathForFile(file) {
  const p = `drop:${uuid()}`;
  dropped.set(p, file);
  return p;
}

async function scanPaths(paths) {
  const list = paths.map((p) => dropped.get(p)).filter(Boolean);
  paths.forEach((p) => dropped.delete(p));
  return tracksOf(list);
}

async function readHead(path, length) {
  const f = fileOf(path);
  if (!f) throw new Error('File not found');
  const blob = f.blob;
  return { bytes: new Uint8Array(await blob.slice(0, length).arrayBuffer()), size: blob.size, name: f.name };
}

function bytesToDataUrl(bytes, mime) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime || 'image/jpeg'};base64,${btoa(bin)}`;
}

const TAGS_MAX_BYTES = 64 * 1024 * 1024;
async function readTags(path) {
  try {
    const { bytes, size, name } = await readHead(path, TAGS_MAX_BYTES);
    const ext = formats.formatOf(name) || formats.extOf(name);
    if (formats.trackKind(ext).type !== 'local') return { ok: false, error: 'not an audio file' };
    const whole = bytes.length >= size;
    const meta = await parseBuffer(bytes, { mimeType: formats.NATIVE_AUDIO[ext], size }, { skipPostHeaders: !whole, duration: false });
    return { ok: true, partial: !whole, ...allTags(meta) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function readMeta(path, withCover) {
  try {
    const f = fileOf(path);
    if (!f) return { ok: false, error: 'File not found' };
    const ext = formats.formatOf(f.name) || formats.extOf(f.name);
    const kind = formats.trackKind(ext);
    if (kind.type === 'module') return formats.moduleHeader((await readHead(path, 1084)).bytes, ext);
    if (kind.type === 'chip') return formats.chipHeader((await readHead(path, 256)).bytes, ext);
    const { bytes, size } = await readHead(path, HEAD_BYTES);
    const meta = await parseBuffer(bytes, { mimeType: formats.NATIVE_AUDIO[ext], size }, { skipCovers: !withCover, skipPostHeaders: true, duration: false });
    const c = meta.common;
    const fm = meta.format;
    let cover = null;
    if (withCover && c.picture && c.picture.length) {
      const pic = selectCover(c.picture) || c.picture[0];
      cover = bytesToDataUrl(pic.data, pic.format);
    }
    return {
      ok: true,
      title: c.title || null,
      artist: c.artist || (c.artists && c.artists.join(', ')) || null,
      album: c.album || null,
      year: c.year || null,
      duration: fm.duration || 0,
      codec: fm.codec || fm.container || null,
      container: fm.container || null,
      bitrate: fm.bitrate ? Math.round(fm.bitrate / 1000) : null,
      sampleRate: fm.sampleRate || null,
      bitsPerSample: fm.bitsPerSample || null,
      channels: fm.numberOfChannels || null,
      lossless: typeof fm.lossless === 'boolean' ? fm.lossless : null,
      cover
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// ---------------------------------------------------------------------------
// Radios and archives: fetch, through the proxy for sites without CORS headers
// ---------------------------------------------------------------------------
// Sites a web page may not read (no Access-Control-Allow-Origin). The proxy forwards GET
// requests to exactly these hosts: keep this list and the server's in step.
const NO_CORS = new Set([
  // archives
  'aminet.net', 'amp.dascene.net', 'modarchive.org', 'api.modarchive.org', 'http.hu.scene.org', 'http.us.scene.org', 'files.scene.org',
  'hvsc.brona.dk', 'www.prg.dtu.dk', 'opl.wafflenet.com', 'remix.kwed.org',
  // radios: now playing, queues, history
  'scenesat.com', 'ssl.radio-paralax.de:8443', 'www.rpgamers.net', 'relay.rainwave.cc', 'www.cvgm.net',
  'scenestream.net', 'stream.hyperadio.ru'
]);
// /modmelo/proxy/<scheme>/<host[:port]>/<path?query>; on sampl.cz itself the same origin. For
// testing another proxy: localStorage.modmeloProxy = 'http://localhost:8766/modmelo/proxy/'.
const PROXY = (() => {
  try {
    const own = window.localStorage && localStorage.getItem('modmeloProxy');
    if (own) return own;
  } catch {
    /* storage blocked */
  }
  return /(^|\.)sampl\.cz$/.test(location.hostname) ? `${location.origin}/modmelo/proxy/` : 'https://www.sampl.cz/modmelo/proxy/';
})();

function viaProxy(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (!NO_CORS.has(u.host)) return url;
  return `${PROXY}${u.protocol.replace(':', '')}/${u.host}${u.pathname}${u.search}`;
}

async function httpGet(url, as, signal) {
  const res = await fetch(viaProxy(url), { headers: { Accept: as === 'json' ? 'application/json' : '*/*' }, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (as === 'json') return res.json();
  if (as === 'bytes') return new Uint8Array(await res.arrayBuffer());
  return res.text();
}

const indexStore = createWebIndexStore({ caches: window.caches, download: (url) => httpGet(url, 'bytes') });
const ctx = {
  fetchJson: (url) => httpGet(url, 'json'),
  fetchText: (url) => httpGet(url, 'text'),
  postJson: async (url, body) => {
    const res = await fetch(viaProxy(url), { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  },
  // Service APIs (src/services): the status and Retry-After too, not only the data
  fetchApi: async (url, headers) => {
    const res = await fetch(viaProxy(url), { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
    return { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || 0, data: res.ok ? await res.json() : null };
  },
  caches: window.caches,
  indexText: (spec) => indexStore.indexText(spec)
};
ctx.services = createServices(ctx);
const radios = createRegistry(ctx);
const archives = createArchives(ctx);

// Downloads of this session (URL -> tracks), so a song is not fetched twice
const archiveCache = new Map();

async function archiveGet(id, entry, { signal } = {}) {
  try {
    const url = entry && entry.url;
    if (!archives.allowed(id, url)) return { ok: false, error: 'not allowed' };
    if (archiveCache.has(url)) return { ok: true, tracks: archiveCache.get(url).map((t) => ({ ...t, id: uuid() })) };
    let urlName = '';
    try {
      urlName = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    } catch {
      /* keep the entry name */
    }
    const name = String(entry.fileName || urlName || entry.name || 'file');
    const ext = formats.extOf(name);
    const fetchFile = () => archives.download(id, url, (u) => httpGet(u, 'bytes', signal), () => signal && signal.aborted);
    let list;
    if (['lha', 'lzh', 'zip'].includes(ext)) {
      const music = await unpackMusic(name, (await fetchFile()).data, signal);
      if (!music) return { ok: false, error: 'unsupported' };
      if (!music.length) return { ok: false, error: 'no-music' };
      list = music.map((f) => ({ name: f.name, blob: new Blob([f.data]) }));
    } else {
      const playName = formats.isAudioExt(ext) ? name : playableName(name);
      if (!playName) return { ok: false, error: 'unsupported' };
      const { url: from, data: bytes } = await fetchFile();
      if (formats.otherFormat(name, bytes)) return { ok: false, error: 'unsupported' };
      // A gzipped VGM is played as the .vgm inside (unpack.js)
      const vgm = ext === 'vgz' ? await unpackMusic(name, bytes, signal) : null;
      list = vgm && vgm.length ? [{ name: vgm[0].name, blob: new Blob([vgm[0].data]) }] : [{ name: playName, blob: new Blob([bytes]) }];
      // A two-file song (TFMX mdat + smpl): its sample file from the same folder
      for (const u of formats.sampleFileUrls(from)) {
        try {
          list[0].samples = new Blob([await httpGet(u, 'bytes', signal)]);
          break;
        } catch {
          if (signal && signal.aborted) throw new Error('cancelled');
        }
      }
    }
    const tracks = list.map((f) => {
      const id = remember(f.name, f.blob);
      if (f.samples) remember(`${f.name}.samples`, f.samples, id + SAMPLES_SUFFIX);
      return makeTrack(f.name, id);
    });
    archiveCache.set(url, tracks);
    return { ok: true, tracks };
  } catch (err) {
    if (signal && signal.aborted) return { ok: false, error: 'cancelled' };
    const msg = String((err && err.message) || err);
    // a request the site does not allow from a web page ends as a TypeError ("Failed to fetch")
    return { ok: false, error: /Failed to fetch|NetworkError|Load failed/i.test(msg) ? 'Not available in the web version (the site does not allow it)' : msg };
  }
}

// ---------------------------------------------------------------------------
// Export (pattern view): the file is downloaded by the browser
// ---------------------------------------------------------------------------
async function writeBytes(name, bytes, mime = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------------------------------------------------------------------------
// window.api
// ---------------------------------------------------------------------------
window.api = {
  platform: 'web',
  web: true,
  openFiles: () => pick(),
  openFolder: () => pick({ folder: true }),
  scanPaths,
  pathForFile,
  readMeta,
  readTags,
  // Offline playlists: the browser is asked not to clear the stored songs under storage pressure
  keepStorage: () => navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => false),
  fileSize: async (path) => {
    const f = fileOf(path);
    return f ? f.blob.size : 0;
  },
  mediaUrl: (track) => urlOf(track.path) || track.src,
  resolveStream: async (url) => {
    if (typeof url !== 'string') return url;
    if (/\.(pls|m3u|asx|xspf)$/i.test(url.split(/[?#]/)[0])) {
      try {
        return formats.parsePlaylistText(await ctx.fetchText(url)) || url;
      } catch {
        /* keep the original URL */
      }
    }
    return url;
  },
  radioList: async () => radios.list(),
  radioInfo: (radioId, channelId) => radios.info(radioId, channelId),
  archiveList: async () => archives.list(),
  archiveRating: (id, url, opts) => archives.rating(id, url, opts),
  archiveRandom: (id, n) => archives.random(id, n),
  archiveRatable: (id, url) => archives.ratable(id, url),
  archiveDetails: (id, url) => archives.details(id, url),
  archiveBrowse: (id, path, page) => archives.browse(id, path, page),
  archiveSearch: (id, query, page, opts) => archives.search(id, query, page, opts || {}),
  archiveGet,
  loadState: async () => {
    await restoreFiles();
    try {
      return JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
    } catch {
      return null;
    }
  },
  saveState: async (s) => {
    collectGarbage(s);
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(s));
      return true;
    } catch {
      return false;
    }
  },
  saveDialog: async (name) => name,
  writeBytes,
  // A text file the user saves (a playlist to share): downloaded by the browser
  saveText: async (name, text) => {
    await writeBytes(name, new TextEncoder().encode(text), 'application/json');
    return name;
  },
  showItem: async () => {},
  openExternal: async (url) => {
    if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
  },
  // A newer player on the server (its version.json, written by scripts/build-web.mjs): the page
  // loads again, with fresh copies of its files. Once per version, so a page that the server
  // still serves old (a cache on the way) does not load over and over.
  // MP3 radio through Media Source Extensions (see tauri-api.js); here only for tests
  fetchText: (url) => ctx.fetchText(url),
  fetchBytes: (url) => httpGet(url, 'bytes'),
  setPluginFormats: (map, names) => formats.setPluginFormats(map, names),
  mseMp3: localStorage.getItem('MODMELO_MSE') === '1',
  update: {
    kind: async () => 'reload',
    whenIdle: true,
    check: async () => {
      if (!VERSION || !/^https?:$/.test(location.protocol)) return null;
      const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return null;
      const { version } = await r.json();
      const parts = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0);
      const [a, b] = [parts(version), parts(VERSION)];
      let newer = false;
      for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) { newer = (a[i] || 0) > (b[i] || 0); break; }
      if (!newer || sessionStorage.getItem('modmelo.reloadedFor') === version) return null;
      return { version, notes: '', date: '' };
    },
    download: async () => 'ready',
    apply: async (version) => {
      sessionStorage.setItem('modmelo.reloadedFor', version || '');
      // the browser keeps the player's files for a while: fetch each again first
      const own = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .filter((u) => u.startsWith(location.origin + location.pathname.replace(/[^/]*$/, '')));
      await Promise.all([location.href, ...own].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
      location.reload();
    }
  },
  appInfo: async () => {
    const chrome = (/Chrome\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || '';
    return { version: VERSION, electron: '', chrome, platform: 'Web', arch: '', userData: '' };
  },
  // Files a song loads besides itself: the sample file of a two-file TFMX song
  companions: async (path) => {
    const f = typeof path === 'string' ? files.get(path.slice(FILE_PREFIX.length) + SAMPLES_SUFFIX) : null;
    return f ? [{ name: f.name, data: await f.blob.arrayBuffer() }] : [];
  },
  setStrings: async () => {},
  setMini: async () => {},
  setAlwaysOnTop: async () => {},
  toggleMaximize: async () => {},
  onWindowState: () => () => {},
  mediaUpdate: () => {},
  onMediaAction: () => () => {}
};
