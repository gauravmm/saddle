"""record-android-journeys.py validates flows and destinations before any ADB call or write."""

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from support import PNG, collapse_frames, FakeAdb, instrumentation, load_script

import android_emulator
from journey_layout import check_shell_layout

journeys = load_script("record-android-journeys.py")


def flow(flow_id: str) -> dict[str, Any]:
    step = {"action": "Look", "description": "A screen."}
    return {"id": flow_id, "title": flow_id, "goal": "Goal", "steps": [step]}


class ShellLayoutTest(unittest.TestCase):
    def test_prompt_clearance_and_sidebar_control_placement(self) -> None:
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for frame in ("launcher-10", "terminal-01", "terminal-02", "terminal-04", "terminal-07", "terminal-08"):
            controls = [
                {"id": "terminal-surface", "bounds": [0, 26, 2248, 2480]},
                {"id": "terminal-mode-hidden", "bounds": [175, 2217, 318, 2334]},
                {
                    "id": "",
                    "label": "Show Spaces" if frame == "terminal-07" else "Hide Spaces",
                    "bounds": [16, 2217, 159, 2334],
                },
            ]
            (root / f"{frame}.ui.json").write_text(json.dumps({"visible": controls}))
        check_shell_layout(root, unfolded=True)
        for frame, index, bad_box in (
            ("launcher-10", 0, [0, 0, 1080, 2400]),
            ("terminal-01", 0, [910, 159, 2248, 2480]),
            ("terminal-04", 2, [16, 0, 159, 117]),
            ("terminal-07", 2, [320, 2217, 463, 2334]),
        ):
            with self.subTest(frame=frame):
                path = root / f"{frame}.ui.json"
                original = path.read_text()
                changed = json.loads(original)
                changed["visible"][index]["bounds"] = bad_box
                path.write_text(json.dumps(changed))
                with self.assertRaisesRegex(ValueError, frame):
                    check_shell_layout(root, unfolded=frame != "launcher-10")
                path.write_text(original)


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
            sorted(p.name for p in self.output.iterdir()),
            ["add-host-01.png", "add-host-01.ui.json", "index.html", "main-01.png", "main-01.ui.json"],
        )
        instrument = self.adb.commands("shell", "am", "instrument")
        self.assertEqual([call[call.index("flow") + 1] for call in instrument], ["main", "add-host"])

    def test_unfolded_requires_a_matching_display_before_changing_emulator_state(self) -> None:
        self.assertEqual(self.main([flow("main")], "--serial", "emulator-5554", "--android-unfolded"), 1)
        self.assertTrue(self.adb.commands("shell", "wm", "size"))
        self.assertFalse(self.adb.commands("shell", journeys.PIN_SYSTEM))
        self.assertFalse(self.adb.commands("shell", "am", "instrument"))

    def test_remote_unfolded_run_uses_one_profile_until_cleanup_even_on_failure(self) -> None:
        failed = subprocess.CalledProcessError(1, "record")
        with mock.patch.object(
            journeys.subprocess, "run", side_effect=[mock.Mock(stdout="emulator-5600\n"), failed, None]
        ) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                journeys.record_remotely([flow("terminal")], unfolded=True)
        start, record, stop = run.call_args_list
        for call in (start, record, stop):
            self.assertEqual(call.kwargs["env"]["SADDLE_E2E_SUITE"], "journeys-unfolded")
        self.assertEqual(start.args[0][-1], "start")
        self.assertEqual(record.args[0][-3:], ["--android-unfolded", "--flow", "terminal"])
        self.assertEqual(stop.args[0][-1], "stop")

    def test_marketing_profiles_never_update_the_regression_baseline(self) -> None:
        for mode in ("--accept", "--compare"):
            self.assertNotEqual(self.main([flow("main")], "--play-profile", "square", mode), 0)
        self.assertFalse(self.adb.calls)
        with mock.patch.object(journeys.subprocess, "run", return_value=mock.Mock(stdout="emulator-5600")) as run:
            journeys.record_remotely([flow("main")], unfolded=False, profile="square")
        start, record, stop = run.call_args_list
        for call in (start, record, stop):
            self.assertEqual(call.kwargs["env"]["SADDLE_PLAY_PROFILE"], "square")
        self.assertEqual(record.args[0][-4:], ["--play-profile", "square", "--flow", "main"])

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


FAKE_REG_CLI = """#!/usr/bin/env python3
import json, sys
from pathlib import Path
actual, expected = ({p.name: p.read_bytes() for p in Path(d).glob("*.png")} for d in sys.argv[1:3])
both = sorted(actual.keys() & expected.keys())
result = {
    "failedItems": [n for n in both if actual[n] != expected[n]],
    "passedItems": [n for n in both if actual[n] == expected[n]],
    "newItems": sorted(actual.keys() - expected.keys()),
    "deletedItems": sorted(expected.keys() - actual.keys()),
}
Path(sys.argv[sys.argv.index("-J") + 1]).write_text(json.dumps(result))
"""


