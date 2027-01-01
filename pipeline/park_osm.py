"""Park detail OpenStreetMap maps and `pipeline fetch --only osm_park_features` does not keep: the ground of a park (sand,
meadow, wetland, gardens) and its furniture (benches, lamps, picnic tables, play equipment, statues), read from the
Pennsylvania Geofabrik extract already on disk (config.OSM_RAIL_EXTRACTS[0]) and cached in the scene folder
(data/scene/park_osm_areas.parquet, park_osm_points.parquet), as pipeline/campus_paths.py caches its grounds. ODbL.

    uv run pipeline park-furniture     # data/scene/park_furniture.json; reports/park_furniture.md

The furniture: each thing stands where OpenStreetMap has it, inside a park; a bench, a lamp, or a picnic table by a walk goes
to that walk's edge, and a bench is turned by its `direction` tag or to its walk (pipeline/park_seats.py). Its form is by rule
(app/src/scene/park_furniture.ts), so it is illustrative detail (DESIGN.md 2 rule 8) and goes with that switch. It starts at
the extract's date less the scene's fade (config.OSM_FEATURES_FROM). What OpenStreetMap lacks is not made up: a park
without benches here is one nobody has mapped benches in. A square with a measured plan (pipeline/squares.py) has the benches
measured there in place of OpenStreetMap's."""
from __future__ import annotations

import json
import re
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config, park_seats, squares
from .geom import to_scene_xy
from .paths import RAW, REPORTS, SCENE

AREAS = SCENE / "park_osm_areas.parquet"
POINTS = SCENE / "park_osm_points.parquet"
FURNITURE = ("bench", "lamp", "picnic_table", "play_structure", "play_swing", "statue")   # app KINDS, in the file's order
SEATED = ("bench", "lamp", "picnic_table")   # those set against the walks (pipeline/park_seats.py)


def tag(tags: pd.Series, key: str) -> pd.Series:
    return tags.fillna("").str.extract(rf'"{re.escape(key)}"=>"([^"]*)"')[0]


def ground(row) -> str | None:
    """The park-area kind (park_paths.AREA_KINDS) of an OSM area of open ground, or None."""
    natural, landuse, leisure = row.get("natural"), row.get("landuse"), row.get("leisure")
    if natural == "sand":
        return "sand"
    if natural == "wetland":
        return "wetland"
    if natural == "grassland" or landuse == "meadow":
        return "meadow"
    if leisure == "garden" or landuse == "flowerbed":
        return "planting"
    return None


def community_garden(tags: pd.Series, name: pd.Series) -> np.ndarray:
    """Which OSM gardens are community gardens, by tag or name: the scene does not publish where those are."""
    return (tags.fillna("") + " " + name.fillna("")).str.contains(r"community|allotment|urban farm", case=False).to_numpy(bool)


def furniture(row) -> str | None:
    """What an OSM point is (FURNITURE), or None."""
    if row.get("amenity") == "bench":
        return "bench"
    if row.get("highway") == "street_lamp":
        return "lamp"
    if row.get("leisure") == "picnic_table":
        return "picnic_table"
    p = row.get("playground")
    if isinstance(p, str) and p:
        return "play_swing" if "swing" in p else "play_structure" if p in ("structure", "climbingframe", "slide", "playhouse") else None
    if row.get("artwork_type") == "statue" or row.get("memorial") == "statue" or row.get("man_made") == "statue":
        return "statue"
    return None


def _read() -> None:
    """The extract's areas and points into the two caches, when they are missing or older than it."""
    src = Path(config.OSM_RAIL_EXTRACTS[0])
    if AREAS.exists() and POINTS.exists() and (not src.exists() or src.stat().st_mtime < min(AREAS.stat().st_mtime, POINTS.stat().st_mtime)):
        return
    if not src.exists():
        raise SystemExit(f"park detail: {src} missing (config.OSM_RAIL_EXTRACTS)")
    import pyogrio
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    a = pyogrio.read_dataframe(src, layer="multipolygons", bbox=config.SCENE_BBOX, where=(
        "natural IN ('sand', 'wetland', 'grassland') OR landuse IN ('meadow', 'flowerbed') OR leisure = 'garden'"))
    a["kind"] = [ground(r) for r in a[["natural", "landuse", "leisure"]].to_dict("records")]
    a.loc[(a["leisure"] == "garden") & community_garden(a["other_tags"], a["name"]), "kind"] = None
    a["ref"] = [f"way/{w}" if isinstance(w, str) and w else f"relation/{o}" for o, w in zip(a["osm_id"], a["osm_way_id"])]
    a.loc[a["kind"].notna(), ["ref", "kind", "name", "geometry"]].to_parquet(AREAS)
    like = " OR ".join(f"other_tags LIKE '%\"{k}\"=>%'" for k in ("playground", "artwork_type")) + (
        " OR other_tags LIKE '%\"amenity\"=>\"bench\"%' OR other_tags LIKE '%\"leisure\"=>\"picnic_table\"%' "
        "OR other_tags LIKE '%\"memorial\"=>\"statue\"%' OR man_made = 'statue' OR highway = 'street_lamp'")
    p = pyogrio.read_dataframe(src, layer="points", bbox=config.SCENE_BBOX, where=like)
    t = p["other_tags"]
    for k in ("amenity", "leisure", "playground", "artwork_type", "memorial", "direction"):
        p[k] = tag(t, k)
    p["kind"] = [furniture(r) for r in p[["amenity", "highway", "leisure", "playground", "artwork_type", "memorial", "man_made"]].to_dict("records")]
    p["ref"] = "node/" + p["osm_id"].astype(str)
    p.loc[p["kind"].notna(), ["ref", "kind", "name", "direction", "geometry"]].to_parquet(POINTS)


