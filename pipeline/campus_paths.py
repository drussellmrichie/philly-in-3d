"""Paths, plazas, and lawns outside today's parks (docs/design/network.md, Paths outside parks), from OpenStreetMap and
the 2022 land cover, drawn with the park paths (pipeline/park_paths.py) in the same three layers.

    uv run pipeline park-paths     # runs this too; reports/campus_paths.md

Inside parks the park map and pipeline/park_paths.py draw the walks. Outside them, the street layers draw the
sidewalks and crossings, and nothing drew the walks on a campus, a hospital's grounds, a schoolyard, a cemetery, or a
housing estate. This step draws them citywide, by the park paths' rules (widths by kind, `width` tags, paved or earth
by `surface`, bridges, tunnels, indoor and grass ways left out), with these differences:

- paths: footways, paths, cycleways, bridleways, steps, and pedestrian streets (CAMPUS_PATHS["highways"]); not
  service roads (alleys, driveways, and parking aisles: the streets' and the parking lots') or tracks. Each is cut out
  of the parks (the park's own rule draws that part) and out of the streets as the roads layer draws them (half the
  drawn width plus the sidewalk band, plus `street_pad_m`). A piece that still lies mostly beside a street
  (`sidewalk_share` of it within `sidewalk_near_m` of the street's band, `# heuristic`) is an untagged sidewalk and is
  left out.
- areas: pedestrian areas and plazas, playgrounds, and fountains; not ponds, pools (most are a back yard's), or
  parking (pipeline/parking_lots.py draws the lots from the 2025 photos).
- stadium fields: OpenStreetMap's pitches and tracks inside the stadiums whose seating bowl is drawn
  (pipeline/building_steps.py): a pitch as lawn, a track in its own tone. Data, so they stay with illustrative detail
  off.
- playing fields: OpenStreetMap's other pitches and tracks outside parks (schools, colleges, clubs), by the park map's
  rule (`park_map.is_court`): a field, a court, a track, or sand (`sand_sports`), cut to the parks and the streets. A
  track mapped as a filled oval gives way to the fields inside it, and where none is mapped, its middle, `track_m`
  in from its edge, is drawn as lawn (`# heuristic`).
- marks: statues, monuments, and memorials as the park's stone disc, and fountains given only as points; not
  plaques, benches, or ghost bikes (`skip_memorial`).
- lawn: a walk on a campus crosses a lawn, which the town's ground does not show. Inside institutional grounds
  (OpenStreetMap's university, college, hospital, clinic, school, and religious areas, `landuse` education,
  institutional, or religious, and parks and gardens that are not City park properties: `lawn_grounds`), the 2022
  land cover's vegetated cells (tree canopy over ground, scrub, low vegetation: `lawn_classes`) are drawn as lawn under
  the walks, on a 2 m grid, opened by one cell to drop single cells, and in patches of at least `lawn_min_m2`.
  Not in residential, commercial, or industrial areas (OSM's residential areas cover whole neighbourhoods; yards are
  not this step's), nor in cemeteries (pipeline/osm_features.py draws their grave fields).

Dates: every feature here starts at the OSM extract's data date less the
scene's fade-in (`start_year`), so it is fully drawn by the extract's year and absent from earlier years. The lawn
takes the same year: the land cover is 2022, but it is drawn only as the ground of the walks.

The grounds are read from the Pennsylvania Geofabrik extract already on disk (config.OSM_RAIL_EXTRACTS[0]) and cached
in the scene folder (data/scene/campus_grounds.parquet), as pipeline/road_checks.py caches OSM's speeds.
"""
from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config
from .binio import read_layer
from .geom import to_scene_xy
from .paths import RAW, REPORTS, SCENE

C = config.CAMPUS_PATHS
GROUNDS_CACHE = SCENE / "campus_grounds.parquet"
# the kind of ground each OSM area is, in order: the first that holds a feature names its precinct in the report
GROUND_KINDS = ("hospital", "university", "school", "cemetery", "religious", "institutional", "park", "residential",
                "commercial", "industrial", "airport")


