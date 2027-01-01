"""How well the pieces of a road meet: at every node where one road carries on through, the step in each curb line, the jump
of each painted line, the lines and lanes that stop there, and the crack a bend opens in the surface. `measure` takes the
roads and lines as drawn and gives one row for each such node (config.ROAD_JOINS; docs/road_markings.md, "Joins")."""
from __future__ import annotations

from collections import defaultdict

import numpy as np
import pandas as pd
import shapely

from . import config
from .paths import SCENE

J = config.ROAD_JOINS
FILE = SCENE / "road_joins.parquet"
LANE = {"lane", "centre", "merge line", "traced"}
SIDE = {"park", "edge", "bike", "buffer", "bus", "median edge", "gore edge"}
YELLOW = {3, 10, 24}


def legs_of(pos, starts, fnode, tnode, live) -> dict[int, list[tuple[int, int, np.ndarray, np.ndarray]]]:
    """node -> (road, its end 0 or 1, the end's place, the direction leading away along the road)."""
    out = defaultdict(list)
    for i in np.flatnonzero(live):
        p = pos[starts[i]:starts[i + 1]].astype("float64")
        if len(p) < 2:
            continue
        for e, q in enumerate((p, p[::-1])):
            s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
            if s[-1] < 0.5:
                break
            t = min(J["probe_m"], s[-1])
            d = np.array([np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])]) - q[0]
            out[int(fnode[i] if e == 0 else tnode[i])].append((int(i), e, q[0], d / max(np.hypot(*d), 1e-9)))
    return out


def through(q: list, name, cls) -> tuple[int, int] | None:
    """The two legs of a node that are one road going on through it: the same name first, then the same kind of road, then
    the straightest."""
    cos, best = np.cos(np.radians(J["turn_deg"])), None
    for x in range(len(q)):
        for y in range(x):
            a, b = q[x], q[y]
            c = float(a[3] @ b[3])
            if a[0] == b[0] or c > -cos:
                continue
            ca, cb = cls[a[0]], cls[b[0]]
            key = (name[a[0]] != name[b[0]], (ca in (1, 6)) != (cb in (1, 6)), abs(int(ca) - int(cb)), c)
            if best is None or key < best[0]:
                best = (key, x, y)
    return best[1:] if best else None


def edge_pair(leg, u, n, o, width, eased) -> tuple[float, float]:
    """Where the leg's two curbs lie at the node, to the left and to the right (negative) of the road's line through it."""
    i, e, p, d = leg
    c = float(d @ u)
    c = np.sign(c) * max(abs(c), 0.5)
    off, c = float((p - o - d * (float((p - o) @ u) / c)) @ n), abs(c)     # where its line crosses the node, however far the end runs on
    left = right = width[i] / 2
    if (i, e) in eased:
        a, b = eased[(i, e)]
        left, right = (a, b) if d @ u > 0 else (b, a)
    return off + left / c, off - right / c


def paint_near(leg, u, n, o, lines, rec) -> list[tuple[str, bool, float, float]]:
    """The leg's lines along the road: (kind, yellow, how far left of the road's line through the node it is where it ends or
    passes nearest, how far from the node that is, the leg, the line, and which of its ends)."""
    out = []
    for k in lines:
        if rec[k][5] not in LANE | SIDE:
            continue
        c = rec[k][8]
        for z, w in ((c[0], c[1]), (c[-1], c[-2])):
            t = float((z - o) @ leg[3])
            if t > J["look_m"]:
                continue
            v = w - z
            if abs(float(v @ leg[3])) < 0.8 * np.hypot(*v):
                continue
            out.append((rec[k][5], rec[k][0] in YELLOW, float((z - o) @ n), t, leg, k, 0 if z is c[0] or np.array_equal(z, c[0]) else -1))
    return out


def match(a: list, b: list) -> tuple[list[tuple[tuple, tuple]], list, list]:
    """Lines of the two sides paired, nearest first, one colour with itself: the pairs, and what is left of each."""
    pairs = sorted((abs(p[2] - q[2]), x, y) for x, p in enumerate(a) for y, q in enumerate(b)
                   if p[1] == q[1] and (p[0] in LANE) == (q[0] in LANE) and abs(p[2] - q[2]) <= J["same_line_m"])
    ua, ub, got = set(), set(), []
    for d, x, y in pairs:
        if x not in ua and y not in ub:
            ua.add(x); ub.add(y); got.append((a[x], b[y]))
    return got, [p for x, p in enumerate(a) if x not in ua], [q for y, q in enumerate(b) if y not in ub]


