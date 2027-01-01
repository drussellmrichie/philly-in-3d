"""`pipeline osm-features`: three things OpenStreetMap records that the scene drew nothing of (docs/osm_features.md).

- **Street trolley track** (`railway=tram`): the rails SEPTA's surface trolleys run on, where they lie in a street.
  `tram_pieces` finds them; pipeline/markings.py draws them as rails in its layer (style RAILS) and
  keeps its lane lines by rule out of the track's swept path. Recorded: drawn with illustrative detail off.
- **Cemeteries** (`landuse=cemetery`, `amenity=grave_yard`): their grave fields, with headstones in rows drawn by rule
  (app/src/scene/look/cemetery.ts), and their drives. Illustrative (DESIGN.md 2 rule 8): the layer goes with the
  switch. Writes data/scene/cemeteries.*.
- **Subway and El entrances** (`railway=subway_entrance`): a stair opening with its guard at each, or for an El
  station a stair's first flight, drawn by rule at OSM's point. Illustrative. Writes data/scene/entrances.*, whose first
  runs are the City's small islands in the streets (pipeline/islands.py), which are not illustrative.

Dates: each feature starts at its data's date, the year of the OSM extract
(`config.OSM_FEATURES_FROM`), with confidence 0, and nothing starts before its street or ends after it. No earlier
date is researched, so they are absent from earlier years.

Inputs: data/raw/osm_trams.parquet, osm_cemeteries.parquet, osm_entrances.parquet (`pipeline fetch --only
osm_features`), osm_park_features.parquet (cemetery drives), city_limits.geojson, today's elevated lines
(data/manual/rail_elevated.geojson, which entrances are an El's), the LiDAR tree grid
(data/raw/trees_city2025, through pipeline/park_map.py), the City's footprints, and data/scene/roads.*.
Writes data/scene/cemeteries.*, entrances.*, and reports/osm_features.md.
"""
from __future__ import annotations

import math
from collections import Counter

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import yaml
from shapely.geometry import LineString, MultiPolygon, Point, Polygon

from . import config, islands
from .binio import read_layer, scene_to_lonlat, write_layer
from .geom import to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, RAW, REPORTS, SCENE

T = config.TRAM_TRACK
C = config.CEMETERY
E = config.SUBWAY_ENTRANCE
FOREVER = float(config.FOREVER)
FROM = float(config.OSM_FEATURES_FROM)


def _city() -> shapely.Geometry:
    return shapely.union_all(to_scene_xy(gpd.read_file(RAW / "city_limits.geojson").geometry).values)


# --------------------------------------------------------------------------------------------------------------------
# Trolley track
# --------------------------------------------------------------------------------------------------------------------

def street_pieces(line: LineString, seg_tree: shapely.STRtree, segs: np.ndarray, near_m: float,
                  step_m: float = 2.0) -> list[tuple[LineString, int]]:
    """The parts of a track that run in a street: vertices every step_m, each given the nearest segment within near_m
    (none farther), cut where that changes. Returns (piece, segment index) pairs; a piece shares its end vertex with
    the next, so the rails do not break at a segment's end."""
    n = max(2, int(math.ceil(line.length / step_m)) + 1)
    pts = [line.interpolate(d) for d in np.linspace(0, line.length, n)]
    owner = []
    for p in pts:
        j = seg_tree.query_nearest(p, max_distance=near_m)
        owner.append(int(j[0]) if len(j) else -1)
    out, cur, k0 = [], owner[0], 0
    for k in range(1, n + 1):
        if k == n or owner[k] != cur:
            if cur >= 0:
                kk = min(k + 1, n) if k < n and owner[k] >= 0 else k
                c = [(p.x, p.y) for p in pts[k0:kk]]
                if len(c) >= 2:
                    out.append((LineString(c), cur))
            if k < n:
                cur, k0 = owner[k], k
    return out


