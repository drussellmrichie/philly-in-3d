"""`pipeline parked`: parked cars along today's curbs, citywide, for the cars the app draws near the camera
(app/src/scene/parked.ts; docs/parked_cars.md).

    uv run pipeline parked     # after `streets` and `network`; data/scene/parked_cars.bin, .json; reports/parked_cars.md

Everything here is illustrative detail (DESIGN.md 2 rule 8): no car is a record, the count is not a count of cars,
and no card may point to them. The rule, per side of each street `pipeline streets` gives a cross-section:

1. Where: the side's legal stretches (`streets_xsec` `legal`: the parking lane where the width holds one, less the
   corner clearances, stop and signal approaches, bus stops, hydrants, driveways, and the parking a bike lane takes).
   Cars stand bumper to bumper along the curb (the street places' park_row), each kind by hash
   (PARKED_HEURISTIC kinds), facing the traffic of their lane, their side `car_from_curb_m` from the curb face. On a
   side with a separated bike lane today they stand outside it.
   No car stands on a side of a major arterial with no building along it (PARKED_HEURISTIC open_side_classes,
   # heuristic): a park drive, the Boulevard, or an expressway's frontage, where the width alone allows parking. Nor
   on a side of any class with no building along it on a road through a park (both curbs' middles in PPR Properties).
   Nor on the side of a divided road's roadway that faces the other roadway across the median (markings.median_side),
   # heuristic, unless the City's 2025 aerial photos show cars parked there; nor on a side those photos show without
   parked cars. Both findings are data/manual/parked_photo_sides.csv (`photo_sides`, docs/parked_cars.md section 1).
2. How many: each car is kept by hash at the occupancy of its side's kind (commercial, residential, open;
   PARKED_HEURISTIC occupancy, # heuristic). The kept cars carry a number `q` in [0, 1); the app shows a car where `q`
   is below the json's share (1 from from_year), the hook for thinning the cars by year.
   A local street of detached houses is parked by its houses: PARKED_HEURISTIC quiet per_building cars for each building
   on it (`quiet_cars`), shared among its legal stretches, where that is fewer than its occupancy gives.
3. Corners: a car stands in a corner's clearance, its bumper just past the crosswalk, on
   `p_corner` of the clearances of a side that parks (# heuristic, the street places' rule). The crosswalk is the one
   `pipeline markings` paints at that end (data/scene/crosswalks.parquet), where it lies farther out than the street's
   by rule: markings draws a crosswalk OSM records along its crossing way, which on a skewed corner can reach past
   the cross street's sidewalk line. No car stands on any painted crosswalk, at a corner or mid-block.
4. Years: no car before PARKED_DATA from_year, the date of the street data the cars stand on (2026) less the scene's fade-in, or its street's
   start year (the roads layer's, where later).
A segment the terrain step gives a profile of its own (a bridge, a dip; terrain_profiles) gets no cars: the app stands
each car on the ground of its place, which on a bridge is under the deck.

Output: parked_cars.bin holds, per 256 m scene tile in the order parked_cars.json lists them, the tile's cars as x and
y (uint16, in pos_step_m from the tile's corner), then uint8 each: heading (1/256 of a turn), kind (index into the
json's `kinds`), paint (0 to 255, the app's colour by hash), q (0 to 255), from (quarter years after 2000, to 2063.75), then gone and shift
(0: not used), each array whole for the tile in turn: 11 bytes a car.
"""
from __future__ import annotations

import json
from collections import Counter

import numpy as np
import pandas as pd
import shapely

from . import config, islands
from .centerline import read_streets
from .binio import read_layer
from .paths import MANUAL, RAW, REPORTS, SCENE
from .streets import flow_of, h01

