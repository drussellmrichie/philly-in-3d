"""How high each building is drawn, against the City's roof grid of April 2025 (docs/height_check.md).

`measure` reads the buildings layer as the page loads it (the outlines, their heights, and the measured roofs' cuts) and compares every outline's
drawn roof, cell by cell, with the survey's roof over it (data/raw/trees_city2025, 1 m, heights above the ground). It knows nothing of the rules
that chose a height, so it finds a wrong one whatever its cause.
"""
from __future__ import annotations

import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer

from . import config, roof_shapes
from .binio import lonlat_to_scene, read_layer, scene_to_lonlat
from .one_level import Ground, lifts, steps
from .paths import RAW, SCENE

YEAR = 2026.0
STATS = ["cells", "roof", "tree", "far", "z10", "z25", "z50", "z75", "z90", "one", "drawn", "off", "mis", "wrong"]


def roof_at(ring: np.ndarray, edge: int, tree: tuple, xy: np.ndarray) -> np.ndarray:
    """The measured roof's height at points `xy` of an outline (scene metres), as app/src/scene/measured.ts reads `roofCode`."""
    d = ring[(edge + 1) % len(ring)] - ring[edge]
    u = d / np.hypot(*d)
    F = np.array([u, [-u[1], u[0]]])
    r = (ring - ring[0]) @ F.T
    base = r.min(0)
    q = (xy - ring[0]) @ F.T
    out = np.empty(len(xy))

    def walk(node, on, lo, hi):
        op, v, *rest = node
        if op >= 5:
            a = op - 5
            at = base[a] + v / 10
            h2, l2 = list(hi), list(lo)
            h2[a] = l2[a] = at
            less = q[on, a] <= at
            walk(rest[0], on[less], lo, h2)
            walk(rest[1], on[~less], l2, hi)
            return
        if op == 0:
            out[on] = v / 10
            return
        zig = lambda n: -(n + 1) // 2 if n & 1 else n // 2   # noqa: E731
        a = (op - 1) % 2
        t = q[on, a] - (lo[a] + hi[a]) / 2
        out[on] = v / 10 + zig(rest[0]) / 100 * t if op <= 2 else v / 10 - rest[0] / 100 * np.abs(t - zig(rest[1]) / 10)

    walk(tree, np.arange(len(xy)), list(base), list(r.max(0)))
    return np.maximum(out, 0.0)


def _stats(z: np.ndarray, t: np.ndarray, far: np.ndarray, d: np.ndarray) -> list[float]:
    """STATS of one outline's cells: survey roof `z` (0 none), tree height `t`, whether the survey has a hole there, and drawn height `d`."""
    on = z >= config.GONE_ROOF_MIN_M
    head = [len(z), int(on.sum()), int(((t >= config.GONE_TREE_MIN_M) & ~on).sum()), int(far.sum())]
    if not on.any():
        return head + [np.nan] * 6 + [float(d.mean())] + [np.nan] * 3
    q = np.percentile(z[on], [10, 25, 50, 75, 90])
    e = d[on] - z[on]
    return head + [*q, float((np.abs(z[on] - q[2]) < 1.5).mean()), float(d.mean()), float(np.median(e)), float(np.abs(e).mean()), float((np.abs(e) > 3).mean())]


