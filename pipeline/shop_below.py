"""Buildings with a shop on the ground floor and homes above (DESIGN.md 10.3, shopfronts).

pipeline/kinds.py tests apartment and row before store, so the assessor's mixed-use records ("ROW W/OFF STR 2 STY MASON",
"STR/OFF+APT 3 STY MASONRY") are drawn as plain rows and apartment buildings. Rather than a new kind (which would change
the roof, party walls, and card), these buildings carry a flag: bit 7 of the first `surf` byte
(export.export_buildings), which the look reads (look/materials.ts SHOP_BIT) to draw the commercial front (shop window
and sign band) on the building's own wall tone. Illustrative detail: it changes no date, footprint, height, or count.

`python -m pipeline.shop_below` prints how many buildings and records are affected.
"""
from __future__ import annotations

import geopandas as gpd
import pandas as pd

from . import config
from .paths import RAW, SCENE

BIT = 128   # surf byte 0, bit 7 (bits 0-3 wall class, 4-5 later surface, 6 plain walls)


def _records() -> gpd.GeoDataFrame:
    o = pd.read_csv(RAW / "opa_properties.csv", dtype=str, low_memory=False,
                    usecols=["parcel_number", "category_code_description", "building_code_description", "lat", "lng"])
    o = o[o["lat"].notna() & o["lng"].notna()].copy()
    cat = o["category_code_description"].fillna("").str.upper()
    desc = o["building_code_description"].fillna("").str.upper()
    o["shop"] = cat.str.contains(config.SHOP_BELOW_CATEGORY) | desc.str.contains(config.SHOP_BELOW_OPA)
    return gpd.GeoDataFrame(o, geometry=gpd.points_from_xy(o["lng"].astype(float), o["lat"].astype(float)), crs="EPSG:4326")


def table(buildings: gpd.GeoDataFrame | None = None) -> pd.DataFrame:
    """Per footprint with at least one record: fid, n records, n shop records, share, kind, height_m, and `flag`."""
    b = buildings if buildings is not None else gpd.read_parquet(
        SCENE / "buildings_joined.parquet", columns=["fid", "kind", "height_m", "geometry"])
    pts = _records().to_crs(b.crs)
    j = gpd.sjoin(pts, b[["fid", "geometry"]], predicate="within", how="inner")
    rest = pts[~pts.index.isin(j.index)]
    near = gpd.sjoin_nearest(rest, b[["fid", "geometry"]], how="inner", max_distance=config.SHOP_BELOW_NEAR_M / config.FT_TO_M)
    near = near.drop(columns=[c for c in near.columns if c not in j.columns])
    j = pd.concat([j, near])
    g = j.groupby("fid")["shop"].agg(n="size", shops="sum").reset_index()
    g["share"] = g["shops"] / g["n"]
    g = g.merge(b[["fid", "kind", "height_m"]], on="fid")
    g["flag"] = ((g["shops"] > 0) & (g["share"] >= config.SHOP_BELOW_MIN_SHARE) & g["kind"].isin(config.SHOP_BELOW_KINDS)
                 & ~(g["height_m"] >= config.SHOP_BELOW_MAX_M))
    return g


def shop_fids(buildings: gpd.GeoDataFrame | None = None) -> set[int]:
    """The fids (data/scene/buildings_joined.parquet) drawn with a shop below."""
    t = table(buildings)
    return set(t.loc[t["flag"], "fid"].astype(int))


if __name__ == "__main__":
    t = table()
    anyshop = t[t["shops"] > 0]
    print(f"footprints with a shop record: {len(anyshop)}; flagged: {int(t['flag'].sum())}")
    print("by drawn kind (footprints with a shop record):")
    print(anyshop["kind"].value_counts().to_string())
    print("shop share where records share a footprint (n > 1):")
    print(anyshop[anyshop["n"] > 1].groupby(pd.cut(anyshop["share"], [0, .25, .5, .75, 1.0]), observed=True).size().to_string())
    print("flagged by kind:"); print(t[t["flag"]]["kind"].value_counts().to_string())
    print("left out for height:", int(((anyshop["height_m"] >= config.SHOP_BELOW_MAX_M) & anyshop["kind"].isin(config.SHOP_BELOW_KINDS)).sum()))
    try:
        d = gpd.read_file(RAW / "planning_districts.geojson")[["dist_name", "geometry"]]
        b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "geometry"])
        f = b[b["fid"].isin(t.loc[t["flag"], "fid"])].copy()
        f["geometry"] = f.geometry.centroid
        f = gpd.sjoin(f, d.to_crs(b.crs), how="left", predicate="within")
        print("flagged by planning district:"); print(f["dist_name"].value_counts().to_string())
    except Exception as e:  # report only
        print("districts skipped:", e)
