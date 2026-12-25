#!/usr/bin/env bash
# Run an end-to-end tool on SADDLE_E2E_HOST over ssh, with this checkout's tools and APKs.
#   SADDLE_E2E_HOST=mac tools/testing/e2e-remote.sh tools/testing/e2e-emulator.sh start
# The host is an Apple Silicon Mac. Its ~/saddle-e2e/env.sh puts adb, docker, limactl and uv on the
# PATH and keeps their files in that directory; the copy goes to ~/saddle-e2e/harness.
# SADDLE_E2E_SUITE=journeys instead records the user journeys, in ~/saddle-e2e/journeys with its own
# adb server, so that both can run at once.
set -euo pipefail
cd "$(dirname "$0")/../.."
host="${SADDLE_E2E_HOST:?Set SADDLE_E2E_HOST to an ssh host}"
suite="${SADDLE_E2E_SUITE:-keyboard}"

command="exec env"
case "$suite" in
  keyboard)
    remote=saddle-e2e/harness
    results=artifacts/keyboard-e2e
    apks=(artifacts/saddle-e2e-arm64-v8a.apk artifacts/keyboard-e2e-screen.apk)
    fetch=(--delete)
    ;;
  play-review)
    remote=saddle-e2e/play-review
    results=artifacts/play-review
    apks=(artifacts/keyboard-e2e-screen.apk)
    fetch=(--include '*.png' --include '*.mp4' --exclude '*')
    ;;
  journeys|journeys-unfolded)
    remote=saddle-e2e/journeys
    results=artifacts/journeys
    if [[ "$suite" == journeys-unfolded ]]; then results=artifacts/journeys-android-unfolded; fi
    case "${SADDLE_PLAY_PROFILE:-}" in
      square|wide|cover) results="artifacts/journeys-play-$SADDLE_PLAY_PROFILE" ;;
      "") ;;
      *) echo "Unknown Play profile" >&2; exit 2 ;;
    esac
    apks=(artifacts/saddle-journeys.apk artifacts/saddle-journeys-test.apk)
    fetch=(--include '*.png' --include '*.ui.json' --exclude '*') # keep the frames of flows this run left out
    # The low port limit stops this adb server from adopting the other suite's emulators.
    command+=" SADDLE_E2E_SUITE=$suite SADDLE_E2E_HOME=\"\$E2E_ROOT/journeys/emulator\""
    command+=" ANDROID_ADB_SERVER_PORT=5137 ADB_LOCAL_TRANSPORT_MAX_PORT=5553"
    ;;
  *)
    echo "error: unknown SADDLE_E2E_SUITE" >&2
    exit 2
    ;;
esac
for name in SADDLE_E2E_SHARDS SADDLE_E2E_PORT SADDLE_E2E_CORES SADDLE_E2E_MEMORY SADDLE_E2E_GPU; do
  if [[ -n "${!name:-}" ]]; then command+=" $name=$(printf '%q' "${!name}")"; fi
done
terminal=-T
if [[ "$1" == *.py ]]; then
  command+=" uv run --no-project --python 3.12"
  terminal=-tt # so that interrupting this script also interrupts the run
fi
command+="$(printf ' %q' "$@")"

ssh "$host" "mkdir -p $remote/artifacts"
rsync -a --delete --exclude __pycache__ tools/ "$host:$remote/tools/"
if [[ "$1" == *.py ]]; then
  rsync -a "${apks[@]}" "$host:$remote/artifacts/"
  if [[ "$suite" == play-review ]]; then
    rsync -a -- "${SADDLE_PLAY_APK:?}" "$host:$remote/artifacts/review.apk"
  fi
  if [[ "$suite" != keyboard ]]; then ssh "$host" "rm -rf $remote/$results"; fi
fi
status=0
ssh "$terminal" "$host" ". ~/saddle-e2e/env.sh && cd \"\$E2E_ROOT/${remote#saddle-e2e/}\" && $command" || status=$?
if [[ "$1" == *.py ]]; then
  mkdir -p "$results"
  rsync -a "${fetch[@]}" "$host:$remote/$results/" "$results/" || status=1
fi
exit "$status"
