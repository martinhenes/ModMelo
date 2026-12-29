/* Hello Song – an example visualizer for ModMelo (MIT licence: use it as you like).
   It asks for a permission ("track" in plugin.json) and has variants, so it takes part in the
   demo mode of the full screen. */

// the colours of each variant; "player" is not here: it takes the player's
const LOOKS = {
  night: { bg: '#0b1026', ring: '#7aa2ff', text: '#eef2ff' },
  ember: { bg: '#1c0b08', ring: '#ff7a3d', text: '#fff1e8' }
};

ModMelo.register({
  defaults: { variant: 'player' },

  view(host) {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    host.root.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    const { context, source } = host.audio;
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const bins = new Uint8Array(analyser.frequencyBinCount);

    let s = host.settings;
    host.onSettings((next) => (s = next));

    // the song now, and whenever it changes, starts or stops; null when nothing plays
    let song = null;
    host.onTrack((track) => (song = track));

    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(host.root.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(host.root.clientHeight * dpr));
    };
    new ResizeObserver(fit).observe(host.root);
    fit();

    // a line of text in the middle, smaller when it would not fit
    const line = (text, y, size, width) => {
      ctx.font = `600 ${size}px ${host.theme.font}`;
      const w = ctx.measureText(text).width;
      if (w > width) ctx.font = `600 ${(size * width) / w}px ${host.theme.font}`;
      ctx.fillText(text, canvas.width / 2, y);
    };

    let bass = 0;
    function draw() {
      const look = LOOKS[s.variant] || { bg: host.theme.bg, ring: host.theme.accent, text: host.theme.text };
      const w = canvas.width;
      const h = canvas.height;
      analyser.getByteFrequencyData(bins);
      const now = (bins[1] + bins[2] + bins[3]) / 3 / 255;
      bass += (now - bass) * 0.25; // smooth, so it does not flicker

      ctx.fillStyle = look.bg;
      ctx.fillRect(0, 0, w, h);
      const r = Math.min(w, h) * (0.34 + 0.08 * bass);
      ctx.strokeStyle = look.ring;
      ctx.lineWidth = Math.max(2, r * (0.03 + 0.06 * bass));
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.fillStyle = look.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      line(song ? song.title || song.file || '' : host.t({ en: 'Nothing plays', cs: 'Nic nehraje' }), h / 2 - r * 0.1, r * 0.2, r * 1.6);
      if (song && song.artist) line(song.artist, h / 2 + r * 0.16, r * 0.12, r * 1.5);
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  },

  settings: [
    // a select with the key "variant": the demo mode shows its options one after another
    {
      key: 'variant', type: 'select', label: { en: 'Look', cs: 'Vzhled' },
      options: [
        { value: 'player', label: { en: "The player's colours", cs: 'Barvy přehrávače' } },
        { value: 'night', label: { en: 'Night', cs: 'Noc' } },
        { value: 'ember', label: { en: 'Ember', cs: 'Žár' } }
      ]
    }
  ]
});
