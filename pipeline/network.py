"""Streets, rail, water, parks and land with dates (DESIGN.md section 7).

Outputs in data/scene/: roads.*, rail.*, water.*, parks.*, land.* and reports/ohm_coverage.md.
"""
from __future__ import annotations

from collections import defaultdict
import io
import json
import math
import re
import time
import zipfile

import geopandas as gpd
import mapbox_vector_tile
import numpy as np
import pandas as pd
import requests
import shapely
import yaml
from shapely.geometry import LineString, box
from shapely.ops import substring

from . import config, divided, hand_roads, wall_fit, width_tapers
from .fill import fill_start
from .binio import lonlat_to_scene, write_layer
from .geom import exterior_rings, paths, to_scene_xy, triangulate, tris_as_polygons
from .paths import MANUAL, RAW, REPORTS, SCENE

UA = {"User-Agent": "open-philly-pipeline/1.0 (open-source research project)"}


# ---------------------------------------------------------------------------
# Streets
# ---------------------------------------------------------------------------

def _match_rule(streets: gpd.GeoDataFrame, rule: dict) -> np.ndarray:
    m = rule["match"]
    sel = np.ones(len(streets), dtype=bool)
    if "st_name" in m:
        sel &= streets.st_name.values == m["st_name"].upper()
    if "st_type" in m:
        sel &= streets.st_type.values == m["st_type"].upper()
    if "stname_regex" in m:
        rx = re.compile(m["stname_regex"], re.I)
        sel &= np.array([bool(rx.search(s or "")) for s in streets.stname.values])
    if "class" in m:
        sel &= streets["city_class" if "city_class" in streets else "class"].values == int(m["class"])
    if "bbox" in rule:
        b = box(*rule["bbox"])
        sel &= streets.geometry.to_crs(config.CRS_OUT).intersects(b).values
    return sel


EXPY_CLASSES = {1, 6}   # expressway and ramp (scene codes, pipeline/centerline.py)


def expressway_starts(streets: gpd.GeoDataFrame) -> np.ndarray:
    """Opening year of each expressway or ramp segment, NaN for other streets: its rule in road_dates.yaml, else
    `expressway_default_start` (the same years date_streets gives them)."""
    rules = yaml.safe_load((MANUAL / "road_dates.yaml").read_text())
    expy = streets["class"].isin(EXPY_CLASSES).values
    start = np.where(expy, float(rules.get("expressway_default_start", 1960)), np.nan)
    for rule in rules["rules"]:
        sel = _match_rule(streets, rule) & expy
        start[sel] = float(rule["start"])
    return start


def date_streets(streets: gpd.GeoDataFrame, blocks: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, list[str]]:
    streets = streets.copy()
    # adjacency rule: earliest first_built among blocks within 10 ft
    tree = shapely.STRtree(blocks.geometry.values)
    pairs = tree.query(streets.geometry.values, predicate="dwithin", distance=10.0)
    fb = fill_start(blocks.first_built.values)  # streets open when their block starts to fill
    start = np.full(len(streets), float(config.DEFAULT_FIRST_BUILT))
    conf = np.zeros(len(streets), dtype="uint8")
    if len(pairs[0]):
        df = pd.DataFrame({"s": pairs[0], "fb": fb[pairs[1]]}).groupby("s").fb.min()
        start[df.index.values] = df.values
        conf[df.index.values] = 1
    # expressways and ramps never inherit block dates
    expy = streets["class"].isin(EXPY_CLASSES).values
    rules = yaml.safe_load((MANUAL / "road_dates.yaml").read_text())
    start[expy] = float(rules.get("expressway_default_start", 1960))
    conf[expy] = 0
    group = np.full(len(streets), -1, dtype="int32")
    named: list[str] = []
    for rule in rules["rules"]:
        sel = _match_rule(streets, rule)
        if not sel.any():
            print(f"  road rule {rule.get('id')}: no segments matched")
            continue
        s0 = float(rule["start"])
        # pre-grid roads: the rule gives an upper bound on first appearance; keep the earlier of rule and adjacency
        start[sel] = np.where(expy[sel], s0, np.minimum(start[sel], s0)) if rule.get("id", "").startswith(("i95", "vine", "schuylkill", "woodhaven", "benjamin-franklin-bridge", "betsy", "walt", "tacony")) else np.minimum(start[sel], s0)
        # `exact`: a road cut through blocks already built (a parkway) opens at its own date, not at its blocks'
        if expy[sel].any() or "stname_regex" in rule["match"] or rule.get("exact"):
            start[sel] = s0
        conf[sel] = 2 if rule.get("status") == "verified" else 1
        if rule.get("id"):
            group[sel] = len(named)
            named.append(rule["id"])
    streets["deck_w"] = bridge_starts(streets, start, conf)
    streets["start"] = start
    streets["end"] = config.FOREVER
    streets["conf"] = conf
    streets["group"] = group
    return streets, named


def bridge_starts(streets: gpd.GeoDataFrame, start: np.ndarray, conf: np.ndarray) -> np.ndarray:
    """A street over one of the city streets' bridges (data/manual/street_bridges/, tools/make_street_bridges.py)
    opens with the first bridge on that line, not with its blocks: neither before it (a street floating over the
    river) nor after it. A segment is on the bridge when most of its length lies along a deck's line. Returns each
    segment's bridge deck width (NaN off the bridges): the street on a bridge is drawn to its deck, whose width the
    LiDAR measured, so the pieces the centerline cuts a bridge into match (export_streets)."""
    deck_w = np.full(len(streets), np.nan)
    folder = MANUAL / "street_bridges"
    if not folder.exists():
        return deck_w
    geom = streets.geometry.to_crs(config.CRS_WORK)   # feet
    tree = shapely.STRtree(geom.values)
    n = 0
    for f in sorted(folder.glob("*.geojson")):
        decks = [x for x in json.loads(f.read_text(encoding="utf-8"))["features"]
                 if x["properties"].get("form") == "bridge_deck" and x["properties"]["part"].startswith("deck")]
        if not decks:
            continue
        y0 = min(float(x["properties"]["start_year"]) for x in decks)
        w = float(next(x for x in decks if float(x["properties"]["end_year"]) > 9000)["properties"]["width_m"])
        line = gpd.GeoSeries([shapely.geometry.shape(decks[0]["geometry"])], crs="EPSG:4326").to_crs(config.CRS_WORK).iloc[0]
        zone = line.buffer(config.STREET_BRIDGE["street_on_deck_m"] / 0.3048006)
        for i in tree.query(zone, predicate="intersects"):
            g = geom.values[i]
            if g.length > 0 and g.intersection(zone).length >= 0.5 * g.length:
                start[i], conf[i], deck_w[i] = y0, 2, w
                n += 1
    print(f"  street bridges: {n} street segments dated from their bridge's first year")
    return deck_w


def street_widths(keep: gpd.GeoDataFrame) -> np.ndarray:
    """Each segment's drawn width (m): its measured curb-to-curb width (data/raw/street_widths.parquet, from
    tools/curb_coverage.py) where the curbs measure it, else the width for its class (DESIGN.md 7)."""
    cls = keep["class"].values.astype(int)
    width = np.array([config.STREET_WIDTH_M.get(c, 6.0) for c in cls], dtype="float64")
    path = RAW / "street_widths.parquet"
    if not path.exists():
        print("  street widths: data/raw/street_widths.parquet missing (tools/curb_coverage.py widths); widths by class")
        return width
    w = pd.read_parquet(path).set_index("seg_id")
    # the width as measured, across a divided road's median where the probe crossed it: divided_widths takes the
    # median off (pipeline/divided.py), so the curb tool's own `width_own_m` is not read here
    w = w[w.points >= config.STREET_WIDTH_MIN_POINTS].width_m
    measured = keep["seg_id"].map(w).values.astype("float64")
    use = ~np.isnan(measured) & ~np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES))
    lo, hi = config.STREET_WIDTH_RANGE_M
    width[use] = np.clip(measured[use], lo, hi)
    print(f"  street widths: {use.mean():.0%} of segments measured; median {np.median(width):.1f} m")
    return highway_lanes(keep, divided_widths(keep, width, use))


def lanes_width(lanes: np.ndarray, cls: np.ndarray) -> np.ndarray:
    """An expressway's or a ramp's width from its lane count: lanes x lane_m plus a shoulder each side (config
    STREET_LANES, # heuristic); NaN where the count is NaN."""
    L = config.STREET_LANES
    sh = np.array([L["shoulder_m"].get(int(c), 0.0) for c in cls], dtype="float64")
    return np.asarray(lanes, dtype="float64") * L["lane_m"] + 2 * sh


def twin_overlap_cut(width: np.ndarray, floor: np.ndarray, tw: pd.DataFrame) -> np.ndarray:
    """Each carriageway's width less what it overlaps its twin by (a pair's strips meet halfway between their
    centrelines, `tw.sep_m` apart), never under `floor` (its lanes alone). Only rows whose `i` has a finite floor
    change."""
    out = width.copy()
    if len(tw):
        over = (width[tw.i.values] + width[tw.j.values]) / 2 - tw.sep_m.values
        cut = pd.Series(np.maximum(over, 0.0)).groupby(tw.i.values).max()
        idx = cut.index.values.astype(int)
        ok = np.isfinite(floor[idx])
        idx = idx[ok]
        out[idx] = np.maximum(width[idx] - cut.values[ok], floor[idx])
    return out


def highway_lanes(keep: gpd.GeoDataFrame, width: np.ndarray, write: bool = True) -> np.ndarray:
    """Expressways (cls 1) and ramps (cls 6) at the width of their lanes: the OSM `lanes` of the motorway, trunk, or
    link way along the segment (markings.osm_by_segment, ways of STREET_LANES highways only), times lane_m, plus a
    shoulder each side (STREET_LANES, # heuristic). Untagged ones keep STREET_WIDTH_M. Where a pair of carriageways
    would overlap (divided.twins), each gives up shoulder to meet its twin. Writes data/scene/road_lanes.parquet
    (seg_id, lanes, shoulder_m), which pipeline/markings.py reads, so the lane lines divide the same lanes, and
    reports/highway_widths.md."""
    from .markings import osm_by_segment       # noqa: PLC0415 (markings is a later step; only its OSM match is used)
    L = config.STREET_LANES
    cls = keep["class"].values.astype(int)
    hw = np.flatnonzero(np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES)))
    lanes = np.full(len(keep), np.nan)
    if not (RAW / "osm_markings_ways.parquet").exists():
        print("  highway lanes: data/raw/osm_markings_ways.parquet missing (`pipeline fetch --only osm_markings`); "
              "widths by class")
    elif len(hw):
        sc = gpd.GeoDataFrame({"oneway": keep.oneway.values[hw]}, geometry=to_scene_xy(keep.geometry.iloc[hw]).values)
        for k, o in osm_by_segment(sc, L["highways"], link=cls[hw] == 6).items():
            n = o.get("lanes")
            if n is not None and np.isfinite(n) and n >= 1:
                two = str(keep.oneway.values[hw[k]]) not in ("FT", "TF")
                lanes[hw[k]] = min(float(n), L["max_lanes"] * (2 if two else 1))
    tagged = np.isfinite(lanes)
    out = width.copy()
    out[tagged] = lanes_width(lanes[tagged], cls[tagged])
    floor = np.where(tagged, lanes * L["lane_m"], np.nan)
    tw = street_twins(keep)
    hp = highway_pairs(keep)                   # NB/SB, EB/WB carriageways: twins the same-name rule does not pair
    tw = pd.concat([tw, hp[hp.side != 0]], ignore_index=True) if len(hp) else tw
    out = twin_overlap_cut(out, floor, tw[tagged[tw.i.values]] if len(tw) else tw)
    shoulder = np.where(tagged, (out - floor) / 2, np.nan)
    if write:
        pd.DataFrame({"seg_id": keep.seg_id.values[hw], "lanes": lanes[hw].astype("float32"),
                      "shoulder_m": shoulder[hw].astype("float32")}).to_parquet(SCENE / "road_lanes.parquet", index=False)
        highway_report(keep, cls, lanes, width, out, shoulder)
    return out


def highway_report(keep, cls, lanes, before, after, shoulder) -> None:
    km = to_scene_xy(keep.geometry).length.values / 1000
    lines = ["# Expressway and ramp widths", "",
             "Written by `uv run pipeline network` (network.highway_lanes; docs/design/network.md, Roads). Do not edit.",
             "", "Each expressway and ramp is drawn at its OSM lane count times "
             f"{config.STREET_LANES['lane_m']:.2f} m, plus a shoulder each side (config.STREET_LANES); where OSM has "
             "no count, at the width by class (config.STREET_WIDTH_M).", "",
             "| class | km | km with an OSM lane count | share | median width (m) | width by class (m) | "
             "shoulders cut to meet the twin |", "|---|---:|---:|---:|---:|---:|---:|"]
    for c, nm in ((1, "expressway"), (6, "ramp")):
        k = cls == c
        t = k & np.isfinite(lanes)
        cut = int((t & (shoulder < config.STREET_LANES["shoulder_m"][c] - 0.01)).sum())
        lines.append(f"| {nm} | {km[k].sum():,.1f} | {km[t].sum():,.1f} | {km[t].sum() / max(km[k].sum(), 1e-9):.0%} | "
                     f"{np.median(after[k]) if k.any() else 0:.1f} | {config.STREET_WIDTH_M[c]:.0f} | {cut:,} |")
    lines += ["", "## Lanes (km)", "", "| lanes | expressway | ramp |", "|---|---:|---:|"]
    for n in sorted(set(lanes[np.isfinite(lanes)].astype(int))):
        lines.append(f"| {n} | {km[(cls == 1) & (lanes == n)].sum():,.1f} | {km[(cls == 6) & (lanes == n)].sum():,.1f} |")
    lines.append(f"| none in OSM | {km[(cls == 1) & np.isnan(lanes)].sum():,.1f} | "
                 f"{km[(cls == 6) & np.isnan(lanes)].sum():,.1f} |")
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "highway_widths.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("  highway lanes: " + "; ".join(lines[8:10]))



def street_twins(keep: gpd.GeoDataFrame) -> pd.DataFrame:
    """The divided roads' twin carriageways among `keep` (pipeline/divided.py), in scene metres; computed once per
    table."""
    if _TWINS.get("id") != id(keep):
        cls = keep["class"].values.astype(int)
        _TWINS.update(id=id(keep), tw=divided.twins(to_scene_xy(keep.geometry).values, keep.stname.values,
                                                    np.isin(cls, list(config.DIVIDED_ROAD["classes"]))))
    return _TWINS["tw"]


_TWINS: dict = {}
_HW_PAIRS: dict = {}


