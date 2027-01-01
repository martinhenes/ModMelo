# Changelog

## 1.9.2 – 1 January 2027

### New

- **A simple view.** Home has one search over all archives, random songs, your own music and the radios, and the
  menu has only five screens. It is the default for who starts with ModMelo; who had it before stays in the advanced
  view. The switch is at the bottom of the menu.
- **Larger text and buttons on phones** in the simple view. After the update ModMelo asks once, on a touch screen,
  whether to try it.
- **Text size.** Settings, Appearance: 90, 100, 115 or 130 % for the whole app, in every theme.
- **SceneSat archive.** Recorded shows of SceneSat and its guest stations, streamed with seeking, with their
  tracklists in Now playing.
- **The time of day in full screen**, with its own font, size, colour, transparency and shadow.
- **Control the full screen by clicks.** The left third plays the song before, the middle pauses, the right third
  plays the next one. The F key opens and closes the full screen.

### Changed

- **VST3 is now a plugin.** Get it in Plugins, External plugins, Output. Your plug-ins, their order and settings are
  kept; until you add the plugin they do not play.
- **Plugin settings in columns** when their window is wide.
- **The kinds of external plugins stay in sight** while the list scrolls, in a slimmer row.
- **The player bar** is higher, with more room over the play button and for the song's title in a small window.
- **The search** opens from a magnifier in the top bar; the sleep timer moved to the player's settings.

### Fixed

- **Scene.org works again**: it loads from another mirror first.
- **Amiga Remix on phones** is no longer empty.
- **Rows in the archives** are high enough for both lines of their text.

## 1.9.1 – 29 December 2026

### New

- **Orbit, a new look of the full screen.** The visualization plays in a round window. The ring around it shows the
  spectrum and the time, and dragging it moves the song. Around it are glass buttons, the cover, the next songs, the
  volume and the choice of the visualization, all in the colours of the cover. It fits an upright screen too. Choose
  it in Settings, Look or in the full-screen menu.
- **Visualizers made for the full screen.** A plugin can now be a look of the whole screen, with the song, its cover
  and its time (plugin API 7).
- **17 more tracker formats**, about 1,900 songs on Modland: Oktalyzer (.okta), SoundFX (.sfx), Digital Symphony
  (.dsym), DSMI and Asylum (.amf), MO3 (.mo3), Face The Music (.ftm), Graoumf Tracker 1 and 2 (.gtk, .gt2), Game
  Music Creator (.gmc), Composer 670 (.c67), MultiMedia Sound (.mms), Pumatracker (.puma), TCB Tracker (.tcb),
  Archimedes Tracker (.musx), Coconizer (.coco) and MikMod UNITRK (.uni). FamiTracker files, which are .ftm too, are
  told apart by their content and are not offered.

### Fixed

- **Shortcuts work after a click into a visualization**, and in a visualization's own window.
- **The visualizations and the equalizer get the sound of a radio** also when its first connection fails.

## 1.9.0 – 28 December 2026

### New

- **Demo mode in full screen.** The visualization changes by itself every 5 to 120 seconds: through its own
  variants, or through random visualizers with random variants. Choose in the full-screen menu.
- **Headlines as a demo scroller.** The RSS Ticker 1.1 runs over a full-screen visualization as in the demos of
  the Amiga and the C64: pixel fonts, size, gradients (also your own), sine waves and bouncing letters.
- **Double click for full screen.** A double click on any visualization opens it in full screen, another one
  closes it.
- **Full screen for windows of their own.** A visualization in its own window has the full-screen button too, and
  opens on the monitor it is on. The full-screen menu moves it to another monitor.
- **Show or hide the RSS channel** from the full-screen menu.

### Changed

- **Repeat one without a gap.** Short modules and chiptunes loop seamlessly: a module goes on from its own loop
  point with every note sounding on, a song without a set length (SID, NSF) no longer fades out. MP3s repeat
  without a gap too; other audio files still have one of a few milliseconds.
- **One look of every visualization.** Its buttons are always top right, its name and variant top left, and both go
  away after a second.
- **Android: full screen without the system bars.** The clock and the buttons are hidden; a swipe down leaves the
  full screen.
- **Long title in full screen** moved to Settings, Look.

### Fixed

- **Windows of their own open where they were**, also on a second screen of another scale (a TV beside a Retina
  display), at the size they had.
- **A click outside the plugin settings closes them** in full screen; so does Escape.
- **Now playing keeps its layout** after a visualization returns from full screen.
- **The buttons in full screen hide after a second** also when it was opened with a finger.

## 1.8.3 – 27 December 2026

### New

- **Radio in the statistics.** A new Radio tab in Statistics shows how long and how many times you have listened
  to each radio channel, and when last. A click plays it. Time counts from this version on.
- **Long titles in full screen are shown whole.** A title too long for the screen gets smaller letters so it fits,
  or keeps its size and scrolls: choose in the full-screen settings (the gear), under Long title.
- **Android Auto: your playlists.** The car has a Playlists folder with the current playlist, the saved ones, the
  offline songs and the online playlists. A song picked there plays and the rest of its list follows.
- **Search places in your order.** Drag a place by its handle in Settings; the song's menu lists them that way.

### Changed

- **The most used first.** The radios and their channels are listed by the time you have listened to them, the
  online archives by the songs played from them – in the app and in Android Auto. What you have not used yet
  keeps its place below. The order never changes while a radio plays.
- **The list of plugins stays fresh.** It loads again when you open it, so new plugins show without a restart.
- **Plugin settings on phones take half of the screen**, so a visualization shows every change at once in the
  other half (held sideways: side by side).

### Fixed

- **Plugins on Windows.** Visualizers, players of new formats and the RSS Ticker did not start in 1.8.2 for Windows.
- **RSS Ticker stood still on some computers.** The headlines now run with the system's animations turned off too.
- **The little characters in full screen.** The running soldier, the chomper with its ghosts and the lemmings run
  along the bottom edge of the screen over a full-screen visualization, not above it where the player bar was.

## 1.8.2 – 27 December 2026

### New

- **Longplay: the game behind its music.** A new visualizer plugin plays the game a song comes from as a video
  from YouTube, muted, while the music plays: for Turrican 2 a longplay of Turrican 2. It finds the game from the
  song (the archive's file name, the title, the album) and the computer from where it comes from (C64, Amiga, ZX
  Spectrum, Atari, NES…), and picks a long video of the whole game. The next tune of the same game goes on with
  the same video, and each song – each subsong too – remembers which video played and where. Its settings list
  the other videos found, to pick one, and the words to search with.
