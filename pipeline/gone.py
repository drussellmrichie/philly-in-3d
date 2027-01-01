"""Footprints in the City's present layer that no longer stand (DESIGN.md 6.1, 6.2 rule 9; reports/gone_footprints.md).

The City's building footprint layer keeps some outlines after the building is demolished: a vacant lot can still carry
one. This step finds them and gives each an end year, so that today's city shows no building on a vacant lot.

Evidence, cheapest first:
1. The City's LiDAR survey of April 2025 (config.MISSING_SURVEY_YEAR), gridded city-wide at one metre by
   `tools/make_tree_heights.py` (data/raw/trees_city2025: the height above the ground of the highest building point,
   class 6, and of the highest tree point, class 5, in each cell). For each footprint, shrunk by GONE_INSET_M so that a
   neighbour's wall does not reach into it, `measure` counts its cells, the cells with a building point at least
   GONE_ROOF_MIN_M above the ground, and the cells with a tree point. A footprint whose cells carry almost no building
   points (GONE_MAX_ROOF_SHARE) stood on bare ground or under trees when the survey was flown.
2. L&I's completed demolitions (data/raw/footprint_vintages/demolitions.csv, the `demolitions` table on the Carto SQL
   API; full, major, and City demolitions, 2007 on), matched to a footprint by OPA account number through the assessor's
   parcel points, or by the demolition's address point falling inside the footprint.
3. The assessor's record of the parcel: vacant land (category "VACANT LAND"), which corroborates but never decides.

Rules (parameters in config, `# heuristic`):
- gone, LiDAR: measurable (at least GONE_MIN_CELLS cells), roof share under GONE_MAX_ROOF_SHARE, and tree share under
  GONE_MAX_TREE_SHARE (a footprint mostly under trees may be a building the survey could not see through branches).
- gone, permit: a completed full demolition after the footprint layer's source date, matched to the footprint, with
  the LiDAR not showing a roof over most of it (roof share under GONE_PERMIT_MAX_ROOF_SHARE; a new building on the lot
  would have a roof, and keeps the City's outline only if it is the new one).
- gone, tank: a round outline (`plain_walls.is_round`) with no height in the City's layer, where the survey has a hole or
  no roof: a storage tank's empty base, or an open basin. All those the rule ends were looked at on the City's 2025
  orthophotos, and none is a building. So with a tank lying on its side (`plain_walls.lying`) that stands wholly in a hole of
  the survey: the refinery's, all taken away.
- gone, photo: an outline the rules leave uncertain or cannot measure, looked at on the City's 2025 aerial photo and found empty
  or with a newer building across it (data/manual/building_review.yaml, `what: gone` or `replaced`; docs/height_check.md), unless its record or a permit is newer than the survey.
- uncertain (stays standing, listed with confidence 0): a footprint with no roof but mostly under trees, or too small
  to measure, or with a roof share between the two thresholds.
- uncertain (as above): a roofless outline of GONE_LIDAR_ALONE_MAX_M2 or more that the City's records do not also show
  empty (the survey's ground filter can take a large low flat roof for ground), and one in a cemetery (mausoleums).
- uncertain (as above): a footprint whose assessor year, recorded and not estimated, falls after the outlines were last
  redrawn (GONE_DEMO_AFTER) and after any matched demolition: the outline may be a new building not yet up in the survey.
- standing: everything else. A small shed or garage whose cells show a roof stands like any building.

End year: the demolition's completion date when one matches; otherwise the survey's date (config.MISSING_SURVEY_YEAR),
so the building has faded out by the survey (the scene's fade runs over the 1.5 years before an end). No earlier date is
researched.

    uv run pipeline gone                       # after `buildings`: data/scene/gone.parquet and reports/gone_footprints.md
"""
from __future__ import annotations

import time
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config, plain_walls, traced_buildings
from .paths import RAW, REPORTS, SCENE

GRID = RAW / "trees_city2025"
DEMOLITIONS = RAW / "footprint_vintages" / "demolitions.csv"
MEASURE = SCENE / "gone_lidar.parquet"     # per-footprint LiDAR counts, keyed by bin (a cache)
OUT = SCENE / "gone.parquet"              # the decision per footprint: bin, cls, end, conf, evidence
REPORT = REPORTS / "gone_footprints.md"
CSV = REPORTS / "gone_footprints.csv"

