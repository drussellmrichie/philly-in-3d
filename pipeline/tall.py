"""Sourced dates for tall buildings, and the height-for-era rule (DESIGN.md 6.2 rule 7).

The assessor's `year_built` on a parcel can belong to an earlier building than the one the city's LiDAR measured,
which put present-day towers in the 1880s and 1910s. Two remedies:

1. Every footprint that matches a completed building in the Council on Tall Buildings and Urban Habitat's
   Skyscraper Center list for Philadelphia takes that building's completion year (`ctbuh` in data/raw, fetched by
   the build inputs, or `pipeline fetch --only ctbuh` for today's). A match is a CTBUH point within TALL_MATCH_DIST_M of the footprint whose height
   agrees within TALL_MATCH_HEIGHT_RATIO; each CTBUH building matches at most one footprint, the closest in height.
   `data/manual/tall_buildings.yaml` adds or overrides entries by `bin`, each with a source.
2. Any other building of TOWER_MIN_HEIGHT_M or more may not stand before a building of its height was possible:
   if it is taller than every sourced building standing at its start year, its year is unknown and it starts when
   TALL_PEERS_REQUIRED sourced buildings at least that tall stand (# heuristic: late rather than early).
"""
from __future__ import annotations

import json
import re

import geopandas as gpd
import numpy as np
import pandas as pd
import yaml

from . import config
from .paths import MANUAL, RAW, REPORTS

CTBUH_JSON = RAW / "ctbuh_philadelphia.json"
CTBUH_PAGE = "https://www.skyscrapercenter.com/city/philadelphia/map"
CTBUH_BUILDING = "https://www.skyscrapercenter.com/building/{slug}/{id}"
MANUAL_FILE = MANUAL / "tall_buildings.yaml"
KEEP = ["id", "name_intl", "name_local", "address", "status", "completed", "start", "latitude", "longitude",
        "height_architecture", "height_roof", "height_tip", "floors_above", "demolished"]


def fetch(m: dict, force: bool, record, download) -> None:
    """The Skyscraper Center's city map page embeds its building list as JSON; keep the fields used here."""
    if CTBUH_JSON.exists() and not force and "ctbuh" in m:
        return
    import requests
    r = requests.get(CTBUH_PAGE, timeout=60, headers={"User-Agent": "open-philly-pipeline/1.0"})
    r.raise_for_status()
    i = r.text.index("buildings = ") + len("buildings = ")
    data, _ = json.JSONDecoder().raw_decode(r.text[i:])
    rows = [{k: b.get(k) for k in KEEP} for b in data]
    CTBUH_JSON.write_text(json.dumps(rows, indent=1), encoding="utf-8")
    record(m, "ctbuh", CTBUH_JSON, CTBUH_PAGE,
           f"CTBUH Skyscraper Center, Philadelphia: {len(rows)} buildings (id, names, status, completion year, heights, "
           "coordinates). Free to use with a citation of CTBUH (https://www.skyscrapercenter.com/faq); its images are not.")


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def load_ctbuh() -> pd.DataFrame:
    """Completed CTBUH buildings: id, name, year, height (roof if given, else architectural), lon, lat, url, and
    rise_from: the construction start where the list gives one before completion (DESIGN.md 6.2 rule 7), else NaN."""
    if not CTBUH_JSON.exists():
        return pd.DataFrame(columns=["id", "name", "year", "height", "lon", "lat", "url", "demolished", "rise_from"])
    d = pd.DataFrame(json.loads(CTBUH_JSON.read_text(encoding="utf-8")))
    d = d[(d.status == "COM") & d.completed.notna() & d.latitude.notna()].copy()
    for c in ("height_roof", "height_architecture", "latitude", "longitude", "completed", "demolished", "start"):
        d[c] = pd.to_numeric(d[c], errors="coerce")
    d["height"] = d.height_roof.where(d.height_roof > 0, d.height_architecture)
    d["name"] = d.name_intl.fillna(d.name_local)
    d["url"] = [CTBUH_BUILDING.format(slug=_slug(n), id=i) for n, i in zip(d.name, d.id)]
    d["rise_from"] = d.start.where((d.start > 1600) & (d.start < d.completed))
    return d.rename(columns={"completed": "year", "longitude": "lon", "latitude": "lat"})[
        ["id", "name", "year", "height", "lon", "lat", "url", "demolished", "rise_from"]].reset_index(drop=True)