def _v(x) -> str:
    return "" if x is None or (isinstance(x, float) and np.isnan(x)) else str(x).lower()


def ground_kind(amenity, landuse, leisure, aeroway) -> str | None:
    """The kind of ground an OSM area is (GROUND_KINDS), or None."""
    a, l, le = _v(amenity), _v(landuse), _v(leisure)
    if a in ("hospital", "clinic"):
        return "hospital"
    if a in ("university", "college"):
        return "university"
    if a in ("school", "kindergarten") or l == "education":
        return "school"
    if l == "cemetery" or a == "grave_yard":
        return "cemetery"
    if a in ("place_of_worship", "monastery") or l == "religious":
        return "religious"
    if a == "prison" or l in ("military", "institutional"):
        return "institutional"
    if le in ("park", "garden", "golf_course", "nature_reserve", "common") or l in ("recreation_ground", "village_green"):
        return "park"
    if l == "residential":
        return "residential"
    if l in ("commercial", "retail"):
        return "commercial"
    if l == "industrial":
        return "industrial"
    if _v(aeroway) == "aerodrome":
        return "airport"
    return None


def grounds() -> gpd.GeoDataFrame:
    """OSM's institutional, park, residential, commercial, and industrial areas over the scene (EPSG:4326), with `kind`
    (GROUND_KINDS); cached in the scene folder. Empty if neither the cache nor the extract is there."""
    src = Path(config.OSM_RAIL_EXTRACTS[0])
    if not GROUNDS_CACHE.exists() or (src.exists() and src.stat().st_mtime > GROUNDS_CACHE.stat().st_mtime):
        if not src.exists():
            return gpd.GeoDataFrame({"kind": [], "name": []}, geometry=[], crs="EPSG:4326")
        import pyogrio
        pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
        m = pyogrio.read_dataframe(src, layer="multipolygons", bbox=config.SCENE_BBOX, where=(
            "amenity IN ('university', 'college', 'school', 'kindergarten', 'hospital', 'clinic', 'place_of_worship', "
            "'monastery', 'prison', 'grave_yard') OR landuse IN ('education', 'institutional', 'religious', 'cemetery', "
            "'military', 'residential', 'commercial', 'retail', 'industrial', 'recreation_ground', 'village_green') "
            "OR leisure IN ('park', 'garden', 'golf_course', 'nature_reserve', 'common') OR aeroway = 'aerodrome'"))
        m["kind"] = [ground_kind(*r) for r in zip(m.amenity, m.landuse, m.leisure, m.aeroway)]
        m = m[m["kind"].notna()]
        gpd.GeoDataFrame({"kind": m["kind"].values, "name": m["name"].values}, geometry=m.geometry.values,
                         crs="EPSG:4326").to_parquet(GROUNDS_CACHE)
    return gpd.read_parquet(GROUNDS_CACHE)


def street_bands(year: float = 2026.0) -> np.ndarray:
    """Today's streets as the roads layer draws them, with their sidewalks and `street_pad_m` (scene metres)."""
    _, a = read_layer(SCENE, "roads")
    xy = a["positions"].reshape(-1, 2).astype("float64")
    st = a["startIndices"]
    w, walk = a["width"], a.get("walk", np.zeros_like(a["width"]))
    live = (a["start"] <= year) & (a["end"] > year)
    out = []
    for i in np.flatnonzero(live):
        c = xy[st[i]:st[i + 1]]
        if len(c) >= 2:
            out.append(shapely.buffer(shapely.LineString(c), float(w[i]) / 2 + max(0.0, float(walk[i])) + C["street_pad_m"],
                                      cap_style="flat", quad_segs=2))
    return np.array(out, dtype=object)