CLASSES = ("gone_permit", "gone_permit_after_survey", "gone_lidar", "gone_photo", "gone_tank", "uncertain_trees", "uncertain_local",
           "uncertain_large", "uncertain_cemetery", "uncertain_partial", "uncertain_permit", "uncertain_new", "unmeasured", "pier", "standing")
BY_SURVEY = ("gone_lidar", "gone_photo", "gone_tank")      # end at the survey's date


# ---------------------------------------------------------------------------------------------------------- measuring
def _tile_stats(f: Path, fp: gpd.GeoDataFrame, n: int) -> tuple[np.ndarray, ...] | None:
    from affine import Affine
    from rasterio.features import rasterize
    g = np.load(f)
    c, x0, y0 = float(g["cell_ft"]), float(g["x0_ft"]), float(g["y0_ft"])
    roof = np.flipud(g["roof"]).astype(np.float32) * float(g["roof_step_m"])     # row 0 north
    tree = np.flipud(g["h"]).astype(np.float32) * float(g["step_m"])
    size = roof.shape[0]
    box = shapely.box(x0, y0, x0 + size * c, y0 + size * c)
    idx = fp.sindex.query(box, predicate="intersects")
    if not len(idx):
        return None
    tf = Affine(c, 0.0, x0, 0.0, -c, y0 + size * c)
    geoms = fp.geometry.values[idx]
    lab = rasterize(((geom, int(i) + 1) for geom, i in zip(geoms, idx)), out_shape=roof.shape, transform=tf, fill=0,
                    dtype="int32").ravel()
    m = lab > 0
    lab = lab[m] - 1
    is_roof = roof.ravel()[m] >= config.GONE_ROOF_MIN_M
    is_tree = tree.ravel()[m] >= config.GONE_TREE_MIN_M
    # cells far from any roof or tree point lie in a hole of the grid (a survey file on the server is short, and its
    # missing points are a block of the tile), not on bare ground; the hole is then grown back by the same reach, so
    # that it runs to its edge (a closing of the cells with data)
    from scipy import ndimage
    reach = config.GONE_DATA_REACH_M / (c * config.FT_TO_M)
    core = ndimage.distance_transform_edt((roof <= 0) & (tree <= 0)) > reach
    void = (ndimage.distance_transform_edt(~core) <= reach).ravel()[m] if core.any() else np.zeros(int(m.sum()), bool)
    cells = np.bincount(lab, minlength=n)
    roofs = np.bincount(lab, weights=is_roof, minlength=n)
    trees = np.bincount(lab, weights=is_tree & ~is_roof, minlength=n)
    hsum = np.bincount(lab, weights=np.where(is_roof, roof.ravel()[m], 0.0), minlength=n)
    voids = np.bincount(lab, weights=void, minlength=n)
    return cells, roofs, trees, hsum, voids


def measure(b: gpd.GeoDataFrame) -> pd.DataFrame:
    """Per footprint (bin): cells, roof cells, tree cells (tree points and no roof), and the mean roof height (m)."""
    inset = config.GONE_INSET_M / config.FT_TO_M
    shrunk = shapely.buffer(b.geometry.values, -inset)
    small = shapely.is_empty(shrunk) | (shapely.area(shrunk) < (2.0 / config.FT_TO_M) ** 2)
    shrunk[small] = b.geometry.values[small]          # too thin to shrink: measure it whole
    fp = gpd.GeoDataFrame({"i": np.arange(len(b))}, geometry=shrunk, crs=config.CRS_WORK)
    n = len(fp)
    acc = [np.zeros(n) for _ in range(5)]
    files = sorted(GRID.glob("*.npz"))
    if not files:
        raise SystemExit(f"no LiDAR grid in {GRID}: run `uv run --group lidar python tools/make_tree_heights.py fetch`")
    t0 = time.time()
    for k, f in enumerate(files):
        r = _tile_stats(f, fp, n)
        if r is not None:
            for a, v in zip(acc, r):
                a += v
        if (k + 1) % 200 == 0:
            print(f"  measured {k + 1}/{len(files)} tiles ({time.time() - t0:.0f}s)")
    cells, roofs, trees, hsum, voids = acc
    return pd.DataFrame({
        "bin": b["bin"].astype(str).values, "cells": cells.astype("int32"), "roof_cells": roofs.astype("int32"),
        "tree_cells": trees.astype("int32"), "void_cells": voids.astype("int32"),
        "roof_mean_m": np.where(roofs > 0, hsum / np.maximum(roofs, 1), np.nan).astype("float32"),
        "inset": ~small,
    })


