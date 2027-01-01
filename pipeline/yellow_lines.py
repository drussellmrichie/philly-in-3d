"""Whether a street's yellow line was seen in the City's 2025 aerial photos (tools/read_yellow_lines.py; docs/road_markings.md 8).

data/manual/yellow_lines_read.csv holds one row for each street the rule may paint a yellow line on: `seg_id`; `line`
(centre, or the left or right edge beside a median); `tint`, how much yellower the yellowest place across the roadway is than the
paving beside it; `share`, the share of the block's pieces that show it; `left_m`, that place's distance left of the drawn
roadway's middle; and `sun`, the share of the block that lies in the sun there.
"""
from __future__ import annotations

import csv
from collections import defaultdict
from typing import NamedTuple

from . import config
from .paths import MANUAL

FILE = MANUAL / "yellow_lines_read.csv"
FIELDS = ["seg_id", "line", "tint", "share", "left_m", "sun"]
SIDES = {"centre": 0, "left edge": 1, "right edge": -1}
Y = config.YELLOW_READ


class Seen(NamedTuple):
    """What the photo shows of one yellow line."""
    there: bool
    left_m: float | None = None      # metres left of the drawn roadway's middle, where the photo showed it


def verdict(tint: float, share: float, sun: float, left_m: float, main: bool) -> bool | None:
    """Whether a reading shows a yellow line: True, False, or None where it cannot be told (too little of the block in the
    sun, a faint line, or the yellowest place at the very edge of where a line was looked for). A main street
    (`main_classes`) nearly always has one, so there only a photo with no trace of yellow says it has none."""
    if sun < Y["sun"] or abs(left_m) > Y["within_m"] - 0.2:
        return None
    if tint >= (Y["seen_tint_off"] if abs(left_m) > Y["off_m"] and not main else Y["seen_tint"]) and share >= Y["seen_share"]:
        return True
    faint = Y["none_tint_main"] if main else Y["none_tint"]
    return False if tint < faint or (not main and share < Y["none_share"]) else None


def read(path=FILE) -> list[dict]:
    """The readings: seg_id, side (0 a centre line, 1 or -1 the edge beside a median), tint, share, left_m, sun."""
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as f:
        return [{"seg_id": int(r["seg_id"]), "side": SIDES[r["line"]], **{k: float(r[k]) for k in ("tint", "share", "left_m", "sun")}}
                for r in csv.DictReader(f)]


def blocks_of(streets) -> list[tuple[int, int, int, str, int]]:
    """What `settle` needs of the drawn streets (markings.load_streets)."""
    return [(int(s), int(f), int(t), str(n or ""), int(c)) for s, f, t, n, c in
            zip(streets.seg_id.values, streets.fnode_.values, streets.tnode_.values, streets.stname.values, streets["class"].values)]


def settle(rows: list[dict], blocks: list[tuple[int, int, int, str, int]]) -> dict[tuple[int, int], Seen]:
    """(seg_id, side) -> Seen, for every reading. Where the photo cannot tell, a main street has its yellow line, and
    another takes what most of the nearest read blocks along it show (up to `carry` blocks away each way), and has none
    where they are split or there are none. The line beside a median is there only where the photo shows it. `blocks`: (seg_id, from node, to node, street name, class)."""
    cls = {b[0]: b[4] for b in blocks}
    main = lambda sid: cls.get(sid, 9) in Y["main_classes"]   # noqa: E731
    seen = {(r["seg_id"], 0): verdict(r["tint"], r["share"], r["sun"], r["left_m"], main(r["seg_id"])) for r in rows if not r["side"]}
    left = {(r["seg_id"], r["side"]): r["left_m"] for r in rows}
    at, ends = defaultdict(list), {}
    for sid, f, t, name, _ in blocks:
        if name:
            ends[sid] = [(name, f), (name, t)]
            for n in ends[sid]:
                at[n].append(sid)
    out = {}
    for r in rows:             # beside a median most streets have only the curb: a line is there where the photo shows one
        if r["side"]:
            there = r["sun"] >= Y["sun"] and r["tint"] >= Y["edge_tint"] and r["share"] >= Y["seen_share"]
            out[(r["seg_id"], r["side"])] = Seen(there, r["left_m"] if there else None)
    for (sid, side), there in seen.items():
        if there is not None:
            out[(sid, side)] = Seen(there, left[(sid, side)] if there else None)
            continue
        if main(sid):
            out[(sid, side)] = Seen(True)
            continue
        ring, been, votes = {sid}, {sid}, []
        for _ in range(Y["carry"]):
            ring = {q for s in ring for n in ends.get(s, ()) for q in at[n]} - been
            been |= ring
            votes = [v for v in (seen.get((q, 0)) for q in ring) if v is not None]
            if votes:
                break
        out[(sid, side)] = Seen(sum(votes) * 2 > len(votes))
    return out
