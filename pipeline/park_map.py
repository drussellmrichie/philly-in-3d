"""What stands inside today's parks (DESIGN.md 7, Parks; docs/design/water_land.md, Park map): a map, on a grid of
PARK_MAP_CELL_M, of where the trees are and what the ground is between them, baked into a texture atlas the park
shader reads (app/src/scene/look/canopy.ts ParkTreesExtension).

    uv run pipeline park-map      # data/scene/park_map_atlas.png, park_map_index.png, park_map.json; reports/park_map.md

Sources, in the order each is used:
- Trees: the City's LiDAR of April 2025 (tools/make_tree_heights.py; data/raw/trees_city2025): a 1 m cell is a tree
  where its high-vegetation points stand PARK_TREE_MIN_M or more above the ground. The survey was flown leaf-off, so a
  crown is a net of branches with holes in it; the holes are closed over PARK_TREE_CLOSE_CELLS cells. Points on a tower's
  face classed as vegetation (reports/tree_heights.md) are dropped: tree cells taller than PARK_TOWER_MIN_M within
  PARK_TOWER_NEAR_CELLS of a roof cell. Where the survey has a gap (a tile whose file on the server is short: `survey_gap`,
  reports/park_map.md) or no tile, the land cover's canopy stands in. Ground with no trees in the survey and canopy in
  the land cover of 2022 is otherwise cleared ground, and stays clear.
- Ground: EPA EnviroAtlas 1 m land cover, 2022 (config.LANDCOVER_TIF): paving (roads, other impervious, bare ground,
  structures, and impervious under canopy), water, and low vegetation, which is lawn.
- Ball fields, courts, and tracks: OpenStreetMap's leisure=pitch and leisure=track areas (data/raw/osm_pitches.parquet,
  `pipeline fetch --only osm_pitches`). A pitch is a court where its sport is played on a hard surface
  (PARK_COURT_SPORTS) or its surface is hard (PARK_HARD_SURFACES), or it is a track; otherwise it is a field.

The map is drawn only inside the City's park properties (data/raw/parks.geojson) and the named plazas drawn as parks
(data/manual/plazas.geojson; network.park_properties), the same polygons the parks layer draws. Each texel holds
two values: the share of the cell under trees (red), and the ground as one code on a line
field - lawn - paving - court (green; PARK_CODES), so that the GPU's linear filter between two neighbours on that line
gives a mix of the two (a lawn's edge on a field, a court in paving). Water is not on the line; a pond is drawn by the
water layer where TIGER has it, and EnviroAtlas water elsewhere is drawn as paving's neighbour, lawn (the report counts
it). The atlas holds only tiles that are neither all wood nor all lawn; the index says, per tile, which.
"""
from __future__ import annotations

import json
from functools import lru_cache

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config
from .binio import scene_to_lonlat
from .geom import to_scene_xy
from .paths import RAW, REPORTS, SCENE

TREES = RAW / "trees_city2025"
PITCHES = RAW / "osm_pitches.parquet"
LIDAR_TILE_FT = 2640.0
LIDAR_Y_OFFSET_FT = 792.0   # tile corners: x a multiple of 2640 ft, y 792 ft past one (read from the tiles)
# EnviroAtlas classes (the raster's metadata): 1 water, 3 tree canopy, 4 scrub, 5 low vegetation, 6 barren, 7 structures,
# 8 other impervious, 9 roads, 10 to 12 canopy over structures, other impervious, roads
EA_WATER = (1,)
EA_PAVED = (6, 7, 8, 9, 10, 11, 12)
EA_CANOPY = config.LANDCOVER_CANOPY_CLASSES
UNIFORM_LAWN, UNIFORM_WOOD = 1, 2   # index values of a tile with no atlas slot; 0 is "not park"; slots start at 3
FIRST_SLOT = 3
_TILE_EMPTY: dict[str, tuple[int, int, float, bool]] = {}   # per survey tile read: its largest empty rectangle (m), contact, a gap
_TILE_COUNTS: dict[tuple[int, int], tuple[int, int]] = {}   # per survey tile read: tower cells dropped, holes closed


def _parks_scene() -> tuple[gpd.GeoDataFrame, shapely.Geometry]:
    """The park properties in scene metres (repaired as pipeline/network.py export_parks repairs them) and their union."""
    from .network import park_properties
    p = park_properties()
    p = p[p.geometry.notna() & ~p.geometry.is_empty].reset_index(drop=True)
    xy = to_scene_xy(p.geometry)
    whole = [shapely.union_all([shapely.buffer(shapely.make_valid(q), 0) for q in getattr(g, "geoms", [g])]) for g in xy.values]
    p = gpd.GeoDataFrame(p.drop(columns="geometry"), geometry=whole, crs=None)
    return p, shapely.union_all(whole)


