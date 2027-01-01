"""`pipeline indego`: today's Indego bike share stations, for the app to draw near the camera (app/src/scene/indego.ts).

    uv run pipeline indego     # after `streets`, `markings`, `park-paths`, and `treetops`; data/scene/indego.json, indego_stations.parquet; reports/indego.md

Data: where each station is and how many docks it has (Indego's station feed), whether it has a kiosk (the GBFS feed's
station type), the day it opened (Indego's station table), and, for most, where its row stands: data/manual/indego_rows.csv,
read station by station off the City's 2025 aerial photographs. Rule: the place of a row the photograph does not show, the
plate's size, and, where it cannot be made out, the kiosk's place in the row. Which docks hold a bike is the app's, by hash.
The drawing is illustrative detail (DESIGN.md 2 rule 8) and goes with that switch, as park furniture does.

Read from the photograph (`seen` yes or likely; config.INDEGO, `read_rows`). A line of the file is one straight piece of a
station's docks: its two ends, in metres east and north of the feed's point at the time, the side the bikes stick out on,
and what it stands on. A station whose docks are split by a tree or a gap has more than one, and its docks are shared among
them by length. The plate lies along that line, moved across it by the least distance (`fit_m` at most) that sets it in the
drawn street's parking lane, or clear of the drawn buildings and, on a walk, the roadway: the photograph and the drawn street differ by a
metre or so. Where a drawn tree's trunk would stand in the plate, it moves up to `trunk_slide_m` more, and failing that the docks
at the trunk are left out (`skip`). A row that would then stand in open roadway, `adrift_m` or more from a drawn curb, is on ground newer than the
City's curb file, such as a corner plaza: it goes to the nearest curb by the rule below (`back`).

The rule, for the stations not `seen` (they opened after the photograph, or stand in deep shade or under a structure); they
are marked `inferred`:

1. Side. A point `street_depth_m` inside the City's roadway polygon is a station in the parking lane, where the drawn
   street has one there; one nearer the curb, or farther in than the lane is wide, is on the walk, as is a point up to
   `curbside_m` from a curb; the rest are in a plaza or a park.
2. Row. Docks side by side at `pitch_m`, bikes square to the row, parallel to the nearest curb as drawn (`streets_xsec`
   lines, so the row fits the street on screen and not only the City's curb).
3. Place. In the parking lane the plate lies just off the curb, or outside a separated bike lane that runs at the curb.
   On the walk it keeps the point's own distance from the curb, but no nearer than `walk_curb_m`. It then slides along
   the curb, by the least distance, until it is clear of buildings, painted crosswalks, tree trunks, and other stations. Where
   the row does not fit, two rows back to back are tried. Of the ways it could stand (as its point says, on the other side
   of the curb, or free of it) the one that moves it least is taken, `other_kind_m` counted against a change of side.
4. Plaza and park stations stay at the point, turned along a park walk within `path_m`, else a wall within `wall_m`,
   else the nearest curb within 60 m, else the nearest wall, and move by the least distance that clears buildings,
   tree trunks, roadways, and, where it can, the walk. A station with no clear place is left out and listed.

Years. From the day it opened, or `fetched_year` less the scene's fade-in where that is earlier or no day is given, so today's stations are whole in 2026. None has an end.
"""
from __future__ import annotations

import json
import math
from collections import Counter

import numpy as np
import pandas as pd
import shapely
from shapely import affinity

from . import config
from .binio import lonlat_to_scene
from .paths import MANUAL, RAW, REPORTS, SCENE

IN = next((p for p in (SCENE, RAW.parent / "scene") if (p / "streets_xsec.parquet").exists()), SCENE)

C = config.INDEGO
FOLDER = RAW / "indego"
OUT = SCENE / "indego_stations.parquet"
ROADWAY = 1000                      # curbs_all fcode: street pavement
FAR = 60.0


