"""Relief, buried streams, and town ground (DESIGN.md 7).

- Relief: USGS 3DEP elevation (`pipeline fetch --only dem`), smoothed over RELIEF_SMOOTH_M so embankments and
  cuttings disappear, as a hillshade lit by the scene's one sun (DESIGN.md 10.4). Written as an RGBA image (dark where shaded, light
  where lit, transparent on the level) over the scene rectangle: data/scene/hillshade.png and hillshade.json. It is
  today's terrain; water layers are drawn over it.
- Buried streams: the Water Department's Historic Streams (`pipeline fetch --only historic_streams`; digitised from
  Ellet's 1842 survey). Pieces within STREAM_TODAY_GAP_M of today's water are left out (they are drawn as water).
  The rest is cut into STREAM_PIECE_M pieces; each is shown from the scene's start until the block it lies in or
  beside (within STREAM_BLOCK_SEARCH_M) is first built up, or for good if no block is near. Named streams can take a
  sourced end year from data/manual/stream_dates.yaml instead.
- Town ground: every block that is not mostly park or water, as flat triangles carrying the interval in which it
  filled, from the previous map epoch to its own (`start`, `full`). The app draws it in the town tone at a
  strength that rises over that interval and then stays, and only near buildings: `ground_near.png`, on the
  land-cover grid, holds the first year a building stands within GROUND_NEAR_M of each cell (written by
  `export_ground_near`, after the buildings are exported, since it reads their start years from the bundle).
"""
from __future__ import annotations

import json
from functools import lru_cache

import geopandas as gpd
import numpy as np
import shapely
import yaml

from . import config, open_ground, stream_net
from .binio import lonlat_to_scene, write_layer
from .geom import paths, to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, RAW, SCENE


def _blur(a: np.ndarray, sigma_px: float) -> np.ndarray:
    r = int(3 * sigma_px)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma_px) ** 2)
    k /= k.sum()
    pad = np.pad(a, r, mode="edge")
    rows = np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 1, pad)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 0, rows)


def hillshade(z: np.ndarray, dx: float, dy: float, azimuth: float = 315.0, altitude: float = 45.0) -> np.ndarray:
    """Lambertian hillshade, 0..1 (1 facing the light), for a grid with north up."""
    # rows run north to south, so the northward slope is minus the gradient along rows
    gr, gx = np.gradient(z, dy, dx)
    gy = -gr
    slope = np.arctan(np.hypot(gx, gy) * config.RELIEF_EXAGGERATION)
    aspect = np.arctan2(-gy, -gx)   # the downslope direction (0 east, 90 north)
    az, alt = np.radians(360.0 - azimuth + 90.0), np.radians(altitude)
    return np.clip(np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect), 0, 1)


def export_relief() -> None:
    import rasterio
    from PIL import Image
    src = RAW / "dem_3dep.tif"
    if not src.exists():
        print("relief: no DEM (`pipeline fetch --only dem`); skipped")
        return
    with rasterio.open(src) as r:
        z = r.read(1).astype("float64")
        b = r.bounds
        z[(z < -100) | ~np.isfinite(z)] = 0.0
        lat = (b.top + b.bottom) / 2
        dx = (b.right - b.left) / r.width * 111320 * np.cos(np.radians(lat))
        dy = (b.top - b.bottom) / r.height * 110540
    z = _blur(z, config.RELIEF_SMOOTH_M / ((dx + dy) / 2))
    s = hillshade(z, dx, dy, config.SUN_AZIMUTH_DEG, config.SUN_ALTITUDE_DEG)
    flat = np.sin(np.radians(config.SUN_ALTITUDE_DEG))
    d = s - flat
    alpha = np.clip(np.abs(d) * config.RELIEF_GAIN, 0, config.RELIEF_MAX_ALPHA)
    rgba = np.zeros(z.shape + (4,), dtype="uint8")
    rgba[..., :3] = np.where(d[..., None] > 0, 255, 0)
    rgba[..., 3] = (alpha * 255).astype("uint8")
    Image.fromarray(rgba, "RGBA").save(SCENE / "hillshade.png", optimize=True)
    x0, y0 = lonlat_to_scene(np.array([b.left]), np.array([b.bottom]))
    x1, y1 = lonlat_to_scene(np.array([b.right]), np.array([b.top]))
    (SCENE / "hillshade.json").write_text(json.dumps({
        "bounds": [float(x0[0]), float(y0[0]), float(x1[0]), float(y1[0])],
        "source": "USGS 3DEP elevation, smoothed; present-day terrain (DESIGN.md 7)"}))
    print(f"relief: {z.shape[1]}x{z.shape[0]} hillshade, cell about {dx:.0f} m")


def _stream_overrides() -> dict:
    f = MANUAL / "stream_dates.yaml"
    if not f.exists():
        return {}
    rows = yaml.safe_load(f.read_text(encoding="utf-8")).get("streams") or []
    return {r["name"]: float(r["end"]) for r in rows if r.get("status") != "needs_check"}


def buried_by_airfields(mid: np.ndarray, land, open_water) -> np.ndarray:
    """Whether each historic stream piece (its middle, a point) lies on an airport's land with no waterway that runs open
    today within AIRFIELD["stream_near_m"]: the field was graded over it."""
    return shapely.intersects(land, mid) & ~shapely.dwithin(open_water, mid, config.AIRFIELD["stream_near_m"])


