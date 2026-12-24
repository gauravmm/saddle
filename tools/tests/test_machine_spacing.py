"""Measure every type of machine boundary independently on both pinned devices."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from journey_layout import check_machine_spacing


class MachineSpacingTest(unittest.TestCase):
    def test_each_boundary_in_both_coordinate_systems(self) -> None:
        root = Path(self.enterContext(TemporaryDirectory()))
        for ios in (False, True):
            for shifted in ("", "main-01", "main-10", "empty-01", "empty-row", "plus"):
                for frame, previous, following in (
                    ("main-01", "Open Update quick start guide terminal on Cherusci, Idle", "Edit Orchard"),
                    ("main-10", "docs on Cherusci", "Edit Orchard"),
                    ("empty-01", "Connect to Build", "Connect to Workshop"),
                ):
                    height = 44 if ios else 48
                    tops = {
                        "Settings": 0,
                        "Jump to Needs you · 1": 0,
                        "New session on Cherusci": 52,
                        "whip-xr on Cherusci, 2 windows": 52 + height,
                        "scratch on Cherusci, No panes": 52 + height,
                        "Add pane to scratch on Cherusci": 52 + height + (4 if shifted == "plus" else 0),
                        "New session on Orchard": 52 + 2 * height + (44 if shifted == "empty-row" else 8),
                        previous: 160 if ios or frame != "main-01" else 159,
                        following: 160 + height + (12 if shifted == frame else 8),
                    }
                    scale = 1 if ios else 2.625
                    controls = [
                        {"label": label, "bounds": [0, round(top * scale), 120, round((top + height) * scale)]}
                        for label, top in tops.items()
                    ]
                    (root / f"{frame}.ui.json").write_text(json.dumps({"visible": controls}))
                if shifted:
                    with self.assertRaisesRegex(
                        ValueError, "empty-01" if shifted in ("empty-row", "plus") else shifted
                    ):
                        check_machine_spacing(root, ios)
                else:
                    check_machine_spacing(root, ios)
