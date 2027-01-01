"""pipeline/roof_shapes.py, roof_fit.py: the roofs fitted to a building's LiDAR cells, and how they are said to the page."""
import numpy as np
import pandas as pd
import pytest

from pipeline import config, roof_shapes as rs
from pipeline.roof_fit import FLAT, GABLE_U, GABLE_V, SHED_U, fit

P = config.MEASURED_ROOFS


def grid(lu, lv, step=1.0):
    u, v = np.meshgrid(np.arange(-lu / 2 + .5, lu / 2, step), np.arange(-lv / 2 + .5, lv / 2, step))
    return np.column_stack([u.ravel(), v.ravel()])


def test_a_flat_roof_is_one_piece():
    q = grid(14, 5)
    h = 8 + np.random.default_rng(1).normal(0, .1, len(q))
    ps = fit(q, h, 14, 5)
    assert [p.form for p in ps] == [FLAT] and ps[0].c == pytest.approx(8, abs=.1)


def test_a_lower_ell_is_cut_off_where_it_begins():
    q = grid(16, 5)
    ps = fit(q, np.where(q[:, 0] < 3, 9.0, 6.0), 16, 5)
    assert [(p.form, round(p.c, 1)) for p in ps] == [(FLAT, 9.0), (FLAT, 6.0)] and ps[0].box[1] == pytest.approx(3, abs=.51)


def test_a_gable_is_one_piece_with_its_ridge_in_the_middle():
    q = grid(14, 10)
    ps = fit(q, 9 - .5 * np.abs(q[:, 1]), 14, 10)
    assert [p.form for p in ps] == [GABLE_V]
    assert (ps[0].at, ps[0].slope, ps[0].c) == pytest.approx((0, .5, 9), abs=.05)


def test_a_narrow_row_house_takes_no_slope_across_it():
    q = grid(14, 6)
    assert all(p.form in (FLAT, GABLE_U) for p in fit(q, 9 - .5 * np.abs(q[:, 1]), 14, 6, rs.P_ROW))
    assert [p.form for p in fit(q, 8 - .2 * np.abs(q[:, 0]), 14, 6, rs.P_ROW)].count(GABLE_U) == 0    # too shallow to be a pitched row's


def house(turn: float, mirror: int, cells):
    """One house 16 x 6 m in the scene, turned, its record as `fit_tile` gives it, and the heights the record means at `cells` (house axes)."""
    lu, lv = 16.0, 6.0
    ps = fit(*cells, lu, lv, P)
    from pyproj import Transformer
    tr = Transformer.from_crs(4326, config.CRS_WORK, always_xy=True)
    x, y = tr.transform(-75.16, 39.93)
    e1 = np.array([np.cos(turn), np.sin(turn)])
    d = pd.DataFrame([dict(fid=7, state=0, centre=np.array([x, y]), e1=e1, size=np.array([lu, lv, float(mirror)]),
                           pieces=np.array([[*p.box, p.form, p.at, p.slope, p.c, p.sse, p.n] for p in ps]).reshape(-1))])
    c, ax = rs._frames(d)
    n = mirror * np.array([-ax[0][1], ax[0][0]])
    ring = np.array([c[0] + a * ax[0] + b * n for a, b in ((-8, -3), (-8, 3), (8, 3), (8, -3), (-8, -3))])
    return d, ring, (c[0], ax[0], n)


def height_at(ring, edge, tree, p):
    """What app/src/scene/measured.ts makes of the code at the scene point `p`."""
    e = ring[edge + 1] - ring[edge]
    u = e / np.hypot(*e)
    F = np.array([u, [-u[1], u[0]]])
    q = (ring - ring[0]) @ F.T
    lo, hi, x = q.min(0), q.max(0), F @ (p - ring[0])
    base = lo.copy()
    z = lambda v: v // 2 if v % 2 == 0 else -(v + 1) // 2      # noqa: E731
    while tree[0] >= 5:
        a = tree[0] - 5
        at = base[a] + tree[1] / 10
        if x[a] <= at:
            hi, tree = np.where(np.arange(2) == a, at, hi), tree[2]
        else:
            lo, tree = np.where(np.arange(2) == a, at, lo), tree[3]
    op, v = tree[0], tree[1] / 10
    if op == 0:
        return v
    a = (op - 1) % 2
    mid = (lo[a] + hi[a]) / 2
    if op <= 2:
        return v + z(tree[2]) / 100 * (x[a] - mid)
    return v - tree[2] / 100 * abs(x[a] - mid - z(tree[3]) / 10)


