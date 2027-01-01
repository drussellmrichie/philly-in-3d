"""Street bridges' decks from the City of Philadelphia's LiDAR survey of April 2025 (its bridge-deck class, 17), for the
terrain's profiles (docs/terrain.md, "A bridge's deck"; pipeline/terrain.py `profiles`).

    uv run --group lidar python tools/make_street_decks.py fetch   # the survey's tiles over the street bridges (resumable)
    uv run --group lidar python tools/make_street_decks.py fetch --near -75.206,40.012   # only the spans near given points
    uv run --group lidar python tools/make_street_decks.py fetch --footbridges --near=-75.1851,39.9477   # footbridges' instead
    uv run --group lidar python tools/make_street_decks.py fetch --ramps --near=-75.1823,39.9521   # expressways and ramps near a point
    uv run --group lidar python tools/make_street_decks.py decks   # data/raw/terrain_3dep/street_decks.npz

The 3DEP bare earth leaves bridge decks out, so the profiles draw a street bridge as a straight line between the ground
at its ends, which misses a deck that rises or stands higher than its banks. `fetch` takes the corridors of the street
bridges: the runs of city-street samples that the terrain_profiles layer draws over the ground (`pipeline terrain`
first; OpenStreetMap's street bridges and the street dip rule's), each DECK_MARGIN_M either side. It finds the survey's tiles that reach them and keeps
each tile's deck points in the corridors as LAZ in data/raw/lidar_city2025_decks; the tile itself is deleted. `decks`
grids the deck points of that folder and of the landmark bridges' (data/raw/lidar_city2025_bridges) into DECK_CELL_M
cells, each the median of its points within DECK_TOP_M of its highest, which is the deck's top: a lower deck under it
and a stray low point are left out. It writes the cells in scene metres with NAVD88 heights, and the boxes of the tiles
read, so the profiles can tell a bridge with no deck points from one outside the survey's fetched tiles.

`fetch --footbridges` takes instead the corridors of the footbridges layer (`pipeline footbridges` first), FOOT_MARGIN_M
either side, into data/raw/lidar_city2025_footbridges, so a tile already read for the street bridges is read again for
the walks' own corridors. `fetch --ramps --near` takes the expressways and ramps within NEAR_M of the points given,
raised in the scene or not, into data/raw/lidar_city2025_ramps. `decks` writes
those to ramp_decks.npz, which the terrain step reads only along the river bridges (docs/terrain.md). Both commands follow
PIPELINE_TERRAIN_DIR as the terrain step does.
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
from pipeline.paths import RAW, SCENE  # noqa: E402
import make_landmark_massing as lm  # noqa: E402
import make_tower_massing as tm  # noqa: E402

LIDAR = RAW / "lidar_city2025_decks"
BRIDGES = RAW / "lidar_city2025_bridges"
FOOT = RAW / "lidar_city2025_footbridges"
RAMPS = RAW / "lidar_city2025_ramps"
from pipeline.terrain import OUT as TERRAIN_OUT  # noqa: E402
OUT = TERRAIN_OUT / "street_decks.npz"
RAMP_OUT = TERRAIN_OUT / "ramp_decks.npz"   # read only along the river bridges (docs/terrain.md)
DECK = 17                  # ASPRS bridge deck
DECK_MARGIN_M = 15.0       # a corridor reaches this far either side of a street bridge's line
FOOT_MARGIN_M = 6.0        # and this far either side of a footbridge's
DECK_CELL_M = 2.0          # the deck's cells
DECK_TOP_M = 1.0           # a cell's deck is the median of its points within this of its highest
NEAR_M = 150.0             # fetch --near: the spans this close to a given point
MIN_FREE_GB = 15.0         # fetch stops before a tile when the disk holding data/raw has less free than this
CELL_FT = 25.0             # coarse cells for picking a corridor's points out of a tile


def corridors(near: list[tuple[float, float]] | None = None):
    """The street bridges' lines (state plane feet), buffered DECK_MARGIN_M: one geometry. With `near` (lon, lat
    points), only the spans within NEAR_M of one of them."""
    import shapely
    from pyproj import Transformer
    from pipeline import terrain as T
    from pipeline.binio import read_layer, scene_to_lonlat
    tf = Transformer.from_crs(4326, 2272, always_xy=True)
    lines = []
    _, a = read_layer(SCENE, "terrain_profiles")
    _, ra = read_layer(SCENE, "roads")
    m = json.loads((RAW / "terrain_3dep" / "ground5.json").read_text())
    today = np.load(RAW / "terrain_3dep" / "terrain_dated.npz")["today"]
    si, pos = a["startIndices"], a["positions"].reshape(-1, 2).astype(np.float64)
    for k in range(len(si) - 1):
        if a["which"][k] != 0 or not 2 <= ra["cls"][a["src"][k]] <= 5:
            continue
        p = pos[si[k]:si[k + 1]]
        up = a["tgz"][si[k]:si[k + 1]] - T.ground_bilinear(today, m, p[:, 0], p[:, 1]) > 0.5
        if not up.any():
            continue
        lo, la = scene_to_lonlat(p[:, 0], p[:, 1])
        x, y = tf.transform(lo, la)
        idx = np.nonzero(up)[0]
        for part in np.split(idx, np.nonzero(np.diff(idx) > 1)[0] + 1):
            v0, v1 = max(part[0] - 1, 0), min(part[-1] + 1, len(p) - 1)
            lines.append(shapely.LineString(np.c_[x[v0:v1 + 1], y[v0:v1 + 1]]))
    if near:
        pts = [shapely.Point(*tf.transform(lo, la)) for lo, la in near]
        lines = [g for g in lines if min(g.distance(q) for q in pts) <= NEAR_M / tm.FT]
    return shapely.union_all(lines).buffer(DECK_MARGIN_M / tm.FT)


def foot_corridors(near: list[tuple[float, float]] | None = None):
    """The footbridges' lines (state plane feet), buffered FOOT_MARGIN_M: one geometry. With `near`, only those within
    NEAR_M of one of the points."""
    import shapely
    from pyproj import Transformer
    from pipeline.binio import read_layer, scene_to_lonlat
    tf = Transformer.from_crs(4326, 2272, always_xy=True)
    _, a = read_layer(SCENE, "footbridges")
    si, pos = a["startIndices"], a["positions"].reshape(-1, 2).astype(np.float64)
    lines = []
    for k in range(len(si) - 1):
        lo, la = scene_to_lonlat(pos[si[k]:si[k + 1], 0], pos[si[k]:si[k + 1], 1])
        lines.append(shapely.LineString(np.c_[tf.transform(lo, la)]))
    if near:
        pts = [shapely.Point(*tf.transform(lo, la)) for lo, la in near]
        lines = [g for g in lines if min(g.distance(q) for q in pts) <= NEAR_M / tm.FT]
    return shapely.union_all(lines).buffer(FOOT_MARGIN_M / tm.FT)


def ramp_corridors(near: list[tuple[float, float]]):
    """The expressways and ramps (road classes 1 and 6) within NEAR_M of one of the points, buffered DECK_MARGIN_M: one
    geometry. Every stretch there, not only the raised ones, so that the survey also shows where no deck stands."""
    import shapely
    from pyproj import Transformer
    from pipeline.binio import read_layer, scene_to_lonlat
    tf = Transformer.from_crs(4326, 2272, always_xy=True)
    _, a = read_layer(SCENE, "roads")
    si, pos = a["startIndices"], a["positions"].reshape(-1, 2).astype(np.float64)
    lo, la = scene_to_lonlat(pos[:, 0], pos[:, 1])
    x, y = tf.transform(lo, la)
    reach = shapely.union_all([shapely.Point(*tf.transform(*q)).buffer(NEAR_M / tm.FT) for q in near])
    lines = [shapely.LineString(np.c_[x[si[k]:si[k + 1]], y[si[k]:si[k + 1]]])
             for k in range(len(si) - 1) if a["cls"][k] in (1, 6)]
    return shapely.intersection(shapely.union_all(lines).buffer(DECK_MARGIN_M / tm.FT), reach)


def cells_in(geom) -> np.ndarray:
    """The CELL_FT cells that a corridor reaches, found piece by piece (the corridors are small and far apart)."""
    import shapely
    out = []
    for part in shapely.get_parts(geom):
        x0, y0, x1, y1 = part.bounds
        i = np.arange(int(x0 // CELL_FT), int(x1 // CELL_FT) + 1)
        j = np.arange(int(y0 // CELL_FT), int(y1 // CELL_FT) + 1)
        I, J = np.meshgrid(i, j, indexing="ij")
        boxes = shapely.box(I.ravel() * CELL_FT, J.ravel() * CELL_FT, (I.ravel() + 1) * CELL_FT, (J.ravel() + 1) * CELL_FT)
        shapely.prepare(part)
        hit = shapely.intersects(boxes, part)
        out.append(I.ravel()[hit].astype(np.int64) * 1_000_000 + J.ravel()[hit])
    return np.unique(np.concatenate(out))


def cell_ids(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    return (x // CELL_FT).astype(np.int64) * 1_000_000 + (y // CELL_FT).astype(np.int64)


def thin(src: Path, dest: Path, want: np.ndarray) -> int:
    """The deck points of `src` in the cells `want`, written to `dest` (LAZ). A short file is read as far as its whole
    points go (tools/make_tower_massing.py `thin`)."""
    import copy
    import laspy
    n = 0
    tmp = dest.with_suffix(".tmp.laz")
    with laspy.open(src) as r:
        h = r.header
        held = (src.stat().st_size - h.offset_to_point_data) // h.point_format.size
        avail = min(h.point_count, held)
        with laspy.open(tmp, mode="w", header=copy.deepcopy(h), do_compress=True) as w:
            read = 0
            while read < avail:
                ch = r.read_points(min(5_000_000, avail - read))
                read += len(ch)
                keep = (np.asarray(ch.classification) == DECK) & np.isin(cell_ids(np.asarray(ch.x), np.asarray(ch.y)), want)
                if keep.any():
                    w.write_points(ch[keep])
                    n += int(keep.sum())
    tmp.replace(dest)
    return n


def download_capped(url: str, dest: Path, mb_per_s: float, tries: int = 40) -> None:
    """Download url to dest at no more than mb_per_s, resuming a partial `.part` file with a range request after a
    failure (as make_landmark_massing.download, which has no cap)."""
    import requests
    tmp, wait = dest.with_suffix(".part"), 30
    for _ in range(tries):
        try:
            have = tmp.stat().st_size if tmp.exists() else 0
            with requests.get(url, headers={**lm.UA, "Range": f"bytes={have}-"}, stream=True, timeout=120) as r:
                if r.status_code == 429:
                    time.sleep(int(r.headers.get("Retry-After", wait)))
                    wait = min(wait * 2, 600)
                    continue
                if r.status_code == 416:   # nothing left to fetch
                    tmp.replace(dest)
                    return
                r.raise_for_status()
                if have and r.status_code != 206:
                    have = 0
                t0, got = time.time(), 0
                with open(tmp, "ab" if have else "wb") as f:
                    for chunk in r.iter_content(1 << 20):
                        f.write(chunk)
                        got += len(chunk)
                        ahead = got / (mb_per_s * 1e6) - (time.time() - t0)
                        if ahead > 0:
                            time.sleep(ahead)
            tmp.replace(dest)
            return
        except (requests.RequestException, OSError) as e:
            print(f"  {dest.name}: {e}; retrying in {wait} s", flush=True)
            time.sleep(wait)
            wait = min(wait * 2, 600)
    raise SystemExit(f"{url}: gave up after {tries} tries")


def free_gb() -> float:
    import shutil
    return shutil.disk_usage(RAW).free / 1e9


def run_fetch(workers: int, dry: bool, near: list[tuple[float, float]] | None = None, mb_per_s: float = 0.0,
              foot: bool = False, ramps: bool = False, min_free: float = MIN_FREE_GB,
              max_gb: float = 0.0) -> None:
    import shapely
    dest = RAMPS if ramps else FOOT if foot else LIDAR
    cor = ramp_corridors(near) if ramps else foot_corridors(near) if foot else corridors(near)
    want = cells_in(cor)
    tiles = [(n, s) for n, s in tm.survey_tiles() if shapely.intersects(shapely.box(*tm.tile_box(n)), cor)]
    if max_gb:   # the tiles with the least corridor go first
        area = {n: shapely.intersection(shapely.box(*tm.tile_box(n)), cor).area for n, _ in tiles}
        tiles.sort(key=lambda t: area[t[0]])
        while sum(s for _, s in tiles) > max_gb * 1e9:
            print(f"  left out to stay within {max_gb:g} GB: {tiles.pop(0)[0]}")
    todo = [(n, s) for n, s in tiles if not (dest / n).with_suffix(".laz").exists()]
    print(f"{len(tiles)} tiles reach the corridors; {len(tiles) - len(todo)} here, {len(todo)} to fetch "
          f"({sum(s for _, s in todo) / 1e9:.1f} GB as LAS)", flush=True)
    if dry:
        return
    dest.mkdir(parents=True, exist_ok=True)
    t0, done, lock, stop = time.time(), [0], threading.Lock(), threading.Event()

    def one(item: tuple[str, int]) -> None:
        name, size = item
        if stop.is_set():
            return
        if free_gb() - size / 1e9 < min_free:
            stop.set()
            print(f"  stopping: {free_gb():.1f} GB free, under {min_free:g} GB with {name} ({size / 1e9:.1f} GB); "
                  "run fetch again to resume", flush=True)
            return
        las = dest / name
        if not (las.exists() and las.stat().st_size == size):
            if mb_per_s > 0:
                download_capped(tm.SOURCE + name, las, mb_per_s)
            else:
                lm.download(tm.SOURCE + name, las)
        n = thin(las, las.with_suffix(".laz"), want)
        las.unlink()
        with lock:
            done[0] += 1
            print(f"  {done[0]}/{len(todo)} {name}: {size / 1e6:.0f} MB, kept {n:,} deck points "
                  f"({(time.time() - t0) / 60:.0f} min; {free_gb():.0f} GB free)", flush=True)

    with ThreadPoolExecutor(workers) as ex:
        for f in [ex.submit(one, it) for it in todo]:
            f.result()


def run_decks() -> None:
    """street_decks.npz from the street and foot bridges' tiles, and ramp_decks.npz with the cells of the expressways'
    and ramps' tiles that the first lacks. They are apart so that no street under an expressway reads its deck."""
    streets = deck_cells((LIDAR, BRIDGES, FOOT), OUT)
    if any(RAMPS.glob("*.laz")):
        deck_cells((RAMPS,), RAMP_OUT, streets)


