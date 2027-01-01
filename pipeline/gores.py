"""The striped gore where an expressway or a ramp parts from another, or joins it (docs/road_markings.md 3, "Highways").

At a fork (`network.fork_shift`: the branches that run on from the widest road at a node of expressways and ramps) the
branches' drawn strips lie over each other until they have drawn apart. There each branch's edge line on the side of the
other would cross the other's lanes. Between two neighbouring branches:

- up to where their edge lines part, neither edge line is drawn: the paving is one road, and one broken line, where the
  branch on the left has its edge, divides their lanes;
- from there to where the two strips part, or their ends, both are solid white (MUTCD 11th edition 3B.08: channelizing
  lines on both sides of the gore's neutral area), with white chevrons between them that point toward the traffic
  (3B.25, optional there; by rule here).

All of it is by rule (illustrative detail, DESIGN.md 2 rule 8). A fork whose branches do not lie over or against each
other has no gore."""
from __future__ import annotations

from collections import Counter, defaultdict

import numpy as np
import shapely
from shapely.geometry import LineString

from . import config

G = config.MARKINGS_GORE


def edge(g: LineString, at_end: int, off, step: float, reach: float) -> tuple[np.ndarray, np.ndarray]:
    """Points every `step` along the line `off(s)` to the left of `g`, from its end `at_end` (0 start, 1 end) inward for
    `reach` at most, and each one's distance along `g`."""
    s = np.arange(0.0, min(reach, g.length) + 1e-9, step)
    s = s if at_end == 0 else g.length - s
    p = shapely.get_coordinates(shapely.line_interpolate_point(g, s))
    u = (shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(s + 1.0, g.length)))
         - shapely.get_coordinates(shapely.line_interpolate_point(g, np.maximum(s - 1.0, 0.0))))
    u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]
    return p + np.column_stack([-u[:, 1], u[:, 0]]) * np.asarray(off(s))[:, None], s


def gap(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """How far line `b` lies to the right of each point of line `a` (negative: they have crossed), and the index of b's
    nearest point."""
    d = np.hypot(a[:, None, 0] - b[None, :, 0], a[:, None, 1] - b[None, :, 1])
    j = d.argmin(axis=1)
    u = np.gradient(a, axis=0)
    v = b[j] - a
    return np.where(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0] <= 0, 1.0, -1.0) * d[np.arange(len(a)), j], j


def neutral(sep: np.ndarray, paved: float) -> tuple[int, int] | None:
    """Where the gore's neutral area begins and ends along two edge lines `sep` apart (positive once they have parted),
    as indices: from their last crossing (or the fork, where they
    start side by side) to where the paving between them ends (`paved` apart), or to their last point.
    None where the paving ends at once or the lines never part."""
    wide = np.flatnonzero(sep > paved)
    last = int(wide[0]) if len(wide) else len(sep) - 1
    over = np.flatnonzero(sep[:last + 1] <= G["parted_m"])
    first = int(over[-1]) + 1 if len(over) else 0
    return (first, last) if last > first else None


def chevrons(a: np.ndarray, b: np.ndarray, toward_node: bool) -> list[LineString]:
    """Chevrons between two lines sampled together (the same index is the same place along the gore), pointing at the
    traffic: toward the fork where it parts there, away from it where it joins."""
    s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(a, axis=0).T))]
    at = lambda q, x: np.array([np.interp(x, s, q[:, 0]), np.interp(x, s, q[:, 1])])  # noqa: E731
    out = []
    for x in np.arange(G["chevron_m"] / 2, s[-1], G["chevron_m"]):
        w = float(np.hypot(*(at(a, x) - at(b, x))))
        tail = x + w / 2 if toward_node else x - w / 2
        if w < G["least_m"] or not 0 <= tail <= s[-1]:
            continue
        out.append(LineString([at(a, tail), (at(a, x) + at(b, x)) / 2, at(b, tail)]))
    return out


def fork_gores(lines, oneway, width, inset, offset, ends) -> tuple[dict, dict, Counter]:
    """The cuts to edge lines and the lines to add at every fork of one-way expressways and ramps: segment index ->
    [(side, from, to)] and segment index -> [(kind, line)]. `inset`: how far each segment's edge lines lie in from its
    strip's edges; `offset(i)`: how far the middle of segment i's strip lies left of its line, by distance along it;
    `ends`: network._ends of the expressways and ramps."""
    cuts, add, n = defaultdict(list), defaultdict(list), Counter()
    for group in ends.values():
        if len(group) < 3:
            continue
        t = max(group, key=lambda x: width[x[0]])
        br = [x for x in group if x is not t and float(x[2] @ t[2]) <= -config.FORK_SHIFT["run_on_cos"]]
        if len(br) < 2:
            continue
        n["forks"] += 1
        d = -t[2]
        br.sort(key=lambda x: -float(d[0] * x[2][1] - d[1] * x[2][0]))       # leftmost first, going away from the trunk
        for p, q in zip(br[:-1], br[1:]):
            if not all(oneway[x[0]] in ("FT", "TF") for x in (p, q)):
                continue
            out = [(oneway[i] == "FT") == (e == 0) for i, e, _ in (p, q)]     # its traffic leaves the node
            if out[0] != out[1]:
                continue
            # the left branch's right edge and the right branch's left edge, as seen going away from the node
            got = []
            for (i, e, _), right in ((p, True), (q, False)):
                side = (-1 if right else 1) * (1 if e == 0 else -1)          # left of the line's own direction or right
                half, mid = float(width[i]) / 2 - float(inset[i]), offset(i)
                got.append((i, side, *edge(lines[i], e, lambda s, side=side, half=half, mid=mid: side * half + mid(s),
                                           G["step_m"], G["reach_m"])))
            (i, si, a, sa), (j, sj, b, sb) = got
            if min(len(a), len(b)) < 3:
                continue
            sep, near = gap(a, b)
            z = neutral(sep, float(inset[i]) + float(inset[j]))
            if z is None:
                n["apart"] += 1
                continue
            k0, k1 = z
            for m, side, s, k in ((i, si, sa, k1), (j, sj, sb, int(near[k1]))):
                cuts[m].append((side, min(s[0], s[k]), max(s[0], s[k])))
            if sa[0] != sa[k0] and abs(sa[k0] - sa[0]) >= G["divide_min_m"]:
                add[i].append(("lane", LineString(a[:k0 + 1])))
            b2 = b[near]
            if k1 - k0 >= 2:
                add[i].append(("gore edge", LineString(a[k0:k1 + 1])))
                bb = b2[k0:k1 + 1]
                keep = np.r_[True, np.hypot(*np.diff(bb, axis=0).T) > 0.01]
                if keep.sum() >= 2:
                    add[j].append(("gore edge", LineString(bb[keep])))
                add[i] += [("gore stripe", c) for c in chevrons(a[k0:k1 + 1], bb, toward_node=out[0])]
            n["gores"] += 1
            n["gore_m"] += float(abs(sa[k1] - sa[k0]))
    return cuts, add, n
