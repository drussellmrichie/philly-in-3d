"""Small islands in the middle of a street (a planted circle, an oak a road divides round), from the City's Curbs layer
(data/raw/curbs_all.geojson, `fcode` ISLANDS fcode), where they stand inside a road the scene draws as one strip.

A road is drawn as a strip as wide as its curbs, so an island inside it is covered. `islands` finds them; then
- `parts` gives each as a low kerbed patch over the road, for the layer that draws the subway's stairs over the streets
  (pipeline/osm_features.py, data/scene/entrances.*, kinds PLANTED and PAVED), and before
  them the street's paving round them (`paving`, kind ASPHALT): a street widens round an island, and the drawn strip does
  not, so an island alone would block it;
- `cut_lines` ends the painted lines along the street at it (pipeline/markings.py);
- `outlines` keeps the parked cars off it, as off a bike-share station's plate (pipeline/parked.py off_stations);
- `steer` takes the moving cars' lines round it (pipeline/traffic.py);
- `standing` and `trees` keep or find its trees (pipeline/treetops.py).

Which islands (config.ISLANDS): the middle lies in a drawn strip, most of it is on one, and it is short. A longer one is
the median of a divided road, which pipeline/divided.py and the centreline's own two roadways are for. An island is planted
where the City's 2025 photo shows it warmer than the asphalt round it (soil, grass, mulch), else paved.

    python -m pipeline.islands     # reports/islands.md, from the scene's roads
"""
from __future__ import annotations

import functools
import json

import numpy as np
import pandas as pd
import shapely

from . import config
from .paths import RAW, REPORTS, SCENE

C = config.ISLANDS
CURBS = RAW / "curbs_all.geojson"
PLANTED, PAVED, ASPHALT = 3, 4, 5      # `kind` in data/scene/entrances.*, after the stairs' (scene/layers.ts)


def _feet(polys: np.ndarray) -> np.ndarray:
    """Scene outlines in the survey's and the photo's feet (config.CRS_WORK)."""
    from pyproj import Transformer
    from .binio import scene_to_lonlat
    t = Transformer.from_crs(config.CRS_OUT, config.CRS_WORK, always_xy=True)
    return shapely.transform(polys, lambda c: np.column_stack(t.transform(*scene_to_lonlat(c[:, 0], c[:, 1]))))


def warmer(rgb: np.ndarray, inside: np.ndarray, ring: np.ndarray) -> float:
    """How much warmer the pixels `inside` are than those of `ring`: (red - blue) / brightness, medians. NaN with none."""
    if not inside.any() or not ring.any():
        return float("nan")
    v = rgb[..., :3].astype("float64")
    w = (v[..., 0] - v[..., 2]) / np.maximum(v.mean(axis=-1), 1.0)
    return float(np.median(w[inside]) - np.median(w[ring]))


def planted(polys: np.ndarray) -> np.ndarray:
    """Which islands (scene metres) are planted, from the City's 2025 photo, or the 2022 land cover without it."""
    from . import park_photo
    from .treetops import _landcover_at
    xy = shapely.get_coordinates(shapely.point_on_surface(polys))
    out = ~np.isin(_landcover_at(xy[:, 0], xy[:, 1]), C["paved_classes"])
    unseen = 0
    m = 1 / 0.3048
    for i, p in enumerate(_feet(polys)):
        far = shapely.buffer(p, C["ring_m"][1] * m)
        x0, y0, x1, y1 = far.bounds
        c, r = park_photo.to_px(np.array([x0, x1]), np.array([y1, y0]))
        c0, r0, c1, r1 = int(c[0]), int(r[0]), int(c[1]) + 1, int(r[1]) + 1
        gx, gy = np.meshgrid(x0 + (np.arange(c1 - c0) + 0.5) * (x1 - x0) / (c1 - c0), y1 - (np.arange(r1 - r0) + 0.5) * (y1 - y0) / (r1 - r0))
        core = shapely.buffer(p, -0.5 * m)
        ins = shapely.contains_xy(p if core.is_empty else core, gx, gy)
        ring = shapely.contains_xy(far, gx, gy) & ~shapely.contains_xy(shapely.buffer(p, C["ring_m"][0] * m), gx, gy)
        rgb = park_photo.window(c0, r0, c1, r1)
        there = rgb.max(axis=-1) > 0                # black where the photo's tile is missing
        w = warmer(rgb, ins & there, ring & there)
        if np.isnan(w):
            unseen += 1
        else:
            out[i] = w >= C["warm_min"]
    if unseen:
        print(f"islands: {unseen} of {len(polys)} not on the 2025 photo; planted or paved from the land cover")
    return out


