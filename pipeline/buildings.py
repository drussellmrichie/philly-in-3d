"""Join LiDAR footprints with OPA records; derive kind, height, raw year and estimate flag.

Output: data/scene/buildings_joined.parquet (one row per footprint, geometry in CRS_WORK).
Year cleaning that depends on block history (first_built) happens in export.py, after extent.py.
"""
from __future__ import annotations

import time

import duckdb
import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from shapely import wkb

from . import assessor, config, traced_buildings
from .added import bins as added_bins, load_added
from .kinds import kind_for
from pathlib import Path

from .paths import RAW, SCENE

OUT = SCENE / "buildings_joined.parquet"


def load_footprints() -> gpd.GeoDataFrame:
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial;")
    df = con.execute(
        """SELECT bin, fcode, approx_hgt, max_hgt, base_elevation, square_ft, building_name,
                  ST_AsWKB(geometry) AS wkb
           FROM read_parquet(?) WHERE fcode <> 1830""",
        [str(RAW / config.FOOTPRINTS_FILE)],
    ).df()
    geom = gpd.GeoSeries.from_wkb(df.pop("wkb").apply(bytes), crs="EPSG:4326")
    g = gpd.GeoDataFrame(df, geometry=geom).to_crs(config.CRS_WORK)
    g = g[g.geometry.notna() & ~g.geometry.is_empty].copy()
    # A few outlines in the City's live layer come out of its GeoJSON as multipolygons with a hole written as a part of
    # its own, inside another part's shell (Lincoln Financial Field's open bowl among them). make_valid's linework rule
    # reads that part as the hole again: for the stadium it gives back the mirror's outline exactly.
    bad = ~g.geometry.is_valid
    if bad.any():
        print(f"footprints: {int(bad.sum())} invalid outlines made valid (bins {', '.join(g.loc[bad, 'bin'].astype(str)[:10])})")
        fixed = shapely.make_valid(g.geometry[bad].values, method="linework")
        g.loc[bad, "geometry"] = fixed
        g = g[g.geometry.geom_type.isin(["Polygon", "MultiPolygon"]) & ~g.geometry.is_empty]
    g["bin"] = g["bin"].astype(str)
    # Rows in spatial order (Hilbert curve over the city's extent), whatever order the source holds them in. The scene's
    # outlines are delta-coded in row order (pipeline/binio.py), so neighbours in a row compress well; the City's
    # FeatureServer pages come in no spatial order, which made buildings.positions.bin about 6% larger.
    g = g.iloc[np.argsort(g.geometry.hilbert_distance(), kind="stable")]
    return g


