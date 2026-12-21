#!/bin/bash
# One-time local signing identity. Never regenerate for an existing application.
set -euo pipefail
umask 077
dir="$HOME/.local/share/centra"
mkdir -p "$dir"
[[ ! -e "$dir/release.p12" ]]
if security find-generic-password -a "$USER" -s cv.centraa.android.release >/dev/null 2>&1; then exit 1; fi
export CENTRA_PASS="$(openssl rand -hex 32)"
security add-generic-password -a "$USER" -s cv.centraa.android.release -w "$CENTRA_PASS"
keytool -genkeypair -keystore "$dir/release.p12" -storetype PKCS12 -storepass:env CENTRA_PASS -alias centra -keyalg RSA -keysize 4096 -validity 12500 -dname 'CN=Centra Android'
