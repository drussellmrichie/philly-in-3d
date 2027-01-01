"""How many travel lanes each street has each way, and where along it that changes (used by pipeline/markings.py;
docs/road_markings.md section 3, "Lanes").

**OpenStreetMap** says so where someone has mapped it: `lanes`, `lanes:forward`, `lanes:backward`, a middle turning lane
(`lanes:both_ways`, or `turn:lanes:both_ways`, or a total one more than its two directions), and the turning lanes at a
junction (`turn:lanes` and its two directions). A way ends where its lanes change, so one City segment (a block) can take
several: `osm_stretches`. Elsewhere the count is by rule (pipeline/markings.py).

A plan is in the segment's own drawn direction: `fwd` lanes run with it and lie on its right. Everything here but the
readers is pure and tested.
"""
from __future__ import annotations

import math
import re
from pathlib import Path
from typing import NamedTuple

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config
from .geom import to_scene_xy
from .paths import RAW

P = config.LANE_PLAN
LEFT, THROUGH, RIGHT = 1, 2, 4       # what a lane's arrow shows, added up
TURN_TAGS = ("lanes:both_ways", "turn:lanes:forward", "turn:lanes:backward", "turn:lanes:both_ways")


class Plan(NamedTuple):
    """Travel lanes across a street, in the drawn direction. None where no record says."""
    fwd: int | None = None
    back: int | None = None
    mid: int = 0                      # a middle turning lane for both directions
    turns_fwd: tuple[int, ...] = ()   # each forward lane's arrow, the driver's left to right (0 for none)
    turns_back: tuple[int, ...] = ()
    source: str = ""                  # "osm", "state", or "" (by rule)
    median: bool = False              # a painted median between the two directions


def number(v) -> int | None:
    """An OSM count: a whole number of lanes, None for anything else."""
    return int(float(v)) if isinstance(v, str) and re.fullmatch(r"\d+(\.0)?", v) else None


def turns(v) -> tuple[int, ...]:
    """`turn:lanes` as each lane's arrow, the driver's left to right: `left|through|` is (LEFT, THROUGH, 0)."""
    if not isinstance(v, str):
        return ()
    out = []
    for lane in v.split("|"):
        a = 0
        for t in lane.split(";"):
            t = t.strip()
            if t.startswith("merge"):
                continue
            a |= LEFT if t.endswith("left") or t == "reverse" else RIGHT if t.endswith("right") else THROUGH if t == "through" else 0
        out.append(a)
    return tuple(out)


def _tag(r, k):
    v = r.get(k)
    return v if isinstance(v, str) else None


def way_plan(r: dict, same: bool) -> Plan:
    """The plan of a street one OSM way carries, in the City segment's direction (`same`: the way runs with it). A
    one-way way's lanes all run its way."""
    total, both = number(_tag(r, "lanes")), number(_tag(r, "lanes_both_ways"))
    if _tag(r, "oneway") in ("yes", "-1"):
        with_it = same if r["oneway"] == "yes" else not same
        t = turns(_tag(r, "turn_lanes"))
        n = total or (len(t) or None)
        t = t if len(t) == n else ()
        return Plan(n, 0, 0, t, (), "osm" if n else "") if with_it else Plan(0, n, 0, (), t, "osm" if n else "")
    f, b = number(_tag(r, "lanes_forward")), number(_tag(r, "lanes_backward"))
    tf, tb = turns(_tag(r, "turn_lanes_forward")), turns(_tag(r, "turn_lanes_backward"))
    mid = min(both, 1) if both else int(_tag(r, "turn_lanes_both_ways") is not None)
    f, b = f or (len(tf) or None), b or (len(tb) or None)
    if total and f and b and not mid and total - f - b == 1:
        mid = 1                                   # a lane that belongs to neither direction
    if total and (f is None) != (b is None):
        rest = total - mid - (f or b)
        if rest >= 1:
            f, b = f or rest, b or rest
    if total and f is None and b is None and (total - mid) % 2 == 0 and total > mid:
        f = b = (total - mid) // 2
    if f is None or b is None:
        return Plan()
    tf, tb = tf if len(tf) == f else (), tb if len(tb) == b else ()
    return Plan(f, b, mid, tf, tb, "osm") if same else Plan(b, f, mid, tb, tf, "osm")


def pair_plan(a: Plan, b: Plan) -> Plan:
    """A two-way City segment OSM maps as two one-way carriageways, running opposite ways: a direction from each."""
    f, k = (a, b) if a.fwd else (b, a)
    if not f.fwd or not k.back:
        return Plan()
    return Plan(f.fwd, k.back, 0, f.turns_fwd, k.turns_back, "osm")


def fit(p: Plan, width: float, least: float) -> Plan:
    """The plan cut to what `width` holds at `least` metres a lane: a lane at a time from the direction with more, then
    from both, and the middle lane last. A direction that lost a lane loses its arrows: which lane went is unknown."""
    f, b, m = p.fwd or 0, p.back or 0, p.mid
    most = max(1, int(width / least + 1e-6))
    while f + b + m > most:
        if f > b and f > 1:
            f -= 1
        elif b > f and b > 1:
            b -= 1
        elif f > 1 and b > 1:
            f, b = f - 1, b - 1
        elif m:
            m = 0
        else:
            break
    return p._replace(fwd=f, back=b, mid=m, turns_fwd=p.turns_fwd if f == p.fwd else (),
                      turns_back=p.turns_back if b == p.back else ())


