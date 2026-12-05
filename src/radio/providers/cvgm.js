'use strict';
// CVGM.net — Computer, Video Game and demoscene Music radio — runs Demovibes.
//
// Read-only, anonymous endpoints (see ./demovibes-common.js):
//   GET https://www.cvgm.net/demovibes/xml/queue/      now playing, queue (= requests), history
//   GET https://www.cvgm.net/demovibes/xml/song/<id>/  platform/type/labels/rating of the current song (cached per id)
//   GET https://www.cvgm.net/demovibes/xml/online/     logged-in site users (not stream listeners)
// Stream list taken from https://www.cvgm.net/demovibes/xml/streams/ (verified 2026-12-01).
// The site is behind Cloudflare and caches /xml/queue/ for 15 s, so polling faster is pointless.
// When nobody has requested anything the queue is empty and the auto-DJ user "djrandom" picks songs
// (shows up as requestedBy: 'djrandom').

const { createInfo } = require('./demovibes-common');

const BASE = 'https://www.cvgm.net/demovibes';
const S = 'https://slacker.cvgm.net';

module.exports = {
  id: 'cvgm',
  name: 'CVGM.net',
  short: 'CVGM',
  homepage: 'https://www.cvgm.net/',
  logo: '',
  tagline: 'Computer, video game and demoscene music, played on request',
  hasRequests: true,
  channels: [
    {
      id: 'main',
      name: 'CVGM',
      streams: [
        { id: 'mp3-192', label: 'MP3 192 kbps', codec: 'MP3', bitrate: 192, url: `${S}/cvgm192` },
        { id: 'ogg-192', label: 'Ogg Vorbis 192 kbps', codec: 'OGG', bitrate: 192, url: `${S}/cvgm192.ogg` },
        { id: 'mp3-128', label: 'MP3 128 kbps', codec: 'MP3', bitrate: 128, url: `${S}/cvgm128` },
        { id: 'ogg-128', label: 'Ogg Vorbis 128 kbps', codec: 'OGG', bitrate: 128, url: `${S}/cvgm128.ogg` },
        { id: 'mp3-64', label: 'MP3 64 kbps', codec: 'MP3', bitrate: 64, url: `${S}/cvgm64` },
        { id: 'ogg-64', label: 'Ogg Vorbis 64 kbps', codec: 'OGG', bitrate: 64, url: `${S}/cvgm64.ogg` },
        // Epso's relay (UK, plain HTTP) as fallback
        { id: 'mp3-192-uk', label: 'MP3 192 kbps (relay UK, http)', codec: 'MP3', bitrate: 192, url: 'http://radio.chapter3-it.io/cvgm192' }
      ]
    }
  ],
  info: createInfo({ base: BASE })
};
