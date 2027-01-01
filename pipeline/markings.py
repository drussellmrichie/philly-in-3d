"""`pipeline markings`: painted markings on the City's streets (docs/road_markings.md).

Every marking is a path in scene metres with a style the app draws in its shader (app/src/scene/look/markings.ts):

    1 solid white line          2 dashed white lane line       3 centre line (white broken before
    4 hatched buffer            5 red bus-lane fill               MARKINGS_SOURCED yellow_from, double yellow after)
    6 crosswalk, bars           7 crosswalk, two lines         8 crosswalk, bars between two lines
    9 trolley rails: the path is one track, as wide as its gauge and two rail heads (pipeline/osm_features.py)
    10 solid yellow line         11 to 19 bike lanes (`bike_style`)
    20 lane or path off the roadway, one way         21 the same, two ways         22 shared lane markings (sharrows)
    23 hatched buffer beside parked cars (drawn as 4; scene/bike_posts.ts spaces its posts by it)
    24 a middle turning lane's edge, yellow: solid on the path's left (the traffic), broken on its right (the turning lane)
    25 to 31 a lane's arrow, the path running the way its traffic does (24 plus left 1, through 2, right 4)

A bike lane is one path as wide as the lane and its edge lines, running the way its riders do; the shader draws its
lines and, by rule, its symbols (docs/road_markings.md section 3).

A crosswalk or stop bar is a path across the street; every other marking runs along it. The street is the roads
layer's: the City centreline at its drawn width (pipeline/network.py), so the paint stays on the drawn asphalt.

What is recorded and what is by rule (DESIGN.md 2 rule 8). `rule` is 0 for a recorded marking (drawn with
illustrative detail off) and 1 for one drawn by rule:
- recorded: SEPTA's street trolley track (OSM `railway=tram`, dated by pipeline/osm_features.py), bike lanes and their buffers (City Bike Network, through `streets_xsec`'s `bike`), bus lanes (OSM
  `bus:lanes`), the red paint of the bus lanes in data/manual/road_markings.yaml, and crosswalks OSM records as
  marked (`crossing`, `crossing:markings`);
- by rule: centre lines, lane lines, middle turning lanes, painted medians, and turning lanes' arrows (their counts
  and directions from pipeline/lane_plan.py: OSM, then the travel width over MARKINGS_HEURISTIC lane_m; their
  places across the street divide its drawn width), the yellow line beside a divided road's median, the gores where
  expressways and ramps part (pipeline/gores.py), the parking lane's edge on arterials, crosswalks at signals OSM does not record, and stop bars (City Intersection
  Controls: at signals, all-way stops, and on the lesser street of a two-way stop).

Where crosswalks go. A crosswalk OSM maps as a `footway=crossing` way (most of them: a way through a crossing node,
or a way alone) is drawn along the way's line, clipped to the drawn roadway (`way_band`; recorded). Elsewhere (a
crossing node alone, a way that misses the drawn roadway, and the crosswalks by rule at signals) it is placed by rule,
the street places' rule: each end of a segment that meets a cross street has its crosswalk ending at the cross
street's sidewalk carried across (`streets_xsec` `xw0`, `xw1`, from the point of curvature `s0`, `s1`), square across
the leg at the farther of its two curbs. A stop bar stands before the crosswalk as drawn (`band_reach`); lines along
the street stop short of both. data/scene/crosswalks.parquet holds the painted bands for pipeline/parked.py.

The street is drawn between its measured curbs, not centred on its centreline (network.centre_shift,
data/scene/road_shift.parquet), so every marking is placed from the strip's own edges: `hl` and `hr` differ by twice
the shift. Near a segment's ends the strip blends into its neighbour's shift (network.join_shift) or, on a fork's
branch, from its side of the trunk (network.fork_shift); `shift_delta` moves every line and crosswalk with it.

Dates (hard rule 4). Nothing is painted before MARKINGS_HEURISTIC from_year, nor before its street opens. A bike lane
starts in its record's paving year (`change` New is dated by it; Restripe and Upgrade existed before, by an unknown
amount, so the year is a bound and confidence is 0), or in its corridor's sourced year. A bus lane starts in its
corridor's sourced year, or else in the year of its record (the OSM extract's), with confidence 0. A crosswalk OSM
records today, and every marking by rule, inherits the floor with confidence 0.

Inputs: data/raw/streets.geojson, street_widths (through the roads layer), bike_network.geojson,
intersection_controls.geojson, osm_markings_ways.parquet and osm_crossings.parquet (`pipeline fetch --only
intersection_controls osm_markings`), osm_turn_lanes.parquet (`--only osm_turn_lanes`)parquet (`pipeline streets`), data/scene/roads.*
(`pipeline network`), and data/manual/road_markings.yaml. Writes data/scene/markings.* and reports/markings.md.
"""
from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import NamedTuple

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import shapely.affinity
import yaml
from shapely.geometry import LineString, Point
from shapely.ops import substring

from . import config, islands, road_joins, traced, yellow_lines
from .lane_plan import LEFT, RIGHT, THROUGH, Plan, fit, osm_stretches
from .centerline import read_streets, road_lines
from .binio import read_layer, write_layer
from .geom import paths, to_scene_xy
from .paths import MANUAL, RAW, REPORTS, SCENE

S = config.MARKINGS_SOURCED
H = config.MARKINGS_HEURISTIC
FOREVER = float(config.FOREVER)

SOLID, DASHED, CENTRE, BUFFER, RED, XW_BARS, XW_LINES, XW_LADDER, RAILS, YELLOW = 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
BIKE, OFF_ROAD, OFF_ROAD_TWO, SHARROW, BUFFER_PARKED = 11, 20, 21, 22, 23      # BIKE: the first of nine, `bike_style`
TURN_EDGE, ARROW = 24, 24              # ARROW + 1 to 7: left 1, through 2, right 4, added up (lane_plan.LEFT ...)
STYLE_NAMES = {SOLID: "solid line", DASHED: "lane line", CENTRE: "centre line", BUFFER: "buffer", RED: "red bus lane",
               XW_BARS: "crosswalk (bars)", XW_LINES: "crosswalk (lines)", XW_LADDER: "crosswalk (ladder)",
               RAILS: "trolley rails", YELLOW: "yellow edge line",
               **{BIKE + k: f"bike lane ({f}, line on the {e})" for k, (f, e) in enumerate(
                   (f, e) for f in ("one way", "two ways", "advisory") for e in ("left", "right", "left and right"))},
               OFF_ROAD: "bike path off the roadway", OFF_ROAD_TWO: "bike path off the roadway, two ways",
               SHARROW: "sharrows", BUFFER_PARKED: "buffer beside parked cars",
               TURN_EDGE: "middle turning lane's edge (solid outside, broken inside)",
               **{ARROW + k: "arrow (" + ", ".join(n for v, n in ((1, "left"), (2, "through"), (4, "right")) if k & v) + ")"
                  for k in range(1, 8)}}
# lines by rule kept out of a trolley track's swept path (pipeline/osm_features.py envelope): a lane line or centre
# line there would have the cars straddling it
CLEAR_OF_TRACK = ("centre", "lane", "park")


# --------------------------------------------------------------------------------------------------------------------
# The cross-section: lines across one segment from its curbs and the traffic in it (pure; tested)
# --------------------------------------------------------------------------------------------------------------------

class Side(NamedTuple):
    """What a street's cross-section has against one curb (streets_xsec; streets.bike_lanes)."""
    parking: bool
    bike: str = ""
    two_way: bool = False       # one track for both directions
    rev: bool = False           # the bike lane's riders run against the drawn direction
    centre: bool = False        # the lane runs beside the street's middle
    dotted: bool = False        # an advisory lane
    sharrow: bool = False


def side_of(r) -> Side:
    """A streets_xsec row's Side. Its parking is `parking_sq`, the lane that is left once the bike lanes have their room:
    on a street with no room for both, the bike lane lies against the curb (Spruce and Pine Streets)."""
    return Side(bool(r.parking_sq), r.bike, bool(r.bike_two_way), bool(r.bike_rev), bool(r.bike_centre), bool(r.bike_dotted),
                bool(r.sharrow))


def side_band(parking: bool, bike: str, two_way: bool = False, rev: bool = False, centre: bool = False,
              dotted: bool = False, sharrow: bool = False) -> list[tuple[str, float]]:
    """What lies against one curb, curb first, as (kind, width) pairs: a separated lane at the curb with its buffer
    and the parked cars outside it; a painted lane between the parked cars and the traffic; a Bus/Bike lane is the
    curb lane itself (its width is the bus lane's). The arguments are a Side's."""
    park = S["parking_lane_m"]
    if bike == "separated" and not centre:
        out = [("bike", S["bike_two_way_m" if two_way else "bike_lane_m"]), ("buffer", H["buffer_m"])]
        return out + ([("park", park)] if parking else [])
    if bike == "bus":
        return [("bus", H["bus_lane_m"])]
    out = [("park", park)] if parking else []
    return out + ([("bike", S["bike_lane_m"])] if bike == "painted" else [])


def crowded(xs: pd.DataFrame) -> pd.DataFrame:
    """The segments of `xs` (streets_xsec) with a bike lane where what is painted against the two curbs leaves less than
    one travel lane (config.MARKINGS_HEURISTIC `least_travel_m`) between them: `seg_id`, `width_m`, and `travel_m`. The
    sides the photos show to keep their parked cars (streets.parked_by_photo) are left out: the paint there is narrower
    than the standard."""
    from .streets import parked_by_photo         # noqa: PLC0415
    seen = {s for s, _ in parked_by_photo()}
    band = [sum(w for _, w in side_band(*side_of(r))) for r in xs.itertuples()]
    g = xs.assign(band=band, has=xs.bike != "").groupby("seg_id").agg(width_m=("width_m", "first"), band=("band", "sum"),
                                                                      has=("has", "any"))
    g["travel_m"] = g.width_m - g.band
    return g[g.has & (g.travel_m < H["least_travel_m"]) & ~g.index.isin(list(seen))][["width_m", "travel_m"]].reset_index()


def check(err, warn) -> None:
    """No street's bike lanes and parked cars leave it without a travel lane, which is how a lane drawn outside parked
    cars that are not there shows (`crowded`); a few very narrow streets do by their measured width. And no street's lines
    stop short of a node where nothing crosses it (`short_ends`), but for a few whose record has one lane there."""
    path = SCENE / "streets_xsec.parquet"
    if not path.exists():
        warn("streets_xsec.parquet missing: the bike lanes' room is not checked")
        return
    c = crowded(pd.read_parquet(path))
    (err if len(c) > H["most_crowded"] else print)(
        f"bike lanes: {len(c)} street segments have less than {H['least_travel_m']} m left for traffic between what is "
        f"painted against their curbs (at most {H['most_crowded']})")
    path, C = SCENE / "marking_ends.parquet", config.MARKINGS_CARRY
    if not path.exists():
        warn("marking_ends.parquet missing: lines that stop short where nothing crosses the street are not checked")
        return
    e = pd.read_parquet(path)
    n = int((e.short_m > C["short_m"]).sum())
    (err if n > C["most_short"] else print)(
        f"road markings: at {n} of {len(e)} street ends where nothing crosses the street, every line stops more than "
        f"{C['short_m']:g} m short of the node (at most {C['most_short']})")


def bike_style(left: bool, right: bool, two_way: bool = False, dotted: bool = False) -> int:
    """A bike lane's style: which of its edges, in its own direction, have a line; whether it is one track for both
    directions; and whether its lines are dotted (an advisory lane)."""
    return BIKE + (6 if dotted else 3 if two_way else 0) + int(left) + 2 * int(right) - 1


def bike_path(sgn: int, inner: float, outer: float, side: Side, outer_line: bool) -> dict:
    """The path of the lane between offsets `inner` (toward the traffic) and `outer` (toward the curb), both measured out
    from the centreline on side `sgn`. Its edge lines straddle the lane's edges."""
    inner_left = (sgn == -1) != side.rev            # the traffic is on the riders' left
    style = bike_style(inner_left or outer_line, (not inner_left) or outer_line, side.two_way, side.dotted)
    return {"off": sgn * (inner + outer) / 2, "style": style, "width": abs(outer - inner) + S["line_m"], "kind": "bike",
            "rule": 0, "rev": side.rev}


