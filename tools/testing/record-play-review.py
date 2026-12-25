#!/usr/bin/env python3
"""Record Google Play service demonstrations on an isolated API 36 phone.

SADDLE_E2E_HOST=fervir python3 tools/testing/record-play-review.py --release-apk path/to/universal.apk
Omit --release-apk to rehearse with the ARM64 keyboard E2E build.
"""

import argparse
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
from tempfile import TemporaryDirectory
import time

from android_emulator import Device, EmulatorError
from keyboard_e2e.app import App
from keyboard_e2e.backend import Backend, build_image, docker
from keyboard_e2e.phone import PACKAGE, Phone
from keyboard_e2e.screen import Node, Screen
from keyboard_e2e.wait import wait_until
from xr_journey_report import confined, output_root, read_confined, write_confined

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parents[1]
ARTIFACTS = ROOT / "artifacts"
STAGING = ARTIFACTS / "play-review"
RELEASE = "com.gauravmanek.saddle"
ARCHIVE = "Terrain.bin"
START = "Start background monitoring"
CONNECTED = "1 host connected"
VIDEOS = ("ssh-monitoring.mp4", "sftp-download.mp4")
SHOTS = ("git", "sftp")

# A small working tree for the live Git diff and file browser. The large SFTP
# payload is sparse, so the recorder need not ship or preallocate a dataset.
PROJECT = r"""
set -eu
mkdir Atlas
cd Atlas
git init -q -b main
mkdir assets docs src
printf '# Atlas\n\nOffline trail maps and elevation profiles.\n' > README.md
cat > route.ts <<'BEFORE'
type Trail = {
  name: string
  distance: number
  ascent: number
}

export function routeTime(trail: Trail) {
  const pace = 5
  return trail.distance / pace
}

export function label(trail: Trail) {
  return trail.name
}
BEFORE
printf '{"name": "atlas", "version": "1.0.0"}\n' > package.json
echo Terrain.bin > .gitignore
git add .
git -c user.name=Alex -c user.email=alex@example.org commit -qm 'Estimate trail duration'
sed -i 's/const pace = 5/const pace = 4/; s/  return trail.distance \/ pace/  const walk = trail.distance \/ pace\n  const climb = trail.ascent \/ 600\n  return walk + climb/; s/return trail.name/const hours = routeTime(trail).toFixed(1)\n  return `${trail.name} · ${hours} h`/' route.ts
truncate -s 96M Terrain.bin
touch -t 202601021200 assets docs src package.json README.md route.ts Terrain.bin
"""


def tap(phone: Phone, label: str) -> None:
    # Multiple Android file picker rows share a resource ID.
    phone.by_label(label)
    time.sleep(1)
    phone.hold(*phone.by_label(label).center, 140)


def leave_app(phone: Phone, package: str) -> None:
    phone.shell("input keyevent KEYCODE_HOME")
    wait_until("Saddle loses focus", lambda: package not in phone.shell("dumpsys window | grep mCurrentFocus"), 10)
    time.sleep(2)


def snooze_emulator_notices(phone: Phone) -> None:
    # A fresh API 36 AVD posts serial-console and notification-cooldown tips.
    # Leave Saddle's own messages and Android's notification settings intact.
    phone.shell(
        "cmd notification list | grep -E '[|](android[|]55|com.android.systemui[|]76)[|]' | "
        'while read -r key; do cmd notification snooze --for 86400000 "$key" </dev/null; done'
    )


@contextmanager
def movie(phone: Phone, name: str) -> Iterator[None]:
    path = "/data/local/tmp/play-review.mp4"
    command = f"echo $$; exec screenrecord --size 720x1600 --bit-rate 6000000 {path}"
    with subprocess.Popen([*phone.device.command, "shell", command], stdout=subprocess.PIPE, text=True) as proc:
        assert proc.stdout
        pid = int(proc.stdout.readline())
        try:
            time.sleep(1.8)
            yield
            time.sleep(2)
        finally:
            if proc.poll() is None:
                phone.shell(f"kill -INT {pid}")
            proc.wait(timeout=20)
    data = phone.device.read("exec-out", "cat", path)
    phone.shell(f"rm {path}")
    if proc.returncode or data[4:8] != b"ftyp" or b"moov" not in data:
        raise EmulatorError(f"Android did not finalize {name}")
    write_confined(STAGING, name, ".mp4", data)


