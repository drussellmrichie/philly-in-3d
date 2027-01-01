"""Painted lines read from the City's 2025 aerial photos on the pilot streets (tools/trace_markings.py), and where they
replace the lines by rule (docs/road_markings.md 7).

data/manual/road_markings_traced.csv holds one row for each line of a block: its segment, kind (solid, broken), color
(white, yellow), whether it is a double yellow line, its confidence (the share of its length that was seen), the photo's
year, and its course as `along:left` pairs in metres, along the City's centreline from the segment's start and to its left.

A block takes the traced lines only where they account for the street (`usable`); elsewhere it keeps the lines by rule.
"""
from __future__ import annotations

import csv
from collections import defaultdict

import numpy as np
import shapely

from . import config
from .paths import MANUAL

FILE = MANUAL / "road_markings_traced.csv"
FIELDS = ["seg_id", "street", "kind", "color", "double", "confidence", "photo_year", "along_left"]
T = config.MARKINGS_TRACED


def read(path=FILE) -> dict[int, list[dict]]:
    """seg_id -> its traced lines: kind, color, double, conf, year, pts [(along, left)]."""
    out = defaultdict(list)
    if path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                pts = np.array([[float(v) for v in q.split(":")] for q in r["along_left"].split()])
                out[int(r["seg_id"])].append({"kind": r["kind"], "color": r["color"], "double": r["double"] == "1",
                                              "conf": float(r["confidence"]), "year": int(r["photo_year"]), "pts": pts})
    return dict(out)


def at(line: dict, s: float) -> float:
    return float(np.interp(s, line["pts"][:, 0], line["pts"][:, 1]))


def smooth(p: np.ndarray) -> np.ndarray:
    """A line's course without the wobble of reading it a piece at a time: its running middle over `smooth_m`, on the
    fewest points that keep to it."""
    s = np.linspace(p[0, 0], p[-1, 0], max(2, int(np.ptp(p[:, 0]) / 2.0) + 1))
    y, k = np.interp(s, p[:, 0], p[:, 1]), int(T["smooth_m"] / 4.0)
    for f in (np.median, np.mean):           # each window as wide on both sides, so a slanted line keeps its ends
        y = np.array([f(y[max(0, i - r):i + r + 1]) for i in range(len(y)) for r in [min(k, i, len(y) - 1 - i)]])
    return shapely.get_coordinates(shapely.LineString(np.c_[s, y]).simplify(0.06))


def tidy(lines: list[dict], a: float, b: float, left: float, right: float) -> list[dict]:
    """The sure lines of a block between `a` and `b`, inside the drawn curbs: pieces of one line joined across what hides
    it (a car, a tree), a line carried on to the block's end when it stops just short, and stray short ones left out."""
    keep = []
    for ln in sorted((q for q in lines if q["conf"] >= T["line_conf"]), key=lambda q: q["pts"][0, 0]):
        for m in keep:
            gap = ln["pts"][0, 0] - m["pts"][-1, 0]
            if (m["kind"], m["color"]) == (ln["kind"], ln["color"]) and 0 < gap <= T["join_m"] \
                    and abs(ln["pts"][0, 1] - m["pts"][-1, 1]) <= T["join_off_m"] + 0.03 * gap:
                m["pts"], m["double"] = np.vstack([m["pts"], ln["pts"]]), m["double"] or ln["double"]
                break
        else:
            keep.append({**ln})
    out = []
    for ln in keep:
        p = ln["pts"]
        s0, s1 = max(p[0, 0], a), min(p[-1, 0], b)
        if s1 - s0 < T["least_m"]:
            continue
        inner = p[(p[:, 0] > s0) & (p[:, 0] < s1)]
        p = np.vstack([[a if s0 - a <= T["reach_m"] else s0, at(ln, s0)], inner, [b if b - s1 <= T["reach_m"] else s1, at(ln, s1)]])
        off = np.interp(np.arange(s0, s1, 2.0), p[:, 0], p[:, 1])
        if np.mean((off < left - 0.2) & (off > -right + 0.2)) < 0.95:      # off the drawn roadway
            continue
        out.append({**ln, "pts": smooth(p)})
    return out


