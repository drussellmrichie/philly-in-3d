"""Footbridges, stairs, and boardwalks: OpenStreetMap's footways, cycleways, paths, and steps on a bridge (DESIGN.md 7,
"Bridges and raised structures"; docs/design/bridges.md, "Footbridges").

    uv run pipeline footbridges     # data/scene/footbridges.*; reports/footbridges.md (after `pipeline terrain`)

The park paths and the street layers leave every bridged way out (pipeline/park_paths.py keep_line: a path draped on
the terrain would run down into its ravine), so the walks that cross a valley, an expressway, a railway, or the river's
edge are drawn here, on heights of their own: the South Street stairs and ramp down to the Schuylkill River Trail, the
Schuylkill Banks Boardwalk, the footbridges over I-76 and the Vine Street Expressway.

- Which ways: `highway` footway, cycleway, path, steps, bridleway, or pedestrian, with a `bridge` tag (any but no),
  that are not a street's sidewalk or crossing (`footway`, config.PARK_PATH_SKIP_FOOTWAY) and do not run along a
  drawn street (FOOTBRIDGE["along_street_m"] of a road line for half their length: a street bridge's sidewalk that OSM
  does not tag as one). Ways that touch are joined into one bridge (shapely line_merge).
- Heights: each bridge followed every FOOTBRIDGE["step_m"]. Where the City's 2025 LiDAR has deck points over it
  (tools/make_street_decks.py, its bridge-deck class), it takes the deck the survey measured, as a street's span does
  (pipeline/terrain.py street_deck), and an abutment past the last deck point is reached no more steeply than the
  rule's ramp; elsewhere, by rule (# heuristic): the deck stands FOOTBRIDGE["clear_m"] over the
  ground under it, reached from each end that no other bridged way meets within FOOTBRIDGE["join_m"] (an abutment) over
  FOOTBRIDGE["ramp_m"], and
  never under the straight line between its ends. So a stair to a bridge climbs from the ground, and a boardwalk over
  the water stands over it.
- A walk on a named river bridge (data/manual/bridges.geojson; within FOOTBRIDGE["on_bridge_m"] of its line for half the
  walk's length: the Ben Franklin's two walks) hangs on that bridge: it is marked `hung`, so
  the app stands no bents under it, and where the LiDAR did not measure it, it takes the height of the bridge's other,
  measured walk at the nearest point, or, with none, the height of the bridge's own deck.
- A walk that is the deck of a landmark bridge (a part of content/landmarks.csv's bridges with `deck_z` and
  `walk_width_m`, pipeline/bridges.py: the Manayunk Bridge; the walk within FOOTBRIDGE["on_deck_m"] of the part's line for
  half its length) lies on that deck: the deck's height at each of its points, all of it relief (`tgo` 0) as the bridge's own
  deck is, so the two meet at any exaggeration; the width between the bridge's railings; and `hung`, with no bents, since
  the bridge's own arches and piers carry it.
- Width: the `width` tag, else config.PARK_PATH_WIDTH_M by kind.
- Dates: OSM gives none, so each starts at the extract's data date less the scene's fade (FOOTBRIDGE["start_year"]):
  fully drawn by the data's year, absent before.
The app draws each as a deck slab with its walk on top and railings, in the raised lines' layers (scene/elevated.ts
footbridgeStructure); the slab is drawn always, the railings are illustrative detail (DESIGN.md 2 rule 8).
"""
from __future__ import annotations

import json

import geopandas as gpd
import numpy as np
import shapely

from . import config
from .binio import read_layer, scene_to_lonlat, write_layer
from .geom import to_scene_xy
from .paths import MANUAL, RAW, REPORTS, SCENE

FEATURES = RAW / "osm_park_features.parquet"
KINDS = ("footway", "cycleway", "path", "steps", "bridleway", "pedestrian")


def _v(x) -> str:
    return "" if x is None or (isinstance(x, float) and np.isnan(x)) else str(x).lower()