def measured(b: gpd.GeoDataFrame, force: bool = False) -> pd.DataFrame:
    """The cached measures, remade when the set of footprints or the grid changed."""
    key = f"{len(b)}:{pd.util.hash_pandas_object(b['bin'].astype(str), index=False).sum() % (1 << 61)}:" \
          f"{len(list(GRID.glob('*.npz')))}:{config.GONE_INSET_M}:{config.GONE_ROOF_MIN_M}:{config.GONE_TREE_MIN_M}:" \
          f"{config.GONE_DATA_REACH_M}:closed"
    import pyarrow as pa
    import pyarrow.parquet as pq
    if MEASURE.exists() and not force:
        if (pq.read_schema(MEASURE).metadata or {}).get(b"gone_key", b"").decode() == key:
            return pd.read_parquet(MEASURE)
    print(f"measuring {len(b):,} footprints against the 2025 LiDAR grid ({GRID.name})")
    m = measure(b)
    t = pa.Table.from_pandas(m, preserve_index=False)
    t = t.replace_schema_metadata({**(t.schema.metadata or {}), b"gone_key": key.encode()})
    pq.write_table(t, MEASURE)
    return m


# -------------------------------------------------------------------------------------------------------- demolitions
def demolitions() -> pd.DataFrame:
    """L&I's completed demolitions that take a whole building down (config.GONE_DEMO_KINDS), with the decimal year of
    completion."""
    if not DEMOLITIONS.exists():
        print(f"WARN no demolitions table at {DEMOLITIONS} (`uv run pipeline fetch --only vintages`)")
        return pd.DataFrame(columns=["opa_account_num", "address", "typeofwork", "lng", "lat", "done"])
    d = pd.read_csv(DEMOLITIONS, dtype={"opa_account_num": str})
    d = d[d["status"].fillna("").str.upper().eq("COMPLETED") & d["completed_date"].notna()].copy()
    d = d[d["typeofwork"].fillna("").str.upper().isin(config.GONE_DEMO_KINDS)]
    t = pd.to_datetime(d["completed_date"], utc=True, errors="coerce")
    d = d[t.notna()].copy()
    t = t[t.notna()]
    d["done"] = t.dt.year + (t.dt.dayofyear - 1) / 365.25
    d["opa_account_num"] = d["opa_account_num"].fillna("").str.strip().str.zfill(9)
    return d


def match_demolitions(b: gpd.GeoDataFrame, d: pd.DataFrame) -> pd.DataFrame:
    """The latest completed demolition matched to each footprint: by the demolition's point inside the footprint, or
    by its OPA account's parcel point inside the footprint."""
    if d.empty:
        return pd.DataFrame(columns=["bin", "done", "demo_address", "demo_kind", "demo_how"])
    fp = gpd.GeoDataFrame({"bin": b["bin"].astype(str).values}, geometry=b.geometry.values, crs=config.CRS_WORK)
    rows = []
    pts = d[d["lng"].notna() & d["lat"].notna()]
    g = gpd.GeoDataFrame(pts, geometry=gpd.points_from_xy(pts["lng"], pts["lat"]), crs="EPSG:4326").to_crs(config.CRS_WORK)
    j = gpd.sjoin(g, fp, predicate="within", how="inner")
    rows.append(j.assign(demo_how="point")[["bin", "done", "address", "typeofwork", "demo_how"]])
    opa = pd.read_csv(RAW / "opa_properties.csv", dtype=str, usecols=["parcel_number", "lat", "lng"], low_memory=False)
    opa = opa[opa["lat"].notna() & opa["lng"].notna()]
    opa["parcel_number"] = opa["parcel_number"].str.strip().str.zfill(9)
    o = opa.merge(d[["opa_account_num", "done", "address", "typeofwork"]], left_on="parcel_number",
                  right_on="opa_account_num")
    if len(o):
        og = gpd.GeoDataFrame(o, geometry=gpd.points_from_xy(o["lng"].astype(float), o["lat"].astype(float)),
                              crs="EPSG:4326").to_crs(config.CRS_WORK)
        jo = gpd.sjoin(og, fp, predicate="within", how="inner")
        rows.append(jo.assign(demo_how="parcel")[["bin", "done", "address", "typeofwork", "demo_how"]])
    m = pd.concat(rows, ignore_index=True).sort_values("done").drop_duplicates("bin", keep="last")
    return m.rename(columns={"address": "demo_address", "typeofwork": "demo_kind"})


