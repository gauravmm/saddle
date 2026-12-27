"""The terminal keyboard's lifecycle, on the real app, keyboard and shell.

Both native drivers run the same cases and inspect keyboard transitions and SSH bytes.
"""

from collections.abc import Callable
from contextlib import nullcontext
import json
from pathlib import Path
import re
import sys
import time
from typing import ClassVar, Literal
import unittest

from .app import CONNECT_TIMEOUT, CONTAINER, MODE_BUTTON, App, Mode
from .backend import Backend, Mark
from .journeys import journey
from .launcher_journey import live_launcher_steps
from .phone import PACKAGE, UI_TIMEOUT, HardwareKeyboard, Phone
from .wait import wait_until


# New scenarios run on both platforms unless explicitly classified here.
ANDROID_ONLY = {
    "Back.test_keys_closes_in_one_press": "System Back",
    "Back.test_compose_first_loses_the_keyboard_then_closes": "System Back",
    "Back.test_expanded_composer_collapses_before_it_closes": "System Back",
    "Back.test_hidden_leaves_the_terminal": "System Back",
    "HardwareKeys.test_typing_reaches_the_shell_and_the_app_shows_nothing": "USB injection",
    "MachineRoutes.test_direct_failure_and_recovery": "ADB reverse and Android notification keys",
    "Dismissal.test_keys_mode_survives_and_a_tap_restores": "IME dismissal",
    "RapidToggling.test_switching": "ADB timing",
    "Unfolding.test_spaces_toggle_preserves_terminal_draft": "Android display resize",
}


def suite(
    platform: Literal["android", "ios"], patterns: list[str] | None, shard: int = 0, shards: int = 1
) -> unittest.TestSuite:
    loader = unittest.TestLoader()
    if patterns:
        loader.testNamePatterns = [f"*{pattern}*" for pattern in patterns]
    found = [
        cls(name)
        for cls in vars(sys.modules[__name__]).values()
        if isinstance(cls, type) and issubclass(cls, Scenario)
        for name in loader.getTestCaseNames(cls)
        if platform == "android" or f"{cls.__name__}.{name}" not in ANDROID_ONLY
    ]
    return unittest.TestSuite(sorted(found, key=lambda test: test.id())[shard::shards])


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
    captured_before_cleanup = False

    def setUp(self) -> None:
        if not Scenario.seeded:
            self.app.seed()
            Scenario.seeded = True
            self.phone.wait_for("a terminal input mode", lambda node: node.id.startswith(CONTAINER))
        self.app.enter("hidden")
        self.app.open_tab("t1")

    def run(self, result: unittest.TestResult | None = None) -> unittest.TestResult | None:
        before = len(result.failures) + len(result.errors) if result else 0
        self.phone.begin_trace()
        outcome = super().run(result)
        # Include setup. Many app buttons have only an accessibility label.
        coverage = {
            kind: [{"id": test_id, "label": label} for test_id, label in sorted(controls)]
            for kind, controls in (("visible", self.phone.visible_controls), ("tapped", self.phone.tapped_controls))
        }
        (self.output / f"{self.id().rpartition('scenarios.')[2]}.ui.json").write_text(
            json.dumps({**coverage, "trace": self.phone.trace, "rendered": self.phone.rendered_files()}, indent=2)
            + "\n"
        )
        if result and len(result.failures) + len(result.errors) > before:
            # A failed scenario leaves an unknown state, so the next one starts from a fresh install.
            Scenario.seeded = False
            print("".join(trace for _, trace in (*result.failures, *result.errors)[before:]), file=sys.stderr)
            if not self.captured_before_cleanup:
                self.capture()
        return outcome

    def launch_session(self, folder: str, agent: str, *, add_pane: bool) -> Mark:
        self.phone.tap(self.phone.by_id("herd-new-session"))
        if add_pane:
            # Only the modal picker includes a pane count. Android appends it
            # to the label, while XCUI exposes it separately from the label.
            prefix = f"Add pane to {Path(folder).name} on "
            android = hasattr(self.phone, "device")
            target = self.phone.wait_for(
                f"add pane to {folder}",
                lambda n: n.label.startswith(prefix) and (", " in n.label if android else n.id == "launcher-add-pane"),
            )
            self.phone.tap(target)
        else:
            self.phone.tap(self.phone.by_id("launcher-new-session"))
        self.phone.tap(self.phone.by_id("launcher-agent"))
        self.phone.tap(self.phone.by_label(agent))
        if not add_pane:
            for part in folder.split("/"):
                self.phone.tap(self.phone.by_label(part))
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_label(f"Start {agent} here"))
        self.phone.by_id("terminal-surface")
        return mark

    def checkpoint(self, step_id: str) -> None:
        self.phone.trace.append(f"journey:{step_id}")

    def verify_journey(self, name: str) -> None:
        observed = [event.removeprefix("journey:") for event in self.phone.trace if event.startswith("journey:")]
        steps = journey(name)["steps"]
        if name == "launcher":
            self.assertEqual(observed, [f"launcher:{key}" for key in live_launcher_steps()])
            shared = ["launcher:" + step["checkpoint"] for step in steps if "checkpoint" in step]
            self.assertEqual(observed[: len(shared)], shared)
        else:
            self.assertEqual(observed, [step["id"] for step in steps])

    def capture(self) -> None:
        self.output.mkdir(parents=True, exist_ok=True)
        (self.output / f"{self.id().rpartition('scenarios.')[2]}.png").write_bytes(
            self.phone.device.read("exec-out", "screencap", "-p")
        )


