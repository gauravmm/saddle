#!/usr/bin/env python3
"""Smoke-test the Whip XR viewport on an unlocked English Android emulator."""

import argparse
import re
import sys

from android_emulator import Device, EmulatorError

PACKAGE = "io.github.kaminarios.whip.xr"
RUNNER = f"{PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner"
TESTS = ("ViewportPresentationTest",)


def run_smoke(device, apk, test_apk):
    device.verify_emulator()
    if apk:
        device.install(apk)
        device.install(test_apk)
        # A first-launch dialog would steal focus from the test editor.
        if int(device.run("shell", "getprop", "ro.build.version.sdk").strip()) >= 33:
            device.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    for test in TESTS:
        name = f"io.github.kaminarios.whip.{test}"
        result = device.run("shell", "am", "instrument", "-w", "-r", "-e", "class", name, RUNNER, timeout=180)
        statuses = re.findall(r"^INSTRUMENTATION_STATUS_CODE:\s*(-?\d+)\s*$", result, re.MULTILINE)
        if (
            statuses != ["1", "0"]
            or not re.search(r"^OK \(1 test\)\s*$", result, re.MULTILINE)
            or not re.search(r"^INSTRUMENTATION_CODE:\s*-1\s*$", result, re.MULTILINE)
        ):
            detail = re.search(
                r"^(?:INSTRUMENTATION_STATUS: stack=|INSTRUMENTATION_RESULT: shortMsg=|INSTRUMENTATION_FAILED: )(.*)$",
                result, re.MULTILINE,
            )
            cause = detail.group(1) if detail else f"status codes {statuses}"
            raise EmulatorError(f"{test} did not report exactly one passing test. {cause}")
        print(f"{test} passed.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb", help="ADB executable (can be adb.exe under WSL)")
    parser.add_argument("--port", type=int, help="ADB server port, such as 5038")
    parser.add_argument("--serial", required=True, help="Emulator serial, such as emulator-5554")
    parser.add_argument("--apk", help="XR application APK")
    parser.add_argument("--test-apk", help="Matching XR instrumentation APK")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-[0-9]+", args.serial):
        parser.error("--serial must be an emulator-NNNN serial")
    if args.port is not None and not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if bool(args.apk) != bool(args.test_apk):
        parser.error("--apk and --test-apk must be provided together")
    try:
        run_smoke(Device(args.adb, args.serial, args.port), args.apk, args.test_apk)
    except EmulatorError as error:
        print(f"FAIL: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