# ------------------------------------------------------------------------------------------------------------ parcels
def parcels(b: gpd.GeoDataFrame) -> pd.DataFrame:
    """The assessor's parcel points inside each footprint: how many, how many are vacant land (and of those, how many
    have no year built, which `pipeline buildings` leaves out of the join), and how many are parking."""
    cols = ["parcel_number", "lat", "lng", "category_code_description", "building_code_description", "year_built"]
    opa = pd.read_csv(RAW / "opa_properties.csv", dtype=str, usecols=cols, low_memory=False)
    opa = opa[opa["lat"].notna() & opa["lng"].notna()]
    cat = opa["category_code_description"].fillna("").str.upper()
    bld = opa["building_code_description"].fillna("").str.upper()
    yb = pd.to_numeric(opa["year_built"], errors="coerce")
    g = gpd.GeoDataFrame({"vacant": cat.str.contains("VACANT").to_numpy(),
                          "vacant_noyear": (cat.str.contains("VACANT") & ~(yb >= 1640)).to_numpy(),
                          "parking": bld.str.contains("PARKING").to_numpy()},
                         geometry=gpd.points_from_xy(opa["lng"].astype(float), opa["lat"].astype(float)),
                         crs="EPSG:4326").to_crs(config.CRS_WORK)
    fp = gpd.GeoDataFrame({"bin": b["bin"].astype(str).values}, geometry=b.geometry.values, crs=config.CRS_WORK)
    j = gpd.sjoin(g, fp, predicate="within", how="inner")
    out = j.groupby("bin").agg(opa_pts=("vacant", "size"), opa_vacant=("vacant", "sum"),
                               opa_vacant_noyear=("vacant_noyear", "sum"), opa_parking=("parking", "sum"))
    return out.astype("int32").reset_index()


