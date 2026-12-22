#!/usr/bin/env python3
"""Capture illustrated user stories from the separate Android emulator fixture.

With SADDLE_E2E_HOST set, an emulator is booted on that ssh host, the APKs from
tools/build-android-journeys.sh are recorded there, and the emulator is shut down again.
"""

import argparse
import base64
import json
import os
from pathlib import Path
import re
import subprocess
from typing import Any

from android_emulator import Device, EmulatorError, require_single_pass
from xr_journey_report import confined, output_root, validate_flows, write_confined, write_report

PACKAGE = "io.github.gauravmm.saddle.journeys"
RUNNER = f"{PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner"
RECORDER = "io.github.gauravmm.saddle.JourneyRecorder"
RECORDER_METHOD = "record"
FLOWS = Path(__file__).with_name("xr-journeys.json")
TOOLS = Path(__file__).resolve().parent
OUTPUT = Path("artifacts/journeys")


def record(device: Device, flow: dict[str, Any], output: Path) -> None:
    print(f"Recording {flow['title']}…", flush=True)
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
        write_confined(output, step["image"], ".png", data)


def record_remotely(flows: list[dict[str, Any]]) -> None:
    os.environ["SADDLE_E2E_SUITE"] = "journeys"
    emulator = TOOLS / "e2e-emulator.sh"
    started = subprocess.run([emulator, "start"], stdout=subprocess.PIPE, text=True, check=True)
    try:
        command = [TOOLS / "e2e-remote.sh", "tools/record-android-journeys.py"]
        command += ["--serial", started.stdout.split()[0]]
        command += ["--apk", "artifacts/saddle-journeys.apk", "--test-apk", "artifacts/saddle-journeys-test.apk"]
        for flow in flows:
            command += ["--flow", flow["id"]]
        subprocess.run(command, check=True)
    finally:
        subprocess.run([emulator, "stop"], check=True)


def check_destinations(output_dir: Path, flows: list[dict[str, Any]]) -> Path:
    """Confine index.html and every PNG to the output directory before any ADB call or file write."""
    output = output_root(output_dir)
    confined(output, "index.html", ".html")
    for flow in flows:
        for step in flow["steps"]:
            confined(output, step["image"], ".png")
    return output


def name_frames(flows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for flow in flows:
        for i, step in enumerate(flow["steps"], 1):
            step["image"] = f"{flow['id']}-{i:02}.png"
    return flows


def main() -> None:
    flows = json.loads(FLOWS.read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__)
    try:
        flows = validate_flows(flows)
    except ValueError as error:
        parser.error(f"{FLOWS.name}: {error}")
    parser.add_argument("--serial")
    parser.add_argument("--report-only", action="store_true", help="Rebuild the storyboard using existing PNGs")
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--port", type=int)
    parser.add_argument("--apk")
    parser.add_argument("--test-apk")
    parser.add_argument("--flow", choices=[item["id"] for item in flows], action="append")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    remote = bool(os.environ.get("SADDLE_E2E_HOST")) and not args.report_only
    if remote and (
        args.serial or args.apk or args.test_apk or args.port or args.output.resolve() != TOOLS.parent / OUTPUT
    ):
        parser.error("With SADDLE_E2E_HOST set, only --flow applies, from the repository root")
    if not remote and not args.report_only and not re.fullmatch(r"emulator-[0-9]+", args.serial or ""):
        parser.error("Select an emulator-NNNN serial")
    if bool(args.apk) != bool(args.test_apk):
        parser.error("Supply both journey APKs or neither")
    every = name_frames(flows)
    if args.flow:
        flows = [item for item in flows if item["id"] in args.flow]
    try:
        output = check_destinations(args.output, flows)
        if remote:
            record_remotely(flows)
        elif not args.report_only:
            device = Device(args.adb, args.serial, args.port)
            device.verify_emulator()
            if args.apk:
                device.install(args.apk)
                device.install(args.test_apk)
                if int(device.run("shell", "getprop", "ro.build.version.sdk")) >= 33:
                    device.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
            output.mkdir(parents=True, exist_ok=True)
            output = output_root(args.output)
            for flow in flows:
                record(device, flow, output)
        # A partial run still reports every flow whose frames are already there.
        shown = [f for f in every if f in flows or all((output / s["image"]).is_file() for s in f["steps"])]
        write_report(output, shown)
        print(output / "index.html")
    except (EmulatorError, OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
