"""Single trees from the City's LiDAR of April 2025 (DESIGN.md 7, Trees; docs/design/water_land.md, Measured trees):
each treetop's place and height, and a crown width from the canopy round it, for the 3D trees the app draws near the
camera (app/src/scene/trees.ts).

    uv run pipeline treetops     # data/scene/treetops.bin, treetops.json, treetops_mask.png; reports/treetops.md

The input is the 1 m grid of the height of the high-vegetation points above the ground (tools/make_tree_heights.py,
data/raw/trees_city2025). Per survey tile:

1. Tree cells are those at least TREETOP_TREE_MIN_M up. Points on a tower's face classed as vegetation are dropped as the
   park map drops them (PARK_TOWER_NEAR_CELLS, PARK_TOWER_MIN_M; reports/tree_heights.md).
2. The survey was flown leaf-off, so a crown is a net of branches with holes: the height grid is closed over one cell
   and smoothed (TREETOP_SMOOTH_M) before the tops are looked for (# heuristic).
3. A treetop is a local maximum of the smoothed grid over a disc whose radius grows with the height there
   (TREETOP_WINDOWS: a tall tree's crown is wider, so two tops closer than its radius are one tree), at least
   TREETOP_MIN_M high (# heuristic; the method of Popescu and Wynne 2004, docs/sources.md). A flat top several cells
   across is one tree, at its centre. Its height is the highest raw cell within a cell of it.
4. Every tree cell goes to its nearest top (within TREETOP_CROWN_MAX_M, and only if the cell stands at least
   TREETOP_CROWN_EDGE of the top's height), and the crown's width is the width of a disc of the cells it got, held to
   TREETOP_CROWN_RANGE_M and to TREETOP_CROWN_PER_H times the height (# heuristic).
5. Tops that are no tree's are dropped (`_not_crowns`, # heuristic): a tall narrow top with little at half its height
   in the few metres round it (TREETOP_SLIVER_*: an overhead wire, a pole, a crane's jib, a wall's edge), and a tall top
   too narrow for its height whatever is round it (TREETOP_THIN_*: a crane's mast, a tower's corner). Later, a narrow
   tall top beside a scene building at least as tall is a point on its face (`_beside_tower`, TREETOP_TOWER_*).

The blocks the survey does not cover, because a tile's file is short (the park map's `survey_gap`), are marked in treetops_mask.png (32 m cells over the scene): there the
painted canopy stays at every distance, since no measured tree replaces it.

Years (DESIGN.md 7, Trees): a tree measured in 2025 is shown from PARK_MEASURED_FROM, changing over patch by patch in
the PARK_MEASURED_BLEND_YEARS before it, as the park map does, citywide; before that the painted canopy stands for the
trees. A top on today's water (the scene's water layer) is dropped: it is a bridge's face or pier. A top in the roadway
(the drawn roads of TREETOP_ROAD_YEAR and the City's street pavement) is moved behind the curb or dropped
(`_on_roadway`; reports/treetops_roadway.md; the edges of a wide bridge or viaduct deck too): a street tree's crown leans over the street, so its high point does too.
A top on today's drawn rail line or yard track where the land cover shows no canopy is dropped (`_on_track`): a
catenary pole, a cross-span, or a parked car.
A top on an airport's runways, taxiways, or aprons is dropped (`_on_airfield`): a parked aircraft, a jet bridge, or a mast.
A top on the roof of a building that stands today is dropped, and so is one on a pier's deck where nothing green grows (`_on_roof`):
a skylight, a rooftop unit, a stack of containers, or a crane.
A tree inside the footprint of a scene building that stood after the blend began is not shown until that
building's end year (`from`): the lot was built then, and the tree is younger.

Output: treetops.bin holds, per 256 m scene tile in the order treetops.json lists them, the tile's trees as x and y
(uint16, in TREETOP_POS_STEP_M steps from the tile's corner), height (uint8, 0.25 m steps), crown width
(uint8, 0.1 m steps), `from` (uint8, years after 1900, 0 for none), and `kind` (uint8, pipeline/tree_kinds.py KINDS, from the
City's tree inventory and the 2025 photo, 0 where neither tells it), each array whole for the tile in turn.
"""
from __future__ import annotations

import json

import numpy as np

from . import config, islands, squares, tree_kinds
from .paths import RAW, REPORTS, SCENE

TREES = RAW / "trees_city2025"
TILE_M = 256.0   # the app loads and draws trees by these scene tiles


def _disc(r: int) -> np.ndarray:
    y, x = np.mgrid[-r:r + 1, -r:r + 1]
    return (x * x + y * y) <= r * r + 0.5


def tile_trees(h: np.ndarray, roof: np.ndarray) -> dict:
    """Treetops of one survey tile's grids (h: tree height above ground in m, 0 for none; roof: bool), as cell
    coordinates (row, col; row 0 south), heights, and crown widths. Also the cleaned tree mask and counts."""
    from scipy import ndimage
    tree = h >= config.TREETOP_TREE_MIN_M
    near = ndimage.binary_dilation(roof, iterations=config.PARK_TOWER_NEAR_CELLS)
    tower = tree & near & (h > config.PARK_TOWER_MIN_M)
    tree &= ~tower
    hc = np.where(tree, h, 0.0).astype(np.float32)
    # points against a wall (facade noise, climbers) are not a crown's top: the tops are looked for away from roofs
    wall = ndimage.binary_dilation(roof, iterations=config.TREETOP_WALL_CELLS)
    hs = ndimage.grey_closing(np.where(wall, 0.0, hc), size=(3, 3))
    hs = ndimage.gaussian_filter(hs, config.TREETOP_SMOOTH_M)
    mask = ndimage.binary_closing(tree, structure=np.ones((3, 3), bool)) & ~roof
    peak = np.zeros(h.shape, bool)
    for r, lo, hi in config.TREETOP_WINDOWS:
        mf = ndimage.maximum_filter(hs, footprint=_disc(r))
        peak |= (hs >= mf - 1e-4) & (hs >= lo) & (hs < hi)
    peak &= mask & (hs >= config.TREETOP_MIN_M)
    lab, n = ndimage.label(peak, structure=np.ones((3, 3), bool))
    if n == 0:
        z = np.zeros(0, np.float32)
        return {"r": z, "c": z, "h": z, "w": z, "mask": mask, "tower": int(tower.sum()), "sliver": 0, "thin": 0}
    idx = np.arange(1, n + 1)
    rc = np.array(ndimage.center_of_mass(peak, lab, idx), np.float32).reshape(-1, 2)
    hmax = ndimage.maximum_filter(hc, size=3)
    ht = np.asarray(ndimage.maximum(hmax, lab, idx), np.float32)
    # crowns: each tree cell to its nearest top, if near enough and high enough on it
    markers = np.zeros(h.shape, np.int32)
    ri = np.clip(np.round(rc[:, 0]).astype(int), 0, h.shape[0] - 1)
    ci = np.clip(np.round(rc[:, 1]).astype(int), 0, h.shape[1] - 1)
    markers[ri, ci] = idx
    dist, (nr, nc) = ndimage.distance_transform_edt(markers == 0, return_indices=True)
    owner = markers[nr, nc]
    top_h = np.zeros(n + 1, np.float32)
    top_h[idx] = ht
    own = mask & (owner > 0) & (dist <= config.TREETOP_CROWN_MAX_M) & (hs >= config.TREETOP_CROWN_EDGE * top_h[owner])
    area = np.bincount(owner[own], minlength=n + 1)[1:].astype(np.float32)
    w = 2.0 * np.sqrt(np.maximum(area, 1.0) / np.pi)
    lo, hi = config.TREETOP_CROWN_RANGE_M
    w = np.clip(w, lo, np.minimum(hi, config.TREETOP_CROWN_PER_H * ht))
    sliver, thin = _not_crowns(h, ri, ci, ht, w)
    keep = ~(sliver | thin)
    return {"r": rc[keep, 0], "c": rc[keep, 1], "h": ht[keep], "w": w[keep].astype(np.float32), "mask": mask,
            "tower": int(tower.sum()), "sliver": int(sliver.sum()), "thin": int(thin.sum())}