def in_cemetery(xy: np.ndarray) -> np.ndarray:
    """Whether each point lies in a cemetery OpenStreetMap maps (data/raw/osm_cemeteries.parquet)."""
    p = RAW / "osm_cemeteries.parquet"
    if not p.exists():
        return np.zeros(len(xy), bool)
    c = gpd.read_parquet(p).to_crs(config.CRS_WORK)
    c = c[c.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    pts = shapely.points(xy[:, 0], xy[:, 1])
    hit = np.zeros(len(xy), bool)
    i, _ = shapely.STRtree(c.geometry.values).query(pts, predicate="within")
    hit[i] = True
    return hit


# ----------------------------------------------------------------------------------------------------------- deciding
def local_roof_rate(m: pd.DataFrame, xy: np.ndarray, measurable: np.ndarray) -> np.ndarray:
    """For each footprint, the share of its GONE_LOCAL_K nearest measurable neighbours whose cells are mostly roof. Low
    where the survey's building class is missing or the grid has a hole the reach rule did not catch."""
    from scipy.spatial import cKDTree
    out = np.full(len(m), np.nan)
    if measurable.sum() <= config.GONE_LOCAL_K:
        return out
    roofy = (m["roof_cells"].to_numpy(float) / np.maximum(m["cells"].to_numpy(float), 1) >= 0.5)[measurable]
    _, idx = cKDTree(xy[measurable]).query(xy, k=config.GONE_LOCAL_K + 1)
    nb = roofy[idx]
    # a measurable footprint is its own nearest neighbour: leave it out
    return np.where(measurable, nb[:, 1:].mean(1), nb[:, :-1].mean(1))


def classify(m: pd.DataFrame) -> pd.Series:
    """Evidence class per footprint (CLASSES) from the LiDAR counts, the neighbourhood, and any matched demolition."""
    cells = m["cells"].to_numpy(float)
    roof = m["roof_cells"].to_numpy(float) / np.maximum(cells, 1)
    tree = m["tree_cells"].to_numpy(float) / np.maximum(cells, 1)
    covered = 1 - m["void_cells"].to_numpy(float) / np.maximum(cells, 1)
    done = m["done"].to_numpy(float) if "done" in m else np.full(len(m), np.nan)
    pier = m["pier"].to_numpy(bool) if "pier" in m else np.zeros(len(m), bool)
    local = m["local"].to_numpy(float) if "local" in m else np.ones(len(m))
    ok = (cells >= config.GONE_MIN_CELLS) & (covered >= config.GONE_MIN_COVERED)
    cls = np.full(len(m), "standing", dtype=object)
    cls[~ok] = "unmeasured"
    bare = ok & (roof < config.GONE_MAX_ROOF_SHARE)
    cls[ok & (roof >= config.GONE_MAX_ROOF_SHARE) & (roof < config.GONE_PARTIAL_ROOF_SHARE)] = "uncertain_partial"
    cls[bare] = "gone_lidar"
    cls[bare & (tree >= config.GONE_MAX_TREE_SHARE)] = "uncertain_trees"
    cls[bare & ~(local >= config.GONE_MIN_LOCAL_ROOF)] = "uncertain_local"
    # the survey's ground filter can take a large low flat roof for ground, leaving no points over it of any class: a
    # large outline is ended on the survey's word only when the City's records know no building there either (a
    # vacant-land or parking parcel point inside, or no parcel and no height in the City's layer)
    area = m["area_m2"].fillna(0).to_numpy(float) if "area_m2" in m else np.zeros(len(m))
    rec = ((m["opa_vacant"].to_numpy(float) > 0) | (m["opa_parking"].to_numpy(float) > 0)
           | ((m["opa_pts"].to_numpy(float) == 0) & (m["height_src"].eq("default").to_numpy()))
           if {"opa_vacant", "opa_parking", "opa_pts", "height_src"} <= set(m.columns) else np.ones(len(m), bool))
    cls[(cls == "gone_lidar") & (area >= config.GONE_LIDAR_ALONE_MAX_M2) & ~rec] = "uncertain_large"
    # mausoleums and vaults: small stone roofs the survey often leaves unclassed
    cem = m["cemetery"].fillna(False).to_numpy(bool) if "cemetery" in m else np.zeros(len(m), bool)
    cls[(cls == "gone_lidar") & cem] = "uncertain_cemetery"
    # a round outline without a height is a tank's bare base or an open basin (the refinery's stand in holes of the survey)
    if {"round", "height_src"} <= set(m.columns):
        empty = m["round"].to_numpy(bool) & m["height_src"].eq("default").to_numpy()
        cls[empty & np.isin(cls, ["unmeasured", "uncertain_local", "uncertain_large"])] = "gone_tank"
    if "lying" in m:
        cls[m["lying"].to_numpy(bool) & (cells > 0) & (covered == 0)] = "gone_tank"
    # a recorded demolition decides when the survey shows no roof over most of the footprint, whatever the trees
    has = np.isfinite(done)
    cls[has & ok & (roof < config.GONE_PERMIT_MAX_ROOF_SHARE)] = "gone_permit"
    # a demolition completed after the survey was flown: the survey still shows the building, the record does not
    # it alone decides only for a whole building's demolition (not "major") on a footprint holding at most one parcel
    after = has & (done > config.MISSING_SURVEY_YEAR)
    kind = m["demo_kind"].fillna("").str.upper().to_numpy() if "demo_kind" in m else np.full(len(m), "")
    pts = m["opa_pts"].to_numpy(float) if "opa_pts" in m else np.zeros(len(m))
    whole = np.isin(kind, config.GONE_DEMO_WHOLE) & (pts <= 1)
    cls[after & whole] = "gone_permit_after_survey"
    cls[after & ~whole & (cls != "gone_permit")] = "uncertain_permit"
    # the assessor records the lot's building as built since the outlines were last redrawn: the outline may be that
    # new building, drawn before or while it went up (the survey saw an empty or cleared lot), unless the recorded
    # demolition came after it
    year = m["year"].to_numpy(float) if "year" in m else np.full(len(m), np.nan)
    est = m["is_est"].to_numpy(bool) if "is_est" in m else np.ones(len(m), bool)
    new = ~est & (year >= config.GONE_DEMO_AFTER) & ~(done > year)
    cls[new & np.isin(cls, ["gone_lidar", "gone_permit", "gone_permit_after_survey"])] = "uncertain_new"
    cls[pier] = "pier"
    return pd.Series(cls, index=m.index)


def seen_empty(m: pd.DataFrame) -> pd.Series:
    """The outlines a reader found empty on the 2025 photo, or with a newer building across them, that no rule ends and no record dates after the survey."""
    from .roof_levels import listed
    year = m["year"] if "year" in m else pd.Series(np.nan, index=m.index)
    return m["bin"].astype(str).isin(listed("gone", "replaced")) & ~m["cls"].str.startswith("gone") & ~(year >= config.MISSING_SURVEY_YEAR)


def decide(b: gpd.GeoDataFrame, force: bool = False) -> pd.DataFrame:
    m = measured(b, force)
    names = b["building_name"].fillna("").astype(str).to_numpy() if "building_name" in b else np.full(len(b), "")
    m["pier"] = pd.Series(names).str.contains(config.GONE_PIER, case=False, regex=True).to_numpy()
    cells = m["cells"].to_numpy(float)
    measurable = ((cells >= config.GONE_MIN_CELLS)
                  & (1 - m["void_cells"].to_numpy(float) / np.maximum(cells, 1) >= config.GONE_MIN_COVERED)
                  & ~m["pier"].to_numpy())
    cent = b.geometry.centroid
    xy = np.c_[cent.x.to_numpy(), cent.y.to_numpy()]
    m["local"] = local_roof_rate(m, xy, measurable).astype("float32")
    dem = match_demolitions(b, demolitions())
    # a demolition completed before the outlines were last redrawn took down an earlier building on the lot; one dated
    # after next year is a typing error in the record
    dem = dem[(dem["done"] >= config.GONE_DEMO_AFTER) & (dem["done"] <= config.YEAR_MAX + 1)]
    m = m.merge(dem, on="bin", how="left").merge(parcels(b), on="bin", how="left")
    m["area_m2"] = (b.geometry.area * config.FT_TO_M ** 2).to_numpy()
    m["height_src"] = b["height_src"].to_numpy() if "height_src" in b else "lidar"
    m["cemetery"] = in_cemetery(xy)
    m["round"] = plain_walls.is_round(b.geometry.values)
    if {"kind", "height_m"} <= set(b.columns):
        m["lying"] = np.isfinite(plain_walls.lying(b.geometry.values, b["kind"].fillna("unknown"), b["height_m"]))
    if "year" in b:
        m["year"] = b["year"].to_numpy(float)
        m["is_est"] = b["is_est"].fillna(True).to_numpy(bool)
    for c in ("opa_pts", "opa_vacant", "opa_vacant_noyear", "opa_parking"):
        m[c] = m[c].fillna(0).astype("int32")
    m["cls"] = classify(m)
    m.loc[seen_empty(m), "cls"] = "gone_photo"
    m["roof_share"] = (m["roof_cells"] / m["cells"].clip(lower=1)).astype("float32")
    m["tree_share"] = (m["tree_cells"] / m["cells"].clip(lower=1)).astype("float32")
    m["covered"] = (1 - m["void_cells"] / m["cells"].clip(lower=1)).astype("float32")
    permit = m["cls"].isin(["gone_permit", "gone_permit_after_survey"])
    m["end"] = np.where(permit, m["done"], np.where(m["cls"].isin(BY_SURVEY), config.MISSING_SURVEY_YEAR,
                                                    config.FOREVER)).astype("float64")
    # confidence of the end: 2 a recorded demolition, 1 the survey alone, 0 uncertain (kept standing, listed)
    m["conf"] = np.select([permit, m["cls"].isin(BY_SURVEY), m["cls"].str.startswith("uncertain").to_numpy()],
                          [2, 1, 0], 9).astype("uint8")
    m["cx"], m["cy"] = xy[:, 0], xy[:, 1]
    return m


def to_judge(b: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The buildings this step judges: all but the hand-added ones, which are drawn from the survey's roofs and carry
    their own dates. A building traced by rule is judged with or without a recorded year (`added_conf` is set on the
    undated ones), so that a demolition after the survey ends it."""
    if "added_conf" not in b:
        return b
    return b[b["added_conf"].isna() | traced_buildings.is_traced(b["bin"])].reset_index(drop=True)


def run(force: bool = False) -> pd.DataFrame:
    t0 = time.time()
    b = to_judge(gpd.read_parquet(SCENE / "buildings_joined.parquet"))
    m = decide(b, force)
    m.to_parquet(OUT, index=False)
    print(f"wrote {OUT}: " + ", ".join(f"{c} {int((m['cls'] == c).sum()):,}" for c in CLASSES) + f" ({time.time() - t0:.0f}s)")
    from .gone_report import write_report
    write_report(b, m)
    return m


def ends(bins: pd.Series) -> np.ndarray:
    """The end year of each footprint (by bin) from data/scene/gone.parquet; FOREVER where none, or no table."""
    out = np.full(len(bins), config.FOREVER)
    if not OUT.exists():
        return out
    g = pd.read_parquet(OUT, columns=["bin", "end"])
    g = g[g["end"] < config.FOREVER]
    e = pd.Series(g["end"].to_numpy(), index=g["bin"].astype(str).to_numpy())
    v = bins.astype(str).map(e).to_numpy(dtype=float)
    return np.where(np.isfinite(v), v, out)
