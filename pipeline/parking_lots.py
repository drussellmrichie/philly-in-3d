"""Today's surface parking lots on the ground (DESIGN.md 7, Parking lots; docs/design/network.md, Parking lots), from
the parking model's citywide run on the City's 2025 orthophotos.

    uv run pipeline parking-lots     # data/scene/parking_lots.*; reports/parking_lots.md

The lots are the 2025 marks of `tools/parking_citywide.py lots` (data/raw/parking_citywide/lots_2025.parquet; method
and error rate in reports/parking_2025_citywide.md): the UTEL-UIUC SegFormer parking model's probability of 0.5 or
more, cut by the buildings standing in 2025 and the Curbs roadway, pieces under 175 m2 dropped, closed, cut again.
They are a model's reading of a photo: data with a stated method, not illustrative detail, so the illustrative switch
does not turn them off.

This step takes them as they are and fits them to the scene's other ground layers, so a lot never draws over them:
- kept inside the city limits (the scene draws no buildings beyond the county, and the run's tiles reach past it);
- cut by today's streets and their sidewalks (the roads layer: half the drawn width plus the sidewalk band, `walk`),
  by today's parks (OSM's park parking is drawn there already, pipeline/park_paths.py), by the ground of a place whose
  drives are traced (30th Street Station; data/manual/plaza_surfaces.geojson), by today's water, and by the airports' runways, taxiways, and aprons (pipeline/airfields.py), where the model marks aircraft stands as lots;
- opened by PARKING_LOTS["open_m"] (`# heuristic`) to drop the slivers those cuts leave along curbs, simplified
  to about the photo's pixel, and pieces under PARKING_LOTS["min_m2"] dropped.

Each lot starts at the photo's year less the scene's fade-in (config.SCENE_FADE_YEARS), so
it is fully drawn by 2025 and absent from earlier years; it has no end.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config
from .binio import read_layer, write_layer
from .geom import to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, RAW, REPORTS, SCENE

LOTS = RAW / "parking_citywide" / "lots_2025.parquet"
CITY = RAW / "city_limits.geojson"
SURFACES = MANUAL / "plaza_surfaces.geojson"   # tools/make_plaza_surfaces.py


def _today(arrays: dict, year: float) -> np.ndarray:
    return (arrays["start"] <= year) & (arrays["end"] > year)


def _rings(arrays: dict, keep: np.ndarray) -> list:
    """The kept elements of a layer of closed polygons (startIndices) as shapely polygons."""
    xy = arrays["positions"].reshape(-1, 2).astype("float64")
    st = arrays["startIndices"]
    out = []
    for i in np.flatnonzero(keep):
        c = xy[st[i]:st[i + 1]]
        if len(c) >= 3:
            out.append(shapely.Polygon(c))
    return out


def _road_cuts(year: float) -> list:
    """Today's streets with their sidewalks, as buffers of the centrelines (scene metres)."""
    _, a = read_layer(SCENE, "roads")
    xy = a["positions"].reshape(-1, 2).astype("float64")
    st = a["startIndices"]
    w, walk = a["width"], a.get("walk", np.zeros_like(a["width"]))
    out = []
    for i in np.flatnonzero(_today(a, year)):
        c = xy[st[i]:st[i + 1]]
        if len(c) >= 2:
            out.append(shapely.buffer(shapely.LineString(c), float(w[i]) / 2 + max(0.0, float(walk[i])),
                                      cap_style="flat", quad_segs=2))
    return out


def _cut(lots: np.ndarray, cutters: list, what: str) -> tuple[np.ndarray, float]:
    """Each lot less the cutters it touches; returns the lots and the area removed (m2)."""
    tree = shapely.STRtree(cutters)
    li, ci = tree.query(lots, predicate="intersects")
    before = shapely.area(lots).sum()
    out = lots.copy()
    if len(li):
        order = np.argsort(li, kind="stable")
        li, ci = li[order], ci[order]
        bounds = np.flatnonzero(np.diff(li)) + 1
        for grp_l, grp_c in zip(np.split(li, bounds), np.split(ci, bounds)):
            k = grp_l[0]
            cut = shapely.union_all(np.asarray(cutters, dtype=object)[grp_c])
            out[k] = shapely.make_valid(shapely.difference(out[k], cut))
    removed = before - shapely.area(out).sum()
    print(f"parking lots: {what} cut {removed / 1e4:,.1f} ha")
    return out, float(removed)


