"""At-grade ramps that run beside a street (DESIGN.md 7; docs/design/network.md, Roads).

The City's centreline gives a ramp that leaves a street (or joins one) its own line, often on or beside the street's
for a stretch before it turns away. Drawn at their widths, the two strips overlap there: two roads, one over the
other, each with its own edge lines, and the street's parked cars in the ramp. A merge is drawn as one paved surface
that widens and then parts:

- the ramp's strip is moved off the street's, to the side the ramp parts to, so that its lane lies against the
  street's edge (its inner shoulder over the street's edge); where its own line is already farther out, it is left;
- the street has no parking lane on that side (`pipeline streets`);
- one solid line divides the ramp's lane from the street's (the street's edge), where the ramp's inner edge line is
  not drawn; where the ramp's lane moves away from that line, a second line follows the lane's edge and the striped
  gore lies between them, to where the two strips part (`pipeline markings`; the lines and stripes are by rule,
  illustrative detail, DESIGN.md 2 rule 8).

Which ramps (# heuristic, config.RAMP_MERGE): points every step_m along each ramp where the two drawn strips overlap,
the street runs the ramp's way, and the point lies off both of the street's ends; runs of at least min_run_m. A ramp or
street on an OSM bridge or in a tunnel there is not at grade, and is left as it is (its height is the terrain step's).
Heights are not changed.

Writes data/scene/ramp_merges.parquet (one row per merge), ramp_geoms.parquet (each moved ramp's line, scene metres,
as WKB), ramp_merge_lines.parquet (the dividing line, the gore's edge, and its stripes), and reports/ramp_merges.md.
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import shapely
from scipy.ndimage import maximum_filter1d
from shapely.geometry import LineString, Point

from . import config
from .paths import RAW, REPORTS, SCENE

P = config.RAMP_MERGE


def frame(g: LineString, s: float) -> tuple[np.ndarray, np.ndarray]:
    """The point at distance `s` along `g` and the unit tangent there (over 2 m)."""
    a, b = g.interpolate(max(0.0, s - 1.0)), g.interpolate(min(g.length, s + 1.0))
    t = np.array([b.x - a.x, b.y - a.y])
    t /= max(float(np.hypot(*t)), 1e-9)
    p = g.interpolate(s)
    return np.array([p.x, p.y]), t


def structure_lines() -> list:
    """OSM bridge and tunnel ways of expressways, ramps, and streets (terrain._structure_chains), scene metres."""
    from .terrain import _structure_chains      # noqa: PLC0415 (read only: the terrain step's OSM structures)
    sp = RAW / "osm_structures.json"
    if not sp.exists():
        return []
    sj = RAW / "osm_street_bridges.json"
    chains = _structure_chains(json.loads(sp.read_text()), json.loads(sj.read_text()) if sj.exists() else None)
    return [c["geom"] for c in chains if c["kind"] in ("road", "street")]


def samples(geoms, cls, width, shift, on_deck, structures) -> dict[int, list[dict | None]]:
    """For each ramp (cls 6), a list over its sample points (every step_m, both ends included) of the street it lies
    beside there, or None: `j` the street, `d` the point's distance left of the street's strip centre (its
    centreline moved `shift[j]` left), `hs` the street's half width, `n` the street's left normal, `q` the street's
    centreline point square to it, `p` and `t` the ramp's point and tangent."""
    streets = np.flatnonzero(np.isin(cls, list(P["streets"])) & ~on_deck &
                             np.array([g is not None and g.geom_type == "LineString" for g in geoms]))
    tree = shapely.STRtree(geoms[streets])
    stree = shapely.STRtree(structures) if structures else None
    reach = float(np.nanmax(width[streets])) / 2 + float(np.nanmax(width[cls == 6], initial=0)) / 2 + 1.0
    out = {}
    for i in np.flatnonzero(cls == 6):
        g = geoms[i]
        if g is None or g.geom_type != "LineString" or g.length < P["min_run_m"]:
            continue
        hr = width[i] / 2
        n_s = max(2, int(np.ceil(g.length / P["step_m"])) + 1)
        row: list[dict | None] = []
        for s in np.linspace(0.0, g.length, n_s):
            p, t = frame(g, s)
            pt = Point(p)
            if stree is not None and len(stree.query(pt, predicate="dwithin", distance=P["structure_m"])):
                row.append(None)
                continue
            best = None
            for jj in tree.query(pt, predicate="dwithin", distance=reach):
                j = int(streets[jj])
                h = geoms[j]
                u = h.project(pt)
                if u < P["end_m"] or u > h.length - P["end_m"]:
                    continue
                q, th = frame(h, u)
                if abs(float(t @ th)) < P["parallel"]:
                    continue
                n = np.array([-th[1], th[0]])
                d = float((p - q) @ n) - float(shift[j])
                hs = width[j] / 2
                if abs(d) >= hs + hr:
                    continue
                if best is None or abs(d) - hs < abs(best["d"]) - best["hs"]:
                    # `edge`: the strips touch, but by less than overlap_tol_m: a run's gore may end there, none starts
                    best = {"j": j, "d": d, "hs": hs, "n": n, "q": q, "shift": float(shift[j]), "p": p, "t": t, "s": s,
                            "edge": abs(d) >= hs + hr - P["overlap_tol_m"]}
            row.append(best)
        out[int(i)] = row
    return out


