#!/usr/bin/env python3
"""Smoke-test the bundled Whip XR catalog on an unlocked English Android emulator."""

import argparse
from pathlib import Path, PureWindowsPath
import re
import subprocess
import sys

PACKAGE = "io.github.kaminarios.whip.xr"
RUNNER = f"{PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner"
TESTS = ("ViewportPresentationTest", "XrCatalogTest")


class SmokeError(Exception):
    pass


def adb_path(path, direction):
    try:
        return subprocess.check_output(
            ["wslpath", direction, str(path)], text=True, stderr=subprocess.DEVNULL, timeout=10
        ).strip()
    except (OSError, subprocess.SubprocessError):
        raise SmokeError("Could not convert a Windows/WSL path with wslpath.") from None


class Device:
    def __init__(self, adb, serial, port=None):
        self.windows_adb = sys.platform.startswith("linux") and adb.lower().endswith(".exe")
        if self.windows_adb and PureWindowsPath(adb).drive:
            adb = adb_path(adb, "-u")
        executable = str(Path(adb).expanduser().resolve()) if "/" in adb else adb
        server_port = ["-P", str(port)] if port is not None else []
        self.command = [executable, *server_port, "-s", serial]

    def run(self, *args, timeout=30):
        try:
            result = subprocess.run(
                [*self.command, *args], capture_output=True, text=True,
                errors="replace", timeout=timeout, check=True,
            )
        except (OSError, subprocess.SubprocessError):
            raise SmokeError(f"ADB {args[0]} failed or timed out.") from None
        return result.stdout

    def verify_emulator(self):
        if self.run("get-state").strip() != "device":
            raise SmokeError("The selected emulator is unavailable.")
        hardware = self.run("shell", "getprop", "ro.kernel.qemu").strip()
        if hardware != "1" and self.run("shell", "getprop", "ro.boot.qemu").strip() != "1":
            raise SmokeError("The selected Android target did not identify itself as an emulator.")
        abis = self.run("shell", "getprop", "ro.product.cpu.abilist").strip().split(",")
        if "arm64-v8a" not in abis:
            raise SmokeError("The emulator must support arm64-v8a.")

    def install(self, apk):
        if self.windows_adb and PureWindowsPath(apk).drive:
            apk = adb_path(apk, "-u")
        path = Path(apk).expanduser().resolve()
        if not path.is_file():
            raise SmokeError("An APK path does not point to a file.")
        argument = adb_path(path, "-w") if self.windows_adb else str(path)
        if "Success" not in self.run("install", "-r", "-t", argument, timeout=180).splitlines():
            raise SmokeError("ADB did not confirm APK installation.")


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
            raise SmokeError(f"{test} did not report exactly one passing test. {cause}")
        print(f"{test} passed.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb", help="ADB executable (can be adb.exe under WSL)")
    parser.add_argument("--port", type=int, help="ADB server port, such as 5038")
    parser.add_argument("--serial", required=True, help="Emulator serial, such as emulator-5554")
    parser.add_argument("--apk", help="Bundled XR Storybook application APK")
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
    except SmokeError as error:
        print(f"FAIL: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
