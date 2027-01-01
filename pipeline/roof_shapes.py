"""The shape of each building's roof, measured from the City's April 2025 LiDAR (DESIGN.md 10.3).

`run` fits every building's roof cells (data/raw/trees_city2025, 1 m) with a few flat, sloping, and gabled pieces (roof_fit.py) and writes
data/scene/roof_shapes.parquet. `encode` says them beside the buildings bundle's outlines, for the page to cut at load (app/src/scene/measured.ts has
the format): `roofRing`, the outlines with something measured, and `roofCode`, their cuts and roofs in bytes. The outlines themselves do not change,
so every file that names a building by its place still does.

A building keeps the City's one height, and the page's own roof rule, where the survey found too little of its roof, and where another source draws
it already: towers cut into parts, landmarks and what stands by them, surveyed facades, buildings of config.MEASURED_ROOFS["max_height_m"] and over, buildings
with a courtyard, and those built after the survey.
"""
from __future__ import annotations

import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import Affine
from scipy.spatial import cKDTree

from . import config
from .binio import lonlat_to_scene
from .paths import MANUAL, RAW, REPORTS, SCENE
from .roof_fit import FLAT, GABLE_U, GABLE_V, SHED_U, SHED_V, Piece, fit

P = config.MEASURED_ROOFS
# a narrow house between party walls slopes only toward its street and its yard; what looks like a slope across it is a wall or a neighbour's roof
P_ROW = {**P, "min_slope": P["row_min_slope"], "slope_axes": (0,)}
# an outline with walls askew to its axes (a lot on a diagonal street): a ridge square to its side walls would run askew to its street
P_FLAT = {**P, "slope_axes": ()}
FT = 0.3048006096
GRID = Path("trees_city2025")
OUT = SCENE / "roof_shapes.parquet"
NEAR_MODELS = MANUAL / "near_model_squares.json"      # written by app/test/near_squares.test.ts, UPDATE=1
STATES = {"measured": 0, "too little found": 1, "courtyard": 2, "too tall": 3, "built after the survey": 4}


def cells(job):
    """Each of a tile's buildings and its roof cells: (row, None) where the survey found too little of its roof, else (row, cells in the
    building's own axes, u along its long side and v along its short one, metres from `centre`)."""
    f, rows = job
    z = np.load(f)
    r = z["roof"].astype(float) * float(z["roof_step_m"])
    c, x0, y0 = float(z["cell_ft"]), float(z["x0_ft"]), float(z["y0_ft"])
    L = rasterize(((g, i + 1) for i, (*_, g) in enumerate(rows)), out_shape=r.shape, transform=Affine(c, 0, x0, 0, c, y0), dtype="int32")
    inner = L > 0
    for ax in (0, 1):
        for s in (1, -1):
            inner &= L == np.roll(L, s, ax)      # about 1 m off the edge, where a cell mixes roof and street
    yy, xx = np.nonzero(inner)
    lab = L[yy, xx]
    o = np.argsort(lab, kind="stable")
    yy, xx, lab = yy[o], xx[o], lab[o]
    at = np.searchsorted(lab, np.arange(1, len(rows) + 2))
    for k, row in enumerate(rows):       # row: fid, kind, outline
        i, j = yy[at[k]:at[k + 1]], xx[at[k]:at[k + 1]]
        h = r[i, j]
        ok = h > P["min_roof_m"]
        if ok.sum() < P["min_roof_cells"] or ok.mean() < P["min_cover"]:
            yield row, None
            continue
        i, j, h = i[ok], j[ok], h[ok]
        rect = shapely.get_coordinates(shapely.minimum_rotated_rectangle(row[-1]))[:4]
        e1, e2 = rect[1] - rect[0], rect[2] - rect[1]
        if np.hypot(*e1) < np.hypot(*e2):
            e1, e2 = e2, e1
        lu, lv = np.hypot(*e1) * FT, np.hypot(*e2) * FT
        e1, e2 = e1 / np.hypot(*e1), e2 / np.hypot(*e2)
        q = (np.column_stack([x0 + (j + .5) * c, y0 + (i + .5) * c]) - rect.mean(0)) * FT
        yield row, dict(i=i, j=j, h=h, q=np.column_stack([q @ e1, q @ e2]), lu=lu, lv=lv, centre=rect.mean(0), e1=e1, e2=e2, square=square_share(row[-1], e1))


