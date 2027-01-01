"""Rows of seats and aisles on the stadiums' drawn stands (DESIGN.md section 2 rule 8; docs/design/landmarks.md): illustrative
detail, `stadium_seats` layer, run by `pipeline export` (export.py).

The stands are drawn in bands of 1.5 m of height (pipeline/building_steps.py), each band about four rows of seats. This step
says "seats" on them, by rule, from the same 1 m grid of heights the bands were cut from:

1. The grid is smoothed a little, never across a step of SEATS["cliff_m"] or more between two cells: the front of an upper
   deck is not a slope. The slope of a cell is taken over the same neighbours.
2. A cell is seating where the slope is in SEATS["rake"] and rises away from the field (OpenStreetMap's pitch inside the
   stadium) to within SEATS["facing"]; patches smaller than SEATS["min_patch_m2"], narrower than three cells, or on average
   farther than SEATS["far_m"] from the field (an outer building's roof) are left out.
3. Rows are contours of height over each patch, at height steps that put them about SEATS["row_m"] apart on the slope there. Aisles run up the slope from row to row, about SEATS["aisle_m"] apart.
4. Every line is cut by the drawn parts and lies flat on the part under it, so none crosses a gap in the stands.

The decks' place and slope are measured; the rows, the aisles, and both spacings are rules (# heuristic in config.SEATS), not
a record of any row or aisle. The layer goes off with illustrative detail and changes no part, height, or footprint.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import shapely

from . import config
from .paths import RAW, SCENE

C = config.SEATS


def _edges(z: np.ndarray, ok: np.ndarray, axis: int) -> np.ndarray:
    """Between each cell and the next along the axis: True where both are stands and no cliff lies between."""
    a, b = (slice(None, -1), slice(1, None))
    i, j = ((a, slice(None)), (b, slice(None))) if axis == 0 else ((slice(None), a), (slice(None), b))
    return ok[i] & ok[j] & (np.abs(z[j] - z[i]) < C["cliff_m"])


def smooth(z: np.ndarray, ok: np.ndarray) -> np.ndarray:
    """The heights evened out along each deck (a few rounds of averaging with the neighbours), not across a cliff."""
    ev, eh = _edges(z, ok, 0), _edges(z, ok, 1)
    z = z.astype(np.float64).copy()
    for _ in range(C["smooth_rounds"]):
        dv, dh = np.where(ev, np.diff(z, axis=0), 0.0), np.where(eh, np.diff(z, axis=1), 0.0)
        z[:-1] += 0.2 * dv; z[1:] -= 0.2 * dv
        z[:, :-1] += 0.2 * dh; z[:, 1:] -= 0.2 * dh
    return z


def slope(z: np.ndarray, ok: np.ndarray, cliffs_of: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The rise per metre east and north at each cell, over the neighbours with no cliff between (in `cliffs_of`)."""
    out = []
    for axis in (1, 0):
        e = _edges(cliffs_of, ok, axis)
        d = np.where(e, np.diff(z, axis=axis), 0.0)
        s, n = np.zeros_like(z), np.zeros_like(z)
        lo = (slice(None), slice(None, -1)) if axis == 1 else (slice(None, -1), slice(None))
        hi = (slice(None), slice(1, None)) if axis == 1 else (slice(1, None), slice(None))
        s[lo] += d; n[lo] += e; s[hi] += d; n[hi] += e
        out.append(s / np.maximum(n, 1))
    return out[0], out[1]


def seating(z: np.ndarray, ok: np.ndarray, x0: float, y0: float, field: shapely.Geometry):
    """(smoothed heights, slope east, slope north, patch label per cell; 0 is not seating) for a stadium's height grid."""
    from scipy import ndimage
    zs = smooth(z, ok)
    gx, gy = slope(zs, ok, z)
    g = np.hypot(gx, gy)
    i, j = np.nonzero(ok)
    pts = np.column_stack([x0 + j + 0.5, y0 + i + 0.5])
    near = shapely.get_coordinates(shapely.shortest_line(shapely.points(pts), field))[1::2]
    away = np.zeros((2, *z.shape))
    away[0, i, j], away[1, i, j] = (pts - near).T
    d = np.hypot(away[0], away[1])
    facing = (gx * away[0] + gy * away[1]) / np.maximum(g * d, 1e-9)
    lo, hi = C["rake"]
    seat = ok & (g >= lo) & (g <= hi) & (facing >= C["facing"])
    seat = ndimage.binary_closing(seat, iterations=1) & ok
    seat = ndimage.binary_opening(seat, structure=np.ones((3, 3), bool))
    lab, n = ndimage.label(seat)
    if n:
        idx = np.arange(1, n + 1)
        bad = (ndimage.sum(seat, lab, idx) < C["min_patch_m2"]) | (ndimage.mean(d, lab, idx) > C["far_m"])
        lab[np.isin(lab, idx[bad])] = 0
    return zs, gx, gy, lab


