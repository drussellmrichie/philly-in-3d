"""Split single-block landmarks into parts by their measured roof heights (DESIGN.md 6.5), from the USGS 3DEP LiDAR
survey of 2024 (project PA_17County_D24; public domain).

    uv run --group lidar python tools/make_landmark_massing.py fetch     # the tiles over the landmarks, into data/raw/lidar
    uv run --group lidar python tools/make_landmark_massing.py parts     # write the parts into data/manual/landmarks
    uv run --group lidar python tools/make_landmark_massing.py parts --dry-run   # report only (reports/landmark_massing.md)
    uv run --group lidar python tools/make_landmark_massing.py parts --only memorial-hall

How a footprint is split:
    grid    the points over the footprint on a LIDAR_CELL_M grid: ground (class 2) as the median per cell, filled from the
            nearest ground cell where there is none; roofs as the 90th percentile per cell of building points (class 6),
            or, where the survey leaves buildings unclassified, of class 1 points with a single return (a hard surface
            returns one pulse, a tree canopy several). A roof cell's height is its roof less its ground.
    frame   the grid is laid along the footprint's main direction (axis_angle), so walls between parts come out square
            to the building; on the survey's north-south grid they were staircases that shaded as stripes.
    regions see regions(): interior cells (all 8 neighbours within LIDAR_STEP_M, after a 3 x 3 median) form roofs, wall
            cells go to the neighbouring roof nearest in height, neighbouring roofs with medians within LIDAR_STEP_M
            join, and roofs under LIDAR_MIN_PART_M2 merge into the neighbour nearest in height. (Sorting all heights and
            cutting at jumps, as the South Philadelphia script does, fails on a dome, whose surface fills every gap;
            joining any two neighbours within the step chains a dome to the roof below through one noisy pair.)
    parts   a majority filter smooths the label grid; each roof is traced from its cells (so the parts tile the
            footprint), clipped to it, its edges with other parts simplified together (LIDAR_SIMPLIFY_M), slivers merged,
            and cut through any hole (the scene draws parts without holes). Footprint the cells leave goes to the part it
            borders most. A footprint whose roof cells cover less than LIDAR_MIN_COVER of it is left whole.

Each landmark keeps its footprint (the parts partition it; the City's outline is kept as `lidar_footprint`, and a re-run
starts from it), its dates, materials, and sources; the parts are named "lidar level k" and carry the survey as a source
and their height's method. The survey measures the building as it stands today, so only landmarks whose outer massing
has not changed since they were built are listed in LIDAR_MASSING_LANDMARKS. Pitched roofs and domes become blocks, or
steps of blocks, at their median heights.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import requests
import shapely
import shapely.affinity
from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform as shp_transform

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline import config  # noqa: E402
from pipeline.paths import MANUAL, RAW, ROOT as REPO  # noqa: E402

API = "https://tnmaccess.nationalmap.gov/api/v1/products"
PROJECT = "PA_17County_D24"
SNAP_M = 0.05   # grid the parts are snapped to in the building's frame (numerical, not a judgement about the data)
UA = {"User-Agent": "open-philly-pipeline/1.0 (open-source research project)"}
LIDAR = RAW / "lidar"
TILES = LIDAR / "tiles.json"
GROUND, BUILDING, UNCLASSIFIED = 2, 6, 1
SURVEY = {"title": "USGS 3D Elevation Program, Lidar Point Cloud PA_17County_D24 (flown 2024), public domain",
          "url": "https://www.usgs.gov/3d-elevation-program"}


def landmark_file(lid: str) -> Path:
    return MANUAL / "landmarks" / f"{lid}.geojson"


def footprint(lid: str) -> tuple[shapely.Polygon, dict, dict]:
    """The landmark's whole footprint (EPSG:4326), the properties of its first part, and the file. The footprint is the
    file's `lidar_footprint` once the tool has split it (the City's outline, kept as it was, so a re-run starts from the
    same outline rather than from the union of its own rounded parts), else its part named 'building'."""
    g = json.loads(landmark_file(lid).read_text(encoding="utf-8"))
    parts = [f for f in g["features"] if f["properties"]["part"] == "building" or f["properties"]["part"].startswith("lidar level")]
    if not parts and "lidar_footprint" in g:
        parts = g["features"]   # parts made by a landmark's own tool (config.LIDAR_OWN_TOOL), which keeps the outline
    if not parts:
        raise SystemExit(f"{lid}: no part named 'building' or 'lidar level k'")
    if "lidar_footprint" in g:
        geom = shape(g["lidar_footprint"])
    else:
        building = [f for f in parts if f["properties"]["part"] == "building"]
        if len(building) != 1:
            raise SystemExit(f"{lid}: expected one part named 'building' (or a lidar_footprint), found {len(building)}")
        geom = shape(building[0]["geometry"])
    return geom, parts[0]["properties"], g


# ---------------------------------------------------------------------------------------------------------------------
# fetch
# ---------------------------------------------------------------------------------------------------------------------

def tile_urls() -> dict[str, list[str]]:
    out = {}
    for lid in config.LIDAR_MASSING_LANDMARKS:
        w, s, e, n = footprint(lid)[0].bounds
        r = requests.get(API, params=dict(datasets="Lidar Point Cloud (LPC)", bbox=f"{w},{s},{e},{n}", max=50,
                                          outputFormat="JSON"), headers=UA, timeout=60)
        r.raise_for_status()
        out[lid] = sorted({i["downloadURL"] for i in r.json()["items"] if PROJECT in i["downloadURL"]})
        if not out[lid]:
            raise SystemExit(f"{lid}: no {PROJECT} tile")
        time.sleep(1)
    return out


def download(url: str, dest: Path, tries: int = 40) -> None:
    """Download url to dest, resuming a partial `.part` file with a range request. rockyweb rate-limits (HTTP 429, on
    HEAD as well as GET) and drops long transfers, so every failure backs off and resumes where the file stopped."""
    tmp, wait = dest.with_suffix(".part"), 30
    for _ in range(tries):
        try:
            h = requests.head(url, headers=UA, timeout=60)
            if h.status_code == 429:
                time.sleep(int(h.headers.get("Retry-After", wait)))
                wait = min(wait * 2, 600)
                continue
            h.raise_for_status()
            total = int(h.headers["Content-Length"])
            have = tmp.stat().st_size if tmp.exists() else 0
            if have < total:
                with requests.get(url, headers={**UA, "Range": f"bytes={have}-"}, stream=True, timeout=120) as r:
                    if r.status_code == 429:
                        time.sleep(int(r.headers.get("Retry-After", wait)))
                        wait = min(wait * 2, 600)
                        continue
                    r.raise_for_status()
                    if have and r.status_code != 206:   # the server ignored the range: start again
                        have = 0
                    with open(tmp, "ab" if have else "wb") as f:
                        for chunk in r.iter_content(1 << 20):
                            f.write(chunk)
            if tmp.stat().st_size == total:
                tmp.replace(dest)
                return
        except (requests.RequestException, OSError) as e:
            print(f"  retrying {dest.name}: {e}", flush=True)
            time.sleep(20)
    raise SystemExit(f"gave up on {url} after {tries} tries; run again to resume")


def fetch() -> None:
    LIDAR.mkdir(parents=True, exist_ok=True)
    urls = tile_urls()
    TILES.write_text(json.dumps(urls, indent=1))
    for url in sorted({u for v in urls.values() for u in v}):
        dest = LIDAR / url.rsplit("/", 1)[-1]
        if dest.exists():
            print("have", dest.name)
            continue
        download(url, dest)
        print("got", dest.name, f"{dest.stat().st_size / 1e6:.0f} MB", flush=True)
        time.sleep(10)


# ---------------------------------------------------------------------------------------------------------------------
# parts
# ---------------------------------------------------------------------------------------------------------------------

def points(lid: str, foot_ll: shapely.Polygon, margin_m: float = 25.0):
    """Ground and roof points (x, y, z, class) in the tiles' CRS (metres) within margin_m of the footprint's bounds,
    the footprint in that CRS, and the transformer back to lon/lat."""
    import laspy
    urls = json.loads(TILES.read_text())[lid]
    out, foot, back = [], None, None
    for url in urls:
        f = LIDAR / url.rsplit("/", 1)[-1]
        with laspy.open(f) as r:
            crs = r.header.parse_crs()
            horiz, vert = crs.sub_crs_list if crs.is_compound else (crs, crs)
            unit = horiz.axis_info[0].unit_conversion_factor
            z_unit = vert.axis_info[-1].unit_conversion_factor
            if abs(unit - 1.0) > 1e-6:
                raise SystemExit(f"{f.name}: horizontal unit is not metres ({unit})")
            fwd = Transformer.from_crs(4326, horiz, always_xy=True)
            back = Transformer.from_crs(horiz, 4326, always_xy=True)
            foot = shp_transform(fwd.transform, foot_ll)
            x0, y0, x1, y1 = foot.bounds
            x0, y0, x1, y1 = x0 - margin_m, y0 - margin_m, x1 + margin_m, y1 + margin_m
            for ch in r.chunk_iterator(5_000_000):
                x, y = np.asarray(ch.x), np.asarray(ch.y)
                keep = (x >= x0) & (x <= x1) & (y >= y0) & (y <= y1)
                if not keep.any():
                    continue
                k = np.asarray(ch.classification)[keep]
                single = np.asarray(ch.number_of_returns)[keep] == 1
                k = np.where((k == UNCLASSIFIED) & single, BUILDING, k)
                sel = np.isin(k, (GROUND, BUILDING))
                out.append((x[keep][sel], y[keep][sel], np.asarray(ch.z)[keep][sel] * z_unit, k[sel]))
    x, y, z, k = (np.concatenate(v) for v in zip(*out))
    return x, y, z, k, foot, back


def height_grid(x, y, z, k, bounds):
    from scipy import ndimage   # the lidar dependency group
    cell = config.LIDAR_CELL_M
    x0, y0, x1, y1 = bounds
    ni, nj = int((x1 - x0) / cell) + 1, int((y1 - y0) / cell) + 1
    i, j = ((x - x0) // cell).astype(int), ((y - y0) // cell).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < ni) & (j < nj)
    df = pd.DataFrame(dict(i=i[ok], j=j[ok], z=z[ok], k=k[ok]))
    ground = np.full((ni, nj), np.nan)
    g = df[df.k == GROUND].groupby(["i", "j"]).z.median()
    ground[g.index.get_level_values(0), g.index.get_level_values(1)] = g.values
    if np.isnan(ground).all():
        raise SystemExit("no ground points")
    idx = ndimage.distance_transform_edt(np.isnan(ground), return_distances=False, return_indices=True)
    ground = ground[tuple(idx)]
    roof = np.full((ni, nj), np.nan)
    b = df[df.k == BUILDING].groupby(["i", "j"]).z.quantile(0.9)
    roof[b.index.get_level_values(0), b.index.get_level_values(1)] = b.values
    return roof - ground


def regions(H: np.ndarray, ok: np.ndarray) -> tuple[np.ndarray, dict[int, float]]:
    """Label the roof cells of the grid H (where `ok`), so a flat roof, a pitched one, or a dome is one region and a
    wall between two roofs splits them. A cell is interior when every roof cell among its 8 neighbours is within
    LIDAR_STEP_M of it; interior cells that touch (4-neighbours) form the regions, and the cells along walls and ragged
    edges are then given, a ring at a time, to the neighbouring region nearest them in height. (Joining any two
    neighbours within the step instead chains: one pair of noisy cells between a dome and the roof below merges them.)
    A region smaller than LIDAR_MIN_PART_M2 merges into the neighbouring region nearest it in height (or, with no
    neighbour, the largest). Returns the label grid (-1 off the roof) and each region's median height."""
    from scipy import ndimage
    ni, nj = H.shape
    # a 3 x 3 median over the roof cells first: single noisy cells go, steps at walls stay sharp
    H = ndimage.generic_filter(np.where(ok, H, np.nan), np.nanmedian, size=3, mode="constant", cval=np.nan)
    H = np.where(ok, H, np.nan)
    Hp = np.pad(np.where(ok, H, np.nan), 1, constant_values=np.nan)
    worst = np.zeros((ni, nj))
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            if di or dj:
                nb = Hp[1 + di:1 + di + ni, 1 + dj:1 + dj + nj]
                worst = np.fmax(worst, np.where(np.isnan(nb), 0.0, np.abs(nb - H)))
    core = ok & (worst < config.LIDAR_STEP_M)
    grid, _ = ndimage.label(core)              # 4-connectivity; labels 1..n, 0 elsewhere
    grid = grid - 1                            # -1 unlabelled
    four = ((1, 0), (-1, 0), (0, 1), (0, -1))
    while True:
        todo = ok & (grid < 0)
        if not todo.any():
            break
        med = pd.DataFrame({"lab": grid[grid >= 0], "h": H[grid >= 0]}).groupby("lab").h.median()
        gp = np.pad(grid, 1, constant_values=-1)
        best = np.full((ni, nj), np.inf)
        pick = -np.ones((ni, nj), int)
        for di, dj in four:
            nb = gp[1 + di:1 + di + ni, 1 + dj:1 + dj + nj]
            d = np.where(todo & (nb >= 0), np.abs(med.reindex(nb.ravel()).to_numpy().reshape(ni, nj) - H), np.inf)
            take = d < best
            best[take], pick[take] = d[take], nb[take]
        if not (pick >= 0).any():              # cells cut off from every region: each patch is its own region
            extra, _ = ndimage.label(todo)
            grid[todo] = extra[todo] - 1 + (grid.max() + 1)
            break
        grid[pick >= 0] = pick[pick >= 0]
    idx = -np.ones((ni, nj), int)
    idx[ok] = np.arange(int(ok.sum()))
    us, vs = [], []
    for di, dj in ((1, 0), (0, 1)):
        a, b = (slice(0, ni - di), slice(0, nj - dj)), (slice(di, ni), slice(dj, nj))
        both = ok[a] & ok[b]
        us.append(idx[a][both])
        vs.append(idx[b][both])
    u, v = np.concatenate(us), np.concatenate(vs)
    lab = grid[ok]
    h = H[ok]
    min_cells = config.LIDAR_MIN_PART_M2 / config.LIDAR_CELL_M ** 2
    for _ in range(500):
        stats = pd.DataFrame({"lab": lab, "h": h}).groupby("lab").h.agg(["size", "median"])
        if len(stats) == 1:
            break
        e = pd.DataFrame({"a": lab[u], "b": lab[v]})
        e = e[e.a != e.b]
        e = pd.concat([e, e.rename(columns={"a": "b", "b": "a"})]).drop_duplicates()
        # neighbouring regions whose median heights are within the step are one roof (a ridge or a skylight line
        # between them left no interior cells): join the closest pair, the smaller into the larger
        d_all = np.abs(stats.loc[e.a, "median"].values - stats.loc[e.b, "median"].values)
        near = e[(d_all < config.LIDAR_STEP_M) & (stats.loc[e.a, "size"].values <= stats.loc[e.b, "size"].values)]
        if len(near):
            pair = near.assign(d=np.abs(stats.loc[near.a, "median"].values - stats.loc[near.b, "median"].values)).sort_values("d").iloc[0]
            lab = np.where(lab == pair.a, pair.b, lab)
            continue
        small = stats.index[stats["size"] < min_cells]
        if len(small) == 0:
            break
        e = e[e.a.isin(small)]
        sa, sb = stats.loc[e.a, "size"].values, stats.loc[e.b, "size"].values
        e["d"] = np.abs(stats.loc[e.a, "median"].values - stats.loc[e.b, "median"].values)
        # each small region goes to its nearest neighbour in height that is larger than it (so no two swap)
        e = e[(sb > sa) | ((sb == sa) & (e.b.values > e.a.values))]
        target = e.sort_values("d").drop_duplicates("a").set_index("a").b
        largest = int(stats["size"].idxmax())
        remap = {int(a): int(target.get(a, largest)) for a in small if int(a) != largest}
        if not remap:
            break
        lab = pd.Series(lab).map(lambda x: remap.get(int(x), int(x))).to_numpy()
    grid = -np.ones((ni, nj), int)
    grid[ok] = lab
    heights = pd.DataFrame({"lab": lab, "h": h}).groupby("lab").h.median().to_dict()
    return grid, {int(q): float(m) for q, m in heights.items()}