def _affine_from_scene(transformer) -> callable:
    """local(x0, y0, span) gives a function taking scene metres (x, y arrays) to the transformer's CRS, as an affine
    map fitted on the square of `span` at (x0, y0): over one tile both projections are linear to well under a
    centimetre."""
    def local(x0: float, y0: float, span: float):
        pts = np.array([[x0, y0], [x0 + span, y0], [x0, y0 + span]])
        lon, lat = scene_to_lonlat(pts[:, 0], pts[:, 1])
        X, Y = transformer.transform(lon, lat)
        ax, ay = (X[1] - X[0]) / span, (Y[1] - Y[0]) / span
        bx, by = (X[2] - X[0]) / span, (Y[2] - Y[0]) / span
        return lambda x, y: (X[0] + ax * (x - x0) + bx * (y - y0), Y[0] + ay * (x - x0) + by * (y - y0))
    return local


def _largest_empty(empty: np.ndarray) -> tuple[int, int, int, int]:
    """The largest rectangle of True cells: (r0, r1, c0, c1), half-open."""
    n, m = empty.shape
    run = np.zeros(m, int)
    best, box = 0, (0, 0, 0, 0)
    for r in range(n):
        run = np.where(empty[r], run + 1, 0)
        stack: list[tuple[int, int]] = []        # (first column, height), heights rising
        for c, h in enumerate(run.tolist() + [0]):
            first = c
            while stack and stack[-1][1] >= h:
                first, tall = stack.pop()
                if tall * (c - first) > best:
                    best, box = tall * (c - first), (r - tall + 1, r + 1, first, c)
            if h:
                stack.append((first, h))
    return box


def empty_rectangle(points: np.ndarray) -> tuple[tuple[int, int, int, int], int, float]:
    """The largest rectangle of a survey tile with no tree or roof point (cells of 1 m: r0, r1, c0, c1), how many of the
    tile's edges it reaches, and the least share of points along an inner side (1.0 when it has none)."""
    k = config.PARK_GAP_COARSE_M
    n, m = points.shape[0] // k, points.shape[1] // k
    v = points[:n * k, :m * k].reshape(n, k, m, k).any((1, 3))
    r0, r1, c0, c1 = _largest_empty(~v)
    sides = [v[r0 - 1, c0:c1]] if r0 > 0 else []
    sides += [v[r1, c0:c1]] if r1 < n else []
    sides += [v[r0:r1, c0 - 1]] if c0 > 0 else []
    sides += [v[r0:r1, c1]] if c1 < m else []
    contact = min((float(s.mean()) for s in sides if len(s)), default=1.0)
    grow = lambda a, end, full: full if a == end else a * k   # the tile's last cells, past the coarse grid
    return (r0 * k, grow(r1, n, points.shape[0]), c0 * k, grow(c1, m, points.shape[1])), 4 - len(sides), contact


def survey_gap(points: np.ndarray) -> np.ndarray:
    """Cells of a survey tile the survey does not cover, because the file on the server is short: a rectangle with no
    point at all whose inner sides points run right up to (config.PARK_GAP_*). Cleared ground is empty too, but its edge
    is ragged. `points` is True where the tile has a tree or roof point."""
    out = np.zeros(points.shape, bool)
    (r0, r1, c0, c1), edges, contact = empty_rectangle(points)
    long_ = min(r1 - r0, c1 - c0) >= config.PARK_GAP_MIN_M
    if (long_ or edges >= 3) and contact >= config.PARK_GAP_CONTACT_MIN:
        out[r0:r1, c0:c1] = True
    return out


