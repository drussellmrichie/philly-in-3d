"""Wayfinding on the interactive page (DESIGN.md 11.3): the street-name labels and the locator map.

`street_labels.json`: today's streets' names from the City's street centerline (`stname`), placed by rule along each
named street, with the street's own start year (network.date_streets, the dates the roads layer is drawn with), so a
name shows only while its street does. Ramps have none. Columns: `name` (an index into `names`), `x`, `y` (whole metres
east and north of `origin`, at `m_per_deg` metres a degree), `angle` (whole degrees
anticlockwise from east, the street's direction, between -90 and 90 so the text reads left to right with north up),
`start`, and `cls` (the centerline class, which orders the labels on screen: arterials first).

`locator.json`: a small flat map, as SVG markup, of today's city limits, its parks (network.park_properties, the parks the
scene draws), the rivers (Census TIGER area water), and the expressways and arterials (centerline classes 1 to 3), with the box it covers in
degrees (plate carree, x scaled by cos(latitude)), so the page can put the camera's footprint on it.

`addresses.json`: the address search's index: each centerline segment that carries house numbers (ramps and
expressways do not), with its name, the numbers on its left and right sides (from its first point to its last, as
the centerline gives them), and its line in whole metres from `origin` (the first point, then steps). The page finds
a typed address by its street and number, places it along its block on the side whose numbers share its parity, and
takes the camera there (app/src/hud/address.ts). The centerline's ranges are nominal (a block's side is 400 to 498
where its houses run 401 to 425, and a block split at an alley gives its first piece numbers whose parcels stand past
the alley), so on their own they put an address tens of metres off. The index therefore also carries the City's own
parcel address points (OPA `house_number`, street, and parcel point, from config.OPA_RECORDS, a full copy of
`opa_properties_public` read in place of a second download, as pipeline/materials.py does), thinned per street and
parity to the anchors from which straight-line interpolation by number puts every parcel within
config.ADDRESS_ANCHOR_TOL_M: `pc` (per street: even anchors, then odd), `pn` (numbers), `pxy` (whole metres from
`origin`), each group's first value whole and the rest steps. The page takes an address from these where it can and
from the centerline's ranges otherwise. A parcel `412-26` stands for both its numbers.

The same file carries `places`, so that a name finds its place too ("city hall", "fishtown", "30th street station"):
named neighborhoods, stations, parks, and landmarks inside the city limits, from the OpenStreetMap extract already on
disk (config.OSM_RAIL_EXTRACTS), with the present-day landmarks of content/landmarks.csv that the extract lacks, and the
ZIP codes, as the Census Bureau's areas for them (config.ZCTA_GAZETTEER).
`name`, `alias` (other names, joined by `|`), `kind` (an index into PLACE_KINDS), `x`, `y` (whole metres from `origin`),
`r` (half the longer side of an area's box, whole metres; 0 for a point).

Run with `uv run pipeline wayfinding` after `network` (it needs data/scene/blocks.parquet). Writes into data/scene and,
where it exists, app/public/scene.
"""
from __future__ import annotations

import json
import math
import re
import shutil
import zipfile

import geopandas as gpd
import numpy as np
import shapely
from shapely.geometry import box

from . import config
from pathlib import Path

from .paths import CONTENT, RAW, SCENE

M_PER_DEG_LAT = 111_320.0
# The smallest park the locator map draws, about a pixel across. # heuristic
LOCATOR_PARK_MIN_HA = 3.0

STREET_TYPES = {
    "ST": "St", "AVE": "Ave", "BLVD": "Blvd", "RD": "Rd", "DR": "Dr", "LN": "Ln", "PL": "Pl", "CT": "Ct", "TER": "Ter",
    "WAY": "Way", "PKWY": "Pkwy", "HWY": "Hwy", "CIR": "Cir", "SQ": "Sq", "ALY": "Aly", "WALK": "Walk", "PIKE": "Pike",
    "ROW": "Row", "PLZ": "Plz", "MALL": "Mall", "XING": "Xing", "TPKE": "Tpke", "EXPY": "Expy", "CRES": "Cres",
    "GRN": "Grn", "PATH": "Path", "RUN": "Run", "VW": "Vw", "BRG": "Brg", "TRL": "Trl", "HL": "Hl",
}
DIRECTIONS = {"N", "S", "E", "W", "NE", "NW", "SE", "SW"}
SMALL_WORDS = {"OF", "THE", "AND", "AT", "IN", "ON"}
# a ramp keeps no name on the page (the expressways have none either); its centerline name says RAMP
RAMP = re.compile(r"\bRAMP\b")