def stations() -> tuple[pd.DataFrame, dict]:
    """The feed's stations, with their kiosk (GBFS) and opening day (the table), and how the three lists differ."""
    feed = json.loads((FOLDER / "stations.geojson").read_text(encoding="utf-8"))["features"]
    gbfs = {int(s["station_id"].rsplit("_", 1)[1]): s
            for s in json.loads((FOLDER / "station_information.json").read_text(encoding="utf-8"))["data"]["stations"]}
    t = pd.read_csv(FOLDER / "stations.csv", encoding="utf-8-sig").dropna(subset=["Station_ID"])
    t = t.assign(id=t.Station_ID.astype(int), live=pd.to_datetime(t["Day of Go_live_date"], format="%m/%d/%Y")).set_index("id")
    d = pd.DataFrame([{"id": int(f["properties"]["id"]), "name": f["properties"]["name"].strip(),
                       "lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1],
                       "docks": int(f["properties"]["totalDocks"]),
                       "bikes": len(f["properties"]["bikes"])} for f in feed]).sort_values("id").reset_index(drop=True)
    d["kiosk"] = [gbfs.get(i, {}).get("_bcycle_station_type") == "Kiosk and Station" for i in d.id]
    live = t.live.reindex(d.id)
    d["live"] = (live.dt.year + (live.dt.dayofyear - 1) / 365.25).to_numpy()
    d["x"], d["y"] = lonlat_to_scene(d.lon.values, d.lat.values)
    have = set(d.id)
    active = t[t.Status == "Active"]
    diff = {"in the feed and not in GBFS": [(i, n) for i, n in zip(d.id, d.name) if i not in gbfs],
            "in GBFS and not in the feed": [(i, s["name"]) for i, s in gbfs.items() if i not in have],
            "in the feed and not in the table (no opening day)": [(i, n) for i, n in zip(d.id, d.name) if i not in t.index],
            "active in the table and not in the feed": [(int(i), n) for i, n in active.Station_Name.items() if i not in have],
            "in the feed and inactive in the table": [(i, n) for i, n in zip(d.id, d.name) if i in t.index and t.Status[i] != "Active"]}
    return d, diff


def roadway_depth(x: np.ndarray, y: np.ndarray, roads: np.ndarray) -> np.ndarray:
    """How far each point lies inside the City's roadway polygons (m), negative outside them."""
    p = shapely.points(x, y)
    tree = shapely.STRtree(roads)
    inside = np.zeros(len(p), bool)
    inside[tree.query(p, predicate="within")[0]] = True
    edge = shapely.boundary(roads)
    i, dist = shapely.STRtree(edge).query_nearest(p, return_distance=True, all_matches=False)
    d = np.full(len(p), np.inf)
    d[i[0]] = dist
    return np.where(inside, d, -d)


class Ground:
    """What a station may not stand on, near one point: buildings, painted crosswalks, roadways, tree trunks, and stations placed."""

    def __init__(self, buildings=(), crosswalks=(), roads=(), paths=(), trunks=()):
        self.kinds = {k: (shapely.STRtree(np.asarray(v, dtype=object)), np.asarray(v, dtype=object))
                      for k, v in (("building", buildings), ("crosswalk", crosswalks), ("road", roads), ("path", paths), ("trunk", trunks))}
        self.placed: list = []

    def in_road(self, plate) -> float:
        """The share of a plate that lies on the City's roadway."""
        tree, g = self.kinds["road"]
        return sum(g[h].intersection(plate).area for h in tree.query(plate)) / plate.area

    def trunk_in(self, plate) -> bool:
        """Whether a drawn tree's trunk stands in a plate, or within `trunk_m` of it."""
        return len(self.kinds["trunk"][0].query(plate, predicate="dwithin", distance=C["trunk_m"])) > 0

    def clear(self, plate, road: bool, path: bool = False, crosswalk: bool = True, trunk: bool = True) -> bool:
        """`road`, `path`: whether roadways (off for a station in the parking lane) and park walks are kept clear too;
        `crosswalk`: off for a row that was read, which the photograph shows is in none; `trunk`: whether tree trunks are."""
        if trunk and self.trunk_in(plate):
            return False
        for k, gap in (("building", C["wall_clear_m"]), *((("crosswalk", config.MARKINGS_HEURISTIC["crosswalk_m"] / 2 + C["crosswalk_clear_m"]),) if crosswalk else ()),
                       *((("road", 0.0),) if road else ()), *((("path", C["path_clear_m"]),) if path else ())):
            tree, g = self.kinds[k]
            for h in tree.query(plate.buffer(gap)):
                if k == "road":
                    # the City's roadway may reach past the street as drawn: a sliver is not a station in the road
                    if g[h].intersection(plate).area > 0.15 * plate.area:
                        return False
                elif g[h].distance(plate) < gap:
                    return False
        return all(q.distance(plate) > 0.5 for q in self.placed)


def size(docks: int, rows: int, kiosk: bool) -> tuple[float, float]:
    return math.ceil(docks / rows) * C["pitch_m"] + (C["kiosk_m"] if kiosk else 0.0), rows * C["depth_m"]


def plate_at(x: float, y: float, heading: float, length: float, depth: float) -> shapely.Polygon:
    return affinity.translate(affinity.rotate(shapely.box(-length / 2, -depth / 2, length / 2, depth / 2), heading, origin=(0, 0),
                                              use_radians=True), x, y)


