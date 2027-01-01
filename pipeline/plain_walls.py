"""Buildings whose walls take no rule-drawn windows: places of worship, stadiums, and tanks (DESIGN.md 10.3, walls).

The look draws a window pattern on every measured building by its wall material (app/src/scene/look/buildings.ts), an
illustrative detail (DESIGN.md 2 rule 8). A church, a cathedral, a temple, or a stadium has no rows of office windows,
so these buildings are drawn in their wall tone alone. Which buildings, by data:

- the assessor's building description (`building_code_description` in data/raw/opa_properties.csv) matches
  config.PLAIN_WALL_OPA ("HSE WORSHIP ..." for houses of worship of every faith, "AMUSE STAD ETC" for stadiums and
  arenas), for an OPA record whose point falls inside the footprint, or else nearest it within PLAIN_WALL_NEAR_M (the
  buildings step's join); a footprint whose City name matches config.PLAIN_WALL_NOT_NAMES (a parish's school,
  convent, or day care), or a house of worship's footprint of PLAIN_WALL_WORSHIP_MAX_M or taller (an office or
  apartment tower on the parish's parcel; STEPS_BUILDINGS excepted), is left out;
- the stadiums of config.STEPS_BUILDINGS (those open below a height), whose parcels' points fall outside their stands;
- the City's pier outlines that are open decks (pipeline/pier_decks.py);
- the buildings a named source says are windowless (`plain` in data/manual/wall_materials.yaml);
- storage tanks: round footprints the assessor gives no use, and long round-ended ones, which are tanks lying on their
  sides (`tanks`, `lying`), whose walls also take pale sheet metal's tones.

The export sets bit 6 of the first `surf` byte for these buildings (export.export_buildings); the look reads it
(look/materials.ts PLAIN_BIT). Nothing else changes: footprint, height, dates, and kind stay as they are, and so do
the wall tones, except that a glass wall class (whose tone is the glass's tint, with its reflections drawn by the
window pattern) takes exposed concrete's.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import yaml

from . import config, pier_decks
from .paths import MANUAL, RAW, SCENE

BIT = 64   # surf byte 0, bit 6 (bits 0-3 the wall class, 4-5 the later wall surface: pipeline/materials.py pack)


def is_round(geometry) -> np.ndarray:
    """Which outlines are discs (config.TANK_ROUND)."""
    g = np.asarray(geometry)
    disc = 4 * np.pi * shapely.area(g) / np.maximum(shapely.length(g), 1e-9) ** 2 >= config.TANK_ROUND
    return disc & (shapely.get_num_coordinates(g) > config.TANK_MIN_CORNERS)


def lying(geometry, kind, height_m) -> np.ndarray:
    """The width in metres of each storage tank lying on its side (config.TANK_LYING; outlines in feet), nan elsewhere."""
    k, ft = config.TANK_LYING, config.FT_TO_M
    g, h = np.asarray(geometry, dtype=object), np.asarray(height_m, dtype=float)
    out = np.full(len(g), np.nan)
    a = shapely.area(g) * ft ** 2
    lo, hi = k["width_m"]
    may = (np.isin(np.asarray(kind, dtype=object), config.TANK_KINDS) & ~(h > k["max_h_m"])
           & (shapely.get_num_coordinates(g) > config.TANK_MIN_CORNERS) & (a >= 0.8 * k["least_long"] * lo ** 2))
    for i in np.flatnonzero(may):
        c = shapely.get_coordinates(shapely.minimum_rotated_rectangle(g[i]))
        if len(c) < 5:
            continue
        s, t = c[1] - c[0], c[2] - c[1]
        if np.hypot(*s) < np.hypot(*t):
            s, t = t, s
        length, w = np.hypot(*s), np.hypot(*t)
        if not (lo <= w * ft <= hi and length >= k["least_long"] * w):
            continue
        mid, half = c[:4].mean(0), s / length * (length - w) / 2
        round_end = shapely.LineString([mid - half, mid + half]).buffer(w / 2)
        beyond = shapely.difference(g[i], round_end).area / ((1 - np.pi / 4) * w ** 2)
        if beyond <= k["corner_max"] and shapely.intersection(g[i], round_end).area >= k["least_same"] * round_end.area:
            out[i] = w * ft
    return out


def tanks(geometry, kind, height_m=None) -> np.ndarray:
    """Which buildings are storage tanks: round, or round-ended and lying on their side, and of a kind in config.TANK_KINDS."""
    stand = is_round(geometry) & np.isin(np.asarray(kind, dtype=object), config.TANK_KINDS)
    return stand if height_m is None else stand | np.isfinite(lying(geometry, kind, height_m))


def plain_fids(verbose: bool = True) -> set[int]:
    """The fids (data/scene/buildings_joined.parquet) of the buildings drawn with plain walls."""
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "bin", "building_name", "height_m", "geometry"])
    o = pd.read_csv(RAW / "opa_properties.csv", dtype=str, low_memory=False,
                    usecols=["parcel_number", "building_code_description", "lat", "lng"])
    desc = o["building_code_description"].fillna("").str.upper()
    o = o[desc.str.match(config.PLAIN_WALL_OPA) & o["lat"].notna() & o["lng"].notna()].copy()
    pts = gpd.GeoDataFrame(o, geometry=gpd.points_from_xy(o["lng"].astype(float), o["lat"].astype(float)),
                           crs="EPSG:4326").to_crs(b.crs)
    j = gpd.sjoin(pts, b[["fid", "geometry"]], predicate="within", how="inner")
    rest = pts[~pts.index.isin(j.index)]
    near = gpd.sjoin_nearest(rest, b[["fid", "geometry"]], how="inner", max_distance=config.PLAIN_WALL_NEAR_M / config.FT_TO_M)
    j = pd.concat([j, near.drop(columns=[c for c in near.columns if c not in j.columns])])
    named = b["building_name"].fillna("").str.upper().str.contains(config.PLAIN_WALL_NOT_NAMES)
    listed = b["bin"].astype(str).isin(set(config.STEPS_BUILDINGS)).to_numpy()
    tall = (b["height_m"].to_numpy() >= config.PLAIN_WALL_WORSHIP_MAX_M) & ~listed
    worship = j["building_code_description"].str.upper().str.startswith("HSE WORSHIP").to_numpy()
    tall_worship = set(j.loc[worship, "fid"].astype(int)) & set(b.loc[tall, "fid"].astype(int))
    skip = set(b.loc[named, "fid"].astype(int)) | (tall_worship - set(j.loc[~worship, "fid"].astype(int)))
    by_opa = set(j["fid"].astype(int)) - skip
    bins = {k for k, (_, _, open_below) in config.STEPS_BUILDINGS.items() if open_below is not None}
    by_steps = set(b.loc[b["bin"].astype(str).isin(bins), "fid"].astype(int))
    if verbose:
        kinds = j["building_code_description"].str.upper().str.extract(r"^(HSE WORSHIP|AMUSE STAD)")[0]
        counts = j.assign(k=kinds.values).groupby("k")["fid"].nunique().to_dict()
        print(f"plain walls: {len(by_opa | by_steps)} buildings ({len(o)} OPA records of {config.PLAIN_WALL_OPA!r}, "
              f"{len(j)} in or within {config.PLAIN_WALL_NEAR_M:g} m of a footprint, buildings by description {counts}; "
              f"{len(set(j['fid'].astype(int)) & skip)} left out by name or height; {len(by_steps - by_opa)} more stadiums from "
              f"config.STEPS_BUILDINGS)")
    open_decks = set(b.loc[b["bin"].astype(str).isin(pier_decks.deck_walls()), "fid"].astype(int))
    sourced = {str(r["bin"]) for r in yaml.safe_load((MANUAL / "wall_materials.yaml").read_text(encoding="utf-8")) if r.get("plain")}
    return by_opa | by_steps | open_decks | set(b.loc[b["bin"].astype(str).isin(sourced), "fid"].astype(int))
