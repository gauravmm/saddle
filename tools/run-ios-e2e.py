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
from keyboard_e2e.app import CONNECT_TIMEOUT, App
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
        return items

    def tap(self, node: Node) -> None:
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

    def launch(self) -> None:
        self.driver.call("activate")
        self.background = False

    def kill(self) -> None:
        self.driver.call("kill")
        self.background = True

    def type(self, text: str) -> None:
        self.expect_keyboard(True)
        self.driver.call("keys", text)

    def backspace(self, count: int) -> None:
        self.driver.call("keys", "\b" * count)

    def shell(self, command: str, timeout: int = 60) -> str:
        # Two shared scenarios still express their gestures as Android input commands.
        match command.split():
            case ["input", "keyevent", "KEYCODE_DPAD_LEFT"]:
                self.driver.call("left")
            case ["input", "swipe", x, y, x2, y2, ms]:
                if (x, y) == (x2, y2):
                    self.driver.call("hold", x, y, int(ms) / 1000)
                else:
                    self.driver.call("swipe", x, y, x2, y2)
            case _:
                raise ValueError(command)
        return ""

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
        changes = [initial]
        for event in self.events()[start:]:
            # Only completed UIKit animations count as visible transitions.
            # An interrupted request still matters in app_never_asks_to above.
            if event in {"show", "hide"} and event != changes[-1]:
                changes.append(event)
        if changes[1:] != list(expected):
            raise AssertionError(f"UIKit keyboard changed {changes[1:]}, expected {expected}")


class IOSApp(App):
    phone: IPhone

    def seed(self) -> None:
        phone = self.phone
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
        phone.tap(phone.by_label("Back to Spaces", CONNECT_TIMEOUT))
        self.open_terminal()


class ModeButtons(scenarios.ModeButtons):
    def test_keys_to_compose(self) -> None:
        self.app.enter("keys")
        with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
            self.app.cycle()
        self.app.expect_mode("compose")
        # XCUI's hasFocus reports directional focus. Prove editor focus by typing
        # without touching the field, then undo the edit for the next case.
        self.phone.type("z")
        self.app.typed_draft("z")
        self.phone.backspace(1)


class Expanding(scenarios.Expanding):
    def test_typing_goes_on_across_expand_and_collapse(self) -> None:
        self.app.enter("compose")
        self.phone.type("cat")
        draft = self.app.typed_draft("cat")
        self.phone.shell("input keyevent KEYCODE_DPAD_LEFT")
        # XCUITest briefly switches to hardware input for a cursor key.
        self.phone.expect_keyboard(True)
        for label, letter, expected in (
            ("Collapse input composer", "r", "cart"),
            ("Expand input composer", "a", "carat"),
        ):
            with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
                self.phone.tap(self.phone.by_id("terminal-compose-expand"))
                self.phone.by_label(label)
            self.phone.type(letter)
            draft = self.app.typed_draft(expected)
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, scenarios.submitted(draft))


class Typing(scenarios.Typing):
    def test_keys_sends_a_misspelling_untouched(self) -> None:
        # iOS has no Android inputType bitmask. Verify the same wire behaviour.
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("qiuck teh \n")
        self.backend.expect("t1", mark, b"qiuck teh \r", settle=True)


class Returning(scenarios.Returning):
    def test_compose_keeps_the_draft_and_leaves_the_keyboard_alone(self) -> None:
        # iPhone has no keyboard dismissal control. Test restoration from
        # the background with the composer open and from the feed after cycling off.
        for route, (leave, come_back) in self.away_and_back().items():
            with self.subTest(route=route):
                self.app.enter("compose")
                self.phone.type("cat")
                draft = self.app.typed_draft("cat")
                if route == "herd":
                    self.app.enter("hidden")
                leave()
                come_back()
                if route == "herd":
                    self.app.expect_mode("hidden")
                    self.app.enter("compose")
                self.app.expect_mode("compose")
                self.app.expect_draft(draft)
                self.discard_draft()


class RapidToggling(scenarios.Scenario):
    def test_double_tapping_advances_twice(self) -> None:
        # XCUITest controls double-tap timing itself.
        self.app.enter("keys")
        self.app.expect_toggle_above_keyboard()
        x, y = self.phone.by_id("terminal-mode-toggle").center
        with self.phone.transitions("hide", settle=True):
            assert isinstance(self.phone, IPhone)
            self.phone.driver.call("double", x, y)
        self.app.expect_mode("hidden")
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("ok")
        self.backend.expect("t1", mark, b"ok")


def suite(patterns: list[str]) -> unittest.TestSuite:
    # Android Back, system IME dismissal, USB injection and adb tap timings are platform-specific.
    loader = unittest.TestLoader()
    if patterns:
        loader.testNamePatterns = [f"*{pattern}*" for pattern in patterns]
    tests = unittest.TestSuite()
    for cls in [
        scenarios.Harness,
        ModeButtons,
        Typing,
        Expanding,
        Returning,
        scenarios.ColdStart,
        scenarios.Dismissal,
        RapidToggling,
        scenarios.Browser,
        scenarios.WorkspaceLauncher,
    ]:
        for name in loader.getTestCaseNames(cls):
            if name != "test_keys_mode_survives_and_a_tap_restores":
                tests.addTest(cls(name))
    return tests


def main() -> int:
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
                "tools/run-ios-e2e.py",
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
    return run(unittest.TestSuite(list(suite(patterns))[index::count]), output)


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
