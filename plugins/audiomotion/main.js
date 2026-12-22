
/* ==========================================================================
   ModMelo plugin: audioMotion
   The visualizer above (audioMotion-analyzer by Henrique Avila Vianna, AGPL-3.0-or-later)
   in a ModMelo window, with presets, extra colour gradients and a settings window.
   This glue code is under the same licence. Source: this file, unminified.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  // Extra gradients beside the library's own (classic, prism, rainbow, orangered, steelblue)
  const GRADIENTS = {
    ocean: { bgColor: '#071422', colorStops: ['#e8ffff', { color: '#7fe8f0', pos: 0.25 }, { color: '#1fb6d6', pos: 0.55 }, '#0a2f6b'] },
    fire: { bgColor: '#140805', colorStops: ['#fff3b0', { color: '#ffb300', pos: 0.3 }, { color: '#ff5a00', pos: 0.6 }, '#6e0b00'] },
    neon: { bgColor: '#0b0618', dir: 'h', colorStops: ['#ff2bd6', '#8f3bff', '#2b7bff', '#00f0ff'] },
    sunset: { bgColor: '#1a0d1f', colorStops: ['#ffe66d', '#ffb238', '#ff5e3a', '#c2207a', '#5b21b6'] },
    aurora: { bgColor: '#06141a', dir: 'h', colorStops: ['#00e0a0', '#00b8c8', '#3a7bff', '#9b5cff', '#ff5cc8'] },
    phosphor: { bgColor: '#030a05', colorStops: ['#c8ffd4', '#3dff6e', '#14a33a', '#0f6b26'] },
    amber: { bgColor: '#0d0700', colorStops: ['#ffd68a', '#ffb000', '#b86e00', '#7a4200'] },
    vu: { bgColor: '#0a0c10', colorStops: [{ color: '#ff3b3b', level: 1 }, { color: '#ffd23f', level: 0.8, pos: 0.15 }, { color: '#1fd28f', level: 0.55, pos: 0.4 }, '#1fd28f'] }
  };

  const DEFAULTS = {
    preset: 'bands',
    mode: 3,
    gradient: 'classic',
    colorMode: 'gradient',
    channelLayout: 'single',
    frequencyScale: 'log',
    weightingFilter: '',
    ledBars: true,
    trueLeds: false,
    lumiBars: false,
    alphaBars: false,
    outlineBars: false,
    roundBars: false,
    radial: false,
    spinSpeed: 0,
    reflex: 'none',
    mirror: 0,
    showPeaks: true,
    fadePeaks: false,
    peakLine: false,
    showScaleX: true,
    showScaleY: false,
    noteLabels: false,
    barSpace: 0.25,
    smoothing: 0.5,
    lineWidth: 2,
    fillAlpha: 0.3,
    minFreq: 30,
    maxFreq: 16000,
    linearAmplitude: false,
    showBgColor: true,
    showFPS: false,
    loRes: false
  };

  // Presets: groups of settings, as a starting point
  const PRESETS = {
    bands: { mode: 3, gradient: 'classic', ledBars: true, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: true, barSpace: 0.25, channelLayout: 'single', frequencyScale: 'log', showScaleX: true },
    reflex: { mode: 5, gradient: 'prism', ledBars: false, lumiBars: false, alphaBars: true, outlineBars: false, radial: false, reflex: 'reflex', mirror: 0, showPeaks: true, barSpace: 0.2, channelLayout: 'single', frequencyScale: 'log', showScaleX: false },
    mirror: { mode: 6, gradient: 'neon', ledBars: false, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'mirrored', mirror: -1, showPeaks: false, barSpace: 0.3, channelLayout: 'single', frequencyScale: 'log', showScaleX: false },
    radial: { mode: 4, gradient: 'rainbow', ledBars: false, lumiBars: false, alphaBars: false, outlineBars: false, radial: true, spinSpeed: 1, reflex: 'none', mirror: 0, showPeaks: true, barSpace: 0.1, channelLayout: 'single', frequencyScale: 'log', showScaleX: false },
    graph: { mode: 10, gradient: 'steelblue', lineWidth: 2, fillAlpha: 0.3, ledBars: false, lumiBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: true, channelLayout: 'single', frequencyScale: 'log', showScaleX: true },
    stereo: { mode: 6, gradient: 'orangered', ledBars: true, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: true, barSpace: 0.25, channelLayout: 'dual-vertical', frequencyScale: 'log', showScaleX: true },
    lumi: { mode: 2, gradient: 'aurora', ledBars: false, lumiBars: true, alphaBars: false, outlineBars: false, radial: false, reflex: 'none', mirror: 0, showPeaks: false, barSpace: 0.1, channelLayout: 'single', frequencyScale: 'bark', showScaleX: false },
    hires: { mode: 0, gradient: 'prism', ledBars: false, lumiBars: false, alphaBars: false, outlineBars: false, radial: false, reflex: 'reflex', mirror: 0, showPeaks: true, channelLayout: 'single', frequencyScale: 'log', showScaleX: true }
  };

  const REFLEX = {
    none: { reflexRatio: 0 },
    reflex: { reflexRatio: 0.4, reflexAlpha: 0.25, reflexBright: 1 },
    mirrored: { reflexRatio: 0.5, reflexAlpha: 1, reflexBright: 1 }
  };

  // The library's options from the plugin's settings
  function options(s) {
    const o = {};
    for (const k of Object.keys(DEFAULTS)) if (k !== 'preset' && k !== 'reflex') o[k] = s[k];
    Object.assign(o, REFLEX[s.reflex] || REFLEX.none);
    o.mode = Number(o.mode);
    o.mirror = Number(o.mirror);
    if (!GRADIENT_NAMES.includes(o.gradient)) o.gradient = 'classic';
    if (o.minFreq >= o.maxFreq) o.maxFreq = Math.min(22000, o.minFreq * 2);
    // the radial view has no LEDs, reflex or the frequency scale's area at the bottom
    if (o.radial) o.reflexRatio = 0;
    return o;
  }

  const GRADIENT_NAMES = ['classic', 'prism', 'rainbow', 'orangered', 'steelblue', ...Object.keys(GRADIENTS), 'accent'];

  const opt = (value, en, cs) => ({ value, label: L(en, cs) });
  const hz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} kHz` : `${v} Hz`);
  const isBars = (s) => Number(s.mode) !== 10;

  const FIELDS = [
    { type: 'heading', label: L('Look', 'Vzhled') },
    {
      key: 'preset', type: 'select', label: L('Preset', 'Předvolba'),
      options: [
        opt('bands', 'Octave bands with LEDs', 'Oktávová pásma s LED'),
        opt('reflex', 'Bars with reflection', 'Sloupce s odrazem'),
        opt('mirror', 'Mirrored neon', 'Zrcadlový neon'),
        opt('radial', 'Radial, spinning', 'Kruhový, otáčivý'),
        opt('graph', 'Line graph', 'Čárový graf'),
        opt('stereo', 'Stereo, left above right', 'Stereo, levý nad pravým'),
        opt('lumi', 'Luminance bars', 'Svítící sloupce'),
        opt('hires', 'High resolution', 'Vysoké rozlišení'),
        opt('custom', 'Own settings', 'Vlastní nastavení')
      ],
      apply: (v) => (PRESETS[v] ? Object.assign({ preset: v }, PRESETS[v]) : { preset: v })
    },
    {
      key: 'mode', type: 'select', label: L('Mode', 'Režim'),
      options: [
        opt(0, 'Discrete frequencies', 'Jednotlivé frekvence'),
        opt(1, '1/24 octave bands', 'Pásma 1/24 oktávy'),
        opt(2, '1/12 octave bands', 'Pásma 1/12 oktávy'),
        opt(3, '1/8 octave bands', 'Pásma 1/8 oktávy'),
        opt(4, '1/6 octave bands', 'Pásma 1/6 oktávy'),
        opt(5, '1/4 octave bands', 'Pásma 1/4 oktávy'),
        opt(6, '1/3 octave bands', 'Pásma 1/3 oktávy'),
        opt(7, 'Half octave bands', 'Pásma 1/2 oktávy'),
        opt(8, 'Full octave bands', 'Celooktávová pásma'),
        opt(10, 'Line / area graph', 'Čárový / plošný graf')
      ],
      apply: () => ({ preset: 'custom' })
    },
    {
      key: 'gradient', type: 'select', label: L('Colours', 'Barvy'),
      options: [
        opt('classic', 'Classic', 'Klasické'), opt('prism', 'Prism', 'Hranol'), opt('rainbow', 'Rainbow', 'Duha'),
        opt('orangered', 'Orange red', 'Oranžovočervená'), opt('steelblue', 'Steel blue', 'Ocelově modrá'),
        opt('ocean', 'Ocean', 'Oceán'), opt('fire', 'Fire', 'Oheň'), opt('neon', 'Neon', 'Neon'), opt('sunset', 'Sunset', 'Západ slunce'),
        opt('aurora', 'Aurora', 'Polární záře'), opt('phosphor', 'Phosphor', 'Fosfor'), opt('amber', 'Amber', 'Jantar'),
        opt('vu', 'VU meter', 'VU metr'), opt('accent', "ModMelo's accent colour", 'Barva zvýraznění ModMela')
      ]
    },
    {
      key: 'colorMode', type: 'select', label: L('Colouring', 'Barvení'),
      options: [opt('gradient', 'Along the gradient', 'Podle přechodu'), opt('bar-index', 'Each bar its colour', 'Každý sloupec svou barvou'), opt('bar-level', 'By the level', 'Podle úrovně')]
    },
    {
      key: 'reflex', type: 'select', label: L('Reflection', 'Odraz'),
      options: [opt('none', 'None', 'Žádný'), opt('reflex', 'Reflection', 'Odraz'), opt('mirrored', 'Mirrored', 'Zrcadlený')],
      show: (s) => !s.radial, apply: () => ({ preset: 'custom' })
    },
    {
      key: 'mirror', type: 'select', label: L('Mirror sideways', 'Zrcadlení do stran'),
      options: [opt(0, 'Off', 'Vypnuto'), opt(-1, 'To the left', 'Doleva'), opt(1, 'To the right', 'Doprava')],
      apply: () => ({ preset: 'custom' })
    },
    { key: 'ledBars', type: 'toggle', label: L('LED bars', 'LED sloupce'), show: (s) => isBars(s) && !s.radial, apply: () => ({ preset: 'custom' }) },
    { key: 'trueLeds', type: 'toggle', label: L('LEDs in real colours', 'LED ve skutečných barvách'), show: (s) => isBars(s) && s.ledBars && !s.radial },
    { key: 'lumiBars', type: 'toggle', label: L('Luminance bars', 'Svítící sloupce'), show: (s) => isBars(s) && !s.radial, apply: () => ({ preset: 'custom' }) },
    { key: 'alphaBars', type: 'toggle', label: L('Transparent bars', 'Průhledné sloupce'), show: isBars },
    { key: 'outlineBars', type: 'toggle', label: L('Outlined bars', 'Obrysové sloupce'), show: isBars },
    { key: 'roundBars', type: 'toggle', label: L('Round bars', 'Zaoblené sloupce'), show: isBars },
    { key: 'radial', type: 'toggle', label: L('Radial', 'Kruhový'), apply: () => ({ preset: 'custom' }) },
    { key: 'spinSpeed', type: 'range', label: L('Spin', 'Otáčení'), min: -5, max: 5, step: 0.5, show: (s) => s.radial },
    { key: 'barSpace', type: 'range', label: L('Space between bars', 'Mezera mezi sloupci'), min: 0, max: 0.9, step: 0.05, format: (v) => `${Math.round(v * 100)} %`, show: (s) => isBars(s) && Number(s.mode) > 0 },
    { key: 'lineWidth', type: 'range', label: L('Line width', 'Tloušťka čáry'), min: 0, max: 5, step: 0.5, show: (s) => !isBars(s) },
    { key: 'fillAlpha', type: 'range', label: L('Fill', 'Výplň'), min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)} %`, show: (s) => !isBars(s) },

    { type: 'heading', label: L('Peaks and scales', 'Špičky a stupnice') },
    { key: 'showPeaks', type: 'toggle', label: L('Peaks', 'Špičky') },
    { key: 'fadePeaks', type: 'toggle', label: L('Fading peaks', 'Mizející špičky'), show: (s) => s.showPeaks },
    { key: 'peakLine', type: 'toggle', label: L('Peak line', 'Čára špiček'), show: (s) => s.showPeaks && !isBars(s) },
    { key: 'showScaleX', type: 'toggle', label: L('Frequency scale', 'Stupnice frekvencí') },
    { key: 'noteLabels', type: 'toggle', label: L('Notes instead of frequencies', 'Noty místo frekvencí'), show: (s) => s.showScaleX },
    { key: 'showScaleY', type: 'toggle', label: L('Level scale', 'Stupnice úrovně'), show: (s) => !s.radial },
    { key: 'showBgColor', type: 'toggle', label: L("Gradient's background", 'Pozadí přechodu') },

    { type: 'heading', label: L('Analysis', 'Analýza') },
    {
      key: 'channelLayout', type: 'select', label: L('Channels', 'Kanály'),
      options: [opt('single', 'Together', 'Dohromady'), opt('dual-combined', 'Left and right overlaid', 'Levý a pravý přes sebe'), opt('dual-vertical', 'Left above right', 'Levý nad pravým'), opt('dual-horizontal', 'Left beside right', 'Levý vedle pravého')],
      apply: () => ({ preset: 'custom' })
    },
    {
      key: 'frequencyScale', type: 'select', label: L('Frequency scale', 'Frekvenční stupnice'),
      options: [opt('log', 'Logarithmic', 'Logaritmická'), opt('bark', 'Bark', 'Bark'), opt('mel', 'Mel', 'Mel'), opt('linear', 'Linear', 'Lineární')]
    },
    {
      key: 'weightingFilter', type: 'select', label: L('Weighting', 'Vážení'),
      options: [opt('', 'None', 'Žádné'), opt('A', 'A'), opt('B', 'B'), opt('C', 'C'), opt('D', 'D'), opt('468', 'ITU-R 468')]
    },
    { key: 'minFreq', type: 'range', label: L('Lowest frequency', 'Nejnižší frekvence'), min: 20, max: 200, step: 10, format: hz },
    { key: 'maxFreq', type: 'range', label: L('Highest frequency', 'Nejvyšší frekvence'), min: 4000, max: 22000, step: 1000, format: hz },
    { key: 'smoothing', type: 'range', label: L('Smoothing', 'Vyhlazení'), min: 0, max: 0.95, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
    { key: 'linearAmplitude', type: 'toggle', label: L('Linear amplitude', 'Lineární amplituda') },

    { type: 'heading', label: L('Other', 'Ostatní') },
    { key: 'loRes', type: 'toggle', label: L('Lower resolution (saves power)', 'Nižší rozlišení (šetří výkon)') },
    { key: 'showFPS', type: 'toggle', label: L('Frames per second', 'Snímky za sekundu') }
  ];
  // fields that are part of a preset: changing them makes the settings "own"
  for (const f of FIELDS) {
    if (f.key && !f.apply && f.key !== 'preset' && ['gradient', 'barSpace', 'frequencyScale', 'showScaleX', 'showPeaks', 'alphaBars', 'outlineBars'].includes(f.key)) f.apply = () => ({ preset: 'custom' });
  }

  ModMelo.register({
    defaults: DEFAULTS,

    view(host) {
      const el = host.root;
      el.style.background = '#000';
      const audio = host.audio;
      const am = new AudioMotionAnalyzer(el, {
        source: audio.source,
        connectSpeakers: false,
        overlay: false,
        ...options(Object.assign({}, DEFAULTS, host.settings)),
        gradient: 'classic' // the plugin's own gradients exist only once registered, below
      });
      for (const [name, g] of Object.entries(GRADIENTS)) am.registerGradient(name, g);
      const accent = host.theme && host.theme.accent ? host.theme.accent : '#2f7bff';
      am.registerGradient('accent', { bgColor: host.theme && host.theme.bg ? host.theme.bg : '#0d0e12', colorStops: ['#ffffff', { color: accent, pos: 0.35 }, accent] });
      const apply = (s) => am.setOptions(options(Object.assign({}, DEFAULTS, s)));
      apply(host.settings);
      host.onSettings(apply);
      // a double click: full screen
      el.addEventListener('dblclick', () => am.toggleFullscreen());
    },

    settings: FIELDS
  });
})();
