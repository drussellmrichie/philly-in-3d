"""Where park benches, lamps, and picnic tables stand against the walks the scene draws (docs/design/network.md, Park furniture).

OpenStreetMap's points come from phones and from tracing, so many lie a few metres off the walk they belong to, on it, or
out on the lawn, and few benches say which way they face. The rule, each distance in config.PARK_FURNITURE (# heuristic):

- What stands within `nudge_m` of the edge of the drawn paving goes to that edge: a bench just off a walk, facing it, or, on
  paving too wide to be a walk, just inside its edge with its back to it. Two that come to the same place are set side by side.
- A bench's `direction` tag settles which way it faces along that line: toward the walk or away from it (over a creek). A tag
  that says neither is kept as it is.
  A bench with a tag was mapped with more care, so it moves `nudge_tagged_m` at most.
- A bench in a play area or a court, or nearer one than a walk, stays where it is and faces the middle of it.
- A bench farther off stays where it is too, and faces the play area, court, or ball field within `watch_m`, else any walk OpenStreetMap maps within it, drawn or not (a street's sidewalk).
- An untagged bench with none of these near it is left out: nothing says what it faces.

`faults` counts what the rule forbids, so that a run says when any is left (tests/test_park_seats.py, reports/park_furniture.md)."""
from __future__ import annotations

import numpy as np
import shapely

from . import config

PAVED = ("paved", "brick", "stone")
# the areas drawn over paving that take it away again; the see-through dressings (park_ground) are not among them
OPEN = ("lawn", "meadow", "wetland", "planting", "earth", "sand", "field", "court", "track", "playground", "water", "channel", "pool", "still_water")


class Paving:
    """The drawn paving of the parks: the walks at their widths, and the paved areas less what is drawn over them."""

    def __init__(self, walks: np.ndarray, areas: np.ndarray, kinds: np.ndarray):
        self.walks, self.areas, self.kinds = walks, areas, np.asarray(kinds, dtype=object)
        self.walk_tree, self.area_tree = shapely.STRtree(walks), shapely.STRtree(areas)

    def around(self, p: shapely.Point, r: float) -> shapely.Geometry:
        """The paving within r of a point. The areas are in drawing order; the walks are drawn over them."""
        box = shapely.box(p.x - r, p.y - r, p.x + r, p.y + r)
        out = shapely.Polygon()
        near = np.sort(self.area_tree.query(box, predicate="intersects"))
        run: list = []   # pieces of one sort in a row, joined at once
        paved = None
        for i in [*near, None]:
            k = None if i is None else self.kinds[i] in PAVED if self.kinds[i] in PAVED + OPEN else paved
            if run and k != paved:
                u = shapely.union_all(run)
                out = out.union(u) if paved else out.difference(u)
                run = []
            if i is not None and self.kinds[i] in PAVED + OPEN:
                run.append(self.areas[i])
                paved = k
        g = self.walks[self.walk_tree.query(box, predicate="intersects")]
        out = shapely.union_all([out, *g]) if len(g) else out
        return out.buffer(0.05).buffer(-0.05).intersection(box)   # closes the hairlines between an area's triangles


def _edge(paving: shapely.Geometry, p: shapely.Point, r: float) -> shapely.Geometry:
    """The paving's edge near p, without the cut of the window it was read in."""
    return paving.boundary.difference(shapely.box(p.x - r, p.y - r, p.x + r, p.y + r).boundary.buffer(0.01))


def _turn(a: float, b: float) -> float:
    return abs((a - b + np.pi) % (2 * np.pi) - np.pi)


def _at_edge(paving: shapely.Geometry, edge: shapely.Geometry, at: shapely.Point, off: float, inside: float, wide: float):
    """(x, y, heading toward the paving) of a thing at the point of the edge nearest `at`, or None where the edge has no clear side."""
    q = shapely.get_coordinates(shapely.shortest_line(edge, at))[0]
    # the way across the edge, over a metre of it, so that a joint in the outline does not turn the bench
    c = shapely.get_coordinates(edge.intersection(shapely.Point(q).buffer(1.0)))
    if len(c) < 2:
        return None
    v = np.linalg.svd(c - c.mean(0), full_matrices=False)[2][0]
    n = np.array([-v[1], v[0]])
    a, b = (paving.contains(shapely.Point(q + s * 0.4 * n)) for s in (1, -1))
    if a == b:
        return None
    n = n if a else -n
    deep = paving.contains(shapely.Point(q + wide * n)) and paving.contains(shapely.Point(q + 0.5 * wide * n))
    o = inside if deep else -off
    return q[0] + o * n[0], q[1] + o * n[1], float(np.arctan2(n[1], n[0]) % (2 * np.pi))