def tram_pieces(keep: gpd.GeoDataFrame, start: np.ndarray, gone: np.ndarray, classes=None) -> list[dict]:
    """Today's street-running trolley track: each piece's line (scene metres), its street segment (an index into
    `keep`), start (the extract's year, or its street's if later), end (its street's), confidence 0, and gauge. A track
    in a tunnel or a depot (`service` yard) is left out; so is a piece farther than TRAM_TRACK street_m from every
    drawn street."""
    t = gpd.read_parquet(RAW / "osm_trams.parquet")
    t = t[t.tunnel.isna() & t.service.fillna("").isin(T["services"])].reset_index(drop=True)
    ts = to_scene_xy(t.geometry).values
    ok = np.isfinite(start) & np.array([g is not None and g.length > 0 for g in keep.geometry.values])
    if classes is not None:
        ok &= np.isin(keep["class"].values, classes)
    idx = np.flatnonzero(ok)
    tree = shapely.STRtree(keep.geometry.values[idx])
    out = []
    for g, gauge in zip(ts, t.gauge.values):
        if g is None or g.geom_type != "LineString":
            continue
        gm = float(gauge) / 1000 if isinstance(gauge, str) and gauge.isdigit() else T["gauge_m"]
        for piece, j in street_pieces(g, tree, idx, T["street_m"]):
            if piece.length < T["min_piece_m"]:
                continue
            i = int(idx[j])
            out.append({"geom": piece, "seg": i, "start": max(FROM, float(start[i])), "end": float(gone[i]),
                        "conf": 0, "gauge": gm})
    return out


def envelope(pieces: list[dict]) -> shapely.Geometry:
    """The swept path of the trolleys on the track pieces: TRAM_TRACK envelope_m each side of each track."""
    if not pieces:
        return Polygon()
    return shapely.union_all([p["geom"].buffer(T["envelope_m"], cap_style="flat") for p in pieces])


# --------------------------------------------------------------------------------------------------------------------
# Cemeteries
# --------------------------------------------------------------------------------------------------------------------

def cemetery_areas(city: shapely.Geometry) -> gpd.GeoDataFrame:
    """OSM's cemeteries in scene metres, inside the city, without an area that lies mostly inside a larger one (a
    graveyard mapped twice, or inside its cemetery)."""
    c = gpd.read_parquet(RAW / "osm_cemeteries.parquet")
    geo = [shapely.make_valid(g).buffer(0) for g in to_scene_xy(c.geometry).values]
    geo = [shapely.intersection(g, city) for g in geo]
    c = gpd.GeoDataFrame(c.drop(columns="geometry"), geometry=geo)
    c = c[~c.geometry.is_empty & (c.geometry.area > 20)].copy()
    c["area"] = c.geometry.area
    c = c.sort_values("area", ascending=False).reset_index(drop=True)
    keep = []
    for i, g in enumerate(c.geometry.values):
        if any(shapely.intersection(g, c.geometry.values[k]).area > 0.8 * g.area for k in keep):
            continue
        keep.append(i)
    return c.iloc[keep].reset_index(drop=True)


def row_angle(poly) -> float:
    """The direction the grave rows run (# heuristic): along the longer side of the area's minimum rotated
    rectangle, so rows follow the plot's own grid, which in Philadelphia is mostly the street grid's."""
    r = shapely.minimum_rotated_rectangle(poly)
    c = np.asarray(r.exterior.coords)[:4]
    e = [c[1] - c[0], c[2] - c[1]]
    v = e[0] if np.hypot(*e[0]) >= np.hypot(*e[1]) else e[1]
    return float(math.atan2(v[1], v[0]))


def measured_rows() -> dict[str, tuple[float, float, int]]:
    """Each burial ground's row direction read off the City's aerial photo: ref -> (degrees, how clear, windows)."""
    r = pd.read_csv(MANUAL / "cemetery_rows.csv").dropna(subset=["row_deg"])
    return {a: (float(b), float(c), int(n)) for a, b, c, n in zip(r.ref, r.row_deg, r.clear, r.windows)}


def rows_of(poly, seen: tuple[float, float, int] | None) -> tuple[float, str]:
    """The rows' direction in [0, pi) and what it rests on: `measured` where the photo settles it, else `rule` (row_angle)."""
    rule = row_angle(poly) % math.pi
    if seen:
        deg, clear, n = seen
        off = abs((deg - math.degrees(rule) + 45) % 90 - 45)          # from the nearer of the lot's two directions
        if (clear >= C["row_clear"] and n >= C["row_windows"]) or (off <= C["row_near_deg"] and clear >= C["row_clear_near"] and n >= C["row_windows_near"]):
            return math.radians(deg) % math.pi, "measured"
    return rule, "rule"


