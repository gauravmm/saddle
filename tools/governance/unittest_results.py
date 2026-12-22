#!/usr/bin/env python3
"""Run tools/tests/ as tools/tests/run.py does and write each test's outcome as JSON.

tools/governance/check-witness-inventory.cjs reads the JSON to verify the
inventoried Python witnesses by unittest ID (module.Class.method). The exit
code follows run.py: non-zero on a duplicate definition, no tests, or any test
that did not pass (failure, error, skip, expected failure, unexpected success).

Usage: python3 -I -B tools/governance/unittest_results.py --output <file.json>
"""

import argparse
import json
from pathlib import Path
import sys
from types import TracebackType
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
import run  # noqa: E402  (run.py puts tools/ and tools/tests/ on sys.path)

type ErrorInfo = tuple[type[BaseException], BaseException, TracebackType] | tuple[None, None, None]

# Outcomes ordered by precedence: a later failure overrides an earlier success.
PRECEDENCE = ["not_reported", "passed", "skipped", "expected_failure", "unexpected_success", "failed", "error"]


class Recorder(unittest.TestResult):
    """Collects one outcome per test run, letting failed subtests fail their test."""

    def __init__(self) -> None:
        super().__init__()
        self.buffer = True
        self.records: list[dict[str, str]] = []
        self._current: dict[str, str] | None = None

    def _outcome(self, test: unittest.TestCase, outcome: str) -> None:
        record = self._current
        if record is None or record["id"] != test.id():
            # Class or module fixture errors arrive outside startTest/stopTest.
            self.records.append({"id": test.id(), "outcome": outcome})
        elif PRECEDENCE.index(outcome) > PRECEDENCE.index(record["outcome"]):
            record["outcome"] = outcome

    def startTest(self, test: unittest.TestCase) -> None:
        super().startTest(test)
        self._current = {"id": test.id(), "outcome": "not_reported"}

    def stopTest(self, test: unittest.TestCase) -> None:
        super().stopTest(test)
        if self._current is not None:
            self.records.append(self._current)
        self._current = None

    def addSuccess(self, test: unittest.TestCase) -> None:
        super().addSuccess(test)
        self._outcome(test, "passed")

    def addFailure(self, test: unittest.TestCase, err: ErrorInfo) -> None:
        super().addFailure(test, err)
        self._outcome(test, "failed")

    def addError(self, test: unittest.TestCase, err: ErrorInfo) -> None:
        super().addError(test, err)
        self._outcome(test, "error")

    def addSkip(self, test: unittest.TestCase, reason: str) -> None:
        super().addSkip(test, reason)
        self._outcome(test, "skipped")

    def addExpectedFailure(self, test: unittest.TestCase, err: ErrorInfo) -> None:
        super().addExpectedFailure(test, err)
        self._outcome(test, "expected_failure")

    def addUnexpectedSuccess(self, test: unittest.TestCase) -> None:
        super().addUnexpectedSuccess(test)
        self._outcome(test, "unexpected_success")

    def addSubTest(self, test: unittest.TestCase, subtest: unittest.TestCase, err: ErrorInfo | None) -> None:
        super().addSubTest(test, subtest, err)
        if err is not None and err[0] is not None:
            self._outcome(test, "failed" if issubclass(err[0], test.failureException) else "error")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run tools/tests/ and write each test outcome as JSON.")
    parser.add_argument("--output", required=True, type=Path)
    output: Path = parser.parse_args().output
    output.unlink(missing_ok=True)  # never leave an earlier run's results behind
    duplicates = run.duplicate_definitions()
    suite = unittest.defaultTestLoader.discover(str(run.TESTS), pattern="test_*.py", top_level_dir=str(run.TESTS))
    discovered = suite.countTestCases()
    recorder = Recorder()
    suite.run(recorder)
    passed = sum(1 for record in recorder.records if record["outcome"] == "passed")
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {"discovered": discovered, "duplicates": duplicates, "tests": recorder.records}
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    for record in recorder.records:
        if record["outcome"] != "passed":
            print(f"{record['outcome']}: {record['id']}", file=sys.stderr)
    for problem in duplicates:
        print(f"duplicate definition: {problem}", file=sys.stderr)
    print(f"discovered={discovered} recorded={len(recorder.records)} passed={passed} (written to {output})")
    if duplicates or discovered == 0 or len(recorder.records) != discovered or passed != discovered:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
