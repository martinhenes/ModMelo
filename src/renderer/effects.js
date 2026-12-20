'use strict';
/*
  Built-in plugins (Settings → Plugins): a chain of effects between every player and the
  speakers. Everything ModMelo plays goes into FX.input(); with no plugin on, that is wired
  straight to the output and costs nothing.

  How each source reaches the chain:
    tracker / chip engines   their gain node feeds FX.input() (renderer.js)
    WebKit <audio>           createMediaElementSource → FX.input() (renderer.js, vizAttach)
    Chromium <audio>         the element keeps playing to the speakers while no plugin is on.
                             With plugins on, its captureStream() copy (the one the analyzer
                             reads) goes through the chain and the element itself is muted.
                             captureStream() ignores the element's volume and mute, so those
                             two are kept here (shimVolume) and applied by a gain node.
    WebKit live streams      play straight to the speakers: no plugins (see appliesNow)
    streams without CORS     their capture is silent: they play without plugins

  The DSP of most effects is in fx.worklet.js; the equalizer, compressor, reverb and
  convolution use Web Audio nodes. An effect that is switched off is taken apart, so it
  costs nothing.

  Settings: fxOn (master switch) and fx = { order: [id], on: { id: bool }, p: { id: params } };
  fxProf: the same for one song or one kind of player (see Profiles).
  A custom impulse response for Convolution stays on this device (IndexedDB).
*/

