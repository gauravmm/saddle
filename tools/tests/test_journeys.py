"""record-android-journeys.py validates flows and destinations before any ADB call or write."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from support import FakeAdb, instrumentation, load_script

import android_emulator

journeys = load_script("record-android-journeys.py")


def flow(flow_id: str) -> dict[str, Any]:
    step = {"action": "Look", "description": "A screen."}
    return {"id": flow_id, "title": flow_id, "goal": "Goal", "steps": [step]}


class RecordMainTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.output = self.tmp / "out"
        self.adb = FakeAdb(instrument=instrumentation(journeys.RECORDER, journeys.RECORDER_METHOD))

    def main(self, flows: list[dict[str, Any]], *extra: str) -> int:
        flows_file = self.tmp / "flows.json"
        flows_file.write_text(json.dumps(flows), encoding="utf-8")
        argv = ["record", "--output", str(self.output), *extra]
        with (
            mock.patch.object(journeys, "FLOWS", flows_file),
            mock.patch.object(android_emulator.subprocess, "run", self.adb),
            mock.patch.object(sys, "argv", argv),
            mock.patch.dict(os.environ),
        ):
            os.environ.pop("SADDLE_E2E_HOST", None)
            try:
                journeys.main()
            except SystemExit as error:
                return int(error.code or 0)
        return 0

    def test_capture_writes_pngs_and_report(self) -> None:
        self.assertEqual(self.main([flow("main"), flow("add-host")], "--serial", "emulator-5554"), 0)
        self.assertEqual(
            sorted(p.name for p in self.output.iterdir()), ["add-host-01.png", "index.html", "main-01.png"]
        )
        instrument = self.adb.commands("shell", "am", "instrument")
        self.assertEqual([call[call.index("flow") + 1] for call in instrument], ["main", "add-host"])

    def test_unsafe_flow_id_is_rejected_before_adb(self) -> None:
        for mode in (["--serial", "emulator-5554"], ["--report-only"]):
            self.assertNotEqual(self.main([flow("main;reboot")], *mode), 0)
            self.assertEqual(self.adb.calls, [])
            self.assertFalse(self.output.exists())

    def test_duplicate_flow_id_is_rejected_before_adb(self) -> None:
        self.assertNotEqual(self.main([flow("main"), flow("main")], "--serial", "emulator-5554"), 0)
        self.assertEqual(self.adb.calls, [])
        self.assertFalse(self.output.exists())

    def test_symlinked_png_destination_is_rejected_before_adb(self) -> None:
        target = self.tmp / "victim"
        target.write_bytes(b"keep")
        self.output.mkdir()
        os.symlink(target, self.output / "main-01.png")
        self.assertEqual(self.main([flow("main")], "--serial", "emulator-5554"), 1)
        self.assertEqual(self.adb.calls, [])
        self.assertEqual(target.read_bytes(), b"keep")
        self.assertFalse((self.output / "index.html").exists())


if __name__ == "__main__":
    unittest.main()
