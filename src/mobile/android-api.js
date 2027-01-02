/*
  Android and iOS implementation of window.api (the desktop build gets it from tauri-api.js).
  Bundled by scripts/build-android.mjs with esbuild into www/mobile-api.js and loaded
  before renderer.js. Native parts live in the "Sampl" Capacitor plugin, with the same
  methods on both: android/app/src/main/java/cz/sampl/modmelo/SamplPlugin.java and
  ios/App/App/SamplPlugin.swift.
*/
import { Capacitor, CapacitorHttp, registerPlugin, SystemBars } from '@capacitor/core';
import { parseBuffer, selectCover } from 'music-metadata';
import formats from '../shared/formats.js';
import { allTags } from '../shared/tags.js';
import createRegistry from '../radio/index.js';
import { createWebIndexStore } from './indexstore-web.js';
import createArchives from '../archives/index.js';
import createServices from '../services/index.js';
import { unpackMusic, playableName } from '../archives/unpack.js';
import { merge as syncMerge, same as syncSame } from '../shared/sync-merge.js';
import { newerVersion } from '../shared/version.js';

const Sampl = registerPlugin('Sampl');
const IOS = Capacitor.getPlatform() === 'ios';
let iosFull = false; // the full screen of a visualization (setFullscreen)
const UA = IOS ? 'ModMelo/1.9.2 (iOS)' : 'ModMelo/1.9.2 (Android)';
// iOS: WebKit plays Web Audio (the modules, chip music, and the radio through the analyser) as
// "ambient" sound by default, which the iPhone's silent switch mutes and the background stops;
// "playback" makes it the app's music (WebKit's Audio Session API, iOS 16.4+)
if (IOS && navigator.audioSession) {
  try {
    navigator.audioSession.type = 'playback';
  } catch {
    /* older WebKit */
  }
}
// iOS: Capacitor serves the app's own files of media types (MP3, M4A, WAV…, by the extension)
// with a response that has no HTTP status, which fetch() reports as status 0, not ok: the
// players that fetch a song (the engines, the decoders) took it for an error. Such a response
// of the app's file server is a 200.
if (IOS && window.fetch) {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await nativeFetch(input, init);
    if (res.status !== 0 || !String(res.url || (input && input.url) || input).includes('/_capacitor_file_/')) return res;
    return new Response(res.body, { status: 200, headers: res.headers });
  };
}
const HEAD_BYTES = 1024 * 1024; // tags and covers are read from the start of the file
const STATE_KEY = 'sampl.state';
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// ---------------------------------------------------------------------------
// HTTP without CORS limits (native), used by the radio providers
// ---------------------------------------------------------------------------
async function httpGet(url, responseType) {
  const res = await CapacitorHttp.get({
    url,
    headers: { 'User-Agent': UA, Accept: responseType === 'json' ? 'application/json' : '*/*' },
    responseType,
    connectTimeout: 8000,
    readTimeout: 8000
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.data;
}

// ---------------------------------------------------------------------------
// New versions of the APK (Updater.java): the release manifest on sampl.cz names it with its
// SHA-256; the page's updater (renderer.js) decides when to download and install
// ---------------------------------------------------------------------------
// tests point it at this device itself (adb reverse): localStorage modmelo.updateUrl
const UPDATE_MANIFEST = /^http:\/\/127\.0\.0\.1:\d+\//.test(localStorage.getItem('modmelo.updateUrl') || '')
  ? localStorage.getItem('modmelo.updateUrl')
  : 'https://sampl.cz/modmelo/downloads/latest.json';
const UPDATE_RC = UPDATE_MANIFEST.replace('latest.json', 'rc.json'); // release candidates, when switched on
let updateRelease = null;
async function readManifest(url) {
  const m = await httpGet(`${url}?t=${Date.now()}`, 'json');
  return typeof m === 'string' ? JSON.parse(m) : m;
}
const androidUpdate = {
  // the Google Play build updates from the store (SamplPlugin.info: store)
  kind: async () => ((await Sampl.info().catch(() => ({}))).store ? 'store' : 'auto'),
  whenIdle: true,
  candidates: true,
  check: async (rc) => {
    let m = await readManifest(UPDATE_MANIFEST);
    // the newer of the two; no candidate out is no error
    const c = rc ? await readManifest(UPDATE_RC).catch(() => null) : null;
    if (c && c.android && c.android.url && (!m || newerVersion(c.version, m.version))) m = c;
    const mine = (await Sampl.info().catch(() => ({}))).version || '';
    if (!m || !m.android || !m.android.url || !newerVersion(m.version, mine)) return null;
    updateRelease = m;
    return { version: m.version, notes: m.notes || '', date: m.pub_date || '' };
  },
  discard: async () => {
    updateRelease = null;
  },
  download: async (onProgress, rc) => {
    if (!updateRelease && !(await androidUpdate.check(rc))) return 'none';
    const a = updateRelease.android;
    const sub = await Sampl.addListener('updateProgress', (e) => onProgress && onProgress(e.done, e.total));
    try {
      await Sampl.updateDownload({ url: a.url, sha256: a.sha256 });
      return 'ready';
    } finally {
      sub.remove();
    }
  },
  apply: () => Sampl.updateInstall(),
  // "confirm" (Android shows its install screen), "aborted" or "failed" (with a message)
  onStatus: (cb) => Sampl.addListener('updateStatus', (e) => cb(e.state, e.message))
};
// iOS: the App Store updates the app
const iosUpdate = { kind: async () => 'store' };

const radioCtx = {
  fetchJson: async (url) => {
    const d = await httpGet(url, 'json');
    return typeof d === 'string' ? JSON.parse(d) : d;
  },
  // As bytes, decoded here: CapacitorHttp's 'text' joins the lines again and drops the last
  // line break, so a plugin's code never matched its SHA-256 on the list (external plugins)
  fetchText: async (url) => {
    const d = await httpGet(url, 'arraybuffer');
    let bytes;
    if (d instanceof ArrayBuffer) bytes = new Uint8Array(d);
    else if (typeof d === 'string') bytes = Uint8Array.from(atob(d), (ch) => ch.charCodeAt(0));
    else return JSON.stringify(d);
    return new TextDecoder('utf-8').decode(bytes);
  },
  postJson: async (url, body) => {
    const res = await CapacitorHttp.post({
      url,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' },
      data: body,
      responseType: 'json',
      connectTimeout: 8000,
      readTimeout: 8000
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status} for ${url}`);
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  },
  // Service APIs (src/services): the status and Retry-After too, not only the data
  fetchApi: async (url, headers) => {
    const res = await CapacitorHttp.get({ url, headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, responseType: 'json', connectTimeout: 15000, readTimeout: 15000 });
    const retry = Object.entries(res.headers || {}).find(([k]) => k.toLowerCase() === 'retry-after');
    const ok = res.status >= 200 && res.status < 300;
    return { status: res.status, retryAfter: Number(retry && retry[1]) || 0, data: !ok ? null : typeof res.data === 'string' ? JSON.parse(res.data) : res.data };
  },
  caches: window.caches,
  // Full file lists of the online archives, for searching (kept compressed in Cache Storage)
  indexText: (spec) => indexStore.indexText(spec)
};
const indexStore = createWebIndexStore({
  caches: window.caches,
  download: async (url) => {
    const res = await CapacitorHttp.get({ url, headers: { 'User-Agent': UA }, responseType: 'arraybuffer', connectTimeout: 15000, readTimeout: 120000 });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status} for ${url}`);
    return typeof res.data === 'string' ? b64ToBytes(res.data) : new Uint8Array(res.data);
  }
});
radioCtx.services = createServices(radioCtx);
const radios = createRegistry(radioCtx);
const archives = createArchives(radioCtx);

// ---------------------------------------------------------------------------
// Files (Storage Access Framework URIs: content://…)
// ---------------------------------------------------------------------------
function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
}

