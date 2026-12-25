#!/usr/bin/env bash
# Native dummy-data captures only. Review changed shots before updating the marketing manifest.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${SADDLE_E2E_HOST:?Set SADDLE_E2E_HOST to the emulator host}"
record() { python3 tools/testing/record-android-journeys.py "$@"; }
case "${1:-all}" in
  all) tools/builds/build-android-journeys.sh
       record --flow main --flow terminal --flow launcher ;;
  --foldables-only) ;;
  *) echo "Usage: $0 [--foldables-only]" >&2; exit 2 ;;
esac
record --play-profile square --flow main
record --play-profile wide --flow terminal
record --play-profile cover --flow launcher
