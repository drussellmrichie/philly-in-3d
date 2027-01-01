"""Where a road goes on at another width with no cross street between, the wider roadway eases into the narrower one
(DESIGN.md 7). The City's centerline gives each segment one width, so a road drawn from it changed width in one step: the
wide carriageway stopped at a square end (Aramingo Avenue at Tacony Street).

`tapers` finds those joints and gives each a run along the narrower road, from the wider one's two edges to its own
(config.WIDTH_TAPERS). The runs are held in the roads layer's meta, `tapers`, one row each: the narrower road's index, which
of its ends (0 or 1), the run's length, the distance from its line to the wider road's edge on its left and on its right
as the run leaves the joint, and the wider road's sidewalk, all in metres. The page draws them after the roads, as short
pieces (app/src/scene/tapers.ts), so no road's index changes. Which joints and how long a run is are illustrative; the two
widths are the roads' own."""
from __future__ import annotations

import numpy as np
import shapely
from scipy.spatial import cKDTree

from . import config
from .paths import SCENE

T = config.WIDTH_TAPERS


def ends(pos: np.ndarray, starts: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per road two rows, its first end and its last: the place, the unit direction leading away from it along the road,
    and the road's length."""
    n = len(starts) - 1
    xy, away, length = np.zeros((2 * n, 2)), np.zeros((2 * n, 2)), np.zeros(2 * n)
    for i in range(n):
        p = pos[starts[i]:starts[i + 1]]
        for e, q in enumerate((p, p[::-1])):
            s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
            k = min(np.searchsorted(s, T["probe_m"]), len(q) - 1)
            d = q[k] - q[0]
            xy[2 * i + e], away[2 * i + e], length[2 * i + e] = q[0], d / max(np.hypot(*d), 1e-9), s[-1]
    return xy, away, length


def joints(pos: np.ndarray, starts: np.ndarray, width: np.ndarray, cls: np.ndarray, live: np.ndarray) -> list[tuple[int, int]]:
    """(the narrower road's end, the wider one's), as rows of `ends`, wherever a road goes on at a width `least_m` or more
    apart and no road crosses there. Where a road forks, only if its branches together are that much narrower. Expressways
    and ramps are left out: theirs is the width of their lanes, and their raised decks have an edge of their own."""
    xy, away, _ = ends(pos, starts)
    ok = np.repeat(live & ~np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES)), 2)
    w = np.repeat(width, 2)
    tree, cos = cKDTree(xy), np.cos(np.radians(T["turn_deg"]))
    best: dict[int, tuple[float, int]] = {}
    for p, q in tree.query_pairs(T["joint_m"]):
        if p // 2 == q // 2 or not (ok[p] and ok[q]) or away[p] @ away[q] > -cos or abs(w[p] - w[q]) < T["least_m"]:
            continue
        a, b = (p, q) if w[p] < w[q] else (q, p)
        legs = [k for k in tree.query_ball_point(xy[b], T["legs_m"]) if k not in (a, b) and np.repeat(live, 2)[k]]
        if any(abs(away[k][0] * away[b][1] - away[k][1] * away[b][0]) > np.sin(np.radians(T["cross_deg"])) for k in legs):
            continue
        beside = sum(w[k] for k in legs if away[k] @ away[b] < -cos)
        if w[b] - w[a] - beside < T["least_m"]:
            continue
        turn = float(away[p] @ away[q])
        if a not in best or turn < best[a][0]:
            best[a] = (turn, b)
    return [(a, b) for a, (_, b) in best.items()]


def edges(xy: np.ndarray, away: np.ndarray, a: int, b: int, half_a: float, half_b: float) -> tuple[float, float]:
    """How far the wider road's (`b`) left and right edges lie from the narrower's (`a`) line at the joint, left and right
    as the run leaves it; never inside the narrower road."""
    n = np.array([-away[a][1], away[a][0]])
    off = float((xy[b] - xy[a]) @ n)
    return max(half_b + off, half_a), max(half_b - off, half_a)


def outline(p: np.ndarray, length: float, left: float, right: float, half: float, n: int = 6) -> shapely.Polygon:
    """The roadway of a run of `length` along `p`, from its first vertex: `left` and `right` of it there, `half` at its end."""
    line = shapely.LineString(p)
    s = np.linspace(0.0, length, n)
    c = shapely.get_coordinates(shapely.line_interpolate_point(line, s))
    t = shapely.get_coordinates(shapely.line_interpolate_point(line, np.minimum(s + 1, line.length))) - \
        shapely.get_coordinates(shapely.line_interpolate_point(line, np.maximum(s - 1, 0)))
    t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
    nrm, f = np.c_[-t[:, 1], t[:, 0]], (s / length)[:, None]
    return shapely.make_valid(shapely.Polygon(np.r_[c + nrm * (left + (half - left) * f), (c - nrm * (right + (half - right) * f))[::-1]]))


