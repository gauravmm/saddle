"""Shared emulator-only ADB transport for Android tooling."""

from pathlib import Path, PureWindowsPath
import re
import subprocess
import sys

EMULATOR_SERIAL = re.compile(r"emulator-[0-9]+")
SUPPORTED_ABIS = ("arm64-v8a", "x86_64")


class EmulatorError(Exception):
    pass


def adb_path(path: str | Path, direction: str) -> str:
    try:
        return subprocess.check_output(
            ["wslpath", direction, str(path)], text=True, stderr=subprocess.DEVNULL, timeout=10
        ).strip()
    except (OSError, subprocess.SubprocessError):
        raise EmulatorError("Could not convert a Windows/WSL path with wslpath.") from None


class Device:
    def __init__(self, adb: str, serial: str, port: int | None = None) -> None:
        if not EMULATOR_SERIAL.fullmatch(serial):
            raise EmulatorError("Only emulator-NNNN serials may be targeted.")
        self.windows_adb = sys.platform.startswith("linux") and adb.lower().endswith(".exe")
        if self.windows_adb and PureWindowsPath(adb).drive:
            adb = adb_path(adb, "-u")
        executable = str(Path(adb).expanduser().resolve()) if "/" in adb else adb
        server_port = ["-P", str(port)] if port is not None else []
        self.command = [executable, *server_port, "-s", serial]

    def run(self, *args: str, timeout: int = 30) -> str:
        try:
            result = subprocess.run(
                [*self.command, *args],
                capture_output=True,
                text=True,
                errors="replace",
                timeout=timeout,
                check=True,
            )
        except (OSError, subprocess.SubprocessError):
            raise EmulatorError(f"ADB {args[0]} failed or timed out.") from None
        return result.stdout

    def read(self, *args: str, timeout: int = 30) -> bytes:
        try:
            result = subprocess.run([*self.command, *args], capture_output=True, timeout=timeout, check=True)
        except (OSError, subprocess.SubprocessError):
            raise EmulatorError(f"ADB {args[0]} failed or timed out.") from None
        return result.stdout

    def verify_emulator(self) -> None:
        if self.run("get-state").strip() != "device":
            raise EmulatorError("The selected emulator is unavailable.")
        hardware = self.run("shell", "getprop", "ro.kernel.qemu").strip()
        if hardware != "1" and self.run("shell", "getprop", "ro.boot.qemu").strip() != "1":
            raise EmulatorError("The selected Android target did not identify itself as an emulator.")
        abi = self.run("shell", "getprop", "ro.product.cpu.abi").strip()
        if abi not in SUPPORTED_ABIS:
            raise EmulatorError(f"The emulator's primary ABI must be one of {', '.join(SUPPORTED_ABIS)}.")

    def install(self, apk: str) -> None:
        if self.windows_adb and PureWindowsPath(apk).drive:
            apk = adb_path(apk, "-u")
        path = Path(apk).expanduser().resolve()
        if not path.is_file():
            raise EmulatorError("An APK path does not point to a file.")
        argument = adb_path(path, "-w") if self.windows_adb else str(path)
        if "Success" not in self.run("install", "-r", "-t", argument, timeout=180).splitlines():
            raise EmulatorError("ADB did not confirm APK installation.")


STATUS = "INSTRUMENTATION_STATUS: "
STATUS_CODE = re.compile(r"INSTRUMENTATION_STATUS_CODE: (-?[0-9]+)")
RESULT_CODE = re.compile(r"INSTRUMENTATION_CODE: (-?[0-9]+)")


def require_single_pass(output: str, test_class: str, method: str) -> None:
    """Accept `am instrument -r` output only if exactly test_class#method started and passed."""
    blocks: list[tuple[dict[str, str], str]] = []
    fields: dict[str, str] = {}
    codes: list[str] = []
    ok_after_last_status = False
    cause = ""
    for raw in output.splitlines():
        line = raw.rstrip()
        if line.startswith(STATUS):
            key, _, value = line[len(STATUS) :].partition("=")
            fields[key] = value
            if key == "stack" and not cause:
                cause = value
        elif match := STATUS_CODE.fullmatch(line):
            blocks.append((fields, match.group(1)))
            fields = {}
            ok_after_last_status = False
        elif match := RESULT_CODE.fullmatch(line):
            codes.append(match.group(1))
        elif line.startswith("INSTRUMENTATION_RESULT: shortMsg="):
            cause = cause or line.partition("=")[2]
        elif line.startswith(("INSTRUMENTATION_FAILED", "INSTRUMENTATION_ABORTED")):
            cause = cause or line
            codes.append("failed")
        elif line == "OK (1 test)":
            ok_after_last_status = True
    identities = [(block.get("class"), block.get("test")) for block, _ in blocks]
    if (
        [code for _, code in blocks] != ["1", "0"]
        or identities != [(test_class, method)] * 2
        or codes != ["-1"]
        or not ok_after_last_status
    ):
        statuses = [code for _, code in blocks]
        raise EmulatorError(
            f"{test_class}#{method} did not report exactly one passing test. {cause or f'status codes {statuses}'}"
        )