def hand_grounds() -> dict:
    """data/manual/cemeteries.yaml, its lines and areas in scene metres."""
    out = yaml.safe_load((MANUAL / "cemeteries.yaml").read_text(encoding="utf-8")) or {}
    xy = lambda g: to_scene_xy(gpd.GeoSeries([g], crs=config.CRS_OUT)).values[0]   # noqa: E731
    for h in out.values():
        h["wall"] = [{"kind": w["kind"], "coping": w["coping"], "h": w["height_m"], "t": w["thick_m"], "from": FROM,
                      "line": np.round(np.asarray(xy(LineString(w["line"])).coords), 2).tolist()} for w in h.get("walls", [])]
        h["lawn"] = xy(Polygon(h["no_graves"])) if h.get("no_graves") else Polygon()
        h["walk"] = shapely.union_all([xy(LineString(w["line"])).buffer(w["width_m"] / 2, cap_style="flat") for w in h.get("walks", [])]) if h.get("walks") else Polygon()
    return out


# what a triangle of the layer is (look/cemetery.ts): the grave field, the drives and walks, and lawn with no graves. The
# field and the lawn under single trees are apart, as far off the trees' own green shows there and not the lawn's
FIELD, DRIVE, FIELD_SHADED, LAWN, LAWN_SHADED = range(5)


def ground_parts(poly, trees, woods, drive, solid, water, lawn) -> list[tuple[shapely.Geometry, int]]:
    """A burial ground cut into its kinds, without gaps or overlaps: woods and water take nothing, and no grave stands on
    or against a drive, a walk, or a building, or on `lawn`."""
    drive = shapely.intersection(drive, poly)
    off = shapely.union_all([drive.buffer(C["clear_m"]), solid.buffer(C["clear_building_m"], join_style="mitre"), lawn, poly.boundary.buffer(C["clear_edge_m"])])
    lines = shapely.union_all([g.boundary for g in (poly, trees, woods, drive, off, water) if not g.is_empty], grid_size=0.01)
    faces = [f for f in shapely.get_parts(shapely.polygonize([lines])) if f.area > 1e-3]
    at = np.array([f.representative_point() for f in faces])
    inside = lambda g: shapely.contains(g, at) if not g.is_empty else np.zeros(len(at), bool)   # noqa: E731
    for g in (poly, trees, woods, drive, off, water):
        shapely.prepare(g)
    t, d, o = inside(trees), inside(drive), inside(off)
    kind = np.where(d, DRIVE, np.where(o, np.where(t, LAWN_SHADED, LAWN), np.where(t, FIELD_SHADED, FIELD)))
    kind = np.where(inside(poly) & ~((inside(woods) | inside(water)) & ~d), kind, -1)
    ks = [k for k in np.unique(kind)]
    whole = [shapely.union_all([f for f, q in zip(faces, kind) if q == k]) for k in ks]
    whole = shapely.coverage_simplify(np.array(whole, dtype=object), C["simplify_m"])
    out = []
    for g, k in zip(whole, ks):
        if k < 0:
            continue
        ps = [p for p in shapely.get_parts(shapely.make_valid(g)) if isinstance(p, Polygon) and p.area > 0.5]
        if ps:
            out.append((MultiPolygon(ps), int(k)))
    return out


def tree_mask(poly, cell: float, even: bool = False, wood_m: float = 0.0) -> shapely.Geometry:
    """The cells of `poly` the LiDAR tree grid calls tree (pipeline/park_map.py's reading of it), as polygons. `even` takes
    each cell as most of the 5 by 5 round it are, which smooths the stairs away; `wood_m` keeps only what a disc of that
    radius fits in."""
    from pyproj import Transformer
    from rasterio.features import shapes
    from rasterio.transform import from_origin
    from scipy.ndimage import distance_transform_edt, uniform_filter

    from .park_map import _sample_lidar
    x0, y0, x1, y1 = poly.bounds
    nx, ny = int(math.ceil((x1 - x0) / cell)), int(math.ceil((y1 - y0) / cell))
    xs = x0 + (np.arange(nx) + 0.5) * cell
    ys = y1 - (np.arange(ny) + 0.5) * cell
    X, Y = np.meshgrid(xs, ys)
    lon, lat = scene_to_lonlat(X.ravel(), Y.ravel())
    fx, fy = Transformer.from_crs(config.CRS_OUT, config.CRS_WORK, always_xy=True).transform(lon, lat)
    tree, have = _sample_lidar(np.asarray(fx).reshape(X.shape), np.asarray(fy).reshape(X.shape))
    m = tree & have
    if even:
        m = uniform_filter(m.astype("float32"), 5) > 0.5
    if wood_m:
        core = distance_transform_edt(np.pad(m, 1))[1:-1, 1:-1] > wood_m / cell
        m &= distance_transform_edt(~core) <= wood_m / cell if core.any() else core
    m = m.astype("uint8")
    if not m.any():
        return Polygon()
    tr = from_origin(x0, y1, cell, cell)
    return shapely.union_all([shapely.geometry.shape(s) for s, v in shapes(m, mask=m > 0, transform=tr) if v == 1])


