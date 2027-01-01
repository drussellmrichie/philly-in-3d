"""At-grade ramps beside a street (pipeline/ramp_merge.py)."""
import numpy as np
from shapely.geometry import LineString, Point

from pipeline import config
from pipeline.ramp_merge import eased, merge

P = config.RAMP_MERGE


def scene(ramp: LineString, street_w: float = 14.0, ramp_w: float = 6.0):
    street = LineString([(0, -50), (0, 150)])         # a street running north, its strip 7 m each side of x = 0
    geoms = np.array([street, ramp], dtype=object)
    cls = np.array([2, 6])
    width = np.array([street_w, ramp_w])
    return geoms, cls, width


def run(ramp, **kw):
    geoms, cls, width = scene(ramp, **kw)
    return merge(geoms, cls, width, np.zeros(2), np.array([np.nan, 1.2]), np.zeros(2, bool), np.array([10, 20]),
                 structures=[])


def test_ramp_on_the_street_is_moved_beside_it_and_parts_on_its_own_side():
    # leaves the street at (0, 0), runs up its line for 60 m, then bears off west at about 11 degrees
    ramp = LineString([(0, 0), (-2, 60), (-20, 150)])
    new, m, lines = run(ramp)
    assert len(m) == 1 and m.street_segs[0] == [10] and m.street_sides[0] == [1]   # the street's left: west
    g = new[1]
    hr, hs, sh = 3.0, 7.0, 1.2
    # along the merge the ramp's lane lies against the street's edge: its centre hs + hr - sh west of the street's
    for y in (5.0, 30.0, 55.0):
        x = g.intersection(LineString([(-30, y), (0.5, y)]))
        assert abs(x.x + (hs + hr - sh)) < 0.3, (y, x)
    # past the merge the ramp is where it was
    assert g.distance(Point(-20, 150)) < 1e-6
    kinds = set(lines.kind)
    assert "merge line" in kinds and "gore edge" in kinds
    # the line between them is the street's west edge
    ml = lines[lines.kind == "merge line"].geometry.iloc[0]
    assert np.allclose(np.asarray(ml.coords)[:, 0], -hs, atol=1e-6)


def test_ramp_crossing_the_street_is_not_a_merge():
    ramp = LineString([(-40, 40), (40, 60)])
    new, m, _ = run(ramp)
    assert len(m) == 0 and new[1] is not None and new[1].equals(ramp)


def test_ramp_beside_the_street_with_room_is_left():
    ramp = LineString([(-12, 0), (-12, 100)])            # 12 m west: the strips do not overlap
    new, m, _ = run(ramp)
    assert len(m) == 0 and new[1].equals(ramp)


def test_short_overlap_is_not_a_merge():
    ramp = LineString([(0, 0), (-1, P["min_run_m"] - 4), (-60, P["min_run_m"] + 30)])
    _, m, _ = run(ramp)
    assert len(m) == 0


def test_ramp_on_a_structure_is_left():
    ramp = LineString([(0, 0), (-2, 60), (-60, 90)])
    geoms, cls, width = scene(ramp)
    deck = LineString([(-1, -10), (-1, 80)])
    new, m, _ = merge(geoms, cls, width, np.zeros(2), np.array([np.nan, 1.2]), np.zeros(2, bool), np.array([10, 20]),
                      structures=[deck])
    assert len(m) == 0 and new[1].equals(ramp)


def test_a_moved_ramp_comes_back_to_its_line_without_a_hook():
    # the street ends at (0, -50); the ramp starts on it and ends at a ramp that runs on
    ramp = LineString([(0, 0), (-2, 60), (-40, 220)])
    new, m, _ = run(ramp)
    assert len(m) == 1
    c = np.asarray(new[1].coords)
    d = np.diff(c, axis=0)
    turn = np.abs(np.degrees(np.diff(np.unwrap(np.arctan2(d[:, 1], d[:, 0])))))
    assert turn.max() < 20
    assert c[0][0] < -6                                     # leaves from the street's edge, not from its middle


def test_a_ramps_end_on_another_ramp_stays_put():
    ramp = LineString([(0, 0), (-2, 60), (-20, 150)])
    street = LineString([(0, 20), (0, 150)])              # begins 20 m up the ramp
    on = LineString([(-60, -40), (0, 0)])                  # another ramp running into this one's start
    geoms = np.array([street, ramp, on], dtype=object)
    new, m, _ = merge(geoms, np.array([2, 6, 6]), np.array([14.0, 6.0, 6.0]), np.zeros(3), np.array([np.nan, 1.2, 1.2]),
                      np.zeros(3, bool), np.array([10, 20, 30]), structures=[])
    assert len(m) == 1
    assert new[1].distance(Point(0, 0)) < 0.5


def test_the_way_back_starts_at_the_merges_near_end_not_its_far_one():
    # a merge that leaves the ramp's own line at one end and lies 5 m off it at the other: nothing to bring back before it
    g = LineString([(0, 0), (100, 0)])
    moved = {k: np.array([float(k), (k - 60) / 8.0]) for k in range(60, 101)}
    out = eased(g, moved, 101, (), 12.0)
    assert set(out) == set(moved)