def highway_pairs(keep: gpd.GeoDataFrame) -> pd.DataFrame:
    """The other carriageway of each one-way expressway (class 1), its name the same but for its direction (NB and SB,
    EB and WB): rows (i, j, side, sep_m) as `divided.twins` gives them, `side` +1 where j lies to i's left, -1 to its
    right, 0 where the two centrelines are one line (`# heuristic`, HIGHWAY_PAIRS: at least `min_points` of the sample
    points have j square to i, running its way, within `max_sep_m`; under `same_m` apart is one line)."""
    if _HW_PAIRS.get("id") == id(keep):
        return _HW_PAIRS["hp"]
    H = config.HIGHWAY_PAIRS
    cls = keep["class"].values.astype(int)
    one = np.isin(keep.oneway.astype(str).values, ["FT", "TF"])
    idx = np.flatnonzero((cls == 1) & one)
    base = np.array([re.sub(r"^(NB|SB|EB|WB)\s+", "", str(n or "")) for n in keep.stname.values], dtype=object)
    geoms = to_scene_xy(keep.geometry).values
    tree = shapely.STRtree(geoms[idx])
    rows = []
    for i in idx:
        g = geoms[i]
        if g is None or g.is_empty or g.geom_type != "LineString" or g.length < H["min_len_m"] or not base[i]:
            continue
        pts = [np.asarray(g.interpolate(f, normalized=True).coords[0]) for f in H["fractions"]]
        tan = []
        for f in H["fractions"]:
            s = f * g.length
            a, b = (np.asarray(g.interpolate(x).coords[0]) for x in (max(s - 2, 0), min(s + 2, g.length)))
            tan.append((b - a) / max(np.hypot(*(b - a)), 1e-9))
        best: dict[int, tuple[float, int]] = {}
        for jj in tree.query(g, predicate="dwithin", distance=H["max_sep_m"]):
            j = idx[jj]
            if j == i or base[j] != base[i]:
                continue
            h = geoms[j]
            seps, sides = [], []
            for pt, tt in zip(pts, tan):
                s = h.project(shapely.Point(pt))
                q = np.asarray(h.interpolate(s).coords[0])
                v = q - pt
                d = float(np.hypot(*v))
                if d > H["max_sep_m"] or (d > H["same_m"] and abs(float(v @ tt)) > H["square"] * d):
                    continue
                q1, q2 = (np.asarray(h.interpolate(x).coords[0]) for x in (max(s - 2, 0), min(s + 2, h.length)))
                u = (q2 - q1) / max(np.hypot(*(q2 - q1)), 1e-9)
                if abs(float(u @ tt)) < H["parallel"]:
                    continue
                seps.append(d)
                sides.append(0 if d <= H["same_m"] else int(np.sign(tt[0] * v[1] - tt[1] * v[0])))
            if len(seps) < H["min_points"]:
                continue
            sep = float(np.median(seps))
            side = 0 if sep <= H["same_m"] else int(np.sign(np.sum(sides)) or 1)
            if side not in best or sep < best[side][0]:
                best[side] = (sep, j)
        rows += [(i, j, side, sep) for side, (sep, j) in best.items()]
    hp = pd.DataFrame(rows, columns=["i", "j", "side", "sep_m"])
    _HW_PAIRS.update(id=id(keep), hp=hp)
    return hp


def highway_apart(keep: gpd.GeoDataFrame, width: np.ndarray) -> tuple[np.ndarray, int, int]:
    """How far each expressway carriageway is moved to its left (m, negative to the right) so that it and its other
    carriageway (`highway_pairs`) lie side by side: where their drawn strips still overlap after the shoulders gave way,
    each moves away from the other by half the overlap; where the City draws both on one line, each moves to the right
    of its own travel by half its width (traffic keeps right), so they meet at the line. Returns (shift, pairs moved
    apart, pairs on one line)."""
    hp = highway_pairs(keep)
    out = np.zeros(len(keep))
    if not len(hp):
        return out, 0, 0
    tol = config.HIGHWAY_PAIRS["overlap_tol_m"]
    left = np.zeros(len(keep))                # push away from a carriageway on the left (moves right)
    right = np.zeros(len(keep))
    apart = same = 0
    ow = keep.oneway.astype(str).values
    for r in hp.itertuples():
        if r.side == 0:
            out[r.i] = (-1 if ow[r.i] == "FT" else 1) * width[r.i] / 2
            same += 1
            continue
        over = (width[r.i] + width[r.j]) / 2 - r.sep_m
        if over <= tol:
            continue
        if r.side > 0:
            left[r.i] = max(left[r.i], over / 2)
        else:
            right[r.i] = max(right[r.i], over / 2)
        apart += 1
    moved = out == 0
    out[moved] = (right - left)[moved]
    return out, apart // 2, same // 2


def divided_widths(keep: gpd.GeoDataFrame, width: np.ndarray, measured: np.ndarray) -> np.ndarray:
    """A divided road's carriageways each at its own width, not the width across both (pipeline/divided.py);
    reports/divided_roads.md lists what changed, by street."""
    tw = street_twins(keep)
    cls = keep["class"].values.astype(int)
    out, n = divided.own_widths(width, measured, tw, cls == 1)
    print(f"  divided roads: {n['twins']:,} carriageways with a twin; {n['overlapping']:,} pairs overlapped, "
          f"{n['spanned']:,} measured across the twin, {n['cut']:,} widths by class cut; {n['left']:,} pairs overlap "
          f"still (paving the probe found continuous, or expressways)")
    divided_report(keep, width, out, tw, n)
    return out


def divided_report(keep, before, after, tw, n) -> None:
    sc = to_scene_xy(keep.geometry).values
    ch = np.flatnonzero(np.abs(after - before) > 0.05)
    rows = pd.DataFrame({"street": keep.stname.values[ch], "km": [sc[k].length / 1000 for k in ch],
                         "before": before[ch], "after": after[ch]})
    g = rows.groupby("street").agg(segments=("km", "size"), km=("km", "sum"), before=("before", "median"),
                                   after=("after", "median")).sort_values("km", ascending=False)

    def overlap_km(w):
        o = tw[(w[tw.i.values] + w[tw.j.values]) / 2 > tw.sep_m.values + config.DIVIDED_ROAD["overlap_tol_m"]]
        return sum(sc[k].length for k in np.unique(o.i.values)) / 1000
    lines = ["# Divided roads", "",
             "Written by `uv run pipeline network` (pipeline/divided.py, docs/design/network.md). Do not edit.", "",
             f"- Carriageways with a parallel twin of the same name: {n['twins']:,}.",
             f"- Drawn strips overlapping a twin's: {overlap_km(before):.1f} km of carriageway before the rules, "
             f"{overlap_km(after):.1f} km after (South Broad Street's pairs over their painted median, other pairs "
             "measured as one paving, and expressways, which keep their width).",
             f"- Measured across the twin, the separation taken off: {n['spanned']:,}. Widths by class cut to meet "
             f"the twin: {n['cut']:,}.", "",
             "| street | segments changed | km | median width before (m) | after (m) |", "|---|---:|---:|---:|---:|"]
    lines += [f"| {k} | {int(r.segments)} | {r.km:.2f} | {r.before:.1f} | {r.after:.1f} |" for k, r in g.iterrows()]
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "divided_roads.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def centre_shift(keep: gpd.GeoDataFrame, width: np.ndarray, write: bool = True) -> np.ndarray:
    """How far each segment's drawn strip lies to the left of its centreline (m, negative to the right), so that the
    strip spans its measured curbs: half the difference of the two sides' curb offsets (`streets.curb_offsets`, the
    median of the segment's mid-block points with a curb on both sides, after the divided-road rule), the same curbs
    the cross-section, the parked cars, and the markings stand on. The City's centreline is often not midway between
    the curbs: where a street flares into a junction, along a side roadway, or where the line was drawn along one
    carriageway of a wide street (the Parkway between 17th and 18th runs 8 m off the middle of its roadway).
    Only where the segment's width is measured (not expressways and ramps, whose curbs are mostly missing, nor a street
    on a bridge deck), and only a shift of at least CENTRE_SHIFT["min_m"] (`# heuristic`); never so far that the
    centreline leaves the strip (CENTRE_SHIFT["inside_m"]). Writes data/scene/road_shift.parquet (seg_id, shift_m)
    for the steps that draw on the roads layer's strips (pipeline/markings.py); `export_streets` writes it instead,
    with each segment's shift at its two ends (`join_shift`)."""
    from . import streets as street_sections     # noqa: PLC0415 (streets is a later step; only its curb reader is used)
    out = np.zeros(len(keep))
    path = RAW / config.CURB_SAMPLES_FILE
    if path.exists():
        s = street_sections.curb_samples(keep)
        off = street_sections.curb_offsets(keep.to_crs(street_sections.UTM), s)
        sh = ((off.left - off.right) / 2).values
        cls = keep["class"].values.astype(int)
        ok = (off.pts.values >= config.STREET_WIDTH_MIN_POINTS) & np.isfinite(sh) & np.isfinite(width)
        ok &= ~np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES))
        if "deck_w" in keep:
            ok &= ~np.isfinite(keep["deck_w"].values.astype("float64"))
        ok &= np.abs(sh) >= config.CENTRE_SHIFT["min_m"]
        room = np.maximum(width / 2 - config.CENTRE_SHIFT["inside_m"], 0.0)
        out[ok] = np.clip(sh[ok], -room[ok], room[ok])
        a = np.abs(out[ok])
        print(f"  centre shift: {ok.sum():,} segments' strips moved onto their measured curbs (median "
              f"{np.median(a) if len(a) else 0:.1f} m, {int((a >= 2).sum()):,} by 2 m or more)")
    else:
        print(f"  centre shift: {config.CURB_SAMPLES_FILE} missing (tools/curb_coverage.py report); strips centred")
    if write:
        pd.DataFrame({"seg_id": keep.seg_id.values, "shift_m": out.astype("float32")}).to_parquet(
            SCENE / "road_shift.parquet", index=False)
    return out


def shift_paths(pos: np.ndarray, starts: np.ndarray, shift: np.ndarray, vshift: np.ndarray | None = None) -> np.ndarray:
    """Flat xy positions with each path moved `shift[k]` metres to its left, vertex by vertex (a mitred offset, held
    to twice the shift at a sharp bend), so that every path keeps its vertex count: the terrain step's profiles are
    per vertex of the roads layer. With `vshift` (one value per vertex, `vertex_shift`), each vertex moves by its own
    value instead."""
    xy = pos.reshape(-1, 2).astype("float64").copy()
    moved = np.abs(shift) > 1e-6
    if vshift is not None:
        moved = np.array([np.any(np.abs(vshift[int(starts[k]):int(starts[k + 1])]) > 1e-6)
                          for k in range(len(starts) - 1)], dtype=bool)
    for k in np.flatnonzero(moved):
        a, b = int(starts[k]), int(starts[k + 1])
        p = xy[a:b]
        if len(p) < 2:
            continue
        d = np.diff(p, axis=0)
        d /= np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-9)[:, None]
        n = np.column_stack([-d[:, 1], d[:, 0]])             # left of each piece
        m = np.vstack([n[:1], n[:-1] + n[1:], n[-1:]])         # at the vertices: the pieces' normals summed
        m /= np.maximum(np.hypot(m[:, 0], m[:, 1]), 1e-9)[:, None]
        cos = np.vstack([np.ones((1, 1)), np.sum(n[:-1] * m[1:-1], axis=1)[:, None], np.ones((1, 1))])
        v = (vshift[a:b, None] if vshift is not None else shift[k])
        xy[a:b] = p + m * (v / np.maximum(cos, 0.5))
    return xy.reshape(-1).astype("float32")


def shift_profile(s: np.ndarray, length: float, sh: float, a: float, b: float, blend: float | None = None) -> np.ndarray:
    """The strip's shift (m, left of the centreline) at arc lengths `s` along a segment of `length`: `sh` along its
    middle, blended smoothly (half a cosine wave) to `a` at its start and `b` at its end over `blend` metres (CENTRE_SHIFT["blend_m"]
    unless given; at most half the segment), so that a street's pieces meet where they join (`join_shift`) and a
    fork's branches leave from their side of the road they part from (`fork_shift`)."""
    s = np.asarray(s, dtype="float64")
    bl = min(float(config.CENTRE_SHIFT["blend_m"] if blend is None or not np.isfinite(blend) else blend), length / 2)
    if bl <= 1e-6:
        return np.full(s.shape, (a + b) / 2)
    v = np.full(s.shape, float(sh))
    ease = lambda x: (1 - np.cos(np.pi * np.clip(x, 0, 1))) / 2     # noqa: E731
    lo = s < bl
    v[lo] = a + (sh - a) * ease(s[lo] / bl)
    hi = s > length - bl
    v[hi] = b + (sh - b) * ease((length - s[hi]) / bl)
    return v


def vertex_shift(pos: np.ndarray, starts: np.ndarray, src: np.ndarray, sh: np.ndarray, a: np.ndarray,
                 b: np.ndarray, length: np.ndarray | None = None, blend: np.ndarray | None = None) -> np.ndarray:
    """Each vertex's shift (`shift_profile`) by its arc length along its path; `length` each segment's length (the
    path's own length where omitted), `blend` each segment's blend length (the default where omitted or NaN)."""
    xy = pos.reshape(-1, 2).astype("float64")
    out = np.zeros(len(xy))
    for k in range(len(starts) - 1):
        i = int(src[k])
        p0, p1 = int(starts[k]), int(starts[k + 1])
        if abs(sh[i]) < 1e-6 and abs(a[i]) < 1e-6 and abs(b[i]) < 1e-6:
            continue
        p = xy[p0:p1]
        s = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
        L = float(s[-1]) if length is None else float(length[i])
        s = s * (L / s[-1]) if s[-1] > 0 else s
        out[p0:p1] = shift_profile(s, L, float(sh[i]), float(a[i]), float(b[i]), None if blend is None else float(blend[i]))
    return out


def join_shift(lines, names: np.ndarray, shift: np.ndarray, fixed: np.ndarray) -> tuple[np.ndarray, np.ndarray, int]:
    """The shift each segment takes at its start (`a`) and its end (`b`), so that the pieces of one street meet: at a
    node, two ends of segments of the same name that run on (their directions away from the node within
    CENTRE_SHIFT["join_cos"] of opposite, `# heuristic`) take the mean of their two shifts, measured to the left of
    travel through the node; a fixed segment (an expressway, a ramp, a street on a bridge deck) keeps its own and its
    partner takes it. Ends with no partner keep the segment's shift. Returns (a, b, joins)."""
    C = config.CENTRE_SHIFT
    a = shift.astype("float64").copy()
    b = shift.astype("float64").copy()
    ends = _ends(lines, C["join_probe_m"], C["node_tol_m"])
    joins = 0
    for group in ends.values():
        if len(group) < 2:
            continue
        cand = []
        for x in range(len(group)):
            for y in range(x + 1, len(group)):
                i, ei, ui = group[x]
                j, ej, uj = group[y]
                if i == j or not names[i] or names[i] != names[j]:
                    continue
                c = float(ui @ uj)
                if c <= -C["join_cos"]:
                    cand.append((c, x, y))
        used: set[int] = set()
        for c, x, y in sorted(cand):
            if x in used or y in used:
                continue
            used |= {x, y}
            i, ei, _ = group[x]
            j, ej, _ = group[y]
            li = shift[i] if ei == 1 else -shift[i]           # left of travel from i, through the node, into j
            lj = shift[j] if ej == 0 else -shift[j]
            if fixed[i] and fixed[j]:
                continue
            m = li if fixed[i] else lj if fixed[j] else (li + lj) / 2
            if abs(m - li) < 1e-6 and abs(m - lj) < 1e-6:
                continue
            (b if ei == 1 else a)[i] = m if ei == 1 else -m
            (a if ej == 0 else b)[j] = m if ej == 0 else -m
            joins += 1
    return a, b, joins


def _ends(lines, probe: float, tol: float, take=None) -> dict[tuple[int, int], list]:
    """Segment ends grouped by node (endpoints within `tol`): node -> [(segment, end, unit direction away from the
    node, taken `probe` metres in)]."""
    ends: dict[tuple[int, int], list] = {}
    for i, g in enumerate(lines):
        if (take is not None and not take[i]) or g is None or g.is_empty or g.geom_type != "LineString" or g.length < 1.0:
            continue
        L = g.length
        for e in (0, 1):
            p = np.asarray(g.coords[0 if e == 0 else -1])
            q = np.asarray(g.interpolate(min(probe, L / 2) if e == 0 else max(L - probe, L / 2)).coords[0])
            u = q - p
            u /= max(np.hypot(*u), 1e-9)
            ends.setdefault((int(round(p[0] / tol)), int(round(p[1] / tol))), []).append((i, e, u))
    return ends


