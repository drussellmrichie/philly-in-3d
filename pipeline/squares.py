"""The squares modelled from measurement (data/manual/squares/<id>.yaml, with <id>_trees.csv).

Each file holds one square on its own axes (u, v, metres), with how each part was read. From it this module gives the scene
- the ground: walks, lawns, beds, and water, as polygons (tools/make_squares.py writes them to data/manual/squares.geojson,
  which pipeline/park_paths.py draws over what OpenStreetMap maps there);
- the trees, in place of the survey's tops inside the square's ring (`trees_inside`, pipeline/treetops.py);
- the benches and lamps, in place of OpenStreetMap's (`furniture`, pipeline/park_osm.py).
What stands on the ground (walls, urns, fountains, statues) is the app's near model (app/src/scene/squares/)."""
from __future__ import annotations

import csv
from functools import lru_cache

import numpy as np
import shapely
import yaml
from shapely.geometry import LineString, Point, Polygon, box

from .paths import MANUAL

DIR = MANUAL / "squares"


@lru_cache
def plans() -> dict[str, dict]:
    return {p.stem: yaml.safe_load(p.read_text(encoding="utf-8")) for p in sorted(DIR.glob("*.yaml"))}


def to_lonlat(plan: dict, uv) -> np.ndarray:
    """Points of a square's own axes as longitude and latitude."""
    from pyproj import Transformer
    f = plan["frame"]
    q, a = np.asarray(uv, float).reshape(-1, 2), np.radians(f["turn_deg"])
    x = f["centre"][0] + q[:, 0] * np.cos(a) - q[:, 1] * np.sin(a)
    y = f["centre"][1] + q[:, 0] * np.sin(a) + q[:, 1] * np.cos(a)
    return np.column_stack(Transformer.from_crs(f["crs"], 4326, always_xy=True).transform(x, y))


def to_scene(plan: dict, uv) -> np.ndarray:
    from .binio import lonlat_to_scene
    ll = to_lonlat(plan, uv)
    return np.column_stack(lonlat_to_scene(ll[:, 0], ll[:, 1]))


def turn(plan: dict) -> float:
    """The heading in the scene (radians) of the square's u axis."""
    a, b = to_scene(plan, [[0, 0], [100, 0]])
    return float(np.arctan2(b[1] - a[1], b[0] - a[0]))


def plaza(plan: dict, grow: float = 0.0) -> Polygon:
    """The ground inside the balustrade, or `grow` beyond its middle line."""
    b = plan["balustrade"]
    u = [abs(s[0]) for s in b["straight"]]
    n, s = b["curves"]
    q = shapely.union_all([box(-max(u), s["v"], max(u), n["v"]), Point(0, n["v"]).buffer(n["r"], 24), Point(0, s["v"]).buffer(s["r"], 24)])
    return q.buffer(grow)


def bed(b: dict) -> Polygon:
    """A bed's outline: its four corners, with the ends given in `hollow` curved in by so many metres."""
    r = b["ring"]
    x0, y0, x1, y1 = min(p[0] for p in r), min(p[1] for p in r), max(p[0] for p in r), max(p[1] for p in r)
    g, h = Polygon(r), b.get("hollow", [])
    for side, d in zip(h[::2], h[1::2]):
        half = ((x1 - x0) if side in "ns" else (y1 - y0)) / 2 - 0.5
        rad = (half * half + d * d) / (2 * d)   # the circle through both corners and `d` in at the middle
        cx, cy = {"w": (x0 + d - rad, (y0 + y1) / 2), "e": (x1 - d + rad, (y0 + y1) / 2), "n": ((x0 + x1) / 2, y1 - d + rad), "s": ((x0 + x1) / 2, y0 + d - rad)}[side]
        g = g.difference(Point(cx, cy).buffer(rad, 48))
    return g if g.geom_type == "Polygon" else max(g.geoms, key=lambda p: p.area)


def trees(ident: str) -> list[dict]:
    p = DIR / f"{ident}_trees.csv"
    return [{**r, **{k: float(r[k]) for k in ("u", "v", "height_m", "crown_m")}} for r in csv.DictReader(p.open(encoding="utf-8"))] if p.exists() else []


def ground(ident: str) -> list[tuple[dict, Polygon]]:
    """The square's ground in drawing order, on its own axes: each part's record and one polygon of it."""
    plan, out = plans()[ident], []
    for g in plan["ground"]:
        if "ring" in g:
            q = [Polygon(g["ring"])]
        elif "line" in g:
            q = [LineString(g["line"]).buffer(g["width"] / 2, cap_style="flat", join_style="round")]
        elif "disc" in g:
            q = [Point(g["disc"][:2]).buffer(g["disc"][2], 16)]
        elif "annulus" in g:
            c = Point(g["annulus"][:2])
            q = [c.buffer(g["annulus"][3], 32).difference(c.buffer(g["annulus"][2], 32))]
        elif "bed" in g:
            q = [bed(plan["beds"][g["bed"]])]
        elif "wall_inside" in g:
            q = [plaza(plan, g["wall_inside"])]
        elif "wall_belt" in g:   # outside the curved ends of the plaza's wall
            n, s = plan["balustrade"]["curves"]
            q = [plaza(plan, g["wall_belt"]).difference(box(-99, s["v"] + 14, 99, n["v"] - 14))]
            q = [p for m in q for p in getattr(m, "geoms", [m])]
        elif "pits" in g:
            q = [Point(t["u"], t["v"]).buffer(g["pits"], 8) for t in trees(ident) if t["basis"] == "pit"]
        else:
            raise ValueError(f"{ident}: ground part {g} has no shape")
        out += [(g, p) for p in q]
    return out


