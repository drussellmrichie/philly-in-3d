"""Roads whose drawn line, width, and height along it are set by hand from measured heights (data/manual/hand_roads.yaml;
docs/terrain.md section 5): where several roads lie over each other, the rules that match a road to a bridge or a
tunnel in plan cannot tell which is on which level.

`pipeline network` draws the redrawn lines in place of the City's once every other road's place is settled
(`redraw`, `set_widths`), so no other road moves. `pipeline terrain` sets the heights after its rules have run
(`set_heights`) and again after the tunnel portals, which lower the roads they open onto (`hold`).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import shapely
import yaml
from shapely.geometry import LineString

from . import config
from .paths import MANUAL, SCENE


def load() -> dict[int, dict]:
    """data/manual/hand_roads.yaml's roads by seg_id, each with its points as `x`, `y` (scene metres) and `z` (NaN:
    the road's own height)."""
    p = MANUAL / "hand_roads.yaml"
    if not p.exists():
        return {}
    from .binio import lonlat_to_scene           # noqa: PLC0415
    out = {}
    for r in yaml.safe_load(p.read_text(encoding="utf-8"))["roads"]:
        q = r["points"]
        x, y = lonlat_to_scene(np.array([a[0] for a in q], float), np.array([a[1] for a in q], float))
        out[int(r["seg_id"])] = {**r, "x": np.asarray(x), "y": np.asarray(y),
                                 "z": np.array([np.nan if a[2] is None else a[2] for a in q], float)}
    return out


def redraw(lines: np.ndarray, seg_ids: np.ndarray, roads: dict[int, dict] | None = None) -> np.ndarray:
    """The scene-metre lines with each redrawn road's in place of its own (a new object only where it changes)."""
    out = lines.copy()
    for seg, r in (load() if roads is None else roads).items():
        if r["redrawn"]:
            for i in np.flatnonzero(seg_ids == seg):
                out[i] = LineString(np.c_[r["x"], r["y"]])
    return out


def redrawn(seg_ids: np.ndarray, roads: dict[int, dict] | None = None) -> np.ndarray:
    """Which segments are redrawn: their line is the drawn one, so no shift applies to it."""
    return np.isin(seg_ids, [k for k, r in (load() if roads is None else roads).items() if r["redrawn"]])


def set_widths(seg_ids: np.ndarray, width: np.ndarray, deck_w: np.ndarray,
               roads: dict[int, dict] | None = None) -> tuple[np.ndarray, np.ndarray]:
    """The roadway widths and street-deck widths with the measured ones in place."""
    width, deck_w = width.copy(), deck_w.copy()
    for seg, r in (load() if roads is None else roads).items():
        sel = seg_ids == seg
        if r.get("width_m"):
            width[sel] = r["width_m"]
        if r.get("deck_width_m"):
            deck_w[sel] = r["deck_width_m"]
    return width, deck_w


def set_shoulders(seg_ids: np.ndarray, before: np.ndarray, after: np.ndarray) -> None:
    """data/scene/road_lanes.parquet's shoulders for the roads whose width changed: the lanes stay, the shoulders take
    the difference (pipeline/markings.py draws the edge lines from them)."""
    p = SCENE / "road_lanes.parquet"
    ch = {int(s): (b, a) for s, b, a in zip(seg_ids, before, after) if abs(a - b) > 1e-6}
    if not ch or not p.exists():
        return
    t = pd.read_parquet(p)
    d = t.seg_id.map(lambda s: (ch[int(s)][1] - ch[int(s)][0]) / 2 if int(s) in ch else 0.0)
    t["shoulder_m"] = np.where(d != 0, np.maximum(t.shoulder_m + d, 0.0), t.shoulder_m).astype("float32")
    t.to_parquet(p, index=False)


