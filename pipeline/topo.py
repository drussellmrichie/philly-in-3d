"""USGS historical topographic maps as a dated record of the built-up city (DESIGN.md 6.3).

Two steps:

  catalog + fetch (`uv run pipeline fetch --only topo`)
      Query The National Map for every Historical Topographic Map GeoTIFF over the scene, read each scan's FGDC
      metadata for its dates, keep one scan per (quad, scale, ground year), download into data/raw/topo/.
      "Ground year" is the year the map shows the ground as it was: the aerial photo year when the metadata has one
      (7.5' sheets and their photorevisions), else the survey year (1890s 15' sheets), else the date on the map.

  measure (`uv run pipeline topo`)
      For every downloaded sheet, rasterize the city blocks onto the sheet's pixel grid (inside the neatline only)
      and count pixels by colour class per block:
        light   pixels that are paper or area tint (not ink, not red roads, not contour brown)
        tint    light pixels with the built-up area tint (buff on 1940s-50s sheets, pink from the 1960s)
        dark    black ink (street casings, building squares); the only built-up signal on 15' sheets, which have
                no area tint
      Output data/scene/topo_blocks.parquet (one row per block x sheet) and reports/topo.md.

What the maps can and cannot say:
  - 7.5' sheets (ground years 1942 to 1995) tint built-up areas. A tinted block was built up at the ground year.
  - 15' sheets (1888, 1894, 1920, 1940) have no tint. They draw opened streets with black casings and, outside the
    dense city, individual buildings. Ink density says "streets opened", which is weaker than "built up".
  - Photorevisions (purple overprint) add new features and rarely remove demolished ones, so the maps do not date
    demolitions.
"""
from __future__ import annotations

import json
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
import requests
import shapely
from rasterio import features
from rasterio.enums import Resampling

from . import config
from .paths import RAW, SCENE

TOPO = RAW / "topo"
CATALOG = TOPO / "catalog.json"
OUT = SCENE / "topo_blocks.parquet"
TOPO_FIRST = SCENE / "topo_first.parquet"   # per block: first year seen built (tint, ink), read by pipeline/extent.py
UA = {"User-Agent": "open-philly-pipeline/1.0"}


# ---------------------------------------------------------------------------
# Catalog
# ---------------------------------------------------------------------------

def _parse_name(url: str) -> dict:
    f = url.rsplit("/", 1)[-1]
    m = re.match(r"(\w\w)_(.+)_(\d+)_(\d{4})_(\d+)_geo\.tif$", f)
    if not m:
        raise ValueError(f"unexpected topo file name {f}")
    st, quad, cell, yr, scale = m.groups()
    return {"file": f, "state": st, "quad": quad.replace("%20", " "), "cell": cell, "map_year": int(yr), "scale": int(scale)}


def _meta_dates(xml_url: str) -> dict:
    x = requests.get(xml_url, headers=UA, timeout=60).text
    root = ET.fromstring(x)
    d = {}
    for ps in root.iter("procstep"):
        desc = (ps.findtext("procdesc") or "").strip()
        date = (ps.findtext("procdate") or "").strip()
        if len(desc) < 40 and date[:4].isdigit():   # the short entries are the dated collar fields
            d[desc] = int(date[:4])
    return d


def _ground_year(d: dict, map_year: int) -> tuple[int, str]:
    for key in ("Aerial Photo Year", "Survey Year"):
        if key in d:
            return d[key], key
    return map_year, "Date on Map"


def build_catalog() -> list[dict]:
    items, off = [], 0
    while True:
        r = requests.get(config.TNM_PRODUCTS, headers=UA, timeout=120, params={
            "datasets": "Historical Topographic Maps", "prodFormats": "GeoTIFF", "max": 200, "offset": off,
            "bbox": ",".join(str(v) for v in config.TOPO_BBOX)}).json()
        items += r["items"]
        off += 200
        if off >= r["total"]:
            break
    rows = []
    for it in items:
        row = _parse_name(it["downloadURL"])
        if row["scale"] not in config.TOPO_SCALES:
            continue
        b = it["boundingBox"]
        row.update(url=it["downloadURL"], meta_url=it["vendorMetaUrl"], bytes=it["sizeInBytes"],
                   bbox=[b["minX"], b["minY"], b["maxX"], b["maxY"]])
        rows.append(row)

    with ThreadPoolExecutor(8) as ex:
        metas = list(ex.map(lambda r: _meta_dates(r["meta_url"]), rows))
    for row, d in zip(rows, metas):
        row["dates"] = d
        row["ground_year"], row["ground_basis"] = _ground_year(d, row["map_year"])
        row["imprint_year"] = d.get("Imprint Year", row["map_year"])
    return rows


