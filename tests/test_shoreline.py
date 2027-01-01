"""Shoreline dating: epoch intervals and pier detection (pipeline/shoreline.py)."""
import struct

from shapely.geometry import box

from pipeline import config
from pipeline.shoreline import _decode_shape, epoch_bounds, piers


def test_epoch_bounds_midpoints():
    assert epoch_bounds([1890, 1946, 2024]) == [(1600.0, 1918.0), (1918.0, 1985.0), (1985.0, config.FOREVER)]
    assert epoch_bounds([2024]) == [(1600.0, config.FOREVER)]


def test_piers_finds_thin_land_attached_to_bank():
    bank = box(0, 0, 1000, 1000)
    pier = box(1000, 400, 1500, 460)    # 60 ft wide, sticks out 500 ft
    wide = box(1000, 0, 1400, 300)      # 300 ft wide: fill, not a pier
    island = box(2000, 600, 2500, 630)  # thin but not attached
    found = piers(bank.union(pier).union(wide).union(island), opening_ft=50, min_area_ft2=1000)
    assert len(found) == 1
    assert found[0].intersection(pier).area > 0.9 * pier.area


def test_decode_polygon_blob():
    ring = [(0, 0), (0, 10), (10, 10), (10, 0), (0, 0)]  # clockwise: an outer ring in shapefile order
    blob = struct.pack("<i4d2i", 5, 0, 0, 10, 10, 1, len(ring)) + struct.pack("<i", 0) + b"".join(struct.pack("<2d", *p) for p in ring)
    g = _decode_shape(blob)
    assert g.geom_type == "Polygon" and g.area == 100


def test_standing_water_takes_nearest_block_date_or_tiger_year():
    import geopandas as gpd
    from pipeline.network import date_standing_water

    ft = 1 / config.FT_TO_M
    blocks = gpd.GeoDataFrame({"first_built": [1910.0]}, geometry=[box(0, 0, 500, 500)], crs=config.CRS_WORK)
    near = box(600, 0, 700, 100)                   # 100 ft from the block
    far = box(0, 5000 * ft, 100, 5000 * ft + 100)  # about 5 km away
    ponds = gpd.GeoDataFrame(geometry=[near, far], crs=config.CRS_WORK)
    out = date_standing_water(ponds, blocks)
    assert list(out.start) == [1910.0, float(config.SHORELINE_TODAY_YEAR)]
    assert (out.end == config.FOREVER).all()


def test_standing_water_the_last_survey_shows_is_carried_to_its_own_date():
    from pipeline.shoreline import carried_standing

    last = box(0, 0, 100, 40)   # the last survey state's water, which ends in 1985
    lake, late, far = box(20, 0, 60, 100), box(60, 0, 90, 100), box(500, 0, 600, 100)
    rows = carried_standing(last, 1985.0, [lake, late, far], [2024.0, 1950.0, 2024.0])
    # only the part of the lake the survey shows, from 1985 to the lake's own date; a lake dated before 1985 and a
    # lake the survey does not show add nothing
    assert len(rows) == 1
    g, t0, t1 = rows[0]
    assert (t0, t1) == (1985.0, 2024.0) and g.equals(box(20, 0, 60, 40))


def test_survey_land_holds_enclosed_water_but_not_water_at_an_edge():
    from shapely.geometry import LineString
    from pipeline.shoreline import survey_land

    coverage = box(0, 0, 1000, 1000)
    s = {"coverage": coverage, "water": box(0, 0, 1000, 100), "land": box(0, 100, 1000, 200),
         "edges": LineString([(900, 100), (900, 1000)])}  # a closure line across the east end
    basin = box(400, 400, 500, 500)    # today's water, inside land the survey mapped: land then
    river = box(880, 300, 1000, 700)   # today's water past the closure line: not mapped
    held = survey_land(s, basin.union(river), touch_ft=10)
    assert held.contains(basin)
    assert held.intersection(river).area == 0


