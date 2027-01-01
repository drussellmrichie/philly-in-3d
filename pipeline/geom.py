"""Geometry helpers shared by export and network: rings and triangle meshes in scene meters."""
from __future__ import annotations

import geopandas as gpd
import mapbox_earcut
import numpy as np
import shapely
from shapely.geometry import MultiPolygon, Polygon
from shapely.geometry.polygon import orient

from . import config
from .binio import lonlat_to_scene


def to_scene_xy(geoms: gpd.GeoSeries) -> gpd.GeoSeries:
    """Project any CRS to lon/lat and then to scene meters (as plain xy shapely geometries)."""
    ll = geoms.to_crs(config.CRS_OUT)
    # shapely.transform applies a function to the coordinate array
    def f(coords: np.ndarray) -> np.ndarray:
        x, y = lonlat_to_scene(coords[:, 0], coords[:, 1])
        return np.column_stack([x, y])
    return gpd.GeoSeries(shapely.transform(ll.values, f), crs=None)


def open_courtyards(p: Polygon, min_m2: float, min_width_m: float) -> np.ndarray | None:
    """The outline of `p` (clockwise, closed) led through its courtyards: along a seam from the outline to the courtyard, round it, and back along the
    same seam, so one ring without holes encloses the building and leaves the courtyard out. A seam is the shortest line between two rings, so it is square
    to a wall wherever a wall faces one. Only holes of `min_m2` or more and at least `min_width_m` across are opened; the others stay filled. None where
    there is nothing to open. The ring's first vertex is the outline's own, which tones and hashes start from."""
    holes = [h for h in p.interiors if Polygon(h).area >= min_m2 and not Polygon(h).buffer(-min_width_m / 2).is_empty]
    if not holes:
        return None
    p = orient(p, sign=-1.0)                                # the outline clockwise, courtyards counterclockwise
    want = {shapely.normalize(Polygon(h)).wkb for h in holes}
    left = [h for h in p.interiors if shapely.normalize(Polygon(h)).wkb in want]
    ring = [tuple(c[:2]) for c in p.exterior.coords[:-1]]   # open; `seam[v]` says whether the edge from v on is a seam
    seam = [False] * len(ring)
    joined = [p.exterior]

    def at(r: list, s: list | None, q: tuple) -> int:
        """The index of point q in open ring r, put in on the edge it lies on where no vertex is near."""
        a = np.asarray(r)
        d = np.hypot(*(a - q).T)
        taken = np.array([s[k] or s[k - 1] for k in range(len(r))]) if s is not None else np.zeros(len(r), bool)
        d = np.where(taken, np.inf, d)                      # two seams at one vertex could cross there
        if d.min() < 0.3:
            return int(d.argmin())
        b = np.roll(a, -1, axis=0) - a
        ln = np.maximum(np.hypot(*b.T), 1e-6)
        off = np.minimum(0.5, ln / 3) / ln                   # and this far from one, along the wall
        t = np.clip(((q - a) * b).sum(1) / ln ** 2, np.where(taken, off, 0), 1 - np.where(np.roll(taken, -1), off, 0))
        e = np.hypot(*(a + b * t[:, None] - q).T)
        if s is not None:
            e = np.where(s, np.inf, e)
        k = int(e.argmin())
        r.insert(k + 1, tuple(a[k] + b[k] * t[k]))
        if s is not None:
            s.insert(k + 1, False)
        return k + 1

    while left:
        k, j = min(((i, m) for i in range(len(left)) for m in range(len(joined))), key=lambda x: left[x[0]].distance(joined[x[1]]))
        h = left.pop(k)
        a, b = np.asarray(shapely.shortest_line(joined[j], h).coords)[:, :2]
        yard = [tuple(c[:2]) for c in h.coords[:-1]]
        v = at(ring, seam, tuple(a))
        w = at(yard, None, tuple(b))
        yard = yard[w:] + yard[:w]
        # ring .. v | yard from w round to w | v again, and on
        ring[v + 1:v + 1] = [*yard, yard[0], ring[v]]
        seam[v:v + 1] = [True, *[False] * len(yard), True, seam[v]]
        joined.append(h)
    return np.asarray([*ring, ring[0]])


