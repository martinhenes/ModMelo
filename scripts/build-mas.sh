#!/usr/bin/env bash
# Mac App Store build of ModMelo: a sandboxed universal app (Apple silicon + Intel), signed for
# the store, in an installer package to upload with Transporter. See docs/mac-app-store.md.
#
#   scripts/build-mas.sh [--build N] [--check] [--unsigned]
#
#   --build N     the build number (CFBundleVersion); each upload of a version needs a higher
#                 one. Default: the date and time, e.g. 202612131530.
#   --check       only check the certificates and the provisioning profile, build nothing.
#   --unsigned    a test of the build itself, without the Apple account: ad-hoc signed, the
#                 package not signed (App Store Connect does not take it).
#
# From the Apple Developer account (step 1 of the plan), in the environment or in
# scripts/mas.env (not in git):
#   MAS_APP_IDENTITY        the app's signing certificate, e.g. "Apple Distribution: Name (TEAMID)"
#   MAS_INSTALLER_IDENTITY  the package's, e.g. "3rd Party Mac Developer Installer: Name (TEAMID)"
#   MAS_PROFILE             the Mac App Store provisioning profile (.provisionprofile)
#
# Out: dist-mas/ModMelo-<version>-<build>.pkg
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
BUNDLE_ID="cz.sampl.modmelo"
BUILD="$(date +%Y%m%d%H%M)"
CHECK=0
UNSIGNED=0
while [ $# -gt 0 ]; do
  case "$1" in
    --build) BUILD="$2"; shift 2 ;;
    --check) CHECK=1; shift ;;
    --unsigned) UNSIGNED=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
[ -f scripts/mas.env ] && . scripts/mas.env

fail() { echo "✗ $*" >&2; exit 1; }
ok() { echo "✓ $*"; }

[[ "$BUILD" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || fail "The build number must be 1–3 numbers with dots, e.g. 202612131530 (is: $BUILD)"
VERSION="$(node -p "require('./package.json').version")"
command -v xcrun >/dev/null || fail "xcrun is missing (Xcode command line tools)"
for t in aarch64-apple-darwin x86_64-apple-darwin; do
  rustup target list --installed | grep -qx "$t" || fail "Rust target $t is missing: rustup target add $t"
done

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ENT="$TMP/entitlements.plist"
cp src-tauri/mas/entitlements.plist "$ENT"

if [ "$UNSIGNED" = 0 ]; then
  # The certificates in the keychain
  : "${MAS_APP_IDENTITY:?Set MAS_APP_IDENTITY (see the top of this script)}"
  : "${MAS_INSTALLER_IDENTITY:?Set MAS_INSTALLER_IDENTITY (see the top of this script)}"
  : "${MAS_PROFILE:?Set MAS_PROFILE (see the top of this script)}"
  security find-identity -v -p codesigning | grep -qF "\"$MAS_APP_IDENTITY\"" ||
    fail "Signing certificate not in the keychain: $MAS_APP_IDENTITY"
  ok "app certificate: $MAS_APP_IDENTITY"
  security find-identity -v | grep -qF "\"$MAS_INSTALLER_IDENTITY\"" ||
    fail "Installer certificate not in the keychain: $MAS_INSTALLER_IDENTITY"
  ok "installer certificate: $MAS_INSTALLER_IDENTITY"

  # The provisioning profile: for this app, not expired; its team goes into the entitlements
  [ -f "$MAS_PROFILE" ] || fail "Provisioning profile not found: $MAS_PROFILE"
  security cms -D -i "$MAS_PROFILE" >"$TMP/profile.plist" 2>/dev/null || fail "Not a provisioning profile: $MAS_PROFILE"
  PB() { /usr/libexec/PlistBuddy -c "Print $1" "$TMP/profile.plist" 2>/dev/null; }
  TEAM="$(PB :TeamIdentifier:0)"
  APPID="$(PB :Entitlements:com.apple.application-identifier)"
  EXPIRES="$(PB :ExpirationDate)"
  [ "$APPID" = "$TEAM.$BUNDLE_ID" ] || fail "The profile is for $APPID, not $TEAM.$BUNDLE_ID"
  if [ -n "$EXPIRES" ] && [ "$(date -j -f '%a %b %d %T %Z %Y' "$EXPIRES" +%s 2>/dev/null || echo 9999999999)" -lt "$(date +%s)" ]; then
    fail "The provisioning profile expired: $EXPIRES"
  fi
  ok "provisioning profile: $APPID (team $TEAM, valid until $EXPIRES)"
  /usr/libexec/PlistBuddy -c "Add :com.apple.application-identifier string $TEAM.$BUNDLE_ID" "$ENT"
  /usr/libexec/PlistBuddy -c "Add :com.apple.developer.team-identifier string $TEAM" "$ENT"
  SIGN="$MAS_APP_IDENTITY"
  FILES="\"files\": { \"embedded.provisionprofile\": \"$MAS_PROFILE\" },"
else
  echo "! --unsigned: a test build, App Store Connect will not take it"
  SIGN="-"
  FILES=""
fi
[ "$CHECK" = 1 ] && { ok "all set for version $VERSION, build $BUILD"; exit 0; }

# Only HTTPS (no own encryption): no export compliance questions on each upload
cat >"$TMP/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>ITSAppUsesNonExemptEncryption</key>
  <false/>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.music</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>The Visualizer can show the sound of a microphone or another audio input instead of the player, when you choose it as its source.</string>
</dict>
</plist>
EOF

cat >"$TMP/tauri.mas.json" <<EOF
{
  "bundle": {
    "macOS": {
      "signingIdentity": "$SIGN",
      "entitlements": "$ENT",
      $FILES
      "bundleVersion": "$BUILD",
      "infoPlist": "$TMP/Info.plist",
      "minimumSystemVersion": "11.0"
    }
  }
}
EOF

echo "Building ModMelo $VERSION ($BUILD) for the Mac App Store…"
npx tauri build --bundles app --target universal-apple-darwin --config "$TMP/tauri.mas.json"
APP="src-tauri/target/universal-apple-darwin/release/bundle/macos/ModMelo.app"
[ -d "$APP" ] || fail "The app was not built: $APP"

# What App Store review looks at first
codesign --verify --deep --strict "$APP" || fail "The signature does not verify"
codesign -d --entitlements - --xml "$APP" 2>/dev/null | grep -q "com.apple.security.app-sandbox" || fail "The app is not sandboxed"
ARCHS="$(lipo -archs "$APP/Contents/MacOS/modmelo")"
[[ " $ARCHS " == *" x86_64 "* && " $ARCHS " == *" arm64 "* ]] || fail "Not a universal app: $ARCHS"
[ "$UNSIGNED" = 1 ] || [ -f "$APP/Contents/embedded.provisionprofile" ] || fail "The provisioning profile is not in the app"
ok "app: signed, sandboxed, universal ($(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist") / $(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$APP/Contents/Info.plist"))"

mkdir -p dist-mas
PKG="dist-mas/ModMelo-$VERSION-$BUILD.pkg"
if [ "$UNSIGNED" = 1 ]; then
  xcrun productbuild --component "$APP" /Applications "$PKG"
else
  xcrun productbuild --sign "$MAS_INSTALLER_IDENTITY" --component "$APP" /Applications "$PKG"
fi
ok "package: $PKG"
[ "$UNSIGNED" = 1 ] || echo "Next: upload it with the Transporter app (App Store Connect → TestFlight shows it after processing)."