def majority(grid: np.ndarray, ok: np.ndarray, passes: int = 2) -> np.ndarray:
    """Smooth ragged edges between regions: each roof cell takes the label most common among its 3 x 3 neighbourhood
    (keeping its own on a tie), `passes` times. Works on the label grid, so the regions still tile the roof."""
    from scipy import ndimage
    labels = np.unique(grid[ok])
    for _ in range(passes):
        counts = np.stack([ndimage.uniform_filter((grid == q).astype(float), size=3, mode="constant") for q in labels])
        own = np.take_along_axis(counts, np.searchsorted(labels, np.where(ok, grid, labels[0]))[None], 0)[0]
        best = counts.argmax(0)
        change = ok & (counts.max(0) > own + 1e-9)
        grid = grid.copy()
        grid[change] = labels[best[change]]
    return grid


def axis_angle(foot: shapely.Polygon) -> float:
    """The footprint's main direction (radians, in [0, pi/2)): the direction, modulo a right angle, that the most wall
    length runs along, from a histogram of edge directions weighted by length in 1-degree bins."""
    c = np.asarray(foot.exterior.coords)
    d = np.diff(c, axis=0)
    length = np.hypot(d[:, 0], d[:, 1])
    ang = np.degrees(np.arctan2(d[:, 1], d[:, 0])) % 90.0
    hist = np.bincount(np.round(ang).astype(int) % 90, weights=length, minlength=90)
    hist = hist + np.roll(hist, 1) + np.roll(hist, -1)   # smooth over neighbouring degrees
    return float(np.radians(np.argmax(hist)))


