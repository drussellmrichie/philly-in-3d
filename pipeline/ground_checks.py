"""Checks of the ground and how buildings meet it, over the whole scene as exported (`pipeline validate`; config.GROUND_CHECKS).

Each looks for one kind of fault everywhere, by a measure of its own and not by the rule that mends it:
- a building whose roof the drawn ground stands over (docs/terrain.md section 3, rule 11);
- a building that walls a street shut (docs/design/landmarks.md, "Buildings over a street"), unless
  data/manual/over_streets.yaml names it under `left` with the reason;
- farm fields inside the city, or paved and bare ground drawn green (pipeline/open_ground.py);
- woods or crowns painted where the City's 2025 LiDAR finds not one tree (docs/design/water_land.md), on a sample of its tiles.

    uv run python -m pipeline.ground_checks      # the same, with every place listed"""
from __future__ import annotations

import json

import numpy as np
import shapely

from . import config
from .binio import read_layer, scene_to_lonlat
from .paths import SCENE

K = config.GROUND_CHECKS


def _standing() -> tuple[dict, np.ndarray, np.ndarray]:
    """The buildings layer, its rings' starts, and which rings stand today."""
    _, a = read_layer(SCENE, "buildings")
    return a, a["startIndices"].astype(int), (a["start"] <= 2026) & (a["end"] > 2026)


def _lift(a: dict) -> np.ndarray:
    return np.where(a["tier"] == 0, a["material"], 0) * config.OVER_STREET["step_m"]


def buried_roofs() -> list[tuple[float, float, float]]:
    """(lon, lat, share of the roof under the ground) of today's ordinary buildings on land with `buried_share` or more
    of the roof under the ground as the page draws both. A deck at the water is left out: the bank covers it rightly.
    A pier drawn in several parts is one deck, so its whole outline says whether it is at the water."""
    from .road_checks import Terrain
    import geopandas as gpd
    from .geom import to_scene_xy
    from .roof_shapes import OUT, Roofs, low_roofs
    a, st, on = _standing()
    t, exag = Terrain(SCENE), config.TERRAIN_ROOF["exag"]
    xy = a["positions"].reshape(-1, 2).astype(float)
    z = t.now(xy[:, 0], xy[:, 1])
    low, high = np.minimum.reduceat(z, st[:-1]), np.maximum.reduceat(z, st[:-1])
    up = _lift(a) + a["height"]
    drawn = np.zeros(len(up), bool)
    if OUT.exists() and "roofRing" in a:
        drawn[a["roofRing"].astype(int)] = True      # the page draws these at their measured roofs, some of them lower
    _, w = read_layer(SCENE, "water")
    ws, wxy = w["startIndices"].astype(int), w["positions"].reshape(-1, 2).astype(float)
    wet = [shapely.make_valid(shapely.Polygon(wxy[ws[i]:ws[i + 1]])) for i in np.flatnonzero(w["end"] >= 2100) if ws[i + 1] - ws[i] >= 3]
    water, out = shapely.STRtree(wet), []
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "bin", "geometry"])
    fid = np.full(len(up), -1, dtype=np.int64)
    size = np.where(np.abs(np.add.reduceat(_cross(xy, st), st[:-1])) / 2 >= config.TERRAIN_ROOF["large_m2"], 0.5, 1.0)   # as level_pads.clear_roofs
    q = np.flatnonzero(on & (a["tier"] == 0) & (exag * (high - low) > np.where(drawn, K["least_roof_m"], up) * size))
    at = xy[st[q]] * 0.98 + 0.02 * np.array([xy[st[i]:st[i + 1]].mean(0) for i in q])      # just inside its first corner
    whole = to_scene_xy(b.geometry).values
    r, j = shapely.STRtree(whole).query(shapely.points(at), predicate="intersects")
    fid[q[r]] = b["fid"].to_numpy()[j]
    pier = b["bin"].astype(str).str.startswith(config.PIER_DECK_BIN).to_numpy()
    deck = {int(f): g for f, g in zip(b["fid"][pier], whole[pier])}
    lowest = up.copy()
    if drawn.any():
        roof = low_roofs().reindex(fid[q]).to_numpy()
        lowest[q] = np.where(drawn[q] & np.isfinite(roof), np.minimum(roof, up[q]), up[q])
    todo = q[exag * (high - low)[q] > lowest[q] * size[q]]
    roofs = Roofs(fid[todo][drawn[todo]]) if drawn[todo].any() else None
    for i, f in zip(todo, fid[todo]):
        p = shapely.make_valid(shapely.Polygon(xy[st[i]:st[i + 1]]))
        if len(water.query(deck.get(int(f), p).buffer(K["shore_m"]), predicate="intersects")):
            continue
        x0, y0, x1, y1 = p.bounds
        x, y = (v.ravel() for v in np.meshgrid(np.arange(x0 + .5, x1), np.arange(y0 + .5, y1)))
        k = shapely.contains_xy(p, x, y)
        share = float((exag * (t.now(x[k], y[k]) - low[i]) > (roofs(f, x[k], y[k], up[i]) if drawn[i] else up[i])).mean()) if k.any() else 0.0
        if share >= K["buried_share"] or share * p.area >= K["buried_m2"]:
            lon, lat = scene_to_lonlat(np.array([p.centroid.x]), np.array([p.centroid.y]))
            out.append((float(lon[0]), float(lat[0]), share))
    return out