X0, Y0 = 2_690_000, 230_000   # Center City in EPSG:2272 (feet)


def B(x0, y0, x1, y1):
    return box(X0 + x0, Y0 + y0, X0 + x1, Y0 + y1)


def test_river_change_adds_only_new_water_and_splits_nearby_states():
    import geopandas as gpd
    from pipeline.network import apply_shoreline_changes
    # a river state 1600-1985 (x < 1000 ft) and, beside it, river until 1918 over today's land (x 800 to 1600 ft)
    w = gpd.GeoDataFrame({"start": [1600.0], "end": [1985.0], "body": ["river"]},
                         geometry=[B(0, 0, 1000, 1000)], crs=config.CRS_WORK).to_crs(config.CRS_OUT)
    ch = gpd.GeoDataFrame({"start": [1600.0], "end": [1918.0], "body": ["river"], "status": ["verified"]},
                          geometry=[B(800, 0, 1600, 1000)], crs=config.CRS_WORK)
    out = apply_shoreline_changes(w, ch).to_crs(config.CRS_WORK)
    added = out[(out["end"] == 1918.0) & (out.geometry.bounds["minx"] > X0 + 990)]
    assert len(added) == 1 and abs(added.geometry.iloc[0].area - 600 * 1000) < 1   # only the part not already water
    # the old state is now cut at 1918 near the change, so its shore is taken with and without it
    assert {(a, b) for a, b in zip(out["start"], out["end"])} >= {(1600.0, 1918.0), (1918.0, 1985.0)}
    # nothing is lost: at any year the river covers the same ground as before, plus the change before 1918
    for y, area in ((1700, 1600 * 1000), (1950, 1000 * 1000)):
        alive = out[(out["start"] <= y) & (out["end"] > y)]
        assert abs(alive.geometry.union_all().area - area) < 50


def test_river_change_across_two_states_adds_what_each_state_lacks():
    import geopandas as gpd
    from pipeline.network import apply_shoreline_changes
    # an early state that leaves a gap (x 400 to 600 ft) and a later state that holds the whole river; the change
    # says the gap was river at every date
    early = B(0, 0, 400, 1000).union(B(600, 0, 1000, 1000))
    w = gpd.GeoDataFrame({"start": [1600.0, 1930.0], "end": [1930.0, 9999.0], "body": ["river", "river"]},
                         geometry=[early, B(0, 0, 1000, 1000)], crs=config.CRS_WORK).to_crs(config.CRS_OUT)
    ch = gpd.GeoDataFrame({"start": [1600.0], "end": [9999.0], "body": ["river"], "status": ["verified"]},
                          geometry=[B(350, 0, 650, 1000)], crs=config.CRS_WORK)
    out = apply_shoreline_changes(w, ch).to_crs(config.CRS_WORK)
    for y in (1700, 1950):
        alive = out[(out["start"] <= y) & (out["end"] > y)]
        assert abs(alive.geometry.union_all().area - 1000 * 1000) < 50
    added = out[(out["start"] == 1600.0) & (out["end"] == 1930.0) & (out.geometry.area < 250 * 1000)]
    assert len(added) == 1 and abs(added.geometry.iloc[0].area - 200 * 1000) < 1


def test_needs_check_changes_are_left_out():
    import geopandas as gpd
    from pipeline.network import apply_shoreline_changes
    w = gpd.GeoDataFrame({"start": [1600.0], "end": [1985.0], "body": ["river"]},
                         geometry=[B(0, 0, 1000, 1000)], crs=config.CRS_WORK).to_crs(config.CRS_OUT)
    ch = gpd.GeoDataFrame({"start": [1600.0], "end": [1918.0], "body": ["river"], "status": ["needs_check"]},
                          geometry=[B(800, 0, 1600, 1000)], crs=config.CRS_WORK)
    assert len(apply_shoreline_changes(w, ch)) == 1
