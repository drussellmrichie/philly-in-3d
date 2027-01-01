"""pipeline/level_pads.py: the ground under a glass-roofed stair that the survey saw into."""
import numpy as np
from shapely.geometry import box

from pipeline import config
from pipeline.level_pads import bank_polygons, clear_roofs, hold_banks, level_pads, level_steps, pad_polygons, read_ground, step_polygons


def test_a_hollow_under_an_outline_takes_the_level_round_it_and_nothing_else_moves():
    m = {"x0": 0.0, "y0": 0.0, "cell_m": 5.0}
    today = np.full((40, 40), 13.6, np.float32)
    today[18:22, 20] = 11.4          # the stairwell the survey saw
    today[5:8, 5] = 9.0              # a hollow of another kind
    today[20, 21] = 15.0             # a cell that stands higher stays
    pre, year, was = today.copy(), np.zeros_like(today), today.copy()
    pre[19, 20], year[19, 20] = 8.0, 1950.0      # a dated cell keeps its earlier ground
    n = level_pads(today, pre, year, m, [box(100, 88, 105, 112)])
    assert n == 4
    assert np.all(today[18:22, 20] > 13.5) and today[18:22, 20].max() < 15.0
    assert today[20, 21] == 15.0 and np.array_equal(today[5:8, 5], was[5:8, 5])
    assert pre[19, 20] == 8.0 and pre[18, 20] == today[18, 20]
    assert (today != was).sum() == 4


def test_dilworth_parks_two_entrances_are_level_pads():
    got = pad_polygons()
    assert len(got) == 2 and all(80 < p.area < 250 for p in got)
    assert config.TERRAIN_LEVEL_PAD_M > 5.0      # more than one ground cell


def test_steps_under_an_outline_come_down_to_the_ground_round_it_and_a_hollow_there_stays():
    m = {"x0": 0.0, "y0": 0.0, "cell_m": 5.0}
    today = np.full((40, 40), 9.5, np.float32)
    today[18:22, 18:21] = 13.6       # the flight the survey took for ground
    today[20, 21] = 8.0              # an areaway beside it
    today[5, 5] = 13.6               # a rise outside the outline
    pre, year = today.copy(), np.zeros_like(today)
    n = level_steps(today, pre, year, m, [box(80, 80, 115, 120)])
    assert n >= 12 and today[18:22, 18:21].max() < 9.6
    assert today[20, 21] == 8.0 and today[5, 5] == 13.6
    assert np.array_equal(pre, today)


def test_the_franklin_institutes_steps_are_a_step_pad():
    got = step_polygons()
    assert len(got) == len(config.TERRAIN_STEP_PADS) and all(p.is_valid and p.area < 6000 for p in got)


def test_the_bank_under_a_front_in_the_river_is_held_at_the_rivers_level():
    m = {"x0": 0.0, "y0": 0.0, "cell_m": 5.0}
    today = np.full((40, 40), -1.5, np.float32)
    today[:, 18], today[:, 19], today[:, 20:] = 2.0, 5.0, 7.5
    pre, year, was = today.copy(), np.zeros_like(today), today.copy()
    pre[20, 19], year[20, 19] = 6.0, 1950.0      # a dated cell keeps its earlier ground
    n = hold_banks(today, pre, year, m, [box(80, 80, 100, 120)])
    assert n == 16 and np.all(today[16:24, 16:20] == -1.5)
    assert np.array_equal(today[:, 20:], was[:, 20:]) and today[10, 18] == 2.0
    assert pre[20, 19] == 6.0 and pre[19, 19] == -1.5


def test_the_water_works_river_front_is_a_bank_pad():
    got = bank_polygons()
    assert len(got) == len(config.TERRAIN_BANK_PADS) and all(p.is_valid and p.area < 3000 for p in got)


def _slope():
    """A building on 40 m of ground that climbs from 10 to 26 m toward an embankment at its east side."""
    m = {"x0": 0.0, "y0": 0.0, "cell_m": 5.0}
    x = (np.arange(24) + 0.5) * 5
    row = np.interp(x, [40, 80], [10, 26]).astype(np.float32)
    return m, np.tile(row, (20, 1))


def _clear(today, m, polygons, height, lines=(), wet=None):
    pre, year = today.copy(), np.zeros_like(today)
    n = clear_roofs(today, pre, year, m, polygons, height, np.arange(len(polygons)), list(lines), np.zeros(today.shape, bool) if wet is None else wet)
    assert np.array_equal(pre, today)
    return n


def test_the_ground_is_held_under_a_roof_and_no_farther():
    m, today = _slope()
    before = today.copy()
    n, cells = _clear(today, m, [box(40, 30, 80, 70)], [10.0])
    limit = 10.5 + (10 - config.TERRAIN_ROOF["clear_m"]) / config.TERRAIN_ROOF["exag"]
    assert n == 1 and cells > 0
    xs, ys = np.meshgrid(np.arange(41, 80), np.arange(31, 70))
    assert read_ground(today, m, xs.ravel().astype(float), ys.ravel().astype(float)).max() <= limit + 0.1
    assert np.array_equal(today[:4], before[:4]) and np.array_equal(today[:, 18:], before[:, 18:]) and (today <= before).all()


