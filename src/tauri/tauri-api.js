/*
  Desktop implementation of window.api on top of Tauri (replaces Electron's preload.js +
  main.js). Bundled by scripts/build-tauri.mjs with esbuild into www-tauri/tauri-api.js and
  loaded before renderer.js. The Rust side (src-tauri/src/main.rs) serves local media
  (media://), proxies radio streams and scans folders; the rest runs here.
*/
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize, LogicalPosition, availableMonitors } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { Menu, MenuItem, CheckMenuItem, PredefinedMenuItem } from '@tauri-apps/api/menu';
import { configDir, audioDir, homeDir, documentDir } from '@tauri-apps/api/path';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { fetch as tfetch } from '@tauri-apps/plugin-http';
import { readTextFile, writeTextFile, writeFile, mkdir, rename, remove, exists, readDir } from '@tauri-apps/plugin-fs';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { parseBuffer, selectCover } from 'music-metadata';
import formats from '../shared/formats.js';
import { allTags } from '../shared/tags.js';
import { merge as syncMerge, same as syncSame } from '../shared/sync-merge.js';
import createRegistry from '../radio/index.js';
import createArchives from '../archives/index.js';
import createServices from '../services/index.js';
import { unpackMusic, playableName } from '../archives/unpack.js';
import { createWebIndexStore } from '../mobile/indexstore-web.js';

/* global __APP_VERSION__ */
const VERSION = __APP_VERSION__;
const UA = `ModMelo/${VERSION}`;
const ua = navigator.userAgent;
// The system from the Rust side; the user agent only as a fallback (WebKitGTK may claim a Mac)
const PLATFORM = { macos: 'darwin', windows: 'win32', linux: 'linux' }[window.__MODMELO_OS__] || (/Win/i.test(ua) ? 'win32' : /Mac/i.test(ua) ? 'darwin' : 'linux');
const SEP = PLATFORM === 'win32' ? '\\' : '/';
const HEAD_BYTES = 1024 * 1024; // tags are read from the start of the file
const COVER_BYTES = 6 * 1024 * 1024; // covers can be large
const ARCHIVE_MAX_BYTES = 150 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const isAbs = (p) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
const join = (...parts) => parts.filter(Boolean).join(SEP).replace(/[\\/]+/g, SEP).replace(/^\\(?=[^\\])/, '\\\\');
const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, '') || SEP;
const baseOf = (p) => p.split(/[\\/]/).pop() || '';
const resolve = (dir, rel) => (isAbs(rel) ? rel : join(dir, rel));

// Same folder as the Electron versions used (Application Support / %APPDATA% / ~/.config),
// so playlists, settings and the archive cache carry over.
let userDirP = null;
const userDir = () =>
  (userDirP ||= invoke('user_dir_override')
    .catch(() => null)
    .then(async (o) => o || join(await configDir(), 'ModMelo')));

async function readJson(file) {
  try {
    return JSON.parse(await readTextFile(join(await userDir(), file)));
  } catch {
    return null;
  }
}

// The state keeps the folder it was saved in: with the data moved elsewhere (datadir.rs), or on a
// USB stick that got another letter, the paths of the songs in it (the archive cache) move along
function movedPaths(s, from, to) {
  const was = from + SEP;
  const walk = (v) => {
    if (typeof v === 'string') return v.startsWith(was) ? to + SEP + v.slice(was.length) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k), walk(x)]));
    return v;
  };
  return walk(s);
}

async function writeJson(file, data) {
  const dir = await userDir();
  await mkdir(dir, { recursive: true }).catch(() => {});
  const target = join(dir, file);
  await writeTextFile(`${target}.tmp`, JSON.stringify(data));
  await rename(`${target}.tmp`, target);
}

// A file's bytes (all of them, or the first `max`). Through the loopback server they arrive as
// binary data; Tauri's IPC hands a command's bytes to the page as a JSON array of numbers
// here, which for a few megabytes stalls the whole page for seconds (a playlist of MP3s whose
// covers are looked for). The IPC stays the way in for small reads and without the server.
async function fetchBytes(path, max) {
  if (!LOCAL || (max && max <= 64 * 1024)) return null;
  try {
    const r = await fetch(localUrl('f', { path }), max ? { headers: { Range: `bytes=0-${max - 1}` } } : undefined);
    if (r.status === 416) return new Uint8Array(0); // an empty file
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    return max && bytes.length > max ? bytes.subarray(0, max) : bytes;
  } catch {
    return null;
  }
}

const readBytes = async (path, max) => (await fetchBytes(path, max)) || new Uint8Array(await invoke('read_file_bytes', { path, max: max || null }));

// Mac App Store build (sandboxed): files and folders the user picked or dropped stay readable
// after a restart (security-scoped bookmarks, src-tauri/src/sandbox.rs); elsewhere nothing to do
const SANDBOXED = !!window.__MODMELO_SANDBOX__;
const keepAccess = (paths) => (SANDBOXED ? invoke('keep_access', { paths }).catch(() => {}) : null);

// The user's own home folder (in the sandbox HOME is the app's container inside it)
const realHome = async () => (await homeDir()).replace(/\/Library\/Containers\/[^/]+\/Data\/?$/, '');

// The folder to ask access for, for a song at `path`: the top folder of the home folder it is
// in (~/Music, ~/Downloads), the disk of an external drive (/Volumes/Name), else its own folder
function accessRoot(path, home) {
  if (path.startsWith(`${home}/`)) {
    const parts = path.slice(home.length + 1).split('/');
    return parts.length > 1 ? join(home, parts[0]) : home;
  }
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'Volumes' && parts.length > 2) return `/Volumes/${parts[1]}`;
  return dirOf(path);
}

// Data of the website version (its folder picked by the user): songs from its archive cache
// (out of reach in the sandbox) become songs to download again from their archive; the
// folders of the local songs are gathered, to ask for access to them
function fromOldData(state, home) {
  const roots = new Set();
  const fix = (o) => {
    if (Array.isArray(o)) {
      o.forEach(fix);
      return;
    }
    if (!o || typeof o !== 'object') return;
    if (typeof o.path === 'string' && o.path.includes('/archive-cache/')) {
      if (o.remote && o.remote.url) {
        const { id, title, artist, info, remote } = o;
        for (const k of Object.keys(o)) delete o[k];
        Object.assign(o, { id, type: 'remote', archiveId: remote.archiveId, url: remote.url, fileName: remote.fileName || '', title, artist: artist || '', info: info || '', curated: true });
      }
      return;
    }
    if (typeof o.path === 'string' && o.path.startsWith('/')) roots.add(accessRoot(o.path, home));
    for (const v of Object.values(o)) fix(v);
  };
  fix(state);
  // a folder inside another one asked for is covered by it
  const all = [...roots].sort();
  return all.filter((r) => !all.some((o) => o !== r && r.startsWith(`${o}/`)));
}

function decodeText(bytes) {
  const utf = new TextDecoder('utf-8').decode(bytes);
  return utf.includes('�') ? new TextDecoder('latin1').decode(bytes) : utf.replace(/^﻿/, '');
}