def shade(phone: Phone, title: str) -> None:
    width, height = phone.size()
    phone.swipe(width // 2, 1, width // 2, height * 2 // 3)
    phone.by_label(title)
    time.sleep(1.3)
    row = phone.by_label(title)
    for node in phone.nodes():
        if node.label == "Expand" and abs(node.center[1] - row.center[1]) < 100:
            phone.hold(*node.center, 150)
            break


def monitoring(app: App, package: str) -> None:
    phone = app.phone
    app.backend.report_status("t2", "working")
    phone.wait_for("working agent", lambda n: "t2 terminal" in n.label and "Working" in n.label)
    with movie(phone, VIDEOS[0]):
        tap(phone, "Settings")
        tap(phone, "Notifications")
        time.sleep(1)
        if not any(n.visible and START in (n.label, n.text) and n.center[1] < 1700 for n in phone.nodes()):
            phone.scroll_down()
        phone.by_label(START)
        tap(phone, "Regular")
        time.sleep(2)
        tap(phone, START)
        phone.by_label("Stop background monitoring")
        time.sleep(2)
        leave_app(phone, package)
        app.backend.report_status("t2", "blocked")
        wait_until("Android posts an agent alert", lambda: f"|{package}|0|" in phone.shell("cmd notification list"), 20)
        time.sleep(3)
        snooze_emulator_notices(phone)
        shade(phone, CONNECTED)
        phone.wait_for("blocked count", lambda n: "1 blocked session" in n.text)
        time.sleep(3)
        x, y = phone.by_label(CONNECTED).center
        phone.swipe(x, y, phone.size()[0] - 1, y)
        wait_until("monitoring pauses", lambda: f"|{package}|1937|" not in phone.shell("cmd notification list"), 10)
        time.sleep(1)
        return_to_app(phone)
        phone.by_label(START)


def return_to_app(phone: Phone) -> None:
    phone.shell("cmd statusbar collapse")
    time.sleep(0.6)
    phone.shell("input keyevent KEYCODE_APP_SWITCH")
    time.sleep(1.2)
    width, height = phone.size()
    phone.tap_at(width // 2, height // 2)


def screenshot(phone: Phone, name: str) -> None:
    time.sleep(1.5)
    write_confined(STAGING, name + "-01.png", ".png", phone.device.read("exec-out", "screencap", "-p"))


def project(app: App) -> None:
    phone = app.phone
    phone.shell("settings put global sysui_demo_allowed 1; settings put secure icon_blacklist airplane,mobile,wifi")
    for command in ("enter", "clock -e hhmm 1200", "battery -e level 100 -e plugged false"):
        phone.shell(f"am broadcast -a com.android.systemui.demo -e command {command}")
    app.open_terminal()
    app.enter("compose")
    tap(phone, "Open remote files")
    tap(phone, "Open Atlas directory")
    phone.by_label("Toggle Git diff mode")
    screenshot(phone, "sftp")
    tap(phone, "Toggle Git diff mode")
    tap(phone, "Open Git diff for route.ts")
    phone.by_label("Show patch details")
    screenshot(phone, "git")
    phone.back_key()
    tap(phone, "Toggle Git diff mode")
    phone.shell("am broadcast -a com.android.systemui.demo -e command exit; settings delete secure icon_blacklist")


def downloaded_bytes(node: Node) -> float:
    # Android Formatter uses decimal units in the English API 36 notification.
    if node.id == "android:id/big_text" and node.text.startswith(ARCHIVE):
        size = re.search(r"Downloading over SSH · (\d+(?:\.\d+)?)\s+(B|kB|MB) / ", node.text)
        if size:
            return float(size[1]) * {"B": 1, "kB": 1000, "MB": 1000000}[size[2]]
    return 0


def download(phone: Phone, package: str) -> None:
    phone.by_label(f"Open {ARCHIVE} file")
    with movie(phone, VIDEOS[1]):
        tap(phone, f"Open {ARCHIVE} file")
        tap(phone, "Download file")
        tap(phone, "Documents")
        tap(phone, "USE THIS FOLDER")
        tap(phone, "ALLOW")
        phone.by_label("Downloading over SSH")
        time.sleep(3)
        leave_app(phone, package)
        shade(phone, "SFTP downloads")
        first = downloaded_bytes(phone.wait_for("SFTP progress", lambda n: downloaded_bytes(n) > 0, 15))
        time.sleep(3)
        phone.wait_for("increased background progress", lambda n: downloaded_bytes(n) > first, 12)
        tap(phone, "Cancel")
        wait_until("download stops", lambda: f"|{package}|413|" not in phone.shell("cmd notification list"), 10)
        time.sleep(1)
        return_to_app(phone)
        phone.by_label("Download cancelled")


def capture(device: Device, package: str) -> None:
    device.verify_emulator()
    device.install(str(ARTIFACTS / "review.apk"))
    build_image()
    STAGING.mkdir(exist_ok=True)
    with Backend() as backend, Screen(device) as screen:
        phone = Phone(device, screen)
        app = App(phone, backend)
        docker("exec", "-u", "saddle", "-w", "/home/saddle", backend.container, "sh", "-c", PROJECT)
        device.run("reverse", f"tcp:{backend.port}", f"tcp:{backend.port}")
        snooze_emulator_notices(phone)
        phone.shell(f"pm grant {package} android.permission.POST_NOTIFICATIONS")
        phone.shell(f"am start -W -n {package}/{RELEASE}.MainActivity")
        app.add_host("127.0.0.1", backend.port, backend.password)
        project(app)
        phone.shell("settings put system show_touches 1")
        download(phone, package)
        tap(phone, "Close remote files")
        phone.by_id("terminal-surface")
        time.sleep(1)
        app.enter("hidden")
        app.to_herd()
        monitoring(app, package)


def worker(package: str) -> None:
    emulator = TOOLS / "e2e-emulator.sh"
    if subprocess.check_output([emulator, "list"]).strip():
        raise EmulatorError("Finish the keyboard test run before recording. Review requires a fresh emulator.")
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    signal.signal(signal.SIGHUP, signal.default_int_handler)
    try:
        serial = subprocess.check_output(
            [emulator, "start"], text=True, env={**os.environ, "SADDLE_E2E_SHARDS": "1"}
        ).strip()
        capture(Device("adb", serial), package)
    finally:
        subprocess.run([emulator, "stop"], check=True)


def release_directory() -> Path:
    app = ROOT / "apps/saddle"
    version = json.loads((app / "package.json").read_text())["version"]
    code = re.search(r"(?m)^\s*versionCode\s*=\s*(\d+)\s*$", (app / "android/app/build.gradle").read_text())
    if not code or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Invalid Android release version")
    return output_root(output_root(ARTIFACTS / "google-play") / f"{version}-{code[1]}")


def apk_digest(apk: Path) -> str:
    with apk.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def release_inputs(apk: Path) -> tuple[str, str]:
    stamp = json.loads(read_confined(apk.parent, apk.name + ".inputs", ".inputs"))
    digest = apk_digest(apk)
    hashes = json.loads(subprocess.check_output(["node", ROOT / "tools/governance/check-ui-journeys.cjs", "--hash"]))
    if stamp["app"] != hashes["app"] or stamp["sha256"] != digest:
        raise ValueError("APK or UI source differs from the release build")
    return digest, hashes["inputs"]


def save_release(ui: str) -> None:
    # Prepare the full set before replacing anything. Roll back each rename
    # if another file can't be installed, including the provenance stamp.
    videos = output_root(release_directory() / "review-videos")
    shots = output_root(ARTIFACTS / "journeys-play-live")
    videos.mkdir(parents=True, exist_ok=True)
    shots.mkdir(exist_ok=True)
    files = [confined(videos, name, ".mp4") for name in VIDEOS]
    files.extend(confined(shots, name + "-01.png", ".png") for name in SHOTS)
    files.append(confined(shots, "recorded.json", ".json"))
    with TemporaryDirectory(dir=ARTIFACTS) as work, ExitStack() as rollback:
        staged = Path(work)
        for path in files[:-1]:
            data = read_confined(STAGING, path.name, path.suffix)
            if not data:
                raise ValueError(f"Empty {path.name}")
            (staged / path.name).write_bytes(data)
        (staged / "recorded.json").write_text(json.dumps(dict.fromkeys(SHOTS, ui)) + "\n")
        for path in files:
            if path.exists():
                previous = path.replace(staged / (path.name + ".before"))
                rollback.callback(previous.replace, path)
            else:
                rollback.callback(path.unlink, missing_ok=True)
            (staged / path.name).replace(path)
        rollback.pop_all()
    print(videos, shots, sep="\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-apk", type=Path)
    parser.add_argument("--worker", choices=[RELEASE, PACKAGE], help=argparse.SUPPRESS)
    parser.add_argument("--digest", help=argparse.SUPPRESS)
    options = parser.parse_args()
    if options.worker:
        if apk_digest(ARTIFACTS / "review.apk") != options.digest:
            parser.error("Transferred APK differs from the local build")
        worker(options.worker)
        return
    apk = options.release_apk or ARTIFACTS / "saddle-e2e-arm64-v8a.apk"
    package = RELEASE if options.release_apk else PACKAGE
    if not apk.is_file() or not os.getenv("SADDLE_E2E_HOST"):
        parser.error("Set SADDLE_E2E_HOST and build the APK first")
    original = release_inputs(apk) if options.release_apk else None
    output_root(STAGING)
    if not (ARTIFACTS / "keyboard-e2e-screen.apk").is_file():
        subprocess.run([TOOLS.parent / "builds/build-e2e-screen.sh"], check=True)
    subprocess.run(
        [
            TOOLS / "e2e-remote.sh",
            "tools/testing/record-play-review.py",
            "--worker",
            package,
            "--digest",
            original[0] if original else apk_digest(apk),
        ],
        env={**os.environ, "SADDLE_E2E_SUITE": "play-review", "SADDLE_PLAY_APK": str(apk.resolve())},
        check=True,
    )
    if not options.release_apk:
        print(f"Rehearsal only. See {STAGING}.")
        return
    current = release_inputs(apk)
    if current != original:
        raise ValueError("Release inputs changed while recording")
    save_release(current[1])


if __name__ == "__main__":
    main()