def runs(keys: list, s: np.ndarray, length: float, least: float) -> list[tuple[float, float, object]]:
    """Samples along a segment (`keys` at distances `s`) as stretches (from, to, key) that cover it end to end. A
    stretch shorter than `least` joins the longer of its neighbours, and a None joins whichever is beside it."""
    out: list[list] = []
    for k, x in zip(keys, s):
        if out and out[-1][2] == k:
            out[-1][1] = x
        else:
            out.append([x, x, k])
    if not out:
        return []
    for q, r in zip(out[:-1], out[1:]):
        q[1] = r[0] = (q[1] + r[0]) / 2
    out[0][0], out[-1][1] = 0.0, length
    while len(out) > 1:
        size = [(q[1] - q[0]) if q[2] is not None else 0.0 for q in out]
        k = int(np.argmin(size))
        if size[k] >= least:
            break
        side = [j for j in (k - 1, k + 1) if 0 <= j < len(out)]
        j = max(side, key=lambda j: (out[j][2] is not None, out[j][1] - out[j][0]))
        out[j][0], out[j][1] = min(out[j][0], out[k][0]), max(out[j][1], out[k][1])
        del out[k]
        k = 0
        while k + 1 < len(out):                      # neighbours of one kind that now touch
            if out[k][2] == out[k + 1][2]:
                out[k][1] = out[k + 1][1]
                del out[k + 1]
            else:
                k += 1
    return [tuple(q) for q in out]


# --------------------------------------------------------------------------------------------------------------------
# The records
# --------------------------------------------------------------------------------------------------------------------

def osm_ways() -> pd.DataFrame:
    """The OSM motor roads with their lanes, and the tags of `pipeline fetch --only osm_turn_lanes` joined on."""
    w = gpd.read_parquet(RAW / "osm_markings_ways.parquet")
    w = w[w.geometry.geom_type == "LineString"].reset_index(drop=True)
    p = Path(config.OSM_TURN_LANES_FILE) if config.OSM_TURN_LANES_FILE else RAW / "osm_turn_lanes.parquet"
    if not p.exists():
        raise SystemExit(f"{p} missing: run `pipeline fetch --only osm_turn_lanes` (no download)")
    t = pd.read_parquet(p).drop_duplicates("osm_id")
    return w.merge(t, on="osm_id", how="left", validate="many_to_one")


def twinned(keep: gpd.GeoDataFrame, use: list[int]) -> set[int]:
    """The segments of `use` with another of the same street name beside them, running their way, `twin_m` apart: two
    roadways of one divided road, or its service road."""
    G = keep.geometry.values
    mid = shapely.line_interpolate_point(G[use], 0.5, normalized=True)
    name = [bare(x) for x in keep.stname.values]
    a, b = shapely.STRtree(G).query(mid, predicate="dwithin", distance=P["twin_m"][1])
    out = set()
    for k, j in zip(a, b):
        i = use[k]
        if i in out or i == j or not name[i] or name[i] != name[j]:
            continue
        at = G[j].project(mid[k])
        q = G[j].interpolate(at)
        t = _tangent(G[i], G[i].length / 2)
        v = np.array([q.x - mid[k].x, q.y - mid[k].y])
        if np.hypot(*v) >= P["twin_m"][0] and abs(v @ t) < P["square_m"] and abs(float(t @ _tangent(G[j], at))) >= P["twin_parallel"]:
            out.add(i)
    return out


def carriageway(d: np.ndarray, one: np.ndarray, with_it: np.ndarray) -> str | None:
    """Whether a two-way segment is one roadway of a divided road, and its direction (FT with the line, TF against it),
    from the nearest OSM way at each of its samples: `d` metres off, one-way, and running with the line. It is where
    nearly every sample lies on a one-way way (`on_m`), all of them running one way."""
    if len(d) < 1 or np.mean(one & (d <= P["on_m"])) < P["on_share"]:
        return None
    share = float(np.mean(with_it[one]))
    return "FT" if share >= P["on_share"] else "TF" if share <= 1 - P["on_share"] else None


def off_links(dist: np.ndarray, links: np.ndarray, one: np.ndarray, runs_with: np.ndarray) -> np.ndarray:
    """Which of a segment's (way, sample) distances `dist` to leave out: a ramp's or slip road's way (`links`) where a
    through road's way that carries traffic the same way is in reach too, on a segment with one beside most of its
    samples. `one`: the ways that are one-way; `runs_with`: whether each runs with the segment at each sample. Where a ramp leaves a
    street, its way is for some metres the nearer one, and the street would have the ramp's lanes there."""
    through = (dist <= P["reach_m"]) & ~links[:, None]
    out = np.zeros(dist.shape, dtype=bool)
    for k in np.flatnonzero(links):
        beside = (through & (~one[:, None] | (one[k] & (runs_with == runs_with[k])))).any(axis=0)
        if beside.mean() > P["through_share"]:
            out[k] = beside
    return out


