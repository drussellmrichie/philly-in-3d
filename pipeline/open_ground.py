"""Open ground inside the city line (DESIGN.md 7; docs/design/water_land.md, Open ground inside the city).

Beyond the city the country is drawn by rule, as fields and woods. Inside it the 2022 land cover (config.LANDCOVER_TIF,
1 m) says what is there, so no field is drawn: `measured` gives, on the grid of landcover.png, the cells inside the
city, how far each is paved or bare, and where today's marsh is (OpenStreetMap's wetlands). pipeline/land.py writes
them into landcover.png; `faults` reads that picture back and compares it with the land cover, for `pipeline validate`.
"""
from __future__ import annotations

import json
from dataclasses import dataclass

import geopandas as gpd
import numpy as np

from . import config
from .paths import RAW, SCENE

K = config.OPEN_GROUND
# landcover.png's blue channel is a line, so that the GPU's filter between two cells mixes neighbours on it
FIELD, GRASS, MARSH = 0, 128, 255


@dataclass
class Measured:
    city: np.ndarray      # bool: the cell's centre is inside the city line
    hard: np.ndarray      # 0..1: the paved or bare share of its dry land, sharpened about one half
    marsh: np.ndarray     # bool: OpenStreetMap maps a wetland there


def hard_share(hard: np.ndarray, soft: np.ndarray) -> np.ndarray:
    """From the shares of each cell under paving, roofs, or bare soil and under grass or trees: 0..1, one half where the
    two are equal, steepened by `steep` so that most cells are plainly one or the other. A cell of water takes the
    nearest land's, so paving runs up to a wharf's edge."""
    from scipy import ndimage
    s = ndimage.gaussian_filter(np.stack([hard, soft]).astype("float32"), (0, K["smooth_cells"], K["smooth_cells"]))
    land = hard + soft >= K["land_min"]
    share = np.where(land, s[0] / np.maximum(s[0] + s[1], 1e-6), 0.0)
    if land.any() and not land.all():
        r, c = ndimage.distance_transform_edt(~land, return_distances=False, return_indices=True)
        share = share[r, c]
    return np.clip((share - 0.5) * K["steep"] + 0.5, 0, 1)


def _city(shape, tr, crs) -> np.ndarray:
    from rasterio.features import rasterize
    g = gpd.read_file(RAW / "city_limits.geojson").to_crs(crs).geometry
    return rasterize(((q, 1) for q in g), out_shape=shape, transform=tr, dtype="uint8").astype(bool)


def _outlines(g, shape, tr, crs) -> np.ndarray:
    from rasterio.features import rasterize
    g = [q for q in g.to_crs(crs).geometry if q is not None and not q.is_empty]
    return rasterize(((q, 1) for q in g), out_shape=shape, transform=tr, dtype="uint8").astype(bool) if g else np.zeros(shape, bool)


def _parks(shape, tr, crs) -> np.ndarray:
    """OpenStreetMap's parks and golf courses, where bare soil is ground being seeded, not a yard."""
    from . import campus_paths
    g = campus_paths.grounds()
    return _outlines(g[g["kind"] == "park"], shape, tr, crs)