const FX = (() => {
  // ---------------------------------------------------------------------------
  // Definitions
  // ---------------------------------------------------------------------------
  // Parameter: k (key), min, max, step, def, u (unit for the value text), log (slider on a
  // log scale), off (the value that means "off", shown as such)
  const EQ_BANDS = [
    { type: 'lowshelf', f: 80 },
    { type: 'peaking', f: 250 },
    { type: 'peaking', f: 1000 },
    { type: 'peaking', f: 4000 },
    { type: 'highshelf', f: 12000 }
  ];
  const eqParams = () => {
    const p = [];
    EQ_BANDS.forEach((b, i) => {
      const n = i + 1;
      p.push({ k: `f${n}`, min: 20, max: 20000, step: 1, def: b.f, u: 'Hz', log: true });
      p.push({ k: `g${n}`, min: -15, max: 15, step: 0.5, def: 0, u: 'dB' });
      p.push({ k: `q${n}`, min: 0.3, max: 8, step: 0.05, def: b.type === 'peaking' ? 1 : 0.71, u: '' });
    });
    return p;
  };
  const eqPreset = (gains, extra = {}) => {
    const p = {};
    EQ_BANDS.forEach((b, i) => {
      p[`f${i + 1}`] = b.f;
      p[`g${i + 1}`] = gains[i];
      p[`q${i + 1}`] = b.type === 'peaking' ? 1 : 0.71;
    });
    return Object.assign(p, extra);
  };

  const DEFS = [
    {
      id: 'denoise', worklet: true,
      params: [
        { k: 'reduce', min: 0, max: 30, step: 1, def: 12, u: 'dB' },
        { k: 'sens', min: 0, max: 100, step: 1, def: 40, u: '%' }
      ]
    },
    {
      // the whole song higher or lower, at the same tempo: A4 at this frequency instead of 440 Hz
      id: 'tuning', worklet: true,
      params: [{ k: 'a4', min: 415, max: 466, step: 1, def: 432, u: 'Hz' }],
      presets: {
        a432: { a4: 432 },
        a440: { a4: 440 },
        a442: { a4: 442 },
        a415: { a4: 415 }
      }
    },
    {
      id: 'eq',
      params: eqParams(),
      presets: {
        flat: eqPreset([0, 0, 0, 0, 0]),
        bassBoost: eqPreset([6, 2, 0, 0, 0]),
        loudness: eqPreset([5, 0, -1.5, 1, 4]),
        warm: eqPreset([2.5, 1.5, 0, -2, -4]),
        bright: eqPreset([0, -1, 0, 2.5, 5]),
        vocal: eqPreset([-2, -1, 3, 2, 0])
      }
    },
    {
      id: 'bass', worklet: true,
      params: [
        { k: 'freq', min: 40, max: 200, step: 1, def: 90, u: 'Hz' },
        { k: 'harm', min: 0, max: 100, step: 1, def: 50, u: '%' },
        { k: 'boost', min: 0, max: 12, step: 0.5, def: 4, u: 'dB' }
      ]
    },
    {
      id: 'exciter', worklet: true,
      params: [
        { k: 'freq', min: 1000, max: 10000, step: 10, def: 3500, u: 'Hz', log: true },
        { k: 'drive', min: 0, max: 100, step: 1, def: 40, u: '%' },
        { k: 'amount', min: 0, max: 100, step: 1, def: 30, u: '%' }
      ]
    },
    {
      id: 'tape', worklet: true,
      params: [
        { k: 'drive', min: 0, max: 24, step: 0.5, def: 8, u: 'dB' },
        { k: 'bias', min: 0, max: 100, step: 1, def: 25, u: '%' },
        { k: 'tone', min: 3000, max: 20000, step: 10, def: 12000, u: 'Hz', log: true },
        { k: 'out', min: -12, max: 6, step: 0.5, def: 0, u: 'dB' }
      ]
    },
    {
      id: 'bitcrush', worklet: true,
      params: [
        { k: 'bits', min: 1, max: 16, step: 1, def: 8, u: 'bit' },
        { k: 'rate', min: 1000, max: 44100, step: 1, def: 11025, u: 'Hz', log: true },
        { k: 'mix', min: 0, max: 100, step: 1, def: 100, u: '%' }
      ],
      presets: {
        c64: { bits: 4, rate: 7800, mix: 100 },
        amiga: { bits: 8, rate: 16574, mix: 100 },
        lofi: { bits: 6, rate: 5500, mix: 100 }
      }
    },
    {
      id: 'stereo', worklet: true,
      params: [
        { k: 'width', min: 0, max: 200, step: 1, def: 140, u: '%' },
        { k: 'bassMono', min: 0, max: 300, step: 5, def: 120, u: 'Hz', off: 0 }
      ]
    },
    {
      id: 'crossfeed', worklet: true,
      params: [
        { k: 'fcut', min: 300, max: 2000, step: 10, def: 700, u: 'Hz' },
        { k: 'feed', min: 1, max: 15, step: 0.5, def: 4.5, u: 'dB' }
      ],
      presets: {
        bs2b: { fcut: 700, feed: 4.5 },
        chumoy: { fcut: 700, feed: 6 },
        meier: { fcut: 650, feed: 9.5 }
      }
    },
    {
      id: 'conv',
      params: [
        { k: 'ir', type: 'select', options: ['small', 'tv', 'radio', 'phone', 'room', 'studio', 'hall', 'custom'], def: 'small' },
        { k: 'mix', min: 0, max: 100, step: 1, def: 100, u: '%' }
      ]
    },
    {
      id: 'reverb',
      params: [
        { k: 'decay', min: 0.2, max: 8, step: 0.1, def: 1.8, u: 's' },
        { k: 'predelay', min: 0, max: 100, step: 1, def: 15, u: 'ms' },
        { k: 'damp', min: 0, max: 100, step: 1, def: 50, u: '%' },
        { k: 'mix', min: 0, max: 100, step: 1, def: 20, u: '%' }
      ]
    },
    {
      id: 'comp',
      params: [
        { k: 'threshold', min: -60, max: 0, step: 1, def: -24, u: 'dB' },
        { k: 'ratio', min: 1, max: 20, step: 0.5, def: 4, u: ':1' },
        { k: 'knee', min: 0, max: 40, step: 1, def: 12, u: 'dB' },
        { k: 'attack', min: 0, max: 200, step: 1, def: 10, u: 'ms' },
        { k: 'release', min: 10, max: 1000, step: 5, def: 250, u: 'ms' },
        { k: 'makeup', min: 0, max: 24, step: 0.5, def: 6, u: 'dB' }
      ]
    },
    {
      id: 'limiter', worklet: true,
      params: [
        { k: 'ceiling', min: -12, max: 0, step: 0.1, def: -1, u: 'dB' },
        { k: 'release', min: 10, max: 1000, step: 5, def: 100, u: 'ms' },
        { k: 'input', min: 0, max: 12, step: 0.5, def: 0, u: 'dB' }
      ]
    }
  ];
  const DEF = Object.fromEntries(DEFS.map((d) => [d.id, d]));
  const IDS = DEFS.map((d) => d.id);
  const defaults = (id) => Object.fromEntries(DEF[id].params.map((p) => [p.k, p.def]));

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  function clampParam(def, v) {
    if (def.type === 'select') return def.options.includes(v) ? v : def.def;
    const n = Number(v);
    if (!isFinite(n)) return def.def;
    return Math.min(def.max, Math.max(def.min, n));
  }

  // The fx settings, filled in and kept in range (older or synced copies may lack effects)
  // VST3 plug-ins of the user's own (vst.js) are in the same order list as "vst:<key>"
  const isVst = (id) => typeof id === 'string' && id.startsWith('vst:');
  const vstKey = (id) => id.slice(4);
  const vstEntry = (id) => globalFx().vst.find((v) => `vst:${v.key}` === id) || null;

  // The global fx settings (the VST3 list is always theirs)
  function globalFx() {
    const s = state.settings;
    if (!s.fx || typeof s.fx !== 'object') s.fx = {};
    const fx = s.fx;
    fx.vst = Array.isArray(fx.vst) ? fx.vst.filter((v) => v && typeof v.key === 'string' && typeof v.path === 'string') : [];
    return fx;
  }

  // The fx settings that apply now: a profile (see Profiles) or the global ones
  function cfg() {
    const g = globalFx();
    const a = activeProf();
    const fx = a ? a.fx : g;
    if (fx !== g) Object.defineProperty(fx, 'vst', { value: g.vst, enumerable: false, configurable: true, writable: true });
    const vstIds = new Set(g.vst.map((v) => `vst:${v.key}`));
    const order = Array.isArray(fx.order) ? fx.order.filter((id, i, a) => (DEF[id] || vstIds.has(id)) && a.indexOf(id) === i) : [];
    for (const id of IDS) if (!order.includes(id)) order.splice(Math.min(IDS.indexOf(id), order.length), 0, id);
    for (const id of vstIds) if (!order.includes(id)) order.push(id);
    fx.order = order;
    if (!fx.on || typeof fx.on !== 'object') fx.on = {};
    if (!fx.p || typeof fx.p !== 'object') fx.p = {};
    for (const id of Object.keys(fx.on)) if (isVst(id) && !vstIds.has(id)) delete fx.on[id];
    for (const id of vstIds) fx.on[id] = !!fx.on[id];
    for (const id of IDS) {
      fx.on[id] = !!fx.on[id];
      const p = fx.p[id] && typeof fx.p[id] === 'object' ? fx.p[id] : {};
      for (const d of DEF[id].params) p[d.k] = d.k in p ? clampParam(d, p[d.k]) : d.def;
      fx.p[id] = p;
    }
    return fx;
  }

  // ---------------------------------------------------------------------------
  // Profiles: the whole chain (order, on, parameters) saved for one song or for one kind of
  // player. settings.fxProf = { s: { songKey: { t: title, g: group, order, on, p } },
  // e: { group: { order, on, p } } }. What plays takes its song's profile, else its
  // player's, else the global settings; changes on the page go to the one that applies.
  // VST3 plug-ins: their list and their own state stay global, a profile switches them on
  // or off and has them in its order.
  // ---------------------------------------------------------------------------
  const GROUP_OF_ENGINE = { sidplayfp: 'sid', pt3: 'ay', ayreg: 'ay', stsound: 'ym', psgplay: 'ym', asap: 'sap', gme: 'gme', adplug: 'opl', tfmx: 'tfmx', hively: 'tracker' };
  const GROUP_NAMES = { tracker: 'Tracker (MOD, XM, S3M, IT…)', sid: 'SID (C64)', ay: 'AY (ZX Spectrum, CPC)', ym: 'Atari ST (YM, SNDH)', sap: 'Atari 8-bit (SAP)', gme: 'GME (NES, SNES, Game Boy…)', opl: 'AdLib (OPL)', tfmx: 'TFMX (Amiga)' };
  const groupName = (g) => (g === 'audio' || g === 'radio' ? T(`fx.prof.${g}`) : GROUP_NAMES[g] || (typeof CHIP_ENGINES !== 'undefined' && CHIP_ENGINES[g] && CHIP_ENGINES[g].name) || g);
  let here = { song: null, title: '', group: null }; // what plays (or is chosen) now
  let activeId = 'g';

  function profs() {
    const s = state.settings;
    let P = s.fxProf;
    if (!P || typeof P !== 'object') P = s.fxProf = {};
    if (!P.s || typeof P.s !== 'object') P.s = {};
    if (!P.e || typeof P.e !== 'object') P.e = {};
    return P;
  }

  function activeProf() {
    const P = profs();
    if (here.song && P.s[here.song]) return { kind: 's', key: here.song, fx: P.s[here.song] };
    if (here.group && P.e[here.group]) return { kind: 'e', key: here.group, fx: P.e[here.group] };
    return null;
  }
  const idOf = (a) => (a ? `${a.kind}:${a.key}` : 'g');

  function groupOf(t) {
    if (!t) return null;
    if (t.type === 'stream') return 'radio';
    if (t.type === 'module') return 'tracker';
    if (t.type === 'chip' && t.engine) return GROUP_OF_ENGINE[t.engine] || t.engine;
    return 'audio';
  }

  // A song (or radio station) starts: its profile applies before the sound does
  function useFor(t, station = null) {
    if (station) here = { song: `radio:${station.url || station.id || station.name}`, title: station.name || '', group: 'radio' };
    else if (t) here = { song: `${trackKey(t)}${t.cueStart != null ? `#${t.cueStart}` : ''}`, title: t.title || fileNameOf(t), group: groupOf(t) };
    else here = { song: null, title: '', group: null };
    profChanged(false);
  }

  // The settings that apply may have changed: the chain follows them
  function profChanged(force) {
    const id = idOf(activeProf());
    if (!force && id === activeId) return renderProf();
    activeId = id;
    const c = cfg();
    if (inNode) for (const k of Object.keys(nodes)) if (!isVst(k)) nodes[k].set(c.p[k]);
    if (VST.available) for (const e of c.vst) if (c.on[`vst:${e.key}`] && !VST.get(e.key)) loadVst(e);
    render();
    if (inNode) rewire();
    renderSignalPath();
  }

  const plain = (fx) => JSON.parse(JSON.stringify({ order: fx.order, on: fx.on, p: fx.p }));

  function saveProf(kind) {
    const P = profs();
    const copy = plain(cfg());
    let name;
    if (kind === 's') {
      if (!here.song) return;
      P.s[here.song] = { t: here.title, g: here.group, ...copy };
      name = here.title;
    } else {
      if (!here.group) return;
      P.e[here.group] = copy;
      name = groupName(here.group);
    }
    scheduleSave();
    profChanged(true);
    toast(T('fx.prof.savedToast', { name }), 'ok');
  }

  function deleteProf(kind, key) {
    const P = profs();
    const bag = kind === 's' ? P.s : P.e;
    if (!bag[key]) return;
    const name = kind === 's' ? bag[key].t || key : groupName(key);
    delete bag[key];
    scheduleSave();
    profChanged(true);
    toast(T('fx.prof.deletedToast', { name }), 'ok');
  }

  function renderProf() {
    const box = $('#fxProf');
    if (!box) return;
    const P = profs();
    const a = activeProf();
    const now = !a ? T('fx.prof.global') : a.kind === 's' ? T('fx.prof.song', { name: P.s[a.key].t || '?' }) : T('fx.prof.group', { name: groupName(a.key) });
    const btns = [];
    if (here.song && !P.s[here.song]) btns.push(`<button type="button" class="btn" data-prof="saveSong" title="${esc(here.title)}">${esc(T('fx.prof.saveSong'))}</button>`);
    if (here.group && !P.e[here.group]) btns.push(`<button type="button" class="btn" data-prof="saveGroup">${esc(T('fx.prof.saveGroup', { name: groupName(here.group) }))}</button>`);
    if (a) btns.push(`<button type="button" class="btn" data-prof="del" data-kind="${a.kind}" data-key="${esc(a.key)}">${esc(T('fx.prof.del'))}</button>`);
    const saved = [
      ...Object.keys(P.e).map((k) => ({ kind: 'e', key: k, name: groupName(k) })),
      ...Object.keys(P.s).map((k) => ({ kind: 's', key: k, name: P.s[k].t || k, sub: P.s[k].g ? groupName(P.s[k].g) : '' }))
    ];
    const chips = saved
      .map((x) => {
        const on = a && a.kind === x.kind && a.key === x.key;
        const del = T('fx.prof.delOne', { name: x.name });
        return `<span class="fx-prof-chip${on ? ' on' : ''}${x.kind === 's' ? ' song' : ''}" title="${esc(x.sub ? `${x.name} · ${x.sub}` : x.name)}"><span class="fx-prof-name">${esc(x.name)}</span><button type="button" class="fx-prof-x" data-prof="del" data-kind="${x.kind}" data-key="${esc(x.key)}" title="${esc(del)}" aria-label="${esc(del)}">×</button></span>`;
      })
      .join('');
    box.innerHTML = `<div class="set-row">
        <div><div class="set-label">${esc(T('fx.prof.title'))}: <span class="fx-prof-now${a ? ' on' : ''}">${esc(now)}</span></div><div class="set-hint">${esc(T('fx.prof.hint'))}</div></div>
        <div class="fx-prof-btns">${btns.join('')}</div>
      </div>
      ${saved.length ? `<div class="fx-prof-list"><span class="fx-prof-lbl">${esc(T('fx.prof.saved'))}</span>${chips}</div>` : ''}`;
  }

  const masterOn = () => state.settings.fxOn !== false;
  const enabledIds = () => {
    const c = cfg();
    // a VST3 plug-in joins the chain once its host has it loaded
    return masterOn() ? c.order.filter((id) => c.on[id] && (!isVst(id) || VST.ready(vstKey(id)))) : [];
  };

  // ---------------------------------------------------------------------------
  // Audio graph
  // ---------------------------------------------------------------------------
  let ctx = null;
  let inNode = null;
  let outNode = null;
  let workletLoad = null;
  const nodes = {}; // id -> { in, out, set(p), … }
  let wired = []; // ids in the chain now
  let wireGen = 0;

  function input() {
    if (!inNode) {
      vizEnsure();
      ctx = viz.ctx;
      inNode = ctx.createGain();
      outNode = ctx.createGain();
      outNode.connect(ctx.destination);
      inNode.connect(outNode);
      // settings loaded before the first sound: build the chain now
      if (enabledIds().length) rewire();
    }
    return inNode;
  }

  const loadWorklet = () => (workletLoad ||= ctx.audioWorklet.addModule('fx.worklet.js'));

  // A section of the graph with its own in and out
  function shell() {
    return { in: ctx.createGain(), out: ctx.createGain() };
  }

  function smooth(param, v, tc = 0.02) {
    if (!isFinite(v)) return;
    param.setTargetAtTime(v, ctx.currentTime, tc);
  }

  const dbg = (db) => Math.pow(10, db / 20);

  function makeNode(id, p) {
    if (isVst(id)) {
      const n = shell();
      n.node = VST.node(vstKey(id), ctx);
      n.in.connect(n.node);
      n.node.connect(n.out);
      n.set = () => {};
      return n;
    }
    const d = DEF[id];
    if (d.worklet) {
      const n = shell();
      n.node = new AudioWorkletNode(ctx, 'mm-fx', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: { type: id, p }
      });
      n.in.connect(n.node);
      n.node.connect(n.out);
      n.set = (q) => n.node.port.postMessage({ p: q });
      if (id === 'limiter') n.node.port.onmessage = (e) => (n.gr = e.data.gr);
      return n;
    }
    if (id === 'eq') {
      const n = shell();
      n.bands = EQ_BANDS.map((b) => {
        const f = ctx.createBiquadFilter();
        f.type = b.type;
        return f;
      });
      let prev = n.in;
      for (const f of n.bands) {
        prev.connect(f);
        prev = f;
      }
      prev.connect(n.out);
      n.set = (q) => n.bands.forEach((f, i) => {
        smooth(f.frequency, q[`f${i + 1}`], 0.01);
        smooth(f.gain, q[`g${i + 1}`], 0.01);
        smooth(f.Q, q[`q${i + 1}`], 0.01);
      });
      return n;
    }
    if (id === 'comp') {
      const n = shell();
      n.comp = ctx.createDynamicsCompressor();
      n.makeup = ctx.createGain();
      n.in.connect(n.comp);
      n.comp.connect(n.makeup);
      n.makeup.connect(n.out);
      n.set = (q) => {
        smooth(n.comp.threshold, q.threshold);
        smooth(n.comp.ratio, q.ratio);
        smooth(n.comp.knee, q.knee);
        n.comp.attack.value = q.attack / 1000;
        n.comp.release.value = q.release / 1000;
        smooth(n.makeup.gain, dbg(q.makeup));
      };
      return n;
    }
    // reverb, conv: dry + convolved wet
    const n = shell();
    n.dry = ctx.createGain();
    n.wet = ctx.createGain();
    n.conv = ctx.createConvolver();
    n.conv.normalize = true;
    n.in.connect(n.dry);
    n.dry.connect(n.out);
    if (id === 'reverb') {
      n.pre = ctx.createDelay(0.2);
      n.in.connect(n.pre);
      n.pre.connect(n.conv);
    } else {
      n.in.connect(n.conv);
    }
    n.conv.connect(n.wet);
    n.wet.connect(n.out);
    n.irKey = '';
    n.set = (q) => {
      // the wet part of a reverb is quieter than the music: make it count
      const mix = q.mix / 100;
      smooth(n.dry.gain, id === 'reverb' ? 1 - mix * 0.5 : 1 - mix);
      smooth(n.wet.gain, id === 'reverb' ? mix * 1.4 : mix);
      if (n.pre) smooth(n.pre.delayTime, q.predelay / 1000, 0.01);
      const key = id === 'reverb' ? `${q.decay}|${q.damp}` : `${q.ir}|${q.ir === 'custom' ? q.irName || '' : ''}`;
      if (key === n.irKey) return;
      n.irKey = key;
      clearTimeout(n.irTimer);
      n.irTimer = setTimeout(async () => {
        try {
          const buf = id === 'reverb' ? reverbIR(q.decay, q.damp / 100) : await convIR(q.ir);
          if (n.irKey === key && buf) n.conv.buffer = buf;
        } catch {
          /* keeps the previous response */
        }
      }, id === 'reverb' ? 120 : 0);
    };
    return n;
  }

  // Connects the enabled effects in their order. Fades the output out and back in around
  // the change so that switching plugins does not click.
  async function rewire() {
    if (!inNode) return;
    const gen = ++wireGen;
    const ids = enabledIds();
    const c = cfg();
    try {
      if (ids.some((id) => isVst(id) || DEF[id].worklet)) await loadWorklet();
    } catch {
      /* no AudioWorklet: those effects stay out */
    }
    if (gen !== wireGen) return;
    for (const id of ids) {
      if (!nodes[id]) {
        try {
          nodes[id] = makeNode(id, { ...c.p[id] });
          nodes[id].set(c.p[id]);
        } catch {
          /* this effect cannot run here */
        }
      }
    }
    const chain = ids.filter((id) => nodes[id]);
    if (chain.join() === wired.join()) return dropUnused(chain);
    const t = ctx.currentTime;
    outNode.gain.cancelScheduledValues(t);
    outNode.gain.setTargetAtTime(0, t, 0.006);
    await new Promise((r) => setTimeout(r, ctx.state === 'running' ? 30 : 0));
    if (gen !== wireGen) return;
    inNode.disconnect();
    for (const id of wired) if (nodes[id]) nodes[id].out.disconnect();
    let prev = inNode;
    for (const id of chain) {
      prev.connect(nodes[id].in);
      prev = nodes[id].out;
    }
    prev.connect(outNode);
    wired = chain;
    outNode.gain.cancelScheduledValues(ctx.currentTime);
    outNode.gain.setTargetAtTime(1, ctx.currentTime, 0.01);
    dropUnused(chain);
    routeAll();
  }

  // Built-in effects that are off are taken apart: a worklet would keep running and a
  // convolver keep convolving. Made again when switched on. (VST plug-ins keep their node:
  // removing one has its own way.)
  function dropUnused(chain) {
    for (const id of Object.keys(nodes)) {
      if (chain.includes(id) || isVst(id)) continue;
      const n = nodes[id];
      delete nodes[id];
      try {
        n.in.disconnect();
        n.out.disconnect();
        if (n.node && n.node.port) n.node.port.postMessage({ stop: true });
        if (n.conv) n.conv.buffer = null;
      } catch {
        /* already apart */
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Impulse responses
  // ---------------------------------------------------------------------------
  // Decaying noise, darker as it fades (damping), different in each ear
  function reverbIR(decay, damp, early = false) {
    const sr = ctx.sampleRate;
    const len = Math.max(64, Math.round(sr * decay * 1.05));
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      let seed = ch ? 0x2545f491 : 0x9e3779b9;
      const rnd = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return ((seed >>> 0) / 4294967296) * 2 - 1;
      };
      const fade = Math.round(sr * 0.003);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const fc = Math.max(250, 17000 * Math.pow(10, (-damp * 1.8 * t) / decay));
        const a = Math.exp((-2 * Math.PI * fc) / sr);
        lp = (1 - a) * rnd() + a * lp;
        d[i] = lp * Math.exp((-6.9 * t) / decay) * (i < fade ? i / fade : 1);
      }
      if (early) {
        // a few distinct early reflections, as in a real room
        const taps = ch ? [0.0071, 0.0113, 0.0187, 0.0262, 0.0349] : [0.0059, 0.0127, 0.0171, 0.0241, 0.0383];
        taps.forEach((s, k) => {
          const i = Math.round(s * sr);
          if (i < len) d[i] += (ch ? -1 : 1) * (k % 2 ? -1 : 1) * 0.5 * Math.pow(0.75, k);
        });
      }
    }
    return buf;
  }

  // Loudspeakers: the response of a small speaker, a TV, a radio, a telephone
  const SPEAKERS = {
    small: [['highpass', 160, 0.9], ['peaking', 900, 1.2, 3], ['peaking', 2800, 1.5, 4], ['lowpass', 6500, 1.1]],
    tv: [['highpass', 220, 1], ['peaking', 1800, 1, 5], ['lowpass', 5200, 0.9]],
    radio: [['highpass', 380, 1.2], ['peaking', 1400, 1.4, 6], ['lowpass', 3600, 1]],
    phone: [['highpass', 320, 1.4], ['peaking', 1800, 1, 4], ['lowpass', 3300, 1.4]]
  };
  const irCache = {};
  async function convIR(name) {
    if (name === 'custom') return customIR();
    if (irCache[name] && irCache[name].sampleRate === ctx.sampleRate) return irCache[name];
    let buf;
    if (name === 'room') buf = reverbIR(0.35, 0.5, true);
    else if (name === 'studio') buf = reverbIR(0.7, 0.35, true);
    else if (name === 'hall') buf = reverbIR(2.6, 0.55, true);
    else {
      const sr = ctx.sampleRate;
      const len = Math.round(sr * 0.08);
      const off = new OfflineAudioContext(1, len, sr);
      const imp = off.createBuffer(1, len, sr);
      imp.getChannelData(0)[0] = 1;
      // the cabinet: a weak echo a few milliseconds later
      imp.getChannelData(0)[Math.round(sr * 0.0042)] = 0.18;
      const src = off.createBufferSource();
      src.buffer = imp;
      let prev = src;
      for (const [type, f, q, g] of SPEAKERS[name] || SPEAKERS.small) {
        const b = off.createBiquadFilter();
        b.type = type;
        b.frequency.value = f;
        b.Q.value = q;
        if (g) b.gain.value = g;
        prev.connect(b);
        prev = b;
      }
      prev.connect(off.destination);
      src.start();
      buf = await off.startRendering();
    }
    irCache[name] = buf;
    return buf;
  }

  // ---------------------------------------------------------------------------
  // Custom impulse response (IndexedDB, this device only)
  // ---------------------------------------------------------------------------
  const idb = () =>
    new Promise((resolve, reject) => {
      const r = indexedDB.open('modmelo-fx', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('ir');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  async function idbDo(mode, fn) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('ir', mode);
      const req = fn(tx.objectStore('ir'));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
    });
  }
  let customBuf = null;
  async function customIR() {
    if (customBuf && customBuf.sampleRate === ctx.sampleRate) return customBuf;
    const bytes = await idbDo('readonly', (s) => s.get('custom'));
    if (!bytes) return convIR('room');
    customBuf = await ctx.decodeAudioData(bytes.slice(0));
    return customBuf;
  }

  async function loadIrFile(file) {
    vizEnsure();
    ctx ||= viz.ctx;
    const bytes = await file.arrayBuffer();
    const buf = await ctx.decodeAudioData(bytes.slice(0));
    if (buf.duration > 20) throw new Error('too long');
    await idbDo('readwrite', (s) => s.put(bytes, 'custom'));
    customBuf = buf;
    const c = cfg();
    c.p.conv.ir = 'custom';
    c.p.conv.irName = file.name;
    paramsChanged('conv');
  }

  // ---------------------------------------------------------------------------
  // Chromium <audio>: the chain hears the element's captured stream
  // ---------------------------------------------------------------------------
  const shims = new Map(); // element -> { vol, muted, src, gain, routed }

  function shimVolume(el) {
    if (shims.has(el)) return;
    const P = HTMLMediaElement.prototype;
    const V = Object.getOwnPropertyDescriptor(P, 'volume');
    const M = Object.getOwnPropertyDescriptor(P, 'muted');
    const s = { vol: V.get.call(el), muted: M.get.call(el), src: null, gain: null, routed: false };
    s.apply = () => {
      M.set.call(el, s.routed ? true : s.muted);
      V.set.call(el, s.vol);
      if (s.gain) smooth(s.gain.gain, s.routed && !s.muted ? s.vol : 0, 0.005);
    };
    Object.defineProperty(el, 'volume', {
      configurable: true,
      get: () => s.vol,
      set: (v) => {
        s.vol = Math.min(1, Math.max(0, Number(v) || 0));
        s.apply();
      }
    });
    Object.defineProperty(el, 'muted', {
      configurable: true,
      get: () => s.muted,
      set: (m) => {
        s.muted = !!m;
        s.apply();
      }
    });
    shims.set(el, s);
  }

  // Routes one shimmed element: through the chain when plugins are on and its capture
  // carries sound, else straight to the speakers as before
  function route(el, s) {
    const want = !!(s.src && wired.length && !(corsFallback && el === streamAudio));
    if (want && !s.gain) {
      s.gain = ctx.createGain();
      s.gain.gain.value = 0;
      s.gain.connect(input());
    }
    if (s.src && s.gain && !s.connected) {
      s.src.connect(s.gain);
      s.connected = true;
    }
    s.routed = want;
    s.apply();
  }

  function routeAll() {
    for (const [el, s] of shims) route(el, s);
  }

  // vizAttach made a source of the element's newest captured track
  function capture(el, src) {
    const s = shims.get(el);
    if (!s) return;
    if (s.src !== src) {
      s.src = src;
      s.connected = false;
    }
    route(el, s);
  }

  // vizDetach disconnected a captured source
  function uncapture(src) {
    for (const [el, s] of shims) {
      if (s.src === src) {
        s.src = null;
        s.connected = false;
        route(el, s);
      }
    }
  }

  // Whether the chain is in the path of what plays now (for the signal path)
  function appliesNow() {
    if (!wired.length && !enabledIds().length) return false;
    if (NO_CAPTURE && media === streamAudio && streamAudio !== audio) return false;
    if (!NO_CAPTURE && isAudioEl(media) && corsFallback) return false;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Settings page
  // ---------------------------------------------------------------------------
  const open = new Set();
  let eqBand = 0;
  let saveTimer = 0;

  function paramsChanged(id) {
    const c = cfg();
    if (nodes[id]) nodes[id].set(c.p[id]);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => scheduleSave(), 250);
    if (id === 'eq') drawEq();
  }

  function fmtVal(d, v) {
    if (d.vst) return d.text || '';
    if (d.off !== undefined && v === d.off) return T('fx.off');
    if (d.u === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2).replace(/\.?0+$/, '')} kHz` : `${Math.round(v)} Hz`;
    if (d.u === 'dB') return `${v > 0 ? '+' : ''}${Number(v.toFixed(1))} dB`;
    if (d.u === ':1') return `${Number(v.toFixed(1))}:1`;
    if (d.u === 's') return `${v.toFixed(1)} s`;
    if (d.u === '') return Number(v).toFixed(2);
    return `${Number(v.toFixed(1))} ${d.u}`;
  }

  // Log sliders run 0..1000
  const toSlider = (d, v) => (d.log ? Math.round((1000 * Math.log(v / d.min)) / Math.log(d.max / d.min)) : v);
  const fromSlider = (d, x) => {
    if (!d.log) return Number(x);
    const v = d.min * Math.pow(d.max / d.min, Number(x) / 1000);
    return v >= 1000 ? Math.round(v / 10) * 10 : Math.round(v);
  };

  // Rotary knobs, as on a mixing desk. A hidden range input holds the value (keyboard, screen
  // readers, the input/change events); the dial is drawn from it. Drag up/down (Shift: fine),
  // mouse wheel, double click: back to the default.
  const KNOB_A = 135; // the dial turns from -135° to +135°
  const polar = (r, deg) => {
    const a = (deg * Math.PI) / 180;
    return `${(30 + r * Math.sin(a)).toFixed(2)} ${(30 - r * Math.cos(a)).toFixed(2)}`;
  };
  const arcPath = (r, a0, a1) => (Math.abs(a1 - a0) < 0.01 ? '' : `M ${polar(r, a0)} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${polar(r, a1)}`);
  const KNOB_TICKS = Array.from({ length: 11 }, (_, i) => {
    const a = -KNOB_A + (i * 2 * KNOB_A) / 10;
    return `<path d="M ${polar(27.5, a)} L ${polar(29.5, a)}" />`;
  }).join('');

  function knob(id, d, v, label) {
    const min = d.log ? 0 : d.min;
    const max = d.log ? 1000 : d.max;
    const step = d.log ? 1 : d.step;
    const name = esc(label || T(`fx.p.${d.k}`));
    return `<div class="fx-knob" data-k="${d.k}">
      <span class="fx-knob-lab">${name}</span>
      <div class="fx-knob-dial" title="${name}">
        <svg viewBox="0 0 60 60" aria-hidden="true"><g class="fx-knob-ticks">${KNOB_TICKS}</g><path class="fx-knob-trk" d="${arcPath(24, -KNOB_A, KNOB_A)}" /><path class="fx-knob-arc" d="" /></svg>
        <div class="fx-knob-cap"><i></i></div>
        <input type="range" class="fx-knob-input" min="${min}" max="${max}" step="${step}" value="${toSlider(d, v)}" data-k="${d.k}" aria-label="${name}" />
      </div>
      <span class="ep-val mono">${esc(fmtVal(d, v))}</span>
    </div>`;
  }

  const knobs = (items) => (items.length ? `<div class="fx-knobs">${items.join('')}</div>` : '');

  function paramOf(inp) {
    const card = inp.closest('.fx-card');
    if (!card) return null;
    if (isVst(card.dataset.fx)) return vstParamDef(card.dataset.fx, Number(inp.dataset.k.slice(1)));
    return DEF[card.dataset.fx].params.find((x) => x.k === inp.dataset.k);
  }

  // A plug-in's parameter as a knob: normalized 0..1, its text from the plug-in
  function vstParamDef(id, pid) {
    const s = VST.get(vstKey(id));
    const p = s && s.info && s.info.params.find((x) => x.id === pid);
    if (!p) return null;
    return { k: `p${p.id}`, min: 0, max: 1, step: p.steps > 0 ? 1 / p.steps : 0.001, def: p.def, u: '', vst: true, text: p.text, name: p.name };
  }

  // Turns the dial to its input's value
  function paintKnob(inp) {
    const d = paramOf(inp);
    const k = inp.closest('.fx-knob');
    if (!d || !k) return;
    const min = +inp.min;
    const max = +inp.max;
    const f = (+inp.value - min) / (max - min);
    const a = -KNOB_A + f * 2 * KNOB_A;
    // controls around zero (gain in dB) light up from the middle
    const zero = !d.log && d.min < 0 && d.max > 0 ? -KNOB_A + ((0 - min) / (max - min)) * 2 * KNOB_A : -KNOB_A;
    k.querySelector('.fx-knob-cap').style.transform = `rotate(${a}deg)`;
    k.querySelector('.fx-knob-arc').setAttribute('d', arcPath(24, Math.min(zero, a), Math.max(zero, a)));
    k.querySelector('.ep-val').textContent = fmtVal(d, clampParam(d, fromSlider(d, inp.value)));
  }

  function bindKnobs(list) {
    let drag = null;
    const fire = (inp, type) => inp.dispatchEvent(new Event(type, { bubbles: true }));
    const setTo = (inp, x) => {
      const min = +inp.min;
      const max = +inp.max;
      const step = +inp.step || 1;
      const v = Math.min(max, Math.max(min, Math.round((x - min) / step) * step + min));
      if (+inp.value === v) return;
      inp.value = v;
      fire(inp, 'input');
    };
    list.addEventListener('pointerdown', (ev) => {
      const dial = ev.target.closest('.fx-knob-dial');
      if (!dial || ev.button) return;
      const inp = dial.querySelector('.fx-knob-input');
      drag = { inp, dial, y: ev.clientY, x0: +inp.value, id: ev.pointerId, moved: false };
      try {
        dial.setPointerCapture(ev.pointerId);
      } catch {
        /* gone */
      }
      dial.classList.add('turning');
      inp.focus({ preventScroll: true });
      ev.preventDefault();
    });
    list.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const { inp } = drag;
      // 180 px of travel for the whole range, ten times finer with Shift
      const range = +inp.max - +inp.min;
      const dy = drag.y - ev.clientY;
      if (Math.abs(dy) > 1) drag.moved = true;
      setTo(inp, drag.x0 + (dy / 180) * range * (ev.shiftKey ? 0.1 : 1));
    });
    const end = (ev) => {
      if (!drag || (ev && ev.pointerId !== drag.id)) return;
      const { inp, dial, moved } = drag;
      drag = null;
      dial.classList.remove('turning');
      if (moved) fire(inp, 'change');
    };
    list.addEventListener('pointerup', end);
    list.addEventListener('pointercancel', end);
    let wheelTimer = 0;
    list.addEventListener('wheel', (ev) => {
      const dial = ev.target.closest('.fx-knob-dial');
      if (!dial) return;
      ev.preventDefault();
      const inp = dial.querySelector('.fx-knob-input');
      const range = +inp.max - +inp.min;
      const unit = Math.max(+inp.step || 1, range / 100) * (ev.shiftKey ? 0.2 : 1);
      setTo(inp, +inp.value + (ev.deltaY < 0 ? unit : -unit));
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        if (inp.isConnected) fire(inp, 'change');
      }, 350);
    }, { passive: false });
    // arrows, Page Up/Down, Home/End turn the focused knob, not the player's shortcuts
    list.addEventListener('keydown', (ev) => {
      if (!ev.target.classList.contains('fx-knob-input')) return;
      if (/^(Arrow|Page|Home|End)/.test(ev.key)) ev.stopPropagation();
    });
    list.addEventListener('dblclick', (ev) => {
      const dial = ev.target.closest('.fx-knob-dial');
      if (!dial) return;
      const inp = dial.querySelector('.fx-knob-input');
      const d = paramOf(inp);
      if (!d) return;
      inp.value = toSlider(d, d.def);
      fire(inp, 'input');
      fire(inp, 'change');
    });
  }

  function presetRow(id) {
    const d = DEF[id];
    if (!d.presets) return '';
    const p = cfg().p[id];
    const cur = Object.keys(d.presets).find((k) => Object.entries(d.presets[k]).every(([pk, pv]) => p[pk] === pv)) || '';
    const opts = Object.keys(d.presets).map((k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(T(`fx.pre.${k}`))}</option>`);
    return `<label class="ep-row fx-row"><span class="ep-lab">${esc(T('fx.preset'))}</span><span class="ep-ctl"><select class="select" data-act="preset">${cur ? '' : `<option value="" selected>${esc(T('fx.custom'))}</option>`}${opts.join('')}</select></span></label>`;
  }

  function bodyHtml(id) {
    const d = DEF[id];
    const p = cfg().p[id];
    let h = presetRow(id);
    if (id === 'eq') {
      const n = eqBand + 1;
      const pd = (k) => d.params.find((x) => x.k === k);
      h += `<div class="fx-eq"><canvas class="fx-eq-canvas" height="150"></canvas></div>`;
      h += `<div class="fx-bands" role="tablist">${EQ_BANDS.map((b, i) => `<button type="button" class="fx-band ${i === eqBand ? 'active' : ''}" data-act="band" data-band="${i}">${esc(fmtVal(pd(`f${i + 1}`), p[`f${i + 1}`]))}<span class="mono">${esc(fmtVal(pd(`g${i + 1}`), p[`g${i + 1}`]))}</span></button>`).join('')}</div>`;
      const ks = [knob(id, pd(`f${n}`), p[`f${n}`], T('fx.p.freq')), knob(id, pd(`g${n}`), p[`g${n}`], T('fx.p.gain'))];
      if (EQ_BANDS[eqBand].type === 'peaking') ks.push(knob(id, pd(`q${n}`), p[`q${n}`], T('fx.p.q')));
      h += knobs(ks);
      h += `<div class="ep-note">${esc(T('fx.eqHint'))}</div>`;
    } else {
      const ks = [];
      for (const pd of d.params) {
        if (pd.type === 'select') {
          const opts = pd.options.map((o) => `<option value="${o}" ${o === p[pd.k] ? 'selected' : ''}>${esc(o === 'custom' && p.irName ? p.irName : T(`fx.ir.${o}`))}</option>`);
          h += `<label class="ep-row fx-row"><span class="ep-lab">${esc(T(`fx.p.${pd.k}`))}</span><span class="ep-ctl"><select class="select" data-k="${pd.k}">${opts.join('')}</select></span></label>`;
        } else ks.push(knob(id, pd, p[pd.k]));
      }
      h += knobs(ks);
      if (id === 'conv') h += `<div class="ep-row fx-row"><span class="ep-lab ep-hint">${esc(T('fx.irHint'))}</span><span class="ep-ctl"><button type="button" class="btn" data-act="loadIr">${esc(T('fx.loadIr'))}</button></span></div>`;
      if (id === 'comp' || id === 'limiter') h += `<div class="ep-row fx-row"><span class="ep-lab">${esc(T('fx.gr'))}</span><span class="ep-ctl fx-gr"><span class="fx-gr-bar"><i></i></span><span class="ep-val mono">0.0 dB</span></span></div>`;
    }
    h += `<div class="ep-foot"><button type="button" class="link-btn" data-act="reset">${esc(T('fx.reset'))}</button></div>`;
    return h;
  }

  // Parameters a user can turn (VST3 flags: read-only 2, hidden 16, program change 0x8000, bypass 0x10000)
  const vstVisible = (p) => !(p.flags & (2 | 16 | 0x8000 | 0x10000));
  const VST_FEW = 24;
  const vstAll = new Set();
  const vstKnobs = new Set(); // plug-ins with a window whose generic knobs are unfolded

  function vstBodyHtml(id) {
    const key = vstKey(id);
    const s = VST.get(key);
    const st = s ? s.status : 'idle';
    let h = '';
    if (!VST.available) return `<div class="ep-note warn">${esc(T('vst.na'))}</div>`;
    if (st === 'ready') {
      const ps = s.info.params.filter(vstVisible);
      const shown = vstAll.has(id) ? ps : ps.slice(0, VST_FEW);
      // With a window of its own, that window is the way to set the plug-in up; the generic
      // knobs are folded away. Without one, the knobs are all there is.
      const knobsOpen = !s.info.editor || vstKnobs.has(id);
      if (s.info.editor) {
        h += `<div class="fx-vst-hero"><button type="button" class="btn${s.editor ? '' : ' primary'} fx-vst-open" data-act="editor"><svg><use href="#i-expand"/></svg><span>${esc(T(s.editor ? 'vst.editorClose' : 'vst.editor'))}</span></button><span class="ep-hint">${esc(T('vst.editorHint'))}</span></div>`;
      }
      h += `<div class="fx-vst-bar">`;
      if (s.info.editor && ps.length) h += `<button type="button" class="link-btn" data-act="knobs" aria-expanded="${knobsOpen}">${esc(knobsOpen ? T('vst.hideParams') : T('vst.params', { n: ps.length }))}</button>`;
      h += `<button type="button" class="link-btn danger" data-act="remove">${esc(T('vst.remove'))}</button></div>`;
      if (knobsOpen) {
        if (!ps.length) h += `<div class="ep-note">${esc(T('vst.noParams'))}</div>`;
        else h += knobs(shown.map((p) => knob(id, vstParamDef(id, p.id), p.v, p.name)));
        if (ps.length > VST_FEW) h += `<div class="ep-foot"><button type="button" class="link-btn" data-act="allParams">${esc(vstAll.has(id) ? T('vst.fewerParams') : T('vst.allParams', { n: ps.length }))}</button></div>`;
      }
      if (!s.info.editor) h += `<div class="ep-note">${esc(T('vst.noEditor'))}</div>`;
    } else {
      const msg = st === 'error' ? T('vst.err', { msg: s.error }) : st === 'crashed' ? T('vst.crashed') : T('vst.loading');
      h += `<div class="ep-note${st === 'error' || st === 'crashed' ? ' warn' : ''}">${esc(msg)}</div>`;
      h += `<div class="fx-vst-bar">`;
      if (st === 'error' || st === 'crashed') h += `<button type="button" class="btn" data-act="reload">${esc(T('vst.reload'))}</button>`;
      h += `<button type="button" class="btn ghost danger" data-act="remove">${esc(T('vst.remove'))}</button></div>`;
    }
    h += `<div class="ep-note">${esc(T('vst.latency', { ms: VST.latencyMs }))}</div>`;
    return h;
  }

  function cardHtml(id, i, count) {
    const c = cfg();
    if (isVst(id)) {
      const e = vstEntry(id) || { name: '?', vendor: '' };
      const s = VST.get(vstKey(id));
      const on = c.on[id];
      const isOpen = open.has(id);
      const bad = s && (s.status === 'error' || s.status === 'crashed');
      return `<div class="fx-card vst${on ? ' on' : ''}${isOpen ? ' open' : ''}${bad ? ' bad' : ''}" data-fx="${id}">
      <div class="fx-head">
        <button type="button" class="fx-toggle fx-chev-only" data-act="open" aria-expanded="${isOpen}" aria-label="${esc(e.name)}"><svg class="fx-chev"><use href="#i-chev"/></svg></button>
        <button type="button" class="fx-toggle fx-vst-title" data-act="${s && s.status === 'ready' && s.info.editor ? 'editor' : 'open'}" title="${esc(s && s.status === 'ready' && s.info.editor ? T('vst.editor') : e.name)}"><span class="fx-title"><span class="fx-name">${esc(e.name)} <span class="fx-vst-badge">VST3</span></span><span class="fx-desc">${esc(e.vendor || e.path)}</span></span></button>
        <span class="fx-moves">
          <button type="button" class="icon-btn fx-mv up" data-act="up" title="${esc(T('fx.up'))}" aria-label="${esc(T('fx.up'))}" ${i === 0 ? 'disabled' : ''}><svg><use href="#i-chev"/></svg></button>
          <button type="button" class="icon-btn fx-mv down" data-act="down" title="${esc(T('fx.down'))}" aria-label="${esc(T('fx.down'))}" ${i === count - 1 ? 'disabled' : ''}><svg><use href="#i-chev"/></svg></button>
        </span>
        <label class="switch" title="${esc(e.name)}"><input type="checkbox" data-act="on" ${on ? 'checked' : ''} aria-label="${esc(e.name)}" /><span></span></label>
      </div>
      ${isOpen ? `<div class="fx-body">${vstBodyHtml(id)}</div>` : ''}
    </div>`;
    }
    const on = c.on[id];
    const isOpen = open.has(id);
    const name = T(`fx.${id}.name`);
    return `<div class="fx-card${on ? ' on' : ''}${isOpen ? ' open' : ''}" data-fx="${id}">
      <div class="fx-head">
        <button type="button" class="fx-toggle" data-act="open" aria-expanded="${isOpen}"><svg class="fx-chev"><use href="#i-chev"/></svg><span class="fx-title"><span class="fx-name">${esc(name)}</span><span class="fx-desc">${esc(T(`fx.${id}.desc`))}</span></span></button>
        <span class="fx-moves">
          <button type="button" class="icon-btn fx-mv up" data-act="up" title="${esc(T('fx.up'))}" aria-label="${esc(T('fx.up'))}" ${i === 0 ? 'disabled' : ''}><svg><use href="#i-chev"/></svg></button>
          <button type="button" class="icon-btn fx-mv down" data-act="down" title="${esc(T('fx.down'))}" aria-label="${esc(T('fx.down'))}" ${i === count - 1 ? 'disabled' : ''}><svg><use href="#i-chev"/></svg></button>
        </span>
        <label class="switch" title="${esc(name)}"><input type="checkbox" data-act="on" ${on ? 'checked' : ''} aria-label="${esc(name)}" /><span></span></label>
      </div>
      ${isOpen ? `<div class="fx-body">${bodyHtml(id)}</div>` : ''}
    </div>`;
  }

  function render() {
    const list = $('#fxList');
    if (!list) return;
    const c = cfg();
    $('#fxOn').checked = masterOn();
    list.classList.toggle('master-off', !masterOn());
    list.innerHTML = c.order.map((id, i) => cardHtml(id, i, c.order.length)).join('');
    list.querySelectorAll('.fx-knob-input').forEach(paintKnob);
    $('#fxNote').classList.toggle('hidden', !NO_CAPTURE);
    $('#vstRow').classList.toggle('hidden', !VST.available);
    $('#vstHint').textContent = T('vst.hint', { ms: VST.latencyMs });
    renderProf();
    drawEq();
  }

  // ---------------------------------------------------------------------------
  // VST3 plug-ins of the user's own
  // ---------------------------------------------------------------------------
  const baseName = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop().replace(/\.vst3$/i, '');

  function addVst(path) {
    if (!path) return;
    const c = cfg();
    const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const entry = { key, path, name: baseName(path), vendor: '' };
    c.vst.push(entry);
    const id = `vst:${key}`;
    c.order.push(id);
    c.on[id] = true;
    open.add(id);
    render();
    scheduleSave();
    loadVst(entry);
    const card = $(`#fxList .fx-card[data-fx="${id}"]`);
    if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Where a plug-in's window opens: where it was last time, else beside the player's window
  async function editorAt(entry) {
    const ed = entry.ed;
    if (ed && typeof ed.x === 'number' && typeof ed.y === 'number') return { x: ed.x, y: ed.y };
    return VST.anchor();
  }

  async function openEditor(id, open = true) {
    const e = vstEntry(id);
    if (!e) return;
    const err = await VST.editor(vstKey(id), open, open ? await editorAt(e) : null);
    if (err) toast(T('vst.err', { msg: err }), 'error');
  }

  // The host told where the window is, or that it closed
  function editorState(key, st) {
    const e = vstEntry(`vst:${key}`);
    if (!e) return;
    const ed = (e.ed ||= {});
    ed.open = !!st.open;
    if (typeof st.x === 'number' && typeof st.y === 'number') {
      ed.x = Math.round(st.x);
      ed.y = Math.round(st.y);
    }
    scheduleSave();
  }

  async function loadVst(entry) {
    const s = await VST.load(entry);
    if (s.status === 'ready' && s.info) {
      // the plug-in's own name and vendor, kept for the card before it loads next time
      if (entry.name !== s.info.name || entry.vendor !== s.info.vendor) {
        entry.name = s.info.name || entry.name;
        entry.vendor = s.info.vendor || '';
        scheduleSave();
      }
    }
    rerenderCard(`vst:${entry.key}`);
    changed();
    // its window was open when the player last closed: open it again
    if (s.status === 'ready' && s.info && s.info.editor && entry.ed && entry.ed.open && !s.editor) openEditor(`vst:${entry.key}`);
  }

  async function removeVst(id) {
    const c = cfg();
    const key = vstKey(id);
    const g = globalFx();
    g.vst = g.vst.filter((v) => v.key !== key);
    c.order = c.order.filter((x) => x !== id);
    delete c.on[id];
    open.delete(id);
    await rewire();
    if (nodes[id]) {
      nodes[id].in.disconnect();
      nodes[id].out.disconnect();
      delete nodes[id];
    }
    await VST.unload(key);
    render();
    changed();
  }

  async function showFound() {
    const box = $('#vstFound');
    box.classList.remove('hidden');
    box.innerHTML = `<div class="ep-note">${esc(T('vst.scanning'))}</div>`;
    let list = [];
    try {
      list = await VST.scan();
    } catch (err) {
      box.innerHTML = `<div class="ep-note warn">${esc(T('vst.err', { msg: String((err && err.message) || err) }))}</div>`;
      return;
    }
    const head = `<div class="vst-found-head"><span class="label-sm">${esc(T('vst.found'))}</span><button type="button" class="link-btn" data-act="closeFound">${esc(T('vst.close'))}</button></div>`;
    box.innerHTML = head + (list.length
      ? `<ul class="vst-found-list">${list.map((x) => `<li><span class="vst-found-name">${esc(x.name)}</span><span class="vst-found-path mono">${esc(x.path)}</span><button type="button" class="btn" data-act="addFound" data-path="${esc(x.path)}">${esc(T('vst.add'))}</button></li>`).join('')}</ul>`
      : `<div class="ep-note">${esc(T('vst.none'))}</div>`);
  }

  // A plug-in's own window or our knob changed a parameter: move that knob (not while dragged)
  function vstParamShown(key, pid) {
    const inp = $(`#fxList .fx-card[data-fx="vst:${key}"] .fx-knob-input[data-k="p${pid}"]`);
    if (!inp) return;
    const s = VST.get(key);
    const p = s && s.info && s.info.params.find((x) => x.id === pid);
    if (!p) return;
    if (!inp.closest('.fx-knob-dial').classList.contains('turning') && document.activeElement !== inp) inp.value = p.v;
    paintKnob(inp);
  }

  function rerenderCard(id) {
    const card = $(`#fxList .fx-card[data-fx="${id}"]`);
    if (!card) return render();
    const c = cfg();
    const i = c.order.indexOf(id);
    card.outerHTML = cardHtml(id, i, c.order.length);
    $(`#fxList .fx-card[data-fx="${id}"]`).querySelectorAll('.fx-knob-input').forEach(paintKnob);
    if (id === 'eq') drawEq();
  }

  // Equalizer response curve (computed here, so it shows before anything plays)
  const EQ_SR = 48000;
  function bqMag(type, f, q, g, freqs) {
    const w0 = (2 * Math.PI * f) / EQ_SR;
    const c = Math.cos(w0);
    const s = Math.sin(w0);
    const A = Math.pow(10, g / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'peaking') {
      const al = s / (2 * q);
      b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A;
    } else {
      const al = s / Math.SQRT2; // Web Audio shelves: slope 1
      const sq = 2 * Math.sqrt(A) * al;
      if (type === 'lowshelf') {
        b0 = A * (A + 1 - (A - 1) * c + sq); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - sq);
        a0 = A + 1 + (A - 1) * c + sq; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - sq;
      } else {
        b0 = A * (A + 1 + (A - 1) * c + sq); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - sq);
        a0 = A + 1 - (A - 1) * c + sq; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - sq;
      }
    }
    return freqs.map((fr) => {
      const w = (2 * Math.PI * fr) / EQ_SR;
      const cr1 = Math.cos(w), ci1 = -Math.sin(w), cr2 = Math.cos(2 * w), ci2 = -Math.sin(2 * w);
      const nr = b0 + b1 * cr1 + b2 * cr2, ni = b1 * ci1 + b2 * ci2;
      const dr = a0 + a1 * cr1 + a2 * cr2, di = a1 * ci1 + a2 * ci2;
      return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
    });
  }

  const EQ_RANGE = 15;
  const eqX = (f, w) => (Math.log(f / 20) / Math.log(1000)) * w;
  const eqF = (x, w) => 20 * Math.pow(1000, x / w);
  const eqY = (db, h) => h / 2 - (db / EQ_RANGE) * (h / 2 - 8);
  const eqDb = (y, h) => ((h / 2 - y) / (h / 2 - 8)) * EQ_RANGE;

  function drawEq() {
    const cv = $('#fxList .fx-eq-canvas');
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr)) cv.width = Math.round(w * dpr);
    if (cv.height !== Math.round(h * dpr)) cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(document.body);
    const accent = css.getPropertyValue('--accent').trim() || '#2f7bff';
    const line = css.getPropertyValue('--line-2').trim() || '#333';
    const text3 = css.getPropertyValue('--text-3').trim() || '#888';
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.font = '10px system-ui, sans-serif';
    g.fillStyle = text3;
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = Math.round(eqX(f, w)) + 0.5;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
      g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 4);
    }
    for (const db of [-12, -6, 0, 6, 12]) {
      const y = Math.round(eqY(db, h)) + 0.5;
      g.globalAlpha = db === 0 ? 1 : 0.5;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      g.globalAlpha = 1;
      if (db) g.fillText(`${db > 0 ? '+' : ''}${db}`, 3, y - 3);
    }
    const p = cfg().p.eq;
    const n = Math.max(64, Math.round(w / 2));
    const freqs = Array.from({ length: n }, (_, i) => eqF((i / (n - 1)) * w, w));
    const total = new Array(n).fill(0);
    EQ_BANDS.forEach((b, i) => {
      const m = bqMag(b.type, p[`f${i + 1}`], p[`q${i + 1}`], p[`g${i + 1}`], freqs);
      for (let k = 0; k < n; k++) total[k] += m[k];
    });
    const on = cfg().on.eq && masterOn();
    g.beginPath();
    total.forEach((db, k) => {
      const x = (k / (n - 1)) * w;
      const y = eqY(Math.max(-EQ_RANGE - 3, Math.min(EQ_RANGE + 3, db)), h);
      if (k) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.strokeStyle = on ? accent : text3;
    g.lineWidth = 2;
    g.stroke();
    g.lineTo(w, eqY(0, h));
    g.lineTo(0, eqY(0, h));
    g.closePath();
    g.globalAlpha = 0.12;
    g.fillStyle = on ? accent : text3;
    g.fill();
    g.globalAlpha = 1;
    EQ_BANDS.forEach((b, i) => {
      const x = eqX(p[`f${i + 1}`], w);
      const y = eqY(p[`g${i + 1}`], h);
      g.beginPath();
      g.arc(x, y, i === eqBand ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = i === eqBand ? (on ? accent : text3) : '#fff';
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,.45)';
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = i === eqBand ? '#fff' : '#000';
      g.font = 'bold 9px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(i + 1), x, y + 0.5);
      g.textAlign = 'start';
      g.textBaseline = 'alphabetic';
    });
  }

  // After the EQ's numbers changed from the canvas: update its rows without rebuilding them
  function syncEqRows() {
    const card = $('#fxList .fx-card[data-fx="eq"]');
    if (!card) return;
    const p = cfg().p.eq;
    const d = DEF.eq;
    const n = eqBand + 1;
    card.querySelectorAll('input[type="range"][data-k]').forEach((inp) => {
      const pd = d.params.find((x) => x.k === inp.dataset.k);
      inp.value = toSlider(pd, p[pd.k]);
      paintKnob(inp);
    });
    card.querySelectorAll('.fx-band').forEach((b, i) => {
      const fd = d.params.find((x) => x.k === `f${i + 1}`);
      const gd = d.params.find((x) => x.k === `g${i + 1}`);
      b.firstChild.textContent = fmtVal(fd, p[`f${i + 1}`]);
      b.querySelector('span').textContent = fmtVal(gd, p[`g${i + 1}`]);
    });
    void n;
  }

  function bindEqCanvas(list) {
    let drag = -1;
    const pick = (cv, ev) => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      const p = cfg().p.eq;
      let best = -1;
      let bd = 22 * 22;
      EQ_BANDS.forEach((b, i) => {
        const dx = eqX(p[`f${i + 1}`], r.width) - x;
        const dy = eqY(p[`g${i + 1}`], r.height) - y;
        if (dx * dx + dy * dy < bd) {
          bd = dx * dx + dy * dy;
          best = i;
        }
      });
      return { best, x, y, r };
    };
    const selectBand = (i) => {
      if (i === eqBand) return;
      eqBand = i;
      rerenderCard('eq');
    };
    list.addEventListener('pointerdown', (ev) => {
      const cv = ev.target.closest('.fx-eq-canvas');
      if (!cv) return;
      const { best } = pick(cv, ev);
      if (best < 0) return;
      selectBand(best);
      drag = best;
      const live = $('#fxList .fx-eq-canvas');
      try {
        live.setPointerCapture(ev.pointerId);
      } catch {
        /* the canvas was rebuilt */
      }
      ev.preventDefault();
    });
    list.addEventListener('pointermove', (ev) => {
      if (drag < 0) return;
      const cv = $('#fxList .fx-eq-canvas');
      if (!cv) return;
      const r = cv.getBoundingClientRect();
      const p = cfg().p.eq;
      const n = drag + 1;
      const f = Math.min(20000, Math.max(20, eqF(Math.min(r.width, Math.max(0, ev.clientX - r.left)), r.width)));
      p[`f${n}`] = f >= 1000 ? Math.round(f / 10) * 10 : Math.round(f);
      p[`g${n}`] = Math.round(Math.min(EQ_RANGE, Math.max(-EQ_RANGE, eqDb(ev.clientY - r.top, r.height))) * 2) / 2;
      paramsChanged('eq');
      syncEqRows();
    });
    const end = () => {
      if (drag < 0) return;
      drag = -1;
      rerenderCard('eq'); // the preset row may now say Custom
    };
    list.addEventListener('pointerup', end);
    list.addEventListener('pointercancel', end);
    list.addEventListener('wheel', (ev) => {
      const cv = ev.target.closest('.fx-eq-canvas');
      if (!cv || EQ_BANDS[eqBand].type !== 'peaking') return;
      ev.preventDefault();
      const p = cfg().p.eq;
      const k = `q${eqBand + 1}`;
      p[k] = Math.round(Math.min(8, Math.max(0.3, p[k] * (ev.deltaY < 0 ? 1.1 : 1 / 1.1))) * 100) / 100;
      paramsChanged('eq');
      syncEqRows();
    }, { passive: false });
    list.addEventListener('dblclick', (ev) => {
      const cv = ev.target.closest('.fx-eq-canvas');
      if (!cv) return;
      const { best } = pick(cv, ev);
      if (best < 0) return;
      cfg().p.eq[`g${best + 1}`] = 0;
      paramsChanged('eq');
      rerenderCard('eq');
    });
  }

  function changed() {
    rewire();
    clearTimeout(saveTimer);
    scheduleSave();
    renderSignalPath();
    drawEq();
  }

  function bind() {
    const list = $('#fxList');
    $('#fxOn').addEventListener('change', (e) => {
      state.settings.fxOn = e.target.checked;
      list.classList.toggle('master-off', !masterOn());
      changed();
    });
    VST.listen(
      (key) => {
        rerenderCard(`vst:${key}`);
        rewire();
        renderSignalPath();
      },
      vstParamShown,
      editorState
    );
    $('#fxProf').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-prof]');
      if (!b) return;
      if (b.dataset.prof === 'saveSong') saveProf('s');
      else if (b.dataset.prof === 'saveGroup') saveProf('e');
      else if (b.dataset.prof === 'del') deleteProf(b.dataset.kind, b.dataset.key);
    });
    $('#vstImport').addEventListener('click', async () => addVst(await VST.pick()));
    $('#vstScan').addEventListener('click', () => showFound());
    $('#vstFound').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'addFound') addVst(b.dataset.path);
      $('#vstFound').classList.add('hidden');
    });
    $('#fxAllOff').addEventListener('click', () => {
      const c = cfg();
      for (const id of c.order) c.on[id] = false;
      render();
      changed();
    });
    list.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b || b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
      const card = b.closest('.fx-card');
      const id = card && card.dataset.fx;
      if (!id) return;
      const c = cfg();
      const act = b.dataset.act;
      if (act === 'open') {
        if (open.has(id)) open.delete(id);
        else open.add(id);
        rerenderCard(id);
      } else if (act === 'editor') {
        const s = VST.get(vstKey(id));
        // the name in the header always opens it (or brings it to the front)
        openEditor(id, b.classList.contains('fx-vst-title') || !(s && s.editor));
      } else if (act === 'knobs') {
        if (vstKnobs.has(id)) vstKnobs.delete(id);
        else vstKnobs.add(id);
        rerenderCard(id);
      } else if (act === 'remove') {
        removeVst(id);
      } else if (act === 'reload') {
        const e = vstEntry(id);
        if (e) loadVst(e);
      } else if (act === 'allParams') {
        if (vstAll.has(id)) vstAll.delete(id);
        else vstAll.add(id);
        rerenderCard(id);
      } else if (act === 'up' || act === 'down') {
        const i = c.order.indexOf(id);
        const j = i + (act === 'up' ? -1 : 1);
        if (j < 0 || j >= c.order.length) return;
        [c.order[i], c.order[j]] = [c.order[j], c.order[i]];
        render();
        const again = $(`#fxList .fx-card[data-fx="${id}"] [data-act="${act}"]`);
        if (again && !again.disabled) again.focus();
        changed();
      } else if (act === 'reset') {
        c.p[id] = defaults(id);
        if (id === 'eq') eqBand = 0;
        paramsChanged(id);
        rerenderCard(id);
      } else if (act === 'band') {
        eqBand = Number(b.dataset.band);
        rerenderCard('eq');
      } else if (act === 'loadIr') {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = 'audio/*,.wav,.aif,.aiff,.flac';
        inp.addEventListener('change', async () => {
          const file = inp.files && inp.files[0];
          if (!file) return;
          try {
            await loadIrFile(file);
            rerenderCard('conv');
            toast(T('fx.irLoaded', { name: file.name }), 'ok');
          } catch {
            toast(T('fx.irErr'), 'error');
          }
        });
        inp.click();
      }
    });
    list.addEventListener('change', (ev) => {
      const t = ev.target;
      const card = t.closest('.fx-card');
      const id = card && card.dataset.fx;
      if (!id) return;
      const c = cfg();
      if (t.dataset.act === 'on') {
        c.on[id] = t.checked;
        card.classList.toggle('on', t.checked);
        if (isVst(id) && t.checked && VST.available) {
          const s = VST.get(vstKey(id));
          if (!s || s.status === 'idle' || s.status === 'error' || s.status === 'crashed') {
            const e = vstEntry(id);
            if (e) loadVst(e);
          }
        }
        changed();
      } else if (t.dataset.act === 'preset') {
        const pre = DEF[id].presets[t.value];
        if (!pre) return;
        Object.assign(c.p[id], pre);
        paramsChanged(id);
        rerenderCard(id);
      } else if (t.tagName === 'SELECT' && t.dataset.k) {
        c.p[id][t.dataset.k] = t.value;
        paramsChanged(id);
      } else if (t.type === 'range' && DEF[id] && DEF[id].presets) {
        // the preset row: which preset matches now (keeps the focus on the slider)
        const k = t.dataset.k;
        rerenderCard(id);
        const again = $(`#fxList .fx-card[data-fx="${id}"] input[data-k="${k}"]`);
        if (again && document.activeElement === document.body) again.focus();
      }
    });
    list.addEventListener('input', (ev) => {
      const t = ev.target;
      if (t.type !== 'range' || !t.dataset.k) return;
      const id = t.closest('.fx-card').dataset.fx;
      if (isVst(id)) {
        VST.setParam(vstKey(id), Number(t.dataset.k.slice(1)), Number(t.value));
        paintKnob(t);
        return;
      }
      const d = DEF[id].params.find((x) => x.k === t.dataset.k);
      const v = clampParam(d, fromSlider(d, t.value));
      cfg().p[id][d.k] = v;
      paintKnob(t);
      paramsChanged(id);
      if (id === 'eq') syncEqRows();
    });
    bindEqCanvas(list);
    bindKnobs(list);
    window.addEventListener('resize', () => drawEq());
    // gain reduction meters of the compressor and limiter, while they can be seen
    setInterval(() => {
      if (!list.offsetParent) return;
      for (const id of ['comp', 'limiter']) {
        const el = list.querySelector(`.fx-card[data-fx="${id}"] .fx-gr`);
        if (!el) continue;
        const n = nodes[id];
        const live = n && wired.includes(id) && !media.paused;
        const gr = live ? (id === 'comp' ? n.comp.reduction : n.gr || 0) : 0;
        el.querySelector('i').style.width = `${Math.min(100, (-gr / 24) * 100)}%`;
        el.querySelector('.ep-val').textContent = `${gr < -0.05 ? gr.toFixed(1) : '0.0'} dB`;
      }
    }, 80);
  }

  // Names of the plugins in the chain, for the signal path
  function describe() {
    return enabledIds()
      .map((id) => (isVst(id) ? (vstEntry(id) || {}).name || 'VST3' : T(`fx.${id}.name`)))
      .join(' → ');
  }

  return {
    input,
    shimVolume,
    capture,
    uncapture,
    appliesNow,
    describe,
    hasActive: () => enabledIds().length > 0,
    masterOn,
    // the master switch from elsewhere (the mini player's menu)
    setMaster(on) {
      state.settings.fxOn = !!on;
      $('#fxOn').checked = masterOn();
      $('#fxList').classList.toggle('master-off', !masterOn());
      changed();
    },
    useFor,
    show: () => drawEq(), // the EQ curve needs its size, which it has only on screen
    init() {
      cfg();
      if (!NO_CAPTURE) {
        shimVolume(audio);
        shimVolume(cue.el);
      }
      bind();
      render();
      // plug-ins of the user's own that are switched on: start their host now
      if (VST.available) for (const e of cfg().vst) if (cfg().on[`vst:${e.key}`]) loadVst(e);
    },
    // settings came from elsewhere (sync) or the language changed
    refresh() {
      activeId = idOf(activeProf());
      render();
      if (VST.available) {
        const c = cfg();
        for (const e of c.vst) if (c.on[`vst:${e.key}`] && !VST.get(e.key)) loadVst(e);
      }
      if (inNode) {
        const c = cfg();
        for (const id of Object.keys(nodes)) nodes[id].set(c.p[id]);
        rewire();
      }
    }
  };
})();
