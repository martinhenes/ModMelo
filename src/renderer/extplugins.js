'use strict';

/*
  External plugins (Plugins → External plugins).

  The list comes from a page on sampl.cz (EXT_INDEX; MODMELO_PLUGINS_URL in sessionStorage
  points elsewhere, for tests, until the player quits). The page is meant for people too: the plugins are listed on it
  by section, and the same list is in it as JSON for the player:

    <script type="application/json" id="modmelo-plugins">
      { "plugins": [ { "id": "audiomotion", "name": "audioMotion", "type": "visualizer",
        "version": "1.0.0", "author": "…", "license": "AGPL-3.0-or-later", "homepage": "…",
        "description": { "en": "…", "cs": "…" }, "src": "audiomotion/plugin.js",
        "sha256": "<hex of the file>" } ] }
    </script>

  type: input (new players) | output (sound or output) | visualizer | theme | other.
  A theme is CSS only (no code, no iframe): it styles the player itself (applyTheme), one at a
  time; anything in it that would load from elsewhere (@import, url() other than data:) is cut.
  Import downloads the plugin's file, checks it against sha256 and keeps it (localStorage); the
  plugin's record (version, on/off, its settings) is in state.settings.extPlugins.

  A plugin runs in a window of its own (on Android, which has no second window: over the
  player), or a visualizer in a panel of the Visualizer screen (syncPanels), inside an iframe with sandbox="allow-scripts": a page of no origin, which can
  reach neither the player nor window.api. It talks to the player by postMessage only. A
  visualizer gets the sound that plays as PCM over a MessagePort straight from an audio
  worklet (capture.worklet.js), plays it into an AudioContext of its own and analyses it there
  (host.audio: { context, source }); nothing of it reaches the speakers.
  Its settings have a window of their own as well, opened by the gear in the list or in the
  visualizer's window.

  The plugin's side (the runtime, ext-boot.js):
    ModMelo.register({
      defaults: { … },                 // its settings when nothing was set yet
      view(host) { … },                // the visualizer's window
      settings(host) { … } | [fields]  // the settings window: own UI, or fields for host.ui.form
    })
    host: { id, mode ('view' | 'settings'), lang, theme { accent, bg, text, … }, root,
      settings (a copy), set(patch), onSettings(fn) -> off, openSettings(), audio, t({ en, cs, … }),
      ui.form(root, fields) }
    fields: { key, type: 'select' | 'toggle' | 'range' | 'color' | 'heading', label, hint,
      options: [{ value, label }], min, max, step, show(settings) -> bool, apply(value) -> patch }
*/
const EXT_INDEX = 'https://sampl.cz/modmelo/plugins/index.html';
const EXT_DEV_GUIDE = 'https://sampl.cz/modmelo/plugins/develop.html';
// Where a developer shares a plugin: approved there, it joins the list marked "shared"
const EXT_SHARE = 'https://sampl.cz/modmelo/plugins/share/';
const EXT_TYPES = ['input', 'output', 'visualizer', 'theme', 'other'];
// The plugin API, and the ModMelo that brought each level: a plugin's "api" says the oldest
// ModMelo it works in. 1: the first plugins; 2: themes with "layout": "hifi" (hifi.js); 3: the
// voices of chip music for visualizers (host.onVoices, syncVoices); 4: plugins on Windows (the
// runtime was blocked there up to 1.7.6); 5: the voices of tracker modules too (kind 'mod',
// modVoices in renderer.js); 6: the song that plays (host.onTrack, syncTrack), a video from
// YouTube over the plugin's view (host.video, the page of sampl.cz/modmelo/yt), and plugins of
// the type "other" running in the background (run(host)) with host.fetch (a text from the web,
// fetched by the player) and host.ticker (headlines running in the top bar, extTicker); 7: the song's
// picture and the time in it (track.cover, track.position), and visualizers only for the full screen ("layout": "fullscreen"). A release that
// changes something a plugin relies on,
// a fix included, adds a level here. A plugin of a newer API stays on the list but is not
// imported (ext.needs). scripts/build-plugins.mjs reads this table: the plugin page shows the
// version, and the list gives it with each plugin ("modmelo"), for a player that does not know
// that API level yet.
const EXT_API_SINCE = { 1: '1.7.4', 2: '1.7.5', 3: '1.7.6', 4: '1.7.7', 5: '1.7.8', 6: '1.8.2', 7: '1.9.1', 8: '1.9.2' };
const EXT_API = 8;
// The keys a plugin's entry on the list is signed with (ECDSA P-256, SHA-256; the public half,
// raw): ModMelo's own, whose private half stays on the developer's computer
// (scripts/plugins.key, used by scripts/build-plugins.mjs), and the community key of the shared
// plugins' service on sampl.cz, for the plugins it lists marked "shared". The player imports and
// updates only a plugin whose entry it can verify, so a list or a plugin changed on the server is
// refused. What is signed: extSignedText (the same in build-plugins.mjs and the service).
const EXT_KEYS = {
  modmelo: 'BDZKfcpb0UR4oCUmtEyDSQyDHwpoIevGb0s0L3C1U0+ezHOrr5yw506ISsN3hGvzF1He7nq+NcdlPgvEWI3z3KY=',
  community: 'BANaSS7fRAw1ye4c9sKOoDhoOFVgJwSSWti1KKnnuYx58xWu8dVkmTVDu6mxAzdU+XowG5N8Vs6cunLkq1m2BcM='
};
// What a plugin may ask for (plugin.json "permissions"); "network" lists the sites its page may
// connect to. A plugin gets none of it unless it asked, and its page gets a CSP that lets it
// connect only to those sites (srcdoc)
// ("vst": only an output plugin, extOutput)
const EXT_PERMISSIONS = ['track', 'video', 'fetch', 'ticker', 'vst'];
const extHosts = (v) => (Array.isArray(v) ? v.map((h) => String(h).toLowerCase()).filter((h) => /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) : []).sort();
const extPerms = (v) => (Array.isArray(v) ? v.map(String).filter((x) => EXT_PERMISSIONS.includes(x)) : []).sort();
// A layout of its own: of a theme, built into the player (amiga.js, hifi.js); of a visualizer,
// "fullscreen": it shows only over the whole screen (openFull)
const extLayout = (p) => ((p.type === 'visualizer' ? ['fullscreen'] : ['amiga', 'hifi']).includes(p.layout) ? p.layout : '');
function extSignedText(p) {
  return [
    'modmelo-plugin/1',
    p.id,
    p.version,
    p.type,
    String(p.api),
    p.sha256,
    extPerms(p.permissions).join(','),
    extHosts(p.network).join(','),
    p.layout || '',
    (p.formats || []).join(','),
    p.shared ? 'shared' : ''
  ].join('\n');
}
// The page with YouTube's player that a plugin's video plays in (host.video): YouTube plays an
// embedded video only in a page with an address of its own, which neither the player's window
// nor a plugin's sandboxed page has (and the sandbox would go on to any frame inside it). So the
// player puts this page over the plugin's frame itself and passes the plugin's commands on.
const EXT_VIDEO_PAGE = 'https://sampl.cz/modmelo/yt/embed.html';
const EXT_VIDEO_ORIGIN = new URL(EXT_VIDEO_PAGE).origin;
// An address of this computer or of its network: never fetched for a plugin (host.fetch)
function extPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || /\.(localhost|local|internal|lan|home|arpa)$/.test(h) || (!h.includes('.') && !h.includes(':'))) return true;
  if (/^(127|10|0)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return true;
  if (h.includes(':') && (h === '::1' || h === '::' || /^(fc|fd|fe8|fe9|fea|feb)/.test(h) || /^::ffff:/.test(h))) return true;
  return false;
}

// Headlines from a plugin (host.ticker), running in the top bar, and over a full-screen
// visualization at the top of the screen (vizFull calls place). One plugin's at a time.
const extTicker = {
  owner: '',
  items: [],
  speed: 60,
  top: 0, // the space over them over a full-screen visualization, px
  look: null, // over a full-screen visualization as a scroller of a demo (demoscroll.js)
  el: null,
  bind() {
    if (this.el) return this.el;
    this.el = document.getElementById('extTicker');
    if (!this.el) return null;
    this.el.addEventListener('click', (e) => {
      const it = e.target.closest('[data-url]');
      if (it) extOpenUrl(it.dataset.url);
    });
    window.addEventListener('resize', () => this.measure());
    return this.el;
  },
  set(id, items, o = {}) {
    const clean = (Array.isArray(items) ? items : [])
      .slice(0, 200)
      .map((x) => ({
        text: String((x && x.text) || '').replace(/\s+/g, ' ').trim().slice(0, 300),
        source: String((x && x.source) || '').trim().slice(0, 40),
        url: x && /^https?:\/\//i.test(String(x.url || '')) ? String(x.url).slice(0, 2000) : ''
      }))
      .filter((x) => x.text);
    if (!clean.length) return this.drop(id);
    const same = this.owner === id && JSON.stringify(clean) === JSON.stringify(this.items);
    this.owner = id;
    this.items = clean;
    this.speed = Math.min(300, Math.max(15, Number(o.speed) || 60));
    this.top = Math.min(300, Math.max(0, Number(o.top) || 0));
    this.look = demoScroll.clean(o.full);
    if (same) this.place(); // another look only: it goes on running
    else this.render();
  },
  // a plugin with headlines is on (also before its first ones come)
  on() {
    return this.items.length > 0 || Object.values(extPlugins.wins).some((p) => p.mode === 'background' && extPlugins.may(p.id, 'ticker'));
  },
  // the plugin with the headlines (its settings are in the menu of the full screen)
  plugin() {
    const p = this.owner ? null : Object.values(extPlugins.wins).find((x) => x.mode === 'background' && extPlugins.may(x.id, 'ticker'));
    return this.owner || (p ? p.id : '');
  },
  // the scroller of a demo in the ticker's element, while it is wanted there
  scroll(el, on) {
    if (!on || !this.look) {
      if (el.demo) el.demo.stop();
      el.demo = null;
      return;
    }
    el.demo ||= demoScroll.start(el);
    el.demo.set(this.items, this.look);
  },
  drop(id) {
    if (this.owner !== id) return;
    this.owner = '';
    this.items = [];
    this.render();
  },
  render() {
    const el = this.bind();
    if (!el) return;
    const row = this.items
      .map((x) => `<span class="tk-item"${x.url ? ` data-url="${esc(x.url)}" title="${esc(x.url)}"` : ''}>${x.source ? `<span class="tk-src">${esc(x.source)}</span>` : ''}<span class="tk-text">${esc(x.text)}</span></span>`)
      .join('');
    // twice, so the end runs straight into the start
    el.querySelector('.tk-track').innerHTML = `<span class="tk-copy">${row}</span><span class="tk-copy" aria-hidden="true">${row}</span>`;
    this.place();
  },
  measure(el = this.el) {
    if (!el || !this.items.length) return;
    el.ownerDocument.defaultView.requestAnimationFrame(() => {
      const copy = el.querySelector('.tk-copy');
      const w = copy ? copy.offsetWidth : 0;
      el.style.setProperty('--tk-w', `${w}px`);
      el.style.setProperty('--tk-dur', `${Math.max(8, w / this.speed)}s`);
    });
  },
  // in the top bar, or at the top of the screen over a full-screen visualization (moved, so a
  // theme's glass on the top bar does not hold it inside)
  place() {
    const el = this.bind();
    if (!el) return;
    const full = typeof vizFull !== 'undefined' && !!vizFull.el;
    // over a full-screen visualization only when wanted (settings.vizTicker)
    const show = this.items.length > 0 && !(full && state.settings.vizTicker === false);
    el.classList.toggle('hidden', !show);
    document.body.classList.toggle('has-ticker', show);
    el.classList.toggle('full', full);
    this.margin(document);
    if (full && el.parentNode !== document.body) document.body.appendChild(el);
    else if (!full) {
      const title = document.getElementById('viewTitle');
      if (title && el.previousElementSibling !== title) title.after(el);
    }
    this.scroll(el, full && show);
    this.measure();
    if (typeof orbit !== 'undefined') orbit.layout();
    if (typeof vizClock !== 'undefined') vizClock.place(); // under the headlines
    if (typeof vizWins !== 'undefined') for (const f of vizWins) if (f.el) this.window(f.doc);
  },
  // the space over the headlines in full screen; at most half of a low window
  margin(doc) {
    doc.body.style.setProperty('--tk-top', `min(${this.top}px, 50vh)`);
  },
  // the same over the full screen of a window of its own (vizWin): a copy of it
  window(doc) {
    const src = this.bind();
    let el = doc.querySelector('.ext-ticker');
    const show = !!src && this.items.length > 0 && state.settings.vizTicker !== false;
    doc.body.classList.toggle('has-ticker', show);
    this.margin(doc);
    if (!show) {
      if (el) {
        this.scroll(el, false);
        el.remove();
      }
      return;
    }
    const track = src.querySelector('.tk-track').innerHTML;
    if (el && el.srcTrack === track) {
      this.scroll(el, true); // goes on running
      return this.measure(el);
    }
    if (el) {
      this.scroll(el, false);
      el.remove();
    }
    el = doc.importNode(src, true);
    for (const c of el.querySelectorAll('.tk-demo')) c.remove();
    el.classList.remove('demo');
    el.srcTrack = track;
    el.classList.remove('hidden');
    el.classList.add('full');
    el.addEventListener('click', (e) => {
      const it = e.target.closest('[data-url]');
      if (it) extOpenUrl(it.dataset.url);
    });
    doc.body.appendChild(el);
    this.scroll(el, true);
    this.measure(el);
  }
};

