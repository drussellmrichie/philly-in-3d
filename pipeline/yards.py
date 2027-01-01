"""Rail yards: today's yard, siding, crossover, and spur tracks with dates, and the ballast under them (DESIGN.md 7).

OpenHistoricalMap's rail (the `rail` layer) is main lines only, so a yard drew as a bare lot crossed by two or three
lines. The tracks come from OpenStreetMap (`pipeline fetch --only osm_rail_yards`), read from Geofabrik's extracts
(config.OSM_RAIL_EXTRACTS: data/raw/osm/pennsylvania-latest.osm.pbf,
downloaded 2026-09-30, and new-jersey-260929.osm.pbf, 2026-09-29; ODbL), cached in data/raw/osm_rail_yards.parquet
and osm_rail_areas.parquet; their dates from
data/manual/rail_yards.yaml, one entry per yard with its sources. A track is in a yard when
its midpoint lies in the yard's area (OSM railway land, a yard's point with a radius, or a box), padded by
YARD_AREA_PAD_M; the first yard in file order wins. A yard part (`parts`, a box with its own date) dates the tracks
inside it, for a yard that grew.

A track in no dated yard, or in a yard marked needs_check, takes the inheritance rule (DESIGN.md 6, 7; # heuristic):
the year the blocks it borders start to fill, as a street does, and never before the railroad it branches from (the
nearest line of the `rail` layer), with confidence 0. A needs_check yard may give sourced bounds on that year:
`not_before` (the yard cannot be older: its land was bought, its line reached the site) and `in_use_by` (a source
shows the yard there that year).

Outputs in data/scene/: rail_yards.* (tracks, drawn narrower than a main line) and rail_yard_ground.* (the ballast:
illustrative detail, DESIGN.md 2 rule 8), and reports/rail_yards.md. The tracks are kept out of the `rail` layer, so
the terrain step's corridors and the trains (traffic.py) do not see them: a yard is not a through route. A track on a
bridge is laid from bank to bank (pipeline/yard_bridges.py), at a height the terrain step gives it.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import yaml
from shapely.geometry import LineString, Point, box

from . import config, yard_bridges
from .binio import read_layer, write_layer
from .fill import fill_start
from .geom import paths, to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, RAW, REPORTS, SCENE

STATUSES = {"verified", "needs_url", "needs_check"}


def load_yards() -> list[dict]:
    path = MANUAL / "rail_yards.yaml"
    return yaml.safe_load(path.read_text(encoding="utf-8"))["yards"] if path.exists() else []


def yard_areas(yards: list[dict], areas: gpd.GeoDataFrame) -> list:
    """Each yard's area in scene metres (None if it names nothing that exists), padded by YARD_AREA_PAD_M."""
    sc = to_scene_xy(areas.geometry)
    by_ref = dict(zip(areas["ref"], sc.values))
    out = []
    for y in yards:
        parts = []
        for ref in y.get("osm", []) or []:
            g = by_ref.get(ref)
            if g is None:
                continue
            parts.append(g.buffer(float(y.get("radius_m", config.YARD_POINT_RADIUS_M))) if g.geom_type == "Point" else g)
        for b in y.get("bounds", []) or []:
            parts.append(_box_scene(b))
        out.append(shapely.union_all(parts).buffer(config.YARD_AREA_PAD_M) if parts else None)
    return out


def _box_scene(b) -> shapely.Geometry:
    """[lon0, lat0, lon1, lat1] as a box in scene metres."""
    return to_scene_xy(gpd.GeoSeries([box(*b)], crs=config.CRS_OUT)).iloc[0]


def _date(v) -> float:
    from .timemodel import date_to_decimal
    return date_to_decimal(v)


