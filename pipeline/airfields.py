"""The airfields of Philadelphia International and Northeast Philadelphia airports (docs/design/network.md, Airfields):
runways, taxiways, aprons, the mown ground round them, and the runways' paint.

    uv run pipeline airfields     # data/scene/airfields.*, airfield_land.parquet; reports/airfields.md

From OpenStreetMap (the Geofabrik extract of config.OSM_RAIL_EXTRACTS, read where it is; no download):
- runways: `aeroway=runway` centre lines, the pieces of one `ref` joined, drawn at the published width in
  data/manual/airfields.yaml (else OSM's `width`, else AIRFIELD["runway_m"]); `aeroway=stopway`, the paved run-off past a
  runway's end, as wide as its runway and in the taxiways' tone;
- taxiways and taxilanes: centre lines at the airport's paved width (airfields.yaml, measured on the 2022 land cover);
- aprons and helipads: outlines.
The whole airfield is drawn, Tinicum Township's part of PHL too, since the ground there is drawn as well. These are data:
they stay with illustrative detail off.

By rule, so illustrative (DESIGN.md 2 rule 8; the app leaves both out with the switch off):
- grass: airport land (`aeroway=aerodrome`) within AIRFIELD["grass_m"] of a centre line, less today's water and the
  land cover's woods. Without it the open country's fields are drawn between the runways;
- paint: centre stripes, threshold stripes, numerals from the `ref`, and aiming points (config.RUNWAY_PAINT_FT). Where
  two runways cross, the longer one's paint runs through.

Each feature starts at the extract's year less the scene's fade (config.OSM_FEATURES_FROM) and has no end.

airfield_land.parquet holds each airport's land and OSM's open waterways on and near it, for pipeline/land.py: the
Water Department's 1842 creeks are left out where an airfield was graded over them.
"""
from __future__ import annotations

import re
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
import shapely.affinity
import yaml
from shapely.geometry import LineString, Polygon, box

from . import config
from .binio import read_layer, scene_to_lonlat, write_layer
from .geom import to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, REPORTS, SCENE

A = config.AIRFIELD
P = config.RUNWAY_PAINT_FT
FT = config.FT_TO_M
# the app's tones (app/src/scene/layers.ts AIRFIELD_TONES), in drawing order: each lies over those before it
KINDS = {"grass": 0, "apron": 1, "taxiway": 2, "runway": 3, "paint": 4}
LAND = "airfield_land.parquet"
# block numerals and letters as strokes in a box 2 wide and 6 high
_O = [(0, 0), (2, 0), (2, 6), (0, 6), (0, 0)]
GLYPHS = {
    "0": [_O], "1": [[(1, 0), (1, 6)]], "2": [[(0, 6), (2, 6), (2, 3), (0, 3), (0, 0), (2, 0)]],
    "3": [[(0, 6), (2, 6), (2, 0), (0, 0)], [(0, 3), (2, 3)]], "4": [[(0, 6), (0, 3), (2, 3)], [(2, 6), (2, 0)]],
    "5": [[(2, 6), (0, 6), (0, 3), (2, 3), (2, 0), (0, 0)]], "6": [[(2, 6), (0, 6), (0, 0), (2, 0), (2, 3), (0, 3)]],
    "7": [[(0, 6), (2, 6), (1, 0)]], "8": [_O, [(0, 3), (2, 3)]], "9": [[(2, 3), (0, 3), (0, 6), (2, 6), (2, 0), (0, 0)]],
    "L": [[(0, 6), (0, 0), (2, 0)]], "R": [[(0, 0), (0, 6), (2, 6), (2, 3), (0, 3)], [(0.7, 3), (2, 0)]],
    "C": [[(2, 6), (0, 6), (0, 0), (2, 0)]],
}


def load() -> list[dict]:
    rows = yaml.safe_load((MANUAL / "airfields.yaml").read_text(encoding="utf-8"))["airfields"]
    return [r for r in rows if r.get("status") != "needs_check"]


