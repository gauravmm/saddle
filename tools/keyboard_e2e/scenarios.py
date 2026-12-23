"""The terminal keyboard's lifecycle, on the real app, keyboard and shell.

Each class is one scenario group. Android's own reports are the evidence: which way the keyboard
moved and how often, its input type, and the bytes that reached the shell.
"""

from collections.abc import Callable
import json
from pathlib import Path
import sys
from typing import ClassVar
import unittest

from .app import CONTAINER, App, Mode
from .backend import Backend
from .phone import AUTO_CORRECT, NO_SUGGESTIONS, HardwareKeyboard, Phone
from .wait import wait_until


def submitted(draft: str, bracketed: bool = True) -> bytes:
    """What Send puts on the wire: the draft as xterm encodes a paste, then Enter."""
    text = draft.encode().replace(b"\n", b"\r")
    return (b"\x1b[200~" + text + b"\x1b[201~" if bracketed else text) + b"\r"


class Scenario(unittest.TestCase):
    phone: ClassVar[Phone]
    backend: ClassVar[Backend]
    app: ClassVar[App]
    output: ClassVar[Path]
    seeded: ClassVar[bool] = False
    needs_modes: ClassVar[bool] = True
    modes_seen: ClassVar[bool] = False

    def setUp(self) -> None:
        if not Scenario.seeded:
            self.app.seed()
            Scenario.seeded = True
        if self.needs_modes:
            if not Scenario.modes_seen:
                self.phone.wait_for("a terminal input mode", lambda node: node.id.startswith(CONTAINER))
                Scenario.modes_seen = True
            self.app.enter("hidden")
            self.app.open_tab("t1")  # Shells is on the hidden-mode toolbar.

    def run(self, result: unittest.TestResult | None = None) -> unittest.TestResult | None:
        before = len(result.failures) + len(result.errors) if result else 0
        self.phone.visible_controls.clear()
        self.phone.tapped_controls.clear()
        outcome = super().run(result)
        # Include setup. Many app buttons have only an accessibility label.
        coverage = {
            kind: [{"id": test_id, "label": label} for test_id, label in sorted(controls)]
            for kind, controls in (("visible", self.phone.visible_controls), ("tapped", self.phone.tapped_controls))
        }
        (self.output / f"{self.id().rpartition('scenarios.')[2]}.ui.json").write_text(
            json.dumps(coverage, indent=2) + "\n"
        )
        if result and len(result.failures) + len(result.errors) > before:
            # A failed scenario leaves an unknown state, so the next one starts from a fresh install.
            Scenario.seeded = False
            print("".join(trace for _, trace in (*result.failures, *result.errors)[before:]), file=sys.stderr)
            self.capture()
        return outcome

    def capture(self) -> None:
        self.output.mkdir(parents=True, exist_ok=True)
        (self.output / f"{self.id().rpartition('scenarios.')[2]}.png").write_bytes(
            self.phone.device.read("exec-out", "screencap", "-p")
        )


class Harness(Scenario):
    """Proves the rig itself; uses only labels, so it also runs on builds without the three modes."""

    needs_modes = False

    def test_typing_on_the_real_keyboard_reaches_the_shell(self) -> None:
        if self.app.mode():
            self.app.enter("hidden")
        self.app.open_tab("t1")
        with self.phone.transitions("show"):
            self.phone.tap(self.phone.by_label("Enable keyboard"))
        mark = self.backend.mark()
        self.phone.type("whoami\n")
        self.backend.expect("t1", mark, b"whoami\r")
        self.assertEqual(self.backend.received("t2", mark), b"")
        with self.phone.transitions("hide"):
            self.phone.tap(self.phone.by_label("Disable keyboard and enable text selection"))


