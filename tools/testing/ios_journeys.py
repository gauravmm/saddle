"""Run Saddle's shared journeys on a disposable iOS Simulator via XCUITest."""

import argparse
import json
from pathlib import Path
import time
from typing import Any

from ios_driver import IOSDriver
from xr_journey_report import confined, output_root, validate_flows, write_confined

APP = Path("artifacts/ios/journeys.app")
OUTPUT = Path("artifacts/journeys-ios")
FLOWS = Path(__file__).with_name("xr-journeys.json")


def ios_flows() -> list[dict[str, Any]]:
    """Keep identical step numbers on both platforms. Only Android has a persistent notification and tilt control."""
    flows = validate_flows(json.loads(FLOWS.read_text(encoding="utf-8")))
    shared = [flow for flow in flows if flow["id"] not in ("xr", "notification")]
    for flow in shared:
        if flow["id"] == "settings":
            flow["goal"] = "Browse settings on iOS and check notification preferences."
        for i, step in enumerate(flow["steps"], 1):
            step["image"] = f"{flow['id']}-{i:02}.png"
            step["description"] = step["description"].replace("Android keyboard", "iOS keyboard")
    return shared


def hold(driver: IOSDriver, label: str, hide: tuple[int, int] | None) -> None:
    # XCUI can expose only the app root after the launcher sheet closes.
    # Use geometry from this simulator's real terminal in that one case.
    if hide and label == "Hide keyboard" and [c["label"] for c in driver.controls()] == ["Saddle"]:
        driver.call("hold", *hide, 0.8)
        driver.expect("Back to Spaces")
    else:
        driver.call("hold", *driver.expect(label).center, 0.8)


def perform(driver: IOSDriver, step: dict[str, Any], hide: tuple[int, int] | None = None) -> None:
    if "start" in step:
        driver.expect(step["start"])
    if step.get("scrollNavigationEnd"):
        driver.swipe_left("spaces-navigation")
    if step.get("scrollToStart"):
        driver.scroll_to_start()
    if step.get("scrollToEnd"):
        driver.scroll_to_end()
    if "swipeLeft" in step:
        driver.swipe_left(step["swipeLeft"])
    elif "longPress" in step:
        hold(driver, step["longPress"], hide)
    elif "tap" in step:
        driver.tap(step["tap"])
    elif "type" in step:
        driver.expect("ios-keyboard")
        driver.call("keys", step["type"])
    elif "field" in step:
        # XCUITest typeText can outrun the results list while it rerenders.
        # Use actual key taps for single words on the visible alphabetic layout.
        text = step["text"]
        if text.isascii() and text.isalpha() and text.islower():
            driver.tap(step["field"])
            driver.expect("ios-keyboard")
            driver.call("keys", text)
        else:
            driver.fill(step["field"], text)
        driver.expect(text)
    # Allow iOS scroll indicators and the home indicator to fade after each gesture.
    time.sleep(max(2000, step.get("settle", 0)) / 1000)
    if "expect" in step:
        driver.expect(step["expect"])


def record(driver: IOSDriver, flow: dict[str, Any], output: Path) -> None:
    steps = flow["steps"]
    hide = None
    if any(step.get("longPress") == "Hide keyboard" for step in steps):
        driver.launch(["-SaddleJourney", "terminal"])
        hide = driver.expect("terminal-mode-hidden").center
    driver.launch(["-SaddleJourney", flow["id"]])
    if len(steps) > 1 and not any(key in steps[0] for key in ("tap", "longPress", "start", "field")):
        driver.expect(steps[1].get("tap") or steps[1].get("longPress") or steps[1]["field"])
    for step in steps:
        print(f"Recording iOS {step['image']} · {step['action']}", flush=True)
        perform(driver, step, hide)
        if flow["id"] == "terminal" and step is steps[0]:
            driver.expect("Terminal input")
        visible = driver.controls()
        # Fresh simulators show a one-time QuickPath tutorial above the keyboard.
        if any(control["id"] == "UIContinuousPathIntroductionView" for control in visible):
            driver.tap("Continue")
            visible = driver.controls()
        png = driver.screenshot()
        if not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError(f"Expected a PNG screenshot for {step['image']}")
        controls = json.dumps({"visible": visible}).encode()
        write_confined(output, step["image"], ".png", png)
        write_confined(output, Path(step["image"]).with_suffix(".ui.json").name, ".json", controls)


def main() -> None:
    flows = ios_flows()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--flow", action="append", choices=[f["id"] for f in flows])
    parser.add_argument("--app-hash", required=True)
    args = parser.parse_args()
    if not APP.is_dir() or Path(f"{APP}.inputs").read_text().strip() != args.app_hash:
        parser.error("Build the current iOS fixture first with tools/builds/build-ios.sh --journeys")
    selected = [flow for flow in flows if not args.flow or flow["id"] in args.flow]
    output = output_root(OUTPUT)
    for flow in selected:
        for step in flow["steps"]:
            confined(output, step["image"], ".png")
            confined(output, Path(step["image"]).with_suffix(".ui.json").name, ".json")
    output.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []
    with IOSDriver("io.github.gauravmm.saddle.journeys", APP.resolve(), journeys=True) as driver:
        for flow in selected:
            try:
                record(driver, flow, output)
            except (AssertionError, StopIteration) as error:
                failure = f"{flow['id']}: {error}"
                print(failure, flush=True)
                failures.append(failure)
                write_confined(output, f"failed-{flow['id']}.png", ".png", driver.screenshot())
    if failures:
        raise SystemExit("Failed iOS journeys\n" + "\n".join(failures))


if __name__ == "__main__":
    main()
