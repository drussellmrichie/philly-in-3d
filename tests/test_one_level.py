import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import box

from pipeline import config, one_level, roof_levels

FT = config.FT_TO_M


def _parts(rows):
    return gpd.GeoDataFrame([dict(fid=f, part_n=n, height_m=h, area_m2=g.area * FT ** 2, geometry=g) for f, n, h, g in rows], geometry="geometry", crs=config.CRS_WORK)


def test_the_pieces_of_a_level_are_joined_round_what_stands_in_it():
    deck = [box(0, 0, 40, 100), box(60, 0, 100, 100), box(40, 0, 60, 40), box(40, 60, 60, 100)]     # cut round a stack at (40..60, 40..60)
    out = one_level.whole_levels(_parts([(1, n, 4.0, g) for n, g in enumerate(deck)] + [(1, 4, 9.0, box(40, 40, 60, 60))]), set())
    assert len(out) == 2 and out.joined.tolist() == [4, 1]
    assert out.geometry[0].equals(box(0, 0, 100, 100))      # the taller stack stands in the level


@pytest.mark.parametrize("inner", [None, 2.5])
def test_a_court_or_a_lower_roof_stays_open(inner):
    deck = [box(0, 0, 40, 100), box(60, 0, 100, 100), box(40, 0, 60, 40), box(40, 60, 60, 100)]
    rows = [(1, n, 4.0, g) for n, g in enumerate(deck)] + ([(1, 4, inner, box(40, 40, 60, 60))] if inner else [])
    out = one_level.whole_levels(_parts(rows), set())
    assert len(out.geometry[0].interiors) == 1


def test_other_buildings_heights_and_corners_are_not_joined():
    rows = [(1, 0, 4.0, box(0, 0, 50, 50)), (2, 0, 4.0, box(50, 0, 100, 50)), (1, 1, 5.0, box(0, 50, 50, 100)), (1, 2, 4.0, box(50, 50, 100, 100))]
    assert len(one_level.whole_levels(_parts(rows), set())) == 4
    same = [(1, 0, 4.0, box(0, 0, 50, 50)), (1, 1, 4.0, box(50, 0, 100, 50))]
    assert len(one_level.whole_levels(_parts(same), {1})) == 2


def _ring(x0, y0, x1, y1):
    return [(x0, y0), (x0, y1), (x1, y1), (x1, y0), (x0, y0)]


def test_a_level_stands_on_its_middle_ground_and_carries_what_stands_in_it():
    r = [_ring(0, 0, 100, 40), _ring(80, 10, 90, 20), _ring(200, 0, 210, 10)]
    pos, st = np.array(sum(r, []), float).ravel(), np.array([0, 5, 10, 15])
    ground = lambda x, y, year: np.asarray(x) * 0.05      # 5 m up along the level     # noqa: E731
    h = np.array([10.0, 14.0, 6.0])
    add = one_level.level_tops(pos, st, h, np.array([1, 1, 2]), np.array([True, False, False]), np.full(3, 2000.0), ground, 2.0)
    top = h + add + 2 * np.array([0, 4.0, 10.0])
    assert top[0] == pytest.approx(2 * 2.5 + 10, abs=0.3)
    assert top[1] - top[0] == pytest.approx(4, abs=0.1)
    assert add[2] == 0


def test_a_level_rises_clear_of_a_hill_under_it():
    pos, st = np.array(_ring(0, 0, 100, 40), float).ravel(), np.array([0, 5])
    hill = lambda x, y, year: np.where(np.asarray(x) > 70, 6.0, 0.0)      # over 30 % of the roof     # noqa: E731
    add = one_level.level_tops(pos, st, np.array([5.0]), np.array([1]), np.array([True]), np.full(1, 2000.0), hill, 2.0)
    assert 5.0 + add[0] >= 12.0


def test_a_piers_deck_lies_on_its_ground_and_its_shed_stands_on_the_deck():
    r = [_ring(0, 0, 100, 40), _ring(40, 10, 60, 30)]
    pos, st = np.array(sum(r, []), float).ravel(), np.array([0, 5, 10])
    wharf = lambda x, y, year: np.where(np.asarray(x) < 5, -2.0, 3.0)      # the water at one end     # noqa: E731
    h = np.array([config.PIER_DECK_M, 9.0])
    add = one_level.level_tops(pos, st, h, np.array([1, 1]), np.array([True, False]), np.full(2, 2000.0), wharf, 2.0, np.array([True, False]))
    deck, shed = h + add + 2 * np.array([-2.0, 3.0])
    assert deck == pytest.approx(6 + config.ONE_LEVEL["deck_m"], abs=0.06)
    assert shed == pytest.approx(6 + 9, abs=0.1)      # its height is over the ground, which is the deck


def test_a_piece_inside_another_building_stays_under_its_roof():
    r = [_ring(0, 0, 100, 40), _ring(40, 10, 60, 30), [(38, 8), (38, 20), *_ring(38, 8, 62, 32)[1:]]]      # a level, a piece in it, and the shed's own outline
    pos, st = np.array(sum(r, []), float).ravel(), np.array([0, 5, 10, 16])
    slope = lambda x, y, year: np.asarray(x) * 0.05       # noqa: E731
    a = (pos, st, np.array([4.0, 9.0, 9.0]), np.array([1, 1, 2]), np.array([True, False, False]), np.full(3, 2000.0), slope, 2.0, None)
    assert one_level.level_tops(*a)[1] != 0
    assert one_level.level_tops(*a, np.ones(3, bool))[1] == 0


def test_steps_finds_pieces_of_one_level_drawn_apart():
    r = [_ring(0, 0, 50, 40), _ring(50, 0, 100, 40)]
    a = dict(positions=np.array(sum(r, []), float).ravel(), startIndices=np.array([0, 5, 10]), cont=np.array([0, 2]), tier=np.zeros(2), start=np.full(2, 2000.0), end=np.full(2, 9999.0), height=np.array([10.0, 10.0]))
    slope = lambda x, y, year: np.asarray(x) * 0.05       # noqa: E731
    s = one_level.steps(a, np.zeros(2), slope, 2.0)
    assert len(s) == 1 and s.step[0] == pytest.approx(5.0)
    level = {**a, "height": np.array([15.0, 10.0])}
    assert one_level.steps(level, np.array([5.0, 0.0]), slope, 2.0).step[0] == pytest.approx(0)


def test_a_roof_seen_only_at_its_edges_takes_that_level():
    z = np.r_[np.full(300, 9.0), np.zeros(700)]
    assert roof_levels.seen_level(z, 14.0, 2e4) == 9.0
    assert roof_levels.seen_level(z, 10.0, 2e4) is None                                   # near the City's height
    assert roof_levels.seen_level(np.r_[np.full(100, 9.0), np.zeros(900)], 14.0, 2e4) is None      # too little of it
    assert roof_levels.seen_level(np.r_[np.linspace(3, 15, 300), np.zeros(700)], 20.0, 2e4) is None    # no one level
    assert roof_levels.seen_level(z, 14.0, 900.0) is None                             # a small roof