def _tile(job) -> tuple[list, list]:
    from affine import Affine
    from rasterio.features import rasterize
    from scipy import ndimage
    f, rings, holes = job   # rings: (index, outline in feet, outline in scene metres, height, code or None)
    with np.load(f) as g:
        c, x0, y0 = float(g["cell_ft"]), float(g["x0_ft"]), float(g["y0_ft"])
        roof, tree = g["roof"].astype(np.float32) * float(g["roof_step_m"]), g["h"].astype(np.float32) * float(g["step_m"])
    n = roof.shape[0]
    L = rasterize(((shapely.Polygon(r[1]), k + 1) for k, r in enumerate(rings)), out_shape=roof.shape, transform=Affine(c, 0, x0, 0, c, y0), dtype="int32")
    inner = L > 0
    for ax in (0, 1):
        for s in (1, -1):
            inner &= (L == np.roll(L, s, ax))      # 1 m off the edge, where a cell mixes roof and street
    reach = config.GONE_DATA_REACH_M / (c * config.FT_TO_M)
    core = ndimage.distance_transform_edt((roof <= 0) & (tree <= 0)) > reach if holes else np.zeros(roof.shape, dtype=bool)
    void = (ndimage.distance_transform_edt(~core) <= reach) if core.any() else core
    yy, xx = np.nonzero(inner)
    lab = L[yy, xx]
    o = np.argsort(lab, kind="stable")
    yy, xx, lab = yy[o], xx[o], lab[o]
    at = np.searchsorted(lab, np.arange(1, len(rings) + 2))
    # feet to scene metres over the tile: the two frames differ by an affine to a few centimetres
    side = n * c
    X = np.array([[x0, y0], [x0 + side, y0], [x0, y0 + side]])
    S = np.column_stack(lonlat_to_scene(*Transformer.from_crs(config.CRS_WORK, 4326, always_xy=True).transform(X[:, 0], X[:, 1])))
    J = np.column_stack([S[1] - S[0], S[2] - S[0]]) / side
    done, part = [], []
    for k, (i, ft, m, h, code) in enumerate(rings):
        a, b = yy[at[k]:at[k + 1]], xx[at[k]:at[k + 1]]
        if not len(a):
            continue
        d = np.full(len(a), h, dtype=np.float32) if code is None else roof_at(m, *code, (np.column_stack([b + .5, a + .5]) * c) @ J.T + S[0])
        v = (roof[a, b], tree[a, b], void[a, b], d)
        lo, hi = ft.min(0), ft.max(0)
        if lo[0] >= x0 and lo[1] >= y0 and hi[0] <= x0 + side and hi[1] <= y0 + side:
            done.append([i, *_stats(*v)])
        else:
            part.append((i, v))
    return done, part


def over_grid(items: list[tuple], raw: Path = RAW, workers: int = 4, holes: bool = True) -> pd.DataFrame:
    """STATS of each outline of `items`: (its number, outline in feet, outline in scene metres, height, measured roof or None). Where outlines
    overlap, a cell counts for the last of them. Without `holes`, `far` is 0: finding the survey's holes is most of the work."""
    lo, hi = np.array([i[1].min(0) for i in items]).reshape(-1, 2), np.array([i[1].max(0) for i in items]).reshape(-1, 2)
    jobs = []
    for f in sorted((raw / roof_shapes.GRID).glob("*.npz")):
        with np.load(f) as g:
            x, y, s = float(g["x0_ft"]), float(g["y0_ft"]), float(g["cell_ft"]) * g["roof"].shape[0]
        hit = np.flatnonzero((lo[:, 0] < x + s) & (hi[:, 0] > x) & (lo[:, 1] < y + s) & (hi[:, 1] > y))
        if len(hit):
            jobs.append((f, [items[i] for i in hit], holes))
    jobs.sort(key=lambda j: -len(j[1]))
    rows, split = [], {}
    with ProcessPoolExecutor(workers) as ex:
        for done, part in ex.map(_tile, jobs):
            rows += done
            for i, v in part:
                split.setdefault(i, []).append(v)
    rows += [[i, *_stats(*(np.concatenate(p) for p in zip(*v)))] for i, v in split.items()]
    return pd.DataFrame(rows, columns=["ring", *STATS]).sort_values("ring", ignore_index=True)