@lru_cache(maxsize=24)
def _lidar_tile(key: tuple[int, int]) -> tuple[np.ndarray, np.ndarray, float, float, float] | None:
    """The cleaned tree mask of one survey tile (row 0 south), the cells the survey does not cover, its corner in feet,
    and its cell in feet (the counts of tower cells dropped and holes closed go to _TILE_COUNTS). None where the survey
    has no tile."""
    from scipy import ndimage
    f = TREES / lidar_tile_name(key)
    if not f.exists():
        return None
    d = np.load(f)
    h = d["h"].astype(np.float32) * float(d["step_m"])
    roof = d["roof"] > 0
    tree = h >= config.PARK_TREE_MIN_M
    near = ndimage.binary_dilation(roof, iterations=config.PARK_TOWER_NEAR_CELLS)
    tower = tree & near & (h > config.PARK_TOWER_MIN_M)
    tree &= ~tower
    k = config.PARK_TREE_CLOSE_CELLS
    closed = ndimage.binary_closing(tree, structure=np.ones((2 * k + 1, 2 * k + 1), bool)) & ~roof if k else tree
    _TILE_COUNTS[key] = (int(tower.sum()), int((closed & ~tree).sum()))
    points = (h > 0) | roof
    gap = survey_gap(points)
    (r0, r1, c0, c1), _, contact = empty_rectangle(points)
    _TILE_EMPTY[f.stem] = (r1 - r0, c1 - c0, contact, bool(gap.any()))
    return closed, gap, float(d["x0_ft"]), float(d["y0_ft"]), float(d["cell_ft"])


def _tile_cells(key: tuple[int, int], tr, shape: tuple[int, int], crs) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    """One survey tile on a raster grid: the grid's cells (flat index) the tile reaches, and in each how many of the
    tile's covered 1 m cells there are and how many of those are trees."""
    from pyproj import Transformer
    t = _lidar_tile(key)
    if t is None:
        return None
    tree, gap, x0, y0, cell = t
    ny, nx = tree.shape
    # over one tile the change of projection is linear to well under a cell
    X, Y = Transformer.from_crs(config.CRS_WORK, crs, always_xy=True).transform(
        [x0, x0 + nx * cell, x0], [y0, y0, y0 + ny * cell])
    u, v = np.meshgrid((np.arange(nx) + 0.5) / nx, (np.arange(ny) + 0.5) / ny)
    c, r = ~tr * (X[0] + u * (X[1] - X[0]) + v * (X[2] - X[0]), Y[0] + u * (Y[1] - Y[0]) + v * (Y[2] - Y[0]))
    c, r = np.floor(c).astype(np.int64), np.floor(r).astype(np.int64)
    ok = (c >= 0) & (c < shape[1]) & (r >= 0) & (r < shape[0]) & ~gap
    if not ok.any():
        return None
    at, inv = np.unique(r[ok] * shape[1] + c[ok], return_inverse=True)
    return at, np.bincount(inv), np.bincount(inv, weights=tree[ok]).astype(np.int64)


def survey_cells(tr, shape: tuple[int, int], crs, every: int = 1) -> tuple[np.ndarray, np.ndarray]:
    """The survey on a raster grid (`tr`, `shape`, `crs`): per cell, the square metres it covers and those under trees. `every`: one tile in so many.
    Only inside the city: the tiles reach past its line, and there they are empty without saying so."""
    from concurrent.futures import ProcessPoolExecutor
    from functools import partial
    keys = [(round(int(f.stem[:5]) * 100 / LIDAR_TILE_FT), round((int(f.stem[6:12]) - LIDAR_Y_OFFSET_FT) / LIDAR_TILE_FT))
            for f in sorted(TREES.glob("*.npz"))[::every]]
    covered, trees = np.zeros(shape[0] * shape[1], np.float32), np.zeros(shape[0] * shape[1], np.float32)
    with ProcessPoolExecutor(4) as pool:
        for got in pool.map(partial(_tile_cells, tr=tr, shape=shape, crs=crs), keys, chunksize=8):
            if got is not None:
                covered[got[0]] += got[1]
                trees[got[0]] += got[2]
    covered, trees = covered.reshape(shape), trees.reshape(shape)
    from rasterio.features import geometry_mask
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(crs).geometry
    out = geometry_mask(city, shape, tr, all_touched=False)
    covered[out] = trees[out] = 0
    return covered, trees