def inherited_start(mid: np.ndarray, bsc: np.ndarray, fb: np.ndarray, rail: tuple[list, np.ndarray, np.ndarray],
                    city: shapely.Geometry) -> np.ndarray:
    """The inheritance rule (# heuristic): the earliest fill start of the blocks within YARD_BLOCK_NEAR_M of the
    track's midpoint (else the nearest block's), and not before the nearest railroad line's start. Beyond today's city
    limits there are no blocks, so a track there takes its line's start alone. All in scene metres: `bsc` the blocks,
    `fb` their fill starts, `rail` the rail layer's lines, starts, and kinds, `city` today's city limits."""
    tree = shapely.STRtree(bsc)
    pts = shapely.points(mid)
    start = np.full(len(mid), float(config.DEFAULT_FIRST_BUILT))
    pi, bi = tree.query(pts, predicate="dwithin", distance=config.YARD_BLOCK_NEAR_M)
    if len(pi):
        s = pd.DataFrame({"p": pi, "fb": fb[bi]}).groupby("p").fb.min()
        start[s.index.values] = s.values
    rest = np.setdiff1d(np.arange(len(mid)), np.unique(pi))
    if len(rest):
        near = tree.nearest(pts[rest])
        start[rest] = fb[near]
    lines, lstart, lkind = rail
    rl = np.array([LineString(r) for r in lines], dtype=object)
    keep = lkind == 1
    rtree = shapely.STRtree(rl[keep])
    near = rtree.nearest(pts)
    floor = lstart[keep][near]
    start = np.where(shapely.contains(city, pts), np.maximum(start, floor), floor)
    return start


def _rail_lines() -> tuple[list, np.ndarray, np.ndarray]:
    _, a = read_layer(SCENE, "rail")
    pos, si = a["positions"].reshape(-1, 2), a["startIndices"]
    lines = [pos[si[i]:si[i + 1]] for i in range(len(si) - 1)]
    ok = np.array([len(r) >= 2 for r in lines])
    return [r for r, k in zip(lines, ok) if k], np.asarray(a["start"])[ok], np.asarray(a["kind"])[ok]


def date_tracks(sc: gpd.GeoSeries, yards: list[dict], areas: list, bsc: np.ndarray, fb: np.ndarray, rail,
                city: shapely.Geometry) -> pd.DataFrame:
    """start, end, conf, and yard index (-1 none) per track (scene metres, as inherited_start)."""
    mid = np.array([[g.interpolate(0.5, normalized=True).x, g.interpolate(0.5, normalized=True).y] for g in sc.values])
    pts = shapely.points(mid)
    yard = np.full(len(sc), -1, dtype="int32")
    for k, a in enumerate(areas):
        if a is None:
            continue
        inside = shapely.contains(a, pts) & (yard < 0)
        yard[inside] = k
    start = inherited_start(mid, bsc, fb, rail, city)
    conf = np.zeros(len(sc), dtype="uint8")
    for k, y in enumerate(yards):
        sel = yard == k
        if not sel.any():
            continue
        if y.get("status") == "needs_check" or y.get("start") is None:
            # no opening date: the rule's, held between the sourced bounds where the file gives them
            if y.get("not_before") is not None:
                start[sel] = np.maximum(start[sel], _date(y["not_before"]))
            if y.get("in_use_by") is not None:
                start[sel] = np.minimum(start[sel], _date(y["in_use_by"]))
            continue
        start[sel] = _date(y["start"])
        conf[sel] = 1
        for p in y.get("parts", []) or []:
            inp = sel & shapely.contains(_box_scene(p["bounds"]), pts)
            start[inp] = _date(p["start"])
    return pd.DataFrame({"start": start, "end": config.FOREVER, "conf": conf, "yard": yard})


