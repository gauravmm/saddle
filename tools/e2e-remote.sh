#!/usr/bin/env bash
# Run an end-to-end tool on SADDLE_E2E_HOST over ssh, with this checkout's tools and APKs.
#   SADDLE_E2E_HOST=mac tools/e2e-remote.sh tools/e2e-emulator.sh start
# The host is an Apple Silicon Mac. Its ~/saddle-e2e/env.sh puts adb, docker, limactl and uv on the
# PATH and keeps their files in that directory; the copy goes to ~/saddle-e2e/harness.
set -euo pipefail
cd "$(dirname "$0")/.."
host="${SADDLE_E2E_HOST:?Set SADDLE_E2E_HOST to an ssh host}"
remote=saddle-e2e/harness

command="exec env"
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
  rsync -a artifacts/saddle-e2e-arm64-v8a.apk artifacts/keyboard-e2e-screen.apk "$host:$remote/artifacts/"
fi
status=0
ssh "$terminal" "$host" ". ~/saddle-e2e/env.sh && cd \"\$E2E_ROOT/harness\" && $command" || status=$?
if [[ "$1" == *.py ]]; then
  mkdir -p artifacts/keyboard-e2e
  rsync -a --delete "$host:$remote/artifacts/keyboard-e2e/" artifacts/keyboard-e2e/ || true
fi
exit "$status"
