#!/usr/bin/python3 -I
"""Login shell that records exactly the bytes an interactive terminal receives.

`-c COMMAND` runs in bash, because the app probes the host over exec channels.
Every interactive session appends JSON lines to /record/input.jsonl: an "open"
line, then one line per read with the raw bytes in hex.
"""

import json
import os
import sys
import termios
import time
import tty

RECORD = "/record/input.jsonl"


def append(event: dict[str, object]) -> None:
    line = json.dumps({"time": time.time(), "session": os.getpid(), **event}) + "\n"
    fd = os.open(RECORD, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
    try:
        os.write(fd, line.encode())
    finally:
        os.close(fd)


def echo(data: bytes) -> bytes:
    """Make input visible on screen without letting it control the terminal."""
    out = bytearray()
    for byte in data:
        if byte == 0x0D:
            out += b"\r\n$ "
        elif byte in (0x7F, 0x08):
            out += b"\b \b"
        elif byte < 0x20:
            out += b"^" + bytes([byte + 0x40])
        else:
            out.append(byte)
    return bytes(out)


def main() -> int:
    if len(sys.argv) > 2 and sys.argv[1] == "-c":
        os.execv("/bin/bash", ["bash", "-c", sys.argv[2]])  # noqa: S606
    if not sys.stdin.isatty():
        os.execv("/bin/bash", ["bash"])  # noqa: S606
    if os.path.exists("/record/bash"):
        # Keep the PID so the test can check that the shell itself exited.
        append({"event": "bash", "program": os.path.basename(sys.argv[0])})
        os.execv("/bin/bash", ["bash", "--norc", "-i"])  # noqa: S606
    saved = termios.tcgetattr(0)
    tty.setraw(0)
    # Bracketed paste on, as readline has it.
    os.write(1, b"\x1b[?2004hSADDLE-E2E-READY\r\n$ ")
    append({"event": "open", "cwd": os.getcwd(), "program": os.path.basename(sys.argv[0])})
    try:
        while data := os.read(0, 65536):
            append({"event": "input", "hex": data.hex()})
            os.write(1, echo(data))
    except OSError:
        pass
    finally:
        append({"event": "close"})
        try:
            termios.tcsetattr(0, termios.TCSADRAIN, saved)
        except termios.error:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
