"""Dates from earlier vintages of the City's building footprints (DESIGN.md 6.2 rule 6b and 6.4 rule 5;
reports/vintages.md).

The City has published its building outlines three times before the current layer, each drawn from a dated flight
(config.VINTAGES): 1996 (stereo-plotted from photos of 24 March 1996; a row of houses is often one polygon), 1996
updated from photos of spring 2004 (each feature says whether it was redrawn in 2004 or kept from 1996), and 2015
(Pictometry outlines from the spring 2015 flight). For every current footprint `run` measures the share of its area that
each vintage covers; the first vintage that covers it (every later one covering it too) bounds when it was built. The
table, data/scene/vintages_firstseen.parquet, is keyed by fid and carries each footprint's bin, which
`export.clean_years` checks before using it. `report` measures, for every footprint of an older vintage, the share the
later vintages cover (one that is gone was demolished in between), the vintages against recorded years and L&I's
demolitions, and the scene against each vintage.

    uv run pipeline fetch --only vintages       # the three vintages and L&I's demolitions table (about 200 MB)
    uv run pipeline vintages                    # the table (after `buildings`; part of `pipeline all`)
    uv run python -m pipeline.vintages report   # after `export`: reports/vintages.md (about 10 minutes)
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import shapely

from . import config
from .paths import RAW, SCENE

FOLDER = RAW / "footprint_vintages"
LAYERS = {"1996": "buildings.shp", "2004": "PhiladelphiaBuildings200712.shp", "2015": "PhiladelphiaBuildings2017.shp"}


def load(key: str) -> gpd.GeoDataFrame:
    g = pyogrio.read_dataframe(f"/vsizip/{FOLDER / f'buildings_{key}.zip'}/{LAYERS[key]}")
    g = g.set_crs(config.CRS_WORK, allow_override=True) if g.crs is None else g.to_crs(config.CRS_WORK)
    g = g[g.geometry.notna() & ~g.geometry.is_empty].reset_index(drop=True)
    g["geometry"] = shapely.make_valid(g.geometry.values)
    # The 2004 layer also carries about 228,000 buildings outside the city (its redrawn features run well past it);
    # keep only footprints whose centroid lies inside the city limits, as today's layer does.
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_WORK).geometry.union_all()
    return g[g.geometry.centroid.within(city)].reset_index(drop=True)


def covered_share(a: gpd.GeoSeries, b: gpd.GeoSeries) -> np.ndarray:
    """Share of each shape of `a`, shrunk by VINTAGE_INSET_M, that the shapes of `b` (also shrunk) cover."""
    inset = config.VINTAGE_INSET_M / config.FT_TO_M
    ai = shapely.buffer(a.values, -inset)
    bi = shapely.buffer(b.values, -inset)
    area = shapely.area(ai)
    tree = shapely.STRtree(bi)
    ia, ib = tree.query(ai, predicate="intersects")
    inter = shapely.area(shapely.intersection(ai[ia], bi[ib]))
    cov = np.bincount(ia, weights=inter, minlength=len(ai))
    return np.where(area > 0, np.minimum(cov / np.maximum(area, 1e-9), 1.0), np.nan)


def first_seen(share: dict[str, np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
    """For each current footprint, the interval in which it first stood: (after, by), in decimal years. It stood by the
    first vintage that covers it (VINTAGE_MATCH_SHARE) when every later vintage also covers it; before the earliest it is
    open (after = nan). A footprint no vintage covers was built after the last one."""
    keys = [k for k, _, _ in config.VINTAGES]
    dates = {k: d for k, d, _ in config.VINTAGES}
    n = len(next(iter(share.values())))
    after = np.full(n, np.nan)
    by = np.full(n, float(config.YEAR_MAX))
    present = np.stack([share[k] >= config.VINTAGE_MATCH_SHARE for k in keys], 1)
    later_all = np.flip(np.logical_and.accumulate(np.flip(present, 1), 1), 1)   # present in this and every later vintage
    done = np.zeros(n, bool)
    for i, k in enumerate(keys):
        hit = later_all[:, i] & ~done
        by[hit] = dates[k]
        if i > 0:
            after[hit] = dates[keys[i - 1]]
        done |= hit
    after[~done] = dates[keys[-1]]
    return after, by


def run() -> None:
    """The first-appearance table for today's footprints: data/scene/vintages_firstseen.parquet."""
    keys = [k for k, _, _ in config.VINTAGES]
    j = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "bin", "geometry"])
    share = {}
    for k in keys:
        share[k] = covered_share(j.geometry, load(k).geometry)
        print(f"vintages: {k}: covers {np.mean(share[k] >= config.VINTAGE_MATCH_SHARE):.1%} of {len(j):,} footprints",
              flush=True)
    after, by = first_seen(share)
    out = pd.DataFrame({"fid": j.fid.values, "bin": j["bin"].astype(str).values, "after": after, "by": by,
                        **{f"cov_{k}": share[k] for k in keys}})
    out.to_parquet(SCENE / "vintages_firstseen.parquet")
    print(f"vintages: wrote vintages_firstseen.parquet; first seen after the earliest vintage: "
          f"{int(np.isfinite(after).sum()):,}")


