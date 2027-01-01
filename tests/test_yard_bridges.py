"""Yard tracks on their bridges (pipeline/yard_bridges.py)."""
import numpy as np
from shapely.geometry import LineString

from pipeline import config, yard_bridges as yb

# a siding along y = 0 that crosses a street 30 m wide between banks at 10 m, a track on the ground at each side
WEST, SPAN, EAST = LineString([(-200, 0), (0, 0)]), LineString([(0, 0), (30, 0)]), LineString([(30, 0), (200, 0)])
SC = np.array([WEST, SPAN, EAST], object)
BRIDGE = np.array([False, True, False])
NO = np.zeros(3, bool)


def ground(x, y):
    x = np.asarray(x, float)
    return np.where((x > 0) & (x < 30), 4.0, 10.0)


def _prof(rows, src):
    n = [len(r["xs"]) for r in rows]
    return {"which": np.full(len(rows), 3), "src": np.array(src), "startIndices": np.r_[0, np.cumsum(n)],
            "positions": np.concatenate([np.c_[r["xs"], r["ys"]] for r in rows]).ravel(), "tgz": np.concatenate([r["z"] for r in rows])}


def _layer(lines, bridge):
    n = [len(g.coords) for g in lines]
    return {"startIndices": np.r_[0, np.cumsum(n)], "positions": np.concatenate([np.asarray(g.coords) for g in lines]).ravel(),
            "bridge": np.asarray(bridge, int)}


def test_a_bridge_is_drawn_where_a_drawn_track_meets_it_and_not_otherwise():
    assert yb.drawn(SC, BRIDGE, NO).tolist() == [True, True, True]
    alone = np.array([SPAN, LineString([(0, 50), (30, 50)])], object)
    assert not yb.drawn(alone, np.array([True, True]), np.zeros(2, bool)).any()
    assert not yb.drawn(SC, BRIDGE, np.array([False, True, False]))[1]       # in a tunnel


def test_a_bridge_is_carried_onto_both_banks_and_the_tracks_give_way():
    out = yb.carry(SC, BRIDGE)
    b = config.YARD_BRIDGE_BANK_M
    assert out[1].bounds[0] == -b and out[1].bounds[2] == 30 + b
    assert out[0].bounds[2] == -b and out[2].bounds[0] == 30 + b
    assert sum(g.length for g in out) == sum(g.length for g in SC)


def test_a_bridge_lies_level_over_the_street_between_its_banks():
    out = yb.carry(SC, BRIDGE)
    lines = [np.asarray(g.coords) for g in out]
    r = yb.heights([lines[1]], yb.banked(lines, BRIDGE)[[1]], ground, [], 10.0)[0]
    assert np.allclose(r["z"], 10.0) and r["h"].min() == 4.0
    layer = _layer(out, BRIDGE)
    assert yb.faults(layer, _prof([r], [1]), ground) == []
    assert yb.gaps(SC, BRIDGE, NO, yb.lines_of(layer)[0]) == []


def test_an_end_in_the_air_takes_the_main_lines_height_else_the_other_banks():
    two = np.array([WEST, SPAN], object)
    out = yb.carry(two, BRIDGE[:2])
    lines = [np.asarray(g.coords) for g in out]
    bank = yb.banked(lines, BRIDGE[:2])[[1]]
    low = lambda x, y: np.where(np.asarray(x, float) > 0, 4.0, 10.0)   # noqa: E731
    main = np.array([[30.0, 5.0, 10.6]])
    assert yb.heights([lines[1]], bank, low, [main], 10.0)[0]["z"][-1] == 10.6
    assert yb.heights([lines[1]], bank, low, [], 10.0)[0]["z"][-1] == 10.0


def test_the_check_finds_a_missing_bridge_a_steep_one_and_a_step():
    ground_only = _layer([WEST, EAST], [0, 0])
    assert len(yb.gaps(SC, BRIDGE, NO, yb.lines_of(ground_only)[0])) == 1
    out = yb.carry(SC, BRIDGE)
    layer = _layer(out, BRIDGE)
    r = {"xs": np.array([-15.0, 45.0]), "ys": np.zeros(2), "z": np.array([10.0, 4.0])}
    assert "from end to end" in yb.faults(layer, _prof([r], [1]), ground)[0][3]
    r["z"] = np.array([12.0, 12.0])
    assert "off the track" in yb.faults(layer, _prof([r], [1]), ground)[0][3]
    assert "no height" in yb.faults(layer, _prof([r], [0]), ground)[0][3]
