#!/usr/bin/env bash
# End-to-end macOS iOS build entrypoint for Saddle (io.github.gauravmm.saddle).
# Usage:
#   npm run build:ios -- --host fervir --e2e       # Build on the selected Mac
#   SADDLE_IOS_HOST=fervir npm run build:ios -- --journeys
#   bash tools/builds/build-ios.sh                # Build Release for iOS Simulator (arm64)
#   bash tools/builds/build-ios.sh --device       # Build Release for physical iOS device (requires signing)
#   bash tools/builds/build-ios.sh --archive      # Produce .xcarchive for TestFlight / App Store
set -euo pipefail

host="${SADDLE_IOS_HOST:-}"
repo_dir="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$repo_dir"
ios_dir="$repo_dir/apps/saddle/ios"
mode="simulator"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) host="${2:?--host requires an SSH host}"; shift 2 ;;
    --simulator|--device|--archive|--e2e|--journeys) mode="${1#--}"; shift ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

ui_source() { node tools/governance/check-ui-journeys.cjs --hash-ios | node -p 'JSON.parse(fs.readFileSync(0)).app'; }
if [[ "$mode" == journeys && -z "${SADDLE_IOS_WORKER:-}" ]]; then
  source_hash="$(ui_source)"
fi
if [[ -n "$host" ]]; then
  [[ "$host" =~ ^[a-zA-Z0-9_][a-zA-Z0-9@_.-]*$ ]] || { echo "Invalid SSH host" >&2; exit 2; }
  # Sync a source snapshot only. Keep expensive native intermediates and output
  # on the Mac, and never mirror deletions into an existing user checkout.
  ssh "$host" 'set -e; if mkdir saddle-ios 2>/dev/null; then touch saddle-ios/.saddle-builder; fi; test -f saddle-ios/.saddle-builder || { echo "Expected dedicated ~/saddle-ios build directory" >&2; exit 1; }'
  snapshot="$(mktemp -d)"
  trap 'rm -rf "$snapshot"' EXIT
  git ls-files -z --cached --others --exclude-standard -- apps packages rust licenses tools patches package.json package-lock.json rust-toolchain.toml .prettierrc* |
    while IFS= read -r -d "" file; do
      if [[ -f "$file" ]]; then printf '%s\0' "$file"; fi
    done | rsync -at --from0 --files-from=- ./ "$snapshot/"
  rsync -a --delete --exclude=node_modules --exclude=build --exclude=/apps/saddle/android/app/src/main/assets \
    --exclude=HerdR.xcworkspace --exclude=.xcode.env.local --exclude=/rust/target --exclude=/apps/saddle/ios/Pods --exclude=/apps/saddle/ios/Podfile.lock \
    "$snapshot"/* "$snapshot"/.prettierrc.js "$host:saddle-ios/"
  ssh "$host" "cd saddle-ios && SADDLE_IOS_HOST='' SADDLE_IOS_WORKER=1 bash tools/builds/build-ios.sh --$mode"
  if [[ "$mode" == journeys ]]; then
    [[ "$source_hash" == "$(ui_source)" ]] || { echo "UI sources changed during build" >&2; exit 1; }
    echo "$source_hash" | ssh "$host" 'cat > saddle-ios/artifacts/ios/journeys.app.inputs'
  fi
  exit 0
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: select a Mac with --host <ssh-host> or SADDLE_IOS_HOST" >&2
  exit 1
fi
export PATH="$HOME/.cargo/bin:/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:/opt/zerobrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
export LANG=en_US.UTF-8
if [[ -n "${SADDLE_IOS_WORKER:-}" ]]; then
  deps="$(shasum -a 256 package-lock.json package.json patches/* | shasum -a 256)"
  if [[ ! -e node_modules/.saddle-deps || "$(cat node_modules/.saddle-deps)" != "$deps" ]]; then
    npm ci --no-audit --no-fund
    echo "$deps" > node_modules/.saddle-deps
  fi
  rustup target add aarch64-apple-ios aarch64-apple-ios-sim
fi
echo "==> 1/4 Building Rust XCFramework (whip-ssh)"
case "$mode" in
  simulator|journeys|e2e) bash "$repo_dir/rust/build-ios.sh" --simulator ;;
  *) bash "$repo_dir/rust/build-ios.sh" ;;
esac

echo "==> 2/4 Syncing WebView terminal assets"
node "$repo_dir/tools/builds/sync-terminal-assets.ts" --ios

echo "==> 3/4 Installing CocoaPods in apps/saddle/ios"
(
  cd "$ios_dir"
  # ZeroBrew's Ruby can lack a default CA bundle on a fresh Mac.
  if [[ "$(command -v pod)" == /opt/zerobrew/* && -r /etc/ssl/cert.pem ]]; then
    export SSL_CERT_FILE="${SSL_CERT_FILE:-/etc/ssl/cert.pem}"
  fi
  pod install
)

echo "==> 4/4 Building Saddle ($mode)"
case "$mode" in
  simulator|e2e|journeys)
    settings=(ENTRY_FILE=index.js)
    if [[ "$mode" == journeys ]]; then
      rm -f artifacts/ios/journeys.app.inputs
      settings=(ENTRY_FILE=index.journeys.js)
    fi
    if [[ "$mode" != simulator ]]; then
      settings+=("SADDLE_TEST_SUFFIX=.$mode")
    fi
    xcodebuild \
      -workspace "$ios_dir/HerdR.xcworkspace" \
      -scheme HerdR \
      -configuration Release \
      -sdk iphonesimulator \
      -jobs 6 \
      -destination "generic/platform=iOS Simulator" \
      "${settings[@]}" \
      ARCHS=arm64 \
      -derivedDataPath "$ios_dir/build/DerivedData" \
      CODE_SIGN_IDENTITY=- \
      build
    mkdir -p artifacts/ios
    rsync -a --delete "$ios_dir/build/DerivedData/Build/Products/Release-iphonesimulator/HerdR.app/" "artifacts/ios/$mode.app/"
    if [[ -n "${source_hash:-}" ]]; then
      [[ "$source_hash" == "$(ui_source)" ]] || { echo "UI sources changed during build" >&2; exit 1; }
      echo "$source_hash" > artifacts/ios/journeys.app.inputs
    fi
    echo "Built artifacts/ios/$mode.app"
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
