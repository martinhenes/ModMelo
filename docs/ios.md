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

## App Store

The app is the iOS platform of the App Store Connect record with the bundle id `cz.sampl.modmelo`
(team T2J4GC64UQ). Archive and upload:

```bash
cd ios/App && xcodebuild -project App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' -archivePath build/ModMelo.xcarchive -allowProvisioningUpdates archive
```

then upload the archive from Xcode's Organizer, or with `xcodebuild -exportArchive` and an export
options plist with `method` app-store-connect and `destination` upload. Raise
`CURRENT_PROJECT_VERSION` for each upload. Screenshots: 6.9" iPhone (1320 × 2868), e.g. from the
iPhone 18 Pro Max simulator with `xcrun simctl io <device> screenshot`.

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

- **Web Audio in the background.** In the iOS 27.2 simulator WebKit interrupted the AudioContext as
  soon as the app left the screen, so modules and chip music (the engines play through AudioWorklets)
  went quiet; radio played on. Since then the page sets `navigator.audioSession.type = 'playback'`
  (android-api.js), which on an iPhone made Web Audio play with the silent switch on; whether it also
  plays on in the background there is not checked yet.
- The app does not activate the AVAudioSession itself: WebKit does when the page plays. An activation
  of its own interrupted WebKit's sound on an iPhone (it stopped after half a second).
- Capacitor serves the app's own files of media types (mp3, m4a, wav…) with a response without an
  HTTP status; fetch() reports status 0. android-api.js turns those into a 200.
- iPhone only (TARGETED_DEVICE_FAMILY 1): the layout on an iPad is not checked yet.
- The file type tile (`tile:` covers) is not drawn for the lock screen; songs without a cover show none.