def _not_crowns(h: np.ndarray, ri: np.ndarray, ci: np.ndarray, ht: np.ndarray, w: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Tops (at cells ri, ci of the raw height grid h, of height ht and crown width w) that are no tree's (# heuristic):
    `sliver`, a tall narrow top with little at half its height round it (a wire, a pole, a crane's jib, a wall's edge;
    TREETOP_SLIVER_*), and `thin`, one too narrow for its height whatever is round it (TREETOP_THIN_*)."""
    r = config.TREETOP_SLIVER_DISC_M
    dy, dx = np.nonzero(_disc(r))
    hp = np.pad(h, r)
    near = hp[ri[:, None] + dy[None, :], ci[:, None] + dx[None, :]]
    fill = (near >= config.TREETOP_SLIVER_SHARE * ht[:, None]).mean(axis=1)
    ratio = ht / np.maximum(w, 1e-3)
    sliver = (ht >= config.TREETOP_SLIVER_MIN_M) & (ratio > config.TREETOP_SLIVER_RATIO) & (fill < config.TREETOP_SLIVER_FILL)
    thin = ~sliver & (ht >= config.TREETOP_THIN_MIN_M) & (ratio > config.TREETOP_THIN_RATIO)
    return sliver, thin


def _gap_blocks(points: np.ndarray) -> np.ndarray:
    """Per PARK_GAP_BLOCK_M block of a survey tile (row 0 south), True where the survey does not cover half of it or more
    (pipeline/park_map.py survey_gap)."""
    from .park_map import survey_gap
    b = config.PARK_GAP_BLOCK_M
    nb0, nb1 = points.shape[0] // b, points.shape[1] // b
    return survey_gap(points)[:nb0 * b, :nb1 * b].reshape(nb0, b, nb1, b).mean((1, 3)) >= 0.5


def _on_water(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """True for trees whose top lies on today's water (the scene's water layer, rings standing in 2025, even-odd): points
    on a bridge's face or piers over a river classed as vegetation, not trees."""
    import shapely
    from .binio import read_layer
    out = np.zeros(len(x), bool)
    try:
        _, w = read_layer(SCENE, "water")
    except FileNotFoundError:
        print("treetops: no water layer in data/scene; trees over water are kept")
        return out
    sel = np.flatnonzero((w["start"] <= 2025) & (w["end"] > 2025))
    pos, st = w["positions"].reshape(-1, 2), w["startIndices"].astype(np.int64)
    rings = [shapely.polygons(pos[st[i]:st[i + 1]]) for i in sel if st[i + 1] - st[i] >= 4]
    q = shapely.STRtree(rings).query(shapely.points(x, y), predicate="within")
    return (np.bincount(q[0], minlength=len(x)) % 2) == 1


def _in_stadium(x: np.ndarray, y: np.ndarray, outlines: list | None = None) -> np.ndarray:
    """True for tops inside the footprint of a stadium whose seating bowl is drawn (pipeline/building_steps.py): seats,
    deck edges, and light racks classed as vegetation, which stood as trees in the stands. The outlines are read from
    data/ when not given (tests give them)."""
    import shapely
    if outlines is None:
        from .building_steps import stadium_outlines
        outlines = list(stadium_outlines().values())
    if not outlines:
        print("treetops: no stadium footprints in data/scene; tops in the stands are kept")
        return np.zeros(len(x), bool)
    return shapely.contains_xy(shapely.union_all(outlines), x, y)


def _in_glass_vault(x: np.ndarray, y: np.ndarray, outlines: list | None = None) -> np.ndarray:
    """True for tops inside a landmark's glass vault (the Kimmel Center's): the survey classes returns off the glass and
    its steel as vegetation, which stood as trees on the roof. The outlines are in scene metres (tests give them)."""
    import shapely
    if outlines is None:
        from .landmarks import vault_outlines
        outlines = vault_outlines()
    if not outlines:
        return np.zeros(len(x), bool)
    return shapely.contains_xy(shapely.union_all(outlines), x, y)


def _on_truck_deck(x: np.ndarray, y: np.ndarray, ht: np.ndarray, decks: list | None = None) -> np.ndarray:
    """True for tops on a landmark's raised truck deck (TREETOP_TRUCK_DECKS): parked trailers classed as vegetation,
    which stood as bushes on it. A tall top at the deck's edge is a street tree and stays. `decks` is a list of
    (outline in scene metres, deck height) (tests give it)."""
    import geopandas as gpd
    import shapely
    if decks is None:
        from .geom import to_scene_xy
        from .landmarks import footprint_path, load_rows, read_parts
        parts = [p for r in load_rows() if r["id"] in config.TREETOP_TRUCK_DECKS and footprint_path(r)
                 for p in read_parts(footprint_path(r)) if config.TREETOP_TRUCK_DECKS[r["id"]] in p["part"]]
        if not parts:
            return np.zeros(len(x), bool)
        outlines = to_scene_xy(gpd.GeoSeries([p["geometry"] for p in parts], crs=config.CRS_OUT)).values
        decks = list(zip(outlines, [float(p["height_m"]) for p in parts]))
    deck = shapely.union_all([d[0] for d in decks])
    out = shapely.contains_xy(deck, x, y)
    i = np.flatnonzero(out)
    edge = shapely.distance(deck.boundary, shapely.points(x[i], y[i])) <= config.TREETOP_DECK_STREET_M
    out[i[edge & (ht[i] >= max(d[1] for d in decks) + config.TREETOP_DECK_STREET_RISE_M)]] = False
    return out


