"""Parsing of what Android reports; the log lines are from the API 36 emulator."""

import json
import unittest
from unittest.mock import Mock

import support  # noqa: F401  # pyright: ignore[reportUnusedImport]
from keyboard_e2e.app import App
from keyboard_e2e.phone import NO_SUGGESTIONS, Phone, parse_keyboard, parse_transitions
from keyboard_e2e.screen import Node, parse_nodes

APP = "io.github.gauravmm.saddle.e2e"


def line(request: str, event: str) -> str:
    return f"         1797910064.870  2955  2955 I ImeTracker: {request}: {event}"


SHOW = line(f"{APP}:7b2edccd", "onRequestShow at ORIGIN_CLIENT reason SHOW_SOFT_INPUT fromUser true")
SHOWN = line(f"{APP}:7b2edccd", "onShown")
HIDE = line(
    "system_server:54e86518", "onRequestHide at ORIGIN_SERVER reason IME_REQUESTED_CHANGED_LISTENER fromUser false"
)
REPEATED_SHOW = [
    line(f"{APP}:5d0ee7c2", "onRequestShow at ORIGIN_CLIENT reason SHOW_SOFT_INPUT fromUser false"),
    line(f"{APP}:5d0ee7c2", "onCancelled at PHASE_CLIENT_REPORT_REQUESTED_VISIBLE_TYPES"),
]
IDLE_HIDE = [
    line(f"{APP}:80bdf967", "onRequestHide at ORIGIN_SERVER reason HIDE_UNSPECIFIED_WINDOW fromUser false"),
    line(f"{APP}:80bdf967", "onCancelled at PHASE_CLIENT_ALREADY_HIDDEN"),
]


class TransitionTest(unittest.TestCase):
    def test_requests_android_drops_are_not_transitions(self) -> None:
        self.assertEqual(parse_transitions("\n".join(IDLE_HIDE), shown=False), [])
        self.assertEqual(parse_transitions("\n".join([SHOW, *REPEATED_SHOW, SHOWN]), shown=False), ["show"])
        self.assertEqual(parse_transitions("\n".join([SHOW, SHOWN]), shown=True), [])

    def test_a_flap_interrupted_before_it_finished_still_counts(self) -> None:
        cancelled = line(f"{APP}:7b2edccd", "onCancelled at PHASE_CLIENT_ANIMATION_CANCEL")
        self.assertEqual(parse_transitions("\n".join([SHOW, HIDE, cancelled]), shown=False), ["show", "hide"])

    def test_a_request_reported_cancelled_that_still_finishes_counts(self) -> None:
        request = "com.google.android.inputmethod.latin:962132ab"
        log = [
            line(request, "onRequestShow at ORIGIN_IME reason SHOW_SOFT_INPUT_FROM_IME fromUser false"),
            line(request, "onCancelled at PHASE_CLIENT_REPORT_REQUESTED_VISIBLE_TYPES"),
            line(request, "onShown"),
        ]
        self.assertEqual(parse_transitions("\n".join(log), shown=False), ["show"])


class ScreenTest(unittest.TestCase):
    def test_herd_rejects_workspace_controls_before_opening_the_launcher(self) -> None:
        phone = Mock()
        app = App(phone, Mock())
        node = Node("herd-new-session", "", "New session", (0, 0, 20, 20), False, False, False)
        phone.nodes.return_value = [node]
        app.expect_herd()
        for label in ("All spaces", "Open space", "Run command"):
            with self.subTest(label=label), self.assertRaises(AssertionError):
                phone.nodes.return_value = [node, Node("", "", label, node.bounds, False, False, False)]
                app.expect_herd()

    def test_coverage_includes_visible_controls_with_only_a_label(self) -> None:
        screen = Mock()
        phone = Phone(Mock(), screen)
        screen.nodes.return_value = [
            Node("visible", "private text", "Button", (0, 0, 20, 20), False, False, False),
            Node("", "private text", "Shells", (0, 0, 20, 20), False, False, False),
            Node("covered", "", "", (0, 30, 20, 10), False, False, False),
        ]
        phone.nodes()
        self.assertEqual(phone.visible_controls, {("visible", "Button"), ("", "Shells")})
        self.assertFalse(phone.tapped_controls)

    def test_trace_is_scoped_to_one_scenario_and_the_installed_app(self) -> None:
        device, screen = Mock(), Mock()
        phone = Phone(device, screen)
        phone.trace.append("tap:previous")
        device.run.side_effect = [
            "1797910064.870002",
            f"package:{APP}.screen uid:5555\npackage:{APP} uid:10367\n",
            "SaddleE2E App.tsx\nSaddleE2E App.tsx\nother log\nSaddleE2E src/SessionScreen.tsx\n",
        ]
        phone.begin_trace()
        screen.nodes.return_value = [Node("feed", "private", "", (0, 0, 20, 20), False, False, False)]
        phone.by_id("feed")
        self.assertEqual(phone.trace, ["see:feed"])
        self.assertEqual(phone.rendered_files(), ["App.tsx", "src/SessionScreen.tsx"])
        self.assertIn("--uid=10367", device.run.call_args.args[1])
        self.assertIn("-T 1797910064.870", device.run.call_args.args[1])

    def test_keyboard_state(self) -> None:
        keyboard = parse_keyboard(f"  inputType=0x80001 imeOptions=0x6\n  packageName={APP} x\n  mInputShown=true\n")
        self.assertTrue(keyboard.shown)
        self.assertTrue(keyboard.input_type & NO_SUGGESTIONS)

    def test_nodes_covered_by_the_keyboard_are_not_visible(self) -> None:
        node = {"id": "", "label": "", "class": "android.widget.EditText", "focused": False, "selected": False}
        reply = json.dumps(
            [{**node, "text": "a", "bounds": [0, 10, 20, 30]}, {**node, "text": "b", "bounds": [0, 30, 20, 10]}]
        )
        self.assertEqual([(node.text, node.visible) for node in parse_nodes(reply)], [("a", True), ("b", False)])


if __name__ == "__main__":
    unittest.main()
