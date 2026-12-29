#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app=dist/Centra.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/Centra.iconset"
for size in 16 32 128 256 512;do
 sips -z "$size" "$size" public/icons/icon-512.png --out "$tmp/Centra.iconset/icon_${size}x${size}.png" >/dev/null
 sips -z "$((size*2))" "$((size*2))" public/icons/icon-512.png --out "$tmp/Centra.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/Centra.iconset" -o "$app/Contents/Resources/Centra.icns"
rm -f "$app/Contents/embedded.provisionprofile"
cat > "$app/Contents/Info.plist" <<PLIST
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Centra</string>
<key>CFBundleIdentifier</key><string>cv.centraa.mac</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>5</string>
<key>CFBundleShortVersionString</key><string>1.4</string>
<key>CFBundleIconFile</key><string>Centra.icns</string>
<key>LSUIElement</key><true/>
<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>cv.centraa.mac</string><key>CFBundleURLSchemes</key><array><string>centra</string></array></dict></array>
<key>APIBase</key><string>${API_BASE:-https://api.centraa.cv}</string>
</dict></plist>
PLIST
node native/ui/bundle.mjs
cp dist/workspace/index.html "$app/Contents/Resources/index.html"
swiftc -parse-as-library -O -target arm64-apple-macos13.0 native/Centra.swift native/WorkspaceWindow.swift -o "$app/Contents/MacOS/Centra"
if [[ -n "${DEVELOPER_ID:-}" ]]; then
  cp "${APNS_PROFILE:?Missing Developer ID provisioning profile}" "$app/Contents/embedded.provisionprofile"
  cat > "$tmp/entitlements.plist" <<PLIST
<plist version="1.0"><dict>
<key>com.apple.developer.aps-environment</key><string>production</string>
<key>com.apple.application-identifier</key><string>${APNS_TEAM_ID:?Missing team ID}.cv.centraa.mac</string>
<key>com.apple.developer.team-identifier</key><string>$APNS_TEAM_ID</string>
</dict></plist>
PLIST
  codesign --force --timestamp --options runtime --entitlements "$tmp/entitlements.plist" --sign "$DEVELOPER_ID" "$app"
else
  codesign --force --sign - "$app"
fi
codesign --verify "$app"
ditto -ck --keepParent "$app" dist/Centra-mac.zip

hdiutil create -ov -srcfolder "$app" -volname Centra -format UDZO dist/Centra.dmg
if [[ -n "${DEVELOPER_ID:-}" ]]; then
  codesign --timestamp -s "$DEVELOPER_ID" dist/Centra.dmg
  xcrun notarytool submit dist/Centra.dmg --keychain-profile "${NOTARY_PROFILE:?Missing profile}" --wait
  xcrun stapler staple dist/Centra.dmg
  xcrun stapler validate dist/Centra.dmg
fi
hdiutil verify dist/Centra.dmg
