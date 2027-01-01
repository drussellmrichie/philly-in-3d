"""The lane lines lie on the roads they are painted on, and the yellow ones are in the photos (pipeline validate).

`pipeline markings` copies each profiled road's height out of `terrain_profiles`, so a `terrain` run without a
`markings` run after it leaves the paint at the roads' old heights: over the road, or under it, and beside it from
the side. The first check compares each marking vertex that has a height of its own with the road profiles near it in plan.

The second looks for yellow lines on streets where the City's 2025 photo shows none (data/manual/yellow_lines_read.csv,
pipeline/yellow_lines.py).
"""
from __future__ import annotations

import numpy as np
import shapely
from scipy.spatial import cKDTree

from .binio import read_layer
from .paths import SCENE

STEP_M = 4.0        # the road profiles' samples for the check
NEAR_M = 14.0       # how far from a road's centre its paint lies, and a sample's spacing
OFF_M = 1.0         # heuristic: paint further than this over or under every road near it is not on one
YELLOW_NEAR_M = 9.0          # heuristic: a yellow line belongs to the street whose centreline is nearest its middle, within this
YELLOW_ALLOWED_KM = 10.0     # heuristic: lines of a divided road's other half, and of a street that meets at a small angle
ALLOWED = 300       # heuristic: a line's end past the road's last sample, and paint beside wide interchanges; stale paint is thousands


def off_road(xy: np.ndarray, z: np.ndarray, road_xy: np.ndarray, road_z: np.ndarray) -> np.ndarray:
    """Each paint vertex's height from the nearest-in-height road sample within NEAR_M of it (inf with none)."""
    out = np.full(len(z), np.inf)
    for i, js in enumerate(cKDTree(road_xy).query_ball_point(xy, NEAR_M)):
        if js:
            out[i] = np.abs(road_z[js] - z[i]).min()
    return out


def samples(starts: np.ndarray, pos: np.ndarray, z: np.ndarray, keep: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Every STEP_M along the kept profiles, at their heights; none across a vertex that drapes on the ground."""
    ps, zs = [], []
    for k in np.flatnonzero(keep):
        a, b = int(starts[k]), int(starts[k + 1])
        p, h = pos[a:b], z[a:b]
        s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        t = np.union1d(s, np.arange(0.0, s[-1], STEP_M))
        j = np.clip(np.searchsorted(s, t, side="right") - 1, 0, len(s) - 2)
        ok = (h[j] > -9000) & (h[j + 1] > -9000)
        ps.append(np.c_[np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])][ok]); zs.append(np.interp(t, s, h)[ok])
    return np.concatenate(ps), np.concatenate(zs)


def unseen_yellow(paths: np.ndarray, streets: np.ndarray, bare: np.ndarray) -> np.ndarray:
    """Which of the yellow lines `paths` lie along a street the photo shows without one: the street nearest the line's
    middle is `bare`. `streets` are centrelines in the paths' metres."""
    mid = shapely.line_interpolate_point(paths, 0.5, normalized=True)
    at, near = shapely.STRtree(streets).query_nearest(mid, max_distance=YELLOW_NEAR_M, all_matches=False)
    out = np.zeros(len(paths), bool)
    out[at] = bare[near]
    return out


def check_yellow(err) -> None:
    from . import config, traced, yellow_lines
    from .markings import CENTRE, TURN_EDGE, YELLOW, load_streets
    rows = yellow_lines.read()
    if not rows:
        return
    _, m = read_layer(SCENE, "markings")
    keep = load_streets()[0]
    seen = yellow_lines.settle(rows, yellow_lines.blocks_of(keep))
    there: dict[int, bool] = {}
    for (sid, _), s in seen.items():
        there[sid] = there.get(sid, False) or s.there
    pilot = set(traced.read())           # their lines come from the photos at 3 inches a pixel
    bare = np.array([not there.get(int(s), True) and int(s) not in pilot for s in keep.seg_id.values])
    st, xy = m["startIndices"].astype(int), m["positions"].reshape(-1, 2).astype("float64")
    k = np.flatnonzero(np.isin(m["style"], (CENTRE, TURN_EDGE, YELLOW)) & (m["end"] >= config.FOREVER) & (np.diff(st) > 1))
    paths = np.array([shapely.LineString(xy[st[i]:st[i + 1]]) for i in k], dtype=object)
    bad = unseen_yellow(paths, keep.geometry.values, bare)
    km = shapely.length(paths[bad]).sum() / 1000
    print(f"yellow lines: {km:.1f} km of {shapely.length(paths).sum() / 1000:,.0f} km on streets the 2025 photos show without one")
    if km > YELLOW_ALLOWED_KM:
        err(f"markings: {km:.1f} km of yellow line on streets the City's 2025 photos show without one "
            f"(data/manual/yellow_lines_read.csv; {YELLOW_ALLOWED_KM:g} km allowed): run `pipeline markings`")


def check(err, warn) -> None:
    if (SCENE / "markings.json").exists() and (SCENE / "roads.json").exists():
        check_yellow(err)
    try:
        man, prof = read_layer(SCENE, "terrain_profiles")
        _, paint = read_layer(SCENE, "markings")
    except FileNotFoundError:
        return
    z = paint["tgz"].astype("float64")
    has = z > -9000
    if not has.any():
        return
    road_xy, road_z = samples(prof["startIndices"], prof["positions"].reshape(-1, 2).astype("float64"),
                              prof["tgz"].astype("float64"), prof["which"][:man["count"]] == 0)
    d = off_road(paint["positions"].reshape(-1, 2).astype("float64")[has], z[has], road_xy, road_z)
    n = int((d > OFF_M).sum())
    if n > ALLOWED:
        err(f"markings: {n:,} of {len(d):,} lane-line points with a height of their own are more than {OFF_M:g} m from any "
            f"road there: run `pipeline markings` after `pipeline terrain`")
