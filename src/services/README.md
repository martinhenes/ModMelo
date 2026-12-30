# Service APIs

Each service or radio with an API of its own has one module in `providers/<id>.js`:

```js
module.exports = {
  id: 'scenesat',            // the same id as its radio and archive
  name: 'SceneSat',
  base: 'https://api.scenesat.com/v1',
  perMinute: 28,             // requests a minute, a little under what the service allows
  perMinuteKey: 58,          // the same with a key (optional)
  create(api) {              // the calls the player uses
    return { library: () => api.stored('library', maxAgeMs, load) };
  }
};
```

- `api.get(path, params)` reads JSON. It keeps to the limit, waits as `Retry-After` says after 429 and 503, and
  sends the service's key when there is one. A refused key is left out and the request repeated without it.
- `api.stored(name, maxAgeMs, load)` keeps a large list on the device. An old one is given at once and refreshed
  in the background.

Add the module to `PROVIDERS` in `index.js`. Radios and archives reach it as `ctx.services.get('<id>')`, so both
share one limit and one stored copy.

A key is optional and belongs to one service: `localStorage['modmelo.service.<id>.key']`, on that device only. It is
not a setting (settings sync between devices), and no key is ever built into the app. There is no field for it in
Settings yet.
