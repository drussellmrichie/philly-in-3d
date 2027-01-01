"""Apply the year rules (DESIGN.md 6.2) and write the building layer, landmarks, credits, methodology, and the scene
manifest. Copies the bundle into app/public/scene so `npm run dev` picks it up.

Tiers: 0 extant, 1 landmark part.
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

from . import added, building_steps, campus, config, credits, gone, landmarks, materials, one_level, over_street, photodates, pier_decks, plain_walls, roof_levels, roof_shapes, shop_below, stadium_seats, stale_use, tall, traced_buildings, traffic, walls
from .fill import fill_start, fill_window
from .binio import write_layer
from .geom import TRIANGLES_META, exterior_rings, to_scene_xy, triangle_arrays
from .kinds import KIND_IDS
from .paths import ROOT, SCENE

APP_SCENE = ROOT / "app" / "public" / "scene"
PLATFORM_BIT = 128          # the conf byte's bit for a landmark part that is raised ground (export_buildings; terrain.ts)


def hash01(keys: pd.Series) -> np.ndarray:
    """Deterministic pseudo-random in [0,1) from a string key (stable across runs and machines)."""
    out = np.empty(len(keys), dtype="float64")
    for i, k in enumerate(keys.astype(str).values):
        out[i] = int(hashlib.blake2b(k.encode(), digest_size=6).hexdigest(), 16) / 2 ** 48
    return out


def _first_seen(b: pd.DataFrame) -> tuple[np.ndarray | None, np.ndarray | None]:
    """(after, by) per building from data/scene/vintages_firstseen.parquet (`pipeline vintages`), matched by fid;
    (None, None) when the table or the fid column is missing, or when the table was made from other footprints (its
    bins do not match: fids are renumbered whenever `pipeline buildings` runs on new footprints)."""
    path = SCENE / "vintages_firstseen.parquet"
    if "fid" not in b or not path.exists():
        return None, None
    fs = pd.read_parquet(path).drop_duplicates("fid").set_index("fid")
    m = fs.reindex(b["fid"].values)
    # a footprint the table does not hold (a hand-made added building, appended after the City's rows) has no first-seen
    has = m["bin"].notna().to_numpy() if "bin" in m else np.zeros(len(m), bool)
    if "bin" in b and ("bin" not in m or (m["bin"].astype(str).to_numpy()[has] != b["bin"].astype(str).to_numpy()[has]).any()):
        print("WARN vintages_firstseen.parquet was made from other footprints; run `pipeline vintages` "
              "(DESIGN.md 6.2 rule 6b not applied)")
        return None, None
    return m["after"].to_numpy(dtype=float), m["by"].to_numpy(dtype=float)


def stand_today(start: np.ndarray, conf: np.ndarray, year: np.ndarray, sourced: np.ndarray, rising: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Rule 10 (DESIGN.md 6.2): a building in the City's outlines stands in their year, whatever later year its record or
    its window gives, so it starts by then less the fade-in; without this it is drawn part of its height, or not at
    all. One with a sourced construction start keeps its years and is shown rising. A recorded year that has not come
    yet is not believed (conf 1)."""
    latest = config.OUTLINES_YEAR - config.SCENE_FADE_YEARS
    ahead = ~sourced & np.isfinite(year) & (year >= config.OUTLINES_YEAR + 1)
    return np.where(rising, start, np.minimum(start, latest)), np.where(ahead & (conf == 2), 1, conf).astype(conf.dtype)


def stair_cores(b: gpd.GeoDataFrame) -> np.ndarray:
    """True where the City's outline is only the stair core of a building still going up: recorded in the outlines' own
    year or later, its height from the stories it will have, and far higher than it is long (config.STAIR_CORE_RATIO).
    Drawn, it is a thin tower alone on a building site."""
    new = (b["year"].astype(float) >= config.OUTLINES_YEAR).to_numpy() & (b["height_src"] == "stories").to_numpy()
    out = np.zeros(len(b), dtype=bool)
    for i in np.flatnonzero(new):
        x0, y0, x1, y1 = b.geometry.iloc[i].bounds
        out[i] = float(b["height_m"].iloc[i]) > config.STAIR_CORE_RATIO * max(x1 - x0, y1 - y0) * config.FT_TO_M
    return out


def not_buildings(b: gpd.GeoDataFrame) -> np.ndarray:
    """The City outlines that are not drawn as buildings: a bridge's or the water's structures, and stair cores."""
    from .network import structure_bins
    return b["bin"].astype(str).isin(structure_bins()).to_numpy() | stair_cores(b)