def split(lid: str):
    """Split the landmark's footprint into parts by roof height. The grid is laid along the footprint's main direction
    (axis_angle), so walls between parts run square to the building instead of as staircases across the survey's
    grid, which a simplification turns into short faces at stray angles that shade as stripes."""
    foot_ll, _, _ = footprint(lid)
    x, y, z, k, foot_crs, back_crs = points(lid, foot_ll)
    return split_footprint(foot_crs, x, y, z, k, back_crs.transform)


def split_footprint(foot_crs: shapely.Polygon, x, y, z, k, to_out):
    """The core of split(), for any footprint: `foot_crs` and the points (x, y, z, class) in the survey's CRS (metres),
    `to_out(x, y)` the transform from that CRS to the CRS the parts are returned in. Returns ([(part, height, area)],
    roof cover, footprint area), or (None, cover, area) when the roof cells cover too little of the footprint."""
    theta = axis_angle(foot_crs)
    ox, oy = foot_crs.centroid.x, foot_crs.centroid.y
    cos, sin = np.cos(theta), np.sin(theta)
    x, y = (x - ox) * cos + (y - oy) * sin, -(x - ox) * sin + (y - oy) * cos   # into the building's frame
    foot = shapely.affinity.rotate(shapely.affinity.translate(foot_crs, -ox, -oy), -theta, origin=(0, 0), use_radians=True)

    def back(px, py, pz=None):   # from the building's frame to the output CRS
        qx, qy = np.asarray(px) * cos - np.asarray(py) * sin + ox, np.asarray(px) * sin + np.asarray(py) * cos + oy
        return to_out(qx, qy)

    cell = config.LIDAR_CELL_M
    bounds = foot.bounds
    H = height_grid(x, y, z, k, bounds)
    ii, jj = np.meshgrid(np.arange(H.shape[0]), np.arange(H.shape[1]), indexing="ij")
    cx, cy = bounds[0] + (ii + 0.5) * cell, bounds[1] + (jj + 0.5) * cell
    inside = shapely.contains_xy(foot, cx, cy)
    ok = inside & np.isfinite(H) & (H > config.LIDAR_MIN_HEIGHT_M)
    cover = ok.sum() * cell ** 2 / foot.area
    if cover < config.LIDAR_MIN_COVER:
        return None, cover, foot.area
    grid, heights = regions(H, ok)
    grid = majority(grid, ok)
    heights = {int(q): float(np.median(H[grid == q])) for q in np.unique(grid[ok])}   # of the measured cells
    # trace each region's cells into an outline (rasterio's vectorizer: exact shared edges, so the regions tile)
    from affine import Affine
    from rasterio.features import shapes
    pieces: dict[int, list] = {}
    tf = Affine(cell, 0.0, bounds[0], 0.0, cell, bounds[1])   # rows are grid j (north), columns grid i (east)
    for geom, q in shapes(grid.T.astype('int32'), mask=(grid.T >= 0), transform=tf):
        pieces.setdefault(int(q), []).append(shape(geom))
    polys = {}
    for q, ps in pieces.items():
        p = shapely.union_all(ps).intersection(foot)
        if not p.is_empty:
            polys[q] = p
    # footprint the roof cells leave (edges, courtyards, a smoothed corner) goes to the region it borders most
    rest = foot.difference(shapely.union_all(list(polys.values())))
    for piece in getattr(rest, "geoms", [rest]):
        if piece.is_empty or piece.area < 1e-6:
            continue
        q = max(polys, key=lambda r: polys[r].buffer(cell).intersection(piece).area)
        polys[q] = shapely.union_all([polys[q], piece])
    # the boundaries between parts keep one-cell steps where the roof's edge is ragged; simplify them together (a
    # coverage: neighbours keep one shared edge, no gaps or overlaps) and leave the outer boundary, which is the City's
    # footprint, as it is
    items = [(q, g) for q, p in polys.items() for g in getattr(p, "geoms", [p]) if g.geom_type == "Polygon"]
    simple = shapely.coverage_simplify(np.array([g for _, g in items], dtype=object), tolerance=config.LIDAR_SIMPLIFY_M,
                                       simplify_boundary=False)
    pieces = merge_small([(q, p) for (q, _), g in zip(items, simple) for p in snapped(g)], heights)
    out = [(shp_transform(back, c), round(heights[q], 1), c.area) for q, p in pieces for c in without_holes(p)]
    return out, cover, foot.area