function makeTrack(f) {
  const ext = formats.formatOf(f.name);
  const kind = formats.trackKind(ext);
  return {
    id: uuid(),
    ...kind,
    format: ext,
    path: f.uri,
    uri: f.uri,
    fileName: f.name,
    src: f.uri,
    title: f.name.replace(/\.[^.]+$/, ''),
    artist: '',
    album: '',
    duration: 0,
    metaLoaded: false
  };
}

const AUDIO_EXTS = [...formats.ENGINE_BY_EXT.keys(), ...Object.keys(formats.NATIVE_AUDIO)];
// Picked files of these formats (modules, chip music, packages: small) are copied into the app
// (SamplPlugin.pickFiles): Android keeps only a few hundred grants of single files and drops the
// oldest, so a song picked long ago could no longer be opened. MP3, FLAC… keep their grant.
const COPY_EXTS = [...formats.ENGINE_BY_EXT.keys(), ...formats.PACKAGE_EXTS].filter((x) => !formats.NATIVE_AUDIO[x]);

// Song uri -> uri of its sample file (two-file TFMX: "mdat.X" + "smpl.X"), kept across restarts
const SAMPLES_KEY = 'modmelo-sample-files';
let sampleFiles = null;
function samplesMap() {
  if (!sampleFiles) {
    try {
      sampleFiles = JSON.parse(localStorage.getItem(SAMPLES_KEY) || '{}') || {};
    } catch {
      sampleFiles = {};
    }
  }
  return sampleFiles;
}
function rememberSamples(songUri, samplesUri) {
  const map = samplesMap();
  if (map[songUri] === samplesUri) return;
  map[songUri] = samplesUri;
  try {
    localStorage.setItem(SAMPLES_KEY, JSON.stringify(map));
  } catch {
    /* storage full: this session only */
  }
}

