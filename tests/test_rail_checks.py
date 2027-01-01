"""The rail sanity checks (pipeline/rail_checks.py) on small hand-made cases: one that each check flags and one near it
that it does not."""
import numpy as np

from pipeline import config
from pipeline import rail_checks as kc
from pipeline import road_checks as rc


def line(pts, z=0.0, cls=5, width=5.0, tunnel=False, g=None):
    """A line through `pts` with true heights `z` (a number or one per point); `g` the ground (default: `z`)."""
    p = np.array(pts, float)
    z = np.broadcast_to(np.asarray(z, float), len(p))
    g = z if g is None else np.broadcast_to(np.asarray(g, float), len(p))
    return {"x": p[:, 0], "y": p[:, 1], "z": z, "h": z * rc.EXAG, "g": g,
            "tunnel": np.broadcast_to(tunnel, len(p)), "cls": cls, "width": width}


def world(roads=(), rail=(), kinds=None):
    return rc.World(rc.build_lines(list(roads)), rc.build_lines(list(rail)),
                    rail_kind=None if kinds is None else np.array(kinds))


def n(found):
    return len(found[0])


def test_grade_limit_is_a_railways():
    # a main line's limit is the steepest US standard-gauge main line's grade; a transit line's, a street railway's
    up = [(0, 0), (200, 0)]
    assert n(kc.check_grade(world(rail=[line(up, z=[0, 6])], kinds=[1]))) == 0        # 3%
    assert n(kc.check_grade(world(rail=[line(up, z=[0, 12])], kinds=[1]))) == 1       # 6%
    assert n(kc.check_grade(world(rail=[line(up, z=[0, 12])], kinds=[2]))) == 0       # 6%: a trolley climbs that
    assert config.RAIL_CHECK_GRADE_MAX[1] < config.RAIL_CHECK_GRADE_MAX[2]


def test_jump_in_a_step_and_where_two_pieces_meet():
    drop = line([(0, 0), (50, 0), (55, 0), (105, 0)], z=[12, 12, 4, 4])
    assert n(kc.check_jump(world(rail=[drop]))) == 1
    two = [line([(0, 0), (50, 0)], z=5), line([(50, 0), (100, 0)], z=3)]
    found, _ = kc.check_jump(world(rail=two))
    assert len(found) == 1 and "pieces meet" in found[0]["what"]
    even = [line([(0, 0), (50, 0)], z=5), line([(50, 0), (100, 0)], z=5)]
    assert n(kc.check_jump(world(rail=even))) == 0


def test_a_level_crossing_is_allowed_but_not_with_an_expressway():
    track = line([(0, 0), (100, 0)], z=0)
    street = line([(50, -50), (50, 50)], z=0, cls=5)
    assert n(kc.check_crossing(world([street], [track]))) == 0
    expressway = line([(50, -50), (50, 50)], z=0, cls=1)
    assert n(kc.check_crossing(world([expressway], [track]))) == 1


def test_a_bridge_over_a_road_must_clear_it():
    over = line([(0, 0), (100, 0)], z=7, g=0)
    street = line([(50, -50), (50, 50)], z=0, cls=5)
    assert n(kc.check_crossing(world([street], [over]))) == 0
    low = line([(0, 0), (100, 0)], z=2, g=0)                     # 2 m over the street, off the ground: a collision
    assert n(kc.check_crossing(world([street], [low]))) == 1
    tunnel = line([(0, 0), (100, 0)], z=-1, g=0, tunnel=True)
    assert n(kc.check_crossing(world([street], [tunnel]))) == 0


def test_two_rail_lines_crossing_mid_way_on_one_level_but_not_at_a_switch():
    a = line([(0, 0), (100, 0)], z=5, g=0)
    b = line([(50, -50), (50, 50)], z=5, g=0)
    assert n(kc.check_crossing(world(rail=[a, b]))) == 1
    fork = line([(0, 0), (60, 30)], z=5, g=0)                     # leaves a's end: a switch
    assert n(kc.check_crossing(world(rail=[a, fork]))) == 0


def test_overlap_with_a_road_and_one_track_drawn_twice():
    track = line([(0, 0), (200, 0)], z=0)
    beside = line([(0, 1), (200, 1)], z=0, cls=4, width=10)
    assert n(kc.check_overlap(world([beside], [track]))) == 1
    apart = line([(0, 20), (200, 20)], z=0, cls=4, width=10)
    assert n(kc.check_overlap(world([apart], [track]))) == 0
    trolley = line([(0, 0), (200, 0)], z=0)                      # a transit line along a city street
    assert n(kc.check_overlap(world([beside], [trolley], kinds=[2]))) == 0
    twice = [line([(0, 0), (200, 0)], z=0), line([(0, 0.5), (200, 0.5)], z=0)]
    assert n(kc.check_overlap(world(rail=twice))) == 1


def test_baseline_only_goes_down():
    base = {"grade": {"count": 10}}
    errs, warns = [], []
    kc.ratchet({"grade": 12}, base, errs.append, warns.append)
    assert errs
    errs.clear()
    kc.ratchet({"grade": 8}, base, errs.append, warns.append)
    assert not errs


def test_a_street_under_a_railroads_bridge_needs_room_even_at_one_level():
    import shapely
    bridge = (np.array([shapely.LineString([(40, 0), (60, 0)])], object), np.empty(0, object))
    none = (np.empty(0, object), np.empty(0, object))
    street = line([(50, -50), (50, 50)], z=0, cls=5)
    level = world([street], [line([(0, 0), (100, 0)], z=0)])       # drawn as a level crossing: check_crossing allows it
    assert n(kc.check_crossing(level)) == 0
    assert n(kc.check_underpass(level, bridge)) == 1
    assert n(kc.check_underpass(level, bridge[::-1])) == 1         # the street's bridge over a railroad drawn at grade
    assert n(kc.check_underpass(level, none)) == 0                 # a real level crossing
    assert n(kc.check_underpass(world([street], [line([(0, 0), (100, 0)], z=5, g=0)]), bridge)) == 0


def test_a_line_raised_over_its_own_track_at_grade_is_listed():
    w = world([], [line([(0, 0), (200, 0)], z=6, g=0)])
    m = len(w.rail.x)
    far, near = np.full(m, 9.0), np.zeros(m)
    assert n(kc.check_not_raised(w, (near, far))) == 1             # another track's bridge, 9 m off
    assert n(kc.check_not_raised(w, (near, near))) == 0            # its own bridge
    assert n(kc.check_not_raised(world([], [line([(0, 0), (200, 0)], z=0)]), (near, far))) == 0
