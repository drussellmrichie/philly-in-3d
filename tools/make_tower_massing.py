"""Split the footprints of tall extant buildings into parts by their measured roof heights (DESIGN.md 6.5), from the
City of Philadelphia's LiDAR survey of April 2025 (classified LAS on PASDA; the City's metadata lists no access or use
constraints), by the method of tools/make_landmark_massing.py: setbacks, podiums, and penthouses become parts of their
own height.

    uv run --group lidar python tools/make_tower_massing.py fetch        # download and thin the tiles (about an hour; resumable; --limit n, --workers n)
    uv run --group lidar python tools/make_tower_massing.py tiles        # how many tall buildings the tiles here cover
    uv run --group lidar python tools/make_tower_massing.py parts        # write data/scene/tower_parts.parquet

`fetch` lists the survey's tiles (2,640 ft squares in Pennsylvania South state plane feet) and takes those that reach
a building of config.TOWER_MASSING_MIN_M or more, with a margin. The tiles are uncompressed LAS (77 GB over the tall
buildings), so each one is downloaded, cut down to its ground and building points near the tall buildings, written to
data/raw/lidar_city2025 as compressed LAZ, and deleted before the next. `parts` reads those files once and splits each
building the fetched tiles cover; the rest stay whole. `pipeline export` then draws a split building as its parts (same
dates, kind, and classes). tower_parts.parquet is a build product (not committed).

A building is left whole where its roof cells cover too little of its footprint, or where it splits into one part of
about the City's height, or where the tallest part and the City's height for the footprint differ by more than
config.TOWER_MASSING_MAX_MISMATCH. The report lists every building left out for that last reason with both heights. The
ones checked against photos and sources are in config.TOWER_MASSING_SURVEY_WINS, and are drawn at the survey's heights:
the City's is one number for the outline, which can be a low roof's, a neighbour's, or an earlier building's.
"""
from __future__ import annotations

import argparse
import copy
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import shapely.affinity

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
from pipeline import config  # noqa: E402
from pipeline.paths import RAW, SCENE  # noqa: E402
import make_landmark_massing as lm  # noqa: E402

SOURCE = "https://www.pasda.psu.edu/download/phillyLiDAR/2025/LAS/"
SURVEY = "City of Philadelphia LiDAR, April 2025 (PASDA)"
LIDAR = RAW / "lidar_city2025"
SHORT = LIDAR / "short_tiles.json"   # tiles whose file holds fewer points than its header says
SHORT_LOCK = threading.Lock()
OUT = SCENE / "tower_parts.parquet"
REPORT = ROOT / "reports" / "tower_massing.md"
FT = 0.3048006096012192   # metres per US survey foot: the survey and the footprints are in state plane feet
TILE_FT = 2640.0          # the survey's tile edge; a tile's name is its south-west corner (x in hundreds of feet, y in feet)
TILE_X0 = 2_684_880.0     # one tile's true west edge (26848E...), read from its points; the others are 2,640 ft steps away
MARGIN_M = 25.0           # points this far round a footprint's bounds are kept (ground beside the building)
CELL_M = 50.0             # coarse grid for picking the points near any tall building out of a tile
KEEP = (lm.GROUND, lm.BUILDING)


def tall_buildings() -> gpd.GeoDataFrame:
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "bin", "height_m", "kind", "building_name", "geometry"])
    b = b[b["height_m"] >= config.TOWER_MASSING_MIN_M].copy()
    b["geometry"] = b.geometry.buffer(0)
    b = b[b.geometry.geom_type == "Polygon"]
    unit = b.crs.axis_info[0].unit_conversion_factor
    if abs(unit - FT) > 1e-9:
        raise SystemExit(f"buildings are not in US survey feet ({b.crs.name}); the survey's tiles are")
    return b


def tile_box(name: str) -> tuple[float, float, float, float]:
    m = re.match(r"(\d{5})E(\d{6})N", name)
    x100, y0 = int(m.group(1)) * 100.0, float(m.group(2))
    x0 = x100 + (TILE_X0 - x100) % TILE_FT   # the name gives x rounded down to 100 ft; the grid fixes the rest
    return x0, y0, x0 + TILE_FT, y0 + TILE_FT


