"""Protect the single shared scenario source and its portable checkpoints."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from keyboard_e2e.journeys import export, journey, journeys, render
from keyboard_e2e.launcher_journey import live_launcher_steps
from keyboard_e2e.scenarios import Scenario
from xr_journey_report import validate_flows


class JourneyExportTest(unittest.TestCase):
    def test_committed_export_is_current_and_independent_of_run_state(self) -> None:
        export(check=True)
        original = render()
        flows = validate_flows(journeys())
        self.assertEqual(json.loads(original), flows)
        for flow in flows:
            for index, item in enumerate(flow["steps"], 1):
                self.assertEqual(item["id"], f"{flow['id']}-{index:02}")
                item["image"] = "device-specific.png"
        self.assertEqual(render(), original)

    def test_drift_requires_regeneration(self) -> None:
        with TemporaryDirectory() as directory:
            output = Path(directory) / "steps.json"
            output.write_text("[]")
            with self.assertRaisesRegex(ValueError, "Stale journey"):
                export(check=True, path=output)
            self.assertEqual(output.read_text(), "[]")
            export(path=output)
            export(check=True, path=output)

    def test_live_trace_must_match_order_and_include_each_checkpoint(self) -> None:
        case = Scenario()
        self.enterContext(patch.object(Scenario, "phone", Mock(spec=SimpleNamespace(trace=[])), create=True))
        for name in ("terminal", "browser", "launcher"):
            keys = [s["id"] for s in journey(name)["steps"]]
            if name == "launcher":
                keys = ["launcher:" + key for key in live_launcher_steps()]
            trace = ["journey:" + key for key in keys]
            case.phone.trace = ["launch", *trace]
            case.verify_journey(name)
            for invalid in (trace[1:], trace[::-1], trace + trace[-1:]):
                case.phone.trace = invalid
                with self.assertRaises(AssertionError):
                    case.verify_journey(name)
