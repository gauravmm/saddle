#!/usr/bin/env bash
# End-to-end macOS iOS build entrypoint for Saddle (io.github.gauravmm.saddle).
# Usage:
#   bash tools/build-ios.sh                # Build Release for iOS Simulator (arm64)
#   bash tools/build-ios.sh --device       # Build Release for physical iOS device (requires signing)
#   bash tools/build-ios.sh --archive      # Produce .xcarchive for TestFlight / App Store
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: tools/build-ios.sh must be run on macOS with Xcode and CocoaPods installed" >&2
  exit 1
fi

repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
ios_dir="$repo_dir/apps/saddle/ios"
mode="simulator"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --simulator) mode="simulator"; shift ;;
    --device) mode="device"; shift ;;
    --archive) mode="archive"; shift ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

echo "==> 1/4 Building Rust XCFramework (whip-ssh)"
bash "$repo_dir/rust/build-ios.sh"

echo "==> 2/4 Syncing WebView terminal assets"
node "$repo_dir/tools/sync-terminal-assets.ts"

echo "==> 3/4 Installing CocoaPods in apps/saddle/ios"
(cd "$ios_dir" && pod install)

echo "==> 4/4 Building Saddle ($mode)"
case "$mode" in
  simulator)
    xcodebuild \
      -workspace "$ios_dir/HerdR.xcworkspace" \
      -scheme HerdR \
      -configuration Release \
      -sdk iphonesimulator \
      -arch arm64 \
      -derivedDataPath "$ios_dir/build/DerivedData" \
      CODE_SIGNING_ALLOWED=NO \
      build
    ;;
  device)
    xcodebuild \
      -workspace "$ios_dir/HerdR.xcworkspace" \
      -scheme HerdR \
      -configuration Release \
      -sdk iphoneos \
      -derivedDataPath "$ios_dir/build/DerivedData" \
      build
    ;;
  archive)
    archive_path="$ios_dir/build/Saddle.xcarchive"
    rm -rf "$archive_path"
    xcodebuild \
      -workspace "$ios_dir/HerdR.xcworkspace" \
      -scheme HerdR \
      -configuration Release \
      -sdk iphoneos \
      -archivePath "$archive_path" \
      archive
    echo "Archive ready at: $archive_path"
    ;;
esac
