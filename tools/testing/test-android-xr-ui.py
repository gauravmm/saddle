#!/usr/bin/env python3
"""Smoke-test the Whip XR viewport on an unlocked English Android emulator."""

import argparse
import re
import sys

from android_emulator import Device, EmulatorError, require_single_pass

PACKAGE = "com.gauravmanek.saddle.preview"
RUNNER = f"{PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner"
TESTS = (("ViewportPresentationTest", "drawsAndUpdatesMountedViewportsWithoutMovingHandsetFocus"),)


def run_smoke(device: Device, apk: str | None, test_apk: str | None) -> None:
    device.verify_emulator()
    if apk and test_apk:
        device.install(apk)
        device.install(test_apk)
        # A first-launch dialog would steal focus from the test editor.
        if int(device.run("shell", "getprop", "ro.build.version.sdk").strip()) >= 33:
            device.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    for test, method in TESTS:
        name = f"com.gauravmanek.saddle.{test}"
        result = device.run("shell", "am", "instrument", "-w", "-r", "-e", "class", name, RUNNER, timeout=180)
        require_single_pass(result, name, method)
        print(f"{test} passed.", flush=True)


def main() -> int:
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
