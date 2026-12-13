# Mac App Store release

Plan for publishing ModMelo (macOS, Tauri) in the Mac App Store. Developer account: Apple
Developer Program, **individual** (the seller shown in the store is the account holder's name).
Bundle ID stays `cz.sampl.modmelo`. Started 2026-12-13.

Who does what: **[you]** steps need the Apple account (developer.apple.com, App Store Connect,
Xcode signed in); **[code]** steps are changes in this repository.

## 1. Account and signing [you]

- [ ] developer.apple.com → Certificates, IDs & Profiles → **Identifiers**: register the App ID
      `cz.sampl.modmelo` (platform macOS, no extra capabilities needed).
- [ ] Xcode → Settings → Accounts → (Apple ID) → Manage Certificates → **+**:
      *Apple Distribution* and *Mac Installer Distribution*. Both land in the login keychain.
- [ ] Profiles → **+** → *Mac App Store Connect* → App ID `cz.sampl.modmelo` → the Apple
      Distribution certificate → download `ModMelo_MAS.provisionprofile`
      (kept outside the repository; its path goes to the build, step 3).
- [ ] App Store Connect → Apps → **+ New App**: platform macOS, name *ModMelo* (must be free in
      the store), primary language, bundle ID `cz.sampl.modmelo`, SKU e.g. `modmelo-mac`.

## 2. Sandbox [code]

The Mac App Store only takes sandboxed apps. What that changes for ModMelo:

| Area | Today | In the sandbox |
|---|---|---|
| Files and folders added by the user (dialog, drag and drop) | read by path (`read_file_bytes`, `scan_files`, `list_dir`) | readable only in the session they were picked in; to work after a restart each needs a **security-scoped bookmark** (new Rust commands to make and resolve them; stored with the playlist entries and folders) |
| App data (playlists, settings, cache) | `~/Library/Application Support/ModMelo` | moves to the app's container automatically; data of the website version is not seen (offer an import from a picked folder) |
| Downloads (archive files, stems export) | written to a path | only to a place picked in a save dialog, or `~/Downloads` with its entitlement |
| Local server on 127.0.0.1 (radio proxy, local files for the analyzer, Google sign-in callback) | works | needs `network.server` (allowed in the store) |
| Single instance, window state, opener (links in the browser) | works | works |

- [x] `src-tauri/mas/entitlements.plist`: `app-sandbox`, `network.client`, `network.server`,
      `files.user-selected.read-write`, `files.bookmarks.app-scope`. (Downloads all go to the
      app's own data folder, exports to places picked in a dialog: no Downloads entitlement.)
- [x] `src-tauri/mas/tauri.mas.conf.json` (merged with `--config`) with the entitlements.
      Still to add once the account is ready: the signing identity, the provisioning profile
      copied to `Contents/embedded.provisionprofile` (`bundle.macOS.files`), the
      `com.apple.application-identifier` / team entitlements, and
      `ITSAppUsesNonExemptEncryption = false` in Info.plist (only HTTPS, no export paperwork).
- [x] Security-scoped bookmarks (`src-tauri/src/sandbox.rs`, `keep_access` from the file and
      folder dialogs and drops in `tauri-api.js`; opened again on start). The single-instance
      plugin is off in the sandbox (its socket in /tmp is out of reach; macOS keeps one copy).
- [x] Sandboxed test build: `npx tauri build --bundles app --config src-tauri/mas/tauri.sandbox-test.conf.json`
      (ID `cz.sampl.modmelo.sandboxtest`, its own container, ad-hoc signed). Checked
      2026-12-13: app data in the container; radio through the loopback proxy with the
      analyzer (CVGM); archive search, download and play (Modarchive); a folder added in the
      dialog plays after a restart (and, with its bookmark taken away, does not: the check).
- [x] Also checked 2026-12-13: a file dropped on the window and a single file picked in the
      Files dialog both play after a restart; mini player and thin bar.
- [x] Stems export (by instrument, WAV) to a picked folder: its subfolder and 6 files written.
- [ ] Still to check in the sandbox: Google sign-in (needs the account owner).
- [ ] Known limit: AdLib / TFMX songs that need companion files from their folder find them only
      when the folder was added (a single picked file gives no access to its neighbours).
- [x] Import of the data of the website version: Settings → General → *Data from the website
      version* (shown only in the sandbox). The folder dialog opens at
      `~/Library/Application Support/ModMelo`; after a confirmation the state (playlists,
      settings, statistics, favourites), the instrument analyses, the archive search indexes and
      the Google account are copied. Songs from its archive cache become archive songs that are
      downloaded again when played (the 1.5 GB cache is not copied).
- [x] Access to music folders: after an import a dialog lists the folders of the local songs
      (the top folder in the home folder: `~/Music`, `~/Downloads`; a drive's `/Volumes/Name`)
      with *Allow…* buttons; folders already readable show as allowed. A local song that cannot
      be read because of the sandbox asks for its folder and plays once it is allowed.
- [x] Found on the way (all desktop builds): `window.confirm` from Tauri's dialog plugin is
      asynchronous and needed `dialog:allow-message`, which was missing, so none of the app's
      ten confirmations (clear playlist, delete / overwrite playlist, discard changes, Google
      sign-out, clear statistics…) ever asked. Now `ask()` awaits it and the permission is in
      the capabilities.

## 3. Build and upload [code + you]

`scripts/build-mas.sh` does all of it: a universal (arm64 + x86_64) sandboxed build, signed
with the store certificate, the provisioning profile inside, the team in the entitlements,
`ITSAppUsesNonExemptEncryption = false`, checks (signature, sandbox, both architectures), then
the signed installer package `dist-mas/ModMelo-<version>-<build>.pkg`.

Once, in `scripts/mas.env` (ignored by git; the names come from step 1):

```bash
MAS_APP_IDENTITY="Apple Distribution: <name> (<TEAMID>)"
MAS_INSTALLER_IDENTITY="3rd Party Mac Developer Installer: <name> (<TEAMID>)"
MAS_PROFILE="$HOME/<folder>/ModMelo_MAS.provisionprofile"
```

```bash
scripts/build-mas.sh --check   # certificates and profile only
scripts/build-mas.sh           # build number = date and time; --build N to set one
```

`--unsigned` builds the same without the account (ad-hoc, package not signed) to test the build.

- [x] The script (`--unsigned` run 2026-12-13).
- [x] Account set up 2026-12-13: App ID, *Apple Distribution* and *3rd Party Mac Developer
      Installer* certificates (team T2J4GC64UQ, valid until 2027-12-13; the keys only in the login
      keychain), profile `~/Documents/ModMelo-signing/ModMelo_MAS.provisionprofile` (valid until
      2027-12-13), app *ModMelo* in App Store Connect, version 1.5.2.
- [x] First upload with Transporter: build 202612131358 [you].
- [ ] **TestFlight** for Mac: install from TestFlight and check it before sending it for review.
- [ ] A line in the release flow (each release: `scripts/build-mas.sh`, upload, submit).

## 4. Store listing [you + code]

- [ ] Description, subtitle, keywords (draft in English and Czech from the sampl.cz page) [code].
- [ ] Screenshots, 16:10, e.g. 2880×1800: now playing, patterns, analyzer, archives, radio,
      mini player [code can prepare them from the app].
- [ ] **Privacy policy URL** (required): a page on sampl.cz — what is stored locally, Google sync
      (`drive.appdata` only), no tracking [code drafts, you publish].
- [ ] Support URL (sampl.cz/modmelo), category *Music*, age rating questionnaire, price *Free*.
- [ ] App Privacy questionnaire: data linked to the user only through Google sign-in (email for
      the account shown in the app); nothing collected by the developer.

## 5. Review risks

- **Guideline 5.2 (third-party content)**: the app plays and downloads music from Modland,
  AmigaRemix, HVSC and other archives, and demoscene radio streams. Review notes should explain
  that these are public, freely distributed non-commercial archives and the stations' own public
  streams, and that the app hosts no content. Be ready for questions; a fallback is to turn off
  saving archive files to disk in the store build.
- **Guideline 4.8 (login services)**: Google sign-in only syncs the user's own settings to their
  own Google Drive (app data folder); the app has no account of its own, so Sign in with Apple
  should not be required. Say so in the review notes.
- **Google sign-in is still in Testing** ([next-steps.md](next-steps.md)): the reviewer could not
  sign in. Publish the OAuth app before sending the build for review.
- Review notes: a short how-to (open Archives, play a module, open Radio) so the reviewer sees the
  app working without own files.
