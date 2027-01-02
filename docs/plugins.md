# External plugins

Plugins → External plugins lists the plugins of the page
https://sampl.cz/modmelo/plugins/index.html (localStorage `MODMELO_PLUGINS_URL` points the player
elsewhere, for tests). The player side is `src/renderer/extplugins.js`; the runtime of a plugin's
page is `src/renderer/ext-boot.js`.

## For plugin developers

The page https://sampl.cz/modmelo/plugins/develop.html tells how to make a plugin, with three
examples to start from (two visualizers and a theme) and the rules for a plugin on the list. Its source is `docs/plugin-dev/develop.html`
and `docs/plugin-dev/examples/<id>/`; `build-plugins.mjs` copies them next to the list, makes a
.zip of each example and puts the text of their files into the page (`<!--include:file-->`).

From ModMelo 1.7.9 a developer tries a plugin from their own files: Plugins → External plugins →
Your own plugin → Import from files…, the plugin's .zip or plugin.json picked together with its
code (`extPlugins.importOwn`; `unzipFiles` reads a .zip, stored or deflated). It is put together as the build does (vendor before main, a theme's
`url("embed:file")` from the files picked), kept as an imported plugin marked `local` (no list
entry, no checksum, no Update) and replaced by the next import; its open windows start again.

## Publishing

Each plugin has a folder `plugins/<id>/`:

- `plugin.json`: id, name, type (`input`, `output`, `visualizer`, `other`), version, api (see
  "API levels" below; 4 or more), author, license, homepage, summary (`{ en, cs, … }`: one short
  sentence of what it does; the player and the list show it, the description behind More),
  description (`{ en, cs, … }`), `main` (its code) and optionally
  `vendor` (a library put before it; the ES module `export` lines are taken out; a `LICENSE`
  next to it is published too).
- its code.
- `screenshots` (optional, in plugin.json): `[{ "src": "shots/1.jpg", "alt": "…" }]`. A visualizer
  has five pictures of its views and one of its settings window; an input plugin only the one
  of its settings window (JPEG, about 1280 px wide). The
  page shows one at a time with dots below; it moves on every 4 seconds, a dot picks one.

`node scripts/build-plugins.mjs <sampl.cz clone>/modmelo/plugins` writes `<id>/plugin.js` (one
unminified file, which is its source too), the licence files and `index.html`: the list for
people, by section, with the same list as JSON (`<script type="application/json"
id="modmelo-plugins">`, with each file's sha256) for the player. Push the sampl.cz repository and
the page is live. A new version of a plugin: raise `version`, build, push; the player offers
Update.

**A plugin has to be signed before it is deployed.** The player refuses an entry of the list
without a valid signature, so a `plugin.js` or an `index.html` changed by hand does not work:

1. Read the code of a plugin that somebody else wrote, all of it, and try it in the native app. The
   signature says that ModMelo vouches for it.
2. The build signs, with `scripts/plugins.key`: run it on the computer that has the key (it stops
   without it). The key never goes to git, to the server or to anybody else.
3. The build signs and lists every folder in `plugins/` but those with `"draft": true` in their
   `plugin.json`. Give it to a plugin that is committed and not meant to be out yet, and take it out
   to publish. The build names the drafts it left out at its end; look at `git diff` in the sampl.cz
   clone before the push.
4. A plugin that needs a new API level goes out after the ModMelo that has it (`EXT_API_SINCE`), and
   the shared plugins' service has to know that level too (`API_SINCE` in its `validate.js`).
5. Any change of the code, the version, the permissions, the sites or the layout needs a new build:
   all of that is in the signed text. After the push import the plugin from the list once.

Plugins from other people are signed with the community key instead, when they are approved (see
"Shared plugins"), or, taken into `plugins/`, with ModMelo's own as above.

## Shared plugins

Developers share a plugin on https://sampl.cz/modmelo/plugins/share/ (the player links it from Your own
plugin: "Share it on sampl.cz"): the package as Import from files takes it, plus 1–6 pictures. The service
behind it is in the sampl.cz repository (`modmelo/plugins/upload/`, its README has the install): it checks the
package and puts it together as the build does (`validate.js`; keep its `API_SINCE` in step with
`EXT_API_SINCE`), reads the pictures again with sharp into the two sizes of the list (800 × 600 and
1920 × 1200, JPEG, no metadata), and keeps the plugin until it is approved on `share/#admin` (the playlists'
admin key). Approved plugins are added to `index.html` as the service serves it: cards where the build leaves
`<!--shared:<type>-->`, entries with `"shared": true` (the player shows "Shared · from the community"), files
under `shared/<submission>/`. A new version of a shared plugin needs the key its sender got with the first one.

## Signed list and permissions (API 6, ModMelo 1.8.2)

Every entry of the plugin list is signed (ECDSA P-256 with SHA-256, the signature as raw r‖s in
base64): `sig`, and `signer` `modmelo` or `community`. The signed text is `signedText` in
`scripts/build-plugins.mjs` (`extSignedText` in `src/renderer/extplugins.js`, `signedText` in the
sampl.cz service `modmelo/plugins/upload/server.js`): `modmelo-plugin/1`, id, version, type, api,
sha256, permissions, network, layout, formats and `shared`, one per line. So the code (by its
SHA-256) and what it may do are both signed.