def levels(h: np.ndarray, g: np.ndarray) -> list[float]:
    """The rows' heights on one patch: each a row's depth up the middle slope of the cells just above the last, since
    an upper deck is steeper than the bowl it joins."""
    order = np.argsort(h)
    h, g = h[order], g[order]
    out, lv = [], float(h[0])
    while lv < h[-1]:
        a, b = np.searchsorted(h, [lv, lv + C["level_m"]])
        step = C["row_m"] * max(float(np.median(g[a:b])) if b > a else 0.0, C["rake"][0])
        out.append(lv + step / 2)
        lv += step
    return out


def rows(z: np.ndarray, zs: np.ndarray, g: np.ndarray, lab: np.ndarray, x0: float, y0: float) -> list:
    """Contours over each patch, about SEATS["row_m"] apart (`levels`), broken where they would run along a cliff."""
    import contourpy
    ny, nx = z.shape
    x, y = x0 + np.arange(nx) + 0.5, y0 + np.arange(ny) + 0.5
    corners = np.stack([z[:-1, :-1], z[1:, :-1], z[:-1, 1:], z[1:, 1:]])
    cliff = np.ptp(corners, axis=0) >= C["cliff_m"]
    out = []
    for k in np.unique(lab[lab > 0]):
        m = lab == k
        gen = contourpy.contour_generator(x, y, np.ma.array(zs, mask=~m))
        for lv in levels(zs[m], g[m]):
            for c in gen.lines(lv):
                mid = (c[:-1] + c[1:]) / 2
                i = np.clip((mid[:, 1] - y0 - 0.5).astype(int), 0, ny - 2)
                j = np.clip((mid[:, 0] - x0 - 0.5).astype(int), 0, nx - 2)
                keep = np.r_[False, ~cliff[i, j], False]
                for a, b in zip(np.flatnonzero(~keep[:-1] & keep[1:]), np.flatnonzero(keep[:-1] & ~keep[1:])):
                    line = shapely.simplify(shapely.linestrings(c[a:b + 1]), C["simplify_m"])
                    if line.length >= C["min_row_m"]:
                        out.append(line)
    return out


def aisles(row_lines: list, gx: np.ndarray, gy: np.ndarray, lab: np.ndarray, x0: float, y0: float) -> list:
    """Lines up the slope, about SEATS["aisle_m"] apart: from places along each row (the longest first) that no aisle passes
    near yet, down and up the slope to the patch's edges."""
    from scipy.spatial import cKDTree
    ny, nx = lab.shape

    def walk(x, y, sign, patch):
        path = []
        for _ in range(200):
            i, j = int(y - y0), int(x - x0)
            if not (0 <= i < ny and 0 <= j < nx) or lab[i, j] != patch:
                break
            u, v = gx[max(i - 1, 0):i + 2, max(j - 1, 0):j + 2], gy[max(i - 1, 0):i + 2, max(j - 1, 0):j + 2]
            on = lab[max(i - 1, 0):i + 2, max(j - 1, 0):j + 2] == patch
            u, v = float(u[on].mean()), float(v[on].mean())
            r = np.hypot(u, v)
            if r < 1e-3 or (len(path) > 1 and (x - path[-2][0]) ** 2 + (y - path[-2][1]) ** 2 < 1.0):
                break   # level ground, or the walk turned back on itself
            path.append((x, y))
            x, y = x + sign * u / r, y + sign * v / r
        return path

    out, seen = [], np.zeros((0, 2))
    for line in sorted(row_lines, key=lambda g: -g.length):
        for at in np.arange(C["aisle_m"] / 2, line.length, C["aisle_m"]):
            x, y = line.interpolate(at).coords[0]
            i, j = min(int(y - y0), ny - 1), min(int(x - x0), nx - 1)
            if not lab[i, j] or (len(seen) and np.hypot(*(seen - (x, y)).T).min() < C["aisle_m"] * 0.8):
                continue
            path = walk(x, y, -1, lab[i, j])[::-1] + walk(x, y, 1, lab[i, j])[1:]
            if len(path) < 2:
                continue
            path = np.array(path)
            if len(seen):   # where aisles draw together on a curve, the later one stops
                free = cKDTree(seen).query(path)[0] >= C["aisle_m"] * 0.45
                k = int(np.argmin(np.hypot(*(path - (x, y)).T)))
                a = k - int(np.argmin(np.r_[free[:k + 1][::-1], False])) + 1
                b = k + int(np.argmin(np.r_[free[k:], False]))
                path = path[a:b]
            if len(path) >= C["min_aisle_m"]:
                out.append(shapely.simplify(shapely.linestrings(path), 0.5))
                seen = np.vstack([seen, path])
    return out


