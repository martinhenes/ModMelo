/* ==========================================================================
   ModMelo plugin: RSS Ticker
   Headlines of RSS and Atom feeds running in the player's top bar, and at the top of the screen
   over a full-screen visualization: the news and the live shows of SLAY Radio, the scene news,
   releases and events of CSDb, and feeds of your own. The items of the feeds take turns; a click
   on one opens it. A plugin of the type "other" (API 6): it runs in the background while it is
   on (run), the player fetches the feeds for it (host.fetch, as the sites allow no other pages)
   and shows the ticker (host.ticker). Over a full-screen visualization the player can draw it as
   a scroller of a demo of the Amiga or the C64 (host.ticker.set: full, from ModMelo 1.9).
   Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // the feeds to choose from: id, group, its short name in the ticker, its name, its address
  const FEEDS = [
    { id: 'slayNews', group: 'slay', tag: 'SLAY Radio', label: L('News', 'Novinky'), url: 'https://www.slayradio.org/rss.php/news.xml', on: true },
    { id: 'slayShows', group: 'slay', tag: 'SLAY Live', label: L('Live shows coming', 'Nadcházející živé pořady'), url: 'https://www.slayradio.org/rss.php/shows.xml', on: true },
    { id: 'slayArchive', group: 'slay', tag: 'SLAY Archive', label: L('Archive of the live shows', 'Archiv živých pořadů'), url: 'https://www.slayradio.org/rss.php/show_archive.xml', on: false },
    { id: 'csdbNews', group: 'csdb', tag: 'CSDb', label: L('C64 scene news', 'Novinky ze scény C64'), url: 'https://csdb.dk/rss/scenenews.php', on: true },
    { id: 'csdbReleases', group: 'csdb', tag: 'CSDb Release', label: L('Latest releases', 'Nejnovější vydání'), url: 'https://feeds2.feedburner.com/Csdb-LatestReleases', on: true },
    { id: 'csdbAdditions', group: 'csdb', tag: 'CSDb New', label: L('Latest additions', 'Nové přírůstky'), url: 'https://csdb.dk/rss/latestadditions.php?type=release', on: false },
    { id: 'csdbEvents', group: 'csdb', tag: 'CSDb Event', label: L('Upcoming events', 'Nadcházející akce'), url: 'https://csdb.dk/rss/upcomingevents.php', on: true },
    { id: 'csdbForum', group: 'csdb', tag: 'CSDb Forum', label: L('Latest forum posts', 'Nejnovější příspěvky ve fóru'), url: 'https://feeds.feedburner.com/Csdb-LatestForumPosts', on: false },
    { id: 'csdbComments', group: 'csdb', tag: 'CSDb Comment', label: L('Latest user comments', 'Nejnovější komentáře'), url: 'https://csdb.dk/rss/latestcomments.php', on: false }
  ];

  const DEFAULTS = Object.assign(
    {
      own: [], // [{ url, name }]
      perFeed: 6,
      days: 14,
      refresh: 15,
      speed: 60,
      tags: true,
      // over a full-screen visualization (LOOKS)
      look: 'plain',
      font: 'amiga',
      size: 48,
      bars: 'copper',
      c1: '#ff2a00',
      c2: '#ffe600',
      c3: '#ffffff',
      cycle: false,
      motion: 'sine',
      wave: 36,
      fspeed: 200
    },
    Object.fromEntries(FEEDS.map((f) => [`f_${f.id}`, f.on]))
  );

  // ------------------------------------------------------------------ reading a feed
  // the text of a title: tags away, entities read (also those escaped twice, "&amp;amp;")
  function plain(s) {
    let t = String(s || '');
    for (let i = 0; i < 2 && /&[#\w]+;|<[a-z/!]/i.test(t); i++) {
      t = new DOMParser().parseFromString(`<!doctype html><body>${t}`, 'text/html').body.textContent || '';
    }
    return t.replace(/\s+/g, ' ').trim();
  }
  // a name without the signs a page puts in front ("○ News")
  const bare = (s) => plain(s).replace(/^[^\p{L}\p{N}]+/u, '').trim();

  const first = (el, names) => {
    for (const n of names) {
      const x = el.getElementsByTagName(n)[0];
      if (x) return x;
    }
    return null;
  };

  // { items: [{ title, url, date }], title, feeds: [{ title, url }] (a page that names feeds) }
  function parse(text, base) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const out = { items: [], title: '', feeds: [] };
    if (!doc.getElementsByTagName('parsererror').length) {
      const ch = first(doc, ['channel', 'feed']);
      if (ch) {
        const t = Array.from(ch.children).find((c) => c.localName === 'title');
        out.title = plain(t && t.textContent);
      }
      for (const it of Array.from(doc.getElementsByTagName('item')).concat(Array.from(doc.getElementsByTagName('entry')))) {
        const t = first(it, ['title']);
        let url = '';
        const links = Array.from(it.getElementsByTagName('link'));
        const alt = links.find((l) => l.getAttribute('href') && (!l.getAttribute('rel') || l.getAttribute('rel') === 'alternate'));
        if (alt) url = alt.getAttribute('href');
        else if (links[0]) url = links[0].textContent.trim();
        if (!url) {
          const g = first(it, ['guid']);
          if (g && /^https?:\/\//.test(g.textContent.trim())) url = g.textContent.trim();
        }
        const d = first(it, ['pubDate', 'published', 'updated', 'dc:date', 'date']);
        const date = d ? Date.parse(d.textContent.trim()) : NaN;
        const title = plain(t && t.textContent);
        if (title) out.items.push({ title, url: abs(url, base), date: Number.isFinite(date) ? date : 0 });
      }
      return out;
    }
    // a web page: the feeds it names (<link rel="alternate" type="application/rss+xml">)
    const page = new DOMParser().parseFromString(text, 'text/html');
    for (const l of page.querySelectorAll('link[rel~="alternate"][href]')) {
      const type = (l.getAttribute('type') || '').toLowerCase();
      if (!/rss|atom|xml/.test(type)) continue;
      out.feeds.push({ title: bare(l.getAttribute('title')) || l.getAttribute('href'), url: abs(l.getAttribute('href'), base) });
    }
    if (!out.feeds.length) {
      for (const a of page.querySelectorAll('a[href]')) {
        const h = a.getAttribute('href');
        if (/\.(rss|xml)(\?|$)|rss\.php|\/feed\/?$|\/rss\/?$/i.test(h) && !/^#/.test(h)) out.feeds.push({ title: bare(a.textContent) || h, url: abs(h, base) });
      }
    }
    const seen = new Set();
    out.feeds = out.feeds.filter((f) => /^https?:\/\//.test(f.url) && f.url !== base && !seen.has(f.url) && seen.add(f.url)).slice(0, 20);
    return out;
  }

  function abs(u, base) {
    try {
      return new URL(String(u || ''), base).href;
    } catch {
      return '';
    }
  }

  const hostOf = (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return u;
    }
  };

  // the feeds that are on: the chosen ones and your own
  function chosen(s) {
    const list = FEEDS.filter((f) => s[`f_${f.id}`]).map((f) => ({ url: f.url, tag: f.tag }));
    for (const o of Array.isArray(s.own) ? s.own : []) if (o && o.url) list.push({ url: o.url, tag: o.name || hostOf(o.url) });
    return list;
  }

  // ------------------------------------------------------------------ over the full screen
  // The colours of the letters from the top down
  const BARS = {
    copper: ['#5a0800', '#c22400', '#ff7a00', '#ffe27a', '#ffffff', '#ffe27a', '#ff7a00', '#a01800'],
    c64: ['#352879', '#6c5eb5', '#70a4b2', '#9ad284', '#ffffff', '#9ad284', '#70a4b2', '#6c5eb5'],
    chrome: ['#1b3f8f', '#6fb1ff', '#e9f6ff', '#ffffff', '#3a2210', '#a8622a', '#ffc98a', '#fff3dc'],
    fire: ['#fff7c0', '#ffe000', '#ff8a00', '#f02a00', '#7a0010'],
    ice: ['#ffffff', '#b8f2ff', '#38b8ff', '#1450e0', '#1a1470'],
    rainbow: ['#ff3040', '#ff9a00', '#ffee00', '#30e050', '#20c8ff', '#5060ff', '#d040ff'],
    white: ['#ffffff']
  };
  // whole looks: what each sets
  const LOOKS = {
    plain: {},
    amiga: { font: 'amiga', size: 64, bars: 'copper', cycle: false, motion: 'sine', wave: 44, fspeed: 240 },
    c64: { font: 'c64', size: 48, bars: 'c64', cycle: true, motion: 'letters', wave: 20, fspeed: 180 },
    cracktro: { font: 'demo', size: 80, bars: 'chrome', cycle: false, motion: 'straight', wave: 0, fspeed: 300 },
    rainbow: { font: 'demo', size: 64, bars: 'rainbow', cycle: true, motion: 'double', wave: 60, fspeed: 260 },
    custom: {}
  };
  // what the player draws, or nothing for its own line of headlines
  function fullLook(s) {
    if (!LOOKS[s.look] || s.look === 'plain') return null;
    const colors = BARS[s.bars] || [s.c1, s.c2, s.c3];
    return { font: s.font, size: Number(s.size), colors, cycle: !!s.cycle, motion: s.motion, wave: Number(s.wave), speed: Number(s.fspeed) };
  }

  // ------------------------------------------------------------------ settings
  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const toggles = (group) => FEEDS.filter((f) => f.group === group).map((f) => ({ key: `f_${f.id}`, type: 'toggle', label: f.label }));
  const FEED_FIELDS = [{ type: 'heading', label: L('SLAY Radio', 'SLAY Radio') }, ...toggles('slay'), { type: 'heading', label: L('CSDb – the C64 scene', 'CSDb – scéna C64') }, ...toggles('csdb')];
  const TICKER_FIELDS = [
    { type: 'heading', label: L('The ticker', 'Ticker') },
    { key: 'speed', type: 'range', label: L('Speed', 'Rychlost'), min: 20, max: 160, step: 5, format: (v) => `${v} px/s` },
    { key: 'perFeed', type: 'range', label: L('Items from each feed', 'Položek z každého kanálu'), min: 1, max: 20, step: 1, format: (v) => `${v}` },
    { key: 'days', type: 'range', label: L('No older than', 'Ne starší než'), min: 1, max: 90, step: 1, format: (v) => `${v} d`, hint: L('Items of feeds without dates always show', 'Položky kanálů bez data se ukazují vždy') },
    { key: 'refresh', type: 'select', label: L('Feeds read again', 'Kanály se načtou znovu'), options: [opt(5, 'Every 5 minutes', 'Každých 5 minut'), opt(15, 'Every 15 minutes', 'Každých 15 minut'), opt(30, 'Every 30 minutes', 'Každých 30 minut'), opt(60, 'Every hour', 'Každou hodinu')] },
    { key: 'tags', type: 'toggle', label: L('With the name of the feed', 'S názvem kanálu') }
  ];

  const shown = (s) => s.look !== 'plain';
  // a change of one of them makes the look one of your own
  const own = (f) => Object.assign({ show: shown, apply: (v) => ({ [f.key]: v, look: 'custom' }) }, f);
  const colour = (key, en, cs) => own({ key, type: 'color', label: L(en, cs), show: (s) => shown(s) && s.bars === 'custom' });
  const FULL_FIELDS = [
    { type: 'heading', label: L('Over a full-screen visualization', 'Přes vizualizaci v celé obrazovce') },
    {
      key: 'look', type: 'select', label: L('Look', 'Vzhled'), apply: (v) => Object.assign({ look: v }, LOOKS[v]),
      options: [opt('plain', 'Plain line', 'Obyčejný řádek'), opt('amiga', 'Amiga demo', 'Amiga demo'), opt('c64', 'C64 demo', 'C64 demo'), opt('cracktro', 'Cracktro', 'Cracktro'), opt('rainbow', 'Rainbow', 'Duha'), opt('custom', 'Custom', 'Vlastní')]
    },
    own({ key: 'font', type: 'select', label: L('Font', 'Písmo'), options: [opt('amiga', 'Amiga Topaz', 'Amiga Topaz'), opt('c64', 'Commodore 64', 'Commodore 64'), opt('demo', 'Demo (rounded)', 'Demo (zaoblené)'), opt('block', 'Block letters', 'Tučné hůlkové'), opt('text', 'Plain', 'Obyčejné')] }),
    own({ key: 'size', type: 'range', label: L('Size', 'Velikost'), min: 16, max: 160, step: 16, format: (v) => `${v} px` }),
    own({ key: 'bars', type: 'select', label: L('Gradient', 'Přechod'), options: [opt('copper', 'Copper', 'Copper'), opt('c64', 'C64', 'C64'), opt('chrome', 'Chrome', 'Chrom'), opt('fire', 'Fire', 'Oheň'), opt('ice', 'Ice', 'Led'), opt('rainbow', 'Rainbow', 'Duha'), opt('white', 'White', 'Bílá'), opt('custom', 'Custom', 'Vlastní')] }),
    colour('c1', 'Top colour', 'Barva nahoře'),
    colour('c2', 'Middle colour', 'Barva uprostřed'),
    colour('c3', 'Bottom colour', 'Barva dole'),
    own({ key: 'cycle', type: 'toggle', label: L('Moving colours', 'Barvy v pohybu') }),
    own({ key: 'motion', type: 'select', label: L('Movement', 'Pohyb'), options: [opt('straight', 'Straight', 'Rovně'), opt('sine', 'Sine', 'Sinus'), opt('double', 'Double sine', 'Dvojitý sinus'), opt('letters', 'Bouncing letters', 'Skákající písmena')] }),
    own({ key: 'wave', type: 'range', label: L('Height of the wave', 'Výška vlny'), min: 0, max: 160, step: 4, format: (v) => `${v} px`, show: (s) => shown(s) && s.motion !== 'straight' }),
    own({ key: 'fspeed', type: 'range', label: L('Speed', 'Rychlost'), min: 60, max: 800, step: 20, format: (v) => `${v} px/s` })
  ];

  function style(host) {
    const th = host.theme || {};
    const css = document.createElement('style');
    css.textContent = `
      .rs-box { padding: 4px 0 14px; font: 13px/1.35 ${th.font || 'system-ui'}; color: ${th.text || '#eceef2'}; }
      .rs-h { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: ${th.text3 || '#6b7080'}; margin: 14px 0 8px; }
      .rs-row { display: flex; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 1px solid ${th.line || '#24272f'}; }
      .rs-row .n { flex: 1; min-width: 0; }
      .rs-row .n b { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rs-row .n span { display: block; color: ${th.text3 || '#6b7080'}; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rs-add { display: grid; grid-template-columns: 1fr auto; gap: 6px; margin-top: 8px; }
      .rs-add input { min-width: 0; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid ${th.line2 || '#30343e'}; background: ${th.panel2 || '#1a1d23'}; color: inherit; font: inherit; }
      .rs-add input.name { grid-column: 1; }
      .rs-btn { height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid ${th.line2 || '#30343e'}; background: ${th.panel || '#14161b'}; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; }
      .rs-btn.x { height: 26px; padding: 0 9px; }
      .rs-msg { margin-top: 8px; color: ${th.text2 || '#a3a8b4'}; font-size: 12px; }
      .rs-msg.bad { color: ${th.danger || '#ff5c6c'}; }
      .rs-found { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
    `;
    document.head.appendChild(css);
  }

  ModMelo.register({
    defaults: DEFAULTS,

    // ---------------------------------------------------------------- in the background
    run(host) {
      let S = host.settings;
      let timer = 0, gen = 0;
      let shownNow = []; // the headlines as they run
      const kept = new Map(); // url → items read last time (kept when a feed fails)

      async function read(feed) {
        try {
          const got = parse(await host.fetch(feed.url), feed.url);
          kept.set(feed.url, got.items);
          return got.items;
        } catch {
          return kept.get(feed.url) || [];
        }
      }

      function show() {
        if (shownNow.length) host.ticker.set(shownNow, { speed: Number(S.speed) || 60, full: fullLook(S) });
        else host.ticker.clear();
      }

      async function update() {
        clearTimeout(timer);
        const my = ++gen;
        const feeds = chosen(S);
        const lists = await Promise.all(feeds.map(read));
        if (my !== gen) return;
        const old = Date.now() - (Number(S.days) || 14) * 86400e3;
        const per = Math.max(1, Number(S.perFeed) || 6);
        // each feed's newest, then the feeds take turns
        const queues = lists.map((items, i) =>
          items
            .filter((x) => !x.date || x.date >= old)
            .sort((a, b) => b.date - a.date)
            .slice(0, per)
            .map((x) => ({ text: x.title, url: x.url, source: S.tags ? feeds[i].tag : '' }))
        );
        const out = [];
        for (let k = 0; k < per; k++) for (const q of queues) if (q[k]) out.push(q[k]);
        shownNow = out;
        show();
        timer = setTimeout(update, Math.max(5, Number(S.refresh) || 15) * 60e3);
      }

      let soon = 0;
      // what the feeds are read by; the rest is only the look, shown at once
      const what = (s) => JSON.stringify([chosen(s), s.perFeed, s.days, s.refresh, s.tags]);
      host.onSettings((s) => {
        const same = what(s) === what(S);
        S = s;
        if (same) return show();
        clearTimeout(soon);
        soon = setTimeout(update, 600);
      });
      update();
    },

    // ---------------------------------------------------------------- settings
    settings(host) {
      style(host);
      const T = (en, cs) => host.t(L(en, cs));
      const root = host.root;
      // (a player that draws them: ModMelo 1.9); first when opened from the full screen
      const looks = document.createElement('div');
      looks.style.margin = host.fullscreen ? '0 0 18px' : '18px 0 0';
      if (host.ticker.fonts) host.ui.form(looks, FULL_FIELDS);
      if (host.fullscreen) root.appendChild(looks);
      const top = document.createElement('div');
      root.appendChild(top);
      host.ui.form(top, FEED_FIELDS);

      // your own feeds
      const box = document.createElement('div');
      box.className = 'rs-box';
      root.appendChild(box);
      const h = document.createElement('div');
      h.className = 'rs-h';
      h.textContent = T('Feeds of your own', 'Vlastní kanály');
      const list = document.createElement('div');
      // no <form>: a sandboxed page without allow-forms never sends one (no submit event)
      const form = document.createElement('div');
      form.className = 'rs-add';
      const url = document.createElement('input');
      url.type = 'text';
      url.inputMode = 'url';
      url.spellcheck = false;
      url.autocapitalize = 'off';
      url.placeholder = T('Address of a feed or of a page with feeds', 'Adresa kanálu nebo stránky s kanály');
      const name = document.createElement('input');
      name.className = 'name';
      name.placeholder = T('Its name in the ticker (not needed)', 'Název v tickeru (nemusí být)');
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'rs-btn';
      add.textContent = T('Add', 'Přidat');
      form.append(url, add, name);
      const msg = document.createElement('div');
      msg.className = 'rs-msg';
      box.append(h, list, form, msg);

      const own = () => (Array.isArray(host.settings.own) ? host.settings.own : []);
      function paint() {
        list.textContent = '';
        for (const [i, o] of own().entries()) {
          const row = document.createElement('div');
          row.className = 'rs-row';
          const n = document.createElement('div');
          n.className = 'n';
          const b = document.createElement('b');
          b.textContent = o.name || hostOf(o.url);
          const sp = document.createElement('span');
          sp.textContent = o.url;
          n.append(b, sp);
          const x = document.createElement('button');
          x.type = 'button';
          x.className = 'rs-btn x';
          x.textContent = T('Remove', 'Odebrat');
          x.onclick = () => {
            const next = own().slice();
            next.splice(i, 1);
            host.set({ own: next });
            paint();
          };
          row.append(n, x);
          list.appendChild(row);
        }
      }

      function keep(u, title) {
        if (own().some((o) => o.url === u)) return say(T('That feed is in the list already.', 'Ten kanál už v seznamu je.'), true);
        // a short name of a page's feed ("News") with its site: "slayradio.org News"
        let n = name.value.trim() || bare(title);
        if (!name.value.trim() && (!n || n.length < 12) && !n.toLowerCase().includes(hostOf(u).split('.')[0])) n = [hostOf(u), n].filter(Boolean).join(' ');
        host.set({ own: own().concat([{ url: u, name: (n || hostOf(u)).slice(0, 40) }]) });
        url.value = '';
        name.value = '';
        paint();
      }
      function say(text, bad) {
        msg.textContent = text;
        msg.classList.toggle('bad', !!bad);
      }

      const enter = (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          submit();
        }
      };
      url.addEventListener('keydown', enter);
      name.addEventListener('keydown', enter);
      add.onclick = () => submit();
      const submit = async () => {
        let u = url.value.trim();
        if (!u) return;
        if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
        say(T('Reading it…', 'Načítám…'));
        let got;
        try {
          got = parse(await host.fetch(u), u);
        } catch (err) {
          return say(T('It could not be read: ', 'Nedá se načíst: ') + err.message, true);
        }
        if (got.items.length) {
          say(T(`${got.items.length} items: added.`, `${got.items.length} položek: přidáno.`));
          return keep(u, got.title);
        }
        if (!got.feeds.length) return say(T('No feed there.', 'Žádný kanál tam není.'), true);
        // a page with feeds: they are offered
        say(T('The page names these feeds:', 'Stránka nabízí tyto kanály:'));
        const found = document.createElement('div');
        found.className = 'rs-found';
        for (const f of got.feeds) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'rs-btn';
          b.style.textAlign = 'left';
          b.textContent = `+ ${f.title}`;
          b.onclick = () => {
            found.remove();
            say('');
            keep(f.url, f.title);
          };
          found.appendChild(b);
        }
        msg.appendChild(found);
      };
      paint();

      const bottom = document.createElement('div');
      root.appendChild(bottom);
      host.ui.form(bottom, TICKER_FIELDS);
      if (!host.fullscreen) root.appendChild(looks);
    },

    _test: { parse, plain, chosen, fullLook, FEEDS }
  });
})();
