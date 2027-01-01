"""Paths and structures inside today's parks (DESIGN.md 7, Parks; docs/design/network.md, Park map), from
OpenStreetMap, drawn at their real lines and widths over the park map (pipeline/park_map.py).

    uv run pipeline park-paths     # data/scene/park_paths.*, park_areas.*, park_marks.*; reports/park_paths.md

The park map's 2 m cells and the 2022 land cover's 1 m photo-classification cannot draw a 2 m walk under trees, so the
walks, plazas, and structures a map shows come from OSM (data/raw/osm_park_features.parquet, `pipeline fetch --only
osm_park_features`, read from the Geofabrik extract already on disk):

- paths: footways, paths, cycleways, bridleways, tracks, steps, pedestrian streets, and service roads (park drives and
  parking aisles), clipped to the park properties, each at its `width` tag or a `# heuristic` width by kind
  (config.PARK_PATH_WIDTH_M), paved or earth by its `surface` (an untagged path, track, or bridleway is earth, any
  other way paved; config.PARK_PATH_EARTH_DEFAULT). Ways that run along or across streets (sidewalks, crossings) are
  the street layers', and bridges and tunnels are left out: on the terrain a path is draped on the ground, and a
  footbridge draped would run down into its ravine.
- areas: pedestrian areas and plazas (paved), parking lots, playgrounds, and water: pools, fountains, and ponds smaller
  than PARK_POND_MAX_M2 (TIGER's water layer draws the larger ones), clipped to the parks.
- marks: monuments and memorials as a small stone disc (PARK_MONUMENT_M) at the point or the centre of the outline, and
  fountains mapped only as a point as a water disc (PARK_POINT_FOUNTAIN_M).

Each feature takes the start year of the park it lies in (pipeline/network.py park_start_years); the app shows it with
the rest of the park map, from PARK_MEASURED_FROM, changing over patch by patch in the years before (look/canopy.ts
ParkPatchExtension).

A few plazas' surfaces are traced on the 2025 aerial photos instead (data/manual/plaza_surfaces.geojson,
tools/make_plaza_surfaces.py; Rittenhouse Square's from its measured plan, squares.geojson, tools/make_squares.py): they are drawn over the rest, and OSM's water mostly on one of them is left out.

The same three layers also hold the walks, plazas, playgrounds, fountains, statues, and institutional lawns outside
parks (pipeline/campus_paths.py), each from the OSM extract's date less the scene's fade; the lawn is drawn first.
"""
from __future__ import annotations

import re

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config, park_ground, park_osm, park_photo
from .binio import write_layer
from .geom import to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, RAW, REPORTS, SCENE

FEATURES = RAW / "osm_park_features.parquet"
# the kinds the app draws (park_areas `kind`, park_paths `surface`, park_marks `kind`); scene/layers.ts PARK_FEATURE_TONES
AREA_KINDS = {"paved": 0, "earth": 1, "parking": 2, "playground": 3, "water": 4, "stone": 5, "lawn": 6,
              "track": 7, "flush_fountain": 8,   # 8: jets level with the paving, not a pool
              "pool": 9, "still_water": 10, "pool_line": 11,   # a swimming pool, a dark reflecting pool, a lane's line
              "brick": 12, "sand": 13, "meadow": 14, "wetland": 15, "planting": 16, "court": 17,
              "cleared": 18, "cleared_soft": 19, "wetland_soft": 20, "meadow_soft": 21, "shade_dark": 22, "shade_light": 23,   # pipeline/park_ground.py; these five see-through
              "channel": 24,   # a marsh's channel, in the tone the water layer gives any water this near its shore
              "drive": 25,     # a drive or a lot traced off the streets, in the streets' tone
              "field": 26}     # a ball field outside parks, in the park map's field tone
# drawn in this order: open ground first, then what is laid on it (a later kind over an earlier one)
AREA_ORDER = {k: i for i, k in enumerate((
    "lawn", "meadow", "wetland", "planting", "paved", "brick", "earth", "sand", "parking", "drive", "playground", "field", "track", "court", "flush_fountain",
    "water", "channel", "pool", "still_water", "stone", "pool_line"))}
