"""Courtyards opened in building outlines (pipeline/geom.py open_courtyards)."""
import mapbox_earcut
import numpy as np
import shapely
from shapely.geometry import MultiPolygon, Polygon, box

from pipeline import config
from pipeline.geom import exterior_rings, seams
from pipeline.walls import FRONT, OTHER, PARTY, SEAM, wall_codes


def yard(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def rings(polys, yards=True):
    pos, st, src = exterior_rings(np.array(polys, dtype=object), simplify_m=0.3, courtyards=yards)
    return pos.reshape(-1, 2).astype(float), st.astype(int), src


def roof_area(r):
    t = r[mapbox_earcut.triangulate_float64(r, np.array([len(r)], dtype="uint32")).reshape(-1, 3)]
    u, w = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    return np.abs(u[:, 0] * w[:, 1] - u[:, 1] * w[:, 0]).sum() / 2


def turn(r):
    return np.sum(r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1]) / 2


QUAD = Polygon(yard(0, 0, 100, 40), [yard(8, 8, 40, 32), yard(48, 8, 70, 32), yard(78, 8, 92, 32)])


def test_one_clockwise_ring_with_the_courtyards_left_out():
    xy, st, src = rings([QUAD])
    assert len(st) == 2 and list(src) == [0]
    assert np.isclose(turn(xy), -QUAD.area) and np.isclose(roof_area(xy), QUAD.area)
    assert (xy[0] == xy[-1]).all()
    whole, _, _ = rings([QUAD], yards=False)
    assert (xy[0] == whole[0]).all()                      # tones and hashes start from the same vertex
    assert shapely.contains_xy(shapely.make_valid(Polygon(xy)), [4, 24, 60], [20, 20, 20]).tolist() == [True, False, False]


def test_seams_are_short_and_square_to_the_walls():
    xy, st, _ = rings([QUAD])
    k = np.flatnonzero(seams(xy, st))
    d = xy[k + 1] - xy[k]
    assert len(k) == 6                                    # there and back, for each courtyard
    assert np.allclose(np.hypot(*d.T), 8) and (np.abs(d).min(1) < 1e-6).all()


def test_two_seams_do_not_meet_at_one_vertex():
    # both courtyards are nearest the same corner of the notch
    p = Polygon([(0, 0), (60, 0), (60, 60), (30, 60), (30, 30), (0, 30)], [yard(20, 10, 28, 26), yard(34, 34, 50, 50)])
    xy, st, _ = rings([p])
    assert np.isclose(roof_area(xy), p.area, rtol=1e-6) and np.isclose(-turn(xy), p.area, rtol=1e-6)


def test_small_and_narrow_holes_stay_roofed():
    small = Polygon(yard(0, 0, 30, 30), [yard(10, 10, 14, 14)])
    slot = Polygon(yard(0, 0, 60, 30), [yard(5, 10, 55, 10 + config.COURTYARD_MIN_WIDTH_M - 0.5)])
    for p in (small, slot):
        xy, st, _ = rings([p])
        assert np.isclose(-turn(xy), Polygon(p.exterior).area) and not seams(xy, st).any()


def test_the_rings_keep_their_order_and_a_flag_leaves_one_whole():
    m = MultiPolygon([QUAD, box(200, 0, 210, 10)])
    a, b = rings([m, QUAD, box(0, 100, 10, 110)]), rings([m, QUAD, box(0, 100, 10, 110)], yards=False)
    assert list(a[2]) == list(b[2]) == [0, 0, 1, 2]
    xy, st, _ = rings([QUAD, QUAD], yards=np.array([False, True]))
    assert not seams(xy, st)[: st[1]].any() and seams(xy, st)[st[1]:].any()


def test_a_seam_has_its_own_wall_code_and_the_courtyard_walls_are_back_walls():
    xy, st, _ = rings([QUAD])
    street = np.array([box(-50, -20, 150, -5)], dtype=object)
    c = wall_codes(xy, st, np.array([True]), np.zeros(1, int), street)
    s = seams(xy, st)
    assert (c[s] == SEAM).all() and SEAM not in c[~s]
    mid = (xy[:-1] + xy[1:]) / 2
    inside = np.r_[((mid > [5, 5]) & (mid < [95, 35])).all(1), False] & ~s
    assert set(c[inside]) == {OTHER} and FRONT in c and PARTY not in c


def test_low_steps_of_one_building_are_blank_and_tall_ones_keep_their_windows():
    from pipeline.walls import low_steps
    polys = [box(0, 0, 10, 10), box(10, 0, 20, 10), box(20, 0, 30, 10)]   # 10, 12, and 20 m: steps of 2 and 8 m
    xy, st, _ = rings(polys)
    codes = np.full(len(xy), OTHER, dtype="uint8")
    n = low_steps(codes, xy, st, np.zeros(3, int), np.array([10.0, 12.0, 20.0]), np.ones(3, bool), 3.2)
    mid = np.r_[(xy[:-1] + xy[1:]) / 2, [[0, 0]]]
    ring = np.repeat(np.arange(3), np.diff(st))
    at = lambda i, x: codes[(ring == i) & np.isclose(mid[:, 0], x)][0]   # noqa: E731
    assert n == 3 and at(0, 10) == at(1, 10) == at(1, 20) == SEAM and at(2, 20) == OTHER and at(0, 0) == OTHER
