"""Drives the real app on an emulator through adb and reads the platform's own keyboard state."""

from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass
import json
import re
import shlex
import subprocess
import time
from types import TracebackType
from typing import ClassVar
from xml.etree import ElementTree

from android_emulator import Device, EmulatorError

from .wait import wait_until

PACKAGE = "io.github.gauravmm.saddle.e2e"
ACTIVITY = f"{PACKAGE}/io.github.gauravmm.saddle.MainActivity"
UI_TIMEOUT = 60.0  # one UI dump takes seconds on a capped emulator
KEYBOARD_TIMEOUT = 20.0
QUIET = 2.0  # no keyboard activity for this long means it has settled

# android.text.InputType
NO_SUGGESTIONS = 0x00080000
AUTO_CORRECT = 0x00008000

BOUNDS = re.compile(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]")


@dataclass(frozen=True)
class Node:
    id: str
    text: str
    label: str
    bounds: tuple[int, int, int, int]
    selected: bool
    focused: bool
    editable: bool

    @property
    def visible(self) -> bool:
        """Android reports inverted bounds for a control wholly covered, for example by the keyboard."""
        left, top, right, bottom = self.bounds
        return right > left and bottom > top

    @property
    def center(self) -> tuple[int, int]:
        left, top, right, bottom = self.bounds
        return (left + right) // 2, (top + bottom) // 2


@dataclass(frozen=True)
class Keyboard:
    shown: bool
    input_type: int
    package: str


TRACKER = re.compile(
    r"^\s*(?P<time>[\d.]+)\s+\d+\s+\d+ \w ImeTracker: (?P<id>\S+:[0-9a-f]+): (?P<what>\w+)(?: at (?P<phase>\w+))?"
)


def parse_transitions(log: str, shown: bool) -> list[str]:
    """Turn Android's own ImeTracker log into the keyboard's direction changes, starting from `shown`.

    A request that Android drops before animating (already in that state, no focused editor)
    changes nothing on screen. One interrupted mid-animation is visible, so it counts.
    """
    requests: dict[str, str] = {}
    for line in log.splitlines():
        match = TRACKER.match(line)
        if not match:
            continue
        if match["what"] == "onRequestShow":
            requests[match["id"]] = "show"
        elif match["what"] == "onRequestHide":
            requests[match["id"]] = "hide"
        elif match["what"] in {"onCancelled", "onFailed"} and "ANIMATION_CANCEL" not in (match["phase"] or ""):
            requests.pop(match["id"], None)
        elif match["what"] in {"onShown", "onHidden"}:
            # Completion wins: a request can be reported cancelled and still finish.
            requests.setdefault(match["id"], "show" if match["what"] == "onShown" else "hide")
    transitions: list[str] = []
    last = "show" if shown else "hide"
    for direction in requests.values():
        if direction != last:
            transitions.append(direction)
            last = direction
    return transitions


def parse_keys(xml: str) -> dict[str, tuple[int, int]]:
    """Key centres from a `uiautomator dump --windows` of the on-screen keyboard."""
    for window in ElementTree.fromstring(xml).iter("window"):  # noqa: S314
        if window.get("type") == "TYPE_INPUT_METHOD":
            nodes = parse_nodes(ElementTree.tostring(window, encoding="unicode"))
            # Letters are labelled in upper case while shift is on.
            return {node.label.lower() if len(node.label) == 1 else node.label: node.center for node in nodes}
    return {}


def parse_nodes(xml: str) -> list[Node]:
    nodes: list[Node] = []
    # The document comes from uiautomator on our own emulator.
    for element in ElementTree.fromstring(xml).iter("node"):  # noqa: S314
        match = BOUNDS.fullmatch(element.get("bounds", ""))
        if match:
            left, top, right, bottom = (int(value) for value in match.groups())
            nodes.append(
                Node(
                    element.get("resource-id", ""),
                    element.get("text", ""),
                    element.get("content-desc", ""),
                    (left, top, right, bottom),
                    element.get("selected") == "true",
                    element.get("focused") == "true",
                    element.get("class", "").endswith("EditText"),
                )
            )
    return nodes


def parse_keyboard(dump: str) -> Keyboard:
    shown = re.search(r"mInputShown=(true|false)", dump)
    if not shown:
        raise EmulatorError("dumpsys input_method did not report mInputShown.")
    kind = re.search(r"\binputType=0x([0-9a-f]+)", dump)
    package = re.search(r"\bpackageName=(\S+)", dump)
    return Keyboard(shown[1] == "true", int(kind[1], 16) if kind else 0, package[1] if package else "")


