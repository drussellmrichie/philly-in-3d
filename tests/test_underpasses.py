"""City streets under a railroad's embankment (pipeline/underpasses.py)."""
import numpy as np

from pipeline.underpasses import bank_at, floor_under

S = np.arange(0.0, 201.0, 2.0)


def test_the_floor_is_never_over_the_ground_nor_too_steep():
    h = 10 + 8 * (np.abs(S - 100) < 9)
    f = floor_under(S, h, 0.1)
    assert (f <= h).all() and np.abs(np.diff(f)).max() <= 0.2 + 1e-9


def test_a_bank_is_opened_and_only_there():
    h = 10 + 0.05 * S + 8 * (np.abs(S - 100) < 9)
    a, b, f = bank_at(S, h, 100.0)
    assert 88 <= S[a] <= 92 and 108 <= S[b] <= 116
    assert (h[a:b + 1] - f).max() > 6


def test_a_street_that_climbs_steadily_is_left_alone():
    assert bank_at(S, 10 + 0.1 * S, 100.0) is None
    assert bank_at(S, 30 - 0.09 * S, 20.0) is None
    assert bank_at(S, np.full(len(S), 5.0), 100.0) is None


def test_a_hill_is_no_bank():
    h = 10 + 20 * np.clip((S - 80) / 30, 0, 1)          # up, and on at the top past the reach
    assert bank_at(S, h, 90.0) is None


def test_a_side_street_climbs_from_the_opened_one():
    from pipeline.underpasses import side_floor
    s = np.arange(0, 60, 2.0)
    n, f = side_floor(s, np.full(len(s), 10.0), 6.0, 0.12)
    assert f[0] == 6 and f[-1] == 10 and 32 <= s[n - 1] <= 36
    assert side_floor(s, np.full(len(s), 6.0), 6.0, 0.12) is None            # level with it already
    assert side_floor(s[:5], np.full(5, 10.0), 6.0, 0.12) is None            # too short to come out
