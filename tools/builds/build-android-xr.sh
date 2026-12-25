#!/usr/bin/env bash
# Standalone ARM64 preview. Keep the stock Whip installation and its data separate.
set -euo pipefail
cd "$(dirname "$0")/../../apps/saddle/android"
source ../../../tools/builds/android-arm64-env.sh
key="$HOME/.android/whip-xr.keystore"
if [[ ! -f "$key" ]]; then
  (
    umask 077
    mkdir -p "$(dirname "$key")"
    "${JAVA_HOME:?Set JAVA_HOME to JDK 17}/bin/keytool" -genkeypair -keystore "$key" \
      -storepass android -keypass android -alias androiddebugkey -keyalg RSA \
      -keysize 3072 -validity 10000 -dname "CN=Whip XR local preview"
  )
fi
exec ./gradlew :app:assembleRelease -Psaddle.xrPreview=true -Psaddle.previewSigning=true \
  -Psaddle.skipR8=true -PreactNativeArchitectures=arm64-v8a "$@"
