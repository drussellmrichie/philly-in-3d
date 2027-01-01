"""Illustrative traffic (DESIGN.md 10.5): where ships, trains, and road vehicles may run, and which kinds when.

Writes data/scene/traffic.json, read by app/src/scene/traffic.ts:
  - kinds: the verified kinds of content/traffic.yaml (a kind without a verified source is not drawn);
  - table: per class and per year from YEAR_MIN, the weight of each kind and the density of the class. The app
    only looks this table up, so the validator can check it: no kind has weight before its `not_before`;
  - rail and road routes: dated pieces chained into long lines (straight on through junctions), each with the
    arclength interval and years of every piece on it, so a vehicle shows only on track or road open in the year;
  - berths: points along the long sides of the dated wharves, with the side's outward direction;
  - channel: the ships' line (data/manual/channel.geojson), sampled, with the years each sample is water.
Everything here is in scene metres (pipeline/binio.py lonlat_to_scene).
"""
from __future__ import annotations

import json
import math

import numpy as np
import shapely
import yaml
from shapely.geometry import LineString, Point

from . import binio, config, islands
from .binio import lonlat_to_scene, read_layer
from .paths import CONTENT, MANUAL, SCENE

CLASSES = ("ship", "train", "road")


def load_content() -> dict:
    p = CONTENT / config.TRAFFIC_FILE
    if not p.exists():
        return {}
    return yaml.safe_load(p.read_text(encoding="utf-8")) or {}


def load_kinds() -> list[dict]:
    return load_content().get("kinds") or []


def load_reaches() -> list[dict]:
    """The reaches of the ships' channel line, in order along each line (DESIGN.md 10.5)."""
    return load_content().get("reaches") or []


def drawable(kinds: list[dict]) -> list[dict]:
    """Kinds with status verified and at least one source URL."""
    return [k for k in kinds if k.get("status") == "verified"
            and any(str(s.get("url", "")).startswith("http") for s in k.get("sources") or [])]


def ramp(year: float, start: float) -> float:
    return 0.0 if year < start else min(1.0, (year - start + 1) / config.KIND_RAMP_YEARS)


def on_reach(k: dict, reach: str | None) -> bool:
    """Whether kind k may be drawn on the reach (a kind without `reaches` runs on every reach)."""
    return reach is None or not k.get("reaches") or reach in k["reaches"]


def kind_years(k: dict, reach: str | None) -> tuple[int, float]:
    """[first, end) years of kind k on the reach: its own years, cut by a `reach_until` for the reach."""
    end = k.get("until") if k.get("until") is not None else math.inf
    if reach is not None and (k.get("reach_until") or {}).get(reach) is not None:
        end = min(end, k["reach_until"][reach])
    return k["not_before"], end


def _share(k: dict, reach: str | None) -> dict | None:
    s = (k.get("share") or {}).get(reach) if reach is not None else None
    return s if isinstance(s, dict) else None


def reach_density(reach: dict | None, years: np.ndarray) -> np.ndarray:
    """The reach's density factor per year: the product of its `density` steps that have begun (DESIGN.md 10.5)."""
    f = np.ones(len(years))
    for st in (reach or {}).get("density") or []:
        v = st["factor"] if "factor" in st else getattr(config, st["heuristic"])
        f = np.where(years >= st["from"], f * v, f)
    return f


