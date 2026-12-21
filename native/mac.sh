#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app=dist/Centra.app
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<PLIST
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Centra</string>
<key>CFBundleIdentifier</key><string>cv.centraa.mac</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
<key>APIBase</key><string>${API_BASE:-https://api.centraa.cv}</string>
</dict></plist>
PLIST
swiftc -parse-as-library -O -target arm64-apple-macos13.0 native/Centra.swift -o "$app/Contents/MacOS/Centra"
codesign --force --sign - "$app"
codesign --verify "$app"
ditto -ck --keepParent "$app" dist/Centra-mac.zip