def fork_shift(lines, cls: np.ndarray, width: np.ndarray, a: np.ndarray, b: np.ndarray, blend: np.ndarray,
               sh: np.ndarray | None = None, names: np.ndarray | None = None, still: np.ndarray | None = None,
               two_way: np.ndarray | None = None) -> list[dict]:
    """Where an expressway or a ramp forks (`# heuristic`, FORK_SHIFT): at a node of expressway and ramp ends, the widest
    is the trunk, and the ends that run on from it (directions away from the node within `run_on_cos` of opposite
    the trunk's) are its branches; with two or more, each branch leaves from its own side of the trunk: the leftmost
    with its left edge on the trunk's left edge, the rightmost likewise on the right, any between spaced evenly, each
    blended back to its own line over `blend_m` (`tighten_forks` then cuts that). A branch of the trunk's own name (the main line running on past a
    ramp) keeps its line, so the road runs on unbroken; only the others move. Where that main line is narrower than
    the trunk by more than `keep_m` (a lane leaves with the ramp, or joins from it), it runs along the trunk's edge away
    from the others where they are all on one side, so its lanes go straight on, and they leave from beside its other
    edge, stacked outward, or they would be laid over its lanes. The trunk's paving between them is the fork's gore.
    Where a street forks, `street_forks`; a segment of `still` keeps its line. Sets the branches' `a`, `b` and `blend` in place (measured from the trunk's strip, which `sh`, the segments' shifts, may have moved
    off its line; the trunk's own end keeps its shift); returns one row per fork."""
    from .road_checks import min_radius         # noqa: PLC0415
    F = config.FORK_SHIFT
    hw = np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES))
    rows = []
    for group in _ends(lines, F["probe_m"], config.CENTRE_SHIFT["node_tol_m"], hw).values():
        if len(group) < 3:
            continue
        t = max(group, key=lambda x: width[x[0]])
        d = -t[2]                                              # the way from the trunk through the node
        br = [x for x in group if x is not t and float(x[2] @ t[2]) <= -F["run_on_cos"]]
        if len(br) < 2:
            continue
        W = float(width[t[0]])
        ts = 0.0 if sh is None else float(sh[t[0]])
        if t[1] == 0:
            a[t[0]] = ts
        else:
            b[t[0]] = ts
        ts = ts if t[1] == 1 else -ts                          # the trunk's strip, left of the way through
        br.sort(key=lambda x: -float(d[0] * x[2][1] - d[1] * x[2][0]))      # leftmost first
        k = len(br)
        main = [j for j, (i, _, _) in enumerate(br) if names is not None and names[i] and names[i] == names[t[0]]]
        jm = main[0] if main else -1
        narrow = jm >= 0 and float(width[br[jm][0]]) < W - F["keep_m"]
        moved = []
        for j, (i, e, _) in enumerate(br):
            if j in main:
                continue
            moved.append(i)
            if narrow and j == (jm + 1 if jm == 0 else jm - 1) and jm in (0, k - 1):
                m, me, _ = br[jm]                               # the main line, to the trunk's far edge
                in_ = (W - float(width[m])) / 2 * (1.0 if jm == 0 else -1.0)
                to = (ts + in_) * (1.0 if me == 0 else -1.0)
                (a if me == 0 else b)[m] = to
                # as long as the speed asks: half a cosine wave of height h over a length L bends at most h (pi / L)^2 / 2
                c = int(cls[m])
                run = np.pi * np.sqrt(abs(to - (0.0 if sh is None else float(sh[m]))) / 2 * F["bend_margin"]
                                      * min_radius(config.ROAD_CHECK_DESIGN_MPH[c], c))
                blend[m] = max(run, config.CENTRE_SHIFT["blend_m"], blend[m] if np.isfinite(blend[m]) else 0.0)
            if narrow:
                # beside the narrower main line's edge, those between it and this one stacked in between
                side = 1.0 if j < jm else -1.0
                inner = sum(float(width[br[q][0]]) for q in (range(j + 1, jm) if j < jm else range(jm + 1, j)) if q not in main)
                on = ts + ((W - float(width[br[jm][0]])) / 2 * (1.0 if jm == 0 else -1.0) if jm in (0, k - 1) else 0.0)
                off = on + side * (float(width[br[jm][0]]) / 2 + inner + float(width[i]) / 2)
            else:
                off = ts + max(W / 2 - float(width[i]) / 2, 0.0) * (1 - 2 * j / (k - 1))   # left of the way through
            if e == 0:
                a[i] = off
            else:
                b[i] = -off
            blend[i] = F["blend_m"]
        if not moved:
            continue
        rows.append({"trunk": t[0], "trunk_end": t[1], "on": ts, "branches": [x[0] for x in br], "moved": moved, "main": [br[jm][0]] if narrow and jm in (0, k - 1) else [],
                     "ends": {i: e for i, e, _ in br}, "width": W,
                     "branch_widths": [float(width[x[0]]) for x in br]})
    return rows + street_forks(lines, hw, width, a, b, blend, np.zeros(len(width)) if sh is None else sh,
                               *(np.zeros(len(width), bool) if x is None else x for x in (still, two_way)),
                               np.full(len(width), "") if names is None else names)


def at_tunnel_mouth(lines, tunnels: list) -> np.ndarray:
    """Whether each road has an end within FORK_SHIFT["mouth_m"] of a street tunnel (`# heuristic`)."""
    ok = np.array([g is not None and not g.is_empty and g.geom_type == "LineString" for g in lines])
    out = np.zeros(len(lines), bool)
    if tunnels and ok.any():
        tree, idx = shapely.STRtree(tunnels), np.flatnonzero(ok)
        for e in (0, -1):
            hit = tree.query(shapely.get_point(np.asarray(lines, dtype=object)[idx], e), predicate="dwithin",
                             distance=config.FORK_SHIFT["mouth_m"])
            out[idx[hit[0]]] = True
    return out


def street_tunnels() -> list:
    """The city streets' OSM tunnels, scene metres (terrain._structure_chains)."""
    from .terrain import _structure_chains      # noqa: PLC0415 (read only: the terrain step's OSM structures)
    p = RAW / "osm_street_tunnels.json"
    if not p.exists():
        return []
    return [c["geom"] for c in _structure_chains({"elements": []}, json.loads(p.read_text())) if c["kind"] == "street" and c["st"] == 2]


def street_forks(lines, hw: np.ndarray, width: np.ndarray, a: np.ndarray, b: np.ndarray, blend: np.ndarray, sh: np.ndarray,
                 still: np.ndarray, two_way: np.ndarray, names: np.ndarray) -> list[dict]:
    """Where a street forks, or takes in another, with no road across (`# heuristic`, FORK_SHIFT): the road alone on its side
    of the node is the trunk, and the others, all within `street_deg` of straight on from it, its branches. The City's
    lines all meet at one point, so the branches would be drawn one over the other in the middle of the trunk; each leaves
    from its own part of it instead: the leftmost along its left curb, the rightmost along its right, any between spaced
    evenly, and eases to its own measured place over `street_per_m` times the way it moves. Where a two-way trunk goes on
    as one two-way street (the only one, or the one of its name), that one keeps its place, so the yellow line runs
    straight on, and only the others move. Sets `a`, `b`, and `blend`."""
    F, rows = config.FORK_SHIFT, []
    cos = np.cos(np.radians(F["street_deg"]))
    for group in _ends(lines, F["street_probe_m"], config.CENTRE_SHIFT["node_tol_m"]).values():
        if len(group) < 3 or sum(not hw[i] for i, _, _ in group) == 0 or len({i for i, _, _ in group}) < len(group):
            continue
        trunks = [x for x in group if all(float(x[2] @ y[2]) <= -cos for y in group if y is not x)]
        if len(trunks) != 1:
            continue
        (t, te, tu), W = trunks[0], float(width[trunks[0][0]])
        d, ts = -tu, float((b if te == 1 else -a)[t])
        br = sorted((x for x in group if x[0] != t), key=lambda x: -float(d[0] * x[2][1] - d[1] * x[2][0]))
        moved, k, curbs = [], len(br), {}
        on = [i for i, _, _ in br if two_way[i]] if two_way[t] else []
        on = on if len(on) == 1 else [i for i in on if names[i] and names[i] == names[t]]
        for j, (i, e, _) in enumerate(br):
            if still[i] or on == [i]:
                continue
            half = max((W - float(width[i])) / 2, 0.0)
            curbs[i] = (e, ts - half, ts + half)
            off = ts + half * (1 - 2 * j / (k - 1))
            own = float(sh[i]) if e == 0 else -float(sh[i])
            (a if e == 0 else b)[i] = off if e == 0 else -off
            ease = min(max(F["blend_min_m"], F["street_per_m"] * abs(off - own)), F["blend_m"])
            blend[i] = ease if not np.isfinite(blend[i]) else max(blend[i], ease)
            moved.append(i)
        if moved:
            rows.append({"trunk": t, "branches": [x[0] for x in br], "moved": moved, "curbs": curbs, "width": W,
                         "branch_widths": [float(width[x[0]]) for x in br]})
    return rows


def bends(p: np.ndarray) -> np.ndarray:
    """How sharply an evenly sampled line bends at each of its points: 1 / the radius of the circle through it and the
    points ROAD_CHECK_TURN_HALF_M each way along the line, 0 nearer an end than that."""
    out = np.zeros(len(p))
    seg = np.hypot(*np.diff(p, axis=0).T)
    k = max(1, int(round(config.ROAD_CHECK_TURN_HALF_M / max(float(np.median(seg)), 1e-9)))) if len(seg) else 1
    if len(p) > 2 * k:
        u, v = p[k:-k] - p[:-2 * k], p[2 * k:] - p[k:-k]
        out[k:-k] = 2 * np.abs(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]) / np.maximum(
            np.hypot(*u.T) * np.hypot(*v.T) * np.hypot(*(u + v).T), 1e-9)
    return out


def tighten_forks(lines, cls: np.ndarray, width: np.ndarray, sh: np.ndarray, a: np.ndarray, b: np.ndarray,
                  blend: np.ndarray, forks: list[dict]) -> int:
    """Each moved branch of a fork (`fork_shift`) let go of its shift as soon as it can be: its blend is cut to the
    shortest, from FORK_SHIFT["blend_min_m"], at which its drawn strip lies no deeper over any expressway or ramp beside
    it (running its way within `beside_deg`) than it does at the blend it had, to within `slack_m`. The branch's own line
    already bears away from the main line, so a shift held longer than that carries the ramp past its pavement (6 to
    16 m off it on the City's 2025 aerial photos, tools/junction_photos.py). Nor is it cut where that would bend the
    branch tighter than its class's speed allows (road_checks.min_radius). Changes `blend` in place, one branch at a
    time, each against the others as they then stand; returns the branches cut."""
    from .road_checks import min_radius         # noqa: PLC0415
    F = config.FORK_SHIFT
    step, reach = 2.0, 40.0
    need = {c: F["bend_margin"] * min_radius(config.ROAD_CHECK_DESIGN_MPH[c], c) for c in config.STREET_WIDTH_RULE_CLASSES}
    hw = np.flatnonzero(np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES))
                        & np.array([g is not None and g.geom_type == "LineString" and g.length > 1.0 for g in lines], bool))
    tree = shapely.STRtree([lines[i] for i in hw])

    def drawn(i: int, bl: float) -> tuple[np.ndarray, np.ndarray]:
        g = lines[i]
        s = np.linspace(0.0, g.length, max(3, int(np.ceil(g.length / step)) + 1))
        p = shapely.get_coordinates(shapely.line_interpolate_point(g, s))
        u = np.gradient(p, axis=0)
        u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]
        v = shift_profile(s, g.length, float(sh[i]), float(a[i]), float(b[i]), bl)
        return p + np.column_stack([-u[:, 1], u[:, 0]]) * v[:, None], u

    cut = 0
    for i in sorted({int(i) for f in forks for i in f["moved"]}):
        if i not in hw:
            continue
        near = [int(hw[j]) for j in tree.query(lines[i], predicate="dwithin", distance=reach) if hw[j] != i]
        if not near:
            continue
        parts = [(drawn(j, float(blend[j])), float(width[j])) for j in near]
        Q = np.vstack([q for (q, _), _ in parts])
        U = np.vstack([u for (_, u), _ in parts])
        half = np.concatenate([np.full(len(q), w / 2) for (q, _), w in parts]) + float(width[i]) / 2

        def depth(bl: float) -> np.ndarray:
            """How deep the branch lies over the deepest neighbour at each of its samples (0 where clear)."""
            p, u = drawn(i, bl)
            d = half - np.hypot(p[:, None, 0] - Q[None, :, 0], p[:, None, 1] - Q[None, :, 1])
            d[np.abs(u @ U.T) < np.cos(np.radians(F["beside_deg"]))] = 0.0
            return np.maximum(d.max(axis=1), 0.0)

        now, bent = depth(float(blend[i])), np.maximum(bends(drawn(i, float(blend[i]))[0]), 1 / need[int(cls[i])])
        for bl in np.arange(F["blend_min_m"], min(float(blend[i]), lines[i].length / 2), 5.0):
            if np.all(depth(float(bl)) <= now + F["slack_m"]) and np.all(bends(drawn(i, float(bl))[0]) <= bent * 1.001):
                blend[i] = float(bl)
                cut += 1
                break
    return cut


