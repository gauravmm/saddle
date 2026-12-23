#!/usr/bin/env python3
"""Capture illustrated user stories from the separate Android emulator fixture.

With SADDLE_E2E_HOST set, an emulator is booted on that ssh host, the APKs from
tools/build-android-journeys.sh are recorded there, and the emulator is shut down again.

--compare checks the frames against the accepted baseline with reg-cli; --accept replaces the baseline.
The baseline is shared by every worktree of the repository. Both leave the stamp that the ui-journeys
check in tools/governance/ asks for, but only for frames of the UI source as it is now.
"""

import argparse
import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any

from android_emulator import Device, EmulatorError, require_single_pass
from xr_journey_report import confined, output_root, read_confined, validate_flows, write_confined, write_report

PACKAGE = "io.github.gauravmm.saddle.journeys"
RUNNER = f"{PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner"
RECORDER = "io.github.gauravmm.saddle.JourneyRecorder"
RECORDER_METHOD = "record"
FLOWS = Path(__file__).with_name("xr-journeys.json")
TOOLS = Path(__file__).resolve().parent
OUTPUT = Path("artifacts/journeys")
APK = "artifacts/saddle-journeys.apk"
TEST_APK = "artifacts/saddle-journeys-test.apk"
REG_CLI = TOOLS.parent / "node_modules/.bin/reg-cli"
UI_CHECK = TOOLS / "governance/check-ui-journeys.cjs"
RECORDED = "recorded.json"  # flow ID to the UI hash its frames show
REVIEWED = "reviewed.json"  # the stamp that check-ui-journeys.cjs reads
# Two recordings of the same build must give the same pixels, so pin whatever the system draws or times.
PIN_SYSTEM = """
settings put global window_animation_scale 0
settings put global transition_animation_scale 0
settings put global animator_duration_scale 0
cmd connectivity airplane-mode enable
settings put secure icon_blacklist airplane,mobile,wifi
settings put secure theme_customization_overlay_packages '{"android.theme.customization.system_palette":"4285F4","android.theme.customization.color_source":"preset","android.theme.customization.theme_style":"TONAL_SPOT"}'
settings put global auto_time 0
cmd alarm set-timezone UTC
cmd alarm set-time 1767268800000
settings put global sysui_demo_allowed 1
am broadcast -a com.android.systemui.demo -e command enter
am broadcast -a com.android.systemui.demo -e command clock -e hhmm 1200
am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false
"""
# Android's own notices, such as "Serial console enabled", show their age in the notification frame.
SNOOZE_NOTICES = (
    'cmd notification list | while read -r key; do cmd notification snooze --for 86400000 "$key" </dev/null; done'
)
ACCEPT = "python3 tools/record-android-journeys.py --accept"


def record(device: Device, flow: dict[str, Any], output: Path) -> None:
    print(f"Recording {flow['title']}…", flush=True)
    device.run("shell", SNOOZE_NOTICES)
    steps = flow["steps"]
    payload = base64.urlsafe_b64encode(json.dumps(steps).encode()).decode()
    result = device.run(
        "shell",
        "am",
        "instrument",
        "-w",
        "-r",
        "-e",
        "class",
        RECORDER,
        "-e",
        "flow",
        flow["id"],
        "-e",
        "steps",
        payload,
        RUNNER,
        timeout=180,
    )
    try:
        require_single_pass(result, RECORDER, RECORDER_METHOD)
    except EmulatorError as error:
        raise EmulatorError(f"Recorder interrupted for {flow['id']}: {error}") from None
    for i, step in enumerate(steps):
        remote = f"/sdcard/Android/data/{PACKAGE}/files/frame-{i}.png"
        data = device.read("exec-out", "cat", remote)
        if not data.startswith(b"\x89PNG"):
            raise EmulatorError(f"Could not retrieve frame {i} from {remote}")
        controls = device.read("exec-out", "cat", remote.removesuffix(".png") + ".ui.json")
        if not isinstance(json.loads(controls).get("visible"), list):
            raise EmulatorError(f"Invalid UI coverage for frame {i}")
        write_confined(output, step["image"], ".png", data)
        write_confined(output, step["image"].removesuffix(".png") + ".ui.json", ".json", controls)


def record_remotely(flows: list[dict[str, Any]]) -> None:
    os.environ["SADDLE_E2E_SUITE"] = "journeys"
    emulator = TOOLS / "e2e-emulator.sh"
    started = subprocess.run([emulator, "start"], stdout=subprocess.PIPE, text=True, check=True)
    try:
        command = [TOOLS / "e2e-remote.sh", "tools/record-android-journeys.py"]
        command += ["--serial", started.stdout.split()[0]]
        command += ["--apk", APK, "--test-apk", TEST_APK]
        for flow in flows:
            command += ["--flow", flow["id"]]
        subprocess.run(command, check=True)
    finally:
        subprocess.run([emulator, "stop"], check=True)


