// Copies the song list of The OPL Archive (opl.wafflenet.com) into
// src/archives/providers/oplindex.json. The web version cannot read the site's page
// (no cross-origin access), so it lists the archive from this copy; rerun after a new
// release of the archive: node scripts/opl-index.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { parsePage } = require(path.join(root, 'src/archives/providers/opl.js'));

const res = await fetch('https://opl.wafflenet.com/', { headers: { 'User-Agent': 'ModMelo (opl-index script)' } });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const artists = parsePage(await res.text());
const songs = artists.reduce((n, a) => n + a.songs.length, 0);
if (songs < 1000) throw new Error(`only ${songs} songs found: has the page changed?`);

const out = path.join(root, 'src/archives/providers/oplindex.json');
const lines = artists.map((a) => '  ' + JSON.stringify([a.name, a.alias, a.songs]));
fs.writeFileSync(out, `{"source":"https://opl.wafflenet.com/","copied":"${new Date().toISOString().slice(0, 10)}","artists":[\n${lines.join(',\n')}\n]}\n`);
console.log(`${path.relative(root, out)}: ${artists.length} artists, ${songs} songs`);
