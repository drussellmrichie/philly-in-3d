"""City streets that pass under a railroad's embankment (docs/terrain.md section 5).

The bare earth leaves bridges out by filling across them, and under a short railroad bridge it fills from bank to bank:
the street's own ground there is the top of the embankment, so the street climbs the bank and crosses the track. Where
a city street passes under an OpenStreetMap railroad bridge and the ground stands over it as a bank, the bank is opened
along the street, at the width of its roadway and sidewalks, down to a floor that leaves the ground on both sides no
steeper than a grade. The profile step then finds a dip under the railroad's bridge, as at any other bridge, and carries
the track across it.

`dates` (pipeline/terrain.py) applies it to the ground before it is written, so every step that reads the ground sees
the street where it is. The opening has no date: the scene starts in 2026, and every one of these bridges stands by then.
"""
from __future__ import annotations

import json

import numpy as np

from . import config

CITY_STREETS = (2, 3, 4, 5)


def floor_under(s: np.ndarray, h: np.ndarray, grade: float) -> np.ndarray:
    """The highest line nowhere over the ground `h` along `s` and nowhere steeper than `grade`."""
    f = np.asarray(h, float).copy()
    for v in range(1, len(f)):
        f[v] = min(f[v], f[v - 1] + grade * (s[v] - s[v - 1]))
    for v in range(len(f) - 2, -1, -1):
        f[v] = min(f[v], f[v + 1] + grade * (s[v + 1] - s[v]))
    return f


def bank_at(s: np.ndarray, h: np.ndarray, at: float) -> tuple[int, int, np.ndarray] | None:
    """The bank over a street at the distance `at` along it: its first and last sample and the street's floor through it,
    or None where the ground there is no bank. The floor takes the steepest of UNDERPASS["grades"] that leaves the
    clearance under the bank's top, else the gentlest."""
    c = config.UNDERPASS
    near = np.abs(s - at) <= c["reach_m"]
    if near.sum() < 3:
        return None
    k0, k1 = np.flatnonzero(near)[[0, -1]]
    S, H = s[k0:k1 + 1], h[k0:k1 + 1]
    mid = np.abs(S - at) <= c["near_m"]
    v = int(np.flatnonzero(mid)[np.argmax(H[mid])])
    F = floor_under(S, H, c["grades"][0])
    if H[v] - F[v] < c["bank_m"]:             # a street that climbs steadily is under no bank: only the steepest grade tells
        return None
    for g in c["grades"][1:]:
        if H[v] - F[v] >= c["clear_m"]:
            break
        F = floor_under(S, H, g)
    over = H - F > c["open_m"]
    a = b = v
    while a > 0 and over[a - 1]:
        a -= 1
    while b + 1 < len(S) and over[b + 1]:
        b += 1
    # a rise that goes on past the reach is a hill the street climbs, not a bank it passes under
    if (a == 0 and k0 > 0) or (b == len(S) - 1 and k1 < len(s) - 1) or S[b] - S[a] > c["bank_max_m"]:
        return None
    return k0 + a, k0 + b, F[a:b + 1]


def side_floor(s: np.ndarray, h: np.ndarray, z0: float, grade: float) -> tuple[int, np.ndarray] | None:
    """The floor of a street that starts at the height `z0` on an opened one, up its own ground `h` at `grade` to where it
    comes out: how many samples that takes, and the floor there. None where it starts on the ground or never comes out."""
    f = z0 + grade * (s - s[0])
    if h[0] - z0 < config.UNDERPASS["open_m"]:
        return None
    out = np.flatnonzero(h <= f)
    return (int(out[0]) + 1, np.minimum(f, h)[:int(out[0]) + 1]) if len(out) else None


