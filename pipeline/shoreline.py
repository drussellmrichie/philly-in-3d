"""Dated shorelines from NOAA shoreline surveys (T-sheets), DESIGN.md section 7.

NOAA's National Geodetic Survey digitised its historic shoreline surveys into land, water and man-made (pier)
polygons, stored as Access personal geodatabases (.mdb) inside the NSDE downloads. This module reads them, and
`dated_water` turns them, with today's TIGER water, into water polygons that each carry a start and end year:

- Only a band around the main rivers changes; water elsewhere is TIGER from 1600.
- The band is cut into cells by which surveys cover them. In each cell the surveys and TIGER (today) follow each
  other in time; each state holds from the midpoint with the one before to the midpoint with the one after.
- The earliest survey of a cell holds back to 1600, except its piers and wharves: land attached to the bank but
  narrower than 2 x PIER_OPENING_M. Their date is unknown, so each takes the `first_built` of the nearest block
  (DESIGN.md rule 6) and is water before it.
"""
from __future__ import annotations

import io
import struct
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyproj
import shapely
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon

from . import config
from .paths import RAW, REPORTS, SCENE

NOAA_DIR = RAW / "noaa"


# ---------------------------------------------------------------------------
# Fetch and read
# ---------------------------------------------------------------------------

def fetch(m: dict, force: bool, record, download) -> None:
    NOAA_DIR.mkdir(parents=True, exist_ok=True)
    for s in config.SHORELINE_SURVEYS:
        key = f"noaa_{s['sheet']}"
        dest = NOAA_DIR / f"{s['sheet']}.zip"
        if dest.exists() and not force and key in m:
            continue
        url = config.NOAA_NSDE.format(sheet=s["sheet"])
        print(f"{key}: downloading")
        download(url, dest)
        record(m, key, dest, url, f"NOAA NGS shoreline survey {s['sheet']} with project {s['project']} vectors; public domain.")


def _decode_shape(blob) -> object:
    """An ESRI shape blob (the shapefile record format, as stored in a personal geodatabase) as a shapely geometry."""
    if not blob:
        return None
    b = bytes(blob)
    st = struct.unpack_from("<i", b, 0)[0] & 0xFF
    if st in (1, 9, 11, 21):
        return Point(struct.unpack_from("<2d", b, 4))
    nparts, npts = struct.unpack_from("<2i", b, 36)
    parts = list(struct.unpack_from(f"<{nparts}i", b, 44)) + [npts]
    pts = np.frombuffer(b, dtype="<f8", count=2 * npts, offset=44 + 4 * nparts).reshape(-1, 2)
    rings = [pts[parts[i]:parts[i + 1]] for i in range(nparts)]
    if st in (3, 10, 13, 23):
        ls = [LineString(r) for r in rings if len(r) >= 2]
        return ls[0] if len(ls) == 1 else MultiLineString(ls)
    if st in (5, 15, 19, 25):
        # Shapefile rings: outer rings clockwise, holes counter-clockwise, in any order. Rebuild with polygonize
        # semantics: each hole goes into the outer ring that contains it.
        outers = [Polygon(r) for r in rings if len(r) >= 4 and not shapely.is_ccw(shapely.LinearRing(r))]
        holes = [Polygon(r) for r in rings if len(r) >= 4 and shapely.is_ccw(shapely.LinearRing(r))]
        polys = []
        for o in outers:
            inner = [h for h in holes if o.contains(h.representative_point())]
            polys.append(Polygon(o.exterior.coords, [h.exterior.coords for h in inner]))
        if not polys:
            return None
        return polys[0] if len(polys) == 1 else MultiPolygon(polys)
    raise ValueError(f"unhandled shape type {st}")


def _tables(project: str, sheet: str) -> dict[str, gpd.GeoDataFrame]:
    """The NAD83 line and polygon tables of a project geodatabase, in EPSG:4326."""
    from access_parser import AccessParser  # reads .mdb without the Access driver (none for 64-bit Python here)

    zp = zipfile.ZipFile(NOAA_DIR / f"{sheet}.zip")
    inner = next(n for n in zp.namelist() if n.lower().endswith(".zip"))
    iz = zipfile.ZipFile(io.BytesIO(zp.read(inner)))
    mdb_name = next(n for n in iz.namelist() if n.lower().endswith(".mdb"))
    cache = NOAA_DIR / "_mdb"
    cache.mkdir(exist_ok=True)
    mdb = cache / f"{project}.mdb"
    if not mdb.exists():
        mdb.write_bytes(iz.read(mdb_name))
    db = AccessParser(str(mdb))
    gc, sr = db.parse_table("GDB_GeomColumns"), db.parse_table("GDB_SpatialRefs")
    srs = dict(zip(sr["SRID"], sr["SRTEXT"]))
    out = {}
    for table, srid in zip(gc["TableName"], gc["SRID"]):
        low = table.lower()
        if not low.endswith("_83") or not (low.endswith("lines_83") or low.endswith("polys_83")):
            continue
        d = db.parse_table(table)
        gcol = next(k for k in d if k.upper() == "SHAPE")
        geoms = [_decode_shape(x) for x in d[gcol]]
        attrs = {k.lower(): v for k, v in d.items() if k != gcol}
        g = gpd.GeoDataFrame(attrs, geometry=geoms, crs=pyproj.CRS.from_wkt(srs[srid]))
        out["lines" if low.endswith("lines_83") else "polys"] = g[g.geometry.notna()].to_crs(4326)
    return out