P = config.PARKED_HEURISTIC
SRC = config.PARKED_DATA
KINDS = [k for k, _ in P["kinds"]]
DRAPED = -9999.0
PHOTO_SIDES = MANUAL / "parked_photo_sides.csv"
QUIET_COUNTS = MANUAL / "parked_quiet_counts.csv"
# Inputs `pipeline streets` and `pipeline network` write.
IN = next((p for p in (SCENE, RAW.parent / "scene") if (p / "streets_xsec.parquet").exists()), SCENE)


def kind_of_side(commercial: np.ndarray, bldg_m: np.ndarray) -> np.ndarray:
    """The street places' kind of side (tools/make_streets_place.py kind_of)."""
    return np.where(commercial >= config.STREETS_DRESS["commercial_min"], "commercial",
                    np.where(np.isfinite(bldg_m), "residential", "open"))


def car_kind(u: float) -> int:
    for i, (_, w) in enumerate(P["kinds"]):
        if u < w:
            return i
        u -= w
    return len(KINDS) - 1


def pack(a: float, b: float, key: int, j: int) -> list[tuple[float, float, int, int]]:
    """Cars bumper to bumper along [a, b] (metres along the curb line): (start, end, kind, index), as the street
    places' park_row packs them."""
    out, s, i = [], a + P["start_gap_m"], 0
    gap = config.STREET_HEURISTIC["car_gap_m"]
    while True:
        k = car_kind(float(h01(key, j, i, 31)))
        L = P["sizes"][KINDS[k]][0]
        if s + L > b:
            return out
        out.append((s, s + L, k, i))
        s += L + gap * (0.7 + 0.6 * float(h01(key, j, i, 32)))
        i += 1


