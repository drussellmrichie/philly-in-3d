"""Checks of the retaining walls beside opened trenches (pipeline/portals.py), as the scene draws them. Part of
`uv run pipeline road-checks` (pipeline/road_checks.py), which holds the world they read and the ratchet.

- wall_bend: a wall that wanders. A wall that follows its road turns with it; one that follows the cells of the 5 m ground
  turns back and forth. The measure is the turning that comes to nothing, in degrees per 100 m of wall: the sum of the turns'
  sizes less the size of their sum;
- wall_road: a wall standing in a carriageway or on a track that is drawn through it, in the trench or at its top;
- head_road: a portal's headwall, its mass, or its dark opening standing across an open carriageway or track: the street
  beside the one that goes into the tunnel ends at a wall. The measure is how much of the road's width it shuts."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree

from . import config

C = config.WALL_CHECKS


@dataclass
class Wall:
    """One run of wall: its inner and outer edges, a point per station, and per piece between two its drawn bottom and top."""
    portal: int
    inner: np.ndarray
    outer: np.ndarray
    bottom: np.ndarray
    top: np.ndarray


def walls_of(meta: dict, exag: float) -> list[Wall]:
    """The walls of tunnel_portals.json: its illustrative four-cornered boxes a station long, each running on from the last."""
    xy = np.array(meta["xy"], float).reshape(-1, 2)
    bot, top = (np.array(meta[k], float).reshape(-1, 2) @ [exag, 1.0] for k in ("bot", "top"))
    rise, si, runs, last = np.array(meta["top"], float).reshape(-1, 2)[:, 1], meta["si"], [], None
    for i in range(meta["count"]):
        s = slice(si[i], si[i + 1])
        r = xy[s]
        wall = meta["lvl"][i] == 1 and len(r) == 4 and rise[s.start] in (config.PORTAL["parapet_m"], -config.PORTAL["wall_clear_m"])
        if not wall or not 0.5 < np.hypot(*(r[1] - r[0])) / config.PORTAL["station_m"] < 2.0:
            last = None
            continue
        if last is None or meta["portal"][i] != last[0] or np.hypot(*(last[1][-1] - r[0])) > 0.05:
            last = (meta["portal"][i], [r[0]], [r[3]], [], [])
            runs.append(last)
        last[1].append(r[1]); last[2].append(r[2]); last[3].append(bot[s].min()); last[4].append(top[s].max())
    return [Wall(p, *(np.array(v) for v in rest)) for p, *rest in runs]


@dataclass
class Head:
    """One box of a portal's head (its mass, facing, parapet, or opening): its plan, and its drawn bottom and top."""
    portal: int
    xy: np.ndarray
    bottom: float
    top: float
    opening: bool = False


def heads_of(meta: dict, exag: float) -> list[Head]:
    """Every box of tunnel_portals.json that is not a piece of retaining wall: a wall's rise is its parapet's or its
    clearance, over the ground at its top, and its floor is its own trench's."""
    xy = np.array(meta["xy"], float).reshape(-1, 2)
    bot, top = (np.array(meta[k], float).reshape(-1, 2) @ [exag, 1.0] for k in ("bot", "top"))
    walls = {tuple(np.round(r, 2)) for w in walls_of(meta, exag) for r in np.r_[w.inner[:-1], w.inner[1:]]}
    out = []
    for i in range(meta["count"]):
        s = slice(meta["si"][i], meta["si"][i + 1])
        if meta["lvl"][i] == 1 and tuple(np.round(xy[s][0], 2)) in walls and tuple(np.round(xy[s][1], 2)) in walls:
            continue
        out.append(Head(meta["portal"][i], xy[s], float(bot[s].min()), float(top[s].max()),
                        meta["mat"][i] == meta["materials"].index("opening")))
    return out


def load_heads(scene: Path, exag: float) -> list[Head] | None:
    p = scene / "tunnel_portals.json"
    return heads_of(json.loads(p.read_text(encoding="utf-8")), exag) if p.exists() else None


