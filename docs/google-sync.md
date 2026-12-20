# Google sync: setting up the OAuth client

ModMelo can keep favorites, saved playlists and settings in sync between computers through the
user's Google account (Settings → Account). The data lives in the app's hidden folder on the
user's Google Drive (`appDataFolder`); there is no ModMelo server.

The feature is built into the desktop app only when the build knows a Google OAuth client.
Builds without one show "Google sync is not available in this build" and work as before.

## 1. Google Cloud project

1. Open <https://console.cloud.google.com/> and create a project (e.g. "ModMelo").
2. **APIs & Services → Library**: enable the **Google Drive API**.
3. **Google Auth Platform → Branding** (OAuth consent screen):
   - App name: ModMelo, user support email, app logo (optional).
   - App home page: the download page; privacy policy: a public URL of [PRIVACY.md](../PRIVACY.md)
     (e.g. its GitHub link); authorised domain: the domain of those pages.
4. **Audience**: *External*. While the app is in *Testing*, only the test users you add can sign
   in (and their sign-in expires after 7 days). Choose **Publish app** when it is ready for everyone.
5. **Data access** (scopes): add
   - `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
   - `.../auth/drive.appdata` — "See, create, and delete its own configuration data in your Google Drive"

   None of these is a sensitive or restricted scope, so publishing needs only the brand check,
   not a security assessment.

## 2. OAuth client

**Clients → Create client → Application type: Desktop app.** Note the *Client ID* and *Client secret*.

For desktop apps Google does not treat the client secret as confidential (it ships inside every
copy of the app); the sign-in is protected with PKCE and a redirect to `http://127.0.0.1:<port>`,
which desktop clients allow without registering.

## 3. Build with the client

Locally, either put the client in `google-oauth.local.json` in the project folder (git-ignored):

```json
{ "clientId": "…apps.googleusercontent.com", "clientSecret": "…" }
```

or use environment variables (they take precedence):

```bash
export MODMELO_GOOGLE_CLIENT_ID="…apps.googleusercontent.com"
export MODMELO_GOOGLE_CLIENT_SECRET="…"
npm start            # or npm run dist
```

GitHub Actions: add the repository secrets `MODMELO_GOOGLE_CLIENT_ID` and
`MODMELO_GOOGLE_CLIENT_SECRET` (Settings → Secrets and variables → Actions); the release workflow
passes them to the build.

## How it works

- **Sign-in**: the system browser opens Google's sign-in page; Google sends the browser back to
  the app's loopback server (`/oauth/<token>`), the app exchanges the code (PKCE) and keeps the
  refresh token in `google-account.json` in the app's user data folder. *Sign out* deletes it and
  revokes the token at Google.
- **Data**: one file, `modmelo-sync.json`, in `appDataFolder`. *Delete synced data* removes it.
- **When**: after sign-in, at start-up, 8 s after a change, every 5 minutes and when the window
  gets focus.
- **Merging** ([src/shared/sync-merge.js](../src/shared/sync-merge.js)): favorites from both sides
  are kept, a removal wins over an older add; each saved playlist is the newer copy; the newer set
  of settings wins. Window layout and similar per-computer settings are not synced.
- **Android**: not yet (needs Google sign-in through the Android system and its own OAuth client).
  Android can sync through a folder instead (below).

## Sync through a folder

Beside Google (or instead of it), Settings → Account can sync through a folder the user picks: one
that a NAS, Syncthing, Nextcloud or Dropbox keeps the same on every device. Each device writes only
`modmelo-sync-<platform>-<id>.json` and reads every `modmelo-sync-*.json` there, merged with the same
rules (`folderSync` in renderer.js). Desktop: a path (the Mac App Store build keeps a read-write
security-scoped bookmark, `sync-folder-bookmark.txt`); Android: a Storage Access Framework tree with
a lasting read-write grant (`syncPick` … in SamplPlugin.java).