def drives(polys: list) -> list[shapely.Geometry]:
    """OSM's drives and walks inside each cemetery, buffered to their width (OSM `width` in metres, else by kind)."""
    f = gpd.read_parquet(RAW / "osm_park_features.parquet")
    f = f[(f.layer == "lines") & f.highway.isin(C["drive_kinds"]) & f.tunnel.isna()].reset_index(drop=True)
    fs = to_scene_xy(f.geometry).values
    tree = shapely.STRtree(fs)
    out = []
    for poly in polys:
        bufs = []
        for j in tree.query(poly, predicate="intersects"):
            hw = f.highway.values[j]
            w = C["drive_m"].get(hw, C["walk_m"])
            try:
                wt = float(str(f.width.values[j]).replace("m", "").strip())
                if 0.8 <= wt <= 8:
                    w = wt
            except ValueError:
                pass
            bufs.append(fs[j].buffer(w / 2, cap_style="flat"))
        out.append(shapely.intersection(shapely.union_all(bufs), poly) if bufs else Polygon())
    return out


def build_cemeteries(city) -> tuple[dict, list[dict]]:
    c = cemetery_areas(city)
    dr = drives(list(c.geometry.values))
    seen, hand = measured_rows(), hand_grounds()
    fp = to_scene_xy(gpd.read_parquet(RAW / config.FOOTPRINTS_FILE, columns=["geometry"]).geometry).values
    fp_tree = shapely.STRtree(fp)
    w = gpd.read_parquet(RAW / "osm_park_features.parquet", columns=["layer", "natural", "water", "geometry"])
    w = to_scene_xy(w[(w.layer == "multipolygons") & ((w.natural == "water") | w.water.notna())].geometry).values
    parts, rows = [], []          # (geometry, kind, start, conf, angle, share of places with a stone)
    for k, (ref, name, poly) in enumerate(zip(c.ref.values, c.name.values, c.geometry.values)):
        h = hand.get(ref, {})
        ang, basis = (math.radians(h["row_deg"]) % math.pi, "by hand") if "row_deg" in h else rows_of(poly, seen.get(ref))
        trees, woods = (tree_mask(poly, C["cell_m"], True, q).simplify(C["shade_m"]) for q in (0.0, C["woods_m"]))
        solid = shapely.union_all(fp[fp_tree.query(poly, predicate="intersects")])
        wet = shapely.union_all([shapely.make_valid(g) for g in w if g.intersects(poly)])
        got = ground_parts(poly, trees, woods, shapely.union(dr[k], h.get("walk", Polygon())), solid, wet, h.get("lawn", Polygon()))
        keep = h.get("keep", C["keep_small"] if poly.area < C["small_ha"] * 1e4 else C["keep"])
        parts += [(g, kind, FROM, 0, ang, keep) for g, kind in got]
        ha = {kind: g.area / 1e4 for g, kind in got}
        rows.append({"name": name if isinstance(name, str) else h.get("name", "(unnamed)"), "ha": poly.area / 1e4, "field_ha": ha.get(FIELD, 0) + ha.get(FIELD_SHADED, 0),
                     "shaded_ha": ha.get(FIELD_SHADED, 0), "tree_ha": shapely.intersection(trees, poly).area / 1e4, "rows": f"{math.degrees(ang):.0f}, {basis}"})
    pos, starts, kind, st, cf, an, sh = [], [0], [], [], [], [], []
    for g, kd, y, conf, ang, keep in parts:
        p, t = triangulate(np.array([g], dtype=object))
        if len(t) == 0:
            continue
        q, qs = tris_as_polygons(p, t)
        n = len(qs) - 1
        pos.append(q); starts.extend((qs[1:] + starts[-1]).tolist())
        kind += [kd] * n; st += [y] * n; cf += [conf] * n; an += [ang] * n; sh += [round(keep * 100)] * n
    count = len(starts) - 1
    arrays = {"positions": (np.concatenate(pos).astype("float32"), 2), "startIndices": (np.array(starts, "uint32"), 1),
              "kind": (np.array(kind, "uint8"), 1), "start": (np.array(st, "float32"), 1),
              "end": (np.full(count, FOREVER, "float32"), 1), "conf": (np.array(cf, "uint8"), 1),
              "angle": (np.array(an, "float32"), 1), "share": (np.array(sh, "uint8"), 1)}
    return {"count": count, "arrays": arrays}, rows


