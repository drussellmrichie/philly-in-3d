"""Running track that OpenHistoricalMap, the rail layer's source, does not have: taken from OpenStreetMap by rule.

OHM's rail is one path per track where it was drawn, but whole lines of today's railroad are missing from it. Its track
and OSM's lie within a few metres of each other or not at all, so a stretch
of OSM running track farther than RAIL_GAP["missing_m"] from every line of the scene is a gap. The rule adds that
stretch, carried on at each end, through OSM's next ways too, until it lies beside the scene's own track (within
RAIL_GAP["join_m"] to its side, not short of its end). Hand-made pieces
(data/manual/rail_dates.yaml) count as the scene's own.

The added track is today's, so it starts at the extract's year less the fade (config.OSM_FEATURES_FROM) with confidence
0, stands as OSM's structures say (`elev` 0: the terrain step puts it on its bridges and in its cuts), and long tunnels
are left out, as subways are. Yard, siding, and spur track is pipeline/yards.py's.

The tracks are data/manual/rail_running.geojson, written by tools/make_rail_running.py. `missing` is also the check
(pipeline/rail_checks.py `gap`): how much of today's running track the scene does not draw."""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import shapely
import shapely.ops

from . import config
from .geom import to_scene_xy
from .paths import MANUAL

PATH = MANUAL / "rail_running.geojson"


def running_track() -> gpd.GeoDataFrame:
    """OSM's running track in the scene (id, kind, tunnel_m: the length of the tunnel it is part of), lon/lat."""
    return gpd.read_file(PATH)


def lines_of(g) -> list:
    return [p for p in shapely.get_parts(shapely.line_merge(g)) if p.length > 0] if g is not None and not g.is_empty else []


def beside(u) -> object:
    """The ground to the side of the scene's lines `u`, within the join: square ends, so nothing past a line's end."""
    return shapely.buffer(u, config.RAIL_GAP["join_m"], cap_style="flat")


def gaps(track: np.ndarray, scene: np.ndarray) -> list[tuple[int, object]]:
    """(index of the track, stretch) for every stretch of `track` that `scene`'s lines lack; both in scene metres."""
    c = config.RAIL_GAP
    if len(scene) == 0:
        return [(i, t) for i, t in enumerate(track)]
    tree, out = shapely.STRtree(scene), []
    for i, t in enumerate(track):
        near = [scene[j] for j in tree.query(t.buffer(c["missing_m"]))]
        if not near:
            out.append((i, t)); continue
        u = shapely.union_all(near)
        far = t.difference(u.buffer(c["missing_m"]))
        if far.length == 0:
            continue
        for p in lines_of(t.difference(beside(u))):
            f = p.intersection(far)
            if f.length > 0:
                # no farther toward a scene line that only runs beside it than the carry
                q = [p.project(shapely.Point(xy)) for xy in shapely.get_coordinates(f)]
                out.append((i, shapely.ops.substring(p, max(0.0, min(q) - c["carry_m"]), min(p.length, max(q) + c["carry_m"]))))
    return out


def joins(track: np.ndarray, scene: np.ndarray, got: list[tuple[int, object]]) -> list[tuple[int, object]]:
    """The track that carries the stretches `got` on to the scene's lines: pieces of `track` not beside a scene line,
    each running on from the end of a stretch or of another such piece (OSM cuts a line into ways anywhere, so the way
    that reaches the scene's line may itself never be far from it)."""
    c, tree = config.RAIL_GAP, shapely.STRtree(scene)
    done, ends, out = {}, [], []
    for i, p in got:
        done.setdefault(i, []).append(p)
        ends += [shapely.Point(p.coords[0]), shapely.Point(p.coords[-1])]
    left = []
    for i, t in enumerate(track):
        near = scene[tree.query(t, predicate="dwithin", distance=c["missing_m"])]
        rest = t.difference(beside(shapely.union_all(near))) if len(near) else t
        for q in done.get(i, []):
            rest = rest.difference(q.buffer(0.5))
        left += [(i, p) for p in lines_of(rest) if p.length > 1.0]
    while ends and left:
        at, ends, keep = shapely.union_all(ends).buffer(1.0), [], []
        for i, p in left:
            a, b = shapely.Point(p.coords[0]), shapely.Point(p.coords[-1])
            if not (at.intersects(a) or at.intersects(b)):
                keep.append((i, p)); continue
            q = p if p.length <= c["carry_m"] else shapely.ops.substring(p, *((0, c["carry_m"]) if at.intersects(a) else (p.length - c["carry_m"], p.length)))
            out.append((i, q))
            ends += [a, b] if q is p else []
        left = keep
    return out


