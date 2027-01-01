"""Historic built-up extent and city blocks.

Inputs
  data/manual/builtup_extent_spec.yaml   epochs, each a list of polygons whose vertices are either
                                          "STREET A & STREET B" intersections or [lon, lat] pairs
  data/raw/streets.geojson               city street centerlines (for intersections and blocks)
  data/raw/city_limits.geojson

Outputs
  data/manual/builtup_extent.geojson     resolved polygons (committed; reviewed in QGIS)
  data/scene/blocks.parquet              block polygons with first_built (CRS_WORK)
  data/scene/buildings_joined.parquet    gains a first_built column (by block containing the centroid)

Intersection syntax: "MARKET ST & 4TH ST". Street tokens are matched on st_name + st_type ignoring the
directional prefix, so "4TH ST" covers both N 4TH ST and S 4TH ST. When two streets cross more than once
(rare in the grid) the point nearest the polygon's previous vertex is used.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import yaml
from shapely.geometry import Point, Polygon, MultiPolygon
from shapely.ops import polygonize, unary_union

from . import config
from .centerline import read_streets
from .paths import MANUAL, RAW, SCENE

SPEC = MANUAL / "builtup_extent_spec.yaml"
OUT_GEOJSON = MANUAL / "builtup_extent.geojson"
BLOCKS = SCENE / "blocks.parquet"
BUILDINGS = SCENE / "buildings_joined.parquet"


# ---------------------------------------------------------------------------
# Streets
# ---------------------------------------------------------------------------

def load_streets() -> gpd.GeoDataFrame:
    # blocks read the City's own lines and class codes (`build_blocks` cuts on them), not the
    # scene's: a ramp line put right must not move a block's edge
    s = read_streets(city_lines=True).to_crs(config.CRS_WORK)
    s["class"] = s["city_class"]
    s["st_name"] = s.st_name.fillna("").str.strip().str.upper()
    s["st_type"] = s.st_type.fillna("").str.strip().str.upper()
    s["key"] = (s.st_name + " " + s.st_type).str.strip()
    return s


class Resolver:
    def __init__(self, streets: gpd.GeoDataFrame):
        self.streets = streets
        self._cache: dict[str, shapely.Geometry] = {}
        self.to_4326 = None

    def street(self, token: str) -> shapely.Geometry:
        token = re.sub(r"\s+", " ", token.strip().upper())
        if token not in self._cache:
            sub = self.streets[self.streets.key == token]
            if sub.empty:
                # allow omitting the type: "BROAD" -> any type
                sub = self.streets[self.streets.st_name == token]
            if sub.empty:
                raise KeyError(f"no street matches '{token}'")
            self._cache[token] = unary_union(sub.geometry.values)
        return self._cache[token]

    def intersection(self, text: str, near: Point | None = None) -> Point:
        a, b = [t.strip() for t in text.split("&")]
        ga, gb = self.street(a), self.street(b)
        inter = ga.intersection(gb)
        if inter.is_empty:
            # streets that nearly touch (e.g. a street ending at another): use the closest points
            pa, pb = shapely.ops.nearest_points(ga, gb)
            gap = pa.distance(pb)
            if gap > 800:  # feet
                raise ValueError(f"'{text}' do not intersect (gap {gap:.0f} ft)")
            if gap > 100:
                print(f"  note: '{text}' do not meet (gap {gap:.0f} ft, e.g. a closed block); using the midpoint")
            return Point((pa.x + pb.x) / 2, (pa.y + pb.y) / 2)
        pts = [g for g in getattr(inter, "geoms", [inter])]
        pts = [p if p.geom_type == "Point" else p.centroid for p in pts]
        if len(pts) == 1 or near is None:
            return pts[0]
        return min(pts, key=lambda p: p.distance(near))


def resolve_spec(resolver: Resolver, spec: dict) -> gpd.GeoDataFrame:
    """Return one row per epoch polygon, in CRS_WORK."""
    to_work = gpd.GeoSeries([Point(0, 0)], crs="EPSG:4326").to_crs(config.CRS_WORK)  # warm up
    rows = []
    for epoch in spec["epochs"]:
        year = int(epoch["year"])
        for pi, poly in enumerate(epoch["polygons"]):
            pts: list[Point] = []
            prev = None
            for v in poly["vertices"]:
                if isinstance(v, str):
                    p = resolver.intersection(v, prev)
                else:
                    lon, lat = float(v[0]), float(v[1])
                    p = gpd.GeoSeries([Point(lon, lat)], crs="EPSG:4326").to_crs(config.CRS_WORK).iloc[0]
                pts.append(p)
                prev = p
            if len(pts) < 3:
                raise ValueError(f"epoch {year} polygon {pi} has fewer than 3 vertices")
            geom = Polygon([(p.x, p.y) for p in pts])
            if not geom.is_valid:
                geom = geom.buffer(0)
            rows.append({"year": year, "name": poly.get("name", f"{year}-{pi}"), "status": poly.get("status", epoch.get("status", "draft")),
                         "source": poly.get("source", epoch.get("source", "")), "geometry": geom})
    return gpd.GeoDataFrame(rows, crs=config.CRS_WORK)


def nest_epochs(ext: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Each epoch's extent is the union of its own polygons and all earlier epochs (a city does not un-build in this model;
    clearances are handled separately)."""
    out = []
    acc = None
    for year in sorted(ext.year.unique()):
        u = unary_union(ext[ext.year == year].geometry.values)
        acc = u if acc is None else unary_union([acc, u])
        out.append({"year": int(year), "geometry": acc})
    return gpd.GeoDataFrame(out, crs=config.CRS_WORK)