def snapped(g) -> list[shapely.Polygon]:
    """Snap to a SNAP_M grid. A narrow neck can have vertices a fraction of a millimetre apart, which cross once the part
    is turned to lon/lat; snapped, they either meet (the neck splits, leaving a crumb merge_small takes in) or stand
    SNAP_M apart. Shared vertices snap alike, so neighbours keep their shared edges."""
    g = shapely.set_precision(g, SNAP_M)
    return [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and not p.is_empty]


def merge_small(pieces: list[tuple[int, shapely.Polygon]], heights: dict[int, float]) -> list[tuple[int, shapely.Polygon]]:
    """Simplifying can leave slivers, and a gutter or skylight well makes a long sunken strip that reads as a tear in
    the roof. A piece under LIDAR_MIN_PART_M2, or one nowhere as wide as LIDAR_MIN_WIDTH_M that sits lower than the
    piece it shares the most edge with, joins that piece (and takes its region, so its height). A narrow piece standing
    higher (a lantern, a belfry, the tiers of a dome) is massing and stays. Pieces are (region, polygon)."""
    pieces = list(pieces)

    def longest_neighbour(n):
        return max((pieces[m][1].boundary.intersection(pieces[n][1].boundary).length, m)
                   for m in range(len(pieces)) if m != n)

    def too_small(n):
        q, p = pieces[n]
        if p.area < config.LIDAR_MIN_PART_M2:
            return True
        if not p.buffer(-config.LIDAR_MIN_WIDTH_M / 2).is_empty:
            return False
        best_len, m = longest_neighbour(n)
        return best_len > 0 and heights[q] < heights[pieces[m][0]]

    for _ in range(10 * len(pieces)):   # each pass removes a piece unless a snap splits a neck again; never loop forever
        small = [n for n in range(len(pieces)) if len(pieces) > 1 and too_small(n)]
        if not small:
            break
        n = min(small, key=lambda m: pieces[m][1].area)
        best_len, m = longest_neighbour(n)
        if best_len <= 0:   # touches nothing: drop it (it lies inside the footprint's outer boundary, so not possible
            pieces.pop(n)   # for a coverage of the footprint, but guard anyway)
            continue
        q = pieces[m][0]
        merged = snapped(shapely.union_all([pieces[m][1], pieces[n][1]]))
        pieces = [pc for k, pc in enumerate(pieces) if k not in (m, n)] + [(q, p) for p in merged]
    return pieces


