"""Divided roads: a street the centreline carries as two or more parallel carriageways of the same name (the Benjamin
Franklin Parkway's inner and outer roadways, Roosevelt Boulevard's express and local lanes, Broad Street around City
Hall). Used by `pipeline/network.py` (the drawn width and sidewalk) and `pipeline/streets.py` (the curb on each side).

The City's curb probe (tools/curb_coverage.py) measures a carriageway from its curb to the next curb across the
street. Where the median between two carriageways is paved, painted, or missing from the curb layer, it runs on to the
far carriageway's curb, and each carriageway was drawn at the width of both: the strips overlap, and the pair is drawn
wider than the street by the separation of their centrelines. Two rules fix it (docs/design/network.md, "Divided
roads"):

1. Where a carriageway's drawn strip overlaps its twin's and its measured width is more than the twins' separation,
   the probe spanned the twin, and the separation is taken off it (# heuristic: both centrelines run equally far into
   their carriageways). The pair then covers exactly the span the probe measured, outer curb to outer curb: on South
   Broad Street, whose painted median the centrelines straddle, the two strips meet over it.
2. A width by class (not measured) that still overlaps its twin is cut so the two just meet. Widths the curbs measured
   are left after rule 1: their overlap is paving the probe found continuous.

A median between strips that do not overlap is left as it is, and stays ground; the sidewalk band beside it is narrowed
(`median_walk`). Expressways (class 1, drawn by rule) are twins of the streets beside them but keep their own width.

Everything here works in metres on the geometry it is given (scene metres or UTM).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import shapely

from . import config

P = config.DIVIDED_ROAD


def _frames(g, fr: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Points at fractions `fr` along g and the unit tangent there."""
    s = fr * g.length
    p = shapely.line_interpolate_point(g, s)
    a = shapely.line_interpolate_point(g, np.maximum(s - 1.0, 0.0))
    b = shapely.line_interpolate_point(g, np.minimum(s + 1.0, g.length))
    xy = shapely.get_coordinates(p)
    t = shapely.get_coordinates(b) - shapely.get_coordinates(a)
    t /= np.maximum(np.hypot(t[:, 0], t[:, 1]), 1e-9)[:, None]
    return xy, t


def twins(geoms, names, eligible: np.ndarray | None = None) -> pd.DataFrame:
    """Each segment's nearest parallel carriageway of the same name on its left (+1) and right (-1).

    A segment `j` is `i`'s twin on one side where, at most of `i`'s sample points (P["fractions"] along it), the
    nearest point of `j` lies square to `i` (# heuristic: its offset along `i` is under P["square"] of the distance),
    between P["min_sep_m"] and P["max_sep_m"] away, and `j` runs the same line there (|cos| over P["parallel"]).
    Segments shorter than P["min_len_m"] are not tested. Returns rows (i, j, side, sep_m), `sep_m` the median distance
    over the points that passed, and only the nearest twin per (i, side)."""
    geoms = np.asarray(geoms, dtype=object)
    names = np.asarray(names, dtype=object)
    n = len(geoms)
    ok = np.ones(n, dtype=bool) if eligible is None else np.array(eligible, dtype=bool)
    ok &= np.array([g is not None and not g.is_empty and g.geom_type == "LineString" for g in geoms])
    ok &= np.array([isinstance(x, str) and x != "" for x in names])
    idx = np.flatnonzero(ok)
    tree = shapely.STRtree(geoms[idx])
    fr = np.asarray(P["fractions"], dtype=float)
    rows = []
    for i in idx:
        g = geoms[i]
        if g.length < P["min_len_m"]:
            continue
        pts, tan = _frames(g, fr)
        best: dict[int, tuple[float, int]] = {}
        for jj in tree.query(g, predicate="dwithin", distance=P["max_sep_m"]):
            j = idx[jj]
            if j == i or names[j] != names[i]:
                continue
            h = geoms[j]
            sides, seps = [], []
            for p, t in zip(pts, tan):
                pp = shapely.Point(p)
                s = h.project(pp)
                q = np.asarray(h.interpolate(s).coords[0])
                v = q - p
                d = float(np.hypot(*v))
                if not (P["min_sep_m"] <= d <= P["max_sep_m"]) or abs(float(v @ t)) > P["square"] * d:
                    continue
                q1 = np.asarray(h.interpolate(max(s - 2.0, 0.0)).coords[0])
                q2 = np.asarray(h.interpolate(min(s + 2.0, h.length)).coords[0])
                u = q2 - q1
                u /= max(float(np.hypot(*u)), 1e-9)
                if abs(float(u @ t)) < P["parallel"]:
                    continue
                sides.append(1 if t[0] * v[1] - t[1] * v[0] > 0 else -1)
                seps.append(d)
            if 2 * len(seps) <= len(fr) or len(set(sides)) != 1:
                continue
            side, sep = sides[0], float(np.median(seps))
            if side not in best or sep < best[side][0]:
                best[side] = (sep, j)
        for side, (sep, j) in best.items():
            rows.append((int(i), int(j), side, sep))
    return pd.DataFrame(rows, columns=["i", "j", "side", "sep_m"])