def _on_airfields(pieces: gpd.GeoSeries) -> np.ndarray:
    """`buried_by_airfields` over the airports of data/scene/airfield_land.parquet (`pipeline airfields`)."""
    f = SCENE / "airfield_land.parquet"
    out = np.zeros(len(pieces), dtype=bool)
    if not f.exists():
        print("WARN streams: no airfield_land.parquet (run `pipeline airfields`); the 1842 creeks stay on the airfields")
        return out
    g = gpd.read_parquet(f)
    mid = shapely.line_interpolate_point(to_scene_xy(pieces).values, 0.5, normalized=True)
    for _, a in g.groupby("icao"):
        by = dict(zip(a["what"], a.geometry.values))
        out |= buried_by_airfields(mid, by["land"], by["open_water"])
    return out


def export_streams() -> None:
    src = RAW / "historic_streams.geojson"
    if not src.exists():
        print("streams: not fetched (`pipeline fetch --only historic_streams`); skipped")
        return
    ft = 1 / config.FT_TO_M
    s = gpd.read_file(src).to_crs(config.CRS_WORK)
    today = gpd.read_file(RAW / "hydro.geojson").to_crs(config.CRS_WORK).geometry.union_all()
    today = today.buffer(config.STREAM_TODAY_GAP_M * ft)
    # the lines as a network: joined where an end meets another line, corners rounded, each edge turned to run
    # downstream with the length of stream above it (pipeline/stream_net.py); for the drawn width only
    raw_lines, raw_names = [], []
    for g, name in zip(s.geometry.values, s["name"].astype(str).values):
        if g is None or g.is_empty:
            continue
        for ln in getattr(g, "geoms", [g]):
            if ln.geom_type == "LineString" and ln.length >= 1:
                raw_lines.append(ln); raw_names.append(name)
    noded = stream_net.node_lines(raw_lines, config.STREAM_JOIN_M * ft)
    edges = [stream_net.rounded(ln, config.STREAM_ROUND_M * ft) for _, ln in noded]
    flow = stream_net.upstream_lengths(edges, today, config.STREAM_JOIN_M * ft)
    pieces, names, above = [], [], []
    for (edge, base), (i, _) in zip(flow, noded):
        g = edge.difference(today)
        for ln in getattr(g, "geoms", [g]):
            if ln.is_empty or ln.length < 1:
                continue
            n = max(1, int(np.ceil(ln.length / (config.STREAM_PIECE_M * ft))))
            for k in range(n):
                seg = shapely.ops.substring(ln, k * ln.length / n, (k + 1) * ln.length / n)
                if seg.length > 0:
                    pieces.append(seg); names.append(raw_names[i])
                    above.append((base + edge.project(seg.interpolate(0.5, normalized=True))) * config.FT_TO_M)
    if not pieces:
        print("streams: nothing left after removing today's water")
        return
    blocks = gpd.read_parquet(SCENE / "blocks.parquet").to_crs(config.CRS_WORK)[["first_built", "geometry"]].dropna()
    pg = gpd.GeoDataFrame({"name": names}, geometry=pieces, crs=config.CRS_WORK)
    under = _on_airfields(pg.geometry)
    if under.any():
        print(f"streams: {int(under.sum())} pieces ({pg.length[under].sum() * config.FT_TO_M / 1000:.1f} km) under the airfields left out")
        pg, above = pg[~under].reset_index(drop=True), np.asarray(above)[~under]
    near = gpd.sjoin_nearest(pg.assign(geometry=pg.geometry.interpolate(0.5, normalized=True)), blocks, how="left",
                             max_distance=config.STREAM_BLOCK_SEARCH_M * ft)
    near = near[~near.index.duplicated()]
    end = near["first_built"].reindex(pg.index).astype(float).fillna(config.FOREVER).values
    over = _stream_overrides()
    for nm, yr in over.items():
        end = np.where(pg["name"].values == nm, yr, end)
    pg["end"] = end
    w_min, w_max = config.STREAM_WIDTH_M
    width = stream_net.width_m(np.asarray(above), w_min, w_max, config.STREAM_WIDTH_FULL_KM * 1000.0)
    scene = to_scene_xy(pg.geometry)
    pos, starts, srci = paths(scene.values, simplify_m=config.STREAM_SIMPLIFY_M)
    srci = np.asarray(srci)
    write_layer(SCENE, "streams", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (np.full(len(srci), float(config.YEAR_MIN), dtype="float32"), 1),
        "end": (pg["end"].values[srci].astype("float32"), 1),
        "width": (width[srci].astype("float32"), 1),
    }, meta={"source": "PWD Historic Streams (Ellet 1842), dated by the blocks built over them (DESIGN.md 7)",
             "width": "drawn width in metres, by the length of stream above each piece: a drawing convention, not a "
                      "measurement (config.STREAM_WIDTH_M)"})
    gone = np.isfinite(end) & (end < config.FOREVER)
    print(f"streams: {len(raw_lines)} lines in {len(edges)} edges; length above a piece, median {np.median(above) / 1000:.1f} km, "
          f"most {np.max(above) / 1000:.1f} km; drawn {width.min():.1f} to {width.max():.1f} m wide")
    print(f"streams: {len(pg)} pieces; {int(gone.sum())} end when their block is built, {int((~gone).sum())} stay; "
          f"{len(over)} sourced end years")

