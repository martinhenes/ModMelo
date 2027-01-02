# ModMelo

A cross-platform music player with a graphical interface for **macOS, Linux and Windows**.
It plays local music as well as music from the internet (streams, internet radio).

Built on [Tauri 2](https://tauri.app/): the interface is a web app running in the operating system's
webview (WebKit on macOS and Linux, WebView2 on Windows), so the installers are a few MB instead of
~100 MB with Electron. The same code runs on every system and plays the same formats.

What's new: see [CHANGELOG.md](CHANGELOG.md).

## Support

ModMelo is free and made in my spare time. If you like it, you can support its development with a
small contribution – thank you to everyone who supports the project! ♥

- ☕ [Buy Me a Coffee](https://buymeacoffee.com/htwi9repxy)
- 💳 [PayPal](https://paypal.me/MartinHenes)

## Features

- **Formats following [Open Cubic Player](https://github.com/mywave82/opencubicplayer)** – see the table below
- **Local music**: add files, whole folders (recursively) or drag and drop them onto the window
- **Metadata**: title, artist, album, year, cover art and technical details (sample rate, bit depth, bitrate, channels)
- **Internet**: direct audio URLs, Icecast/Shoutcast streams, `.pls` / `.m3u` playlists, `.m3u8` HLS streams
- **Radio**: demoscene and game music radios – SceneSat, Nectarine, CVGM, ArcadeRadio, Rainwave (6 channels), RPGamers,
  Radio PARALAX, Ericade Radio (2 channels) and Hyperadio.
  Each shows the track now playing, history, what's up next and the request list (where the radio publishes it)
- **Online playlists**: curated playlists published at [sampl.cz/modmelo/playlist](https://sampl.cz/modmelo/playlist/)
  (Archives → ModMelo playlists). *Open as playlist* loads one at once; each song is downloaded from its archive
  when it plays, and the next one ahead of time
- **Online archives**: browse and play Modarchive, Modland, Aminet, Scene.org, Amiga Remix, KWED Remix and HVSC,
  and the recorded shows of SceneSat and its guest stations (streamed, with seeking).
  Search one archive or several at once (tick them in the search options), optionally **by composer only**:
  music the artist wrote (artist folders and credits), and on the remix sites remixes *of* the artist's tunes,
  not the remixes the artist made of others. The *Formats* button limits the search to platforms (Amiga, C64, Atari,
  ZX Spectrum, consoles, PC…) or single formats, or leaves some out (recordings, for example)
- **Google sync (optional)**: sign in with a Google account to keep favorites, saved playlists and settings the same
  on every computer, stored in the app's hidden folder on your own Google Drive – see [docs/google-sync.md](docs/google-sync.md)
  and [PRIVACY.md](PRIVACY.md)
- **13 interface languages**: English (default), German, French, Italian, Spanish, Portuguese,
  Czech, Polish, Hungarian, Greek, Swedish, Norwegian (bokmål) and Danish – Settings → General → Language
- **System controls**: media keys, macOS Control Center, Windows SMTC, Linux MPRIS

## Supported formats

The same format families as Open Cubic Player and, where possible, the same libraries – the original source code
compiled to WebAssembly (see [native/](native/)).

| Family | Extensions | Player |
| --- | --- | --- |
| Tracker modules | mod nst xm s3m it mptm 669 mtm okt stm ult far ams dmf mdl ptm wow med umx dbm dsm psm gdm digi symmod mt2 okta sfx dsym amf mo3 ftm (Face The Music) gt2 gtk gmc c67 mms puma tcb (+ XPK-packed) | libopenmpt 0.8.11 (pattern view) |
| ProRunner, Archimedes Tracker, Coconizer | prorunner · musx · coco | libxmp 4.7.4 |
| MikMod UNITRK | uni | libmikmod 3.3.16 |
| Tracker modules (optional) | mod xm s3m it 669 mtm okt stm ult far med umx dbm gdm imf amf stx sfx dsym gmc … | libxmp 4.7.4 (Paula A500 mixer) or libmikmod 3.3.16 – chosen per format with the button next to the ♥ |
| ProTracker MOD (optional) | mod | pt2-clone 1.94 by 8bitbubsy: ProTracker 2.3D replay, Paula (BLEP) and Amiga 500/1200 filters |
| Commodore 64 | sid psid rsid | libsidplayfp 3.1.2 with a choice of emulation: reSIDfp (libresidfp 1.3.0), reSID 1.0 (VICE) or SIDLite |
| Consoles and 8-bit computers | nsf nsfe gbs gym hes kss spc vgm vgz ay | Game Music Emu 0.6.5 |
| Atari 8-bit | sap (incl. type D digimusic) cmc cm3 cmr cms dmc dlt mpt mpd md1 md2 rmt tmc tm8 tm2 | ASAP 8.0.1 |
| ZX Spectrum | pt3 (incl. TurboSound) | Volutar's pt3player with the Ayumi AY emulator |
| ZX Spectrum | pt1 pt2 (Pro Tracker) stc st1 st3 (Sound Tracker) stp (Sound Tracker Pro) asc as0 (ASC Sound Master) sqt (SQ Tracker) psc (Pro Sound Creator) ftc (Fast Tracker) gtr (Global Tracker) | ZXTune r5112 reads them, the Ayumi AY emulator plays them |
| ZX Spectrum | psg vtx (AY register dumps), fxm (Fuxoft AY Language) | own players with the Ayumi AY emulator (VTX unpacked with StSound's LH5) |
| AdLib / OPL2 / OPL3 | a2m a2t adl amd bam bmf cff cmf d00 dfm dmo dro dtm got hsc hsq sqx sdb agd ha2 hsp imf wlf adlib jbm ksm lds m mad mdi mid sci laa mkj msc mtk mtr mus mdy ims pis plx rac raw rad rix mkf rol sa2 sat sng sop xad xms xsm (+ OPL `.vgm`) | AdPlug 2.4 (Nuked OPL3) |
| Atari ST | ym | StSound (Leonard) |
| Atari ST | sndh | psgplay 1.0.1 (68000 + YM2149 emulation) |
| Amiga | hvl ahx thx | HivelyTracker replayer 1.9 |
| Amiga | BP SoundMon 1, 2 and 3: bp bp1 bp2 bp3 (also as a `bp.` / `bp3.` prefix) | SoundMon player from NostalgicPlayer (Thomas Neumann), ported to C |
| Amiga | Hippel TFMX: hip sog, COSO: hipc soc, 7V: hip7 s7g · Future Composer: fc fc3 fc4 fc13 fc14 smod · MCMD · Huelsbeck TFMX: mdat tfx tfm tfmx (+ smpl / sam sample file) · Dynamic Synthesizer: dns | libtfmxaudiodecoder 1.0.14 |
| Audio | mp3 ogg opus flac wav m4a aac | built into the webview |
| Audio | mp1 mp2 · wv · spx · qoa | minimp3 · WavPack 5.9 · Speex 1.2.1 · QOA |
| CD images | cue toc (+ .bin CD-DA, .wav/.flac/.mp3) | own parser, BIN is played as WAV |

Notes:
- **Player per format:** the button next to the ♥ in the player bar shows the players for the format that is
  playing and the main settings of the chosen one (resampling, Amiga model and LED filter, interpolation, Paula
  mixer, replay quirks, reverb…; for SID the emulator, SID model, C64 clock and filter settings). A file the chosen player cannot open plays with libopenmpt.
- Formats without a known length (often SID, NSF, AY, KSS…) play up to the limit set in Settings (default 3:00) and then fade out.
- Files with several subsongs (SID, NSF, GBS, SNDH, KSS, HES, ADL…) are switched with the arrows on the Now Playing screen
  or with the `,` and `.` keys; optionally the next subsong plays when one ends.
- `.CDA` (reading a physical CD) is supported by OCP on Linux only; it is not available here.
- Some AdLib formats (ROL, KSM, SCI, Adlib Tracker SNG, IMS/MUS) need instrument files from the same folder
  (`standard.bnk`, `insts.dat`, `patch.003`, `.ins`, `.snd`, `.tim`, `.bnk`) – the app picks them up automatically.

## Interface

| Screen | What it shows |
| --- | --- |
| **Now Playing** | large cover art, format (FLAC/MP3…), technical details, signal path (source → decoder → volume → output), **All tags** (every tag in the file: ID3v2 frames, ID3v1, APEv2, Vorbis comments, MP4 atoms, RIFF INFO, with comments, lyrics and pictures), oscilloscope and the "Up next" queue |
| **Playlist** | rows with cover thumbnails, search, drag-to-reorder, saved playlists plus a built-in **♥ Favorites** list (filled with the heart in the player bar), multi-select (Ctrl/Cmd/Shift or selection mode) with a *Play · Play next · Remove* bar |
| **Patterns** | tracker-style pattern view for modules: status bar (speed, tempo, BPM, order, row, voice count, time), order list (click = jump), the pattern with coloured columns (note, instrument, volume, effect) following playback, a VU meter per channel and the sample/instrument list; double-click a row to jump to it; click a channel header to mute it, and **Export ▾** saves the module without the muted channels (e.g. as stems) as WAV, FLAC, MP3 (CBR/VBR), Opus, AAC (.m4a), Ogg Vorbis, ALAC (.m4a) or AIFF, each with its own settings (bit depth, compression level, bitrate or quality, sample rate). For C64 music a **SID view** instead: oscilloscopes of the output and of each voice (click to mute), the tune's data and the live registers of every SID chip (note, frequency, pulse width, ADSR, waveform, control bits, filter) |
| **Radio** | list of radios, channels, stream quality, the track now playing with cover and progress, Next / History / Requests tabs |
| **Visualizer** | level and peak in dBFS, dominant pitch, stereo width, spectrum (20 Hz–20 kHz, log), L/R oscilloscope, VU meters; the button in the top bar chooses the panels shown and the graphs' order, visualizer plugins included |
| **Settings** | smooth pause, always on top, mini player, accent colour (5 colours), display density, VU meter in the control bar |

### Saving space

- The window has no system title bar; the window controls live in the app's 36 px top bar.
- The default size is 880 × 560, the minimum 340 × 132. Window size and position are remembered.
- Below 900 px width the sidebar collapses to an icon bar; below 520 px it hides (open it with the button at the top left).
- Content adapts to the width (3 → 2 → 1 columns), and below ~240 px height the window turns into the **mini player**.
- The mini player button (or Ctrl/Cmd+M) shrinks the window to 380 × 148 and back; together with *Always on top* it makes a small floating player.

## Running for development

You need [Node.js](https://nodejs.org/) 20 or newer and [Rust](https://rustup.rs/) (stable).
On Linux you also need the WebKitGTK packages (`libwebkit2gtk-4.1-dev`, `librsvg2-dev`, `patchelf`) and GStreamer
for MP3/AAC playback (`gstreamer1.0-plugins-good`, `gstreamer1.0-plugins-bad`, `gstreamer1.0-libav`).

```bash
npm install
npm start          # tauri dev
```

## Building installers

```bash
npm run dist:mac     # .dmg for Apple Silicon and Intel (on macOS)
npm run dist         # packages for the system it runs on (Windows: .exe installer, Linux: .AppImage + .deb)
```

The results are in `src-tauri/target/<target>/release/bundle/`. Tauri builds each system only on that system,
so the included GitHub Actions workflow (`.github/workflows/build.yml`) builds the packages for macOS, Windows
and Linux (x64 and ARM64) at once after a `v*` tag is pushed (or when started manually), and names them as on
the download page. Android is built separately (`npm run android:apk`).

> **Windows:** when SignPath is set up (see below), the workflow signs the installer and the portable
> program through [SignPath](https://about.signpath.io) – [Code signing policy](CODE_SIGNING_POLICY.md).
> Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).
> Unsigned builds: SmartScreen → More info → Run anyway.
>
> **macOS:** the app is only ad-hoc signed (`bundle.macOS.signingIdentity: "-"`) so that macOS does not report
> it as damaged. On first launch macOS says it cannot verify the app: Done → System Settings → Privacy &
> Security → Open Anyway.

Windows signing is turned on by the repository variable `SIGNPATH_ORGANIZATION_ID` (Settings → Secrets and
variables → Actions → Variables) and needs the secret `SIGNPATH_API_TOKEN` (a SignPath CI user's API token);
optionally the variables `SIGNPATH_PROJECT_SLUG` (default `ModMelo`) and `SIGNPATH_SIGNING_POLICY_SLUG`
(default `release-signing`). The artifact configuration to use in SignPath is
[.signpath/artifact-configuration.xml](.signpath/artifact-configuration.xml).

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Seek by 5 s |
| Ctrl/Cmd + ← / → | Previous / next track |
| ↑ / ↓ | Volume |
| 1 – 6 | Now Playing · Playlist · Patterns · Radio · Visualizer · Settings |
| Enter | Play the selected track |
| Delete | Remove the selected tracks |
| Ctrl/Cmd + A | Select all in the playlist |
| Ctrl/Cmd + F | Search |
| Ctrl/Cmd + O / U | Add files / URL |
| Ctrl/Cmd + M | Mini player |
| M / S / R | Mute / shuffle / repeat |
| L | Add to / remove from favorites |

Double-click a track to play it; right-click shows it in the file manager.

## Project structure

```
src-tauri/           native part (Rust): window, local HTTP server for files and streams,
                     folder scanning, file reading; tauri.conf.json, permissions in capabilities/
src/
  tauri/tauri-api.js window.api for desktop: dialogs, metadata, radios, archives, state, window and mini mode
  mobile/            window.api for Android (Capacitor)
  renderer/
    index.html       interface
    styles.css       styling
    renderer.js      player logic, playlist, pattern view, SceneSat, analyzer (Web Audio), settings
    tracker.worklet.js  AudioWorklet with libopenmpt: module playback, position, channel VU, pattern text
    instruments.js   instrument detection in the pattern view: Timeline tab, results per song, sources for liveSrc
    instruments.worker.js  resampling, spectra, learning the song's sounds, activations every 11.6 ms
    instruments.core.js    semitone-band spectrum, NMF, grouping of templates into sources
    capture.worklet.js     hands the playing audio (left, right) to the worker
    i18n.js          translations (I18N.T, plurals via Intl.PluralRules)
    locales/*.js     interface strings per language (en.js is the reference; missing keys fall back to English)
scripts/build-tauri.mjs  builds the web part into www-tauri/ (Tauri runs it itself)
scripts/instruments-train/  accuracy of the instrument detection on MODs, training of its pair model
build/icon.png       app icon
```

The app state is stored in `state.json` in the app's user folder
(macOS `~/Library/Application Support/ModMelo`, Windows `%APPDATA%\ModMelo`, Linux `~/.config/ModMelo`),
the same place as in the earlier Electron versions, so playlists and settings carry over.
On Windows the folder can be changed in Settings → General → Data folder, for the portable version also to
one beside the program (`src-tauri/src/datadir.rs`); the webview's storage
(`%LOCALAPPDATA%\cz.sampl.modmelo`) goes there too.

### How the analyzer works

Local files and internet streams go through a small HTTP server in the native part on `127.0.0.1`
(random port and a secret token, Range request support for seeking). It adds CORS headers,
so the analyzer is allowed to read the audio (WebKit's WKWebView does not allow CORS reads from custom
schemes such as `tauri://`).
- On Windows (WebView2/Chromium) the analyzer reads a copy of the audio via `captureStream()`.
- WebKit (macOS, Linux) has no `captureStream()`, so files are played through Web Audio
  (`createMediaElementSource`). Live streams have their own audio element playing straight to the
  speakers, because WebKit would mute them through Web Audio. For the analyzer the proxy hands a copy
  of the same bytes to a second endpoint (a "tap"); MP3 and AAC streams are decoded with WebCodecs and
  `tap.worklet.js` feeds them to the analysers at the element's play position. Other stream formats
  (Ogg/FLAC, HLS) leave the analyzer empty with a hint.
- Modules and chiptunes play directly in Web Audio (AudioWorklet), so the analyzer works for them everywhere.

### Tracker modules

Modules are played by `src/renderer/tracker.worklet.js` – an AudioWorklet that loads libopenmpt
(`node_modules/chiptune3/libopenmpt.worklet.js`, pinned to 0.8.11) and ~60 times a second sends the
position (order/pattern/row), speed/tempo and per-channel VU. The pattern text is formatted by libopenmpt itself,
including which character is a note, instrument, volume or effect. The module length is filled in on first playback.
That is why the CSP allows `'wasm-unsafe-eval'` (WebAssembly compilation only, not JavaScript `eval`).

### Native players (native/)

Chiptune formats are played by the original libraries compiled to WebAssembly with Emscripten. Each library has
a thin wrapper with a common interface, [native/common/engine.h](native/common/engine.h) (open, subsongs, render,
seek, metadata), and the result is a single self-contained file `src/renderer/engines/<engine>.js`, loaded only
when a format first plays. It runs in a Worker (`src/renderer/chip.worker.js`) and sends audio to an
AudioWorklet (`src/renderer/pcm.worklet.js`).

The built files are part of the repository, so you only need Emscripten to rebuild them:

```bash
brew install emscripten          # or emsdk
native/fetch.sh                  # downloads the sources at the pinned versions (native/pins.txt)
for b in native/engines/*/build.sh; do "$b"; done
node native/test/render.mjs sidplayfp tune.sid 10   # quick test without the app
```

The pattern view's export encoders are built the same way by `native/engines/encoders/build.sh`, one file
per format (`src/renderer/engines/enc-{flac,mp3,opus,vorbis,aac,alac}.js`, with the interface in
[enc_common.h](native/engines/encoders/enc_common.h)), loaded by `tracker-render.worker.js` only when a module is
exported to that format. WAV and AIFF, and the MP4 (.m4a) container for AAC and ALAC, are written in
`src/renderer/export-encode.js`.

Licences: libsidplayfp and psgplay are GPL-2.0, libtfmxaudiodecoder and ASAP GPL-2.0-or-later, AdPlug, libbinio and Game Music Emu LGPL-2.1, ZXTune LGPL-3.0 (with fmt, MIT; in a file of its own, `engines/zxtune.js`), libresidfp GPL-2.0,
the export encoders LAME 3.100 and FAAC 2.2 LGPL and Apple's ALAC encoder Apache-2.0, the rest
(HivelyTracker, the SoundMon player from NostalgicPlayer, StSound, minimp3, WavPack, Speex, Ogg, QOA, libopenmpt, pt2-clone, pt3player, Ayumi, libFLAC, libopus, libvorbis) BSD/MIT/CC0. A distributed build of the app with these
players is therefore subject to the GPL, and ModMelo itself is GPL-2.0-or-later (see [License](#license)).

### Instrument detection

Instrument detection (off by default; Settings → General → Instrument detection) splits a local MP3 or WAV
into numbered sources (at most 32) and shows when each one sounds – no names, all on the device. It runs while
the pattern view shows such a file, on either of its tabs; turned off, nothing of it runs.
`capture.worklet.js` takes the audio (left and right) from the analyzer's source and sends it to `instruments.worker.js`:

- the audio is resampled to 22.05 kHz and cut into spectra of 2048 samples every 256 (11.6 ms), per channel, in
  semitone bands from E1 to D♯9 (square root of the magnitude, so quiet hi-hats still count). In semitone bands a
  change of pitch is a shift of the spectrum; left and right side by side keep where a sound sits in the stereo
  field (a module's channels are panned, and an instrument tends to stay in its channel);
- after 4 s, and again every 8 s, a non-negative matrix factorisation (Kullback–Leibler, 48 templates) learns
  the song's sounds from a sample of everything heard so far plus the frames the model explained worst (rare
  sounds); a template ends up as roughly one note of one instrument or one drum. The last 12 s are then scored
  again with the new templates;
- templates are joined into sources by a small network trained on 4-channel modules whose instruments are known
  (`const PAIRS` in `instruments.core.js`, see `scripts/instruments-train/`): it weighs the shape of the two
  templates at the same pitch, their harmonic profile, attack, how often they sound together, how often one
  starts as the other stops (the next note in a channel), and their places in the stereo field;
- every frame gets the templates' activations, and per source its share of the sound and its pitch. Templates
  that barely change when the model is refined keep their source, so the numbers stay.

The **Patterns** tab shows the sources as the channels of the live analysis: a note (with the source's number in
the instrument column) where a source starts to sound or moves to another pitch, a note-off where it stops –
until the first sources are told apart, the channels are estimated from the spectrum as before. The **Timeline**
tab shows the whole song, a lane per source: tonal sources with their notes at their height, drums and noise a
bar as tall as each hit, the song's loudness below and what is analysed along the top; Ctrl/⌘ + wheel (or a pinch)
zooms, sideways scrolling moves, a click jumps there, and a zoomed timeline follows the play position. Results are kept per song and saved – with the learned templates, so the
sources keep their numbers – in `<user data>/analysis/` on the desktop (`window.api.analysisSave`) and in the
browser's Cache Storage on the web and on Android. When a song plays again (from the history, or added again: the
name comes from its file or address, not from the playlist entry), the saved results are loaded and only parts
not analysed yet are listened to.

Accuracy is measured on 4-channel MODs, whose instruments (samples) and when each sounds are known exactly:
`scripts/instruments-train/README.md`.

### Online playlists

`src/archives/providers/playlists.js` reads `https://sampl.cz/modmelo/playlist/index.json`
(`{ playlists: [{ id, title, description, count, source, updated, file }] }`) and each playlist file
(`{ title, description, source, updated, tracks: [{ rank, title, artist, group, votes, archive, url, fileName, size }] }`).
`archive` names the archive the file is downloaded through (`modland`, `hvsc`, `sceneorg`…), so the URL must be one
of that archive's hosts. In the app such a song is a *remote* track until it plays.

### ProTracker 2.3D (native/engines/pt2)

For `.mod` files the user can pick [pt2-clone](https://github.com/8bitbubsy/pt2-clone) instead of libopenmpt.
Its playback core (replayer, Paula emulation with BLEP, Amiga filters, MOD/PowerPacker/XPK loaders) is built
unchanged; the tracker's GUI and SDL are replaced by stubs (`shim/`, `pt2_shim.c`), and `pt2_engine.c` offers
the interface the tracker worklet needs (render, position, patterns formatted like libopenmpt's, per-channel VU
and mute, seek). It runs in the same AudioWorklet as libopenmpt, so the pattern view, channel muting and Export
work with both. Files pt2-clone cannot load (e.g. 6- or 8-channel MODs) play with libopenmpt.

### Radios (src/radio/)

Each radio has a module in `src/radio/providers/` with a common interface (described in
[src/radio/README-provider.md](src/radio/README-provider.md)). The providers fetch metadata from public APIs (over the Rust side, so without CORS limits)
(read-only – it never votes or sends requests) and cached briefly: Rainwave at most once every 30 s, SceneSat every 20 s,
the others every 10 s.

| Radio | Data source | History | Next | Requests |
| --- | --- | --- | --- | --- |
| SceneSat (Main, Compo Backgrounds) | player API + history and queue pages | 20 | 2 | – (none) |
| Nectarine | Demovibes XML (`/xml/queue/`, `/xml/song/`) | 20 | queue | yes, with names |
| CVGM | Demovibes XML | 20 | queue | yes, with names |
| ArcadeRadio | Centova Cast + Icecast | 19 | – | – (not public) |
| Rainwave (All, Game, OC ReMix, Covers, Chiptune, Chill) | API v4 (anonymous) | 5 | elections | yes |
| RPGamers | radio pages + Icecast | 20 | – | yes (without names) |

## License

ModMelo is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 2 of the
License, or (at your option) any later version. See [LICENSE](LICENSE).

The bundled third-party libraries keep their own licences (listed under
[Native players](#native-players-native) above).