def cut(geoms: np.ndarray, cutters: np.ndarray, tree: shapely.STRtree | None = None) -> np.ndarray:
    """Each geometry less the cutters it touches (only those: one citywide union is far slower)."""
    out = np.array(geoms, dtype=object).copy()
    if not len(out) or not len(cutters):
        return out
    tree = tree or shapely.STRtree(cutters)
    gi, ci = tree.query(out, predicate="intersects")
    if not len(gi):
        return out
    order = np.argsort(gi, kind="stable")
    gi, ci = gi[order], ci[order]
    for grp_g, grp_c in zip(*(np.split(x, np.flatnonzero(np.diff(gi)) + 1) for x in (gi, ci))):
        k = grp_g[0]
        out[k] = shapely.make_valid(shapely.difference(out[k], shapely.union_all(cutters[grp_c])))
    return out


def near_share(pieces: list, bands: np.ndarray, tree: shapely.STRtree, d: float) -> np.ndarray:
    """The share of each line's length within d of a street band."""
    out = np.zeros(len(pieces))
    for i, g in enumerate(pieces):
        idx = tree.query(g, predicate="dwithin", distance=d)
        if len(idx) and g.length > 0:
            out[i] = shapely.length(shapely.intersection(g, shapely.union_all(shapely.buffer(bands[idx], d)))) / g.length
    return out


def stadium_fields(outlines: list, pitches: gpd.GeoDataFrame) -> tuple[list, list]:
    """OSM's pitches and tracks (scene metres, with `leisure`) that lie inside a stadium (their middle within the convex
    hull of its outline), and each one's kind: 'track', or 'lawn' for a pitch. A pitch that lies inside another (a
    ballpark's infield grass) is the same turf and is left out."""
    g = shapely.make_valid(np.array(pitches.geometry.values, dtype=object))
    kind = np.where(pitches["leisure"].values == "track", "track", "lawn")
    geoms, kinds = [], []
    for o in outlines:
        idx = np.flatnonzero(shapely.contains(shapely.convex_hull(o), shapely.point_on_surface(g)))
        for i in idx:
            if any(j != i and kind[j] == kind[i] and shapely.area(g[j]) > shapely.area(g[i]) and shapely.covers(g[j], g[i])
                   for j in idx):
                continue
            geoms.append(g[i]); kinds.append(str(kind[i]))
    return geoms, kinds


def playing_fields(pitches: gpd.GeoDataFrame, stadiums: list) -> tuple[list, list]:
    """OSM's pitches and tracks (scene metres, with `leisure`, `sport`, and `surface`) outside the stadiums, and each one's
    kind: 'field', 'court', 'sand', 'track', or 'lawn' for the middle of a filled track oval."""
    from .park_map import is_court
    g = shapely.make_valid(np.array(pitches.geometry.values, dtype=object))
    if len(stadiums):
        hulls = shapely.union_all(shapely.convex_hull(np.array(stadiums, dtype=object)))
        out = ~shapely.contains(hulls, shapely.point_on_surface(g))
        g, pitches = g[out], pitches[out]
    sport, surface = pitches["sport"].fillna("").str.lower().values, pitches["surface"].fillna("").str.lower().values
    kind = np.where(is_court(pitches["leisure"].values, pitches["sport"].values, pitches["surface"].values), "court", "field").astype(object)
    kind[np.isin(sport, C["sand_sports"]) | (surface == "sand") & (kind == "field") & (shapely.area(g) < C["sand_max_m2"])] = "sand"
    kind[pitches["leisure"].values == "track"] = "track"
    tree, geoms, kinds = shapely.STRtree(g), [], []
    for i, (x, k) in enumerate(zip(g, kind)):
        if k == "track":
            inside = [j for j in tree.query(x) if kind[j] != "track" and shapely.area(shapely.intersection(g[j], x)) > 0.5 * g[j].area]
            middle = shapely.buffer(x, -C["track_m"])
            if inside:
                x = shapely.difference(x, shapely.union_all(g[inside]))
            if middle.area > C["track_middle_m2"]:   # a filled oval: a ring's own lanes leave nothing this far in
                x = shapely.difference(x, middle)
                geoms.append(middle); kinds.append("lawn")
        geoms.append(x); kinds.append(str(k))
    return geoms, kinds


