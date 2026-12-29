#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
export BOOTSTRAP_EMAIL='qa@example.invalid' BOOTSTRAP_PASSWORD=$(openssl rand -hex 24) PORT=43904 TURSO_DATABASE_URL="file:$tmp/test.db" CENTRA_TEST_CACHE="$tmp/cache"
node api/server.mjs &
pid=$!
trap 'kill "$pid" || true; rm -rf "$tmp"' EXIT
app="$tmp/Test.app/Contents"
mkdir -p "$app/MacOS"
cat >"$app/Info.plist" <<PLIST
<plist version="1.0"><dict><key>APIBase</key><string>http://127.0.0.1:$PORT</string><key>CFBundleExecutable</key><string>Test</string><key>CFBundleIdentifier</key><string>cv.centraa.test</string></dict></plist>
PLIST
mkdir -p "$app/Resources"
node native/ui/bundle.mjs
cp dist/workspace/index.html "$app/Resources/"
swiftc -D CENTRA_QA -parse-as-library native/Centra.swift native/WorkspaceWindow.swift qa/MacTest.swift -o "$app/MacOS/Test"
kill -0 "$pid"
"$app/MacOS/Test"
