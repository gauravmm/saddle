#!/usr/bin/env bash
# Build the user-journey fixture app and its recorder for arm64 emulators, as
# artifacts/saddle-journeys.apk and artifacts/saddle-journeys-test.apk.
set -euo pipefail
cd "$(dirname "$0")/../.."
build=(tools/builds/build-android-xr.sh :app:assembleReleaseAndroidTest --no-daemon
  -Psaddle.journeys=true -Psaddle.testBuildType=release)
# Use the workstation's resource cap when it has one.
if [[ -x "$HOME/.local/bin/agent-run" ]]; then build=("$HOME/.local/bin/agent-run" "${build[@]}"); fi
# Beside the APK, record the UI source it was built from: see record-android-journeys.py.
ui_source() { node tools/governance/check-ui-journeys.cjs --hash | node -p 'JSON.parse(fs.readFileSync(0)).app'; }
rm -f artifacts/saddle-journeys.apk.inputs
source="$(ui_source)"
"${build[@]}"
apks=apps/saddle/android/app/build/outputs/apk
mkdir -p artifacts
cp "$apks/release/app-release.apk" artifacts/saddle-journeys.apk
cp "$apks/androidTest/release/app-release-androidTest.apk" artifacts/saddle-journeys-test.apk
if [[ "$(ui_source)" == "$source" ]]; then
  echo "$source" >artifacts/saddle-journeys.apk.inputs
else
  echo "warning: the UI source changed during the build; build again before recording" >&2
fi
echo "Built artifacts/saddle-journeys.apk and artifacts/saddle-journeys-test.apk"
