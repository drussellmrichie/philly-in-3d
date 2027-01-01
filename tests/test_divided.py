"""Divided roads: each carriageway at its own width (pipeline/divided.py)."""
import numpy as np
from shapely.geometry import LineString

from pipeline.divided import curb_sides, median_walk, own_widths, twins


def _road(y, name="PKWY", x0=0.0, x1=200.0):
    return LineString([(x0, y), (x1, y)])


def test_twins_finds_the_parallel_carriageway_of_the_same_name_on_each_side():
    g = [_road(0.0), _road(12.0), _road(-30.0), _road(12.0, "OTHER"), LineString([(100, -100), (100, 100)])]
    tw = twins(g, ["PKWY", "PKWY", "PKWY", "OTHER", "PKWY"])
    t0 = tw[tw.i == 0].set_index("side")
    assert t0.loc[1, "j"] == 1 and abs(t0.loc[1, "sep_m"] - 12.0) < 1e-6
    assert t0.loc[-1, "j"] == 2 and abs(t0.loc[-1, "sep_m"] - 30.0) < 1e-6
    assert 3 not in set(tw.j) and 4 not in set(tw.i) and 4 not in set(tw.j)   # other name; a cross street


def test_a_width_measured_across_the_twin_loses_the_separation():
    # the Parkway's inner pair: 12.4 m apart, each measured 24.4 m from its outer curb to the far one
    g = [_road(0.0), _road(12.4), _road(33.0)]
    tw = twins(g, ["PKWY"] * 3)
    w, n = own_widths(np.array([24.4, 24.4, 7.9]), np.array([True, True, True]), tw)
    assert np.allclose(w, [12.0, 12.0, 7.9])
    assert n["spanned"] == 2 and n["left"] == 0
    # together they cover the measured span, outer curb to outer curb, and leave the median to the outer road
    assert abs((w[0] / 2 + 12.4 + w[1] / 2) - 24.4) < 1e-6
    assert 12.4 + w[1] / 2 < 33.0 - w[2] / 2


def test_strips_that_do_not_overlap_are_left_alone():
    # Washington Avenue's side roadway beyond an island: the main road is measured wide, but the two do not meet
    g = [_road(0.0), _road(18.7)]
    w, n = own_widths(np.array([20.1, 9.7]), np.array([True, True]), twins(g, ["WASH"] * 2))
    assert np.allclose(w, [20.1, 9.7]) and n["overlapping"] == 0


def test_a_width_by_class_is_cut_to_meet_its_twin_and_expressways_keep_theirs():
    g = [_road(0.0), _road(10.6), _road(-8.0)]
    w, n = own_widths(np.array([16.0, 10.6, 12.0]), np.array([False, True, False]), twins(g, ["KELLY"] * 3),
                      fixed=np.array([False, False, True]))
    assert abs(w[1] - 10.6) < 1e-6 and abs(w[2] - 12.0) < 1e-6
    assert (w[0] + w[1]) / 2 <= 10.6 + 1e-6 and (w[0] + w[2]) / 2 <= 8.0 + 1e-6


def test_the_sidewalk_band_leaves_a_grass_median_mostly_ground():
    g = [_road(0.0), _road(20.0)]
    tw = twins(g, ["BLVD"] * 2)
    walk = median_walk(np.array([4.0, 4.0]), np.array([10.0, 6.0]), tw)
    assert np.allclose(walk, [0.25 * 12.0, 0.25 * 12.0])
    # a painted median (gap under 2 m) keeps the band
    assert np.allclose(median_walk(np.array([4.0, 4.0]), np.array([19.0, 19.0]), tw), [4.0, 4.0])


def test_curb_sides_take_the_twin_off_the_side_facing_it():
    g = [_road(0.0), _road(8.3)]
    tw = twins(g, ["BROAD"] * 2)
    # South Broad: each centreline 4.15 m off the middle of a 21.5 m street; the probe ran to the far curb
    left, right, ml, mr = curb_sides(np.array([14.9, 6.6]), np.array([6.6, 14.9]), tw)
    assert np.allclose(left, [6.6, 6.6]) and np.allclose(right, [6.6, 6.6])
    assert list(ml) == [True, False] and list(mr) == [False, True]


def test_centre_shift_moves_a_path_sideways_keeping_its_vertices():
    import numpy as np
    from pipeline.network import shift_paths
    pos = np.array([0, 0, 10, 0, 10, 10], dtype="float32")         # an L: east, then north
    out = shift_paths(pos, np.array([0, 3], dtype="uint32"), np.array([2.0])).reshape(-1, 2)
    assert out.shape == (3, 2)
    assert np.allclose(out[0], [0, 2]) and np.allclose(out[2], [8, 10])
    assert np.allclose(out[1], [8, 2], atol=1e-4)                     # the mitred corner, 2 m in from both pieces