EARTH_SURFACES = ("dirt", "ground", "earth", "gravel", "fine_gravel", "compacted", "unpaved", "mud", "sand",
                  "woodchips", "pebblestone", "rock", "wood")
LAWN_SURFACES = ("grass", "grass_paver")
WATER_KINDS = ("pond", "pool", "reservoir", "fountain", "moat", "lake", "reflecting_pool", "basin", "lagoon")
STREAM_KINDS = ("river", "stream", "canal")   # drawn only where TIGER's water layer has none (a marsh's channels)


def parse_width(w) -> float:
    """Metres from an OSM `width` tag ('3', '2.5 m', "10'"); NaN when absent, in feet, or out of PARK_PATH_WIDTH_RANGE_M."""
    if w is None or (isinstance(w, float) and np.isnan(w)):
        return np.nan
    s = str(w).strip().lower().replace(",", ".")
    m = re.fullmatch(r"([0-9]*\.?[0-9]+)\s*(m|meters|metres)?", s)
    if not m:
        return np.nan
    v = float(m.group(1))
    lo, hi = config.PARK_PATH_WIDTH_RANGE_M
    return v if lo <= v <= hi else np.nan


def path_width(highway: str, service, width) -> float:
    """A way's drawn width: its tag where it is usable, else the heuristic width of its kind."""
    w = parse_width(width)
    if not np.isnan(w):
        return w
    if highway == "service" and service == "parking_aisle":
        return config.PARK_PATH_WIDTH_M["parking_aisle"]
    return config.PARK_PATH_WIDTH_M.get(highway, 2.5)


def is_earth(highway, surface) -> bool:
    """Earth (True) or paved: by the `surface` tag, else by kind (config.PARK_PATH_EARTH_DEFAULT)."""
    s = "" if surface is None or (isinstance(surface, float) and np.isnan(surface)) else str(surface).lower()
    if s:
        return s.split(";")[0].strip() in EARTH_SURFACES
    return highway in config.PARK_PATH_EARTH_DEFAULT


def keep_line(highway, footway, tunnel, bridge, indoor, surface) -> bool:
    """A way the park draws: not along or across a street, not a bridge or tunnel or indoors, not grass."""
    v = lambda x: "" if x is None or (isinstance(x, float) and np.isnan(x)) else str(x).lower()
    if v(footway) in config.PARK_PATH_SKIP_FOOTWAY:
        return False
    if v(tunnel) not in ("", "no") or v(bridge) not in ("", "no") or v(indoor) not in ("", "no"):
        return False
    return v(surface) not in LAWN_SURFACES


def area_kind(row) -> str | None:
    """The drawn kind of an OSM area, or None."""
    v = lambda k: "" if row.get(k) is None or (isinstance(row.get(k), float) and np.isnan(row.get(k))) else str(row.get(k)).lower()
    if v("leisure") == "swimming_pool":
        return "pool"
    if v("amenity") == "fountain" or v("leisure") == "fountain":
        return "water"
    if v("natural") == "water":
        return "water" if v("water") in WATER_KINDS + STREAM_KINDS or not v("water") else None
    if v("amenity") == "parking":
        return None if v("parking") in ("underground", "multi-storey", "rooftop") else "parking"
    if v("leisure") == "playground":
        return "playground"
    if v("historic") in ("monument", "memorial"):
        return "stone"
    if v("highway") == "pedestrian" or v("area") == "yes":
        return "earth" if is_earth("pedestrian", row.get("surface")) else "paved"
    return None


def _parks() -> tuple[list, shapely.Geometry, np.ndarray]:
    """Park properties in scene metres, their union, and each one's start year."""
    from .network import park_properties, park_start_years
    from .park_map import _parks_scene
    p = park_properties()
    p = p[p.geometry.notna() & ~p.geometry.is_empty].reset_index(drop=True)
    start, _ = park_start_years(p)
    sp, union = _parks_scene()
    assert len(sp) == len(start)
    return list(sp.geometry.values), union, start


