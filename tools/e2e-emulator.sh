#!/usr/bin/env bash
# Boot the headless emulator the end-to-end tests use, locally and in CI.
#   tools/e2e-emulator.sh start   install the image if needed, boot, wait until usable, print the serial
#   tools/e2e-emulator.sh stop    shut down the emulator this script started
# Only this script's emulator is touched; other running emulators are left alone.
set -euo pipefail

IMAGE="system-images;android-36;google_apis;x86_64"
IMAGE_DIR="system-images/android-36/google_apis/x86_64"
DEVICE=medium_phone
AVD=saddle-e2e-api36
PORT="${SADDLE_E2E_PORT:-5580}" # console port; the serial is emulator-$PORT
SERIAL="emulator-$PORT"
CORES="${SADDLE_E2E_CORES:-2}"
MEMORY="${SADDLE_E2E_MEMORY:-3072}" # MB

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
state="${SADDLE_E2E_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/saddle-e2e}"
export ANDROID_AVD_HOME="$state/avd"
bin="$ANDROID_HOME/cmdline-tools/latest/bin"
adb="$ANDROID_HOME/platform-tools/adb"
log="$state/emulator-$PORT.log"

# The qemu process is identified by its exact arguments: /proc/PID/exe is unreadable
# for a process started through sg.
is_ours() {
  local words=()
  mapfile -d '' -t words 2>/dev/null <"/proc/$1/cmdline" || return 1
  [[ "${words[0]:-}" == "$ANDROID_HOME/emulator/qemu/"* && "${words[*]}" == *" -avd $AVD -port $PORT "* ]]
}

find_emulator() {
  local dir
  for dir in /proc/[0-9]*; do
    if is_ours "${dir#/proc/}"; then
      echo "${dir#/proc/}"
      return
    fi
  done
}

listed() {
  "$adb" devices | grep -q "^${SERIAL}[[:space:]]"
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

start() {
  local launch=() group=()
  if [[ -x "$HOME/.local/bin/agent-run" ]]; then
    launch=("$HOME/.local/bin/agent-run" --emulator)
  fi
  # A shell opened before `usermod -aG kvm` lacks the group even though the account has it.
  if [[ ! -w /dev/kvm ]]; then
    if ! id -nG "$(id -un)" | tr ' ' '\n' | grep -qx kvm; then
      echo "error: /dev/kvm is not writable. Add your account: sudo usermod -aG kvm $(id -un)" >&2
      exit 1
    fi
    group=(sg kvm -c)
  fi
  if [[ -n "$(find_emulator)" ]]; then
    echo "error: already running; stop it first" >&2
    exit 1
  fi
  if listed; then
    echo "error: $SERIAL is already in use by another emulator; set SADDLE_E2E_PORT" >&2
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
  echo no | "$bin/avdmanager" create avd --force --name "$AVD" --package "$IMAGE" --device "$DEVICE" >/dev/null
  # hw.keyboard=no makes Android use the on-screen keyboard, as a phone does.
  {
    echo "hw.keyboard=no"
    echo "disk.dataPartition.size=6G"
  } >>"$ANDROID_AVD_HOME/$AVD.avd/config.ini"
  # -accel on fails instead of falling back to software emulation.
  local command=("$ANDROID_HOME/emulator/emulator" -avd "$AVD" -port "$PORT" -no-window -no-audio
    -no-boot-anim -no-snapshot -wipe-data -no-metrics -gpu swiftshader_indirect -accel on
    -cores "$CORES" -memory "$MEMORY" -camera-back none -camera-front none)
  if ((${#group[@]})); then
    command=("${group[@]}" "exec $(printf '%q ' "${command[@]}")")
  fi
  setsid nohup "${launch[@]}" "${command[@]}" >"$log" 2>&1 </dev/null &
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

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  *)
    sed -n '2,5p' "$0" >&2
    exit 2
    ;;
esac
