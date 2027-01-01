"""Which walls of a building face the street, and which are party walls (DESIGN.md 10.3, walls).

Each wall of an extant building's footprint gets one of four codes, one byte per vertex of the bundle's rings (the
wall from vertex v to v + 1 takes vertex v's code; the closing vertex takes 0):

    0  not judged: not an extant building, or no curb data; the app keeps its long-axis rule
    1  front: the wall looks onto a street's pavement, no farther than the building's nearest such wall plus
       WALL_FRONT_SLACK_M, and within WALL_FRONT_REACH_M, with no other building between
    2  party: another building's footprint lies just outside the wall (WALL_PARTY_PROBE_M) along most of it
    3  other: a back or side wall that is neither
    4 + h  party against a podium, blank up to h metres (rounded up) and windowed above: the neighbour is lower than
       the building and lies along at least WALL_PODIUM_SHARE of its walls, so it is the base the building stands on,
       often a separate footprint of the same development. Any other party wall is a lot-line wall, which has no
       openings to the top, even above a lower neighbour. A tall building with a curtain wall (WALL_GLASS_TOWER_M) is
       the exception: its glass goes round the building, so any lower neighbour blanks it only to its own height.
    254  a seam: the line along which an outline is led in to a courtyard and back (pipeline/geom.py open_courtyards), inside the building; the page
         draws it as a step of a measured roof, blank and near the roof's tone (app/src/scene/measured.ts STEP_CODE)
    255  other, and carrying a surveyed painted base (none today); podium heights stop short of it

A neighbour counts only if the two buildings stand at the same time for some years, so a wall beside a lot cleared
before the building went up is not a party wall. The street is the City's curb polygons of drivable pavement (fcode 1000, data/raw/curbs_all.geojson, fetched by
`tools/curb_coverage.py fetch`; reports/curb_coverage.md). Both judgements use today's curbs and every footprint the
scene holds whose years overlap the building's own, so a wall whose neighbour has since gone stays a party wall, as an
exposed party wall stays blank.
The codes only decide where the app draws windows, shop fronts, and doors, which are illustrative detail: they never
move, date, or count anything. A front is one of the street-facing walls within a slack of the nearest, so that a set-back house still fronts its
street and a corner house fronts two.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import shapely

from . import config
from .geom import seams, to_scene_xy
from .paths import RAW, SCENE

UNJUDGED, FRONT, PARTY, OTHER, PODIUM0 = 0, 1, 2, 3, 4
SEAM = 254
OTHER_BASE = 255     # an `other` wall that carries a surveyed painted base
CURBS = RAW / "curbs_all.geojson"
CACHE = SCENE / "pavement_tiles.parquet"    # the tiles below, remade when the curbs file is newer
PAVEMENT_FCODE = 1000
TILE_M = 300.0


def pavement_scene() -> np.ndarray | None:
    """The curb layer's pavement in scene metres, cut into tiles so the city-wide polygon can be indexed."""
    if not CURBS.exists():
        print(f"walls: {CURBS.name} missing (tools/curb_coverage.py fetch); no front or party walls")
        return None
    if CACHE.exists() and CACHE.stat().st_mtime > CURBS.stat().st_mtime:
        return gpd.read_parquet(CACHE).geometry.values
    tiles = _tiles()
    gpd.GeoDataFrame(geometry=tiles).to_parquet(CACHE)
    return tiles


def _tiles() -> np.ndarray:
    c = gpd.read_file(CURBS)
    c = c[c["fcode"] == PAVEMENT_FCODE]
    geoms = to_scene_xy(c.geometry.set_crs(config.CRS_OUT, allow_override=True)).values
    out = []
    for g in shapely.get_parts(geoms):
        x0, y0, x1, y1 = g.bounds
        if max(x1 - x0, y1 - y0) <= TILE_M:
            out.append(g)
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1, TILE_M), np.arange(y0, y1, TILE_M))
        parts = shapely.intersection(g, shapely.box(gx.ravel(), gy.ravel(), gx.ravel() + TILE_M, gy.ravel() + TILE_M))
        out += [p for p in shapely.get_parts(parts) if not p.is_empty]
    out = np.array(out, dtype=object)
    return out[shapely.get_dimensions(out) == 2]


