"""Tunnel portals: where a rail line, an expressway, or a city street goes under the ground or comes back up (docs/terrain.md section 5,
"Portals"; DESIGN.md 7.1 rule 5).

Called by the profile step (`pipeline/terrain.py profiles`, which `uv run pipeline terrain` runs) with every profiled
line followed every 10 m. It

1. finds the portals: each end of a tunnel run in a line's profile, a rail line that stops at the free end of an
   OpenStreetMap tunnel (a subway the scene does not draw: the Market-Frankford line in the I-95 median), and an
   elevated ramp whose foot meets no other line (the Market-Frankford line's ramp from its 44th Street portal);
2. sorts out the false ones: a tunnel the dip rule made (a rise over the line in the bare earth: a cover, a cap, or a
   street over a cut), an OSM tunnel shorter than PORTAL["underpass_m"] (a street or a building over the line), and a
   line matched to another line's tunnel (a railroad of 1834 on Broad Street and the Broad Street subway under it);
3. lays out each real portal's approach: where the bare earth shows the cut (the line lies PORTAL["cut_min_m"] or more
   under the grade at the portal), the floor is the line's own profile and the walls stand at the cut's edges; where it
   does not (a trench narrower than the 5 m ground resolves), the line drops to the class's depth at the portal over
   depth / grade, and the ground is opened along it: a dated cut, carved into the terrain grid at the portal's date
   (`cuts`, applied by `terrain.export`), so it never shows before its line (hard rule 4);
4. draws the structure as boxes (`data/scene/tunnel_portals.json`, the landmark bridges' box form, so the app draws them
   through the raised lines' layer types): the portal's mass over the tunnel with a dark opening (level 0, always
   drawn: it says where the line goes under), and, as illustrative detail (level 1, DESIGN.md 2 rule 8), the facing
   in the era's material, the arch of an old railroad tunnel, the parapet, and the approach's retaining walls.

A city street's tunnel is a second pass of the same steps (`build`), after its lines are set right
(`carry_street_tunnels`, `street_mouths`); it cuts no ground.

Every size is in config.PORTAL, marked heuristic. Heights are given as a carrier `c` (relief, absolute metres: it
scales with the ground's exaggeration) and an offset `o` over it (built: it stays true), as the bridges' boxes are.
"""
from __future__ import annotations

import json
import math
from collections import Counter

import numpy as np

from . import config

P = config.PORTAL
MATERIALS = ("plain", "stone", "concrete", "opening", "unverified")   # app/src/scene/portals.ts PORTAL_MATERIALS, same order
MODE_LABEL = {"dem": "bare earth", "rule": "rule", "grade": "none: a face in the ground", "deck": "none: under a structure"}
FAR = 9999.0


def _cls_of(r: dict, road_cls, rail_kind, chains, osm_kind: str | None = None) -> str | None:
    """The portal class of a profiled line: an expressway or a ramp (roads cls 1, 6), a railroad (rail kind 1), or
    rapid transit / a trolley (rail kind 2: a trolley where its OSM tunnel is a tram's)."""
    if r["which"] == 0:
        c = int(road_cls[r["i"]])
        return {1: "expressway", 6: "ramp"}.get(c) if r["grp"] == 0 else None
    if r["which"] == 1:
        if int(rail_kind[r["i"]]) == 1:
            return "railroad"
        return "trolley" if osm_kind == "tram" else "rapid"
    return None


class Ground:
    """Today's ground and the ground before a dated change, bilinear, and the cells' dates."""

    def __init__(self, today, pre, year, m):
        self.today, self.pre, self.year, self.m = today, pre, year, m

    def _bil(self, g, x, y):
        from .terrain import ground_bilinear
        return ground_bilinear(g, self.m, np.atleast_1d(np.asarray(x, float)), np.atleast_1d(np.asarray(y, float)))

    def now(self, x, y):
        return self._bil(self.today, x, y)

    def upper(self, x, y):
        """The overlay's surface: the higher of today's ground and the ground before a dated change."""
        return np.maximum(self._bil(self.today, x, y), self._bil(self.pre, x, y))

    def cells_near(self, xs, ys, reach):
        """Flat indices and centres of the cells within `reach` of any of the points' box."""
        m = self.m
        c = m["cell_m"]
        i0 = int(np.floor((min(xs) - reach - m["x0"]) / c)); i1 = int(np.ceil((max(xs) + reach - m["x0"]) / c))
        j0 = int(np.floor((min(ys) - reach - m["y0"]) / c)); j1 = int(np.ceil((max(ys) + reach - m["y0"]) / c))
        i0, j0 = max(i0, 0), max(j0, 0); i1, j1 = min(i1, m["nx"] - 1), min(j1, m["ny"] - 1)
        ii, jj = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1 + 1))
        return jj.ravel() * m["nx"] + ii.ravel(), m["x0"] + (ii.ravel() + 0.5) * c, m["y0"] + (jj.ravel() + 0.5) * c


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    out, v, n = [], 0, len(mask)
    while v < n:
        if not mask[v]:
            v += 1
            continue
        w = v
        while w + 1 < n and mask[w + 1]:
            w += 1
        out.append((v, w))
        v = w + 1
    return out


def _unit(dx, dy):
    L = float(np.hypot(dx, dy)) or 1.0
    return dx / L, dy / L


TUNNEL_DATES = "tunnel_dates.yaml"


def load_tunnel_dates() -> list[dict]:
    """The verified entries of data/manual/tunnel_dates.yaml (a needs_check entry dates nothing)."""
    import yaml
    from .paths import MANUAL
    p = MANUAL / TUNNEL_DATES
    if not p.exists():
        return []
    return [e for e in (yaml.safe_load(p.read_text(encoding="utf-8")) or {}).get("entries", [])
            if e.get("status") == "verified"]


def tunnel_date(lon: float, lat: float, dates: list[dict]) -> dict | None:
    """The entry whose bbox holds the portal, or None."""
    for e in dates:
        w, s, e_, n = e["bbox"]
        if w <= lon <= e_ and s <= lat <= n:
            return e
    return None


def mouth_floor(r: dict, a: int, b: int) -> np.ndarray:
    """The line's floor under the samples a to b of a tunnel run: straight between the bare earth at the run's two
    mouths, the samples just outside it, where the line is on the ground. The line's own z in a tunnel is already set
    under the ground, so it cannot tell a cover from an open trench; the ground over this floor can."""
    ma, mb = max(a - 1, 0), min(b + 1, len(r["xs"]) - 1)
    sa, sb = r["ss"][ma], r["ss"][mb]
    f = (r["ss"][a:b + 1] - sa) / max(sb - sa, 1e-9)
    return r["h"][ma] + (r["h"][mb] - r["h"][ma]) * f


def even(value: np.ndarray, lo: np.ndarray, hi: np.ndarray, step_m: float, length_m: float) -> np.ndarray:
    """`value` (one per station, `step_m` apart) without its bends shorter than `length_m`, kept between `lo` and `hi`: the
    curve nearest the values, with a cost on its second difference."""
    from scipy.optimize import lsq_linear
    n = len(value)
    if n < 3:
        return np.clip(value, lo, hi)
    # half of a wave `length_m` long is taken off: 1 / (1 + k (2 sin(pi step / length))^4) = 1/2
    k = (2 * math.sin(math.pi * step_m / max(length_m, 2 * step_m))) ** -4
    A = np.vstack([np.eye(n), math.sqrt(k) * np.diff(np.eye(n), 2, axis=0)])
    return lsq_linear(A, np.r_[value, np.zeros(n - 2)], bounds=(lo - 1e-6, hi + 1e-6)).x


def spans(ok: np.ndarray, shut: np.ndarray, gap: int, least: int) -> list[tuple[int, int]]:
    """The runs (first, last) of `ok`, with breaks of up to `gap` stations closed (not where `shut`: no wall may stand
    there) and runs of fewer than `least` left out."""
    out: list[tuple[int, int]] = []
    for a, b in _runs(ok):
        if out and a - out[-1][1] - 1 <= gap and not shut[out[-1][1] + 1:a].any():
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return [(a, b) for a, b in out if b - a + 1 >= least]


class Traffic:
    """The carriageways and tracks that stand today, as the profiles have them: what a wall has to keep clear of."""

    def __init__(self, res: list[dict], half: list[float]):
        import shapely
        self.shapely, self.runs, lines = shapely, [], []
        for r, h in zip(res, half):
            for a, b in _runs(~np.asarray(r["tunnel"], bool)):
                if b > a:
                    lines.append(shapely.LineString(np.c_[r["xs"][a:b + 1], r["ys"][a:b + 1]]))
                    self.runs.append((r, a, h))
        self.lines = np.array(lines, dtype=object)
        self.tree = shapely.STRtree(self.lines)
        self.bands = shapely.buffer(self.lines, [h for *_, h in self.runs], cap_style="flat") if lines else self.lines

    def _at(self, j: int, x: float, y: float) -> tuple[float, float, float]:
        """(height, and direction x and y) of line j at its sample nearest a point."""
        r, a, _ = self.runs[j]
        xy = self.shapely.get_coordinates(self.lines[j])
        v = int(np.argmin(np.hypot(xy[:, 0] - x, xy[:, 1] - y)))
        d = xy[min(v + 1, len(xy) - 1)] - xy[max(v - 1, 0)]
        return (float(r["z"][a + v]), *_unit(d[0], d[1]))

    def beside(self, x, y, nx, ny, reach) -> list[tuple[float, float, float]]:
        """(inner edge, outer edge, height) of everything that runs along the trench, out from a point of its line."""
        ray, out = self.shapely.LineString([(x - nx, y - ny), (x + nx * reach, y + ny * reach)]), []   # from just behind its line, to meet it
        for j in self.tree.query(ray, predicate="intersects"):
            for qx, qy in self.shapely.get_coordinates(self.shapely.intersection(ray, self.lines[j])):
                z, tx, ty = self._at(j, qx, qy)
                along = abs(ty * nx - tx * ny)                 # the cosine of its angle to the trench
                if along >= math.cos(math.radians(P["wall_along_deg"])):
                    d, h = (qx - x) * nx + (qy - y) * ny, self.runs[j][2] / along
                    out.append((d - h, d + h, z))
        return out

    def across(self, ring, nx, ny, cx, cy) -> list[tuple[float, float, float, int, bool]]:
        """(from, to, height, layer, whether it runs square to (nx, ny)) of every open road and track on a plan, measured
        along (nx, ny) from (cx, cy)."""
        g, out = self.shapely.Polygon(ring), []
        for j in self.tree.query(g.buffer(max((h for *_, h in self.runs), default=0.0))):
            q = self.shapely.intersection(self.bands[j], g)
            if q.area > 0:
                d = (self.shapely.get_coordinates(q) - (cx, cy)) @ np.array([nx, ny])
                if min(np.ptp(d), q.area / max(np.ptp(d), 1e-9)) < P["head_least_m"]:
                    continue                               # a sliver at its edge
                z, tx, ty = self._at(j, q.centroid.x, q.centroid.y)
                out.append((float(d.min()), float(d.max()), z, self.runs[j][0]["which"],
                            abs(tx * ny - ty * nx) >= math.cos(math.radians(P["wall_along_deg"]))))
        return out

    def over(self, ring, tx, ty) -> list[float]:
        """The heights of the roads and tracks that cross a piece of wall running along (tx, ty)."""
        g, out = self.shapely.Polygon(ring), []
        for j in self.tree.query(g.buffer(max((h for *_, h in self.runs), default=0.0))):
            if self.bands[j].intersects(g):
                c = g.centroid
                z, ux, uy = self._at(j, c.x, c.y)
                if abs(ux * tx + uy * ty) < math.cos(math.radians(P["wall_along_deg"])):
                    out.append(z)
        return out


