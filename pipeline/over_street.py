"""Buildings that stand over a street or a railway (DESIGN.md 6.1): a college building across 17th Street, the El's stations over
Market Street, a station's covered footbridge over its tracks (`tracks` in the list: cut along the drawn rails). The City's outline of such a building covers the roadway, and an outline drawn from the ground up walls the street
shut. `split` cuts the outline along the street and draws the part over it from its underside up.

Which: the buildings of data/manual/over_streets.yaml, each checked on the City's 2025 photo, and the stations of the
elevated railway, by rule (config.OVER_STREET): an outline within reach of the elevated line's centre with its roadway under
it. The outlines that cover a roadway for another reason (a centerline that no longer runs there, an alley under a corner of
a roof) are left as they are.

The part over the street is `clear_m` or its measured height over the highest ground under it, and its height in the bundle
is from there to its roof. It reaches the page in the buildings layer's `material` byte, which only landmark parts use
otherwise: on an extant building it is the height of the underside over the part's own base, in steps of `step_m`
(app/src/scene/ground_read.ts liftOf)."""
from __future__ import annotations

from functools import lru_cache

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import yaml

from . import config
from .binio import read_layer
from .geom import to_scene_xy
from .paths import MANUAL, RAW, SCENE

LISTED = MANUAL / "over_streets.yaml"
NO_BIN = ("", "0", "nan", "None")       # outlines the City gives no building number: each stands for itself


def listed() -> dict[str, dict]:
    return {str(b["bin"]): b for b in yaml.safe_load(LISTED.read_text(encoding="utf-8"))["buildings"]}


def left(key: str = "left") -> list[tuple[float, float]]:
    """The places (lon, lat) of the buildings across a street (or, `left_tracks`, a railway) that were looked at and left as
    they are."""
    return [tuple(p) for b in yaml.safe_load(LISTED.read_text(encoding="utf-8")).get(key) or [] for p in b["at"]]


def _lines(name: str) -> tuple[np.ndarray, dict]:
    """A line layer's lines that stand today, and their own values."""
    _, a = read_layer(SCENE, name)
    xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"].astype(int)
    k = np.flatnonzero((a["start"] <= 2026) & (a["end"] > 2026) & (np.diff(st) >= 2))
    return (np.array([shapely.LineString(xy[st[i]:st[i + 1]]) for i in k], dtype=object),
            {n: v[k] for n, v in a.items() if len(v) == len(st) - 1})


def _named(lines: np.ndarray, names: list[str]) -> np.ndarray:
    """Which of the drawn streets carry one of these names in the City's centerline (by the nearest centerline)."""
    s = gpd.read_file(RAW / "streets.geojson", columns=["st_name"]).to_crs(config.CRS_WORK)
    s = s[s["st_name"].isin(names)]
    near = shapely.union_all(shapely.buffer(to_scene_xy(s.geometry).values, 6.0))
    return shapely.length(shapely.intersection(lines, near)) > 0.5 * shapely.length(lines)


def _tidy(g: shapely.Geometry) -> list[shapely.Geometry]:
    """The polygons of a cut without the spikes, thin as a line, that a cut along another's edge leaves."""
    g = shapely.buffer(shapely.buffer(g, -0.05, join_style="mitre"), 0.05, join_style="mitre")
    return [p for p in shapely.get_parts(g) if p.geom_type == "Polygon" and p.area >= 1.0]


def cut(outline: shapely.Geometry, over: shapely.Geometry, whole: bool = False) -> tuple[shapely.Geometry | None, shapely.Geometry]:
    """(what stands on the ground or None, what stands over the street) of an outline. A strip left on the ground that is
    nowhere `sliver_m` wide goes with the part over the street."""
    k = config.OVER_STREET
    if whole:
        return None, outline
    ground = shapely.make_valid(shapely.difference(outline, over))
    kept = [p for p in _tidy(ground) if not shapely.buffer(p, -k["sliver_m"] / 2).is_empty]
    if not kept:
        return None, outline
    ground = shapely.union_all(kept)
    return ground, shapely.union_all(_tidy(shapely.difference(outline, ground)))


