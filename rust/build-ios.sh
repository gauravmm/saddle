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
for target in "${targets[@]}"; do
  echo "Building whip-ssh for $target (release)..."
  cargo build \
    --manifest-path "$rust_dir/Cargo.toml" \
    -p saddle-ssh \
    --target "$target" \
    --release
done

device_lib="$rust_dir/target/aarch64-apple-ios/release/libwhip_ssh.a"
sim_lib="$rust_dir/target/aarch64-apple-ios-sim/release/libwhip_ssh.a"

echo "Generating UniFFI JSI bindings..."
# The same pinned generator, --no-format, Prettier pass and instrumentation as
# tools/check-uniffi-bindings.cjs, so the output is byte-identical to the check.
node "$repo_dir/tools/write-uniffi-bindings.cjs" "$device_lib"

echo "Creating $out_xcframework..."
rm -rf "$out_xcframework"
mkdir -p "$(dirname "$out_xcframework")"
xcodebuild -create-xcframework \
  -library "$device_lib" \
  -library "$sim_lib" \
  -output "$out_xcframework"

echo "Built $out_xcframework"