def _share_covered(blocks: gpd.GeoDataFrame, cover: gpd.GeoSeries) -> np.ndarray:
    """Share of each block's area under `cover`, intersecting only block and part pairs whose boxes touch."""
    parts = gpd.GeoDataFrame(geometry=cover.explode(index_parts=False).reset_index(drop=True), crs=blocks.crs)
    bi, pi = parts.sindex.query(blocks.geometry.values, predicate="intersects")
    covered = np.zeros(len(blocks))
    if len(bi):
        area = shapely.area(shapely.intersection(blocks.geometry.values[bi], parts.geometry.values[pi]))
        np.add.at(covered, bi, area)
    return covered / blocks.geometry.area.values


def mostly_park_or_water(blocks: gpd.GeoDataFrame) -> np.ndarray:
    """True for blocks (EPSG:2272) that are mostly a large park or water: no town ground.
    Park and water parts are made disjoint first (each layer unioned), so overlapping polygons are not counted twice."""
    parks = gpd.read_file(RAW / "parks.geojson").to_crs(config.CRS_WORK)
    big_parks = gpd.GeoSeries([parks[parks.geometry.area > config.BLOCK_BIG_PARK_SQFT].geometry.union_all()], crs=config.CRS_WORK)
    water = gpd.GeoSeries([gpd.read_file(RAW / "hydro.geojson").to_crs(config.CRS_WORK).geometry.union_all()], crs=config.CRS_WORK)
    park = _share_covered(blocks, big_parks)
    wet = _share_covered(blocks, water)
    return (park >= config.BLOCK_MAX_PARK_SHARE) | (wet >= config.BLOCK_MAX_WATER_SHARE)


def prev_epoch(fb: np.ndarray) -> np.ndarray:
    """The map epoch before each block's first_built (the founding for the earliest)."""
    out = np.full(len(fb), float(config.FOUNDING_YEAR))
    for e in sorted(config.EXTENT_EPOCHS):
        out = np.where(fb > e, float(e), out)
    return out



def export_ground() -> None:
    b = gpd.read_parquet(SCENE / "blocks.parquet")
    # each polygon carries its block's id: the rows 0..n-1
    assert (b.block_id.to_numpy() == np.arange(len(b))).all(), "blocks.parquet block_id is not its row index"
    b = b[b.first_built.notna() & b.geometry.notna() & ~b.geometry.is_empty].reset_index(drop=True)
    b = b[~mostly_park_or_water(b)].reset_index(drop=True)
    full = b.first_built.values.astype("float64")
    start = prev_epoch(full)
    scene = to_scene_xy(b.geometry.to_crs(config.CRS_OUT))
    pos_parts, starts, st, fu, bk, n = [], [0], [], [], [], 0
    for g, s0, s1, bid in zip(scene.values, start, full, b.block_id.values):
        pos, tris = triangulate(np.array([g], dtype=object))
        if len(tris) == 0:
            continue
        qpos, qstarts = tris_as_polygons(pos, tris)
        pos_parts.append(qpos)
        starts.extend((qstarts[1:] + n).tolist())
        n += len(qpos) // 2
        k = len(qstarts) - 1
        st.append(np.full(k, s0, dtype="float32"))
        fu.append(np.full(k, s1, dtype="float32"))
        bk.append(np.full(k, bid, dtype="float32"))
    # towns beyond the county (DESIGN.md 7): one polygon over the land beyond today's city limits, at full strength from
    # the start; where and when it shows comes from ground_near.png, which holds the USGS sheets' town years there
    nb = 0
    if (SCENE / "topo_cells.parquet").exists():
        city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry.union_all()
        beyond = to_scene_xy(gpd.GeoSeries([shapely.box(*config.SCENE_BBOX).difference(city)], crs=config.CRS_OUT))
        pos, tris = triangulate(np.array(beyond.values, dtype=object))
        if len(tris):
            qpos, qstarts = tris_as_polygons(pos, tris)
            pos_parts.append(qpos)
            starts.extend((qstarts[1:] + n).tolist())
            n += len(qpos) // 2
            nb = len(qstarts) - 1
            st.append(np.full(nb, YEAR0, dtype="float32"))
            fu.append(np.full(nb, YEAR0, dtype="float32"))
            bk.append(np.full(nb, 65535, dtype="float32"))          # in no block
    st, fu = np.concatenate(st), np.concatenate(fu)
    write_layer(SCENE, "ground", len(starts) - 1, {
        "positions": (np.concatenate(pos_parts), 2), "startIndices": (np.asarray(starts, dtype="uint32"), 1),
        "start": (st, 1), "full": (fu, 1), "end": (np.full(len(st), config.FOREVER, dtype="float32"), 1),
        "block": (np.concatenate(bk), 1),
    }, meta={
        "source": "blocks (DESIGN.md 6.3) that are not mostly park or water; strength rises from `start` (the "
                  "previous map epoch) to `full` (the block's own epoch); and the land beyond the county, where "
                  "ground_near.png holds the USGS sheets' town years (DESIGN.md 7); `block`, each polygon's block_id "
                  "(65535 for none), for the land tint, and `blocks`, the blocks' signature"})
    print(f"ground: {len(b)} blocks, {len(starts) - 1} triangles ({nb} beyond the county)")


YEAR0, YEAR_SPAN = 1600.0, 426.0   # years are stored in 8 bits: 0..254 over 1600..2026, 255 for never