# --------------------------------------------------------------------------------------------------------------------
# Subway and El entrances
# --------------------------------------------------------------------------------------------------------------------

def el_lines() -> shapely.Geometry:
    """Today's elevated lines (SUBWAY_ENTRANCE el_lines, from data/manual/rail_elevated.geojson), scene metres."""
    g = gpd.read_file(MANUAL / "rail_elevated.geojson")
    g = g[g["id"].isin(E["el_lines"])]
    return shapely.union_all(to_scene_xy(g.geometry).values)


def stair_parts(p: np.ndarray, ang: float, elevated: bool, flip: bool) -> list[tuple[Polygon, float, int]]:
    """The drawn parts of one entrance at point p, its long side at angle `ang`: for a subway, the opening (flat,
    kind 0) and its guard on three sides (kind 1, SUBWAY_ENTRANCE rail_h_m high), open at the end the stair starts;
    for an El, three steps of a stair's first flight rising toward the far end (kind 2)."""
    L, W, h, th = E["stair_l_m"], E["stair_w_m"], E["rail_h_m"], E["rail_t_m"]
    u = np.array([math.cos(ang), math.sin(ang)]) * (-1 if flip else 1)
    v = np.array([-u[1], u[0]])

    def rect(a0, a1, b0, b1):
        return Polygon([p + u * a0 + v * b0, p + u * a1 + v * b0, p + u * a1 + v * b1, p + u * a0 + v * b1])
    if elevated:
        return [(rect(-L / 2 + k * L / 3, L / 2, -W / 2, W / 2), 1.2 * (k + 1), 2) for k in range(3)]
    return [(rect(-L / 2, L / 2, -W / 2, W / 2), 0.0, 0),
            (rect(-L / 2, L / 2, W / 2, W / 2 + th), h, 1), (rect(-L / 2, L / 2, -W / 2 - th, -W / 2), h, 1),
            (rect(L / 2, L / 2 + th, -W / 2 - th, W / 2 + th), h, 1)]


def street_strips() -> np.ndarray:
    """The roadways as drawn (data/scene/roads.*): each path as wide as its layer draws it, scene metres."""
    man, a = read_layer(SCENE, "roads")
    p, si = a["positions"].reshape(-1, 2).astype("float64"), a["startIndices"].astype(int)
    lines = shapely.linestrings(p, indices=np.repeat(np.arange(man["count"]), np.diff(si)))
    return shapely.buffer(lines, a["width"] / 2.0, cap_style="flat")


def clear_place(p: np.ndarray, ang: float, solid: list, roads: list) -> tuple[np.ndarray, float] | None:
    """The nearest place to p, within SUBWAY_ENTRANCE clear_m, where a stair and its guard, its long side at `ang`, stand
    clear of every building and stair (`solid`) and of the roadways (`roads`, by curb_gap_m), and how far that is. None
    where there is none."""
    L, W = E["stair_l_m"] / 2 + E["rail_t_m"], E["stair_w_m"] / 2 + E["rail_t_m"]
    u, v = np.array([math.cos(ang), math.sin(ang)]), np.array([-math.sin(ang), math.cos(ang)])
    k = np.arange(-E["clear_m"], E["clear_m"] + 1e-6, 0.25)
    A, B = (g.ravel() for g in np.meshgrid(k, k))
    d = np.hypot(A, B)
    order = np.argsort(d, kind="stable")
    order = order[d[order] <= E["clear_m"]]
    c = p + A[order, None] * u + B[order, None] * v
    corners = np.stack([c + a * L * u + b * W * v for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1))], axis=1)
    box = shapely.polygons(corners)
    ok = np.ones(len(box), bool)
    if len(solid):
        g = shapely.union_all(solid); shapely.prepare(g)
        ok &= ~shapely.intersects(g, box)
    if len(roads):
        g = shapely.union_all(roads); shapely.prepare(g)
        ok &= ~shapely.dwithin(g, box, E["curb_gap_m"])
    i = int(ok.argmax())
    return (c[i], float(d[order[i]])) if ok[i] else None


