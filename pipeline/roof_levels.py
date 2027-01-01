"""Large buildings whose one height is wrong over much of their roof, drawn in the levels the City's April 2025 survey finds (docs/height_check.md).

The City gives each outline one height, near its highest roof. Over a school with a gym, a hospital, or a mill of many sheds that is wrong for most of
the building. Measured roofs (roof_shapes.py) mend the ordinary ones with a few straight cuts; this module takes those they leave: outlines with a
courtyard, or too much of the roof unseen, or 30 m and over by the City's height but not cut by tools/make_tower_massing.py, or no wall
to cut along, or near a landmark, or too many levels for a few cuts. `run`, inside `pipeline roof-shapes`:

1. Each of these outlines, as the page draws it, is compared with the survey's roof cells (height_check.over_grid). It is a candidate where
   enough cells lie more than 3 m off, or half of them lie that far to one side (config.ROOF_LEVELS).
2. A candidate is split where its roof steps by a storey's part (building_steps.levels). A building of one level comes out as one part at the survey's
   height, so a height the City has wrong is put right by the same rule.
3. The parts are kept only where they take off a good share of the error. The rest, and why, are in the table's `why`.

4. The parts lose the corners that say nothing (`without_spare_corners`): the survey's cells are 1 m, and each corner costs the page a wall.

The survey can miss a roof, so ground it calls empty is filled with the level beside it, except in the outlines listed as `part` in
data/manual/building_review.yaml, where the 2025 photo shows open ground: there the gap is cut away. A pier's gap is drawn as its deck (pier_decks.py).

data/scene/roof_levels.parquet: fid, bin, part_n, height_m, area_m2, geometry (CRS_WORK). The export draws the parts as it does a tower's
(export.with_steps), under the building's one record, and counts it once.
"""
from __future__ import annotations

import time
import warnings
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import shapely.affinity
import shapely.geometry
import yaml
from pyproj import Transformer

from . import building_steps, config, landmarks, over_street, pier_decks, roof_shapes
from .binio import lonlat_to_scene
from .paths import MANUAL, RAW, SCENE

P = config.ROOF_LEVELS
FT = config.FT_TO_M
OUT = SCENE / "roof_levels.parquet"
REVIEW = MANUAL / "building_review.yaml"


@lru_cache(maxsize=1)
def reviewed() -> dict[str, dict]:
    """data/manual/building_review.yaml by bin: outlines looked at one by one on the 2025 photo (`what`: gone, part, low,
    replaced, stands, or sheds)."""
    return {str(r["bin"]): r for r in yaml.safe_load(REVIEW.read_text(encoding="utf-8"))["buildings"]} if REVIEW.exists() else {}


def listed(*what: str) -> set[str]:
    return {b for b, r in reviewed().items() if r["what"] in what}


def over_tracks() -> set[str]:
    """The buildings cut open over a railway (over_street.py). They cannot be drawn with their fitted roof, so they are always drawn in levels. Their gaps
    are filled, not cut as in a building listed as `part`: the survey misses low platform roofs, and the opening over the tracks is cut by the export."""
    return {b for b, r in over_street.listed().items() if r.get("tracks") and not r.get("whole")}