def pick(polys: np.ndarray, strips: np.ndarray) -> np.ndarray:
    """Which of `polys` are islands inside the roads drawn as `strips` (metres)."""
    ok = shapely.area(polys) >= C["min_m2"]
    box = shapely.minimum_rotated_rectangle(polys)
    side = np.array([np.hypot(*np.diff(shapely.get_coordinates(b)[:3], axis=0).T).max(initial=0.0) for b in box])
    ok &= side <= C["max_long_m"]
    if not len(strips):
        return np.zeros(len(polys), bool)
    tree = shapely.STRtree(strips)
    inside = np.zeros(len(polys), bool)
    inside[tree.query(shapely.point_on_surface(polys), predicate="within")[0]] = True
    ok &= inside
    for i in np.flatnonzero(ok):
        road = shapely.union_all(strips[tree.query(polys[i], predicate="intersects")])
        ok[i] = shapely.area(shapely.intersection(polys[i], road)) >= C["on_road_min"] * shapely.area(polys[i])
    return ok


def _strips() -> tuple[np.ndarray, np.ndarray]:
    """Today's streets as drawn (data/scene/roads.*), expressways and ramps left out, and each one's start year."""
    from .binio import read_layer
    man, a = read_layer(SCENE, "roads")
    p, si = a["positions"].reshape(-1, 2).astype("float64"), a["startIndices"].astype(int)
    lines = shapely.linestrings(p, indices=np.repeat(np.arange(man["count"]), np.diff(si)))
    ok = (a["start"] <= 2026) & (a["end"] > 2026) & np.isin(a["cls"], C["classes"])
    return shapely.buffer(lines[ok], a["width"][ok] / 2.0, cap_style="flat"), a["start"][ok].astype("float64")


@functools.lru_cache(maxsize=1)
def islands() -> pd.DataFrame:
    """Every island: `geometry` (scene metres), `planted`, and `start`, the later of its street's year and the Curbs
    layer's date less the scene's fade. None where the layer or the roads are missing."""
    import geopandas as gpd
    from .geom import to_scene_xy
    none = pd.DataFrame({"geometry": np.array([], dtype=object), "planted": np.array([], bool), "start": np.array([], float)})
    if not CURBS.exists() or not (SCENE / "roads.json").exists():
        print("islands: no curb layer or no roads; none")
        return none
    c = gpd.read_file(CURBS, columns=["fcode"], where=f"fcode = {C['fcode']}")
    polys = shapely.get_parts(to_scene_xy(c.geometry.set_crs(config.CRS_OUT, allow_override=True)).values)
    strips, year = _strips()
    polys = shapely.normalize(polys[pick(polys, strips)])
    if not len(polys):
        return none
    polys = polys[np.lexsort(shapely.get_coordinates(shapely.centroid(polys)).T)]
    mid = shapely.point_on_surface(polys)
    q = shapely.STRtree(strips).query(mid, predicate="within")
    start = pd.Series(year[q[1]]).groupby(q[0]).min().reindex(range(len(polys))).to_numpy()
    return pd.DataFrame({"geometry": polys, "planted": planted(polys), "start": np.maximum(start, C["from_year"])})