def on_curb(p, line, side: int, off: float, length: float, depth: float, ground: Ground, street: bool):
    """The nearest clear place for a row along a curb line, its middle `off` m to the walk's side of it (negative: into
    the street): (moved, x, y, heading), or None. The heading runs along the row with the street at its right."""
    s0 = line.project(p)
    lo, hi = length / 2, line.length - length / 2
    if lo > hi:
        return None
    base = min(max(s0, lo), hi)
    for k in range(int(C["slide_m"] / 0.5) + 1):
        for s in ({base} if k == 0 else {base - k * 0.5, base + k * 0.5}):
            if not lo <= s <= hi or abs(s - s0) > C["slide_m"]:
                continue
            a, b = line.interpolate(s - length / 2), line.interpolate(s + length / 2)
            tx, ty = b.x - a.x, b.y - a.y
            n = math.hypot(tx, ty)
            if n < 0.9 * length:                     # a bend
                continue
            tx, ty = tx / n, ty / n
            # the walk is at the left of a left curb's line (side +1), at the right of a right curb's
            x = (a.x + b.x) / 2 - ty * off * side
            y = (a.y + b.y) / 2 + tx * off * side
            hd = math.atan2(ty * side, tx * side)    # the walk at the row's left
            if ground.clear(plate_at(x, y, hd, length, depth), road=not street):
                return math.hypot(x - p.x, y - p.y), x, y, hd
    return None


def in_open(p, heading: float, length: float, depth: float, ground: Ground):
    """The nearest clear place round a point, the row at a fixed heading; off the walks if there is one within 5 m."""
    for path, most in ((True, 5.0), (False, 15.0)):
        for r in np.arange(0.0, most + 0.01, 0.75):
            for a in np.arange(0, 2 * np.pi, 2 * np.pi / max(1, round(2 * np.pi * r / 1.5))):
                x, y = p.x + r * math.cos(a), p.y + r * math.sin(a)
                if ground.clear(plate_at(x, y, heading, length, depth), road=True, path=path):
                    return r, x, y, heading
    return None


def direction(p, line) -> float:
    """The heading of a line at its nearest place to a point."""
    s = line.project(p)
    a, b = line.interpolate(max(s - 1, 0)), line.interpolate(min(s + 1, line.length))
    return math.atan2(b.y - a.y, b.x - a.x)


SIDES = {"E": 0, "NE": 45, "N": 90, "NW": 135, "W": 180, "SW": 225, "S": 270, "SE": 315}


def read_rows(path=None) -> dict[int, list[dict]]:
    """The rows read off the 2025 photograph, by station: each piece's ends in scene metres, its `rows` (2 where bikes stand
    on both sides), the bikes' side, what it stands on, the kiosk's distance from the first end (NaN: not made out)."""
    from pyproj import Transformer
    t = pd.read_csv(path or MANUAL / "indego_rows.csv", dtype={"bikes": str, "place": str})
    t = t[t.seen.isin(["yes", "likely"])].reset_index(drop=True)
    grid = Transformer.from_crs(4326, 2272, always_xy=True)       # the crops are in the City's grid, turned 1.7 degrees from north
    x, y = grid.transform(t.lon.values, t.lat.values)
    ends = []
    for k in ("1", "2"):
        lon, lat = grid.transform(x + t["east" + k].values / config.FT_TO_M, y + t["north" + k].values / config.FT_TO_M, direction="INVERSE")
        ends.append(np.column_stack(lonlat_to_scene(np.asarray(lon), np.asarray(lat))))
    out: dict[int, list[dict]] = {}
    for i, r in enumerate(t.itertuples()):
        out.setdefault(int(r.id), []).append({"a": ends[0][i], "b": ends[1][i], "bikes": r.bikes, "rows": 2 if r.bikes == "both" else 1,
                                              "place": r.place, "kiosk_m": r.kiosk_m, "seen": r.seen})
    return out


def share(docks: int, lengths: list[float]) -> list[int]:
    """A station's docks among its pieces, by length, each at least one."""
    want = np.array(lengths) / sum(lengths) * docks
    n = np.maximum(np.floor(want).astype(int), 1)
    for i in np.argsort(n - want, kind="stable")[:max(docks - n.sum(), 0)]:
        n[i] += 1
    return n.tolist()


