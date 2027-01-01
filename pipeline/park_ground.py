"""The look of open ground in parks (meadow, marsh, and the ground cleared at FDR Park): docs/design/network.md, Open ground.

OpenStreetMap's outlines and the traced ones are exact lines round one flat tone, which no field or marsh is. Here:

- `soft` gives each a loose edge: the outline wanders by a metre or two, and the tone comes in over a few metres, by
  see-through copies one inside the other (# heuristic: the ground there grades, and no source says over how far);
- `patches` breaks the tone up where the City's 2025 aerial photo shows it lighter and darker: the photo's brightness,
  smoothed over several metres, against the mean of the same field. The places are measured; how strong they are drawn is a
  # heuristic. Without the photo tiles a field keeps its flat tone;
- `banks` darkens the wet edge of a marsh's channels.

The parameters are config.PARK_GROUND."""
from __future__ import annotations

import numpy as np
import shapely
from pyproj import Transformer

from . import config, park_photo
from .binio import scene_to_lonlat

C = config.PARK_GROUND
SOFT = {"meadow": "meadow_soft", "wetland": "wetland_soft", "cleared": "cleared_soft"}   # the kinds with loose edges


def _wander(ring: np.ndarray) -> np.ndarray:
    """A closed ring moved by a smooth field of the place, so two neighbours that share an edge still share it."""
    x, y = ring[:, 0], ring[:, 1]
    a, (l1, l2) = C["wander_m"], C["wander_len_m"]
    dx = a * (0.6 * np.sin(2 * np.pi * (x + 0.7 * y) / l1 + 1.3) + 0.4 * np.sin(2 * np.pi * (y - 0.6 * x) / l2 + 4.1))
    dy = a * (0.6 * np.sin(2 * np.pi * (y - 0.4 * x) / l1 + 2.2) + 0.4 * np.sin(2 * np.pi * (x + 0.5 * y) / l2 + 0.4))
    return np.column_stack([x + dx, y + dy])


def loosen(g):
    """The outline with its corners rounded and its straight lines made to wander."""
    r = C["round_m"]
    s = g.buffer(-r).buffer(2 * r).buffer(-r)
    if s.is_empty:
        s = g
    return shapely.make_valid(shapely.transform(shapely.segmentize(s.simplify(0.5), C["step_m"]), _wander))


