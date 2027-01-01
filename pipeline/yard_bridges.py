"""Yard, siding, and spur tracks on their bridges (docs/terrain.md 5, "Yard tracks on bridges").

A yard's tracks lie on the ground, so where one crosses a street the ground would lay it in the street. Such a track
(OpenStreetMap tags the crossing as a way of its own, `bridge`) is carried straight from bank to bank instead:

- `carry` (pipeline/yards.py) joins the bridge way to the first metres of the track it runs on to at each end, so the
  line starts and ends on the banks, and cuts those metres off the track they came from;
- `heights` (pipeline/terrain.py profiles) lays that line straight between the ground at its two ends;
- `gaps` and `faults` (pipeline/rail_checks.py `yard_bridge`) find a bridge a drawn track runs on to that is not drawn,
  and one that is too steep or whose end is off the ground of the track it meets.

A bridge way that no drawn yard track meets (a crossover from one main line to another) ends no track in view, and
stays out, as tunnels do."""
from __future__ import annotations

import numpy as np
import shapely
from shapely.geometry import LineString, Point
from shapely.ops import substring

from . import config

TOUCH_M = 1.0   # two ways whose ends are this near meet (OSM's ways share the point; scene metres are rounded)


def ends(g) -> tuple[Point, Point]:
    return Point(g.coords[0]), Point(g.coords[-1])


def way_in(g, j: int, reach: float = 5.0) -> np.ndarray:
    """The unit direction from end j of a line into it."""
    a, b = (0.0, min(reach, g.length)) if j == 0 else (g.length, max(g.length - reach, 0.0))
    p, q = g.interpolate(a), g.interpolate(b)
    v = np.array([q.x - p.x, q.y - p.y])
    return v / max(float(np.hypot(*v)), 1e-9)


def drawn(sc: np.ndarray, bridge: np.ndarray, tunnel: np.ndarray) -> np.ndarray:
    """Which tracks the yard layer draws: those on the ground, and the bridges that one of them meets, at once or
    through another bridge way."""
    on = ~bridge & ~tunnel
    left = np.flatnonzero(bridge & ~tunnel)
    pts = shapely.points([(c[0], c[1]) for g in sc for c in (g.coords[0], g.coords[-1])]).reshape(-1, 2)
    while len(left):
        tree = shapely.STRtree(pts[on].ravel())
        hit = np.array([len(tree.query(pts[i], predicate="dwithin", distance=TOUCH_M)[0]) > 0 for i in left])
        if not hit.any():
            break
        on[left[hit]] = True
        left = left[~hit]
    return on


def carry(sc: np.ndarray, bridge: np.ndarray) -> np.ndarray:
    """The drawn tracks, scene metres, each bridge carried on over YARD_BRIDGE_BANK_M of the ground track that goes on
    from each of its ends, and that much taken off the ground track."""
    out = np.array(sc, dtype=object)
    bank = config.YARD_BRIDGE_BANK_M
    ground = np.flatnonzero(~bridge)
    for i in np.flatnonzero(bridge):
        for j in (0, 1):
            p, best = ends(out[i])[j], None
            for k in ground:
                g = out[k]
                if g.distance(p) > TOUCH_M or g.length < 2.0:
                    continue
                for e in (0, 1):
                    if ends(g)[e].distance(p) <= TOUCH_M:
                        c = float(way_in(out[i], j) @ way_in(g, e))
                        if c < -0.9 and (best is None or c < best[0]):    # goes on, not back beside it
                            best = (c, k, e)
            if best is None:
                continue
            _, k, e = best
            g, cut = out[k], min(bank, out[k].length - 1.0)
            piece = substring(g, 0, cut) if e == 0 else substring(g, g.length - cut, g.length)
            out[k] = substring(g, cut, g.length) if e == 0 else substring(g, 0, g.length - cut)
            q = list(piece.coords) if e == 1 else list(piece.coords)[::-1]      # toward the bridge
            own = list(out[i].coords)
            out[i] = LineString(q + own[1:]) if j == 0 else LineString(own[:-1] + q[::-1])
    return out


def banked(lines: list[np.ndarray], bridge: np.ndarray) -> np.ndarray:
    """(lines, 2): whether each end of each line meets a yard track that lies on the ground."""
    tree = shapely.STRtree([LineString(q) for q, b in zip(lines, bridge) if not b and len(q) > 1])
    pts = shapely.points(np.array([(q[0], q[-1]) for q in lines]).reshape(-1, 2))
    hit = np.zeros(len(pts), bool)
    hit[np.unique(tree.query(pts, predicate="dwithin", distance=TOUCH_M)[0])] = True
    return hit.reshape(-1, 2)


