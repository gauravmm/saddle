#!/usr/bin/env python3
"""Run one or both mobile suites on maintainer hardware. Build Android locally and iOS on a selected Mac."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import re
import subprocess
import sys

from keyboard_e2e.journeys import export

ROOT = Path(__file__).resolve().parents[2]
RECORDER = ("python3", "tools/testing/record-android-journeys.py")


def run(*args: str) -> bool:
    print("+", *args, flush=True)
    return subprocess.run(args, cwd=ROOT, check=False).returncode == 0


def run_e2e(workers: ThreadPoolExecutor, build: bool, platform: str = "both") -> dict[str, bool]:
    android_ready, ios_ready = platform != "ios", platform != "android"
    if build:
        android = workers.submit(run, "tools/builds/build-android-e2e.sh") if android_ready else None
        ios = workers.submit(run, "bash", "tools/builds/build-ios.sh", "--e2e") if ios_ready else None
        android_ready = android is not None and android.result()
        ios_ready = ios is not None and ios.result()
    # Fervir shares the Docker VM between both SSH fixtures. Its lifecycle
    # belongs to the emulator script whenever the two suites run together.
    results: dict[str, bool] = {}
    try:
        started = android_ready and run("tools/testing/e2e-emulator.sh", "start")
        android_run = workers.submit(run, "python3", "tools/testing/run-keyboard-e2e.py") if started else None
        if platform != "android":
            results["iOS E2E"] = ios_ready and run("python3", "tools/testing/run-ios-e2e.py")
        if platform != "ios":
            results["Android E2E"] = android_run is not None and android_run.result()
    finally:
        if android_ready:
            results["Android cleanup"] = run("tools/testing/e2e-emulator.sh", "stop")
    return results


def journeys(build: bool, ios: bool) -> bool:
    if build:
        command = (
            ("bash", "tools/builds/build-ios.sh", "--journeys") if ios else ("tools/builds/build-android-journeys.sh",)
        )
        if not run(*command):
            return False
    if ios:
        return run(*RECORDER, "--ios")
    # Both Android displays use the same APK and disposable emulator slot.
    return run(*RECORDER) and run(*RECORDER, "--android-unfolded")


def main() -> int:
    export()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", help="SSH host for both simulators, overridden per platform by environment variables")
    parser.add_argument("--no-build", action="store_true", help="Reuse previously built apps")
    parser.add_argument("--suite", choices=["all", "e2e", "journeys"], default="all")
    parser.add_argument("--platform", choices=["android", "ios", "both"], default="both")
    args = parser.parse_args()
    hosts = {"android": "SADDLE_E2E_HOST", "ios": "SADDLE_IOS_HOST"}
    platforms = list(hosts) if args.platform == "both" else [args.platform]
    for platform in platforms:
        name = hosts[platform]
        host = os.getenv(name) or args.host
        if not host or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9@_.-]*", host):
            parser.error(f"Supply a Mac SSH alias with --host or {name}")
        os.environ[name] = host
    if "android" in platforms:
        os.environ["SADDLE_ANDROID_ABI"] = "arm64-v8a"
    build = not args.no_build
    results: dict[str, bool] = {}
    captures = {}
    with ThreadPoolExecutor(max_workers=2) as workers:
        if args.suite != "e2e":
            captures = {p: workers.submit(journeys, build, p == "ios") for p in platforms}
            for platform, capture in captures.items():
                label = "iOS" if platform == "ios" else "Android"
                results[f"{label} capture"] = capture.result()
                if results[f"{label} capture"]:
                    flags = ["--ios"] if platform == "ios" else []
                    results[f"{label} comparison"] = run(*RECORDER, *flags, "--report-only", "--compare")
                    if platform == "android":
                        results["Android unfolded comparison"] = run(
                            *RECORDER, "--android-unfolded", "--report-only", "--compare"
                        )
        if args.suite != "journeys":
            results.update(run_e2e(workers, build, args.platform))
    if "Android E2E" in results:
        results["Android E2E coverage"] = run("npm", "run", "check:e2e-coverage")
    # Show differences, but never mix an incomplete capture with an old recording.
    if captures and all(job.result() for job in captures.values()):
        flags = ["--include-coverage"] if results.get("Android E2E") else []
        results["Storybook"] = run("npm", "run", "build:storybook", "--", "--platform", args.platform, *flags)
        if results["Storybook"]:
            results["Storybook checks"] = run("npm", "run", "test:storybook")
    for name, passed in results.items():
        print(name, "passed" if passed else "FAILED")
    return 0 if all(results.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