def _pitch_areas(city, park_geoms: np.ndarray, park_tree, bands: np.ndarray, band_tree) -> tuple[list, list, tuple]:
    """The stadiums' fields, then the other playing fields outside parks and streets, their kinds, and the report's counts."""
    from .building_steps import stadium_outlines
    src, outlines = RAW / "osm_pitches.parquet", list(stadium_outlines().values())
    if not src.exists():
        print("campus paths: no OSM pitches; the playing fields outside parks are not drawn")
        return [], [], (0, 0.0, {})
    p = gpd.read_parquet(src)
    p = p.set_geometry(to_scene_xy(p.geometry).values, crs=None)
    sg, sk = stadium_fields(outlines, p) if outlines else ([], [])
    p = p[shapely.intersects(city, p.geometry.values)]
    g, k = playing_fields(p, outlines)
    g = cut(cut(shapely.intersection(np.array(g, dtype=object), city), park_geoms, park_tree), bands, band_tree)
    ok = shapely.area(g) >= C["pitch_min_m2"]
    g, k = list(g[ok]), [x for x, o in zip(k, ok) if o]
    a = pd.Series(shapely.area(np.array(g, dtype=object)) / 1e4).groupby(np.array(k, dtype=object)).agg(["count", "sum"])
    return sg + g, sk + k, (len(sg), sum(x.area for x in sg) / 1e4, {i: (int(r["count"]), float(r["sum"])) for i, r in a.iterrows()})