def tag(other, key: str) -> str | None:
    """A tag's value in GDAL's `other_tags` text; None where the feature has none."""
    m = re.search(rf'"{key}"=>"([^"]*)"', other if isinstance(other, str) else "")
    return m.group(1) if m else None


def read_osm(path, airfields: list[dict]) -> dict[str, dict]:
    """Per airport (ICAO code): `land` (its outline), `lines` (aeroway lines with `kind`, `ref`, `width`), `aprons`
    (aprons, helipads, and taxiways mapped as areas), and `water` (open waterways), in scene metres."""
    import pyogrio
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    ar = pyogrio.read_dataframe(path, layer="multipolygons", bbox=config.SCENE_BBOX, where="aeroway IS NOT NULL")
    code = ar["other_tags"].map(lambda t: tag(t, "icao"))
    out = {}
    for a in airfields:
        land = ar[(ar["aeroway"] == "aerodrome") & (code == a["icao"])]
        if land.empty:
            raise SystemExit(f"airfields: no aerodrome {a['icao']} in {path}")
        ln = pyogrio.read_dataframe(path, layer="lines", bbox=tuple(land.total_bounds),
                                    where="waterway IS NOT NULL OR other_tags LIKE '%\"aeroway\"=>%'")
        ln["kind"] = ln["other_tags"].map(lambda t: tag(t, "aeroway"))
        for k in ("ref", "width", "tunnel"):
            ln[k] = ln["other_tags"].map(lambda t, k=k: tag(t, k))
        ln["geometry"] = to_scene_xy(ln.geometry).values
        area = shapely.union_all(shapely.make_valid(to_scene_xy(land.geometry).values))
        paved = ar[ar["aeroway"].isin(["apron", "helipad", "taxiway"])]
        pg = shapely.make_valid(to_scene_xy(paved.geometry).values)
        on = shapely.intersects(pg, area)
        aero = ln[ln["kind"].isin(["runway", "taxiway", "taxilane", "stopway"]) & shapely.intersects(ln.geometry.values, area)]
        water = ln[ln["waterway"].isin(["river", "stream", "canal", "drain", "ditch"]) & ln["tunnel"].fillna("no").eq("no")]
        out[a["icao"]] = {"land": area, "lines": aero[["kind", "ref", "width", "geometry"]].reset_index(drop=True),
                          "aprons": pg[on], "apron_kind": paved["aeroway"].values[on],
                          "water": shapely.union_all(water.geometry.values) if len(water) else shapely.GeometryCollection()}
    return out


def runway_axes(lines) -> dict[str, LineString]:
    """`ref` -> its centre line from one end to the other: OSM's pieces of the runway joined, as one straight line."""
    out = {}
    for ref, g in lines[lines["kind"] == "runway"].groupby("ref"):
        c = shapely.get_coordinates(g.geometry.values)
        d = c - c.mean(axis=0)
        u = np.linalg.svd(d, full_matrices=False)[2][0]
        t = d @ u
        out[str(ref)] = LineString([c[t.argmin()], c[t.argmax()]])
    return out


def runway_width(ref: str, spec: dict, osm_width: str | None) -> tuple[float, float]:
    """(paved width, painted width) in metres: the manual file's, else OSM's tag, else the heuristic default."""
    r = spec.get(ref) or {}
    try:
        w = r["width_ft"] * FT if "width_ft" in r else float(osm_width)
    except (TypeError, ValueError):
        w = A["runway_m"]
    return float(r.get("pavement_m", w)), w


def end_names(ref: str, axis: LineString) -> tuple[str, str]:
    """The runway's designators at the axis' first and last point: a designator is painted at the end where a landing in
    its direction (tens of degrees) begins."""
    a, b = ref.split("/")
    (x0, y0), (x1, y1) = axis.coords
    head = np.degrees(np.arctan2(x1 - x0, y1 - y0)) % 360
    off = lambda n: abs((int(re.match(r"\d+", n).group()) * 10 - head + 180) % 360 - 180)
    return (a, b) if off(a) <= off(b) else (b, a)


