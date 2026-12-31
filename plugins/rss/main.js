/* ==========================================================================
   ModMelo plugin: RSS Ticker
   Headlines of RSS and Atom feeds running in the player's top bar, and at the top of the screen
   over a full-screen visualization: the news and the live shows of SLAY Radio, the scene news,
   releases and events of CSDb, retro gaming sites to pick from a list (CATALOG), and feeds of your
   own. The items of the feeds take turns; a click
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

  // Retro gaming sites, podcasts and blogs to pick from (after Feedspot's list of retro gaming
  // feeds; each one read and checked on 2026-12-31): its name, its address, words it is found by
  // too, and the year of its last item when that was before 2026. One picked goes to `own`.
  const CATALOG = [
    ['Retronauts', 'https://retronauts.com/feed', 'podcast'],
    ['Retro Gaming Magazine', 'https://feeds.feedburner.com/RetroGamingMagazine', 'news', 2022],
    ['Old School Gamer Magazine', 'https://www.oldschoolgamermagazine.com/feed/', 'news'],
    ['Racketboy', 'https://feeds.feedburner.com/RetrogamingWithRacketboy', 'retrogaming with', 2023],
    ['Vintage Computing and Gaming', 'https://www.vintagecomputing.com/index.php/feed', 'computers'],
    ['Armchair Arcade', 'https://armchairarcade.com/feed/', ''],
    ['Indie Retro News', 'https://www.indieretronews.com/feeds/posts/default?alt=rss', 'amiga c64 spectrum homebrew'],
    ['Blast Processing!', 'https://www.blast-processing.com/feeds/posts/default', 'sega', 2024],
    ['Retromash', 'https://retromash.com/blog/feed/', 'blog'],
    ['RF Generation', 'https://www.rfgeneration.com/news/blog.rss', 'news collecting'],
    ['Retro Dodo', 'https://retrododo.com/feed/', 'news handheld'],
    ['The Retro Hour', 'https://theretrohour.com/feed/', 'podcast'],
    ['Arcade Attack', 'https://www.arcadeattack.co.uk/feed/', 'podcast interviews'],
    ['Pixelated Audio', 'https://pixelatedaudio.com/feed/', 'podcast game music vgm'],
    ['Retro Gaming Discussion Show', 'https://retrogamingdailyshow.libsyn.com/rss', 'podcast'],
    ['Retro Game Corps', 'https://retrogamecorps.com/feed/', 'handheld emulation', 2025],
    ['Retrolize', 'https://retrolize.co.uk/blogs/retro-blog.atom', 'handheld emulation'],
    ['The Arcade Blogger', 'https://arcadeblogger.com/feed/', 'coin-op atari'],
    ['Classic Game Fest', 'https://classicgamefest.com/feed/', 'event'],
    ['The Dreamcast Junkyard', 'https://www.thedreamcastjunkyard.co.uk/feeds/posts/default', 'sega'],
    ['Famicomblog', 'https://famicomblog.blogspot.com/feeds/posts/default?alt=rss', 'nintendo nes', 2021],
    ['Commodore 64 blog', 'https://c64blog.wordpress.com/feed/', 'c64', 2021],
    ['The Year of Retro Gaming', 'https://retro2011.blogspot.com/feeds/posts/default?alt=rss', '2011 project', 2021],
    ['RetroGame Man', 'https://retrogameman.com/feed/', 'reviews', 2021],
    ['Juicy Game Reviews', 'https://www.juicygamereviews.com/retro-game-reviews/feed', 'retro'],
    ['Old School Game Blog', 'https://oldschoolgameblog.com/feed/', 'amiga'],
    ['The Retro Gamer', 'https://iplayoldgames.wordpress.com/feed/', 'i play old games', 2019],
    ['MyGamerXP', 'https://www.mygamerxp.com/feed/', '', 2019],
    ["It's a Pixel THING", 'https://feeds.feedburner.com/PixelThing', 'blog'],
    ['Classic-Games.net', 'https://www.classic-games.net/feed/', 'reviews'],
    ['GamesNostalgia', 'https://gamesnostalgia.com/rss2.xml', 'dos amiga abandonware'],
    ['Retro Garden', 'https://www.retrogarden.co.uk/feed/', 'news', 2025],
    ['Retro Games Collector', 'https://www.retrogamescollector.com/feed/', 'collecting', 2025],
    ['Retro Megabit', 'https://retromegabit.com/feed/', 'collecting'],
    ['Retro Gaming Collector', 'https://retrogamingcollector.blogspot.in/feeds/posts/default', 'collecting', 2020],
    ['Retro Treasures', 'https://retro-treasures.blogspot.com/feeds/posts/default?alt=rss', 'big box collecting', 2018],
    ['Retro Video Gaming', 'https://retro-video-gaming.com/feed/', '', 2018],
    ['Retro32', 'https://www.retro32.com/feed', 'amiga'],
    ['Retro Gaming of Denver', 'https://retrogamingofdenver.com/blogs/news.atom', 'shop'],
    ['Stone Age Gamer', 'https://stoneagegamer.com/blog/feed?limit=10', 'shop flash cart'],
    ['Insert-Disk', 'https://insert-disk.com/feed/', 'amiga atari', 2021],
    ['Retronator', 'https://www.retronator.com/rss', 'pixel art'],
    ['Retronuke', 'https://retronuke.com/feed/', 'reviews', 2018],
    ['Indie Gamer Chick', 'https://indiegamerchick.com/feed/', 'reviews'],
    ['AUSRETROGAMER', 'https://feeds.feedburner.com/ausretrogamer/usYt', 'australia', 2025],
    ['A Certain Kind of Gamer', 'https://acertainkindofgamer.com/feed/', ''],
    ['Retro Sales', 'https://retrosales.com.au/blogs/retro-gaming-news.atom', 'australia shop'],
    ['FRGCB', 'https://frgcb.blogspot.com/feeds/posts/default?alt=rss', 'finnish retro game comparison blog c64 spectrum amiga'],
    ['Recycled Thoughts', 'https://magisterrex.wordpress.com/feed/', 'from a retro gamer magisterrex'],
    ['Retro Gamer Randomness', 'https://www.retrogamerrandomness.com/feeds/posts/default?alt=rss', ''],
    ['Retro Game SuperHyper', 'https://retrogamesuperhyper.com/feed/', ''],
    ['1UP Retro', 'https://1upretro.com/feed/', 'nes blog', 2017],
    ["Aurabolt's Game Blog", 'https://auraboltsgameblog.wordpress.com/feed/', ''],
    ['Dave Gladow', 'https://davegladow.com/feed/', 'blog'],
    ['Just Another Video Game Blog', 'https://justanothervideogameblogblog.wordpress.com/feed/', '', 2024],
    ['Retro Arcadia', 'https://retroarcadia.blog/feed/', 'blog'],
    ['My Retro Game Hub', 'https://myretrogamehub.com/feed/', 'modification hardware']
  ].map(([name, url, words, last]) => ({ name, url, words, last: last || 0 }));

  const DEFAULTS = Object.assign(
    {
      own: [], // [{ url, name }]
      used: {}, // how much each feed is used, by feedKey: a day in the ticker or a pick is one
      usedDay: '', // the last day counted
      perFeed: 6,
      days: 14,
      refresh: 15,
      speed: 60,
      tags: true,
      // over a full-screen visualization (LOOKS)
      top: 0,
      look: 'plain',
      font: 'amiga',
      size: 48,
      bars: 'copper',
      c1: '#ff2a00',
      c2: '#ffe600',
      c3: '#ffffff',
      cycle: false,
      motion: 'sine',
      wave: 36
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
  function parse(text, base, cut) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const out = { items: [], title: '', feeds: [] };
    const broken = doc.getElementsByTagName('parsererror').length;
    // the player gives the first 2 MB of a text: a longer feed is read up to its last whole item
    if (broken && !cut && text.length >= 2e6) {
      const end = text.lastIndexOf('</item>');
      if (end > 0 && /<rss[\s>]/.test(text.slice(0, 2000))) return parse(`${text.slice(0, end)}</item></channel></rss>`, base, true);
    }
    if (!broken) {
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

  // the same feed whether written with http or https, www. or a slash at its end
  const feedKey = (u) => String(u || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase();

  // ------------------------------------------------------------------ the feeds to pick, and the search
  // all of them: the catalog, SLAY Radio's and CSDb's, the user's own (o: the settings)
  function choices(o, t) {
    const out = [];
    const have = new Set();
    const put = (f) => {
      const key = feedKey(f.url);
      if (key && !have.has(key)) out.push(Object.assign({ key, words: '', last: 0 }, f));
      have.add(key);
    };
    CATALOG.forEach(put);
    for (const f of FEEDS) put({ url: f.url, name: `${f.group === 'slay' ? 'SLAY Radio' : 'CSDb'} – ${t(f.label)}`, words: f.tag, set: `f_${f.id}` });
    for (const x of Array.isArray(o.own) ? o.own : []) if (x && x.url) put({ url: x.url, name: x.name || hostOf(x.url) });
    return out;
  }
  const uses = (o, f) => Number((o.used || {})[f.key]) || 0;

  // the most used first, then those that still write, in the order of the list
  const byUse = (list, o) => list.map((f, i) => ({ f, i, n: uses(o, f) })).sort((a, b) => b.n - a.n || (a.f.last ? 1 : 0) - (b.f.last ? 1 : 0) || a.i - b.i).map((x) => x.f);

  const fold = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // how many letters to change, add, leave out or swap to get from a to the start of b
  function typos(a, b) {
    let two = [], one = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
      }
      two = one;
      one = row;
    }
    return Math.min(...one);
  }

  // how well a word that was typed fits a word of a feed, 0..1
  function fits(q, w) {
    if (w === q) return 1;
    if (w.startsWith(q)) return 0.9;
    if (q.length > 2 && w.includes(q)) return 0.7;
    const may = q.length < 4 ? 0 : q.length < 7 ? 1 : 2;
    const d = may ? typos(q, w) : 9;
    return d <= may ? 0.6 - 0.1 * d : 0;
  }

  // the feeds nearest to what was typed, the best first (list: in the order of byUse)
  function search(list, text) {
    const q = fold(text);
    if (!q) return list;
    const words = q.split(' ');
    const whole = q.replace(/ /g, '');
    const pairs = (x) => new Set(Array.from({ length: Math.max(0, x.length - 1) }, (_, i) => x.slice(i, i + 2)));
    const qp = pairs(whole);
    const all = list.map((f, i) => {
      const name = fold(f.name);
      const nw = name.split(' ');
      const joined = name.replace(/ /g, '');
      const more = fold(`${f.words} ${hostOf(f.url)}`).split(' ');
      let sum = 0, miss = 0;
      for (const w of words) {
        const s = Math.max(...nw.map((x) => fits(w, x)), ...more.map((x) => 0.8 * fits(w, x)));
        if (s) sum += s;
        else miss++;
      }
      let score = miss ? 0 : sum / words.length;
      // written together or apart ("retrododo", "old school")
      if (whole.length > 2) score = Math.max(score, joined.startsWith(whole) ? 0.95 : joined.includes(whole) ? 0.75 : whole.length > 5 ? fits(whole, joined) : 0);
      // else only like it: the letters they share, two by two
      const np = pairs(joined);
      let both = 0;
      for (const x of qp) if (np.has(x)) both++;
      return { f, i, score, like: qp.size ? (2 * both) / (qp.size + np.size) : 0 };
    });
    const hit = all.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
    if (hit.length) return hit.map((x) => x.f);
    return all.filter((x) => x.like >= 0.3).sort((a, b) => b.like - a.like || a.i - b.i).slice(0, 5).map((x) => x.f);
  }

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
    amiga: { font: 'amiga', size: 64, bars: 'copper', cycle: false, motion: 'sine', wave: 44 },
    c64: { font: 'c64', size: 48, bars: 'c64', cycle: true, motion: 'letters', wave: 20 },
    cracktro: { font: 'demo', size: 80, bars: 'chrome', cycle: false, motion: 'straight', wave: 0 },
    rainbow: { font: 'demo', size: 64, bars: 'rainbow', cycle: true, motion: 'double', wave: 60 },
    custom: {}
  };
  // what the player draws, or nothing for its own line of headlines. One speed for both: big letters
  // go as many times faster as they are bigger, so they run as fast to the eye as those in the top bar
  function fullLook(s) {
    if (!LOOKS[s.look] || s.look === 'plain') return null;
    const colors = BARS[s.bars] || [s.c1, s.c2, s.c3];
    return { font: s.font, size: Number(s.size), colors, cycle: !!s.cycle, motion: s.motion, wave: Number(s.wave), speed: ((Number(s.speed) || 60) * Number(s.size)) / 16 };
  }

  // ------------------------------------------------------------------ settings
  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const toggles = (group) => FEEDS.filter((f) => f.group === group).map((f) => ({ key: `f_${f.id}`, type: 'toggle', label: f.label }));
  const FEED_FIELDS = [{ type: 'heading', label: L('SLAY Radio', 'SLAY Radio') }, ...toggles('slay'), { type: 'heading', label: L('CSDb – the C64 scene', 'CSDb – scéna C64') }, ...toggles('csdb')];
  const TICKER_FIELDS = [
    { type: 'heading', label: L('For both: windowed player and full screen', 'Pro obojí: okno přehrávače i celá obrazovka') },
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
    { type: 'heading', label: L('Only in full screen, over a visualization', 'Jen v celé obrazovce, přes vizualizaci') },
    {
      key: 'look', type: 'select', label: L('Look', 'Vzhled'), apply: (v) => Object.assign({ look: v }, LOOKS[v]),
      options: [opt('plain', 'Plain line', 'Obyčejný řádek'), opt('amiga', 'Amiga demo', 'Amiga demo'), opt('c64', 'C64 demo', 'C64 demo'), opt('cracktro', 'Cracktro', 'Cracktro'), opt('rainbow', 'Rainbow', 'Duha'), opt('custom', 'Custom', 'Vlastní')]
    },
    // for every look (a player that knows it: host.ticker.margin, ModMelo 1.9.2)
    { key: 'top', type: 'range', label: L('Top margin', 'Odsazení shora'), min: 0, max: 300, step: 10, format: (v) => `${v} px` },
    own({ key: 'font', type: 'select', label: L('Font', 'Písmo'), options: [opt('amiga', 'Amiga Topaz', 'Amiga Topaz'), opt('c64', 'Commodore 64', 'Commodore 64'), opt('demo', 'Demo (rounded)', 'Demo (zaoblené)'), opt('block', 'Block letters', 'Tučné hůlkové'), opt('text', 'Plain', 'Obyčejné')] }),
    own({ key: 'size', type: 'range', label: L('Size', 'Velikost'), min: 16, max: 160, step: 16, format: (v) => `${v} px` }),
    own({ key: 'bars', type: 'select', label: L('Gradient', 'Přechod'), options: [opt('copper', 'Copper', 'Copper'), opt('c64', 'C64', 'C64'), opt('chrome', 'Chrome', 'Chrom'), opt('fire', 'Fire', 'Oheň'), opt('ice', 'Ice', 'Led'), opt('rainbow', 'Rainbow', 'Duha'), opt('white', 'White', 'Bílá'), opt('custom', 'Custom', 'Vlastní')] }),
    colour('c1', 'Top colour', 'Barva nahoře'),
    colour('c2', 'Middle colour', 'Barva uprostřed'),
    colour('c3', 'Bottom colour', 'Barva dole'),
    own({ key: 'cycle', type: 'toggle', label: L('Moving colours', 'Barvy v pohybu') }),
    own({ key: 'motion', type: 'select', label: L('Movement', 'Pohyb'), options: [opt('straight', 'Straight', 'Rovně'), opt('sine', 'Sine', 'Sinus'), opt('double', 'Double sine', 'Dvojitý sinus'), opt('letters', 'Bouncing letters', 'Skákající písmena')] }),
    own({ key: 'wave', type: 'range', label: L('Height of the wave', 'Výška vlny'), min: 0, max: 160, step: 4, format: (v) => `${v} px`, show: (s) => shown(s) && s.motion !== 'straight' })
  ];

  function style(host) {
    const th = host.theme || {};
    const css = document.createElement('style');
    css.textContent = `
      .rs-tabs { position: sticky; top: 0; z-index: 4; display: flex; gap: 4px; margin: -14px -16px 6px; padding: 8px 16px 0; background: ${th.bg || '#0d0e12'}; border-bottom: 1px solid ${th.line || '#24272f'}; }
      .rs-tabs button { flex: 1; padding: 8px 6px 9px; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: none; color: ${th.text2 || '#a3a8b4'}; font: 600 13px ${th.font || 'system-ui'}; cursor: pointer; }
      .rs-tabs button[aria-selected=true] { color: ${th.text || '#eceef2'}; border-bottom-color: ${th.accent || '#2f7bff'}; }
      .rs-box > .rs-h:first-child { margin-top: 0; }
      /* what a group of settings is for stays in sight under the tabs while its settings scroll */
      .mm-form .mm-heading, .mm-form .mm-heading:first-child { position: sticky; top: var(--rs-bar, 42px); z-index: 3; margin: 0 -16px; padding: 10px 16px 6px; background: ${th.bg || '#0d0e12'}; }
      .mm-form .mm-heading:not(:first-child) { margin-top: 10px; }
      .rs-more summary { padding: 8px 0; cursor: pointer; color: ${th.text2 || '#a3a8b4'}; font: 600 13px ${th.font || 'system-ui'}; }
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
      .rs-find { width: 100%; box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: 8px; border: 1px solid ${th.line2 || '#30343e'}; background: ${th.panel2 || '#1a1d23'}; color: inherit; font: inherit; }
      .rs-pick { max-height: 292px; overflow: auto; margin-top: 8px; border: 1px solid ${th.line || '#24272f'}; border-radius: 8px; }
      .rs-pick .g { padding: 8px 10px 4px; font-size: 11px; color: ${th.text3 || '#6b7080'}; }
      .rs-pick button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
      .rs-pick button:hover, .rs-pick button:focus-visible { background: ${th.panel2 || '#1a1d23'}; }
      .rs-pick .n { flex: 1; min-width: 0; }
      .rs-pick .n b, .rs-pick .n span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rs-pick .n b { font-weight: 600; }
      .rs-pick .n span { color: ${th.text3 || '#6b7080'}; font-size: 11.5px; }
      .rs-pick .m { flex: none; color: ${th.text2 || '#a3a8b4'}; font-size: 12px; }
      .rs-pick [aria-pressed=true] .m { color: ${th.accent || '#2f7bff'}; font-weight: 600; }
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
        if (shownNow.length) host.ticker.set(shownNow, { speed: Number(S.speed) || 60, top: Number(S.top) || 0, full: fullLook(S) });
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
        count(feeds.filter((f, i) => queues[i].length));
        timer = setTimeout(update, Math.max(5, Number(S.refresh) || 15) * 60e3);
      }

      // the feeds that gave headlines, once a day: the picker shows the most used first
      function count(feeds) {
        const d = new Date();
        const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
        if (!feeds.length || S.usedDay === day) return;
        const used = Object.assign({}, S.used);
        for (const k of new Set(feeds.map((f) => feedKey(f.url)))) used[k] = (Number(used[k]) || 0) + 1;
        host.set({ used, usedDay: day });
      }

      let soon = 0;
      // what the feeds are read by; the rest is only the look, shown at once
      const what = (s) => JSON.stringify([chosen(s), s.perFeed, s.days, s.refresh, s.tags]);
      const looksOf = (s) => JSON.stringify([s.speed, s.top, fullLook(s)]);
      host.onSettings((s) => {
        const same = what(s) === what(S);
        const sameLook = looksOf(s) === looksOf(S);
        S = s;
        if (same) return sameLook ? undefined : show();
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
      // three tabs: the feeds, how they look over the full screen (a player that draws that: ModMelo
      // 1.9; shown first when opened from there), the ticker itself
      const bar = document.createElement('div');
      bar.className = 'rs-tabs';
      bar.setAttribute('role', 'tablist');
      root.appendChild(bar);
      const tabs = [];
      function tab(label) {
        const page = document.createElement('div');
        page.setAttribute('role', 'tabpanel');
        page.setAttribute('aria-label', label);
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.textContent = label;
        const t = { b, page };
        b.onclick = () => openTab(t);
        b.onkeydown = (e) => {
          const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          const to = tabs[(tabs.indexOf(t) + by + tabs.length) % tabs.length];
          openTab(to);
          to.b.focus();
        };
        bar.appendChild(b);
        root.appendChild(page);
        tabs.push(t);
        return t;
      }
      function openTab(t) {
        for (const x of tabs) {
          x.page.style.display = x === t ? '' : 'none'; // (a form's own display would win over hidden)
          x.b.setAttribute('aria-selected', String(x === t));
          x.b.tabIndex = x === t ? 0 : -1;
        }
        window.scrollTo(0, 0);
      }
      new ResizeObserver(() => document.documentElement.style.setProperty('--rs-bar', `${bar.offsetHeight - 1}px`)).observe(bar);
      const sources = tab(T('Sources', 'Zdroje'));
      const look = host.ticker.fonts ? tab(T('Full screen', 'Celá obrazovka')) : null;
      const ticker = tab(T('Ticker', 'Ticker'));
      if (look) host.ui.form(look.page, FULL_FIELDS.filter((f) => f.key !== 'top' || host.ticker.margin));
      host.ui.form(ticker.page, TICKER_FIELDS);
      openTab(look && host.fullscreen ? look : sources);

      const picker = document.createElement('div');
      picker.className = 'rs-box';
      // your own feeds
      const box = document.createElement('div');
      box.className = 'rs-box';
      // SLAY Radio's and CSDb's all together, folded: they are among the feeds to pick too
      const folded = document.createElement('details');
      folded.className = 'rs-more';
      const sum = document.createElement('summary');
      sum.textContent = T('All of SLAY Radio and CSDb', 'Všechny kanály SLAY Radia a CSDb');
      const top = document.createElement('div');
      folded.append(sum, top);
      sources.page.append(picker, box, folded);
      host.ui.form(top, FEED_FIELDS);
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
        if (own().some((o) => feedKey(o.url) === feedKey(u))) return say(T('That feed is in the list already.', 'Ten kanál už v seznamu je.'), true);
        // a short name of a page's feed ("News") with its site: "slayradio.org News"
        let n = name.value.trim() || bare(title);
        if (!name.value.trim() && (!n || n.length < 12) && !n.toLowerCase().includes(hostOf(u).split('.')[0])) n = [hostOf(u), n].filter(Boolean).join(' ');
        host.set({ own: own().concat([{ url: u, name: (n || hostOf(u)).slice(0, 40) }]), used: usedMore(feedKey(u)) });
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

      // ---- the feeds to pick: the most used first, the nearest ones while typing
      const usedMore = (key) => Object.assign({}, host.settings.used, { [key]: (Number((host.settings.used || {})[key]) || 0) + 1 });
      const ph = document.createElement('div');
      ph.className = 'rs-h';
      ph.textContent = T('Pick feeds', 'Vybrat kanály');
      const find = document.createElement('input');
      find.className = 'rs-find';
      find.type = 'search';
      find.spellcheck = false;
      find.autocapitalize = 'off';
      find.placeholder = T('Search: a name, C64, Amiga, podcast…', 'Hledat: název, C64, Amiga, podcast…');
      find.setAttribute('aria-label', T('Search the feeds', 'Hledat v kanálech'));
      const pick = document.createElement('div');
      pick.className = 'rs-pick';
      const pmsg = document.createElement('div');
      pmsg.className = 'rs-msg';
      pmsg.setAttribute('role', 'status');
      picker.append(ph, find, pick, pmsg);

      const atOpen = host.settings; // the order stays while the window is open, so no row runs away
      let rows = [];
      const isOn = (f, s) => (f.set ? !!s[f.set] : (Array.isArray(s.own) ? s.own : []).some((o) => o && feedKey(o.url) === f.key));
      function marks() {
        const s = host.settings;
        for (const r of rows) {
          const on = isOn(r.f, s);
          r.b.setAttribute('aria-pressed', String(on));
          r.m.textContent = on ? T('✓ On', '✓ Zapnuto') : T('+ Add', '+ Přidat');
        }
      }
      function paintPick() {
        const list = search(byUse(choices(host.settings, (l) => host.t(l)), atOpen), find.value);
        const plainList = !fold(find.value);
        pick.textContent = '';
        pick.scrollTop = 0;
        rows = [];
        const head = (text) => {
          const g = document.createElement('div');
          g.className = 'g';
          g.textContent = text;
          pick.appendChild(g);
        };
        let part = '';
        for (const f of list) {
          const now = uses(atOpen, f) ? 'used' : 'more';
          if (plainList && now !== part) head(now === 'used' ? T('Used most', 'Nejpoužívanější') : T('More feeds', 'Další kanály'));
          part = now;
          const b = document.createElement('button');
          b.type = 'button';
          const n = document.createElement('span');
          n.className = 'n';
          const nb = document.createElement('b');
          nb.textContent = f.name;
          const sp = document.createElement('span');
          sp.textContent = hostOf(f.url) + (f.last ? ` · ${T('last item', 'poslední položka')} ${f.last}` : '');
          n.append(nb, sp);
          const m = document.createElement('span');
          m.className = 'm';
          b.append(n, m);
          b.onclick = () => toggle(f);
          pick.appendChild(b);
          rows.push({ f, b, m });
        }
        if (!list.length) head(T('No feed like that. Its address can be added below, in Feeds of your own.', 'Žádný podobný kanál. Jeho adresa se dá přidat níž, ve Vlastních kanálech.'));
        marks();
      }

      let asked = 0;
      async function toggle(f) {
        const my = ++asked;
        const s = host.settings;
        const on = !isOn(f, s);
        const patch = f.set ? { [f.set]: on } : { own: on ? own().concat([{ url: f.url, name: f.name.slice(0, 40) }]) : own().filter((o) => feedKey(o.url) !== f.key) };
        if (on) patch.used = usedMore(f.key);
        host.set(patch);
        paint();
        const tell = (text, bad) => {
          if (my !== asked) return;
          pmsg.textContent = text;
          pmsg.classList.toggle('bad', !!bad);
        };
        if (!on) return tell(T(`${f.name}: taken away.`, `${f.name}: odebráno.`));
        tell(T(`${f.name}: added, reading it…`, `${f.name}: přidáno, načítám…`));
        // does it have anything to show?
        try {
          const { items } = parse(await host.fetch(f.url), f.url);
          if (!items.length) return tell(T(`${f.name}: nothing in it now.`, `${f.name}: teď v něm nic není.`), true);
          const days = Number(host.settings.days) || 14;
          const fresh = items.filter((x) => !x.date || x.date >= Date.now() - days * 86400e3).length;
          if (fresh) return tell(T(`${f.name}: added, new items: ${fresh}.`, `${f.name}: přidáno, nových položek: ${fresh}.`));
          const newest = new Date(Math.max(...items.map((x) => x.date))).toLocaleDateString(host.lang);
          tell(T(`${f.name}: added, but its newest item is of ${newest}. The ticker shows items no older than ${days} days (set in the tab Ticker).`, `${f.name}: přidáno, ale nejnovější položka je z ${newest}. Ticker ukazuje položky ne starší než ${days} dní (nastavíš na kartě Ticker).`));
        } catch (err) {
          tell(T(`${f.name}: it could not be read: `, `${f.name}: nedá se načíst: `) + err.message, true);
        }
      }
      find.addEventListener('input', paintPick);
      find.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || !fold(find.value) || !rows.length) return;
        e.preventDefault();
        if (!isOn(rows[0].f, host.settings)) toggle(rows[0].f);
      });
      host.onSettings(marks);
      paintPick();
    },

    _test: { parse, plain, chosen, fullLook, FEEDS, CATALOG, choices, byUse, search, feedKey }
  });
})();