- ModMelo's own plugins are signed by `build-plugins.mjs` with `scripts/plugins.key` (PKCS#8 PEM,
  gitignored, kept only on the developer's computer: back it up; without it no plugin can be
  signed, and a new key needs a new player). Shared plugins are signed by the sampl.cz service with
  the community key (`SIGN_KEY_FILE`, /etc/modmelo-plugins-sign.key on the server) and are always
  `shared`, which the player shows; an entry can never claim the other key.
- The player (`EXT_KEYS`) imports and updates only an entry it verifies (`extPlugins.verified`);
  a record that comes by sync without its code is downloaded again only with a valid signature
  (`code`), else the user is asked to import it again. Plugins imported from the user's own files
  are not signed and are marked as their own.
- `plugin.json` `"permissions"`: `track` (`host.onTrack`), `video` (`host.video`), `fetch`
  (`host.fetch`), `ticker` (`host.ticker`), `vst` (`host.output`, only an output plugin, api 8); `"network"`: host names the plugin's page may connect
  to and load pictures from. They need api 6. The player refuses a function the plugin did not ask
  for (`extPlugins.may`), and every plugin page gets a CSP of its own on top of the player's
  (`srcdoc`): `default-src 'none'`, the runtime by its hash and the code as `blob:`, `connect-src`
  and `img-src` only its `network` sites (else none). The list and the player show the permissions
  in words (`ext.perm.*`), the player asks before importing a plugin that has any and again before
  an update that asks for more (`allowPerms`).

## How a plugin runs

- It runs in a window of its own (on Android over the player), or a visualizer as a panel of the
  Visualizer screen (the button with the sliders in its top bar; `extPlugins.syncPanels`): an iframe with
  `sandbox="allow-scripts"`, a page of no origin. It can reach neither the player, `window.api`
  nor the files; it talks to the player by `postMessage` only.
- The runtime goes into the page inline; the player's CSP lets it in by its hash, which the build
  scripts fill in (`scripts/ext-boot-hash.mjs`; `node scripts/ext-boot-hash.mjs` updates
  `src/renderer/index.html` after a change of `ext-boot.js`). The plugin's code comes by message
  and runs as a `blob:` script.
- A visualizer gets what plays as PCM blocks over a MessagePort straight from an audio worklet in
  the player (`capture.worklet.js`). The runtime plays them into an AudioContext of the page:
  `host.audio.source` is an AudioNode to analyse; nothing of it reaches the speakers.
- In a panel the page runs only while the panel is on the screen and the plugin's own window is
  closed; otherwise it is taken away and comes back fresh, so `view(host)` must fit any size and
  start from nothing (as in a new window).
- Its settings are kept in the player (`state.settings.extPlugins[id].settings`) and go to every
  window of the plugin as they change.

## The plugin's code

```js
ModMelo.register({
  defaults: { gradient: 'classic' },  // its settings when nothing was set yet
  view(host) {                        // the visualizer's window
    const { context, source } = host.audio;
    // draw into host.root; host.onSettings((s) => …) follows changes
  },
  settings: [                         // the settings window: fields, or settings(host) { … }
    { type: 'heading', label: { en: 'Look', cs: 'Vzhled' } },
    { key: 'gradient', type: 'select', label: { en: 'Colours', cs: 'Barvy' },
      options: [{ value: 'classic', label: { en: 'Classic', cs: 'Klasické' } }] }
  ]
});
```

`host`: `id`, `mode` (`view` | `settings`), `lang`, `theme` (the player's colours: accent, bg,
panel, line, text, …), `appVersion`, `root`, `settings` (a copy), `set(patch)`,
`onSettings(fn)` (returns a function that stops it), `openSettings()`, `audio`, `t({ en, cs })`,
`ui.form(root, fields)`, `onVoices(fn)` (API 3, below), `onTrack(fn)`, `track`, `video`, `fetch(url)`
and `ticker` (API 6, below).

### Variants, and the demo mode of the full screen

A visualizer whose `settings` have a select with the key `variant` (or `preset`) takes part in the
demo mode of the full screen (its menu, `vizDemo` in `renderer.js`): every 5 to 120 seconds the
player shows another option of that field (all but `custom`; the field's `apply` gives the rest of
the settings), or another such plugin with an option picked at random. The page gets it as any
change of its settings (`onSettings`), and nothing of it is saved. A plugin without such a field is
left out of the random ones.

The name of the option shown is also the second line over the panel, under the name of the plugin
(`vizName` in `renderer.js`; a number before it, as in "1 · Aurora", is left out).

### API levels: the oldest ModMelo a plugin works in

A plugin's `api` says which ModMelo it needs. The levels and the release that brought each
are `EXT_API_SINCE` in `src/renderer/extplugins.js`:

| api | ModMelo | What came with it |
| --- | --- | --- |
| 1 | 1.7.4 | the first external plugins |
| 2 | 1.7.5 | themes with `"layout": "hifi"` |
| 3 | 1.7.6 | `host.onVoices`, the voices of chip music |
| 4 | 1.7.7 | plugins on Windows (the runtime was blocked there before) |
| 5 | 1.7.8 | the voices of tracker modules too (`kind: 'mod'`) |
| 6 | 1.8.2 | the song that plays (`host.onTrack`), a YouTube video over the view (`host.video`), plugins of the type other in the background (`run`, `host.fetch`, `host.ticker`) |
| 7 | 1.9.1 | the picture of the song and the time in it (`track.cover`, `track.position`), visualizers only for the full screen (`"layout": "fullscreen"`) |
| 8 | 1.9.2 | output plugins (`run`, `host.output`, the permission `vst`) |

A player imports only plugins of its own level or lower; one of a higher level stays on the
list with "Needs ModMelo 1.7.7 or newer" (the build adds that version to the list as `modmelo`,
so an older player can say it). The plugin page shows it on each card. The build refuses a
plugin below api 4 (an older player would import it, and on Windows it would not run) and an
api that is not in the table.

When a release changes something a plugin relies on (a new host function, a fix a plugin
needs), add a level to `EXT_API_SINCE`, raise `EXT_API` and `apiVersion` in `ext-boot.js`, and
give the plugins that need it the new level.

### Only for the full screen (API 7)

A visualizer with `"layout": "fullscreen"` in its `plugin.json` shows only over the whole screen:
its switch in Plugins opens it there (`extPlugins.openFull`), and Escape, a double click or the
button of the full screen closes it and turns the switch off. It is offered neither as a panel (the
Visualizer, Now Playing, the mini player) nor as a window, the demo mode leaves it alone, and the
player lays neither the song's title nor its bar nor the time of day (Show time, `vizClock`) over it
(`vizFull.only`). It does not open by itself
when the player starts. In the menu of the full screen it is one of the looks, by its name
(`settings.vizOverlay` = `ext:<id>`): chosen there, it comes instead of any visualization that goes
full screen in the player's window, until another look is chosen (`vizFull.look`, `relook`). Its page is the same as any visualizer's (`view(host)`).

The player's own look Orbit (`src/renderer/orbit.js`, `settings.vizOverlay` `orbit`) shows any
visualizer in a round window: its box is a square then and the corners are cut off
(`clip-path`), the page is not loaded again. Keep what matters away from the corners.

### The song that plays, and a video (API 6)

`host.onTrack(fn)` calls `fn(track)` at once and whenever the song changes or starts or stops
playing (`track` is `null` when nothing plays); it returns a function that stops it, and
`host.track` is the last one. A track is `{ title, artist, album, info, kind, format, archive,
url, file, folder, station, duration, position, cover, sub, subs, playing }`: the title, artist and album as the player shows
them, `kind` the player's type (`module`, `chip`, `local`, `stream`…), `archive` and `url` the
archive and address a song from an archive comes from (a stream's address), and of a file of the
user's own only its name (`file`) and its folder's name (`folder`), never the path on the disk;
`position` (API 7) is
where in the song it is at that moment, in seconds: count on from it while `playing`, as the track comes
again only when the player is elsewhere (a seek, a repeat, a stop to load), not with every second.
`sub` is the subsong of chip music that plays (from 0), `subs` how many it has. `cover` (API
7; `undefined` in an older ModMelo) is the picture the player shows for the song, the cover, a
radio's logo or the tile with the file type, as a 512 × 512 `data:` URL: `null` while it loads (the
track comes again with it), `''` when there is none.
The settings window gets it too (`extPlugins.trackInfo`, sent by `syncTrack` to the pages that
asked).