def head_span(span: tuple[float, float], own: list[tuple[float, float]], others: list[tuple[float, float]]) -> tuple[float, float]:
    """A headwall's two ends across its face, stopped at the open roads and tracks beside it. `own` are the carriageways or
    tracks that go in, `others` the strips (from, to) the others take of the headwall. It never ends inside its own
    way, and a road that runs on across that way (the street over the tunnel, a street that meets this one at its mouth)
    moves neither end: a shorter headwall would stand in it all the same."""
    lo, hi = span
    a, b = min(q[0] for q in own) - P["head_jamb_m"], max(q[1] for q in own) + P["head_jamb_m"]
    a, b = max(a, lo), min(b, hi)
    for c, d in others:
        left = (c + d) / 2 < (a + b) / 2
        if (d - a if left else b - c) > P["head_reach_m"]:
            continue
        if left:
            lo = max(lo, min(d + P["wall_clear_m"], a))
        else:
            hi = min(hi, max(c - P["wall_clear_m"], b))
    return lo, hi


def wall_room(beside: list[tuple[float, float, float]], floor: float, grade: float, edge: float) -> tuple[float, float]:
    """(lo, hi): how near the trench's line and how far from it a wall whose edge is measured at `edge` may stand. What runs
    in the trench and reaches the wall stays inside it, and what runs at the top stays outside."""
    mid, clear = floor + 0.5 * (grade - floor), P["wall_clear_m"]
    lo = P["wall_clear_m"]
    for a, b, z in sorted(beside):
        if z < mid and a < max(edge, lo) + P["wall_m"] + clear:
            lo = max(lo, b + clear)
    hi = min([a - clear for a, b, z in beside if mid <= z < grade + 3.0 and b + clear > lo], default=FAR)
    return lo, hi


def wall_lines(edge, lo, hi, shut) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """The walls on one side of a trench, from what is measured at each station (`edge`, nan where there is none) and the
    room there is (wall_room): (stations, inner edge, width) of each. Where a road runs through the wall's line the curve
    would swing round it; the wall stops there instead, and goes on past it as another."""
    step, length = P["station_m"], P["wall_even_m"]
    gap, steep = int(P["wall_gap_m"] / step), step * math.tan(math.radians(P["wall_turn_deg"]))
    edge, shut, out = edge.copy(), shut.copy(), []
    todo = spans(~np.isnan(edge), shut, gap, gap + 1)
    while todo:
        q0, q1 = todo.pop(0)
        sl = np.arange(q0, q1 + 1)
        ok = sl[~np.isnan(edge[sl])]
        w = np.clip(hi[sl] - lo[sl], P["wall_least_m"], P["wall_m"])
        e = even(np.interp(sl, ok, edge[ok]), lo[sl], hi[sl] - w, step, length)
        turn = np.abs(np.diff(e))
        if turn.max() <= steep:
            out.append((sl, e, w))
            continue
        k = int(np.argmax(turn))                             # apart at its steepest: a station lost on each side
        edge[sl[[k, k + 1]]], shut[sl[[k, k + 1]]] = np.nan, True
        mask = np.zeros(len(edge), bool)
        mask[sl] = ~np.isnan(edge[sl])
        todo += spans(mask, shut, gap, gap + 1)
    return sorted(out, key=lambda q: q[0][0])


def earth_cover(r: dict, a: int, b: int, clear_m: float) -> bool:
    """Whether the bare earth keeps an opening's height of ground (`clear_m` or more over the tunnel run's floor) along
    PORTAL["cover_len_m"] or more of the run. A bridge deck is left out of the bare earth, so a run under one has next
    to none; ground that stands this high over the line is a cover with a mouth at each end, however short. A stretch,
    not the run's middle value: a run takes in the banks at its mouths, which a 5 m grid draws as slopes."""
    over = (r["h"][a:b + 1] - mouth_floor(r, a, b)) >= clear_m
    return any(r["ss"][a + j] - r["ss"][a + i] >= P["cover_len_m"] for i, j in _runs(over))


def open_across(H: np.ndarray, off: np.ndarray, floor: np.ndarray, width_m: float) -> np.ndarray:
    """Whether a trench lies open at each sample: a strip of ground across the line, with the line in it and at least
    `width_m` wide, all within PORTAL["open_m"] of the floor. `H` is the ground at each sample (rows) and offset across
    the line (`off`, evenly spaced, one of them 0). A strip, not one half-width each side of the line: a carriageway
    drawn beside its trench's wall (I-676's two, each in one side of one trench) has the wall's top on that side. Ground
    far under the floor is not the floor either: a cover's edge over a river bank is no trench."""
    ok = np.abs(H - floor[:, None]) <= P["open_m"]
    c = int(np.argmin(np.abs(off)))
    step = float(off[1] - off[0])
    left = np.cumprod(ok[:, c::-1], axis=1).sum(axis=1)    # samples of the strip from the line outward, the line included
    right = np.cumprod(ok[:, c:], axis=1).sum(axis=1)
    return ok[:, c] & ((left + right - 1) * step >= width_m)


def trim_mouths(r: dict, runs: list[tuple[int, int]], level=None) -> list[tuple[int, int]]:
    """The tunnel runs, each starting and ending where its cover does. The matching can carry a run a sample or two out
    past its cover, onto the trench's open floor, and the portal would then stand in the open with the bank bare behind
    it. A run's end samples on the floor (within PORTAL["mouth_floor_m"]) are open where the ground a little further in
    (within PORTAL["mouth_reach_m"]) stands a cover's height over it, up to a street that crosses there on
    the ground (`level(a, b)`: whether one does over samples a to b). Changes `r` in place."""
    out = []
    for a, b in runs:
        over = r["h"][a:b + 1] - mouth_floor(r, a, b)
        s = r["ss"][a:b + 1]
        cuts = []
        for o, d in ((over, s - s[0]), (over[::-1], s[-1] - s[::-1])):
            low = int(np.argmax(o > P["mouth_floor_m"])) if (o > P["mouth_floor_m"]).any() else 0
            near = (d <= d[low] + P["mouth_reach_m"]) & (np.arange(len(o)) >= low)
            cuts.append(low if low and (o[near] >= P["mouth_cover_m"]).any() else 0)
        n0, n1 = cuts
        while n0 and level is not None and level(a, a + n0 - 1):
            n0 -= 1
        while n1 and level is not None and level(b + 1 - n1, b):
            n1 -= 1
        for sl in (slice(a, a + n0), slice(b + 1 - n1, b + 1)):
            r["tunnel"][sl] = False
            r["z"][sl] = r["h"][sl]; r["zc"][sl] = r["h"][sl]
        out.append((a + n0, b - n1))
    return out


def crossing_test(res: list[dict], lines):
    """crossed(k, a, b): whether another road or rail line, of any class, crosses samples a to b of res[k]. `lines` are
    (which, i, line) as the layers have them; the line itself is left out (its own samples weave across it), and so is
    one that only meets it at a junction. True where there are no lines to ask."""
    import shapely
    tree = shapely.STRtree([q for *_, q in lines]) if lines else None

    def crossed(k, a, b):
        if tree is None:
            return True
        r, sl = res[k], slice(max(a - 1, 0), b + 2)   # out to the open sample each side: a run can be one sample long
        way = shapely.LineString(np.c_[r["xs"][sl], r["ys"][sl]])
        return any(tuple(lines[j][:2]) != (r["which"], r["i"]) for j in tree.query(way, predicate="crosses"))

    return crossed


def insert_sample(r: dict, v: int, s: float) -> int:
    """A sample put into a line at `s` metres along it, between its samples v and v + 1, every value between theirs (its
    structure and flags: those of v). Changes `r` in place; returns its index."""
    f = (s - r["ss"][v]) / max(r["ss"][v + 1] - r["ss"][v], 1e-9)
    n = len(r["xs"])
    for k, q in r.items():
        if isinstance(q, np.ndarray) and len(q) == n and k != "mouth":
            new = q[v] + (q[v + 1] - q[v]) * f if q.dtype.kind == "f" else q[v]
            r[k] = np.insert(q, v + 1, new)
    return v + 1


