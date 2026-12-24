"""Portable launcher checkpoints for native capture, Storybook and live SSH.

The gallery changes agent before starting Shell in docs. SSH launches Pi in
docs and adds a shell after renaming that space. These launches are distinct.
"""

from typing import Any

type Step = dict[str, Any]

SHARED_CHECKPOINTS = (
    "machine",
    "browse",
    "agent-menu",
    "choose-agent",
    "projects",
    "docs",
    "start-here",
    "shells",
    "return",
    "add-pane",
)


def _shared(host: str, projects: str, agent: str, launch: str, space: str) -> dict[str, Step]:
    def tap(action: str, label: str, description: str) -> Step:
        return {"action": action, "tap": label, "description": description}

    actions = {
        "machine": tap(
            "Choose a destination",
            f"New session or add pane on {host}",
            "Start a new session or choose a space on this machine.",
        ),
        "browse": tap("Browse remote folders", "New session", "The launcher opens at the remote home directory."),
        "agent-menu": tap(
            "Check available agents",
            "Choose agent, Codex",
            "Dimmed agents remain selectable. Choosing one checks availability again.",
        ),
        "choose-agent": tap(f"Select {agent}", agent, f"Saddle remembers the choice for {host}."),
        "projects": tap(f"Visit {projects}", projects, f"The action starts {agent} in the current folder."),
        "docs": tap("Choose docs", "docs", "The full remote path stays visible, even in a folder with no children."),
        "start-here": tap(
            "Start the shell" if launch == "Shell" else f"Start {launch}",
            f"Start {launch} here",
            f"The new shell opens in the docs folder on {host}."
            if launch == "Shell"
            else f"{launch} starts in the docs folder on {host}.",
        ),
        "shells": {
            "action": "Hold the keyboard-off button",
            "longPress": "Hide keyboard",
            "description": "Switch shells or go back to Spaces without keeping extra buttons on the terminal.",
        },
        "return": tap("Return to the feed", "Back to Spaces", "Existing sessions open directly from their feed rows."),
        "add-pane": tap(
            "Add a pane",
            f"Add pane to {space} on {host}",
            "The plus beside a space starts another agent or shell there without choosing a folder.",
        ),
    }
    return {name: {"checkpoint": name, **actions[name]} for name in SHARED_CHECKPOINTS}


def launcher() -> dict[str, Any]:
    actions = _shared("Cherusci", "projects", "Claude Code", "Shell", "whip-xr")
    actions["start-here"]["settle"] = 3000
    actions["add-pane"]["expect"] = "Close session launcher"
    steps: list[Step] = [
        {
            "action": "Choose a host",
            "start": actions["machine"]["tap"],
            "scrollToStart": True,
            "description": "The host strip determines where the session will run.",
        }
    ]
    for name, step in actions.items():
        if name == "start-here":
            steps.extend(
                [
                    {
                        "action": "Change the agent",
                        "tap": "Choose agent, Claude Code",
                        "description": "The check marks the current choice.",
                    },
                    {
                        "action": "Select Shell",
                        "tap": "Shell",
                        "description": "Changing the agent keeps the selected folder.",
                    },
                ]
            )
        steps.append(step)
    return {
        "id": "launcher",
        "nav": "New session",
        "title": "Start a session in a remote folder",
        "goal": "Choose a folder and an agent on the host where I tapped plus.",
        "steps": steps,
    }


def live_launcher_steps() -> dict[str, Step]:
    """Resolve varying host and saved-choice labels via native IDs on both devices."""
    steps = _shared("127.0.0.1", "test projects", "Pi", "Pi", "qa")
    for name, test_id in (
        ("machine", "herd-new-session"),
        ("browse", "launcher-new-session"),
        ("agent-menu", "launcher-agent"),
    ):
        del steps[name]["tap"]
        steps[name]["tapId"] = test_id
    steps["add-pane"]["tapPrefix"] = steps["add-pane"].pop("tap").removesuffix("127.0.0.1")
    steps["start-here"]["expectId"] = "terminal-surface"
    steps["return"]["expectId"] = "herd-new-session"
    steps["pane-menu"] = {"checkpoint": "pane-menu", "action": "Choose the pane agent", "tapId": "launcher-agent"}
    steps["choose-shell"] = {"checkpoint": "choose-shell", "action": "Select Shell for the new pane", "tap": "Shell"}
    steps["start-shell"] = {
        "checkpoint": "start-shell",
        "action": "Start a shell in qa",
        "tap": "Start Shell here",
        "expectId": "terminal-surface",
    }
    return steps
