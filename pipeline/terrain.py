"""Terrain: the ground's height over the scene, with dated made ground (docs/terrain.md; DESIGN.md 7.1).

    uv run pipeline fetch --only terrain      # USGS 3DEP bare earth, 5 m, in 1,800-px tiles (EPSG:3857, the service's own)
    uv run pipeline terrain                   # grid, dates, and data/scene/terrain.json + terrain.bin
    uv run python -m pipeline.terrain cuts    # the rail made ground to date: docs/terrain_cuts_to_date.md

Reads the network's layers in data/scene (roads, rail, water), so it runs after `pipeline network`.

3DEP's bare-earth model leaves out buildings, trees, and bridge decks, and keeps cuttings, embankments, and retaining
walls: a road trench is in it, a viaduct is not (its deck comes from road geometry; docs/terrain.md). Public domain.
"""
from __future__ import annotations

import json
import math
import os
import time
from pathlib import Path

import numpy as np

from . import config
from .binio import read_layer
from .paths import DOCS, MANUAL, RAW, SCENE

# the terrain step's folder: its 3DEP tiles, inputs, and grids. PIPELINE_TERRAIN_DIR points it elsewhere (a worktree's
# own copy, so a trial run leaves the shared one as it is)
OUT = Path(os.environ["PIPELINE_TERRAIN_DIR"]) if os.environ.get("PIPELINE_TERRAIN_DIR") else RAW / "terrain_3dep"
UA = {"User-Agent": "open-philly-pipeline/1.0 (research; terrain)"}
CELL_M = config.TERRAIN_CELL_M
TILE_PX = config.TERRAIN_TILE_PX
R_MERC = 6378137.0
M_PER_DEG_LAT = 111_319.49
M_PER_DEG_LON = M_PER_DEG_LAT * math.cos(math.radians(config.SCENE_ORIGIN_LAT))


def merc(lon, lat):
    return R_MERC * np.radians(lon), R_MERC * np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))


