"""A stadium's measured plan (pipeline/stadium_plans.py) as the parts the scene draws of it: each bank of seats in even
steps from its front to its back, and each mass, wall, and roof whole, so the stands read as clean tiers from far off. Bands
cut from the 1 m roof grid (pipeline/building_steps.py) follow every rail and speaker, and read as rubble.

Where two pieces cross, the higher one is kept, as a survey from above sees it. The parts are cut to the City's footprint.
A part stands in the scene on the lowest ground under it, and the ground is drawn doubled (docs/terrain.md), so its height is
its top over the field less twice the ground's rise from the field to it: the tops then lie as the near model's do."""
from __future__ import annotations

import sys

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon

from . import config, stadium_plans
from .paths import ROOT
from .road_checks import EXAG

FT = 0.3048006096012192


def by_bin() -> dict[str, dict]:
    return {p["bin"]: p for p in stadium_plans.PLANS.values() if p["decks"]}


def pieces(plan: dict) -> list[tuple[Polygon, float]]:
    """The plan's solids on its own axes: (outline, top in metres over the field). They may cross."""
    out: list[tuple[Polygon, float]] = []
    for d in plan["decks"]:
        f, b = np.array(d["front"], float), np.array(d["back"], float)
        runs = [np.arange(len(f))]
        if d.get("closed"):      # a ring would need a hole: two halves
            h = len(f) // 2
            runs = [np.arange(h + 1), np.r_[np.arange(h, len(f)), 0]]
        n = max(1, int(np.ceil(np.median(b[:, 2] - f[:, 2]) / config.STADIUM_STEP_M)))
        for i in runs:
            for k in range(n):
                lo, hi = f[i] + (b[i] - f[i]) * k / n, f[i] + (b[i] - f[i]) * (k + 1) / n
                out.append((Polygon(np.r_[lo[:, :2], hi[::-1, :2]]), float(np.mean((lo[:, 2] + hi[:, 2]) / 2))))
    out += [(Polygon(m["ring"]), float(m["z"])) for m in plan["masses"]]
    out += [(Polygon(v["ring"]), v["eave"] + (v["crest"] - v["eave"]) * 2 / 3) for v in plan.get("vaults", [])]
    for r in plan.get("roofs", []):
        a, c = np.array(r["inner"], float), np.array(r["outer"], float)
        out.append((Polygon(np.r_[a[:, :2], c[::-1, :2]]), float(np.mean([a[:, 2].mean(), c[:, 2].mean()]))))
    for w in plan.get("wings", []):
        for p, q in ((w["inner"], w["ridge"]), (w["ridge"], w["outer"])):
            a, c = np.array(p, float), np.array(q, float)
            out.append((Polygon(np.r_[a[:, :2], c[::-1, :2]]), float(np.mean([a[:, 2].mean(), c[:, 2].mean()]))))
    if "wall" in plan:           # the outer wall
        w = np.array(plan["wall"], float)
        for i in range(len(w) - 1):
            a = LineString(w[i:i + 2, :2]).buffer(config.STADIUM_WALL_M, cap_style="square")
            out.append((a, float(w[i:i + 2, 2].mean())))
    if "board" in plan:
        (p, q), (s0, s1) = np.array(plan["board"]["line"], float), plan["board"]["tower"]
        u = (q - p) / np.hypot(*(q - p))
        out.append((LineString([p, q]).buffer(2.0, cap_style="flat"), plan["board"]["z"][1]))
        out.append((LineString([p + u * s0, p + u * s1]).buffer(1.2, cap_style="flat"), plan["board"]["top"]))
    return [(p if p.is_valid else p.buffer(0), z) for p, z in out]


def parts(plan: dict, foot_ft, ground=None) -> list[tuple[Polygon, float]]:
    """The parts in feet (CRS_WORK) with their heights in metres over the ground each stands on. `ground` gives the scene's
    ground at scene metres (road_checks.Terrain.now); without it the ground is level."""
    from pyproj import Transformer
    from .binio import lonlat_to_scene
    sys.path.insert(0, str(ROOT / "tools"))
    from make_landmark_massing import without_holes
    to, back = (Transformer.from_crs(a, b, always_xy=True) for a, b in ((config.CRS_OUT, config.CRS_WORK), (config.CRS_WORK, config.CRS_OUT)))
    (ox, oy), (ex, ey) = (to.transform(*plan["place"][k]) for k in ("origin", "east"))
    c, s = (ex - ox) / np.hypot(ex - ox, ey - oy) / FT, (ey - oy) / np.hypot(ex - ox, ey - oy) / FT

    def place(xy):
        return np.column_stack([ox + xy[:, 0] * c - xy[:, 1] * s, oy + xy[:, 0] * s + xy[:, 1] * c])

    out, over, flat = [], Polygon(), []
    for p, z in sorted(pieces(plan), key=lambda q: -q[1]):
        flat.append((shapely.set_precision(p.difference(over), 0.01), z))
        over = shapely.union(over, p)
    # a slit between two pieces (under a deck's front, where the survey sees no floor) takes the lower one's height
    g = config.STADIUM_SLIT_M / 2
    slits = over.buffer(g, join_style="mitre").buffer(-g, join_style="mitre").difference(over)
    for slit in shapely.get_parts(slits.buffer(-0.25, join_style="mitre").buffer(0.25, join_style="mitre")):
        beside = [z for p, z in flat if p.distance(slit) < 0.05]
        if beside and slit.area > config.STADIUM_MIN_PART_M2:
            flat.append((slit, min(beside)))
    for q, z in flat:
        q = shapely.transform(q, place).buffer(0).intersection(foot_ft).buffer(0)
        for g in shapely.get_parts(q):
            if g.geom_type != "Polygon" or g.area * FT * FT < config.STADIUM_MIN_PART_M2:
                continue
            for h in without_holes(g):
                x, y = lonlat_to_scene(*back.transform(*np.array(h.exterior.segmentize(3 / FT).coords)[:, :2].T))
                low = plan["ground"] if ground is None else float(np.min(ground.now(x, y)))
                top = round(z - EXAG * (low - plan["ground"]), 1)
                if top >= config.STADIUM_MIN_TOP_M:
                    out.append((h, top))
    return out
