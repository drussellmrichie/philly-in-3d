"""ground_near.png's years (pipeline/land.py fold_years)."""
import numpy as np

from pipeline import config, land


def test_only_years_whole_before_the_scene_opens_are_folded():
    y = np.array([1700, 1950, 2023, 2024, 2026, 2030, np.inf])
    got = land.fold_years(y)
    assert (got[:3] == config.GROUND_NEAR_OLD_YEAR).all() and (got[3:] == y[3:]).all()
    assert land._year_byte(got)[-1] == 255        # never stays never
    code = land._year_byte(np.array([2023.999]))[0]       # a folded year's own code was whole by 2026
    assert land.YEAR0 + code / 254 * land.YEAR_SPAN + 1.5 <= 2026


def test_an_indexed_picture_holds_the_same_pixels():
    a = np.random.default_rng(0).integers(0, 4, (30, 40, 3)).astype("uint8") * 80
    assert (np.asarray(land.indexed(a).convert("RGB")) == a).all()
