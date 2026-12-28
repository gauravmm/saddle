#!/usr/bin/env bash
# Boot the headless emulators the end-to-end tests use: here or on SADDLE_E2E_HOST.
#   tools/testing/e2e-emulator.sh start   install the image if needed, boot, wait until usable, print the serials
#                                         fails with the amounts if there is not enough free memory
#   tools/testing/e2e-emulator.sh list    print the serials of the running ones
#   tools/testing/e2e-emulator.sh stop    shut down the emulators this script started
# SADDLE_E2E_SHARDS sets how many, memory permitting. Other running emulators are left alone.
# SADDLE_E2E_SUITE=journeys boots one for recording the user journeys, without the container VM.
# SADDLE_E2E_SUITE=journeys-unfolded gives that disposable emulator a flat inner display.
set -euo pipefail

if [[ -n "${SADDLE_E2E_HOST:-}" ]]; then exec "$(dirname "$0")/e2e-remote.sh" tools/testing/e2e-emulator.sh "$@"; fi

# Linux renders in software, as CI must. An Apple Silicon Mac has a GPU and faster cores.
system="$(uname -s)"
if [[ "$system" == Darwin ]]; then
  ABI=arm64-v8a CORES=4 GPU=host
else
  ABI=x86_64 CORES=2 GPU=swiftshader_indirect
fi
IMAGE="system-images;android-36;google_apis;$ABI"
IMAGE_DIR="system-images/android-36/google_apis/$ABI"
DEVICE=medium_phone
suite="${SADDLE_E2E_SUITE:-keyboard}"
if [[ "$suite" == journeys || "$suite" == journeys-unfolded ]]; then
  AVD_PREFIX=saddle-journeys-api36 port=5600
else
  AVD_PREFIX=saddle-e2e-api36 port=5580
fi
FIRST_PORT="${SADDLE_E2E_PORT:-$port}" # console port of the first; the serial is emulator-PORT
CORES="${SADDLE_E2E_CORES:-$CORES}"
GPU="${SADDLE_E2E_GPU:-$GPU}"
MEMORY="${SADDLE_E2E_MEMORY:-3072}" # MB

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
state="${SADDLE_E2E_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/saddle-e2e}"
export ANDROID_AVD_HOME="$state/avd"
bin="$ANDROID_HOME/cmdline-tools/latest/bin"
adb="$ANDROID_HOME/platform-tools/adb"

# Four on a Mac, three where agent-run caps each emulator, otherwise one.
default_shards() {
  if [[ "$system" == Darwin ]]; then
    echo 4
  elif [[ -x "$HOME/.local/bin/agent-run" ]] && (("$(nproc)" >= 12)); then
    echo 3
  else
    echo 1
  fi
}

available_gb() {
  if [[ "$system" == Darwin ]]; then
    vm_stat | awk '/page size of/ {size = $8} /^Pages (free|inactive|speculative)/ {pages += $NF}
      END {print int(pages * size / 1024 / 1024 / 1024)}'
  else
    awk '/^MemAvailable:/ {print int($2 / 1024 / 1024)}' /proc/meminfo
  fi
}

# One emulator needs 6 GB, and the container VM on a Mac up to 2 GB more. Refuse to start without it.
require_memory() {
  local needed=6 available
  if [[ "$system" == Darwin && "$suite" == keyboard ]]; then needed=8; fi
  available="$(available_gb)"
  if ((available < needed)); then
    echo "error: not enough memory on $(hostname -s) for an emulator: $available GB available, $needed GB needed" >&2
    exit 1
  fi
}

# How many of the wanted emulators fit in memory: one grows to about 5 GB, and each one after the
# first needs 6 GB still available when its turn comes.
affordable_shards() {
  local wanted="$1" available count=1
  available="$(available_gb)"
  while ((count < wanted && available - 5 * count >= 6)); do count=$((count + 1)); done
  if ((count < wanted)); then
    echo "Starting $count of $wanted emulators: only $available GB of memory is available." >&2
  fi
  echo "$count"
}

select_emulator() {
  PORT="$1"
  SERIAL="emulator-$PORT"
  AVD="$AVD_PREFIX-$PORT"
  log="$state/emulator-$PORT.log"
}

# Prints "PID PORT" for each emulator this script started, known by its exact arguments.
running() {
  ps -A -ww -o pid= -o args= | awk -v program="$ANDROID_HOME/emulator/qemu/" -v avd="$AVD_PREFIX-" '
    index($2, program) == 1 && $3 == "-avd" && index($4, avd) == 1 && $5 == "-port" && $4 == avd $6 {print $1, $6}
  ' | sort -n -k 2
}

running_ports() {
  running | cut -d ' ' -f 2
}

find_emulator() {
  running | awk -v port="$PORT" '$2 == port {print $1}'
}

is_ours() {
  [[ "$(find_emulator)" == "$1" ]]
}

listed() {
  [[ "$("$adb" devices)" == *"$SERIAL"$'\t'* ]]
}

stop() {
  local pid
  pid="$(find_emulator)"
  [[ -n "$pid" ]] || return 0
  kill "$pid"
  for _ in $(seq 1 60); do
    # adb keeps listing the serial for a moment after the process has gone.
    if ! is_ours "$pid" && ! listed; then return 0; fi
    sleep 0.5
  done
  if is_ours "$pid"; then kill -KILL "$pid"; fi
}