def _shares(shape, tr, crs, kinds, step: int, how: str) -> list[np.ndarray]:
    """The share of each cell under each group of land cover classes, reading the raster every `step` metres."""
    import rasterio
    from rasterio.warp import Resampling, reproject
    with rasterio.open(config.LANDCOVER_TIF) as s:
        c = s.read(1, out_shape=(s.height // step, s.width // step), resampling=Resampling[how])
        t = s.transform * s.transform.scale(s.width / c.shape[1], s.height / c.shape[0])
        out = []
        for k in kinds:
            a = np.zeros(shape, "float32")
            reproject(np.isin(c, k).astype("float32"), a, src_transform=t, src_crs=s.crs, dst_transform=tr, dst_crs=crs,
                      resampling=Resampling.average, src_nodata=None, dst_nodata=0)
            out.append(a)
    return out


def measured(shape: tuple[int, int], tr, crs) -> Measured | None:
    """None without the land cover."""
    if not config.LANDCOVER_TIF.exists():
        return None
    from . import park_osm
    paved, bare, soft = _shares(shape, tr, crs, (K["paved_classes"], K["bare_classes"], K["soft_classes"]), 4, "mode")
    seeded = _parks(shape, tr, crs)
    a = park_osm.areas()
    marsh = _outlines(a[a["kind"] == "wetland"], shape, tr, crs)
    return Measured(_city(shape, tr, crs), hard_share(paved + np.where(seeded, 0, bare), soft + np.where(seeded, bare, 0)), marsh)


def lots(shape: tuple[int, int], tr, crs) -> np.ndarray:
    """How green the ground round the buildings is inside the city, 0..1 as `hard_share` leans it: grass and trees against
    paving and bare soil, roofs and roadways left out. A green patch under `lot_min_ha` is not drawn, nor a paved hole that small."""
    from scipy import ndimage
    if not config.LANDCOVER_TIF.exists():
        return np.zeros(shape, "float32")
    green, paved = _shares(shape, tr, crs, (K["lot_green"], K["lot_paved"]), 2, "nearest")
    g = hard_share(green, paved)
    cell = abs(tr.a) * 111320 * np.cos(np.radians(tr.f + tr.e * shape[0] / 2)) * abs(tr.e) * 110540 / 1e4
    for on in (True, False):
        lab, n = ndimage.label((g >= 0.5) == on)
        small = np.bincount(lab.ravel(), minlength=n + 1) * cell < K["lot_min_ha"]
        small[0] = False
        g = np.where(small[lab], 0.4 if on else 0.6, g)
    return np.where(_city(shape, tr, crs), g, 0)


def steps(green: np.ndarray) -> np.ndarray:
    """`lots` as the byte the picture holds: the app blends between 0.3 and 0.7 (look/ground.ts near_green), so everything
    outside is 0 or 255, and four steps between keep the file small."""
    return (np.round(np.clip((green - 0.3) / 0.4, 0, 1) * 5) * 51).astype("uint8")


def faults(lc: np.ndarray, city: np.ndarray, hard: np.ndarray) -> dict[str, tuple[int, int]]:
    """{fault: (cells, of)} of landcover.png against the land cover's own shares: fields drawn inside the city, and
    ground that is all but wholly paved or bare drawn as grass, woods, or marsh."""
    inner = city & np.roll(city, 1, 0) & np.roll(city, -1, 0) & np.roll(city, 1, 1) & np.roll(city, -1, 1)
    sure = inner & (hard >= K["check_hard"])
    return {"field": (int((inner & (lc[..., 2] < GRASS // 2)).sum()), int(inner.sum())),
            "green": (int((sure & (lc[..., 1] < 128)).sum()), int(sure.sum()))}


def check(err) -> None:
    import rasterio
    from PIL import Image
    if not (SCENE / "landcover.png").exists() or not config.LANDCOVER_TIF.exists():
        return
    if json.loads((SCENE / "landcover.json").read_text()).get("channels") != CHANNELS:
        err("landcover.png is from before the ground inside the city was measured; run `pipeline land`")
        return
    lc = np.asarray(Image.open(SCENE / "landcover.png").convert("RGB"))
    with rasterio.open(RAW / "dem_3dep.tif") as r:
        tr, crs = r.transform, r.crs
    # another reading of the raster than the picture's: single metres, 8 m apart, not the commonest class of 4 m blocks
    paved, bare = _shares(lc.shape[:2], tr, crs, (K["paved_classes"], K["bare_classes"]), 8, "nearest")
    got = faults(lc, _city(lc.shape[:2], tr, crs), paved + np.where(_parks(lc.shape[:2], tr, crs), 0, bare))
    if got["field"][0]:
        err(f"landcover.png draws farm fields on {got['field'][0]:,} cells inside the city line; run `pipeline land`")
    bad, of = got["green"]
    if bad > K["check_max"] * max(of, 1):
        err(f"landcover.png draws grass, woods, or marsh on {bad:,} of {of:,} cells the 2022 land cover has as paved or bare; run `pipeline land`")


CHANNELS = "wood, hard, field-grass-marsh"
