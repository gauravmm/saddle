#!/usr/bin/env bash
# Build the Rust whip-ssh static libraries for iOS (device + Apple Silicon simulator),
# generate UniFFI JSI bindings, and package WhipSsh.xcframework on macOS.
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: rust/build-ios.sh must be run on macOS with Xcode installed" >&2
  exit 1
fi

rust_dir="$(cd "$(dirname "$0")" && pwd)"
repo_dir="$(cd "$rust_dir/.." && pwd)"
module_dir="$repo_dir/packages/react-native-saddle-ssh"
out_xcframework="$module_dir/build/WhipSsh.xcframework"

if [[ ! -f "$repo_dir/node_modules/uniffi-bindgen-react-native/package.json" ]]; then
  echo "error: uniffi-bindgen-react-native is unavailable; run npm install first" >&2
  exit 1
fi

targets=(aarch64-apple-ios aarch64-apple-ios-sim)
if [[ "${1:-}" == --simulator ]]; then
  # Keep simulator iterations independent of the device toolchain and caches.
  targets=(aarch64-apple-ios-sim)
  export CARGO_TARGET_DIR="$rust_dir/target/simulator"
  export CARGO_PROFILE_RELEASE_OPT_LEVEL=1 CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 CARGO_PROFILE_RELEASE_LTO=false
fi
libraries=()
for target in "${targets[@]}"; do
  echo "Building whip-ssh for $target (release)..."
  cargo build \
    --manifest-path "$rust_dir/Cargo.toml" \
    -p saddle-ssh \
    --target "$target" \
    --locked --release
  libraries+=(-library "${CARGO_TARGET_DIR:-$rust_dir/target}/$target/release/libwhip_ssh.a")
done
unset CARGO_TARGET_DIR CARGO_PROFILE_RELEASE_OPT_LEVEL CARGO_PROFILE_RELEASE_CODEGEN_UNITS CARGO_PROFILE_RELEASE_LTO

echo "Generating UniFFI JSI bindings..."
# The same pinned generator, --no-format, Prettier pass and instrumentation as
# tools/governance/check-uniffi-bindings.cjs, so the output is byte-identical to the check.
node "$repo_dir/tools/builds/write-uniffi-bindings.cjs" "${libraries[1]}"

echo "Creating $out_xcframework..."
rm -rf "$out_xcframework"
mkdir -p "$(dirname "$out_xcframework")"
xcodebuild -create-xcframework \
  "${libraries[@]}" \
  -output "$out_xcframework"

echo "Built $out_xcframework"