def joins_of(pos, starts, fnode, tnode, live, name, cls, oneway):
    """Each node where a road goes on: (node, kind, its two legs a and b, the legs beside each, the ramps, the ones that leave
    or cross, the road's direction there, its left, the node's place)."""
    cos = np.cos(np.radians(J["beside_deg"]))
    for node, q in legs_of(pos, starts, fnode, tnode, live).items():
        if len(q) < 2 or (xy := through(q, name, cls)) is None:
            continue
        a, b = q[xy[0]], q[xy[1]]
        rest = [k for z, k in enumerate(q) if z not in xy]
        u = b[3] - a[3]; u = u / np.hypot(*u); n = np.array([-u[1], u[0]]); o = (a[2] + b[2]) / 2
        beside_a, beside_b = [k for k in rest if k[3] @ -u > cos], [k for k in rest if k[3] @ u > cos]
        steep = [k for k in rest if abs(k[3] @ u) <= cos]
        ramps = [k for k in steep if oneway[k[0]] in ("FT", "TF") and cls[k[0]] in (1, 6)]
        sides = {np.sign(k[3] @ n) for k in steep if k not in ramps}
        kind = ("crossing" if len(sides) == 2 else "side street" if sides else "ramp" if ramps else
                "fork" if rest else "plain")
        yield node, kind, a, b, beside_a, beside_b, ramps, steep, u, n, o


def join_lines(lines: list, rec: list, pos, starts, width, cls, live, keep) -> tuple[int, int]:
    """At each node that no other road crosses, a line of one side and the line of the other side that carries it on
    (`match`, a fork's branches included) brought together: a lane or centre line that stops short is carried on to the node
    along its road, unless a crosswalk, a stop bar, or another road's line lies in the way, and the one on the branch (or
    the narrower piece) then eases over to the other. Changes `lines` in place; returns (lines carried on, lines eased)."""
    of, rec2 = defaultdict(list), []
    for k, r in enumerate(rec):
        rec2.append((*r[:8], np.asarray(lines[k].coords)[:, :2])); of[int(r[7])].append(k)
    paint = shapely.STRtree(lines)
    on = moved = 0
    for _, kind, a, b, beside_a, beside_b, _, _, u, n, o in joins_of(
            pos, starts, keep.fnode_.values, keep.tnode_.values, live, keep.stname.fillna("").values, cls, keep.oneway.astype(str).values):
        if kind in ("crossing", "side street"):
            continue
        pa, pb = ([p for leg in legs for p in paint_near(leg, u, n, o, of[leg[0]], rec2)] for legs in ([a, *beside_a], [b, *beside_b]))
        here = {leg[0] for leg in (a, b, *beside_a, *beside_b)}
        for p, q in match(pa, pb)[0]:
            ends = []
            for kind_, _, off, t, leg, k, z in (p, q):
                c = np.asarray(lines[k].coords)[:, :2]
                c = c if z == 0 else c[::-1]                                     # from the node out
                if kind_ in LANE and t > J["reach_m"]:
                    way = shapely.LineString(pos[starts[leg[0]]:starts[leg[0] + 1]])
                    way = way if leg[1] == 0 else way.reverse()
                    s1 = way.project(shapely.Point(c[0]))
                    s = np.r_[np.arange(0.0, max(s1 - 0.5, 0.0), 3.0)]
                    if len(s) and s1 < way.length:
                        w0, w1 = (shapely.get_coordinates(shapely.line_interpolate_point(way, np.clip(s + d, 0, way.length))) for d in (-0.5, 0.5))
                        t_ = (w1 - w0) / np.maximum(np.hypot(*(w1 - w0).T), 1e-9)[:, None]
                        e0, e1 = (np.asarray(way.interpolate(np.clip(s1 + d, 0, way.length)).coords[0]) for d in (-0.5, 0.5))
                        v = (e1 - e0) / max(np.hypot(*(e1 - e0)), 1e-9)
                        side = float((c[0] - (e0 + e1) / 2) @ np.array([-v[1], v[0]]))
                        more = (w0 + w1) / 2 + np.column_stack([-t_[:, 1], t_[:, 0]]) * side
                        path = shapely.LineString(np.vstack([more, c[:1]]))
                        clash = [m for m in paint.query(path, predicate="dwithin", distance=J["clear_m"]) if m != k and
                                 (rec[m][5] in ("crosswalk", "stop bar") or
                                  (int(rec[m][7]) in here and int(rec[m][7]) != leg[0] and rec[m][5] in LANE | SIDE
                                   and m not in (p[5], q[5])))]
                        if not clash:
                            c = np.vstack([more, c]); on += 1
                ends.append([c, float((c[0] - o) @ n), leg, k, z])
            gap = ends[0][1] - ends[1][1]
            if 0.05 < abs(gap):
                # the branch's line moves, or the narrower piece's; the other where that one is too short to ease on
                first = (0 if beside_a else 1) if bool(beside_a) != bool(beside_b) else int(width[b[0]] < width[a[0]])
                room = [float(np.hypot(*np.diff(e[0], axis=0).T).sum()) * config.WIDTH_TAPERS["share"] for e in ends]
                x = first if room[first] >= min(room[1 - first], J["ease_per_m"] * abs(gap)) else 1 - first
                run = min(J["ease_per_m"] * abs(gap), room[x])
                if run >= J["ease_least"] * abs(gap):
                    c = ends[x][0]
                    s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
                    at = np.unique(np.r_[s, np.arange(0.0, run, 4.0), run])
                    c = np.column_stack([np.interp(at, s, c[:, 0]), np.interp(at, s, c[:, 1])])
                    ends[x][0] = c + np.outer((ends[1 - x][1] - ends[x][1]) * np.clip(1 - at / run, 0, None), n)
                    moved += 1
            for c, _, _, k, z in ends:
                lines[k] = shapely.LineString(c if z == 0 else c[::-1])
    return on, moved


