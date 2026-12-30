'use strict';
/*
  SceneSat API v1 (https://api.scenesat.com/, OpenAPI: /v1/openapi.json): read-only, no key
  needed. The recorded shows of SceneSat and its guest stations. What the radio plays now, its
  queue and history are not in this API: see src/radio/providers/scenesat.js.
*/
const LIST_MAX_AGE = 12 * 60 * 60 * 1000;
const MAX_PAGES = 200; // a cursor that never ends

module.exports = {
  id: 'scenesat',
  name: 'SceneSat',
  base: 'https://api.scenesat.com/v1',
  perMinute: 28, // the API allows 30 per IP address, shared by everything on it
  perMinuteKey: 58, // 60 with a key

  create(api) {
    async function all(path) {
      const out = [];
      let cursor = '';
      for (let i = 0; i < MAX_PAGES; i++) {
        const res = await api.get(path, { limit: 100, cursor });
        out.push(...res.data);
        cursor = res.pagination && res.pagination.nextCursor;
        if (!cursor) return out;
      }
      throw new Error('SceneSat: the list does not end');
    }

    return {
      // { channels: [{ id, title }], recordings: [{ id, channelId, title, host, description,
      //   startedAt, duration, url }] }: every published audio recording. The API has no search,
      // so the whole list (about 1 MB in 20 requests) is kept on the device.
      library: () => api.stored('library', LIST_MAX_AGE, async () => {
        const channels = await all('/channels');
        const recordings = await all('/recordings');
        return {
          channels: channels.map((c) => ({ id: c.id, title: c.title })),
          recordings: recordings.filter((r) => r.mediaUrl).map((r) => ({
            id: r.id,
            channelId: r.channelId,
            title: r.title,
            host: r.host || '',
            description: r.description || '',
            startedAt: r.startedAt || '',
            duration: r.durationSeconds || 0,
            url: r.mediaUrl
          }))
        };
      }),

      // The songs of a recording as they were on the air, in order; end: null when not known
      cues: async (id) => (await all(`/recordings/${id}/cuesheet`)).map((c) => ({
        start: c.offsetSeconds || 0,
        end: c.endSeconds,
        title: c.title || '',
        artist: c.artist || ''
      }))
    };
  }
};