def without_holes(p: shapely.Polygon) -> list[shapely.Polygon]:
    """The scene draws each part from its outer ring only (no holes), so a part that surrounds another (a roof around a
    dome) is cut through each hole along the building's axis (this runs in the building's frame) into pieces without
    holes. The pieces have the same height, so the cut walls stand inside the mass and are not seen."""
    from shapely.ops import split as cut
    todo, done = [p], []
    while todo:
        g = todo.pop()
        if not g.interiors:
            done.append(g)
            continue
        hc = g.interiors[0].centroid
        x0, y0, x1, y1 = g.bounds
        options = []   # cut across the building or along it, whichever leaves no thin crumb
        for line in (shapely.LineString([(hc.x, y0 - 1), (hc.x, y1 + 1)]), shapely.LineString([(x0 - 1, hc.y), (x1 + 1, hc.y)])):
            ps = [q for q in cut(g, line).geoms if q.geom_type == "Polygon"]
            if len(ps) >= 2:
                options.append((min(q.area for q in ps), ps))
        pieces = max(options, key=lambda o: o[0])[1] if options else []
        if len(pieces) < 2:   # cannot happen for a line through a hole, but never loop forever
            done.append(shapely.Polygon(g.exterior))
            continue
        todo.extend(pieces)
    return done