def own_widths(width: np.ndarray, measured: np.ndarray, tw: pd.DataFrame,
               fixed: np.ndarray | None = None) -> tuple[np.ndarray, dict]:
    """Rules 1 and 2 of the module docstring on each segment's drawn width (m), pair by pair of twins whose drawn
    strips overlap by more than P["overlap_tol_m"], nearest pairs first. Rule 1 is not applied where it would leave
    less than P["own_min_m"]: the two widths then read as each carriageway's own, a little wider than the room
    between the centrelines, and are left. `measured` marks the widths the curbs measured;
    `fixed` the segments whose width is kept (expressways). Returns the new widths and counts for the report."""
    w = np.asarray(width, dtype="float64").copy()
    measured = np.asarray(measured, dtype=bool)
    fixed = np.zeros(len(w), dtype=bool) if fixed is None else np.asarray(fixed, dtype=bool)
    stats = {"twins": int(tw.i.nunique()) if len(tw) else 0, "overlapping": 0, "spanned": 0, "cut": 0, "left": 0}
    if tw.empty:
        return w, stats
    pairs = tw.assign(a=np.minimum(tw.i, tw.j), b=np.maximum(tw.i, tw.j)).groupby(["a", "b"]).sep_m.min()
    spanned, cut = set(), set()

    def over(a, b, sep):
        return (w[a] + w[b]) / 2 > sep + P["overlap_tol_m"]
    for (a, b), sep in pairs.sort_values().items():
        if not over(a, b, sep):
            continue
        stats["overlapping"] += 1
        for k in (a, b):                                        # rule 1, on each that measured across the twin
            if (measured[k] and not fixed[k] and k not in spanned and w[k] > sep + P["span_tol_m"]
                    and w[k] - sep >= P["own_min_m"]):
                w[k] -= sep
                spanned.add(k)
        for k, o in ((a, b), (b, a)):                           # rule 2, on widths by class
            if over(a, b, sep) and not measured[k] and not fixed[k]:
                w[k] = max(2 * sep - w[o], config.STREET_WIDTH_RANGE_M[0]) if (measured[o] or fixed[o]) else sep
                cut.add(k)
        stats["left"] += bool(over(a, b, sep))
    stats["spanned"], stats["cut"] = len(spanned), len(cut)
    return w, stats


def median_walk(walk: np.ndarray, width: np.ndarray, tw: pd.DataFrame) -> np.ndarray:
    """The sidewalk band (drawn the same on both sides of a road) where a twin lies beside it: a median at least
    P["walk_min_gap_m"] wide between the two drawn roadways keeps all but P["walk_gap_share"] of it per side as ground
    (# heuristic: the Parkway's and the Boulevard's medians are grass with a path at most; the outer sidewalk narrows
    with it, since the band is one width). A narrower median (painted, or a curb's width) is left as it was."""
    out = np.asarray(walk, dtype="float32").copy()
    if tw.empty:
        return out
    gap = tw.sep_m.values - (width[tw.i.values] + width[tw.j.values]) / 2
    g = pd.Series(gap, index=tw.i.values).groupby(level=0).min()
    wide = g.values >= P["walk_min_gap_m"]
    k = g.index.values[wide]
    out[k] = np.minimum(out[k], P["walk_gap_share"] * g.values[wide]).astype("float32")
    return out


def curb_sides(left: np.ndarray, right: np.ndarray, tw: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray,
                                                                         np.ndarray]:
    """The curb offset on each side (`pipeline/streets.py` curb_offsets) by rule 1, per side: an offset on the side of a
    twin that reaches more than half of P["span_tol_m"] past the twin's centreline ran on to the twin's far curb, and
    the separation is taken off it. Returns the two offsets and, per side, whether it was so corrected: that side faces
    a paved or painted median, not a curb."""
    out = {1: np.asarray(left, dtype="float64").copy(), -1: np.asarray(right, dtype="float64").copy()}
    med = {1: np.zeros(len(out[1]), dtype=bool), -1: np.zeros(len(out[1]), dtype=bool)}
    for side in (1, -1):
        t = tw[tw.side == side]
        if t.empty:
            continue
        i, sep = t.i.values, t.sep_m.values
        o = out[side]
        span = o[i] > sep + P["span_tol_m"] / 2
        span &= o[i] - sep >= P["own_min_m"] / 2
        o[i[span]] = o[i[span]] - sep[span]
        med[side][i[span]] = True
    return out[1], out[-1], med[1], med[-1]