def fit(e: dict, docks: int, kiosk: bool, xs: pd.DataFrame, lines: np.ndarray, tree, ground: Ground) -> dict:
    """One piece as drawn: the plate along the line that was read, moved across it as little as the drawn street asks."""
    a, b = e["a"], e["b"]
    hd = math.atan2(b[1] - a[1], b[0] - a[0])
    turned = e["bikes"] != "both" and math.cos(hd + math.pi / 2 - math.radians(SIDES[e["bikes"]])) < 0
    if turned:                                                   # the riders' side at the row's left
        hd += math.pi
    run = float(np.hypot(*(b - a)))
    # far more docks than the row that was read holds: the station has grown since, and stands two rows deep on its place
    rows = 2 if e["rows"] == 1 and e["place"] != "street" and size(docks, 1, kiosk)[0] > C["grown"] * run else e["rows"]
    L, D = size(docks, rows, kiosk)
    nx, ny = -math.sin(hd), math.cos(hd)
    m = (a + b) / 2 + (0 if e["rows"] == 2 else C["line_to_middle_m"] + (rows - 1) * C["depth_m"] / 2) * np.array([nx, ny])
    mid = shapely.Point(m)
    near = sorted((lines[h].distance(mid), int(h)) for h in tree.query(mid.buffer(8.0)))
    steps = sorted(np.arange(-C["fit_m"], C["fit_m"] + 0.01, 0.1), key=abs)
    turn, move, ok = 0.0, 0.0, False
    curb = next((h for dist, h in near if dist < 6.0 and abs(math.sin(direction(mid, lines[h]) - hd)) < math.sin(math.radians(10))), None)
    if curb is not None and e["place"] != "open":                 # beside a curb: square to it as drawn
        c = direction(mid, lines[curb])
        turn = (c - hd + math.pi / 2) % math.pi - math.pi / 2
    if e["place"] == "street" and curb is not None:
        q = xs.iloc[curb]
        s = lines[curb].project(mid)
        f = lines[curb].interpolate(s)
        inward = -float(q.side) * np.array([-math.sin(c), math.cos(c)])        # from the curb into the street
        sep = q.get("bike", "") == "separated" and not bool(q.get("bike_centre", False))
        for lane in (0.0, *((float(q.get("bike_m", LANE_OUT)),) if sep else ())):
            t = np.array([f.x, f.y]) + inward * (C["street_curb_m"] + D / 2 + lane)
            k = float((t - m) @ [nx, ny])
            if abs(k) <= C["fit_m"] and (not ok or abs(k) < abs(move)):
                move, ok = k, True
    else:
        for k in steps:
            plate = plate_at(m[0] + k * nx, m[1] + k * ny, hd + turn, L, D)
            if ground.clear(plate, road=e["place"] == "walk", crosswalk=False, trunk=False) and not (e["place"] == "walk" and curb is not None and lines[curb].intersects(plate)):
                move, ok = k, True
                break
    x, y = m[0] + move * nx, m[1] + move * ny
    slid = 0.0
    if ok and ground.trunk_in(plate_at(x, y, hd + turn, L, D)):
        # the nearest place clear of the trunk: along the row, and across it too unless the row stands in the parking lane
        ux, uy = math.cos(hd + turn), math.sin(hd + turn)
        reach = np.arange(-C["trunk_slide_m"], C["trunk_slide_m"] + 0.01, 0.1)
        for far, u, v in sorted((math.hypot(u, v), u, v) for u in reach for v in (reach if e["place"] != "street" else (0.0,))):
            if far > C["trunk_slide_m"]:
                break
            q = (x + u * ux - v * uy, y + u * uy + v * ux)
            plate = plate_at(*q, hd + turn, L, D)
            if ground.clear(plate, road=e["place"] == "walk", crosswalk=False) and not (e["place"] == "walk" and curb is not None and lines[curb].intersects(plate)):
                (x, y), slid = q, far
                break
    before = -1
    if kiosk:
        at = C["kiosk_at"] * run if np.isnan(e["kiosk_m"]) else e["kiosk_m"]
        per = math.ceil(docks / rows)
        before = min(max(round((1 - at / run if turned else at / run) * per), 0), per)
    before, skip = past_trunks(x, y, hd + turn, docks, rows, before, ground)
    return {"slid": slid, "skip": skip, "px": x, "py": y, "heading": hd + turn, "rows": rows, "length": L, "part_docks": docks, "kiosk_before": before, "fit": abs(move), "fits": ok,
            "read_length": run, "footprint": plate_at(x, y, hd + turn, L, D)}


def dock_plates(x: float, y: float, heading: float, docks: int, rows: int, before: int) -> tuple[list, shapely.Polygon | None]:
    """Each dock's own length of plate, and the kiosk's, in the order the app sets them (`pieces` in app/src/scene/indego.ts)."""
    per, k, p, dm = math.ceil(docks / rows), C["kiosk_m"] if before >= 0 else 0.0, C["pitch_m"], C["depth_m"]
    L, c, s = per * p + k, math.cos(heading), math.sin(heading)

    def at(u, v, long, deep):
        return plate_at(x + u * c - v * s, y + u * s + v * c, heading, long, deep)
    out = []
    for i in range(docks):
        j = i % per
        out.append(at(-L / 2 + (k if j >= before else 0.0) + (j + 0.5) * p, 0.0 if rows == 1 else (-dm / 2 if i >= per else dm / 2), p, dm))
    return out, at(-L / 2 + before * p + k / 2, 0.0, k, rows * dm) if before >= 0 else None