def gentle_forks(lines, cls: np.ndarray, width: np.ndarray, sh: np.ndarray, a: np.ndarray, b: np.ndarray, blend: np.ndarray,
                 a0: np.ndarray, b0: np.ndarray, forks: list[dict], nodes: list[tuple[int, int]]) -> tuple[int, int]:
    """No road that a fork moves (`fork_shift`) bends tighter than its class's speed allows, or comes to lie over a road it
    does not meet (an expressway's other carriageway). A piece moved the same way at both ends holds the smaller of the
    two moves between them. One that still bends too sharply eases over the length its speed asks, and, where the piece is
    too short for that or it lies over another road, moves less, down to not at all (`a0`, `b0`: its ends before the
    forks): the curb left short is eased by width_tapers.rest. An expressway's main line goes to its trunk's edge or stays,
    for part of the way neither of its curbs would be in line; where it stays, the fork's ramps move out with it. A
    street's branch does not stop part of the way where that leaves it farther from both of the trunk's curbs than it
    was, and an expressway's ramp does not give up any of its move. `nodes`: each segment's two nodes. Changes `sh`, `a`, `b`, and `blend` in place; returns the pieces eased longer or held, and those moved less."""
    from scipy.ndimage import maximum_filter1d  # noqa: PLC0415
    from .road_checks import min_radius, turns_along         # noqa: PLC0415
    F = config.FORK_SHIFT
    step = 2.0
    ok = np.flatnonzero([g is not None and g.geom_type == "LineString" and g.length > 1.0 for g in lines])
    tree = shapely.STRtree([lines[i] for i in ok])

    def drawn(i: int, s0: float, sa: float, sb: float, bl: float) -> tuple[np.ndarray, np.ndarray]:
        g = lines[i]
        s = np.linspace(0.0, g.length, max(3, int(np.ceil(g.length / step)) + 1))
        p = shapely.get_coordinates(shapely.line_interpolate_point(g, s))
        u = np.gradient(p, axis=0)
        u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]
        v = shift_profile(s, g.length, s0, sa, sb, bl)
        return p + np.column_stack([-u[:, 1], u[:, 0]]) * v[:, None], u

    def turns(i: int, s0: float, sa: float, sb: float, bl: float) -> tuple[np.ndarray, np.ndarray]:
        """The turns of the line the page draws (its own few vertices, each shifted, as in `unfold_shift`) that the check
        finds too tight for the class (road_checks.check_turn)."""
        c, p = int(cls[i]), shapely.get_coordinates(lines[i].simplify(0.5, preserve_topology=False))
        st = np.array([0, len(p)], dtype="uint32")
        v = vertex_shift(p.reshape(-1), st, np.array([0]), np.array([s0]), np.array([sa]), np.array([sb]),
                         np.array([lines[i].length]), np.array([bl]))
        q = shift_paths(p.reshape(-1), st, np.zeros(1), v).reshape(-1, 2).astype("float64")
        q = shapely.get_coordinates(shapely.segmentize(shapely.LineString(q), step))
        x, y, _, r, turn = turns_along(q[:, 0], q[:, 1], np.zeros(len(q)))
        bad = (turn >= config.ROAD_CHECK_TURN_MIN_DEG) & (r < F["bend_margin"] * min_radius(config.ROAD_CHECK_DESIGN_MPH[c], c))
        return np.column_stack([x, y])[bad], r[bad]

    def turns_more(now: tuple[np.ndarray, np.ndarray], had: tuple[np.ndarray, np.ndarray]) -> bool:
        """Whether a line turns too tightly at a place where it did not before."""
        for z, r in zip(*now):
            near = np.hypot(*(had[0] - z).T) <= config.ROAD_CHECK_TURN_SOURCE_M
            if not np.any(had[1][near] <= r * 1.02):
                return True
        return False

    def off_curb(i: int, sa: float, sb: float) -> float:
        """How far the piece's ends stand from being in line with one of their trunks' curbs, the worse of the two."""
        return max((min(abs((sa if e == 0 else -sb) - x) for x in at) for e, at in curbs[i]), default=0.0)

    curbs: dict[int, list] = defaultdict(list)
    for f in forks:
        for i, (e, *at) in f.get("curbs", {}).items():
            curbs[i].append((e, at))
    longer = less = 0
    mains = {int(i) for f in forks for i in f.get("main", [])}
    stayed: list[dict] = []                                          # the forks whose main line gave up its move
    for i in [*sorted(mains), None, *sorted({int(i) for f in forks for i in f["moved"]} - mains)]:
        if i is None:
            # their ramps moved out with it: each lets go of its shift afresh from where it now leaves (tighten_forks)
            for m in {int(m) for f in stayed for m in f["moved"]} - mains:
                blend[m] = F["blend_m"]
            tighten_forks(lines, cls, width, sh, a, b, blend, stayed)
            continue
        if i not in ok:
            continue
        g, c, s0 = lines[i], int(cls[i]), float(sh[i])
        tight = 1 / (F["bend_margin"] * min_radius(config.ROAD_CHECK_DESIGN_MPH[c], c))
        before = drawn(i, s0, float(a0[i]), float(b0[i]), float(blend[i]))[0]
        own = np.maximum(maximum_filter1d(bends(before), 3), tight)
        had, askew = turns(i, s0, float(a0[i]), float(b0[i]), float(blend[i])), off_curb(i, float(a0[i]), float(b0[i])) + F["slack_m"]
        near = [int(ok[j]) for j in tree.query(g, predicate="dwithin", distance=40.0) if not set(nodes[ok[j]]) & set(nodes[i])]
        parts = [(drawn(j, float(sh[j]), float(a[j]), float(b[j]), float(blend[j])), float(width[j])) for j in near]

        def depth(p: np.ndarray, u: np.ndarray) -> float:
            """How deep the strip lies over the deepest road beside it that it does not meet."""
            if not parts:
                return 0.0
            Q, U = np.vstack([q for (q, _), _ in parts]), np.vstack([v for (_, v), _ in parts])
            half = np.concatenate([np.full(len(q), w / 2) for (q, _), w in parts]) + float(width[i]) / 2
            d = half - np.hypot(p[:, None, 0] - Q[None, :, 0], p[:, None, 1] - Q[None, :, 1])
            d[np.abs(u @ U.T) < np.cos(np.radians(F["beside_deg"]))] = 0.0
            return max(float(d.max()), 0.0)

        most = depth(before, drawn(i, 0.0, 0.0, 0.0, 0.0)[1]) + F["slack_m"]
        now = float(blend[i]) if np.isfinite(blend[i]) else config.CENTRE_SHIFT["blend_m"]
        first = True
        # an expressway's ramp stays beside its main line, whatever its bend: any less, and it would leave from the lanes
        beside = i not in mains and any(i in f["moved"] for f in forks if "curbs" not in f)
        tries = [(1.0, 1.0)] if beside else [(1.0, 1.0), (1.0, 0.0), (0.0, 1.0), (0.0, 0.0)] if i in mains else [(k, k) for k in (1.0, 0.85, 0.7, 0.55, 0.4, 0.25, 0.1, 0.0)]
        for at, bt in tries:
            part = max(at, bt)
            sa, sb = float(a0[i] + (a[i] - a0[i]) * at), float(b0[i] + (b[i] - b0[i]) * bt)
            if 0.0 < part < 1.0 and off_curb(i, sa, sb) > askew:         # part of the way from one curb to the other is in line with neither
                continue
            da, db = sa - s0, sb - s0
            run = np.pi * np.sqrt(max(abs(da), abs(db)) / 2 / tight)
            held = s0 + np.sign(da) * min(abs(da), abs(db)) if da * db > 0 and g.length < 2 * run else s0
            found = None
            for mid, bl in ((s0, now), *((m, max(now, k * run)) for k in (1.0, 1.5, 2.0) for m in (held, s0))):
                p, u = drawn(i, mid, sa, sb, bl)
                if part == 0.0 or (np.all(bends(p) <= own) and not turns_more(turns(i, mid, sa, sb, bl), had) and depth(p, u) <= most):
                    found = (mid, bl)
                    break
                first = False
            if found:
                if not first:
                    if i in mains:
                        for f in forks:
                            if i in f.get("main", []):      # what the main line gives up, to the left of the way through
                                back = sa - a[i] if f["ends"][i] == 0 else -(sb - b[i])
                                if abs(back) > 1e-6:
                                    stayed.append(f)
                                for m in f["moved"]:
                                    if f["ends"][m] == 0:
                                        a[m] += back
                                    else:
                                        b[m] -= back
                    sh[i], a[i], b[i], blend[i] = found[0], sa, sb, found[1]
                    longer += min(at, bt) == 1.0
                    less += min(at, bt) < 1.0
                break
    return longer, less


def fork_report(forks: list[dict], keep: gpd.GeoDataFrame) -> None:
    """reports/forks.md: each fork whose branches leave from their side of the trunk (`fork_shift`)."""
    sid, nm = keep.seg_id.values, keep.stname.fillna("").values
    lines = ["# Forks of roads", "",
             "Generated by `pipeline network` (network.fork_shift; rule in `config.FORK_SHIFT`). Each branch leaves from "
             "its own side of the trunk: the leftmost with its left edge on the trunk's left edge, the rightmost on the "
             "right, blended back to its own line. On an expressway, a branch of the trunk's own name keeps its line, or runs along the trunk's far edge where it is narrower and the others all leave on one side; a two-way street that goes on two-way keeps its line.", "",
             f"Forks: {len(forks):,}, branches moved: {sum(len(f['moved']) for f in forks):,}.", "",
             "| trunk | street | width (m) | branches, left to right (width m) |", "|---|---|---:|---|"]
    for f in forks:
        lines.append(f"| {sid[f['trunk']]} | {nm[f['trunk']]} | {f['width']:.1f} | " + ", ".join(
            f"{sid[i]} ({w:.1f})" for i, w in zip(f["branches"], f["branch_widths"])) + " |")
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "forks.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def unfold_shift(lines, sh: np.ndarray, a: np.ndarray, b: np.ndarray) -> int:
    """Where a segment drawn at its shift would fold over itself (a narrow loop street, a tight bend shifted to its
    inside), the shift is cut, in halves, until no piece of the shifted line runs backwards and it crosses itself
    no more than the centreline does (to none at worst). Changes `sh`, `a`, and `b` in place; returns the segments cut."""
    cut = 0
    for i in np.flatnonzero((np.abs(sh) > 1e-6) | (np.abs(a) > 1e-6) | (np.abs(b) > 1e-6)):
        g = lines[i]
        if g is None or g.is_empty or g.geom_type != "LineString":
            continue
        g = g.simplify(0.5, preserve_topology=False)
        p = np.asarray(g.coords, dtype="float64")
        if len(p) < 3:
            continue
        simple = g.is_simple
        st = np.array([0, len(p)], dtype="uint32")
        f = 1.0
        while f > 0.05:
            v = vertex_shift(p.reshape(-1), st, np.array([0]), np.array([sh[i] * f]), np.array([a[i] * f]),
                             np.array([b[i] * f]))
            q = shift_paths(p.reshape(-1), st, np.zeros(1), v).reshape(-1, 2).astype("float64")
            # folded: a piece runs backwards (shifted past its bend's centre), or the line crosses itself
            back = np.any(np.sum(np.diff(q, axis=0) * np.diff(p, axis=0), axis=1) < 0)
            if not back and (LineString(q).is_simple or not simple):
                break
            f /= 2
        if f < 1.0:
            f = f if f > 0.05 else 0.0
            sh[i] *= f; a[i] *= f; b[i] *= f
            cut += 1
    return cut


def ramp_lines(keep: gpd.GeoDataFrame, lines: np.ndarray, width: np.ndarray, shift: np.ndarray) -> np.ndarray:
    """The segments' scene-metre lines with each at-grade ramp beside a street moved beside it (pipeline/ramp_merge.py),
    which writes the moved lines, and those redrawn by hand (hand_roads.py), for the later steps
    (data/scene/ramp_geoms.parquet)."""
    from . import ramp_merge                    # noqa: PLC0415
    cls = keep["class"].values.astype(int)
    shoulder = np.full(len(keep), np.nan)
    lp = SCENE / "road_lanes.parquet"
    if lp.exists():
        t = pd.read_parquet(lp).drop_duplicates("seg_id").set_index("seg_id").shoulder_m
        shoulder = keep.seg_id.map(t).values.astype("float64")
    deck = keep["deck_w"].values.astype("float64") if "deck_w" in keep else np.full(len(keep), np.nan)
    new, m, ml = ramp_merge.merge(np.asarray(lines, dtype=object), cls, width, shift, shoulder, np.isfinite(deck),
                                  keep.seg_id.values)
    new = hand_roads.redraw(new, keep.seg_id.values)
    ramp_merge.write(m, new, np.asarray(lines, dtype=object), keep.seg_id.values, ml, keep.stname.values)
    return new


def bridges_past_limits(lines: np.ndarray, cls: np.ndarray, city, bridges: list) -> tuple[np.ndarray, list[dict]]:
    """A street the City's centreline ends at the city limit on an OSM street bridge (the county line runs down the
    river or the creek) carried on along that bridge to the bridge's far end, so its deck reaches the far bank (Green
    Lane at Manayunk, the Cobbs and Poquessing Creek bridges). # heuristic, config.CITY_EDGE_BRIDGE: an end within
    edge_m of the limit that no other segment shares, an OSM bridge way (merged end to end) within near_m of it running
    its way (|cos| at least `cos`), whose remainder past the end lies outside the city. `lines` scene metres, `city`
    the city's polygon and `bridges` the merged bridge lines, both in scene metres. Returns the lines (a new object
    where carried on) and one row per street carried on."""
    P = config.CITY_EDGE_BRIDGE
    out, rows = lines.copy(), []
    if not bridges:
        return out, rows
    edge = city.boundary
    tree = shapely.STRtree(bridges)
    ok = [g is not None and g.geom_type == "LineString" and len(g.coords) >= 2 for g in lines]
    ends = np.array([[g.coords[0], g.coords[-1]] if k else [[np.nan] * 2] * 2 for g, k in zip(lines, ok)], float)
    flat = ends.reshape(-1, 2)
    fin = np.isfinite(flat[:, 0])
    etree = shapely.STRtree(shapely.points(flat[fin]))
    for i in np.flatnonzero(ok & (cls >= 2) & (cls <= 5)):
        g = lines[i]
        c = np.asarray(g.coords)
        for at_end in (False, True):
            p = c[-1] if at_end else c[0]
            pt = shapely.Point(p)
            if edge.distance(pt) > P["edge_m"] or len(etree.query(pt, predicate="dwithin", distance=1.0)) > 1:
                continue
            q = c[-2] if at_end else c[1]
            u = (p - q) / max(float(np.hypot(*(p - q))), 1e-9)          # the way out of the street at this end
            best = None
            for j in tree.query(pt, predicate="dwithin", distance=P["near_m"]):
                b = bridges[j]
                t = b.project(pt)
                a_, z_ = b.interpolate(max(t - 2.0, 0.0)), b.interpolate(min(t + 2.0, b.length))
                v = np.array([z_.x - a_.x, z_.y - a_.y]); v /= max(float(np.hypot(*v)), 1e-9)
                cs = float(u @ v)
                if abs(cs) < P["cos"]:
                    continue
                rest = substring(b, t, b.length) if cs > 0 else shapely.reverse(substring(b, 0.0, t))
                if rest.length < P["min_m"] or city.contains(shapely.Point(rest.coords[-1])):
                    continue
                d = b.distance(pt)
                if best is None or d < best[0]:
                    best = (d, rest)
            if best is None:
                continue
            more = np.asarray(best[1].coords)[1:]
            c = np.vstack([c, more]) if at_end else np.vstack([more[::-1], c])
            rows.append({"i": int(i), "added_m": float(best[1].length)})
        if len(c) != len(g.coords):
            out[i] = LineString(c)
    return out, rows


def street_bridge_lines() -> list:
    """The OSM street bridges (osm_street_bridges.json, the highways of OSM_STREET_BRIDGE_HIGHWAYS, no ford), merged
    end to end, scene metres."""
    p = RAW / "osm_street_bridges.json"
    if not p.exists():
        return []
    ways = [LineString([(q["lon"], q["lat"]) for q in e["geometry"]]) for e in json.loads(p.read_text()).get("elements", [])
            if e.get("geometry") and len(e["geometry"]) >= 2 and e.get("tags", {}).get("highway") in config.OSM_STREET_BRIDGE_HIGHWAYS
            and e.get("tags", {}).get("bridge") not in (None, "no", "low_water_crossing")]
    if not ways:
        return []
    merged = shapely.get_parts(shapely.line_merge(shapely.MultiLineString(list(to_scene_xy(gpd.GeoSeries(ways, crs=config.CRS_OUT)).values))))
    return list(merged)


# the roads' lines with those that run on through a fork left where they were, vertex for vertex the roads layer's
# (`undo_mains`; pipeline/terrain.py)
BEFORE_FORKS = "roads_before_forks.npz"


def undo_mains(forks: list[dict], a: np.ndarray, b: np.ndarray, before: tuple, blend_before: np.ndarray):
    """The segments' ends and blends as they would be with every road that runs on through a fork left on its own line:
    `before` and `blend_before`, theirs before the forks, but for an expressway's ramps, which keep the place beside the
    main line that the fork gave them, less whatever the main line itself moved. The terrain step takes heights along
    these lines, where a road's pieces meet end to end and a ramp is not in its expressway's lanes."""
    a0, b0 = before
    a1, b1, bl = a0.copy(), b0.copy(), blend_before.copy()
    for f in forks:
        if "curbs" in f:                                             # a street's fork
            continue
        aside = sum((a[m] if f["ends"][m] == 0 else -b[m]) - f["on"] for m in f["main"])     # left of the way through
        t = f["trunk"]
        (a1 if f["trunk_end"] == 0 else b1)[t] = (a if f["trunk_end"] == 0 else b)[t]
        for i in f["moved"]:
            if f["ends"][i] == 0:
                a1[i] = a[i] - aside
            else:
                b1[i] = b[i] + aside
            bl[i] = config.FORK_SHIFT["blend_m"]             # let go of afresh from there (tighten_forks)
    return a1, b1, bl


