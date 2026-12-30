# Radio provider contract

Each file in `src/radio/providers/<id>.js` is a CommonJS module (runs in the Electron main
process, Node 24: global `fetch`, no extra dependencies) exporting:

```js
module.exports = {
  id: 'nectarine',                       // stable id, [a-z0-9-]
  name: 'Nectarine Demoscene Radio',     // display name
  short: 'Nectarine',                    // short label for small UI
  homepage: 'https://scenestream.net/',
  logo: 'https://…/logo.png',            // optional square-ish image URL (https), else ''
  tagline: 'Demoscene and computer music since 2000', // short English description
  hasRequests: true,                     // the radio has a user request list/queue
  // One or more channels (most radios have one; Rainwave has several stations).
  channels: [
    {
      id: 'main', name: 'Nectarine',
      streams: [ { id: 'mp3-192', label: 'MP3 192 kbps', codec: 'MP3', bitrate: 192, url: 'https://…' } ]
    }
  ],
  // Read-only metadata for one channel. Must never throw for missing fields: return what is known.
  async info(ctx, channelId) {
    return {
      now: { title, artist, album, artwork, started, duration, listeners, requestedBy, url, extra },
      history:  [ { title, artist, album, started, duration, requestedBy } ],  // most recent first, max ~20
      upcoming: [ { title, artist, album, duration, requestedBy, eta } ],      // scheduled next songs, max ~20
      requests: [ { title, artist, requestedBy } ] | null,                     // user request queue; null = not available
      listeners,            // number | null
      live: { show, dj } | null,  // live DJ show, if the API tells
      serverTime            // unix seconds per the API clock if provided, else Date.now()/1000
    };
  }
};
```

* `started` / `eta` are unix seconds; `duration` seconds; unknown → `null`. Strings trimmed, HTML entities decoded.
* `ctx` provides `ctx.fetchJson(url)`, `ctx.fetchText(url)` and `ctx.postJson(url, body)` for APIs that take
  read-only queries as a JSON POST body (UA + 8 s timeout, throw on HTTP error).
* A documented API with a request limit has a module in `src/services` (`ctx.services.get(id)`), shared with the
  archive of the same service.
* Read-only: never call endpoints that vote, request songs, log in or need an API key/account.
* Prefer HTTPS stream URLs that Chromium plays directly (MP3/AAC/OGG Vorbis/Opus); list the best first.