def carry_street_tunnels(res: list[dict], chains: list[dict], road_cls, ground) -> int:
    """A street tunnel that reaches the end of its line. Where the next line runs on from there and comes down to the
    tunnel's floor within TERRAIN_STREET_TUNNEL_TOE's reach, the line's end lies inside the bank, and the tunnel goes on
    into the next one (Aramingo Avenue, whose carriageways part there). A line hidden from end to end with no such way
    out at either end is a street over the tunnel, matched to it because it runs its way (North 5th Street's surface
    street, over its own tunnel): it is laid on the ground. Changes `res` in place; returns the lines laid on the ground."""
    from scipy.spatial import cKDTree
    st = [k for k, r in enumerate(res) if r["which"] == 0 and 2 <= int(road_cls[r["i"]]) <= 5 and "hand" not in r]
    ref = [(k, e) for k in st for e in (0, len(res[k]["xs"]) - 1)]
    if not ref:
        return 0
    tree = cKDTree([(res[k]["xs"][e], res[k]["ys"][e]) for k, e in ref])
    reach, over = config.TERRAIN_STREET_TUNNEL_TOE[0], []
    for k in st:
        r = res[k]
        n = len(r["xs"])
        ends = [e for e in (0, n - 1) if r["tunnel"][e] and r["c"][e] == 2
                and r["ch"][e] >= 0 and chains[r["ch"][e]]["kind"] == "street"]
        outs = 0
        for e in ends:
            i = 1 if e == 0 else n - 2
            tx, ty = _unit(r["xs"][e] - r["xs"][i], r["ys"][e] - r["ys"][i])
            for j in tree.query_ball_point((r["xs"][e], r["ys"][e]), 2.0):
                k2, e2 = ref[j]
                r2 = res[k2]
                if k2 == k or len(r2["xs"]) < 2:
                    continue
                if r2["tunnel"][e2]:
                    outs += 1
                    continue
                d = 1 if e2 == 0 else -1
                ux, uy = _unit(r2["xs"][e2 + d] - r2["xs"][e2], r2["ys"][e2 + d] - r2["ys"][e2])
                if ux * tx + uy * ty < math.cos(math.radians(P["street_fork_deg"])):
                    continue
                q = np.arange(0.0, min(reach, r2["ss"][-1]) + 0.1, 0.5)
                at = r2["ss"][e2] + d * q
                g = ground(np.interp(at, r2["ss"], r2["xs"]), np.interp(at, r2["ss"], r2["ys"]))
                foot, f0 = int(np.argmin(g)), float(r["z"][e])
                if g[foot] > f0 + 1.0:
                    continue
                outs += 1
                away = np.abs(r2["ss"] - r2["ss"][e2])
                on = away <= q[foot] + 1e-6
                r2["z"][on] = np.minimum(r2["h"][on], f0 + (g[foot] - f0) * away[on] / max(q[foot], 1e-9))
                r2["zc"][on] = np.minimum(r2["zc"][on], r2["z"][on])
                hid = on & (r2["h"] - r2["z"] > P["mouth_floor_m"])
                r2["tunnel"][hid], r2["c"][hid], r2["ch"][hid] = True, 2, r["ch"][e]
        if len(ends) == 2 and r["tunnel"].all() and not outs:
            over.append(k)
    for k in over:
        r = res[k]
        r["tunnel"][:], r["c"][:], r["ch"][:] = False, 0, -1
        r["z"][:], r["zc"][:] = r["h"], r["h"]
    return len(over)


def street_mouths(res: list[dict], chains: list[dict], road_cls, half, ground) -> list[int]:
    """Each end of a city street's tunnel set where its bank rises. The profile samples a street every 10 m and hides it
    from the first sample PORTAL's cover under the ground, which leaves it lying on, or in, the bank's slope up to there.
    The mouth is the point nearest the tunnel where the ground is within `mouth_floor_m` of the street's floor, moved out
    (up to `street_skew_m`) to where it is so across the whole street: a bank that meets the street at an angle covers
    one side first. The line gets a sample there; what lies further in is tunnel. `half(i)`: half the street's width
    with its sidewalks; `ground(x, y)`: today's. Changes `res` in place; returns the lines with a tunnel (indices in `res`)."""
    out = []
    print(f"portals: {carry_street_tunnels(res, chains, road_cls, ground)} streets taken off a tunnel they run over")
    for k, r in enumerate(res):
        if r["which"] != 0 or not 2 <= int(road_cls[r["i"]]) <= 5 or "hand" in r:
            continue
        on = np.array([c == 2 and ch >= 0 and chains[ch]["kind"] == "street" for c, ch in zip(r["c"], r["ch"])], bool)
        runs = [(a, b) for a, b in _runs(r["tunnel"]) if on[a:b + 1].any()]
        if not runs:
            continue
        out.append(k)
        w = half(r["i"])
        for a, b in reversed(runs):
            for t, d in ((b, 1), (a, -1)):                    # the far end first: the near one's samples keep their places
                v = t + d
                if not 0 <= v < len(r["xs"]):
                    continue                                  # the tunnel goes on in another line (carry_street_tunnels)
                ss = r["ss"]
                far = v
                while 0 <= far + d < len(ss) and not r["tunnel"][far + d] and abs(ss[far] - ss[v]) < P["street_skew_m"]:
                    far += d
                q = np.arange(0.0, abs(ss[far] - ss[t]) + 1e-6, 0.5)
                at = ss[t] + d * q
                x, y, floor = (np.interp(at, ss, r[c]) for c in ("xs", "ys", "z"))
                ux, uy = _unit(r["xs"][v] - r["xs"][t], r["ys"][v] - r["ys"][t])
                over = np.stack([ground(x - uy * o, y + ux * o) - floor for o in (0.0, -w, -w / 2, w / 2, w)])
                low = np.flatnonzero(over[0] <= P["mouth_floor_m"])
                if not len(low):
                    continue
                clear = low[(over[:, low].max(axis=0) <= P["mouth_floor_m"]) & (q[low] <= q[low[0]] + P["street_skew_m"])]
                m = int(clear[0] if len(clear) else low[0])
                s = float(at[m])
                j = int(np.argmin(np.abs(ss - s)))
                if abs(ss[j] - s) > 0.5:
                    j = insert_sample(r, int(np.searchsorted(ss, s)) - 1, s)
                    r["h"][j] = float(ground(r["xs"][[j]], r["ys"][[j]])[0])
                    t = t + 1 if j <= t else t
                if j == t:                                    # the tunnel's own end sample is clear of the bank
                    r["tunnel"][j] = False
                    continue
                inner = np.arange(min(j, t), max(j, t) + 1)
                r["tunnel"][inner] = inner != j
                r["zc"][inner] = np.minimum(r["zc"][inner], r["z"][inner])
    return out


def split_open_stretches(res: list[dict], live: list[int], across=None, crossed=None, sunk=None, level=None) -> tuple[int, set]:
    """A tunnel run open for a stretch is two tunnels with a trench between (I-676 at 19th Street): where the bare earth
    lies within PORTAL["open_m"] of the line's floor, across a strip as wide as the class's trench (`open_across`), for
    PORTAL["open_len_m"] or more, the stretch is not a tunnel, and the line runs on the bare earth there (its z and
    carrier zc). The floor is straight between the bare earth at the run's two mouths, and no sample of the run stands
    over it. `across(k)` gives the ground across res[k]'s line, its offsets, and the trench's width (the ground at the
    line alone when not given). A line drawn along a cover's edge (I-76 under the deck east of 30th Street Station, whose
    centreline runs along the deck's river wall) has the deck on one side and the river bank on the other, and stays a
    tunnel. A run, or a stretch of one that long, whose own line lies on the bare earth (within PORTAL["on_ground_m"]) at
    that floor has nothing over it at all, wherever it is in the run: the dip rule marked it, and it is an open road or track. Changes
    `res` in place; returns the number of stretches and the samples at their ends (k, v), each a portal
    facing the trench."""
    n_open, open_mouth = 0, set()
    for k in live:
        r = res[k]
        n = len(r["xs"])
        runs = _runs(r["tunnel"])
        strip = across(k) if across is not None and runs else None
        whole = runs
        runs = trim_mouths(r, runs, None if level is None else lambda i, j, k=k: level(k, i, j))
        # a short stretch under a street that lies on the ground there is that street's underpass: open, the two would cross
        # on one level
        under = lambda i, j, k=k, r=r: (level is not None and r["ss"][j] - r["ss"][i] < P["under_street_m"]  # noqa: E731
                                        and level(k, i, j))
        # an end drawn in to its cover faces an open trench
        moved = {(k, v) for (a0, b0), (a1, b1) in zip(whole, runs) for v, m in ((a1 - 1, a1 > a0), (b1 + 1, b1 < b0)) if m}
        open_mouth |= moved
        n_open += len(moved)
        for a, b in runs:
            floor = mouth_floor(r, a, b)
            # too little ground over the line for anything to run beneath, no tunnel in the data, and no line crossing
            # over it: a swell in the ground, not a cover (I-95 on its bank in Port Richmond)
            if crossed is not None and (r["h"][a:b + 1] - floor).max() < P["swell_m"] \
                    and not (r["c"][a:b + 1] == 2).any() and not crossed(k, a, b):
                sl = slice(a, b + 1)
                r["tunnel"][sl] = False
                r["z"][sl] = r["h"][sl]; r["zc"][sl] = r["h"][sl]
                n_open += 1
                continue
            op = (r["h"][a:b + 1] - floor) <= P["open_m"] if strip is None else \
                open_across(strip[0][a:b + 1], strip[1], floor, strip[2])
            ground = np.abs(r["z"][a:b + 1] - r["h"][a:b + 1]) <= P["on_ground_m"]
            ground &= r["h"][a:b + 1] - floor <= P["open_m"]     # not a line set on its cover's top
            for oa, ob in _runs(ground):
                if under(a + oa, a + ob):
                    continue
                whole = oa == 0 and ob == b - a
                if whole or r["ss"][a + ob] - r["ss"][a + oa] >= P["open_len_m"]:
                    r["tunnel"][a + oa:a + ob + 1] = False
                    open_mouth |= {(k, v) for v, inner in ((a + oa, oa > 0), (a + ob, ob < b - a)) if inner}
                    n_open += 1
            if not r["tunnel"][a:b + 1].any():
                continue
            # a tunnel sample never stands over that floor: the deck step sets every sample of a stroke on or over the
            # ground, which in a tunnel is the cover's top (a street over the line, an underpass no portal lowers)
            hid = np.flatnonzero(r["tunnel"][a:b + 1])
            r["z"][a + hid] = np.minimum(r["z"][a + hid], floor[hid]); r["zc"][a + hid] = np.minimum(r["zc"][a + hid], floor[hid])
            for oa, ob in _runs(op & r["tunnel"][a:b + 1]):
                if (oa == 0) != (ob == b - a):   # a run's own mouth at grade is its portal, not a gap
                    continue
                # open from mouth to mouth with higher ground beside it, it is a trench, whose cover OpenStreetMap has early
                # (I-95's at Penn's Landing, still being built); with level ground beside it, a tunnel under that ground
                if under(a + oa, a + ob) or oa == 0 and not (sunk is not None and sunk(k, a, b, floor)):
                    continue
                if r["ss"][a + ob] - r["ss"][a + oa] >= P["open_len_m"]:
                    sl = slice(a + oa, a + ob + 1)
                    r["tunnel"][sl] = False
                    # the line runs on the trench's floor, the bare earth there
                    r["z"][sl] = r["h"][sl]; r["zc"][sl] = r["h"][sl]
                    if oa > 0:
                        open_mouth |= {(k, a + oa), (k, a + ob)}
                    n_open += 1
    return n_open, open_mouth