def _line_years(lines: gpd.GeoDataFrame) -> pd.Series:
    col = "src_date" if "src_date" in lines else "surveydate"
    return pd.to_numeric(lines[col].astype(str).str[:4], errors="coerce")


def load_surveys() -> list[dict]:
    """One dict per survey: project, year, and how it was set; coverage, water, and land (EPSG:2272). `land` is the
    survey's land within SHORELINE_TRUST_M of its own shorelines: elsewhere (the far side of a closure line, a sheet
    edge drawn across a river) the polygons call land what the survey did not map."""
    scene = shapely.box(*config.SCENE_BBOX)
    out = []
    for s in config.SHORELINE_SURVEYS:
        t = _tables(s["project"], s["sheet"])
        polys = t["polys"]
        polys = polys[polys.intersects(scene)]
        kind = (polys["f_name"]).astype(str).str.lower()
        yrs = _line_years(t["lines"][t["lines"].intersects(scene)]).dropna()
        yrs = yrs[(yrs > 1800) & (yrs < 2000)]
        year, how = (int(np.median(yrs)), f"median line date ({len(yrs)} lines)") if len(yrs) else (s["index_year"], "NOAA index")
        work = polys.to_crs(config.CRS_WORK)
        geom = shapely.make_valid(work.geometry.values)
        lines = t["lines"][t["lines"].intersects(scene)].to_crs(config.CRS_WORK)
        code = pd.to_numeric(lines["feature" if "feature" in lines else "f_code"], errors="coerce")
        shore = lines[~code.isin(config.SHORELINE_EDGE_CODES)]
        edges = shapely.union_all(lines[code.isin(config.SHORELINE_EDGE_CODES)].geometry.values)
        # flat ends: a shoreline that stops (at a closure or the sheet edge) vouches for nothing beyond its end
        reach = shapely.union_all(shore.geometry.buffer(config.SHORELINE_TRUST_M / config.FT_TO_M, cap_style="flat", join_style="mitre").values)
        coverage = shapely.union_all(geom).buffer(0)
        water = shapely.union_all(geom[(kind == "water").values]).buffer(0)
        out.append({
            "project": s["project"], "sheet": s["sheet"], "sheets": s["sheets"], "year": year, "year_how": how,
            "index_year": s["index_year"], "line_years": yrs.value_counts().sort_index().to_dict(),
            "coverage": coverage, "water": water, "edges": edges,
            "land": coverage.difference(water).intersection(reach.buffer(1).buffer(-1)),
        })
    return sorted(out, key=lambda d: d["year"])


# ---------------------------------------------------------------------------
# Dating
# ---------------------------------------------------------------------------

def epoch_bounds(years: list[float], first: float = 1600.0, last: float = config.FOREVER) -> list[tuple[float, float]]:
    """Intervals for states observed in `years` (ascending): each runs from the midpoint with the previous state
    to the midpoint with the next; the first starts at `first` and the last never ends."""
    mids = [(a + b) / 2 for a, b in zip(years[:-1], years[1:])]
    return list(zip([first] + mids, mids + [last]))


def survey_land(s: dict, today: shapely.Geometry, touch_ft: float) -> shapely.Geometry:
    """The land a survey vouches for: its trusted land (near its own shorelines), plus each piece of today's water
    that the survey calls land beyond that, when the piece is enclosed by what the survey mapped. A piece within
    `touch_ft` of an edge or closure line, or of the coverage boundary, lies where the survey may not have looked
    (a river upstream of a closure line), and today's water stands there."""
    open_ = today.intersection(s["coverage"]).difference(s["water"]).difference(s["land"])
    rim = s["coverage"].boundary.union(s["edges"]).buffer(touch_ft)
    shut = [p for p in getattr(open_, "geoms", [open_]) if p.geom_type == "Polygon" and not p.intersects(rim)]
    return shapely.union_all([s["land"]] + shut) if shut else s["land"]