def fits(d: pd.DataFrame, height: pd.Series) -> pd.DataFrame:
    """By fid, for each building with a fitted roof: `rms`, how far its cells lie from the fit (m), `far`, the share of its cells whose piece stands more
    than 3 m from the City's height (`height`, by fid)."""
    m = d[d.state == 0]
    n = np.array([len(p) // 10 for p in m.pieces])
    p, of = np.concatenate(m.pieces.values).reshape(-1, 10), np.repeat(np.arange(len(m)), n)
    cells = np.maximum(np.bincount(of, p[:, 9]), 1)
    off = np.abs(p[:, 7] - height.reindex(m.fid).to_numpy(dtype=float)[of]) > 3
    return pd.DataFrame(dict(rms=np.sqrt(np.bincount(of, p[:, 8]) / cells), far=np.bincount(of, p[:, 9] * off) / cells), index=m.fid.to_numpy())


def rings_of(geoms) -> tuple[list[np.ndarray], np.ndarray, np.ndarray]:
    """Each outline's largest ring in feet, and all of them in scene metres with where each starts."""
    ring = [shapely.get_coordinates(max(shapely.get_parts(g), key=lambda p: p.area).exterior) for g in geoms]
    lon, lat = Transformer.from_crs(config.CRS_WORK, 4326, always_xy=True).transform(*np.concatenate(ring).T)
    return ring, np.column_stack(lonlat_to_scene(lon, lat)), np.r_[0, np.cumsum([len(r) for r in ring])]


def drawn_roofs(b: gpd.GeoDataFrame, d: pd.DataFrame, height: np.ndarray, of: np.ndarray, pos: np.ndarray, st: np.ndarray) -> dict[int, tuple]:
    """The measured roofs as the page cuts them (roof_shapes.encode, as export calls it), by row of `b`, for the rows `of`. A fit alone does not say
    what is drawn: the page makes no cut near a landmark or in an outline with no wall along its axes, and few pieces of a fit of many."""
    lm = rings_of([p for g in landmarks.load_parts().to_crs(config.CRS_WORK).geometry for p in shapely.get_parts(g) if p.geom_type == "Polygon"])
    n, m = len(b), len(lm[2]) - 1
    tier = np.r_[np.zeros(n, int), np.ones(m, int)]
    pos, st = np.vstack([pos, lm[1]]), np.r_[st, st[-1] + lm[2][1:]]
    skip = roof_shapes.by_landmarks(pos, st, tier, roof_shapes.label_points([dict(q) for q in landmarks.load_rows()]))
    skip[:n] |= ~of | (b.geometry.geom_type != "Polygon").to_numpy()
    none = np.zeros(n + m, int)
    a, _ = roof_shapes.encode(d, np.r_[b.fid.to_numpy(dtype=float), np.full(m, np.nan)], pos, st, tier, none, np.r_[height, np.zeros(m)], none > 0, skip)
    return {int(i): c[2:] for i, c in zip(a["roofRing"][0], roof_shapes.decode(a["roofCode"][0]))}


def pool(b: gpd.GeoDataFrame, d: pd.DataFrame, scene: Path) -> tuple[gpd.GeoDataFrame, np.ndarray, list[tuple]]:
    """The buildings that may stand wrong: `b` the joined footprints (CRS_WORK), `d` the measured roofs. Also their heights, and for each its outline in
    feet, in scene metres, and its measured roof as drawn, or None."""
    h = b.height_m.fillna(b.kind.map(config.DEFAULT_HEIGHT_M)).fillna(config.DEFAULT_HEIGHT_M["unknown"]).to_numpy(dtype=float)
    f = fits(d, b.set_index("fid").height_m).reindex(b.fid)
    ok = b.geometry.area.to_numpy() * FT ** 2 >= P["min_area_m2"]
    good = (f.rms <= P["rough_rms_m"]).to_numpy()
    ok &= ~(good & (f.far < P["wrong_share"]).to_numpy())            # near the City's height all over, cut or not
    ok &= ~(b.year.fillna(0).to_numpy() > config.MEASURED_ROOFS["survey_year"] - 1)
    ok &= ~b.bin.isin({*config.STEPS_BUILDINGS, *config.LEVELS_BUILDINGS, *(n for n, r in over_street.listed().items() if not r.get("tracks")), *listed("gone", "replaced")}).to_numpy()
    if "added_conf" in b:
        ok &= b.added_conf.isna().to_numpy()
    tower = scene / "tower_parts.parquet"
    if tower.exists():
        ok &= ~b.fid.isin(pd.read_parquet(tower, columns=["fid"]).fid).to_numpy()
    ok |= b.bin.isin(over_tracks() | listed("part", "low")).to_numpy()
    ring, pos, st = rings_of(b.geometry)
    # a model drawn near the camera finds these by their whole outline and height
    # and a landmark's own model may stand on part of an outline
    model = np.zeros(len(b), dtype=bool)
    model[np.unique(shapely.STRtree(b.geometry.values).query(landmarks.load_parts().to_crs(config.CRS_WORK).geometry.values, predicate="intersects")[1])] = True
    ok &= ~model & ~roof_shapes.by_near_models(pos, st) & ~roof_shapes.by_points(pos, st, np.zeros(len(b), int), config.MEASURED_ROOFS["left_out"])
    code = drawn_roofs(b, d, h, ok & good, pos, st)
    k = np.flatnonzero(ok)
    return b.iloc[k].reset_index(drop=True), h[k], [(ring[i], pos[st[i]:st[i + 1]], code.get(int(i))) for i in k]


def gaps(g, x, y, z, open_m: float) -> shapely.Geometry:
    """The open ground inside an outline (feet): where no roof cell stands. It is read on a metre grid square to the building's walls, and both the roof
    and the ground lose what is narrower than twice `open_m`, so ragged edges and seams do not count and the cut runs along the walls."""
    from affine import Affine
    from rasterio.features import shapes
    from scipy import ndimage
    from scipy.spatial import cKDTree
    big = max(shapely.get_parts(g), key=lambda p: p.area)
    turn, at = building_steps._tools()[0].axis_angle(big), big.centroid
    q = shapely.affinity.rotate(g, -turn, origin=at, use_radians=True)
    c = 1 / FT
    n = int(round(open_m))
    x0, y0, x1, y1 = q.bounds
    x0, y0 = x0 - 2 * n * c, y0 - 2 * n * c
    X, Y = np.meshgrid(x0 + (np.arange(int((x1 - x0) / c) + 2 * n + 1) + .5) * c, y0 + (np.arange(int((y1 - y0) / c) + 2 * n + 1) + .5) * c)
    dx, dy = X - at.x, Y - at.y
    d, k = cKDTree(np.c_[x, y]).query(np.c_[(at.x + dx * np.cos(turn) - dy * np.sin(turn)).ravel(), (at.y + dx * np.sin(turn) + dy * np.cos(turn)).ravel()])
    roof = ((d < 1.5 * c) & (z[k] >= config.GONE_ROOF_MIN_M)).reshape(X.shape) & shapely.contains_xy(q, X, Y)
    square = np.ones((2 * n + 1, 2 * n + 1))
    roof = ndimage.binary_opening(ndimage.binary_closing(roof, square), square)
    ps = [shapely.geometry.shape(s) for s, v in shapes((~roof).astype("uint8"), mask=~roof, transform=Affine(c, 0, x0, 0, c, y0)) if v]
    if not ps:
        return shapely.Polygon()
    open_ = shapely.affinity.rotate(shapely.union_all([p.simplify(0.8 * c).buffer(0) for p in ps]), turn, origin=at, use_radians=True).intersection(g)
    return shapely.union_all([p for p in shapely.get_parts(open_) if p.geom_type == "Polygon" and p.area * FT ** 2 >= P["gap_min_m2"]])


def without_neighbours(parts: list[tuple], g, height: float, x, y, z) -> tuple[list[tuple], list]:
    """(parts, the ground given back). A small part whose roof runs on past the outline, as tall or taller, is the building next door, over a wall drawn
    a little off: its ground goes to the part it lies along. It stands far over the City's height, or is a strip far over the rest of the building (the
    City's height may be the neighbour's too; a row house's front, as tall as the houses beside it, is no strip)."""
    parts, given = list(parts), []
    for p, h in sorted(parts, key=lambda q: -q[1]):
        if len(parts) < 2 or p.area > P["neighbour_share"] * g.area:
            continue
        rest = [q for q in parts if q[0] is not p]
        mean = sum(q.area * v for q, v in rest) / sum(q.area for q, _ in rest)
        strip = p.buffer(-P["neighbour_strip_m"] / 2 / FT).is_empty
        if h < height + P["neighbour_up_m"] and not (strip and h >= mean + P["neighbour_up_m"]):
            continue
        past = shapely.contains_xy(p.buffer(2.5 / FT).difference(g.buffer(0.5 / FT)), x, y)
        if past.sum() < 4 or (z[past] > h - P["neighbour_off_m"]).mean() < P["neighbour_past"]:
            continue
        along = [q.buffer(0.3 / FT).intersection(p).area for q, _ in rest]
        k = int(np.argmax(along))
        # closed, so the hairline gaps along the join are no holes to cut round
        joined = shapely.union_all([rest[k][0], p]).buffer(0.3 / FT, join_style="mitre").buffer(-0.3 / FT, join_style="mitre").intersection(g)
        joined = joined.difference(shapely.union_all([q for i, (q, _) in enumerate(rest) if i != k])) if len(rest) > 1 else joined
        joined = max(shapely.get_parts(joined), key=lambda q: q.area)
        if along[k] > 0 and joined.geom_type == "Polygon":
            parts = rest[:k] + rest[k + 1:] + [(q, rest[k][1]) for q in building_steps.plain_rings(joined)]
            given.append(p)
    return parts, given


def without_spare_corners(parts: list[tuple]) -> list[tuple]:
    """The parts with only the corners their shapes need. Splitting leaves one at every grid cell along the walls, and one-cell steps along the joins.
    The parts are first given the same corners along the edges they share, so that a join stays one line; then the joins are straightened by
    config join_simplify_m and the outer wall by outline_simplify_m. The parts come back as they were where they do not fit together."""
    grid = 0.03 / FT
    try:
        lines = shapely.set_precision(shapely.union_all([p.boundary for p, _ in parts], grid_size=grid), grid)
        tree, own = shapely.STRtree([p for p, _ in parts]), [[] for _ in parts]
        for f in shapely.get_parts(shapely.polygonize(list(shapely.get_parts(lines)))):
            # a sliver between two parts goes to the one it lies along; a larger face in no part is open ground
            on = tree.query(f.representative_point(), predicate="intersects")
            reach = 0.0 if len(on) else 0.05
            on = on if len(on) else tree.query(f.buffer(reach)) if f.area * FT ** 2 < P["crumb_m2"] else []
            if len(on):
                own[max(on, key=lambda i: parts[i][0].buffer(reach).intersection(f).area)].append(f)
        whole = [[q, parts[i][1]] for i, o in enumerate(own) if o for q in shapely.get_parts(shapely.union_all(o)) if q.geom_type == "Polygon"]
        for c in sorted((q for q in whole if q[0].area * FT ** 2 < P["crumb_m2"]), key=lambda q: q[0].area):
            rest = [q for q in whole if q is not c]
            along = [q[0].boundary.intersection(c[0].boundary).length for q in rest]
            if along and max(along) > 0:
                k = int(np.argmax(along))
                joined = shapely.union_all([rest[k][0], c[0]])
                if joined.geom_type == "Polygon":
                    rest[k][0], whole = joined, rest
        g = np.array([q for q, _ in whole], dtype=object)
        if not len(g) or not shapely.coverage_is_valid(g):
            return parts
        g = shapely.coverage_simplify(g, P["join_simplify_m"] / FT, simplify_boundary=False)
        g = shapely.coverage_simplify(g, P["outline_simplify_m"] / FT, simplify_boundary=True)
    except shapely.errors.GEOSException:
        return parts
    # clockwise, as the page's outlines run (it leaves out the walls that face away)
    return [(shapely.geometry.polygon.orient(q, -1.0), h) for p, (_, h) in zip(g, whole) for r in shapely.get_parts(p) if r.geom_type == "Polygon"
            for q in building_steps.plain_rings(r) if q.area * FT ** 2 > 0.1]


def error(parts: list[tuple], x, y, z) -> tuple[float, float]:
    """Mean distance of the parts' roofs from the survey's cells (m), and the share of cells more than 3 m off; ground cut away is not judged."""
    h = np.full(len(x), np.nan)
    for p, v in sorted(parts, key=lambda q: q[1]):
        h[shapely.contains_xy(p, x, y)] = v
    e = np.abs(h - z)[(z >= config.GONE_ROOF_MIN_M) & np.isfinite(h)]
    return (float(e.mean()), float((e > 3).mean())) if len(e) else (np.inf, 1.0)


def in_levels(p, settings: dict, points: tuple) -> list[tuple]:
    """building_steps.levels, on a slightly coarser outline or grid where the shapes' own rounding makes it fail; one block at the middle height of its
    cells where that fails too."""
    cell = settings["LIDAR_CELL_M"]
    for q, c in ((p, cell), (p.simplify(0.1 / FT).buffer(0), 1.13 * cell), (p.simplify(0.3 / FT).buffer(0), 1.37 * cell), (p.simplify(0.5 / FT).buffer(0), 1.7 * cell)):
        try:
            return building_steps.levels(max(shapely.get_parts(q), key=lambda g: g.area), {**settings, "LIDAR_CELL_M": c}, points)
        except shapely.errors.GEOSException:
            continue
    x, y, z = points
    on = (z >= config.GONE_ROOF_MIN_M) & shapely.contains_xy(p, x, y)
    if not on.any():
        raise building_steps.TooFewCells("no roof cell")
    return [(q, float(np.median(z[on]))) for q in building_steps.plain_rings(p)]


def seen_level(z: np.ndarray, height: float, m2: float) -> float | None:
    """The one level the survey shows of a big roof (`m2`) it saw little of, where that is far from the City's `height`; `z` its cells in the outline, 0 no roof."""
    on = z[z >= config.GONE_ROOF_MIN_M]
    if m2 < P["seen_m2"] or len(on) < P["min_cells"] or len(on) < P["seen_least"] * len(z):
        return None
    m = float(np.median(on))
    return m if abs(m - height) >= P["seen_off_m"] and (np.abs(on - m) < 1.5).mean() >= P["seen_level"] else None


def split(job: tuple) -> tuple[int, list[tuple], str]:
    """(fid, parts [(polygon in feet, height)], why not) for one outline: (fid, outline, height, `part` listed, pier, and the error
    its measured roof leaves where it has one)."""
    fid, g, height, part, pier, now = job
    g = g.buffer(0)
    x, y, z = building_steps.grid_points(g.buffer(10 / FT).bounds)
    in_ = shapely.contains_xy(g.buffer(-1 / FT), x, y)
    before = now or error([(g, height)], x[in_], y[in_], z[in_])
    if not (part or pier) and (z[in_] >= config.GONE_ROOF_MIN_M).mean() < P["min_seen"]:
        one = seen_level(z[in_], height, g.area * FT ** 2)
        return (fid, [(q, one) for q in building_steps.plain_rings(g)], "") if one is not None and g.geom_type == "Polygon" else (fid, [], "too little roof seen")
    deck = []
    if part or pier:
        gap = gaps(g, x, y, z, P["gap_open_m"])
        if pier:
            gap = shapely.union_all([p for p in shapely.get_parts(gap) if p.area * FT ** 2 >= P["deck_min_m2"]
                                     and (p.intersects(g.boundary) or p.area >= P["deck_inside_share"] * g.area)])
            deck = [(q, config.PIER_DECK_M) for p in shapely.get_parts(gap) if p.geom_type == "Polygon" for q in building_steps.plain_rings(p)]
        g = g.difference(gap)
    out = []
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for p in shapely.get_parts(g):
            area = p.area * FT ** 2
            if p.geom_type != "Polygon" or area < (P["keep_min_m2"] if part or pier else 1):
                continue
            least = float(np.clip(area * P["part_share"], P["part_min_m2"], P["part_max_m2"]))
            cell = float(np.clip(np.sqrt(area / P["cells"]), 1, P["coarse_cell_m"]))
            try:
                got = in_levels(p, {"LIDAR_MIN_PART_M2": least, "LIDAR_CELL_M": cell, "LIDAR_SIMPLIFY_M": config.LEVELS_SETTINGS["LIDAR_SIMPLIFY_M"] * cell, "LIDAR_MIN_COVER": P["min_cover"], "LIDAR_STEP_M": P["step_m"]}, (x, y, z))
            except building_steps.TooFewCells:
                if not part:
                    return fid, [], "too few roof cells"
                continue
            out += [(q, max(h, config.MIN_PLAUSIBLE_HEIGHT_M)) for q, h in got]
    if not out and not deck:
        return fid, [], "no roof left"
    if not (part or pier):
        out, given = without_neighbours(out, g, height, x, y, z)
        if given:       # the neighbour's cells say nothing of this building
            in_ &= ~shapely.contains_xy(shapely.union_all(given), x, y)
            before = now or error([(g, height)], x[in_], y[in_], z[in_])
    after = error(out, x[in_], y[in_], z[in_])
    if not (part or pier) and not (after[0] <= P["gain"] * before[0] and after[1] <= before[1]):
        return fid, [], "no better in levels"
    return fid, without_spare_corners(out + deck), ""


def without_overlaps(b: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, int]:
    """The City outlines some buildings twice, one outline inside another. A split outline gives up the ground another split one inside it covers, so
    no roof is drawn twice at one height."""
    g = b.geometry.buffer(0).to_numpy()
    i, j = shapely.STRtree(g).query(g, predicate="intersects")
    m = (i != j)
    i, j = i[m], j[m]
    a = shapely.area(g)
    inter = shapely.area(shapely.intersection(g[i], g[j]))
    m = (inter > P["overlap_share"] * a[j]) & ((a[i] > a[j]) | ((a[i] == a[j]) & (i < j)))   # j lies in the larger i
    out = g.copy()
    for k in np.unique(i[m]):
        out[k] = g[k].difference(shapely.union_all(g[j[m & (i == k)]]))
        # what is left of an outline drawn twice is a rim
        out[k] = shapely.union_all([p for p in shapely.get_parts(out[k]) if not p.buffer(-P["rim_m"] / FT).is_empty])
    b = b.copy()
    b["geometry"] = out
    return b, len(np.unique(i[m]))


def fids() -> np.ndarray:
    return pd.read_parquet(OUT, columns=["fid"]).fid.unique() if OUT.exists() else np.zeros(0)


def survey_heights(b: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The joined footprints with the City's height replaced by the survey's highest level where the two differ by more than config off_m: the start
    rules, the kinds, and the cards read a building's height, and some of the City's are a neighbour's or a crane's."""
    if not OUT.exists():
        return b
    r = pd.read_parquet(OUT, columns=["fid", "height_m", "area_m2"])
    top = r[r.area_m2 >= P["part_min_m2"]].groupby("fid").height_m.max()
    new = b["fid"].map(top).to_numpy(dtype=float)
    h = b["height_m"].to_numpy(dtype=float)
    hit = np.isfinite(new) & ~(np.abs(new - h) <= P["off_m"])
    b = b.copy()
    b["height_m"] = np.where(hit, new, h)
    low = hit & b["kind"].eq("tower").to_numpy() & (new < config.TOWER_MIN_HEIGHT_M)
    b.loc[low, "kind"] = P["low_tower_kind"]
    print(f"roof levels: {int(hit.sum()):,} buildings take the survey's height for the City's, {int(low.sum())} of them no tower any more")
    return b


def run(d: pd.DataFrame, scene: Path = SCENE, raw: Path = RAW, workers: int = 4, out: Path | None = None) -> gpd.GeoDataFrame:
    """Write roof_levels.parquet from the joined footprints and the measured roofs `d` (roof_shapes.run)."""
    from .height_check import faulty, over_grid
    t = time.time()
    b = gpd.read_parquet(scene / "buildings_joined.parquet").to_crs(config.CRS_WORK)
    b["bin"] = b["bin"].astype(str)
    b, h, rings = pool(b.drop_duplicates("fid", keep=False).reset_index(drop=True), d, scene)
    cut = np.array([c is not None for *_, c in rings])
    # a cell in two outlines counts for one of them: measured in both orders, each outline is judged where it was seen more
    items = [(i, ft, m, h[i], c) for i, (ft, m, c) in enumerate(rings)]
    s = pd.concat([over_grid(o, raw, workers, holes=False) for o in (items, items[::-1])]).sort_values("cells", ascending=False).drop_duplicates("ring").set_index("ring").reindex(range(len(b)))
    pier = b.bin.str.startswith(config.PIER_DECK_BIN).to_numpy() & (h > config.PIER_DECK_M) & (s.roof / s.cells >= config.PIER_DECK_MAX_ROOF_SHARE).to_numpy()
    part, low, tracks = (b.bin.isin(k).to_numpy() for k in (listed("part"), listed("low"), over_tracks()))
    wrong = faulty(s) & (~cut | (s.wrong >= P["measured_wrong"]) | (s.off.abs() > P["off_m"])).to_numpy()
    hit = ((wrong & ~b.bin.str.startswith(config.PIER_DECK_BIN).to_numpy()) | pier | part | tracks) & ~low
    q, twice = without_overlaps(b[hit].reset_index(drop=True))
    now = [(m, w) if c else None for m, w, c in zip(s.mis[hit], s.wrong[hit], (cut & ~tracks)[hit])]
    jobs = [j for j in zip(q.fid.astype(int), q.geometry, h[hit], part[hit], pier[hit], now) if not j[1].is_empty]
    empty = q.fid[q.geometry.is_empty].astype(int).tolist()
    jobs.sort(key=lambda j: -j[1].area)
    with ProcessPoolExecutor(workers) as ex:
        done = list(ex.map(split, jobs))
    # a low cover the survey counts as ground: the ground carries its height already
    done += [(int(f), [(p, config.MIN_PLAUSIBLE_HEIGHT_M) for p in building_steps.plain_rings(g)], "") for f, g in zip(b.fid[low], b.geometry[low])]
    bins = dict(zip(b.fid.astype(int), b.bin))
    rows = []
    for fid, parts, _ in done:
        parts = sorted(parts, key=lambda p: -p[0].area)
        rows += [dict(bin=bins[fid], fid=fid, part_n=n, height_m=round(float(v), 1), area_m2=g.area * FT ** 2, geometry=g) for n, (g, v) in enumerate(parts)]
    r = gpd.GeoDataFrame(rows, columns=["bin", "fid", "part_n", "height_m", "area_m2", "geometry"], geometry="geometry", crs=config.CRS_WORK)
    r = pier_decks.lowered(r, scene)
    r.to_parquet((out or scene) / "roof_levels.parquet")
    why = pd.Series([w for _, _, w in done if w]).value_counts()
    print(f"roof levels: of {len(b):,} large outlines whose roof is not one level near the City's height, {int(hit.sum()):,} ({int((hit & cut).sum())} with a measured roof) stand at a wrong height over much of their roof; "
          f"{r.fid.nunique():,} drawn as {len(r):,} parts; " + ", ".join(f"{n} {k}" for k, n in why.items())
          + f"; {twice} outlined twice ({len(empty)} wholly), {time.time() - t:.0f} s")
    return r