def check_destinations(output_dir: Path, flows: list[dict[str, Any]]) -> Path:
    """Confine index.html, PNGs and control reports to the output directory before any ADB call or file write."""
    output = output_root(output_dir)
    confined(output, "index.html", ".html")
    for flow in flows:
        for step in flow["steps"]:
            confined(output, step["image"], ".png")
            confined(output, step["image"].removesuffix(".png") + ".ui.json", ".json")
    return output


def name_frames(flows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for flow in flows:
        for i, step in enumerate(flow["steps"], 1):
            step["image"] = f"{flow['id']}-{i:02}.png"
    return flows


def ui_hashes() -> dict[str, str]:
    """The working tree's UI hashes: `inputs` for all of them, `app` for those built into the APK."""
    result = subprocess.run(["node", UI_CHECK, "--hash"], capture_output=True, text=True, check=True)
    return json.loads(result.stdout)


def baseline_dir() -> Path:
    command = ["git", "-C", TOOLS, "rev-parse", "--path-format=absolute", "--git-common-dir"]
    common = subprocess.run(command, capture_output=True, text=True, check=True).stdout.strip()
    return output_root(Path(common) / "saddle-journeys/baseline")


def recordable_inputs(apk: str | None) -> str | None:
    """The UI hash that frames from this APK will show, or None if it was not built from the current source."""
    built = Path(f"{apk}.inputs")
    if not apk or not built.is_file():
        return None
    current = ui_hashes()
    return current["inputs"] if built.read_text(encoding="utf-8").strip() == current["app"] else None


def recorded_flows(output: Path) -> dict[str, str]:
    path = confined(output, RECORDED, ".json")
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def note_recorded(output: Path, flows: list[dict[str, Any]], inputs: str | None) -> None:
    """Record which UI state these flows' frames show; None while they are being replaced."""
    recorded = {key: value for key, value in recorded_flows(output).items() if key not in {f["id"] for f in flows}}
    if inputs:
        recorded.update({flow["id"]: inputs for flow in flows})
    elif not (output / RECORDED).exists():
        return
    write_confined(output, RECORDED, ".json", json.dumps(recorded, indent=2).encode())


def stale_flows(output: Path, flows: list[dict[str, Any]], inputs: str) -> list[str]:
    recorded = recorded_flows(output)
    return [flow["id"] for flow in flows if recorded.get(flow["id"]) != inputs]


def stamp(output: Path, inputs: str) -> None:
    write_confined(output, REVIEWED, ".json", json.dumps({"inputs": inputs}).encode())


def copy_frames(source: Path, target: Path, names: list[str]) -> None:
    """Replace target with the named frames that exist in source."""
    frames = {name: read_confined(source, name, ".png") for name in names if (source / name).is_file()}
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    for name, data in frames.items():
        write_confined(target, name, ".png", data)


def frame_names(flows: list[dict[str, Any]]) -> list[str]:
    return [step["image"] for flow in flows for step in flow["steps"]]


def accept(output: Path, flows: list[dict[str, Any]]) -> None:
    inputs = ui_hashes()["inputs"]
    if stale := stale_flows(output, flows, inputs):
        raise ValueError(
            f"Not accepted: rebuild and record first. Not recorded from the current UI: {', '.join(stale)}"
        )
    names = frame_names(flows)
    if missing := [name for name in names if not (output / name).is_file()]:
        raise ValueError(f"Not accepted: missing {', '.join(missing)}")
    baseline = baseline_dir()
    copy_frames(output, baseline, names)
    stamp(output, inputs)
    print(f"Accepted {len(names)} frames as the baseline in {baseline}")


def compare(output: Path, flows: list[dict[str, Any]]) -> bool:
    """Compare every current frame with the baseline, and stamp the UI state if they all match."""
    baseline = baseline_dir()
    accepted = sorted(path.name for path in baseline.glob("*.png"))
    if not accepted:
        raise ValueError(f"No baseline in {baseline}. To accept the current frames: {ACCEPT}")
    if not REG_CLI.is_file():
        raise ValueError("reg-cli is not installed; run npm ci")
    diff = output_root(output.with_name(f"{output.name}-diff"))
    if diff.exists():
        shutil.rmtree(diff)
    # The report links to these copies, so it stays valid after --accept. Frames of a removed step stay out.
    copy_frames(output, diff / "current", frame_names(flows))
    copy_frames(baseline, diff / "baseline", accepted)
    report, result = diff / "index.html", diff / "reg.json"
    command = [REG_CLI, diff / "current", diff / "baseline", diff / "diff", "-R", report, "-J", result, "-E"]
    # The exit status says only that something differs; reg.json says what.
    run = subprocess.run(command, check=False, capture_output=True, text=True)
    if not result.is_file():
        raise ValueError(f"reg-cli failed: {run.stderr or run.stdout}")
    items = json.loads(result.read_text(encoding="utf-8"))
    counts: list[str] = []
    for label, key in (("changed", "failedItems"), ("new", "newItems"), ("deleted", "deletedItems")):
        counts.append(f"{len(items[key])} {label}")
        for name in items[key]:
            print(f"  {label}: {name}")
    print(f"Compared with the baseline: {', '.join(counts)}, {len(items['passedItems'])} passed")
    print(report)
    if items["failedItems"] or items["newItems"] or items["deletedItems"]:
        confined(output, REVIEWED, ".json").unlink(missing_ok=True)
        print(f"Look at the changes in the report. If they are all intended: {ACCEPT}")
        return False
    inputs = ui_hashes()["inputs"]
    if stale := stale_flows(output, flows, inputs):
        print(f"Not marked as reviewed. Not recorded from the current UI: {', '.join(stale)}")
    else:
        stamp(output, inputs)
    return True


def record_locally(args: argparse.Namespace, output: Path, flows: list[dict[str, Any]]) -> None:
    device = Device(args.adb, args.serial, args.port)
    device.verify_emulator()
    device.run("shell", PIN_SYSTEM)
    if args.apk:
        device.install(args.apk)
        device.install(args.test_apk)
        if int(device.run("shell", "getprop", "ro.build.version.sdk")) >= 33:
            device.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    output.mkdir(parents=True, exist_ok=True)
    output = output_root(args.output)
    for flow in flows:
        record(device, flow, output)


def record_flows(args: argparse.Namespace, output: Path, flows: list[dict[str, Any]], remote: bool) -> None:
    """Record the flows, and beside the frames note the UI state they show."""

    def capture() -> None:
        if remote:
            record_remotely(flows)
        else:
            record_locally(args, output, flows)

    # The copy of tools/ on SADDLE_E2E_HOST has no repository; the caller keeps the record there.
    if not (TOOLS.parent / ".git").exists():
        capture()
        return
    inputs = recordable_inputs(APK if remote else args.apk)
    if not inputs:
        stale = "The APK was not built from the current UI source; run tools/build-android-journeys.sh"
        if args.compare:
            raise ValueError(stale)
        print(f"Warning: {stale}. These frames cannot be accepted.")
    output.mkdir(parents=True, exist_ok=True)
    note_recorded(output, flows, None)
    capture()
    note_recorded(output, flows, inputs)


def main() -> None:
    flows = json.loads(FLOWS.read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__)
    try:
        flows = validate_flows(flows)
    except ValueError as error:
        parser.error(f"{FLOWS.name}: {error}")
    parser.add_argument("--serial")
    parser.add_argument("--report-only", action="store_true", help="Rebuild the storyboard using existing PNGs")
    after = parser.add_mutually_exclusive_group()
    after.add_argument("--compare", action="store_true", help="Then compare every frame with the baseline")
    after.add_argument("--accept", action="store_true", help="Make the existing PNGs the baseline, without recording")
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--port", type=int)
    parser.add_argument("--apk")
    parser.add_argument("--test-apk")
    parser.add_argument("--flow", choices=[item["id"] for item in flows], action="append")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    recording = not (args.report_only or args.accept)
    remote = bool(os.environ.get("SADDLE_E2E_HOST")) and recording
    if remote and (
        args.serial or args.apk or args.test_apk or args.port or args.output.resolve() != TOOLS.parent / OUTPUT
    ):
        parser.error("With SADDLE_E2E_HOST set, only --flow and --compare apply, from the repository root")
    if not remote and recording and not re.fullmatch(r"emulator-[0-9]+", args.serial or ""):
        parser.error("Select an emulator-NNNN serial")
    if bool(args.apk) != bool(args.test_apk):
        parser.error("Supply both journey APKs or neither")
    every = name_frames(flows)
    if args.flow:
        flows = [item for item in flows if item["id"] in args.flow]
    try:
        output = check_destinations(args.output, flows)
        if args.accept:
            accept(output, every)
            return
        if recording:
            record_flows(args, output, flows, remote)
        # A partial run still reports every flow whose frames are already there.
        shown = [f for f in every if f in flows or all((output / s["image"]).is_file() for s in f["steps"])]
        write_report(output, shown)
        print(output / "index.html")
        if args.compare and not compare(output, every):
            parser.exit(1)
    except (EmulatorError, OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
