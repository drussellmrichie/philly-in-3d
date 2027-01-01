"""Footbridges' heights by rule and from a measured deck (pipeline/footbridges.py heights)."""
import numpy as np
import shapely

from pipeline import config
from pipeline.footbridges import deck_under, heights, landmark_decks, nearest_height, on_deck, on_river_bridge


def _line(n=21, step=5.0):
    ss = np.arange(n) * step
    return ss, ss.copy(), np.zeros(n), ss


def test_a_footbridge_clears_the_ground_and_lands_at_its_abutments():
    xs, ys, _, ss = _line()
    h = np.zeros(len(ss))
    z, car, meas = heights(xs, ys, ss, (True, True), h, None)
    assert not meas
    assert z[0] == 0 and z[-1] == 0
    assert np.isclose(z[len(z) // 2], config.FOOTBRIDGE["clear_m"])
    assert (car == 0).all()


def test_a_stair_onto_a_bridge_climbs_from_the_ground_only_at_its_free_end():
    xs, ys, _, ss = _line(n=5)
    h = np.zeros(len(ss))
    z, _, _ = heights(xs, ys, ss, (True, False), h, None)
    assert z[0] == 0 and np.isclose(z[-1], config.FOOTBRIDGE["clear_m"])
    assert (np.diff(z) >= 0).all()


def test_a_measured_deck_wins_over_the_rule():
    xs, ys, _, ss = _line()
    h = np.zeros(len(ss))
    dk = np.full(len(ss), 3.0)
    z, _, meas = heights(xs, ys, ss, (True, True), h, dk)
    assert meas
    assert np.allclose(z, 3.0)


def test_a_walk_along_a_river_bridge_is_on_it():
    bridge = {"Ben": shapely.LineString([(0, 0), (1000, 0)])}
    beside, across = shapely.LineString([(0, 12), (900, 12)]), shapely.LineString([(500, -200), (500, 200)])
    assert on_river_bridge([beside, across], bridge) == ["Ben", ""]


def test_an_unmeasured_walk_takes_the_nearest_height_of_the_other():
    at = np.array([[0.0, 0.0], [100.0, 0.0]])
    assert nearest_height(np.array([[5.0, 24.0], [90.0, 24.0]]), at, np.array([10.0, 46.0])).tolist() == [10.0, 46.0]


def _deck():
    return {"id": "arches", "line": shapely.LineString([(0, 0), (100, 0), (200, 0)]), "z": np.array([10.0, 20.0, 22.0]), "width": 9.0}


def test_a_walk_along_a_landmark_bridges_deck_is_on_it():
    d = _deck()
    along, across = shapely.LineString([(5, 1), (195, 1)]), shapely.LineString([(100, -50), (100, 50)])
    beside = shapely.LineString([(0, 15), (200, 15)])   # another bridge next to it
    assert deck_under(along, [d]) is d
    assert deck_under(across, [d]) is None and deck_under(beside, [d]) is None


def test_a_walk_on_a_landmark_bridge_takes_the_decks_height():
    z = on_deck(np.array([[0.0, 1.0], [50.0, 1.0], [150.0, -1.0], [200.0, 0.0]]), _deck())
    assert np.allclose(z, [10.0, 15.0, 21.0, 22.0])


def test_the_manayunk_bridge_carries_its_walk():
    d = next(d for d in landmark_decks() if d["id"] == "manayunk-bridge")
    assert len(d["z"]) == len(d["line"].coords)
    assert 500 < d["line"].length < 650 and d["width"] > 8
    assert (np.abs(np.diff(d["z"]) / np.diff([d["line"].project(shapely.Point(c)) for c in d["line"].coords])) < 0.06).all()   # a railway's grade
