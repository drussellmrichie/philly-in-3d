"""The rule for running track the rail layer lacks (pipeline/rail_gaps.py)."""
import numpy as np
from shapely.geometry import LineString

from pipeline import config, rail_gaps as rg


def lines(*xs):
    return np.array([LineString(x) for x in xs], object)


def test_a_missing_line_is_a_gap_and_a_parallel_one_is_not():
    scene = lines([(0, 0), (1000, 0)])
    got = rg.gaps(lines([(0, 10), (1000, 10)], [(0, 200), (1000, 200)]), scene)
    assert [i for i, _ in got] == [1] and got[0][1].length == 1000


def test_added_track_runs_on_to_the_end_of_the_scenes_line():
    # the scene's line ends at x = 1000; OSM's next way starts 30 m before the join, never far from the scene's end
    scene = lines([(0, 0), (1000, 0)])
    track = lines([(500, 5), (1035, 5)], [(1035, 5), (2000, 5)])
    got = rg.gaps(track, scene)
    assert [i for i, _ in got] == [1]
    more = rg.joins(track, scene, got)
    assert len(more) == 1 and more[0][0] == 0
    assert min(x for x, _ in more[0][1].coords) == 1000 and max(x for x, _ in more[0][1].coords) == 1035


def test_track_that_meets_no_added_stretch_is_not_a_join():
    scene = lines([(0, 0), (1000, 0)])
    track = lines([(500, 5), (1035, 5)], [(5000, 5), (6000, 5)])
    assert rg.joins(track, scene, rg.gaps(track, scene)) == []

def _piece(i, x0, h, c, z=None):
    h = np.asarray(h, float)
    x = x0 + 10.0 * np.arange(len(h))
    return {"which": 1, "i": i, "xs": x, "ys": np.zeros(len(h)), "ss": x - x0, "h": h, "z": np.asarray(h if z is None else z, float).copy(),
            "zc": h.copy(), "c": np.asarray(c), "tunnel": np.zeros(len(h), bool)}


def test_settle_lays_a_bridge_between_its_banks():
    from pipeline.rail_gaps import settle
    h, c = [10] * 5 + [4] * 3 + [10] * 5, [0] * 4 + [1] * 5 + [0] * 4
    z = np.where(np.asarray(c) == 1, 20.0, h)
    r = _piece(0, 0, h, c, z)
    assert settle([r], {0}, lambda *a: -np.inf, 6.5) == {"spans": 1, "eased": 0}
    assert np.allclose(r["z"], 10)
    r = _piece(0, 0, h, c, z)                          # a road at 7 m under it: 13.5 m, and down no steeper than the grade
    settle([r], {0}, lambda *a: 7.0, 6.5)
    assert np.allclose(r["z"][4:9], 13.5) and np.abs(np.diff(r["z"])).max() < 10 * config.RAIL_GAP["grade"] + 0.01
    r = _piece(0, 0, h, c, z)                          # a line OpenHistoricalMap has: left as it is
    settle([r], set(), lambda *a: -np.inf, 6.5)
    assert np.allclose(r["z"], z)


def test_settle_draws_a_level_track_level():
    from pipeline.rail_gaps import settle
    # a level track, based on its bank and then on the lower ground: no step in what is drawn
    r = _piece(0, 0, [10] * 3 + [4] * 10, [0] * 2 + [1] * 11, [10] * 13)
    r["zc"] = np.array([10.0] * 7 + [4.0] * 6)
    settle([r], {0}, lambda *a: -np.inf, 6.5)
    drawn = 2 * r["zc"] + (r["z"] - r["zc"])
    assert np.abs(np.diff(drawn)).max() < 2 * 10 * config.RAIL_GAP["grade"] + 0.01 and (r["zc"] <= r["z"] + 1e-9).all()


def test_lines_side_by_side_share_a_base():
    # a deck over low ground: one line starts on its bank, and one merges with it part way
    a, b = _piece(0, 0, [10] + [2] * 9, [1] * 10, [10] * 10), _piece(1, 50, [2] * 5, [1] * 5, [10] * 5)
    b["ys"] = b["ys"] + 8.0
    rg.ease_base([a, b])
    assert np.allclose(a["zc"], 10 - 10 * np.arange(10) * config.RAIL_GAP["grade"])
    assert np.abs(a["zc"][5:] - b["zc"]).max() < 8 * config.RAIL_GAP["grade"] + 0.01
    c = _piece(2, 50, [2] * 5, [1] * 5, [4] * 5)          # one that passes under it keeps its own
    c["ys"] = c["ys"] + 8.0
    rg.ease_base([a, c])
    assert np.allclose(c["zc"], 2)


def test_settle_carries_a_bridge_over_a_link_and_holds_an_end():
    from pipeline.rail_gaps import settle
    a = _piece(0, 0, [10] * 4, [1] * 4, [18] * 4)       # two bridges, and a link of 10 m between them on the ground
    b, d = _piece(1, 30, [10, 10], [0, 0]), _piece(2, 40, [10] * 4, [1] * 4, [18] * 4)
    settle([a, b, d], {0, 1, 2}, lambda *a: -np.inf, 6.5)
    assert b["z"].min() > 17
    e = _piece(0, 0, [6, 8, 10, 10, 10, 10, 10, 10], [0] * 8)
    settle([e], {0}, lambda *a: -np.inf, 6.5)
    assert e["z"][0] > 8 and (e["z"] >= e["h"]).all() and np.allclose(e["z"][4:], 10)

