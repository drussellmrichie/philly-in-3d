"""A flat level of a building drawn whole, on one ground (docs/height_check.md, One level, one ground).

The scene draws outer rings, so the splitters (tools/make_tower_massing.py, building_steps.py, roof_levels.py) cut a level with something standing in
it into pieces without holes. The page stands each ring on the lowest ground under it, so on a slope the pieces of one flat roof would step.
`pipeline export` therefore:

1. joins the pieces of a building that touch and are of one height (`whole_levels`). A taller part inside a joined level stands in it; a lower
   part or a court stays open, and the outline is led through it as through any courtyard (geom.open_courtyards);
2. stands each joined level on the middle ground under it (`level_tops`): its height in the bundle takes up the difference from the lowest
   ground, where the page starts it. What stands mostly against a joined level goes up or down with it. Either rises further where the ground
   would cover as much of it as `ground_checks.buried_roofs` counts. A pier's open deck is the ground the survey sees there, and its height is
   counted from the water: it lies on its middle ground, and a shed on it stands at its full height over it.
   A piece inside another building's outline (a pier's levels show the sheds that have outlines of their own) stays under that building's roof.

`steps` finds what is left: touching pieces of one level whose tops are drawn apart.
"""
from __future__ import annotations

import json
import zlib

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config

P = config.ONE_LEVEL
FT = config.FT_TO_M
OUT = "level_ground.parquet"     # in data/scene: ring, lift_m, what `level_tops` added to a ring's height


def touching(g: np.ndarray, near: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Pairs i < j of polygons within `near` of each other, and the length of j's wall along i."""
    i, j = shapely.STRtree(g).query(shapely.buffer(g, near), predicate="intersects")
    i, j = i[i < j], j[i < j]
    return i, j, shapely.length(shapely.intersection(shapely.boundary(g[j]), shapely.buffer(g[i], near)))


def _groups(n: int, i: np.ndarray, j: np.ndarray) -> np.ndarray:
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    return connected_components(coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)), directed=False)[1]


def _joined(own: list, taller: np.ndarray) -> shapely.Geometry:
    """The pieces as one polygon; a hole that `taller` parts fill is closed, as they stand in the level, and so is a crack."""
    near = P["near_m"] / FT
    u = shapely.union_all(own)
    if u.geom_type != "Polygon":      # corners a little apart
        u = shapely.union_all([p.buffer(near, join_style="mitre") for p in own]).buffer(-near, join_style="mitre")
    if u.geom_type != "Polygon":
        return u
    keep = []
    for r in u.interiors:
        h = shapely.Polygon(r)
        t = [q for q in taller if q.intersects(h)]
        if h.difference(shapely.union_all(t).buffer(near)).area * FT ** 2 > P["hole_m2"] if t else h.area * FT ** 2 > P["hole_m2"]:
            keep.append(r)
    return shapely.Polygon(u.exterior, keep)


def whole_levels(tp: gpd.GeoDataFrame, leave: set) -> gpd.GeoDataFrame:
    """`tp` (fid, part_n, height_m, area_m2, geometry in feet) with the touching pieces of one height in each building joined, `joined` how many
    each row is of. The buildings in `leave` stay as they are."""
    tp = tp.reset_index(drop=True).assign(joined=1)
    k = np.flatnonzero(~tp["fid"].isin(leave).to_numpy())
    g, f, h = tp.geometry.to_numpy()[k], tp["fid"].to_numpy()[k], tp["height_m"].to_numpy(dtype=float)[k]
    i, j, wall = touching(g, P["near_m"] / FT)
    m = (f[i] == f[j]) & (np.abs(h[i] - h[j]) < P["same_m"]) & (wall * FT >= P["wall_m"])
    c = _groups(len(k), i[m], j[m])
    drop = []
    for q in np.flatnonzero(np.bincount(c) > 1):
        own = k[c == q]
        own = own[np.argsort(tp["part_n"].to_numpy()[own])]
        others = k[(f == f[c == q][0]) & (h > h[c == q][0] + P["same_m"])]
        u = _joined([tp.geometry[a] for a in own], tp.geometry.to_numpy()[others])
        if u.geom_type != "Polygon" or not u.is_valid:
            continue
        tp.at[own[0], "geometry"] = shapely.geometry.polygon.orient(u, -1.0)
        tp.at[own[0], "area_m2"], tp.at[own[0], "joined"] = u.area * FT ** 2, len(own)
        drop += own[1:].tolist()
    out = tp.drop(index=drop).reset_index(drop=True)
    print(f"one level: {int((out.joined > 1).sum())} levels of {out[out.joined > 1].fid.nunique()} buildings joined from {int(out.joined[out.joined > 1].sum())} pieces")
    return out