def deck_roadway(deck: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The roadway and each sidewalk of a street that fills a bridge deck `deck` metres wide."""
    walk = np.clip(config.SIDEWALK_SHARE * deck / (1 + 2 * config.SIDEWALK_SHARE), *config.SIDEWALK_RANGE_M)
    return deck - 2 * walk, walk


def drawn_widths(width: np.ndarray, deck: np.ndarray, cls: np.ndarray) -> np.ndarray:
    """Each road's roadway as drawn: `width`, or on a street that fills a bridge deck (`deck` metres, NaN off one) what the
    deck leaves it. An expressway or ramp keeps its own width on a bridge."""
    on = np.isfinite(deck) & ~np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES))
    return np.where(on, deck_roadway(np.where(on, deck, 0.0))[0], width)


def export_streets(streets: gpd.GeoDataFrame, named: list[str]) -> None:
    keep = streets[streets["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
    scene = to_scene_xy(keep.geometry)
    city_lines = scene.values
    # a street ending at the city limit on a bridge runs on to the bridge's far end (bridges_past_limits)
    city = to_scene_xy(gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry).union_all()
    carried, past = bridges_past_limits(scene.values, keep["class"].values.astype(int), city, street_bridge_lines())
    # and one on a Delaware bridge, back on its deck and on to New Jersey (river_decks.py)
    from . import river_decks
    carried, river = river_decks.carry(carried, keep["class"].values.astype(int), city)
    print(f"  streets on the Delaware bridges carried to the far bank: {len(river)}, {sum(r['added_m'] for r in river):,.0f} m; "
          f"{sum(r['stray_m'] > config.RIVER_DECK['stray_m'] for r in river)} ends put back on their deck")
    scene = gpd.GeoSeries(carried, index=scene.index, crs=scene.crs)
    print(f"  streets carried on along their bridge past the city limit: {len(past)} ends, "
          f"{sum(r['added_m'] for r in past):,.0f} m")
    # the lines that are no longer the City's, for the paint (markings.carry_on)
    new = np.flatnonzero(~shapely.equals_exact(scene.values, city_lines, 0.0) & ~shapely.is_missing(scene.values))
    pd.DataFrame({"seg_id": keep.seg_id.values[new].astype("int64"), "wkb": [shapely.to_wkb(scene.values[i]) for i in new]}
                 ).to_parquet(SCENE / "road_carried.parquet", index=False)
    seg_width = street_widths(keep)
    # each strip between its measured curbs, not centred on the centreline (centre_shift; data/scene/road_shift.parquet)
    shift = centre_shift(keep, seg_width, write=False)
    # a street no curb measures between the walls on its two sides (pipeline/wall_fit.py)
    fitted = wall_fit.fit(keep, seg_width)
    fitted.to_parquet(wall_fit.FILE, index=False)
    row = keep.seg_id.map(pd.Series(np.arange(len(fitted)), index=fitted.seg_id.values))
    has = row.notna().values
    seg_width[has] = fitted.width_m.values[row[has].astype(int)]
    shift[has] = fitted.shift_m.values[row[has].astype(int)]
    print(f"  streets without measured curbs fitted between their walls: {len(fitted):,}, "
          f"{int((fitted.shift_m.abs() >= 1).sum()):,} moved by 1 m or more")
    # an expressway's two carriageways side by side, not one over the other (highway_apart)
    hw_shift, apart, same = highway_apart(keep, seg_width)
    shift = shift + hw_shift
    print(f"  expressway carriageways: {apart:,} pairs moved apart where their strips overlapped, {same:,} pairs drawn "
          f"on one line set side by side")
    # the pieces of one street meet where they join (join_shift), and no shifted line folds over itself (unfold_shift)
    cls_all = keep["class"].values.astype(int)
    fixed = cls_all == 6
    if "deck_w" in keep:
        fixed |= np.isfinite(keep["deck_w"].values.astype("float64"))
    sh_a, sh_b, joins = join_shift(scene.values, keep.stname.fillna("").values, shift, fixed)
    blend = np.full(len(keep), np.nan)
    blend[cls_all == 1] = config.HIGHWAY_PAIRS["blend_m"]           # an expressway's shift changes over a longer run
    # the forks are laid out on the widths drawn, not the rule's: a road measured by hand has its measured width
    # (pipeline/hand_roads.py), and a street on a bridge is as wide as its deck leaves it
    hand_width, deck_w_seg = hand_roads.set_widths(
        keep.seg_id.values, seg_width, keep["deck_w"].values.astype("float64") if "deck_w" in keep else np.full(len(keep), np.nan))
    fork_width = drawn_widths(hand_width, deck_w_seg, cls_all)
    print(f"  roads drawn over 1 m off the rule's width, for the forks beside them: {int((np.abs(fork_width - seg_width) > 1.0).sum())}")
    ends_before = sh_a.copy(), sh_b.copy(), shift.copy()
    blend_before = blend.copy()
    forks = fork_shift(scene.values, cls_all, fork_width, sh_a, sh_b, blend, shift, keep.stname.fillna("").values,
                       at_tunnel_mouth(scene.values, street_tunnels()) |
                       (np.isfinite(keep["deck_w"].values.astype("float64")) if "deck_w" in keep else False),
                       ~np.isin(keep.oneway.astype(str).values, ("FT", "TF")))
    cut = tighten_forks(scene.values, cls_all, fork_width, shift, sh_a, sh_b, blend, forks)
    longer, less = gentle_forks(scene.values, cls_all, fork_width, shift, sh_a, sh_b, blend, *ends_before[:2], forks,
                                list(zip(keep.fnode_.astype(int), keep.tnode_.astype(int))))
    print(f"  roads a fork moves: {longer:,} eased over a longer run or held between two forks, {less:,} moved less")
    folds = unfold_shift(scene.values, shift, sh_a, sh_b)
    print(f"  centre shift: {joins:,} joins of a street's pieces blended; {len(forks):,} forks' branches set to their "
          f"side of the trunk, {cut:,} of them brought back to their own line sooner; {folds:,} segments' shifts cut so they do not fold")
    fork_report(forks, keep)
    # the roads drawn by hand (pipeline/hand_roads.py), last, so no other road's place depends on them: their line is
    # the drawn one, no shift applies to it, and their measured width takes the place of the rule's
    by_hand = hand_roads.redrawn(keep.seg_id.values)
    a1, b1, blend_1 = undo_mains(forks, sh_a, sh_b, ends_before[:2], blend_before)
    tighten_forks(scene.values, cls_all, fork_width, ends_before[2], a1, b1, blend_1, [f for f in forks if "curbs" not in f])
    for v in (shift, sh_a, sh_b, *ends_before, a1, b1):
        v[by_hand] = 0.0
    # at-grade ramps beside a street drawn beside it, not over it (pipeline/ramp_merge.py)
    lines = ramp_lines(keep, scene.values, seg_width, shift)
    # where such a ramp is already beside its street, a fork does not move that end as well; its other end stays as moved
    for v, v1, v0, e in ((sh_a, a1, ends_before[0], 1.0), (sh_b, b1, ends_before[1], -1.0)):
        at = e * np.array([1.0, 10.0, 20.0])            # metres in from that end
        beside = np.array([p is not None and q is not None and p is not q and p.geom_type == q.geom_type == "LineString"
                           and shapely.distance(shapely.line_interpolate_point(p, at), q).max() > 0.5
                           for p, q in zip(lines, scene.values)]) & (cls_all == 6)
        v[beside] = v1[beside] = v0[beside]
    pd.DataFrame({"seg_id": keep.seg_id.values, "shift_m": shift.astype("float32"), "shift_a_m": sh_a.astype("float32"),
                  "shift_b_m": sh_b.astype("float32"), "blend_m": blend.astype("float32"),
                  "fork_m": (shift - ends_before[2]).astype("float32"), "fork_a_m": (sh_a - ends_before[0]).astype("float32"),
                  "fork_b_m": (sh_b - ends_before[1]).astype("float32"),      # how far a fork moved it, for a crosswalk across it
                  "fnode": keep.fnode_.values.astype("int64"), "tnode": keep.tnode_.values.astype("int64")}).to_parquet(
        SCENE / "road_shift.parquet", index=False)
    hand_roads.set_shoulders(keep.seg_id.values, seg_width, hand_width)
    pos, starts, src = paths(lines, simplify_m=0.5)
    seg_len = np.array([g.length if g is not None and not g.is_empty else 0.0 for g in scene.values])
    cls = keep["class"].values[src].astype("uint8")
    width = hand_width[src].astype("float32")
    # sidewalk band each side (illustrative; drawn only where there is town): none on expressways and ramps
    lo, hi = config.SIDEWALK_RANGE_M
    walk = np.where(np.isin(cls, list(config.STREET_WIDTH_RULE_CLASSES)), 0.0,
                    np.clip(config.SIDEWALK_SHARE * width, lo, hi)).astype("float32")
    # beside a divided road's grass median the band leaves most of the median as ground (pipeline/divided.py)
    walk = np.minimum(walk, divided.median_walk(np.full(len(seg_width), np.inf), seg_width, street_twins(keep))[src])
    # a street on one of the street bridges fills its deck: roadway and sidewalks together the deck's measured width
    deck_w = deck_w_seg[src]
    on = np.isfinite(deck_w) & (walk > 0)
    width[on], walk[on] = deck_roadway(deck_w[on])
    # the same lines with the roads that run on through a fork left on their own, for the terrain step's heights
    s0 = ends_before[2]
    before = shift_paths(pos, starts, s0[src], vertex_shift(pos, starts, src, s0, a1, b1, seg_len, blend_1))
    pos = shift_paths(pos, starts, shift[src], vertex_shift(pos, starts, src, shift, sh_a, sh_b, seg_len, blend))
    np.savez_compressed(SCENE / BEFORE_FORKS, positions=before, startIndices=np.asarray(starts))
    # where a road goes on at another width, the wide roadway eases into the narrow one (pipeline/width_tapers.py)
    first, last = keep["start"].values[src].astype("float64"), keep["end"].values[src].astype("float64")
    standing = to_scene_xy(gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["geometry"]).geometry).values
    eased = width_tapers.tapers(np.asarray(pos).reshape(-1, 2), np.asarray(starts).astype(int), width, walk, cls,
                                (first <= 2026) & (last > 2026), standing[shapely.area(standing) >= config.WALL_FIT["building_m2"]])
    eased = width_tapers.rest(np.asarray(pos).reshape(-1, 2), np.asarray(starts).astype(int), width, walk, cls,
                              (first <= 2026) & (last > 2026), keep.fnode_.values[src], keep.tnode_.values[src],
                              keep.stname.fillna("").values[src], keep.oneway.astype(str).values[src],
                              standing[shapely.area(standing) >= config.WALL_FIT["building_m2"]], eased)
    print(f"  changes of width along a road eased: {len(eased):,}")
    shut = width_tapers.closed(np.asarray(pos).reshape(-1, 2), np.asarray(starts).astype(int), width, cls,
                                    (first <= 2026) & (last > 2026), keep.fnode_.values[src], keep.tnode_.values[src],
                                    keep.stname.fillna("").values[src])
    print(f"  road ends run on to where the pieces meet: {len(shut):,}")
    write_layer(SCENE, "roads", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1), "width": (width, 1), "walk": (walk, 1),
        "start": (keep["start"].values[src].astype("float32"), 1),
        "end": (keep["end"].values[src].astype("float32"), 1),
        "cls": (cls, 1), "conf": (keep["conf"].values[src].astype("uint8"), 1),
        "group": (keep["group"].values[src].astype("int32"), 1),
    }, meta={"named_ids": named, "classes": "1 expressway, 2 major arterial, 3 minor arterial, 4 collector, 5 local, 6 ramp",
             "tapers": eased, "closes": shut})
    print(f"roads: {len(starts)-1} paths, {len(pos)//2} vertices")


# ---------------------------------------------------------------------------
# OpenHistoricalMap: dated transport lines (motorways for cross-checks, rail for its own layer)
# ---------------------------------------------------------------------------

OHM_FILE = RAW / "ohm_transport.parquet"
# OHM's `tram` lines are left out: the trolley track in the streets is drawn from OpenStreetMap (pipeline/osm_features.py),
# whose map of it is whole, and OHM's few lines would draw the same track a second time.
OHM_RAIL = {"rail", "light_rail", "subway"}


def _tile_xy(lon: float, lat: float, z: int) -> tuple[int, int]:
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def _ohm_tile(url: str, tries: int = 4) -> requests.Response | None:
    """One tile; None where OHM has none (404). Any other failure stops the run after `tries`: a tile passed over would
    leave its rail lines out of the city without a word."""
    why = ""
    for k in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=60)
            if r.status_code in (200, 204, 404):
                return r if r.status_code == 200 else None
            why = f"HTTP {r.status_code}"
        except requests.RequestException as e:
            why = str(e)
        time.sleep(2 * (k + 1))
    raise SystemExit(f"ohm: {url} failed {tries} times: {why}")


def load_ohm_transport() -> gpd.GeoDataFrame:
    """OHM's lines from the copy that `pipeline fetch --only ohm` keeps, so that an edit there reaches the city when we
    fetch again and not in the middle of a rebuild."""
    if not OHM_FILE.exists():
        raise SystemExit(f"{OHM_FILE} missing; run `pipeline fetch --only ohm`")
    return gpd.read_parquet(OHM_FILE)


def fetch_ohm_transport(z: int = 13) -> gpd.GeoDataFrame:
    """Decode OHM vector tiles over the scene bbox into lon/lat linestrings with dates."""
    x0, y1 = _tile_xy(config.SCENE_BBOX[0], config.SCENE_BBOX[1], z)
    x1, y0 = _tile_xy(config.SCENE_BBOX[2], config.SCENE_BBOX[3], z)
    rows = []
    n_tiles = 0
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            r = _ohm_tile(config.OHM_TILE.format(z=z, x=x, y=y))
            if r is None or not r.content:
                continue
            n_tiles += 1
            n = 2 ** z
            # tile bounds in lon/lat
            lon_a = x / n * 360 - 180
            lon_b = (x + 1) / n * 360 - 180
            lat_a = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1) / n))))
            lat_b = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
            t = mapbox_vector_tile.decode(r.content, default_options={"y_coord_down": False})
            lay = t.get("transport_lines")
            if not lay:
                continue
            extent = lay.get("extent", 4096)
            for f in lay["features"]:
                p = f["properties"]
                typ = p.get("type")
                if typ not in {"motorway", "motorway_link", "trunk", "rail", "light_rail", "subway", "tram", "abandoned", "disused"}:
                    continue
                g = f["geometry"]
                lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
                for ln in lines:
                    ll = []
                    for px, py in ln:
                        lon = lon_a + (px / extent) * (lon_b - lon_a)
                        # mercator y within tile
                        my = py / extent
                        lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1 - my) / n))))
                        ll.append((lon, lat))
                    if len(ll) >= 2:
                        rows.append({"type": typ, "name": p.get("name"), "start": p.get("start_decdate"),
                                     "end": p.get("end_decdate"), "osm_id": p.get("osm_id") or p.get("id"),
                                     "geometry": LineString(ll)})
    g = gpd.GeoDataFrame(rows, crs=config.CRS_OUT) if rows else gpd.GeoDataFrame(columns=["type", "name", "start", "end", "osm_id", "geometry"], crs=config.CRS_OUT)
    print(f"ohm: {n_tiles} tiles, {len(g)} transport features; dated: {g['start'].notna().sum() if len(g) else 0}")
    return g


def export_bridges() -> None:
    """The Delaware River bridges' decks, whole, from data/manual/bridges.geojson (tools/make_bridges.py): the street
    centerlines stop at the county line in mid-river, so the bridges would otherwise end halfway across."""
    path = MANUAL / "bridges.geojson"
    if not path.exists():
        return
    b = gpd.read_file(path).to_crs(config.CRS_OUT).reset_index(drop=True)
    scene = to_scene_xy(b.geometry)
    pos, starts, src = paths(scene.values, simplify_m=0.5)
    write_layer(SCENE, "bridges", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (b["start_year"].values[src].astype("float32"), 1),
        "end": (b["end_year"].values[src].astype("float32"), 1),
        "width": (b["width_m"].values[src].astype("float32"), 1),
    }, meta={"source": "OpenStreetMap (c) OpenStreetMap contributors, ODbL; opening years from data/manual/road_dates.yaml"})
    print(f"bridges: {len(starts)-1} deck paths")


def manual_rail() -> gpd.GeoDataFrame:
    """The elevated railways and viaducts that OHM lacks: geometry from data/manual/rail_elevated.geojson
    (tools/make_rail_elevated.py), dates and structure from data/manual/rail_dates.yaml, joined by `id`. A piece with
    status needs_check is drawn at its dates with conf 0. The structure is drawn until
    `removed` where the piece gives one (the day its demolition began), else until `end` (its last train)."""
    from .timemodel import date_to_decimal
    path, dpath = MANUAL / "rail_elevated.geojson", MANUAL / "rail_dates.yaml"
    cols = ["type", "start", "end", "conf", "elev", "deck", "deck_z", "geometry"]
    if not path.exists() or not dpath.exists():
        return gpd.GeoDataFrame(columns=cols, crs=config.CRS_OUT)
    pieces = {p["id"]: p for p in yaml.safe_load(dpath.read_text(encoding="utf-8"))["lines"]}
    g = gpd.read_file(path).to_crs(config.CRS_OUT)
    missing = sorted(set(g["id"]) - set(pieces))
    if missing:
        raise SystemExit(f"rail_elevated.geojson ids not in rail_dates.yaml: {missing}; re-run tools/make_rail_elevated.py")
    rows = []
    for i, gid in zip(g.index, g["id"]):
        p = pieces[gid]
        elev = int(p.get("elev", 0))
        deck = float(p["deck_m"]) if "deck_m" in p else config.RAIL_DECK_M[p["deck"]] if elev in (1, 2) else 0.0
        rows.append({"type": "rail" if p.get("kind", 1) == 1 else "subway",
                     "start": date_to_decimal(p["start"]),
                     "end": _rail_drawn_end(p),
                     "conf": 0 if p.get("status") == "needs_check" else int(p.get("confidence", 1)),
                     "elev": elev, "deck": deck, "deck_z": p.get("deck_z") if elev == 3 else None,
                     "geometry": g.geometry[i]})
    return gpd.GeoDataFrame(rows, columns=cols, crs=config.CRS_OUT)


def _rail_drawn_end(p: dict) -> float:
    """When a rail piece leaves the scene: `removed` (its structure came down) if given, else `end` (its last train),
    else never."""
    from .timemodel import date_to_decimal
    last = p.get("removed") if p.get("removed") is not None else p.get("end")
    return date_to_decimal(last) if last is not None else config.FOREVER


RAIL_STATUSES = {"verified", "needs_url", "needs_check"}


def check_rail_dates(err, warn) -> None:
    """data/manual/rail_dates.yaml against the rule that every date has a source, and against rail_elevated.geojson."""
    from .timemodel import date_to_decimal
    dpath, gpath = MANUAL / "rail_dates.yaml", MANUAL / "rail_elevated.geojson"
    if not dpath.exists():
        return
    pieces = yaml.safe_load(dpath.read_text(encoding="utf-8"))["lines"]
    seen = set()
    for p in pieces:
        pid = p.get("id", "?")
        if pid in seen:
            err(f"rail_dates {pid}: duplicate id")
        seen.add(pid)
        st = p.get("status")
        if st not in RAIL_STATUSES:
            err(f"rail_dates {pid}: status must be one of {sorted(RAIL_STATUSES)}")
        try:
            s = date_to_decimal(p["start"])
            e = date_to_decimal(p["end"]) if p.get("end") is not None else config.FOREVER
            if not s < e:
                err(f"rail_dates {pid}: start {p['start']} not before end {p.get('end')}")
            if p.get("removed") is not None:
                if p.get("end") is None:
                    err(f"rail_dates {pid}: removed {p['removed']} without an end (the last train)")
                elif not e <= date_to_decimal(p["removed"]):
                    err(f"rail_dates {pid}: removed {p['removed']} before end {p['end']}")
                if p.get("kind", 1) == 1:
                    # traffic.py runs trains on kind 1 rail until its drawn end, which `removed` would extend
                    err(f"rail_dates {pid}: removed is for kind 2 pieces; trains on a kind 1 piece would run until it")
        except (KeyError, ValueError) as ex:
            err(f"rail_dates {pid}: bad dates ({ex})")
        srcs = p.get("sources") or []
        if st != "needs_check" and not srcs:
            err(f"rail_dates {pid}: no sources")
        if st == "verified" and not any(x.get("url") for x in srcs):
            err(f"rail_dates {pid}: status verified but no source has a url")
        if st == "needs_check":
            if p.get("confidence", 0) != 0:
                err(f"rail_dates {pid}: needs_check must have confidence 0")
            warn(f"rail_dates {pid}: needs_check (drawn at its dates with conf 0)")
        elif st == "needs_url":
            warn(f"rail_dates {pid}: needs a primary-source URL")
        elev = p.get("elev", 0)
        if elev not in (0, 1, 2, 3):
            err(f"rail_dates {pid}: elev must be 0, 1, 2, or 3")
        if elev == 3 and (len(p.get("deck_z") or []) < 2 or any(len(q) != 3 for q in p["deck_z"])):
            err(f"rail_dates {pid}: elev 3 needs deck_z, two or more of [lon, lat, height]")
        if elev in (1, 2) and "deck_m" not in p and p.get("deck") not in config.RAIL_DECK_M:
            err(f"rail_dates {pid}: elevated piece needs deck_m or deck in {sorted(config.RAIL_DECK_M)}")
    if not gpath.exists():
        err("rail_elevated.geojson missing; run tools/make_rail_elevated.py")
        return
    ids = {f["properties"]["id"] for f in json.loads(gpath.read_text(encoding="utf-8"))["features"]}
    for pid in sorted(seen - ids):
        err(f"rail_dates {pid}: no geometry in rail_elevated.geojson; run tools/make_rail_elevated.py")
    for pid in sorted(ids - seen):
        err(f"rail_elevated.geojson {pid}: no entry in rail_dates.yaml")


def export_rail(ohm: gpd.GeoDataFrame) -> None:
    """OHM's dated rail, plus the elevated railways and viaducts (manual_rail). `elev` tells how a path stands: 0 OHM
    (the terrain step decides from OSM structures), 1 on an elevated structure, 2 a ramp from a portal or the ground
    (first vertex) up to the structure (last vertex); `deck` is the rail's height over the street on the structure (m)."""
    rail = ohm[ohm["type"].isin(OHM_RAIL)].copy()
    rail = rail[rail.geometry.intersects(box(*config.SCENE_BBOX))]
    rail["start"] = pd.to_numeric(rail["start"], errors="coerce").fillna(1850.0)
    rail["conf"] = np.where(pd.to_numeric(ohm.loc[rail.index, "start"], errors="coerce").notna(), 1, 0).astype("uint8")
    rail["end"] = pd.to_numeric(rail["end"], errors="coerce").fillna(config.FOREVER)
    rail["elev"], rail["deck"] = 0, 0.0
    man = manual_rail()
    rail = pd.concat([rail[["type", "start", "end", "conf", "elev", "deck", "geometry"]], man], ignore_index=True)
    rail = gpd.GeoDataFrame(rail, geometry="geometry", crs=config.CRS_OUT)
    # today's running track that neither has, from OpenStreetMap (pipeline/rail_gaps.py)
    from . import rail_gaps
    rail = gpd.GeoDataFrame(pd.concat([rail, rail_gaps.fill(rail.geometry[rail["end"] > config.YEAR_MAX])], ignore_index=True),
                            geometry="geometry", crs=config.CRS_OUT)
    # lines gone before the scene's first year leave the bundle here, before the paths are numbered (pipeline/trim.py)
    gone = rail["end"].to_numpy(dtype=float) < config.TRIM_BEFORE
    print(f"rail: {int(gone.sum())} lines ended before {config.TRIM_BEFORE:g} left out")
    rail = rail[~gone].reset_index(drop=True)
    # a fixed order, so the paths' numbers do not follow the order OHM's tiles arrive in (checks that group by path,
    # such as pipeline/rail_checks.py's overlap count, otherwise drift between identical scenes)
    rail = (rail.assign(_k=rail.geometry.to_wkb(hex=True))
            .sort_values(["type", "start", "end", "_k"], kind="mergesort").drop(columns="_k").reset_index(drop=True))
    # dedupe segments repeated across tile edges by rounding
    scene = to_scene_xy(rail.geometry)
    pos, starts, src = paths(scene.values, simplify_m=1.0)
    kind = np.array([1 if t == "rail" else 2 for t in rail["type"].values[src]], dtype="uint8")
    # a surveyed viaduct's deck heights, in scene metres, by path (the terrain step's elev 3)
    deck_z = {}
    for k, j in enumerate(src):
        if rail["elev"].values[j] == 3:
            q = np.array(rail["deck_z"].values[j], dtype="float64")
            x, y = lonlat_to_scene(q[:, 0], q[:, 1])
            deck_z[str(k)] = np.round(np.c_[x, y, q[:, 2]], 2).tolist()
    write_layer(SCENE, "rail", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (rail["start"].values[src].astype("float32"), 1),
        "end": (rail["end"].values[src].astype("float32"), 1),
        "kind": (kind, 1), "conf": (rail["conf"].values[src].astype("uint8"), 1),
        "elev": (rail["elev"].values[src].astype("uint8"), 1),
        "deck": (rail["deck"].values[src].astype("float32"), 1),
    }, meta={"source": "OpenHistoricalMap transport_lines (CC0); elevated railways and viaducts from "
                       "data/manual/rail_elevated.geojson (OpenStreetMap, ODbL; City street centerline) dated by "
                       "data/manual/rail_dates.yaml; running track OHM lacks from data/manual/rail_running.geojson "
                       "(OpenStreetMap, ODbL; pipeline/rail_gaps.py)",
             "note": "kind 1 rail, 2 light rail/tram/subway/rapid transit; elev 0 OHM (terrain decides), 1 on an "
                     "elevated structure, 2 ramp from the first vertex (grade or portal) up to the last, 3 a viaduct "
                     "straight between the surveyed heights of deck_z (by path: x, y, NAVD88 m); deck: the rail's "
                     "height over the street on the structure, m", "deck_z": deck_z})
    print(f"rail: {len(starts)-1} paths ({len(man)} elevated pieces from data/manual)")
    export_rail_river_bridges()