def load(scene: Path, exag: float) -> list[Wall] | None:
    p = scene / "tunnel_portals.json"
    return walls_of(json.loads(p.read_text(encoding="utf-8")), exag) if p.exists() else None


def wander(line: np.ndarray) -> float:
    """Degrees of turning per 100 m of a line that its other turns take back."""
    d = np.diff(line, axis=0)
    turn = np.degrees((np.diff(np.arctan2(d[:, 1], d[:, 0])) + np.pi) % (2 * np.pi) - np.pi)
    return float((np.abs(turn).sum() - abs(turn.sum())) / np.hypot(*d.T).sum() * 100)


def check_wall_bend(w) -> tuple[list[dict], dict]:
    from .road_checks import place
    out, got = [], []
    for n, q in enumerate(w.walls or []):
        if len(q.inner) < C["least_points"]:
            continue
        v = wander(q.inner)
        got.append(v)
        if v > C["wander_deg"]:
            x, y = q.inner[len(q.inner) // 2]
            out.append(place(w, x, y, v, n, f"wall {np.hypot(*np.diff(q.inner, axis=0).T).sum():.0f} m long, {v:.0f} degrees of back-and-forth per 100 m (portal {q.portal})"))
    return sorted(out, key=lambda f: -f["value"]), {"back-and-forth turning of a wall, degrees per 100 m": np.array(got)}


def check_wall_road(w) -> tuple[list[dict], dict]:
    from .road_checks import STEP_M, place
    quads, of, lo, hi = [], [], [], []
    for n, q in enumerate(w.walls or []):
        for k in range(len(q.top)):
            quads.append(shapely.Polygon([q.inner[k], q.inner[k + 1], q.outer[k + 1], q.outer[k]])); of.append(n)
        lo += q.bottom.tolist(); hi += q.top.tolist()
    if not quads:
        return [], {}
    quads, of, lo, hi = np.array(quads, dtype=object), np.array(of), np.array(lo), np.array(hi)
    near, tree = cKDTree(shapely.get_coordinates(shapely.centroid(quads))), shapely.STRtree(quads)
    out, lengths = {}, []
    for name, R, half in (("carriageway", w.roads, None), ("track", w.rail, C["track_half_m"])):
        if not len(R.x):
            continue
        k = np.flatnonzero(~R.tunnel & (near.query(np.c_[R.x, R.y], distance_upper_bound=C["reach_m"])[0] < C["reach_m"]))
        h = np.maximum(R.width[R.line[k]] / 2 - C["margin_m"], 0.0) if half is None else np.full(len(k), half)
        hit: dict[tuple[int, int], set[int]] = {}
        for d in np.arange(-C["reach_m"], C["reach_m"] + 0.5):
            s = k[np.abs(d) <= h]
            i, j = tree.query(shapely.points(R.x[s] - d * R.uy[s], R.y[s] + d * R.ux[s]), predicate="intersects")
            ok = (hi[j] > R.h[s[i]] + C["over_m"]) & (lo[j] < R.h[s[i]] + C["under_m"])
            for a, b in zip(s[i[ok]], of[j[ok]]):
                hit.setdefault((int(b), int(R.line[a])), set()).add(int(a))
        for (n, line), s in hit.items():
            L = len(s) * STEP_M
            lengths.append(L)
            if L >= C["least_m"] and L > out.get(n, {"value": 0.0})["value"]:
                m = sorted(s)[len(s) // 2]
                out[n] = place(w, R.x[m], R.y[m], L, n, f"wall in a {name} for {L:.0f} m (portal {w.walls[n].portal})", R.cls[line])
    return sorted(out.values(), key=lambda f: -f["value"]), {"length of a road or track with a wall in it, m": np.array(lengths)}


def breadth(parts: list[tuple[float, float]]) -> float:
    """The length that intervals cover together."""
    total, end = 0.0, -np.inf
    for a, b in sorted(parts):
        total += max(b - max(a, end), 0.0)
        end = max(end, b)
    return total


def shut_by(R, half: np.ndarray, boxes: list[Head], ground, exag: float) -> dict[tuple[int, int], tuple[float, int]]:
    """{(portal, line): (how much of the line's width the boxes stand across, a sample there)}, at the worst piece of the
    line between two samples. Only its open pieces count, and a dark opening it goes into on the opening's floor does not.
    A line on the ground goes down with it where a trench starts under its edge (`ground`, true metres)."""
    k = np.flatnonzero((R.line[1:] == R.line[:-1]) & ~R.tunnel[1:] & ~R.tunnel[:-1])
    if not len(k) or not boxes:
        return {}
    a, b = np.c_[R.x[k], R.y[k]], np.c_[R.x[k + 1], R.y[k + 1]]
    seg, h = shapely.linestrings(np.stack([a, b], axis=1)), half[R.line[k]]
    plans = np.array([shapely.Polygon(q.xy) for q in boxes], dtype=object)
    parts: dict[tuple[int, int], list[tuple[float, float]]] = {}
    for i, j in zip(*shapely.STRtree(plans).query(seg, predicate="dwithin", distance=h)):
        q, z = boxes[j], R.h[k[i]:k[i] + 2]
        if q.top <= z.min() + C["over_m"] and ground is not None and abs(R.z[k[i]] - R.g[k[i]]) < config.PORTAL["on_ground_m"]:
            c = shapely.get_coordinates(shapely.intersection(shapely.buffer(seg[i], h[i], cap_style="flat"), plans[j]))
            z = np.array([min([z.min()] + [ground(x, y) * exag for x, y in c])] * 2)
        if q.top <= z.max() + C["over_m"] or q.bottom >= z.min() + C["under_m"]:
            continue
        if q.opening and z.min() < q.bottom + C["own_floor_m"]:
            continue
        g = shapely.intersection(shapely.buffer(seg[i], h[i], cap_style="flat"), plans[j])
        if g.area > 0:
            u = (b[i] - a[i]) / max(np.hypot(*(b[i] - a[i])), 1e-9)
            d = (shapely.get_coordinates(g) - a[i]) @ np.array([-u[1], u[0]])
            parts.setdefault((q.portal, int(k[i])), []).append((float(d.min()), float(d.max())))
    out: dict[tuple[int, int], tuple[float, int]] = {}
    for (portal, m), p in parts.items():
        key, v = (portal, int(R.line[m])), breadth(p)
        if v > out.get(key, (0.0, 0))[0]:
            out[key] = (v, m)
    return out


def check_head_road(w) -> tuple[list[dict], dict]:
    from .road_checks import EXAG, place
    out, got = {}, []
    for name, R, half in (("carriageway", w.roads, None), ("track", w.rail, C["track_half_m"])):
        h = np.maximum(R.width / 2 - C["margin_m"], 0.1) if half is None else np.full(R.n_lines, half)
        for (portal, line), (v, m) in shut_by(R, h, w.heads or [], w.ground, EXAG).items():
            got.append(v)
            if v >= C["head_least_m"] and v > out.get(portal, {"value": 0.0})["value"]:
                out[portal] = place(w, R.x[m], R.y[m], v, portal, f"headwall across {v:.1f} m of an open {name} (portal {portal})", R.cls[line])
    return sorted(out.values(), key=lambda f: -f["value"]), {"width of an open road or track a headwall stands across, m": np.array(got)}


CHECKS = {"wall_bend": "Retaining wall that wanders beside its trench",
          "wall_road": "Retaining wall standing in a carriageway or on a track",
          "head_road": "Tunnel portal's headwall standing across an open carriageway or track beside it"}
FUNCS = {"wall_bend": check_wall_bend, "wall_road": check_wall_road, "head_road": check_head_road}
