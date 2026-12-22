#!/usr/bin/env python3
"""Run the terminal keyboard scenarios against a real app, keyboard and SSH server.

Needs a running emulator (tools/e2e-emulator.sh start), the APK from
tools/build-android-e2e.sh, and docker. Only the E2E package is installed or cleared.
"""

import argparse
import os
from pathlib import Path
import shutil
import signal
import sys
import unittest

from android_emulator import Device, EmulatorError
from keyboard_e2e import scenarios
from keyboard_e2e.app import App
from keyboard_e2e.backend import Backend, BackendError
from keyboard_e2e.phone import Phone

ROOT = Path(__file__).resolve().parent.parent
APK = ROOT / "apps/saddle/android/app/build/outputs/apk/release/app-release.apk"


def default_adb() -> str:
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Android/Sdk")) / "platform-tools/adb"
    return str(sdk) if sdk.is_file() else shutil.which("adb") or "adb"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-k", action="append", dest="patterns", help="only scenarios whose name contains this")
    parser.add_argument("--serial", default="emulator-5580")
    parser.add_argument("--adb", default=default_adb())
    parser.add_argument("--apk", default=str(APK))
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/keyboard-e2e", help="screenshots of failures")
    options = parser.parse_args()

    # Leave through the context managers, so that the container goes too.
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    loader = unittest.TestLoader()
    if options.patterns:
        loader.testNamePatterns = [f"*{pattern}*" for pattern in options.patterns]
    suite = loader.loadTestsFromModule(scenarios)
    if not suite.countTestCases():
        parser.error("no scenario matches")
    try:
        device = Device(options.adb, options.serial)
        device.verify_emulator()
        device.install(options.apk)
        with Backend() as backend:
            phone = Phone(device)
            scenarios.Scenario.phone = phone
            scenarios.Scenario.backend = backend
            scenarios.Scenario.app = App(phone, backend)
            scenarios.Scenario.output = options.output
            result = unittest.TextTestRunner(verbosity=2).run(suite)
    except (BackendError, EmulatorError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main())