def tapers(pos: np.ndarray, starts: np.ndarray, width: np.ndarray, walk: np.ndarray, cls: np.ndarray, live: np.ndarray,
           buildings: np.ndarray) -> list[list[float]]:
    """The runs, as the roads layer's meta holds them. A run that would reach a building is halved until it does not, and
    left out where even the shortest would."""
    xy, away, length = ends(pos, starts)
    tree = shapely.STRtree(buildings)
    rows = []
    for a, b in joints(pos, starts, width, cls, live):
        i, e = divmod(a, 2)
        half = float(width[i]) / 2
        left, right = edges(xy, away, a, b, half, float(width[b // 2]) / 2)
        run = min(max(left - half, right - half) * T["per_m"], T["most_m"], length[a] * T["share"])
        p = pos[starts[i]:starts[i + 1]].astype("float64")
        p = p if e == 0 else p[::-1]
        while run >= T["shortest_m"] and len(tree.query(outline(p, run, left, right, half), predicate="intersects")):
            run /= 2
        if run >= T["shortest_m"]:
            rows.append([i, e, round(run, 1), round(left, 2), round(right, 2), round(float(walk[b // 2]), 2)])
    return rows


def rest(pos: np.ndarray, starts: np.ndarray, width: np.ndarray, walk: np.ndarray, cls: np.ndarray, live: np.ndarray,
         fnode: np.ndarray, tnode: np.ndarray, name: np.ndarray, oneway: np.ndarray, buildings: np.ndarray,
         rows: list[list[float]]) -> list[list[float]]:
    """`rows` and the runs that ease what they leave: wherever a road goes on and no road crosses, each curb of the roads on
    one side of the node (a fork's branches together) that lies inside the other side's gets a run out to it. So a lane's
    width is gained or lost on the side it is on, an expressway's included. A curb where a ramp leaves at an angle is its
    mouth, and is left. Two branches that leave some of the wider road between them each ease to the middle of it."""
    from . import road_joins as rj              # noqa: PLC0415
    out = {(int(r[0]), int(r[1])): list(r) for r in rows}
    tree = shapely.STRtree(buildings)
    cos = np.cos(np.radians(rj.J["beside_deg"]))

    def ease(leg: tuple, step: float, s: float, u: np.ndarray, side_walk: float) -> None:
        """A run from the leg's curb on the side `s` of the road's line `u` (1 its left), `step` out from it at the node."""
        i, e, _, d = leg
        by = step * max(abs(float(d @ u)), 0.5)
        half, hw = float(width[i]) / 2, cls[i] in config.STREET_WIDTH_RULE_CLASSES
        r = out.get((i, e), [i, e, 0.0, half, half, side_walk])
        left = (s > 0) == (float(d @ u) > 0)                     # the curb is on the left as the run leaves the node
        p = pos[starts[i]:starts[i + 1]].astype("float64")
        p = p if e == 0 else p[::-1]
        length = float(np.hypot(*np.diff(p, axis=0).T).sum())
        run = min(max(r[2], by * T["highway_per_m" if hw else "per_m"]), T["highway_most_m" if hw else "most_m"], length * T["share"])
        sides = [max(r[3], half + by) if left else r[3], r[4] if left else max(r[4], half + by)]
        while run >= T["shortest_m"] and not hw and len(tree.query(outline(p, run, *sides, half), predicate="intersects")):
            run /= 2
        if run >= T["shortest_m"]:
            out[(i, e)] = [i, e, round(float(run), 1), round(float(sides[0]), 2), round(float(sides[1]), 2), round(float(r[5]), 2)]

    for q in rj.legs_of(pos, starts, fnode, tnode, live).values():
        if len(q) < 2 or (xy := rj.through(q, name, cls)) is None:
            continue
        a, b = q[xy[0]], q[xy[1]]
        u = b[3] - a[3]; u = u / np.hypot(*u); n = np.array([-u[1], u[0]]); o = (a[2] + b[2]) / 2
        others = [k for z, k in enumerate(q) if z not in xy]
        steep = [k for k in others if abs(k[3] @ u) <= cos]
        if any(oneway[k[0]] not in ("FT", "TF") or cls[k[0]] not in (1, 6) for k in steep):
            continue
        groups = ([a] + [k for k in others if k[3] @ -u > cos], [b] + [k for k in others if k[3] @ u > cos])
        eased = {k: (r[3], r[4]) for k, r in out.items()}
        curbs = [[rj.edge_pair(k, u, n, o, width, eased) for k in g] for g in groups]
        for side in (0, 1):                                     # the left curb, then the right
            s = 1.0 if side == 0 else -1.0
            if any(np.sign(k[3] @ n) == s for k in steep):
                continue
            far = [max(range(len(c)), key=lambda z: s * c[z][side]) for c in curbs]
            step = s * (curbs[0][far[0]][side] - curbs[1][far[1]][side])
            if abs(step) < T["rest_m"]:
                continue
            x = 1 if step > 0 else 0                             # the group whose curb lies inside
            ease(groups[x][far[x]], abs(step), s, u, float(walk[groups[1 - x][far[1 - x]][0]]))
        for g in groups:                                        # a fork's branches that leave some of the trunk between them
            c = sorted(((rj.edge_pair(k, u, n, o, width, eased), k) for k in g), key=lambda z: -sum(z[0]))
            for (p, k), (r, m) in zip(c, c[1:]):
                gap = p[1] - r[0]
                if T["rest_m"] < gap <= T["between_m"]:
                    ease(k, gap / 2, -1.0, u, float(walk[k[0]]))
                    ease(m, gap / 2, 1.0, u, float(walk[m[0]]))
    return list(out.values())


def closed(pos: np.ndarray, starts: np.ndarray, width: np.ndarray, cls: np.ndarray, live: np.ndarray, fnode: np.ndarray,
           tnode: np.ndarray, name: np.ndarray) -> list[list]:
    """How far the page draws each road past its end, to the line across the node where the two pieces of a road meet, so a
    bend opens no crack between their square ends, nor does a fork's branch that starts beside the node: [road, its end,
    metres], at most `close_most_m`. The roads' own vertices stay at the node: whatever follows a road through its ends
    (heights, traffic, the checks) would find it doubling back there."""
    from . import road_joins as rj              # noqa: PLC0415
    out = []
    cos = np.cos(np.radians(rj.J["beside_deg"]))
    for q in rj.legs_of(pos, starts, fnode, tnode, live).values():
        if len(q) < 2 or (xy := rj.through(q, name, cls)) is None:
            continue
        a, b = q[xy[0]], q[xy[1]]
        u = b[3] - a[3]; u = u / np.hypot(*u); o = (a[2] + b[2]) / 2
        for z, (i, e, p, d) in enumerate(q):
            c = float(d @ u)
            if z not in xy and abs(c) <= cos:
                continue
            v = u * np.sign(c)                                   # away from the node, on this leg's side
            k = np.array([-d[1], d[0]]) * width[i] / 2
            by = min(max(float((p + k - o) @ v), float((p - k - o) @ v)) / abs(c), T["close_most_m"])
            if by > T["close_least_m"]:
                out.append([int(i), int(e), round(float(by), 2)])
    return sorted(out)


def of_layer(arr: dict, year: float = 2026.0) -> tuple:
    """`joints`' arguments from the roads layer's arrays: the roads standing in `year`."""
    pos = np.asarray(arr["positions"]).reshape(-1, 2)
    st = np.asarray(arr["startIndices"]).astype(int)
    st = st if st[-1] == len(pos) else np.append(st, len(pos))
    return pos, st, np.asarray(arr["width"]), np.asarray(arr["cls"]), (np.asarray(arr["start"]) <= year) & (np.asarray(arr["end"]) > year)


def check(err, warn) -> None:
    """No road stops at a square end where it goes on narrower: every joint of the drawn roads has its run, but for the
    few where a building stands too near or the narrower piece is too short (config.WIDTH_TAPERS `most_left`)."""
    from .binio import read_layer               # noqa: PLC0415
    if not (SCENE / "roads.json").exists():
        return
    man, arr = read_layer(SCENE, "roads")
    has = {(int(r[0]), int(r[1])) for r in man.get("meta", man).get("tapers", [])}
    left = [a for a, _ in joints(*of_layer(arr)) if divmod(a, 2) not in has]
    (err if len(left) > T["most_left"] else print)(
        f"roads: {len(has):,} changes of width eased; {len(left)} stop at a square end (at most {T['most_left']})")