def whole(ident: str) -> Polygon:
    """The ground a square's plan covers, on its own axes."""
    return shapely.union_all([p for _, p in ground(ident)]).buffer(0)


def paved(ident: str) -> shapely.Geometry:
    """The square's paving where nothing is laid over it, on its own axes."""
    out = Polygon()
    for g, p in ground(ident):
        out = out.union(p) if g["kind"] == "paved" else out.difference(p)
    return out


OFF_WALK_M = 3.0   # heuristic: a crown's top stands within this of its trunk, so one over a walk is moved off it by up to so much


def _off_walks(ident: str, xy: np.ndarray) -> np.ndarray:
    """Tops over the square's paving moved to the nearest ground beside it, where that is near."""
    plan, xy = plans()[ident], xy.copy()
    ring = lambda g: to_scene(plan, g.coords)
    walks = shapely.union_all([Polygon(ring(p.exterior), [ring(r) for r in p.interiors]) for p in getattr(paved(ident), "geoms", [paved(ident)])])
    grass = outlines()[ident].difference(walks.buffer(0.5))
    for i in np.flatnonzero(shapely.contains_xy(walks, xy[:, 0], xy[:, 1])):
        a, b = shapely.get_coordinates(shapely.shortest_line(Point(xy[i]), grass))
        if np.hypot(*(b - a)) <= OFF_WALK_M:
            xy[i] = b
    return xy


def _region(ident: str, ring) -> Polygon:
    return Polygon(to_scene(plans()[ident], ring))


def trees_inside(x: np.ndarray, y: np.ndarray, ht: np.ndarray, wd: np.ndarray) -> tuple[np.ndarray, ...]:
    """The survey's tops with each square's measured trees in place of those inside its `trees` ring (scene metres)."""
    for ident, plan in plans().items():
        t = trees(ident)
        if not t or "trees" not in plan:
            continue
        out = ~shapely.contains_xy(_region(ident, plan["trees"]["region"]), x, y)
        p = to_scene(plan, [[r["u"], r["v"]] for r in t])
        print(f"treetops: {plan['name']}: {len(t)} measured trees in place of {int((~out).sum())} tops")
        rest = _off_walks(ident, np.column_stack([x[out], y[out]]))
        x, y = np.concatenate([rest[:, 0], p[:, 0]]), np.concatenate([rest[:, 1], p[:, 1]])
        ht, wd = np.concatenate([ht[out], [r["height_m"] for r in t]]), np.concatenate([wd[out], [r["crown_m"] for r in t]])
    return x, y, ht, wd


def seats(plan: dict) -> np.ndarray:
    """The benches on the square's own axes: u, v, and the way each faces (radians from u)."""
    b, out = plan["benches"], []
    for p, q, n, deg in b.get("rows", []):
        out += [[*(np.asarray(p) + (np.asarray(q) - p) * i / (n - 1)), np.radians(deg)] for i in range(n)]
    for r, a, z, n, way in b.get("circles", []):
        for t in np.radians(np.linspace(a, z, n)):
            out.append([r * np.cos(t), r * np.sin(t), t if way > 0 else t + np.pi])
    out += [[u, v, np.radians(d)] for u, v, d in b.get("single", [])]
    return np.array(out, float).reshape(-1, 3)


def furniture(ident: str) -> dict[str, list[list[float]]]:
    """The square's benches (x, y, heading, length over the drawn bench's) and lamps (x, y, heading), in scene metres."""
    plan = plans()[ident]
    s, a = seats(plan), turn(plan)
    p = to_scene(plan, s[:, :2])
    lamps = to_scene(plan, plan["lamps"]["at"])
    return {"bench": [[round(float(x), 2), round(float(y), 2), round(float((h + a) % (2 * np.pi)), 3), round(plan["benches"]["length"] / BENCH_M, 3)] for (x, y), h in zip(p, s[:, 2])],
            "lamp": [[round(float(x), 2), round(float(y), 2), 0.0] for x, y in lamps]}


BENCH_M = 1.8   # the drawn bench's length (app/src/scene/streetsMeshes.ts)


def outlines() -> dict[str, Polygon]:
    """Each square's ground in scene metres: OpenStreetMap's furniture and statues inside it are left out."""
    return {k: _region(k, whole(k).convex_hull.exterior.coords) for k in plans()}