def ballast(sc: gpd.GeoSeries, d: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """The ballast under the yards (illustrative; # heuristic): each yard, siding, and crossover track, and each track
    of a listed yard, buffered YARD_BALLAST_HALF_M either side with flat ends, joined per start year (a lone spur,
    often laid in a street, gets none), cut on the parks' grid and triangulated as the parks are. Returns positions,
    startIndices, start, end."""
    all_pos, all_starts, st = [], [0], []
    n = 0
    for s, grp in d[d["ballast"]].groupby("start"):
        g = shapely.union_all(shapely.buffer(sc.values[grp.index.values], config.YARD_BALLAST_HALF_M, cap_style="flat"))
        for poly in getattr(g, "geoms", [g]):
            for piece in _grid(poly, config.PARKS_GRID_M):
                pos, tris = triangulate(np.array([piece], dtype=object))
                if len(tris) == 0:
                    continue
                qpos, qstarts = tris_as_polygons(pos, tris)
                all_pos.append(qpos)
                all_starts.extend((qstarts[1:] + n).tolist())
                n += len(qpos) // 2
                st.append(np.full(len(qstarts) - 1, s, dtype="float32"))
    starts = np.asarray(all_starts, dtype="uint32")
    sa = np.concatenate(st) if st else np.zeros(0, "float32")
    return np.concatenate(all_pos) if all_pos else np.zeros(0, "float32"), starts, sa, np.full(len(sa), config.FOREVER, "float32")


def _grid(g, cell_m):
    from .network import grid_pieces
    return grid_pieces(g, cell_m)


def raw_tracks() -> gpd.GeoDataFrame:
    """Today's yard, siding, crossover, and spur tracks in the scene as OSM has them, with their lines in scene metres
    (`scene`) and whether each is `on_bridge` or `in_tunnel`."""
    t = gpd.read_parquet(RAW / "osm_rail_yards.parquet")
    t = t[t["service"].isin(config.YARD_OSM_SERVICES)]
    t = t[t.geometry.intersects(box(*config.SCENE_BBOX))].reset_index(drop=True)
    t["scene"] = np.asarray(to_scene_xy(t.geometry).values, dtype=object)
    t["on_bridge"], t["in_tunnel"] = (t[c].fillna("no").ne("no") for c in ("bridge", "tunnel"))
    return t


def load_tracks() -> gpd.GeoDataFrame:
    """Today's yard, siding, crossover, and spur tracks in the scene, without those in a tunnel and the bridges no
    other of them meets (pipeline/yard_bridges.py). `on_bridge`: the track is on a bridge."""
    t = raw_tracks()
    keep = yard_bridges.drawn(t["scene"].values, t["on_bridge"].values, t["in_tunnel"].values)
    return t[keep].reset_index(drop=True)


def run() -> None:
    t = load_tracks()
    areas_g = gpd.read_parquet(RAW / "osm_rail_areas.parquet")
    yards = load_yards()
    areas = yard_areas(yards, areas_g)
    sc = to_scene_xy(t.geometry)
    blocks = gpd.read_parquet(SCENE / "blocks.parquet")
    city = to_scene_xy(gpd.read_file(RAW / "city_limits.geojson").geometry).union_all()
    d = date_tracks(sc, yards, areas, to_scene_xy(blocks.geometry).values, fill_start(blocks["first_built"].values),
                    _rail_lines(), city)

    on_bridge = t["on_bridge"].values
    pos, starts, src = paths(yard_bridges.carry(sc.values, on_bridge), simplify_m=0.3)
    write_layer(SCENE, "rail_yards", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (d["start"].values[src].astype("float32"), 1),
        "end": (d["end"].values[src].astype("float32"), 1),
        "conf": (d["conf"].values[src].astype("uint8"), 1),
        "bridge": (on_bridge[src].astype("uint8"), 1),
    }, meta={"source": "OpenStreetMap (c) OpenStreetMap contributors, ODbL (Geofabrik extracts): today's yard, "
                       "siding, crossover, and spur tracks; dated by data/manual/rail_yards.yaml, else by the "
                       "inheritance rule (pipeline/yards.py) with conf 0",
             "width_m": config.YARD_TRACK_WIDTH_M,
             "note": "bridge 1: a track on its bridge, from bank to bank, at the height terrain_profiles gives it (which 3)"})
    d["ballast"] = ((t["service"].values != "spur") | (d["yard"].values >= 0)) & ~on_bridge
    gpos, gstarts, gs, ge = ballast(sc, d)
    write_layer(SCENE, "rail_yard_ground", len(gstarts) - 1, {
        "positions": (gpos, 2), "startIndices": (gstarts, 1), "start": (gs, 1), "end": (ge, 1),
    }, meta={"source": "ballast under the rail_yards tracks, by rule (illustrative, DESIGN.md 2 rule 8)",
             "geometry": f"each track buffered {config.YARD_BALLAST_HALF_M} m either side, triangles as 4-vertex "
                         f"closed polygons cut on a {config.PARKS_GRID_M} m grid"})
    print(f"rail_yards: {len(starts)-1} tracks ({(d['conf'] > 0).sum()} in dated yards, {on_bridge.sum()} on a bridge), "
          f"{len(gstarts)-1} ballast triangles")
    report(t, sc, d, yards)