def kind_table(kinds: list[dict], reach: dict | None = None) -> dict:
    """Per class: kind ids, weights[year index][kind], density[year index]. With `reach`, the ship class only, for
    the kinds that may run on that reach of the channel line (DESIGN.md 10.5).

    # heuristic: each kind ramps in over KIND_RAMP_YEARS after its first year, and once common displaces
    KIND_DISPLACE of each kind in its `displaces` list (steam displaces sail, the container ship displaces steam);
    kinds of different lines of descent (a tanker, a tug and barge) do not displace each other. Where a source gives
    a kind's share of a reach's traffic (`share`), that share holds from the source's year, blended in linearly over
    SHIP_SHARE_BLEND_YEARS before it, and the other kinds divide what is left by their weights."""
    years = np.arange(config.YEAR_MIN, config.YEAR_MAX + 1)
    rid = reach["id"] if reach else None
    out = {}
    for cls in (("ship",) if reach else CLASSES):
        ks = sorted([k for k in kinds if k["class"] == cls and on_reach(k, rid)], key=lambda k: k["not_before"])
        ids = [k["id"] for k in ks]
        active = np.zeros((len(years), len(ks)), dtype=bool)
        w = np.zeros((len(years), len(ks)))
        for j, k in enumerate(ks):
            a, e = kind_years(k, rid)
            active[:, j] = (years >= a) & (years < e)
            for i, y in enumerate(years):
                if not active[i, j]:
                    continue
                v = ramp(y, a)
                for other in ks:
                    if k["id"] in (other.get("displaces") or []):
                        oa, oe = kind_years(other, rid)
                        if y < oe:
                            v *= 1 - config.KIND_DISPLACE * ramp(y, oa)
                w[i, j] = v
        s = w.sum(axis=1, keepdims=True)
        w = np.where(s > 0, w / np.where(s > 0, s, 1), 0)
        # sourced shares of the reach's traffic
        shared = [(j, _share(k, rid)) for j, k in enumerate(ks) if _share(k, rid)]
        if shared:
            for i, y in enumerate(years):
                t = float(np.clip((y - (min(sh["from"] for _, sh in shared) - config.SHIP_SHARE_BLEND_YEARS))
                                  / config.SHIP_SHARE_BLEND_YEARS, 0, 1))
                if t <= 0 or w[i].sum() <= 0:
                    continue
                fixed = np.zeros(len(ks))
                has = np.zeros(len(ks), dtype=bool)
                for j, sh in shared:
                    if active[i, j] and y >= sh["from"] - config.SHIP_SHARE_BLEND_YEARS:
                        fixed[j] = sh["value"]
                        has[j] = True
                rest = np.where(has, 0, w[i])
                left = max(0.0, 1 - fixed.sum())
                target = fixed + (rest / rest.sum() * left if rest.sum() > 0 else 0)
                target = target / target.sum() if target.sum() > 0 else w[i]
                w[i] = (1 - t) * w[i] + t * target
        s = w.sum(axis=1, keepdims=True)
        on = (s[:, 0] > 0).astype(float) if len(ks) else np.zeros(len(years))
        if cls == "ship":
            dens = on * reach_density(reach, years)
        elif cls == "train":
            dens = on / (config.TRAIN_EVERY_KM * 1000)
        else:
            series = next((k["density_series"] for k in ks if k.get("density_series")), None)
            if series:   # a sourced registration series, scaled so its largest value gives ROAD_VEHICLES_PER_KM
                sy = np.array(sorted(series["values"]), dtype=float)
                sv = np.array([series["values"][int(y)] for y in sy], dtype=float)
                share = np.interp(years, sy, sv / sv.max(), left=sv[0] / sv.max(), right=sv[-1] / sv.max())
            else:        # heuristic: a smooth rise from the first year to ROAD_PEAK_YEAR
                first = ks[0]["not_before"] if ks else config.YEAR_MAX
                tt = np.clip((years - first) / max(1.0, config.ROAD_PEAK_YEAR - first), 0, 1)
                share = 0.04 + 0.96 * tt * tt * (3 - 2 * tt)
            dens = on * share * config.ROAD_VEHICLES_PER_KM / 1000   # per metre
        out[cls] = {"kinds": ids, "weights": np.round(w, 4).tolist(), "density": np.round(dens, 6).tolist()}
    if reach:
        return {"year0": int(years[0]), "id": rid, **out["ship"]}
    return {"year0": int(years[0]), **out}


def reach_tables(kinds: list[dict], reaches: list[dict]) -> list[dict]:
    """One ship table per reach of the channel line."""
    return [kind_table(kinds, r) for r in reaches]


def _pieces(name: str, keep, ids: list[int] | None = None) -> list[tuple[np.ndarray, float, float, float]]:
    """(coords, start, end, width) of the pieces of a scene path layer that `keep(arrays, i)` accepts; `ids` takes each
    piece's row in the layer."""
    _, a = read_layer(SCENE, name)
    p = a["positions"].reshape(-1, 2).astype("float64")
    s = a["startIndices"]
    out = []
    for i in range(len(s) - 1):
        if not keep(a, i):
            continue
        c = p[s[i]:s[i + 1]]
        if len(c) >= 2 and np.hypot(*(c[-1] - c[0])) + np.hypot(*np.diff(c, axis=0).T).sum() > 1:
            if ids is not None:
                ids.append(i)
            out.append((c, float(a["start"][i]), float(a["end"][i]), float(a["width"][i]) if "width" in a else 0.0))
    return out