def heights(r: dict, xs: np.ndarray, ys: np.ndarray, ss: np.ndarray, own: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The road's height at samples (xs, ys) at arc lengths ss: straight between its points' heights; outside them
    `own`, which takes over from the last height set over HAND_ROADS["fade_m"]. Returns (z, the samples among its points)."""
    line = LineString(np.c_[xs, ys])
    ok = np.isfinite(r["z"])
    at = shapely.line_locate_point(line, shapely.points(r["x"][ok], r["y"][ok])) * (ss[-1] / max(line.length, 1e-9))
    if np.any(np.diff(at) <= 0):
        raise SystemExit(f"hand_roads.yaml: the points of {r['seg_id']} do not run along its line in order")
    z = np.interp(ss, at, r["z"][ok])
    f = config.HAND_ROADS["fade_m"]
    out = np.maximum(at[0] - ss, ss - at[-1]) - config.HAND_ROADS["end_m"]          # how far outside the points
    w = np.clip(1 - out / f, 0.0, 1.0)
    return np.where(out <= 0, z, own + (z - np.where(ss < at[0], np.interp(at[0], ss, own), np.interp(at[-1], ss, own))) * w), out <= 0


def joint_carrier(r: dict, sel: np.ndarray, ends: list[tuple]) -> np.ndarray:
    """What to add to a `carrier: rules` road's carrier so that, at an end of its line where it meets another road at
    its own height, it is carried as that road is there (as a bridge's pieces share one carrier), faded out across its
    points: a road the rules put on the ground under a deck has the ground as its carrier, where the deck beside it
    has the line between its abutments."""
    k = np.flatnonzero(sel)
    add = np.zeros(len(r["ss"]))
    if not len(k):
        return add
    span = max(float(r["ss"][k[-1]] - r["ss"][k[0]]), 1.0)
    for v in (0, len(r["ss"]) - 1):
        near = [e for e in ends if e[4] != id(r) and np.hypot(e[0] - r["xs"][v], e[1] - r["ys"][v])
                <= config.HAND_ROADS["joint_m"] and abs(e[2] - r["z"][v]) <= config.HAND_ROADS["joint_dz_m"]]
        if not near:
            continue
        e = min(near, key=lambda e: abs(e[2] - r["z"][v]))
        w = np.clip(1 - np.abs(r["ss"] - r["ss"][v]) / span, 0.0, 1.0)
        add += (e[3] - r["zc"][v]) * w
    return add


EXAG = 2.0      # app/src/scene/terrain.ts GROUND_EXAG, as pipeline/road_checks.py has it


def beside_carrier(hand: list[dict], res: list[dict], width: np.ndarray, ground=None) -> None:
    """Each `carrier: rules` road in `hand` carried, where it lies on another road's pavement at its height (the deck
    check's test: in plan more than ROAD_CHECK_OVERLAP_M over each other, true heights within ROAD_CHECK_LEVEL_SAME_M),
    as the lower carried of the two, faded out over HAND_ROADS["fade_m"] on either side: two roads on one deck drawn on
    two carriers part at the ground's exaggeration. The carriers compared are those set before any is changed, so the
    order of the roads does not matter; with `ground(x, y)` a road is never lowered beneath the drawn ground."""
    if not hand:
        return
    roads = [q for q in res if q["which"] == 0 and len(q["xs"]) > 1]
    geoms = [LineString(np.c_[q["xs"], q["ys"]]) for q in roads]
    tree = shapely.STRtree(geoms)
    snap = {id(q): (q["z"].copy(), q["zc"].copy(), q["tunnel"].astype(float)) for q in roads}
    reach = float(np.max(width)) + 1.0
    f = config.HAND_ROADS["fade_m"]
    new = []
    for r in hand:
        pts = shapely.points(r["xs"], r["ys"])
        z, zc, tun = snap[id(r)]
        delta = np.zeros(len(z))
        for j in tree.query(LineString(np.c_[r["xs"], r["ys"]]), predicate="dwithin", distance=reach):
            q, g = roads[int(j)], geoms[int(j)]
            if q is r:
                continue
            at = shapely.line_locate_point(g, pts) * (q["ss"][-1] / max(g.length, 1e-9))
            zq, cq, tq = (np.interp(at, q["ss"], a) for a in snap[id(q)])
            on = ((shapely.distance(pts, g) < (width[r["i"]] + width[q["i"]]) / 2 - config.ROAD_CHECK_OVERLAP_M)
                  & (np.abs(z - zq) < config.ROAD_CHECK_LEVEL_SAME_M) & (tun < 0.5) & (tq < 0.5))
            delta = np.where(on, np.minimum(delta, cq - zc), delta)
        if not (delta < 0).any():
            continue
        k = np.flatnonzero(delta < 0)
        fade = np.min(delta[k][None, :] * np.clip(1 - np.abs(r["ss"][:, None] - r["ss"][k][None, :]) / f, 0.0, 1.0), axis=1)
        out = zc + fade
        if ground is not None:          # the drawn road, EXAG * zc + (z - zc), stays on or over the drawn ground
            out = np.maximum(out, np.minimum(zc, (EXAG * ground(r["xs"], r["ys"]) - z) / (EXAG - 1)))
        new.append((r, out))
    for r, out in new:
        r["zc"] = out
        r["hand"] = (r["hand"][0], r["hand"][1], out.copy())


def carry_cover(under: np.ndarray, over_edge: np.ndarray) -> np.ndarray:
    """The covered samples carried on, at each end of a covered run, while the ground still stands over either edge of
    the road: a deck's slope in the bare earth crosses the road askew, and would lift the edge it lies on."""
    out = under.copy()
    for step in (1, -1):
        for v in range(len(out))[::step]:
            if 0 <= v - step < len(out) and out[v - step] and over_edge[v]:
                out[v] = True
    return out


def set_heights(res: list[dict], seg_of: np.ndarray, roads: dict[int, dict] | None = None, ground=None,
                width: np.ndarray | None = None) -> int:
    """Each hand road's profile in `res` (pipeline/terrain.py profiles) set in place: its height, carried wholly (it
    scales with the ground when that is drawn exaggerated, as the roads it meets do), or with `carrier: rules` over the
    carrier the rules gave its line (a raised road among decks whose built height stays true), and a tunnel wherever the ground
    stands over it by more than HAND_ROADS["cover_m"]; ground nearer its surface than that is the bare earth's own
    blur, and the road lies on it. With `ground(x, y)` and the roads' `width` the cover runs on until both edges are
    clear (`carry_cover`). `portal: cover` marks the sample at the mouth of the cover (`mouth`: pipeline/
    portals.py draws a portal there and nowhere else on these roads). A road redrawn with no height set (an at-grade
    ramp only the centre shift moved off its pavement) keeps the heights the rules give its line."""
    roads = load() if roads is None else roads
    ends = [(q["xs"][v], q["ys"][v], q["z"][v], q["zc"][v], id(q)) for q in res if q["which"] == 0 for v in (0, -1)]
    n = 0
    beside = []
    for r in res:
        h = roads.get(int(seg_of[r["i"]])) if r["which"] == 0 else None
        if h is None or not np.isfinite(h["z"]).any():
            continue
        z, sel = heights(h, r["xs"], r["ys"], r["ss"], r["z"])
        under = np.where(sel, r["h"] - z > config.HAND_ROADS["cover_m"], r["tunnel"])
        if ground is not None:
            tx, ty = np.gradient(r["xs"]), np.gradient(r["ys"])
            half = float(width[r["i"]]) / 2 / np.maximum(np.hypot(tx, ty), 1e-9)
            edge = np.maximum(*(ground(r["xs"] - ty * half * e, r["ys"] + tx * half * e) for e in (-1, 1)))
            under = carry_cover(under, sel & (edge - z > config.HAND_ROADS["cover_m"]))
        r["z"] = np.where(under, z, np.maximum(z, r["h"]))
        # the carrier: by default the whole height scales with the drawn ground (tgO 0); `carrier: rules` keeps the
        # carrier the rules gave the line, never over the road, so a raised road's built height stays true at 2x as
        # the decks it meets do, and its line away from the points draws as before
        r["zc"] = np.minimum(r["z"], r["zc"] + joint_carrier(r, sel, ends)) if h.get("carrier") == "rules" else r["z"].copy()
        r["tunnel"] = under
        r["c"] = np.where(sel, 0, r["c"])
        r["ch"] = np.where(sel, -1, r["ch"])
        r["mouth"] = mouths(r["tunnel"], r["xs"], r["ys"], h) if h.get("portal") == "cover" else set()
        r["hand"] = (r["z"].copy(), r["tunnel"].copy(), r["zc"].copy())
        if h.get("carrier") == "rules":
            beside.append(r)
        n += 1
    if width is not None:
        beside_carrier(beside, res, width, ground)
    return n


def mouths(tunnel: np.ndarray, xs: np.ndarray, ys: np.ndarray, r: dict) -> set[int]:
    """The open sample beside the northernmost covered one: where the road goes under the street deck at Arch Street."""
    k = np.flatnonzero(tunnel)
    if not len(k):
        return set()
    v = int(k[np.argmax(ys[k])])
    return {q for q in (v - 1, v + 1) if 0 <= q < len(tunnel) and not tunnel[q] and ys[q] > ys[v]}


def hold(res: list[dict]) -> None:
    """The hand roads' heights and covers back as `set_heights` left them."""
    for r in res:
        if "hand" in r:
            r["z"], r["tunnel"], r["zc"] = (a.copy() for a in r["hand"])
