"""The title card's place stories (content/place_stories.yaml) and the file the page reads (app/public/place_stories.json).

Each story is a place, a one-line caption, a sentence or two, and its sources (hard rule 1: a URL that was opened, or a
full citation to a book or paper). Only `verified` stories are written for the page; a `needs_check` one stays in the
YAML until its source is found. `pipeline validate` checks the YAML and that the served file matches it.

Run: uv run pipeline place-stories
"""
from __future__ import annotations

import json
import re

import yaml

from .paths import CONTENT, ROOT

SRC = CONTENT / "place_stories.yaml"
OUT = ROOT / "app" / "public" / "place_stories.json"
STATUSES = {"verified", "needs_check"}
CAPTION_MAX = 80     # characters: one line on the card
TEXT_MAX = 360       # characters: a sentence or two
# plain language, no marketing adjectives
MARKETING = re.compile(r"\b(iconic|stunning|breathtaking|vibrant|world-class|beautiful|amazing|majestic|must-see|"
                       r"bustling|charming|picturesque|hidden gem|unique)\b", re.I)
# the card is in American spelling: "center", not "centre"
BRITISH = re.compile(r"\b(centre\w*|colour\w*|neighbour\w*|metres?|kilometres?|theatres?|harbour\w*|favour\w*|"
                     r"labour\w*|organis\w*|recognis\w*|grey|travell\w*|programme)\b", re.I)


def _read() -> dict:
    return (yaml.safe_load(SRC.read_text(encoding="utf-8")) or {}) if SRC.exists() else {}


def load() -> list[dict]:
    return _read().get("stories") or []


def load_tour() -> list[dict]:
    """The page's tour (app/src/hud/tour.ts): story ids in order, each with the view of its place."""
    return _read().get("tour") or []


def tour_faults(tour: list[dict], stories: list[dict]) -> list[str]:
    """A stop with no verified story or used twice, or a view that is not [lon, lat, zoom, pitch, bearing] in the city."""
    ok, seen, out = {s.get("id") for s in stories if s.get("status") == "verified"}, set(), []
    for t in tour:
        sid, v = t.get("id"), t.get("view")
        if sid not in ok:
            out.append(f"tour stop {sid}: no verified story with this id")
        if sid in seen:
            out.append(f"tour stop {sid}: used twice")
        seen.add(sid)
        if not (isinstance(v, list) and len(v) == 5 and all(isinstance(x, (int, float)) for x in v)
                and -75.3 < v[0] < -74.95 and 39.85 < v[1] < 40.15 and 10 <= v[2] <= 20 and 0 <= v[3] <= 75):
            out.append(f"tour stop {sid}: view {v!r} is not [longitude, latitude, zoom, pitch, bearing] in the city")
    return out


def served(stories: list[dict], tour: list[dict] = ()) -> dict:
    """What the page reads: the verified stories, in the file's order, with what the card shows."""
    out = []
    for s in stories:
        if s.get("status") != "verified":
            continue
        out.append({"id": s["id"], "place": s["place"], "caption": s["caption"], "text": " ".join(str(s["text"]).split()),
                    "sources": [{"title": src["title"], **({"url": src["url"]} if src.get("url") else {})}
                                for src in s.get("sources") or []]})
    return {"note": "Written by `uv run pipeline place-stories` from content/place_stories.yaml; do not edit.",
            "stories": out, **({"tour": [{"id": t["id"], "view": t["view"]} for t in tour]} if tour else {})}


def _text(d: dict) -> str:
    return json.dumps(d, ensure_ascii=False, indent=1) + "\n"


def check(err, warn) -> None:
    stories = load()
    if not stories:
        err("place_stories.yaml: no stories")
        return
    seen: set[str] = set()
    for i, s in enumerate(stories):
        sid = s.get("id") or f"#{i}"
        if sid in seen:
            err(f"place story {sid}: id used twice")
        seen.add(sid)
        for k in ("place", "caption", "text"):
            if not str(s.get(k) or "").strip():
                err(f"place story {sid}: no {k}")
        status = s.get("status")
        if status not in STATUSES:
            err(f"place story {sid}: bad status {status!r} (one of {sorted(STATUSES)})")
            continue
        cap, text = str(s.get("caption") or ""), " ".join(str(s.get("text") or "").split())
        if len(cap) > CAPTION_MAX:
            err(f"place story {sid}: caption is {len(cap)} characters, over {CAPTION_MAX}")
        if len(text) > TEXT_MAX:
            err(f"place story {sid}: text is {len(text)} characters, over {TEXT_MAX}")
        if m := MARKETING.search(f"{cap} {text}"):
            err(f"place story {sid}: '{m.group(0)}' (plain language, no marketing adjectives)")
        if m := BRITISH.search(f"{s.get('place') or ''} {cap} {text}"):
            err(f"place story {sid}: '{m.group(0)}' (American spelling on the card)")
        srcs = s.get("sources") or []
        if status == "verified":
            if not srcs:
                err(f"place story {sid}: verified with no source")
            for src in srcs:
                if not src.get("title"):
                    err(f"place story {sid}: a source with no title")
                url = src.get("url")
                if url and not str(url).startswith(("https://", "http://")):
                    err(f"place story {sid}: source url {url!r} is not a web address")
                # a source without a URL must be a full citation: author, title, publisher or journal, and year
                if not url and not (src.get("citation") and re.search(r"\b1[5-9]\d\d\b|\b20\d\d\b", str(src["citation"]))):
                    err(f"place story {sid}: a source with no url needs a full citation with its year")
        else:
            warn(f"place story {sid}: needs_check (not shown on the title card)")
    n_ok = sum(1 for s in stories if s.get("status") == "verified")
    if n_ok < 2:
        warn(f"place_stories.yaml: only {n_ok} verified stories for the card's rotation")
    tour = load_tour()
    faults = tour_faults(tour, stories)
    for f in faults:
        err(f)
    if faults:
        return
    want = _text(served(stories, tour))
    if not OUT.exists():
        err(f"{OUT.relative_to(ROOT)} is missing; run `uv run pipeline place-stories`")
    elif OUT.read_text(encoding="utf-8") != want:
        err(f"{OUT.relative_to(ROOT)} is stale against content/place_stories.yaml; run `uv run pipeline place-stories`")


def run() -> None:
    d = served(load(), load_tour())
    OUT.write_text(_text(d), encoding="utf-8", newline="\n")
    print(f"place stories: {len(d['stories'])} verified written to {OUT.relative_to(ROOT)}")
