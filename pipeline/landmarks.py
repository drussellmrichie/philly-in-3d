"""Landmark footprints (DESIGN.md 6.5).

`content/landmarks.csv` lists the landmarks. Its `footprint_source` is `manual:landmarks/<id>.geojson` (a file under
data/manual) or `none` (label only). Each GeoJSON file is a FeatureCollection in EPSG:4326 whose features are the
landmark's parts: a part has its own footprint, height and years, so a tower can rise in stages over its base and a
train shed can burn while the headhouse stands. Required part properties are listed in PART_FIELDS.

Parts with `status: needs_check` are kept in the files for the record but left out of the scene.

How landmarks enter the scene (export.py): their parts become tier 1 of the buildings layer, and the other tiers are
adjusted so nothing contradicts them:
  1. An extant building with LANDMARK_REPLACE_SHARE of its area inside a part that still stands is the landmark itself
     and is dropped; the landmark's dated parts replace it.
  2. A building whose representative point lies inside a part, and whose years overlap the part's, cannot have stood
     there at the same time. Extant buildings without a recorded year (conf < 2) start when the part ends. Extant
     buildings with a recorded year are left alone and counted.
A part whose form is `platform` (a terrace or stair the landmark stands on) is ground, not a building: it takes no part
in either rule.

A block part may stand above the ground: `base_m` (optional, with `base_source`) is the height of its underside over
the landmark's datum, as `height_m` is of its top, so an entablature and attic stand on columns over an open portico.
The bundle carries it apart from the per-building arrays (export.py, `landmark_base` in the buildings layer's meta),
and the app draws the part from that height (scene/layers.ts landmarkSubset; scene/terrain.ts addBases).

A part may carry `windows` (WINDOW_FIELDS), drawn by rule on its walls as illustrative detail (DESIGN.md 10.3,
landmarks; app/src/scene/look/landmarks.ts): they reach the page in the buildings layer's meta, `landmark_windows`.
"""
from __future__ import annotations

import csv
import json
import math
import re
from dataclasses import dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box, shape

from . import config
from .binio import lonlat_to_scene
from .paths import CONTENT, MANUAL

# content/landmarks.csv `built`, the card's text: years, or a span of them, with up to one note after a comma; or empty
_YEARS = r"\d{4}( to \d{4})?"
BUILT = re.compile(rf"({_YEARS}(, [a-z]+ {_YEARS})?)?")
STATUSES = {"verified", "needs_url", "needs_check"}
PART_FIELDS = ("part", "start_year", "end_year", "height_m", "height_source", "footprint_method",
               "position_error_m", "confidence", "status", "sources")
PREFIX = "manual:"
# Exterior material of a part (DESIGN.md 10.3, landmarks): optional; when given, `material_source` must give the url of
# a source that states it and `material_note` what it says. The code is the part's index here plus one (0: none given,
# drawn in the pale landmark tint). The tones are in app/src/scene/palette.ts LANDMARK_MATERIALS, in the same order.
MATERIALS = ("brick", "stone_light", "stone_dark", "painted_wood_white", "painted_wood_other", "copper_green",
             "metal_dark", "glass", "glass_light", "concrete", "brick_dark", "stone_golden")
# Roof covering of a part, optional, with `roof_material_source` and `roof_material_note` as for `material`. Without
# one the roof takes the wall tone. Tones in palette.ts LANDMARK_ROOFS, same order. The bundle packs both codes in one
# byte: wall code + 16 * roof code (index here plus one).
ROOF_MATERIALS = ("tile_glazed_blue", "slate", "copper_green", "metal_dark", "metal_grey_green", "shingle_brown",
                  "copper_brown", "membrane_grey", "glass_roof", "pool_water", "planting", "membrane_white", "roof_red",
                  "sign_blue", "gold_tile")
