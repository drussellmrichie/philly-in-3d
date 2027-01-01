"""The retaining walls beside opened trenches: where they are laid (pipeline/portals.py) and their checks (pipeline/wall_checks.py)."""
import numpy as np

from pipeline import config, portals
from pipeline import wall_checks as wc

from test_road_checks import line, n, world

P = config.PORTAL
N = 40
FREE = np.full(N, portals.FAR)


def lines(edge, lo=None, hi=None, shut=None):
    return portals.wall_lines(np.asarray(edge, float), np.zeros(N) if lo is None else lo, FREE if hi is None else hi,
                              np.zeros(N, bool) if shut is None else shut)


def wall(y, x=None):
    x = np.arange(len(y)) * P["station_m"] if x is None else x
    y = np.asarray(y, float)
    k = len(y) - 1
    return wc.Wall(1, np.c_[x, y], np.c_[x, y + P["wall_m"]], np.full(k, -10.0), np.full(k, 3.0))


def test_the_ground_cells_are_evened_out_and_a_real_widening_stays():
    jagged = 15 + 3 * (np.arange(N) // 2 % 2)
    (sl, e, w), = lines(jagged)
    assert len(sl) == N and np.ptp(e[5:-5]) < 0.6 and np.allclose(w, P["wall_m"])
    (_, e, _), = lines(np.linspace(10, 30, N))
    assert abs(e[0] - 10) < 0.5 and abs(e[-1] - 30) < 0.5


def test_a_wall_keeps_to_its_room_and_thins_in_a_narrow_one():
    lo, hi = np.full(N, 12.0), np.full(N, 13.0)
    (_, e, w), = lines(np.full(N, 15.0), lo, hi)
    assert (e >= 12 - 1e-3).all() and (e + w <= 13 + 1e-3).all()


def test_a_wall_stops_where_a_road_runs_through_its_line():
    edge = np.full(N, 15.0)
    lo, hi = np.zeros(N), FREE.copy()
    lo[20:] = 28.0                                   # from here on a road at the trench's floor takes the wall's place
    got = lines(edge, lo, hi)
    assert len(got) == 2 and all(np.abs(np.diff(e)).max() < 1.4 for _, e, _ in got)


def test_short_breaks_close_but_not_where_no_wall_may_stand():
    edge = np.full(N, 15.0); edge[18:20] = np.nan
    assert len(lines(edge)) == 1
    shut = np.zeros(N, bool); shut[18:20] = True
    assert len(lines(edge, shut=shut)) == 2


def test_room_is_outside_the_trenchs_roads_and_inside_the_streets_at_its_top():
    lo, hi = portals.wall_room([(-5, 5, 0.0), (8, 14, 0.5), (18, 28, 7.0)], 0.0, 7.0, 12.0)
    assert lo == 14 + P["wall_clear_m"] and hi == 18 - P["wall_clear_m"]
    assert portals.wall_room([(-5, 5, 0.0), (30, 40, 0.0)], 0.0, 7.0, 12.0)[0] == 5 + P["wall_clear_m"]    # another trench, past the wall


def test_a_wandering_wall_is_found_and_a_curving_one_is_not():
    w = world([])
    w.walls = [wall(15 + 2 * (np.arange(N) % 2))]
    assert n(wc.check_wall_bend(w)) == 1
    a = np.linspace(0, 1.5, N)
    w.walls = [wall(130 * np.sin(a), 130 * np.cos(a))]
    assert n(wc.check_wall_bend(w)) == 0


def test_a_wall_in_a_carriageway_is_found_and_one_beside_or_under_it_is_not():
    w = world([line([(0, 0), (195, 0)], z=0, g=0, width=10)])
    w.walls = [wall(np.full(N, 2.0))]
    assert n(wc.check_wall_road(w)) == 1
    w.walls = [wall(np.full(N, 5.5))]
    assert n(wc.check_wall_road(w)) == 0
    under = wall(np.full(N, 2.0)); under.top[:] = -0.5
    w.walls = [under]
    assert n(wc.check_wall_road(w)) == 0
