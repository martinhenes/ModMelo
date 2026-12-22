# App Store listing (Mac App Store)

Texts and answers for App Store Connect → ModMelo → macOS App 1.5.2. Field limits in brackets.
See [mac-app-store.md](mac-app-store.md) for the build and upload.

## Filling in App Store Connect, in order

1. **Distribution → macOS App 1.5.2** (left): Screenshots (drag the 4 files from
   `marketing/screenshots/mac-app-store/`), Promotional Text, Description, Keywords, Support URL,
   Marketing URL, What's New, Copyright; below, **Build** → + → the uploaded build (it shows once
   processed, 10–30 min after the upload); **App Review Information**: contact and Notes. Save.
2. Next to *English (U.S.)* at the top: add **Czech** and fill in its texts (screenshots carry over).
3. **App Information**: Subtitle, categories, Content Rights, Age Rating. Save.
4. **Pricing and Availability**: Free; Availability → all countries except China mainland. Save.
5. **App Privacy**: Privacy Policy URL, then *Get Started* → *No, we do not collect data*. Publish.
6. **Before Add for Review**: publish the Google sign-in app (Google Cloud Console → Google Auth
   Platform → Audience → Publish app; see [next-steps.md](next-steps.md)), otherwise the reviewer
   cannot try the optional sync.
7. **Add for Review** → **Submit**. Review usually takes 1–3 days; questions come in App Store
   Connect → Messages (and by email).

## App Information

| Field | Value |
|---|---|
| Name [30] | `ModMelo` |
| Subtitle [30] | `Tracker, chiptune & demo radio` |
| Primary category | Music |
| Secondary category | Entertainment |
| Content Rights | *Contains third-party content*: yes. See the review notes. |
| Age Rating | every question *None* / *No* → 4+ (it plays music; no web browsing, no user-generated content) |

## Pricing and Availability

- Price: **Free** (USD 0).
- Availability: all countries **except China mainland** (it would need the security assessment and the AIGC
  declaration shown in App Store Connect; neither is worth it for a free player).

## Version 1.5.2: English (U.S.)

**Promotional text** [170]

```
Space Debris, Commando, Turrican and the demoscene radios in one player – with a live tracker pattern view, a spectrum analyzer and the big online module archives.
```

**Description** [4000]

```
ModMelo plays the music of the Amiga, C64, Atari, DOS and console era – and your MP3 and FLAC files – in one modern, native Mac app.

TRACKER MODULES
MOD, XM, S3M, IT, MPTM, MED, OKT, 669 and 20 more formats, played by libopenmpt, libxmp, MikMod or the ProTracker 2.3D replay with Amiga filters. The pattern view shows the song as a tracker does: the running pattern, the order list, a VU meter for every channel and the samples. Mute or solo channels, jump anywhere, and export the song – or every instrument on its own – to WAV, FLAC, MP3, Ogg, Opus, AAC, ALAC or AIFF.

CHIPTUNES
Commodore 64 SID (reSIDfp, reSID or SIDLite), NES, Game Boy, SNES, Mega Drive, PC Engine, MSX, ZX Spectrum AY, Atari 8-bit and ST, AdLib / OPL2 / OPL3 (over 50 formats) and VGM, with subsongs. More than 100 file types, played by the original players compiled for the Mac, so the music sounds as its composer heard it.

ONLINE ARCHIVES
Browse, search and play The Mod Archive, Modland, Aminet, scene.org, HVSC, Amiga Remix and Remix.Kwed.org right in the app. A click plays a song, a right click adds it to the playlist.

DEMOSCENE AND GAME MUSIC RADIO
SceneSat, Nectarine, CVGM, Arcade Radio, Rainwave, RPGamers, Radio PARALAX and more, each with what is playing now, the history and what comes next.

VISUALIZER
Level, peak, tone and stereo width; 7 spectrum types, 7 oscilloscopes and 17 colour profiles – or your own gradient. Show only the panels you want.

MINI PLAYER AND THIN BAR
Keep the music on screen in a small window with a spectrum, or in a one-line bar.

ALSO
Playlists, favourites, statistics of what you play, media keys and Control Center, 13 languages, and an optional sync of favourites, playlists and settings through your own Google Drive.

Free, no ads, no tracking.
```

**Keywords** [100]

```
mod,xm,s3m,it,tracker,chiptune,sid,c64,amiga,demoscene,module,adlib,nsf,vgm,spc,retro,radio,8bit
```

**What's New in This Version** [4000]

```
First release in the Mac App Store.
• A thin bar: one row with the song and the controls.
• The mini player shows a spectrum or oscilloscope, a VU meter and subsong buttons.
• The window sizes of the full window, the mini player and the thin bar are kept.
• Spectrum colours from a list, and your own gradient.
• Radio stations play straight from the list; solo a channel with a right click in the pattern view.
```

| Field | Value |
|---|---|
| Support URL | `https://sampl.cz/modmelo/` |
| Marketing URL | `https://sampl.cz/modmelo/` |
| Privacy Policy URL | `https://github.com/martinhenes/ModMelo/blob/main/PRIVACY.md` |
| Copyright | `2026 Martin Henes` |

## Version 1.5.2: Czech (add the language in the menu next to *English (U.S.)*)