def _start_of(geoms: list, park_geoms: list, park_tree, start: np.ndarray) -> np.ndarray:
    """The start year of the park each feature lies in (by its representative point; the nearest park otherwise)."""
    pts = shapely.points([shapely.get_coordinates(shapely.point_on_surface(g))[0] for g in geoms]) if geoms else []
    out = np.full(len(geoms), float(config.PARK_DEFAULT_YEAR))
    if not len(geoms):
        return out
    idx = park_tree.query_nearest(pts, all_matches=False)
    out[idx[0]] = start[idx[1]]
    return out


def build() -> dict:
    """The three layers' geometry and attributes (scene metres), and counts for the report."""
    park_geoms, union, start = _parks()
    park_tree = shapely.STRtree(park_geoms)
    shapely.prepare(union)
    near = union.buffer(config.PARK_FEATURE_NEAR_M)
    shapely.prepare(near)
    f = gpd.read_parquet(FEATURES)
    xy = to_scene_xy(f.geometry)
    feet = f.geometry.to_crs(config.CRS_WORK).values
    f = pd.DataFrame(f.drop(columns="geometry"))
    f["geometry"] = xy.values
    f["feet"] = feet
    # paths
    ln = f[f["layer"] == "lines"]
    ln = ln[[keep_line(*a) for a in zip(ln["highway"], ln["footway"], ln["tunnel"], ln["bridge"], ln["indoor"], ln["surface"])]]
    ln = ln[shapely.intersects(near, ln["geometry"].values)]
    clipped = shapely.intersection(ln["geometry"].values, union)
    # the walks that crossed ground since cleared for building are gone from it
    paving, pk = plaza_surfaces()
    clipped = shapely.difference(clipped, shapely.union_all(paving[pk == "cleared"]))
    keep = ~shapely.is_empty(clipped) & (shapely.length(clipped) >= 2.0)
    ln, clipped = ln[keep], clipped[keep]
    widths = np.array([path_width(h, s, w) for h, s, w in zip(ln["highway"], ln["service"], ln["width"])], np.float32)
    # a walk that lies on a traced plaza's paving is that paving
    paving = shapely.buffer(shapely.union_all(paving[np.isin(pk, ("paved", "brick"))]), config.PLAZA_WALK_NEAR_M)
    shapely.prepare(paving)
    on = shapely.length(shapely.intersection(clipped, paving)) > 0.8 * shapely.length(clipped)
    ln, clipped, widths = ln[~on], clipped[~on], widths[~on]
    # a paved walk without a tag takes the width the 2025 photo shows, where it shows one (pipeline/park_photo.py)
    how = np.array(["tag" if not np.isnan(parse_width(w)) else "typical" for w in ln["width"]], dtype=object)
    if park_photo.available():
        ask = (how == "typical") & ln["highway"].isin(config.PARK_PHOTO["walk_kinds"]).values & ~np.array(
            [is_earth(h, s) for h, s in zip(ln["highway"], ln["surface"])])
        seen, _ = park_photo.walk_widths(np.where(ask, ln["feet"].values, None))
        widths[np.isfinite(seen)] = seen[np.isfinite(seen)]
        how[np.isfinite(seen)] = "photo"
    earth = np.array([is_earth(h, s) for h, s in zip(ln["highway"], ln["surface"])])
    aisle = ((ln["highway"] == "service") & (ln["service"].fillna("") == "parking_aisle")).values
    pieces, pw, pe, pa, ph = [], [], [], [], []
    for g, w, e, a, q in zip(clipped, widths, earth, aisle, how):
        for part in getattr(g, "geoms", [g]):
            if part.geom_type == "LineString" and part.length >= 2.0:
                pieces.append(part); pw.append(w); pe.append(e); pa.append(a); ph.append(q)
    # areas
    ar = f[f["layer"] == "multipolygons"].copy()
    ar["kind"] = [area_kind(r) for r in ar.to_dict("records")]
    ar = pd.concat([ar[ar["kind"].notna()], _open_ground(), _courts()], ignore_index=True)
    ar = ar[shapely.intersects(near, ar["geometry"].values)]
    area = shapely.area(ar["geometry"].values)
    ar = ar[~((ar["natural"].fillna("") == "water") & (area > config.PARK_POND_MAX_M2))]
    st_a = shapely.area(ar["geometry"].values)
    ar = ar[~((ar["kind"] == "stone").values & (st_a > config.PARK_MONUMENT_AREA_MAX_M2))]   # a memorial ground, not a stone
    small_stone = (ar["kind"] == "stone").values & (shapely.area(ar["geometry"].values) < np.pi * config.PARK_MONUMENT_M ** 2)
    stone_pts = [shapely.point_on_surface(g) for g in ar["geometry"].values[small_stone]]
    ar = ar[~small_stone]
    ag = shapely.intersection(shapely.make_valid(ar["geometry"].values), near)
    ok = ~shapely.is_empty(ag) & (shapely.area(ag) >= 1.0)
    ar, ag = ar[ok], ag[ok]
    ok = ~_in_drawn_water(ar.assign(geometry=ag))
    ar, ag = ar[ok].copy(), ag[ok]
    creek = ar["water"].fillna("").str.lower().isin(STREAM_KINDS).values & (ar["kind"] == "water").values
    ar.loc[creek, "kind"] = "channel"
    ag[creek] = [park_ground.rounded(g) for g in ag[creek]]
    order = np.argsort([AREA_ORDER[k] for k in ar["kind"]], kind="stable")
    ar, ag = ar.iloc[order], ag[order]
    astart = _start_of(list(ag), park_geoms, park_tree, start)
    # a parking aisle inside a mapped lot is the lot's: the lot is drawn
    lots = ag[(ar["kind"] == "parking").values]
    if len(lots) and any(pa):
        lot_u = shapely.union_all(lots).buffer(1.0)
        shapely.prepare(lot_u)
        keep_p = [not (a and lot_u.contains(g)) for g, a in zip(pieces, pa)]
        pieces = [g for g, k in zip(pieces, keep_p) if k]
        pw = [w for w, k in zip(pw, keep_p) if k]
        pe = [e for e, k in zip(pe, keep_p) if k]
        ph = [q for q, k in zip(ph, keep_p) if k]
    pstart = _start_of(pieces, park_geoms, park_tree, start)
    # marks: monuments and memorials, and fountains given only as points
    pt = f[(f["layer"] == "points")]
    pt = pt[shapely.intersects(near, pt["geometry"].values)]
    is_fountain = (pt["amenity"].fillna("") == "fountain").values
    # a fountain point inside a mapped fountain or pool is already drawn
    water_u = shapely.union_all(ag[(ar["kind"] == "water").values]) if (ar["kind"] == "water").any() else shapely.Point()
    fp = [g for g in pt["geometry"].values[is_fountain] if not water_u.buffer(1.0).contains(g)]
    mk_pts = list(pt["geometry"].values[~is_fountain]) + stone_pts + fp
    mk_kind = [AREA_KINDS["stone"]] * (int((~is_fountain).sum()) + len(stone_pts)) + [AREA_KINDS["water"]] * len(fp)
    mk_r = [config.PARK_MONUMENT_M / 2] * (len(mk_pts) - len(fp)) + [config.PARK_POINT_FOUNTAIN_M] * len(fp)
    mstart = _start_of(mk_pts, park_geoms, park_tree, start)
    return {"paths": (pieces, np.array(pw, np.float32), np.array(pe), pstart),
            "areas": (list(ag), ar["kind"].values, astart),
            "marks": (mk_pts, np.array(mk_kind, np.uint8), np.array(mk_r, np.float32), mstart),
            "how": np.array(ph, dtype=object), "lines_kind": ln["highway"].value_counts().to_dict(), "union": union, "frame": f, "park_geoms": park_geoms}


