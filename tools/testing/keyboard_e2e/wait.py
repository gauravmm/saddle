"""Condition polling."""

from collections.abc import Callable
import time

POLL = 0.1


def wait_until(
    what: str,
    condition: Callable[[], object],
    timeout: float,
    detail: Callable[[], str] | None = None,
) -> None:
    deadline = time.monotonic() + timeout
    while True:
        if condition():
            return
        if time.monotonic() >= deadline:
            suffix = f" ({detail()})" if detail else ""
            raise AssertionError(f"timed out after {timeout:g}s waiting until {what}{suffix}")
        time.sleep(POLL)