class ModeButtons(Scenario):
    """Group 1: the six transitions, each moving the keyboard at most once."""

    def test_hidden_to_keys(self) -> None:
        with self.phone.transitions("show", settle=True):
            self.app.press("keys")
        self.app.expect_mode("keys")
        self.phone.by_id("terminal-key-row")

    def test_keys_to_hidden(self) -> None:
        self.app.enter("keys")
        with self.phone.transitions("hide", settle=True):
            self.app.press("hidden")
        self.app.expect_mode("hidden")

    def test_keys_to_compose(self) -> None:
        self.app.enter("keys")
        self.phone.expect_keyboard(True)
        with self.phone.transitions(settle=True):
            self.app.press("compose")
        self.app.expect_mode("compose")
        self.assertTrue(self.app.bubble().focused)

    def test_compose_to_keys(self) -> None:
        self.app.enter("compose")
        self.phone.expect_keyboard(True)
        with self.phone.transitions(settle=True):
            self.app.press("keys")
        self.app.expect_mode("keys")

    def test_compose_to_hidden(self) -> None:
        self.app.enter("compose")
        self.phone.expect_keyboard(True)
        with self.phone.transitions("hide", settle=True):
            self.app.press("hidden")
        self.app.expect_mode("hidden")

    def test_hidden_to_compose_directly(self) -> None:
        self.app.enter("hidden")
        with self.phone.transitions("show", settle=True):
            self.app.press("compose")
        self.app.expect_mode("compose")
        self.app.expect_buttons_above_keyboard()

    def test_ten_round_trips_keep_the_keyboard_up_and_the_buttons_above_it(self) -> None:
        self.app.enter("keys")
        self.app.expect_buttons_above_keyboard()
        modes: tuple[Mode, ...] = ("compose", "keys")
        with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
            for mode in modes * 10:
                self.app.press(mode)
                self.app.expect_mode(mode)
                self.app.expect_buttons_above_keyboard(hold=1)


class Back(Scenario):
    """Group 2: one Back, one step, by gesture and by key."""

    def test_keys_closes_in_one_press(self) -> None:
        for name, back in (("gesture", self.phone.back_gesture), ("key", self.phone.back_key)):
            with self.subTest(back=name):
                self.app.enter("keys")
                self.phone.expect_keyboard(True)
                with self.phone.transitions("hide"):
                    back()
                self.app.expect_mode("hidden")

    def test_compose_first_loses_the_keyboard_then_closes(self) -> None:
        for name, back in (("gesture", self.phone.back_gesture), ("key", self.phone.back_key)):
            with self.subTest(back=name):
                self.app.enter("compose")
                self.phone.expect_keyboard(True)
                with self.phone.transitions("hide"):
                    back()
                self.app.expect_mode("compose")
                with self.phone.transitions():
                    back()
                    self.app.expect_mode("hidden")

    def test_expanded_composer_collapses_before_it_closes(self) -> None:
        self.app.enter("compose")
        self.phone.expect_keyboard(True)
        self.phone.tap(self.phone.by_id("terminal-compose-expand"))
        self.phone.by_label("Collapse input composer")
        with self.phone.transitions("hide"):
            self.phone.back_gesture()
        self.phone.by_label("Collapse input composer")
        with self.phone.transitions():
            self.phone.back_gesture()
            self.phone.by_label("Expand input composer")
        self.app.expect_mode("compose")

    def test_hidden_leaves_the_terminal(self) -> None:
        with self.phone.transitions():
            self.phone.back_gesture()
            self.app.expect_herd()
        self.app.open_terminal()