def survey_tiles() -> list[tuple[str, int]]:
    """The survey's tiles as (name, bytes), from the server's directory listing."""
    import requests
    r = requests.get(SOURCE, headers=lm.UA, timeout=60)
    r.raise_for_status()
    return [(n, int(s)) for s, n in re.findall(r"(\d+) <A HREF=\"[^\"]*/(\d{5}E\d{6}N\.las)\"", r.text, re.I)]


def building_bounds(b: gpd.GeoDataFrame) -> np.ndarray:
    m = MARGIN_M / FT
    return b.geometry.bounds.to_numpy() + np.array([-m, -m, m, m])


def cell_ids(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    c = CELL_M / FT
    return (x // c).astype(np.int64) * 1_000_000 + (y // c).astype(np.int64)


def cells_of(bounds: np.ndarray) -> dict[int, list[int]]:
    """The coarse cells each building's bounds (with the margin) touch, so a tile's points can be thinned in one pass."""
    c = CELL_M / FT
    cells: dict[int, list[int]] = {}
    for n, (x0, y0, x1, y1) in enumerate(bounds):
        for i in range(int(x0 // c), int(x1 // c) + 1):
            for j in range(int(y0 // c), int(y1 // c) + 1):
                cells.setdefault(i * 1_000_000 + j, []).append(n)
    return cells


def classes(ch) -> np.ndarray:
    """Point classes, with single-return unclassified points counted as building (a flat roof the classifier left)."""
    k = np.asarray(ch.classification)
    single = np.asarray(ch.number_of_returns) == 1
    return np.where((k == lm.UNCLASSIFIED) & single, lm.BUILDING, k)


def thin(src: Path, dest: Path, want: np.ndarray) -> int:
    """Write the ground and building points of `src` that fall in the cells `want` to `dest` (LAZ). Returns the count.

    A few of the survey's files hold fewer points than their header says (the file on the server is short); those are
    read as far as their whole points go and listed in SHORT, for the report."""
    import laspy
    n = 0
    tmp = dest.with_suffix(".tmp.laz")
    with laspy.open(src) as r:
        h = r.header
        held = (src.stat().st_size - h.offset_to_point_data) // h.point_format.size
        avail = min(h.point_count, held)
        if avail < h.point_count:
            with SHORT_LOCK:
                short = json.loads(SHORT.read_text()) if SHORT.exists() else {}
                short[src.stem] = [int(avail), int(h.point_count)]
                SHORT.write_text(json.dumps(short, indent=1, sort_keys=True))
        with laspy.open(tmp, mode="w", header=copy.deepcopy(h), do_compress=True) as w:
            read = 0
            while read < avail:
                ch = r.read_points(min(5_000_000, avail - read))
                read += len(ch)
                keep = np.isin(cell_ids(np.asarray(ch.x), np.asarray(ch.y)), want) & np.isin(classes(ch), KEEP)
                if keep.any():
                    w.write_points(ch[keep])
                    n += int(keep.sum())
    tmp.replace(dest)
    return n


def run_fetch(limit: int | None, workers: int) -> None:
    LIDAR.mkdir(parents=True, exist_ok=True)
    bounds = building_bounds(tall_buildings())
    want = np.array(sorted(cells_of(bounds)), dtype=np.int64)
    tiles = []
    for name, size in survey_tiles():
        x0, y0, x1, y1 = tile_box(name)
        if ((bounds[:, 0] < x1) & (bounds[:, 2] > x0) & (bounds[:, 1] < y1) & (bounds[:, 3] > y0)).any():
            tiles.append((name, size))
    todo = [(n, s) for n, s in tiles if not (LIDAR / n).with_suffix(".laz").exists()]
    print(f"{len(tiles)} tiles reach the tall buildings; {len(tiles) - len(todo)} here, {len(todo)} to fetch "
          f"({sum(s for _, s in todo) / 1e9:.0f} GB as LAS, thinned as each arrives)", flush=True)
    t0, done, lock = time.time(), [0], threading.Lock()

    def one(item: tuple[str, int]) -> None:
        name, size = item
        las = LIDAR / name
        if not (las.exists() and las.stat().st_size == size):   # a tile downloaded but not yet thinned is kept
            lm.download(SOURCE + name, las)
        n = thin(las, las.with_suffix(".laz"), want)
        las.unlink()
        with lock:
            done[0] += 1
            print(f"  {done[0]}/{len(todo)} {name}: {size / 1e6:.0f} MB, kept {n:,} points "
                  f"({(time.time() - t0) / 60:.0f} min)", flush=True)

    # PASDA serves each connection at about 5 MB/s and allows several at once
    with ThreadPoolExecutor(workers) as ex:
        for f in [ex.submit(one, it) for it in todo[:limit]]:
            f.result()


def tile_info() -> list[tuple[Path, tuple[float, float, float, float]]]:
    import laspy
    out = []
    for f in sorted(LIDAR.glob("*.laz")):
        if f.name.endswith(".tmp.laz"):
            continue
        box = tile_box(f.stem)
        with laspy.open(f) as r:
            crs = r.header.parse_crs()
            lo, hi = r.header.mins, r.header.maxs
        # many of the survey's files carry no CRS record (its metadata gives one system for all); every tile's points
        # must lie in the box its name gives, which only state plane feet can do, and which checks tile_box
        if crs is not None and abs(crs.axis_info[0].unit_conversion_factor - FT) > 1e-9:
            raise SystemExit(f"{f.name}: not in US survey feet")
        if r.header.point_count and not (box[0] - 1 <= lo[0] and hi[0] <= box[2] + 1
                                         and box[1] - 1 <= lo[1] and hi[1] <= box[3] + 1):
            raise SystemExit(f"{f.name}: points {lo[:2]}..{hi[:2]} are not in its tile's box {box}")
        out.append((f, box))
    return out


def covered(b: gpd.GeoDataFrame, tiles) -> np.ndarray:
    union = shapely.union_all([shapely.box(*bb) for _, bb in tiles]) if tiles else shapely.Polygon()
    return np.array([union.contains(shapely.box(*bb)) for bb in building_bounds(b)], dtype=bool)


def run_tiles() -> None:
    tiles = tile_info()
    b = tall_buildings()
    print(f"{len(b)} buildings of {config.TOWER_MASSING_MIN_M} m or more; {int(covered(b, tiles).sum())} covered by the "
          f"{len(tiles)} tiles in {LIDAR}")


def run_parts() -> None:
    import laspy
    t0 = time.time()
    tiles = tile_info()
    b = tall_buildings()
    todo = b[covered(b, tiles)]
    print(f"{len(todo)} of {len(b)} tall buildings are covered by {len(tiles)} tiles", flush=True)
    bounds = building_bounds(todo)
    cells = cells_of(bounds)
    pts: list[list[tuple]] = [[] for _ in range(len(todo))]
    for f, _ in tiles:
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(5_000_000):
                x, y, z = np.asarray(ch.x), np.asarray(ch.y), np.asarray(ch.z)
                k = classes(ch)
                cid = cell_ids(x, y)
                for n in {m for c in np.unique(cid) for m in cells.get(int(c), [])}:
                    x0, y0, x1, y1 = bounds[n]
                    m = (x >= x0) & (x <= x1) & (y >= y0) & (y <= y1) & np.isin(k, KEEP)
                    if m.any():
                        pts[n].append((x[m], y[m], z[m], k[m]))
    print(f"  read {len(tiles)} tiles ({(time.time() - t0) / 60:.1f} min)", flush=True)

    # the splitter works in metres: points and footprint are scaled from feet, and parts scaled back
    def to_feet(qx, qy):
        return np.asarray(qx) / FT, np.asarray(qy) / FT

    rows, report, differ = [], [], []
    for n, (_, row) in enumerate(todo.iterrows()):
        fid, h = row["fid"], float(row["height_m"])
        if not pts[n]:
            report.append((fid, row["kind"], h, 0, "no points"))
            continue
        x, y, z, k = (np.concatenate(v) for v in zip(*pts[n]))
        pts[n] = []
        foot = shapely.affinity.scale(row.geometry, FT, FT, origin=(0, 0))
        try:
            parts, cover, area = lm.split_footprint(foot, x * FT, y * FT, z * FT, k, to_feet)
        except (SystemExit, ValueError) as e:   # no ground points, or a footprint the split cannot trace
            report.append((fid, row["kind"], h, 0, f"left whole: {e}"))
            continue
        if parts is None:
            report.append((fid, row["kind"], h, 0, f"left whole: roof cells cover {cover:.0%}"))
            continue
        top = max(p[1] for p in parts)
        off = abs(top - h) > config.TOWER_MASSING_MAX_MISMATCH * h
        if len(parts) < 2 and not off:
            report.append((fid, row["kind"], h, 1, "one part"))
            continue
        if off:
            wins = str(row["bin"]) in config.TOWER_MASSING_SURVEY_WINS
            differ.append((fid, row["building_name"] or config.TOWER_MASSING_SURVEY_WINS.get(str(row["bin"])), row["kind"],
                           foot.area, h, top, len(parts), cover, wins))
            if not wins:
                report.append((fid, row["kind"], h, len(parts), f"left whole: tallest part {top:.0f} m against {h:.0f} m"))
                continue
        for k_, (geom, ph, parea) in enumerate(sorted(parts, key=lambda p: -p[2])):
            rows.append({"fid": fid, "part_n": k_, "height_m": float(ph), "area_m2": float(parea), "geometry": geom})
        report.append((fid, row["kind"], h, len(parts), "split"))
        if (n + 1) % 100 == 0:
            print(f"  split {n + 1} of {len(todo)} ({(time.time() - t0) / 60:.1f} min)", flush=True)
    cols = ["fid", "part_n", "height_m", "area_m2", "geometry"]
    out = gpd.GeoDataFrame(pd.DataFrame(rows, columns=cols), geometry="geometry", crs=b.crs)
    out.to_parquet(OUT)
    rep = pd.DataFrame(report, columns=["fid", "kind", "height_m", "parts", "result"])
    write_report(rep, len(b), len(tiles), differ)
    print(f"wrote {OUT.name}: {out.fid.nunique()} buildings in {len(out)} parts ({(time.time() - t0) / 60:.1f} min)")


def write_report(rep: pd.DataFrame, n_tall: int, n_tiles: int, differ: list[tuple]) -> None:
    split = rep[rep.result == "split"]
    why = rep.loc[rep.result != "split", "result"].str.replace(r"\d+", "#", regex=True).value_counts()
    lines = ["# Tower massing from LiDAR", "",
             f"Generated by `tools/make_tower_massing.py parts`. {SURVEY}, {n_tiles} tiles; extant buildings of "
             f"{config.TOWER_MASSING_MIN_M:g} m or more; cells {config.LIDAR_CELL_M} m, parts split at steps over "
             f"{config.LIDAR_STEP_M} m.", "",
             "| | buildings |", "|---|---|",
             f"| tall buildings | {n_tall} |", f"| covered by the tiles | {len(rep)} |",
             f"| split into parts | {len(split)} |",
             f"| parts | {int(split.parts.sum())} |"]
    lines += [f"| {k} | {v} |" for k, v in why.items()]
    short = json.loads(SHORT.read_text()) if SHORT.exists() else {}
    if short:
        lines += ["", "Tiles whose file on the server holds fewer points than its header says; the points it holds "
                  "were used:", "",
                  "| tile | points held | header says |", "|---|---|---|"]
        lines += [f"| {k} | {a:,} | {b:,} |" for k, (a, b) in sorted(short.items())]
    lines += ["", f"Buildings whose tallest part and the City's height differ by more than {config.TOWER_MASSING_MAX_MISMATCH:.0%}, "
              f"by the size of the difference ({len(differ)}). Only those marked are drawn at the survey's heights "
              "(`TOWER_MASSING_SURVEY_WINS`); the others stay one block at the City's height until someone checks them:", "",
              "| fid | City's name | kind | footprint (m2) | City's height (m) | survey's tallest part (m) | parts | roof cells | drawn as surveyed |",
              "|---|---|---|---|---|---|---|---|---|"]
    lines += [f"| {f} | {n if isinstance(n, str) else ''} | {k} | {a:,.0f} | {h:.1f} | {t:.1f} | {p} | {c:.0%} | {'yes' if w else ''} |"
              for f, n, k, a, h, t, p, c, w in sorted(differ, key=lambda d: -abs(d[5] - d[4]) * d[3] ** 0.5)]
    lines += ["", "Parts per split building:", "", "| parts | buildings |", "|---|---|"]
    lines += [f"| {k} | {v} |" for k, v in split.parts.value_counts().sort_index().items()]
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["fetch", "tiles", "parts"])
    ap.add_argument("--limit", type=int, help="fetch: at most this many tiles this run")
    ap.add_argument("--workers", type=int, default=3, help="fetch: tiles downloaded at once")
    a = ap.parse_args()
    {"fetch": lambda: run_fetch(a.limit, a.workers), "tiles": run_tiles, "parts": run_parts}[a.step]()


if __name__ == "__main__":
    main()