def scene_grid():
    """Cell centres of the scene grid: x0, y0 (scene metres of the south-west corner), nx, ny."""
    x0b, y0b, x1b, y1b = config.SCENE_BBOX
    x0 = (x0b - config.SCENE_ORIGIN_LON) * M_PER_DEG_LON
    x1 = (x1b - config.SCENE_ORIGIN_LON) * M_PER_DEG_LON
    y0 = (y0b - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT
    y1 = (y1b - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT
    nx, ny = int((x1 - x0) // CELL_M), int((y1 - y0) // CELL_M)
    return x0, y0, nx, ny


def _get_tiff(params: dict, name: str) -> bytes:
    import requests
    for attempt in range(5):
        try:
            r = requests.get(config.DEM_SERVICE, params=params, headers=UA, timeout=300)
            r.raise_for_status()
            if r.content[:4] not in (b"II*\x00", b"MM\x00*"):
                raise RuntimeError(r.content[:200])
            return r.content
        except Exception as e:  # noqa: BLE001
            print("retry", name, e)
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"terrain: the image service did not answer for {name}")


def _nodata(a: np.ndarray) -> np.ndarray:
    return ~np.isfinite(a) | (a < -50) | (a > 1000) | (np.abs(a) < 1e-30)   # the service marks no data with FLT_MIN


def fetch_tiles() -> int:
    """Download the 3DEP tiles not yet cached; returns how many were downloaded. Each tile is the service's 1 m DEMs,
    newest on top (config.TERRAIN_DEM_MOSAIC_RULE), with any cell they leave empty from the default mosaic."""
    import rasterio
    from rasterio.io import MemoryFile
    OUT.mkdir(parents=True, exist_ok=True)
    x0b, y0b, x1b, y1b = config.SCENE_BBOX
    mx0, my0 = merc(x0b - 0.005, y0b - 0.005)
    mx1, my1 = merc(x1b + 0.005, y1b + 0.005)
    px = CELL_M / math.cos(math.radians(config.SCENE_ORIGIN_LAT))   # mercator metres per 5 ground metres
    nx, ny = math.ceil((mx1 - mx0) / px / TILE_PX), math.ceil((my1 - my0) / px / TILE_PX)
    got = 0
    for j in range(ny):
        for i in range(nx):
            dest = OUT / f"m{j:02d}_{i:02d}.tif"
            if dest.exists():
                continue
            got += 1
            bx0, by0 = mx0 + i * TILE_PX * px, my0 + j * TILE_PX * px
            params = {"bbox": f"{bx0},{by0},{bx0 + TILE_PX * px},{by0 + TILE_PX * px}", "bboxSR": 3857, "imageSR": 3857,
                      "size": f"{TILE_PX},{TILE_PX}", "format": "tiff", "pixelType": "F32",
                      "interpolation": "RSP_BilinearInterpolation", "f": "image"}
            tif = _get_tiff({**params, "mosaicRule": json.dumps(config.TERRAIN_DEM_MOSAIC_RULE)}, dest.name)
            with MemoryFile(tif) as mf, mf.open() as src:
                a, prof = src.read(1), src.profile
            gap = _nodata(a)
            if gap.any():
                with MemoryFile(_get_tiff(params, dest.name)) as mf, mf.open() as src:
                    a[gap] = src.read(1)[gap]
            dest.unlink(missing_ok=True)   # a cached tile may be a hard link to another checkout's: never write through it
            with rasterio.open(dest, "w", **prof) as out:
                out.write(a, 1)
            print(dest.name, f"{gap.mean():.1%} of it from the default mosaic")
    return got


def grid() -> None:
    """Resample the tiles onto the scene grid, bilinear: ground5.npy, float32, row 0 the south edge."""
    import rasterio
    from rasterio.merge import merge
    srcs = [rasterio.open(p) for p in sorted(OUT.glob("m*_*.tif"))]
    mos, tr = merge(srcs)
    mos = mos[0].astype(np.float32)
    mos[_nodata(mos)] = np.nan
    x0, y0, nx, ny = scene_grid()
    xs = x0 + (np.arange(nx) + 0.5) * CELL_M
    ys = y0 + (np.arange(ny) + 0.5) * CELL_M
    lon = xs / M_PER_DEG_LON + config.SCENE_ORIGIN_LON
    lat = ys / M_PER_DEG_LAT + config.SCENE_ORIGIN_LAT
    mx, _ = merc(lon, np.zeros_like(lon))
    _, my = merc(np.zeros_like(lat), lat)
    fc = (mx - tr.c) / tr.a - 0.5
    fr = (my - tr.f) / tr.e - 0.5
    c0 = np.clip(np.floor(fc).astype(int), 0, mos.shape[1] - 2); tc = (fc - c0).astype(np.float32)
    r0 = np.clip(np.floor(fr).astype(int), 0, mos.shape[0] - 2); tr_ = (fr - r0).astype(np.float32)
    out = np.empty((ny, nx), np.float32)
    for k in range(ny):
        a = mos[r0[k], :]; b = mos[r0[k] + 1, :]
        row = a * (1 - tr_[k]) + b * tr_[k]
        out[k] = row[c0] * (1 - tc) + row[c0 + 1] * tc
    bad = ~np.isfinite(out)
    if bad.any():
        from scipy import ndimage
        idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
        out = out[tuple(idx)]
        print(f"filled {bad.sum():,} cells without data from the nearest")
    np.save(OUT / "ground5.npy", out)
    meta = {"x0": x0, "y0": y0, "nx": nx, "ny": ny, "cell_m": CELL_M}
    (OUT / "ground5.json").write_text(json.dumps(meta))
    print(meta, float(np.nanmin(out)), float(np.nanmax(out)))


# --- dates: made ground (docs/terrain.md, "Dates"; DESIGN.md 7.1) ---------------------------------------------------
CORRIDOR_HALF_M = config.TERRAIN_CORRIDOR_HALF_M
GRADE_SIGMA_M = config.TERRAIN_GRADE_SIGMA_M
MADE_MIN_M = config.TERRAIN_MADE_MIN_M
WALL_MIN_GRADIENT = config.TERRAIN_WALL_MIN_GRADIENT
WATER_DROP_M = config.TERRAIN_WATER_DROP_M


def _layer(name):
    meta, arr = read_layer(SCENE, name)
    return meta, {k: v.reshape(-1, meta["arrays"][k]["size"]) if meta["arrays"][k]["size"] > 1 else v for k, v in arr.items()}


def _rings(arr):
    si, pos = arr["startIndices"], arr["positions"]
    return [pos[si[i]:si[i + 1]] for i in range(len(si) - 1)]


def _transform(m):
    from rasterio.transform import Affine
    return Affine(m["cell_m"], 0, m["x0"], 0, m["cell_m"], m["y0"])   # row 0 the south edge


def dates() -> None:
    from rasterio import features
    from scipy import ndimage
    from shapely.geometry import LineString, Polygon
    m = json.loads((OUT / "ground5.json").read_text())
    h = np.load(OUT / "ground5.npy")
    shape, tr = (m["ny"], m["nx"]), _transform(m)
    cell = m["cell_m"]

    # water today, and the latest year each cell was water in a past state (shore fill)
    _, w = _layer("water")
    rings, end, start = _rings(w), w["end"], w["start"]
    now = end >= 2100
    water_now = features.rasterize(((Polygon(r), 1) for r, k in zip(rings, now) if k and len(r) >= 3),
                                   out_shape=shape, transform=tr, dtype="uint8")
    order = np.argsort(end)
    past = [(Polygon(rings[i]), float(end[i])) for i in order if not now[i] and len(rings[i]) >= 3]
    water_until = features.rasterize(past, out_shape=shape, transform=tr, dtype="float32")
    wn = water_now.astype(bool)
    # the water's surface: 3DEP's flattened water, smoothed over the water only
    sig = 50.0 / cell
    num = ndimage.gaussian_filter(np.where(wn, h, 0).astype(np.float32), sig)
    den = ndimage.gaussian_filter(wn.astype(np.float32), sig)
    level = np.where(den > 1e-3, num / np.maximum(den, 1e-6), h)
    near = ndimage.distance_transform_edt(~wn, return_distances=False, return_indices=True)
    level_near = level[tuple(near)]
    today = np.where(wn, level - WATER_DROP_M, h).astype(np.float32)
    pre = today.copy()
    year = np.zeros(shape, np.float32)
    fill = (water_until > 0) & ~wn
    pre[fill] = np.minimum(today[fill], level_near[fill] - WATER_DROP_M)
    year[fill] = water_until[fill]
    print(f"shore fill: {fill.sum() * cell * cell / 1e6:.2f} km2 of today's land was water in an earlier state")

    # corridors of the dated grade-separated network: expressways, ramps, rail
    _, rd = _layer("roads")
    _, rl = _layer("rail")
    # a line's span on an OSM bridge that runs its way moved no earth under it: no corridor there (the Manayunk Bridge's
    # valley was drawn as a ridge before 1884, the grade of its slopes carried in under the deck)
    bridges = {"road": [], "rail": []}
    sp = RAW / "osm_structures.json"
    if sp.exists():
        for c in _structure_chains(json.loads(sp.read_text())):
            if c["st"] == 1 and c["kind"] in bridges:
                bridges[c["kind"]].append(c["geom"])
    shapes = []
    for r, c, s in zip(_rings(rd), rd["cls"], rd["start"]):
        if c in (1, 6) and len(r) >= 2:
            for part in off_bridges(LineString(r), bridges["road"], config.TERRAIN_MATCH_M["road"]):
                shapes.append((part.buffer(CORRIDOR_HALF_M["expressway" if c == 1 else "ramp"]), float(s), "road"))
    # an elevated line (elev 1, on columns or arches) and its ramps (elev 2) moved no earth: no corridor
    elev = rl.get("elev")
    for i, (r, s) in enumerate(zip(_rings(rl), rl["start"])):
        # (nor does a line only today's map has, whose start is that map's year: its bank is older than anyone here knows)
        if len(r) >= 2 and (elev is None or elev[i] < 1) and s < config.OSM_FEATURES_FROM:
            for part in off_bridges(LineString(r), bridges["rail"], config.TERRAIN_MATCH_M["rail"]):
                shapes.append((part.buffer(CORRIDOR_HALF_M["rail"]), float(s), "rail"))
    shapes.sort(key=lambda t: -t[1])   # the earliest feature over a cell wins (written last)
    shapes_k, kinds_k = [(g, y) for g, y, _ in shapes], [k for _, _, k in shapes]
    corridor_year = features.rasterize(shapes_k, out_shape=shape, transform=tr, dtype="float32")
    corr = corridor_year > 0

    # the surrounding grade: the ground outside corridors and water, carried in by normalized convolution
    wt = (~corr & ~wn).astype(np.float32)
    grade = h.copy()
    have = np.zeros(shape, bool)
    for s_m in GRADE_SIGMA_M:
        num = ndimage.gaussian_filter(h * wt, s_m / cell)
        den = ndimage.gaussian_filter(wt, s_m / cell)
        ok = (den > 0.05) & ~have
        grade[ok] = num[ok] / den[ok]
        have |= ok
    dz = grade - h
    gy, gx = np.gradient(h, cell)
    steep = ndimage.maximum_filter(np.hypot(gx, gy), size=5) >= WALL_MIN_GRADIENT
    made = corr & ~wn & (np.abs(dz) >= MADE_MIN_M) & steep & have
    made = ndimage.binary_opening(made, iterations=1)
    made = ndimage.binary_dilation(made, iterations=2) & corr & ~wn
    cut, filled = made & (dz > 0), made & (dz < 0)
    pre[made] = grade[made]
    year[made] = corridor_year[made]
    print(f"made ground in corridors: cut {cut.sum() * cell * cell / 1e6:.2f} km2, fill {filled.sum() * cell * cell / 1e6:.2f} km2")
    # the rest of a corridor that stands off the grade (the bed, low banks, a yard's tracks), at the grade before the
    # line's date too (# heuristic): too low, narrow, or gentle to be made ground, but no older than the line
    # rail is searched wider here, and the grade is the ground outside the wider band
    shapes_w = [(g.buffer(config.TERRAIN_CORRIDOR_MINOR_RAIL_HALF_M - CORRIDOR_HALF_M["rail"]) if k == "rail" else g, y)
                for (g, y), k in zip(shapes_k, kinds_k)]
    wide_year = features.rasterize(shapes_w, out_shape=shape, transform=tr, dtype="float32")
    wide = wide_year > 0
    wt = (~wide & ~wn).astype(np.float32)
    grade_w = h.copy()
    have_w = np.zeros(shape, bool)
    for s_m in GRADE_SIGMA_M:
        num = ndimage.gaussian_filter(h * wt, s_m / cell)
        den = ndimage.gaussian_filter(wt, s_m / cell)
        ok = (den > 0.05) & ~have_w
        grade_w[ok] = num[ok] / den[ok]
        have_w |= ok
    minor = wide & ~wn & have_w & ~made & (year == 0) & (np.abs(grade_w - h) >= config.TERRAIN_CORRIDOR_MINOR_M)
    pre[minor] = grade_w[minor]
    year[minor] = wide_year[minor]
    print(f"the rest of the corridors off the grade: {minor.sum() * cell * cell / 1e6:.2f} km2, at the grade before the line's date")
    reach = rail_reach(h, wn, year, pre, made | minor, shapes_k, kinds_k, shape, tr, cell)

    # made ground the scene cannot date: narrow steep cuts and banks outside any dated corridor (reported only)
    clo = ndimage.grey_closing(h, size=9) - h
    opn = h - ndimage.grey_opening(h, size=9)
    cand = (~corr) & (~wn) & steep & ((clo > 3) | (opn > 3))
    # the raised ones (banks and fills; a narrow cut is as often a creek's ravine) are drawn at the grade of the ground
    # around them (outside them and the water) before a set year (# heuristic)
    und = ndimage.binary_dilation(cand & (opn > 3), iterations=2) & ~wn & (year == 0)
    wt = (~und & ~wn).astype(np.float32)
    grade_u = h.copy()
    have = np.zeros(shape, bool)
    for s_m in GRADE_SIGMA_M:
        num = ndimage.gaussian_filter(h * wt, s_m / cell)
        den = ndimage.gaussian_filter(wt, s_m / cell)
        ok = (den > 0.05) & ~have
        grade_u[ok] = num[ok] / den[ok]
        have |= ok
    und &= have
    pre[und] = grade_u[und]
    year[und] = config.TERRAIN_UNDATED_BEFORE
    print(f"undated made-ground candidates outside corridors: {cand.sum() * cell * cell / 1e6:.2f} km2; with their edges, "
          f"{und.sum() * cell * cell / 1e6:.2f} km2 drawn at the grade before {config.TERRAIN_UNDATED_BEFORE} (confidence 0)")
    # undated pits (quarries, dry docks, dug basins): closed hollows in the earliest ground, drawn filled to the grade
    # around them before the same year (# heuristic; closed_pits says how a pit is told from a creek's channel)
    stream = np.zeros(shape, bool)
    if (SCENE / "streams.json").exists():
        _, sl = _layer("streams")
        lines = [LineString(r) for r in _rings(sl) if len(r) >= 2]
        if lines:
            stream = features.rasterize(((g.buffer(config.TERRAIN_PIT_STREAM_M), 1) for g in lines), out_shape=shape,
                                        transform=tr, dtype="uint8").astype(bool)
    pit, spill = closed_pits(pre, wn, stream, cell)
    pit = pit_cells(pit, wn, year, und, pre, h)
    # filled to the level the hollow spills at; the one grade below then carries the ground around in over its edges,
    # as far as it reaches (a quarry's middle keeps the spill level)
    pre[pit] = np.maximum(pre[pit], spill[pit])
    year[pit] = config.TERRAIN_UNDATED_BEFORE
    print(f"undated pits (closed hollows in the earliest ground), with their edges: {pit.sum() * cell * cell / 1e6:.2f} km2 "
          f"drawn filled to the grade before {config.TERRAIN_UNDATED_BEFORE} (confidence 0)")
    # one grade under all of it (# heuristic): each rule above takes the grade from the ground outside its own band, so
    # side by side (a line's band, an expressway's cut beside it, a bank past the band) they would stand at different
    # heights before their dates, with a step at each join that the shading draws as a line. All of it is drawn at the
    # grade of the ground outside all of it and the water, where that reaches; each rule's own grade is kept elsewhere
    drawn = made | minor | reach | und | pit
    wt = (~drawn & ~wn).astype(np.float32)
    grade_a = h.copy()
    have = np.zeros(shape, bool)
    for s_m in GRADE_SIGMA_M:
        num = ndimage.gaussian_filter(h * wt, s_m / cell)
        den = ndimage.gaussian_filter(wt, s_m / cell)
        ok = (den > 0.05) & ~have
        grade_a[ok] = num[ok] / den[ok]
        have |= ok
    pre[drawn & have] = grade_a[drawn & have]
    # a band along a slope (a line cut into a bluff's foot) has the bluff's grade carried in from uphill: it would stand
    # far above the old ground. A corridor's ground before its date is no higher than the plane through its rims
    # (# heuristic; the ground just outside the band on each side, interpolated across it)
    band = (made | minor | reach) & have
    rims = rim_plane(h, band)
    capped = band & (pre > rims)
    pre[capped] = rims[capped]
    print(f"corridor ground capped at the plane through its rims: {capped.sum() * cell * cell / 1e6:.2f} km2")
    feathered = feather(drawn, pre, year, h, wn, config.TERRAIN_FEATHER_CELLS)
    print(f"edges eased into today's ground: {feathered * cell * cell / 1e6:.2f} km2")
    summary = apply_made_ground_dates(made, year, m)
    summary.update(apply_area_dates(today, pre, year, wn, m))
    summary.update({"shore_fill_m2": round(float(fill.sum()) * cell * cell), "corridor_made_m2": round(float(made.sum()) * cell * cell),
                    "corridor_minor_m2": round(float(minor.sum()) * cell * cell),
                    "rail_reach_m2": round(float(reach.sum()) * cell * cell),
                    "undated_candidates_m2": round(float(cand.sum()) * cell * cell),
                    "undated_flat_m2": round(float(und.sum()) * cell * cell),
                    "undated_pits_m2": round(float(pit.sum()) * cell * cell), "undated_before": config.TERRAIN_UNDATED_BEFORE})
    # a city street under a railroad's bridge, where the bare earth fills the bank across the street
    from .underpasses import open_banks
    summary["underpass_banks"] = len(open_banks(today, pre, year, m))
    (OUT / "made_ground_summary.json").write_text(json.dumps(summary, indent=1))
    np.savez_compressed(OUT / "terrain_dated.npz", today=today, pre=pre, year=year, made=made, fill=fill, cand=cand,
                        reach=reach)
    yrs, n = np.unique(year[year > 0].round(), return_counts=True)
    print("years of change (cells):", dict(zip(yrs.astype(int).tolist(), n.tolist())))


def rim_plane(h: np.ndarray, inside: np.ndarray, iters: int = 2000, tol: float = 1e-4) -> np.ndarray:
    """The ground across a region from the ground around it: inside `inside`, the harmonic surface (Laplace's equation)
    whose edge values are `h` on the cells next to the region. Across a band it is the straight line between the two
    rims, and it never stands above the highest rim near it. Outside the region it is `h`."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.linalg import cg
    out = h.astype(np.float64).copy()
    ii = np.flatnonzero(inside.ravel())
    if not len(ii):
        return out.astype(h.dtype)
    ny, nx = inside.shape
    idx = np.full(inside.size, -1, np.int64)
    idx[ii] = np.arange(len(ii))
    r, c = np.divmod(ii, nx)
    rows, cols, b = [np.arange(len(ii))], [np.arange(len(ii))], np.zeros(len(ii))
    deg = np.zeros(len(ii))
    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        rr, cc = r + dr, c + dc
        ok = (rr >= 0) & (rr < ny) & (cc >= 0) & (cc < nx)
        deg += ok
        j = np.full(len(ii), -1, np.int64)
        j[ok] = idx[rr[ok] * nx + cc[ok]]
        nb = j >= 0
        rows.append(np.flatnonzero(nb)); cols.append(j[nb])
        edge = ok & ~nb
        b[edge] += h[rr[edge], cc[edge]]
    data = np.concatenate([deg] + [-np.ones(len(x)) for x in rows[1:]])
    A = coo_matrix((data, (np.concatenate(rows), np.concatenate(cols))), shape=(len(ii), len(ii))).tocsr()
    x, _ = cg(A, b, x0=h.ravel()[ii].astype(np.float64), rtol=tol, maxiter=iters)
    out.ravel()[ii] = x
    return out.astype(h.dtype)


def off_bridges(line, bridges: list, reach_m: float, step_m: float = 5.0) -> list:
    """The parts of a line (scene metres) that are not on a bridge: a point every `step_m` is on one where a bridge lies
    within `reach_m`, the point falls between the bridge's ends, and the bridge runs its way (within
    TERRAIN_MATCH_ANGLE_DEG). A part shorter than two steps is dropped. With no bridge near, the line comes back whole."""
    import shapely
    from shapely import STRtree
    from shapely.ops import substring
    if not bridges or line.length <= 0:
        return [line]
    near = [b for b in bridges if b.distance(line) <= reach_m]
    if not near:
        return [line]
    s = np.append(np.arange(0.0, line.length, step_m), line.length)
    pts = shapely.line_interpolate_point(line, s)
    ahead = shapely.line_interpolate_point(line, np.minimum(s + step_m, line.length))
    back = shapely.line_interpolate_point(line, np.maximum(s - step_m, 0.0))
    dx, dy = shapely.get_x(ahead) - shapely.get_x(back), shapely.get_y(ahead) - shapely.get_y(back)
    cosmin = math.cos(math.radians(config.TERRAIN_MATCH_ANGLE_DEG))
    on = np.zeros(len(s), bool)
    tree = STRtree(near)
    pi, gi = tree.query(pts, predicate="dwithin", distance=reach_m)
    for a, g in zip(pi, gi):
        b = near[g]
        t = b.project(pts[a])
        if t <= 0.0 or t >= b.length:
            continue   # past the bridge's end: its abutment and approach are earthwork
        u, w = b.interpolate(min(t + step_m, b.length)), b.interpolate(max(t - step_m, 0.0))
        bx, by = u.x - w.x, u.y - w.y
        n = math.hypot(bx, by) * math.hypot(dx[a], dy[a])
        if n > 0 and abs(bx * dx[a] + by * dy[a]) / n >= cosmin:
            on[a] = True
    if not on.any():
        return [line]
    parts, v = [], 0
    while v < len(s):
        if on[v]:
            v += 1
            continue
        w = v
        while w + 1 < len(s) and not on[w + 1]:
            w += 1
        a, b = s[v] if v == 0 else (s[v - 1] + s[v]) / 2, s[w] if w == len(s) - 1 else (s[w] + s[w + 1]) / 2
        if b - a >= 2 * step_m:
            parts.append(substring(line, a, b))
        v = w + 1
    return parts


def rail_reach(h, wn, year, pre, dated, shapes_k, kinds_k, shape, tr, cell) -> np.ndarray:
    """A rail line's banks that reach past its band (# heuristic): a yard's fill between two lines, an embankment wider
    than the band. Ground within TERRAIN_RAIL_REACH_M of a rail line that stands at least TERRAIN_RAIL_REACH_MIN_M over
    itself opened over TERRAIN_RAIL_REACH_OPEN_M (a raised feature narrower than that; a bluff or a hill is wider and
    stays), not yet dated, and joined to the corridors' dated ground through such ground, takes the date of the nearest
    dated corridor cell, and before it the grade of the ground around it. Changes `pre` and `year`; returns the mask."""
    from rasterio import features
    from scipy import ndimage
    far = config.TERRAIN_RAIL_REACH_M - CORRIDOR_HALF_M["rail"]
    rs = [(g.buffer(far), 1) for (g, _), k in zip(shapes_k, kinds_k) if k == "rail"]
    if not rs:
        return np.zeros(shape, bool)
    near = features.rasterize(rs, out_shape=shape, transform=tr, dtype="uint8").astype(bool)
    size = int(round(config.TERRAIN_RAIL_REACH_OPEN_M / cell)) | 1
    raised = h - ndimage.grey_opening(h, size=size) >= config.TERRAIN_RAIL_REACH_MIN_M
    cand = near & raised & ~wn & (year == 0)
    lab, _ = ndimage.label(cand | dated, structure=np.ones((3, 3)))
    keep = np.unique(lab[dated & (lab > 0)])
    mask = cand & np.isin(lab, keep[keep > 0])
    if not mask.any():
        return mask
    wt = (~mask & ~wn & ~dated).astype(np.float32)
    grade = h.copy()
    have = np.zeros(shape, bool)
    for s_m in GRADE_SIGMA_M:
        num = ndimage.gaussian_filter(h * wt, s_m / cell)
        den = ndimage.gaussian_filter(wt, s_m / cell)
        ok = (den > 0.05) & ~have
        grade[ok] = num[ok] / den[ok]
        have |= ok
    mask &= have & (grade < h)
    idx = ndimage.distance_transform_edt(~dated, return_distances=False, return_indices=True)
    pre[mask] = grade[mask]
    year[mask] = year[tuple(idx)][mask]
    print(f"rail banks reaching past the band: {mask.sum() * cell * cell / 1e6:.2f} km2, at the grade before the line's date")
    return mask


def closed_pits(z: np.ndarray, outlet: np.ndarray, stream: np.ndarray, cell: float) -> tuple[np.ndarray, np.ndarray]:
    """The cells of undated pits in the ground `z` (# heuristic; DESIGN.md 7.1 rule 3): closed hollows, from which no
    path runs down to an outlet (`outlet`, today's water; the grid's edge is one too), so that water poured in stays.
    A creek's channel always drains, so it is never one; a ravine closed by a culverted fill is told from a pit by its
    walls (TERRAIN_PIT_WALL_SHARE), its depth (TERRAIN_PIT_MIN_M, TERRAIN_PIT_DEEP_SHARE), and the streams (`stream`,
    cells within TERRAIN_PIT_STREAM_M of one). The ground is flooded in steps of TERRAIN_PIT_STEP_M: at each level the
    ground below it is split into connected parts (8-connected, so a diagonal channel drains), and a part that reaches
    no outlet is a hollow filled at least to that level. Returns the pits' cells and the level each cell's hollow
    spills at (z where there is none)."""
    from scipy import ndimage
    step = config.TERRAIN_PIT_STEP_M
    s8 = np.ones((3, 3), bool)
    out = outlet.copy()
    out[0, :] = out[-1, :] = out[:, 0] = out[:, -1] = True
    fill = np.full(z.shape, -np.inf, np.float32)
    for level in np.arange(np.floor(z.min()), np.ceil(z.max()) + step, step):
        below = z < level
        lab, n = ndimage.label(below, structure=s8)
        if not n:
            continue
        drains = np.zeros(n + 1, bool)
        drains[np.unique(lab[out & below])] = True
        drains[0] = True
        fill[~drains[lab]] = level
    level_ = np.maximum(fill, z)
    depth = level_ - z
    hollow = depth > step / 2
    lab, n = ndimage.label(hollow, structure=s8)
    if not n:
        return np.zeros(z.shape, bool), level_
    idx = np.arange(1, n + 1)
    gy, gx = np.gradient(z, cell)
    wall = ndimage.mean(np.hypot(gx, gy) >= WALL_MIN_GRADIENT, lab, idx)
    deep = ndimage.mean(depth >= config.TERRAIN_PIT_MIN_M, lab, idx)
    keep = ((ndimage.maximum(depth, lab, idx) >= config.TERRAIN_PIT_MIN_M) & (wall >= config.TERRAIN_PIT_WALL_SHARE)
            & (deep >= config.TERRAIN_PIT_DEEP_SHARE) & ~(ndimage.maximum(stream, lab, idx) > 0))
    return np.concatenate([[False], keep])[lab], level_


def feather(mask: np.ndarray, pre: np.ndarray, year: np.ndarray, h: np.ndarray, wn: np.ndarray, n: int) -> int:
    """Ease the edge of ground drawn at the grade (`mask`) into today's ground over `n` cells (# heuristic), so the
    edge is no 5 m step that the shading draws as a line: each ring of cells outside it, not yet changed and not
    water, takes the latest year next to it and its neighbours' change from today, scaled down ring by ring.
    Returns the cells changed."""
    from scipy import ndimage
    cur, total = mask.copy(), 0
    for k in range(1, n + 1):
        ring = ndimage.binary_dilation(cur, structure=np.ones((3, 3))) & ~cur & (year == 0) & ~wn
        if not ring.any():
            break
        num = ndimage.uniform_filter(np.where(cur, pre - h, 0).astype(np.float32), 3)
        den = ndimage.uniform_filter(cur.astype(np.float32), 3)
        yr = ndimage.grey_dilation(np.where(cur, year, 0), size=(3, 3))
        w = 1.0 - k / (n + 1)
        pre[ring] = h[ring] + w * num[ring] / np.maximum(den[ring], 1e-6)
        year[ring] = yr[ring]
        cur |= ring
        total += int(ring.sum())
    return total


def planar_residuals(q: np.ndarray) -> np.ndarray:
    """Each cell minus the planar prediction left + below - below-left (row 0 the south edge; the first row and
    column predict from their one neighbour, the first cell from 0). app/src/scene/terrain_data.ts undoes it."""
    p = np.zeros_like(q)
    p[1:, 1:] = q[1:, :-1] + q[:-1, 1:] - q[:-1, :-1]
    p[0, 1:] = q[0, :-1]
    p[1:, 0] = q[:-1, 0]
    return q - p


def encode(today: np.ndarray, pre: np.ndarray, year: np.ndarray) -> tuple[bytes, np.ndarray]:
    """The file's payload before deflate, and the G grid. Today's height in TERRAIN_STEP_M steps as planar residuals
    (int16), then G per cell (uint16): the year the ground took today's height, minus 1600, in the top 9 bits (0:
    always), and the ground before it as a change from today, in 0.5 m steps, in the low 7 bits."""
    q = np.round(today / config.TERRAIN_STEP_M).astype(np.int32)
    res = planar_residuals(q)
    if res.min() < -32768 or res.max() > 32767:
        raise ValueError(f"terrain: residuals {res.min()}..{res.max()} do not fit int16")
    delta = np.clip(np.round((pre - today) / 0.5), -63, 63).astype(np.int16)
    yi = np.where(year > 0, np.clip(np.round(year) - 1600, 1, 511), 0).astype(np.uint16)
    g = ((yi << 7) | (delta & 0x7F).astype(np.uint16)).astype(np.uint16)
    return res.astype("<i2").tobytes() + g.astype("<u2").tobytes(), g


def _water_now(m: dict) -> np.ndarray:
    """The cells under today's water, as `dates` takes them."""
    from rasterio import features
    from shapely.geometry import Polygon
    _, w = _layer("water")
    return features.rasterize(((Polygon(r), 1) for r, e in zip(_rings(w), w["end"]) if e >= 2100 and len(r) >= 3),
                              out_shape=(m["ny"], m["nx"]), transform=_transform(m), dtype="uint8").astype(bool)


def export() -> None:
    """terrain.json and terrain.bin (zlib-deflated `encode` payload) in data/scene; the app inflates it with the
    browser's DecompressionStream and rebuilds the RG16 grid (app/src/scene/terrain_data.ts)."""
    import zlib
    m = json.loads((OUT / "ground5.json").read_text())
    d = np.load(OUT / "terrain_dated.npz")
    today, pre, year = d["today"].copy(), d["pre"].copy(), d["year"].copy()
    # the portals' approach cuts (pipeline/portals.py), written by the profile step, which runs before this one
    pc = OUT / "portal_cuts.npz"
    if pc.exists() and pc.stat().st_mtime >= (OUT / "terrain_dated.npz").stat().st_mtime:
        from .portals import apply_cuts
        c = np.load(pc)
        apply_cuts(today, pre, year, (c["idx"], c["floor"].astype(np.float64), c["year"].astype(np.float64)))
    from .level_pads import bank_polygons, hold_banks, level_pads, level_steps, pad_polygons, step_polygons
    print(f"level pads: {level_pads(today, pre, year, m, pad_polygons())} cells raised under glass-roofed stairs")
    from .sunken_fields import outlines, sink
    print(f"sunken fields: {sink(today, pre, year, m, outlines())} cells made level inside the stadiums' bowls")
    print(f"step pads: {level_steps(today, pre, year, m, step_polygons())} cells lowered under steps the near models draw")
    print(f"bank pads: {hold_banks(today, pre, year, m, bank_polygons())} cells held at the river under a building's front")
    print(f"areas: {settle_areas(today, pre, year, m)} cells of works finished before the scene drawn as ground, not as cuts")
    from .level_pads import clear_roofs, drawn_lines, standing_buildings
    *b, roofs = standing_buildings()
    n_b, n_c = clear_roofs(today, pre, year, m, *b, drawn_lines(), _water_now(m), roofs)
    print(f"roofs: {n_c:,} cells under and beside {n_b:,} buildings held below their roofs")
    payload, _ = encode(today, pre, year)
    z = zlib.compress(payload, 6)
    (SCENE / "terrain.bin").write_bytes(z)
    sm = OUT / "made_ground_summary.json"
    meta = {**m, "file": "terrain.bin", "format": "planar-residuals-zlib", "step_m": config.TERRAIN_STEP_M,
            "made_ground": json.loads(sm.read_text()) if sm.exists() else None,
            "source": "USGS 3DEP bare earth (public domain), dated made ground by rule (docs/terrain.md)"}
    (SCENE / "terrain.json").write_text(json.dumps(meta))
    print(f"terrain: {m['nx']} x {m['ny']} cells of {m['cell_m']:g} m, {len(payload) / 1e6:.0f} MB deflated to {len(z) / 1e6:.1f} MB")


# --- rail made ground: stretches and their sourced dates (DESIGN.md 7.1 rule 4; data/manual/made_ground_dates.yaml) ---
DATES_FILE = MANUAL / "made_ground_dates.yaml"


def _ohm_rail():
    """OpenHistoricalMap's rail ways over the scene (the source of the scene's rail layer), with their way ids, cached
    in data/raw/terrain_3dep/ohm_transport.parquet; start as pipeline/network.py export_rail sets it."""
    import geopandas as gpd
    import pandas as pd
    from shapely.geometry import box
    from .geom import to_scene_xy
    cache = OUT / "ohm_transport.parquet"
    if cache.exists():
        ohm = gpd.read_parquet(cache)
    else:
        from .network import fetch_ohm_transport
        ohm = fetch_ohm_transport(z=13)
        ohm.to_parquet(cache)
    rail = ohm[ohm["type"].isin({"rail", "light_rail", "subway", "tram"})].copy()
    rail = rail[rail.geometry.intersects(box(*config.SCENE_BBOX))].reset_index(drop=True)
    rail["dated"] = pd.to_numeric(rail["start"], errors="coerce").notna()
    rail["start"] = pd.to_numeric(rail["start"], errors="coerce").fillna(1850.0)
    return rail, to_scene_xy(rail.geometry)


def rail_stretches(made: np.ndarray, m: dict) -> tuple[np.ndarray, list[dict], object]:
    """Connected stretches of rail made ground (8-connected), each with its OHM way ids and centre. Ownership of a cell
    follows `dates`: the earliest feature over it wins, expressways and ramps included (they own no stretch)."""
    from rasterio import features
    from scipy import ndimage
    from shapely.geometry import LineString
    from .binio import scene_to_lonlat
    rail, xy = _ohm_rail()
    shape, tr, cell = (m["ny"], m["nx"]), _transform(m), m["cell_m"]
    _, rd = _layer("roads")
    shapes = []   # (geometry, year, owner): roads 0, rail its row + 1
    for r, c, s in zip(_rings(rd), rd["cls"], rd["start"]):
        if c in (1, 6) and len(r) >= 2:
            shapes.append((LineString(r).buffer(CORRIDOR_HALF_M["expressway" if c == 1 else "ramp"]), float(s), 0))
    for i, (g, s) in enumerate(zip(xy.values, rail["start"].values)):
        if g is not None and not g.is_empty:
            shapes.append((g.buffer(CORRIDOR_HALF_M["rail"]), float(s), i + 1))
    shapes.sort(key=lambda t: -t[1])
    owner = features.rasterize(((g, o) for g, _, o in shapes), out_shape=shape, transform=tr, dtype="int32")
    lab, n = ndimage.label(made & (owner > 0), structure=np.ones((3, 3)))
    out = []
    for j, sl in enumerate(ndimage.find_objects(lab), start=1):
        k = lab[sl] == j
        rr, cc = np.nonzero(k)
        xs = m["x0"] + (cc + sl[1].start + 0.5) * cell
        ys = m["y0"] + (rr + sl[0].start + 0.5) * cell
        lon, lat = scene_to_lonlat(xs, ys)
        rows = np.unique(owner[sl][k]) - 1
        out.append({"label": j, "slice": sl, "rows": rows, "cells": int(k.sum()),
                    "ids": {int(x) for x in rail["osm_id"].values[rows] if x == x},
                    "lon": float(lon.mean()), "lat": float(lat.mean()), "xs": xs, "ys": ys})
    return lab, out, rail


def load_made_ground_dates() -> list[dict]:
    if not DATES_FILE.exists():
        return []
    import yaml
    return (yaml.safe_load(DATES_FILE.read_text(encoding="utf-8")) or {}).get("entries") or []


def match_entry(st: dict, entries: list[dict]) -> list[dict]:
    """The entries a stretch takes: its centre in a `where` bbox whose ohm_ids share an id with the stretch's.
    needs_check entries are skipped (a rail cut with no entry)."""
    hits = []
    for e in entries:
        if e.get("status") == "needs_check":
            continue
        for w in e.get("where") or []:
            b = w.get("bbox") or [0, 0, 0, 0]
            if b[0] <= st["lon"] <= b[2] and b[1] <= st["lat"] <= b[3] and st["ids"] & {int(x) for x in w.get("ohm_ids") or []}:
                hits.append(e)
                break
    return hits


def apply_made_ground_dates(made: np.ndarray, year: np.ndarray, m: dict) -> dict:
    """Rail made ground takes its sourced date where an entry matches; the rest keeps the line's date at confidence 0.
    Returns the summary the validator reads (terrain.json `made_ground`)."""
    entries = load_made_ground_dates()
    lab, sts, _ = rail_stretches(made, m)
    a = m["cell_m"] ** 2
    used, ambiguous = set(), []
    m2 = {"sourced": 0.0, "unsourced": 0.0}
    n_uns = 0
    for st in sts:
        hits = match_entry(st, entries)
        if len(hits) > 1:
            ambiguous.append(f"{st['lon']:.5f},{st['lat']:.5f}: {', '.join(h['id'] for h in hits)}")
        e = hits[0] if hits else None
        if e is not None and int(e.get("confidence", 0)) >= 1:
            k = lab[st["slice"]] == st["label"]
            year[st["slice"]][k] = float(e["start_year"])
            used.add(e["id"])
            m2["sourced"] += st["cells"] * a
        else:
            if e is not None:
                used.add(e["id"])
            m2["unsourced"] += st["cells"] * a
            n_uns += 1
    unmatched = [e["id"] for e in entries if e.get("status") != "needs_check" and e["id"] not in used]
    print(f"rail made ground: {m2['sourced'] / 1e6:.2f} km2 dated by {len(used)} entries of {DATES_FILE.name}, "
          f"{m2['unsourced'] / 1e6:.2f} km2 in {n_uns} stretches on the line's date (confidence 0)")
    return {"rail_sourced_m2": round(m2["sourced"]), "rail_unsourced_m2": round(m2["unsourced"]),
            "rail_unsourced_stretches": n_uns, "entries_used": sorted(used), "entries_unmatched": unmatched,
            "ambiguous": ambiguous}


def apply_area_dates(today: np.ndarray, pre: np.ndarray, year: np.ndarray, wn: np.ndarray, m: dict) -> dict:
    """Area entries of the dates file (a `where` item with a `polygon`: made ground of no line, such as a hilltop's
    works): every land cell inside takes the entry's start_year, and before it today's ground smoothed over
    TERRAIN_AREA_SMOOTH_M (# heuristic). A later entry overrides an earlier one where they overlap."""
    from rasterio import features
    from scipy import ndimage
    from shapely.geometry import Polygon
    from .binio import lonlat_to_scene
    shape, tr, cell = (m["ny"], m["nx"]), _transform(m), m["cell_m"]
    used, area = [], 0.0
    for e in load_made_ground_dates():
        polys = [w["polygon"] for w in e.get("where") or [] if w.get("polygon")]
        if not polys or e.get("status") == "needs_check" or int(e.get("confidence", 0)) < 1:
            continue
        geoms = []
        for ring in polys:
            x, y = lonlat_to_scene(np.array([p[0] for p in ring], float), np.array([p[1] for p in ring], float))
            geoms.append(Polygon(np.column_stack([x, y])))
        inside = features.rasterize(((g, 1) for g in geoms), out_shape=shape, transform=tr, dtype="uint8").astype(bool) & ~wn
        if not inside.any():
            continue
        rr, cc = np.nonzero(inside)
        pad = int(4 * config.TERRAIN_AREA_SMOOTH_M / cell) + 1
        sl = (slice(max(rr.min() - pad, 0), rr.max() + pad + 1), slice(max(cc.min() - pad, 0), cc.max() + pad + 1))
        smooth = ndimage.gaussian_filter(today[sl], config.TERRAIN_AREA_SMOOTH_M / cell)
        k = inside[sl]
        pre[sl][k] = smooth[k]
        year[sl][k] = float(e["start_year"])
        used.append(e["id"])
        area += k.sum() * cell * cell
    print(f"area entries: {', '.join(used) or 'none'} ({area / 1e6:.2f} km2)")
    return {"area_entries_used": used, "area_m2": round(area)}


def settle_areas(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict) -> int:
    """The cells an area entry dates, where its work was finished before the scene's first year, take no earlier ground
    in the written file: the app fades a park and the town ground out where the ground has gone down since (an open cut,
    docs/terrain.md), and a hilltop's terraces are no cut. Returns how many cells changed."""
    from rasterio import features
    from shapely.geometry import Polygon
    from .binio import lonlat_to_scene
    n = 0
    for e in load_made_ground_dates():
        rings = [w["polygon"] for w in e.get("where") or [] if w.get("polygon")]
        if not rings or float(e.get("start_year") or 9999) > config.YEAR_MAX:
            continue
        geoms = [Polygon(np.column_stack(lonlat_to_scene(np.array([p[0] for p in r], float), np.array([p[1] for p in r], float)))) for r in rings]
        inside = features.rasterize(((g, 1) for g in geoms), out_shape=today.shape, transform=_transform(m), dtype="uint8").astype(bool)
        k = inside & (year == np.float32(e["start_year"]))   # a rail cut or a portal inside keeps its own year
        pre[k], year[k] = today[k], 0.0
        n += int(k.sum())
    return n


def check(err, warn) -> None:
    """Validator: the dates file's schema (errors), and the terrain's made-ground summary (warnings)."""
    import re
    entries = load_made_ground_dates()
    seen = set()
    for i, e in enumerate(entries):
        eid = e.get("id") or f"#{i}"
        where = f"made_ground_dates.yaml {eid}"
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", str(e.get("id", ""))):
            err(f"{where}: id must be kebab-case")
        if eid in seen:
            err(f"{where}: duplicate id")
        seen.add(eid)
        for f in ("name", "where", "kind", "start_year", "confidence", "status"):
            if e.get(f) in (None, "", []):
                err(f"{where}: missing {f}")
        if e.get("kind") not in (None, "cut", "fill", "both"):
            err(f"{where}: kind must be cut, fill, or both")
        if e.get("structure") not in (None, "steel"):
            err(f"{where}: structure must be steel, or left out")
        if e.get("status") not in (None, "verified", "needs_url", "needs_check"):
            err(f"{where}: status must be verified, needs_url, or needs_check")
        try:
            if not 1600 <= float(e.get("start_year", 0)) <= 2100:
                err(f"{where}: start_year out of range")
        except (TypeError, ValueError):
            err(f"{where}: start_year is not a number")
        if e.get("confidence") not in (None, 0, 1, 2):
            err(f"{where}: confidence must be 0, 1, or 2")
        for w in e.get("where") or []:
            if "polygon" in w:   # an area entry: made ground of no line
                pg = w.get("polygon")
                if not (isinstance(pg, list) and len(pg) >= 3 and all(isinstance(p, list) and len(p) == 2 for p in pg)):
                    err(f"{where}: polygon must be a list of at least three [lon, lat]")
                continue
            b = w.get("bbox")
            if not (isinstance(b, list) and len(b) == 4 and b[0] < b[2] and b[1] < b[3]):
                err(f"{where}: bbox must be [west, south, east, north]")
            if not w.get("ohm_ids"):
                err(f"{where}: a where item needs ohm_ids, or a polygon")
        src = e.get("sources") or []
        if e.get("status") == "needs_check":
            if e.get("confidence") not in (None, 0):
                err(f"{where}: a needs_check entry has confidence 0")
        else:
            if not src or any(not s.get("cite") or not s.get("says") for s in src):
                err(f"{where}: needs sources, each with cite and says")
            if e.get("status") == "verified" and not any("http" in str(s.get("cite", "")) for s in src):
                warn(f"{where}: verified with no URL among its sources")
    check_raised(err, warn)
    for r in joint_steps():
        warn(f"roads {r['a']} and {r['b']} meet {r['dz']} m apart in height at {r['at']} ({r['za']} m and {r['zb']} m in "
             f"2026): a stepped deck (terrain.joint_steps)")
    if AT_GRADE_FILE.exists():
        import yaml
        ids = set()
        for f in ("osm_structures.json", "osm_street_bridges.json", "osm_street_tunnels.json"):
            if (RAW / f).exists():
                ids |= {e.get("id") for e in json.loads((RAW / f).read_text()).get("elements", [])}
        for i, e in enumerate((yaml.safe_load(AT_GRADE_FILE.read_text(encoding="utf-8")) or {}).get("entries") or []):
            for f in ("osm_id", "name", "basis"):
                if e.get(f) in (None, ""):
                    err(f"osm_structures_at_grade.yaml #{i}: missing {f}")
            if ids and e.get("osm_id") not in ids:
                warn(f"osm_structures_at_grade.yaml {e.get('osm_id')}: no such way in the OSM structures fetched")
    tj = SCENE / "terrain.json"
    if not tj.exists():
        return
    mg = json.loads(tj.read_text()).get("made_ground")
    if not mg:
        return
    if mg.get("rail_unsourced_m2"):
        warn(f"terrain: {mg['rail_unsourced_m2'] / 1e6:.2f} km2 of rail made ground in {mg['rail_unsourced_stretches']} "
             "stretches takes its line's opening year, confidence 0 (no sourced entry in made_ground_dates.yaml; "
             "docs/terrain_cuts_to_date.md)")
    if mg.get("undated_flat_m2"):
        warn(f"terrain: {mg['undated_flat_m2'] / 1e6:.2f} km2 of undated made ground (raised banks outside the dated corridors, "
             f"with their edges) is drawn at the surrounding grade before {mg.get('undated_before')}, confidence 0 "
             "(DESIGN.md 7.1 rule 3)")
    if mg.get("undated_pits_m2"):
        warn(f"terrain: {mg['undated_pits_m2'] / 1e6:.2f} km2 of undated pits (quarries, dry docks, dug basins: closed hollows "
             f"in the earliest ground, with their edges) is drawn filled to the surrounding grade before "
             f"{mg.get('undated_before')}, confidence 0 (DESIGN.md 7.1 rule 3)")
    area_ids = {e["id"] for e in entries if any("polygon" in w for w in e.get("where") or [])}
    for eid in sorted(area_ids - set(mg.get("area_entries_used") or [])):
        if next(e for e in entries if e["id"] == eid).get("status") != "needs_check":
            warn(f"terrain: made_ground_dates.yaml {eid} (an area) covers no land cell or has confidence 0")
    for eid in mg.get("entries_unmatched") or []:
        if eid in area_ids:
            continue
        warn(f"terrain: made_ground_dates.yaml {eid} matches no stretch of rail made ground (check its bbox and ohm_ids)")
    for a in mg.get("ambiguous") or []:
        warn(f"terrain: a stretch matches more than one made_ground_dates.yaml entry (the first is used): {a}")


def joint_steps(year: float = 2026.0, min_dz: float | None = None) -> list[dict]:
    """Road lines that meet end to end (within JOINT_NEAR_M, turning less than JOINT_TURN_DEG) where the heights drawn
    in `year` differ by more than `min_dz` (config.TERRAIN_JOINT_STEP_M) and one side stands off the ground: a deck
    that steps where the centerline splits it. Heights at 1x: the profile (a tunnel as the ground), else the ground.
    Each row: the two roads indices, their heights there, the step, and where (lat, lon)."""
    from .binio import read_layer, scene_to_lonlat
    min_dz = config.TERRAIN_JOINT_STEP_M if min_dz is None else min_dz
    if not ((SCENE / "roads.json").exists() and (SCENE / "terrain_profiles.json").exists()
            and (OUT / "terrain_dated.npz").exists()):
        return []
    m = json.loads((OUT / "ground5.json").read_text())
    today = np.load(OUT / "terrain_dated.npz")["today"]
    _, R = read_layer(SCENE, "roads")
    _, P = read_layer(SCENE, "terrain_profiles")
    si, pos = R["startIndices"], R["positions"].reshape(-1, 2)
    psi, ppos, tgz = P["startIndices"], P["positions"].reshape(-1, 2), P["tgz"]
    prof = {}
    for k in np.nonzero((P["which"] == 0) & (P["from"] <= year) & (P["until"] > year))[0]:
        prof[int(P["src"][k])] = int(k)
    ends = []   # (road, x, y, ux, uy, z, over ground)
    for i in np.nonzero((R["start"] <= year) & (R["end"] > year))[0]:
        i = int(i)
        if i in prof:
            k = prof[i]
            q = ppos[psi[k]:psi[k + 1]].astype(np.float64); z = tgz[psi[k]:psi[k + 1]].astype(np.float64)
        else:
            q = pos[si[i]:si[i + 1]].astype(np.float64); z = None
        if len(q) < 2:
            continue
        for e, f in ((0, 1), (-1, -2)):
            g = float(ground_bilinear(today, m, q[[e], 0], q[[e], 1])[0])
            ze = g if z is None or z[e] < -9000 else max(float(z[e]), g)
            u = q[e] - q[f]
            u = u / max(float(np.hypot(*u)), 1e-9)
            ends.append((i, q[e, 0], q[e, 1], u[0], u[1], ze, ze - g))
    if not ends:
        return []
    E = np.array([e[1:] for e in ends])
    from scipy.spatial import cKDTree
    cos = math.cos(math.radians(JOINT_TURN_DEG))
    out = []
    for a, b in cKDTree(E[:, :2]).query_pairs(JOINT_NEAR_M):
        if ends[a][0] == ends[b][0]:
            continue
        if -float(E[a, 2] * E[b, 2] + E[a, 3] * E[b, 3]) < cos:   # end directions point outward: a joint runs on
            continue
        dz = abs(E[a, 4] - E[b, 4])
        if dz > min_dz and max(E[a, 5], E[b, 5]) > 0.5:
            lo, la = scene_to_lonlat(E[[a], 0], E[[a], 1])
            out.append({"a": ends[a][0], "b": ends[b][0], "za": round(float(E[a, 4]), 1), "zb": round(float(E[b, 4]), 1),
                        "dz": round(float(dz), 1), "at": f"{la[0]:.5f},{lo[0]:.5f}"})
    return sorted(out, key=lambda r: -r["dz"])


JOINT_NEAR_M = 1.5     # road ends this near are one joint
JOINT_TURN_DEG = 35.0  # ... when the line turns less than this there


def check_raised(err, warn) -> None:
    """data/manual/raised_rail_dates.yaml's schema (errors), and its entries that the profile step found no run for."""
    import re
    seen = set()
    for i, e in enumerate(load_raised_dates()):
        eid = e.get("id") or f"#{i}"
        where = f"raised_rail_dates.yaml {eid}"
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", str(e.get("id", ""))):
            err(f"{where}: id must be kebab-case")
        if eid in seen:
            err(f"{where}: duplicate id")
        seen.add(eid)
        for f in ("name", "where", "start_year", "before", "status"):
            if e.get(f) in (None, "", []):
                err(f"{where}: missing {f}")
        if e.get("before") not in (None, "at_grade", "lower", "none", "unknown"):
            err(f"{where}: before must be at_grade, lower, none, or unknown")
        if e.get("status") not in (None, "verified", "needs_url", "needs_check"):
            err(f"{where}: status must be verified, needs_url, or needs_check")
        try:
            if not 1600 <= float(e.get("start_year", 0)) <= 2100:
                err(f"{where}: start_year out of range")
        except (TypeError, ValueError):
            err(f"{where}: start_year is not a number")
        for w in e.get("where") or []:
            bb = w.get("bbox")
            if not (isinstance(bb, list) and len(bb) == 4 and bb[0] < bb[2] and bb[1] < bb[3]):
                err(f"{where}: bbox must be [west, south, east, north]")
        src = e.get("sources") or []
        if e.get("status") == "needs_check":
            if e.get("confidence") not in (None, 0):
                err(f"{where}: a needs_check entry has confidence 0")
        elif not src or any(not q.get("cite") or not q.get("says") for q in src):
            err(f"{where}: needs sources, each with cite and says")
    pj = SCENE / "terrain_profiles.json"
    if pj.exists():
        for eid in json.loads(pj.read_text()).get("meta", {}).get("raised_unmatched") or []:
            warn(f"terrain: raised_rail_dates.yaml {eid} matches no raised run of a rail profile (check its bbox)")


def cuts() -> None:
    """The rail made ground the `dates` step finds, stretch by stretch, for the made-ground dates research
    (data/manual/made_ground_dates.yaml): docs/terrain_cuts_to_date.md, and the whole list in
    data/raw/terrain_3dep/rail_cuts.csv."""
    import geopandas as gpd
    import pandas as pd
    from shapely.geometry import Point
    from .geom import to_scene_xy

    m = json.loads((OUT / "ground5.json").read_text())
    d = np.load(OUT / "terrain_dated.npz")
    made, pre, today = d["made"], d["pre"], d["today"]
    cell = m["cell_m"]
    lab, sts, rail = rail_stretches(made, m)
    entries = load_made_ground_dates()
    dz = pre - today   # > 0: today's ground is below the grade before (a cut)
    name_of = np.array([x if isinstance(x, str) and x.strip() else "(unnamed)" for x in rail["name"].values])
    # where each stretch is, in words: the nearest street names and the planning district (OHM names few lines)
    st_ = gpd.read_file(RAW / "streets.geojson", columns=["stname", "geometry"])
    st_ = st_[st_["stname"].notna()].reset_index(drop=True)
    st_xy = to_scene_xy(st_.geometry)
    st_idx = gpd.GeoSeries(st_xy.values).sindex
    pd_ = gpd.read_file(RAW / "planning_districts.geojson").to_crs(config.CRS_OUT)
    out = []
    for st in sts:
        k = lab[st["slice"]] == st["label"]
        dzk = dz[st["slice"]][k]
        sub = rail.iloc[st["rows"]]
        names, cnt = np.unique(name_of[st["rows"]], return_counts=True)
        xs, ys = st["xs"], st["ys"]
        cx, cy = float(xs.mean()), float(ys.mean())
        near = st_idx.query(Point(cx, cy).buffer(150.0))
        dist = sorted((st_xy.values[q].distance(Point(cx, cy)), st_["stname"].values[q]) for q in near)
        streets = list(dict.fromkeys(n_ for _, n_ in dist))[:3]
        dist_ = pd_[pd_.contains(Point(st["lon"], st["lat"]))]["dist_name"]
        hits = match_entry(st, entries)
        out.append({"name": names[np.argmax(cnt)], "near": ", ".join(s_.title() for s_ in streets),
                    "district": dist_.iloc[0] if len(dist_) else "(outside the city or on its edge)",
                    "osm_ids": ",".join(str(x) for x in sorted(st["ids"])),
                    "types": ",".join(sorted(set(sub["type"]))), "start": int(sub["start"].min()),
                    "dated": bool(sub["dated"].all()), "entry": hits[0]["id"] if hits else "",
                    "area_m2": int(st["cells"] * cell * cell),
                    "cut_m2": int((dzk > 0).sum() * cell * cell), "fill_m2": int((dzk < 0).sum() * cell * cell),
                    "depth_m": round(float(np.abs(dzk).max()), 1),
                    "lon": round(st["lon"], 5), "lat": round(st["lat"], 5),
                    "length_m": int(max(xs.max() - xs.min(), ys.max() - ys.min()))})
    t = pd.DataFrame(out).sort_values("area_m2", ascending=False).reset_index(drop=True)
    t.insert(0, "id", [f"rc{i + 1:03d}" for i in range(len(t))])
    t.to_csv(OUT / "rail_cuts.csv", index=False)
    big = t[t["area_m2"] >= config.TERRAIN_CUTS_LIST_MIN_M2]
    lines = [
        "# Rail made ground to date",
        "",
        "Generated by `uv run python -m pipeline.terrain cuts` (do not edit by hand). The list of rail cuts and",
        "embankments that the terrain's `dates` step finds (docs/terrain.md, \"Dates\"), one row per connected stretch, for",
        "the research that writes `data/manual/made_ground_dates.yaml`. Each stretch is drawn at the surrounding grade",
        "before `start`, which today is the rail line's opening year from OpenHistoricalMap (1850 where OHM has no date:",
        "`dated` false). A cut dug or widened later than the line opened (the City Branch, the Reading's Ninth Street",
        "work) needs its own sourced year.",
        "",
        "Columns: `id` is stable only for one run of `cuts`; key the YAML on the OpenHistoricalMap way ids (`OHM ids`, the tiles' `osm_id` field) and the location. `area m2` is the",
        "made ground (cut plus fill), `depth m` the largest difference from the surrounding grade, `length m` the longest",
        "side of the stretch's bounding box, `lon`/`lat` its centre, `entry` the made_ground_dates.yaml entry it takes",
        "(none: the line's date, confidence 0). Rows by area, largest first.",
        "",
        f"{len(big)} stretches of at least {config.TERRAIN_CUTS_LIST_MIN_M2:,} m2 ({int(big['area_m2'].sum()) / 1e6:.2f} km2); "
        f"{len(t) - len(big)} smaller ones ({int(t['area_m2'].sum() - big['area_m2'].sum()) / 1e6:.2f} km2) are in "
        "`data/raw/terrain_3dep/rail_cuts.csv` only. Of the listed area, "
        f"{int(big.loc[~big['district'].str.startswith('('), 'area_m2'].sum()) / 1e6:.2f} km2 is inside the city "
        "(a planning district is named); the rest is in the suburbs and New Jersey that the scene also covers.",
        "",
        "| id | line (OHM name) | near (streets within 150 m) | planning district | type | start | dated | entry | area m2 | cut m2 | fill m2 | depth m | length m | lon, lat | OHM ids |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in big.itertuples():
        lines.append(f"| {r.id} | {r.name} | {r.near} | {r.district} | {r.types} | {r.start} | {'yes' if r.dated else 'no'} | {r.entry} | {r.area_m2:,} | "
                     f"{r.cut_m2:,} | {r.fill_m2:,} | {r.depth_m} | {r.length_m:,} | {r.lon}, {r.lat} | {r.osm_ids} |")
    (DOCS / "terrain_cuts_to_date.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"{len(t)} stretches, {len(big)} listed; {int(t['area_m2'].sum()) / 1e6:.2f} km2 of rail made ground")




# --- profiles: expressways, ramps, and rail on their own grade (docs/terrain.md, "Profiles") --------------------------
TUNNEL_CODE_OFFSET = 20000.0   # a tunnel vertex's z is stored as z - this (the app hides it under the ground)


def ground_bilinear(today: np.ndarray, m: dict, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Today's ground at scene points, bilinear between cell centres: the twin of `groundAt` in the app."""
    gx = (x - m["x0"]) / m["cell_m"] - 0.5
    gy = (y - m["y0"]) / m["cell_m"] - 0.5
    cx = np.clip(np.floor(gx).astype(int), 0, m["nx"] - 2)
    cy = np.clip(np.floor(gy).astype(int), 0, m["ny"] - 2)
    fx = np.clip(gx - cx, 0, 1)
    fy = np.clip(gy - cy, 0, 1)
    a = today[cy, cx] * (1 - fx) + today[cy, cx + 1] * fx
    b = today[cy + 1, cx] * (1 - fx) + today[cy + 1, cx + 1] * fx
    return a * (1 - fy) + b * fy


def dip_rule(s: np.ndarray, h: np.ndarray, cut: bool = True, span_m: float | None = None,
             sep_m: float | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Where OSM is silent: dips under the line narrower than TERRAIN_BRIDGE_MAX_M (or `span_m`) are spanned (bridges:
    the bare earth leaves out decks), and rises over it narrower than TERRAIN_TUNNEL_MAX_M are cut through (tunnels and
    caps: the bare earth keeps their cover), each by a straight line between the ends, where the ground on both sides
    stands TERRAIN_SEPARATION_MIN_M (or `sep_m`) over it; `cut=False` only spans the dips. Returns z and the
    cut-through flag."""
    z = h.astype(np.float64).copy()
    n = len(z)
    under = np.zeros(n, bool)
    sep = config.TERRAIN_SEPARATION_MIN_M if sep_m is None else sep_m
    for sign, span in ((1.0, span_m or config.TERRAIN_BRIDGE_MAX_M), (-1.0, config.TERRAIN_TUNNEL_MAX_M))[:2 if cut else 1]:
        g = z * sign
        lo = np.searchsorted(s, s - span / 2, side="left")
        hi = np.searchsorted(s, s + span / 2, side="right") - 1
        flag = np.zeros(n, bool)
        for v in range(n):
            if lo[v] < v and hi[v] > v:
                if min(g[lo[v]:v].max(), g[v + 1:hi[v] + 1].max()) - g[v] > sep:
                    flag[v] = True
        v = 0
        while v < n:
            if not flag[v]:
                v += 1
                continue
            w = v
            while w + 1 < n and flag[w + 1]:
                w += 1
            lft, rgt = v - 1, w + 1
            if lft >= 0 and rgt < n and s[rgt] - s[lft] <= span:
                k = np.arange(v, w + 1)
                z[k] = z[lft] + (z[rgt] - z[lft]) * (s[k] - s[lft]) / (s[rgt] - s[lft])
                if sign < 0:
                    under[k] = True
            v = w + 1
    return z, under


def bank_rims(s: np.ndarray, h: np.ndarray, v0: int, v1: int) -> tuple[int, int]:
    """The tops of the banks either side of the samples v0..v1 (a bridge, or a dip under one): from each end, outward
    while the ground keeps rising more steeply than TERRAIN_BANK_RIM_GRADE, for at most TERRAIN_BANK_RIM_MAX_M. A street
    or a track does not climb that steeply, so ground that does is a valley's side under the deck, which the bare earth
    shows because it leaves the deck out (OSM often tags only the main spans). Returns the two rims' indices (v0 and v1
    where the ground beside them does not rise so)."""
    g, far = config.TERRAIN_BANK_RIM_GRADE, config.TERRAIN_BANK_RIM_MAX_M
    a = v0
    while a > 0 and s[v0] - s[a - 1] <= far and h[a - 1] - h[a] >= g * max(s[a] - s[a - 1], 1e-6):
        a -= 1
    b = v1
    while b < len(h) - 1 and s[b + 1] - s[v1] <= far and h[b + 1] - h[b] >= g * max(s[b + 1] - s[b], 1e-6):
        b += 1
    return a, b


def span_banks(s: np.ndarray, h: np.ndarray, runs: list[tuple[int, int]]) -> np.ndarray:
    """Each run of samples (an OSM bridge on the line) carried out to the tops of its banks (bank_rims): straight between
    the ground at the two rims, never under the ground. A run whose rims are its own ends, or a span no higher than the
    ground by TERRAIN_SEPARATION_MIN_M, is left as it is; a run that reaches the path's first or last sample is spanned
    between its ends all the same, as the rims cannot be searched past them (a Delaware Expressway deck over a dip,
    near -75.071, 40.008, whose path ends on it). Returns z (the ground where nothing is spanned)."""
    z = h.astype(np.float64).copy()
    for v0, v1 in runs:
        a, b = bank_rims(s, h, v0, v1)
        own = (a, b) == (v0, v1) and v0 > 0 and v1 < len(h) - 1
        if own or b - a < 2 or s[b] <= s[a]:
            continue
        k = np.arange(a + 1, b)
        chord = h[a] + (h[b] - h[a]) * (s[k] - s[a]) / (s[b] - s[a])
        if (chord - h[k]).max() > config.TERRAIN_SEPARATION_MIN_M:
            z[k] = np.maximum(z[k], chord)
    return z


def pit_cells(pit: np.ndarray, water: np.ndarray, year: np.ndarray, und: np.ndarray, pre: np.ndarray,
              h: np.ndarray) -> np.ndarray:
    """The cells the pit rule draws: the pits found (closed_pits) with two cells round them, not water, and not dated
    by an earlier rule, except a cell that rule left at today's height (a corridor's bed laid through the pit) and a
    quarry's bench or spoil heap that the undated-bank rule (`und`) took for a raised bank: those take this rule."""
    from scipy import ndimage
    return ndimage.binary_dilation(pit, iterations=2) & ~water & ((year == 0) | und | (np.abs(pre - h) < 0.25))


def bank_foot(h: np.ndarray, step_m: float, grade: float) -> float:
    """The height of the foot of a bank: from the first of `h` (the ground every `step_m`, outward from a tunnel's end)
    down while it falls more steeply than `grade`."""
    k = 0
    while k + 1 < len(h) and h[k] - h[k + 1] > grade * step_m:
        k += 1
    return float(h[k])


def street_tunnel_runs(tunnel: np.ndarray, chain: np.ndarray) -> np.ndarray:
    """A city street in its own OSM tunnel stays in it from the first sample drawn under the ground to the last
    (`chain`: each sample's street tunnel chain, -1 for none). The cover over the floor can thin along the way, where
    the bare earth leaves out a structure over the tunnel (the Art Museum's terrace over the Spring Garden Tunnel);
    drawn in the open there, the street would lie across the ground. Only the stretch from each mouth to the first
    covered sample is in the open. Returns a new flag array."""
    out = tunnel.copy()
    for k in np.unique(chain[chain >= 0]):
        on = np.flatnonzero((chain == k) & tunnel)
        if len(on) >= 2:
            span = np.arange(on[0], on[-1] + 1)
            out[span[chain[span] == k]] = True
    return out


def surveyed_deck(xs: np.ndarray, ys: np.ndarray, ss: np.ndarray, h: np.ndarray, pts) -> np.ndarray:
    """A rail viaduct's deck (the rail layer's elev 3): straight between the surveyed heights `pts` (x, y, z), each at
    the path's sample nearest it, never under the ground `h`, and on the ground outside the first and last of them."""
    q = np.asarray(pts, np.float64)
    s = ss[np.argmin(np.hypot(xs[:, None] - q[None, :, 0], ys[:, None] - q[None, :, 1]), axis=0)]
    o = np.argsort(s)
    z = np.interp(ss, s[o], q[o, 2], left=-np.inf, right=-np.inf)
    return np.maximum(z, h)


def base_over_decks(res: list[dict], lines: set[int]) -> int:
    """Where a surveyed viaduct (`lines`, rail indices) crosses over another profiled line, its carrier is at least that
    line's: the carrier scales with the ground's exaggeration, so a viaduct based on the rail yard under a street's
    bridge would be drawn down onto the bridge (the High Line over Spring Garden Street). The rise eases off along the
    viaduct at VIADUCT_BASE_GRADE. Changes `zc` only, never over the deck; returns the crossings raised."""
    import shapely
    n = 0
    path = lambda r: shapely.LineString(np.c_[r["xs"], r["ys"]])   # noqa: E731
    for u in res:
        if u["which"] != 1 or u["i"] not in lines:
            continue
        pu, su = path(u), np.r_[0.0, np.cumsum(np.hypot(np.diff(u["xs"]), np.diff(u["ys"])))]
        zc = u["zc"].copy()
        for q in res:
            if q is u or q["which"] == 2 or len(q["xs"]) < 2:
                continue
            pq = path(q)
            if not pu.intersects(pq):
                continue
            sq = np.r_[0.0, np.cumsum(np.hypot(np.diff(q["xs"]), np.diff(q["ys"])))]
            for pt in shapely.get_parts(pu.intersection(pq)):
                a, b = pu.project(pt.centroid), pq.project(pt.centroid)
                if np.interp(b, sq, q["z"]) >= np.interp(a, su, u["z"]):
                    continue   # the viaduct passes under
                base = np.interp(b, sq, q["zc"])
                if base > np.interp(a, su, zc) + 0.05:
                    zc = np.maximum(zc, base - np.abs(su - a) * config.VIADUCT_BASE_GRADE)
                    n += 1
        u["zc"] = np.minimum(zc, np.maximum(u["z"], u["zc"]))
    return n


def split_runs(c: np.ndarray, ch: np.ndarray, tt: np.ndarray, lengths: dict, far: float,
               rail: bool = False) -> list[tuple[int, int]]:
    """The runs of samples matched to one OSM structure (c > 0, one chain `ch`) where the line and the structure part
    ways (# heuristic; TERRAIN_MATCH_SPLIT_M): at one end of the run the line goes on with no structure under it (the
    next samples, up to three, are c 0) while the structure goes on more than `far` past that point (`tt`, the sample's
    distance along the chain; `lengths`, each chain's length), and at the run's other end the structure itself ends
    (within END_M of its end: its abutment beside the line), or, for a railroad (`rail`), there too the line goes on, or
    ends, with none under it (an interchange's ramp on a bridge often loses its match at both ends). A line on a bridge leaves it at an abutment or onto the next structure; a line that only runs beside a branch's
    bridge (a track beside the Airport Line's, from where the bridge starts; the railroad under the High Line, beside
    it for 440 m) parts from it mid-way. Returns the runs as (first, last) sample."""
    END_M = 15.0

    def bare(a: int, b: int) -> bool:
        return not (c[max(a, 0):min(b, n)] != 0).any()

    n, out, v = len(c), [], 0
    while v < n:
        w = v
        while w + 1 < n and c[w + 1] == c[v] and ch[w + 1] == ch[v]:
            w += 1
        if c[v] > 0:
            L = lengths[int(ch[v])]
            # (the end where they part, the samples after it, the run's other end)
            for k, a, b, o, oa, ob in ((w, w + 1, min(n, w + 4), v, v - 3, v), (v, max(0, v - 3), v, w, w + 1, w + 4)):
                if not (0 <= a < n) or b <= a or not bare(a, b):
                    continue
                if min(tt[k], L - tt[k]) > far and (min(tt[o], L - tt[o]) <= END_M or (rail and bare(oa, ob))):
                    out.append((v, w))
                    break
        v = w + 1
    return out


def deck_clean(dk: np.ndarray, s: np.ndarray | None = None) -> np.ndarray:
    """A street's measured deck heights (NaN where there are no deck points) with each sample whose deck is
    TERRAIN_DECK_OUTLIER_M off the median of its neighbours' (two each side) dropped. With the samples' distances `s`,
    also a structure over the street: # heuristic. A run of deck heights that jumps TERRAIN_DECK_OVER_M or more over the
    measured deck before it and drops as far to the deck after it, within TERRAIN_DECK_BUMP_M, is dropped (Penrose
    Avenue's deck where another span crosses over it at the Platt Bridge's west end)."""
    dk = dk.astype(np.float64).copy()
    for v in np.nonzero(np.isfinite(dk))[0]:
        nb = dk[max(v - 2, 0):v + 3]
        if abs(dk[v] - np.nanmedian(nb)) > config.TERRAIN_DECK_OUTLIER_M:
            dk[v] = np.nan
    if s is None:
        return dk
    f = np.nonzero(np.isfinite(dk))[0]
    over, i = config.TERRAIN_DECK_OVER_M, 1
    while i < len(f):
        if dk[f[i]] - dk[f[i - 1]] >= over:
            for j in range(i + 1, len(f)):
                if s[f[j - 1]] - s[f[i]] > config.TERRAIN_DECK_BUMP_M:
                    break
                if dk[f[j - 1]] - dk[f[j]] >= over:
                    dk[f[i:j]] = np.nan
                    i = j
                    break
        i += 1
    return dk


def deck_along(s: np.ndarray, dk: np.ndarray, ends: tuple[float, float]) -> np.ndarray | None:
    """A river bridge's deck from abutment to abutment: the heights the LiDAR measured along its spine (`dk`, NaN where
    none, at the distances `s`), straight across the gaps between them, and straight from the first and the last of
    them to the ground at the abutments (`ends`). None where under TERRAIN_DECK_MIN_SHARE of it was measured."""
    d = deck_clean(dk, s)
    ok = np.isfinite(d)
    if len(s) < 2 or ok.mean() < config.TERRAIN_DECK_MIN_SHARE:
        return None
    d[0], d[-1] = (d[0] if ok[0] else ends[0]), (d[-1] if ok[-1] else ends[1])
    ok = np.isfinite(d)
    return np.interp(s, s[ok], d[ok])


def deck_own(dk: np.ndarray, z: np.ndarray, s: np.ndarray) -> np.ndarray:
    """The measured deck heights (`dk`, NaN where none) that are an expressway's or a ramp's own: in an interchange the
    deck over the line is often another's, so it takes the deck within TERRAIN_DECK_OVER_M of its own height (`z`), and
    the deck on from there that changes from sample to sample by no more than a road's grade
    (TERRAIN_DECK_FOLLOW_GRADE, plus TERRAIN_DECK_FOLLOW_M): # heuristic. So the Vine Street Expressway follows its deck
    up over the Schuylkill's bank, and a bridge over the line, which stands clear of it, is never reached."""
    ok = np.isfinite(dk)
    own = ok & (np.abs(dk - z) < config.TERRAIN_DECK_OVER_M)
    f = np.nonzero(ok)[0]
    step = lambda a, b: abs(dk[b] - dk[a]) <= config.TERRAIN_DECK_FOLLOW_GRADE * abs(s[b] - s[a]) + config.TERRAIN_DECK_FOLLOW_M  # noqa: E731
    for order in (f, f[::-1]):
        for a, b in zip(order[:-1], order[1:]):
            if own[a] and not own[b] and step(a, b):
                own[b] = True
    return np.where(own, dk, np.nan)


def in_cut(x: np.ndarray, y: np.ndarray, h: np.ndarray, ground) -> np.ndarray:
    """Per sample of a line (`x`, `y` in scene metres, `h` the ground under it), whether it lies in a cut: the highest
    ground TERRAIN_DECK_CUT_BESIDE_M out on each side, across the line, stands TERRAIN_DECK_OVER_M or more over `h`.
    `ground(x, y)` reads the ground. # heuristic"""
    n = len(x)
    if n < 2:
        return np.zeros(n, bool)
    tx, ty = np.gradient(x), np.gradient(y)
    tl = np.hypot(tx, ty) + 1e-9
    nx, ny = -ty / tl, tx / tl
    d0, d1 = config.TERRAIN_DECK_CUT_BESIDE_M
    offs = np.arange(d0, d1 + 1e-6, 5.0)
    side = [np.max([ground(x + sg * nx * o, y + sg * ny * o) for o in offs], axis=0) for sg in (-1, 1)]
    return np.minimum(side[0], side[1]) - h >= config.TERRAIN_DECK_OVER_M


def deck_over_cut(s: np.ndarray, dk: np.ndarray, cut: np.ndarray) -> np.ndarray:
    """An expressway's or a ramp's measured deck (`dk`, NaN where none) less each group of deck points (no more than
    TERRAIN_DECK_GAP_M apart, as line_on_own_deck groups them) lying wholly where the line is in a cut (`cut`, in_cut):
    a line in a cut runs on the cut's floor, which the bare earth holds, so the deck the LiDAR measured over it there is
    a street's bridge across the cut (the cross streets over I-676's trench, whose decks stand at the grade beside it).
    A group with any point outside a cut, such as a viaduct climbing out of a trench, is kept whole. # heuristic"""
    out = dk.copy()
    f = np.nonzero(np.isfinite(dk))[0]
    if len(f) == 0:
        return out
    cuts = np.nonzero(np.diff(s[f]) > config.TERRAIN_DECK_GAP_M)[0] + 1
    for grp in np.split(f, cuts):
        if cut[grp].all():
            out[grp] = np.nan
    return out


def line_on_own_deck(s: np.ndarray, z: np.ndarray, h: np.ndarray, dk: np.ndarray) -> np.ndarray:
    """An expressway or a ramp set on its own measured deck (`dk`, deck_own; NaN where none) where the LiDAR measured
    it, and nowhere else: the deck points come in groups (the survey is kept along the streets' corridors, so a long
    viaduct has them only where something crosses it), each group no more than TERRAIN_DECK_GAP_M between points. A
    group sets the line on the deck, interpolated between its points, and eases back to the line's own height on each
    side at TERRAIN_DECK_GRADE. Never under the ground (`h`)."""
    out = z.astype(np.float64).copy()
    f = np.nonzero(np.isfinite(dk))[0]
    if len(f) == 0:
        return out
    cut = np.nonzero(np.diff(s[f]) > config.TERRAIN_DECK_GAP_M)[0] + 1
    for grp in np.split(f, cut):
        k = np.arange(grp[0], grp[-1] + 1)
        out[k] = np.interp(s[k], s[grp], dk[grp])
        for e, side in ((grp[0], -1), (grp[-1], 1)):
            dz = dk[e] - z[e]
            reach = abs(dz) / config.TERRAIN_DECK_GRADE
            idx = np.nonzero((np.sign(s - s[e]) == side) & (np.abs(s - s[e]) < reach))[0]
            out[idx] = z[idx] + dz * (1.0 - np.abs(s[idx] - s[e]) / max(reach, 1e-9))
    return np.maximum(out, h)


_NAME_SKIP = {"N", "S", "E", "W", "NB", "SB", "EB", "WB", "NORTH", "SOUTH", "EAST", "WEST", "THE"}


def name_key(name) -> str | None:
    """A street's name reduced for matching the City's to OpenStreetMap's ("S BROAD ST", "South Broad Street": "BROAD"):
    its first word that is not a direction. None for no name."""
    import re
    if not isinstance(name, str):
        return None
    words = [w for w in re.sub(r"[^A-Za-z0-9 ]", " ", name).upper().split() if w not in _NAME_SKIP]
    return words[0] if words else None


def street_names() -> dict[int, str] | None:
    """Each roads segment's City street name (the centerline's `stname`, by seg_id through road_shift.parquet, which
    network writes in the roads layer's order), or None where that file is missing or out of step."""
    import geopandas as gpd
    import pandas as pd
    sp = SCENE / "road_shift.parquet"
    if not sp.exists() or not (RAW / "streets.geojson").exists():
        return None
    seg = pd.read_parquet(sp)["seg_id"].values
    if len(seg) != json.loads((SCENE / "roads.json").read_text())["count"]:
        return None
    st = gpd.read_file(RAW / "streets.geojson", columns=["seg_id", "stname"], ignore_geometry=True)
    by = dict(zip(st["seg_id"].values, st["stname"].values))
    return {i: by.get(s) for i, s in enumerate(seg)}


def frontage_samples(on_road: np.ndarray, ch: np.ndarray, chains: list, key: str | None,
                     s: np.ndarray | None = None) -> np.ndarray:
    """The samples of a city street matched to an expressway's or a ramp's bridge (`on_road`) that are a frontage street
    at grade beside it, not on it: every such sample whose bridge OSM does not also name the street (`key`, name_key).
    # heuristic: the City's streets that run along an expressway (Terminal Avenue under I-95, Packer Avenue's frontage
    lanes beside the I-76 spur) are at grade; one OSM maps as a bridge carries its own name there. With the distances
    along the street (`s`), a run shorter than TERRAIN_FRONTAGE_MIN_M (a street's own approach where it meets the
    bridge) stays as it is."""
    out = on_road.copy()
    if key is not None:
        for v in np.flatnonzero(on_road):
            if key in {name_key(n) for n in chains[ch[v]]["names"]}:
                out[v] = False
    if s is not None:
        v = 0
        while v < len(out):
            if not out[v]:
                v += 1
                continue
            w = v
            while w + 1 < len(out) and out[w + 1]:
                w += 1
            if s[w] - s[v] < config.TERRAIN_FRONTAGE_MIN_M:
                out[v:w + 1] = False
            v = w + 1
    return out


def street_off_road_bridge(s: np.ndarray, h: np.ndarray, ground: np.ndarray, dk: np.ndarray, on_road: np.ndarray,
                           inside: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The samples of a city street matched to an expressway's or a ramp's bridge (`on_road`) that the City's LiDAR
    shows are not on it: the street runs under the bridge, as 33rd and 34th Streets run under the Schuylkill
    Expressway's viaduct in Grays Ferry, or beside it at grade. # heuristic. Each run of matched samples wholly inside
    the survey's fetched tiles (`inside`) is tested against its deck heights (`dk`, deck_clean), the bare earth (`h`),
    and the street's height with no bridge (`ground`) at the samples beside the run:
    - beside it, where fewer than TERRAIN_DECK_MIN_SHARE of its samples have deck points: the samples that have one
      meet a deck (a crossing street's bridge, where the street ends on it) and take its height;
    - under it, where the deck stands TERRAIN_DECK_OVER_M or more over the bare earth at every sample with deck points
      (two or more)
      and over the ground beside the run (on at least one side), and the bare earth under the run lies no more than
      TERRAIN_DECK_LEVEL_M below the ground beside it: the street keeps to its own level, where a street's own bridge
      spans a dip (a trench, a valley) and meets the ground at its ends. A run that is the whole line has no
      samples beside it and, if no longer than TERRAIN_DECK_PIECE_MAX_M, takes the ground at its own ends (Kelly Drive's
      short piece under US 1 at the Falls); a longer one may be a deck's approach running on from a raised neighbour.
    Returns the samples taken off the bridge and, among them, those that meet a deck."""
    n = len(s)
    off, meet = np.zeros(n, bool), np.zeros(n, bool)
    ok = np.isfinite(dk)
    v = 0
    while v < n:
        if not on_road[v]:
            v += 1
            continue
        w = v
        while w + 1 < n and on_road[w + 1]:
            w += 1
        k = np.arange(v, w + 1)
        f = k[ok[k]]
        # the ground beside the run; a run that is the whole of a short line (a piece under the deck, its neighbours
        # other lines: TERRAIN_DECK_PIECE_MAX_M) takes the ground at its own two ends
        beside = [ground[j] for j in (v - 1, w + 1) if 0 <= j < n] or (
            [ground[v], ground[w]] if s[w] - s[v] <= config.TERRAIN_DECK_PIECE_MAX_M else [])
        if not inside[k].all():
            pass
        elif len(f) < config.TERRAIN_DECK_MIN_SHARE * len(k):
            off[k] = True
            meet[f] = True
        elif beside and len(f) >= 2 and (dk[f] - h[f]).min() >= config.TERRAIN_DECK_OVER_M                 and min(dk[f].min() - g for g in beside) >= config.TERRAIN_DECK_OVER_M                 and h[k].min() >= min(beside) - config.TERRAIN_DECK_LEVEL_M:
            off[k] = True
        v = w + 1
    return off, meet


def street_deck(s: np.ndarray, z: np.ndarray, h: np.ndarray, dk: np.ndarray) -> tuple[np.ndarray, np.ndarray, int]:
    """A city street's spans set on the deck the LiDAR measured: `dk` is the deck height at each sample (NaN where
    there are no deck points). Each run of samples drawn over the ground (z over h), carried on while the deck stands
    over the ground past it, takes the measured heights, interpolated between the samples that have one and straight
    from the first and last of them to the ground beside the run, never under the ground. A sample whose deck is
    TERRAIN_DECK_OUTLIER_M off its neighbours' is dropped, and so is a structure over the street (deck_clean). A run's
    end steps out, up to TERRAIN_DECK_REACH_M, over ground that stays under a line falling from the deck at
    TERRAIN_DECK_GRADE (a dip under the approach), to the first ground that reaches it. A run whose deck climbs from
    its ends more steeply than TERRAIN_DECK_GRADE, or that covers the whole line with the deck TERRAIN_DECK_OVER_M or
    more over the line at both its ends (a higher bridge over the street, its whole length), is left as it is. Returns z, its
    carrier (the straight line
    between the run's ends, which scales with the banks it joins; the deck's rise over it is built height, tgO, and stays
    true), and the number of runs set."""
    n = len(z)
    out = z.astype(np.float64).copy()
    car = out.copy()
    dk = deck_clean(dk, s)
    ok = np.isfinite(dk)
    up = z > h + 0.05
    g, reach = config.TERRAIN_DECK_GRADE, config.TERRAIN_DECK_REACH_M
    runs, v = 0, 0
    while v < n:
        if not up[v]:
            v += 1
            continue
        w = v
        while w + 1 < n and up[w + 1]:
            w += 1
        while v > 0 and ok[v - 1] and dk[v - 1] > h[v - 1] + 0.5:
            v -= 1
        while w < n - 1 and ok[w + 1] and dk[w + 1] > h[w + 1] + 0.5:
            w += 1
        a, b = max(v - 1, 0), min(w + 1, n - 1)
        f = np.arange(v, w + 1)[ok[v:w + 1]]
        if len(f) >= 2:
            while 0 < a < v and out[a] < dk[f[0]] - g * (s[f[0]] - s[a]) and s[f[0]] - s[a - 1] <= reach:
                a -= 1
            while w < b < n - 1 and out[b] < dk[f[-1]] - g * (s[b] - s[f[-1]]) and s[b + 1] - s[f[-1]] <= reach:
                b += 1
            if a == v and b == w and min(dk[f[0]] - out[a], dk[f[-1]] - out[b]) >= config.TERRAIN_DECK_OVER_M:
                v = w + 1
                continue
            za, zb = (out[a] if a < v else dk[f[0]]), (out[b] if b > w else dk[f[-1]])
            ga = abs(dk[f[0]] - za) / max(s[f[0]] - s[a], 1.0) if a < f[0] else 0.0
            gb = abs(dk[f[-1]] - zb) / max(s[b] - s[f[-1]], 1.0) if b > f[-1] else 0.0
            if max(ga, gb) <= config.TERRAIN_DECK_GRADE:
                k = np.arange(a, b + 1)
                out[k] = np.maximum(np.interp(s[k], np.r_[s[a], s[f], s[b]], np.r_[za, dk[f], zb]), h[k])
                car[k] = np.minimum(za + (zb - za) * (s[k] - s[a]) / max(s[b] - s[a], 1e-9), out[k])
                runs += 1
        v = w + 1
    return out, car, runs


def street_dip(s: np.ndarray, h: np.ndarray) -> np.ndarray:
    """A city street's dips that OSM tags no bridge over (Market Street's river span is untagged): a sample with
    ground at least TERRAIN_STREET_DIP_MIN_M higher on both sides within half of TERRAIN_STREET_BRIDGE_MAX_M is under
    a bridge. Each run of them is spanned between its rims, the highest ground within TERRAIN_STREET_BRIDGE_MAX_M on each
    side (so a wide, flat river is spanned bank to bank, not between two points on the water), if the rims are no
    further apart than that and a bank under the span is steeper than TERRAIN_STREET_BANK_GRADE, which a street that
    goes down into a valley does not have. Returns z."""
    span, sep = config.TERRAIN_STREET_BRIDGE_MAX_M, config.TERRAIN_STREET_DIP_MIN_M
    z = h.astype(np.float64).copy()
    n = len(z)
    if n < 3 or h.max() - h.min() < sep:
        return z
    lo = np.searchsorted(s, s - span / 2, side="left")
    hi = np.searchsorted(s, s + span / 2, side="right") - 1
    flag = np.zeros(n, bool)
    for v in range(n):
        if lo[v] < v < hi[v] and min(h[lo[v]:v].max(), h[v + 1:hi[v] + 1].max()) - h[v] > sep:
            flag[v] = True
    v = 0
    while v < n:
        if not flag[v]:
            v += 1
            continue
        w = v
        while w + 1 < n and flag[w + 1]:
            w += 1
        a0 = int(np.searchsorted(s, s[w] - span, side="left"))
        b1 = int(np.searchsorted(s, s[v] + span, side="right"))
        if a0 < v and b1 > w + 1:
            left = h[a0:v]
            lft = a0 + len(left) - 1 - int(np.argmax(left[::-1]))   # the highest, nearest the run
            rgt = w + 1 + int(np.argmax(h[w + 1:b1]))
            if s[rgt] - s[lft] > span:
                # on a street that climbs on past the bridge the highest ground is further off: the tops of the
                # banks instead (bank_rims)
                lft, rgt = bank_rims(s, h, v - 1, w + 1)
            if s[rgt] - s[lft] <= span and rgt > lft + 1:
                k = np.arange(lft + 1, rgt)
                chord = h[lft] + (h[rgt] - h[lft]) * (s[k] - s[lft]) / (s[rgt] - s[lft])
                grade = np.abs(np.diff(h[lft:rgt + 1])) / np.maximum(np.diff(s[lft:rgt + 1]), 1e-6)
                if (chord - h[k]).max() >= sep and grade.max() >= config.TERRAIN_STREET_BANK_GRADE:
                    z[k] = np.maximum(z[k], chord)
        v = w + 1
    return z


def water_spans(s: np.ndarray, h: np.ndarray, wet: np.ndarray, side_wet, seeded) -> tuple[np.ndarray, int]:
    """A city street over today's water is on a bridge (TERRAIN_STREET_WATER_*): each run of samples in the water
    (`wet`), with dry land before and after it on the street, at least TERRAIN_STREET_WATER_MIN_M long, and either
    `side_wet(v)` (the water lies on both sides of the street at sample v, the run's middle: a crossing, not a road along
    the water's edge) or `seeded(v0, v1)` (a street_bridges.yaml crossing on the run), is spanned straight between the
    tops of its banks (bank_rims). Returns z (the ground elsewhere) and the number of runs spanned."""
    z = h.astype(np.float64).copy()
    n, runs, v = len(s), 0, 0
    while v < n:
        if not wet[v]:
            v += 1
            continue
        w = v
        while w + 1 < n and wet[w + 1]:
            w += 1
        if 0 < v and w < n - 1 and s[w] - s[v] >= config.TERRAIN_STREET_WATER_MIN_M and (side_wet((v + w) // 2) or seeded(v, w)):
            lft, rgt = bank_rims(s, h, v - 1, w + 1)
            k = np.arange(lft + 1, rgt)
            if len(k):
                z[k] = np.maximum(z[k], h[lft] + (h[rgt] - h[lft]) * (s[k] - s[lft]) / max(s[rgt] - s[lft], 1e-9))
                runs += 1
        v = w + 1
    return z, runs


def _joined(parts: list[tuple[dict, bool]]) -> tuple[list[np.ndarray], int]:
    """Indices of each part's samples in the stroke they make, end to end (a joint's sample shared), and the count."""
    ids, off = [], 0
    for k, (r, rev) in enumerate(parts):
        j = np.arange(off - (1 if k else 0), off - (1 if k else 0) + len(r["xs"]))
        off = int(j[-1]) + 1
        ids.append(j[::-1] if rev else j)
    return ids, off


def street_ends_on_decks(res: list[dict]) -> list[tuple[int, int, float]]:
    """A city street whose end meets the end of another street on a deck, and stands under it there, begins on that deck:
    the lower street is another's branch (City Avenue's southbound side, which the centerline splits off the northbound
    in the middle of its bridge over Ridge Avenue) or the piece between a bridge's tagged end and the top of its bank
    (Ridge Avenue at the Wissahickon). It runs straight from the deck to where its own ground reaches it: the first
    sample within TERRAIN_STREET_END_M whose ground is no more than TERRAIN_STREET_END_LOW_M under the deck. A street
    whose ground never comes up to the deck passes under it, and keeps its ground. Changes `res` in place; returns
    (roads index, the deck's roads index, metres raised at the end) for each end raised."""
    from scipy.spatial import cKDTree
    streets = [r for r in res if r["which"] == 0 and r["grp"] == 3 and len(r["xs"]) > 1]
    ends = [(r, v) for r in streets for v in (0, len(r["xs"]) - 1)]
    if not ends:
        return []
    tree = cKDTree(np.array([(r["xs"][v], r["ys"][v]) for r, v in ends]))
    out = []
    # the decks as they stand before any end is raised, so the result does not depend on the order of the streets
    top = [(float(r["z"][v]), float(r["zc"][v]), bool(r["tunnel"][v]), float(r["z"][v] - r["h"][v])) for r, v in ends]
    for j, (r, v) in enumerate(ends):
        z0, _, tun, _ = top[j]
        near = [q for q in tree.query_ball_point((r["xs"][v], r["ys"][v]), JOINT_NEAR_M)
                if ends[q][0] is not r and not top[q][2] and top[q][3] > 0.5]
        if tun or not near:
            continue
        q = max(near, key=lambda q: (top[q][0], -ends[q][0]["i"]))
        zt, ct = top[q][:2]
        if zt - z0 <= 0.5:
            continue
        order = np.arange(len(r["xs"])) if v == 0 else np.arange(len(r["xs"]))[::-1]
        d = np.abs(r["ss"][order] - r["ss"][v])
        ok = (d > 0) & (d <= config.TERRAIN_STREET_END_M) & (r["h"][order] >= zt - config.TERRAIN_STREET_END_LOW_M)
        if not ok.any() or r["tunnel"][order[:int(np.argmax(ok)) + 1]].any():
            continue
        k = int(np.argmax(ok))
        sel, f = order[:k + 1], d[:k + 1] / d[k]
        r["z"][sel] = np.maximum(r["z"][sel], zt + (r["z"][order[k]] - zt) * f)
        r["zc"][sel] = np.maximum(r["zc"][sel], ct + (r["zc"][order[k]] - ct) * f)
        out.append((r["i"], ends[q][0]["i"], zt - z0))
    return out


def hold_viaducts(res: list[dict], road_cls: np.ndarray) -> int:
    """An expressway on OSM's bridge holds its deck between its high points instead of sagging to a bridge's least
    height over open ground between the streets it crosses (I-95's viaduct west of Broad Street): along each line
    (expressways joined across straight joints, _strokes), within each run of samples on an OSM bridge (`c` 1, no
    tunnel), every sample stands at least as high as the lower of the highest points before and after it in the run.
    A sample within TERRAIN_HOLD_JOIN_M of where another expressway line ends (two expressways joining at an
    interchange) keeps its height and splits the run, so each side is held on its own; a ramp's end is brought to the
    deck afterwards (the ramp-ends pass), and a street's end is not tested. Its twin (the other direction, parallel within
    TERRAIN_HOLD_TWIN_M) is then raised to the same level where it stands lower, so both directions stand together, except
    within TERRAIN_HOLD_JOIN_M of where another expressway ends or of another road level with it (within
    TERRAIN_HOLD_LEVEL_M: a ramp merging); the raise tapers at TERRAIN_DECK_END_GRADE. # heuristic: a viaduct's deck runs
    level or on a steady grade, as Philadelphia's expressway viaducts do. Raises z only; the carrier stays, so the rise
    is built height. Returns the samples raised."""
    from scipy.spatial import cKDTree
    raised = 0
    rr = {r["i"]: r for r in res if r["which"] == 0 and road_cls[r["i"]] == 1}
    ends_i = [(r["i"], r["xs"][e], r["ys"][e]) for r in res if r["which"] == 0 and road_cls[r["i"]] == 1 for e in (0, -1)]
    end_tree = cKDTree(np.array([(x, y) for _, x, y in ends_i]))
    for stroke in _strokes({i: np.c_[r["xs"], r["ys"]] for i, r in rr.items()}, config.TERRAIN_STREET_JOIN_DEG):
        parts = [(rr[i], rev) for i, rev in stroke]
        ids, n = _joined(parts)
        own = {r["i"] for r, _ in parts}
        Z, on, X, Y = np.full(n, -np.inf), np.ones(n, bool), np.zeros(n), np.zeros(n)
        for (r, _), j in zip(parts, ids):
            X[j], Y[j] = r["xs"], r["ys"]
            np.maximum.at(Z, j, r["z"])
            np.logical_and.at(on, j, (r["c"] == 1) & ~r["tunnel"])
        # a sample where another expressway line ends (an interchange) keeps its height and splits the run there
        hits = end_tree.query_ball_point(np.c_[X, Y], config.TERRAIN_HOLD_JOIN_M)
        pin = np.array([any(ends_i[q][0] not in own for q in h) for h in hits], bool)
        E = Z.copy()
        v = 0
        while v < n:
            if not on[v] or pin[v]:
                v += 1
                continue
            w = v
            while w + 1 < n and on[w + 1] and not pin[w + 1]:
                w += 1
            seg = Z[v:w + 1]
            E[v:w + 1] = np.maximum(seg, np.minimum(np.maximum.accumulate(seg), np.maximum.accumulate(seg[::-1])[::-1]))
            v = w + 1
        for (r, _), j in zip(parts, ids):
            z = np.where((r["c"] == 1) & ~r["tunnel"], np.maximum(r["z"], E[j]), r["z"])
            raised += int((z > r["z"] + 0.01).sum())
            r["held"] = z > r["z"] + 0.5
            r["z"] = z
    # the two directions of one expressway stand at one level: a sample on OSM's bridge takes the height of a held
    # sample of its twin (another expressway line, parallel, within TERRAIN_HOLD_TWIN_M) where that is higher
    held = [(r, v) for r in rr.values() if "held" in r for v in np.flatnonzero(r["held"])]
    if held:
        def tangent(r, v):
            a, b = max(v - 1, 0), min(v + 1, len(r["xs"]) - 1)
            t = np.array([r["xs"][b] - r["xs"][a], r["ys"][b] - r["ys"][a]])
            return t / max(float(np.hypot(*t)), 1e-9)
        htree = cKDTree(np.array([(r["xs"][v], r["ys"][v]) for r, v in held]))
        cos = math.cos(math.radians(config.TERRAIN_RAMP_CROSS_DEG))
        others = [r for r in res if r["which"] == 0]
        ramp_i = np.concatenate([np.full(len(r["z"]), r["i"]) for r in others])
        ramp_z = np.concatenate([r["z"] for r in others])
        ramp_tree = cKDTree(np.concatenate([np.c_[r["xs"], r["ys"]] for r in others]))
        for r in rr.values():
            ok = (r["c"] == 1) & ~r["tunnel"]
            xy = np.c_[r["xs"], r["ys"]]
            ends = end_tree.query_ball_point(xy, config.TERRAIN_HOLD_JOIN_M)
            ok &= np.array([all(ends_i[q][0] == r["i"] for q in h) for h in ends], bool)   # not where an expressway ends
            # nor where another road meets it level (a ramp merging, a street at a junction)
            near_ramp = ramp_tree.query_ball_point(xy, config.TERRAIN_HOLD_JOIN_M)
            ok &= np.array([not any(ramp_i[q] != r["i"] and abs(ramp_z[q] - zv) < config.TERRAIN_HOLD_LEVEL_M for q in h)
                            for h, zv in zip(near_ramp, r["z"])], bool)
            rise = np.zeros(len(r["z"]))
            for v, near in enumerate(htree.query_ball_point(np.c_[r["xs"], r["ys"]], config.TERRAIN_HOLD_TWIN_M)):
                if not ok[v] or not near:
                    continue
                t = tangent(r, v)
                for q in near:
                    o, w = held[q]
                    if o is r or abs(float(t @ tangent(o, w))) < cos:
                        continue
                    rise[v] = max(rise[v], o["z"][w] - r["z"][v])
            if not (rise > 0.01).any():
                continue
            # the raise tapers at TERRAIN_DECK_END_GRADE to where the twin is not raised, with no step
            ss, g = r["ss"], config.TERRAIN_DECK_END_GRADE
            for v in range(1, len(rise)):
                rise[v] = min(rise[v], rise[v - 1] + g * (ss[v] - ss[v - 1]))
            for v in range(len(rise) - 2, -1, -1):
                rise[v] = min(rise[v], rise[v + 1] + g * (ss[v + 1] - ss[v]))
            raised += int((rise > 0.01).sum())
            r["z"] = r["z"] + np.maximum(rise, 0)
    for r in rr.values():
        r.pop("held", None)
    return raised


def ease_ends(res: list[dict], road_cls: np.ndarray) -> int:
    """An expressway or a ramp comes down from a structure over a ramp, not a step (TERRAIN_DECK_END_GRADE): along each
    line (expressways and ramps each joined among themselves across straight joints, _strokes), wherever the height jumps between neighbouring
    samples by more than TERRAIN_DECK_END_JUMP_M over the grade (a deck that ends over a line going on at grade, or at
    a lower deck, where the centerline splits it), the lower side is raised to come down from the higher at the grade,
    until it meets its own height, a tunnel, or a cut. A climb that is steep but has no such jump is the data's and
    stays. Raises z only; the carrier stays, so the rise is built height. Rail lines are eased the same way, at a rail
    grade (TERRAIN_RAIL_END_GRADE, TERRAIN_RAIL_END_JUMP_M), raising only samples on a bridge. Returns the samples raised."""
    raised = 0
    groups = [(config.TERRAIN_DECK_END_GRADE, config.TERRAIN_DECK_END_JUMP_M, False,
               {r["i"]: r for r in res if r["which"] == 0 and road_cls[r["i"]] == k}) for k in (1, 6)]
    # rail lines too, at a rail grade (TERRAIN_RAIL_END_GRADE): the OSM bridge a line's piece matched ends on the low
    # banks where 3DEP leaves out the abutments, and its neighbours stand on the embankment a step higher (the Reading's
    # bridge at the Falls); the piece comes up to them at the grade. Only a bridge's samples are raised: track at grade
    # beside a deck over a street stays on the ground, its jump is the deck's (rail jump, pipeline/rail_checks.py)
    groups.append((config.TERRAIN_RAIL_END_GRADE, config.TERRAIN_RAIL_END_JUMP_M, True,
                   {r["i"]: r for r in res if r["which"] == 1}))
    for g, jump, decks_only, rr in groups:
        for stroke in _strokes({i: np.c_[r["xs"], r["ys"]] for i, r in rr.items()}, config.TERRAIN_STREET_JOIN_DEG):
            parts = [(rr[i], rev) for i, rev in stroke]
            ids, n = _joined(parts)
            X, Y, Z = np.zeros(n), np.zeros(n), np.full(n, -np.inf)
            low, keep = np.zeros(n, bool), np.zeros(n, bool)
            for (r, _), j in zip(parts, ids):
                X[j], Y[j] = r["xs"], r["ys"]
                np.maximum.at(Z, j, r["z"])   # a joint's sample: the higher of the two lines' ends
                low[j] |= r["tunnel"] | (r["under"] & (np.asarray(r["c"]) != 1))   # a deck is not in a cut
                if decks_only:
                    keep[j] |= np.asarray(r["c"]) != 1   # not on a bridge: not raised
            S = np.r_[0.0, np.cumsum(np.hypot(np.diff(X), np.diff(Y)))]
            E = Z.copy()
            for v in range(n - 1):
                if low[v] or low[v + 1] or abs(Z[v + 1] - Z[v]) <= jump + g * (S[v + 1] - S[v]):
                    continue
                hi, step = (v, 1) if Z[v] > Z[v + 1] else (v + 1, -1)
                w = hi + step
                while 0 <= w < n and not low[w] and not keep[w]:
                    f = Z[hi] - g * abs(S[w] - S[hi])
                    if f <= E[w]:
                        break
                    E[w] = f
                    w += step
            for (r, _), j in zip(parts, ids):
                z = np.maximum(r["z"], E[j])
                if decks_only:
                    z = np.where(np.asarray(r["c"]) == 1, z, r["z"])
                raised += int((z > r["z"] + 0.01).sum())
                r["z"] = z
    return raised


def _true_runs(m: np.ndarray) -> list[tuple[int, int]]:
    """The runs of True in `m`, as inclusive index pairs."""
    d = np.diff(np.r_[0, np.asarray(m, int), 0])
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1) - 1))


