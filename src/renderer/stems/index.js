/*
  Stems by instrument: one handler per module format. The instrument is isolated in the file
  itself (everything else silenced, notes and effects unchanged), so every engine renders it
  as it would render the song, and a new engine needs nothing for it (only channel muting).
  See docs/stem-export-analysis.md.

  A handler:
    id                          'mod', 'xm' …
    detect(bytes, ext)          true when it can work with this file
    channels(bytes)             the module's channel count
    instruments(bytes)          [{ index, name }]: those with sound, index as in the patterns
    usage(bytes)                Map index -> Set of channels it plays in (played positions only)
    isolate(bytes, index)       a copy in which only that instrument sounds
    engineChannels(bytes, engine)   optional: file channel -> the engine's channel number (-1:
                                not there) for an engine that numbers them its own way
                                (libmikmod packs S3M and IT channels); null: the same

  planStems() turns the analysis into the list of renders.
*/
import mod from './mod.js';
import xm from './xm.js';
import it from './it.js';
import s3m from './s3m.js';

// formats with a signature first, MOD (recognised by its tag or extension) last
const HANDLERS = [xm, it, s3m, mod];

export function stemHandler(bytes, ext) {
  return HANDLERS.find((h) => h.detect(bytes, ext)) || null;
}

// The renders of a stem export, in MODgor's naming (instrument in hex, channel from 0):
//   _full                 the whole song
//   _<II>_chan-<C>        instrument II in channel C alone (only when it plays in several)
//   _<II>_all             instrument II in all its channels
// `analysis`: the worker's { channels, instruments: [{ index, name, channels }] };
// `skip`: channels left out (muted in the pattern view). Each render: { name, isolate, muted }.
export function planStems(analysis, { skip = [], perChannel = true, full = true } = {}) {
  const all = Array.from({ length: analysis.channels }, (_, c) => c);
  const others = (keep) => all.filter((c) => !keep.includes(c));
  const plan = [];
  if (full) plan.push({ name: 'full', isolate: null, muted: [...skip] });
  for (const ins of analysis.instruments) {
    const chans = ins.channels.filter((c) => !skip.includes(c));
    if (!chans.length) continue; // never played (or only in muted channels)
    const id = ins.index.toString(16).toUpperCase().padStart(2, '0');
    if (perChannel && chans.length > 1) {
      for (const c of chans) plan.push({ name: `${id}_chan-${c}`, isolate: ins.index, instrument: ins, muted: others([c]) });
    }
    // the other channels are silent anyway (only this instrument sounds): no muting needed,
    // so an engine without channel muting can still render it
    plan.push({ name: `${id}_all`, isolate: ins.index, instrument: ins, muted: [...skip] });
  }
  return plan;
}

// File channels -> the engine's (for the mutes of a render) and back (for the channels muted in
// the pattern view, which uses the engine's numbers)
export function channelMapper(handler, bytes, engine) {
  const map = (handler && handler.engineChannels && handler.engineChannels(bytes, engine)) || null;
  return {
    toEngine: (list) => (map ? list.map((c) => map[c]).filter((c) => c >= 0) : list),
    fromEngine: (list) => (map ? list.map((c) => map.indexOf(c)).filter((c) => c >= 0) : list)
  };
}
