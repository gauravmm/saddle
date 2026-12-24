"""A fresh iPhone simulator and a standalone XCUITest runner for Saddle's test build."""

import base64
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
from types import TracebackType
from typing import Any

from keyboard_e2e.screen import Node
from keyboard_e2e.wait import wait_until

BUNDLE = "io.github.gauravmm.saddle.e2e"
APP = Path(__file__).resolve().parents[2] / "artifacts/ios/e2e.app"


def command(*args: str) -> str:
    return subprocess.check_output(args, text=True).strip()


class IOSDriver:
    def __init__(self, bundle_id: str, app_path: Path, *, journeys: bool = False):
        self.bundle_id = bundle_id
        if bundle_id != ("io.github.gauravmm.saddle.journeys" if journeys else BUNDLE):
            raise ValueError("Only the Saddle E2E bundle is permitted")
        self.path = Path(app_path).resolve()
        self.journeys = journeys
        self.stack = ExitStack()

    def sim(self, action: str, *args: str) -> str:
        return command("xcrun", "simctl", action, self.udid, *args)

    def install(self) -> None:
        self.sim("install", str(self.path))

    def __enter__(self) -> "IOSDriver":
        try:
            self.start()
            return self
        except BaseException:
            self.stack.close()
            raise

    def start(self) -> None:
        if command("plutil", "-extract", "CFBundleIdentifier", "raw", str(self.path / "Info.plist")) != self.bundle_id:
            raise ValueError("Build the dedicated simulator app with --e2e first")
        work = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        source = Path(__file__).with_name("ios_driver")
        listener = self.stack.enter_context(socket.socket())
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        token = secrets.token_hex(24)
        swift = (source / "Driver.swift").read_text()
        (work / "Driver.swift").write_text(
            swift.replace(BUNDLE, self.bundle_id)
            .replace("PORT_PLACEHOLDER", str(listener.getsockname()[1]))
            .replace("TOKEN_PLACEHOLDER", token)
        )
        env = os.environ.copy()
        if Path("/opt/homebrew/opt/cocoapods/libexec").exists():
            env["GEM_PATH"] = "/opt/homebrew/opt/cocoapods/libexec"
            env["PATH"] = "/opt/homebrew/opt/ruby/bin:" + env["PATH"]
        subprocess.run(["ruby", source / "project.rb"], cwd=work, env=env, check=True)
        self.udid = command(
            "xcrun", "simctl", "create", "Saddle-" + token[:8], "com.apple.CoreSimulator.SimDeviceType.iPhone-17"
        )
        self.stack.callback(self.sim, "delete")
        self.sim("boot")
        self.stack.callback(self.sim, "shutdown")
        self.sim("bootstatus")
        if self.journeys:
            self.sim(
                "status_bar",
                "override",
                "--time",
                "2026-01-01T04:00:00.000Z",
                "--batteryLevel",
                "100",
                "--batteryState",
                "charged",
            )
            for key in ("KeyboardPrediction", "KeyboardAutocorrection"):
                self.sim("spawn", "defaults", "write", "NSGlobalDomain", key, "-bool", "NO")
        self.install()
        log = self.stack.enter_context((work / "log").open("w+"))
        process = self.stack.enter_context(
            subprocess.Popen(
                [
                    "xcodebuild",
                    "test",
                    "-scheme",
                    "Driver",
                    "-derivedDataPath",
                    "build",
                    "-destination",
                    "platform=iOS Simulator,id=" + self.udid,
                    "-parallel-testing-enabled",
                    "NO",
                ],
                cwd=work,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        )
        self.stack.callback(process.terminate)
        self.log = work / "log"
        listener.settimeout(1)
        until = time.monotonic() + 180
        while time.monotonic() < until and process.poll() is None:
            try:
                connection, _ = listener.accept()
            except TimeoutError:
                continue
            self.connection = self.stack.enter_context(connection)
            connection.settimeout(90)
            self.reader = self.stack.enter_context(connection.makefile("rb"))
            if self.reply() != token:
                raise RuntimeError("Unexpected XCUITest peer")
            return
        raise RuntimeError(self.log.read_text()[-4000:])

    def __exit__(
        self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None
    ) -> None:
        self.stack.close()

    def reply(self) -> Any:
        line = self.reader.readline()
        if not line:
            raise RuntimeError(self.log.read_text()[-3000:])
        return json.loads(line)[0]

    def call(self, *args: object) -> Any:
        self.connection.sendall(json.dumps(list(map(str, args))).encode() + b"\n")
        return self.reply()

    def controls(self) -> list[dict[str, Any]]:
        return self.call("nodes")

    def nodes(self) -> list[Node]:
        return [Node(**item) for item in self.controls()]

    def launch(self, args: list[str]) -> None:
        self.call("launch", *args)

    def expect(self, label: str) -> Node:
        seen: list[Node] = []

        def matches(n: Node) -> bool:
            # iOS reports Android's compound accessible title as a label and a
            # separate value, prefixed by the expansion state on section rows.
            value = n.text.removeprefix("expanded, ").removeprefix("collapsed, ")
            return label in (n.id, n.label, n.text, f"{n.label}, {value}")

        def match() -> Node | None:
            seen[:] = self.nodes()
            return next((n for n in seen if matches(n)), None)

        wait_until(label, match, 20, lambda: str([n.id or n.label for n in seen]))
        return next(n for n in seen if matches(n))

    def tap(self, label: str) -> None:
        self.call("tap", *self.expect(label).center)

    def swipe_left(self, label: str) -> None:
        item = self.expect(label)
        self.call("swipe", item.bounds[2] - 20, item.center[1], item.bounds[0] + 20, item.center[1])

    def fill(self, label: str, text: str) -> None:
        self.expect(label)
        field = next(n for n in self.nodes() if n.editable and label in (n.id, n.label, n.text))
        self.call("tap", *field.center)
        self.type(text)

    def type(self, text: str) -> None:
        self.call("type", text)

    def screenshot(self) -> bytes:
        return base64.b64decode(self.call("screenshot"))

    def scroll(self, direction: int) -> None:
        w, h = self.call("size")
        for _ in range(8):
            before = self.controls()
            bottom = min([h, *(c["bounds"][1] for c in before if c["id"] == "ios-keyboard")])
            self.call(
                "swipe", w // 2, bottom // 2 - direction * bottom // 4, w // 2, bottom // 2 + direction * bottom // 4
            )
            if before == self.controls():
                break

    def scroll_to_start(self) -> None:
        self.scroll(1)

    def scroll_to_end(self) -> None:
        self.scroll(-1)