def _lawn(lawn_grounds: np.ndarray, city, park_geoms: np.ndarray, park_tree, bands: np.ndarray, band_tree) -> list:
    """The land cover's vegetated cells inside the lawn grounds (scene metres), less parks and streets."""
    import rasterio
    from rasterio import features
    from scipy import ndimage
    if not config.LANDCOVER_TIF.exists() or not len(lawn_grounds):
        return []
    g = shapely.intersection(shapely.union_all(lawn_grounds), city)   # one area where two grounds overlap
    g = cut(shapely.get_parts(g), park_geoms, park_tree)
    g = shapely.get_parts(shapely.make_valid(g))
    g = g[(shapely.get_type_id(g) == 3) & (shapely.area(g) >= C["lawn_min_m2"])]
    # back to lon/lat, then to the land cover's CRS
    from .binio import scene_to_lonlat
    ll = shapely.transform(g, lambda c: np.column_stack(scene_to_lonlat(c[:, 0], c[:, 1])))
    out = []
    cell = C["lawn_cell_m"]
    with rasterio.open(config.LANDCOVER_TIF) as src:
        gr = gpd.GeoSeries(ll, crs=config.CRS_OUT).to_crs(src.crs)
        for geom in gr.values:
            if geom.is_empty:
                continue
            x0, y0, x1, y1 = geom.bounds
            win = rasterio.windows.from_bounds(x0 - 2, y0 - 2, x1 + 2, y1 + 2, src.transform).round_offsets().round_lengths()
            try:
                win = win.intersection(rasterio.windows.Window(0, 0, src.width, src.height))
            except rasterio.errors.WindowError:
                continue
            a = src.read(1, window=win)
            if a.size == 0:
                continue
            tf = src.window_transform(win)
            k = int(round(cell / src.res[0]))
            h, w = (a.shape[0] // k) * k, (a.shape[1] // k) * k
            if h == 0 or w == 0:
                continue
            veg = np.isin(a[:h, :w], C["lawn_classes"]).reshape(h // k, k, w // k, k).mean(axis=(1, 3)) >= 0.5
            veg = ndimage.binary_opening(veg, iterations=1)
            if not veg.any():
                continue
            tf2 = tf * rasterio.Affine.scale(k)
            inside = features.rasterize([geom], out_shape=veg.shape, transform=tf2, all_touched=False)
            veg &= inside.astype(bool)
            polys = [shapely.geometry.shape(s) for s, v in features.shapes(veg.astype(np.uint8), mask=veg, transform=tf2) if v]
            if polys:
                out.append(shapely.intersection(shapely.union_all(polys), geom))
    if not out:
        return []
    lawn = to_scene_xy(gpd.GeoSeries(out, crs=src.crs)).values
    lawn = shapely.simplify(lawn, C["lawn_simplify_m"], preserve_topology=True)
    lawn = cut(lawn, bands, band_tree)
    parts = shapely.get_parts(shapely.make_valid(lawn))
    parts = parts[np.isin(shapely.get_type_id(parts), (3,))]
    return list(parts[shapely.area(parts) >= C["lawn_min_m2"]])


def build(f: pd.DataFrame, park_geoms: list, park_union: shapely.Geometry) -> dict:
    """The features outside parks: f is pipeline/park_paths.py's frame of OSM features (scene-metre `geometry`)."""
    from .park_paths import area_kind, is_earth, keep_line, path_width
    city = shapely.union_all(to_scene_xy(gpd.read_file(RAW / "city_limits.geojson").geometry).values)
    shapely.prepare(city)
    pg = np.array(park_geoms, dtype=object)
    park_tree = shapely.STRtree(pg)
    bands = street_bands()
    band_tree = shapely.STRtree(bands)
    stats: dict = {}
    # paths
    ln = f[(f["layer"] == "lines") & f["highway"].isin(C["highways"])]
    ln = ln[[keep_line(*a) for a in zip(ln["highway"], ln["footway"], ln["tunnel"], ln["bridge"], ln["indoor"], ln["surface"])]]
    ln = ln[shapely.intersects(city, ln["geometry"].values)]
    g = np.array([x if city.contains(x) else shapely.intersection(x, city) for x in ln["geometry"].values], dtype=object)
    l0 = shapely.length(g)
    g = cut(g, pg, park_tree)
    l1 = shapely.length(g)
    g = cut(g, bands, band_tree)
    l2 = shapely.length(g)
    pieces, pw, pe, hw, src = [], [], [], [], []
    for i, (x, h, s, w, sf) in enumerate(zip(g, ln["highway"], ln["service"], ln["width"], ln["surface"])):
        for part in shapely.get_parts(shapely.line_merge(x) if x.geom_type == "MultiLineString" else x):
            if part.geom_type == "LineString" and part.length >= C["min_piece_m"]:
                pieces.append(part); pw.append(path_width(h, s, w)); pe.append(is_earth(h, sf)); hw.append(h); src.append(i)
    share = near_share(pieces, bands, band_tree, C["sidewalk_near_m"])
    side = share >= C["sidewalk_share"]
    lens = np.array([p.length for p in pieces])
    stats["paths"] = {"osm km": l0.sum() / 1000, "in parks km": (l0 - l1).sum() / 1000,
                      "in street bands km": (l1 - l2).sum() / 1000, "beside streets km": lens[side].sum() / 1000,
                      "short pieces km": (l2.sum() - lens.sum()) / 1000, "drawn km": lens[~side].sum() / 1000}
    keep = ~side
    pieces = [p for p, k in zip(pieces, keep) if k]
    pw, pe, hw = np.array(pw, np.float32)[keep], np.array(pe, bool)[keep], np.array(hw, object)[keep]
    # areas: plazas, playgrounds, fountains
    ar = f[f["layer"] == "multipolygons"].copy()
    ar["kind"] = [area_kind(r) for r in ar.drop(columns="geometry").to_dict("records")]
    fountain = (ar["amenity"].fillna("") == "fountain") | (ar["leisure"].fillna("").isin(["fountain"]))
    ar = ar[ar["kind"].isin(["paved", "earth", "playground"]) | ((ar["kind"] == "water") & fountain)]
    ar = ar[shapely.intersects(city, ar["geometry"].values)]
    ag = shapely.make_valid(np.array(ar["geometry"].values, dtype=object))
    ag = cut(cut(shapely.intersection(ag, city), pg, park_tree), bands, band_tree)
    ok = ~shapely.is_empty(ag) & (shapely.area(ag) >= 1.0)
    ar, ag = ar[ok], ag[ok]
    fields, field_kinds, stats["fields"] = _pitch_areas(city, pg, park_tree, bands, band_tree)
    # marks
    pt = f[f["layer"] == "points"]
    pt = pt[shapely.intersects(city, pt["geometry"].values) & ~shapely.intersects(park_union, pt["geometry"].values)]
    pt = pt[~pt["memorial"].fillna("").str.lower().isin(C["skip_memorial"]) & ~pt["amenity"].fillna("").isin(["bench", "clock"])]
    fountain_pt = (pt["amenity"].fillna("") == "fountain").values
    water_u = shapely.union_all(ag[(ar["kind"] == "water").values]) if (ar["kind"] == "water").any() else shapely.Point()
    fp = [x for x in pt["geometry"].values[fountain_pt] if not water_u.buffer(1.0).contains(x)]
    stones = list(pt["geometry"].values[~fountain_pt])
    # lawn
    gr = grounds()
    gs = to_scene_xy(gr.geometry).values if len(gr) else np.array([], dtype=object)
    gs = shapely.make_valid(gs) if len(gs) else gs
    lawn_g = gs[gr["kind"].isin(C["lawn_grounds"]).values] if len(gr) else gs
    lawn = _lawn(lawn_g, city, pg, park_tree, bands, band_tree)
    # the report's precincts: the first kind (GROUND_KINDS order) whose area holds each path's middle
    prec = np.full(len(pieces), "none", dtype=object)
    if len(gs) and pieces:
        mid = shapely.line_interpolate_point(np.array(pieces, dtype=object), 0.5, normalized=True)
        pi, gi = shapely.STRtree(gs).query(mid, predicate="within")
        rank = np.array([GROUND_KINDS.index(k) for k in gr["kind"].values])
        best: dict[int, int] = {}
        for p, q in zip(pi, gi):
            if p not in best or rank[q] < rank[best[p]]:
                best[p] = q
        for p, q in best.items():
            prec[p] = gr["kind"].values[q]
    stats["by_precinct"] = pd.DataFrame({"precinct": prec, "kind": hw, "km": [p.length / 1000 for p in pieces]})
    names = gr["name"].fillna("").values if len(gr) else np.array([])
    stats["campuses"] = {}
    for label in C["report_campuses"]:
        sel = [i for i, n in enumerate(names) if n == label]
        if not sel:
            continue
        u = shapely.union_all(gs[sel])
        inside = [p for p in pieces if u.contains(shapely.line_interpolate_point(p, 0.5, normalized=True))]
        stats["campuses"][label] = (len(inside), sum(p.length for p in inside) / 1000)
    return {"paths": (pieces, pw, pe), "areas": (list(ag) + fields, np.concatenate([ar["kind"].values, np.array(field_kinds, dtype=object)])), "lawn": lawn,
            "marks": (stones, fp), "stats": stats}


def report(b: dict, n_vertices: dict) -> None:
    s = b["stats"]
    p = s["paths"]
    t = s["by_precinct"]
    piv = t.pivot_table(index="precinct", columns="kind", values="km", aggfunc="sum", fill_value=0.0)
    piv["all"] = piv.sum(axis=1)
    order = [k for k in (*GROUND_KINDS, "none") if k in piv.index]
    piv = piv.loc[order]
    cols = list(piv.columns)
    lawn_ha = sum(g.area for g in b["lawn"]) / 1e4
    named = piv.loc[[k for k in ("hospital", "university", "school", "cemetery") if k in piv.index], "all"].sum()
    others = piv.loc[[k for k in ("residential", "park", "none") if k in piv.index], "all"].sum()
    kinds = pd.Series(b["areas"][1]).value_counts().to_dict()
    lines = [
        "# Paths, plazas, and lawns outside parks",
        "",
        "Generated by `uv run pipeline park-paths` (pipeline/campus_paths.py) from the Geofabrik Pennsylvania extract "
        "(`data/raw/osm_park_features.parquet`; the grounds from the extract itself) and the EPA EnviroAtlas 2022 land "
        "cover. Rules: the module's docstring and `docs/design/network.md`, Paths outside parks.",
        "",
        "## Off-street pedestrian ways in OpenStreetMap",
        "",
        "Footways, paths, cycleways, bridleways, steps, and pedestrian streets inside the city, less sidewalks and crossings "
        "as tagged, bridges, tunnels, indoor and grass ways (km of line):",
        "",
        "| | km |",
        "|---|---:|",
    ] + [f"| {k} | {v:,.1f} |" for k, v in p.items()] + [
        "",
        "## Drawn, by the ground they cross",
        "",
        "Each piece by the OSM area that holds its middle (the first in the order below, so a walk in a hospital that is "
        "also in a residential area counts as the hospital's; `none`: in no such area, most of them trails and "
        "walks along the rivers and the rail lines, and estates OSM has no area for). km of line:",
        "",
        "| ground | " + " | ".join(cols) + " |",
        "|---|" + "---:|" * len(cols),
    ] + [f"| {i} | " + " | ".join(f"{piv.loc[i, c]:,.1f}" for c in cols) + " |" for i in piv.index] + [
        "",
        "Named grounds (ways whose middle lies in the named OSM area; a campus OSM maps in several parts counts only "
        "the part with this name):",
        "",
        "| ground | ways | km |",
        "|---|---:|---:|",
    ] + [f"| {k} | {n:,} | {km:,.1f} |" for k, (n, km) in s["campuses"].items()] + [
        "",
        "## Areas, marks, and lawn",
        "",
        "| | |",
        "|---|---|",
        f"| areas | " + ", ".join(f"{k} {v:,}" for k, v in kinds.items()) + " |",
        f"| stadium fields (counted above as lawn and track) | {s['fields'][0]:,}, {s['fields'][1]:,.1f} ha |",
        *(f"| other playing fields: {k} (counted above) | {n:,}, {ha:,.1f} ha |" for k, (n, ha) in s["fields"][2].items()),
        f"| marks | {len(b['marks'][0]):,} statues, monuments, and memorials, {len(b['marks'][1]):,} fountain points |",
        f"| lawn | {len(b['lawn']):,} patches, {lawn_ha:,.1f} ha, inside {', '.join(C['lawn_grounds'])} grounds |",
        f"| added to the layers | " + ", ".join(f"{k} {v:,}" for k, v in n_vertices.items()) + " |",
        "",
        "## Which grounds are drawn",
        "",
        f"Every ground in the table above. Universities and colleges, hospitals, schools, and cemeteries, the grounds "
        f"the brief named, hold {named:,.0f} km of the drawn walks; the residential estates, the park-like land that is "
        f"not a City park property, and the ways in no OSM area hold {others:,.0f} km, and their walks are as real. "
        "What separates a walk from a sidewalk is its line, not the ground it is on: ways tagged as sidewalks or "
        "crossings, pieces inside a street's drawn band, and pieces lying mostly beside one are left out everywhere. "
        "The lawn under the walks is drawn only on institutional grounds (`CAMPUS_PATHS[\"lawn_grounds\"]`); "
        "elsewhere the walks lie on the town's ground.",
        "",
    ]
    (REPORTS / "campus_paths.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
