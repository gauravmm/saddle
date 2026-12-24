"""Asks the helper app on the emulator what is on screen; see screen/ScreenServer.java."""

from dataclasses import dataclass
import json
from pathlib import Path
import socket
import subprocess
from types import TracebackType
from typing import IO, Any, Literal

from android_emulator import Device, EmulatorError

from .wait import wait_until

HELPER = "io.github.gauravmm.saddle.e2e.screen"
APK = Path(__file__).resolve().parents[3] / "artifacts/keyboard-e2e-screen.apk"


@dataclass(frozen=True)
class Node:
    id: str
    text: str
    label: str
    bounds: tuple[int, int, int, int]
    focused: bool
    selected: bool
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


def parse_nodes(reply: str) -> list[Node]:
    return [
        Node(
            node["id"],
            node["text"],
            node["label"],
            tuple(node["bounds"]),
            node["focused"],
            node["selected"],
            node["class"].endswith("EditText"),
        )
        for node in json.loads(reply)
    ]


class Screen:
    def __init__(self, device: Device) -> None:
        self.device = device
        self._helper: subprocess.Popen[bytes] | None = None
        self._port = ""
        self._socket: socket.socket | None = None
        self._replies: IO[Any] | None = None

    def __enter__(self) -> "Screen":
        if not APK.is_file():
            raise EmulatorError(f"{APK} is missing; run tools/builds/build-e2e-screen.sh.")
        self.device.run("shell", f"pm uninstall {HELPER} || true")
        self.device.install(str(APK))
        self._helper = subprocess.Popen(
            [*self.device.command, "shell", "am", "instrument", "-w", f"{HELPER}/.ScreenServer"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self._port = self.device.run("forward", "tcp:0", "localabstract:saddle-e2e-screen").strip()
        try:
            wait_until("the screen helper answers", self._connect, 60)
        except BaseException:
            self.close()
            raise
        return self

    def __exit__(
        self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None
    ) -> None:
        self.close()

    def close(self) -> None:
        if self._socket:
            self._socket.close()
        self.device.run("shell", f"am force-stop {HELPER}")
        self.device.run("forward", "--remove", f"tcp:{self._port}")
        if self._helper:
            self._helper.wait(timeout=20)

    def _connect(self) -> bool:
        # adb accepts the connection before the helper listens, so only an answer proves it is up.
        try:
            self._socket = socket.create_connection(("127.0.0.1", int(self._port)), timeout=30)
            self._replies = self._socket.makefile("r", encoding="utf-8")
            self.nodes("active")
        except (OSError, EmulatorError):
            return False
        return True

    def nodes(self, window: Literal["active", "keyboard"]) -> list[Node]:
        return parse_nodes(self._ask(window))

    def double_tap(self, x: int, y: int, gap_ms: int) -> None:
        self._ask(f"double-tap {x} {y} {gap_ms}")

    def _ask(self, request: str) -> str:
        if not self._socket or not self._replies:
            raise EmulatorError("The screen helper is not running.")
        self._socket.sendall(f"{request}\n".encode())
        reply = self._replies.readline()
        if not reply:
            raise EmulatorError("The screen helper stopped answering.")
        return reply
