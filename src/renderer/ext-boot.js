'use strict';
/*
  The runtime of an external plugin's page (extplugins.js): the page is an iframe of no origin
  (sandbox="allow-scripts"). It says hello to the player, gets { boot, code } back, offers the
  ModMelo object (register, host) and runs the plugin's code as a script of its own.
  Messages to the player: hello, ready, set { patch }, openSettings, error { message },
    activity (the mouse moved or a finger touched, now and then), press (a click or a touch), full (a double click: the full screen, or back from it),
    escape (the Escape key),
    key { key, ctrl, meta, shift } (a shortcut of the player, which does not see the keys pressed in this page),
    swipe { dx } or { down } (a quick swipe of a finger, sideways: the player changes the song in full
    screen, down: it leaves the full screen),
    track { on } (API 6: the song that plays, from now on or no more),
    variant { label } (the variant shown, for the name over the panel),
    demo { n, value } (the demo mode of the full screen: how many variants the plugin has, the one shown),
    fetch { rid, url } (API 6: a text from the web, fetched by the player),
    ticker { items, speed, full } (API 6: headlines in the player's top bar; a plugin of the type other),
    video { cmd: load (id, start) | play | pause | seek (at) | loop (on) | hide } (API 6),
    output { rid, cmd: on | scan | pick (title) | add (ref) | load, remove, params (key) | set (key, on) |
      editor (key, open) | param (key, id, v) } (API 8, an output plugin)
  Messages from the player: init { boot, code }, settings { settings }, audio { port },
    cursor { hide } (the pointer over this page, hidden over a full-screen panel),
    demo { pick: next | other } (the next or any other of the plugin's variants, not saved),
    track { track } (API 6), video { ev: ready | state | time | error, state, at, length, code, id },
    fetched { rid, ok, text, error } (API 6),
    output { rid, ok, value, error } | { ev: units (active, units, keys) | param (key, id, v, text) | open (key) } (API 8)
*/
(function () {
  let B = null; // what the player gives: id, mode, lang, theme, settings, sampleRate, strings, app
  const post = (type, data) => parent.postMessage(Object.assign({ mm: 1, type }, data || {}), '*');
  const subs = new Set();
  const voiceSubs = new Set(); // host.onVoices
  const trackSubs = new Set(); // host.onTrack
  const videoSubs = new Set(); // host.video.on
  let track; // undefined until the player says, then the song or null
  const fetches = new Map(); // host.fetch: rid → { ok, no }
  let rid = 0;
  const asks = new Map(); // host.output: rid → { ok, no }
  const outSubs = { units: new Set(), param: new Set(), open: new Set() };
  let outState = { active: false, units: [] };
  let settings = {};
  let def = null;
  let audio = null;
  const root = document.getElementById('mm-root');

  function onSettingsChange(f) { subs.add(f); }

  function fire() {
    for (const f of subs) {
      try { f(Object.assign({}, settings)); } catch (e) { console.error(e); }
    }
    tellVariant();
  }

  function fail(err) {
    const box = document.createElement('div');
    box.className = 'mm-error';
    box.textContent = (B ? B.strings.error : 'Error: {err}').replace('{err}', String((err && err.message) || err));
    document.body.appendChild(box);
    post('error', { message: String((err && err.message) || err) });
  }
  window.addEventListener('error', (e) => fail(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => fail(e.reason));

  // The sound from the player: blocks of PCM (left, right) over the port, played into an
  // AudioContext of this page through a script processor; a short queue evens out the blocks
  function ensureAudio() {
    if (audio) return audio;
    let ctx;
    try { ctx = new AudioContext({ sampleRate: B.sampleRate || undefined, latencyHint: 'interactive' }); }
    catch { ctx = new AudioContext(); }
    const q = [];
    let pos = 0;
    let queued = 0;
    const rate = ctx.sampleRate;
    const sp = ctx.createScriptProcessor(1024, 1, 2);
    sp.onaudioprocess = (e) => {
      const L = e.outputBuffer.getChannelData(0);
      const R = e.outputBuffer.getChannelData(1);
      let i = 0;
      const n = L.length;
      while (i < n && q.length) {
        const b = q[0];
        const take = Math.min(n - i, b.l.length - pos);
        L.set(b.l.subarray(pos, pos + take), i);
        R.set(b.r.subarray(pos, pos + take), i);
        i += take;
        pos += take;
        queued -= take;
        if (pos >= b.l.length) { q.shift(); pos = 0; }
      }
      if (i < n) { L.fill(0, i); R.fill(0, i); }
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    sp.connect(mute);
    mute.connect(ctx.destination);
    audio = {
      context: ctx,
      source: sp,
      push(l, r) {
        q.push({ l, r: r || l });
        queued += l.length;
        // more than a quarter of a second behind: drop the oldest, the view stays in time
        while (queued > rate / 4 && q.length > 1) { queued -= q[0].l.length - pos; q.shift(); pos = 0; }
      }
    };
    const start = () => { if (ctx.state !== 'running') ctx.resume().catch(() => {}); };
    start();
    setTimeout(() => {
      if (ctx.state === 'running') return;
      // no sound without a click in this page first (the system's rule for audio)
      const tap = document.createElement('button');
      tap.className = 'mm-start';
      tap.textContent = B.strings.start;
      tap.onclick = () => { start(); tap.remove(); };
      document.body.appendChild(tap);
      ctx.addEventListener('statechange', () => { if (ctx.state === 'running') tap.remove(); });
    }, 700);
    return audio;
  }

  window.addEventListener('message', (e) => {
    // from the page around it, or from the player that opened that window (it sends to this
    // page itself, so the message comes from the player's window)
    let ok = e.source === parent;
    try { ok = ok || (!!parent.opener && e.source === parent.opener); } catch { /* no opener */ }
    if (!ok) return;
    const d = e.data;
    if (!d || d.mm !== 1) return;
    if (d.type === 'init' && !B) {
      init(d.boot, d.code);
    } else if (d.type === 'settings') {
      settings = Object.assign({}, def && def.defaults, d.settings);
      fire();
    } else if (d.type === 'demo') {
      if (def && demo(d.pick) > 1) fire();
    } else if (d.type === 'audio' && d.port) {
      d.port.onmessage = (m) => { if (audio) audio.push(m.data.data, m.data.right); };
    } else if (d.type === 'voices') {
      for (const f of voiceSubs) {
        try { f(d.frame || null); } catch (e) { console.error(e); }
      }
    } else if (d.type === 'track') {
      track = d.track || null;
      for (const f of trackSubs) {
        try { f(track); } catch (e) { console.error(e); }
      }
    } else if (d.type === 'fetched') {
      const f = fetches.get(d.rid);
      if (f) {
        fetches.delete(d.rid);
        if (d.ok) f.ok(String(d.text || ''));
        else f.no(new Error(d.error || 'fetch failed'));
      }
    } else if (d.type === 'output') {
      if (d.ev === 'units') outState = { active: !!d.active, units: d.units || [] };
      if (d.ev) {
        const o = Object.assign({}, d);
        for (const k of ['mm', 'type', 'ev']) delete o[k];
        for (const f of outSubs[d.ev] || []) {
          try { f(o); } catch (e) { console.error(e); }
        }
        return;
      }
      const f = asks.get(d.rid);
      if (f) {
        asks.delete(d.rid);
        if (d.ok) f.ok(d.value);
        else f.no(new Error(d.error || 'failed'));
      }
    } else if (d.type === 'video') {
      const ev = Object.assign({}, d);
      delete ev.mm;
      delete ev.type;
      for (const f of videoSubs) {
        try { f(ev); } catch (e) { console.error(e); }
      }
    } else if (d.type === 'worker' && d.msg) {
      engine.onmessage(d.msg);
    } else if (d.type === 'cursor') {
      document.documentElement.style.cursor = d.hide ? 'none' : '';
      document.body.style.cursor = d.hide ? 'none' : '';
    }
  });

  // The player shows a panel's buttons while the mouse moves over it, and it does not see the
  // mouse over this page: so a word when it moves (at most every 300 ms), and the Escape key
  // (back from a full-screen panel)
  let moved = 0;
  const activity = (e) => {
    const now = Date.now();
    if (now - moved < 300) return;
    moved = now;
    post('activity', { x: e.clientX / Math.max(1, window.innerWidth) });
  };
  // What is open in the player closes. Before the activity, which shows the controls: a finger's tap
  // does something only if they showed already
  window.addEventListener('pointerdown', (e) => post('press', { touch: e.pointerType === 'touch' }), true);
  window.addEventListener('pointermove', activity, true);
  window.addEventListener('pointerdown', activity, true);
  // A double click into a visualization is the button of the full screen: the player's own full
  // screen (its look, menu and ticker), not one of this page alone, which older plugins ask for
  window.addEventListener('dblclick', (e) => {
    if (!B || B.mode !== 'view') return;
    if (e.target.closest && e.target.closest('button, input, select, textarea, a')) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    post('full');
  }, true);
  // A single click into a visualization, for the player: over the full screen its left part is the
  // last song, the middle play and pause, the right part the next song. Not one on a control of the
  // plugin's own, one the plugin took itself (preventDefault) or the end of a drag
  let down = null;
  window.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; }, true);
  window.addEventListener('click', (e) => {
    if (!B || B.mode !== 'view' || e.defaultPrevented || e.button) return;
    if (e.target.closest && e.target.closest('button, input, select, textarea, a, label')) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) return;
    post('click', { x: e.clientX / Math.max(1, window.innerWidth), y: e.clientY / Math.max(1, window.innerHeight) });
  });
  // a quick swipe of a finger, for the player (in full screen: sideways the next or the last song,
  // down back from it). Touch events: a pointer's are cancelled once the browser takes an upright
  // move for scrolling
  let touch = null;
  window.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    touch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: e.timeStamp } : null;
  }, { capture: true, passive: true });
  window.addEventListener('touchend', (e) => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x, dy = t.clientY - touch.y, dt = e.timeStamp - touch.t;
    const fromTop = touch.y < 48; // the system's own swipe, which shows its bars
    touch = null;
    if (dt > 700) return;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) post('swipe', { dx });
    else if (!fromTop && dy > 90 && dy > 2 * Math.abs(dx)) post('swipe', { down: true });
  }, { capture: true, passive: true });
  window.addEventListener('touchcancel', () => { touch = null; }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') post('escape'); }, true);
  // After a click into a visualization the keys come here: the player's shortcuts (play / pause,
  // the volume…) go on to it, but not what is typed into a field or a key the plugin took itself
  window.addEventListener('keydown', (e) => {
    if (!B || B.mode !== 'view' || e.defaultPrevented || e.altKey) return;
    if (!/^( |Arrow(Left|Right|Up|Down)|[1-8,.msrlf])$/i.test(e.key)) return;
    if (e.repeat && /^f$/i.test(e.key)) return; // held down it would go in and out
    if ((e.ctrlKey || e.metaKey) && !/^Arrow(Left|Right)$/.test(e.key)) return;
    const t = e.target;
    if (t.isContentEditable || (t.closest && t.closest('textarea, select, input:not([type=checkbox]):not([type=button])'))) return;
    e.preventDefault();
    post('key', { key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey });
  });

  const txt = (v) => (v && typeof v === 'object' ? (B && v[B.lang] != null ? v[B.lang] : v.en != null ? v.en : Object.values(v)[0]) : v == null ? '' : String(v));

  // The demo mode of the full screen (vizDemo in renderer.js): the plugin's variants are the
  // options of its field "variant" (or "preset"); one is shown without being saved. Returns how
  // many there are
  // What an option changes besides itself. The lower resolution is about the device, not the look:
  // a variant or a preset leaves it as it is
  const applied = (f, v) => {
    const patch = f.apply ? Object.assign({}, f.apply(v)) : {};
    if (f.key !== 'loRes') delete patch.loRes;
    return patch;
  };
  const variantField = () => Array.isArray(def.settings) && def.settings.find((x) => x.type === 'select' && (x.key === 'variant' || x.key === 'preset'));
  let told;
  // the name of the variant shown, without the number of its place in the list ("1 · ")
  function tellVariant() {
    if (!B || !def || B.mode !== 'view') return;
    const f = variantField();
    const o = f && (f.options || []).find((x) => x.value === settings[f.key]);
    const label = o ? txt(o.label).replace(/^\d+\s*·\s*/, '') : '';
    if (label !== told) post('variant', { label });
    told = label;
  }
  function demo(pick) {
    const f = variantField();
    const all = f ? (f.options || []).map((o) => o.value).filter((v) => v !== 'custom') : [];
    if (all.length > 1) {
      const cur = settings[f.key];
      const from = pick === 'next' ? [all[(all.indexOf(cur) + 1) % all.length]] : pick === 'other' ? all.filter((v) => v !== cur) : all;
      const v = from[Math.floor(Math.random() * from.length)];
      settings = Object.assign({}, settings, applied(f, v), { [f.key]: v });
    }
    post('demo', { n: all.length, value: f ? settings[f.key] : null });
    return all.length;
  }

  // A finger that scrolls the settings and comes over a slider does not change it: as
  // bindSlideGuard in renderer.js
  function slideGuard() {
    let g = null;
    const opt = { capture: true, passive: true };
    addEventListener('pointerdown', (e) => {
      const el = e.target;
      const page = document.scrollingElement;
      g = e.pointerType === 'touch' && el.matches && el.matches('input[type="range"]') && page.scrollHeight > page.clientHeight + 1 ? { el, value: el.value, x: e.clientX, y: e.clientY, way: '' } : null;
    }, opt);
    addEventListener('pointermove', (e) => {
      if (!g || g.way) return;
      const dx = Math.abs(e.clientX - g.x);
      const dy = Math.abs(e.clientY - g.y);
      if (Math.max(dx, dy) >= 8) g.way = dx > dy * 1.5 ? 'slide' : 'scroll';
    }, opt);
    addEventListener('pointerup', () => {
      if (!g || g.way) return;
      const { el, value, want } = g; // a tap: what the slider wanted at the touch
      g = null;
      if (want === undefined || want === value) return;
      el.value = want;
      for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
    }, opt);
    addEventListener('pointercancel', () => { if (g && !g.way) g.way = 'scroll'; }, opt);
    for (const type of ['input', 'change']) {
      addEventListener(type, (e) => {
        if (!g || e.target !== g.el || g.way === 'slide') return;
        if (g.el.value !== g.value) g.want = g.el.value;
        g.el.value = g.value;
        e.stopImmediatePropagation();
      }, true);
    }
  }
  slideGuard();

  // A settings form in the player's look from a list of fields
  function form(el, fields) {
    el.classList.add('mm-form');
    const rows = [];
    for (const f of fields) {
      const row = document.createElement('div');
      row.className = 'mm-row mm-' + f.type;
      if (f.type === 'heading') {
        row.textContent = txt(f.label);
        el.appendChild(row);
        rows.push({ f, row, sync() {} });
        continue;
      }
      const lab = document.createElement('label');
      lab.className = 'mm-label';
      lab.textContent = txt(f.label);
      if (f.hint) {
        const h = document.createElement('div');
        h.className = 'mm-hint';
        h.textContent = txt(f.hint);
        lab.appendChild(h);
      }
      row.appendChild(lab);
      let input;
      let out = null;
      const steps = [];
      const set = (v) => {
        const patch = applied(f, v);
        if (f.key && !(f.key in patch)) patch[f.key] = v;
        host.set(patch);
      };
      if (f.type === 'select') {
        input = document.createElement('select');
        for (const o of f.options || []) {
          const op = document.createElement('option');
          op.value = String(o.value);
          op.textContent = txt(o.label);
          input.appendChild(op);
        }
        input.onchange = () => {
          const o = (f.options || []).find((x) => String(x.value) === input.value);
          set(o ? o.value : input.value);
        };
        // arrows beside it: the option before and after, seen at once without opening the list
        for (const d of [-1, 1]) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'mm-step';
          b.setAttribute('aria-label', `${txt(f.label)} ${d < 0 ? '−' : '+'}`);
          b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${d < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'}"/></svg>`;
          b.onclick = () => {
            // "own settings" are no variant to look at, as in the demo mode
            const all = (f.options || []).map((o) => o.value).filter((v) => v !== 'custom' || (f.key !== 'variant' && f.key !== 'preset'));
            const at = all.findIndex((v) => String(v) === input.value);
            if (!all.length) return;
            const v = all[at < 0 ? (d < 0 ? all.length - 1 : 0) : (at + d + all.length) % all.length];
            input.value = String(v);
            set(v);
          };
          steps.push(b);
        }
      } else if (f.type === 'toggle') {
        input = document.createElement('input');
        input.type = 'checkbox';
        const sw = document.createElement('span');
        sw.className = 'mm-switch';
        sw.appendChild(input);
        sw.appendChild(document.createElement('i'));
        input.onchange = () => set(input.checked);
        row.appendChild(sw);
      } else if (f.type === 'range') {
        input = document.createElement('input');
        input.type = 'range';
        input.min = f.min; input.max = f.max; input.step = f.step || 1;
        out = document.createElement('output');
        input.oninput = () => { out.textContent = fmt(Number(input.value)); set(Number(input.value)); };
      } else if (f.type === 'color') {
        input = document.createElement('input');
        input.type = 'color';
        input.oninput = () => set(input.value);
      }
      const fmt = (v) => (f.format ? f.format(v) : String(v));
      if (input && f.type !== 'toggle') {
        const wrap = document.createElement('span');
        wrap.className = 'mm-ctl';
        wrap.appendChild(input);
        if (out) wrap.appendChild(out);
        for (const b of steps) wrap.appendChild(b);
        row.appendChild(wrap);
      }
      el.appendChild(row);
      rows.push({
        f, row,
        sync(s) {
          const v = f.value ? f.value(s) : s[f.key];
          if (f.type === 'toggle') input.checked = !!v;
          else if (v != null && document.activeElement !== input) input.value = String(v);
          if (out) out.textContent = fmt(Number(input.value));
        }
      });
    }
    const sync = (s) => {
      for (const r of rows) {
        r.row.hidden = !!(r.f.show && !r.f.show(s));
        r.sync(s);
      }
    };
    sync(settings);
    return host.onSettings(sync);
  }

  // host.output (API 8, an output plugin with the permission "vst"): the units of the player's
  // effects chain, VST3 plug-ins that the player's own host runs
  const outAsk = (cmd, o) => new Promise((ok, no) => {
    const id = ++rid;
    asks.set(id, { ok, no });
    post('output', Object.assign({ rid: id, cmd }, o));
  });
  let outOn = false;
  function outSub(kind, f) {
    outSubs[kind].add(f);
    if (!outOn) { outOn = true; post('output', { cmd: 'on' }); }
    return () => outSubs[kind].delete(f);
  }
  const output = {
    get available() { return !!(B.output && B.output.available); }, // not on phones, the web, the Mac App Store
    get latency() { return (B.output && B.output.latency) || 0; }, // ms
    get active() { return outState.active; }, // the plugin is on
    get units() { return outState.units; },
    onUnits(f) { return outSub('units', f); }, // f({ active, units, keys: whose parameters changed })
    onParam(f) { return outSub('param', f); }, // f({ key, id, v, text })
    onOpen(f) { return outSub('open', f); }, // a click on a unit's card in the player: f({ key })
    scan() { return outAsk('scan'); }, // [{ ref, name, path }]
    pick(title) { return outAsk('pick', { title }); }, // the system's dialog: { ref, path } or null
    add(ref) { return outAsk('add', { ref }); }, // the key of the new unit
    load(key) { return outAsk('load', { key }); },
    set(key, on) { return outAsk('set', { key, on: !!on }); },
    remove(key) { return outAsk('remove', { key }); },
    editor(key, open) { return outAsk('editor', { key, open: open !== false }); },
    params(key) { return outAsk('params', { key }); }, // [{ id, name, units, steps, def, flags, v, text }]
    param(key, id, v) { return outAsk('param', { key, id, v }); }
  };

  const host = {
    output,
    get id() { return B.id; },
    get mode() { return B.mode; },
    get lang() { return B.lang; },
    get theme() { return B.theme; },
    get appVersion() { return B.app; },
    get fullscreen() { return !!B.full; }, // a visualization was in full screen when this page opened
    root,
    get settings() { return Object.assign({}, settings); },
    set(patch) {
      settings = Object.assign({}, settings, patch);
      post('set', { patch });
      fire();
    },
    onSettings(f) { subs.add(f); return () => subs.delete(f); },
    openSettings() { post('openSettings'); },
    get audio() { return ensureAudio(); },
    // The voices of the chip music that plays (SID, AY), about 30 times a second: f(frame), frame
    // null when no such music plays (API 3). Returns a function that stops it.
    onVoices(f) {
      voiceSubs.add(f);
      if (voiceSubs.size === 1) post('voices', { on: true });
      return () => {
        if (voiceSubs.delete(f) && !voiceSubs.size) post('voices', { on: false });
      };
    },
    // The song that plays, now and whenever it changes or starts or stops playing: f(track),
    // track null when nothing plays (API 6). { title, artist, album, info, kind, format, archive,
    // url (an archive's or a stream's address), file, folder (a file's own name and its
    // folder's), station, duration, sub, subs (the subsong, from 0, and how many), playing }.
    // Returns a function that stops it.
    onTrack(f) {
      trackSubs.add(f);
      if (trackSubs.size === 1) post('track', { on: true });
      else if (track !== undefined) {
        try { f(track); } catch (e) { console.error(e); }
      }
      return () => {
        if (trackSubs.delete(f) && !trackSubs.size) post('track', { on: false });
      };
    },
    get track() { return track === undefined ? null : track; },
    // A YouTube video over this view, muted (API 6): load(id, { start }) shows it, hide() takes it
    // away; on(f) gets its events: { ev: 'ready' | 'state' | 'time' | 'error', state, at, length,
    // code, id }. Nothing can be drawn over it (YouTube's rules): the view shows when it is hidden.
    video: {
      load(id, o) { post('video', { cmd: 'load', id: String(id || ''), start: (o && o.start) || 0 }); },
      play() { post('video', { cmd: 'play' }); },
      pause() { post('video', { cmd: 'pause' }); },
      seek(at) { post('video', { cmd: 'seek', at }); },
      loop(on) { post('video', { cmd: 'loop', on: on !== false }); },
      hide() { post('video', { cmd: 'hide' }); },
      on(f) { videoSubs.add(f); return () => videoSubs.delete(f); }
    },
    // A text from the web, fetched by the player (API 6): also from a site that does not allow
    // pages of other addresses (CORS). Only http(s) and never an address of this computer or its
    // network. A promise of the text.
    fetch(url) {
      return new Promise((ok, no) => {
        const id = ++rid;
        fetches.set(id, { ok, no });
        post('fetch', { rid: id, url: String(url || '') });
      });
    },
    // Headlines running in the player's top bar, and at the top of a full-screen visualization
    // (API 6, a plugin of the type "other", from run): set([{ text, source, url }], { speed }),
    // speed in pixels a second; clear() takes them away. A click on one opens its url.
    // full (from ModMelo 1.9, which gives host.ticker.fonts): over a full-screen visualization as a
    // scroller of a demo: { font (one of fonts), size (px), colors (['#rrggbb', …] from the top),
    // cycle (they move), motion ('straight' | 'sine' | 'double' | 'letters'), wave, speed (px, px/s) }
    // top (from ModMelo 1.9.2, which gives host.ticker.margin): the space over them there, 0 to 300 px
    ticker: {
      set(items, o) { post('ticker', { items: Array.isArray(items) ? items : [], speed: o && o.speed, top: o && o.top, full: o && o.full }); },
      fonts: ['amiga', 'c64', 'demo', 'block', 'text'],
      margin: true,
      clear() { post('ticker', { items: [] }); }
    },
    t: txt,
    ui: { form }
  };

  window.ModMelo = {
    apiVersion: 8,
    register(d) {
      if (def || !d) return;
      def = d;
      settings = Object.assign({}, d.defaults, B.settings);
      try {
        if (B.mode === 'settings') {
          if (typeof d.settings === 'function') d.settings(host);
          else if (Array.isArray(d.settings)) form(root, d.settings);
        } else if (B.mode === 'background') {
          // a plugin of the type "other" or "output": runs as long as it is on (API 6)
          if (typeof d.run === 'function') d.run(host);
        } else if (B.mode === 'input') {
          if (!d.input || typeof d.input.open !== 'function') throw new Error('not an input plugin');
        } else if (typeof d.view === 'function') {
          // the demo mode shows only what has variants; the player takes another plugin then
          if (B.demo && demo('random') < 2) return;
          tellVariant();
          d.view(host);
        }
      } catch (e) { fail(e); }
    }
  };
  // ------------------------------------------------------------------ input plugins
  // The page of an input plugin speaks to the player as its other engines do (chip.worker.js):
  // load / start / seek / limit / stop come as messages, the sound goes to the player's audio
  // worklet over the "feed" port in blocks of PCM. The plugin gives a player of the song:
  //   input.open(bytes, { ext, sampleRate, filename, settings, report }) -> (a promise of)
  //   { subs, duration (s, 0 = unknown), info, start(sub), render(left, right, frames) -> frames
  //   made (0 = the end), seek(t)? (may return a promise), settings(settings)? }
  //   report({ duration }): a length found out later (the player shows it, the song ends there)
  const engine = (function () {
    const BLOCK = 4096;
    let feed = null;
    let pl = null;
    let rate = 48000;
    let gen = 0;
    let frames = 0;
    let limitFrames = 0;
    let fadeFrames = 0;
    let ended = true;
    let known = false;
    let cfg = { limit: 180, fade: 4 };
    let cur = { sub: 0, subs: 1, duration: 0, info: {} };
    let busy = false; // an asynchronous seek is under way: no sound meanwhile
    let loadGen = 0;
    let loop = false; // repeat one: the song goes on over its end without a gap
    let made = 0;     // frames since the song started: with none it cannot start again
    let quiet = 0;    // frames of silence at the end of what was rendered
    const toPlayer = (msg) => post('worker', { msg });

    function applyLimit() {
      const d = pl && pl.duration > 0 ? pl.duration : 0;
      known = d > 0;
      const len = known ? d : cfg.limit;
      limitFrames = Math.round(len * rate);
      fadeFrames = known ? 0 : Math.round(Math.min(cfg.fade, len / 4) * rate);
      cur.duration = len;
    }
    // As chip.worker.js: a song without a length plays on, any other starts again right after
    // its last sample (a plugin with neither start nor a seek of its own cannot: the app does it)
    function goRound(stopped) {
      if (!loop || !made) return false;
      if (stopped || known || quiet >= Math.min(2 * rate, frames)) {
        if (!pl.start) return false;
        pl.start(cur.sub);
        made = quiet = 0;
      }
      if (frames) feed.postMessage({ cmd: 'loop', gen });
      frames = 0;
      return true;
    }
    function flush(base) {
      quiet = 0;
      made = base > 0 ? 1 : 0;
      gen++;
      if (feed) feed.postMessage({ cmd: 'flush', gen, base });
    }
    function start(sub) {
      if (!pl) return;
      const subs = Math.max(1, pl.subs | 0 || 1);
      if (!(sub >= 0 && sub < subs)) sub = 0;
      if (pl.start) pl.start(sub);
      frames = 0;
      ended = false;
      cur = { sub, subs, duration: 0, info: pl.info || {} };
      applyLimit();
      toPlayer({ cmd: 'meta', sub, subs, duration: cur.duration, known, info: cur.info });
      flush(0);
    }
    function render(want) {
      if (!pl || ended || !feed || busy) return;
      let left = want;
      while (left > 0 && !ended) {
        const n = Math.min(BLOCK, left, limitFrames - frames);
        let got = 0;
        const Lb = new Float32Array(Math.max(1, n));
        const Rb = new Float32Array(Math.max(1, n));
        if (n > 0) {
          try { got = pl.render(Lb, Rb, n) | 0; } catch (e) { fail(e); got = 0; }
        }
        if (got <= 0) {
          if (goRound(n > 0)) continue;
          ended = true;
          feed.postMessage({ cmd: 'eos', gen });
          break;
        }
        const data = new Float32Array(got * 2);
        const fadeStart = limitFrames - fadeFrames;
        if (loop) {
          let lo = Lb[0], hi = Lb[0], lo2 = Rb[0], hi2 = Rb[0];
          for (let i = 1; i < got; i++) {
            lo = Math.min(lo, Lb[i]); hi = Math.max(hi, Lb[i]);
            lo2 = Math.min(lo2, Rb[i]); hi2 = Math.max(hi2, Rb[i]);
          }
          quiet = hi - lo < 0.002 && hi2 - lo2 < 0.002 ? quiet + got : 0;
        }
        for (let i = 0; i < got; i++) {
          let g = 1;
          if (fadeFrames && !loop && frames + i >= fadeStart) g = Math.max(0, (limitFrames - frames - i) / fadeFrames);
          data[i * 2] = Lb[i] * g;
          data[i * 2 + 1] = Rb[i] * g;
        }
        frames += got;
        made += got;
        left -= got;
        feed.postMessage({ cmd: 'chunk', gen, data }, [data.buffer]);
      }
    }
    async function load(d) {
      rate = d.sampleRate || 48000;
      cfg = { limit: d.limit || 180, fade: d.fade == null ? 4 : d.fade };
      if (pl && pl.close) { try { pl.close(); } catch { /* gone */ } }
      pl = null;
      const my = ++loadGen;
      // a length found out later: shown, and the song ends there
      const report = (m) => {
        if (my !== loadGen || !pl || !m || !(m.duration > 0)) return;
        pl.duration = m.duration;
        applyLimit();
        toPlayer({ cmd: 'meta', sub: cur.sub, subs: cur.subs, duration: cur.duration, known, info: cur.info, keep: true });
      };
      const got = await def.input.open(new Uint8Array(d.buf), { ext: d.ext || '', sampleRate: rate, filename: d.filename || '', settings: Object.assign({}, settings), report });
      if (my !== loadGen) return;
      if (!got || typeof got.render !== 'function') throw new Error('The plugin cannot play this file');
      pl = got;
      start(Number.isInteger(d.sub) ? d.sub : 0);
    }
    async function seek(t) {
      if (!pl) return;
      t = Math.max(0, Math.min(t, cur.duration - 0.25));
      if (pl.seek) {
        const r = pl.seek(t);
        if (r && typeof r.then === 'function') {
          busy = true;
          gen++; // what was asked for before is of no use now
          try { await r; } finally { busy = false; }
        }
      } else {
        // no seek of its own: from the start, the sound up to t made and dropped
        if (pl.start) pl.start(cur.sub);
        const L = new Float32Array(BLOCK);
        const R = new Float32Array(BLOCK);
        let skip = Math.round(t * rate);
        while (skip > 0) {
          const got = pl.render(L, R, Math.min(BLOCK, skip)) | 0;
          if (got <= 0) break;
          skip -= got;
        }
      }
      frames = Math.round(t * rate);
      ended = false;
      flush(t);
    }
    // the plugin's settings changed while it plays
    onSettingsChange((s) => { if (pl && pl.settings) pl.settings(s); });

    return {
      onmessage(d) {
        try {
          switch (d.cmd) {
            case 'feed':
              feed = d.port;
              feed.onmessage = (ev) => { if (ev.data.cmd === 'need' && ev.data.gen === gen) render(ev.data.frames); };
              break;
            case 'load':
              load(d).catch((err) => toPlayer({ cmd: 'error', message: String((err && err.message) || err) }));
              break;
            case 'start': start(d.sub); break;
            case 'seek':
              seek(d.t).catch((err) => toPlayer({ cmd: 'error', message: String((err && err.message) || err) }));
              break;
            case 'loop': loop = !!d.on; break;
            case 'limit':
              cfg = { limit: d.limit, fade: d.fade == null ? cfg.fade : d.fade };
              if (pl && !known) {
                applyLimit();
                toPlayer({ cmd: 'meta', sub: cur.sub, subs: cur.subs, duration: cur.duration, known, info: cur.info });
              }
              break;
            case 'stop':
              ended = true;
              flush(0);
              break;
            default:
          }
        } catch (err) {
          toPlayer({ cmd: 'error', message: String((err && err.message) || err) });
        }
      }
    };
  })();

  // The plugin's code: a script of this page (blob:), run once the player sent it
  function init(boot, code) {
    B = boot;
    // a view: a sideways swipe is the player's (above), not the page's to pan
    if (B.mode === 'view') document.documentElement.style.touchAction = 'pan-y';
    settings = Object.assign({}, B.settings);
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const s = document.createElement('script');
    s.src = url;
    s.onload = () => { URL.revokeObjectURL(url); post('ready'); };
    s.onerror = () => fail('the plugin could not be loaded');
    document.head.appendChild(s);
  }

  post('hello');
})();