def report(t: gpd.GeoDataFrame, sc: gpd.GeoSeries, d: pd.DataFrame, yards: list[dict]) -> None:
    km = sc.length.values / 1000
    lines = ["# Rail yards", "",
             "Generated by `uv run pipeline yards` (pipeline/yards.py). Today's yard, siding, crossover, and spur tracks "
             "from OpenStreetMap; dates from `data/manual/rail_yards.yaml`; tracks in no dated yard take the "
             "inheritance rule with confidence 0 (DESIGN.md 7, Rail yards).", "",
             "| yard | status | start | tracks | km | drawn from |", "|---|---|---|---:|---:|---|"]
    for k, y in enumerate(yards):
        sel = d["yard"].values == k
        drawn = "rule (conf 0)" if (y.get("status") == "needs_check" or y.get("start") is None) else "its date"
        if sel.any() and drawn.startswith("rule"):
            drawn += f", {d['start'].values[sel].min():.0f} to {d['start'].values[sel].max():.0f}"
        lines.append(f"| {y['name']} | {y.get('status')} | {y.get('start', '')} | {sel.sum()} | {km[sel].sum():.1f} | {drawn} |")
    none = d["yard"].values < 0
    lines += ["", f"Tracks in no listed yard: {none.sum()} ({km[none].sum():.1f} km), by service: " +
              ", ".join(f"{s} {km[none & (t['service'].values == s)].sum():.1f} km" for s in config.YARD_OSM_SERVICES) + ".",
              "", "Start years of those tracks under the rule (decade: km):", ""]
    dec = (d["start"].values[none] // 10 * 10).astype(int)
    for v in sorted(set(dec)):
        lines.append(f"- {v}s: {km[none][dec == v].sum():.1f}")
    (REPORTS / "rail_yards.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def check_yards(err, warn) -> None:
    """data/manual/rail_yards.yaml against the rule that every date has a source (pipeline validate)."""
    seen = set()
    for y in load_yards():
        yid = y.get("id", "?")
        if yid in seen:
            err(f"rail_yards {yid}: duplicate id")
        seen.add(yid)
        st = y.get("status")
        if st not in STATUSES:
            err(f"rail_yards {yid}: status must be one of {sorted(STATUSES)}")
        if not (y.get("osm") or y.get("bounds")):
            err(f"rail_yards {yid}: needs osm refs or bounds")
        srcs = y.get("sources") or []
        bounds = [y.get(k) for k in ("not_before", "in_use_by")]
        try:
            lo, hi = (_date(b) if b is not None else None for b in bounds)
        except ValueError as ex:
            err(f"rail_yards {yid}: bad bound ({ex})"); lo = hi = None
        if (lo is not None or hi is not None) and not srcs:
            err(f"rail_yards {yid}: not_before and in_use_by need sources")
        if lo is not None and hi is not None and not lo <= hi:
            err(f"rail_yards {yid}: not_before {y['not_before']} after in_use_by {y['in_use_by']}")
        if st == "needs_check":
            if y.get("start") is not None:
                err(f"rail_yards {yid}: needs_check takes the inheritance rule; give no start")
            warn(f"rail_yards {yid}: needs_check (drawn by the inheritance rule with conf 0)")
            continue
        if y.get("start") is not None and ((lo is not None and _date(y["start"]) < lo) or (hi is not None and _date(y["start"]) > hi)):
            err(f"rail_yards {yid}: start outside not_before/in_use_by")
        if y.get("start") is None:
            err(f"rail_yards {yid}: no start")
        else:
            try:
                _date(y["start"])
            except ValueError as ex:
                err(f"rail_yards {yid}: bad start ({ex})")
        if not srcs:
            err(f"rail_yards {yid}: no sources")
        if st == "verified" and not any(s.get("url") for s in srcs):
            err(f"rail_yards {yid}: status verified but no source has a url")
        if st == "needs_url":
            warn(f"rail_yards {yid}: needs a primary-source URL")
        for p in y.get("parts", []) or []:
            if "bounds" not in p or "start" not in p:
                err(f"rail_yards {yid}: a part needs bounds and start")


if __name__ == "__main__":
    run()
