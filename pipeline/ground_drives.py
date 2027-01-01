"""The city's alleys and private drives (docs/design/network.md, Alleys and drives), from OpenStreetMap's service roads, a
layer of its own (`ground_drives`), so it can be left out alone.

The street layer is the City's centerline, which stops at the kerb of a private ground and leaves out most rear alleys; the
parking lots are the parking model's. A service road is drawn where
- its middle lies on one of `GROUND_DRIVES["grounds"]` (the smallest OSM area that holds it; most of the city lies on none,
  "none"), or within `station_m` of a big station's stop (SEPTA's stop list). The parks, the cemeteries, and the airports are
  other layers';
- OSM calls it an alley or gives it no lesser use: no parking aisle and no driveway to one door, no tunnel, bridge, or way
  through a building, and not tagged unpaved;
- it lies outside the parks, the streets' bands, the lots, the traced plazas, water, and buildings: only what is left is drawn;
- one of two witnesses shows it paved (`passes`), judged on all that is left of the way: the City's 2025 photo, where at least
  part of it is lit (`paved`), if EPA's 2022 land cover does not show grass there; or the land cover, where it is road or
  paving along `hard_share` of it. The second is for the row houses' rear alleys, which lie in shadow or are tan concrete; a
  drive has it only where the photo shows shadow or nearly enough paving, as ground cleared since 2022 is paved in it still.

An alley's width is the land cover's road across it (`road_across`), a drive's the one the photo shows (pipeline/park_photo.py's
strip), and either has a typical one (# heuristic) where that shows nothing. A drive narrows, or stops,
by a wall; an alley, whose edges may run on under the buildings beside it, only where its middle meets one, and it is first moved
aside by up to `shift_m` if that takes it clear (`cleared`). Each end that
meets a lot or a street runs on `join_m` under it: the lots, the sidewalks, and the streets are drawn over it, so no gap is
left at the joint. Dates as the paths': the extract's year less the fade."""
from __future__ import annotations

import csv
import io
import zipfile

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config, ortho, park_photo
from .binio import lonlat_to_scene, read_layer, scene_to_lonlat, write_layer
from .geom import to_scene_xy
from .paths import RAW, REPORTS, SCENE

C = config.GROUND_DRIVES


def stations() -> np.ndarray:
    """The big stations' stops (scene metres), from SEPTA's published stop lists."""
    if not config.GTFS_FILE.exists():
        print("ground drives: no SEPTA stop list; no station's drives")
        return np.zeros((0, 2))
    at = []
    with zipfile.ZipFile(config.GTFS_FILE) as z:
        for n in z.namelist():
            with zipfile.ZipFile(io.BytesIO(z.read(n))) as q, q.open("stops.txt") as f:
                at += [(float(r["stop_lon"]), float(r["stop_lat"])) for r in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))
                       if r["stop_lon"] and any(k in r["stop_name"] for k in C["station_names"])]
    x, y = lonlat_to_scene(*np.array(sorted(set(at))).T)
    return np.column_stack([x, y])


def polygons(name: str) -> np.ndarray:
    """A polygon layer's shapes that stand today (scene metres)."""
    _, a = read_layer(SCENE, name)
    xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"].astype(int)
    k = np.flatnonzero((a["start"] <= 2026) & (a["end"] > 2026) & (np.diff(st) >= 3))
    return shapely.make_valid(np.array([shapely.Polygon(xy[st[i]:st[i + 1]]) for i in k], dtype=object))


def to_feet(lines: np.ndarray) -> np.ndarray:
    ll = shapely.transform(lines, lambda c: np.column_stack(scene_to_lonlat(c[:, 0], c[:, 1])))
    return np.asarray(gpd.GeoSeries(ll, crs=config.CRS_OUT).to_crs(config.CRS_WORK).values, dtype=object)


