# iOS (iPhone, iPad)

The iOS app is the phone build of the Android app: the same web bundle (`mobile/www`, made by
`scripts/build-android.mjs`) in Capacitor's WKWebView, with `window.api` from
`src/mobile/android-api.js`. Its native side is `ios/App/App/SamplPlugin.swift` (the same "Sampl"
methods as `SamplPlugin.java`) and `ios/App/App/StreamProxy.swift`.

## Build

```bash
npm run ios:sync      # web bundle + cap sync ios
npm run ios:open      # opens ios/App/App.xcodeproj in Xcode
```

In Xcode pick a team under Signing & Capabilities (target App) for a real device; the simulator
needs none. From the command line:

```bash
cd ios/App && xcodebuild -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=iPhone 17' build
```

The version is `MARKETING_VERSION` in `ios/App/App.xcodeproj/project.pbxproj` (and the User-Agent
`ModMelo/X.Y.Z (iOS)` in `android-api.js`); raise `CURRENT_PROJECT_VERSION` for each App Store upload.

## How it differs from Android

| | Android | iOS |
| --- | --- | --- |
| Picked files | content:// grants; small songs copied | bookmarks of the files and folders (opened again at start); small songs copied into Library/ModMelo/picked |
| Archive cache | cacheDir/archive-cache | Library/Caches/archive-cache |
| Offline playlists | filesDir/offline | Library/ModMelo/offline |
| Lock screen | PlaybackService (MediaSession) | MPNowPlayingInfoCenter + MPRemoteCommandCenter |
| Calls | audio mode → "call" / "callend" | AVAudioSession interruptions → "call" / "callend"; headphones out → "pause" |
| Updates | own updater / Google Play | App Store (`update.kind` = store) |
| Car | Android Auto | none (CarPlay needs Apple's entitlement) |

iOS gives the app a new folder (`…/Containers/Data/Application/<UUID>/`) with each install and update;
`loadState` moves the saved `file://` paths of the app's own files to the current one.

"On My iPhone → ModMelo" in Files is the app's Documents folder (UIFileSharingEnabled), a place to
copy music to from a computer.

## Known limits

- **Web Audio stops in the background.** WebKit interrupts an AudioContext when the app leaves the
  screen, so modules and chip music (libopenmpt and the other engines play through AudioWorklets)
  go quiet on the home screen or the lock screen. Radio and MP3/FLAC/OGG files play on (an `<audio>`
  element, UIBackgroundModes audio). Checked in the iOS 27.2 simulator.
- The file type tile (`tile:` covers) is not drawn for the lock screen; songs without a cover show none.
