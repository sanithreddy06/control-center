#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == release ]]; then exec bash native/release.sh; fi
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
mkdir -p dist
native/android/gradlew -p native/android assembleDebug
cp native/android/build/outputs/apk/debug/Centra-debug.apk dist/Centra-debug.apk
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify dist/Centra-debug.apk