def load_manual() -> pd.DataFrame:
    if not MANUAL_FILE.exists():
        return pd.DataFrame(columns=["bin", "year", "name", "source", "url", "status"])
    rows = yaml.safe_load(MANUAL_FILE.read_text(encoding="utf-8")).get("buildings") or []
    from . import campus
    sure = {str(r["bin"]) for r in rows if r.get("status", "verified") != "needs_check"}
    new = [r for r in campus.years() if r["bin"] not in sure]   # the college buildings' years, where this file has none
    named = {r["bin"] for r in new}
    return pd.DataFrame([r for r in rows if str(r["bin"]) not in named] + new)


def match(b: gpd.GeoDataFrame, ct: pd.DataFrame) -> pd.DataFrame:
    """One row per matched footprint: index of b, CTBUH id, name, year, height, url, distance."""
    tall = b[b["height_m"].astype(float) >= config.TALL_MATCH_MIN_M]
    if tall.empty or ct.empty:
        return pd.DataFrame(columns=["idx", "id", "name", "year", "rise_from", "ct_height", "url", "dist_m"])
    pts = gpd.GeoDataFrame(ct, geometry=gpd.points_from_xy(ct.lon, ct.lat), crs=4326).to_crs(b.crs)
    ft = 1 / config.FT_TO_M
    pairs = gpd.sjoin_nearest(pts, tall[["height_m", "geometry"]], how="inner",
                              max_distance=config.TALL_MATCH_DIST_M * ft, distance_col="dist")
    # sjoin_nearest gives the nearest footprint; also try every footprint within range so a tower beside a lower
    # neighbour still finds itself
    near = gpd.sjoin(pts.assign(geometry=pts.buffer(config.TALL_MATCH_DIST_M * ft)), tall[["height_m", "geometry"]],
                     predicate="intersects", how="inner")
    near["dist"] = [pts.geometry.iloc[int(i)].distance(tall.geometry.loc[j]) for i, j in zip(near.index, near.index_right)]
    cand = pd.concat([pairs, near])
    cand = cand[~cand.duplicated(subset=["id", "index_right"])].copy()
    ratio = cand["height_m"].astype(float) / cand["height"].astype(float)
    lo, hi = config.TALL_MATCH_HEIGHT_RATIO
    cand = cand[(ratio >= lo) & (ratio <= hi)].copy()
    cand["score"] = (np.log(cand["height_m"].astype(float) / cand["height"].astype(float))).abs() + cand["dist"] / (100 * ft)
    cand = cand.sort_values("score")
    used_ct, used_fp, rows = set(), set(), []
    for _, r in cand.iterrows():
        if r["id"] in used_ct or r["index_right"] in used_fp:
            continue
        used_ct.add(r["id"]); used_fp.add(r["index_right"])
        rows.append({"idx": r["index_right"], "id": r["id"], "name": r["name"], "year": float(r["year"]),
                     "rise_from": float(r.get("rise_from", np.nan)) if pd.notna(r.get("rise_from", np.nan)) else np.nan,
                     "ct_height": float(r["height"]), "url": r["url"], "dist_m": float(r["dist"]) * config.FT_TO_M})
    return pd.DataFrame(rows)


def sourced_years(b: gpd.GeoDataFrame) -> tuple[pd.Series, pd.Series, pd.DataFrame, pd.DataFrame]:
    """(completion year by index of b for sourced footprints, construction start by index where sourced, CTBUH matches,
    CTBUH table). data/manual/tall_buildings.yaml overrides both by bin (`year`, optional `rise_from`)."""
    ct = load_ctbuh()
    m = match(b, ct)
    years = pd.Series(m["year"].values, index=m["idx"].values, dtype=float) if len(m) else pd.Series(dtype=float)
    rise = pd.Series(m["rise_from"].values, index=m["idx"].values, dtype=float).dropna() if len(m) else pd.Series(dtype=float)
    man = load_manual()
    if len(man):
        by_bin = pd.Series(b.index, index=b["bin"].astype(str))
        for r in man.itertuples():
            if str(r.bin) in by_bin.index and getattr(r, "status", "verified") != "needs_check":
                i = by_bin[str(r.bin)]
                years.loc[i] = float(r.year)
                rf = getattr(r, "rise_from", None)
                if rf is not None and pd.notna(rf) and float(rf) < float(r.year):
                    rise.loc[i] = float(rf)
                elif i in rise.index:
                    rise = rise.drop(i)
    rise = rise[rise.index.isin(years.index)]
    rise = rise[rise < years.reindex(rise.index)]
    return years, rise, m, ct