def _whole(p: shapely.Polygon) -> list[shapely.Polygon]:
    """p as polygons without holes: cut in two across a hole until none has one."""
    if not p.interiors:
        return [p]
    x = shapely.Polygon(p.interiors[0]).centroid.x
    x0, y0, x1, y1 = p.bounds
    return [q for a, b in ((x0 - 1, x), (x, x1 + 1)) for part in shapely.get_parts(shapely.intersection(p, shapely.box(a, y0 - 1, b, y1 + 1)))
            if part.geom_type == "Polygon" for q in _whole(part)]


def widened(polys: np.ndarray, pavement: np.ndarray, strips: np.ndarray) -> list[shapely.Polygon]:
    """The pavement within ISLANDS pave_m of the islands that no drawn strip covers, in polygons without holes. An island's own
    ground is in it, under the island."""
    pt, st, out = shapely.STRtree(pavement), shapely.STRtree(strips), []
    for p in polys:
        near = shapely.buffer(p, C["pave_m"])
        real = shapely.union_all([*pavement[pt.query(near, predicate="intersects")], p])
        road = shapely.buffer(shapely.union_all(strips[st.query(near, predicate="intersects")]), -C["pave_lap_m"], join_style="mitre")
        out.append(shapely.difference(shapely.intersection(real, near), road))
    # where the pavement passes the strip by less than pave_sliver_m, that is the two outlines' own difference, not a wider street
    r = (C["pave_lap_m"] + C["pave_sliver_m"]) / 2
    g = shapely.simplify(shapely.buffer(shapely.buffer(shapely.union_all(out), -r, join_style="mitre"), r, join_style="mitre"), 0.05)
    return [q for part in shapely.get_parts(g) if part.geom_type == "Polygon" and part.area >= 1.0 for q in _whole(part)]


def paving(d: pd.DataFrame) -> list[tuple[shapely.Polygon, float]]:
    """(outline, start year) of the street's paving round the islands, from the City's Curbs layer; none without it."""
    from .walls import pavement_scene
    pav = pavement_scene() if len(d) else None
    if pav is None:
        return []
    polys = d.geometry.values
    out = widened(polys, pav, _strips()[0])
    near = shapely.STRtree(polys).nearest(np.array(out, dtype=object)) if out else []
    return [(p, float(d.start.to_numpy()[i])) for p, i in zip(out, near)]


def on_ground(p: shapely.Polygon, grid: dict | None) -> list[shapely.Polygon]:
    """p cut along the ground's own cells (data/scene/terrain.json, whose heights are at the cells' middles). The app sets only
    a shape's corners on the ground, so a flat piece wider than a cell is cut through by ground that rises inside it."""
    if grid is None:
        return _whole(p)
    s, (x0, y0, x1, y1) = grid["cell_m"], p.bounds
    ox, oy = grid["x0"] + s / 2, grid["y0"] + s / 2
    i, j = np.meshgrid(np.arange(np.floor((x0 - ox) / s), np.ceil((x1 - ox) / s)), np.arange(np.floor((y0 - oy) / s), np.ceil((y1 - oy) / s)))
    cells = shapely.box(ox + i.ravel() * s, oy + j.ravel() * s, ox + (i.ravel() + 1) * s, oy + (j.ravel() + 1) * s)
    return [q for part in shapely.get_parts(shapely.intersection(cells, p)) if part.geom_type == "Polygon" and part.area > 1e-3 for q in _whole(part)]


def ground_grid() -> dict | None:
    f = SCENE / "terrain.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None


def parts(d: pd.DataFrame | None = None, pave: bool = True) -> list[tuple]:
    """(outline, height, kind, start year, end year, confidence) of each piece, as osm_features' stair parts."""
    from .osm_features import FOREVER
    d = islands() if d is None else d
    grid = ground_grid()
    # none of the paving under an island, but for the lap: it would show through where the ground is steep
    solid = shapely.union_all(shapely.buffer(d.geometry.values, -C["pave_sliver_m"]))
    under = [(q, 0.0, ASPHALT, y, FOREVER, 1) for p, y in (paving(d) if pave else []) for part in shapely.get_parts(shapely.difference(p, solid)) if part.geom_type == "Polygon" and not part.is_empty
             for q in on_ground(part, grid)]
    return under + [(q, C["height_m"], PLANTED if r.planted else PAVED, float(r.start), FOREVER, 1)
                    for r in d.itertuples() for q in on_ground(shapely.Polygon(r.geometry.exterior), grid)]


