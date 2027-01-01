"""Small islands in the streets (pipeline/islands.py)."""
import numpy as np
import pandas as pd
import pytest
import shapely
from shapely.geometry import LineString, Point, box

from pipeline import config, islands
from pipeline.treetops import _on_roadway, road_bands

C = config.ISLANDS
ROAD = np.array([box(0, -5, 200, 5)], dtype=object)


def made(planted=True):
    return pd.DataFrame({"geometry": np.array([Point(100, 0).buffer(3)], dtype=object), "planted": [planted], "start": [2024.5]})


def test_an_island_inside_a_drawn_road_is_picked_and_others_are_not():
    polys = np.array([Point(100, 0).buffer(3), Point(100, 40).buffer(3), box(50, -1, 150, 1), Point(20, 0).buffer(0.5),
                      box(60, 3, 70, 20)], dtype=object)   # in the road; off it; a long median; a sign's base; mostly on the corner
    assert islands.pick(polys, ROAD).tolist() == [True, False, False, False, False]


def test_a_line_along_the_street_ends_at_an_island_and_a_crosswalk_does_not():
    rec = [(1, .1, 0, 0, 0, "centre", 9999, 0), (2, .1, 0, 0, 0, "crosswalk", 9999, 0), (1, .1, 0, 0, 0, "edge", 9999, 0)]
    g, r = islands.cut_lines([LineString([(0, 0), (200, 0)]), LineString([(100, -5), (100, 5)]), LineString([(0, 5), (200, 5)])], rec, made())
    assert [x[5] for x in r] == ["centre", "centre", "crosswalk", "edge"]
    gap = 3 + C["line_gap_m"]
    assert g[0].coords[-1][0] == pytest.approx(100 - gap, abs=.05) and g[1].coords[0][0] == pytest.approx(100 + gap, abs=.05)
    assert g[2].length == 10 and g[3].length == 200


def test_a_stop_bar_ends_at_an_island_and_one_on_it_goes():
    rec = [(1, .45, 0, 0, 1, "stop bar", 9999, 0)] * 2
    g, r = islands.cut_lines([LineString([(100, -1.5), (100, 1.5)]), LineString([(100, 0), (100, 6)])], rec, made())
    assert len(g) == len(r) == 1 and g[0].coords[-1][1] == 6 and g[0].distance(made().geometry.iloc[0]) == pytest.approx(C["line_gap_m"], abs=.05)


def test_a_tree_on_a_planted_island_stays_and_one_in_the_road_goes():
    bands = road_bands(np.array([LineString([(0, 0), (200, 0)])], dtype=object), np.array([10.0]), np.array([5]))
    x, y = np.array([100.5, 50.0]), np.array([0.5, 0.5])
    on = islands.standing(x, y, made())
    assert on.tolist() == [True, False] and not islands.standing(x, y, made(False)).any()
    none = (np.array([Point(900, 900).buffer(1)], dtype=object), np.array([LineString([(900, 900), (901, 900)])], dtype=object))
    kw = dict(bands=bands, pav=none, st=np.array([], dtype=object), landcover=lambda a, b: np.zeros(len(a), int))
    assert _on_roadway(x, y, island=on, **kw)[2].tolist() == [True, False]
    assert _on_roadway(x, y, **kw)[2].tolist() == [False, False]


def test_an_islands_tree_takes_its_own_height_not_a_neighbours_branch():
    h = np.r_[np.zeros(10), np.full(18, 12.0), np.full(2, 25.0)]
    assert islands.crown(h) == 12.0
    assert islands.crown(np.r_[np.zeros(28), 12.0, 12.0]) is None       # a branch over a bare island
    assert islands.crown(np.full(4, 12.0)) is None                      # too few cells to say


def test_soil_is_warmer_than_asphalt_and_concrete_is_not():
    rgb = np.full((4, 4, 3), 120, "uint8"); ins = np.zeros((4, 4), bool); ins[1:3, 1:3] = True
    rgb[ins] = (150, 125, 95)
    assert islands.warmer(rgb, ins, ~ins) > C["warm_min"]
    rgb[ins] = (200, 200, 198)
    assert islands.warmer(rgb, ins, ~ins) < C["warm_min"]
    assert np.isnan(islands.warmer(rgb, ins & False, ~ins))


