"""Expressway and ramp widths from OSM lane counts (pipeline/network.py highway_lanes)."""
import numpy as np
import pandas as pd

from pipeline import config
from pipeline.network import lanes_width, twin_overlap_cut

L = config.STREET_LANES


def test_lanes_width_is_lanes_and_two_shoulders():
    w = lanes_width(np.array([3.0, 1.0, np.nan]), np.array([1, 6, 1]))
    assert np.isclose(w[0], 3 * L["lane_m"] + 2 * L["shoulder_m"][1])
    assert np.isclose(w[1], L["lane_m"] + 2 * L["shoulder_m"][6])
    assert np.isnan(w[2])


def test_twins_give_up_shoulder_to_meet_never_lanes():
    width = np.array([16.0, 16.0, 16.0, 16.0])
    floor = np.array([14.0, 14.0, 14.0, 14.0])
    # 0 and 1 are 15 m apart: each overlaps by 1 m and gives it up; 2 and 3 are 10 m apart: each stops at its lanes
    tw = pd.DataFrame({"i": [0, 1, 2, 3], "j": [1, 0, 3, 2], "side": [1, -1, 1, -1], "sep_m": [15.0, 15.0, 10.0, 10.0]})
    out = twin_overlap_cut(width, floor, tw)
    assert np.allclose(out, [15.0, 15.0, 14.0, 14.0])


def test_untagged_carriageways_keep_their_width():
    width = np.array([12.0, 12.0])
    out = twin_overlap_cut(width, np.array([np.nan, np.nan]), pd.DataFrame({"i": [0], "j": [1], "side": [1], "sep_m": [8.0]}))
    assert np.allclose(out, width)