def display_name(stname: str) -> str:
    """The centerline's upper-case name as a map label: "S 22ND ST" -> "S 22nd St", "MCKEAN ST" -> "McKean St",
    "JFK BLVD" -> "JFK Blvd"."""
    words = stname.split()
    out = []
    for i, w in enumerate(words):
        if w in STREET_TYPES:
            out.append(STREET_TYPES[w])
        elif w in DIRECTIONS:
            out.append(w)
        elif w == "MC":
            out.append("Mc")
        elif i > 0 and w in SMALL_WORDS:
            out.append(w.lower())
        elif re.fullmatch(r"\d+(ST|ND|RD|TH)", w):
            out.append(w[:-2] + w[-2:].lower())
        elif re.fullmatch(r"\d+", w) or not re.search(r"[AEIOUY]", w):
            out.append(w)                       # numbers and initials (JFK)
        elif w.startswith("MC") and len(w) > 2:
            out.append("Mc" + w[2:].capitalize())
        elif "'" in w:
            out.append("'".join(p.capitalize() for p in w.split("'")))
        elif "-" in w:
            out.append("-".join(p.capitalize() for p in w.split("-")))
        else:
            out.append(w.capitalize())
    return " ".join(out)


def _bearing_deg(p: shapely.Point, q: shapely.Point) -> float:
    """Direction p -> q in degrees anticlockwise from east, in lon/lat scaled to metres (true north, not the grid's)."""
    k = math.cos(math.radians((p.y + q.y) / 2))
    return math.degrees(math.atan2(q.y - p.y, (q.x - p.x) * k))


def place_labels(lines: list, to_ll) -> list[tuple[float, float, float]]:
    """Points along each merged line of one name, in feet (EPSG:2272): (lon, lat, angle). `to_ll` maps an array of
    points from feet to lon/lat."""
    ft = 1 / 0.3048006
    spacing, min_len = config.STREET_LABEL_SPACING_M * ft, config.STREET_LABEL_MIN_M * ft
    tan = config.STREET_LABEL_TANGENT_M * ft
    out = []
    for line in lines:
        L = line.length
        if L < min_len:
            continue
        n = max(1, round(L / spacing))
        ds = [(i + 0.5) * L / n for i in range(n)]
        pts = []
        for d in ds:
            pts.extend([line.interpolate(max(0.0, d - tan)), line.interpolate(d), line.interpolate(min(L, d + tan))])
        ll = to_ll(pts)
        for j in range(len(ds)):
            a, m, b = ll[3 * j:3 * j + 3]
            ang1, ang2 = _bearing_deg(a, m), _bearing_deg(m, b)
            bend = abs((ang2 - ang1 + 180) % 360 - 180)
            if bend > config.STREET_LABEL_MAX_BEND_DEG:
                continue
            ang = _bearing_deg(a, b)
            if ang > 90:
                ang -= 180
            elif ang <= -90:
                ang += 180
            out.append((m.x, m.y, ang))
    return out