class BaselineTest(unittest.TestCase):
    """--compare and --accept on frames that are already there, with a stand-in for reg-cli."""

    def setUp(self) -> None:
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.output, self.baseline = self.tmp / "journeys", self.tmp / "git/baseline"
        self.stamp = self.output / journeys.REVIEWED
        reg_cli = self.tmp / "reg-cli"
        reg_cli.write_text(FAKE_REG_CLI, encoding="utf-8")
        reg_cli.chmod(0o755)
        self.flows = [flow("main"), flow("chat")]
        self.hashes = {"inputs": "now", "app": "app"}
        self.enterContext(mock.patch.object(journeys, "REG_CLI", reg_cli))
        self.enterContext(mock.patch.object(journeys, "baseline_dir", lambda: self.baseline))
        self.enterContext(mock.patch.object(journeys, "ui_hashes", return_value=self.hashes))
        self.output.mkdir()
        collapse_frames(self.output)
        self.frame("main", b"1")
        self.frame("chat", b"1")
        self.recorded(main="now", chat="now")

    def frame(self, flow_id: str, content: bytes) -> None:
        (self.output / f"{flow_id}-01.png").write_bytes(PNG + content)

    def recorded(self, **flows: str) -> None:
        (self.output / journeys.RECORDED).write_text(json.dumps(flows), encoding="utf-8")

    def main(self, *options: str) -> tuple[int, str]:
        flows_file = self.tmp / "flows.json"
        flows_file.write_text(json.dumps(self.flows), encoding="utf-8")
        printed = io.StringIO()
        with (
            mock.patch.object(journeys, "FLOWS", flows_file),
            mock.patch.object(sys, "argv", ["record", "--output", str(self.output), *options]),
            contextlib.redirect_stdout(printed),
            contextlib.redirect_stderr(printed),
        ):
            try:
                journeys.main()
            except SystemExit as error:
                return int(error.code or 0), printed.getvalue()
        return 0, printed.getvalue()

    def compare(self) -> tuple[int, str]:
        return self.main("--report-only", "--compare")

    def test_one_pixel_shift_blocks_comparison_and_acceptance(self) -> None:
        self.assertEqual(self.main("--accept")[0], 0)
        collapse_frames(self.output, shift=1)
        for code, printed in (self.compare(), self.main("--accept")):
            self.assertEqual(code, 1)
            self.assertIn("shifted on collapse", printed)
            self.assertFalse(self.stamp.exists())

    def test_compare_without_a_baseline_fails_with_the_accept_command(self) -> None:
        code, printed = self.compare()
        self.assertEqual(code, 1)
        self.assertIn(journeys.ACCEPT, printed)
        self.assertFalse(self.stamp.exists())

    def test_matching_frames_pass_and_are_stamped(self) -> None:
        self.assertEqual(self.main("--accept")[0], 0)
        self.stamp.unlink()
        code, printed = self.compare()
        self.assertEqual(code, 0, printed)
        self.assertIn("0 changed, 0 new, 0 deleted, 2 passed", printed)
        self.assertEqual(json.loads(self.stamp.read_text()), {"inputs": "now"})

    def test_changed_new_and_deleted_frames_fail_and_lose_the_stamp(self) -> None:
        self.main("--accept")
        self.flows = [flow("main"), flow("add")]  # chat is gone, although its old frame is still there
        self.frame("main", b"2")
        self.frame("add", b"1")
        code, printed = self.compare()
        self.assertEqual(code, 1)
        for line in ("changed: main-01.png", "new: add-01.png", "deleted: chat-01.png", "0 passed"):
            self.assertIn(line, printed)
        self.assertFalse(self.stamp.exists())

    def test_accept_replaces_the_baseline(self) -> None:
        self.baseline.mkdir(parents=True)
        (self.baseline / "old-01.png").write_bytes(PNG)
        self.assertEqual(self.main("--accept")[0], 0)
        self.assertEqual(sorted(p.name for p in self.baseline.iterdir()), ["chat-01.png", "main-01.png"])
        self.assertTrue(self.stamp.exists())

    def test_unfolded_review_cannot_replace_or_compare_against_the_phone_baseline(self) -> None:
        self.assertEqual(self.main("--accept")[0], 0)
        self.frame("main", b"wide")
        self.assertEqual(self.main("--android-unfolded", "--accept")[0], 0)
        self.assertEqual((self.baseline / "main-01.png").read_bytes(), PNG + b"1")
        self.assertEqual(self.main("--android-unfolded", "--report-only", "--compare")[0], 0)
        self.assertEqual(self.compare()[0], 1)

    def test_frames_of_an_older_ui_are_neither_accepted_nor_stamped(self) -> None:
        self.main("--accept")
        self.stamp.unlink()
        self.recorded(main="now", chat="before")
        code, printed = self.main("--accept")
        self.assertEqual(code, 1)
        self.assertIn("chat", printed)
        self.assertEqual(self.compare()[0], 1)
        self.assertFalse(self.stamp.exists())

    def test_only_an_apk_built_from_the_current_ui_is_recordable(self) -> None:
        apk = self.tmp / "app.apk"
        self.assertIsNone(journeys.recordable_inputs(str(apk)))
        for built, inputs in (("app", "now"), ("older", None)):
            Path(f"{apk}.inputs").write_text(built + "\n", encoding="utf-8")
            self.assertEqual(journeys.recordable_inputs(str(apk)), inputs)

    def test_compare_and_accept_exclude_each_other(self) -> None:
        self.assertEqual(self.main("--compare", "--accept")[0], 2)


if __name__ == "__main__":
    unittest.main()
