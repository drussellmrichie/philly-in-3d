"""New homes whose property record still carries the use of the works that stood on the lot (docs/height_check.md).

The assessor's building code goes on saying "warehouse" after homes replace one, while the category beside it already says homes; a kind read from
the two together draws the homes as windowless sheds. A building of config.STALE_USE["from"] or later recorded as industrial is taken as homes where a
property record in it has a residential category. One whose category is industrial too stays as it is, however many storeys it has: most are
self-storage. An older one stays as well: it is a works turned into flats, and still looks like a works. Applied where a building's kind is read to be
drawn or put on a card.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd

from . import config, traced_buildings
from .paths import RAW

P = config.STALE_USE


def records() -> gpd.GeoDataFrame:
    """The points of the property records, and whether each has a residential category."""
    o = pd.read_csv(RAW / "opa_properties.csv", usecols=["category_code_description", "lng", "lat"], dtype={"category_code_description": str})
    o = o[o["lat"].notna() & o["lng"].notna()]
    homes = o["category_code_description"].fillna("").str.strip().str.upper().str.startswith(P["categories"])
    return gpd.GeoDataFrame({"homes": homes.to_numpy()}, geometry=gpd.points_from_xy(o["lng"], o["lat"]), crs="EPSG:4326")


def kinds(b: gpd.GeoDataFrame, recs: gpd.GeoDataFrame | None = None) -> gpd.GeoDataFrame:
    """`b` with the kind of new homes recorded as industrial as flats, or as a row house where the outline is small. An outline's records are those
    inside it, else the nearest within 5 m, as buildings.run joins them."""
    hit = (b["kind"].eq("industrial") & (b["year"] >= P["from"])).to_numpy(dtype=bool) & ~traced_buildings.is_traced(b["bin"])
    if hit.any():
        recs = (records() if recs is None else recs).to_crs(b.crs)
        rows, g, homes = np.flatnonzero(hit), b.geometry.to_numpy()[hit], recs["homes"].to_numpy()
        i, k = recs.sindex.query(g, predicate="contains")
        ni, nk = recs.sindex.nearest(g, return_all=True, max_distance=5 / config.FT_TO_M)
        out = ~np.isin(ni, i)
        i, k = np.r_[i, ni[out]], np.r_[k, nk[out]]
        hit[:] = False
        hit[rows[np.unique(i[homes[k]])]] = True
    b = b.copy()
    large = b["area_sqft"].to_numpy(dtype=float) * config.FT_TO_M ** 2 >= config.TRACED["large_m2"]
    b["kind"] = np.where(hit, np.where(large, "apartment", "row"), b["kind"].astype(object))
    print(f"stale use: {int(hit.sum()):,} new buildings recorded as industrial are drawn as homes, {int((hit & large).sum())} of them as flats")
    return b
