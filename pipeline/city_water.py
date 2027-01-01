"""Docks, basins, and ponds that TIGER's area water leaves out (DESIGN.md 7): the City's own hydrography.

TIGER draws the rivers and the larger ponds. The City's hydrography layer (data/raw/hydro.geojson) also holds the Navy
Yard's shipyard dock, the refuge's marsh pools, reservoirs' basins, and small ponds, drawn from its aerial photos. It is
older than the 2022 land cover, and some of what it calls water is filled or dry. So a place is drawn as water where both
say so: a piece of the City's water that the scene leaves dry, over `least_m2` and more than a sliver along a shore, of
which the land cover calls `least_share` or more water (config.CITY_WATER). A culverted stream runs under the ground and is
not taken."""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config
from .paths import RAW, SCENE

FILE = RAW / "hydro.geojson"
K = config.CITY_WATER
WATER = 1               # the land cover's class for water


def left_dry(city: np.ndarray, drawn: np.ndarray) -> np.ndarray:
    """The pieces of the City's water (feet) that the water already drawn does not hold, without slivers."""
    ft, half = 1 / config.FT_TO_M, K["sliver_m"] / 2 / config.FT_TO_M
    tree, rest = shapely.STRtree(drawn), []
    for g in shapely.buffer(shapely.make_valid(city), 0.05 * ft):       # the layer cuts a creek into reaches, which touch
        x0, y0, x1, y1 = g.bounds
        near = tree.query(g, predicate="intersects")
        wet = shapely.union_all(shapely.make_valid(shapely.clip_by_rect(drawn[near], x0 - ft, y0 - ft, x1 + ft, y1 + ft)))
        rest.append(shapely.difference(g, wet))
    rest = shapely.get_parts(shapely.union_all(rest))
    rest = shapely.intersection(shapely.buffer(shapely.buffer(rest, -half), 1.2 * half), rest)
    rest = shapely.get_parts(rest)
    return rest[(shapely.get_type_id(rest) == 3) & (shapely.area(rest) >= K["least_m2"] * ft * ft)]


def wet_share(pieces: gpd.GeoSeries) -> np.ndarray:
    """The share of each piece that the 2022 land cover calls water; nan off its edge."""
    import rasterio
    from rasterio.features import geometry_mask
    from rasterio.windows import Window, from_bounds
    out = np.full(len(pieces), np.nan)
    with rasterio.open(config.LANDCOVER_TIF) as r:
        for i, g in enumerate(pieces.to_crs(r.crs)):
            w = from_bounds(*g.bounds, r.transform).round_offsets().round_lengths()
            w = Window(w.col_off, w.row_off, w.width + 1, w.height + 1)
            if w.col_off < 0 or w.row_off < 0 or w.col_off + w.width > r.width or w.row_off + w.height > r.height:
                continue
            on = geometry_mask([g], (int(w.height), int(w.width)), r.window_transform(w), invert=True)
            if on.any():
                out[i] = (r.read(1, window=w)[on] == WATER).mean()
    return out


def missing(drawn: gpd.GeoSeries) -> gpd.GeoDataFrame:
    """The water to add to today's (`drawn`): geometry in `drawn`'s crs, `m2`, and `wet`."""
    none = gpd.GeoDataFrame({"m2": [], "wet": []}, geometry=[], crs=drawn.crs)
    if not FILE.exists() or not config.LANDCOVER_TIF.exists():
        print("city water: no hydrography or land cover on disk; TIGER's water alone")
        return none
    h = gpd.read_file(FILE, columns=["inf1"])
    h = h[~h["inf1"].fillna("").str.contains("ulvert")].to_crs(config.CRS_WORK)
    pieces = gpd.GeoSeries(left_dry(h.geometry.values.to_numpy(), drawn.to_crs(config.CRS_WORK).make_valid().values.to_numpy()), crs=config.CRS_WORK)
    if not len(pieces):
        return none
    out = gpd.GeoDataFrame({"m2": pieces.area * config.FT_TO_M ** 2, "wet": wet_share(pieces)}, geometry=pieces)
    dry = shapely.STRtree(gpd.GeoSeries(gpd.points_from_xy(*zip(*K["dry"])), crs=config.CRS_OUT).to_crs(config.CRS_WORK).values)
    out = out[np.isfinite(out["wet"])]
    keep = out[out["wet"] >= K["least_share"]]
    keep = keep[~np.isin(np.arange(len(keep)), dry.query(keep.geometry.values, predicate="contains")[0])].reset_index(drop=True)
    print(f"city water: {len(keep)} docks, basins, and ponds added, {keep.m2.sum() / 1e4:.1f} ha, of {len(out)} places the City has "
          f"as water and TIGER does not ({out.m2.sum() / 1e4:.1f} ha)")
    return keep.to_crs(drawn.crs)


