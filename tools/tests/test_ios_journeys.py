"""Both platform recorders follow the same journey steps, with independent baselines."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from support import PNG, collapse_frames, load_script
import ios_journeys
from ios_driver import IOSDriver
from keyboard_e2e.screen import Node

recorder = load_script("record-android-journeys.py")


class IOSJourneysTest(unittest.TestCase):
    def test_same_actions_except_android_only_journeys(self) -> None:
        android = recorder.name_frames(json.loads(recorder.FLOWS.read_text()))
        expected = {f["id"]: f["steps"] for f in android if f["id"] not in {"notification", "xr"}}
        actual = {f["id"]: f["steps"] for f in ios_journeys.ios_flows()}
        for flows in (expected, actual):
            for steps in flows.values():
                for step in steps:
                    step.pop("description")
        self.assertEqual(actual, expected)

    def test_records_gestures_typed_commands_screenshots_and_controls(self) -> None:
        driver = mock.Mock()
        driver.expect.return_value.center = (20, 40)
        driver.screenshot.return_value = PNG
        driver.controls.return_value = [{"id": "x", "label": "Hello"}]
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(ios_journeys.time, "sleep"):
            output = Path(tmp)
            for flow in ios_journeys.ios_flows():
                ios_journeys.record(driver, flow, output)
                driver.launch.assert_called_with(["-SaddleJourney", flow["id"]])
                for step in flow["steps"]:
                    frame = output / step["image"]
                    self.assertEqual(frame.read_bytes(), PNG)
                    controls = json.loads(frame.with_suffix(".ui.json").read_text())
                    self.assertEqual(controls["visible"], driver.controls.return_value)
            driver.assert_has_calls(
                [
                    mock.call.expect("whip-xr on Cherusci, 2 windows, 1 blocked"),
                    mock.call.call("hold", 20, 40, 0.8),
                    mock.call.expect("Close space"),
                    mock.call.controls(),
                    mock.call.screenshot(),
                    mock.call.tap("Close space"),
                    mock.call.expect("Close space?"),
                    mock.call.controls(),
                    mock.call.screenshot(),
                    mock.call.tap("Cancel"),
                    mock.call.expect("whip-xr on Cherusci, 2 windows, 1 blocked"),
                ]
            )
            driver.swipe_left.assert_any_call("spaces-navigation")
            self.assertTrue(any("viewport" in call.args[0] for call in driver.swipe_left.call_args_list))
            driver.expect.assert_any_call("Close browser")
            driver.tap.assert_any_call("Cancel")
            driver.scroll_to_end.assert_called_once()
            driver.call.assert_any_call("keys", "pwd\n")
            driver.call.assert_any_call("keys", "viewport")
            driver.fill.assert_called_once()

    def test_missing_launcher_tree_requires_shells_to_open_at_measured_position(self) -> None:
        driver = mock.Mock()
        driver.controls.return_value = [{"id": "", "label": "Saddle"}]
        with mock.patch.object(ios_journeys.time, "sleep"):
            ios_journeys.perform(driver, {"longPress": "Hide keyboard"}, (31, 709))
        driver.call.assert_called_once_with("hold", 31, 709, 0.8)
        driver.expect.assert_called_once_with("Back to Spaces")

    def test_shared_label_matches_native_expanded_value(self) -> None:
        driver = IOSDriver("io.github.gauravmm.saddle.journeys", Path("unused"), journeys=True)
        item = Node("", "expanded, 2 windows, 1 blocked", "docs", (0, 0, 20, 20), False, False, False)
        with mock.patch.object(driver, "nodes", return_value=[item]):
            self.assertIs(driver.expect("docs, 2 windows, 1 blocked"), item)

    def test_accept_ios_cannot_replace_android_baseline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            collapse_frames(root)
            android = root / "baseline"
            android.mkdir()
            (android / "main-01.png").write_bytes(b"android")
            (root / "main-01.png").write_bytes(b"ios")
            (root / "recorded.json").write_text('{"main": "current"}')
            flows = [{"id": "main", "steps": [{"image": "main-01.png"}]}]
            with (
                mock.patch.object(recorder, "baseline_dir", return_value=android),
                mock.patch.object(recorder, "ui_hashes", return_value={"inputs": "current"}),
            ):
                recorder.accept(root, flows, ios=True)
            self.assertEqual((android / "main-01.png").read_bytes(), b"android")
            self.assertEqual((root / "baseline-ios/main-01.png").read_bytes(), b"ios")