def rounded(g):
    """An outline with its corners cut twice (Chaikin), so a channel mapped with a few points bends as water does. # heuristic: under a metre or two"""
    def ring(r):
        c = np.asarray(r.coords)[:-1]
        for _ in range(2):
            n = np.roll(c, -1, axis=0)
            c = np.stack([0.75 * c + 0.25 * n, 0.25 * c + 0.75 * n], axis=1).reshape(-1, 2)
        return c
    return shapely.make_valid(shapely.MultiPolygon([shapely.Polygon(ring(p.exterior), [ring(i) for i in p.interiors]) for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon"]))


def soft(g, kind: str) -> list[tuple]:
    """[(geometry, kind)] from the outside in: see-through copies, then the field at full tone."""
    s = loosen(g)
    out = [(s.buffer(-d), SOFT[kind]) for d in C["fade_m"][:-1]] + [(s.buffer(-C["fade_m"][-1]), kind)]
    return [(p, k) for p, k in out if not p.is_empty]


def patches(g, minus=None) -> list[tuple]:
    """[(geometry, "shade_dark" or "shade_light")]: where the photo shows the field g (scene metres) darker or lighter than its mean."""
    if g.area < C["patch_field_m2"] or not park_photo.available():
        return []
    from contourpy import FillType, contour_generator
    from scipy.ndimage import gaussian_filter
    inner = g.buffer(-C["fade_m"][-1])
    if minus is not None:
        inner = inner.difference(minus)
    if inner.is_empty:
        return []
    step = C["patch_cell_m"]
    x0, y0, x1, y1 = g.bounds
    xs, ys = np.arange(x0, x1 + step, step), np.arange(y0, y1 + step, step)
    X, Y = np.meshgrid(xs, ys)
    lon, lat = scene_to_lonlat(X.ravel(), Y.ravel())
    c, r = park_photo.to_px(*Transformer.from_crs(4326, config.CRS_WORK, always_xy=True).transform(lon, lat))
    c0, r0 = int(c.min()) - 2, int(r.min()) - 2
    a = park_photo.window(c0, r0, int(c.max()) + 3, int(r.max()) + 3)
    light = gaussian_filter(a.mean(axis=2), 1.5)[(r - r0).astype(int), (c - c0).astype(int)].reshape(X.shape)
    inside = shapely.contains_xy(inner, X.ravel(), Y.ravel()).reshape(X.shape) & (light > 0)
    if inside.sum() < 100:
        return []
    w = gaussian_filter(inside.astype(float), C["patch_smooth_m"] / step)
    v = gaussian_filter(np.where(inside, light, 0.0), C["patch_smooth_m"] / step) / np.maximum(w, 1e-3)   # the mean of the field's own cells
    z = np.where(w > 1e-3, (v - v[inside].mean()) / max(v[inside].std(), 1e-6), 0.0)
    gen = contour_generator(xs, ys, z, fill_type=FillType.OuterOffset)
    out = []
    for kind, lo, hi in (("shade_dark", -99.0, -C["patch_sd"]), ("shade_dark", -99.0, -2 * C["patch_sd"]), ("shade_light", C["patch_sd"], 99.0), ("shade_light", 2 * C["patch_sd"], 99.0)):
        pts, off = gen.filled(lo, hi)
        polys = [shapely.Polygon(p[o[0]:o[1]], [p[a:b] for a, b in zip(o[1:-1], o[2:])]) for p, o in zip(pts, off)]
        if not polys:
            continue
        u = shapely.intersection(shapely.union_all(shapely.make_valid(np.array(polys, dtype=object))), inner).simplify(1.2)
        keep = [q for q in getattr(u, "geoms", [u]) if q.geom_type == "Polygon" and q.area >= C["patch_min_m2"]]
        if keep:
            out.append((shapely.MultiPolygon(keep), kind))
    return out


def banks(marsh, water) -> list[tuple]:
    """The wet edge of the channels in a marsh, darkest at the water."""
    out = []
    for d in C["bank_m"]:
        b = shapely.intersection(shapely.difference(water.buffer(d), water), marsh)
        if not b.is_empty and b.area > 1:
            out.append((b, "shade_dark"))
    return out


def dress(geoms: list, kinds, start, water=None) -> tuple[list, np.ndarray, np.ndarray, np.ndarray]:
    """The areas with each field of SOFT given its loose edge, its patches, and its banks, in place in the drawing order;
    and, for each, the row it came from."""
    G, K, S, R = [], [], [], []
    wet = shapely.union_all(np.array(list(water), dtype=object)) if water is not None and len(water) else shapely.Point()
    for r, (g, k, s) in enumerate(zip(geoms, kinds, start)):
        if k not in SOFT:
            G.append(g); K.append(k); S.append(s); R.append(r)
            continue
        for part in getattr(g, "geoms", [g]):
            if part.geom_type != "Polygon" or part.area < 1:
                continue
            # OpenStreetMap cuts a marsh's channels out of it: with them filled the ground runs under the water, and only its outer edge is loose
            part = shapely.Polygon(part.exterior) if k == "wetland" else part
            near = shapely.intersection(wet, part)
            got = soft(part, k) + patches(part, near.buffer(C["bank_m"][0]) if not near.is_empty else None)
            if k == "wetland" and not near.is_empty:
                got += banks(part, near)
            for q, kk in got:
                G.append(q); K.append(kk); S.append(s); R.append(r)
    return G, np.array(K, dtype=object), np.array(S), np.array(R, int)