class Typing(Scenario):
    """Group 3: what is typed and what the shell gets."""

    def test_keys_backspace_continues_past_all_locally_typed_text(self) -> None:
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("abc")
        deletions = 73
        self.phone.backspace(deletions)
        self.phone.type("z")
        self.backend.expect("t1", mark, b"abc" + b"\x7f" * deletions + b"z", settle=True)
        self.assertEqual(self.backend.received("t2", mark), b"")

    def test_keys_held_backspace_stops_on_release(self) -> None:
        self.app.enter("keys")
        self.phone.expect_keyboard(True)
        x, y = self.phone.by_label("Backspace").center
        mark = self.backend.mark()
        self.phone.shell(f"input swipe {x} {y} {x} {y} 1500")
        self.phone.type("z")
        wait_until("typing resumes after release", lambda: b"z" in self.backend.received("t1", mark), 15)
        data = self.backend.received("t1", mark)
        self.assertRegex(data, rb"^\x7f{3,}z\Z")
        self.backend.expect("t1", mark, data, settle=True)

    def test_keys_sends_a_misspelling_untouched(self) -> None:
        self.app.enter("keys")
        kind = self.phone.expect_keyboard(True).input_type
        mark = self.backend.mark()
        self.phone.type("qiuck teh \n")
        self.backend.expect("t1", mark, b"qiuck teh \r", settle=True)
        self.assertTrue(kind & NO_SUGGESTIONS, f"input type {kind:#x} allows suggestions")
        self.assertFalse(kind & AUTO_CORRECT, f"input type {kind:#x} asks for autocorrect")

    def test_compose_empty_sends_only_enter(self) -> None:
        self.app.enter("compose")
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_label("Send Enter"))
        self.backend.expect("t1", mark, b"\r", settle=True)

    def test_compose_corrects_and_sends_one_line(self) -> None:
        self.app.enter("compose")
        mark = self.backend.mark()
        self.phone.type("qiuck brown")
        draft = self.app.typed_draft("quick brown")
        self.assertEqual(self.backend.received("t1", mark), b"", "text reached the shell before Send")
        with self.phone.transitions(settle=True):
            self.phone.tap(self.phone.by_label("Send to terminal"))
        self.backend.expect("t1", mark, submitted(draft), settle=True)
        self.app.expect_mode("compose")

    def test_compose_sends_two_lines_as_one_bracketed_paste(self) -> None:
        self.send_two_lines(bracketed=True)

    def test_compose_sends_two_lines_unbracketed_when_the_program_has_not_asked(self) -> None:
        self.backend.set_bracketed_paste("t1", False)
        try:
            self.send_two_lines(bracketed=False)
        finally:
            self.backend.set_bracketed_paste("t1", True)

    def send_two_lines(self, bracketed: bool) -> None:
        self.app.enter("compose")
        self.phone.type("zq\nvx")
        draft = self.app.typed_draft("zq\nvx")
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, submitted(draft, bracketed), settle=True)


class Expanding(Scenario):
    """The composer fills the screen and shrinks back around one text field."""

    def test_typing_goes_on_across_expand_and_collapse(self) -> None:
        self.app.enter("compose")
        self.phone.type("zqv")
        self.app.typed_draft("zqv")
        self.phone.shell("input keyevent KEYCODE_DPAD_LEFT")
        draft = ""
        steps = (("Collapse input composer", "k", "zqkv"), ("Expand input composer", "w", "zqkwv"))
        for next_label, letter, text in steps:
            with self.subTest(then=next_label):
                with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
                    self.phone.tap(self.phone.by_id("terminal-compose-expand"))
                    self.phone.by_label(next_label)
                self.assertTrue(self.app.bubble().focused)
                self.phone.type(letter)  # lands at the caret, not at an end
                draft = self.app.typed_draft(text)
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, submitted(draft))