def heights(lines: list[np.ndarray], bank: np.ndarray, ground, rails: list[np.ndarray], step: float) -> list[dict]:
    """Each bridge line every `step` metres with its height: straight between its two ends, and never under the ground.
    An end on a bank (`bank`, from `banked`) lies on the ground there. Any other runs out in mid-air into a main line
    beside it: it takes the height of the nearest within YARD_BRIDGE_MEET_M (`rails`: samples x, y, z), or, with none,
    of the bridge's other end. So does the low end of one that would be steeper than a railroad's limit
    (RAIL_CHECK_GRADE_MAX), where a main line is as near. `ground(x, y)`: today's ground."""
    from scipy.spatial import cKDTree
    R = np.concatenate(rails) if rails else np.zeros((0, 3))
    tree = cKDTree(R[:, :2]) if len(R) else None
    out = []
    for q, on in zip(lines, bank):
        g = LineString(q)
        s = np.linspace(0.0, g.length, max(2, int(np.ceil(g.length / step)) + 1))
        s = np.unique(np.r_[s, shapely.line_locate_point(g, shapely.points(q))])      # keep the line's own corners
        xy = shapely.get_coordinates(shapely.line_interpolate_point(g, s))
        h = np.asarray(ground(xy[:, 0], xy[:, 1]), float)
        z = [h[0] if on[0] else None, h[-1] if on[1] else None]
        for e, v in ((0, 0), (1, -1)):
            if z[e] is None and tree is not None:
                d, k = tree.query(xy[v])
                if d <= config.YARD_BRIDGE_MEET_M:
                    z[e] = max(float(R[k, 2]), h[v])
        z = [z[e] if z[e] is not None else z[1 - e] if z[1 - e] is not None else h[-e] for e in (0, 1)]
        if tree is not None and abs(z[1] - z[0]) > config.RAIL_CHECK_GRADE_MAX[1] * g.length:
            low = int(z[1] < z[0])       # too steep for a railroad: the low end is on the main line's deck, not the ground below
            near = tree.query_ball_point(xy[-low], config.YARD_BRIDGE_MEET_M)
            z[low] = max([z[low], *R[near, 2]])
        out.append({"xs": xy[:, 0], "ys": xy[:, 1], "s": s, "h": h, "z": np.maximum(np.interp(s, [0, g.length], z), h)})
    return out


def lines_of(layer: dict) -> tuple[list[np.ndarray], np.ndarray]:
    si, p = layer["startIndices"], np.asarray(layer["positions"], float).reshape(-1, 2)
    return [p[si[i]:si[i + 1]] for i in range(len(si) - 1)], np.asarray(layer.get("bridge", np.zeros(len(si) - 1)), int) == 1


def faults(layer: dict, prof: dict, ground) -> list[tuple[float, float, float, str]]:
    """(x, y, how much, what) of each drawn bridge that has no heights, is steeper than a railroad's limit, or ends on a
    bank farther than YARD_BRIDGE_STEP_MAX_M over or under the ground there."""
    lines, on = lines_of(layer)
    psi, pp = prof["startIndices"], np.asarray(prof["positions"], float).reshape(-1, 2)
    of = {int(prof["src"][k]): k for k in np.flatnonzero(np.asarray(prof["which"]) == 3)}
    bank, out = banked(lines, on), []
    for i in np.flatnonzero(on):
        if i not in of:
            out.append((*lines[i].mean(axis=0), 0.0, "on its bridge with no height of its own"))
            continue
        a, b = psi[of[i]], psi[of[i] + 1]
        q, z = pp[a:b], np.asarray(prof["tgz"][a:b], float)
        g = abs(z[-1] - z[0]) / max(float(np.hypot(*np.diff(q, axis=0).T).sum()), 1e-9)
        if g > config.RAIL_CHECK_GRADE_MAX[1]:
            out.append((*q[len(q) // 2], g, f"{g:.1%} from end to end, limit {config.RAIL_CHECK_GRADE_MAX[1]:.1%}"))
            continue
        for e, v in ((0, 0), (1, -1)):
            d = abs(z[v] - float(ground(q[v, 0], q[v, 1])))
            if bank[i, e] and d > config.YARD_BRIDGE_STEP_MAX_M:
                out.append((*q[v], d, f"its end is {d:.1f} m off the track it meets"))
                break
    return out


def gaps(tracks: np.ndarray, bridge: np.ndarray, tunnel: np.ndarray, lines: list[np.ndarray]) -> list[tuple[float, float, float]]:
    """(x, y, metres) of each OSM bridge that a drawn yard track runs on to and that no drawn line follows."""
    tree = shapely.STRtree([LineString(q) for q in lines if len(q) > 1])
    want, out = drawn(tracks, bridge, tunnel) & bridge, []
    for i in np.flatnonzero(want):
        m = tracks[i].interpolate(0.5, normalized=True)
        if not len(tree.query(m, predicate="dwithin", distance=TOUCH_M)):
            out.append((m.x, m.y, float(tracks[i].length)))
    return out