def report() -> None:
    """reports/vintages.md: the vintages against recorded years and recorded demolitions, and the scene against each
    vintage. Run after `pipeline vintages` and `pipeline export`."""
    from . import export
    keys = [k for k, _, _ in config.VINTAGES]
    old = {k: load(k) for k in keys}
    j = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    t = pd.read_parquet(SCENE / "vintages_firstseen.parquet").set_index("fid").reindex(j.fid.values)
    c = export.clean_years(j)
    c.attrs = {}
    out = pd.DataFrame({"fid": j.fid.values, "after": t["after"].values, "by": t["by"].values,
                        **{f"cov_{k}": t[f"cov_{k}"].values for k in keys},
                        "year": j.year.values, "is_est": j.is_est.values, "kind": j.kind.values,
                        "area_m2": j.area_sqft.values * config.FT_TO_M ** 2, "height_m": j.height_m.astype(float).values,
                        "start": c.start.values, "conf": c.conf.values, "first_built": j.first_built.values})

    # 2. What each older footprint became: the share of it that the later vintages and today's footprints cover
    gone = []
    for i, k in enumerate(keys):
        g = old[k]
        row = pd.DataFrame({"vintage": k, "idx": np.arange(len(g)), "area_m2": g.geometry.area.values * config.FT_TO_M ** 2})
        for k2 in keys[i + 1:]:
            row[f"cov_{k2}"] = covered_share(g.geometry, old[k2].geometry)
        row["cov_now"] = covered_share(g.geometry, j.geometry)
        if "SOURCE" in g:
            row["source"] = g.SOURCE.values
        row["x"], row["y"] = g.geometry.centroid.x.values, g.geometry.centroid.y.values
        gone.append(row)
    gone = pd.concat(gone, ignore_index=True)
    gone.to_parquet(SCENE / "vintages_gone.parquet")
    write_report(out, gone, old)


def _share(mask) -> str:
    return f"{np.mean(mask):.1%}" if len(mask) else "n/a"