prepare() {
  # A shell opened before `usermod -aG kvm` lacks the group even though the account has it.
  if [[ "$system" == Linux && ! -w /dev/kvm && " $(id -nG "$(id -un)") " != *" kvm "* ]]; then
    echo "error: /dev/kvm is not writable. Add your account: sudo usermod -aG kvm $(id -un)" >&2
    exit 1
  fi
  mkdir -p "$ANDROID_AVD_HOME"
  # The newer SDK command line tools name the same package with slashes.
  if [[ ! -x "$ANDROID_HOME/emulator/emulator" || ! -f "$ANDROID_HOME/$IMAGE_DIR/system.img" ]]; then
    (yes || true) | "$bin/sdkmanager" --install emulator "$IMAGE" >/dev/null 2>&1 || true
    if [[ ! -f "$ANDROID_HOME/$IMAGE_DIR/system.img" ]]; then
      (yes || true) | "$bin/sdkmanager" --install "$IMAGE_DIR" >/dev/null
    fi
  fi
}

start() {
  # Never expand an empty array: the bash that macOS ships rejects it.
  local launch=(nohup)
  if [[ "$system" == Linux ]]; then launch=(setsid nohup); fi
  if [[ -x "$HOME/.local/bin/agent-run" ]]; then
    launch+=("$HOME/.local/bin/agent-run" --emulator)
  fi
  if [[ -n "$(find_emulator)" ]]; then
    echo "error: already running; stop it first" >&2
    exit 1
  fi
  if listed; then
    echo "error: $SERIAL is already in use by another emulator; set SADDLE_E2E_PORT" >&2
    exit 1
  fi
  echo no | "$bin/avdmanager" create avd --force --name "$AVD" --package "$IMAGE" --device "$DEVICE" >/dev/null
  local config="$ANDROID_AVD_HOME/$AVD.avd/config.ini"
  if [[ "$suite" == journeys-unfolded ]]; then
    # Match the unfolded Find N5's pixel size and logical density before Android boots.
    awk '!/^hw\.lcd\.(width|height|density)[[:space:]]*=/' "$config" >"$config.new"
    printf '%s\n' hw.lcd.width=2248 hw.lcd.height=2480 hw.lcd.density=520 >>"$config.new"
    mv "$config.new" "$config"
  fi
  # hw.keyboard=no makes Android use the on-screen keyboard, as a phone does.
  {
    echo "hw.keyboard=no"
    echo "disk.dataPartition.size=6G"
  } >>"$config"
  # -accel on fails instead of falling back to software emulation.
  local command=("$ANDROID_HOME/emulator/emulator" -avd "$AVD" -port "$PORT" -no-window -no-audio
    -no-boot-anim -no-snapshot -wipe-data -no-metrics -gpu "$GPU" -accel on
    -cores "$CORES" -memory "$MEMORY" -camera-back none -camera-front none)
  # Offline from boot: the on-screen keyboard changes its looks when it has downloaded new settings.
  if [[ "$suite" != keyboard ]]; then command+=(-dns-server 127.0.0.1); fi
  if [[ "$system" == Linux && ! -w /dev/kvm ]]; then
    command=(sg kvm -c "exec $(printf '%q ' "${command[@]}")")
  fi
  "${launch[@]}" "${command[@]}" >"$log" 2>&1 </dev/null &
  local launcher=$!
  for _ in $(seq 1 300); do
    if [[ "$("$adb" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]] &&
      "$adb" -s "$SERIAL" shell pm path android >/dev/null 2>&1; then
      # A slow first boot can raise "System UI isn't responding" over the app under test.
      "$adb" -s "$SERIAL" shell 'settings put global hide_error_dialogs 1; input keyevent 82; svc power stayon true; settings put system screen_off_timeout 1800000'
      echo "$SERIAL"
      return
    fi
    if ! kill -0 "$launcher" 2>/dev/null && [[ -z "$(find_emulator)" ]]; then break; fi
    sleep 1
  done
  tail -n 40 "$log" >&2
  stop
  echo "error: the emulator did not boot" >&2
  exit 1
}

start_all() {
  local shards jobs=() job failed=0
  require_memory
  # The visual recorder uses a single serial even when SSH tests are sharded.
  shards=1
  if [[ "$suite" == keyboard ]]; then
    shards="$(affordable_shards "${SADDLE_E2E_SHARDS:-$(default_shards)}")"
  fi
  prepare
  "$adb" start-server 2>/dev/null
  # Containers need a Linux VM on a Mac.
  if [[ "$system" == Darwin && "$suite" == keyboard ]]; then limactl start --tty=false docker >"$state/lima.log" 2>&1; fi
  for ((shard = 0; shard < shards; shard++)); do
    (
      select_emulator $((FIRST_PORT + 2 * shard))
      start
    ) &
    jobs+=("$!")
  done
  for job in "${jobs[@]}"; do wait "$job" || failed=1; done
  if ((failed)); then
    stop_all
    exit 1
  fi
}

stop_all() {
  local port
  for port in $(running_ports); do
    select_emulator "$port"
    stop
  done
  if [[ "$system" == Darwin ]]; then
    if [[ "$suite" == keyboard ]]; then limactl stop docker >/dev/null 2>&1 || true; fi
    "$adb" kill-server
  fi
}

case "${1:-}" in
  start) start_all ;;
  list) running_ports | sed 's/^/emulator-/' ;;
  stop) stop_all ;;
  *)
    sed -n '2,7p' "$0" >&2
    exit 2
    ;;
esac