def past_trunks(x: float, y: float, heading: float, docks: int, rows: int, before: int, ground: Ground) -> tuple[int, list[int]]:
    """Where a trunk still stands in a row: the kiosk's place, moved off it, and the docks left out for it."""
    if before >= 0:
        per = math.ceil(docks / rows)
        before = next((b for b in sorted(range(per + 1), key=lambda b: abs(b - before))
                       if not ground.trunk_in(dock_plates(x, y, heading, docks, rows, b)[1])), before)
    return before, [i for i, q in enumerate(dock_plates(x, y, heading, docks, rows, before)[0]) if ground.trunk_in(q)]


def place(d: pd.DataFrame, xs: pd.DataFrame, depth: np.ndarray, ground: Ground, seen: dict[int, list[dict]] | None = None) -> pd.DataFrame:
    """Every station's place, a line for each of its pieces: as read (`read_rows`), else by the rule above. `xs`: the drawn
    curbs (`streets_xsec` rows with a `line`); `depth`: `roadway_depth` of each point; `seen`: `read_rows`."""
    seen = seen or {}
    lines = np.array([shapely.LineString(np.asarray(v, float).reshape(-1, 2)) for v in xs.line], dtype=object)
    tree = shapely.STRtree(lines)
    walls = ground.kinds["building"]
    out = []
    for i, r in sorted(enumerate(d.itertuples()), key=lambda e: (e[1].id not in seen, e[1].id)):
        p = shapely.Point(r.x, r.y)
        parts_done, seen_as = False, "inferred"
        if r.id in seen:
            parts = seen[r.id]
            on = [math.dist(e["a"], e["b"]) for e in parts]
            k = next((j for j, e in enumerate(parts) if not np.isnan(e["kiosk_m"])), 0)        # the piece the kiosk stands in
            got = [fit(e, n, r.kiosk and j == k, xs, lines, tree, ground) for j, (e, n) in enumerate(zip(parts, share(r.docks, on)))]
            away = [g for g in got if ground.in_road(g["footprint"]) > 0.5 and adrift(g["footprint"], xs, lines, tree)]
            if parts[0]["place"] != "street" and away:
                # the ground it stands on is drawn as open roadway (a plaza newer than the City's curb file): the nearest curb
                p, seen_as = shapely.Point(np.mean([(e["a"] + e["b"]) / 2 for e in parts], axis=0)), parts[0]["seen"]
            else:
                parts_done = True
        if parts_done:
            ground.placed += [g["footprint"] for g in got]
            for j, (e, g) in enumerate(zip(parts, got)):
                out.append({"id": r.id, "part": j, "kind": e["place"], "want": e["place"], "seen": e["seen"], "moved": math.hypot(g["px"] - r.x, g["py"] - r.y),
                            **g, "footprint": shapely.to_wkb(g["footprint"])})
            continue
        near = sorted((lines[h].distance(p), int(h)) for h in tree.query(p.buffer(FAR)) if lines[h].distance(p) < FAR)
        # its own curb, and a corner's other one: not the far side of the street
        curbs = [h for dist, h in near if dist <= C["curbside_m"] + 3.0 and dist <= near[0][0] + 3.0][:4]
        want = "walk" if seen_as != "inferred" else "street" if C["street_depth_m"][0] <= depth[i] <= C["street_depth_m"][1] else "walk" if depth[i] >= -C["curbside_m"] else "open"
        # every way the rule allows, each at the metres it moves the row, a change of kind counted as more metres
        tries = []
        for kind in ("street", "walk", "open") if want != "open" else ("open",):
            extra = 0.0 if kind == want else C["other_kind_m"] * (2 if kind == "open" else 1)
            for rows in (1, 2) if kind != "street" else (1,):      # two rows would reach into the travel lane
                L, D = size(r.docks, rows, r.kiosk)
                got = []
                if kind == "open":
                    walks, wg = ground.kinds["path"]
                    j = walks.query_nearest(p, max_distance=C["path_m"], all_matches=False) if len(wg) else ()
                    if len(j):
                        hd = direction(p, wg[j[0]])
                    else:
                        w = walls[0].query_nearest(p, max_distance=200.0, all_matches=False) if len(walls[1]) else ()
                        if near and not (len(w) and walls[1][w[0]].distance(p) <= C["wall_m"]):
                            hd = direction(p, lines[near[0][1]])
                        else:
                            hd = direction(p, walls[1][w[0]].exterior) if len(w) else 0.0
                    got = [in_open(p, hd, L, D, ground)]
                for h in curbs if kind != "open" else ():
                    q = xs.iloc[h]
                    if kind == "street":
                        if not q.parking_sq:
                            continue
                        sep = q.get("bike", "") == "separated" and not bool(q.get("bike_centre", False))
                        offs = [-(C["street_curb_m"] + D / 2 + (float(q.get("bike_m", LANE_OUT)) if sep else 0.0))]
                    else:
                        own = lines[h].distance(p) if on_walk(p, lines[h], int(q.side)) else 0.0
                        by_curb = C["walk_curb_m"] + D / 2
                        offs = [max(own, by_curb), by_curb, C["street_curb_m"] + D / 2]    # nearer the curb, off a wall, where that moves it less
                    for off in offs:
                        g = on_curb(p, lines[h], int(q.side), off, L, D, ground, kind == "street")
                        got.append(g)
                got = [g for g in got if g]
                if got:
                    g = min(got)
                    tries.append((g[0] + extra, kind, *g, rows))
                    break
        got = min(tries)[1:] if tries else None
        if got is None:
            out.append({"id": r.id, "kind": "", "part": 0, "want": want, "seen": "inferred", "moved": np.nan, "part_docks": r.docks, "footprint": None})
            continue
        kind, moved, x, y, hd, rows = got
        L, D = size(r.docks, rows, r.kiosk)
        plate = plate_at(x, y, hd, L, D)
        ground.placed.append(plate)
        out.append({"id": r.id, "part": 0, "kind": kind, "want": want, "seen": seen_as, "back": seen_as != "inferred", "moved": moved, "px": x, "py": y, "heading": hd, "rows": rows,
                    "length": L, "part_docks": r.docks, "kiosk_before": round(C["kiosk_at"] * math.ceil(r.docks / rows)) if r.kiosk else -1, "footprint": shapely.to_wkb(plate)})
    return pd.DataFrame(out)