def osm_stretches(keep: gpd.GeoDataFrame, classes=config.MARKINGS_CLASSES) \
        -> tuple[dict[int, list[tuple[float, float, Plan]]], dict[int, str]]:
    """Each segment's stretches (from, to, plan) by the OSM ways along it: at points every `step_m`, the nearest way
    within `reach_m` that lies square to the point and runs its way; a two-way segment beside a one-way way takes the
    nearest one running back as well, within `pair_m` (`pair_plan`). Also the segments the City has as two-way that are
    one roadway of a divided road (`twinned`, `carriageway`), with their direction; their lanes all run that way."""
    w = osm_ways()
    recs = w.drop(columns="geometry").to_dict("records")
    ws = to_scene_xy(w.geometry).values
    tree = shapely.STRtree(ws)
    cos = math.cos(math.radians(P["bearing_deg"]))
    use = [i for i, (g, c) in enumerate(zip(keep.geometry.values, keep["class"].values))
           if int(c) in classes and g is not None and g.length >= 2]
    si, wi = tree.query(keep.geometry.values[use], predicate="dwithin", distance=P["pair_m"])
    near: dict[int, list[int]] = {}
    for a, b in zip(si, wi):
        near.setdefault(use[a], []).append(b)
    out, single = {}, {}
    twins = twinned(keep, [i for i in near if keep.oneway.values[i] not in ("FT", "TF")])
    for i, js in near.items():
        g = keep.geometry.values[i]
        n = max(1, int(g.length // P["step_m"]))
        s = (np.arange(n) + 0.5) * g.length / n
        pt = shapely.line_interpolate_point(g, s)
        xy = shapely.get_coordinates(pt)
        t = shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(s + 1, g.length))) \
            - shapely.get_coordinates(shapely.line_interpolate_point(g, np.maximum(s - 1, 0)))
        t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
        dist, same = np.full((len(js), n), np.inf), np.zeros((len(js), n), dtype=bool)
        for k, j in enumerate(js):
            h = ws[j]
            at = shapely.line_locate_point(h, pt)
            v = shapely.get_coordinates(shapely.line_interpolate_point(h, at)) - xy
            u = shapely.get_coordinates(shapely.line_interpolate_point(h, np.minimum(at + 1, h.length))) \
                - shapely.get_coordinates(shapely.line_interpolate_point(h, np.maximum(at - 1, 0)))
            u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]
            c = (u * t).sum(1)
            ok = (np.abs(c) >= cos) & (np.abs((v * t).sum(1)) < P["square_m"])
            dist[k, ok], same[k] = np.hypot(*v.T)[ok], c > 0
        two_way = keep.oneway.values[i] not in ("FT", "TF")
        one = np.array([recs[j]["oneway"] in ("yes", "-1") for j in js])
        runs_with = same ^ np.array([recs[j]["oneway"] == "-1" for j in js])[:, None]
        if two_way and i in twins:
            k = dist.argmin(axis=0)
            q = np.arange(n)
            way = carriageway(dist[k, q], one[k], runs_with[k, q])
            if way:
                single[i], two_way = way, False
        links = np.array([str(recs[j]["highway"]).endswith("_link") for j in js])
        dist[off_links(dist, links, one, runs_with)] = np.inf
        keys = []
        for q in range(n):
            k = int(np.argmin(dist[:, q]))
            if dist[k, q] > P["reach_m"]:
                keys.append(None)
                continue
            other = -1
            if two_way and one[k]:
                d = np.where(one & (runs_with[:, q] != runs_with[k, q]), dist[:, q], np.inf)
                o = int(np.argmin(d))
                other = js[o] if d[o] <= P["pair_m"] else -1
            keys.append((js[k], bool(same[k, q]), other, bool(same[o, q]) if other >= 0 else False))
        plans = {None: None}
        for key in set(keys) - {None}:
            j, sm, o, sm_o = key
            p = way_plan(recs[j], sm)
            if two_way and recs[j]["oneway"] in ("yes", "-1"):
                p = pair_plan(p, way_plan(recs[o], sm_o)) if o >= 0 else Plan()
            plans[key] = p
        out[i] = [(a, b, p or Plan()) for a, b, p in runs([plans[k] for k in keys], s, g.length, P["least_m"])]
    return out, single


_DROP = set("N S E W ST AV AVE RD BLVD BLV DR LN PKWY PK SQ PL HWY WAY EXT TER CIR".split())


def bare(name) -> str:
    """A street name without its direction and type, as the two agencies spell those differently."""
    return " ".join(x for x in re.sub(r"[^A-Z0-9 ]", " ", str(name).upper()).split() if x not in _DROP)


def _tangent(g, s: float) -> np.ndarray:
    a, b = g.interpolate(max(0.0, s - 1.0)), g.interpolate(min(g.length, s + 1.0))
    t = np.array([b.x - a.x, b.y - a.y])
    return t / max(float(np.hypot(*t)), 1e-9)

