"""Checks of the retaining walls beside opened trenches (pipeline/portals.py), as the scene draws them. Part of
`uv run pipeline road-checks` (pipeline/road_checks.py), which holds the world they read and the ratchet.

- wall_bend: a wall that wanders. A wall that follows its road turns with it; one that follows the cells of the 5 m ground
  turns back and forth. The measure is the turning that comes to nothing, in degrees per 100 m of wall: the sum of the turns'
  sizes less the size of their sum;
- wall_road: a wall standing in a carriageway or on a track that is drawn through it, in the trench or at its top."""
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


CHECKS = {"wall_bend": "Retaining wall that wanders beside its trench",
          "wall_road": "Retaining wall standing in a carriageway or on a track"}
FUNCS = {"wall_bend": check_wall_bend, "wall_road": check_wall_road}
