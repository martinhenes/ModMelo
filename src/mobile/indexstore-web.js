/*
  Android (WebView) storage for archive search indexes, the counterpart of
  the desktop store in src/tauri/tauri-api.js: the downloaded list is kept compressed in
  Cache Storage (a plain list is gzipped on the way in) and streamed back through
  DecompressionStream for each search, so it never sits in memory as text.

  createWebIndexStore({ download(url) -> Promise<Uint8Array>, caches }) -> { indexText(spec) }
*/
import { zipEntryRange } from '../archives/textindex.js';

const CACHE_NAME = 'modmelo-archive-index';
const DAY = 24 * 60 * 60 * 1000;

export function createWebIndexStore({ download, caches }) {
  const inflight = new Map();
  const keyOf = (spec) => `https://archive-index.modmelo.invalid/${encodeURIComponent(spec.key)}`;

  async function fetchIndex(spec) {
    let lastErr;
    for (const url of spec.urls) {
      try {
        let blob = new Blob([await download(url)]);
        if (spec.kind === 'plain') blob = await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
        return blob;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  // The stored copy, downloaded or refreshed when older than maxAgeDays
  // (an old copy is still used when the refresh fails)
  async function indexBlob(spec) {
    const key = keyOf(spec);
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(key);
    const at = hit ? Number(hit.headers.get('x-fetched-at')) || 0 : 0;
    if (hit && Date.now() - at < (spec.maxAgeDays || 7) * DAY) return hit.blob();
    if (!inflight.has(key)) {
      const job = (async () => {
        const blob = await fetchIndex(spec);
        await cache.put(key, new Response(blob, { headers: { 'x-fetched-at': String(Date.now()) } }));
        return blob;
      })();
      inflight.set(key, job);
      job.finally(() => inflight.delete(key)).catch(() => {});
    }
    try {
      return await inflight.get(key);
    } catch (err) {
      if (hit) return hit.blob();
      throw err;
    }
  }

  // Decoded text of the index, chunk by chunk
  async function* indexText(spec) {
    const blob = await indexBlob(spec);
    let stream;
    if (spec.kind === 'zip') {
      const range = async (s, e) => new Uint8Array(await blob.slice(s, e).arrayBuffer());
      const { start, end, method } = await zipEntryRange(range, blob.size);
      stream = blob.slice(start, end).stream();
      if (method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
    } else {
      stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
    }
    const decoder = new TextDecoder(spec.encoding || 'utf-8');
    const reader = stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        yield decoder.decode(value, { stream: true });
      }
      const last = decoder.decode();
      if (last) yield last;
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  return { indexText };
}