def ground_of(poly: shapely.Geometry, ground, step: float, year: float) -> np.ndarray:
    """The ground at points `step` apart inside `poly`, or at its corners where none falls inside."""
    x0, y0, x1, y1 = poly.bounds
    x, y = (a.ravel() for a in np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step)))
    on = shapely.contains_xy(poly, x, y)
    if not on.any():
        x, y = shapely.get_coordinates(poly).T
        on = slice(None)
    return ground(x[on], y[on], year)


class Ground:
    """The drawn ground in a given year, as the page reads it for a building's base (app/src/scene/ground_read.ts readerAt), before the exaggeration."""

    def __init__(self, scene):
        m = json.loads((scene / "terrain.json").read_text())
        n, shape = m["nx"] * m["ny"], (m["ny"], m["nx"])
        raw = zlib.decompress((scene / m["file"]).read_bytes())
        self.today = np.cumsum(np.cumsum(np.frombuffer(raw, "<i2", n).reshape(shape).astype(np.int32), axis=0), axis=1) * m["step_m"]
        g = np.frombuffer(raw, "<u2", n, n * 2).reshape(shape)
        self.since = np.where(g >> 7 > 0, (g >> 7).astype(np.int32) + 1600, -9999)      # the year the ground took today's height
        d = (g & 127).astype(np.int32)
        self.before = np.where(d > 63, d - 128, d) * 0.5
        self.m = m

    def __call__(self, x, y, year: float) -> np.ndarray:
        m = self.m
        gx, gy = (np.asarray(x) - m["x0"]) / m["cell_m"] - 0.5, (np.asarray(y) - m["y0"]) / m["cell_m"] - 0.5
        c, r = np.clip(np.floor(gx).astype(int), 0, m["nx"] - 2), np.clip(np.floor(gy).astype(int), 0, m["ny"] - 2)
        fx, fy = np.clip(gx - c, 0, 1), np.clip(gy - r, 0, 1)
        at = lambda r, c: self.today[r, c] + np.where(year < self.since[r, c], self.before[r, c], 0.0)   # noqa: E731
        return (at(r, c) * (1 - fx) + at(r, c + 1) * fx) * (1 - fy) + (at(r + 1, c) * (1 - fx) + at(r + 1, c + 1) * fx) * fy


def clear_top(z: np.ndarray, area: float) -> float:
    """The lowest top (m, in the terms of `z`, the ground at points spread over a roof of `area` m2) that the ground does not cover: less than half
    the share, and half the area, that config.GROUND_CHECKS counts as a buried roof."""
    q = config.GROUND_CHECKS
    return float(np.quantile(z, 1 - min(q["buried_share"], q["buried_m2"] / area) / 2))


def rings(pos: np.ndarray, st: np.ndarray, k: np.ndarray) -> np.ndarray:
    xy = pos.reshape(-1, 2).astype(float)
    return shapely.buffer(np.array([shapely.Polygon(xy[st[i]:st[i + 1]]) for i in k], dtype=object), 0)