// ---------------------------------------------------------------------------
// HTTP without CORS limits (Rust side), for the radio and archive providers
// ---------------------------------------------------------------------------
async function httpGet(url, accept, ms = 8000) {
  const res = await tfetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

const ctx = {
  fetchJson: async (url) => (await httpGet(url, 'application/json')).json(),
  fetchText: async (url) => (await httpGet(url, 'text/html,application/xml,text/xml,*/*')).text(),
  postJson: async (url, body) => {
    const res = await tfetch(url, {
      method: 'POST',
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  },
  // Service APIs (src/services): the status and Retry-After too, not only the data
  fetchApi: async (url, headers) => {
    const res = await tfetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
    return { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || 0, data: res.ok ? await res.json() : null };
  },
  indexText: (spec) => indexStore.indexText(spec)
};

// Archive search indexes: the web store, kept in files under <user data>/archive-index
const fileCaches = {
  async open() {
    const dir = join(await userDir(), 'archive-index');
    const fileOf = (key) => join(dir, key.replace(/^.*\//, '').replace(/[^\w.-]/g, '_'));
    return {
      async match(key) {
        const f = fileOf(key);
        if (!(await exists(f).catch(() => false))) return undefined;
        const at = await readTextFile(`${f}.at`).catch(() => '0');
        return new Response(new Blob([await readBytes(f)]), { headers: { 'x-fetched-at': at.trim() } });
      },
      async put(key, res) {
        const f = fileOf(key);
        const data = new Uint8Array(await res.arrayBuffer());
        await mkdir(dir, { recursive: true }).catch(() => {});
        await writeFile(`${f}.part`, data);
        await rename(`${f}.part`, f);
        await writeTextFile(`${f}.at`, res.headers.get('x-fetched-at') || String(Date.now()));
      }
    };
  }
};
const indexStore = createWebIndexStore({
  caches: fileCaches,
  download: async (url) => new Uint8Array(await (await httpGet(url, '*/*', 120000)).arrayBuffer())
});
ctx.caches = fileCaches;
ctx.services = createServices(ctx);
const radios = createRegistry(ctx);
const archives = createArchives(ctx);

// ---------------------------------------------------------------------------
// Local files: playlist entries, CUE / TOC sheets
// ---------------------------------------------------------------------------
const AUDIO_EXTS = [...formats.ENGINE_BY_EXT.keys(), ...Object.keys(formats.NATIVE_AUDIO)];
const MODULE_EXTS = [...formats.ENGINE_BY_EXT].filter(([, e]) => e === 'openmpt').map(([x]) => x);
const CHIP_EXTS = [...formats.ENGINE_BY_EXT].filter(([, e]) => e !== 'openmpt').map(([x]) => x);
// Other extensions of a format ("trash.mmd1", "turrican.thx", "song.s3m.xpk") for the file dialog
const FORMAT_ALIAS_EXTS = formats.scanPatterns().filter((p) => !p.endsWith('.') && !AUDIO_EXTS.includes(p));
const CUE_AUDIO = new Set(['wav', 'flac', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'bin', 'raw', 'img']);

function makeLocalTrack(path) {
  const name = baseOf(path);
  return {
    id: crypto.randomUUID(),
    // The format, also for Amiga-style names ("XM.song") and other names of a format
    ...formats.trackKind(formats.formatOf(name)),
    format: formats.formatOf(name),
    path,
    src: path,
    title: name.replace(/\.[^.]+$/, ''),
    artist: '',
    album: '',
    duration: 0,
    metaLoaded: false
  };
}

const cdTime = (s) => {
  const m = /^(\d+):(\d+):(\d+)$/.exec(String(s).trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 75 : Number(s) / 44100 || 0;
};
const args = (line) => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((x) => (x[1] !== undefined ? x[1] : x[2]));

function parseCue(text, dir) {
  const album = {};
  const tracks = [];
  let file = null;
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const a = args(raw.trim());
    if (!a.length) continue;
    const cmd = a[0].toUpperCase();
    const target = cur || album;
    if (cmd === 'FILE') file = { path: resolve(dir, a[1]), binary: /^(BINARY|MOTOROLA)$/i.test(a[2] || '') };
    else if (cmd === 'TRACK') {
      cur = { num: Number(a[1]), audio: /^AUDIO$/i.test(a[2] || 'AUDIO'), file };
      tracks.push(cur);
    } else if (cmd === 'TITLE') target.title = a[1];
    else if (cmd === 'PERFORMER') target.performer = a[1];
    else if (cmd === 'INDEX' && cur && Number(a[1]) === 1) cur.start = cdTime(a[2]);
    else if (cmd === 'REM' && a[1] && /^DATE$/i.test(a[1])) album.year = a[2];
  }
  return { album, tracks: tracks.filter((t) => t.audio && t.file && t.start !== undefined) };
}

function parseToc(text, dir) {
  const album = {};
  const tracks = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const a = args(line);
    const cmd = a[0].toUpperCase();
    if (cmd === 'TRACK') {
      cur = { num: tracks.length + 1, audio: /^AUDIO$/i.test(a[1] || ''), cursor: 0 };
      tracks.push(cur);
    } else if ((cmd === 'FILE' || cmd === 'AUDIOFILE') && cur) {
      cur.file = { path: resolve(dir, a[1]), binary: !/\.(wav|flac|mp3|ogg)$/i.test(a[1]) };
      cur.start = cdTime(a[2] || 0);
      if (a[3]) cur.length = cdTime(a[3]);
    } else if (cmd === 'START' && cur && a[1]) {
      cur.start = (cur.start || 0) + cdTime(a[1]);
      if (cur.length) cur.length -= cdTime(a[1]);
    }
    for (const t of line.matchAll(/\b(TITLE|PERFORMER)\s+"([^"]*)"/g)) {
      (cur || album)[t[1] === 'TITLE' ? 'title' : 'performer'] = t[2];
    }
  }
  return { album, tracks: tracks.filter((t) => t.audio && t.file && t.start !== undefined) };
}

async function expandSheet(sheetPath) {
  try {
    const text = decodeText(await readBytes(sheetPath, 1024 * 1024));
    const dir = dirOf(sheetPath);
    const { album, tracks } = /\.toc$/i.test(sheetPath) ? parseToc(text, dir) : parseCue(text, dir);
    const out = [];
    tracks.forEach((t, i) => {
      const ext = formats.extOf(t.file.path);
      if (!CUE_AUDIO.has(ext)) return;
      const raw = t.file.binary || ['bin', 'raw', 'img'].includes(ext);
      const nextSame = tracks[i + 1] && tracks[i + 1].file.path === t.file.path ? tracks[i + 1].start : null;
      const end = t.length ? t.start + t.length : nextSame;
      out.push({
        ...makeLocalTrack(t.file.path),
        type: 'local',
        title: t.title || STR['cue.track'].replace('{n}', String(t.num).padStart(2, '0')),
        artist: t.performer || album.performer || '',
        album: album.title || baseOf(sheetPath).replace(/\.[^.]+$/, ''),
        year: album.year || null,
        cueStart: t.start,
        cueEnd: end,
        cdda: raw || undefined,
        codec: raw ? 'CD-DA' : undefined,
        sampleRate: raw ? 44100 : undefined,
        bits: raw ? 16 : undefined,
        channels: raw ? 2 : undefined,
        lossless: raw ? true : undefined,
        duration: end ? end - t.start : 0,
        sheet: sheetPath,
        metaLoaded: true,
        metaVersion: 2
      });
    });
    return out;
  } catch {
    return [];
  }
}

// Another format under the same extension (FamiTracker .ftm)
async function isOther(path) {
  if (!formats.mayBeOther(path)) return false;
  const head = await readHead(path, formats.OTHER_HEAD).catch(() => null);
  return !!head && formats.otherFormat(path, head);
}

// Files and folders (recursive) → playlist entries; audio covered by a sheet is not added twice
async function scanPaths(paths) {
  // The scan also lets prefixed names through ("xm."); only music the app plays is kept
  const found = await invoke('scan_files', { paths: paths.filter((p) => typeof p === 'string' && p), exts: [...formats.scanPatterns(), 'cue', 'toc'] });
  const files = found.filter((f) => /\.(cue|toc)$/i.test(f) || formats.formatOf(f) || formats.isPackage(f));
  const sheets = new Map();
  const covered = new Set();
  for (const f of files) {
    if (!/\.(cue|toc)$/i.test(f)) continue;
    const tracks = await expandSheet(f);
    sheets.set(f, tracks);
    for (const t of tracks) covered.add(t.path);
  }
  const out = [];
  for (const f of files) {
    if (sheets.has(f)) out.push(...sheets.get(f));
    else if (formats.isPackage(f) && !formats.formatOf(f)) out.push(...(await unpackLocal(f)));
    else if (!covered.has(f) && !(await isOther(f))) out.push(makeLocalTrack(f));
  }
  return out;
}

// A ZIP / LHA from the disk: the music inside, unpacked once into the app's data folder
// (<user data>/archive-cache/local/<file key>/files) and played from there
async function unpackLocal(path) {
  try {
    const size = await invoke('file_size', { path });
    const dir = join(await userDir(), 'archive-cache', 'local', urlKey(`${path}|${size}`));
    const unpacked = join(dir, 'files');
    if (!(await exists(unpacked).catch(() => false))) {
      const music = await unpackMusic(baseOf(path), await readBytes(path));
      if (!music || !music.length) return [];
      const tmp = `${unpacked}.part`;
      await remove(tmp, { recursive: true }).catch(() => {});
      await mkdir(tmp, { recursive: true });
      for (const f of music) await writeFile(join(tmp, safeName(f.name)), f.data);
      await rename(tmp, unpacked);
    }
    // only music comes out of unpackMusic, so this scan cannot unpack again
    return await scanPaths([unpacked]);
  } catch (err) {
    console.warn('unpack', path, err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Tags and headers
// ---------------------------------------------------------------------------
const readHead = async (path, length) => (await fetchBytes(path, length)) || new Uint8Array(await invoke('read_head', { path, len: length }));

// How much of a file's start to read for its tags. An ID3v2 tag (MP3, and some AAC, AIFF…)
// gives its own size, cover included: the tag and a little of the audio after it (the first
// frames tell the format) is all there is. A file without one has no cover up front.
const AFTER_TAG = 64 * 1024;
const MAX_TAG = 32 * 1024 * 1024;
async function tagSpan(path, withCover) {
  const fallback = { len: withCover ? COVER_BYTES : HEAD_BYTES, tag: 0 };
  const h = await readHead(path, 10).catch(() => null);
  if (!h || h.length < 10) return fallback;
  if (h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) {
    const size = ((h[6] & 0x7f) << 21) | ((h[7] & 0x7f) << 14) | ((h[8] & 0x7f) << 7) | (h[9] & 0x7f);
    const tag = 10 + size + (h[5] & 0x10 ? 10 : 0);
    return { len: Math.min(MAX_TAG, tag + AFTER_TAG), tag };
  }
  // MPEG audio straight away (a frame sync): no ID3v2 tag, so no cover
  if (h[0] === 0xff && (h[1] & 0xe0) === 0xe0) return { len: AFTER_TAG, tag: 0 };
  return fallback;
}

function bytesToDataUrl(bytes, mime) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime || 'image/jpeg'};base64,${btoa(bin)}`;
}

async function readMeta(path, withCover) {
  try {
    const ext = formats.formatOf(path) || formats.extOf(path);
    const kind = formats.trackKind(ext);
    if (kind.type === 'module') return formats.moduleHeader(await readHead(path, 1084), ext);
    if (kind.type === 'chip') return formats.chipHeader(await readHead(path, 0x100), ext);
    const size = await invoke('file_size', { path });
    const span = await tagSpan(path, withCover);
    const bytes = await readHead(path, span.len);
    const meta = await parseBuffer(bytes, { mimeType: formats.NATIVE_AUDIO[ext], size }, { skipCovers: !withCover, skipPostHeaders: true, duration: false });
    const c = meta.common;
    const f = meta.format;
    // A constant-bitrate MP3 without a frame count (no Xing / VBRI header): its length is
    // estimated from the bytes read, not from the whole file. Worked out from the file's size.
    let duration = f.duration || 0;
    if (bytes.length < size && f.bitrate && /mpeg/i.test(`${f.container || ''} ${f.codec || ''}`)) {
      const part = ((bytes.length - span.tag) * 8) / f.bitrate;
      if (Math.abs(duration - part) <= Math.max(0.5, part * 0.03)) duration = ((size - span.tag) * 8) / f.bitrate;
    }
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
      track: c.track && c.track.no ? c.track.no : null,
      duration,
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

// Every tag of a file, for the "All tags" list. Files up to TAGS_MAX_BYTES are read
// whole, so tags at the end (ID3v1, APEv2) are found too; larger ones only from the start.
const TAGS_MAX_BYTES = 96 * 1024 * 1024;
async function readTags(path) {
  try {
    const ext = formats.formatOf(path) || formats.extOf(path);
    if (formats.trackKind(ext).type !== 'local') return { ok: false, error: 'not an audio file' };
    const size = await invoke('file_size', { path });
    const whole = size <= TAGS_MAX_BYTES;
    const bytes = await readBytes(path, whole ? size : COVER_BYTES);
    const meta = await parseBuffer(bytes, { mimeType: formats.NATIVE_AUDIO[ext], size }, { skipPostHeaders: !whole, duration: false });
    return { ok: true, partial: !whole, ...allTags(meta) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// Companion files some AdLib formats load from the song's folder (see the Electron notes)
async function companions(songPath) {
  if (typeof songPath !== 'string' || !isAbs(songPath)) return [];
  const dir = dirOf(songPath);
  const song = baseOf(songPath).toLowerCase();
  const base = song.replace(/\.[^.]+$/, '');
  const names = await invoke('list_dir', { path: dir }).catch(() => []);
  // TFMX: the sample file of "mdat.X" is "smpl.X", of "X.mdat" / "X.tfx" it is "X.smpl" / "X.sam"
  const tfmx = formats.sampleFileNames(song).map((n) => n.toLowerCase());
  const wanted = names.filter((n) => {
    const l = n.toLowerCase();
    if (l === song) return false;
    if (tfmx.includes(l)) return true;
    if (['standard.bnk', 'implay.bnk', 'insts.dat', 'timbres.snd', 'timbres.tim', 'timbres.tbr'].includes(l)) return true;
    if (l.endsWith('patch.003')) return true;
    const ext = formats.extOf(l);
    return l.replace(/\.[^.]+$/, '') === base && ['ins', 'snd', 'tim', 'tbr', 'bnk'].includes(ext);
  });
  const out = [];
  for (const n of wanted.slice(0, 16)) {
    try {
      out.push({ name: n, data: await readBytes(join(dir, n), 8 * 1024 * 1024) });
    } catch {
      /* skip */
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Online archives: downloaded once into <user data>/archive-cache and played from there
// ---------------------------------------------------------------------------
const safeName = (s) => String(s || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';

function urlKey(url) {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

// A two-file song (TFMX mdat + smpl): its sample file from the same folder of the archive, saved
// next to the song under the name companions() looks for. Missing on the server: the song alone.
async function fetchSampleFile(url, dir, songName, signal) {
  const names = formats.sampleFileNames(songName);
  if (!names.length) return;
  const target = join(dir, safeName(names[0]));
  if (await exists(target).catch(() => false)) return;
  for (const u of formats.sampleFileUrls(url)) {
    if (signal && signal.aborted) return;
    try {
      await invoke('download_file', { id: `dl${++downloadSeq}`, url: u, path: target, max: ARCHIVE_MAX_BYTES });
      return;
    } catch {
      /* try the next spelling */
    }
  }
}

// archiveGet(id, entry, { signal }): with an AbortSignal the download (native, streamed to
// disk) and the unpacking stop when it is aborted; the result is then { ok: false, error: 'cancelled' }
let downloadSeq = 0;
const looksLikePage = (h) => /^\s*(<!doctype html|<html|<head|<body|non-existant file|not found)/i.test(new TextDecoder().decode(h.slice(0, 64)));
async function archiveGet(id, entry, { signal } = {}) {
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
    const dir = join(await userDir(), 'archive-cache', safeName(id), urlKey(url));
    let from = url; // the mirror that had the file: its sample file is asked for there
    const file = join(dir, name);
    const unpacked = join(dir, 'files');
    if (await exists(unpacked).catch(() => false)) return { ok: true, tracks: await scanPaths([unpacked]) };
    // A web page an earlier version saved in place of the file (the archive did not have it):
    // away with it, and ask again
    if (await exists(file).catch(() => false)) {
      const h = await readHead(file, 64).catch(() => null);
      if (h && looksLikePage(h)) await remove(file).catch(() => {});
    }
    if (!(await exists(file).catch(() => false))) {
      // Rust downloads it straight to disk (a big archive through the page would freeze it)
      const dl = `dl${++downloadSeq}`;
      const onAbort = () => invoke('cancel_download', { id: dl }).catch(() => {});
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      try {
        ({ url: from } = await archives.download(id, url, (u) => invoke('download_file', { id: dl, url: u, path: file, max: ARCHIVE_MAX_BYTES }), stopped));
      } finally {
        if (signal) signal.removeEventListener('abort', onAbort);
      }
    }
    if (stopped()) return { ok: false, error: 'cancelled' };
    const bytes = await readBytes(file);
    const music = await unpackMusic(name, bytes, signal);
    if (music) {
      if (!music.length) return { ok: false, error: 'no-music' };
      const tmp = `${unpacked}.part`;
      await remove(tmp, { recursive: true }).catch(() => {});
      await mkdir(tmp, { recursive: true });
      for (const f of music) {
        if (stopped()) {
          await remove(tmp, { recursive: true }).catch(() => {});
          return { ok: false, error: 'cancelled' };
        }
        await writeFile(join(tmp, safeName(f.name)), f.data);
      }
      await rename(tmp, unpacked);
      await remove(file).catch(() => {});
      return { ok: true, tracks: await scanPaths([unpacked]) };
    }
    if (formats.otherFormat(name, bytes)) return { ok: false, error: 'unsupported' };
    if (formats.isAudioExt(formats.extOf(name))) {
      await fetchSampleFile(from, dir, name, signal);
      return { ok: true, tracks: await scanPaths([file]) };
    }
    // Amiga style "mod.Title": store it under a name the player recognises
    const playName = playableName(name);
    if (!playName) return { ok: false, error: 'unsupported' };
    const renamed = join(dir, safeName(playName));
    await rename(file, renamed);
    await fetchSampleFile(from, dir, playName, signal);
    return { ok: true, tracks: await scanPaths([renamed]) };
  } catch (err) {
    if (stopped()) return { ok: false, error: 'cancelled' };
    const msg = String((err && err.message) || err);
    return { ok: false, error: /cancelled/.test(msg) ? 'cancelled' : /too-large/.test(msg) ? 'too-large' : msg };
  }
}

// ---------------------------------------------------------------------------
// Streams: through the loopback proxy, so the analyzer may read them (CORS)
// ---------------------------------------------------------------------------
// Address of the loopback server, set by the Rust side before this script runs
const LOCAL = window.__MODMELO_LOCAL__ || null;
const localUrl = (route, params) => `http://127.0.0.1:${LOCAL.port}/${route}/${LOCAL.token}?${new URLSearchParams(params)}`;

// tap: id under which the proxy also hands the bytes to the analyzer (see tapUrl)
// direct: the stream's own address, not the proxy (a stream the proxy was slow to start; the
// analyzer then has nothing to read)
async function resolveStream(url, { tap, direct } = {}) {
  if (typeof url !== 'string') return url;
  let target = url;
  if (/\.(pls|m3u|asx|xspf)$/i.test(url.split(/[?#]/)[0])) {
    try {
      target = formats.parsePlaylistText(await ctx.fetchText(url)) || url;
    } catch {
      /* keep the original URL */
    }
  }
  if (!/^https?:\/\//i.test(target) || /\.m3u8($|\?)/i.test(target) || direct) return target; // HLS: hls.js fetches itself
  return LOCAL ? localUrl('p', tap ? { url: target, tap } : { url: target }) : target;
}

// ---------------------------------------------------------------------------
// Dialogs (texts arrive from the renderer in the UI language)
// ---------------------------------------------------------------------------
const STR = {
  'dlg.importData': 'The data folder of ModMelo from the website',
  'dlg.allowFolder': 'Allow ModMelo to read this folder',
  'dlg.syncFolder': 'Folder to sync with',
  'dlg.dataFolder': 'Folder for the data of ModMelo',
  'dlg.addFiles': 'Add tracks',
  'dlg.addFolder': 'Add a music folder',
  'dlg.exportFolder': 'Choose where to save the tracks',
  'flt.all': 'Audio and modules',
  'flt.modules': 'Tracker modules',
  'flt.chip': 'Chiptune and emulated formats',
  'flt.cd': 'CD images (cue, toc)',
  'flt.any': 'All files',
  'cue.track': 'Track {n}'
};

async function lastDialogDir() {
  const d = await readJson('dialogs.json');
  return d && typeof d.lastDir === 'string' ? d.lastDir : undefined;
}

async function pick(directory) {
  const res = await openDialog({
    title: STR[directory ? 'dlg.addFolder' : 'dlg.addFiles'],
    defaultPath: await lastDialogDir(),
    multiple: true,
    directory,
    filters: directory
      ? undefined
      : [
          { name: STR['flt.all'], extensions: [...AUDIO_EXTS, ...FORMAT_ALIAS_EXTS, 'cue', 'toc'] },
          { name: STR['flt.modules'], extensions: MODULE_EXTS },
          { name: STR['flt.cd'], extensions: ['cue', 'toc'] },
          { name: STR['flt.chip'], extensions: CHIP_EXTS },
          { name: STR['flt.any'], extensions: ['*'] }
        ]
  });
  const paths = (Array.isArray(res) ? res : res ? [res] : []).filter(Boolean);
  if (!paths.length) return [];
  keepAccess(paths);
  writeJson('dialogs.json', { lastDir: dirOf(paths[0]) }).catch(() => {});
  return scanPaths(paths);
}

// ---------------------------------------------------------------------------
// Window: saved size and position, mini player, always on top, dragging
// ---------------------------------------------------------------------------
const win = getCurrentWindow();
const DEFAULT_SIZE = { width: 880, height: 560 };
// The mini player and the thin bar have no frame of the system's: a title bar of their own
// (.win-bar in styles.css, 18 px) moves, pins, minimizes and closes the window
const WINBAR_H = 18;
const MINI_SIZE = { width: 440, height: 148 + WINBAR_H }; // room for the visualization next to the song
// The thin bar: one row of the player under its title bar
const STRIP_SIZE = { width: 640, height: 40 + WINBAR_H };
// The bar's layout (styles.css, max-height: 80px) ends here: made taller by hand, the window
// leaves the bar at once for the mini player at its own size, never stopping in between
// (where the mini player's two rows would be cut off)
const STRIP_MAX_HEIGHT = 80;
// Each mode keeps its own size: normalBounds (the full window, with its place), miniBounds and
// stripBounds (the size the user last gave the mini player and the thin bar)
const winState = { mini: false, strip: false, alwaysOnTop: false, normalBounds: null, miniBounds: null, stripBounds: null };
const stateListeners = new Set();
const windowState = () => ({ mini: winState.mini, strip: winState.strip, alwaysOnTop: winState.alwaysOnTop });
const emitState = () => {
  for (const cb of stateListeners) cb(windowState());
};

async function currentBounds() {
  const f = await win.scaleFactor();
  const pos = (await win.outerPosition()).toLogical(f);
  const size = (await win.innerSize()).toLogical(f);
  return { x: Math.round(pos.x), y: Math.round(pos.y), width: Math.round(size.width), height: Math.round(size.height) };
}

// Bounds that can be restored: Windows reports a minimized window at -32000,-32000 with
// a 0x0 size, and restoring that leaves an invisible sliver of a window
const MIN_SIZE = { width: 340, height: 132 };
const usableBounds = (b) =>
  !!b && typeof b.width === 'number' && typeof b.height === 'number' &&
  b.width >= MIN_SIZE.width && b.height >= MIN_SIZE.height && b.width <= 20000 && b.height <= 20000 &&
  (typeof b.x !== 'number' || (b.x > -10000 && b.y > -10000));

// Sizes that belong to the mini player and to the thin bar
const miniOk = (b) => usableBounds(b) && b.height <= MINI_MAX_HEIGHT;
const stripOk = (b) => !!b && b.width >= MIN_SIZE.width && b.height >= 30 && b.height <= STRIP_MAX_HEIGHT;

// The size of the mode the window is in now, kept for the next time it is in that mode
// (called before it leaves the mode; the full window's is kept by setMini and setStrip)
async function rememberModeBounds() {
  const b = await currentBounds().catch(() => null);
  if (!b) return;
  if (winState.strip) {
    if (stripOk(b)) winState.stripBounds = b;
  } else if (winState.mini && miniOk(b)) winState.miniBounds = b;
}
// (a size kept from before the title bar, lower than the mode's own, gets its height)
const sizeOf = (b, def) => new LogicalSize(b ? b.width : def.width, b ? Math.max(b.height, def.height) : def.height);

let lastBounds = null;
async function saveWindowState() {
  try {
    if (!(await win.isMaximized()) && !(await win.isFullscreen()) && !(await win.isMinimized())) {
      const b = await currentBounds();
      if (usableBounds(b)) lastBounds = b;
    }
    await rememberModeBounds();
    await writeJson('window.json', {
      bounds: lastBounds, alwaysOnTop: winState.alwaysOnTop, mini: winState.mini, strip: winState.strip,
      normalBounds: winState.normalBounds, miniBounds: winState.miniBounds, stripBounds: winState.stripBounds
    });
  } catch {
    /* not critical */
  }
}
let saveTimer = 0;
const queueSave = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveWindowState, 500);
};

async function onScreen(b) {
  try {
    const mons = await availableMonitors();
    return mons.some((m) => {
      const p = m.position.toLogical(m.scaleFactor);
      const s = m.size.toLogical(m.scaleFactor);
      return b.x < p.x + s.width && b.x + b.width > p.x && b.y < p.y + s.height && b.y + 40 > p.y;
    });
  } catch {
    return false;
  }
}

async function setBounds(b) {
  if (!usableBounds(b)) return;
  await win.setSize(new LogicalSize(b.width, b.height));
  if (typeof b.x === 'number' && (await onScreen(b))) await win.setPosition(new LogicalPosition(b.x, b.y));
  else await win.center().catch(() => {});
}

const setButtons = (visible) => (PLATFORM === 'darwin' ? invoke('set_window_buttons', { visible }).catch(() => {}) : null);

// Taller than this the window is not the mini player any more (the app's mini layout is
// for windows up to 240 px high)
const MINI_MAX_HEIGHT = 300;

// The thin bar's window: a minimum height low enough for one row
async function stripWindow(on) {
  await win.setMinSize(new LogicalSize(MIN_SIZE.width, on ? STRIP_SIZE.height : MIN_SIZE.height)).catch(() => {});
}

// The mini player and the thin bar: no frame of the system's on Windows and Linux (their own
// title bar instead); macOS hides its window buttons (setButtons)
const syncFrame = () => (PLATFORM !== 'darwin' ? win.setDecorations(!(winState.mini || winState.strip)).catch(() => {}) : null);

async function setStrip(on) {
  on = !!on;
  if (on === winState.strip) return;
  await rememberModeBounds();
  if (on) {
    if (!winState.mini) {
      const nb = await currentBounds();
      if (usableBounds(nb)) winState.normalBounds = nb;
    }
    if (await win.isFullscreen()) await win.setFullscreen(false);
    if (await win.isMaximized()) await win.unmaximize();
    winState.strip = true;
    winState.mini = false;
    await stripWindow(true);
    await win.setSize(sizeOf(winState.stripBounds, STRIP_SIZE));
  } else {
    // back to the mini player, at the size it had last
    winState.strip = false;
    winState.mini = true;
    await stripWindow(false);
    await win.setSize(sizeOf(winState.miniBounds, MINI_SIZE));
  }
  setButtons(false);
  await syncFrame();
  emitState();
  saveWindowState();
}

// The mini player was made big by dragging its edge (not with the mini button): leave the
// mini state, so the macOS window buttons come back and the next mini toggle shrinks again
let leavingStrip = false;
async function leaveMiniIfBig() {
  if (winState.strip) {
    // the thin bar dragged taller: the mini player (at its size), or a normal window
    if (leavingStrip) return;
    const sb = await currentBounds().catch(() => null);
    if (!sb || sb.height <= STRIP_MAX_HEIGHT || !winState.strip) return;
    leavingStrip = true;
    try {
      if (sb.height <= MINI_MAX_HEIGHT) {
        await setStrip(false);
        return;
      }
      winState.strip = false;
      await stripWindow(false);
      winState.mini = false;
      setButtons(true);
      await syncFrame();
      emitState();
      saveWindowState();
    } finally {
      leavingStrip = false;
    }
    return;
  }
  if (!winState.mini) return;
  const b = await currentBounds().catch(() => null);
  if (!b || b.height <= MINI_MAX_HEIGHT) return;
  winState.mini = false;
  setButtons(true);
  await syncFrame();
  emitState();
  saveWindowState();
}

async function setMini(on) {
  on = !!on;
  await rememberModeBounds();
  if (winState.strip) {
    if (on) return setStrip(false); // the thin bar to the mini player
    // the thin bar to the full window: the way back from the mini player
    winState.strip = false;
    winState.mini = true;
    await stripWindow(false);
  }
  if (!on && !winState.mini) {
    // Window was shrunk by hand into the mini layout: grow it back
    const b = await currentBounds();
    if (b.height < 300) await win.setSize(new LogicalSize(Math.max(b.width, DEFAULT_SIZE.width), DEFAULT_SIZE.height));
    return;
  }
  if (on === winState.mini) return;
  if (on) {
    const nb = await currentBounds();
    if (usableBounds(nb)) winState.normalBounds = nb;
    winState.mini = true;
    if (await win.isFullscreen()) await win.setFullscreen(false);
    if (await win.isMaximized()) await win.unmaximize();
    await win.setSize(sizeOf(winState.miniBounds, MINI_SIZE));
  } else {
    winState.mini = false;
    if (usableBounds(winState.normalBounds)) await setBounds(winState.normalBounds);
    else await win.setSize(new LogicalSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height));
  }
  setButtons(!winState.mini);
  await syncFrame();
  emitState();
  saveWindowState();
}

async function setAlwaysOnTop(on) {
  winState.alwaysOnTop = !!on;
  await win.setAlwaysOnTop(winState.alwaysOnTop);
  emitState();
  saveWindowState();
}

async function initWindow() {
  // The window starts hidden and is shown here, whatever happens before
  let saved = null;
  try {
    saved = await readJson('window.json');
    if (saved && saved.bounds && !usableBounds(saved.bounds)) saved.bounds = null; // e.g. saved while minimized
    if (saved && saved.normalBounds && !usableBounds(saved.normalBounds)) saved.normalBounds = null;
    if (saved && saved.bounds) {
      lastBounds = saved.bounds;
      await setBounds(saved.bounds);
    }
    if (saved) {
      // A window saved big while flagged mini (enlarged by hand) is a normal window
      winState.mini = !!saved.mini && !(saved.bounds && saved.bounds.height > MINI_MAX_HEIGHT);
      winState.normalBounds = saved.normalBounds || null;
      winState.miniBounds = miniOk(saved.miniBounds) ? saved.miniBounds : null;
      winState.stripBounds = stripOk(saved.stripBounds) ? saved.stripBounds : null;
      if (saved.strip) {
        winState.strip = true;
        winState.mini = false;
        await stripWindow(true);
        const sb = winState.stripBounds;
        await win.setSize(sizeOf(sb, STRIP_SIZE));
        if (sb && typeof sb.x === 'number' && (await onScreen({ ...sb, height: 40 }))) await win.setPosition(new LogicalPosition(sb.x, sb.y));
        setButtons(false);
      }
      if (saved.alwaysOnTop) {
        winState.alwaysOnTop = true;
        await win.setAlwaysOnTop(true);
      }
      if (winState.mini) {
        setButtons(false);
        // a mini player kept from before its title bar: that much taller
        const b = await currentBounds().catch(() => null);
        if (b && b.height < MINI_SIZE.height) await win.setSize(new LogicalSize(b.width, MINI_SIZE.height));
      }
      await syncFrame();
    }
  } catch {
    /* defaults */
  } finally {
    await win.show().catch(() => {});
    await win.unminimize().catch(() => {});
    await win.setFocus().catch(() => {});
    emitState();
  }
  win.onResized(() => {
    queueSave();
    leaveMiniIfBig();
  });
  win.onMoved(queueSave);
  // Saving must never keep the window from closing
  win.onCloseRequested(async () => {
    clearTimeout(saveTimer);
    await Promise.race([saveWindowState(), new Promise((r) => setTimeout(r, 800))]);
  });
}

// The app's own top bar (and the whole player in the mini layout, the Amiga desktop) moves the window
const NO_DRAG = 'button, input, select, textarea, a, label, [contenteditable], .no-drag, [role="slider"], canvas';
function initDragging() {
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.detail > 1) return;
    const t = e.target;
    if (!(t instanceof Element) || t.closest(NO_DRAG)) return;
    const compact = document.body.classList.contains('mini') || document.body.classList.contains('strip');
    // the Amiga mode's screen title bar and its empty desktop too (amiga.js)
    const bar = t.closest('.topbar') || t.closest('.win-bar') || t.closest('.am-screen-title') || (t.classList.contains('amiga') && t) || (compact && t.closest('.player'));
    if (bar) win.startDragging().catch(() => {});
  });
}

// Desktop window frame on Windows and Linux is the native one: drop the room the
// Electron build kept for its overlay buttons
function injectStyles() {
  const css = document.createElement('style');
  css.textContent = `
    .platform-win32 .topbar, .platform-linux .topbar { padding-right: 8px !important; }
    .platform-win32 .pl-now, .platform-linux .pl-now { padding-right: 0 !important; }
  `;
  document.head.appendChild(css);
}

// Links that would open a new window open in the system browser instead
function initLinks() {
  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element && e.target.closest('a[href]');
    if (a && /^https?:\/\//i.test(a.href) && (a.target === '_blank' || !a.href.startsWith(location.origin))) {
      e.preventDefault();
      openUrl(a.href).catch(() => {});
    }
  });
  // An empty window of the app's own (the Analyzer's views in a window of their own, see
  // vizPop in renderer.js) still opens here: main.rs lets only about:blank through
  const nativeOpen = window.open.bind(window);
  window.open = (url, ...rest) => {
    if (!url || url === 'about:blank') return nativeOpen('', ...rest);
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) openUrl(url).catch(() => {});
    return null;
  };
}