- **RSS Ticker.** A new plugin runs headlines in the top bar, and at the top of the screen over a full-screen
  visualization: the news and the coming live shows of SLAY Radio, the scene news, releases and events of CSDb,
  and feeds of your own (give a page's address and the feeds it names are offered). A click opens one.
- **Safer plugins.** Every plugin on the list is signed, and ModMelo imports and updates only a plugin whose
  signature it can check with the key built into it, so a plugin changed on the server is refused. Each plugin
  says what it may do – see the song that plays, show a YouTube video, read web pages, show headlines, connect to
  named sites – and the player holds it to that: a plugin that did not ask cannot connect anywhere. The list
  shows it, and ModMelo asks before such a plugin comes in, and again if an update asks for more.
- **Swipe in full screen.** On a phone or a touch screen a quick swipe to the left plays the next song or radio
  channel, to the right the one before.
- **New on the plugin list:** Bounce (white balls jumping to the music on a white floor, lit as in a photo
  studio) and the Space Art theme (a dark starry sky with a nebula behind the player).
- **For plugin developers: plugin API 6** – the song that plays, a YouTube video over the view, texts from the
  web fetched by the player, plugins of the type "other" running in the background with a ticker, and
  permissions. See the Plugin development page.

### Fixed

- **Android: the full-screen visualization's buttons were under the status bar** held upright; they, the song
  and the player bar keep clear of the status bar, the camera's cut-out and the navigation bar now. Upright the
  song was cut off; it goes across the whole width.
- **Android: a plugin's settings and the menus of the player bar opened under the full-screen visualization**
  (from its gear, and the sleep timer and the player's settings with the Classic look); they come over it now.

## 1.8.1 – 27 December 2026

### New

- **Choose what the visualization shows, on Now playing and in the mini player.** Their visualization has
  buttons at its top right, which show while the mouse moves over it: the previous one, a menu of them all and
  the next one. Now playing shows the small oscilloscope as before, the Visualizer's spectrum or oscilloscope
  (in their type and colours), or any visualizer plugin you imported, running right in the panel; the mini
  player the spectrum, the oscilloscope or a plugin.
- **Full screen.** The Visualizer's panels and Now playing's visualization have a full-screen button next to the
  one for a separate window. In full screen a gear chooses what goes over the visualization – Modern (the
  cover, the song's title and artist, and a thin line of where it is with its time), Classic (the player bar,
  as the theme draws it) or nothing – and opens a plugin's settings. Escape goes back. The panels' buttons go
  away after a second without the mouse.
- **Three new visualizer plugins** on the plugin list: CRT Close-up (the music on the phosphors of a CRT seen
  from very near, with the blur of a lens), Space Warp (a flight through space with a circular oscilloscope in
  the middle) and Silk Waves (ribbons, rings and threads of glowing lines, in thirteen variants).

### Fixed

- **Windows that went behind the player.** Every window of the player – a plugin's settings and its view, the
  Spectrum and the Oscilloscope in a window of their own, the engine's – now stays over the player's window,
  also when you click the player (macOS and Windows).
- **macOS: the window buttons of the mini player and the thin bar** are on the left, in the order of the
  system's own – close, minimize, back to the full window – as on every other Mac window (GitHub issue #2).
- **Archives: the suggestions of earlier searches stayed open after a search** and took an extra click to go
  away. They go away with the search now.

## 1.8.0 – 25 December 2026

### New

- **Android Auto.** ModMelo shows among the car's media apps: the car's screen tells what plays (title, artist,
  cover, time) and its buttons play, pause and skip. You can pick a song from the current playlist or the
  Favorites, an online radio (with the stations' logos), or a song from the archives, browsed folder by folder;
  the songs of the folder play on after it. Modules and chip music are heard in the car too. The sound is made on
  the phone, so ModMelo has to be running there. (Apps installed outside Google Play show up in Android Auto once
  Unknown sources is on in its developer settings.)
- **A cover for every song.** A song without a cover gets a tile with its file type (MOD, XM, SID, MP3…) and the
  mark of the archive it comes from, in the archive's colour – in Now playing, the player bar, the system's
  media controls, the Android notification and the car.
- **Jump to a song by its first letter.** In Archives, the Playlist and Radio a letter goes to the first item
  starting with it, the same letter again to the next one, and letters typed quickly one after another to the
  first starting with all of them; Enter plays or opens it. In those lists mute, shuffle, repeat and favorite
  are Shift + M, S, R, L.
- **Made in collaboration with RetroGamingMusic.com** – now in Settings → About, with a link to its channel.
- **Share a plugin.** Plugins → External plugins → Your own plugin has a link to sampl.cz/modmelo/plugins/share,
  where a plugin is sent with one to six pictures of it; once it has been looked at, it is on the plugin list,
  and the player marks it "Shared · from the community".
- **Online playlists with a picture.** A playlist on sampl.cz can have a picture (added with it, or later by the
  admin); every song of the list shows it in the playlist, in Now playing and in the system's media controls,
  unless the song has a cover of its own.

## 1.7.11 – 24 December 2026

### New

- **The Visualizer listens to a microphone.** Its panels' settings (the sliders in the top bar) have a Sound
  choice: what the player plays, or a microphone or another audio input – a sound card's line-in, a USB
  interface, or a virtual device that carries other apps' sound (BlackHole or Loopback on a Mac, VB-Cable or
  Stereo Mix on Windows, a PipeWire monitor on Linux). Every panel and visualizer plugin follows it; it is only
  shown, never played. The system asks for the microphone once.
- **Share a playlist.** The arrow by the playlist picker (Export for sharing) saves the playlist's songs from
  the archives to a file; added on sampl.cz/modmelo/playlists (+ Add playlist), it becomes an online playlist
  everyone can open in ModMelo. Only the archive songs go in: your own files, Android's picked songs and streams never
  do, and a song twice is written once.

### Fixed

- **Music that played silently with the volume bar up** (seen on Android): a fade-in that never finished – its
  play came back late, another action stopped it, or the system held the app's timers – left the sound at
  zero until the bar was touched. The player now brings the sound back to the bar's volume by itself.
- **Android: short gaps every few minutes on some phones** (seen on a Xiaomi with Android 14): the audio
  watchdog took an output that stops for a moment now and then to save power for a clock running too slow,
  and started the audio afresh again and again, which did not help. A slow clock is now only acted on when it
  is steadily slow (a wrong sample rate); music that runs too fast is handled as before.

## 1.7.10 – 23 December 2026

### New

- **Offline playlists.** The cloud button by the playlist picker keeps a playlist on the device: every song of it
  from an archive or an online list is downloaded ahead, and the playlist plays without the internet (a plane,
  a car, a cottage). Works for your own playlists, Favorites and the online ones, on every platform; songs added
  later download too, and turning it off frees the room. The line under the picker shows how much is on the
  device. **All offline songs** is a list of everything that is.
- **Now playing tells the file's size and folder.** The details under More list the size of the song's file and
  the folder it is in (Folder: /Tim Follin/); for a song from an archive the folder in the archive.

### Fixed

- **Android: songs picked one by one stopped playing after a while** ("Failed to fetch", though the file was
  there). Android keeps the access to at most a few hundred single files and drops the oldest, and some places
  (Recent, cloud storage) give no lasting access at all. Modules, chip music and packages you pick are now
  copied into ModMelo, so they always play; MP3, FLAC and the like keep their access, and the access no list
  needs any more is given back. A song whose access is gone says so, and that adding it again (or its folder)
  helps.

## 1.7.9 – 23 December 2026

### New

- **A title bar for the mini player and the thin bar.** A thin bar on top, in the colours of the theme: drag the
  window by it, pin it over the other windows, minimize or close it. On Windows and Linux it takes the place of
  the system's frame, which was taller. Its buttons also switch between the thin bar, the mini player and the
  full window (they were next to the volume), and the full window's top bar has the thin bar next to the mini
  player.

- **Your own plugins, for plugin developers.** Plugins → External plugins → Your own plugin → Import from files:
  pick the plugin's .zip, or plugin.json together with its code, and the plugin runs as if it came from the list; import it again
  after a change. The ModMelo website has a new page, Plugin development, on making plugins, with an example
  visualizer and an example theme to start from.

- **Next and Previous say what they play.** Their tooltips name the song (or the radio channel) a click would
  start: the next one in the list, the one drawn ahead when shuffling, the archive's next file, or "From the
  beginning" when Previous only starts the song again.
- **Plugins in one sentence.** Each plugin in the list says what it does in one short sentence; More shows its
  whole description, Less folds it again (in the player and on the website's list).

### Fixed

- **Visualizer plugins got the player's default colours** instead of those of the theme and the accent colour
  chosen.
- **Amiga Workbench in the mini player and the thin bar:** they showed a piece of the Workbench desktop instead
  of the player. The desktop now waits for the full window; the mini player and the thin bar are the player in
  the theme's look.
- The **Hi-Fi Stereo System** (1.2.0) and **Amiga Workbench** (1.2.0) themes give the new title bar their own look:
  brushed aluminium, and the Workbench screen's white title bar with Topaz. The Hi-Fi volume knob fits the thin
  bar.

## 1.7.8 – 23 December 2026

### New

- **Chip Keyboard for tracker modules.** The visualizer plugin lights the notes of MOD, XM, S3M and IT files too:
  each channel its key in a colour of its own, as loud as it sounds, with the instrument's name in its box; only
  the channels that play show. Chip Keyboard 1.1.0 needs this ModMelo (plugin API 5).
- **Rename a playlist.** The pencil next to the playlist picker gives the saved playlist shown a new name; the
  new name goes to your other devices with the sync.

### Fixed

- **Patterns on a phone held sideways:** the bar with Smooth / Rows / Pages took the whole height and the notes
  could not be seen.
- **Archives on a narrow screen:** the path of where you are (archive / folder / search) was cut to one letter
  per level beside the search field; it has a line of its own now, with the search under it.

## 1.7.7 – 23 December 2026

### New

- **Sleep timer.** The moon next to the player's settings stops the music after 15 to 120 minutes, or at the end
  of the song that plays; the music fades out over the last seconds. The moon shows the minutes left.
- **Next and Previous change the radio channel.** While a radio from the Radio screen plays, Next goes to the next
  channel and then the next radio, in the screen's order (Previous back), also from a car's or headset's buttons.
- **Plugins say which ModMelo they need.** The plugin list shows on each plugin the oldest ModMelo it works in,
  and a ModMelo that is too old no longer imports it: it says which version to update to. All plugins now need
  1.7.7, so older versions (on Windows they ran no plugin at all) keep away from them.

### Fixed

- **Windows: external plugins did nothing** – visualizers showed neither their picture nor their settings. The
  check that lets the plugins' runtime in failed on the Windows build (its line endings).
- **Archives: a search cleared with its × stays cleared**, also on another archive and after a restart, instead of
  bringing the last search back.
- **Android: backups of hundreds of MB.** Songs downloaded from the archives and unpacked from ZIP and LHA files
  now live in the app's cache, which backups leave out, and so do the archives' search indexes; a backup keeps
  your settings, playlists and statistics. When Android empties the cache to free space, a song is downloaded or
  unpacked again the next time it plays.

## 1.7.6 – 23 December 2026

### New

- **The Analyzer is now the Visualizer, and shows only what you choose.** The button with the sliders in the top
  bar turns each panel on or off – readings, spectrum, oscilloscope, VU meter – and its arrows put the spectrum
  above or below the oscilloscope. What is left fills the screen. The Hi-Fi theme takes the same choice, so its
  gear opens the same window.
- **Visualizer plugins as panels.** An imported visualizer (audioMotion, Wave Terrain) can be a panel of the
  Visualizer, next to the spectrum or in its place, in the order you choose. The gear in its corner opens its
  settings, the button below moves it into a window of its own and back. It runs only while you see it.
- **Chip Keyboard**, a new visualizer among the external plugins: the notes of SID and AY music (C64, ZX Spectrum,
  Amstrad CPC, Atari ST…) on piano keyboards. Each voice lights its key in a colour of its own, as bright as it
  sounds, and leaves a trail above the keys at its exact pitch, so slides and vibrato show. A keyboard per chip,
  per voice or one for all; modern, retro 8-bit or neon. The notes come straight from the chip's registers:
  visualizer plugins can now follow the voices of chip music (plugin API 3).
- **Panel sizes of your own.** Drag the border between two graphs, or the one before the VU meter, to share the
  space differently; a double click on a border brings the sizes back.

### Fixed

- **Android: the player's notification shows the ModMelo icon** (the waveform) instead of an old S.

## 1.7.5 – 22 December 2026

### New

- **Hi-Fi Stereo System**, a theme among the external plugins (Plugins → External plugins → Themes). The player
  as a stereo system of the hi-fi era: a brushed aluminium front, dark panels with a teal glow, chrome keys and a
  big volume knob (drag it, turn the mouse wheel or use the arrow keys; a double click mutes). The Analyzer gets two
  analogue VU meters with real needle ballistics, its readings on an LCD strip and LED bars. The gear on the
  theme's card chooses what the Analyzer shows: VU meters, readings, spectrum, oscilloscope.
- **Android: Back goes back.** Back (the key or the swipe) closes what is open – a plugin's window, a dialog, a
  menu, the side menu, the search – and then returns to the screens you came from. With nowhere left to go, a hint
  shows; Back again within two seconds sends ModMelo to the background and the music plays on.
- **Android: a Home button** in the top bar: it closes what is open and goes to Now playing.
- **Playback log** (Settings → About → Copy playback log): what the sound did in the last minutes, second by second,
  for a report when playback goes wrong.
- The external plugin list also has **Copper** (a demoscene theme with copper bars and a starfield), and
  **audioMotion 1.2** with every variant of audioMotion's own demos and animated backgrounds that move with the bass.

### Fixed

- **Android: music that sped up, slowed down and skipped notes**, mostly over Bluetooth speakers and headphones and
  after the phone had been asleep. The player asked the system for a big output buffer, which over Bluetooth
  rendered ahead of what the speaker played and threw parts away; it now uses the short one every web page gets.
  The audio watchdog no longer suspends and resumes the sound (over Bluetooth it could stop the music for good):
  a stalled output is woken, and if that does not help the sound starts afresh from the same place.
- **Android: phone calls.** The music pauses for a call, no longer starts again in the middle of it, and plays on
  when the call is over (unless you had paused it yourself).
- **Android: external plugins could not be imported** ("does not match the list"): the download lost the file's
  last line break. A plugin's window no longer reaches under the navigation bar.

## 1.7.4 – 22 December 2026

### New

- **External plugins.** Plugins has two tabs now: Built-in and **External plugins**. The external ones come from a
  list on the ModMelo website (sampl.cz/modmelo/plugins), by section: input plugins (new players), output plugins,
  visualizers and other. Import downloads a plugin and checks it against the list; an imported one has its switch,
  its settings and Remove, and Update when the list has a newer version. Each plugin runs in a window of its own,
  apart from the rest of the player (a sandboxed page that can reach neither the player nor your files); its
  settings have a window of their own too, opened by the gear in the list or in the visualizer's window. On Android
  they open over the player.
- **audioMotion**, the first plugin: the high-resolution spectrum analyzer of audioMotion (octave bands, LED and
  luminance bars, radial and mirrored views, reflections, stereo layouts, many colour gradients and presets),
  fed with what ModMelo plays.
- **Wave Terrain**, a 3D visualizer plugin: a landscape of glowing points and lines raised by the music, with
  eight variants, colours, waves and camera of your own.
- **Input plugins** play file types of their own, with seeking, the built-in plugins and the Analyzer as for any
  other song; archives list such files as playable. The first one, **Art of Noise**, plays the AON4 and AON8
  modules of the Amiga tracker by Twice/Lego, as on Modland (a port of NostalgicPlayer's player).
- **Renoise**, an input plugin for Renoise songs (.xrns) of Renoise 2.7 and newer: xrns-player (public domain)
  in WebAssembly, with pattern commands, automation, envelopes and a basic reverb and delay. The length is worked
  out in the background a few seconds after the song starts. Songs of older Renoise versions are not played yet.
  Archives no longer unpack a song that is a zip itself (.xrns).
- **Themes**: a new kind of external plugin that changes the look of the whole player, one at a time (Plugins →
  External plugins → Themes). A theme is only CSS and may load nothing from elsewhere. The first one, **Amiga
  Workbench**, turns the player into windows on an Amiga Workbench screen, as the module players of the early 90s:
  a player window with two rows of buttons and the playlist, an info window, spectrum, mono and filled mono scopes and
  the prefs, in the Topaz font. The desktop's icons open the usual views in the same look; "Workbench" in the top bar
  comes back.
- The button next to the heart opens the settings of the input plugin that plays the song.

### Fixed

- **Radio on Windows took very long to start** with MP3 stations, at any quality (and FLAC took a while), while
  Ogg and AAC started at once and Android had no trouble. WebView2 hands an MP3 stream to Windows' own media stack,
  which reads a long way before it plays. MP3 radio on Windows now goes through Media Source Extensions: the app
  reads the stream itself and feeds it to Chromium's own MP3 parser, which starts in a moment. Besides, the app's
  stream proxy sends every chunk at once, and a stream that has not started after 6 seconds plays from the
  station's own address instead.

## 1.7.3 – 21 December 2026

### New

- **ModMelo updates itself.** Every build looks for a new version after it starts and every 6 hours. The desktop
  apps download it in the background: on macOS and with the AppImage it is installed at once and runs after a
  restart, on Windows the installer runs on Restart or when ModMelo quits, the .deb installs on Restart. Android
  downloads the new APK and installs it once nothing plays and the app is in the background (the first time Android
  asks to allow installing from ModMelo). The web player loads the new version once nothing plays. Settings →
  About has Check for updates and a switch to turn automatic updates off; the portable Windows program only says
  that a new version is out, and the Mac App Store version is updated by the store. Updates of the desktop apps are
  signed, so the app installs nothing else.
- **A link to the changelog in Settings → About.**
- **Kohina radio** (old school game and demo music: SID, Amiga, Atari ST, arcade, consoles) is on the Radio screen,
  with the song playing, the ones played before and the ones coming next. Streams: AAC and Ogg Vorbis 128 kbps.
- **Remix64 charts as online playlists:** the C64 and the Amiga remixes voted best of all time (top 100 each) and in
  the last 30 days, read live from remix64.com whenever they are opened and played from Remix.Kwed.Org and
  AmigaRemix. They are in the playlist picker with the other online playlists.
- **Remix64 in Archives**, with the folders of its Music menu: C64 charts, Amiga charts and Album charts, each with
  All time, 30 days and every year back to 2000, 100 songs a page. C64 and Amiga remixes play from Remix.Kwed.Org
  and AmigaRemix. A song of the album charts opens its album: the cover and the track list. The albums themselves
  are sold (Spotify and the like), but many of their songs are on Remix.Kwed.Org or AmigaRemix too, from the same
  remixer: those play from there (Encore500: 10 of its 21 songs), the others open the album on Spotify. A song
  played from an album shows the album's cover and name in the player, the playlist and Now Playing.
- **Songs per page in the archives** (Settings → General): as the archive gives them (as before: 100 in Modland, HVSC
  and the other file indexes, what a site's page holds in the others), or 25, 50, 100 or 200. A page is put together
  from the archive's own pages, in lists, searches and searches in several archives.
- **Every radio remembers its quality.** The stream picked last on a radio (FLAC, MP3 320, …) is the one it plays
  the next time, from its page and from the play button in the list; each channel of a radio keeps its own.
  A quality picked while the radio plays takes over at once (paused, the radio comes back in it).

### Fixed

- **Android held sideways:** every screen scrolls as a whole, so the heading, the archive or radio cards and the
  search bar move out of the way and the list of songs gets the whole height (before, an archive's results had no
  room at all and could not be reached).
- **Typing in a search field with the phone held sideways:** the keyboard no longer closes at once. The screen got
  so short with the keyboard up that the app took it for the mini player and hid the field; Android has no mini
  player, so that layout is gone there, and the player bar steps aside while the keyboard is up.
- **The thin player bar no longer stops half way when made taller by hand** (Windows, Linux): past its one row it
  turns into the mini player at that player's size, instead of a window that cut the song's title off.

## 1.7.2 – 20 December 2026

### New

- **The dice: a random playlist from an archive.** Every archive in Archives has a dice: it makes a playlist of
  30 songs picked at random from that archive and plays it; the dice again makes a new one. "Random from all" at
  the top takes a few songs from every archive. The list takes the place of the playlist on screen (a list of
  your own that is not saved is not thrown away unasked) and can be saved like any other. Archives with a full
  file list (Modland, HVSC, Aminet, ASMA, CZ tunes) pick from all of it; The Mod Archive from its own random
  modules; the others from random folders and pages.
- **Sync through a folder of your own.** Settings → Account can keep favorites, saved playlists and settings in
  step through a folder that a NAS, Syncthing, Nextcloud or Dropbox copies between your computers and phone,
  beside Google sync or instead of it. Every device keeps one file of its own there and reads the others', so the
  program that copies the folder never meets two versions of one file. Works on Android too (the folder is
  picked once with the system's file picker).
- **Up next on Now Playing sits under the cover and the oscilloscope and folds away.** The arrow by its title
  folds the list up and opens it down again, and the player remembers which it was; the song's details get the
  rest of the width. On a phone it comes after the song.
- **The spectrum and oscilloscope windows open where you left them**, at the same size. A place that is no longer
  on any screen (a monitor unplugged) opens over the middle of the player as before.
- **Follow in the pattern view** sits right after Smooth / Rows / Pages, before Mixer and Export.
- **The archive search field keeps the text searched last** when you open another archive or go back, so the
  same search in the next archive is one Enter away; after a restart it holds the newest search.
- **A new search in several archives stays at the archive you were looking at** (HVSC, say) instead of going back
  to the top: its results come into view as soon as they are there (the next archive's, if it found nothing) and
  stay there while the archives above still answer, until you scroll yourself.
- **The player's settings in the mini player.** The sliders button is back in the mini player; its settings open in
  a small window of their own under the mini player (the mini player is too small for them).
- **Plugins on and off from the player's settings.** The bottom of the player's settings (the sliders button) has
  the master switch of the built-in plugins, with the ones that play.

### Changed

- **libopenmpt 0.8.11** (the library of OpenMPT 1.32.13.00): security fixes for malformed MO3, OXM, MED and MPTM
  files and the Echo plugins, better volume column portamento when seeking, and fixes for IT, XM, AMS, STK, UNIC
  and MDL files.

### Fixed

- **Radio streams that took 10–20 seconds to start** (and slow archive downloads) on networks where IPv6 is set
  up but goes nowhere. Each connection waited 5 s for IPv6 before trying IPv4, once more for every redirect of
  the stream; now all of a server's addresses are tried at once and the first to answer is used, as browsers do.
- **“Edit search places…” in the song menu** opened Settings on the tab used last (Account, Appearance…) and so
  never showed the search places. It now opens General at the search places, which light up for a moment; from
  the mini player it goes back to the full window first.
- **A search place that is not right says why.** A bubble under the field tells what is missing (a name,
  `https://`, or `{q}`, `{t}` or `{a}` in the address) instead of the row only turning red and being left out.

## 1.7.1 – 20 December 2026

### New

- **Plugin profiles for a song or a kind of player.** Settings → Plugins can save the whole plugin chain (which
  plugins are on, their order and settings) for the song that plays, or for every song of its kind: tracker
  modules, SID, AY, Atari ST, Atari 8-bit, GME, AdLib, TFMX, audio files or radio. A song's profile wins over its
  kind's, which wins over the global settings; changes go to the one that applies. VST3 plug-ins keep their own
  state and are switched on or off per profile.
- **Ratings in the archive lists.** A song that listeners have rated shows its score next to it: Remix64 for
  Amiga Remix and KWED, The Mod Archive and ZX-Art. A score is asked for only once its row is on screen, and kept
  for a few hours.
- **Plugins on and off from the mini player.** A right click on the mini player or the thin bar opens a menu of
  the system's own with the master switch of the built-in plugins (and the chain that plays), followed by the
  song's menu.

### Changed

- **The player bar on phones** has three rows: the position; the song with previous, play and next; and shuffle,
  subsongs, repeat, favourite, the player's settings and mute along the bottom. The song's title no longer gets
  squeezed away, and shuffle and repeat are back.

### Fixed

- **A song from an archive that kept failing to play.** When an archive answers with a web page instead of the
  file (Remix.Kwed.Org does so for a file it no longer has), the page was saved as the song and failed with
  “The format is not supported” every time the list came to it. Such an answer is now turned down with
  “The archive no longer has this file”, and a page saved by an earlier version is removed and the file
  downloaded again.
- **Songs played from an archive did not go on to the next one when the playlist was empty.**
- An error is no longer shown twice at the same time.

## 1.7.0 – 19 December 2026

### New

- **Mixer.** The pattern view of a module can turn into a mixing desk: a strip per channel with a fader, a level
  meter, a pan knob, mute and solo, under master knobs for volume, stereo width, tempo and pitch (in semitones).
  Drag, scroll or use the arrow keys; a double click resets a control. Works with the libopenmpt player; a knob
  the song's player cannot turn says so.
- **432 Hz tuning.** A new built-in plugin plays the whole song in another concert pitch at the same tempo:
  A = 432 Hz, 440 Hz (standard), 442 Hz (orchestra), 415 Hz (Baroque) or anything from 415 to 466 Hz. A phase
  vocoder that keeps the stereo image; at 440 Hz the sound passes unchanged.
- **Spectrum and oscilloscope in a window of their own.** The icon in the corner of the Analyzer's spectrum and
  oscilloscope opens the view in a separate window, with the same type and colours; the icon in that window brings
  it back. The window keeps moving with the player minimised, and a pin in its title bar keeps it on top of other
  windows (remembered for next time).
- **Search places with the title or the artist.** Besides `{q}` (artist and title), the address of a search place
  takes `{t}` (the title alone) and `{a}` (the artist alone), e.g. `https://amiga.abime.net/games/list/?artist={a}`.
  A place that needs the artist or the title is offered only for songs that have it.
- **Online playlist "SampL's favorites":** 125 modules, chip tunes and remixes, played from the archives.

### Changed

- **The archive search remembers your last 5 searches** and offers them under the search field (the system's own
  list kept every search ever made and grew past the window).
- **Pattern view:** the Glide scroll mode is gone (Smooth, Row and Page stay).

### Fixed

- **Android: music that ran too fast.** On some phones – typically after the sound moved to Bluetooth headphones
  or another output – modules and everything else played too fast and the pattern view lost the song. The app
  now compares its audio clock with real time while playing; when they disagree it reopens the sound output,
  and if that is not enough it restarts the audio and plays on from the same place.
- **A playlist of MP3s from the archives was very slow:** looking for covers read 6 MB of every file and froze
  the window for seconds. Only the tags are read now, and files arrive much faster in the desktop app.
- **The length of a constant-bitrate MP3** was worked out from its first megabyte only (0:26 for a 4-minute
  song). Saved songs are read again once.

## 1.6.1 – 16 December 2026

### New

- **BP SoundMon.** Brian Postma's SoundMon 1, 2 and 3 (`.bp`, `.bp2`, `.bp3` and the `bp.` / `bp3.` prefix from
  Modland and Aminet) play with their own player, ported from NostalgicPlayer, with the patterns, the order list,
  the VU meters and muting in the pattern view, and the Amiga filter.
- **Search the archives by year.** The search options have a Year field (2026, 1985-1990, This year) for the
  archives that know dates: Amiga Remix and KWED (the date a remix was published, now also in each result),
  ZXArt and ASMA. With a year the search text may stay empty.

### Changed

- **Now playing:** the song details fold away behind More (only the format line shows), and a radio song looks
  like the Radio screen's card: the station in a small label above the title, the artist on its own line.
- **Analyzer:** level, peak, tone and stereo width are one slim line above the graphs, hidden in a small window.
- **Radio:** the on-air dot is green, and the play button of a station also opens it.
- **Archive search from the song menu** goes to the archives ticked in the search options, and an archive that
  found nothing is left out of the results.
- **Plugins** that are switched off are taken apart and free their memory.

### Fixed

- **A module played with libxmp kept the previous module's time.**
- **Archive search with a dash:** "Double Dragon II - Atmosphere" finds "Atmosphere (Double Dragon II)" on Amiga
  Remix and KWED; results with every word come first.
- **The Mod Archive:** a search that finds nothing no longer shows random modules as results.

## 1.6.0 – 15 December 2026

### New

- **Plugins.** A new Plugins screen with 12 built-in audio effects between every player and the speakers: noise
  reduction, a parametric EQ (5 bands, draggable response curve), bass enhancer, exciter, tape saturation,
  bitcrusher, stereo enhancer, crossfeed, convolution (built-in speaker and room responses or an IR file of your
  own), reverb, compressor and a limiter. Each can be switched, reordered and reset; one switch turns them all off.
- **Your own VST3 plug-ins** join the chain in the desktop app (not in the Mac App Store version), each with its
  own window on macOS and Windows. They run in a separate process, so a plug-in that crashes does not stop the music.
- **Rating and reviews.** Now playing shows what listeners think of an archive song, with links to vote and write
  a review on the site: Remix64 for Remix.Kwed.Org and Amiga Remix (score, votes, all-time rank and the newest
  reviews), The Mod Archive (member and reviewer rating) and ZX-Art.
- **Right click on a song** – in the player bar, Now playing, the playlist, Up next and the Radio screen – copies
  its info (artist, title and the original composer), searches every archive at once for the title, the artist or
  remixes of the composer, or looks it up on YouTube, Google or DuckDuckGo. Add your own search places in
  Settings → General. A copy button sits next to the song on the Radio screen and in Now playing, and a short
  hint explains the menu the first time.
- **Precaching.** The next 3 songs of an online playlist download while a song plays, also with shuffle (the
  next songs are drawn ahead and Up next shows them), so skipping on does not wait for a download. A song played
  from an archive list fetches the next one as soon as it starts.
- **SLAY Radio:** C64 remixes, SID music and live shows, with the song now and the next one.

### Changed

- **A dropped radio stream keeps reconnecting** – after 1, 2, 4, 8 s, then every 15 s for up to 30 minutes, and at
  once when the network comes back – instead of giving up after a minute. A stalled connection (on a train, in a
  tunnel) is noticed too. Pause ends it.

### Fixed

- **Web version:** a song downloaded just before a save could be deleted before it played.

## 1.5.2 – 13 December 2026

### New

- **Thin bar.** A third window mode next to the full window and the mini player: one row with the song, play,
  previous / next, the position and the level (Ctrl/Cmd+Shift+M).
- **The mini player shows the music.** A spectrum or oscilloscope next to the song, in the type and colours chosen
  in the Analyzer, with a button in its corner to switch between them (Settings → Appearance turns it off); a VU
  meter; previous / next subsong buttons, also in the thin bar. A song title longer than its room slides slowly
  to its end and back.
- **Window sizes are kept.** The full window, the mini player and the thin bar each keep the size you gave them,
  when switching between them and after a restart.
- **Colours of the spectrum from a list.** A click on the colour profile in the Analyzer opens all profiles with
  their gradients. The last one, Custom, has an editor: the direction, the points of the gradient (a click on its
  axis adds one, a point is dragged along it) and their colours, and the colour of the peak markers.
- **Radio stations play from the list.** Each station has its own play / pause button.
- **Resizable columns.** The station and archive lists and the samples in the pattern view are as wide as you
  drag them (a double click returns to the automatic width).
- **Solo a channel** in the pattern view with a right click on its header; another right click brings all back.

### Fixed

- **Confirmations ask again in the desktop app.** Clearing the playlist, deleting or overwriting a saved playlist,
  discarding changes, clearing the statistics or signing out of Google happened at once, without the question.
- **Nectarine plays again:** its default stream moved to a relay with a valid certificate.

## 1.5.1 – 12 December 2026

### Fixed

- **The radio no longer jumps to the playlist.** When a station's stream dropped – which happens on a phone
  moving between Wi-Fi and mobile data – the next song of the playlist started. The station now connects again
  by itself; if it cannot within a minute, it stops with a message.

## 1.5.0 – 12 December 2026

### New

- **Stems by instrument.** Export ▾ → Output: Mix, By channel or By instrument. By instrument saves every
  instrument of a MOD, XM, IT or S3M module on its own – in each channel it plays in and in all of them
  together – plus the whole song, rendered by the player you chose for the format (libopenmpt, libxmp, MikMod or
  pt2-clone), so the files sound as the song does and add up to it. On the desktop they go into a new folder, on
  the web into one ZIP; the original module and one module per instrument can come along. The Export button
  cancels an export of many files.
- **Songs from the archives without filling the playlist.** A left click plays a song, a right click adds it to
  the playlist (a hint explains both the first time). When the song ends, the next one of the same list follows,
  downloaded ahead so it starts at once; Settings turn that off.
- **Statistics.** A new page with the songs you play most, filtered by source (archive, local files, streams)
  and type, a graph of the plays over the last 12 hours, 24 hours, 7 days, 30 days or 3 months (which can be
  hidden), and the whole play history by day and time, which can be cleared. A click plays a song without adding
  it to the playlist. A song counts once it has played 30 seconds.
- **Instrument detection (experimental),** in Settings: the instruments of an MP3 or WAV as numbered sources in
  the pattern view, learned on this device while the song plays.

### Changed

- **Shuffle plays every song once** before any comes again; with Repeat off it stops when the whole list has
  played.

### Fixed

- **The playlist keeps its place** when a song starts and when you come back from another page.
- **The Amiga Remix archive lists everything again** after a search (the site kept the search for the listing).
- **MikMod starts a song cleanly** instead of with the state the song had at its end, and a song it would loop
  for ever no longer makes an export run out of memory.
- **Exporting an S3M by channel with libopenmpt** keeps the song's timing.

## 1.4.4 – 11 December 2026

### New

- **Three new archives.** ZXArt (ZX Spectrum music: charts, composers, search by title or composer), ASMA (Atari
  8-bit SAP music) and The OPL Archive (AdLib).
- **AY view on the Patterns screen** for AY-3-8910 / YM2149 music: oscilloscopes of the output and of channels A,
  B and C (click one to mute it) and the registers of every chip – two with TurboSound.
- **More ZX Spectrum formats.** PSG and VTX register dumps, and Fuxoft's FXM songs (Zub, Red Dawn, Commando…)
  with their exact length. ZXArt plays them from the original files.
- **Export to WAV, FLAC, MP3, Opus, AAC, Ogg Vorbis, ALAC and AIFF.** The Export button on the Patterns screen
  offers every format with its own settings (bit depth, compression, bitrate or quality, sample rate), which are
  remembered.
- **Colour profiles for the spectrum.** Next to the spectrum's type, Colours picks one of 16 profiles (Rainbow,
  Fire, Ocean, Neon, VU meter, Synthwave, Phosphor…); each type keeps its own, and "Original" looks as before.
- **Spectrum speed** in Settings → Appearance: Slow, Normal, Fast or Instant.
- **Interface in Swedish, Norwegian (bokmål) and Danish.**

### Fixed

- **No more dropouts while the Patterns screen shows the patterns** of a module.
- **MP3 no longer stutters in the desktop app.**
- **Spectrum bars and peaks fall at the intended speed**: they fell at half of it.
- **AdLib music in VGM and VGZ files** plays with AdPlug.

## 1.4.3 – 11 December 2026

### New

- **Songs straight from ZIP and LHA archives.** Add a .zip, .lha or .lzh file (pick it, add its folder or drop
  it on the window) and the music inside it joins the playlist where the archive was – on the desktop, on the
  web and on Android. An archive is unpacked once and kept in the app's data.
- **Drag songs to reorder the playlist – also on touch screens.** With the mouse, grab a song and move it; on a
  phone or tablet, hold a song for a moment and then move it (a quick swipe still scrolls). A line shows where it
  lands, at the very end of the list too, and the list scrolls by itself near its edges. Selected songs move
  together. Alt+↑ / Alt+↓ moves the selected songs one place up or down.

### Fixed

- **Shift-click selects songs without highlighting text.** Picking a range of songs no longer marks the text of
  the rows as if for copying.
- **Dragging songs in the desktop app** works again on Windows, where it clashed with dropping files on the
  window.
- **Names of Hippel songs on the web and on Android**: they showed an internal file reference instead of the
  song's name; AdLib formats recognised by their file name now also play there.

## 1.4.2 – 10 December 2026

### New

- **Three new players.** [libtfmxaudiodecoder](https://github.com/mschwendt/libtfmxaudiodecoder) plays Jochen
  Hippel's TFMX (also COSO and 7 voices), Future Composer, MCMD and Chris Hülsbeck's TFMX (from the archives
  the sample file of an `mdat.` song is downloaded with it);
  [ASAP](https://asap.sourceforge.net/) plays Atari 8-bit music, SAP files with digitized sound ("type D")
  included, plus CMC, RMT, TMC, MPT and the rest; ZX Spectrum Pro Tracker 3 / Vortex Tracker II modules (also
  TurboSound) play with Volutar's pt3player on the Ayumi AY/YM emulator. ProRunner modules play with libxmp.
- **Settings for every player.** The panel next to the ♥ now also has the options of the chip players:
  Game Music Emu – surround echo, tempo, accurate emulation; ASAP – end after silence; TFMX – stereo separation
  and the Amiga filter; PT3 – AY or YM chip, channel layout and chip clock; HivelyTracker – stereo separation;
  StSound – low-pass filter; psgplay – how the three channels are mixed; AdPlug – Nuked, DOSBox or Ken
  Silverman's OPL emulator; and a stereo width for the players that need one. Changes apply while the song
  plays; the defaults sound as before.
- **Amiga file names from your own disk.** Songs named the Amiga way ("XM.song", "MED.title", "OSS.track",
  "ok.jimi") are found when you add files or folders, not only in the archives. More names of known formats are
  understood too: .mmd0–.mmd3, OSS./OCSS./med6./med8. (OctaMED), ok. (Oktalyzer), .fst (MOD), .thx (AHX),
  XPK-packed modules, DigiBooster 1 (.digi), Symphonie (.symmod) and MadTracker 2 (.mt2).
- **CZ tunes**, a new archive: modules from the Czech scene on sampl.cz, by artist, with search.
- **Online playlists moved to Playlist.** The playlist picker has two groups, "My playlists" and "Online
  playlists" (🌐); a chip next to it says Local or Online, and an online list shows where it comes from and when
  it was updated. Opening one always fetches its current version (offline: the last copy); saving it makes a
  local copy. New online playlist: **Guru diskmag music**.

## 1.4.1 – 8 December 2026

### Fixed

- **Nothing played any more after some archives.** A file with a "%" in its name (for example in melcom's
  chiptune archive on Scene.org) broke the playlist, and with it every song started afterwards. Such names
  are fine now, and one odd entry can no longer stop the whole list.
- **Archive downloads can be stopped.** Playing something else, clicking another file or clicking the same
  file again cancels a download (and unpacking) that is still running; a finished archive no longer takes
  over playback. Big archives are downloaded by the app itself straight to disk, so the window does not
  freeze while they come in.
- **Long playlists stay smooth**: adding thousands of songs (a big archive) no longer freezes the window
  while their details are read.
- **Linux: playlists, settings and archive downloads are saved again.** The app's data folder
  (`~/.config/ModMelo`) is inside a hidden folder, which the app was not allowed to write to, so songs
  from the archives could not be downloaded and played and nothing was remembered. The app now also learns
  the system from its own side instead of from the web view, which on Linux may claim to be a Mac.
- **Linux packages**: the .deb no longer refers to the old "Sampl Music Player" package.

## 1.4.0 – 7 December 2026

### New

- **Choose the player for each module format.** The new button next to the ♥ in the player bar opens a panel
  with the players for the format that is playing (for .MOD: libopenmpt, ProTracker 2.3D, libxmp and MikMod;
  XM, S3M, IT and others: libopenmpt, libxmp and MikMod) and, below it, the main settings of the chosen one.
  Changes apply at once and the song goes on from the same spot. The choice per format and the settings are
  remembered and synced; a file the chosen player cannot open plays with libopenmpt.
- **Two new module players:** [libxmp](https://github.com/libxmp/libxmp) 4.7.4 (Extended Module Player, with its
  Amiga A500 Paula mixer) and [libmikmod](https://github.com/sezero/mikmod) 3.3.16 (the classic MikMod with
  reverb and surround). Pattern view, channel muting and Export WAV work with both.
- **Player settings:** libopenmpt – resampling (Amiga automatic/A500/A1200/unfiltered, none, linear, cubic,
  sinc) and volume ramping; ProTracker 2.3D – Amiga model, LED filter (as the song sets it, always off or on)
  and VBlank timing; libxmp – interpolation, Paula mixer, replay quirks (ProTracker, NoiseTracker, FT2, ST3, IT…)
  and VBlank timing; MikMod – interpolation, high-quality mixer, reverb, surround and low-pass filter.
  Stereo separation is shared by all of them.
- **Three emulators for C64 SID music** in the same panel: reSIDfp (as before), the classic **reSID 1.0**
  from VICE (new) and the light **SIDLite**. Settings: SID model and C64 clock (as the tune says, or forced
  6581/8580 and PAL/NTSC), filter, reSIDfp's 6581/8580 filter curves, 6581 filter range and combined waveforms,
  reSID's 6581 filter bias, digi boost and high-quality resampling. Filter settings change at once; the others
  restart the emulation and come back to the same spot and subsong.
- **SID view.** While C64 music plays, the Patterns screen shows the SID instead of patterns, in the look of
  the pattern view: oscilloscopes on top (the output and each voice – its waveform at its pulse width, as loud
  as its envelope; click a voice to mute it), below them the tune's data (load/init/play address, chips,
  compatibility, clock, sizes) and the registers of every SID chip as the music writes them: note, frequency,
  pulse width, ADSR, waveform, control bits (test/ring/sync/gate) and the filter (mode, cutoff, resonance,
  voices, volume); *Samples* switches the chip's digis on and off. It follows what is heard, 10 ms at a time.

## 1.3.2 – 7 December 2026

### Fixed

- **Windows: the window could stay invisible and impossible to close.** Windows reports a minimized window
  at −32000,−32000 with a size of 0×0; when the app was closed minimized (for example by the installer
  of an update), that was saved and the next start restored an invisible sliver of a window. Such sizes are
  no longer saved, a saved state like that is ignored (the window opens centred at its default size), and
  the window is shown even if the page does not get to it.
- **The close button closes the window** (also *Close window* on the Windows taskbar), on Windows, macOS and
  Linux: since 1.1.0 the window was missing the permission to close itself after saving its size and place.
  Closing also no longer waits for the page if it does not answer.

## 1.3.1 – 6 December 2026

### Fixed

- **Archives keep their place.** Playing a song from a long list no longer jumps back to the top; each
  folder remembers where it was scrolled, also after *Back*, the breadcrumb or a visit to another screen.
  Large folders (thousands of files) also react faster, as only the clicked row is redrawn.

## 1.3.0 – 6 December 2026

### New

- **Online playlists.** *Archives → ModMelo playlists* lists curated playlists from
  [sampl.cz/modmelo/playlist](https://sampl.cz/modmelo/playlist/); the first one is **Nectarine: Most voted**
  (39 of the 100 most voted songs on Nectarine Demoscene Radio, played from Modland, HVSC and Scene.org).
  *Open as playlist* loads it at once as a saved playlist; each song downloads when it plays and the
  next one is fetched ahead, so playback goes on without waiting.
- **ProTracker 2.3D for .MOD files.** *Settings → Player for .MOD files* switches ProTracker MODs from
  libopenmpt to [pt2-clone](https://github.com/8bitbubsy/pt2-clone) by 8bitbubsy: the original ProTracker 2.3D
  replay with Amiga 1200 Paula sound. The choice is remembered (and synced); changing it while a MOD plays
  continues from the same spot. Pattern view, channel muting and Export WAV work with it; other formats and
  MODs with more than 4 channels keep playing with libopenmpt.

### Fixed

- **macOS: the window buttons are back** (close, minimise, zoom) after the mini player was made big by
  dragging its edge instead of using the mini button.
- **Archive search options:** the checkboxes had grown huge and pushed the archive names out of view.
- **Android: no crash** when the player notification updates in the background (from 1.2.1).

## 1.2.1 – 6 December 2026

Android only; the desktop apps stay at 1.2.0.

### Fixed

- **Android: the app no longer closes while playing in the background.** When an internet radio
  changed songs (or playback paused for a moment) with the app in the background, Android refused
  to keep the player notification in the foreground and closed ModMelo.

## 1.2.0 – 5 December 2026

### New

- **Favorites.** A heart in the player bar (or the **L** key) marks the track that is playing; it glows
  red for favorites. All favorites are in the new **♥ Favorites** entry of the playlist picker.
- **Google sync (desktop, optional).** Sign in with a Google account in *Settings → Account* to keep
  favorites, saved playlists and settings the same on every computer, and to get them back after
  reinstalling. The data stays in ModMelo's own hidden folder on your Google Drive; ModMelo cannot see
  your other files. See [PRIVACY.md](PRIVACY.md).
- **Search several archives at once.** The filter button next to the archive search lets you tick
  the archives to search; results come in one list, grouped by archive.
- **Search by composer only.** Finds the music an artist wrote – their own folders and credits on
  Modarchive, Modland, HVSC, Scene.org and Aminet, and on Amiga Remix and KWED remixes *of* their
  tunes – and leaves out the remixes the artist made of other people's music.
- **Export WAV from the pattern view.** Renders the playing tracker module to a 48 kHz, 16-bit WAV
  without the channels you muted, so you can save single instruments or stems. Playback continues
  while it renders.
- **All tags on the Now Playing screen.** Every tag of the file: all ID3v2 frames (comments, lyrics,
  ratings, pictures), ID3v1, APEv2, Vorbis comments, MP4 atoms and RIFF INFO, plus the file's format
  details.
- **Live pattern view for ordinary audio (experimental).** While an MP3, FLAC or radio stream plays,
  the pattern view writes tracker-style rows from the music: melody and bass notes per channel and
  drum hits, with 4, 8, 16 or 32 channels.

### Improved

- **Analyzer for internet radio on macOS and Linux.** Spectrum, oscilloscope and meters now follow
  MP3 and AAC radio streams too (before, they stayed empty there). Other stream formats show a hint.
- **Radio PARALAX** shows the song that is playing and how long it has been playing, instead of an
  endless "Loading…". Radios that tell nothing about their songs now say so.
- All new texts in the 10 interface languages.

### Fixed

- Links did not open in the desktop app (website and support links, and Google sign-in).
- Radio info could not be loaded from servers on a non-standard port.

### Other

- ModMelo is open source under the GPL-2.0-or-later licence:
  <https://github.com/martinhenes/ModMelo>