def wall_codes(pos: np.ndarray, starts: np.ndarray, judge: np.ndarray, group: np.ndarray,
               pavement: np.ndarray | None, start: np.ndarray | None = None, end: np.ndarray | None = None,
               height: np.ndarray | None = None, glass_tower: np.ndarray | None = None) -> np.ndarray:
    """One code per vertex (see the module docstring). pos: flat xy of closed clockwise rings; starts: ring offsets
    (n + 1); judge: per ring, whether to judge its walls (extant buildings); group: per ring, the building it belongs
    to (parts of one building are not each other's neighbours); start, end: per ring, its years (a neighbour counts
    only where they overlap; all overlap when not given); height: per ring (m; no podium walls when not given); glass_tower: per
    ring, whether its walls go on above any lower neighbour (none when not given)."""
    xy = pos.reshape(-1, 2).astype("float64")
    nv, n = len(xy), len(starts) - 1
    codes = np.zeros(nv, dtype="uint8")
    if pavement is None or not judge.any():
        return codes
    ring = np.repeat(np.arange(n), np.diff(starts))
    last = np.zeros(nv, dtype=bool)
    last[starts[1:] - 1] = True
    edge = ~last & judge[ring]
    v = np.flatnonzero(edge)
    a, b = xy[v], xy[v + 1]
    d = b - a
    length = np.hypot(d[:, 0], d[:, 1])
    ok = length > 0.05
    v, a, b, d, length = v[ok], a[ok], b[ok], d[ok], length[ok]
    out = np.stack([-d[:, 1], d[:, 0]], 1) / length[:, None]     # outward normal of a clockwise ring
    mid = (a + b) / 2
    r = ring[v]
    g = group[r]

    if start is None:
        start, end = np.zeros(n), np.ones(n)
    overlap = lambda i, j: (start[j] < end[i]) & (end[j] > start[i])   # noqa: E731  ring i's years meet ring j's
    polys = shapely.polygons(shapely.linearrings(xy, indices=ring))
    tree = shapely.STRtree(polys)

    # party: points just outside the wall, at a quarter, a half, and three quarters of its length, inside another
    # building's footprint
    hits = np.zeros(len(v), dtype=int)
    for t in (0.25, 0.5, 0.75):
        p = shapely.points(a + d * t + out * config.WALL_PARTY_PROBE_M)
        pi, qi = tree.query(p, predicate="within")
        other = (group[qi] != g[pi]) & overlap(r[pi], qi)
        hits += np.bincount(pi[other], minlength=len(v)) > 0
    party = hits >= 2

    # a podium: a lower neighbour that lies along at least WALL_PODIUM_SHARE of the building's walls is the base it
    # stands on (often a separate footprint of the same development), so the walls against it are blank only up to its
    # height. Against any other neighbour a party wall is a lot-line wall and stays blank to the top, but on a glass tower.
    podium_h = np.full(len(v), np.nan)
    if height is not None and party.any():
        p = shapely.points(a + d * 0.5 + out * config.WALL_PARTY_PROBE_M)
        pi, qi = tree.query(p, predicate="within")
        keep = party[pi] & (group[qi] != g[pi]) & overlap(r[pi], qi)
        pi, qi = pi[keep], qi[keep]
        first = np.unique(pi, return_index=True)[1]
        pi, qi = pi[first], qi[first]                         # one neighbour per wall, the one at its middle
        total = np.bincount(g, length, group.max() + 1)
        key = g[pi].astype(np.int64) * (group.max() + 1) + group[qi]
        uk, inv = np.unique(key, return_inverse=True)
        share = np.bincount(inv, length[pi], len(uk))[inv] / total[g[pi]]   # per wall, its pair's share
        low = height[qi] < height[r[pi]] - 0.5
        pod = share >= config.WALL_PODIUM_SHARE
        if glass_tower is not None:
            pod |= glass_tower[r[pi]]
        pod &= low
        podium_h[pi[pod]] = height[qi[pod]]

    # front: the nearest pavement in the wall's outward direction, close enough, and no building in between
    cand = ~party & (length >= config.WALL_FRONT_MIN_M)
    ci = np.flatnonzero(cand)
    ptree = shapely.STRtree(pavement)
    mp = shapely.points(mid[ci])
    (src, dst), dist = ptree.query_nearest(mp, max_distance=config.WALL_FRONT_REACH_M, return_distance=True,
                                           all_matches=False)
    near = shapely.get_coordinates(shapely.shortest_line(mp[src], pavement[dst]))[1::2]
    w = ci[src]
    to = near - mid[w]
    toward = np.where(dist > 0.5, (to * out[w]).sum(1) / np.maximum(dist, 1e-9), 1.0)
    keep = toward > 0.5
    w, dist, near = w[keep], dist[keep], near[keep]
    # nothing built between the wall and the curb: the line from just outside the wall to the curb meets no footprint
    off = mid[w] + out[w] * 0.3
    long_enough = dist > 0.4
    lines = shapely.linestrings(np.stack([off, near], 1)[long_enough])
    li, qi = tree.query(lines, predicate="intersects")
    wi = np.flatnonzero(long_enough)[li]
    blocked = np.zeros(len(w), dtype=bool)
    blocked[wi[overlap(r[w[wi]], qi)]] = True
    w, dist = w[~blocked], dist[~blocked]
    # within the slack of the building's nearest street-facing wall
    if len(w):
        nearest = np.full(group.max() + 1, np.inf)
        np.minimum.at(nearest, g[w], dist)
        w = w[dist <= nearest[g[w]] + config.WALL_FRONT_SLACK_M]
    front = np.zeros(len(v), dtype=bool)
    front[w] = True

    codes[v] = OTHER
    codes[v[party]] = PARTY
    pod = party & ~np.isnan(podium_h)
    codes[v[pod]] = PODIUM0 + np.minimum(np.ceil(podium_h[pod]), SEAM - 1 - PODIUM0).astype("uint8")
    codes[v[front]] = FRONT
    codes[seams(pos, starts) & judge[ring]] = SEAM
    return codes