def _open_ground() -> pd.DataFrame:
    """OSM's sand, meadow, wetland, and planting beds (pipeline/park_osm.py), in scene metres; a garden over
    PARK_GARDEN_MAX_M2 is left out."""
    a = park_osm.areas()
    g = np.asarray(to_scene_xy(a.geometry).values, dtype=object)
    d = pd.DataFrame({"ref": a["ref"].values, "kind": a["kind"].values, "geometry": g})
    return d[~((d["kind"] == "planting") & (shapely.area(g) > config.PARK_GARDEN_MAX_M2))]


def _courts() -> pd.DataFrame:
    """OSM's courts (park_map.is_court; not running tracks) as outlines in scene metres, drawn sharp over the park map's 2 m cells."""
    from .park_map import is_court
    p = gpd.read_parquet(RAW / "osm_pitches.parquet")
    p = p[is_court(p["leisure"], p["sport"], p["surface"]) & (p["leisure"] != "track") & p.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    p = p[~p["sport"].fillna("").isin(["running", "athletics"])]
    return pd.DataFrame({"ref": p["ref"].values, "kind": "court", "geometry": np.asarray(to_scene_xy(p.geometry).values, dtype=object)})


def _in_drawn_water(ar: pd.DataFrame) -> np.ndarray:
    """OSM's rivers, streams, canals, lakes, and ponds that today's water layer already draws (half or more of them): one shore, not two."""
    from .treetops import _on_water
    w = (ar["water"].fillna("").str.lower().isin(STREAM_KINDS) | (ar["natural"].fillna("") == "water")).values & (ar["kind"] == "water").values
    out = np.zeros(len(ar), bool)
    xs, ys, of = [], [], []
    for i in np.flatnonzero(w):   # a grid of points in each
        g = shapely.make_valid(ar["geometry"].values[i])
        x0, y0, x1, y1 = g.bounds
        step = max(2.0, np.sqrt((x1 - x0) * (y1 - y0) / 4000))
        x, y = (a.ravel() for a in np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step)))
        inside = shapely.contains_xy(g, x, y)
        xs.append(x[inside]); ys.append(y[inside]); of.append(np.full(int(inside.sum()), i))
    if xs:
        of = np.concatenate(of)
        wet = _on_water(np.concatenate(xs), np.concatenate(ys))
        n = np.bincount(of, minlength=len(ar))
        out[w] = np.bincount(of, weights=wet, minlength=len(ar))[w] >= 0.5 * n[w]
    return out


