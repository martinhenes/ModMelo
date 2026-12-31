#!/usr/bin/env node
// Builds the external plugins (plugins/<id>) for the ModMelo website:
//   node scripts/build-plugins.mjs <out folder>     e.g. <sampl.cz clone>/modmelo/plugins
// For each plugin: <out>/<id>/plugin.js (its vendor library with the ES module exports taken
// out, then its main.js; one unminified file, which is also its source) and the licence file
// next to the vendor library. Then <out>/index.html: the list for people, by section, with the
// same list as JSON for the player (id="modmelo-plugins", read by extplugins.js).
// A plugin's "api" says the oldest ModMelo it works in (EXT_API_SINCE in src/renderer/extplugins.js,
// read here; the page shows it on the plugin's card). It must be MIN_API or more: up to 1.7.6
// the plugins did not run on Windows, and an older player would import them all the same.
// Shared plugins (sent on sampl.cz/modmelo/plugins/share/, approved there) are not built here:
// the service behind that page (sampl.cz: modmelo/plugins/upload/) serves this index.html with
// them added, their cards where each section has <!--shared:<type>--> (keep the card markup of
// cards() and its cardOf() in step) and their entries in the JSON.
// Each entry is signed (ECDSA P-256, SHA-256) with the key in scripts/plugins.key, which stays on
// the developer's computer (never on the server, never in git): the player has its public key
// (EXT_KEYS in extplugins.js) and imports only a plugin whose entry it can verify, so a changed
// list or plugin on the server is refused. What is signed: signedText() below, the same in the
// player (extplugins.js) and in the shared plugins' service (validate.js on sampl.cz), which
// signs the shared ones with a community key of its own.
// A plugin's permissions (plugin.json "permissions": track, video, fetch, ticker, vst; "network": the
// sites its page may connect to) are in the signed entry; the player enforces them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.argv[2];
if (!out) {
  console.error('usage: node scripts/build-plugins.mjs <out folder>');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const SECTIONS = [
  ['input', 'Input plugins', 'New players: more formats ModMelo can play.'],
  ['output', 'Output plugins', 'Sound processing and outputs.'],
  ['visualizer', 'Visualizers', 'Views of the music, each in a window of its own or over the whole screen.'],
  ['theme', 'Themes', 'The look of the whole player, one at a time.'],
  ['other', 'Other', 'Everything else.']
];
const MIN_API = 4;
const PERMISSIONS = ['track', 'video', 'fetch', 'ticker', 'vst'];
// what a plugin is allowed: in this order, one per line, so the player can check the same text
export function signedText(p) {
  return [
    'modmelo-plugin/1',
    p.id,
    p.version,
    p.type,
    String(p.api),
    p.sha256,
    [...(p.permissions || [])].sort().join(','),
    [...(p.network || [])].sort().join(','),
    p.layout || '',
    (p.formats || []).join(','),
    p.shared ? 'shared' : ''
  ].join('\n');
}
const keyFile = path.join(root, 'scripts/plugins.key');
if (!fs.existsSync(keyFile)) {
  console.error('scripts/plugins.key is missing: the list cannot be signed (the player would refuse every plugin)');
  process.exit(1);
}
const signKey = crypto.createPrivateKey(fs.readFileSync(keyFile));
const sign = (text) => crypto.sign('sha256', Buffer.from(text), { key: signKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
const apiSince = Object.fromEntries(
  [...(/const EXT_API_SINCE = \{([^}]*)\}/.exec(fs.readFileSync(path.join(root, 'src/renderer/extplugins.js'), 'utf8')) || [])[1].matchAll(/(\d+):\s*'([\d.]+)'/g)].map((m) => [Number(m[1]), m[2]])
);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const list = [];
const dir = path.join(root, 'plugins');
const drafts = [];
for (const id of fs.readdirSync(dir).sort()) {
  const metaFile = path.join(dir, id, 'plugin.json');
  if (!fs.existsSync(metaFile)) continue;
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (meta.id !== id) throw new Error(`${id}: id in plugin.json differs`);
  // "draft": true: not meant to be out yet, so neither signed nor listed
  if (meta.draft) {
    drafts.push(id);
    continue;
  }
  if (!(Number(meta.api) >= MIN_API)) throw new Error(`${id}: plugin.json needs "api": ${MIN_API} or more`);
  if (!apiSince[meta.api]) throw new Error(`${id}: api ${meta.api} is not in EXT_API_SINCE (src/renderer/extplugins.js)`);
  for (const x of meta.permissions || []) if (!PERMISSIONS.includes(x)) throw new Error(`${id}: unknown permission "${x}" (${PERMISSIONS.join(', ')})`);
  for (const h of meta.network || []) if (!/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) throw new Error(`${id}: "network" takes host names such as sampl.cz, not "${h}"`);
  if ((meta.permissions || meta.network) && meta.api < 6) throw new Error(`${id}: permissions need "api": 6`);
  if ((meta.permissions || []).includes('vst') && (meta.type !== 'output' || meta.api < 8)) throw new Error(`${id}: the permission "vst" is for a plugin of the type "output" and needs "api": 8`);
  const layouts = { theme: ['amiga', 'hifi'], visualizer: ['fullscreen'] }[meta.type] || [];
  if (meta.layout && !layouts.includes(meta.layout)) throw new Error(`${id}: unknown layout "${meta.layout}" for a ${meta.type}`);
  if (meta.layout === 'fullscreen' && meta.api < 7) throw new Error(`${id}: "layout": "fullscreen" needs "api": 7`);
  fs.mkdirSync(path.join(out, id), { recursive: true });
  let code = '';
  if (meta.vendor) {
    const lib = fs.readFileSync(path.join(dir, id, meta.vendor), 'utf8');
    code += lib.replace(/^export\s+(default\s+)?[^\n]*$/gm, '') + '\n';
    const lic = path.join(dir, id, path.dirname(meta.vendor), 'LICENSE');
    if (fs.existsSync(lic)) fs.copyFileSync(lic, path.join(out, id, 'LICENSE.txt'));
  }
  let body = fs.readFileSync(path.join(dir, id, meta.main || 'main.js'), 'utf8');
  // url("embed:file") in a theme: that file of the plugin's folder as a data: URL (a theme may
  // load nothing from elsewhere)
  body = body.replace(/url\(\s*["']?embed:([^"')]+)["']?\s*\)/g, (_, f) => {
    const ext = path.extname(f).slice(1).toLowerCase();
    const mime = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml' }[ext] || 'application/octet-stream';
    return `url("data:${mime};base64,${fs.readFileSync(path.join(dir, id, f)).toString('base64')}")`;
  });
  code += body;
  // other licence files of the plugin (a theme's font): next to it
  for (const f of fs.readdirSync(path.join(dir, id))) {
    if (/LICEN[CS]E/i.test(f) && f !== 'LICENSE' && fs.statSync(path.join(dir, id, f)).isFile()) fs.copyFileSync(path.join(dir, id, f), path.join(out, id, f));
  }
  const head = `/* ModMelo plugin "${meta.name}" ${meta.version} (${meta.license || 'see the files'}).\n   Built by scripts/build-plugins.mjs from plugins/${id} in the ModMelo source. */\n`;
  code = head + code;
  fs.writeFileSync(path.join(out, id, 'plugin.js'), code);
  const sha256 = crypto.createHash('sha256').update(code).digest('hex');
  // previews: plugin.json "screenshots": [{ "src": "shots/1.jpg", "full": "shots/full/1.jpg",
  // "alt": "…" }] (or plain paths), copied to <id>/shots/ (and <id>/shots/full/); the page shows
  // them one at a time, small; a click shows the full one
  const shots = [];
  for (const sh of meta.screenshots || []) {
    const s = typeof sh === 'string' ? { src: sh } : sh;
    const name = path.basename(s.src);
    fs.mkdirSync(path.join(out, id, 'shots'), { recursive: true });
    fs.copyFileSync(path.join(dir, id, s.src), path.join(out, id, 'shots', name));
    const shot = { src: `${id}/shots/${name}`, alt: s.alt || '' };
    if (s.full) {
      fs.mkdirSync(path.join(out, id, 'shots', 'full'), { recursive: true });
      fs.copyFileSync(path.join(dir, id, s.full), path.join(out, id, 'shots', 'full', path.basename(s.full)));
      shot.full = `${id}/shots/full/${path.basename(s.full)}`;
    }
    shots.push(shot);
  }
  const { vendor, main, screenshots, ...pub } = meta;
  // modmelo: the version of its API, for a player that does not know that API yet (its message)
  const entry = { ...pub, permissions: [...(meta.permissions || [])].sort(), network: [...(meta.network || [])].sort(), modmelo: apiSince[meta.api], src: `${id}/plugin.js`, sha256, size: Buffer.byteLength(code), ...(shots.length ? { screenshots: shots } : {}) };
  entry.signer = 'modmelo';
  entry.sig = sign(signedText(entry));
  list.push(entry);
  console.log(`${id} ${meta.version}  ${sha256}  ${Buffer.byteLength(code)} B`);
}

// what a plugin may do, in words (the player says the same in its list)
const PERM_WORDS = { track: 'see the song that plays', video: 'show a YouTube video', fetch: 'read web pages and feeds', ticker: 'run headlines in the top bar', vst: 'load the VST3 plug-ins of this computer and pass the sound through them' };
function permsText(p) {
  const may = (p.permissions || []).map((x) => PERM_WORDS[x]);
  if ((p.network || []).length) may.push(`connect to ${p.network.join(', ')}`);
  return may.length ? `May ${may.join(', ')}.` : 'No access to the internet or to the song that plays.';
}

// the first picture on the page loads at once, the others when they come into view
let firstShot = true;
const cards = (type) => {
  const items = list.filter((p) => p.type === type);
  if (!items.length) return '<p class="none">None yet.</p>';
  return items
    .map((p) => {
      const d = (p.description && (p.description.en || Object.values(p.description)[0])) || '';
      // one sentence of what it does (summary), the whole description behind More
      const sum = (p.summary && (p.summary.en || Object.values(p.summary)[0])) || '';
      const text = sum && sum !== d
        ? `<p class="desc"><span class="sum">${esc(sum)}</span><span class="full" hidden>${esc(d)}</span> <button type="button" class="more" aria-expanded="false">More</button></p>`
        : `<p class="desc">${esc(d)}</p>`;
      const links = [`<a href="${esc(p.src)}">plugin.js</a>`];
      if (fs.existsSync(path.join(out, p.id, 'LICENSE.txt'))) links.push(`<a href="${esc(p.id)}/LICENSE.txt">licence</a>`);
      if (p.homepage) links.push(`<a href="${esc(p.homepage)}">website</a>`);
      const shots = p.screenshots || [];
      const eager = firstShot && shots.length > 0;
      if (eager) firstShot = false;
      const gallery = shots.length
        ? `<div class="shots" aria-roledescription="carousel">${shots
            .map((s, i) => `<img src="${esc(s.src)}" data-full="${esc(s.full || s.src)}" alt="${esc(s.alt)}" title="${esc(s.alt)}" loading="${eager && !i ? 'eager' : 'lazy'}"${i ? '' : ' class="on"'} />`)
            .join('')}${shots.length > 1 ? `<div class="dots">${shots.map((s, i) => `<button type="button" aria-label="${esc(s.alt || `Picture ${i + 1}`)}"${i ? '' : ' class="on"'}></button>`).join('')}</div>` : ''}</div>`
        : '';
      return `<article class="plugin${gallery ? ' has-shots' : ''}" id="${esc(p.id)}">${gallery}<div class="info"><h3>${esc(p.name)} <span>${esc(p.version)}</span></h3>${text}<p class="needs">Needs ModMelo ${esc(p.modmelo)} or newer</p><p class="perms">${esc(permsText(p))}</p><p class="meta">${esc(p.author || '')}${p.license ? ` · ${esc(p.license)}` : ''} · ${links.join(' · ')}</p></div></article>`;
    })
    .join('\n');
};

const json = JSON.stringify({ version: 1, plugins: list }, null, 2).replace(/</g, '\\u003c');
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ModMelo plugins: visualizers, themes and more formats</title>
<meta name="description" content="Free plugins for the ModMelo music player: visualizers, themes such as Amiga Workbench and C64, and players for more tracker formats such as Renoise." />
<link rel="canonical" href="https://sampl.cz/modmelo/plugins/" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="ModMelo" />
<meta property="og:title" content="ModMelo plugins: visualizers, themes and more formats" />
<meta property="og:description" content="Free plugins for the ModMelo music player: visualizers, themes such as Amiga Workbench and C64, and players for more tracker formats such as Renoise." />
<meta property="og:url" content="https://sampl.cz/modmelo/plugins/" />
<meta property="og:image" content="https://sampl.cz/modmelo/assets/screens/og.jpg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="ModMelo, a retro music player for tracker modules, SID and chiptunes" />
<meta name="twitter:card" content="summary_large_image" />
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "ModMelo",
      "item": "https://sampl.cz/modmelo/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Plugins",
      "item": "https://sampl.cz/modmelo/plugins/"
    }
  ]
}
</script>
<link rel="icon" type="image/svg+xml" href="../assets/logo.svg" />
<style>
  :root { color-scheme: dark; --bg: #0b0b10; --panel: #14141c; --line: #262634; --text: #ececf2; --muted: #9a9aae; --accent: #2dd4bf; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 820px; margin: 0 auto; padding: 48px 20px 80px; }
  a { color: var(--accent); }
  h1 { font-size: 30px; margin: 0 0 6px; }
  .lead { color: var(--muted); margin: 0 0 30px; }
  h2 { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); margin: 34px 0 4px; }
  .hint { color: var(--muted); font-size: 13.5px; margin: 0 0 12px; }
  .perms { color: var(--muted); font-size: 12.5px; margin: 2px 0 0; }
  .plugin { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 18px; margin-bottom: 10px; }
  .plugin h3 { margin: 0 0 4px; font-size: 17px; }
  .plugin h3 span { color: var(--muted); font-size: 12.5px; font-weight: 500; font-family: ui-monospace, Menlo, monospace; }
  .plugin p { margin: 0; }
  .plugin .meta { color: var(--muted); font-size: 12.5px; margin-top: 8px; }
  .plugin .needs { color: var(--accent); font-size: 12.5px; margin-top: 8px; }
  .plugin .more { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; }
  .plugin .more:hover { text-decoration: underline; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; border-bottom: 1px solid var(--line); margin: 0 0 22px; }
  .tabs a { padding: 9px 14px; color: var(--muted); text-decoration: none; font-weight: 600; font-size: 14.5px; border-bottom: 2px solid transparent; margin-bottom: -1px; }
  .tabs a:hover { color: var(--text); }
  .tabs a.on { color: var(--text); border-bottom-color: var(--accent); }
  .tabs a span { font: 500 12px ui-monospace, Menlo, monospace; color: var(--muted); margin-left: 3px; }
  .sec h2 { display: none; }
  .js .sec { display: none; }
  .js .sec.on { display: block; }
  .plugin.has-shots { display: flex; gap: 18px; align-items: flex-start; }
  .plugin .info { flex: 1; min-width: 0; }
  .shots { position: relative; flex: none; width: 50%; aspect-ratio: 16 / 9; border-radius: 8px; overflow: hidden; background: #07070b; cursor: zoom-in; }
  .shots img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; opacity: 0; transition: opacity .6s ease; }
  @media (max-width: 600px) { .plugin.has-shots { display: block; } .shots { width: 100%; margin-bottom: 12px; } }
  .lightbox { position: fixed; inset: 0; z-index: 10; display: flex; align-items: center; justify-content: center; background: rgba(4, 4, 8, .92); cursor: zoom-out; }
  .lightbox[hidden] { display: none; }
  .lightbox img { max-width: 96vw; max-height: 90vh; border-radius: 10px; box-shadow: 0 20px 60px rgba(0, 0, 0, .6); }
  .lightbox p { position: absolute; left: 0; right: 0; bottom: 18px; margin: 0; text-align: center; color: var(--muted); font-size: 14px; }
  .lightbox button { position: absolute; top: 50%; width: 46px; height: 46px; margin-top: -23px; border: 0; border-radius: 50%; background: rgba(255, 255, 255, .1); color: #fff; font-size: 26px; line-height: 1; cursor: pointer; }
  .lightbox button:hover { background: rgba(255, 255, 255, .2); }
  .lightbox .prev { left: 18px; }
  .lightbox .next { right: 18px; }
  .shots img.on { opacity: 1; }
  .dots { position: absolute; left: 0; right: 0; bottom: 8px; display: flex; justify-content: center; gap: 7px; }
  .dots button { width: 8px; height: 8px; padding: 0; border: 0; border-radius: 50%; background: rgba(255, 255, 255, .35); cursor: pointer; transition: background .2s, transform .2s; }
  .dots button.on { background: var(--accent); transform: scale(1.25); }
  .plugin .tag-shared { font: 600 10.5px/1 Inter, system-ui, sans-serif; font-style: normal; letter-spacing: .05em; text-transform: uppercase; color: var(--accent); border: 1px solid rgba(45, 212, 191, .35); border-radius: 5px; padding: 2px 6px; vertical-align: 2px; }
  .share { margin-top: 34px; padding-top: 18px; border-top: 1px solid var(--line); color: var(--muted); font-size: 14px; }
  .none { color: var(--muted); font-size: 13.5px; border: 1px dashed var(--line); border-radius: 10px; padding: 10px 14px; }
</style>
</head>
<body>
<main>
<h1>ModMelo plugins</h1>
<p class="lead">External plugins for <a href="../">ModMelo</a>. In the player: <b>Plugins → External plugins</b>, then <b>Import</b>. Each plugin runs in a window of its own, apart from the rest of the player. Make your own: <a href="develop.html">Plugin development</a>, and <a href="share/">share it</a> here.</p>
<nav class="tabs" role="tablist">${SECTIONS.map(([type, title]) => {
  const n = list.filter((p) => p.type === type).length;
  return `<a href="#${type}" role="tab" data-tab="${type}">${esc(title)}${n ? ` <span>${n}</span>` : ''}</a>`;
}).join('')}</nav>
${SECTIONS.map(([type, title, hint]) => `<section class="sec" id="${type}" role="tabpanel"><h2>${esc(title)}</h2>\n<p class="hint">${esc(hint)}</p>\n${cards(type)}<!--shared:${type}--></section>`).join('\n')}
<p class="share">Made a plugin? <a href="share/">Share it</a>: once it has been looked at, it is listed here and in the player, marked <b>shared</b>.</p>
</main>
<script>
  // the kinds of plugins as tabs (the address keeps the one shown: #visualizer); without
  // JavaScript all of them are shown one below the other
  {
    document.documentElement.classList.add('js');
    const tabs = [...document.querySelectorAll('.tabs a')];
    const secs = [...document.querySelectorAll('.sec')];
    const first = (tabs.find((a) => a.querySelector('span')) || tabs[0]).dataset.tab;
    const pick = () => {
      const want = location.hash.slice(1);
      const tab = tabs.some((a) => a.dataset.tab === want) ? want : first;
      tabs.forEach((a) => { a.classList.toggle('on', a.dataset.tab === tab); a.setAttribute('aria-selected', a.dataset.tab === tab); });
      secs.forEach((s) => s.classList.toggle('on', s.id === tab));
    };
    tabs.forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); history.replaceState(null, '', '#' + a.dataset.tab); pick(); }));
    window.addEventListener('hashchange', pick);
    pick();
  }
  // More: the whole description instead of its one sentence; Less: back
  for (const b of document.querySelectorAll('.plugin .more')) {
    b.addEventListener('click', () => {
      const p = b.closest('.desc');
      const open = b.getAttribute('aria-expanded') !== 'true';
      p.querySelector('.sum').hidden = open;
      p.querySelector('.full').hidden = !open;
      b.setAttribute('aria-expanded', String(open));
      b.textContent = open ? 'Less' : 'More';
    });
  }
  // each plugin's pictures, one at a time: the next every few seconds, a dot shows that one
  for (const box of document.querySelectorAll('.shots')) {
    const imgs = [...box.querySelectorAll('img')];
    const dots = [...box.querySelectorAll('.dots button')];
    if (imgs.length < 2) continue;
    let at = 0, timer = 0;
    const show = (i) => {
      at = (i + imgs.length) % imgs.length;
      imgs.forEach((im, k) => im.classList.toggle('on', k === at));
      dots.forEach((d, k) => d.classList.toggle('on', k === at));
    };
    const run = () => { clearInterval(timer); timer = setInterval(() => show(at + 1), 4000); };
    dots.forEach((d, k) => d.addEventListener('click', (e) => { e.stopPropagation(); show(k); run(); }));
    box.addEventListener('mouseenter', () => clearInterval(timer));
    box.addEventListener('mouseleave', run);
    run();
  }