# A part's form, optional. `block` (the default) is a flat-topped extrusion to `height_m`. `gable` is walls to `eave_m`
# with a pitched roof whose ridge, at `height_m`, runs along the footprint's long side; `gable_ends` says whether the
# two ends carry gable walls (`both`, the default) or run under another part's roof (`none`). Gable parts of one
# landmark may overlap: where two roofs cross, the higher surface is the one seen, which is how crossing roofs meet.
# `hip` is the same with the ridge held back from each end by `hip_in_m` (half the short side when not given), so all
# four sides slope. `vault` is a barrel vault along the long side: half an ellipse from `eave_m` to `height_m`, in flat
# strips. `loft` is a solid with flat sides between the footprint at `eave_m` (0 for a tower that tapers from the
# ground) and `top`, a ring of [lon, lat, metres] with one corner for each of the footprint's: a tapered or faceted
# tower, or a roof with a flat deck. `top_faces` (optional: triples of the top's corners) says how a top that is not
# flat is creased. The pitched forms, like a gable, may stand on a `base_m`.
# `platform` is raised ground the landmark stands on (a terrace, a stair), drawn as a block: it is not a building, so
# a standing building on it or beside it is neither replaced nor moved in time (rules 1 and 2 in the module doc).
# The bridge forms (pipeline/bridges.py BRIDGE_FORMS: towers, cables, trusses, arches, arcades, decks) are structures,
# not buildings: they are left out of the buildings layer and drawn by pipeline/bridges.py.
BRIDGE_FORMS = ("bridge_block", "bridge_cable", "bridge_truss", "bridge_arch", "bridge_arcade", "bridge_open_arcade",
                "bridge_deck")
ROOF_FORMS = ("gable", "hip", "vault", "loft")      # walls to `eave_m`, with faces above them (roof_rows)
FORMS = ("block", "platform") + ROOF_FORMS + BRIDGE_FORMS
VAULT_STRIPS = 16         # flat strips across a vault
LOFT_CORE_IN_M = 0.5      # a loft from the ground is filled by a plain block this far inside it, for its shadow
# Windows drawn by rule on a part's walls: rows over the wall's height, about `bay_m` between centres (fitted to each
# wall), each `width_m` by `height_m`, and `basis`, what the numbers rest on.
WINDOW_FIELDS = ("bay_m", "rows", "width_m", "height_m", "basis")
GABLE_ENDS = ("both", "none")


def material_code(part: dict) -> int:
    """The bundle's byte for a part: wall material code (0 none) + 16 * roof material code (0 none)."""
    wall = MATERIALS.index(part["material"]) + 1 if part.get("material") in MATERIALS else 0
    roof = ROOF_MATERIALS.index(part["roof_material"]) + 1 if part.get("roof_material") in ROOF_MATERIALS else 0
    return wall + 16 * roof


def load_rows() -> list[dict]:
    with (CONTENT / "landmarks.csv").open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def footprint_path(row: dict) -> Path | None:
    src = (row.get("footprint_source") or "").strip()
    if src in ("", "none"):
        return None
    if not src.startswith(PREFIX):
        raise ValueError(f"footprint_source must be 'none' or '{PREFIX}<path under data/manual>', got {src!r}")
    return MANUAL / src[len(PREFIX):]


def read_parts(path: Path) -> list[dict]:
    """Features of one landmark file as dicts: the properties plus 'geometry' (shapely, lon/lat)."""
    fc = json.loads(path.read_text(encoding="utf-8"))
    out = []
    for f in fc.get("features", []):
        d = dict(f.get("properties") or {})
        d["geometry"] = shape(f["geometry"]) if f.get("geometry") else None
        out.append(d)
    return out


def load_parts(include_unverified: bool = False) -> gpd.GeoDataFrame:
    """All landmark parts in CRS_WORK with columns id, part, start, end, height_m, base_m (0 on the ground), conf, status,
    material, ground, continues, geometry."""
    rows = []
    for r in load_rows():
        p = footprint_path(r)
        if p is None:
            continue
        for part in read_parts(p):
            if part.get("status") == "needs_check" and not include_unverified:
                continue
            if part.get("form") in BRIDGE_FORMS:   # a bridge's members, drawn by pipeline/bridges.py
                continue
            # a gable part's walls stop at its eave; its roof is exported apart (roof_rows)
            wall_top = part["eave_m"] if part.get("form") in ROOF_FORMS else part["height_m"]
            geom = part["geometry"]
            if part.get("form") == "loft" and float(part["eave_m"]) <= 0:
                geom, wall_top = loft_core(part)
            w = part.get("windows")
            rows.append({"id": r["id"], "part": part["part"], "start": float(part["start_year"]),
                         "end": float(part["end_year"]), "height_m": float(wall_top),
                         "base_m": float(part.get("base_m", 0.0)),
                         "conf": int(part["confidence"]), "status": part["status"],
                         "material": material_code(part), "ground": part.get("form") == "platform",
                         # a further piece of a part split by roof height (pipeline/building_steps.py): counted once
                         "continues": bool(part.get("continues")),
                         "windows": tuple(float(w[k]) for k in WINDOW_FIELDS[:4]) if w else None,
                         "geometry": geom})
    cols = ["id", "part", "start", "end", "height_m", "base_m", "conf", "status", "material", "ground", "continues",
            "windows", "geometry"]
    g = gpd.GeoDataFrame(rows, columns=cols, geometry="geometry", crs=config.CRS_OUT)
    return g.to_crs(config.CRS_WORK)


