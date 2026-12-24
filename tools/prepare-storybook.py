"""Stage only named simulator frames, visible controls and aggregate E2E counts for Storybook."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
from typing import Any

from ios_journeys import FLOWS, ios_flows
from xr_journey_report import REVIEW_CAPTURE, output_root, read_confined, validate_flows, write_report

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts"
GENERATED = ROOT / "storybook" / "generated"


def capture(platform: str, flows: list[dict[str, Any]]) -> bool:
    source = output_root(ARTIFACTS / ("journeys" if platform == "android" else "journeys-ios"))
    target = GENERATED / "public" / platform
    target.mkdir(parents=True)
    digest = sha256()
    for flow in flows:
        for index, step in enumerate(flow["steps"], 1):
            stem = f"{flow['id']}-{index:02}"
            name = f"{stem}.png"
            data = read_confined(source, name, ".png")
            digest.update(name.encode())
            digest.update(data)
            (target / name).write_bytes(data)
            step["image"] = name
            controls = json.loads(read_confined(source, f"{stem}.ui.json", ".json"))["visible"]
            step["controls"] = [{"id": c["id"], "label": c["label"]} for c in controls]
    if platform == "android" and digest.hexdigest() == REVIEW_CAPTURE:
        # Regenerate the review with its own evidence links. Never copy arbitrary artifact HTML.
        write_report(target, flows)
        return True
    return False


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--platform", choices=["both", "android", "ios"], default="both")
    parser.add_argument("--include-coverage", action="store_true")
    args = parser.parse_args()
    if GENERATED.exists():
        shutil.rmtree(GENERATED)
    platforms: dict[str, list[dict[str, Any]]] = {}
    if args.platform != "ios":
        platforms["android"] = validate_flows(json.loads(FLOWS.read_text(encoding="utf-8")))
    if args.platform != "android":
        platforms["ios"] = ios_flows()
    stories: dict[str, dict[str, Any]] = {}
    review = False
    for platform, flows in platforms.items():
        review |= capture(platform, flows)
        for flow in flows:
            stories.setdefault(flow["id"], {})[platform] = flow
    coverage = ARTIFACTS / "coverage/e2e/report.json"
    summary = None
    if args.include_coverage and "android" in platforms:
        summary = "Android E2E coverage unavailable"
        report: dict[str, Any] = json.loads(coverage.read_bytes()) if coverage.is_file() else {}
        if report and "unmeasured" not in report:
            required = int(report["required"])
            summary = (
                f"Android E2E · {required - len(report['missing'])}/{required} required flows covered · "
                f"{len(report['missingScreens'])} unobserved screens"
            )
    lines = [
        'import { Journey, checkJourney } from "../Journey.jsx";',
        'export default { title: "Journeys", component: Journey, play: checkJourney };',
    ]
    for index, frames in enumerate(stories.values(), 1):
        first = next(iter(frames.values()))
        label = first.get("nav", first["title"])
        story = {"name": f"{index:02}  {label}", "args": {"frames": frames, "review": review, "coverage": summary}}
        lines.append(f"export const Flow{index} = {json.dumps(story)};")
    (GENERATED / "Native.stories.jsx").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