class Harness(Scenario):
    """Proves the rig using the accessible names for each mode."""

    def check_selection(self, mode: Mode) -> None:
        self.app.expect_mode(mode)
        selected = [node.id for node in self.phone.nodes() if node.id.startswith(MODE_BUTTON) and node.selected]
        self.assertEqual(selected, [MODE_BUTTON + mode])

    def test_typing_on_the_real_keyboard_reaches_the_shell(self) -> None:
        steps = journey("terminal")["steps"]
        self.assertEqual([step["id"] for step in steps], [f"terminal-{i:02}" for i in range(1, 7)])
        start, keys, command, compose, draft, hide = steps

        self.phone.by_id("terminal-surface")
        self.phone.expect_keyboard(False)
        self.check_selection("hidden")
        self.checkpoint(start["id"])

        with self.phone.transitions("show"):
            self.phone.tap(self.phone.by_label(keys["tap"]))
        self.check_selection("keys")
        self.phone.expect_direct_keyboard()
        self.checkpoint(keys["id"])

        mark = self.backend.mark()
        self.phone.type(command["type"])
        self.backend.expect("t1", mark, b"pwd\r")
        self.assertEqual(self.backend.received("t2", mark), b"")
        self.checkpoint(command["id"])

        with self.phone.transitions(settle=True):
            self.phone.tap(self.phone.by_label(compose["tap"]))
        self.check_selection("compose")
        self.app.expect_composer_focus(typing_next=True)
        self.checkpoint(compose["id"])

        mark = self.backend.mark()
        self.assertEqual(draft["field"], "Message or command…")
        self.phone.fill("terminal-compose-input", draft["text"])
        self.app.expect_draft(draft["text"])
        self.phone.by_id("terminal-compose-send")
        self.assertEqual(self.backend.received("t1", mark), b"")
        self.checkpoint(draft["id"])

        with self.phone.transitions("hide"):
            self.phone.tap(self.phone.by_label(hide["tap"]))
        self.check_selection("hidden")
        # Reopen to check the exact retained text, including punctuation, without submitting it.
        self.app.enter("compose")
        self.app.expect_draft(draft["text"])
        for terminal in ("t1", "t2"):
            self.assertEqual(self.backend.received(terminal, mark), b"")
        self.checkpoint(hide["id"])
        self.verify_journey("terminal")

        # Leave the shared terminal empty for the next scenario.
        self.phone.fill("terminal-compose-input", "", clear=len(draft["text"]))
        self.phone.wait_for(
            "an empty composer",
            lambda n: n.id == "terminal-compose-input" and n.text in ("", draft["field"]),
        )
        self.app.enter("hidden")


class TerminalAppearance(Scenario):
    def test_live_terminal_reports_system_colors(self) -> None:
        mark = self.backend.mark()
        try:
            self.phone.set_dark_mode(True)
            self.backend.expect_background("t1", dark=True)
        finally:
            # The disposable test device starts in light mode.
            self.phone.set_dark_mode(False)
        self.backend.expect_background("t1", dark=False)
        self.assertEqual(self.backend.received("t2", mark), b"")


class Unfolding(Scenario):
    """Follow one live shell from the cover screen to the inner display and back."""

    def test_spaces_toggle_preserves_terminal_draft(self) -> None:
        phone = self.phone
        phone.device.verify_emulator()
        size = re.fullmatch(r"Physical size: \d+x\d+(?:\s+Override size: (\d+x\d+))?", phone.shell("wm size").strip())
        if not size:
            self.fail("Cannot determine how to restore the emulator display")
        restore = size[1] or "reset"
        self.app.enter("compose")
        phone.type("cat")
        draft = self.app.typed_draft("cat")
        self.app.enter("hidden")
        folded = phone.by_id("terminal-surface").bounds[::2]
        mark = self.backend.mark()

        def split_visible() -> bool:
            controls = {n.id: n.bounds for n in phone.nodes() if n.visible}
            spaces = controls.get("herd-new-session")
            terminal = controls.get("terminal-surface")
            return bool(spaces and terminal and spaces[2] <= terminal[0])

        try:
            # Same logical dimensions as the inner display at the test phone's 420 dpi.
            phone.shell("wm size 1816x2004")
            wait_until("Spaces is left of the terminal", split_visible, UI_TIMEOUT)
            split = phone.by_id("terminal-surface").bounds
            phone.trace.append("verified:sidebar-split")
            phone.tap(phone.by_label("Hide Spaces"))
            phone.by_label("Show Spaces")
            phone.wait_for(
                "a wider terminal",
                lambda n: n.id == "terminal-surface" and n.bounds[2] - n.bounds[0] > split[2] - split[0],
            )
            self.assertFalse(any(n.visible and n.id == "herd-new-session" for n in phone.nodes()))
            phone.trace.append("verified:sidebar-expanded-terminal")
            phone.tap(phone.by_label("Show Spaces"))
            wait_until("Spaces returns beside the terminal", split_visible, UI_TIMEOUT)
            self.assertEqual(phone.by_id("terminal-surface").bounds[::2], split[::2])
            phone.trace.append("verified:sidebar-restored")
        finally:
            phone.shell(f"wm size {restore}")

        phone.wait_for("the original terminal", lambda n: n.id == "terminal-surface" and n.bounds[::2] == folded)
        self.assertFalse(any(n.visible and n.id == "herd-new-session" for n in phone.nodes()))
        phone.trace.append("verified:folded-terminal")
        self.app.enter("compose")
        self.app.expect_draft(draft)
        self.assertEqual(self.backend.received("t1", mark), b"")
        phone.tap(phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, submitted(draft), settle=True)
        self.assertEqual(self.backend.received("t2", mark), b"")


