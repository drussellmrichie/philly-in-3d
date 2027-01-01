"""Places of worship and stadiums drawn with plain walls (pipeline/plain_walls.py)."""
import re

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import LineString, Point, box

from pipeline import config, plain_walls
from pipeline.paths import RAW, SCENE


def test_the_flag_bit_is_free_in_the_wall_byte():
    # materials.pack: wall class in bits 0-3, the later wall surface in bits 4-5
    assert plain_walls.BIT & 0b111111 == 0 and plain_walls.BIT < 256


def test_the_descriptions_match_worship_and_stadiums_only():
    rx = re.compile(config.PLAIN_WALL_OPA)
    for d in ("HSE WORSHIP ALL 2 STY MAS", "HSE WORSHIP ALL 1 STY FRM", "AMUSE STAD ETC MASONRY"):
        assert rx.match(d), d
    for d in ("AMUSE HALL MASONRY", "SCHOOL 2 STY MASONRY", "ROW 2 STY MASONRY", "AMUSE PRIV CLUB MASONRY"):
        assert not rx.match(d), d
    names = re.compile(config.PLAIN_WALL_NOT_NAMES)
    assert names.search("SAINT JOSEPH'S PREPARATORY SCHOOL") and not names.search("SHARON BAPTIST CHURCH")


def test_the_stadiums_and_the_cathedral_are_plain_and_towers_beside_them_are_not():
    if not (SCENE / "buildings_joined.parquet").exists() or not (RAW / "opa_properties.csv").exists():
        pytest.skip("needs data/scene/buildings_joined.parquet and data/raw/opa_properties.csv")
    fids = plain_walls.plain_fids(verbose=False)
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["fid", "bin", "geometry"])
    fid_of = dict(zip(b["bin"].astype(str), b["fid"].astype(int)))
    for bin_ in ("1451152", "1537103", "1466955", "1408085"):   # the three stadiums and the Cathedral Basilica
        assert fid_of[bin_] in fids, bin_
    # the Archdiocese's offices and the 2021 tower beside the Cathedral share its records but keep their windows
    for bin_ in ("1419008", "1552053"):
        assert fid_of[bin_] not in fids, bin_
    assert 1000 < len(fids) < 3000


def test_a_round_building_of_no_recorded_use_is_a_tank():
    disc, square = Point(0, 0).buffer(20), box(0, 0, 30, 30)
    octagon = Point(0, 0).buffer(20, quad_segs=2)
    got = plain_walls.tanks([disc, square, octagon, disc, disc], ["unknown", "unknown", "unknown", "institutional", "industrial"])
    assert got.tolist() == [True, False, False, False, True]


def test_a_long_outline_with_round_ends_is_a_tank_on_its_side():
    ft = 1 / config.FT_TO_M
    tank = LineString([(0, 0), (17 * ft, 0)]).buffer(1.4 * ft)
    trailer = LineString([(0, 0), (17 * ft, 0)]).buffer(1.4 * ft, cap_style="flat").segmentize(1.0)      # as many corners, square ends
    wide = LineString([(0, 0), (40 * ft, 0)]).buffer(6 * ft)
    got = plain_walls.lying([tank, trailer, wide, tank, tank], ["unknown", "unknown", "unknown", "row", "unknown"],
                            [np.nan, np.nan, np.nan, np.nan, 9.0])
    assert abs(got[0] - 2.8) < 0.05 and np.isnan(got[1:]).all()          # as high as it is wide; a house and a tall one are not
    assert plain_walls.tanks([tank], ["unknown"], [np.nan]).tolist() == [True]
