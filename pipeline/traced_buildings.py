"""Buildings the City's 2025 survey saw that neither its footprint layer nor the hand-made file holds, traced by rule
(DESIGN.md 6.1). `tools/make_traced_buildings.py` finds, traces, and accepts them, and writes
`data/manual/traced_buildings.geojson`: one outline per building, or per parcel of a row, with properties

    id, part, parts   the roof's number, and the part of it. The scene's `bin` is "traced:<id>:<part>"
    height_m          the median height of its roof cells in the April 2025 survey, above the ground
    not_before        the date it was not there yet, or null: 2022 where the 2022 land cover shows no building, else
                      2015.3 where the City's 2015 outlines show none
    seen              true where an outline of 2015 or earlier covers it
    kind              what it is taken as where no property record says (heuristic: the permit's occupancy, zoning, shape)

`pipeline buildings` appends them after every other footprint, so that no fid moves, and joins them to the property
records as it does the City's own. The year (`dated`):

    the record's year, where it is not from before the building was there (`not_before`);
    else, where an older outline shows it, the usual rule for a missing year (6.2 rules 3 and 6), at confidence 0;
    else config.TRACED["undated_start"] at confidence 0: it stood in April 2025, and nothing says since when.

A record's year after the survey is kept for the card, but the building stands whole by the survey (`standing_by_survey`).
"""
from __future__ import annotations

import json

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import shape

from . import config
from .paths import MANUAL

FILE = MANUAL / "traced_buildings.geojson"
PREFIX = "traced:"
FIELDS = ["id", "part", "parts", "height_m", "not_before", "seen", "kind"]


def bins(g: pd.DataFrame) -> pd.Series:
    return PREFIX + g["id"].astype(str) + ":" + g["part"].astype(int).astype(str)


def is_traced(b: pd.Series) -> np.ndarray:
    return b.astype(str).str.startswith(PREFIX).to_numpy()


def load(path=None) -> gpd.GeoDataFrame:
    """The traced buildings in lon/lat (CRS_OUT), one row each; empty if the file is missing."""
    path = path or FILE
    if not path.exists():
        return gpd.GeoDataFrame({k: [] for k in FIELDS}, geometry=[], crs=config.CRS_OUT)
    fs = json.loads(path.read_text(encoding="utf-8"))["features"]
    g = gpd.GeoDataFrame([{k: f["properties"].get(k) for k in FIELDS} for f in fs], columns=FIELDS,
                         geometry=[shape(f["geometry"]) for f in fs], crs=config.CRS_OUT)
    for k in ("height_m", "not_before"):
        g[k] = pd.to_numeric(g[k], errors="coerce")
    return g


def append(fp: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """`fp` with the traced buildings after its last row, their height in the City's field."""
    a = load()
    if a.empty:
        return fp
    rows = gpd.GeoDataFrame({"bin": bins(a).values, "fcode": 0, "approx_hgt": (a["height_m"] / config.FT_TO_M).values,
                             "max_hgt": np.nan}, geometry=a.to_crs(fp.crs).geometry.values, crs=fp.crs)
    print(f"traced buildings: {len(rows)} parts of {a['id'].nunique()} roofs (data/manual/traced_buildings.geojson)")
    return gpd.GeoDataFrame(pd.concat([fp, rows], ignore_index=True), geometry="geometry", crs=fp.crs)


def dated(fp: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """The year and kind of the traced buildings after the property join (module docstring)."""
    m = is_traced(fp["bin"])
    if not m.any():
        return fp
    a = load()
    a = a.set_index(bins(a)).reindex(fp.loc[m, "bin"])
    year = fp.loc[m, "year"].to_numpy(dtype=float)
    exact = ~fp.loc[m, "is_est"].fillna(True).to_numpy(dtype=bool)
    nb = a["not_before"].to_numpy(dtype=float)
    fits = np.isfinite(year) & np.where(np.isfinite(nb), exact & (year >= np.floor(nb) - config.TRACED["record_slack_years"]), True)
    seen = a["seen"].fillna(False).to_numpy(dtype=bool)
    guess = ~fits & ~seen
    fp.loc[m, "year"] = np.where(fits, year, np.where(guess, config.TRACED["undated_start"], np.nan))
    fp.loc[m, "added_conf"] = np.where(guess, 0.0, np.nan)
    fp.loc[m, "is_est"] = np.where(fits, ~exact, ~guess)
    fp.loc[m, "kind"] = kinds(fp.loc[m, "kind"], a["kind"].to_numpy(), fp.loc[m, "stories"].to_numpy(dtype=float),
                              fp.geometry[m].area.to_numpy() * config.FT_TO_M ** 2, ~seen | (year >= config.TRACED["new_from"]))
    print(f"traced buildings: {int(fits.sum())} dated by the property record, {int((~fits & seen).sum())} by an older outline "
          f"or the block, {int(guess.sum())} by the survey alone (confidence 0)")
    return fp


def kinds(record: pd.Series, taken: np.ndarray, stories: np.ndarray, area_m2: np.ndarray, new: np.ndarray) -> np.ndarray:
    """The record's kind, or what the tool took the building as where the record gives none. A record's category goes on
    describing the works that stood on a lot after homes replace it, so a new "industrial" building is taken as homes if
    its permit says so or it has the storeys of a block of flats (heuristic)."""
    rec = record.fillna("unknown").to_numpy(dtype=object)
    out = np.where(rec == "unknown", taken, rec)
    stale = new & (rec == "industrial")
    homes = np.isin(taken, ["row", "detached", "apartment"])
    tall = np.nan_to_num(stories) >= config.TRACED["homes_stories"]
    out = np.where(stale & homes, taken, out)
    return np.where(stale & ~homes & tall, np.where(area_m2 >= config.TRACED["large_m2"], "apartment", "row"), out)


def standing_by_survey(b: pd.Series, start: np.ndarray) -> np.ndarray:
    """`start` with every traced building whole by the survey that saw it."""
    return np.where(is_traced(b), np.minimum(start, config.TRACED["undated_start"]), start)


def check(err, warn) -> None:
    """Validator: ids unique, one valid polygon each, a height, and a known kind."""
    from .buildings import _KIND_PRIORITY as KINDS
    g = load()
    if g.empty:
        return
    for b in bins(g)[g.duplicated(["id", "part"])]:
        err(f"{b} appears twice in traced_buildings.geojson")
    bad = ~g.geometry.is_valid | g.geometry.is_empty | (g.geom_type != "Polygon")
    for b in bins(g)[bad]:
        err(f"{b}: the outline must be one valid polygon")
    for b in bins(g)[~(g["height_m"] >= config.MIN_PLAUSIBLE_HEIGHT_M)]:
        err(f"{b}: no height_m")
    for b in bins(g)[~g["kind"].isin(KINDS)]:
        err(f"{b}: kind is not one of {', '.join(KINDS)}")