def areas() -> gpd.GeoDataFrame:
    _read()
    return gpd.read_parquet(AREAS)


COMPASS = {k: i * 22.5 for i, k in enumerate(("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"))}


def bearing(direction) -> float | None:
    """The heading in the scene (radians from +x, counter-clockwise) of an OSM `direction` (degrees from north, or a compass point)."""
    if not isinstance(direction, str) or not direction.strip():
        return None
    s = direction.strip().upper()
    d = COMPASS.get(s)
    if d is None:
        if not re.fullmatch(r"-?[0-9]+(\.[0-9]+)?", s):
            return None
        d = float(s)
    return float(np.deg2rad(90 - d) % (2 * np.pi))


def toward(points: np.ndarray, lines: np.ndarray, within: float) -> np.ndarray:
    """The heading from each point to the nearest line within a distance; NaN where there is none."""
    out = np.full(len(points), np.nan)
    if not len(points) or not len(lines):
        return out
    i, j = shapely.STRtree(lines).query_nearest(points, max_distance=within, all_matches=False)
    d = shapely.shortest_line(points[i], lines[j])
    c = shapely.get_coordinates(d).reshape(-1, 2, 2)
    v = c[:, 1] - c[:, 0]
    ok = np.hypot(*v.T) > 0.05
    out[i[ok]] = np.arctan2(v[ok, 1], v[ok, 0]) % (2 * np.pi)
    return out


def paving() -> park_seats.Paving:
    """The parks' drawn walks and areas (pipeline/park_paths.py), as the rule for the furniture reads them."""
    from .binio import read_layer
    from .park_paths import AREA_KINDS
    _, a = read_layer(SCENE, "park_paths")
    xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"]
    walks = [shapely.LineString(xy[s:e]).buffer(w / 2) for s, e, w in zip(st[:-1], st[1:], a["width"]) if e - s >= 2]
    _, b = read_layer(SCENE, "park_areas")
    q, sb = b["positions"].reshape(-1, 2).astype(float), b["startIndices"]
    name = {v: k for k, v in AREA_KINDS.items()}
    return park_seats.Paving(np.array(walks, dtype=object), shapely.make_valid(np.array([shapely.Polygon(q[s:e]) for s, e in zip(sb[:-1], sb[1:])], dtype=object)),
                             np.array([name[k] for k in b["kind"]], dtype=object))