def level_tops(pos: np.ndarray, st: np.ndarray, height: np.ndarray, group: np.ndarray, joined: np.ndarray, start: np.ndarray, ground, exag: float,
               deck: np.ndarray | None = None, solid: np.ndarray | None = None) -> np.ndarray:
    """What to add to each ring's height (m). `ground(x, y, year)` in scene metres; `group` each ring's building; `joined` the rings that are
    joined levels; `start` the year each was built; `deck` the open decks of piers;
    `solid` the rings that stand on the ground today, which hide another building's piece inside them. The page starts a ring at `exag` times the lowest ground at its corners."""
    add = np.zeros(len(height))
    k = np.flatnonzero(np.isin(group, group[joined]))
    if not len(k):
        return add
    g = rings(pos, st, k)
    xy = pos.reshape(-1, 2)
    base = np.array([exag * ground(*xy[st[a]:st[a + 1]].T, start[a]).min() for a in k])
    top = np.full(len(k), np.nan)
    lead = joined[k]
    dk = np.zeros(len(k), bool) if deck is None else deck[k]
    tall = np.where(dk, P["deck_m"], height[k])      # over the ground the level stands on
    under = {}      # the ground under the parts that may move, read closely enough for the smallest share that counts
    for a in range(len(k)):
        under[a] = exag * ground_of(g[a], ground, float(np.clip(np.sqrt(g[a].area / 2000), 0.5, P["ground_step_m"])), start[k[a]])
    for a in np.flatnonzero(lead):
        top[a] = max(np.median(under[a]) + tall[a], base[a] + height[k[a]] if dk[a] else clear_top(under[a], g[a].area))
    i, j = shapely.STRtree(g[lead]).query(shapely.buffer(g, P["near_m"]), predicate="intersects")
    j = np.flatnonzero(lead)[j]
    m = ~lead[i] & (group[k[i]] == group[k[j]])
    i, j = i[m], j[m]
    wall = shapely.length(shapely.intersection(shapely.boundary(g[i]), shapely.buffer(g[j], P["near_m"]))) / shapely.length(shapely.boundary(g[i]))
    for n in np.argsort(wall):       # the level it has most wall against comes last
        if wall[n] >= P["against"]:
            top[i[n]] = max(top[j[n]] + height[k[i[n]]] - tall[j[n]], clear_top(under[i[n]], g[i[n]].area))
    d = np.where(np.isfinite(top), top - base - height[k], 0.0)
    if solid is not None:
        s = np.flatnonzero(solid & (np.diff(st) > 3))
        i, j = shapely.STRtree(np.array([shapely.Polygon(xy[st[a]:st[a + 1]]) for a in s], dtype=object)).query(shapely.point_on_surface(g), predicate="intersects")
        d[i[(group[s[j]] != group[k[i]]) & ~dk[i]]] = 0.0
    d = np.maximum(d, np.minimum(config.MIN_PLAUSIBLE_HEIGHT_M - height[k], 0.0))
    add[k] = np.round(d, 1)
    return add


def lifts(scene, n: int) -> np.ndarray:
    """What the last export added to each of the bundle's `n` rings, by ring."""
    out = np.zeros(n)
    if (scene / OUT).exists():
        r = pd.read_parquet(scene / OUT)
        if len(r) and int(r.rings.iloc[0]) == n:
            out[r.ring] = r.lift_m
    return out


def steps(a: dict, lift: np.ndarray, ground, exag: float, year: float = 2026.0) -> pd.DataFrame:
    """Touching rings of one building and one level (m of `wall`) and how far apart the page draws their tops (`step`): ring, other, step, wall."""
    st = a["startIndices"].astype(int)
    group = np.cumsum(a["cont"] == 0)
    k = np.flatnonzero((np.bincount(group)[group] > 1) & (a["tier"] == 0) & (a["start"] <= year) & (a["end"] > year) & (np.diff(st) > 3))
    g = rings(a["positions"], st, k)
    h = a["height"].astype(float) - lift
    xy = a["positions"].reshape(-1, 2).astype(float)
    top = np.array([exag * ground(*xy[st[i]:st[i + 1]].T, a["start"][i]).min() for i in k]) + a["height"][k]
    i, j, wall = touching(g, P["near_m"])
    m = (group[k[i]] == group[k[j]]) & (np.abs(h[k[i]] - h[k[j]]) < P["same_m"]) & (wall >= P["wall_m"])
    i, j = i[m], j[m]
    return pd.DataFrame(dict(ring=k[i], other=k[j], group=group[k[i]], step=np.abs(top[i] - top[j]), wall=wall[m]))