def _scene_rings(part: dict) -> tuple[np.ndarray, np.ndarray]:
    """A loft's footprint and top as matching rings (n x 3, scene metres and metres up), counter-clockwise, unclosed."""
    from .binio import lonlat_to_scene
    foot = np.asarray(part["geometry"].exterior.coords)[:-1, :2]
    top = np.asarray(part["top"], dtype=float)
    fx, fy = lonlat_to_scene(foot[:, 0], foot[:, 1])
    tx, ty = lonlat_to_scene(top[:, 0], top[:, 1])
    lo = np.column_stack([fx, fy, np.full(len(foot), float(part["eave_m"]))])
    hi = np.column_stack([tx, ty, top[:, 2]])
    x, y = lo[:, 0] - lo[0, 0], lo[:, 1] - lo[0, 1]
    if np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y) < 0:
        lo, hi = lo[::-1], hi[::-1]
    return lo, hi


def _normal(q: np.ndarray) -> np.ndarray:
    """Unit normal of a planar ring by Newell's sum (outward for a counter-clockwise ring seen from outside)."""
    a, b = q, np.roll(q, -1, axis=0)
    n = np.array([np.sum((a[:, 1] - b[:, 1]) * (a[:, 2] + b[:, 2])), np.sum((a[:, 2] - b[:, 2]) * (a[:, 0] + b[:, 0])),
                  np.sum((a[:, 0] - b[:, 0]) * (a[:, 1] + b[:, 1]))])
    return n / max(float(np.linalg.norm(n)), 1e-9)


def loft_faces(part: dict) -> list[tuple[str, list, list]]:
    """(kind, corners, normal) of a loft: two triangles a side, and its top in triangles."""
    from shapely.geometry import Polygon
    from .geom import triangulate
    lo, hi = _scene_rings(part)
    out = []
    n = len(lo)
    if part.get("top_faces"):
        t = np.asarray(part["top"], dtype=float)
        key = {tuple(np.round(q, 3)): i for i, q in enumerate(hi)}   # the rings may have been turned round
        from .binio import lonlat_to_scene
        tx, ty = lonlat_to_scene(t[:, 0], t[:, 1])
        at = [key[tuple(np.round(q, 3))] for q in np.column_stack([tx, ty, t[:, 2]])]
        for f in part["top_faces"]:
            q = hi[[at[i] for i in f]]; nn = _normal(q)
            if nn[2] < 0:
                q, nn = q[::-1], -nn
            out.append(("slope", q.tolist(), nn.tolist()))
    for i in range(n):
        j = (i + 1) % n
        for tri in ((lo[i], lo[j], hi[j]), (lo[i], hi[j], hi[i])):
            q = np.array(tri)
            if np.linalg.norm(np.cross(q[1] - q[0], q[2] - q[0])) > 1e-3:
                nn = _normal(q)
                out.append(("slope" if nn[2] > 0.17 else "gable", q.tolist(), nn.tolist()))   # steeper than 80 degrees is a wall
    o = hi[:, :2].mean(axis=0)
    ring = hi[:, :2] - o
    if not part.get("top_faces") and Polygon(ring).area > 0.5:
        pos, tri = triangulate(np.array([Polygon(ring)], dtype=object))
        pos = np.asarray(pos, dtype=float).reshape(-1, 2)
        z = hi[np.argmin(((pos[:, None] - ring[None]) ** 2).sum(axis=2), axis=1), 2]
        for t in np.asarray(tri).reshape(-1, 3):
            q = np.column_stack([pos[t] + o, z[t]])
            nn = _normal(q)
            if nn[2] < 0:
                q, nn = q[::-1], -nn
            out.append(("slope", q.tolist(), nn.tolist()))
    return out