def runs_of(row: list[dict | None], step: float) -> list[tuple[int, int]]:
    """The runs of consecutive samples beside a street (index ranges, inclusive) at least min_run_m long; a gap of
    one sample (a street's end at a junction, `end_m`) between two samples beside the same street line is bridged."""
    ok = np.array([r is not None and not r["edge"] for r in row])
    for k in range(1, len(row) - 1):
        if not ok[k] and ok[k - 1] and ok[k + 1] and (row[k] is None or row[k]["edge"]):
            ok[k] = True
    edge = np.array([r is not None and r["edge"] for r in row])
    out, k = [], 0
    while k < len(ok):
        if not ok[k]:
            k += 1
            continue
        e = k
        while e + 1 < len(ok) and ok[e + 1]:
            e += 1
        if (e - k) * step >= P["min_run_m"] - 1e-9:
            # carried on over the samples where the strips still touch: the gore ends where they part
            a, b = k, e
            while a > 0 and edge[a - 1]:
                a -= 1
            while b + 1 < len(row) and edge[b + 1]:
                b += 1
            out.append((a, b))
        k = e + 1
    return out


def fill_gaps(row: list[dict | None], a: int, b: int) -> list[dict]:
    """The run's samples, a bridged gap taking its neighbours' street, moved to the gap's own point."""
    out = []
    for k in range(a, b + 1):
        r = row[k]
        if r is None:
            nb = row[k - 1]
            nx = row[k + 1]
            r = dict(nb)
            r["p"], r["t"], r["s"] = (nb["p"] + nx["p"]) / 2, nb["t"], (nb["s"] + nx["s"]) / 2
            r["q"] = (nb["q"] + nx["q"]) / 2
            r["d"] = (nb["d"] + nx["d"]) / 2
        out.append(r)
    return out


def side_of(run: list[dict], at_start: bool, at_end: bool) -> int:
    """The side of the street (+1 its left) the ramp parts to: its side where the run ends off the ramp's ends (the
    farther out of two such ends), else where it lies farther out."""
    ends = [r for r, at in ((run[0], at_start), (run[-1], at_end)) if not at] or [run[0], run[-1]]
    r = max(ends, key=lambda r: abs(r["d"]))
    if abs(r["d"]) < 1e-6:
        r = max(run, key=lambda r: abs(r["d"]))
    return 1 if r["d"] >= 0 else -1


