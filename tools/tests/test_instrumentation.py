"""Strict `am instrument -r` parsing: exact class, method and status, failing closed."""

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from support import FakeAdb, instrumentation, load_script

import android_emulator
from android_emulator import Device, EmulatorError, require_single_pass

journeys = load_script("record-android-journeys.py")
smoke = load_script("test-android-xr-ui.py")
CLASS, METHOD = journeys.RECORDER, journeys.RECORDER_METHOD


class ParserTest(unittest.TestCase):
    def test_single_pass_of_the_expected_test_is_accepted(self) -> None:
        require_single_pass(instrumentation(CLASS, METHOD), CLASS, METHOD)

    def test_other_class_or_method_is_rejected(self) -> None:
        for output in (instrumentation(CLASS, "other"), instrumentation(CLASS + "Other", METHOD)):
            with self.assertRaises(EmulatorError):
                require_single_pass(output, CLASS, METHOD)

    def test_assumption_failure_is_rejected(self) -> None:
        # JUnit reports "OK (1 test)" for a violated assumption; only the -4 status reveals it.
        with self.assertRaises(EmulatorError):
            require_single_pass(instrumentation(CLASS, METHOD, final_code="-4"), CLASS, METHOD)

    def test_missing_or_truncated_results_are_rejected(self) -> None:
        complete = instrumentation(CLASS, METHOD)
        truncated = complete[: complete.index("INSTRUMENTATION_CODE")]
        for output in ("", "OK (1 test)\n", truncated, complete + "INSTRUMENTATION_FAILED: crash\n"):
            with self.assertRaises(EmulatorError):
                require_single_pass(output, CLASS, METHOD)


class CallerTest(unittest.TestCase):
    def test_recorder_does_not_pull_frames_after_a_skipped_test(self) -> None:
        adb = FakeAdb(instrument=instrumentation(CLASS, METHOD, final_code="-4"))
        flow = {"id": "main", "title": "Main", "steps": [{"image": "main-01.png"}]}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(android_emulator.subprocess, "run", adb):
            with self.assertRaises(EmulatorError):
                journeys.record(Device("adb", "emulator-5554"), flow, Path(tmp))
            self.assertEqual(list(Path(tmp).iterdir()), [])
        self.assertEqual(len(adb.commands("shell", "am", "instrument")), 1)
        self.assertEqual(adb.commands("exec-out"), [])

    def test_smoke_test_requires_its_own_test_identity(self) -> None:
        test, method = smoke.TESTS[0]
        adb = FakeAdb(instrument=instrumentation(f"io.github.gauravmm.saddle.{test}", method + "Other"))
        with mock.patch.object(android_emulator.subprocess, "run", adb), self.assertRaises(EmulatorError):
            smoke.run_smoke(Device("adb", "emulator-5554"), None, None)
        adb.instrument = instrumentation(f"io.github.gauravmm.saddle.{test}", method)
        with mock.patch.object(android_emulator.subprocess, "run", adb):
            smoke.run_smoke(Device("adb", "emulator-5554"), None, None)


if __name__ == "__main__":
    unittest.main()
