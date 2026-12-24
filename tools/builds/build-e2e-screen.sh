#!/usr/bin/env bash
# Build the small helper APK that tells the keyboard end-to-end tests what is on screen.
# Needs only the Android SDK and a JDK; tools/builds/build-android-e2e.sh calls it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../testing/keyboard_e2e/screen"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
build_tools="$sdk/build-tools/37.0.0"
platform="$sdk/platforms/android-37.0/android.jar"
java="${JAVA_HOME:?Set JAVA_HOME to JDK 17}/bin"
output="$(git rev-parse --show-toplevel)/artifacts/keyboard-e2e-screen.apk"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export PATH="$java:$PATH"
mkdir -p "$(dirname "$output")" "$work/classes"
"$java/javac" -Xlint:-options -source 17 -target 17 -classpath "$platform" -d "$work/classes" ScreenServer.java
"$build_tools/d8" --min-api 36 --lib "$platform" --output "$work" "$work"/classes/io/github/gauravmm/saddle/e2e/screen/*.class
"$build_tools/aapt2" link --manifest AndroidManifest.xml -I "$platform" -o "$work/screen.apk"
(cd "$work" && "$java/jar" --update --file screen.apk --no-manifest classes.dex)
"$build_tools/zipalign" -f 4 "$work/screen.apk" "$output"
"$java/keytool" -genkeypair -keystore "$work/key" -storepass android -keypass android -alias key \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Whip XR local preview" 2>/dev/null
"$build_tools/apksigner" sign --ks "$work/key" --ks-pass pass:android "$output"
rm -f "$output.idsig"
echo "Built $output"