def _beside_tower(x: np.ndarray, y: np.ndarray, ht: np.ndarray, wd: np.ndarray, towers: tuple | None = None) -> np.ndarray:
    """True for narrow tops of PARK_TOWER_MIN_M or more beside a building at least as tall (TREETOP_TOWER_*): points
    on a tower's face that the survey's roof grid, which misses many glass towers, does not flag. `towers` is
    (outlines, heights) in scene metres (tests give it); otherwise the scene's buildings standing in TREETOP_ROAD_YEAR."""
    import shapely
    out = np.zeros(len(x), bool)
    cand = np.flatnonzero((ht >= config.PARK_TOWER_MIN_M) & (ht > config.TREETOP_TOWER_RATIO * wd))
    if not len(cand):
        return out
    if towers is None:
        from .binio import read_layer
        try:
            _, b = read_layer(SCENE, "buildings")
        except FileNotFoundError:
            print("treetops: no buildings layer in data/scene; tops beside towers are kept")
            return out
        yr = config.TREETOP_ROAD_YEAR
        low = config.PARK_TOWER_MIN_M - config.TREETOP_TOWER_BELOW_M
        st = b["startIndices"].astype(np.int64)
        sel = np.flatnonzero((b["start"] <= yr) & (b["end"] > yr) & (b["height"] >= low) & (np.diff(st) >= 4))
        pos = b["positions"].reshape(-1, 2).astype(np.float64)
        towers = ([shapely.polygons(pos[st[i]:st[i + 1]]) for i in sel], b["height"][sel])
    polys, hb = np.array(towers[0], dtype=object), np.asarray(towers[1], np.float64)
    if not len(polys):
        return out
    q = shapely.STRtree(polys).query(shapely.points(x[cand], y[cand]), predicate="dwithin",
                                     distance=config.TREETOP_TOWER_REACH_M)
    tall = hb[q[1]] >= ht[cand[q[0]]] - config.TREETOP_TOWER_BELOW_M
    out[cand[q[0][tall]]] = True
    return out