def append_added(fp: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The buildings the City's layer leaves out (data/manual/added_buildings.geojson; DESIGN.md 6.1), appended after the
    City's rows so that no other building's fid moves. Their height is the file's (as `approx_hgt`, in feet), and their
    year and confidence replace the assessor's after the join (`added_year`, `added_conf`)."""
    a = load_added()
    fp = fp.assign(added_year=np.nan, added_conf=np.nan, added_kind=None)
    if a.empty:
        return fp
    rows = gpd.GeoDataFrame({
        "bin": added_bins(a).values, "fcode": 0, "approx_hgt": (a["height_m"] / config.FT_TO_M).values, "max_hgt": np.nan,
        "base_elevation": np.nan, "square_ft": np.nan, "building_name": a["name"].values,
        "added_year": a["start_year"].values, "added_conf": a["confidence"].astype(float).values, "added_kind": a["kind"].values,
    }, geometry=a.geometry.values, crs=config.CRS_OUT).to_crs(config.CRS_WORK)
    print(f"added buildings: {len(rows)} parts of {a['id'].nunique()} buildings (data/manual/added_buildings.geojson)")
    return gpd.GeoDataFrame(pd.concat([fp, rows], ignore_index=True), geometry="geometry", crs=config.CRS_WORK)


def load_opa() -> gpd.GeoDataFrame:
    df = pd.read_csv(RAW / "opa_properties.csv", dtype=str, low_memory=False)
    df = df[df.lat.notna() & df.lng.notna()].copy()
    yb = pd.to_numeric(df.year_built, errors="coerce")
    yb[(yb < 1640) | (yb > config.YEAR_MAX + 2)] = np.nan
    df["year"] = yb
    df["is_est"] = df.year_built_estimate.fillna("").str.upper().eq("Y")
    df["stories"] = pd.to_numeric(df.number_stories, errors="coerce")
    df["kind"] = [kind_for(c, b) for c, b in zip(df.category_code_description, df.building_code_description)]
    df["is_vacant"] = df.category_code_description.fillna("").str.contains("VACANT")
    g = gpd.GeoDataFrame(
        df[["parcel_number", "year", "is_est", "stories", "kind", "is_vacant"]],
        geometry=gpd.points_from_xy(df.lng.astype(float), df.lat.astype(float)), crs="EPSG:4326",
    ).to_crs(config.CRS_WORK)
    return g


_KIND_PRIORITY = ["tower", "institutional", "industrial", "apartment", "commercial", "row", "detached", "unknown"]


def _aggregate(joined: pd.DataFrame) -> pd.DataFrame:
    """Several OPA records can fall in one footprint (condos, subdivided lots). Reduce to one row."""
    joined = joined[~joined.is_vacant | joined.year.notna()].copy()
    # Prefer the earliest non-estimated year; else the earliest estimated year.
    joined["year_exact"] = joined.year.where(~joined.is_est)
    joined["kind_rank"] = pd.Categorical(joined.kind, categories=_KIND_PRIORITY, ordered=True).codes
    g = joined.groupby("fid", sort=False)
    out = pd.DataFrame({
        "year_exact": g.year_exact.min(),
        "year_any": g.year.min(),
        "kind_rank": g.kind_rank.min(),
        "stories": g.stories.max(),
        "n_opa": g.size(),
    })
    out["year"] = out.year_exact.fillna(out.year_any)
    out["is_est"] = out.year_exact.isna()
    out["kind"] = [_KIND_PRIORITY[i] for i in out.kind_rank]
    return out[["year", "is_est", "kind", "stories", "n_opa"]]


def run() -> None:
    t0 = time.time()
    fp = load_footprints()
    print(f"footprints: {len(fp)} ({time.time()-t0:.0f}s)")
    fp = append_added(fp)
    fp = traced_buildings.append(fp)   # what the 2025 survey saw and no footprint holds (pipeline/traced_buildings.py)
    opa = load_opa()
    print(f"opa points: {len(opa)}")

    fp = fp.reset_index(drop=True)
    fp["fid"] = fp.index.astype("int64")

    # 1. records inside a footprint, else at its own address (pipeline/assessor.py)
    own = assessor.owners(opa.geometry, fp.set_index("fid").geometry, assessor.record_addresses(opa.parcel_number),
                          assessor.building_addresses(fp.set_index("fid")["bin"]))
    own = own[own.by != "near"]
    j = opa.drop(columns="geometry").loc[own.index].assign(fid=own.building.astype("int64").to_numpy())
    print(f"assessor's records joined: {own.by.value_counts().to_dict()}, to {j.fid.nunique()} footprints")
    agg = _aggregate(j)

    # 2. footprints with neither: the nearest record within config.OPA_NEAR_M, another building's too, since neighbours
    # are mostly of an age (a garage takes its house's year)
    missing = fp[~fp.fid.isin(agg.index)]
    if len(missing):
        near = gpd.sjoin_nearest(missing[["fid", "geometry"]], opa, how="inner",
                                 max_distance=config.OPA_NEAR_M / config.FT_TO_M)
        near = near.rename(columns={"fid_left": "fid"}) if "fid_left" in near else near
        agg2 = _aggregate(near)
        agg2 = agg2[~agg2.index.isin(agg.index)]
        print(f"nearest-joins (<={config.OPA_NEAR_M:g} m): {len(agg2)} more footprints")
        agg = pd.concat([agg, agg2])

    fp = fp.join(agg, on="fid")
    # hand-made buildings carry their own year (or none, at confidence 0) in place of the assessor's
    add = fp["added_conf"].notna()
    fp.loc[add, "year"] = fp.loc[add, "added_year"]
    fp.loc[add, "is_est"] = False
    fp.loc[add, "kind"] = fp.loc[add, "added_kind"]
    fp = traced_buildings.dated(fp)
    fp["kind"] = fp["kind"].fillna("unknown")
    fp["is_est"] = fp["is_est"].fillna(True).astype(bool)
    fp["n_opa"] = fp["n_opa"].fillna(0).astype("int32")

    # height: LiDAR approx_hgt (ft), else stories, else default by kind (export.py applies kind defaults)
    h = pd.to_numeric(fp.approx_hgt, errors="coerce") * config.FT_TO_M
    bad = h.isna() | (h < config.MIN_PLAUSIBLE_HEIGHT_M)
    h2 = pd.to_numeric(fp.max_hgt, errors="coerce") * config.FT_TO_M
    h[bad] = h2[bad]
    bad = h.isna() | (h < config.MIN_PLAUSIBLE_HEIGHT_M)
    h[bad] = fp.stories[bad] * config.STORY_HEIGHT_M
    fp["height_m"] = h
    fp["height_src"] = np.where(~bad, "lidar", np.where(fp.stories.notna(), "stories", "default"))
    fp.loc[fp.height_m >= config.TOWER_MIN_HEIGHT_M, "kind"] = "tower"

    fp["area_sqft"] = fp.geometry.area
    cent = fp.geometry.centroid
    fp["cx"], fp["cy"] = cent.x, cent.y

    keep = ["fid", "bin", "year", "is_est", "kind", "stories", "n_opa", "height_m", "height_src", "area_sqft", "cx", "cy", "building_name",
            "added_conf", "geometry"]
    from .build_inputs import BINS
    before = BINS if BINS.exists() else OUT   # BINS always tells the numbering the tables below have now
    prev = pd.read_parquet(before, columns=["fid", "bin"]) if before.exists() else None
    fp[keep].to_parquet(OUT)
    if prev is not None:
        carry_fids(prev, fp[["fid", "bin"]])
    fp[["fid", "bin"]].to_parquet(BINS, index=False)
    matched = fp.n_opa.gt(0).mean()
    print(f"wrote {OUT} rows={len(fp)} matched={matched:.1%} year_known={fp.year.notna().mean():.1%} "
          f"est_share={fp.is_est[fp.year.notna()].mean():.1%} lidar_height={(fp.height_src=='lidar').mean():.1%} ({time.time()-t0:.0f}s)")


# Tables made by slower steps (orthophotos, Sanborn sheets, LiDAR towers) that key today's buildings by fid. A fid is the
# row number of the footprints, so it changes whenever the footprints do; `pipeline buildings` carries these tables to
# the new numbers through `bin`.
FID_TABLES = ("ortho_roofs.parquet", "sanborn1916_buildings.parquet", "tower_parts.parquet")
FID_CACHES: tuple[str, ...] = ()


def carry_fids(prev: pd.DataFrame, new: pd.DataFrame, scene: Path | None = None) -> None:
    """Renumber the fid-keyed tables in `scene` (default data/scene) from the numbering of `prev` (fid, bin) to that of
    `new`. Rows of buildings whose bin is gone are dropped. Outlines that kept their bin but changed shape keep their
    rows; tower parts of such a building are cut from the old outline until `tools/make_tower_massing.py parts` runs."""
    scene = scene or SCENE
    old_bin = pd.Series(prev["bin"].astype(str).to_numpy(), index=prev["fid"].to_numpy())
    new_fid = pd.Series(new["fid"].to_numpy(), index=new["bin"].astype(str).to_numpy())
    remap = old_bin.map(new_fid)                       # old fid -> new fid (NaN where the bin is gone)
    if (remap.index.to_numpy() == remap.to_numpy()).all() and len(prev) == len(new):
        return
    for name in FID_TABLES:
        path = scene / name
        if not path.exists():
            continue
        import pyarrow.parquet as pq
        geo = b"geo" in (pq.read_schema(path).metadata or {})
        t = gpd.read_parquet(path) if geo else pd.read_parquet(path)
        in_index = "fid" in (t.index.names or [])
        if in_index:
            t = t.reset_index()
        nf = remap.reindex(t["fid"].to_numpy()).to_numpy()
        keep = ~np.isnan(nf.astype(float))
        t = t[keep].copy()
        t["fid"] = nf[keep].astype(t["fid"].dtype)
        if in_index:
            t = t.set_index("fid")
        t.to_parquet(path)
        print(f"carried {name} to the new fids: {int(keep.sum()):,} rows kept, {int((~keep).sum()):,} dropped (bin gone)")
    for name in FID_CACHES:
        if (scene / name).exists():
            (scene / name).unlink()
            print(f"removed {name} (a cache keyed by the old fids)")

