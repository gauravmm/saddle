"""Render a portable storyboard from Android and iOS journey runs using only the standard library."""

from base64 import b64encode
from hashlib import sha256
from html import escape
import json
import os
from pathlib import Path
import re
from struct import unpack
from typing import Any, cast

FLOW_ID = re.compile(r"[a-z0-9-]+")
FLOW_TEXT = ("title", "goal")
STEP_TEXT = ("action", "description")
# The review cites pixels in a specific recording. Never attach it to different or partial frames.
REVIEW_CAPTURE = "654060586d03c50fc5cf333bb528fdc78e5eefc66e3d79cb816fe023d773f3bb"


def validate_flows(flows: object) -> list[dict[str, Any]]:
    """Reject journey definitions whose IDs could reach ADB or a file name unsanitised."""
    if not isinstance(flows, list) or not flows:
        raise ValueError("Journeys must be a non-empty list")
    seen: set[str] = set()
    for item in cast(list[object], flows):
        if not isinstance(item, dict):
            raise ValueError("Each journey must be an object")
        flow = cast(dict[str, object], item)
        flow_id = flow.get("id")
        if not isinstance(flow_id, str) or not FLOW_ID.fullmatch(flow_id):
            raise ValueError(f"Journey ID {flow_id!r} must match [a-z0-9-]+")
        if flow_id in seen:
            raise ValueError(f"Journey ID {flow_id!r} is duplicated")
        seen.add(flow_id)
        if not all(isinstance(flow.get(key), str) for key in FLOW_TEXT) or not isinstance(flow.get("nav", ""), str):
            raise ValueError(f"Journey {flow_id} needs text title, goal and nav")
        steps = flow.get("steps")
        if not isinstance(steps, list) or not steps:
            raise ValueError(f"Journey {flow_id} needs steps")
        for step in cast(list[object], steps):
            if not isinstance(step, dict) or not all(
                isinstance(cast(dict[str, object], step).get(key), str) for key in STEP_TEXT
            ):
                raise ValueError(f"Journey {flow_id} has a step without text action and description")
    return cast(list[dict[str, Any]], flows)


def output_root(output_dir: Path) -> Path:
    """Resolve the chosen output directory, refusing a symlink or a non-directory."""
    if Path(output_dir).is_symlink():
        raise ValueError("The report directory must not be a symlink")
    root = Path(output_dir).resolve()
    if root.exists() and not root.is_dir():
        raise ValueError("The report directory is not a directory")
    return root


def confined(root: Path, name: str, suffix: str) -> Path:
    """Return root/name if name is one plain file name inside root and not a symlink."""
    if (
        not name
        or Path(name).is_absolute()
        or "/" in name
        or "\\" in name
        or name in (".", "..")
        or Path(name).suffix.lower() != suffix
    ):
        raise ValueError(f"Expected a plain {suffix} file name inside the report directory")
    path = root / name
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ValueError(f"{name} in the report directory must be a regular file, not a symlink")
    return path


def write_confined(root: Path, name: str, suffix: str, data: bytes) -> None:
    path = confined(root, name, suffix)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o644)
    with os.fdopen(descriptor, "wb") as file:
        file.write(data)


def read_confined(root: Path, name: str, suffix: str) -> bytes:
    path = confined(root, name, suffix)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as file:
        return file.read()


def control_list(root: Path, image: str) -> str:
    name = image.removesuffix(".png") + ".ui.json"
    if not confined(root, name, ".json").exists():
        return ""  # Older recordings have screenshots only.
    controls = json.loads(read_confined(root, name, ".json"))["visible"]
    rows = "".join(f"<div>{escape(item['label'])} <code>{escape(item['id'])}</code></div>" for item in controls)
    return f"<details><summary>Visible controls ({len(controls)})</summary>{rows}</details>"