def lane_count(width: float, osm: float | None) -> int:
    """Travel lanes in a width: the OSM count where tagged, cut so no lane is narrower than lane_min_m, else the
    width over lane_m (# heuristic); always at least one."""
    most = max(1, int(width // H["lane_min_m"]))
    if osm is not None and np.isfinite(osm) and osm >= 1:
        return int(min(osm, most))
    return max(1, int(width // H["lane_m"]))


def directions(lo: float, hi: float, osm: dict) -> tuple[int | None, int | None, float, float]:
    """How a two-way street's travel span `lo` to `hi` is shared: the lanes each way, and where the lanes with the
    drawn direction end and those against it begin (`c0`, `c1`; a middle turning lane lies between them, else they are
    one place, the centre line's). Where the record gives both directions, every lane is as wide as the next, so the
    centre line stands off the middle on a street with more lanes one way; the counts are cut to what fits
    (lane_plan.fit). Where it does not, the counts are None and the line is in the middle."""
    f, k, m = osm.get("fwd"), osm.get("back"), int(osm.get("mid") or 0)
    at = osm.get("centre_at")
    if at is not None and not m and not osm.get("median") and lo + H["lane_min_m"] <= at <= hi - H["lane_min_m"]:
        # where the photo shows the yellow line (pipeline/yellow_lines.py): each way has the lanes that fit its side of it
        most = lambda n, w: min(int(n), max(1, int(w // H["lane_min_m"]))) if n else None   # noqa: E731
        return most(f, at - lo), most(k, hi - at), at, at
    half = H["median_m"] / 2
    if osm.get("median") and hi - lo - 2 * half >= 2 * H["median_lane_m"]:
        # a painted median in the middle; the lanes are as many as the rest holds, for the records count parking lanes there
        most = int((hi - lo - 2 * half) / 2 / H["median_lane_m"])
        return min(f or most, most), min(k or most, most), (lo + hi) / 2 - half, (lo + hi) / 2 + half
    if not f or not k or (f == k and not m):
        return None, None, (lo + hi) / 2, (lo + hi) / 2
    p = fit(Plan(int(f), int(k), m), hi - lo, H["lane_min_m"])
    w = (hi - lo) / (p.fwd + p.back + p.mid)
    return p.fwd, p.back, lo + p.fwd * w, lo + (p.fwd + p.mid) * w


def cross_section(hl: float, hr: float, cls: int, oneway: str, left: tuple, right: tuple,
                  osm: dict | None, middle: int = 0, centre_on_middle: bool = False) -> list[dict]:
    """The lines along a segment, as offsets from its centreline (positive to the left of its digitized direction):
    dicts of `off`, `style`, `width`, `kind` (what the line records: centre, lane, park, bike, buffer, bus, red),
    `rule`. `hl` and `hr` are the distances to the left and right edges of what this segment draws, `left` and
    `right` each side's (parking, bike kind, ...), a Side. A bike lane's dict has `rev`, its path runs against the
    digitized direction. `middle` (+1 left, -1 right, 0 none): that edge is the middle of a
    street the centreline carries as two one-way carriageways, with no curb and nothing against it; with
    `centre_on_middle` the centre line is drawn on it (by one carriageway of the pair). `osm`: lanes (total), fwd,
    back (in the segment's direction), mid (a middle turning lane), turns_fwd, turns_back (each lane's arrow,
    lane_plan.turns), markings ('no' to draw none), bus_fwd, bus_back (the direction's right-hand
    lane is a bus lane), centre_at (where the photo shows the yellow line), no_yellow (the photo shows none)."""
    osm = osm or {}
    lines: list[dict] = []
    edge = {}
    left, right = Side(*left), Side(*right)
    for sgn, side, half in ((1, left, hl), (-1, right, hr)):
        at = half
        parking, bike = side.parking, side.bike
        for kind, w in ([] if middle == sgn else side_band(*side)):
            inner = at - w
            if kind == "bike":          # with a line between the lane and parked cars inside it, where there are any
                lines.append(bike_path(sgn, inner, at, side, bike == "painted" and parking))
            elif kind == "buffer":
                # its lines straddle its edges, as the lane's do, so the two share one line
                lines.append({"off": sgn * (at - w / 2), "style": BUFFER_PARKED if parking else BUFFER, "width": w + S["line_m"], "kind": "buffer", "rule": 0})
            elif kind == "bus":
                lines.append({"off": sgn * inner, "style": SOLID, "width": 2 * S["line_m"], "kind": "bus", "rule": 0})
            elif kind == "park" and bike != "painted" and cls in H["parking_line_classes"]:
                lines.append({"off": sgn * inner, "style": SOLID, "width": 4 * 0.0254, "kind": "park", "rule": 1})
            at = inner
        edge[sgn] = at
    lo, hi = -edge[-1], edge[1]                      # the travel span, right edge to left edge
    if hi - lo < 2.4 or osm.get("markings") == "no":
        return [ln for ln in lines if ln["kind"] in ("bike", "buffer", "bus")]
    centre = {"style": CENTRE, "width": 2 * S["line_m"] + H["double_gap_m"], "kind": "centre", "rule": 1}
    if middle and centre_on_middle and not osm.get("no_yellow"):
        lines.append({"off": hi if middle > 0 else lo, **centre})
    two_way = oneway not in ("FT", "TF")
    in_lo, in_hi = 0.0, 0.0         # what lanes beside the street's middle take from each direction's travel
    if two_way:
        f, k, c0, c1 = directions(lo, hi, osm)
        for sgn, side in ((1, left), (-1, right)):
            if side.bike != "separated" or not side.centre or middle:
                continue
            f, k, c0, c1 = None, None, (lo + hi) / 2, (lo + hi) / 2       # such a street keeps its middle
            a, b = H["bike_centre_gap_m"], H["bike_centre_gap_m"] + S["bike_lane_m"]
            ln = bike_path(sgn, a, b, side, True)
            lines.append({**ln, "off": c0 + ln["off"]})
            lines.append({"off": c0 + sgn * (b + H["buffer_m"]), "style": SOLID, "width": S["line_m"], "kind": "bike", "rule": 0})
            if sgn == 1:
                in_hi = b + H["buffer_m"]
            else:
                in_lo = b + H["buffer_m"]
        if c1 > c0 and osm.get("median"):
            lines += [{"off": c1, **centre}, {"off": c0, **centre},
                      {"off": (c0 + c1) / 2, "style": YELLOW, "width": H["median_stripe_m"], "kind": "median stripe", "rule": 1,
                       "across": c1 - c0}]
        elif c1 > c0:                # a middle turning lane: solid yellow toward the traffic, broken toward the lane
            lines += [{**centre, "style": TURN_EDGE, "off": c1}, {**centre, "style": TURN_EDGE, "off": c0, "rev": True}]
            # its arrows, a pair facing each other (`facing_places`)
            lines += [{"off": (c0 + c1) / 2, "style": ARROW + LEFT, "width": H["arrow_box_m"], "kind": "arrow", "rule": 1,
                       "dir": d, "rev": d < 0, "facing": True} for d in (1, -1)]
        elif not osm.get("no_yellow") and (cls <= 4 or hi - lo >= H["two_way_min_m"]):
            lines.append({"off": c0, **centre, "read": c0 == osm.get("centre_at")})
        n_f, n_k = osm.get("fwd"), osm.get("back")
        if n_f is None and n_k is None and osm.get("lanes") is not None and np.isfinite(osm["lanes"]):
            n_f = n_k = osm["lanes"] / 2
        # forward traffic keeps right: it runs between the right edge (lo) and the middle
        dirs = ((lo, c0 - in_lo, n_f if f is None else f, f is not None, osm.get("bus_fwd"), -1, osm.get("turns_fwd")),
                (c1 + in_hi, hi, n_k if k is None else k, k is not None, osm.get("bus_back"), 1, osm.get("turns_back")))
    else:
        with_it = oneway == "FT"
        dirs = ((lo, hi, osm.get("lanes"), False, osm.get("bus_fwd") or osm.get("bus_back"), -1 if with_it else 1,
                 osm.get("turns_fwd" if with_it else "turns_back")),)
    for a, b, n_osm, exact, bus, right_sign, arrows in dirs:
        n = int(n_osm) if exact else lane_count(b - a, n_osm)
        w = (b - a) / n
        arrows = arrows if arrows and len(arrows) == n else (0,) * n        # one per lane, the driver's left to right
        turning = [bool(x) and not x & THROUGH for x in arrows]
        for k in range(1, n):
            # the lanes either side of this line, counted from the driver's left
            j = n - k if right_sign < 0 else k
            lines.append({"off": a + k * w, "style": DASHED, "width": S["line_m"], "kind": "lane", "rule": 1,
                          "dir": -right_sign, "turn": turning[j - 1] or turning[j]})
        for j, x in enumerate(arrows):
            if turning[j]:               # none in a lane that also goes ahead: the photos show no arrow there
                lines.append({"off": b - (j + 0.5) * w if right_sign < 0 else a + (j + 0.5) * w, "style": ARROW + x,
                              "width": H["arrow_box_m"], "kind": "arrow", "rule": 1, "dir": -right_sign,
                              "rev": right_sign > 0})
        for sgn, side in ((1, left), (-1, right)):
            # sharrows down the middle of the lane nearest the side they are recorded on, at least sharrow_clear_m
            # from the parked cars or the curb where the lane is wide enough
            if side.sharrow and middle != sgn and (not two_way or sgn == right_sign):
                in_ = min(max(w / 2, S["sharrow_clear_m"]), w - S["sharrow_m"] / 2)
                lines.append({"off": a + in_ if sgn < 0 else b - in_, "style": SHARROW, "width": S["sharrow_m"],
                              "kind": "sharrow", "rule": 1, "rev": side.rev})
        if bus and n >= 2:
            # the right-hand lane in the direction of travel: next to `a` going forward (right_sign -1), else `b`
            inner = a + w if right_sign < 0 else b - w
            near = a if right_sign < 0 else b
            lines = [ln for ln in lines if not (ln["kind"] == "lane" and abs(ln["off"] - inner) < 1e-6)]
            lines.append({"off": inner, "style": SOLID, "width": 2 * S["line_m"], "kind": "bus", "rule": 0})
            lines.append({"off": (inner + near) / 2, "style": RED, "width": abs(inner - near) - 0.3, "kind": "red",
                          "rule": 0})
    return lines


def lanes_of(p: Plan, one_way: bool) -> dict:
    """A plan (lane_plan.Plan) as the lane keys of cross_section's `osm`. On a one-way street the lanes both ways are
    all its own."""
    out = {"mid": p.mid, "median": p.median, "turns_fwd": p.turns_fwd, "turns_back": p.turns_back}
    if one_way:
        return {**out, "lanes": (p.fwd or 0) + (p.back or 0) or None}
    return {**out, "fwd": p.fwd or None, "back": p.back or None, "lanes": None}


def join_stretches(per: list[tuple[float, float, list[dict]]]) -> list[tuple[dict, float, float]]:
    """Each line along a segment with where it starts and ends, from the lines of its stretches (from, to, lines): a
    line that goes on unchanged into the next stretch is one line. Lines beside a turning lane and arrows stay the
    stretch's own."""
    out: list[list] = []
    live: dict[tuple, list] = {}
    for a, b, lines in per:
        now = {}
        for ln in lines:
            if ln["kind"] == "arrow" or ln.get("turn"):
                out.append([ln, a, b])
                continue
            key = (ln["kind"], ln["style"], round(ln["off"], 2), round(ln["width"], 3), ln["rule"], ln.get("rev", False),
                   ln.get("dir", 0))
            got = live.get(key)
            if got is not None and key not in now:
                got[2] = b
                now[key] = got
            else:
                out.append([ln, a, b])
                now[key] = out[-1]
        live = now
    return [tuple(x) for x in out]


def visible(plans: list[tuple[float, float, Plan]], a: float, b: float) -> list[tuple[float, float, Plan]]:
    """A segment's stretches where its lines are drawn, from `a` to `b`. One left with less than LANE_PLAN least_m of
    that is taken into its neighbour."""
    out = [[max(x0, a), min(x1, b), p] for x0, x1, p in plans if min(x1, b) > max(x0, a)]
    while len(out) > 1:
        k = min(range(len(out)), key=lambda k: out[k][1] - out[k][0])
        if out[k][1] - out[k][0] >= config.LANE_PLAN["least_m"]:
            break
        j = k - 1 if k and (k + 1 == len(out) or out[k - 1][1] - out[k - 1][0] >= out[k + 1][1] - out[k + 1][0]) else k + 1
        out[j][0], out[j][1] = min(out[j][0], out[k][0]), max(out[j][1], out[k][1])
        del out[k]
    return [tuple(q) for q in out]


def only(x: list):
    """The one item of a list, None where there is none or more than one (a painted median has two centre lines)."""
    return x[0] if len(x) == 1 else None


def centre_knots(cs: list[tuple[float, float, float, int]], taper: float) -> list[list[tuple[float, float]]]:
    """The centre line's course along a segment, as lists of (distance, offset): `cs` holds each stretch's (from, to,
    offset, lanes). Where two touching stretches have it in different places it moves over across `taper` metres (at
    most half the stretch) in the one with fewer lanes, so it has arrived where the turning lane is whole."""
    out: list[list[tuple[float, float]]] = []
    for k, (a, b, off, n) in enumerate(cs):
        p = cs[k - 1] if k and abs(cs[k - 1][1] - a) < 1e-6 else None
        q = cs[k + 1] if k + 1 < len(cs) and abs(cs[k + 1][0] - b) < 1e-6 else None
        r = min(taper, (b - a) / 2)
        s0, s1 = a, b
        if p is None:
            out.append([(a, off)])
        elif n < p[3]:
            s0 = a + r
            out[-1].append((s0, off))
        else:
            out[-1].append((a, off))
        if q is not None and n <= q[3]:
            s1 = b - r
            out[-1].append((s1, off))
        else:
            out[-1].append((s1, off))
    return out


def along_knots(g: LineString, knots: list[tuple[float, float]], shift: float = 0.0, dz=None) -> LineString | None:
    """A line along g whose offset to its left runs from knot to knot (`centre_knots`)."""
    s, o = np.array(knots, dtype="float64").T
    if s[-1] - s[0] < 1.0:
        return None
    if np.ptp(o) < 1e-3:
        return along(g, s[0], s[-1], o[0] + shift, dz)
    at = [np.r_[s]] + [np.arange(a, b, 4.0) for a, b, x, y in zip(s[:-1], s[1:], o[:-1], o[1:]) if abs(x - y) > 1e-3]
    v = shapely.line_locate_point(g, shapely.points(shapely.get_coordinates(g)))      # the street's own bends
    at = np.unique(np.concatenate(at + [v[(v > s[0]) & (v < s[-1])]]))
    off = np.interp(at, s, o) + shift + (np.asarray(dz(at)) if dz is not None else 0.0)
    pts = []
    for x, d in zip(at, off):
        p, t = frame_at(g, float(x))
        pts.append(p + np.array([-t[1], t[0]]) * d)
    return LineString(pts)


def on_strip(knots: list[tuple[float, float]], hl: float, hr: float, dz=None) -> list[tuple[float, float]]:
    """A traced line's knots, held inside the drawn roadway where the strip bends toward a neighbouring piece (`dz`)."""
    if dz is None:
        return knots
    s, o = np.array(knots, dtype="float64").T
    at = np.unique(np.concatenate([s, np.arange(s[0], s[-1], 3.0)]))
    move, inset = np.asarray(dz(at)), config.MARKINGS_HIGHWAY["edge_inset_m"]
    off = np.clip(np.interp(at, s, o), move - hr + inset, np.maximum(move + hl - inset, move - hr + inset))
    line = shapely.LineString(np.c_[at, off]).simplify(0.05)
    return [tuple(q) for q in shapely.get_coordinates(line)]


def approach(ln: dict, x0: float, x1: float, a: float, b: float, signal: tuple[bool, bool],
             stops: tuple[bool, bool]) -> list[tuple[dict, float, float]]:
    """A lane line's pieces near the junction its traffic comes to: solid from `solid_approach_m` back at a signal, and
    beside a turning lane from the lane's own start (`solid_turn_max_m` at most) at any junction with a control; broken
    before that. `a` and `b` are where the street's lines stop, `x0` and `x1` this line's own ends."""
    end = 1 if ln["dir"] > 0 else 0
    if not (x1 >= b - 0.01 if end else x0 <= a + 0.01) or not (signal[end] or (ln.get("turn") and stops[end])):
        return [(ln, x0, x1)]
    far = min(H["solid_turn_max_m"], max(H["solid_approach_m"], x1 - x0)) if ln.get("turn") else H["solid_approach_m"]
    solid = {**ln, "style": SOLID}
    if x1 - x0 <= far + S["dash_m"]:
        return [(solid, x0, x1)]
    return [(ln, x0, x1 - far), (solid, x1 - far, x1)] if end else [(solid, x0, x0 + far), (ln, x0 + far, x1)]


def on_track(g, env_tree, env_parts) -> bool:
    """Whether trolley rails run along the street: in a photo they look like painted lines, so the trace is not used."""
    near = env_tree.query(g, predicate="intersects") if len(env_parts) else []
    return bool(sum(env_parts[k].intersection(g.buffer(3.0)).length for k in near) > g.length)


def between_tracks(g: LineString, trace: list[dict], a: float, b: float, env_tree, env_parts) -> float | None:
    """Where a trolley street's traced yellow line runs, metres left of the City's line: the one clear of both tracks'
    swept paths along most of its length, for a rail reads as paint; None where there is none."""
    best = None
    for ln in trace:
        p = ln["pts"]
        if ln["color"] != "yellow" or ln["conf"] < config.MARKINGS_TRACED["line_conf"]:
            continue
        geo = along_knots(g, [tuple(q) for q in p])
        if geo is None or np.ptp(p[:, 0]) < config.MARKINGS_TRACED["track_share"] * (b - a):
            continue
        near = env_tree.query(geo, predicate="intersects")
        inside = shapely.intersection(geo, shapely.union_all(env_parts[near])).length if len(near) else 0.0
        if inside < 0.5 * geo.length and (best is None or geo.length > best[0]):
            best = (geo.length, float(np.median(p[:, 1])))
    return None if best is None else best[1]


TRACED_OVER = ("centre", "lane", "park", "median edge", "median stripe")


def traced_lines(lines: list[tuple], trace: list[dict], a: float, b: float, hl: float, hr: float, oneway: str,
                 stats: Counter, every: float | None = None, median: bool = True, seen_at: list[float] | None = None) -> list[tuple]:
    """A block's lines with those by rule replaced by the traced ones where these account for the street
    (pipeline/traced.py). The bike lanes, buffers, and bus lanes the City and OSM record stay; an arrow moves to the
    middle of the traced lane it falls in, and is left out where it falls in none."""
    two_way = oneway not in ("FT", "TF")
    double = 2 * S["line_m"] + H["double_gap_m"]
    found = traced.plausible(traced.tidy(trace, a, b, hl, hr), oneway, hl, hr, b - a, median, seen_at)
    rule = sum((q[2] - q[1] if len(q) == 3 else q[1][-1][0] - q[1][0][0]) / (b - a)
               for q in lines if q[0]["kind"] in ("centre", "lane", "park"))
    if not traced.usable(found, a, b, two_way, round(rule)):
        stats["traced_not_used"] += 1
        return lines
    bands = [(q[0]["off"] - q[0]["width"] / 2 - config.MARKINGS_TRACED["band_m"],
              q[0]["off"] + q[0]["width"] / 2 + config.MARKINGS_TRACED["band_m"]) for q in lines if q[0]["kind"] in ("bike", "buffer")]
    out = [q for q in lines if q[0]["kind"] not in (*TRACED_OVER, "arrow")]
    for q in lines:
        if q[0]["kind"] == "arrow":
            off = traced.between(found, (q[1] + q[2]) / 2, q[0]["off"])
            if off is not None:
                out.append(({**q[0], "off": off}, q[1], q[2]))
    for ln in found:
        p = ln["pts"]
        mid = float(np.median(p[:, 1]))
        if ln["color"] == "white" and any(x <= mid <= y for x, y in bands):
            continue
        s = float(p[:, 0].mean())
        pair = traced.turning_lane(found, s) if two_way and ln["color"] == "yellow" else None
        rev = False
        if ln["color"] == "white":
            style, width = (SOLID if ln["kind"] == "solid" else DASHED), S["line_m"]
        elif pair:                   # a middle turning lane's edge, solid toward the traffic
            style, width, rev = TURN_EDGE, double, abs(traced.at(ln, s) - pair[0]) < 0.01
        else:
            style, width = (CENTRE, double) if two_way or ln["double"] else (YELLOW, S["line_m"])
        out.append(({"off": 0.0, "style": style, "width": width, "kind": "traced", "rule": 0, "rev": rev, "year": ln["year"]},
                    [tuple(q) for q in p]))
        if not two_way and ln["color"] == "yellow":
            strips = edge_strip(p, hl if oneway == "FT" else -hr, oneway, every)
            stats["striped_edges"] += bool(strips)
            out += [({"off": 0.0, "style": YELLOW, "width": H["median_stripe_m"], "kind": "edge stripe", "rule": 1}, k) for k in strips]
    stats["traced_blocks"] += 1
    stats["traced_m"] += b - a
    return out


def edge_strip(p: np.ndarray, kerb: float, oneway: str, every: float | None) -> list[list[tuple[float, float]]]:
    """The yellow diagonals between a one-way roadway's traced yellow line `p` and the median at `kerb`, where the strip
    is wide enough: `every` metres where that was read from the photo, else in groups as in a painted median. Each
    reaches the line at its downstream end."""
    inset = config.MARKINGS_HIGHWAY["edge_inset_m"]
    room = lambda s: abs(kerb - float(np.interp(s, *p.T))) - inset   # noqa: E731
    x0, x1 = float(p[0, 0]), float(p[-1, 0])
    wide = float(np.median([room(s) for s in np.linspace(x0, x1, 20)]))
    at = [s for s, _ in stripe_places(x0, x1, wide)] if every is None else np.arange(x0 + every / 2, x1 - wide, every)
    edge = kerb - np.sign(kerb) * inset
    out = []
    for s in at:
        w = room(s + wide / 2)
        if w >= config.MARKINGS_TRACED["strip_m"]:
            on_line = s + w if oneway == "FT" else s
            knots = [(on_line, float(np.interp(on_line, *p.T))), (s if oneway == "FT" else s + w, edge)]
            out.append(sorted(knots))
    return out


def stripe_places(x0: float, x1: float, across: float) -> list[tuple[float, float]]:
    """Where a painted median's diagonals run, as (from, to) along the street: a group near each end, or one group in
    the middle of a short median. Each leans one median width over its length."""
    n, step = H["median_stripes"], H["median_stripe_apart_m"]
    size, back = (n - 1) * step + across, H["median_back_m"]
    if x1 - x0 < size + 4.0:
        return []
    at = [x0 + back, x1 - back - size] if x1 - x0 >= 3 * (back + size) else [(x0 + x1 - size) / 2]
    return [(s + q * step, s + q * step + across) for s in at for q in range(n)]


def arrow_places(d: int, x0: float, x1: float, a: float, b: float, stops: tuple[bool, bool]) -> list[tuple[float, float]]:
    """Where a turning lane's arrow lies along the street: `arrow_back_m` short of where its lines stop. None in a lane
    that does not reach a junction with a control, or is too short for one."""
    end = 1 if d > 0 else 0
    if not stops[end] or not (x1 >= b - 0.01 if end else x0 <= a + 0.01):
        return []
    size = S["arrow_m"]
    if x1 - x0 < size + 2.0:
        return []
    q = min(H["arrow_back_m"], x1 - x0 - size)
    return [(x1 - q - size, x1 - q) if end else (x0 + q, x0 + q + size)]


def facing_places(d: int, x0: float, x1: float) -> list[tuple[float, float]]:
    """Where a middle turning lane's arrows for one direction (`d`) lie: a pair of facing arrows near each end of the
    lane, or one pair in the middle of a lane too short for two. Each direction's arrow is the nearer to its driver."""
    size, gap = S["arrow_m"], H["facing_gap_m"]
    pair = 2 * size + gap
    if x1 - x0 < pair + 6.0:
        return []
    back = H["facing_back_m"]
    at = [x0 + back, x1 - back - pair] if x1 - x0 >= 2 * (back + pair) + H["facing_apart_m"] else [(x0 + x1 - pair) / 2]
    return [(s, s + size) if d > 0 else (s + size + gap, s + pair) for s in at]


def median_side(keep: gpd.GeoDataFrame, width: np.ndarray) -> dict[int, int]:
    """The one-way carriageways of divided roads (classes MARKINGS_CLASSES) whose driver's left faces the other
    carriageway: segment -> that side (1 left of the drawn direction, -1 right). divided.twins finds the pair."""
    from .divided import twins
    one = np.isin(keep.oneway.values, ("FT", "TF")) & keep["class"].isin((1, *config.MARKINGS_CLASSES)).values & np.isfinite(width)
    tw = twins(keep.geometry.values, keep.stname.values, one)
    out = {}
    for i, j, side in zip(tw.i, tw.j, tw.side):
        if int(keep["class"].values[i]) in config.MARKINGS_CLASSES and side == (1 if keep.oneway.values[i] == "FT" else -1):
            g, h = keep.geometry.values[i], keep.geometry.values[j]
            m = g.interpolate(0.5, normalized=True)
            same = float(frame_at(g, g.length / 2)[1] @ frame_at(h, h.project(m))[1]) > 0
            # only where the other runs the other way: two roadways of one direction (the Boulevard's inner and outer)
            # have a white line between them
            if (keep.oneway.values[i] == keep.oneway.values[j]) != same:
                out[int(i)] = int(side)
    return out


def yellow_places(keep: gpd.GeoDataFrame, width: np.ndarray) -> dict[int, int]:
    """The streets a yellow line may be painted on: 0 for a centre line (a two-way street), else the side of the drawn
    direction the median lies on (`median_side`)."""
    from .streets import cars_one_way
    cars, single = cars_one_way(), osm_stretches(keep)[1]
    runs = np.array([cars.get(int(s), single.get(i, str(o))) for i, (s, o) in enumerate(zip(keep.seg_id.values, keep.oneway.values))])
    ok = keep["class"].isin(config.MARKINGS_CLASSES).values & np.isfinite(width)
    out = {int(i): 0 for i in np.flatnonzero(ok & ~np.isin(runs, ("FT", "TF")))}
    return {**out, **median_side(keep.assign(oneway=runs), width)}


def edge_inset(shoulder: float | None) -> float:
    """How far an expressway's or a ramp's edge lines stand in from its drawn edges: at its shoulders' inner edges."""
    least = config.MARKINGS_HIGHWAY["edge_inset_m"]
    return least if shoulder is None or not np.isfinite(shoulder) else max(least, shoulder)


def highway_gores(keep: gpd.GeoDataFrame, width: np.ndarray, lanes: dict[int, tuple[float, float]]) -> tuple[dict, dict, Counter]:
    """gores.fork_gores on the drawn expressways and ramps."""
    from .gores import fork_gores
    from .network import _ends
    lines = keep.geometry.values
    hw = np.isin(keep["class"].values.astype(int), config.MARKINGS_HIGHWAY["classes"]) & np.isfinite(width)
    inset = np.array([edge_inset(lanes.get(int(s), (np.nan, np.nan))[1]) for s in keep.seg_id.values])
    shift = keep["shift"].values.astype("float64")

    def offset(i: int):
        dz = shift_delta(keep, i, lines[i])
        return lambda s: shift[i] + (np.asarray(dz(s)) if dz is not None else np.zeros(len(s)))
    ends = _ends(lines, config.FORK_SHIFT["probe_m"], config.CENTRE_SHIFT["node_tol_m"], hw)
    return fork_gores(lines, keep.oneway.astype(str).values, width, inset, offset, ends)


def highway_section(width: float, cls: int, oneway: str, osm: dict | None, shoulder: float | None = None) -> list[dict]:
    """The lines along an expressway (roads cls 1) or a ramp (cls 6), as offsets from its centreline (positive to the
    left of its digitized direction), in the dicts `cross_section` returns. MUTCD 11th edition 3B.09: a right edge line is
    solid white, and the left edge line of a one-way roadway (one carriageway of a divided road, a ramp) solid yellow;
    a two-way roadway has white edges and a double yellow centre line. Edge lines sit MARKINGS_HIGHWAY edge_inset_m in
    from the drawn edges; lane lines (dashed white) divide the travel span between them into the OSM lane count where
    OSM has one (recorded), else the span over MARKINGS_HIGHWAY lane_m (# heuristic, by rule). Edge lines are recorded
    on expressways, which the MUTCD requires them on (3B.10), and by rule on ramps. `shoulder`: where the width is
    the OSM lanes' plus shoulders (network.highway_lanes), the edge lines stand at the shoulders' inner edges, so the
    lanes between them are the lanes the width was made of."""
    HW = config.MARKINGS_HIGHWAY
    osm = osm or {}
    half = width / 2 - edge_inset(shoulder)
    edge_rule = 0 if cls in HW["edge_required"] else 1
    line = lambda off, style, kind, rule, w=S["line_m"]: {"off": off, "style": style, "width": w, "kind": kind, "rule": rule}  # noqa: E731
    if half < 1.0:
        return []
    one = oneway in ("FT", "TF")
    lines = []
    if one:
        left = 1.0 if oneway == "FT" else -1.0       # the driver's left, as an offset sign
        lines += [line(left * half, YELLOW, "edge", edge_rule), line(-left * half, SOLID, "edge", edge_rule)]
        dirs = ((-half, half, osm.get("lanes")),)
    else:
        lines += [line(half, SOLID, "edge", edge_rule), line(-half, SOLID, "edge", edge_rule),
                  line(0.0, CENTRE, "centre", 1, 2 * S["line_m"] + H["double_gap_m"])]
        fwd, back, total = osm.get("fwd"), osm.get("back"), osm.get("lanes")
        if fwd is None and back is None and total is not None and np.isfinite(total):
            fwd = back = total / 2
        dirs = ((-half, 0.0, fwd), (0.0, half, back))
    for a, b, n_osm in dirs:
        span = b - a
        recorded = n_osm is not None and np.isfinite(n_osm) and n_osm >= 1
        n = min(int(n_osm), max(1, int(span // H["lane_min_m"]))) if recorded else max(1, int(span // HW["lane_m"]))
        for k in range(1, n):
            lines.append(line(a + k * span / n, DASHED, "lane", 0 if recorded else 1))
    return lines


def carriageway_pairs(keep: gpd.GeoDataFrame, width: np.ndarray) -> dict[int, float]:
    """Streets the centreline carries as two one-way carriageways closer together than the street is wide (Broad
    Street south of City Hall): each segment's partner's offset at its midpoint (positive to its left), where the
    partner has the same name, runs the other way, and lies within the segment's drawn width."""
    tree = shapely.STRtree(keep.geometry.values)
    out = {}
    one = np.isin(keep.oneway.values, ("FT", "TF"))
    for i in np.flatnonzero(one):
        g = keep.geometry.values[i]
        if g is None or g.length < 5 or not np.isfinite(width[i]):
            continue
        p, t = frame_at(g, g.length / 2)
        n = np.array([-t[1], t[0]])
        best = None
        for j in tree.query(Point(p).buffer(width[i])):
            if j == i or not one[j] or keep.stname.values[j] != keep.stname.values[i]:
                continue
            h = keep.geometry.values[j]
            q = h.interpolate(h.project(Point(p)))
            _, u = frame_at(h, h.project(Point(p)))
            fwd_same = (keep.oneway.values[i] == keep.oneway.values[j]) == (float(np.dot(t, u)) > 0)
            if fwd_same or abs(float(np.dot(t, u))) < 0.9:
                continue
            d = float(np.dot(np.array([q.x, q.y]) - p, n))
            if 0.5 < abs(d) < width[i] and (best is None or abs(d) < abs(best)):
                best = d
        if best is not None:
            out[int(i)] = best
    return out


def one_record_per_crossing(cx: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, int]:
    """OSM maps many crossings twice: a `highway=crossing` node on the road and a `footway=crossing` way through it.
    Each would take a band of its own (a junction's band takes one, the other is drawn as a mid-block crossing a few
    metres away). A way with a crossing node on it (within 1 m) is folded into the node, which takes the way's
    `crossing` and `markings` where it has none, and the way's line (`line`, None for a node no way runs through; a way
    with no node on it keeps its own line), along which the crosswalk is drawn (`way_band`). Returns the records and
    how many ways were folded."""
    nodes = cx[cx.geometry.geom_type == "Point"]
    ways = cx[cx.geometry.geom_type != "Point"]
    out = cx.copy()
    out["line"] = pd.Series([g if g.geom_type != "Point" else None for g in cx.geometry.values], index=cx.index,
                            dtype=object)
    if nodes.empty or ways.empty:
        return out.reset_index(drop=True), 0
    m = 1.0 / 111_000          # 1 m in degrees of latitude; the extract is in lon/lat
    tree = shapely.STRtree(nodes.geometry.values)
    wi, ni = tree.query(ways.geometry.values, predicate="dwithin", distance=m)
    first = ~pd.Index(ni).duplicated()          # a node two ways run through (rare) takes the first way's line
    out.loc[nodes.index[ni[first]], "line"] = pd.Series(list(ways.geometry.values[wi[first]]),
                                                        index=nodes.index[ni[first]], dtype=object)
    for col in ("crossing", "markings"):
        fill = pd.Series(ways[col].values[wi], index=nodes.index[ni]).dropna()
        fill = fill[~fill.index.duplicated()]
        hole = out.loc[fill.index, col].isna()
        out.loc[fill.index[hole.values], col] = fill[hole.values].values
    drop = ways.index[np.unique(wi)]
    return out.drop(index=drop).reset_index(drop=True), len(drop)


def stated(mk) -> bool:
    """Whether an OSM crossing's `crossing:markings` says what is painted (zebra, lines, ladder), not only that
    something is (`yes`) or nothing (missing)."""
    return isinstance(mk, str) and mk not in ("yes", "no")


def merge_crosswalks(cands: list[dict], names, gap_m: float | None = None) -> tuple[list[dict], Counter]:
    """One crosswalk per crossing. Crosswalks are drawn per segment end, so where a diagonal street splits a street
    into short segments between nodes a few metres apart (E Passyunk Ave at Washington Ave), or an OSM crossing is
    taken by one band and its neighbour falls back to the rule, one crossing gets two bands. Bands across the same
    street (`names` of their segments) that run the same way, whose centres lie within a band's width plus `gap_m`
    along the street and within half the shorter band across it, are one crossing (# heuristic,
    MARKINGS_HEURISTIC crosswalk_merge_gap_m). A mid-block OSM crossing (`node` -1) and a junction's band are one
    crossing within `crossing_snap_m` along the street, the distance at which a band takes an OSM crossing. The one kept is, in order: recorded by OSM (an OSM crossing marked
    `unmarked` keeps the crossing unpainted), then one whose record states how it is painted (`stated`: a record
    without it is drawn as two lines by default), then the longer band. `cands` hold `geom` (the band), `rec` (its row;
    rec[4] is rule, rec[7] the segment, rec[0] the style or None), and `osm`. Returns the kept candidates and counts of
    what was dropped, by whether the merged bands came from one node or two."""
    gap = H["crosswalk_merge_gap_m"] if gap_m is None else gap_m
    if not cands:
        return [], Counter()
    a = np.array([np.asarray(c["geom"].coords)[[0, -1]] for c in cands])      # (n, 2 ends, xy)
    mid = a.mean(axis=1)
    d = a[:, 1] - a[:, 0]
    ln = np.hypot(d[:, 0], d[:, 1])
    d = d / np.maximum(ln, 1e-9)[:, None]
    nm = np.array([names[c["rec"][7]] for c in cands], dtype=object)
    reach = H["crosswalk_m"] + gap
    tree = shapely.STRtree([Point(p) for p in mid])
    parent = list(range(len(cands)))

    def root(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k
    for k in range(len(cands)):
        if nm[k] is None:
            continue
        for j in tree.query(Point(mid[k]).buffer(max(reach, H["crossing_snap_m"], ln[k] / 2))):
            if j <= k or nm[j] != nm[k] or abs(float(d[k] @ d[j])) < math.cos(math.radians(35)):
                continue
            v = mid[j] - mid[k]
            along = abs(float(v @ np.array([-d[k, 1], d[k, 0]])))
            across_ = abs(float(v @ d[k]))
            # an OSM crossing left over after the junctions took theirs, within the snap of a junction's band on the
            # same street, is that junction's crossing mapped twice (OSM puts one per carriageway on a skewed corner)
            one_mid = (cands[k]["node"] == -1) != (cands[j]["node"] == -1)
            if along < (H["crossing_snap_m"] if one_mid else reach) and across_ < 0.5 * min(ln[k], ln[j]):
                parent[root(j)] = root(k)
    groups = defaultdict(list)
    for k in range(len(cands)):
        groups[root(k)].append(k)
    kept, dropped = [], Counter()
    for ks in groups.values():
        best = max(ks, key=lambda k: (cands[k]["osm"], cands[k].get("tagged", False), ln[k], -k))
        kept.append(cands[best])
        if len(ks) > 1:
            nodes = {cands[k]["node"] for k in ks}
            kind = "one node" if len(nodes) == 1 else "mid-block" if -1 in nodes else "nearby nodes"
            painted = sum(1 for k in ks if k != best and cands[k]["rec"][0])
            dropped[kind] += painted
            dropped["crossings"] += 1
    return kept, dropped


# --------------------------------------------------------------------------------------------------------------------
# Inputs
# --------------------------------------------------------------------------------------------------------------------

_ROAD_SRC: list[int] = []
_STRIPS: list[tuple[int, LineString, float]] = []
_STRIP_TREE: dict = {}     # (segment, roads path, drawn width), from load_streets
DRAPED = -9999.0          # terrain_profiles: a vertex that drapes on the ground of its year
PROFILE_STEP_M = 8.0      # marking vertices on a profiled street, at most this far apart, to follow a deck's curve


def load_streets() -> tuple[gpd.GeoDataFrame, np.ndarray, np.ndarray, np.ndarray]:
    """The roads layer's segments in its own order (network.export_streets), in scene metres, with each segment's
    drawn width, start year, and end year read back from data/scene/roads.*, and how far its strip lies left of its
    centreline (`shift`, network.centre_shift)."""
    from .network import shift_paths, vertex_shift
    st = read_streets()
    keep = st[st["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
    sc = to_scene_xy(keep.geometry)
    # at-grade ramps beside a street, moved beside it by `pipeline network` (pipeline/ramp_merge.py)
    from .ramp_merge import read_geoms
    moved = read_geoms()
    if moved:
        sc = gpd.GeoSeries([moved.get(int(sid), g) for sid, g in zip(keep.seg_id.values, sc.values)])
    sc = as_drawn(keep, sc)
    pos, starts, src = paths(sc.values, simplify_m=0.5)
    shift = np.zeros(len(keep))
    sh_a, sh_b = shift.copy(), shift.copy()
    if (SCENE / "road_shift.parquet").exists():
        t = pd.read_parquet(SCENE / "road_shift.parquet").drop_duplicates("seg_id").set_index("seg_id")
        shift = keep.seg_id.map(t.shift_m).fillna(0.0).values.astype("float64")
        sh_a, sh_b = shift.copy(), shift.copy()
    blend = np.full(len(keep), np.nan)
    if (SCENE / "road_shift.parquet").exists() and "shift_a_m" in t:    # shift at the ends (network.join_shift, fork_shift)
        sh_a = keep.seg_id.map(t.shift_a_m).fillna(0.0).values.astype("float64")
        sh_b = keep.seg_id.map(t.shift_b_m).fillna(0.0).values.astype("float64")
        if "blend_m" in t:
            blend = keep.seg_id.map(t.blend_m).values.astype("float64")
    seg_len = to_scene_xy(keep.geometry).length.values
    at_vertex = vertex_shift(pos, starts, src, shift, sh_a, sh_b, seg_len, blend)
    turns = strip_turns(pos, starts, src, at_vertex, sc.length.values)
    pos = shift_paths(pos, starts, shift[src], at_vertex)
    man, arr = read_layer(SCENE, "roads")
    if man["count"] != len(starts) - 1 or not np.allclose(arr["positions"][:200], pos[:200], atol=0.01):
        raise SystemExit("markings: roads.* does not match streets.geojson; run `pipeline network` first")
    width = np.full(len(keep), np.nan)
    start = np.full(len(keep), np.nan)
    gone = np.full(len(keep), np.nan)
    width[src[::-1]] = arr["width"][::-1]          # the first path of each segment wins
    start[src[::-1]] = arr["start"][::-1]
    gone[src[::-1]] = arr["end"][::-1]           # a marking goes with its street
    keep = gpd.GeoDataFrame(keep.drop(columns="geometry"), geometry=sc.values)
    keep["shift"] = shift
    keep["shift_a"] = sh_a
    keep["shift_b"] = sh_b
    keep["shift_blend"] = blend
    keep["shift_turns"] = turns
    if (SCENE / "road_shift.parquet").exists() and "fork_m" in t:
        for c in ("fork", "fork_a", "fork_b"):
            keep[c] = keep.seg_id.map(t[c + "_m"]).fillna(0.0).values.astype("float64")
    _ROAD_SRC[:] = list(src)       # roads path -> segment, for the terrain profiles (profile_z)
    # the drawn strips, as the roads layer draws them (flat ends), for clipping crosswalks along OSM's ways
    xy = arr["positions"].reshape(-1, 2).astype("float64")
    _STRIPS[:] = [(int(src[k]), shapely.LineString(xy[arr["startIndices"][k]:arr["startIndices"][k + 1]]),
                   float(arr["width"][k])) for k in range(man["count"])
                  if arr["startIndices"][k + 1] - arr["startIndices"][k] >= 2]
    return keep, width, start, gone


def as_drawn(keep: gpd.GeoDataFrame, sc: gpd.GeoSeries) -> gpd.GeoSeries:
    """The lines that data/manual/road_lines.yaml puts right, where the drawn roads took them; where the roads layer
    still has the City's own line, that one: paint lies on the pavement the scene draws."""
    right = [s for s, r in road_lines().items() if r.get("line")]
    fixed = np.flatnonzero(keep.seg_id.astype(int).isin(right))
    if not len(fixed):
        return sc
    st = read_streets(city_lines=True)
    st = st[st.seg_id.isin(keep.seg_id.values[fixed])].drop_duplicates("seg_id").set_index("seg_id")
    city = dict(zip(st.index.astype(int), to_scene_xy(st.geometry).values))
    _, arr = read_layer(SCENE, "roads")
    ends, xy = arr["startIndices"], arr["positions"].reshape(-1, 2).astype("float64")
    tree = shapely.STRtree([shapely.LineString(xy[a:b]) if b - a > 1 else None for a, b in zip(ends, ends[1:])])
    out = sc.values.copy()
    for i in fixed:
        c = city[int(keep.seg_id.values[i])]
        far = [min((shapely.hausdorff_distance(g, tree.geometries[j]) for j in tree.query(g)), default=np.inf) for g in (sc.values[i], c)]
        if far[1] < far[0]:
            out[i] = c
    return gpd.GeoSeries(out, index=sc.index, crs=sc.crs)


def strip_turns(pos: np.ndarray, starts: np.ndarray, src: np.ndarray, at_vertex: np.ndarray, length: np.ndarray) -> list:
    """Per segment, the arc lengths of its drawn path's vertices and the strip's shift at each. The roads layer moves
    a path's vertices only, so between two of them the strip's shift runs straight, however far apart they lie."""
    xy = pos.reshape(-1, 2).astype("float64")
    out: list = [None] * len(length)
    parts = Counter(int(i) for i in src)
    for k, i in enumerate(src):
        if parts[int(i)] > 1:                        # a segment in several paths keeps the profile itself
            continue
        a, b = int(starts[k]), int(starts[k + 1])
        s = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(xy[a:b], axis=0).T))])
        out[int(i)] = (s * (length[i] / s[-1]) if s[-1] > 0 else s, at_vertex[a:b].astype("float64"))
    return out


def osm_by_segment(keep: gpd.GeoDataFrame, highways: tuple | None = None, link: np.ndarray | None = None) -> dict[int, dict]:
    """The OSM way along each segment (# heuristic: the nearest within 10 m of its midpoint whose bearing is within
    25 degrees), with its lanes per direction in the segment's own direction. A two-way City segment that OSM maps as
    two one-way carriageways takes one direction from each (the other within 20 m, running the other way). `highways`:
    only ways of these OSM highway classes (the expressways' lanes, network.highway_lanes). `link`, per segment: is it
    a ramp; a ramp takes the nearest `*_link` way within the 10 m and an expressway the nearest other, where there is
    one (a one-lane ramp parting from an expressway runs nearer the City's centreline than the expressway's own way)."""
    w = gpd.read_parquet(RAW / "osm_markings_ways.parquet")
    w = w[w.geometry.geom_type == "LineString"]
    if highways is not None:
        w = w[w.highway.isin(highways)]
    w = w.reset_index(drop=True)
    ws = to_scene_xy(w.geometry).values
    tree = shapely.STRtree(ws)
    num = lambda v: float(v) if isinstance(v, str) and v.replace(".", "", 1).isdigit() else None   # noqa: E731

    def bus_last(v) -> bool:
        return isinstance(v, str) and v.split("|")[-1] == "designated"

    out = {}
    oneway_osm = lambda r: r.oneway in ("yes", "-1")   # noqa: E731
    for i, g in enumerate(keep.geometry.values):
        if g is None or g.length < 1:
            continue
        m = g.interpolate(0.5, normalized=True)
        a, b = g.interpolate(max(0, g.length / 2 - 3)), g.interpolate(min(g.length, g.length / 2 + 3))
        t = np.array([b.x - a.x, b.y - a.y]); t /= max(np.hypot(*t), 1e-9)
        cands = []
        for j in tree.query(m.buffer(20.0)):
            wj = ws[j]
            s = wj.project(m)
            p, q = wj.interpolate(max(0, s - 3)), wj.interpolate(min(wj.length, s + 3))
            u = np.array([q.x - p.x, q.y - p.y]); u /= max(np.hypot(*u), 1e-9)
            c = float(np.dot(t, u))
            if abs(c) >= math.cos(math.radians(25)):
                cands.append((wj.distance(m), j, c > 0))
        cands.sort()
        if not cands or cands[0][0] > 10.0:
            continue
        if link is not None:
            own = [c for c in cands if c[0] <= 10.0 and str(w.highway.values[c[1]]).endswith("_link") == bool(link[i])]
            if own:
                cands = own + [c for c in cands if c not in own]
        d0, j0, same0 = cands[0]
        r = w.iloc[j0]
        if r.oneway == "-1":
            same0 = not same0
        if oneway_osm(r) and keep.oneway.values[i] not in ("FT", "TF"):
            # a two-way street OSM maps as two one-way carriageways: the other one runs the other way, close by
            other = next(((d, j, sm if w.oneway.values[j] != "-1" else not sm) for d, j, sm in cands[1:]
                          if oneway_osm(w.iloc[j]) and (sm if w.oneway.values[j] != "-1" else not sm) != same0), None)
            n0 = num(r.lanes)
            n1 = num(w.lanes.values[other[1]]) if other else None
            bus0, bus1 = bus_last(r.bus_lanes), bus_last(w.bus_lanes.values[other[1]]) if other else False
            fwd, back = (n0, n1) if same0 else (n1, n0)
            bf, bb = (bus0, bus1) if same0 else (bus1, bus0)
            out[i] = {"lanes": None if fwd is None or back is None else fwd + back, "fwd": fwd, "back": back,
                      "bus_fwd": bf, "bus_back": bb, "markings": None, "osm": int(r.osm_id)}
            continue
        f, bk = num(r.lanes_forward), num(r.lanes_backward)
        bf, bb = bus_last(r.bus_lanes_forward), bus_last(r.bus_lanes_backward)
        if oneway_osm(r) or (isinstance(r.bus_lanes, str) and not bf and not bb):
            bf, bb = bus_last(r.bus_lanes), False
        same = same0
        out[i] = {"lanes": num(r.lanes), "fwd": f if same else bk, "back": bk if same else f,
                  "bus_fwd": bf if same else bb, "bus_back": bb if same else bf,
                  "markings": r.lane_markings if isinstance(r.lane_markings, str) else None, "osm": int(r.osm_id)}
    return out


def node_controls() -> dict[int, str]:
    ic = gpd.read_file(RAW / "intersection_controls.geojson")
    return dict(zip(ic.node_id.astype(int), ic.stoptype))


class Carried(NamedTuple):
    """Where a street's lines carry on through a node (`carried_ends`)."""
    to: int                     # the segment it goes on as,
    end: int                    # ... and that one's end at the node
    mouths: frozenset           # the sides of the segment, 1 left and -1 right of its drawn direction, the other roads join on
    joining: tuple              # the other roads, as (segment, its end at the node)


def carried_ends(geoms, names, cls, oneway, fnode, tnode, live, ctrl) -> dict[tuple[int, int], Carried]:
    """The street ends where nothing crosses the street, so its lines carry on through the node: (segment, end 0 or 1)
    -> Carried. `live`: the segments drawn. # heuristic, config.MARKINGS_CARRY:
    - the node has no signal or stop (`ctrl`), and a road goes on within `turn_deg` of straight ahead, one of the same
      name first, both one-way or both two-way (where a two-way street parts into two roadways, its yellow line would
      meet a roadway's white ones);
    - every other road there is one-way, all of them lie on one side, and each only joins or leaves the street's near
      lanes: a ramp or expressway beside a one-way street at any angle, for there is no opposing traffic to cross; else
      one at `slip_deg` or less, and beside a two-way street on the right of the traffic it takes or brings."""
    C = config.MARKINGS_CARRY
    street = np.isin(cls, config.MARKINGS_CLASSES)
    one = np.isin(oneway, ("FT", "TF"))
    legs: dict[int, list] = defaultdict(list)
    for i, g in enumerate(geoms):
        if g is None or g.geom_type != "LineString" or g.length < 1.0:
            continue
        for end, node in ((0, fnode[i]), (1, tnode[i])):
            s = min(C["probe_m"], g.length)
            p = np.asarray(g.interpolate(0.0 if end == 0 else g.length).coords[0])
            v = np.asarray(g.interpolate(s if end == 0 else g.length - s).coords[0]) - p
            legs[int(node)].append((i, end, v / max(float(np.hypot(*v)), 1e-9)))
    cross = lambda u, v: float(u[0] * v[1] - u[1] * v[0])   # noqa: E731
    slip, turn = np.cos(np.radians(C["slip_deg"])), np.cos(np.radians(C["turn_deg"]))
    out: dict[tuple[int, int], Carried] = {}
    for node, q in legs.items():
        if len(q) < 3 or ctrl.get(node):
            continue
        pairs = [(names[a[0]] != names[b[0]], not (street[a[0]] and street[b[0]]), float(a[2] @ b[2]), x, y)
                 for x, a in enumerate(q) for y, b in enumerate(q[:x])
                 if a[0] != b[0] and live[a[0]] and live[b[0]] and (street[a[0]] or street[b[0]]) and a[2] @ b[2] <= -turn]
        if not pairs:
            continue
        *_, x, y = min(pairs)
        a, b, rest = q[x], q[y], [k for z, k in enumerate(q) if z not in (x, y)]
        way = (a[2] - b[2]) / np.hypot(*(a[2] - b[2]))          # the street's line through the node, toward a
        sides = {1 if cross(way, k[2]) > 0 else -1 for k in rest}
        both = one[a[0]] and one[b[0]]
        ok = len(sides) == 1 and one[a[0]] == one[b[0]]
        for i, end, u in rest:
            shallow = max(float(u @ a[2]), float(u @ b[2])) >= slip
            if not one[i] or not (shallow or (both and not street[i])):
                ok = False
            elif not both:
                goes = u if (oneway[i] == "FT") == (end == 0) else -u      # the way its traffic runs
                ahead = way if way @ goes > 0 else -way
                ok = ok and cross(ahead, u) < 0
        if not ok:
            continue
        for (i, end, u), (j, far, _) in ((a, b), (b, a)):
            if street[i]:
                along_ = u if end == 0 else -u
                flip = 1 if along_ @ way > 0 else -1
                out[(i, end)] = Carried(j, far, frozenset(flip * k for k in sides), tuple(k[:2] for k in rest))
    return out


def clip_line(line: tuple, lo: float, hi: float) -> tuple | None:
    """The part of a line, (line, from, to) or (line, knots), from `lo` to `hi` along the street; None where there is none.
    A mark that is not a line (an arrow, a stripe) is kept whole or left out."""
    ln, knots = line[0], line[1] if len(line) == 2 else None
    x0, x1 = line[1:] if knots is None else (knots[0][0], knots[-1][0])
    y0, y1 = max(x0, lo), min(x1, hi)
    if (y0, y1) == (x0, x1):
        return line
    if y1 - y0 < 1.0 or ln["kind"] in ("edge stripe", "median stripe", "arrow"):
        return None
    if knots is None:
        return ln, y0, y1
    s, o = np.array(knots, dtype="float64").T
    return ln, [(y0, float(np.interp(y0, s, o))), *(k for k in knots if y0 < k[0] < y1), (y1, float(np.interp(y1, s, o)))]


AT_CURB = ("park", "bike", "buffer", "bus", "red", "sharrow", "median edge", "edge stripe")    # paint along one side of a street


def hold_back(line: tuple, a: float, b: float, mouths: tuple[frozenset, frozenset], middle: float) -> tuple | None:
    """A line carried on through a node (`carried_ends`), stopped short again at `a` or `b` where it runs along the side the
    other road joins on (`mouths`, per end: 1 left, -1 right of the drawn direction), for that road's mouth is there: the
    parked cars' line, a bike lane, a median's edge. `middle`: the offset of the drawn roadway's middle. None where nothing
    is left of it."""
    ln, knots = line[0], line[1] if len(line) == 2 else None
    x0, x1 = line[1:] if knots is None else (knots[0][0], knots[-1][0])
    off = ln["off"] if knots is None else float(np.median([o for _, o in knots]))
    if ln["kind"] == "bike path":
        lo, hi = a, b
    elif ln["kind"] in AT_CURB or ln.get("edge"):
        side = 1 if off > middle else -1
        lo, hi = (a if side in mouths[0] else x0), (b if side in mouths[1] else x1)
    else:
        return line
    return clip_line(line, lo, hi)


def without(line: tuple, gaps: list[tuple[float, float]]) -> list[tuple]:
    """A line less the stretches `gaps` of the street (a crosswalk it would cross)."""
    out = [line]
    for g0, g1 in gaps:
        out = [q for ln in out for q in (clip_line(ln, -np.inf, g0), clip_line(ln, g1, np.inf)) if q is not None]
    return out


def end_at_street(geoms: list, rec: list[tuple], lines, width, carried: dict, strips: dict[int, shapely.Polygon]) -> tuple[list, list, int]:
    """The lines of each road that joins a street whose own lines carry on (`carried_ends`) ended at the street's edge, for
    there the street's lanes lie under them: from the node to where the two roadways part, and not where the road passes
    over the street farther on. `strips`: segment -> its drawn roadway. Returns the lines, their records, and how many were
    cut."""
    zones: dict[int, list] = defaultdict(list)
    for (i, _), c in carried.items():
        street = shapely.union_all([strips[k] for k in (i, c.to) if k in strips])
        for k, end in c.joining:
            if not np.isfinite(width[k]):
                continue
            g, half = lines[k], width[k] / 2
            s = np.arange(0.0, g.length, 2.0)
            apart = shapely.distance(street, shapely.line_interpolate_point(g, s if end == 0 else g.length - s)) > half
            to = float(s[np.argmax(apart)]) if apart.any() else g.length
            beside = substring(g, 0.0, to) if end == 0 else substring(g, g.length - to, g.length)
            zones[k].append(street.intersection(beside.buffer(half + 1.0)))
    geo, out, n = [], [], 0
    for g, r in zip(geoms, rec):
        parts = [g]
        if r[7] in zones and r[5] in MEETS:
            zone = shapely.union_all(zones[r[7]])
            if g.intersects(zone):
                n += 1
                rest = shapely.difference(g, zone)
                parts = [q for q in getattr(rest, "geoms", [rest]) if q.geom_type == "LineString" and q.length >= 3.0]
        geo += parts
        out += [r] * len(parts)
    return geo, out, n


MEETS = ("centre", "lane", "traced", "median edge", "park", "edge")      # the lines along a street that go from piece to piece


def short_ends(geoms: list, rec: list[tuple], lines, carried: dict) -> pd.DataFrame:
    """For each street end where nothing crosses the street (`carried_ends`), how far short of the node its nearest centre or
    lane line stops (`short_m`), where it has any: the segment's row `i`, `end`, and the node's place `x`, `y`."""
    of: dict[int, list] = defaultdict(list)
    for g, r in zip(geoms, rec):
        if r[5] in ("centre", "lane", "traced"):
            of[r[7]].append(np.asarray(g.coords))
    rows = []
    for i, end in carried:
        if of.get(i):
            g = lines[i]
            s = shapely.line_locate_point(g, shapely.points(np.vstack(of[i])))
            p = g.coords[0 if end == 0 else -1]
            rows.append((i, end, float(s.min() if end == 0 else g.length - s.max()), p[0], p[1]))
    return pd.DataFrame(rows, columns=["i", "end", "short_m", "x", "y"])


def meet(geoms: list, rec: list[tuple], lines, width, carried: dict) -> int:
    """Where a street's lines carry on through a node (`carried_ends`), the two pieces' lines brought together: a line of
    one piece that ends beside a line of the other's, of its colour and on its side of the yellow line, eases over to it
    along the narrower piece, whose drawn edge eases there too (pipeline/width_tapers.py), or along the other where the
    narrower one's line is too short. Each line meets one other at
    most, the nearest, within `meet_most_m`; a line with none (a lane that ends or begins) stops at the node. Changes
    `geoms` in place and returns the number of lines moved."""
    C = config.MARKINGS_CARRY
    of: dict[int, list[int]] = defaultdict(list)
    for k, r in enumerate(rec):
        if r[5] in MEETS:
            of[r[7]].append(k)

    def at_node(i: int, end: int):
        """(line, which of its ends, metres to the left looking out of the segment through the node, yellow) there."""
        g = lines[i]
        p, t = frame_at(g, 0.0 if end == 0 else g.length)
        left = np.array([-t[1], t[0]]) * (-1 if end == 0 else 1)
        out = []
        for k in of[i]:
            c = np.asarray(geoms[k].coords)
            for z in (0, -1):
                if abs(float((c[z] - p) @ t)) <= C["meet_at_m"] and np.hypot(*(c[z] - p)) <= 40.0:
                    out.append((k, z, float((c[z] - p) @ left), rec[k][0] in (CENTRE, YELLOW, TURN_EDGE)))
        return out
    n = 0
    for (i, end), (j, far, *_) in carried.items():
        if (j, far) in carried and (width[i], i) > (width[j], j):
            continue                                                       # each joint once, from the narrower piece
        room = config.WIDTH_TAPERS["share"]
        own, other = at_node(i, end), [(k, z, -o, y) for k, z, o, y in at_node(j, far)]
        mid = [np.mean([o for *_, o, y in q if y]) if any(y for *_, y in q) else None for q in (own, other)]
        side = lambda o, m: 0 if None in mid else (1 if o > m else -1)   # noqa: E731
        pairs = sorted((abs(o - v), x, y) for x, (_, _, o, yo) in enumerate(own) for y, (_, _, v, yv) in enumerate(other)
                       if yo == yv and (yo or side(o, mid[0]) == side(v, mid[1])) and abs(o - v) <= C["meet_most_m"])
        done: tuple[set, set] = (set(), set())
        for d, x, y in pairs:
            if x in done[0] or y in done[1]:
                continue
            done[0].add(x); done[1].add(y)
            if d < 0.05:
                continue
            k, z, o, _ = own[x]
            at, to, e = i, other[y][2], end
            if geoms[k].length * room < C["meet_per_m"] * d and geoms[other[y][0]].length > geoms[k].length:
                k, z, o, at, to, e = other[y][0], other[y][1], -other[y][2], j, -o, far      # too short a line to ease over on
            q = geoms[k] if z == 0 else geoms[k].reverse()                  # from the node out
            run = min(max(C["meet_per_m"] * d, 3.0), config.WIDTH_TAPERS["most_m"], q.length * room)
            s = np.unique(np.r_[shapely.line_locate_point(q, shapely.points(q.coords)), np.arange(0.0, run, 4.0), run])
            c = np.asarray([q.interpolate(v).coords[0] for v in s])
            _, t = frame_at(lines[at], 0.0 if e == 0 else lines[at].length)
            left = np.array([-t[1], t[0]]) * (-1 if e == 0 else 1)
            c = c + np.outer((to - o) * np.clip(1 - s / run, 0, None), left)
            geoms[k] = LineString(c if z == 0 else c[::-1])
            n += 1
    return n


def corridor_segments(keep: gpd.GeoDataFrame, entry: dict) -> set[int]:
    """The segments of `street` between its nodes nearest the `from` and `to` streets (a node within 20 m of the cross
    street, which the centreline does not always meet at a node; N, S, E, W prefixes ignored): the shortest run along
    the street's own segments (a breadth-first walk over its nodes)."""
    name = keep.stname.str.upper()
    on = np.flatnonzero(name.values == entry["street"])
    adj = defaultdict(list)
    at = {}
    for i in on:
        g = keep.geometry.values[i]
        f, t = int(keep.fnode_.values[i]), int(keep.tnode_.values[i])
        adj[f].append((t, i)); adj[t].append((f, i))
        at[f], at[t] = Point(g.coords[0]), Point(g.coords[-1])
    bare = name.str.replace(r"^(N|S|E|W) ", "", regex=True)

    street = shapely.union_all(keep.geometry.values[on])

    def nodes_of(nm: str) -> set[int]:
        segs = keep.geometry.values[bare.values == nm.upper()]
        cross = shapely.union_all(segs)
        near = {n for n, p in at.items() if p.distance(cross) < 20.0}
        if near or not len(segs):
            return near
        # a cross street that stops short of the street (6th Street at Independence Mall): its nearest segment's line,
        # carried on, and the street's node nearest where it crosses
        g = min(segs, key=lambda x: x.distance(street))
        a, b = np.array(g.coords[0]), np.array(g.coords[-1])
        u = (b - a) / np.hypot(*(b - a))
        x = LineString([a - u * 3000, b + u * 3000]).intersection(street)
        if x.is_empty:
            return set()
        x = x if x.geom_type == "Point" else x.centroid
        n, p = min(at.items(), key=lambda kv: kv[1].distance(x))
        return {n} if p.distance(x) < 60.0 else set()

    a, b = nodes_of(entry["from"]), nodes_of(entry["to"])
    if not a or not b:
        raise SystemExit(f"road_markings.yaml {entry['id']}: {entry['street']} meets no node of {entry['from']} or {entry['to']}")
    prev = {n: None for n in a}
    queue = list(a)
    while queue:
        n = queue.pop(0)
        if n in b:
            segs = set()
            while prev[n] is not None:
                n, i = prev[n]
                segs.add(int(i))
            return segs
        for m, i in adj[n]:
            if m not in prev:
                prev[m] = (n, i)
                queue.append(m)
    raise SystemExit(f"road_markings.yaml {entry['id']}: no run along {entry['street']} from {entry['from']} to {entry['to']}")


def bike_years() -> dict[int, tuple[float, int]]:
    """Each segment's bike-lane start from the City Bike Network: (year, confidence). `change` New dates the lane by
    its paving year (confidence 2); Restripe and Upgrade existed before it, so the year is a bound (confidence 0)."""
    from .streets import bike_records
    b = bike_records()
    yr = pd.to_numeric(b.pavingyear, errors="coerce")
    out: dict[int, tuple[float, int]] = {}
    for sid, y, ch in zip(b.seg_id.values, yr.values, b.change.values):
        if not np.isfinite(y) or y <= 0:
            continue
        conf = 2 if ch == "New" else 0
        old = out.get(int(sid))
        if old is None or y < old[0]:
            out[int(sid)] = (float(y), conf)
    return out


# --------------------------------------------------------------------------------------------------------------------
# Geometry
# --------------------------------------------------------------------------------------------------------------------

def frame_at(g: LineString, s: float) -> tuple[np.ndarray, np.ndarray]:
    """A point at distance s along g and the unit tangent there."""
    s = min(max(s, 0.0), g.length)
    a, b = g.interpolate(max(0.0, s - 1.0)), g.interpolate(min(g.length, s + 1.0))
    t = np.array([b.x - a.x, b.y - a.y])
    t /= max(np.hypot(*t), 1e-9)
    p = g.interpolate(s)
    return np.array([p.x, p.y]), t


def across(g: LineString, s: float, hl: float, hr: float | None = None, dz=None) -> LineString:
    """A path square across g at distance s, from `hr` right of it to `hl` left of it; `dz` (`shift_delta`) moves it
    with the strip where the strip's shift blends into a neighbour's."""
    if dz is not None:
        d = float(dz(np.array([s]))[0])
        hr = (hl if hr is None else hr) - d
        hl = hl + d
    p, t = frame_at(g, s)
    n = np.array([-t[1], t[0]])
    return LineString([p - n * (hl if hr is None else hr), p + n * hl])


def way_band(line, road) -> list[LineString]:
    """A crosswalk along an OSM `footway=crossing` way: the way's line clipped to the drawn roadway `road` (the roads
    layer's strips near it), so the paint lies on the asphalt the scene draws, each piece straight from end to end. A
    way across a median gives a piece each side; pieces shorter than MARKINGS_HEURISTIC way_min_m (the way grazing a strip's corner) are left out."""
    if line is None or road is None or road.is_empty:
        return []
    cut = shapely.line_merge(shapely.intersection(line, road)) if not line.disjoint(road) else None
    if cut is None or cut.is_empty:
        return []
    parts = [q for q in getattr(cut, "geoms", [cut]) if q.geom_type == "LineString"]
    # straight from end to end: a way often bends at its node on the centreline, and a painted crosswalk is straight
    return [LineString([q.coords[0], q.coords[-1]]) for q in parts if q.length >= H["way_min_m"]]


def roadway_near(geom, pad: float = 10.0):
    """The union of the drawn road strips (roads layer paths at their widths, flat ends) within `pad` of `geom`."""
    if not _STRIPS:
        return None
    if "tree" not in _STRIP_TREE:
        _STRIP_TREE["tree"] = shapely.STRtree([ln for _, ln, _ in _STRIPS])
    near = _STRIP_TREE["tree"].query(geom.buffer(pad))
    if not len(near):
        return None
    return shapely.union_all([_STRIPS[k][1].buffer(_STRIPS[k][2] / 2, cap_style="flat", join_style="mitre")
                              for k in near])


def way_on_strip(line, g: LineString, move, i: int) -> list[LineString]:
    """`way_band` for a crosswalk over segment g, which moves with the street's strip where a fork moved that (`move`,
    `fork_move`; network.fork_shift): the way was mapped across the street as it was measured. None where it then crosses
    less than way_share of what it crossed there: the crosswalk is drawn square across the street instead."""
    s = g.project(line.centroid) if line is not None and move is not None else 0.0
    by = float(move(np.array([s]))[0]) if line is not None and move is not None else 0.0
    if abs(by) >= H["way_moves_m"]:
        _, t = frame_at(g, s)
        there = shapely.affinity.translate(line, -t[1] * by, t[0] * by)
        moved = way_band(there, roadway_near(there))
        moved = max(moved, way_band(line, roadway_near(line)), key=lambda m: sum(q.length for q in m))
        measured = shapely.union_all([shapely.affinity.translate(ln, t[1] * by, -t[0] * by).buffer(w / 2, cap_style="flat")
                                      for k, ln, w in _STRIPS if k == i])
        return moved if sum(q.length for q in moved) >= H["way_share"] * line.intersection(measured).length else []
    return way_band(line, roadway_near(line))


def fork_move(keep: gpd.GeoDataFrame, i: int, g: LineString):
    """How far left a fork moved segment i's strip, by arc length (a callable); None where none did."""
    from .network import shift_profile          # noqa: PLC0415
    m, a, b = (float(keep[c].values[i]) for c in ("fork", "fork_a", "fork_b")) if "fork" in keep else (0, 0, 0)
    if max(abs(m), abs(a), abs(b)) < 1e-3:
        return None
    return lambda s: shift_profile(s, g.length, m, a, b, float(keep["shift_blend"].values[i]))


def osm_on_leg(g: LineString, end: int, at: float, hl: float, hr: float, ctree, cxs) -> bool:
    """Whether OSM records a crossing (marked or not) across this leg from the band by rule (centred `at` along `g`)
    to MARKINGS_HEURISTIC rule_yield_m past it, away from the junction at `end`: at a large junction the leg's crossing
    can stand past `crossing_snap_m`, where the band by rule would be a second crosswalk beside the recorded one (18th
    Street at the Parkway and Race). The zone starts at the band, so the cross street's crossings at the corner do not
    count."""
    a = max(at - H["crosswalk_m"], 0.0) if end == 0 else max(at - H["rule_yield_m"], 0.0)
    b = min(at + H["rule_yield_m"], g.length) if end == 0 else min(at + H["crosswalk_m"], g.length)
    if b - a < 1.0:
        return False
    piece = substring(g, a, b)
    zone = piece.buffer(max(hl, hr), cap_style="flat")
    return any(cxs[j].intersects(zone) for j in ctree.query(zone))


def span(pieces: list[LineString]) -> LineString:
    """One crossing's pieces as a single band from its first point to its last, for the merge (`merge_crosswalks`
    compares bands by their ends): a crossing over a median is one crossing, not two."""
    if len(pieces) == 1:
        return pieces[0]
    a = [np.asarray(q.coords)[[0, -1]] for q in pieces]
    pts = np.vstack(a)
    d = pts[:, None, :] - pts[None, :, :]
    i, j = np.unravel_index(np.argmax((d ** 2).sum(-1)), (len(pts), len(pts)))
    return LineString([pts[i], pts[j]])


def band_reach(pieces: list[LineString], g: LineString, half: float, end: int) -> float | None:
    """How far along segment `g` a crosswalk's pieces reach away from its `end` (0 or 1): the far edge of the band,
    the farthest of its points within `half` + 1 m of the centreline (a point over the cross street does not count)
    plus half the band's width. None where no point lies on the segment's strip."""
    s = [g.project(Point(c)) for q in pieces for c in q.coords if Point(c).distance(g) <= half + 1.0]
    if not s:
        return None
    return max(s) + H["crosswalk_m"] / 2 if end == 0 else min(s) - H["crosswalk_m"] / 2


def shift_delta(keep: gpd.GeoDataFrame, i: int, g: LineString):
    """How far segment i's strip lies left of where its own shift puts it, by arc length (a callable), where the strip
    blends into a neighbouring piece's shift near its ends (network.join_shift); None where it does not."""
    from .network import shift_profile          # noqa: PLC0415
    sh, a, b = (float(keep[c].values[i]) for c in ("shift", "shift_a", "shift_b")) if "shift_a" in keep else (0, 0, 0)
    if abs(a - sh) < 1e-3 and abs(b - sh) < 1e-3:
        return None
    turns = keep["shift_turns"].values[i] if "shift_turns" in keep else None
    if turns is not None:
        return lambda s: np.interp(s, *turns) - sh
    L = g.length
    bl = float(keep["shift_blend"].values[i]) if "shift_blend" in keep else None
    return lambda s: shift_profile(s, L, sh, a, b, bl) - sh


def along(g: LineString, a: float, b: float, off: float, dz=None) -> LineString | None:
    """The piece of g from a to b, offset `off` to its left; with `dz` (`shift_delta`), each point moved on by the
    strip's blend there, so that a line follows its strip into a neighbouring piece."""
    o = _along(g, a, b, off)
    if o is None or dz is None:
        return o
    o = o.segmentize(2.0)
    q = []
    for c in o.coords:
        s = g.project(Point(c))
        _, t = frame_at(g, s)
        q.append(np.asarray(c) + np.array([-t[1], t[0]]) * float(dz(np.array([s]))[0]))
    return LineString(q)


def _along(g: LineString, a: float, b: float, off: float) -> LineString | None:
    if b - a < 1.0:
        return None
    piece = substring(g, a, b)
    if piece.is_empty or piece.length < 1.0:
        return None
    if abs(off) < 1e-3:
        return piece
    o = piece.offset_curve(off, join_style="mitre", mitre_limit=2.0)
    if o.is_empty:
        return None
    if o.geom_type == "MultiLineString":
        o = one_line(piece, list(o.geoms))
    return o if o.length >= 1.0 else None


def one_line(along_: LineString, pieces: list[LineString]) -> LineString:
    """An offset line that came back in pieces, joined where they touch: GEOS breaks one at a bend of next to nothing. The
    longest of what is left apart (the inside of a sharp bend)."""
    runs_: list[np.ndarray] = []
    for q in sorted((np.asarray(p.coords) for p in pieces), key=lambda c: along_.project(Point(c[len(c) // 2]))):
        if runs_ and np.hypot(*(runs_[-1][-1] - q[0])) < 0.05:
            runs_[-1] = np.vstack([runs_[-1], q[1:]])
        else:
            runs_.append(q)
    return max((LineString(r) for r in runs_), key=lambda x: x.length)


# --------------------------------------------------------------------------------------------------------------------
# The run
# --------------------------------------------------------------------------------------------------------------------

def highway_lanes_read() -> dict[int, tuple[float, float]]:
    """seg_id -> (lanes, shoulder_m) of each expressway and ramp (network.highway_lanes); NaN lanes where OSM has none."""
    p = SCENE / "road_lanes.parquet"
    if not p.exists():
        return {}
    t = pd.read_parquet(p)
    return {int(a): (float(b), float(c)) for a, b, c in zip(t.seg_id.values, t.lanes.values, t.shoulder_m.values)}


def ramp_merges_read() -> tuple[dict[int, list], dict[int, list]]:
    """The at-grade ramps beside a street (pipeline/ramp_merge.py): seg_id -> [(inner side, a, b)], the stretch of the
    ramp's (moved) line along which its inner edge line is not drawn; and seg_id -> [(kind, line)], the line between
    its lane and the street's, the gore's edge, and its stripes."""
    cuts, lines = defaultdict(list), defaultdict(list)
    p, q = SCENE / "ramp_merges.parquet", SCENE / "ramp_merge_lines.parquet"
    if p.exists():
        for r in pd.read_parquet(p).itertuples():
            cuts[int(r.ramp_seg)].append((int(r.inner), float(r.cut_a), float(r.cut_b)))
    if q.exists():
        for r in pd.read_parquet(q).itertuples():
            lines[int(r.ramp_seg)].append((str(r.kind), shapely.from_wkb(r.wkb)))
    return cuts, lines


def run() -> None:
    keep, width, start, gone = load_streets()
    xs = pd.read_parquet(SCENE / "streets_xsec.parquet")
    xs = xs.set_index(["seg_id", "side"])
    osm = osm_by_segment(keep)
    hw_lanes = highway_lanes_read()
    ramp_cuts, ramp_lines = ramp_merges_read()
    gore_cuts, gore_lines, gore_n = highway_gores(keep, width, hw_lanes)
    pairs = carriageway_pairs(keep, width)
    stretches, single = osm_stretches(keep)
    ctrl = node_controls()
    byear = bike_years()
    trace = traced.read()
    seen = yellow_lines.settle(yellow_lines.read(), yellow_lines.blocks_of(keep))
    by_hand = yaml.safe_load((MANUAL / "road_markings.yaml").read_text(encoding="utf-8"))
    strips = {int(e["seg_id"]): float(e["every_m"]) for e in by_hand["striped_edges"]}
    manual = by_hand["corridors"]
    # streets that carry cars one way though the centreline has them two-way (bike_sides `cars`): the lines and stop
    # bars follow the cars
    from .streets import cars_one_way
    cars = cars_one_way()
    # ... and the two roadways of a divided road that the centreline has as two-way each (lane_plan.carriageway)
    runs_one_way = np.array([cars.get(int(s), single.get(i, str(o)))
                             for i, (s, o) in enumerate(zip(keep.seg_id.values, keep.oneway.values))])
    beside_median = median_side(keep.assign(oneway=runs_one_way), width)
    off_road = {int(k): e for e in by_hand.get("bike_paths") or [] for k in e["segs"]}
    red_year: dict[int, float] = {}
    bike_override: dict[int, float] = {}
    corridor_report = []
    for e in manual:
        segs = corridor_segments(keep, e)
        corridor_report.append((e, segs))
        for i in segs:
            (red_year if e["kind"] == "bus_red" else bike_override)[i] = float(e["start"])
    # the classes meeting at each node, for the two-way stop rule
    node_cls = defaultdict(list)
    for f, t, c in zip(keep.fnode_.values, keep.tnode_.values, keep["class"].values):
        node_cls[int(f)].append(int(c)); node_cls[int(t)].append(int(c))
    stats = Counter({f"fork_{k}": v for k, v in gore_n.items()})
    carried = carried_ends(keep.geometry.values, keep.stname.astype(str).values, keep["class"].values.astype(int), runs_one_way,
                           keep.fnode_.values, keep.tnode_.values, np.isfinite(width), ctrl)
    stats["carried_ends"] = len(carried)
    cx, folded = one_record_per_crossing(gpd.read_parquet(RAW / "osm_crossings.parquet"))
    stats["xw_osm_ways_folded"] = folded
    cxs = to_scene_xy(cx.geometry).values
    has_line = cx["line"].notna().values
    cxl = np.full(len(cx), None, dtype=object)
    if has_line.any():
        cxl[has_line] = to_scene_xy(gpd.GeoSeries(list(cx["line"].values[has_line]), crs=cx.crs)).values
    ctree = shapely.STRtree(cxs)
    _STRIP_TREE.clear()
    used_cross = set()
    osm_year = float(config.MARKINGS_OSM_YEAR)

    geoms: list[LineString] = []
    rec: list[tuple] = []          # style, width, start, conf, rule, kind
    xwalks: list[dict] = []          # crosswalk candidates, merged after the loop (merge_crosswalks)
    # trolley track in the street (recorded): one path per track, its two rails drawn by the shader
    from .osm_features import envelope, tram_pieces
    trams = tram_pieces(keep, start, gone)
    for p in trams:
        geoms.append(p["geom"])
        rec.append((RAILS, p["gauge"] + 2 * config.TRAM_TRACK["head_m"], p["start"], p["conf"], 0, "trolley rails", p["end"], p["seg"]))
        stats["rails"] += 1
    env = envelope(trams)
    rails_from = {}                    # street segment -> the year its rails start; a line by rule there gives way then
    for p in trams:
        rails_from[p["seg"]] = min(rails_from.get(p["seg"], p["start"]), p["start"])
    env_tree = shapely.STRtree([g for g in getattr(env, "geoms", [env]) if not g.is_empty])
    env_parts = env_tree.geometries
    for i in range(len(keep)):
        cls = int(keep["class"].values[i])
        g = keep.geometry.values[i]
        if cls in config.MARKINGS_HIGHWAY["classes"] and g is not None and g.length >= 2 and np.isfinite(width[i]):
            # an expressway or a ramp: edge and lane lines its whole length (highway_section); no junction marks.
            # Its lanes are the ones its width was made of (network.highway_lanes, data/scene/road_lanes.parquet)
            sid = int(keep.seg_id.values[i])
            shoulder = None
            if hw_lanes:
                n_l, shoulder = hw_lanes.get(sid, (np.nan, np.nan))
                ow = {"lanes": n_l} if np.isfinite(n_l) else None
            else:
                ow = osm.get(i)
            floor = max(float(start[i]), float(H["from_year"]))
            stats["hw_segments"] += 1
            stats["hw_osm_lanes"] += ow is not None and ow.get("lanes") is not None
            dz = shift_delta(keep, i, g)        # a fork's branch leaves from its side of the trunk (network.fork_shift)
            for ln in highway_section(float(width[i]), cls, str(keep.oneway.values[i]), ow, shoulder):
                # a ramp beside a street: no inner edge line where it runs along the street (pipeline/ramp_merge.py)
                spans = [(0.0, g.length)]
                for inner, a, b in (*ramp_cuts.get(sid, ()), *gore_cuts.get(i, ())) if ln["kind"] == "edge" else ():
                    if np.sign(ln["off"]) == inner:
                        spans = [(x, y) for x0, y0 in spans for x, y in ((x0, min(y0, a)), (max(x0, b), y0)) if y - x >= 1.0]
                for a, b in spans:          # the strip's middle may lie off the line (network.highway_apart)
                    geo = along(g, a, b, ln["off"] + float(keep["shift"].values[i]), dz)
                    if geo is None:
                        continue
                    geoms.append(geo)
                    rec.append((ln["style"], ln["width"], floor, 0, ln["rule"], ln["kind"], gone[i], i))
                    stats[f"hw_{ln['kind']}_{'rule' if ln['rule'] else 'rec'}"] += 1
            # ... and one line between the ramp's lane and the street's, the gore's edge, and its stripes (by rule)
            for kind, geo in ramp_lines.get(sid, ()):
                geoms.append(geo)
                rec.append((SOLID, S["line_m"], floor, 0, 1, kind, gone[i], i))
                stats[f"ramp_{kind}"] += 1
            # ... and where it parts from another expressway or ramp, or joins it (pipeline/gores.py, by rule)
            for kind, geo in gore_lines.get(i, ()):
                geoms.append(geo)
                rec.append((DASHED if kind == "lane" else SOLID, config.MARKINGS_GORE["stripe_m"] if kind == "gore stripe"
                            else S["line_m"], floor, 0, 1, kind, gone[i], i))
                stats[f"fork_{kind}"] += 1
            continue
        if cls not in config.MARKINGS_CLASSES or g is None or g.length < 2 or not np.isfinite(width[i]):
            continue
        sid = int(keep.seg_id.values[i])
        try:
            L, R = xs.loc[(sid, 1)], xs.loc[(sid, -1)]
        except KeyError:
            continue
        W = float(width[i])
        sh = float(keep["shift"].values[i])        # the strip's middle, left of the centreline (network.centre_shift)
        dz = shift_delta(keep, i, g)               # ... and near its ends, blended into its neighbours' (join_shift)
        dp = pairs.get(i)
        if dp is None:
            hl, hr = W / 2 + sh, W / 2 - sh
            middle = 0
        else:                       # one of two carriageways: from the street's middle (dp / 2) to its outer curb
            m = dp / 2
            hl, hr, middle = (m, W / 2 + sh - m, 1) if dp > 0 else (W / 2 + sh + m, -m, -1)
        floor = max(float(start[i]), float(H["from_year"]))
        oneway = str(runs_one_way[i])
        stats["single"] += i in single
        stats["km_single"] += g.length / 1000 if i in single else 0.0
        left, right = side_of(L), side_of(R)
        ow = osm.get(i)
        stats["segments"] += 1
        stats["paired"] += dp is not None
        stats["osm_matched"] += ow is not None
        one_way = oneway in ("FT", "TF")
        # the lanes each way, stretch by stretch: OSM's, else by rule (pipeline/lane_plan.py)
        plans = stretches.get(i, [(0.0, g.length, Plan())])
        whole = max(plans, key=lambda q: q[1] - q[0])[2]
        stats[f"lanes_{whole.source or 'rule'}"] += 1
        stats[f"km_lanes_{whole.source or 'rule'}"] += g.length / 1000
        # --- the ends: crosswalk band, stop bar, and where lines stop
        ends = []
        for end in (0, 1):
            pc = max(L.s0, R.s0) if end == 0 else min(L.s1, R.s1)
            junction = (pc > 0.3) if end == 0 else (pc < g.length - 0.3)
            xw = max(L.xw0, R.xw0) if end == 0 else max(L.xw1, R.xw1)
            if not junction:
                ends.append({"line_at": 0.0 if end == 0 else g.length, "junction": False})
                continue
            xw = max(float(xw), H["crosswalk_m"])
            far = pc + xw if end == 0 else pc - xw          # the band's edge away from the junction
            mid_xw = far - H["crosswalk_m"] / 2 if end == 0 else far + H["crosswalk_m"] / 2
            node = int(keep.fnode_.values[i] if end == 0 else keep.tnode_.values[i])
            ends.append({"line_at": far, "junction": True, "mid": mid_xw, "far": far, "node": node,
                         "ctrl": ctrl.get(node)})
        a, b = ends[0]["line_at"], ends[1]["line_at"]
        # --- crosswalks
        for end, e in enumerate(ends):
            if not e["junction"] or not (0 < e["mid"] < g.length):
                continue
            band = across(g, e["mid"], hl, hr, dz)
            bands = [band]
            on_way = False
            style, conf, rule = None, 0, 1
            hits = [j for j in ctree.query(band.buffer(H["crossing_snap_m"] / 2)) if j not in used_cross]
            mk = None
            if hits:
                j = min(hits, key=lambda j: cxs[j].distance(band))
                used_cross.add(j)
                c, mk = cx.crossing.values[j], cx.markings.values[j]
                stats["xw_osm"] += 1
                if c == "unmarked" or mk == "no":
                    style = None
                    stats["xw_osm_unmarked"] += 1
                else:
                    style = XW_BARS if mk == "zebra" else XW_LADDER if mk in ("ladder", "ladder:skewed") else XW_LINES
                    rule = 0
                if cxl[j] is not None:       # drawn along the record's way, where it crosses the drawn roadway
                    pieces = way_on_strip(cxl[j], g, fork_move(keep, i, g), i)
                    if pieces:
                        bands, on_way = pieces, True
                        stats["xw_way"] += 1
                        reach = band_reach(pieces, g, max(hl, hr), end)
                        if reach is not None and 0 < reach < g.length:
                            e["far"] = e["line_at"] = reach
                    else:
                        stats["xw_way_off_road"] += 1
            elif e["ctrl"] == "Signalized" and osm_on_leg(g, end, e["mid"], hl, hr, ctree, cxs):
                stats["xw_rule_yield"] += 1         # OSM maps this leg's crossing farther out: drawn from its record
            elif e["ctrl"] == "Signalized":
                style = XW_LINES
                stats["xw_rule"] += 1
            else:
                stats["xw_none"] += 1
            if style:
                on = [g.project(Point(c)) for q in bands for c in q.coords]
                e["cut"] = (min(on) - H["crosswalk_m"] / 2 - H["stop_gap_m"], max(on) + H["crosswalk_m"] / 2 + H["stop_gap_m"])
            if style or hits:           # an unmarked OSM crossing stays, as a record of no paint, for the merge
                xwalks.append({"geom": span(bands), "pieces": bands, "way": on_way,
                               "rec": (style, H["crosswalk_m"], floor, 0, rule, "crosswalk", gone[i], i),
                               "osm": bool(hits), "tagged": bool(hits) and stated(mk), "node": e["node"], "end": end})
        # --- stop bars, on the approach lanes; lines stop short of them
        for end, e in enumerate(ends):
            if not e["junction"]:
                continue
            c = e["ctrl"]
            if c == "Signalized":
                back = S["stop_bar_signal_m"]
            elif c == "All Way":
                back = H["stop_bar_stop_m"]
            elif c == "Conventional" and cls > min(node_cls[e["node"]]) and cls == max(node_cls[e["node"]]):
                back = H["stop_bar_stop_m"]
            else:
                ends[end]["line_at"] = e["far"] + (H["stop_gap_m"] if end == 0 else -H["stop_gap_m"])
                continue
            # traffic arrives at end 0 moving against the digitized direction (on the left half), at end 1 with it
            if (end == 0 and oneway == "FT") or (end == 1 and oneway == "TF"):
                ends[end]["line_at"] = e["far"] + (H["stop_gap_m"] if end == 0 else -H["stop_gap_m"])
                continue
            s_bar = e["far"] + back + H["stop_bar_m"] / 2 if end == 0 else e["far"] - back - H["stop_bar_m"] / 2
            if not (0 < s_bar < g.length):
                continue
            pl = [] if middle == 1 else side_band(*left)
            pr = [] if middle == -1 else side_band(*right)
            hi = hl - sum(w for _, w in pl)
            lo = -(hr - sum(w for _, w in pr))
            if oneway in ("FT", "TF"):
                o0, o1 = lo, hi
            else:                    # to the centre line, wherever the lanes put it
                _, _, c0, c1 = directions(lo, hi, lanes_of(plans[0 if end == 0 else -1][2], one_way))
                o0, o1 = (c1, hi) if end == 0 else (lo, c0)
            if o1 - o0 < 1.5:
                continue
            p, t = frame_at(g, s_bar)
            n = np.array([-t[1], t[0]])
            geoms.append(LineString([p + n * (o0 + 0.15), p + n * (o1 - 0.15)]))
            rec.append((SOLID, H["stop_bar_m"], floor, 0, 1, "stop bar", gone[i], i))
            stats["stop_bars"] += 1
            ends[end]["line_at"] = s_bar + (1 if end == 0 else -1) * (H["stop_bar_m"] / 2 + H["stop_gap_m"])
        # where the lines stop at a corner (`near`), and where they do with the ends nothing crosses carried on to the node
        near = ends[0]["line_at"], ends[1]["line_at"]
        joins = [carried[(i, end)].mouths if ends[end]["junction"] and (i, end) in carried else None for end in (0, 1)]
        a, b = (near[0] if joins[0] is None else 0.0), (near[1] if joins[1] is None else g.length)
        stats["carried_m"] += round((near[0] - a) + (b - near[1]))
        if b - a < 3.0:
            continue
        # --- lines along the street
        buses = dict(bus_fwd=(ow or {}).get("bus_fwd") or (i in red_year and oneway != "TF"),
                     bus_back=(ow or {}).get("bus_back") or (i in red_year and oneway == "TF"),
                     markings=(ow or {}).get("markings"))
        # the yellow line where the photo shows it, and none where it shows none (pipeline/yellow_lines.py)
        tracks = on_track(g, env_tree, env_parts)
        yellow = seen.get((sid, 0)) if not one_way and not middle else None
        if yellow is not None and tracks and sid in trace:
            at = between_tracks(g, trace[sid], a, b, env_tree, env_parts)
            yellow = yellow_lines.Seen(at is not None, None if at is None else at - sh)
        if yellow is not None:
            # between trolley tracks a line is drawn only where one was seen: by rule it would lie on a rail
            none = not yellow.there or (tracks and yellow.left_m is None)
            buses["no_yellow"] = none
            buses["centre_at"] = yellow.left_m + sh if not none and yellow.left_m is not None else None
            stats["yellow_none" if none else "yellow_seen" if yellow.left_m is not None else "yellow_by_rule"] += 1
        # ... and so with the line on the seam between two one-way halves, where the photo may show a median after all
        if middle > 0 and (sid, middle) in seen and not seen[(sid, middle)].there:
            buses["no_yellow"] = True
            stats["yellow_none_on_seam"] += 1
        per = []
        for x0, x1, p in visible(plans, a, b):
            if x1 - x0 >= 3.0:
                per.append((x0, x1, cross_section(hl, hr, cls, oneway, left, right, {**lanes_of(p, one_way), **buses},
                                                  middle, centre_on_middle=middle > 0), p))
        signal = tuple(bool(e["junction"] and e.get("ctrl") == "Signalized") for e in ends)
        stops = tuple(bool(e["junction"] and e.get("ctrl")) for e in ends)
        lines = []                       # (line, from, to), or (line, knots) for a centre line that moves over
        cs = [(x0, x1, only([ln["off"] for ln in q if ln["style"] == CENTRE]), (p.fwd or 0) + (p.back or 0) + p.mid)
              for x0, x1, q, p in per]
        moves = len({round(c[2], 2) for c in cs if c[2] is not None}) > 1 and all(c[2] is not None for c in cs)
        for ln, x0, x1 in join_stretches([q[:3] for q in per]):
            if ln["kind"] == "arrow":
                where = facing_places(ln["dir"], x0, x1) if ln.get("facing") else arrow_places(ln["dir"], x0, x1, a, b, stops)
                lines += [(ln, s0, s1) for s0, s1 in where]
            elif ln["kind"] == "median stripe":
                w = ln["across"] / 2         # each runs corner to corner, forward traffic's side first
                lines += [({**ln, "off": 0.0}, [(s0, ln["off"] + w), (s1, ln["off"] - w)]) for s0, s1 in stripe_places(x0, x1, 2 * w)]
            elif ln["kind"] == "lane":
                lines += approach(ln, x0, x1, a, b, signal, stops)
            elif not (moves and ln["style"] == CENTRE):
                lines.append((ln, x0, x1))
        if moves:
            ln = next(ln for ln in per[0][2] if ln["style"] == CENTRE)
            lines += [(ln, k) for k in centre_knots(cs, H["centre_taper_m"])]
            stats["centre_moves"] += 1
        if i in beside_median and not middle and per and buses["markings"] != "no":
            # the yellow edge line beside a divided road's median (MUTCD 11th edition 3B.09 para 03), just in from the
            # roadway's edge or the parked cars
            sgn = beside_median[i]
            side, half = (left, hl) if sgn == 1 else (right, hr)
            edge = seen.get((sid, sgn))
            if edge is not None and not edge.there:
                stats["median_edge_none"] += 1
            elif not side.bike:
                kerb = half - sum(w for _, w in side_band(*side))
                at = kerb - config.MARKINGS_HIGHWAY["edge_inset_m"]
                # it stands in for the white line beside cars parked there
                lines = [q for q in lines if not (q[0]["kind"] == "park" and abs(q[0]["off"] - sgn * kerb) < 0.05)]
                lines.append(({"off": sgn * at, "style": YELLOW, "width": S["line_m"], "kind": "median edge", "rule": 1}, a, b))
        if sid in trace and not middle and not tracks:
            edge = seen.get((sid, beside_median.get(i, 0)))
            lines = traced_lines(lines, trace[sid], a, b, hl, hr, oneway, stats, strips.get(sid), i in beside_median,
                                 None if edge is None else [edge.left_m + sh] if edge.left_m is not None else [])
            for q in lines if one_way else ():
                q[0]["edge"] = q[0]["kind"] == "traced" and q[0]["style"] in (YELLOW, CENTRE)
        if sid in off_road:          # a raised lane or sidepath no drawn path covers (road_markings.yaml bike_paths)
            e = off_road[sid]
            two = bool(e["two_way"])
            w = S["bike_two_way_m" if two else "bike_lane_m"]
            sgn = 1 if e["side"] == "left" else -1
            half = max(hl if sgn == 1 else hr, 0.0)
            off = max(float(e.get("offset_m", 0.0)), half + H["raised_buffer_m"] + w / 2)
            lines.append(({"off": sgn * off, "style": OFF_ROAD_TWO if two else OFF_ROAD, "width": w, "kind": "bike path",
                           "rule": 0, "rev": sgn == 1}, a, b))
        if joins != [None, None]:
            mouths = tuple(j or frozenset() for j in joins)
            lines = [q for q in (hold_back(q, *near, mouths, (hl - hr) / 2) for q in lines) if q is not None]
            gaps = [e["cut"] for e, j in zip(ends, joins) if j is not None and "cut" in e]
            lines = [p for q in lines for p in without(q, gaps)]
            stats["carried_over_crosswalk"] += len(gaps)
        for ln, *at in lines:
            if ln["kind"] in ("traced", "edge stripe"):      # where the photo has it, not moved with the strip
                geo = along_knots(g, on_strip(at[0], hl, hr, dz), 0.0)
            else:
                geo = along(g, *at, ln["off"], dz) if len(at) == 2 else along_knots(g, at[0], 0.0, dz)
            if geo is None:
                continue
            if ln.get("rev"):
                geo = geo.reverse()
            k = ln["kind"]
            if ln["rule"] and k in CLEAR_OF_TRACK and len(env_parts):
                hit = env_tree.query(geo, predicate="intersects")
                track = shapely.union_all(env_parts[hit]) if len(hit) else None
                if ln.get("read") and len(hit):       # a line the photo shows stays whole, unless it is a rail
                    if shapely.intersection(geo, track).length > 0.5 * geo.length:
                        stats["read_on_rail"] += 1
                        continue
                    hit = ()
                if len(hit):
                    cut = shapely.difference(geo, track)
                    parts = [q for q in getattr(cut, "geoms", [cut]) if q.geom_type == "LineString" and q.length >= 3.0]
                    if sum(q.length for q in parts) < H["clear_share"] * geo.length:       # scraps of a line, not a line
                        parts = []
                        stats[f"scraps_{k}"] += 1
                    stats[f"cut_{k}"] += 1
                    # the stretch in the track's path stays until the rails start (the extract's year)
                    gives_way = min(float(gone[i]), rails_from.get(i, float(config.OSM_FEATURES_FROM)))
                    inside = shapely.intersection(geo, track)
                    for q in getattr(inside, "geoms", [inside]):
                        if q.geom_type == "LineString" and q.length >= 1.0 and gives_way > floor:
                            geoms.append(q)
                            rec.append((ln["style"], ln["width"], floor, 0, ln["rule"], k, gives_way, i))
                    if not parts:
                        continue
                    for q in parts[:-1]:
                        geoms.append(q)
                        rec.append((ln["style"], ln["width"], floor, 0, ln["rule"], k, gone[i], i))
                    geo = parts[-1]
            if k == "traced":
                y0, conf = max(floor, float(ln["year"])), 2
            elif k in ("bike", "buffer", "sharrow", "bike path"):
                y, conf = byear.get(sid, (osm_year, 0))
                y = bike_override.get(i, y)
                y0 = max(y, float(start[i]))
            elif k == "red":
                if i not in red_year:
                    continue
                y0, conf = max(red_year[i], float(start[i])), 2
            elif k == "bus":
                y0 = max(red_year.get(i, osm_year), float(start[i]))
                conf = 2 if i in red_year else 0
            else:
                y0, conf = floor, 0
            geoms.append(geo)
            rec.append((ln["style"], ln["width"], y0, conf, ln["rule"], k, gone[i], i))
            stats[f"line_{k}"] += 1
    # --- mid-block crossings OSM records as marked, away from every junction's band
    for j in range(len(cx)):
        if j in used_cross or cx.crossing.values[j] == "unmarked" or cx.markings.values[j] == "no":
            continue
        if cx.markings.values[j] is None and cx.crossing.values[j] not in ("marked", "zebra", "traffic_signals"):
            continue
        p = cxs[j].centroid if cxs[j].geom_type != "Point" else cxs[j]
        near = [i for i in _segment_tree(keep).query(p.buffer(3.0))
                if int(keep["class"].values[i]) in config.MARKINGS_CLASSES and np.isfinite(width[i])]
        if not near:
            continue
        i = min(near, key=lambda i: keep.geometry.values[i].distance(p))
        g = keep.geometry.values[i]
        s = g.project(p)
        if s < 8 or s > g.length - 8:
            continue
        mk = cx.markings.values[j]
        style = XW_BARS if mk == "zebra" else XW_LADDER if mk in ("ladder", "ladder:skewed") else XW_LINES
        sh = float(keep["shift"].values[i])
        bands = way_on_strip(cxl[j], g, fork_move(keep, i, g), i) if cxl[j] is not None else []
        stats["xw_way"] += bool(bands)
        stats["xw_way_off_road"] += cxl[j] is not None and not bands
        on_way = bool(bands)
        bands = bands or [across(g, s, float(width[i]) / 2 + sh, float(width[i]) / 2 - sh, shift_delta(keep, i, g))]
        xwalks.append({"geom": span(bands), "pieces": bands, "way": on_way, "osm": True, "tagged": stated(mk), "node": -1, "end": -1,
                       "rec": (style, H["crosswalk_m"], max(float(start[i]), float(H["from_year"])), 0, 0,
                               "crosswalk", gone[i], i)})
        stats["xw_midblock"] += 1
    # --- one crosswalk per crossing: bands on the same street a few metres apart are one crossing
    kept, merged = merge_crosswalks(xwalks, keep.stname.values)
    for c in kept:
        if c["rec"][0]:
            for q in c.get("pieces", [c["geom"]]):
                geoms.append(q); rec.append(c["rec"])
            stats["xw_drawn_way" if c.get("way") else "xw_drawn_rule"] += 1
            stats["xw_drawn_skewed"] += not _square(c["geom"], keep.geometry.values[c["rec"][7]])
    stats["xw_merge"] = merged
    write_crosswalks([c for c in kept if c["rec"][0]], keep)

    geoms, rec, stats["joining_cut"] = end_at_street(geoms, rec, keep.geometry.values, width, carried,
                                                    {k: g.buffer(w / 2, cap_style="flat") for k, g, w in reversed(_STRIPS)})
    stats["lines_met"] = meet(geoms, rec, keep.geometry.values, width, carried)
    _, arr = read_layer(SCENE, "roads")
    on, eased = road_joins.join_lines(geoms, rec, arr["positions"].reshape(-1, 2), arr["startIndices"].astype(int), arr["width"], arr["cls"],
                                      (arr["start"] <= 2026) & (arr["end"] > 2026), keep)
    print(f"  lines at the joins of a road: {on:,} carried on to the node, {eased:,} eased over to their other half")
    short = short_ends(geoms, rec, keep.geometry.values, carried)
    short.assign(seg_id=keep.seg_id.values[short.i].astype("int64")).to_parquet(SCENE / "marking_ends.parquet", index=False)

    # a street carried on along its bridge past the city limit (network.export_streets): its lines go on with it
    past = carried_lines()
    row = {int(s): i for i, s in enumerate(keep.seg_id.values) if int(s) in past}
    stats["carried_on"] = carry_on(geoms, rec, {i: keep.geometry.values[i] for i in row.values()}, {i: past[s] for s, i in row.items()})
    print(f"  lines carried on past the city limit: {stats['carried_on']} on {len(row)} streets")

    geoms, rec = islands.cut_lines(geoms, rec)
    write(geoms, rec)
    road_joins.record(geoms, rec, keep)
    stats["traced_read"] = len(trace)
    report(rec, geoms, stats, corridor_report, keep)


_TREE: dict = {}


def _square(band: LineString, g: LineString) -> bool:
    """Whether a band lies square across its segment (within 1 degree), as the rule places one."""
    a = np.asarray(band.coords)
    d = a[-1] - a[0]
    _, t = frame_at(g, g.project(Point(*a.mean(axis=0))))
    return abs(float(d @ t)) < math.sin(math.radians(1.0)) * max(float(np.hypot(*d)), 1e-9)


def write_crosswalks(kept: list[dict], keep: gpd.GeoDataFrame) -> None:
    """The painted crosswalks as drawn, for the parked cars (pipeline/parked.py keeps them off the paint):
    data/scene/crosswalks.parquet, one row a band: seg_id, end (0, 1, or -1 mid-block), and the band's line in
    scene metres (WKB)."""
    rows = [(int(keep.seg_id.values[c["rec"][7]]), int(c.get("end", -1)), q) for c in kept
            for q in c.get("pieces", [c["geom"]])]
    pd.DataFrame({"seg_id": [r[0] for r in rows], "end": [r[1] for r in rows],
                  "geometry": shapely.to_wkb([r[2] for r in rows])}).to_parquet(SCENE / "crosswalks.parquet",
                                                                                index=False)


def _segment_tree(keep: gpd.GeoDataFrame) -> shapely.STRtree:
    if id(keep) not in _TREE:
        _TREE.clear()
        _TREE[id(keep)] = shapely.STRtree(keep.geometry.values)
    return _TREE[id(keep)]


def symbol_start(length: float, style: int) -> float:
    """The distance the shader starts a bike lane's or sharrow path's pattern from, so that a symbol begins at each
    multiple of the spacing: the first `bike_symbol_lead_m` in, or a little farther where the last would run off the
    path's end; none on a path too short to hold one whole."""
    every = S["sharrow_every_m"] if style == SHARROW else H["bike_symbol_every_m"]
    size, lead = H["bike_symbol_m"], H["bike_symbol_lead_m"]
    if length < size + 2 * lead:
        return size + 1.0                     # past the symbol at 0, and too short to reach the next
    n = math.floor((length - lead - size) / every) + 1
    cut = length - (lead + n * every)         # what the next symbol would show of itself before the end
    return -(lead + max(cut, 0.0))


CARRIED_NOT = ("arrow", "stop bar", "crosswalk", "median stripe")     # paint with a place of its own on the street


def carried_lines() -> dict[int, LineString]:
    """seg_id -> the drawn line of each street carried on past the city limit (network.export_streets), scene metres."""
    p = SCENE / "road_carried.parquet"
    if not p.exists():
        return {}
    t = pd.read_parquet(p)
    return {int(s): shapely.from_wkb(w) for s, w in zip(t.seg_id.values, t.wkb.values)}


def carry_on(geoms: list, rec: list[tuple], old: dict[int, LineString], new: dict[int, LineString]) -> int:
    """The lines along each street of `new` (segment -> its drawn line) carried on where that line leaves the City's
    (`old`): each line that runs to within 1 m of there, or past it, keeps its place across the street to the drawn
    line's end. A bridge's far half has the paint of its near half; the street's stop bars, crosswalks, and distances
    are its own as before. Changes `geoms` in place and returns the number of lines carried on."""
    n = 0
    for i, line in new.items():
        for flip in (False, True):
            g, h = (old[i].reverse(), line.reverse()) if flip else (old[i], line)
            a, b = np.asarray(g.coords), np.asarray(h.coords)
            m = min(len(a), len(b))
            apart = np.hypot(*(a[:m] - b[:m]).T) > 0.05
            same = int(np.argmax(apart)) if apart.any() else m       # leading vertices the two lines share
            if same < 2 or same == len(b):
                continue
            at = LineString(a[:same]).length
            if h.length - at < 1.0:
                continue
            for k, r in enumerate(rec):
                if r[7] != i or r[5] in CARRIED_NOT:
                    continue
                q = np.asarray(geoms[k].coords)
                s = shapely.line_locate_point(g, shapely.points(q))
                back = s[0] > s[-1]                                  # drawn against the street's line (a bike lane)
                if back:
                    q, s = q[::-1], s[::-1]
                if s[-1] < at - 1.0:
                    continue
                keep_ = q[s <= at - 0.01]
                if not len(keep_):
                    continue
                p, t = frame_at(g, max(float(shapely.line_locate_point(g, Point(keep_[-1]))) - 0.01, 0.0))
                off = float((keep_[-1] - p) @ np.array([-t[1], t[0]]))
                more = along(h, at, h.length, off)
                if more is None:
                    continue
                q = np.vstack([keep_, np.asarray(more.coords)])
                geoms[k] = LineString(q[::-1] if back else q)
                n += 1
    return n


def write(geoms: list[LineString], rec: list[tuple]) -> None:
    pos, starts, src = paths(np.array(geoms, dtype=object), simplify_m=0.05)
    r = np.array([x[:5] for x in rec], dtype="float64")[src]
    end = np.array([x[6] for x in rec], dtype="float64")[src]
    seg = np.array([x[7] for x in rec], dtype="int64")[src]
    pos, starts, tgz, tgo = profile_z(pos, starts, seg)
    # the distance along each path at each vertex, for the dashes and bars (app/src/scene/look/markings.ts)
    xy = pos.reshape(-1, 2).astype("float64")
    step = np.r_[0.0, np.hypot(*np.diff(xy, axis=0).T)]
    first = np.zeros(len(xy), dtype=bool); first[starts[:-1]] = True
    step[first] = 0.0
    cum = np.cumsum(step)
    base = np.repeat(cum[starts[:-1]], np.diff(starts))
    # a path with symbols starts where its first one falls a little way in (symbol_start)
    lead = np.zeros(len(starts) - 1)
    for k in np.flatnonzero((r[:, 0] >= BIKE) & (r[:, 0] <= SHARROW)):
        lead[k] = symbol_start(cum[starts[k + 1] - 1] - cum[starts[k]], int(r[k, 0]))
    dist = (cum - base + np.repeat(lead, np.diff(starts))).astype("float32")
    write_layer(SCENE, "markings", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "width": (r[:, 1].astype("float32"), 1), "style": (r[:, 0].astype("uint8"), 1),
        "start": (r[:, 2].astype("float32"), 1), "end": (end.astype("float32"), 1),
        "conf": (r[:, 3].astype("uint8"), 1), "rule": (r[:, 4].astype("uint8"), 1),
        "dist": (dist, 1), "tgz": (tgz, 1), "tgo": (tgo, 1),
    }, meta={"styles": {str(k): v for k, v in STYLE_NAMES.items()},
             "yellow_from": S["yellow_from"], "dash_m": [S["dash_m"], S["gap_m"]],
             "dash_old_m": [S["dash_old_m"], S["gap_old_m"]],
             "tgz": "per vertex, the street's height from terrain_profiles where the terrain step profiles it (a "
                    "bridge, a dip); -9999 drapes on the ground; tgo the part a structure adds (scene/terrain.ts)",
             "source": "City street centreline and Bike Network, City Intersection Controls, OpenStreetMap (c) "
                       "OpenStreetMap contributors (ODbL), data/manual/road_markings.yaml; lines by rule are "
                       "illustrative (DESIGN.md 2 rule 8, docs/road_markings.md)"})
    print(f"markings: {len(starts) - 1:,} paths, {len(pos) // 2:,} vertices")


def profile_z(pos: np.ndarray, starts: np.ndarray, seg: np.ndarray):
    """Each marking vertex's height where the terrain step gives its street a profile of its own (terrain_profiles:
    a street on a bridge or through a dip; scene/terrain.ts draws the roads on it), so the paint lies on the drawn
    road and not on the ground under it. Paths on a profiled street get a vertex every PROFILE_STEP_M. Elsewhere tgz
    is DRAPED and tgo 0, and the terrain drapes them as it drapes the roads there."""
    xy = pos.reshape(-1, 2).astype("float64")
    try:
        man, prof = read_layer(SCENE, "terrain_profiles")
    except FileNotFoundError:
        return pos, starts, np.full(len(xy), DRAPED, "float32"), np.zeros(len(xy), "float32")
    psi, ppos = prof["startIndices"], prof["positions"].reshape(-1, 2).astype("float64")
    rings: dict[int, list] = defaultdict(list)
    for k in range(man["count"]):
        if int(prof["which"][k]) != 0 or not (prof["from"][k] <= 2026 < prof["until"][k]):
            continue
        a, b = int(psi[k]), int(psi[k + 1])
        z, o = prof["tgz"][a:b].astype("float64"), prof["tgo"][a:b].astype("float64")
        if np.all(z == DRAPED):
            continue
        c = ppos[a:b]
        s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
        rings[_ROAD_SRC[int(prof["src"][k])]].append((LineString(c), s, z, o))
    out_xy, out_si, out_z, out_o = [], [0], [], []
    for p in range(len(starts) - 1):
        c = xy[starts[p]:starts[p + 1]]
        rs = rings.get(int(seg[p]))
        if rs:
            dense = [c[0]]
            for q0, q1 in zip(c[:-1], c[1:]):
                n = max(1, int(np.ceil(np.hypot(*(q1 - q0)) / PROFILE_STEP_M)))
                dense.extend(q0 + (q1 - q0) * t for t in np.arange(1, n + 1) / n)
            c = np.array(dense)
            z, o = np.full(len(c), DRAPED), np.zeros(len(c))
            for v, q in enumerate(c):
                pt = Point(q)
                line, s, rz, ro = min(rs, key=lambda r: r[0].distance(pt))
                d = line.project(pt)
                j = int(np.clip(np.searchsorted(s, d) - 1, 0, len(s) - 2))
                t = 0.0 if s[j + 1] == s[j] else (d - s[j]) / (s[j + 1] - s[j])
                za, zb = rz[j], rz[j + 1]
                if za == DRAPED or zb == DRAPED or (za < -9000) != (zb < -9000):   # nearest where the kinds differ
                    z[v], o[v] = (za, ro[j]) if t < 0.5 else (zb, ro[j + 1])
                else:
                    z[v], o[v] = za + (zb - za) * t, ro[j] + (ro[j + 1] - ro[j]) * t
        else:
            z, o = np.full(len(c), DRAPED), np.zeros(len(c))
        out_xy.append(c); out_z.append(z); out_o.append(o); out_si.append(out_si[-1] + len(c))
    return (np.concatenate(out_xy).astype("float32").ravel(), np.array(out_si, dtype="uint32"),
            np.concatenate(out_z).astype("float32"), np.concatenate(out_o).astype("float32"))


def report(rec, geoms, stats, corridors, keep) -> None:
    kinds = Counter()
    km = defaultdict(float)
    for (style, w, y0, conf, rule, kind, _end, _seg), g in zip(rec, geoms):
        kinds[(kind, rule)] += 1
        km[(kind, rule)] += g.length / 1000
    n = stats["segments"]
    lines = ["# Road markings", "",
             "Written by `uv run pipeline markings` (pipeline/markings.py; docs/road_markings.md). Do not edit.", "",
             "## What is drawn", "", "| marking | recorded or by rule | paths | km |", "|---|---|---:|---:|"]
    for (kind, rule), c in sorted(kinds.items()):
        lines.append(f"| {kind} | {'by rule' if rule else 'recorded'} | {c:,} | {km[(kind, rule)]:,.1f} |")
    lines += ["", "## Sources matched", "",
              f"- Segments of classes {', '.join(map(str, config.MARKINGS_CLASSES))} with a cross-section: {n:,}.",
              f"- With an OSM way along them: {stats['osm_matched']:,} ({stats['osm_matched'] / max(n, 1):.0%}); "
              f"with an OSM lane count each way: {stats['lanes_osm']:,} ({stats['km_lanes_osm']:,.0f} km). The rest take the "
              f"lane count by rule ({stats['km_lanes_rule']:,.0f} km). The centre line moves over for a turning lane on "
              f"{stats['centre_moves']:,} segments.",
              f"- Crosswalk bands at junction ends: {stats['xw_osm'] + stats['xw_rule'] + stats['xw_none'] + stats['xw_rule_yield']:,}. OSM "
              f"records a crossing at {stats['xw_osm']:,} of them ({stats['xw_osm_unmarked']:,} unmarked); "
              f"{stats['xw_rule']:,} more are drawn by rule at signals; {stats['xw_none']:,} have no crosswalk; at "
              f"{stats['xw_rule_yield']:,} signal ends OSM records the leg's crossing farther out (within "
              f"{H['rule_yield_m']:g} m), so none is drawn there by rule.",
              f"- One of two one-way carriageways the centreline gives a street, drawn from its middle: "
              f"{stats['paired']:,} segments.",
              f"- Mid-block crosswalks OSM records as marked: {stats['xw_midblock']:,}.",
              f"- Crossings drawn along OSM's `footway=crossing` way, clipped to the drawn roadway (`way_band`): "
              f"{stats['xw_way']:,}; with a way that misses the drawn roadway, placed by rule: "
              f"{stats['xw_way_off_road']:,}. Painted crosswalks drawn, after the merge: {stats['xw_drawn_way']:,} along an "
              f"OSM way, {stats['xw_drawn_rule']:,} placed by rule (a crossing node alone, a way off the drawn road, or "
              f"by rule at a signal); {stats['xw_drawn_skewed']:,} of all of them lie more than 1 degree off square "
              "across their street.",
              f"- Expressway and ramp segments (classes {', '.join(map(str, config.MARKINGS_HIGHWAY['classes']))}), edge "
              f"and lane lines their whole length: {stats['hw_segments']:,}; with an OSM lane count: "
              f"{stats['hw_osm_lanes']:,} ({stats['hw_osm_lanes'] / max(stats['hw_segments'], 1):.0%}), the rest by rule.",
              f"- At-grade ramps beside a street (pipeline/ramp_merge.py, reports/ramp_merges.md): lines between the "
              f"ramp's lane and the street's {stats['ramp_merge line']:,}, gore edges {stats['ramp_gore edge']:,}, gore "
              f"stripes {stats['ramp_gore stripe']:,} (all by rule).",
              f"- Traced from the 2025 photos (pipeline/traced.py): {stats['traced_read']:,} blocks read, {stats['traced_blocks']:,} drawn from the "
              f"trace ({stats['traced_m'] / 1000:,.1f} km), {stats['traced_not_used']:,} left to the rule, the rest along trolley tracks or without a drawn block.",
              f"- Segments "
              f"the centreline has as two-way that are one roadway of a divided road, painted one way: {stats['single']:,} "
              f"({stats['km_single']:,.1f} km).",
              f"- Expressways and ramps that part or join (pipeline/gores.py): {stats['fork_forks']:,} forks, "
              f"{stats['fork_gores']:,} gores ({stats['fork_gore_m'] / 1000:,.1f} km), {stats['fork_gore stripe']:,} chevrons, "
              f"{stats['fork_lane']:,} broken lines between lanes not yet parted; {stats['fork_apart']:,} pairs of branches "
              f"with no paving to stripe between them.",
              f"- OSM crossings mapped twice (a `footway=crossing` way through a crossing node) read as one: "
              f"{stats['xw_osm_ways_folded']:,} ways folded into their node.",
              f"- Crossings that still had two bands on one street (less than "
              f"{H['crosswalk_merge_gap_m']:g} m between them, or a junction band and an OSM crossing within "
              f"{H['crossing_snap_m']:g} m), merged to one (`merge_crosswalks`): "
              f"{stats['xw_merge']['crossings']:,}; bands dropped where the bands came from one node "
              f"{stats['xw_merge']['one node']:,}, from nearby nodes {stats['xw_merge']['nearby nodes']:,}, "
              f"and a junction band and a mid-block crossing {stats['xw_merge']['mid-block']:,}.",
              f"- Street ends where nothing crosses the street, so its lines carry on through the node (`carried_ends`): "
              f"{stats['carried_ends']:,}, {stats['carried_m'] / 1000:,.1f} km of street that had none; lines eased over to meet the "
              f"next piece's: {stats['lines_met']:,}; lines of the joining road ended at the street's edge: {stats['joining_cut']:,}.",
              f"- Stop bars (Intersection Controls): {stats['stop_bars']:,}.",
              f"- Trolley track pieces (pipeline/osm_features.py): {stats['rails']:,}. Lines by rule cut where they "
              f"would lie in a trolley's swept path: centre {stats['cut_centre']:,}, lane {stats['cut_lane']:,}, "
              f"parking edge {stats['cut_park']:,}, from the year the rails start (before it the line is whole).", "",
              "## Dated corridors (data/manual/road_markings.yaml)", "",
              "| corridor | kind | start | segments |", "|---|---|---:|---:|"]
    for e, segs in corridors:
        lines.append(f"| {e['id']} | {e['kind']} | {e['start']} | {len(segs)} |")
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "markings.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[5:5 + len(kinds) + 3]))