def paved(line_ft) -> tuple[int, int, int]:
    """(points, lit points, grey points) along a line (CRS_WORK feet) on the City's 2025 photo: grey is red less blue,
    over the brightness, under `grey`, by the middle of the 2.5 m round each point. Shadow shows nothing."""
    d = np.arange(1.0, max(line_ft.length * config.FT_TO_M, 2.0), 2.0) / config.FT_TO_M
    p = shapely.get_coordinates(shapely.line_interpolate_point(line_ft, d))
    c, r = (v.astype(int) for v in park_photo.to_px(p[:, 0], p[:, 1]))
    ok = []
    for i, k in zip(c, r):
        m = np.median(park_photo.window(i - 2, k - 2, i + 3, k + 3).reshape(-1, 3), 0)
        if m.mean() > C["shade"]:
            ok.append((m[0] - m[2]) / (m.mean() + 8) < C["grey"])
    return len(d), len(ok), int(np.sum(ok))


def meet(line, tree: shapely.STRtree, walls: shapely.STRtree):
    """The line with each end that touches one of `tree` run on `join_m` in its own direction, unless that takes it into one of `walls`."""
    c = shapely.get_coordinates(line)
    for end in (0, -1):
        if len(tree.query(shapely.Point(c[end]).buffer(0.5), predicate="intersects")):
            u = c[end] - c[1 if end == 0 else -2]
            u = u / (np.hypot(*u) + 1e-9) * C["join_m"]
            if not len(walls.query(shapely.LineString([c[end], c[end] + u]), predicate="intersects")):
                c = np.vstack([c[0] + u, c]) if end == 0 else np.vstack([c, c[-1] + u])
    return shapely.LineString(c)


def candidates(f: pd.DataFrame, cover: "Cover") -> tuple[pd.DataFrame, np.ndarray]:
    """OSM's alleys and drives on the grounds and by the stations, less what other layers draw: one row per piece, with its
    `way`, ground, whether it is an `alley`, and the `road` in the land cover across an alley's way (metres). And the shapes they may run on under (parks, streets, lots, and traced plazas)."""
    from .campus_paths import cut, grounds, street_bands
    from .parking_lots import traced_ground
    low = lambda s: s.fillna("").astype(str).str.lower()
    ln = f[(f["layer"] == "lines") & (f["highway"] == "service")]
    ln = ln[low(ln["service"]).isin(C["services"]) & ~low(ln["surface"]).isin(C["unpaved"])]
    for k in ("tunnel", "bridge", "indoor"):
        ln = ln[low(ln[k]).isin(["", "no"])]
    g = np.array(ln["geometry"].values, dtype=object)
    gr = grounds()
    gs = shapely.make_valid(to_scene_xy(gr.geometry).values)
    mid = shapely.line_interpolate_point(g, 0.5, normalized=True)
    pi, gi = shapely.STRtree(gs).query(mid, predicate="within")
    best = pd.DataFrame({"p": pi, "g": gi, "m2": shapely.area(gs)[gi]}).sort_values("m2").drop_duplicates("p").set_index("p")["g"]
    kind = np.full(len(g), "none", dtype=object)
    kind[best.index] = gr["kind"].values[best.values]
    st = stations()
    if len(st):
        kind[(shapely.distance(g, shapely.MultiPoint(st)) <= C["station_m"]) & (kind != "cemetery")] = "station"   # a cemetery's drives are its own layer's
    k = np.isin(kind, (*C["grounds"], "station"))
    g, kind, ref, alley = g[k], kind[k], ln["ref"].values[k], (low(ln["service"]) == "alley").values[k]
    city = shapely.union_all(to_scene_xy(gpd.read_file(RAW / "city_limits.geojson").geometry).values)
    b = to_scene_xy(gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["geometry"]).geometry).values
    road = np.full(len(g), np.nan)
    road[alley] = road_across(g[alley], cover)
    clear = {a: shapely.buffer(b, C["alley_wall_m"] if a else C["wall_m"] + C["narrow_m"] / 2, quad_segs=1) for a in (False, True)}
    g[alley] = cleared(g[alley], clear[True])
    g = shapely.intersection(g, city)
    under = [polygons("parks"), street_bands(), polygons("parking_lots"), np.array(traced_ground(), dtype=object)]
    for c in (*under, polygons("water"), polygons("park_areas")[_wet()]):
        g = cut(g, c)
    for a in (False, True):
        g[alley == a] = cut(g[alley == a], clear[a])
    rows = []
    for i, (x, kd, rf, a, w) in enumerate(zip(g, kind, ref, alley, road)):
        for p in shapely.get_parts(shapely.line_merge(x) if x.geom_type == "MultiLineString" else x):
            if p.geom_type == "LineString" and p.length >= C["piece_m"]:
                rows.append((i, p, kd, rf, a, w))
    return pd.DataFrame(rows, columns=["way", "geometry", "ground", "ref", "alley", "road"]), np.concatenate(under)


