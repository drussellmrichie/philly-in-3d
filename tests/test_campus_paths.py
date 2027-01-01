"""Paths, plazas, and lawns outside parks (pipeline/campus_paths.py): which grounds are which, and the local cut."""
import numpy as np
import pytest
import shapely

from pipeline import config
from pipeline.campus_paths import GROUND_KINDS, cut, ground_kind, near_share
from pipeline.park_paths import AREA_KINDS


def test_ground_kinds():
    assert ground_kind("university", None, None, None) == "university"
    assert ground_kind("hospital", "residential", None, None) == "hospital"   # the amenity wins over the landuse
    assert ground_kind(None, "education", None, None) == "school"
    assert ground_kind("grave_yard", None, None, None) == "cemetery"
    assert ground_kind(None, None, "garden", None) == "park"
    assert ground_kind(None, "residential", None, None) == "residential"
    assert ground_kind(None, "farmland", None, None) is None
    assert set(config.CAMPUS_PATHS["lawn_grounds"]) <= set(GROUND_KINDS)
    assert not {"residential", "commercial", "industrial", "cemetery"} & set(config.CAMPUS_PATHS["lawn_grounds"])


def test_cut_takes_out_only_what_each_geometry_touches():
    lines = np.array([shapely.LineString([(0, 0), (100, 0)]), shapely.LineString([(0, 50), (100, 50)])], dtype=object)
    cutters = np.array([shapely.box(40, -5, 60, 5)], dtype=object)
    out = cut(lines, cutters)
    assert abs(out[0].length - 80) < 1e-6 and abs(out[1].length - 100) < 1e-6


def test_a_walk_beside_a_street_counts_as_beside_it():
    band = np.array([shapely.box(0, -6, 100, 6)], dtype=object)
    tree = shapely.STRtree(band)
    beside = shapely.LineString([(0, 9), (100, 9)])          # 3 m off the band: an untagged sidewalk
    across = shapely.LineString([(50, 8), (50, 108)])        # leaves the street
    s = near_share([beside, across], band, tree, config.CAMPUS_PATHS["sidewalk_near_m"])
    assert s[0] >= config.CAMPUS_PATHS["sidewalk_share"] and s[1] < config.CAMPUS_PATHS["sidewalk_share"]


def test_lawn_is_its_own_area_kind_and_the_tones_have_one_each():
    assert sorted(AREA_KINDS.values()) == list(range(len(AREA_KINDS)))
    assert AREA_KINDS["lawn"] == 6 and AREA_KINDS["track"] == 7   # scene/layers.ts PARK_FEATURE_TONES is indexed by kind


def test_off_park_features_start_at_the_extract_less_the_fade():
    assert config.CAMPUS_PATHS["start_year"] == 2026.30 - config.SCENE_FADE_YEARS


def test_a_stadium_gets_its_own_field_and_track_and_no_other_pitch():
    import geopandas as gpd
    from pipeline.campus_paths import stadium_fields
    bowl = shapely.box(0, 0, 100, 100).difference(shapely.box(20, 20, 80, 80))
    p = gpd.GeoDataFrame({"leisure": ["pitch", "track", "pitch", "pitch"]}, geometry=[
        shapely.box(35, 35, 65, 65), shapely.box(22, 22, 78, 78).difference(shapely.box(30, 30, 70, 70)),
        shapely.box(40, 40, 45, 45), shapely.box(200, 0, 250, 50)])   # the third is inside the first; the last is elsewhere
    geoms, kinds = stadium_fields([bowl], p)
    assert kinds == ["lawn", "track"] and [round(g.area) for g in geoms] == [900, 56 * 56 - 1600]


def test_playing_fields_outside_a_stadium_take_their_kinds_and_a_filled_oval_opens():
    import geopandas as gpd
    from pipeline.campus_paths import playing_fields
    oval, pitch = shapely.box(0, 0, 180, 90), shapely.box(30, 20, 150, 70)
    p = gpd.GeoDataFrame({"leisure": ["track", "pitch", "pitch", "pitch", "track"], "sport": ["running", "soccer", "tennis", "beachvolleyball", None],
                          "surface": [None, None, None, "sand", None]},
                         geometry=[oval, pitch, shapely.box(300, 0, 324, 11), shapely.box(400, 0, 416, 8), shapely.box(500, 0, 540, 1.2)])
    geoms, kinds = playing_fields(p, [])
    assert kinds == ["lawn", "track", "field", "court", "sand", "track"]
    assert geoms[1].area == pytest.approx(180 * 90 - 162 * 72) and not geoms[1].intersects(shapely.Point(90, 45))
    assert playing_fields(p, [shapely.box(-50, -50, 250, 150)])[1] == ["court", "sand", "track"]