def cut_lines(geoms: list, rec: list[tuple], d: pd.DataFrame | None = None) -> tuple[list, list[tuple]]:
    """The painted lines and stop bars (not crosswalks and trolley rails) ended ISLANDS line_gap_m short of an island they
    would cross. A line cut in two repeats its record; a piece under line_min_m (a stop bar's: stop_bar_min_m) goes."""
    d = islands() if d is None else d
    if not len(d) or not geoms:
        return geoms, rec
    hole = shapely.buffer(d.geometry.values, C["line_gap_m"])
    lines = np.array(geoms, dtype=object)
    ends = np.array([not any(w in str(r[5]) for w in ("crosswalk", "trolley rails")) for r in rec])
    hit: dict[int, list] = {}
    for i, k in zip(*shapely.STRtree(hole).query(lines, predicate="intersects")):
        if ends[i]:
            hit.setdefault(int(i), []).append(hole[k])
    out_g, out_r = [], []
    for i, (g, r) in enumerate(zip(geoms, rec)):
        left = [g] if i not in hit else [p for p in shapely.get_parts(shapely.difference(g, shapely.union_all(hit[i])))
                                         if p.length >= C["stop_bar_min_m" if r[5] == "stop bar" else "line_min_m"]]
        out_g += left; out_r += [r] * len(left)
    print(f"islands: {len(hit):,} painted lines ended at {len(d):,} islands")
    return out_g, out_r


def outlines() -> np.ndarray:
    """The islands with a lane's width round them, which parked cars keep off."""
    return shapely.buffer(np.asarray(islands().geometry.values, dtype=object), C["lane_m"])


def standing(x: np.ndarray, y: np.ndarray, d: pd.DataFrame | None = None) -> np.ndarray:
    """Which points are on a planted island: a tree there is in the drawn road and yet not in the roadway."""
    d = islands() if d is None else d
    out = np.zeros(len(x), bool)
    g = d.geometry.values[d.planted.to_numpy(bool)]
    if len(g) and len(x):
        out[shapely.STRtree(g).query(shapely.points(x, y), predicate="within")[0]] = True
    return out


def crown(h: np.ndarray) -> float | None:
    """The height of the one tree on an island whose survey cells are `h` (m above ground, 0 for no plant), or None: most
    of them have a tree over them. Its height is what ISLANDS tree_q of those cells reach, so that a taller neighbour's branch
    over the edge is not taken for its top."""
    tall = h[h >= config.TREETOP_MIN_M]
    if len(h) < C["tree_cells_min"] or len(tall) < C["tree_cover_min"] * len(h):
        return None
    return float(np.quantile(tall, C["tree_q"]))


