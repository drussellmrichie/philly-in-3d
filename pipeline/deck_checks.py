"""Checks on today's raised and sunken lines, roads and rail alike, beside pipeline/road_checks.py (which runs them and
holds them to its baseline):

- open_trench: a line hidden as a tunnel where the ground lies at its own level and no road, track, or building stands
  over it, so that nothing covers it: the open
  trench is drawn with a bare floor and no roadway (pipeline/portals.py decides what is covered);
- bare_deck: a raised deck that no column, pier, wall, or landmark holds up for a long way (app/src/scene/elevated.ts);
- no_deck: a raised line drawn as a bare ribbon in the air, with no deck of its own or a landmark's under it;
- loose_end: a line, or a landmark bridge's deck, that ends in the air with nothing at its height to run on to;
- end_step: a line's end on the ground under the raised end of another line it meets, at any angle (the road and rail
  checks' `jump` sees only lines that run on into each other);
- drawn_step: a line drawn with a step where its true heights run smoothly: the ground's part of its height, which the
  scene exaggerates, and the built part, which it does not, trade places from one sample to the next (terrain.profiles'
  `zc`);
- off_deck: a road on a Delaware bridge whose end at the county line is off the deck, or that stops there, in mid-river
  (pipeline/river_decks.py carries them to the far bank).
"""
from __future__ import annotations

import json
from collections import defaultdict

import numpy as np
from scipy.spatial import cKDTree

from . import config
from .binio import lonlat_to_scene
from .paths import MANUAL


def _what(w, R) -> str:
    return "rail" if R is w.rail else "road"


def _place(w, R, x, y, value, key, what, i):
    from .road_checks import name_of, place
    return place(w, x, y, value, key, f"{_what(w, R)} {int(R.src[i])}: {what}", R.cls[i],
                 name_of(w, R, i) if R is w.roads else None)


def check_open_trench(w) -> tuple[list[dict], dict]:
    from .road_checks import inside, per_line, runs
    c, out, cover = config.DECK_CHECK, [], []
    S = np.vstack([np.column_stack([R.x, R.y, R.z, np.where(R.tunnel, -np.inf, R.width[R.line] / 2)]) for R in (w.roads, w.rail)])
    tree = cKDTree(S[:, :2])
    for R in (w.roads, w.rail):
        over = R.g - R.z
        # under another line's deck, or a building: covered, though the bare earth leaves decks out
        low = np.flatnonzero(R.tunnel & (over < c["cover_m"]))
        for k, near in zip(low, tree.query_ball_point(np.c_[R.x[low], R.y[low]], c["roof_m"])):
            q = S[near]
            if ((q[:, 2] - R.z[k] > c["cover_m"]) & (np.hypot(q[:, 0] - R.x[k], q[:, 1] - R.y[k]) <= q[:, 3] + c["roof_pad_m"])).any():
                over[k] = np.inf
        if w.buildings is not None and len(low):
            over[low[inside(R.x[low], R.y[low], w.buildings[0])]] = np.inf
        cover.append(over[R.tunnel & np.isfinite(over)])
        for a, b in runs(R.tunnel & (over < c["cover_m"]), R.line):
            n = float(R.s[b] - R.s[a])
            if n >= c["trench_m"]:
                m, i = (a + b) // 2, int(R.line[a])
                out.append(_place(w, R, R.x[m], R.y[m], n, (_what(w, R), i),
                                  f"{n:.0f} m hidden with {float(np.median(over[a:b + 1])):.1f} m of ground over it", i))
    return per_line(out), {"ground over a hidden line, m": np.concatenate(cover)}