LANE_OUT = config.STREET_SOURCED["bike_lane_m"][0] + config.STREETS_SUPPLY_HEURISTIC["bike_separated_buffer_m"]


def adrift(plate, xs: pd.DataFrame, lines: np.ndarray, tree) -> bool:
    """Whether a plate stands out in the street as drawn: on the road's side of its nearest curb, `adrift_m` or more off."""
    h, dist = tree.query_nearest(plate, return_distance=True)
    return dist[0] > C["adrift_m"] and not on_walk(plate.centroid, lines[h[0]], int(xs.side.iloc[h[0]]))


def on_walk(p, line, side: int) -> bool:
    """Whether a point is on the walk's side of a curb line (left of a left curb's, right of a right curb's)."""
    s = line.project(p)
    a, b = line.interpolate(max(s - 0.5, 0)), line.interpolate(min(s + 0.5, line.length))
    return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) * side >= 0


def around(d: pd.DataFrame, xy: np.ndarray, reach: float) -> np.ndarray:
    """Which boxes (minx, miny, maxx, maxy) come within `reach` of any station."""
    boxes = shapely.box(d.x - reach, d.y - reach, d.x + reach, d.y + reach)
    hit = np.zeros(len(xy), bool)
    hit[shapely.STRtree(boxes).query(shapely.box(*xy.T))[0]] = True
    return hit


def read_ground(d: pd.DataFrame) -> tuple[pd.DataFrame, np.ndarray, Ground]:
    """The drawn curbs near the stations, each point's depth in the City's roadway, and what is in the way."""
    import geopandas as gpd
    import pyogrio
    from .geom import to_scene_xy
    xs = pd.read_parquet(SCENE / "streets_xsec.parquet")
    xs = xs[[v is not None and len(v) >= 4 for v in xs.line]]
    ends = np.array([[v[0], v[1], v[-2], v[-1]] for v in xs.line])
    xs = xs[around(d, np.column_stack([np.minimum(ends[:, 0], ends[:, 2]), np.minimum(ends[:, 1], ends[:, 3]),
                                       np.maximum(ends[:, 0], ends[:, 2]), np.maximum(ends[:, 1], ends[:, 3])]), 80.0)].reset_index(drop=True)
    c = pyogrio.read_dataframe(RAW / "curbs_all.geojson", columns=["fcode"], where=f"fcode = {ROADWAY}")
    boxes = shapely.box(d.lon - 1.2e-3, d.lat - 9e-4, d.lon + 1.2e-3, d.lat + 9e-4)
    i, j = shapely.STRtree(c.geometry.values).query(boxes)     # cut to about 100 m round each station: the polygons are huge
    cut = [shapely.clip_by_rect(c.geometry.values[b], *boxes[a].bounds) for a, b in zip(i, j)]
    roads = shapely.get_parts(to_scene_xy(gpd.GeoSeries(cut, crs=config.CRS_OUT)).values)
    owner = shapely.STRtree(roads)
    depth = np.empty(len(d))
    for k, (x, y) in enumerate(zip(d.x, d.y)):
        mine = roads[owner.query(shapely.box(x - 60, y - 60, x + 60, y + 60))]
        mine = mine[shapely.get_type_id(mine) == 3]
        depth[k] = roadway_depth(np.array([x]), np.array([y]), mine)[0] if len(mine) else -np.inf
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["geometry"])
    g = np.asarray(to_scene_xy(b.geometry[near_lonlat(b, d)]).values, dtype=object)
    bld = shapely.get_parts(g)
    x = pd.read_parquet(SCENE / "crosswalks.parquet")
    xw = shapely.from_wkb(x.geometry.values)
    from .binio import read_layer
    _, a = read_layer(SCENE, "park_paths")
    xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"]
    walks = np.array([shapely.LineString(xy[s:e]) for s, e in zip(st[:-1], st[1:]) if e - s >= 2], dtype=object)
    t = trunks()
    return xs, depth, Ground(bld, xw[around(d, shapely.bounds(xw), 80.0)], roads, walks[around(d, shapely.bounds(walks), 80.0)], t[around(d, shapely.bounds(t), 80.0)])