def ground_seen(s: np.ndarray, h: np.ndarray, on: np.ndarray) -> np.ndarray:
    """The ground as the dip rule's cut test reads it beside a bridge: each run on a bridge (`on`) stands at least on
    the straight line between the ground where the line steps onto it and off it (the samples just outside the run),
    or level with the one where the run reaches the path's end, so the low ground a bridge leaves its approach fill
    over (a river, a road under it) does not make that fill a rise to cut through."""
    g = np.asarray(h, np.float64).copy()
    n = len(g)
    for v0, v1 in _true_runs(np.asarray(on, bool)):
        a, b = v0 - 1, v1 + 1
        if a < 0 and b >= n:
            continue
        za = g[a] if a >= 0 else g[b]
        zb = g[b] if b < n else g[a]
        sa, sb = s[max(a, 0)], s[min(b, n - 1)]
        k = np.arange(v0, v1 + 1)
        chord = za + (zb - za) * (s[k] - sa) / max(sb - sa, 1e-9)
        g[k] = np.maximum(g[k], chord)
    return g


def bridge_deck(s: np.ndarray, z: np.ndarray, floor: np.ndarray, over: np.ndarray, goes_on: list[bool],
                length: float) -> np.ndarray:
    """The height of a deck along one bridge run (`s` metres along, `z` the height it has, never passed): straight from
    point to point of what fixes it, its ends and the samples over something (`over`), each at `floor` (the ground at an
    abutment, the clearance over a line beneath), or at `z` at an end where the bridge goes on in the next line. A
    viaduct (`length`, the run's with those it goes on in, TERRAIN_SETTLE["viaduct_m"] or more, or bare_m with nothing
    known beneath it) stands higher than it must: it keeps `z`, but climbs from its abutments at the grade."""
    at = np.unique(np.r_[0, np.flatnonzero(over), len(s) - 1])
    f = np.minimum(floor, z)[at]
    for e, on in ((0, goes_on[0]), (-1, goes_on[1])):
        if on:
            f[e] = z[at[e]]
    least = np.interp(s, s[at], f)
    S, g = config.TERRAIN_SETTLE, config.TERRAIN_DECK_END_GRADE
    if length < S["viaduct_m"] and (over.any() or length < S["bare_m"]):
        return least
    climb = np.full(len(s), np.inf)
    for e, on in ((0, goes_on[0]), (-1, goes_on[1])):
        if not on:
            climb = np.minimum(climb, f[e] + g * np.abs(s - s[e]))
    return np.maximum(np.minimum(z, climb), least)