def join_pieces(pieces: list, ids: list[int], pairs: list[tuple[int, int, int, int]]) -> list:
    """Road pieces whose ends stand aside of each other where the road goes on (a lane dropped at a fork: network.fork_shift),
    brought together for the cars: each end goes to the middle of the two and eases back over ROUTE_JOIN_M, so a route
    runs through. `ids`: each piece's road; `pairs`: (road, its end 0 or 1, the road it goes on as, that one's end)."""
    at = {i: k for k, i in enumerate(ids)}
    to: dict[int, dict[int, np.ndarray]] = {}
    for i, e, j, f in pairs:
        if i in at and j in at:
            p, q = pieces[at[i]][0][-e], pieces[at[j]][0][-f]
            if np.hypot(*(p - q)) > 1e-6:
                to.setdefault(at[i], {})[e] = to.setdefault(at[j], {})[f] = (p + q) / 2
    out = list(pieces)
    for k, ends in to.items():
        c = pieces[k][0]
        s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
        run = min(ROUTE_JOIN_M, s[-1] / 2)
        v = np.unique(np.r_[s, *(np.arange(0.0, run, 5.0) if e == 0 else s[-1] - np.arange(0.0, run, 5.0) for e in ends)])
        d = np.column_stack([np.interp(v, s, c[:, 0]), np.interp(v, s, c[:, 1])])
        for e, goal in ends.items():
            f = np.clip(1 - (v if e == 0 else s[-1] - v) / max(run, 1e-9), 0, 1)
            d = d + np.outer(f * f * (3 - 2 * f), goal - c[-e])
            d[-e] = goal
        out[k] = (d, *pieces[k][1:])
    return out


def road_pairs() -> tuple[list[tuple[int, int, int, int]], np.ndarray]:
    """Where a road of ROAD_CLASSES goes on through a node (road_joins.through): the pairs of `join_pieces`, and the middle of
    each pair's two ends."""
    import pandas as pd                         # noqa: PLC0415
    from . import road_joins                    # noqa: PLC0415
    from .centerline import read_streets        # noqa: PLC0415
    _, a = read_layer(SCENE, "roads")
    t = pd.read_parquet(SCENE / "road_shift.parquet")
    if "fnode" not in t or len(t) != len(a["cls"]):
        raise SystemExit("traffic: road_shift.parquet does not match the roads layer; run `pipeline network` first")
    s = read_streets()
    name = t.seg_id.map(dict(zip(s.seg_id, s.stname))).fillna("").values
    live = np.isin(a["cls"], config.ROAD_CLASSES) & (a["start"] <= 2026) & (a["end"] > 2026)
    legs = road_joins.legs_of(a["positions"].reshape(-1, 2), a["startIndices"].astype(int), t.fnode.values, t.tnode.values, live)
    pairs, mid = [], []
    for q in legs.values():
        if len(q) > 1 and (xy := road_joins.through(q, name, a["cls"])) is not None:
            (i, e, p, _), (j, f, r, _) = q[xy[0]], q[xy[1]]
            pairs.append((i, e, j, f)); mid.append((p + r) / 2)
    return pairs, np.array(mid).reshape(-1, 2)


def route_breaks(routes: list[dict], mid: np.ndarray) -> int:
    """At how many of the places `mid`, where a road goes on, no route does: cars would vanish there and others appear."""
    lines = np.array([LineString(np.asarray(r["v"], float).reshape(-1, 2)) for r in routes], dtype=object)
    pts = shapely.points(mid)
    k, n = shapely.STRtree(lines).query(pts, predicate="dwithin", distance=ROUTE_SNAP_M)
    s, L = shapely.line_locate_point(lines[n], pts[k]), shapely.length(lines[n])
    return len(mid) - len(set(k[(s > 2.0) & (s < L - 2.0)]))


def _heading(a: np.ndarray, b: np.ndarray) -> float:
    return math.atan2(b[1] - a[1], b[0] - a[0])


ROUTE_SAMPLE_M = 20.0   # routes are dated at points this far apart
ROUTE_JOIN_M = 40.0     # heuristic: a car's line eases over to the next piece's along this much of the road (`join_pieces`)
ROUTE_BREAKS_MOST = 0   # the validator's: places where a road goes on and no car route does (`route_breaks`)
ROUTE_SNAP_M = 1.5      # a dated piece within this distance of a route point covers it


