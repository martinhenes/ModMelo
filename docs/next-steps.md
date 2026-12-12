# Next steps

Open tasks to come back to. Tick an item off (`[x]`) once it is done.

- [ ] **Google sign-in: publish the OAuth app** (added 2026-12-12)
  The app is still in *Testing*: users see “Google hasn't verified this app”, only the listed
  test users can sign in, and their sign-in expires after 7 days (Google sync stops).
  Google Cloud Console → Google Auth Platform → **Audience** → **Publish app**.
  The scopes (`openid email profile drive.appdata`) are not sensitive, so no security review;
  if the consent screen has a logo, Google may ask for brand verification (sampl.cz domain,
  home page and privacy policy links). Details: [google-sync.md](google-sync.md), step 1.
