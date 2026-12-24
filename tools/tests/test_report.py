"""xr_journey_report.write_report confines every read and write and escapes all text."""

from hashlib import sha256
import json
import os
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from support import PNG

from xr_journey_report import write_combined, write_report


def flows(image: str = "main-01.png", title: str = "Main") -> list[dict[str, Any]]:
    step = {"action": "Look", "description": "A screen.", "image": image}
    return [{"id": "main", "title": title, "goal": "Goal", "steps": [step]}]


class ReportTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.out = self.tmp / "out"
        self.out.mkdir()
        (self.out / "main-01.png").write_bytes(PNG)
        self.victim = self.tmp / "victim.png"
        self.victim.write_bytes(PNG)

    def test_report_embeds_png_and_escapes_text(self) -> None:
        hostile = '<script>alert("x")</script>'
        records = flows(title=hostile)
        records[0]["steps"][0]["description"] = '" onerror="alert(1)'
        records[0]["nav"] = "<b>nav</b>"
        controls = {"visible": [{"id": "<id>", "label": hostile}]}
        (self.out / "main-01.ui.json").write_text(json.dumps(controls))
        write_report(self.out, records)
        page = (self.out / "index.html").read_text(encoding="utf-8")
        self.assertIn("data:image/png;base64,", page)
        self.assertIn("Visible controls (1)", page)
        self.assertIn("&lt;id&gt;", page)
        self.assertIn("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;", page)
        self.assertIn("&lt;b&gt;nav&lt;/b&gt;", page)
        for raw in (hostile, '" onerror="', "<b>nav"):
            self.assertNotIn(raw, page)

    def test_combined_shares_step_names_but_scopes_the_review_to_android(self) -> None:
        ios = self.tmp / "ios"
        ios.mkdir()
        (ios / "main-01.png").write_bytes(PNG)
        with mock.patch("xr_journey_report.REVIEW_CAPTURE", sha256(b"main-01.png" + PNG).hexdigest()):
            write_combined(self.out, flows(), ios, flows(title="iOS <script>"))
        page = (self.out / "index.html").read_text()
        self.assertEqual(page.count('<section id="review"'), 1)
        self.assertIn('aria-controls="ios"', page)
        self.assertIn('href="#ios-story-1"', page)
        self.assertIn('href="#story-1"', page)
        self.assertIn("iOS &lt;script&gt;", page)
        self.assertEqual(page.count('data-name="main-01.png"'), 2)

    def test_design_variant_has_independent_navigation_and_requires_its_own_frames(self) -> None:
        ios = self.tmp / "ios"
        variant = self.tmp / "variant"
        for folder in (ios, variant):
            folder.mkdir()
            (folder / "main-01.png").write_bytes(PNG)
        write_combined(self.out, flows(), ios, flows(), ios_like=variant)
        page = (self.out / "index.html").read_text()
        self.assertIn('aria-controls="ios-like"', page)
        self.assertIn('href="#ios-like-story-1"', page)
        self.assertEqual(page.count('data-name="main-01.png"'), 3)
        with self.assertRaises(ValueError):
            write_combined(self.out, flows(), ios, flows(), ios_like=ios)

    def test_review_regeneration_preserves_ids_and_bytes_and_rejects_unreviewed_evidence(self) -> None:
        ios = self.tmp / "ios"
        ios.mkdir()
        (ios / "main-01.png").write_bytes(PNG)
        page = self.out / "index.html"
        with mock.patch("xr_journey_report.REVIEW_CAPTURE", sha256(b"main-01.png" + PNG).hexdigest()):
            write_combined(self.out, flows(), ios, flows(), require_review=True)
            original = page.read_bytes()
            review = Path(__file__).parents[1] / "xr-design-review.html"
            self.assertIn(review.read_text().encode(), original)
            page.unlink()
            write_combined(self.out, flows(), ios, flows(), require_review=True)
            self.assertEqual(original, page.read_bytes())
        with self.assertRaisesRegex(ValueError, "reviewed frames"):
            write_combined(self.out, flows(), ios, flows(), require_review=True)
        self.assertEqual(original, page.read_bytes())

    def test_combined_never_uses_android_as_a_missing_ios_recording(self) -> None:
        with self.assertRaises(ValueError):
            write_combined(self.out, flows(), self.out, flows())
        with self.assertRaises(FileNotFoundError):
            write_combined(self.out, flows(), self.tmp, flows())
        self.assertFalse((self.out / "index.html").exists())

    def test_design_review_only_appears_with_its_recorded_frames(self) -> None:
        capture = sha256(b"main-01.png" + PNG).hexdigest()
        report = self.out / "index.html"
        with mock.patch("xr_journey_report.REVIEW_CAPTURE", capture):
            write_report(self.out, flows())
            self.assertIn('<section id="review"', report.read_text())
            (self.out / "main-01.png").write_bytes(PNG + b"new capture")
            write_report(self.out, flows())
            self.assertNotIn('href="#review"', report.read_text())
            self.assertNotIn('<section id="review"', report.read_text())

    def assert_rejected(self, records: list[dict[str, Any]], output: Path | None = None) -> None:
        with self.assertRaises(ValueError):
            write_report(output or self.out, records)
        self.assertFalse((self.out / "index.html").exists())

    def test_absolute_png_path_is_rejected(self) -> None:
        self.assert_rejected(flows(str(self.victim)))

    def test_parent_png_path_is_rejected(self) -> None:
        self.assert_rejected(flows("../victim.png"))

    def test_symlinked_png_is_rejected(self) -> None:
        os.symlink(self.victim, self.out / "link-01.png")
        self.assert_rejected(flows("link-01.png"))

    def test_symlinked_index_is_rejected(self) -> None:
        target = self.tmp / "target.html"
        target.write_text("keep", encoding="utf-8")
        os.symlink(target, self.out / "index.html")
        with self.assertRaises(ValueError):
            write_report(self.out, flows())
        self.assertEqual(target.read_text(encoding="utf-8"), "keep")

    def test_symlink_raced_in_after_the_check_is_not_followed(self) -> None:
        # Simulates a link swapped in between the lstat check and open(); O_NOFOLLOW must still refuse it.
        target = self.tmp / "target.html"
        target.write_text("keep", encoding="utf-8")
        os.symlink(self.victim, self.out / "link-01.png")
        with mock.patch.object(Path, "is_symlink", return_value=False):
            with self.assertRaises(OSError):
                write_report(self.out, flows("link-01.png"))
            self.assertFalse((self.out / "index.html").exists())
            os.symlink(target, self.out / "index.html")
            with self.assertRaises(OSError):
                write_report(self.out, flows())
        self.assertEqual(target.read_text(encoding="utf-8"), "keep")

    def test_symlinked_output_directory_is_rejected(self) -> None:
        link = self.tmp / "link"
        os.symlink(self.out, link)
        self.assert_rejected(flows(), link)


if __name__ == "__main__":
    unittest.main()