RIVER_BRIDGES = MANUAL / "rail_river_bridges.yaml"
RIVER_TRUSSES = {"through", "deck", "none"}
# open_spandrel, filled_spandrel: as the source says; spandrel_unknown: the source names arches but not their spandrels,
# which are then drawn open (app/src/scene/elevated.ts addArch, # heuristic)
RIVER_ARCHES = {"open_spandrel", "filled_spandrel", "spandrel_unknown"}
RIVER_FIELDS = ("span_ft", "approach_span_ft", "truss", "truss_depth_ft", "truss_ft", "arch", "stands_to", "layout", "lift_towers")
RIVER_LAYOUT_TRUSSES = {"petit", "pratt", "warren"}
FT_M = 0.3048


def load_rail_river_bridges() -> list[dict]:
    """data/manual/rail_river_bridges.yaml: the rail bridges over water whose span, truss, or standing years a source
    gives (app/src/scene/elevated.ts RAIL_RIVER; DESIGN.md 7, "Rail bridges over water")."""
    if not RIVER_BRIDGES.exists():
        return []
    return yaml.safe_load(RIVER_BRIDGES.read_text(encoding="utf-8")).get("bridges") or []


def _stands_to(b: dict) -> float | None:
    from .timemodel import date_to_decimal
    v = b.get("stands_to")
    return None if v is None else config.FOREVER if v == "standing" else date_to_decimal(v)


def check_rail_river_bridges(err, warn) -> None:
    """Each entry's fields against its sources: a figure is used only if a source says it."""
    seen: set[str] = set()
    for b in load_rail_river_bridges():
        bid = b.get("id", "?")
        where = f"rail_river_bridges {bid}"
        if bid in seen:
            err(f"{where}: duplicate id")
        seen.add(bid)
        bb = b.get("bbox") or []
        if len(bb) != 4 or not (bb[0] < bb[2] and bb[1] < bb[3]):
            err(f"{where}: bbox must be [west, south, east, north]")
        st = b.get("status")
        if st not in RAIL_STATUSES:
            err(f"{where}: status must be one of {sorted(RAIL_STATUSES)}")
        if b.get("truss") is not None and b["truss"] not in RIVER_TRUSSES:
            err(f"{where}: truss must be one of {sorted(RIVER_TRUSSES)}")
        if b.get("arch") is not None and b["arch"] not in RIVER_ARCHES:
            err(f"{where}: arch must be one of {sorted(RIVER_ARCHES)}")
        try:
            _stands_to(b)
        except Exception as ex:  # noqa: BLE001
            err(f"{where}: bad stands_to ({ex})")
        srcs = b.get("sources") or []
        if not srcs:
            err(f"{where}: no sources")
        covered = {f for s_ in srcs for f in (s_.get("for") or [])}
        for f in RIVER_FIELDS:
            if b.get(f) is not None and f not in covered and st != "needs_check":
                err(f"{where}: {f} given but no source is `for` it")
        for f in covered - set(RIVER_FIELDS):
            err(f"{where}: a source is `for` {f}, which is not a field")
        if st == "verified" and not any("http" in str(s_.get("cite", "")) for s_ in srcs):
            err(f"{where}: status verified but no source has a url")
        if st == "needs_check":
            warn(f"{where}: needs_check (its figures are not used; the crossing takes the rule)")
        for item in b.get("layout") or []:
            if ("span_ft" in item) == ("pier_ft" in item):
                err(f"{where}: a layout item is a span (span_ft) or a pier (pier_ft): {item}")
            elif "span_ft" in item and item.get("truss") not in RIVER_LAYOUT_TRUSSES:
                err(f"{where}: a layout span's truss must be one of {sorted(RIVER_LAYOUT_TRUSSES)}: {item}")
        lt = b.get("lift_towers")
        if lt is not None:
            if not any(i.get("tower") for i in b.get("layout") or []):
                err(f"{where}: lift_towers needs a layout with a `tower` pier")
            if not lift_tower_outline(str(lt.get("bin"))):
                err(f"{where}: lift_towers bin {lt.get('bin')} is not in the City's footprints")


def lift_tower_outline(bin_: str):
    """The City footprint `bin_` (a lift tower: rail_river_bridges.yaml lift_towers) as (lon/lat polygon, height over
    its base in metres), or None."""
    import geopandas as gpd
    from .paths import RAW
    path = RAW / config.FOOTPRINTS_FILE
    if not path.exists():
        return None
    fp = gpd.read_parquet(path, columns=["bin", "base_elevation", "max_hgt", "geometry"])
    t = fp[fp["bin"].astype(str) == bin_]
    if t.empty:
        return None
    r = t.iloc[0]
    return t.to_crs(4326).geometry.iloc[0], float(r["max_hgt"] - r["base_elevation"]) * FT_M


def structure_bins() -> set[str]:
    """City footprints left out of the buildings: those a rail river bridge draws as its own structure (a lift tower),
    and the small ones standing in today's water (water_structures.json, written by export_water_structures)."""
    out = {str(b["lift_towers"]["bin"]) for b in load_rail_river_bridges()
           if b.get("lift_towers") and b.get("status") != "needs_check"}
    path = SCENE / "water_structures.json"
    if path.exists():
        out |= {str(r["bin"]) for r in json.loads(path.read_text())}
    return out


