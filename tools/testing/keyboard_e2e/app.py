"""Saddle's own screens: adding the test host by hand, and the terminal's three input modes."""

import time
from typing import Literal

from .backend import USERNAME, Backend
from .phone import PACKAGE, UI_TIMEOUT, Phone
from .screen import Node
from .wait import wait_until

Mode = Literal["hidden", "keys", "compose"]
CONTAINER = "terminal-input-"
MODE_BUTTON = "terminal-mode-"
MODES: tuple[Mode, ...] = ("hidden", "keys", "compose")
CONNECT_TIMEOUT = 90.0


class App:
    def __init__(self, phone: Phone, backend: Backend) -> None:
        self.phone = phone
        self.backend = backend

    # --- set-up through the real screens ------------------------------------

    def seed(self) -> None:
        """From a fresh install to an open Herdr terminal, the way a user gets there."""
        phone, port = self.phone, self.backend.port
        phone.shell(f"pm clear {PACKAGE}")
        phone.shell(f"pm grant {PACKAGE} android.permission.POST_NOTIFICATIONS")
        phone.device.run("reverse", f"tcp:{port}", f"tcp:{port}")
        phone.launch()
        self.add_host("127.0.0.1", port, self.backend.password)
        self.open_terminal()

    def add_host(self, address: str, port: int, password: str) -> None:
        """Connect an isolated test endpoint and return to the feed."""
        if address not in ("127.0.0.1", "localhost"):
            raise ValueError("Test endpoints must be on loopback")
        phone = self.phone
        phone.tap(phone.by_label("Settings", CONNECT_TIMEOUT))
        phone.tap(phone.by_label("Add host", CONNECT_TIMEOUT))
        # Dismiss the keyboard before targeting the next field, even on the same row.
        phone.fill("SSH host or IP", address)
        self._close_form_keyboard()
        phone.fill("Port", str(port), clear=len("22"))
        self._close_form_keyboard()
        phone.fill("SSH user", USERNAME)
        self._close_form_keyboard()
        phone.fill("SSH password", password)
        self._close_form_keyboard()
        phone.scroll_down()
        phone.tap(phone.by_label("Connect"))
        phone.tap(phone.by_label("Trust host", CONNECT_TIMEOUT))
        self.to_herd()

    def _close_form_keyboard(self) -> None:
        self.phone.expect_keyboard(True)  # without a keyboard, Back leaves the form
        self.phone.back_key()
        self.phone.expect_keyboard(False)

    def open_terminal(self) -> None:
        """Herd to the terminals; also the way back after a cold start."""
        self.expect_herd()
        row = self.phone.wait_for(
            "existing terminal in the feed",
            lambda node: node.label.startswith("Open ") and " terminal on " in node.label,
            CONNECT_TIMEOUT,
        )
        self.phone.tap(row)
        self.phone.by_id("terminal-surface")

    def open_shells(self) -> None:
        self.phone.hold(*self.phone.by_id(MODE_BUTTON + "hidden", CONNECT_TIMEOUT).center, 800)
        self.phone.by_label("Back to Spaces")
        self.phone.trace.append("hold:terminal-mode-hidden")

    def open_tab(self, terminal: str) -> None:
        self.open_shells()
        label = f"Open {terminal} tab"
        self.phone.tap(self.phone.by_label(label))

        def opened() -> bool:
            nodes = self.phone.nodes()
            surface = any(node.id == "terminal-surface" for node in nodes)
            return surface and not any(node.label == label for node in nodes)

        wait_until(f"{terminal} is the open tab", opened, UI_TIMEOUT)
        self.phone.trace.append(f"verified:tab:{terminal}")

    def to_herd(self) -> None:
        self.open_shells()
        self.phone.tap(self.phone.by_label("Back to Spaces"))
        self.expect_herd()

    def expect_herd(self) -> None:
        self.phone.by_id("herd-new-session", CONNECT_TIMEOUT)
        retired = {"All spaces", "Open space", "Run command"}
        for node in self.phone.nodes():
            if node.visible and (node.label in retired or node.text in retired):
                raise AssertionError("Workspace controls appeared outside the host launcher")

    # --- input modes --------------------------------------------------------

    def mode(self) -> Mode | None:
        """The one mode container on screen, or None while there is none or more than one."""
        nodes = self.phone.nodes()
        present = {node.id for node in nodes}  # covered ones count too
        modes: list[Mode] = [mode for mode in MODES if CONTAINER + mode in present]
        # XCUITest can omit the transformed, non-accessible wrapper. Require
        # both visible editor controls and the matching selection in its place.
        if not modes and {"terminal-compose-input", "terminal-compose-send"} <= {n.id for n in nodes if n.visible}:
            selected = [n.id for n in nodes if n.id.startswith(MODE_BUTTON) and n.selected]
            if selected == [MODE_BUTTON + "compose"]:
                return "compose"
        return modes[0] if len(modes) == 1 else None

    def mode_controls(self) -> list[tuple[str, bool]]:
        return [
            (n.id, n.selected)
            for n in self.phone.nodes()
            if n.id.startswith((CONTAINER, MODE_BUTTON, "terminal-compose-"))
        ]

    def expect_mode(self, mode: Mode) -> None:
        seen: list[Mode | None] = []

        def reached() -> bool:
            seen[:] = [self.mode()]
            return seen[0] == mode

        wait_until(
            f"the input mode is {mode}",
            reached,
            UI_TIMEOUT,
            lambda: f"it is {seen[0]}, controls: {self.mode_controls()}",
        )
        self.phone.trace.append(f"mode:{mode}")

    def expect_modes_above_keyboard(self, hold: float = 0) -> None:
        """All three mode buttons stay above the keyboard for `hold` seconds."""
        self.phone.expect_keyboard(True)
        top = self.phone.keyboard_top()

        def above() -> bool:
            bottoms = {node.id: node.bounds[3] for node in self.phone.nodes() if node.visible}
            return all(bottoms.get(MODE_BUTTON + mode, top + 1) <= top for mode in MODES)

        wait_until(f"all mode buttons are above the keyboard at y={top}", above, UI_TIMEOUT)
        until = time.monotonic() + hold
        while time.monotonic() < until:
            if not above():
                raise AssertionError(f"a mode button moved out of reach above the keyboard at y={top}")

    def enter(self, mode: Mode) -> None:
        """Select a mode directly without visiting an intermediate editor."""
        current = self.mode()
        if current is None:
            raise AssertionError("No unique terminal input mode")
        if current != mode:
            self.phone.tap(self.phone.by_id(MODE_BUTTON + mode))
            self.expect_mode(mode)
            self.phone.expect_keyboard(mode != "hidden")

    def tap_terminal(self) -> None:
        """An empty part of the terminal, clear of the keyboard and the composer."""
        width, height = self.phone.size()
        self.phone.tap_at(width // 2, height * 3 // 10)

    def compose_double_tap_target(self) -> tuple[int, int]:
        self.enter("keys")
        self.expect_modes_above_keyboard()
        return self.phone.by_id(MODE_BUTTON + "compose").center

    def expect_composer_focus(self, *, typing_next: bool = False) -> None:
        if not self.bubble().focused:
            raise AssertionError("Composer lost focus")

    def bubble(self) -> Node:
        return self.phone.by_id("terminal-compose-input")

    def typed_draft(self, text: str) -> str:
        """The bubble's text once it holds `text`; the keyboard may have capitalised it."""
        return self.phone.wait_for(
            f"the draft {text!r}", lambda node: node.id == "terminal-compose-input" and node.text.lower() == text
        ).text

    def expect_draft(self, text: str) -> None:
        self.phone.wait_for(
            f"the draft {text!r}", lambda node: node.id == "terminal-compose-input" and node.text == text
        )
        self.phone.trace.append("verified:draft")
