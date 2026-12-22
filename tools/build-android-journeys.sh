#!/usr/bin/env bash
# Build the user-journey fixture app and its recorder for arm64 emulators, as
# artifacts/saddle-journeys.apk and artifacts/saddle-journeys-test.apk.
set -euo pipefail
cd "$(dirname "$0")/.."
build=(tools/build-android-xr.sh :app:assembleReleaseAndroidTest --no-daemon
  -Psaddle.journeys=true -Psaddle.testBuildType=release)
# Use the workstation's resource cap when it has one.
if [[ -x "$HOME/.local/bin/agent-run" ]]; then build=("$HOME/.local/bin/agent-run" "${build[@]}"); fi
"${build[@]}"
apks=apps/saddle/android/app/build/outputs/apk
mkdir -p artifacts
cp "$apks/release/app-release.apk" artifacts/saddle-journeys.apk
cp "$apks/androidTest/release/app-release-androidTest.apk" artifacts/saddle-journeys-test.apk
echo "Built artifacts/saddle-journeys.apk and artifacts/saddle-journeys-test.apk"