def seams(pos: np.ndarray, starts: np.ndarray) -> np.ndarray:
    """Per vertex, whether the edge from it to the next is a seam (open_courtyards): the same ring runs back along it."""
    xy = np.asarray(pos, dtype="float32").reshape(-1, 2)
    st = np.asarray(starts, dtype=np.int64)
    ring = np.repeat(np.arange(len(st) - 1), np.diff(st))
    out = np.zeros(len(xy), dtype=bool)
    edge = np.ones(len(xy), dtype=bool)
    edge[st[1:] - 1] = False
    v = np.flatnonzero(edge)
    a, b = xy[v], xy[v + 1]
    v, a, b = (q[(a != b).any(1)] for q in (v, a, b))
    fwd = (a[:, 0] < b[:, 0]) | ((a[:, 0] == b[:, 0]) & (a[:, 1] < b[:, 1]))
    lo, hi = np.where(fwd[:, None], a, b), np.where(fwd[:, None], b, a)
    order = np.lexsort((fwd, hi[:, 1], hi[:, 0], lo[:, 1], lo[:, 0], ring[v]))
    key = np.column_stack([ring[v].astype("float64"), lo, hi])[order]
    twin = (key[1:] == key[:-1]).all(1) & (fwd[order][1:] != fwd[order][:-1])
    out[v[order][1:][twin]] = True
    out[v[order][:-1][twin]] = True
    return out


def exterior_rings(polys: np.ndarray, simplify_m: float = 0.3, courtyards: np.ndarray | bool = False) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Exterior rings of (Multi)Polygons in scene meters, CW, closed. With `courtyards` (for all, or one flag per polygon), a building's outline is led
    through its courtyards (open_courtyards; config.COURTYARD_MIN_M2); otherwise holes are filled. Either way each polygon gives one ring.
    Returns positions (float32, flat xy), startIndices (uint32, len n+1), source_index (int32 per output polygon)."""
    pos_chunks: list[np.ndarray] = []
    starts = [0]
    src = []
    n = 0
    for i, g in enumerate(polys):
        if g is None or g.is_empty:
            continue
        parts = g.geoms if isinstance(g, MultiPolygon) else [g]
        for p in parts:
            if not isinstance(p, Polygon) or p.is_empty:
                continue
            if simplify_m > 0:
                p = p.simplify(simplify_m, preserve_topology=True)
            if p.is_empty or p.area <= 0:
                continue
            yards = bool(np.ndim(courtyards) and courtyards[i]) or courtyards is True
            c = open_courtyards(p, config.COURTYARD_MIN_M2, config.COURTYARD_MIN_WIDTH_M) if yards and p.interiors else None
            if c is None:
                c = orient(p, sign=-1.0).exterior.coords   # clockwise exterior
            c = np.asarray(c, dtype="float32")[:, :2]
            if len(c) < 4:
                continue
            pos_chunks.append(c)
            n += len(c)
            starts.append(n)
            src.append(i)
    positions = np.concatenate(pos_chunks) if pos_chunks else np.zeros((0, 2), dtype="float32")
    return positions.reshape(-1).astype("float32"), np.asarray(starts, dtype="uint32"), np.asarray(src, dtype="int32")


def triangulate(polys: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Triangle mesh for flat (Multi)Polygons with holes. Returns positions (float32 flat xy) and
    triangle indices (uint32). Used for water and parks, rendered with a SimpleMeshLayer-free trick:
    each triangle becomes its own polygon in a SolidPolygonLayer (see export of 'tri' layers)."""
    verts: list[np.ndarray] = []
    tris: list[np.ndarray] = []
    base = 0
    for g in polys:
        if g is None or g.is_empty:
            continue
        parts = g.geoms if isinstance(g, MultiPolygon) else [g]
        for p in parts:
            if not isinstance(p, Polygon) or p.is_empty:
                continue
            rings = [np.asarray(p.exterior.coords[:-1], dtype="float64")]
            rings += [np.asarray(r.coords[:-1], dtype="float64") for r in p.interiors]
            rings = [r for r in rings if len(r) >= 3]
            if not rings:
                continue
            v = np.concatenate(rings)
            ring_ends = np.cumsum([len(r) for r in rings]).astype("uint32")
            t = mapbox_earcut.triangulate_float64(v, ring_ends)
            if len(t) == 0:
                continue
            verts.append(v.astype("float32"))
            tris.append(np.asarray(t, dtype="uint32") + base)
            base += len(v)
    if not verts:
        return np.zeros(0, dtype="float32"), np.zeros(0, dtype="uint32")
    return np.concatenate(verts).reshape(-1), np.concatenate(tris)