**Podtitul** [30]: `Moduly, chiptuny a demo rádia`

**Propagační text** [170]

```
Space Debris, Commando, Turrican a demoscénická rádia v jednom přehrávači – s živým pattern view trackeru, spektrálním analyzérem a velkými online archivy modulů.
```

**Popis** [4000]

```
ModMelo přehrává hudbu z éry Amigy, C64, Atari, DOSu a konzolí – i vaše MP3 a FLAC – v jedné moderní aplikaci pro Mac.

TRACKEROVÉ MODULY
MOD, XM, S3M, IT, MPTM, MED, OKT, 669 a dalších 20 formátů přes libopenmpt, libxmp, MikMod nebo přehrávač ProTracker 2.3D s filtry Amigy. Pattern view ukazuje skladbu jako tracker: běžící pattern, seznam pozic, VU metr každého kanálu a samply. Kanály jde ztlumit nebo nechat hrát samotné, skočit kamkoli a skladbu – nebo každý nástroj zvlášť – vyexportovat do WAV, FLAC, MP3, Ogg, Opus, AAC, ALAC nebo AIFF.

CHIPTUNY
Commodore 64 SID (reSIDfp, reSID nebo SIDLite), NES, Game Boy, SNES, Mega Drive, PC Engine, MSX, ZX Spectrum AY, Atari 8bit a ST, AdLib / OPL2 / OPL3 (přes 50 formátů) a VGM, včetně subsongů. Přes 100 typů souborů přehrávají původní přehrávače přeložené pro Mac, takže hudba zní tak, jak ji autor slyšel.

ONLINE ARCHIVY
The Mod Archive, Modland, Aminet, scene.org, HVSC, Amiga Remix a Remix.Kwed.org: procházení, hledání a přehrávání přímo v aplikaci. Kliknutí skladbu pustí, pravé tlačítko ji přidá do playlistu.

DEMOSCÉNICKÁ A HERNÍ RÁDIA
SceneSat, Nectarine, CVGM, Arcade Radio, Rainwave, RPGamers, Radio PARALAX a další – s tím, co právě hraje, historií a tím, co přijde dál.

VIZUALIZACE
Úroveň, špička, tón a šířka sterea; 7 typů spektra, 7 osciloskopů a 17 barevných profilů – nebo vlastní přechod. Zobrazíte jen panely, které chcete.

MINI PŘEHRÁVAČ A TENKÁ LIŠTA
Hudba na očích v malém okně se spektrem, nebo v liště na jeden řádek.

A DÁLE
Playlisty, oblíbené, statistiky přehrávání, multimediální klávesy a Ovládací centrum, 13 jazyků a volitelná synchronizace oblíbených, playlistů a nastavení přes váš vlastní Google Disk.

Zdarma, bez reklam, bez sledování.
```

**Klíčová slova** [100]

```
mod,xm,s3m,it,tracker,chiptune,sid,c64,amiga,demoscéna,modul,adlib,nsf,vgm,retro,rádio,8bit,hudba
```

**Co je nového** [4000]

```
První vydání v Mac App Store.
• Tenká lišta: jeden řádek se skladbou a ovládáním.
• Mini přehrávač ukazuje spektrum nebo osciloskop, VU metr a tlačítka subsongů.
• Velikost plného okna, mini přehrávače i lišty se pamatuje.
• Barvy spektra ze seznamu a vlastní přechod.
• Rádia hrají rovnou ze seznamu; pravým tlačítkem v pattern view hraje jen jeden kanál.
```

## App Privacy

**Data Not Collected.** The developer receives no data: ModMelo has no servers, no analytics and no ads.
Optional Google sign-in stores the user's favourites, playlists and settings in the app's own hidden
folder of *the user's own* Google Drive, read only by the user's copies of the app (like iCloud data,
it is not collected by the developer). Name and email are fetched only to show the signed-in account
and stay on the Mac.

## App Review Information

- Sign-in required: **No** (Google sign-in is optional and only syncs settings).
- Contact: the account holder's name, phone and email.

**Notes** [4000]

```
ModMelo is a free music player for tracker modules, chiptunes and ordinary audio files.

To try it without own files:
1. Archives (sidebar) → The Mod Archive → Most downloaded: a click plays a song; the Patterns view shows it as a tracker.
2. Radio (sidebar) → SceneSat or CVGM → Listen.
3. Visualizer (sidebar) shows the spectrum of what plays. The button at the top right of the window switches to the mini player.

Third-party content: the app hosts no music. It plays the user's own files, and the public, free, non-commercial archives (The Mod Archive, Modland, Aminet, scene.org, the High Voltage SID Collection, Amiga Remix, Remix.Kwed.Org) and the stations' own public streams, through the same public web addresses their websites use. Songs are downloaded only when the user plays them, into the app's own cache.

Google sign-in (Settings → Account) is optional: it only syncs the user's favourites, playlists and settings through the app's hidden folder on the user's own Google Drive (scope drive.appdata). The app has no account of its own.

Local music: in the sandbox the app reads only the files and folders the user picks or drops; it keeps access to them with security-scoped bookmarks.
```

## Screenshots

2880 × 1800 (16:10), up to 10, in `marketing/screenshots/mac-app-store/`. The first three show in search results.
