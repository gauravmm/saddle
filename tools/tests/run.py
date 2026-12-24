#!/usr/bin/env python3
"""Run the tools/ test suite: `python3 -I -B tools/tests/run.py` from the repository root."""

import ast
from pathlib import Path
import sys
import unittest

TESTS = Path(__file__).resolve().parent
TOOLS = TESTS.parent / "testing"
for path in (TOOLS, TESTS):
    sys.path.insert(0, str(path))


def duplicate_definitions() -> list[str]:
    """Top-level functions or classes defined twice in one tools/testing/**/*.py file (the later one silently wins)."""
    problems: list[str] = []
    for source in sorted(TOOLS.rglob("*.py")):
        seen: dict[str, int] = {}
        for node in ast.parse(source.read_text(encoding="utf-8"), str(source)).body:
            if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                if node.name in seen:
                    problems.append(f"{source.name}:{node.lineno}: {node.name} redefines line {seen[node.name]}")
                seen[node.name] = node.lineno
    return problems


def main() -> int:
    duplicates = duplicate_definitions()
    for problem in duplicates:
        print(f"duplicate definition: {problem}", file=sys.stderr)
    suite = unittest.defaultTestLoader.discover(str(TESTS), pattern="test_*.py", top_level_dir=str(TESTS))
    discovered = suite.countTestCases()
    result = unittest.TextTestRunner(verbosity=1, buffer=True).run(suite)
    unpassed = len(result.failures) + len(result.errors) + len(result.skipped) + len(result.unexpectedSuccesses)
    passed = result.testsRun - unpassed
    print(f"discovered={discovered} run={result.testsRun} passed={passed}")
    if duplicates or discovered == 0 or result.testsRun != discovered or passed != discovered:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