def _bar(u0: float, u1: float, v0: float, v1: float) -> Polygon:
    return box(min(v0, v1), u0, max(v0, v1), u1)   # x across the runway to the right, y along it from the threshold


def glyph(ch: str) -> shapely.Geometry:
    """A numeral or letter in feet, its lower left corner at 0, 0."""
    h, w, s = P["numeral"]
    sx, sy = (w - s) / 2, (h - s) / 6
    return shapely.union_all([LineString([(x * sx + s / 2, y * sy + s / 2) for x, y in st])
                              .buffer(s / 2, cap_style="square", join_style="mitre") for st in GLYPHS[ch]])


def end_paint(name: str, width_ft: float, length_ft: float, basic: bool) -> tuple[list, float]:
    """The paint at one end, in feet (x to the right of a landing aircraft, y from the threshold), and where the centre
    stripes may begin."""
    out, at = [], P["threshold_from"]
    if not basic:
        ln, w = P["threshold"]
        n = P["threshold_count"][min(P["threshold_count"], key=lambda k: abs(k - width_ft))]
        for i in range(n // 2):
            for side in (1, -1):
                out.append(_bar(at, at + ln, side * w * (2 * i + 1), side * w * (2 * i + 2)))
        at += ln
    num, letter = re.fullmatch(r"0?(\d+)([LRC]?)", name).groups()
    h, w, _ = P["numeral"]
    for row in ([letter] if letter else []) + [num]:       # the letter nearer the threshold, the number past it
        at += P["numeral_gap"]
        span = len(row) * w + (len(row) - 1) * P["digit_gap"]
        for i, ch in enumerate(row):
            out.append(shapely.affinity.translate(glyph(ch), i * (w + P["digit_gap"]) - span / 2, at))
        at += h
    if length_ft >= P["aiming_min"]:
        d, ln, w = P["aiming"]
        out += [_bar(d, d + ln, s * P["aiming_inner"], s * (P["aiming_inner"] + w)) for s in (1, -1)]
    return out, at + P["numeral_gap"]


def runway_paint(ref: str, axis: LineString, width_m: float, spec: dict) -> list:
    """A runway's paint as polygons in scene metres."""
    r = spec.get(ref) or {}
    p0, p1 = (np.array(c) for c in axis.coords)
    out, inner = [], []
    names = end_names(ref, axis)
    length = axis.length / FT
    for name, p, q in ((names[0], p0, p1), (names[1], p1, p0)):
        u = (q - p) / np.hypot(*(q - p))
        v = np.array([u[1], -u[0]])                        # to the right, facing along the runway
        shift = float((r.get("displaced_ft") or {}).get(name, 0.0))
        shapes, start = end_paint(name, width_m / FT, length - shift, name in (r.get("basic") or []))
        out += [shapely.transform(s, lambda c: p + ((c[:, 1:2] + shift) * u + c[:, 0:1] * v) * FT) for s in shapes]
        inner.append(shift + start)
    stripe, gap, w = P["centre"]
    u = (p1 - p0) / np.hypot(*(p1 - p0))
    v = np.array([u[1], -u[0]])
    t, end = inner[0], length - inner[1]
    while t < end:
        b = _bar(t, min(t + stripe, end), -w / 2, w / 2)
        out.append(shapely.transform(b, lambda c: p0 + (c[:, 1:2] * u + c[:, 0:1] * v) * FT))
        t += stripe + gap
    return out


def woods(area: shapely.Geometry) -> shapely.Geometry:
    """The 2022 land cover's tree canopy inside `area` (scene metres), in patches of at least wood_min_m2; nothing where
    the land cover has no data (Tinicum)."""
    import rasterio
    from rasterio import features
    if not config.LANDCOVER_TIF.exists():
        return shapely.GeometryCollection()
    ll = gpd.GeoSeries([shapely.transform(area, lambda c: np.column_stack(scene_to_lonlat(c[:, 0], c[:, 1])))], crs=config.CRS_OUT)
    k = A["wood_cell_m"]
    with rasterio.open(config.LANDCOVER_TIF) as src:
        b = ll.to_crs(src.crs).total_bounds
        win = rasterio.windows.from_bounds(*b, src.transform).round_offsets().round_lengths()
        a = src.read(1, window=win, boundless=True, fill_value=0)
        h, w = a.shape[0] // k * k, a.shape[1] // k * k
        tree = (a[:h, :w] == 3).reshape(h // k, k, w // k, k).mean(axis=(1, 3)) >= 0.5
        tf = src.window_transform(win) * rasterio.Affine.scale(k)
        polys = [shapely.geometry.shape(s) for s, _ in features.shapes(tree.astype("uint8"), mask=tree, transform=tf)]
        crs = src.crs
    polys = [p for p in polys if p.area >= A["wood_min_m2"]]
    if not polys:
        return shapely.GeometryCollection()
    return shapely.union_all(shapely.simplify(to_scene_xy(gpd.GeoSeries(polys, crs=crs)).values, k * 0.75))


def _water(area: shapely.Geometry) -> shapely.Geometry:
    """Today's water of the water layer that touches `area`."""
    _, a = read_layer(SCENE, "water")
    xy, st = a["positions"].reshape(-1, 2).astype("float64"), a["startIndices"].astype("int64")
    now = (a["start"] <= config.YEAR_MAX) & (a["end"] > config.YEAR_MAX)
    x0, y0, x1, y1 = area.bounds
    lo, hi = np.minimum.reduceat(xy, st[:-1]), np.maximum.reduceat(xy, st[:-1])
    hit = now & (hi[:, 0] > x0) & (lo[:, 0] < x1) & (hi[:, 1] > y0) & (lo[:, 1] < y1)
    return shapely.union_all([Polygon(xy[st[i]:st[i + 1]]) for i in np.flatnonzero(hit)])


def _polygons(g) -> list:
    return [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type == "Polygon" and p.area >= A["min_m2"]] \
        if g is not None and not g.is_empty else []


def surfaces(osm: dict, spec: dict) -> dict[str, shapely.Geometry]:
    """One airport's paved surfaces, none over another: runway over taxiway over apron. Scene metres."""
    lines, rw = osm["lines"], spec["runways"]
    axes = runway_axes(lines)
    tagged = lines[lines["kind"] == "runway"].dropna(subset=["width"]).groupby("ref")["width"].first().to_dict()
    widths = {r: runway_width(r, rw, tagged.get(r)) for r in axes}
    runway = shapely.union_all([ax.buffer(widths[r][0] / 2, cap_style="flat") for r, ax in axes.items()])
    tw = [g.buffer(spec["taxiway_m"] / 2, quad_segs=4) for g in lines.geometry[lines["kind"].isin(["taxiway", "taxilane"])]]
    ref = list(axes)
    for g in lines.geometry[lines["kind"] == "stopway"]:   # as wide as the runway it runs on from
        near = ref[int(np.argmin([g.distance(ax) for ax in axes.values()]))]
        tw.append(g.buffer(widths[near][0] / 2, cap_style="flat"))
    area_tw = osm["apron_kind"] == "taxiway"
    taxiway = shapely.union_all(tw + list(osm["aprons"][area_tw]))
    apron = shapely.union_all(osm["aprons"][~area_tw])
    taxiway = shapely.difference(taxiway, runway)
    return {"apron": shapely.difference(apron, shapely.union(taxiway, runway)), "taxiway": taxiway, "runway": runway,
            "axes": axes, "widths": widths}


def pavement() -> list:
    """Every paved polygon of the airfields, for the steps that must not draw over them (pipeline/parking_lots.py)."""
    if not (SCENE / LAND).exists():
        return []
    g = gpd.read_parquet(SCENE / LAND)
    return list(shapely.get_parts(g.geometry.values[(g["what"] == "paved").values]))


def gridded(polys: list, cell: float) -> np.ndarray:
    """The polygons cut by a grid, as triangles in closed rings of four vertices (n x 4 x 2)."""
    out = []
    for p in polys:
        x0, y0, x1, y1 = p.bounds
        gx, gy = np.meshgrid(np.arange(np.floor(x0 / cell), np.ceil(x1 / cell)), np.arange(np.floor(y0 / cell), np.ceil(y1 / cell)))
        cells = shapely.box(gx.ravel() * cell, gy.ravel() * cell, (gx.ravel() + 1) * cell, (gy.ravel() + 1) * cell)
        shapely.prepare(p)
        cut = shapely.intersection(cells[shapely.intersects(p, cells)], p)
        cut = np.array([q for q in shapely.get_parts(cut) if q.geom_type == "Polygon" and q.area > 0.05], dtype=object)
        pos, t = triangulate(cut)
        if len(t):
            out.append(tris_as_polygons(pos, t)[0].reshape(-1, 4, 2))
    return np.concatenate(out) if out else np.zeros((0, 4, 2), "float32")


def run() -> None:
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        print(f"airfields: {path} not found; skipped")
        return
    specs = load()
    osm = read_osm(path, specs)
    shapes: dict[str, list] = {k: [] for k in KINDS}
    rows, land = [], []
    for spec in specs:
        o = osm[spec["icao"]]
        s = surfaces(o, spec)
        paved = shapely.union_all([s["apron"], s["taxiway"], s["runway"]])
        lines = shapely.union_all(o["lines"].geometry.values)
        grass = shapely.intersection(o["land"], lines.buffer(A["grass_m"], quad_segs=4))
        grass = shapely.difference(grass, shapely.union_all([_water(grass), woods(grass), paved]))
        found = {"grass": grass, "apron": s["apron"], "taxiway": s["taxiway"], "runway": s["runway"]}
        for k, g in found.items():
            shapes[k] += _polygons(shapely.simplify(g, A["simplify_m"] if k != "grass" else 2.0))
        over = shapely.GeometryCollection()
        for ref, ax in sorted(s["axes"].items(), key=lambda kv: -kv[1].length):
            paint = runway_paint(ref, ax, s["widths"][ref][1], spec["runways"])
            shapes["paint"] += [q for g in shapely.difference(np.array(paint, dtype=object), over)
                                for q in shapely.get_parts(g) if q.geom_type == "Polygon" and q.area > 0.5]
            over = over.union(ax.buffer(s["widths"][ref][0] / 2, cap_style="flat"))
            rows.append((spec["icao"], ref, ax.length, *s["widths"][ref], end_names(ref, ax)))
        land += [{"icao": spec["icao"], "what": w, "geometry": g} for w, g in
                 (("land", o["land"]), ("open_water", o["water"]), ("paved", paved))]
        print(f"airfields: {spec['icao']}: " + ", ".join(f"{k} {g.area / 1e4:,.1f} ha" for k, g in found.items())
              + f"; OSM lines {o['lines']['kind'].value_counts().to_dict()}, areas {len(o['aprons'])}")
    gpd.GeoDataFrame(land, geometry="geometry", crs=None).to_parquet(SCENE / LAND)
    pos, kind = [], []
    for k, code in KINDS.items():
        t = gridded(shapes[k], A["grid_m"]) if k != "paint" else gridded(shapes[k], 1e6)
        pos.append(t); kind.append(np.full(len(t), code, np.uint8))
    n = sum(map(len, pos))
    write_layer(SCENE, "airfields", n, {
        "positions": (np.concatenate(pos).astype("float32").reshape(-1), 2),
        "startIndices": ((np.arange(n + 1) * 4).astype("uint32"), 1), "kind": (np.concatenate(kind), 1),
        "start": (np.full(n, config.OSM_FEATURES_FROM, np.float32), 1), "end": (np.full(n, config.FOREVER, np.float32), 1),
    }, meta={"kinds": KINDS, "illustrative": ["grass", "paint"],
             "source": "OpenStreetMap (ODbL) aeroway lines and areas; runway widths from data/manual/airfields.yaml; grass and "
                       "paint by rule (pipeline/airfields.py)", "geometry": "triangles as 4-vertex closed polygons"})
    _report(osm, rows, {k: (len(p), len(t)) for (k, _), p, t in zip(KINDS.items(), shapes.values(), pos)}, shapes)
    print(f"airfields: {n:,} triangles; reports/airfields.md")


def paved_widths(lines, step_m: float = 15.0, reach_m: float = 60.0) -> np.ndarray:
    """The land cover's paved band across each line, every step_m (metres; nan where the line is not on pavement in the
    land cover, or the band runs past reach_m each side)."""
    import rasterio
    out = []
    with rasterio.open(config.LANDCOVER_TIF) as src:
        s = np.arange(-reach_m, reach_m + 0.5, 0.5)
        pts, n = [], 0
        for g in lines:
            for d in np.arange(10.0, g.length - 10.0, step_m):
                (ax, ay), (bx, by) = g.interpolate(d - 2).coords[0], g.interpolate(d + 2).coords[0]
                u = np.array([bx - ax, by - ay]) / max(np.hypot(bx - ax, by - ay), 1e-9)
                pts.append(np.array([(ax + bx) / 2, (ay + by) / 2]) + s[:, None] * np.array([-u[1], u[0]]))
                n += 1
        if not n:
            return np.zeros(0)
        c = np.concatenate(pts)
        lon, lat = scene_to_lonlat(c[:, 0], c[:, 1])
        q = gpd.GeoSeries(gpd.points_from_xy(lon, lat), crs=config.CRS_OUT).to_crs(src.crs)
        v = np.fromiter((x[0] for x in src.sample(zip(q.x, q.y))), "uint8", len(q)).reshape(n, -1)
    paved = np.isin(v, (6, 8, 9))   # EnviroAtlas: barren, other impervious, roads (pipeline/park_map.py)
    mid = len(s) // 2
    for row in paved:
        if not row[mid] or row.all():
            out.append(np.nan)
            continue
        off = np.flatnonzero(~row)
        left, right = off[off < mid], off[off > mid]
        out.append((right[0] - left[-1] - 1) * 0.5 if len(left) and len(right) else np.nan)
    return np.array(out)


def _report(osm: dict, rows: list, counts: dict, shapes: dict) -> None:
    lines = ["# Airfields", "", "Generated by `uv run pipeline airfields` (pipeline/airfields.py). Do not edit by hand.", "",
             "| Airport | Runway | OSM centre line, m | Paved width drawn, m | Published width, m | Designators, from the line's first end |",
             "|---|---|---|---|---|---|"]
    lines += [f"| {a} | {r} | {ln:,.0f} | {pw:.1f} | {w:.1f} | {' and '.join(e)} |" for a, r, ln, pw, w, e in rows]
    lines += ["", "| Surface | Pieces | ha | Triangles |", "|---|---|---|---|"]
    lines += [f"| {k} | {n:,} | {sum(p.area for p in shapes[k]) / 1e4:,.1f} | {t:,} |" for k, (n, t) in counts.items()]
    if config.LANDCOVER_TIF.exists():
        lines += ["", "## The paved band across the centre lines on the 2022 land cover", "",
                  "EPA EnviroAtlas 1 m land cover, sampled every 15 m; it covers the City's part of PHL only. A taxiway "
                  "beside an apron or another taxiway reads as one wide band, so the narrow end of the distribution is the "
                  "taxiway standing alone.", "",
                  "| Airport | Lines | Samples on pavement | 10% | 25% | 50% | 75% |", "|---|---|---|---|---|---|---|"]
        for code, o in osm.items():
            g = o["lines"]
            for what, m in [("taxiways", g["kind"] == "taxiway")] + [(f"runway {r}", (g["kind"] == "runway") & (g["ref"] == r))
                                                                     for r in sorted(set(g["ref"][g["kind"] == "runway"]))]:
                w = paved_widths(g.geometry.values[m.values])
                w = w[np.isfinite(w)]
                if len(w) >= 20:
                    lines.append(f"| {code} | {what} | {len(w):,} | " + " | ".join(f"{q:.1f}" for q in np.percentile(w, [10, 25, 50, 75])) + " |")
    (REPORTS / "airfields.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
