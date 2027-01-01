"""`pipeline streets`: each street side's cross-section, by rule.

For each side of each centreline segment of the classes in `config.STREETS_CLASSES` it finds:
- the curb: its offset from the centreline, the median of the curb points `tools/curb_coverage.py` measured mid-block on
  that side (its samples, every 10 m, in UTM metres), or half the class width where none were measured;
- the building line: how far past the curb the first footprint stands, looked for square to the street at the same
  points; a side with few buildings near the curb has none, and its sidewalk is `sidewalk_fallback_m`;
- the parking lane: whether the measured width leaves room for one on this side next to the travel lanes (the rule in
  `parking_sides`, with CSH's 9 ft lane and PSES's 7 ft parking lane);
- the corners: where the straight curb ends at each end (the point of curvature, from the cross street's curb, the
  angle between the streets, and CSH's 10 ft radius), and the no-parking clearance past it: 20 ft from the crosswalk
  (75 Pa.C.S. 3353), whose far edge is the cross street's sidewalk carried across. A segment end that meets no cross
  street has neither.
- the share of the side's buildings that are commercial, for the rules that put loading and double parking there.

It writes data/scene/streets_xsec.parquet (a build product, one row per side) with the curb line between the two
points of curvature in scene metres. Everything drawn from it is illustrative detail (DESIGN.md 2 rule 8): parked cars and the rest are placed from this table by rule and counted nowhere.
"""
from __future__ import annotations

import functools

from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import shapely.ops
from pyproj import Transformer

from . import config, divided, wall_fit
from .centerline import read_streets
from .binio import lonlat_to_scene
from .paths import MANUAL, RAW, REPORTS, SCENE

UTM = "EPSG:32618"      # the CRS of tools/curb_coverage.py's samples: metres on the ground
OUT = SCENE / "streets_xsec.parquet"
# The footprints `pipeline buildings` writes.
JOINED = next((p for p in (SCENE / "buildings_joined.parquet", RAW.parent / "scene" / "buildings_joined.parquet")
               if p.exists()), SCENE / "buildings_joined.parquet")
SRC = config.STREETS_SOURCED
HEU = config.STREETS_HEURISTIC
SUP_S = config.STREETS_SUPPLY_SOURCED
SUP_H = config.STREETS_SUPPLY_HEURISTIC
PARK_M = config.STREET_SOURCED["parking_lane_m"][0]     # PSES: "assume the parking lane is 7 feet wide"
DAYLIGHT_M = config.STREET_SOURCED["daylight_m"]


