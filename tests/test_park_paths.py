"""Park paths and structures from OSM (pipeline/park_paths.py): widths, surfaces, and which ways and areas are drawn."""
import numpy as np

from pipeline import config
from pipeline.park_paths import AREA_KINDS, area_kind, is_earth, keep_line, parse_width, path_width


def test_width_tags_in_metres_are_used_and_others_are_not():
    assert parse_width("3") == 3.0 and parse_width("2.5 m") == 2.5 and parse_width("4,5") == 4.5
    assert np.isnan(parse_width("10'")) and np.isnan(parse_width(None)) and np.isnan(parse_width("36"))   # feet; out of range


def test_ways_without_a_width_take_their_kinds():
    assert path_width("footway", None, None) == config.PARK_PATH_WIDTH_M["footway"]
    assert path_width("service", "parking_aisle", None) == config.PARK_PATH_WIDTH_M["parking_aisle"]
    assert path_width("track", None, "5") == 5.0


def test_surface_decides_earth_and_untagged_trails_are_earth():
    assert is_earth("footway", "gravel") and not is_earth("path", "asphalt")
    assert is_earth("track", None) and not is_earth("footway", None)


def test_street_ways_bridges_and_grass_are_left_out():
    assert keep_line("footway", None, None, None, None, None)
    for footway in config.PARK_PATH_SKIP_FOOTWAY:
        assert not keep_line("footway", footway, None, None, None, None)
    assert not keep_line("footway", None, None, "yes", None, None)
    assert not keep_line("path", None, "yes", None, None, None)
    assert not keep_line("path", None, None, None, None, "grass")


def test_area_kinds():
    assert area_kind({"amenity": "fountain"}) == "water"
    assert area_kind({"leisure": "swimming_pool"}) == "pool"
    assert area_kind({"natural": "water", "water": "pond"}) == "water"
    assert area_kind({"natural": "water", "water": "river"}) == "water"   # kept only where TIGER has none (_in_drawn_water)
    assert area_kind({"amenity": "parking"}) == "parking"
    assert area_kind({"amenity": "parking", "parking": "underground"}) is None
    assert area_kind({"leisure": "playground"}) == "playground"
    assert area_kind({"historic": "memorial"}) == "stone"
    assert area_kind({"highway": "pedestrian", "area": "yes"}) == "paved"
    assert set(AREA_KINDS.values()) == set(range(len(AREA_KINDS)))   # look/canopy.ts PARK_FEATURE_TONES is indexed by kind