def select(f: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The bridged walks: their kind, bridge tag, width (m), and line in scene metres."""
    lines = f[f.geometry.geom_type.isin(["LineString", "MultiLineString"]) & f.highway.isin(KINDS)]
    keep = [(_v(b) not in ("", "no")) and (_v(fw) not in config.PARK_PATH_SKIP_FOOTWAY)
            for b, fw in zip(lines["bridge"], lines["footway"])]
    out = lines[keep].copy()
    w = np.array([float(x) if _v(x).replace(".", "", 1).isdigit() else np.nan for x in out["width"]])
    out["w"] = np.where(np.isfinite(w) & (w > 0.5) & (w < 15), w,
                        [config.PARK_PATH_WIDTH_M.get(h, 2.5) for h in out.highway])
    out["geometry"] = to_scene_xy(out.geometry.set_crs(config.CRS_OUT, allow_override=True)).values
    return out


def along_streets(lines: gpd.GeoDataFrame) -> np.ndarray:
    """Which ways run along a drawn street (the roads layer): a street bridge's sidewalks."""
    _, ra = read_layer(SCENE, "roads")
    si, pos = ra["startIndices"], ra["positions"].reshape(-1, 2)
    roads = [shapely.LineString(pos[si[i]:si[i + 1]]) for i in range(len(si) - 1) if si[i + 1] - si[i] >= 2]
    tree = shapely.STRtree(roads)
    out = np.zeros(len(lines), bool)
    for k, g in enumerate(lines.geometry.values):
        near = tree.query(g, predicate="dwithin", distance=config.FOOTBRIDGE["along_street_m"])
        if len(near):
            band = shapely.union_all([roads[j].buffer(config.FOOTBRIDGE["along_street_m"]) for j in near])
            out[k] = g.intersection(band).length >= 0.5 * g.length
    return out


def on_river_bridge(lines: list, bridges: dict[str, shapely.Geometry]) -> list[str]:
    """The named river bridge each line runs along, or "" for none."""
    bands = {n: g.buffer(config.FOOTBRIDGE["on_bridge_m"]) for n, g in bridges.items()}
    return [next((n for n, b in bands.items() if g.intersection(b).length >= 0.5 * g.length), "") for g in lines]


def nearest_height(xy: np.ndarray, at: np.ndarray, z: np.ndarray) -> np.ndarray:
    """The height, at each point of `xy`, of the nearest of the points `at`."""
    from scipy.spatial import cKDTree
    return np.asarray(z, float)[cKDTree(at).query(xy)[1]]


def landmark_decks() -> list[dict]:
    """The landmark bridges that carry a walk on a deck of their own: id, the deck's line (scene metres), its height at
    each vertex, and the walk's width."""
    from . import landmarks
    out = []
    for r in landmarks.load_rows():
        p = landmarks.footprint_path(r)
        if p is None or not p.exists():
            continue
        for part in landmarks.read_parts(p):
            if part.get("deck_z") and part.get("walk_width_m") and part.get("status") != "needs_check":
                line = to_scene_xy(gpd.GeoSeries([part["geometry"]], crs=config.CRS_OUT)).iloc[0]
                out.append({"id": r["id"], "line": line, "z": np.asarray(part["deck_z"], float), "width": float(part["walk_width_m"])})
    return out


def deck_under(walk, decks: list[dict]) -> dict | None:
    """The landmark bridge's deck a walk lies on, or None."""
    for d in decks:
        if walk.intersection(d["line"].buffer(config.FOOTBRIDGE["on_deck_m"])).length >= 0.5 * walk.length:
            return d
    return None


def on_deck(xy: np.ndarray, deck: dict) -> np.ndarray:
    """The deck's height at the station of each point of `xy` along it."""
    v = shapely.points(np.asarray(deck["line"].coords)[:, :2])
    return np.interp(shapely.line_locate_point(deck["line"], shapely.points(xy)), shapely.line_locate_point(deck["line"], v), deck["z"])


def river_bridges() -> dict[str, shapely.Geometry]:
    b = gpd.read_file(MANUAL / "bridges.geojson").to_crs(config.CRS_OUT)
    return {n: shapely.union_all(list(to_scene_xy(g.geometry).values)) for n, g in b.groupby("bridge")}


def heights(xs: np.ndarray, ys: np.ndarray, ss: np.ndarray, free: tuple[bool, bool], h: np.ndarray,
            dk: np.ndarray | None) -> tuple[np.ndarray, np.ndarray, bool]:
    """A bridge's deck height at each sample, its carrier (the line it would follow with no structure), and whether
    the LiDAR measured it."""
    from .terrain import deck_clean
    L = ss[-1]
    clear, ramp = config.FOOTBRIDGE["clear_m"], config.FOOTBRIDGE["ramp_m"]
    d0 = ss if free[0] else np.full(len(ss), np.inf)
    d1 = (L - ss) if free[1] else np.full(len(ss), np.inf)
    taper = np.minimum(1.0, np.minimum(d0, d1) / ramp)
    chord = h[0] + (h[-1] - h[0]) * ss / max(L, 1e-9)
    car = np.maximum(chord, h)
    z = np.maximum(car, h + clear * taper)
    if dk is not None:
        dk = deck_clean(dk)
        ok = np.isfinite(dk)
        if ok.sum() >= max(2, config.FOOTBRIDGE["deck_share"] * len(ss)):
            f = np.nonzero(ok)[0]
            # a free end (an abutment) past the last deck point is reached no more steeply than the rule's ramp
            g = clear / ramp
            za = dk[f[0]] if f[0] == 0 or not free[0] else max(h[0], dk[f[0]] - g * ss[f[0]])
            zb = dk[f[-1]] if f[-1] == len(ss) - 1 or not free[1] else max(h[-1], dk[f[-1]] - g * (L - ss[f[-1]]))
            z = np.maximum(np.interp(ss, np.r_[0.0, ss[f], L], np.r_[za, dk[f], zb]), h)
            return z, np.minimum(car, z), True
    return z, car, False


def run() -> None:
    from .terrain import OUT, _sample, ground_bilinear
    f = gpd.read_parquet(FEATURES)
    walks = select(f)
    along = along_streets(walks)
    walks = walks[~along]
    merged = list(shapely.get_parts(shapely.line_merge(shapely.union_all(list(walks.geometry.values)))))
    merged = [g for g in merged if g.length >= config.FOOTBRIDGE["min_len_m"]]
    m = json.loads((OUT / "ground5.json").read_text())
    today = np.load(OUT / "terrain_dated.npz")["today"]
    deck_tree = deck_z = None
    dpath = OUT / "street_decks.npz"
    if dpath.exists():
        from scipy.spatial import cKDTree
        dd = np.load(dpath)
        deck_tree, deck_z = cKDTree(np.c_[dd["x"], dd["y"]]), dd["z"].astype(np.float64)
    ends = shapely.points(np.array([c for g in merged for c in (g.coords[0], g.coords[-1])]))
    etree = shapely.STRtree(merged)
    wtree = shapely.STRtree(walks.geometry.values)
    pos, si, zz, oo, width, kinds, rows, ground = [], [0], [], [], [], [], [], []
    measured = 0
    for k, g in enumerate(merged):
        p = np.asarray(g.coords)[:, :2]
        xs, ys, ss = _sample(p, config.FOOTBRIDGE["step_m"])
        h = ground_bilinear(today, m, xs, ys)
        # an end that another bridged way meets is no abutment (a stair's top on its bridge; the boardwalk's pieces,
        # joined by short ways OSM tags no bridge)
        free = tuple(not any(j != k for j in etree.query(ends[2 * k + e], predicate="dwithin",
                                                           distance=config.FOOTBRIDGE["join_m"]))
                     for e in (0, 1))
        dk = None
        if deck_tree is not None:
            dk = np.full(len(xs), np.nan)
            for v, near in enumerate(deck_tree.query_ball_point(np.c_[xs, ys], config.TERRAIN_DECK_RADIUS_M)):
                if near:
                    q = deck_z[near]
                    dk[v] = float(np.median(q[q >= q.max() - 1.0]))
        z, car, meas = heights(xs, ys, ss, free, h, dk)
        measured += meas
        own = walks.iloc[wtree.query(g, predicate="dwithin", distance=0.5)]
        w = float(own.w.max()) if len(own) else 2.5
        kind = "steps" if len(own) and (own.highway == "steps").all() else str(own.highway.mode().iat[0]) if len(own) else "footway"
        ground.append(h)
        pos.append(np.c_[xs, ys]); zz.append(z); oo.append(z - car); si.append(si[-1] + len(xs))
        width.append(w); kinds.append(kind)
        lo, la = scene_to_lonlat(xs[[len(xs) // 2]], ys[[len(xs) // 2]])
        name = next((n for n in own["name"] if _v(n)), "") if len(own) else ""
        rows.append((name, kind, float(ss[-1]), float((z - h).max()), meas, float(la[0]), float(lo[0])))
    # the walks a river bridge carries (module docstring)
    on = on_river_bridge(merged, river_bridges())
    for k in [k for k, b in enumerate(on) if b and not rows[k][4]]:
        twins = [j for j, b in enumerate(on) if b == on[k] and rows[j][4]]
        if twins:
            at, z = np.concatenate([pos[j] for j in twins]), np.concatenate([zz[j] for j in twins])
        else:
            _, ba = read_layer(SCENE, "bridges")
            if "tgz" not in ba:
                continue
            at, z = ba["positions"].reshape(-1, 2), ba["tgz"]
        carrier, new, r = zz[k] - oo[k], nearest_height(pos[k], at, z), rows[k]
        rows[k] = (*r[:3], float((new - ground[k]).max()), *r[4:])
        zz[k], oo[k] = new, new - np.minimum(carrier, new)
    # the walks a landmark bridge's own deck carries
    decks, carried = landmark_decks(), 0
    for k, g in enumerate(merged):
        d = deck_under(g, decks)
        if d is None:
            continue
        z = on_deck(pos[k], d)
        zz[k], oo[k], width[k], on[k] = z, np.zeros(len(z)), d["width"], d["id"]
        rows[k] = (*rows[k][:3], float((z - ground[k]).max()), d["id"], *rows[k][5:])
        carried += 1
    n = len(si) - 1
    start = np.full(n, config.FOOTBRIDGE["start_year"], np.float32)
    write_layer(SCENE, "footbridges", n, {
        "positions": (np.concatenate(pos).astype(np.float32).ravel(), 2),
        "startIndices": (np.array(si, np.uint32), 1),
        "tgz": (np.concatenate(zz).astype(np.float32), 1), "tgo": (np.concatenate(oo).astype(np.float32), 1),
        "width": (np.array(width, np.float32), 1), "start": (start, 1), "end": (np.full(n, config.FOREVER, np.float32), 1),
        "steps": (np.array([k == "steps" for k in kinds], np.uint8), 1),
        "hung": (np.array([bool(b) for b in on], np.uint8), 1),
    }, meta={"source": "OpenStreetMap (c) OpenStreetMap contributors, ODbL: footways, cycleways, paths, and steps "
                       "on a bridge; heights from the City of Philadelphia LiDAR 2025 deck points where fetched, else "
                       "by rule (pipeline/footbridges.py)",
             "note": "tgz: absolute metres per vertex; tgo: the part a structure adds over its carrier"})
    L = ["# Footbridges, stairs, and boardwalks", "",
         "Generated by `uv run pipeline footbridges` (pipeline/footbridges.py). Do not edit by hand.", "",
         f"{len(walks)} bridged ways from OpenStreetMap ({int(along.sum())} more run along a drawn street and are left "
         f"to it), joined into {n} bridges; {measured} take the deck the City's 2025 LiDAR measured, the rest the "
         f"rule ({config.FOOTBRIDGE['clear_m']:g} m over the ground, reached over {config.FOOTBRIDGE['ramp_m']:g} m "
         "from each abutment). " f"{sum(map(bool, on)) - carried} hang on a named river bridge, and {carried} "
         f"{'is' if carried == 1 else 'are'} the deck of a landmark bridge.", "",
         "The named ones, and every one standing over 6 m:", "",
         "| name | kind | length (m) | highest over the ground (m) | measured deck | lat, lon |", "|---|---|---|---|---|---|"]
    for name, kind, length, top, meas, la, lo in sorted(rows, key=lambda r: (-r[3])):
        if name or top > 6:
            L.append(f"| {name or '(unnamed)'} | {kind} | {length:.0f} | {top:.1f} | {meas if isinstance(meas, str) else 'yes' if meas else 'no'} | "
                     f"{la:.5f}, {lo:.5f} |")
    (REPORTS / "footbridges.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"footbridges: {n} bridges from {len(walks)} ways, {measured} on measured decks")
