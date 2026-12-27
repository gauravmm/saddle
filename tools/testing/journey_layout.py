"""Verify a native layout invariant before comparing or accepting screenshots."""

import json
from pathlib import Path

from xr_journey_report import read_confined


def check_shell_layout(output: Path, *, unfolded: bool) -> None:
    """Check the first prompt and control strip in both fixed Android emulator profiles."""
    scale = (520 if unfolded else 420) / 160
    frames = ["launcher-10", "terminal-01", "terminal-02", "terminal-04"]
    if unfolded:
        frames.extend(["terminal-07", "terminal-08"])
    for frame in frames:
        controls = json.loads(read_confined(output, frame + ".ui.json", ".json"))["visible"]
        boxes = {n["id"] or n["label"]: n["bounds"] for n in controls}
        # The prompt must clear the top edge without a full 48dp title bar.
        surface = boxes.get("terminal-surface")
        if not surface or not 0 < surface[1] < 48 * scale:
            raise ValueError(f"{frame}: expected a safe top gap without a header, got {surface}")
        if unfolded:
            label = "Show Spaces" if frame == "terminal-07" else "Hide Spaces"
            toggle = boxes.get(label)
            modes = boxes.get("terminal-mode-hidden")
            if (
                not toggle
                or not modes
                or not (
                    toggle[0] < toggle[2] <= modes[0] <= toggle[2] + 8 * scale
                    and modes[1] <= (toggle[1] + toggle[3]) / 2 <= modes[3]
                )
            ):
                raise ValueError(f"{frame}: {label} must precede the keyboard modes in the same row")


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
        for label in ("New session or add pane on Cherusci", "whip-xr on Cherusci"):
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


def check_machine_spacing(output: Path, ios: bool, *, unfolded: bool = False) -> None:
    """iOS reports points, Android reports physical pixels at the configured density."""
    scale = 1 if ios else (520 if unfolded else 420) / 160

    def bounds(frame: str, label: str) -> list[float]:
        controls = json.loads(read_confined(output, f"{frame}.ui.json", ".json"))["visible"]
        matches = [item.get("bounds") for item in controls if item["label"].split(",")[0] == label]
        if len(matches) != 1 or not matches[0] or len(matches[0]) != 4:
            raise ValueError(f"{frame}: missing or ambiguous bounds for {label}")
        return [value / scale for value in matches[0]]

    def box(frame: str, label: str) -> tuple[float, float]:
        _, top, _, bottom = bounds(frame, label)
        return top, bottom

    def check(name: str, actual: float, expected: float) -> None:
        if abs(actual - expected) > 1 / scale + 1e-9:
            raise ValueError(f"{name}: expected {expected}, measured {actual:.2f}")

    for label in ("New session or add pane on Cherusci", "whip-xr on Cherusci", "Jump to Needs you · 1", "Settings"):
        top, bottom = box("main-01", label)
        check(label, bottom - top, 44 if ios else 48)
    # Android puts the accessibility rectangle just inside the 1 dp card border.
    border = 0 if ios else 1
    single = "Open Update quick start guide terminal on Cherusci"
    for frame, previous, following, inset, expected in (
        ("main-01", "New session or add pane on Cherusci", single, border, 8),
        ("main-01", single, "whip-xr on Cherusci", border, 0),
        ("main-01", "Open Compare XR pitch dead-zone terminal on Cherusci", "Orchard", border, 16),
        ("main-02", "whip-xr on Cherusci", "Orchard", 0, 16),
        ("empty-01", "Connect to Build", "Connect to Workshop", 0, 16),
        # Search begins with a machine whose only space has two panes.
        ("search-01", "New session or add pane on Cherusci", "whip-xr on Cherusci", 0, 0),
        ("search-01", "Open Compare XR pitch dead-zone terminal on Cherusci", "Orchard", border, 16),
    ):
        gap = box(frame, following)[0] - box(frame, previous)[1] - inset
        check(f"{frame} after {previous}", gap, expected)

    # Compare the trailing edges in two sheets on the same device. The normal
    # launcher has no empty spaces at all, but must keep the delete column.
    empty = bounds("empty-02", "Add pane to scratch on Cherusci")
    trash = bounds("empty-02", "Remove empty space scratch")
    check("empty-02 trash column", trash[2] - trash[0], 44 if ios else 48)
    check("empty-02 trash alignment", empty[2], trash[0])
    for space in ("docs", "whip-xr"):
        normal = bounds("launcher-02", f"Add pane to {space} on Cherusci")
        check(f"launcher-02 reserved column for {space}", normal[2], empty[2])