class ModeButtons(Scenario):
    """Group 1: direct switches between all three modes."""

    def test_hidden_to_keys(self) -> None:
        with self.phone.transitions("show", settle=True):
            self.app.enter("keys")
        self.phone.by_id("terminal-key-row")

    def test_keys_to_hidden(self) -> None:
        self.app.enter("keys")
        with self.phone.transitions("hide", settle=True):
            self.app.enter("hidden")
            mark = self.backend.mark()
            for label in ("Up arrow key", "Down arrow key", "Enter key"):
                self.phone.tap(self.phone.by_label(label))
            self.backend.expect("t1", mark, b"\x1b[A\x1b[B\r", settle=True)
            self.app.expect_mode("hidden")

    def test_keys_to_compose(self) -> None:
        self.app.enter("keys")
        with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
            self.app.enter("compose")
        self.app.expect_composer_focus()

    def test_compose_to_keys(self) -> None:
        self.app.enter("compose")
        with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
            self.app.enter("keys")

    def test_compose_to_hidden(self) -> None:
        self.app.enter("compose")
        with self.phone.transitions("hide", settle=True):
            self.app.enter("hidden")

    def test_hidden_to_compose(self) -> None:
        with self.phone.transitions("show", settle=True):
            self.app.enter("compose")
        self.app.expect_modes_above_keyboard()

    def test_ten_rounds_keep_the_mode_buttons_in_reach(self) -> None:
        for _ in range(10):
            with self.phone.transitions("show", "hide"):
                self.app.enter("keys")
                self.app.expect_modes_above_keyboard(hold=1)
                self.app.enter("compose")
                self.app.expect_modes_above_keyboard(hold=1)
                self.app.enter("hidden")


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
        self.phone.by_id("terminal-surface")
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
        self.phone.hold(x, y, 1500)
        self.phone.type("z")
        wait_until("typing resumes after release", lambda: b"z" in self.backend.received("t1", mark), 15)
        data = self.backend.received("t1", mark)
        self.assertRegex(data, rb"^\x7f{3,}z\Z")
        self.backend.expect("t1", mark, data, settle=True)

    def test_keys_sends_a_misspelling_untouched(self) -> None:
        self.app.enter("keys")
        self.phone.expect_direct_keyboard()
        mark = self.backend.mark()
        self.phone.type("qiuck teh \n")
        self.backend.expect("t1", mark, b"qiuck teh \r", settle=True)

    def test_keys_can_begin_by_backspacing_directly_after_mode_switch(self) -> None:
        # From hidden -> keys: immediately tap the IME Backspace key with zero prior typing.
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.backspace(3)
        self.backend.expect("t1", mark, b"\x7f" * 3, settle=True)

        # From compose (focused editor hand-over) -> keys: immediately tap IME Backspace.
        self.app.enter("compose")
        self.phone.type("draft")
        self.app.typed_draft("draft")
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.backspace(2)
        self.backend.expect("t1", mark, b"\x7f" * 2, settle=True)

    def test_keys_backspace_survives_enter_rail_and_background_without_word_replication(self) -> None:
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("hello \n")
        self.phone.backspace(3)
        self.phone.tap(self.phone.by_label("Tab key"))
        self.phone.backspace(2)
        self.phone.home()
        self.phone.launch()
        self.phone.expect_keyboard(True)
        self.phone.backspace(2)
        self.phone.type("ok")
        self.backend.expect(
            "t1",
            mark,
            b"hello \r" + b"\x7f" * 3 + b"\t" + b"\x7f" * 4 + b"ok",
            settle=True,
        )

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
        self.phone.type("cat\ndog")
        draft = self.app.typed_draft("cat\ndog")
        mark = self.backend.mark()
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.backend.expect("t1", mark, submitted(draft, bracketed), settle=True)