def traced_ground() -> list:
    """The ground of the places whose drives are traced (a `drive` in data/manual/plaza_surfaces.geojson), in scene metres:
    the model marks a station's drives and plaza as one lot, and the tracing tells them apart."""
    g = gpd.read_file(SURFACES)
    g = g[g["place"].isin(g.loc[g["kind"] == "drive", "place"])]
    return list(to_scene_xy(g.geometry).values)


def build() -> tuple[gpd.GeoDataFrame, dict]:
    p = config.PARKING_LOTS
    g = gpd.read_parquet(LOTS)
    stats = {"pieces_in": len(g), "area_in": float(g["area_m2"].sum())}
    lots = to_scene_xy(g.geometry).values
    lots = shapely.make_valid(lots)
    city = to_scene_xy(gpd.read_file(CITY).geometry).union_all()
    inside = shapely.intersection(lots, city)
    stats["cut_outside"] = float(shapely.area(lots).sum() - shapely.area(inside).sum())
    lots = inside
    year = p["year"]
    lots, stats["cut_roads"] = _cut(lots, _road_cuts(year), "streets and sidewalks")
    _, pk = read_layer(SCENE, "parks")
    lots, stats["cut_parks"] = _cut(lots, _rings(pk, _today(pk, year)), "parks")
    lots, stats["cut_traced"] = _cut(lots, traced_ground(), "drives and plazas traced on the photo")
    _, wa = read_layer(SCENE, "water")
    lots, stats["cut_water"] = _cut(lots, _rings(wa, _today(wa, year)), "water")
    from .airfields import pavement
    paved = pavement()
    stats["cut_airfields"] = 0.0
    if paved:
        lots, stats["cut_airfields"] = _cut(lots, paved, "airfields")
    # opening drops the slivers left along curbs and banks; then simplify to about the photo's pixel
    r = p["open_m"]
    opened = shapely.buffer(shapely.buffer(lots, -r, join_style="mitre", mitre_limit=2.0), r, join_style="mitre", mitre_limit=2.0)
    opened = shapely.intersection(shapely.make_valid(opened), lots)   # never grow past the cuts
    stats["cut_open"] = float(shapely.area(lots).sum() - shapely.area(opened).sum())
    lots = shapely.make_valid(shapely.simplify(opened, p["simplify_m"], preserve_topology=True))
    # one row per polygon part, small parts dropped
    parts = shapely.get_parts(lots)
    parts = parts[shapely.get_type_id(parts) == 3]
    area = shapely.area(parts)
    keep = area >= p["min_m2"]
    stats["cut_small"] = float(area[~keep].sum())
    parts = parts[keep]
    out = gpd.GeoDataFrame({"area_m2": shapely.area(parts)}, geometry=parts, crs=None)
    stats["pieces_out"] = len(out)
    stats["area_out"] = float(out["area_m2"].sum())
    return out, stats


def stall_frame(poly) -> tuple[float, int]:
    """The direction the stall rows run (radians in [0, pi): the long side of the lot's minimum rotated rectangle) and
    the rows' phase across them as a byte (0: the lot holds no row, config.PARKING_STALLS; else 1 + 254 x the
    rectangle's near edge across the rows, as a share of one module of two rows and an aisle)."""
    s = config.PARKING_STALLS
    r = shapely.minimum_rotated_rectangle(poly)
    c = np.asarray(r.exterior.coords)[:4]
    e1, e2 = c[1] - c[0], c[2] - c[1]
    long_, short = (e1, e2) if np.hypot(*e1) >= np.hypot(*e2) else (e2, e1)
    ang = float(np.arctan2(long_[1], long_[0]) % np.pi)
    if np.hypot(*short) < s["min_width_m"] or poly.area < s["min_m2"]:
        return ang, 0
    n = np.array([-np.sin(ang), np.cos(ang)])
    module = 2 * s["stall_d_m"] + s["aisle_m"]
    phase = float((c @ n).min() % module) / module
    return ang, 1 + int(round(phase * 254))


