#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
tools=$sdk/build-tools/35.0.0
jar=$sdk/platforms/android-35/android.jar
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p dist "$tmp/classes"
echo "package cv.centraa.app; class Config {static final String API=\"${API_BASE:-https://api.centraa.cv}\";}" > "$tmp/Config.java"
javac --release 8 -classpath "$jar" -d "$tmp/classes" native/Centra.java "$tmp/Config.java"
"$tools/d8" --lib "$jar" --min-api 26 --output "$tmp" "$tmp/classes/cv/centraa/app/"*.class
"$tools/aapt" package -M native/AndroidManifest.xml -I "$jar" -F "$tmp/app.apk"
(cd "$tmp"; zip -q app.apk classes.dex)
"$tools/zipalign" 4 "$tmp/app.apk" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android --out dist/Centra-debug.apk "$tmp/aligned.apk"
"$tools/apksigner" verify dist/Centra-debug.apk