// Files dropped on the window arrive as native paths
const dropListeners = new Set();
getCurrentWebview()
  .onDragDropEvent((e) => {
    const p = e.payload;
    if (p.type === 'drop' && p.paths && p.paths.length) keepAccess(p.paths);
    for (const cb of dropListeners) cb(p.type, p.paths || []);
  })
  .catch(() => {});

// ---------------------------------------------------------------------------
// Google account (optional): sign-in in the system browser (OAuth for installed apps,
// PKCE, back to the loopback server), then the sync file in the app's hidden folder on
// the user's Google Drive (appDataFolder). The client id comes from the build
// (MODMELO_GOOGLE_CLIENT_ID / _SECRET); without it the feature is off.
// ---------------------------------------------------------------------------
/* global __GOOGLE_CLIENT_ID__, __GOOGLE_CLIENT_SECRET__ */
const G_ID = typeof __GOOGLE_CLIENT_ID__ === 'string' ? __GOOGLE_CLIENT_ID__ : '';
const G_SECRET = typeof __GOOGLE_CLIENT_SECRET__ === 'string' ? __GOOGLE_CLIENT_SECRET__ : '';
const G_SCOPES = 'openid email profile https://www.googleapis.com/auth/drive.appdata';
const G_FILE = 'modmelo-sync.json';
const G_ACCOUNT = 'google-account.json';

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomB64 = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

