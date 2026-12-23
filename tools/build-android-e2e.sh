#!/usr/bin/env bash
# Build the end-to-end test APK: the real app under its own application id
# (io.github.gauravmm.saddle.e2e), for x86_64 emulators unless SADDLE_ANDROID_ABI=arm64-v8a.
set -euo pipefail
# Use the workstation's resource cap when it has one; CI runs plainly.
if [[ -x "$HOME/.local/bin/agent-run" && -z "${SADDLE_E2E_CAPPED:-}" ]]; then
  SADDLE_E2E_CAPPED=1 exec "$HOME/.local/bin/agent-run" "$(realpath "$0")" "$@"
fi
cd "$(dirname "$0")/../apps/saddle/android"
abi="${SADDLE_ANDROID_ABI:-x86_64}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
export ANDROID_NDK_ROOT="$ANDROID_NDK_HOME"
export PATH="$HOME/.cargo/bin:$ANDROID_HOME/cmake/3.22.1/bin:$PATH"
tools="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
case "$abi" in
  x86_64)
    export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$tools/x86_64-linux-android24-clang"
    export CC_x86_64_linux_android="$CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER"
    export AR_x86_64_linux_android="$tools/llvm-ar"
    export CFLAGS_x86_64_linux_android="--target=x86_64-none-linux-android24"
    rust_target=x86_64-linux-android
    ;;
  arm64-v8a)
    export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$tools/aarch64-linux-android24-clang"
    export CC_aarch64_linux_android="$CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"
    export AR_aarch64_linux_android="$tools/llvm-ar"
    export CFLAGS_aarch64_linux_android="--target=aarch64-none-linux-android24"
    rust_target=aarch64-linux-android
    ;;
  *)
    echo "error: SADDLE_ANDROID_ABI must be x86_64 or arm64-v8a" >&2
    exit 1
    ;;
esac
(cd ../../../rust && rustup target add "$rust_target")
export NODE_ENV=production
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
checker=../../../tools/governance/check-e2e.cjs
source_hash=$(node "$checker" --inputs)
../../../tools/build-e2e-screen.sh
./gradlew --no-daemon :app:assembleRelease -Psaddle.e2e=true -Psaddle.xrPreview=true \
  -Psaddle.previewSigning=true -Psaddle.skipR8=true -PreactNativeArchitectures="$abi" "$@"
output="$(realpath ../../../artifacts)/saddle-e2e-$abi.apk"
cp app/build/outputs/apk/release/app-release.apk "$output"
node "$checker" --stamp "$output" "$source_hash"
echo "Built $output"
