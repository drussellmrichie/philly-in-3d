"""Present-day roof tone per footprint from the City's orthophotos (DESIGN.md 10.3; reports/building_textures_2026-11-13.md).

The City of Philadelphia's orthophotography is served by PASDA as one map service per year (`config.ORTHO_SERVICE`).
`fetch` exports it over the whole county as a grid of JPEG tiles (`config.ORTHO_TILE_PX` square at
`config.ORTHO_M_PER_PX`, cached in data/raw/ortho/<year>/, never committed): every tile of the grid that touches the
city limits. `measure` takes, for each extant footprint, the median colour of the pixels inside the footprint shrunk
by ORTHO_INSET_M, so that walls leaning in the photo and the parapet edge do not count. Footprints are measured tile by
tile (each in the tile holding its centroid, over a window that takes in the whole footprint), so the county is never
held in memory at once. The measurements are cached per year in data/raw/ortho/ under a key of the footprints and
the measuring parameters.

These photos are not true orthophotos: a tall building leans away from the camera's nadir and its roof is displaced
from its footprint. Only buildings lower than ORTHO_MAX_HEIGHT_M are measured.

    uv run pipeline fetch --only ortho ortho_older   # the tiles, for config.ORTHO_YEARS (about 400 tiles a year)
    uv run pipeline ortho                # measure every footprint, write data/scene/ortho_roofs.parquet and reports/ortho_roofs.md

`pipeline export` reads data/scene/ortho_roofs.parquet when it exists: a measured roof takes today's class and tone band
from the photo (pipeline/materials.py).
"""
from __future__ import annotations

import hashlib
import io
import threading
import time
from collections import OrderedDict
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from PIL import Image
from rasterio import features
from rasterio.transform import from_origin

from . import config
from .paths import RAW, REPORTS, SCENE

ORTHO = RAW / "ortho"
UA = {"User-Agent": "open-philly-pipeline/1.0"}


# ---------------------------------------------------------------------------
# The tile grid
# ---------------------------------------------------------------------------
def tile_ft() -> float:
    """Side of a tile in CRS_WORK feet."""
    return config.ORTHO_TILE_PX * config.ORTHO_M_PER_PX / config.FT_TO_M


def grid_origin() -> tuple[float, float]:
    """North-west corner of tile (0, 0): config.ORTHO_GRID_ORIGIN (CRS_WORK feet), fixed so the cache never moves."""
    return config.ORTHO_GRID_ORIGIN


def tile_bounds(i: int, k: int) -> tuple[float, float, float, float]:
    """(x0, y0, x1, y1) in CRS_WORK feet of tile column i, row k (rows count southward)."""
    ox, oy = grid_origin()
    t = tile_ft()
    return ox + i * t, oy - (k + 1) * t, ox + (i + 1) * t, oy - k * t


