#!/usr/bin/env python3
"""Run the terminal keyboard scenarios against a real app, keyboard and SSH server.

Needs the APKs from tools/build-android-e2e.sh, docker, and tools/e2e-emulator.sh start. The
scenarios are split over the emulators that script has running. Only the E2E packages are
installed or cleared. With SADDLE_E2E_HOST set, all of it happens on that machine instead.
"""

import argparse
import os
from pathlib import Path
import platform
import shutil
import signal
import subprocess
import sys
import time
import unittest

from android_emulator import Device, EmulatorError
from keyboard_e2e import scenarios
from keyboard_e2e.app import App
from keyboard_e2e.backend import Backend, BackendError, build_image
from keyboard_e2e.phone import Phone
from keyboard_e2e.screen import Screen

ROOT = Path(__file__).resolve().parent.parent
ABI = "arm64-v8a" if platform.machine() in {"arm64", "aarch64"} else "x86_64"
APK = ROOT / f"artifacts/saddle-e2e-{ABI}.apk"


def default_adb() -> str:
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Android/Sdk")) / "platform-tools/adb"
    return str(sdk) if sdk.is_file() else shutil.which("adb") or "adb"


def select(patterns: list[str] | None, shard: int, shards: int) -> unittest.TestSuite:
    """Every `shards`-th scenario in name order, starting at `shard`."""
    loader = unittest.TestLoader()
    if patterns:
        loader.testNamePatterns = [f"*{pattern}*" for pattern in patterns]
    found: list[unittest.TestCase] = []

    def collect(suite: unittest.TestSuite) -> None:
        for test in suite:
            if isinstance(test, unittest.TestSuite):
                collect(test)
            else:
                found.append(test)

    collect(loader.loadTestsFromModule(scenarios))
    return unittest.TestSuite(sorted(found, key=lambda test: test.id())[shard::shards])


def run_shard(options: argparse.Namespace, serial: str, suite: unittest.TestSuite, output: Path) -> bool:
    device = Device(options.adb, serial)
    device.verify_emulator()
    device.install(options.apk)
    with Backend() as backend, Screen(device) as screen:
        phone = Phone(device, screen)
        scenarios.Scenario.phone = phone
        scenarios.Scenario.backend = backend
        scenarios.Scenario.app = App(phone, backend)
        scenarios.Scenario.output = output
        return unittest.TextTestRunner(verbosity=2, durations=0).run(suite).wasSuccessful()


def run_all(options: argparse.Namespace, serials: list[str]) -> bool:
    """One process per emulator, each with its own server, log and screenshots."""
    started = time.monotonic()
    shards: list[tuple[Path, subprocess.Popen[bytes]]] = []
    try:
        for index, serial in enumerate(serials):
            output = options.output / f"shard-{index + 1}"
            output.mkdir(parents=True)
            with (output / "log.txt").open("wb") as log:
                command = [sys.executable, __file__, *sys.argv[1:], "--shard", f"{index}/{len(serials)}/{serial}"]
                shards.append((output, subprocess.Popen(command, stdout=log, stderr=log)))
        for _, process in shards:
            process.wait()
    finally:
        for _, process in shards:
            process.terminate()
        for _, process in shards:
            process.wait()
    for output, _ in shards:
        print((output / "log.txt").read_text())
    print(f"{len(shards)} emulator(s), {time.monotonic() - started:.0f} s")
    return all(process.returncode == 0 for _, process in shards)


def main() -> int:
    if os.environ.get("SADDLE_E2E_HOST"):
        return subprocess.call([ROOT / "tools/e2e-remote.sh", "tools/run-keyboard-e2e.py", *sys.argv[1:]])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-k", action="append", dest="patterns", help="only scenarios whose name contains this")
    parser.add_argument("--adb", default=default_adb())
    parser.add_argument("--apk", default=str(APK))
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/keyboard-e2e", help="logs and screenshots")
    parser.add_argument("--shard", help=argparse.SUPPRESS)
    options = parser.parse_args()

    # Leave through the context managers, so that the container goes too.
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    signal.signal(signal.SIGHUP, signal.default_int_handler)
    try:
        if options.shard:
            index, count, serial = options.shard.split("/")
            suite = select(options.patterns, int(index), int(count))
            passed = run_shard(options, serial, suite, options.output / f"shard-{int(index) + 1}")
        else:
            total = select(options.patterns, 0, 1).countTestCases()
            if not total:
                parser.error("no scenario matches")
            script = ROOT / "tools/e2e-emulator.sh"
            serials = subprocess.run([script, "list"], capture_output=True, text=True, check=True).stdout.split()
            if not serials:
                parser.error("no emulator is running; run tools/e2e-emulator.sh start")
            shutil.rmtree(options.output, ignore_errors=True)
            build_image()
            passed = run_all(options, serials[:total])
    except (BackendError, EmulatorError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
