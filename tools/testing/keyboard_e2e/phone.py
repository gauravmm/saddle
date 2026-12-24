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

from android_emulator import Device, EmulatorError

from .screen import Node, Screen
from .wait import wait_until

PACKAGE = "io.github.gauravmm.saddle.e2e"
ACTIVITY = f"{PACKAGE}/io.github.gauravmm.saddle.MainActivity"
UI_TIMEOUT = 30.0
KEYBOARD_TIMEOUT = 20.0
REST = 0.3  # a control that has not moved for this long has stopped
ANIMATION = 0.7  # longer than the keyboard takes to slide after a request
SETTLE = 2.0  # no keyboard activity for this long means that no late flap is coming

# android.text.InputType
NO_SUGGESTIONS = 0x00080000
AUTO_CORRECT = 0x00008000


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


def parse_keyboard(dump: str) -> Keyboard:
    shown = re.search(r"mInputShown=(true|false)", dump)
    if not shown:
        raise EmulatorError("dumpsys input_method did not report mInputShown.")
    kind = re.search(r"\binputType=0x([0-9a-f]+)", dump)
    package = re.search(r"\bpackageName=(\S+)", dump)
    return Keyboard(shown[1] == "true", int(kind[1], 16) if kind else 0, package[1] if package else "")


class Phone:
    can_dismiss_ime: ClassVar[bool] = True
    double_tap_intervals: ClassVar[tuple[int | None, ...]] = (60, 150, 250)

    def expect_direct_keyboard(self) -> None:
        kind = self.expect_keyboard(True).input_type
        assert kind & NO_SUGGESTIONS, f"input type {kind:#x} allows suggestions"
        assert not kind & AUTO_CORRECT, f"input type {kind:#x} asks for autocorrect"

    def move_cursor_left(self) -> None:
        self.shell("input keyevent KEYCODE_DPAD_LEFT")

    def hold(self, x: int, y: int, ms: int) -> None:
        self.shell(f"input swipe {x} {y} {x} {y} {ms}")

    def swipe(self, x: int, y: int, x2: int, y2: int) -> None:
        self.shell(f"input swipe {x} {y} {x2} {y2} 300")

    def __init__(self, device: Device, screen: Screen) -> None:
        self.device = device
        self.screen = screen
        self.visible_controls: set[tuple[str, str]] = set()
        self.tapped_controls: set[tuple[str, str]] = set()
        self.trace: list[str] = []
        self._keys: dict[int, dict[str, tuple[int, int]]] = {}

    def begin_trace(self) -> None:
        self.visible_controls.clear()
        self.tapped_controls.clear()
        self.trace.clear()
        self._start = self._now()

    def rendered_files(self) -> list[str]:
        # A process restart can change PID during the test. Filter by the
        # installed E2E package UID and never retain general application logs.
        packages = self.shell(f"cmd package list packages -U {PACKAGE}")
        uid = re.search(rf"^package:{re.escape(PACKAGE)}\s+uid:(\d+)\b", packages, re.MULTILINE)
        if not uid:
            raise EmulatorError("No installed E2E package UID")
        log = self.shell(f"logcat -d --uid={uid[1]} -v raw -T {self._start} -s ReactNativeJS:I")
        return sorted(set(re.findall(r"^SaddleE2E ([\w./-]+\.tsx)$", log, re.MULTILINE)))

    def shell(self, command: str, timeout: int = 60) -> str:
        return self.device.run("shell", command, timeout=timeout)

    def set_dark_mode(self, dark: bool) -> None:
        self.device.verify_emulator()
        self.shell("cmd uimode night " + ("yes" if dark else "no"))

    # --- screen -----------------------------------------------------------

    def nodes(self) -> list[Node]:
        nodes = self.screen.nodes("active")
        self.visible_controls.update(
            (node.id, node.label) for node in nodes if node.visible and (node.id or node.label)
        )
        return nodes

    def wait_for(self, what: str, match: Callable[[Node], bool], timeout: float = UI_TIMEOUT) -> Node:
        found: list[Node] = []
        seen: list[Node] = []

        def look() -> bool:
            seen[:] = self.nodes()
            found[:] = [node for node in seen if node.visible and match(node)]
            return bool(found)

        wait_until(f"{what} is on screen", look, timeout, lambda: f"on screen: {describe(seen)}")
        if found[0].id or found[0].label:
            self.trace.append("see:" + (found[0].id or found[0].label))
        return found[0]

    def by_id(self, test_id: str, timeout: float = UI_TIMEOUT) -> Node:
        return self.wait_for(test_id, lambda node: node.id == test_id, timeout)

    def by_label(self, label: str, timeout: float = UI_TIMEOUT) -> Node:
        return self.wait_for(repr(label), lambda node: label in (node.label, node.text), timeout)

    def tap(self, node: Node) -> None:
        """Tap a control once it has stopped moving; the bar slides with the keyboard."""
        self._rest()

        since = time.monotonic()

        def still() -> bool:
            nonlocal node, since
            for seen in self.nodes():
                if (seen.id, seen.label, seen.editable) == (node.id, node.label, node.editable):
                    if node.id or node.label or seen.text == node.text:
                        if seen.bounds != node.bounds or not seen.visible:
                            since = time.monotonic()
                        node = seen
                        return time.monotonic() - since >= REST and not self._keyboard_will_cover(node)
            return False

        wait_until(f"{node.id or node.label or node.text} is at rest", still, UI_TIMEOUT)
        self.tap_at(*node.center)
        if node.id or node.label:
            self.tapped_controls.add((node.id, node.label))
            self.trace.append("tap:" + (node.id or node.label))

    def _keyboard_will_cover(self, node: Node) -> bool:
        """A slow keyboard can be on its way before anything has moved. Then this is not where to tap."""
        if not self.keyboard().shown:
            return False
        # Asking for the insets, as keyboard_top does, would itself log keyboard activity.
        state = self.shell("dumpsys window InputMethod | grep -m1 mGivenContentInsets || true")
        top = re.search(r"mGivenContentInsets=\[\d+,(\d+)\]", state)
        return not self._keyboard_drawn() or not top or node.center[1] >= int(top[1])

    def _keyboard_drawn(self) -> bool:
        """Android calls the keyboard shown from the request on, which can be seconds before it is there."""
        return bool(self.screen.nodes("keyboard"))

    def tap_at(self, x: int, y: int) -> None:
        self.shell(f"input tap {x} {y}")

    def double_tap_at(self, x: int, y: int, gap_ms: int | None) -> None:
        """Two taps exactly this far apart by their own clock, which `input` cannot promise on a slow device."""
        assert gap_ms is not None
        self.screen.double_tap(x, y, gap_ms)

    def fill(self, label: str, text: str, clear: int = 0) -> None:
        """Fill a form or draft via injected key events. Direct typing uses the keyboard."""
        field = self.wait_for(f"field {label!r}", lambda node: node.editable and label in (node.id, node.label))
        self.tap(field)
        wait_until(f"field {label!r} has focus", lambda: self._focused(label), UI_TIMEOUT)
        if clear:
            self.shell("input keyevent KEYCODE_MOVE_END" + " KEYCODE_DEL" * clear)
        if text:
            self.shell(f"input text {shlex.quote(text)}")

    def _focused(self, label: str) -> bool:
        return any(node.editable and node.focused and label in (node.id, node.label) for node in self.nodes())

    def scroll_down(self) -> None:
        width, height = self.size()
        self.shell(f"input swipe {width // 2} {height * 5 // 10} {width // 2} {height * 2 // 10} 300")

    # --- lifecycle --------------------------------------------------------

    def launch(self) -> None:
        self.shell(f"am start -W -n {ACTIVITY}")
        self.trace.append("launch")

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
        self.trace.append("kill")

    def pid(self) -> str:
        return self.shell(f"pidof {PACKAGE} || true").strip()

    def has_focus(self) -> bool:
        return PACKAGE in self.shell("dumpsys window displays | grep -m1 mCurrentFocus || true")

    def back_key(self) -> None:
        self.shell("input keyevent KEYCODE_BACK")
        self.trace.append("back")

    def back_gesture(self) -> None:
        width, height = self.size()
        self.shell(f"input swipe 2 {height // 3} {width // 2} {height // 3} 150")
        self.trace.append("back")

    def size(self) -> tuple[int, int]:
        match = re.findall(r"size: (\d+)x(\d+)", self.shell("wm size"))[-1]
        return int(match[0]), int(match[1])

    # --- keyboard ---------------------------------------------------------

    def keyboard(self) -> Keyboard:
        return parse_keyboard(self.shell("dumpsys input_method"))

    def expect_keyboard(self, shown: bool, timeout: float = KEYBOARD_TIMEOUT) -> Keyboard:
        """Wait until the keyboard is there or gone, and has finished sliding."""

        def reached() -> bool:
            if self.keyboard().shown != shown or shown and not self._keyboard_drawn():
                return False
            return self._quiet_for() >= ANIMATION

        wait_until(f"the keyboard is {'shown' if shown else 'hidden'}", reached, timeout)
        return self.keyboard()

    def keys(self) -> dict[str, tuple[int, int]]:
        """Where the on-screen keyboard's keys are, by label. Read once per input type."""
        kind = self.expect_keyboard(True).input_type
        if kind not in self._keys:

            def look() -> bool:
                # Letters are labelled in upper case while shift is on.
                self._keys[kind] = {
                    node.label.lower() if len(node.label) == 1 else node.label: node.center
                    for node in self.screen.nodes("keyboard")
                }
                return "q" in self._keys[kind] and "Space" in self._keys[kind]

            wait_until("the on-screen keyboard has drawn its keys", look, UI_TIMEOUT)
        return self._keys[kind]

    def type(self, text: str) -> None:
        """Tap the on-screen keyboard's own keys."""
        names = {" ": "Space", "\n": "Enter"}
        keys = self.keys()
        self.shell("; ".join("input tap {} {}".format(*keys[names.get(char, char)]) for char in text))
        for node in self.nodes():
            if node.id in {"terminal-input-keys", "terminal-input-compose"}:
                self.trace.append("type:" + node.id.removeprefix("terminal-input-"))
                break

    def backspace(self, count: int) -> None:
        """Use the IME's own delete key, including when the editor reports no text."""
        keys = self.keys()
        x, y = keys.get("Backspace") or keys["Delete"]
        # Keep adb commands short while sending consecutive taps without a delay.
        for start in range(0, count, 32):
            self.shell("; ".join([f"input tap {x} {y}"] * min(32, count - start)))
        self.trace.append(f"delete:{count}")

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

    def _log(self, start: str) -> list[str]:
        return self.shell(f"logcat -d -v epoch -T {start} -s ImeTracker:I").splitlines()

    def _now(self) -> str:
        return self.shell("date +%s.%N").strip()[:14]

    def _quiet_for(self) -> float:
        """Seconds since Android last logged keyboard activity, up to a few."""
        now = float(self._now())
        times = [float(line.split()[0]) for line in self._log(f"{now - 5:.3f}") if TRACKER.match(line)]
        return now - max(times, default=now - 5)

    def _rest(self) -> None:
        wait_until("the keyboard is at rest", lambda: self._quiet_for() >= ANIMATION, KEYBOARD_TIMEOUT)

    def _settle(self) -> None:
        time.sleep(SETTLE)
        wait_until("the keyboard settles", lambda: self._quiet_for() >= SETTLE, UI_TIMEOUT)

    @contextmanager
    def app_never_asks_to(self, *moves: str) -> Generator[None]:
        """Fail if the app itself requests any of these moves, even one that is then cancelled."""
        start = self._now()
        yield
        self._settle()
        requests = tuple(f"onRequest{move.capitalize()} at ORIGIN_CLIENT" for move in moves)
        asked = [
            line for line in self._log(start) if f" {PACKAGE}:" in line and any(request in line for request in requests)
        ]
        if asked:
            raise AssertionError("the app moved the keyboard:\n" + "\n".join(asked))

    @contextmanager
    def transitions(self, *expected: str, settle: bool = False) -> Generator[None]:
        """Fail unless the keyboard makes exactly these moves ("show", "hide") during the block.

        With `settle`, also wait out the time in which a late extra move would come. Without it, a
        block that expects no move must itself wait for the effect of what it does.
        """
        self._rest()
        shown = self.keyboard().shown
        start = self._now()
        yield
        final = expected[-1] == "show" if expected else shown
        if settle:
            self._settle()
        else:
            self.expect_keyboard(final)
        lines = self._log(start)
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
