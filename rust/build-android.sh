#!/usr/bin/env bash
set -euo pipefail

rust_dir="$(cd "$(dirname "$0")" && pwd)"
repo_dir="$(cd "$rust_dir/.." && pwd)"
module_dir="$repo_dir/packages/react-native-saddle-ssh"
# Release artifacts are arm64 only. x86_64 exists for emulator tests, and Gradle
# accepts it only together with -Psaddle.e2e=true.
abi="${SADDLE_ANDROID_ABI:-arm64-v8a}"
case "$abi" in
  arm64-v8a) target="aarch64-linux-android" ;;
  x86_64) target="x86_64-linux-android" ;;
  *)
    echo "error: unsupported SADDLE_ANDROID_ABI: $abi" >&2
    exit 1
    ;;
esac
source_library="$rust_dir/target/$target/release/libwhip_ssh.a"
destination_library="$module_dir/android/src/main/jniLibs/$abi/libwhip_ssh.a"

if [[ ! -f "$repo_dir/node_modules/uniffi-bindgen-react-native/package.json" ]]; then
  echo "error: uniffi-bindgen-react-native is unavailable; install dependencies before building Android" >&2
  exit 1
fi

if [[ -z "${ANDROID_NDK_HOME:-}" && -n "${ANDROID_NDK_ROOT:-}" ]]; then
  export ANDROID_NDK_HOME="$ANDROID_NDK_ROOT"
fi

cargo build \
  --manifest-path "$rust_dir/Cargo.toml" \
  -p saddle-ssh \
  --target "$target" \
  --release

# AWS-LC probes sdallocx as an optional weak function. React Native's Folly
# exports the same name as a data pointer, which makes crypto initialization
# jump into .bss on Android. Namespace the Rust archive's reference so AWS-LC
# takes its normal libc free fallback; Folly's own references stay unchanged.
objcopy_candidates=("${ANDROID_NDK_HOME:?Android NDK is required}/toolchains/llvm/prebuilt/"*/bin/llvm-objcopy)
if [[ ${#objcopy_candidates[@]} -ne 1 || ! -x "${objcopy_candidates[0]}" ]]; then
  echo "error: expected one Android NDK llvm-objcopy executable" >&2
  exit 1
fi
install -d "$(dirname "$destination_library")"
"${objcopy_candidates[0]}" \
  --redefine-sym sdallocx=whip_crypto_sdallocx \
  "$source_library" "$destination_library"
chmod 0644 "$destination_library"

# The same pinned generator, --no-format, Prettier pass and instrumentation as
# tools/governance/check-uniffi-bindings.cjs, so the output is byte-identical to the check.
node "$repo_dir/tools/builds/write-uniffi-bindings.cjs" "$source_library"