def loft_core(part: dict):
    """The plain block inside a loft that starts at the ground, which casts its shadow and is picked on the page: the
    footprint's and the top's common ground, LOFT_CORE_IN_M in, to just under the top's lowest corner. (lon/lat, m)"""
    from shapely.geometry import Polygon
    top = np.asarray(part["top"], dtype=float)
    two = gpd.GeoSeries([part["geometry"], Polygon(top[:, :2])], crs=config.CRS_OUT).to_crs(config.CRS_WORK)
    core = two.iloc[0].intersection(two.iloc[1]).buffer(-LOFT_CORE_IN_M / config.FT_TO_M, join_style="mitre")
    return (gpd.GeoSeries([core], crs=config.CRS_WORK).to_crs(config.CRS_OUT).iloc[0],
            float(top[:, 2].min()) - LOFT_CORE_IN_M)


def gable_faces(poly, eave: float, ridge: float) -> list[tuple[list, list]]:
    """Two slopes and two gable ends over a rectangle-like footprint (scene metres): [(points xyz, normal)]."""
    c0 = np.asarray(poly.exterior.coords)[:-1]
    pts = np.column_stack(lonlat_to_scene(c0[:, 0], c0[:, 1]))
    c = pts.mean(axis=0)
    d = pts - c
    cov = d.T @ d
    w, v = np.linalg.eigh(cov)
    u = v[:, 1]                                   # the long axis: the ridge runs along it
    s = np.array([-u[1], u[0]])
    pu, ps = d @ u, d @ s
    ha, hs = (pu.max() - pu.min()) / 2, (ps.max() - ps.min()) / 2
    o = c + u * (pu.max() + pu.min()) / 2 + s * (ps.max() + ps.min()) / 2
    rise = ridge - eave

    def at(ka, ks, z):
        p = o + u * ha * ka + s * hs * ks
        return [p[0], p[1], z]
    nl = math.hypot(rise, hs)
    n1 = [s[0] * rise / nl, s[1] * rise / nl, hs / nl]
    n2 = [-s[0] * rise / nl, -s[1] * rise / nl, hs / nl]
    return [([at(-1, 1, eave), at(1, 1, eave), at(1, 0, ridge), at(-1, 0, ridge)], n1),
            ([at(1, -1, eave), at(-1, -1, eave), at(-1, 0, ridge), at(1, 0, ridge)], n2),
            ([at(-1, -1, eave), at(-1, 1, eave), at(-1, 0, ridge)], [-u[0], -u[1], 0.0]),
            ([at(1, 1, eave), at(1, -1, eave), at(1, 0, ridge)], [u[0], u[1], 0.0])]


def rect_faces(part: dict) -> list[tuple[str, list, list]]:
    """(kind, corners, normal) of a gable, hip, or vault over a rectangle."""
    eave, top, form = float(part["eave_m"]), float(part["height_m"]), part["form"]
    g = gable_faces(part["geometry"], eave, top)
    if form == "gable":
        ends = [] if part.get("gable_ends", "both") == "none" else g[2:]
        return [("slope", p, n) for p, n in g[:2]] + [("gable", p, n) for p, n in ends]
    (a, b, rb, ra), (c, d, _, _) = np.array(g[0][0], dtype=float), np.array(g[1][0], dtype=float)   # a, b one side; c, d the other
    along, out = (b - a), []
    length, half = float(np.linalg.norm(along)), float(np.linalg.norm((a - d)[:2])) / 2
    u = along / length
    if form == "hip":
        k = min(float(part.get("hip_in_m", half)), length / 2 - 0.01)
        ra, rb = ra + u * k, rb - u * k
        for q in ([a, b, rb, ra], [c, d, ra, rb], [d, a, ra], [b, c, rb]):
            q = np.array(q); n = _normal(q)
            if n[2] < 0:
                q, n = q[::-1], -n
            out.append(("slope", q.tolist(), n.tolist()))
        return out
    t = np.linspace(0, np.pi, VAULT_STRIPS + 1)
    mid = (a + d) / 2
    side = (a - d) / 2
    arc = [mid + side * np.cos(x) + np.array([0, 0, (top - eave) * np.sin(x)]) for x in t]
    for p, q in zip(arc[:-1], arc[1:]):
        f = np.array([p, p + along, q + along, q]); n = _normal(f)
        if n[2] < 0:
            f, n = f[::-1], -n
        out.append(("slope", f.tolist(), n.tolist()))
    for shift, n in ((np.zeros(3), -u), (along, u)):
        out.append(("gable", [(p + shift).tolist() for p in arc], n.tolist()))
    return out