def merge(geoms: np.ndarray, cls: np.ndarray, width: np.ndarray, shift: np.ndarray, shoulder: np.ndarray,
          on_deck: np.ndarray, seg_ids: np.ndarray, structures: list | None = None) -> tuple[np.ndarray, pd.DataFrame,
                                                                                               pd.DataFrame]:
    """Each at-grade ramp beside a street moved beside it (module docstring). `geoms` scene-metre lines, `width` the
    drawn widths, `shift` the strips' centre shifts (network.centre_shift), `shoulder` each ramp's shoulder (NaN: by
    class), `on_deck` the streets on a bridge deck. Returns the new lines (the same object where unchanged), the
    merges (one row each), and the marking lines (ramp_seg, kind, geometry)."""
    structures = structure_lines() if structures is None else structures
    rows = samples(geoms, cls, width, shift, on_deck, structures)
    out = geoms.copy()
    merges, lines = [], []
    pins, back = pinned_ends(geoms, cls), {}
    for i, row in rows.items():
        g = geoms[i]
        hr = width[i] / 2
        # the ramp's lane edge where its markings stand: the shoulder of a width made of OSM lanes, else the edge
        # line's inset (markings.highway_section)
        sh = shoulder[i] if np.isfinite(shoulder[i]) else config.MARKINGS_HIGHWAY["edge_inset_m"]
        sh = min(sh, hr)
        moved: dict[int, np.ndarray] = {}
        for a, b in runs_of(row, g.length / max(len(row) - 1, 1)):
            run = fill_gaps(row, a, b)
            side = side_of(run, a == 0, b == len(row) - 1)
            ramp_inner = []          # per sample: is the street on the ramp's left (+1) or right (-1)
            new_p, edge_a, edge_b, pushed = [], [], [], []
            for r in run:
                target = r["hs"] + hr - sh                  # the ramp's centre: its lane against the street's edge
                d_new = side * max(side * r["d"], target)
                p2 = r["p"] + r["n"] * (d_new - r["d"])
                new_p.append(p2)
                pushed.append(side * r["d"] < target)
                centre = r["q"] + r["n"] * r["shift"]
                edge_a.append(centre + r["n"] * side * r["hs"])          # the street's edge on the ramp's side
                edge_b.append(p2 - r["n"] * side * (hr - sh))              # the ramp lane's inner edge
                ramp_inner.append(-side if (r["t"][0] * r["n"][1] - r["t"][1] * r["n"][0]) > 0 else side)
            for k, p2 in zip(range(a, b + 1), new_p):
                moved[k] = p2
            inner = int(np.sign(np.sum(ramp_inner))) or 1
            # the gore: where the ramp's lane has left the street's edge but the strips still overlap (the samples
            # not moved), with the moved sample next to it, where its width is nil
            pushed = np.array(pushed)
            gore = ~pushed
            gore[:-1] |= ~pushed[1:]
            gore[1:] |= ~pushed[:-1]
            gore &= pushed.any()          # a ramp only touching the street's strip has a line, not a gore
            ea, eb = np.array(edge_a), np.array(edge_b)
            if len(ea) >= 2:
                lines.append((int(seg_ids[i]), "merge line", LineString(ea)))
            for lo, hi in _true_runs(gore):
                if hi - lo >= 1:
                    lines.append((int(seg_ids[i]), "gore edge", LineString(eb[lo:hi + 1])))
                    lines += [(int(seg_ids[i]), "gore stripe", st) for st in stripes(ea[lo:hi + 1], eb[lo:hi + 1],
                                                                                    [r["s"] for r in run[lo:hi + 1]])]
            streets = sorted({r["j"] for r in run})
            merges.append({"ramp_seg": int(seg_ids[i]), "ramp_idx": int(i),
                           "street_segs": [int(seg_ids[j]) for j in streets],
                           "street_sides": [int(side) for _ in streets], "inner": inner,
                           "s0": float(run[0]["s"]), "s1": float(run[-1]["s"]),
                           "length_m": float(run[-1]["s"] - run[0]["s"]),
                           "pushed_m": float((run[-1]["s"] - run[0]["s"]) * pushed.mean()),
                           "max_move_m": float(max(np.hypot(*(p2 - r["p"])) for p2, r in zip(new_p, run))),
                           "x": float(run[len(run) // 2]["p"][0]), "y": float(run[len(run) // 2]["p"][1])})
        if moved:
            out[i] = moved_line(g, row, moved)
            back[i] = [moved_line(g, row, eased(g, moved, len(row), pins.get(i, ()), r)) for r in P["ease_run"]]
    # each moved ramp's way back to its own line, one at a time, each against the others as they then stand
    hw = [int(j) for j in np.flatnonzero(np.isin(cls, (1, 6))) if geoms[j] is not None]
    beside = shapely.STRtree([geoms[j] for j in hw])
    for i, ways in back.items():
        near = [hw[k] for k in beside.query(geoms[i], predicate="dwithin", distance=40.0) if hw[k] != i]
        out[i] = clear_of(out[i], ways, [(out[j], (width[j] + width[i]) / 2) for j in near])
    m = pd.DataFrame(merges)
    if len(m):
        # the cut of the ramp's inner edge line, along the new line: from the run's first point to its last
        a_s, b_s = [], []
        for r in m.itertuples():
            ng = out[r.ramp_idx]
            a_s.append(0.0 if r.s0 <= 1e-6 else ng.project(Point(geoms[r.ramp_idx].interpolate(r.s0))))
            b_s.append(ng.length if r.s1 >= geoms[r.ramp_idx].length - 1e-6 else
                       ng.project(Point(geoms[r.ramp_idx].interpolate(r.s1))))
        m["cut_a"], m["cut_b"] = a_s, b_s
    ln = pd.DataFrame(lines, columns=["ramp_seg", "kind", "geometry"])
    return out, m, ln


def pinned_ends(geoms, cls) -> dict[int, tuple[int, ...]]:
    """For each ramp, the ends (0 its start, -1 its end) where another ramp or an expressway also ends: the road goes
    on there, so the end stays where it is. An end at a street's node is free to leave from the street's edge."""
    at: dict[tuple[int, int], list[tuple[int, int]]] = {}
    tol = config.CENTRE_SHIFT["node_tol_m"]
    for i in np.flatnonzero(np.isin(cls, (1, 6))):
        g = geoms[i]
        if g is None or g.geom_type != "LineString":
            continue
        for e in (0, -1):
            x, y = g.coords[e][:2]
            at.setdefault((int(round(x / tol)), int(round(y / tol))), []).append((int(i), e))
    out: dict[int, tuple[int, ...]] = {}
    for group in at.values():
        if len(group) > 1:
            for i, e in group:
                out[i] = (*out.get(i, ()), e)
    return out


def clear_of(hooked: LineString, ways: list[LineString], others: list[tuple[LineString, float]]) -> LineString:
    """The first of `ways` back to the ramp's own line (`eased`, the longest first) that nowhere lies deeper over the
    expressways and ramps beside it (`others`, each with the distance at which the two strips touch) than `hooked`, the
    ramp with no way back, does there, and nowhere bends tighter than a ramp's speed allows where `hooked` does not (a
    turn by the ramp's end is a street's corner, meant to be sharp); `hooked` where there is none."""
    from .network import bends                  # noqa: PLC0415
    from .road_checks import min_radius         # noqa: PLC0415
    n = max(3, int(np.ceil(hooked.length / P["step_m"])) + 1)
    end = int(round(config.ROAD_CHECK_TURN_JUNCTION_M / P["step_m"]))

    def look(g: LineString) -> tuple[np.ndarray, np.ndarray]:
        pts = shapely.line_interpolate_point(g, np.linspace(0.0, 1.0, n), normalized=True)
        deep = np.zeros(n)
        for o, touch in others:
            deep = np.maximum(deep, touch - shapely.distance(pts, o))
        return deep, bends(shapely.get_coordinates(pts))[end:-end]

    deep0, bend0 = look(hooked)
    if len(bend0):              # within half_m along: the same turn, not a new one
        bend0 = maximum_filter1d(bend0, 2 * int(round(config.ROAD_CHECK_TURN_HALF_M / P["step_m"])) + 1)
    bend0 = np.maximum(bend0, 1 / min_radius(config.ROAD_CHECK_DESIGN_MPH[6], 6))
    for g in ways:
        deep, bend = look(g)
        if np.all(deep <= deep0 + P["overlap_tol_m"]) and np.all(bend <= bend0 * 1.001):
            return g
    return hooked


def eased(g: LineString, moved: dict[int, np.ndarray], n: int, pins: tuple[int, ...] = (), run: float = 5.0) -> dict[int, np.ndarray]:
    """`moved` (the merges' samples, by index of the ramp's `n`), with the ramp brought back to its own line over
    `run` metres for each metre it was moved, not in one step. A merge ends a sample short of the street's node
    (end_m), so without this the ramp's last point snaps back to the street's middle in a hook. An end in `pins`
    keeps its place, and the ramp comes back to it in the length there is."""
    s = np.linspace(0.0, g.length, n)
    own = np.array([g.interpolate(x).coords[0][:2] for x in s])
    ks = sorted(moved)
    off = {k: moved[k] - own[k] for k in ks}
    edges = [k for k in ks if k - 1 not in off or k + 1 not in off]
    out = dict(moved)
    for k in range(n):
        if k in off:
            continue
        best = np.zeros(2)
        # only the nearest edge each way: a merge's far end must not reach back past its near end, where the ramp is
        # already on its own line (that left a 2.7 m notch in a Roosevelt Boulevard ramp)
        before, after = [e for e in edges if e < k], [e for e in edges if e > k]
        for e in (*before[-1:], *after[:1]):
            d = float(np.hypot(*off[e]))
            if d < 0.05:
                continue
            span = run * d
            for pin in pins:
                end = 0.0 if pin == 0 else g.length
                if (s[k] - s[e]) * (end - s[e]) > 0:
                    span = min(span, abs(end - s[e]))
            o = off[e] * (1 + np.cos(np.pi * min(1.0, abs(s[k] - s[e]) / max(span, 1e-9)))) / 2
            if np.hypot(*o) > np.hypot(*best):
                best = o
        if np.hypot(*best) > 0.05:
            out[k] = own[k] + best
    return out


def _true_runs(mask: np.ndarray) -> list[tuple[int, int]]:
    out, k = [], 0
    while k < len(mask):
        if mask[k]:
            e = k
            while e + 1 < len(mask) and mask[e + 1]:
                e += 1
            out.append((k, e))
            k = e + 1
        else:
            k += 1
    return out


def stripes(ea: np.ndarray, eb: np.ndarray, s: list[float]) -> list[LineString]:
    """The gore's diagonal stripes (# heuristic: every gore_stripe_m along it), each from the street's edge to the
    ramp lane's edge one gore width farther on."""
    out = []
    s = np.asarray(s, dtype="float64")
    if len(s) < 2:
        return out
    for x in np.arange(s[0] + P["gore_stripe_m"] / 2, s[-1], P["gore_stripe_m"]):
        a = np.array([np.interp(x, s, ea[:, 0]), np.interp(x, s, ea[:, 1])])
        w = float(np.hypot(*(np.array([np.interp(x, s, eb[:, 0]), np.interp(x, s, eb[:, 1])]) - a)))
        if w < 0.3:
            continue
        x2 = min(x + w, s[-1])
        b = np.array([np.interp(x2, s, eb[:, 0]), np.interp(x2, s, eb[:, 1])])
        out.append(LineString([a, b]))
    return out


def moved_line(g: LineString, row: list, moved: dict[int, np.ndarray]) -> LineString:
    """`g` with its points in the merges replaced by the moved sample points (its own vertices there dropped)."""
    c = np.asarray(g.coords)
    s_v = np.r_[0.0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
    n = len(row)
    s_k = np.linspace(0.0, g.length, n)
    ks = sorted(moved)
    # the moved stretches, as index ranges
    spans, k0 = [], ks[0]
    for a, b in zip(ks[:-1], ks[1:]):
        if b != a + 1:
            spans.append((k0, a)); k0 = b
    spans.append((k0, ks[-1]))
    pts: list[tuple[float, np.ndarray]] = []
    for s, p in zip(s_v, c):
        if not any(s_k[a] - 1e-6 <= s <= s_k[b] + 1e-6 for a, b in spans):
            pts.append((s, p))
    pts += [(s_k[k], moved[k]) for k in ks]
    pts.sort(key=lambda x: x[0])
    xy = [pts[0][1]]
    for _, p in pts[1:]:
        if np.hypot(*(p - xy[-1])) > 0.05:
            xy.append(p)
    return LineString(xy) if len(xy) >= 2 else g


def write(m: pd.DataFrame, new: np.ndarray, old: np.ndarray, seg_ids: np.ndarray, lines: pd.DataFrame,
          names: np.ndarray) -> None:
    changed = [k for k in range(len(new)) if new[k] is not old[k]]
    pd.DataFrame({"seg_id": seg_ids[changed].astype("int64"),
                  "wkb": [shapely.to_wkb(new[k]) for k in changed]}).to_parquet(SCENE / "ramp_geoms.parquet", index=False)
    cols = ["ramp_seg", "street_segs", "street_sides", "inner", "s0", "s1", "cut_a", "cut_b", "length_m", "pushed_m",
            "max_move_m", "x", "y"]
    (m[cols] if len(m) else pd.DataFrame(columns=cols)).to_parquet(SCENE / "ramp_merges.parquet", index=False)
    pd.DataFrame({"ramp_seg": lines.ramp_seg.values.astype("int64") if len(lines) else np.array([], "int64"),
                  "kind": lines.kind.values if len(lines) else np.array([], object),
                  "wkb": [shapely.to_wkb(g) for g in lines.geometry.values]}).to_parquet(
        SCENE / "ramp_merge_lines.parquet", index=False)
    report(m, names, seg_ids)


def report(m: pd.DataFrame, names: np.ndarray, seg_ids: np.ndarray) -> None:
    from .binio import scene_to_lonlat           # noqa: PLC0415
    name = dict(zip(seg_ids.tolist(), names.tolist()))
    lines = ["# At-grade ramps beside a street", "",
             "Written by `uv run pipeline network` (pipeline/ramp_merge.py; docs/design/network.md, Roads). Do not edit.",
             "", f"Merges found (config.RAMP_MERGE, # heuristic): {len(m):,}, on {m.ramp_seg.nunique() if len(m) else 0:,} "
             f"ramps, {m.length_m.sum() / 1000 if len(m) else 0:.2f} km of ramp beside a street; the ramp moved "
             f"along {m.pushed_m.sum() / 1000 if len(m) else 0:.2f} km of it.", "",
             "| ramp | segment | street | along (m) | moved along (m) | moved at most (m) | lon, lat |",
             "|---|---:|---|---:|---:|---:|---|"]
    for r in (m.sort_values("length_m", ascending=False).itertuples() if len(m) else []):
        lon, lat = scene_to_lonlat(np.array([r.x]), np.array([r.y]))
        st = ", ".join(sorted({str(name.get(s, s)) for s in r.street_segs}))
        lines.append(f"| {name.get(r.ramp_seg, '')} | {r.ramp_seg} | {st} | {r.length_m:.0f} | {r.pushed_m:.0f} | "
                     f"{r.max_move_m:.1f} | {float(lon[0]):.5f}, {float(lat[0]):.5f} |")
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "ramp_merges.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"  ramp merges: {lines[4]}")


def read_geoms() -> dict[int, LineString]:
    """seg_id -> the moved ramp line (scene metres), as `pipeline network` wrote it."""
    p = SCENE / "ramp_geoms.parquet"
    if not p.exists():
        return {}
    t = pd.read_parquet(p)
    return {int(s): shapely.from_wkb(w) for s, w in zip(t.seg_id.values, t.wkb.values)}


def street_sides() -> set[tuple[int, int]]:
    """(street seg_id, side) for each street side a merged ramp runs along (+1 the street's left), as `pipeline
    network` wrote them."""
    p = SCENE / "ramp_merges.parquet"
    if not p.exists():
        return set()
    t = pd.read_parquet(p)
    return {(int(s), int(d)) for ss, dd in zip(t.street_segs.values, t.street_sides.values) for s, d in zip(ss, dd)}
