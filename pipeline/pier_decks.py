"""Piers the City outlines as buildings, drawn as the decks they are (docs/design/landmarks.md, Piers).

The City's footprint layer holds the outlines of the river piers (`bin` starting with config.PIER_DECK_BIN), each with
one height. Where the 2025 LiDAR finds a roof on less than config.PIER_DECK_MAX_ROOF_SHARE of the outline
(data/scene/gone.parquet, `roof_share`, measured by pipeline/gone.py), the outline is an open deck or a walkway, and a
height above the deck's own is something that stands beside it or stood on it: the river walk at Waterfront Square has
the 78 m of the towers next to it. Such an outline is drawn no higher than config.PIER_DECK_M, with plain walls. A shed
on a pier has its own footprint and is untouched, and so is a pier whose roof the survey finds. Where such a pier is drawn in
levels (pipeline/roof_levels.py), a raised piece stays only if it is a building (`lowered`): another building's outline or an older
survey's covers it, or it is a newer shed listed by eye (data/manual/building_review.yaml, `sheds`).
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import shapely

from . import config
from .paths import SCENE


def is_deck(bins: pd.Series, roof_share: pd.Series, covered: pd.Series) -> pd.Series:
    return (bins.astype(str).str.startswith(config.PIER_DECK_BIN) & (roof_share < config.PIER_DECK_MAX_ROOF_SHARE)
            & (covered >= config.PIER_DECK_MIN_COVERED))


def decks() -> set[str]:
    """The `bin`s of the piers drawn as open decks."""
    f = SCENE / "gone.parquet"
    if not f.exists():   # the Center City sample, or before the buildings step
        return set()
    g = pd.read_parquet(f, columns=["bin", "roof_share", "covered"])
    return set(g.loc[is_deck(g["bin"], g["roof_share"], g["covered"]), "bin"].astype(str))


def bare(bins: pd.Series, roof_share: pd.Series, height_m: pd.Series) -> pd.Series:
    """Piers whose edges take a deck's walls though too little of the outline was surveyed to judge it (`is_deck`): one
    on open water with no roof point at all, and no taller than a deck in the City's own height, or with none."""
    return bins.astype(str).str.startswith(config.PIER_DECK_BIN) & (roof_share == 0) & ~(height_m > config.PIER_DECK_M)


def deck_walls() -> set[str]:
    """The `bin`s of the piers whose walls are a deck's: plain, in the tone of concrete (config.PIER_DECK_WALL)."""
    f = SCENE / "gone.parquet"
    if not f.exists():
        return set()
    g = pd.read_parquet(f, columns=["bin", "roof_share"])
    b = pd.read_parquet(SCENE / "buildings_joined.parquet", columns=["bin", "height_m"])   # the City's heights, not yet filled in
    g = g.assign(bin=g["bin"].astype(str)).drop_duplicates("bin").merge(
        b[["bin", "height_m"]].assign(bin=b["bin"].astype(str)).drop_duplicates("bin"), on="bin", how="left")
    return decks() | set(g.loc[bare(g["bin"], g["roof_share"], g["height_m"]), "bin"])


def deck_parts(rows) -> np.ndarray:
    """Which rows of the export's buildings (`bin`, `height_m`) are parts of a pier that take a deck's walls though the survey
    found a roof on the pier: those no higher than config.PIER_LOW_M. What stands higher is a building (`lowered`)."""
    pier = rows["bin"].astype(str).str.startswith(config.PIER_DECK_BIN).to_numpy()
    return pier & (rows["height_m"].to_numpy(dtype=float) <= config.PIER_LOW_M)


def covered_by(a, b) -> np.ndarray:
    """The share of each shape of `a` that the shapes of `b` cover together."""
    a, b = np.asarray(a, dtype=object), np.asarray(b, dtype=object)
    out = np.zeros(len(a))
    if not len(a) or not len(b):
        return out
    tree = shapely.STRtree(b)
    for i, g in enumerate(a):
        near = tree.query(g, predicate="intersects")
        if len(near):
            out[i] = shapely.intersection(shapely.union_all(b[near]), g).area / max(g.area, 1e-9)
    return out


def buildings_on(piers: np.ndarray, scene=SCENE) -> np.ndarray:
    """The outlines (feet) that say a building stands on a pier: the City's own today, but for piers and for those that are gone
    (a yard of containers can have an outline), and the three older surveys' (pipeline/vintages.py), but for the piers' own."""
    from . import vintages
    b = gpd.read_parquet(scene / "buildings_joined.parquet", columns=["bin", "geometry"]).to_crs(config.CRS_WORK)
    b["bin"] = b["bin"].astype(str)
    gone = set()
    if (scene / "gone.parquet").exists():
        g = pd.read_parquet(scene / "gone.parquet", columns=["bin", "cls"])
        gone = set(g["bin"].astype(str)[g["cls"].str.startswith("gone")])
    own = b.geometry.values[(~b["bin"].str.startswith(config.PIER_DECK_BIN) & ~b["bin"].isin(gone)).to_numpy()]
    tree = shapely.STRtree(piers)
    out = [np.asarray(own)[np.unique(tree.query(own, predicate="intersects")[0])]]
    for key, *_ in config.VINTAGES:
        f = pyogrio.read_dataframe(f"/vsizip/{vintages.FOLDER / f'buildings_{key}.zip'}/{vintages.LAYERS[key]}", columns=[])
        g = np.asarray((f if f.crs is None else f.to_crs(config.CRS_WORK)).geometry.values)
        g = shapely.make_valid(g[np.unique(tree.query(g)[0])])      # only what is near a pier: repairing the whole city's takes minutes
        i, j = tree.query(g, predicate="intersects")
        most = pd.Series(shapely.area(shapely.intersection(g[i], piers[j])) / shapely.area(piers[j])).groupby(i).max()
        out.append(g[most.index[most <= 0.5].to_numpy()])      # an outline of most of a pier is the pier's
    return np.concatenate(out)