def select(rows: list[dict]) -> list[dict]:
    """One scan per (quad, scale, ground year), earliest imprint; only quads that overlap the scene (the city's blocks,
    and the grid beyond the county, DESIGN.md 7)."""
    scene = shapely.box(*config.SCENE_BBOX)
    keep = {}
    for r in rows:
        if not shapely.box(*r["bbox"]).intersects(scene):
            continue
        k = (r["quad"], r["scale"], r["ground_year"])
        if k not in keep or r["imprint_year"] < keep[k]["imprint_year"]:
            keep[k] = r
    return sorted(keep.values(), key=lambda r: (r["scale"], r["quad"], r["ground_year"]))


def fetch(m: dict, force: bool, record, stream_download) -> None:
    """Called from pipeline.fetch with its manifest helpers."""
    TOPO.mkdir(parents=True, exist_ok=True)
    if CATALOG.exists() and not force:
        cat = json.loads(CATALOG.read_text())
    else:
        print("topo: querying The National Map and reading scan metadata")
        cat = build_catalog()
        CATALOG.write_text(json.dumps(cat, indent=1))
        record(m, "topo_catalog", CATALOG, config.TNM_PRODUCTS, "USGS TNM Access API, Historical Topographic Maps, with FGDC metadata dates per scan.")
    sel = select(cat)
    total = sum(r["bytes"] for r in sel) / 1e6
    print(f"topo: {len(cat)} scans catalogued, {len(sel)} selected ({total:.0f} MB)")
    for r in sel:
        dest = TOPO / r["file"]
        key = f"topo:{r['file']}"
        if dest.exists() and not force and key in m:
            continue
        print(f"  {r['file']} (ground {r['ground_year']}, {r['ground_basis']})", flush=True)
        stream_download(r["url"], dest)
        record(m, key, dest, r["url"], f"USGS historical topo {r['quad']} 1:{r['scale']}, ground year {r['ground_year']} ({r['ground_basis']}). Public domain.")


# ---------------------------------------------------------------------------
# Measure
# ---------------------------------------------------------------------------