def _cross(xy: np.ndarray, st: np.ndarray) -> np.ndarray:
    """Each vertex's term of its ring's area, twice over; the sign is the way it turns."""
    last = np.zeros(len(xy), bool)
    last[st[1:] - 1] = True
    o = np.repeat(xy[st[:-1]], np.diff(st), axis=0)
    a = xy - o
    b = np.where(last[:, None], o, np.roll(xy, -1, 0)) - o
    return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]


def shut_streets() -> list[tuple[float, float, float]]:
    """(lon, lat, metres) where a building that stands on the ground covers the middle of a street for `across_m` or more."""
    from .over_street import _lines
    a, st, on = _standing()
    xy = a["positions"].reshape(-1, 2).astype(float)
    k = np.flatnonzero(on & (a["tier"] == 0) & (_lift(a) == 0))
    rings = np.array([shapely.Polygon(xy[st[i]:st[i + 1]]) for i in k], dtype=object)
    roads, _ = _lines("roads")
    r, b = shapely.STRtree(rings).query(roads, predicate="intersects")
    cut = shapely.length(shapely.intersection(roads[r], shapely.make_valid(rings[b])))
    out = []
    for i in np.unique(b[cut >= K["across_m"]]):
        c = rings[i].centroid
        lon, lat = scene_to_lonlat(np.array([c.x]), np.array([c.y]))
        out.append((float(lon[0]), float(lat[0]), float(cut[b == i].sum())))
    return out


def on_tracks() -> list[tuple[float, float, float]]:
    """(lon, lat, metres) where a building that stands on the ground covers the middle of a running track at grade for `across_m` or
    more. A yard's tracks are left out: they run into its sheds and the warehouses beside it."""
    from .over_street import _lines
    a, st, on = _standing()
    xy = a["positions"].reshape(-1, 2).astype(float)
    k = np.flatnonzero(on & (a["tier"] == 0) & (_lift(a) == 0))
    rings = np.array([shapely.Polygon(xy[st[i]:st[i + 1]]) for i in k], dtype=object)
    rail, r = _lines("rail")
    rail = rail[(r["elev"] == 0) & (r["deck"] == 0)]
    t, b = shapely.STRtree(rings).query(rail, predicate="intersects")
    cut = shapely.length(shapely.intersection(rail[t], shapely.make_valid(rings[b])))
    out = []
    for i in np.unique(b[cut >= K["across_m"]]):
        c = rings[i].centroid
        lon, lat = scene_to_lonlat(np.array([c.x]), np.array([c.y]))
        out.append((float(lon[0]), float(lat[0]), float(cut[b == i].sum())))
    return out


