"""Open piers are drawn as decks (pipeline/pier_decks.py)."""
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from pipeline import config, pier_decks


def test_only_roofless_surveyed_pier_outlines_are_decks():
    bins = pd.Series(["3998012", "3998013", "3998014", "1491801"])
    got = pier_decks.is_deck(bins, pd.Series([0.05, 0.6, 0.0, 0.0]), pd.Series([0.8, 1.0, 0.2, 1.0]))
    assert got.tolist() == [True, False, False, False]   # a shed, a gap in the survey, a building named for a pier


def test_a_deck_is_capped_and_a_lower_one_is_left(monkeypatch):
    monkeypatch.setattr(pier_decks, "decks", lambda: {"3998012", "3998099"})
    h = pier_decks.deck_heights(pd.Series(["3998012", "3998099", "77"]), np.array([77.7, 3.0, 50.0]), verbose=False)
    assert h.tolist() == [config.PIER_DECK_M, 3.0, 50.0]


def test_a_low_pier_with_no_roof_point_takes_a_decks_walls():
    bins = pd.Series(["3998047", "3998001", "3998102", "3998099", "1234567"])
    got = pier_decks.bare(bins, pd.Series([0.0, 0.0, 0.0, 0.19, 0.0]), pd.Series([3.35, 9.1, np.nan, 3.0, 3.0]))
    assert got.tolist() == [True, False, True, False, False]


def test_a_piers_low_pieces_take_a_decks_walls():
    rows = gpd.GeoDataFrame({"bin": ["3998099", "3998099", "3998099", "3998041", "123"], "fid": [1, 1, 1, 2, 3],
                             "height_m": [3.7, 9.0, 12.0, 24.0, 12.0]},
                            geometry=[box(0, 0, 50, 50), box(50, 0, 60, 10), box(60, 0, 90, 30), box(200, 0, 300, 90), box(60, 0, 90, 30)])
    # its deck, a crane on it, a building with an outline of its own, a pier drawn as one block, and that building
    assert pier_decks.deck_parts(rows).tolist() == [True, False, False, False, False]


def test_only_buildings_stand_above_a_piers_deck():
    r = gpd.GeoDataFrame({"bin": ["3998085"] * 5 + ["77"], "fid": [1] * 5 + [2], "part_n": [0, 1, 2, 3, 4, 0], "height_m": [3.7, 14.5, 9.0, 8.0, 5.0, 20.0], "area_m2": 0.0},
                          geometry=[box(0, 0, 400, 100).difference(box(100, 0, 200, 100)).difference(box(250, 0, 300, 50)), box(100, 0, 130, 100), box(130, 0, 200, 100), box(250, 0, 300, 50), box(400, 0, 450, 100),
                                    box(900, 0, 950, 50)], crs=config.CRS_WORK)
    # a deck, a stack of containers, a shed with an outline of its own, a new shed seen on the photo, a low stack, and a building elsewhere
    got = pier_decks.lowered(r, others=np.array([box(128, 0, 200, 100)], dtype=object), new={"3998085": [(260, 10)]})
    up = got[(got.bin == "3998085") & (got.height_m > config.PIER_DECK_M)]
    assert sorted(up.height_m) == [8.0, 9.0]
    deck = got[(got.bin == "3998085") & (got.height_m == config.PIER_DECK_M)]
    assert abs(deck.area.sum() - (450 * 100 - 70 * 100 - 50 * 50)) < 60      # nothing of the pier is lost
    assert got[got.bin == "77"].height_m.tolist() == [20.0]
