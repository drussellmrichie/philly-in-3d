"""pipeline/city_water.py: the City's docks, basins, and ponds that the drawn water leaves dry."""
import numpy as np
from shapely.geometry import box

from pipeline import city_water, config

FT = config.FT_TO_M


def m(*a):
    return box(*(v / FT for v in a))


def test_a_dock_is_found_and_a_sliver_and_a_puddle_are_not():
    river = m(0, 0, 500, 100)
    dock = m(100, 95, 140, 300)                    # opens on the river, and the City draws it a little into it
    shore = m(200, 90, 400, 103)                   # the two shorelines, 3 m apart
    puddle = m(600, 0, 610, 10)
    got = city_water.left_dry(np.array([dock, shore, puddle], dtype=object), np.array([river], dtype=object))
    assert len(got) == 1 and abs(got[0].area * FT * FT - 40 * 200) < 40


def test_two_reaches_of_one_pond_are_one_piece():
    got = city_water.left_dry(np.array([m(0, 0, 40, 40), m(40, 0, 80, 40)], dtype=object), np.array([m(900, 0, 950, 50)], dtype=object))
    assert len(got) == 1


def test_a_new_pond_round_an_old_one_is_one_water_with_it():
    old, far = m(20, 20, 80, 80), m(500, 0, 550, 50)
    ring = m(0, 0, 100, 100).difference(old)
    olds, news, shapes = city_water.joined(np.array([old, far], dtype=object), np.array([ring, m(900, 0, 950, 50)], dtype=object))
    assert [o.tolist() for o in olds] == [[0], []] and [n.tolist() for n in news] == [[0], [1]]
    assert len(shapes[0].interiors) == 0 and abs(shapes[0].area * FT * FT - 1e4) < 1