def _crossing_deg(a, b, p) -> float:
    """The angle, in degrees, at which two lines cross at the point p."""
    u = []
    for g in (a, b):
        t = g.project(p)
        q, r = g.interpolate(max(t - 3, 0)), g.interpolate(min(t + 3, g.length))
        u.append(math.atan2(r.y - q.y, r.x - q.x))
    d = abs(math.degrees(u[0] - u[1])) % 180
    return min(d, 180 - d)


def settle_unbridged(res: list[dict], road_cls: np.ndarray, streets: list | None = None, chains: list[dict] | None = None) -> tuple[int, list[dict]]:
    """An expressway or a ramp stands off the ground only where something says so (TERRAIN_SETTLE, # heuristic): on an
    OSM bridge, on a deck the LiDAR measured, on a dip the dip rule spans, in a tunnel, or over a road or a rail line
    that crosses beneath it. Away from those it comes down at the grade along the road, on through the lines it joins,
    and lies on the ground from there: the bare earth already holds its embankment. The City's 2025 aerial photos show
    such pieces on fill, where the rules before this one (a ramp drawn straight between its two ends, a deck held at its
    chain's height) left them on columns (tools/junction_photos.py). Only lowers `z` (and the carrier with it).

    An OSM bridge's deck needs its clearance over what it crosses, not over its own abutments: the earth at them mostly
    stands a clearance over the street below already. So along a bridge the deck runs straight from the ground at an
    abutment to a clearance over each line beneath, and so on to the other abutment (bridge_deck). It keeps its height at
    a line's end where the bridge goes on in the next line and on a named river bridge, and a viaduct keeps its own away
    from its abutments.

    `streets` are the lines with no profile of their own (they lie on the ground). Returns the samples lowered by more
    than 0.5 m, and the places held up only by a crossing or a measured deck, with no OSM bridge there: a bridge OSM may
    be missing, for reports/terrain_settle.md."""
    import heapq
    import shapely
    from shapely import STRtree
    S = config.TERRAIN_SETTLE
    g = config.TERRAIN_DECK_END_GRADE
    roads = [r for r in res if r["which"] == 0 and road_cls[r["i"]] in (1, 6)]
    if not roads:
        return 0, []
    start = np.r_[0, np.cumsum([len(r["xs"]) for r in roads])]
    X, Y = np.concatenate([r["xs"] for r in roads]), np.concatenate([r["ys"] for r in roads])
    Z, H = np.concatenate([r["z"] for r in roads]).astype(float), np.concatenate([r["h"] for r in roads]).astype(float)
    bridge = np.concatenate([np.asarray(r["c"]) == 1 for r in roads])
    S_ = np.concatenate([r["ss"] for r in roads])
    sure = bridge | np.concatenate([r["tunnel"] | r["under"] | (np.asarray(r["dz_dip"]) > 0.5) for r in roads])
    deck = np.concatenate([np.zeros(len(r["xs"]), bool) if r["dk"] is None else
                           np.isfinite(r["dk"]) & (np.abs(r["dk"] - r["z"]) < config.TERRAIN_DECK_OVER_M)
                           & (r["dk"] - r["h"] > S["under_m"]) for r in roads])
    named = np.concatenate([np.array([bool(chains[k]["bname"]) if chains and k >= 0 else False for k in r["ch"]]) for r in roads])
    sure &= ~bridge | named | np.concatenate([r["tunnel"] for r in roads])
    # what crosses beneath: every other line, at its own height, or on the ground where it has no profile
    others = [r for r in res if r["grp"] in (0, 1, 3)]
    geoms = [shapely.LineString(np.c_[r["xs"], r["ys"]]) for r in others] + list(streets or [])
    tree = STRtree(geoms)
    over = np.zeros(len(X), bool)
    need = np.full(len(X), -np.inf)         # at a crossing: the height that clears what is beneath
    for k, r in enumerate(roads):
        line = shapely.LineString(np.c_[r["xs"], r["ys"]])
        for j in tree.query(line, predicate="intersects"):
            o = others[j] if j < len(others) else None
            if o is r:
                continue
            for p in shapely.get_parts(line.intersection(geoms[j])):
                if p.geom_type != "Point":
                    continue
                s = line.project(p)
                if o is not None:           # two lines that meet at an end are a junction, not a crossing
                    t = geoms[j].project(p)
                    if min(s, line.length - s, t, geoms[j].length - t) < S["end_m"]:
                        continue
                v = int(np.argmin(np.abs(r["ss"] - s)))
                zo = r["h"][v] if o is None else float(np.interp(t, o["ss"], o["z"]))
                if r["z"][v] - zo >= S["under_m"]:
                    near = np.flatnonzero(np.abs(r["ss"] - s) <= S["span_m"]) + start[k]
                    over[near] = True
                    kind = "rail" if o is not None and o["which"] == 1 else "road"
                    need[near] = np.maximum(need[near], zo + config.TERRAIN_BRIDGE_CLEAR_M[kind])
    # the highest each sample may stand: the ground's height, or an evidence's, less the grade times the way along the
    # road to it (the ground's too, so that a wall or a cut's rim beside the road is no step in it)
    links: dict[int, list[tuple[int, float]]] = {}
    ends = np.array([e for a, b in zip(start[:-1], start[1:]) for e in (a, b - 1)])
    pts = STRtree(shapely.points(X, Y))
    line_of = np.repeat(np.arange(len(roads)), np.diff(start))
    # a line whose end meets another that crosses a third (a ramp that splits over the expressway) does not join the third
    own_lines = [shapely.LineString(np.c_[r["xs"], r["ys"]]) for r in roads]
    crosses: dict[tuple[int, int], bool] = {}

    def passes(e: int, k: int) -> bool:
        for n in pts.query(shapely.Point(X[e], Y[e]), predicate="dwithin", distance=1.0):
            a = int(line_of[n])
            if a == k or n not in (start[a], start[a + 1] - 1):
                continue
            if (a, k) not in crosses:
                hit = shapely.get_parts(own_lines[a].intersection(own_lines[k]))
                crosses[a, k] = any(p.geom_type == "Point" and 1.0 < own_lines[a].project(p) < own_lines[a].length - 1.0
                                    and 1.0 < own_lines[k].project(p) < own_lines[k].length - 1.0
                                    and _crossing_deg(own_lines[a], own_lines[k], p) > config.TERRAIN_RAMP_CROSS_DEG for p in hit)
            if crosses[a, k]:
                return True
        return False

    for e in ends:
        for q in pts.query(shapely.Point(X[e], Y[e]), predicate="dwithin", distance=config.TERRAIN_RAMP_JOIN_M):
            if line_of[q] != line_of[e] and abs(Z[q] - Z[e]) <= S["under_m"] and not passes(int(e), int(line_of[q])):
                d = float(np.hypot(X[q] - X[e], Y[q] - Y[e]))
                links.setdefault(int(e), []).append((int(q), d))
                links.setdefault(int(q), []).append((int(e), d))
    cap = np.where(sure | deck, Z, np.minimum(np.maximum(H, need), Z))
    runs = [(v + a, w + a, a, b) for a, b in zip(start[:-1], start[1:]) for v, w in _true_runs(bridge[a:b] & ~sure[a:b])]
    run_of = np.full(len(X), -1)
    for k, (v, w, _, _) in enumerate(runs):
        run_of[v:w + 1] = k
    goes, group = [], list(range(len(runs)))
    root = lambda k: k if group[k] == k else root(group[k])          # noqa: E731
    for k, (v, w, a, b) in enumerate(runs):          # a bridge the City's line cuts into pieces is one bridge
        on = []
        for e, at in ((v, v == a), (w, w == b - 1)):
            to = [q for q, _ in links.get(int(e), ()) if bridge[q]] if at else []
            on.append(bool(to))
            for q in to:
                if run_of[q] >= 0:
                    group[root(int(run_of[q]))] = root(k)
        goes.append(on)
    whole = np.zeros(len(runs))
    for k, (v, w, _, _) in enumerate(runs):
        whole[root(k)] += S_[w] - S_[v]
    for k, (v, w, _, _) in enumerate(runs):
        q = slice(v, w + 1)
        cap[q] = np.maximum(cap[q], bridge_deck(S_[q], Z[q], cap[q], over[q] | deck[q] | sure[q], goes[k], whole[root(k)]))
    heap = [(-cap[v], int(v)) for v in range(len(cap))]
    heapq.heapify(heap)
    first, last = np.zeros(len(X), bool), np.zeros(len(X), bool)
    first[start[:-1]], last[start[1:] - 1] = True, True
    while heap:
        z, v = heapq.heappop(heap)
        z = -z
        if z < cap[v]:
            continue
        near = list(links.get(v, ()))
        if not first[v]:
            near.append((v - 1, float(np.hypot(X[v] - X[v - 1], Y[v] - Y[v - 1]))))
        if not last[v]:
            near.append((v + 1, float(np.hypot(X[v] - X[v + 1], Y[v] - Y[v + 1]))))
        for q, d in near:
            zq = z - g * d
            if zq > cap[q]:
                cap[q] = zq
                heapq.heappush(heap, (-zq, q))
    new = np.minimum(Z, cap)
    lowered = 0
    rows: list[dict] = []
    for k, r in enumerate(roads):
        a, b = start[k], start[k + 1]
        lowered += int((r["z"] - new[a:b] > 0.5).sum())
        r["z"] = new[a:b]
        r["zc"] = np.minimum(r["zc"], r["z"])
        # places with no OSM bridge, held up by what crosses beneath or by the LiDAR
        only = (over[a:b] | deck[a:b]) & ~sure[a:b] & ~bridge[a:b] & (r["z"] - r["h"] > S["under_m"])
        v = 0
        while v < b - a:
            if not only[v]:
                v += 1
                continue
            w = v
            while w + 1 < b - a and only[w + 1]:
                w += 1
            m = (v + w) // 2
            rows.append({"i": int(r["i"]), "x": float(r["xs"][m]), "y": float(r["ys"][m]),
                         "length_m": float(r["ss"][w] - r["ss"][v]), "up_m": float((r["z"] - r["h"])[v:w + 1].max()),
                         "crossing": bool(over[a:b][v:w + 1].any()), "deck": bool(deck[a:b][v:w + 1].any())})
            v = w + 1
    return lowered, rows


