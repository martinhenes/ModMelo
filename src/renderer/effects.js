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
  convolution use Web Audio nodes.

  Settings: fxOn (master switch) and fx = { order: [id], on: { id: bool }, p: { id: params } }.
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
  function cfg() {
    const s = state.settings;
    let fx = s.fx;
    if (!fx || typeof fx !== 'object') fx = s.fx = {};
    const order = Array.isArray(fx.order) ? fx.order.filter((id, i, a) => DEF[id] && a.indexOf(id) === i) : [];
    for (const id of IDS) if (!order.includes(id)) order.splice(Math.min(IDS.indexOf(id), order.length), 0, id);
    fx.order = order;
    if (!fx.on || typeof fx.on !== 'object') fx.on = {};
    if (!fx.p || typeof fx.p !== 'object') fx.p = {};
    for (const id of IDS) {
      fx.on[id] = !!fx.on[id];
      const p = fx.p[id] && typeof fx.p[id] === 'object' ? fx.p[id] : {};
      for (const d of DEF[id].params) p[d.k] = d.k in p ? clampParam(d, p[d.k]) : d.def;
      fx.p[id] = p;
    }
    return fx;
  }

  const masterOn = () => state.settings.fxOn !== false;
  const enabledIds = () => {
    const c = cfg();
    return masterOn() ? c.order.filter((id) => c.on[id]) : [];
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
      if (ids.some((id) => DEF[id].worklet)) await loadWorklet();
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
    if (chain.join() === wired.join()) return;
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
    routeAll();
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

  function rangeRow(id, d, v, label) {
    const min = d.log ? 0 : d.min;
    const max = d.log ? 1000 : d.max;
    const step = d.log ? 1 : d.step;
    return `<label class="ep-row fx-row"><span class="ep-lab">${esc(label || T(`fx.p.${d.k}`))}</span><span class="ep-ctl fx-range"><input type="range" min="${min}" max="${max}" step="${step}" value="${toSlider(d, v)}" data-k="${d.k}" aria-label="${esc(label || T(`fx.p.${d.k}`))}" /><span class="ep-val mono">${esc(fmtVal(d, v))}</span></span></label>`;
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
      h += rangeRow(id, pd(`f${n}`), p[`f${n}`], T('fx.p.freq'));
      h += rangeRow(id, pd(`g${n}`), p[`g${n}`], T('fx.p.gain'));
      if (EQ_BANDS[eqBand].type === 'peaking') h += rangeRow(id, pd(`q${n}`), p[`q${n}`], T('fx.p.q'));
      h += `<div class="ep-note">${esc(T('fx.eqHint'))}</div>`;
    } else {
      for (const pd of d.params) {
        if (pd.type === 'select') {
          const opts = pd.options.map((o) => `<option value="${o}" ${o === p[pd.k] ? 'selected' : ''}>${esc(o === 'custom' && p.irName ? p.irName : T(`fx.ir.${o}`))}</option>`);
          h += `<label class="ep-row fx-row"><span class="ep-lab">${esc(T(`fx.p.${pd.k}`))}</span><span class="ep-ctl"><select class="select" data-k="${pd.k}">${opts.join('')}</select></span></label>`;
        } else h += rangeRow(id, pd, p[pd.k]);
      }
      if (id === 'conv') h += `<div class="ep-row fx-row"><span class="ep-lab ep-hint">${esc(T('fx.irHint'))}</span><span class="ep-ctl"><button type="button" class="btn" data-act="loadIr">${esc(T('fx.loadIr'))}</button></span></div>`;
      if (id === 'comp' || id === 'limiter') h += `<div class="ep-row fx-row"><span class="ep-lab">${esc(T('fx.gr'))}</span><span class="ep-ctl fx-gr"><span class="fx-gr-bar"><i></i></span><span class="ep-val mono">0.0 dB</span></span></div>`;
    }
    h += `<div class="ep-foot"><button type="button" class="link-btn" data-act="reset">${esc(T('fx.reset'))}</button></div>`;
    return h;
  }

  function cardHtml(id, i, count) {
    const c = cfg();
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
    list.querySelectorAll('input[type="range"]').forEach(setRangeFill);
    $('#fxNote').classList.toggle('hidden', !NO_CAPTURE);
    drawEq();
  }

  function rerenderCard(id) {
    const card = $(`#fxList .fx-card[data-fx="${id}"]`);
    if (!card) return render();
    const c = cfg();
    const i = c.order.indexOf(id);
    card.outerHTML = cardHtml(id, i, c.order.length);
    $(`#fxList .fx-card[data-fx="${id}"]`).querySelectorAll('input[type="range"]').forEach(setRangeFill);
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
      setRangeFill(inp);
      inp.parentElement.querySelector('.ep-val').textContent = fmtVal(pd, p[pd.k]);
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
    $('#fxAllOff').addEventListener('click', () => {
      const c = cfg();
      for (const id of IDS) c.on[id] = false;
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
      } else if (t.type === 'range' && DEF[id].presets) {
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
      const d = DEF[id].params.find((x) => x.k === t.dataset.k);
      const v = clampParam(d, fromSlider(d, t.value));
      cfg().p[id][d.k] = v;
      setRangeFill(t);
      t.parentElement.querySelector('.ep-val').textContent = fmtVal(d, v);
      paramsChanged(id);
      if (id === 'eq') syncEqRows();
    });
    bindEqCanvas(list);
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
    return enabledIds().map((id) => T(`fx.${id}.name`)).join(' → ');
  }

  return {
    input,
    shimVolume,
    capture,
    uncapture,
    appliesNow,
    describe,
    hasActive: () => enabledIds().length > 0,
    init() {
      cfg();
      if (!NO_CAPTURE) {
        shimVolume(audio);
        shimVolume(cue.el);
      }
      bind();
      render();
    },
    // settings came from elsewhere (sync) or the language changed
    refresh() {
      render();
      if (inNode) {
        const c = cfg();
        for (const id of Object.keys(nodes)) nodes[id].set(c.p[id]);
        rewire();
      }
    }
  };
})();