def build(res: list[dict], chains: list[dict], ctx: dict) -> dict:
    """The portals of the railroads, expressways, and ramps, then those of the city streets, which are laid out apart so
    that neither moves the other's lines. Changes `res` in place. Returns {"portals": [...], "boxes": {...},
    "cuts": (idx, floor, year)}."""
    out = _build(res, chains, ctx)
    more = _build(res, chains, ctx, street=True, first_id=len(out["portals"]))
    a, b = out["boxes"], more["boxes"]
    a["si"] += [a["si"][-1] + q for q in b["si"][1:]]
    for k in b:
        if k not in ("si", "count"):
            a[k] += b[k]
    a["count"] += b["count"]
    return {"portals": out["portals"] + more["portals"], "boxes": a,
            "cuts": tuple(np.concatenate([p, q]) for p, q in zip(out["cuts"], more["cuts"]))}


def _build(res: list[dict], chains: list[dict], ctx: dict, street: bool = False, first_id: int = 0) -> dict:
    """Find, sort, and lay out the portals; lower the approaches in `res` (each line's z and carrier zc) in place. With
    `street`, the city streets' (street_mouths): a street's floor and its trench are the bare earth's, so nothing is
    lowered and no ground is opened. Returns what `build` does, the portals numbered from `first_id`."""
    import shapely
    from shapely import STRtree
    from scipy.spatial import cKDTree
    from .binio import scene_to_lonlat

    G = Ground(ctx["today"], ctx["pre"], ctx["year"], ctx["m"])
    dates = load_tunnel_dates()
    road_cls, road_w = ctx["road_cls"], ctx["road_width"]
    rail_kind, rail_elev = ctx["rail_kind"], ctx["rail_elev"]
    start_of = {0: ctx["road_start"], 1: ctx["rail_start"]}
    end_of = {0: ctx["road_end"], 1: ctx["rail_end"]}
    step = ctx["step"]

    def osm_kind(r, v):
        ch = r["ch"][v]
        return chains[ch].get("rway") if ch >= 0 and r["c"][v] == 2 else None

    def cls_of(r, kind=None):
        return "street" if street else _cls_of(r, road_cls, rail_kind, chains, kind)

    if street:
        walk_w = ctx.get("road_walk")
        street_w = lambda i: float(road_w[i]) + 2 * min(float(walk_w[i]) if walk_w is not None else 0.0, P["street_walk_m"])   # noqa: E731
        bored = set(street_mouths(res, chains, road_cls, lambda i: street_w(i) / 2, G.now))
        live = [k for k, r in enumerate(res) if r["which"] == 0 and 2 <= int(road_cls[r["i"]]) <= 5]
        if not bored:
            return {"portals": [], "boxes": {k: [0] if k == "si" else [] for k in
                                             ("si", "xy", "bot", "top", "start", "end", "mat", "lvl", "portal")} | {"count": 0},
                    "cuts": (np.zeros(0, np.int64), np.zeros(0), np.zeros(0))}
    else:
        live = [k for k, r in enumerate(res) if r["which"] in (0, 1) and cls_of(r) is not None]

    # ring ends, per layer, joined where they meet within 2 m (a line split into several rings)
    ends = {}   # (which) -> (tree, [(k, end)])
    for which in (0, 1):
        pts, ref = [], []
        for k in live:
            r = res[k]
            if r["which"] != which:
                continue
            n = len(r["xs"])
            for e in (0, n - 1):
                pts.append((r["xs"][e], r["ys"][e])); ref.append((k, e))
        if pts:
            ends[which] = (cKDTree(np.array(pts)), ref)

    def neighbours(k, e):
        r = res[k]
        tree, ref = ends[r["which"]]
        return [ref[j] for j in tree.query_ball_point((r["xs"][e], r["ys"][e]), 2.0) if ref[j][0] != k]

    # OSM tunnel chains' free ends (rail kinds), for lines that stop at a portal
    free_pts, free_ref = [], []
    for ci, cc in enumerate(chains):
        if cc["st"] != 2 or cc["kind"] != "rail":
            continue
        for j, f in enumerate(cc["free"]):
            if f:
                q = cc["geom"].coords[0 if j == 0 else -1]
                free_pts.append(q); free_ref.append(ci)
    free_tree = cKDTree(np.array(free_pts)) if free_pts else None

    # --- 0. a tunnel run open for a stretch (the ground at the line, PORTAL["open_m"], for PORTAL["open_len_m"] or
    # more) is two tunnels with a trench between: the stretch is not a tunnel, and each cover gets its own portals ---
    def across(k, more=0.0):
        """Today's ground across the line (to a trench's width each side, or `more` past its edge), its offsets, and its
        class's trench width (open_across)."""
        r = res[k]
        xs, ys = np.asarray(r["xs"], float), np.asarray(r["ys"], float)
        width = P["class"][cls_of(r)]["width_m"]
        tx, ty = np.gradient(xs), np.gradient(ys)
        L = np.maximum(np.hypot(tx, ty), 1e-9)
        n = math.ceil(max(width, width / 2 + more if more else 0) / P["open_step_m"])
        off = np.arange(-n, n + 1) * P["open_step_m"]
        H = np.stack([r["h"] if o == 0 else G.now(xs - ty / L * o, ys + tx / L * o) for o in off], axis=1)
        return H, off, width

    # the hand roads' covers are set whole (pipeline/hand_roads.py)
    crossed = crossing_test(res, ctx.get("lines"))

    at_of = {(r["which"], r["i"]): r for r in res}
    ways = ctx.get("lines") or []
    way_tree = shapely.STRtree([q for *_, q in ways]) if ways else None

    def level(k, a, b):
        """Whether a road or track crosses samples a to b within PORTAL["level_m"] of the ground the line would open on."""
        if way_tree is None:
            return False
        r, sl = res[k], slice(max(a - 1, 0), b + 2)
        mine = shapely.LineString(np.c_[r["xs"][sl], r["ys"][sl]])
        for j in way_tree.query(mine, predicate="crosses"):
            w, i, q = ways[j]
            if (w, i) == (r["which"], r["i"]):
                continue
            for x, y in shapely.get_coordinates(shapely.intersection(mine, q)):
                o, v = at_of.get((w, i)), int(np.argmin(np.hypot(r["xs"] - x, r["ys"] - y)))
                z = r["h"][v] if o is None else o["z"][int(np.argmin(np.hypot(o["xs"] - x, o["ys"] - y)))]
                if abs(z - r["h"][v]) < P["level_m"] and not (o is not None and o["tunnel"].any()):
                    return True
        return False

    def sunk(k, a, b, floor):
        """Whether the ground beside samples a to b, clear of the trench's own width, stands over the floor on a side."""
        H, off, width = across(k, P["beside_m"])
        side = [np.median(np.nanmax(H[a:b + 1][:, s], axis=1) - floor) for s in (off < -width / 2, off > width / 2)]
        return max(side) >= P["beside_up_m"]

    open_mouth: set = set()
    if not street:
        n_open, open_mouth = split_open_stretches(res, [k for k in live if "hand" not in res[k]], across, crossed, sunk, level)
        print(f"portals: {n_open} open stretches split tunnel runs")

    # --- 1. candidates: (k, v, dir, source, chain, tunnel run (k, a, b) or None, type) ---
    cands = []
    for k in (sorted(bored) if street else live):
        r = res[k]
        n = len(r["xs"])
        tun = r["tunnel"]
        for a, b in _runs(tun):
            src = "osm" if (r["c"][a:b + 1] == 2).any() else "rule"
            chs = [int(x) for x in r["ch"][a:b + 1][r["c"][a:b + 1] == 2] if x >= 0]
            ch = Counter(chs).most_common(1)[0][0] if chs else -1
            for end, outward in ((a, -1), (b, 1)):
                v = end + outward
                if 0 <= v < n:
                    cands.append(dict(k=k, v=v, dir=outward, src=src, ch=ch, run=(k, a, b), type="tunnel"))
                    continue
                if street:
                    continue    # its mouth is in the line that carries on, where it has a run of its own (carry_street_tunnels)
                # the run reaches the ring's end: the portal is on the ring that carries on, where it is open there
                for k2, e2 in neighbours(k, end):
                    r2 = res[k2]
                    if r2["tunnel"][e2]:
                        continue
                    cands.append(dict(k=k2, v=e2, dir=1 if e2 == 0 else -1, src=src, ch=ch, run=(k, a, b), type="tunnel"))
        if r["which"] != 1:
            continue
        el = int(rail_elev[r["i"]]) if rail_elev is not None else 0
        for e, inward in ((0, 1), (n - 1, -1)):
            if neighbours(k, e) or tun[e]:
                continue
            if el == 2 and e == 0:
                # an elevated ramp whose foot meets no other line comes up from a subway the scene does not draw
                cands.append(dict(k=k, v=0, dir=1, src="ramp", ch=-1, run=None, type="ramp"))
            elif el == 0 and free_tree is not None:
                d, j = free_tree.query((r["xs"][e], r["ys"][e]))
                if d <= P["osm_end_m"]:
                    cands.append(dict(k=k, v=e, dir=inward, src="osm-end", ch=free_ref[j], run=None, type="end"))

    # --- 2. per candidate: class, direction, false or real ---
    for cd in cands:
        r = res[cd["k"]]
        cc = chains[cd["ch"]] if cd["ch"] >= 0 else None
        cd["rway"] = cc.get("rway") if cc else None
        cd["cls"] = cls_of(r, cd["rway"])
        v, d = cd["v"], cd["dir"]
        w = min(max(v + d * 2, 0), len(r["xs"]) - 1)
        o = v - d if street and w == v else v     # a street's mouth at its line's own end faces the way the line comes out of the tunnel
        cd["u"] = _unit(r["xs"][w] - r["xs"][o], r["ys"][w] - r["ys"][o])   # outward: from the tunnel into the approach
        cd["x"], cd["y"] = float(r["xs"][v]), float(r["ys"][v])
        L = float(cc["geom"].length) if cc else (float(r["ss"][cd["run"][2]] - r["ss"][cd["run"][1]]) if cd["run"] else 0.0)
        cd["tun_len"] = L
        cd["names"] = sorted(cc.get("own_names") or cc.get("names") or []) if cc else []
        why = None
        if street:
            pass                # under the ground in its own tunnel: each end is a mouth, however short (street_tunnel_floor)
        elif cd["src"] == "rule":
            why = "underpass (the dip rule: a street or a deck over the line)" if L < P["rule_cover_m"] else \
                "cover or cap (the dip rule: the bare earth runs over the line)"
        elif cd["type"] == "tunnel":
            if cc and cc.get("passage"):
                why = "building passage (OSM: a building over the line)"
            elif L < P["underpass_m"] and not (cd["run"] and cd["cls"] and
                                                earth_cover(res[cd["run"][0]], *cd["run"][1:], P["class"][cd["cls"]]["clear_m"])):
                why = "underpass (OSM tunnel under a street)"
            elif r["which"] == 1 and int(rail_kind[r["i"]]) == 1 and cd["rway"] in ("subway", "tram", "light_rail"):
                why = "a railroad matched to a subway's or a trolley's tunnel"
            elif r["which"] == 1 and int(rail_kind[r["i"]]) == 2 and cd["rway"] in ("rail",):
                why = "rapid transit matched to a railroad's tunnel"
        if "hand" in r:
            # a road set by hand (data/manual/hand_roads.yaml): a portal at the mouth it gives, nowhere else
            why = None if v in r["mouth"] else "set by hand: it passes beneath a street drawn over it"
        cd["false"] = why

    # --- 3. groups: portals of one family near each other, facing the same way ---
    groups: list[list[dict]] = []
    for cd in sorted(cands, key=lambda c: (c["false"] is not None, -c["tun_len"])):
        fam = res[cd["k"]]["which"]
        for g in groups:
            h = g[0]
            if res[h["k"]]["which"] != fam:
                continue
            if np.hypot(cd["x"] - h["x"], cd["y"] - h["y"]) <= P["group_m"] and cd["u"][0] * h["u"][0] + cd["u"][1] * h["u"][1] > (math.cos(math.radians(P["street_fork_deg"])) if street else 0.8):
                g.append(cd)
                break
        else:
            groups.append([cd])

    # samples of every live line, for the approaches' other tracks (a line drawn once per direction, a second track)
    allx = np.concatenate([res[k]["xs"] for k in live]); ally = np.concatenate([res[k]["ys"] for k in live])
    allk = np.concatenate([np.full(len(res[k]["xs"]), k) for k in live])
    allv = np.concatenate([np.arange(len(res[k]["xs"])) for k in live])
    samp_tree = cKDTree(np.c_[allx, ally])

    def walk(k, v, d, limit):
        """Samples (k, v, s) from (k, v) along the line in direction d, onto the ring that carries on straightest at a
        ring's end, until `limit` metres, a structure (a bridge or an elevated line), or another tunnel."""
        out, s, px, py = [], 0.0, res[k]["xs"][v], res[k]["ys"][v]
        seen = set()
        while True:
            r = res[k]
            n = len(r["xs"])
            while 0 <= v < n:
                s += float(np.hypot(r["xs"][v] - px, r["ys"][v] - py)); px, py = r["xs"][v], r["ys"][v]
                if s > limit or (out and (r["tunnel"][v] or r["c"][v] == 1)):
                    return out
                out.append((k, v, s))
                v += d
            e = n - 1 if d == 1 else 0
            seen.add(k)
            tx, ty = _unit(r["xs"][e] - r["xs"][e - d], r["ys"][e] - r["ys"][e - d])
            best = None
            for k2, e2 in neighbours(k, e):
                if k2 in seen:
                    continue
                r2 = res[k2]
                d2 = 1 if e2 == 0 else -1
                w2 = min(max(e2 + d2, 0), len(r2["xs"]) - 1)
                ux, uy = _unit(r2["xs"][w2] - r2["xs"][e2], r2["ys"][w2] - r2["ys"][e2])
                cosv = ux * tx + uy * ty
                if cosv > 0.82 and (best is None or cosv > best[0]):
                    best = (cosv, k2, e2, d2)
            if best is None:
                return out
            _, k, v, d = best
            v += d   # the joint's sample is the one just taken

    # what stands today, for the walls to keep clear of (the heights are read as the portals below leave them); a line with
    # no profile lies on the ground
    standing = lambda w, i: end_of[w][i] > 2026
    today = [r for r in res if r["which"] in (0, 1) and standing(r["which"], r["i"])]
    for w, i, q in ways:
        if (w, i) not in at_of and standing(w, i):
            x, y = shapely.get_coordinates(shapely.segmentize(q, step)).T
            today.append(dict(which=w, i=i, xs=x, ys=y, z=G.now(x, y), tunnel=np.zeros(len(x), bool)))
    halves = [float(road_w[r["i"]]) / 2 if r["which"] == 0 and road_w is not None else P["track_half_m"] for r in today]
    traffic, widest = Traffic(today, halves), max(halves, default=0.0) + P["wall_m"] + 1.0

    portals, boxes = [], {"si": [0], "xy": [], "bot": [], "top": [], "start": [], "end": [], "mat": [], "lvl": [], "portal": []}
    cut_idx, cut_floor, cut_year = [], [], []

    def box(ring, bot, top, start, end, mat, lvl, pid):
        for (x, y), b, t in zip(ring, bot, top):
            boxes["xy"] += [round(float(x), 2), round(float(y), 2)]
            boxes["bot"] += [round(float(b[0]), 2), round(float(b[1]), 2)]
            boxes["top"] += [round(float(t[0]), 2), round(float(t[1]), 2)]
        boxes["si"].append(len(boxes["xy"]) // 2)
        boxes["start"].append(round(float(start), 3)); boxes["end"].append(round(float(end), 3))
        boxes["mat"].append(MATERIALS.index(mat)); boxes["lvl"].append(int(lvl)); boxes["portal"].append(pid)

    def plan(cx, cy, ux, uy, a0, a1, b0, b1):
        """A rectangle in a portal's frame: along u from a0 to a1, across (n = u turned left) from b0 to b1."""
        nx, ny = -uy, ux
        return [(cx + ux * a + nx * b, cy + uy * a + ny * b) for a, b in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))]

    for gi, g in enumerate(groups):
        real = [c for c in g if c["false"] is None]
        head = (real or g)[0]
        fam = res[head["k"]]["which"]
        lo, la = scene_to_lonlat(np.array([head["x"]]), np.array([head["y"]]))
        names = sorted({n for c in g for n in c["names"]})
        rec = {"id": first_id + gi, "lon": round(float(lo[0]), 5), "lat": round(float(la[0]), 5), "cls": head["cls"],
               "rway": head["rway"], "names": names, "members": len(g), "type": head["type"], "src": head["src"],
               "tun_len": round(max(c["tun_len"] for c in g)), "false": None if real else head["false"],
               "lines": sorted({(("roads", "rail")[res[c["k"]]["which"]], int(res[c["k"]]["i"])) for c in g})}
        portals.append(rec)
        if not real:
            continue
        # one member per distinct track: a line drawn once per direction gives two portals in one place
        mem = []
        for c in real:
            if not any(np.hypot(c["x"] - q["x"], c["y"] - q["y"]) < 3.0 for q in mem):
                mem.append(c)
        cls = head["cls"]
        pc = P["class"][cls]
        line_start = min(float(start_of[fam][res[c["k"]]["i"]]) for c in g)
        line_end = max(float(end_of[fam][res[c["k"]]["i"]]) for c in g)
        # the portal's frame: its face through the members' portal points, facing out along their mean direction
        ux, uy = _unit(sum(c["u"][0] for c in mem), sum(c["u"][1] for c in mem))
        nx, ny = -uy, ux
        cx = float(np.mean([c["x"] for c in mem])); cy = float(np.mean([c["y"] for c in mem]))
        # the approach of each member: measured in the bare earth, else by rule
        app = []
        for c in mem:
            r = res[c["k"]]
            W = pc["width_m"]
            if fam == 0 and road_w is not None:
                W = max(W, street_w(r["i"]) + 3.0 if street else float(road_w[r["i"]]) + 2.0)   # a street: its sidewalks too
            path = walk(c["k"], c["v"], c["dir"], P["max_approach_m"])
            if c["type"] == "ramp":
                path = [q for q in path if q[0] == c["k"]]   # a ramp's approach is the ramp, up to its top, not the El beyond
            if len(path) < 2 and not street:
                continue
            xs = np.array([res[k]["xs"][v] for k, v, _ in path]); ys = np.array([res[k]["ys"][v] for k, v, _ in path])
            ss = np.array([s for _, _, s in path]); z0 = np.array([res[k]["z"][v] for k, v, _ in path])
            if len(path) < 2:            # the street that carries on has no profile: it lies on the ground
                path = path * 2
                xs, ys = np.r_[xs, xs + c["u"][0] * P["station_m"]], np.r_[ys, ys + c["u"][1] * P["station_m"]]
                ss, z0 = np.r_[ss, ss + P["station_m"]], np.r_[z0, G.now(xs[1:], ys[1:])]
            tx, ty = np.gradient(xs), np.gradient(ys); tl = np.hypot(tx, ty) + 1e-9
            px_, py_ = -ty / tl, tx / tl
            off = W / 2 + P["grade_off_m"]
            grade = np.maximum(G.upper(xs + px_ * off, ys + py_ * off), G.upper(xs - px_ * off, ys - py_ * off))
            # the ground over the tunnel, just behind the portal
            bxs = c["x"] - c["u"][0] * np.array([10.0, 15.0, 20.0]); bys = c["y"] - c["u"][1] * np.array([10.0, 15.0, 20.0])
            over = float(G.upper(bxs, bys).mean())
            depth0 = float(grade[0] - z0[0])
            # how far the approach may run before a bridge or another tunnel stops it
            A = min(pc["depth_m"] / pc["grade"], float(ss[-1])) if len(ss) > 1 else 0.0
            if c["type"] == "ramp":
                # a ramp from a portal: straight from the floor at the portal up to the top of the ramp
                f = ss / max(ss[-1], 1e-9)
                foot = min(z0[0], grade[0] - pc["depth_m"])
                floor = foot + (z0[-1] - foot) * f
                mode = "rule"
            elif street:
                # in a trench the bare earth holds, or straight into a bank
                floor, mode = z0.copy(), "dem" if depth0 >= P["cut_min_m"] else "grade"
            elif depth0 < P["cut_min_m"] and over - z0[0] >= pc["clear_m"] + 0.8:
                # the line goes in at its own grade under ground that rises over it (a hill, a fill): the portal is a
                # face in that ground, with no cut before it
                floor, mode = z0.copy(), "grade"
            elif depth0 < P["cut_min_m"]:
                # the line reaches its portal at grade and the bare earth shows no ground over the tunnel: the cover is a
                # structure the bare earth leaves out (a station's deck, a building, the streets or an expressway over
                # it), and the line goes in at its grade
                floor, mode = z0.copy(), "deck"
            elif depth0 >= pc["depth_m"] - 1.0 or (c["k"], c["v"]) in open_mouth:
                # the bare earth has the whole cut, or the portal faces an open stretch between two covers, a trench
                # the bare earth holds
                floor, mode = z0.copy(), "dem"
            elif A < 20.0:
                floor, mode = z0.copy(), "deck"   # a bridge or a tunnel comes before a cut could be laid out
            else:
                # the floor drops to the class's depth under the grade beside it at the portal, over depth / grade (less
                # where a bridge or another tunnel comes first), never above the line's own ground
                floor = np.minimum(z0, np.where(ss < A, grade - pc["depth_m"] * (1 - ss / A), z0))
                mode = "rule"
            if mode in ("grade", "deck"):
                app.append(dict(c=c, path=path[:1], xs=xs[:1], ys=ys[:1], ss=ss[:1], floor=floor[:1], grade=grade[:1],
                                W=W, mode=mode, depth0=depth0, over=over, z0=z0[:1],
                                off=float((c["x"] - cx) * nx + (c["y"] - cy) * ny)))
                continue
            below = grade - floor >= P["cut_end_m"]
            if not below[0]:
                continue
            last = int(np.argmin(below)) - 1 if not below.all() else len(below) - 1
            app.append(dict(c=c, path=path[:last + 1], xs=xs[:last + 1], ys=ys[:last + 1], ss=ss[:last + 1],
                            floor=floor[:last + 1], grade=grade[:last + 1], W=W, mode=mode, depth0=depth0, over=over,
                            off=float((c["x"] - cx) * nx + (c["y"] - cy) * ny), z0=z0[:last + 1]))
        if not app:
            rec["false"] = "no approach below the grade (the line stays on the ground)"
            continue
        modes = {a["mode"] for a in app}
        mode = "dem" if "dem" in modes else "rule" if "rule" in modes else "grade" if "grade" in modes else "deck"
        rec.update(mode=mode, depth_dem=round(max(a["depth0"] for a in app), 1),
                   depth=round(max(float(a["grade"][0] - a["floor"][0]) for a in app), 1),
                   approach=round(max(float(a["ss"][-1]) for a in app)))
        # the date: the line's, or the made ground's along the approach where a dated rule (a sourced cut) says later
        yrs = []
        for a in app:
            idx, _, _ = G.cells_near(a["xs"][a["ss"] <= 30], a["ys"][a["ss"] <= 30], 0.0)
            y = G.year.ravel()[idx]
            yrs += [float(v) for v in y[y > 0]]
        if mode in ("grade", "deck"):
            # the cover's date where one is known: the dated ground over a face, or an expressway's deck over an older
            # railroad (the latest expressway or ramp within group_m), so a cover is never drawn before what it carries;
            # a structure over the line that the scene does not date leaves the line's own start
            yrs, cells = [], []
            for a in app:
                # the dated ground over a face (a fill over the line), or at a covered portal (a dated cut there)
                back = 15.0 if mode == "grade" else 0.0
                idx, _, _ = G.cells_near(a["xs"][:1] - ux * back, a["ys"][:1] - uy * back, 5.0 if mode == "grade" else 15.0)
                y = G.year.ravel()[idx]
                cells += [float(v) for v in y[y > 0]]
                if fam == 1:
                    for j in samp_tree.query_ball_point((a["xs"][0], a["ys"][0]), P["group_m"]):
                        r2 = res[int(allk[j])]
                        if r2["which"] == 0 and r2["grp"] == 0:
                            yrs.append(float(start_of[0][r2["i"]]) + 1e-3)
            yrs = [max(yrs + ([float(np.median(cells))] if cells else []))] if (yrs or cells) else []
        start = max(line_start, float(np.median(yrs))) if (yrs and mode in ("dem", "grade", "deck")) else line_start
        if street:
            # the tunnel is there today (OpenStreetMap's extract), and no source here says since when
            start = max(line_start, float(config.OSM_FEATURES_FROM))
        rec["date_from"] = "extract" if street else "line" if start <= line_start + 1e-6 else ("cover" if mode in ("grade", "deck") else "cut")
        # a cut laid out by rule, or a cover the bare earth leaves out, takes the tunnel's own sourced date
        # (data/manual/tunnel_dates.yaml); with none, a portal still dated by its line is unverified
        if mode in ("rule", "grade", "deck") and not street:
            td = tunnel_date(rec["lon"], rec["lat"], dates)
            if td is not None:
                start = max(start, float(td["year"]))
                rec.update(date_from="source", tunnel=td["id"])
            elif rec["date_from"] == "line":
                rec.update(status="needs_check", confidence=0)
        # a cut the bare earth still shows outlasts its trains; one opened by rule closes with them (the ground keeps
        # one date per cell, so it cannot be filled in again)
        if line_end < 9000 and mode == "rule":
            rec["false"] = f"closed {line_end:.0f}: a cut the bare earth does not show cannot be filled in again"
            continue
        end = FAR
        rec.update(start=round(start, 2), end=end)
        era = "stone" if (line_start if street else start) < P["masonry_before"] else "concrete"
        arch = cls == "railroad" and start < P["arch_before"]
        rec.update(era=era, arch=arch)
        # lower the approaches (the walked samples and the other tracks beside them) and the tunnel behind the portal
        for a in ([] if street else app):
            ln = shapely.LineString(np.c_[a["xs"], a["ys"]]) if len(a["xs"]) > 1 else None
            for (k, v, s), fl in zip(a["path"], a["floor"]):
                r = res[k]
                if fl < r["z"][v]:
                    r["z"][v] = fl; r["zc"][v] = min(r["zc"][v], fl)
            if ln is not None:
                for j in set(sum(samp_tree.query_ball_point(np.c_[a["xs"], a["ys"]], a["W"] / 2), [])):
                    k2, v2 = int(allk[j]), int(allv[j])
                    r2 = res[k2]
                    if r2["which"] != fam or r2["tunnel"][v2] or r2["c"][v2] == 1:
                        continue
                    s2 = ln.project(shapely.Point(r2["xs"][v2], r2["ys"][v2]))
                    fl = float(np.interp(s2, a["ss"] - a["ss"][0], a["floor"]))
                    if fl < r2["z"][v2]:
                        r2["z"][v2] = fl; r2["zc"][v2] = min(r2["zc"][v2], fl)
            run = a["c"]["run"]
            if run is not None:
                k, ra, rb = run
                r = res[k]
                dep = P["class"][cls]["depth_m"]
                for v in range(ra, rb + 1):
                    if r["h"][v] - r["z"][v] <= P["open_m"]:
                        continue   # open there (the run's own mouth on the trench floor): the line stays on the ground
                    r["z"][v] = min(r["z"][v], r["h"][v] - dep); r["zc"][v] = min(r["zc"][v], r["h"][v] - dep)
        # --- the cut (rule mode): cells within reach of the approach, down to its floor, dated with the portal ---
        for a in app:
            if a["mode"] != "rule":
                continue
            R = max(a["W"] / 2 - P["wall_m"], 3.6)
            ln = shapely.LineString(np.c_[a["xs"], a["ys"]])
            ext_x = np.r_[a["xs"][0] - ux * 5.0, a["xs"]]; ext_y = np.r_[a["ys"][0] - uy * 5.0, a["ys"]]
            idx, qx, qy = G.cells_near(ext_x, ext_y, R + 5.0)
            pts = shapely.points(qx, qy)
            dist = shapely.distance(pts, shapely.LineString(np.c_[ext_x, ext_y]))
            sel = dist <= R
            if not sel.any():
                continue
            s_on = shapely.line_locate_point(ln, pts[sel])
            # behind the portal (s < 0, over the tunnel) the cells under the portal's mass take the floor at the face
            behind = ((qx[sel] - a["xs"][0]) * ux + (qy[sel] - a["ys"][0]) * uy) < 0
            fl = np.where(behind, a["floor"][0], np.interp(s_on, a["ss"] - a["ss"][0], a["floor"]))
            cut_idx.append(idx[sel]); cut_floor.append(fl); cut_year.append(np.full(sel.sum(), start))
        # --- the walls along each approach: smooth lines through the measured edges, clear of roads and tracks ---
        pid = first_id + gi
        wall_mat = era
        for a in app:
            S = a["ss"] - a["ss"][0]
            st = np.arange(0.0, S[-1] + 1e-6, P["station_m"])
            if len(st) < 2 or a["mode"] in ("grade", "deck"):
                continue
            X = np.interp(st, S, a["xs"]); Y = np.interp(st, S, a["ys"]); F = np.interp(st, S, a["floor"])
            free = np.full(len(st), FAR)
            tx, ty = (even(np.gradient(q), -free, free, P["station_m"], P["wall_even_m"]) for q in (X, Y))
            tl = np.hypot(tx, ty) + 1e-9
            NX, NY = -ty / tl, tx / tl
            others = [shapely.LineString(np.c_[b["xs"], b["ys"]]) for b in app if b is not a and len(b["xs"]) > 1]
            other_w = max([b["W"] for b in app if b is not a and len(b["xs"]) > 1], default=0.0)
            for side in (-1, 1):
                edge = np.full(len(st), np.nan); lo = np.zeros(len(st)); hi = np.full(len(st), FAR)
                shut = np.zeros(len(st), bool)                 # no wall may stand here
                grade_at = lambda q, e: float(G.upper(X[q] + side * NX[q] * (e + P["wall_m"] + 2.0),
                                                      Y[q] + side * NY[q] * (e + P["wall_m"] + 2.0))[0])
                for q in range(len(st)):
                    if a["mode"] == "rule":
                        e = a["W"] / 2
                    else:
                        far = float(G.upper(X[q] + side * NX[q] * P["edge_search_m"], Y[q] + side * NY[q] * P["edge_search_m"])[0])
                        if far - F[q] < P["cut_end_m"]:
                            continue
                        dd = np.arange(1.0, P["edge_search_m"], 1.0)
                        gg = G.now(X[q] + side * NX[q] * dd, Y[q] + side * NY[q] * dd)
                        hit = np.nonzero(gg >= F[q] + 0.5 * (far - F[q]))[0]
                        if not len(hit):
                            continue
                        e = float(dd[hit[0]])
                        if street and e > a["W"] / 2 + P["street_wall_m"]:
                            continue                       # a bank or a building beyond the street, not its trench
                    # another approach of this portal between the line and the edge, or within its own width past the
                    # edge (two carriageways in one trench): the cut goes on to its far side, and no wall stands in
                    # the median
                    reach = e + other_w / 2 + P["wall_m"]
                    if others and any(o.distance(shapely.Point(X[q] + side * NX[q] * d_, Y[q] + side * NY[q] * d_)) < 2.0
                                      for o in others for d_ in np.arange(1.0, reach, 2.0)):
                        shut[q] = True
                        continue
                    gr = grade_at(q, e)
                    if gr - F[q] < 0.5 or street and gr - F[q] > P["street_wall_top_m"]:
                        continue
                    lo[q], hi[q] = wall_room(traffic.beside(X[q], Y[q], side * NX[q], side * NY[q], P["edge_search_m"] + widest), F[q], gr, e)
                    if hi[q] - lo[q] < P["wall_least_m"]:
                        shut[q] = True
                        continue
                    edge[q] = e
                for sl, e, w in wall_lines(edge, lo, hi, shut):
                    if street and sl[0] > 1:
                        continue                           # a street's wall starts at its mouth
                    free = np.full(len(sl), FAR)
                    top = even(np.array([grade_at(q, d) for q, d in zip(sl, e)]), -free, free, P["station_m"], P["wall_even_m"])
                    for n in range(len(sl) - 1):
                        q, s = sl[n], sl[n + 1]
                        at = lambda k, d: (X[k] + side * NX[k] * d, Y[k] + side * NY[k] * d)
                        ring = [at(q, e[n]), at(s, e[n + 1]), at(s, e[n + 1] + w[n + 1]), at(q, e[n] + w[n])]
                        # a street that crosses over the trench has the wall under it; one that runs out of it has none
                        over = traffic.over(ring, -NY[q], NX[q])
                        if any(z < F[q] + 0.5 * (top[n] - F[q]) for z in over):
                            continue
                        rise = -P["wall_clear_m"] if over else P["parapet_m"]
                        bot = [(F[q] - 0.5, 0), (F[s] - 0.5, 0), (F[s] - 0.5, 0), (F[q] - 0.5, 0)]
                        tp = [(top[n], rise), (top[n + 1], rise), (top[n + 1], rise), (top[n], rise)]
                        box(ring, bot, tp, start, end, wall_mat, 1, pid)
        # --- the headwall: the portal's mass over the tunnel, its dark openings, and (illustrative) its facing ---
        f0 = min(float(a["floor"][0]) for a in app)
        bx = cx - ux * P["block_m"] / 2; by = cy - uy * P["block_m"] / 2
        G0 = float(np.mean([G.upper(bx + nx * a["off"], by + ny * a["off"])[0] for a in app]))
        G0 = max(G0, max(float(a["grade"][0]) for a in app), max(a["over"] for a in app) if mode == "grade" else -1e9)
        clear = pc["clear_m"]
        if mode == "deck":
            # under a deck the bare earth leaves out: the portal's own block stands to the clearance and a roof over it
            G0 = max(G0, f0 + clear + P["deck_roof_m"])
        op = []   # openings across: (b0, b1)
        for a in sorted(app, key=lambda a: a["off"]):
            ow = a["W"] - 2 * 1.5
            b0, b1 = a["off"] - ow / 2, a["off"] + ow / 2
            if op and b0 <= op[-1][1] + 1.0:
                op[-1] = (op[-1][0], max(op[-1][1], b1))
            else:
                op.append((b0, b1))
        span0 = min(a["off"] - a["W"] / 2 for a in app) - P["wall_m"]
        span1 = max(a["off"] + a["W"] / 2 for a in app) + P["wall_m"]
        # the opening's top: its clearance, or under the grade where the portal is shallow
        otop = (f0, clear) if G0 - f0 >= clear + 0.8 else (G0, -0.8)
        head_top = (G0, 0.0)
        if street:
            # the headwall stands over its opening, not to the top of the hill: the ground goes on up behind it
            otop, head_top = (f0, clear), (f0, clear + P["street_roof_m"])
        rec.update(opening_m=round(otop[0] - f0 + otop[1], 1))
        # the mass runs back from the face until the ground over the tunnel is up to the grade: the 5 m ground draws the
        # cover's edge as a slope, which would lie bare behind a shorter one
        back = P["block_m"]
        from .road_checks import EXAG
        if street:
            # ... until the bank, as drawn (twice as high: road_checks.EXAG), is over the headwall across its whole width
            d, o = np.meshgrid(np.arange(0.0, P["street_back_m"] + 0.5), np.linspace(span0, span1, 7))
            low = (G.now((cx + nx * o - ux * d).ravel(), (cy + ny * o - uy * d).ravel()).reshape(d.shape) - f0) * EXAG < head_top[1]
            back = min(max(3.0, float(d[low].max()) + 1.0 if low.any() else 0.0), P["street_back_m"])
            # ... and stops short of a street that runs over the tunnel, which would have the mass on its roadway
            half = (span1 - span0) / 2
            for j in samp_tree.query_ball_point((cx - ux * back / 2, cy - uy * back / 2), back / 2 + half + 15.0):
                r2, v2 = res[int(allk[j])], int(allv[j])
                if r2["which"] != 0 or r2["tunnel"][v2] or r2["z"][v2] - f0 < 2.0:
                    continue
                w2 = street_w(r2["i"]) / 2
                dx, dy = r2["xs"][v2] - cx, r2["ys"][v2] - cy
                if abs(dx * nx + dy * ny - (span0 + span1) / 2) < half + w2 and -(dx * ux + dy * uy) > 0:
                    back = min(back, max(P["recess_m"] + 0.4, -(dx * ux + dy * uy) - w2))
        for a in app:
            if a["mode"] != "dem" or street:
                continue
            d = np.arange(0.0, P["block_max_m"], 1.0)
            up = np.flatnonzero(G.now(cx + nx * a["off"] - ux * d, cy + ny * a["off"] - uy * d) >= G0 - P["mouth_floor_m"])
            back = max(back, float(d[up[0]]) + 1.0) if len(up) else back
        B, Fc = -back, P["face_m"]
        # the headwall stops at the edge of an open road or track beside the one that goes in, and its opening with it
        own = [(a["off"] - h, a["off"] + h) for a in app
               for h in [float(road_w[res[a["c"]["k"]]["i"]]) / 2 if fam == 0 and road_w is not None else P["track_half_m"]]]
        beside = []
        for b0, b1, z, w, along in traffic.across(plan(cx, cy, ux, uy, B, Fc, span0, span1), nx, ny, cx, cy):
            if w == fam and along and z < f0 + P["cut_end_m"]:
                own.append((b0, b1))                       # on the opening's floor: another track, or a fork, that goes in
                continue
            o = np.array([(b0 + b1) / 2, b0, b1])          # a street on the ground goes down with it at the trench's edge
            g = G.now(cx + nx * o, cy + ny * o)
            if abs(g[0] - z) < P["on_ground_m"]:
                z = min(z, float(g.min()))
            if z * EXAG < head_top[0] * EXAG + head_top[1] + P["parapet_m"]:
                beside.append((b0, b1))
        was = (span0, span1)
        span0, span1 = head_span(was, own, beside)
        rec["head_cut"] = round(was[1] - was[0] - (span1 - span0), 1)
        jamb = P["head_jamb_m"]
        op = [(max(b0, span0 + jamb) if span0 > was[0] else b0, min(b1, span1 - jamb) if span1 < was[1] else b1) for b0, b1 in op]
        solid, across = [], span0
        for b0, b1 in op:
            if b0 > across:
                solid.append((across, b0))
            across = b1
        if span1 > across:
            solid.append((across, span1))
        for b0, b1 in solid:
            box(plan(cx, cy, ux, uy, B, 0.0, b0, b1), [(f0 - 0.5, 0)] * 4, [head_top] * 4, start, end, "plain", 0, pid)
            box(plan(cx, cy, ux, uy, 0.0, Fc, b0, b1), [(f0 - 0.5, 0)] * 4, [head_top] * 4, start, end, era, 1, pid)
        for b0, b1 in op:
            box(plan(cx, cy, ux, uy, B, 0.0, b0, b1), [otop] * 4, [head_top] * 4, start, end, "plain", 0, pid)
            box(plan(cx, cy, ux, uy, 0.0, Fc, b0, b1), [otop] * 4, [head_top] * 4, start, end, era, 1, pid)
            box(plan(cx, cy, ux, uy, B, -P["recess_m"], b0, b1), [(f0 - 0.5, 0)] * 4, [otop] * 4, start, end, "opening", 0, pid)
            if arch:
                # an arch: the opening's top corners filled down to a segmental curve, in steps
                w = b1 - b0
                height = otop[0] - f0 + otop[1]
                rise = min(w / 2, 0.45 * height)
                rho = (w * w / 4 + rise * rise) / (2 * rise)
                N = P["arch_slices"]
                for j in range(N):
                    x0, x1 = b0 + w * j / N, b0 + w * (j + 1) / N
                    xm = abs((x0 + x1) / 2 - (b0 + b1) / 2)
                    drop = rho - np.sqrt(max(rho * rho - xm * xm, 0.0))
                    if drop < 0.1:
                        continue
                    bot = (otop[0], otop[1] - drop)
                    box(plan(cx, cy, ux, uy, B, Fc, x0, x1), [bot] * 4, [otop] * 4, start, end, era, 1, pid)
        # the parapet along the face
        box(plan(cx, cy, ux, uy, Fc - 0.5, Fc, span0, span1), [head_top] * 4, [(head_top[0], head_top[1] + P["parapet_m"])] * 4, start, end, era, 1, pid)

    cuts = (np.concatenate(cut_idx) if cut_idx else np.zeros(0, np.int64),
            np.concatenate(cut_floor) if cut_floor else np.zeros(0),
            np.concatenate(cut_year) if cut_year else np.zeros(0))
    boxes["count"] = len(boxes["start"])
    return {"portals": portals, "boxes": boxes, "cuts": cuts}