class Phone:
    def __init__(self, device: Device) -> None:
        self.device = device
        self._keys: dict[int, dict[str, tuple[int, int]]] = {}

    def shell(self, command: str, timeout: int = 60) -> str:
        return self.device.run("shell", command, timeout=timeout)

    # --- screen -----------------------------------------------------------

    def nodes(self) -> list[Node]:
        """One UI dump of the active window. Empty while the screen is animating."""
        path = "/data/local/tmp/saddle-e2e.xml"
        output = self.shell(f"rm -f {path}; uiautomator dump {path} >/dev/null 2>&1; cat {path} 2>/dev/null || true")
        start = output.find("<?xml")
        return parse_nodes(output[start:]) if start >= 0 else []

    def wait_for(self, what: str, match: Callable[[Node], bool], timeout: float = UI_TIMEOUT) -> Node:
        found: list[Node] = []
        seen: list[Node] = []

        def look() -> bool:
            seen[:] = self.nodes()
            found[:] = [node for node in seen if node.visible and match(node)]
            return bool(found)

        wait_until(f"{what} is on screen", look, timeout, lambda: f"on screen: {describe(seen)}")
        return found[0]

    def by_id(self, test_id: str, timeout: float = UI_TIMEOUT) -> Node:
        return self.wait_for(test_id, lambda node: node.id == test_id, timeout)

    def by_label(self, label: str, timeout: float = UI_TIMEOUT) -> Node:
        return self.wait_for(repr(label), lambda node: label in (node.label, node.text), timeout)

    def tap(self, node: Node) -> None:
        """Tap a control once it has stopped moving; the bar slides with the keyboard."""

        def still() -> bool:
            nonlocal node
            for seen in self.nodes():
                if (seen.id, seen.label, seen.editable) == (node.id, node.label, node.editable):
                    if node.id or node.label or seen.text == node.text:
                        rested = seen.bounds == node.bounds
                        node = seen
                        return rested
            return False

        wait_until(f"{node.id or node.label or node.text} is at rest", still, UI_TIMEOUT)
        self.tap_at(*node.center)

    def tap_at(self, x: int, y: int) -> None:
        self.shell(f"input tap {x} {y}")

    def fill(self, label: str, text: str, clear: int = 0) -> None:
        """Set-up only: injected key events, not the on-screen keyboard."""
        field = self.wait_for(f"field {label!r}", lambda node: node.editable and node.label == label)
        self.tap(field)
        wait_until(f"field {label!r} has focus", lambda: self._focused(label), UI_TIMEOUT)
        if clear:
            self.shell("input keyevent KEYCODE_MOVE_END" + " KEYCODE_DEL" * clear)
        self.shell(f"input text {shlex.quote(text)}")

    def _focused(self, label: str) -> bool:
        return any(node.editable and node.focused and node.label == label for node in self.nodes())

    def scroll_down(self) -> None:
        width, height = self.size()
        self.shell(f"input swipe {width // 2} {height * 5 // 10} {width // 2} {height * 2 // 10} 300")

    # --- lifecycle --------------------------------------------------------

    def launch(self) -> None:
        self.shell(f"am start -W -n {ACTIVITY}")

    def home(self) -> None:
        self.shell("input keyevent KEYCODE_HOME")
        wait_until("the launcher has focus", lambda: not self.has_focus(), KEYBOARD_TIMEOUT)

    def kill(self) -> None:
        """SIGKILL from the launcher, as the low-memory killer does. `am kill` spares the foreground service."""
        self.home()
        pid = self.pid()
        self.shell(f"su 0 kill -9 {pid}")
        wait_until("the process is gone", lambda: self.pid() != pid, KEYBOARD_TIMEOUT)
        # Android hears of the death a little later, and drops a launch that arrives before that.
        activity = f"dumpsys activity activities | grep 'Hist .*{PACKAGE}/' || true"
        wait_until("Android removes the dead activity", lambda: not self.shell(activity).strip(), KEYBOARD_TIMEOUT)

    def pid(self) -> str:
        return self.shell(f"pidof {PACKAGE} || true").strip()

    def has_focus(self) -> bool:
        return PACKAGE in self.shell("dumpsys window displays | grep -m1 mCurrentFocus || true")

    def back_key(self) -> None:
        self.shell("input keyevent KEYCODE_BACK")

    def back_gesture(self) -> None:
        width, height = self.size()
        self.shell(f"input swipe 2 {height // 3} {width // 2} {height // 3} 150")

    def size(self) -> tuple[int, int]:
        match = re.findall(r"size: (\d+)x(\d+)", self.shell("wm size"))[-1]
        return int(match[0]), int(match[1])

    # --- keyboard ---------------------------------------------------------

    def keyboard(self) -> Keyboard:
        return parse_keyboard(self.shell("dumpsys input_method"))

    def expect_keyboard(self, shown: bool, timeout: float = KEYBOARD_TIMEOUT) -> Keyboard:
        wait_until(f"the keyboard is {'shown' if shown else 'hidden'}", lambda: self.keyboard().shown == shown, timeout)
        return self.keyboard()

    def keys(self) -> dict[str, tuple[int, int]]:
        """Where the on-screen keyboard's keys are. Read once per input type; a dump is slow."""
        kind = self.expect_keyboard(True).input_type
        if kind not in self._keys:
            path = "/data/local/tmp/saddle-e2e-keys.xml"

            def look() -> bool:
                output = self.shell(f"uiautomator dump --windows {path} >/dev/null 2>&1; cat {path}; rm -f {path}")
                start = output.find("<?xml")
                found = parse_keys(output[start:]) if start >= 0 else {}
                self._keys[kind] = found
                return "q" in found and "Space" in found

            wait_until("the on-screen keyboard has drawn its keys", look, UI_TIMEOUT)
        return self._keys[kind]

    def type(self, text: str) -> None:
        """Tap the on-screen keyboard's own keys."""
        names = {" ": "Space", "\n": "Enter"}
        keys = self.keys()
        self.shell("; ".join("input tap {} {}".format(*keys[names.get(char, char)]) for char in text))

    def dismiss_keyboard(self) -> None:
        """The system's own dismiss control under the keyboard: the app gets no Back from it."""
        self.tap_at(*self.keys()["Back"])

    def keyboard_top(self) -> int:
        """The top edge of the on-screen keyboard, from the insets Android gives to apps."""
        state = self.shell("dumpsys window displays | grep 'type=ime ' || true")
        frame = re.search(r"type=ime frame=\[\d+,(\d+)\]\S+ visibleFrame=\S+ visible=true", state)
        if not frame:
            raise AssertionError(f"Android reports no visible keyboard frame:\n{state}")
        return int(frame[1])

    def _now(self) -> str:
        return self.shell("date +%s.%N").strip()[:14]

    def _settled_log(self, start: str) -> list[str]:
        """ImeTracker's lines since `start`, once it has stopped adding to them."""
        lines: list[str] = []

        def log() -> list[str]:
            return self.shell(f"logcat -d -v epoch -T {start} -s ImeTracker:I").splitlines()

        def quiet() -> bool:
            before = log()
            time.sleep(QUIET)
            lines[:] = log()
            return len(lines) == len(before)

        wait_until("the keyboard comes to rest", quiet, UI_TIMEOUT)
        return lines

    @contextmanager
    def app_never_asks_to(self, *moves: str) -> Generator[None]:
        """Fail if the app itself requests any of these moves, even one that is then cancelled."""
        start = self._now()
        yield
        requests = tuple(f"onRequest{move.capitalize()} at ORIGIN_CLIENT" for move in moves)
        asked = [
            line
            for line in self._settled_log(start)
            if f" {PACKAGE}:" in line and any(request in line for request in requests)
        ]
        if asked:
            raise AssertionError("the app moved the keyboard:\n" + "\n".join(asked))

    @contextmanager
    def transitions(self, *expected: str) -> Generator[None]:
        """Fail unless the keyboard makes exactly these moves ("show", "hide") during the block."""
        shown = self.keyboard().shown
        start = self._now()
        yield
        final = expected[-1] == "show" if expected else shown
        lines = self._settled_log(start)
        actual = parse_transitions("\n".join(lines), shown)
        visible = self.keyboard().shown
        if actual != list(expected) or visible != final:
            raise AssertionError(
                f"keyboard moved {actual} and is {'shown' if visible else 'hidden'}, "
                f"expected {list(expected)} and {'shown' if final else 'hidden'}\n" + "\n".join(lines)
            )


