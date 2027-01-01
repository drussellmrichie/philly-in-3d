import numpy as np
import pandas as pd

from pipeline import config
from pipeline.export import clean_years, stand_today
from pipeline.fill import fill_start, fill_window


def _b(rows):
    return pd.DataFrame(rows, columns=["bin", "year", "is_est", "kind", "first_built"])


def test_placeholder_rowhouse_in_old_block_becomes_original():
    b = clean_years(_b([
        ("a", 1920, True, "row", 1850),          # estimate long after the epoch: original
        ("b", 1925, False, "row", 1850),         # recorded multiple of five in placeholder range: original
        ("c", 1923, False, "row", 1850),         # recorded, not a multiple of five: real year
        ("d", 1920, True, "apartment", 1850),    # other kinds keep their year
        ("e", 1920, True, "row", 1930),          # block too young for reconstruction: unchanged
        ("f", 1870, True, "row", 1850),          # within 30 years of the epoch: ordinary estimate
    ]))
    s = dict(zip(b["bin"], b["start"]))
    orig = dict(zip(b["bin"], b["original"]))
    assert orig["a"] and orig["b"]
    assert not orig["c"] and not orig["d"] and not orig["e"] and not orig["f"]
    for k in ("a", "b"):
        assert 1850 <= s[k] <= 1850 + config.START_JITTER_YEARS
    assert s["c"] == 1923
    assert s["d"] > 1900


def test_inferred_start_respects_period_height():
    b = _b([
        ("low", 1920, True, "row", 1700),        # original, 12 m: stays at the epoch
        ("loft", 1920, True, "row", 1700),       # original, 18 m: too tall before 1830
        ("tall", None, False, "unknown", 1700),  # no year, 30 m: too tall before 1870
        ("rec", 1760, False, "row", 1700),       # recorded year, 18 m: left alone
    ])
    b["height_m"] = [12.0, 18.0, 30.0, 18.0]
    b = clean_years(b)
    s = dict(zip(b["bin"], b["start"]))
    j = config.START_JITTER_YEARS
    assert config.FOUNDING_YEAR <= s["low"] <= 1700 + j
    assert 1830 <= s["loft"] <= 1830 + j
    assert 1870 <= s["tall"] <= 1870 + j
    assert s["rec"] == 1760
    assert not dict(zip(b["bin"], b["original"]))["loft"]


def test_inferred_start_respects_period_footprint_and_later_heights():
    b = _b([
        ("house", None, False, "unknown", 1800),   # 200 m2: stays in its block's window
        ("school", None, False, "unknown", 1800),  # 3,000 m2: too large before 1870
        ("plant", None, False, "unknown", 1800),   # 20,000 m2: too large before 1900
        ("block", None, False, "unknown", 1875),   # 45 m: too tall before 1897
        ("big_rec", 1885, False, "industrial", 1850),  # recorded year, 10,000 m2: left alone
    ])
    b["height_m"] = [9.0, 12.0, 12.0, 45.0, 14.0]
    b["area_sqft"] = [200 / 0.09290304, 3000 / 0.09290304, 20000 / 0.09290304, 800 / 0.09290304, 10000 / 0.09290304]
    b = clean_years(b)
    s = dict(zip(b["bin"], b["start"]))
    j = config.START_JITTER_YEARS
    assert 1800 <= s["house"] <= 1800 + config.UNKNOWN_YEAR_JITTER
    assert 1870 <= s["school"] <= 1870 + j
    assert 1900 <= s["plant"] <= 1900 + j
    assert 1897 <= s["block"] <= 1897 + j
    assert s["big_rec"] == 1885


def test_recorded_year_far_too_tall_for_its_period_is_not_believed():
    b = _b([
        ("church", 1763, False, "commercial", 1750),   # 16 m in 1763: a real church; kept
        ("federal", 1750, False, "commercial", 1750),  # 50 m "in 1750": moved to where 50 m is plausible
        ("loft", 1857, False, "apartment", 1700),      # 49 m "in 1857"
    ])
    b["height_m"] = [16.0, 50.0, 49.0]
    b = clean_years(b)
    s = dict(zip(b["bin"], b["start"])); c = dict(zip(b["bin"], b["conf"]))
    assert s["church"] == 1763 and c["church"] == 2
    assert s["federal"] >= 1897 and c["federal"] == 0
    assert s["loft"] >= 1897 and c["loft"] == 0



def test_fill_window_starts_at_founding_only_for_the_earliest_epoch():
    lo, hi = fill_window([1700, 1750, 1910], 20)
    assert list(lo) == [config.FOUNDING_YEAR, 1750, 1910]
    assert list(hi) == [1720, 1770, 1930]
    assert list(fill_start([1700, 1850])) == [config.FOUNDING_YEAR, 1850]


def test_undated_building_appears_after_its_block_epoch():
    b = clean_years(_b([("u", None, False, "unknown", 1800)]))
    assert 1800 <= b["start"].iloc[0] <= 1800 + config.UNKNOWN_YEAR_JITTER