def road_years() -> tuple[dict[int, float], set[int]]:
    """Each segment's start year (the roads layer's, as markings reads it), and the segments with a terrain profile of
    their own in 2026."""
    import geopandas as gpd
    st = read_streets(columns=["seg_id", "class"], ignore_geometry=True)
    st = st[st["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
    man, arr = read_layer(IN, "roads")
    src = np.asarray(man.get("src", []))
    start = {}
    if "src" in arr:
        src = arr["src"]
    if len(src) != man["count"]:
        # the roads layer is in the centreline's order, one or more paths a segment (network.export_streets): rebuild
        # the path -> segment map the way markings does
        from .geom import paths, to_scene_xy
        g = read_streets()
        g = g[g["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
        _, _, src = paths(to_scene_xy(g.geometry).values, simplify_m=0.5)
    for p, s in zip(src[::-1], arr["start"][::-1]):
        start[int(st.seg_id.iat[int(p)])] = float(s)
    profiled = set()
    try:
        pm, prof = read_layer(IN, "terrain_profiles")
    except FileNotFoundError:
        return start, profiled
    psi = prof["startIndices"]
    for k in range(pm["count"]):
        if int(prof["which"][k]) != 0 or not (prof["from"][k] <= 2026 < prof["until"][k]):
            continue
        z = prof["tgz"][int(psi[k]):int(psi[k + 1])]
        if np.any(z != DRAPED):
            profiled.add(int(st.seg_id.iat[int(src[int(prof["src"][k])])]))
    return start, profiled - set(P["level_profile_segs"])


def in_park(xs: pd.DataFrame) -> np.ndarray:
    """Whether the middle of each side's curb line lies in a park (PPR Properties, data/raw/parks.geojson)."""
    import geopandas as gpd
    from .geom import to_scene_xy
    parks = shapely.union_all(shapely.make_valid(to_scene_xy(gpd.read_file(RAW / "parks.geojson").geometry).values))
    shapely.prepare(parks)
    mid = [shapely.line_interpolate_point(shapely.LineString(np.asarray(v, float).reshape(-1, 2)), 0.5, normalized=True)
           if len(v) >= 4 else shapely.Point() for v in xs.line]
    return shapely.contains(parks, np.array(mid))


def median_sides() -> set[tuple[int, int]]:
    """(seg_id, side) of each side that faces a divided road's other roadway across the median: the side `pipeline
    markings` paints yellow (markings.median_side), from the same reading of which way each roadway runs."""
    from . import markings
    from .lane_plan import osm_stretches
    from .streets import cars_one_way
    keep, width, _, _ = markings.load_streets()
    _, single = osm_stretches(keep)
    cars = cars_one_way()
    seg = keep.seg_id.values.astype(int)
    way = np.array([cars.get(int(s), single.get(i, str(o))) for i, (s, o) in enumerate(zip(seg, keep.oneway.values))])
    return {(int(seg[i]), int(sd)) for i, sd in markings.median_side(keep.assign(oneway=way), width).items()}


def photo_sides(cars: str) -> set[tuple[int, int]]:
    """(seg_id, side) of the sides our look at the City's 2025 aerial photos put down as `cars`: "none" (no parked cars
    on the side) or "parked" (cars parked along a median side). docs/parked_cars.md section 1."""
    d = pd.read_csv(PHOTO_SIDES)
    d = d[d.cars == cars]
    return set(zip(d.seg_id.astype(int), d.side.astype(int)))


def quiet_cars(xs: pd.DataFrame) -> pd.DataFrame:
    """Per seg_id of each local street of detached houses (PARKED_HEURISTIC quiet): `buildings`, those nearer to it than to
    any other street, and `cars`, how many park on it."""
    import geopandas as gpd
    Q = P["quiet"]
    b = gpd.read_parquet(IN / "buildings_joined.parquet", columns=["kind", "area_sqft", "geometry"])
    b = b[b.area_sqft >= Q["min_sqft"]]
    st = read_streets(columns=["seg_id"])
    st = st[st.seg_id.isin(xs.seg_id)][["seg_id", "geometry"]].to_crs(b.crs)
    n = gpd.sjoin_nearest(gpd.GeoDataFrame({"detached": b.kind == "detached"}, geometry=b.representative_point(), crs=b.crs), st,
                          max_distance=Q["reach_m"] / config.FT_TO_M)
    n = n[~n.index.duplicated()].groupby("seg_id").detached.agg(["size", "mean"])
    local = set(xs.seg_id[xs["class"] == 5])
    n = n[(n["mean"] >= Q["detached_min"]) & n.index.isin(local)]
    return pd.DataFrame({"buildings": n["size"], "cars": Q["per_building"] * n["size"]})


def thinned(xs: pd.DataFrame, cars: pd.Series) -> np.ndarray:
    """Per side, the share of its cars to keep, so that a street in `cars` (seg_id: cars) has about that many: 1 for the
    others, and for a street its occupancy leaves no fuller. A side's cars are those that pack into its legal stretches
    (between two driveways, the last length too short for a car stays empty), and one a corner at `p_corner`; a side
    `place` leaves out (in a park, at a median, none on the photos) has none, and its street's cars go to the other."""
    kind = kind_of_side(xs.commercial.values, xs.bldg_m.values)
    want = xs.seg_id.map(cars).values.astype(float)
    no = np.zeros(len(xs), bool)
    for col in ("in_park", "at_median", "none_seen"):
        if col in xs:
            no |= xs[col].values.astype(bool) & (~np.isfinite(xs.bldg_m.values.astype(float)) if col == "in_park" else True)
    key = xs.seg_id.values.astype(np.int64) * 2 + (xs.side.values > 0)
    full = np.zeros(len(xs))
    for i in np.flatnonzero(np.isfinite(want) & xs.parking_sq.values.astype(bool) & ~no):
        v = xs.legal.iat[i]
        n = sum(len(pack(a, b, key[i], j)) for j, (a, b) in enumerate(zip(v[0::2], v[1::2])))
        full[i] = n * P["occupancy"][kind[i]] + ((xs.clear0.iat[i] > 0) + (xs.clear1.iat[i] > 0)) * P["p_corner"]
    total = pd.Series(full).groupby(xs.seg_id.values).transform("sum").values
    return np.where(np.isfinite(want) & (total > 0), np.minimum(want / np.maximum(total, 1e-9), 1.0), 1.0)


def crosswalks() -> tuple[dict[tuple[int, int], list], shapely.STRtree | None, np.ndarray]:
    """The crosswalks `pipeline markings` paints (data/scene/crosswalks.parquet): the bands at each (seg_id, end), and
    a tree of every band, for keeping cars off the paint. Empty where markings has not run."""
    path = next((p / "crosswalks.parquet" for p in (SCENE, IN) if (p / "crosswalks.parquet").exists()), None)
    if path is None:
        return {}, None, np.array([], dtype=object)
    c = pd.read_parquet(path)
    g = shapely.from_wkb(c.geometry.values)
    by_end: dict[tuple[int, int], list] = {}
    for sid, end, q in zip(c.seg_id.values, c.end.values, g):
        if end >= 0:
            by_end.setdefault((int(sid), int(end)), []).append(q)
    return by_end, shapely.STRtree(g), g


def past_crosswalk(bands: list, curb: shapely.LineString, end: int) -> float | None:
    """How far along a curb line from its `end` (0 its start, 1 its finish) the crosswalks painted at that end reach at
    this curb: the farthest of the band's points within 3 m of the curb, projected on it, plus half the band's width
    (a skewed band's other end, across the street, does not count). None with no band there."""
    s = [curb.project(shapely.Point(c)) for q in bands for c in q.coords if shapely.Point(c).distance(curb) < 3.0]
    if not s:
        return None
    half = config.MARKINGS_HEURISTIC["crosswalk_m"] / 2
    return max(s) + half if end == 0 else curb.length - min(s) + half


def place(xs: pd.DataFrame, start: dict[int, float], profiled: set[int], xw: tuple | None = None) -> tuple[pd.DataFrame, Counter]:
    """Every car of the rule: position, heading, kind, and its years (module docstring, steps 1 to 4). `xw`: the
    painted crosswalks (`crosswalks()`), none if not given."""
    xw_end, xw_tree, xw_geom = xw if xw is not None else ({}, None, np.array([], dtype=object))
    xw_clear = config.MARKINGS_HEURISTIC["crosswalk_m"] / 2
    lane = config.STREET_SOURCED["bike_lane_m"][0] + config.STREETS_SUPPLY_HEURISTIC["bike_separated_buffer_m"]
    from_curb = config.STREET_HEURISTIC["car_from_curb_m"]
    kind = kind_of_side(xs.commercial.values, xs.bldg_m.values)
    thin = xs.thin.values if "thin" in xs else np.ones(len(xs))      # a quiet street's (step 2; `thinned`)
    occ = np.array([P["occupancy"][k] for k in kind]) * thin
    flow = flow_of(xs)
    key = xs.seg_id.values.astype(np.int64) * 2 + (xs.side.values > 0)
    rows, why = [], Counter()
    for i in range(len(xs)):
        r = xs.iloc[i]
        if not r.parking_sq:
            continue
        open_side = not np.isfinite(float(r.bldg_m))
        if open_side and "class" in xs and int(r["class"]) in P["open_side_classes"]:
            why["sides of a major arterial with no building along them, left out"] += 1
            continue
        if open_side and bool(r.get("in_park", False)):
            why["sides in a park with no building along them, left out"] += 1
            continue
        if bool(r.get("at_median", False)):
            why["sides facing a divided road's median, left out"] += 1
            continue
        if bool(r.get("none_seen", False)):
            why["sides with no parked cars on the City's 2025 aerial photos, left out"] += 1
            continue
        if int(r.seg_id) in profiled:
            why["sides on a profiled street (a bridge or a dip), left out"] += 1
            continue
        c = np.array(r.line, float).reshape(-1, 2)
        if len(c) < 2:
            continue
        line = shapely.LineString(c)
        Lline = line.length
        t0 = max(SRC["from_year"], start.get(int(r.seg_id), SRC["from_year"]))
        # outside a separated lane and its buffer today (streets.bike_lanes), unless it runs in the street's middle
        out_sq = float(r.get("bike_m", lane)) if r.bike == "separated" and not r.get("bike_centre", False) else 0.0
        cars = []    # (s0, s1, kind, hash key)
        for j, (a, b) in enumerate(zip(r.legal[0::2], r.legal[1::2])):
            for s0, s1, k, n in pack(a, b, key[i], j):
                cars.append((s0, s1, k, (j, n)))
        # the corner car (step 3)
        for end, clear, xw in ((0, r.clear0, r.xw0), (1, r.clear1, r.xw1)):
            if clear <= 0 or float(h01(key[i], end, 41)) >= P["p_corner"] * thin[i]:
                continue
            k = car_kind(float(h01(key[i], end, 42)))
            L = P["sizes"][KINDS[k]][0]
            g0, g1 = P["corner_gap_m"]
            painted = past_crosswalk(xw_end.get((int(r.seg_id), end), []), line, end)
            if painted is not None and painted > xw:
                xw = painted
                why["corner cars moved past a crosswalk painted farther out"] += 1
            d = xw + g0 + (g1 - g0) * float(h01(key[i], end, 43))
            s0 = d if end == 0 else Lline - d - L
            if s0 < 0 or s0 + L > Lline:
                continue
            cars.append((s0, s0 + L, k, (100 + end, 0)))
            why["corner cars"] += 1
        for s0, s1, k, (j, n) in cars:
            if j < 100 and float(h01(key[i], j, n, 33)) >= occ[i]:
                continue                                          # an empty space (step 2)
            q = float(h01(key[i], j, n, 34))
            mid = (s0 + s1) / 2
            p = line.interpolate(mid)
            if xw_tree is not None:
                reach = xw_clear + (s1 - s0) / 2
                if any(xw_geom[h].distance(p) < reach for h in xw_tree.query(p.buffer(reach))):
                    why["cars left off a painted crosswalk"] += 1
                    continue
            pa, pb = line.interpolate(max(mid - 1.0, 0.0)), line.interpolate(min(mid + 1.0, Lline))
            tx, ty = pb.x - pa.x, pb.y - pa.y
            tl = max(np.hypot(tx, ty), 1e-9)
            tx, ty = tx / tl, ty / tl
            # the street is to the right of a left curb's line (side +1) and to the left of a right curb's
            sgn = -float(r.side)
            W = P["sizes"][KINDS[k]][1]
            off = from_curb + W / 2 + out_sq
            x, y = p.x + sgn * -ty * off, p.y + sgn * tx * off
            fl = flow[i]
            hd = np.arctan2(ty * fl, tx * fl)
            rows.append((x, y, hd, k, float(h01(key[i], j, n, 35)), q, t0, kind[i], j >= 100))
    cols = ["x", "y", "heading", "kind", "paint", "q", "from", "side_kind", "corner"]
    return pd.DataFrame(rows, columns=cols), why


def station_plates() -> np.ndarray:
    """The plates of the Indego stations (pipeline/indego.py; docs/indego.md), most of all those in a parking lane; none
    where that step has not run."""
    path = next((p / "indego_stations.parquet" for p in (SCENE, IN) if (p / "indego_stations.parquet").exists()), None)
    if path is None:
        return np.array([], dtype=object)
    d = pd.read_parquet(path, columns=["footprint"])
    return np.asarray(shapely.from_wkb(d.footprint.dropna().values), dtype=object)


def off_stations(c: pd.DataFrame, plates: np.ndarray) -> np.ndarray:
    """Which cars stand clear of every plate, by `station_gap_m`."""
    if not len(plates) or c.empty:
        return np.ones(len(c), bool)
    L, W = np.array([P["sizes"][KINDS[k]][:2] for k in c.kind.astype(int)], float).T
    x, y, h = c.x.to_numpy(float), c.y.to_numpy(float), c.heading.to_numpy(float)
    u, v = np.stack([np.cos(h), np.sin(h)], 1), np.stack([-np.sin(h), np.cos(h)], 1)
    mid = np.stack([x, y], 1)
    ring = np.stack([mid + a * u * L[:, None] / 2 + b * v * W[:, None] / 2 for a, b in ((1, 1), (-1, 1), (-1, -1), (1, -1))], 1)
    keep = np.ones(len(c), bool)
    keep[shapely.STRtree(shapely.polygons(ring)).query(plates, predicate="dwithin", distance=P["station_gap_m"])[1]] = False
    return keep


def write(c: pd.DataFrame) -> list:
    T, step = P["tile_m"], P["pos_step_m"]
    tx, ty = np.floor(c.x / T).astype(int), np.floor(c.y / T).astype(int)
    c = c.assign(tx=tx, ty=ty).sort_values(["ty", "tx", "y", "x"], kind="stable").reset_index(drop=True)
    chunks, tiles = [], []
    for (gy, gx), g in c.groupby(["ty", "tx"], sort=False):
        ux = np.round((g.x.values - gx * T) / step).astype("uint16")
        uy = np.round((g.y.values - gy * T) / step).astype("uint16")
        hd = (np.round(np.mod(g.heading.values, 2 * np.pi) / (2 * np.pi) * 256) % 256).astype("uint8")
        u8 = lambda v: np.clip(np.round(v), 0, 255).astype("uint8")
        chunks += [ux.tobytes(), uy.tobytes(), hd.tobytes(), g.kind.values.astype("uint8").tobytes(),
                   u8(g.paint.values * 256 - 0.5).tobytes(), u8(g.q.values * 256 - 0.5).tobytes(),
                   u8((g["from"].values - 2000) * 4).tobytes(), bytes(2 * len(g))]
        tiles.append([int(gx), int(gy), int(len(g))])
    (SCENE / "parked_cars.bin").write_bytes(b"".join(chunks))
    (SCENE / "parked_cars.json").write_text(json.dumps({
        "tile_m": T, "pos_step_m": step, "bytes_per_car": 11, "kinds": KINDS, "tiles": tiles, "count": int(len(c)),
        "from_year": SRC["from_year"],
        "share": {"years": [SRC["from_year"]], "share": [1.0]},
        "source": "Illustrative (DESIGN.md 2 rule 8): placed by rule in the legal curb stretches of pipeline streets "
                  "(City street centreline and curbs, SEPTA stops, OPA garages, City Bike Network)",
    }), encoding="utf-8")
    return tiles


def quiet_check(c: pd.DataFrame, xs: pd.DataFrame, quiet: pd.DataFrame, profiled: set[int]) -> pd.DataFrame:
    """The rule's cars beside those counted on the City's 2025 photos, on the blocks of parked_quiet_counts.csv, over each
    block's middle `use_m`: per random sample and how the block is parked."""
    from shapely.ops import substring
    k = pd.read_csv(QUIET_COUNTS)
    tree, rows = shapely.STRtree(shapely.points(c.x, c.y)), []
    for r in k.itertuples():
        drawn = 0
        for v in xs.line[xs.seg_id == r.seg_id]:
            L = shapely.LineString(np.asarray(v, float).reshape(-1, 2)) if len(v) >= 4 else None
            if L is not None:
                a = max((L.length - r.use_m) / 2, 0.0)
                drawn += len(tree.query(substring(L, a, L.length - a), predicate="dwithin", distance=2.2))
        how = ("a height profile of its own, so no cars" if r.seg_id in profiled else
               "by its houses" if r.seg_id in quiet.index else "by its curb, too few detached")
        rows.append((r.sample, how, r.cars, drawn))
    d = pd.DataFrame(rows, columns=["sample", "how", "photo", "drawn"])
    return d.groupby(["how", "sample"]).agg(blocks=("photo", "size"), photo=("photo", "sum"), drawn=("drawn", "sum"),
                                            photo_mid=("photo", "median"), drawn_mid=("drawn", "median")).reset_index()


def report(c: pd.DataFrame, why: Counter, tiles: list, n_sides: int, counted: pd.DataFrame) -> None:
    lines = [
        "# Parked cars (illustrative)", "",
        "Written by `pipeline parked` (pipeline/parked.py; docs/parked_cars.md). Every car is illustrative detail "
        "(DESIGN.md 2 rule 8): placed by rule in the legal curb stretches `pipeline streets` finds, kept by hash at an "
        "occupancy that is a `# heuristic`. **These are not counts of cars or of spaces**, and no card may use them.", "",
        "| | |", "|---|---|",
        f"| cars drawn by the rule today | {len(c):,} in {len(tiles):,} tiles of {P['tile_m']:.0f} m |",
        f"| sides with cars | {n_sides:,} |",
    ]
    for k, v in sorted(why.items()):
        lines.append(f"| {k} | {v:,} |")
    for k in ("commercial", "residential", "open"):
        lines.append(f"| cars on {k} sides (occupancy {P['occupancy'][k]:.0%}) | {int((c.side_kind == k).sum()):,} |")
    for i, k in enumerate(KINDS):
        lines.append(f"| kind {k} | {int((c.kind == i).sum()):,} |")
    lines += ["", "## Quiet streets beside the photos", "",
              "Blocks of detached houses drawn at random, their parked cars counted on the City's 2025 aerial photos "
              "(data/manual/parked_quiet_counts.csv), in three samples. The rule's cars per house were measured on all three "
              "together, on the blocks its houses thin, so none of them tests the number independently.", "",
              "| parked | sample | blocks | cars on the photos | cars the rule draws | median, photos | median, rule |",
              "|---|---:|---:|---:|---:|---:|---:|"]
    lines += [f"| {r.how} | {r.sample} | {r.blocks} | {r.photo} | {r.drawn} | {r.photo_mid:g} | {r.drawn_mid:g} |"
              for r in counted.itertuples()]
    lines += ["", f"No car is drawn before {SRC['from_year']}, the date of the street data the cars stand on less the scene's "
              "fade-in (PARKED_DATA), or before its street.", ""]
    (REPORTS / "parked_cars.md").write_text("\n".join(lines), encoding="utf-8")


def run() -> None:
    xs = pd.read_parquet(IN / "streets_xsec.parquet")
    xs["legal"] = [list(v) if v is not None else [] for v in xs.legal]
    # a road through a park: every side of the segment has its curb's middle in one (a street that only borders a
    # park, such as 11th at Palumbo, keeps its cars)
    xs["in_park"] = pd.Series(in_park(xs)).groupby(xs.seg_id.values).transform("all").values
    sides = list(zip(xs.seg_id.astype(int), xs.side.astype(int)))
    median, none = median_sides() - photo_sides("parked"), photo_sides("none")
    xs["at_median"], xs["none_seen"] = [s in median for s in sides], [s in none for s in sides]
    quiet = quiet_cars(xs)
    xs["thin"] = thinned(xs, quiet.cars)
    start, profiled = road_years()
    c, why = place(xs, start, profiled, crosswalks())
    why["local streets of detached houses, parked by their houses"] = int(xs.seg_id[xs.thin < 1].nunique())
    counted = quiet_check(c, xs, quiet, profiled)
    clear = off_stations(c, np.concatenate([station_plates(), islands.outlines()]))
    why["cars left out where an Indego station or a street island stands"] = int((~clear).sum())
    c = c[clear].reset_index(drop=True)
    tiles = write(c)
    report(c, why, tiles, int(xs.parking_sq.sum()), counted)
    print(f"parked: {len(c):,} cars in {len(tiles):,} tiles; data/scene/parked_cars.bin, reports/parked_cars.md")