class Returning(Scenario):
    """Groups 4 and 6: away and back by the launcher, Herd and tabs."""

    def away_and_back(self) -> dict[str, tuple[Callable[[], None], Callable[[], None]]]:
        return {
            "launcher": (self.phone.home, self.phone.launch),
            "herd": (self.app.to_herd, self.app.open_terminal),
        }

    def test_hidden_stays_hidden(self) -> None:
        for name, (leave, come_back) in self.away_and_back().items():
            with self.subTest(route=name):
                with self.phone.transitions(settle=True):
                    leave()
                    come_back()
                self.app.expect_mode("hidden")

    def test_keys_shows_the_keyboard_once(self) -> None:
        for name, (leave, come_back) in self.away_and_back().items():
            with self.subTest(route=name):
                self.app.enter("keys")
                self.phone.expect_keyboard(True)
                if name == "herd":
                    self.app.press("hidden")
                    self.app.expect_mode("hidden")
                leave()
                self.phone.expect_keyboard(False)
                with self.phone.transitions("show", settle=True):
                    come_back()
                    if name == "herd":
                        self.app.expect_mode("hidden")
                        self.app.press("keys")
                self.app.expect_mode("keys")
                mark = self.backend.mark()
                self.phone.type("ok")
                self.backend.expect("t1", mark, b"ok")

    def test_compose_keeps_the_draft_and_leaves_the_keyboard_alone(self) -> None:
        for name, (leave, come_back) in self.away_and_back().items():
            with self.subTest(route=name):
                self.app.enter("hidden")  # the route before left the keyboard down
                self.app.enter("compose")
                self.phone.type("zq")
                draft = self.app.typed_draft("zq")
                self.phone.dismiss_keyboard()
                self.phone.expect_keyboard(False)
                with self.phone.transitions(settle=True):
                    if name == "herd":
                        self.app.press("hidden")
                        self.app.expect_mode("hidden")
                    leave()
                    come_back()
                if name == "herd":
                    self.app.expect_mode("hidden")
                    with self.phone.transitions("show", settle=True):
                        self.app.press("compose")
                self.app.expect_mode("compose")
                self.app.expect_draft(draft)
                self.discard_draft()

    def test_reopening_keys_after_switching_shells_shows_the_keyboard_once(self) -> None:
        self.app.enter("keys")
        with self.phone.transitions("hide"):
            self.app.press("hidden")
        with self.phone.transitions():
            self.app.open_tab("t2")
        with self.phone.transitions("show", settle=True):
            self.app.press("keys")
        self.app.expect_mode("keys")
        mark = self.backend.mark()
        self.phone.type("two")
        self.backend.expect("t2", mark, b"two")
        self.assertEqual(self.backend.received("t1", mark), b"")

    def test_each_tab_keeps_its_own_draft(self) -> None:
        self.app.enter("compose")
        self.phone.type("zq")
        draft = self.app.typed_draft("zq")
        self.app.press("hidden")
        self.phone.expect_keyboard(False)
        self.app.open_tab("t2")
        self.app.press("compose")
        self.phone.wait_for("an empty bubble", lambda node: node.id == "terminal-compose-input" and node.text != draft)
        self.app.expect_mode("compose")
        self.app.press("hidden")
        self.phone.expect_keyboard(False)
        self.app.open_tab("t1")
        self.app.press("compose")
        self.app.expect_draft(draft)
        self.discard_draft()

    def discard_draft(self) -> None:
        mark = self.backend.mark()
        draft = self.app.bubble().text
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, submitted(draft))


class ColdStart(Scenario):
    """Group 5: the process dies and the app is opened again."""

    def restart(self) -> None:
        self.phone.kill()
        self.phone.launch()
        self.app.open_terminal()

    def test_hidden(self) -> None:
        self.restart()
        self.app.expect_mode("hidden")
        self.phone.expect_keyboard(False)

    def test_keys(self) -> None:
        self.app.enter("keys")
        self.phone.kill()
        with self.phone.transitions("show", settle=True):
            self.phone.launch()
            self.app.open_terminal()
        self.app.expect_mode("keys")
        mark = self.backend.mark()
        self.phone.type("ok")
        self.backend.expect("t1", mark, b"ok")

    def test_compose_with_an_unsent_draft(self) -> None:
        self.app.enter("compose")
        self.phone.type("zq")
        draft = self.app.typed_draft("zq")
        self.phone.kill()
        with self.phone.transitions(settle=True):
            self.phone.launch()
            self.app.open_terminal()
        self.app.expect_mode("compose")
        self.app.expect_draft(draft)
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, submitted(draft))


class Dismissal(Scenario):
    """Group 7: the user puts the keyboard away with Android's own control."""

    def test_keys_mode_survives_and_a_tap_restores(self) -> None:
        self.app.enter("keys")
        self.phone.keys()
        with self.phone.transitions("hide"):
            self.phone.dismiss_keyboard()
        self.app.expect_mode("keys")
        with self.phone.transitions("show"):
            self.app.tap_terminal()
        self.app.expect_mode("keys")

    def test_scrolling_the_terminal_leaves_the_keyboard_up(self) -> None:
        self.app.enter("keys")
        self.phone.expect_keyboard(True)
        width, height = self.phone.size()
        with self.phone.transitions(settle=True):
            self.phone.shell(f"input swipe {width // 2} {height // 5} {width // 2} {height * 2 // 5} 300")
        self.app.expect_mode("keys")