def write_report(out: pd.DataFrame, gone: pd.DataFrame, old: dict) -> None:
    """Accuracy against the assessor's recorded years and L&I's recorded demolitions, into reports/vintages.md
    (generated)."""
    from .paths import REPORTS
    T = config.VINTAGE_MATCH_SHARE
    lines = ["# Footprint vintages: first appearance and demolitions (prototype)", "",
             "Generated by `uv run pipeline vintages` (pipeline/vintages.py). Nothing here feeds the scene.", ""]
    rec = out[out.year.notna() & ~out.is_est]
    lines += [f"Current footprints: {len(out):,}; with a recorded (not estimated) assessor year: {len(rec):,}.", ""]

    # A. Detection: share of recorded buildings that each vintage covers, by recorded year and size
    bins = [0, 1990, 1996, 1997, 2004, 2005, 2015, 2016, 2030]
    lab = ["before 1990", "1990-1995", "1996", "1997-2003", "2004", "2005-2014", "2015", "2016 on"]
    rec = rec.assign(period=pd.cut(rec.year, bins, right=False, labels=lab),
                     size=pd.cut(rec.area_m2, [0, 40, 100, 1000, 1e9], labels=["<40 m2", "40-100 m2", "100-1000 m2", ">1000 m2"]))
    lines += ["## Share of buildings with a recorded year that each vintage covers", "",
              f"Covered: at least {T:.0%} of the footprint, each footprint shrunk by {config.VINTAGE_INSET_M} m first. "
              "A building recorded before a vintage's photo date should be covered; one recorded after should not.", "",
              "| recorded year | buildings | 1996 | 2004 | 2015 |", "|---|---|---|---|---|"]
    for p, g in rec.groupby("period", observed=True):
        lines.append(f"| {p} | {len(g):,} | " + " | ".join(_share(g[f"cov_{k}"] >= T) for k in ("1996", "2004", "2015")) + " |")
    lines += ["", "### Recorded before 1990, by footprint size: not covered (a false 'new')", "",
              "| size | buildings | 1996 | 2004 | 2015 |", "|---|---|---|---|---|"]
    o = rec[rec.year < 1990]
    for s, g in o.groupby("size", observed=True):
        lines.append(f"| {s} | {len(g):,} | " + " | ".join(_share(g[f"cov_{k}"] < T) for k in ("1996", "2004", "2015")) + " |")

    # B. Dating: does the recorded year fall in the interval the vintages give?
    r = rec[rec.year >= 1997].copy()
    tol = 1.0
    r["in"] = (r.year >= np.floor(r["after"].fillna(-1e9)) - tol) & (r.year <= np.ceil(r["by"]) + tol)
    lines += ["", "## Buildings recorded from 1997: does the recorded year fall in the vintages' interval?", "",
              "The interval runs from the last vintage that does not cover the footprint to the first that does (every "
              f"later one covering it too), widened by {tol:.0f} year each side for construction time and rounding.", "",
              "| recorded year | buildings | in interval | first seen in 1996 or before |", "|---|---|---|---|"]
    for p, g in r.groupby("period", observed=True):
        lines.append(f"| {p} | {len(g):,} | {_share(g['in'])} | {_share(g['after'].isna())} |")

    # C. What the vintages would change in the scene
    s = out
    contra_new = s[(s.start < 1994) & s["after"].notna()]          # scene: standing before 1994; footprints: first seen after 1996
    contra_old = s[s["after"].isna() & (s.start > 1996.23 + 2)]    # scene: starts after the 1996 footprints already show it
    lines += ["", "## Scene start years the vintages contradict", "",
              f"- Standing in the scene before 1994 but first seen in a vintage after 1996: {len(contra_new):,} buildings, "
              f"{contra_new.area_m2.sum() / 1e4:,.0f} ha. By confidence: "
              + ", ".join(f"conf {k} {v:,}" for k, v in contra_new.conf.value_counts().sort_index().items()) + ".",
              f"- Starting in the scene after 1998 though the 1996 footprints already show it: {len(contra_old):,} buildings "
              f"({contra_old.area_m2.sum() / 1e4:,.0f} ha). By confidence: "
              + ", ".join(f"conf {k} {v:,}" for k, v in contra_old.conf.value_counts().sort_index().items()) + ".", ""]
    und = s[s.year.isna()]
    keys = [k for k, _, _ in config.VINTAGES]
    dates = [d for _, d, _ in config.VINTAGES]
    lines += [f"Buildings with no assessor year: {len(und):,}. First seen in 1996 or before: {und['after'].isna().sum():,}; "
              + "; ".join(f"after {k}: {int((und['after'] == d).sum()):,}" for k, d in zip(keys, dates)) + ".", ""]
    big = und[und.area_m2 > 1000]
    lines += [f"Of these, larger than 1,000 m2: {len(big):,}; first seen in 1996 or before: {big['after'].isna().sum():,}; "
              f"standing in the scene before 1900: {(big.start < 1900).sum():,}.", ""]

    # D. Demolitions
    dem = pd.read_csv(FOLDER / "demolitions.csv")
    dem["done"] = pd.to_datetime(dem.completed_date, errors="coerce", utc=True)
    dem = dem[dem.done.notna() & dem.lng.notna()].copy()
    dem["t"] = dem.done.dt.year + (dem.done.dt.dayofyear - 1) / 365.25
    full = dem[dem.typeofwork.isin(["FULL", "CITY DEMOLITION", "MAJOR DEMOLITION", "CASE"])]
    pts = gpd.GeoDataFrame(full[["t", "typeofwork"]], geometry=gpd.points_from_xy(full.lng, full.lat),
                           crs="EPSG:4326").to_crs(config.CRS_WORK)
    g04 = old["2004"].reset_index(drop=True)
    gd = gone[gone.vintage == "2004"].reset_index(drop=True)
    gd["gone_2015"] = gd["cov_2015"] < 0.25
    gd["gone_now"] = gd["cov_now"] < 0.25
    hit = gpd.sjoin(pts, gpd.GeoDataFrame({"i": np.arange(len(g04))}, geometry=g04.geometry.values, crs=config.CRS_WORK),
                    predicate="within", how="inner")
    w = hit[(hit.t > 2007) & (hit.t < 2015.3)]
    w2 = hit[hit.t > 2015.3]
    lines += ["## Demolitions: 2004 footprints gone from later vintages", "",
              "A 2004 footprint is gone when later footprints cover less than 25% of it (shrunk as above). Checked against "
              f"L&I's completed demolitions (full, major, city, and case demolitions with a completion date and a location: "
              f"{len(full):,}, from {full.t.min():.0f}).", "",
              f"- 2004 footprints: {len(gd):,}; gone by 2015: {gd.gone_2015.sum():,} ({gd[gd.gone_2015].area_m2.sum() / 1e4:,.0f} ha); "
              f"gone today: {gd.gone_now.sum():,} ({gd[gd.gone_now].area_m2.sum() / 1e4:,.0f} ha).",
              f"- L&I demolitions completed between 2007 and the 2015 flight inside a 2004 footprint: {len(w):,}. The footprint "
              f"is gone by 2015 for {_share(gd.gone_2015.values[w.i.values])}, and less than 75% covered in 2015 for "
              f"{_share(gd.cov_2015.values[w.i.values] < 0.75)} (a row is often one polygon, so one house leaves most of it standing).",
              f"- Completed after the 2015 flight inside a 2004 footprint: {len(w2):,}. Still at least 75% covered in 2015, "
              f"as it should be: {_share(gd.cov_2015.values[w2.i.values] >= 0.75)}; gone today: {_share(gd.gone_now.values[w2.i.values])}."]
    big_gone = gd[gd.gone_2015 & (gd.area_m2 > 200)]
    with_rec = np.zeros(len(gd), bool)
    with_rec[w.i.values] = True
    lines += [f"- 2004 footprints over 200 m2 gone by 2015: {len(big_gone):,}; with an L&I demolition completed 2007 to 2015 "
              f"inside: {_share(with_rec[big_gone.index])} (the table starts in 2007, so a building demolished in 2004 to 2006 "
              "has none, and a demolition is located by its address point, which can fall outside a large footprint)."]
    g96 = gone[gone.vintage == "1996"]
    lines += [f"- 1996 footprints: {len(g96):,}; gone by 2004: {(g96.cov_2004 < 0.25).sum():,} "
              f"({g96[g96.cov_2004 < 0.25].area_m2.sum() / 1e4:,.0f} ha); gone today: {(g96.cov_now < 0.25).sum():,} "
              f"({g96[g96.cov_now < 0.25].area_m2.sum() / 1e4:,.0f} ha). No recorded demolitions cover 1996 to 2006.", ""]
    (REPORTS / "vintages.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {REPORTS / 'vintages.md'}")


if __name__ == "__main__":
    import sys
    if sys.argv[1:] == ["report"]:
        report()
    else:
        run()
