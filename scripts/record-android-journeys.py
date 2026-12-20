#!/usr/bin/env python3
"""Capture illustrated user stories from the separate Android emulator fixture."""

import argparse
import base64
import json
from pathlib import Path
import re
import subprocess

from android_emulator import Device, EmulatorError
from xr_journey_report import write_report

PACKAGE = "io.github.kaminarios.whip.xr.journeys"
RUNNER = f"{PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner"
RECORDER = "io.github.kaminarios.whip.JourneyRecorder"


def record(device, flow, output):
    print(f"Recording {flow['title']}…", flush=True)
    steps = flow["steps"]
    payload = base64.urlsafe_b64encode(json.dumps(steps).encode()).decode()
    result = device.run(
        "shell", "am", "instrument", "-w", "-e", "class", RECORDER,
        "-e", "flow", flow["id"], "-e", "steps", payload, RUNNER, timeout=180,
    )
    if "OK (1 test)" not in result:
        raise EmulatorError(f"Recorder interrupted for {flow['id']}: {result[-2000:]}")
    for i, step in enumerate(steps):
        remote = f"/sdcard/Android/data/{PACKAGE}/files/frame-{i}.png"
        data = subprocess.check_output([*device.command, "exec-out", "cat", remote], timeout=30)
        if not data.startswith(b"\x89PNG"):
            raise EmulatorError(f"Could not retrieve frame {i} from {remote}")
        (output / step["image"]).write_bytes(data)


def main():
    flows = json.loads(Path(__file__).with_name("xr-journeys.json").read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial")
    parser.add_argument("--report-only", action="store_true", help="Rebuild the storyboard using existing PNGs")
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--port", type=int)
    parser.add_argument("--apk")
    parser.add_argument("--test-apk")
    parser.add_argument("--flow", choices=[item["id"] for item in flows], action="append")
    parser.add_argument("--output", type=Path, default=Path("artifacts/journeys"))
    args = parser.parse_args()
    if not args.report_only and not re.fullmatch(r"emulator-[0-9]+", args.serial or ""):
        parser.error("Select an emulator-NNNN serial")
    if bool(args.apk) != bool(args.test_apk):
        parser.error("Supply both journey APKs or neither")
    if args.flow:
        flows = [item for item in flows if item["id"] in args.flow]
    for flow in flows:
        for i, step in enumerate(flow["steps"], 1):
            step["image"] = f"{flow['id']}-{i:02}.png"
    try:
        if not args.report_only:
            device = Device(args.adb, args.serial, args.port)
            device.verify_emulator()
            if args.apk:
                device.install(args.apk)
                device.install(args.test_apk)
                if int(device.run("shell", "getprop", "ro.build.version.sdk")) >= 33:
                    device.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
            args.output.mkdir(parents=True, exist_ok=True)
            for flow in flows:
                record(device, flow, args.output)
        write_report(args.output, flows)
        print((args.output / "index.html").resolve())
    except (EmulatorError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