def build_entrances(keep, width, start, gone) -> tuple[dict, list[dict]]:
    e = gpd.read_parquet(RAW / "osm_entrances.parquet")
    exy = to_scene_xy(e.geometry).values
    el = el_lines()
    fp = gpd.read_parquet(RAW / config.FOOTPRINTS_FILE, columns=["geometry"])
    fpx = to_scene_xy(fp.geometry).values
    fp_tree = shapely.STRtree(fpx)
    strips = street_strips()
    strip_tree = shapely.STRtree(strips)
    placed: list = []          # the stairs already placed, which the next ones keep off
    names = e["name"].fillna("").astype(str).values if "name" in e else np.full(len(e), "")
    ok = np.isfinite(width)
    seg_idx = np.flatnonzero(ok)
    seg_tree = shapely.STRtree(keep.geometry.values[seg_idx])
    # the City's islands in the streets first: recorded, so the page draws them with illustrative detail off too
    parts, rows, stats, moved = islands.parts(), [], Counter(), []
    stats["islands"] = len(parts)
    for k in np.flatnonzero(e.what.values == "entrance"):
        pt = exy[k]
        stats["osm"] += 1
        if len(fp_tree.query(pt, predicate="within")):
            stats["inside_building"] += 1; continue
        if "elevator" in names[k].lower():
            stats["elevator"] += 1; continue
        y, conf = FROM, 0
        elevated = bool(el.distance(pt) <= E["el_m"])
        s = seg_tree.query_nearest(pt, max_distance=E["street_m"])
        ang, y0, end = math.pi / 2, y, FOREVER
        if len(s):
            i = int(seg_idx[int(s[0])])
            g = keep.geometry.values[i]
            d = g.project(pt)
            a, b = g.interpolate(max(0, d - 2)), g.interpolate(min(g.length, d + 2))
            ang = math.atan2(b.y - a.y, b.x - a.x)
            y0, end = max(y, float(start[i])), float(gone[i])
        # OSM's point is where people go in, not the middle of a stair: the stair drawn round it is moved to the nearest place
        # clear of the buildings, the roadways, and the stairs beside it (an elevated station's steps may stand under it)
        if not elevated:
            reach = pt.buffer(E["clear_m"] + E["stair_l_m"])
            at = clear_place(np.array([pt.x, pt.y]), ang, [*fpx[fp_tree.query(reach, predicate="intersects")], *(g for g in placed if g.intersects(reach))],
                             list(strips[strip_tree.query(reach, predicate="intersects")]))
            if at is None:
                stats["no_room"] += 1; continue
            stats["moved_clear"] += at[1] > 0
            moved.append(at[1])
            pt = Point(at[0])
        flip = (int(e.osm_id.values[k]) * 2654435761 % 2**32) % 2 == 1   # which end the stair starts (by hash)
        own = stair_parts(np.array([pt.x, pt.y]), ang, elevated, flip)
        parts += [(poly, h, kind, y0, end, conf) for poly, h, kind in own]
        placed.append(shapely.union_all([poly for poly, *_ in own]))
        stats["drawn"] += 1
        rows.append({"start": y0, "elevated": elevated})
    pos, starts = [], [0]
    for poly, *_ in parts:
        c = np.asarray(shapely.geometry.polygon.orient(poly, -1).exterior.coords, "float32")
        pos.append(c); starts.append(starts[-1] + len(c))
    n = len(parts)
    arrays = {"positions": (np.concatenate(pos).ravel(), 2), "startIndices": (np.array(starts, "uint32"), 1),
              "height": (np.array([p[1] for p in parts], "float32"), 1), "kind": (np.array([p[2] for p in parts], "uint8"), 1),
              "start": (np.array([p[3] for p in parts], "float32"), 1), "end": (np.array([p[4] for p in parts], "float32"), 1),
              "conf": (np.array([p[5] for p in parts], "uint8"), 1)}
    stats["moved_max_m"] = max(moved, default=0.0)
    return {"count": n, "arrays": arrays, "stats": stats}, rows


# --------------------------------------------------------------------------------------------------------------------

