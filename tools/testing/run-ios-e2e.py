#!/usr/bin/env python3
"""Exercise Saddle on a disposable iPhone simulator, using the same SSH recorder as Android."""

import argparse
from collections.abc import Generator
from contextlib import contextmanager
from concurrent.futures import ProcessPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest

from ios_driver import APP, BUNDLE, IOSDriver
from keyboard_e2e import scenarios
from keyboard_e2e.journeys import export
from keyboard_e2e.app import CONNECT_TIMEOUT, CONTAINER, MODE_BUTTON, App, Mode
from keyboard_e2e.backend import USERNAME, Backend, build_image
from keyboard_e2e.phone import KEYBOARD_TIMEOUT, UI_TIMEOUT, Keyboard, Phone
from keyboard_e2e.screen import Node
from keyboard_e2e.wait import wait_until


class IPhone(Phone):
    """Use the common accessibility queries, traces and scenarios with XCUITest input."""

    def __init__(self, driver: IOSDriver):
        self.driver = driver
        self.visible_controls = set()
        self.tapped_controls = set()
        self.trace = []
        self.hidden_button: Node | None = None
        self.background = False
        self.log = Path(driver.sim("get_app_container", BUNDLE, "data")) / "Documents/keyboard.log"
        self.seeded = False

    def begin_trace(self) -> None:
        self.visible_controls.clear()
        self.tapped_controls.clear()
        self.trace.clear()

    def rendered_files(self) -> list[str]:
        # Only Android collects JS execution evidence.
        return []

    def set_dark_mode(self, dark: bool) -> None:
        self.driver.sim("ui", "appearance", "dark" if dark else "light")

    def nodes(self) -> list[Node]:
        if self.background:
            return []
        items = self.driver.nodes()
        # Dismiss only these iOS first-use prompts on the disposable simulator.
        for title, button in (("Save Password?", "Not Now"), ("Speed up your typing by sliding", "Continue")):
            if any(node.label.startswith(title) for node in items):
                action = next((node for node in items if node.label == button), None)
                if action:
                    self.tap(action)
                    items = self.driver.nodes()
        self.visible_controls.update((item.id, item.label) for item in items if item.id or item.label)
        for item in items:
            if item.id == MODE_BUTTON + "hidden" and item.visible:
                self.hidden_button = item
        return items

    def fill(self, label: str, text: str, clear: int = 0) -> None:
        if label == "Tab name, optional":
            # The tab editor selects its text on focus. Tapping its initial
            # coordinates as the keyboard lifts the sheet can hit Cancel.
            self.expect_keyboard(True)
            field = self.wait_for(label, lambda n: n.editable and n.label == label)

            def settled() -> bool:
                nonlocal field
                previous = field.bounds
                time.sleep(0.35)
                field = self.wait_for(label, lambda n: n.editable and n.label == label)
                return field.bounds == previous

            wait_until("tab editor to stop moving", settled, UI_TIMEOUT)
            # Collapse the initial selection at the end before deleting.
            self.tap_at(field.bounds[2] - 16, field.center[1])
            self.driver.type("\b" * clear + text)
            return
        if clear and label == "terminal-compose-input":
            # Reopening the draft restores the caret at the end. A tap in the
            # middle of the field would leave the trailing text untouched.
            self.expect_keyboard(True)
            self.driver.type("\b" * clear + text)
            return
        self.driver.fill(label, "\b" * clear + text)

    def tap(self, node: Node) -> None:
        # iOS moves the toolbar as suggestions appear and the draft resizes.
        # Wait for two stable readings before tapping near the keyboard.
        if node.id.startswith(MODE_BUTTON) or node.id in {"terminal-compose-expand", "terminal-compose-send"}:

            def stationary() -> bool:
                nonlocal node
                previous = node.bounds
                time.sleep(0.35)
                node = self.by_id(node.id)
                return node.bounds == previous

            wait_until(f"{node.id} to settle", stationary, UI_TIMEOUT)
        self.tap_at(*node.center)
        self.tapped_controls.add((node.id, node.label))
        self.trace.append("tap:" + (node.id or node.label))

    def tap_at(self, x: int, y: int) -> None:
        self.driver.call("tap", x, y)

    def by_label(self, label: str, timeout: float = UI_TIMEOUT) -> Node:
        if label == "Backspace":
            return self.wait_for(label, lambda n: n.label.lower() in {"delete", "backspace"}, timeout)
        return super().by_label(label, timeout)

    def size(self) -> tuple[int, int]:
        width, height = self.driver.call("size")
        return width, height

    def home(self) -> None:
        self.driver.call("home")
        self.background = True
        # XCUIDevice returns during the Home animation. Let UIKit finish the
        # background transition before activating or terminating the app.
        time.sleep(1)

    def launch(self) -> None:
        self.driver.call("activate")
        self.background = False

    def kill(self) -> None:
        # Match Android's low-memory kill after backgrounding. Allow the
        # 300 ms composer save debounce to expire before suspending the app.
        time.sleep(0.5)
        self.home()
        self.driver.call("kill")

    def type(self, text: str) -> None:
        self.expect_keyboard(True)
        self.driver.call("keys", text)

    def backspace(self, count: int) -> None:
        self.driver.call("keys", "\b" * count)

    can_dismiss_ime = False
    double_tap_intervals = (None,)  # XCUITest owns tap timing.

    def expect_direct_keyboard(self) -> None:
        self.expect_keyboard(True)  # UIKit has no Android inputType flags.

    def move_cursor_left(self) -> None:
        self.driver.call("left")
        self.expect_keyboard(True)  # cursor keys temporarily use hardware input

    def hold(self, x: int, y: int, ms: int) -> None:
        self.driver.call("hold", x, y, ms / 1000)

    def swipe(self, x: int, y: int, x2: int, y2: int) -> None:
        self.driver.call("swipe", x, y, x2, y2)

    def double_tap_at(self, x: int, y: int, gap_ms: int | None) -> None:
        self.driver.call("double", x, y)

    def keyboard_top(self) -> int:
        return self.by_id("ios-keyboard").bounds[1]

    def shown(self) -> bool:
        return any(node.id == "ios-keyboard" for node in self.nodes())

    def expect_keyboard(self, shown: bool, timeout: float = KEYBOARD_TIMEOUT) -> Keyboard:
        wait_until(f"iOS keyboard visible={shown}", lambda: self.shown() == shown, timeout)
        return Keyboard(shown, 0, BUNDLE)

    def events(self) -> list[str]:
        return self.log.read_text().splitlines() if self.log.exists() else []

    @contextmanager
    def app_never_asks_to(self, *moves: str) -> Generator[None]:
        start = len(self.events())
        yield
        events = self.events()[start:]
        requests = {"will" + move.capitalize() for move in moves}
        if requests.intersection(events):
            raise AssertionError(f"Unexpected keyboard request in {events}")

    @contextmanager
    def transitions(self, *expected: str, settle: bool = False) -> Generator[None]:
        initial = "show" if self.shown() else "hide"
        start = len(self.events())
        yield
        self.expect_keyboard((expected[-1] if expected else initial) == "show")
        if settle:
            time.sleep(1)
        # XCUITest exposes the keyboard at the start of its animation. Await
        # completion before evaluating the entire sequence, including flicker.
        events = self.events()[start:]
        if expected and expected[-1] not in events:
            wait_until(
                "UIKit keyboard " + expected[-1], lambda: expected[-1] in self.events()[start:], KEYBOARD_TIMEOUT
            )
            events = self.events()[start:]
        changes = [initial]
        for event in events:
            # Only completed UIKit animations count as visible transitions.
            # An interrupted request still matters in app_never_asks_to above.
            if event in {"show", "hide"} and event != changes[-1]:
                changes.append(event)
        if changes[1:] != list(expected):
            raise AssertionError(f"UIKit keyboard changed {changes[1:]}, expected {expected}")