def piers(land: shapely.Geometry, opening_ft: float, min_area_ft2: float) -> list[shapely.Geometry]:
    """Parts of `land` narrower than 2 x opening_ft that touch the rest of it: piers, wharves, and slips' sides.
    # heuristic: width is the only test; a narrow natural spit attached to the bank also counts."""
    core = land.buffer(-opening_ft, join_style="mitre").buffer(opening_ft, join_style="mitre")
    thin = land.difference(core)
    parts = [p for p in getattr(thin, "geoms", [thin]) if p.area >= min_area_ft2]
    return [p for p in parts if p.distance(core) < 1.0]


def carried_standing(last_water: shapely.Geometry, t: float, standing: list, starts: list[float]) -> list[tuple]:
    """Rows (geometry, t, start) that keep standing water wet between the last survey state and its own date.

    `last_water` is the water of a cell's last survey state, which ends at `t`; the state after it is TIGER's flowing
    water alone. A lake that the survey drew as water (a dammed reach) would be water, then land from `t`, then water
    again from its own start. The part of each such lake that the survey shows is carried from `t` to that start."""
    out = []
    for g, y in zip(standing, starts):
        if y > t and g.intersects(last_water):
            piece = g.intersection(last_water)
            if not piece.is_empty:
                out.append((piece, t, float(y)))
    return out


def dated_water(tiger: gpd.GeoDataFrame, surveys: list[dict], blocks: gpd.GeoDataFrame,
                standing: gpd.GeoDataFrame | None = None) -> tuple[gpd.GeoDataFrame, list[dict], gpd.GeoDataFrame]:
    """Water polygons with start/end (EPSG:2272), one report row per cell, and wharves: the piers and wharves of every
    state (land attached to the bank and narrower than 2 x PIER_OPENING_M), with the dates of the state that shows them
    and, for the earliest survey, the date from the nearest block (DESIGN.md 7). `standing` is the standing water with
    its own `start` (ponds, lakes, reservoirs); it is not part of any state, and is used only to keep a lake the last
    survey drew as water from vanishing until that start (`carried_standing`)."""
    ft = 1 / config.FT_TO_M
    tw = tiger.to_crs(config.CRS_WORK)
    big = tw.geometry.area * config.FT_TO_M ** 2 >= config.SHORELINE_MAIN_WATER_KM2 * 1e6
    main = shapely.union_all(list(tw.geometry[big]) + [s["water"] for s in surveys])
    main_parts = [p for p in getattr(main, "geoms", [main]) if p.area * config.FT_TO_M ** 2 >= config.SHORELINE_MAIN_WATER_KM2 * 1e6]
    scene = gpd.GeoSeries([shapely.box(*config.SCENE_BBOX)], crs=4326).to_crs(config.CRS_WORK).iloc[0]
    band = shapely.union_all(main_parts).buffer(config.SHORELINE_BAND_M * ft).intersection(scene)

    # cells of the band by the set of surveys that cover them
    cells: list[tuple[shapely.Geometry, list[dict]]] = [(band, [])]
    for s in surveys:
        nxt = []
        for g, lst in cells:
            a, b = g.intersection(s["coverage"]), g.difference(s["coverage"])
            if a.area > 1:
                nxt.append((a, lst + [s]))
            if b.area > 1:
                nxt.append((b, lst))
        cells = nxt

    tiger_all = shapely.union_all(tw.geometry.values)
    held = {id(s): survey_land(s, tiger_all, config.SHORELINE_EDGE_TOUCH_M * ft) for s in surveys}
    rows: list[tuple[shapely.Geometry, float, float]] = []
    pier_rows: set[int] = set()   # rows that are a pier's footprint while it is still water
    sw = standing.to_crs(config.CRS_WORK) if standing is not None and len(standing) else None
    sw_tree = shapely.STRtree(sw.geometry.values) if sw is not None else None
    n_carried = 0
    decks: list[tuple[shapely.Geometry, float, float]] = []
    report = []
    # outside the band: TIGER as it is, from 1600
    for g in tw.geometry.values:
        out = g.difference(band)
        if not out.is_empty:
            rows.append((out, 1600.0, config.FOREVER))

    bl = blocks.to_crs(config.CRS_WORK)[["first_built", "geometry"]].dropna()
    for cell, lst in cells:
        years = [s["year"] for s in lst] + [config.SHORELINE_TODAY_YEAR]
        bounds = epoch_bounds(years)
        # a survey's land counts near its own shorelines and where it encloses today's water; elsewhere today's water stands
        states = [s["water"].union(tiger_all.difference(held[id(s)])) for s in lst] + [tiger_all]
        n_piers, pier_years = 0, []
        if lst and sw is not None:
            last = lst[-1]["water"].intersection(cell)
            idx = sw_tree.query(last, predicate="intersects")
            carried = carried_standing(last, bounds[-1][0], list(sw.geometry.values[idx]), list(sw["start"].values[idx]))
            rows.extend(carried)
            n_carried += len(carried)
        for i, ((t0, t1), w) in enumerate(zip(bounds, states)):
            wc = w.intersection(cell)
            if not wc.is_empty:
                rows.append((wc, t0, t1))
            if i > 0 or not lst:
                # the wharves this state shows, for as long as it is shown
                land = (cell.intersection(lst[i]["coverage"]) if i < len(lst) else cell).difference(w)
                for g in piers(land, config.PIER_OPENING_M * ft, config.PIER_MIN_AREA_M2 * ft ** 2):
                    decks.append((g, t0, t1))
            if i == 0 and lst:
                # piers of the earliest survey: water until the nearest block is built
                land = cell.intersection(lst[0]["coverage"]).difference(w)
                ps = piers(land, config.PIER_OPENING_M * ft, config.PIER_MIN_AREA_M2 * ft ** 2)
                if ps:
                    pg = gpd.GeoDataFrame(geometry=ps, crs=config.CRS_WORK)
                    near = gpd.sjoin_nearest(pg, bl, how="left", max_distance=config.PIER_BLOCK_SEARCH_M * ft)
                    near = near[~near.index.duplicated()]
                    for g, fb in zip(pg.geometry, near["first_built"].values):
                        y = float(np.clip(fb if np.isfinite(fb) else t1, config.PIER_EARLIEST_YEAR, lst[0]["year"]))
                        if y > t0:
                            pier_rows.add(len(rows))
                            rows.append((g, t0, y))
                            n_piers += 1
                            pier_years.append(y)
                        if y < t1:
                            decks.append((g, y, t1))
        report.append({
            "surveys": ", ".join(f"{s['project']} {s['year']}" for s in lst) or "none (TIGER only)",
            "area_km2": cell.area * config.FT_TO_M ** 2 / 1e6,
            "epochs": "; ".join(f"{a:.0f}-{'' if b >= config.FOREVER else f'{b:.0f}'}" for a, b in bounds),
            "piers": n_piers,
            "pier_years": (f"{np.min(pier_years):.0f} / {np.median(pier_years):.0f} / {np.max(pier_years):.0f}" if pier_years else ""),
        })

    if sw is not None:
        print(f"water: {n_carried} pieces of standing water carried from the last survey state to their own date")
    geoms, starts, ends = zip(*rows)
    out = gpd.GeoDataFrame({"start": starts, "end": ends, "pier": [i in pier_rows for i in range(len(rows))]},
                           geometry=list(geoms), crs=config.CRS_WORK)
    out = out.explode(index_parts=False)
    out = out[out.geom_type == "Polygon"]
    out = out[out.geometry.area * config.FT_TO_M ** 2 >= 20].reset_index(drop=True)
    if decks:
        dg, ds, de = zip(*decks)
        wharves = gpd.GeoDataFrame({"start": ds, "end": de}, geometry=list(dg), crs=config.CRS_WORK).explode(index_parts=False)
        wharves = wharves[(wharves.geom_type == "Polygon")
                          & (wharves.geometry.area * config.FT_TO_M ** 2 <= config.WHARF_MAX_AREA_M2)].reset_index(drop=True)
    else:
        wharves = gpd.GeoDataFrame({"start": [], "end": []}, geometry=[], crs=config.CRS_WORK)
    return out, report, wharves