def plan(outlines: np.ndarray, bins: np.ndarray) -> dict[int, tuple[shapely.Geometry | None, shapely.Geometry, float, dict | None]]:
    """For each outline (scene metres) that stands over a street: what stays on the ground, what stands over the street, the
    underside's height over the road, and its row of the list (None for a station)."""
    k, rows = config.OVER_STREET, listed()
    roads, r = _lines("roads")
    rail, e = _lines("rail")
    lanes = shapely.buffer(roads, r["width"].astype(float) / 2, cap_style="flat")
    walks = shapely.buffer(roads, r["width"].astype(float) / 2 + r["walk"].astype(float), cap_style="flat")
    tree = shapely.STRtree(lanes)
    out = {}
    want = np.isin(bins, list(rows))
    named = {b: _named(roads, v["streets"]) for b, v in rows.items() if "streets" in v and (bins == b).any()}
    rails = shapely.STRtree([])
    if any(rows[b].get("tracks") for b in bins[want]):
        rails = shapely.STRtree(shapely.buffer(np.concatenate([rail, _lines("rail_yards")[0]]), k["track_m"], cap_style="flat"))
    for i in np.flatnonzero(want):
        row = rows[bins[i]]
        if row.get("tracks"):
            hit = rails.query(outlines[i], predicate="intersects")
            if len(hit):
                out[int(i)] = (*cut(outlines[i], shapely.union_all(rails.geometries[hit]), row.get("whole", False)),
                               float(row.get("underside_m", k["clear_m"])), row)
            continue
        hit = tree.query(outlines[i], predicate="intersects")
        hit = hit[named[bins[i]][hit]]
        if not len(hit):
            continue
        ground, up = cut(outlines[i], shapely.union_all(walks[hit]), row.get("whole", False))
        out[int(i)] = (ground, up, float(row.get("underside_m", k["clear_m"])), row)
    # the stations: outlines along the elevated railway
    deck = rail[e["deck"] > 0]
    if len(deck):
        el = shapely.union_all(shapely.buffer(deck, k["el_m"]))
        shapely.prepare(el)
        by_el = np.flatnonzero(shapely.intersects(el, outlines) & ~want)
        # the City cuts some stations into parts at their steps in height: together the parts are the station, though one
        # of them may cover little of the roadway or stand little under the line
        for b in dict.fromkeys(bins[by_el]):
            parts = np.flatnonzero((bins == b) & ~want) if b not in NO_BIN else by_el[bins[by_el] == b]
            groups = [parts] if b not in NO_BIN else [np.array([i]) for i in parts]
            for group in groups:
                hits = {i: tree.query(outlines[i], predicate="intersects") for i in group}
                m2 = {i: shapely.intersection(shapely.union_all(lanes[h]), outlines[i]).area if len(h) else 0.0 for i, h in hits.items()}
                near = {i: shapely.intersection(el, outlines[i]).area for i in group}
                area = sum(outlines[i].area for i in group)
                station = sum(near.values()) / area >= k["el_share"] and sum(m2.values()) >= k["min_m2"]
                for i in group:
                    g = outlines[i]
                    whole = near[i] >= k["small_share"] * g.area and m2[i] >= k["whole_share"] * g.area
                    if whole or (station and m2[i] >= k["part_m2"]):
                        out[int(i)] = (*cut(g, shapely.union_all(lanes[hits[i]]), whole), k["clear_m"], None)
    return out


def no_doors(codes: np.ndarray, starts: np.ndarray, lift: np.ndarray, bins: np.ndarray) -> int:
    """No wall over a street is a front (pipeline/walls.py): a front carries a door, its steps, or a shop. In place; the walls
    of a listed structure that is no house (`plain`) are blank. Returns the parts changed."""
    plain = {b for b, v in listed().items() if v.get("plain")}
    up = np.flatnonzero(lift > 0)
    for i in up:
        c = codes[starts[i]:starts[i + 1] - 1]   # not the closing vertex: no wall starts there, and its code is 0
        c[...] = 2 if bins[i] in plain else np.where(np.isin(c, (0, 1)), 3, c)
    return len(up)


def rise_under(rings: shapely.Geometry) -> float:
    """How far the drawn ground climbs under an outline, from its lowest corner (metres as drawn); 0 without the terrain."""
    ground = _ground()
    if ground is None:
        return 0.0
    xy = shapely.get_coordinates(shapely.segmentize(shapely.get_exterior_ring(rings), 2.0))
    z = ground.now(xy[:, 0], xy[:, 1])
    return float(z.max() - z.min()) * config.TERRAIN_ROOF["exag"]


