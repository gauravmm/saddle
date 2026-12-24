"""Shared fakes for the Android QA tool tests. Nothing here may reach a real adb."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from types import ModuleType
from typing import Any

TOOLS = Path(__file__).resolve().parent.parent / "testing"
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + (1).to_bytes(4, "big") + (2).to_bytes(4, "big") + b"rest"


def load_script(file_name: str) -> ModuleType:
    """Import a hyphenated script from tools/testing/ without executing its __main__ block."""
    name = file_name.removesuffix(".py").replace("-", "_")
    spec = importlib.util.spec_from_file_location(name, TOOLS / file_name)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def instrumentation(test_class: str, method: str, final_code: str = "0") -> str:
    """Raw `am instrument -r` output for one test with the given final status code."""
    status = (
        f"INSTRUMENTATION_STATUS: class={test_class}\n"
        "INSTRUMENTATION_STATUS: current=1\n"
        "INSTRUMENTATION_STATUS: id=AndroidJUnitRunner\n"
        "INSTRUMENTATION_STATUS: numtests=1\n"
        "INSTRUMENTATION_STATUS: stream=\n"
        f"INSTRUMENTATION_STATUS: test={method}\n"
    )
    return (
        f"{status}INSTRUMENTATION_STATUS_CODE: 1\n"
        f"{status}INSTRUMENTATION_STATUS_CODE: {final_code}\n"
        "INSTRUMENTATION_RESULT: stream=\n\nTime: 1.0\n\nOK (1 test)\n\n\nINSTRUMENTATION_CODE: -1\n"
    )


class FakeAdb:
    """Stands in for subprocess.run inside android_emulator and records every argv."""

    def __init__(self, props: dict[str, str] | None = None, instrument: str = "", frame: bytes = PNG) -> None:
        self.calls: list[list[str]] = []
        self.props = {"ro.kernel.qemu": "1", "ro.product.cpu.abi": "arm64-v8a", "ro.build.version.sdk": "34"}
        self.props.update(props or {})
        self.instrument = instrument
        self.frame = frame

    def __call__(self, argv: list[str], **kwargs: Any) -> subprocess.CompletedProcess[Any]:
        self.calls.append(argv)
        args = argv[argv.index("-s") + 2 :]
        text = kwargs.get("text", False)
        if args[0] == "get-state":
            out: Any = "device\n"
        elif args[:2] == ["shell", "getprop"]:
            out = self.props.get(args[2], "") + "\n"
        elif args[:3] == ["shell", "am", "instrument"]:
            out = self.instrument
        elif args[0] == "exec-out":
            out = b'{"visible":[]}' if args[-1].endswith(".ui.json") else self.frame
        elif args[0] == "install":
            out = "Success\n"
        else:
            out = ""
        if text and isinstance(out, bytes):
            out = out.decode()
        return subprocess.CompletedProcess(argv, 0, out, "")

    def commands(self, *prefix: str) -> list[list[str]]:
        return [call for call in self.calls if call[call.index("-s") + 2 :][: len(prefix)] == list(prefix)]


def collapse_frames(output: Path, shift: int = 0) -> None:
    for step in (1, 2, 3, 4):
        y = 50 if step == 1 else 50 + shift
        controls = [
            {"id": "", "label": "New session or add pane on Cherusci", "bounds": [0, 0, 300, 48]},
            {"id": "", "label": "whip-xr on Cherusci, 2 windows", "bounds": [0, y, 240, y + 48]},
        ]
        if step in (1, 3):
            controls.append({"id": "", "label": "Open Check keyboard & XR viewport terminal on Cherusci, Blocked"})
        (output / f"main-0{step}.ui.json").write_text(json.dumps({"visible": controls}))