def clean_years(b: pd.DataFrame, photo_dates: bool = True) -> pd.DataFrame:
    """Start year per extant building: the rules of DESIGN.md 6.2. `photo_dates=False` leaves out rule 6c (the
    review sheet of `pipeline photodates` is drawn from the starts without it)."""
    b = b.copy()
    u = hash01(b["bin"])
    fb = b["first_built"].astype(float).values
    year = b["year"].values.astype(float)
    est = b["is_est"].values.astype(bool)
    start = np.empty(len(b))
    conf = np.empty(len(b), dtype="uint8")

    # Rule 4 (added after inspecting the data): a recorded year more than 30 years before the block's first
    # built-up epoch is almost always an assessor error (e.g. "1700" on a 1910s rowhouse block). Treat it as an
    # estimate anchored at the epoch instead.
    implausible = ~np.isnan(year) & ~est & (year < fb - 30)
    year = np.where(implausible, fb, year)
    est = est | implausible

    # Rule 5 (DESIGN.md 6.2): placeholder years on surviving rowhouses in old blocks. Estimated years, or recorded
    # multiples of five in the placeholder range, more than ORIGINAL_GAP_YEARS after the block's epoch, on row/unknown
    # buildings in blocks settled by ORIGINAL_MAX_BLOCK_EPOCH: the building is taken to be an original of the block.
    kind = b["kind"].astype(str).values if "kind" in b else np.full(len(b), "unknown")
    lo_p, hi_p = config.PLACEHOLDER_RECORDED_RANGE
    placeholder_like = est | ((year % 5 == 0) & (year >= lo_p) & (year <= hi_p))
    original = (~np.isnan(year) & placeholder_like & np.isin(kind, list(config.ORIGINAL_KINDS))
                & (fb <= config.ORIGINAL_MAX_BLOCK_EPOCH) & (year > fb + config.ORIGINAL_GAP_YEARS))
    year = np.where(original, np.nan, year)   # handled below as an original of the block

    known_exact = ~np.isnan(year) & ~est
    start[known_exact] = year[known_exact]
    conf[known_exact] = 2

    known_est = ~np.isnan(year) & est
    fs = fill_start(fb)
    lo = np.maximum(year - config.ESTIMATE_WINDOW_BEFORE, fs)
    hi = year + config.ESTIMATE_WINDOW_AFTER
    hi = np.where(hi < lo, lo + 5, hi)
    start[known_est] = (lo + u * (hi - lo))[known_est]
    conf[known_est] = 1

    unknown = np.isnan(year) & ~original
    lo_u, hi_u = fill_window(fb, config.UNKNOWN_YEAR_JITTER)
    start[unknown] = (lo_u + u * (hi_u - lo_u))[unknown]
    conf[unknown] = 0

    lo_o, hi_o = fill_window(fb, config.START_JITTER_YEARS)
    start[original] = (lo_o + u * (hi_o - lo_o))[original]
    conf[original] = 0

    # Rule 6 (DESIGN.md 6.2): a building whose start is inferred (conf 0 or 1) cannot be taller than the buildings of
    # its period. One that is moves to the year that height becomes plausible, so present-day lofts do not stand in
    # colonial blocks. Recorded years (conf 2) are left alone.
    # The same holds for its footprint. And a recorded year on a building far taller than its period allows is not
    # believed: it is treated as inferred, and so comes under this rule.
    h = b["height_m"].astype(float).values if "height_m" in b else np.full(len(b), np.nan)
    area = b["area_sqft"].astype(float).values * 0.09290304 if "area_sqft" in b else np.full(len(b), np.nan)
    for until, max_h in sorted(config.RECORDED_MAX_HEIGHT_M):
        conf[(conf == 2) & (start < until) & (h > max_h)] = 1
    moved = np.zeros(len(b), dtype=bool)
    bounds = sorted([(y, "h", m) for y, m in config.PERIOD_MAX_HEIGHT_M] + [(y, "a", m) for y, m in config.PERIOD_MAX_FOOTPRINT_M2])
    for until, what, most in bounds:   # in order of year, so a building moved by one bound still meets the next
        too_big = (conf <= 1) & (start < until) & ((h if what == "h" else area) > most)
        start[too_big] = until + u[too_big] * config.START_JITTER_YEARS
        conf[too_big] = 0
        moved |= too_big
    # Rule 6b (DESIGN.md 6.2): the City's earlier building outlines (pipeline/vintages.py). A building of
    # VINTAGE_MIN_AREA_M2 or more whose start is inferred, and whose outline first appears after an earlier vintage's
    # photo date (absent from it, present in every later one), starts in that interval, never before it.
    after, by = _first_seen(b)
    if after is not None:
        late = (conf <= 1) & (area >= config.VINTAGE_MIN_AREA_M2) & np.isfinite(after) & (start < after)
        start[late] = after[late] + u[late] * (by[late] - after[late])
        moved |= late
    # Rule 6c (DESIGN.md 6.2): the first aerial photo that shows the building (data/manual/photo_dates.yaml, from the
    # review sheets of `pipeline photodates`). An inferred start outside that photo interval is redrawn inside it.
    review = photodates.review_set(b.assign(start=start, conf=conf), after, by)
    b["photo_review"] = review          # the set the review covers, and the starts before rule 6c (pipeline photodates)
    b["start_6b"] = start.copy()
    if photo_dates:
        entries = photodates.load()
        missing = review & ~b["bin"].astype(str).isin(set(entries["bin"])).to_numpy()
        if missing.any():
            print(f"WARN {int(missing.sum())} large undated buildings have no entry in data/manual/photo_dates.yaml "
                  "(run `pipeline photodates` and review them; DESIGN.md 6.2 rule 6c)")
        moved |= photodates.apply(b["bin"], start, conf, u, entries)
    original = original & ~moved

    # Rule 7 (DESIGN.md 6.2 rule 7): tall buildings. A footprint matched to the CTBUH list (or data/manual/tall_buildings.yaml)
    # takes its completion year. Any other building of TOWER_MIN_HEIGHT_M or more starts no earlier than a sourced
    # building of its height stood: the assessor's year can belong to an earlier building on the parcel.
    sourced, rise_from, matches, ct = (tall.sourced_years(b) if isinstance(b, gpd.GeoDataFrame)
                                       else (pd.Series(dtype=float), pd.Series(dtype=float), None, None))
    pos = b.index.get_indexer(sourced.index)
    start[pos] = sourced.values
    # a sourced construction start: the building is shown rising from then to its completion (DESIGN.md 10.1)
    rise = np.zeros(len(b))
    rise[b.index.get_indexer(rise_from.index)] = rise_from.values
    conf[pos] = 2
    original[pos] = False
    is_sourced = np.zeros(len(b), dtype=bool); is_sourced[pos] = True
    peer_years, peer_heights = tall.peers_curve(ct) if ct is not None else (np.array([]), np.array([]))
    era_moved = []
    for i in np.nonzero(~is_sourced & (h >= config.TOWER_MIN_HEIGHT_M))[0]:
        s2 = tall.plausible_start(h[i], start[i], peer_years, peer_heights)
        if s2 > start[i] + 0.5:
            era_moved.append({"bin": b["bin"].iloc[i], "name": b["building_name"].iloc[i] if "building_name" in b else None,
                              "height": h[i], "before": start[i], "after": s2})
            start[i] = s2 + u[i]
            conf[i] = 0
            original[i] = False
    b.attrs["tall"] = (matches, ct, pd.DataFrame(era_moved, columns=["bin", "name", "height", "before", "after"]))

    b["start_record"] = start.copy()      # the year the rules above give, for the building card (a sourced completion)
    start, conf = stand_today(start, conf, b["year"].to_numpy(dtype=float), is_sourced, rise > 0)
    b["start"] = start
    b["rise_from"] = rise
    b["original"] = original
    b["height_capped"] = moved
    # footprints the City's layer keeps after a demolition end at it, or by the 2025 survey (DESIGN.md 6.2 rule 9)
    end = gone.ends(b["bin"]) if "bin" in b else np.full(len(b), config.FOREVER)
    late = end <= start
    if late.any():
        print(f"WARN {int(late.sum())} ended footprints start after their end; their start moves to a year before it")
        start[late] = end[late] - 1.0
        conf[late] = 0
    b["start"] = traced_buildings.standing_by_survey(b["bin"], start) if "bin" in b else start
    b["end"] = end
    # a hand-made added building (DESIGN.md 6.1) keeps the confidence its file gives a dated one: 1 for a year read
    # from the photos, 2 for a recorded one
    if "added_conf" in b:
        given = b["added_conf"].to_numpy(dtype=float)
        dated = np.isfinite(given) & ~np.isnan(year)
        conf[dated] = given[dated].astype("uint8")
    b["conf"] = conf
    return b


