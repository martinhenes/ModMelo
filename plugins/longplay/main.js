/* ==========================================================================
   ModMelo plugin: YouTube (up to 1.0 Longplay; its id stays "longplay", so it updates)
   The game the music comes from, played on YouTube behind the music: for Turrican 2 a longplay
   of Turrican 2. The plugin guesses the game from the song (the archive's file name and folder,
   the title, the album) and the computer from where it comes from (HVSC: C64, Amiga formats:
   Amiga, AY: ZX Spectrum…), asks sampl.cz's search (which holds the YouTube key and keeps every
   search for everyone) for "<game> <computer> longplay", and picks the best video: long, with
   the game's words and "longplay" in its title, not a remix or a review. Music of the demoscene
   has no longplay: when no video of a game fits, or the song says it is from a demo, it asks for
   "<name> <computer> demo", and when nothing fits at all, for the song's description: its title,
   artist and what the archive says of it (wanted, describe, lookUp). The player shows it over
   this view, muted (API 6: host.onTrack, host.video). Its settings list the other videos for the
   game to pick from, and the words to search with.
   Licence: GPL-2.0-or-later (as ModMelo).
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });
  const SEARCH = 'https://sampl.cz/modmelo/yt/api/search?q=';

  const DEFAULTS = {
    words: 'auto', // a longplay, else a demo | longplay | demo | gameplay | playthrough | none
    computer: true,
    start: 'begin',
    follow: true,
    picks: {}, // game → video id (chosen in the settings)
    queries: {}, // game → own search words
    pos: {}, // video id → where it was (start: 'resume')
    songs: {}, // song (and subsong) → { v: video id, at: seconds }: what played with it, and where
    games: {} // game → { v, at }: its video the last time, for the next song of the game
  };

  // ------------------------------------------------------------------ the game of a song
  // Amiga formats keep the format in front of the name ("mdat.turrican 2 level 1")
  const PREFIX = /^(?:mdat|smpl|mod|jpn|di|bp|bp3|bss|cus|cust|dw|dwold|fc|fc13|fc14|fred|gmc|hip|hip7|hst|jam|kh|lme|ma|mc|mcr|mdst|ml|mmd0|mmd1|mmd2|mug|np|np3|ntp|okt|pha|pn|ps|psa|pt|puma|rh|rho|riff|rjp|sa|sas|sb|sc|scn|scr|sfx|sid|sjs|smn|snk|soc|sog|ss|st|sun|syn|tcb|tf|tfx|thm|thx|tiny|tme|tpu|tw|ult|uni|vss|wb|ym|ymst|zen)\./i;
  const EXT = /\.(?:sid|mus|psid|rsid|mod|xm|s3m|it|mptm|med|okt|ahx|hvl|tfx|tfmx|ay|emul|cpc|pt2|pt3|ts|stc|stp|asc|psc|sqt|vtx|ym|nsf|nsfe|spc|gbs|hes|kss|sap|vgm|vgz|dmf|ftm|cus|mp3|ogg|opus|flac|wav|m4a|rad|d00|hsc|imf|dro|raw|cmf|lds|a2m|amd|sng|sa2|rol|xms|ksm|bam|mdi|hsp|rix|adl)$/i;
  // where the name of the game ends and the name of the tune starts
  const TUNE = /\s(?:-|–|—|~|:)\s.*$|\s*[([{].*$|\s(?:level|lvl|world|stage|act|round|zone|title|titles|intro|ingame|in-game|theme|tune|tunes|music|song|songs|track|end|ending|endtitle|hiscore|highscore|hi-score|menu|loader|game ?over|score|scores|soundtrack|ost|remix|rmx|mix|cover|demo|part|subsong|jingle|boss|win|lose|credits|outro|main|loading|select|usa|europe|japan|pal|ntsc|version|v\d)\b.*$/i;

  function clean(name) {
    let s = String(name || '').trim();
    for (let i = 0; i < 2; i++) s = s.replace(EXT, '');
    s = s.replace(PREFIX, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const cut = s.replace(TUNE, '').trim();
    // "turrican 2 level 1-desert" → "turrican 2"; never cut to nothing
    if (cut.length >= 3) s = cut;
    return s
      .replace(/\s\d{1,2}-\S+$/, '') // "… 1-desert"
      .replace(/^(?:the )?(?:original )?(?:music|soundtrack|ost) (?:of|from) /i, '')
      .replace(/[^\p{L}\p{N}' &.+!-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // A web address or an archive's own name, which some put in the album of their files
  // ("https://www.AmigaRemix.com/"): says where the song is from, not what game
  const PLACE = /^(?:https?\b|www\.)|^[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|info|eu|de|cz|uk|se|no|fi|pl|nl|fr|it|io|me|tv)\/?$|^(?:the )?(?:amiga ?remix(?:es)?|remix[. ]?kwed(?:[. ]org)?|c64 ?remix(?:es)?|remix ?64|mod ?land|(?:the )?mod ?archive|mod\.archive|aminet|zx-?art|hvsc|scene\.org)$/i;
  const isPlace = (x) => PLACE.test(String(x || '').trim());
  // remixes: their title names the original, the file the artist first
  const REMIXES = /amiga ?remix|kwed|remix ?64/i;

  // the computer the music was made for, from where it comes from and its format
  function computer(t) {
    const where = `${t.archive} ${t.url} ${t.file} ${t.folder} ${t.format}`.toLowerCase();
    if (/\.cpc\b|amstrad/.test(where)) return 'Amstrad CPC';
    if (/hvsc|\.sid\b|\bsid\b|c64/.test(where)) return 'C64';
    if (/zxart|\bay\b|ay emul|\.pt3|\.pt2|\.stc|\.ts\b|spectrum/.test(where)) return 'ZX Spectrum';
    if (/asma|\.sap\b|atari/.test(where)) return 'Atari';
    if (/\.nsfe?\b|famitracker|\bnes\b/.test(where)) return 'NES';
    if (/\.spc\b|snes/.test(where)) return 'SNES';
    if (/\.gbs\b|game ?boy/.test(where)) return 'Game Boy';
    if (/\bopl\b|adlib|\.rad\b|\.d00\b|\.hsc\b|\.imf\b|\.dro\b/.test(where)) return 'DOS';
    if (/aminet|tfmx|delitracker|future composer|soundmon|hippel|jochen|whittaker|\bamiga|protracker|soundtracker|oktalyzer|\bmed\b|octamed|ahx|hively|startrekker|noisetracker/.test(where)) return 'Amiga';
    if (/modland/.test(where) && /\/pub\/modules\/(?!fasttracker|impulsetracker|screamtracker|openmpt|it\b|xm\b)/i.test(t.url || '')) return 'Amiga';
    return '';
  }

  // does the song say it is from a demo (its name, album, folder or the archive's words on it)?
  const DEMO = /\b(?:mega|tech)?demo(?:s|scene)?\b|\btrackmo\b|\bcracktro\b/i;
  const isDemo = (t) => [t.title, t.album, t.file, t.folder, t.info].some((x) => DEMO.test(String(x || '').replace(/_/g, ' ')));

  // The song in words, to search with when its game or demo gives nothing: the title, the artist
  // and the archive's line about it (the group, the album, the composer of the original) without
  // its places in charts, votes, dates, lengths, sizes, formats and the archives' own names
  const NOISE = /^(?:#?[\d.,:/%\s-]+|#\d+.*|[\d.,]+\s*(?:votes?|kb|mb|bytes|♫|♪|%|\/.*)|\d{1,2}\.? ?\p{L}+ \d{4}|original|cover|remix|unknown|n\/a|https?:.*|.*(?:tracker|→).*|(?:mod|xm|s3m|it|med|okt|ahx|hvl|sid|ay|ym|nsf|spc|vgm|opl[23l]*|mp3|ogg|flac)|.*\b(?:modland|modarchive|mod archive|amiga ?remix|remix\.kwed.*|remix64.*|scene\.org|zx-?art|aminet|hvsc|asma|amp|cz tunes)\b.*)$/iu;
  function describe(t) {
    const info = String(t.info || '').split(/\s·\s/).map((x) => x.replace(/^original(?:\s+by)?:?\s*/i, '').trim()).filter((x) => x && !NOISE.test(x));
    const title = String(t.title || '').replace(EXT, '').replace(PREFIX, '');
    const words = [title, t.artist, ...info].join(' ').replace(/\b(?:https?:|www\.)\S+/gi, ' ').replace(/[^\p{L}\p{N}']+/gu, ' ').trim().toLowerCase().split(' ');
    return [...new Set(words)].filter((w) => w && !/^(?:unknown|artist|untitled)$/.test(w)).slice(0, 9).join(' ');
  }

  // { game, computer, demo, about } or null when the song gives nothing to search with
  function guess(t) {
    if (!t || t.kind === 'stream') return null;
    const names = [];
    if (t.album && !isPlace(t.album) && !/unknown|^various|^chiptune$/i.test(t.album)) names.push(t.album);
    // ZX-Art and The Mod Archive name a file "author - title" (Modland "game - tune"): the title
    if (/^(?:zxart|modarchive)$/.test(t.archive)) {
      const after = (x) => String(x).replace(/_/g, ' ').replace(/^.*?\s-\s/, '');
      if (t.title) names.push(after(t.title));
      if (t.file) names.push(after(t.file));
    } else if (REMIXES.test(`${t.archive || ''} ${t.album || ''}`)) {
      // ("Outrun SplashWave 2025 Genos 2": the year of the remix and what follows is not the original's)
      if (t.title) names.push(String(t.title).replace(/(\S{3,})\s+(?:19[89]|20[0-3])\d\b.*$/, '$1'));
      if (t.file) names.push(t.file);
    } else {
      if (t.file) names.push(t.file);
      if (t.title) names.push(t.title);
    }
    // a local folder named after the game ("Turrican II OST")
    if (t.folder && !isPlace(t.folder) && !/^(music|downloads?|desktop|mods?|modules?|sid|sids|songs?|chiptunes?|hvsc|c64music|musicians|games)$/i.test(t.folder)) names.push(t.folder);
    for (const n of names) {
      const g = clean(n);
      if (g.length >= 3 && /\p{L}/u.test(g)) return { game: g.toLowerCase(), computer: computer(t), demo: isDemo(t), about: describe(t) };
    }
    // no name of a game in it: its description alone
    const about = describe(t);
    return about.length >= 4 && /\p{L}{3}/u.test(about) ? { game: about, computer: '', demo: false, about, only: true } : null;
  }

  // a song and its subsong, the same each time it plays: its address in an archive, else its file
  function songKey(t) {
    if (!t) return '';
    const base = t.url || [t.archive, t.folder, t.file].filter(Boolean).join('/') || [t.artist, t.title].filter(Boolean).join(' - ');
    return base ? `${base}#${t.sub || 0}` : '';
  }

  // the kind of video looked for first
  const wanted = (g, s) => (s.words === 'auto' ? (g.demo ? 'demo' : 'longplay') : s.words);

  function query(g, s, kind = wanted(g, s)) {
    const own = (s.queries || {})[g.game];
    if (own) return own;
    if (g.only || kind === 'about') return g.about;
    return [g.game, s.computer && g.computer ? g.computer.toLowerCase() : '', kind === 'none' ? '' : kind].filter(Boolean).join(' ');
  }

  // the best videos first: with the game's words in the title, not a remix; a longplay and long,
  // or a demo (a few minutes are the whole of it), as `want` says
  const LONG = /longplay|playthrough|walkthrough|full game|complete/;
  function rank(items, g, want = 'longplay') {
    const all = g.game.split(' ').filter((w) => w.length > 1 || /\d/.test(w));
    const main = all.filter((w) => !/^(?:the|of|and|in|on|to|an|for)$/.test(w));
    const words = main.length ? main : all;
    const romans = { 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v' };
    return items
      .map((it, i) => {
        const title = it.title.toLowerCase();
        const hit = words.filter((w) => title.includes(w) || (romans[w] && new RegExp(`\\b${romans[w]}\\b`).test(title))).length;
        const long = LONG.test(title), demo = !long && DEMO.test(title);
        const match = hit / Math.max(1, words.length);
        // by the description: whatever is of the song, its music too
        if (want === 'about') return { it, score: match * 6 - i * 0.15 - (/reaction|review|ranking|unboxing/.test(title) ? 3 : 0), match, sure: false };
        let score = (hit / Math.max(1, words.length)) * 6 - i * 0.15;
        if (want === 'demo') score += demo ? 3 : long ? -2 : 0;
        else score += long ? 3 : demo ? 2 : 0;
        if (demo || want === 'demo') {
          if (it.seconds && it.seconds < 90) score -= 3;
        } else if (it.seconds >= 1200) score += 2;
        else if (it.seconds >= 600) score += 1;
        else if (it.seconds && it.seconds < 240) score -= 3;
        if (/remix|cover|soundtrack|\bost\b|music|tribute|reaction|review|top ?\d|ranking|why is|unboxing/.test(title)) score -= 3;
        return { it, score, match, sure: match === 1 && score >= 6 && (long || demo || it.seconds >= 600) };
      })
      .sort((a, b) => b.score - a.score);
  }

  async function search(q) {
    const r = await fetch(SEARCH + encodeURIComponent(q));
    const d = await r.json().catch(() => ({}));
    if (!r.ok && !(d.items && d.items.length)) throw new Error(d.error || `HTTP ${r.status}`);
    return Array.isArray(d.items) ? d.items : [];
  }

  // The videos for a game, the best first (as rank). In "auto" a search for a longplay that finds
  // no video surely of it is followed by one for a demo; when no video fits then, by one for the
  // song's description. Only when needed: each search costs the service a part of its day
  async function lookUp(g, s, find = search) {
    const own = (s.queries || {})[g.game];
    const want = g.only && !own ? 'about' : wanted(g, s);
    const items = await find(query(g, s));
    let out = rank(items, g, want);
    if (own || g.only) return out;
    const more = async (kind) => {
      try {
        const found = await find(query(g, s, kind));
        const seen = new Set(found.map((x) => x.id));
        return [found, out.filter((x) => !seen.has(x.it.id))];
      } catch {
        return null; // what was found before stays
      }
    };
    if (s.words === 'auto' && want !== 'demo' && !out.some((x) => x.sure)) {
      const m = await more('demo');
      if (m) out = rank([...m[0], ...m[1].map((x) => x.it)], g, 'demo');
    }
    if (g.about && g.about !== g.game && !out.some((x) => x.match >= 0.5)) {
      const m = await more('about');
      if (m) out = [...rank(m[0], { game: g.about }, 'about'), ...m[1]];
    }
    return out;
  }

  const mmss = (sec) => {
    sec = Math.round(sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };

  // ------------------------------------------------------------------ the page's look
  function style(host) {
    const th = host.theme || {};
    const css = document.createElement('style');
    css.textContent = `
      html, body { background: ${th.bg || '#0d0e12'}; color: ${th.text || '#eceef2'}; }
      .lp-msg { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; gap: 6px; padding: 20px; font: 14px/1.4 ${th.font || 'system-ui'}; }
      .lp-msg b { font-size: 16px; font-weight: 650; }
      .lp-msg span { color: ${th.text2 || '#a3a8b4'}; font-size: 12.5px; }
      .lp-set { font: 13px/1.35 ${th.font || 'system-ui'}; padding: 14px 16px 18px; }
      .lp-h { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: ${th.text3 || '#6b7080'}; margin: 4px 0 8px; }
      .lp-song { color: ${th.text2 || '#a3a8b4'}; margin-bottom: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lp-q { display: flex; gap: 6px; margin-bottom: 6px; }
      .lp-q input { flex: 1; min-width: 0; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid ${th.line2 || '#30343e'}; background: ${th.panel2 || '#1a1d23'}; color: inherit; font: inherit; }
      .lp-q button, .lp-auto { height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid ${th.line2 || '#30343e'}; background: ${th.panel || '#14161b'}; color: inherit; font: inherit; cursor: pointer; }
      .lp-auto { height: auto; padding: 0; border: 0; background: none; color: ${th.accent || '#2f7bff'}; font-size: 12px; margin-bottom: 10px; }
      .lp-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 16px; }
      .lp-item { display: grid; grid-template-columns: 112px 1fr; gap: 10px; padding: 6px; border-radius: 10px; border: 1px solid transparent; background: ${th.panel || '#14161b'}; cursor: pointer; text-align: left; color: inherit; font: inherit; }
      .lp-item:hover { border-color: ${th.line2 || '#30343e'}; }
      .lp-item.on { border-color: ${th.accent || '#2f7bff'}; }
      .lp-item img { width: 112px; height: 63px; object-fit: cover; border-radius: 6px; background: #000; }
      .lp-item .t { font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .lp-item .m { color: ${th.text3 || '#6b7080'}; font-size: 12px; margin-top: 3px; }
      .lp-note { color: ${th.text3 || '#6b7080'}; font-size: 12px; margin: 4px 0 14px; }
    `;
    document.head.appendChild(css);
  }

  // ------------------------------------------------------------------ settings fields
  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const FIELDS = [
    { type: 'heading', label: L('Searching', 'Hledání') },
    {
      key: 'words', type: 'select', label: L('Videos of', 'Videa'),
      options: [opt('auto', 'Longplay, or a demo', 'Longplay, nebo demo'), opt('longplay', 'Longplays (the whole game)', 'Longplay (celá hra)'), opt('demo', 'Demos (the demoscene)', 'Dema (demoscéna)'), opt('gameplay', 'Gameplay', 'Hraní'), opt('playthrough', 'Playthroughs', 'Průchod hrou'), opt('none', 'Just the name', 'Jen název')]
    },
    { key: 'computer', type: 'toggle', label: L('With the computer\'s name', 'S názvem počítače'), hint: L('"Amiga", "C64", "ZX Spectrum"… after the game, from where the song comes from', '„Amiga“, „C64“, „ZX Spectrum“… za názvem hry, podle toho, odkud skladba je') },
    { type: 'heading', label: L('Playing', 'Přehrávání') },
    {
      key: 'start', type: 'select', label: L('A video starts', 'Video začne'),
      options: [opt('begin', 'From the beginning', 'Od začátku'), opt('random', 'Somewhere in the middle', 'Někde uprostřed'), opt('resume', 'Where it was the last time', 'Tam, kde naposledy skončilo')]
    },
    { key: 'follow', type: 'toggle', label: L('Pauses with the music', 'Pozastaví se s hudbou') }
  ];

  ModMelo.register({
    defaults: DEFAULTS,

    // ---------------------------------------------------------------- the view
    view(host) {
      style(host);
      const root = host.root;
      const msg = document.createElement('div');
      msg.className = 'lp-msg';
      root.appendChild(msg);
      const say = (a, b) => {
        msg.innerHTML = '';
        const x = document.createElement('b');
        x.textContent = a;
        msg.appendChild(x);
        if (b) {
          const y = document.createElement('span');
          y.textContent = b;
          msg.appendChild(y);
        }
      };
      const T = (en, cs) => host.t(L(en, cs));
      say('YouTube', T('Play a song of a game or a demo: its video comes here.', 'Pusť skladbu ze hry nebo z dema: přijde sem video z ní.'));

      let S = host.settings;
      let track = null, g = null, q = '', list = [], cur = '', at = 0, shown = false, gen = 0;
      let song = ''; // the song (and subsong) that plays: its video and where it was are kept
      let dirty = false, lastSave = 0;
      const tried = new Set();
      // what is kept of each song, while it plays (written into the settings now and then)
      let songs = Object.assign({}, S.songs);
      let games = Object.assign({}, S.games);
      let pos = Object.assign({}, S.pos);
      // kept by 1.1.0 under an archive's address instead of a game: not the videos of those songs
      for (const k of Object.keys(games).filter(isPlace)) {
        for (const x of Object.keys(songs)) if (songs[x].v === games[k].v) delete songs[x];
        delete games[k];
      }

      function keep(now) {
        if (song && cur) {
          const here = { v: cur, at: Math.floor(at) };
          delete songs[song]; // the newest last
          songs[song] = here;
          if (g) {
            delete games[g.game];
            games[g.game] = here;
          }
          pos[cur] = here.at;
          dirty = true;
        }
        // often: the view can be taken away at any moment (another screen, its window closed)
        if (dirty && (now || Date.now() - lastSave > 5000)) {
          lastSave = Date.now();
          dirty = false;
          // only the last songs and videos are kept
          const trim = (o, n) => {
            const k = Object.keys(o);
            for (const x of k.slice(0, Math.max(0, k.length - n))) delete o[x];
            return o;
          };
          host.set({ songs: trim(songs, 300), games: trim(games, 100), pos: trim(pos, 60) });
        }
      }

      function hide(a, b) {
        keep(true);
        if (shown) host.video.hide();
        shown = false;
        cur = '';
        say(a, b);
      }

      // The system may refuse to start the first video by itself, and takes it when asked again: asked
      // a few times until it runs (not while the music stands and the video waits for it)
      let running = false, kickTimer = 0;
      function kick(n = 6) {
        clearTimeout(kickTimer);
        kickTimer = setTimeout(() => {
          if (!shown || running || n <= 0) return;
          if (!(S.follow && track && !track.playing)) host.video.play();
          kick(n - 1);
        }, 1500);
      }

      // a video from where: given (a song kept), else as the settings say
      function show(it, from) {
        let start = from;
        if (start == null) {
          start = 0;
          if (S.start === 'random' && it.seconds > 300) start = Math.round(it.seconds * (0.05 + Math.random() * 0.6));
          else if (S.start === 'resume') start = Number(pos[it.id]) || 0;
        }
        at = start;
        if (it.id === cur) host.video.seek(start);
        else {
          cur = it.id;
          running = false;
          host.video.load(it.id, { start });
          kick();
        }
        shown = true;
        say(it.title || g.game, it.channel || '');
        // the music stands: the video too, unless the music has started meanwhile
        if (track && S.follow && !track.playing) setTimeout(() => shown && track && !track.playing && host.video.pause(), 1200);
        keep(true);
      }

      // the video for the game: the one picked in the settings, else the best not refused
      function choose() {
        const pick = (S.picks || {})[g.game];
        const byPick = pick && list.find((x) => x.it.id === pick);
        if (byPick) return show(byPick.it);
        const best = list.find((r) => r.match >= 0.5 && !tried.has(r.it.id));
        if (best) show(best.it);
        else hide(g.game, T('No video found for it. Its settings show what the search found.', 'Video se nenašlo. Nastavení ukáže, co hledání našlo.'));
      }

      async function find(ng, nq) {
        g = ng;
        q = nq;
        tried.clear();
        const my = ++gen;
        if (!shown) say(g.game, T('Looking for its video…', 'Hledám video…'));
        try {
          const found = await lookUp(ng, S);
          if (my !== gen) return false;
          list = found;
        } catch (err) {
          if (my !== gen) return false;
          list = [];
          hide(g.game, err.message === 'quota' ? T('The search has run out for today; it is back tomorrow.', 'Hledání má pro dnešek vyčerpáno, zítra zase.') : T('The search is not available now.', 'Hledání teď není k dispozici.'));
          return false;
        }
        return my === gen;
      }

      async function follow(t) {
        const was = song;
        track = t;
        const ng = guess(t);
        const key = songKey(t);
        if (key !== was) keep(true); // where the last song's video was
        song = key;
        if (!ng) {
          g = null;
          q = '';
          return hide('YouTube', t ? T('This song gives no game or demo to look for.', 'U této skladby není jasné, jakou hru nebo demo hledat.') : T('Nothing plays.', 'Nic nehraje.'));
        }
        const nq = query(ng, S);
        if (key === was) {
          // the same song: it started or stopped playing
          if (shown && S.follow) {
            t.playing ? host.video.play() : host.video.pause();
            if (t.playing && !running) kick();
          }
          return;
        }
        const kept = songs[key];
        const same = g && ng.game === g.game && nq === q;
        if (kept && kept.v) {
          // a song played before: its video, from where it was
          if (!same) {
            g = ng;
            q = nq;
            list = [];
            tried.clear();
            gen++;
          }
          return show({ id: kept.v }, kept.at || 0);
        }
        // the next tune of the same game: the video goes on (and this song remembers from where)
        if (same && shown) {
          keep(true);
          if (S.follow) t.playing ? host.video.play() : host.video.pause();
          return;
        }
        // the game's video from where it was the last time (also after the view came back)
        const last = games[ng.game];
        const pick = (S.picks || {})[ng.game];
        if (last && last.v && (!pick || pick === last.v)) {
          g = ng;
          q = nq;
          list = [];
          tried.clear();
          gen++;
          return show({ id: last.v }, last.at || 0);
        }
        if (await find(ng, nq)) choose();
      }

      host.onTrack(follow);
      host.onSettings((s) => {
        const before = S;
        S = s;
        if (!g) return;
        const nq = query(g, S);
        if (nq !== q || before.words !== S.words) {
          // other words: a new search, and this song's video is the one found now
          delete songs[song];
          find(g, nq).then((ok) => ok && choose());
        } else if ((before.picks || {})[g.game] !== (S.picks || {})[g.game]) {
          if (!list.length) find(g, q).then((ok) => ok && choose());
          else choose();
        }
      });

      host.video.on((e) => {
        if (e.ev === 'state' && e.id === cur) running = e.state === 'playing' || (running && e.state === 'buffering');
        if (e.ev === 'error' && e.id === cur) {
          // not allowed in other pages (101, 150) or gone: the next one
          tried.add(cur);
          delete songs[song];
          cur = '';
          if (g) (list.length ? Promise.resolve(true) : find(g, q)).then((ok) => ok && choose());
        } else if (e.ev === 'time' && e.id === cur) {
          at = e.at;
          keep(false);
        }
      });
      // the last place, when the view goes (another visualization, the window closed)
      window.addEventListener('pagehide', () => keep(true));
    },

    // ---------------------------------------------------------------- the settings
    settings(host) {
      style(host);
      const T = (en, cs) => host.t(L(en, cs));
      const root = host.root;
      const box = document.createElement('div');
      box.className = 'lp-set';
      root.appendChild(box);
      const head = (text) => {
        const h = document.createElement('div');
        h.className = 'lp-h';
        h.textContent = text;
        return h;
      };
      const now = document.createElement('div');
      box.appendChild(head(T('The song that plays', 'Skladba, která hraje')));
      box.appendChild(now);
      const formBox = document.createElement('div');
      box.appendChild(formBox);
      host.ui.form(formBox, FIELDS);
      const note = document.createElement('div');
      note.className = 'lp-note';
      note.textContent = T('Videos from YouTube, muted: the music is the player\'s. Found by the search on sampl.cz, which keeps each search for everyone.', 'Videa z YouTube, bez zvuku: hudba je z přehrávače. Najde je hledání na sampl.cz, které si každé hledání pamatuje pro všechny.');
      box.appendChild(note);

      let track = null, gen = 0;
      async function paint() {
        const S = host.settings;
        const g = guess(track);
        now.innerHTML = '';
        const song = document.createElement('div');
        song.className = 'lp-song';
        song.textContent = track ? [track.title, track.artist].filter(Boolean).join(' · ') : T('Nothing plays.', 'Nic nehraje.');
        now.appendChild(song);
        if (!g) {
          if (track) now.appendChild(Object.assign(document.createElement('div'), { className: 'lp-note', textContent: T('This song gives no game or demo to look for.', 'U této skladby není jasné, jakou hru nebo demo hledat.') }));
          return;
        }
        // the search words, to change
        // no <form>: a sandboxed page without allow-forms never sends one (no submit event)
        const row = document.createElement('div');
        row.className = 'lp-q';
        const inp = document.createElement('input');
        inp.value = query(g, S);
        inp.setAttribute('aria-label', T('Search words', 'Hledaná slova'));
        const go = document.createElement('button');
        go.type = 'button';
        go.textContent = T('Search', 'Hledat');
        row.append(inp, go);
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            go.click();
          }
        });
        go.onclick = () => {
          const v = inp.value.trim();
          const queries = Object.assign({}, S.queries);
          if (v && v !== query(g, Object.assign({}, S, { queries: {} }))) queries[g.game] = v;
          else delete queries[g.game];
          const picks = Object.assign({}, S.picks);
          delete picks[g.game];
          host.set({ queries, picks });
          paint();
        };
        now.appendChild(row);
        if ((S.queries || {})[g.game] || (S.picks || {})[g.game]) {
          const auto = document.createElement('button');
          auto.type = 'button';
          auto.className = 'lp-auto';
          auto.textContent = T('Back to the video found by itself', 'Zpět na video, které se najde samo');
          auto.onclick = () => {
            const queries = Object.assign({}, S.queries), picks = Object.assign({}, S.picks);
            delete queries[g.game];
            delete picks[g.game];
            host.set({ queries, picks });
            paint();
          };
          now.appendChild(auto);
        }
        const list = document.createElement('div');
        list.className = 'lp-list';
        list.textContent = T('Looking…', 'Hledám…');
        now.appendChild(list);
        const my = ++gen;
        let ranked = [];
        try {
          ranked = await lookUp(g, S);
        } catch (err) {
          if (my === gen) list.textContent = err.message === 'quota' ? T('The search has run out for today.', 'Hledání má pro dnešek vyčerpáno.') : T('The search is not available now.', 'Hledání teď není k dispozici.');
          return;
        }
        if (my !== gen) return;
        list.textContent = '';
        if (!ranked.length) list.textContent = T('Nothing found: try other words.', 'Nic se nenašlo: zkus jiná slova.');
        const pick = (S.picks || {})[g.game];
        const on = pick || (ranked.find((r) => r.match >= 0.5) || {}).it?.id;
        for (const { it } of ranked) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'lp-item' + (it.id === on ? ' on' : '');
          const img = document.createElement('img');
          img.src = it.thumb;
          img.alt = '';
          img.loading = 'lazy';
          const txt = document.createElement('div');
          const t = document.createElement('div');
          t.className = 't';
          t.textContent = it.title;
          const m = document.createElement('div');
          m.className = 'm';
          m.textContent = [it.channel, it.seconds ? mmss(it.seconds) : '', it.published ? it.published.slice(0, 4) : ''].filter(Boolean).join(' · ');
          txt.append(t, m);
          b.append(img, txt);
          b.onclick = () => {
            const picks = Object.assign({}, host.settings.picks, { [g.game]: it.id });
            host.set({ picks });
            for (const x of list.children) x.classList.toggle('on', x === b);
          };
          list.appendChild(b);
        }
      }
      host.onTrack((t) => {
        const was = guess(track);
        track = t;
        const g = guess(t);
        // a new game, or nothing before: the list again (the next level of the same game: no)
        if (!was || !g || was.game !== g.game) paint();
      });
    },

    // for tests: node can load this file with a ModMelo stub and call these
    _test: { clean, guess, computer, query, rank, lookUp, describe, songKey, DEFAULTS }
  });
})();