def write_parts(lid: str, parts) -> None:
    foot, props, g = footprint(lid)
    g["lidar_footprint"] = mapping(foot)
    keep =[f for f in g["features"] if not (f["properties"]["part"] == "building" or f["properties"]["part"].startswith("lidar level"))]
    # rounding to 7 decimals (about 1 cm) can fold a very short edge across another: repair, keeping each piece
    rounded = []
    for geom, h, area in parts:
        r = shapely.Polygon([(round(c[0], 7), round(c[1], 7)) for c in geom.exterior.coords])
        if not r.is_valid:
            fixed = shapely.make_valid(r)
            pieces = [q for q in getattr(fixed, "geoms", [fixed])   # a fold leaves a crumb under half a square metre
                      if q.geom_type == "Polygon" and q.is_valid and q.area / r.area * area >= 0.5]
            rounded += [(q, h, area * q.area / r.area) for q in pieces]
        else:
            rounded.append((r, h, area))
    parts = rounded
    new = []
    for n, (geom, h, _area) in enumerate(sorted(parts, key=lambda p: -p[2]), start=1):
        pr = dict(props)
        pr["part"] = f"lidar level {n}"
        pr["height_m"] = h
        pr["height_source"] = (f"USGS 3DEP LiDAR {PROJECT} (2024): median of the part's roof cells above the ground "
                               f"({config.LIDAR_CELL_M} m cells, 90th percentile of roof points less the ground)")
        pr["footprint_method"] = ("the landmark's footprint split where its roof height steps by more than "
                                  f"{config.LIDAR_STEP_M} m in USGS 3DEP LiDAR {PROJECT} (2024); tools/make_landmark_massing.py")
        pr["position_error_m"] = max(float(props.get("position_error_m", 1)), config.LIDAR_CELL_M)
        if not any(s.get("url") == SURVEY["url"] for s in pr.get("sources", [])):
            pr["sources"] = list(pr.get("sources", [])) + [SURVEY]
        coords = [[round(c[0], 7), round(c[1], 7)] for c in geom.exterior.coords]
        new.append({"type": "Feature", "properties": pr, "geometry": {"type": "Polygon", "coordinates": [coords]}})
    g["features"] = new + keep
    raw = landmark_file(lid).read_text(encoding="utf-8")
    indent = 1 if '\n "' in raw else 2
    landmark_file(lid).write_text(json.dumps(g, indent=indent, ensure_ascii=False) + "\n", encoding="utf-8")