def one_wall_per_added(b: pd.DataFrame, mat: pd.DataFrame) -> pd.DataFrame:
    """One wall for all parts of a hand-made added building (pipeline/added.py): a sourced part's wall if there is one,
    else the tallest part's. The rules draw a wall per footprint, and these are cut into parts by roof height. A row of
    houses (kind `row`) is several buildings and keeps a wall for each. No other building changes."""
    bins = b["bin"].astype(str)
    rows = np.flatnonzero(bins.str.startswith(added.PREFIX).to_numpy() & (b["kind"] != "row").to_numpy())
    mat = mat.copy()
    cols = ["wall", "wallnow", "reface", "roofre", "msrc"]   # roofre too: the bundle holds one change year (materials.pack)
    changed = 0
    for _, r in pd.Series(rows).groupby(bins.iloc[rows].str.rsplit(":", n=1).str[0].to_numpy()):
        r = r.to_numpy()
        sourced = r[mat["msrc"].to_numpy()[r] == materials.SRC["sourced"]]
        pick = sourced if len(sourced) else r
        top = pick[np.argmax(b["height_m"].to_numpy()[pick])]
        changed += mat["wallnow"].iloc[r].nunique() > 1
        for c in cols:
            mat.iloc[r, mat.columns.get_loc(c)] = mat[c].iloc[top]
    print(f"added buildings: {changed} given one wall for all their parts")
    return mat


