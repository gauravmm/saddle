"""Parsing of what Android reports; the log lines are from the API 36 emulator."""

import unittest

import support  # noqa: F401  # pyright: ignore[reportUnusedImport]
from keyboard_e2e.phone import NO_SUGGESTIONS, parse_keyboard, parse_keys, parse_nodes, parse_transitions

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
    def test_keyboard_state(self) -> None:
        keyboard = parse_keyboard(f"  inputType=0x80001 imeOptions=0x6\n  packageName={APP} x\n  mInputShown=true\n")
        self.assertTrue(keyboard.shown)
        self.assertTrue(keyboard.input_type & NO_SUGGESTIONS)

    def test_nodes_covered_by_the_keyboard_are_not_visible(self) -> None:
        xml = '<h><node text="a" bounds="[0,10][20,30]"/><node text="b" bounds="[0,30][20,10]"/></h>'
        self.assertEqual([(node.text, node.visible) for node in parse_nodes(xml)], [("a", True), ("b", False)])

    def test_keys_come_only_from_the_keyboard_window(self) -> None:
        xml = (
            '<displays><window type="TYPE_INPUT_METHOD"><node content-desc="Q" bounds="[0,0][10,10]"/></window>'
            '<window type="TYPE_APPLICATION"><node content-desc="w" bounds="[0,0][10,10]"/></window></displays>'
        )
        self.assertEqual(parse_keys(xml), {"q": (5, 5)})


if __name__ == "__main__":
    unittest.main()