def measure(scene: Path = SCENE, raw: Path = RAW, workers: int = 4, least_m2: float = 0.0, holes: bool = True) -> pd.DataFrame:
    """One row per outline of the buildings layer that stands in YEAR and is `least_m2` or more: STATS, its place, and what the layer says of it."""
    t0 = time.time()
    _, a = read_layer(scene, "buildings")
    st, P = a["startIndices"].astype(np.int64), a["positions"].astype(np.float64).reshape(-1, 2)
    x, y = P.T
    twice = np.add.reduceat(x * np.roll(y, -1) - np.roll(x, -1) * y, st[:-1])      # rings are closed, so the step to the next ring is put right here
    last = st[1:] - 1
    nxt = np.minimum(st[1:], len(x) - 1)
    twice += (x[last] * y[st[:-1]] - x[st[:-1]] * y[last]) - (x[last] * y[nxt] - x[nxt] * y[last])
    now = np.flatnonzero((a["start"] <= YEAR) & (a["end"] > YEAR) & (np.diff(st) > 3) & (np.abs(twice) / 2 >= least_m2))
    lon, lat = scene_to_lonlat(P[:, 0], P[:, 1])
    a["height"] = a["height"] - lifts(scene, len(st) - 1).astype("float32")      # over the level's own ground (pipeline/one_level.py)
    ft = np.column_stack(Transformer.from_crs(4326, config.CRS_WORK, always_xy=True).transform(lon, lat))
    lo, hi = np.minimum.reduceat(ft, st[:-1]), np.maximum.reduceat(ft, st[:-1])
    code = {int(r): c[2:] for r, c in zip(a["roofRing"], roof_shapes.decode(a["roofCode"]))} if "roofRing" in a else {}
    now = now[np.argsort(a["height"][now], kind="stable")]           # a part inside another is laid over it
    d = over_grid([(int(i), ft[st[i]:st[i + 1]], P[st[i]:st[i + 1]], float(a["height"][i]), code.get(int(i))) for i in now], raw, workers, holes)
    i = d["ring"].to_numpy()
    for k in ("height", "tier", "cont", "kind", "start", "conf", "material"):
        d[k] = a[k][i]
    d["measured"] = d["ring"].isin(code)
    mid = (lo[i] + hi[i]) / 2
    d["fx"], d["fy"] = mid[:, 0], mid[:, 1]
    d["lon"], d["lat"] = Transformer.from_crs(config.CRS_WORK, 4326, always_xy=True).transform(mid[:, 0], mid[:, 1])
    print(f"height check: {len(d):,} of {len(now):,} outlines measured ({time.time() - t0:.0f} s)")
    return d


def faulty(s: pd.DataFrame) -> np.ndarray:
    """Which rows of STATS have enough roof cells far from the height drawn (config.ROOF_LEVELS)."""
    q, bad = config.ROOF_LEVELS, s.wrong * s.roof
    return ((s.roof >= q["min_cells"]) & (((s.wrong >= q["wrong_share"]) & (bad >= q["wrong_cells"])) | (s.off.abs() > q["off_m"]) | (bad >= q["wrong_cells_any"]))).to_numpy()


def far_off(s: pd.DataFrame) -> np.ndarray:
    """Which rows are `faulty` and stand config.HEIGHT_CHECK["far_m"] or more from the survey's roof, on average or at the middle cell."""
    m = config.HEIGHT_CHECK["far_m"]
    return faulty(s) & ((s.mis >= m) | (s.off.abs() > m)).to_numpy()


def yards(warn, scene: Path) -> None:
    """Large standing outlines on which the survey finds next to no roof, and which nobody has looked at: a yard of containers, a parking lot, or the ground of
    a building taken down."""
    from . import roof_levels
    q = config.YARD_CHECK
    g = pd.read_parquet(scene / "gone.parquet", columns=["bin", "area_m2", "roof_share", "covered", "end", "year", "pier"])
    bad = g[(g.area_m2 >= q["least_m2"]) & (g.roof_share < q["most_roof"]) & (g.covered > q["least_covered"]) & (g.end >= YEAR) & ~(g.year >= config.MISSING_SURVEY_YEAR - 1)
            & ~g.pier & ~g.bin.astype(str).str.startswith(config.PIER_DECK_BIN) & ~g.bin.astype(str).isin(set(roof_levels.reviewed()))]
    (warn if len(bad) else print)(f"yards: {len(bad)} standing outlines of {q['least_m2']} m2 or more have a roof on less than {q['most_roof']:g} of them and are not in building_review.yaml"
                                  + (": " + ", ".join(bad.bin.astype(str).head(8)) if len(bad) else ""))


