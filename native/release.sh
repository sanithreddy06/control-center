#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
export CENTRA_PASS="${CENTRA_PASS:-$(security find-generic-password -a "$USER" -s cv.centraa.android.release -w)}"
export JAVA_HOME="${JAVA_HOME:-$(dirname "$(dirname "$(which javac)")")}"
"${GRADLE_BIN:-native/android/gradlew}" -p native/android assembleRelease
mkdir -p dist
file=$(find native/android/build/outputs/apk/release -name '*.apk'|head -1)
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose "$file"
cp "$file" dist/Centra-release.apk