def check_bare_deck(w) -> tuple[list[dict], dict]:
    """Decks over `up_m` off the ground with no support within `bare_m` of their middle, by line."""
    from .road_checks import place
    c = config.DECK_CHECK
    decks = [b for b in w.boxes or [] if b.role == 0 and b.set != "landmark"]
    holds = [b for b in w.boxes or [] if b.role == 1]
    if not decks:
        return [], {}
    mid = np.array([b.xy.mean(0) for b in decks])
    size = np.array([np.ptp(b.xy, axis=0).max() for b in decks])
    d = cKDTree([b.xy.mean(0) for b in holds]).query(mid)[0] if holds else np.full(len(mid), np.inf)
    # the ground under a deck: at the nearest sample of its own layer's lines
    up = np.zeros(len(decks))
    rail = np.array([b.set.startswith("rail") for b in decks])
    for R, q in ((w.roads, ~rail), (w.rail, rail)):
        if q.any() and len(R.x):
            k = cKDTree(np.c_[R.x, R.y]).query(mid[q])[1]
            up[q] = (R.z - R.g)[k]
    bare = defaultdict(list)
    for k in np.flatnonzero((up > c["up_m"]) & (d > c["bare_m"] + size / 2)):
        bare[(decks[k].set, decks[k].src)].append(k)
    out = []
    for (name, src), ks in bare.items():
        n = float(size[ks].sum())
        if n >= c["bare_run_m"]:
            x, y = mid[ks[len(ks) // 2]]
            out.append(place(w, x, y, n, (name, src), f"{name} {src}: {n:.0f} m of deck with nothing under it, "
                             f"{float(np.median(up[ks])):.0f} m up"))
    return sorted(out, key=lambda o: -o["value"]), {"deck's middle to the nearest support, m": d[up > c["up_m"]]}


def check_no_deck(w) -> tuple[list[dict], dict]:
    """Stretches over `up_m` off the ground that no deck box (a line's own, or a landmark's) reaches."""
    from .road_checks import per_line, runs
    c, out, dist = config.DECK_CHECK, [], []
    decks = [b for b in w.boxes or [] if b.role == 0]
    if not decks:
        return [], {}
    mid = np.array([b.xy.mean(0) for b in decks])
    size = np.array([np.ptp(b.xy, axis=0).max() for b in decks])
    tree = cKDTree(mid)
    for R in (w.roads, w.rail):
        up = np.flatnonzero(~R.tunnel & (R.z - R.g > c["up_m"]))
        bare = np.zeros(len(R.x), bool)
        for k, near in zip(up, tree.query_ball_point(np.c_[R.x[up], R.y[up]], float(size.max()) / 2 + c["deck_pad_m"])):
            gap = np.hypot(*(mid[near] - (R.x[k], R.y[k])).T) - size[near] / 2 if near else np.array([np.inf])
            dist.append(min(float(gap.min()), 1e3))
            bare[k] = gap.min() > c["deck_pad_m"]
        for a, b in runs(bare, R.line):
            i = int(R.line[a])
            n = float(R.s[b] - R.s[a])
            if n >= c["no_deck_m"] or (n >= c["no_deck_end_m"] and (R.start[i] == a or R.start[i + 1] - 1 == b)):
                m = (a + b) // 2
                out.append(_place(w, R, R.x[m], R.y[m], n, (_what(w, R), i),
                                  f"{n:.0f} m in the air with no deck, {float((R.z - R.g)[a:b + 1].max()):.1f} m up", i))
    return per_line(out), {"raised line to the nearest deck, m": np.array(dist)}


def _ends(w):
    """Every end of today's lines: x, y, z, ground, hidden, layer (0 road, 1 rail), line."""
    rows = []
    for k, R in enumerate((w.roads, w.rail)):
        for q in (R.start[:-1], R.start[1:] - 1):
            rows.append(np.column_stack([R.x[q], R.y[q], R.z[q], R.g[q], R.tunnel[q], np.full(len(q), k), np.arange(len(q))]))
    return np.vstack(rows) if rows else np.empty((0, 7))


def landmark_ends() -> list[tuple[str, float, float, float]]:
    """(bridge, x, y, deck height) at both ends of every landmark bridge's own deck."""
    out = []
    for f in sorted((MANUAL / "landmarks").glob("*.geojson")):
        for q in json.loads(f.read_text(encoding="utf-8"))["features"]:
            p = q["properties"]
            if p.get("form") == "bridge_deck" and p.get("part") == "deck" and p.get("deck_z"):
                xy = q["geometry"]["coordinates"]
                for k in (0, -1):
                    x, y = lonlat_to_scene(np.array([xy[k][0]]), np.array([xy[k][1]]))
                    out.append((f.stem, float(x[0]), float(y[0]), float(p["deck_z"][k])))
    return out


def check_loose_end(w) -> tuple[list[dict], dict]:
    from .road_checks import place
    c = config.DECK_CHECK
    R = [w.roads, w.rail]
    S = np.vstack([np.column_stack([r.x, r.y, r.z, np.full(len(r.x), k), r.line]) for k, r in enumerate(R)])
    tree, E, out = cKDTree(S[:, :2]), _ends(w), []
    up = E[:, 2] - E[:, 3]
    for k in np.flatnonzero((E[:, 4] == 0) & (up > c["up_m"])):
        x, y, z, _, _, lay, i = E[k]
        n = S[tree.query_ball_point((x, y), c["end_near_m"])]
        n = n[~((n[:, 3] == lay) & (n[:, 4] == i))]
        if not (np.abs(n[:, 2] - z) < c["up_m"]).any():
            out.append(_place(w, R[int(lay)], x, y, up[k], ("end", int(lay), int(i)), f"ends {up[k]:.1f} m up with nothing to run on to", int(i)))
    for name, x, y, z in landmark_ends():
        g = w.ground(x, y) if w.ground is not None else None
        if g is None:
            continue
        n = S[tree.query_ball_point((x, y), c["end_near_m"])]
        if z - g > c["landmark_up_m"] and not (np.abs(n[:, 2] - z) < c["up_m"]).any():
            out.append(place(w, x, y, z - g, ("landmark", name, round(x)), f"{name}: its deck ends {z - g:.1f} m over the ground"))
    return sorted(out, key=lambda o: -o["value"]), {"line's end over the ground, m": up[E[:, 4] == 0]}


def check_end_step(w) -> tuple[list[dict], dict]:
    from .road_checks import per_line
    c, R = config.DECK_CHECK, [w.roads, w.rail]
    E = _ends(w)
    E = E[E[:, 4] == 0]
    out, steps = [], []
    for a, b in cKDTree(E[:, :2]).query_pairs(config.ROAD_CHECK_JOINT_M):
        if E[a, 5] != E[b, 5]:
            continue                                  # a road and a track that end together do not meet
        lo, hi = (a, b) if E[a, 2] < E[b, 2] else (b, a)
        dz = E[hi, 2] - E[lo, 2]
        steps.append(dz)
        if dz > c["step_m"]:
            i = int(E[lo, 6])
            out.append(_place(w, R[int(E[lo, 5])], E[lo, 0], E[lo, 1], dz, (int(E[lo, 5]), i, round(float(E[lo, 0]))),
                              f"ends {dz:.1f} m under the line it meets", i))
    return per_line(out), {"step between ends that meet, m": np.array(steps)}


def check_drawn_step(w) -> tuple[list[dict], dict]:
    from .road_checks import EXAG
    c, out, seen = config.DECK_CHECK, [], []
    for R in (w.roads, w.rail):
        for i in range(R.n_lines):
            s = R.of(i)
            if s.stop - s.start < 3:
                continue
            ds, dz, dh = np.maximum(np.diff(R.s[s]), 0.1), np.diff(R.z[s]), np.diff(R.h[s])
            extra = dh - EXAG * dz                   # what the drawing adds to the slope
            extra[R.tunnel[s][1:] | R.tunnel[s][:-1]] = 0.0
            on = (np.abs(extra) / ds > c["drawn_grade"]) & (np.abs(dz) / ds < c["smooth_grade"])
            k = 0
            while k < len(on):                       # one place per stretch that goes one way
                e = k
                while on[k] and e + 1 < len(on) and on[e + 1] and extra[e + 1] * extra[k] > 0:
                    e += 1
                if on[k]:
                    v = float(abs(extra[k:e + 1].sum()))
                    seen.append(v)
                    if v > c["drawn_m"]:
                        x, y = float(R.x[s][k]), float(R.y[s][k])
                        out.append(_place(w, R, x, y, v, (_what(w, R), i, k), f"drawn {v:.1f} m off its own slope in {R.s[s][e + 1] - R.s[s][k]:.0f} m", i))
                k = e + 1
    return sorted(out, key=lambda o: -o["value"]), {"drawn off a smooth line's own slope, m": np.array(seen)}


def check_off_deck(w) -> tuple[list[dict], dict]:
    import geopandas as gpd
    import shapely
    from . import river_decks
    from .geom import to_scene_xy
    from .paths import RAW
    from .road_checks import place
    limits = RAW / "city_limits.geojson"
    if not limits.exists():
        return [], {}
    R = w.roads
    city = to_scene_xy(gpd.read_file(limits).to_crs(config.CRS_OUT).geometry).union_all()
    lines = [shapely.LineString(np.c_[R.x[R.of(i)], R.y[R.of(i)]]) for i in np.flatnonzero(np.isin(R.cls, (1, 2, 3, 4, 5)))
             if len(R.x[R.of(i)]) > 1]
    return [place(w, x, y, d, k, what) for k, (x, y, d, what) in enumerate(river_decks.astray(lines, city))], {}


CHECKS = {
    "open_trench": "Line hidden as a tunnel where no ground covers it: an open trench drawn with a bare floor",
    "bare_deck": "Raised deck with nothing under it for a long way",
    "no_deck": "Raised line drawn as a bare ribbon, with no deck under it",
    "loose_end": "Line or landmark deck that ends in the air",
    "end_step": "Line's end on the ground under the raised end of the line it meets",
    "drawn_step": "Line drawn with a step where its true heights run smoothly",
    "off_deck": "Road on a Delaware bridge that leaves its deck, or stops in mid-river",
}
FUNCS = {"open_trench": check_open_trench, "bare_deck": check_bare_deck, "no_deck": check_no_deck, "loose_end": check_loose_end, "end_step": check_end_step,
         "drawn_step": check_drawn_step, "off_deck": check_off_deck}