def tris_as_polygons(positions: np.ndarray, tris: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Expand a triangle mesh into closed 3-point polygons (4 vertices each) for SolidPolygonLayer binary input."""
    xy = positions.reshape(-1, 2)
    t = tris.reshape(-1, 3)
    quad = np.stack([xy[t[:, 0]], xy[t[:, 1]], xy[t[:, 2]], xy[t[:, 0]]], axis=1)  # (n, 4, 2)
    starts = (np.arange(len(t) + 1) * 4).astype("uint32")
    return quad.reshape(-1).astype("float32"), starts


def paths(lines: np.ndarray, simplify_m: float = 0.5) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(Multi)LineStrings in scene meters -> positions (float32 flat), startIndices (uint32), source index."""
    chunks, starts, src = [], [0], []
    n = 0
    for i, g in enumerate(lines):
        if g is None or g.is_empty:
            continue
        parts = g.geoms if g.geom_type == "MultiLineString" else [g]
        for ln in parts:
            if simplify_m > 0:
                ln = ln.simplify(simplify_m, preserve_topology=False)
            c = np.asarray(ln.coords, dtype="float32")
            if len(c) < 2:
                continue
            chunks.append(c)
            n += len(c)
            starts.append(n)
            src.append(i)
    positions = np.concatenate(chunks) if chunks else np.zeros((0, 2), dtype="float32")
    return positions.reshape(-1).astype("float32"), np.asarray(starts, dtype="uint32"), np.asarray(src, dtype="int32")


def ring_triangles(xy: np.ndarray, starts: np.ndarray, step: float | None = None) -> tuple[np.ndarray, np.ndarray]:
    """The roof triangles of each ring of a layer drawn by SolidPolygonLayer (the buildings; DESIGN.md 14.1), so the
    page hands them to deck.gl and skips its own triangulation. Returns the triangles' vertex indices, local to their
    ring (uint16, three per triangle, ring after ring), and each ring's count of indices (uint16).

    `xy` are the positions as written (flat or (n, 2)); with `step`, they are first rounded as the delta-varint codec
    rounds them (binio.encode_delta_varint), so the rings triangulated are the ones the page decodes. A ring is passed
    whole, its closing vertex included, as deck.gl passes it (solid-polygon-layer, `_normalize: false`). Where this
    earcut (mapbox-earcut, C++) cuts a ring along other diagonals than deck.gl's (earcut.js), both cover the same roof."""
    p = np.asarray(xy, dtype="float64").reshape(-1, 2)
    if step:
        p = (np.round(p / step) * step).astype("float32").astype("float64")
    else:
        p = p.astype("float32").astype("float64")
    st = np.asarray(starts, dtype=np.int64)
    if len(st) > 1 and int(np.diff(st).max()) > 0xFFFF:
        raise ValueError("ring_triangles: a ring has more vertices than a uint16 index reaches")
    tris: list[np.ndarray] = []
    count = np.zeros(len(st) - 1, dtype="uint16")
    for i in range(len(st) - 1):
        r = p[st[i]:st[i + 1]]
        if len(r) < 3:
            continue
        t = mapbox_earcut.triangulate_float64(r, np.array([len(r)], dtype="uint32"))
        count[i] = len(t)
        tris.append(t)
    out = np.concatenate(tris).astype("uint16") if tris else np.zeros(0, dtype="uint16")
    return out, count


def triangle_arrays(pos: np.ndarray, starts: np.ndarray, step: float | None = None) -> dict[str, tuple]:
    """`triangles` and `triangleCount` for write_layer (ring_triangles)."""
    tri, count = ring_triangles(pos, starts, step)
    return {"triangles": (tri, 1), "triangleCount": (count, 1)}


TRIANGLES_META = ("per ring, its roof triangles: `triangles` holds vertex indices local to the ring, three per "
                  "triangle, ring after ring; `triangleCount` each ring's count of them (pipeline/geom.py ring_triangles)")


def triangle_rows(count: np.ndarray, keep: np.ndarray) -> np.ndarray:
    """The rows of `triangles` that belong to the rings kept (`keep`: a boolean per ring)."""
    return np.repeat(np.asarray(keep, dtype=bool), np.asarray(count, dtype=np.int64))