def export_water_structures() -> None:
    """water_structures.json in data/scene: the City footprints at least WATER_STRUCTURE_SHARE inside today's water and
    under WATER_STRUCTURE_MAX_M2 (# heuristic, config): piers, dolphins, and lights in the river that the City mapped as
    buildings. structure_bins() leaves them out of the buildings; reports/water_structures.md lists them."""
    path = RAW / config.FOOTPRINTS_FILE
    fp = gpd.read_parquet(path, columns=["bin", "base_elevation", "max_hgt", "geometry"]).to_crs(config.CRS_WORK)
    water = load_tiger_water().to_crs(config.CRS_WORK)
    m2 = config.FT_TO_M ** 2
    area = fp.geometry.area * m2
    cand = fp[(area < config.WATER_STRUCTURE_MAX_M2).values]
    cand = cand[cand.geometry.intersects(water.geometry.union_all())]
    wet = cand.geometry.intersection(water.geometry.union_all()).area * m2
    share = wet / (cand.geometry.area * m2)
    keep = cand[(share >= config.WATER_STRUCTURE_SHARE).values].copy()
    keep["share"] = share[keep.index]
    keep["area_m2"] = keep.geometry.area * m2
    keep["height_m"] = (keep["max_hgt"] - keep["base_elevation"]) * config.FT_TO_M
    ll = keep.geometry.centroid.to_crs(4326)
    rows = [{"bin": str(r.bin), "lon": round(float(p.x), 6), "lat": round(float(p.y), 6), "area_m2": round(float(r.area_m2), 1),
             "share": round(float(r.share), 3), "height_m": round(float(r.height_m), 1) if pd.notna(r.height_m) else None}
            for r, p in zip(keep.itertuples(), ll)]
    rows.sort(key=lambda r: r["bin"])
    (SCENE / "water_structures.json").write_text(json.dumps(rows, separators=(",", ":")))
    lines = ["# City footprints standing in the water", "",
             f"Footprints under {config.WATER_STRUCTURE_MAX_M2:g} m2 with at least {config.WATER_STRUCTURE_SHARE:.0%} of their "
             "area in today's water (TIGER area water) are structures in the river, not buildings, and are left out of the "
             "buildings layer (config.WATER_STRUCTURE_SHARE, WATER_STRUCTURE_MAX_M2; pipeline/network.py "
             "export_water_structures). Larger footprints over water (pier sheds) stay buildings.", "",
             f"Left out: {len(rows)}", "", "| BIN | lat | lon | area m2 | share in water | height m |", "|---|---|---|---|---|---|"]
    lines += [f"| {r['bin']} | {r['lat']} | {r['lon']} | {r['area_m2']} | {r['share']:.2f} | {r['height_m']} |" for r in rows]
    (REPORTS / "water_structures.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"water structures: {len(rows)} small footprints in the water left out of the buildings")


def export_rail_river_bridges() -> None:
    """rail_river_bridges.json in data/scene: each entry's bbox as a ring in scene metres, with the figures its sources
    give (needs_check entries left out)."""
    out = []
    for b in load_rail_river_bridges():
        if b.get("status") == "needs_check":
            continue
        w, s_, e, n = b["bbox"]
        x, y = lonlat_to_scene(np.array([w, e, e, w]), np.array([s_, s_, n, n]))
        out.append({
            "id": b["id"], "ring": [round(float(v), 2) for xy in zip(x, y) for v in xy],
            "span_m": round(b["span_ft"] * FT_M, 2) if b.get("span_ft") is not None else None,
            "approach_span_m": round(b["approach_span_ft"] * FT_M, 2) if b.get("approach_span_ft") is not None else None,
            "truss": b.get("truss"),
            "truss_depth_m": round(b["truss_depth_ft"] * FT_M, 2) if b.get("truss_depth_ft") is not None else None,
            "truss_m": round(b["truss_ft"] * FT_M, 2) if b.get("truss_ft") is not None else None,
            "arch": b.get("arch"),
            "stands_to": _stands_to(b),
        })
        if b.get("layout"):
            out[-1]["layout"] = [{"span_m": round(i["span_ft"] * FT_M, 2), "truss": i["truss"],
                                  "depth_m": round(i["depth_ft"] * FT_M, 2) if i.get("depth_ft") else None,
                                  "panel_m": round(i["panel_ft"] * FT_M, 2) if i.get("panel_ft") else None,
                                  "lift": bool(i.get("lift"))} if "span_ft" in i else
                                 {"pier_m": round(i["pier_ft"] * FT_M, 2), "tower": bool(i.get("tower"))} for i in b["layout"]]
        if b.get("lift_towers"):
            poly, h = lift_tower_outline(str(b["lift_towers"]["bin"]))
            ox, oy = lonlat_to_scene(*np.asarray(poly.exterior.coords)[:-1].T)
            out[-1]["towers"] = {"ring": [round(float(v), 2) for xy in zip(ox, oy) for v in xy], "height_m": round(h, 2),
                                 "start": float(b["lift_towers"]["start_year"])}
    (SCENE / "rail_river_bridges.json").write_text(json.dumps(out, separators=(",", ":")))
    print(f"rail river bridges: {len(out)} with sourced figures")


def rail_only() -> None:
    """Rewrite only the rail layer (`python -m pipeline.network rail`)."""
    export_rail(load_ohm_transport())


def ohm_coverage_report(streets: gpd.GeoDataFrame, named: list[str], ohm: gpd.GeoDataFrame) -> None:
    lines = ["# OpenHistoricalMap coverage (Philadelphia scene bbox)", "",
             f"Transport features decoded: {len(ohm)}; dated: {pd.to_numeric(ohm['start'], errors='coerce').notna().sum() if len(ohm) else 0}", "",
             "| type | features | dated |", "|---|---|---|"]
    if len(ohm):
        for typ, grp in ohm.groupby("type"):
            lines.append(f"| {typ} | {len(grp)} | {pd.to_numeric(grp['start'], errors='coerce').notna().sum()} |")
        mw = ohm[ohm["type"].isin({"motorway", "motorway_link", "trunk"})].to_crs(config.CRS_WORK)
        mw_start = pd.to_numeric(mw["start"], errors="coerce")
        lines += ["", "## Expressway dates: our road_dates.yaml vs nearest dated OHM way (within 30 m)", "",
                  "| group | ours | OHM median start | OHM n |", "|---|---|---|---|"]
        tree = shapely.STRtree(mw.geometry.values)
        for gi, gid in enumerate(named):
            segs = streets[streets.group == gi]
            if segs.empty or not segs["class"].isin({1, 6, 9, 10}).any():
                continue
            pairs = tree.query(segs.geometry.values, predicate="dwithin", distance=30 / config.FT_TO_M)
            vals = mw_start.values[pairs[1]] if len(pairs[1]) else np.array([])
            vals = vals[~np.isnan(vals)] if len(vals) else vals
            med = f"{np.median(vals):.1f}" if len(vals) else "none"
            lines.append(f"| {gid} | {segs['start'].iloc[0]:.1f} | {med} | {len(vals)} |")
    (REPORTS / "ohm_coverage.md").write_text("\n".join(lines) + "\n")
    print(f"wrote {REPORTS / 'ohm_coverage.md'}")


# ---------------------------------------------------------------------------
# Water, parks, land
# ---------------------------------------------------------------------------

def load_tiger_water() -> gpd.GeoDataFrame:
    frames = []
    for fips in config.TIGER_COUNTIES:
        zp = RAW / f"tiger_areawater_{fips}.zip"
        if not zp.exists():
            continue
        frames.append(gpd.read_file(zp))
    w = pd.concat(frames, ignore_index=True)
    w = gpd.GeoDataFrame(w, crs=frames[0].crs).to_crs(config.CRS_OUT)
    w = w[w.geometry.intersects(box(*config.SCENE_BBOX))].copy()
    # drop tiny ponds (< 2,000 m2) that just add triangles
    w = w[w.to_crs(config.CRS_WORK).geometry.area * (config.FT_TO_M ** 2) > 2000].reset_index(drop=True)
    return w


def date_standing_water(standing: gpd.GeoDataFrame, blocks: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Ponds, lakes, reservoirs and canals with start = first_built of the nearest block within
    STANDING_WATER_BLOCK_SEARCH_M, else the TIGER year (no evidence of an earlier date). Same CRS as `standing`."""
    ft = 1 / config.FT_TO_M
    sw = standing.to_crs(config.CRS_WORK)[["geometry"]].reset_index(drop=True)
    bl = blocks.to_crs(config.CRS_WORK)[["first_built", "geometry"]].dropna()
    near = gpd.sjoin_nearest(sw, bl, how="left", max_distance=config.STANDING_WATER_BLOCK_SEARCH_M * ft)
    fb = near[~near.index.duplicated()]["first_built"].reindex(sw.index).astype(float).values
    sw["start"] = np.where(np.isfinite(fb), fb, float(config.SHORELINE_TODAY_YEAR))
    sw["end"] = config.FOREVER
    return sw.to_crs(standing.crs)


def grid_pieces(g, cell_m: float) -> list:
    """Polygon `g` (scene metres) cut on a cell_m grid; small polygons come back whole."""
    minx, miny, maxx, maxy = g.bounds
    xs = np.arange(np.floor(minx / cell_m) * cell_m, maxx, cell_m)
    ys = np.arange(np.floor(miny / cell_m) * cell_m, maxy, cell_m)
    if len(xs) * len(ys) <= 1:
        return [g]
    X, Y = np.meshgrid(xs, ys)
    boxes = shapely.box(X.ravel(), Y.ravel(), X.ravel() + cell_m, Y.ravel() + cell_m)
    shapely.prepare(g)
    boxes = boxes[shapely.intersects(g, boxes)]
    out = []
    for p in shapely.intersection(boxes, g):
        for q in getattr(p, "geoms", [p]):
            if q.geom_type == "Polygon" and q.area > 1.0:
                out.append(q)
    return out


def shore_times(start: np.ndarray, end: np.ndarray) -> np.ndarray:
    """A year inside each water state's interval: its middle, or just after its start for a state that lasts."""
    return np.where(end >= config.FOREVER, start + 0.25, (start + end) / 2)


def shore_trees(scene: np.ndarray, start: np.ndarray, end: np.ndarray, river: np.ndarray, pier: np.ndarray,
                heal=None) -> dict:
    """{year: STRtree of shore lines} for each river state's year (DESIGN.md 7, shore distance). The shore at a year is
    the boundary of the rivers standing then, without the scene's edge (a river leaving the frame is not a shore), plus
    every pond's own boundary (ponds lie inland, so they never sit inside a river). A pier's footprint counts as water
    at every date: piers are built one by one inside a state's years, so a shore taken at one year would outline, in
    an earlier frame, piers that do not yet exist. Piers carry no shallows; the built ones are drawn as decks.
    Within `heal` (the surroundings of the river pieces of shoreline_changes), gaps narrower than SHORE_SEAM_M between
    pieces of water are closed first: they come from reprojecting cut pieces, and are not shores."""
    from shapely import STRtree
    edge = shapely.box(*shapely.total_bounds(scene)).exterior.buffer(10.0)
    other = ~river & ~pier
    ponds = shapely.get_parts(shapely.boundary(scene[other])) if other.any() else np.array([], dtype=object)
    out = {}
    times = shore_times(start, end)
    for t in sorted(set(np.round(times[river], 2))):
        alive = (river & (start <= t) & (end > t)) | pier
        water = shapely.union_all(scene[alive])
        bound = shapely.boundary(water)
        if heal is not None:
            closed = shapely.buffer(shapely.buffer(water.intersection(heal.buffer(10.0)), config.SHORE_SEAM_M, join_style="mitre"),
                                    -config.SHORE_SEAM_M, join_style="mitre")
            bound = shapely.union(shapely.difference(bound, heal), shapely.intersection(shapely.boundary(closed), heal))
        lines = shapely.get_parts(shapely.difference(bound, edge))
        lines = np.concatenate([lines, ponds])
        lines = lines[~shapely.is_empty(lines)]
        out[float(t)] = STRtree(line_chunks(lines))
    return out


def line_chunks(lines: np.ndarray, n: int = 32) -> np.ndarray:
    """Each line cut into runs of at most n vertices (the same shore, in pieces small enough that a search near one
    piece of water returns only the shore beside it)."""
    out = []
    for ln in lines:
        c = shapely.get_coordinates(ln)
        if len(c) <= n:
            out.append(shapely.linestrings(c) if len(c) >= 2 else ln)
            continue
        for i in range(0, len(c) - 1, n - 1):
            out.append(shapely.linestrings(c[i:i + n]))
    return np.array(out, dtype=object)


def shore_band(piece, tree, band_m: float) -> list[tuple]:
    """`piece` of water split at band_m from the shore lines in `tree`: [(polygon, in_band)]. The split is a geometry
    edge, so the app can draw the band with a crisp inner edge at any zoom (DESIGN.md 7, 10.2)."""
    near = tree.query(piece, predicate="dwithin", distance=band_m)
    if len(near) == 0:
        return [(piece, False)]
    zone = shapely.buffer(shapely.union_all(tree.geometries.take(near)), band_m, quad_segs=4)
    zone = shapely.simplify(zone, config.SHORE_BAND_SIMPLIFY_M)      # fewer triangles; the band's edge moves by less than this
    out = []
    for part, in_band in ((shapely.intersection(piece, zone), True), (shapely.difference(piece, zone), False)):
        for q in shapely.get_parts(part):
            if q.geom_type == "Polygon" and q.area > config.WATER_SLIVER_M2:
                out.append((q, in_band))
    return out


def shore_lines_of(g, tree) -> np.ndarray:
    """The parts of the shore lines in `tree` that run along polygon `g`'s own edge: the shore that `g` draws."""
    tol = 0.3
    hit = tree.query(g, predicate="dwithin", distance=tol)
    if len(hit) == 0:
        return np.array([], dtype=object)
    ln = shapely.get_parts(shapely.intersection(tree.geometries.take(hit), shapely.buffer(g, tol)))
    ln = ln[shapely.get_type_id(ln) == 1]
    ln = ln[shapely.length(ln) > 2 * tol + 0.2]     # not the stub where another row's shore meets this one
    if len(ln) == 0:
        return ln
    merged = shapely.line_merge(shapely.union_all(ln))
    return shapely.get_parts(merged)


def shore_distance(xy: np.ndarray, tree) -> np.ndarray:
    """Metres from each point to the nearest shore line, capped at WATER_DEEP_M, as uint8."""
    cap = float(config.WATER_DEEP_M)
    d = np.full(len(xy), cap)
    idx, dist = tree.query_nearest(shapely.points(xy), max_distance=cap, return_distance=True)
    if len(dist):
        np.minimum.at(d, idx[0], dist)
    return np.clip(np.round(d), 0, 255).astype("uint8")


def export_wharves(wharves: gpd.GeoDataFrame) -> None:
    """Wharves and piers as their own dated polygons (DESIGN.md 7), drawn as timber decks."""
    if wharves.empty:
        print("wharves: none")
        return
    wg = wharves.to_crs(config.CRS_OUT)
    scene = to_scene_xy(wg.geometry)
    pos, starts, src = exterior_rings(scene.values, simplify_m=0.5)
    src = np.asarray(src)
    write_layer(SCENE, "wharves", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (wg["start"].values[src].astype("float32"), 1), "end": (wg["end"].values[src].astype("float32"), 1),
    }, meta={"source": "piers and wharves of the NOAA shoreline survey states and TIGER, dated as the water rules date "
                       "them (DESIGN.md 7)"})
    print(f"wharves: {len(starts) - 1} decks")


def apply_shoreline_changes(w: gpd.GeoDataFrame, ch: gpd.GeoDataFrame, heal: list | None = None) -> gpd.GeoDataFrame:
    """Add the dated water of data/manual/shoreline_changes.geojson (DESIGN.md 7) to the water rows `w` (CRS_OUT).

    A change with body 'pond' (the default) is standing water with its own shore. A change with body 'river' is river
    that the surveys miss (Hog Island's creeks and shore before the fill): only the part that is not already river at
    its dates is added, state by state where river states follow each other inside those dates, and it joins the
    river's shore. River rows near it whose dates span its start or end are split
    there, so that their shore distance is taken with and without it (a row's shore comes from one moment of its
    interval). Changes with status needs_check are left out. The surroundings of the river pieces (CRS_OUT) are
    appended to `heal`, where shore_trees closes hairline gaps."""
    if "status" in ch.columns:
        ch = ch[ch["status"].fillna("") != "needs_check"]
    if ch.empty:
        return w
    ft = 1 / config.FT_TO_M
    body = ch["body"].fillna("pond") if "body" in ch.columns else pd.Series("pond", index=ch.index)
    ponds = ch[body == "pond"].to_crs(config.CRS_OUT)
    rivers = ch[body == "river"].to_crs(config.CRS_WORK)
    w = pd.concat([w, ponds[["start", "end", "geometry"]].assign(body="pond")], ignore_index=True)
    if rivers.empty:
        return w
    ww = w.to_crs(config.CRS_WORK)
    rows = []
    for g, s, e in zip(rivers.geometry, rivers["start"].astype(float), rivers["end"].astype(float)):
        # the river states the change overlaps follow each other inside its dates: in each one's years, what that
        # state does not already hold is added
        touch = ww[(ww["body"] == "river") & ww.intersects(g)]
        cuts = sorted({s, e} | {float(y) for y in pd.concat([touch["start"], touch["end"]]) if s < y < e})
        for a, b in zip(cuts[:-1], cuts[1:]):
            mid = (a + b) / 2
            alive = touch[(touch["start"] <= mid) & (touch["end"] > mid)]
            add = g.difference(shapely.union_all(alive.geometry.values)) if len(alive) else g
            add = add.buffer(-1.0, join_style="mitre").buffer(1.0, join_style="mitre")   # no hairline slivers along seams
            if not add.is_empty:
                rows.append({"start": a, "end": b, "body": "river", "geometry": add})
        near = g.buffer((config.WATER_DEEP_M + config.WATER_GRID_M) * ft)
        if heal is not None:
            # beyond the split, so the seam where split pieces meet is healed too
            heal.append(gpd.GeoSeries([near.buffer(config.WATER_GRID_M * ft)], crs=config.CRS_WORK).to_crs(config.CRS_OUT).iloc[0])
        for cut in (s, e):
            hit = (ww["body"] == "river") & (ww["start"] < cut) & (ww["end"] > cut) & ww.intersects(near)
            for i in ww.index[hit]:
                r = ww.loc[i]
                inner, outer = r.geometry.intersection(near), r.geometry.difference(near)
                ww.loc[i, "geometry"] = outer
                rows.append({"start": r["start"], "end": cut, "body": "river", "geometry": inner})
                rows.append({"start": cut, "end": r["end"], "body": "river", "geometry": inner})
            ww = pd.concat([ww, gpd.GeoDataFrame(rows, crs=config.CRS_WORK)], ignore_index=True) if rows else ww
            rows = []
    if rows:
        ww = pd.concat([ww, gpd.GeoDataFrame(rows, crs=config.CRS_WORK)], ignore_index=True)
    ww = ww[~ww.geometry.is_empty].reset_index(drop=True)
    print(f"water: shoreline changes, {len(ponds)} ponds and {len(rivers)} river pieces added")
    return ww.to_crs(config.CRS_OUT)


def add_city_water(w: gpd.GeoDataFrame, blocks: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The water rows with the City's docks, basins, and ponds that today's lack (pipeline/city_water.py), dated as standing
    water. One that opens on a river is part of it, and one that lies against a pond is one water with it, so that no shore
    is drawn between them."""
    from . import city_water
    today = w[(w["start"] <= config.SHORELINE_TODAY_YEAR) & (w["end"] > config.SHORELINE_TODAY_YEAR)]
    new = city_water.missing(today.geometry)
    if not len(new):
        return w
    river = today.geometry.values[(today["body"] == "river").values]
    at = shapely.STRtree(river).query(new.geometry.values, predicate="intersects")[0]
    new = date_standing_water(new, blocks)
    new["body"] = np.where(np.isin(np.arange(len(new)), at), "river", "pond")
    ponds, own = today.index[(today["body"] == "pond").values], new[new["body"] == "pond"]
    olds, news, shapes = city_water.joined(w.geometry[ponds].to_crs(config.CRS_WORK).make_valid().values.to_numpy(),
                                           own.geometry.to_crs(config.CRS_WORK).values.to_numpy())
    # joined water stands from when all of it does
    start = [max([*w.loc[ponds[o], "start"], *own["start"].iloc[n]]) for o, n in zip(olds, news)]
    one = gpd.GeoDataFrame({"start": start, "end": config.FOREVER, "body": "pond"}, geometry=shapes, crs=config.CRS_WORK).to_crs(w.crs)
    grown = np.concatenate(olds).astype(int)
    print(f"city water: {len(grown)} ponds already drawn made one with the water added beside them")
    keep = ["start", "end", "body", "geometry"]
    return pd.concat([w.drop(index=ponds[grown]), new.loc[new["body"] == "river", keep], one[keep]], ignore_index=True)


def export_water() -> None:
    from . import shoreline
    tiger = load_tiger_water()
    note = "TIGER/Line 2024 area hydrography, union of 7 counties, clipped to the scene bbox."
    standing_sel = tiger["MTFCC"].isin(config.STANDING_WATER_MTFCC)
    flowing, standing = tiger[~standing_sel].copy(), tiger[standing_sel]
    blocks = gpd.read_parquet(SCENE / "blocks.parquet")
    pond = date_standing_water(standing, blocks)
    print(f"water: {len(pond)} ponds/reservoirs dated from blocks; {(pond.start >= config.SHORELINE_TODAY_YEAR).sum()} "
          f"with no block within {config.STANDING_WATER_BLOCK_SEARCH_M} m shown from {config.SHORELINE_TODAY_YEAR}")
    note += (" Ponds, lakes and reservoirs start at the first_built year of the nearest block"
             f" (else {config.SHORELINE_TODAY_YEAR}).")
    if all((shoreline.NOAA_DIR / f"{s['sheet']}.zip").exists() for s in config.SHORELINE_SURVEYS):
        surveys = shoreline.load_surveys()
        w, rep, wharves = shoreline.dated_water(flowing, surveys, blocks, pond)
        w = w.to_crs(config.CRS_OUT)
        w["body"] = np.where(w["pier"].values, "pier", "river")
        export_wharves(wharves)
        shoreline.write_report(surveys, rep, len(w))
        note += " Around the main rivers, dated by NOAA shoreline surveys " + ", ".join(
            f"{s['project']} ({s['year']})" for s in surveys) + "; see reports/shoreline.md."
    else:
        print("water: NOAA surveys not fetched (`pipeline fetch --only noaa`); TIGER rivers and creeks are shown from 1600")
        w = flowing
        w["start"] = 1600.0
        w["end"] = config.FOREVER
        w["body"] = "river"
    w = pd.concat([w[["start", "end", "body", "geometry"]], pond.to_crs(config.CRS_OUT)[["start", "end", "geometry"]].assign(body="pond")],
                  ignore_index=True)
    changes = MANUAL / "shoreline_changes.geojson"
    heal: list = []
    if changes.exists():
        note += " Dated overrides from data/manual/shoreline_changes.geojson applied."
        w = apply_shoreline_changes(w, gpd.read_file(changes), heal)
    w = add_city_water(w, blocks)
    note += " Docks, basins, and ponds TIGER lacks, from the City's hydrography where the 2022 land cover agrees."
    # scene coordinates can leave a polygon slightly invalid: repair once (polygon parts only) before cutting and union
    scene = shapely.buffer(shapely.make_valid(to_scene_xy(w.geometry).values), 0)
    heal_xy = shapely.union_all(to_scene_xy(gpd.GeoSeries(heal, crs=config.CRS_OUT)).values) if heal else None
    trees = shore_trees(scene, w["start"].values, w["end"].values, (w["body"] == "river").values, (w["body"] == "pier").values,
                        heal_xy)
    keys = np.array(sorted(trees))
    # cut on a grid, split each piece at the shore band, and triangulate: each triangle inherits dates, each vertex
    # its shore distance, held under the band's width inside the band and at or over it outside
    band = float(config.WATER_SHORE_M)
    all_pos, all_starts, start_attr, end_attr, shore = [], [0], [], [], []
    sl_lines, sl_start, sl_end = [], [], []
    n = 0
    for g, s, e, t in zip(scene, w["start"].values, w["end"].values, shore_times(w["start"].values, w["end"].values)):
        tree = trees[float(keys[np.argmin(np.abs(keys - t))])]
        for ln in shore_lines_of(g, tree):
            sl_lines.append(ln); sl_start.append(s); sl_end.append(e)
        for piece in grid_pieces(g, config.WATER_GRID_M):
            for part, in_band in shore_band(piece, tree, band):
                pos, tris = triangulate(np.array([part], dtype=object))
                if len(tris) == 0:
                    continue
                qpos, qstarts = tris_as_polygons(pos, tris)
                all_pos.append(qpos)
                k = len(qstarts) - 1
                all_starts.extend((qstarts[1:] + n).tolist())
                n += len(qpos) // 2
                start_attr.append(np.full(k, s, dtype="float32"))
                end_attr.append(np.full(k, e, dtype="float32"))
                d = shore_distance(qpos.reshape(-1, 2), tree)
                shore.append(np.minimum(d, int(band) - 1) if in_band else np.maximum(d, int(band)))
    pos = np.concatenate(all_pos)
    starts = np.asarray(all_starts, dtype="uint32")
    shore = np.concatenate(shore).astype("uint8")
    write_layer(SCENE, "water", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (np.concatenate(start_attr), 1), "end": (np.concatenate(end_attr), 1),
        "shore": (shore, 1),
    }, meta={"source": note, "geometry": f"triangles as 4-vertex closed polygons, cut on a {config.WATER_GRID_M} m grid "
                                         f"and at {config.WATER_SHORE_M} m from the shore",
             "shore": "per vertex: metres to the shore of the vertex's own dated water state, capped at "
                      f"{config.WATER_DEEP_M}; under {config.WATER_SHORE_M} in every triangle of the shore band and "
                      "never under it outside (DESIGN.md 7)"})
    print(f"water: {len(starts) - 1} triangles, {(shore < band).mean():.0%} of vertices in the {config.WATER_SHORE_M} m "
          f"shore band; {len(trees)} shore states")
    print(f"water: {len(starts)-1} triangles from {len(w)} polygons")
    # the shore itself, as lines dated like the water they bound (DESIGN.md 7, 10.2)
    lpos, lstarts, lsrc = paths(np.array(sl_lines, dtype=object), simplify_m=config.SHORE_LINE_SIMPLIFY_M)
    write_layer(SCENE, "shoreline", len(lstarts) - 1, {
        "positions": (lpos, 2), "startIndices": (lstarts, 1),
        "start": (np.asarray(sl_start, dtype="float32")[lsrc], 1), "end": (np.asarray(sl_end, dtype="float32")[lsrc], 1),
    }, meta={"source": "the shore lines of the dated water states (the edges the shore distance is measured to), each "
                       "dated as the water it bounds (DESIGN.md 7)"})
    print(f"shoreline: {len(lstarts) - 1} lines, {len(lpos) // 2} vertices")


def park_properties() -> gpd.GeoDataFrame:
    """The City's park properties (data/raw/parks.geojson) and the named plazas that are not park properties but are
    drawn as parks (data/manual/plazas.geojson: Dilworth Park; outlines from OSM, each with its `start_year`), in lon/lat.
    The parks layer, the park map, and the park paths read this; the plazas carry `plaza_start` for park_start_years."""
    p = gpd.read_file(RAW / "parks.geojson").to_crs(config.CRS_OUT)
    f = MANUAL / "plazas.geojson"
    if f.exists():
        q = gpd.read_file(f).to_crs(config.CRS_OUT)
        q = q.rename(columns={"name": "official_name", "start_year": "plaza_start"})[["official_name", "plaza_start", "geometry"]]
        p = pd.concat([p, q], ignore_index=True)
    return gpd.GeoDataFrame(p, geometry="geometry", crs=config.CRS_OUT)


def park_start_years(p: gpd.GeoDataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Each park property's start year by data/manual/park_dates.yaml (PARK_DEFAULT_YEAR when unlisted), and 1 where a
    rule dated it."""
    rules = yaml.safe_load((MANUAL / "park_dates.yaml").read_text())["rules"]
    start = np.full(len(p), float(config.PARK_DEFAULT_YEAR))
    conf = np.zeros(len(p), dtype="uint8")
    for r in rules:   # in order: a later rule overrides an earlier one
        names = p[r.get("field", "official_name")].fillna("").astype(str)
        rx = re.compile(r["match"], re.I)
        sel = names.str.contains(rx).values
        start[sel] = float(r["start"])
        conf[sel] = 1
    if "plaza_start" in p:   # a plaza's own date (park_properties)
        own = p["plaza_start"].notna().to_numpy()
        start[own] = p["plaza_start"].to_numpy(dtype="float64")[own]
        conf[own] = 1
    return start, conf


def export_parks() -> None:
    p = park_properties()
    p = p[p.geometry.notna() & ~p.geometry.is_empty].reset_index(drop=True)
    start, conf = park_start_years(p)
    scene = to_scene_xy(p.geometry)
    all_pos, all_starts, start_attr = [], [0], []
    n = 0
    # the grid cut refuses an invalid polygon: each part is repaired on its own and the parts are joined, since a part
    # inside another (nested shells, as in the Fairmount Parks) is more park, not a hole
    whole = [shapely.union_all([shapely.buffer(shapely.make_valid(q), 0) for q in getattr(g, "geoms", [g])]) for g in scene.values]
    for g, s in zip(whole, start):
        for piece in grid_pieces(g, config.PARKS_GRID_M):
            pos, tris = triangulate(np.array([piece], dtype=object))
            if len(tris) == 0:
                continue
            qpos, qstarts = tris_as_polygons(pos, tris)
            all_pos.append(qpos)
            all_starts.extend((qstarts[1:] + n).tolist())
            n += len(qpos) // 2
            start_attr.append(np.full(len(qstarts) - 1, s, dtype="float32"))
    pos = np.concatenate(all_pos)
    starts = np.asarray(all_starts, dtype="uint32")
    write_layer(SCENE, "parks", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1),
        "start": (np.concatenate(start_attr), 1),
        "end": (np.full(len(starts) - 1, config.FOREVER, dtype="float32"), 1),
    }, meta={"source": "PPR_Properties (City of Philadelphia); dates from data/manual/park_dates.yaml, default 1900",
             "geometry": f"triangles as 4-vertex closed polygons, cut on a {config.PARKS_GRID_M} m grid"})
    print(f"parks: {len(starts)-1} triangles from {len(p)} properties")