@pytest.mark.parametrize("turn", [0.0, 0.3, 1.9, -2.6])
@pytest.mark.parametrize("mirror", [1, -1])
@pytest.mark.parametrize("roof", ["ell", "gable", "shed", "gable and wing"])
def test_the_page_reads_the_roof_that_was_fitted(turn, mirror, roof):
    q = grid(16, 6, .5)
    u, v = q.T
    h = {"ell": np.where(u < 3, 9.0, 6.0), "gable": 9 - .5 * np.abs(v), "shed": 7 + .3 * u,
         "gable and wing": np.where(u < 2, 9 - .6 * np.abs(v), 4.0)}[roof]
    d, ring, (c, ax, n) = house(turn, mirror, (q, h))
    one = np.zeros(1)
    arrays, note = rs.encode(d, np.array([7.0]), ring.reshape(-1), np.array([0, 5]), one, one, np.array([8.0]), np.array([False]), np.array([False]))
    assert note.what.tolist() == ["drawn"]
    (_, end, edge, tree), = rs.decode(arrays["roofCode"][0])
    assert end == len(arrays["roofCode"][0])
    far = np.abs(u - np.round(u)) > .2
    got = np.array([height_at(ring, edge, tree, c + a * ax + b * n) for a, b in q])
    assert np.median(np.abs(got - h)) < .08 and np.quantile(np.abs(got - h)[far], .9) < .3


def test_a_flat_roof_at_the_citys_height_is_left_as_it_was_but_a_gable_by_rule_is_taken_off():
    q = grid(16, 6)
    d, ring, _ = house(.2, 1, (q, np.full(len(q), 8.1)))
    one = np.zeros(1)
    for gabled, want in ((False, "as it was"), (True, "drawn")):
        _, note = rs.encode(d, np.array([7.0]), ring.reshape(-1), np.array([0, 5]), one, one, np.array([8.0]), np.array([gabled]), np.array([False]))
        assert note.what.tolist() == [want]


def test_other_sources_keep_their_buildings():
    q = grid(16, 6)
    d, ring, _ = house(.2, 1, (q, np.where(q[:, 0] < 3, 9.0, 6.0)))
    one, no = np.zeros(1), np.array([False])
    args = lambda tier, cont, skip: (d, np.array([7.0]), ring.reshape(-1), np.array([0, 5]), tier, cont, np.array([8.0]), no, skip)   # noqa: E731
    assert [len(rs.encode(*args(*a))[0]["roofRing"][0]) for a in ((one, one, no), (one + 1, one, no), (one, one + 2, no), (one, one, ~no))] == [1, 0, 0, 0]


def test_a_subset_keeps_the_roofs_of_its_outlines():
    code, ring = bytearray(), np.array([1, 4, 6])
    for h in (50, 900, 70):
        rs._varint(2, code)
        rs._varint(8 * h, code)
    r, c = rs.subset(ring, np.frombuffer(bytes(code), "uint8"), np.array([0, 4, 6]))
    assert r.tolist() == [1, 2] and [t for *_, t in rs.decode(c)] == [(0, 900), (0, 70)]


def test_level_neighbours_are_one_piece_and_a_stepped_one_stays():
    def p(u0, u1, c, n=50):
        return rs.Piece(np.array([u0, u1, -np.inf, np.inf]), FLAT, 0.0, 0.0, c, 1.0, n, c)
    out = rs.merge_level([p(-np.inf, 0, 8.0), p(0, 5, 8.2), p(5, np.inf, 9.5)])
    assert [(q.box[0], q.box[1], round(q.c, 2)) for q in out] == [(-np.inf, 5, 8.1), (5, np.inf, 9.5)]


