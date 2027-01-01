"""Content and scene consistency checks (DESIGN.md section 13). Exit non-zero on any error.

Run: uv run pipeline validate [--strict]
"""
from __future__ import annotations

import json
import csv

import numpy as np

from . import landmarks as landmark_footprints
from . import traffic
from .paths import CONTENT, SCENE
from .population import display_anchors, load as load_population

STATUSES = {"verified", "needs_url", "needs_check"}


def check_rise(rep: "Report") -> None:
    """A rising building needs a recorded completion year (conf 2) and a construction start before it."""
    from .binio import read_array
    from .paths import SCENE
    if not (SCENE / "buildings.rise.bin").exists():
        return
    specs = json.loads((SCENE / "buildings.json").read_text())["arrays"]
    rise, st, conf = (read_array(SCENE, specs[k]) for k in ("rise", "start", "conf"))
    has = rise > 0
    if (has & (conf != 2)).any():
        rep.err(f"{int((has & (conf != 2)).sum())} buildings rise from a construction start without a recorded completion year")
    if (has & (rise >= st)).any():
        rep.err(f"{int((has & (rise >= st)).sum())} buildings rise from a year not before their completion")


HOST_FILE_CAP = 25 * 1024 * 1024   # Cloudflare Pages' per-file limit


def check_file_sizes(rep: "Report") -> None:
    """Every scene file fits the static host's per-file cap (binio writes larger arrays in parts)."""
    from .paths import SCENE
    if not SCENE.exists():
        return
    served = [p for p in SCENE.iterdir() if p.suffix in {".json", ".bin", ".png"}]   # what export.copy_to_app serves
    big = [(p.name, p.stat().st_size) for p in served if p.stat().st_size > HOST_FILE_CAP]
    for name, size in big:
        rep.err(f"scene file {name} is {size / 2**20:.1f} MiB, over the host's 25 MiB per-file cap; re-run its export")


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def err(self, msg: str) -> None:
        self.errors.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)


def _load_landmarks() -> dict[str, dict]:
    with (CONTENT / "landmarks.csv").open(newline="", encoding="utf-8") as f:
        return {r["id"]: r for r in csv.DictReader(f)}


def check_population(rep: Report) -> None:
    df = load_population()
    if display_anchors(df).empty:
        rep.err("population.csv: no verified city census row for the readout")
    for r in df.itertuples():
        if r.unverified:
            rep.warn(f"population.csv {r.year} {r.scope}: needs_check (excluded from the readout)")


def check_landmarks(rep: Report) -> None:
    for lid, lm in _load_landmarks().items():
        try:
            s, t = float(lm["start_year"]), float(lm["end_year"])
        except ValueError:
            rep.err(f"landmark {lid}: bad years")
            continue
        if not s < t:
            rep.err(f"landmark {lid}: start {s} not before end {t}")
        if lm.get("status") not in STATUSES:
            rep.err(f"landmark {lid}: bad status {lm.get('status')!r}")
        if not lm.get("source"):
            rep.err(f"landmark {lid}: no source")
    landmark_footprints.check(rep.err, rep.warn)
    from .bridges import check_street_bridges
    check_street_bridges(rep.err, rep.warn)


def run(strict: bool = False) -> bool:
    rep = Report()
    check_population(rep)
    check_landmarks(rep)
    from . import added, traced_buildings
    added.check(rep.err, rep.warn)
    traced_buildings.check(rep.err, rep.warn)
    from . import height_check, markings, pier_decks, road_joins, treetops, width_tapers
    height_check.check(rep.err, rep.warn)
    pier_decks.check(rep.err, rep.warn)
    markings.check(rep.err, rep.warn)
    width_tapers.check(rep.err, rep.warn)
    road_joins.check(rep.err, rep.warn)
    treetops.check(rep.err, rep.warn)
    check_rise(rep)
    check_file_sizes(rep)
    traffic.check(rep.err, rep.warn)
    from . import place_stories
    place_stories.check(rep.err, rep.warn)
    from .network import check_rail_dates, check_rail_river_bridges
    check_rail_dates(rep.err, rep.warn)
    check_rail_river_bridges(rep.err, rep.warn)
    from .yards import check_yards
    check_yards(rep.err, rep.warn)
    from . import terrain
    terrain.check(rep.err, rep.warn)
    from . import ground_checks
    ground_checks.check(rep.err, rep.warn)
    from . import portals
    portals.check(rep.err, rep.warn)
    from . import road_checks
    road_checks.check(rep.err, rep.warn)
    from . import paint_check
    paint_check.check(rep.err, rep.warn)
    from . import city_water
    city_water.check(rep.err, rep.warn)
    for w in rep.warnings:
        print(f"WARN  {w}")
    for e in rep.errors:
        print(f"ERROR {e}")
    ok = not rep.errors and not (strict and rep.warnings)
    print(f"validate: {len(rep.errors)} errors, {len(rep.warnings)} warnings -> {'OK' if ok else 'FAIL'}")
    return ok
