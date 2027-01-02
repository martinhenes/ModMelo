# Updates

Every build of ModMelo looks for a new version on its own: 15 seconds after it starts, then every 6 hours,
and from Settings → About → Check for updates. Settings → About also has the switch for automatic updates
(on by default) and the link to the changelog.

| Build | Finds a new version in | What happens |
| --- | --- | --- |
| macOS (dmg) | `downloads/latest.json` | downloads and installs it right away; the new version runs after Restart or the next start |
| Windows (installer) | `downloads/latest.json` | downloads it; the installer runs on Restart or when ModMelo quits |
| Linux AppImage | `downloads/latest.json` | downloads and replaces the AppImage; runs after Restart or the next start |
| Linux .deb | `downloads/latest.json` | downloads it; installs on Restart (asks for the password through pkexec) |
| Windows portable, other Linux builds | `downloads/latest.json` | only says that a new version is out (Download opens sampl.cz) |
| Android (APK) | `downloads/latest.json` | downloads and checks it; installs once nothing plays and the app is in the background, or on Install |
| Web player | its own `version.json` | loads the page again once nothing plays and the tab is hidden, or on Load again |
| Mac App Store | – | no checks: the store updates it |

Code: `updater` in src/renderer/renderer.js (when), `api.update` in src/tauri/tauri-api.js with
src-tauri/src/update.rs (tauri-plugin-updater), src/mobile/android-api.js with
android/app/src/main/java/cz/sampl/modmelo/Updater.java, and src/web/web-api.js.

## Signatures

The desktop apps install only packages signed by the update key: the private key is
`scripts/updater.key` (not in git, no password), the public key is in src-tauri/tauri.conf.json
(`plugins.updater.pubkey`). **Keep a backup of scripts/updater.key outside this computer.** Without it no
new version can reach the installed apps by themselves; a new key would need a release that everyone
installs by hand. Each signature also names the version it was signed for (`requireSignedVersion`), so an
old package cannot be offered as a new version.

Android checks the APK against the SHA-256 in latest.json, that it is ModMelo, newer, and signed with the
same certificate as the installed app (android/keystore.properties); Android itself refuses anything else.
From Android 12 ModMelo updates itself without asking, once it is the app's installer: the first update of a
copy installed from a browser shows Android's "Update this app?" (and, the very first time, the switch
"Allow from this source").

## In a release

The CI makes `ModMelo-X.Y.Z-arm64.app.tar.gz` and `ModMelo-X.Y.Z-x64.app.tar.gz` (the app for the updater)
beside the dmg. With all release files and the APK in one folder:

```bash
node scripts/make-update.mjs <folder>
```

signs the packages (`*.sig`) and writes `latest.json` with the notes from the version's CHANGELOG section.
Upload the packages and .sig files with the others, **latest.json last** (only once every file it names is
on the server), and the web player with its version.json.

## Release candidates

Testers get `X.Y.Z-rc.1`, `-rc.2` … before every release. All builds order versions as semver does
(src/shared/version.js, `newer` in src-tauri/src/update.rs), so a release candidate is offered the final
X.Y.Z. On Android the versionCode must go up with every candidate and once more for the final release:
Android refuses the same number. A candidate never goes into the public latest.json.

Who wants them gets candidates as updates: seven clicks on the version in Settings → About show the switch
"Update to the latest release candidate (may be unstable)" (setting `updateRc`, off by default, not synced;
macOS, the Windows installer, AppImage, .deb and the APK). ModMelo then reads `downloads/rc.json` beside
latest.json and offers the newer version of the two, so the final release follows by itself and an old
rc.json does no harm. Switching it off forgets a candidate that is downloaded but not installed; an
installed one stays until a newer release. `make-update.mjs` writes rc.json instead of latest.json for a
version with `-rc.N`: upload it last, like latest.json.

## Testing

A debug build ignores updates unless `MODMELO_UPDATE_URL` points at a manifest (http is allowed there):

```bash
node scripts/make-update.mjs <folder> --version 9.9.9 --base http://127.0.0.1:8799/
```

then serve the folder on port 8799 and start the app bundle from `npx tauri build --debug --bundles app`
with `MODMELO_UPDATE_URL=http://127.0.0.1:8799/latest.json`. On Android, `adb reverse tcp:8799 tcp:8799`
and `localStorage.setItem('modmelo.updateUrl', 'http://127.0.0.1:8799/latest.json')` in the WebView; a test
APK needs a higher versionCode and the release keystore.