def fold_years(near: np.ndarray) -> np.ndarray:
    """Years for `ground_near.png`: every year whose town ground is whole before the scene opens becomes GROUND_NEAR_OLD_YEAR."""
    return np.where(near < 2026 - 2, config.GROUND_NEAR_OLD_YEAR, near)      # the ground comes in over 1.5 years, and a code is 1.7


def indexed(rgb: np.ndarray):
    """An RGB picture of at most 256 colours as an indexed PNG image: the browser decodes the same pixels from a smaller file."""
    from PIL import Image
    colours, i = np.unique(rgb.reshape(-1, 3), axis=0, return_inverse=True)
    im = Image.fromarray(i.reshape(rgb.shape[:2]).astype("uint8"), "P")
    if len(colours) > 256:
        raise ValueError(f"{len(colours)} colours do not fit an indexed picture")
    im.putpalette(colours.astype("uint8").tobytes())
    return im


def export_ground_near() -> None:
    """Town ground near buildings (DESIGN.md 7): on the land-cover grid, the first year any building of the bundle
    (any tier) stands within GROUND_NEAR_M of each cell, as the red of a PNG in the 8-bit year code (255: never), and in green how green the ground is there. Footprints
    are burned with all-touched cells, earliest last, then spread by a minimum over a disc of GROUND_NEAR_M."""
    from PIL import Image
    from rasterio.features import rasterize
    from rasterio.transform import from_bounds
    from .binio import read_layer
    lc = SCENE / "landcover.json"
    if not lc.exists() or not (SCENE / "buildings.json").exists():
        print("ground near: no land cover or no buildings bundle; skipped")
        return
    x0, y0, x1, y1 = json.loads(lc.read_text())["bounds"]
    w, h = Image.open(SCENE / "landcover.png").size
    tr = from_bounds(x0, y0, x1, y1, w, h)
    _, a = read_layer(SCENE, "buildings")
    pos = a["positions"].reshape(-1, 2).astype("float64")
    si = a["startIndices"].astype("int64")
    start = a["start"].astype("float64")
    rise = a.get("rise")
    if rise is not None:   # a building with a sourced construction start stands from then (DESIGN.md 10.1)
        start = np.where((rise > 0) & (rise < start), rise, start)
    ring = np.repeat(np.arange(len(si) - 1), np.diff(si))
    polys = shapely.polygons(shapely.linearrings(pos, indices=ring))
    order = np.argsort(-start)   # latest first, so the earliest is burned last and wins
    first = rasterize(((polys[i], float(start[i])) for i in order if polys[i] is not None and not polys[i].is_empty),
                      out_shape=(h, w), transform=tr, fill=np.inf, all_touched=True, dtype="float64")
    cell = ((x1 - x0) / w + (y1 - y0) / h) / 2
    r = int(np.ceil(config.GROUND_NEAR_M / cell))
    near = first.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if (dx * dx + dy * dy) * cell * cell > (config.GROUND_NEAR_M + cell / 2) ** 2 or (dx == 0 and dy == 0):
                continue
            sh = np.full_like(first, np.inf)
            sh[max(dy, 0):h + min(dy, 0), max(dx, 0):w + min(dx, 0)] = first[max(-dy, 0):h - max(dy, 0), max(-dx, 0):w - max(dx, 0)]
            near = np.minimum(near, sh)
    beyond = _beyond_town(tr, (h, w), cell)
    near = np.minimum(near, beyond)
    near[[0, -1], :] = np.inf; near[:, [0, -1]] = np.inf   # the image's edge is never town, so nothing runs on past it
    # and how green the ground round the buildings is, by the land cover (pipeline/open_ground.py lots), where town shows
    import rasterio
    with rasterio.open(RAW / "dem_3dep.tif") as dem:
        green = open_ground.lots((dem.height, dem.width), dem.transform, dem.crs)      # the land-cover grid is the elevation model's
    out = np.zeros((h, w, 3), dtype="uint8")
    out[..., 0] = _year_byte(fold_years(near))
    out[..., 1] = np.where(_dilate(_dilate(np.isfinite(near))), open_ground.steps(green), 0)
    indexed(out).save(SCENE / "ground_near.png", optimize=True)
    (SCENE / "ground_near.json").write_text(json.dumps({
        "bounds": [x0, y0, x1, y1], "year0": YEAR0, "year_span": YEAR_SPAN, "near_m": config.GROUND_NEAR_M,
        "source": "first year a building of the bundle stands within near_m of each cell (DESIGN.md 7)"}))
    print(f"ground near: {w}x{h} cells, {np.isfinite(near).mean():.1%} near a building at some date (radius {r} cells)")


def treeless(covered: np.ndarray, trees: np.ndarray, dx: float, dy: float) -> np.ndarray:
    """The cells of a grid (`dx` by `dy` metres) where the City's 2025 survey covers the ground and finds no trees
    (config.CANOPY_SURVEY), from the square metres of each cell it covers and those under trees (park_map.survey_cells)."""
    from scipy import ndimage
    k = config.CANOPY_SURVEY
    size = tuple(2 * int(round(k["reach_m"] / d)) + 1 for d in (dy, dx))
    near = lambda a: ndimage.uniform_filter(a.astype("float64"), size, mode="constant")
    # a cell of the survey is a survey tile's metre, so a full cell's count can fall a few short of its area
    full = covered >= k["covered"] * dx * dy
    bare = full & (near(trees) < k["trees"] * near(covered))
    lab, n = ndimage.label(bare)
    return bare & (np.bincount(lab.ravel(), minlength=n + 1)[lab] * dx * dy >= k["patch_ha"] * 1e4)


