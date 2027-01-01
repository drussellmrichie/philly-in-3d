"""Wall and roof materials per building (DESIGN.md 10.3; reports/building_textures_2026-11-13.md).

Every building in the scene gets a wall class and a roof class for the year it was built, and, where today's surface
is known or presumed to be a later one, a second class with the year from which it applies. Nothing here changes a
footprint, a height, or a date. All of it is illustrative detail (DESIGN.md section 2, rule 8). Landmark parts are not
classed here: their sourced material is in data/manual/landmarks (pipeline/landmarks.py MATERIALS).

Precedence, highest first; the number is kept as `msrc` for reports/materials.md (it is not in the bundle):
  4  sourced    a named source describes this building's surface (landmark parts with a `material`)
  3  observed   the assessor's exterior finish for the parcel (OPA `general_construction`), on a building taken to
                stand as built
  2  observed today, earlier state by rule   the assessor's finish is taken to be a later surface (siding on a frame
                house, stucco on an old masonry house); before `reface` the building shows the rule's class
  1  fitted     no record for this building: its class is drawn by hash from shares measured on its recorded
                neighbours (block, then grid cell), and from the frame shares in config.FRAME_SHARE
  0  era        kind, start year, and height only
A garage or other outbuilding with no record of its own, on the lot of one recorded detached house, takes that house's
walls (`lot_house`), not a share of the block's.   # heuristic

The assessor records what stands today. `reface` keeps today's surface from leaking backwards: a class that did not
exist when the building went up (aluminium or vinyl siding, stucco on a nineteenth-century row) is shown only from a
year drawn inside the period in which that surface was applied.   # heuristic

In the bundle the classes take three bytes per building (`surf`, see `pack`): the wall class when built and the kind
of later wall surface; the roof class when built and today, with today's tone band where the orthophotos measured it;
and the one year from which the later surfaces apply.

Run on its own for the distributions: `python -m pipeline.materials` (writes reports/materials.md).
"""
from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd

from . import assessor, campus, config
from .paths import MANUAL, RAW, REPORTS, SCENE

# Class ids. Keep in sync with app/src/scene/look/materials.ts (WALL_CLASS, ROOF_CLASS).
WALL = {
    "brick_early": 0,      # hand-made brick, to about 1830
    "brick_pressed": 1,    # pressed red brick fronts, about 1830 to 1900
    "brick_buff": 2,       # buff, yellow, and other light face brick, about 1890 to 1940
    "brick_modern": 3,     # twentieth-century common and face brick
    "brownstone": 4,
    "stone_schist": 5,     # Wissahickon schist and other local rubble and ashlar
    "stone_light": 6,      # marble, limestone, granite
    "frame": 7,            # painted weatherboard
    "stucco": 8,
    "siding": 9,           # aluminium and vinyl siding
    "commercial_masonry": 10,
    "curtain_wall": 11,
    "shed": 12,            # sheet metal and concrete block
    "precast": 13,         # precast panels and exposed concrete, postwar
    "brick_and_panel": 14, # a brick base with panel or siding above (OPA finish B); no building of today's has it
}
ROOF = {
    "wood_shingle": 0,
    "slate": 1,
    "tin": 2,              # tin plate and terne, painted
    "tar": 3,              # tar and gravel, slag, composition
    "asphalt_shingle": 4,
    "membrane_dark": 5,
    "reflective": 6,       # white membrane and aluminium coating
    "gravel": 7,           # ballast on large flat roofs
}
# The kind of later wall surface, packed beside the wall class (`pack`): siding and stucco are the only ones.
LATER_WALL = {WALL["siding"]: 1, WALL["stucco"]: 2}
SRC = {"era": 0, "fitted": 1, "observed_now": 2, "observed": 3, "sourced": 4}

HOUSE_KINDS = {"row", "detached", "apartment", "unknown", "ghost"}
# OPA general_construction ("exterior finish", OPA Property CD Data Dictionary, field 430): a common brick, b brick and
# siding, c frame and siding, d frame and shingle, e stone, f stucco/cement, g other, h brick and stucco,
# i stucco and siding, j stone/stucco. Numeric codes are not in the dictionary and are ignored.
OPA_FINISH = {"A": "brick", "B": "brick", "H": "brick", "C": "frame", "D": "frame", "E": "stone", "J": "stone",
              "F": "stucco", "I": "stucco"}


# The orthophoto roof classes (pipeline/ortho.py classify) as roof classes, on a flat roof. Green and the other mid
# tones read as membrane.
ORTHO_TO_ROOF = {"reflective": ROOF["reflective"], "dark": ROOF["membrane_dark"], "other": ROOF["membrane_dark"],
                 "green": ROOF["membrane_dark"], "red": ROOF["tin"]}


def sourced_walls() -> list[dict]:
    """The rows of data/manual/wall_materials.yaml, each with a known class, a url, and the source's words, and the college
    buildings' walls (pipeline/campus.py) it does not name."""
    import yaml
    rows = yaml.safe_load((MANUAL / "wall_materials.yaml").read_text(encoding="utf-8"))
    for r in rows:
        if r["wall"] not in WALL or not str(r.get("source", "")).startswith("http") or not (r.get("quote") or r.get("seen")):
            raise ValueError(f"wall_materials.yaml: {r.get('name')}: needs a wall class, a source url, and a quote or what is seen")
        t = r.get("tone")
        if t is not None and not (isinstance(t, list) and len(t) == 3 and all(isinstance(v, int) and 0 <= v <= 255 for v in t)):
            raise ValueError(f"wall_materials.yaml: {r.get('name')}: tone is three numbers from 0 to 255")
        top = r.get("top")
        if top is not None and not (float(top.get("from_m", 0)) > 0 and len(top.get("tone", [])) == 3
                                    and str(top.get("source", "")).startswith("http") and top.get("quote")):
            raise ValueError(f"wall_materials.yaml: {r.get('name')}: top needs from_m, a tone, a source url, and a quote")
    have = {str(r["bin"]) for r in rows}
    return rows + [r for r in campus.walls() if r["bin"] not in have]