def plausible(lines: list[dict], oneway: str, left: float, right: float, block_m: float,
              median: bool = True, seen_at: list[float] | None = None) -> list[dict]:
    """The lines that fit a street's plan. A two-way street has its yellow lines in one place, a turning lane apart at
    most, with a lane between them and each curb: the others are left out. A one-way roadway has yellow only at the driver's left edge,
    or a little in from it along most of the block, where a striped strip lies beside a median. `seen_at`: where the whole
    block's colour shows yellow (pipeline/yellow_lines.py), as offsets, or None where that was not read. A line set in from
    a one-way roadway's edge must be one of these: a white line half in shade reads as yellow piece by piece.
    A broken line less than a lane from a solid line, or from a longer broken one, divides nothing: it is lettering, an
    arrow, or a car. So is a yellow line that near a longer yellow one."""
    size = lambda ln: float(np.ptp(ln["pts"][:, 0])) * ln["conf"]   # noqa: E731
    mid = lambda ln: float(np.median(ln["pts"][:, 1]))   # noqa: E731
    yellow = [ln for ln in lines if ln["color"] == "yellow"]
    if oneway in ("FT", "TF"):
        room = lambda y: left - y if oneway == "FT" else right + y   # noqa: E731
        bad = [ln for ln in yellow if room(mid(ln)) > T["median_side_m"]
               or room(mid(ln)) > T["edge_room_m"] and (not median or np.ptp(ln["pts"][:, 0]) < T["edge_share"] * block_m
                                                   or seen_at is not None and not any(abs(y - mid(ln)) <= T["seen_m"] for y in seen_at))]
    else:
        lane = T["lane_m"][0] + 0.5
        inside = [ln for ln in yellow if lane - right <= mid(ln) <= left - lane]
        best = max(inside, key=size, default=None)
        bad = [ln for ln in yellow if not any(ln is q for q in inside) or abs(mid(ln) - at(best, float(np.median(ln["pts"][:, 0])))) > T["lane_m"][1]]
    out = [ln for ln in lines if not any(ln is q for q in bad)]
    for ln in sorted((q for q in out if q["kind"] == "broken" or q["color"] == "yellow"), key=size):
        s = np.arange(ln["pts"][0, 0], ln["pts"][-1, 0], 2.0)
        near = np.zeros(len(s), bool)
        for q in out:
            if q is not ln and (ln["kind"] == "broken" or q["color"] == "yellow"):
                near |= (q["pts"][0, 0] <= s) & (s <= q["pts"][-1, 0]) & (
                    np.abs(np.interp(s, *q["pts"].T) - np.interp(s, *ln["pts"].T)) < T["lane_m"][0] - 0.2)
        if near.mean() > 0.5:
            out = [q for q in out if q is not ln]
    return out


def usable(lines: list[dict], a: float, b: float, two_way: bool, by_rule: int) -> bool:
    """Whether the traced lines account for the block: a line along most of it (a yellow one on a two-way street), and at
    least `share_of_rule` as many lines on average as the rule would draw."""
    s = np.arange(a + 1, b, 2.0)
    if not len(s) or not lines:
        return False
    there = np.array([(ln["pts"][0, 0] <= s) & (s <= ln["pts"][-1, 0]) for ln in lines])
    main = there[[ln["color"] == "yellow" for ln in lines]] if two_way else there
    return bool(len(main) and main.any(0).mean() >= T["block_share"] and there.sum(0).mean() >= T["share_of_rule"] * by_rule)


def turning_lane(lines: list[dict], s: float) -> tuple[float, float] | None:
    """(right, left) offsets of the two yellow lines a middle turning lane or a painted median lies between at `s`."""
    y = sorted(at(ln, s) for ln in lines if ln["color"] == "yellow" and ln["pts"][0, 0] <= s <= ln["pts"][-1, 0])
    return next(((p, q) for p, q in zip(y, y[1:]) if T["lane_m"][0] <= q - p <= T["lane_m"][1]), None)


def between(lines: list[dict], s: float, off: float) -> float | None:
    """The middle of the traced lane a mark at (`s`, `off`) falls in, or None where no lane's two lines hold it."""
    x = sorted(at(ln, s) for ln in lines if ln["pts"][0, 0] - 2 <= s <= ln["pts"][-1, 0] + 2)
    gap = next(((p, q) for p, q in zip(x, x[1:]) if p <= off <= q), None)
    return (gap[0] + gap[1]) / 2 if gap and T["lane_m"][0] <= gap[1] - gap[0] <= T["lane_m"][1] else None