</script>
<div class="lightbox" hidden><button type="button" class="prev" aria-label="Previous">‹</button><img alt="" /><button type="button" class="next" aria-label="Next">›</button><p></p></div>
<script>
  // a click on a preview: the picture in its full size over the page; arrows (or the keys) go
  // through the plugin's pictures, a click beside them or Esc closes it
  {
    const box = document.querySelector('.lightbox');
    const big = box.querySelector('img');
    const cap = box.querySelector('p');
    let imgs = [], at = 0;
    const show = (i) => {
      at = (i + imgs.length) % imgs.length;
      big.src = imgs[at].dataset.full;
      big.alt = cap.textContent = imgs[at].alt;
    };
    const close = () => { box.hidden = true; big.removeAttribute('src'); };
    for (const shots of document.querySelectorAll('.shots')) {
      shots.addEventListener('click', () => {
        imgs = [...shots.querySelectorAll('img')];
        show(Math.max(0, imgs.findIndex((im) => im.classList.contains('on'))));
        box.querySelectorAll('button').forEach((b) => (b.hidden = imgs.length < 2));
        box.hidden = false;
      });
    }
    box.addEventListener('click', (e) => {
      if (e.target.closest('.prev')) show(at - 1);
      else if (e.target.closest('.next')) show(at + 1);
      else if (e.target !== big) close();
    });
    big.addEventListener('click', close);
    document.addEventListener('keydown', (e) => {
      if (box.hidden) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft') show(at - 1);
      else if (e.key === 'ArrowRight') show(at + 1);
    });
  }