def write_report(surveys: list[dict], report: list[dict], n_out: int) -> None:
    lines = ["# Dated shorelines", "", "Generated by `pipeline network` (`pipeline/shoreline.py`). Method: DESIGN.md section 7.", "",
             "## Surveys", "", "| project | download | sheets | year used | how | NOAA index year | line dates in scene |",
             "|---|---|---|---|---|---|---|"]
    for s in surveys:
        ly = ", ".join(f"{int(k)}: {v}" for k, v in s["line_years"].items()) or "none recorded"
        lines.append(f"| {s['project']} | {s['sheet']} | {s['sheets']} | {s['year']} | {s['year_how']} | {s['index_year']} | {ly} |")
    lines += ["", "## Cells of the river band", "",
              "Each cell is the part of the band covered by the same surveys. Epochs are the intervals in which each "
              "state (the surveys in order, then TIGER today) is shown. Pier years: min / median / max of the "
              "block-inherited dates of the earliest survey's piers.", "",
              "| surveys | area km² | epochs | piers dated | pier years |", "|---|---|---|---|---|"]
    for r in sorted(report, key=lambda r: -r["area_km2"]):
        if r["area_km2"] < 0.05:
            continue
        lines.append(f"| {r['surveys']} | {r['area_km2']:.2f} | {r['epochs']} | {r['piers']} | {r['pier_years']} |")
    lines += ["", f"Water polygons written: {n_out}."]
    (REPORTS / "shoreline.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {REPORTS / 'shoreline.md'}")