def plaza_surfaces() -> tuple[np.ndarray, list[str]]:
    """The traced plaza surfaces in scene metres, in drawing order (a later one covers an earlier one), and
    their kinds: the squares modelled from measurement (tools/make_squares.py) after the rest, and the marsh's channels
    (tools/make_marsh_channels.py) last."""
    p = pd.concat([gpd.read_file(MANUAL / f)[["kind", "geometry"]] for f in ("plaza_surfaces.geojson", "squares.geojson", "marsh_channels.geojson")], ignore_index=True)
    return np.asarray(to_scene_xy(p.geometry).values, dtype=object), list(p["kind"])


def drop_wet(geoms: list, kinds: np.ndarray, start: np.ndarray, traced: np.ndarray) -> tuple[list, np.ndarray, np.ndarray]:
    """The areas without the water and the pools that lie mostly on a traced surface, and the mapped channels that one drawn from the photo replaces."""
    u = shapely.union_all(traced)
    g = np.array(geoms, dtype=object)
    wet = np.isin(np.asarray(kinds, dtype=object).astype(str), ("water", "pool")) & (shapely.area(shapely.intersection(g, u)) > 0.5 * shapely.area(g))
    wet |= (np.asarray(kinds, dtype=object) == "channel") & shapely.intersects(g, u)
    return [x for x, w in zip(geoms, wet) if not w], np.asarray(kinds, dtype=object)[~wet], np.asarray(start)[~wet]