def sourced_tones(bins: np.ndarray, tier: np.ndarray) -> dict[int, list]:
    """`pipeline export`: the rows of `bins` whose entry in wall_materials.yaml gives a `tone`, in the form
    ([wall r, g, b, base r, g, b, base height m], no painted base), so the app draws the wall in
    that tone and not in one its class picks by hash (look/materials.ts surveyedTone)."""
    tones = {str(r["bin"]): r["tone"] for r in sourced_walls() if r.get("tone")}
    b = np.asarray(bins, dtype=object).astype(str)
    return {int(i): [*tones[b[i]], 0, 0, 0, 0.0] for i in np.flatnonzero((np.asarray(tier) == 0) & np.isin(b, list(tones)))}


def sourced_tops(bins: np.ndarray, tier: np.ndarray, height: np.ndarray) -> dict[int, list]:
    """`pipeline export`: {row: [r, g, b, walls]} for the parts of a building whose entry in wall_materials.yaml gives a `top` (a
    copper dome over stone walls), from its `from_m` up. The app draws such a part's roof in it, and its walls where
    `walls` is 1 (from `walls_from_m`; every part without one)."""
    b, h = np.asarray(bins, dtype=object).astype(str), np.asarray(height, dtype=float)
    out = {}
    for r in sourced_walls():
        if r.get("top"):
            rows = np.flatnonzero((np.asarray(tier) == 0) & (b == str(r["bin"])) & (h >= r["top"]["from_m"]))
            out |= {int(i): [*r["top"]["tone"], int(h[i] >= r["top"].get("walls_from_m", 0))] for i in rows}
    return out


def photo_roof_class(cls: np.ndarray, pitched: np.ndarray, rule: np.ndarray, large: np.ndarray) -> np.ndarray:
    """Roof class from a photo class. Flat roofs by ORTHO_TO_ROOF, except that a large roof the rule calls gravel stays
    gravel unless it reads white. A pitched roof reads as painted tin if red, else as asphalt shingle, or the slate the
    rule kept: a photo at 0.5 m does not tell shingle from slate.   # heuristic"""
    flat = np.array([ORTHO_TO_ROOF.get(c, ROOF["membrane_dark"]) for c in cls], dtype="uint8")
    red = np.array([c == "red" for c in cls])
    white = np.array([c == "reflective" for c in cls])
    flat = np.where(large & (rule == ROOF["gravel"]) & ~white, ROOF["gravel"], flat)
    slope = np.where(red, ROOF["tin"], np.where(rule == ROOF["slate"], ROOF["slate"], ROOF["asphalt_shingle"]))
    return np.where(pitched, slope, flat).astype("uint8")


def ortho_classes() -> pd.DataFrame | None:
    """Per measured footprint (index: `fid` of buildings_joined): the class in each photo year (`cls_<year>`), in the
    latest year (`now`), the first year it reads as reflective (`first_reflective`, NaN if never), and its tone band in
    the latest year (`tone`: 1 darker, 2 middle, 3 lighter third of the footprints of its class). None if
    `pipeline ortho` has not been run."""
    path = SCENE / "ortho_roofs.parquet"
    if not path.exists():
        return None
    o = pd.read_parquet(path)
    wide = o.pivot_table(index=o.index, columns="year", values="cls", aggfunc="first")
    wide.columns = [f"cls_{y}" for y in wide.columns]
    last = o[o.year == o.year.max()]
    lum = (last[["r", "g", "b"]].to_numpy() / 255) @ np.array([0.2126, 0.7152, 0.0722])
    rank = pd.Series(lum, index=last.index).groupby(last.cls).rank(pct=True)
    tone = np.clip(np.ceil(rank * 3), 1, 3).astype("uint8")
    refl = o[o.cls == "reflective"].groupby(level=0).year.min()
    out = wide.assign(now=last.cls, tone=tone.reindex(wide.index).fillna(0).astype("uint8"),
                      first_reflective=refl.reindex(wide.index))
    return out


def sanborn_observations() -> pd.DataFrame | None:
    """Per extant footprint read on the 1916-1922 Sanborn sheets (index `fid`): its class (brick, frame, fireproof,
    stone, iron) and the sheet's year. None without the table."""
    path = SCENE / "sanborn1916_buildings.parquet"
    return pd.read_parquet(path)[["cls", "year"]] if path.exists() else None


def sanborn_district_frame(cx: np.ndarray, cy: np.ndarray, crs) -> np.ndarray:
    """The frame share the 1916 Sanborn sample measures in each building's planning district
    (data/manual/material_counts_sanborn1916.csv, column config.SANBORN_SHARE_COLUMN); NaN where the district has no
    measured share or fewer than SANBORN_DISTRICT_MIN_BLOCKS blocks behind it."""
    from .paths import MANUAL
    path = MANUAL / "material_counts_sanborn1916.csv"
    out = np.full(len(cx), np.nan)
    if not path.exists() or not len(cx):
        return out
    t = pd.read_csv(path)
    t = t[(t.blocks >= config.SANBORN_DISTRICT_MIN_BLOCKS) & t[config.SANBORN_SHARE_COLUMN].notna()]
    dist = gpd.read_file(RAW / "planning_districts.geojson").to_crs(crs)[["dist_name", "geometry"]]
    pts = gpd.GeoDataFrame(geometry=gpd.points_from_xy(cx, cy), crs=crs)
    j = gpd.sjoin(pts, dist, predicate="within", how="left")
    j = j[~j.index.duplicated()].sort_index()
    return j.dist_name.map(t.set_index("district")[config.SANBORN_SHARE_COLUMN]).to_numpy(dtype="float64")