def find(today: np.ndarray, m: dict) -> tuple[np.ndarray, np.ndarray, list[dict]]:
    """(cell, floor) for every ground cell the underpasses open, and a row per bank opened."""
    import shapely
    from .binio import scene_to_lonlat
    from .paths import RAW
    from .terrain import _layer, _sample, _strokes, _structure_chains, ground_bilinear, street_structures_js
    c = config.UNDERPASS
    chains = _structure_chains(json.loads((RAW / "osm_structures.json").read_text()), street_structures_js())
    rail = [q["geom"] for q in chains if q["kind"] == "rail" and q["st"] == 1 and q["rway"] not in config.TERRAIN_RAIL_GONE]
    own = [q["geom"] for q in chains if q["kind"] in ("street", "road")]      # the street's own bridge or tunnel there
    _, r = _layer("roads")
    si, pos = r["startIndices"], r["positions"].astype(np.float64)
    segs = {i: pos[si[i]:si[i + 1]] for i in range(len(si) - 1)
            if r["cls"][i] in CITY_STREETS and r["end"][i] > config.YEAR_MAX and si[i + 1] - si[i] >= 2}
    tree, otree = shapely.STRtree(rail), shapely.STRtree(own)
    idx, floors, rows, opened, cell = [], [], [], [], m["cell_m"]

    def dig(way, half: float, s: np.ndarray, F: np.ndarray) -> None:
        """The cells of a strip `half` each side of `way`, at the floor `F` along it (`s`, from its start)."""
        x0, y0, x1, y1 = way.buffer(half + cell).bounds
        cx = np.arange(max(0, int((x0 - m["x0"]) / cell)), min(m["nx"], int((x1 - m["x0"]) / cell) + 1))
        cy = np.arange(max(0, int((y0 - m["y0"]) / cell)), min(m["ny"], int((y1 - m["y0"]) / cell) + 1))
        CX, CY = np.meshgrid(cx, cy)
        pt = shapely.points(m["x0"] + (CX.ravel() + 0.5) * cell, m["y0"] + (CY.ravel() + 0.5) * cell)
        in_ = shapely.distance(way, pt) <= half + c["edge_m"]
        idx.append(CY.ravel()[in_] * m["nx"] + CX.ravel()[in_])
        floors.append(np.interp(shapely.line_locate_point(way, pt[in_]), s, F))

    def half_of(i: int) -> float:
        return float(r["width"][i]) / 2 + float(r["walk"][i] if "walk" in r else c["walk_m"])

    for stroke in _strokes(segs, config.TERRAIN_STREET_JOIN_DEG, config.TERRAIN_STREET_SNAP_M):
        parts = [segs[i][::-1] if rev else segs[i] for i, rev in stroke]
        q = np.vstack([p if k == 0 else p[1:] for k, p in enumerate(parts)])
        q = q[np.r_[True, np.hypot(*np.diff(q, axis=0).T) > 1e-6]]
        if len(q) < 2:
            continue
        line = shapely.LineString(q)
        hits = tree.query(line, predicate="intersects")
        if not len(hits):
            continue
        xs, ys, ss = _sample(q, 2.0)
        h = ground_bilinear(today, m, xs, ys)
        half = max(half_of(i) for i, _ in stroke)
        seen: list[tuple[int, int]] = []
        for t in sorted(line.project(p) for k in hits for p in shapely.get_parts(line.intersection(rail[k])) if p.geom_type == "Point"):
            p = line.interpolate(t)
            if len(otree.query(p, predicate="dwithin", distance=c["own_m"])) or any(ss[a] - 1 <= t <= ss[b] + 1 for a, b in seen):
                continue
            got = bank_at(ss, h, t)
            if got is None:
                continue
            a, b, F = got
            seen.append((a, b))
            way = shapely.LineString(np.c_[xs[a:b + 1], ys[a:b + 1]])
            dig(way, half, ss[a:b + 1] - ss[a], F)
            opened.append((way, half, ss[a:b + 1] - ss[a], F, {i for i, _ in stroke}))
            lo, la = scene_to_lonlat(np.array([p.x]), np.array([p.y]))
            k = int(np.argmax(h[a:b + 1] - F))
            rows.append({"lon": round(float(lo[0]), 5), "lat": round(float(la[0]), 5), "cut_m": round(float(h[a + k] - F[k]), 1),
                         "long_m": round(float(ss[b] - ss[a])), "wide_m": round(2 * half, 1), "road": int(stroke[0][0])})
    # a street that starts on an opened one climbs from it, where the bank's top was its own ground
    for i, q in segs.items():
        for q_ in (q, q[::-1]):
            for way, half, s, F, own_ in opened:
                p = shapely.Point(q_[0])
                if i in own_ or way.distance(p) > half:
                    continue
                xs, ys, ss = _sample(q_, 2.0)
                got = side_floor(ss, ground_bilinear(today, m, xs, ys), float(np.interp(way.project(p), s, F)), c["grades"][0])
                if got is not None and got[0] >= 2:
                    dig(shapely.LineString(np.c_[xs[:got[0]], ys[:got[0]]]), half_of(i), ss[:got[0]], got[1])
    if not idx:
        return np.empty(0, int), np.empty(0), rows
    return np.concatenate(idx), np.concatenate(floors), rows


def open_banks(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict) -> list[dict]:
    """Opens the banks over the streets, in place, in today's ground and the ground before a dated change alike."""
    idx, floor, rows = find(today, m)
    low = np.full(today.size, np.inf)
    np.minimum.at(low, idx, floor)
    low = low.reshape(today.shape)
    cut = low < today - 0.05
    today[cut] = low[cut]
    pre[cut], year[cut] = today[cut], 0
    print(f"underpasses: {len(rows)} railroad banks opened over city streets, {int(cut.sum()):,} cells, "
          f"{max((r['cut_m'] for r in rows), default=0):.1f} m at the deepest")
    return rows