</script>
<script type="application/json" id="modmelo-plugins">
${json}
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log(`index.html: ${list.length} plugin(s)`);
if (drafts.length) console.log(`left out, "draft": true: ${drafts.join(', ')}`);

// The page for plugin developers (docs/plugin-dev/develop.html) and its examples: each example's
// folder next to the page and as a .zip, and the text of its files in the page where an
// "include" comment names one
{
  const dev = path.join(root, 'docs', 'plugin-dev');
  const exDir = path.join(dev, 'examples');
  const outEx = path.join(out, 'examples');
  fs.mkdirSync(outEx, { recursive: true });
  for (const ex of fs.readdirSync(exDir)) {
    const src = path.join(exDir, ex);
    if (!fs.statSync(src).isDirectory()) continue;
    fs.cpSync(src, path.join(outEx, ex), { recursive: true });
    const zip = path.join(outEx, `${ex}.zip`);
    fs.rmSync(zip, { force: true });
    // the folder itself in the archive, so it unpacks as one folder (-X: without the extra file
    // attributes of the system)
    execFileSync('zip', ['-qrX', zip, ex], { cwd: exDir });
  }
  // between <!--include:file--> and <!--/include-->: that file's text, so the page shows the
  // code as the examples have it now; the source page gets it too (it shows the code by itself)
  const pageFile = path.join(dev, 'develop.html');
  const before = fs.readFileSync(pageFile, 'utf8');
  const page = before.replace(/<!--include:([^>]+?)-->[\s\S]*?<!--\/include-->/g, (_, f) =>
    `<!--include:${f}-->${esc(fs.readFileSync(path.join(dev, f.trim()), 'utf8').replace(/\n$/, ''))}<!--/include-->`
  );
  if (page !== before) fs.writeFileSync(pageFile, page);
  fs.writeFileSync(path.join(out, 'develop.html'), page);
  console.log('develop.html and the examples');
}