def low_steps(codes: np.ndarray, pos: np.ndarray, starts: np.ndarray, group: np.ndarray, height: np.ndarray, which: np.ndarray, blank_m: float) -> int:
    """Give the walls between a building's own parts the code SEAM where they stand less than `blank_m` over the part beside them, for the rings in
    `which`: a roof read as bands of height then shows no windows on its steps. Changes `codes`; returns how many walls it changed."""
    rings = np.flatnonzero(which)
    if not len(rings):
        return 0
    xy = np.asarray(pos).reshape(-1, 2).astype("float64")
    polys = np.array([shapely.make_valid(shapely.Polygon(xy[starts[i]:starts[i + 1]])) for i in rings], dtype=object)
    v = np.concatenate([np.arange(starts[i], starts[i + 1] - 1) for i in rings])
    ring = np.repeat(rings, np.diff(starts)[rings] - 1)
    d = xy[v + 1] - xy[v]
    ln = np.hypot(*d.T)
    ok = ln > 0.05
    v, ring, d, ln = v[ok], ring[ok], d[ok], ln[ok]
    p = shapely.points(xy[v] + d / 2 + np.stack([-d[:, 1], d[:, 0]], 1) / ln[:, None] * config.WALL_PARTY_PROBE_M)
    pi, qi = shapely.STRtree(polys).query(p, predicate="within")
    qi = rings[qi]
    same = (group[qi] == group[ring[pi]]) & (qi != ring[pi])
    beside = np.full(len(v), -np.inf)
    np.maximum.at(beside, pi[same], height[qi[same]])
    hit = v[height[ring] - beside < blank_m]
    codes[hit] = SEAM
    return len(hit)


def summary(codes: np.ndarray, pos: np.ndarray, starts: np.ndarray) -> str:
    """Share of judged wall length by code."""
    xy = pos.reshape(-1, 2).astype("float64")
    last = np.zeros(len(xy), dtype=bool)
    last[starts[1:] - 1] = True
    v = np.flatnonzero((codes > 0) & (codes != SEAM) & ~last)
    length = np.hypot(*(xy[v + 1] - xy[v]).T)
    total = length.sum()
    if total == 0:
        return "walls: none judged"
    c = codes[v]
    share = {"front": length[c == FRONT].sum() / total, "party": length[c == PARTY].sum() / total,
             "party against a podium": length[(c >= PODIUM0) & (c < OTHER_BASE)].sum() / total, "other": length[(c == OTHER) | (c == OTHER_BASE)].sum() / total}
    return f"walls: {total / 1000:,.0f} km judged; " + ", ".join(f"{k} {s:.0%}" for k, s in share.items())
