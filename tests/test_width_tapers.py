"""The runs where a road goes on at another width (pipeline/width_tapers.py)."""
import numpy as np
import shapely

from pipeline import width_tapers as wt

LIVE = np.array([True] * 4)


def layer(*lines):
    return np.concatenate([np.array(p, float) for p in lines]), np.r_[0, np.cumsum([len(p) for p in lines])]


def test_a_change_of_width_along_a_road_gets_a_run_on_the_narrow_side():
    pos, st = layer([[0, 0], [100, 0]], [[100, 0], [200, 0]])
    rows = wt.tapers(pos, st, np.array([20.0, 10.0]), np.array([4.0, 2.0]), np.array([2, 3]), LIVE[:2], np.array([], dtype=object))
    assert rows == [[1, 0, 25.0, 10.0, 10.0, 4.0]]         # 5 m a side, five times as long


def test_a_cross_street_hides_the_step():
    pos, st = layer([[0, 0], [100, 0]], [[100, 0], [200, 0]], [[100, 0], [100, 80]])
    assert wt.joints(pos, st, np.array([20.0, 10.0, 8.0]), np.array([2, 3, 5]), LIVE[:3]) == []


def test_a_fork_whose_branches_fill_the_trunk_has_none():
    pos, st = layer([[0, 0], [100, 0]], [[100, 0], [200, 20]], [[100, 0], [200, -20]])
    cls = np.array([2, 2, 2])
    assert wt.joints(pos, st, np.array([20.0, 10.0, 10.0]), cls, LIVE[:3]) == []
    assert len(wt.joints(pos, st, np.array([26.0, 10.0, 10.0]), cls, LIVE[:3])) == 2


def test_the_run_leans_to_the_wide_roads_side():
    pos, st = layer([[0, 1], [100, 1]], [[100, 0], [200, 0]])       # the wide road's line lies 1 m to the left
    (_, _, _, left, right, _), = wt.tapers(pos, st, np.array([20.0, 10.0]), np.array([4.0, 2.0]), np.array([2, 3]), LIVE[:2],
                                           np.array([], dtype=object))
    assert (left, right) == (11.0, 9.0)


def test_a_building_shortens_the_run():
    pos, st = layer([[0, 0], [100, 0]], [[100, 0], [200, 0]])
    house = np.array([shapely.box(112, 6, 125, 12)])
    rows = wt.tapers(pos, st, np.array([20.0, 10.0]), np.array([4.0, 2.0]), np.array([2, 3]), LIVE[:2], house)
    assert 3 <= rows[0][2] < 25
