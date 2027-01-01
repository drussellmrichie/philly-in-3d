"""Named buildings drawn in bands of roof height from the City's 2025 LiDAR roof grid (DESIGN.md 6.5;
reports/landmark_review.md): stadium stands that rise from an open field, a dome, a stepped crown, a church tower.

Run by `pipeline export` (`build`, before the landmarks are applied); `python -m pipeline.building_steps --dry-run`
prints the parts without writing; `python -m pipeline.building_steps fetch` downloads the survey's tiles over the
stadiums once (about 1 GB of LAS each, thinned on arrival and deleted).

The tower massing (tools/make_tower_massing.py) splits a building where its roof steps by more than a wall's height;
a roof that slopes (stands, a dome, a pyramid) has no such step and becomes one flat level, and buildings under
TOWER_MASSING_MIN_M are not split at all. The buildings listed in config.STEPS_BUILDINGS (by `bin`) and the body part
of the landmarks in config.STEPS_LANDMARKS are drawn here instead, from the roof grid (data/raw/trees_city2025, the
highest building point in each 1 m cell above the ground; tools/make_tree_heights.py), which covers the whole city:

1. The grid's cells over the footprint are laid on a 1 m grid in metres. A building listed as open below a height
   (a stadium) is open ground wherever its cells are lower; any other building's cells without a roof point (the
   survey returns few points from glass and some dark roofs) take the nearest roof cell's height.
   A stadium's seating bowl: the survey classes only the upper stands as building and leaves the lower rows, which
   rise from the field, unclassified, so the roof grid has no point there and the stands stood as a wall out of the
   field. It also classes some seats and deck edges as high vegetation, which the same grids hold apart (`h`): over a
   stadium those count as stands. Where neither has a point, a stadium's cell takes the top of the survey's building and unclassified
   points in it (`bowl`, from the survey's tiles thinned to the stadiums by `fetch`: data/raw/lidar_city2025_stadiums),
   above the ground as the roof grid takes it; a cell with no point at all (under an upper deck's overhang) takes the
   nearest stand's height, never the open field's. A large patch that joins the stands by no more
   than a narrow neck and has hardly any building point (STEPS_BOWL_BUILT_SHARE: a terrace) stays open.
2. Each cell's band is its height divided by the building's band (metres), rounded down; an optional majority filter
   smooths the bands' edges (STEPS_MAJORITY_PASSES).
3. (A stadium's heights are smoothed first, and its patches under STEPS_BOWL_SIEVE_CELLS join their largest
   neighbour.) Each band's cells become polygons; their shared edges are simplified together (STEPS_SIMPLIFY_M) and cut to the
   footprint; pieces under STEPS_MIN_PART_M2, or nowhere STEPS_MIN_WIDTH_M wide and lower than their neighbour (the
   lower cells along a wall), join the neighbour they share the most edge with. A piece that surrounds another is cut
   through, since the scene draws outer rings only.
   A stadium with a measured plan (pipeline/stadium_plans.py) takes the plan's decks and masses as its parts instead
   (pipeline/stadium_parts.py); its heights here still give its rows of seats (pipeline/stadium_seats.py).
4. Each piece is a part at the median height of its cells. The parts tile the footprint less its open ground.
5. A spire or lantern is too thin to be a piece, so its cells join the tower under it and its tip stays short. On the
   buildings in config.STEPS_SPIRES, wherever the grid rises SPIRE_MIN_M over every part near it, `spires` stands
   narrowing eight-sided parts on the tower (each inside the one below), one per SPIRE_BAND_M of height, each with the
   area of the grid's cells at its middle height, up to the highest cell. The eight sides are a rule; the rest is read.

Buildings: the parts go to data/scene/building_steps.parquet (bin, fid, part_n, height_m, area_m2, spire), which the export
draws in place of the building's single extrusion or its tower-massing parts, keeping its dates, kind, and classes
(export.split_towers), and counts once. Landmarks: the hand-drawn body part (`building`) is replaced, as the export
loads it, by parts named "lidar step k" with the body's dates and other values; all but the first continue it, so the
landmark's body is counted once. A landmark's other parts (a crown) are kept and the steps are cut away under them.
The survey shows each building as it stands in 2025. The splitting helpers are the landmark massing tool's
(tools/make_landmark_massing.py) and the roof grid's tiles are named as the tower massing tool reads them.
"""
from __future__ import annotations