def test_a_slope_on_few_cells_of_a_narrow_house_is_flat():
    def shed(n, rms=0.2):
        return rs.Piece(np.array([-np.inf, np.inf, -np.inf, np.inf]), SHED_U, 0.0, 0.4, 6.0, n * rms ** 2, n, 6.0)
    hi = np.array([5.0, 2.5])
    assert [rs.level_strips([shed(n)], -hi, hi)[0].form for n in (12, 30)] == [FLAT, SHED_U]
    assert rs.level_strips([shed(30, 0.6)], -hi, hi)[0].form == FLAT      # a step, not a slope
    assert rs.level_strips([shed(12)], -2 * hi - 3, 2 * hi + 3)[0].form == SHED_U


def test_a_big_roof_may_have_more_pieces():
    m = {"square": 1.0, "lv": 40.0}
    assert [rs.settings("institutional", {**m, "h": np.zeros(n)})["max_parts"] for n in (100, 1700, 50000)] == [4, 6, 12]


def test_a_loose_slope_on_a_big_roof_is_flat():
    hi = np.array([30.0, 20.0])
    def form(sse):
        return rs.level_strips([rs.Piece(np.array([-np.inf, np.inf, -np.inf, np.inf]), SHED_U, 0.0, 0.1, 9.0, sse, 2000, 9.0)], -hi, hi)[0].form
    assert [form(2000 * r ** 2) for r in (0.4, 1.3)] == [SHED_U, FLAT]


def test_a_gable_swept_down_over_a_porch_is_flat():
    hi = np.array([6.5, 6.5])
    def form(slope, rms):
        return rs.level_strips([rs.Piece(np.array([-np.inf, np.inf, -np.inf, np.inf]), GABLE_U, 0.0, slope, 7.1, 50 * rms ** 2, 50, 6.0)], -hi, hi)[0].form
    assert [form(0.78, 0.5), form(0.78, 0.2), form(0.4, 0.5)] == [FLAT, GABLE_U, GABLE_U]


def test_a_taller_neighbours_wall_is_not_a_piece_of_a_low_roof():
    def p(u0, u1, c):
        return rs.Piece(np.array([u0, u1, 0.0, 12.0]), rs.FLAT, 0.0, 0.0, c, 0.1, 20, 0.0)
    lo, hi = np.array([0.0, 0.0]), np.array([20.0, 12.0])

    def heights(ps, beside):
        return [q.c for q in rs.without_neighbours_walls(ps, lo, hi, 9.0, lambda _: beside)]
    assert heights([p(0, 18, 9.0), p(18, 20, 60.0)], 62.0) == [9.0, 9.0]      # a tower's edge
    assert heights([p(0, 18, 9.0), p(18, 20, 14.0)], 6.0) == [9.0, 14.0]      # its own stair, by low neighbours
    assert heights([p(0, 12, 9.0), p(12, 20, 20.0)], 62.0) == [9.0, 20.0]     # its own taller wing
    assert heights([p(0, 18, 9.0), p(18, 20, 60.0)], 0.0) == [9.0, 9.0]       # a spike, with nothing by it


def test_a_building_named_by_a_point_inside_it_is_left_alone():
    from pipeline.binio import lonlat_to_scene
    lon, lat = config.MEASURED_ROOFS["left_out"][0]
    x, y = (float(v[0]) for v in lonlat_to_scene([lon], [lat]))
    box = np.array([[-4, -4], [4, -4], [4, 4], [-4, 4], [-4, -4]], dtype=float)
    pos = np.vstack([box + (x, y), box + (x + 8.5, y), box + (x, y)]).ravel()   # the building, its neighbour, and a landmark's part over it
    got = rs.by_points(pos, np.array([0, 5, 10, 15]), np.array([0, 0, 1]), [(lon, lat)])
    assert got.tolist() == [True, False, False]