def run() -> None:
    if not FEATURES.exists():
        print("park paths: no OSM park features; skipped (pipeline fetch --only osm_park_features)")
        return
    b = build()
    from . import campus_paths
    cb = campus_paths.build(b["frame"], b["park_geoms"], b["union"])
    cfrom = float(config.CAMPUS_PATHS["start_year"])
    pieces, pw, pe, pstart = b["paths"]
    n_park = (len(pieces), len(b["areas"][0]), len(b["marks"][0]))
    cp, cw, ce = cb["paths"]
    pieces, pw, pe = pieces + cp, np.concatenate([pw, cw]), np.concatenate([pe, ce])
    pstart = np.concatenate([pstart, np.full(len(cp), cfrom)])
    pos, starts = [], [0]
    for g in pieces:
        c = np.asarray(shapely.get_coordinates(g.simplify(0.2)), np.float32)
        pos.append(c); starts.append(starts[-1] + len(c))
    write_layer(SCENE, "park_paths", len(pieces), {
        "positions": (np.concatenate(pos).reshape(-1), 2), "startIndices": (np.asarray(starts, np.uint32), 1),
        "width": (pw, 1), "surface": (pe.astype(np.uint8), 1),
        "start": (pstart.astype(np.float32), 1), "end": (np.full(len(pieces), config.FOREVER, np.float32), 1),
    }, meta={"source": "OpenStreetMap (ODbL) ways inside PPR_Properties (pipeline/park_paths.py) and off-street walks "
                       "outside them (pipeline/campus_paths.py)", "surface": "0 paved, 1 earth"})
    geoms, kinds, astart = b["areas"]
    # the lawn outside parks first (under everything), then the park's areas, then the plazas, playgrounds, and
    # playing fields outside parks, in AREA_ORDER
    cg, ck = cb["areas"]
    co = np.argsort([AREA_ORDER[k] for k in ck], kind="stable")
    lawn = cb["lawn"]
    geoms = list(lawn) + list(geoms) + [cg[i] for i in co]
    kinds = np.concatenate([np.full(len(lawn), "lawn", dtype=object), np.asarray(kinds, dtype=object),
                            np.asarray(ck, dtype=object)[co]])
    astart = np.concatenate([np.full(len(lawn), cfrom), astart, np.full(len(cg), cfrom)])
    traced, tkind = plaza_surfaces()
    n_all = len(geoms)
    geoms, kinds, astart = drop_wet(geoms, kinds, astart, traced)
    print(f"park paths: {len(traced)} traced plaza surfaces; {n_all - len(geoms)} OSM fountains under them left out")
    geoms = geoms + list(traced)
    kinds = np.concatenate([kinds, np.asarray(tkind, dtype=object)])
    astart = np.concatenate([astart, np.full(len(traced), float(config.PLAZA_SURFACES_FROM))])
    kk = np.asarray(kinds, dtype=object)
    dg, dk, ds, row = park_ground.dress(geoms, kinds, astart, [g for g, k in zip(geoms, kk) if k in ("water", "channel")])
    apos, astarts, akind, ast = [], [0], [], []
    n = 0
    ntri = np.zeros(len(geoms), int)   # triangles per area, for the report
    for j, g, k, s in zip(row, dg, dk, ds):
        p, t = triangulate(np.array([g], dtype=object))
        if len(t) == 0:
            continue
        ntri[j] += len(t) // 3 if np.ndim(t) == 1 else len(t)
        q, qs = tris_as_polygons(p, t)
        apos.append(q); astarts.extend((qs[1:] + n).tolist()); n += len(q) // 2
        akind.append(np.full(len(qs) - 1, AREA_KINDS[k], np.uint8)); ast.append(np.full(len(qs) - 1, s, np.float32))
    na = len(astarts) - 1
    write_layer(SCENE, "park_areas", na, {
        "positions": (np.concatenate(apos), 2), "startIndices": (np.asarray(astarts, np.uint32), 1),
        "kind": (np.concatenate(akind), 1), "start": (np.concatenate(ast), 1),
        "end": (np.full(na, config.FOREVER, np.float32), 1),
    }, meta={"source": "OpenStreetMap (ODbL) areas inside PPR_Properties (pipeline/park_paths.py); outside them, OSM's "
                       "plazas, playgrounds, fountains, and stadium fields and EPA EnviroAtlas 2022 lawn on institutional grounds "
                       "(pipeline/campus_paths.py)", "kinds": AREA_KINDS,
             "geometry": "triangles as 4-vertex closed polygons"})
    mk, mkind, mr, mstart = b["marks"]
    cs, cf = cb["marks"]
    mk = list(mk) + list(cs) + list(cf)
    mkind = np.concatenate([mkind, np.full(len(cs), AREA_KINDS["stone"], np.uint8), np.full(len(cf), AREA_KINDS["water"], np.uint8)])
    mr = np.concatenate([mr, np.full(len(cs), config.PARK_MONUMENT_M / 2, np.float32),
                         np.full(len(cf), config.PARK_POINT_FOUNTAIN_M, np.float32)])
    mstart = np.concatenate([mstart, np.full(len(cs) + len(cf), cfrom)])
    mxy = np.array([[g.x, g.y] for g in mk], np.float32).reshape(-1)
    write_layer(SCENE, "park_marks", len(mk), {
        "positions": (mxy, 2), "kind": (mkind, 1), "radius": (mr, 1), "start": (mstart.astype(np.float32), 1),
        "end": (np.full(len(mk), config.FOREVER, np.float32), 1),
    }, meta={"source": "OpenStreetMap (ODbL) monuments, memorials, and fountain points inside PPR_Properties, and "
                       "outside them (pipeline/campus_paths.py)", "kinds": AREA_KINDS})
    np_, na_, nm_ = n_park
    _report(b, pw[:np_], pe[:np_], np.asarray(kinds, dtype=object)[len(lawn):len(lawn) + na_], mkind[:nm_])
    nv_paths = sum(int(len(shapely.get_coordinates(g.simplify(0.2)))) for g in cp)
    campus_paths.report(cb, {"path vertices": nv_paths, "lawn triangles": int(ntri[:len(lawn)].sum()),
                             "plaza, playground, and fountain triangles": int(ntri[len(lawn) + na_:].sum()),
                             "marks": len(cs) + len(cf)})
    print(f"park paths: {np_:,} in parks and {len(cp):,} outside, {len(lawn):,} lawn patches; all: {len(pieces):,} paths ({sum(g.length for g in pieces) / 1000:,.0f} km), {len(geoms):,} areas "
          f"({na:,} triangles), {len(mk):,} marks; reports/park_paths.md")