class Expanding(Scenario):
    """The composer fills the screen and shrinks back around one text field."""

    def test_typing_goes_on_across_expand_and_collapse(self) -> None:
        self.app.enter("compose")
        self.phone.type("cat")
        self.app.typed_draft("cat")
        self.phone.move_cursor_left()
        draft = ""
        steps = (("Collapse input composer", "r", "cart"), ("Expand input composer", "a", "carat"))
        for next_label, letter, text in steps:
            with self.subTest(then=next_label):
                with self.phone.app_never_asks_to("hide"), self.phone.transitions(settle=True):
                    self.phone.tap(self.phone.by_id("terminal-compose-expand"))
                    self.phone.by_label(next_label)
                self.app.expect_composer_focus(typing_next=True)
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
                    self.app.enter("hidden")
                    self.app.expect_mode("hidden")
                leave()
                self.phone.expect_keyboard(False)
                with self.phone.transitions("show", settle=True):
                    come_back()
                    if name == "herd":
                        self.app.expect_mode("hidden")
                        self.app.enter("keys")
                self.app.expect_mode("keys")
                mark = self.backend.mark()
                self.phone.type("ok")
                self.backend.expect("t1", mark, b"ok")

    def test_compose_keeps_the_draft_and_leaves_the_keyboard_alone(self) -> None:
        for name, (leave, come_back) in self.away_and_back().items():
            with self.subTest(route=name):
                if self.phone.can_dismiss_ime:
                    self.app.enter("hidden")  # restore the keyboard after the previous route
                self.app.enter("compose")
                self.phone.type("cat")
                draft = self.app.typed_draft("cat")
                # iPhone has no standalone keyboard dismissal control.
                if self.phone.can_dismiss_ime:
                    self.phone.dismiss_keyboard()
                    self.phone.expect_keyboard(False)
                with self.phone.transitions(settle=True) if self.phone.can_dismiss_ime else nullcontext():
                    if name == "herd":
                        self.app.enter("hidden")
                        self.app.expect_mode("hidden")
                    leave()
                    come_back()
                if name == "herd":
                    self.app.expect_mode("hidden")
                    with self.phone.transitions("show", settle=True) if self.phone.can_dismiss_ime else nullcontext():
                        self.app.enter("compose")
                self.app.expect_mode("compose")
                self.app.expect_draft(draft)
                self.discard_draft()

    def test_reopening_keys_after_switching_shells_shows_the_keyboard_once(self) -> None:
        self.app.enter("keys")
        with self.phone.transitions("hide"):
            self.app.enter("hidden")
        with self.phone.transitions():
            self.app.open_tab("t2")
        with self.phone.transitions("show", settle=True):
            self.app.enter("keys")
        self.app.expect_mode("keys")
        mark = self.backend.mark()
        self.phone.type("two")
        self.backend.expect("t2", mark, b"two")
        self.assertEqual(self.backend.received("t1", mark), b"")

    def test_each_tab_keeps_its_own_draft(self) -> None:
        self.app.enter("compose")
        self.phone.type("cat")
        draft = self.app.typed_draft("cat")
        self.app.enter("hidden")
        self.phone.expect_keyboard(False)
        self.app.open_tab("t2")
        self.app.enter("compose")
        self.phone.wait_for("an empty bubble", lambda node: node.id == "terminal-compose-input" and node.text != draft)
        self.phone.trace.append("verified:separate-draft")
        self.app.expect_mode("compose")
        self.app.enter("hidden")
        self.phone.expect_keyboard(False)
        self.app.open_tab("t1")
        self.app.enter("compose")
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
        self.phone.type("cat")
        draft = self.app.typed_draft("cat")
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
            self.phone.swipe(width // 2, height // 5, width // 2, height * 2 // 5)
        self.app.expect_mode("keys")


class RapidToggling(Scenario):
    """Group 8: taps faster than the keyboard can animate."""

    def test_switching(self) -> None:
        # Tap two distinct targets while the keyboard is still up.
        for gap in ("", "sleep 0.03; ", "sleep 0.1; "):
            with self.subTest(gap=gap):
                self.app.enter("keys")
                self.app.expect_modes_above_keyboard()
                x, y = self.phone.by_id(MODE_BUTTON + "compose").center
                hide_x, hide_y = self.phone.by_id(MODE_BUTTON + "hidden").center
                with self.phone.transitions("hide", settle=True):
                    self.phone.shell(f"input tap {x} {y}; {gap}input tap {hide_x} {hide_y}")
                self.app.expect_mode("hidden")
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("ok")
        self.backend.expect("t1", mark, b"ok")

    def test_double_tapping_compose_stays_in_compose(self) -> None:
        for gap_ms in self.phone.double_tap_intervals:
            with self.subTest(gap_ms=gap_ms):
                x, y = self.app.compose_double_tap_target()
                with self.phone.transitions(settle=True):
                    self.phone.double_tap_at(x, y, gap_ms)
                self.app.expect_mode("compose")
        self.app.enter("keys")
        mark = self.backend.mark()
        self.phone.type("ok")
        self.backend.expect("t1", mark, b"ok")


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


class MachineRoutes(Scenario):
    """Two SSH connections to distinct machines, with B also reachable through A."""

    def setUp(self) -> None:
        # Keep the extra host profile, Core labels and SSH outages out of other cases.
        Scenario.seeded = False
        self.branch = self.enterContext(Backend(switchable=True))
        self.gateway = self.enterContext(self.branch.gateway())
        self.branch.trace = self.phone.trace
        self.client = App(self.phone, self.branch)
        self.client.seed()
        self.addCleanup(self.phone.device.run, "reverse", "--remove", f"tcp:{self.branch.port}")
        self.client.to_herd()
        port = f"tcp:{self.gateway.port}"
        self.phone.device.run("reverse", port, port)
        self.addCleanup(self.phone.device.run, "reverse", "--remove", port)
        self.client.add_host("localhost", self.gateway.port, self.gateway.password)

    def expect_rows(self, via: bool, status: str, *, offline: bool = False) -> str:
        """Both machines have t1 and t2. Only B's t2 is an agent."""
        owner = "127.0.0.1, via localhost" if via else "127.0.0.1"
        if offline:
            owner += ", Offline"
            status = "last known " + status
        target = f"Open t1 terminal on {owner}"
        expected = sorted(
            [
                "Open t1 terminal on localhost",
                "Open t2 terminal on localhost",
                target,
                f"Open t2 terminal on {owner}, {status}",
            ]
        )
        labels: list[str] = []

        def matched() -> bool:
            labels[:] = [
                node.label
                for node in self.phone.nodes()
                if node.visible and node.label.startswith("Open ") and " terminal on " in node.label
            ]
            # Synthetic tabs use the qualified Core address on the gateway.
            return sorted(label.replace("Open branch/", "Open ") if via else label for label in labels) == expected

        wait_until(f"one row per terminal: {expected}", matched, CONNECT_TIMEOUT, lambda: str(labels))
        return next(label for label in labels if label.endswith(f"t1 terminal on {owner}"))

    def alerts(self) -> list[str]:
        # Expo uses ID 0 and a unique tag. Exclude the SSH foreground service.
        keys = self.phone.shell("cmd notification list").splitlines()
        return [key for key in keys if f"|{PACKAGE}|0|" in key]

    def probe(self, phase: str) -> None:
        via = phase == "via"
        self.branch.report_status("t2", "working")
        target = self.expect_rows(via, "Working")
        self.phone.trace.append(f"verified:route:{phase}")
        self.phone.tap(self.phone.by_label(target))
        self.phone.by_id("terminal-surface")
        self.client.enter("keys")
        branch, gateway = self.branch.mark(), self.gateway.mark()
        self.phone.type(phase)
        self.branch.expect("t1", branch, phase.encode(), settle=True)
        self.assertEqual(self.branch.received("t2", branch), b"")
        for terminal in ("t1", "t2"):
            self.assertEqual(self.gateway.received(terminal, gateway), b"")
        self.client.enter("hidden")

        # Spaces suppresses alerts while visible. Keep t1 open through delivery.
        wait_until("previous alert cleared", lambda: not self.alerts(), UI_TIMEOUT)
        self.branch.report_status("t2", "blocked")
        wait_until("Android posts the blocked alert", self.alerts, UI_TIMEOUT)
        first = self.alerts()
        self.assertEqual(len(first), 1)
        until = time.monotonic() + 2
        while time.monotonic() < until:
            self.assertEqual(self.alerts(), first)
            time.sleep(0.1)
        self.phone.trace.append(f"verified:single-alert:{phase}")
        self.client.to_herd()
        self.expect_rows(via, "Blocked")
        self.phone.by_label("Jump to Needs you · 1")

    def reopen_with_draft(self, lost: Backend, label: str, word: str) -> None:
        # Reopening an active terminal is explicit. A healthy existing stream
        # survives a change in which link is preferred for new opens.
        self.phone.tap(self.phone.by_label(self.expect_rows(False, "Blocked")))
        self.phone.by_id("terminal-surface")
        self.client.expect_mode("hidden")
        self.phone.expect_keyboard(False)
        self.client.enter("compose")
        before, other = self.branch.mark(), self.gateway.mark()
        self.phone.type(word)
        draft = self.client.typed_draft(word)
        self.client.enter("hidden")
        lost.set_direct(False)
        self.phone.trace.append("direct:down" if lost is self.branch else "gateway:down")
        reopen = self.phone.by_id("terminal-reopen", CONNECT_TIMEOUT)
        self.assertEqual(reopen.label, label)
        self.phone.tap(reopen)
        wait_until(
            "the original terminal is attached",
            lambda: (
                not any(
                    node.visible and (node.id == "terminal-reopen" or node.label == "Retry now")
                    for node in self.phone.nodes()
                )
            ),
            CONNECT_TIMEOUT,
        )
        self.phone.by_id("terminal-surface")
        self.assertFalse(any(n.label == "Jump to latest terminal output" for n in self.phone.nodes() if n.visible))
        self.client.enter("compose")
        self.client.expect_draft(draft)
        self.assertEqual(self.branch.received("t1", before), b"")
        self.phone.tap(self.phone.by_id("terminal-compose-send"))
        self.branch.expect("t1", before, submitted(draft), settle=True)
        self.assertEqual(self.branch.received("t2", before), b"")
        for terminal in ("t1", "t2"):
            self.assertEqual(self.gateway.received(terminal, other), b"")
        self.client.enter("hidden")
        self.client.to_herd()

    def test_direct_failure_and_recovery(self) -> None:
        try:
            self.exercise_routes()
        except Exception:
            # unittest stops both SSH containers before Scenario.run sees the
            # failure. Capture the actual screen before that changes its state.
            self.capture()
            self.captured_before_cleanup = True
            raise

    def exercise_routes(self) -> None:
        self.probe("direct")
        self.reopen_with_draft(self.branch, "Reopen via localhost", "forward")
        self.probe("via")
        self.branch.set_direct(True)
        self.phone.trace.append("direct:up")
        self.probe("restored")
        self.reopen_with_draft(self.gateway, "Reopen directly", "return")
        self.gateway.set_direct(True)
        self.phone.trace.append("gateway:up")
        self.expect_rows(False, "Blocked")
        self.phone.trace.append("verified:routes-restored")

        # A healthy SSH connection to A is not proof that A still reaches B.
        self.branch.set_direct(False)
        self.expect_rows(True, "Blocked")
        self.gateway.set_downstream(False)
        self.phone.trace.append("downstream:down")
        self.expect_rows(False, "Blocked", offline=True)
        self.phone.by_label("Jump to Offline · 1")
        self.gateway.set_downstream(True)
        self.phone.trace.append("downstream:up")
        self.expect_rows(True, "Blocked")
        self.branch.set_direct(True)
        self.expect_rows(False, "Blocked")
        self.phone.trace.append("verified:downstream-recovery")


class ShellExit(Scenario):
    def start_shell(self, name: str, *, add_pane: bool = False, agent: str = "Shell") -> None:
        mark = self.launch_session("test projects", agent, add_pane=add_pane)
        self.wait_for_shell(mark, name, agent)

    def wait_for_shell(self, mark: Mark, name: str, agent: str) -> None:

        def started() -> bool:
            for event in self.backend.events()[mark.line :]:
                if event["event"] == "bash" and event["program"] == ("pi" if agent == "Pi" else "recorder"):
                    self.backend.sessions[name] = event["session"]
                    return True
            return False

        wait_until(f"{name} started Bash", started, 15)

    def exit_shell(self, name: str) -> None:
        self.app.enter("keys")
        self.phone.expect_keyboard(True)
        self.phone.type("exit\n")
        self.backend.expect_stopped(name)
        self.app.expect_herd()
        self.phone.expect_keyboard(False)

    def test_exit_and_relaunch_with_another_terminal_in_the_space(self) -> None:
        self.app.to_herd()
        with self.backend.interactive_bash():
            self.start_shell("original")
            self.app.enter("hidden")
            self.app.to_herd()
            # Both launches request the same agent while the first one is still live.
            self.start_shell("first-pi", add_pane=True, agent="Pi")
            self.app.enter("hidden")
            self.app.to_herd()
            self.start_shell("second-pi", add_pane=True, agent="Pi")
            self.exit_shell("second-pi")
            # hc keeps a signalled agent alive by replacing it with a fresh shell.
            mark = self.backend.mark()
            self.backend.hang_up("first-pi")
            self.wait_for_shell(mark, "recovered", "Shell")
            self.start_shell("second", add_pane=True)
            self.exit_shell("second")
            self.phone.wait_for(
                "only original and recovered shells",
                lambda n: n.label.startswith("test projects on ") and n.label.endswith(", 2 windows"),
            )
            recovered = self.phone.wait_for(
                "replacement shell", lambda n: n.label.startswith("Open Terminal terminal on ")
            )
            self.phone.tap(recovered)
            self.phone.by_id("terminal-surface")
            self.exit_shell("recovered")
            self.phone.tap(self.phone.by_id("herd-single-test projects"))
            self.phone.by_id("terminal-surface")
            self.exit_shell("original")
        self.app.open_terminal()


class WorkspaceLauncher(Scenario):
    """Use the recorder as a local Pi stand-in and verify the actual process directory."""

    def launch_step(self, name: str) -> None:
        step = self.actions[name]
        if "longPress" in step:
            self.app.open_shells()
            self.checkpoint("launcher:" + name)
            return
        if "tapId" in step:
            target = self.phone.by_id(step["tapId"])
        elif "tapPrefix" in step:
            target = self.phone.wait_for("renamed space", lambda n: n.label.startswith(step["tapPrefix"]))
            self.phone.trace.append("verified:space-renamed")
        else:
            target = self.phone.by_label(step["tap"])
        self.phone.tap(target)
        if "expectId" in step:
            self.phone.by_id(step["expectId"])
        self.checkpoint("launcher:" + name)

    def test_launch_in_selected_remote_folder(self) -> None:
        self.app.to_herd()
        self.actions = live_launcher_steps()
        for action in self.actions:
            if action == "start-here":
                break
            self.launch_step(action)
        mark = self.backend.mark()
        self.launch_step("start-here")

        def started() -> bool:
            for event in self.backend.events()[mark.line :]:
                if event["event"] == "open" and event["program"] == "pi":
                    self.assertEqual(event["cwd"], "/home/saddle/test projects/docs")
                    self.backend.sessions["pi"] = event["session"]
                    return True
            return False

        wait_until("the agent started in the selected directory", started, 15)
        self.phone.trace.append("verified:process-directory")
        self.app.enter("keys")
        self.phone.type("hello")
        self.backend.expect("pi", mark, b"hello")
        self.assertEqual(self.backend.received("t1", mark), b"")
        self.assertEqual(self.backend.received("t2", mark), b"")
        self.app.enter("hidden")
        self.launch_step("shells")
        self.launch_step("return")
        self.rename_space_and_add_shell()
        self.verify_journey("launcher")
        self.rename_and_close_tab()
        self.close_space()
        self.app.open_terminal()
        self.app.open_tab("t1")
        self.app.enter("keys")
        self.phone.type("ok")
        self.backend.expect("t1", mark, b"ok")

    def rename_field(self, label: str, previous: str, value: str) -> None:
        self.phone.fill(label, value, clear=len(previous))
        # The keyboard can swallow the first character while opening. Repair the
        # draft once, before submitting anything to the remote host.
        self.phone.expect_keyboard(True)
        field = self.phone.wait_for(label, lambda n: n.editable and label in (n.id, n.label))
        if field.text != value:
            self.phone.fill(label, value, clear=len(field.text))
            self.phone.wait_for(
                f"{label} reads {value!r}", lambda n: n.editable and label in (n.id, n.label) and n.text == value
            )

    def rename_space_and_add_shell(self) -> None:
        self.edit_space("docs")
        self.rename_field("Space name", "docs", "qa")
        self.phone.tap(self.phone.by_label("Save"))
        self.phone.trace.append("tap:save-space")
        # Saving collapses the editor back to a compact single-pane row.
        row = self.phone.by_id("herd-single-qa")
        left, _, right, _ = row.bounds
        _, y = row.center
        inset = (right - left) // 4
        self.phone.swipe(right - inset, y, left + inset, y)
        self.launch_step("add-pane")
        self.phone.trace.append("tap:add-pane")
        self.launch_step("pane-menu")
        self.launch_step("choose-shell")
        mark = self.backend.mark()
        self.launch_step("start-shell")

        def shell_started() -> bool:
            for event in self.backend.events()[mark.line :]:
                if event["event"] == "open":
                    self.backend.sessions["added"] = event["session"]
                    return True
            return False

        wait_until("a new shell started", shell_started, 15)
        self.app.enter("keys")
        self.phone.type("new")
        self.backend.expect("added", mark, b"new")

    def rename_and_close_tab(self) -> None:
        self.app.enter("hidden")
        self.app.open_shells()
        x, y = self.phone.by_label("Open Terminal tab").center
        self.phone.hold(x, y, 800)
        self.phone.tap(self.phone.by_label("Rename tab"))
        self.rename_field("Tab name, optional", "Terminal", "probe")
        self.phone.tap(self.phone.by_label("Save"))
        self.phone.by_id("terminal-surface")
        self.app.to_herd()
        row = self.phone.wait_for("renamed tab", lambda n: n.label.startswith("Open probe terminal on "))
        self.phone.trace.append("verified:tab-renamed")
        left, _, right, _ = row.bounds
        _, y = row.center
        inset = (right - left) // 4
        self.phone.swipe(right - inset, y, left + inset, y)
        self.phone.tap(self.phone.by_label("Close probe tab"))
        self.backend.expect_stopped("added")
        self.phone.trace.append("verified:tab-closed")

    def close_space(self) -> None:
        self.edit_space("qa")
        self.phone.tap(self.phone.by_label("Close space"))
        self.phone.by_label("Close space?")
        self.phone.tap(self.phone.by_label("Close space"))
        self.phone.trace.append("tap:confirm-close-space")
        self.app.expect_herd()

        def removed() -> bool:
            return not any(
                n.id == "herd-single-qa" or n.label.startswith(("qa on ", "Add pane to qa on "))
                for n in self.phone.nodes()
            )

        wait_until("renamed space disappeared", removed, 15)
        self.backend.expect_stopped("pi", "added")
        self.phone.trace.append("verified:space-closed")

    def edit_space(self, title: str) -> None:
        header = self.phone.by_id(f"herd-single-{title}")
        x, y = header.center
        self.phone.hold(x, y, 800)
        self.phone.tap(self.phone.by_label("Edit space"))
        self.phone.by_label("Space name")
        self.phone.trace.append("hold:space")


class WorkspaceWorkingDirectory(Scenario):
    """Each space starts its own Codex and supplies the directory for later agents."""

    def setUp(self) -> None:
        # Isolate both the installed agents and the resulting spaces from the shard.
        Scenario.seeded = False
        type(self).backend = self.enterContext(Backend())
        self.backend.install_codex_recorder()
        self.backend.trace = self.phone.trace
        type(self).app = type(self.app)(self.phone, self.backend)
        if hasattr(self.phone, "device"):
            self.addCleanup(self.phone.device.run, "reverse", "--remove", f"tcp:{self.backend.port}")
        super().setUp()
        Scenario.seeded = False

    def launch(self, folder: str, agent: str, *, add: bool = False) -> None:
        mark = self.launch_session(folder, agent, add_pane=add)
        name = f"{folder}-{agent}"

        def started() -> bool:
            for event in self.backend.events()[mark.line :]:
                if event["event"] == "open" and event["program"] == agent.lower():
                    self.backend.sessions[name] = event["session"]
                    self.assertEqual(event["cwd"], f"/home/saddle/{folder}", name)
                    return True
            return False

        wait_until(f"{name} started", started, 15)
        # A correct spawn alone would miss a client attaching to the first Codex again.
        self.app.enter("keys")
        self.phone.type("ok")
        self.backend.expect(name, mark, b"ok")
        self.app.enter("hidden")
        self.app.to_herd()

    def test_codex_and_added_agent_use_the_selected_space_directory(self) -> None:
        self.app.to_herd()
        self.launch("test projects", "Codex")
        self.launch("test projects/docs", "Codex")
        self.launch("test projects/docs", "Pi", add=True)


class WorkspacePins(Scenario):
    """A pinned shell is a shortcut to the same live terminal."""

    def toggle_pin(self, label: str, *, pin: bool) -> None:
        phone = self.phone
        phone.hold(*phone.by_label(label).center, 800)
        phone.trace.append("hold:" + label)
        # Android includes the state in the switch label. Its text child has no label.
        before, after = ("off", "on") if pin else ("on", "off")
        switch = phone.wait_for("Pin pane switch", lambda n: n.label in {"Pin pane", f"Pin pane, {before}"})
        phone.tap(switch)
        if switch.label != "Pin pane":
            phone.trace.append("tap:Pin pane")
            phone.by_label(f"Pin pane, {after}")

        # Both the backdrop and button are named Close. Tap the button directly,
        # since Phone.tap resolves duplicate labels to the first match.
        def dismissed() -> bool:
            nodes = [node for node in phone.nodes() if node.visible]
            if not any(node.label.startswith("Pin pane") for node in nodes):
                return any(node.id == "herd-new-session" for node in nodes)
            buttons = [node for node in nodes if node.label == "Close"]
            if buttons:
                button = min(buttons, key=lambda n: n.bounds[2] - n.bounds[0])
                phone.tap_at(*button.center)
            return False

        wait_until("the pane actions close", dismissed, UI_TIMEOUT)
        self.app.expect_herd()

    def test_pin_open_and_unpin_a_shell(self) -> None:
        phone = self.phone
        original = "Open t1 terminal on 127.0.0.1"
        pinned = "Open pinned t1 terminal on 127.0.0.1"
        self.app.to_herd()
        self.toggle_pin(original, pin=True)
        shortcut = phone.by_label(pinned)
        header = phone.by_id("herd-new-session")
        self.assertLessEqual(shortcut.bounds[3], header.bounds[1])
        self.assertGreaterEqual(phone.by_label(original).bounds[1], header.bounds[3])
        phone.trace.append("verified:pane-pinned")

        phone.tap(shortcut)
        phone.trace.append("tap:pinned-t1")  # The native test ID includes the host and pane IDs.
        phone.by_id("terminal-surface")
        self.app.enter("keys")
        mark = self.backend.mark()
        phone.type("pin")
        self.backend.expect("t1", mark, b"pin", settle=True)
        self.assertEqual(self.backend.received("t2", mark), b"")

        self.app.enter("hidden")
        self.app.to_herd()
        self.toggle_pin(pinned, pin=False)

        def only_original() -> bool:
            labels = [node.label for node in phone.nodes() if node.visible]
            return pinned not in labels and labels.count(original) == 1

        wait_until("only the original t1 row remains", only_original, UI_TIMEOUT)
        phone.trace.append("verified:pane-unpinned")
        phone.tap(phone.by_label(original))
        phone.by_id("terminal-surface")


class Browser(Scenario):
    """Manual browsing is a temporary session. Do not navigate off the dummy emulator."""

    def test_preview_menu_close_and_return_to_terminal(self) -> None:
        self.app.to_herd()
        preview, menu, close = journey("browser")["steps"]
        for step in (preview, menu):
            self.phone.tap(self.phone.by_label(step["tap"]))
            self.phone.by_label(step["expect"])
            self.checkpoint(step["id"])
        self.phone.by_label("Open in browser ↗")
        retired = {"Bookmark current page", "Open bookmarks", "Open browsing history", "Open downloads"}
        self.assertFalse(retired.intersection(node.label for node in self.phone.nodes() if node.visible))
        self.phone.tap(self.phone.by_label(close["tap"]))
        self.app.expect_herd()
        self.checkpoint(close["id"])
        self.verify_journey("browser")
        self.app.open_terminal()

        # Remote files still belong to the SSH session after closing a web preview.
        self.app.enter("compose")
        self.phone.tap(self.phone.by_label("Open remote files"))
        self.phone.by_label("Open parent directory")
        self.phone.tap(self.phone.by_label("Close remote files"))
        self.phone.by_id("terminal-surface")


class Toolbar(Scenario):
    """Edit an actual toolbar and verify the result at the remote end of SSH."""

    def open_editor(self) -> None:
        self.app.to_herd()
        phone = self.phone
        phone.tap(phone.by_label("Settings"))
        terminal = phone.wait_for(
            "Terminal settings", lambda n: n.label == "Terminal" or n.label.startswith("Terminal, ")
        )
        if not any(n.visible and n.label == "Terminal toolbar" for n in phone.nodes()):
            phone.tap(terminal)
        phone.tap(phone.by_label("Terminal toolbar"))
        phone.tap(phone.by_id("toolbar-hidden"))
        phone.by_id("toolbar-handle-hidden-0")

    def close_editor(self) -> None:
        phone = self.phone
        phone.tap(phone.by_id("toolbar-close"))
        phone.tap(phone.by_label("Back to Spaces"))
        self.app.open_terminal()
        self.app.open_tab("t1")
        self.app.expect_mode("hidden")

    def test_drag_modify_and_reset(self) -> None:
        self.open_editor()
        phone = self.phone
        start = phone.by_id("toolbar-handle-hidden-0")
        end = phone.by_id("toolbar-handle-hidden-1")
        phone.swipe(*start.center, *end.center)
        up = phone.wait_for("Up moved above Esc", lambda n: n.id == "toolbar-edit-hidden-0" and "↑" in n.label)
        phone.tap(up)
        phone.tap(phone.by_id("toolbar-mod-shift"))
        phone.tap(phone.by_id("toolbar-save"))
        phone.by_label("Edit Shift+↑")
        self.close_editor()
        shortcut = phone.by_label("Shift+↑")
        self.assertLess(shortcut.center[0], phone.by_label("Escape key").center[0])
        mark = self.backend.mark()
        phone.tap(shortcut)
        self.backend.expect("t1", mark, b"\x1b[1;2A", settle=True)
        phone.trace.append("verified:modified-toolbar-key")

        self.open_editor()
        phone.tap(phone.by_id("toolbar-reset"))
        phone.tap(phone.by_label("Cancel"))
        phone.by_label("Edit Shift+↑")
        phone.tap(phone.by_id("toolbar-reset"))
        phone.tap(phone.by_label("Reset"))
        phone.by_label("Edit ↑")
        self.close_editor()
        self.assertLess(phone.by_label("Escape key").center[0], phone.by_label("Up arrow key").center[0])
        phone.trace.append("verified:toolbar-reset")