def vault_outlines() -> list:
    """The footprints of every landmark's vaulted parts, in scene metres (pipeline/treetops.py keeps trees off them)."""
    from .geom import to_scene_xy
    paths = [p for p in (footprint_path(r) for r in load_rows()) if p is not None]
    g = [part["geometry"] for p in paths for part in read_parts(p) if part.get("form") == "vault"]
    return list(to_scene_xy(gpd.GeoSeries(g, crs=config.CRS_OUT)).values) if g else []


def roof_rows() -> list[dict]:
    """The pitched roofs of gable, hip, vault, and loft parts as flat faces in three dimensions, for `landmark_roofs.json`: each face has its
    landmark and part, the part's years, `kind` (`slope`, drawn in the roof covering, or `gable`, the wall under the
    ridge at an end, drawn in the wall material), the part's material byte, its corners (scene metres as the buildings'
    positions are, so that a roof sits exactly on its walls, and metres above the ground), and its unit normal."""
    out = []
    for r in load_rows():
        p = footprint_path(r)
        if p is None:
            continue
        for part in read_parts(p):
            if part.get("form") not in ROOF_FORMS or part.get("status") == "needs_check":
                continue
            faces = loft_faces(part) if part["form"] == "loft" else rect_faces(part)
            for kind, pts, n in faces:
                out.append({"id": r["id"], "part": part["part"], "start": float(part["start_year"]), "end": float(part["end_year"]),
                            "kind": kind, "material": material_code(part),
                            "polygon": [[round(float(v), 2) for v in q] for q in pts],
                            "normal": [round(float(x), 4) for x in n]})
    return out


@dataclass
class Adjustments:
    replaced: int = 0          # extant buildings dropped because a landmark is the same building
    extant_delayed: int = 0    # extant buildings without a recorded year moved to after a part's end
    extant_conflicts: int = 0  # extant buildings with a recorded year inside a part during its life (left alone)

    def __str__(self) -> str:
        return (f"replaced {self.replaced} extant, delayed {self.extant_delayed} extant without a recorded year, {self.extant_conflicts} recorded-year conflicts left")


def is_landmark(b: gpd.GeoDataFrame, parts: gpd.GeoDataFrame) -> np.ndarray:
    """Rule 1's test: True for each building of `b` with LANDMARK_REPLACE_SHARE of its area inside a landmark part that
    still stands (platforms aside)."""
    out = np.zeros(len(b), dtype=bool)
    if parts.empty or b.empty:
        return out
    parts = parts.to_crs(b.crs) if parts.crs != b.crs else parts
    ground = parts["ground"].to_numpy(dtype=bool) if "ground" in parts else np.zeros(len(parts), dtype=bool)
    standing = parts[(parts["end"] >= config.FOREVER) & ~ground]   # a platform is not the building
    if standing.empty:
        return out
    union = standing.geometry.union_all()
    cand = b.sindex.query(union, predicate="intersects")
    if len(cand):
        geoms = b.geometry.values[cand]
        share = np.asarray([g.intersection(union).area / g.area if g.area > 0 else 0.0 for g in geoms])
        out[cand[share >= config.LANDMARK_REPLACE_SHARE]] = True
    return out