def _report(b: dict, pw: np.ndarray, pe: np.ndarray, kinds: np.ndarray, mkind: np.ndarray) -> None:
    pieces = b["paths"][0]
    lens = np.array([g.length for g in pieces])
    geoms = b["areas"][0]
    ka = pd.Series(shapely.area(np.array(geoms, dtype=object))).groupby(pd.Series(kinds)).agg(["count", "sum"])
    lines = [
        "# Park paths and structures from OpenStreetMap",
        "",
        "Generated by `uv run pipeline park-paths` (pipeline/park_paths.py) from the Geofabrik Pennsylvania extract "
        "(`data/raw/osm_park_features.parquet`), clipped to the City's park properties.",
        "",
        "| | |",
        "|---|---|",
        f"| paths | {len(pieces):,}, {lens.sum() / 1000:,.1f} km ({lens[pe].sum() / 1000:,.1f} km earth) |",
        f"| path width, drawn | median {np.median(pw):.1f} m |",
        *[f"| width from {t} | {int((b['how'] == k).sum()):,} paths, {lens[b['how'] == k].sum() / 1000:,.1f} km |" for k, t in (
            ("tag", "OpenStreetMap's tag"), ("photo", "the 2025 photo (reports/park_photo.md)"), ("typical", "the typical width of its kind (`# heuristic`)"))],
        f"| paved walks read on the photo | median {np.median(pw[b['how'] == 'photo']) if (b['how'] == 'photo').any() else 0:.1f} m |",
    ]
    for k, r in ka.iterrows():
        lines.append(f"| {k} areas | {int(r['count']):,}, {r['sum'] / 1e4:,.2f} ha |")
    lines.append(f"| marks | {int((mkind == AREA_KINDS['stone']).sum()):,} monuments and memorials, "
                 f"{int((mkind == AREA_KINDS['water']).sum()):,} fountain points |")
    lines += ["", "OSM ways in parks by kind (before clipping): " +
              ", ".join(f"{k} {v:,}" for k, v in b["lines_kind"].items()), ""]
    (REPORTS / "park_paths.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