def test_an_islands_patch_is_a_low_dated_one_and_comes_with_its_kind():
    own = islands.parts(made(), pave=False)
    (_, h, kind, start, end, conf), = {(None, *p[1:]) for p in own}
    assert sum(p[0].area for p in own) == pytest.approx(made().geometry[0].area, abs=.01) and 0 < h < 0.3 and (kind, start, conf) == (islands.PLANTED, 2024.5, 1)
    assert end > 2026 and islands.parts(made(False), pave=False)[0][2] == islands.PAVED
    assert C["from_year"] == 2026 - config.SCENE_FADE_YEARS


def test_a_patch_is_cut_along_the_grounds_cells():
    q = islands.on_ground(Point(100, 0).buffer(6), {"x0": 2.5, "y0": 2.5, "cell_m": 5.0})
    assert len(q) > 4 and sum(p.area for p in q) == pytest.approx(Point(100, 0).buffer(6).area, abs=.01)
    assert all(np.floor(p.bounds[0] / 5 + 1e-9) == np.ceil(p.bounds[2] / 5 - 1e-9) - 1 for p in q)
    ring = Point(100, 0).buffer(6).difference(Point(101, 1).buffer(.5))
    assert not any(p.interiors for p in islands.on_ground(ring, {"x0": 2.5, "y0": 2.5, "cell_m": 5.0}))


def test_moving_cars_paths_run_to_each_side_of_the_road():
    a, b = islands.lanes([{"v": [0, 0, 100, 0], "w": 12.0}])
    assert sorted(round(q.centroid.y) for q in (a, b)) == [-3, 3] and not a.intersects(b)


def test_the_street_widens_round_an_island_as_its_curbs_do():
    isle, strip = Point(100, 0).buffer(3), box(0, -4, 200, 4)
    real = shapely.union(box(0, -4, 200, 4), Point(100, 0).buffer(9)).difference(isle)          # a bulge, with the island's hole
    out = islands.widened(np.array([isle], dtype=object), np.array([real], dtype=object), np.array([strip], dtype=object))
    assert len(out) == 2 and not any(q.interiors for q in out)                                   # one each side of the strip
    both = shapely.union_all([*out, strip])
    for y in (-8.5, 8.5):
        assert both.contains(Point(100, y))
    assert not both.contains(Point(100, 9.5)) and not both.contains(Point(120, 5))


def test_a_ring_of_paving_is_cut_until_it_has_no_hole():
    ring = Point(0, 0).buffer(9).difference(Point(0, 0).buffer(3))
    cut = islands._whole(ring)
    assert not any(q.interiors for q in cut) and sum(q.area for q in cut) == pytest.approx(ring.area)


def test_a_moving_cars_line_goes_round_an_island():
    route = {"v": [0, 0, 100, 0, 200, 0], "s": [0, 100, 200], "p": [[0.0, 150.0, 1900.0, 9999.0], [150.0, 200.0, 1950.0, 9999.0]], "w": 16.0}
    for y in (4.0, 9.5, -4.0, 1.0):          # on one lane, at its edge, on the other lane, near the middle
        d = made().assign(geometry=np.array([Point(100, y).buffer(1.5)], dtype=object))
        r, = islands.steer([route], d)
        assert not any(q.intersects(d.geometry[0]) for q in islands.lanes([r])), y
        assert r["v"][:2] == [0, 0] and r["v"][-2:] == [200, 0] and len(r["v"]) == 2 * len(r["s"])
        assert r["p"][-1][1] == pytest.approx(r["s"][-1], abs=.2) and r["p"][0][1] == r["p"][1][0]
        assert max(abs(v) for v in r["v"][1::2]) <= C["steer_max_m"]
    far = made().assign(geometry=np.array([Point(100, 30).buffer(3)], dtype=object))
    assert islands.steer([route], far)[0] is route


def test_no_car_is_drawn_beside_an_island_its_line_cannot_go_round():
    route = {"v": [0, 0, 200, 0], "s": [0, 200], "p": [[0.0, 200.0, 1900.0, 9999.0]], "w": 8.0}
    r, = islands.steer([route], made().assign(geometry=np.array([Point(100, 0).buffer(6)], dtype=object)))
    assert r["v"] == route["v"] and [x[:2] for x in r["p"]] == [[0.0, 90.0], [110.0, 200.0]]