def painted_bare() -> dict[str, tuple[int, int]]:
    """Of the painted cells of the sampled survey tiles, those with no tree at all on them or any cell round them:
    {picture: (such cells, painted cells the sample covers)}."""
    import rasterio
    from PIL import Image
    from scipy import ndimage
    from . import park_map
    from .paths import RAW
    out = {}
    if not park_map.TREES.exists() or not (SCENE / "landcover.png").exists():
        return out
    with rasterio.open(RAW / "dem_3dep.tif") as r:
        tr, shape, crs = r.transform, (r.height, r.width), r.crs
    for name, reach in (("landcover", 3), ("canopy_near", 5)):
        p = np.asarray(Image.open(SCENE / f"{name}.png").convert("RGB" if name == "landcover" else "L"))
        paint = (p[..., 0] == 255) & (p[..., 1] < 128) & (p[..., 2] < 192) if name == "landcover" else p > 0
        k = paint.shape[0] // shape[0]
        covered, trees = park_map.survey_cells(tr * tr.scale(1 / k, 1 / k), paint.shape, crs, every=K["tile_every"])
        full = covered > 0.95 * np.median(covered[covered > 0])
        none = ndimage.minimum_filter((full & (trees == 0)).astype(np.uint8), reach) > 0
        out[name] = int((paint & none).sum()), int((paint & full).sum())
    return out


def check(err, warn) -> None:
    from . import open_ground
    open_ground.check(err)
    from .over_street import left
    if not (SCENE / "terrain.json").exists() or not (SCENE / "buildings.json").exists():
        return
    where = lambda rows: "; ".join(f"{lat:.5f},{lon:.5f}" for lon, lat, _ in rows[:5]) + (" ..." if len(rows) > 5 else "")
    b = sorted(buried_roofs(), key=lambda r: -r[2])
    if b:
        (err if len(b) > K["buried_max"] else warn)(f"the drawn ground covers {K['buried_share']:.0%} or {config.GROUND_CHECKS['buried_m2']:.0f} m2 or more of the roof of {len(b)} buildings on land (docs/terrain.md rule 11): {where(b)}")
    known = left()
    s = [r for r in sorted(shut_streets(), key=lambda r: -r[2])
         if not any(np.hypot((r[0] - x) * 85300, (r[1] - y) * 111000) < 15 for x, y in known)]
    if s:
        (err if len(s) > K["street_most"] else warn)(f"{len(s)} buildings stand across a street and are not in data/manual/over_streets.yaml: {where(s)}")
    known = left("left_tracks")
    s = [r for r in sorted(on_tracks(), key=lambda r: -r[2])
         if not any(np.hypot((r[0] - x) * 85300, (r[1] - y) * 111000) < 15 for x, y in known)]
    if s:
        (err if len(s) > K["track_most"] else warn)(f"{len(s)} buildings stand on a railway's running track and are not in "
                                                    f"data/manual/over_streets.yaml: {where(s)}")
    for name, (bad, of) in painted_bare().items():
        if bad > K["bare_max"] * max(of, 1):
            err(f"{name}.png paints trees on {bad} of {of} sampled cells where the City's 2025 survey finds none; run `pipeline land`")


if __name__ == "__main__":
    for n, rows in (("ground over a roof (share)", buried_roofs()), ("building across a street (m)", shut_streets()), ("building on a track (m)", on_tracks())):
        print(n, len(rows))
        for lon, lat, v in sorted(rows, key=lambda r: -r[2]):
            print(f"  {lat:.5f},{lon:.5f}  {v:.2f}")
    print("trees painted where the survey finds none (cells, of painted)", painted_bare())