class IOSApp(App):
    phone: IPhone

    @staticmethod
    def _composer_portal(nodes: list[Node]) -> bool:
        if any(node.id.startswith((CONTAINER, MODE_BUTTON)) or node.id == "terminal-key-row" for node in nodes):
            return False
        visible = {node.id for node in nodes if node.visible}
        return {"terminal-compose-input", "terminal-compose-expand", "terminal-compose-send"} <= visible

    def mode(self) -> Mode | None:
        mode = super().mode()
        if mode is not None:
            return mode
        # After returning to a terminal, XCUI can expose only the composer
        # portal. Accept its complete control set only when the toolbar is absent.
        return "compose" if self._composer_portal(self.phone.nodes()) else None

    def _hidden_point(self, button: Node) -> tuple[int, int] | None:
        nodes = self.phone.nodes()
        if not self._composer_portal(nodes):
            return None
        actions = {"terminal-compose-expand", "terminal-compose-send"}
        bottom = max(n.bounds[3] for n in nodes if n.visible and n.id in actions)
        top = min((n.bounds[1] for n in nodes if n.visible and n.id == "ios-keyboard"), default=0)
        # XCUI sometimes excludes the suggestions strip from the keyboard frame.
        # Keep the tap inside the single toolbar row using its measured button height.
        height = button.bounds[3] - button.bounds[1]
        if top - bottom < height or top - bottom > 4 * height:
            return None
        return button.center[0], bottom + min((top - bottom) // 2, height)

    def enter(self, mode: Mode) -> None:
        button = self.phone.hidden_button
        if mode == "hidden" and button:
            point = self._hidden_point(button)
            if point:
                time.sleep(0.35)
                if self._hidden_point(button) == point:
                    self.phone.tap_at(*point)
                    self.expect_mode(mode)
                    self.phone.expect_keyboard(False)
                    self.phone.trace.append("tap:hide-at-measured-position")
                    return
        super().enter(mode)

    def seed(self) -> None:
        phone = self.phone
        phone.hidden_button = None
        if phone.seeded:
            phone.driver.sim("uninstall", BUNDLE)
            phone.driver.install()
            phone.log = Path(phone.driver.sim("get_app_container", BUNDLE, "data")) / "Documents/keyboard.log"
        phone.seeded = True
        phone.driver.launch([])
        phone.background = False
        phone.tap(phone.by_label("Settings", CONNECT_TIMEOUT))
        phone.tap(phone.by_label("Add host", CONNECT_TIMEOUT))
        for label, value in [
            ("SSH host or IP", "127.0.0.1"),
            ("Port", str(self.backend.port)),
            ("SSH user", USERNAME),
            ("SSH password", self.backend.password),
        ]:
            phone.driver.fill(label, ("\b\b" if label == "Port" else "") + value)
            if label == "SSH password":
                continue  # iOS may mask the entire field with a fixed-length value
            # A busy simulator can drop a keystroke during keyboard changes.
            # Read back each field and never attempt a non-loopback connection.
            for attempt in range(3):
                field = next(n for n in phone.nodes() if n.editable and n.label == label)
                if field.text == value:
                    break
                if attempt == 2:
                    raise AssertionError(f"Failed to fill {label}")
                phone.driver.type("\b" * len(field.text) + value)
        host = next(n for n in phone.nodes() if n.editable and n.label == "SSH host or IP")
        if host.text != "127.0.0.1":
            raise AssertionError("Refusing a non-loopback test connection")
        phone.driver.scroll_to_end()
        phone.tap(phone.by_label("Connect"))
        phone.tap(phone.by_label("Trust host", CONNECT_TIMEOUT))
        # Passwords can take over the foreground several seconds after login.
        time.sleep(3)
        self.open_shells()
        phone.tap(phone.by_label("Back to Spaces", CONNECT_TIMEOUT))
        # A late password prompt can consume the first navigation tap.
        # Retry only this setup step, and only on the original terminal.
        time.sleep(1)
        controls = phone.nodes()
        if any(n.label == "Back to Spaces" for n in controls) and not any(n.id == "herd-new-session" for n in controls):
            phone.tap(phone.by_label("Back to Spaces"))
        self.open_terminal()

    def expect_composer_focus(self, *, typing_next: bool = False) -> None:
        # XCUI focus is directional. Typing without tapping proves editor focus.
        if not typing_next:
            self.phone.type("z")
            self.typed_draft("z")
            self.phone.backspace(1)

    def compose_double_tap_target(self) -> tuple[int, int]:
        # The suggestions bar moves the toolbar upward by 27 pt on
        # iPhone 17. Measure both hit regions, then use one fixed point.
        self.enter("compose")
        time.sleep(0.35)
        compose = self.phone.by_id(MODE_BUTTON + "compose").bounds
        self.enter("keys")
        self.expect_modes_above_keyboard()
        time.sleep(0.35)
        keys = self.phone.by_id(MODE_BUTTON + "compose").bounds
        left, top = max(keys[0], compose[0]), max(keys[1], compose[1])
        right, bottom = min(keys[2], compose[2]), min(keys[3], compose[3])
        if right <= left or bottom <= top:
            raise AssertionError(f"Compose targets do not overlap: {keys}, {compose}")
        return (left + right) // 2, (top + bottom) // 2


def suite(patterns: list[str]) -> unittest.TestSuite:
    return scenarios.suite("ios", patterns)


def main() -> int:
    export()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-k", action="append", default=[])
    parser.add_argument("--shards", type=int, default=os.environ.get("SADDLE_IOS_SHARDS", "1"))
    options = parser.parse_args()
    if options.shards < 1:
        parser.error("Use a positive number of simulators")
    tests = suite(options.k)
    if not tests.countTestCases():
        parser.error("No tests matched")
    if os.environ.get("SADDLE_IOS_HOST"):
        return subprocess.call(
            [
                Path(__file__).with_name("ios-remote.sh"),
                "tools/testing/run-ios-e2e.py",
                *sys.argv[1:],
                "--shards",
                str(options.shards),
            ]
        )
    output = APP.parents[1] / "keyboard-ios"
    output.mkdir(exist_ok=True)
    with docker_server():
        build_image()
        count = min(options.shards, tests.countTestCases())
        if count == 1:
            return run(tests, output)
        # Run each simulator in its own process. Each has a fresh SSH backend
        # and its own Scenario class variables. Test IDs never overlap.
        with ProcessPoolExecutor(max_workers=count) as pool:
            jobs = [pool.submit(run_shard, options.k, index, count, output) for index in range(count)]
            return max(job.result() for job in jobs)


def run_shard(patterns: list[str], index: int, count: int, output: Path) -> int:
    return run(scenarios.suite("ios", patterns, index, count), output)


@contextmanager
def docker_server() -> Generator[None]:
    docker = Path.home() / "saddle-e2e"
    if not (docker / "docker-cli/docker").exists():
        yield
        return
    os.environ["PATH"] = str(docker / "docker-cli") + ":" + os.environ["PATH"]
    os.environ["DOCKER_HOST"] = "unix://" + str(docker / "lima/docker/sock/docker.sock")
    os.environ["DOCKER_CONFIG"] = str(docker / "home/.docker")
    # Keep the Lima configuration isolated from Xcode's HOME.
    env = {**os.environ, "LIMA_HOME": str(docker / "lima"), "HOME": str(docker / "home"), "TMPDIR": str(docker / "tmp")}
    lima = docker / "lima-dist/bin/limactl"
    status = subprocess.check_output([lima, "list", "docker", "--format", "{{.Status}}"], env=env, text=True).strip()
    if status == "Running":
        yield
        return
    subprocess.run([lima, "start", "--tty=false", "docker"], env=env, check=True)
    try:
        yield
    finally:
        subprocess.run([lima, "stop", "docker"], env=env, check=True)


def run(tests: unittest.TestSuite, output: Path) -> int:
    with Backend() as backend, IOSDriver(BUNDLE, APP) as driver:
        phone = IPhone(driver)
        backend.trace = phone.trace
        scenarios.Scenario.phone = phone
        scenarios.Scenario.backend = backend
        scenarios.Scenario.app = IOSApp(phone, backend)
        scenarios.Scenario.output = output

        def capture(self: scenarios.Scenario) -> None:
            print("UIKit events:", phone.events(), file=sys.stderr)
            driver.sim("io", "screenshot", str(output / f"{self.id()}.png"))

        scenarios.Scenario.capture = capture
        result = unittest.TextTestRunner(verbosity=2).run(tests)
        return int(not result.wasSuccessful() or bool(result.skipped))


if __name__ == "__main__":
    sys.exit(main())