def settle_report(settled: int, rows: list[dict], step: float) -> None:
    """reports/terrain_settle.md: where an expressway or a ramp stays up with no OSM bridge (settle_unbridged)."""
    from .binio import scene_to_lonlat
    from .paths import REPORTS
    lines = ["# Expressways and ramps with no OSM bridge", "",
             "Generated by `pipeline terrain` (terrain.settle_unbridged; rule in `config.TERRAIN_SETTLE`). "
             f"Brought down to the ground, or to the slope up to a structure: {settled:,} samples ({settled * step / 1000:.1f} km).", "",
             f"Kept up with no OSM bridge, because a line crosses beneath or the LiDAR measured a deck: {len(rows)} places. "
             "Each may be a bridge OSM is missing, or a crossing our lines have in the wrong order.", "",
             "| roads index | lat, lon | length (m) | up (m) | crossing beneath | measured deck |", "|---:|---|---:|---:|---|---|"]
    for r in sorted(rows, key=lambda r: -r["up_m"]):
        lo, la = scene_to_lonlat(np.array([r["x"]]), np.array([r["y"]]))
        lines.append(f"| {r['i']} | {float(la[0]):.5f}, {float(lo[0]):.5f} | {r['length_m']:.0f} | {r['up_m']:.1f} | "
                     f"{'yes' if r['crossing'] else ''} | {'yes' if r['deck'] else ''} |")
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "terrain_settle.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def under_first(roads: list[dict], road_cls: np.ndarray, lines: list, tree, at, layers, cosmax: float) -> int:
    """Where a ramp and an expressway or another ramp cross the wrong way round, the one OSM has on the lower layer as
    high as the other or over it (`at` and `layers` as in lift_ramps), the lower one is brought down first: to a
    clearance under the upper, or to the ground, coming back up at TERRAIN_DECK_END_GRADE. Left as it is where that
    would reach the line's end. Returns the crossings put right."""
    import shapely
    g, clear, end_m = config.TERRAIN_DECK_END_GRADE, config.TERRAIN_BRIDGE_CLEAR_M["road"], config.TERRAIN_RAMP_CROSS_END_M
    n = 0
    for k, r in enumerate(roads):
        for o in tree.query(lines[k], predicate="intersects"):
            e = roads[o]
            if o <= k or 6 not in (road_cls[r["i"]], road_cls[e["i"]]):
                continue
            for p in shapely.get_parts(lines[k].intersection(lines[o])):
                if p.geom_type != "Point":
                    continue
                (vr, rx, ry), (ve, ex, ey) = at(r, p), at(e, p)
                lr, le = layers(r, vr, (rx, ry), e, ve, (ex, ey))
                up, vu, dn, vd = (r, vr, e, ve) if lr > le else (e, ve, r, vr)
                if lr == le or abs(rx * ex + ry * ey) > cosmax or dn["tunnel"].any() or up["tunnel"][vu] \
                        or min(up["ss"][vu], up["ss"][-1] - up["ss"][vu], dn["ss"][vd], dn["ss"][-1] - dn["ss"][vd]) < end_m \
                        or dn["z"][vd] < up["z"][vu] - 1.0 or dn["z"][vd] <= dn["h"][vd] + 1.0:
                    continue
                most = max(up["z"][vu] - clear, dn["h"][vd]) + g * np.abs(dn["ss"] - dn["ss"][vd])
                z = np.maximum(np.minimum(dn["z"], most), np.minimum(dn["h"], dn["z"]))
                if max(dn["z"][0] - z[0], dn["z"][-1] - z[-1]) > 0.5:
                    continue
                dn["z"], dn["zc"] = z, np.minimum(dn["zc"], z)
                n += 1
    return n


def lift_ramps(res: list[dict], road_cls: np.ndarray, chains: list[dict]) -> tuple[int, int]:
    """Where a ramp (cls 6) crosses an expressway or another ramp less than TERRAIN_BRIDGE_CLEAR_M["road"] apart in
    height (or in a tunnel the dip rule cut, under a line that is not), one goes over the other (TERRAIN_RAMP_CROSS_*):
    the one OSM puts on the higher layer at the crossing (crossing_layers), else the ramp, unless it already runs half a
    clearance or more under the expressway, else the higher of two ramps. It is lifted to clear the other by TERRAIN_BRIDGE_CLEAR_M["road"], reached at
    TERRAIN_DECK_END_GRADE from both sides, and the other is on or over the ground there: a ramp never runs as a tunnel
    under an expressway without an OSM tunnel. An OSM tunnel on either keeps its heights, and so does a crossing within
    TERRAIN_RAMP_CROSS_END_M of a line's end (a junction) or one whose lift would reach a line's end. Returns the
    crossings changed and those left."""
    import shapely
    from shapely import STRtree
    g, clear = config.TERRAIN_DECK_END_GRADE, config.TERRAIN_BRIDGE_CLEAR_M["road"]
    cosmax = math.cos(math.radians(config.TERRAIN_RAMP_CROSS_DEG))
    roads = [r for r in res if r["which"] == 0 and road_cls[r["i"]] in (1, 6)]
    lines = [shapely.LineString(np.c_[r["xs"], r["ys"]]) for r in roads]
    tree = STRtree(lines)

    def at(r: dict, p) -> tuple[int, float, float]:
        v = int(np.argmin(np.hypot(r["xs"] - p.x, r["ys"] - p.y)))
        a, b = max(v - 1, 0), min(v + 1, len(r["xs"]) - 1)
        dx, dy = r["xs"][b] - r["xs"][a], r["ys"][b] - r["ys"][a]
        nn = math.hypot(dx, dy) or 1.0
        return v, dx / nn, dy / nn

    def layers(*a) -> tuple[int, int]:
        return crossing_layers(*a, chains)

    def surface(r: dict, v: int) -> None:
        """The dip rule's tunnel through v brought up onto the ground."""
        if not r["tunnel"][v] or r["c"][v] == 2:
            return
        a = b = v
        while a > 0 and r["tunnel"][a - 1] and r["c"][a - 1] != 2:
            a -= 1
        while b + 1 < len(r["z"]) and r["tunnel"][b + 1] and r["c"][b + 1] != 2:
            b += 1
        k = slice(a, b + 1)
        r["z"][k] = np.maximum(r["z"][k], r["h"][k]); r["zc"][k] = np.minimum(r["zc"][k], r["z"][k])
        r["tunnel"][k] = False; r["under"][k] = False

    changed = kept = 0
    under_first(roads, road_cls, lines, tree, at, layers, cosmax)
    for k, r in enumerate(roads):
        if road_cls[r["i"]] != 6:
            continue
        for o in tree.query(lines[k], predicate="intersects"):
            e = roads[o]
            if o == k or (road_cls[e["i"]] == 6 and o < k):
                continue   # two ramps: once
            for p in shapely.get_parts(lines[k].intersection(lines[o])):
                if p.geom_type != "Point":
                    continue
                vr, rx, ry = at(r, p)
                ve, ex_, ey = at(e, p)
                end_m = config.TERRAIN_RAMP_CROSS_END_M
                if abs(rx * ex_ + ry * ey) > cosmax or min(r["ss"][vr], r["ss"][-1] - r["ss"][vr]) < end_m \
                        or min(e["ss"][ve], e["ss"][-1] - e["ss"][ve]) < end_m:
                    continue   # merging, or a junction at a line's end
                if r["c"][vr] == 2 or e["c"][ve] == 2:
                    kept += 1
                    continue   # OSM puts one in a tunnel
                if abs(r["z"][vr] - e["z"][ve]) >= clear - 0.01 and not (r["tunnel"][vr] or e["tunnel"][ve]):
                    continue   # already apart
                lr, le = layers(r, vr, (rx, ry), e, ve, (ex_, ey))
                if lr != le:
                    up, vu, dn, vd = (r, vr, e, ve) if lr > le else (e, ve, r, vr)
                elif road_cls[e["i"]] == 1 and r["z"][vr] > e["z"][ve] - clear / 2:
                    up, vu, dn, vd = r, vr, e, ve
                else:
                    up, vu, dn, vd = (r, vr, e, ve) if r["z"][vr] >= e["z"][ve] else (e, ve, r, vr)
                top = max(dn["z"][vd], dn["h"][vd]) + clear
                zz = top - g * np.abs(up["ss"] - up["ss"][vu])
                win = zz >= up["h"] - 0.05
                if any(win[v] and zz[v] > up["z"][v] + 0.5 for v in (0, len(zz) - 1)):
                    kept += 1
                    continue   # no room to come down before the line's end, where it meets another
                surface(dn, vd)
                up["z"] = np.where(win, np.maximum(up["z"], zz), up["z"])
                up["zc"] = np.where(win, np.minimum(up["zc"], up["h"]), up["zc"])
                up["tunnel"] = up["tunnel"] & ~win
                up["under"] = up["under"] & ~win
                changed += 1
    return changed, kept


def surface_ramp_cuts(res: list[dict], road_cls: np.ndarray, over, over_road: np.ndarray) -> int:
    """A ramp (cls 6) in a tunnel the dip rule cut (no OSM tunnel) that no road or track crosses (`over`, an STRtree of
    every road and rail line; `over_road`, each one's roads index, -1 for rail) runs on the ground there instead: the
    rise is a bank beside it, not a line over it. Returns the runs brought up."""
    import shapely
    n_up = 0
    for r in res:
        if r["which"] != 0 or road_cls[r["i"]] != 6:
            continue
        t = r["tunnel"] & (r["c"] != 2)
        v = 0
        while v < len(t):
            if not t[v]:
                v += 1
                continue
            w = v
            while w + 1 < len(t) and t[w + 1]:
                w += 1
            run = shapely.LineString(np.c_[r["xs"][v:w + 1], r["ys"][v:w + 1]]) if w > v else shapely.Point(r["xs"][v], r["ys"][v])
            hit = [k for k in over.query(run, predicate="intersects") if over_road[k] != r["i"]]   # not its own centerline
            if not any(over.geometries[k].crosses(run) for k in hit):
                k = slice(v, w + 1)
                r["z"][k] = np.maximum(r["z"][k], r["h"][k]); r["zc"][k] = np.minimum(r["zc"][k], r["z"][k])
                r["tunnel"][k] = False; r["under"][k] = False
                n_up += 1
            v = w + 1
    return n_up


AT_GRADE_FILE = MANUAL / "osm_structures_at_grade.yaml"


def at_grade_ids() -> set[int]:
    """data/manual/osm_structures_at_grade.yaml: OSM bridge ways that a survey shows on the ground."""
    if not AT_GRADE_FILE.exists():
        return set()
    import yaml
    return {int(e["osm_id"]) for e in (yaml.safe_load(AT_GRADE_FILE.read_text(encoding="utf-8")) or {}).get("entries") or []}


def track_at_grade(pts: np.ndarray) -> np.ndarray:
    """How far each point is from the nearest running track that OSM has on the ground: data/manual/rail_running.geojson
    less its tunnels and the ways tagged as bridges. Infinite where there is no such file."""
    import shapely
    from . import rail_gaps
    from .geom import to_scene_xy
    if not rail_gaps.PATH.exists():
        return np.full(len(pts), np.inf)
    g = rail_gaps.running_track()
    up = {e["id"] for e in json.loads((RAW / "osm_structures.json").read_text(encoding="utf-8"))["elements"]
          if e.get("tags", {}).get("bridge") not in (None, "no")} - at_grade_ids()
    lines = to_scene_xy(g.geometry).values[~g["osm_id"].isin(up).to_numpy() & (g["tunnel_m"] == 0).to_numpy()]
    if not len(lines):
        return np.full(len(pts), np.inf)
    tree = shapely.STRtree(lines)
    return shapely.distance(pts, lines[tree.nearest(pts)])


def other_tracks_bridge(line: np.ndarray, bridge: np.ndarray, on: np.ndarray, d: np.ndarray, own: np.ndarray) -> np.ndarray:
    """Of a rail line's samples near a bridge, those where the bridge carries another track (Wayne Junction: the low
    freight track beside the platforms' bridges). `on`: the sample is alongside the bridge, not past its ends; `d`: how
    far the bridge is; `own`: how far the nearest track at grade is. A bridge is the line's own where any sample
    alongside it has no track at grade TERRAIN_RAIL_OWN_M nearer than the bridge; past its ends the track is at grade by
    rights, so there the line's samples alongside decide; a line with none (a piece that starts where the bridge ends)
    keeps the bridge, whose approach it is."""
    far = own + config.TERRAIN_RAIL_OWN_M < d
    key = line.astype(np.int64) * (int(bridge.max(initial=0)) + 1) + bridge
    _, k = np.unique(key, return_inverse=True)
    n_on, n_own = np.bincount(k, on), np.bincount(k, on & ~far)
    return (n_on[k] > 0) & (n_own[k] == 0)


def rail_own(cosang: np.ndarray, rway: np.ndarray, railroad: np.ndarray) -> np.ndarray:
    """Which of a rail line's nearby OSM structures can be its own: one that runs its way within
    TERRAIN_RAIL_MATCH_ANGLE_DEG (track curves gently, so a wider angle is a structure that crosses it) and, for a
    railroad, is no trolley's or subway's (TERRAIN_RAILROAD_NOT_ON). `cosang`: the cosine of the angle between the two;
    `rway`: the structure's `railway`; `railroad`: the line is a railroad."""
    return (cosang >= math.cos(math.radians(config.TERRAIN_RAIL_MATCH_ANGLE_DEG))) & \
        ~(railroad & np.isin(rway.astype(str), config.TERRAIN_RAILROAD_NOT_ON))


def street_structures_js() -> dict | None:
    """The city streets' OSM bridges and tunnels (osm_street_bridges.json, osm_street_tunnels.json) as one Overpass
    answer, or None when neither is fetched."""
    els, any_ = [], False
    for f in ("osm_street_bridges.json", "osm_street_tunnels.json"):
        if (RAW / f).exists():
            any_ = True
            els += json.loads((RAW / f).read_text()).get("elements", [])
    return {"elements": els} if any_ else None


def level_at(marks: list[tuple[float, float]], t: float, clear: float) -> float:
    """How many clearances (of `clear` metres each) a bridge stands over the ground at `t` along it: one, and at each
    crossing in `marks` (its place along the bridge, the clearances there) as many as it needs there, easing off from
    the crossing both ways at the approach grade."""
    return max([1.0] + [n - config.TERRAIN_APPROACH_GRADE * abs(t - at) / clear for at, n in marks])


def layer_at(c: dict, p) -> int:
    """The OSM layer of a bridge chain at a point: that of its way nearest there (`ways`; a chain joins ways of several)."""
    ways = c.get("ways")
    return min(ways, key=lambda q: q[0].distance(p))[1] if ways else c["layer"]


def way_at(c: dict, p):
    """The OSM way of a bridge chain nearest a point (`ways`), or None where the chain keeps none."""
    ways = c.get("ways")
    return min(ways, key=lambda q: q[0].distance(p))[0] if ways else None


def crossing_layers(r: dict, vr: int, ur: tuple, e: dict, ve: int, ue: tuple, chains: list[dict]) -> tuple[int, int]:
    """The OSM layers of two lines where they cross, at the samples `vr` and `ve`, whose unit directions there are `ur`
    and `ue`: that of the bridge each is matched to, 0 off a bridge. A line on the ground within reach of the bridge it
    passes under is matched to that bridge too; where both are matched to one OSM way, the bridge is the one's that
    runs more nearly along it, and the other is off it."""
    import shapely
    p = shapely.Point((r["xs"][vr] + e["xs"][ve]) / 2, (r["ys"][vr] + e["ys"][ve]) / 2)
    on = [chains[q["ch"][v]] if q["c"][v] == 1 and q["ch"][v] >= 0 else None for q, v in ((r, vr), (e, ve))]
    out = [layer_at(c, p) if c is not None else 0 for c in on]
    if on[0] is not None and on[1] is not None:
        w = way_at(on[0], p)
        if w is not None and w is way_at(on[1], p):
            t = w.project(p)
            a, b = w.interpolate(max(t - 5, 0)), w.interpolate(min(t + 5, w.length))
            along = [abs(u[0] * (b.x - a.x) + u[1] * (b.y - a.y)) for u in (ur, ue)]
            out[0 if along[0] < along[1] else 1] = 0
    return out[0], out[1]


def deck_levels(chains: list[dict]) -> list[list[tuple[float, float]]]:
    """Where each bridge chain crosses over a bridge of a lower OSM layer: (metres along it, clearances over the ground
    there: one more than the lower bridge has at that place, never more than its own layer), for level_at. OSM's layer
    only says which of two crossing ways is on top: a ramp on layer 3 beside bridges it does not cross stands no higher
    for it. The layers compared are those of the two ways that cross (`ways`), as a chain joins ways of several layers.
    A crossing is where the two lines meet more than TERRAIN_MATCH_ANGLE_DEG apart; a ramp that leaves a bridge at a
    narrow angle does not cross it."""
    import shapely
    sn = math.sin(math.radians(config.TERRAIN_MATCH_ANGLE_DEG))
    idx = [k for k, c in enumerate(chains) if c["st"] == 1]
    out: list[list[tuple[float, float]]] = [[] for _ in chains]
    if not idx:
        return out
    tree = shapely.STRtree([chains[k]["geom"] for k in idx])

    def way(g, p):
        t = g.project(p)
        a, b = g.interpolate(max(t - 3, 0)), g.interpolate(min(t + 3, g.length))
        u = np.array([b.x - a.x, b.y - a.y])
        return u / max(float(np.hypot(*u)), 1e-9)

    over = []   # (upper chain, metres along it, lower chain, metres along that)
    for k in idx:
        g = chains[k]["geom"]
        for j in sorted({idx[q] for q in tree.query(g, predicate="intersects")} - {k}):
            low = chains[j]["geom"]
            for p in shapely.get_parts(g.intersection(low)):
                if p.geom_type == "Point" and layer_at(chains[k], p) > layer_at(chains[j], p):
                    u, w = way(g, p), way(low, p)
                    if abs(float(u[0] * w[1] - u[1] * w[0])) >= sn:
                        over.append((k, g.project(p), j, low.project(p)))
    for _ in range(max(chains[k]["layer"] for k in idx)):   # a bridge over a bridge over a bridge
        new = [[] for _ in chains]
        for k, t, j, tj in over:
            clear = config.TERRAIN_BRIDGE_CLEAR_M["rail" if chains[j].get("kind") == "rail" else "road"]
            new[k].append((t, min(float(chains[k]["layer"]), level_at(out[j], tj, clear) + 1.0)))
        out = new
    return out


def goes_on(c, other, p, reach_m: float = 6.0) -> bool:
    """Whether the bridge or tunnel `other`, which touches the end `p` of `c`, goes on past it: some part of it leaves
    `p` away from the side `c` lies on."""
    def ways(g):
        t = g.project(p)
        for a in (max(t - reach_m, 0.0), min(t + reach_m, g.length)):
            q = g.interpolate(a)
            v = np.array([q.x - p.x, q.y - p.y])
            if abs(a - t) > 1.0:
                yield v / max(float(np.hypot(*v)), 1e-9)
    own = next(ways(c), None)
    return own is None or any(float(own @ v) <= 0.0 for v in ways(other))


def on_bridge(c, way) -> bool:
    """Whether the bridge `c` is on the river bridge `way`, or leaves it (a ramp that starts on it), and does not only
    pass under or over it, as I-95 passes under the Ben Franklin Bridge: some part of it runs along the way, or one of
    its ends is there."""
    from shapely.geometry import Point
    return c.intersection(way.buffer(0.5)).length > 5.0 or any(way.distance(Point(q)) <= 1.0 for q in (c.coords[0], c.coords[-1]))


def runs_along(c, other) -> bool:
    """Whether the line `c` runs the way `other` does beside it: the straight line between its ends within
    TERRAIN_BRIDGE_ALONG_DEG of the one between the points of `other` nearest them."""
    from shapely.geometry import Point
    a, b = Point(c.coords[0]), Point(c.coords[-1])
    q, w = (other.interpolate(other.project(p)) for p in (a, b))
    u, v = np.array([b.x - a.x, b.y - a.y]), np.array([w.x - q.x, w.y - q.y])
    n = float(np.hypot(*u) * np.hypot(*v))
    return n > 1e-9 and abs(float(u @ v)) / n >= math.cos(math.radians(config.TERRAIN_BRIDGE_ALONG_DEG)) \
        and np.hypot(*v) > 0.5 * np.hypot(*u)


