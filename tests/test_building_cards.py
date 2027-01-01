"""The building card's records (pipeline/building_cards.py): how sure a year is, addresses, the kind of building, the
links to the model's sites."""
import json

import numpy as np
import pandas as pd
import pytest
from shapely.geometry import box

from pipeline import building_cards as bc
from pipeline import config


def cards(year, est, conf, start, sourced=False, added=np.nan):
    c = pd.DataFrame({"year": [year], "is_est": [est], "conf": [conf], "added_conf": [added]})
    return tuple(int(v[0]) for v in bc.year_codes(c, np.array([sourced]), np.array([start], dtype=float)))


def test_year_codes_keep_recorded_and_inferred_apart():
    assert cards(1923, False, 2, 1923) == (1923, bc.RECORDED, 0)
    # a recorded year the scene does not believe: the City's figure, and the decade drawn
    assert cards(1915, False, 0, 1883.4) == (1915, bc.DOUBTED, 1880)
    # an estimate drawn inside its window is not given a second year; one drawn far from it is
    assert cards(1925, True, 1, 1919.2) == (1925, bc.ESTIMATE, 0)
    assert cards(1920, True, 0, 1761.0) == (1920, bc.ESTIMATE, 1760)
    assert cards(np.nan, True, 0, 1893.7) == (0, bc.NONE, 1890)
    assert cards(1800, False, 2, 2022, sourced=True) == (2022, bc.SOURCED, 0)
    assert cards(2018, False, 2, 2018, added=2.0) == (2018, bc.ADDED, 0)


@pytest.mark.parametrize("category, building, label", [
    ("SINGLE FAMILY", "ROW 2 STY MASONRY", "Rowhouse"),
    ("SINGLE FAMILY", "S/D W/B GAR 2 STY MASONRY", "Twin house (semi-detached)"),
    ("SINGLE FAMILY", "SEMI/DET 2 STY MASONRY", "Twin house (semi-detached)"),
    ("SINGLE FAMILY", "DET W/D GAR 2 STY MAS+OTH", "Detached house"),
    ("MIXED USE", "ROW W/OFF STR 2 STY MASON", "Homes with a shop or office"),
    ("COMMERCIAL", "HSE WORSHIP ALL 2 STY MAS", "House of worship"),
    ("MULTI FAMILY", "ROW CONV/APT 3 STY MASON", "House or small building of 2 to 4 apartments"),
    ("VACANT LAND", "ROW 2 STY MASONRY", ""), (None, None, ""),
])
def test_building_label(category, building, label):
    assert bc.building_label(category, building) == label


def records(rows):
    return pd.DataFrame(rows, columns=["street", "lo", "no", "label", "x", "y"])


def test_addresses_of_a_footprint():
    polys = np.array([box(0, 0, 10, 10), box(20, 0, 40, 10), box(60, 0, 70, 10), box(5000, 0, 5010, 10)], dtype=object)
    a = bc.footprint_addresses(polys, records([
        ("REED ST", 2111, "2111", "Rowhouse", 5, 5),
        ("REED ST", 2121, "2121", "Rowhouse", 25, 5), ("REED ST", 2123, "2123", "Rowhouse", 30, 5), ("S 22ND ST", 9, "9", "Garage", 35, 5),
        ("REED ST", 2131, "2131", "Rowhouse", 75, 5)]))
    assert a.loc[0, ["street", "no", "more", "aq", "label"]].tolist() == ["REED ST", "2111", 0, 0, "Rowhouse"]
    assert a.loc[1, ["no", "more", "label"]].tolist() == ["2121 to 2123", 1, "Rowhouse"]   # two of three records agree
    assert a.loc[2, ["no", "aq", "label"]].tolist() == ["2131", 1, ""]       # the nearest one: its address, not its kind
    assert a.loc[3, "street"] == ""                                           # none within config.BUILDING_CARD_NEAR_M


def test_an_outline_with_no_point_takes_the_address_the_city_gives_it():
    given = bc.split_addresses(pd.Series(["2133 REED ST", "", "221 SAINT MARKS SQ # B"]), {"REED ST", "ST MARKS SQ"})
    assert given["no"].tolist() == ["2133", "", "221"] and given["street"].tolist() == ["REED ST", "", "ST MARKS SQ"]
    polys = np.array([box(0, 0, 10, 10), box(20, 0, 30, 10), box(90, 0, 95, 5)], dtype=object)
    a = bc.footprint_addresses(polys, records([("REED ST", 2131, "2131", "Rowhouse", 12, 5)]), given)
    assert a["no"].tolist() == ["2133", "2131", "221"] and a["aq"].tolist() == [2, 1, 2]


def test_storeys_the_height_rules_out_are_left_out():
    got = bc.plausible_storeys(np.array([1, 2, 2, 0, 3]), np.array([67.1, 7.3, 2.7, 5.0, 0.0]))
    assert got.tolist() == [0, 2, 0, 0, 3]


def test_one_number_written_two_ways_is_one_address():
    a = bc.footprint_addresses(np.array([box(0, 0, 10, 10)], dtype=object),
                               records([("MARKET ST", 1501, "1501", "", 5, 5), ("MARKET ST", 1501, "1501-39", "", 6, 5)]))
    assert a.loc[0, "no"] == "1501-39"


def test_no_owner_or_value_column_is_read():
    assert not [c for c in bc.OPA_COLS if any(w in c for w in ("owner", "value", "sale", "price", "mail", "taxable", "exempt"))]
    assert config.BUILDING_CARD_YEAR == 2026


def test_a_landmark_says_when_it_was_built_only_where_a_source_does():
    row = {"id": "a", "name": "A", "start_year": "1831.5", "height_m": "10", "source": "s", "status": "verified", "built": "1795 to 1797"}
    assert bc.landmark_entry(row) == {"id": "a", "name": "A", "year": 1831, "h": 10.0, "source": "s", "checked": True, "built": "1795 to 1797"}
    assert "built" not in bc.landmark_entry({**row, "built": ""})


def test_year_codes_of_a_building_drawn_whole_today():
    whole = config.OUTLINES_YEAR - config.SCENE_FADE_YEARS
    assert cards(2026, False, 2, whole) == (2026, bc.RECORDED, 0)
    assert cards(2027, False, 1, whole)[:2] == (2027, bc.DOUBTED)
    c = pd.DataFrame({"year": [np.nan], "is_est": [False], "conf": [2], "start_record": [2025.0]})
    assert bc.year_codes(c, np.array([True]), np.array([whole]))[0].tolist() == [2025]   # a sourced completion keeps its year