// ------------------------------------------------------------------ output plugins (API 8)
// An output plugin puts units into the chain of the built-in effects (FX.units, effects.js). Now
// those are the VST3 plug-ins installed on this computer: native code, which the plugin's sandboxed
// page can never run itself. The player's hidden host does (vst.js, src-tauri/src/vsthost), only for a
// plugin of the type "output" that is on and was allowed "vst". The page asks by message
// (host.output); it never says which file to load: it names one of those the player found or the
// user picked in the system's dialog, by a mark that the player gave it (refs)
const extOutput = {
  refs: new Map(), // mark -> path
  was: false,

  uses: (r) => !!r && r.type === 'output' && extPerms(r.permissions).includes('vst'),
  plugin() {
    const e = Object.entries(extPlugins.installed()).find(([, r]) => this.uses(r) && r.enabled);
    return e ? e[0] : '';
  },
  active() {
    return !!this.plugin();
  },
  imported() {
    return Object.values(extPlugins.installed()).some((r) => this.uses(r));
  },

  // After any change of the plugins: the page of the one that is on runs, and the chain and the
  // host follow
  sync() {
    if (!VST.available) return;
    const id = this.plugin();
    if (id) extPlugins.startBg(id);
    if (this.was !== !!id) {
      this.was = !!id;
      FX.syncOutputs();
      this.tell();
    } else FX.renderMoved();
  },

  pages() {
    return Object.values(extPlugins.wins).filter((p) => p.output && p.frame && p.frame.contentWindow && this.uses(extPlugins.rec(p.id)));
  },
  send(p, m) {
    p.frame.contentWindow.postMessage({ mm: 1, type: 'output', ...m }, '*');
  },
  // The units changed (key: this one's parameters too)
  tell(key = '') {
    this.keys ||= new Set();
    if (key) this.keys.add(key);
    if (this.telling) return;
    this.telling = true;
    setTimeout(() => {
      this.telling = false;
      const keys = [...this.keys];
      this.keys.clear();
      for (const p of this.pages()) this.send(p, { ev: 'units', ...this.state(p), keys });
    }, 0);
  },
  state(p) {
    const active = VST.available && this.plugin() === p.id;
    return { active, units: active ? FX.units.list() : [] };
  },
  param(key, id) {
    const s = VST.get(key);
    const q = s && s.info && s.info.params.find((x) => x.id === id);
    if (q) for (const p of this.pages()) if (this.plugin() === p.id) this.send(p, { ev: 'param', key, id, v: q.v, text: q.text });
  },
  // A click on a unit's card
  open(key) {
    const id = this.plugin();
    const p = extPlugins.wins[`bg:${id}`];
    if (p && p.output) this.send(p, { ev: 'open', key });
    else this.settings();
  },
  settings() {
    const id = this.plugin();
    if (id) extPlugins.openSettings(id);
  },
  // Where output plugins are: Plugins, External plugins, Output
  show() {
    setSetting('plugTab', 'external');
    setSetting('extTab', 'output');
    showView('plugins');
    $('#plugTabs .tab[data-plug="external"]').click();
  },

  ref(path) {
    for (const [k, v] of this.refs) if (v === path) return k;
    const k = `f${crypto.getRandomValues(new Uint32Array(2)).join('')}`;
    this.refs.set(k, path);
    return k;
  },

  async request(p, d) {
    if (d.cmd === 'on') {
      p.output = true;
      return this.send(p, { ev: 'units', ...this.state(p), keys: [] });
    }
    const reply = (m) => p.frame && p.frame.contentWindow && this.send(p, { rid: d.rid, ...m });
    try {
      if (!VST.available) throw new Error('not available on this system');
      if (this.plugin() !== p.id) throw new Error('the plugin is off');
      reply({ ok: true, value: await this.run(d) });
    } catch (err) {
      reply({ ok: false, error: String((err && err.message) || err).slice(0, 300) });
    }
  },
  async run(d) {
    const key = String(d.key || '');
    const known = () => {
      if (!FX.units.list().some((u) => u.key === key)) throw new Error('no such unit');
    };
    if (d.cmd === 'scan') return (await VST.scan()).map((x) => ({ ref: this.ref(x.path), name: x.name, path: x.path }));
    if (d.cmd === 'pick') {
      const path = await VST.pick(String(d.title || 'VST3').slice(0, 100));
      return path ? { ref: this.ref(path), path } : null;
    }
    if (d.cmd === 'add') {
      const path = this.refs.get(d.ref);
      if (!path) throw new Error('unknown file');
      return FX.units.add(path);
    }
    known();
    if (d.cmd === 'load') return FX.units.load(key);
    if (d.cmd === 'set') return FX.units.set(key, !!d.on);
    if (d.cmd === 'remove') return FX.units.remove(key);
    if (d.cmd === 'editor') {
      const err = await FX.units.editor(key, d.open !== false);
      if (err) throw new Error(err);
      return null;
    }
    const s = VST.get(key);
    if (d.cmd === 'params') return s && s.info ? s.info.params : [];
    if (d.cmd === 'param' && Number.isFinite(d.id) && Number.isFinite(d.v)) return VST.setParam(key, d.id, Math.min(1, Math.max(0, d.v)));
    throw new Error('unknown request');
  }
};

const extCodeKey = (id) => `modmelo.ext.${id}`;
const EXT_ICON_GEAR =
  '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>';
const extOpenUrl = (url) => (api.openExternal ? api.openExternal(url) : window.open(url, '_blank', 'noopener'));
const EXT_ICON_X = '<path d="M18 6 6 18M6 6l12 12"/>';



// The plugin page's own look, in the player's colours (CSS variables from theme)
const EXT_CSS = `
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font: 13px/1.4 var(--font); }
  body { overflow: hidden; }
  body.settings { overflow: auto; }
  #mm-root { position: absolute; inset: 0; }
  body.settings #mm-root { position: static; padding: 14px 16px 24px; }
  /* one column, in a wide window two or three: read from left to right, each group under its heading */
  .mm-form { display: grid; grid-template-columns: repeat(auto-fill, minmax(max(min(340px, 100%), (100% - 64px) / 3), 1fr)); gap: 2px 32px; }
  .mm-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--line); }
  .mm-row[hidden] { display: none; }
  .mm-heading { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--text-3); padding: 16px 0 4px; border: 0; }
  .mm-heading { grid-column: 1 / -1; }
  .mm-heading:first-child { padding-top: 0; }
  .mm-label { flex: 1; min-width: 0; }
  .mm-hint { font-size: 11.5px; color: var(--text-2); margin-top: 2px; }
  .mm-ctl { display: flex; align-items: center; gap: 8px; flex: none; }
  select { background: var(--panel-2); color: var(--text); border: 1px solid var(--line-2); border-radius: 7px; padding: 5px 8px; font: inherit; max-width: 190px; }
  .mm-select .mm-ctl { gap: 6px; flex: 0 1 auto; min-width: 0; }
  .mm-select select { min-width: 0; flex: 0 1 auto; text-overflow: ellipsis; }
  .mm-select .mm-label { flex: 1 0 76px; }
  .mm-step { flex: none; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 1px solid var(--line-2); border-radius: 7px; background: var(--panel-2); color: var(--text-2); cursor: pointer; }
  .mm-step:hover { color: var(--text); }
  .mm-step svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  input[type=range] { width: 130px; accent-color: var(--accent); }
  input[type=color] { width: 40px; height: 26px; padding: 0; border: 1px solid var(--line-2); border-radius: 6px; background: none; }
  output { min-width: 42px; text-align: right; color: var(--text-2); font-variant-numeric: tabular-nums; }
  .mm-switch { position: relative; width: 36px; height: 20px; flex: none; }
  .mm-switch input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; z-index: 1; }
  .mm-switch i { position: absolute; inset: 0; border-radius: 999px; background: var(--line-2); transition: background .15s; }
  .mm-switch i::after { content: ''; position: absolute; left: 2px; top: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; }
  .mm-switch input:checked + i { background: var(--accent); }
  .mm-switch input:checked + i::after { transform: translateX(16px); }
  .mm-start { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 5; padding: 10px 18px; border-radius: 9px; border: 0;
    background: var(--accent); color: #fff; font: 600 13px var(--font); cursor: pointer; }
  .mm-error { position: fixed; left: 12px; right: 12px; bottom: 12px; z-index: 6; padding: 9px 12px; border-radius: 8px; background: rgba(255, 92, 108, .16);
    color: var(--danger); border: 1px solid rgba(255, 92, 108, .4); font-size: 12px; }
`;