def run() -> None:
    from .markings import load_streets
    keep, width, start, gone = load_streets()
    city = _city()
    cem, crow = build_cemeteries(city)
    write_layer(SCENE, "cemeteries", cem["count"], cem["arrays"], meta={
        "kinds": {"0": "grave field (rows of headstones by rule)", "1": "drive or walk (OSM)", "2": "grave field under single trees",
                  "3": "lawn with no graves", "4": "lawn with no graves, under single trees"},
        "row_m": C["row_m"], "stone_pitch_m": C["stone_pitch_m"], "stone_w_m": C["stone_w_m"], "stone_d_m": C["stone_d_m"], "keep": C["keep"],
        "walls": [w for h in hand_grounds().values() for w in h["wall"]],
        "angle": "radians: the direction the rows run", "share": "percent of the places along a row that have a stone",
        "source": "OpenStreetMap (c) OpenStreetMap contributors (ODbL), from the extract's year; the City's 2025 LiDAR "
                  "(trees); rows of headstones by rule (illustrative, DESIGN.md 2 rule 8)"})
    print(f"cemeteries: {len(crow)} areas, {cem['count']:,} triangles")
    ent, erow = build_entrances(keep, width, start, gone)
    write_layer(SCENE, "entrances", ent["count"], ent["arrays"], meta={
        "kinds": {"0": "stair opening", "1": "its guard", "2": "an El stair's step", "3": "a planted island in the street",
                  "4": "a paved one", "5": "the street's paving round them"},
        "islands": ent["stats"]["islands"],     # the first runs: City data (pipeline/islands.py), not illustrative
        "source": "OpenStreetMap (c) OpenStreetMap contributors (ODbL), from the extract's year; the stair's form "
                  "by rule (illustrative, DESIGN.md 2 rule 8); islands: City of Philadelphia, Curbs"})
    print(f"entrances: {ent['stats']['drawn']} drawn of {ent['stats']['osm']}")
    trams = tram_pieces(keep, start, gone)
    report(crow, erow, ent["stats"], trams)


def report(crow: list[dict], erow: list[dict], estats: Counter, trams: list[dict]) -> None:
    cr = pd.DataFrame(crow)
    er = pd.DataFrame(erow)
    km = sum(p["geom"].length for p in trams) / 1000
    L = ["# OpenStreetMap features: trolley track, cemeteries, entrances", "",
         "Written by `uv run pipeline osm-features` (pipeline/osm_features.py; docs/osm_features.md). Do not edit.", "",
         f"Everything here starts in {FROM:g}: the OSM extract's year less the scene's {config.SCENE_FADE_YEARS:g}-year "
         "fade, so it is whole by 2026 (or with its street, if later), with confidence 0.", "",
         "## Street trolley track", "",
         f"- Track pieces in a street: {len(trams):,}, {km:,.1f} km of track (each track drawn as two rails; "
         "pipeline/markings.py draws them).", "",
         "## Cemeteries", "",
         f"- Areas drawn: {len(cr)}; {cr.ha.sum():,.0f} ha, of which {cr.field_ha.sum():,.0f} ha of grave field "
         f"({cr.shaded_ha.sum():,.0f} ha of it under single trees). Woods, water, and the ground along drives, walks, and buildings take no graves.",
         f"- The rows' direction: measured on the City's 2025 aerial photo in {int(cr['rows'].str.endswith('measured').sum())}, by hand in "
         f"{int(cr['rows'].str.endswith('hand').sum())}, along the lot's longer side in the rest.", "",
         "| cemetery | ha | grave field ha | rows (degrees from east) |", "|---|---:|---:|---|"]
    for r in cr.sort_values("ha", ascending=False).head(25).itertuples():
        L.append(f"| {r.name} | {r.ha:.1f} | {r.field_ha:.1f} | {r.rows} |")
    L += ["", "## Subway and El entrances", "",
          f"- OSM entrances: {estats['osm']}; drawn: {estats['drawn']}, of which El stairs "
          f"{int(er.elevated.sum()) if len(er) else 0}. Left out: inside a building's footprint "
          f"{estats['inside_building']}; an elevator: {estats['elevator']}; no clear sidewalk within "
          f"{E['clear_m']:g} m: {estats['no_room']}.",
          f"- Subway stairs moved to stand clear of buildings, roadways, and each other: {estats['moved_clear']}, by "
          f"{estats['moved_max_m']:.1f} m at most.", ""]
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "osm_features.md").write_text("\n".join(L) + "\n", encoding="utf-8")