def _watched(union: shapely.Geometry) -> tuple[np.ndarray, np.ndarray]:
    """What a bench by no walk may face: the play areas, courts, and fields, and every way for people that OSM maps, near the parks."""
    f = gpd.read_parquet(RAW / "osm_park_features.parquet")
    near = union.buffer(30.0)
    shapely.prepare(near)
    on = lambda g: g[shapely.intersects(near, g)]
    play = f[(f["layer"] == "multipolygons") & (f["leisure"] == "playground")]
    pitch = gpd.read_parquet(RAW / "osm_pitches.parquet")
    pitch = pitch[pitch.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    foot = f[(f["layer"] == "lines") & f["highway"].isin(["footway", "path", "cycleway", "pedestrian", "steps", "track", "bridleway"])]
    a = np.concatenate([np.asarray(to_scene_xy(d.geometry).values, dtype=object) for d in (play, pitch)])
    return on(a), on(np.asarray(to_scene_xy(foot.geometry).values, dtype=object))


def run() -> None:
    from .park_map import _parks_scene
    from .treetops import _on_water
    _read()
    p = gpd.read_parquet(POINTS)
    g = np.asarray(to_scene_xy(p.geometry).values, dtype=object)
    sp, union = _parks_scene()
    shapely.prepare(union)
    inside = shapely.intersects(union, g)
    on_deck = np.zeros(len(g), bool)
    on_deck[inside] = _on_water(shapely.get_x(g[inside]), shapely.get_y(g[inside]))   # a boardwalk's or a pier's: it would stand in the river
    inside &= ~on_deck
    # a square modelled from measurement has its own benches and lamps, and its statues are its model's (pipeline/squares.py)
    ours = np.zeros(len(g), bool)
    for q in squares.outlines().values():
        ours |= inside & shapely.intersects(q, g)
    inside &= ~ours
    n_all = p["kind"].value_counts()
    p, g = p[inside].reset_index(drop=True), g[inside]
    pv = paving()
    watch, ways = _watched(union)
    tagged = np.array([np.nan if (b := bearing(d)) is None else b for d in p["direction"]])
    faced = toward(g, pv.walks, config.PARK_FURNITURE["nudge_m"]["bench"])
    head = np.where(np.isfinite(tagged), tagged, np.where(np.isfinite(faced), faced, 0.0))
    x, y = shapely.get_x(g), shapely.get_y(g)
    kind, how = p["kind"].values, np.full(len(p), "kept", dtype=object)
    wrong: dict[str, dict[str, tuple[int, int]]] = {}
    for k in SEATED:
        m = np.flatnonzero(kind == k)
        was = np.column_stack([x[m], y[m]])
        xy, h, how[m] = park_seats.place(k, g[m], tagged[m], pv, watch, ways)
        before = park_seats.faults(k, was, head[m], tagged[m], np.full(len(m), "kept", dtype=object), pv, watch)
        after = park_seats.faults(k, xy, h, tagged[m], how[m], pv, watch)
        wrong[k] = {f: (int(before[f].sum()), int(after[f].sum())) for f in after}
        x[m], y[m], head[m] = xy[:, 0], xy[:, 1], h
        for f, bad in after.items():
            for j in np.flatnonzero(bad)[:5]:
                print(f"park furniture: a {k} {f}: {p['ref'].values[m[j]]}")
    moved = np.hypot(x - shapely.get_x(g), y - shapely.get_y(g))
    items = {k: [[round(float(x[i]), 2), round(float(y[i]), 2), round(float(head[i]), 3)] for i in np.flatnonzero((kind == k) & (how != "out"))] for k in FURNITURE}
    own = {n: squares.furniture(n) for n in squares.plans()}
    for f in own.values():
        for k, v in f.items():
            items[k] += v
    (SCENE / "park_furniture.json").write_text(json.dumps({
        "from": float(config.OSM_FEATURES_FROM), "items": items,
        "source": "OpenStreetMap (ODbL) points inside the City's park properties (pipeline/park_osm.py); forms by rule"}), encoding="utf-8")
    names = sp["official_name"].fillna("").values
    tree = shapely.STRtree(sp.geometry.values)
    i, j = tree.query(g, predicate="intersects")
    have = pd.Series(names[j]).groupby(pd.Series(p["kind"].values[i])).nunique()
    L = ["# Park furniture from OpenStreetMap", "", "Generated by `uv run pipeline park-furniture` (pipeline/park_osm.py) from the Geofabrik Pennsylvania extract. "
         f"{int(on_deck.sum()):,} in parks stand over water, on a boardwalk or a pier, and are left out. "
         f"{int(ours.sum()):,} stand in a square with a measured plan (data/manual/squares/), whose own benches and lamps are drawn instead: "
         + "; ".join(f"{squares.plans()[n]['name']}, " + " and ".join(f"{len(v)} {k}{'es' if k == 'bench' else 's'}" for k, v in f.items()) for n, f in own.items()) + ". The counts below are of the rest.", "",
         "| | in the scene's area | in City parks | parks with any | with a direction tag |", "|---|---|---|---|---|"]
    for k in FURNITURE:
        m = p["kind"].values == k
        L.append(f"| {k.replace('_', ' ')} | {int(n_all.get(k, 0)):,} | {int(m.sum()):,} | {int(have.get(k, 0)):,} of {len(set(names)):,} | {int(np.isfinite(tagged[m]).sum()):,} |")
    L += ["", "## Against the walks", "", "The rule is in pipeline/park_seats.py, and its distances are in `config.PARK_FURNITURE`.", "",
          "| | put at its walk's edge | moved, median and most | turned to a play area, court, or field | turned to an undrawn walk | kept by its tag | kept as it is | left out: nothing near it to face |", "|---|---|---|---|---|---|---|---|"]
    for k in SEATED:
        m, c = kind == k, lambda w: int(((kind == k) & (how == w)).sum())
        e = moved[m & (how == "edge")]
        L.append(f"| {k.replace('_', ' ')} | {c('edge'):,} | {np.median(e) if len(e) else 0:.1f} m, {e.max() if len(e) else 0:.1f} m | {c('watch'):,} | {c('way'):,} | {c('tag'):,} | {c('kept'):,} | {c('out'):,} |")
    L += ["", "Faults before the rule, and after it:", "", "| | " + " | ".join(next(iter(wrong.values()))) + " |", "|---|---|---|---|"]
    for k, w in wrong.items():
        L.append(f"| {k.replace('_', ' ')} | " + " | ".join(f"{b:,} → {a:,}" for b, a in w.values()) + " |")
    (REPORTS / "park_furniture.md").write_text("\n".join(L + [""]), encoding="utf-8")
    print(f"park furniture: {', '.join(f'{len(v):,} {k}' for k, v in items.items())}; reports/park_furniture.md")
