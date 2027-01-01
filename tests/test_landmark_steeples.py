"""Steeples, domes, and towers stand on the roof below them: no daylight shows between a raised part and what is under it."""
import re

import numpy as np
import pytest
import shapely

from pipeline import landmarks
from pipeline.binio import lonlat_to_scene

UPPER = re.compile(r"tower|steeple|belfry|spire|dome|drum|lantern|cupola|turret|cap\b|cross|crest", re.I)
OVERHANGS = {("old-trinity", "cap")}      # looked at and left: a cap wider than the spire's tip it sits on, as built
SIDEWAYS = re.compile(r"window|clock|louver", re.I)      # fixed to the side of a part, not standing on one
CLOSE_M, OPEN_SHARE = 0.12, 0.1     # a joint this fine is not seen; daylight under less of the foot than this is a corner of a roof


def scene(g):
    return shapely.transform(g, lambda c: np.column_stack(lonlat_to_scene(c[:, 0], c[:, 1])))


def tops(part, g, pts):
    """The height of a part's top over points, -inf where it is not."""
    z = np.full(len(pts), -np.inf)
    inside = shapely.contains_xy(g.buffer(0.02), pts[:, 0], pts[:, 1])
    if part.get("form") not in landmarks.ROOF_FORMS:
        z[inside] = float(part["height_m"])
        return z
    z[inside] = float(part["eave_m"])
    for _, q, n in landmarks.loft_faces(part) if part["form"] == "loft" else landmarks.rect_faces(part):
        if n[2] >= 0.02:
            q = np.array(q)
            i = shapely.contains_xy(shapely.Polygon(q[:, :2]).buffer(0.02), pts[:, 0], pts[:, 1])
            z[i] = np.maximum(z[i], q[0, 2] - (pts[i] - q[0, :2]) @ np.array(n[:2]) / n[2])
    if part["form"] == "loft" and part.get("top"):             # a flat top, which has no sloping face
        cap = scene(shapely.Polygon([q[:2] for q in part["top"]]).buffer(0))
        i = shapely.contains_xy(cap, pts[:, 0], pts[:, 1])
        z[i] = np.maximum(z[i], min(q[2] for q in part["top"]))
    return z


def daylight(parts, i, shapes):
    """The widest gap under the foot of part i over the parts that carry it, or 0 where its foot is closed. A part carries it
    where it reaches the foot somewhere, so a cornice may stand out past the walls under it."""
    p, g, base = parts[i], shapes[i], float(parts[i]["base_m"])
    x0, y0, x1, y1 = g.bounds
    h = max(0.1, min(0.5, (x1 - x0) / 12, (y1 - y0) / 12))
    pts = np.stack(np.meshgrid(np.arange(x0 + h / 2, x1, h), np.arange(y0 + h / 2, y1, h)), -1).reshape(-1, 2)
    pts = pts[shapely.contains_xy(g, pts[:, 0], pts[:, 1])]
    z, under = np.zeros(len(pts)), np.zeros(len(pts), bool)
    for j, q in enumerate(parts):
        b = float(q.get("base_m") or 0)
        if j != i and q["end_year"] > p["start_year"] and q["start_year"] < p["end_year"] and (b < base or (b == base and q["height_m"] > base)):
            t = tops(q, shapes[j], pts)
            z = np.maximum(z, t)
            if q["height_m"] >= base - CLOSE_M:
                under |= t > -np.inf
    if not under.any():
        return float((base - z).min())
    gap = (base - z)[under]
    return float(gap[gap > CLOSE_M].max()) if (gap > CLOSE_M).mean() > OPEN_SHARE else 0.0


def test_a_belfry_over_a_ridge_shows_daylight_at_its_sides():
    ll = lambda x0, x1, y0, y1: shapely.box(-75.15 + x0 * 1e-5, 39.95 + y0 * 1e-5, -75.15 + x1 * 1e-5, 39.95 + y1 * 1e-5)   # noqa: E731
    life = {"start_year": 1700.0, "end_year": 9999.0}
    parts = [{"part": "tower", "geometry": ll(0, 14, -4, 4), "form": "gable", "eave_m": 9.0, "height_m": 12.0, "base_m": 0, **life},
             {"part": "belfry", "geometry": ll(1, 5, -2, 2), "height_m": 15.0, "base_m": 11.5, **life}]
    shapes = [scene(p["geometry"]) for p in parts]
    assert daylight(parts, 1, shapes) > 0.5
    parts[1]["base_m"] = 10.0
    assert daylight(parts, 1, shapes) == 0.0


@pytest.mark.parametrize("row", [r for r in landmarks.load_rows() if landmarks.footprint_path(r)], ids=lambda r: r["id"])
def test_steeples_domes_and_towers_stand_on_what_is_below_them(row):
    parts = [p for p in landmarks.read_parts(landmarks.footprint_path(row)) if p.get("form") not in landmarks.BRIDGE_FORMS]
    shapes = [scene(p["geometry"]) for p in parts]
    gaps = {p["part"]: round(d, 2) for i, p in enumerate(parts)
            if float(p.get("base_m") or 0) > 0 and UPPER.search(p["part"]) and not SIDEWAYS.search(p["part"]) and (row["id"], p["part"]) not in OVERHANGS and (d := daylight(parts, i, shapes))}
    assert not gaps