def county_tiles() -> list[tuple[int, int]]:
    """Every tile of the grid that touches the city limits."""
    import shapely
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_WORK).geometry.union_all()
    ox, oy = grid_origin()
    t = tile_ft()
    x0, y0, x1, y1 = city.bounds
    out = []
    for k in range(int((oy - y1) // t), int((oy - y0) // t) + 1):
        for i in range(int((x0 - ox) // t), int((x1 - ox) // t) + 1):
            if city.intersects(shapely.box(*tile_bounds(i, k))):
                out.append((i, k))
    return out


def tile_path(year: int, i: int, k: int, folder: Path | None = None) -> Path:
    return (folder or ORTHO) / str(year) / f"{i:03d}_{k:03d}.jpg"


def fetch_tile(year: int, i: int, k: int, layers: str = "show:0", folder: Path | None = None) -> Path:
    """One tile of one year, from the PASDA export endpoint, as the JPEG the service sends. `layers` picks what the
    service draws: the group layer 0 by default (older years hide the imagery layer unless it is asked for). `folder`
    is the cache root (data/raw/ortho by default)."""
    dest = tile_path(year, i, k, folder)
    if dest.exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    x0, y0, x1, y1 = tile_bounds(i, k)
    T = config.ORTHO_TILE_PX
    p = {"bbox": f"{x0},{y0},{x1},{y1}", "bboxSR": 2272, "imageSR": 2272, "size": f"{T},{T}",
         "format": "jpg", "layers": layers, "f": "image"}
    body = None
    for attempt in range(6):
        try:
            r = requests.get(config.ORTHO_SERVICE.format(year=year), params=p, headers=UA, timeout=300)
            r.raise_for_status()
            img = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB"))
            body = r.content
            if img.std() >= 1.0:
                break
            # the service answers a request it cannot draw with a blank image; outside the flight it is blank for good
            print(f"  ortho {year} {i},{k}: blank (try {attempt + 1})", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"  ortho {year} {i},{k}: retry {attempt + 1}: {e}", flush=True)
        time.sleep(5 * (attempt + 1))
    if body is None:
        raise RuntimeError(f"ortho {year} tile {i},{k} failed")
    part = dest.with_suffix(".part")
    part.write_bytes(body)
    part.replace(dest)
    time.sleep(config.ORTHO_REQUEST_PAUSE_S)
    return dest


def fetch(m: dict, force: bool, record_set, years: list[int]) -> None:
    """Every county tile for each of `years`: one thread per year, so each year's service sees one
    request at a time. Recorded in MANIFEST.json as one entry per year (tile count and bytes)."""
    tiles = county_tiles()
    print(f"ortho: {len(tiles)} tiles a year at {config.ORTHO_M_PER_PX} m, {config.ORTHO_TILE_PX} px", flush=True)
    errors: list[str] = []

    def one_year(y: int) -> None:
        try:
            for n, (i, k) in enumerate(tiles):
                if force and tile_path(y, i, k).exists():
                    tile_path(y, i, k).unlink()
                fetch_tile(y, i, k)
                if n % 25 == 0:
                    print(f"  ortho {y}: {n + 1}/{len(tiles)}", flush=True)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{y}: {e}")

    threads = [threading.Thread(target=one_year, args=(y,)) for y in years]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if errors:
        raise RuntimeError("ortho: " + "; ".join(errors))
    for y in years:
        record_set(m, f"ortho_{y}", ORTHO / str(y), "*.jpg", config.ORTHO_SERVICE.format(year=y),
                   f"City of Philadelphia orthophotography {y} via PASDA; {config.ORTHO_TILE_PX} px tiles at "
                   f"{config.ORTHO_M_PER_PX} m on a fixed EPSG:2272 grid (pipeline/ortho.py), every tile touching the "
                   "city limits. City open data; not redistributed.")


# ---------------------------------------------------------------------------
# Measuring
# ---------------------------------------------------------------------------
class _Tiles:
    """Decoded tiles of one year, a few at a time (footprints are measured in tile order, so neighbours are reused)."""

    def __init__(self, year: int, keep: int = 12):
        self.year, self.keep, self.cache = year, keep, OrderedDict()

    def get(self, i: int, k: int) -> np.ndarray | None:
        key = (i, k)
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key]
        p = tile_path(self.year, i, k)
        img = np.asarray(Image.open(p).convert("RGB")) if p.exists() else None
        self.cache[key] = img
        if len(self.cache) > self.keep:
            self.cache.popitem(last=False)
        return img

    def window(self, i0: int, k0: int, i1: int, k1: int) -> np.ndarray:
        """Tiles i0..i1 by k0..k1 as one array (missing tiles are black, and footprints there are not measured)."""
        T = config.ORTHO_TILE_PX
        out = np.zeros(((k1 - k0 + 1) * T, (i1 - i0 + 1) * T, 3), np.uint8)
        for k in range(k0, k1 + 1):
            for i in range(i0, i1 + 1):
                img = self.get(i, k)
                if img is not None:
                    out[(k - k0) * T:(k - k0 + 1) * T, (i - i0) * T:(i - i0 + 1) * T] = img[:T, :T]
        return out


def _medians(ids: np.ndarray, rgb: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray]:
    """Median colour and pixel count per label 1..n of `ids` (0 is background)."""
    f = ids.ravel()
    sel = f > 0
    lab = f[sel] - 1
    order = np.argsort(lab, kind="stable")
    lab = lab[order]
    px = rgb.reshape(-1, 3)[sel][order]
    med = np.full((n, 3), np.nan, np.float32)
    cnt = np.zeros(n, np.int64)
    if not len(lab):
        return med, cnt
    starts = np.r_[0, np.flatnonzero(np.diff(lab)) + 1]
    ends = np.r_[starts[1:], len(lab)]
    for s, e in zip(starts, ends):
        cnt[lab[s]] = e - s
        if e - s >= config.ORTHO_MIN_PX:
            med[lab[s]] = np.median(px[s:e], axis=0)
    return med, cnt


def measure(year: int, fp: gpd.GeoDataFrame) -> pd.DataFrame:
    """Median roof colour per footprint (rows of `fp`, CRS_WORK, with column fid), from the pixels inside the footprint
    shrunk by ORTHO_INSET_M. Footprints with fewer than ORTHO_MIN_PX such pixels, or on a missing or blank tile, are left out.
    Indexed by fid; columns r, g, b, px."""
    ox, oy = grid_origin()
    t = tile_ft()
    ft_px = config.ORTHO_M_PER_PX / config.FT_TO_M
    T = config.ORTHO_TILE_PX
    inner = fp.geometry.buffer(-config.ORTHO_INSET_M / config.FT_TO_M)
    keep = ~inner.is_empty.to_numpy()
    fp, inner = fp[keep], inner[keep]
    b = inner.bounds
    cen = fp.geometry.centroid
    ci = ((cen.x.to_numpy() - ox) // t).astype(int)
    ck = ((oy - cen.y.to_numpy()) // t).astype(int)
    tiles = _Tiles(year)
    out = []
    order = np.lexsort((ci, ck))
    groups = pd.Series(np.arange(len(fp))[order]).groupby([ck[order], ci[order]], sort=True)
    for gi, ((k, i), rows) in enumerate(groups):
        rows = rows.to_numpy()
        bb = b.iloc[rows]
        i0, i1 = int((bb.minx.min() - ox) // t), int((bb.maxx.max() - ox) // t)
        k0, k1 = int((oy - bb.maxy.max()) // t), int((oy - bb.miny.min()) // t)
        rgb = tiles.window(i0, k0, i1, k1)
        transform = from_origin(ox + i0 * t, oy - k0 * t, ft_px, ft_px)
        ids = features.rasterize(zip(inner.iloc[rows].values, np.arange(len(rows)) + 1), out_shape=rgb.shape[:2],
                                 transform=transform, fill=0, dtype="int32")
        med, cnt = _medians(ids, rgb, len(rows))
        blank = (med.max(1) < 1)   # black: a missing tile
        ok = ~np.isnan(med[:, 0]) & ~blank
        out.append(pd.DataFrame({"fid": fp.fid.to_numpy()[rows][ok], "r": med[ok, 0], "g": med[ok, 1], "b": med[ok, 2],
                                 "px": cnt[ok]}))
        if gi % 50 == 0:
            print(f"  measure {year}: tile {gi + 1}/{groups.ngroups}", flush=True)
    return pd.concat(out).set_index("fid").sort_index()


def _cache_key(fp: gpd.GeoDataFrame) -> str:
    """Key of the footprints measured and the parameters that change a measurement."""
    h = hashlib.sha256()
    h.update(fp.fid.to_numpy().astype(np.int64).tobytes())
    h.update(b"".join(fp.geometry.to_wkb().values))
    h.update(repr((config.ORTHO_M_PER_PX, config.ORTHO_TILE_PX, config.ORTHO_GRID_ORIGIN, config.ORTHO_INSET_M,
                   config.ORTHO_MIN_PX)).encode())
    return h.hexdigest()[:12]


def measured(year: int, fp: gpd.GeoDataFrame) -> pd.DataFrame:
    """`measure`, cached in data/raw/ortho/measured_<year>_<key>.parquet."""
    path = ORTHO / f"measured_{year}_{_cache_key(fp)}.parquet"
    if path.exists():
        return pd.read_parquet(path)
    d = measure(year, fp)
    d.to_parquet(path)
    return d


# ---------------------------------------------------------------------------
# Classing
# ---------------------------------------------------------------------------
def lum_of(d: pd.DataFrame) -> np.ndarray:
    return (d[["r", "g", "b"]].to_numpy() / 255) @ np.array([0.2126, 0.7152, 0.0722])


def classify(d: pd.DataFrame) -> pd.Series:
    """Roof class from median colour.  # heuristic (config.ORTHO_*): thresholds read off the distributions in the report.
    reflective: light and grey (white membrane, aluminium coating); dark: tar, dark membrane, shade; green: vegetated;
    red: painted tin and red tile; other: mid greys and browns (gravel, shingle, weathered coatings)."""
    rgb = d[["r", "g", "b"]].to_numpy() / 255
    v = rgb.max(1)
    sat = (v - rgb.min(1)) / np.maximum(v, 1e-6)
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    cls = np.full(len(d), "other", dtype=object)
    cls[lum < config.ORTHO_DARK_MAX_LUM] = "dark"
    cls[(lum >= config.ORTHO_REFLECTIVE_MIN_LUM) & (sat < config.ORTHO_GREY_MAX_SAT)] = "reflective"
    g_dom = (rgb[:, 1] > rgb[:, 0] + 0.02) & (rgb[:, 1] > rgb[:, 2]) & (sat >= 0.12)
    cls[g_dom & (lum >= config.ORTHO_DARK_MAX_LUM * 0.6)] = "green"
    red = (rgb[:, 0] > rgb[:, 1] + 0.08) & (sat >= 0.25)
    cls[red & (lum >= config.ORTHO_DARK_MAX_LUM * 0.6)] = "red"
    return pd.Series(cls, index=d.index)


def eligible(j: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The extant footprints the photos can measure: lower than ORTHO_MAX_HEIGHT_M."""
    return j[j.height_m < config.ORTHO_MAX_HEIGHT_M][["fid", "kind", "year", "height_m", "geometry"]]


def run() -> pd.DataFrame:
    j = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    fp = eligible(j)
    rows = []
    for y in config.ORTHO_YEARS:
        print(f"ortho {y}: {len(fp):,} footprints", flush=True)
        d = measured(y, fp)
        d = color_balance(d, y)
        d["cls"] = classify(d)
        d["year"] = y
        rows.append(d)
    m = pd.concat(rows)
    m = m.join(fp.set_index("fid")[["kind", "year", "height_m"]].rename(columns={"year": "built"}))
    m.index.name = "fid"
    m.to_parquet(SCENE / "ortho_roofs.parquet")
    write_report(m, j)
    return m


def color_balance(d: pd.DataFrame, year: int) -> pd.DataFrame:
    """Per-flight colour balance: scale each channel so that the median roof of the year is grey
    (config.ORTHO_BALANCE). The raw medians are kept as r0, g0, b0.  # heuristic: flights differ in colour cast"""
    d = d.copy()
    d[["r0", "g0", "b0"]] = d[["r", "g", "b"]]
    if config.ORTHO_BALANCE:
        med = d[["r", "g", "b"]].median().to_numpy()
        gain = med.mean() / np.maximum(med, 1)
        d[["r", "g", "b"]] = np.clip(d[["r", "g", "b"]].to_numpy() * gain, 0, 255)
    return d


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
def districts(fids: pd.Index, j: gpd.GeoDataFrame) -> pd.Series:
    """Planning district name per fid (data/raw/planning_districts.geojson), by footprint centroid."""
    pd_ = gpd.read_file(RAW / "planning_districts.geojson").to_crs(j.crs)
    pts = j.set_index("fid").loc[fids].geometry.centroid
    s = gpd.sjoin(gpd.GeoDataFrame(geometry=pts.values, index=pts.index, crs=j.crs), pd_[["dist_name", "geometry"]],
                  predicate="within", how="left")
    s = s[~s.index.duplicated()]
    return s.dist_name.reindex(fids).fillna("outside")


def write_report(m: pd.DataFrame, j: gpd.GeoDataFrame) -> None:
    m = m.assign(lum=lum_of(m))
    last_y = max(config.ORTHO_YEARS)
    n_elig = int((j.height_m < config.ORTHO_MAX_HEIGHT_M).sum())
    lines = ["# Roof tone from the City's orthophotos (whole county)", "",
             "Generated by `uv run pipeline ortho`. Median colour of each extant footprint lower than "
             f"{config.ORTHO_MAX_HEIGHT_M:.0f} m, shrunk by {config.ORTHO_INSET_M} m, on the City of Philadelphia "
             f"orthophotos served by PASDA, at {config.ORTHO_M_PER_PX} m per pixel"
             + (", after each flight's colour balance (the median roof of the year set to grey)" if config.ORTHO_BALANCE else "")
             + ". Classes are `# heuristic` (pipeline/ortho.py `classify`). Shade counts as dark: a roof in a "
             "neighbour's shadow reads as dark here.", "",
             f"{n_elig:,} extant footprints are lower than {config.ORTHO_MAX_HEIGHT_M:.0f} m; measured in each year: "
             + ", ".join(f"{y} {int((m.year == y).sum()):,}" for y in config.ORTHO_YEARS) + ".", ""]
    lines += ["## Median colour of the measured roofs, before balance (0 to 255)", "", "| year | r | g | b |", "|---|---|---|---|"]
    for y, g in m.groupby("year"):
        lines.append(f"| {y} | {g.r0.median():.0f} | {g.g0.median():.0f} | {g.b0.median():.0f} |")
    lines += ["", "## Luminance of roofs (share of footprints per band)", "", "| band | " + " | ".join(str(y) for y in config.ORTHO_YEARS) + " |",
              "|---|" + "---|" * len(config.ORTHO_YEARS)]
    bands = np.arange(0, 1.01, 0.1)
    for lo, hi in zip(bands[:-1], bands[1:]):
        cells = [f"{((g.lum >= lo) & (g.lum < hi)).mean() * 100:.1f}" for _, g in m.groupby("year")]
        lines.append(f"| {lo:.1f} to {hi:.1f} | " + " | ".join(cells) + " |")
    lines += ["", "## Roof class by year (percent of footprints measured)", ""]
    ct = (pd.crosstab(m.year, m.cls, normalize="index") * 100).round(1)
    lines += ["| year | " + " | ".join(ct.columns) + " | footprints |", "|---|" + "---|" * (len(ct.columns) + 1)]
    for y, r in ct.iterrows():
        lines.append(f"| {y} | " + " | ".join(f"{v:.1f}" for v in r) + f" | {int((m.year == y).sum()):,} |")
    last = m[m.year == last_y]
    lines += ["", f"## Roof class in {last_y}, by kind (percent)", ""]
    ct = (pd.crosstab(last.kind, last.cls, normalize="index") * 100).round(1)
    lines += ["| kind | " + " | ".join(ct.columns) + " | footprints |", "|---|" + "---|" * (len(ct.columns) + 1)]
    for k, r in ct.iterrows():
        lines.append(f"| {k} | " + " | ".join(f"{v:.1f}" for v in r) + f" | {int((last.kind == k).sum()):,} |")
    dist = districts(last.index, j)
    lines += ["", f"## Roof class in {last_y}, by planning district (percent of footprints measured)", ""]
    ct = (pd.crosstab(dist.values, last.cls.values, normalize="index") * 100).round(1)
    lines += ["| district | " + " | ".join(ct.columns) + " | footprints |", "|---|" + "---|" * (len(ct.columns) + 1)]
    counts = dist.value_counts()
    for k, r in ct.iterrows():
        lines.append(f"| {k} | " + " | ".join(f"{v:.1f}" for v in r) + f" | {int(counts[k]):,} |")
    lines += ["", "## Footprints whose class changed between the first and last year (percent of those measured in both)", ""]
    a, b = m[m.year == min(config.ORTHO_YEARS)].cls, last.cls
    both = a.index.intersection(b.index)
    ct = (pd.crosstab(a.loc[both].rename("first"), b.loc[both].rename("last"), normalize="index") * 100).round(1)
    lines += ["| first \\ last | " + " | ".join(ct.columns) + " |", "|---|" + "---|" * len(ct.columns)]
    for k, r in ct.iterrows():
        lines.append(f"| {k} | " + " | ".join(f"{v:.1f}" for v in r) + " |")
    (REPORTS / "ortho_roofs.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {REPORTS / 'ortho_roofs.md'}")


if __name__ == "__main__":
    run()
