import numpy as np
import pandas as pd

from pipeline.topo import _otsu, first_seen


def test_otsu_splits_two_clusters():
    rng = np.random.default_rng(0)
    x = np.concatenate([rng.normal(10, 3, 500), rng.normal(60, 5, 500)])
    t, d = _otsu(x)
    assert 15 < t < 45            # anywhere in the empty gap between the clusters is a valid split
    assert (x[:500] <= t).mean() > 0.95 and (x[500:] > t).mean() > 0.95
    assert d > 4


def test_otsu_unimodal_stays_below_the_sheet_bar():
    from pipeline import config
    x = np.random.default_rng(1).normal(30, 5, 1000)
    _, d = _otsu(x)
    assert d < config.TOPO_MIN_ASHMAN_D


def _rows(block, seq):
    return [{"block_id": block, "scale": 24000, "ground_year": y, "built": b} for y, b in seq]


def test_first_seen_needs_two_consecutive_and_reports_clearance():
    m = pd.DataFrame(
        _rows(1, [(1946, False), (1965, True), (1973, True), (1990, True)])        # built from 1965
        + _rows(2, [(1946, True), (1965, False), (1973, True), (1990, True)])      # one-sheet blip, built from 1973
        + _rows(3, [(1946, True), (1965, True), (1973, False), (1990, False)])     # cleared after 1965
        + _rows(4, [(1946, False), (1965, False), (1990, True)])                   # last sheet only
    )
    fs = first_seen(m, 24000).set_index("block_id")
    assert fs.loc[1, "first_seen"] == 1965 and fs.loc[1, "unbuilt_at"] == 1946
    assert fs.loc[2, "first_seen"] == 1973 and fs.loc[2, "unbuilt_at"] == 1965
    assert fs.loc[3, "first_seen"] == 1946 and fs.loc[3, "cleared_after"] == 1965
    assert fs.loc[4, "first_seen"] == 1990