class Cover:
    """EPA's 2022 land cover (1 m) at scene points."""

    def __init__(self):
        import rasterio
        from pyproj import Transformer
        with rasterio.open(config.LANDCOVER_TIF) as r:
            self.a, self.inv, self.to = r.read(1), ~r.transform, Transformer.from_crs(config.CRS_OUT, r.crs, always_xy=True)

    def __call__(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        c, r = self.inv * self.to.transform(*scene_to_lonlat(np.ravel(x), np.ravel(y)))
        c, r = np.floor(c).astype(int), np.floor(r).astype(int)
        on = (r >= 0) & (c >= 0) & (r < self.a.shape[0]) & (c < self.a.shape[1])
        return np.where(on, self.a[r.clip(0, self.a.shape[0] - 1), c.clip(0, self.a.shape[1] - 1)], 0).reshape(np.shape(x))


def along(lines: np.ndarray, step: float) -> tuple[np.ndarray, np.ndarray]:
    """(line of each point, metres along it) every `step` metres along lines, from half a step in."""
    n = np.maximum(np.round(shapely.length(lines) / step).astype(int), 1)
    i = np.repeat(np.arange(len(lines)), n)
    k = np.arange(len(i)) - np.repeat(np.cumsum(n) - n, n)
    return i, (k + 0.5) / n[i] * shapely.length(lines)[i]


def at(lines: np.ndarray, s: np.ndarray) -> np.ndarray:
    return shapely.get_coordinates(shapely.line_interpolate_point(lines, np.maximum(s, 0.0)))


def strip(on: np.ndarray, step: float) -> np.ndarray:
    """The width in metres of the unbroken run of `on` (rows of an odd number of cells `step` apart, their middle cell on the
    line) at the line or nearest it, up to `shift_m` off; NaN where there is none, or where it reaches the row's end."""
    n, mid = on.shape[1], on.shape[1] // 2
    out = np.full(len(on), np.nan)
    near = sorted(range(n), key=lambda j: abs(j - mid))[:2 * int(C["shift_m"] / step) + 1]
    for r, row in enumerate(on):
        j = next((j for j in near if row[j]), None)
        if j is None:
            continue
        a = b = j
        while a >= 0 and row[a]:
            a -= 1
        while b < n and row[b]:
            b += 1
        if a >= 0 and b < n:
            out[r] = (b - a - 1) * step
    return out


def road_across(lines: np.ndarray, cover: Cover) -> np.ndarray:
    """The width of the land cover's road across each line: the middle one of every 4 m, NaN where under a third show one."""
    i, s = along(lines, 4.0)
    p, u = at(lines[i], s), at(lines[i], s + 0.5) - at(lines[i], s - 0.5)
    u /= np.hypot(*u.T)[:, None] + 1e-9
    off = np.arange(-8.0, 8.01, 0.5)
    w = pd.Series(strip(np.isin(cover(p[:, :1] - u[:, 1:] * off, p[:, 1:] + u[:, :1] * off), C["road"]), 0.5)).groupby(i)
    return np.where(w.count() * 3 >= w.size(), w.median(), np.nan)


def cleared(lines: np.ndarray, walls: np.ndarray) -> np.ndarray:
    """Lines with those that run into a building moved sideways, by the least step up to `shift_m`, to where they run clear or
    nearly as clear as they can."""
    tree = shapely.STRtree(walls)
    out = lines.copy()
    for i in np.unique(tree.query(lines, predicate="intersects")[0]):
        by = shapely.union_all(walls[tree.query(lines[i], predicate="dwithin", distance=2 * C["shift_m"])])
        tries = [(0.0, lines[i])]
        for o in np.arange(0.5, C["shift_m"] + 0.01, 0.5):
            for q in (o, -o):
                g = shapely.offset_curve(lines[i], q, join_style="mitre")
                if g.geom_type == "LineString" and abs(g.length - lines[i].length) < 0.1 * lines[i].length + 4:
                    tries.append((o, g))
        hit = np.array([shapely.length(shapely.intersection(g, by)) for _, g in tries])
        out[i] = tries[int(np.flatnonzero(hit <= hit.min() + 1.0)[0])][1]
    return out


def passes(q: pd.DataFrame) -> np.ndarray:
    """Whether each way shows as paved, from its points' counts: `n`, `lit`, and `grey` on the photo; `m`, `low`, and `hard`
    in the land cover; and `alley` (module docstring)."""
    lit = q["lit"] >= C["lit_share"] * q["n"]
    photo = lit & (q["grey"] >= C["grey_share"] * q["lit"]) & (q["lit"] > 0) & (q["low"] <= C["low_max"] * q["m"])
    still = q["alley"].astype(bool) | ~lit | (q["grey"] >= C["grey_near"] * q["lit"])   # the photo does not show the paving gone
    return (photo | still & (q["hard"] >= C["hard_share"] * q["m"])).values


def _wet() -> np.ndarray:
    from .park_paths import AREA_KINDS
    _, a = read_layer(SCENE, "park_areas")
    k = (a["start"] <= 2026) & (a["end"] > 2026) & (np.diff(a["startIndices"].astype(int)) >= 3)
    return np.isin(a["kind"][k], [AREA_KINDS[n] for n in ("water", "pool", "channel")])


def build(f: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """The drives drawn: `geometry` (scene metres), `width`, `ground`, `ref`, `alley`, `how` its width is known, and `by` which
    witness it is drawn. And those left out because neither showed them paved."""
    cover = Cover()
    d, under = candidates(f, cover)
    if not park_photo.available():
        raise SystemExit("ground drives: no 2025 photo tiles (pipeline ortho)")
    ft = to_feet(d["geometry"].values)
    x, y = shapely.get_x(shapely.centroid(ft)) // ortho.tile_ft(), shapely.get_y(shapely.centroid(ft)) // ortho.tile_ft()
    by = np.lexsort((y, x))   # by photo tile, so each is opened once
    d, ft = d.iloc[by].reset_index(drop=True), ft[by]
    d[["n", "lit", "grey"]] = np.array([paved(g) for g in ft]).reshape(-1, 3)
    lines = np.array(d["geometry"].values, dtype=object)
    i, s = along(lines, 2.0)
    c = cover(*at(lines[i], s).T)
    for k, v in (("m", c >= 0), ("low", c == C["low"]), ("hard", np.isin(c, C["hard"]))):
        d[k] = np.bincount(i, v, len(d))
    q = d.assign(len=shapely.length(lines)).groupby("way")[["n", "lit", "grey", "m", "low", "hard", "len"]].sum()
    q["alley"] = d.groupby("way")["alley"].first()
    ok = pd.Series(passes(q) & (q["len"] >= C["min_m"]).values, q.index)
    keep = d["way"].map(ok).values
    d["by"] = np.where(d["way"].map(pd.Series(passes(q.assign(hard=0)), q.index)), "photo", "land cover")
    left = d[~keep & d["way"].map(q["len"] >= C["min_m"]).values]
    d, ft = d[keep].reset_index(drop=True), ft[keep]
    al = d["alley"].values.astype(bool)
    w = np.full(len(d), np.nan)
    w[~al] = park_photo.walk_widths(ft[~al])[0]
    w[al] = d["road"].values[al]
    lo, hi = np.array([C["alley_width_range_m" if a else "width_range_m"] for a in (False, True)]).T[:, al.astype(int)]
    seen = np.isfinite(w) & (w >= np.where(al, 0, lo))
    d["how"] = np.where(seen, np.where(al, "land cover", "photo"), "typical")
    w = np.clip(np.where(seen, w, np.where(al, C["alley_width_m"], C["width_m"])), lo, hi)
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["geometry"])
    walls = to_scene_xy(b.geometry).values
    tree = shapely.STRtree(walls)
    near = tree.query_nearest(d["geometry"].values, return_distance=True, all_matches=False)[1]
    room = np.where(al, np.inf, 2 * (near - C["wall_m"]))   # an alley's edge may run under a building, which is drawn over it
    lines = d["geometry"].tolist()
    for i in np.flatnonzero(room < w):
        by_ = walls[tree.query(lines[i], predicate="dwithin", distance=w[i] / 2 + C["wall_m"])]
        rest = shapely.get_parts(shapely.difference(lines[i], shapely.union_all(shapely.buffer(by_, w[i] / 2 + C["wall_m"], quad_segs=2))))
        long = max(rest, key=lambda p: p.length, default=None)
        if long is not None and long.length >= max(C["trim_share"] * lines[i].length, C["piece_m"]):
            lines[i] = long
        else:
            w[i] = max(room[i], C["narrow_m"])
    d["geometry"], d["width"] = lines, w.astype(np.float32)
    ut, solid = shapely.STRtree(under), shapely.STRtree(np.concatenate([walls, polygons("water")]))
    d["geometry"] = [meet(g, ut, solid) for g in d["geometry"]]
    xy = shapely.get_coordinates(shapely.centroid(np.array(d["geometry"].values, dtype=object))) // C["cell_m"]
    d = d.iloc[np.lexsort((xy[:, 1], xy[:, 0]))].reset_index(drop=True)   # near ones together, so the page passes over those out of view (flat_cull.ts)
    return d, left


def run() -> None:
    from .park_paths import FEATURES
    if not FEATURES.exists():
        print("ground drives: no OSM features; skipped (pipeline fetch --only osm_park_features)")
        return
    f = gpd.read_parquet(FEATURES)
    d, left = build(pd.DataFrame(f.drop(columns="geometry")).assign(geometry=to_scene_xy(f.geometry).values))
    lines = [shapely.get_coordinates(g.simplify(0.2)).astype(np.float32) for g in d["geometry"]]
    n = len(lines)
    write_layer(SCENE, "ground_drives", n, {
        "positions": (np.concatenate(lines).reshape(-1), 2), "startIndices": (np.r_[0, np.cumsum([len(c) for c in lines])].astype(np.uint32), 1),
        "width": (d["width"].to_numpy(np.float32), 1),
        "start": (np.full(n, config.CAMPUS_PATHS["start_year"], np.float32), 1), "end": (np.full(n, config.FOREVER, np.float32), 1),
    }, meta={"source": "OpenStreetMap (ODbL) alleys and private drives, where the City's 2025 photo or EPA's 2022 land cover "
                       "shows paving (pipeline/ground_drives.py)"})
    km = lambda q: shapely.length(np.array(q["geometry"].values, dtype=object)).sum() / 1000
    cells = lambda k, a: " | ".join(f"{int(m.sum()):,} | {km(q[m]):,.1f}" for q in (d, left) for m in [((q["ground"] == k) if k else True) & (q["alley"] == a)])
    has = lambda k: (d["ground"] == k).any() or (left["ground"] == k).any()
    segments = sum(len(c) - 1 for c in lines)
    (REPORTS / "ground_drives.md").write_text("\n".join([
        "# Alleys and private drives", "",
        "Generated by `uv run pipeline ground-drives` (pipeline/ground_drives.py): OpenStreetMap's service roads outside the parks, the cemeteries, and "
        "the airports, where no other layer draws them. Left out: neither the City's 2025 photo nor EPA's 2022 land cover shows them paved. \"none\" is "
        "ground on which OpenStreetMap maps no use.", "",
        "| ground | drives drawn | km | left out | km | alleys drawn | km | left out | km |", "|---|" + "---|" * 8,
        *(f"| {k or 'all'} | {cells(k, False)} | {cells(k, True)} |" for k in (*C["grounds"], "station", "") if not k or has(k)), "",
        f"By the photo {int((d['by'] == 'photo').sum()):,}, by the land cover alone {int((d['by'] == 'land cover').sum()):,}. Width read from the photo on "
        f"{int((d['how'] == 'photo').sum()):,} and from the land cover on {int((d['how'] == 'land cover').sum()):,}, typical (`# heuristic`) on the rest; the middle one is "
        f"{d.loc[~d['alley'].astype(bool), 'width'].median():.1f} m for drives and {d.loc[d['alley'].astype(bool), 'width'].median():.1f} m for alleys. "
        f"{sum(map(len, lines)):,} points; {4 * segments:,} triangles.", ""]), encoding="utf-8")
    print(f"ground drives: {n:,} ({km(d):,.1f} km); {len(left):,} left out ({km(left):,.1f} km); reports/ground_drives.md")