def apply_to_buildings(b: gpd.GeoDataFrame, parts: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, Adjustments]:
    """Adjust tier 0 (extant) buildings against landmark parts. Rules in the module doc.
    `b` needs columns start, end, conf, tier and a geometry in the same CRS as `parts`."""
    adj = Adjustments()
    if parts.empty or b.empty:
        return b, adj
    b = b.copy()
    start = b["start"].to_numpy(dtype="float64").copy()
    end = b["end"].to_numpy(dtype="float64").copy()
    tier = b["tier"].to_numpy()
    conf = b["conf"].to_numpy()
    drop = np.zeros(len(b), dtype=bool)

    # Rule 1: extant buildings that are the landmark.
    ground = parts["ground"].to_numpy(dtype=bool) if "ground" in parts else np.zeros(len(parts), dtype=bool)
    hit = is_landmark(b, parts) & (tier == 0)
    drop[hit] = True
    adj.replaced = int(hit.sum())

    # Rule 2: nothing else stands inside a part while the part stands.
    pts = gpd.GeoSeries(b.geometry.representative_point().values, crs=b.crs)
    p_idx, b_idx = pts.sindex.query(parts.geometry.values, predicate="contains")
    for pi, bi in zip(p_idx, b_idx):
        if drop[bi]:
            continue
        ps, pe = float(parts["start"].iat[pi]), float(parts["end"].iat[pi])
        if not (start[bi] < pe and end[bi] > ps):
            continue
        if tier[bi] == 0 and not ground[pi]:
            if conf[bi] < 2 and pe < config.FOREVER:
                start[bi] = pe
                adj.extant_delayed += 1
            else:
                adj.extant_conflicts += 1
    b["start"] = start
    b["end"] = end
    keep = ~drop & (b["start"].to_numpy() < b["end"].to_numpy())
    return b[keep], adj