function jwtPayload(jwt) {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
  } catch {
    return {};
  }
}

const google = {
  configured: !!(G_ID && LOCAL),
  access: null, // { token, until }
  signInState: null,

  async account() {
    const a = await readJson(G_ACCOUNT);
    return a && a.refresh ? { email: a.email || '', name: a.name || '' } : null;
  },

  async tokenRequest(params) {
    const res = await tfetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: G_ID, ...(G_SECRET ? { client_secret: G_SECRET } : {}), ...params }).toString(),
      signal: AbortSignal.timeout(15000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error_description || data.error || `HTTP ${res.status}`);
      err.code = data.error;
      throw err;
    }
    return data;
  },

  // Opens the browser and waits (up to 5 minutes) for the user to come back
  async signIn() {
    if (!this.configured) throw new Error('not configured');
    const verifier = randomB64(48);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const state = randomB64(16);
    const redirect = `http://127.0.0.1:${LOCAL.port}/oauth/${LOCAL.token}`;
    this.signInState = state;
    const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: G_ID,
      redirect_uri: redirect,
      response_type: 'code',
      scope: G_SCOPES,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      access_type: 'offline',
      prompt: 'consent'
    })}`;
    await openUrl(url);
    const until = Date.now() + 5 * 60 * 1000;
    let result = null;
    while (!result) {
      if (this.signInState !== state) throw new Error('cancelled');
      if (Date.now() > until) throw new Error('timeout');
      await new Promise((r) => setTimeout(r, 500));
      result = await invoke('oauth_result', { state }).catch(() => null);
    }
    this.signInState = null;
    if (!result.code) throw new Error(result.error || 'cancelled');
    const tok = await this.tokenRequest({ grant_type: 'authorization_code', code: result.code, code_verifier: verifier, redirect_uri: redirect });
    if (!tok.refresh_token) throw new Error('no refresh token');
    const who = jwtPayload(tok.id_token || '');
    await writeJson(G_ACCOUNT, { refresh: tok.refresh_token, email: who.email || '', name: who.name || '' });
    this.access = { token: tok.access_token, until: Date.now() + (tok.expires_in - 60) * 1000 };
    return { email: who.email || '', name: who.name || '' };
  },

  cancelSignIn() {
    this.signInState = null;
  },

  async token() {
    if (this.access && Date.now() < this.access.until) return this.access.token;
    const a = await readJson(G_ACCOUNT);
    if (!a || !a.refresh) throw Object.assign(new Error('not signed in'), { code: 'signed_out' });
    try {
      const tok = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: a.refresh });
      this.access = { token: tok.access_token, until: Date.now() + (tok.expires_in - 60) * 1000 };
      return this.access.token;
    } catch (err) {
      // Access was revoked in the Google account: forget it
      if (err.code === 'invalid_grant') {
        await remove(join(await userDir(), G_ACCOUNT)).catch(() => {});
        err.code = 'signed_out';
      }
      throw err;
    }
  },

  async drive(url, init = {}) {
    const res = await tfetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(init.headers || {}) },
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error(`Google Drive: HTTP ${res.status}`);
    return res;
  },

  async fileId() {
    const q = encodeURIComponent(`name='${G_FILE}' and trashed=false`);
    const res = await this.drive(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`);
    const files = (await res.json()).files || [];
    return files.length ? files[0].id : null;
  },

  // The sync document on Drive, or null when there is none yet
  async read() {
    const id = await this.fileId();
    if (!id) return { id: null, doc: null };
    const res = await this.drive(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
    return { id, doc: await res.json().catch(() => null) };
  },

  async write(doc, id) {
    const body = JSON.stringify(doc);
    if (id) {
      await this.drive(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body
      });
      return id;
    }
    const boundary = `mm${randomB64(12)}`;
    const meta = JSON.stringify({ name: G_FILE, parents: ['appDataFolder'], mimeType: 'application/json' });
    const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
    const res = await this.drive('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipart
    });
    return (await res.json()).id;
  },

  // Deletes the synced copy from Drive (the data on this computer stays)
  async removeRemote() {
    const id = await this.fileId();
    if (id) await this.drive(`https://www.googleapis.com/drive/v3/files/${id}`, { method: 'DELETE' });
  },

  // Signs out on this computer and withdraws ModMelo's access to the account
  async signOut() {
    const a = await readJson(G_ACCOUNT);
    this.access = null;
    await remove(join(await userDir(), G_ACCOUNT)).catch(() => {});
    if (a && a.refresh) {
      await tfetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(a.refresh)}`, { method: 'POST' }).catch(() => {});
    }
  }
};

// ---------------------------------------------------------------------------
// window.api
// ---------------------------------------------------------------------------
// A menu of the system's own at the pointer: the mini player and the thin bar are too small
// for the page's menu. items: [{ label, check?: bool, run }] or 'sep'
async function nativeMenu(items) {
  const list = items.filter((it, i, a) => it !== 'sep' || (i > 0 && i < a.length - 1 && a[i - 1] !== 'sep'));
  const built = await Promise.all(
    list.map((it) =>
      it === 'sep'
        ? PredefinedMenuItem.new({ item: 'Separator' })
        : typeof it.check === 'boolean'
          ? CheckMenuItem.new({ text: it.label, checked: it.check, action: () => it.run() })
          : MenuItem.new({ text: it.label, action: () => it.run() })
    )
  );
  const menu = await Menu.new({ items: built });
  await menu.popup();
}

window.api = {
  nativeMenu,
  platform: PLATFORM,
  // MP3 radio through Media Source Extensions (playMp3Mse in renderer.js): WebView2 on Windows
  // starts an MP3 stream set as src very slowly. MODMELO_MSE in localStorage ('1'/'0') overrides,
  // for tests on the other systems.
  // A page's text from the web without CORS limits (the external plugins' list: extplugins.js)
  fetchText: (url) => ctx.fetchText(url),
  // a picture for a plugin (a cover, a radio's logo: extPlugins.smallCover)
  fetchBytes: async (url) => new Uint8Array(await (await httpGet(url, 'image/*,*/*')).arrayBuffer()),
  // formats of the external input plugins that are on: { ext: 'plugin:<id>' }, { ext: name }
  setPluginFormats: (map, names) => formats.setPluginFormats(map, names),
  mseMp3: (() => {
    const o = localStorage.getItem('MODMELO_MSE');
    return o === '1' ? true : o === '0' ? false : PLATFORM === 'win32';
  })(),
  // A window opened by window.open (vizPop in renderer.js): the page's close() leaves the
  // native window open, so it goes by its title
  closeView: (title) => invoke('close_view', { title }).catch(() => {}),
  // [x, y, width, height] in screen pixels of such a window, or null; showView shows it (opened
  // hidden), at bounds when they are still on a screen: false while it has not got its title
  viewBounds: (title) => invoke('view_bounds', { title }).catch(() => null),
  showView: (title, bounds, below = false) => invoke('show_view', { title, bounds: bounds || null, below }).catch(() => false),
  // …and keeps it on top of other windows; false while no window has that title (yet)
  setViewOnTop: (title, on) => invoke('set_view_on_top', { title, on: !!on }).catch(() => false),
  // …and always over the player's window (settings windows): false while it has not got its title
  setViewOwner: (title) => invoke('set_view_owner', { title }).catch(() => false),
  // …and over the whole of the screen it is on, or back (on: nothing = only asks); whether it is
  viewFullscreen: (title, on) => invoke('view_fullscreen', { title, on: typeof on === 'boolean' ? on : null }).catch(() => false),
  // The screens ({ w, h, here }) and a full screen to another of them (its index); without a
  // title of the player's own window
  screens: async (title) => (await invoke('screens', { title: title || null }).catch(() => [])).map(([w, h, here]) => ({ w, h, here: !!here })),
  fullscreenTo: (title, screen) => invoke('fullscreen_to', { title: title || null, screen }).catch(() => false),
  // …and is moved by its own bar (it has the player's kind of title bar on macOS)
  dragView: PLATFORM === 'darwin' ? (title) => invoke('drag_view', { title }).catch(() => {}) : null,
  openFiles: () => pick(false),
  openFolder: () => pick(true),
  scanPaths: async (paths) => (Array.isArray(paths) ? scanPaths(paths) : []),
  pathForFile: () => '',
  onFileDrop: (cb) => {
    dropListeners.add(cb);
    return () => dropListeners.delete(cb);
  },
  readMeta,
  readTags,
  fileSize: (path) => invoke('file_size', { path }),
  // Sync through a folder of the user's own (a NAS, Syncthing, Nextcloud…): see syncFolder in
  // renderer.js. dir: the folder's path
  syncFolder: {
    merge: syncMerge,
    same: syncSame,
    async pick() {
      const dir = await openDialog({ title: STR['dlg.syncFolder'] || 'Folder to sync with', directory: true, multiple: false });
      if (!dir || typeof dir !== 'string') return null;
      if (SANDBOXED && !(await invoke('keep_sync_folder', { path: dir }).catch(() => false))) throw new Error('no access');
      return { id: dir, name: dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir };
    },
    async list(dir) {
      return (await readDir(dir)).filter((e) => e.isFile && /^modmelo-sync-.*\.json$/i.test(e.name)).map((e) => e.name);
    },
    read: (dir, name) => readTextFile(join(dir, name)),
    // written beside it first, so a sync program never takes a half-written file
    async write(dir, name, text) {
      const tmp = join(dir, `${name}.tmp`);
      await writeTextFile(tmp, text);
      await rename(tmp, join(dir, name));
    },
    remove: (dir, name) => remove(join(dir, name))
  },
  google: {
    configured: google.configured,
    account: () => google.account(),
    signIn: () => google.signIn(),
    cancelSignIn: () => google.cancelSignIn(),
    signOut: () => google.signOut(),
    read: () => google.read(),
    write: (doc, id) => google.write(doc, id),
    removeRemote: () => google.removeRemote(),
    merge: syncMerge,
    same: syncSame
  },
  mediaUrl: (track) => (LOCAL ? localUrl('f', track.cdda ? { path: track.path, cdda: 1 } : { path: track.path }) : ''),
  resolveStream,
  tapUrl: LOCAL ? (id) => localUrl('t', { id }) : null,
  radioList: async () => radios.list(),
  radioInfo: (radioId, channelId) => radios.info(radioId, channelId || ''),
  archiveList: async () => archives.list(),
  formatGroups: formats.FORMAT_GROUPS,
  formatItem: formats.formatItem,
  archiveRating: (id, url, opts) => archives.rating(id, url, opts),
  archiveRandom: (id, n) => archives.random(id, n),
  archiveRatable: (id, url) => archives.ratable(id, url),
  archiveDetails: (id, url) => archives.details(id, url),
  archiveBrowse: (id, path, page) => archives.browse(id, path || '', Number(page) || 1),
  archiveSearch: (id, query, page, opts) => archives.search(id, query || '', Number(page) || 1, opts || {}),
  archiveGet,
  // Export (pattern view): ask where to save (starting in the Music folder), then write the
  // bytes; `type` = { name: 'FLAC', ext: 'flac' } for the file type filter
  saveDialog: async (name, type = { name: 'WAV', ext: 'wav' }) => {
    const dir = await audioDir().catch(() => '');
    const path = await saveDialog({ defaultPath: dir ? join(dir, name) : name, filters: [{ name: type.name, extensions: [type.ext] }] });
    return path || null;
  },
  writeBytes: (path, bytes) => writeFile(path, bytes),
  // A text file the user saves (a playlist to share): asks where (starting in Documents);
  // returns the path, or null when cancelled
  saveText: async (name, text) => {
    const dir = await documentDir().catch(() => '');
    const path = await saveDialog({ defaultPath: dir ? join(dir, name) : name, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!path) return null;
    await writeTextFile(path, text);
    return path;
  },
  // Export of several files (stems by instrument): ask for a folder (starting in Music) and
  // make `name` in it, "name (2)" when that exists; returns its path or null
  exportFolder: async (name) => {
    const start = await audioDir().catch(() => '');
    const base = await openDialog({ title: STR['dlg.exportFolder'], directory: true, multiple: false, defaultPath: start || undefined });
    if (!base || typeof base !== 'string') return null;
    let dir = join(base, name);
    for (let i = 2; await exists(dir).catch(() => false); i++) dir = join(base, `${name} (${i})`);
    await mkdir(dir, { recursive: true });
    return dir;
  },
  joinPath: (dir, name) => join(dir, name),
  // Instrument detection results per song: <user data>/analysis/<name>.bin
  analysisLoad: async (name) => {
    const f = join(await userDir(), 'analysis', `${name.replace(/[^\w-]/g, '_')}.bin`);
    if (!(await exists(f).catch(() => false))) return null;
    return readBytes(f).catch(() => null);
  },
  analysisSave: async (name, bytes) => {
    const dir = join(await userDir(), 'analysis');
    const f = join(dir, `${name.replace(/[^\w-]/g, '_')}.bin`);
    await mkdir(dir, { recursive: true }).catch(() => {});
    await writeFile(`${f}.part`, bytes);
    await rename(`${f}.part`, f);
    return true;
  },
  loadState: async () => {
    const s = await readJson('state.json');
    const dir = await userDir();
    return s && typeof s.dataDir === 'string' && s.dataDir && s.dataDir !== dir ? movedPaths(s, s.dataDir, dir) : s;
  },
  saveState: async (s) => {
    try {
      await writeJson('state.json', { ...s, dataDir: await userDir() });
      return true;
    } catch {
      return false;
    }
  },
  showItem: async (p) => {
    if (typeof p === 'string' && isAbs(p)) await revealItemInDir(p).catch(() => {});
  },
  openExternal: async (url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) await openUrl(url).catch(() => {});
  },
  // New versions (src-tauri/src/update.rs; the page's updater in renderer.js decides when)
  update: {
    kind: () => invoke('update_kind'),
    candidates: true, // can take release candidates (rc)
    check: (rc) => invoke('update_check', { rc: !!rc }),
    discard: () => invoke('update_discard'),
    download: async (onProgress, rc) => {
      const stop = await listen('update-progress', (e) => onProgress && onProgress(e.payload[0], e.payload[1]));
      try {
        return await invoke('update_download', { rc: !!rc });
      } finally {
        stop();
      }
    },
    apply: () => invoke('update_apply')
  },
  // Windows: the folder of all the data (src-tauri/src/datadir.rs); get: null elsewhere
  dataFolder: {
    get: () => invoke('data_folder').catch(() => null),
    pick: () => openDialog({ title: STR['dlg.dataFolder'], directory: true, multiple: false }),
    check: (dir) => invoke('data_folder_check', { dir }),
    set: (dir) => invoke('data_folder_set', { dir }) // the app starts again; false: nothing to change
  },
  appInfo: async () => ({ version: VERSION, electron: '', chrome: '', platform: PLATFORM, arch: '', userData: await userDir() }),
  companions,
  // Mac App Store build (sandboxed): access to the user's folders, and the import of the data
  // of the version from the website (whose folder the sandbox does not see by itself)
  sandboxed: SANDBOXED,
  // VST3 plug-ins (not in the App Store build: the sandbox does not load other code). The host
  // runs as a process of its own (src-tauri/src/vsthost); host() starts it once and gives
  // { port, token } of its WebSocket, stop() ends it. pick(title): a .vst3 the user chose, or null.
  // Used only for the output plugin that has the permission "vst" (vst.js, extOutput).
  vst: SANDBOXED
    ? null
    : {
        host: () => invoke('vst_host'),
        stop: () => invoke('vst_stop'),
        // Just right of the player's window, for a plug-in window opened for the first time:
        // points on macOS, device pixels on Windows (the page's own screenX is unreliable in WebKit)
        anchor: async () => {
          const f = await win.scaleFactor();
          const pos = await win.outerPosition();
          const size = await win.outerSize();
          const k = PLATFORM === 'darwin' ? 1 / f : 1;
          return { x: Math.round((pos.x + size.width) * k + 12), y: Math.round(pos.y * k) };
        },
        pick: async (title = 'VST3') => {
          if (PLATFORM === 'darwin') return invoke('vst_pick', { title });
          const p = await openDialog({
            title,
            multiple: false,
            // Linux keeps plug-ins as folders; Windows also has single-file ones (and the
            // library inside a bundle is a .vst3 file too)
            directory: PLATFORM === 'linux',
            filters: PLATFORM === 'linux' ? undefined : [{ name: 'VST3', extensions: ['vst3'] }]
          });
          return typeof p === 'string' ? p : null;
        }
      },
  accessState: (path) => (SANDBOXED ? invoke('access_state', { path }).catch(() => 'ok') : Promise.resolve('ok')),
  accessRoot: async (path) => accessRoot(path, await realHome()),
  // Asks for a folder (starting at `suggested`) and keeps access to it; its path or null
  allowFolder: async (suggested) => {
    const dir = await openDialog({ title: STR['dlg.allowFolder'], directory: true, multiple: false, defaultPath: suggested || undefined });
    if (!dir || typeof dir !== 'string') return null;
    await keepAccess([dir]);
    return dir;
  },
  // Step 1: the folder picked and read: { ok, dir, state, roots } (null: cancelled)
  importOldData: async () => {
    const home = await realHome();
    const dir = await openDialog({ title: STR['dlg.importData'], directory: true, multiple: false, defaultPath: join(home, 'Library/Application Support/ModMelo') });
    if (!dir || typeof dir !== 'string') return null;
    let state = null;
    try {
      state = JSON.parse(decodeText(await readBytes(join(dir, 'state.json'))));
    } catch {
      /* not the data folder */
    }
    if (!state || typeof state !== 'object' || !Array.isArray(state.playlist)) return { ok: false, error: 'no-data' };
    const roots = fromOldData(state, home);
    return { ok: true, dir, state, roots };
  },
  // Step 2 (after the user agreed): its state replaces this one's; the instrument analyses,
  // archive search indexes and the Google account come along. The page reloads after it.
  importOldDataCommit: async (dir, state) => {
    const target = await userDir();
    delete state.dataDir; // that folder's
    await writeJson('state.json', state);
    try {
      await writeFile(join(target, G_ACCOUNT), await readBytes(join(dir, G_ACCOUNT)));
    } catch {
      /* not signed in there */
    }
    for (const sub of ['analysis', 'archive-index']) {
      const names = await invoke('list_dir', { path: join(dir, sub) }).catch(() => []);
      if (!names.length) continue;
      await mkdir(join(target, sub), { recursive: true }).catch(() => {});
      for (const n of names) {
        try {
          await writeFile(join(target, sub, n), await readBytes(join(dir, sub, n)));
        } catch {
          /* skip */
        }
      }
    }
    return true;
  },
  setStrings: async (s) => {
    if (!s || typeof s !== 'object') return;
    for (const k of Object.keys(STR)) if (typeof s[k] === 'string' && s[k]) STR[k] = s[k];
  },
  setMini,
  setStrip,
  closeWindow: () => win.close(),
  minimizeWindow: () => win.minimize(),
  setAlwaysOnTop,
  toggleMaximize: async () => {
    if (!winState.mini && !winState.strip) await win.toggleMaximize();
  },
  // the window over the whole screen (a full-screen panel of the Visualizer: vizFull)
  setFullscreen: (on) => win.setFullscreen(!!on),
  isFullscreen: () => win.isFullscreen(),
  onWindowState: (cb) => {
    stateListeners.add(cb);
    cb(windowState());
    return () => stateListeners.delete(cb);
  }
};

const ready = () => {
  injectStyles();
  initDragging();
  initLinks();
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
else ready();
initWindow();