def measure(pos, starts, width, cls, live, fnode, tnode, name, oneway, seg_id, ctrl, tapers, lines, rec, lanes, source) -> pd.DataFrame:
    """One row for each node where a road goes on. `lines` and `rec` are markings' (rec[k][5] the kind, rec[k][7] the road);
    `lanes`: (road, end) -> the recorded count or None; `source`: what gave each road its width."""
    eased = {(int(t[0]), int(t[1])): (float(t[3]), float(t[4])) for t in tapers}
    of, rec2 = defaultdict(list), []
    for k, r in enumerate(rec):
        rec2.append((*r[:8], np.asarray(lines[k].coords)[:, :2])); of[int(r[7])].append(k)
    length = np.array([np.hypot(*np.diff(pos[starts[i]:starts[i + 1]], axis=0).T).sum() for i in range(len(starts) - 1)])
    rows = []
    for node, kind, a, b, beside_a, beside_b, ramps, steep, u, n, o in joins_of(pos, starts, fnode, tnode, live, name, cls, oneway):
        ea = np.array([edge_pair(k, u, n, o, width, eased) for k in [a, *beside_a]])
        eb = np.array([edge_pair(k, u, n, o, width, eased) for k in [b, *beside_b]])
        step_l, step_r = eb[:, 0].max() - ea[:, 0].max(), eb[:, 1].min() - ea[:, 1].min()
        # a curb where a road leaves at an angle is no step: its mouth is there
        open_l = any(np.sign(k[3] @ n) > 0 for k in steep); open_r = any(np.sign(k[3] @ n) < 0 for k in steep)
        pa = paint_near(a, u, n, o, of[a[0]], rec2); pb = paint_near(b, u, n, o, of[b[0]], rec2)
        pa += [p for k in beside_a for p in paint_near(k, u, n, o, of[k[0]], rec2)]
        pb += [p for k in beside_b for p in paint_near(k, u, n, o, of[k[0]], rec2)]
        got, la, lb = match(pa, pb)
        got = [(abs(p[2] - q[2]), max(p[3], 0) + max(q[3], 0)) for p, q in got]
        ln = [p for p in la + lb if p[0] in LANE]
        gaps = [g for _, g in got]
        na, nb = lanes.get(a[:2]), lanes.get(b[:2])
        ra = [lanes.get(k[:2]) for k in beside_a]; rb = [lanes.get(k[:2]) for k in beside_b + ramps]
        turn = np.degrees(np.arccos(np.clip(-(a[3] @ b[3]), -1, 1)))
        rows.append(dict(
            node=node, kind=kind, ctrl=ctrl.get(node) or "", x=o[0], y=o[1], name=name[a[0]] or name[b[0]], cls=int(min(cls[a[0]], cls[b[0]])),
            i=a[0], j=b[0], seg_i=int(seg_id[a[0]]), seg_j=int(seg_id[b[0]]), end_i=a[1], end_j=b[1], w_i=width[a[0]], w_j=width[b[0]],
            len_i=length[a[0]], len_j=length[b[0]], src_i=source[a[0]], src_j=source[b[0]], one=(oneway[a[0]] in ("FT", "TF")) + (oneway[b[0]] in ("FT", "TF")),
            step_l=0.0 if open_l else step_l, step_r=0.0 if open_r else step_r, open_l=open_l, open_r=open_r, raw_l=step_l, raw_r=step_r,
            apart=float(np.hypot(*(a[2] - b[2]))), eased=a[:2] in eased or b[:2] in eased,
            jump=max((d for d, _ in got), default=0.0), gap=max(gaps, default=0.0), lost=len(ln), met=len(got),
            paint_i=len(pa), paint_j=len(pb), lanes_i=na, lanes_j=nb,
            w_beside_i=float(sum(width[k[0]] for k in beside_a)), w_beside_j=float(sum(width[k[0]] for k in beside_b)),
            lanes_beside_i=sum(x or 0 for x in ra), lanes_beside_j=sum(x or 0 for x in rb), others=len(beside_a) + len(beside_b) + len(steep),
            turn=turn, crack=max(width[a[0]], width[b[0]]) / 2 * 2 * np.tan(np.radians(turn) / 2)))
    return pd.DataFrame(rows)