def place(kind: str, pts: np.ndarray, tagged: np.ndarray, paving: Paving, watch: np.ndarray, ways: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(x and y, heading, how) of each point of one kind: how is `edge` (put at the paving's edge), `watch` or `way` (turned to
    a play area, court, or field, or to a way), `tag`, `kept`, or `out`."""
    C = config.PARK_FURNITURE
    off, inside = C["off_m"][kind], C["inside_m"][kind]
    xy, head, how = shapely.get_coordinates(pts).copy(), np.where(np.isfinite(tagged), tagged, 0.0), np.full(len(pts), "kept", dtype=object)
    R = C["nudge_m"][kind] + 6.0
    wt, yt = shapely.STRtree(watch), shapely.STRtree(ways)
    taken: list[tuple[float, float]] = []
    gap = C["gap_m"][kind]
    clear = lambda h: all(np.hypot(h[0] - x, h[1] - y) >= gap for x, y in taken)
    for i, p in enumerate(pts):
        g = paving.around(p, R)
        e = _edge(g, p, R) if not g.is_empty else g
        d = e.distance(p) if not e.is_empty else np.inf
        spot = None
        if d <= _reach(kind, tagged[i]) and not (kind == "bench" and _watching(p, tagged[i], d, watch, wt)):
            free = shapely.Point(xy[i])
            for s in np.arange(0, 6.1, 0.3):   # the nearest clear stretch of the edge, either way along it
                ring = e.intersection(free.buffer(d + s + 0.02))
                for part in shapely.get_parts(ring):
                    for q in shapely.points(shapely.get_coordinates(shapely.segmentize(part, 0.5))) if s else [free]:
                        h = _at_edge(g, e, q, off, inside, C["wide_m"])
                        if h and clear(h) and _stands(kind, h, g, inside):
                            spot = h
                            break
                    if spot:
                        break
                if spot:
                    break
        if spot:
            xy[i], how[i] = spot[:2], "edge"
            toward = spot[2]
            t = tagged[i]
            if not np.isfinite(t) or _turn(t, toward) < np.pi / 4:
                head[i] = toward
            elif _turn(t, toward) > 3 * np.pi / 4:
                head[i] = (toward + np.pi) % (2 * np.pi)
        elif kind == "bench" and np.isfinite(tagged[i]):
            how[i] = "tag"
        elif kind == "bench":
            for tree, what, name in ((wt, watch, "watch"), (yt, ways, "way")):
                j = tree.query_nearest(p, max_distance=C["watch_m"], all_matches=False)
                if len(j):
                    a = what[j[0]]
                    c = a.centroid if name == "watch" else shapely.Point(shapely.get_coordinates(shapely.shortest_line(p, a))[1])
                    if c.distance(p) > 0.3:
                        head[i], how[i] = np.arctan2(c.y - p.y, c.x - p.x) % (2 * np.pi), name
                        break
            else:
                how[i] = "out"
        if how[i] != "out":
            taken.append(tuple(xy[i]))
    return xy, head, how


def _reach(kind: str, tagged: float) -> float:
    C = config.PARK_FURNITURE
    return C["nudge_tagged_m"] if kind == "bench" and np.isfinite(tagged) else C["nudge_m"][kind]


def _watching(p: shapely.Point, tagged: float, d: float, watch: np.ndarray, tree: shapely.STRtree) -> bool:
    """Whether an untagged bench belongs to a play area, court, or field rather than to a walk whose edge is d away."""
    if np.isfinite(tagged) or not len(watch):
        return False
    j = tree.query_nearest(p, max_distance=config.PARK_FURNITURE["watch_m"], all_matches=False)
    return len(j) > 0 and watch[j[0]].distance(p) < d and d > 1.0


def _stands(kind: str, h, paving: shapely.Geometry, inside: float) -> bool:
    """Whether a thing beside a walk is clear of every walk, and one on a plaza is well inside its edge."""
    p = shapely.Point(h[0], h[1])
    return paving.distance(p) > 0.15 or (paving.contains(p) and not _in_way(p, paving, inside))


def _in_way(p: shapely.Point, paving: shapely.Geometry, inside: float) -> bool:
    """Whether a thing on the paving stands in a walk, or over a plaza's edge."""
    half = config.PARK_FURNITURE["wide_m"] / 2
    plaza = paving.buffer(-(half - 0.1))
    return paving.boundary.distance(p) < inside - 0.2 or plaza.is_empty or plaza.distance(p) > half


def faults(kind: str, xy: np.ndarray, head: np.ndarray, tagged: np.ndarray, how: np.ndarray, paving: Paving, watch: np.ndarray) -> dict[str, np.ndarray]:
    """What is wrong with the furniture as drawn, by fault: `in a walk` (standing in the way), `off its walk` (within the nudge but
    not at the edge), and for benches `faces nothing` (untagged, with no paving, play area, or way ahead of it)."""
    C = config.PARK_FURNITURE
    n = len(xy)
    wt = shapely.STRtree(watch)
    out = {"in a walk": np.zeros(n, bool), "off its walk": np.zeros(n, bool), "faces nothing": np.zeros(n, bool)}
    for i in range(n):
        if how[i] == "out":
            continue
        p = shapely.Point(xy[i])
        g = paving.around(p, C["nudge_m"][kind] + 6.0)
        e = _edge(g, p, C["nudge_m"][kind] + 6.0) if not g.is_empty else g
        d = e.distance(p) if not e.is_empty else np.inf
        on = not g.is_empty and g.contains(p)
        out["in a walk"][i] = on and _in_way(p, g, C["inside_m"][kind])
        out["off its walk"][i] = not on and C["off_m"][kind] + 0.35 < d <= _reach(kind, tagged[i]) and not (
            kind == "bench" and _watching(p, tagged[i], d, watch, wt))
        if kind == "bench" and not np.isfinite(tagged[i]) and how[i] != "way":
            v = np.array([np.cos(head[i]), np.sin(head[i])])
            ahead = shapely.LineString([xy[i] + 0.4 * v, xy[i] + 2.5 * v])
            far = shapely.LineString([xy[i], xy[i] + (C["watch_m"] + 5) * v])
            out["faces nothing"][i] = (g.is_empty or not g.intersects(ahead)) and not len(wt.query(far, predicate="intersects"))
    return out