`host.video` puts a YouTube video over the view: `load(id, { start })`, `play()`, `pause()`,
`seek(at)`, `loop(on)` (on by default), `hide()`, and `on(fn)` for its events `{ ev: 'ready' |
'state' | 'time' | 'error', state, at, length, code, id }` (`time` each second while it plays;
`error` 101 or 150: the video may not be played in other pages). The player does it, not the
plugin's page: YouTube plays an embedded video only in a page with an address of its own, and
the sandbox of the plugin's page would go on to any frame in it. So the player puts the page
`sampl.cz/modmelo/yt/embed.html` (the sampl.cz repository, `modmelo/yt/`) over the plugin's
frame, the same size, muted, never in the way of the mouse (`extPlugins.video`), and passes the
commands and events on (the CSP's `frame-src` allows sampl.cz). Nothing can be drawn over the
video (YouTube's rules); the view shows again when it is hidden. The player itself lays the song
over it in full screen, and a dark gradient over the lower third (`.ext-video-shade`), where YouTube shows its
automatic captions of a muted video. A search for videos is
`https://sampl.cz/modmelo/yt/api/search?q=…` (the key stays on the server; each search is kept
for everyone), as the `longplay` plugin does.

### In the background, a text from the web, a ticker (API 6)

A plugin of the type `other` gives `run(host)` instead of `view`: while it is on (its switch on the
plugin list, and from the player's start) its page runs hidden (`extPlugins.startBg`, the key
`bg:<id>`); its settings window is as any other's.

`host.fetch(url)` is a promise of a text from the web that the player fetches for the plugin
(`extPlugins.fetchFor`), so a site that sends no CORS headers can be read too: only GET of http(s),
never an address of this computer or its network (`extPrivateHost`: localhost, 127/8, 10/8,
172.16/12, 192.168/16, 169.254/16, 100.64/10, .local and IPv6 local addresses), at most 2 MB, four
at a time (more wait). On the web version the player's own fetch goes through the sampl.cz proxy,
which only knows its list of archives and radios, so other sites fail there.

`host.ticker.set([{ text, source, url }], { speed })` runs headlines in the top bar between the
title and the search (`extTicker`, `#extTicker` in index.html), from right to left at `speed`
pixels a second (15–300), still under the mouse; a click on one opens its `url`. Over a
full-screen visualization the player moves it to the top of the screen (`extTicker.place`, called
by `vizFull.overlay`), as a theme's glass on the top bar (backdrop-filter) would hold a fixed
element inside it. It is not shown in a window narrower than 640 px, in the mini player or the
thin bar; with reduced motion it stands and can be scrolled. `host.ticker.clear()` takes it away,
and so does the plugin going off. One plugin's ticker at a time (the last one that set it).

Over a full-screen visualization the headlines can run as a scroller of a demo
(`src/renderer/demoscroll.js`, a canvas in the ticker's element): `host.ticker.set(items, { speed,
full: { font, size, colors, cycle, motion, wave, speed } })`. `font` is one of `host.ticker.fonts`
(`amiga` Topaz, `c64`, `demo` the C64's letters rounded, `block`, `text`; an older player has no
such list, so ask for it before offering a choice), `size` and `wave` are in pixels, `colors` a list
of `#rrggbb` from the top of the letters down (`cycle`: they move), `motion` `straight`, `sine`,
`double` or `letters` (each bounces), `speed` in pixels a second. Without `full` it is the plain
line. The top bar never changes. `host.fullscreen` tells a page that it was opened over a full-screen
visualization. The fonts are in `src/renderer/fonts`, unchanged, with their licences.

### A single click over the full screen

A click into a full-screen visualizer is a control of the player: on the left third of the screen the
song before, in the middle play or pause, on the right third the next one (`vizZones`; the runtime
posts `click`). On a touch screen the first tap only shows the three signs; a tap while they show is the
control. Left to the plugin: a click on a button, an input, a link or a label, one whose
handler called `preventDefault()`, and the end of a drag. A visualizer with `"layout": "fullscreen"`
has its own controls and gets none of this.

### A double click

A double click into a visualizer's page is the button of the full screen: the runtime
(`ext-boot.js`) takes the event before the plugin and the player shows or ends its own full screen.
A plugin gets no `dblclick` in its view (but on a button, a field or a link of its own).

### Keys

After a click into a visualizer's page the keys go to that page. The runtime passes the player's
shortcuts on (space, the arrows, `1`–`8`, `,` `.` and `M` `S` `R` `L`), so play and pause work as
before. A key typed into a field of the plugin, or one it took with `preventDefault()`, stays there.

A plugin's page is sandboxed without `allow-forms`: a `<form>` there is never sent and gets no
`submit` event, so a plugin listens to its button and the Enter key instead.

### The voices of chip music (API 3)

`host.onVoices(fn)` (returns a function that stops it) gives the voices of the chip music that
is heard, about 30 times a second, straight from the chip's registers (SID: sidplayfp; AY /
YM: the AY, PT3, YM, SNDH and other AY players). While a plugin asks for them the worker sends
register snapshots (`chip.useRegs`); `chipVoices()` in renderer.js reads the one of the time
heard, and `extPlugins.syncVoices` sends it. `fn(frame)`; `frame` is `null` when no such music
plays (another format, nothing), else:

```js
{ kind: 'sid' | 'ay', chips: 1, models: ['6581'] /* or 'AY-3-8910', 'YM2149' */, gen, paused,
  voices: [ { chip: 0, ch: 0,
    note: 64.02,   // MIDI number with its fraction (slides, vibrato); null without a pitch
    level: 0.8,    // 0..1: the SID's envelope (followed from gate and ADSR), the AY's volume or envelope
    gate: true, noise: false, muted: false,
    wave: 'pulse'  // SID: tri | saw | pulse | noise, joined by '+'; AY: tone | noise | tone+noise | env
  } ] }
```

From API 5 a tracker module (MOD, XM, S3M, IT…, any of its players) gives `kind: 'mod'`, one
"chip" (`models`: the format, e.g. `'ProTracker MOD (M.K.)'`) and a voice per channel
(`modVoices` in renderer.js): `note` is the whole note its pattern gave it (no slides or
vibrato), `level` the channel's VU, `wave` the instrument's or sample's name (or `#7`),
`used` whether the channel has played a note yet in this song, `noise` false.

`gen` changes with each song (or subsong). While paused the same frame comes about once a
second.

Fields: `heading`, `select` (`options`), `toggle`, `range` (`min`, `max`, `step`, `format(v)`),
`color`; each may have `hint`, `show(settings)` (shown only when true) and `apply(value)` (more
settings to change with it, e.g. a preset; `loRes`, the lower resolution, stays as the user set it).
A `select` has arrows beside it for the option before and after.

