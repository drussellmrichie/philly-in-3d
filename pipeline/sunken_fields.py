"""The ground inside a stadium's bowl (docs/terrain.md section 3).

The bare-earth survey is taken under and round the stands by interpolation, so the ground of the scene climbs from the
field to the street across the field instead of behind the stands. Inside the measured bowl of each stadium marked `level`
in `pipeline/stadium_plans.py` (the backs of its lowest banks of seats) and `config.TERRAIN_SUNKEN_FIELD_M` round it, the
ground is level at the plan's `ground`.

Citizens Bank Park's field is dug about 6.7 m below its street (the City's 2025 LiDAR). The scene draws the ground's
relief doubled and buildings at their own height, and a dug bowl is part of its building: its ground is kept half that
depth below the street, so it is drawn at its true depth, and the street buildings stand on the street."""
from __future__ import annotations

import numpy as np

from . import config, stadium_plans


def bowl(plan: dict) -> list[tuple[float, float]]:
    """The bowl's outline on the stadium's axes: the backs of its lowest decks, all the way round."""
    d = {k["name"]: k for k in plan["decks"]}
    return [tuple(p[:2]) for n in ("lower", "right-field", "left-field") if n in d for p in d[n]["back"]]


def outlines() -> list[tuple[object, float]]:
    """(outline in scene metres, ground NAVD88 m) of each bowl made level."""
    from shapely.geometry import Polygon
    from .binio import lonlat_to_scene
    out = []
    for plan in stadium_plans.PLANS.values():
        if not plan.get("level"):
            continue
        (ox, oy), (ex, ey) = (np.ravel(lonlat_to_scene(np.array([p[0]]), np.array([p[1]]))) for p in (plan["place"]["origin"], plan["place"]["east"]))
        r = np.hypot(ex - ox, ey - oy)
        c, s = (ex - ox) / r, (ey - oy) / r
        out.append((Polygon([(ox + u * c - v * s, oy + u * s + v * c) for u, v in bowl(plan)]), plan["ground"]))
    return out


def sink(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict, fields: list) -> int:
    """Make the ground inside `fields` level in place; how many cells changed. The earlier ground of a cell that no work dated
    stays the same as today's."""
    from shapely import contains_xy
    cell, n = m["cell_m"], 0
    for ring, level in fields:
        part = ring.buffer(config.TERRAIN_SUNKEN_FIELD_M)
        x0, y0, x1, y1 = part.bounds
        c0, r0 = (max(int((v - o) / cell) - 1, 0) for v, o in ((x0, m["x0"]), (y0, m["y0"])))
        sl = (slice(r0, int((y1 - m["y0"]) / cell) + 3), slice(c0, int((x1 - m["x0"]) / cell) + 3))
        h = today[sl]
        x, y = np.meshgrid(m["x0"] + (c0 + 0.5 + np.arange(h.shape[1])) * cell, m["y0"] + (r0 + 0.5 + np.arange(h.shape[0])) * cell)
        down = contains_xy(part, x, y) & (h != level)
        still = down & (year[sl] == 0)
        h[down] = level
        pre[sl][still] = level
        n += int(down.sum())
    return n
