"""Mixed-use buildings drawn with a shop below (pipeline/shop_below.py)."""
import re

import pytest

from pipeline import config, plain_walls, shop_below
from pipeline.paths import RAW, SCENE


def test_the_flag_bit_is_free_in_the_wall_byte():
    # materials.pack: wall class bits 0-3, later surface bits 4-5; plain walls bit 6
    assert shop_below.BIT == 128 and shop_below.BIT & (plain_walls.BIT | 0b111111) == 0


def test_the_descriptions_match_shops_below_and_not_other_rows():
    rx = re.compile(config.SHOP_BELOW_OPA)
    for d in ("ROW W/OFF STR 2 STY MASON", "STR/OFF+APT 3 STY MASONRY", "ROW B/OFF-STR 2 STY MASON",
              "S/D OFF/STR 2 STY MASONRY", "DET OFF/STORE 2 STY MASON"):
        assert rx.search(d), d
    for d in ("ROW 2 STY MASONRY", "APTS 5-50 UNITS MASONRY", "OFF BLD N/COM W/PKG MASON", "ROW CONV/APT 2 STY MASON"):
        assert not rx.search(d), d
    assert re.search(config.SHOP_BELOW_CATEGORY, "MIXED USE")


def test_only_homes_and_flats_are_flagged_and_a_shop_in_a_block_does_not_flag_it():
    assert "commercial" not in config.SHOP_BELOW_KINDS and "tower" not in config.SHOP_BELOW_KINDS
    if not (SCENE / "buildings_joined.parquet").exists() or not (RAW / "opa_properties.csv").exists():
        pytest.skip("needs data/scene/buildings_joined.parquet and data/raw/opa_properties.csv")
    t = shop_below.table()
    flagged = t[t["flag"]]
    assert set(flagged["kind"]) <= set(config.SHOP_BELOW_KINDS)
    assert (flagged["share"] >= config.SHOP_BELOW_MIN_SHARE).all() and (~(flagged["height_m"] >= config.SHOP_BELOW_MAX_M)).all()
    assert 10_000 < len(flagged) < 20_000
