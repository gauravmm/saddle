"""Ensure new shared keyboard cases cannot disappear from the iPhone suite."""

from pathlib import Path
import unittest
from unittest import mock

from ios_driver import IOSDriver
from keyboard_e2e.screen import Node
from support import load_script

ios = load_script("run-ios-e2e.py")
android = load_script("run-keyboard-e2e.py")


def cases(suite: unittest.TestSuite) -> set[str]:
    return {".".join(case.id().split(".")[-2:]) for case in suite if isinstance(case, unittest.TestCase)}


class IOSKeyboardTests(unittest.TestCase):
    def test_suite_matches_all_portable_android_cases(self) -> None:
        shared = cases(ios.suite([]))
        self.assertIn("Typing.test_keys_backspace_continues_past_all_locally_typed_text", shared)
        self.assertEqual(
            cases(android.select(None, 0, 1)),
            shared
            | {
                "Back.test_keys_closes_in_one_press",
                "Back.test_compose_first_loses_the_keyboard_then_closes",
                "Back.test_expanded_composer_collapses_before_it_closes",
                "Back.test_hidden_leaves_the_terminal",
                "HardwareKeys.test_typing_reaches_the_shell_and_the_app_shows_nothing",
                "MachineRoutes.test_direct_failure_and_recovery",
                "Dismissal.test_keys_mode_survives_and_a_tap_restores",
                "RapidToggling.test_switching",
                "Unfolding.test_spaces_toggle_preserves_terminal_draft",
            },
        )

    def test_same_native_scenario_classes_run_on_both_platforms(self) -> None:
        common = {test.id(): type(test) for test in android.select(None, 0, 1) if isinstance(test, unittest.TestCase)}
        portable = {test.id(): type(test) for test in ios.suite([]) if isinstance(test, unittest.TestCase)}
        self.assertTrue(portable)
        for name, cls in portable.items():
            self.assertIs(common[name], cls)
        self.assertEqual(cases(ios.suite(["Typing."])), cases(android.select(["Typing."], 0, 1)))
        self.assertEqual(set(android.scenarios.ANDROID_ONLY), cases(android.select(None, 0, 1)) - cases(ios.suite([])))

    def test_terminal_journey_input_matches_the_wire_contract(self) -> None:
        steps = android.scenarios.journey("terminal")["steps"]
        self.assertEqual(steps[2]["type"], "pwd\n")
        self.assertIn("tools/testing/xr-journeys.json", android.harness_inputs())

    def test_driver_refuses_production_or_wrong_fixture(self) -> None:
        for bundle in ["io.github.gauravmm.saddle", "io.github.gauravmm.saddle.journeys"]:
            with self.assertRaises(ValueError):
                IOSDriver(bundle, Path("Saddle.app"))

    def test_each_shard_has_distinct_cases_and_union_is_complete(self) -> None:
        with mock.patch.object(ios, "run", return_value=0) as perform:
            for index in range(3):
                ios.run_shard([], index, 3, Path("unused"))
        observed = [cases(call.args[0]) for call in perform.call_args_list]
        self.assertEqual(set[str]().union(*observed), cases(ios.suite([])))
        self.assertEqual(sum(len(group) for group in observed), ios.suite([]).countTestCases())

    def test_tab_rename_taps_the_settled_field_after_the_keyboard_moves_it(self) -> None:
        driver = mock.Mock()
        driver.sim.return_value = "/unused"
        phone = ios.IPhone(driver)
        label = "Tab name, optional"
        field = Node("", "Terminal", label, (32, 300, 345, 344), False, False, True)
        keyboard = Node("ios-keyboard", "", "", (0, 510, 402, 874), False, False, False)
        moving = Node("", "Terminal", label, (32, 420, 345, 464), False, False, True)
        driver.nodes.side_effect = [[keyboard], [moving], [field], [field]]
        with mock.patch.object(ios.time, "sleep"):
            phone.fill(label, "probe", clear=8)
        driver.call.assert_called_once_with("tap", 329, 322)
        driver.type.assert_called_once_with("\b" * 8 + "probe")
        driver.fill.assert_not_called()

    def test_composer_portal_uses_measured_button_only_with_complete_unambiguous_controls(self) -> None:
        def node(name: str, top: int) -> Node:
            return Node(name, "", "", (6, top, 50, top + 36), False, False, False)

        driver = mock.Mock()
        driver.sim.return_value = "/unused"
        phone = ios.IPhone(driver)
        app = ios.IOSApp(phone, mock.Mock())
        hidden = node("terminal-mode-hidden", 797)
        driver.nodes.return_value = [hidden]
        phone.nodes()
        phone.begin_trace()
        portal = [node("terminal-compose-" + name, 476) for name in ("input", "expand", "send")]
        keyboard = node("ios-keyboard", 574)
        for invalid in [portal[:-1], [*portal, hidden], [*portal, node("terminal-key-row", 520)]]:
            driver.nodes.return_value = [*invalid, keyboard]
            self.assertIsNone(app.mode())
        driver.nodes.return_value = [*portal, keyboard]
        self.assertEqual(app.mode(), "compose")
        with (
            mock.patch.object(ios.time, "sleep"),
            mock.patch.object(app, "expect_mode") as expect_mode,
            mock.patch.object(phone, "expect_keyboard") as expect_keyboard,
        ):
            app.enter("hidden")
        driver.call.assert_called_once_with("tap", 28, 543)
        expect_mode.assert_called_once_with("hidden")
        expect_keyboard.assert_called_once_with(False)

    def test_early_keyboard_flicker_fails_even_when_final_visibility_is_correct(self) -> None:
        driver = mock.Mock()
        driver.sim.return_value = "/unused"
        phone = ios.IPhone(driver)
        with (
            mock.patch.object(phone, "shown", side_effect=[False, True]),
            mock.patch.object(phone, "events", side_effect=[[], ["show", "hide", "show"]]),
            self.assertRaisesRegex(AssertionError, "UIKit keyboard changed"),
            phone.transitions("show"),
        ):
            pass

    def test_cancelled_request_is_not_a_completed_animation(self) -> None:
        driver = mock.Mock()
        driver.sim.return_value = "/unused"
        phone = ios.IPhone(driver)
        with (
            mock.patch.object(phone, "shown", return_value=True),
            mock.patch.object(phone, "events", side_effect=[[], ["willHide", "willShow", "show"]]),
            phone.transitions(),
        ):
            pass
        with (
            mock.patch.object(phone, "events", side_effect=[[], ["willHide", "willShow", "show"]]),
            self.assertRaisesRegex(AssertionError, "Unexpected keyboard request"),
            phone.app_never_asks_to("hide"),
        ):
            pass

    def test_accessibility_can_show_keyboard_before_uikit_finishes(self) -> None:
        driver = mock.Mock()
        driver.sim.return_value = "/unused"
        phone = ios.IPhone(driver)
        finished = ["willShow", "show"]
        with (
            mock.patch.object(phone, "shown", side_effect=[False, True]),
            mock.patch.object(phone, "events", side_effect=[[], ["willShow"], finished, finished]),
            phone.transitions("show"),
        ):
            pass

    def test_tap_waits_for_the_composer_controls_to_stop_moving(self) -> None:
        driver = mock.Mock()
        driver.sim.return_value = "/unused"
        phone = ios.IPhone(driver)
        for name in (
            "terminal-mode-hidden",
            "terminal-mode-keys",
            "terminal-mode-compose",
            "terminal-compose-send",
            "terminal-compose-expand",
        ):
            original = ios.Node(name, "", "", (6, 530, 50, 566), False, False, False)
            settled = ios.Node(name, "", "", (6, 503, 50, 539), False, False, False)
            with (
                self.subTest(name=name),
                mock.patch.object(phone, "by_id", side_effect=[settled, settled]) as query,
                mock.patch.object(ios.time, "sleep"),
            ):
                phone.tap(original)
                self.assertEqual(query.call_count, 2)
                driver.call.assert_called_with("tap", *settled.center)