def _chain(segs: list[np.ndarray]) -> list[np.ndarray]:
    """Chain segments end to end, carrying on through a node onto the unused segment that turns least (within
    ROUTE_TURN_MAX_DEG). Longest segments start chains first."""
    key = lambda xy: (round(float(xy[0])), round(float(xy[1])))
    at: dict[tuple, list[tuple[int, int]]] = {}
    for i, c in enumerate(segs):
        at.setdefault(key(c[0]), []).append((i, 0))
        at.setdefault(key(c[-1]), []).append((i, 1))
    used = np.zeros(len(segs), dtype=bool)
    lim = math.radians(config.ROUTE_TURN_MAX_DEG)
    oriented = lambda i, rev: segs[i][::-1] if rev else segs[i]

    def extend(chain: list[tuple[int, bool]]) -> None:
        while True:
            c = oriented(*chain[-1])
            h = _heading(c[-2], c[-1])
            best, best_d = None, lim
            for j, end in at.get(key(c[-1]), []):
                if used[j]:
                    continue
                cj = oriented(j, end == 1)
                d = abs((_heading(cj[0], cj[1]) - h + math.pi) % (2 * math.pi) - math.pi)
                if d <= best_d:
                    best, best_d = (j, end == 1), d
            if best is None:
                return
            used[best[0]] = True
            chain.append(best)

    out = []
    for i0 in np.argsort([-np.hypot(*np.diff(c, axis=0).T).sum() for c in segs]):
        if used[i0]:
            continue
        used[i0] = True
        chain = [(int(i0), False)]
        extend(chain)
        chain = [(i, not r) for i, r in reversed(chain)]
        extend(chain)
        xy = np.vstack([oriented(*chain[0])] + [oriented(i, r)[1:] for i, r in chain[1:]])
        out.append(xy)
    return out