def _classify(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """rgb: (3, h, w) uint8. Returns (light, tint_score, dark) arrays."""
    r, g, b = (rgb[i].astype(np.int16) for i in range(3))
    lum = (r + g + b) // 3
    light = (lum >= config.TOPO_LIGHT_MIN_LUM) & (g >= config.TOPO_LIGHT_MIN_G)
    score = r - (g + b) // 2           # paper ~0-15, buff tint ~40-60, pink tint ~60-90, green/blue < 0
    dark = lum < config.TOPO_DARK_MAX_LUM
    return light, score, dark


def measure_sheet(path, sheet: dict, blocks: gpd.GeoDataFrame) -> pd.DataFrame:
    with rasterio.open(path) as src:
        f = config.TOPO_DOWNSAMPLE.get(sheet["scale"], 1)
        h, w = src.height // f, src.width // f
        rgb = src.read([1, 2, 3], out_shape=(3, h, w), resampling=Resampling.nearest)
        transform = src.transform * src.transform.scale(src.width / w, src.height / h)
        crs = src.crs
    neat = gpd.GeoSeries([shapely.box(*sheet["bbox"])], crs="EPSG:4267").to_crs(crs).iloc[0]
    bl = blocks.to_crs(crs)
    bl = bl[bl.intersects(neat)]
    if bl.empty:
        return pd.DataFrame()
    inside = shapely.area(shapely.intersection(bl.geometry.values, neat)) / shapely.area(bl.geometry.values)
    ids = features.rasterize(zip(bl.geometry.values, bl.block_id.values + 1), out_shape=(h, w), transform=transform,
                             fill=0, dtype="int32")
    neat_mask = features.rasterize([(neat, 1)], out_shape=(h, w), transform=transform, fill=0, dtype="uint8")
    ids[neat_mask == 0] = 0
    light, score, dark = _classify(rgb)
    n = int(blocks.block_id.max()) + 2
    flat = ids.ravel()
    cnt = np.bincount(flat, minlength=n)
    n_light = np.bincount(flat, weights=light.ravel(), minlength=n)
    n_dark = np.bincount(flat, weights=dark.ravel(), minlength=n)
    lscore = np.where(light, score, 0).ravel()
    # tint classes on light pixels: store counts per score band so thresholds can be chosen from the report
    bands = {}
    for name, lo, hi in config.TOPO_SCORE_BANDS:
        sel = (light & (score >= lo) & (score < hi)).ravel()
        bands[f"n_{name}"] = np.bincount(flat, weights=sel, minlength=n)
    bid = bl.block_id.values
    df = pd.DataFrame({
        "block_id": bid.astype("int32"), "quad": sheet["quad"], "scale": sheet["scale"], "file": sheet["file"],
        "ground_year": sheet["ground_year"], "ground_basis": sheet["ground_basis"],
        "inside_frac": inside.astype("float32"),
        "n_px": cnt[bid + 1].astype("int32"), "n_light": n_light[bid + 1].astype("int32"),
        "n_dark": n_dark[bid + 1].astype("int32"),
        "mean_score": (np.bincount(flat, weights=lscore, minlength=n)[bid + 1] / np.maximum(n_light[bid + 1], 1)).astype("float32"),
        **{k: v[bid + 1].astype("int32") for k, v in bands.items()},
    })
    return df


def _otsu(x: np.ndarray, bins: int = 64) -> tuple[float, float]:
    """Otsu threshold on x, and Ashman's D between the two classes (> 2 means clearly separated)."""
    lo, hi = np.percentile(x, [0.5, 99.5])
    hist, edges = np.histogram(np.clip(x, lo, hi), bins=bins, range=(lo, hi))
    mids = (edges[:-1] + edges[1:]) / 2
    w0 = np.cumsum(hist); w1 = w0[-1] - w0
    m0 = np.cumsum(hist * mids) / np.maximum(w0, 1)
    m1 = (np.sum(hist * mids) - np.cumsum(hist * mids)) / np.maximum(w1, 1)
    k = int(np.argmax(w0 * w1 * (m0 - m1) ** 2))
    t = float(edges[k + 1])
    a, b = x[x <= t], x[x > t]
    if len(a) < 5 or len(b) < 5:
        return t, 0.0
    d = np.sqrt(2) * abs(a.mean() - b.mean()) / np.sqrt(a.var() + b.var() + 1e-9)
    return t, float(d)


def classify(m: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Per-sheet thresholds. Returns (per block x sheet with `built`, per-sheet summary)."""
    m = m[(m.inside_frac >= config.TOPO_MIN_INSIDE) & (m.n_px >= config.TOPO_MIN_PX)].copy()
    m["metric"] = np.where(m.scale == 24000, m.mean_score, m.n_dark / m.n_px.clip(lower=1))
    rows = []
    m["built"] = False
    for f, g in m.groupby("file"):
        if len(g) < config.TOPO_MIN_BLOCKS_PER_SHEET:
            rows.append({"file": f, "quad": g.quad.iat[0], "scale": g.scale.iat[0], "ground_year": g.ground_year.iat[0],
                         "blocks": len(g), "threshold": np.nan, "ashman_d": np.nan, "built_share": np.nan, "used": False})
            continue
        t, d = _otsu(g.metric.values)
        used = d >= config.TOPO_MIN_ASHMAN_D
        if used:
            m.loc[g.index, "built"] = g.metric > t
        rows.append({"file": f, "quad": g.quad.iat[0], "scale": g.scale.iat[0], "ground_year": g.ground_year.iat[0],
                     "blocks": len(g), "threshold": round(t, 3), "ashman_d": round(d, 2),
                     "built_share": round(float((g.metric > t).mean()), 3), "used": bool(used)})
    sheets = pd.DataFrame(rows).sort_values(["scale", "quad", "ground_year"])
    used = set(sheets[sheets.used].file)
    return m[m.file.isin(used)], sheets


def first_seen(m: pd.DataFrame, scale: int) -> pd.DataFrame:
    """Per block: earliest ground year at which it reads as built on two consecutive sheets (or on the last sheet),
    the latest sheet year at which it was NOT yet built before that, and the year after which it stops reading as
    built (a candidate clearance: built, then unbuilt on every later sheet). Several sheets with the same ground year
    (two quads overlapping a block) are combined by majority."""
    s = (m[m.scale == scale].groupby(["block_id", "ground_year"]).built.mean() >= 0.5).reset_index().sort_values(["block_id", "ground_year"])
    out = []
    for bid, g in s.groupby("block_id"):
        yrs, built = g.ground_year.values, g.built.values
        first = np.nan; unbuilt_before = np.nan; cleared_after = np.nan
        for i in range(len(yrs)):
            if built[i] and (i == len(yrs) - 1 or built[i + 1]):
                first = yrs[i]
                unbuilt_before = yrs[i - 1] if i > 0 and not built[i - 1] else np.nan
                break
        if not np.isnan(first):
            k = np.where(built)[0].max()
            if k < len(yrs) - 1 and not built[k + 1:].any():
                cleared_after = yrs[k]
        out.append((bid, first, unbuilt_before, cleared_after, int(yrs.min()), int(yrs.max()), len(yrs)))
    return pd.DataFrame(out, columns=["block_id", "first_seen", "unbuilt_at", "cleared_after", "earliest_sheet", "latest_sheet", "n_sheets"])


def report(m: pd.DataFrame, sheets: pd.DataFrame, fs7: pd.DataFrame, fs15: pd.DataFrame) -> None:
    from .paths import ROOT
    rep = ROOT / "reports"
    blocks = gpd.read_parquet(SCENE / "blocks.parquet")
    lines = ["# USGS historical topo maps: built-up blocks by ground year", "",
             "Generated by `uv run pipeline topo`. Ground year = aerial photo year (7.5' sheets), else survey year "
             "(15' sheets), else the date on the map. Per-sheet threshold by Otsu on the block metric "
             "(7.5': mean tint score of light pixels; 15': share of black-ink pixels). A sheet is used only when its two "
             f"classes are separated (Ashman's D >= {config.TOPO_MIN_ASHMAN_D}).", "",
             "## Sheets", "", "| quad | scale | ground year | blocks | threshold | Ashman D | built share | used |",
             "|---|---|---|---|---|---|---|---|"]
    for r in sheets.itertuples():
        lines.append(f"| {r.quad} | 1:{r.scale} | {r.ground_year} | {r.blocks} | {r.threshold} | {r.ashman_d} | {r.built_share} | {'yes' if r.used else 'no'} |")

    t7 = fs7.rename(columns={"first_seen": "tint_first", "unbuilt_at": "tint_unbuilt_at", "cleared_after": "tint_cleared_after",
                             "earliest_sheet": "tint_earliest_sheet"})
    t15 = fs15.rename(columns={"first_seen": "ink_first", "unbuilt_at": "ink_unbuilt_at"})
    b = blocks[["block_id", "first_built", "area_sqft"]] \
        .merge(t7[["block_id", "tint_first", "tint_unbuilt_at", "tint_cleared_after", "tint_earliest_sheet"]], how="left") \
        .merge(t15[["block_id", "ink_first", "ink_unbuilt_at"]], how="left")
    # first_built in blocks.parquet may already include topo adjustments; keep the draft epoch for comparison
    if "first_built_draft" in blocks.columns:
        b["first_built"] = blocks["first_built_draft"].values
    b[[c for c in b.columns if c != "first_built"]].to_parquet(TOPO_FIRST)
    cl = b[b.tint_cleared_after.notna()]
    lines.extend(["", "## Blocks that stop reading as built (candidate clearances)", "",
                  "Built on a 7.5' sheet, then unbuilt on every later sheet. Counts by the last year seen built.", "",
                  "| last seen built | blocks |", "|---|---|"]
                 + [f"| {int(y)} | {n} |" for y, n in cl.groupby("tint_cleared_after").size().items()])

    def tab(col: str, cuts: list[int], title: str) -> None:
        lines.extend(["", f"## {title}", "", "Rows: draft extent epoch (`first_built` from builtup_extent_spec.yaml). "
                      "Columns: first ground year at which the block reads as built on the maps. Share of each row's blocks.", ""])
        lab = [f"<= {c}" for c in cuts] + ["later / never"]
        v = b[col].values
        cat = np.select([v <= c for c in cuts], lab[:-1], lab[-1])
        ct = pd.crosstab(b.first_built, cat, normalize="index").reindex(columns=lab, fill_value=0)
        n = b.groupby("first_built").size()
        lines.append("| draft epoch | blocks | " + " | ".join(lab) + " |")
        lines.append("|---|---|" + "---|" * len(lab))
        for ep, row in ct.iterrows():
            lines.append(f"| {ep} | {n[ep]} | " + " | ".join(f"{x:.2f}" for x in row.values) + " |")

    tab("ink_first", [1888, 1894, 1920, 1942], "15' sheets: streets opened (ink)")
    tab("tint_first", [1946, 1950, 1965, 1973, 1983], "7.5' sheets: built-up tint")
    (rep / "topo.md").write_text("\n".join(lines) + "\n")
    print(f"wrote {rep / 'topo.md'}")

    # contact sheet: blocks coloured by built/not on each ground-year group
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    groups = [("15'", 1888, (1886, 1888)), ("15'", 1894, (1894, 1899)), ("15'", 1940, (1920, 1942)),
              ("7.5'", 1946, (1940, 1950)), ("7.5'", 1965, (1965, 1965)), ("7.5'", 1973, (1973, 1973)),
              ("7.5'", 1982, (1981, 1983)), ("7.5'", 1990, (1990, 1999))]
    fig, axes = plt.subplots(2, 4, figsize=(20, 11))
    for ax, (ser, label, (y0, y1)) in zip(axes.ravel(), groups):
        sc = 62500 if ser == "15'" else 24000
        s = m[(m.scale == sc) & m.ground_year.between(y0, y1)].groupby("block_id").built.max()
        g = blocks.merge(s.rename("built").reset_index(), how="left")
        g["c"] = np.where(g.built.isna(), 0, np.where(g.built.fillna(False).astype(bool), 2, 1))
        cmap = matplotlib.colors.ListedColormap(["#eeeeee", "#c8d0b8", "#b5452f"])
        g.plot(column="c", cmap=cmap, vmin=0, vmax=2, ax=ax, linewidth=0)
        ax.set_title(f"{label} ({ser} sheets, ground {y0}-{y1})"); ax.set_axis_off()
    fig.suptitle("Blocks read as built (red) / not built (green) / no sheet (grey)")
    fig.tight_layout()
    fig.savefig(rep / "topo_contact.png", dpi=80)
    print(f"wrote {rep / 'topo_contact.png'}")


def available() -> bool:
    return OUT.exists() or (CATALOG.exists() and any(TOPO.glob("*.tif")))


def _blocks_fingerprint() -> str:
    b = pd.read_parquet(SCENE / "blocks.parquet", columns=["block_id", "area_sqft"])
    return f"{len(b)}:{b.area_sqft.sum():.0f}"


def run() -> None:
    fp_file = OUT.with_suffix(".fingerprint")
    fp = _blocks_fingerprint()
    sheets_now = sorted(p.name for p in TOPO.glob("*.tif"))
    key = fp + "|" + ",".join(sheets_now)
    if OUT.exists() and fp_file.exists() and fp_file.read_text() == key and not config.TOPO_REMEASURE:
        m = pd.read_parquet(OUT)
        print(f"topo: blocks and sheets unchanged; using cached measurements in {OUT.name}")
    elif OUT.exists() and not sheets_now:
        m = carried(pd.read_parquet(OUT), fp_file.read_text().split("|")[0] == fp if fp_file.exists() else False)
    else:
        m = measure_all()
        fp_file.write_text(key)
    mc, sheets = classify(m)
    print(sheets.to_string(index=False))
    fs7, fs15 = first_seen(mc, 24000), first_seen(mc, 62500)
    report(mc, sheets, fs7, fs15)
    run_cells()


def carried(m: pd.DataFrame, same: bool) -> pd.DataFrame:
    """The build inputs' measurements, made on the blocks of the day (`topo_blocks_at.parquet` has a point in each), for
    the blocks there are now: each takes the measurements of the point that lies in it."""
    if same:
        print("topo: the build inputs' measurements, on the same blocks")
        return m
    at = pd.read_parquet(SCENE / "topo_blocks_at.parquet")
    now = gpd.read_parquet(SCENE / "blocks.parquet")[["block_id", "geometry"]]
    pi, bi = shapely.STRtree(now.geometry.values).query(shapely.points(at.x, at.y), predicate="within")
    new = pd.Series(now.block_id.values[bi], index=at.block_id.values[pi])
    new = new[~new.index.duplicated() & ~new.duplicated().values]
    m = m[m.block_id.isin(new.index)].copy()
    m["block_id"] = m.block_id.map(new)
    print(f"topo: the build inputs' measurements carried to {len(new):,} of {len(now):,} blocks")
    return m


def measure_all() -> pd.DataFrame:
    t0 = time.time()
    cat = json.loads(CATALOG.read_text())
    blocks = gpd.read_parquet(SCENE / "blocks.parquet")[["block_id", "geometry"]]
    sheets = [s for s in cat if (TOPO / s["file"]).exists()]
    print(f"topo: measuring {len(sheets)} sheets against {len(blocks)} blocks")
    out = []
    for s in sheets:
        df = measure_sheet(TOPO / s["file"], s, blocks)
        print(f"  {s['quad']:<13} 1:{s['scale']:<6} ground {s['ground_year']} ({s['ground_basis']}): {len(df)} blocks ({time.time()-t0:.0f}s)", flush=True)
        if len(df):
            out.append(df)
    res = pd.concat(out, ignore_index=True)
    res.to_parquet(OUT)
    print(f"wrote {OUT} ({len(res)} rows)")
    return res


# ---------------------------------------------------------------------------
# Towns beyond the county (DESIGN.md 7): the same measure on a square grid outside today's city limits
# ---------------------------------------------------------------------------

def cell_grid() -> gpd.GeoDataFrame:
    """TOPO_CELL_M squares over the scene whose centre lies outside the city limits and off the main water bodies.
    `block_id` is the cell's id, so the block measure and classifier take the cells unchanged."""
    from .network import load_tiger_water
    s = config.TOPO_CELL_M / config.FT_TO_M   # CRS_WORK is in feet
    x0, y0, x1, y1 = gpd.GeoSeries([shapely.box(*config.SCENE_BBOX)], crs="EPSG:4326").to_crs(config.CRS_WORK).total_bounds
    xs, ys = np.arange(x0, x1, s), np.arange(y0, y1, s)
    gx, gy = np.meshgrid(xs, ys)
    gx, gy = gx.ravel(), gy.ravel()
    centres = shapely.points(gx + s / 2, gy + s / 2)
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_WORK).geometry.union_all()
    water = load_tiger_water().to_crs(config.CRS_WORK)
    water = water[water.geometry.area * config.FT_TO_M ** 2 >= config.SHORELINE_MAIN_WATER_KM2 * 1e6].geometry.union_all()
    shapely.prepare(city); shapely.prepare(water)
    keep = ~shapely.contains(city, centres) & ~shapely.contains(water, centres)
    geom = shapely.box(gx[keep], gy[keep], gx[keep] + s, gy[keep] + s)
    row, col = np.divmod(np.flatnonzero(keep), len(xs))
    return gpd.GeoDataFrame({"block_id": np.arange(int(keep.sum()), dtype="int64"), "row": row.astype("int32"),
                             "col": col.astype("int32")}, geometry=geom, crs=config.CRS_WORK)


def classify_cells(m: pd.DataFrame, grid: gpd.GeoDataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Per-sheet thresholds on the cells, as `classify` does for blocks, with three changes for open country: a 7.5'
    sheet is thresholded on the cells that are not green or water (mean tint score >= 0) and used only if its threshold
    lies above the paper band (TOPO_CELL_MIN_TINT); 15' sheets need TOPO_CELL_MIN_ASHMAN_D_15; and a cell reads as built
    on a sheet only if TOPO_CELL_MIN_NEIGHBOURS of its 8 neighbours do too (# heuristic)."""
    m = m[(m.inside_frac >= config.TOPO_CELL_MIN_INSIDE) & (m.n_px >= config.TOPO_MIN_PX)].copy()
    m["metric"] = np.where(m.scale == 24000, m.mean_score, m.n_dark / m.n_px.clip(lower=1))
    rc = grid.set_index("block_id")[["row", "col"]]
    shape = (int(rc.row.max()) + 1, int(rc.col.max()) + 1)
    m["built"] = False
    rows = []
    for f, g in m.groupby("file"):
        tint = g.scale.iat[0] == 24000
        pool = g[g.metric >= 0] if tint else g
        t, d = _otsu(pool.metric.values) if len(pool) >= config.TOPO_MIN_BLOCKS_PER_SHEET else (np.nan, 0.0)
        used = d >= (config.TOPO_MIN_ASHMAN_D if tint else config.TOPO_CELL_MIN_ASHMAN_D_15) and (not tint or t >= config.TOPO_CELL_MIN_TINT)
        share = np.nan
        if used:
            b = (g.metric > t).values
            r, c = rc.row.reindex(g.block_id).values, rc.col.reindex(g.block_id).values
            a = np.zeros((shape[0] + 2, shape[1] + 2), dtype="int8")
            a[r[b] + 1, c[b] + 1] = 1
            nb = sum(np.roll(np.roll(a, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dy or dx)
            m.loc[g.index, "built"] = b & (nb[r + 1, c + 1] >= config.TOPO_CELL_MIN_NEIGHBOURS)
            share = float(m.loc[g.index, "built"].mean())
        rows.append({"file": f, "quad": g.quad.iat[0], "scale": g.scale.iat[0], "ground_year": g.ground_year.iat[0],
                     "blocks": len(g), "threshold": round(t, 3), "ashman_d": round(d, 2),
                     "built_share": round(share, 3) if used else np.nan, "used": bool(used)})
    sheets = pd.DataFrame(rows).sort_values(["scale", "quad", "ground_year"])
    return m[m.file.isin(set(sheets[sheets.used].file))], sheets


def cells_first(mc: pd.DataFrame) -> pd.DataFrame:
    """Per cell: the first ground year at which it reads as built on two consecutive sheets of either series, the latest
    sheet before that on which it did not, and whether it was built already on the earliest sheet that covers it
    (`early`: no start is known, confidence 0). A cell built only on the last sheet is not counted: the latest sheets
    are printed differently and read as built far more widely than the ones before them. Ink on the 15' sheets says
    "streets opened", which is weaker than built up, and outside the city it also catches farmhouses and works: it
    counts only in cells that some 7.5' sheet tints (# heuristic)."""
    s = mc.groupby(["block_id", "scale", "ground_year"]).built.mean().ge(0.5).reset_index()
    tinted = set(s.loc[(s.scale == 24000) & s.built, "block_id"])
    s = s[(s.scale == 24000) | s.block_id.isin(tinted)]
    s = s.groupby(["block_id", "ground_year"]).built.max().reset_index().sort_values(["block_id", "ground_year"])
    out = []
    for cid, g in s.groupby("block_id", sort=False):
        if cid not in tinted:
            continue
        yrs, built = g.ground_year.values, g.built.values
        for i in range(len(yrs) - 1):
            if built[i] and built[i + 1]:
                unbuilt = yrs[i - 1] if i > 0 else np.nan
                out.append((cid, int(yrs[i]), unbuilt, i == 0, int(yrs.min()), len(yrs)))
                break
    return pd.DataFrame(out, columns=["block_id", "first_seen", "unbuilt_at", "early", "earliest_sheet", "n_sheets"])


def run_cells() -> None:
    """Measure the grid beyond the county on every sheet (cached on the sheets and the grid's settings), threshold each
    sheet on its own cells, and write data/scene/topo_cells.parquet and reports/topo_cells.md."""
    from .paths import ROOT
    meas = SCENE / "topo_cells_measure.parquet"
    fp_file = meas.with_suffix(".fingerprint")
    sheets_now = sorted(p.name for p in TOPO.glob("*.tif"))
    key = f"{config.TOPO_CELL_M}|{config.SCENE_BBOX}|" + ",".join(sheets_now)
    grid = cell_grid()
    if meas.exists() and (not sheets_now or fp_file.exists() and fp_file.read_text() == key) and not config.TOPO_REMEASURE:
        m = pd.read_parquet(meas)
        print(f"topo cells: sheets unchanged; using cached measurements in {meas.name}")
    else:
        t0 = time.time()
        cat = json.loads(CATALOG.read_text())
        out = []
        for s in (s for s in cat if (TOPO / s["file"]).exists()):
            df = measure_sheet(TOPO / s["file"], s, grid)
            print(f"  cells: {s['quad']:<13} 1:{s['scale']:<6} ground {s['ground_year']}: {len(df)} cells ({time.time()-t0:.0f}s)", flush=True)
            if len(df):
                out.append(df)
        m = pd.concat(out, ignore_index=True)
        m.to_parquet(meas)
        fp_file.write_text(key)
    mc, sheets = classify_cells(m, grid)
    first = cells_first(mc)
    cells = grid.merge(first, on="block_id")
    cells.rename(columns={"block_id": "cell_id"}).to_parquet(SCENE / "topo_cells.parquet")

    lines = ["# USGS historical topo maps: town beyond the county", "",
             "Generated by `uv run pipeline topo`. The sheets of `reports/topo.md`, measured on a "
             f"{config.TOPO_CELL_M:.0f} m grid outside today's city limits and off the main water bodies, each sheet "
             "thresholded on its own cells. A cell is town from the first sheet on which it reads as built on two "
             "consecutive sheets; ink on the 15' sheets counts only in cells that a 7.5' sheet tints (DESIGN.md 7). "
             "A 7.5' sheet is thresholded on cells that are not green or water and used only if its threshold lies above "
             f"the paper band ({config.TOPO_CELL_MIN_TINT:g}); a 15' sheet needs Ashman's D >= "
             f"{config.TOPO_CELL_MIN_ASHMAN_D_15}; a cell reads as built on a sheet only if "
             f"{config.TOPO_CELL_MIN_NEIGHBOURS} of its 8 neighbours do too. Built share is after that filter. "
             f"A cell already built on the earliest sheet that covers it has no known start: it eases in over the "
             f"{config.TOPO_CELL_EARLY_EASE_Y} years before that sheet and has confidence 0.", "",
             f"Cells on the grid: {len(grid)}. Town at some date: {len(cells)} ({len(cells) / max(len(grid), 1):.1%}); "
             f"of these, built on the earliest sheet: {int(cells.early.sum())}.", "",
             "## Sheets", "", "| quad | scale | ground year | cells | threshold | Ashman D | built share | used |",
             "|---|---|---|---|---|---|---|---|"]
    for r in sheets.itertuples():
        lines.append(f"| {r.quad} | 1:{r.scale} | {r.ground_year} | {r.blocks} | {r.threshold} | {r.ashman_d} | {r.built_share} | {'yes' if r.used else 'no'} |")
    lines.extend(["", "## Cells by first year seen as town", "", "| first seen | cells | of which earliest sheet |", "|---|---|---|"]
                 + [f"| {int(y)} | {len(g)} | {int(g.early.sum())} |" for y, g in cells.groupby("first_seen")])
    rep = ROOT / "reports"
    (rep / "topo_cells.md").write_text("\n".join(lines) + "\n")

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(11, 11))
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_WORK)
    city.boundary.plot(ax=ax, color="black", linewidth=0.6)
    if len(cells):
        cells.plot(column="first_seen", cmap="viridis", legend=True, ax=ax, linewidth=0)
        cells[cells.early].boundary.plot(ax=ax, color="red", linewidth=0.15)
    ax.set_title("Town beyond the county: first ground year (red outline: built on the earliest sheet)")
    ax.set_axis_off()
    fig.tight_layout()
    fig.savefig(rep / "topo_cells.png", dpi=80)
    print(f"topo cells: {len(cells)} of {len(grid)} cells town at some date ({int(cells.early.sum())} on the earliest sheet); "
          f"wrote {rep / 'topo_cells.md'}")