def check(err, warn, scene: Path = SCENE, raw: Path = RAW) -> None:
    """For `pipeline validate`: large outlines far from their surveyed height are no more than config.HEIGHT_CHECK allows, and the reviewed outlines are drawn as
    the review says (data/manual/building_review.yaml)."""
    from . import roof_levels
    q = config.HEIGHT_CHECK
    for b, r in roof_levels.reviewed().items():
        if r.get("what") not in ("gone", "part", "low", "replaced", "stands", "sheds") or not r.get("photo"):
            err(f"building_review.yaml: bin {b} needs `what` (gone, part, low, replaced, stands, or sheds) and `photo`")
    if (scene / "gone.parquet").exists():
        yards(warn, scene)
    if not (scene / "buildings.json").exists() or not (raw / roof_shapes.GRID).exists():
        warn("building heights not checked: no buildings layer or no survey grid")
        return
    if (scene / "gone.parquet").exists():
        g = pd.read_parquet(scene / "gone.parquet", columns=["bin", "end"])
        left = set(g.bin[g.end >= YEAR].astype(str)) & roof_levels.listed("gone", "replaced")
        if left:
            warn(f"building_review.yaml: {len(left)} outlines seen empty still stand, a newer record says so or `pipeline gone` has not run: {', '.join(sorted(left)[:8])}")
    d = measure(scene, raw, q["workers"], q["least_m2"], holes=False)
    d = d[(d.tier == 0) & (d.start <= config.MISSING_SURVEY_YEAR - 1)]      # newer than the survey: it cannot say
    bad = d[far_off(d)].assign(worth=lambda t: t.mis * t.roof).sort_values("worth", ascending=False)
    say = (f"{len(bad):,} outlines of {q['least_m2']:g} m2 or more stand {q['far_m']:g} m or more from the survey's roof, on average or at the middle ({int(faulty(d).sum()):,} have a good part of the roof that far off); the largest: "
           + ", ".join(f"{r.lat:.5f},{r.lon:.5f} (drawn {r.drawn:.0f} m, survey {r.z50:.0f} m)" for r in bad.head(5).itertuples()))
    (err if len(bad) > q["most"] else print)(f"building heights: {say}" + (f"; more than the {q['most']} of config.HEIGHT_CHECK (docs/height_check.md)" if len(bad) > q["most"] else ""))
    if (scene / "terrain.json").exists():
        _, a = read_layer(scene, "buildings")
        o = config.ONE_LEVEL
        s = steps(a, lifts(scene, len(a["startIndices"]) - 1), Ground(scene), config.TERRAIN_ROOF["exag"])
        s = s[s.step > o["step_m"]].sort_values("step", ascending=False)
        st, xy = a["startIndices"].astype(int), a["positions"].reshape(-1, 2).astype(float)
        lon, lat = scene_to_lonlat(*np.array([xy[st[i]] for i in s.ring[:5]]).reshape(-1, 2).T)
        (err if len(s) > o["most"] else print)(f"building levels: {len(s)} joints between pieces of one flat level are drawn more than {o['step_m']:g} m apart, in {s.group.nunique()} buildings"
                                               + (": " + ", ".join(f"{b:.5f},{c:.5f}" for c, b in zip(lon, lat)) if len(s) else "") + (f"; more than the {o['most']} of config.ONE_LEVEL (docs/height_check.md)" if len(s) > o["most"] else ""))