def record(lines, rec, keep) -> None:
    """Measures today's roads with the lines just drawn on them, and writes one row for each join (data/scene/road_joins.parquet,
    which `check` counts). Called by `pipeline markings`, the last step that draws either."""
    from .binio import read_layer               # noqa: PLC0415
    man, a = read_layer(SCENE, "roads")
    blank = np.full(len(keep), "")
    d = measure(np.asarray(a["positions"]).reshape(-1, 2), np.asarray(a["startIndices"]).astype(int), np.asarray(a["width"], float), a["cls"],
                (np.asarray(a["start"]) <= 2026) & (np.asarray(a["end"]) > 2026), keep.fnode_.values, keep.tnode_.values,
                keep.stname.fillna("").values, keep.oneway.astype(str).values, keep.seg_id.values, {}, man.get("meta", man).get("tapers", []),
                lines, rec, {}, blank)
    d["step"] = np.maximum(d.step_l.abs(), d.step_r.abs())
    d[["node", "kind", "name", "x", "y", "seg_i", "seg_j", "step", "jump", "gap", "lost"]].to_parquet(FILE, index=False)


def counts(d: pd.DataFrame) -> dict[str, int]:
    """How many joins are abrupt, where no other road crosses or leaves: a step in a curb, by the kind of join, and lines
    that jump sideways or stop short."""
    d = d[d.kind.isin(["plain", "fork", "ramp"])]
    return {**{f"curb step, {k}": int(((d.kind == k) & (d.step >= J["step_m"])).sum()) for k in ("plain", "fork", "ramp")},
            "line jump": int((d.jump > J["jump_m"]).sum()), "line gap": int((d.gap > J["gap_m"]).sum())}


def check(err, warn) -> None:
    """validate's part: no more abrupt joins than config.ROAD_JOINS `most` allows, which only goes down."""
    if not FILE.exists():
        warn("road joins: not measured yet (run `pipeline markings`)")
        return
    for k, n in counts(pd.read_parquet(FILE)).items():
        most = J["most"][k]
        if n > most:
            err(f"road joins, {k}: {n}, at most {most} allowed (data/scene/road_joins.parquet names them)")
        elif n < most:
            warn(f"road joins, {k}: {n}, {most} allowed: lower config.ROAD_JOINS `most`")