def trunks() -> np.ndarray:
    """Today's trees as the app draws them (`pipeline treetops`): a point each; none where that step has not run."""
    path = next((p / "treetops.bin" for p in (SCENE, IN) if (p / "treetops.bin").exists()), None)
    if path is None:
        return np.array([], dtype=object)
    m, b, o, out = json.loads(path.with_suffix(".json").read_text()), path.read_bytes(), 0, []
    for tx, ty, n in m["tiles"]:
        xy = np.frombuffer(b, "<u2", 2 * n, o).reshape(2, n).T * m["pos_step_m"] + np.array([tx, ty]) * m["tile_m"]
        since = np.frombuffer(b, "u1", n, o + 6 * n).astype(int)
        out.append(xy[since + m["from_base"] <= C["fetched_year"]])
        o += m["bytes_per_tree"] * n
    return shapely.points(np.vstack(out))


def near_lonlat(b, d: pd.DataFrame) -> np.ndarray:
    """Which of today's footprints come within about 70 m of a station (in the file's own CRS)."""
    import geopandas as gpd
    p = gpd.GeoSeries(gpd.points_from_xy(d.lon, d.lat), crs=config.CRS_OUT).to_crs(b.crs)
    reach = 70.0 / (111_000 if b.crs.is_geographic else b.crs.axis_info[0].unit_conversion_factor)
    hit = np.zeros(len(b), bool)
    hit[b.sindex.query(p.buffer(reach).values, predicate="intersects")[1]] = True
    return hit


