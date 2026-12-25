"""Protect release evidence from stale builds and partially transferred recordings."""

import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from support import load_script

review = load_script("record-play-review.py")


class PlayReviewTest(unittest.TestCase):
    def test_unchanged_build_stamp_does_not_authorize_replaced_apk(self) -> None:
        with (
            TemporaryDirectory() as work,
            patch.object(review.subprocess, "check_output", return_value=b'{"app":"source","inputs":"ui"}'),
        ):
            apk = Path(work) / "universal.apk"
            apk.write_bytes(b"verified")
            digest = hashlib.sha256(apk.read_bytes()).hexdigest()
            apk.with_suffix(".apk.inputs").write_text(json.dumps({"app": "source", "sha256": digest}))
            self.assertEqual(review.release_inputs(apk), (digest, "ui"))
            apk.write_bytes(b"replacement")
            with self.assertRaises(ValueError):
                review.release_inputs(apk)

    def test_failed_final_rename_restores_previous_movies_and_screenshots(self) -> None:
        with TemporaryDirectory() as work:
            root = Path(work)
            stage = root / "incoming"
            stage.mkdir()
            videos = root / "release" / "review-videos"
            shots = root / "journeys-play-live"
            videos.mkdir(parents=True)
            shots.mkdir()
            media = [videos / name for name in review.VIDEOS] + [shots / (name + "-01.png") for name in review.SHOTS]
            stamp = shots / "recorded.json"
            for item in media:
                item.write_bytes(b"existing")
                (stage / item.name).write_bytes(b"current")
            stamp.write_text("original")
            replace = Path.replace

            def fail_stamp(source: Path, target: Path) -> Path:
                if source.name == "recorded.json" and target == stamp:
                    raise OSError("out of space")
                return replace(source, target)

            with (
                patch.object(review, "ARTIFACTS", root),
                patch.object(review, "STAGING", stage),
                patch.object(review, "release_directory", return_value=videos.parent),
                patch.object(Path, "replace", fail_stamp),
                self.assertRaisesRegex(OSError, "out of space"),
            ):
                review.save_release("new")
            self.assertEqual(stamp.read_text(), "original")
            for item in media:
                self.assertEqual(item.read_bytes(), b"existing")