def apply_cuts(today: np.ndarray, pre: np.ndarray, year: np.ndarray, cuts) -> dict:
    """The approaches' cuts into the terrain grid, in place: a cell is lowered to the floor and dated with its portal.
    A cell an earlier rule dated keeps the ground before that change, and takes the later of the two dates (the cut is
    then drawn late rather than early: hard rule 4). Returns counts for the report."""
    idx, floor, yr = cuts
    if not len(idx):
        return {"cells": 0, "redated": 0}
    order = np.lexsort((floor, idx))   # per cell its lowest floor first
    idx, floor, yr = idx[order], floor[order], yr[order]
    first = np.r_[True, idx[1:] != idx[:-1]]
    idx, floor, yr = idx[first], floor[first], yr[first]
    t, p, y = today.reshape(-1), pre.reshape(-1), year.reshape(-1)
    deeper = floor < t[idx] - 0.05
    idx, floor, yr = idx[deeper], floor[deeper], yr[deeper]
    dated = y[idx] > 0
    p[idx] = np.where(dated, p[idx], t[idx])
    redated = int((dated & (yr > y[idx] + 0.01)).sum())
    y[idx] = np.where(dated, np.maximum(y[idx], yr), yr)
    t[idx] = floor
    return {"cells": int(len(idx)), "redated": redated}