# ---------------------------------------------------------------------------
# Blocks
# ---------------------------------------------------------------------------

def build_blocks(streets: gpd.GeoDataFrame, city: shapely.Geometry) -> gpd.GeoDataFrame:
    lines = streets[streets["class"].isin({1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 13})].geometry.values
    noded = unary_union(lines)
    polys = list(polygonize(noded))
    blocks = gpd.GeoDataFrame({"geometry": polys}, crs=config.CRS_WORK)
    blocks = blocks[blocks.intersects(city)].copy()
    blocks["area_sqft"] = blocks.geometry.area
    # drop slivers and giant polygons (parks, airport, river) that are not blocks
    blocks = blocks[(blocks.area_sqft > 2000) & (blocks.area_sqft < 2.5e7)].reset_index(drop=True)
    blocks["block_id"] = blocks.index.astype("int32")
    return blocks


def assign_first_built(blocks: gpd.GeoDataFrame, nested: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    fb = np.full(len(blocks), config.DEFAULT_FIRST_BUILT, dtype="int32")
    conf = np.zeros(len(blocks), dtype="uint8")
    tree = shapely.STRtree(blocks.geometry.values)
    for _, row in nested.sort_values("year", ascending=False).iterrows():
        idx = tree.query(row.geometry, predicate="intersects")
        if len(idx) == 0:
            continue
        inter = shapely.intersection(blocks.geometry.values[idx], row.geometry)
        frac = shapely.area(inter) / blocks.area_sqft.values[idx]
        hit = idx[frac > config.EXTENT_COVER_FRACTION]
        fb[hit] = int(row.year)       # iterating latest->earliest, so earlier epochs overwrite
        conf[hit] = 1
    blocks = blocks.copy()
    blocks["first_built"] = fb
    blocks["extent_conf"] = conf
    return blocks


def _lonlat(geoms) -> tuple[np.ndarray, np.ndarray]:
    c = gpd.GeoSeries(shapely.centroid(geoms), crs=config.CRS_WORK).to_crs("EPSG:4326")
    return c.x.round(5).values, c.y.round(5).values


def apply_topo(blocks: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Adjust first_built with the built-up tint on USGS 7.5' sheets (pipeline/topo.py; DESIGN.md 6.3).

    Upper bound: a block tinted from ground year Y on (two consecutive sheets) was built up by Y, so first_built <= Y.
    Lower bound: a block that a sheet with ground year G >= its draft epoch shows untinted, and later sheets show
    tinted, was not built up at G, so first_built = the first tinted year. Blocks never tinted (parks, industry,
    institutions, cemeteries are left untinted on these maps) keep the draft value.
    """
    from .topo import TOPO_FIRST
    t = pd.read_parquet(TOPO_FIRST)[["block_id", "tint_first", "tint_unbuilt_at"]]
    b = blocks.merge(t, on="block_id", how="left")
    fb = b.first_built.values.astype("float64")
    tf, ua = b.tint_first.values, b.tint_unbuilt_at.values
    up = ~np.isnan(tf) & (tf < fb)
    down = ~np.isnan(tf) & (tf > fb) & ~np.isnan(ua) & (ua >= fb)
    conflict = down & (fb < config.TOPO_LATER_MIN_EPOCH)   # old blocks untinted mid-century: often industry, not empty land
    down &= ~conflict
    if conflict.any():
        rep = b.loc[conflict, ["block_id", "first_built", "tint_unbuilt_at", "tint_first"]].copy()
        rep["lon"], rep["lat"] = _lonlat(blocks.geometry.values[conflict])
        from .paths import ROOT
        rep.to_csv(ROOT / "reports" / "extent_topo_conflicts.csv", index=False)
        print(f"topo tint: {conflict.sum()} blocks drafted before {config.TOPO_LATER_MIN_EPOCH} read as unbuilt mid-century; "
              "not applied, listed in reports/extent_topo_conflicts.csv for review")
    fb = np.where(up | down, tf, fb)
    blocks = blocks.copy()
    blocks["first_built"] = fb.astype("int32")
    blocks["extent_source"] = np.where(up, "topo_earlier", np.where(down, "topo_later", blocks["extent_source"].values))
    blocks.loc[up | down, "extent_conf"] = 2
    print(f"topo tint: first_built moved earlier for {up.sum()} blocks, later for {down.sum()} blocks")
    moved = pd.crosstab(b.first_built[up | down], fb[up | down].astype(int))
    print("draft epoch (rows) -> topo year (cols), moved blocks only:\n" + moved.to_string())
    return blocks


def run() -> None:
    streets = load_streets()
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_WORK).geometry.union_all()
    spec = yaml.safe_load(SPEC.read_text())
    res = Resolver(streets)
    ext = resolve_spec(res, spec)
    ext.to_crs("EPSG:4326").to_file(OUT_GEOJSON, driver="GeoJSON")
    nested = nest_epochs(ext)
    print("extent epochs (sq mi):", {int(r.year): round(r.geometry.area / 27_878_400, 1) for r in nested.itertuples()})

    blocks = build_blocks(streets, city)
    blocks = assign_first_built(blocks, nested)
    blocks["first_built_draft"] = blocks.first_built
    blocks["extent_source"] = "draft"
    blocks["built_after"] = np.nan
    blocks.to_parquet(BLOCKS)

    from . import topo
    if topo.available():
        topo.run()
        blocks = apply_topo(blocks)
        blocks.to_parquet(BLOCKS)
    else:
        print("topo: no USGS sheets in data/raw/topo (run `uv run pipeline fetch --only topo`); using draft extent only")
    print(f"blocks: {len(blocks)}; first_built counts:\n{blocks.first_built.value_counts().sort_index().to_string()}")

    if BUILDINGS.exists():
        b = gpd.read_parquet(BUILDINGS)
        cents = gpd.GeoDataFrame({"fid": b.fid}, geometry=gpd.points_from_xy(b["cx"], b["cy"]), crs=config.CRS_WORK)
        j = gpd.sjoin(cents, blocks[["block_id", "first_built", "geometry"]], predicate="within", how="left")
        j = j[~j.index.duplicated()]
        b["block_id"] = j.block_id.fillna(-1).astype("int32").values
        b["first_built"] = j.first_built.fillna(config.DEFAULT_FIRST_BUILT).astype("int32").values
        b.to_parquet(BUILDINGS)
        print(f"buildings assigned to blocks: {(b.block_id >= 0).mean():.1%}")
