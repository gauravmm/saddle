"""Native evidence must survive a gallery rebuild and stay out of public assets."""

import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from support import PNG, load_script

builder = load_script("prepare-storybook.py")


class StorybookCoverageTest(unittest.TestCase):
    def test_android_views_keep_separate_steps_and_native_evidence(self) -> None:
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        generated = root / "generated"
        flow = root / "flows.json"
        step = {"action": "Read", "description": "Read output."}
        flow.write_text(json.dumps([{"id": "terminal", "title": "Shell", "goal": "Read", "steps": [step] * 6}]))
        for source, count in [("journeys", 6), ("journeys-android-unfolded", 8), ("journeys-ios", 6)]:
            directory = root / source
            directory.mkdir()
            controls = {"visible": [{"id": "pane", "label": source}]}
            for i in range(1, count + 1):
                (directory / f"terminal-{i:02}.png").write_bytes(PNG + source.encode())
                (directory / f"terminal-{i:02}.ui.json").write_text(json.dumps(controls))
        with (
            mock.patch.multiple(builder, ARTIFACTS=root, GENERATED=generated, FLOWS=flow),
            mock.patch.object(sys, "argv", ["test", "--platform", "android"]),
        ):
            builder.main()
            story = (generated / "Native.stories.jsx").read_text().split("export const Flow1 = ")[1]
            frames = json.loads(story.removesuffix(";"))["args"]["frames"]
            self.assertEqual(list(frames), ["android", "android-unfolded"])
            self.assertFalse((generated / "public/ios").exists())
            for platform, count in [("android", 6), ("android-unfolded", 8)]:
                steps = frames[platform]["steps"]
                self.assertEqual(len(steps), count)
                source = "journeys" if platform == "android" else "journeys-android-unfolded"
                self.assertEqual(steps[0]["controls"][0]["label"], source)
                image = generated / "public" / platform / steps[-1]["image"]
                self.assertEqual(image.read_bytes(), PNG + source.encode())
            self.assertEqual(frames["android-unfolded"]["steps"][-1]["tap"], "Show Spaces")

    def test_only_aggregate_counts_cross_into_stories(self) -> None:
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        generated = root / "generated"
        flow = root / "flows.json"
        step = {"action": "Read", "description": "Read output."}
        flow.write_text(json.dumps([{"id": "main", "title": "Main", "goal": "Read", "steps": [step]}]))
        frames = root / "journeys"
        frames.mkdir()
        (frames / "main-01.png").write_bytes(PNG)
        (frames / "main-01.ui.json").write_text('{"visible": []}')
        report = root / "coverage/e2e/report.json"
        report.parent.mkdir(parents=True)
        manifest = root / "keyboard-e2e/run.json"
        manifest.parent.mkdir()
        manifest.write_text('{"suite":"saddle-android-e2e-v1"}')
        evidence = manifest.read_bytes()
        with mock.patch.multiple(builder, ARTIFACTS=root, GENERATED=generated, FLOWS=flow):
            cases: list[tuple[dict[str, object], list[str], str]] = [
                (
                    {"required": 3, "missing": ["private"], "missingScreens": ["private"]},
                    ["--include-coverage"],
                    "2/3 required flows covered",
                ),
                ({"unmeasured": "private"}, ["--include-coverage"], "coverage unavailable"),
                (
                    {"required": 1, "missing": [], "missingScreens": [], "approvedScreens": ["private"]},
                    ["--include-coverage"],
                    "1 counted by approval",
                ),
                ({"required": 1, "missing": [], "missingScreens": []}, [], '"coverage": null'),
            ]
            for data, flags, expected in cases:
                original = json.dumps(data).encode()
                report.write_bytes(original)
                with mock.patch.object(sys, "argv", ["test", "--platform", "android", *flags]):
                    builder.main()
                story = (generated / "Native.stories.jsx").read_text()
                self.assertIn(expected, story)
                self.assertNotIn("private", story)
                self.assertEqual(report.read_bytes(), original)
                self.assertEqual(manifest.read_bytes(), evidence)