# Places the inventory was checked at, with what the scene draws there and the pages that say why (opened 2026-12-11).
CHECKED = [
    ("Market-Frankford Line, 44th Street", "drawn: the ramp's foot (rapid transit, 1956)",
     "The line came up from the subway onto the El at 44th Street (HAER PA-507, "
     "https://tile.loc.gov/storage-services/master/pnp/habshaer/pa/pa3700/pa3702/data/pa3702data.pdf)."),
    ("Market-Frankford Line, Front Street", "drawn: under a structure (1977 line, dated by I-95)",
     "The line runs from its subway onto the I-95 median structure; the bare earth shows nothing over the tunnel there."),
    ("Subway-surface trolleys, 40th Street and 36th Street (Route 10) portals", "not drawn: trolleys are not in the rail layer",
     "The tunnel west of the river and its portals opened in 1955 (HAER PA-507, as above)."),
    ("PATCO at the Ben Franklin Bridge", "not drawn: PATCO is not in the rail layer",
     "The Bridge Line subway opened in 1936 (https://drpa.org/about/history.html)."),
    ("Broad-Ridge Spur", "not drawn: the Broad Street Line and its spur are not in the rail layer",
     "No portal found; the sources read describe no place where it comes to the surface (needs a check)."),
    ("I-95 at Penn's Landing", "drawn: the expressway's tunnel portals (1979)",
     "I-95 through Center City opened in 1979 with a 1,700-foot tunnel near Penn's Landing "
     "(http://www.phillyroads.com/roads/delaware/). The cap between Chestnut and Walnut Streets is under construction."),
    ("Vine Street Expressway", "drawn where OSM tags a tunnel; the street covers are the dip rule's (not portals)",
     "West of 18th Street opened in 1959, east of it in 1991 (http://www.phillyroads.com/roads/vine/)."),
]


