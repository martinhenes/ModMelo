'use strict';
// Nectarine Demoscene Radio (https://scenestream.net/) — runs Demovibes.
//
// Read-only, anonymous endpoints (see ./demovibes-common.js):
//   GET https://scenestream.net/demovibes/xml/queue/      now playing, queue (= requests), history
//   GET https://scenestream.net/demovibes/xml/song/<id>/  platform/type/rating of the current song (cached per id)
//   GET https://scenestream.net/demovibes/xml/online/     logged-in site users (not stream listeners)
// Stream list taken from https://scenestream.net/demovibes/xml/streams/ (verified 2026-12-13).
// The default is the US relay's HTTPS port (8443, not in that list; valid certificate, CORS *).
// Left out: https://nectarine.inversi0n.org/necta192.mp3 (FI) – its certificate does not
// cover that host name (seen 2026-12-13), so it cannot be played; http://necta.burn.net:8000
// and http://nectarine.shakeme.info:8000 (more plain-HTTP 192 kbps relays, not needed).
// Politeness: the site has had crawler/DDoS trouble; poll no more often than every ~10-15 s.

const { createInfo } = require('./demovibes-common');

const BASE = 'https://scenestream.net/demovibes';

module.exports = {
  id: 'nectarine',
  name: 'Nectarine Demoscene Radio',
  short: 'Nectarine',
  homepage: 'https://scenestream.net/',
  logo: '',
  tagline: 'Demoscene and computer music radio, played on request since 1999',
  hasRequests: true,
  channels: [
    {
      id: 'main',
      name: 'Nectarine',
      streams: [
        { id: 'mp3-192', label: 'MP3 192 kbps (relay US)', codec: 'MP3', bitrate: 192, url: 'https://nectarine.ers35.net:8443/necta192.mp3' },
        { id: 'ogg-128', label: 'Ogg Vorbis 128 kbps', codec: 'OGG', bitrate: 128, url: 'https://scenestream.io/necta128.ogg' },
        { id: 'opus-64', label: 'Opus 64 kbps', codec: 'OPUS', bitrate: 64, url: 'https://scenestream.io/opus' },
        { id: 'mp3-64', label: 'MP3 64 kbps', codec: 'MP3', bitrate: 64, url: 'https://scenestream.io/necta64.mp3' },
        { id: 'ogg-64', label: 'Ogg Vorbis 64 kbps', codec: 'OGG', bitrate: 64, url: 'https://scenestream.io/necta64.ogg' },
        { id: 'aac-48', label: 'AAC 48 kbps', codec: 'AAC', bitrate: 48, url: 'https://scenestream.io/necta48.aac' },
        // Plain-HTTP 192 kbps relays as fallbacks
        { id: 'mp3-192-us', label: 'MP3 192 kbps (relay US, http)', codec: 'MP3', bitrate: 192, url: 'http://nectarine.ers35.net:8000/necta192.mp3' },
        { id: 'mp3-192-de', label: 'MP3 192 kbps (relay DE, http)', codec: 'MP3', bitrate: 192, url: 'http://nectarine.from-de.com/necta192' },
        { id: 'mp3-192-no', label: 'MP3 192 kbps (relay NO, http)', codec: 'MP3', bitrate: 192, url: 'http://pmaster.no:9000/necta' }
      ]
    }
  ],
  info: createInfo({ base: BASE })
};