def chain_routes(pieces: list[tuple[np.ndarray, float, float, float]]) -> list[dict]:
    """Routes over the pieces' lines: the lines are noded and merged (pieces from map tiles overlap at tile edges
    instead of meeting end to end), chained straight on through junctions, and then dated by sampling: each point
    every ROUTE_SAMPLE_M takes the years of the pieces within ROUTE_SNAP_M of it. Returns {v: [x, y, ...],
    s: cumulative metres, p: [[s0, s1, start, end], ...] (runs of points with the same years), w: mean width}."""
    lines = [LineString(c) for c, *_ in pieces]
    merged = shapely.line_merge(shapely.union_all(lines))
    segs = [np.asarray(g.coords) for g in getattr(merged, "geoms", [merged]) if g.length > 0]
    tree = shapely.STRtree(lines)
    starts = np.array([p[1] for p in pieces]); ends = np.array([p[2] for p in pieces]); widths = np.array([p[3] for p in pieces])
    routes = []
    for xy in _chain(segs):
        line = LineString(xy)
        n = max(2, int(line.length // ROUTE_SAMPLE_M) + 1)
        ds = np.linspace(0, line.length, n)
        pts = shapely.line_interpolate_point(line, ds)
        pi, hi = tree.query(pts, predicate="dwithin", distance=ROUTE_SNAP_M)
        spans = [[] for _ in range(n)]
        for k, h in zip(pi, hi):
            spans[k].append((float(starts[h]), float(ends[h])))
        runs: list[list[float]] = []
        prev = None
        for k in range(n):
            iv = []
            for a_, b_ in sorted(spans[k]):
                if iv and a_ <= iv[-1][1] + 0.01:
                    iv[-1][1] = max(iv[-1][1], b_)
                else:
                    iv.append([a_, b_])
            sig = tuple(map(tuple, iv))
            s0 = float(ds[max(0, k - 1)] + ds[k]) / 2 if k else 0.0
            if sig != prev:
                for r in runs:
                    if r[1] is None:
                        r[1] = round(s0, 1)
                runs.extend([[round(s0, 1), None, a_, b_] for a_, b_ in iv])
                prev = sig
        for r in runs:
            if r[1] is None:
                r[1] = round(float(line.length), 1)
        cum = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
        w = widths[np.unique(hi)] if len(hi) else np.array([0.0])
        routes.append({"v": np.round(xy, 1).ravel().tolist(), "s": np.round(cum, 1).tolist(), "p": runs,
                       "w": round(float(w.mean()), 1)})
    return routes


def _line_feats() -> list[tuple[str, LineString, dict]]:
    """(name, line in scene metres, properties) of each feature of the channel file."""
    f = MANUAL / config.CHANNEL_FILE
    if not f.exists():
        return []
    out = []
    for feat in json.loads(f.read_text(encoding="utf-8"))["features"]:
        ll = np.asarray(feat["geometry"]["coordinates"], dtype="float64")
        x, y = lonlat_to_scene(ll[:, 0], ll[:, 1])
        out.append((feat["properties"].get("name", ""), LineString(np.column_stack([x, y])), feat["properties"]))
    return out


def reach_spans(name: str, line: LineString, reaches: list[dict]) -> list[list[float]]:
    """[[start arclength (m), reach index], ...] along a channel line, in order: each reach of the line begins at the
    point on the line nearest its `from` point (the line's start when it has none). A line no reach names gets []."""
    out = []
    for ri, r in enumerate(reaches):
        if r.get("line") != name:
            continue
        s0 = 0.0
        if r.get("from"):
            x, y = lonlat_to_scene(*r["from"]["point"])
            s0 = float(line.project(Point(float(x), float(y))))
        out.append([round(s0, 1), ri])
    out.sort()
    if out:
        out[0][0] = 0.0
    return out


def reach_at(spans: list[list[float]], s: float) -> int:
    """The reach index at arclength s, or -1."""
    ri = -1
    for s0, r in spans:
        if s >= s0:
            ri = int(r)
    return ri


BERTH_TEST_M = 12.0   # a berth is tested for water this far out from the wharf's side
# The museum ships and the ship restaurant drawn at their real places (content/landmarks.csv; tools/make_landmark_ships.py),
# and how near one a berth holds no cargo ship. # heuristic: the pier's other side and its next berths, where a barge
# would lie across a named ship.
MUSEUM_SHIPS = ("cruiser-olympia", "submarine-becuna", "moshulu")
MUSEUM_CLEAR_M = 100.0


def berths(reaches: list[dict] | None = None) -> list[list[float]]:
    """[x, y, heading of the side (radians), outward x, outward y, start, end, berth length, reach] every SHIP_BERTH_M
    along each long side of each wharf's minimum rectangle, for wharves within SHIP_BERTH_CHANNEL_M of the channel
    line. `reach` is the index of the reach of the nearest point of the channel lines (-1 when there are none)."""
    _, a = read_layer(SCENE, "wharves")
    p = a["positions"].reshape(-1, 2).astype("float64")
    s = a["startIndices"]
    near = channel_lines()
    near = near.buffer(config.SHIP_BERTH_CHANNEL_M) if near is not None else None
    out = []
    for i in range(len(s) - 1):
        poly = shapely.Polygon(p[s[i]:s[i + 1]])
        if not poly.is_valid or poly.area <= 0:
            continue
        r = np.asarray(poly.minimum_rotated_rectangle.exterior.coords)[:4]
        c = r.mean(axis=0)
        edges = [(r[k], r[(k + 1) % 4]) for k in range(4)]
        e_len = [np.hypot(*(b - a_)) for a_, b in edges]
        long_k = int(np.argmax(e_len))
        for k in (long_k, (long_k + 2) % 4):
            a_, b = edges[k]
            L = e_len[k]
            if L < config.SHIP_BERTH_M * 0.5:
                continue
            mid = (a_ + b) / 2
            n = mid - c
            n = n / (np.hypot(*n) or 1)
            t = (b - a_) / L
            nb = max(1, int(L // config.SHIP_BERTH_M))
            for m in range(nb):
                q = a_ + t * L * (m + 0.5) / nb
                if near is not None and not near.contains(Point(q)):
                    continue
                out.append([round(q[0], 1), round(q[1], 1), round(math.atan2(t[1], t[0]), 4), round(n[0], 3), round(n[1], 3),
                            float(a["start"][i]), float(a["end"][i]), round(L / nb, 1)])
    # a berth lasts while its wharf stands and the water beside it (BERTH_TEST_M out) is water: the outward side of a
    # wharf can face land (an island's edge, a filled slip)
    if not out:
        return out
    b = np.asarray(out)
    test = shapely.points(b[:, 0] + b[:, 3] * BERTH_TEST_M, b[:, 1] + b[:, 4] * BERTH_TEST_M)
    kept = []
    for row, wy in zip(out, water_years(test)):
        best = None
        for a_, e in wy:
            s0, s1 = max(a_, row[5]), min(e, row[6])
            if s1 > s0 and (best is None or s1 - s0 > best[1] - best[0]):
                best = (s0, s1)
        if best:
            kept.append(row[:5] + [best[0], best[1], row[7]])
    feats = _line_feats()
    spans = [reach_spans(n, ln, reaches or []) for n, ln, _ in feats]
    for row in kept:
        q = Point(row[0], row[1])
        k = min(range(len(feats)), key=lambda i: feats[i][1].distance(q)) if feats else -1
        row.append(reach_at(spans[k], feats[k][1].project(q)) if k >= 0 else -1)
    empty = clear_museum_ships(kept)
    if empty:
        print(f"berths left empty beside the museum ships: {empty}")
    return kept


def museum_ship_outlines() -> list[tuple[float, shapely.Geometry]]:
    """[(first year, outline in scene metres)] of each of MUSEUM_SHIPS."""
    import geopandas as gpd

    from .geom import to_scene_xy
    out = []
    for name in MUSEUM_SHIPS:
        g = gpd.read_file(MANUAL / "landmarks" / f"{name}.geojson")
        out.append((float(g["start_year"].min()), to_scene_xy(g.geometry).union_all()))
    return out


def clear_museum_ships(rows: list[list[float]], ships=None) -> list[int]:
    """End each berth within MUSEUM_CLEAR_M of a museum ship when that ship arrives, and return those rows' indices. The
    rows stay: the page picks a berth's ship by its index, so taking one out would change the ships at all after it."""
    ships, hit = museum_ship_outlines() if ships is None else ships, []
    for i, row in enumerate(rows):
        for start, outline in ships:
            if row[6] > start and outline.distance(Point(row[0], row[1])) <= MUSEUM_CLEAR_M:
                row[6] = max(row[5], start)
                hit.append(i)
    return sorted(set(hit))


_WATER = None


def water_index():
    """(STRtree of the dated water triangles, start years, end years), built once."""
    global _WATER
    if _WATER is None:
        _, w = read_layer(SCENE, "water")
        wp = w["positions"].reshape(-1, 2).astype("float64")
        ws = w["startIndices"]
        tris = shapely.polygons([wp[ws[i]:ws[i + 1]] for i in range(len(ws) - 1)])
        _WATER = (shapely.STRtree(tris), w["start"].astype(float), w["end"].astype(float))
    return _WATER


def water_years(pts) -> list[list[list[float]]]:
    """For each point, the merged [start, end) years in which it is water."""
    tree, ws, we = water_index()
    pi, hi = tree.query(pts, predicate="intersects")
    spans = [[] for _ in range(len(pts))]
    for k, h in zip(pi, hi):
        spans[k].append((ws[h], we[h]))
    out = []
    for sp in spans:
        merged: list[list[float]] = []
        for a_, b in sorted(sp):
            if merged and a_ <= merged[-1][1] + 0.01:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a_, b])
        out.append(merged)
    return out


def channel_lines():
    """The channel lines in scene metres as one MultiLineString, or None."""
    f = MANUAL / config.CHANNEL_FILE
    if not f.exists():
        return None
    gj = json.loads(f.read_text(encoding="utf-8"))
    lines = []
    for feat in gj["features"]:
        ll = np.asarray(feat["geometry"]["coordinates"], dtype="float64")
        x, y = lonlat_to_scene(ll[:, 0], ll[:, 1])
        lines.append(LineString(np.column_stack([x, y])))
    return shapely.MultiLineString(lines)


def _intersect(a: list[list[float]], b: list[list[float]]) -> list[list[float]]:
    out = []
    for a0, a1 in a:
        for b0, b1 in b:
            lo, hi = max(a0, b0), min(a1, b1)
            if hi > lo:
                out.append([lo, hi])
    return out


HULL_CLEAR_M = 18.0   # a ship's lane is tested for water this far to either side too (about half the widest beam)


def channel(reaches: list[dict] | None = None) -> dict | None:
    """The ships' line, sampled about every 25 m, with each lane's water years. Ships keep `lane_m` to the right of
    the line in the direction of travel, so a lane can cross land the line itself does not (an island since removed).
    `gaps` holds two lists, for the lane to the line's right as drawn (ships going with the line) and to its left
    (ships going against it): [sample index, [[start, end], ...]] for each sample whose lane is not water at every
    year, with the years it is; samples not listed are water throughout."""
    f = MANUAL / config.CHANNEL_FILE
    if not f.exists():
        return None
    gj = json.loads(f.read_text(encoding="utf-8"))
    lines = []
    full = lambda sp: len(sp) == 1 and sp[0][0] <= config.YEAR_MIN and sp[0][1] >= config.FOREVER
    for feat in gj["features"]:
        ll = np.asarray(feat["geometry"]["coordinates"], dtype="float64")
        x, y = lonlat_to_scene(ll[:, 0], ll[:, 1])
        line = LineString(np.column_stack([x, y]))
        lane = float(feat["properties"].get("lane_m", 0.0))
        n = max(2, int(line.length // 25) + 1)
        xy = shapely.get_coordinates(shapely.line_interpolate_point(line, np.linspace(0, line.length, n)))
        # the heading of each sample's segment (as the app takes it: sample k to k + 1)
        d = np.diff(xy, axis=0)
        h = np.arctan2(d[:, 1], d[:, 0])
        h = np.append(h, h[-1])
        right = np.column_stack([np.sin(h), -np.cos(h)])          # the app's offset for ships going with the line
        gaps = []
        for sign in (1, -1):
            spans = None
            for extra in (-HULL_CLEAR_M, 0.0, HULL_CLEAR_M):
                p = xy + right * (sign * lane + extra)
                wy = water_years(shapely.points(p[:, 0], p[:, 1]))
                spans = wy if spans is None else [_intersect(a_, b_) for a_, b_ in zip(spans, wy)]
            gaps.append([[k, sp] for k, sp in enumerate(spans) if not full(sp)])
        name = feat["properties"].get("name", "")
        lines.append({"v": np.round(xy, 1).ravel().tolist(), "step": round(line.length / (n - 1), 3),
                      "length": round(line.length, 1), "gaps": gaps, "name": name, "lane_m": lane,
                      "reaches": reach_spans(name, line, reaches or [])})
    return {"lines": lines}


def export() -> dict:
    kinds = drawable(load_kinds())
    reaches = load_reaches()
    table = kind_table(kinds)
    table["ship_reaches"] = reach_tables(kinds, reaches)
    rail = chain_routes(_pieces("rail", lambda a, i: a["kind"][i] == 1))
    ids: list[int] = []
    pieces = _pieces("roads", lambda a, i: a["cls"][i] in config.ROAD_CLASSES, ids)
    pairs, mid = road_pairs()
    roads = chain_routes(join_pieces(pieces, ids, pairs))
    breaks = route_breaks(roads, mid)
    print(f"traffic: car routes stop at {breaks:,} of the {len(mid):,} places where their road goes on")
    roads = islands.steer(roads)
    out = {
        "kinds": [{k_: v for k_, v in k.items() if k_ not in ("sources", "status")} for k in kinds],
        "table": table, "rail": rail, "roads": roads, "road_breaks": breaks, "berths": berths(reaches), "channel": channel(reaches),
        "reaches": [{"id": r["id"], "name": r.get("name", r["id"])} for r in reaches],
        "params": {n: getattr(config, n) for n in ("SHIP_BERTH_M", "SHIP_BERTH_KEEP", "SHIP_CHANNEL_EVERY_KM", "SHIP_SPEED_MPS",
                                                   "SHIP_LANE_M", "TRAIN_SPEED_MPS", "ROAD_SPEED_MPS", "TRAFFIC_MAX")}
        | {"M_PER_DEG_LON": binio._M_PER_DEG_LON, "M_PER_DEG_LAT": binio._M_PER_DEG_LAT},
    }
    (SCENE / "traffic.json").write_text(json.dumps(out, separators=(",", ":")))
    ch = out["channel"]["lines"] if out["channel"] else []
    print(f"traffic: {len(kinds)} kinds drawn; {len(rail)} rail routes, {len(roads)} road routes, "
          f"{len(out['berths'])} berths, {len(ch)} channel lines "
          f"({(SCENE / 'traffic.json').stat().st_size / 1e6:.1f} MB)")
    return out


def run() -> None:
    export()


def check_table(table: dict, kinds: list[dict], err) -> None:
    """No kind has weight in a year before its `not_before` or from its `until` on, and no class has density in a
    year when none of its kinds may be drawn (DESIGN.md 10.5, 13). Each reach's ship table also draws only kinds that
    may run on that reach, within their years there."""
    by_id = {k["id"]: k for k in kinds}
    y0 = table["year0"]
    tabs = [(cls, None, table.get(cls) or {"kinds": [], "weights": [], "density": []}) for cls in CLASSES]
    tabs += [("ship", t.get("id"), t) for t in table.get("ship_reaches") or []]
    for cls, rid, t in tabs:
        where = f" on reach '{rid}'" if rid else ""
        for kid in t["kinds"]:
            if kid not in by_id:
                err(f"traffic: kind '{kid}' is in the table but is not a verified kind with a source URL")
            elif rid and not on_reach(by_id[kid], rid):
                err(f"traffic: kind '{kid}' is in the table{where}, which is not one of its reaches")
        for i, row in enumerate(t["weights"]):
            year = y0 + i
            for kid, w in zip(t["kinds"], row):
                k = by_id.get(kid)
                if w > 0 and k is not None:
                    a_, e_ = kind_years(k, rid)
                    if not (a_ <= year < e_):
                        err(f"traffic: kind '{kid}' would be drawn{where} in {year}, outside {a_}"
                            f"{'-' + str(e_) if e_ != math.inf else ''}")
            if t["density"][i] > 0 and not any(w > 0 for w in row):
                err(f"traffic: class '{cls}'{where} has traffic in {year} with no kind that may be drawn")


def _has_url(x) -> bool:
    srcs = x.get("sources") or ([x["source"]] if x.get("source") else [])
    return any(str(s.get("url", "")).startswith("http") for s in srcs)


def check_reaches(reaches: list[dict], kinds: list[dict], err) -> None:
    """Reaches name a channel line and a cut point on it with a source; every density step has a source or a named
    heuristic in config; kinds name only known reaches and kinds, and a share has a source (DESIGN.md 10.5)."""
    ids = [r.get("id") for r in reaches]
    if len(set(ids)) != len(ids):
        err("traffic: duplicate reach ids")
    feats = {n: ln for n, ln, _ in _line_feats()}
    for r in reaches:
        rid = r.get("id")
        if feats and r.get("line") not in feats:
            err(f"traffic: reach '{rid}' names channel line '{r.get('line')}', which is not in {config.CHANNEL_FILE}")
            continue
        fr = r.get("from")
        if fr:
            if not _has_url(fr):
                err(f"traffic: reach '{rid}' begins at a point without a source URL")
            if feats:
                x, y = lonlat_to_scene(*fr["point"])
                d = feats[r["line"]].distance(Point(float(x), float(y)))
                if d > config.SHIP_REACH_POINT_MAX_M:
                    err(f"traffic: reach '{rid}' begins {d:.0f} m from its channel line (more than "
                        f"{config.SHIP_REACH_POINT_MAX_M:.0f} m)")
        for st in r.get("density") or []:
            if "factor" in st:
                if not _has_url(st):
                    err(f"traffic: reach '{rid}' has a density step from {st.get('from')} without a source URL")
            elif not hasattr(config, str(st.get("heuristic"))):
                err(f"traffic: reach '{rid}' density step names heuristic '{st.get('heuristic')}', not in config")
    for n in feats:
        if reaches and not any(r.get("line") == n for r in reaches):
            err(f"traffic: channel line '{n}' has no reach, so no ship may run on it")
    kids = {k.get("id") for k in kinds}
    for k in kinds:
        for rr in list(k.get("reaches") or []) + list((k.get("reach_until") or {}).keys()) + list((k.get("share") or {}).keys()):
            if rr not in ids:
                err(f"traffic: kind '{k.get('id')}' names unknown reach '{rr}'")
        for d in k.get("displaces") or []:
            if d not in kids:
                err(f"traffic: kind '{k.get('id')}' displaces unknown kind '{d}'")
        for rr, sh in (k.get("share") or {}).items():
            if not isinstance(sh, dict) or not (0 <= sh.get("value", -1) <= 1) or not isinstance(sh.get("from"), int):
                err(f"traffic: kind '{k.get('id')}' share on '{rr}' needs a value in [0, 1] and an integer from")
            elif not _has_url(sh):
                err(f"traffic: kind '{k.get('id')}' share on '{rr}' has no source URL")
        for rr, y in (k.get("reach_until") or {}).items():
            if not isinstance(y, int) or not _has_url({"sources": k.get("reach_until_sources", {}).get(rr) or []}):
                err(f"traffic: kind '{k.get('id')}' ends on reach '{rr}' without an integer year and a source URL")


def check(err, warn) -> None:
    """content/traffic.yaml and the exported table (pipeline validate)."""
    kinds = load_kinds()
    reaches = load_reaches()
    ids = set()
    for k in kinds:
        kid = k.get("id")
        if kid in ids:
            err(f"traffic: duplicate kind '{kid}'")
        ids.add(kid)
        if k.get("class") not in CLASSES:
            err(f"traffic: kind '{kid}' has class '{k.get('class')}', not one of {CLASSES}")
        nb = k.get("not_before")
        if not isinstance(nb, int) or not (config.YEAR_MIN <= nb <= config.YEAR_MAX):
            err(f"traffic: kind '{kid}' needs an integer not_before between {config.YEAR_MIN} and {config.YEAR_MAX}")
        if k.get("until") is not None and isinstance(nb, int) and k["until"] <= nb:
            err(f"traffic: kind '{kid}' ends before it begins")
        if k.get("status") == "verified" and not any(str(s.get("url", "")).startswith("http") for s in k.get("sources") or []):
            err(f"traffic: kind '{kid}' is verified without a source URL")
        if k.get("status") != "verified":
            warn(f"traffic: kind '{kid}' is {k.get('status')}, not drawn")
        ds = k.get("density_series")
        if ds and not str(ds.get("url", "")).startswith("http"):
            err(f"traffic: kind '{kid}' has a density series without a source URL")
    check_reaches(reaches, kinds, err)
    ok = drawable(kinds)
    table = kind_table(ok)
    table["ship_reaches"] = reach_tables(ok, reaches)
    check_table(table, ok, err)
    f = SCENE / "traffic.json"
    if f.exists():
        exported = json.loads(f.read_text())
        check_table(exported["table"], ok, err)
        if exported.get("road_breaks", 0) > ROUTE_BREAKS_MOST:
            err(f"traffic: car routes stop at {exported['road_breaks']} places where their road goes on (at most {ROUTE_BREAKS_MOST}): "
                "cars would vanish there")
        if exported["table"] != json.loads(json.dumps(table)):
            warn("traffic: data/scene/traffic.json is older than content/traffic.yaml; run `pipeline export`")