def _structure_chains(js: dict, street_js: dict | None = None):
    """OSM bridge and tunnel ways, joined end to end into chains per (kind, structure): kind 'road' (expressways and
    their ramps), 'rail', or 'street' (city streets' bridges and tunnels, from `street_js`: osm_street_bridges.json and
    osm_street_tunnels.json, street_structures_js), structure 1 bridge or 2 tunnel; each
    chain with its layer and which of its two ends is free (no other chain of the same kind and structure touches it:
    an abutment or a portal). A street chain that runs along an expressway's is left out: that one carries it."""
    import shapely
    from shapely import line_merge, get_parts
    from collections import Counter
    from shapely.geometry import LineString, MultiLineString
    from .geom import to_scene_xy
    import geopandas as gpd
    rows = []
    elements = js.get("elements", []) + [dict(e, _street=True) for e in (street_js or {}).get("elements", [])]
    at_grade = at_grade_ids()
    for e in elements:
        t, g = e.get("tags", {}), e.get("geometry")
        if not g or len(g) < 2 or e.get("id") in at_grade:
            continue
        if e.get("_street"):
            # a street's bridge (a ford, low_water_crossing, has no deck) or its tunnel under the ground
            kind = "street" if t.get("highway") in config.OSM_STREET_BRIDGE_HIGHWAYS and (
                t.get("bridge") not in (None, "no", "low_water_crossing") or t.get("tunnel") == "yes") else None
        else:
            kind = "rail" if t.get("railway") in config.OSM_STRUCTURE_RAILWAYS else \
                "road" if t.get("highway") in config.OSM_STRUCTURE_HIGHWAYS else None
        if kind is None:
            continue
        if t.get("bridge") not in (None, "no"):
            st = 1
        elif t.get("tunnel") not in (None, "no") or t.get("covered") not in (None, "no"):
            st = 2
        else:
            continue   # a layer tag alone: OSM says nothing about a structure here
        try:
            layer = int(float(t.get("layer", 1 if st == 1 else -1)))
        except ValueError:
            layer = 1 if st == 1 else -1
        nm = str(t.get("name") or t.get("bridge:name") or "").replace("–", "-").replace("—", "-")
        rows.append({"kind": kind, "st": st, "layer": layer, "subway": t.get("railway") == "subway", "name": nm,
                     "rway": t.get("railway"), "passage": t.get("tunnel") == "building_passage",
                     "link": str(t.get("highway", "")).endswith("_link"),
                     "geometry": LineString([(p["lon"], p["lat"]) for p in g])})
    gdf = gpd.GeoDataFrame(rows, crs=config.CRS_OUT)
    gdf["geometry"] = to_scene_xy(gdf.geometry).values
    chains = []
    from shapely import STRtree as _Tree
    from shapely.geometry import Point
    for (kind, st), grp in gdf.groupby(["kind", "st"]):
        merged = get_parts(line_merge(MultiLineString(list(grp.geometry.values))))
        tree = _Tree(merged)
        for i, c in enumerate(merged):
            free = []
            for j in (0, 1):
                # touches another chain's end, or lies on another chain's middle (a ramp joining a viaduct), and that
                # chain goes on from there: two bridges side by side whose tracks meet at a switch on the bank end there
                p = Point(c.coords[0 if j == 0 else -1])
                near = tree.query(p, predicate="dwithin", distance=1.0)
                free.append(not any(k != i and goes_on(c, merged[k], p) for k in near))
            hit = grp[grp.intersects(c.buffer(0.5))]
            names = [n for n in set(hit["name"]) if n in config.TERRAIN_RIVER_BRIDGE_CLEARANCE_FT
                     and any(on_bridge(c, g) for g in hit.geometry[hit["name"] == n])] \
                if st == 1 and kind != "street" else []
            # a ramp's structure: every way along the chain is a ramp (highway=*_link)
            own = grp[grp.within(c.buffer(0.5))]
            rw = Counter(own["rway"].dropna()) if len(own) else Counter()
            chains.append({"kind": kind, "st": st, "geom": c, "free": free,
                           "rway": rw.most_common(1)[0][0] if rw else None,
                           "passage": bool(len(own)) and bool(own["passage"].all()),
                           "own_names": frozenset(n for n in own["name"] if isinstance(n, str) and n) if len(own) else frozenset(),
                           "link": bool(len(own)) and bool(own["link"].all()),
                           "layer": int(hit["layer"].abs().max()) if len(hit) else 1,
                           "ways": list(zip(own.geometry, own["layer"].astype(int))),
                           "names": frozenset(n for n in hit["name"] if isinstance(n, str) and n),
                           "bname": max(names, key=lambda n: config.TERRAIN_RIVER_BRIDGE_CLEARANCE_FT[n]) if names else None})
    # a street's bridge that runs along an expressway's bridge is carried by that one
    roads = [c["geom"] for c in chains if c["kind"] == "road" and c["st"] == 1]
    if roads:
        band = shapely.union_all([g.buffer(config.TERRAIN_MATCH_M["road"]) for g in roads])
        chains = [c for c in chains if c["kind"] != "street" or c["geom"].intersection(band).length < 0.5 * c["geom"].length]
    # a bridge chain that runs alongside a named river bridge is on it (PATCO's track on the Ben Franklin Bridge is
    # tagged with the line's name only); a short one across it, all within reach of it, is not (I-95 and the El under it)
    for c in chains:
        if c["st"] != 1 or c["bname"]:
            continue
        for o in chains:
            if o["bname"] and runs_along(c["geom"], o["geom"]) and \
                    c["geom"].intersection(o["geom"].buffer(config.TERRAIN_MATCH_M["rail"])).length > 0.5 * c["geom"].length:
                c["bname"] = o["bname"]
                break
    return chains


def _sample(p: np.ndarray, step: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """A polyline followed every `step` (at most): x, y, and distance along it, keeping its vertices."""
    seg = np.hypot(*np.diff(p, axis=0).T)
    k = np.maximum(1, np.ceil(seg / step).astype(int))
    xs, ys, ss = [p[0, 0]], [p[0, 1]], [0.0]
    acc = 0.0
    for j in range(len(seg)):
        t = np.arange(1, k[j] + 1) / k[j]
        xs.extend(p[j, 0] + (p[j + 1, 0] - p[j, 0]) * t)
        ys.extend(p[j, 1] + (p[j + 1, 1] - p[j, 1]) * t)
        ss.extend(acc + seg[j] * t)
        acc += seg[j]
    return np.array(xs), np.array(ys), np.array(ss)


def _strokes(segs: dict[int, np.ndarray], max_turn_deg: float, snap_m: float = 0.0) -> list[list[tuple[int, bool]]]:
    """Street segments joined end to end where one runs on from another turning less than `max_turn_deg` (at each
    joint the straightest pairs first, each end used once): each stroke a list of (segment, reversed). With `snap_m`,
    ends within that distance of each other are one joint (the centerline leaves small gaps: Market Street mid-river)."""
    from collections import defaultdict
    cosmin = math.cos(math.radians(max_turn_deg))
    nodes = defaultdict(list)
    key = lambda a: (round(a[0] * 2), round(a[1] * 2))   # noqa: E731
    if snap_m > 0 and segs:
        from scipy.spatial import cKDTree
        ends = np.array([q[k] for q in segs.values() for k in (0, -1)])
        root = list(range(len(ends)))
        def find(u):
            while root[u] != u:
                root[u] = root[root[u]]; u = root[u]
            return u
        for u, v in cKDTree(ends).query_pairs(snap_m):
            root[find(u)] = find(v)
        cl = {key(e): find(u) for u, e in enumerate(ends)}
        key = lambda a: cl[(round(a[0] * 2), round(a[1] * 2))]   # noqa: E731
    for i, q in segs.items():
        for end, a, b in ((0, q[0], q[1]), (1, q[-1], q[-2])):
            d = a - b
            nodes[key(a)].append((i, end, d / (np.hypot(*d) or 1.0)))
    link = {}
    for lst in nodes.values():
        if len(lst) < 2:
            continue
        pairs = sorted(((-float(lst[x][2] @ lst[y][2]), x, y) for x in range(len(lst)) for y in range(x + 1, len(lst))
                        if lst[x][0] != lst[y][0]), reverse=True)
        used = set()
        for c, x, y in pairs:
            if c < cosmin or x in used or y in used:
                continue
            used |= {x, y}
            link[lst[x][:2]] = lst[y][:2]
            link[lst[y][:2]] = lst[x][:2]
    seen, strokes = set(), []
    for i in segs:
        if i in seen:
            continue
        cur, cend = i, 0   # back to the stroke's first segment, entered at `cend`
        for _ in range(len(segs)):
            if (cur, cend) not in link:
                break
            nxt, nend = link[(cur, cend)]
            if nxt == i:
                break
            cur, cend = nxt, 1 - nend
        stroke = []
        while cur not in seen:
            seen.add(cur)
            stroke.append((cur, cend == 1))
            if (cur, 1 - cend) not in link:
                break
            cur, cend = link[(cur, 1 - cend)]
        strokes.append(stroke)
    return strokes


def _deck_spine(c0: int, chains: list[dict], members: list[int]):
    """The deck a chain is part of: the chain, continued through each end that is not free along the straightest of
    the `members` chains that starts there (within 60 degrees), and so on until a free end. A branch off to the side (a
    ramp) is left out. Returns the spine, a LineString from one end of the deck to the other."""
    from shapely.geometry import LineString
    used = {c0}

    def walk(pt, d):
        out = []
        for _ in range(64):
            best, bc, brev = None, 0.5, False
            for j in members:
                if j in used:
                    continue
                cs = chains[j]["geom"].coords
                for rev, a, b in ((False, cs[0], cs[1]), (True, cs[-1], cs[-2])):
                    if math.hypot(a[0] - pt[0], a[1] - pt[1]) > 1.0:
                        continue
                    vx, vy = b[0] - a[0], b[1] - a[1]
                    cosv = (vx * d[0] + vy * d[1]) / (math.hypot(vx, vy) or 1.0)
                    if cosv > bc:
                        best, bc, brev = j, cosv, rev
            if best is None:
                break
            used.add(best)
            cs = list(chains[best]["geom"].coords)
            if brev:
                cs = cs[::-1]
            out.extend(cs[1:])
            a, pt = cs[-2], cs[-1]
            d = ((pt[0] - a[0]) / (math.hypot(pt[0] - a[0], pt[1] - a[1]) or 1.0),
                 (pt[1] - a[1]) / (math.hypot(pt[0] - a[0], pt[1] - a[1]) or 1.0))
            if chains[best]["free"][0 if brev else 1]:
                break
        return out

    c = chains[c0]
    cs = list(c["geom"].coords)
    unit = lambda a, b: ((b[0] - a[0]) / (math.hypot(b[0] - a[0], b[1] - a[1]) or 1.0),   # noqa: E731
                         (b[1] - a[1]) / (math.hypot(b[0] - a[0], b[1] - a[1]) or 1.0))
    head = [] if c["free"][0] else walk(cs[0], unit(cs[1], cs[0]))
    tail = [] if c["free"][1] else walk(cs[-1], unit(cs[-2], cs[-1]))
    return LineString(head[::-1] + cs + tail)


RAISED_FILE = MANUAL / "raised_rail_dates.yaml"
FAR_YEAR = 1e4   # a profile ring's `from` and `until` where the line's own dates decide
YEAR_EPS = 0.01  # years closer than this are one (the rail layer stores its dates as float32)


def steel_viaducts() -> list[list[float]]:
    """The places (x0, y0, x1, y1 in scene metres) where a source says a raised line's viaduct is of steel
    (raised_rail_dates.yaml `structure`): a raised rail run with its middle in one takes the El's columns
    (scene/elevated.ts railStructures)."""
    from .binio import lonlat_to_scene
    out = []
    for e in load_raised_dates():
        if e.get("structure") == "steel" and e.get("status") != "needs_check":
            for w in e["where"]:
                x, y = lonlat_to_scene(np.array(w["bbox"][0::2]), np.array(w["bbox"][1::2]))
                out.append([round(float(v), 1) for v in (x[0], y[0], x[1], y[1])])
    return out


def load_raised_dates() -> list[dict]:
    """data/manual/raised_rail_dates.yaml: when each raised rail run's structure came into use."""
    if not RAISED_FILE.exists():
        return []
    import yaml
    return (yaml.safe_load(RAISED_FILE.read_text(encoding="utf-8")) or {}).get("entries") or []


def raised_runs(ss: np.ndarray, z: np.ndarray, up: np.ndarray) -> list[tuple[int, int, int]]:
    """A profile's raised runs, as (a, b, mid): each stretch more than TERRAIN_RAISED_RUN_M over the upper ground `up`
    for TERRAIN_RAISED_RUN_MIN_M or more, widened [a, b] on both sides while the line stands more than
    TERRAIN_RAISED_FOOT_M over the ground (its ramps); `mid` is the vertex at the middle of the raised stretch itself.
    Runs whose ramps meet are one run."""
    d = z - up
    hi = d > config.TERRAIN_RAISED_RUN_M
    n, runs, v = len(ss), [], 0
    while v < n:
        if not hi[v]:
            v += 1
            continue
        w = v
        while w + 1 < n and hi[w + 1]:
            w += 1
        if ss[w] - ss[v] >= config.TERRAIN_RAISED_RUN_MIN_M:
            a, b = v, w
            while a > 0 and d[a - 1] > config.TERRAIN_RAISED_FOOT_M:
                a -= 1
            while b + 1 < n and d[b + 1] > config.TERRAIN_RAISED_FOOT_M:
                b += 1
            mid = int(np.searchsorted(ss, (ss[v] + ss[w]) / 2))
            if runs and a <= runs[-1][1]:
                runs[-1] = (runs[-1][0], max(runs[-1][1], b), runs[-1][2])
            else:
                runs.append((a, b, mid))
        v = w + 1
    return runs


def raised_periods(start: float, end: float, dated: list[tuple[int, float]]) -> list[tuple[float, float, list[int]]]:
    """The periods [from, until) a rail line's profile is drawn in, given its dated raised runs as (run, year), each with
    the runs drawn at grade in it: those whose structure is not yet in use. A run dated at or before the line's start
    was built with the line (to YEAR_EPS). Empty where nothing changes (the profile as it is, for the line's whole
    life). The first period starts and the last ends at FAR_YEAR, so the line's own dates still decide."""
    ys = sorted({y for _, y in dated if start + YEAR_EPS < y < end})
    bounds = [-FAR_YEAR] + ys + [FAR_YEAR]
    out = [(f, u, sorted(j for j, y in dated if y >= min(u, end))) for f, u in zip(bounds[:-1], bounds[1:])]
    return [] if len(out) == 1 and not out[0][2] else out


def _in_bbox(lon: float, lat: float, entry: dict) -> bool:
    return any(w["bbox"][0] <= lon <= w["bbox"][2] and w["bbox"][1] <= lat <= w["bbox"][3] for w in entry["where"])


def before_forks(roads: dict) -> np.ndarray:
    """The roads layer's vertices as they lay before the forks moved them (network.BEFORE_FORKS). A road's bridge, its
    surveyed deck, and the piece it runs on into are all found by place, and a fork sets the ends of one road's pieces
    metres apart across it, so along the lines drawn a deck would break in two at each fork."""
    from .network import BEFORE_FORKS
    p = SCENE / BEFORE_FORKS
    if not p.exists():
        raise SystemExit(f"terrain: {BEFORE_FORKS} is missing; run `pipeline network` first")
    d = np.load(p)
    if not np.array_equal(d["startIndices"], roads["startIndices"]):
        raise SystemExit(f"terrain: {BEFORE_FORKS} does not match the roads layer; run `pipeline network` first")
    return d["positions"].reshape(-1, 2)


def to_drawn(res: list[dict], roads: dict, ground) -> int:
    """Each road of `res` moved from its line before the forks to the one drawn, its heights with it: a deck keeps its
    height, and a road on the ground takes the ground's under the line drawn, the more so the nearer it is to it
    (TERRAIN_CARRY_CLEAR_M), but nothing of a wall beside it (TERRAIN_CARRY_MOST_M). Returns how many moved."""
    si, new, old = roads["startIndices"], roads["positions"], before_forks(roads)
    n = 0
    for r in res:
        if r["which"] != 0:
            continue
        a, b = int(si[r["i"]]), int(si[r["i"] + 1])
        p, q = old[a:b].astype(np.float64), new[a:b].astype(np.float64)
        if np.abs(p - q).max() < 0.01:
            continue
        s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]          # samples keep the line's vertices (_sample)
        at = r["ss"] * (s[-1] / max(float(r["ss"][-1]), 1e-9))
        xs, ys = r["xs"] + np.interp(at, s, q[:, 0] - p[:, 0]), r["ys"] + np.interp(at, s, q[:, 1] - p[:, 1])
        h = ground(xs, ys)
        near = np.clip(1.0 - np.abs(r["z"] - r["h"]) / config.TERRAIN_CARRY_CLEAR_M, 0.0, 1.0)
        dz = (h - r["h"]) * near
        dz[np.abs(dz) > config.TERRAIN_CARRY_MOST_M] = 0.0
        r["z"], r["zc"] = r["z"] + dz, r["zc"] + dz
        # a moved road still in the air is a bridge there, whatever found its deck: moved over a tunnel's mouth, it would
        # otherwise be taken for a road in the cut and lowered to its floor (portals.build)
        r["c"][(r["z"] - h > config.TERRAIN_CARRY_CLEAR_M) & ~r["tunnel"] & (r["c"] == 0)] = 1
        r["xs"], r["ys"], r["h"] = xs, ys, h
        r["ss"] = np.r_[0.0, np.cumsum(np.hypot(np.diff(xs), np.diff(ys)))]
        n += 1
    return n


