/* Hello Bars – an example visualizer for ModMelo (MIT licence: use it as you like).
   The plugin runs in a page of its own. ModMelo.register gives the player three things:
   its settings (defaults), what it draws (view) and its settings window (settings). */
ModMelo.register({
  // the settings the plugin starts with; the player keeps what the user changes
  defaults: { bars: 48, colours: 'accent', mirror: false },

  // the visualizer: called once with `host`, in its window or in a panel of the Visualizer
  view(host) {
    // a canvas that fills the plugin's area (host.root)
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    host.root.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    // what plays: host.audio.source is an AudioNode in the page's own AudioContext
    const { context, source } = host.audio;
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.75;
    source.connect(analyser);
    const bins = new Uint8Array(analyser.frequencyBinCount);

    // the settings now, and whenever the user changes them
    let s = host.settings;
    host.onSettings((next) => (s = next));

    // the size of the canvas follows the area (sharp on high-density screens too)
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(host.root.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(host.root.clientHeight * dpr));
    };
    new ResizeObserver(fit).observe(host.root);
    fit();

    function draw() {
      analyser.getByteFrequencyData(bins);
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = host.theme.bg; // the player's colours: bg, panel, accent, text…
      ctx.fillRect(0, 0, w, h);
      const n = s.bars;
      const gap = Math.max(1, (w / n) * 0.15);
      const bw = w / n - gap;
      for (let i = 0; i < n; i++) {
        // the bars spread over the bins on a logarithmic scale (more room for the bass)
        const from = Math.floor(Math.pow(bins.length, i / n));
        const to = Math.max(from + 1, Math.floor(Math.pow(bins.length, (i + 1) / n)));
        let v = 0;
        for (let b = from; b < to; b++) v = Math.max(v, bins[b]);
        const bh = (v / 255) * h * (s.mirror ? 0.5 : 1);
        ctx.fillStyle = s.colours === 'rainbow' ? `hsl(${(i / n) * 300}, 90%, 60%)` : host.theme.accent;
        const x = i * (bw + gap) + gap / 2;
        if (s.mirror) ctx.fillRect(x, h / 2 - bh, bw, bh * 2);
        else ctx.fillRect(x, h - bh, bw, bh);
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  },

  // the settings window: a form the player draws from these fields
  settings: [
    { type: 'heading', label: { en: 'Look', cs: 'Vzhled' } },
    { key: 'bars', type: 'range', min: 8, max: 128, step: 4, label: { en: 'Bars', cs: 'Sloupce' } },
    {
      key: 'colours', type: 'select', label: { en: 'Colours', cs: 'Barvy' },
      options: [
        { value: 'accent', label: { en: "The player's colour", cs: 'Barva přehrávače' } },
        { value: 'rainbow', label: { en: 'Rainbow', cs: 'Duha' } }
      ]
    },
    { key: 'mirror', type: 'toggle', label: { en: 'Mirrored', cs: 'Zrcadlově' }, hint: { en: 'From the middle up and down', cs: 'Od středu nahoru i dolů' } }
  ]
});