def hash01(*cols: np.ndarray, salt: int = 0) -> np.ndarray:
    """Deterministic [0, 1) per row from integer columns (splitmix64). Same on every machine and run."""
    h = np.full(len(cols[0]), np.uint64(0x9E3779B97F4A7C15 + salt), dtype=np.uint64)
    with np.errstate(over="ignore"):
        for c in cols:
            h ^= np.asarray(c).astype(np.int64).astype(np.uint64)
            h = (h ^ (h >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
            h = (h ^ (h >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
            h ^= h >> np.uint64(31)
    return (h >> np.uint64(11)).astype(np.float64) / float(1 << 53)


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------
def opa_exterior() -> "pd.DataFrame":
    """parcel_number, general_construction, lng, lat for every OPA record that has a point (config.OPA_RECORDS)."""
    import shapely
    df = pd.read_csv(config.OPA_RECORDS, usecols=["the_geom", "parcel_number", "general_construction"], dtype=str, low_memory=False)
    df = df[df.the_geom.notna()]
    pts = shapely.from_wkb(df.the_geom.values)
    return pd.DataFrame({"parcel_number": df.parcel_number.values, "general_construction": df.general_construction.values,
                         "lng": shapely.get_x(pts), "lat": shapely.get_y(pts)})


def record_finish(code: pd.Series, description: pd.Series) -> pd.Series:
    """The finish each assessor record gives. "A, common brick" is the form's first choice and is often left standing: a
    record coded A whose building description says STONE ("DET W/D GAR 3 STY STONE") is stone. Nine in ten such houses
    have another stone record on their own block face, against one in ten of the others coded A
    (reports/assessor_records.md). A description of FRAME does not outweigh A: a brick front on a frame house is both."""
    code = code.str.strip().str.upper()
    fin = code.map(OPA_FINISH)
    return fin.mask((code == "A") & description.fillna("").str.upper().str.contains(r"\bSTONE\b"), "stone")


def record_descriptions(parcels: pd.Series) -> pd.Series:
    """The assessor's building description of each parcel number; empty where the file is not on this machine."""
    f = RAW / "opa_properties.csv"
    if not f.exists():
        return pd.Series("", index=parcels.index)
    d = pd.read_csv(f, usecols=["parcel_number", "building_code_description"], dtype=str).drop_duplicates("parcel_number")
    return parcels.map(d.set_index("parcel_number").building_code_description).fillna("")


def opa_finish_per_building(b: gpd.GeoDataFrame) -> pd.Series:
    """The assessor's finish (brick, frame, stone, stucco) per row of `b`, NaN where there is none. Which record is of
    which building is pipeline/assessor.py's rule; several can be of one, and the most common finish wins."""
    opa = opa_exterior()
    opa["finish"] = record_finish(opa.general_construction, record_descriptions(opa.parcel_number))
    opa = opa[opa.finish.notna()]
    pts = gpd.GeoSeries(gpd.points_from_xy(opa.lng, opa.lat), index=opa.index, crs="EPSG:4326").to_crs(b.crs)
    adr = (assessor.record_addresses(opa.parcel_number), assessor.building_addresses(b["bin"])) if "bin" in b else (None, None)
    j = assessor.owners(pts, b.geometry, *adr)
    j["finish"] = opa.finish.reindex(j.index)
    top = j.groupby(["building", "finish"]).size().reset_index(name="n").sort_values(["building", "n", "finish"],
                                                                                     ascending=[True, False, True])
    return top.drop_duplicates("building").set_index("building").finish.reindex(b.index)


def lots(bins: pd.Series) -> pd.Series:
    """The lot (the City's `parcel_id_num`, from its building footprints) of each building number; NaN where none."""
    t = pd.read_parquet(RAW / config.FOOTPRINTS_FILE, columns=["bin", "parcel_id_num"]).dropna()
    t = t[t.parcel_id_num.astype(str).str.len() > 1].astype(str).drop_duplicates("bin")
    return bins.astype(str).map(t.set_index("bin").parcel_id_num)


def lot_house(lot: pd.Series, kind: np.ndarray, recorded: np.ndarray, area: np.ndarray) -> np.ndarray:
    """For each building, the row of the house whose walls it takes, or -1: a building with no record and no known use,
    smaller than the house, on a lot with exactly one recorded building, a detached house.   # heuristic"""
    d = pd.DataFrame({"lot": lot.to_numpy(), "row": np.arange(len(lot))})
    r = d[recorded & d.lot.notna().to_numpy()].drop_duplicates("lot", keep=False)
    r = r[kind[r.row] == "detached"]
    of = d.lot.map(r.set_index("lot").row).fillna(-1).to_numpy(dtype=np.int64)
    of[recorded | (kind != "unknown") | (area >= area[of])] = -1
    return of


# ---------------------------------------------------------------------------
# Rules
# ---------------------------------------------------------------------------
def brick_by_year(start: np.ndarray, u: np.ndarray) -> np.ndarray:
    """Brick class by the year built.  # heuristic (config.BRICK_*)"""
    out = np.full(len(start), WALL["brick_pressed"], dtype="uint8")
    out[start < config.BRICK_EARLY_UNTIL] = WALL["brick_early"]
    late = start >= config.BRICK_BUFF_FROM
    out[late & (u < config.BRICK_BUFF_SHARE)] = WALL["brick_buff"]
    out[start >= config.BRICK_MODERN_FROM] = WALL["brick_modern"]
    return out


def _share_table(table: list[tuple[float, float, float]], start: np.ndarray, in_city: np.ndarray) -> np.ndarray:
    """Look up (until_year, share in the city of 1701, share elsewhere) rows by start year."""
    out = np.zeros(len(start))
    lo = -np.inf
    for until, city, elsewhere in table:
        m = (start >= lo) & (start < until)
        out[m] = np.where(in_city[m], city, elsewhere)
        lo = until
    return out


def _roof_table(table: list[tuple[float, dict[str, float]]], start: np.ndarray, u: np.ndarray) -> np.ndarray:
    """Draw a roof class per building from (until_year, {class: share}) rows by start year and a hash."""
    out = np.zeros(len(start), dtype="uint8")
    lo = -np.inf
    for until, shares in table:
        m = (start >= lo) & (start < until)
        acc = 0.0
        done = np.zeros(m.sum(), dtype=bool)
        um = u[m]
        vals = np.zeros(m.sum(), dtype="uint8")
        for cls, s in shares.items():
            acc += s
            pick = ~done & (um < acc)
            vals[pick] = ROOF[cls]
            done |= pick
        vals[~done] = ROOF[list(shares)[-1]]
        out[m] = vals
        lo = until
    return out


def assign(b: gpd.GeoDataFrame, city_proper=None) -> pd.DataFrame:
    """Material columns for every row of `b` (columns start, end, height_m, kind, tier, geometry; optional block_id
    and, for landmark parts, material). Returns wall, wallnow, reface, roof, roofnow, roofre, msrc, aligned with `b`."""
    n = len(b)
    start = b["start"].to_numpy(dtype="float64")
    height = b["height_m"].to_numpy(dtype="float64")
    kind = b["kind"].astype(str).to_numpy()
    tier = b["tier"].to_numpy()
    cen = b.geometry.centroid
    cx, cy = cen.x.to_numpy(), cen.y.to_numpy()
    key = (np.round(cx).astype(np.int64), np.round(cy).astype(np.int64))
    u_mat, u_brick, u_year, u_roof, u_roofnow, u_roofyear, u_brown, u_front = (hash01(*key, salt=s) for s in range(8))
    house = np.isin(kind, list(HOUSE_KINDS))
    if city_proper is None:
        from .network import city_proper_1701
        city = gpd.read_file(RAW / "city_limits.geojson").to_crs(config.CRS_OUT).geometry.union_all()
        city_proper = gpd.GeoSeries([city_proper_1701(city)], crs=config.CRS_OUT).to_crs(b.crs).iloc[0]
    import shapely
    in_city = shapely.contains_xy(city_proper, cx, cy)

    # --- the assessor's finish, for extant buildings -------------------------------------------------------------
    finish = pd.Series(np.nan, index=b.index, dtype=object)
    ext = b[tier == 0]
    if len(ext):
        finish.loc[ext.index] = opa_finish_per_building(ext)
    fin = finish.to_numpy(dtype=object)
    # "A, common brick" is the form's first choice and is recorded for 85% of towers that have any record, so it is trusted only on
    # houses below tower height; the other finishes are trusted on every kind.   # heuristic
    tall = height >= config.CURTAIN_MIN_M
    trusted = (pd.notna(fin) & ((house & ~tall) | (fin != "brick"))
               & ~((kind == "tower") | ((kind == "commercial") & tall)))
    # nor is a frame finish trusted on a tall old building (config.FRAME_TALL_M)
    old_tall = (height >= config.FRAME_TALL_M) & (start < config.FRAME_TALL_FROM)
    trusted &= ~((fin == "frame") & old_tall)

    # --- shares among recorded neighbours: block, then grid cell ---------------------------------------------------
    old = trusted & house & (start < config.MATERIAL_NEIGHBOUR_BEFORE)
    block = b["block_id"].to_numpy(dtype="float64") if "block_id" in b else np.full(n, np.nan)
    cell = (np.floor(cx / config.MATERIAL_CELL_FT).astype(np.int64) * 100003 + np.floor(cy / config.MATERIAL_CELL_FT).astype(np.int64))
    d = pd.DataFrame({"block": block, "cell": cell, "stone": fin == "stone", "frame": fin == "frame"})[old]
    p_stone = np.zeros(n)
    p_frame_obs = np.zeros(n)
    found = np.zeros(n, dtype=bool)
    for col, vals in (("block", block), ("cell", cell)):
        g = d.groupby(col).agg(n=("stone", "size"), stone=("stone", "mean"), frame=("frame", "mean"))
        g = g[g.n >= config.MATERIAL_NEIGHBOUR_MIN]
        s = pd.Series(vals).map(g.stone).to_numpy()
        f = pd.Series(vals).map(g.frame).to_numpy()
        take = ~found & ~np.isnan(s)
        p_stone[take], p_frame_obs[take] = s[take], f[take]
        found |= take
    stone_belt = p_stone >= config.STONE_BELT_MIN_SHARE

    # --- the class a building was built in, by rule ------------------------------------------------------------------
    brick = brick_by_year(start, u_brick)
    p_frame = np.maximum(_share_table(config.FRAME_SHARE, start, in_city), p_frame_obs)
    # houses of the last row of FRAME_SHARE (1900 on) outside the city of 1701 take the frame share the 1916 Sanborn
    # atlas measures in their planning district, where the sampled sheets reach it (data/scene/sanborn1916_buildings.parquet, from the build inputs)
    d_frame = sanborn_district_frame(cx, cy, b.crs)
    lo_y, hi_y = config.FRAME_SHARE[-2][0], config.FRAME_SHARE[-1][0]
    m = house & ~in_city & (start >= lo_y) & (start < hi_y) & ~np.isnan(d_frame)
    p_frame[m] = np.maximum(d_frame[m], p_frame_obs[m])
    rule = brick.copy()
    rule_src = np.where(found, SRC["fitted"], SRC["era"]).astype("uint8")
    stone_cls = np.where(stone_belt, WALL["stone_schist"],
                         np.where(house & (start >= config.BROWNSTONE_FROM) & (start < config.BROWNSTONE_UNTIL),
                                  WALL["brownstone"], WALL["stone_light"])).astype("uint8")
    is_frame = house & ~old_tall & (u_mat < p_frame)
    is_stone = house & ~is_frame & (u_mat < p_frame + p_stone)
    rule[is_frame] = WALL["frame"]
    rule[is_stone] = stone_cls[is_stone]
    # brownstone fronts on the taller houses of the brownstone years (config.BROWNSTONE_*), outside the stone belt
    brown = (house & ~is_frame & ~is_stone & ~stone_belt & (start >= config.BROWNSTONE_FROM) & (start < config.BROWNSTONE_UNTIL)
             & (height >= config.BROWNSTONE_MIN_M) & (u_brown < config.BROWNSTONE_SHARE))
    rule[brown] = WALL["brownstone"]
    rule_src[house & (start < config.FRAME_SHARE[-1][0])] = SRC["fitted"]   # the frame shares are fitted too
    big = (kind == "commercial") | (kind == "tower")
    rule[big & (start >= config.COMMERCIAL_MASONRY_FROM) & (height >= config.COMMERCIAL_MASONRY_MIN_M)] = WALL["commercial_masonry"]
    # postwar tall fronts: glass, precast and concrete, or masonry, by share of the year (config.TOWER_FRONT_SHARES)
    tall_new = (start >= config.CURTAIN_FROM) & (height >= config.CURTAIN_MIN_M)
    # extant footprints the assessor gives no year for; not those added from a photograph (config.UNDATED_TALL_WALL)
    undated = np.zeros(n, dtype=bool)
    if "year" in b and "bin" in b:
        undated = (tier == 0) & b["year"].isna().to_numpy() & ~b["bin"].astype(str).str.startswith("added").to_numpy()
    for kinds, table, rest in ((big, config.TOWER_FRONT_SHARES, WALL["commercial_masonry"]),
                               (kind == "apartment", config.APARTMENT_FRONT_SHARES, WALL["brick_modern"])):
        p_glass = np.zeros(n)
        p_pre = np.zeros(n)
        for y0, g, p in table:
            m = start >= y0
            p_glass[m], p_pre[m] = g, p
        sel = kinds & tall_new
        rule[sel] = rest
        rule[sel & (u_front < p_glass + p_pre)] = WALL["precast"]
        rule[sel & (u_front < p_glass)] = WALL["curtain_wall"]
        rule[sel & undated & (rule == WALL["curtain_wall"])] = WALL[config.UNDATED_TALL_WALL]
    rule[(kind == "industrial") & (start >= config.SHED_FROM)] = WALL["shed"]
    rule[kind == "institutional"] = WALL["stone_light"]
    if "campus" in b:   # a college's buildings, by year and size (pipeline/campus.py)
        at, by_year = campus.rule_walls(b.assign(kind=kind, start=start, height_m=height))
        rule[at] = by_year
    rule_src[~house] = SRC["era"]

    wall = rule.copy()
    wallnow = rule.copy()
    reface = np.zeros(n)
    msrc = rule_src.copy()

    def later(lo: float, hi: float) -> np.ndarray:
        """A year in [lo, hi] by hash, never sooner than REFACE_MIN_AGE years after the building went up."""
        y = lo + u_year * (hi - lo)
        return np.minimum(np.maximum(y, start + config.REFACE_MIN_AGE), config.YEAR_MAX)

    # brick, as built
    m = trusted & (fin == "brick")
    wall[m] = wallnow[m] = np.where(brown, WALL["brownstone"], brick)[m]   # a brownstone front stands on a brick house
    msrc[m] = SRC["observed"]
    # stone, as built
    m = trusted & (fin == "stone")
    wall[m] = wallnow[m] = stone_cls[m]
    msrc[m] = SRC["observed"]
    # frame: weatherboard when built; siding from the siding years on
    m = trusted & (fin == "frame")
    built_sided = m & (start >= config.SIDING_FROM)
    wall[m], wallnow[m] = WALL["frame"], WALL["siding"]
    wall[built_sided] = WALL["siding"]
    msrc[m] = np.where(built_sided[m], SRC["observed"], SRC["observed_now"])
    reface[m & ~built_sided] = later(config.SIDING_FROM, config.SIDING_COMMON_BY)[m & ~built_sided]
    # stucco: as built on later buildings; a later coat on older masonry
    m = trusted & (fin == "stucco")
    built_stucco = m & (start >= config.STUCCO_AS_BUILT_FROM)
    masonry = np.where(is_stone, stone_cls, brick)
    wall[m], wallnow[m] = masonry[m], WALL["stucco"]
    wall[built_stucco] = WALL["stucco"]
    msrc[m] = np.where(built_stucco[m], SRC["observed"], SRC["observed_now"])
    reface[m & ~built_stucco] = later(config.STUCCO_REFACE_FROM, config.STUCCO_REFACE_TO)[m & ~built_stucco]
    # no record, frame by rule, still standing: sided like its recorded neighbours
    m = (tier == 0) & ~trusted & (rule == WALL["frame"]) & (start < config.SIDING_FROM)
    wallnow[m] = WALL["siding"]
    reface[m] = later(config.SIDING_FROM, config.SIDING_COMMON_BY)[m]

    # --- the 1916 Sanborn atlas, read for this building (data/scene/sanborn1916_buildings.parquet, from the build inputs): the wall it was built with, above
    # the assessor's finish, which records what stands today. Frame on the sheet is weatherboard when built, and covered
    # (siding, or the assessor's stucco) from the siding years on; masonry on the sheet stands as masonry where the
    # rule or the assessor said frame; blue (stone) takes the stone class of its place.
    seen = np.zeros(n, dtype=bool)
    sb = sanborn_observations()
    if sb is not None and "fid" in b:
        fid = b["fid"].to_numpy(dtype="float64")
        cls = pd.Series(fid).map(sb.cls).to_numpy(dtype=object)
        yr = pd.Series(fid).map(sb.year).to_numpy(dtype="float64")
        seen = (tier == 0) & pd.notna(cls) & (start <= yr)
        fr = seen & (cls == "frame")
        wall[fr] = WALL["frame"]
        cover = fr & (wallnow != WALL["stucco"])
        wallnow[cover] = WALL["siding"]
        new_reface = fr & (reface == 0)
        reface[new_reface] = later(config.SIDING_FROM, config.SIDING_COMMON_BY)[new_reface]
        mas = seen & np.isin(cls, ["brick", "fireproof"]) & np.isin(wall, [WALL["frame"], WALL["siding"]])
        wall[mas] = brick[mas]
        undo = mas & np.isin(wallnow, [WALL["frame"], WALL["siding"]])
        wallnow[undo] = wall[undo]
        reface[undo] = 0
        st = seen & (cls == "stone") & ~np.isin(wall, [WALL["stone_schist"], WALL["stone_light"], WALL["brownstone"]])
        wall[st] = stone_cls[st]
        undo = st & (wallnow != WALL["stucco"])
        wallnow[undo] = wall[undo]
        reface[undo & (wallnow == wall)] = 0
        msrc[seen] = SRC["observed"]

    # --- roofs ---------------------------------------------------------------------------------------------------------
    pitched = (kind == "detached") | (house & (start < config.ROOF_PITCHED_UNTIL) & (height <= config.ROOF_PITCHED_MAX_M))
    roof = np.where(pitched, _roof_table(config.ROOF_PITCHED, start, u_roof), _roof_table(config.ROOF_FLAT, start, u_roof)).astype("uint8")
    large = ~house & (height >= config.ROOF_GRAVEL_MIN_M) & (start >= config.ROOF_GRAVEL_FROM)
    roof[large] = ROOF["gravel"]
    roofnow = roof.copy()
    roofre = np.zeros(n)
    # a roof covering lasts decades, not centuries: a standing building's roof is today's covering from a later year
    m = (tier == 0) & (start < config.ROOF_RENEWED_BUILT_BEFORE)
    now_p = np.where(u_roofnow < config.ROOF_NOW_PITCHED_SLATE_KEPT, roof, ROOF["asphalt_shingle"])
    now_f = np.where(u_roofnow < config.ROOF_NOW_REFLECTIVE_SHARE, ROOF["reflective"], ROOF["membrane_dark"])
    new = np.where(pitched, now_p, now_f).astype("uint8")
    change = m & (new != roof)
    roofnow[change] = new[change]
    y = config.ROOF_RENEWED_FROM + u_roofyear * (config.ROOF_RENEWED_TO - config.ROOF_RENEWED_FROM)
    refl = roofnow == ROOF["reflective"]   # white and coated roofs came later than other renewals (config, from the orthophotos)
    y = np.where(refl, config.ROOF_REFLECTIVE_FROM + u_roofyear * (config.ROOF_REFLECTIVE_TO - config.ROOF_REFLECTIVE_FROM), y)
    roofre[change] = np.minimum(np.maximum(y, start + config.REFACE_MIN_AGE), config.YEAR_MAX)[change]

    roofnow_rule = roofnow.copy()   # kept for the report: what the shares alone would draw today

    # --- roofs measured on the orthophotos (pipeline/ortho.py): every extant building lower than ORTHO_MAX_HEIGHT_M
    # that the photos measured takes today's roof class and tone band from the latest photo, in place of the drawn
    # share. A building put up after the first photo takes the photo after its date as its roof when built. A roof
    # that turns white does so in the interval before the first photo that shows it white, never sooner; any other
    # change keeps the renewal years of the rule.
    roof_obs = np.zeros(n, dtype=bool)
    tone = np.zeros(n, dtype="uint8")
    ortho = ortho_classes()
    if ortho is not None and "fid" in b:
        fid = b["fid"].to_numpy(dtype="float64")
        look = lambda col: pd.Series(fid).map(ortho[col]).to_numpy()   # noqa: E731
        cls_now = look("now").astype(object)
        roof_obs = (tier == 0) & ~np.isnan(fid) & pd.notna(cls_now)
        obs_now = photo_roof_class(cls_now, pitched, roofnow_rule, large)
        roofnow[roof_obs] = obs_now[roof_obs]
        tone[roof_obs] = look("tone")[roof_obs].astype("uint8")
        years = list(config.ORTHO_YEARS)
        # buildings put up after the first photo: the roof when built is the one the next photo shows
        new_b = roof_obs & (start > years[0])
        first_cls = np.full(n, None, dtype=object)
        first_after = np.full(n, np.nan)
        for y in reversed(years):
            c = look(f"cls_{y}").astype(object)
            take = new_b & (start <= y) & pd.notna(c)
            first_cls[take], first_after[take] = c[take], y
        has_first = new_b & pd.notna(first_cls)
        roof[has_first] = photo_roof_class(first_cls, pitched, roof, large)[has_first]
        # the change year
        first = look("first_reflective").astype("float64")
        lo = np.select([first <= years[0]] + [first == y for y in years[1:]], [config.ROOF_REFLECTIVE_FROM] + years[:-1],
                       default=np.nan)
        lo = np.maximum(lo, start)
        white_y = lo + u_roofyear * (first - lo)
        later_y = first_after + u_roofyear * (years[-1] - first_after)
        renewed_y = np.maximum(config.ROOF_RENEWED_FROM + u_roofyear * (config.ROOF_RENEWED_TO - config.ROOF_RENEWED_FROM),
                               start + config.REFACE_MIN_AGE)
        changed = roof_obs & (roofnow != roof)
        white = changed & (roofnow == ROOF["reflective"]) & ~np.isnan(white_y)
        roofre[roof_obs] = 0
        roofre[white & ~new_b] = np.maximum(white_y, start + config.REFACE_MIN_AGE)[white & ~new_b]
        roofre[white & new_b] = white_y[white & new_b]
        roofre[changed & ~white & new_b] = later_y[changed & ~white & new_b]
        roofre[changed & ~white & ~new_b] = renewed_y[changed & ~white & ~new_b]
        roofre = np.minimum(roofre, config.YEAR_MAX)

    # --- extant buildings whose walls a named source describes (data/manual/wall_materials.yaml)
    if "bin" in b:
        bins = b["bin"].astype(str).to_numpy()
        for r in sourced_walls():
            m = (tier == 0) & (bins == r["bin"])
            wall[m] = wallnow[m] = WALL[r["wall"]]
            reface[m] = 0
            msrc[m] = SRC["sourced"]

    # --- a garage or other outbuilding with no record: the walls of the house on its lot
    if "bin" in b:
        of = lot_house(lots(b["bin"]), kind, (tier == 0) & pd.notna(fin), b.geometry.area.to_numpy())
        m = (tier == 0) & (of >= 0) & ~seen & (msrc != SRC["sourced"])
        wall[m], wallnow[m], reface[m], msrc[m] = wall[of[m]], wallnow[of[m]], reface[of[m]], SRC["fitted"]
        print(f"materials: {int(m.sum()):,} outbuildings take the walls of the detached house on their lot")

    # --- landmark parts: the app tones them from their sourced material (data/manual/landmarks); counted here only
    if (tier == 1).any():
        lmat = b["material"].fillna(0).to_numpy() if "material" in b else np.zeros(n)
        lm = tier == 1
        wall[lm] = wallnow[lm] = WALL["stone_light"]
        reface[lm] = roofre[lm] = 0
        msrc[lm] = np.where(lmat[lm] > 0, SRC["sourced"], SRC["era"])

    # one change year per building in the bundle (`pack`): a building whose front is renewed has its roof renewed in
    # the same year. # heuristic: it touches the 1% of buildings with a later wall surface. Where the roof's year is
    # observed (a white roof dated by the photos), the front follows the roof instead.
    both = (reface > 0) & (roofre > 0)
    dated = both & roof_obs & (roofnow == ROOF["reflective"])
    reface[dated] = roofre[dated]
    roofre[both & ~dated] = reface[both & ~dated]

    def year_byte(y: np.ndarray) -> np.ndarray:
        """0 = no change; else year - REFACE_YEAR0 in whole years (1 to 255)."""
        return np.where(y > 0, np.clip(np.round(y - config.REFACE_YEAR0), 1, 255), 0).astype("uint8")

    return pd.DataFrame({"wall": wall, "wallnow": wallnow, "reface": year_byte(reface), "roof": roof, "roofnow": roofnow,
                         "roofre": year_byte(roofre), "msrc": msrc, "finish": fin, "roof_obs": roof_obs, "tone": tone,
                         "roofnow_rule": roofnow_rule, "sanborn": seen}, index=b.index)


def pack(m: pd.DataFrame) -> np.ndarray:
    """The bundle's `surf` array, three bytes per building:
      0  wall class when built (bits 0-3) | kind of later wall surface (bits 4-5: 0 none, 1 siding, 2 stucco)
      1  roof class when built (bits 0-2) | roof class today (bits 3-5) | measured tone band today (bits 6-7: 0 none,
         1 darker, 2 middle, 3 lighter third of its class on the orthophotos)
      2  the year the later surfaces apply from, minus config.REFACE_YEAR0 (0: none)"""
    wall, wallnow = m.wall.to_numpy(), m.wallnow.to_numpy()
    later = np.zeros(len(m), dtype=np.uint8)
    for cls, code in LATER_WALL.items():
        later[(wallnow == cls) & (wall != cls)] = code
    changed = (wallnow != wall) & (later == 0)
    assert not changed.any(), f"{changed.sum()} later wall surfaces that are neither siding nor stucco"
    assert wall.max() < 16 and m.roof.max() < 8 and m.roofnow.max() < 8
    year = np.maximum(m.reface.to_numpy(), m.roofre.to_numpy())
    out = np.empty((len(m), 3), dtype=np.uint8)
    out[:, 0] = wall | (later << 4)
    tone = m["tone"].to_numpy().astype(np.uint8) if "tone" in m else np.zeros(len(m), np.uint8)
    assert tone.max() < 4
    out[:, 1] = m.roof.to_numpy() | (m.roofnow.to_numpy() << 3) | (tone << 6)
    out[:, 2] = year
    return out


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
def write_report(b: pd.DataFrame, m: pd.DataFrame) -> None:
    """reports/materials.md: what was assigned, and from what, so the rules stay grounded in the data."""
    wn = {v: k for k, v in WALL.items()}
    rn = {v: k for k, v in ROOF.items()}
    sn = {v: k for k, v in SRC.items()}
    tiers = {0: "extant", 1: "landmark part"}
    d = pd.DataFrame({"tier": b["tier"].map(tiers).values, "kind": b["kind"].astype(str).values, "start": b["start"].values,
                      "wall": m.wall.map(wn).values, "wallnow": m.wallnow.map(wn).values, "roof": m.roof.map(rn).values,
                      "roofnow": m.roofnow.map(rn).values, "src": m.msrc.map(sn).values, "finish": m.finish.values,
                      "reface": m.reface.values})
    era = pd.cut(d.start, [0, 1750, 1800, 1830, 1850, 1875, 1900, 1925, 1950, 1975, 2000, 3000], right=False,
                 labels=["to 1749", "1750-99", "1800-29", "1830-49", "1850-74", "1875-99", "1900-24", "1925-49", "1950-74", "1975-99", "2000 on"])

    def table(ct: pd.DataFrame) -> list[str]:
        cols = list(ct.columns)
        out = ["| " + " | ".join([ct.index.name or ""] + [str(c) for c in cols]) + " |", "|" + "---|" * (len(cols) + 1)]
        for idx, row in ct.iterrows():
            out.append("| " + " | ".join([str(idx)] + [f"{v:,}" if isinstance(v, (int, np.integer)) else f"{v:.1f}" for v in row]) + " |")
        return out + [""]

    lines = ["# Building materials: what was assigned, and from what", "",
             "Generated by `pipeline export` (pipeline/materials.py). Counts are buildings in the scene bundle.", "",
             "## Source of the wall class, by tier", ""]
    lines += table(pd.crosstab(d.tier, d.src).rename_axis("tier"))
    lines += ["## The assessor's exterior finish on extant buildings, by kind (percent of each kind; `none` has no usable record)", ""]
    e = d[d.tier == "extant"]
    lines += table((pd.crosstab(e.kind, e.finish.fillna("none"), normalize="index") * 100).rename_axis("kind"))
    lines += ["## The assessor's finish on extant houses, by year built (percent; survivors only)", ""]
    h = e[e.kind.isin(HOUSE_KINDS) & e.finish.notna()]
    lines += table((pd.crosstab(era[h.index], h.finish, normalize="index") * 100).rename_axis("built"))
    lines += ["## Wall class when built, by year built (percent of all buildings in the scene, every tier)", ""]
    lines += table((pd.crosstab(era, d.wall, normalize="index") * 100).rename_axis("built"))
    lines += ["## Wall class today on extant buildings (count), and how many change surface after they are built", ""]
    lines += table(pd.crosstab(e.wallnow, e.reface > 0).rename(columns={False: "as built", True: "refaced"}).rename_axis("wall today"))
    lines += ["## Roof class when built, by year built (percent)", ""]
    lines += table((pd.crosstab(era, d.roof, normalize="index") * 100).rename_axis("built"))
    lines += [f"## Roof class today on extant buildings (percent; {int(m.roof_obs.sum()):,} roofs observed on the orthophotos, "
              "the rest by rule)", ""]
    lines += table((e.roofnow.value_counts(normalize=True) * 100).to_frame("share").rename_axis("roof today"))
    if m.roof_obs.any() and "geometry" in b:
        lines += roof_district_table(b, m, e.index)
    (REPORTS / "materials.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {REPORTS / 'materials.md'}")


def roof_district_table(b, m: pd.DataFrame, extant) -> list[str]:
    """Reflective (white and coated) roofs today among extant buildings the orthophotos measured, by planning district:
    the share the rules alone would draw against the share measured, which the scene now shows."""
    sel = m.index.isin(extant) & m.roof_obs.to_numpy()
    sub = gpd.GeoDataFrame(geometry=b.geometry[sel].centroid, crs=b.crs)
    dist = gpd.read_file(RAW / "planning_districts.geojson").to_crs(b.crs)[["dist_name", "geometry"]]
    j = gpd.sjoin(sub, dist, predicate="within", how="left")
    j = j[~j.index.duplicated()]
    d = pd.DataFrame({"district": j.dist_name.fillna("outside").values,
                      "drawn": (m.roofnow_rule[sel] == ROOF["reflective"]).values,
                      "measured": (m.roofnow[sel] == ROOF["reflective"]).values})
    g = d.groupby("district").agg(buildings=("drawn", "size"), drawn=("drawn", "mean"), measured=("measured", "mean"))
    g.loc["whole county"] = [len(d), d.drawn.mean(), d.measured.mean()]
    out = ["## White and coated roofs today, drawn by the shares against measured on the orthophotos, by planning district",
           "", "Extant buildings lower than 20 m that the photos measured. `drawn` is what the rules alone would show "
           "today; the scene shows `measured`.", "",
           "| district | buildings | drawn (%) | measured (%) |", "|---|---|---|---|"]
    for k, r in g.iterrows():
        out.append(f"| {k} | {int(r.buildings):,} | {r.drawn * 100:.1f} | {r.measured * 100:.1f} |")
    return out + [""]


if __name__ == "__main__":
    # distributions only: the extant tier as it is on disk, without the year rules of export.py
    j = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    j = j.assign(start=j.year.fillna(j.first_built), end=config.FOREVER, tier=0)
    m = assign(j)
    write_report(j, m)