def peers_curve(ct: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Sourced buildings (CTBUH completed, not demolished before today) as (year, height) arrays."""
    if ct.empty:
        return np.array([]), np.array([])
    return ct["year"].values.astype(float), ct["height"].values.astype(float)


def plausible_start(h: float, start: float, years: np.ndarray, heights: np.ndarray) -> float:
    """`start` if some sourced building at least TALL_PEER_HEIGHT_SHARE x `h` tall stood by then; otherwise
    the year by which TALL_PEERS_REQUIRED such buildings stood (or `start` if never)."""
    tall_enough = np.sort(years[heights >= h * config.TALL_PEER_HEIGHT_SHARE])
    if len(tall_enough) and tall_enough[0] <= start:
        return start
    k = config.TALL_PEERS_REQUIRED
    if len(tall_enough) >= k:
        return max(start, float(tall_enough[k - 1]))
    if len(tall_enough):
        return max(start, float(tall_enough[-1]))
    return start


def write_report(b: gpd.GeoDataFrame, m: pd.DataFrame, ct: pd.DataFrame, moved: pd.DataFrame) -> None:
    lines = ["# Tall buildings", "",
             "Generated by `pipeline export` (`pipeline/tall.py`, DESIGN.md 6.2 rule 7). Completion years from the CTBUH "
             "Skyscraper Center replace the assessor's year on matched footprints; other buildings of "
             f"{config.TOWER_MIN_HEIGHT_M:.0f} m or more start no earlier than a building of their height was standing.",
             "", f"## Matched to CTBUH ({len(m)})", "",
             "\"check\" marks a CTBUH year more than 30 years from a recorded (not estimated) assessor year: usually the "
             "assessor's year is an older building's, but a conversion recorded as a completion would also show this way.",
             "",
             "| CTBUH building | bin | height LiDAR / CTBUH (m) | assessor year | CTBUH completed | distance (m) | |",
             "|---|---|---|---|---|---|---|"]
    for r in m.sort_values("ct_height", ascending=False).itertuples():
        row = b.loc[r.idx]
        ay = "" if pd.isna(row["year"]) else f"{row['year']:.0f}"
        check = "check" if (not pd.isna(row["year"]) and not bool(row["is_est"]) and abs(row["year"] - r.year) > 30) else ""
        lines.append(f"| [{r.name}]({r.url}) | {row['bin']} | {float(row['height_m']):.0f} / {r.ct_height:.0f} | {ay} | "
                     f"{r.year:.0f} | {r.dist_m:.0f} | {check} |")
    unmatched_ct = ct[~ct["id"].isin(m["id"]) & (ct["height"] >= 100)]
    lines += ["", f"## CTBUH buildings of 100 m or more with no footprint matched ({len(unmatched_ct)})", "",
              "| CTBUH building | completed | height (m) |", "|---|---|---|"]
    lines += [f"| [{r.name}]({r.url}) | {r.year:.0f} | {r.height:.0f} |" for r in unmatched_ct.itertuples()]
    lines += ["", f"## Moved later by the height-for-era rule ({len(moved)})", "",
              "These need a sourced year (`data/manual/tall_buildings.yaml`).", "",
              "| bin | name | height (m) | start before | start after |", "|---|---|---|---|---|"]
    for r in moved.sort_values("height", ascending=False).itertuples():
        nm = "" if pd.isna(r.name) else r.name
        lines.append(f"| {r.bin} | {nm} | {r.height:.0f} | {r.before:.0f} | {r.after:.0f} |")
    (REPORTS / "tall_buildings.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
