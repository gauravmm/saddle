"""Shared scenario declarations. Only declared actions, never captured data, become gallery inputs."""

import json
from pathlib import Path
from typing import Any

from .launcher_journey import launcher

OUTPUT = Path(__file__).resolve().parents[1] / "xr-journeys.json"


def step(action: str, description: str, **options: Any) -> dict[str, Any]:
    return {"action": action, **options, "description": description}


def journeys() -> list[dict[str, Any]]:
    flows: list[dict[str, Any]] = [
        {
            "id": "main",
            "nav": "Feed",
            "title": "Monitor hosts and open a session",
            "goal": "I want to collapse spaces on one machine and open a session on another.",
            "steps": [
                step(
                    "Review the feed",
                    "Cherusci shows live latency. Orchard retains its windows and shows when it was last seen while reconnecting.",
                    fullHeight=True,
                ),
                step(
                    "Collapse whip-xr",
                    "The blocked count remains visible after the windows are folded away.",
                    tap="whip-xr on Cherusci, 2 windows, 1 blocked",
                    fullHeight=True,
                ),
                step(
                    "Reveal whip-xr",
                    "Tap the folded title to bring both panes and the approval request back into view.",
                    tap="whip-xr on Cherusci, 2 windows, 1 blocked",
                    expect="Open Check keyboard & XR viewport terminal on Cherusci, Blocked, Approve npm test -- viewport?",
                    fullHeight=True,
                ),
                step(
                    "Fold whip-xr again",
                    "The two panes disappear while the title and blocked count stay in place.",
                    tap="whip-xr on Cherusci, 2 windows, 1 blocked",
                    fullHeight=True,
                ),
                step(
                    "Press and hold whip-xr",
                    "Space actions are available even when the windows are folded away.",
                    longPress="whip-xr on Cherusci, 2 windows, 1 blocked",
                    expect="Close space",
                ),
                step(
                    "Review the close confirmation",
                    "The confirmation gives you a chance to keep the space and its windows.",
                    tap="Close space",
                    expect="Close space?",
                ),
                step(
                    "Keep the space",
                    "Cancelling returns to the feed with whip-xr still collapsed.",
                    tap="Cancel",
                    expect="whip-xr on Cherusci, 2 windows, 1 blocked",
                ),
                step(
                    "Jump to the blocked task",
                    "Needs you opens the folded space and scrolls to the blocked pane.",
                    tap="Jump to Needs you · 1",
                    expect="Open Check keyboard & XR viewport terminal on Cherusci, Blocked, Approve npm test -- viewport?",
                ),
                step(
                    "Fold the last group",
                    "The single docs pane stays above the collapsed group.",
                    scrollToStart=True,
                    tap="whip-xr on Cherusci, 2 windows, 1 blocked",
                    fullHeight=True,
                ),
                step(
                    "Swipe the docs pane left",
                    "The single pane exposes Add pane and Close without an extra space header.",
                    swipeLeft="Open Update quick start guide terminal on Cherusci, Idle",
                    expect="Add pane to docs on Cherusci",
                ),
                step(
                    "Add another pane to docs",
                    "The launcher targets the same space without asking for a folder.",
                    tap="Add pane to docs on Cherusci",
                    expect="Close session launcher",
                ),
                step(
                    "Keep one pane",
                    "Dismiss the launcher to return to the feed.",
                    tap="Close session launcher",
                    expect="Open Update quick start guide terminal on Cherusci, Idle",
                ),
                step(
                    "Open a session",
                    "The shell opens with the recent output for this project.",
                    tap="Open Publish release notes terminal on Orchard, Offline, last known Done",
                    settle=3000,
                ),
            ],
        },
        {
            "id": "search",
            "nav": "Search",
            "title": "Find a running task",
            "goal": "I remember part of a task name and want to find it immediately from the search bar.",
            "steps": [
                step(
                    "Reveal search",
                    "Scroll to the top of the feed to reveal the search field.",
                    start="Jump to Needs you · 1",
                    scrollToStart=True,
                    fullHeight=True,
                ),
                step(
                    "Enter viewport",
                    "Matching tasks filter live across hosts and spaces.",
                    field="Search spaces, hosts and paths",
                    text="viewport",
                ),
                step(
                    "Swipe the blocked task left",
                    "Swiping reveals Close. The tab remains open.",
                    swipeLeft="Open Check keyboard & XR viewport terminal on Cherusci, Blocked, Approve npm test -- viewport?",
                ),
                step(
                    "Review the close request",
                    "The prompt names the tab and host and warns that closing the tab ends all its panes.",
                    tap="Close Check keyboard & XR viewport tab",
                ),
                step(
                    "Keep the tab",
                    "The blocked task remains in the search results.",
                    tap="Cancel",
                    expect="Open Check keyboard & XR viewport terminal on Cherusci, Blocked, Approve npm test -- viewport?",
                ),
                step(
                    "Reveal host settings",
                    "Swipe the machine header left to show the gear.",
                    swipeLeft="New session or add pane on Cherusci",
                    expect="Edit Cherusci",
                ),
                step(
                    "Edit the saved host",
                    "The gear opens the saved connection.",
                    tap="Edit Cherusci",
                    expect="Edit host",
                ),
            ],
        },
        {
            "id": "add",
            "nav": "Add host",
            "title": "Save another server",
            "goal": "I want to save a server now so I can connect to it later.",
            "steps": [
                step(
                    "Open Settings",
                    "Add host is beside the Settings title.",
                    tap="Settings",
                    settle=1800,
                ),
                step(
                    "Add Studio",
                    "Review the sample address and username in the prefilled form.",
                    tap="Add host",
                    fullHeight=True,
                ),
                step(
                    "Save the host",
                    "Studio appears at the bottom of the feed with a Connect action.",
                    scrollToEnd=True,
                    tap="Save host",
                    fullHeight=True,
                ),
            ],
        },
        launcher(),
        {
            "id": "terminal",
            "nav": "Shell",
            "title": "Run a command, then draft a longer one",
            "goal": "I want to read recent output, type straight into the shell, and switch to an editor when a message needs more thought.",
            "steps": [
                step(
                    "Read the output",
                    "The keyboard starts hidden, so the output has the whole screen. Three linked buttons in the scrolling key row let me hide the keyboard, type directly or compose a draft. The selected button shows the current mode.",
                    settle=3000,
                ),
                step(
                    "Show the keys",
                    "The Android keyboard opens below the key row. The prompt stays above them.",
                    tap="Keys",
                    settle=1600,
                ),
                step(
                    "Run pwd",
                    "Typing goes straight to the shell, which prints /home/dev/whip.",
                    type="pwd\n",
                    settle=1200,
                ),
                step(
                    "Switch to the composer",
                    "The message field replaces direct typing. The return arrow sends Enter when the field is empty.",
                    tap="Compose",
                    settle=1600,
                ),
                step(
                    "Draft a message",
                    "The up arrow sends the draft. I can review and edit it first.",
                    field="Message or command…",
                    text="Run the viewport tests, then report any failures.",
                ),
                step(
                    "Hide the keyboard and keep the draft",
                    "The crossed-out keyboard shows that typing is off. The dot marks the unsent draft in this pane.",
                    tap="Hide keyboard",
                    settle=1600,
                ),
            ],
        },
        {
            "id": "browser",
            "nav": "Browser",
            "title": "Preview a page",
            "goal": "Check a page inside Saddle or continue in the phone’s browser.",
            "steps": [
                step(
                    "Open the preview",
                    "The address field opens a fresh tab. Closing the preview discards the tabs.",
                    scrollNavigationEnd=True,
                    tap="Open browser",
                    expect="Open browser menu",
                ),
                step(
                    "Find Open in browser",
                    "Open in browser ↗ becomes available once the tab has a web address. The phone’s browser handles downloads and bookmarks.",
                    tap="Open browser menu",
                    expect="Close browser",
                ),
                step(
                    "Return to the feed",
                    "Closing returns to the same hosts and sessions.",
                    tap="Close browser",
                    expect="Settings",
                ),
            ],
        },
        {
            "id": "xr",
            "nav": "Glasses",
            "title": "Read earlier output with a head tilt",
            "goal": "I want the prompt at my comfortable resting angle and earlier lines visible when I look up.",
            "steps": [
                step("Start on the phone", "The phone preview fits the full double-height terminal."),
                step(
                    "Switch to Glasses",
                    "The simulator shows a cropped view at my resting pitch of −12°.",
                    tap="Glasses",
                ),
                step(
                    "Set bottom here", "The bottom angle is now −12°. The prompt stays in view.", tap="Set bottom here"
                ),
                step(
                    "Look up", "Earlier output fills the viewport as the simulated pitch reaches +12°.", tap="Look up"
                ),
                step("Look down", "I return to the prompt at the saved resting angle.", tap="Look down"),
            ],
        },
        {
            "id": "notification",
            "nav": "Tray",
            "title": "Background session notification",
            "goal": "See the monochrome saddle tray icon and minimal connected-hosts notification in the Android shade.",
            "steps": [
                step(
                    "Open notification shade",
                    "The expanded notification shows the blocked count and explains that swiping it away pauses monitoring.",
                    showBackgroundNotification=True,
                    hostCount=1,
                    disconnected=1,
                    blocked=2,
                    settle=1400,
                ),
            ],
        },
        {
            "id": "settings",
            "title": "Settings",
            "goal": "Browse the settings available on Android in one continuous view.",
            "steps": [
                step(
                    "Settings overview",
                    "Each section shows its current preferences. Hosts lists the saved connections.",
                    start="Settings",
                    fullHeight=True,
                    settle=1800,
                ),
                step(
                    "Check notifications",
                    "Expand Notifications to check alert preferences, test a notification or open system settings.",
                    tap="Notifications, Persistent",
                    fullHeight=True,
                    settle=1000,
                ),
                step(
                    "Review saved hosts",
                    "Each row opens the connection editor and shows how many SSH host keys are trusted.",
                    tap="Hosts, 4 servers on this device",
                    fullHeight=True,
                ),
                step(
                    "Open Downloads",
                    "Expand Downloads to see the history controls and a completed transfer.",
                    scrollToEnd=True,
                    tap="Downloads",
                    fullHeight=True,
                ),
                step(
                    "Keep history for 30 days",
                    "Choose how long to keep finished transfers in the list.",
                    scrollToEnd=True,
                    tap="30 days",
                    expect="Clear history",
                ),
                step(
                    "Review what clearing history removes",
                    "Check that saved files and active or paused transfers will stay on the device.",
                    tap="Clear history",
                    expect="Clear download history?",
                ),
            ],
        },
        {
            "id": "toolbar",
            "title": "Customize the terminal toolbar",
            "goal": "Arrange keys for one keyboard layout, add a divider and restore the defaults.",
            "steps": [
                step(
                    "Open Terminal settings",
                    "The toolbar editor is the first action in Terminal.",
                    tap="Terminal, 11px · 5000 lines",
                    expect="Terminal toolbar",
                ),
                step(
                    "Review the layout",
                    "Choose a keyboard layout and preview the controls for a particular agent.",
                    tap="Terminal toolbar",
                    expect="Edit Esc",
                ),
                step(
                    "Move Esc after Tab",
                    "Drag the handle to reorder a key. The live preview follows the list.",
                    drag="toolbar-handle-full-0",
                    to="toolbar-handle-full-1",
                    expect="Edit Tab",
                ),
                step("Edit Tab", "Regular keys can be changed or removed.", tap="Edit Tab", expect="Remove"),
                step("Remove Tab", "The remaining keys keep their order.", tap="Remove", expect="Edit Esc"),
                step(
                    "Switch layouts",
                    "Hidden keyboard shortcuts have their own order.",
                    tap="Keyboard hidden",
                    expect="Edit Esc",
                ),
                step(
                    "Add a divider",
                    "A divider can be dragged or removed like a key.",
                    tap="Add divider",
                    expect="Edit Divider",
                ),
                step(
                    "Review the reset",
                    "Reset affects both layouts, shared tools and agent assignments.",
                    tap="Reset both layouts",
                    expect="Reset terminal toolbar?",
                ),
                step("Restore defaults", "Confirm to discard the custom layouts.", tap="Reset", expect="Add key"),
            ],
        },
        {
            "id": "empty",
            "nav": "Empty states",
            "title": "Find where to start a session",
            "goal": "Find a space without panes from its machine and recognize disconnected hosts.",
            "steps": [
                step(
                    "Review empty hosts and spaces",
                    "Only active spaces appear in the feed. Build and Workshop offer Connect.",
                    fullHeight=True,
                    start="New session or add pane on Cherusci",
                    expect="New session or add pane on Orchard",
                ),
                step(
                    "Find an empty space",
                    "The picker offers a new pane or removal for scratch.",
                    tap="New session or add pane on Cherusci",
                    expect="Remove empty space scratch",
                ),
            ],
        },
        {
            "id": "pins",
            "nav": "Pinned panes",
            "title": "Keep a pane above the machine list",
            "goal": "Keep shortcuts in view while the original panes stay in their spaces.",
            "steps": [
                step(
                    "Review a blocked pin",
                    "The attention dot takes the place of the pin. Needs you counts the task once.",
                    fullHeight=True,
                    start="Jump to Needs you · 1",
                    expect="Open pinned Check keyboard & XR viewport terminal on Cherusci, Blocked, Approve npm test -- viewport?",
                ),
                step(
                    "Hold the docs pane",
                    "The pane menu includes a pin switch.",
                    longPress="Open Update quick start guide terminal on Cherusci, Idle",
                    expect="Pin agent",
                ),
                step(
                    "Pin the docs pane",
                    "Herdr stores the pin on the terminal.",
                    tap="Pin agent",
                ),
                step(
                    "Compare the shortcuts",
                    "Cherusci:docs identifies the source. The original row stays under Cherusci.",
                    tap="Close",
                    expect="Open pinned Update quick start guide terminal on Cherusci, Idle",
                    fullHeight=True,
                ),
                step(
                    "Open the pinned pane",
                    "The shortcut opens the same terminal as the original row.",
                    tap="Open pinned Update quick start guide terminal on Cherusci, Idle",
                    settle=3000,
                ),
            ],
        },
    ]
    for flow in flows:
        for index, item in enumerate(flow["steps"], 1):
            item["id"] = f"{flow['id']}-{index:02}"
    return flows


def journey(name: str) -> dict[str, Any]:
    return next(flow for flow in journeys() if flow["id"] == name)


def render() -> str:
    return json.dumps(journeys(), indent=2, ensure_ascii=False) + "\n"


def export(*, check: bool = False, path: Path = OUTPUT) -> None:
    data = render()
    if path.is_file() and path.read_text(encoding="utf-8") == data:
        return
    if check:
        raise ValueError("Stale journey file. Run python3 tools/testing/export-journeys.py")
    path.write_text(data, encoding="utf-8")