def trees(x: np.ndarray, y: np.ndarray, files: list, d: pd.DataFrame | None = None) -> np.ndarray:
    """The trees of planted islands on which no top was found, (x, y, height, crown width) a row: a crown that meets a taller
    neighbour's has no top of its own in the survey's grid. It stands at the island's middle."""
    d = islands() if d is None else d
    g = d.geometry.values[d.planted.to_numpy(bool)]
    if not len(g):
        return np.zeros((0, 4))
    has = np.zeros(len(g), bool)
    has[shapely.STRtree(g).query(shapely.points(x, y), predicate="within")[1]] = True
    ft = _feet(g)
    mid, box = shapely.get_coordinates(shapely.point_on_surface(g)), shapely.bounds(ft)
    out = []
    for f in files:
        t = np.load(f)
        cell, x0, y0 = float(t["cell_ft"]), float(t["x0_ft"]), float(t["y0_ft"])
        nr, nc = t["h"].shape
        m = np.flatnonzero(~has & (box[:, 0] >= x0) & (box[:, 1] >= y0) & (box[:, 2] < x0 + nc * cell) & (box[:, 3] < y0 + nr * cell))
        if not len(m):
            continue
        grid = t["h"].astype("float32") * float(t["step_m"])
        for i in m:
            c0, r0 = int((box[i, 0] - x0) // cell), int((box[i, 1] - y0) // cell)
            c1, r1 = int((box[i, 2] - x0) // cell) + 1, int((box[i, 3] - y0) // cell) + 1
            gx, gy = np.meshgrid(x0 + (np.arange(c0, c1) + 0.5) * cell, y0 + (np.arange(r0, r1) + 0.5) * cell)
            top = crown(grid[r0:r1, c0:c1][shapely.contains_xy(ft[i], gx, gy)])
            if top is not None:
                out.append((*mid[i], top, C["tree_crown_per_h"] * top))
    print(f"islands: {len(out)} trees on planted islands where the survey's crown has no top of its own")
    return np.array(out, float).reshape(-1, 4)


def aside(lo: float, hi: float, off: float) -> float:
    """How far a road's line moves across itself (m, + to its left) for the cars on both sides of it, `off` from it, to clear
    an island that lies from `lo` to `hi` across it: the least that puts the island between the two, or both on one side."""
    half = C["car_half_m"] + C["car_clear_m"]
    ways = [min(0.0, lo - off - half), max(0.0, hi + off + half)]                    # both to its right, or to its left
    a, b = hi - (off - half), lo + (off - half)                                      # one each side
    if a <= b:
        ways.append(min(max(0.0, a), b))
    return min(ways, key=abs)


def _across(line: shapely.LineString, p: shapely.Polygon) -> tuple[np.ndarray, np.ndarray]:
    """The island's edge along the line (m from its start) and across it (m, + to its left)."""
    q = shapely.points(shapely.get_coordinates(shapely.segmentize(p.exterior, 1.0)))
    s = shapely.line_locate_point(line, q)
    on = shapely.get_coordinates(shapely.line_interpolate_point(line, s))
    a = shapely.get_coordinates(shapely.line_interpolate_point(line, np.maximum(s - 0.5, 0.0)))
    b = shapely.get_coordinates(shapely.line_interpolate_point(line, np.minimum(s + 0.5, line.length)))
    u = (b - a) / np.maximum(np.hypot(*(b - a).T), 1e-9)[:, None]
    v = shapely.get_coordinates(q) - on
    return s, v[:, 1] * u[:, 0] - v[:, 0] * u[:, 1]


def steer(roads: list[dict], d: pd.DataFrame | None = None) -> list[dict]:
    """The moving cars' routes (traffic.chain_routes) eased aside where a car would drive over an island (`aside`), or with no
    car there where that is too far. A route no car crosses an island on is returned as it was."""
    d = islands() if d is None else d
    g = d.geometry.values
    if not len(g) or not roads:
        return roads
    two = lanes(roads)
    hit: dict[int, set] = {}
    for q, k in zip(*shapely.STRtree(two).query(shapely.buffer(g, C["car_clear_m"]), predicate="intersects")):
        hit.setdefault(int(k) // 2, set()).add(int(q))
    out, moved, shut = list(roads), 0, 0
    for k, which in hit.items():
        r = roads[k]
        xy, spans = np.asarray(r["v"], float).reshape(-1, 2), [list(x) for x in r["p"]]
        for q in sorted(which):
            line = shapely.LineString(xy)
            s, t = _across(line, g[q])
            by, s0, s1, e = aside(t.min(), t.max(), max(2.0, r["w"] / 4)), s.min() - 4.0, s.max() + 4.0, C["steer_ease_m"]
            if abs(by) > C["steer_max_m"]:
                spans = [x for a, b, y0, y1 in spans for x in ([a, min(b, s0), y0, y1], [max(a, s1), b, y0, y1]) if x[1] > x[0]]
                shut += 1
                continue
            old = np.r_[0.0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
            at = np.unique(np.r_[old, np.clip(np.arange(s0 - e, s1 + e + 2.5, 2.5), 0.0, line.length)])
            pts = shapely.get_coordinates(shapely.line_interpolate_point(line, at))
            u = np.gradient(pts, axis=0)
            u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]
            f = np.clip(np.minimum(at - (s0 - e), (s1 + e) - at) / e, 0.0, 1.0)
            xy = pts + (by * f * f * (3 - 2 * f))[:, None] * np.stack([-u[:, 1], u[:, 0]], 1)
            new = np.r_[0.0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
            spans = [[*np.interp([a, b], at, new), y0, y1] for a, b, y0, y1 in spans]
            moved += 1
        xy = np.round(xy, 1)
        cum = np.r_[0.0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
        out[k] = {**r, "v": xy.ravel().tolist(), "s": np.round(cum, 1).tolist(),
                  "p": [[round(float(a), 1), round(float(b), 1), y0, y1] for a, b, y0, y1 in spans]}
    print(f"islands: moving cars' lines taken round {moved}, no car drawn beside {shut}")
    return out


def lanes(roads: list[dict]) -> np.ndarray:
    """The two paths the page's moving cars take along each route of data/scene/traffic.json, as wide as a car: a quarter of
    the road's width to each side of its middle (scene/traffic.ts)."""
    out = []
    for r in roads:
        line = shapely.LineString(np.asarray(r["v"], float).reshape(-1, 2))
        out += [shapely.buffer(shapely.offset_curve(line, s * max(2.0, r["w"] / 4)), C["car_half_m"], cap_style="flat") for s in (1, -1)]
    return np.array(out, dtype=object)


def crossed(d: pd.DataFrame) -> dict[str, int]:
    """How many islands a painted line or stop bar, a parked car, or a moving car's path runs over, as the scene is
    written now. Each is 0 where nothing crosses; -1 where its file is not there."""
    from .binio import read_layer
    from .markings import SHARROW
    g = d.geometry.values
    n = {"painted lines": -1, "parked cars": -1, "moving cars": -1}
    over = lambda q: int(len(np.unique(shapely.STRtree(q).query(g, predicate="intersects")[0]))) if len(q) else 0
    if (SCENE / "markings.json").exists():
        man, a = read_layer(SCENE, "markings")
        p, si = a["positions"].reshape(-1, 2).astype("float64"), a["startIndices"].astype(int)
        line = shapely.linestrings(p, indices=np.repeat(np.arange(man["count"]), np.diff(si)))
        n["painted lines"] = over(line[(a["width"] <= C["line_width_max_m"]) & (a["style"] <= SHARROW)])
    if (SCENE / "parked_cars.json").exists():
        j, b, at, xy = json.loads((SCENE / "parked_cars.json").read_text(encoding="utf-8")), (SCENE / "parked_cars.bin").read_bytes(), 0, []
        for tx, ty, k in j["tiles"]:
            v = np.frombuffer(b, "<u2", 2 * k, at).reshape(2, k).T * j["pos_step_m"]
            xy.append(v + np.array([tx, ty]) * j["tile_m"])
            at += j["bytes_per_car"] * k
        n["parked cars"] = over(shapely.buffer(shapely.points(np.concatenate(xy)), C["car_half_m"]))
    if (SCENE / "traffic.json").exists():
        n["moving cars"] = over(lanes(json.loads((SCENE / "traffic.json").read_text(encoding="utf-8"))["roads"]))
    return n


def report() -> None:
    d = islands()
    a = shapely.area(d.geometry.values)
    p = d.planted.to_numpy(bool)
    L = ["# Islands in the streets", "", "Written by `python -m pipeline.islands` (pipeline/islands.py has the rule).", "",
         "| | islands | middle size (m²) |", "|---|---:|---:|"]
    L += [f"| {n} | {int(m.sum())} | {np.median(a[m]) if m.any() else 0:.0f} |" for n, m in (("planted", p), ("paved", ~p))]
    L += ["", "Islands that something still runs over, in the scene as written:", "", "| what | islands |", "|---|---:|"]
    L += [f"| {k} | {v if v >= 0 else 'not checked: no file'} |" for k, v in crossed(d).items()]
    (REPORTS / "islands.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    report()