def tiles(b: gpd.GeoDataFrame, grids: list[Path]) -> list[tuple[Path, list]]:
    """The buildings of each LiDAR tile: a building lies in the tile that holds its middle. `b`: fid, kind, geometry in EPSG:2272."""
    mid = (b.bounds.values[:, :2] + b.bounds.values[:, 2:]) / 2
    out, free = [], np.ones(len(b), dtype=bool)      # tiles share an edge
    for f in grids:
        with np.load(f) as z:
            x, y, side = float(z["x0_ft"]), float(z["y0_ft"]), float(z["cell_ft"]) * z["roof"].shape[0]
        m = (mid[:, 0] >= x) & (mid[:, 0] < x + side) & (mid[:, 1] >= y) & (mid[:, 1] < y + side)
        m &= free
        if m.any():
            free &= ~m
            q = b[m]
            out.append((f, list(zip(q.fid, q.kind, q.geometry))))
    return out


def settings(kind: str, m: dict) -> dict:
    if m["square"] < P["square_share"]:
        s = P_FLAT
    else:
        s = P_ROW if kind in ("row", "apartment", "commercial") and m["lv"] < P["row_width_m"] else P
    more = min(P["max_parts_big"] - P["max_parts"], len(m["h"]) // P["cells_a_part"])
    return {**s, "max_parts": P["max_parts"] + more} if more else s


def square_share(g, e1: np.ndarray) -> float:
    """The share of an outline's length that runs along the axes `e1` and its perpendicular, within config max_turn_deg."""
    d = np.diff(shapely.get_coordinates(g.exterior), axis=0)
    ln = np.hypot(d[:, 0], d[:, 1])
    turn = np.abs((np.arctan2(d[:, 1], d[:, 0]) - np.arctan2(e1[1], e1[0]) + np.pi / 4) % (np.pi / 2) - np.pi / 4)
    return float(ln[turn < np.radians(P["max_turn_deg"])].sum() / max(ln.sum(), 1e-6))


def fit_tile(job) -> list[tuple]:
    out = []
    for (fid, kind, _), m in cells(job):
        if m is None:
            out.append((fid, 1, None, None, None, None))
            continue
        ps = fit(m["q"], m["h"], m["lu"], m["lv"], settings(kind, m))
        out.append((fid, 0, m["centre"], m["e1"], np.array([m["lu"], m["lv"], np.sign(m["e1"][0] * m["e2"][1] - m["e1"][1] * m["e2"][0])]), np.array([[*p.box, p.form, p.at, p.slope, p.c, p.sse, p.n] for p in ps]).reshape(-1)))
    return out


def load(scene: Path) -> gpd.GeoDataFrame:
    b = gpd.read_parquet(scene / "buildings_joined.parquet", columns=["fid", "kind", "height_m", "year", "geometry"])
    return b.to_crs(config.CRS_WORK).explode(index_parts=False).drop_duplicates("fid", keep=False).reset_index(drop=True)


def run(scene: Path = SCENE, raw: Path = RAW, workers: int = 4, box: tuple[float, float, float, float] | None = None, out: Path | None = None) -> pd.DataFrame:
    """Fit the city (or the buildings whose middles are in `box`, lon and lat) and write roof_shapes.parquet."""
    t = time.time()
    b = load(scene)
    if box:
        x, y = Transformer.from_crs(4326, config.CRS_WORK, always_xy=True).transform(box[0::2], box[1::2])
        b = b.cx[x[0]:x[1], y[0]:y[1]]
    state = np.where(b.height_m >= P["max_height_m"], 3, np.where(shapely.get_num_interior_rings(b.geometry.values) > 0, 2, np.where(b.year.fillna(0) > P["survey_year"] - 1, 4, 0)))
    left = pd.DataFrame(dict(fid=b.fid[state > 0], state=state[state > 0]))
    jobs = tiles(b[state == 0], sorted((raw / GRID).glob("*.npz")))
    jobs.sort(key=lambda j: -len(j[1]))
    with ProcessPoolExecutor(workers) as ex:
        rows = [r for tile in ex.map(fit_tile, jobs) for r in tile]
    d = pd.DataFrame(rows, columns=["fid", "state", "centre", "e1", "size", "pieces"])
    d = pd.concat([d, left], ignore_index=True)
    d.to_parquet((out or scene) / "roof_shapes.parquet")
    print(f"roof shapes: {len(d):,} buildings, " + ", ".join(f"{int((d.state == v).sum()):,} {k}" for k, v in STATES.items()) + f", {time.time() - t:.0f} s")
    if box is None:
        from . import roof_levels
        roof_levels.run(d, scene, raw, workers, out)      # the large buildings these leave at one wrong height
    return d


def _varint(v: int, out: bytearray) -> None:
    while v > 127:
        out.append(v & 127 | 128)
        v >>= 7
    out.append(v)


def _zig(v: int) -> int:
    return -2 * v - 1 if v < 0 else 2 * v


def merge_level(ps: list[Piece], lo=(-np.inf, -np.inf), hi=(np.inf, np.inf)) -> list[Piece]:
    """Flat pieces that share a whole side made one where the step between them shows little: it stands under config merge_m (a cut there was made
    for something that another cut has since taken away, a penthouse or a parapet, and would draw as a seam across a level roof), or the wall it
    leaves is under min_face_m2, height by length. The least goes first."""
    ps = list(ps)
    while True:
        best = None
        for i, p in enumerate(ps):
            for j in range(i + 1, len(ps)):
                q = ps[j]
                if p.form or q.form:
                    continue
                for a in (0, 1):
                    b = 1 - a
                    same = all(p.box[k] == q.box[k] or abs(p.box[k] - q.box[k]) < 1e-6 for k in (2 * b, 2 * b + 1))
                    touch = p.box[2 * a + 1] == q.box[2 * a] or q.box[2 * a + 1] == p.box[2 * a]
                    step = abs(p.c - q.c)
                    face = step * (min(p.box[2 * b + 1], hi[b]) - max(p.box[2 * b], lo[b]))
                    if same and touch and (step < P["merge_m"] or face < P["min_face_m2"]) and (best is None or face < best[0]):
                        best = (face, i, j, a)
        if best is None:
            return ps
        _, i, j, a = best
        p, q = ps[i], ps.pop(j)
        box = p.box.copy()
        box[2 * a], box[2 * a + 1] = min(p.box[2 * a], q.box[2 * a]), max(p.box[2 * a + 1], q.box[2 * a + 1])
        n = p.n + q.n
        ps[i] = p._replace(box=box, c=(p.c * p.n + q.c * q.n) / n, sse=p.sse + q.sse, n=n)


def _tree(ps: list[Piece], lo, hi, base, out: bytearray) -> None:
    """The pieces as the page reads them: a cut, then what lies either side of it. Boxes in the outline's own axes from its least corner."""
    if len(ps) == 1:
        p = ps[0]
        if p.form == FLAT:
            _varint(8 * max(10, round(p.c * 10)), out)
            return
        a = (p.form - 1) % 2
        mid = (lo[a] + hi[a]) / 2
        if p.form in (SHED_U, SHED_V):
            _varint(p.form + 8 * max(10, round((p.c + p.slope * mid) * 10)), out)
            _varint(_zig(round(p.slope * 100)), out)
        else:
            _varint(p.form + 8 * max(10, round(p.c * 10)), out)
            _varint(round(p.slope * 100), out)
            _varint(_zig(round((p.at - mid) * 10)), out)
        return
    for a in (0, 1):
        for at in {p.box[2 * a + 1] for p in ps}:
            L = [p for p in ps if p.box[2 * a + 1] <= at + 1e-6]
            H = [p for p in ps if p.box[2 * a] >= at - 1e-6]
            if not L or not H or len(L) + len(H) != len(ps):
                continue
            v = max(0, round((at - base[a]) * 10))
            at = base[a] + v / 10
            _varint(5 + a + 8 * v, out)
            h2, l2 = list(hi), list(lo)
            h2[a] = l2[a] = at
            _tree(L, lo, h2, base, out)
            _tree(H, l2, hi, base, out)
            return
    raise ValueError("pieces that no straight cut parts")


def in_frame(ps: np.ndarray, A: np.ndarray, o: np.ndarray) -> list[Piece]:
    """Pieces in the building's axes, in another frame whose axes are its axes turned by quarters: x' = A x + o, A of 0s and +-1s."""
    out = []
    for r in ps:
        lo, hi, form, at, s, c = r[[0, 2]], r[[1, 3]], int(r[4]), r[5], r[6], r[7]
        B = A.copy()
        p, q = B @ np.nan_to_num(lo, neginf=-1e6), B @ np.nan_to_num(hi, posinf=1e6)
        l2, h2 = np.minimum(p, q) + o, np.maximum(p, q) + o
        if form:
            a = (form - 1) % 2
            a2 = int(np.argmax(np.abs(A[:, a])))
            sign = A[a2, a]
            at = sign * at + o[a2]
            if form <= SHED_V:           # c + s x = c + s sign (x' - o)
                s = s * sign
                c -= s * o[a2]
            form = form - a + a2
        out.append(Piece(np.array([l2[0], h2[0], l2[1], h2[1]]), form, at, s, c, r[8], int(r[9]), 0.0))
    return out


def swept_low(p: Piece, a: int, l: float, h: float) -> bool:
    """Whether a slope or gable over l .. h of its axis `a` falls more than config low_fall_m to an eave under low_eave_m and its cells lie
    further than low_rms_m from it: one slope through a roof and the porch or patio roof below it."""
    z = [p.c + p.slope * x if p.form < GABLE_U else p.c - p.slope * abs(x - p.at) for x in (l, h, *([p.at] if p.form >= GABLE_U else []))]
    return min(z) < P["low_eave_m"] and max(z) - min(z) > P["low_fall_m"] and p.sse > p.n * P["low_rms_m"] ** 2


def level_strips(ps: list[Piece], lo: np.ndarray, hi: np.ndarray) -> list[Piece]:
    """A slope on a strip narrower than config slope_side_m, either way, is drawn flat at its middle's height: it reads as a tilted sliver. So is
    a one-way slope on a narrow house that rests on fewer cells than row_slope_cells: they do not tell a slope from a roof's edge; or that its
    cells lie further than row_slope_rms_m from: that is a step. And on a
    big roof a slope its cells lie further than big_slope_rms_m from: rows of skylights and plant look like one. So is one
    `swept_low`."""
    out, narrow, big = [], (hi - lo).min() < P["row_width_m"], sum(p.n for p in ps) >= P["cells_a_part"]
    for p in ps:
        a = (p.form - 1) % 2
        l2, h2 = np.maximum(p.box[[0, 2]], lo), np.minimum(p.box[[1, 3]], hi)
        if p.form and ((h2 - l2).min() < P["slope_side_m"] or (narrow and p.form < GABLE_U and (p.n < P["row_slope_cells"] or p.sse > p.n * P["row_slope_rms_m"] ** 2))
                       or (big and p.sse > p.n * P["big_slope_rms_m"] ** 2) or swept_low(p, a, l2[a], h2[a])):
            x = np.linspace(l2[a], h2[a], 9)
            z = p.c + p.slope * x if p.form < GABLE_U else p.c - p.slope * np.abs(x - p.at)
            p = p._replace(form=FLAT, at=0.0, slope=0.0, c=float(z.mean()))
        out.append(p)
    return out


def middle(p: Piece, lo: np.ndarray, hi: np.ndarray) -> float:
    """A piece's mean height over its box inside lo .. hi."""
    if p.form == FLAT:
        return p.c
    a = (p.form - 1) % 2
    x = np.linspace(max(p.box[2 * a], lo[a]), min(p.box[2 * a + 1], hi[a]), 9)
    return float((p.c + p.slope * x if p.form < GABLE_U else p.c - p.slope * np.abs(x - p.at)).mean())


class Neighbours:
    """The other buildings' outlines and heights, to tell a taller neighbour's wall from a building's own roof."""

    def __init__(self, P2: np.ndarray, starts: np.ndarray, H: np.ndarray, now: np.ndarray, cont: np.ndarray):
        self.rings = np.flatnonzero(now & (np.diff(starts) > 3))
        size = np.diff(starts)[self.rings]
        at = np.concatenate([np.arange(starts[i], starts[i + 1]) for i in self.rings]) if len(self.rings) else np.zeros(0, int)
        self.shape = shapely.make_valid(shapely.polygons(shapely.linearrings(P2[at], indices=np.repeat(np.arange(len(size)), size)))) if len(size) else []
        self.tree, self.H, self.building = shapely.STRtree(self.shape), H, np.cumsum(cont == 0)

    def tallest_beside(self, i: int, shape) -> float:
        """The height of the tallest part of another building within config beside_wall_m of `shape`, a piece of ring `i`."""
        near = self.rings[self.tree.query(shape, predicate="dwithin", distance=P["beside_wall_m"])]
        near = near[self.building[near] != self.building[i]]
        return float(self.H[near].max()) if len(near) else 0.0


def without_neighbours_walls(ps: list[Piece], lo: np.ndarray, hi: np.ndarray, H: float, tallest_beside) -> list[Piece]:
    """The survey's cells along a taller neighbour hold its edge, and the fit makes a piece of them: a slab as tall as the neighbour on a low roof.
    A piece narrower than config wall_side_m that stands more than wall_up_m over its building's height, beside a building that reaches it to
    within wall_reach_m, takes the height of the piece it lies along instead (the building's, where that is none). So does a spike: narrower than
    spike_side_m and more than spike_up_m up."""
    z = [middle(p, lo, hi) for p in ps]
    size = [np.minimum(p.box[[1, 3]], hi) - np.maximum(p.box[[0, 2]], lo) for p in ps]
    wall = [(z[k] > H + P["spike_up_m"] and size[k].min() < P["spike_side_m"])
            or (z[k] > H + P["wall_up_m"] and size[k].min() < P["wall_side_m"] and tallest_beside(p) > z[k] - P["wall_reach_m"]) for k, p in enumerate(ps)]
    if not any(wall):
        return ps
    out = []
    for k, p in enumerate(ps):
        if wall[k]:
            best, c = 0.0, H
            for j, q in enumerate(ps):
                if wall[j]:
                    continue
                for a in (0, 1):
                    b = 1 - a
                    if min(abs(p.box[2 * a + 1] - q.box[2 * a]), abs(q.box[2 * a + 1] - p.box[2 * a])) < 1e-6:
                        along = min(p.box[2 * b + 1], q.box[2 * b + 1], hi[b]) - max(p.box[2 * b], q.box[2 * b], lo[b])
                        if along > best:
                            best, c = along, z[j]
            p = p._replace(form=FLAT, at=0.0, slope=0.0, c=c)
        out.append(p)
    return out


def _frames(d: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Each measured building's middle and long axis in scene metres."""
    c, e = np.stack(d.centre), np.stack(d.e1)
    q = np.concatenate([c, c + e * 10 / FT])
    lon, lat = Transformer.from_crs(config.CRS_WORK, 4326, always_xy=True).transform(q[:, 0], q[:, 1])
    s = np.column_stack(lonlat_to_scene(lon, lat)).reshape(2, -1, 2)
    e = s[1] - s[0]
    return s[0], e / np.linalg.norm(e, axis=1)[:, None]


def low_roofs() -> pd.Series:
    """By `fid`, the lowest roof (metres over the base; a sloping piece at its eave) of each building with a measured one, over the pieces
    that hold config.TERRAIN_ROOF's `piece_share` of its roof cells. The page draws these and not the City's height."""
    d = pd.read_parquet(OUT)
    d = d[d.state == 0]
    n = np.array([len(p) // 10 for p in d.pieces])
    p, of = np.concatenate(d.pieces.values).reshape(-1, 10), np.repeat(np.arange(len(d)), n)
    half = np.stack(d["size"])[of, :2] / 2
    form = p[:, 4].astype(int)
    lo = np.where(np.isin(form, (SHED_V, GABLE_V))[:, None], p[:, 2:4], p[:, 0:2]).clip(-1e6, 1e6)
    h = half[np.arange(len(p)), np.isin(form, (SHED_V, GABLE_V)).astype(int)]
    a, b = np.maximum(lo[:, 0], -h), np.minimum(lo[:, 1], h)
    eave = np.where(form == FLAT, p[:, 7], np.where(form >= GABLE_U, p[:, 7] - np.abs(p[:, 6]) * np.maximum(np.abs(a - p[:, 5]), np.abs(b - p[:, 5])),
                                                    np.minimum(p[:, 7] + p[:, 6] * a, p[:, 7] + p[:, 6] * b)))
    big = p[:, 9] >= config.TERRAIN_ROOF["piece_share"] * np.bincount(of, p[:, 9])[of]
    return pd.Series(np.maximum(eave, P["min_roof_m"])[big], index=d.fid.values[of[big]]).groupby(level=0).min()


class Roofs:
    """The measured roofs' heights at points (scene metres), as the page draws them: metres over the building's base."""

    def __init__(self, fids: np.ndarray):
        d = pd.read_parquet(OUT)
        self.d = d[(d.state == 0) & d.fid.isin(fids)].reset_index(drop=True)
        self.at = pd.Series(np.arange(len(self.d)), index=self.d.fid)
        self.centre, self.axis = _frames(self.d) if len(self.d) else (None, None)

    def __call__(self, fid: int, x: np.ndarray, y: np.ndarray, otherwise: float) -> np.ndarray:
        out = np.full(len(x), float(otherwise))
        k = self.at.get(fid)
        if k is None:
            return out
        a, side = self.axis[k], self.d["size"].iat[k][2]
        q = np.column_stack([x, y]) - self.centre[k]
        q = np.column_stack([q @ a, q @ np.array([-side * a[1], side * a[0]])])
        for p in self.d.pieces.iat[k].reshape(-1, 10):
            on = (q[:, 0] >= p[0]) & (q[:, 0] <= p[1]) & (q[:, 1] >= p[2]) & (q[:, 1] <= p[3])
            t = q[on, 1 if p[4] in (SHED_V, GABLE_V) else 0]
            out[on] = p[7] if p[4] == FLAT else p[7] - p[6] * np.abs(t - p[5]) if p[4] >= GABLE_U else p[7] + p[6] * t
        return np.maximum(out, 0.0)


def encode(d: pd.DataFrame, fid: np.ndarray, pos: np.ndarray, starts: np.ndarray, tier: np.ndarray, cont: np.ndarray, H: np.ndarray, gabled: np.ndarray,
           skip: np.ndarray) -> tuple[dict, pd.DataFrame]:
    """`roofRing` and `roofCode` for the bundle's outlines: `fid`, `tier`, `cont`, `H` (height), `gabled` (the page's rule may draw a gable), and `skip`
    (rings that another source draws) are per ring. Also a table of what became of each building."""
    P2 = np.asarray(pos, dtype="float64").reshape(-1, 2)
    starts = np.asarray(starts).astype("int64")
    n = len(starts) - 1
    d = d[d.state == 0].reset_index(drop=True)
    whole = (tier == 0) & (cont == 0) & (np.r_[cont[1:], 0] == 0) & ~skip & (np.diff(starts) < 200)
    at = pd.Series(np.arange(len(d)), index=d.fid)
    rec = at.reindex(pd.Series(fid)).to_numpy()
    rings = np.flatnonzero(whole & ~np.isnan(rec))
    centre, axis = _frames(d)
    near = Neighbours(P2, starts, np.asarray(H, dtype=float), tier == 0, cont)
    ring_of, code, note = [], bytearray(), []
    for i in rings:
        k = int(rec[i])
        ps = d.pieces.iat[k].reshape(-1, 10)
        R = P2[starts[i]:starts[i + 1]]
        E = np.diff(R, axis=0)
        ln = np.hypot(E[:, 0], E[:, 1])
        turn = np.abs(((np.arctan2(E[:, 1], E[:, 0]) - np.arctan2(axis[k, 1], axis[k, 0])) + np.pi / 4) % (np.pi / 2) - np.pi / 4)
        ln = np.where(turn < np.radians(P["max_turn_deg"]), ln, 0)
        e = int(ln.argmax())
        if ln[e] <= 0:
            note.append((fid[i], "no wall along its axes", 0, 0))
            continue
        U = E[e] / ln[e]
        F = np.array([U, [-U[1], U[0]]])                       # scene metres from the first vertex to the page's axes
        side = d["size"].iat[k][2]                             # which way the fit's v axis lies from its u axis
        A = np.round(F @ np.array([axis[k], [-side * axis[k][1], side * axis[k][0]]]).T)
        q = (R - R[0]) @ F.T
        lo, hi = q.min(0), q.max(0)
        o = F @ (centre[k] - R[0])

        def beside(p: Piece) -> float:
            l2, h2 = np.maximum(p.box[[0, 2]], lo), np.minimum(p.box[[1, 3]], hi)
            corners = np.array([[l2[0], l2[1]], [h2[0], l2[1]], [h2[0], h2[1]], [l2[0], h2[1]]]) @ F + R[0]
            return near.tallest_beside(i, shapely.polygons(corners))

        parts = merge_level(without_neighbours_walls(level_strips(in_frame(ps, A, o), lo, hi), lo, hi, float(H[i]), beside), lo, hi)
        flat = len(parts) == 1 and parts[0].form == FLAT
        if flat and abs(parts[0].c - H[i]) < P["min_height_change_m"] and not gabled[i]:
            note.append((fid[i], "as it was", 1, 0))
            continue
        ring_of.append(i)
        _varint(e, code)
        _tree(parts, list(lo), list(hi), lo, code)
        note.append((fid[i], "drawn", len(parts), sum(p.form >= GABLE_U for p in parts)))
    arrays = {"roofRing": (np.array(ring_of, dtype="uint32"), 1, 1.0), "roofCode": (np.frombuffer(bytes(code), dtype="uint8"), 1)}
    return arrays, pd.DataFrame(note, columns=["fid", "what", "pieces", "gables"])


def label_points(landmarks: list[dict]) -> np.ndarray:
    return np.column_stack(lonlat_to_scene([float(r["lon"]) for r in landmarks], [float(r["lat"]) for r in landmarks])) if landmarks else np.zeros((0, 2))


def write_report(drawn: pd.DataFrame, d: pd.DataFrame | None = None, path: Path | None = None) -> None:
    """reports/roof_shapes.md: how many buildings have a measured roof, in how many pieces, how close they come, and what the rest have instead."""
    d = pd.read_parquet(OUT) if d is None else d
    m = d[d.state == 0]
    sse, n = np.zeros(len(m)), np.zeros(len(m))
    for i, p in enumerate(m.pieces):
        p = p.reshape(-1, 10)
        sse[i], n[i] = p[:, 8].sum(), p[:, 9].sum()
    rms = np.sqrt(sse / np.maximum(n, 1))
    k = drawn.what.value_counts()
    seen = drawn[drawn.what == "drawn"]
    lines = ["# Measured roofs", "", "Generated by `uv run pipeline export` (pipeline/roof_shapes.py). Do not edit by hand.", "",
             "| Buildings | |", "|---|---|"]
    lines += [f"| {t} | {int((d.state == v).sum()):,} |" for t, v in STATES.items()]
    lines += [f"| in the scene, drawn from the survey | {int(k.get('drawn', 0)):,} |",
              f"| in the scene, one flat roof at the City's height already | {int(k.get('as it was', 0)):,} |",
              f"| in the scene, no wall along the fitted axes, so drawn as before | {int(k.get('no wall along its axes', 0)):,} |", "",
              f"Of the buildings drawn from the survey, {int((seen.pieces > 1).sum()):,} are cut into more than one piece ({seen.pieces.sum() / max(len(seen), 1):.2f} pieces a building) and "
              f"{int((seen.gables > 0).sum()):,} have a gable.", "",
              f"How far the fitted roof is from its own survey cells (root mean square, m): median {np.median(rms):.2f}, nine in ten under {np.quantile(rms, .9):.2f}.", ""]
    (path or REPORTS / "roof_shapes.md").write_text("\n".join(lines), encoding="utf-8", newline="\n")


def by_near_models(pos: np.ndarray, starts: np.ndarray, path: Path = NEAR_MODELS) -> np.ndarray:
    """The rings with a corner or their middle in a near model's own square (app/src/scene/detail/near.ts), or over one of its `under` points: the
    model stands for them, and finds them by their whole outline and height."""
    P2, st = np.asarray(pos, dtype="float64").reshape(-1, 2), np.asarray(starts).astype("int64")
    n = len(st) - 1
    ring = np.repeat(np.arange(n), np.diff(st))
    mid = np.column_stack([np.bincount(ring, P2[:, k], n) for k in (0, 1)]) / np.diff(st)[:, None]
    out = np.zeros(n, dtype=bool)
    for m in json.loads(path.read_text(encoding="utf-8")):
        (ox, oy), (ex, ey) = np.column_stack(lonlat_to_scene([m["origin"][0], m["east"][0]], [m["origin"][1], m["east"][1]]))
        e = np.array([ex - ox, ey - oy])
        e /= np.hypot(*e)
        F = np.array([e, [-e[1], e[0]]])
        x0, y0, x1, y1 = m["square"]
        for q, of in ((P2, ring), (mid, np.arange(n))):
            u = (q - (ox, oy)) @ F.T
            out[of[(u[:, 0] >= x0) & (u[:, 0] <= x1) & (u[:, 1] >= y0) & (u[:, 1] <= y1)]] = True
        for u, v, *_ in m["under"]:
            p = np.array([ox, oy]) + np.array([u, v]) @ F
            for i in np.flatnonzero(np.hypot(*(mid - p).T) < 60):
                out[i] |= shapely.contains_xy(shapely.polygons(P2[st[i]:st[i + 1]]), *p)
    return out


def by_points(pos: np.ndarray, starts: np.ndarray, tier: np.ndarray, points: list[tuple[float, float]]) -> np.ndarray:
    """The ordinary buildings' rings that hold one of `points` (lon, lat)."""
    P2, st = np.asarray(pos, dtype="float64").reshape(-1, 2), np.asarray(starts).astype("int64")
    n = len(st) - 1
    mid = np.add.reduceat(P2, st[:-1]) / np.diff(st)[:, None]
    out = np.zeros(n, dtype=bool)
    for x, y in np.column_stack(lonlat_to_scene([p[0] for p in points], [p[1] for p in points])) if points else ():
        near = np.flatnonzero((np.hypot(mid[:, 0] - x, mid[:, 1] - y) < 80) & (tier == 0))
        for i in near:
            out[i] |= shapely.contains_xy(shapely.polygons(P2[st[i]:st[i + 1]]), x, y)
    return out


def by_landmarks(pos: np.ndarray, starts: np.ndarray, tier: np.ndarray, labels: np.ndarray) -> np.ndarray:
    """The rings within config.MEASURED_ROOFS["landmark_m"] of a landmark's part, or `label_m` of its label: the near models stand among them."""
    P2 = np.asarray(pos, dtype="float64").reshape(-1, 2)
    st = np.asarray(starts).astype("int64")
    n = len(st) - 1
    ring = np.repeat(np.arange(n), np.diff(st))
    lm = tier[ring] == 1
    out = tier == 1
    if lm.any():
        d, _ = cKDTree(P2[lm]).query(P2, distance_upper_bound=P["landmark_m"])
        out |= np.bincount(ring[np.isfinite(d)], minlength=n) > 0
    if len(labels):
        d, _ = cKDTree(labels).query(P2, distance_upper_bound=P["label_m"])
        out |= np.bincount(ring[np.isfinite(d)], minlength=n) > 0
    return out

def gabled(kind: np.ndarray, start: np.ndarray, H: np.ndarray) -> np.ndarray:
    """Where the page's own rule may draw a gable (app/src/scene/look/materials.ts roofClassOf): a measured flat roof there has to say so."""
    from .kinds import KIND_IDS
    old = np.isin(kind, [KIND_IDS[k] for k in ("row", "apartment", "unknown") if k in KIND_IDS]) & (start < config.ROOF_PITCHED_UNTIL) & (H <= config.ROOF_PITCHED_MAX_M)
    return (kind == KIND_IDS["detached"]) | old


def decode(code: np.ndarray) -> list[tuple[int, int, int, list]]:
    """What `roofCode` says, as the page reads it: per outline (its first byte, the byte after its last, its edge, its tree). A node is
    (op, value, *numbers) for a roof, and (op, value, lesser side, greater side) for a cut."""
    at, b = 0, bytes(code)

    def num() -> int:
        nonlocal at
        v, k = 0, 0
        while True:
            c = b[at]
            at += 1
            v |= (c & 127) << k
            if c < 128:
                return v
            k += 7

    def node() -> tuple:
        v = num()
        op, v = v & 7, v >> 3
        if op >= 5:
            return op, v, node(), node()
        return (op, v, *(num() for _ in range(0 if op == FLAT else 1 if op <= SHED_V else 2)))

    out = []
    while at < len(b):
        a = at
        edge = num()
        tree = node()
        out.append((a, at, edge, tree))
    return out


def subset(ring: np.ndarray, code: np.ndarray, keep: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """`roofRing` and `roofCode` for a bundle that holds only the outlines `keep` (their old places, in order)."""
    new = {int(k): j for j, k in enumerate(keep)}
    rows = [(new[int(i)], a, z) for i, (a, z, *_) in zip(ring, decode(code)) if int(i) in new]
    return np.array([r[0] for r in rows], dtype="uint32"), np.concatenate([np.asarray(code)[a:z] for _, a, z in rows] or [np.zeros(0, "uint8")]).astype("uint8")