def report(d: pd.DataFrame, diff: dict) -> None:
    """`d`: a line per piece; the counts are of stations."""
    st = d.drop_duplicates("id")
    on, pieces = st[st.kind != ""], d[d.seen != "inferred"]
    kinds = {"street": "in the parking lane", "walk": "on the walk", "open": "in a plaza or a park"}
    how = {"yes": "read from the 2025 aerial, plain", "likely": "read from the 2025 aerial, likely", "inferred": "placed by the rule (inferred)"}
    late = st.live.isna() | (st.live >= C["photo_year"])
    back = pieces[pieces.back == True]        # noqa: E712 (missing in the rows that stayed)
    pieces = pieces.drop(back.index)
    got = pieces.groupby("id").agg(n=("part_docks", "sum"), rows=("rows", "first"), run=("read_length", "sum"))
    slope, end = np.polyfit(got.n / got.rows, got.run, 1)
    fitted = pieces[pieces.fits]
    L = ["# Indego stations", "", "Generated by `uv run pipeline indego` (pipeline/indego.py) from Indego's station feed, GBFS feed, and station table, "
         "and the rows read off the City's 2025 aerial photographs (data/manual/indego_rows.csv).", "",
         "| | |", "|---|---|", f"| stations in the feed | {len(st):,} |", f"| docks | {st.docks.sum():,} |",
         f"| bikes docked when the feed was read | {st.bikes.sum():,} ({st.bikes.sum() / st.docks.sum():.0%} of docks) |", f"| stations drawn | {len(on):,} |",
         f"| docks drawn | {on.docks.sum():,} |", f"| with a kiosk (GBFS station type) | {int(on.kiosk.sum()):,} |",
         f"| no opening day in the table | {int(st.live.isna().sum()):,} |",
         *(f"| {v} | {int((on.seen == k).sum()):,} |" for k, v in how.items()),
         f"| of the inferred, opened after the photograph or no opening day | {int((late & (st.seen == 'inferred')).sum()):,} |",
         *(f"| {v} | {int((on.kind == k).sum()):,} ({int(((on.kind == k) & (on.seen == 'inferred')).sum()):,} inferred) |" for k, v in kinds.items()),
         f"| two rows back to back | {int((on.rows == 2).sum()):,} |", f"| in more than one piece | {int((d.groupby('id').size() > 1).sum()):,} |",
         f"| row length as read, fitted to its docks | {slope:.2f} m a dock and {end:.1f} m |",
         f"| pieces moved across their line to fit the drawn street: median, 90th percentile, most (m) | {fitted.fit.median():.1f}, {fitted.fit.quantile(.9):.1f}, {fitted.fit.max():.1f} |",
         f"| pieces with no clear place within {C['fit_m']:g} m, drawn as read | {int((~pieces.fits.astype(bool)).sum()):,} |",
         f"| pieces moved (up to {C['trunk_slide_m']:g} m) to clear a drawn tree's trunk | {int((pieces.slid > 0).sum()):,} |",
         f"| docks left out where a trunk still stands in the row | {int(d['skip'].map(lambda v: len(v) if isinstance(v, list) else 0).sum()):,} |",
         "", "## Docks per station", "", "| docks | stations |", "|---|---|"]
    bins = [(1, 8), (9, 12), (13, 16), (17, 20), (21, 24), (25, 32), (33, 99)]
    L += [f"| {a} to {b} | {int(st.docks.between(a, b).sum()):,} |" for a, b in bins]
    L += ["", "## How the three lists differ", ""]
    L += [f"- {k}: {', '.join(f'{i} {n}' for i, n in v) if v else 'none'}" for k, v in diff.items()]
    L += ["", "## Row lengths that do not match the docks", "", "Read length against docks at the plate's pitch, off by more than a third: the station has changed since the "
          "photograph, or part of it is hidden. The feed's docks are drawn, about the middle of what was read.", "", "| station | docks | read (m) | drawn (m) |", "|---|---|---|---|"]
    drawn = pieces.groupby("id").length.sum()
    L += [f"| {i} {st.name[st.id == i].iloc[0]} | {int(r.n)} | {r.run:.1f} | {drawn[i]:.1f} |" for i, r in got.iterrows() if not 0.67 < r.run / drawn[i] < 1.33]
    L += ["", "## Read on ground the scene draws as roadway, and set back to the nearest curb", "", *(f"- {r.id} {r.name}: {r.moved:.1f} m" for r in back.itertuples())]
    L += ["", "## Drawn as read, over something in the scene", "", *(f"- {r.id} {r.name}" for r in pieces[~pieces.fits.astype(bool)].itertuples())]
    L += ["", "## Placed by the rule", "", "| station | docks | opened | drawn | moved from the point (m) |", "|---|---|---|---|---|"]
    L += [f"| {r.id} {r.name} | {r.docks} | {'' if np.isnan(r.live) else f'{r.live:.1f}'} | {kinds.get(r.kind, 'left out')} | {r.moved:.1f} |" for r in st[st.seen == "inferred"].itertuples(index=False)]
    (REPORTS / "indego.md").write_text("\n".join(L + [""]), encoding="utf-8")


def write(d: pd.DataFrame) -> None:
    from .config import SCENE_FADE_YEARS
    floor = C["fetched_year"] - SCENE_FADE_YEARS
    d["start_year"] = np.fmin(d.live, floor)
    d["end_year"] = 9999.0
    d["in_street"] = d.kind == "street"
    d["inferred"] = d.seen == "inferred"
    d.to_parquet(OUT)
    rows = [[r.id, round(r.px, 2), round(r.py, 2), round(r.heading % (2 * math.pi), 3), int(r.part_docks), int(r.rows), int(r.kiosk_before), round(r.start_year, 2),
             *([r.skip] if isinstance(r.skip, list) and r.skip else [])]
            for r in d[d.kind != ""].itertuples()]
    (SCENE / "indego.json").write_text(json.dumps({
        "columns": ["id", "x", "y", "heading", "docks", "rows", "kiosk", "start", "skip"], "pitch_m": round(C["pitch_m"], 4), "depth_m": round(C["depth_m"], 4),
        "kiosk_m": C["kiosk_m"], "bike_share": round(float(d.drop_duplicates("id").bikes.sum() / d.drop_duplicates("id").docks.sum()), 3), "stations": rows,
        "source": "Indego bike share station feed, 5 December 2026, and rows read off the City of Philadelphia's 2025 aerial photographs; form, and the rows the photographs do not show, by rule"},
        separators=(",", ":")), encoding="utf-8")


def run() -> None:
    d, diff = stations()
    xs, depth, ground = read_ground(d)
    p = place(d, xs, depth, ground, read_rows())
    d = d.assign(depth=depth).merge(p, on="id")
    write(d)
    report(d, diff)
    st = d.drop_duplicates("id")
    print(f"indego: {(st.kind != '').sum()} of {len(st)} stations, {st.docks.sum():,} docks; {dict(Counter(st.kind))}; {dict(Counter(st.seen))}; reports/indego.md")
