"""The City's street centerline (data/raw/streets.geojson) with each segment's class in the scene's codes.

The Streets Department's CLASS codes are not the scene's: the City files expressway ramps under 9 and 10 (nearly every
segment named "... RAMP") and driveways, plazas, and trail ends under 6. Every reader of the centerline goes through
`read_streets`, so `class` means one thing in the pipeline and the app: 1 expressway, 2 major arterial, 3 minor
arterial, 4 collector, 5 local, 6 ramp, 8 private (not drawn). The City's own code stays in `city_class`, which the
road date rules (data/manual/road_dates.yaml) match on.
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import yaml
from shapely.geometry import LineString

from . import config
from .paths import MANUAL, RAW

HIDDEN = 8      # the scene's class for a street that is not drawn


def scene_class(city_class) -> np.ndarray:
    c = np.asarray(city_class).astype(int)
    out = c.copy()
    for k, v in config.STREET_CLASS_SCENE.items():
        out[c == k] = v
    return out


def road_lines() -> dict[int, dict]:
    """data/manual/road_lines.yaml by seg_id: the City's lines put right from its 2025 aerial photos."""
    p = MANUAL / "road_lines.yaml"
    return {int(r["seg_id"]): r for r in yaml.safe_load(p.read_text(encoding="utf-8"))["roads"]} if p.exists() else {}


def drawn_class(city_class, seg_ids) -> np.ndarray:
    """`scene_class`, with the segments road_lines.yaml hides as not drawn."""
    hide = [k for k, r in road_lines().items() if r.get("hide")]
    return np.where(np.isin(np.asarray(seg_ids).astype(int), hide), HIDDEN, scene_class(city_class))


def read_streets(city_lines: bool = False, **kwargs) -> gpd.GeoDataFrame:
    """gpd.read_file of the centerline, any keyword passed through; `class` in the scene's codes (`city_class` the
    City's), when the class column is read, and the lines that road_lines.yaml puts right in place of the City's.
    With `city_lines` the City's lines stay, for the blocks: the years are keyed to
    them."""
    s = gpd.read_file(RAW / "streets.geojson", **kwargs)
    ids = s["seg_id"].values.astype(int) if "seg_id" in s else None
    if "class" in s:
        s["city_class"] = s["class"].values
        s["class"] = scene_class(s["class"].values) if ids is None else drawn_class(s["class"].values, ids)
    if not city_lines and ids is not None and isinstance(s, gpd.GeoDataFrame) and "geometry" in s:
        geom = s.geometry.values.copy()
        for seg, r in road_lines().items():
            for i in np.flatnonzero(ids == seg) if r.get("line") else ():
                c = geom[i].coords
                geom[i] = LineString([c[0][:2], *map(tuple, r["line"]), *([] if r.get("free_end") else [c[-1][:2]])])
        s = s.set_geometry(gpd.GeoSeries(geom, index=s.index, crs=s.crs))
    return s