import argparse
import sys
import warnings
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import shapely.affinity
import shapely.geometry

from . import config, stadium_parts
from .paths import RAW, ROOT, SCENE

GRID = RAW / "trees_city2025"
BOWLS = RAW / "lidar_city2025_stadiums"   # the survey's points over the stadiums (fetch): ground, building, unclassified
BOWL_CLASSES = (1, 2, 6)                  # unclassified, ground, building
BOWL_MARGIN_M = 25.0                      # points this far round a stadium's footprint are kept (the ground beside it)
GROUND_CELL_M = 5.0                       # the ground is the mean of the ground points per 5 m cell, as the roof grid's
OUT = SCENE / "building_steps.parquet"
GRIDS = SCENE / "stadium_grids.npz"   # each stadium's heights, for pipeline/stadium_seats.py
CELL_M = 1.0
FT = 0.3048006096012192   # metres per US survey foot (CRS_WORK is in feet)


def _tools():
    """The landmark and tower massing tools' helpers (tools/ is not a package)."""
    p = str(ROOT / "tools")
    if p not in sys.path:
        sys.path.insert(0, p)
    import make_landmark_massing as lm
    import make_tower_massing as tm
    return lm, tm


_tiles = None


def grid_points(bounds_ft, vegetation: bool = False) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The roof grid's cell centres (feet) and roof heights (m above the ground; 0 where no building point). With
    `vegetation`, a cell with no building point takes the points classed as high vegetation (some of a stadium's seats);
    a cell with both keeps its roof, so a light rack over the stands adds no mass."""
    global _tiles
    _, tm = _tools()
    if _tiles is None:
        _tiles = [(f, *tm.tile_box(f.stem)) for f in GRID.glob("*.npz")]
        if not _tiles:
            raise SystemExit(f"no roof grid in {GRID} (tools/make_tree_heights.py fetch)")
    x0, y0, x1, y1 = bounds_ft
    xs, ys, zs = [], [], []
    for f, tx, ty, _, _ in _tiles:
        if tx > x1 or tx + tm.TILE_FT < x0 or ty > y1 or ty + tm.TILE_FT < y0:
            continue
        g = np.load(f)
        c, gx, gy = float(g["cell_ft"]), float(g["x0_ft"]), float(g["y0_ft"])
        roof = g["roof"].astype(np.float64) * float(g["roof_step_m"])
        if vegetation:
            roof = np.where(roof > 0, roof, g["h"] * float(g["step_m"]))
        n = roof.shape[0]
        ii, jj = np.meshgrid(np.arange(n), np.arange(n), indexing="ij")   # row i is y (row 0 the south edge)
        cx, cy = gx + (jj + 0.5) * c, gy + (ii + 0.5) * c
        m = (cx >= x0) & (cx <= x1) & (cy >= y0) & (cy <= y1)
        xs.append(cx[m]); ys.append(cy[m]); zs.append(roof[m])
    if not xs:
        raise SystemExit(f"the roof grid does not reach {bounds_ft}")
    return np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)


def stadiums() -> dict[str, tuple[str, float, float]]:
    """The STEPS_BUILDINGS listed as open below a height (the stadiums)."""
    return {b: v for b, v in config.STEPS_BUILDINGS.items() if v[2] is not None}


def stadium_outlines() -> dict[str, shapely.Geometry]:
    """Each stadium's City footprint in scene metres, by bin ({} without the joined buildings)."""
    from .geom import to_scene_xy
    src = SCENE / "buildings_joined.parquet"
    if not src.exists():
        return {}
    b = gpd.read_parquet(src, columns=["bin", "geometry"])
    b["bin"] = b["bin"].astype(str)
    b = b[b["bin"].isin(stadiums())]
    g = shapely.make_valid(to_scene_xy(b.geometry).values)
    return {k: shapely.union_all(g[(b["bin"] == k).values]) for k in stadiums() if (b["bin"] == k).any()}


def fetch() -> None:
    """Download the survey's LAS tiles that reach a stadium and keep their ground, building, and unclassified points
    within BOWL_MARGIN_M of its footprint, as LAZ in BOWLS (the LAS is deleted). Resumable: a tile kept is skipped."""
    import laspy
    lm, tm = _tools()
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["bin", "geometry"]).to_crs(config.CRS_WORK)
    b["bin"] = b["bin"].astype(str)
    area = shapely.union_all([g.buffer(BOWL_MARGIN_M / FT) for g in b[b["bin"].isin(stadiums())].geometry])
    shapely.prepare(area)
    BOWLS.mkdir(parents=True, exist_ok=True)
    tiles = [(n, s) for n, s in tm.survey_tiles() if area.intersects(shapely.box(*tm.tile_box(n)))]
    print(f"{len(tiles)} survey tiles reach the stadiums: {', '.join(n for n, _ in tiles)}", flush=True)
    for name, size in tiles:
        dest = (BOWLS / name).with_suffix(".laz")
        if dest.exists():
            continue
        las = BOWLS / name
        if not (las.exists() and las.stat().st_size == size):
            lm.download(tm.SOURCE + name, las)
        n, tmp = 0, dest.with_suffix(".tmp.laz")
        with laspy.open(las) as r:
            h = r.header
            avail = min(h.point_count, (las.stat().st_size - h.offset_to_point_data) // h.point_format.size)
            with laspy.open(tmp, mode="w", header=h, do_compress=True) as w:
                read = 0
                while read < avail:
                    ch = r.read_points(min(5_000_000, avail - read))
                    read += len(ch)
                    keep = np.isin(np.asarray(ch.classification), BOWL_CLASSES)
                    keep[keep] = shapely.contains_xy(area, np.asarray(ch.x)[keep], np.asarray(ch.y)[keep])
                    if keep.any():
                        w.write_points(ch[keep])
                        n += int(keep.sum())
        tmp.replace(dest)
        las.unlink()
        print(f"  {name}: {size / 1e6:.0f} MB, kept {n:,} points", flush=True)


def bowl_points(bounds_ft) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, shapely.Geometry] | None:
    """The survey's points kept by `fetch` within bounds (feet): x, y (feet), z (feet), class, and the area (feet) of
    the tiles they came from; None if none are here."""
    import laspy
    x0, y0, x1, y1 = bounds_ft
    out, boxes = [], []
    for f in sorted(BOWLS.glob("*.laz")):
        if f.name.endswith(".tmp.laz"):
            continue
        with laspy.open(f) as r:
            lo, hi = r.header.mins, r.header.maxs
            if hi[0] < x0 or lo[0] > x1 or hi[1] < y0 or lo[1] > y1:
                continue
            p = r.read()
        boxes.append(shapely.box(lo[0], lo[1], hi[0], hi[1]))
        x, y = np.asarray(p.x), np.asarray(p.y)
        m = (x >= x0) & (x <= x1) & (y >= y0) & (y <= y1)
        out.append((x[m], y[m], np.asarray(p.z)[m], np.asarray(p.classification)[m]))
    if not out or not sum(len(o[0]) for o in out):
        return None
    return (*(np.concatenate([o[k] for o in out]) for k in range(4)), shapely.union_all(boxes))