def fill(have: gpd.GeoSeries) -> gpd.GeoDataFrame:
    """The gaps' track as rows of the rail layer (network.export_rail), given the lines the layer has today."""
    cols = ["type", "start", "end", "conf", "elev", "deck", "geometry"]
    if not PATH.exists():
        return gpd.GeoDataFrame(columns=cols, geometry="geometry", crs=config.CRS_OUT)
    g = running_track()
    g = g[g["tunnel_m"] < config.RAIL_GAP["tunnel_m"]].reset_index(drop=True)
    from .binio import scene_to_lonlat
    track, scene = to_scene_xy(g.geometry).values, to_scene_xy(have).values
    got = [(i, p) for i, p in gaps(track, scene) if p.length >= config.RAIL_GAP["min_m"]]
    got += joins(track, scene, got)
    rows = [{"type": "rail" if g["kind"][i] == 1 else "light_rail", "start": config.OSM_FEATURES_FROM, "end": config.FOREVER,
             "conf": 0, "elev": 0, "deck": 0.0,
             "geometry": shapely.transform(p, lambda q: np.column_stack(scene_to_lonlat(q[:, 0], q[:, 1])))} for i, p in got]
    print(f"rail: {len(rows)} stretches of running track, {sum(p.length for _, p in got) / 1000:.0f} km, that OpenHistoricalMap lacks (rail_gaps.py)")
    return gpd.GeoDataFrame(rows, columns=cols, geometry="geometry", crs=config.CRS_OUT)


def settle(res: list[dict], added: set[int], crossed, clear_m: float) -> dict:
    """The added track's heights on its bridges and beside them (terrain.profiles), in place in `res`. Each piece got its
    heights alone, so three things are put right:

    - a bridge with the piece's own ground at both ends lies straight between its two banks, as a railroad's does, or as
      high as clears what it crosses (`crossed(r, a, b)`: the highest road or track under samples a to b of the piece,
      -inf for none), never higher than it was;
    - from a bridge the track comes down no steeper than RAIL_GAP["grade"], on through the pieces its ends meet (a link
      of a few metres between two bridges);
    - an end that runs out on a slope is held to that grade;
    - the part of a height that is the ground's (`zc`, which the scene exaggerates; the rest is built and is not) falls
      away from a bank no steeper than that either, on through the pieces the ends meet: where it dropped to the ground
      below in one step, a level track would be drawn with a dip.

    Only the bridge step lowers a height; nothing goes under the ground. Returns the counts."""
    c, g = config.RAIL_GAP, config.RAIL_GAP["grade"]
    rows = [r for r in res if r["which"] == 1 and r["i"] in added and len(r["ss"]) >= 2]
    n = {"spans": 0, "eased": 0}
    for r in rows:
        up, k, z = (np.asarray(r["c"]) == 1) & ~r["tunnel"], 0, r["z"]
        while k < len(up):
            if not up[k]:
                k += 1; continue
            e = k
            while e + 1 < len(up) and up[e + 1]:
                e += 1
            if k > 0 and e + 1 < len(up) and not r["tunnel"][k - 1] and not r["tunnel"][e + 1]:
                sl, a, b = slice(k, e + 1), k - 1, e + 1
                low = np.maximum(np.interp(r["ss"][sl], r["ss"][[a, b]], r["h"][[a, b]]), r["h"][sl])
                low = np.maximum(low, crossed(r, k, e) + clear_m)
                new = np.minimum(z[sl], low)
                n["spans"] += bool((new < z[sl] - 0.05).any())
                z[sl] = new
            k = e + 1
    was = [r["z"].copy() for r in rows]

    def down(r, at: float, z0: float) -> bool:
        """Hold the piece to the grade down from height z0 at `at` along it; whether that raised it."""
        want = z0 - g * np.abs(r["ss"] - at)
        hit = ~r["tunnel"] & (want > r["z"] + 0.01)
        r["z"][hit] = want[hit]
        return bool(hit.any())

    for r in rows:
        s = r["ss"]
        for v in np.flatnonzero((np.asarray(r["c"]) == 1) & ~r["tunnel"] & (r["z"] > r["h"] + 0.05)):
            down(r, s[v], r["z"][v])
        for end in (0, len(s) - 1):
            far = np.abs(s - s[end]) > c["end_m"]
            if not far.any():
                continue
            v = np.flatnonzero(far)[0 if end == 0 else -1]
            tail = ~far & ~r["tunnel"]
            r["z"][tail] = np.maximum(r["z"][tail], (r["z"][v] - g * np.abs(s - s[v]))[tail])
    ends = [(k, v) for k, r in enumerate(rows) for v in (0, len(r["ss"]) - 1)]
    if ends:
        pts = shapely.points([(rows[k]["xs"][v], rows[k]["ys"][v]) for k, v in ends])
        pairs = np.unique(shapely.STRtree(pts).query(pts, predicate="dwithin", distance=1.0).T, axis=0)
        for _ in range(20):
            moved = False
            for p, q in pairs:
                (i, v), (j, w) = ends[p], ends[q]
                if i != j and rows[i]["z"][v] > rows[j]["z"][w] + 0.05 and not rows[i]["tunnel"][v]:
                    moved |= down(rows[j], rows[j]["ss"][w], rows[i]["z"][v])
            if not moved:
                break
    ease_base(rows)
    n["eased"] = sum(bool((r["z"] > z + 0.05).any()) for r, z in zip(rows, was))
    return n


