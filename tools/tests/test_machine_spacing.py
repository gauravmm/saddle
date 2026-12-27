"""Measure compact and grouped feed boundaries and the existing-space picker."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from journey_layout import check_machine_spacing


class MachineSpacingTest(unittest.TestCase):
    def test_each_boundary_in_both_coordinate_systems(self) -> None:
        root = Path(self.enterContext(TemporaryDirectory()))
        for ios in (False, True):
            height = 44 if ios else 48
            border = 0 if ios else 1
            scale = 1 if ios else 2.625
            for shifted in (
                "",
                "main-01 after Open",
                "main-01",
                "main-02",
                "empty-01",
                "empty-02",
                "launcher-02",
                "search-01 after New",
                "search-01 after Open",
            ):
                with self.subTest(ios=ios, shifted=shifted):

                    def frame(
                        name: str, controls: dict[str, tuple[int, int, int]], scale: float = scale, height: int = height
                    ) -> None:
                        visible = [
                            {"label": label, "bounds": [round(n * scale) for n in (left, top, right, top + height)]}
                            for label, (left, top, right) in controls.items()
                        ]
                        (root / f"{name}.ui.json").write_text(json.dumps({"visible": visible}))

                    host = 52
                    single = host + height + 8 + border
                    group = single + height + border + (8 if shifted == "main-01 after Open" else 0)
                    frame(
                        "main-01",
                        {
                            "Settings": (250, 0, 300),
                            "Jump to Needs you · 1": (0, 0, 100),
                            "New session or add pane on Cherusci": (0, host, 300),
                            "Open Update quick start guide terminal on Cherusci, Idle": (0, single, 300),
                            "whip-xr on Cherusci, 2 windows": (0, group, 250),
                            "Open Compare XR pitch dead-zone terminal on Cherusci": (0, 320, 300),
                            "Orchard": (0, 320 + height + (12 if shifted == "main-01" else 16) + border, 300),
                        },
                    )
                    frame(
                        "main-02",
                        {
                            "whip-xr on Cherusci": (0, group, 250),
                            "Orchard": (0, group + height + (12 if shifted == "main-02" else 16), 300),
                        },
                    )
                    frame(
                        "search-01",
                        {
                            "New session or add pane on Cherusci": (0, host, 300),
                            "whip-xr on Cherusci": (
                                0,
                                host + height + (8 if shifted == "search-01 after New" else 0),
                                250,
                            ),
                            "Open Compare XR pitch dead-zone terminal on Cherusci": (0, 320, 300),
                            "Orchard": (
                                0,
                                320 + height + (8 if shifted == "search-01 after Open" else 16) + border,
                                300,
                            ),
                        },
                    )
                    frame(
                        "empty-01",
                        {
                            "Connect to Build": (0, 250, 300),
                            "Connect to Workshop": (0, 250 + height + (12 if shifted == "empty-01" else 16), 300),
                        },
                    )
                    frame(
                        "empty-02",
                        {
                            "Add pane to scratch on Cherusci": (0, 220, 300 - height),
                            "Remove empty space scratch": (300 - height, 220, 296 if shifted == "empty-02" else 300),
                        },
                    )
                    frame(
                        "launcher-02",
                        {
                            "Add pane to docs on Cherusci": (0, 220, 300 if shifted == "launcher-02" else 300 - height),
                            "Add pane to whip-xr on Cherusci": (0, 220 + height, 300 - height),
                        },
                    )
                    if shifted:
                        with self.assertRaisesRegex(ValueError, shifted):
                            check_machine_spacing(root, ios)
                    else:
                        check_machine_spacing(root, ios)
