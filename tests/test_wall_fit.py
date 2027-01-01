"""pipeline/wall_fit.py: a street no curb measures is drawn between its walls."""
import numpy as np
import shapely
from shapely.geometry import LineString, box

from pipeline import config, wall_fit

W = config.WALL_FIT


def fitted(left_wall, right_wall, width=8.0):
    line = LineString([(0, 0), (80, 0)])
    houses = np.array([box(0, left_wall, 80, left_wall + 10), box(0, -right_wall - 10, 80, -right_wall)], dtype=object)
    return wall_fit.room(wall_fit.walls(line, shapely.STRtree(houses), W["reach_m"]), width)


def test_a_street_with_room_keeps_its_width_and_place():
    assert fitted(8.0, 8.0) == (8.0, 0.0)


def test_a_street_off_the_middle_moves_over_and_keeps_its_width():
    w, shift = fitted(12.0, 3.0)
    assert w == 8.0 and abs(shift - (4 + W["clear_m"] - 3.0)) < 1e-6            # to the left, just clear of the right wall


def test_an_alley_is_narrowed_between_its_walls_but_not_away():
    w, shift = fitted(3.0, 3.0)
    assert abs(w - (6.0 - 2 * W["clear_m"])) < 1e-6 and abs(shift) < 1e-6
    assert fitted(1.0, 1.0)[0] == W["least_m"]


def test_a_street_under_a_building_is_left_as_it_is():
    line = LineString([(0, 0), (80, 0)])
    assert wall_fit.room(wall_fit.walls(line, shapely.STRtree(np.array([box(-5, -20, 90, 20)], dtype=object)), W["reach_m"]), 8.0) == (8.0, 0.0)
