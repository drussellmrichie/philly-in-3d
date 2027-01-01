"""Where park furniture stands against the walks (pipeline/park_seats.py)."""
import json

import numpy as np
import pytest
import shapely

from pipeline import park_seats
from pipeline.paths import SCENE

NONE = np.array([], dtype=object)
WALK = shapely.LineString([(-50, 0), (50, 0)]).buffer(1.25, cap_style="flat")   # 2.5 m wide, along x
UP, DOWN = np.pi / 2, 3 * np.pi / 2


def paving(walks=(WALK,), areas=(), kinds=()):
    return park_seats.Paving(np.array(walks, dtype=object), np.array(areas, dtype=object), np.array(kinds, dtype=object))


def put(pts, tagged=None, pv=None, kind="bench", watch=NONE, ways=NONE):
    g = np.array([shapely.Point(p) for p in pts], dtype=object)
    t = np.full(len(g), np.nan) if tagged is None else np.array(tagged, float)
    pv = pv or paving()
    xy, h, how = park_seats.place(kind, g, t, pv, watch, ways)
    wrong = park_seats.faults(kind, xy, h, t, how, pv, watch)
    assert not any(v.any() for v in wrong.values()), wrong
    return xy, h, how


def test_a_bench_on_the_lawn_goes_to_its_walk_and_faces_it():
    xy, h, how = put([(0, 4.5), (20, -3.0)])
    assert list(how) == ["edge", "edge"]
    assert np.allclose(xy, [[0, 1.8], [20, -1.8]], atol=0.05)
    assert np.allclose(h, [DOWN, UP], atol=0.02)


def test_a_bench_in_the_way_is_moved_off_the_walk():
    xy, h, _ = put([(0, 0.4)])
    assert xy[0, 1] == pytest.approx(1.8, abs=0.05) and h[0] == pytest.approx(DOWN, abs=0.02)


def test_two_benches_at_one_place_stand_side_by_side():
    xy, _, _ = put([(0, 3), (0.2, 3.5), (0.1, 2)])
    d = np.hypot(*(xy[:, None] - xy[None]).transpose(2, 0, 1)) + 9 * np.eye(3)
    assert d.min() >= 2.2 and np.allclose(xy[:, 1], 1.8, atol=0.05)


def test_a_tag_says_which_way_along_the_line_across_the_walk():
    _, h, _ = put([(0, 2.5), (10, 2.5), (20, 2.5)], [np.radians(250), np.radians(100), 0.0])
    assert h == pytest.approx([DOWN, UP, 0.0], abs=0.02)   # to the walk, over the creek, and as recorded


def test_a_tagged_bench_moves_less_than_an_untagged_one():
    xy, h, how = put([(0, 5.5)], [0.3])
    assert how[0] == "tag" and tuple(xy[0]) == (0, 5.5) and h[0] == pytest.approx(0.3)


def test_a_bench_on_a_plaza_has_its_back_to_the_edge():
    pv = paving((), [shapely.box(0, 0, 30, 20)], ["paved"])
    xy, h, _ = put([(15, 1.5), (15, 21)], pv=pv)
    assert np.allclose(xy, [[15, 0.6], [15, 19.4]], atol=0.05) and h == pytest.approx([UP, DOWN], abs=0.02)


def test_a_lawn_drawn_over_the_paving_is_not_paving():
    pv = paving((), [shapely.box(0, 0, 30, 20), shapely.box(10, 0, 30, 20)], ["paved", "lawn"])
    assert pv.around(shapely.Point(10, 10), 5).area == pytest.approx(50, rel=0.02)


def test_a_bench_in_a_play_area_faces_its_middle_and_stays():
    xy, h, how = put([(0, 8)], watch=np.array([shapely.box(-1, 4, 21, 12)], dtype=object))
    assert how[0] == "watch" and tuple(xy[0]) == (0, 8) and h[0] == pytest.approx(0, abs=0.01)


def test_a_bench_with_nothing_near_it_is_left_out_and_a_way_near_it_turns_it():
    far = [(0, 40)]
    assert put(far)[2][0] == "out"
    _, h, how = put(far, ways=np.array([shapely.LineString([(-9, 50), (9, 50)])], dtype=object))
    assert how[0] == "way" and h[0] == pytest.approx(UP)


def test_a_lamp_goes_to_the_edge_and_a_table_only_off_the_walk():
    assert put([(0, 3)], kind="lamp")[0][0, 1] == pytest.approx(1.7, abs=0.05)
    assert put([(0, 0.5), (9, 6)], kind="picnic_table")[0][:, 1] == pytest.approx([2.65, 6], abs=0.05)


def test_the_faults_are_found_in_furniture_put_as_it_is_recorded():
    xy = np.array([[0.0, 0.0], [10, 4], [20, 1.8]])
    w = park_seats.faults("bench", xy, np.array([0, DOWN, 0.0]), np.full(3, np.nan), np.full(3, "kept", dtype=object), paving(), NONE)
    assert [list(w[k]) for k in ("in a walk", "off its walk", "faces nothing")] == [[True, False, False], [False, True, False], [False, True, True]]


@pytest.mark.skipif(not (SCENE / "park_furniture.json").exists() or not (SCENE / "park_paths.json").exists(), reason="no scene built")
def test_no_bench_in_the_scene_stands_in_a_walk():
    from pipeline import park_osm
    b = json.loads((SCENE / "park_furniture.json").read_text(encoding="utf-8"))["items"]["bench"]
    b = np.array([i for i in b if len(i) == 3])   # those with a length of their own were measured where they stand (pipeline/squares.py)
    pv = park_osm.paving()
    n = len(b)
    w = park_seats.faults("bench", b[:, :2], b[:, 2], np.zeros(n), np.full(n, "tag", dtype=object), pv, NONE)
    assert w["in a walk"].sum() == 0
