"""Buildings standing today that the City's footprint layer leaves out, drawn by hand (DESIGN.md 6.1, 6.5).

`data/manual/added_buildings.geojson` holds one feature per building: an outline traced from the City's 2025 LiDAR roof
grid (`tools/make_added_buildings.py`, which writes the file) and checked against its 2025 orthophoto, and properties:

    id            short name of the building; with `part` (1 to `parts`) unique. The scene's `bin` is "added:<id>:<part>"
    part, parts   a building split by roof height or at parcel lines (a row of houses) is several parts, each drawn as
                  its own footprint, as the City's layer draws a tower and its podium
    name          address or name, as a label for reports
    kind          the scene's kind (pipeline/kinds.py), from the use the permit describes, in place of the assessor's
    height_m      the median roof height of the outline's roof cells in the 2025 survey, above the ground
    start_year    the year it is taken as built (decimal), or null where no record dates it
    date_basis    what the year rests on: the permits, the assessor's year, and the photos, in words
    sources       list of {title, url}: every record opened for the date
    status        verified, or needs_check where no record dates it (then start_year is null and confidence 0)
    confidence    0 to 2, as for every building (DESIGN.md 6.1)
    opa           the OPA account the building stands on, where there is one

`pipeline buildings` appends them to the City's footprints as extant buildings (tier 0), with the height and year
given here in place of the assessor's. An undated one takes the extant tier's rule for a missing year (6.2 rule 3).
"""
from __future__ import annotations

import json

import geopandas as gpd
import pandas as pd
from shapely.geometry import shape

from . import config
from .paths import MANUAL

FILE = MANUAL / "added_buildings.geojson"
PREFIX = "added:"


def bins(g: pd.DataFrame) -> pd.Series:
    """The scene's `bin` for each part: "added:<id>:<part>"."""
    return PREFIX + g["id"].astype(str) + ":" + g["part"].astype(int).astype(str)
FIELDS = ["id", "part", "parts", "name", "kind", "height_m", "start_year", "date_basis", "sources", "status", "confidence", "opa"]


def load_added(path=None) -> gpd.GeoDataFrame:
    """The hand-made buildings in lon/lat (CRS_OUT), one row each; empty if the file is missing."""
    path = path or FILE
    if not path.exists():
        return gpd.GeoDataFrame({k: [] for k in FIELDS}, geometry=[], crs=config.CRS_OUT)
    fc = json.loads(path.read_text(encoding="utf-8"))
    rows, geoms = [], []
    for f in fc.get("features", []):
        p = f.get("properties") or {}
        rows.append({k: p.get(k) for k in FIELDS})
        geoms.append(shape(f["geometry"]))
    g = gpd.GeoDataFrame(pd.DataFrame(rows, columns=FIELDS), geometry=geoms, crs=config.CRS_OUT)
    g["start_year"] = pd.to_numeric(g["start_year"], errors="coerce")
    g["height_m"] = pd.to_numeric(g["height_m"], errors="coerce")
    return g


def check(err, warn) -> None:
    """Validator: ids unique, outlines valid, a height, and a date with a source unless the building is needs_check."""
    from .buildings import _KIND_PRIORITY as KINDS
    g = load_added()
    if g.empty:
        return
    dup = g[g.duplicated(["id", "part"])]
    for r in dup.itertuples():
        err(f"added_buildings: {r.id} part {r.part} appears twice")
    for r in g.itertuples():
        tag = f"added_buildings {r.id} part {r.part}"
        if r.geometry is None or r.geometry.is_empty or not r.geometry.is_valid:
            err(f"{tag}: outline missing or invalid")
        if r.geometry is not None and r.geometry.geom_type != "Polygon":
            err(f"{tag}: outline must be one polygon, got {r.geometry.geom_type}")
        if r.kind not in KINDS:
            err(f"{tag}: kind {r.kind!r} is not one of {', '.join(KINDS)}")
        if not (r.height_m and r.height_m > 0):
            err(f"{tag}: no height_m")
        if r.status not in ("verified", "needs_check"):
            err(f"{tag}: status must be verified or needs_check, got {r.status!r}")
        if r.status == "verified":
            if pd.isna(r.start_year):
                err(f"{tag}: verified without a start_year")
            elif not (1640 <= r.start_year <= config.YEAR_MAX + 1):
                err(f"{tag}: start_year {r.start_year} out of range")
            if not r.sources or not all(isinstance(s, dict) and s.get("title") and s.get("url") for s in r.sources):
                err(f"{tag}: every source needs a title and a url")
        else:
            if not pd.isna(r.start_year) or (r.confidence or 0) != 0:
                err(f"{tag}: a needs_check building has no start_year and confidence 0 (hard rule 4)")
            warn(f"{tag}: needs_check, undated; takes its block's date at confidence 0")