class RapidToggling(Scenario):
    """Group 8: taps faster than the keyboard can animate."""

    def test_switching(self) -> None:
        self.app.enter("keys")
        self.app.expect_buttons_above_keyboard()
        targets = {mode: self.phone.by_id("terminal-mode-" + mode).center for mode in ("keys", "compose")}
        mode: Mode = "keys"
        gaps = ("", "sleep 0.03; ", "sleep 0.1; ")
        for gap in gaps:
            for times in (6, 5, 3):
                with self.subTest(times=times, gap=gap):
                    taps = []
                    for _ in range(times):
                        mode = "compose" if mode == "keys" else "keys"
                        x, y = targets[mode]
                        taps.append(f"input tap {x} {y}; ")
                    with self.phone.transitions(settle=True):
                        self.phone.shell(gap.join(taps))
                    self.app.expect_mode(mode)
                    self.app.expect_buttons_above_keyboard(hold=1)
                    if mode == "compose":
                        self.assertTrue(self.app.bubble().focused)
        # The keyboard belongs to the mode on show: what is typed goes there.
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("ok")
        self.backend.expect("t1", mark, b"ok")

    def test_double_tapping_hide_and_show(self) -> None:
        """A double-tap does what its first tap says, before and after the screen has redrawn."""
        for gap_ms in (60, 150, 250):
            with self.subTest(gap_ms=gap_ms):
                self.app.enter("keys")
                self.phone.expect_keyboard(True)
                x, y = self.phone.by_id("terminal-mode-hidden").center
                with self.phone.transitions("hide", settle=True):
                    self.phone.double_tap_at(x, y, gap_ms)
                self.app.expect_mode("hidden")
                x, y = self.phone.by_id("terminal-mode-keys").center
                with self.phone.transitions("show", settle=True):
                    self.phone.double_tap_at(x, y, gap_ms)
                self.app.expect_mode("keys")


class HardwareKeys(Scenario):
    """Group 9: a USB keyboard types without the on-screen one.

    Gboard on this image ignores Android's hardware-keyboard setting and may raise itself on a
    keystroke, so the evidence is the bytes and that the app asked for nothing.
    """

    def test_typing_reaches_the_shell_and_the_app_shows_nothing(self) -> None:
        self.app.enter("keys")
        self.phone.dismiss_keyboard()
        self.phone.expect_keyboard(False)
        with HardwareKeyboard(self.phone) as keyboard, self.phone.app_never_asks_to("show", "hide"):
            mark = self.backend.mark()
            keyboard.type("ls\n")
            self.backend.expect("t1", mark, b"ls\r")
        self.app.expect_mode("keys")


class WorkspaceLauncher(Scenario):
    """Use the recorder as a local Pi stand-in and verify the actual process directory."""

    def test_launch_in_selected_remote_folder(self) -> None:
        self.app.to_herd()
        self.phone.tap(self.phone.by_id("herd-new-session"))
        self.phone.tap(self.phone.by_label("test projects"))
        self.phone.tap(self.phone.by_label("docs"))
        self.phone.tap(self.phone.by_id("launcher-agent"))
        self.phone.tap(self.phone.by_label("Pi"))
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_label("Start Pi here"))
        self.phone.by_id("terminal-surface")

        def started() -> bool:
            for event in self.backend.events()[mark.line :]:
                if event["event"] == "open" and event["program"] == "pi":
                    self.assertEqual(event["cwd"], "/home/saddle/test projects/docs")
                    self.backend.sessions["pi"] = event["session"]
                    return True
            return False

        wait_until("the agent started in the selected directory", started, 15)
        self.app.enter("keys")
        self.phone.type("hello")
        self.backend.expect("pi", mark, b"hello")
        self.assertEqual(self.backend.received("t1", mark), b"")
        self.assertEqual(self.backend.received("t2", mark), b"")