def platform_report(output_dir: Path, flows: list[dict[str, Any]], platform: str) -> str:
    """Write index.html with the ordered steps and their full-resolution PNGs embedded."""
    validate_flows(flows)
    root = output_root(output_dir)
    if platform not in ("android", "ios", "ios-like"):
        raise ValueError("Invalid gallery platform")
    prefix = "" if platform == "android" else f"{platform}-"
    device = "Android emulator" if platform == "android" else "iOS Simulator"
    links: list[str] = []
    sections: list[str] = []
    count = 0
    capture = sha256()
    for number, flow in enumerate(flows, 1):
        title = escape(flow["title"])
        label = escape(flow.get("nav", flow["title"]))
        links.append(f'<a href="#{prefix}story-{number}">{number:02} &nbsp; {label}</a>')
        cards: list[str] = []
        for index, step in enumerate(flow["steps"], 1):
            name = step["image"]
            png = read_confined(root, name, ".png")
            if not png.startswith(b"\x89PNG") or len(png) < 24:
                raise ValueError(f"{name} is not a PNG")
            width, height = unpack(">II", png[16:24])
            capture.update(name.encode())
            capture.update(png)
            tall = height > 2.35 * width
            image = b64encode(png).decode("ascii")
            action, description = escape(step["action"]), escape(step["description"])
            count += 1
            cards.append(f"""
              <li>
                <div class="caption">
                  <span class="number">{index}</span>
                  <div><h3>{action}</h3><p>{description}</p></div>
                </div>
                <button class="frame{" tall" if tall else ""}" data-name="{escape(name)}" aria-label="Enlarge step {index} of {title}">
                  <img loading="lazy" width="{width}" height="{height}" alt="{description}" src="data:image/png;base64,{image}">
                  <span aria-hidden="true">{"Full page ↓" if tall else "⤢"}</span>
                </button>
                {control_list(root, name)}
              </li>""")
        sections.append(f"""
          <section id="{prefix}story-{number}" data-id="{escape(flow["id"])}">
            <small>Story {number:02} &nbsp; / &nbsp; {len(cards)} {"step" if len(cards) == 1 else "steps"}</small>
            <h2>{title}</h2><p>{escape(flow["goal"])}</p>
            <ol>{"".join(cards)}</ol>
          </section>""")
    review = ""
    if platform == "android" and capture.hexdigest() == REVIEW_CAPTURE:
        review = Path(__file__).with_name("xr-design-review.html").read_text(encoding="utf-8")
        links.insert(0, '<a href="#review">Design review</a>')
    return f"""
      <div id="{platform}" class="platform">
        <header>
          <small>{device}</small>
          <p>{len(flows)} stories · {count} screens · Simulated backend</p>
        </header>
        <nav aria-label="Jump to a story">{"".join(links)}</nav>
        <main>{review}{"".join(sections)}</main>
      </div>"""


def write_report(output_dir: Path, flows: list[dict[str, Any]], platform: str = "android") -> None:
    page = HEAD + platform_report(output_dir, flows, platform) + VIEWER
    write_confined(output_root(output_dir), "index.html", ".html", page.encode())


def write_combined(  # noqa: PLR0913 - two recordings with flows and optional review and design comparison
    android: Path,
    flows: list[dict[str, Any]],
    ios: Path,
    ios_flows: list[dict[str, Any]],
    *,
    require_review: bool = False,
    ios_like: Path | None = None,
) -> None:
    """Embed the recordings in one offline page with independent frame and review scopes."""
    roots = [output_root(path) for path in (android, ios, ios_like) if path is not None]
    if len(set(roots)) != len(roots):
        raise ValueError("Each platform requires its own recording directory")
    switch = """
    <div class="switch" role="group" aria-label="Platform">
      <button aria-controls="android" aria-pressed="true">Android</button>
      <button aria-controls="ios" aria-pressed="false">iOS</button>
    """
    if ios_like is not None:
        switch += '<button aria-controls="ios-like" aria-pressed="false">ios-like</button>'
    switch += "</div>"
    android_page = platform_report(android, flows, "android")
    if require_review and '<section id="review"' not in android_page:
        raise ValueError(
            "The Android capture does not match the reviewed frames. Check the recording and review first."
        )
    page = HEAD + switch + android_page + platform_report(ios, ios_flows, "ios")
    if ios_like is not None:
        page += platform_report(ios_like, ios_flows, "ios-like")
    page += VIEWER
    write_confined(output_root(android), "index.html", ".html", page.encode())