@lru_cache(maxsize=1)
def _survey(k: int) -> tuple[np.ndarray, np.ndarray] | None:
    """park_map.survey_cells on the elevation model's grid, each cell cut `k` by `k`; None without the survey."""
    import rasterio
    from . import park_map
    if not park_map.TREES.exists():
        print("land: no 2025 survey grids; woods and crowns painted from the 2022 land cover alone")
        return None
    with rasterio.open(RAW / "dem_3dep.tif") as r:
        return park_map.survey_cells(r.transform * r.transform.scale(1 / k, 1 / k), (r.height * k, r.width * k), r.crs)


def _near_cells(cell0: float) -> int:
    """How many canopy cells (config.CANOPY_NEAR_CELL_M) an elevation cell of `cell0` metres is cut into, each way."""
    return max(1, int(round(cell0 / config.CANOPY_NEAR_CELL_M)))


def export_canopy_near() -> None:
    """Neighbourhood canopy (DESIGN.md 7, Trees; illustrative): the share of each CANOPY_NEAR_CELL_M cell under tree
    canopy today in the 2022 land cover (LANDCOVER_CANOPY_CLASSES), on the land-cover grid refined to that cell, as a
    grey PNG (0..255 for 0..1). Parks are left out, since they draw their own groves, as is the main water. The app
    places crowns at that density near town (look/canopy.ts NeighbourhoodTreesExtension), each from a year set by rule."""
    import rasterio
    from PIL import Image
    from rasterio.features import rasterize
    from rasterio.warp import Resampling, reproject
    from .network import load_tiger_water
    src = RAW / "dem_3dep.tif"
    lcj = SCENE / "landcover.json"
    if not (src.exists() and lcj.exists() and config.LANDCOVER_TIF.exists()):
        print("canopy near: no DEM, land cover, or EnviroAtlas raster; skipped")
        return
    with rasterio.open(src) as r:
        b, crs = r.bounds, r.crs
        lat = (b.top + b.bottom) / 2
        cell0 = (b.right - b.left) / r.width * 111320 * np.cos(np.radians(lat))
    k = _near_cells(cell0)
    with rasterio.open(src) as r:
        shape = (r.height * k, r.width * k)
        tr = r.transform * r.transform.scale(1 / k, 1 / k)
    canopy = np.zeros(shape, dtype="float32")
    with rasterio.open(config.LANDCOVER_TIF) as lc:
        f = 3   # read at 3 m (mode), enough for a 10 m share
        cls = lc.read(1, out_shape=(lc.height // f, lc.width // f), resampling=Resampling.mode)
        trf = lc.transform * lc.transform.scale(lc.width / cls.shape[1], lc.height / cls.shape[0])
        tree = np.isin(cls, config.LANDCOVER_CANOPY_CLASSES).astype("float32")
        del cls
        reproject(tree, canopy, src_transform=trf, src_crs=lc.crs, dst_transform=tr, dst_crs=crs,
                  resampling=Resampling.average, src_nodata=None, dst_nodata=0)
        del tree
    parks = gpd.read_file(RAW / "parks.geojson").to_crs(config.CRS_OUT)
    tiger = load_tiger_water().to_crs(config.CRS_OUT)
    big = tiger.to_crs(config.CRS_WORK).geometry.area * config.FT_TO_M ** 2 >= config.SHORELINE_MAIN_WATER_KM2 * 1e6
    out = rasterize(((g, 1) for g in list(parks.geometry) + list(tiger.geometry[big.values]) if g is not None),
                    out_shape=shape, transform=tr, dtype="uint8").astype(bool)
    canopy[out] = 0
    seen = _survey(k)
    if seen is not None:
        dy = (b.top - b.bottom) / shape[0] * 110540
        bare, area = treeless(*seen, cell0 / k, dy) & (canopy > 0), cell0 / k * dy / 1e4
        print(f"canopy near: {(canopy * bare).sum() * area:,.0f} ha of {canopy.sum() * area:,.0f} ha of crowns left out, "
              "where the 2025 survey finds no trees")
        canopy[bare] = 0
    canopy[[0, -1], :] = 0; canopy[:, [0, -1]] = 0
    Image.fromarray(np.round(np.clip(canopy, 0, 1) * 255).astype("uint8"), "L").save(SCENE / "canopy_near.png", optimize=True)
    x0, y0, x1, y1 = json.loads(lcj.read_text())["bounds"]
    # where the app draws: tiles of CANOPY_NEAR_TILE cells holding any cell over 10% canopy, merged along rows, as
    # [x0, y0, x1, y1] in scene metres (row 0 of the image is the north edge)
    t = config.CANOPY_NEAR_TILE
    th, tw = -(-shape[0] // t), -(-shape[1] // t)
    pad = np.zeros((th * t, tw * t), dtype="float32")
    pad[:shape[0], :shape[1]] = canopy
    any_ = pad.reshape(th, t, tw, t).max(axis=(1, 3)) > 0.1
    sx, sy = (x1 - x0) / shape[1], (y1 - y0) / shape[0]
    tiles = []
    for i in range(th):
        row = np.r_[False, any_[i], False].astype(int)
        for a, bb in zip(np.flatnonzero(np.diff(row) == 1), np.flatnonzero(np.diff(row) == -1)):
            tiles.append([round(x0 + a * t * sx, 1), round(y1 - min((i + 1) * t, shape[0]) * sy, 1),
                          round(x0 + min(bb * t, shape[1]) * sx, 1), round(y1 - i * t * sy, 1)])
    (SCENE / "canopy_near.json").write_text(json.dumps({
        "bounds": [x0, y0, x1, y1], "cell_m": cell0 / k, "tiles": tiles,
        "years": list(config.CANOPY_NEAR_YEARS), "grow_years": config.CANOPY_NEAR_GROW_YEARS,
        "source": "share of each cell under tree canopy in EPA EnviroAtlas 2022 1 m land cover, parks, main water, "
                  "and ground where the City's 2025 LiDAR finds no trees left out (DESIGN.md 7, Trees)"}))
    print(f"canopy near: {shape[1]}x{shape[0]} cells of {cell0 / k:.1f} m; {(canopy > 0.1).mean():.1%} of cells over "
          f"10% canopy")


def _beyond_town(tr, shape: tuple[int, int], cell: float) -> np.ndarray:
    """Towns beyond the county (DESIGN.md 7) on the land-cover grid: the year town ground starts on each cell, from the
    USGS sheets measured on a grid (pipeline/topo.py, data/scene/topo_cells.parquet); inf inside the county, on the
    main water bodies, and where the sheets never show town. Within a grid cell's interval (the last sheet that does
    not show it to the first that does) the town arrives in patches about TOPO_CELL_NOISE_M across, in an order set by
    a smooth noise (# heuristic), and the outline is smoothed over TOPO_CELL_SMOOTH_M so that it does not follow the
    grid. A cell already town on the earliest sheet eases in over TOPO_CELL_EARLY_EASE_Y years before it (confidence
    0: its start is the date of the map, not of the town)."""
    from rasterio.features import rasterize
    from .network import load_tiger_water
    f = SCENE / "topo_cells.parquet"
    if not f.exists():
        return np.full(shape, np.inf)
    c = gpd.read_parquet(f)
    unbuilt = np.where(c.early.values, c.first_seen.values - config.TOPO_CELL_EARLY_EASE_Y, c.unbuilt_at.values).astype("float64")
    geom = to_scene_xy(c.geometry.to_crs(config.CRS_OUT)).values
    first = rasterize(zip(geom, c.first_seen.values.astype("float64")), out_shape=shape, transform=tr, fill=np.inf, dtype="float64")
    lo = rasterize(zip(geom, unbuilt), out_shape=shape, transform=tr, fill=np.inf, dtype="float64")
    # outline: the grid's town mask (at its last date) smoothed, then cut at one half; cells the smoothing adds take
    # the dates of the nearest grid cell
    town = np.isfinite(first)
    keep = _blur(town.astype("float64"), config.TOPO_CELL_SMOOTH_M / cell) >= 0.5
    for _ in range(int(np.ceil(config.TOPO_CELL_SMOOTH_M / cell)) + 1):
        gap = keep & ~np.isfinite(first)
        if not gap.any():
            break
        for a in (first, lo):
            g = a.copy()
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                g = np.minimum(g, np.roll(a, (dy, dx), axis=(0, 1)))
            a[gap] = g[gap]
    q = _value_noise(shape, max(1, int(round(config.TOPO_CELL_NOISE_M / cell))), 7)
    year = np.where(keep & np.isfinite(first), lo + (first - lo) * q, np.inf)
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry
    water = load_tiger_water().to_crs(config.CRS_OUT)
    big = water.to_crs(config.CRS_WORK).geometry.area * config.FT_TO_M ** 2 >= config.SHORELINE_MAIN_WATER_KM2 * 1e6
    out = rasterize(((g, 1) for g in list(to_scene_xy(city).values) + list(to_scene_xy(water.geometry[big.values]).values)),
                    out_shape=shape, transform=tr, fill=0, dtype="uint8").astype(bool)
    year[out] = np.inf
    print(f"ground near: town beyond the county on {np.isfinite(year).mean():.1%} of cells "
          f"({len(c)} grid cells of {config.TOPO_CELL_M:.0f} m, {int(c.early.sum())} on the earliest sheet)")
    return year


def _year_byte(y: np.ndarray) -> np.ndarray:
    out = np.round((np.clip(y, YEAR0, YEAR0 + YEAR_SPAN) - YEAR0) / YEAR_SPAN * 254)
    return np.where(np.isfinite(y) & (y < config.FOREVER), out, 255).astype("uint8")


def _dilate(m: np.ndarray) -> np.ndarray:
    o = m.copy()
    o[1:] |= m[:-1]; o[:-1] |= m[1:]; o[:, 1:] |= m[:, :-1]; o[:, :-1] |= m[:, 1:]
    return o


def _value_noise(shape: tuple[int, int], cell: int, seed: int) -> np.ndarray:
    """Smooth noise in 0..1 with features about `cell` grid cells across (bilinear over a random lattice)."""
    rng = np.random.default_rng(seed)
    gy, gx = shape[0] // cell + 2, shape[1] // cell + 2
    lat = rng.random((gy, gx))
    y = np.arange(shape[0]) / cell
    x = np.arange(shape[1]) / cell
    y0, x0 = np.floor(y).astype(int), np.floor(x).astype(int)
    fy, fx = (y - y0)[:, None], (x - x0)[None, :]
    a, b = lat[y0][:, x0], lat[y0][:, x0 + 1]
    c, d = lat[y0 + 1][:, x0], lat[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def draft_lowland(z: np.ndarray, water: np.ndarray, transform) -> gpd.GeoDataFrame:
    """Land no higher than LOWLAND_MAX_ELEV_M that is connected to tidal water through such land (# heuristic). Fill has
    since raised much of the old marsh, so this understates it; tracing from the survey scans refines it (DESIGN.md 7)."""
    from rasterio.features import shapes
    low = (z <= config.LOWLAND_MAX_ELEV_M) & ~water
    reached = low & _dilate(water)
    for _ in range(2000):
        nxt = low & _dilate(reached)
        if (nxt == reached).all():
            break
        reached = nxt
    geoms = [shapely.geometry.shape(g) for g, v in shapes(reached.astype("uint8"), mask=reached, transform=transform) if v == 1]
    g = gpd.GeoSeries(geoms, crs=config.CRS_OUT).to_crs(config.CRS_WORK)
    g = g[g.area * config.FT_TO_M ** 2 >= 20000].simplify(30).to_crs(config.CRS_OUT)   # drop specks under 2 ha
    n = len(g)
    return gpd.GeoDataFrame({"source": ["draft: USGS 3DEP elevation <= LOWLAND_MAX_ELEV_M m, connected to tidal water"] * n,
                             "survey_year": [None] * n, "status": ["draft"] * n}, geometry=list(g.values), crs=config.CRS_OUT)


def export_landcover() -> None:
    """One image over the DEM grid (DESIGN.md 7): R 255 where woodland stands today, else the 8-bit year (YEAR0 + v / 254 *
    YEAR_SPAN) by which all farmland was cleared; G how far the ground is paved or bare, inside the city only (0..255, half
    where it is as much green); B a line from fields (0) by grass (128) to marsh (255). Inside the city the measured land
    cover decides (pipeline/open_ground.py), and beyond it the rule. The app turns each cell into tones (10.2)."""
    import rasterio
    from PIL import Image
    from rasterio.features import rasterize
    from rasterio.warp import Resampling, reproject
    from .network import load_tiger_water
    src = RAW / "dem_3dep.tif"
    if not src.exists():
        print("landcover: no DEM (`pipeline fetch --only dem`); skipped")
        return
    with rasterio.open(src) as r:
        z = r.read(1).astype("float64")
        tr, crs, shape, b = r.transform, r.crs, (r.height, r.width), r.bounds
    z[(z < -100) | ~np.isfinite(z)] = 99.0
    lat = (b.top + b.bottom) / 2
    dx = (b.right - b.left) / shape[1] * 111320 * np.cos(np.radians(lat))
    dy = (b.top - b.bottom) / shape[0] * 110540

    tiger = load_tiger_water().to_crs(config.CRS_OUT)
    big = tiger.to_crs(config.CRS_WORK).geometry.area * config.FT_TO_M ** 2 >= config.SHORELINE_MAIN_WATER_KM2 * 1e6
    water = rasterize(((g, 1) for g in tiger.geometry[big.values]), out_shape=shape, transform=tr, dtype="uint8").astype(bool)

    # lowland: the traced file if there is one, else a draft from the elevation model, written for tracing
    f = MANUAL / "lowland.geojson"
    if not f.exists():
        draft_lowland(z, water, tr).to_file(f, driver="GeoJSON")
        print(f"landcover: wrote a draft {f.name} (status draft; trace from the survey scans to refine)")
    lw = gpd.read_file(f).to_crs(config.CRS_OUT)
    lw = lw[lw.get("status", "draft") != "needs_check"]
    lowland = rasterize(((g, 1) for g in lw.geometry), out_shape=shape, transform=tr, dtype="uint8").astype(bool)

    # built: the year town ground starts on each cell (the block's previous map epoch); never outside blocks
    bl = gpd.read_parquet(SCENE / "blocks.parquet")
    bl = bl[bl.first_built.notna()].reset_index(drop=True)
    bl = bl[~mostly_park_or_water(bl)].to_crs(config.CRS_OUT)
    start = prev_epoch(bl.first_built.values.astype(float))
    built = np.full(shape, np.inf)
    for yr in sorted(set(start), reverse=True):   # earlier years drawn last, so they win where blocks touch
        sel = start == yr
        m = rasterize(((g, 1) for g in bl.geometry[sel]), out_shape=shape, transform=tr, dtype="uint8").astype(bool)
        built[m] = yr

    # canopy today (EnviroAtlas 2022, Philadelphia County only), as a share of each cell
    canopy = np.zeros(shape, dtype="float32")
    if config.LANDCOVER_TIF.exists():
        with rasterio.open(config.LANDCOVER_TIF) as lc:
            f4 = 4   # read at 4 m (mode), enough for a 20 m share
            cls = lc.read(1, out_shape=(lc.height // f4, lc.width // f4), resampling=Resampling.mode)
            tr4 = lc.transform * lc.transform.scale(lc.width / cls.shape[1], lc.height / cls.shape[0])
            tree = np.isin(cls, config.LANDCOVER_CANOPY_CLASSES).astype("float32")
            reproject(tree, canopy, src_transform=tr4, src_crs=lc.crs, dst_transform=tr, dst_crs=crs,
                      resampling=Resampling.average, src_nodata=None, dst_nodata=0)
    else:
        print(f"landcover: {config.LANDCOVER_TIF} not found; no canopy today")

    # slope on the smoothed relief
    zs = _blur(z, config.RELIEF_SMOOTH_M / ((dx + dy) / 2))
    gr, gx = np.gradient(zs, dy, dx)
    slope = np.degrees(np.arctan(np.hypot(gr, gx)))

    # woodlots, steep land, and land wooded today stay wooded until built; the rest was cleared for fields
    # (# heuristic; DESIGN.md 7)
    n2 = _value_noise(shape, 22, 2)
    # canopy in patches of about a hectare or more: the share smoothed over ~100 m, so street-tree clumps drop out
    wood_today = _blur(canopy.astype("float64"), config.WOOD_MIN_PATCH_M / ((dx + dy) / 2)) >= config.WOOD_CANOPY_SHARE
    keep = wood_today | (slope >= config.WOOD_SLOPE_DEG) | (n2 >= np.quantile(n2, 1 - config.WOOD_REMNANT_SHARE))
    grove = _blur(canopy.astype("float64"), config.OPEN_GROUND["wood_smooth_cells"]) >= config.WOOD_CANOPY_SHARE
    seen = _survey(_near_cells(dx))
    if seen is not None:   # no wood is painted where the City's 2025 survey finds no trees
        k = _near_cells(dx)
        bare = treeless(*(a.reshape(shape[0], k, shape[1], k).sum((1, 3)) for a in seen), dx, dy)
        lost, ha = keep & bare & ~water & np.isinf(built), dx * dy / 1e4
        print(f"landcover: woods left out on {lost.sum() * ha:,.0f} ha of {(keep & ~water & np.isinf(built)).sum() * ha:,.0f} "
              "ha outside town blocks, where the 2025 survey finds no trees")
        keep &= ~bare
        grove &= ~bare

    # inside the city no slope, woodlot, or low-lying land is guessed at: woods are the measured canopy alone, marsh is
    # OpenStreetMap's, and the rest is grass, or paved or bare ground, by the land cover
    found = open_ground.measured(shape, tr, crs)
    line, hard = np.where(lowland, open_ground.MARSH, open_ground.FIELD), np.zeros(shape)
    if found is not None:
        keep = np.where(found.city, grove, keep)
        hard = np.where(found.city, found.hard, 0)
        line = np.where(found.city, np.where(found.marsh, open_ground.MARSH, open_ground.GRASS), line)
        free, ha = found.city & ~water & np.isinf(built), dx * dy / 1e4
        print(f"landcover: of {free.sum() * ha:,.0f} ha inside the city and outside town blocks, {(free & (hard >= 0.5)).sum() * ha:,.0f} "
              f"paved or bare, {(free & (hard < 0.5) & keep).sum() * ha:,.0f} woods, the rest grass or marsh")
    wood = keep & np.isinf(built)

    rgb = np.zeros(shape + (3,), dtype="uint8")
    rgb[..., 0] = np.where(wood, 255, _year_byte(np.full(1, float(config.WOOD_CLEAR_BY)))[0])
    rgb[..., 1] = np.round(np.clip(hard, 0, 1) * 15) * 17      # 16 steps: the GPU's filter smooths between cells
    rgb[..., 2] = line
    indexed(rgb).save(SCENE / "landcover.png", optimize=True)
    x0, y0 = lonlat_to_scene(np.array([b.left]), np.array([b.bottom]))
    x1, y1 = lonlat_to_scene(np.array([b.right]), np.array([b.top]))
    (SCENE / "landcover.json").write_text(json.dumps({
        "bounds": [float(x0[0]), float(y0[0]), float(x1[0]), float(y1[0])],
        "year0": YEAR0, "year_span": YEAR_SPAN, "wood_rule_on": bool(config.WOOD_RULE_ON),
        "channels": open_ground.CHANNELS,
        "source": "rule-drawn land cover (DESIGN.md 7): block epochs, EPA EnviroAtlas 2022 canopy, USGS 3DEP slope, lowland, no woods where the City's 2025 LiDAR finds no trees; "
                  "inside the city, paved, bare, and green ground by the EnviroAtlas cover and marsh by OpenStreetMap (ODbL)"}))
    land = ~water
    print(f"landcover: {shape[1]}x{shape[0]} cells; lowland {lowland[land].mean():.1%} of land; "
          f"woodland today {wood[land].mean():.1%}; canopy today >= "
          f"{config.WOOD_CANOPY_SHARE:.0%} in patches on {int(wood_today.sum())} cells; woodland rule "
          f"{'on' if config.WOOD_RULE_ON else 'off (no source recorded yet)'}")


def run() -> None:
    export_relief()
    export_streams()
    export_ground()
    export_landcover()
    export_canopy_near()
    from . import park_map   # what stands inside today's parks (DESIGN.md 7, Parks); skipped without its sources
    park_map.run()
    from . import park_paths   # its paths and structures from OSM, drawn over the map
    park_paths.run()
    if (SCENE / "park_paths.json").exists():
        from . import park_osm   # benches, lamps, and play equipment beside those paths
        park_osm.run()
    from . import treetops   # single trees for the 3D trees near the camera (DESIGN.md 7); after the buildings layer
    treetops.run()
