"""Verify a native layout invariant before comparing or accepting screenshots."""

import json
from pathlib import Path

from xr_journey_report import read_confined


def check_collapse(output: Path) -> None:
    """The first space title and preceding machine must stay fixed while rows disappear."""
    measurements: list[list[list[int]]] = []
    for index, expanded in enumerate((True, False, True, False), 1):
        frame = f"main-{index:02}"
        controls = json.loads(read_confined(output, frame + ".ui.json", ".json"))["visible"]
        labels = [str(c["label"]).split(",")[0] for c in controls]
        if ("Open Check keyboard & XR viewport terminal on Cherusci" in labels) != expanded:
            raise ValueError(f"{frame}: expected whip-xr expanded={expanded}")
        positions: list[list[int]] = []
        for label in ("New session on Cherusci", "whip-xr on Cherusci"):
            if labels.count(label) != 1:
                raise ValueError(f"{frame}: expected one {label}")
            bounds: list[int] | None = controls[labels.index(label)].get("bounds")
            if not isinstance(bounds, list) or len(bounds) != 4 or not all(type(x) is int for x in bounds):
                raise ValueError(f"{frame}: missing bounds for {label}, record native journeys again")
            if bounds[0] >= bounds[2] or bounds[1] >= bounds[3]:
                raise ValueError(f"{frame}: invisible {label}")
            positions.append(bounds)
        measurements.append(positions)
    if any(boxes != measurements[0] for boxes in measurements[1:]):
        raise ValueError(f"Machine or space title shifted on collapse: {measurements}")
