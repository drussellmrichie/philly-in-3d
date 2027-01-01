"""Measure tree and roof heights over the whole city from the City of Philadelphia's LiDAR survey of April 2025
(classified LAS on PASDA; the City's metadata lists no access or use constraints): grids of the height above the ground
of the high-vegetation points (class 5) and of the building points (class 6), one cell per metre.

    uv run --group lidar python tools/make_tree_heights.py fetch     # download and grid every tile (about 10 hours; resumable; --limit n, --workers n)
    uv run --group lidar python tools/make_tree_heights.py report    # coverage and height distributions into reports/tree_heights.md

The survey was flown leaf-off, so the points are branches: a tree's height is measured, its crown is sparser than in
summer (the EnviroAtlas canopy, config.LANDCOVER_CANOPY_CLASSES, stays the source of crown extent). The tiles are
uncompressed LAS (about 390 GB for the city), so each is downloaded, gridded, and deleted before the next; both grids
come from the one pass, since the download is nearly all of the cost. Each tile's grids are written to
data/raw/trees_city2025/<tile>.npz: `h`, uint8 tree height in TREE_STEP_M steps (0 where no tree point); `roof`, uint16
height of the highest building point in ROOF_STEP_M steps (0 where no building point); the cell size; and the grid's
south-west corner in Pennsylvania South state plane feet. Row 0 is the south edge. They are build products (not
committed). The scene does not draw them yet. Under a building there are no ground points, so its ground is the
nearest 5 m cell that has some.
"""
from __future__ import annotations

import argparse
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
from pipeline.paths import RAW  # noqa: E402
import make_landmark_massing as lm  # noqa: E402
import make_tower_massing as tm  # noqa: E402

OUT = RAW / "trees_city2025"
LAS_DIR = RAW / "lidar_city2025_tmp"
REPORT = ROOT / "reports" / "tree_heights.md"
HIGH_VEG = 5
CELL_FT = 1.0 / tm.FT          # one metre in survey feet
GROUND_CELL_FT = 5.0 / tm.FT   # the ground is taken per 5 m cell (median), filled from the nearest where none
TREE_STEP_M = 0.25             # height steps in the grid: up to 63.75 m in a byte
MIN_TREE_M = 2.0               # vegetation lower than this above the ground is not a tree (shrubs, hedges)
BUILDING = lm.BUILDING         # class 6
ROOF_STEP_M = 0.1              # roof height steps: uint16, so no building is out of range
NEAR_ROOF_CELLS = 2            # report: a tree cell this many cells (metres) from a roof point counts as near a roof
TREE_BANDS_M = [2, 10, 20, 30, 40, 50, 64]   # report: tree height bands