class HardwareKeyboard:
    """A USB keyboard plugged into the emulator with Android's own uinput tool."""

    ROWS = ((16, "qwertyuiop"), (30, "asdfghjkl"), (44, "zxcvbnm"), (57, " "), (28, "\n"))
    CODES: ClassVar = {char: first + index for first, row in ROWS for index, char in enumerate(row)}
    NAME = "Saddle E2E keyboard"

    def __init__(self, phone: Phone) -> None:
        self.phone = phone
        self.process: subprocess.Popen[str] | None = None

    def __enter__(self) -> "HardwareKeyboard":
        self.process = subprocess.Popen(
            [*self.phone.device.command, "shell", "uinput", "-"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            text=True,
        )
        set_event_types, set_keys, key_events = 100, 101, 1
        self._send(
            command="register",
            name=self.NAME,
            vid=0x1209,
            pid=0x0001,
            bus="usb",
            configuration=[
                {"type": set_event_types, "data": [key_events]},
                {"type": set_keys, "data": list(range(1, 112))},
            ],
        )
        wait_until("the hardware keyboard is attached", self.attached, KEYBOARD_TIMEOUT)
        return self

    def __exit__(
        self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None
    ) -> None:
        if self.process and self.process.stdin:
            self.process.stdin.close()
            self.process.wait(timeout=20)
        wait_until("the hardware keyboard is detached", lambda: not self.attached(), KEYBOARD_TIMEOUT)

    def attached(self) -> bool:
        return self.NAME in self.phone.shell("dumpsys input")

    def type(self, text: str) -> None:
        for char in text:
            for down in (1, 0):
                self._send(command="inject", events=[1, self.CODES[char], down, 0, 0, 0])

    def _send(self, **message: object) -> None:
        if not self.process or not self.process.stdin:
            raise EmulatorError("The hardware keyboard is not attached.")
        self.process.stdin.write(json.dumps({"id": 1, **message}) + "\n")
        self.process.stdin.flush()


def describe(nodes: list[Node]) -> str:
    names = [node.id or node.label or node.text for node in nodes]
    return ", ".join(name for name in names if name and not name.startswith(("android:", PACKAGE)))[:600] or "nothing"