def joined(ponds: np.ndarray, new: np.ndarray) -> tuple[list[np.ndarray], list[np.ndarray], np.ndarray]:
    """New ponds and the ponds they lie against, as one water each, so that no shore is drawn between them (feet): for each group,
    which of `ponds` and which of `new` it holds, and its outline. A new pond with none beside it is a group of its own."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    gap = K["join_m"] / config.FT_TO_M
    n, everything = len(ponds), np.concatenate([ponds, new])
    i, j = shapely.STRtree(everything).query(everything, predicate="dwithin", distance=gap)
    on = (i >= n) | (j >= n)                                         # two old ponds side by side stay as they were
    _, group = connected_components(coo_matrix((np.ones(on.sum()), (i[on], j[on])), shape=(len(everything),) * 2), directed=False)
    olds, news, shapes = [], [], []
    for k in np.unique(group[n:]):
        of = np.flatnonzero(group == k)
        g = everything[of[0]]
        if len(of) > 1:
            g = shapely.buffer(shapely.buffer(shapely.union_all(everything[of]), gap, join_style="mitre"), -gap, join_style="mitre")
        olds.append(of[of < n]), news.append(of[of >= n] - n), shapes.append(g)
    return olds, news, np.array(shapes, dtype=object)


def dry_points(rings: np.ndarray, city: gpd.GeoDataFrame) -> gpd.GeoSeries:
    """Points `check_step_m` apart in the City's water that the land cover calls water too, and that none of `rings` (the
    water drawn, scene metres) holds."""
    import rasterio
    from .geom import to_scene_xy
    with rasterio.open(config.LANDCOVER_TIF) as r:
        step = max(1, round(K["check_step_m"] / (r.res[0] * r.crs.linear_units_factor[1])))
        a = r.read(1, out_shape=(r.height // step, r.width // step))                       # the nearest cell
        i, j = np.nonzero(a == WATER)
        x, y = r.transform @ ((j + 0.5) * r.width / a.shape[1], (i + 0.5) * r.height / a.shape[0])
        p = gpd.GeoSeries(gpd.points_from_xy(x, y), crs=r.crs)
        inner = shapely.buffer(shapely.make_valid(city.to_crs(r.crs).geometry.values), -K["sliver_m"] / 2 / r.crs.linear_units_factor[1])
    p = p.iloc[np.unique(shapely.STRtree(p.values).query(inner, predicate="contains")[1])]
    return p[~np.isin(np.arange(len(p)), shapely.STRtree(to_scene_xy(p).values).query(rings, predicate="intersects")[1])]


def check(err, warn, scene=SCENE) -> None:
    """For `pipeline validate`: the water that the City and the land cover agree on and the scene draws as land."""
    from .binio import read_layer
    if not (FILE.exists() and config.LANDCOVER_TIF.exists() and (scene / "water.json").exists()):
        warn("water drawn as land not checked: no hydrography, land cover, or water layer")
        return
    _, a = read_layer(scene, "water")
    xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"].astype(int)
    now = np.flatnonzero((a["start"] <= config.SHORELINE_TODAY_YEAR) & (a["end"] > config.SHORELINE_TODAY_YEAR))
    n = np.diff(st)[now]
    rings = shapely.linearrings(xy[np.repeat(st[now] - np.r_[0, np.cumsum(n)[:-1]], n) + np.arange(n.sum())], indices=np.repeat(np.arange(len(now)), n))
    h = gpd.read_file(FILE, columns=["inf1"])
    p = dry_points(shapely.polygons(rings), h[~h["inf1"].fillna("").str.contains("ulvert")])
    ha = len(p) * K["check_step_m"] ** 2 / 1e4
    ll = p.to_crs(config.CRS_OUT)
    spots = pd.Series(1, index=range(len(p))).groupby([ll.y.round(3).values, ll.x.round(3).values]).sum().sort_values(ascending=False).head(5)
    say = f"water: {ha:.1f} ha that the City's hydrography and the 2022 land cover call water is drawn as land; most at " + ", ".join(f"{y:.3f},{x:.3f}" for y, x in spots.index)
    (err if ha > K["most_dry_ha"] else print)(say + (f"; more than config.CITY_WATER most_dry_ha, {K['most_dry_ha']:g}" if ha > K["most_dry_ha"] else ""))
