"""Geometric sanity checks on today's (2026) rail lines, as the scene draws them: a report of every offender and a
ratchet of its own (data/manual/rail_checks_baseline.json), beside the road checks (pipeline/road_checks.py).

Run: uv run pipeline road-checks [--update-baseline]   writes reports/road_checks.md and reports/rail_checks.md
`pipeline validate` runs these with the road checks and fails when a count rises above the rail baseline.

The lines are the rail layer's (OpenHistoricalMap, and the recorded elevated lines) with their terrain profiles, read
by road_checks.load_world; yard tracks are left out (they lie on the ground by rule), except on their bridges. Heights are true metres. Checks:

- grade: steeper than the line's kind allows. The limits are real railways' (RAIL_CHECK_GRADE_MAX, cited in config):
  a railroad (kind 1) over the steepest standard-gauge main line in the United States, a transit line (kind 2) over
  the steepest street or light railway in the United States;
- jump: a height change in one 10 m step, or between two pieces of a line end to end;
- crossing: a line crossing a road or another line with less than a clearance between them, unless the two meet on
  the ground (a level crossing: never with an expressway or a ramp);
- underpass: a street that OpenStreetMap takes under a railroad's bridge, or a railroad it takes under a street's, with
  less than UNDERPASS_CHECK_CLEAR_M between them as drawn, level crossing or not (pipeline/underpasses.py);
- gap: today's running track, from OpenStreetMap, that the scene has no line for (pipeline/rail_gaps.py);
- yard_bridge: a yard or siding track that runs on to a bridge the scene does not draw, or whose bridge is too steep or
  ends off the ground of the track it meets (pipeline/yard_bridges.py);
- overlap: a line lying along a road's surface or on another line, on one level, away from where they meet. A transit
  line along a city street is a street railway and is not counted.

Tunnel samples are left out of every check, as the road checks leave them out.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shapely

from . import config, rail_gaps, yard_bridges
from .binio import lonlat_to_scene
from .paths import MANUAL, RAW, REPORTS
from .road_checks import (CLASS_NAMES, GRADE_STEP_M, Lines, World, grid_samples, joints, name_of, neighbours, per_line,
                          place, runs, segments, spread, stats)

BASELINE = MANUAL / "rail_checks_baseline.json"
KIND_NAMES = {1: "railroad", 2: "transit"}

CHECKS = {
    "grade": "Too steep: a grade over the limit of the line's kind",
    "jump": "Sudden jump: a height change in one step, or between two pieces of a line end to end",
    "crossing": "Crossing a road or another line with less than a clearance between them, not a level crossing",
    "overlap": "Lying along a road's surface or another line on one level, away from where they meet",
    "underpass": "One bridges the other in OpenStreetMap, and the two are drawn without room between them",
    "not_raised": "Raised where OpenStreetMap has the line's own running track on the ground (another track's bridge beside it)",
    "gap": "Today's running track (OpenStreetMap) that the scene draws no line for",
    "yard_bridge": "A yard or siding track that stops where its bridge starts, or whose bridge is too steep or off its bank",
}


def kinds(w: World) -> np.ndarray:
    """Per rail line, its kind (1 railroad, 2 transit)."""
    if w.rail_kind is not None and len(w.rail_kind) == w.rail.n_lines:
        return np.asarray(w.rail_kind, int)
    return np.ones(w.rail.n_lines, int)


def label(w: World, i: int) -> str:
    return f"rail {int(w.rail.src[i])} ({KIND_NAMES.get(int(kinds(w)[i]), 'rail')})"


def where(w: World, x: float, y: float, value: float, key, what: str, i: int) -> dict:
    o = place(w, x, y, value, key, what, name="")
    o["cls"] = KIND_NAMES.get(int(kinds(w)[i]), "rail")
    o["line"] = label(w, i)
    o["name"] = w.names.at(x, y) if w.names else ""
    return o


def rail_grades(w: World):
    R = w.rail
    a, b, ds, line = grid_samples(R, GRADE_STEP_M)
    ok = ~(R.tunnel[a] | R.tunnel[b]) & (ds >= config.ROAD_CHECK_GRADE_MIN_DS_M)
    a, b, ds, line = a[ok], b[ok], ds[ok], line[ok]
    return a, b, ds, line, np.abs(R.z[b] - R.z[a])


def check_grade(w: World) -> tuple[list[dict], dict]:
    R = w.rail
    a, b, ds, line, dz = rail_grades(w)
    g = dz / ds
    k = kinds(w)[line]
    limit = np.array([config.RAIL_CHECK_GRADE_MAX.get(int(v), 1.0) for v in k])
    out = [where(w, R.x[a[j]], R.y[a[j]], g[j], int(line[j]), f"{g[j]:.1%} over {ds[j]:.0f} m ({dz[j]:.1f} m), "
                 f"limit {limit[j]:.1%}", int(line[j])) for j in np.nonzero(g > limit)[0]]
    return per_line(out), {f"grade, {KIND_NAMES[v]}": g[k == v] for v in np.unique(k)}


def check_jump(w: World) -> tuple[list[dict], dict]:
    R = w.rail
    a, b, ds, line, dz = rail_grades(w)
    out = [where(w, R.x[a[j]], R.y[a[j]], dz[j], ("in", int(line[j])), f"{dz[j]:.1f} m in one {ds[j]:.0f} m step",
                 int(line[j])) for j in np.nonzero(dz > config.RAIL_CHECK_JUMP_M)[0]]
    steps = []
    for p, q in joints(R):
        if R.tunnel[p] or R.tunnel[q]:
            continue
        d = abs(R.z[p] - R.z[q])
        steps.append(d)
        if d > config.RAIL_CHECK_JOINT_JUMP_M:
            i, j = int(R.line[p]), int(R.line[q])
            out.append(where(w, R.x[p], R.y[p], d, ("joint", min(i, j), max(i, j)), f"{d:.1f} m where two pieces meet", i))
    return per_line(out), {"height change in one step, m": dz, "step between pieces end to end, m": np.array(steps)}


def crossings(A: Lines, B: Lines, same: bool):
    """Where a segment of A crosses one of B: (A's sample, B's sample, t, u, x, y). With `same`, A and B are one set and
    each pair is taken once, never a line with itself."""
    pa, sa = segments(A)
    pb, sb = segments(B)
    if not len(pa) or not len(pb):
        return (np.empty(0, int),) * 2 + (np.empty(0),) * 4
    i, j = shapely.STRtree(sb).query(sa, predicate="intersects")
    keep = (i < j) & (A.line[pa[i]] != B.line[pb[j]]) if same else np.ones(len(i), bool)
    p, q = pa[i[keep]], pb[j[keep]]
    ax, ay = A.x[p], A.y[p]
    bx, by = A.x[p + 1] - ax, A.y[p + 1] - ay
    cx, cy = B.x[q] - ax, B.y[q] - ay
    dx, dy = B.x[q + 1] - B.x[q], B.y[q + 1] - B.y[q]
    den = bx * dy - by * dx
    ok = np.abs(den) > 1e-9
    p, q, ax, ay, bx, by, cx, cy, dx, dy, den = (v[ok] for v in (p, q, ax, ay, bx, by, cx, cy, dx, dy, den))
    t = (cx * dy - cy * dx) / den
    u = (cx * by - cy * bx) / den
    steep = np.abs(den) / (np.hypot(bx, by) * np.hypot(dx, dy)) > np.sin(np.radians(config.ROAD_CHECK_PARALLEL_DEG))
    return p[steep], q[steep], t[steep], u[steep], (ax + t * bx)[steep], (ay + t * by)[steep]


def at(L: Lines, p: np.ndarray, t: np.ndarray, f: str) -> np.ndarray:
    v = getattr(L, f)
    return v[p] * (1 - t) + v[p + 1] * t


def check_crossing(w: World) -> tuple[list[dict], dict]:
    R, S = w.rail, w.roads
    out, gaps = [], []
    for other, same in ((S, False), (R, True)):
        p, q, t, u, X, Y = crossings(R, other, same)
        if not len(p):
            continue
        tun = R.tunnel[p] | R.tunnel[p + 1] | other.tunnel[q] | other.tunnel[q + 1]
        if same:
            # two lines' ends meeting there are a junction (a switch), not a crossing
            e = R.ends
            near = lambda line: np.minimum(np.hypot(X - e[line, 0], Y - e[line, 1]), np.hypot(X - e[line, 2], Y - e[line, 3]))  # noqa: E731
            tun |= (near(R.line[p]) <= config.ROAD_CHECK_CROSS_END_M) | (near(R.line[q]) <= config.ROAD_CHECK_CROSS_END_M)
        za, zb = at(R, p, t, "z"), at(other, q, u, "z")
        ga, gb = at(R, p, t, "g"), at(other, q, u, "g")
        dz = np.abs(za - zb)
        fast = np.isin(other.cls[other.line[q]], (1, 6)) if not same else np.zeros(len(p), bool)
        level = (dz < config.RAIL_CHECK_LEVEL_M) & (np.abs(za - ga) < config.RAIL_CHECK_LEVEL_M) & \
            (np.abs(zb - gb) < config.RAIL_CHECK_LEVEL_M) & ~fast
        real = ~tun & ~level
        gaps.append(dz[real])
        for k in np.nonzero(real & (dz < config.RAIL_CHECK_CLEARANCE_M))[0]:
            i, j = int(R.line[p[k]]), int(other.line[q[k]])
            what = (f"{dz[k]:.1f} m apart, at {za[k]:.1f} and {zb[k]:.1f} m: with "
                    + (label(w, j) if same else f"{name_of(w, S, j) or 'a road'} ({CLASS_NAMES.get(int(S.cls[j]), '?')})"))
            out.append(where(w, X[k], Y[k], config.RAIL_CHECK_CLEARANCE_M - dz[k],
                             ("rail" if same else "road", min(i, j) if same else i, max(i, j) if same else j), what, i))
    return per_line(out), {"vertical gap at a crossing that is not level, m": np.concatenate(gaps) if gaps else np.empty(0)}


def osm_bridges() -> tuple[np.ndarray, np.ndarray]:
    """OpenStreetMap's bridges over the scene, in scene metres: the railroads', and the roads' and streets'."""
    from .geom import to_scene_xy
    from .paths import RAW
    from .terrain import at_grade_ids
    import geopandas as gpd
    level, out = at_grade_ids(), ([], [])
    for f in ("osm_structures.json", "osm_street_bridges.json"):
        if not (RAW / f).exists():
            continue
        for e in json.loads((RAW / f).read_text(encoding="utf-8"))["elements"]:
            t, g = e.get("tags", {}), e.get("geometry") or []
            if len(g) < 2 or e["id"] in level or t.get("bridge") in (None, "no") or t.get("railway") in config.TERRAIN_RAIL_GONE:
                continue
            out["railway" not in t].append(shapely.LineString([(p["lon"], p["lat"]) for p in g]))
    return tuple(np.asarray(to_scene_xy(gpd.GeoSeries(v, crs="EPSG:4326")).values, object) if v else np.empty(0, object)
                 for v in out)


def check_underpass(w: World, bridges=None) -> tuple[list[dict], dict]:
    R, S = w.rail, w.roads
    rail, road = bridges if bridges is not None else osm_bridges()
    p, q, t, u, X, Y = crossings(R, S, False)
    if not len(p) or not (len(rail) or len(road)):
        return [], {}
    pt = shapely.points(X, Y)
    on = []
    for g in (rail, road):
        hit = np.zeros(len(X), bool)
        if len(g):
            hit[shapely.STRtree(g).query(pt, predicate="dwithin", distance=config.UNDERPASS_CHECK_NEAR_M)[0]] = True
        on.append(hit)
    tun = R.tunnel[p] | R.tunnel[p + 1] | S.tunnel[q] | S.tunnel[q + 1]
    dz = np.abs(at(R, p, t, "z") - at(S, q, u, "z"))
    real = (on[0] | on[1]) & ~tun
    out = []
    for k in np.nonzero(real & (dz < config.UNDERPASS_CHECK_CLEAR_M))[0]:
        i, j = int(R.line[p[k]]), int(S.line[q[k]])
        what = (f"{dz[k]:.1f} m apart: {name_of(w, S, j) or 'a road'} ({CLASS_NAMES.get(int(S.cls[j]), '?')}) "
                + ("under the railroad's bridge" if on[0][k] else "over the railroad"))
        out.append(where(w, X[k], Y[k], config.UNDERPASS_CHECK_CLEAR_M - dz[k], ("road", j), what, i))
    return per_line(out), {"vertical gap where one bridges the other in OpenStreetMap, m": dz[real]}


def check_not_raised(w: World, away=None) -> tuple[list[dict], dict]:
    """A working line on a deck where its own track is at grade: the nearest running track is one OSM has on the ground,
    and every running track on a bridge is TERRAIN_RAIL_OWN_M farther. Its deck and columns would stand on the embankment
    the track lies on. `away` gives each point's distance to the track at grade and to the bridges' (tests)."""
    from .terrain import track_at_grade
    R = w.rail
    pts = shapely.points(R.x, R.y)
    if away is None:
        rail, _ = osm_bridges()
        up = shapely.distance(pts, rail[shapely.STRtree(rail).nearest(pts)]) if len(rail) else np.full(len(pts), np.inf)
        away = track_at_grade(pts), up
    own, up = away
    high = (R.z - R.g > config.RAIL_NOT_RAISED_OVER_M) & ~R.tunnel & (own < config.TERRAIN_RAIL_OWN_M) & (own + config.TERRAIN_RAIL_OWN_M < up)
    out = []
    for a, b in runs(high, R.line):
        n = float(np.hypot(np.diff(R.x[a:b + 1]), np.diff(R.y[a:b + 1])).sum())
        if n < config.RAIL_NOT_RAISED_MIN_M:
            continue
        k = (a + b) // 2
        out.append(where(w, R.x[k], R.y[k], n, ("line", int(R.line[k])), f"{n:.0f} m of line {np.median((R.z - R.g)[a:b + 1]):.1f} m over its own track's ground",
                         int(R.line[k])))
    return per_line(out), {"length of the raised stretches over track at grade, m": np.array([o["value"] for o in out])}


def check_overlap(w: World) -> tuple[list[dict], dict]:
    R, S = w.rail, w.roads
    kind = kinds(w)
    cos = np.cos(np.radians(config.ROAD_CHECK_PARALLEL_DEG))
    deep = np.zeros(len(R.x))
    other = np.full(len(R.x), -1)
    seen = []
    for B, same in ((S, False), (R, True)):
        ia, ib, lat = neighbours(R, B, config.ROAD_CHECK_NEAR_M, mask=~R.tunnel)
        la, lb = R.line[ia], B.line[ib]
        par = np.abs(R.ux[ia] * B.ux[ib] + R.uy[ia] * B.uy[ib]) >= cos
        ok = ~B.tunnel[ib] & par & (np.abs(R.z[ia] - B.z[ib]) < config.ROAD_CHECK_LEVEL_M)
        if same:
            depth = config.RAIL_CHECK_TWIN_M - lat           # two lines this near are one track drawn twice
            ok &= la != lb
            # two lines meeting end to end (a switch) lie on each other near the point where they part
            e = R.ends
            for a_ in (0, 2):
                for b_ in (0, 2):
                    meet = np.hypot(e[la, a_] - e[lb, b_], e[la, a_ + 1] - e[lb, b_ + 1]) <= config.ROAD_CHECK_NODE_M
                    ok &= ~(meet & (np.hypot(R.x[ia] - e[la, a_], R.y[ia] - e[la, a_ + 1]) <= config.RAIL_CHECK_SWITCH_M))
        else:
            depth = (R.width[la] + B.width[lb]) / 2 - lat
            # a transit line along a city street is a street railway
            ok &= ~((kind[la] == 2) & ~np.isin(B.cls[lb], (1, 6)))
        ok &= depth > 0
        seen.append(depth[ok])
        # two tracks nearer than RAIL_CHECK_TWIN_M are one drawn twice at any depth; a road must overlap by more
        ok &= depth > (0.0 if same else config.ROAD_CHECK_OVERLAP_M)
        tag = lb + (0 if same else 1_000_000)
        order = np.argsort(depth[ok])
        deep[ia[ok][order]] = np.maximum(deep[ia[ok][order]], depth[ok][order])
        other[ia[ok][order]] = tag[ok][order]
    out = []
    for a, b in runs(deep > 0, R.line):
        L = float(R.s[b] - R.s[a])
        if L < config.ROAD_CHECK_OVERLAP_MIN_M:
            continue
        m = (a + b) // 2
        i, j = int(R.line[a]), int(other[m])
        road = j >= 1_000_000
        j = j - 1_000_000 if road else j
        if not road and j < i:
            continue          # two tracks on each other are one offender, found from the lower-numbered line
        with_ = f"{name_of(w, S, j) or 'a road'} ({CLASS_NAMES.get(int(S.cls[j]), '?')})" if road else label(w, j)
        out.append(where(w, R.x[m], R.y[m], L, (i, "road" if road else "rail", j),
                         f"{L:.0f} m, {float(np.median(deep[a:b + 1])):.1f} m deep, with {with_}", i))
    return per_line(out), {"overlap depth on one level, m": np.concatenate(seen) if seen else np.empty(0)}


def check_gap(w: World) -> tuple[list[dict], dict]:
    R = w.rail
    if not rail_gaps.PATH.exists():
        return [], {}
    lines = np.array([shapely.LineString(np.c_[R.x[R.of(i)], R.y[R.of(i)]]) for i in range(R.n_lines)], object)
    out = [place(w, x, y, n, k, f"{n:.0f} m of running track, {d:.0f} m from the nearest line drawn") | {"line": "none"}
           for k, (x, y, n, d) in enumerate(rail_gaps.missing(lines))]
    return sorted(out, key=lambda o: -o["value"]), {}


def check_yard_bridge(w: World) -> tuple[list[dict], dict]:
    path = RAW / "osm_rail_yards.parquet"
    if w.yards is None or w.ground is None:
        return [], {}
    got = yard_bridges.faults(*w.yards, w.ground)
    if path.exists():
        from .yards import raw_tracks
        t = raw_tracks()
        got += [(x, y, n, f"{n:.0f} m of bridge not drawn, and a track runs on to it") for x, y, n in yard_bridges.gaps(
            t["scene"].values, t["on_bridge"].values, t["in_tunnel"].values, yard_bridges.lines_of(w.yards[0])[0])]
    out = [place(w, x, y, v, k, what) | {"line": "yard track"} for k, (x, y, v, what) in enumerate(got)]
    return sorted(out, key=lambda o: -o["value"]), {}


FUNCS = {"grade": check_grade, "jump": check_jump, "crossing": check_crossing, "overlap": check_overlap,
         "underpass": check_underpass, "not_raised": check_not_raised, "gap": check_gap,
         "yard_bridge": check_yard_bridge}


def run_checks(w: World, log=lambda s: None) -> dict[str, dict]:
    import time
    out = {}
    for cid, f in FUNCS.items():
        t = time.time()
        offenders, dist = f(w)
        out[cid] = {"count": len(offenders), "offenders": offenders, "dist": dist, "seconds": time.time() - t}
        log(f"  rail {cid}: {len(offenders):,} ({out[cid]['seconds']:.1f} s)")
    return out


# --- the baseline and the report ----------------------------------------------------------------------------------------

def read_baseline(path: Path = BASELINE) -> dict[str, dict]:
    return json.loads(path.read_text(encoding="utf-8"))["checks"] if path.exists() else {}


def write_baseline(base: dict[str, dict], path: Path = BASELINE) -> None:
    note = ("Offenders of pipeline/rail_checks.py on today's rail lines that validate allows. `pipeline road-checks "
            "--update-baseline` only lowers them. To raise one, edit its count here by hand and give a `reason`.")
    path.write_text(json.dumps({"note": note, "checks": {k: base[k] for k in CHECKS if k in base}}, indent=1) + "\n",
                    encoding="utf-8")


def ratchet(counts: dict[str, int], base: dict[str, dict], err, warn) -> None:
    for k, n in counts.items():
        if k not in base:
            err(f"rail check {k}: {n} offenders and no baseline (run `pipeline road-checks --update-baseline`)")
            continue
        limit = base[k]["count"]
        if n > limit:
            err(f"rail check {k}: {n} offenders, the baseline is {limit} (reports/rail_checks.md)")
        elif n:
            warn(f"rail check {k}: {n} offenders (baseline {limit})" + (": lower the baseline with --update-baseline" if n < limit else ""))


def report(res: dict, base: dict, seconds: float, worst: int = 25) -> str:
    out = ["# Rail checks", "", "Generated by `uv run pipeline road-checks` (pipeline/rail_checks.py); do not edit by hand. "
           "Today's (2026) rail lines in data/scene (the rail layer: OpenHistoricalMap and the recorded elevated lines; "
           "yard tracks are left out), as drawn, in true metres. A count is of places (mostly one per line or pair), not "
           "of samples. The grade limits are cited in pipeline/config.py; the other limits are heuristics there. The "
           "rail columns standing on roads are the road checks' `column_road` (reports/road_checks.md).", "",
           f"Run time: {seconds:.1f} s.", "", "| check | what it flags | offenders | baseline |", "|---|---|---|---|"]
    for k, title in CHECKS.items():
        out.append(f"| {k} | {title} | {res[k]['count'] if k in res else 'not run'} | {base.get(k, {}).get('count', '')} |")
    out += ["", "## Where the cases of 14 December 2026 are", "",
            "Offenders within each place's radius (config.RAIL_CHECK_CASES).", "",
            "| case | lat, lon | " + " | ".join(CHECKS) + " |", "|---|---|" + "---|" * len(CHECKS)]
    for name, lat, lon, radius in config.RAIL_CHECK_CASES:
        x, y = lonlat_to_scene(np.array([lon]), np.array([lat]))
        cells = [str(sum(np.hypot(o["x"] - x[0], o["y"] - y[0]) <= radius for o in res[k]["offenders"])) if k in res else "-"
                 for k in CHECKS]
        out.append(f"| {name} | {lat}, {lon} | " + " | ".join(cells) + " |")
    out += ["", "## Limits", ""]
    out += [f"- `{k}` = {getattr(config, k)!r}" for k in sorted(vars(config)) if k.startswith("RAIL_CHECK_") and k != "RAIL_CHECK_CASES"]
    for k, title in CHECKS.items():
        if k not in res:
            continue
        r = res[k]
        out += ["", f"## {k}: {title}", "", f"{r['count']} offenders."]
        if r["dist"]:
            out += ["", "| quantity | n | p1 | p50 | p90 | p99 | p99.9 | max |", "|---|---|---|---|---|---|---|---|"]
            out += [f"| {name} {stats(v)}" for name, v in r["dist"].items()]
        if r["offenders"]:
            top = spread(r["offenders"], worst)
            out += ["", f"Worst {len(top)}, one to a place (none within {config.ROAD_CHECK_LIST_APART_M:g} m of a worse one):",
                    "", "| lat, lon | line | nearest street | what |", "|---|---|---|---|"]
            out += [f"| {o['lat']:.5f}, {o['lon']:.5f} | {o['line']} | {o['name']} | {o['what']} |" for o in top]
    return "\n".join(out) + "\n"