def bowl(x0: float, y0: float, ny: int, nx: int, bounds_ft) -> np.ndarray | None:
    """The top of the survey's building and unclassified points in each 1 m cell of the grid at (x0, y0) metres, in
    metres above the ground (the mean of the ground points in its 5 m cell, else the nearest such cell's, as the roof
    grid takes it), smoothed by a 3 x 3 median over the cells that hold points; NaN where a cell holds none, and -inf
    outside the tiles kept (no survey points to say the cell is empty)."""
    from scipy import ndimage
    pts = bowl_points(bounds_ft)
    if pts is None:
        return None
    x, y, z, k, tiles = pts
    x, y, z = x * FT, y * FT, z * FT
    gs = int(round(GROUND_CELL_M / CELL_M))
    gy, gx = -(-ny // gs), -(-nx // gs)
    gi, gj = ((y - y0) // GROUND_CELL_M).astype(int), ((x - x0) // GROUND_CELL_M).astype(int)
    ok = (gi >= 0) & (gi < gy) & (gj >= 0) & (gj < gx) & (k == 2)
    gsum, gcnt = np.zeros((gy, gx)), np.zeros((gy, gx))
    np.add.at(gsum, (gi[ok], gj[ok]), z[ok])
    np.add.at(gcnt, (gi[ok], gj[ok]), 1)
    if not gcnt.any():
        return None
    _, (fi, fj) = ndimage.distance_transform_edt(gcnt == 0, return_indices=True)
    ground = (gsum / np.maximum(gcnt, 1))[fi, fj]
    i, j = ((y - y0) // CELL_M).astype(int), ((x - x0) // CELL_M).astype(int)
    ok = (i >= 0) & (i < ny) & (j >= 0) & (j < nx) & (k != 2)
    top = np.full(ny * nx, -np.inf)
    np.maximum.at(top, i[ok] * nx + j[ok], z[ok] - ground[i[ok] // gs, j[ok] // gs])
    top = top.reshape(ny, nx)
    seen = np.isfinite(top)
    # a 3 x 3 median over the seen cells: a lone light mast or railing post is one cell, and the median drops it
    pad = np.pad(np.where(seen, top, np.nan), 1, mode="edge")
    stack = np.stack([pad[a:a + ny, c:c + nx] for a in range(3) for c in range(3)])
    with warnings.catch_warnings():   # an unseen cell with no seen neighbour is all-NaN: it stays unseen
        warnings.simplefilter("ignore", RuntimeWarning)
        med = np.nanmedian(stack, axis=0)
    ci, cj = np.meshgrid(np.arange(ny), np.arange(nx), indexing="ij")
    covered = shapely.contains_xy(shapely.affinity.scale(tiles, FT, FT, origin=(0, 0)), x0 + (cj + 0.5) * CELL_M,
                                  y0 + (ci + 0.5) * CELL_M)
    return np.where(seen, med, np.where(covered, np.nan, -np.inf))


def steps(foot_ft, band_m: float, open_below: float | None, grid: dict | None = None) -> list[tuple[shapely.Polygon, float]]:
    """The footprint (feet) as parts [(polygon in feet, height m)] in bands of `band_m` of roof height. A `grid` dict
    is given the heights the bands were cut from: z, the cells drawn (`solid`), and the origin x0, y0 (metres)."""
    from affine import Affine
    from rasterio import features
    from scipy import ndimage
    lm, _ = _tools()
    foot = shapely.affinity.scale(foot_ft, FT, FT, origin=(0, 0))   # metres
    px, py, pz = grid_points(foot_ft.buffer(10 / FT).bounds, vegetation=open_below is not None)
    px, py = px * FT, py * FT
    x0, y0 = np.floor(foot.bounds[0]) - 3, np.floor(foot.bounds[1]) - 3
    nx, ny = int(np.ceil(foot.bounds[2] - x0)) + 4, int(np.ceil(foot.bounds[3] - y0)) + 4
    z = np.full((ny, nx), -1.0)
    j, i = np.floor((px - x0) / CELL_M).astype(int), np.floor((py - y0) / CELL_M).astype(int)
    ok = (i >= 0) & (i < ny) & (j >= 0) & (j < nx)
    np.maximum.at(z, (i[ok], j[ok]), pz[ok])
    # cells no grid centre fell in (the grids are not aligned to this one) take the nearest sampled cell
    _, (fi, fj) = ndimage.distance_transform_edt(z < 0, return_indices=True)
    z = z[fi, fj]
    ci, cj = np.meshgrid(np.arange(ny), np.arange(nx), indexing="ij")
    cx, cy = x0 + (cj + 0.5) * CELL_M, y0 + (ci + 0.5) * CELL_M
    inside = shapely.contains_xy(foot, cx, cy)
    near = shapely.contains_xy(foot.buffer(2 * CELL_M), cx, cy)   # labels run past the outline, which cuts them
    if open_below is not None:
        rz = grid_points(foot_ft.buffer(10 / FT).bounds)[2]   # the same cells, building points alone
        built = np.zeros((ny, nx))
        built[i[ok], j[ok]] = rz[ok] > 0
        b = bowl(x0, y0, ny, nx, foot_ft.buffer(10 / FT).bounds)
        if b is None or not np.isfinite(b[inside]).any():
            print(f"  warning: no survey points in {BOWLS.name} over this stadium; its lower rows are left open "
                  "(python -m pipeline.building_steps fetch)")
        if b is not None:   # the seating bowl where the roof grid has no building point (module docstring, step 1)
            fill = (z < config.STEPS_MIN_ROOF_M) & inside & ~np.isneginf(b)
            unseen = fill & np.isnan(b)
            z = np.where(fill & np.isfinite(b), b, z)
            stand = inside & ~unseen & (z >= open_below)   # the survey saw nothing, so something stands over it: never the field
            if stand.any():
                _, (fi, fj) = ndimage.distance_transform_edt(~stand, return_indices=True)
                z = np.where(unseen, z[fi, fj], z)
        if config.STEPS_BOWL_MEDIAN_CELLS > 1:   # a raked bowl is smooth; noise in it splits a band into slivers
            z = ndimage.median_filter(z, size=config.STEPS_BOWL_MEDIAN_CELLS, mode="nearest")
        solid = z >= open_below
        # low ground away from the stands (a terrace) is not seating: a large patch of cells
        # with hardly any building point stays open
        patches = solid & inside
        core, n = ndimage.label(ndimage.binary_erosion(patches, iterations=config.STEPS_BOWL_NECK_CELLS))
        if n:   # a patch joined to the stands by a narrow neck is judged on its own: each cell goes with its nearest core
            _, (fi, fj) = ndimage.distance_transform_edt(core == 0, return_indices=True)
            patch = np.where(solid & near, core[fi, fj], 0)
            size = ndimage.sum(patches, patch, np.arange(1, n + 1))
            share = ndimage.mean(built, np.where(inside, patch, 0), np.arange(1, n + 1))
            out = (share < config.STEPS_BOWL_BUILT_SHARE) & (size >= config.STEPS_BOWL_TERRACE_CELLS)
            solid &= ~np.isin(patch, 1 + np.flatnonzero(out))
        # the outside wall follows the City's outline: a strip too thin to be open ground between the stands and the
        # outline is closed, and the rim's cells take the height just inside them (a cell half off the edge reads low)
        r = config.STEPS_BOWL_RIM_CELLS
        if r:
            yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
            disk = yy ** 2 + xx ** 2 <= r ** 2
            closed = ndimage.binary_closing(np.pad(solid | ~inside, r, constant_values=True), disk)[r:-r, r:-r]
            fill = closed & inside & ~solid
            fill &= ndimage.binary_dilation(solid & inside, disk)
            solid |= fill
            deep = ndimage.binary_erosion(np.pad(solid & inside & ~fill, 1), iterations=r)[1:-1, 1:-1]
            rim = near & (ndimage.distance_transform_edt(inside) <= r)
            dist, (fi, fj) = ndimage.distance_transform_edt(~deep, return_indices=True)
            take = rim & (dist <= 2 * r)
            z = np.where(take, z[fi, fj], z)
            _, (fi, fj) = ndimage.distance_transform_edt(~(solid & ~fill), return_indices=True)
            z = np.where(fill & ~take, z[fi, fj], z)
            solid |= near & ~inside & ndimage.binary_dilation(solid & inside, disk)   # past the outline, which cuts the parts
    else:
        solid = np.ones_like(inside)
        roof = inside & (z >= config.STEPS_MIN_ROOF_M)
        if not roof.any():
            raise SystemExit("no roof cells over the footprint")
        _, (fi, fj) = ndimage.distance_transform_edt(~roof, return_indices=True)
        z = np.where(roof, z, z[fi, fj])
    if grid is not None:
        grid.update(z=z.astype(np.float32), solid=inside & solid, x0=float(x0), y0=float(y0))
    zone = near & solid
    band = np.where(zone, np.floor(z / band_m).astype(int), -1)
    if config.STEPS_MAJORITY_PASSES:
        band = lm.majority(band, zone, config.STEPS_MAJORITY_PASSES)
    if open_below is not None:   # patches too small to be a part join their neighbour on the grid (merge_small is slow)
        band = features.sieve(band.astype(np.int32), config.STEPS_BOWL_SIEVE_CELLS, mask=zone)
    tr = Affine(CELL_M, 0, x0, 0, CELL_M, y0)
    pieces = [shapely.geometry.shape(g) for g, v in features.shapes(band.astype(np.int32), mask=zone, transform=tr)]
    tol = config.STEPS_SIMPLIFY_M if open_below is None else config.STEPS_BOWL_SIMPLIFY_M
    pieces = list(shapely.coverage_simplify(np.array(pieces, dtype=object), tol))
    out = []
    for p in pieces:
        q = p.buffer(0).intersection(foot)
        out += [g for g in getattr(q, "geoms", [q]) if g.geom_type == "Polygon" and g.area > 0.01]
    # each piece's height: the median of its own cells (inside the footprint and solid)
    zin = inside & solid
    heights = {}
    for n, p in enumerate(out):
        m = zin & shapely.contains_xy(p, cx, cy)
        if not m.any():   # a sliver between cell centres: the cells it touches
            m = zin & shapely.contains_xy(p.buffer(CELL_M), cx, cy)
        heights[n] = float(np.median(z[m])) if m.any() else 0.0
    saved = {k: getattr(config, k) for k in ("LIDAR_MIN_PART_M2", "LIDAR_MIN_WIDTH_M")}
    config.LIDAR_MIN_PART_M2, config.LIDAR_MIN_WIDTH_M = config.STEPS_MIN_PART_M2, config.STEPS_MIN_WIDTH_M
    try:
        merged = lm.merge_small([(n, lm.snapped(p)[0] if lm.snapped(p) else p) for n, p in enumerate(out)], heights)
    finally:
        for k, v in saved.items():
            setattr(config, k, v)
    by_region: dict[int, list] = {}
    for q, p in merged:
        by_region.setdefault(q, []).append(p)
    parts = []
    for q, ps in by_region.items():   # a region's pieces, rejoined and cut through any hole
        u = shapely.union_all(ps)
        for p in getattr(u, "geoms", [u]):
            if p.geom_type == "Polygon":
                parts += [(h, heights[q]) for h in lm.without_holes(p)]
    return [(shapely.affinity.scale(p, 1 / FT, 1 / FT, origin=(0, 0)), round(h, 1)) for p, h in parts]


def spires(parts: list[tuple[shapely.Polygon, float]], grid: dict) -> list[tuple[shapely.Polygon, float]]:
    """The spires and lanterns the bands leave short: `parts` as `steps` returns them (feet, m) and its `grid`; returns
    further parts, each inside the one it stands on (they overlap it, unlike the bands, which tile)."""
    from scipy import ndimage
    z = np.where(grid["solid"], grid["z"], 0.0)
    ci, cj = np.indices(z.shape)
    cx, cy = grid["x0"] + (cj + 0.5) * CELL_M, grid["y0"] + (ci + 0.5) * CELL_M
    drawn = np.zeros(z.shape)
    for p, h in parts:
        drawn = np.where(shapely.contains_xy(p, cx / FT, cy / FT), h, drawn)
    near = ndimage.maximum_filter(drawn, size=2 * config.SPIRE_NEAR_CELLS + 1)
    out, left = [], np.where(z - near >= config.SPIRE_MIN_M, z, 0.0)
    band, touch = config.SPIRE_BAND_M, np.ones((3, 3))
    while left.any():
        i, j = np.unravel_index(np.argmax(left), z.shape)
        top, t, inside = float(z[i, j]), float(near[i, j]), None
        reach = np.hypot(ci - i, cj - j) <= config.SPIRE_NEAR_CELLS
        while t < top - 0.5:
            h = min(t + band, top)
            lab, _ = ndimage.label((z >= (t + h) / 2) & reach, touch)
            m = lab == lab[i, j]
            r = np.sqrt(m.sum() * CELL_M ** 2 / (2 * np.sqrt(2)))   # an octagon of the cells' area
            a = np.pi / 8 + np.arange(8) * np.pi / 4
            g = shapely.Polygon(np.c_[cx[m].mean() + r * np.cos(a), cy[m].mean() + r * np.sin(a)])
            g = g if inside is None else g.intersection(inside)
            if g.geom_type != "Polygon" or g.area < 0.5:   # the axis wandered off the part below
                break
            out.append((shapely.affinity.scale(g, 1 / FT, 1 / FT, origin=(0, 0)), round(h, 1)))
            inside, t = g, h
        left[reach] = 0
    return out


class TooFewCells(Exception):
    """The survey found too little of a roof to split it."""


def plain_rings(p: shapely.Polygon) -> list[shapely.Polygon]:
    """A polygon as pieces without holes (the landmark massing tool's cut), for the scene, which draws outer rings only."""
    return _tools()[0].without_holes(p)


def levels(foot_ft, settings: dict | None = None, points: tuple | None = None) -> list[tuple[shapely.Polygon, float]]:
    """The footprint (feet) as parts [(polygon in feet, height m)], split where the roof steps by a wall's height
    (config.LEVELS_BUILDINGS, pipeline/roof_levels.py): the landmark massing's splitter on the roof grid's cells, a ground point in each.
    `settings` replaces some of config.LEVELS_SETTINGS; `points` are the grid's points where the caller has them (`grid_points`)."""
    lm, _ = _tools()
    x, y, z = points or grid_points(foot_ft.buffer(10 / FT).bounds)
    has = z > 0
    x, y = np.concatenate([x[has], x]) * FT, np.concatenate([y[has], y]) * FT
    k = np.concatenate([np.full(int(has.sum()), lm.BUILDING), np.full(len(z), lm.GROUND)])
    used = {**config.LEVELS_SETTINGS, **(settings or {})}
    saved = {n: getattr(config, n) for n in used}
    for n, v in used.items():
        setattr(config, n, v)
    try:
        parts, cover, _ = lm.split_footprint(shapely.affinity.scale(foot_ft, FT, FT, origin=(0, 0)), x, y,
                                             np.concatenate([z[has], np.zeros(len(z))]), k, lambda a, b: (a / FT, b / FT))
    finally:
        for n, v in saved.items():
            setattr(config, n, v)
    if parts is None:
        raise TooFewCells(f"roof cells cover {cover:.0%} of the footprint")
    return [(p, h) for p, h, _ in parts]


def building_parts(verbose: bool = True) -> tuple[gpd.GeoDataFrame, dict]:
    """The parts of every building in config.STEPS_BUILDINGS (bands) and LEVELS_BUILDINGS (levels): bin, fid, part_n, height_m, area_m2, spire (it stands
    inside another part), geometry (CRS_WORK);
    and the stadiums' grids (`steps`), each array named by bin."""
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "bin", "height_m", "geometry"])
    b = b.to_crs(config.CRS_WORK)
    b["bin"] = b["bin"].astype(str)
    rows, grids = [], {}
    plans, ground = stadium_parts.by_bin(), None
    if (SCENE / "terrain.json").exists():
        from .road_checks import Terrain
        ground = Terrain(SCENE)
    listed = {**config.STEPS_BUILDINGS, **{k: (name, None, None) for k, name in config.LEVELS_BUILDINGS.items()}}
    for bin_, (name, band, open_below) in listed.items():
        hit = b[b["bin"] == bin_]
        if len(hit) != 1:
            raise SystemExit(f"{name}: bin {bin_} matches {len(hit)} footprints (config.STEPS_BUILDINGS)")
        r = hit.iloc[0]
        grid: dict = {}
        foot = r.geometry.buffer(0)
        cut = steps(foot, band, open_below, grid) if band else levels(foot)
        if not band and bin_ in config.STEPS_SPIRES:   # the spires are read from the bands' grid
            steps(foot, config.SPIRE_BAND_M, None, grid)
        if bin_ in plans:   # a stadium with a measured plan: its decks in even steps (pipeline/stadium_parts.py)
            cut = stadium_parts.parts(plans[bin_], foot, ground)
        parts = sorted(cut, key=lambda p: -p[0].area)
        tiles = len(parts)
        if bin_ in config.STEPS_SPIRES:
            parts += spires(parts, grid)
        if open_below is not None:
            grids |= {f"{bin_}_{k}": v for k, v in grid.items()}
        if verbose:
            print(f"  {name} (bin {bin_}): {len(parts)} parts, {min(h for _, h in parts):.1f} to "
                  f"{max(h for _, h in parts):.1f} m (City height {r.height_m:.1f} m)")
        rows += [{"bin": bin_, "fid": int(r.fid), "part_n": n, "height_m": h, "area_m2": p.area * FT * FT,
                  "spire": n >= tiles, "geometry": p} for n, (p, h) in enumerate(parts)]
    return gpd.GeoDataFrame(rows, columns=["bin", "fid", "part_n", "height_m", "area_m2", "spire", "geometry"],
                            geometry="geometry", crs=config.CRS_WORK), grids


def landmark_steps(parts: gpd.GeoDataFrame, verbose: bool = True) -> gpd.GeoDataFrame:
    """Landmark parts (landmarks.load_parts, CRS_WORK) with the body (`building`) of each landmark in
    config.STEPS_LANDMARKS replaced by its bands of roof height, cut away under the landmark's other parts."""
    out = [parts]
    for lid, band in config.STEPS_LANDMARKS.items():
        mine = parts["id"] == lid
        body = mine & (parts["part"] == "building")
        if body.sum() != 1:
            raise SystemExit(f"landmark {lid}: {int(body.sum())} parts named 'building' (config.STEPS_LANDMARKS)")
        row = parts[body].iloc[0]
        other = shapely.union_all(parts.loc[mine & ~body, "geometry"].to_numpy()) if (mine & ~body).any() else shapely.Polygon()
        pieces = []
        for p, h in steps(row.geometry.buffer(0), band, None):
            q = p.difference(other)   # the landmark's own taller parts (a crown) stand alone
            pieces += [(x, h) for x in getattr(q, "geoms", [q]) if x.geom_type == "Polygon" and x.area * FT * FT > 1.0]
        pieces.sort(key=lambda p: -p[0].area)
        if verbose:
            print(f"  {lid}: body as {len(pieces)} parts, {min(h for _, h in pieces):.1f} to {max(h for _, h in pieces):.1f} m")
        new = pd.DataFrame([row] * len(pieces)).reset_index(drop=True)
        new["part"] = [f"lidar step {n}" for n in range(1, len(pieces) + 1)]
        new["height_m"] = [h for _, h in pieces]
        new["continues"] = [n > 0 for n in range(len(pieces))]
        new["geometry"] = [p for p, _ in pieces]
        out[0] = out[0][~(out[0]["id"] == lid) | ~(out[0]["part"] == "building")]
        out.append(new)
    g = pd.concat(out, ignore_index=True)
    return gpd.GeoDataFrame(g, geometry="geometry", crs=parts.crs)


def build() -> gpd.GeoDataFrame:
    """Write data/scene/building_steps.parquet and return it (export, before split_towers)."""
    print("building steps (bands of roof height, 2025 LiDAR roof grid):")
    st, grids = building_parts()
    st.to_parquet(OUT)
    np.savez_compressed(GRIDS, **grids)
    print(f"  wrote {OUT.relative_to(ROOT)}: {st.fid.nunique()} buildings in {len(st)} parts")
    return st


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="print the parts, write nothing")
    ap.add_argument("command", nargs="?", choices=["fetch"], help="fetch: download the survey's tiles over the stadiums")
    a = ap.parse_args()
    if a.command == "fetch":
        fetch()
    elif a.dry_run:
        building_parts()
        from . import landmarks
        landmark_steps(landmarks.load_parts())
    else:
        build()


if __name__ == "__main__":
    main()