def _on_bare_plaza(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """True for tops on a traced fountain or monument where no tree stands (`no_trees` in plaza_surfaces.geojson)."""
    import geopandas as gpd
    import shapely
    from .geom import to_scene_xy
    from .paths import MANUAL
    p = gpd.read_file(MANUAL / "plaza_surfaces.geojson")
    return shapely.contains_xy(shapely.union_all(to_scene_xy(p[p["no_trees"] == True].geometry).values), x, y)   # noqa: E712


STREET_CLASS_NAMES = {1: "expressway", 2: "major arterial", 3: "minor arterial", 4: "collector", 5: "local",
                      6: "ramp"}   # the City centerline's classes (config.STREET_WIDTH_M)


def _on_airfield(x: np.ndarray, y: np.ndarray, paved: list | None = None) -> np.ndarray:
    """Tops on an airport's runways, taxiways, and aprons (pipeline/airfields.py): parked aircraft, jet bridges, and
    light masts, which the survey classes as high vegetation. No tree stands there."""
    import shapely
    if paved is None:
        from .airfields import pavement
        paved = pavement()
    out = np.zeros(len(x), bool)
    for g in paved:
        shapely.prepare(g)
        out |= shapely.contains_xy(g, x, y)
    return out


def road_bands(lines: np.ndarray, width: np.ndarray, cls: np.ndarray) -> dict:
    """Drawn roads as bands: centrelines, half widths, flat-capped polygons, and street classes."""
    import shapely
    hw = np.asarray(width, np.float64) / 2
    polys = shapely.buffer(lines, hw, cap_style="flat", join_style="mitre")
    return {"lines": lines, "hw": hw, "polys": polys, "cls": np.asarray(cls, int), "tree": shapely.STRtree(polys)}


def _road_bands() -> dict | None:
    """The drawn roads (roads layer) standing in TREETOP_ROAD_YEAR as bands."""
    import shapely
    from .binio import read_layer
    try:
        _, r = read_layer(SCENE, "roads")
    except FileNotFoundError:
        return None
    yr = config.TREETOP_ROAD_YEAR
    idx = np.flatnonzero((r["start"] <= yr) & (r["end"] > yr))
    pos, si = r["positions"].reshape(-1, 2).astype(np.float64), r["startIndices"].astype(np.int64)
    ok = [i for i in idx if si[i + 1] - si[i] >= 2]
    lines = np.array([shapely.linestrings(pos[si[i]:si[i + 1]]) for i in ok], dtype=object)
    return road_bands(lines, r["width"][ok], r["cls"][ok])


def band_depth(x: np.ndarray, y: np.ndarray, bands: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per point: how far inside a drawn road band it is (m; NaN outside every band), the band (index into `bands`,
    the deepest one), and its street class (0 outside)."""
    import shapely
    pts = shapely.points(x, y)
    q = bands["tree"].query(pts, predicate="within")
    depth = np.full(len(x), np.nan)
    piece = np.full(len(x), -1, np.int64)
    if q.shape[1]:
        d = bands["hw"][q[1]] - shapely.distance(pts[q[0]], bands["lines"][q[1]])
        o = np.lexsort((-d, q[0]))
        t, p, d = q[0][o], q[1][o], d[o]
        first = np.r_[True, t[1:] != t[:-1]]
        depth[t[first]], piece[t[first]] = d[first], p[first]
    cls = np.where(piece >= 0, bands["cls"][np.maximum(piece, 0)], 0)
    return depth, piece, cls


def _structures() -> np.ndarray:
    """Centrelines of elevated railways, bridges, and viaducts in scene metres: OSM's (osm_bridges, osm_street_bridges,
    osm_structures, osm_elevated_rail) and the scene's elevated rail standing in TREETOP_ROAD_YEAR."""
    import shapely
    from .binio import lonlat_to_scene, read_layer
    lines = []
    for f in ("osm_bridges.json", "osm_street_bridges.json", "osm_structures.json", "osm_elevated_rail.json"):
        p = RAW / f
        if not p.exists():
            print(f"treetops: {f} missing; its structures do not drop trees")
            continue
        for e in json.loads(p.read_text(encoding="utf-8")).get("elements", []):
            t = e.get("tags", {})
            if e.get("type") != "way" or len(e.get("geometry", [])) < 2:
                continue
            layer = str(t.get("layer", "0"))
            if t.get("tunnel") == "yes" or layer.startswith("-"):
                continue
            if t.get("bridge") in (None, "no", "low_water_crossing") and layer == "0":
                continue
            x, y = lonlat_to_scene(np.array([g["lon"] for g in e["geometry"]]), np.array([g["lat"] for g in e["geometry"]]))
            lines.append(shapely.linestrings(np.column_stack([x, y])))
    try:
        _, rl = read_layer(SCENE, "rail")
        pos, si = rl["positions"].reshape(-1, 2).astype(np.float64), rl["startIndices"].astype(np.int64)
        yr = config.TREETOP_ROAD_YEAR
        for i in np.flatnonzero((rl["elev"] >= 1) & (rl["start"] <= yr) & (rl["end"] > yr)):
            if si[i + 1] - si[i] >= 2:
                lines.append(shapely.linestrings(pos[si[i]:si[i + 1]]))
    except (FileNotFoundError, KeyError):
        print("treetops: no elevated rail in the scene's rail layer")
    return np.array(lines, dtype=object)


def raised_decks(st: np.ndarray, bands: dict, edge: float | None = None) -> np.ndarray:
    """The decks of the bridges and viaducts in `st` that carry a drawn road: each straight piece of a structure's line
    buffered by the half width of the road band it runs along (within TREETOP_DECK_ANGLE_DEG of it; a street that only
    passes under is not its deck) plus `edge` (TREETOP_DECK_EDGE_M). Polygons in scene metres."""
    import shapely
    if not len(st):
        return np.array([], dtype=object)
    xy, k = shapely.get_coordinates(st, return_index=True)
    same = k[1:] == k[:-1]
    a, b = xy[:-1][same], xy[1:][same]
    ok = np.hypot(*(b - a).T) > 0.5
    a, b = a[ok], b[ok]
    mid = (a + b) / 2
    seg, band = bands["tree"].query(shapely.points(mid), predicate="within")
    lines = bands["lines"][band]
    at = shapely.line_locate_point(lines, shapely.points(mid[seg]))
    p0 = shapely.get_coordinates(shapely.line_interpolate_point(lines, np.maximum(at - 2.0, 0.0)))
    p1 = shapely.get_coordinates(shapely.line_interpolate_point(lines, np.minimum(at + 2.0, shapely.length(lines))))
    u, v = b[seg] - a[seg], p1 - p0
    cos = np.abs((u * v).sum(1)) / np.maximum(np.hypot(*u.T) * np.hypot(*v.T), 1e-9)
    along = cos >= np.cos(np.radians(config.TREETOP_DECK_ANGLE_DEG))
    half = np.zeros(len(a))
    np.maximum.at(half, seg[along], bands["hw"][band[along]])
    on = half > 0
    pieces = shapely.linestrings(np.stack([a[on], b[on]], axis=1))
    return shapely.buffer(pieces, half[on] + (config.TREETOP_DECK_EDGE_M if edge is None else edge), cap_style="flat")


def _track_lines() -> tuple[np.ndarray, np.ndarray]:
    """Today's drawn track in scene metres: the rail layer's lines and the yard tracks standing in TREETOP_ROAD_YEAR,
    and each one's half-width (TREETOP_TRACK_HALF_M)."""
    import shapely
    from .binio import read_layer
    lines, half = [], []
    yr = config.TREETOP_ROAD_YEAR
    for layer, key in (("rail", "rail"), ("rail_yards", "yard")):
        try:
            _, r = read_layer(SCENE, layer)
        except FileNotFoundError:
            print(f"treetops: no {layer} layer in data/scene; its tracks do not drop trees")
            continue
        pos, si = r["positions"].reshape(-1, 2).astype(np.float64), r["startIndices"].astype(np.int64)
        for i in np.flatnonzero((r["start"] <= yr) & (r["end"] > yr)):
            if si[i + 1] - si[i] >= 2:
                lines.append(shapely.linestrings(pos[si[i]:si[i + 1]]))
                half.append(config.TREETOP_TRACK_HALF_M[key])
    return np.array(lines, dtype=object), np.asarray(half, np.float64)


def _on_track(x: np.ndarray, y: np.ndarray, tracks: tuple[np.ndarray, np.ndarray] | None = None,
              landcover=None) -> np.ndarray:
    """True for tops on a drawn rail line or yard track (within its TREETOP_TRACK_HALF_M) where the 2022 land cover
    has no canopy: catenary poles, cross-spans, and parked cars, classed as vegetation (# heuristic). A top under
    canopy is a tree at the edge of the right-of-way and is kept. The tracks and land-cover lookup are read from data/
    when not given (tests give them)."""
    import shapely
    out = np.zeros(len(x), bool)
    lines, half = _track_lines() if tracks is None else tracks
    if not len(x) or not len(lines):
        return out
    pts = shapely.points(x, y)
    q = shapely.STRtree(lines).query(pts, predicate="dwithin", distance=float(half.max()))
    if q.shape[1]:
        d = shapely.distance(pts[q[0]], lines[q[1]])
        near = np.unique(q[0][d <= half[q[1]]])
        if len(near):
            lc = (landcover or _landcover_at)(x[near], y[near])
            out[near[~np.isin(lc, config.TREETOP_ROAD_CANOPY_CLASSES)]] = True
    return out


def _on_roof(x: np.ndarray, y: np.ndarray, roofs=None, piers=None, landcover=None, planted=None) -> np.ndarray:
    """True for tops standing on a roof: more than TREETOP_ROOF_IN_M inside the outline of a building that stands today. The survey classes
    skylights, rooftop units, solar racks, and some dark roofs as high vegetation (# heuristic). On a pier, whose outline is drawn as a
    building and whose deck can be a wood or a park, a top is dropped only where the 2022 land cover has no green (TREETOP_PIER_GREEN) and
    the City's tree inventory has no tree within its matching distance: there it is a stack of containers, a crane, or a mast."""
    import shapely
    out = np.zeros(len(x), bool)
    if roofs is None:
        from .binio import read_layer
        try:
            _, b = read_layer(SCENE, "buildings")
        except FileNotFoundError:
            print("treetops: no buildings layer in data/scene; tops on roofs are kept")
            return out
        pos, st = b["positions"].reshape(-1, 2), b["startIndices"].astype(np.int64)
        now = np.flatnonzero((b["end"] > config.TREETOP_ROAD_YEAR) & (b["start"] <= config.TREETOP_ROAD_YEAR))
        roofs = np.array([shapely.polygons(pos[st[i]:st[i + 1]]) for i in now], dtype=object)
    if not len(x) or not len(roofs):
        return out
    pts = shapely.points(x, y)
    i, j = shapely.STRtree(roofs).query(pts, predicate="within")
    deep = np.unique(i[shapely.distance(pts[i], shapely.boundary(roofs[j])) > config.TREETOP_ROOF_IN_M])
    out[deep] = True
    if piers is None:
        import geopandas as gpd
        from .geom import to_scene_xy
        f = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["bin", "geometry"])
        piers = np.asarray(to_scene_xy(f.geometry[f["bin"].astype(str).str.startswith(config.PIER_DECK_BIN)]).values, dtype=object)
    if len(deep) and len(piers):
        q = np.unique(shapely.STRtree(piers).query(pts[deep], predicate="within")[0])
        on = deep[q]
        if len(on):
            green = np.isin((landcover or _landcover_at)(x[on], y[on]), config.TREETOP_PIER_GREEN)
            if planted is None:
                inv = tree_kinds.inventory()
                planted = np.zeros((0, 2)) if inv is None else inv[["x", "y"]].to_numpy()
            if len(planted):
                from scipy.spatial import cKDTree
                green |= cKDTree(planted).query(np.c_[x[on], y[on]])[0] <= config.TREE_KIND_MATCH["match_m"]
            out[on[green]] = False
    return out


