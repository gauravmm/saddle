"""Containerised SSH server that records what the terminal sends."""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
from types import TracebackType
from typing import Any

from .wait import wait_until

IMAGE = "saddle-keyboard-e2e:local"
CONTEXT = Path(__file__).with_name("container")
USERNAME = "saddle"
TERMINALS = ("t1", "t2")


SETTLE = 1.0  # long enough for a late correction to arrive


class BackendError(Exception):
    pass


def docker(*args: str, timeout: int = 60, secret: str | None = None) -> str:
    """Run docker. A secret goes through the environment so it never appears in a process list."""
    environment = None
    if secret is not None:
        environment = {**os.environ, "SADDLE_E2E_PASSWORD": secret}
    try:
        return subprocess.run(
            ["docker", *args], capture_output=True, text=True, timeout=timeout, check=True, env=environment
        ).stdout
    except subprocess.CalledProcessError as error:
        raise BackendError(f"docker {args[0]} failed: {error.stderr.strip()[-2000:]}") from None
    except (OSError, subprocess.SubprocessError) as error:
        raise BackendError(f"docker {args[0]} failed: {error}") from None


def build_image() -> None:
    docker("build", "--quiet", "--tag", IMAGE, str(CONTEXT), timeout=600)


@dataclass(frozen=True)
class Mark:
    """A position in the recording; assertions read only what arrived after it."""

    line: int


class Backend:
    """One disposable container, published on loopback only."""

    def __init__(self) -> None:
        self.password = secrets.token_hex(12)
        self.container = ""
        self.port = 0
        self.sessions: dict[str, int] = {}
        self.trace: list[str] = []

    def __enter__(self) -> "Backend":
        self.container = docker(
            "run",
            "--detach",
            "--rm",
            "--label",
            "saddle.keyboard-e2e=1",
            "--publish",
            "127.0.0.1::2222",
            "--env",
            "SADDLE_E2E_PASSWORD",
            IMAGE,
            secret=self.password,
        ).strip()
        try:
            self.port = int(docker("port", self.container, "2222/tcp").splitlines()[0].rpartition(":")[2])
            wait_until("sshd is listening", lambda: "Server listening" in self.logs(), 20)
            for name in TERMINALS:
                self._start_terminal(name)
        except BaseException:
            self.close()
            raise
        return self

    def __exit__(
        self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None
    ) -> None:
        self.close()

    def _start_terminal(self, name: str) -> None:
        """Start one Herdr terminal running the recorder and learn which recording is its own."""
        docker(
            *("exec", "--user", USERNAME, "--workdir", f"/home/{USERNAME}", "--env", f"HOME=/home/{USERNAME}"),
            *(self.container, "hc", "run", "--bg", "recorder"),
        )
        count = len(self.sessions) + 1
        wait_until(f"terminal {name} is recording", lambda: len(self._opened()) == count, 20)
        self.sessions[name] = self._opened()[-1]

    def _opened(self) -> list[int]:
        return [event["session"] for event in self.events() if event["event"] == "open"]

    def close(self) -> None:
        if self.container:
            docker("rm", "--force", self.container)
            self.container = ""

    def logs(self) -> str:
        result = subprocess.run(
            ["docker", "logs", self.container], capture_output=True, text=True, timeout=30, check=False
        )
        return result.stdout + result.stderr

    def events(self) -> list[dict[str, Any]]:
        text = docker("exec", self.container, "sh", "-c", "cat /record/input.jsonl 2>/dev/null || true")
        return [json.loads(line) for line in text.splitlines()]

    def set_bracketed_paste(self, terminal: str, on: bool) -> None:
        """Switch the mode as a program would: with output from the recorder's own terminal."""
        sequence, output = f"\\033[?2004{'h' if on else 'l'}", f"/proc/{self.sessions[terminal]}/fd/1"
        docker("exec", "--user", USERNAME, self.container, "sh", "-c", f"printf '{sequence}' > {output}")
        time.sleep(SETTLE)  # nothing on screen tells when the app has it

    def expect_background(self, terminal: str, dark: bool) -> None:
        """Ask through the live PTY until the viewer's new OSC 11 color reaches the program."""
        output = f"/proc/{self.sessions[terminal]}/fd/1"
        mark = self.mark()
        reply = re.compile(rb"\x1b\]11;rgb:([0-9a-fA-F]{2,4})/([0-9a-fA-F]{2,4})/([0-9a-fA-F]{2,4})(?:\x07|\x1b\\)")

        def updated() -> bool:
            docker("exec", "--user", USERNAME, self.container, "sh", "-c", rf"printf '\033]11;?\007' > {output}")
            time.sleep(0.25)
            colors = reply.findall(self.received(terminal, mark))
            return bool(colors) and all((int(c[:2], 16) < 128) == dark for c in colors[-1])

        mode = "dark" if dark else "light"
        wait_until(f"OSC 11 reports a {mode} background", updated, 10, lambda: repr(self.received(terminal, mark)))
        self.trace.append(f"verified:background:{mode}")

    def mark(self) -> Mark:
        return Mark(len(self.events()))

    def received(self, terminal: str, since: Mark) -> bytes:
        session = self.sessions[terminal]
        return b"".join(
            bytes.fromhex(event["hex"])
            for event in self.events()[since.line :]
            if event["event"] == "input" and event["session"] == session
        )

    def expect(self, terminal: str, since: Mark, expected: bytes, settle: bool = False) -> None:
        """The terminal receives exactly these bytes. With `settle`, nothing follows them either."""
        wait_until(
            f"{terminal} receives {expected!r}",
            lambda: len(self.received(terminal, since)) >= len(expected),
            15,
            lambda: f"received {self.received(terminal, since)!r}",
        )
        if settle:
            time.sleep(SETTLE)
        actual = self.received(terminal, since)
        if actual != expected:
            raise AssertionError(f"{terminal} received {actual!r}, expected exactly {expected!r}")
        self.trace.append(f"verified:bytes:{terminal}")

    def expect_stopped(self, *terminals: str) -> None:
        """A killed recorder may never write a close event. Check its actual PID in the test container."""
        expected = {str(self.sessions[name]) for name in terminals}

        def stopped() -> bool:
            pids = docker("exec", self.container, "ls", "-1", "/proc").splitlines()
            return expected.isdisjoint(pids)

        wait_until(f"recorders {terminals} stopped", stopped, 15)