def _sample_lidar(X: np.ndarray, Y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Tree (bool) and covered (bool: the survey covers the point) at state-plane feet X, Y."""
    tree = np.zeros(X.shape, bool)
    have = np.zeros(X.shape, bool)
    kx = np.floor(X / LIDAR_TILE_FT).astype(int)
    ky = np.floor((Y - LIDAR_Y_OFFSET_FT) / LIDAR_TILE_FT).astype(int)
    for a, b in set(zip(kx.ravel().tolist(), ky.ravel().tolist())):
        t = _lidar_tile((a, b))
        if t is None:
            continue
        m, gap, x0, y0, cell = t
        sel = (kx == a) & (ky == b)
        c = np.clip(((X[sel] - x0) / cell).astype(int), 0, m.shape[1] - 1)
        r = np.clip(((Y[sel] - y0) / cell).astype(int), 0, m.shape[0] - 1)
        tree[sel] = m[r, c]
        have[sel] = ~gap[r, c]
    return tree, have


def _sample_ea(src, X: np.ndarray, Y: np.ndarray) -> np.ndarray:
    """EnviroAtlas class at points X, Y in the raster's CRS (0 outside it), nearest cell."""
    from rasterio.windows import Window
    inv = ~src.transform
    c, r = inv * (X, Y)
    c, r = np.floor(c).astype(int), np.floor(r).astype(int)
    c0, r0 = max(c.min(), 0), max(r.min(), 0)
    c1, r1 = min(c.max() + 1, src.width), min(r.max() + 1, src.height)
    out = np.zeros(X.shape, np.uint8)
    if c1 <= c0 or r1 <= r0:
        return out
    win = src.read(1, window=Window(c0, r0, c1 - c0, r1 - r0))
    ok = (c >= c0) & (c < c1) & (r >= r0) & (r < r1)
    out[ok] = win[r[ok] - r0, c[ok] - c0]
    return out


def is_court(leisure, sport, surface) -> np.ndarray:
    """Courts and tracks (True) and fields (False) from OSM's leisure, sport (one or several, ';'-separated), and surface."""
    sport = pd.Series(sport).fillna("").str.lower()
    surf = pd.Series(surface).fillna("").str.lower()
    court_sport = sport.apply(lambda s: any(x.strip() in config.PARK_COURT_SPORTS for x in s.split(";")) if s else False)
    return (court_sport | surf.isin(config.PARK_HARD_SURFACES) | (pd.Series(leisure) == "track")).values


def lidar_tile_name(key: tuple[int, int]) -> str:
    """The survey tile's file name for a grid key (x and y in tiles of LIDAR_TILE_FT; tools/make_tower_massing.py names
    a tile by its south-west corner: x in hundreds of feet, y in feet)."""
    x0 = key[0] * LIDAR_TILE_FT
    y0 = key[1] * LIDAR_TILE_FT + LIDAR_Y_OFFSET_FT
    return f"{int(x0 // 100):05d}E{int(y0):06d}N.npz"


def _pitches_scene() -> gpd.GeoDataFrame:
    """OSM pitches and tracks in scene metres, each with `court` (bool)."""
    g = gpd.read_parquet(PITCHES)
    g["court"] = is_court(g["leisure"].values, g["sport"].values, g["surface"].values)
    g["kind"] = np.where(g["court"], "court", "field")
    xy = to_scene_xy(g.geometry)
    return gpd.GeoDataFrame(g.drop(columns="geometry"), geometry=[shapely.make_valid(q) for q in xy.values], crs=None)


def _tile_samples(tx: int, ty: int, ctx: dict) -> dict:
    """The 1 m samples of one tile and its margin: park mask, tree, ground code, and counts."""
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    T, M = ctx["tile_m"], ctx["margin_m"]
    n = int(T + 2 * M)                      # 1 m samples, row 0 north
    west, north = tx * T - M, (ty + 1) * T + M
    tr = from_origin(west, north, 1.0, 1.0)
    xs = west + 0.5 + np.arange(n)
    ys = north - 0.5 - np.arange(n)
    x, y = np.meshgrid(xs, ys)
    win = shapely.box(west, north - n, west + n, north)
    park_g = [g for g in ctx["park_tree"].query(win, predicate="intersects")]
    park = rasterize([(ctx["park_geoms"][i], 1) for i in park_g], out_shape=(n, n), transform=tr, dtype="uint8").astype(bool) \
        if park_g else np.zeros((n, n), bool)
    to_sp = ctx["to_sp"](west, north - n, n)
    X, Y = to_sp(x, y)
    tree, have = _sample_lidar(X, Y)
    to_ea = ctx["to_ea"](west, north - n, n)
    E = _sample_ea(ctx["ea"], *to_ea(x, y))
    ea_tree = np.isin(E, EA_CANOPY)
    gap = ~have                             # a short survey tile, or none: the land cover's canopy stands in
    tree = np.where(gap, ea_tree, tree)
    # the ground: lawn, paving (and water, drawn as lawn), then pitches over both
    code = np.full((n, n), config.PARK_CODES["lawn"], np.float32)
    paved = np.isin(E, EA_PAVED)
    # the land cover's paving where OSM maps nothing (pipeline/park_paths.py draws what it maps): not by a drawn road
    # (its verge, or the road itself on the photo), not by an OSM path or area, and only in patches large enough to be
    # a lot or a plaza rather than the photo's noise (# heuristic; config.PARK_EA_PAVED_*)
    drop = np.zeros((n, n), bool)
    for key in ("road_buf", "osm_buf"):
        hits = list(ctx[key + "_tree"].query(win, predicate="intersects"))
        if hits:
            drop |= rasterize([(ctx[key][i], 1) for i in hits], out_shape=(n, n), transform=tr, dtype="uint8").astype(bool)
    kept = paved & ~drop
    if kept.any():
        from scipy import ndimage
        lab, nl = ndimage.label(kept)
        size = np.bincount(lab.ravel())
        kept &= size[lab] >= config.PARK_EA_PAVED_MIN_M2
    code[kept] = config.PARK_CODES["paved"]
    pit = [i for i in ctx["pitch_tree"].query(win, predicate="intersects")]
    if pit:
        for court in (False, True):   # courts last: a court inside a field's outline (a backstop's pad) stays a court
            sel = [ctx["pitch_geoms"][i] for i in pit if ctx["pitch_court"][i] == court]
            if sel:
                m = rasterize([(g, 1) for g in sel], out_shape=(n, n), transform=tr, dtype="uint8").astype(bool)
                code[m] = config.PARK_CODES["court" if court else "field"]
    return {"park": park, "tree": tree, "code": code, "water": np.isin(E, EA_WATER), "gap": gap & park,
            "ea_tree": ea_tree, "ea_paved": paved, "ea_dropped": paved & ~kept}


def _paving_masks(union: shapely.Geometry) -> dict:
    """Shapes where the land cover's paving is not used (scene metres): drawn roads widened by PARK_EA_PAVED_ROAD_M
    each side, and OSM's park paths and areas widened by PARK_EA_PAVED_OSM_M (pipeline/park_paths.py)."""
    from .binio import read_layer
    out = {}
    try:
        _, r = read_layer(SCENE, "roads")
        pos, st, w = r["positions"].reshape(-1, 2), r["startIndices"].astype(int), r["width"]
        lines = [shapely.linestrings(pos[a:b]) for a, b in zip(st[:-1], st[1:])]
        bufs = shapely.buffer(np.array(lines, dtype=object), w / 2 + config.PARK_EA_PAVED_ROAD_M, cap_style="flat")
        near = union.buffer(50.0)
        out["road_buf"] = [g for g in bufs if g.intersects(near)]
    except FileNotFoundError:
        out["road_buf"] = []
    from . import park_paths
    if park_paths.FEATURES.exists():
        b = park_paths.build()
        pieces, pw, _, _ = b["paths"]
        osm = list(shapely.buffer(np.array(pieces, dtype=object), pw / 2 + config.PARK_EA_PAVED_OSM_M))
        osm += list(shapely.buffer(np.array(b["areas"][0], dtype=object), config.PARK_EA_PAVED_OSM_M))
        out["osm_buf"] = osm
    else:
        out["osm_buf"] = []
    for k in ("road_buf", "osm_buf"):
        out[k + "_tree"] = shapely.STRtree(out[k])
    print(f"park map: land-cover paving not used near {len(out['road_buf']):,} road pieces and {len(out['osm_buf']):,} OSM features")
    return out


def _report(stats: dict, sites: list[dict]) -> None:
    s = stats
    km2 = lambda c: f"{c / 1e6:,.2f} km2"
    lines = [
        "# Park map: trees and ground inside today's parks",
        "",
        "Generated by `uv run pipeline park-map` (pipeline/park_map.py). Trees from the City's LiDAR of April 2025 "
        "(tools/make_tree_heights.py), the ground from EPA EnviroAtlas 1 m land cover (2022), ball fields and courts "
        "from OpenStreetMap. Areas are counted on the 1 m samples inside the City's park properties.",
        "",
        "| | |",
        "|---|---|",
        f"| park area | {km2(s['park'])} |",
        f"| under trees (LiDAR, cleaned) | {km2(s['tree'])} ({s['tree'] / s['park']:.0%}) |",
        f"| under canopy in the land cover | {km2(s['ea_tree'])} ({s['ea_tree'] / s['park']:.0%}) |",
        f"| tree in one and not the other | LiDAR only {km2(s['lidar_only'])}, land cover only {km2(s['ea_only'])} |",
        f"| survey gaps (land cover's canopy used) | {km2(s['gap'])} |",
        f"| tower cells dropped (survey tiles read) | {s['tower']:,} |",
        f"| leaf-off holes closed (survey tiles read) | {s['closed']:,} |",
        f"| paving in the land cover | {km2(s['ea_paved'])}, of which {km2(s['ea_dropped'])} not used (by a road, by an "
        "OSM path or area, or in a patch under the minimum) |",
        f"| paving drawn from the land cover | {km2(s['paved'])} ({s['paved'] / s['park']:.0%}); OSM's paths and areas "
        "are drawn over the map (reports/park_paths.md) |",
        f"| fields | {km2(s['field'])} |",
        f"| courts and tracks | {km2(s['court'])} |",
        f"| water in the land cover (drawn as lawn) | {km2(s['water'])} |",
        f"| pitches inside parks | {s['pitches_field']:,} fields, {s['pitches_court']:,} courts and tracks |",
        f"| tiles of {s['tile_m']:.0f} m | {s['tiles']:,} with park: {s['slots']:,} in the atlas, {s['wood']:,} all wood, {s['lawn']:,} all lawn |",
        f"| atlas | {s['atlas_w']} x {s['atlas_h']} texels of {s['cell_m']:.0f} m |",
        "",
        "## Check sites",
        "",
        "| park | area | trees | paving (land cover) | fields | courts |",
        "|---|---|---|---|---|---|",
    ]
    for r in sites:
        a = max(r["park"], 1)
        lines.append(f"| {r['name']} | {r['park'] / 1e4:.2f} ha | {r['tree'] / a:.0%} | {r['paved'] / a:.0%} | "
                     f"{r['field'] / a:.0%} | {r['court'] / a:.0%} |")
    gaps = {k: v for k, v in sorted(_TILE_EMPTY.items()) if v[3]}
    rest = sorted(v[2] for v in _TILE_EMPTY.values() if not v[3] and min(v[0], v[1]) >= config.PARK_GAP_MIN_M)
    lines += ["", "## Survey gaps", "",
              "A tile whose file on the server is short ends in a ruled line: points run right up to the sides of the empty "
              "rectangle. Cleared ground is empty too, with a ragged edge. Contact is the least share of points along an inner "
              f"side of the tile's largest empty rectangle; a gap has at least {config.PARK_GAP_CONTACT_MIN:.0%}.", "",
              "| survey tile | empty rectangle | contact |", "|---|---|---|"]
    lines += [f"| {k} | {v[0]:,} x {v[1]:,} m | {v[2]:.0%} |" for k, v in gaps.items()]
    if rest:
        lines += ["", f"The other {len(rest):,} tiles read with an empty rectangle of {config.PARK_GAP_MIN_M:.0f} m or more: contact "
                  f"median {np.median(rest):.0%}, most {rest[-1]:.0%}."]
    (REPORTS / "park_map.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def run() -> None:
    import rasterio
    from PIL import Image
    from pyproj import Transformer
    if not TREES.is_dir() or not config.LANDCOVER_TIF.exists() or not PITCHES.exists():
        print("park map: no LiDAR tree grid, land cover, or OSM pitches; skipped "
              "(tools/make_tree_heights.py fetch; pipeline fetch --only osm_pitches)")
        return
    parks, union = _parks_scene()
    pitches = _pitches_scene()
    in_park = pitches.geometry.intersects(union.buffer(5)).values
    pitches = pitches[in_park].reset_index(drop=True)
    cell = config.PARK_MAP_CELL_M
    nc = config.PARK_MAP_TILE_CELLS
    T = cell * nc
    pad = config.PARK_MAP_PAD_CELLS
    slot = nc + 2 * pad
    K = config.PARK_MAP_COARSE                 # the coarse atlas: nc / K cells of K * cell, padded by one
    cslot = nc // K + 2
    margin = K                                 # samples are taken this many cells round each tile, for the coarse pad
    # tiles that hold park
    x0, y0, x1, y1 = union.bounds
    ix0, iy0 = int(np.floor(x0 / T)), int(np.floor(y0 / T))
    ix1, iy1 = int(np.floor(x1 / T)), int(np.floor(y1 / T))
    gx, gy = np.meshgrid(np.arange(ix0, ix1 + 1), np.arange(iy0, iy1 + 1))
    boxes = shapely.box(gx * T, gy * T, (gx + 1) * T, (gy + 1) * T)
    shapely.prepare(union)
    hit = shapely.intersects(union, boxes)
    tiles = sorted(zip(gx[hit].tolist(), gy[hit].tolist()), key=lambda t: (int(t[0] * T // 800), t[1], t[0]))   # about a survey tile wide, for its cache
    print(f"park map: {len(tiles):,} tiles of {T:.0f} m hold park")
    to_sp = Transformer.from_crs(config.CRS_OUT, config.CRS_WORK, always_xy=True)
    ea = rasterio.open(config.LANDCOVER_TIF)
    to_ea = Transformer.from_crs(config.CRS_OUT, ea.crs, always_xy=True)
    ctx = {"tile_m": T, "margin_m": margin * cell, "park_geoms": list(parks.geometry.values),
           "park_tree": shapely.STRtree(list(parks.geometry.values)),
           "pitch_geoms": list(pitches.geometry.values), "pitch_tree": shapely.STRtree(list(pitches.geometry.values)),
           "pitch_court": pitches["court"].values, "to_sp": _affine_from_scene(to_sp), "to_ea": _affine_from_scene(to_ea),
           "ea": ea, **_paving_masks(union)}
    codes = config.PARK_CODES
    keys = ("park", "tree", "ea_tree", "lidar_only", "ea_only", "gap", "paved", "field", "court", "water", "ea_paved",
            "ea_dropped")
    stats = {k: 0 for k in keys}
    # check sites: the named parks, counted on their own polygons
    site_idx = {name: np.flatnonzero(parks["official_name"].fillna("").str.contains(rx, case=False, regex=True).values)
                for name, rx in config.PARK_MAP_SITES.items()}
    site_geom = {name: shapely.union_all([parks.geometry.values[i] for i in ix]) for name, ix in site_idx.items() if len(ix)}
    site_stats = {name: {"name": name, **{k: 0 for k in ("park", "tree", "paved", "field", "court")}} for name in site_geom}
    index = np.zeros((iy1 - iy0 + 1, ix1 - ix0 + 1), np.uint16)    # row 0 south here; flipped on write
    slabs: list[np.ndarray] = []
    cslabs: list[np.ndarray] = []
    n_wood = n_lawn = 0
    f = int(cell)   # 1 m samples per cell edge
    for k, (tx, ty) in enumerate(tiles):
        s = _tile_samples(tx, ty, ctx)
        park = s["park"]
        tree = s["tree"] & park
        code = np.where(park, s["code"], codes["lawn"])
        # counts over the tile's core
        mm = margin * f
        core = (slice(mm, -mm), slice(mm, -mm))
        pk = park[core]
        stats["park"] += int(pk.sum())
        stats["tree"] += int(tree[core].sum())
        stats["ea_tree"] += int((s["ea_tree"][core] & pk).sum())
        stats["lidar_only"] += int((tree[core] & ~s["ea_tree"][core]).sum())
        stats["ea_only"] += int((s["ea_tree"][core] & pk & ~tree[core]).sum())
        stats["gap"] += int(s["gap"][core].sum())
        stats["water"] += int((s["water"][core] & pk).sum())
        stats["ea_paved"] += int((s["ea_paved"][core] & pk).sum())
        stats["ea_dropped"] += int((s["ea_dropped"][core] & pk).sum())
        for name, kc in (("paved", "paved"), ("field", "field"), ("court", "court")):
            stats[name] += int(((code[core] == codes[kc]) & pk).sum())
        for name, g in site_geom.items():
            tb = shapely.box(tx * T, ty * T, (tx + 1) * T, (ty + 1) * T)
            if not g.intersects(tb):
                continue
            from rasterio.features import rasterize
            from rasterio.transform import from_origin
            n = park.shape[0]
            m = rasterize([(g, 1)], out_shape=(n, n), transform=from_origin(tx * T - mm, (ty + 1) * T + mm, 1.0, 1.0),
                          dtype="uint8").astype(bool)[core] & pk
            st = site_stats[name]
            st["park"] += int(m.sum()); st["tree"] += int((tree[core] & m).sum())
            for kc in ("paved", "field", "court"):
                st[kc] += int(((code[core] == codes[kc]) & m).sum())
        # to cells: shares over f x f samples
        n = park.shape[0] // f
        R = tree.reshape(n, f, n, f).mean((1, 3))
        G = code.reshape(n, f, n, f).mean((1, 3))
        inner = (slice(margin, margin + nc), slice(margin, margin + nc))
        lawn_g = (np.abs(G[inner] - codes["lawn"]) < 1).all()
        if lawn_g and (R[inner] >= 0.98).all():
            index[ty - iy0, tx - ix0] = UNIFORM_WOOD; n_wood += 1; continue
        if lawn_g and (R[inner] <= 0.02).all():
            index[ty - iy0, tx - ix0] = UNIFORM_LAWN; n_lawn += 1; continue
        index[ty - iy0, tx - ix0] = FIRST_SLOT + len(slabs)
        a = margin - pad
        rgb = np.zeros((slot, slot, 3), np.uint8)
        rgb[..., 0] = np.round(R[a:a + slot, a:a + slot] * 255)
        rgb[..., 1] = np.round(G[a:a + slot, a:a + slot])
        slabs.append(rgb)
        nk = n // K                                # the coarse level: margin is K cells, one coarse cell
        crgb = np.zeros((cslot, cslot, 3), np.uint8)
        crgb[..., 0] = np.round(R.reshape(nk, K, nk, K).mean((1, 3)) * 255)
        crgb[..., 1] = np.round(G.reshape(nk, K, nk, K).mean((1, 3)))
        cslabs.append(crgb)
        if (k + 1) % 500 == 0:
            print(f"  {k + 1:,} tiles, {len(slabs):,} in the atlas")
    ea.close()
    cols = config.PARK_MAP_ATLAS_COLS
    rows = max(1, -(-len(slabs) // cols))
    atlas = np.zeros((rows * slot, cols * slot, 3), np.uint8)
    atlas[..., 1] = codes["lawn"]
    for i, rgb in enumerate(slabs):
        r, c = divmod(i, cols)
        atlas[r * slot:(r + 1) * slot, c * slot:(c + 1) * slot] = rgb
    Image.fromarray(atlas, "RGB").save(SCENE / "park_map_atlas.png", optimize=True)
    coarse = np.zeros((rows * cslot, cols * cslot, 3), np.uint8)
    coarse[..., 1] = codes["lawn"]
    for i, rgb in enumerate(cslabs):
        r, c = divmod(i, cols)
        coarse[r * cslot:(r + 1) * cslot, c * cslot:(c + 1) * cslot] = rgb
    Image.fromarray(coarse, "RGB").save(SCENE / "park_map_coarse.png", optimize=True)
    idx = index[::-1]                                              # row 0 north, as the image's
    Image.fromarray(np.stack([idx & 255, idx >> 8, np.zeros_like(idx)], -1).astype(np.uint8), "RGB").save(
        SCENE / "park_map_index.png", optimize=True)
    (SCENE / "park_map.json").write_text(json.dumps({
        "origin": [ix0 * T, iy0 * T], "tiles": [int(index.shape[1]), int(index.shape[0])], "tile_m": T, "cell_m": cell,
        "tile_cells": nc, "pad": pad, "atlas_cols": cols, "atlas": [int(atlas.shape[1]), int(atlas.shape[0])],
        "coarse": K, "coarse_atlas": [int(coarse.shape[1]), int(coarse.shape[0])],
        "codes": codes, "uniform": {"lawn": UNIFORM_LAWN, "wood": UNIFORM_WOOD}, "first_slot": FIRST_SLOT,
        "measured_from": config.PARK_MEASURED_FROM, "blend_years": config.PARK_MEASURED_BLEND_YEARS,
        "source": "trees: City of Philadelphia LiDAR, April 2025 (PASDA); ground: EPA EnviroAtlas 1 m land cover 2022; "
                  "fields and courts: OpenStreetMap (ODbL). Inside PPR_Properties (DESIGN.md 7, Parks)"}))
    stats.update(tower=sum(a for a, _ in _TILE_COUNTS.values()), closed=sum(b for _, b in _TILE_COUNTS.values()))
    stats.update(tile_m=T, cell_m=cell, tiles=len(tiles), slots=len(slabs), wood=n_wood, lawn=n_lawn,
                 atlas_w=atlas.shape[1], atlas_h=atlas.shape[0],
                 pitches_field=int((~pitches["court"]).sum()), pitches_court=int(pitches["court"].sum()))
    _report(stats, list(site_stats.values()))
    print(f"park map: {len(slabs):,} tiles in a {atlas.shape[1]}x{atlas.shape[0]} atlas, {n_wood:,} all wood, "
          f"{n_lawn:,} all lawn; {stats['tree'] / max(stats['park'], 1):.0%} of park under trees "
          f"(land cover {stats['ea_tree'] / max(stats['park'], 1):.0%}); reports/park_map.md")