def read_trees(scene=SCENE) -> np.ndarray:
    """The trees of treetops.bin: x, y (scene metres), height, and crown width."""
    t = json.loads((scene / "treetops.json").read_text())
    raw, at, out = np.frombuffer((scene / "treetops.bin").read_bytes(), np.uint8), 0, []
    for i, j, n in t["tiles"]:
        k = raw[at:at + 8 * n]
        at += 8 * n
        out.append(np.c_[i * t["tile_m"] + k[:2 * n].view("<u2") * t["pos_step_m"], j * t["tile_m"] + k[2 * n:4 * n].view("<u2") * t["pos_step_m"],
                         k[4 * n:5 * n] * t["h_step_m"], k[5 * n:6 * n] * t["w_step_m"]])
    return np.vstack(out) if out else np.zeros((0, 4))


def check(err, warn, scene=SCENE) -> None:
    """For `pipeline validate`: no trees on roofs."""
    if not (scene / "treetops.bin").exists():
        warn("trees on roofs not checked: no treetops.bin in data/scene")
        return
    t = read_trees(scene)
    n = int(_on_roof(t[:, 0], t[:, 1]).sum())
    (err if n > config.TREETOP_ROOF_MOST else print)(f"trees on roofs: {n:,} of {len(t):,}" + (f"; more than the {config.TREETOP_ROOF_MOST} of config.TREETOP_ROOF_MOST: run `pipeline treetops` after the export" if n > config.TREETOP_ROOF_MOST else ""))


def _pavement() -> tuple[np.ndarray, np.ndarray] | None:
    """The City's street pavement (curbs_all fcode 1000) in scene metres: polygons cut into tiles for lookups, and their
    curbs (the polygons' own boundaries, rings and holes, in pieces of at most 50 vertices)."""
    import geopandas as gpd
    import shapely
    from .geom import to_scene_xy
    from .walls import CURBS, PAVEMENT_FCODE, pavement_scene
    tiles = pavement_scene()
    if tiles is None:
        return None
    c = gpd.read_file(CURBS, columns=["fcode"])
    g = to_scene_xy(c.geometry[c["fcode"] == PAVEMENT_FCODE].set_crs(config.CRS_OUT, allow_override=True)).values
    segs = []
    for b in shapely.get_parts(shapely.boundary(shapely.get_parts(g))):
        xy = shapely.get_coordinates(b)
        for k in range(0, len(xy) - 1, 50):
            segs.append(shapely.linestrings(xy[k:k + 51]))
    return np.asarray(tiles, dtype=object), np.array(segs, dtype=object)


def _landcover_at(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """The 2022 land cover's class at scene points (0 outside the raster)."""
    import rasterio
    from pyproj import Transformer
    from .binio import scene_to_lonlat
    out = np.zeros(len(x), np.uint8)
    if not len(x):
        return out
    with rasterio.open(config.LANDCOVER_TIF) as ea:
        lon, lat = scene_to_lonlat(x, y)
        ex, ey = Transformer.from_crs(config.CRS_OUT, ea.crs, always_xy=True).transform(lon, lat)
        out[:] = [v[0] for v in ea.sample(zip(ex, ey))]
    return out


def _on_roadway(x: np.ndarray, y: np.ndarray, bands: dict | None = None, pav=None, st: np.ndarray | None = None,
                landcover=None, ht=None, wd=None, island=None) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict]:
    """Keep trunks out of the roadway (config TREETOP_STRUCT_*, TREETOP_CURB_*, TREETOP_DEEP_SNAP_M, TREETOP_BAND_*;
    every rule a heuristic). A treetop is the crown's high point, and a street tree's crown leans over the street, so:

    1. a top in a drawn road band or on the City's pavement within TREETOP_STRUCT_NEAR_M of an elevated railway, bridge,
       or viaduct is the structure, not a tree: dropped; so is a top on or just off the deck of one that carries a road
       (`raised_decks`), however wide, where the land cover has no canopy;
    2. a top on the pavement within TREETOP_CURB_SNAP_M of the curb is moved to TREETOP_CURB_BEHIND_M behind it;
    3. a deeper top on the pavement is moved there too if the land cover has canopy at it and the curb is within
       TREETOP_DEEP_SNAP_M; it is dropped if the canopy is farther (the peak where crowns meet mid-street) or the land
       cover has open paving (wires, poles, signal arms); on other land cover it is left to step 4;
    4. a trunk still inside a drawn road band is pushed out past the band's edge if it is at most TREETOP_BAND_PUSH_M
       inside, else dropped, as is one the push leaves inside another band; one on a planted island in the street
       (`island`, pipeline/islands.py) stays.

    Returns the new x, y, which trees to keep, and the counts for the report: per tree its step ('kept', 'structure',
    'curb', 'deep_snap', 'deep_drop', 'band_push', 'band_drop'), and its band depth and street class before and after.
    The inputs (road bands, pavement tiles and curbs, structure lines, a land-cover lookup) are read from data/ when not
    given (tests give them)."""
    import shapely
    n = len(x)
    x, y = x.astype(np.float64).copy(), y.astype(np.float64).copy()
    step = np.full(n, "kept", dtype=object)
    keep = np.ones(n, bool)
    bands = _road_bands() if bands is None else bands
    if bands is None:
        print("treetops: no roads layer in data/scene; trees in the roadway are kept")
        return x, y, keep, {}
    depth0, _, cls0 = band_depth(x, y, bands)
    pts = shapely.points(x, y)
    pav = _pavement() if pav is None else pav
    on_pave = np.zeros(n, bool)
    if pav is not None:
        q = shapely.STRtree(pav[0]).query(pts, predicate="within")
        on_pave[np.unique(q[0])] = True
    else:
        print("treetops: no City pavement (curbs_all.geojson); only the drawn road bands keep trees off the street")
    road = on_pave | ~np.isnan(depth0)
    # 1. structures
    st = _structures() if st is None else st
    near = np.zeros(n, bool)
    if len(st):
        i = np.flatnonzero(road)
        hit = shapely.STRtree(st).query(pts[i], predicate="dwithin", distance=config.TREETOP_STRUCT_NEAR_M)
        near[i[np.unique(hit[0])]] = True
        # 1b. the edges of a wide deck, farther from its centreline: its parapet, lights, and signs, unless there is canopy
        decks = raised_decks(st, bands)
        if len(decks):
            i = np.unique(shapely.STRtree(decks).query(pts, predicate="within")[0])
            if ht is not None:   # farther out, only what is shaped like no tree: the real deck can be wider than the drawn one
                far = np.unique(shapely.STRtree(raised_decks(st, bands, config.TREETOP_DECK_NARROW_M)).query(pts, predicate="within")[0])
                far = far[(ht[far] >= config.TREETOP_DECK_NARROW_MIN_M) & (ht[far] >= config.TREETOP_DECK_NARROW_RATIO * wd[far])]
                i = np.union1d(i, far)
            i = i[~near[i]]
            near[i[~np.isin((landcover or _landcover_at)(x[i], y[i]), config.TREETOP_ROAD_CANOPY_CLASSES)]] = True
    keep &= ~near
    step[near] = "structure"
    # 2 and 3. tops on the pavement
    if pav is not None:
        i = np.flatnonzero(on_pave & keep)
        ni, dist = shapely.STRtree(pav[1]).query_nearest(pts[i], return_distance=True, all_matches=False)
        i, seg = i[ni[0]], ni[1]
        curb = shapely.get_coordinates(shapely.shortest_line(pts[i], pav[1][seg]))[1::2]
        lc = (landcover or _landcover_at)(x[i], y[i])
        canopy = np.isin(lc, config.TREETOP_ROAD_CANOPY_CLASSES)
        shallow = dist <= config.TREETOP_CURB_SNAP_M
        snap = (shallow | (canopy & (dist <= config.TREETOP_DEEP_SNAP_M))) & (dist > 1e-6)
        drop = ~snap & (canopy | np.isin(lc, config.TREETOP_ROAD_OPEN_CLASSES) | (dist <= 1e-6))
        v = curb - np.column_stack([x[i], y[i]])
        u = v / np.maximum(dist, 1e-9)[:, None]
        new = curb + u * config.TREETOP_CURB_BEHIND_M
        x[i[snap]], y[i[snap]] = new[snap, 0], new[snap, 1]
        step[i[snap & shallow]] = "curb"
        step[i[snap & ~shallow]] = "deep_snap"
        keep[i[drop]] = False
        step[i[drop]] = "deep_drop"
    # 4. what is still inside a drawn band
    i = np.flatnonzero(keep if island is None else keep & ~island)
    d, p, _ = band_depth(x[i], y[i], bands)
    inside = ~np.isnan(d)
    deep = inside & (d > config.TREETOP_BAND_PUSH_M)
    keep[i[deep]] = False
    step[i[deep]] = "band_drop"
    j = inside & ~deep
    if j.any():
        tj = i[j]
        pp = shapely.points(x[tj], y[tj])
        lines = bands["lines"][p[j]]
        on_line = shapely.get_coordinates(shapely.shortest_line(pp, lines))[1::2]
        v = np.column_stack([x[tj], y[tj]]) - on_line
        r = np.hypot(v[:, 0], v[:, 1])
        ok = r > 1e-6
        out = on_line + v / np.maximum(r, 1e-9)[:, None] * (bands["hw"][p[j]] + config.TREETOP_BAND_MARGIN_M)[:, None]
        x[tj[ok]], y[tj[ok]] = out[ok, 0], out[ok, 1]
        d2, _, _ = band_depth(x[tj], y[tj], bands)
        bad = ~ok | ~np.isnan(d2)
        keep[tj[bad]] = False
        step[tj[bad]] = "band_drop"
        moved = tj[~bad]
        step[moved[step[moved] == "kept"]] = "band_push"
    depth1, _, cls1 = band_depth(x, y, bands)
    stats = {"step": step, "depth0": depth0, "cls0": cls0, "depth1": depth1, "cls1": cls1, "keep": keep,
             "on_pave": on_pave}
    return x, y, keep, stats


