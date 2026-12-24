"""Android journeys for a flat, unfolded display, including the Spaces toggle."""

from copy import deepcopy
from pathlib import Path
from typing import Any

OUTPUT = Path("artifacts/journeys-android-unfolded")


def unfolded_flows(flows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Preserve the phone steps and their numbering for side-by-side review."""
    unfolded = deepcopy(flows)
    for flow in unfolded:
        if flow["id"] == "terminal":
            flow["steps"][0]["description"] = (
                "Spaces stays open beside the terminal. I can read the output and choose how to type."
            )
            flow["steps"].extend(
                [
                    {
                        "id": "terminal-07",
                        "action": "Hide Spaces",
                        "tap": "Hide Spaces",
                        "expect": "Show Spaces",
                        "spacesVisible": False,
                        "description": "The same terminal fills the available width. My draft stays in this pane.",
                    },
                    {
                        "id": "terminal-08",
                        "action": "Show Spaces",
                        "tap": "Show Spaces",
                        "expect": "Hide Spaces",
                        "spacesVisible": True,
                        "description": "Spaces returns beside my shell. I can pick up where I left off.",
                    },
                ]
            )
    return unfolded
