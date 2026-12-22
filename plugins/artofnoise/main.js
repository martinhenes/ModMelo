
/* ==========================================================================
   ModMelo input plugin: Art of Noise
   Plays Art of Noise modules (AON4, AON8) with the replayer above.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });

  ModMelo.register({
    defaults: { interpolate: false, separation: 0.7, filter: false },

    input: {
      // the song's bytes → a player of it (ext-boot.js runs it as the player's other engines)
      open(bytes, o) {
        const song = AON.parse(bytes);
        let s = o.settings;
        const make = () => new AON.Player(song, o.sampleRate, { interpolate: s.interpolate, separation: s.separation, filter: s.filter });
        let p = make();
        return {
          subs: 1,
          duration: Math.round(AON.duration(song) * 100) / 100,
          info: {
            title: song.name,
            // some put a whole letter there: the name is what comes first
            artist: song.author.split(/\s+(?:with|contact|-)\s+|[.!,;(]/i)[0].slice(0, 80).trim(),
            comment: song.comments.join('\n'),
            format: song.channels === 8 ? 'Art of Noise (8 voices)' : 'Art of Noise',
            channels: song.channels,
            instruments: song.instruments.map((i) => i.name).filter(Boolean)
          },
          start() {
            p = make();
          },
          render(left, right, frames) {
            return p.render(left, right, frames);
          },
          seek(t) {
            p = make();
            p.skipTicks(t);
          },
          // settings changed while it plays: the sound follows at once
          settings(ns) {
            s = ns;
            p.interp = !!ns.interpolate;
            p.separation = ns.separation;
            p.useFilter = !!ns.filter;
          }
        };
      }
    },

    settings: [
      { type: 'heading', label: L('Sound', 'Zvuk') },
      {
        key: 'separation', type: 'select', label: L('Stereo separation', 'Stereo oddělení'),
        hint: L('The Amiga plays its voices hard left and right', 'Amiga hraje hlasy úplně vlevo a vpravo'),
        options: [
          { value: 1, label: L('Amiga (100 %)', 'Amiga (100 %)') },
          { value: 0.7, label: '70 %' },
          { value: 0.4, label: '40 %' },
          { value: 0, label: L('Mono', 'Mono') }
        ]
      },
      {
        key: 'interpolate', type: 'toggle', label: L('Smooth resampling', 'Vyhlazené převzorkování'),
        hint: L('Off: the raw sound of the Amiga', 'Vypnuto: syrový zvuk Amigy')
      },
      {
        key: 'filter', type: 'toggle', label: L('Amiga LED filter', 'Filtr LED Amigy'),
        hint: L('As the song switches it (E0 / E1)', 'Jak ho skladba zapíná (E0 / E1)')
      }
    ]
  });
})();