def report(portals: list[dict], cut_stats: dict) -> str:
    """reports/tunnel_portals.md: every portal the profiles show, real and false."""
    real = [p for p in portals if not p["false"]]
    false = [p for p in portals if p["false"]]
    lines = ["# Tunnel portals", "",
             "Generated by `uv run pipeline terrain` (`pipeline/portals.py`; do not edit by hand). Each portal is where a",
             "profiled line goes under the ground or comes back up (docs/terrain.md section 5, \"Portals\"): the end of a",
             "tunnel run in its profile (OpenStreetMap's tunnel tags, or the dip rule's rise), a rail line that stops at an",
             "OpenStreetMap tunnel's free end (a subway the scene does not draw), or an elevated ramp whose foot meets no",
             "other line. Portals of one family within config.PORTAL group_m of each other, facing the same way, are one",
             "(two tracks, two carriageways, a line drawn once per direction).", "",
             "Depth: the grade beside the portal less the line's floor there; `bare earth` is that depth in the 5 m",
             "ground before the portal step. The approach is opened four ways. `bare earth`: the bare earth holds the",
             "whole cut (within a metre of the class depth), so nothing is opened and the walls stand at its measured",
             "edges. `rule`: a partial cut (`cut_min_m` or more) is laid out to the class depth over the class's grade",
             "and opened in the ground at the portal's date. `none: a face in the ground`: the line reaches the portal",
             "at grade under ground that rises over the tunnel, so the portal is a face in that ground. `none: under a",
             "structure`: the line reaches the portal at grade and the bare earth shows nothing over the tunnel, so the",
             "cover is a structure the bare earth leaves out (a deck, a building, a street or an expressway over it);",
             "the portal's block stands to the clearance plus `deck_roof_m`. Year: the line's start, or later where a",
             "dated cut along a measured approach, the dated ground over a face, or the latest expressway within",
             "`group_m` of a railroad's covered portal is later; a cut laid out by rule, or a face or a cover the",
             "bare earth does not hold, takes the tunnel's own date from data/manual/tunnel_dates.yaml where an entry",
             "holds it. `(from)` says which: `line`, `cut`, `cover`, or `source`. A portal of the last three kinds with",
             "no entry and dated by its line is `needs_check` (confidence 0): scripted stills leave its structure out, and",
             "the interactive scene draws it in the unverified tone. They are listed under \"Unverified\".", "",
             "A city street (class `street`) is opened where its own OpenStreetMap tunnel goes into a bank. No ground is cut",
             "for it. Its year is the street's start, or the OpenStreetMap extract's year where that is later (`extract`):",
             "the extract shows the tunnel then, and no source here says when it was built.", "",
             f"{len(real)} portals drawn, {len(false)} not drawn. Ground cells opened: {cut_stats.get('cells', 0):,}, "
             f"{cut_stats.get('redated', 0):,} of them redated from an earlier rule's date to the portal's.", "",
             "## Drawn", "",
             "| # | line | class | OSM tunnel | year (from) | depth, m (bare earth) | approach, m | approach from | opening, m | form | lon, lat |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    for p in sorted(real, key=lambda p: (p["cls"], p.get("start", 0))):
        nm = ", ".join(p["names"]) or ", ".join(f"{a} {b}" for a, b in p["lines"][:3])
        osm = f"{p['rway'] or '-'} {p['tun_len']:,} m" if p["type"] == "tunnel" else (
            "ramp foot" if p["type"] == "ramp" else f"line ends at {p['rway'] or 'a'} tunnel")
        form = ("arch" if p.get("arch") else "box") + f", {p.get('era', '')}"
        lines.append(f"| {p['id']} | {nm} | {p['cls']} | {osm} | {p.get('start', 0):.0f} ({p.get('date_from', '')}{', needs_check' if p.get('status') == 'needs_check' else ''}) | {p.get('depth', 0):.1f} "
                     f"({p.get('depth_dem', 0):.1f}) | {p.get('approach', 0)} | {MODE_LABEL.get(p.get('mode'), p.get('mode'))} "
                     f"| {p.get('opening_m', 0):.1f} | {form} | {p['lon']:.5f}, {p['lat']:.5f} |")
    unv = [p for p in real if p.get("status") == "needs_check"]
    lines += ["", "## Unverified", "",
              f"{len(unv)} portals have no sourced tunnel date; each keeps its line's date at confidence 0.", "",
              "| # | line | year (line) | approach from | lon, lat |", "|---|---|---|---|---|"]
    for p in sorted(unv, key=lambda p: p["id"]):
        nm = ", ".join(p["names"]) or ", ".join(f"{a} {b}" for a, b in p["lines"][:3])
        lines.append(f"| {p['id']} | {nm} | {p.get('start', 0):.0f} | {MODE_LABEL.get(p.get('mode'), p.get('mode'))} "
                     f"| {p['lon']:.5f}, {p['lat']:.5f} |")
    lines += ["", "## Places checked", "", "| place | in the scene | why |", "|---|---|---|"]
    lines += [f"| {a} | {b} | {c} |" for a, b, c in CHECKED]
    lines += ["", "## Not drawn", "",
              "Why each is not a portal, by kind; a place may hold several.", ""]
    by = Counter(p["false"].split(":")[0] if p["false"].startswith("closed") else p["false"] for p in false)
    lines += [f"- {k}: {v}" for k, v in by.most_common()]
    lines += ["", "| # | line | class | why | tunnel, m | lon, lat |", "|---|---|---|---|---|---|"]
    for p in sorted(false, key=lambda p: (p["false"], -p["tun_len"])):
        nm = ", ".join(p["names"]) or ", ".join(f"{a} {b}" for a, b in p["lines"][:3])
        lines.append(f"| {p['id']} | {nm} | {p['cls']} | {p['false']} | {p['tun_len']:,} | {p['lon']:.5f}, {p['lat']:.5f} |")
    return "\n".join(lines) + "\n"


def write(out: dict, scene_dir, reports_dir, cut_stats: dict) -> None:
    b = out["boxes"]
    meta = {k: b[k] for k in ("count", "si", "xy", "bot", "top", "start", "end", "mat", "lvl", "portal")}
    unverified = {p["id"] for p in out["portals"] if not p["false"] and p.get("status") == "needs_check"}
    meta["chk"] = [1 if q in unverified else 0 for q in b["portal"]]
    meta["materials"] = list(MATERIALS)
    meta["portals"] = [{k: p.get(k) for k in ("id", "lon", "lat", "cls", "names", "start", "end", "mode", "depth", "approach",
                                                     "date_from", "tunnel", "status")}
                       for p in out["portals"] if not p["false"]]
    meta["source"] = ("portal places from the line profiles and OpenStreetMap's tunnels (c) OpenStreetMap contributors, "
                      "ODbL; dates from the lines; forms and sizes by rule (config.PORTAL)")
    (scene_dir / "tunnel_portals.json").write_text(json.dumps(meta, separators=(",", ":")))
    (reports_dir / "tunnel_portals.md").write_text(report(out["portals"], cut_stats), encoding="utf-8")


def check(err, warn) -> None:
    """data/manual/tunnel_dates.yaml has every field and a source per verified entry; each portal with no sourced
    tunnel date is listed (its structure is left out of scripted stills)."""
    import yaml
    from .paths import MANUAL, SCENE
    p = MANUAL / TUNNEL_DATES
    if p.exists():
        for e in (yaml.safe_load(p.read_text(encoding="utf-8")) or {}).get("entries", []):
            eid = e.get("id", "?")
            for k in ("id", "name", "line", "bbox", "year", "what", "status"):
                if k not in e:
                    err(f"tunnel_dates {eid}: missing {k}")
            b = e.get("bbox") or []
            if len(b) != 4 or not (b[0] < b[2] and b[1] < b[3]):
                err(f"tunnel_dates {eid}: bad bbox {b}")
            if e.get("status") not in ("verified", "needs_check"):
                err(f"tunnel_dates {eid}: status {e.get('status')!r}")
            elif e.get("status") == "verified" and not e.get("sources"):
                err(f"tunnel_dates {eid}: verified with no sources")
            elif e.get("status") == "needs_check":
                warn(f"tunnel_dates {eid}: needs_check (dates nothing)")
    j = SCENE / "tunnel_portals.json"
    if j.exists():
        for q in json.loads(j.read_text()).get("portals", []):
            if q.get("status") == "needs_check":
                warn(f"tunnel portal {q['id']} ({', '.join(q.get('names') or []) or q.get('cls')}, {q['lon']}, {q['lat']}): "
                     f"no sourced tunnel date; drawn from its line's {q.get('start', 0):.0f} at confidence 0, left out of "
                     "scripted stills (reports/tunnel_portals.md, Unverified)")
