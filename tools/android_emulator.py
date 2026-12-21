"""Shared emulator-only ADB transport for Android tooling."""

from pathlib import Path, PureWindowsPath
import subprocess
import sys


class EmulatorError(Exception):
    pass


def adb_path(path, direction):
    try:
        return subprocess.check_output(
            ["wslpath", direction, str(path)], text=True, stderr=subprocess.DEVNULL, timeout=10
        ).strip()
    except (OSError, subprocess.SubprocessError):
        raise EmulatorError("Could not convert a Windows/WSL path with wslpath.") from None


class Device:
    def __init__(self, adb, serial, port=None):
        self.windows_adb = sys.platform.startswith("linux") and adb.lower().endswith(".exe")
        if self.windows_adb and PureWindowsPath(adb).drive:
            adb = adb_path(adb, "-u")
        executable = str(Path(adb).expanduser().resolve()) if "/" in adb else adb
        server_port = ["-P", str(port)] if port is not None else []
        self.command = [executable, *server_port, "-s", serial]

    def run(self, *args, timeout=30):
        try:
            result = subprocess.run(
                [*self.command, *args], capture_output=True, text=True,
                errors="replace", timeout=timeout, check=True,
            )
        except (OSError, subprocess.SubprocessError):
            raise EmulatorError(f"ADB {args[0]} failed or timed out.") from None
        return result.stdout

    def verify_emulator(self):
        if self.run("get-state").strip() != "device":
            raise EmulatorError("The selected emulator is unavailable.")
        hardware = self.run("shell", "getprop", "ro.kernel.qemu").strip()
        if hardware != "1" and self.run("shell", "getprop", "ro.boot.qemu").strip() != "1":
            raise EmulatorError("The selected Android target did not identify itself as an emulator.")
        abis = self.run("shell", "getprop", "ro.product.cpu.abilist").strip().split(",")
        if "arm64-v8a" not in abis:
            raise EmulatorError("The emulator must support arm64-v8a.")

    def install(self, apk):
        if self.windows_adb and PureWindowsPath(apk).drive:
            apk = adb_path(apk, "-u")
        path = Path(apk).expanduser().resolve()
        if not path.is_file():
            raise EmulatorError("An APK path does not point to a file.")
        argument = adb_path(path, "-w") if self.windows_adb else str(path)
        if "Success" not in self.run("install", "-r", "-t", argument, timeout=180).splitlines():
            raise EmulatorError("ADB did not confirm APK installation.")