def deck_cells(dirs: tuple[Path, ...], dest: Path, known: np.ndarray | None = None) -> np.ndarray:
    import laspy
    from pyproj import Transformer
    from pipeline.binio import lonlat_to_scene
    tf = Transformer.from_crs(2272, 4326, always_xy=True)
    xs, ys, zs, boxes, names = [], [], [], [], set()
    for d in dirs:
        for f in sorted(d.glob("*.laz")) if d.exists() else []:
            if f.name.endswith(".tmp.laz"):
                continue
            # a tile in both folders holds different corridors' points: both are read (a point in both counts twice,
            # which leaves a cell's median as it is)
            names.add(f.stem)
            r = laspy.read(f)
            k = np.asarray(r.classification) == DECK
            xs.append(np.asarray(r.x)[k]); ys.append(np.asarray(r.y)[k]); zs.append(np.asarray(r.z)[k] * tm.FT)
            x0, y0, x1, y1 = tm.tile_box(f.stem)
            lo, la = tf.transform([x0, x1, x1, x0], [y0, y0, y1, y1])
            bx, by = lonlat_to_scene(np.asarray(lo), np.asarray(la))
            boxes.append([bx.min(), by.min(), bx.max(), by.max()])
    x, y, z = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)
    lo, la = tf.transform(x, y)
    sx, sy = lonlat_to_scene(np.asarray(lo), np.asarray(la))
    c = DECK_CELL_M
    ix, iy = np.floor(sx / c).astype(np.int64), np.floor(sy / c).astype(np.int64)
    key = (ix + 5_000_000) * 10_000_000 + (iy + 5_000_000)   # scene metres run negative: keep the keys positive
    o = np.lexsort((-z, key))
    key, z = key[o], z[o]
    first = np.r_[0, np.nonzero(np.diff(key))[0] + 1]
    top = np.repeat(z[first], np.diff(np.r_[first, len(z)]))
    keep = z >= top - DECK_TOP_M
    k2, z2 = key[keep], z[keep]
    f2 = np.r_[0, np.nonzero(np.diff(k2))[0] + 1]
    med = np.array([np.median(z2[a:b]) for a, b in zip(f2, np.r_[f2[1:], len(z2)])], np.float32)
    kk = k2[f2]
    cx = ((kk // 10_000_000) - 5_000_000 + 0.5) * c
    cy = ((kk % 10_000_000) - 5_000_000 + 0.5) * c
    if known is not None:
        new = ~np.isin(kk, known)
        kk, cx, cy, med = kk[new], cx[new], cy[new], med[new]
    dest.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(dest, x=cx.astype(np.float32), y=cy.astype(np.float32), z=med, cell_m=c,
                        tiles=np.array(boxes, np.float64), names=np.array(sorted(names)))
    print(f"{len(x):,} deck points in {len(names)} tiles -> {len(med):,} cells of {c:g} m: {dest}")
    return kk


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--workers", type=int, default=1)
    f.add_argument("--mbps", type=float, default=0.0, help="cap each download at this many MB/s (0: no cap)")
    f.add_argument("--dry", action="store_true", help="count the tiles only")
    f.add_argument("--near", action="append", default=None, help="only the spans near this lon,lat point (repeat it; a sample)")
    f.add_argument("--footbridges", action="store_true", help="the footbridges' corridors (data/raw/lidar_city2025_footbridges)")
    f.add_argument("--ramps", action="store_true", help="the expressways and ramps near --near (data/raw/lidar_city2025_ramps)")
    f.add_argument("--min-free", type=float, default=MIN_FREE_GB, help="stop before a tile that would leave fewer GB free")
    f.add_argument("--max-gb", type=float, default=0.0, help="leave out the tiles with the least corridor past this many GB (0: none)")
    sub.add_parser("decks")
    a = ap.parse_args()
    if a.cmd == "fetch":
        near = [tuple(map(float, q.split(","))) for q in a.near] if a.near else None
        if a.ramps and not near:
            ap.error("--ramps needs --near")
        run_fetch(a.workers, a.dry, near, a.mbps, a.footbridges, a.ramps, a.min_free, a.max_gb)
    else:
        run_decks()


if __name__ == "__main__":
    main()
