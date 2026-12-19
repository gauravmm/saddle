#!/usr/bin/env bash
# Standalone ARM64 preview. Keep the stock Whip installation and its data separate.
set -euo pipefail
cd "$(dirname "$0")/../android"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
export ANDROID_NDK_ROOT="$ANDROID_NDK_HOME"
export PATH="$HOME/.cargo/bin:$ANDROID_HOME/cmake/3.22.1/bin:$PATH"
tools="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$tools/aarch64-linux-android24-clang"
export CC_aarch64_linux_android="$CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"
export AR_aarch64_linux_android="$tools/llvm-ar"
export CFLAGS_aarch64_linux_android="--target=aarch64-none-linux-android24"
export NODE_ENV=production
export EXPO_PUBLIC_WHIP_XR_STORYBOOK=true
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
exec ./gradlew :app:assembleRelease -Pwhip.xrPreview=true -Pwhip.previewSigning=true \
  -Pwhip.skipR8=true -PreactNativeArchitectures=arm64-v8a "$@"