const extPlugins = {
  list: null, // the entries of the last loaded index
  loading: false,
  error: '',
  wins: {}, // key ('view:<id>' | 'set:<id>' | 'panel:<id>') -> { key, id, mode, w, frame, overlay, panel, tap }
  inputs: [], // the pages of input plugins that play (inputWorker)
  quitting: false,

  // ------------------------------------------------------------------ the list
  indexUrl() {
    return sessionStorage.getItem('MODMELO_PLUGINS_URL') || EXT_INDEX;
  },

  installed() {
    return state.settings.extPlugins && typeof state.settings.extPlugins === 'object' ? state.settings.extPlugins : {};
  },

  rec(id) {
    return this.installed()[id] || null;
  },

  saveRec(id, rec) {
    const all = { ...this.installed() };
    if (rec) all[id] = rec;
    else delete all[id];
    setSetting('extPlugins', all);
  },

  // The entries of the page's JSON, with src made absolute; bad ones are left out
  parseIndex(html, base) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const el = doc.getElementById('modmelo-plugins');
    if (!el) throw new Error('no plugin list on the page');
    const data = JSON.parse(el.textContent);
    const out = [];
    for (const p of (data && data.plugins) || []) {
      if (!p || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(p.id) || !p.src || !/^[0-9a-f]{64}$/i.test(p.sha256 || '')) continue;
      let src;
      try {
        src = new URL(p.src, base).href;
      } catch {
        continue;
      }
      if (!/^https?:/.test(src)) continue;
      out.push({
        id: p.id,
        name: String(p.name || p.id),
        type: EXT_TYPES.includes(p.type) ? p.type : 'other',
        version: String(p.version || '0'),
        author: p.author ? String(p.author) : '',
        license: p.license ? String(p.license) : '',
        homepage: /^https?:\/\//.test(p.homepage || '') ? p.homepage : '',
        description: p.description || '',
        summary: p.summary || '', // one sentence: what it does (the description is behind More)
        api: Number(p.api) || 1,
        modmelo: /^\d+(\.\d+){0,2}$/.test(p.modmelo || '') ? p.modmelo : '',
        // an input plugin's file types (extensions) and the name of its format
        formats: Array.isArray(p.formats) ? p.formats.map((x) => String(x).toLowerCase()).filter((x) => /^[a-z0-9]{1,10}$/.test(x)) : [],
        formatName: p.formatName ? String(p.formatName) : '',
        layout: extLayout(p),
        // shared on sampl.cz by its author (and looked at there), not one of ModMelo's own
        shared: p.shared === true,
        permissions: extPerms(p.permissions),
        network: extHosts(p.network),
        signer: p.signer === 'community' ? 'community' : p.signer === 'modmelo' ? 'modmelo' : '',
        sig: typeof p.sig === 'string' ? p.sig : '',
        src,
        sha256: p.sha256.toLowerCase()
      });
    }
    return out;
  },

  async loadIndex() {
    if (this.loading) return;
    this.loading = true;
    this.error = '';
    this.render();
    try {
      const url = this.indexUrl();
      this.list = this.parseIndex(await api.fetchText(url), url);
      this.listAt = Date.now();
    } catch (err) {
      this.error = String((err && err.message) || err);
    } finally {
      this.loading = false;
      this.render();
    }
  },

  // Text in the user's language from { en, cs, … } (or a plain string)
  txt(v) {
    if (!v || typeof v !== 'object') return v ? String(v) : '';
    const lang = I18N.lang;
    return String(v[lang] != null ? v[lang] : v.en != null ? v.en : Object.values(v)[0] || '');
  },

  // Why this player cannot import a listed plugin: it needs a newer ModMelo ('' = it can)
  blocked(entry) {
    if (!entry || !(entry.api > EXT_API)) return '';
    const v = entry.modmelo || EXT_API_SINCE[entry.api];
    return v ? T('ext.needs', { v }) : T('ext.tooNew');
  },

  newer(a, b) {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
  },

  render() {
    const box = $('#extList');
    if (!box) return;
    $('#extNote').classList.toggle('hidden', !this.error && !this.loading);
    $('#extNote').textContent = this.loading ? T('ext.loading') : this.error ? T('ext.failed', { err: this.error }) : '';
    const inst = this.installed();
    const byId = new Map((this.list || []).map((p) => [p.id, p]));
    // the installed ones that are no longer on the page are shown too
    const all = [...(this.list || [])];
    for (const [id, r] of Object.entries(inst)) if (!byId.has(id)) all.push({ ...r, id, gone: true });
    // the four kinds as tabs (the last one picked is kept; at first the first one with plugins)
    let tab = state.settings.extTab;
    if (!EXT_TYPES.includes(tab)) tab = EXT_TYPES.find((t) => all.some((p) => p.type === t)) || 'visualizer';
    $('#extTabs').innerHTML = EXT_TYPES.map((type) => {
      const n = all.filter((p) => p.type === type).length;
      return `<button type="button" class="tab${type === tab ? ' active' : ''}" role="tab" aria-selected="${type === tab}" data-ext-tab="${type}">${esc(T(`ext.type.${type}`))}${n ? ` <span class="tab-n">${n}</span>` : ''}</button>`;
    }).join('');
    const items = all.filter((p) => p.type === tab);
    let html = `<section class="ext-sec"><p class="ext-sec-hint muted tiny">${esc(T(`ext.type.${tab}Hint`))}</p>`;
    if (!items.length) html += `<div class="ext-empty muted tiny">${esc(T(this.list || Object.keys(inst).length ? 'ext.none' : 'ext.loading'))}</div>`;
    for (const p of items) html += this.cardHtml(p, inst[p.id], byId.get(p.id));
    html += '</section>';
    box.innerHTML = html;
  },

  // A plugin without a summary (one of the user's own): its description up to the first colon,
  // dash or full stop, when that is short enough to read at a glance
  shortOf(text) {
    const m = /^(.{20,140}?)(?::\s|\s[–—]\s|[.!?](?=\s|$))/.exec(text);
    return m ? m[1] + (/[.!?]$/.test(m[1]) ? '' : '.') : text;
  },

  cardHtml(p, rec, listed) {
    const full = this.txt(p.description);
    const sum = this.txt(p.summary) || this.shortOf(full);
    const open = !!(this.descOpen && this.descOpen.has(p.id));
    const more = !!full && full !== sum;
    const desc = more
      ? `${esc(open ? full : sum)} <button type="button" class="link-btn ext-more" data-ext-more="${esc(p.id)}" aria-expanded="${open}">${esc(T(open ? 'ext.less' : 'ext.more'))}</button>`
      : esc(full);
    const meta = [p.author ? T('ext.by', { a: p.author }) : '', p.license || ''].filter(Boolean).map(esc);
    if (p.homepage) meta.push(`<a href="#" data-ext-web="${esc(p.homepage)}">${esc(T('ext.web'))}</a>`);
    const fmts = (rec && rec.formats) || p.formats || [];
    if (p.type === 'input' && fmts.length) meta.push(esc(T('ext.formats', { list: fmts.map((x) => x.toUpperCase()).join(', ') })));
    // what it may do (an imported one: what it was allowed; else what the list says)
    if (p.type !== 'theme') {
      const words = this.permWords(rec || listed || p);
      meta.push(esc(words.length ? T('ext.permsLine', { list: words.join(', ') }) : T('ext.permsNone')));
    }
    if (rec && rec.local) meta.push(`<span class="ext-own-tag">${esc(T('ext.ownTag'))}</span>`);
    else if ((listed && listed.shared) || (rec && rec.shared)) meta.push(`<span class="ext-shared-tag">${esc(T('ext.sharedTag'))}</span>`);
    if (!(rec && rec.local) && p.gone) meta.push(esc(T('ext.notListed')));
    let act = '';
    const why = !p.gone && this.blocked(listed || p);
    if (!rec && why) {
      act = `<span class="ext-needs muted tiny">${esc(why)}</span>`;
    } else if (!rec) {
      act = `<button type="button" class="btn primary" data-ext-import="${esc(p.id)}"${this.busy === p.id ? ' disabled' : ''}><svg><use href="#i-plus"/></svg><span>${esc(T(this.busy === p.id ? 'ext.importing' : 'ext.import'))}</span></button>`;
    } else {
      const upd = listed && !rec.local && this.newer(listed.version, rec.version);
      if (upd && why) act += `<span class="ext-needs muted tiny" title="${esc(T('ext.update', { v: listed.version }))}">${esc(why)}</span>`;
      else if (upd) act += `<button type="button" class="btn" data-ext-update="${esc(p.id)}"${this.busy === p.id ? ' disabled' : ''}>${esc(T('ext.update', { v: listed.version }))}</button>`;
      if (p.type !== 'theme' || rec.layout === 'hifi') act += `<button type="button" class="icon-btn" data-ext-settings="${esc(p.id)}" title="${esc(T('ext.settings'))}" aria-label="${esc(T('ext.settings'))}"><svg viewBox="0 0 24 24">${EXT_ICON_GEAR}</svg></button>`;
      act += `<button type="button" class="icon-btn" data-ext-remove="${esc(p.id)}" title="${esc(T('ext.remove'))}" aria-label="${esc(T('ext.remove'))}"><svg><use href="#i-trash"/></svg></button>`;
      act += `<label class="switch" title="${esc(T('ext.enable'))}"><input type="checkbox" data-ext-toggle="${esc(p.id)}"${rec.enabled ? ' checked' : ''} aria-label="${esc(T('ext.enable'))}" /><span></span></label>`;
    }
    const ver = rec ? rec.version : p.version;
    return `<div class="ext-card${rec ? ' on' : ''}" data-id="${esc(p.id)}">
      <div class="ext-main"><div class="ext-name">${esc(p.name)} <span class="ext-ver">${esc(ver)}</span></div>
      ${desc ? `<div class="ext-desc">${desc}</div>` : ''}
      <div class="ext-meta muted tiny">${meta.join(' · ')}</div></div>
      <div class="ext-act">${act}</div></div>`;
  },

  bind() {
    // up to 1.8.2 a test's address stayed here for good, and the player kept reading that list
    localStorage.removeItem('MODMELO_PLUGINS_URL');
    $('#extRefresh').addEventListener('click', () => this.loadIndex());
    $('#extOwn').addEventListener('click', () => $('#extOwnFile').click());
    $('#extOwnFile').addEventListener('change', (e) => {
      const files = [...e.target.files];
      e.target.value = ''; // the same files again next time
      this.importOwn(files).catch((err) => toast(String((err && err.message) || err), 'error'));
    });
    $('#extDevGuide').addEventListener('click', (e) => {
      e.preventDefault();
      extOpenUrl(EXT_DEV_GUIDE);
    });
    $('#extShare').addEventListener('click', (e) => {
      e.preventDefault();
      extOpenUrl(EXT_SHARE);
    });
    $('#extSource').addEventListener('click', (e) => {
      e.preventDefault();
      extOpenUrl(this.indexUrl());
    });
    $('#extTabs').addEventListener('click', (e) => {
      const tb = e.target.closest('[data-ext-tab]');
      if (!tb) return;
      setSetting('extTab', tb.dataset.extTab);
      this.render();
      $('#extList').closest('.scroll').scrollTop = 0; // another list: from its start
    });
    $('#extList').addEventListener('click', (e) => {
      const mb = e.target.closest('[data-ext-more]');
      if (mb) {
        this.descOpen ||= new Set();
        const id = mb.dataset.extMore;
        if (!this.descOpen.delete(id)) this.descOpen.add(id);
        this.render();
        return;
      }
      const t = e.target.closest('[data-ext-import],[data-ext-update],[data-ext-settings],[data-ext-remove],[data-ext-web]');
      if (!t) return;
      if (t.dataset.extWeb) {
        e.preventDefault();
        extOpenUrl(t.dataset.extWeb);
      } else if (t.dataset.extImport) this.install(t.dataset.extImport);
      else if (t.dataset.extUpdate) this.install(t.dataset.extUpdate, true);
      else if (t.dataset.extSettings) this.openSettings(t.dataset.extSettings);
      else if (t.dataset.extRemove) this.remove(t.dataset.extRemove);
    });
    $('#extList').addEventListener('change', (e) => {
      const t = e.target.closest('[data-ext-toggle]');
      if (t) this.toggle(t.dataset.extToggle, t.checked);
    });
    // the player goes: its windows go with it, and stay on for next time
    window.addEventListener('pagehide', () => {
      this.quitting = true;
      for (const p of Object.values(this.wins)) this.shut(p);
    });
    this.syncFormats();
    this.applyTheme();
    // the mini player (a short window) hides the Visualizer screen and its plugin panels
    window.addEventListener('resize', () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.syncPanels(), 200);
    });
    extOutput.sync(); // the sound goes through it from the start
    // the visualizers that were on: their windows again
    setTimeout(() => {
      for (const [id, r] of Object.entries(this.installed())) {
        // (one only for the full screen does not take the screen by itself)
        if (r.enabled && r.type === 'visualizer') this.fullOnly(id) ? this.off(id) : this.openView(id, true);
        if (r.enabled && r.type === 'other') this.startBg(id);
      }
    }, 1500);
  },

  // The Plugins page's tab was opened: the list again when it is not fresh (the player may run
  // for days, and plugins come and get updates meanwhile)
  shown() {
    if ((!this.list || Date.now() - (this.listAt || 0) > 5 * 60 * 1000) && !this.loading) this.loadIndex();
    else this.render();
  },

  // ------------------------------------------------------------------ import
  async sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },

  // Is the entry signed by the key it should be (a shared one by the community key, the others by
  // ModMelo's own)? Its fields as the list or the record has them
  async verified(entry) {
    try {
      const want = entry.shared ? 'community' : 'modmelo';
      if (!entry.sig || entry.signer !== want || !/^[0-9a-f]{64}$/.test(entry.sha256 || '')) return false;
      this.keys ||= {};
      this.keys[want] ||= crypto.subtle.importKey('raw', Uint8Array.from(atob(EXT_KEYS[want]), (c) => c.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const sig = Uint8Array.from(atob(entry.sig), (c) => c.charCodeAt(0));
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await this.keys[want], sig, new TextEncoder().encode(extSignedText(entry)));
    } catch {
      return false;
    }
  },

  // What a plugin may do, in words: a line for each
  permWords(p) {
    const out = extPerms(p && p.permissions).map((x) => T(`ext.perm.${x}`));
    const hosts = extHosts(p && p.network);
    if (hosts.length) out.push(T('ext.perm.network', { hosts: hosts.join(', ') }));
    return out;
  },

  // Asked before a plugin that may do things comes in, or an update that may do more
  async allowPerms(entry, old) {
    const had = old ? new Set([...extPerms(old.permissions), ...extHosts(old.network).map((h) => `net:${h}`)]) : null;
    const want = [...extPerms(entry.permissions), ...extHosts(entry.network).map((h) => `net:${h}`)];
    if (!want.length) return true;
    if (had && want.every((x) => had.has(x))) return true;
    const words = this.permWords(entry).map((w) => `• ${w}`).join('\n');
    return ask(T(had ? 'ext.askMore' : 'ext.askPerms', { name: entry.name, list: words }));
  },

  async fetchCode(entry) {
    const code = await api.fetchText(entry.src);
    if ((await this.sha256(code)) !== entry.sha256) throw new Error(T('ext.badHash'));
    return code;
  },

  async install(id, update = false) {
    const entry = (this.list || []).find((p) => p.id === id);
    if (!entry || this.busy) return;
    const why = this.blocked(entry);
    if (why) {
      toast(why, 'error');
      return;
    }
    if (!(await this.verified(entry))) {
      toast(T('ext.badSig'), 'error');
      return;
    }
    if (!(await this.allowPerms(entry, update ? this.rec(id) : null))) return;
    this.busy = id;
    this.render();
    try {
      const code = await this.fetchCode(entry);
      localStorage.setItem(extCodeKey(id), code);
      const old = this.rec(id);
      this.saveRec(id, {
        name: entry.name,
        type: entry.type,
        version: entry.version,
        src: entry.src,
        sha256: entry.sha256,
        formats: entry.formats,
        formatName: entry.formatName,
        layout: entry.layout,
        shared: entry.shared,
        api: entry.api,
        permissions: entry.permissions,
        network: entry.network,
        signer: entry.signer,
        sig: entry.sig,
        // an input plugin is on once imported: its files play at once; a theme too (the one
        // that was on goes off)
        // an output plugin too: it does nothing else than what was just allowed
        enabled: old ? old.enabled : ['input', 'theme', 'output'].includes(entry.type),
        settings: old ? old.settings || {} : {}
      });
      this.syncFormats();
      if (entry.type === 'theme' && this.rec(id).enabled) this.onlyTheme(id);
      this.applyTheme();
      if (update) {
        // its open windows start again with the new code
        for (const p of Object.values(this.wins)) if (p.id === id) this.reload(p);
      }
      extOutput.sync();
      toast(T(update ? 'ext.updated' : 'ext.imported', { name: entry.name }));
    } catch (err) {
      toast(String((err && err.message) || err), 'error');
    } finally {
      this.busy = null;
      this.render();
    }
  },

  // ------------------------------------------------------------------ own plugins
  // A plugin from the user's own files, for its developer: plugin.json with its code (main.js,
  // theme.css, the vendor library) and what a theme embeds (url("embed:file")), picked
  // together. It is put together as scripts/build-plugins.mjs does for the list, kept as an
  // imported plugin marked local (no list entry, no checksum) and replaced by the next import.
  // The files of a .zip (an example from the Plugin development page, a plugin as a developer
  // sends it): stored or deflated entries, as Files named without their folder
  async unzipFiles(file) {
    const b = new Uint8Array(await file.arrayBuffer());
    const u16 = (o) => b[o] | (b[o + 1] << 8);
    const u32 = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    let end = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(i) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error(`${file.name}: not a zip`);
    const out = [];
    let at = u32(end + 16);
    for (let n = u16(end + 10); n > 0 && u32(at) === 0x02014b50; n--) {
      const method = u16(at + 10);
      const size = u32(at + 20);
      const nameLen = u16(at + 28);
      const next = at + 46 + nameLen + u16(at + 30) + u16(at + 32);
      const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLen));
      const local = u32(at + 42);
      at = next;
      if (name.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(name)) continue; // folders, the Mac's extra files
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      let data = b.subarray(start, start + size);
      if (method === 8) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else if (method !== 0) continue;
      out.push(new File([data], name.split('/').pop()));
    }
    return out;
  },

  async importOwn(files) {
    files = [...(files || [])];
    // a .zip stands for the files in it
    const unpacked = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) unpacked.push(...(await this.unzipFiles(f)));
      else unpacked.push(f);
    }
    files = unpacked;
    if (!files.length) return;
    const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
    const pick = (path) => byName.get(String(path || '').split('/').pop().toLowerCase());
    const fail = (key, vars) => toast(T(key, vars), 'error');
    const jsonFile = byName.get('plugin.json') || files.find((f) => /\.json$/i.test(f.name));
    if (!jsonFile) return fail('ext.ownMissing', { file: 'plugin.json' });
    let meta;
    try {
      meta = JSON.parse(await jsonFile.text());
    } catch (err) {
      return fail('ext.ownBad', { err: `plugin.json: ${(err && err.message) || err}` });
    }
    const id = String((meta && meta.id) || '');
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) return fail('ext.ownBad', { err: 'id (a-z, 0-9, . _ -)' });
    if (!EXT_TYPES.includes(meta.type)) return fail('ext.ownBad', { err: `type (${EXT_TYPES.join(', ')})` });
    const api = Number(meta.api) || 1;
    const why = this.blocked({ api, modmelo: '' });
    if (why) return fail('ext.ownBad', { err: why });
    const mainName = meta.main || (meta.type === 'theme' ? 'theme.css' : 'main.js');
    const main = pick(mainName);
    if (!main) return fail('ext.ownMissing', { file: mainName });
    const own = { id, name: String(meta.name || id), permissions: extPerms(meta.permissions), network: extHosts(meta.network) };
    if (!(await this.allowPerms(own, this.rec(id)))) return;
    let code = '';
    if (meta.vendor) {
      const lib = pick(meta.vendor);
      if (!lib) return fail('ext.ownMissing', { file: meta.vendor });
      code += (await lib.text()).replace(/^export\s+(default\s+)?[^\n]*$/gm, '') + '\n';
    }
    let body = await main.text();
    // a theme's own files (fonts, pictures) as data: URLs; one not picked stays out
    const embeds = [...body.matchAll(/url\(\s*["']?embed:([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
    const data = new Map();
    for (const f of new Set(embeds)) {
      const file = pick(f);
      if (file) data.set(f, await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = () => res('');
        r.readAsDataURL(file);
      }));
    }
    body = body.replace(/url\(\s*["']?embed:([^"')]+)["']?\s*\)/g, (all, f) => (data.get(f) ? `url("${data.get(f)}")` : 'none'));
    code += body;
    const old = this.rec(id);
    try {
      localStorage.setItem(extCodeKey(id), code);
    } catch (err) {
      return fail('ext.ownBad', { err: String((err && err.message) || err) });
    }
    const name = String(meta.name || id);
    this.saveRec(id, {
      name,
      type: meta.type,
      version: String(meta.version || '0'),
      src: '',
      sha256: '',
      local: true,
      description: meta.description || '',
      summary: meta.summary || '',
      author: meta.author ? String(meta.author) : '',
      formats: Array.isArray(meta.formats) ? meta.formats.map((x) => String(x).toLowerCase()).filter((x) => /^[a-z0-9]{1,10}$/.test(x)) : [],
      formatName: meta.formatName ? String(meta.formatName) : '',
      layout: extLayout(meta),
      api,
      permissions: own.permissions,
      network: own.network,
      enabled: old ? old.enabled : ['input', 'theme', 'output'].includes(meta.type),
      settings: old ? old.settings || {} : {}
    });
    this.syncFormats();
    if (meta.type === 'theme' && this.rec(id).enabled) this.onlyTheme(id);
    this.applyTheme();
    // its open windows start again with the new code
    for (const p of Object.values(this.wins)) if (p.id === id) this.reload(p);
    extOutput.sync();
    setSetting('extTab', meta.type);
    this.render();
    toast(T('ext.ownDone', { name }));
  },

  remove(id) {
    if (this.fullOnly(id)) this.closeFull(id);
    for (const p of Object.values(this.wins)) if (p.id === id) this.close(p.key, true);
    localStorage.removeItem(extCodeKey(id));
    this.saveRec(id, null);
    this.syncFormats();
    this.applyTheme();
    extOutput.sync();
    this.render();
  },

  // The plugin's code: kept since the import, or downloaded again (the settings may have come
  // from another device by sync)
  async code(id) {
    const have = localStorage.getItem(extCodeKey(id));
    if (have) return have;
    const r = this.rec(id);
    if (!r) throw new Error('not imported');
    // a record that came by sync is trusted only with its signature (the code is then checked
    // against its SHA-256): one changed elsewhere cannot bring other code in
    if (r.local || !(await this.verified({ ...r, id }))) throw new Error(T('ext.reimport'));
    const code = await this.fetchCode(r);
    localStorage.setItem(extCodeKey(id), code);
    return code;
  },

  toggle(id, on) {
    const r = this.rec(id);
    if (!r) return;
    this.saveRec(id, { ...r, enabled: on });
    if (r.type === 'input') this.syncFormats();
    if (r.type === 'theme') {
      if (on) this.onlyTheme(id);
      this.applyTheme();
      this.render();
    }
    if (r.type === 'visualizer') {
      if (this.fullOnly(id)) on ? this.openFull(id) : this.closeFull(id);
      else if (on) this.openView(id);
      else this.close(`view:${id}`, true);
    }
    if (r.type === 'other') {
      if (on) this.startBg(id);
      else this.close(`bg:${id}`, true);
    }
    if (r.type === 'output') {
      // (closing takes a moment: switched on again meanwhile, it starts once the old page is gone)
      if (!on) this.close(`bg:${id}`, true).then(() => extOutput.sync());
      extOutput.sync();
    }
  },

  // ------------------------------------------------------------------ in the background (API 6)
  // A plugin of the type "other" (and "output", extOutput.sync) that is on: its page runs hidden (run(host)) as long as it is
  // on, from the player's start; what it shows, it shows through the player (host.ticker)
  async startBg(id) {
    const key = `bg:${id}`;
    if (this.wins[key] || !this.rec(id)) return;
    const frame = document.createElement('iframe');
    frame.className = 'ext-bg';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-10px;top:-10px;visibility:hidden';
    const p = { key, id, mode: 'background', bg: true, frame };
    p.listener = (e) => this.onMessage(p, e);
    window.addEventListener('message', p.listener);
    this.wins[key] = p;
    this.watch();
    document.body.appendChild(frame);
    try {
      const [code, bootJs] = await Promise.all([this.code(id), this.bootText()]);
      if (this.wins[key] !== p) return;
      p.code = code;
      frame.srcdoc = this.srcdoc('background', bootJs, id);
    } catch (err) {
      console.warn(`plugin ${id}: ${(err && err.message) || err}`);
      this.close(key, true);
    }
  },

  // A text from the web for a plugin (host.fetch): fetched by the player, so a site that does not
  // allow pages of other addresses (CORS) can be read too. Only GET of http(s), never an address
  // of this computer or its network, at most 2 MB, four at a time (more wait)
  async fetchFor(p, d) {
    const reply = (m) => p.frame && p.frame.contentWindow && p.frame.contentWindow.postMessage({ mm: 1, type: 'fetched', rid: d.rid, ...m }, '*');
    let u;
    try {
      u = new URL(String(d.url || ''));
    } catch {
      return reply({ ok: false, error: 'bad address' });
    }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || extPrivateHost(u.hostname)) return reply({ ok: false, error: 'address not allowed' });
    // more wait their turn
    while ((p.fetching || 0) >= 4) await new Promise((r) => setTimeout(r, 150));
    if (!p.frame) return;
    p.fetching = (p.fetching || 0) + 1;
    try {
      const text = await Promise.race([api.fetchText(u.href), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 20000))]);
      reply({ ok: true, text: String(text).slice(0, 2e6) });
    } catch (err) {
      reply({ ok: false, error: String((err && err.message) || err).slice(0, 200) });
    } finally {
      p.fetching--;
    }
  },

  // ------------------------------------------------------------------ themes
  // One theme at a time: the others go off
  onlyTheme(id) {
    const all = { ...this.installed() };
    let changed = false;
    for (const [k, r] of Object.entries(all)) {
      if (k !== id && r.type === 'theme' && r.enabled) {
        all[k] = { ...r, enabled: false };
        changed = true;
      }
    }
    if (changed) setSetting('extPlugins', all);
  },

  // A theme's CSS, without what would load from elsewhere: @import, and url() other than data:
  cleanCss(css) {
    return String(css)
      .replace(/@import[^;]*;?/gi, '')
      .replace(/url\(\s*(?!['"]?data:)[^)]*\)/gi, 'none')
      .replace(/<\/style/gi, '');
  },

  // The theme that is on, in the player's page (html.ext-theme while there is one)
  async applyTheme() {
    const on = Object.entries(this.installed()).find(([, r]) => r.type === 'theme' && r.enabled);
    const gen = (this.themeGen = (this.themeGen || 0) + 1);
    let css = '';
    if (on) {
      try {
        css = this.cleanCss(await this.code(on[0]));
      } catch {
        css = '';
      }
    }
    if (gen !== this.themeGen) return;
    let el = document.getElementById('ext-theme');
    if (css) {
      if (!el) {
        el = document.createElement('style');
        el.id = 'ext-theme';
        document.head.appendChild(el);
      }
      // its sizes of text and lines follow the setting too (--fs); the hi-fi's set has a place for each
      el.textContent = on[1].layout === 'hifi' ? css : css.replace(/(font-size|line-height):\s*([\d.]+px)/g, '$1: calc($2 * var(--fs))');
    } else if (el) el.remove();
    document.documentElement.classList.toggle('ext-theme', !!css);
    document.documentElement.dataset.theme = css ? on[0] : '';
    if (typeof amigaMode !== 'undefined') amigaMode.set(!!css && on[1].layout === 'amiga');
    if (typeof hifiMode !== 'undefined') hifiMode.set(!!css && on[1].layout === 'hifi');
  },

  // ------------------------------------------------------------------ input plugins
  // Their file types play with the engine 'plugin:<id>' (formats.js), as long as they are on
  syncFormats() {
    const map = {};
    const names = {};
    for (const [id, r] of Object.entries(this.installed())) {
      if (r.type !== 'input' || !r.enabled || !Array.isArray(r.formats)) continue;
      for (const ext of r.formats) {
        map[ext] = `plugin:${id}`;
        if (r.formatName) names[ext] = r.formatName;
      }
      ENGINE_LIBS[`plugin:${id}`] = `${r.name} ${r.version} · ${T('plug.tabExternal')}`;
    }
    if (api.setPluginFormats) api.setPluginFormats(map, names);
  },

  // What the player's ChipEngine talks to instead of chip.worker.js: an input plugin's page
  // (hidden, of no origin), with a Worker's postMessage / onmessage / onerror / terminate
  inputWorker(id) {
    const self = this;
    const frame = document.createElement('iframe');
    frame.className = 'ext-input';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-10px;top:-10px;visibility:hidden';
    const queue = [];
    let ready = false;
    let gone = false;
    const p = { key: `in:${id}`, id, mode: 'input', frame, code: '' };
    const worker = {
      onmessage: null,
      onerror: null,
      postMessage(msg, transfer = []) {
        if (gone) return;
        if (!ready) queue.push([msg, transfer]);
        else frame.contentWindow.postMessage({ mm: 1, type: 'worker', msg }, '*', transfer);
      },
      terminate() {
        gone = true;
        window.removeEventListener('message', listen);
        self.inputs = self.inputs.filter((x) => x !== p);
        frame.remove();
      }
    };
    const fail = (message) => {
      if (gone) return;
      if (worker.onmessage) worker.onmessage({ data: { cmd: 'error', message } });
    };
    const listen = (e) => {
      if (e.source !== frame.contentWindow) return;
      const d = e.data;
      if (!d || d.mm !== 1) return;
      if (d.type === 'hello') frame.contentWindow.postMessage({ mm: 1, type: 'init', boot: self.boot(id, 'input'), code: p.code }, '*');
      else if (d.type === 'ready') {
        ready = true;
        for (const [m, t] of queue.splice(0)) frame.contentWindow.postMessage({ mm: 1, type: 'worker', msg: m }, '*', t);
      } else if (d.type === 'worker' && d.msg && worker.onmessage) worker.onmessage({ data: d.msg });
      else if (d.type === 'error') fail(d.message || 'Plugin error');
      else self.onMessage(p, e); // its settings (set)
    };
    window.addEventListener('message', listen);
    this.inputs.push(p);
    const r = this.rec(id);
    if (!r || !r.enabled) {
      setTimeout(() => fail(T('ext.missing')), 0);
      return worker;
    }
    Promise.all([this.code(id), this.bootText()])
      .then(([code, bootJs]) => {
        if (gone) return;
        p.code = code;
        document.body.appendChild(frame);
        frame.srcdoc = this.srcdoc('input', bootJs, id);
      })
      .catch((err) => fail(String((err && err.message) || err)));
    return worker;
  },

  // ------------------------------------------------------------------ voices
  // A visualizer that asked for the voices of chip music (host.onVoices) gets them about 30
  // times a second (chipVoices in renderer.js), while it is open; the worker sends the chip's
  // registers only while someone wants them. The loop runs on the clock of a plugin window
  // when there is one, so it keeps going while the player's own window is hidden.
  syncVoices() {
    const want = Object.values(this.wins).some((p) => p.voices);
    chip.useRegs('ext', want);
    modVoices.use(want); // a tracker module: its notes from the patterns
    if (want && !this.voicesTimer) this.voicesTick();
  },

  voicesTick() {
    this.voicesTimer = 0;
    const subs = Object.values(this.wins).filter((p) => p.voices && p.frame && p.frame.contentWindow);
    if (!subs.length) return;
    let frame = null;
    try {
      frame = chipVoices();
    } catch (err) {
      console.warn('voices', err);
    }
    const key = frame ? `${frame.kind}|${frame.paused}` : 'none';
    for (const p of subs) {
      // nothing new while paused or with no chip music: sent once, then only on a change
      if ((!frame || frame.paused) && p.voicesSent === key && performance.now() - (p.voicesAt || 0) < 1000) continue;
      p.voicesSent = key;
      p.voicesAt = performance.now();
      p.frame.contentWindow.postMessage({ mm: 1, type: 'voices', frame }, '*');
    }
    const win = (subs.find((p) => p.w && !p.w.closed) || {}).w || window;
    this.voicesTimer = atReducedRate(() => this.voicesTick(), win);
  },

  // ------------------------------------------------------------------ panels
  // A visualizer only for the full screen ("layout": "fullscreen", API 7): no panel and no window,
  // its switch opens it over the whole screen, and it goes off with the end of the full screen
  // (vizFull.exit). The player lays nothing of its own over it (vizFull.overlay)
  fullOnly(id) {
    const r = this.rec(id);
    return !!r && r.type === 'visualizer' && r.layout === 'fullscreen';
  },

  // these, for the looks of the full screen (vizFullMenu)
  fullscreens() {
    return Object.keys(this.installed())
      .filter((id) => this.fullOnly(id))
      .map((id) => ({ id, name: this.rec(id).name || id }));
  },

  // from: the panel whose full screen it takes, when it is chosen as the look (vizFull.look)
  openFull(id, from = null) {
    if (this.wins[`full:${id}`]) return;
    const r = this.rec(id);
    if (!r.enabled) this.saveRec(id, { ...r, enabled: true }); // its switch
    vizEnsure();
    const el = document.createElement('div');
    el.className = 'an-panel ext-panel ext-full-only';
    el.dataset.ext = id;
    el.vizFrom = from;
    el.innerHTML =
      '<div class="ext-box"></div>' +
      '<div class="viz-tools"><button type="button" class="icon-btn viz-set-btn" aria-haspopup="menu" aria-expanded="false"><svg><use href="#i-gear"/></svg></button>' +
      '<button type="button" class="icon-btn viz-full-btn"><svg><use href="#i-fullscreen"/></svg></button></div>';
    el.querySelector('.viz-full-btn').addEventListener('click', () => vizFull.exit());
    document.body.appendChild(el);
    this.mountPanel(el, id, 'full');
    vizFull.enter(el);
  },

  closeFull(id) {
    const p = this.wins[`full:${id}`];
    if (p && vizFull.el === p.el) vizFull.exit();
    else this.fullGone(id);
  },

  // its full screen ended
  fullGone(id) {
    const p = this.wins[`full:${id}`];
    if (p) this.unmountPanel(p);
    for (const el of $$('.ext-full-only')) if (el.dataset.ext === id) el.remove();
    this.off(id);
  },

  // The visualizer plugins imported, for the Visualizer screen's panels (vizPanels)
  visualizers() {
    return Object.entries(this.installed())
      .filter(([id, r]) => r && r.type === 'visualizer' && !this.fullOnly(id))
      .map(([id, r]) => ({ id, name: r.name || id }));
  },

  // A visualizer chosen as a panel (vizPanels in renderer.js: 'ext:<id>') gets its page there,
  // the same page as in its window. It runs only while the panel is on the screen (the
  // Visualizer open, the player not mini) and its own window is closed: else the page goes,
  // so nothing of it runs, and the panel says where it is.
  syncPanels() {
    const grid = $('.an-grid');
    if (!grid) return;
    const seen = state.view === 'analyzer' && isShown(grid);
    for (const el of $$('.an-grid .ext-panel')) {
      const id = el.dataset.ext;
      const popped = !!this.wins[`view:${id}`];
      el.classList.toggle('popped', popped);
      el.querySelector('.viz-popped').classList.toggle('hidden', !popped);
      const want = seen && !popped && !el.classList.contains('an-off') && !!this.rec(id) && !vizDemo.covers(el);
      const p = this.wins[`panel:${id}`];
      if (want && !p) this.mountPanel(el, id);
      else if (!want && p) this.unmountPanel(p);
    }
    // a panel whose plugin went
    for (const p of Object.values(this.wins)) if (p.panel && !p.el.isConnected) this.unmountPanel(p);
    this.syncHosts();
  },

  // Now Playing's and the mini player's visualization, when it is a plugin (vizChooser in
  // renderer.js): its page in the panel while the panel is on the screen and the plugin's own
  // window is closed (as above)
  syncHosts() {
    if (typeof vizHosts === 'undefined') return;
    for (const h of vizHosts) {
      const el = h.el();
      if (!el) continue;
      const k = h.cur();
      const id = k.startsWith('ext:') ? k.slice(4) : '';
      const popped = !!id && !!this.wins[`view:${id}`];
      if (id) {
        el.classList.toggle('popped', popped);
        h.box().classList.toggle('hidden', popped);
        $(h.o.popped).classList.toggle('hidden', !popped);
      }
      const want = !!id && !popped && h.seen() && !!this.rec(id) && !vizDemo.covers(el);
      const p = Object.values(this.wins).find((w) => w.key.startsWith(`${h.kind}:`));
      if (p && (!want || p.id !== id)) this.unmountPanel(p);
      if (want && !(p && p.id === id && this.wins[p.key] === p)) this.mountPanel(el, id, h.kind, h.box());
    }
  },

  // (demo: a page of the full screen's demo mode, vizDemo; false when it did not come)
  async mountPanel(el, id, kind = 'panel', inBox = null, demo = false) {
    const key = `${kind}:${id}`;
    const box = inBox || el.querySelector('.ext-box');
    box.textContent = '';
    box.insertAdjacentHTML('beforeend', this.frameHtml());
    const p = { key, id, mode: 'view', panel: true, el, demo, w: null, from: el.ownerDocument.defaultView, frame: box.querySelector('.frame') };
    p.listener = (e) => this.onMessage(p, e);
    p.from.addEventListener('message', p.listener);
    this.wins[key] = p;
    vizEnsure();
    this.watch();
    try {
      const [code, bootJs] = await Promise.all([this.code(id), this.bootText()]);
      if (this.wins[key] !== p) return; // gone meanwhile
      p.code = code;
      p.frame.srcdoc = this.srcdoc('view', bootJs, id);
    } catch (err) {
      this.unmountPanel(p);
      if (demo) vizFullOf(el).demo.failed(p);
      else box.textContent = String((err && err.message) || err);
    }
  },

  unmountPanel(p) {
    this.shut(p);
    this.closed(p);
  },

  // ------------------------------------------------------------------ windows
  title(id, mode) {
    const r = this.rec(id);
    const name = r ? r.name : id;
    return mode === 'settings' ? `${name} · ${T('ext.settings')} · ModMelo` : `${name} · ModMelo`;
  },

  openView(id, quiet = false) {
    return this.open(id, 'view', quiet);
  },

  // full: beside the visualization in the full screen of a window of its own (vizWin)
  openSettings(id, full = null) {
    // the Hi-Fi theme's settings belong to the player's own Hi-Fi mode (hifi.js)
    const r = this.rec(id);
    if (r && r.layout === 'hifi' && typeof hifiMode !== 'undefined') return hifiMode.openSettings();
    if (full) {
      const p = this.wins[`set:${id}`];
      if (p && p.full !== full) this.close(p.key);
    }
    return this.open(id, 'settings', false, full);
  },

  theme() {
    // from body: themes (html.ext-theme body) and the accent colours (body.accent-*) set them there
    const css = getComputedStyle(document.body);
    const v = (n, d) => css.getPropertyValue(n).trim() || d;
    return {
      accent: v('--accent', '#2f7bff'),
      bg: v('--bg', '#0d0e12'),
      panel: v('--panel', '#14161b'),
      panel2: v('--panel-2', '#1a1d23'),
      line: v('--line', '#24272f'),
      line2: v('--line-2', '#30343e'),
      text: v('--text', '#eceef2'),
      text2: v('--text-2', '#a3a8b4'),
      text3: v('--text-3', '#6b7080'),
      danger: v('--danger', '#ff5c6c'),
      font: getComputedStyle(document.body).fontFamily
    };
  },

  // What the plugin's page gets with its code (init)
  boot(id, mode) {
    const r = this.rec(id);
    const boot = {
      id,
      mode,
      lang: I18N.lang,
      theme: this.theme(),
      app: (typeof appInfo !== 'undefined' && appInfo && appInfo.version) || '',
      settings: (r && r.settings) || {},
      sampleRate: viz.ctx ? viz.ctx.sampleRate : 0,
      full: !!vizFull.el || [...vizWins].some((f) => f.el),
      output: { available: VST.available, latency: VST.latencyMs },
      strings: { start: T('ext.start'), error: T('ext.error') }
    };
    return boot;
  },

  // The runtime's text (ext-boot.js), once: it goes into each plugin page inline. An iframe of
  // no origin may not load it from the player's address (Chromium's local network rules), and
  // the player's CSP lets this one inline script in by its hash (scripts/ext-boot-hash.mjs)
  async bootText() {
    this.bootJs ||= fetch('ext-boot.js').then(async (r) => {
      if (!r.ok) throw new Error(`ext-boot.js: HTTP ${r.status}`);
      // with LF: the HTML parser turns CR LF of a Windows build into it, and the hash in the page's
      // own CSP (srcdoc) must be of the text it sees (in 1.8.2 no plugin with code ran on Windows)
      const text = (await r.text()).replace(/\r\n?/g, '\n');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
      this.bootHash = btoa(String.fromCharCode(...hash));
      return text;
    });
    try {
      return await this.bootJs;
    } catch (err) {
      this.bootJs = null;
      throw err;
    }
  },

  // The plugin's page: an iframe of no origin with the runtime; the plugin's code comes by
  // message once the runtime is there
  srcdoc(mode, bootJs, id = '') {
    const th = this.theme();
    // the page's own CSP, over the player's: it connects only to the sites the plugin named
    // ("network"); no frames, no other scripts than the runtime and the plugin's code
    const r = id ? this.rec(id) : null;
    const sites = extHosts(r && r.network).map((h) => ` https://${h}`).join('');
    const csp = `default-src 'none'; script-src 'sha256-${this.bootHash}' blob: 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:${sites}; media-src data: blob:; font-src data:; connect-src${sites || " 'none'"}; worker-src blob:`;
    const vars = `:root{--accent:${th.accent};--bg:${th.bg};--panel:${th.panel};--panel-2:${th.panel2};--line:${th.line};--line-2:${th.line2};--text:${th.text};--text-2:${th.text2};--text-3:${th.text3};--danger:${th.danger};--font:${th.font}}body.settings{zoom:${textSize()}}`;
    return `<!DOCTYPE html><html lang="${esc(I18N.lang)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(csp)}"><style>${vars}${EXT_CSS}</style></head><body class="${mode}"><div id="mm-root"></div><script>${bootJs}</script></body></html>`;
  },

  async open(id, mode, quiet = false, full = null) {
    const key = `${mode === 'settings' ? 'set' : 'view'}:${id}`;
    const have = this.wins[key];
    if (have && !(full && have.full !== full)) {
      if (have.w && !have.w.closed) have.w.focus();
      return true;
    }
    const r = this.rec(id);
    if (!r) return false;
    if (mode === 'view') vizEnsure();
    // the window first, while the click that asked for it still counts (a browser blocks a
    // window opened later); the plugin's page once its code is there
    const p = vizPop.able && !full ? this.openWindow(key, id, mode) : this.openOverlay(key, id, mode, full);
    if (!p) {
      if (!quiet) toast(T('ext.openFail'), 'error');
      if (mode === 'view') this.off(id);
      return false;
    }
    this.wins[key] = p;
    this.watch();
    if (mode === 'view') this.syncPanels(); // its panel shows where it is now
    try {
      const [code, bootJs] = await Promise.all([this.code(id), this.bootText()]);
      if (this.wins[key] !== p) return false; // closed meanwhile
      p.code = code;
      p.frame.srcdoc = this.srcdoc(mode, bootJs, id);
    } catch (err) {
      if (!quiet) toast(String((err && err.message) || err), 'error');
      this.close(key);
      if (mode === 'view') this.off(id);
      return false;
    }
    return true;
  },

  // The switch goes off (its window could not open, or was closed)
  off(id) {
    const r = this.rec(id);
    if (r && r.enabled) {
      this.saveRec(id, { ...r, enabled: false });
      this.render();
    }
  },

  frameHtml() {
    return '<iframe class="frame" sandbox="allow-scripts" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="no-referrer"></iframe>';
  },

  // A window of its own (as the Analyzer's pop-out windows: vizPop)
  openWindow(key, id, mode) {
    const title = this.title(id, mode);
    const was = this.savedBounds(key);
    const def = mode === 'settings' ? [400, 560] : [760, 420];
    const width = was ? was[2] : def[0];
    const height = was ? was[3] : def[1];
    const sx = screen.availLeft || 0;
    const sy = screen.availTop || 0;
    const fit = (v, lo, span, size) => Math.round(Math.min(Math.max(v, lo), lo + Math.max(0, span - size)));
    let left = fit(window.screenX + (window.outerWidth - width) / 2, sx, screen.availWidth, width);
    let top = fit(window.screenY + (window.outerHeight - height) / 2, sy, screen.availHeight, height);
    if (was && !api.showView) [left, top] = was;
    const w = window.open('', `modmelo-${key.replace(':', '-')}`, `popup,width=${width},height=${height},left=${left},top=${top}`);
    if (!w) return null;
    const th = this.theme();
    const bar = api.platform === 'darwin' && !!api.dragView;
    const pin = mode === 'view' && api.setViewOnTop ? `<button type="button" class="b pin" title="${esc(T('tip.pin'))}"><svg viewBox="0 0 24 24">${POP_ICON_PIN}</svg></button>` : '';
    const gear = mode === 'view' ? `<button type="button" class="b gear" title="${esc(T('ext.settings'))}"><svg viewBox="0 0 24 24">${EXT_ICON_GEAR}</svg></button>` : '';
    const goFull = mode === 'view' ? `<button type="button" class="b go-full" title="${esc(T('an.fullscreen'))}">${vizWinIcon('i-fullscreen')}</button>` : '';
    const view = mode === 'view' ? vizWinPanel('ext-panel', `<div class="ext-box">${this.frameHtml()}</div>`, ` data-ext="${esc(id)}"`) : this.frameHtml();
    const d = w.document;
    d.open();
    d.write(`<!DOCTYPE html><html lang="${esc(document.documentElement.lang || 'en')}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      html, body { margin: 0; height: 100%; overflow: hidden; background: ${th.bg}; }
      body { display: flex; flex-direction: column; font-family: ${th.font}; -webkit-user-select: none; user-select: none; }
      .frame { display: block; flex: 1; min-height: 0; width: 100%; border: 0; background: ${th.bg}; }
      .top { flex: none; height: 36px; display: flex; align-items: center; gap: 4px; padding: 0 8px 0 78px; background: ${th.bg}; border-bottom: 1px solid ${th.line}; }
      .ttl { flex: 1; min-width: 0; font-size: 13px; font-weight: 650; color: ${th.text}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-left: 2px; }
      .float { position: fixed; top: 8px; right: 8px; display: flex; gap: 4px; z-index: 2; opacity: .35; transition: opacity .15s; }
      body:hover .float { opacity: 1; }
      .b { width: 28px; height: 28px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 7px; background: transparent; color: ${th.text2}; cursor: pointer; }
      .float .b { background: rgba(10, 12, 18, .6); }
      .b:hover { background: rgba(120, 128, 150, .22); color: ${th.text}; }
      .b.on { color: ${th.accent}; }
      svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    </style></head><body>${bar ? `<header class="top"><span class="ttl">${esc(title.replace(/ · ModMelo$/, ''))}</span>${gear}${goFull}${pin}</header>` : gear || pin ? `<div class="float">${gear}${goFull}${pin}</div>` : ''}${view}</body></html>`);
    d.close();
    const p = { key, id, mode, w, frame: d.querySelector('.frame'), title };
    if (mode === 'view') {
      p.el = d.querySelector('.pop-panel');
      p.winFull = vizWin({ w, title: () => p.title, back: () => this.toggle(id, false) });
    }
    const head = d.querySelector('.top');
    if (head) {
      head.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.detail > 1 || e.target.closest('button')) return;
        api.dragView(p.title);
      });
    }
    const g = d.querySelector('.gear');
    if (g) g.addEventListener('click', () => this.openSettings(id));
    const pb = d.querySelector('.pin');
    if (pb) {
      const on = () => !!(state.settings.extWinTop || {})[key];
      pb.classList.toggle('on', on());
      pb.addEventListener('click', () => {
        const v = !on();
        setSetting('extWinTop', { ...(state.settings.extWinTop || {}), [key]: v });
        pb.classList.toggle('on', v);
        api.setViewOnTop(p.title, v);
      });
      if (on()) this.retry(() => api.setViewOnTop(p.title, true), p);
    }
    w.addEventListener('message', (e) => this.onMessage(p, e));
    w.addEventListener('pagehide', () => setTimeout(() => this.check(), 0));
    if (mode === 'settings') this.closeOnBlur(p);
    // shown where it was, then always over the player's window (its view and its settings)
    const own = () => api.setViewOwner && this.retry(() => api.setViewOwner(p.title), p);
    if (api.showView) this.retry(() => api.showView(p.title, was), p).then(own);
    else own();
    w.focus();
    return p;
  },

  // Asked again for a moment: the system finds the window by its title, which it gets a
  // moment after it opens
  async retry(fn, p) {
    for (let i = 0; i < 12; i++) {
      if (this.wins[p.key] !== p && i > 0) return;
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 120));
    }
  },

  // Settings opened over a full-screen visualization go with a click beside them (outside the
  // full screen they stay, so the player can be used next to them). True when some were open
  // a place in a plugin's page (0 to 1) in the pixels of the window it is in (Orbit: the page is
  // only the round window)
  pageX(p, x) {
    const r = p.frame.getBoundingClientRect();
    return r.left + Math.min(1, Math.max(0, x)) * r.width;
  },

  closeSettings() {
    const open = Object.values(this.wins).filter((p) => p.mode === 'settings');
    for (const p of open) this.close(p.key);
    return open.length > 0;
  },

  // The first click into another window may only bring it forward (macOS), and its page never
  // hears of it: so the settings also go when their window loses the focus to the player's
  closeOnBlur(p) {
    const from = Date.now();
    p.w.addEventListener('blur', () => {
      if (Date.now() - from < 800) return; // the windows still come to their places
      setTimeout(() => {
        if (vizFull.el && this.wins[p.key] === p && document.hasFocus()) this.close(p.key);
      }, 120);
    });
  },

  // Android: over the player, with a bar of its own (title, gear, close). Settings take half of
  // the screen (styles.css: .half), so what they change is seen at once in the other half
  openOverlay(key, id, mode, full = null) {
    const doc = full ? full.doc : document;
    const el = doc.createElement('div');
    el.className = mode === 'settings' ? 'ext-overlay half' : 'ext-overlay';
    const title = this.title(id, mode).replace(/ · ModMelo$/, '');
    el.innerHTML = `<header><span class="ttl">${esc(title)}</span>${mode === 'view' ? `<button type="button" class="icon-btn gear" aria-label="${esc(T('ext.settings'))}"><svg viewBox="0 0 24 24">${EXT_ICON_GEAR}</svg></button>` : ''}<button type="button" class="icon-btn x" aria-label="${esc(T('tip.close'))}"><svg viewBox="0 0 24 24">${EXT_ICON_X}</svg></button></header>${this.frameHtml()}`;
    doc.body.appendChild(el);
    const p = { key, id, mode, w: null, full, from: doc.defaultView, overlay: el, frame: el.querySelector('.frame') };
    // the plugin's panel on the page (not in full screen): into the free half meanwhile
    if (mode === 'settings' && !full) {
      const boxes = Object.values(this.wins).filter((o) => o.panel && o.id === id && o.el).map((o) => o.el.closest('.an-panel, .now-viz'));
      p.peek = boxes.find((b) => b && b.getClientRects().length) || null;
      if (p.peek && !document.querySelector('.viz-full')) p.peek.classList.add('viz-peek');
    }
    const g = el.querySelector('.gear');
    if (g) g.addEventListener('click', () => this.openSettings(id));
    el.querySelector('.x').addEventListener('click', () => this.close(key));
    p.listener = (e) => this.onMessage(p, e);
    p.from.addEventListener('message', p.listener);
    return p;
  },

  onMessage(p, e) {
    if (p.video && p.video.el.contentWindow && e.source === p.video.el.contentWindow) return this.videoEvent(p, e);
    if (!p.frame || e.source !== p.frame.contentWindow) return;
    const d = e.data;
    if (!d || d.mm !== 1) return;
    if (d.type === 'hello') {
      p.frame.contentWindow.postMessage({ mm: 1, type: 'init', boot: { ...this.boot(p.id, p.mode), demo: !!p.demo && !p.hand }, code: p.code }, '*');
    } else if (d.type === 'ready') {
      if (p.mode === 'view') this.tap(p);
      if (p.demo) vizFullOf(p.el).demo.ready(p);
    } else if (d.type === 'variant' && p.el) {
      p.variant = String(d.label || '').slice(0, 80);
      vizName.sync(p.el);
    } else if (d.type === 'demo' && p.el) {
      vizFullOf(p.el).demo.told(p, d);
    } else if (d.type === 'set' && d.patch && typeof d.patch === 'object') {
      const r = this.rec(p.id);
      if (!r) return;
      const settings = { ...(r.settings || {}), ...d.patch };
      this.saveRec(p.id, { ...r, settings });
      for (const o of [...Object.values(this.wins), ...this.inputs]) {
        if (o !== p && o.id === p.id && o.frame && o.frame.contentWindow) o.frame.contentWindow.postMessage({ mm: 1, type: 'settings', settings }, '*');
      }
    } else if (d.type === 'openSettings') this.openSettings(p.id);
    else if (d.type === 'voices') {
      p.voices = !!d.on;
      p.voicesSent = undefined;
      this.syncVoices();
    }
    else if (d.type === 'track' && this.may(p.id, 'track')) {
      p.track = !!d.on;
      p.trackSent = undefined;
      if (p.track) this.syncTrack(true);
    } else if (d.type === 'video' && p.mode === 'view' && this.may(p.id, 'video')) this.video(p, d);
    else if (d.type === 'fetch') {
      if (this.may(p.id, 'fetch')) this.fetchFor(p, d);
      else p.frame.contentWindow.postMessage({ mm: 1, type: 'fetched', rid: d.rid, ok: false, error: 'the plugin did not ask for "fetch"' }, '*');
    } else if (d.type === 'ticker' && p.mode === 'background' && this.may(p.id, 'ticker')) extTicker.set(p.id, d.items, d);
    else if (d.type === 'output') {
      if (extOutput.uses(this.rec(p.id))) extOutput.request(p, d);
    } else if (d.type === 'activity' && p.el) {
      if (p.mode === 'view' && vizFullOf(p.el).el === p.el && Number.isFinite(d.x)) vizFullOf(p.el).zones.over(this.pageX(p, d.x));
      vizTools.poke(p.el);
    }
    // a click into the page, which the player does not see: as one on its iframe, so what closes
    // with a click elsewhere (menus, a plugin's settings over the full screen) closes
    else if (d.type === 'press' && p.el) p.frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerType: d.touch ? 'touch' : 'mouse' }));
    // a double click into a visualization: as its button of the full screen
    else if (d.type === 'full' && p.mode === 'view' && p.el && p.el.querySelector('.viz-full-btn')) vizFullOf(p.el).toggle(p.el);
    // a single click into a full-screen one: the song before, play or pause, the next (vizZones)
    else if (d.type === 'click' && p.mode === 'view' && p.el && vizFullOf(p.el).el === p.el && Number.isFinite(d.x)) vizFullOf(p.el).zones.click(this.pageX(p, d.x), (Number(d.y) || 0) * p.frame.clientHeight);
    // a shortcut pressed after a click into the page: as one pressed in the player
    // (F in a window of its own: that window's full screen)
    else if (d.type === 'key' && p.mode === 'view') {
      const full = p.el ? vizFullOf(p.el) : vizFull;
      if (full !== vizFull && /^f$/i.test(d.key) && !d.ctrl && !d.meta) full.toggle(p.el);
      else playerKey(d);
    }
    else if (d.type === 'escape' && p.mode === 'settings') this.close(p.key);
    else if (d.type === 'swipe' && p.panel && vizFull.el === p.el && (d.down || Number.isFinite(d.dx))) vizFull.swipe(d.dx, !!d.down);
    else if (d.type === 'escape' && p.el && vizFullOf(p.el).el === p.el) vizFullOf(p.el).exit();
    else if (d.type === 'error') {
      console.warn(`plugin ${p.id}: ${d.message}`);
      if (p.demo) vizFullOf(p.el).demo.failed(p);
    }
  },

  // ------------------------------------------------------------------ the song (API 6)
  // What plays, for a plugin that asked (host.onTrack): the title, artist and album as the
  // player shows them, and where the song comes from: an archive's address, or of a file of its
  // own only its name and its folder's (never the path on the disk)
  trackInfo() {
    const t = typeof currentTrack === 'function' ? currentTrack() : null;
    const station = typeof currentStation !== 'undefined' ? currentStation : null;
    if (!t && !station) return null;
    const info = typeof nowInfo === 'function' ? nowInfo() : { title: t ? t.title : '' };
    const o = t ? (t.type === 'remote' ? t : t.remote || t.origin || null) : null;
    const web = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');
    const parts = t && !o && typeof t.path === 'string' ? t.path.split(/[\\/]/).filter(Boolean) : [];
    const dec = (x) => (typeof safeDecode === 'function' ? safeDecode(x) : x);
    const playing = typeof media !== 'undefined' && !media.paused && !media.ended;
    return {
      title: String(info.title || ''),
      artist: t ? String(t.artist || '') : '',
      album: String(info.album || ''),
      info: t ? String(t.info || '').slice(0, 500) : '',
      kind: t ? String(t.type || '') : 'stream',
      format: t && typeof codecName === 'function' ? codecName(t) : '',
      archive: o ? String(o.archiveId || '') : '',
      url: o ? web(o.url) : t && t.type === 'stream' ? web(t.src) : station ? web(station.url) : '',
      file: o ? String(o.fileName || t.fileName || '') : parts.length ? dec(parts[parts.length - 1]) : String((t && t.fileName) || ''),
      folder: parts.length > 1 ? dec(parts[parts.length - 2]) : '',
      station: station ? String(station.name || '') : String(info.station || ''),
      duration: typeof media !== 'undefined' && isFinite(media.duration) ? media.duration : 0,
      position: this.position(),
      cover: this.cover(t, station),
      // the subsong of chip music (0 = the first) and how many there are
      sub: typeof chip !== 'undefined' && media === chip && chip.loaded && chip.meta ? chip.meta.sub || 0 : 0,
      subs: typeof chip !== 'undefined' && media === chip && chip.loaded && chip.meta ? chip.meta.subs || 1 : 1,
      playing
    };
  },

  // Where in the song it is, in seconds (of a radio: how long it has played), as updateTime shows it
  position() {
    if (typeof media === 'undefined') return 0;
    const cur = media.currentTime || 0;
    return Math.max(0, isLive() && isAudioEl(media) ? cur - (liveOffset || 0) : cur);
  },

  // A page counts the time on by itself from the position it got: the track comes again only when
  // it is elsewhere than that (a seek, a repeat, a stop to load). Called by updateTime
  syncPos() {
    if (this.trackTimer) return; // on its way
    const at = this.position();
    const now = performance.now();
    for (const p of Object.values(this.wins)) {
      if (!p.track || !p.pos) continue;
      if (Math.abs(p.pos.at + (p.pos.playing ? (now - p.pos.t) / 1000 : 0) - at) < 0.7) continue;
      p.trackSent = undefined;
      this.syncTrack();
    }
  },

  // The picture of the song as the player shows it: its cover, a radio's logo, or the tile with the
  // file type. A plugin's page may load no picture from the web, so it gets a small copy as a
  // data: URL ('' = none, null = on its way: syncTrack comes again with it)
  covers: new Map(),
  cover(t, station) {
    const src = typeof coverNow === 'string' ? coverNow : '';
    const tile = () => (t && !station ? tileArt(carTiles.forTrack(t)) : '');
    if (!src) return tile();
    if (this.covers.has(src)) {
      const got = this.covers.get(src);
      return got === '' ? tile() : got;
    }
    if (this.covers.size > 12) this.covers.delete(this.covers.keys().next().value);
    this.covers.set(src, null);
    this.smallCover(src).catch(() => '').then((url) => {
      this.covers.set(src, url);
      this.syncTrack();
    });
    return null;
  },

  async smallCover(src) {
    const href = new URL(src, location.href).href;
    let blob;
    try {
      const res = await fetch(href, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      blob = await res.blob();
    } catch (err) {
      // a site that sends no CORS headers: through the app
      if (!/^https?:/.test(href) || !api.fetchBytes) throw err;
      blob = new Blob([await api.fetchBytes(href)]);
    }
    const head = await blob.slice(0, 200).text();
    if (/^\s*<(\?xml|svg|!--|!DOCTYPE svg)/i.test(head)) blob = new Blob([blob], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 512, h = img.naturalHeight || 512, side = Math.min(w, h);
      const cv = document.createElement('canvas');
      cv.width = cv.height = 512;
      const g = cv.getContext('2d');
      g.fillStyle = '#14141c'; // under a logo with a transparent ground
      g.fillRect(0, 0, 512, 512);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 512, 512);
      return cv.toDataURL('image/jpeg', 0.88);
    } finally {
      URL.revokeObjectURL(url);
    }
  },

  // To the pages that asked, when it changes (a moment later, so a few changes go as one)
  syncTrack(now = false) {
    clearTimeout(this.trackTimer);
    const go = () => {
      this.trackTimer = 0;
      if (!Object.values(this.wins).some((p) => p.track)) return;
      const track = this.trackInfo();
      const key = JSON.stringify(track && { ...track, position: 0 });
      for (const p of Object.values(this.wins)) {
        if (!p.track || !p.frame || !p.frame.contentWindow || p.trackSent === key) continue;
        p.trackSent = key;
        p.pos = track && { at: track.position, t: performance.now(), playing: track.playing };
        p.frame.contentWindow.postMessage({ mm: 1, type: 'track', track }, '*');
      }
    };
    if (now) go();
    else this.trackTimer = setTimeout(go, 150);
  },

  // ------------------------------------------------------------------ a video (API 6)
  // The plugin says which YouTube video (an id), the player shows it over the plugin's frame,
  // always muted (the music is the player's) and never in the way of a click
  video(p, d) {
    const cmd = String(d.cmd || '');
    if (cmd === 'hide') {
      if (p.video) {
        p.video.el.style.visibility = p.video.shade.style.visibility = 'hidden';
        this.videoSend(p, { cmd: 'pause' });
      }
      return;
    }
    if (!p.video) {
      if (cmd !== 'load') return;
      this.videoMake(p);
    }
    if (cmd === 'load') {
      if (!/^[\w-]{11}$/.test(String(d.id || ''))) return;
      p.video.el.style.visibility = p.video.shade.style.visibility = '';
      this.videoSend(p, { cmd: 'load', id: String(d.id), start: Math.max(0, Number(d.start) || 0), mute: true });
    } else if (cmd === 'play' || cmd === 'pause') this.videoSend(p, { cmd });
    else if (cmd === 'seek') this.videoSend(p, { cmd, at: Math.max(0, Number(d.at) || 0) });
    else if (cmd === 'loop') this.videoSend(p, { cmd, on: d.on !== false });
  },

  videoMake(p) {
    const doc = p.frame.ownerDocument;
    const win = doc.defaultView;
    const el = doc.createElement('iframe');
    el.className = 'ext-video';
    el.src = EXT_VIDEO_PAGE;
    el.allow = 'autoplay; encrypted-media';
    el.referrerPolicy = 'strict-origin-when-cross-origin';
    el.tabIndex = -1;
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:absolute;border:0;margin:0;padding:0;pointer-events:none;background:#000';
    const box = p.frame.parentNode;
    if (win.getComputedStyle(box).position === 'static') box.style.position = 'relative';
    box.insertBefore(el, p.frame.nextSibling);
    // in full screen black over the lower third (styles.css): YouTube shows its automatic captions
    // there, as the video is muted
    const shade = doc.createElement('div');
    shade.className = 'ext-video-shade';
    el.after(shade);
    const place = () => {
      const f = p.frame;
      Object.assign(el.style, { left: `${f.offsetLeft}px`, top: `${f.offsetTop}px`, width: `${f.offsetWidth}px`, height: `${f.offsetHeight}px` });
      el.style.borderRadius = win.getComputedStyle(f).borderRadius;
    };
    place();
    const ro = new win.ResizeObserver(place);
    ro.observe(p.frame);
    ro.observe(box);
    p.video = { el, shade, ro, ready: false, queue: [] };
  },

  // Commands wait until the page has YouTube's player; of several loads only the last counts
  videoSend(p, m) {
    const v = p.video;
    if (!v) return;
    if (!v.ready) {
      if (m.cmd === 'load') v.queue = [];
      v.queue.push(m);
      return;
    }
    v.el.contentWindow.postMessage({ mm: 'yt', ...m }, EXT_VIDEO_ORIGIN);
  },

  // What the page says (ready, state, time, error) goes on to the plugin
  videoEvent(p, e) {
    const d = e.data;
    if (e.origin !== EXT_VIDEO_ORIGIN || !d || d.mm !== 'yt' || typeof d.ev !== 'string') return;
    const v = p.video;
    if (d.ev === 'ready' && !v.ready) {
      v.ready = true;
      for (const m of v.queue.splice(0)) this.videoSend(p, m);
    }
    if (!p.frame || !p.frame.contentWindow) return;
    const ev = { ev: d.ev };
    for (const k of ['state', 'id']) if (typeof d[k] === 'string') ev[k] = d[k].slice(0, 40);
    for (const k of ['at', 'length', 'code']) if (Number.isFinite(d[k])) ev[k] = d[k];
    p.frame.contentWindow.postMessage({ mm: 1, type: 'video', ...ev }, '*');
  },

  videoDrop(p) {
    if (!p.video) return;
    p.video.ro.disconnect();
    p.video.el.remove();
    p.video.shade.remove();
    p.video = null;
  },

  // Did the plugin ask for it (plugin.json "permissions", kept with its record)?
  may(id, what) {
    const r = this.rec(id);
    return !!r && extPerms(r.permissions).includes(what);
  },

  // The sound for a visualizer: a capture worklet on what plays, its port handed to the page
  async tap(p) {
    try {
      vizEnsure();
      await viz.ctx.audioWorklet.addModule('capture.worklet.js');
      if (this.wins[p.key] !== p) return;
      this.untap(p);
      const node = new AudioWorkletNode(viz.ctx, 'sampl-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      const mute = viz.ctx.createGain();
      mute.gain.value = 0;
      node.connect(mute);
      mute.connect(viz.ctx.destination);
      const ch = new MessageChannel();
      node.port.postMessage({ cmd: 'port', port: ch.port1 }, [ch.port1]);
      node.port.postMessage({ cmd: 'on', on: true });
      p.frame.contentWindow.postMessage({ mm: 1, type: 'audio', port: ch.port2 }, '*', [ch.port2]);
      p.tap = { node, mute, src: null };
      if (!viz.src && typeof hasSource === 'function' && hasSource()) vizAttach();
      this.rewire();
    } catch (err) {
      console.warn('plugin audio', err);
    }
  },

  untap(p) {
    const t = p.tap;
    if (!t) return;
    try {
      if (t.src) t.src.disconnect(t.node);
    } catch {
      /* already gone */
    }
    try {
      t.node.port.postMessage({ cmd: 'on', on: false });
      t.node.disconnect();
      t.mute.disconnect();
    } catch {
      /* already gone */
    }
    p.tap = null;
  },

  // Each tap follows whatever plays (the analyser's source changes with the song)
  rewire() {
    for (const p of Object.values(this.wins)) {
      const t = p.tap;
      if (!t || t.src === viz.src) continue;
      try {
        if (t.src) t.src.disconnect(t.node);
      } catch {
        /* already gone */
      }
      t.src = null;
      if (viz.src) {
        try {
          viz.src.connect(t.node);
          t.src = viz.src;
        } catch {
          /* not connectable */
        }
      }
    }
  },

  // While windows are open: their places kept, closed ones noticed, taps following the source
  watch() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!Object.keys(this.wins).length) {
        clearInterval(this.timer);
        this.timer = 0;
        return;
      }
      this.check();
      this.rewire();
      this.syncPos(); // moved while paused, when updateTime does not run
      for (const p of Object.values(this.wins)) this.keepBounds(p);
    }, 500);
  },

  // Windows closed by the system: gone from the list (a visualizer's switch goes off)
  check() {
    for (const p of Object.values(this.wins)) if (p.w && p.w.closed) this.closed(p);
  },

  closed(p, keepOn = false) {
    if (this.wins[p.key] !== p) return;
    if (p.winFull) p.winFull.gone();
    this.untap(p);
    this.videoDrop(p);
    if (p.voices) {
      p.voices = false;
      setTimeout(() => this.syncVoices());
    }
    if (p.listener) (p.from || window).removeEventListener('message', p.listener);
    const { [p.key]: _gone, ...rest } = this.wins;
    this.wins = rest;
    if (p.bg) return extTicker.drop(p.id);
    if (p.panel) return;
    if (p.mode === 'view' && !keepOn && !this.quitting) this.off(p.id);
    if (p.mode === 'view') this.syncPanels();
  },

  async close(key, keepOn = false) {
    const p = this.wins[key];
    if (!p) return;
    await this.keepBounds(p);
    this.shut(p);
    this.closed(p, keepOn);
  },

  shut(p) {
    this.videoDrop(p);
    if (p.bg && p.frame) p.frame.remove();
    if (p.panel && p.frame) p.frame.remove();
    if (p.overlay) p.overlay.remove();
    if (p.peek) p.peek.classList.remove('viz-peek');
    if (p.w && !p.w.closed) p.w.close();
    if (p.w && api.closeView) api.closeView(p.title);
  },

  // A new version: the page loads again
  async reload(p) {
    this.untap(p);
    try {
      p.code = await this.code(p.id);
      p.frame.srcdoc = this.srcdoc(p.mode, await this.bootText(), p.id);
    } catch {
      /* stays as it was */
    }
  },

  // ---- where each window was: settings.extWinBounds = { key: [x, y, width, height] }
  savedBounds(key) {
    const b = (state.settings.extWinBounds || {})[key];
    return Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(n)) ? b : null;
  },

  async keepBounds(p) {
    if (!p.w || p.w.closed || (p.winFull && p.winFull.el)) return;
    const b = api.viewBounds ? await api.viewBounds(p.title) : [p.w.screenX, p.w.screenY, p.w.innerWidth, p.w.innerHeight];
    if (!b || b.some((n) => !Number.isFinite(n)) || b[2] < 100 || b[3] < 60) return;
    const old = this.savedBounds(p.key);
    if (old && old.every((n, i) => n === Math.round(b[i]))) return;
    state.settings.extWinBounds = { ...(state.settings.extWinBounds || {}), [p.key]: b.map(Math.round) };
    scheduleSave();
  }
};