function toTracks(files) {
  const byLower = new Map((files || []).map((f) => [f.name.toLowerCase(), f]));
  for (const f of files || []) {
    const smp = formats.sampleFileNames(f.name).map((n) => byLower.get(n.toLowerCase())).find(Boolean);
    if (smp) rememberSamples(f.uri, smp.uri);
  }
  return (files || [])
    .filter((f) => formats.formatOf(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map(makeTrack);
}

// Another format under the same extension (FamiTracker .ftm)
async function isOther(f) {
  if (!formats.mayBeOther(f.name)) return false;
  const head = await readHead(f.uri, formats.OTHER_HEAD).catch(() => null);
  return !!head && formats.otherFormat(f.name, head.bytes);
}

// Picked files -> tracks; a ZIP / LHA adds the music inside it (unpacked once into the app's
// archive cache, local/<file key>), at its place in the list; fresh: unpacked again even when
// part of it is cached (ensureFile)
async function tracksUnpacking(files, { fresh = false } = {}) {
  const out = [];
  const loose = [];
  const flush = () => {
    out.push(...toTracks(loose));
    loose.length = 0;
  };
  const sorted = [...(files || [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const f of sorted) {
    if (!formats.isPackage(f.name) || formats.formatOf(f.name)) {
      if (!(await isOther(f))) loose.push(f);
      continue;
    }
    flush();
    try {
      const dir = `local/${urlKey(`${f.uri}|${f.size || 0}`)}`;
      const origin = { pack: f.uri, size: f.size || 0, name: f.name };
      const cached = fresh ? { files: [] } : await Sampl.archiveCached({ dir }).catch(() => ({ files: [] }));
      if (cached.files && cached.files.length) {
        out.push(...toTracks(cached.files).map((t) => ({ ...t, origin })));
        continue;
      }
      // the whole file through the WebView's file server (readHead stops at 8 MB)
      const bytes = new Uint8Array(await (await fetch(Capacitor.convertFileSrc(f.uri))).arrayBuffer());
      const music = await unpackMusic(f.name, bytes);
      const written = [];
      for (const m of music || []) written.push(await Sampl.archiveWrite({ path: `${dir}/${safeName(m.name)}`, data: bytesToB64(m.data) }));
      out.push(...toTracks(written).map((t) => ({ ...t, origin })));
    } catch (err) {
      console.warn('unpack', f.name, err);
    }
  }
  flush();
  return out;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function readHead(uri, length) {
  const r = await Sampl.readHead({ uri, length });
  return { bytes: b64ToBytes(r.data || ''), size: r.size || 0 };
}

function bytesToDataUrl(bytes, mime) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime || 'image/jpeg'};base64,${btoa(bin)}`;
}

// Every tag, for the "All tags" list. The bridge carries base64, so only files up to
// TAGS_MAX_BYTES are read whole (tags at the end found too); larger ones from the start.
const TAGS_MAX_BYTES = 24 * 1024 * 1024;
async function readTags(uri) {
  try {
    const ext = formats.formatOf(safeDecode(uri)) || formats.extOf(safeDecode(uri));
    if (formats.trackKind(ext).type !== 'local') return { ok: false, error: 'not an audio file' };
    const { bytes, size } = await readHead(uri, TAGS_MAX_BYTES);
    const whole = !size || bytes.length >= size;
    const meta = await parseBuffer(bytes, { mimeType: formats.NATIVE_AUDIO[ext], size: size || bytes.length }, { skipPostHeaders: !whole, duration: false });
    return { ok: true, partial: !whole, ...allTags(meta) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function readMeta(uri, withCover) {
  try {
    const ext = formats.formatOf(safeDecode(uri)) || formats.extOf(safeDecode(uri));
    const kind = formats.trackKind(ext);
    if (kind.type === 'module') return formats.moduleHeader((await readHead(uri, 1084)).bytes, ext);
    if (kind.type === 'chip') return formats.chipHeader((await readHead(uri, 256)).bytes, ext);
    const { bytes, size } = await readHead(uri, HEAD_BYTES);
    const meta = await parseBuffer(
      bytes,
      { mimeType: formats.NATIVE_AUDIO[ext], size },
      { skipCovers: !withCover, skipPostHeaders: true, duration: false }
    );
    const c = meta.common;
    const f = meta.format;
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
      duration: f.duration || 0,
      codec: f.codec || f.container || null,
      container: f.container || null,
      bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : null,
      sampleRate: f.sampleRate || null,
      bitsPerSample: f.bitsPerSample || null,
      channels: f.numberOfChannels || null,
      lossless: typeof f.lossless === 'boolean' ? f.lossless : null,
      cover
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// ---------------------------------------------------------------------------
// Online archives: downloads are cached in cacheDir/archive-cache (native plugin), left out of
// backups; ensureFile fetches a song again when the system has emptied the cache
// ---------------------------------------------------------------------------
function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Short stable folder name for a URL (FNV-1a)
function urlKey(url) {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const safeName = (s) => String(s || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';

// Each track says where its file came from (origin), so ensureFile can fetch it again
async function archiveGet(id, entry, opts) {
  const res = await archiveFetch(id, entry, opts);
  const origin = { archiveId: id, url: entry.url, name: entry.name || '', fileName: entry.fileName || '' };
  if (res && res.ok) for (const t of res.tracks || []) t.origin = origin;
  return res;
}

async function archiveFetch(id, entry, { signal } = {}) {
  const stopped = () => signal && signal.aborted;
  try {
    const url = entry && entry.url;
    if (!archives.allowed(id, url)) return { ok: false, error: 'not allowed' };
    let urlName = '';
    try {
      urlName = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    } catch {
      /* keep the entry name */
    }
    const name = safeName(entry.fileName || urlName || entry.name);
    // kept for offline: files/offline (keep/…), which the system does not clear like its cache
    const dir = `${entry.keep ? 'keep/' : ''}${safeName(id)}/${urlKey(url)}`;
    const cached = entry.fresh ? { files: [] } : await Sampl.archiveCached({ dir }).catch(() => ({ files: [] }));
    if (cached.files && cached.files.length) {
      if (await isOther(cached.files[0])) return { ok: false, error: 'unsupported' };
      return { ok: true, tracks: toTracks(cached.files) };
    }
    const ext = formats.extOf(name);
    // Packages, and a gzipped VGM (played as the .vgm inside, see unpack.js)
    if (['lha', 'lzh', 'zip', 'vgz'].includes(ext)) {
      const { data: res } = await archives.download(id, url, async (u) => {
        const r = await CapacitorHttp.get({ url: u, headers: { 'User-Agent': UA }, responseType: 'arraybuffer', connectTimeout: 15000, readTimeout: 60000 });
        if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
        return r;
      }, stopped);
      const bytes = typeof res.data === 'string' ? b64ToBytes(res.data) : new Uint8Array(res.data);
      if (stopped()) return { ok: false, error: 'cancelled' };
      const music = await unpackMusic(name, bytes, signal);
      if (!music) return { ok: false, error: 'unsupported' };
      if (!music.length) return { ok: false, error: 'no-music' };
      const files = [];
      for (const f of music) {
        if (stopped()) return { ok: false, error: 'cancelled' };
        files.push(await Sampl.archiveWrite({ path: `${dir}/${safeName(f.name)}`, data: bytesToB64(f.data) }));
      }
      return { ok: true, tracks: toTracks(files) };
    }
    const playName = formats.isAudioExt(ext) ? name : playableName(name);
    if (!playName) return { ok: false, error: 'unsupported' };
    const { url: from, data: file } = await archives.download(id, url, (u) => Sampl.archiveDownload({ url: u, path: `${dir}/${safeName(playName)}` }), stopped);
    if (await isOther({ name: playName, uri: file.uri })) return { ok: false, error: 'unsupported' };
    const list = [file];
    // A two-file song (TFMX mdat + smpl): its sample file from the same folder
    const smpName = formats.sampleFileNames(playName)[0];
    for (const u of smpName ? formats.sampleFileUrls(from) : []) {
      if (stopped()) return { ok: false, error: 'cancelled' };
      try {
        list.push(await Sampl.archiveDownload({ url: u, path: `${dir}/${safeName(smpName)}` }));
        break;
      } catch {
        /* try the next spelling */
      }
    }
    return { ok: true, tracks: toTracks(list) };
  } catch (err) {
    if (stopped()) return { ok: false, error: 'cancelled' };
    const msg = String((err && err.message) || err);
    return { ok: false, error: /too-large/.test(msg) ? 'too-large' : msg };
  }
}

// Tracks up to 1.7.6 point to filesDir/archive-cache; the native plugin has moved the files
const OLD_CACHE = '/files/archive-cache/';
// iOS: Library/Caches/archive-cache and Library/ModMelo/offline (SamplPlugin.swift)
const NEW_CACHE = IOS ? '/Library/Caches/archive-cache/' : '/cache/archive-cache/';
const OFFLINE_DIR = IOS ? '/Library/ModMelo/offline/' : '/files/offline/'; // kept for offline playlists (archiveFile "keep/…")

// iOS gives the app a new folder (…/Containers/Data/Application/<UUID>/) with each install and
// update: the saved file:// paths of its own files are moved to the current one
const CONTAINER_RE = /(\/Containers\/Data\/Application\/)[0-9A-Fa-f-]{36}\//g;
let homePromise = null;
function appHome() {
  homePromise ||= Sampl.info()
    .then((i) => (/\/Containers\/Data\/Application\/([0-9A-Fa-f-]{36})\//.exec(i.home || '') || [])[1] || '')
    .catch(() => '');
  return homePromise;
}

const cacheRel = (uri) => {
  const i = typeof uri === 'string' ? uri.indexOf(NEW_CACHE) : -1;
  return i < 0 ? null : uri.slice(i + NEW_CACHE.length);
};
const decodeName = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// Before a song plays: a file of the archive cache that is gone (the system empties the cache
// when space runs short) is downloaded or unpacked again. Returns true when the track changed.
async function ensureFile(track, { onFetch } = {}) {
  // a file of the device picked one by one: Android may have taken its access back
  const u = String(track.uri || track.path || '');
  if (u.startsWith('content://') || (IOS && u.startsWith('file:') && cacheRel(u) == null)) {
    const r = await Sampl.canRead({ uri: u }).catch(() => ({ ok: true }));
    if (!r.ok) throw Object.assign(new Error('no access'), { code: 'noaccess' });
    return false;
  }
  const rel = cacheRel(track.uri || track.path);
  if (!rel || !rel.includes('/')) return false;
  const dir = rel.slice(0, rel.lastIndexOf('/'));
  const name = decodeName(rel.slice(rel.lastIndexOf('/') + 1));
  const have = await Sampl.archiveCached({ dir: decodeName(dir) }).catch(() => ({ files: [] }));
  if ((have.files || []).some((f) => f.name === name)) return false;
  const o = track.origin || track.remote;
  if (!o) return false;
  if (onFetch) onFetch();
  let tracks;
  if (o.pack) {
    tracks = await tracksUnpacking([{ uri: o.pack, size: o.size, name: o.name }], { fresh: true });
  } else if (o.archiveId && o.url) {
    const res = await archiveGet(o.archiveId, { url: o.url, name: o.name || track.title, fileName: o.fileName, fresh: true });
    if (!res.ok) throw new Error(res.error);
    tracks = res.tracks;
  } else {
    return false;
  }
  const t = (tracks || []).find((x) => x.fileName === track.fileName) || (tracks && tracks.length === 1 ? tracks[0] : null);
  if (!t) throw new Error('missing');
  const changed = t.uri !== track.uri;
  Object.assign(track, { path: t.path, uri: t.uri, src: t.src, origin: track.origin || t.origin });
  return changed;
}

let proxyPromise = null;
function proxyInfo() {
  proxyPromise ||= Sampl.proxy().catch(() => null);
  return proxyPromise;
}

// ---------------------------------------------------------------------------
// Media notification / lock screen (native foreground service)
// ---------------------------------------------------------------------------
const mediaListeners = new Set();
Sampl.addListener('media', (e) => {
  for (const cb of mediaListeners) cb(e.action, e.id);
});
let notifAsked = false;
let artSent = null; // the cover crosses the bridge only when it changes (a data: URL can be big)
// A cover the native side cannot load itself (one of the app's own pictures such as
// img/fluke73.jpg, a blob:) goes as a data: URL, made once; the update is sent again when it is ready
const artData = new Map(); // its URL -> data: URL ('' when it could not be read)
let lastMedia = null;
function artFor(url) {
  if (typeof url !== 'string' || !url) return '';
  if (url.startsWith('tile:')) return url; // drawn by the native side
  // the app's own address (https://localhost/…) is not reachable from the native side
  const own = url.startsWith(`${location.origin}/`);
  if (!own && /^(https?:|data:image\/)/.test(url)) return url;
  if (artData.has(url)) return artData.get(url);
  artData.set(url, '');
  (async () => {
    const res = await fetch(url);
    const blob = res.ok ? await res.blob() : null;
    if (!blob || blob.size > 4 * 1024 * 1024 || !/^image\//.test(blob.type)) return;
    const data = await new Promise((done) => {
      const fr = new FileReader();
      fr.onload = () => done(String(fr.result || ''));
      fr.onerror = () => done('');
      fr.readAsDataURL(blob);
    });
    if (!data.startsWith('data:image/')) return;
    if (artData.size > 20) artData.delete(artData.keys().next().value);
    artData.set(url, data);
    if (lastMedia && lastMedia.art === url) mediaUpdate(lastMedia);
  })().catch(() => {});
  return '';
}

async function mediaUpdate(s) {
  lastMedia = s;
  if (s.playing && !notifAsked) {
    notifAsked = true;
    try {
      await Sampl.requestPermissions();
    } catch {
      /* notification permission is optional */
    }
  }
  const art = artFor(s.art);
  const extra = art !== artSent ? { art } : {};
  artSent = art;
  try {
    await Sampl.session({
      ...extra,
      active: !!s.active,
      playing: !!s.playing,
      webaudio: !!s.webaudio,
      title: s.title || '',
      artist: s.artist || '',
      album: s.album || '',
      duration: Number(s.duration) || 0,
      position: Number(s.position) || 0
    });
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// window.api
// ---------------------------------------------------------------------------
window.api = {
  // Sync through a folder of the user's own (see syncFolder in renderer.js); dir: its tree URI
  syncFolder: {
    merge: syncMerge,
    same: syncSame,
    async pick() {
      const r = await Sampl.syncPick();
      return r && r.id ? { id: r.id, name: r.name || r.id } : null;
    },
    list: async (dir) => ((await Sampl.syncList({ id: dir })).names || []).filter((n) => /^modmelo-sync-.*\.json$/i.test(n)),
    read: async (dir, name) => (await Sampl.syncRead({ id: dir, name })).text,
    write: (dir, name, text) => Sampl.syncWrite({ id: dir, name, text }),
    remove: (dir, name) => Sampl.syncRemove({ id: dir, name })
  },
  platform: IOS ? 'ios' : 'android',
  mobile: true,
  openFiles: async () => tracksUnpacking((await Sampl.pickFiles({ exts: [...AUDIO_EXTS, ...formats.PACKAGE_EXTS], copyExts: COPY_EXTS })).files),
  // The grants of single files that no list needs any more go back (Android's limit), once a while
  // after the start: keep = every content:// URI the saved state names
  releaseUnusedGrants: async () => {
    const text = localStorage.getItem(STATE_KEY) || '';
    const keep = [...new Set(text.match(IOS ? /file:\/\/[^"\\]+/g : /content:\/\/[^"\\]+/g) || [])];
    return Sampl.releaseUnusedGrants({ keep });
  },
  openFolder: async () => tracksUnpacking((await Sampl.pickFolder({ exts: formats.scanPatterns() })).files),
  scanPaths: async () => [],
  pathForFile: () => '',
  readMeta,
  readTags,
  fileSize: async (uri) => (await readHead(uri, 1)).size || 0,
  mediaUrl: (track) => Capacitor.convertFileSrc(track.uri || track.path),
  // Streams go through the native loopback proxy so they carry CORS headers: the WebView
  // would otherwise pause them in the background (and the analyzer could not read them)
  resolveStream: async (url) => {
    if (typeof url !== 'string') return url;
    let target = url;
    if (/\.(pls|m3u|asx|xspf)$/i.test(url.split(/[?#]/)[0])) {
      try {
        target = formats.parsePlaylistText(await radioCtx.fetchText(url)) || url;
      } catch {
        /* keep the original URL */
      }
    }
    if (!/^https?:\/\//i.test(target) || /\.m3u8($|\?)/i.test(target)) return target; // HLS: hls.js fetches itself
    const p = await proxyInfo();
    return p ? `http://127.0.0.1:${p.port}/p/${p.token}?url=${encodeURIComponent(target)}` : target;
  },
  radioList: async () => radios.list(),
  archiveList: async () => archives.list(),
  formatGroups: formats.FORMAT_GROUPS,
  formatItem: formats.formatItem,
  archiveRating: (id, url, opts) => archives.rating(id, url, opts),
  archiveRandom: (id, n) => archives.random(id, n),
  archiveRatable: (id, url) => archives.ratable(id, url),
  archiveDetails: (id, url) => archives.details(id, url),
  archiveBrowse: (id, path, page) => archives.browse(id, path, page),
  archiveSearch: (id, query, page, opts) => archives.search(id, query, page, opts || {}),
  archiveGet,
  ensureFile,
  // a file the system may clear (the cache): an offline playlist keeps a copy of its own
  volatileFile: (uri) => cacheRel(uri) != null,
  // an offline copy no kept playlist needs any more: its folder goes
  offlineRemove: async (f) => {
    const uri = String((f && (f.uri || f.path)) || '');
    const i = uri.indexOf(OFFLINE_DIR);
    if (i < 0) return;
    const rel = decodeName(uri.slice(i + OFFLINE_DIR.length));
    if (rel.includes('/')) await Sampl.archiveRemove({ dir: `keep/${rel.slice(0, rel.lastIndexOf('/'))}` });
  },
  radioInfo: (radioId, channelId) => radios.info(radioId, channelId),
  loadState: async () => {
    try {
      let text = localStorage.getItem(STATE_KEY) || 'null';
      if (IOS) {
        const home = await appHome();
        if (home) text = text.replace(CONTAINER_RE, `$1${home}/`);
      } else if (text.includes(OLD_CACHE)) text = text.split(OLD_CACHE).join(NEW_CACHE);
      return JSON.parse(text);
    } catch {
      return null;
    }
  },
  saveState: async (s) => {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(s));
      return true;
    } catch {
      return false;
    }
  },
  // A text file the user saves (a playlist to share): the system's "save as" picker;
  // returns where it went, or null when cancelled
  saveText: async (name, text) => (await Sampl.saveText({ name, text, mime: 'application/json' })).uri || null,
  showItem: async () => {},
  openExternal: async (url) => {
    if (/^https?:\/\//i.test(url)) window.open(url, '_blank');
  },
  update: IOS ? iosUpdate : androidUpdate,
  // no mini player window: its layout never applies (MINI_MQ in renderer.js)
  noMini: true,
  fetchText: (url) => radioCtx.fetchText(url),
  fetchBytes: async (url) => {
    const d = await httpGet(url, 'arraybuffer');
    return typeof d === 'string' ? b64ToBytes(d) : new Uint8Array(d);
  },
  setPluginFormats: (map, names) => formats.setPluginFormats(map, names),
  appInfo: async () => {
    const i = await Sampl.info().catch(() => ({}));
    const chrome = (/Chrome\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || '';
    const platform = IOS ? `${i.device || 'iOS'} ${i.ios || ''}` : `Android ${i.android || ''}`;
    return { version: i.version || '', electron: '', chrome, platform: platform.trim(), arch: i.abi || '', userData: '' };
  },
  // Files a song loads besides itself: the sample file of a two-file TFMX song
  companions: async (uri) => {
    const smp = typeof uri === 'string' ? samplesMap()[uri] : null;
    if (!smp) return [];
    try {
      const { bytes } = await readHead(smp, 16 * 1024 * 1024);
      return [{ name: 'samples', data: bytes.buffer }];
    } catch {
      return [];
    }
  },
  setStrings: async () => {},
  setMini: async () => {},
  setAlwaysOnTop: async () => {},
  toggleMaximize: async () => {},
  // a full-screen visualization: without the system's bars (the clock, the battery, the navigation)
  // (iOS: the status bar and the home indicator, by Capacitor's own plugin)
  setFullscreen: async (on) => {
    if (!IOS) return Sampl.setFullscreen({ on: !!on });
    await (on ? SystemBars.hide() : SystemBars.show());
    iosFull = !!on;
  },
  isFullscreen: async () => (IOS ? iosFull : !!(await Sampl.isFullscreen()).on),
  onWindowState: () => () => {},
  mediaUpdate,
  // The current playlist and the Favorites for browsing in the car (Android Auto)
  mediaLibrary: (lib) => Sampl.library(lib).catch(() => {}),
  // The answer to the car's "browse" of an archive's folder
  mediaBrowseResult: (id, items) => Sampl.browseResult({ id, items }).catch(() => {}),
  onMediaAction: (cb) => {
    mediaListeners.add(cb);
    return () => mediaListeners.delete(cb);
  }
};
