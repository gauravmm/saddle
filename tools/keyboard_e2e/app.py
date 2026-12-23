"""Saddle's own screens: adding the test host by hand, and the terminal's three input modes."""

import time
from typing import Literal

from .backend import USERNAME, Backend
from .phone import PACKAGE, UI_TIMEOUT, Phone
from .screen import Node
from .wait import wait_until

Mode = Literal["hidden", "keys", "compose"]
CONTAINER = "terminal-input-"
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
        phone.tap(phone.by_label("Settings", CONNECT_TIMEOUT))
        phone.tap(phone.by_label("Add host", CONNECT_TIMEOUT))
        # Dismiss the keyboard before targeting the next field, even on the same row.
        phone.fill("SSH host or IP", "127.0.0.1")
        self._close_form_keyboard()
        phone.fill("Port", str(port), clear=len("22"))
        self._close_form_keyboard()
        phone.fill("SSH user", USERNAME)
        self._close_form_keyboard()
        phone.fill("SSH password", self.backend.password)
        self._close_form_keyboard()
        phone.scroll_down()
        phone.tap(phone.by_label("Connect"))
        phone.tap(phone.by_label("Trust host", CONNECT_TIMEOUT))
        phone.tap(phone.by_label("Back to herd", CONNECT_TIMEOUT))
        self.open_terminal()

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

    def open_tab(self, terminal: str) -> None:
        self.phone.tap(self.phone.by_label("Shells"))
        label = f"Open {terminal} tab"
        self.phone.tap(self.phone.by_label(label))

        def opened() -> bool:
            nodes = self.phone.nodes()
            surface = any(node.id == "terminal-surface" for node in nodes)
            return surface and not any(node.label == label for node in nodes)

        wait_until(f"{terminal} is the open tab", opened, UI_TIMEOUT)

    def to_herd(self) -> None:
        self.phone.tap(self.phone.by_label("Back to herd"))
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
        present = {node.id for node in self.phone.nodes()}  # covered ones count too
        modes: list[Mode] = [mode for mode in MODES if CONTAINER + mode in present]
        return modes[0] if len(modes) == 1 else None

    def expect_mode(self, mode: Mode) -> None:
        seen: list[Mode | None] = []

        def reached() -> bool:
            seen[:] = [self.mode()]
            return seen[0] == mode

        wait_until(f"the input mode is {mode}", reached, UI_TIMEOUT, lambda: f"it is {seen[0]}")

    def press(self, button: Literal["show", "switch", "hide"]) -> None:
        self.phone.tap(self.phone.by_id(CONTAINER + button))

    def expect_buttons_above_keyboard(self, hold: float = 0) -> None:
        """The buttons are in reach above the keyboard, and stay there for `hold` seconds."""
        self.phone.expect_keyboard(True)
        top = self.phone.keyboard_top()

        def above() -> bool:
            bottoms = {node.id: node.bounds[3] for node in self.phone.nodes() if node.visible}
            return all(bottoms.get(CONTAINER + button, top + 1) <= top for button in ("switch", "hide"))

        wait_until(f"both buttons are above the keyboard at y={top}", above, UI_TIMEOUT)
        until = time.monotonic() + hold
        while time.monotonic() < until:
            if not above():
                raise AssertionError(f"the buttons left their place above the keyboard at y={top}")

    def enter(self, mode: Mode, last_open: Literal["keys", "compose"] = "keys") -> None:
        """Reach a mode with the buttons from wherever the app is now.

        Set-up puts the keyboard down before leaving compose, so that a fault in the direct switch
        fails its own scenario and not every other one.
        """
        target = last_open if mode == "hidden" else mode
        if self.mode() == "hidden":
            self.press("show")
            self.phone.expect_keyboard(True)
        self.phone.by_id(CONTAINER + "hide")
        if self.mode() != target:
            if target == "keys" and self.phone.keyboard().shown:
                self.phone.back_key()
                self.phone.expect_keyboard(False)
            self.press("switch")
            self.expect_mode(target)
            self.phone.expect_keyboard(True)
        if mode == "hidden":
            self.press("hide")
            self.expect_mode("hidden")
            self.phone.expect_keyboard(False)

    def tap_terminal(self) -> None:
        """An empty part of the terminal, clear of the keyboard and the composer."""
        width, height = self.phone.size()
        self.phone.tap_at(width // 2, height * 3 // 10)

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