def street_labels(streets: gpd.GeoDataFrame) -> dict:
    """Labels for the dated centerline (network.date_streets: `start`, `class`, `stname`; CRS_WORK feet)."""
    name = streets.stname.fillna("").str.strip()
    s = streets[streets["class"].isin(config.STREET_LABEL_CLASSES) & (name != "") & ~name.str.contains(RAMP)]
    s = s.reset_index(drop=True)

    def to_ll(pts):
        return list(gpd.GeoSeries(pts, crs=config.CRS_WORK).to_crs(config.CRS_OUT).values)
    names: list[str] = []
    cols: dict[str, list] = {"name": [], "x": [], "y": [], "angle": [], "start": [], "cls": []}
    m_lon = M_PER_DEG_LAT * math.cos(math.radians(config.SCENE_ORIGIN_LAT))
    for stname, grp in s.groupby("stname", sort=True):
        merged = shapely.line_merge(shapely.union_all(grp.geometry.values))
        lines = [g for g in getattr(merged, "geoms", [merged]) if g.geom_type == "LineString"]
        placed = place_labels(lines, to_ll)
        if not placed:
            continue
        # each label takes the date and class of the segment it stands on (the nearest of its name)
        tree = shapely.STRtree(grp.geometry.values)
        pts_ft = gpd.GeoSeries([shapely.Point(x, y) for x, y, _ in placed], crs=config.CRS_OUT).to_crs(config.CRS_WORK)
        near = tree.nearest(pts_ft.values)
        idx = len(names)
        names.append(display_name(str(stname)))
        for (lon, lat, ang), k in zip(placed, near):
            cols["name"].append(idx)
            cols["x"].append(round((lon - config.SCENE_ORIGIN_LON) * m_lon))
            cols["y"].append(round((lat - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT))
            cols["angle"].append(round(ang))
            cols["start"].append(round(float(grp["start"].values[k]), 2))
            cols["cls"].append(int(grp["class"].values[k]))
    return {"source": "City of Philadelphia street centerline (stname), OpenDataPhilly",
            "origin": [config.SCENE_ORIGIN_LON, config.SCENE_ORIGIN_LAT], "m_per_deg": [round(m_lon, 3), M_PER_DEG_LAT],
            "names": names, **cols}


def _paths(geom, X, Y) -> str:
    d = []
    for g in getattr(geom, "geoms", [geom]):
        if g.geom_type == "LineString":
            c = np.asarray(g.coords)
            d.append("M" + " L".join(f"{X(a):.1f},{Y(b):.1f}" for a, b in c))
        elif g.geom_type == "Polygon":
            for ring in [g.exterior, *g.interiors]:
                c = np.asarray(ring.coords)
                d.append("M" + " L".join(f"{X(a):.1f},{Y(b):.1f}" for a, b in c) + "Z")
    return "".join(d)


def _water(bbox) -> shapely.Geometry:
    parts = []
    for fips in list(config.TIGER_COUNTIES) + list(config.TIGER_INSET_COUNTIES):
        zp = RAW / f"tiger_areawater_{fips}.zip"
        if not zp.exists():
            raise FileNotFoundError(f"{zp.name} missing: run `uv run pipeline fetch --only tiger_water tiger_inset`")
        with zipfile.ZipFile(zp) as z:
            shp = next(n for n in z.namelist() if n.endswith(".shp"))
        g = gpd.read_file(f"zip://{zp}!{shp}").to_crs("EPSG:32618")
        g = g[g.geometry.area >= config.INSET_MIN_WATER_KM2 * 1e6]
        parts.append(g.geometry.union_all())
    clip = gpd.GeoSeries([box(*bbox)], crs=config.CRS_OUT).to_crs("EPSG:32618").iloc[0]
    w = shapely.union_all(parts).intersection(clip).simplify(config.INSET_SIMPLIFY_M)
    return gpd.GeoSeries([w], crs="EPSG:32618").to_crs(config.CRS_OUT).iloc[0]


def locator_parks(p: gpd.GeoDataFrame, city) -> shapely.Geometry:
    """The parks as the locator map draws them, in lon/lat: joined where they touch, with gaps and slivers narrower than a
    pixel or so closed or dropped, none under LOCATOR_PARK_MIN_HA (a speck at this scale), and none outside the city."""
    m = p[p.geometry.notna() & ~p.geometry.is_empty].to_crs(config.CRS_WORK).geometry
    ft = 1 / config.FT_TO_M
    r = config.LOCATOR_SIMPLIFY_M / 2 * ft
    g = shapely.union_all(shapely.make_valid(m.values)).buffer(r).buffer(-1.5 * r).buffer(0.5 * r)
    parts = [q for q in shapely.get_parts(g) if q.area * config.FT_TO_M ** 2 >= LOCATOR_PARK_MIN_HA * 1e4]
    whole = shapely.union_all(parts).simplify(2 * config.LOCATOR_SIMPLIFY_M * ft)   # areas without an outline bear more than the roads do
    return gpd.GeoSeries([whole], crs=config.CRS_WORK).to_crs(config.CRS_OUT).make_valid().iloc[0].intersection(city)


def locator(streets: gpd.GeoDataFrame) -> dict:
    """The locator map's SVG (no camera footprint: the page draws that over it)."""
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry.union_all()
    p = config.LOCATOR_PAD_DEG
    x0, y0, x1, y1 = city.bounds
    x0, y0, x1, y1 = x0 - p, y0 - p, x1 + p, y1 + p
    k = math.cos(math.radians((y0 + y1) / 2))
    W = config.LOCATOR_WIDTH_PX
    H = round(W * (y1 - y0) / ((x1 - x0) * k))
    X = lambda lon: (lon - x0) / (x1 - x0) * W   # noqa: E731
    Y = lambda lat: (y1 - lat) / (y1 - y0) * H   # noqa: E731
    from .network import park_properties
    simp_deg = config.LOCATOR_SIMPLIFY_M / 111_320
    water = _water((x0, y0, x1, y1))
    city_s = city.simplify(simp_deg / 2)
    parks = locator_parks(park_properties(), city)
    roads = {}
    for cls, kind in config.LOCATOR_ROAD_CLASSES.items():
        g = streets[streets["class"] == cls].to_crs(config.CRS_WORK).geometry
        merged = shapely.line_merge(shapely.union_all(g.values)).simplify(config.LOCATOR_SIMPLIFY_M / 0.3048006)
        roads[kind] = gpd.GeoSeries([merged], crs=config.CRS_WORK).to_crs(config.CRS_OUT).iloc[0].intersection(box(x0, y0, x1, y1))
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
           'aria-label="locator map: the city, its parks, its rivers, and its main roads">',
           f'<rect width="{W}" height="{H}" fill="#8c8a74"/>',
           f'<path d="{_paths(city_s, X, Y)}" fill="#cfcbb0" stroke="#4a4237" stroke-width="1" fill-rule="evenodd"/>',
           f'<path class="lc-parks" d="{_paths(parks, X, Y)}" fill="#8fae78" fill-rule="evenodd"/>',
           f'<path d="{_paths(water, X, Y)}" fill="#6f95bb" fill-rule="evenodd"/>',
           f'<path d="{_paths(roads["minor"], X, Y)}" fill="none" stroke="#fffdf4" stroke-opacity=".55" stroke-width=".6"/>',
           f'<path d="{_paths(roads["major"], X, Y)}" fill="none" stroke="#fffdf4" stroke-opacity=".9" stroke-width=".9"/>',
           f'<path d="{_paths(roads["expressway"], X, Y)}" fill="none" stroke="#e8a33c" stroke-width="1.6" stroke-linejoin="round"/>',
           "</svg>"]
    return {"bbox": [round(v, 6) for v in (x0, y0, x1, y1)], "width": W, "height": H, "svg": "".join(svg),
            "source": "City of Philadelphia city limits, park properties, and street centerline; U.S. Census Bureau TIGER/Line area water"}


