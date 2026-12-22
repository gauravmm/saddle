"""Emulator-only and arm64-v8a guards in android_emulator.Device and its callers."""

import unittest
from unittest import mock

from support import FakeAdb, load_script

import android_emulator
from android_emulator import Device, EmulatorError

smoke = load_script("test-android-xr-ui.py")


class EmulatorGuardTest(unittest.TestCase):
    def run_smoke(self, adb: FakeAdb) -> None:
        with mock.patch.object(android_emulator.subprocess, "run", adb):
            smoke.run_smoke(Device("adb", "emulator-5554"), "app.apk", "test.apk")

    def test_arm64_emulator_is_accepted(self) -> None:
        adb = FakeAdb()
        with mock.patch.object(android_emulator.subprocess, "run", adb):
            Device("adb", "emulator-5554").verify_emulator()
        self.assertEqual(len(adb.commands("shell", "getprop")), 2)

    def test_physical_device_is_refused_before_install(self) -> None:
        adb = FakeAdb({"ro.kernel.qemu": "0", "ro.boot.qemu": ""})
        with self.assertRaisesRegex(EmulatorError, "emulator"):
            self.run_smoke(adb)
        self.assertTrue(adb.calls)
        self.assertEqual(adb.commands("install") + adb.commands("shell", "am"), [])

    def test_non_arm64_primary_abi_is_refused_before_install(self) -> None:
        adb = FakeAdb({"ro.product.cpu.abi": "x86_64", "ro.product.cpu.abilist": "x86_64,arm64-v8a"})
        with self.assertRaisesRegex(EmulatorError, "arm64-v8a"):
            self.run_smoke(adb)
        self.assertTrue(adb.calls)
        self.assertEqual(adb.commands("install") + adb.commands("shell", "am"), [])

    def test_non_emulator_serial_is_refused_without_adb(self) -> None:
        adb = FakeAdb()
        with mock.patch.object(android_emulator.subprocess, "run", adb), self.assertRaises(EmulatorError):
            Device("adb", "R58M123ABC")
        self.assertEqual(adb.calls, [])


if __name__ == "__main__":
    unittest.main()