def load() -> tuple[gpd.GeoDataFrame, pd.DataFrame]:
    """The centreline in the order the samples index it, in UTM, and the samples."""
    st = read_streets()
    st = st[st["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
    s = curb_samples(st)
    return st.to_crs(UTM), s


def curb_samples(st: gpd.GeoDataFrame) -> pd.DataFrame:
    """The curb samples (tools/curb_coverage.py report, data/raw/curb_samples.parquet) of the segments in `st`, with
    `street` the segment's row in `st`: the samples are keyed by seg_id, so they outlive a change in which classes are
    drawn."""
    path = RAW / config.CURB_SAMPLES_FILE
    if not path.exists():
        raise SystemExit(f"{path.name} missing: run tools/curb_coverage.py report")
    s = pd.read_parquet(path)
    row = pd.Series(np.arange(len(st)), index=st.seg_id.values)
    row = row[~row.index.duplicated()]
    s = s[s.seg_id.isin(row.index)].reset_index(drop=True)
    s["street"] = row.loc[s.seg_id.values].values
    return s


def curb_offsets(st: gpd.GeoDataFrame, s: pd.DataFrame) -> pd.DataFrame:
    """Each segment's curb offset on the left (+1, the side of the sample normal) and right (-1), and the points it
    rests on. `hi` is the left curb's offset along the normal, `-lo` the right's."""
    m = s[s.mid & s.both]
    g = m.groupby("street")
    out = pd.DataFrame({"left": g.hi.median(), "right": -g.lo.median(), "pts": g.size()}).reindex(range(len(st)))
    half = st["class"].map(config.STREET_WIDTH_M).values / 2
    out["pts"] = out.pts.fillna(0).astype(int)
    for c in ("left", "right"):
        out[c] = out[c].where(out.pts >= config.STREET_WIDTH_MIN_POINTS, half)
    # a street no curb measures stands between its walls, as the drawn road does (pipeline/wall_fit.py)
    fitted = wall_fit.read().reindex(st.seg_id.values)
    use = fitted.width_m.notna().values & (out.pts < config.STREET_WIDTH_MIN_POINTS).values
    for c, side in (("left", 1), ("right", -1)):
        out[c] = out[c].where(~use, fitted.width_m.values / 2 + side * fitted.shift_m.values)
    # a divided road's carriageway: a curb found past the twin's centreline is the twin's far curb (pipeline/divided.py)
    tw = divided.twins(st.geometry.values, st.stname.values,
                       st["class"].isin(config.DIVIDED_ROAD["classes"]).values)
    out["left"], out["right"], out["median_left"], out["median_right"] = divided.curb_sides(
        out.left.values, out.right.values, tw)
    return out


STORE_RX = r"\bSTR\b|STORE"     # OPA building descriptions with a store: "STR/OFF+APT", "ROW W/OFF STR", "STORE"


def storefronts(b: gpd.GeoDataFrame) -> np.ndarray:
    """Which footprints have a ground-floor store, by the OPA parcels whose points fall in them: the rendering kind
    (pipeline/kinds.py) is commercial, or most of its parcels are COMMERCIAL, or MIXED USE with a store in the building
    description. The rendering kinds class a store with flats above as row or apartment, so the street's commercial
    share reads OPA itself. A MIXED USE parcel with no store in its description (a converted row, vacant land) does
    not count; OPA's "OFF STR" does not tell an office from a store, so both count."""
    o = pd.read_csv(config.OPA_RECORDS, usecols=["the_geom", "category_code_description", "building_code_description"],
                    low_memory=False).dropna(subset=["the_geom"])
    cat, desc = o.category_code_description.fillna(""), o.building_code_description.fillna("")
    store = (cat == "COMMERCIAL") | ((cat == "MIXED USE") & desc.str.contains(STORE_RX))
    pts = gpd.GeoSeries(shapely.from_wkb(o.the_geom.values), crs=config.CRS_OUT).to_crs(b.crs)
    pi, bi = shapely.STRtree(b.geometry.values).query(pts.values, predicate="within")
    share = pd.Series(store.values[pi].astype(float)).groupby(bi).mean()
    out = np.zeros(len(b), bool)
    out[share.index.values] = share.values >= 0.5
    return out | (b.kind.values == "commercial")


def building_lines(s: pd.DataFrame, off: pd.DataFrame) -> pd.DataFrame:
    """At each sample, on each side, the distance from the centreline to the first footprint square to the street,
    looked for from the curb out to `building_probe_m` past it; and whether that footprint has a ground-floor store
    (`storefronts`), which the `commercial` share counts."""
    b = gpd.read_parquet(JOINED, columns=["kind", "geometry"]).to_crs(UTM)
    b["kind"] = np.where(storefronts(b), "commercial", b.kind.values)
    area = shapely.area(b.geometry.values)
    geoms = b.geometry.values
    tree = shapely.STRtree(geoms)
    rows = []
    for side, col in ((1, "left"), (-1, "right")):
        curb = off[col].values[s.street.values]
        ok = s.nx.notna().values & np.isfinite(curb)
        x, y = s.x.values, s.y.values
        nx, ny = s.nx.fillna(0).values * side, s.ny.fillna(0).values * side
        a = np.stack([x + nx * curb, y + ny * curb], 1)
        e = np.stack([x + nx * (curb + HEU["building_probe_m"]), y + ny * (curb + HEU["building_probe_m"])], 1)
        ray = shapely.linestrings(np.stack([a, e], 1))
        ri, bi = tree.query(ray, predicate="intersects")
        keep = ok[ri]
        ri, bi = ri[keep], bi[keep]
        d = shapely.distance(shapely.points(x[ri], y[ri]), shapely.intersection(ray[ri], geoms[bi]))
        hit = pd.DataFrame({"i": ri, "d": d, "kind": b.kind.values[bi], "bid": bi, "area": area[bi]}).sort_values("d").drop_duplicates("i")
        r = pd.DataFrame({"i": np.arange(len(s)), "side": side, "street": s.street.values, "curb": curb, "mid": s.mid.values})
        rows.append(r.merge(hit, on="i", how="left"))
    return pd.concat(rows, ignore_index=True)


def sides(st: gpd.GeoDataFrame, off: pd.DataFrame, bl: pd.DataFrame) -> pd.DataFrame:
    """One row per segment side: curb offset, building line, sidewalk, and commercial share."""
    bl = bl[bl.mid]
    bl = bl.assign(front=(bl.d - bl.curb) <= HEU["front_max_m"])
    f = bl[bl.front]
    g = bl.groupby(["street", "side"])
    agg = pd.DataFrame({"n": g.size(), "front_share": g.front.mean()})
    gf = f.groupby(["street", "side"])
    agg["bldg_m"] = gf.d.median()
    agg["commercial"] = gf.kind.apply(lambda k: float(np.mean(k == "commercial")) if len(k) else 0.0)
    sf = f[f.kind == "commercial"].groupby(["street", "side"])
    agg["stores"] = sf.bid.nunique()
    agg["store_m2"] = sf.area.max()
    rows = []
    for side, col in ((1, "left"), (-1, "right")):
        r = pd.DataFrame({"street": np.arange(len(st)), "side": side, "curb_m": off[col].values, "pts": off.pts.values,
                          "median": off[f"median_{col}"].values if f"median_{col}" in off else False})
        rows.append(r)
    out = pd.concat(rows, ignore_index=True).merge(agg.reset_index(), on=["street", "side"], how="left")
    out["front_share"] = out.front_share.fillna(0.0)
    out["commercial"] = out.commercial.fillna(0.0)
    out["stores"] = out.stores.fillna(0).astype(int)
    out["store_m2"] = out.store_m2.fillna(0.0)
    has = out.front_share >= HEU["front_share_min"]
    out["sidewalk_m"] = np.where(has, (out.bldg_m - out.curb_m).clip(lower=1.2),
                                 config.STREET_HEURISTIC["sidewalk_fallback_m"])
    out.loc[~has, "bldg_m"] = np.nan
    return out


def parking_sides(width: np.ndarray, two_way: np.ndarray, local: np.ndarray) -> np.ndarray:
    """Parking lanes a street's curb-to-curb width leaves room for: 2, 1, or 0. The travel width a street needs is one
    9 ft lane per direction (CSH p.124), or `yield_two_way_m` on a two-way local street, where Philadelphia's narrow
    two-way streets are shared; a parking lane is 7 ft (PSES). # heuristic: the rule; its parts are sourced."""
    lane = SRC["travel_lane_min_m"]
    need = np.where(two_way, np.where(local, HEU["yield_two_way_m"], lane * HEU["lanes_two_way"]), lane)
    return np.where(width >= need + 2 * PARK_M, 2, np.where(width >= need + PARK_M, 1, 0))


def h01(*keys) -> np.ndarray:
    """A deterministic number in [0, 1) per row from integer keys (DESIGN.md 10.1: variety from hashes): murmur3's
    64-bit finaliser over the keys, combined in order."""
    def mix(h):
        h = h ^ (h >> np.uint64(33)); h = h * np.uint64(0xFF51AFD7ED558CCD)
        h = h ^ (h >> np.uint64(33)); h = h * np.uint64(0xC4CEB9FE1A85EC53)
        return h ^ (h >> np.uint64(33))
    with np.errstate(over="ignore"):
        h = np.zeros(np.broadcast(*keys).shape, dtype=np.uint64)
        for k in keys:
            h = mix(h ^ (np.asarray(k).astype(np.int64).astype(np.uint64) + np.uint64(0x9E3779B97F4A7C15)))
    return (h >> np.uint64(40)).astype(np.float64) / float(1 << 24)


def corners(st: gpd.GeoDataFrame, off: pd.DataFrame, walk: pd.Series) -> pd.DataFrame:
    """For each side and each end of a segment, the distance along it from the end's node to the point of curvature,
    where the cross street on that side meets it (`pc_m`); NaN where the node has no cross street on that side (a bend,
    or the middle of a street split in two). And how far past the point of curvature the crosswalk across the segment
    ends (`xw_m`, negative short of it): the crosswalk is the cross street's sidewalk carried across, `walk` wide (by street and side), and a marked one (classes 2 to 4, as the street places mark them)
    at least the marked band's width."""
    lines = st.geometry.values
    lines = np.array([shapely.get_parts(g)[0] if g.geom_type == "MultiLineString" else g for g in lines])
    coords = [shapely.get_coordinates(g) for g in lines]
    curb = pd.concat([pd.Series(off.left.values, index=pd.MultiIndex.from_arrays([np.arange(len(off)), np.full(len(off), 1)])),
                      pd.Series(off.right.values, index=pd.MultiIndex.from_arrays([np.arange(len(off)), np.full(len(off), -1)]))])
    legs = []   # one per segment end: node, street, end (0 start, 1 end), outward unit vector
    for i, c in enumerate(coords):
        for end, (p, q) in ((0, (c[0], c[1])), (1, (c[-1], c[-2]))):
            v = q - p
            n = np.hypot(*v)
            if n > 0:
                legs.append((st.fnode_.iat[i] if end == 0 else st.tnode_.iat[i], i, end, v[0] / n, v[1] / n))
    L = pd.DataFrame(legs, columns=["node", "street", "end", "ux", "uy"])
    L["ang"] = np.arctan2(L.uy, L.ux)
    lo, hi = np.radians(HEU["corner_angle_deg"])
    r = SRC["corner_radius_m"]
    cross_w = config.STREET_HEURISTIC["crosswalk_width_m"]
    L["cls"] = st["class"].values[L.street]
    L["code"] = st.st_code.fillna(-1).astype(int).values[L.street]
    sig = set(SUP_H["signal_classes"])
    out = []
    for node, g in L.groupby("node"):
        if len(g) < 3:      # a bend or a split street: no corner
            continue
        g = g.sort_values("ang")
        a = g.ang.values
        signal = g[g.cls.isin(sig)].code.nunique() >= 2
        for k in range(len(g)):
            row = g.iloc[k]
            # heuristic: the approach is controlled unless its street outranks every other street at the node
            crossing = g[g.code != row.code].cls
            ctrl = bool(signal or crossing.empty or row.cls >= crossing.min())
            # Walking out along the leg, its left side faces the next leg counter-clockwise, its right side the previous.
            for side, j in ((1, (k + 1) % len(g)), (-1, (k - 1) % len(g))):
                other = g.iloc[j]
                th = (a[j] - a[k]) * side % (2 * np.pi)
                th = float(np.clip(th, lo, hi))
                # A leg's side in the leg's own direction: an end-0 leg runs out from the node along the segment, so its
                # left is the segment's left; an end-1 leg runs against the segment, so its left is the segment's right.
                own = side if row.end == 0 else -side
                oth = -side if other.end == 0 else side
                o_i = curb.get((row.street, own), np.nan)
                o_j = curb.get((other.street, oth), np.nan)
                d = (o_j + o_i * np.cos(th)) / np.sin(th) + r / np.tan(th / 2)
                w = walk.get((other.street, oth), config.STREET_HEURISTIC["sidewalk_fallback_m"])
                if row.cls <= 4:
                    w = max(w, cross_w)
                # the crosswalk's far edge: the cross street's building line carried across, where it meets this curb
                xf = (o_j + w + o_i * np.cos(th)) / np.sin(th)
                out.append((row.street, own, row.end, d, xf - d, ctrl))
    return pd.DataFrame(out, columns=["street", "side", "end", "pc_m", "xw_m", "ctrl"])


def curb_lines(st: gpd.GeoDataFrame, xs: pd.DataFrame) -> pd.DataFrame:
    """Each side's straight curb between its two points of curvature, offset from the centreline, in scene metres."""
    to_ll = Transformer.from_crs(UTM, config.CRS_OUT, always_xy=True)
    geoms, s0, s1 = [], [], []
    for r in xs.itertuples():
        g = st.geometry.iat[r.street]
        g = shapely.get_parts(g)[0] if g.geom_type == "MultiLineString" else g
        length = g.length
        a = 0.0 if np.isnan(r.pc0) else float(np.clip(r.pc0, 0.0, length))
        b = length - (0.0 if np.isnan(r.pc1) else float(np.clip(r.pc1, 0.0, length)))
        if b - a < 1.0 or not np.isfinite(r.curb_m):
            geoms.append(None); s0.append(a); s1.append(b)
            continue
        part = shapely.ops.substring(g, a, b)
        if part.geom_type != "LineString":
            geoms.append(None); s0.append(a); s1.append(b)
            continue
        cl = part.offset_curve(r.side * r.curb_m)      # offset_curve: positive is left
        c = shapely.get_coordinates(cl)
        lon, lat = to_ll.transform(c[:, 0], c[:, 1])
        x, y = lonlat_to_scene(np.asarray(lon), np.asarray(lat))
        geoms.append(np.round(np.column_stack([x, y]), 2).ravel().tolist())
        s0.append(a); s1.append(b)
    xs = xs.assign(s0=s0, s1=s1, line=geoms)
    return xs


def run() -> None:
    st, s = load()
    cars = cars_one_way()
    st["oneway"] = [cars.get(int(i), o) for i, o in zip(st.seg_id.values, st.oneway.values)]
    keep = st["class"].isin(config.STREETS_CLASSES).values
    off = curb_offsets(st, s)
    print(f"streets: {keep.sum():,} segments of classes {config.STREETS_CLASSES}; "
          f"{(off.pts[keep] >= config.STREET_WIDTH_MIN_POINTS).mean():.0%} with measured curbs")
    bl = building_lines(s[keep[s.street.values]], off)
    xs = sides(st, off, bl)
    c = corners(st, off, xs.set_index(["street", "side"]).sidewalk_m)
    xs = xs[keep[xs.street.values]].reset_index(drop=True)
    for end in (0, 1):
        e = c[c.end == end].drop(columns="end").rename(columns={"pc_m": f"pc{end}", "xw_m": f"xw{end}", "ctrl": f"ctrl{end}"})
        xs = xs.merge(e, on=["street", "side"], how="left")
    # width and parking lanes per segment, then which side takes a lone lane (by street, so a street keeps its side)
    wid = off.left + off.right
    seg = st.assign(width_m=wid.values)
    xs["seg_id"] = seg.seg_id.values[xs.street]
    xs["class"] = seg["class"].values[xs.street]
    xs["oneway"] = seg.oneway.values[xs.street]
    xs["st_code"] = seg.st_code.fillna(0).astype(int).values[xs.street]
    xs["width_m"] = seg.width_m.values[xs.street]
    n = parking_sides(xs.width_m.values, xs.oneway.values == "B", xs["class"].values == 5)
    lone = np.where(h01(xs.st_code.values) < 0.5, 1, -1)
    # no parking lane along a divided road's paved or painted median (pipeline/divided.py curb_sides): a lone lane
    # goes to the curb side
    med = xs["median"].fillna(False).astype(bool).values
    med_side = pd.Series(np.where(med, xs.side.values, 0)).groupby(xs.street.values).transform("sum").values
    lone = np.where(med_side != 0, -med_side, lone)
    xs["parking"] = ((n == 2) | ((n == 1) & (xs.side.values == lone))) & ~med
    # no parking lane on the side an at-grade ramp runs along, its lane against the street's edge (pipeline/ramp_merge.py)
    from .ramp_merge import street_sides         # noqa: PLC0415
    rs = street_sides()
    on_ramp = np.array([(int(a), int(b)) in rs for a, b in zip(xs.seg_id.values, xs.side.values)], dtype=bool)
    print(f"  ramp merges: {int((on_ramp & xs.parking.values).sum()):,} sides lose their parking lane to a ramp beside them")
    xs["parking"] = xs.parking.values & ~on_ramp
    # the corner clearance: 20 ft from the crosswalk (75 Pa.C.S. 3353(a)(2)(iii)), measured from the point of curvature
    # along the straight curb (`xw`: where the crosswalk ends past it); `clear_pc`, PSES's drawing of 20 ft from the
    # point of curvature, for the calibration's comparison
    for end in (0, 1):
        has = xs[f"pc{end}"].notna()
        xs[f"xw{end}"] = np.where(has, xs[f"xw{end}"].fillna(0.0), 0.0)
        xs[f"clear{end}"] = np.where(has, np.clip(xs[f"xw{end}"] + DAYLIGHT_M, 0.0, None), 0.0)
        xs[f"clear_pc{end}"] = np.where(has, DAYLIGHT_M, 0.0)
    xs = curb_lines(st, xs)
    xs = xs[xs.line.notna()].reset_index(drop=True)
    iv, ledger, per, dropped = supply(xs)
    iv_pc, ledger_pc, per_pc, _ = supply(xs.assign(clear0=xs.clear_pc0, clear1=xs.clear_pc1, xw0=0.0, xw1=0.0))
    xs["n_step"] = list(per)
    xs["n_step_pc"] = list(per_pc)
    xs["legal_pc"] = [[round(float(v), 2) for ab in v_ for v in ab] for v_ in iv_pc]
    xs["legal"] = [[round(float(v), 2) for ab in v_ for v in ab] for v_ in iv]    # flat [a0, b0, a1, b1, ...]
    xs[BIKE_COLS] = bike_lanes(xs).values
    xs = xs.astype({"bike_m": float, **{c: bool for c in BIKE_COLS[2:]}})
    # a side parks only where step 6 left the lane (a bike lane can take it)
    xs["parking_sq"] = xs.parking.values & ~dropped
    out = xs[["seg_id", "side", "class", "oneway", "st_code", "width_m", "curb_m", "pts", "parking", "sidewalk_m",
              "bldg_m", "front_share", "commercial", "stores", "store_m2", "s0", "s1", "xw0", "xw1", "clear0", "clear1", "line", "legal",
              "n_step", "legal_pc", "n_step_pc", *BIKE_COLS, "parking_sq"]]
    out.to_parquet(OUT)
    summary(out, ledger, ledger_pc)


SPACE_M = config.STREET_SOURCED["parking_space_m"][0]


def n_spaces(iv) -> int:
    return int(sum((b - a) // SPACE_M for a, b in iv if b > a))


def cut(iv: list, a: float, b: float) -> list:
    """Intervals less [a, b]."""
    out = []
    for x, y in iv:
        if b <= x or a >= y:
            out.append((x, y))
            continue
        if a > x:
            out.append((x, a))
        if b < y:
            out.append((b, y))
    return out


def to_scene(lon, lat) -> np.ndarray:
    x, y = lonlat_to_scene(np.asarray(lon, float), np.asarray(lat, float))
    return np.column_stack([x, y])


def on_curbs(lines: np.ndarray, pts: np.ndarray, max_m: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """For each point (scene metres), the nearest curb line within max_m: point index, line index, distance along it."""
    tree = shapely.STRtree(lines)
    geoms = shapely.points(pts)
    (pi, li) = tree.query_nearest(geoms, max_distance=max_m)
    return pi, li, shapely.line_locate_point(lines[li], geoms[pi])


@functools.lru_cache(maxsize=1)
def bus_stops() -> pd.DataFrame:
    import io
    import zipfile
    z = zipfile.ZipFile(config.GTFS_FILE)
    b = zipfile.ZipFile(io.BytesIO(z.read("google_bus.zip")))
    s = pd.read_csv(io.BytesIO(b.read("stops.txt")))
    s = s[s.location_type.fillna(0) == 0]
    tag = s.stop_name.str.extract(r" - (\w+)\s*$")[0]
    s["kind"] = np.where(tag == "FS", "far", np.where(tag.isin(["MBFS", "MBNS"]), "mid", "near"))
    return s


BIKE_COLS = ["bike", "bike_m", "bike_two_way", "bike_rev", "bike_centre", "bike_dotted", "sharrow"]


@functools.lru_cache(maxsize=1)
def bike_records() -> pd.DataFrame:
    """The City Bike Network by centreline segment. A record whose segment the City has since split or renumbered goes
    to the segments of its street that have no record and whose middle lies within `bike_orphan_m` of its line, its
    side turned over where the new segment is drawn the other way."""
    b = gpd.read_file(RAW / "bike_network.geojson").to_crs(UTM)
    s = read_streets(columns=["seg_id", "stname", "oneway"]).to_crs(UTM).drop_duplicates("seg_id").set_index("seg_id")
    b["seg_id"] = b.seg_id.astype(int)
    b["oneway"] = b.seg_id.map(s.oneway)
    free = s[~s.index.isin(b.seg_id)]
    free = free[free.geometry.notna()]
    mids = free.geometry.interpolate(0.5, normalized=True)
    more = []
    for r in b[b.oneway.isna() & b.geometry.notna()].itertuples():
        word = str(r.st_name).split()[:1]
        for k in mids.sindex.query(r.geometry.buffer(SUP_H["bike_orphan_m"]), predicate="intersects"):
            if not word or word[0] not in str(free.stname.values[k]).split():
                continue
            g = free.geometry.values[k]
            a, z = (r.geometry.project(shapely.Point(g.coords[e])) for e in (0, -1))
            d = {c: getattr(r, c) for c in ("bikewaytyp", "grouping", "bikeflow", "bikeside", "pavingyear", "change")}
            if z < a and free.oneway.values[k] == "B":
                d["bikeside"] = {"Right": "Left", "Left": "Right"}.get(r.bikeside, r.bikeside)
            more.append({"seg_id": int(free.index[k]), "oneway": free.oneway.values[k], **d})
    keep = b[b.oneway.notna()][["seg_id", "oneway", "bikewaytyp", "grouping", "bikeflow", "bikeside", "pavingyear", "change"]]
    return pd.concat([pd.DataFrame(keep), pd.DataFrame(more, columns=keep.columns)], ignore_index=True)


def bike_corrections() -> dict[int, tuple[int, ...]]:
    """data/manual/road_markings.yaml `bike_sides`: seg_id -> the sides (+1 left, -1 right of the drawn line) that have
    the lane, where the City's record is wrong or gives none."""
    import yaml
    from .paths import MANUAL
    d = yaml.safe_load((MANUAL / "road_markings.yaml").read_text(encoding="utf-8")).get("bike_sides") or []
    sides = {"left": (1,), "right": (-1,), "both": (1, -1)}
    return {int(i): sides[e["side"]] for e in d for i in e["segs"]}


def cars_one_way() -> dict[int, str]:
    """road_markings.yaml `bike_sides` `cars`: seg_id -> the way cars run (FT with the drawn line, TF against it) where
    a bike lane took the other direction and the City's centreline still has the street two-way."""
    import yaml
    from .paths import MANUAL
    d = yaml.safe_load((MANUAL / "road_markings.yaml").read_text(encoding="utf-8")).get("bike_sides") or []
    return {int(i): e["cars"] for e in d if "cars" in e for i in e["segs"]}


def record_sides(oneway: str, kind: str, grouping: str, side: str, flow: str,
                 fixed: tuple[int, ...] | None = None) -> list[tuple[int, bool]]:
    """Where a Bike Network record's lanes are: (side, reversed) pairs, side +1 left and -1 right of the drawn line,
    `reversed` where the lane's riders run against the drawn direction. `grouping` "one-way, both sides" is a lane each
    way on a two-way street, whatever `bikeside` says; painted lanes are never one two-way track, so theirs is too. On a
    one-way street Both is one lane, at traffic's right, unless `bikeflow` is Both: then a second, against traffic, at
    its left. A sharrow with no side is in each direction's right-hand lane. `fixed`: the sides by hand."""
    if oneway == "B":
        if fixed is None:
            if "both sides" in grouping or side == "Both" or (kind == "painted" and grouping.startswith("two-way")) or \
                    (kind == "sharrow" and side not in ("Right", "Left")):
                fixed = (1, -1)
            else:
                fixed = {"Right": (-1,), "Left": (1,)}.get(side, ())
        return [(sd, sd == 1) for sd in fixed]           # right-hand traffic: the left side's runs against the line
    right = -1 if oneway != "TF" else 1                  # the drawn line's side at the driver's right
    against = oneway == "TF"
    if fixed is not None:
        return [(sd, against != (flow == "Contra")) for sd in fixed]
    if side == "Both" and flow == "Both":
        return [(right, against), (-right, not against)]
    if side == "Both" or (kind == "sharrow" and side not in ("Right", "Left")):
        return [(right, against)]
    sd = {"Right": right, "Left": -right}.get(side)
    return [] if sd is None else [(sd, against != (flow == "Contra"))]


def bike_lanes(xs: pd.DataFrame) -> pd.DataFrame:
    """Per side of `xs` (columns BIKE_COLS): `bike`, the lane's kind ("painted", "separated", "bus", or "" for none in
    the roadway); `bike_m`, the roadway it takes, its buffer included (a Bus/Bike lane takes the curb lane, not a
    width); `bike_two_way`, one track for both directions; `bike_rev`, its riders run against the drawn direction;
    `bike_centre`, it runs beside the street's middle and not at the curb (American Street: lanes on traffic's left on
    both sides); `bike_dotted`, an advisory lane; and `sharrow`, shared lane markings on this side."""
    S = config.STREET_SOURCED
    fixed = bike_corrections()
    rank = {"": 0, "painted": 1, "separated": 2, "bus": 3}
    none = {"bike": "", "bike_m": 0.0, "bike_two_way": False, "bike_rev": False, "bike_centre": False,
            "bike_dotted": False, "sharrow": False}
    at: dict[tuple[int, int], dict] = {}
    for r in bike_records().itertuples():
        t, g = r.bikewaytyp, str(r.grouping)
        centre = t == "Raised Separated Bike Lane" and "both sides" in g and r.bikeside == "Left"
        if t in SUP_H["bike_curb_lane"]:
            kind = "bus"
        elif t in SUP_H["bike_in_roadway"] or centre:
            kind = "separated" if "Separated" in t else "painted"
        elif t == "Sharrow":
            kind = "sharrow"
        else:
            continue
        two = kind == "separated" and g.startswith("two-way")
        lane = S["bike_two_way_m" if two else "bike_lane_m"][0]
        for sd, rev in record_sides(r.oneway, kind, g, r.bikeside, r.bikeflow, fixed.get(r.seg_id)):
            d = at.setdefault((r.seg_id, sd), dict(none))
            if kind == "sharrow":
                d["sharrow"] = True
                if not d["bike"]:
                    d["bike_rev"] = rev
            elif rank[kind] > rank[d["bike"]]:
                d.update(bike=kind, bike_two_way=two, bike_rev=rev, bike_centre=centre, bike_dotted=t.startswith("Advisory"),
                         bike_m=0.0 if kind == "bus" else lane + (SUP_H["bike_separated_buffer_m"] if kind == "separated" else 0.0))
    out = pd.DataFrame([at.get(k, none) for k in zip(xs.seg_id.astype(int), xs.side.astype(int))], columns=BIKE_COLS)
    out["sharrow"] &= out.bike == ""
    return out


@functools.lru_cache(maxsize=1)
def garages() -> pd.DataFrame:
    o = pd.read_csv(config.OPA_RECORDS, usecols=["the_geom", "garage_spaces", "year_built", "category_code_description"], low_memory=False)
    yb = pd.to_numeric(o.year_built, errors="coerce")
    keep = (o.garage_spaces.fillna(0) > 0) & (yb >= SUP_H["garage_front_from_year"]) & \
        o.category_code_description.isin(["SINGLE FAMILY", "MULTI FAMILY"]) & o.the_geom.notna()
    at = shapely.from_wkb(o.the_geom[keep].values)
    return pd.DataFrame({"lon": shapely.get_x(at), "lat": shapely.get_y(at)})


def supply(xs: pd.DataFrame) -> tuple[list, list, np.ndarray, np.ndarray]:
    """Each side's legal parking stretches (metres along its curb line), after each removal in turn
    (BASIS says what each rests on); the citywide count of 20 ft spaces after each; each side's
    count after each (sides x steps, for the calibration against hand counts); and whether a bike lane took the
    side's parking lane (step 6)."""
    lines = np.array([shapely.LineString(np.array(v).reshape(-1, 2)) for v in xs.line])
    L = shapely.length(lines)
    c0, c1 = xs.clear0.values, xs.clear1.values
    iv = [[(c0[i], L[i] - c1[i])] if L[i] - c1[i] > c0[i] else [] for i in range(len(xs))]
    per = []
    ledger = [("Every side of every street parks, outside the 20 ft corner clearances", sum(map(n_spaces, iv)))]
    per.append([n_spaces(v) for v in iv])

    park = xs.parking.values
    iv = [v if park[i] else [] for i, v in enumerate(iv)]
    ledger.append(("1. Parking lanes only where the width leaves room (one side or none on narrow streets)", sum(map(n_spaces, iv))))
    per.append([n_spaces(v) for v in iv])

    # right-hand traffic: the curb lane's traffic runs with the segment on its right side (-1) of a two-way street
    ow = xs.oneway.values
    flow = np.where(ow == "FT", 1, np.where(ow == "TF", -1, np.where(xs.side.values == 1, -1, 1)))
    # measured from the crosswalk's far edge, as the clearance is (`xw`, from the point of curvature)
    ap = SUP_S["approach_m"]
    x0, x1 = xs.xw0.values, xs.xw1.values
    for i in range(len(xs)):
        if flow[i] == 1 and c1[i] > 0 and xs.ctrl1.iat[i] is True:
            iv[i] = cut(iv[i], L[i] - x1[i] - ap, L[i])
        if flow[i] == -1 and c0[i] > 0 and xs.ctrl0.iat[i] is True:
            iv[i] = cut(iv[i], 0, x0[i] + ap)
    ledger.append(("2. 30 ft on the approach to a stop sign or signal (controls by the rule in config)", sum(map(n_spaces, iv))))
    per.append([n_spaces(v) for v in iv])

    s = bus_stops()
    pi, li, at = on_curbs(lines, to_scene(s.stop_lon.values, s.stop_lat.values), SUP_H["bus_stop_max_m"])
    kind = s.kind.values[pi]
    zone = SUP_S["bus_zone_m"]
    n_stop = 0
    for k, i, a in zip(kind, li, at):
        n_stop += 1
        if k == "mid":
            iv[i] = cut(iv[i], a - zone["mid"] / 2, a + zone["mid"] / 2)
        elif a < L[i] / 2:
            iv[i] = cut(iv[i], 0, zone[k])
        else:
            iv[i] = cut(iv[i], L[i] - zone[k], L[i])
    ledger.append((f"3. Bus stops: {n_stop:,} SEPTA stops on a curb line, 90, 100, or 150 ft each", sum(map(n_spaces, iv))))
    per.append([n_spaces(v) for v in iv])

    every, hm = SUP_H["hydrant_every_m"], SUP_S["hydrant_m"]
    key = xs.seg_id.values * 2 + (xs.side.values > 0)
    for i in range(len(xs)):
        n = int(L[i] / every + h01(key[i], 7)[()])
        for j in range(n):
            p = L[i] * h01(key[i], 11, j)[()]
            iv[i] = cut(iv[i], p - hm, p + hm)
    ledger.append(("4. Hydrants: one per 285 m of side, 15 ft each way", sum(map(n_spaces, iv))))
    per.append([n_spaces(v) for v in iv])

    g = garages()
    pi, li, at = on_curbs(lines, to_scene(g.lon.values, g.lat.values), SUP_H["parcel_curb_max_m"])
    apron = SUP_H["apron_m"]
    for i, a in zip(li, at):
        iv[i] = cut(iv[i], a - apron / 2, a + apron / 2)
    ledger.append((f"5. Driveways: {len(li):,} front garages (OPA, built 1945 or later), a 10 ft cut each", sum(map(n_spaces, iv))))
    per.append([n_spaces(v) for v in iv])

    bl = bike_lanes(xs)
    drop = lane_takes_parking(xs, bl.bike_m.values, bl.bike.values == "bus", parked_by_photo())
    iv = [[] if drop[i] else v for i, v in enumerate(iv)]
    ledger.append((f"6. Bike lanes: {int(drop.sum()):,} sides lose the parking lane to a bike lane (City Bike Network)",
                   sum(map(n_spaces, iv))))
    per.append([n_spaces(v) for v in iv])
    return iv, ledger, np.array(per).T, drop


PHOTO_SIDES = MANUAL / "parked_photo_sides.csv"


@functools.lru_cache(maxsize=1)
def parked_by_photo() -> frozenset[tuple[int, int]]:
    """(seg_id, side) of the sides where our look at the City's 2025 aerial photos found cars parked along the curb
    where a rule would leave them out (docs/parked_cars.md section 1)."""
    d = pd.read_csv(PHOTO_SIDES)
    d = d[d.cars == "parked"]
    return frozenset(zip(d.seg_id.astype(int), d.side.astype(int)))


def lane_takes_parking(xs: pd.DataFrame, bw: np.ndarray, bus: np.ndarray, seen: frozenset = frozenset()) -> np.ndarray:
    """Which sides lose their parking lane to bike lanes `bw` metres wide in the roadway (Bus/Bike lanes `bus` take
    the curb lane outright): where the width left after the lanes holds fewer parking lanes than the street has, the
    bike side's parking goes first, then the other side's (`parking_sides`). A side where the photos show parked cars
    (`seen`, from `parked_by_photo`) keeps its lane whatever the width says, and the other side gives its own up first."""
    keep = np.array([(int(a), int(b)) in seen for a, b in zip(xs.seg_id.values, xs.side.values)], dtype=bool)
    park = xs.parking.values
    seg = xs.seg_id.values
    width_left = xs.width_m.values - pd.Series(bw).groupby(seg).transform("sum").values
    room = parking_sides(width_left, xs.oneway.values == "B", xs["class"].values == 5)
    drop = np.zeros(len(xs), bool)
    for _, ix in pd.Series(np.arange(len(xs))).groupby(seg):
        ix = ix.values
        parked = [i for i in ix if park[i]]
        k = len(parked) - int(room[ix[0]])
        for i in sorted((i for i in parked if not keep[i]), key=lambda i: -bw[i])[:max(k, 0)]:
            drop[i] = True
    return drop | (bus & park)




def flow_of(xs: pd.DataFrame) -> np.ndarray:
    """The traffic's direction along each side's drawn line: 1 with it, -1 against it."""
    ow = xs.oneway.values
    return np.where(ow == "FT", 1, np.where(ow == "TF", -1, np.where(xs.side.values == 1, -1, 1)))


# What each step of `supply` rests on: measured from data, a distance from a source, or a proxy (# heuristic).
BASIS = [
    "corners from the centreline network, 10 ft radius (handbook); 20 ft from the crosswalk (law), the cross street's "
    "sidewalk carried across",
    "measured curb-to-curb width; 7 ft parking and 9 ft travel lanes (sourced); 14 ft two-way local street (heuristic)",
    "30 ft by law; which corners have a stop sign or signal is a proxy by street class (heuristic), no control layer",
    "measured: SEPTA GTFS stop positions; zone lengths from the Streets Engineering Standards",
    "proxy: one hydrant per 285 m of side, placed by hash (heuristic); no hydrant layer used",
    "proxy: OPA front garages built 1945 or later, 10 ft each (heuristic); no curb-cut layer",
    "measured: City Bike Network lanes by side; lane width from the Streets Engineering Standards, buffer (heuristic)",
]


def summary(x: pd.DataFrame, ledger: list, ledger_pc: list) -> None:
    """Print the distributions and write reports/streets.md."""
    ln = x.s1 - x.s0
    lines = [
        "# The street's cross-sections, by rule",
        "",
        "Generated by `uv run pipeline streets` (`pipeline/streets.py`). Do not edit by hand.",
        "",
        f"{len(x):,} street sides of classes {list(config.STREETS_CLASSES)}, {ln.sum() / 1000:,.0f} km of straight curb "
        f"between corners.",
        "",
        "| class | curb km | with a parking lane | median width (m) |",
        "|---|---|---|---|",
    ]
    for k, g in x.groupby("class"):
        w = g.s1 - g.s0
        lines.append(f"| {k} | {w.sum() / 1000:,.0f} | {np.average(g.parking, weights=w):.0%} | {g.width_m.median():.1f} |")
    lines += [
        "",
        f"A building line stands within {config.STREETS_HEURISTIC['front_max_m']:.0f} m of the curb along "
        f"{np.average(x.bldg_m.notna(), weights=ln):.0%} of the curb length. Sidewalk width, where it is measured to "
        f"a building line, p25 / median / p75: "
        + " / ".join(f"{v:.1f}" for v in x.sidewalk_m[x.bldg_m.notna()].quantile([.25, .5, .75])) + " m.",
        "",
        f"Corners: {(x.clear0 > 0).sum() + (x.clear1 > 0).sum():,} side ends carry the 20 ft clearance. The crosswalk's "
        f"far edge lies past the point of curvature by, p25 / median / p75: "
        + " / ".join(f"{v:.1f}" for v in pd.concat([x.xw0[x.clear0 > 0], x.xw1[x.clear1 > 0]]).quantile([.25, .5, .75])) + " m (negative: short of it).",
        "",
        "## Legal curb parking: the rule's count after each removal",
        "",
        "20 ft spaces cut from each side's legal stretches (`pipeline/streets.py` `supply`; the parameters "
        "and their sources are `config.STREETS_SUPPLY_*`). These are the "
        "rule's counts, not an estimate of the city's legal spaces: the rule is checked on commercial corridors and one "
        "junction but not yet on the residential streets that hold most of the "
        "curb. ",
        "",
        "| step | what it rests on | spaces |",
        "|---|---|---|",
    ] + [f"| {name} | {BASIS[i]} | {n:,} |" for i, (name, n) in enumerate(ledger)] + [
        "",
        f"Measured as the Philadelphia Streets Engineering Standards draw the clearance, 20 ft from the point of "
        f"curvature rather than from the crosswalk, the rule counts {ledger_pc[-1][1]:,} after step 6.",
        "",
        "Signed no-parking and loading zones are not removed: no layer of them is used yet.",
        "",
        "The figure of about 443,000 on-street spaces (Inquirer, 2018) is not a count: its source assigned 25% of "
        "every non-highway street side to parking (Scharnhorst, *Quantified Parking*, 2018, Appendix B).",
    ]
    (REPORTS / "streets.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[6:]))


if __name__ == "__main__":
    run()