def export_buildings() -> dict:
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    if "first_built" not in b:
        raise SystemExit("run `pipeline extent` first (buildings need first_built)")
    drop = not_buildings(b)
    if drop.any():
        print(f"buildings: {int(drop.sum())} outlines left out: bridge and water structures, and "
              f"{int(stair_cores(b).sum())} stair cores of buildings still going up")
        b = b[~drop].copy()
    b = campus.apply(clean_years(stale_use.kinds(roof_levels.survey_heights(b))))
    matches, ct, moved = b.attrs.get("tall", (None, None, None))
    if matches is not None:
        tall.write_report(b, matches, ct, moved)
        print(f"tall buildings: {len(matches)} matched to CTBUH, {len(moved)} moved later by the height-for-era rule")
    h = b["height_m"].astype(float).values
    kind_default = b["kind"].map(config.DEFAULT_HEIGHT_M).fillna(config.DEFAULT_HEIGHT_M["unknown"]).values
    # a storage tank lying on its side with no height is as high as it is wide (pipeline/plain_walls.py)
    lying = plain_walls.lying(b.geometry.values, b["kind"].fillna("unknown"), h)
    kind_default = np.where(np.isfinite(lying), lying, kind_default)
    h = np.where(np.isnan(h) | (h < config.MIN_PLAUSIBLE_HEIGHT_M), kind_default, h)
    b["height_m"] = pier_decks.deck_heights(b["bin"], h)   # open piers are decks (pipeline/pier_decks.py)

    allb = gpd.GeoDataFrame(b[["start", "end", "height_m", "kind", "conf", "rise_from", "block_id", "fid", "bin", "campus", "geometry"]]
                            .assign(tier=0).reset_index(drop=True), geometry="geometry", crs=config.CRS_WORK)
    # the bodies in config.STEPS_LANDMARKS drawn in bands of roof height (pipeline/building_steps.py)
    parts = building_steps.landmark_steps(landmarks.load_parts())
    allb, adj = landmarks.apply_to_buildings(allb, parts)
    print(f"landmarks: {landmarks.summary(parts)}; {adj}")
    lm = parts.assign(kind="institutional")[["start", "end", "height_m", "base_m", "kind", "conf", "material", "windows", "geometry"]].assign(tier=1)
    # a landmark part that continues another (a band of pipeline/building_steps.py) is counted with it, not apart
    lm["part"] = np.where(parts["continues"].to_numpy(dtype=bool), 1.0, np.nan)
    # a landmark part that is raised ground (a terrace, a stair; landmarks.py `platform`), flagged in the conf byte
    lm["platform"] = parts["ground"].to_numpy(dtype=bool) if "ground" in parts else False
    allb = gpd.GeoDataFrame(pd.concat([allb, lm], ignore_index=True), geometry="geometry", crs=config.CRS_WORK)
    # buildings and landmark parts gone before the scene's first year leave the bundle (pipeline/trim.py), before
    # anything numbers them
    gone_early = allb["end"].to_numpy(dtype=float) < config.TRIM_BEFORE
    print(f"buildings: {int(gone_early.sum()):,} ended before {config.TRIM_BEFORE:g} left out")
    allb = allb[~gone_early].reset_index(drop=True)

    mat = one_wall_per_added(allb, materials.assign(allb))
    campus.report(allb, mat)
    materials.write_report(allb, mat)
    # storage tanks, told by their whole outline (pipeline/plain_walls.py)
    mat["tank"] = (allb["tier"].to_numpy() == 0) & plain_walls.tanks(allb.geometry.values, allb["kind"].fillna("unknown"),
                                                                                allb["height_m"])
    allb, mat, cont_row = over_street.split(*split_towers(allb, mat))
    scene = to_scene_xy(allb.geometry)
    # courtyards open in the City's outlines; a landmark's model is cut by its own tool
    pos, starts, src = exterior_rings(scene.values, simplify_m=0.3, courtyards=allb["tier"].to_numpy() == 0)
    n = len(starts) - 1
    # where a polygon is the same building as the one before it: 1 a further ring of a multipolygon, 2 a tower part. The
    # app draws it with the first polygon's tones and hashes (app/src/scene/look/materials.ts groupsOf)
    cont = np.where(cont_row[src], 2, np.r_[False, src[1:] == src[:-1]].astype(int))
    anchors = tower_anchors(allb, src, starts)
    arrays = {
        "positions": (pos, 2, config.SCENE_POSITION_STEP),   # whole steps, for the download (binio)
        "startIndices": (starts, 1),
        "start": (allb["start"].values[src].astype("float32"), 1),
        "end": (allb["end"].values[src].astype("float32"), 1),
        "height": (allb["height_m"].values[src].astype("float32"), 1),
        "kind": (allb["kind"].map(KIND_IDS).fillna(0).values[src].astype("uint8"), 1),
        "tier": (allb["tier"].values[src].astype("uint8"), 1),
        # bit 7 (PLATFORM_BIT) marks a landmark part that is raised ground: the page lifts it and what stands on it
        # with the ground's exaggeration (app/src/scene/terrain.ts landmarkGroups)
        "conf": ((allb["conf"].values[src].astype("uint8")
                  | np.where(allb["platform"].eq(True).to_numpy()[src] if "platform" in allb
                             else np.zeros(len(src), bool), PLATFORM_BIT, 0)).astype("uint8"), 1),
        "rise": (allb["rise_from"].fillna(0).values[src].astype("float32") if "rise_from" in allb
                 else np.zeros(len(src), dtype="float32"), 1),
        # a landmark part's sourced exterior material (landmarks.MATERIALS index + 1; 0 none; DESIGN.md 10.3); on an extant
        # building, how far over its base a part over a street starts (pipeline/over_street.py)
        "material": (np.where(allb["lift_m"].to_numpy() > 0, allb["lift_m"] / config.OVER_STREET["step_m"],
                              allb["material"].fillna(0) if "material" in allb else 0).round().astype("uint8")[src], 1),
    }
    # wall and roof classes and the year later surfaces apply, three bytes per building (pipeline/materials.py pack)
    surf = materials.pack(mat)
    # places of worship and stadiums take no rule-drawn windows (pipeline/plain_walls.py): bit 6 of the wall byte
    plain = (allb["tier"].to_numpy() == 0) & allb["fid"].isin(list(plain_walls.plain_fids())).to_numpy()
    # so do storage tanks, in pale sheet metal and with no later wall surface
    tank = mat["tank"].to_numpy(bool)
    surf[tank, 0] = materials.WALL[config.TANK_WALL]
    print(f"tanks: {int(tank.sum())} round buildings and parts of them, and tanks lying on their sides")
    # and a pier's open deck, in the tone of concrete (pipeline/pier_decks.py)
    pier = (allb["tier"].to_numpy() == 0) & (allb["bin"].astype(str).isin(pier_decks.deck_walls()).to_numpy() | pier_decks.deck_parts(allb))
    surf[pier, 0] = materials.WALL[config.PIER_DECK_WALL]
    print(f"piers: {int(pier.sum())} outlines and parts drawn with a deck's walls")
    surf[plain | tank | pier, 0] |= plain_walls.BIT
    # a shop on the ground floor of a house or flat building (pipeline/shop_below.py): bit 7 of the wall byte
    shop = (allb["tier"].to_numpy() == 0) & allb["fid"].isin(list(shop_below.shop_fids())).to_numpy()
    surf[shop, 0] |= shop_below.BIT
    print(f"shop below: {int(shop.sum())} buildings")
    arrays["surf"] = (surf[src].reshape(-1), 3)
    toned = materials.sourced_tones(allb["bin"].to_numpy(), allb["tier"].to_numpy())   # the walls whose tone a named source gives (look/materials.ts surveyedTone)
    tops = materials.sourced_tops(allb["bin"].to_numpy(), allb["tier"].to_numpy(), allb["height_m"].to_numpy())
    tops = [[int(j), *tops[int(k)]] for j, k in enumerate(src) if int(k) in tops]
    surveyed = [[int(j), *toned[int(k)]] for j, k in enumerate(src) if int(k) in toned]
    arrays["cont"] = (cont.astype("uint8"), 1)
    # front, party, and other walls of extant buildings, one byte per vertex (pipeline/walls.py; DESIGN.md 10.3)
    glass = (mat["wallnow"].to_numpy() == materials.WALL["curtain_wall"]) & (allb["height_m"].to_numpy(dtype=float) >= config.WALL_GLASS_TOWER_M)
    codes = walls.wall_codes(pos, starts, allb["tier"].values[src] == 0, np.cumsum(cont == 0) - 1, walls.pavement_scene(),
                             allb["start"].values[src], allb["end"].values[src], (allb["height_m"] + allb["lift_m"]).to_numpy(dtype=float)[src], glass[src])
    # a college building read as bands or levels of roof (building_steps.py) shows no windows on its low steps; a stadium's
    # terraces stay as they are
    banded = allb["bin"].astype(str).isin([*(k for k, v in config.STEPS_BUILDINGS.items() if v[2] is None), *config.LEVELS_BUILDINGS]).to_numpy() & (allb["campus"].fillna("") != "").to_numpy()
    nlow = walls.low_steps(codes, pos, starts, np.cumsum(cont == 0) - 1, allb["height_m"].to_numpy(dtype=float)[src],
                           (banded & (allb["tier"].to_numpy() == 0))[src], config.CAMPUS_STEP_BLANK_M)
    print(f"walls: {nlow} low steps of college buildings' roofs left blank")
    over_street.no_doors(codes, starts, allb["lift_m"].to_numpy()[src], allb["bin"].astype(str).to_numpy()[src])
    closing = np.flatnonzero(codes[np.asarray(starts[1:]) - 1])
    if len(closing):   # the site's packed file keeps no code there (app/src/buildings_pack.ts), so assembly would fail later
        raise ValueError(f"walls: {len(closing)} outlines have a wall code on their closing vertex (first: outline {closing[0]})")
    print(walls.summary(codes, pos, starts))
    arrays["walls"] = (codes, 1)
    # the roofs measured from LiDAR, as cuts the page makes in these outlines at load (pipeline/roof_shapes.py)
    if roof_shapes.OUT.exists():
        t0 = allb["tier"].to_numpy()[src]
        skip = roof_shapes.by_landmarks(pos, starts, t0, roof_shapes.label_points([dict(r) for r in landmarks.load_rows()]))
        skip |= roof_shapes.by_near_models(pos, starts)
        skip |= roof_shapes.by_points(pos, starts, t0, config.MEASURED_ROOFS["left_out"])
        skip |= allb["lift_m"].to_numpy()[src] > 0
        for rows in (anchors, surveyed, tops):
            skip[[r[0] for r in rows]] = True
        fid = np.where(t0 == 0, pd.to_numeric(allb["fid"], errors="coerce").to_numpy()[src], np.nan)
        skip |= np.isin(fid, roof_levels.fids())
        roof, drawn = roof_shapes.encode(pd.read_parquet(roof_shapes.OUT), fid, pos, starts, t0, cont, arrays["height"][0],
                                         roof_shapes.gabled(arrays["kind"][0], arrays["start"][0], arrays["height"][0]), skip)
        arrays.update(roof)
        roof_shapes.write_report(drawn)
    # each level drawn whole stands on the middle ground under it (pipeline/one_level.py)
    joined = (allb["joined"].fillna(1).to_numpy()[src] > 1) & (allb["lift_m"].to_numpy()[src] == 0) if "joined" in allb else np.zeros(n, dtype=bool)
    lift = np.zeros(n)
    if joined.any() and (SCENE / "terrain.json").exists():
        lift = one_level.level_tops(pos, starts.astype(int), arrays["height"][0].astype(float), np.cumsum(cont == 0), joined, arrays["start"][0], one_level.Ground(SCENE), config.TERRAIN_ROOF["exag"],
                                    allb["bin"].astype(str).str.startswith(config.PIER_DECK_BIN).to_numpy()[src] & (np.abs(arrays["height"][0] - config.PIER_DECK_M) < 0.01),
                                    (arrays["tier"][0] == 0) & (arrays["end"][0] > 2026))
        arrays["height"] = ((arrays["height"][0] + lift).astype("float32"), 1)
        print(f"one level: {int((lift != 0).sum())} rings' heights changed for the ground under their level, by {np.abs(lift[lift != 0]).mean() if lift.any() else 0:.1f} m on average")
    on = np.flatnonzero(lift)
    pd.DataFrame({"ring": on, "lift_m": lift[on], "rings": n}).to_parquet(SCENE / one_level.OUT, index=False)
    # the roofs' triangles, so the page does not triangulate the city (DESIGN.md 14.1)
    arrays.update(triangle_arrays(pos, starts, config.SCENE_POSITION_STEP))
    base = allb["base_m"].fillna(0).to_numpy(dtype="float64")[src] if "base_m" in allb else np.zeros(n)
    wins = allb["windows"].to_numpy() if "windows" in allb else np.full(len(allb), None)
    has_win = np.array([isinstance(w, tuple) for w in wins], dtype=bool)
    write_layer(SCENE, "buildings", n, arrays, meta={
        "tiers": "0 extant (LiDAR footprint + assessor year), 1 landmark part (data/manual/landmarks)",
        "kinds": KIND_IDS,
        "conf": "0 year unknown (block epoch + jitter; DESIGN.md 6.2 rule 3), 1 estimated window, 2 recorded year; "
                "+128 (bit 7) a landmark part that is raised ground, a terrace or a stair (pipeline/landmarks.py platform)",
        "year_rules": "DESIGN.md 6.2",
        "wall_classes": materials.WALL, "roof_classes": materials.ROOF,
        "surf": f"pipeline/materials.py pack: wall | later wall << 4 | plain walls << 6 (pipeline/plain_walls.py) | shop below << 7 (pipeline/shop_below.py); roof | roof today << 3 | tone band today << 6; year - {config.REFACE_YEAR0} (0 none)",
        "walls": "per vertex, the wall from it to the next vertex (pipeline/walls.py): 0 not judged, 1 front, 2 party, "
                 "3 other, 4 + h party against a podium h m tall (blank to h, windowed above), 254 a seam to a courtyard, inside the building, "
                 "255 other with a surveyed painted base",
        "material": "tier 1: the part's sourced materials (pipeline/landmarks.py), wall | roof << 4; tier 0: the height of the underside "
                    f"over the part's base, in {config.OVER_STREET['step_m']} m (pipeline/over_street.py), its height being from there up; 0 on the ground",
        "cont": "same building as the polygon before it: 1 a further ring of a multipolygon, 2 a tower part "
                "(tools/make_tower_massing.py parts); 0 a new building",
        # a split building's hashes and ridge come from its whole footprint, as they did before it was split, so the
        # parts change its shape and not its tones: [first polygon index, ring x, y flat] (app/src/scene/look/materials.ts)
        "anchors": anchors,
        "roofs": "roofRing: the outlines with a measured roof; roofCode: their cuts and roofs, in bytes (pipeline/roof_shapes.py; app/src/scene/measured.ts)",
        "triangles": TRIANGLES_META,
        # a landmark part raised off the ground (landmarks.py base_m): [polygon index, metres over the landmark's base]
        # a wall in a sourced tone (materials.sourced_tones): [polygon index, wall r, g, b, base r, g, b, base height m (0 none)];
        # evidence for the one building, drawn with illustrative detail on and off (look/materials.ts surveyedTone)
        "surveyed_walls": surveyed,
        # a dome or crown in a sourced colour (materials.sourced_tops): [polygon index, r, g, b, 1 if its walls take it as its roof does]
        "sourced_tops": tops,
        "landmark_base": [[int(i), round(float(base[i]), 2)] for i in np.flatnonzero(base > 0)],
        # windows drawn by rule on a landmark part's walls (landmarks.py WINDOW_FIELDS; illustrative):
        # [polygon index, metres between bays, rows, window width, window height]
        "landmark_windows": [[int(i), *wins[src[i]]] for i in np.flatnonzero(has_win[src])],
    })
    stadium_seats.export(part_rings(allb, src))   # illustrative rows of seats, each on the polygon it lies on
    print(f"buildings: {n} polygons, {len(pos)//2} vertices, {pos.nbytes/1e6:.1f} MB positions")
    return {"count": n}