def _clear_of_facades(x: np.ndarray, y: np.ndarray, w: np.ndarray) -> np.ndarray:
    """Crown widths of moved trees, held so the crown reaches at most TREETOP_MOVED_FACADE_M past the nearest building
    standing in TREETOP_ROAD_YEAR (# heuristic)."""
    import shapely
    from .binio import read_layer
    if not len(x):
        return w
    try:
        _, b = read_layer(SCENE, "buildings")
    except FileNotFoundError:
        return w
    yr = config.TREETOP_ROAD_YEAR
    sel = np.flatnonzero((b["start"] <= yr) & (b["end"] > yr))
    pos, st = b["positions"].reshape(-1, 2).astype(np.float64), b["startIndices"].astype(np.int64)
    polys = np.array([shapely.polygons(pos[st[i]:st[i + 1]]) for i in sel if st[i + 1] - st[i] >= 4], dtype=object)
    far = config.TREETOP_CROWN_RANGE_M[1]
    ni, d = shapely.STRtree(polys).query_nearest(shapely.points(x, y), max_distance=far, return_distance=True,
                                                 all_matches=False)
    dist = np.full(len(x), far)
    np.minimum.at(dist, ni[0], d)
    cap = np.maximum(2.0 * (dist + config.TREETOP_MOVED_FACADE_M), config.TREETOP_CROWN_RANGE_M[0])
    return np.minimum(w, cap).astype(w.dtype)