def profiles() -> None:
    """The profile of every expressway, ramp, and rail line: each followed every TERRAIN_PATH_STEP_M with its own z.
    OSM's bridges and tunnels decide where the line leaves the ground; the dip rule covers the rest. Writes the
    terrain_profiles layer (data/scene) and reports/terrain_profiles.md."""
    import shapely
    from shapely import STRtree
    from .binio import scene_to_lonlat, write_layer
    from .paths import REPORTS

    def layer(name):
        """A layer, the roads as they lay before the forks moved them (before_forks)."""
        meta, a = _layer(name)
        return meta, {**a, "positions": before_forks(a)} if name == "roads" else a

    m = json.loads((OUT / "ground5.json").read_text())
    today = np.load(OUT / "terrain_dated.npz")["today"]
    js = json.loads((RAW / "osm_structures.json").read_text())
    chains = _structure_chains(js, street_structures_js())
    step = config.TERRAIN_PATH_STEP_M
    # the river bridges: water level (the lowest ground under the bridge's chains, which 3DEP draws flat over water),
    # deck peak, and land abutments
    # and, where the City's LiDAR measured the deck (street_decks.npz, ramp_decks.npz), its height along each spine
    river = {}
    from scipy.spatial import cKDTree as _Tree
    dfiles = [np.load(OUT / f) for f in ("street_decks.npz", "ramp_decks.npz") if (OUT / f).exists()]
    survey = (_Tree(np.concatenate([np.c_[d["x"], d["y"]] for d in dfiles])),
              np.concatenate([d["z"] for d in dfiles]).astype(np.float64)) if dfiles else None

    def spine_survey(sp, ends) -> tuple[np.ndarray, np.ndarray] | None:
        if survey is None or sp.length < 2 * step:
            return None
        s = np.linspace(0.0, sp.length, int(sp.length / step) + 1)
        dk = np.full(len(s), np.nan)
        for v, near in enumerate(survey[0].query_ball_point(shapely.get_coordinates(shapely.line_interpolate_point(sp, s)),
                                                            config.TERRAIN_RIVER_DECK_RADIUS_M)):
            if near:
                q = survey[1][near]
                dk[v] = float(np.median(q[q >= q.max() - 1.0]))
        z = deck_along(s, dk, (float(ends[0]), float(ends[1])))
        return None if z is None else (s, z)

    for bn, ft in config.TERRAIN_RIVER_BRIDGE_CLEARANCE_FT.items():
        cs = [c for c in chains if c["bname"] == bn]
        if not cs:
            continue
        ids = [k for k, c in enumerate(chains) if c["bname"] == bn]
        lows = []
        for c in cs:
            g = c["geom"]
            gl = shapely.line_interpolate_point(g, np.linspace(0, g.length, max(2, int(g.length / 10))))
            lows.append(float(ground_bilinear(today, m, shapely.get_x(gl), shapely.get_y(gl)).min()))
        water = min(lows) + WATER_DROP_M
        # the main span: the chains that reach the water. Each, continued along the deck through its joined ends to the
        # free ends (a ramp branching off is not followed), is a spine; the spine's two ends are the land abutments
        main = [k for k, lo in zip(ids, lows) if lo <= water + 1.0]
        spines = []
        for k in main:
            sp = _deck_spine(k, chains, ids)
            e = np.array([sp.coords[0], sp.coords[-1]])
            ze = ground_bilinear(today, m, e[:, 0], e[:, 1])
            spines.append((sp, ze, spine_survey(sp, ze)))
        # a chain off the main span (a ramp onto the bridge) climbs from its own free ends, and never above the deck
        own = {}
        for k in ids:
            if k in main:
                continue
            g = chains[k]["geom"]
            e = np.array([g.coords[0], g.coords[-1]])
            own[k] = [(j, float(z)) for j, z in enumerate(ground_bilinear(today, m, e[:, 0], e[:, 1])) if chains[k]["free"][j]]
        river[bn] = {"water": water, "clear_m": ft * 0.3048, "peak": water + ft * 0.3048 + config.TERRAIN_DECK_DEPTH_M,
                     "spines": spines, "main": set(main), "own": own, "chains": len(cs), "reached": -np.inf, "low": np.inf}

    # a road of any class that runs along a river bridge and reaches the water is its deck (the city centerline has
    # the Ben Franklin Bridge as an arterial); streets under an approach stay on the ground, as they never reach it
    on_river = set()
    if river and (SCENE / "roads.json").exists():
        _, ra = layer("roads")
        rsi, rpos = ra["startIndices"], ra["positions"]
        for bn, rb in river.items():
            band = shapely.union_all([c["geom"].buffer(config.TERRAIN_MATCH_M["road"]) for c in chains
                                      if c["bname"] == bn and c["kind"] == "road"])
            for i in range(len(rsi) - 1):
                q = rpos[rsi[i]:rsi[i + 1]].astype(np.float64)
                if len(q) < 2 or ra["cls"][i] in (1, 6):
                    continue
                ln = shapely.LineString(q)
                if not ln.intersects(band) or ln.intersection(band).length < 0.5 * ln.length:
                    continue
                gl = shapely.line_interpolate_point(ln, np.linspace(0, ln.length, max(2, int(ln.length / 10))))
                if ground_bilinear(today, m, shapely.get_x(gl), shapely.get_y(gl)).min() <= rb["water"] + 1.0:
                    on_river.add(i)
                    rb["roads"] = rb.get("roads", 0) + 1

    # city streets on a bridge (TERRAIN_STREET_*): those near an OSM bridge of a street or of an expressway, and those
    # whose stroke (segments joined across straight joints, so a bridge split into segments is seen whole) has a deep,
    # steep dip that OSM does not tag
    street_pick, street_dip_z, n_strokes, n_water = set(), {}, 0, 0
    if (SCENE / "roads.json").exists():
        _, ra = layer("roads")
        rsi, rpos, rcls = ra["startIndices"], ra["positions"], ra["cls"]
        segs = {i: rpos[rsi[i]:rsi[i + 1]].astype(np.float64) for i in range(len(rsi) - 1)
                if 2 <= rcls[i] <= 5 and rsi[i + 1] - rsi[i] >= 2 and i not in on_river}
        # and those near a street's own OSM tunnel (street_tunnel_floor)
        br = [c["geom"] for c in chains if (c["st"] == 1 and c["kind"] in ("road", "street"))
              or (c["st"] == 2 and c["kind"] == "street")]
        if br and segs:
            ids = list(segs)
            hit = STRtree(br).query([shapely.LineString(segs[i]) for i in ids], predicate="dwithin",
                                    distance=config.TERRAIN_MATCH_M["road"])[0]
            street_pick |= {ids[k] for k in set(hit.tolist())}
        # today's water (TIGER area water) and the street_bridges.yaml crossings, for water_spans
        import yaml
        from .geom import to_scene_xy
        from .network import load_tiger_water
        wet_geom = shapely.union_all(to_scene_xy(load_tiger_water().geometry).values)
        shapely.prepare(wet_geom)
        sb = yaml.safe_load((MANUAL / "street_bridges.yaml").read_text(encoding="utf-8")).get("crossings") or {}
        from .binio import lonlat_to_scene as _ll2s
        at_ = np.array([c["at"] for c in sb.values() if c.get("at")], np.float64).reshape(-1, 2)
        seeds = list(shapely.points(*_ll2s(at_[:, 0], at_[:, 1]))) if len(at_) else []
        seed_tree = STRtree(seeds) if seeds else None
        for stroke in _strokes(segs, config.TERRAIN_STREET_JOIN_DEG, config.TERRAIN_STREET_SNAP_M):
            parts = [segs[i][::-1] if rev else segs[i] for i, rev in stroke]
            xs, ys, ss = _sample(np.vstack([parts[0]] + [q[1:] for q in parts[1:]]), step)
            h = ground_bilinear(today, m, xs, ys)
            z = street_dip(ss, h)
            wet = shapely.contains_xy(wet_geom, xs, ys)
            if wet.any():
                def side_wet(v, xs=xs, ys=ys):
                    a, b = max(v - 1, 0), min(v + 1, len(xs) - 1)
                    dx, dy = xs[b] - xs[a], ys[b] - ys[a]
                    nn = math.hypot(dx, dy) or 1.0
                    o = config.TERRAIN_STREET_WATER_SIDE_M
                    return bool(shapely.contains_xy(wet_geom, xs[v] + np.array([-dy, dy]) / nn * o, ys[v] + np.array([dx, -dx]) / nn * o).all())
                def seeded(v0, v1, xs=xs, ys=ys):
                    return seed_tree is not None and bool(len(seed_tree.query(
                        shapely.LineString(np.c_[xs[v0:v1 + 1], ys[v0:v1 + 1]]) if v1 > v0 else shapely.Point(xs[v0], ys[v0]),
                        predicate="dwithin", distance=config.TERRAIN_STREET_WATER_SEED_M)))
                zw, k_w = water_spans(ss, h, wet, side_wet, seeded)
                if k_w:
                    z = np.maximum(z, zw); n_water += k_w
            if not (z - h > 0.05).any():
                continue
            n_strokes += 1
            off = 0.0
            for (i, rev), q in zip(stroke, parts):
                L = float(np.hypot(*np.diff(q, axis=0).T).sum())
                inside = (ss >= off - 1e-6) & (ss <= off + L + 1e-6)
                if ((z - h)[inside] > 0.05).any():
                    street_dip_z[i] = (ss, z, z - h, off, L, rev)
                off += L
        street_pick |= set(street_dip_z)
        # a street the ground rises over between its vertices (TERRAIN_STREET_CHORD_M): followed every `step`, so the
        # drape lies on the ground there and not on the chord under it
        upper = np.maximum(today, np.load(OUT / "terrain_dated.npz")["pre"])
        n_chord = 0
        for i, q in segs.items():
            if i in street_pick:
                continue
            hv = ground_bilinear(upper, m, q[:, 0], q[:, 1])
            for a in range(len(q) - 1):
                L = float(np.hypot(*(q[a + 1] - q[a])))
                if L < 2 * step:
                    continue
                f = np.linspace(0.0, 1.0, int(L / 5.0) + 2)[1:-1]
                h = ground_bilinear(upper, m, q[a, 0] + (q[a + 1, 0] - q[a, 0]) * f, q[a, 1] + (q[a + 1, 1] - q[a, 1]) * f)
                if (h - (hv[a] + (hv[a + 1] - hv[a]) * f)).max() > config.TERRAIN_STREET_CHORD_M:
                    street_pick.add(i); n_chord += 1
                    break
        print(f"streets followed for the ground over their chord: {n_chord:,}")
    street_ids = [k for k, c in enumerate(chains) if c["kind"] == "street" and c["st"] == 1]
    spines = {}

    joints_at = {}

    def joint_heights(k: int) -> tuple[float, float]:
        """For a bridge chain's two ends, the height of its deck's spine (_deck_spine through the chains of its kind)
        there: the straight line between the ground at the spine's two ends. -inf at a free end."""
        if k not in joints_at:
            c = chains[k]
            out = [-np.inf, -np.inf]
            if not all(c["free"]):
                sp = _deck_spine(k, chains, [j for j, o in enumerate(chains) if o["kind"] == c["kind"] and o["st"] == 1])
                e = np.array([sp.coords[0], sp.coords[-1]])
                ze = ground_bilinear(today, m, e[:, 0], e[:, 1])
                for j in (0, 1):
                    if not c["free"][j]:
                        a = sp.project(shapely.Point(c["geom"].coords[0 if j == 0 else -1]))
                        out[j] = float(ze[0] + (ze[1] - ze[0]) * a / max(sp.length, 1e-9))
            joints_at[k] = tuple(out)
        return joints_at[k]

    # the lines a bridge can pass over (every road but expressways and ramps, at its width with its sidewalks, and
    # every rail line), for crossed_reach; where an expressway or a ramp crosses another, lift_ramps decides which is
    # over and by how much, and its gore is a junction, not a deck's end
    under_lines, under_half = [], []
    for nm, wd in (("roads", None), ("rail", 2.5)):
        if not (SCENE / f"{nm}.json").exists():
            continue
        _, la = layer(nm)
        lsi, lpos = la["startIndices"], la["positions"]
        for i in range(len(lsi) - 1):
            if lsi[i + 1] - lsi[i] < 2 or (wd is None and "cls" in la and int(la["cls"][i]) in (1, 6)):
                continue
            under_lines.append(shapely.LineString(lpos[lsi[i]:lsi[i + 1]].astype(np.float64)))
            under_half.append(wd if wd is not None else float(la["width"][i]) / 2 + float(la["walk"][i]) if "walk" in la
                              else float(la["width"][i]) / 2)
    under_tree = STRtree(under_lines) if under_lines else None
    reach_at = {}
    levels = deck_levels(chains)

    def crossed_reach(k: int) -> tuple[float, float]:
        """For a bridge chain's two free ends: how far in from the end the deck must already stand one
        clearance over the ground (TERRAIN_BRIDGE_CLEAR_M, not its layer's multiple), as a line it crosses passes under it there (a road's strip with its sidewalks, or a rail line's
        bed, plus TERRAIN_CROSS_MARGIN_M): only lines crossing (more than TERRAIN_MATCH_ANGLE_DEG off the chain's way)
        within TERRAIN_RAMP_M of the end count. 0 at a joined end or with nothing under it. The OSM bridge's end is its
        abutment, so the deck's climb from the ground lies outside it (ease_ends), not over the line under it."""
        if k not in reach_at:
            c = chains[k]; g = c["geom"]; L = g.length
            out = [0.0, 0.0]
            if under_tree is not None and any(c["free"]):
                sn = math.sin(math.radians(config.TERRAIN_MATCH_ANGLE_DEG))
                for j in under_tree.query(g, predicate="intersects"):
                    x = g.intersection(under_lines[j])
                    for p in shapely.get_parts(x):
                        if p.geom_type != "Point":
                            continue
                        t = g.project(p)
                        a, b = g.interpolate(max(t - 3, 0)), g.interpolate(min(t + 3, L))
                        u = np.array([b.x - a.x, b.y - a.y]); u /= max(float(np.hypot(*u)), 1e-9)
                        s_ = under_lines[j].project(p)
                        a2, b2 = under_lines[j].interpolate(max(s_ - 3, 0)), under_lines[j].interpolate(s_ + 3)
                        w = np.array([b2.x - a2.x, b2.y - a2.y]); w /= max(float(np.hypot(*w)), 1e-9)
                        sin = abs(float(u[0] * w[1] - u[1] * w[0]))
                        if sin < sn:
                            continue          # a line running along the bridge (its own road) is not under it
                        half = min(under_half[j] / sin, 3 * under_half[j]) + config.TERRAIN_CROSS_MARGIN_M
                        for e, d in ((0, t), (1, L - t)):
                            if c["free"][e] and d <= config.TERRAIN_RAMP_M:
                                out[e] = max(out[e], min(d + half, L / 2))
            reach_at[k] = tuple(out)
        return reach_at[k]

    def street_tunnel_floor(cc: dict, t: float, hv: float, built: float) -> tuple[float, bool]:
        """A city street in its own OSM tunnel: its floor runs straight between the ground at the tunnel's two ends
        (its mouths: the foot of the bank there, bank_foot), never over the ground, scaled by `built` as a cut is; it is drawn under the ground (the tunnel
        flag) where the ground stands TERRAIN_STREET_TUNNEL_COVER_M or more over the floor, and so is seen in the
        open stretch at each mouth (street_tunnel_runs keeps it under between the first covered sample and the last)."""
        g = cc["geom"]; L = g.length
        if "feet" not in cc:
            reach, grade = config.TERRAIN_STREET_TUNNEL_TOE
            out = np.arange(0.0, reach + 0.1, 2.5)
            q = np.array(g.coords)
            cc["feet"] = []
            for a, b in ((q[0], q[1]), (q[-1], q[-2])):
                u = (a - b) / max(float(np.hypot(*(a - b))), 1e-9)
                cc["feet"].append(bank_foot(ground_bilinear(today, m, a[0] + u[0] * out, a[1] + u[1] * out), 2.5, grade))
        he = cc["feet"]
        floor = min(float(he[0] + (he[1] - he[0]) * min(max(t, 0.0), L) / max(L, 1e-9)), hv)
        z = hv + (floor - hv) * built
        return z, bool(built > 0 and hv - floor >= config.TERRAIN_STREET_TUNNEL_COVER_M)

    def street_spine(k: int):
        """A street bridge's deck (_deck_spine) and the ground at its two ends."""
        if k not in spines:
            sp = _deck_spine(k, chains, street_ids)
            e = np.array([sp.coords[0], sp.coords[-1]])
            spines[k] = (sp, ground_bilinear(today, m, e[:, 0], e[:, 1]))
        return spines[k]

    # every picked path, followed every `step`
    paths = []   # (which, src index, xs, ys, s, group): group 0 expressways and ramps, 1 rail, 2 decks, 3 city streets
    rail_elev = rail_deck = road_cls = None   # the rail layer's elevated lines (pipeline/network.py): 1 on a structure, 2 a ramp
    rail_start = rail_end = rail_kind = None
    for which, name, pick in ((0, "roads", lambda a, i: a["cls"][i] in (1, 6) or i in on_river or i in street_pick),
                              (1, "rail", lambda a, i: True), (2, "bridges", lambda a, i: True)):
        if not (SCENE / f"{name}.json").exists():
            continue
        meta_, a = layer(name)
        if name == "rail" and "elev" in a and "deck" in a:
            rail_elev, rail_deck = a["elev"], a["deck"]
            rail_deck_z = meta_["meta"].get("deck_z") or {}   # by path: its surveyed heights (elev 3)
        if name == "rail":
            rail_start, rail_end, rail_kind = a["start"], a["end"], a.get("kind")
        if name == "roads":
            road_cls = a["cls"]
        si, pos = a["startIndices"], a["positions"]
        for i in range(len(si) - 1):
            p = pos[si[i]:si[i + 1]].astype(np.float64)
            if len(p) < 2 or not pick(a, i):
                continue
            paths.append((which, i, *_sample(p, step), 3 if which == 0 and i in street_pick else which))

    # each sample's structure: the nearest chain of its kind within TERRAIN_MATCH_M that runs its way (a city street's:
    # a street's bridge, or an expressway's that it runs on)
    X = np.concatenate([p[2] for p in paths]); Y = np.concatenate([p[3] for p in paths])
    kind_of = np.concatenate([np.full(len(p[2]), {1: 1, 3: 2}.get(p[5], 0)) for p in paths])   # bridges' decks are roads
    # an expressway's own line (roads cls 1) never takes a ramp's structure: where a ramp's bridge runs beside the
    # expressway within TERRAIN_MATCH_M, the expressway stays with its own structure or the ground (I-76 northbound
    # under Schuylkill Avenue, beside the layer-2 ramp from Walnut Street)
    mainline = np.concatenate([np.full(len(p[2]), p[0] == 0 and p[5] == 0 and road_cls is not None
                                       and road_cls[p[1]] == 1) for p in paths])
    # a rail line in use today never takes an abandoned railway's structure (its track is gone: the Manayunk Bridge,
    # now a trail, lifted the Norristown line where the two meet); a line that closed may
    rail_live = np.concatenate([np.full(len(p[2]), p[0] == 1 and rail_end is not None and rail_end[p[1]] > config.TERRAIN_LIVE_YEAR)
                                for p in paths])
    railroad = np.concatenate([np.full(len(p[2]), p[0] == 1 and rail_kind is not None and rail_kind[p[1]] == 1) for p in paths])
    line_no = np.concatenate([np.full(len(p[2]), k) for k, p in enumerate(paths)])
    dirx = np.concatenate([np.gradient(p[2]) for p in paths]); diry = np.concatenate([np.gradient(p[3]) for p in paths])
    nrm = np.hypot(dirx, diry) + 1e-9; dirx /= nrm; diry /= nrm
    pts = shapely.points(X, Y)
    code = np.zeros(len(X), np.int8); chain_of = np.full(len(X), -1); t_of = np.zeros(len(X))
    cosmin = math.cos(math.radians(config.TERRAIN_MATCH_ANGLE_DEG))
    for kval, knames, dist in ((0, ("road",), config.TERRAIN_MATCH_M["road"]), (1, ("rail",), config.TERRAIN_MATCH_M["rail"]),
                               (2, ("road", "street"), config.TERRAIN_MATCH_M["road"])):
        # a city street takes bridges and its own tunnels (a street along an expressway's tunnel is over it, on the
        # ground)
        idx = [i for i, c in enumerate(chains) if c["kind"] in knames and (kval != 2 or c["st"] == 1 or c["kind"] == "street")]
        if not idx:
            continue
        geoms = np.array([chains[i]["geom"] for i in idx])
        tree = STRtree(geoms)
        sel = np.nonzero(kind_of == kval)[0]
        pi, gi = tree.query(pts[sel], predicate="dwithin", distance=dist)
        if not len(pi):
            continue
        P = pts[sel][pi]; G = geoms[gi]
        t = shapely.line_locate_point(G, P)
        L = shapely.length(G)
        a = shapely.line_interpolate_point(G, np.clip(t - 5, 0, L)); b = shapely.line_interpolate_point(G, np.clip(t + 5, 0, L))
        gx = shapely.get_x(b) - shapely.get_x(a); gy = shapely.get_y(b) - shapely.get_y(a)
        gn = np.hypot(gx, gy) + 1e-9
        cosang = np.abs(gx * dirx[sel][pi] + gy * diry[sel][pi]) / gn
        d = shapely.distance(P, G)
        ok = cosang >= cosmin
        if kval == 0:
            ok &= ~(mainline[sel[pi]] & np.array([chains[idx[g]]["link"] for g in gi], bool))
        if kval == 1:
            gone = np.array([chains[idx[g]]["rway"] in config.TERRAIN_RAIL_GONE for g in gi], bool)
            # nor a bridge that carries the track beside its own (other_tracks_bridge)
            deck = np.array([chains[idx[g]]["st"] == 1 for g in gi], bool)
            other = other_tracks_bridge(line_no[sel[pi]], gi, (t > 1) & (t < L - 1) & ok, d, track_at_grade(P))
            ok &= ~(rail_live[sel[pi]] & (gone | (deck & other)))
            ok &= rail_own(cosang, np.array([chains[idx[g]]["rway"] for g in gi], object), railroad[sel[pi]])
        if kval == 2:
            # a city street is on a bridge near its way, or between two ways of the same bridge (a divided deck);
            # a street running beside a bridge, outside it, stays on the ground (TERRAIN_STREET_MATCH_M)
            Q = shapely.line_interpolate_point(G, t)
            side = np.sign(gx * (shapely.get_y(P) - shapely.get_y(Q)) - gy * (shapely.get_x(P) - shapely.get_x(Q)))
            names = [chains[idx[g]].get("names", frozenset()) for g in gi]
            by_smp = {}
            for o in np.nonzero(ok)[0]:
                by_smp.setdefault(sel[pi[o]], []).append(o)
            between = np.zeros(len(pi), bool)
            for os_ in by_smp.values():
                for o in os_:
                    between[o] = any(side[q] == -side[o] and side[o] != 0 and chains[idx[gi[q]]]["kind"] == chains[idx[gi[o]]]["kind"]
                                     and (names[q] & names[o] or not (names[q] or names[o])) for q in os_)
            ok &= (d <= config.TERRAIN_STREET_MATCH_M) | between
        order = np.lexsort((d, sel[pi]))   # by sample, nearest first
        seen = set()
        for o in order:
            if not ok[o]:
                continue
            smp = sel[pi[o]]
            if smp in seen:
                continue
            seen.add(smp)
            c = idx[gi[o]]
            code[smp] = chains[c]["st"]; chain_of[smp] = c; t_of[smp] = t[o]

    H = ground_bilinear(today, m, X, Y)
    chain_len = {k: float(cc["geom"].length) for k, cc in enumerate(chains)}
    parted = []
    # the street bridges' decks the City's LiDAR measured (tools/make_street_decks.py), where its tiles are fetched
    deck_tree = deck_z = None
    deck_rows = []
    deck_cut_dropped = 0   # deck samples over an expressway or a ramp in a cut, taken for a street's bridge (deck_over_cut)
    dpath = OUT / "street_decks.npz"
    if dpath.exists():
        from scipy.spatial import cKDTree
        dd = np.load(dpath)
        deck_tree, deck_z = cKDTree(np.c_[dd["x"], dd["y"]]), dd["z"].astype(np.float64)
        deck_boxes = dd["tiles"]
    def measured_deck(xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
        """The deck the City's LiDAR measured at each sample: the top of the deck cells within reach (NaN: none)."""
        dk = np.full(len(xs), np.nan)
        for v, near in enumerate(deck_tree.query_ball_point(np.c_[xs, ys], config.TERRAIN_DECK_RADIUS_M)):
            if near:
                q = deck_z[near]
                dk[v] = float(np.median(q[q >= q.max() - 1.0]))
        return dk

    off_bridge = []   # (roads segment, lon, lat, metres) taken off an expressway's bridge (street_off_road_bridge)
    frontage = []     # (roads segment, name, lon, lat, metres) set at grade beside one (frontage_samples)
    road_names = street_names()
    out_pos, out_si, out_z, out_o, out_src, out_which = [], [0], [], [], [], []
    stats = {k: [0.0, 0.0, 0.0, 0.0] for k in ("bridge", "tunnel", "elevated", "dip_bridge", "dip_cut", "all")}
    res = []
    at = 0
    for which, i, xs, ys, ss, grp in paths:
        n = len(xs)
        sl = slice(at, at + n); at += n
        h = H[sl]; c = code[sl].copy(); ch = chain_of[sl]; tt = t_of[sl]
        # a gap of one or two samples inside a run is the same structure; a run shorter than the minimum is noise
        for v in range(1, n - 1):
            if c[v] == 0 and c[v - 1] > 0:
                w = v
                while w < n and c[w] == 0 and w - v < 2:
                    w += 1
                if w < n and c[w] == c[v - 1]:
                    c[v:w] = c[v - 1]; ch[v:w] = ch[v - 1]; tt[v:w] = tt[v - 1]
        v = 0
        while v < n:
            w = v
            while w + 1 < n and c[w + 1] == c[v]:
                w += 1
            if c[v] > 0 and ss[w] - ss[v] < config.TERRAIN_STRUCTURE_MIN_M:
                c[v:w + 1] = 0
            v = w + 1
        # a structure the line runs beside and parts from mid-way is another line's (TERRAIN_MATCH_SPLIT_M)
        for v0, v1 in split_runs(c, ch, tt, chain_len, config.TERRAIN_MATCH_SPLIT_M, rail=which == 1):
            lo, la = scene_to_lonlat(xs[[v0]], ys[[v0]])
            parted.append((which, i, int(ch[v0]), float(ss[v1] - ss[v0]), float(lo[0]), float(la[0])))
            c[v0:v1 + 1] = 0
        if grp == 3:
            # a city street: on the ground but where the street dip rule spans its stroke
            z_dip, under = h.astype(np.float64).copy(), np.zeros(n, bool)
            if i in street_dip_z:
                S, Z, DZ, off, L, rev = street_dip_z[i]
                at_s = off + (L - ss if rev else ss)
                z_dip = np.where(np.interp(at_s, S, DZ) > 0.05, np.maximum(np.interp(at_s, S, Z), h), h)
            dk = meet = None
            if deck_tree is not None:
                dk = measured_deck(xs, ys)
                on_road = (c == 1) & np.array([ch[v] >= 0 and chains[ch[v]]["kind"] == "road" for v in range(n)])
                if on_road.any():
                    inside = np.zeros(n, bool)
                    for x0, y0, x1, y1 in deck_boxes:
                        inside |= (xs >= x0) & (xs <= x1) & (ys >= y0) & (ys <= y1)
                    off, meet = street_off_road_bridge(ss, h, z_dip, deck_clean(dk), on_road, inside)
                    if off.any():
                        # the street runs under or beside the bridge: it is on the ground (or its own dip's span)
                        c[off] = 0; ch[off] = -1
                        lo, la = scene_to_lonlat(xs[off][:1], ys[off][:1])
                        off_bridge.append((i, float(lo[0]), float(la[0]), float(off.sum() * step)))
            # what the LiDAR could not settle (outside its tiles, or a run it left on the bridge): a frontage street
            on_road = (c == 1) & np.array([ch[v] >= 0 and chains[ch[v]]["kind"] == "road" for v in range(n)])
            if on_road.any():
                fr = frontage_samples(on_road, ch, chains, name_key(road_names.get(i)) if road_names else None, ss)
                if fr.any():
                    c[fr] = 0; ch[fr] = -1
                    lo, la = scene_to_lonlat(xs[fr][:1], ys[fr][:1])
                    frontage.append((i, road_names.get(i) if road_names else None, float(lo[0]), float(la[0]),
                                     float(fr.sum() * step)))
        else:
            z_dip, under = dip_rule(ss, h)
            # the bare earth under a bridge is not ground the line runs beside: a rise is cut through only where the
            # ground falls away on both sides off the bridge, so a bridge's approach fill is no hill
            on = c == 1
            if config.TERRAIN_APPROACH_FILL_BRIDGES == "river":
                on &= np.array([ch[v] >= 0 and bool(chains[ch[v]]["bname"]) for v in range(n)], bool)
            if under.any() and on.any():
                _, under = dip_rule(ss, ground_seen(ss, h, on))
            meet = None
            # a ramp is set on the deck the LiDAR measured, as a city street is (street_deck)
            is_ramp_line = which == 0 and road_cls is not None and road_cls[i] in (1, 6)   # and an expressway
            dk = measured_deck(xs, ys) if is_ramp_line and deck_tree is not None else None
        # an OSM bridge that crosses a valley is carried out to the tops of its banks (bank_rims), not left to meet
        # the valley's sides where OSM ends it (Roosevelt Boulevard over the Pennypack)
        runs, v = [], 0
        while v < n:
            w = v
            while w + 1 < n and c[w + 1] == c[v] and ch[w + 1] == ch[v]:
                w += 1
            cc = chains[ch[v]] if c[v] == 1 else None
            if cc is not None and cc["kind"] in config.TERRAIN_BANK_RIM_KINDS and not cc["bname"]:
                runs.append((v, w))
            v = w + 1
        if runs:
            z_dip = np.maximum(z_dip, span_banks(ss, h, runs))
        dz_dip = z_dip - h
        elev = which == 1 and rail_elev is not None and rail_elev[i] in (1, 2, 3)
        span = dip_rule(ss, h, cut=False)[0] if elev and rail_elev[i] == 1 else None

        def lift(built: float) -> tuple[np.ndarray, np.ndarray]:
            """The path's z with every built height (a bridge's clearance, a tunnel's depth, a river bridge's rise
            over the water and its approach climb, an elevated deck) scaled by `built`: 1 is the profile, 0 its
            carrier, the line it would follow with no structure. Returns z and the tunnel flag."""
            z = z_dip.copy()
            tunnel = under & (c == 0)
            st_tun = np.full(n, -1, np.int64)   # the street tunnel chain each sample lies in (street_tunnel_floor)
            for v in np.nonzero(c > 0)[0]:
                cc = chains[ch[v]]
                if cc["kind"] == "street" and cc["st"] == 2:
                    z[v], tunnel[v] = street_tunnel_floor(cc, tt[v], h[v], built)
                    st_tun[v] = ch[v]
                    continue
                if cc["kind"] == "street":
                    # a street's bridge spans: straight between the ground at the two ends of its deck, or the street
                    # dip rule's span where that is higher (OSM may end a deck over low ground), never under the
                    # ground. It adds no height of its own, so it scales with its banks.
                    sp, ze = street_spine(ch[v])
                    a = sp.project(shapely.Point(xs[v], ys[v]))
                    z[v] = max(ze[0] + (ze[1] - ze[0]) * a / max(sp.length, 1e-9), z[v], h[v])
                    continue
                g = cc["geom"]; L = g.length; t = min(max(tt[v], 0.0), L)
                kind = cc["kind"]
                e0, e1 = g.coords[0], g.coords[-1]
                he = ground_bilinear(today, m, np.array([e0[0], e1[0]]), np.array([e0[1], e1[1]]))
                dfree = min([t if cc["free"][0] else np.inf, (L - t) if cc["free"][1] else np.inf])
                taper = 1.0 if not np.isfinite(dfree) else min(1.0, dfree / config.TERRAIN_RAMP_M)
                if cc["st"] == 1:
                    # over a line it crosses near its end, an expressway's or a ramp's deck holds one clearance over the
                    # ground (crossed_reach; not its layer's multiple, which the taper keeps for the deck's middle), and
                    # ease_ends brings its approach up to it; other lines have no such easing and keep the taper
                    r0, r1 = crossed_reach(ch[v])
                    eases = which == 0 and road_cls is not None and road_cls[i] in (1, 6)
                    hold = config.TERRAIN_BRIDGE_CLEAR_M[kind] * built if eases and (
                        (cc["free"][0] and t <= r0) or (cc["free"][1] and L - t <= r1)) else 0.0
                    clear = config.TERRAIN_BRIDGE_CLEAR_M[kind]
                    clear *= (max(1, cc["layer"]) if cc["bname"] else level_at(levels[ch[v]], t, clear)) * built
                    z0 = he[0] + (0 if cc["free"][0] else clear); z1 = he[1] + (0 if cc["free"][1] else clear)
                    if built > 0:
                        # an end joined to another chain (a ramp's viaduct parting mid-river) stands at least on the
                        # deck's spine, the straight line between its abutments, not on the ground under the joint
                        j0, j1 = joint_heights(ch[v])
                        z0, z1 = max(z0, j0), max(z1, j1)
                    lin = z0 + (z1 - z0) * (t / L if L > 0 else 0)
                    # never under the span the dip rule or the banks give the line (z_dip)
                    z[v] = max(lin, h[v] + clear * taper, h[v] + hold, z_dip[v])
                    rb = river.get(cc["bname"]) if cc["bname"] else None
                    if rb:
                        # a river bridge: its deck clears the channel, reached up the approach grade from the land
                        # abutments, by distance along the deck (the spine of the main span nearest the vertex)
                        gr = config.TERRAIN_APPROACH_GRADE * built
                        pt = shapely.Point(xs[v], ys[v])
                        sp, ze, measured = min(rb["spines"], key=lambda q: q[0].distance(pt))
                        a = sp.project(pt)
                        deck_z = float(np.interp(a, *measured)) if measured else None
                        if deck_z is not None and built == 1.0 and sp.distance(pt) <= config.TERRAIN_RIVER_DECK_BESIDE_M:
                            z[v] = max(h[v], deck_z)       # the deck the survey measured
                            rb["reached"] = max(rb["reached"], float(z[v]))
                            if ch[v] in rb["main"] and sp.length > 500 and 0.25 < a / sp.length < 0.75:
                                rb["low"] = min(rb["low"], float(z[v]))
                            continue
                        up = min(ze[0] + gr * a, ze[1] + gr * (sp.length - a)) if deck_z is None or built < 1 else deck_z
                        for j, zj in rb["own"].get(ch[v], []):
                            up = min(up, zj + gr * (t if j == 0 else L - t))
                        # the carrier (built 0) of a river deck is the water, or the ground under an approach, not
                        # the chord between the abutments
                        rz = min(rb["water"] + (rb["peak"] - rb["water"]) * built, up)
                        z[v] = max(z[v], rz) if built > 0 else max(h[v], rz)
                        if built == 1.0:
                            rb["reached"] = max(rb["reached"], float(z[v]))
                            if ch[v] in rb["main"] and sp.length > 500 and 0.25 < a / sp.length < 0.75:
                                rb["low"] = min(rb["low"], float(z[v]))
                else:
                    dep = config.TERRAIN_TUNNEL_DEPTH_M * max(1, abs(cc["layer"])) * built
                    z0 = he[0] - (0 if cc["free"][0] else dep); z1 = he[1] - (0 if cc["free"][1] else dep)
                    lin = z0 + (z1 - z0) * (t / L if L > 0 else 0)
                    z[v] = min(lin, h[v] - dep * taper)
                    tunnel[v] = True
            if elev:
                # an elevated line the rail layer marks, in place of OSM's structures and the dip rule: on a structure
                # the deck stands over the street, a short dip (a creek) spanned between its rims; a ramp runs straight
                # from the ground at its foot (the first vertex) to the deck over the ground at its top, by distance
                # along it, and never under the ground
                deck = float(rail_deck[i]) * built
                if rail_elev[i] == 1:
                    z = span + deck
                elif rail_elev[i] == 3:
                    # carried by the line between its two ends' ground, as a bridge's deck is by its abutments
                    z = surveyed_deck(xs, ys, ss, h, rail_deck_z[str(i)])
                    if built < 1:
                        on = z > h + 0.05
                        ends = [0, n - 1] if not on.any() else [int(np.argmax(on)), n - 1 - int(np.argmax(on[::-1]))]
                        low = np.where(on, np.maximum(h, np.interp(ss, ss[ends], h[ends])), h)
                        z = np.minimum(low, z) + (z - np.minimum(low, z)) * built
                else:
                    f = ss / max(ss[-1], 1e-9)
                    z = np.maximum(h[0] + (h[-1] + deck - h[0]) * f, h)
                tunnel[:] = False
            return z, street_tunnel_runs(tunnel, st_tun)

        # the height over the carrier (tgO) is built and stays true when the ground is drawn exaggerated; the carrier
        # is relief and scales (scene/terrain.ts; reports/grade_audit.md, "Heights over the ground at 2x")
        z, tunnel = lift(1.0)
        zc = lift(0.0)[0]
        if meet is not None and meet.any():
            # a street beside an expressway's bridge that ends on a crossing street's deck takes that deck's height
            z = np.where(meet, np.maximum(z, deck_clean(dk)), z)
        if elev:
            c = np.full(n, 3, np.int8)
        res.append({"which": which, "i": i, "xs": xs, "ys": ys, "ss": ss, "grp": grp, "h": h, "z": z, "zc": zc,
                    "tunnel": tunnel, "c": c, "ch": ch, "dz_dip": dz_dip, "under": under,
                    "dk": dk if dk is not None and np.isfinite(dk).any() else None})

    # city streets, expressways, and ramps set on the deck the LiDAR measured (street_deck), a stroke at a time: the segments of one street
    # joined across straight joints, so a deck the centerline cuts into pieces (Walnut Street's, mid-river) is one
    # run, and its ends lie on the ground beside the span, not on a piece's end
    # (streets, expressways, and ramps are each joined among themselves: a street that meets a ramp end to end is no
    # continuation of it; an expressway or a ramp takes only its own deck, deck_own)
    sres = {r["i"]: r for r in res if r["which"] == 0 and r["dk"] is not None}
    kind_of = lambda i: int(road_cls[i]) if road_cls is not None and road_cls[i] in (1, 6) else 0   # noqa: E731
    kinds = [{i: r for i, r in sres.items() if kind_of(i) == k} for k in (0, 1, 6)]
    for stroke in [st for kk in kinds for st in _strokes({i: np.c_[r["xs"], r["ys"]] for i, r in kk.items()},
                                                          config.TERRAIN_STREET_JOIN_DEG)]:
        parts = [(sres[i], rev) for i, rev in stroke]
        if not any((r["z"] > r["h"] + 0.05).any() for r, _ in parts):
            continue
        ids, off = [], 0
        for k, (r, rev) in enumerate(parts):
            nk = len(r["xs"])
            j = np.arange(off - (1 if k else 0), off - (1 if k else 0) + nk)
            off = int(j[-1]) + 1
            ids.append(j[::-1] if rev else j)
        X, Y, H, Z0, DK = (np.empty(off) for _ in range(5))
        for (r, _), j in zip(parts, ids):
            X[j], Y[j], H[j], Z0[j], DK[j] = r["xs"], r["ys"], r["h"], r["z"], r["dk"]
        S = np.r_[0.0, np.cumsum(np.hypot(np.diff(X), np.diff(Y)))]
        if kind_of(parts[0][0]["i"]):
            # an expressway or a ramp: only its own deck, and only where the LiDAR measured it (a viaduct's deck points
            # are far apart: a street's span rule would draw it straight between them)
            DK = deck_own(deck_clean(DK, S), Z0, S)
            # a deck over the line where it runs in a cut is a street's bridge across the cut (deck_over_cut)
            cut = in_cut(X, Y, H, lambda x, y: ground_bilinear(today, m, x, y))
            n_dk = int(np.isfinite(DK).sum())
            DK = deck_over_cut(S, DK, cut)
            deck_cut_dropped += n_dk - int(np.isfinite(DK).sum())
            Z = line_on_own_deck(S, Z0, H, DK)
            CAR, nr = None, int(np.isfinite(DK).any())
        else:
            Z, CAR, nr = street_deck(S, Z0, H, DK)
        for (r, _), j in zip(parts, ids):
            z0, z, dk = r["z"], Z[j], r["dk"]
            if CAR is None:   # an expressway or a ramp keeps its carrier: the deck changes its built height
                r["zc"] = np.minimum(r["zc"], z)
            else:
                r["zc"] = np.where(np.abs(z - z0) > 1e-6, CAR[j], r["zc"])   # the deck's rise over its ends is built height
            r["z"] = z
            sel = np.isfinite(dk) & ((z0 > r["h"] + 0.05) | (z > r["h"] + 0.05))
            if sel.any():
                lo, la = scene_to_lonlat(r["xs"][sel][:1], r["ys"][sel][:1])
                deck_rows.append((r["i"], float(lo[0]), float(la[0]), float(r["ss"][sel][-1] - r["ss"][sel][0]),
                                  float(np.abs(z0[sel] - dk[sel]).max()), float(np.abs(z[sel] - dk[sel]).max()), nr))

    street_ends = street_ends_on_decks(res)
    print(f"terrain profiles: {len(street_ends)} street ends set on the deck they meet: "
          + ", ".join(f"{i} on {j} (+{dz:.1f} m)" for i, j, dz in street_ends))

    # a ramp crossing an expressway at grade is lifted over it (lift_ramps); then every expressway and ramp comes down from
    # a structure over a ramp, not a step (ease_ends)
    ramps_lifted = ramp_ramp = eased = ramp_cuts_up = held = 0
    if road_cls is not None:
        ramps_lifted, ramp_ramp = lift_ramps(res, road_cls, chains)
        # every road and rail line, for what crosses over a ramp's cut (the res lines are only the profiled ones)
        _, ra_all = layer("roads")
        rs_ = ra_all["startIndices"]
        keep_ = [k for k in range(len(rs_) - 1) if rs_[k + 1] - rs_[k] >= 2]
        over_lines = [shapely.LineString(ra_all["positions"][rs_[k]:rs_[k + 1]].astype(np.float64)) for k in keep_]
        rails_ = [shapely.LineString(np.c_[r["xs"], r["ys"]]) for r in res if r["which"] == 1]
        ramp_cuts_up = surface_ramp_cuts(res, road_cls, STRtree(over_lines + rails_), np.r_[keep_, [-1] * len(rails_)])
        held = hold_viaducts(res, road_cls)
        eased = ease_ends(res, road_cls)
        # an expressway's slope down from its bridge can rise under a ramp that cleared the ground there: once more
        ramps_lifted += lift_ramps(res, road_cls, chains)[0]
        eased += ease_ends(res, road_cls)

    # a ramp (roads cls 6) whose end meets a raised line (an expressway, a river deck, a street on a bridge) takes that
    # line's height there, and its carrier, and runs straight to its other end, never under the ground. A ramp end that
    # touches a line on or over the ground (TERRAIN_RAMP_TOUCH_M) takes its height even where that is lower than the
    # ramp's own (a ramp that matched a higher bridge near its end): from there it climbs no faster than
    # TERRAIN_DECK_GRADE back to its own heights, never under the ground; a ramp with a tunnel keeps its own heights
    ramp_ends = ramp_lowered = 0
    if road_cls is not None:
        is_ramp = lambda r: r["which"] == 0 and road_cls[r["i"]] == 6   # noqa: E731
        cand = [r for r in res if r["grp"] in (0, 2, 3) and not is_ramp(r)]
        PZ = np.concatenate([r["z"] for r in cand]); PC = np.concatenate([r["zc"] for r in cand])
        PH = np.concatenate([r["h"] for r in cand])
        ptree = STRtree(shapely.points(np.concatenate([r["xs"] for r in cand]), np.concatenate([r["ys"] for r in cand])))
        # where several lines meet the ramp's end equally near (a junction of their ends), the first by line, so the
        # choice does not depend on the tree's order of points, which any line's sample count elsewhere changes
        PL = np.concatenate([np.full(len(r["xs"]), r["which"] * 10 ** 7 + r["i"]) for r in cand])
        for r in res:
            if not is_ramp(r):
                continue
            ends, joined, lower = [], 0, []
            for v in (0, len(r["xs"]) - 1):
                pt = shapely.Point(r["xs"][v], r["ys"][v])
                k = ptree.query_nearest(pt, max_distance=config.TERRAIN_RAMP_JOIN_M)
                k = k[np.argsort(PL[k], kind="stable")]
                ok = bool(len(k)) and PZ[k[0]] - PH[k[0]] > r["z"][v] - r["h"][v] + 0.5
                if bool(len(k)) and not ok and not r["tunnel"].any() and PZ[k[0]] >= PH[k[0]] - 0.05 \
                        and r["z"][v] - PZ[k[0]] > 0.5 and pt.distance(ptree.geometries[k[0]]) <= config.TERRAIN_RAMP_TOUCH_M:
                    ok = True
                    lower.append(v)
                ends.append((PZ[k[0]], PC[k[0]]) if ok else (r["z"][v], r["zc"][v]))
                joined += ok
            if not joined:
                continue
            ramp_ends += joined
            f = r["ss"] / max(r["ss"][-1], 1e-9)
            z0 = r["z"]
            line = np.maximum(ends[0][0] + (ends[1][0] - ends[0][0]) * f, r["h"])
            cline = np.maximum(ends[0][1] + (ends[1][1] - ends[0][1]) * f, r["h"])
            r["z"] = np.maximum(z0, line)
            r["zc"] = np.maximum(r["zc"], cline)
            if lower:
                ramp_lowered += 1
                cap = np.full(len(z0), np.inf)
                for v in lower:
                    zt = ends[0][0] if v == 0 else ends[1][0]
                    cap = np.minimum(cap, zt + config.TERRAIN_DECK_GRADE * np.abs(r["ss"] - r["ss"][v]))
                r["z"] = np.maximum(np.minimum(r["z"], cap), r["h"])
                r["zc"] = np.minimum(r["zc"], r["z"])
            r["tunnel"] = r["tunnel"] & ~(r["z"] > z0 + 0.01)

    # an expressway or a ramp with no bridge, no measured deck, and nothing beneath it comes down to the ground
    settled = 0
    if road_cls is not None:
        has = {r["i"] for r in res if r["which"] == 0}
        settled, held_rows = settle_unbridged(res, road_cls, [q for q, k in zip(over_lines, keep_) if k not in has], chains)
        settle_report(settled, held_rows, step)

    # the roads whose heights are set by hand (data/manual/hand_roads.yaml)
    from . import hand_roads
    if hand_roads.load() and road_cls is not None:
        import pandas as pd
        seg_of = pd.read_parquet(SCENE / "road_shift.parquet")["seg_id"].values
        if len(seg_of) != len(road_cls):
            raise SystemExit("terrain: road_shift.parquet does not match the roads layer; run `pipeline network` first")
        n_hand = hand_roads.set_heights(res, seg_of, ground=lambda x, y: ground_bilinear(today, m, x, y),
                                        width=layer("roads")[1]["width"])
        print(f"roads set by hand: {n_hand} of {len(hand_roads.load())}")

    # the track OpenStreetMap adds (pipeline/rail_gaps.py), on its bridges and beside them
    if rail_start is not None:
        from . import rail_gaps
        added = set(np.flatnonzero(np.abs(np.asarray(rail_start) - config.OSM_FEATURES_FROM) < 0.01).tolist())
        at_of = {(r["which"], r["i"]): r for r in res}
        ways = [(w_, i_, shapely.LineString(np.asarray(q, float))) for w_, nm in ((0, "roads"), (1, "rail"))
                if (SCENE / f"{nm}.json").exists() for i_, q in enumerate(_rings(layer(nm)[1])) if len(q) >= 2]
        way_tree = STRtree([q for *_, q in ways])

        def highest_under(r, a, b):
            """The highest road or track that crosses under samples a to b of a line: a line's own height where it has a
            profile, else the ground. One that passes over is left out, and so is one that meets it at an end."""
            mine = shapely.LineString(np.c_[r["xs"][a - 1:b + 2], r["ys"][a - 1:b + 2]])
            top = -np.inf
            for j in way_tree.query(mine, predicate="crosses"):
                w_, i_, q = ways[j]
                if (w_, i_) == (1, r["i"]):
                    continue
                for x_, y_ in shapely.get_coordinates(shapely.intersection(mine, q)):
                    o = at_of.get((w_, i_))
                    zo = float(ground_bilinear(today, m, np.array([x_]), np.array([y_]))[0]) if o is None else                         float(o["z"][np.argmin(np.hypot(o["xs"] - x_, o["ys"] - y_))])
                    if zo < r["z"][np.argmin(np.hypot(r["xs"] - x_, r["ys"] - y_))] - 1.0:
                        top = max(top, zo)
            return top

        done = rail_gaps.settle(res, added, highest_under, config.TERRAIN_BRIDGE_CLEAR_M["rail"])
        print(f"added track: {done['spans']} spans laid between their banks, {done['eased']} pieces eased off a bridge or a slope")
    if rail_elev is not None:
        from . import rail_gaps
        surveyed = set(np.flatnonzero(np.asarray(rail_elev) == 3).tolist())
        print(f"viaducts based on a deck they cross: {base_over_decks(res, surveyed)}")
    # each road's heights, taken along its line before the forks moved it, carried over to the line drawn
    if (SCENE / "roads.json").exists():
        moved = to_drawn(res, _layer("roads")[1], lambda x, y: ground_bilinear(today, m, x, y))
        print(f"roads' heights carried to the lines a fork moved: {moved}")
    # where a line leaves its bank, or runs from one bridge onto the next, the ground's part of its height changes as gently
    # as a grade, there and in the lines beside it: a step in it is drawn as a step in the deck (rail_gaps.ease_base)
    from .rail_gaps import ease_base
    ease_base([r for r in res if r["which"] in (0, 1)])
    for r in res:
        if "hand" in r:                  # hand_roads.hold puts these back after the portals
            r["hand"] = (r["hand"][0], r["hand"][1], r["zc"].copy())

    # tunnel portals (pipeline/portals.py): each approach dropped to its floor, the cut into the ground, the portal's
    # boxes, and reports/tunnel_portals.md
    from . import portals as _portals
    dd = np.load(OUT / "terrain_dated.npz")
    _, ra_ = _layer("roads") if (SCENE / "roads.json").exists() else (None, {})
    _, rl_ = _layer("rail") if (SCENE / "rail.json").exists() else (None, {})
    pout = _portals.build(res, chains, {
        "today": dd["today"], "pre": dd["pre"], "year": dd["year"], "m": m, "step": step,
        "lines": [(w_, i_, shapely.LineString(q)) for w_, d in enumerate((ra_, rl_)) if d
                  for i_, q in enumerate(_rings(d)) if len(q) >= 2],
        "road_cls": ra_.get("cls"), "road_width": ra_.get("width"), "road_start": ra_.get("start"), "road_end": ra_.get("end"), "road_walk": ra_.get("walk"),
        "rail_kind": rl_.get("kind"), "rail_elev": rl_.get("elev"), "rail_start": rl_.get("start"), "rail_end": rl_.get("end")})
    hand_roads.hold(res)                 # the portals lower the roads they open onto; these keep their heights
    idx, fl, yr = pout["cuts"]
    np.savez_compressed(OUT / "portal_cuts.npz", idx=idx.astype(np.int64), floor=fl.astype(np.float32), year=yr.astype(np.float32))
    cut_stats = _portals.apply_cuts(dd["today"].copy(), dd["pre"].copy(), dd["year"].copy(), pout["cuts"])
    _portals.write(pout, SCENE, REPORTS, cut_stats)
    print(f"portals: {sum(not p['false'] for p in pout['portals'])} drawn, {sum(bool(p['false']) for p in pout['portals'])} "
          f"not; {cut_stats['cells']:,} ground cells opened")

    # raised rail runs with their own dates (data/manual/raised_rail_dates.yaml): a line whose run came into use after
    # the line opened is written once per period, the run drawn at grade (draped on the ground of the year) until its
    # start_year; scene/terrain.ts applyProfiles splits the line in time by each copy's `from` and `until`
    raised = [e for e in load_raised_dates() if e.get("before") != "none" and e.get("status") != "needs_check"]
    pre = np.load(OUT / "terrain_dated.npz")["pre"]
    raised_hits = {e["id"]: [] for e in raised}
    out_from, out_until = [], []
    for r in res:
        which, i, xs, ys, ss, grp, c, z, tunnel = (r[k] for k in ("which", "i", "xs", "ys", "ss", "grp", "c", "z", "tunnel"))
        periods = []
        if raised and grp == 1 and rail_start is not None and not (rail_elev is not None and rail_elev[i] in (1, 2, 3)):
            up = np.maximum(r["h"], ground_bilinear(pre, m, xs, ys))
            rruns = raised_runs(ss, z, up)
            dated = []
            for j, (a, b, mid) in enumerate(rruns):
                lo, la = scene_to_lonlat(np.array([xs[mid]]), np.array([ys[mid]]))
                for e in raised:
                    if _in_bbox(float(lo[0]), float(la[0]), e):
                        dated.append((j, float(e["start_year"])))
                        raised_hits[e["id"]].append((i, round(float(ss[b] - ss[a])), float(rail_start[i])))
                        break
            periods = raised_periods(float(rail_start[i]), float(rail_end[i]), dated)
        # the height over the carrier (tgO) is built and stays true when the ground is drawn exaggerated; the carrier
        # is relief and scales (scene/terrain.ts; reports/grade_audit.md, "Heights over the ground at 2x")
        o = z - r["zc"]
        seg = np.diff(ss, prepend=ss[0])
        k = "all"; stats[k][grp] += seg.sum()
        stats["bridge"][grp] += seg[c == 1].sum(); stats["tunnel"][grp] += seg[c == 2].sum()
        stats["elevated"][grp] += seg[c == 3].sum()
        stats["dip_bridge"][grp] += seg[(c == 0) & (r["dz_dip"] > 0.5)].sum()
        stats["dip_cut"][grp] += seg[(c == 0) & r["under"]].sum()
        zs = np.where(tunnel, z - TUNNEL_CODE_OFFSET, z)
        for f, u, flat in periods or [(-FAR_YEAR, FAR_YEAR, [])]:
            zp, op = zs.copy(), o.copy()
            for j in flat:
                a, b, _ = rruns[j]
                zp[a:b + 1] = -9999.0; op[a:b + 1] = 0.0   # at grade: draped on the ground of the year
            if zp[0] == -9999.0:
                zp[0] = up[0]   # a ring that starts draped would read as unprofiled (scene/elevated.ts lineOf)
            out_pos.append(np.column_stack([xs, ys])); out_z.append(zp); out_o.append(op); out_si.append(out_si[-1] + len(xs))
            out_src.append(i); out_which.append(which); out_from.append(f); out_until.append(u)
    # yard tracks on their bridges, bank to bank (pipeline/yard_bridges.py): all of the height is the banks' own relief
    n_yard = 0
    if (SCENE / "rail_yards.json").exists():
        from . import yard_bridges
        ylines, yon = yard_bridges.lines_of(_layer("rail_yards")[1])
        yrows = [i for i in np.flatnonzero(yon) if len(ylines[i]) > 1]
        for i, y in zip(yrows, yard_bridges.heights([ylines[i] for i in yrows], yard_bridges.banked(ylines, yon)[yrows], lambda x, y_: ground_bilinear(today, m, x, y_),
                                                    [np.c_[r["xs"], r["ys"], r["z"]][~r["tunnel"]] for r in res if r["which"] == 1], step)):
            out_pos.append(np.column_stack([y["xs"], y["ys"]])); out_z.append(y["z"]); out_o.append(np.zeros(len(y["z"])))
            out_si.append(out_si[-1] + len(y["z"])); out_src.append(i); out_which.append(3)
            out_from.append(-FAR_YEAR); out_until.append(FAR_YEAR)
            n_yard += 1
    print(f"yard tracks laid on their bridges: {n_yard}")
    pos = np.concatenate(out_pos).astype(np.float32).ravel()
    write_layer(SCENE, "terrain_profiles", len(out_src), {
        "positions": (pos, 2), "startIndices": (np.array(out_si, np.uint32), 1),
        "tgz": (np.concatenate(out_z).astype(np.float32), 1), "tgo": (np.concatenate(out_o).astype(np.float32), 1),
        "src": (np.array(out_src, np.uint32), 1), "which": (np.array(out_which, np.uint8), 1),
        "from": (np.array(out_from, np.float32), 1), "until": (np.array(out_until, np.float32), 1),
    }, meta={"source": "USGS 3DEP bare earth; bridges and tunnels from OpenStreetMap (c) OpenStreetMap contributors, "
                       "ODbL; elsewhere the dip rule (docs/terrain.md)",
             "note": f"tgz: absolute metres per vertex; a tunnel vertex is stored as z - {TUNNEL_CODE_OFFSET:g}; "
                     "tgo: the part of that z a structure adds over its carrier (a deck's clearance, a river "
                     "bridge's rise, an elevated deck; negative in a tunnel), which stays true when the ground is "
                     "drawn exaggerated; src indexes roads (which 0), rail (which 1), the Delaware bridges' decks (which 2), or "
                     "rail_yards (which 3, its tracks on a bridge); from and until: the years a "
                     "ring is drawn in, where a line has raised runs with their own dates (several rings per src, "
                     "data/manual/raised_rail_dates.yaml), else -10000 and 10000",
             "steel_viaducts": steel_viaducts(),
             "raised_unmatched": sorted(k for k, v in raised_hits.items() if not v)})
    km = lambda v: f"{v / 1000:.1f}"   # noqa: E731
    lines = ["# Terrain profiles", "", "Generated by `uv run pipeline terrain` (do not edit by hand). Length of the scene's",
             "expressways and ramps (roads cls 1 and 6), rail, and city streets on a bridge, followed every "
             f"{step:g} m, by what decides their height (docs/terrain.md, \"Profiles\").", "",
             "| | expressways and ramps, km | rail, km | Delaware bridges' decks, km | city streets on a bridge, km |",
             "|---|---|---|---|---|"]
    for k, lab in (("all", "all"), ("bridge", "OSM bridge"), ("tunnel", "OSM tunnel (drawn under the ground)"),
                   ("elevated", "an elevated line the rail layer marks (its deck height)"),
                   ("dip_bridge", "no OSM structure: a dip spanned (dip rule)"), ("dip_cut", "no OSM structure: a rise cut through (dip rule, drawn under the ground)")):
        lines.append(f"| {lab} | {km(stats[k][0])} | {km(stats[k][1])} | {km(stats[k][2])} | {km(stats[k][3])} |")
    lines += ["", f"OSM chains: {sum(c['st'] == 1 for c in chains)} bridges ({len(street_ids)} of them city streets'), "
              f"{sum(c['st'] == 2 for c in chains)} tunnels (ways joined end to end).", "",
              f"City streets: {len(street_pick)} centerline segments profiled, {len(street_dip_z)} of them (on "
              f"{n_strokes} streets) for a dip OSM does not tag (the street dip rule). Ramps: {ramp_ends} ramp ends "
              f"take the height of the line they join ({ramp_lowered} ramps brought down to a line they touch).", "",
              f"City streets over today's water spanned bank to bank (water_spans): {n_water} runs. Ramp crossings "
              f"with one line lifted over the other (lift_ramps): {ramps_lifted}; left as they are (an OSM tunnel, a junction, no room to come down): "
              f"{ramp_ramp}. Ramp tunnels the dip rule cut with no line over them, run on the ground instead "
              f"(surface_ramp_cuts): {ramp_cuts_up}. Expressway and ramp samples raised so a structure's end comes down at "
              f"{config.TERRAIN_DECK_END_GRADE:g} at most (ease_ends): {eased:,} ({eased * step / 1000:.1f} km). Expressway samples on OSM's "
              f"bridges raised to hold the deck between its high points (hold_viaducts): {held:,} ({held * step / 1000:.1f} km).", "", "River bridges (deck peak over the water, config.TERRAIN_RIVER_BRIDGE_CLEARANCE_FT; "
              "the abutments are the ends of each main-span chain continued along the deck):", ""]
    for bn, rb in river.items():
        lines.append(f"- {bn}: {rb['chains']} chains, {len(rb['main'])} over the water, {rb.get('roads', 0)} city streets "
                     f"(not expressways) on it; clearance {rb['clear_m']:.1f} m over a water level of {rb['water']:.1f} m; "
                     f"deck peak aimed for {rb['peak']:.1f} m, reached {rb['reached']:.1f} m, lowest along the middle half of the main span {rb['low']:.1f} m; abutments "
                     + ", ".join(f"{z0:.1f} and {z1:.1f} m high, {sp.length:,.0f} m apart" for sp, (z0, z1), _ in rb["spines"])
                     + ("; its deck is the one the survey measured" if any(q[2] for q in rb["spines"]) else ""))
    if raised:
        lines += ["", "Raised rail runs with their own dates (data/manual/raised_rail_dates.yaml; entries whose line was "
                  "built on its structure, `before: none`, and those with no source, `needs_check`, are left out). A run dated "
                  "after its line's start is drawn at "
                  "grade until then.", "",
                  "| entry | start | runs found (rail ring: length, line's start) | drawn at grade before its start |",
                  "|---|---|---|---|"]
        for e in raised:
            hits = raised_hits[e["id"]]
            late = [h for h in hits if float(e["start_year"]) > h[2] + YEAR_EPS]
            lines.append(f"| {e['id']} | {float(e['start_year']):g} | "
                         + ("; ".join(f"{k}: {L:,} m, {st:g}" for k, L, st in hits) or "none found: check the bbox")
                         + f" | {f'yes, {len(late)} run(s)' if late else 'no'} |")
    lines += ["", "Structures a line ran beside and parted from mid-way, so not taken as that line's "
              f"(config.TERRAIN_MATCH_SPLIT_M = {config.TERRAIN_MATCH_SPLIT_M:g} m):", "",
              "| line (layer: index) | OSM structure | where the run starts (lon, lat) | run, m |", "|---|---|---|---|"]
    lay = {0: "roads", 1: "rail", 2: "bridges"}
    for which, i, ci, L, lo, la in sorted(parted, key=lambda r: -r[3]):
        cc = chains[ci]
        lines.append(f"| {lay[which]}: {i} | {cc['kind']} {'bridge' if cc['st'] == 1 else 'tunnel'}"
                     f"{(' (' + ', '.join(sorted(cc['names'])) + ')') if cc.get('names') else ''} | {lo:.5f}, {la:.5f} | {L:,.0f} |")
    lines += ["", "City streets' spans against the deck the City's 2025 LiDAR measured (class 17; "
              "tools/make_street_decks.py, over the tiles fetched so far): the largest gap between the drawn street and "
              "the measured deck before the deck is used (the span drawn between its banks) and after "
              f"(config.TERRAIN_DECK_*). A span left as drawn climbs to its deck more steeply than {config.TERRAIN_DECK_GRADE:g}.", ""]
    if deck_tree is None:
        lines.append("No deck file: run `tools/make_street_decks.py decks`.")
    else:
        lines += ["| roads segment | at (lon, lat) | length with deck points, m | gap before, m | gap after, m | spans set |",
                  "|---|---|---|---|---|---|"]
        for i, lo, la, L, g0, g1, nr in sorted(deck_rows, key=lambda r: -r[4]):
            lines.append(f"| {i} | {lo:.5f}, {la:.5f} | {L:,.0f} | {g0:.1f} | {g1:.1f} | {nr} |")
        lines += ["", f"Deck points over an expressway or a ramp where it runs in a cut (the ground "
                  f"{config.TERRAIN_DECK_CUT_BESIDE_M[0]:g} to {config.TERRAIN_DECK_CUT_BESIDE_M[1]:g} m out on both sides "
                  f"{config.TERRAIN_DECK_OVER_M:g} m or more over it), taken for a street's bridge across the cut and not "
                  f"the line's own deck (deck_over_cut): {deck_cut_dropped:,} samples."]
    lines += ["", "City streets matched to an expressway's or a ramp's bridge that the survey shows run beside it (deck "
              f"points at fewer than {config.TERRAIN_DECK_MIN_SHARE:.0%} of the samples there) or under it (a deck "
              f"{config.TERRAIN_DECK_OVER_M:g} m or more over the street and the ground beside it, the street within "
              f"{config.TERRAIN_DECK_LEVEL_M:g} m of that ground; street_off_road_bridge), drawn on the ground:", ""]
    if off_bridge:
        lines += ["| roads segment | at (lon, lat) | taken off the bridge, m |", "|---|---|---|"]
        lines += [f"| {i} | {lo:.5f}, {la:.5f} | {L:,.0f} |" for i, lo, la, L in sorted(off_bridge)]
    else:
        lines.append("None.")
    lines += ["", "City streets matched to an expressway's or a ramp's bridge that the survey did not settle, and that "
              "OSM's bridge does not name, drawn at grade beside it as a frontage street (frontage_samples): "
              f"{len(frontage):,} segments, {sum(r[4] for r in frontage) / 1000:,.1f} km.", ""]
    if frontage:
        lines += ["| roads segment | street | at (lon, lat) | at grade, m |", "|---|---|---|---|"]
        lines += [f"| {i} | {nm or ''} | {lo:.5f}, {la:.5f} | {L:,.0f} |" for i, nm, lo, la, L in sorted(frontage)]
    (REPORTS / "terrain_profiles.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[4:]))


def _stale(out: Path, *inputs: Path) -> bool:
    return not out.exists() or any(p.exists() and p.stat().st_mtime > out.stat().st_mtime for p in inputs)


def run() -> None:
    tiles = sorted(OUT.glob("m*_*.tif"))
    if not tiles:
        raise SystemExit("terrain: no 3DEP tiles; run `uv run pipeline fetch --only terrain` first")
    if _stale(OUT / "ground5.npy", *tiles):
        grid()
    dates()
    profiles()   # the profiles and the portals' approach cuts (pipeline/portals.py), which export writes into the ground
    export()


if __name__ == "__main__":
    import sys
    {"run": run, "cuts": cuts, "grid": grid, "dates": dates, "export": export, "profiles": profiles}[sys.argv[1] if len(sys.argv) > 1 else "run"]()