def run_parts(dry: bool, only: list[str] | None = None) -> None:
    lines = ["# Landmark massing from LiDAR", "",
             f"Generated by `tools/make_landmark_massing.py parts`. USGS 3DEP {PROJECT} (2024); cells "
             f"{config.LIDAR_CELL_M} m, levels split at steps over {config.LIDAR_STEP_M} m, parts of at least "
             f"{config.LIDAR_MIN_PART_M2} m² and somewhere {config.LIDAR_MIN_WIDTH_M} m wide.", "",
             "| landmark | footprint m² | roof cover | parts | heights (m, largest part first) | areas (m²) |", "|---|---|---|---|---|---|"]
    for lid in (only or config.LIDAR_MASSING_LANDMARKS):
        if lid in config.LIDAR_OWN_TOOL:
            lines.append(f"| {lid} | | | made by `{config.LIDAR_OWN_TOOL[lid]}` | | |")
            print(f"{lid}: left to {config.LIDAR_OWN_TOOL[lid]}")
            continue
        parts, cover, area = split(lid)
        if parts is None:
            lines.append(f"| {lid} | {area:,.0f} | {cover:.0%} | left whole (cover under {config.LIDAR_MIN_COVER:.0%}) | | |")
            print(f"{lid}: left whole, roof cells cover {cover:.0%}")
            continue
        ps = sorted(parts, key=lambda p: -p[2])
        lines.append(f"| {lid} | {area:,.0f} | {cover:.0%} | {len(ps)} | {', '.join(f'{p[1]:.1f}' for p in ps)} | "
                     f"{', '.join(f'{p[2]:,.0f}' for p in ps)} |")
        print(f"{lid}: {len(ps)} parts, heights {[p[1] for p in ps]}", flush=True)
        if not dry:
            write_parts(lid, parts)
    (REPO / "reports" / "landmark_massing.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["fetch", "parts"])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--only", help="comma-separated landmark ids (default: LIDAR_MASSING_LANDMARKS)")
    a = ap.parse_args()
    if a.step == "fetch":
        fetch()
    else:
        run_parts(a.dry_run, a.only.split(",") if a.only else None)


if __name__ == "__main__":
    main()