## Themes

A theme (`"type": "theme"`, `"main": "theme.css"`) is CSS only: the player puts it into its own
page (`extPlugins.applyTheme`, one theme at a time) and marks `<html class="ext-theme">`, so its
rules start with `html.ext-theme body` (that also wins over the accent colour classes on body).
The player cuts `@import` and every `url()` that is not `data:`; `url("embed:file")` in the
plugin's folder becomes a data: URL when the page is built (fonts, pictures). The app's CSP has
`font-src 'self' data:` for that. Most colours are CSS variables (`--bg`, `--panel`, `--text`,
`--accent`, …: see the top of styles.css); the plugin windows take the colours of the theme.

## Input plugins

An input plugin plays file types of its own. Its entry in the list has `formats` (extensions,
e.g. `["aon", "aon8"]`) and `formatName`; once imported it is on, and those extensions play with
the engine `plugin:<id>` (formats.js `setPluginFormats`: archives list such files as playable,
folders and file dialogs take them, the app's own engines keep their formats).

The player's ChipEngine then talks to a hidden page of the plugin instead of `chip.worker.js`
(`extPlugins.inputWorker`), with the same messages: load, start, seek, limit, stop, and the
sound in blocks of PCM over the "feed" port to the audio worklet. So seeking, pausing, the
length, the built-in plugins and the Visualizer work as with every other format. The runtime does
that part; the plugin gives a player of the song:

```js
ModMelo.register({
  defaults: { separation: 0.7 },
  input: {
    open(bytes, { ext, sampleRate, filename, settings }) {
      return {
        subs: 1,                       // subsongs
        duration: 123.4,               // seconds; 0 = unknown (the player's limit, faded)
        info: { title, artist, album, format, channels },
        start(sub) {},                 // from the beginning of that subsong
                                       // (called again in the middle of the sound when one song repeats)
        render(left, right, frames) {  // Float32Arrays; returns the frames made, 0 at the end
          return frames;
        },
        seek(t) {},                    // optional: else the sound up to t is made and dropped
        settings(s) {}                 // optional: its settings changed while it plays
      };
    }
  },
  settings: [ /* fields, as above */ ]
});
```

## Output plugins (API 8)

An output plugin (`"type": "output"`) puts units into the chain of the built-in effects
(`effects.js`). Now those are the VST3 plug-ins installed on the computer, for the permission `vst`.
It gives `run(host)`, whose page runs hidden while the plugin is on (as one of the type `other`), and
its `settings`. Once imported it is on.

A plugin's page is JavaScript in a sandbox and can run no native code, so a part stays in the
player, hidden and idle: the host process (`src-tauri/src/vsthost`, `modmelo --vst-host`), the way
to it and the audio node (`vst.js`, `vst.worker.js`, `mm-vst` in `fx.worklet.js`), and
`extOutput` in `extplugins.js`, which answers the page. The host starts only when the plugin loads
its first unit, and ends when the plugin goes off (`vst_stop`). Everything else is the plugin's:
what to load and when, the windows, the knobs, finding and adding plug-ins, the texts.

`host.output`: `available` (false on phones, the web and in the Mac App Store version), `latency`
(ms), `active` (the plugin is on), `units` and `onUnits(fn)` (`fn({ active, units, keys })`; a unit
is `{ key, name, vendor, path, on, status: 'idle' | 'loading' | 'ready' | 'error' | 'crashed', error,
hasEditor, editor, wasOpen }`, `keys` those whose parameters changed), `onParam(fn)`,
`onOpen(fn)` (a click on a unit's card in the player), and, each a promise: `scan()`,
`pick(title)`, `add(ref)`, `load(key)`, `set(key, on)`, `remove(key)`, `editor(key, open)`,
`params(key)`, `param(key, id, v)`.

- The page never says which file to load. `scan` and `pick` (the system's dialog) give a `ref`, a
  mark the player made for that path, and `add` takes only such a mark. What the player adds is
  loaded as native code with the rights of the user, so the permission says so and is asked for.
- The player keeps the list (`settings.fx.vst`), the order and the switches (`fx.order`, `fx.on`,
  as `vst:<key>`, and the profiles), as up to 1.9.1, when VST3 was a part of it: they stay while the
  plugin is off or not imported, and nothing of them is shown or loaded then. The state of
  each plug-in is in IndexedDB (`modmelo-vst`) on that computer.
- Whoever has plug-ins in that list and no output plugin gets a note on the Plugins screen that
  leads to the output plugins (`renderMoved` in `effects.js`; closed for good: `settings.vstMoved`), and
  a message once after the update (`tellMoved`, `settings.vstTold`).
- One output plugin with `vst` works at a time (the first that is on).

## The plugins

- `audiomotion`: audioMotion-analyzer (AGPL-3.0-or-later) with presets and a settings window.
  The library is changed in one place: the LEDs are filled one by one outside Chromium, as
  WebKit draws nothing for a dashed stroke in a gradient on a canvas on screen.
- `vst3` (VST3): output plugin (API 8), the VST3 plug-ins of the user's own in the chain of effects;
  a part of the player up to 1.9.1.
- `artofnoise` (Art of Noise): input plugin for AON4 / AON8 modules, a JavaScript port of
  NostalgicPlayer's replayer (MIT) with a Paula-like mixer (`player.js`).
- `renoise` (Renoise): input plugin for .xrns of Renoise 2.7+ (doc_version 37 and up):
  xrns-player (public domain) built for WebAssembly by `plugins/renoise/wasm/build.sh` (one
  thread; fixes: Renoise 2.x note-on mappings, samples without data, envelope points without a
  curve; dr_wav / dr_flac / stb_vorbis added for miniaudio 0.10). The length and the start of each
  sequence entry are measured in the background (seeking jumps to an entry, then renders the rest).
  `upgradeXml` turns older songs (Renoise 1.5–2.6) into the 2.7 form, but the player still fails
  on many of them, so it is off (`UPGRADE_OLD`).
- `automotive-fullscreen` (Automotive Fullscreen): the display of a car, only for the full screen
  (API 7), by UseNameXpired, MIT; its first versions were called Horizon Drive. Its buttons send the
  player's shortcuts.
- `amiga` (Amiga Workbench): theme with `"layout": "amiga"`, which turns on the Amiga mode built
  into the player (`src/renderer/amiga.js`: the Workbench screen and its windows,
  opened by the button Workbench in the top bar); Topaz (A1200) from amigafonts by dMG/Trueschool, GPL with the
  font exception (TOPAZ-LICENSE.txt).
- `c64` (C64): a theme of CSS only, the player on a Commodore 64's screen; frames, brackets and
  half tones are backgrounds of 2 px lines. Fonts, sharp at 16 px and its multiples only: Pet Me 64
  2Y by Kreative Korporation, unchanged as its licence asks (PETME-LICENSE.txt), and C64 Extra 2Y
  with the letters it lacks, drawn by `scripts/make-c64-extra-font.py`.
- `obsidian` (Midnight Obsidian): a theme of CSS only, a calm modern dark look with deep graphite
  surfaces, 1 px hairline borders, a single sky-cyan accent without neon glows, monospace metadata,
  thin overlay scrollbars, desaturated archive badges, a crisp white play button, and a clean
  seek bar inside the player controls.
- `longplay` (YouTube; up to 1.0 Longplay): the game or the demo a song comes from, as a YouTube
  video (API 6). When the search for a longplay finds no video surely of it, or the song says it is
  from a demo, it searches "<name> <computer> demo". When nothing fits at all, it searches
  by the song's title, artist and the archive's line about it. It guesses the
  game from the track: the album, then the archive's file name (the format's prefix of Amiga
  files such as `mdat.` and the extension cut off, and the name of the tune after it: " - ",
  brackets, "level", "title", "remix"…; ZX-Art and The Mod Archive name files "author - title",
  so there the part after the dash), the title, a local folder's name; and the computer from
  where it comes from (HVSC: C64, `.cpc`: Amstrad CPC, AY formats: ZX Spectrum, ASMA: Atari,
  NSF: NES, Amiga formats and Aminet: Amiga). It searches "<game> <computer> longplay" (the
  words to set) and ranks the videos: the game's words in the title (roman numerals too),
  "longplay" or "playthrough", 20 minutes and more; remixes, soundtracks and reviews down. The
  next tune of the same game keeps the video; a video that may not be embedded makes way for the
  next one. The settings window lists the videos found (cached on the server, so free), to pick
  one for the game, and the search words, kept per game.
- `rss` (RSS Ticker): a plugin of the type other (API 6) with a ticker of RSS and Atom feeds:
  SLAY Radio's news, coming live shows and show archive, and CSDb's scene news, latest releases
  (feedburner) and additions, upcoming events, forum and comments, each a toggle, retro
  gaming feeds to pick (`CATALOG`; one picked is kept in `own`, as the user's own feeds), and feeds
  of the user's own. The picker puts the most used feeds first (`used`: one for each day a feed gave
  headlines and for each pick) and finds the nearest names while typing, typos too (`search`).
  `parse` reads RSS (`item`) and Atom (`entry`), titles as text (entities read twice, as CSDb escapes them twice); an address that is a web page gives the feeds it names
  (`<link rel="alternate">`, else links that look like feeds), offered to add. Each feed's newest
  items no older than the set days (items without a date always), then the feeds take turns; read
  again every 5–60 minutes, a feed that fails keeps its last items. Over the full screen its looks
  (`LOOKS`: Amiga demo, C64 demo, Cracktro, Rainbow, or a font, size, gradient and movement of the
  user's own) are given to the player (`fullLook`); a change of the look reads no feed again.
- `spaceart` (Space Art): a theme of CSS only, a dark starry sky behind the whole player. It is
  drawn on four fixed layers under everything (`z-index: -1`, so the page's own colour goes on
  `html` and `body` is transparent): the nebula's colours as soft radial gradients
  (`body::before`), its clouds as fractal noise (an SVG `feTurbulence`) laid over them with
  `mix-blend-mode: overlay` and a lane of dust (`.app::before`), the stars as an SVG tile of
  about 1100 dots in four sizes (round line caps of four paths), twice at two scales so the tile
  does not show (`.app::after`, denser along the band through a mask), and a few nearer stars
  that twinkle (`body::after`). The SVGs are base64 data: URLs, as the player turns any `url(`
  that does not start with `data:` into `none`, also one written inside an SVG. The sidebar, top
  bar, player bar, cards and menus are dark frosted glass (`backdrop-filter`).
- `keyboard` (Chip Keyboard): the notes of SID and AY music on piano keyboards (`host.onVoices`,
  API 3), a keyboard per chip, per voice or one for all; each voice lights its key in its colour
  as bright as its level and leaves a trail above the keys at its exact pitch (each frame of
  voices a bar, so a held note is a column, an arpeggio its notes side by side, a vibrato fine
  steps). Modern, retro 8-bit (no glow) and neon looks; C64 and ZX Spectrum colours by the chip.
  Canvas 2D, no libraries. The screenshots were made from recorded voices of real songs played
  into the plugin's page in a headless Chrome.
- `terrain` (Wave Terrain): ModMelo's own 3D visualizer in WebGL 2. A grid of points and lines
  whose height is the spectrum over time (a 256 × 256 texture used as a ring, the newest row at
  the front), with waves of its own; glow by additive blending. Eight variants; a named variant
  is all its own values, changing any of them makes the settings "own".
- `crt` (CRT Close-up): a CRT seen from very near in WebGL 2, with the depth of field of a lens.
  Two passes a frame: the picture (one texel per spot, rows = scanlines: the wave in red, the
  bars in green, snow in blue; it keeps the last frame's, faded, as afterglow, and gets
  mipmaps), then a ray from each pixel to the plane of the glass, where the scanline's beam
  (a gaussian, wider where brighter, red and blue shifted by the convergence) and the phosphors
  of the mask (shadow mask, aperture grille, slot mask or LED dots) are drawn. The blur is the
  circle of confusion of the point's distance from the focus: in focus the mask and the lines,
  out of it the mipmaps over a disc of 17 taps (round bokeh), in between a mix; the mask also
  fades to its average where its phosphors are smaller than a pixel. A lit mask cannot be as
  bright on a display as the light spread out of focus, so bright phosphors bloom over it and the
  blurred part is a little darker. Seven variants (as Wave Terrain: a named variant is all its
  own values); the mouse turns and brings the camera nearer, and it goes back by itself. The
  screenshots were made in a headless Chrome from a page with the plugin and music made by
  Web Audio.
- `warp` (Space Warp): a flight through space in WebGL 2 with a circular oscilloscope. The scene
  (at ¾ of the size, into a texture with mipmaps): a nebula as a full-screen pass (a wall of
  value-noise clouds round the tunnel, seen at the depth its distance from the middle gives, so
  it comes at the camera with the stars), then up to 12 000 stars as instanced streaks from their
  place now back to a moment ago (their light added up). The picture: the scene, its glow from
  the coarse mipmaps and radial colour fringes, and on top the ring. Its radius round the circle
  is a 512-point texture made each frame: the wave from a rising zero crossing (its slow swells
  taken away by "fine detail", loud moments softly limited by tanh) or the log spectrum,
  mirrored left and right or once round, on a circle or a rounded polygon, pulsing with the bass.
  It is drawn by the distance to the nearest of its segments round the pixel's angle, so spikes
  stay as thick as the rest and their glow stays at the line. The ring is in units of the
  shorter side, so it fits a tall window. Seven variants, as Wave Terrain.
- `silk` (Silk Waves): a twisting ribbon of thin lines in WebGL 2. Each frame the shape of up to
  three ribbons goes into a 256 × 3 RGBA16F texture: at each place across, the middle line (from
  sines whose heights follow the bands of the music, or the smoothed wave, or the log spectrum
  with the bass in the middle), the half width and the twist. A line at s (-1..1) across the
  ribbon is at y = middle + width · s · cos(twist), its depth width · s · sin(twist) (perspective
  and brightness): where the twist is a quarter turn all lines meet, a knot. The lines are
  instanced strips of triangles (normals from the neighbouring points), their light added up
  into a texture with mipmaps, less light each the more there are; the picture adds the sky
  (stars and drifting dust scattered in cells, two glows in the ribbon's colours) and the glow
  from the coarse mipmaps. Five colours from left to right; "colours flowing" moves the gradient
  there and back. Loose threads: each line gets a small wave of its own (its phase and speed
  from a hash of its number); a ring: u goes round a circle (the waves then go round a whole
  number of times, the wave and the spectrum there and back, so there is no seam); mirrored: a
  second set of instances with y turned over; pulses: dashes running along each line in the
  fragment shader; up to six ribbons. The ribbon is as long as the screen's diagonal when turned
  or zoomed out, so its ends never show. Thirteen variants with names (chosen by hand from 36 in a
  demo page; their keys stay p1…p13), as Wave Terrain: a named variant is all its own values.
- `bounce` (Bounce): white balls jumping to the music on a floor of the same colour, traced in
  WebGL 2 in one full-screen pass, exactly (ray against ellipsoid and plane, no marching). Up to
  40 balls go in as uniforms: centre and radius, and the scale of the ellipsoid when squashed or
  stretched (the same volume). Light: a key light with soft shadows (Inigo Quilez's sphere soft
  shadow, its width set by "soft shadows"), the sky's light hidden by the nearby balls (his
  analytic sphere occlusion, which also gives the contact shade on the floor), the lit floor's
  light on the balls' undersides (darker near the floor, where the floor is in their shadow), a
  GGX highlight and one reflection ray (the balls, the floor with its shadows, or the studio: a
  little darker than the floor, with the light as a softbox), softened by the roughness. The far
  floor in full light is also the background and the fog's colour, so the floor goes on into it;
  the exposure follows the floor's light, so white stays white whatever the light. "Smooth
  edges" traces four rays a pixel only where they see different things (the edges of the balls).
  Tone mapping (ACES) and gamma in the scene pass, with the circle of confusion in alpha; the
  picture pass blurs from the mipmaps by it (the coarse level's blur counts too, so a blurred
  ball in front reaches over a sharp one behind), with vignette and grain. The motion is done in
  the plugin: twelve log bands from 40 Hz to 12 kHz, a note starting where a band is clearly over
  its recent level and rising; the biggest balls listen to the lowest bands. A ball on the floor
  (or just over it) jumps, stretched as it leaves, lands squashed (a damped spring), bounces by
  "bouncing", and is kept apart from the others as seen from above (pushed by their weights), so
  they never meet in the air. Twelve variants with names, as Wave Terrain.
- `viz-kit` (not a plugin: no `plugin.json`, so the build passes it by): what the next four
  share, put before each by `"vendor": "../viz-kit/kit.js"`; to import one of them by hand, pick
  `kit.js` along with its files. A change in it is a new version of all four. `listen`: 64 bands
  from 45 Hz to 13 kHz, each measured against the loudest of the last seconds and above all
  against its own average, so a dense module moves the picture as much as a sparse one; `beat`
  and `snap` jump to 1 at a hit in the low and the high end; a 64 × 128 texture keeps the last two
  seconds for the shaders (`hist(band, seconds ago)`), for what runs through the picture. `post`:
  an HDR picture (RGBA16F, 4× multisampling), bloom from a chain of smaller copies, a film curve,
  fringes, vignette, grain. Also glowing lines and points, the camera, the settings and
  `register`; the picture has 2.6 million pixels at most.
- `crystal` (Crystal Ridge): the ground is a mesh of uneven shards with cracks seen inside them
  at two depths. What is drawn so far is then copied into a texture with mipmaps, and the glass
  looks through at it, red bent less than blue. A crystal follows the ray inside to its far face,
  so the far edges are seen through the near ones. Each crystal's height
  and inner light follow a band of its own. Six variants, as
  Wave Terrain.
- `ferro` (Ferro Sphere): an icosahedron split six times (41 000 points); each point knows its four
  nearest spikes, whose heights (a spring a spike, pulled by its band; a beat runs over the ball)
  come in a texture. The normal is taken from two neighbouring points in the vertex shader. The
  dust is up to 40 000 points moved in the vertex shader. Six variants, as Wave Terrain.
- `neontunnel` (Neon Tunnel): one full-screen pass that works out exactly where a ray meets the
  bulkheads (inner lip, face, or the wall behind), then adds the neon edges, the lasers and the
  light at the end. The wave, the crystals and the sparks are glowing lines over it. Six variants,
  as Wave Terrain.
- `orbiteq` (Orbit EQ): rings and bars as real geometry; the scene is drawn upside down into a
  smaller picture first, which the floor shows blurred. The music runs along each LED strip from
  its middle to both ends. Six variants, as Wave Terrain.
- `smokedancer` (Smoke Dancer): grains flying after unseen dancers in curl noise, after the idea of
  The Spirit by Edan Kwan (MIT; no code of it is used). The grains (32 000 to a million, 262 000 by
  default) live in a float texture (place, life left) that a shader moves each frame; one lattice of
  noise gives the whole curl. A second shader works out each grain's colour once, with the shadow
  map of a light that goes round with the camera, and a grain is one triangle drawn out along its
  flight. A dancer sits on a spring: a hit in its bands gives it a new place to be. Six variants, as
  Wave Terrain; two of them add up light instead of casting shadows.
- `glowtubes` (Glow Tubes): bundles of tubes flying after unseen heads, after the motif of Tubes
  Cursor by Kevin Levron (CC BY-NC-SA, so none of its code or library is used). Each tube is a chain
  of 56 points moved in JavaScript, each going after the one before it, some tubes faster than
  others, which opens the bundle; the points go into a float texture and the vertex shader puts 168
  rings on a smooth curve through them, never thinner than a pixel. A point's distance from the head
  is also how long ago the head was there, so `hist` shows on the tube what was heard then. Four
  lamps travel in each bundle and light the tubes and the wall (drawn at an eighth of the size).
  Mirrored copies are the same tubes turned in the vertex shader. A head is on a spring: a path, a
  leap on a beat, or the mouse. Eight variants, as Wave Terrain.
