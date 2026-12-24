"""The offline runner must collect both results and preserve useful failure evidence."""

from concurrent.futures import ThreadPoolExecutor
import os
import sys
import threading
import unittest
from unittest import mock

from support import load_script

runner = load_script("run-mobile-tests.py")


class MobileRunnerTest(unittest.TestCase):
    def test_parallel_captures_and_gallery_survive_a_difference(self) -> None:
        barrier = threading.Barrier(2, timeout=5)

        def run(*args: str) -> bool:
            if args in (runner.RECORDER, (*runner.RECORDER, "--ios")):
                barrier.wait()
            return args != (*runner.RECORDER, "--report-only", "--compare")

        with (
            mock.patch.object(sys, "argv", ["test", "--host", "mac", "--suite", "journeys", "--no-build"]),
            mock.patch.dict(os.environ, {"SADDLE_IOS_HOST": "other"}, clear=True),
            mock.patch.object(runner, "run", side_effect=run) as command,
        ):
            self.assertEqual(runner.main(), 1)
            self.assertEqual(os.environ["SADDLE_IOS_HOST"], "other")
            self.assertEqual(os.environ["SADDLE_E2E_HOST"], "mac")
            command.assert_any_call(*runner.RECORDER, "--ios", "--report-only", "--compare")
            command.assert_any_call("npm", "run", "build:storybook", "--", "--platform", "both")
            command.assert_called_with("npm", "run", "test:storybook")

    def test_failed_capture_never_combines_stale_frames(self) -> None:
        with (
            mock.patch.object(sys, "argv", ["test", "--host", "mac", "--suite", "journeys"]),
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(runner, "run", return_value=False) as command,
        ):
            self.assertEqual(runner.main(), 1)
            self.assertEqual(command.call_count, 2)
            command.assert_any_call("bash", "tools/builds/build-ios.sh", "--journeys")
            command.assert_any_call("tools/builds/build-android-journeys.sh")

    def test_failed_unfolded_capture_prevents_reusing_stale_frames(self) -> None:
        def run(*args: str) -> bool:
            return "--android-unfolded" not in args

        with (
            mock.patch.object(sys, "argv", ["test", "--host", "mac", "--platform", "android", "--suite", "journeys"]),
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(runner, "run", side_effect=run) as command,
        ):
            self.assertEqual(runner.main(), 1)
            command.assert_called_with(*runner.RECORDER, "--android-unfolded")
            self.assertFalse(any("build:storybook" in call.args for call in command.call_args_list))

    def test_failed_android_suite_stops_emulator_and_propagates_failure(self) -> None:
        def run(*args: str) -> bool:
            return "tools/testing/run-keyboard-e2e.py" not in args

        with ThreadPoolExecutor(2) as workers, mock.patch.object(runner, "run", side_effect=run) as command:
            results = runner.run_e2e(workers, False)
            self.assertFalse(results["Android E2E"])
            self.assertTrue(results["iOS E2E"])
            command.assert_called_with("tools/testing/e2e-emulator.sh", "stop")

    def test_default_run_records_both_platforms_and_runs_both_suites(self) -> None:
        with (
            mock.patch.object(sys, "argv", ["test", "--host", "mac"]),
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(runner, "run", return_value=True) as command,
        ):
            self.assertEqual(runner.main(), 0)
            for args in [
                runner.RECORDER,
                (*runner.RECORDER, "--ios"),
                ("npm", "run", "check:e2e-coverage"),
                ("npm", "run", "build:storybook", "--", "--platform", "both", "--include-coverage"),
                ("python3", "tools/testing/run-keyboard-e2e.py"),
                ("python3", "tools/testing/run-ios-e2e.py"),
            ]:
                command.assert_any_call(*args)

    def test_single_platform_only_requires_its_own_host_and_captures(self) -> None:
        for platform, variable in [("android", "SADDLE_E2E_HOST"), ("ios", "SADDLE_IOS_HOST")]:
            with (
                self.subTest(platform=platform),
                mock.patch.object(sys, "argv", ["test", "--platform", platform]),
                mock.patch.dict(os.environ, {variable: "mac"}, clear=True),
                mock.patch.object(runner, "run", return_value=True) as command,
            ):
                self.assertEqual(runner.main(), 0)
                flags = ["--ios"] if platform == "ios" else []
                command.assert_any_call(*runner.RECORDER, *flags)
                command.assert_any_call(*runner.RECORDER, *flags, "--report-only", "--compare")
                extra = ["--include-coverage"] if platform == "android" else []
                command.assert_any_call("npm", "run", "build:storybook", "--", "--platform", platform, *extra)
                command.assert_called_with("npm", "run", "test:storybook")
                if platform == "ios":
                    command.assert_any_call("python3", "tools/testing/run-ios-e2e.py")
                    self.assertEqual(command.call_count, 7)
                else:
                    command.assert_any_call("python3", "tools/testing/run-keyboard-e2e.py")
                    command.assert_any_call(*runner.RECORDER, "--android-unfolded")
                    command.assert_any_call(*runner.RECORDER, "--android-unfolded", "--report-only", "--compare")
                    self.assertEqual(command.call_count, 12)

    def test_coverage_gaps_fail_without_suppressing_storybook(self) -> None:
        def run(*args: str) -> bool:
            return "check:e2e-coverage" not in args

        with (
            mock.patch.object(sys, "argv", ["test", "--host", "mac", "--platform", "android"]),
            mock.patch.object(runner, "run", side_effect=run) as command,
        ):
            self.assertEqual(runner.main(), 1)
            command.assert_called_with("npm", "run", "test:storybook")