def test_first_seen_in_the_outlines_moves_inferred_starts_later(monkeypatch):
    from pipeline import export
    b = _b([
        ("new", 1920, True, "commercial", 1900),     # estimate, first in the 2004 layer: moves into 1996-2004
        ("rec", 1923, False, "commercial", 1900),    # recorded year: left alone
        ("small", 1920, True, "unknown", 1900),      # 20 m2: not dated by the outlines
        ("old", 1920, True, "commercial", 1900),     # in every layer: unchanged
    ])
    b["fid"] = [1, 2, 3, 4]
    b["area_sqft"] = [500 / 0.09290304, 500 / 0.09290304, 20 / 0.09290304, 500 / 0.09290304]
    nan = float("nan")
    monkeypatch.setattr(export, "_first_seen", lambda d: (np.array([1996.23, 1996.23, 1996.23, nan]), np.array([2004.27, 2004.27, 2004.27, 1996.23])))
    s = dict(zip(b["bin"], clean_years(b)["start"]))
    assert 1996.23 <= s["new"] <= 2004.27
    assert s["rec"] == 1923
    assert s["small"] < 1996
    assert s["old"] < 1996


def _photo(rows):
    return pd.DataFrame(rows, columns=["bin", "first_seen"])


def test_photo_interval_redraws_inferred_starts_inside_it(monkeypatch):
    from pipeline import photodates
    b = _b([
        ("school", None, False, "unknown", 1850),     # first seen 1959-1975: moves into the interval
        ("garage", None, False, "unknown", 1850),     # 1975-1996
        ("new", None, False, "unknown", 1850),        # a different building after 1996
        ("old", None, False, "unknown", 1850),        # before 1928: start already earlier, unchanged
        ("unread", None, False, "unknown", 1850),     # cannot tell: unchanged
        ("rec", 1880, False, "commercial", 1850),     # recorded year: left alone
        ("none", None, False, "unknown", 1850),       # no entry: unchanged
    ])
    calls = _photo([("school", "1959-1975"), ("garage", "1975-1996"), ("new", "after 1996"), ("old", "before 1928"),
                    ("unread", "cannot tell"), ("rec", "1928-1959")])
    monkeypatch.setattr(photodates, "load", lambda: calls)
    with_rule = clean_years(b)
    without = clean_years(b, photo_dates=False)
    s = dict(zip(with_rule["bin"], with_rule["start"])); s0 = dict(zip(without["bin"], without["start"]))
    c = dict(zip(with_rule["bin"], with_rule["conf"]))
    assert 1959 <= s["school"] <= 1975 and c["school"] == 0
    assert 1975 <= s["garage"] <= 1996
    assert 1996 <= s["new"] <= 2025
    for k in ("old", "unread", "none"):
        assert s[k] == s0[k]
    assert s["rec"] == 1880 and c["rec"] == 2
    assert not dict(zip(with_rule["bin"], with_rule["original"]))["school"]


def test_photo_interval_keeps_a_start_already_inside_it_and_caps_before_1928():
    from pipeline import photodates
    bins = pd.Series(["in", "late"])
    start = np.array([1965.0, 1950.0]); conf = np.array([0, 1], dtype="uint8"); u = np.array([0.5, 0.5])
    moved = photodates.apply(bins, start, conf, u, _photo([("in", "1959-1975"), ("late", "before 1928")]))
    assert start[0] == 1965.0 and not moved[0]
    assert start[1] <= 1928 and moved[1] and conf[1] == 0


def test_photo_dates_file_is_valid():
    from pipeline import photodates
    d = photodates.load()
    if not len(d):
        return
    assert set(d["first_seen"]) <= set(config.PHOTO_INTERVALS)
    assert not d["bin"].duplicated().any()
    for col in ("photos", "confidence"):
        assert d[col].notna().all(), col


def test_todays_buildings_stand_whole_in_the_outlines_year():
    b = clean_years(_b([
        ("new", 2025, False, "apartment", 1850), ("now", 2026, False, "apartment", 1850),
        ("ahead", 2027, False, "apartment", 1850), ("est", 2024, True, "apartment", 1850), ("old", 1990, False, "apartment", 1850)]))
    b = b.set_index("bin")
    assert (b["start"] <= config.OUTLINES_YEAR - config.SCENE_FADE_YEARS).all()   # past the fade-in, so at full height
    assert b.at["old", "start"] == 1990
    assert b.at["new", "conf"] == b.at["now", "conf"] == 2 and b.at["ahead", "conf"] == 1   # a year not come yet is doubted
    assert b.at["new", "start_record"] == 2025


def test_a_building_shown_rising_keeps_its_years():
    start, conf = stand_today(np.array([2026.0, 2026.0]), np.array([2, 2], dtype="uint8"), np.array([np.nan, np.nan]),
                              np.array([True, True]), np.array([True, False]))
    assert start.tolist() == [2026.0, config.OUTLINES_YEAR - config.SCENE_FADE_YEARS] and conf.tolist() == [2, 2]


def test_a_stair_core_on_a_building_site_is_not_a_building():
    import geopandas as gpd
    from shapely.geometry import box
    from pipeline.export import stair_cores
    side = 6.5 / config.FT_TO_M
    b = gpd.GeoDataFrame({"bin": list("abcd"), "year": [2026.0, 2026.0, 2026.0, 1950.0], "height_m": [23.1] * 4,
                          "height_src": ["stories", "lidar", "stories", "stories"]},
                         geometry=[box(0, 0, side, side)] * 2 + [box(0, 0, side, 3 * side), box(0, 0, side, side)])
    assert stair_cores(b).tolist() == [True, False, False, False]
