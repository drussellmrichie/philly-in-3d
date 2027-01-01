"""Streets drawn between their walls where no curb measures them (DESIGN.md 7). A street whose curbs the City's curb lines
do not give is drawn at the width for its class, centred on the City's centerline. Many of these are the narrowest streets
there are, and the City's line is often a metre or more off the middle, so the roadway ran under the houses along it.

`fit` looks for the first building square to the street on each side, and where the roadway would come nearer to it than
`clear_m` it moves the roadway over, and narrows it only where the two sides leave no room (config.WALL_FIT). It is used by
`pipeline network` for the drawn road and its shift, and read back by `pipeline streets` (data/scene/road_fit.parquet), so
that the cross-section, the parked cars, and the paint stand on the same roadway."""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config
from .geom import to_scene_xy
from .paths import RAW, SCENE

FILE = SCENE / "road_fit.parquet"
W = config.WALL_FIT


def unmeasured(keep: gpd.GeoDataFrame) -> np.ndarray:
    """Which streets (not expressways and ramps, nor a street on a bridge's deck) no curb measures."""
    path = RAW / "street_widths.parquet"
    if not path.exists():
        return np.zeros(len(keep), bool)
    w = pd.read_parquet(path).set_index("seg_id")
    known = w[(w.points >= config.STREET_WIDTH_MIN_POINTS) & w.width_m.notna()].index
    out = ~keep.seg_id.isin(known).values & ~keep["class"].isin(config.STREET_WIDTH_RULE_CLASSES).values
    if "deck_w" in keep:
        out &= ~np.isfinite(keep["deck_w"].values.astype("float64"))
    return out


def walls(line: shapely.LineString, tree: shapely.STRtree, reach: float) -> np.ndarray:
    """(left, right) distance to the first building square to the street at places every `step_m` along it, `reach` where
    there is none within it; places inside a building, and near the street's ends, are left out."""
    n = max(1, int(line.length // W["step_m"]))
    s = (np.arange(n) + 0.5) * line.length / n
    p = shapely.get_coordinates(shapely.line_interpolate_point(line, s))
    t = (shapely.get_coordinates(shapely.line_interpolate_point(line, np.minimum(s + 1, line.length)))
         - shapely.get_coordinates(shapely.line_interpolate_point(line, np.maximum(s - 1, 0))))
    t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
    normal = np.c_[-t[:, 1], t[:, 0]]
    pts = shapely.points(p)
    out = np.full((n, 2), reach)
    for c, sign in enumerate((1.0, -1.0)):
        rays = shapely.linestrings(np.stack([p, p + sign * reach * normal], 1))
        i, j = tree.query(rays, predicate="intersects")
        if len(i):
            np.minimum.at(out[:, c], i, shapely.distance(pts[i], shapely.intersection(rays[i], tree.geometries[j])))
    return out[~np.isin(np.arange(n), tree.query(pts, predicate="intersects")[0])]


def room(at: np.ndarray, width: float) -> tuple[float, float]:
    """(width, shift to the left) of a roadway of `width` between walls at these distances: moved over as little as clears
    the nearer wall by `clear_m`, and narrowed where the two leave no room for it."""
    if not len(at):
        return width, 0.0
    left, right = (float(np.quantile(at[:, c], W["near_q"])) - W["clear_m"] for c in (0, 1))
    w = max(min(width, left + right), W["least_m"])
    lo, hi = w / 2 - right, left - w / 2           # the shifts that clear the right wall and the left
    return w, (lo + hi) / 2 if lo > hi else float(np.clip(0.0, lo, hi))


def fit(keep: gpd.GeoDataFrame, width: np.ndarray, buildings: np.ndarray | None = None) -> pd.DataFrame:
    """seg_id, width_m, and shift_m of each street no curb measures that its walls narrow or move."""
    use = np.flatnonzero(unmeasured(keep) & np.isfinite(width))
    if buildings is None:
        buildings = to_scene_xy(gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["geometry"]).geometry).values
    tree = shapely.STRtree(buildings[shapely.area(buildings) >= W["building_m2"]])
    lines = to_scene_xy(keep.geometry.iloc[use]).values
    rows = []
    for i, g in zip(use, lines):
        if g is None or g.is_empty or g.geom_type != "LineString" or g.length < 2:
            continue
        w, sh = room(walls(g, tree, W["reach_m"]), float(width[i]))
        if width[i] - w >= W["least_change_m"] or abs(sh) >= W["least_change_m"]:
            rows.append((int(keep.seg_id.values[i]), w, sh))
    return pd.DataFrame(rows, columns=["seg_id", "width_m", "shift_m"])


def read() -> pd.DataFrame:
    """What `fit` found, by seg_id; empty before `pipeline network` has run."""
    if not FILE.exists():
        return pd.DataFrame({"width_m": [], "shift_m": []}, index=pd.Index([], name="seg_id"))
    return pd.read_parquet(FILE).drop_duplicates("seg_id").set_index("seg_id")