def part_rings(allb: gpd.GeoDataFrame, src: np.ndarray) -> dict[tuple[int, int], int]:
    """(fid, part number) of each part of the stadiums -> its polygon in the buildings layer."""
    st = stadium_parts()
    out = {}
    for fid, n in st.groupby("fid").size().items():
        rows = np.flatnonzero((allb["fid"] == fid).to_numpy() & (allb["tier"] == 0).to_numpy())
        if len(rows) != n or (np.bincount(src)[rows] != 1).any():   # split_towers keeps the parts in order, a ring each
            raise SystemExit(f"building steps: fid {fid} has {n} parts and {len(rows)} rows in the buildings layer")
        out |= {(int(fid), k): int(np.searchsorted(src, r)) for k, r in enumerate(rows)}
    return out


def tower_anchors(allb: gpd.GeoDataFrame, src: np.ndarray, starts: np.ndarray) -> list[list[float]]:
    """For each building split into parts, [index of its first polygon, ring]: the first exterior ring of its whole
    footprint as the bundle would draw it (same scene transform, ring rules, and float32 values), flat x, y. The app
    takes the building's tone hashes and ridge from it, so they are what they were before the split."""
    if "whole" not in allb:
        return []
    rows = np.flatnonzero(allb["whole"].notna().to_numpy())
    if not len(rows):
        return []
    pos, st, s = exterior_rings(to_scene_xy(gpd.GeoSeries(allb["whole"].iloc[rows].to_numpy(), crs=allb.crs)).values,
                                simplify_m=0.3)
    first_ring = {}
    for k, r in enumerate(s):
        first_ring.setdefault(int(r), (int(st[k]), int(st[k + 1])))
    first_poly = {}
    for j, r in enumerate(src):
        first_poly.setdefault(int(r), j)
    out = []
    for k, r in enumerate(rows):
        if k in first_ring and int(r) in first_poly:
            a, b = first_ring[k]
            out.append([first_poly[int(r)], [float(v) for v in pos[a * 2:b * 2]]])   # float32 values, exact in JSON
    return out