def read_parcels(src, m_lon: float):
    """The City's parcel address points (OPA) as key, num, x, y; a parcel "412-26" is a row for each number. None
    when `src` is not on this machine."""
    import pandas as pd
    if src is None or not Path(src).exists():
        print(f"addresses: no parcel points ({src} not found); centerline ranges only")
        return None
    d = pd.read_csv(src, usecols=["the_geom", "house_number", "house_extension", "street_direction", "street_name",
                                  "street_designation"], dtype=str, low_memory=False)
    d = d[d.the_geom.notna() & d.house_number.notna() & d.street_name.notna()]
    pts = shapely.from_wkb(d.the_geom.values)
    x = (shapely.get_x(pts) - config.SCENE_ORIGIN_LON) * m_lon
    y = (shapely.get_y(pts) - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT
    num = pd.to_numeric(d.house_number, errors="coerce").to_numpy()
    key = (d.street_direction.fillna("") + " " + d.street_name.str.strip() + " " + d.street_designation.fillna("")) \
        .str.split().str.join(" ").to_numpy()
    # "412-26": the extension is the high number's last digits
    ext = d.house_extension.fillna("").str.strip().to_numpy()
    rows = []
    for k, n, e, px, py in zip(key, num, ext, x, y):
        if not (n > 0) or not np.isfinite(px):
            continue
        n = int(n)
        rows.append((k, n, px, py))
        if e.isdigit():
            hi = int(str(n)[:-len(e)] + e) if len(e) < len(str(n)) else int(e)
            if n < hi <= n + 100 and (hi - n) % 2 == 0:
                rows.append((k, hi, px, py))
    return pd.DataFrame(rows, columns=["key", "num", "x", "y"])


def parcel_anchors(df, keys: list[str]) -> dict[str, list]:
    """The address index's parcel anchors (see the module's docstring) from `read_parcels`' rows: per key in `keys`,
    the even anchors then the odd, as `pc`, `pn`, `pxy`."""
    on = set(keys)
    print(f"addresses: {len(df)} parcel numbers, {df.key.isin(on).mean():.1%} on a centerline street name")
    df = df[df.key.isin(on)].groupby(["key", "num"], as_index=False).agg(x=("x", "median"), y=("y", "median"))
    tol, span = config.ADDRESS_ANCHOR_TOL_M, config.ADDRESS_ANCHOR_MAX_NUMBERS
    groups = {g: s.sort_values("num") for g, s in df.groupby([df.key, df.num % 2])}
    pc, pn, pxy = [], [], []
    for k in keys:
        for par in (0, 1):
            s = groups.get((k, par))
            if s is None:
                pc.append(0)
                continue
            n, gx, gy = s.num.to_numpy(), s.x.to_numpy(), s.y.to_numpy()
            # greedy: from an anchor, the furthest next anchor such that every parcel between lies within `tol` of
            # the straight line between them at its number's share of the way
            keep = [0]
            i = 0
            while i < len(n) - 1:
                j = i + 1
                while j + 1 < len(n) and n[j + 1] - n[i] <= span:
                    f = (n[i + 1:j + 1] - n[i]) / (n[j + 1] - n[i])
                    ex = gx[i] + f * (gx[j + 1] - gx[i]) - gx[i + 1:j + 1]
                    ey = gy[i] + f * (gy[j + 1] - gy[i]) - gy[i + 1:j + 1]
                    if np.max(np.hypot(ex, ey)) > tol:
                        break
                    j += 1
                keep.append(j)
                i = j
            a = np.array(keep)
            q = np.round(np.c_[gx[a], gy[a]]).astype(int)
            pc.append(len(a))
            pn.extend([int(n[a[0]]), *np.diff(n[a]).astype(int).tolist()])
            pxy.extend([int(q[0, 0]), int(q[0, 1]), *np.diff(q, axis=0).ravel().tolist()])
    print(f"addresses: {len(df)} parcel addresses on centerline streets, {len(pn)} anchors (within {tol} m)")
    return {"pc": pc, "pn": pn, "pxy": pxy}


def address_index(streets: gpd.GeoDataFrame, opa=config.OPA_RECORDS) -> dict:
    """The address search's index (see the module's docstring), from the centerline in CRS_OUT."""
    name = streets.stname.fillna("").str.strip()
    lf, lt = streets.l_f_add.fillna(0).astype(int), streets.l_t_add.fillna(0).astype(int)
    rf, rt = streets.r_f_add.fillna(0).astype(int), streets.r_t_add.fillna(0).astype(int)
    keep = ((lf > 0) | (rf > 0)) & (name != "") & ~streets["class"].isin([1, 6, 9, 10]) & ~name.str.contains(RAMP)
    s = streets[keep]
    m_lon = M_PER_DEG_LAT * math.cos(math.radians(config.SCENE_ORIGIN_LAT))
    keys = sorted(set(s.stname.str.strip()))
    idx = {k: i for i, k in enumerate(keys)}
    cols: dict[str, list] = {"name": [], "lf": [], "lt": [], "rf": [], "rt": [], "n": [], "xy": []}
    for (stn, g, a, b, c, d) in zip(s.stname.str.strip(), s.geometry, lf[keep], lt[keep], rf[keep], rt[keep]):
        line = g if g.geom_type == "LineString" else shapely.line_merge(g)
        if line.geom_type != "LineString":
            line = max(line.geoms, key=lambda x: x.length)
        pts = np.asarray(line.coords)[:, :2]
        xy = np.round(np.c_[(pts[:, 0] - config.SCENE_ORIGIN_LON) * m_lon, (pts[:, 1] - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT]).astype(int)
        # whole metres; repeated points dropped, the ends kept
        keep_pt = np.r_[True, np.any(np.diff(xy, axis=0) != 0, axis=1)]
        xy = xy[keep_pt] if keep_pt.sum() >= 2 else xy[[0, -1]]
        steps = np.diff(xy, axis=0)
        cols["name"].append(idx[stn]); cols["lf"].append(int(a)); cols["lt"].append(int(b)); cols["rf"].append(int(c)); cols["rt"].append(int(d))
        cols["n"].append(len(xy)); cols["xy"].extend([int(xy[0, 0]), int(xy[0, 1]), *steps.ravel().tolist()])
    rows = read_parcels(opa, m_lon)
    parcels = parcel_anchors(rows, keys) if rows is not None else None
    src = "City of Philadelphia street centerline (stname and address ranges), OpenDataPhilly"
    if parcels:
        src += "; City of Philadelphia OPA property assessments (house number, street, parcel point)"
    return {"source": src,
            "origin": [config.SCENE_ORIGIN_LON, config.SCENE_ORIGIN_LAT], "m_per_deg": [round(m_lon, 3), M_PER_DEG_LAT],
            "keys": keys, "names": [display_name(k) for k in keys], **cols, **(parcels or {})}


PLACE_KINDS = ["neighborhood", "landmark", "park", "station", "school", "ZIP code"]
# areas read at a point inside them, then points; a name given by both within PLACE_SAME_M is one place
PLACE_LAYERS = ("multipolygons", "points")
PlaceRow = tuple[str, list[str], int, float, float, float]   # name, other names, kind, x, y, r (module docstring)


def place_kind(tags: dict) -> int | None:
    """The PLACE_KINDS index of an OSM object's tags, or None for one the search does not list (shops,
    restaurants, community gardens, and the like, unless notable enough to have a Wikidata or Wikipedia entry)."""
    if tags.get("name") in config.PLACE_ALSO:
        return 1
    if tags.get("place") in ("neighbourhood", "suburb", "quarter", "locality", "square"):
        return 0
    if tags.get("railway") in ("station", "halt"):
        return 3
    if tags.get("leisure") in ("park", "nature_reserve"):
        return 2
    if (tags.get("leisure") == "stadium" or tags.get("tourism") in ("museum", "attraction", "zoo")
            or tags.get("amenity") in ("townhall", "university", "marketplace", "hospital", "courthouse", "theatre",
                                       "music_venue", "arts_centre", "casino", "library")
            or tags.get("shop") == "mall" or tags.get("man_made") == "pier" or tags.get("aeroway") == "aerodrome"):
        return 1
    if tags.get("amenity") == "school":
        return 4
    notable = ("wikidata" in tags or "wikipedia" in tags) and not tags.get("shop")
    if notable and any(tags.get(k) for k in ("amenity", "tourism", "leisure", "historic", "building", "man_made")):
        return 1
    return None


def merge_places(rows: list[PlaceRow]) -> list[PlaceRow]:
    """One row a place: a later row whose name (with "Philadelphia" left out) is an earlier one's within
    config.PLACE_SAME_M adds its other names to it. Rows are (name, other names, kind, x, y, r)."""
    seen: dict[str, list[int]] = {}
    out: list[PlaceRow] = []
    for name, alias, kind, x, y, r in rows:
        key = " ".join(w for w in re.sub(r"[^a-z0-9 ]", " ", name.lower()).split() if w not in ("philadelphia", "the"))
        for i in seen.get(key, []):
            o = out[i]
            if math.hypot(x - o[3], y - o[4]) <= config.PLACE_SAME_M:
                out[i] = (o[0], o[1] + [a for a in alias if a not in o[1]], *o[2:])
                break
        else:
            seen.setdefault(key, []).append(len(out))
            out.append((name, list(alias), kind, x, y, r))
    return out


def osm_places(path, city: shapely.Geometry, m_lon: float) -> list[PlaceRow]:
    """The extract's named places inside the city (EPSG:4326 `city`), as merge_places' rows."""
    import pyogrio
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    rows = []
    for layer in PLACE_LAYERS:
        g = pyogrio.read_dataframe(path, layer=layer, where="name IS NOT NULL", bbox=city.bounds)
        cols = [c for c in g.columns if c not in ("geometry", "other_tags")]
        for rec, extra, geom in zip(g[cols].to_dict("records"), g.other_tags.fillna(""), g.geometry):
            tags = dict(re.findall(r'"([^"]+)"=>"((?:[^"\\]|\\.)*)"', extra))
            tags.update({k: v for k, v in rec.items() if isinstance(v, str) and v})
            kind = place_kind(tags)
            if kind is None or re.match(r"\d+ ", tags["name"]):   # a name that reads as an address ("1728 Rittenhouse")
                continue
            p = geom.representative_point()
            w, s, e, n = geom.bounds
            # the international airport lies on both sides of the city line, and the scene draws all of it
            if not (city.intersects(geom) if tags.get("aeroway") == "aerodrome" else city.contains(p)):
                continue
            alias = [a.strip() for k in ("alt_name", "short_name", "loc_name", "official_name")
                     for a in tags.get(k, "").split(";") if a.strip() and a.strip() != tags["name"]]
            rows.append((tags["name"], alias, kind, (p.x - config.SCENE_ORIGIN_LON) * m_lon,
                         (p.y - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT, max((e - w) * m_lon, (n - s) * M_PER_DEG_LAT) / 2))
    return rows


def landmark_places(m_lon: float) -> list[PlaceRow]:
    """content/landmarks.csv's landmarks standing today, for the few (bridges) the extract has only as ways."""
    import csv
    rows = []
    with open(CONTENT / "landmarks.csv", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if float(r["end_year"]) < 9999:
                continue
            # "City Hall (building)" is shown as "City Hall"
            name = re.sub(r"\s*\([^)]*\)$", "", r["name"])
            rows.append((name, [], 1, (float(r["lon"]) - config.SCENE_ORIGIN_LON) * m_lon,
                         (float(r["lat"]) - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT, 0.0))
    return rows


def zip_places(city: shapely.Geometry, m_lon: float, path=None) -> list[PlaceRow]:
    """The ZIP codes whose Census area has its internal point inside the city. `r` is half the side of a square of the
    area's land, since the file gives no outline. None when the file is not on this machine."""
    path = Path(path or config.ZCTA_GAZETTEER)
    if not path.exists():
        print(f"ZIP codes: none ({path} not found)")
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines()[1:]:
        f = [v.strip() for v in line.split("\t")]
        lat, lon = float(f[5]), float(f[6])
        if f[0].startswith("19") and city.contains(shapely.Point(lon, lat)):
            rows.append((f[0], [], PLACE_KINDS.index("ZIP code"), (lon - config.SCENE_ORIGIN_LON) * m_lon,
                         (lat - config.SCENE_ORIGIN_LAT) * M_PER_DEG_LAT, math.sqrt(float(f[1])) / 2))
    return rows


def places_index(path=None) -> dict | None:
    """`places` (see the module's docstring); None when the extract is not on this machine."""
    path = Path(path or config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        print(f"places: none ({path} not found)")
        return None
    city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry.union_all()
    m_lon = M_PER_DEG_LAT * math.cos(math.radians(config.SCENE_ORIGIN_LAT))
    rows = merge_places(osm_places(path, city, m_lon) + landmark_places(m_lon)) + zip_places(city, m_lon)
    rows = [(r[0], [*r[1], *config.PLACE_NICKNAMES.get(r[0], [])], *r[2:]) for r in rows]
    print(f"places: {len(rows)}; by kind {dict((PLACE_KINDS[k], sum(r[2] == k for r in rows)) for k in range(len(PLACE_KINDS)))}")
    return {"kinds": PLACE_KINDS, "name": [r[0] for r in rows], "alias": ["|".join(r[1]) for r in rows],
            "kind": [r[2] for r in rows], "x": [round(r[3]) for r in rows], "y": [round(r[4]) for r in rows],
            "r": [round(r[5]) for r in rows]}


def write(name: str, obj: dict) -> None:
    from .export import APP_SCENE
    path = SCENE / f"{name}.json"
    path.write_text(json.dumps(obj, separators=(",", ":")), encoding="utf-8")
    if APP_SCENE.exists():
        shutil.copy2(path, APP_SCENE / path.name)
    print(f"{name}: {path.stat().st_size / 1000:.0f} kB")


def run() -> None:
    from .extent import load_streets
    from .network import date_streets
    streets = load_streets()
    blocks = gpd.read_parquet(SCENE / "blocks.parquet")
    dated, _ = date_streets(streets, blocks)
    lab = street_labels(dated)
    n = len(lab["x"])
    starts = np.array(lab["start"])
    print(f"street labels: {n} for {len(lab['names'])} names; by class "
          f"{dict(zip(*np.unique(lab['cls'], return_counts=True)))}; start years {np.percentile(starts, [5, 50, 95]).round(0)}")
    write("street_labels", lab)
    write("locator", locator(dated.to_crs(config.CRS_OUT)))
    addr = address_index(streets.to_crs(config.CRS_OUT))
    print(f"addresses: {len(addr['n'])} segments of {len(addr['keys'])} streets")
    places = places_index()
    if places:
        addr["places"] = places
        addr["source"] += "; names of places (c) OpenStreetMap contributors (ODbL) and content/landmarks.csv; ZIP codes: U.S. Census Bureau, 2023 Gazetteer"
    write("addresses", addr)


if __name__ == "__main__":
    run()