def is_building(parts: gpd.GeoDataFrame, held: np.ndarray, sheds: dict[str, list]) -> np.ndarray:
    """Which parts of piers (`bin`, outlines in feet) are buildings: `held` is the share other outlines cover, and `sheds` has a
    point (feet) in each newer one, seen on the photo."""
    seen = np.array([any(g.covers(shapely.Point(p)) for p in sheds.get(b, ())) for b, g in zip(parts["bin"].astype(str), parts.geometry)], dtype=bool)
    return (held >= config.PIER_HELD_SHARE) | seen


def sheds() -> dict[str, list]:
    from pyproj import Transformer
    from .roof_levels import reviewed
    t = Transformer.from_crs(config.CRS_OUT, config.CRS_WORK, always_xy=True)
    return {b: [t.transform(*p) for p in r["at"]] for b, r in reviewed().items() if r["what"] == "sheds"}


def raised(r: gpd.GeoDataFrame) -> np.ndarray:
    return (r["bin"].astype(str).str.startswith(config.PIER_DECK_BIN) & (r["height_m"] > config.PIER_DECK_M)).to_numpy()


def lowered(r: gpd.GeoDataFrame, scene=SCENE, others: np.ndarray | None = None, new: dict[str, list] | None = None) -> gpd.GeoDataFrame:
    """The roof levels with every raised piece of a pier that is no building given back to the pier's deck: a stack of containers,
    a crane, a ship's gear, or a wreck, which the survey sees as a roof and which is somewhere else the next week."""
    from .building_steps import plain_rings
    up = raised(r)
    if not up.any():
        return r
    q = r[up]
    held = covered_by(q.geometry.values, buildings_on(np.asarray(q.geometry.values), scene) if others is None else others)
    stay = is_building(q, held, sheds() if new is None else new)
    drop = up.copy()
    drop[np.flatnonzero(up)[stay]] = False
    m2 = q.area.to_numpy() * config.FT_TO_M ** 2
    box = shapely.area(shapely.minimum_rotated_rectangle(q.geometry.values)) * config.FT_TO_M ** 2
    look = q[~stay & (m2 >= 400) & (m2 >= 0.9 * box)]
    print(f"piers: of {len(q)} raised pieces, {int(stay.sum())} are buildings and {int((~stay).sum())} go back to the deck; other outlines cover "
          + ", ".join(f"{int(((held >= lo) & (held < hi)).sum())} by {lo:g} to {min(hi, 1):g}" for lo, hi in ((0, .1), (.1, .5), (.5, .7), (.7, 1.01)))
          + f"; {len(look)} of the lowered are large and four-sided (a new shed would be: look at the photo, and list it in building_review.yaml as `sheds`)")
    rows, touched = [], set(r["fid"][drop])
    for fid in touched:
        of = (r["fid"] == fid).to_numpy()
        deck = of & (drop | (r["height_m"] == config.PIER_DECK_M).to_numpy())
        whole = shapely.union_all(shapely.buffer(r.geometry.values[deck], 0.5, join_style="mitre")).buffer(-0.5, join_style="mitre")
        rest = r[of & ~deck]
        if len(rest):
            whole = whole.difference(shapely.union_all(rest.geometry.values))
        got = [(p, config.PIER_DECK_M) for g in shapely.get_parts(whole) if g.geom_type == "Polygon" for p in plain_rings(g) if p.area * config.FT_TO_M ** 2 >= 1]
        got = sorted(got + list(zip(rest.geometry, rest["height_m"])), key=lambda p: -p[0].area)
        b = r["bin"][of].iloc[0]
        rows += [dict(bin=b, fid=fid, part_n=n, height_m=h, area_m2=g.area * config.FT_TO_M ** 2, geometry=g) for n, (g, h) in enumerate(got)]
    out = gpd.GeoDataFrame(rows, columns=list(r.columns), geometry="geometry", crs=r.crs)
    return pd.concat([r[~r["fid"].isin(touched)], out], ignore_index=True)


def check(err, warn, scene=SCENE) -> None:
    """For `pipeline validate`: nothing stands above a pier's deck but a building."""
    f = scene / "roof_levels.parquet"
    if not f.exists():
        return
    r = gpd.read_parquet(f)
    q = r[raised(r)]
    if len(q):
        bad = q[~is_building(q, covered_by(q.geometry.values, buildings_on(np.asarray(q.geometry.values), scene)), sheds())]
        (err if len(bad) else print)(f"piers: {len(bad)} of {len(q)} raised pieces are no building" + (f", on {', '.join(sorted(set(bad['bin'].astype(str)))[:6])}: run `pipeline roof-shapes`" if len(bad) else ""))


def deck_heights(bins: pd.Series, height_m, verbose: bool = True):
    """`height_m` (an array) with the open decks' heights capped at config.PIER_DECK_M."""
    hit = bins.astype(str).isin(decks()).to_numpy()
    over = hit & (height_m > config.PIER_DECK_M)
    if verbose and hit.any():
        print(f"piers: {int(hit.sum())} outlines are open decks; {int((hit & (height_m > 1.5 * config.PIER_DECK_M)).sum())} "
              f"stood more than half as tall again as {config.PIER_DECK_M:g} m (tallest {height_m[hit].max():.1f} m)")
    out = height_m.copy()
    out[over] = config.PIER_DECK_M
    return out