def on_parts(lines: list, parts: list, heights: list) -> list[tuple[shapely.LineString, float]]:
    """Each line cut by the parts, every piece with the height of the part it lies on."""
    if not lines:
        return []
    arr, ps = np.array(lines, dtype=object), np.array(parts, dtype=object)
    out = []
    for i, j in zip(*shapely.STRtree(ps).query(arr, predicate="intersects")):
        for c in shapely.get_parts(shapely.intersection(arr[i], ps[j])):
            if c.geom_type == "LineString" and c.length >= C["min_piece_m"]:
                out.append((c, float(heights[j])))
    return out


def lines(z: np.ndarray, ok: np.ndarray, x0: float, y0: float, field, parts: list, heights: list) -> tuple[list, list]:
    """A stadium's rows and aisles as (line in metres, height) on its parts (metres)."""
    zs, gx, gy, lab = seating(z, ok, x0, y0, field)
    r = rows(z, zs, np.hypot(gx, gy), lab, x0, y0)
    return on_parts(r, parts, heights), on_parts(aisles(r, gx, gy, lab, x0, y0), parts, heights)


def export(rings: dict[tuple[int, int], int]) -> None:
    """Write the `stadium_seats` layer: lines with their part's height and its polygon in the buildings layer (`rings`, by fid
    and part number, export.py part_rings). Reads building_steps.build's parts and grids."""
    from . import building_steps as bs
    from .binio import write_layer
    from .geom import to_scene_xy
    ft = bs.FT
    metres = lambda g: shapely.affinity.scale(g, ft, ft, origin=(0, 0))
    st = gpd.read_parquet(bs.OUT).to_crs(config.CRS_WORK)
    grids = np.load(bs.GRIDS)
    pitches = gpd.read_parquet(RAW / "osm_pitches.parquet").to_crs(config.CRS_WORK)
    pitches = pitches[pitches["leisure"] == "pitch"]
    geoms, height, ring, aisle, stadiums = [], [], [], [], []
    for bin_, (name, _, _) in bs.stadiums().items():
        s = st[st["bin"] == bin_]
        inside = pitches[pitches.within(shapely.union_all(s.geometry.values).convex_hull)]
        if not len(inside):
            raise SystemExit(f"{name}: no pitch inside it in osm_pitches.parquet")
        field = metres(inside.geometry.iloc[int(np.argmax(inside.area))])
        z, ok, x0, y0 = (grids[f"{bin_}_{k}"] for k in ("z", "solid", "x0", "y0"))
        r, a = lines(z, ok, float(x0), float(y0), field, [metres(g) for g in s.geometry], list(range(len(s))))
        for (line, k), is_aisle in [(x, 0) for x in r] + [(x, 1) for x in a]:
            p = s.iloc[int(k)]
            geoms.append(line); height.append(p.height_m); ring.append(rings[int(p.fid), int(p.part_n)]); aisle.append(is_aisle)
        b = to_scene_xy(gpd.GeoSeries(s.geometry.values, crs=s.crs)).total_bounds
        stadiums.append({"name": name, "bounds": [round(float(v), 1) for v in b]})
        print(f"  seats, {name}: {sum(g.length for g, _ in r) / 1000:.1f} km of rows, {sum(g.length for g, _ in a) / 1000:.1f} km of aisles")
    back = shapely.transform(np.array(geoms, dtype=object), lambda c: c / ft)
    xy = to_scene_xy(gpd.GeoSeries(back, crs=config.CRS_WORK)).values
    n = shapely.get_num_coordinates(xy)
    write_layer(SCENE, "stadium_seats", len(xy), {
        "positions": (shapely.get_coordinates(xy).astype(np.float32).reshape(-1), 2),
        "startIndices": (np.r_[0, np.cumsum(n)].astype(np.uint32), 1), "height": (np.array(height, np.float32), 1),
        "ring": (np.array(ring, np.uint32), 1), "aisle": (np.array(aisle, np.uint8), 1),
    }, meta={"source": "illustrative rows of seats and aisles by rule on the stands measured by the City's 2025 LiDAR "
                       "(pipeline/stadium_seats.py; config.SEATS)",
             "ring": "the line's polygon in the buildings layer", "start": C["start_year"], "stadiums": stadiums})
    print(f"stadium seats: {len(xy):,} lines, {int(n.sum()):,} vertices")