def test_a_railway_beside_the_building_and_a_building_in_the_water_keep_their_ground():
    m, today = _slope()
    before = today.copy()
    _clear(today, m, [box(40, 30, 80, 70)], [10.0], lines=[box(80, 0, 90, 100)])
    assert np.array_equal(today[:, 16:18], before[:, 16:18])
    m, today = _slope()
    assert _clear(today, m, [box(40, 30, 80, 70)], [10.0], wet=np.ones(today.shape, bool)) == (0, 0)


def test_a_neighbour_up_the_slope_does_not_sink():
    m, today = _slope()
    up = box(81, 30, 100, 70)
    _clear(today, m, [box(40, 30, 80, 70), up], [10.0, 30.0])
    _, before = _slope()
    x, y = (v.astype(float) for v in np.array(up.exterior.coords).T)
    fall = read_ground(before, m, x, y).min() - read_ground(today, m, x, y).min()
    assert fall <= config.TERRAIN_ROOF["drop_m"] + 1e-3


def test_a_low_wing_is_held_by_its_own_height_though_its_tower_stands_beside_it():
    whole = [box(40, 30, 80, 70)]
    wing, tower = box(40, 30, 65, 70), box(65, 30, 80, 70)
    m, today = _slope()
    assert _clear(today, m, whole, [90.0])[0] == 0      # the building's one height hides the fault
    pre, year = today.copy(), np.zeros_like(today)
    n, _ = clear_roofs(today, pre, year, m, np.array([wing, tower], dtype=object), np.array([5.0, 90.0]), np.array([7, 7]), [], np.zeros(today.shape, bool))
    assert n == 1
    xs, ys = np.meshgrid(np.arange(41, 62), np.arange(33, 67))
    assert read_ground(today, m, xs.ravel().astype(float), ys.ravel().astype(float)).max() <= 10.5 + 5.0 / 2


def test_a_roof_the_ground_only_touches_is_left_and_a_tall_side_is_held_by_its_own_roof():
    m, today = _slope()
    assert _clear(today, m, [box(40, 30, 80, 70)], [31.0]) == (0, 0)        # the ground tops it nowhere
    pre, year = today.copy(), np.zeros_like(today)
    b = np.array([box(40, 30, 80, 70)], dtype=object)
    roofs = lambda f, x, y, h: np.where(x < 60, 5.0, 40.0)                   # low on the west side, tall on the east
    before = today.copy()
    assert clear_roofs(today, pre, year, m, b, np.array([5.0]), np.array([7]), [], np.zeros(today.shape, bool), roofs)[0] == 1
    assert (today[6:14, 10:12] < before[6:14, 10:12]).all() and np.array_equal(today[:, 12:], before[:, 12:])


def test_a_hill_inside_a_large_outline_is_found_though_the_outline_does_not_show_it():
    m = {"x0": 0.0, "y0": 0.0, "cell_m": 5.0}
    today = np.full((20, 24), 10.0, np.float32)
    today[:, 16:] = 13.0          # the outline climbs 6 m as drawn, under the 10 m roof
    today[9:11, 9:13] = 20.0      # and the ground inside 20 m
    assert _clear(today, m, [box(30, 20, 90, 80)], [10.0])[0] == 1
    assert today[9:11, 9:13].max() <= 10 + 10 / 2


def test_the_roofs_are_measured_before_the_ground_is_held_under_them():
    from pipeline.__main__ import ALL
    assert ALL.index("extent") < ALL.index("roof-shapes") < ALL.index("terrain")


def test_the_hold_goes_on_until_a_low_part_whose_base_it_took_down_is_clear():
    parts = np.array([box(x, 30, x + 10, 70) for x in (40, 50, 60, 70)], dtype=object)      # one low building, climbing in four parts
    height, whole = np.full(4, 3.5), np.full(4, 7)

    def covered(today):
        out = []
        for p in parts:
            x0, y0, x1, y1 = p.bounds
            x, y = (v.ravel() for v in np.meshgrid(np.arange(x0 + .5, x1), np.arange(y0 + .5, y1)))
            edge = np.array(p.exterior.coords)
            base = read_ground(today, m, edge[:, 0], edge[:, 1]).min()
            out.append((config.TERRAIN_ROOF["exag"] * (read_ground(today, m, x, y) - base) > 3.5).mean())
        return max(out)

    m, today = _slope()
    assert covered(today) > config.TERRAIN_ROOF["share"]
    clear_roofs(today, today.copy(), np.zeros_like(today), m, parts, height, whole, [], np.zeros(today.shape, bool))
    assert covered(today) < config.TERRAIN_ROOF["share"]


def test_what_a_neighbour_may_sink_is_measured_from_the_ground_as_it_came_in():
    m, today = _slope()
    up, before = box(81, 30, 100, 70), today.copy()
    b = np.array([box(40, 30, 60, 70), box(60, 30, 80, 70), up], dtype=object)
    clear_roofs(today, today.copy(), np.zeros_like(today), m, b, np.array([4.0, 4.0, 30.0]), np.array([7, 7, 8]), [], np.zeros(today.shape, bool))
    x, y = (v.astype(float) for v in np.array(up.exterior.coords).T)
    assert read_ground(before, m, x, y).min() - read_ground(today, m, x, y).min() <= config.TERRAIN_ROOF["drop_m"] + 1e-3