@lru_cache(maxsize=1)
def _ground():
    from .road_checks import Terrain
    return Terrain(SCENE) if (SCENE / "terrain.json").exists() else None


def split(allb: gpd.GeoDataFrame, mat: pd.DataFrame, cont: np.ndarray) -> tuple[gpd.GeoDataFrame, pd.DataFrame, np.ndarray]:
    """The rows of `pipeline export` with each building over a street cut in two: what stands on the ground first, then what
    stands over the street, marked as the same building (`cont`) with `lift_m` over its base."""
    k = config.OVER_STREET
    tier0 = np.flatnonzero((allb["tier"] == 0).to_numpy() & (allb["end"].to_numpy(dtype=float) > 2026))
    scene = to_scene_xy(allb.geometry.iloc[tier0]).values
    got = {int(tier0[i]): v for i, v in plan(scene, allb["bin"].astype(str).to_numpy()[tier0]).items()}
    allb = allb.assign(lift_m=0.0)
    if "whole" not in allb:
        allb["whole"] = None
    if "part" not in allb:
        allb["part"] = np.nan
    if not got:
        return allb, mat, cont
    height = allb["height_m"].to_numpy(dtype=float)
    src, geo, lift, high, more, whole = [], [], [], [], [], []
    xy_of = lambda g: _from_scene(g, allb.crs)
    got = {i: v for i, v in got.items() if v[1].area >= 1.0}   # an outline that only touches the street is left whole
    for i in range(len(allb)):
        if i not in got:
            src.append(i); geo.append(allb.geometry.iat[i]); lift.append(0.0); high.append(height[i]); more.append(bool(cont[i])); whole.append(allb["whole"].iat[i])
            continue
        ground, up, under, row = got[i]
        top = height[i] if row is None or ground is None else roof_over(xy_of(up), height[i])
        if ground is not None:
            src.append(i); geo.append(xy_of(ground)); lift.append(0.0); high.append(height[i]); more.append(bool(cont[i]))
            whole.append(allb["whole"].iat[i] if allb["whole"].iat[i] is not None or cont[i] else allb.geometry.iat[i])
        for n, p in enumerate(shapely.get_parts(up)):
            up_m = min(under + rise_under(p), max(top - k["thin_m"], 0.0))
            up_m = np.floor(up_m / k["step_m"]) * k["step_m"]
            first = ground is None and n == 0
            src.append(i); geo.append(xy_of(p)); lift.append(up_m); high.append(top - up_m); more.append(bool(cont[i]) if first else True)
            whole.append(allb["whole"].iat[i] if first else None)
    src = np.array(src)
    out = allb.iloc[src].reset_index(drop=True)
    out["geometry"] = geo
    out["lift_m"], out["height_m"] = lift, high
    out["whole"] = pd.Series(whole, dtype=object)
    again = np.r_[False, src[1:] == src[:-1]]
    out.loc[again, "part"] = 1.0
    stations = sum(v[3] is None for v in got.values())
    print(f"over streets: {len(got)} outlines opened over the roadway, {stations} of them the El's stations; "
          f"{len(out) - len(allb)} parts added")
    return gpd.GeoDataFrame(out, geometry="geometry", crs=allb.crs), mat.iloc[src].reset_index(drop=True), np.array(more)


def roof_over(outline, height: float) -> float:
    """The height of the roof over the street, from the City's 2025 roof grid (the middle of its cells), or the building's."""
    from .building_steps import GRID, grid_points
    if not GRID.exists():
        return height
    x, y, z = grid_points(outline.bounds)
    z = z[shapely.contains_xy(outline, x, y) & (z > config.OVER_STREET["clear_m"])]
    return float(np.median(z)) if len(z) >= 20 else height


def _from_scene(g, crs):
    from .binio import scene_to_lonlat
    ll = shapely.transform(g, lambda c: np.column_stack(scene_to_lonlat(c[:, 0], c[:, 1])))
    return gpd.GeoSeries([ll], crs=4326).to_crs(crs).iloc[0]