def stadium_parts() -> gpd.GeoDataFrame:
    st = gpd.read_parquet(building_steps.OUT, columns=["bin", "fid", "geometry"])
    return st[st["bin"].isin(list(building_steps.stadiums()))]


def with_steps(tp: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Tower parts with the buildings in config.STEPS_BUILDINGS drawn in bands of roof height (pipeline/building_steps.py,
    data/scene/building_steps.parquet) in place of their own parts or their one extrusion."""
    cols = ["fid", "part_n", "height_m", "area_m2", "geometry"]
    st = building_steps.build().to_crs(tp.crs)[cols]
    if roof_levels.OUT.exists():      # large buildings the City gives one wrong height, in the survey's levels (pipeline/roof_levels.py)
        st = pd.concat([st, gpd.read_parquet(roof_levels.OUT)[cols].to_crs(tp.crs)], ignore_index=True)
    out = gpd.GeoDataFrame(pd.concat([tp[~tp["fid"].isin(st["fid"])], st], ignore_index=True), geometry="geometry", crs=tp.crs)
    return one_level.whole_levels(out, set(stadium_parts()["fid"]))   # a stadium's bands keep a ring each: seats lie on them


def split_towers(allb: gpd.GeoDataFrame, mat: pd.DataFrame) -> tuple[gpd.GeoDataFrame, pd.DataFrame, np.ndarray]:
    """Draw each extant building that tools/make_tower_massing.py split as its parts (data/scene/tower_parts.parquet):
    each part keeps the building's dates, kind, tier, and material classes, and takes its own measured height. Parts
    after the first are marked part 1, so the census counts the building once. Returns the rows, their material rows,
    and a flag that is true where a row continues the building of the row before it."""
    f = SCENE / "tower_parts.parquet"
    none = np.zeros(len(allb), dtype=bool)
    if not f.exists() or "fid" not in allb:
        return allb, mat, none
    tp = with_steps(gpd.read_parquet(f).to_crs(allb.crs)).sort_values(["fid", "part_n"])
    hit = (allb["tier"].to_numpy() == 0) & allb["fid"].isin(tp["fid"]).to_numpy()
    if not hit.any():
        return allb, mat, none
    allb = allb.reset_index(drop=True)
    mat = mat.reset_index(drop=True)
    row_of = pd.Series(np.flatnonzero(hit), index=allb.loc[hit, "fid"].to_numpy())
    row_of = row_of[~row_of.index.duplicated()]
    tp = tp[tp["fid"].isin(row_of.index)]
    src = row_of.loc[tp["fid"]].to_numpy()
    parts = allb.iloc[src].copy()
    parts["geometry"] = tp.geometry.to_numpy()
    parts["height_m"] = tp["height_m"].to_numpy()
    parts["joined"] = tp["joined"].to_numpy()
    parts["part"] = np.where(tp["part_n"].to_numpy() == 0, 0.0, 1.0)
    # the whole footprint rides on the first part, for its hash anchor (tower_anchors)
    parts["whole"] = np.where(tp["part_n"].to_numpy() == 0, allb.geometry.iloc[src].to_numpy(), None)
    # rows in order, each split building's parts in its place, contiguous
    order = np.r_[np.flatnonzero(~hit).astype(float), src + tp["part_n"].to_numpy() / 1000.0]
    out = pd.concat([allb[~hit], parts], ignore_index=True)
    mout = pd.concat([mat[~hit], mat.iloc[src]], ignore_index=True)
    k = np.argsort(order, kind="stable")
    out = gpd.GeoDataFrame(out.iloc[k].reset_index(drop=True), geometry="geometry", crs=allb.crs)
    mout = mout.iloc[k].reset_index(drop=True)
    cont = np.r_[np.zeros(int((~hit).sum()), dtype=bool), tp["part_n"].to_numpy() > 0][k]
    print(f"towers: {int(hit.sum())} buildings drawn as {len(tp)} parts measured on the LiDAR (tools/make_tower_massing.py)")
    return out, mout, cont


def export_landmarks() -> None:
    """Landmark labels. Footprints go into the buildings layer as tier 1 (export_buildings)."""
    rows = []
    for r in landmarks.load_rows():
        rows.append({k: (float(v) if k in ("lon", "lat", "start_year", "end_year", "height_m") else v) for k, v in r.items()})
    (SCENE / "landmarks.json").write_text(json.dumps(rows))
    drawn = sum(1 for r in rows if r["footprint_source"] != "none")
    print(f"landmarks: {len(rows)} labels, {drawn} with footprints")


def export_landmark_roofs() -> None:
    rows = landmarks.roof_rows()
    (SCENE / "landmark_roofs.json").write_text(json.dumps(rows))
    print(f"landmark roofs: {len(rows)} faces on {len({(r['id'], r['part']) for r in rows})} gable parts")


def export_content() -> None:
    groups = credits.write(SCENE / "credits.json")
    credits.write_methodology(groups)   # the methodology page's Sources section, from the same lines
    print(f"credits: {sum(len(g['items']) for g in groups)} sources")


def write_manifest() -> None:
    content = ["population", "landmarks", "credits", "traffic", "landmark_roofs", "landmark_bridges",
               "rail_river_bridges", "street_labels", "locator", "addresses", "tunnel_portals"]
    layers = [p.stem for p in SCENE.glob("*.json") if p.stem not in {"manifest", "hillshade", "landcover", "terrain", *content}
              and not p.stem.startswith("building_cards")]   # the building card's records, read on a click
    m = {
        "origin": {"lon": config.SCENE_ORIGIN_LON, "lat": config.SCENE_ORIGIN_LAT},
        "bbox": config.SCENE_BBOX,
        "layers": sorted(layers),
        "content": content,
        "first_year": config.YEAR_MAX,
    }
    (SCENE / "manifest.json").write_text(json.dumps(m, indent=2))


def as_webp(src: Path, dst: Path) -> None:
    """A picture of the scene as lossless WebP, which the page asks for; `exact` keeps the colour under a clear pixel."""
    import os

    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    im = Image.open(src)
    im = im.convert("RGBA" if im.mode in ("RGBA", "LA") or "transparency" in im.info else "RGB")
    im.save(dst, "WEBP", lossless=True, exact=True, quality=100, method=4)
    if not np.array_equal(np.asarray(im), np.asarray(Image.open(dst).convert(im.mode))):
        raise RuntimeError(f"{src.name}: its WebP copy does not hold the same values")
    st = src.stat()
    os.utime(dst, ns=(st.st_atime_ns, st.st_mtime_ns))


def copy_to_app() -> None:
    """Make app/public/scene hold exactly data/scene's top-level .json and .bin files, and its pictures as WebP. A file
    whose modification time (and, for a plain copy, size) matches is left alone, so an unchanged bundle copies nothing."""
    APP_SCENE.mkdir(parents=True, exist_ok=True)
    want = {p.with_suffix(".webp").name if p.suffix == ".png" else p.name: p
            for p in SCENE.iterdir() if p.suffix in {".json", ".bin", ".png"} and p.is_file()}
    for q in APP_SCENE.iterdir():
        if q.name not in want:
            shutil.rmtree(q) if q.is_dir() else q.unlink()
    total = copied = 0
    for name, p in want.items():
        st, q, picture = p.stat(), APP_SCENE / name, p.suffix == ".png"
        try:
            qs = q.stat()
            same = qs.st_mtime_ns == st.st_mtime_ns and (picture or qs.st_size == st.st_size)
        except OSError:
            same = False
        if not same:
            (as_webp if picture else shutil.copy2)(p, q)
            copied += q.stat().st_size
        total += q.stat().st_size
    print(f"scene bundle in {APP_SCENE}: {total/1e6:.1f} MB, {copied/1e6:.1f} MB of it copied")


def run() -> None:
    """Each part runs only when its own inputs or code changed since its last run, when called from the CLI
    (pipeline/incremental.py); the manifest and the copy to the app always run, and copy only what changed."""
    from . import bridges
    from .incremental import substep
    from .land import export_ground_near
    substep("export.buildings", export_buildings)
    substep("export.landmarks", export_landmarks)
    substep("export.landmark_roofs", export_landmark_roofs)
    substep("export.bridges", bridges.export)   # the major bridges' towers, cables, arches, and trusses (after terrain: their decks' profiles)
    substep("export.ground_near", export_ground_near)
    substep("export.content", export_content)
    substep("export.traffic", traffic.export)
    write_manifest()
    copy_to_app()