def grid_tile(las_path: Path, name: str) -> dict:
    """The tile's tree- and roof-height grids and counts. Reads only the whole points a short file holds (tm.thin's rule)."""
    import laspy
    from scipy import ndimage
    x0, y0, _, _ = tm.tile_box(name)
    n_cells = int(np.ceil(tm.TILE_FT / CELL_FT))
    n_ground = int(np.ceil(tm.TILE_FT / GROUND_CELL_FT))
    top = np.full(n_cells * n_cells, -np.inf, dtype=np.float32)
    roof = np.full(n_cells * n_cells, -np.inf, dtype=np.float32)
    gsum = np.zeros(n_ground * n_ground)
    gcnt = np.zeros(n_ground * n_ground)
    n_veg = n_bld = 0
    with laspy.open(las_path) as r:
        h = r.header
        held = (las_path.stat().st_size - h.offset_to_point_data) // h.point_format.size
        avail, read = min(h.point_count, held), 0
        while read < avail:
            ch = r.read_points(min(5_000_000, avail - read))
            read += len(ch)
            k = np.asarray(ch.classification)
            x, y, z = np.asarray(ch.x), np.asarray(ch.y), np.asarray(ch.z)
            g = k == lm.GROUND
            gi = (np.clip(((y[g] - y0) // GROUND_CELL_FT).astype(int), 0, n_ground - 1) * n_ground
                  + np.clip(((x[g] - x0) // GROUND_CELL_FT).astype(int), 0, n_ground - 1))
            np.add.at(gsum, gi, z[g])   # mean ground per 5 m cell (a median would need every point kept)
            np.add.at(gcnt, gi, 1)
            v = k == HIGH_VEG
            n_veg += int(v.sum())
            ci = (np.clip(((y[v] - y0) // CELL_FT).astype(int), 0, n_cells - 1) * n_cells
                  + np.clip(((x[v] - x0) // CELL_FT).astype(int), 0, n_cells - 1))
            np.maximum.at(top, ci, z[v].astype(np.float32))
            b = k == BUILDING
            n_bld += int(b.sum())
            bi = (np.clip(((y[b] - y0) // CELL_FT).astype(int), 0, n_cells - 1) * n_cells
                  + np.clip(((x[b] - x0) // CELL_FT).astype(int), 0, n_cells - 1))
            np.maximum.at(roof, bi, z[b].astype(np.float32))
    ground = np.where(gcnt > 0, gsum / np.maximum(gcnt, 1), np.nan).reshape(n_ground, n_ground)
    if np.isnan(ground).all():
        return {"h": np.zeros((n_cells, n_cells), np.uint8), "roof": np.zeros((n_cells, n_cells), np.uint16),
                "veg": n_veg, "bld": n_bld, "ground_cells": 0}
    near = ndimage.distance_transform_edt(np.isnan(ground), return_distances=False, return_indices=True)
    ground = ground[tuple(near)]
    gi = (np.arange(n_cells) * CELL_FT // GROUND_CELL_FT).astype(int).clip(0, n_ground - 1)
    g_full = ground[np.ix_(gi, gi)].reshape(-1)
    height_m = (top - g_full) * tm.FT
    height_m[~np.isfinite(height_m) | (height_m < MIN_TREE_M)] = 0
    hq = np.clip(np.round(height_m / TREE_STEP_M), 0, 255).astype(np.uint8).reshape(n_cells, n_cells)
    roof_m = (roof - g_full) * tm.FT
    has = np.isfinite(roof_m)
    # a cell with a building point is never 0 (0 means none), even where the roof sits at or below the ground taken
    rq = np.where(has, np.clip(np.round(np.where(has, roof_m, 0) / ROOF_STEP_M), 1, 65535), 0).astype(np.uint16)
    return {"h": hq, "roof": rq.reshape(n_cells, n_cells), "veg": n_veg, "bld": n_bld,
            "ground_cells": int((gcnt > 0).sum())}


def gridded(npz: Path) -> bool:
    """A tile is done when its file holds both grids (one gridded before the roof grid was added is redone)."""
    if not npz.exists():
        return False
    with np.load(npz) as f:
        return "roof" in f.files


def run_fetch(limit: int | None, workers: int) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    LAS_DIR.mkdir(parents=True, exist_ok=True)
    tiles = tm.survey_tiles()
    todo = [(n, s) for n, s in tiles if not gridded((OUT / n).with_suffix(".npz"))]
    print(f"{len(tiles)} tiles in the survey; {len(tiles) - len(todo)} here, {len(todo)} to fetch "
          f"({sum(s for _, s in todo) / 1e9:.0f} GB as LAS, gridded as each arrives)", flush=True)
    t0, done, lock = time.time(), [0], threading.Lock()

    def one(item: tuple[str, int]) -> None:
        name, size = item
        las = LAS_DIR / name
        if not (las.exists() and las.stat().st_size == size):
            lm.download(tm.SOURCE + name, las)
        g = grid_tile(las, Path(name).stem)
        x0, y0, _, _ = tm.tile_box(Path(name).stem)
        tmp = (OUT / name).with_suffix(".tmp.npz")
        np.savez_compressed(tmp, h=g["h"], step_m=TREE_STEP_M, roof=g["roof"], roof_step_m=ROOF_STEP_M,
                            cell_ft=CELL_FT, x0_ft=x0, y0_ft=y0)
        tmp.replace((OUT / name).with_suffix(".npz"))
        las.unlink()
        with lock:
            done[0] += 1
            print(f"  {done[0]}/{len(todo)} {name}: {size / 1e6:.0f} MB, {g['veg']:,} tree points, "
                  f"{int((g['h'] > 0).sum()):,} tree cells, {int((g['roof'] > 0).sum()):,} roof cells "
                  f"({(time.time() - t0) / 60:.0f} min)", flush=True)

    # PASDA serves each connection at about 5 MB/s and allows several at once
    with ThreadPoolExecutor(workers) as ex:
        for f in [ex.submit(one, it) for it in todo[:limit]]:
            f.result()


def run_report() -> None:
    from scipy import ndimage
    files = sorted(f for f in OUT.glob("*.npz") if not f.name.endswith(".tmp.npz"))
    if not files:
        raise SystemExit(f"no grids in {OUT}: run `fetch` first")
    hist = np.zeros(256, dtype=np.int64)
    rhist = np.zeros(65536, dtype=np.int64)
    n_roof = 0
    # tree cells with a roof point within NEAR_ROOF_CELLS: on a tower these are building points classed as vegetation
    # (a glass facade); a street tree beside a row of houses is one too, so this counts and does not filter
    by_band = np.zeros((2, len(TREE_BANDS_M) - 1), dtype=np.int64)
    for f in files:
        with np.load(f) as g:
            h = g["h"]
            hist += np.bincount(h.reshape(-1), minlength=256)
            if "roof" in g.files:
                rhist += np.bincount(g["roof"].reshape(-1), minlength=65536)
                n_roof += 1
                near = ndimage.maximum_filter(g["roof"], size=2 * NEAR_ROOF_CELLS + 1) > 0
                hm = h * TREE_STEP_M
                for row, sel in enumerate((~near, near)):
                    by_band[row] += np.histogram(hm[(h > 0) & sel], bins=TREE_BANDS_M)[0]
    trees = hist[1:].sum()
    h_m = np.arange(256) * TREE_STEP_M
    cum = np.cumsum(hist[1:]) / max(trees, 1)
    pct = {p: h_m[1 + int(np.searchsorted(cum, p / 100))] for p in (10, 50, 90, 99)}
    lines = ["# Tree and roof heights from LiDAR", "",
             f"Generated by `tools/make_tree_heights.py report`. {tm.SURVEY}, {len(files)} tiles; high-vegetation "
             f"points (class {HIGH_VEG}) above the ground, {MIN_TREE_M:g} m or more, in 1 m cells. Flown leaf-off.", "",
             "| | |", "|---|---|",
             f"| tiles | {len(files)} |",
             f"| cells with a tree | {trees:,} ({trees / 1e6:.1f} km2) |"]
    lines += [f"| height, {p}th percentile | {v:.1f} m |" for p, v in pct.items()]
    roofs = rhist[1:].sum()
    if roofs:
        r_m = np.arange(65536) * ROOF_STEP_M
        rcum = np.cumsum(rhist[1:]) / roofs
        rpct = {p: r_m[1 + int(np.searchsorted(rcum, p / 100))] for p in (10, 50, 90, 99)}
        lines += ["", f"Roofs: the highest building point (class {BUILDING}) above the ground, in 1 m cells "
                      f"({n_roof} tiles).", "", "| | |", "|---|---|",
                  f"| cells with a roof | {roofs:,} ({roofs / 1e6:.1f} km2) |"]
        lines += [f"| roof height, {p}th percentile | {v:.1f} m |" for p, v in rpct.items()]
        lines += [f"| highest roof cell | {r_m[np.nonzero(rhist)[0].max()]:.1f} m |"]
        bands = [f"{a:g}-{b:g} m" if b < TREE_BANDS_M[-1] else f"{a:g} m+" for a, b in zip(TREE_BANDS_M, TREE_BANDS_M[1:])]
        lines += ["", f"Tree cells by height, apart from roofs and within {NEAR_ROOF_CELLS} m of a roof point. The survey "
                      "classes some points on towers as vegetation, so tall tree cells beside roofs are mostly not trees; "
                      f"the top band holds every cell at the grid's ceiling ({255 * TREE_STEP_M:g} m).", "",
                  "| | " + " | ".join(bands) + " |", "|---|" + "---|" * len(bands),
                  "| apart from roofs | " + " | ".join(f"{v:,}" for v in by_band[0]) + " |",
                  "| near a roof | " + " | ".join(f"{v:,}" for v in by_band[1]) + " |"]
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["fetch", "report"])
    ap.add_argument("--limit", type=int, help="fetch: at most this many tiles this run")
    ap.add_argument("--workers", type=int, default=3, help="fetch: tiles downloaded at once")
    a = ap.parse_args()
    {"fetch": lambda: run_fetch(a.limit, a.workers), "report": run_report}[a.step]()


if __name__ == "__main__":
    main()