def run() -> None:
    if not LOTS.exists():
        print(f"parking lots: no {LOTS} (tools/parking_citywide.py lots); skipped")
        return
    lots, stats = build()
    start = config.PARKING_LOTS["photo_year"] - config.SCENE_FADE_YEARS
    pos, starts, n, angs, phs = [], [0], 0, [], []
    striped = 0
    for g in lots.geometry.values:
        p, t = triangulate(np.array([g], dtype=object))
        if len(t) == 0:
            continue
        q, qs = tris_as_polygons(p, t)
        pos.append(q); starts.extend((qs[1:] + n).tolist()); n += len(q) // 2
        a, ph = stall_frame(g)
        angs.append(np.full(len(qs) - 1, a, np.float32)); phs.append(np.full(len(qs) - 1, ph, np.uint8))
        striped += ph > 0
    stats["striped"] = striped
    nt = len(starts) - 1
    write_layer(SCENE, "parking_lots", nt, {
        "positions": (np.concatenate(pos), 2, 0.05), "startIndices": (np.asarray(starts, np.uint32), 1),
        "start": (np.full(nt, start, np.float32), 1), "end": (np.full(nt, config.FOREVER, np.float32), 1),
        "angle": (np.concatenate(angs), 1), "stalls": (np.concatenate(phs), 1),
    }, meta={"stalls": {k: v for k, v in config.PARKING_STALLS.items()},
             "angle": "radians: the direction the stall rows run", "stalls_code": "0 no stalls; else 1 + 254 x the rows' phase",
             "source": "UTEL-UIUC SegFormer-large-parking on the City's 2025 orthophotos (tools/parking_citywide.py), "
                       "cut to today's streets, sidewalks, parks, and water (pipeline/parking_lots.py)",
             "lots": int(len(lots)), "area_m2": round(stats["area_out"]),
             "geometry": "triangles as 4-vertex closed polygons"})
    stats["triangles"] = nt
    _report(lots, stats)
    print(f"parking lots: {len(lots):,} lots, {stats['area_out'] / 1e6:.2f} km2, {nt:,} triangles; reports/parking_lots.md")


def _report(lots: gpd.GeoDataFrame, s: dict) -> None:
    a = lots["area_m2"]
    bins = [config.PARKING_LOTS["min_m2"], 500, 1000, 5000, 20000, np.inf]
    cut = pd.cut(a, bins, right=False).value_counts(sort=False)
    ha = lambda m2: f"{m2 / 1e4:,.1f}"
    lines = [
        "# Parking lots on the ground",
        "",
        "Generated by `uv run pipeline parking-lots` (pipeline/parking_lots.py). Do not edit by hand.",
        "",
        "The parking model's 2025 marks (data/raw/parking_citywide/lots_2025.parquet; reports/parking_2025_citywide.md), "
        "fitted to the scene's other ground layers.",
        "",
        "| Step | Pieces | ha |",
        "|---|---|---|",
        f"| Marks of the citywide run | {s['pieces_in']:,} | {ha(s['area_in'])} |",
        f"| Outside the city limits | | -{ha(s['cut_outside'])} |",
        f"| Under today's streets and sidewalks | | -{ha(s['cut_roads'])} |",
        f"| In today's parks | | -{ha(s['cut_parks'])} |",
        f"| Where the drives are traced (30th Street Station) | | -{ha(s['cut_traced'])} |",
        f"| In today's water | | -{ha(s['cut_water'])} |",
        f"| On an airfield's pavement | | -{ha(s['cut_airfields'])} |",
        f"| Slivers (opening by {config.PARKING_LOTS['open_m']} m) | | -{ha(s['cut_open'])} |",
        f"| Pieces under {config.PARKING_LOTS['min_m2']} m2 | | -{ha(s['cut_small'])} |",
        f"| **Drawn** | **{s['pieces_out']:,}** | **{ha(s['area_out'])}** |",
        "",
        f"Drawn as {s['triangles']:,} triangles. {s['striped']:,} lots are wide and large enough for the stall lines "
        f"(illustrative; config.PARKING_STALLS).",
        "",
        "| Lot size, m2 | Lots | ha |",
        "|---|---|---|",
    ]
    for iv, k in cut.items():
        hi = "and up" if np.isinf(iv.right) else f"to {iv.right:,.0f}"
        lines.append(f"| {iv.left:,.0f} {hi} | {k:,} | {ha(a[(a >= iv.left) & (a < iv.right)].sum())} |")
    (REPORTS / "parking_lots.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