def check(err, warn) -> None:
    """Validation of landmarks.csv against the footprint files (called by validate.check_landmarks)."""
    bbox = box(*config.SCENE_BBOX)
    referenced = set()
    for r in load_rows():
        lid = r["id"]
        if not BUILT.fullmatch(r.get("built") or ""):
            err(f"landmark {lid}: built {r['built']!r} is not years as the card shows them (\"1824\", \"1732 to 1753\")")
        try:
            s, t = float(r["start_year"]), float(r["end_year"])
        except ValueError:
            continue  # reported by validate.check_landmarks
        try:
            p = footprint_path(r)
        except ValueError as ex:
            err(f"landmark {lid}: {ex}")
            continue
        if p is None:
            continue
        referenced.add(p.resolve())
        if not p.exists():
            err(f"landmark {lid}: footprint file {p.relative_to(MANUAL.parent.parent)} does not exist")
            continue
        try:
            parts = read_parts(p)
        except Exception as ex:  # noqa: BLE001
            err(f"landmark {lid}: cannot read {p.name}: {ex}")
            continue
        if not parts:
            err(f"landmark {lid}: {p.name} has no features")
            continue
        starts, ends, geoms = [], [], []
        for i, part in enumerate(parts):
            name = f"landmark {lid} part {part.get('part', i)!r}"
            missing = [k for k in PART_FIELDS if k not in part]
            if missing:
                err(f"{name}: missing {missing}")
                continue
            g = part["geometry"]
            bridge = part.get("form") in BRIDGE_FORMS
            if bridge:
                from .bridges import check_part
                check_part(name, part, err)
                if g is None or g.is_empty:
                    continue
            elif g is None or g.geom_type not in ("Polygon", "MultiPolygon") or g.is_empty:
                err(f"{name}: geometry must be a Polygon or MultiPolygon")
                continue
            if not g.is_valid:
                err(f"{name}: invalid geometry")
            if not bbox.contains(g):
                err(f"{name}: footprint outside the scene bbox")
            try:
                ps, pe, h = float(part["start_year"]), float(part["end_year"]), float(part["height_m"])
            except (TypeError, ValueError):
                err(f"{name}: start_year, end_year and height_m must be numbers")
                continue
            if not ps < pe:
                err(f"{name}: start {ps} not before end {pe}")
            if ps < s - 1e-6 or pe > t + 1e-6:
                err(f"{name}: years {ps}..{pe} outside the landmark's {s}..{t}")
            status = part["status"]
            if status not in STATUSES:
                err(f"{name}: bad status {status!r}")
            if part["confidence"] not in (0, 1, 2):
                err(f"{name}: confidence must be 0, 1 or 2")
            if status == "needs_check":
                warn(f"{name}: needs_check (excluded from the scene)")
            else:
                if not h > 0:
                    err(f"{name}: height_m must be positive")
                if not part["sources"]:
                    err(f"{name}: no sources")
                if status == "verified" and not any(x.get("url") for x in part["sources"]):
                    err(f"{name}: status verified but no source has a url")
            form = part.get("form", "block")
            if form not in FORMS:
                err(f"{name}: form {form!r} not one of {FORMS}")
            if form == "loft":
                top = part.get("top") or []
                if g.geom_type != "Polygon" or len(top) != len(g.exterior.coords) - 1 or any(len(q) != 3 for q in top):
                    err(f"{name}: a loft needs `top`, one [lon, lat, metres] for each corner of its footprint")
                elif abs(max(q[2] for q in top) - h) > 0.01 or not 0 <= float(part.get("eave_m", -1)) < min(q[2] for q in top):
                    err(f"{name}: a loft needs 0 <= eave_m < every height in `top`, the highest of them height_m")
            elif form in ROOF_FORMS:
                try:
                    if not 0 < float(part.get("eave_m", 0)) < h:
                        err(f"{name}: a {form} needs 0 < eave_m < height_m")
                except (TypeError, ValueError):
                    err(f"{name}: eave_m must be a number")
                if part.get("gable_ends", "both") not in GABLE_ENDS:
                    err(f"{name}: gable_ends {part.get('gable_ends')!r} not one of {GABLE_ENDS}")
                gw = gpd.GeoSeries([g], crs=config.CRS_OUT).to_crs(config.CRS_WORK).iloc[0]   # degrees skew a rectangle
                if gw.geom_type != "Polygon" or gw.area / gw.minimum_rotated_rectangle.area < 0.98:
                    err(f"{name}: a {form} part's footprint must be a rectangle")
            if "base_m" in part:
                try:
                    if not 0 <= float(part["base_m"]) < (float(part.get("eave_m", h)) if form in ROOF_FORMS else h):
                        err(f"{name}: base_m must lie in 0 <= base_m < the top of its walls")
                except (TypeError, ValueError):
                    err(f"{name}: base_m must be a number")
                if form == "platform" or bridge:
                    err(f"{name}: base_m is not for a {form!r} part")
                if not part.get("base_source"):
                    err(f"{name}: base_m needs base_source (where the underside's height comes from)")
            if "windows" in part:
                w = part["windows"]
                if not isinstance(w, dict) or set(w) != set(WINDOW_FIELDS) or not w["basis"]:
                    err(f"{name}: windows needs exactly {WINDOW_FIELDS}")
                elif not (0 < w["width_m"] < w["bay_m"] and 0 < w["height_m"] * w["rows"] < h and int(w["rows"]) == w["rows"]):
                    err(f"{name}: windows do not fit their bays and rows")
            if "material" in part:
                if part["material"] not in MATERIALS:
                    err(f"{name}: material {part['material']!r} not one of {MATERIALS}")
                if not str(part.get("material_source", "")).startswith("http") or not part.get("material_note"):
                    err(f"{name}: material needs material_source (a url) and material_note (what the source says)")
            if "roof_material" in part:
                if part["roof_material"] not in ROOF_MATERIALS:
                    err(f"{name}: roof_material {part['roof_material']!r} not one of {ROOF_MATERIALS}")
                if not str(part.get("roof_material_source", "")).startswith("http") or not part.get("roof_material_note"):
                    err(f"{name}: roof_material needs roof_material_source (a url) and roof_material_note")
            starts.append(ps); ends.append(pe); geoms.append(g)
        if starts:
            if abs(min(starts) - s) > 1e-6:
                err(f"landmark {lid}: start_year {s} but its earliest part starts {min(starts)}")
            if abs(max(ends) - t) > 1e-6:
                err(f"landmark {lid}: end_year {t} but its latest part ends {max(ends)}")
            fp = gpd.GeoSeries(geoms, crs=config.CRS_OUT).to_crs(config.CRS_WORK).union_all()
            anchor = gpd.GeoSeries.from_xy([float(r["lon"])], [float(r["lat"])], crs=config.CRS_OUT).to_crs(config.CRS_WORK).iloc[0]
            d_m = fp.distance(anchor) * config.FT_TO_M
            if d_m > config.LANDMARK_ANCHOR_MAX_M:
                err(f"landmark {lid}: lon/lat is {d_m:.0f} m from its footprint")
    for f in sorted((MANUAL / "landmarks").glob("*.geojson")):
        if f.resolve() not in referenced:
            warn(f"data/manual/landmarks/{f.name} is not referenced by content/landmarks.csv")


def summary(parts: pd.DataFrame) -> str:
    return f"{len(parts)} parts of {parts['id'].nunique()} landmarks"
