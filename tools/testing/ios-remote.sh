#!/usr/bin/env bash
# Run against the E2E simulator build produced by build-ios.sh --e2e --host HOST.
set -euo pipefail
cd "$(dirname "$0")/../.."
host="${SADDLE_IOS_HOST:?Set SADDLE_IOS_HOST to an ssh host}"
[[ $host =~ ^[a-zA-Z0-9_][a-zA-Z0-9_@.-]*$ ]] || exit 2
case "$1" in
  tools/testing/ios_journeys.py) results=artifacts/journeys-ios ;;
  tools/testing/run-ios-e2e.py) results=artifacts/keyboard-ios ;;
  *) exit 2 ;;
esac
ssh "$host" "test -f saddle-ios/.saddle-builder" || { echo "Run build-ios.sh --host $host first" >&2; exit 1; }
rsync -a --exclude __pycache__ tools/ "$host:saddle-ios/tools/"
status=0
ssh -tt "$host" "cd saddle-ios && export PATH=/opt/homebrew/bin:\$HOME/.local/bin:\$PATH &&
  mkdir -p $results && find $results -type f \( -name '*.png' -o -name '*.ui.json' \) -delete &&
  exec uv run --no-project --python 3.12$(printf ' %q' "$@")" || status=$?
mkdir -p "$results"
rsync -a --include '*.png' --include '*.ui.json' --exclude '*' "$host:saddle-ios/$results/" "$results/" || status=1
exit "$status"