def ease_base(rows: list[dict]) -> None:
    """The ground's part of the lines' heights (`zc`: the scene exaggerates it, and not the rest) held to
    RAIL_GAP["grade"] down from its own highest places, in place and never over the line: along each line, and across to
    a line beside it at the same height (RAIL_GAP["beside_m"], ["level_m"]), so that two that merge or run as a pair are
    drawn on one level. Where it fell from a bank to the ground below in one step, a level deck would be drawn with a
    step. Roads go with roads and track with track. A tunnel's heights are left as they are."""
    import heapq
    from scipy.spatial import cKDTree
    c = config.RAIL_GAP
    rows = [r for r in rows if len(r["ss"]) >= 2]
    if not rows:
        return
    n = np.array([len(r["ss"]) for r in rows])
    first = np.r_[0, np.cumsum(n)]
    cat = lambda k: np.concatenate([np.asarray(r[k]) for r in rows])   # noqa: E731
    X, Y, Z, s, shut = cat("xs"), cat("ys"), cat("z"), cat("ss"), cat("tunnel").astype(bool)
    line, kind = np.repeat(np.arange(len(rows)), n), np.repeat([r["which"] for r in rows], n)
    zc = np.where(shut, cat("zc"), np.minimum(cat("zc"), Z))
    near = cKDTree(np.c_[X, Y]).query_pairs(c["beside_m"], output_type="ndarray")
    i, j = near.T if len(near) else np.empty((2, 0), int)
    ok = (line[i] != line[j]) & (kind[i] == kind[j]) & (np.abs(Z[i] - Z[j]) < c["level_m"]) & ~shut[i] & ~shut[j]
    beside: dict[int, list] = {}
    for a, b, d in zip(i[ok].tolist(), j[ok].tolist(), np.hypot(X[i[ok]] - X[j[ok]], Y[i[ok]] - Y[j[ok]]).tolist()):
        beside.setdefault(a, []).append((b, d)); beside.setdefault(b, []).append((a, d))
    ends = set(first.tolist())
    base, top, dist, closed = zc.tolist(), Z.tolist(), s.tolist(), shut.tolist()
    heap = [(-v, k) for k, v in enumerate(base) if not closed[k]]
    heapq.heapify(heap)
    while heap:                                       # from the highest down, each place holds up the ones next to it
        v, k = heapq.heappop(heap)
        if -v < base[k] - 1e-9:
            continue
        to = beside.get(k, [])
        if k not in ends:
            to = [*to, (k - 1, dist[k] - dist[k - 1])]
        if k + 1 not in ends:
            to = [*to, (k + 1, dist[k + 1] - dist[k])]
        for q, d in to:
            want = min(base[k] - c["grade"] * d, top[q])
            if not closed[q] and want > base[q] + 0.01:
                base[q] = want
                heapq.heappush(heap, (-want, q))
    zc = np.array(base)
    for k, r in enumerate(rows):
        r["zc"] = zc[first[k]:first[k + 1]]


def missing(lines: np.ndarray) -> list[tuple[float, float, float, float]]:
    """Where the scene still lacks running track: (x, y, metres, metres to the nearest scene line), one per place
    (gaps nearer than RAIL_GAP["missing_m"] together are one)."""
    g = running_track()
    g = g[g["tunnel_m"] < config.RAIL_GAP["tunnel_m"]]
    got = [p for _, p in gaps(to_scene_xy(g.geometry).values, lines)]
    if not got:
        return []
    got = np.array(got, object)
    zones = shapely.get_parts(shapely.union_all(shapely.buffer(got, config.RAIL_GAP["missing_m"] / 2)))
    tree, out = shapely.STRtree(got), []
    for z in zones:
        own = got[tree.query(z, predicate="intersects")]
        n = float(shapely.length(own).sum())
        if n >= config.RAIL_GAP["min_m"]:
            mid = max(own, key=lambda p: p.length).interpolate(0.5, normalized=True)
            out.append((mid.x, mid.y, n, float(shapely.distance(mid, lines).min()) if len(lines) else np.inf))
    return out