HEAD = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Saddle XR · User journeys</title>
<style>
*{box-sizing:border-box}
:root{--ink:#142544;--quiet:#50617a;--blue:#1456c3;--edge:#d6dfeb}
body{margin:auto;padding:0 4vw 6rem;max-width:1580px;background:#f4f7fb;
  color:var(--ink);font:16px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
.title{padding:2rem 0 .75rem}
header{padding:1rem 0 0}
.switch{display:flex;gap:.25rem;position:sticky;top:0;z-index:2;background:#f4f7fb;padding:.45rem 0}
.switch~.platform nav{top:3.45rem}
.switch~.platform :is(section,#findings article,#categories){scroll-margin-top:8.25rem}
.switch button{min-width:min(7rem,27vw);background:white}
.switch [aria-pressed=true]{background:var(--blue);color:white}
.platform[hidden]{display:none}
small{color:var(--blue);font-size:.74rem;font-weight:750;text-transform:uppercase;letter-spacing:.12em}
h1,h2,h3,p{margin:0}
h1,h2{letter-spacing:-.04em;line-height:1.12;margin:.32rem 0 .5rem}
h1{font-size:clamp(2.25rem,5vw,3.6rem)}
h2{font-size:clamp(1.65rem,3vw,2.3rem)}
h3{font-size:1.02rem;line-height:1.35}
p{color:var(--quiet);max-width:76ch}
nav{display:flex;gap:.55rem;position:sticky;top:0;z-index:1;padding:.9rem 0;
  overflow-x:auto;background:#f4f7fb;border-bottom:1px solid var(--edge)}
a,button{cursor:pointer;color:inherit;background:white;border:1px solid var(--edge);
  border-radius:.8rem;padding:.55rem 1rem;font:600 .9rem/1.45 system-ui,sans-serif}
a{white-space:nowrap;text-decoration:none}
a:hover,button:hover{border-color:var(--blue);color:var(--blue)}
:focus-visible{outline:3px solid var(--blue);outline-offset:-3px}
section{padding:2.35rem 0;scroll-margin-top:4.8rem}
section+section{border-top:1px solid var(--edge)}
ol{list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,285px),1fr));
  gap:1.2rem;padding:0;margin:1.65rem 0 0}
li{display:flex;flex-direction:column;gap:1.2rem;padding:1rem;max-width:435px;
  background:white;border:1px solid var(--edge);border-radius:1.2rem;box-shadow:0 3px 9px #14254406}
details{font-size:.85rem;overflow-wrap:anywhere}
summary{color:var(--blue);cursor:pointer;font-weight:600}
details div{padding:.4rem 0;border-bottom:1px solid var(--edge)}
.caption{display:flex;gap:.75rem}
.caption p{font-size:.93rem;margin-top:.35rem}
.number{flex:none;display:grid;place-items:center;width:1.8rem;height:1.8rem;border-radius:50%;
  background:#e4efff;color:var(--blue);font-weight:700;font-size:.9rem}
.frame{position:relative;cursor:zoom-in;margin-top:auto;background:#eaf0f7;
  display:grid;place-items:center;padding:.85rem;border-radius:.9rem}
.frame img{width:100%;height:auto;max-width:282px;border-radius:.6rem;box-shadow:0 4px 12px #14254418}
.frame span{position:absolute;bottom:.4rem;right:.4rem;background:white;color:var(--blue);
  border-radius:50%;font-size:1.15rem;width:1.8rem;box-shadow:0 2px 8px #14254425}
.frame.tall img{aspect-ratio:9/20;object-fit:cover;object-position:top}
.frame.tall span{width:auto;font-size:.8rem;padding:.24rem .6rem}
dialog{border:0;border-radius:1rem;padding:1rem;color:inherit;
  max-width:min(96vw,1000px);max-height:96dvh;background:#f4f7fb}
dialog::backdrop{background:#07182fd9}
.viewer{display:flex;align-items:center;gap:1.4rem}
.viewer img{display:block;max-width:60vw;max-height:88dvh;object-fit:contain;border-radius:.55rem}
.screen{max-height:88dvh;overflow:auto;overscroll-behavior:contain}
.screen.tall img{width:min(54vw,540px);max-height:none}
.download{display:inline-block;margin-top:1rem;font-size:.85rem}
aside{max-width:340px}
aside h3{margin:.85rem 0 .35rem;font-size:1.35rem}
.controls{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:1rem}
.controls button{padding:.55rem .8rem}
button:disabled{opacity:.4;cursor:default}
@media(max-width:720px){
  .viewer{flex-direction:column;gap:.8rem}
  .viewer img{max-height:62dvh;max-width:85vw}
  .screen{max-height:55dvh}
  .screen.tall img{width:80vw}
  aside h3{font-size:1rem;margin:.25rem 0}
  .controls{margin-top:.5rem}
}
@media print{
  nav,.frame span,dialog{display:none}
  section,li{break-inside:avoid}
  ol{grid-template-columns:repeat(3,1fr)}
  .frame{padding:0}
}
</style>
<body>
<div class="title"><small>Saddle</small><h1>User journeys</h1></div>"""


VIEWER = """
<dialog aria-labelledby="story">
  <div class="viewer">
    <div class="screen" tabindex="0"><img alt=""></div>
    <aside>
      <small id="story"></small>
      <h3></h3><p></p>
      <div class="controls">
        <button id="prev">← Back</button>
        <button id="next">Next →</button>
        <button id="close" autofocus>Close</button>
      </div>
      <a class="download">Save full screenshot</a>
    </aside>
  </div>
</dialog>
<script>
const modal = document.querySelector('dialog');
const platforms = [...document.querySelectorAll('.platform')];
const switches = [...document.querySelectorAll('.switch button')];
let cards;
function showPlatform(panel) {
  for (const item of platforms) item.hidden = item !== panel;
  for (const button of switches) button.setAttribute('aria-pressed', String(button.getAttribute('aria-controls') === panel.id));
  cards = [...panel.querySelectorAll('section[data-id] li')];
  cards.forEach((card, index) => card.querySelector('button.frame').onclick = () => preview(index));
}
function followLink() {
  const target = document.getElementById(location.hash.slice(1));
  showPlatform(target?.closest('.platform') || platforms[0]);
  if (target && !target.classList.contains('platform')) target.scrollIntoView();
}
for (const button of switches) {
  button.onclick = () => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    if (!panel.hidden) return;
    const currentStory = [...document.querySelectorAll('.platform:not([hidden]) section[data-id]')]
      .find(el => el.getBoundingClientRect().bottom > 145 && el.getBoundingClientRect().top < innerHeight);
    const story = currentStory?.dataset.id;
    const match = [...panel.querySelectorAll('section[data-id]')].find(el => el.dataset.id === story);
    history.replaceState(null, '', '#' + (match || panel).id);
    const atTop = window.scrollY < 50;
    showPlatform(panel);
    if (!atTop && match) match.scrollIntoView();
    else window.scrollTo(0, 0);
  };
}
window.addEventListener('hashchange', followLink);
followLink();
const prev = modal.querySelector('#prev');
const next = modal.querySelector('#next');
let current = 0;
function preview(index) {
  const card = cards[index];
  if (!card) return;
  current = index;
  const title = card.closest('section').querySelector('h2').textContent;
  const step = card.querySelector('.number').textContent;
  modal.querySelector('small').textContent = title + ' · Step ' + step + ' of ' + card.parentElement.childElementCount;
  for (const tag of ['h3', 'p']) modal.querySelector(tag).textContent = card.querySelector(tag).textContent;
  const source = card.querySelector('img');
  const image = modal.querySelector('img');
  const screen = image.parentElement;
  screen.classList.toggle('tall', source.parentElement.classList.contains('tall'));
  screen.scrollTop = 0;
  const download = modal.querySelector('.download');
  download.download = source.parentElement.dataset.name;
  download.href = source.src;
  image.src = source.src;
  image.alt = source.alt;
  prev.disabled = index === 0;
  next.disabled = index === cards.length - 1;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}

prev.onclick = () => preview(current - 1);
next.onclick = () => preview(current + 1);
modal.querySelector('#close').onclick = () => modal.close();
modal.onkeydown = event => {
  if (event.key === 'ArrowLeft') preview(current - 1);
  if (event.key === 'ArrowRight') preview(current + 1);
};
</script>
</body></html>"""