def _building_ends(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """For trees at scene x, y: the latest end year of a scene building that stands over the tree and ended after the
    blend began and before today (0 where none)."""
    import shapely
    from .binio import read_layer
    out = np.zeros(len(x), np.float32)
    try:
        _, b = read_layer(SCENE, "buildings")
    except FileNotFoundError:
        print("treetops: no buildings layer in data/scene; trees are not held back by demolished buildings")
        return out
    first = config.PARK_MEASURED_FROM - config.PARK_MEASURED_BLEND_YEARS
    end = b["end"]
    sel = np.flatnonzero((end > first) & (end < config.FOREVER))
    if not len(sel):
        return out
    pos, st = b["positions"].reshape(-1, 2), b["startIndices"].astype(np.int64)
    polys = [shapely.polygons(pos[st[i]:st[i + 1]]) for i in sel]
    tree = shapely.STRtree(polys)
    q = tree.query(shapely.points(x, y), predicate="within")
    np.maximum.at(out, q[0], end[sel[q[1]]].astype(np.float32))
    return out


def run() -> None:
    import rasterio
    from PIL import Image
    from pyproj import Transformer
    from .binio import lonlat_to_scene
    from .park_map import _affine_from_scene
    files = sorted(TREES.glob("*.npz"))
    if not files or not config.LANDCOVER_TIF.exists():
        print("treetops: no LiDAR tree grid or land cover; skipped (tools/make_tree_heights.py fetch)")
        return
    to_ll = Transformer.from_crs(config.CRS_WORK, config.CRS_OUT, always_xy=True)
    xs, ys, hs, ws = [], [], [], []
    gaps = []   # (scene x, y) of each gap block's centre, and of each survey tile's corners
    covered = []
    n_tower = 0
    n_sliver = n_thin = 0
    b = config.PARK_GAP_BLOCK_M
    for k, f in enumerate(files):
        d = np.load(f)
        h = d["h"].astype(np.float32) * float(d["step_m"])
        roof = d["roof"] > 0
        cell = float(d["cell_ft"])
        x0, y0 = float(d["x0_ft"]), float(d["y0_ft"])
        t = tile_trees(h, roof)
        n_tower += t["tower"]
        n_sliver += t["sliver"]
        n_thin += t["thin"]
        nb0, nb1 = h.shape[0] // b, h.shape[1] // b
        gap = _gap_blocks((h > 0) | roof)
        gr, gc = np.nonzero(~gap)
        lon, lat = to_ll.transform(x0 + (gc + 0.5) * b * cell, y0 + (gr + 0.5) * b * cell)
        cx, cy = lonlat_to_scene(np.asarray(lon), np.asarray(lat))
        covered.append(np.column_stack([cx, cy]))
        # drop trees in gap blocks (the land cover's canopy is painted there)
        bi = np.clip((t["r"] // b).astype(int), 0, nb0 - 1)
        bj = np.clip((t["c"] // b).astype(int), 0, nb1 - 1)
        keep = ~gap[bi, bj] & (t["r"] < nb0 * b) & (t["c"] < nb1 * b)
        lon, lat = to_ll.transform(x0 + (t["c"][keep] + 0.5) * cell, y0 + (t["r"][keep] + 0.5) * cell)
        sx, sy = lonlat_to_scene(np.asarray(lon), np.asarray(lat))
        xs.append(sx); ys.append(sy); hs.append(t["h"][keep]); ws.append(t["w"][keep])
        if (k + 1) % 50 == 0:
            print(f"  {k + 1}/{len(files)} survey tiles, {sum(len(a) for a in xs):,} trees")
    x, y = np.concatenate(xs), np.concatenate(ys)
    ht, wd = np.concatenate(hs), np.concatenate(ws)
    wet = _on_water(x, y)
    x, y, ht, wd = x[~wet], y[~wet], ht[~wet], wd[~wet]
    seats = _in_stadium(x, y)
    glass = _in_glass_vault(x, y)
    print(f"treetops: {int(glass.sum()):,} tops on a landmark's glass vault dropped")
    truck = _on_truck_deck(x, y, ht)
    print(f"treetops: {int(truck.sum()):,} tops on a landmark's truck deck dropped (parked trailers)")
    glass |= truck
    bare = _on_bare_plaza(x, y)
    print(f"treetops: {int(bare.sum()):,} tops on a plaza's fountain or monument dropped")
    field = _on_airfield(x, y) & ~(seats | glass | bare)
    print(f"treetops: {int(field.sum()):,} tops on an airfield's pavement dropped")
    seats |= glass | bare
    n_seats = int(seats.sum())
    seats |= field
    x, y, ht, wd = x[~seats], y[~seats], ht[~seats], wd[~seats]
    face = _beside_tower(x, y, ht, wd)
    print(f"treetops: {n_sliver:,} sliver tops, {n_thin:,} too thin, {int(face.sum()):,} beside a tower dropped")
    x, y, ht, wd = x[~face], y[~face], ht[~face], wd[~face]
    x0, y0 = x, y
    x, y, keep, road = _on_roadway(x, y, ht=ht, wd=wd, island=islands.standing(x, y))
    if road:
        moved = np.isin(road["step"], ["curb", "deep_snap", "band_push"]) & keep
        w0 = wd[moved]
        wd = wd.copy()
        wd[moved] = _clear_of_facades(x[moved], y[moved], w0)
        road["narrowed"] = int((wd[moved] < w0 - 1e-3).sum())
        _report_roadway(road, ht)
    n_road = int((~keep).sum())
    track = np.zeros(len(x), bool)
    track[keep] = _on_track(x[keep], y[keep])
    keep &= ~track
    print(f"treetops: {int(track.sum()):,} tops on drawn track without canopy dropped (poles, wires, parked cars)")
    x, y, ht, wd = x[keep], y[keep], ht[keep], wd[keep]
    roof = _on_roof(x, y)
    print(f"treetops: {int(roof.sum()):,} tops on a building's roof or a working pier's deck dropped (skylights, rooftop units, containers, and cranes)")
    x, y, ht, wd = x[~roof], y[~roof], ht[~roof], wd[~roof]
    # an island's tree whose crown meets a taller one's has no top of its own (pipeline/islands.py)
    more = islands.trees(np.r_[x0, x], np.r_[y0, y], files)
    x, y, ht, wd = (np.r_[a, more[:, k]].astype(a.dtype) for k, a in enumerate((x, y, ht, wd)))
    # inside a square modelled from measurement, its measured trees (pipeline/squares.py)
    x, y, ht, wd = squares.trees_inside(x, y, ht, wd)
    ends = _building_ends(x, y)
    kind = tree_kinds.kinds(x, y, ht, wd)
    # the mask of measured ground, 32 m cells over the covered blocks' extent
    cov = np.concatenate(covered)
    m = float(b)
    mx0, my0 = np.floor(cov.min(0) / m) * m - m
    mx1, my1 = np.ceil(cov.max(0) / m) * m + m
    W, H = int((mx1 - mx0) / m), int((my1 - my0) / m)
    img = np.zeros((H, W), np.uint8)
    ci = ((cov[:, 0] - mx0) / m).astype(int)
    ri = (H - 1 - ((cov[:, 1] - my0) / m).astype(int))
    img[np.clip(ri, 0, H - 1), np.clip(ci, 0, W - 1)] = 255
    Image.fromarray(img, "L").save(SCENE / "treetops_mask.png", optimize=True)
    # tiles
    tx, ty = np.floor(x / TILE_M).astype(int), np.floor(y / TILE_M).astype(int)
    order = np.lexsort((tx, ty))
    x, y, ht, wd, ends, kind, tx, ty = (a[order] for a in (x, y, ht, wd, ends, kind, tx, ty))
    key = ty.astype(np.int64) * 100000 + tx
    cut = np.flatnonzero(np.diff(key)) + 1
    starts = np.concatenate([[0], cut, [len(x)]])
    step = config.TREETOP_POS_STEP_M
    chunks, tiles = [], []
    for a, z in zip(starts[:-1], starts[1:]):
        ox, oy = tx[a] * TILE_M, ty[a] * TILE_M
        px = np.clip(np.round((x[a:z] - ox) / step), 0, 65535).astype("<u2")
        py = np.clip(np.round((y[a:z] - oy) / step), 0, 65535).astype("<u2")
        hh = np.clip(np.round(ht[a:z] / 0.25), 1, 255).astype(np.uint8)
        ww = np.clip(np.round(wd[a:z] / 0.1), 1, 255).astype(np.uint8)
        fr = np.where(ends[a:z] > 0, np.clip(np.ceil(ends[a:z]) - 1900, 1, 255), 0).astype(np.uint8)
        chunks += [px.tobytes(), py.tobytes(), hh.tobytes(), ww.tobytes(), fr.tobytes(), kind[a:z].tobytes()]
        tiles.append([int(tx[a]), int(ty[a]), int(z - a)])
    (SCENE / "treetops.bin").write_bytes(b"".join(chunks))
    (SCENE / "treetops.json").write_text(json.dumps({
        "tile_m": TILE_M, "pos_step_m": step, "h_step_m": 0.25, "w_step_m": 0.1, "from_base": 1900,
        "bytes_per_tree": 8, "kinds": list(tree_kinds.KINDS),
        "tiles": tiles, "count": int(len(x)),
        "mask": {"bounds": [float(mx0), float(my0), float(mx1), float(my1)], "cell_m": m},
        "measured_from": config.PARK_MEASURED_FROM, "blend_years": config.PARK_MEASURED_BLEND_YEARS,
        "source": "City of Philadelphia LiDAR, April 2025 (PASDA): treetops of the high-vegetation height grid "
                  "(tools/make_tree_heights.py; pipeline/treetops.py)"}))
    _report(x, y, ht, wd, ends, len(tiles), n_tower, len(files), int(wet.sum()), n_road, int(track.sum()),
            n_seats, (n_sliver, n_thin, int(face.sum())), int(field.sum()), int(roof.sum()))
    print(f"treetops: {len(x):,} trees in {len(tiles):,} tiles; data/scene/treetops.bin "
          f"({(SCENE / 'treetops.bin').stat().st_size / 1e6:.1f} MB); reports/treetops.md")


def _report(x, y, ht, wd, ends, n_tiles, n_tower, n_files, n_wet, n_road, n_track, n_seats, n_false, n_field, n_roof) -> None:
    q = lambda a, p: f"{np.percentile(a, p):.1f}"
    lines = [
        "# Treetops from the 2025 LiDAR",
        "",
        "Generated by `uv run pipeline treetops` (pipeline/treetops.py) from the City's April 2025 LiDAR tree-height grid "
        f"({n_files} survey tiles). Each tree is a local maximum of the smoothed grid; its crown width is a disc of the "
        "tree cells nearest it.",
        "",
        "| | |",
        "|---|---|",
        f"| trees | {len(x):,} in {n_tiles:,} tiles of 256 m |",
        f"| height, 10th / 50th / 90th percentile | {q(ht, 10)} / {q(ht, 50)} / {q(ht, 90)} m |",
        f"| crown width, 10th / 50th / 90th percentile | {q(wd, 10)} / {q(wd, 50)} / {q(wd, 90)} m |",
        f"| held back by a building that stood over them after {config.PARK_MEASURED_FROM - config.PARK_MEASURED_BLEND_YEARS} "
        f"| {int((ends > 0).sum()):,} |",
        f"| tower cells dropped | {n_tower:,} |",
        f"| tops on today's water dropped (bridges' faces and piers) | {n_wet:,} |",
        f"| tops inside the stadiums' footprints, glass vaults, bare plazas, and truck decks dropped (seats, light racks, statues, and parked trailers) | {n_seats:,} |",
        f"| tops on an airfield's pavement dropped (parked aircraft, jet bridges, and light masts) | {n_field:,} |",
        f"| tops on a building's roof or a working pier's deck dropped (skylights, rooftop units, containers, and cranes; TREETOP_ROOF_IN_M) | {n_roof:,} |",
        f"| tops in the roadway dropped (structures, wires, mid-street peaks; reports/treetops_roadway.md) | {n_road:,} |",
        f"| tops on drawn rail or yard track without canopy dropped (poles, wires, parked cars; TREETOP_TRACK_HALF_M) "
        f"| {n_track:,} |",
        f"| narrow tops with little at half their height round them dropped (wires, poles, crane jibs; TREETOP_SLIVER_*) "
        f"| {n_false[0]:,} |",
        f"| tops too narrow for their height dropped (crane masts, tower corners; TREETOP_THIN_*) | {n_false[1]:,} |",
        f"| narrow tops beside a building at least as tall dropped (tower faces; TREETOP_TOWER_*) | {n_false[2]:,} |",
        "",
    ]
    (REPORTS / "treetops.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


STEP_LABELS = [
    ("kept", "left where it was"),
    ("curb", "curbside top moved behind the curb"),
    ("deep_snap", "deeper top under canopy moved behind the curb"),
    ("band_push", "pushed out of a drawn road band"),
    ("structure", "dropped: elevated rail, bridge, or viaduct"),
    ("deep_drop", "dropped: deep in the pavement (open road, or mid-street peak)"),
    ("band_drop", "dropped: deep in a drawn road band, or pushed into another"),
]


def _report_roadway(s: dict, ht: np.ndarray) -> None:
    """reports/treetops_roadway.md: trees whose trunk is in a drawn road band, before and after _on_roadway, by street
    class and by what the step did."""
    import pandas as pd
    df = pd.DataFrame({"step": s["step"], "d0": s["depth0"], "c0": s["cls0"], "d1": s["depth1"], "c1": s["cls1"],
                       "keep": s["keep"], "pave": s["on_pave"]})
    n = len(df)
    cls = sorted(STREET_CLASS_NAMES)
    name = lambda c: f"{c} {STREET_CLASS_NAMES[c]}"
    rows = ["| street class | in a band before | > 2 m inside before | in a band after | > 2 m inside after |",
            "|---|---:|---:|---:|---:|"]
    for c in cls + [None]:
        b = df[(df.c0 == c) if c else df.c0 > 0]
        a = df[df.keep & ((df.c1 == c) if c else (df.c1 > 0))]
        lab = name(c) if c else "**all**"
        rows.append(f"| {lab} | {len(b):,} | {int((b.d0 > 2).sum()):,} | {len(a):,} | {int((a.d1 > 2).sum()):,} |")
    sel = df[(df.c0 > 0) | df.pave]
    ct = pd.crosstab(sel.step, sel.c0)
    rows2 = ["| what happened | " + " | ".join(name(c) if c else "on the pavement, outside every band" for c in
                                             [0] + cls) + " | all |",
             "|---|" + "---:|" * (len(cls) + 2)]
    for k, lab in STEP_LABELS:
        v = [int(ct.loc[k, c]) if (k in ct.index and c in ct.columns) else 0 for c in [0] + cls]
        rows2.append(f"| {lab} | " + " | ".join(f"{a:,}" for a in v) + f" | {sum(v):,} |")
    off = df[(df.step == "band_drop") & ~df.pave]
    lines = [
        "# Trees out of the roadway",
        "",
        "Generated by `uv run pipeline treetops` (`_on_roadway` in pipeline/treetops.py; parameters `TREETOP_STRUCT_*`, "
        "`TREETOP_CURB_*`, `TREETOP_DEEP_SNAP_M`, `TREETOP_BAND_*` in pipeline/config.py, all heuristics). The roadway is "
        f"the drawn roads standing in {config.TREETOP_ROAD_YEAR} (the roads layer's bands) and the City's street "
        "pavement (curbs_all.geojson, fcode 1000). A treetop is its crown's high point, which on a street tree often "
        "leans over the street, so the trunk drawn under it can stand in the carriageway.",
        "",
        f"Of {n:,} treetops (after the water and stadium rules), {int((~df.keep).sum()):,} are dropped and "
        f"{int(df.step.isin(['curb', 'deep_snap', 'band_push']).sum()):,} moved; of the moved, "
        f"{s.get('narrowed', 0):,} have their crown narrowed to clear the nearest building (TREETOP_MOVED_FACADE_M).",
        "",
        "## Trunks inside a drawn road band, by street class",
        "",
        *rows,
        "",
        "## What the step did, by the street class of the band the top was in",
        "",
        "Counts every top in a drawn road band or on the City's pavement. A top moved behind the curb and then pushed "
        "out of a band is counted as moved behind the curb.",
        "",
        *rows2,
        "",
        f"{len(off):,} of the dropped tops deep in a band stand off the City's pavement: most are on medians and "
        "sidewalks where a drawn band is wider than the street, as on divided roads whose one-way twins spill onto the "
        "median (the Parkway, Roosevelt Boulevard). They come back when the bands are narrowed (pipeline/network.py) "
        "and `pipeline treetops` is run again.",
        "",
    ]
    (REPORTS / "treetops_roadway.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
