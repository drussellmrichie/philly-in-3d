"""The checks on raised and sunken lines (pipeline/deck_checks.py) and the rule for track the rail source lacks
(pipeline/rail_gaps.py), on small hand-made cases."""
import numpy as np
import pytest
import shapely

from pipeline import config
from pipeline import deck_checks as dc
from pipeline import rail_gaps

from test_road_checks import box, line, n, square, world


@pytest.fixture(autouse=True)
def no_landmarks(monkeypatch):
    monkeypatch.setattr(dc, "landmark_ends", lambda: [])


def test_a_hidden_line_needs_something_over_it():
    road = [(0, 0), (100, 0)]
    assert n(dc.check_open_trench(world([line(road, z=3, g=3.2, tunnel=True)]))) == 1       # nothing over it
    assert n(dc.check_open_trench(world([line(road, z=-7, g=3, tunnel=True)]))) == 0        # ground
    over = [line([(x, -50), (x, 50)], z=9, g=3) for x in range(0, 101, 10)]
    assert n(dc.check_open_trench(world([line(road, z=3, g=3.2, tunnel=True), *over]))) == 0    # streets' decks
    house = (np.array([square(50, 0, 60)]), np.zeros(1), np.zeros(1))
    assert n(dc.check_open_trench(world([line(road, z=3, g=3.2, tunnel=True)], buildings=house))) == 0


def test_a_long_deck_needs_supports():
    rail = [line([(0, 0), (200, 0)], z=8, g=0)]
    decks = [box("rail", 0, x, 0, 20, 10, 14, 16) for x in range(10, 200, 20)]
    posts = [box("rail", 1, x, 0, 1, 1, 0, 14) for x in range(0, 201, 20)]
    assert n(dc.check_bare_deck(world((), rail, boxes=decks))) == 1
    assert n(dc.check_bare_deck(world((), rail, boxes=decks + posts))) == 0


def test_a_raised_line_needs_a_deck():
    rail = [line([(0, 0), (200, 0)], z=8, g=0)]
    decks = [box("rail", 0, x, 0, 20, 10, 14, 16) for x in range(10, 200, 20)]
    assert n(dc.check_no_deck(world((), rail, boxes=decks))) == 0
    assert n(dc.check_no_deck(world((), rail, boxes=decks[:-2]))) == 1


def test_an_end_in_the_air():
    up = line([(0, 0), (100, 0)], z=[0, 8], g=0)
    assert n(dc.check_loose_end(world([up]))) == 1
    assert n(dc.check_loose_end(world([up, line([(100, 0), (200, 0)], z=[8, 0], g=0)]))) == 0
    assert n(dc.check_loose_end(world([up, line([(100, 0), (200, 0)], z=0, g=0)]))) == 1       # nothing at its height


def test_a_landmark_deck_that_stops_over_the_slope(monkeypatch):
    monkeypatch.setattr(dc, "landmark_ends", lambda: [("bridge", 0.0, 0.0, 34.0)])
    roads = [line([(500, 0), (600, 0)])]
    assert n(dc.check_loose_end(world(roads, ground=lambda x, y: 28.0))) == 1
    assert n(dc.check_loose_end(world(roads, ground=lambda x, y: 33.5))) == 0


def test_an_end_under_the_deck_it_meets():
    deck = line([(0, 0), (50, 0)], z=9, g=2)
    assert n(dc.check_end_step(world([deck, line([(50, 0), (50, 60)], z=2, g=2)]))) == 1        # at a right angle
    assert n(dc.check_end_step(world([deck, line([(50, 0), (50, 60)], z=[9, 2], g=2)]))) == 0


def test_a_smooth_line_drawn_with_a_step():
    a = line([(0, 0), (100, 0)], z=10, g=2)
    w = world([a])
    w.roads.h[:] = 20.0
    assert n(dc.check_drawn_step(w)) == 0
    w.roads.h[len(w.roads.h) // 2:] = 14.0
    assert n(dc.check_drawn_step(w)) == 1


def test_track_the_scene_lacks_is_found_and_carried_to_its_own():
    c = config.RAIL_GAP
    have = np.array([shapely.LineString([(0, 0), (1000, 0)])], object)
    beside = shapely.LineString([(0, 4), (1000, 4)])                       # the second track of a line it has
    assert rail_gaps.gaps(np.array([beside], object), have) == []
    away = shapely.LineString([(900, 4), (1100, 100), (3000, 100)])        # a branch
    (i, got), = rail_gaps.gaps(np.array([away], object), have)
    assert i == 0 and got.length > 1900
    d = shapely.distance(got, have[0])
    assert d == pytest.approx(c["join_m"], abs=0.5)                        # it starts where the scene's track is near
    # a line that only runs near a long way off its missing stretch is not drawn twice
    near = shapely.LineString([(-3000, 200), (-2000, 25), (1000, 25)])
    (_, got), = rail_gaps.gaps(np.array([near], object), have)
    assert got.bounds[2] < 500
