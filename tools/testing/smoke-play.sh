#!/usr/bin/env bash
# Boot a disposable 16 KB emulator on the Apple Silicon test host, independently
# of the keyboard and journey AVDs. Install the APK reconstructed from the AAB.
set -euo pipefail
cd "$(dirname "$0")/../.."
source tools/builds/play-config.sh
host=${SADDLE_E2E_HOST:?Set SADDLE_E2E_HOST to the simulator host}
remote=$(ssh "$host" 'mktemp -d /tmp/saddle-smoke.XXXXXXXX')
[[ "$remote" =~ ^/tmp/saddle-smoke\.[A-Za-z0-9]+$ ]]
trap 'ssh "$host" "rm -r -- $remote"' EXIT
scp -q "$release/universal.apk" "$host:$remote/"
ssh "$host" "cd $remote && . ~/saddle-e2e/env.sh && bash -s" <<'REMOTE'
set -eo pipefail
smoke() {
export ANDROID_AVD_HOME="$PWD/avd" ANDROID_ADB_SERVER_PORT=5139 ADB_LOCAL_TRANSPORT_MAX_PORT=5553
mkdir "$ANDROID_AVD_HOME"
image='system-images;android-36;google_apis_ps16k;arm64-v8a'
bin="$ANDROID_HOME/cmdline-tools/latest/bin"
if [[ ! -d "$ANDROID_HOME/system-images/android-36/google_apis_ps16k/arm64-v8a" ]]; then
  "$bin/sdkmanager" "$image"
fi
echo no | "$bin/avdmanager" create avd --name saddle_play_16k --package "$image" --device medium_phone >/dev/null
adb="$ANDROID_HOME/platform-tools/adb"
device() { "$adb" -s emulator-5610 "$@"; }
"$adb" start-server
"$ANDROID_HOME/emulator/emulator" -avd saddle_play_16k -port 5610 -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu host -no-metrics -accel on -cores 4 -memory 3072 -camera-back none -camera-front none > boot.log 2>&1 </dev/null &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; "$adb" kill-server' EXIT
for i in {1..240}; do
  kill -0 "$pid" || { tail -30 boot.log; exit 1; }
  if [[ "$(device shell getprop sys.boot_completed 2>/dev/null)" == 1 ]]; then break; fi
  sleep 1
done
test "$(device shell getconf PAGE_SIZE)" = 16384
device shell input keyevent 82
device install universal.apk
device shell pm grant com.gauravmanek.saddle android.permission.POST_NOTIFICATIONS
package=com.gauravmanek.saddle
device shell am start -W -n "$package/.MainActivity"
sleep 10
device shell pidof "$package"
device shell dumpsys package "$package" | grep -E 'versionCode=|versionName='
device shell uiautomator dump /sdcard/view.xml
device exec-out cat /sdcard/view.xml > view.xml
device exec-out screencap -p > smoke.png
grep -q 'content-desc="Settings"' view.xml
echo 'Saddle launched on 16 KB Android.'
}
smoke </dev/null
REMOTE
scp -q "$host:$remote/smoke.png" "$release/smoke.png"