def city_proper_1701(city: shapely.Geometry) -> shapely.Geometry:
    """The city chartered in 1701, Vine Street to South Street and river to river (DESIGN.md 7): the hull of the two
    streets' centerlines, clipped to the land of today's county minus the rivers. Today's shorelines stand in for the
    1701 banks."""
    from .extent import load_streets
    st = load_streets().to_crs(config.CRS_OUT)
    name = st["stname"].astype(str)
    lines = st[name.isin(["VINE ST", "SOUTH ST"])].geometry.union_all()
    water = gpd.read_file(RAW / "hydro.geojson").to_crs(config.CRS_OUT).geometry.union_all()
    area = shapely.convex_hull(lines).intersection(city).difference(water)
    # the streets also run west of the Schuylkill; keep the piece between the rivers, the one holding Centre Square
    from .landmarks import load_rows
    cs = next(r for r in load_rows() if r["id"] == "centre-square")
    pt = shapely.Point(float(cs["lon"]), float(cs["lat"]))
    parts = [g for g in getattr(area, "geoms", [area]) if g.buffer(0.002).contains(pt) or g.contains(pt)]
    return max(parts, key=lambda g: g.area) if parts else area


def export_land() -> None:
    """Land tints (DESIGN.md 7): 0 the scene, filled; 1 the county (today's city limits), outlined."""
    b = box(*config.LAND_BBOX)
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry.union_all()
    # land beyond the county keeps the land cover's fields until the USGS sheets show town there (pipeline/land.py,
    # ground_near.png); it has no layer of its own
    land = gpd.GeoSeries([b, city], crs=config.CRS_OUT)
    scene = to_scene_xy(land)
    pos, starts, src = exterior_rings(scene.values, simplify_m=5.0)
    src = np.asarray(src)
    start = np.array([config.YEAR_MIN, config.YEAR_MIN], dtype="float32")[src]
    end = np.full(len(src), config.FOREVER, dtype="float32")
    write_layer(SCENE, "land", len(starts) - 1, {
        "positions": (pos, 2), "startIndices": (starts, 1), "kind": (src.astype("uint8"), 1),
        "start": (start, 1), "end": (end, 1),
    }, meta={"kind": "0 scene bbox, 1 county (today's city limits)"})
    print("land: bbox and county")


def put_right(streets: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The streets with the lines data/manual/road_lines.yaml puts right: extent's loader keeps the City's own, for the
    blocks, and the drawn roads take the corrected ones, as the paint and the parked cars do."""
    from .centerline import read_streets, road_lines
    right = [s for s, r in road_lines().items() if r.get("line")]
    st = read_streets().to_crs(streets.crs)
    line = st[st.seg_id.astype(int).isin(right)].drop_duplicates("seg_id").set_index("seg_id").geometry
    at = np.flatnonzero(streets.seg_id.isin(line.index))
    geom = streets.geometry.values.copy()
    for i in at:
        geom[i] = line[streets.seg_id.values[i]]
    print(f"  streets drawn along a line put right from the photos: {len(at)}")
    return streets.set_geometry(gpd.GeoSeries(geom, index=streets.index, crs=streets.crs))


def run() -> None:
    from .centerline import drawn_class
    from .extent import load_streets
    streets = load_streets()
    # extent's loader gives the City's own class codes (for cutting blocks); the roads layer, the markings, and every
    # rule here read the scene's (pipeline/centerline.py), so a ramp the City files under 9 or 10 is drawn as a ramp
    streets["class"] = drawn_class(streets["city_class"].values, streets["seg_id"].values)
    blocks = gpd.read_parquet(SCENE / "blocks.parquet")
    streets, named = date_streets(streets, blocks)
    export_streets(put_right(streets), named)
    ohm = load_ohm_transport()
    if len(ohm):
        export_rail(ohm)
    ohm_coverage_report(streets, named, ohm)
    export_bridges()
    export_water()
    export_water_structures()
    export_parks()
    export_land()


if __name__ == "__main__":
    import sys
    if sys.argv[1:] == ["rail"]:
        rail_only()
    elif sys.argv[1:] == ["river_bridges"]:
        export_rail_river_bridges()
    elif sys.argv[1:] == ["water_structures"]:
        export_water_structures()
    else:
        run()
