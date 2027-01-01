"""The curb shift keeps a street's pieces meeting where they join, and never folds a line over itself
(network.join_shift, network.unfold_shift, network.vertex_shift)."""
import numpy as np
from shapely.geometry import LineString

from pipeline import config
from pipeline.network import deck_roadway, drawn_widths, fork_shift, join_shift, shift_paths, undo_mains, unfold_shift, vertex_shift


def _drawn(lines, sh, a, b):
    from pipeline.geom import paths
    pos, starts, src = paths(np.array(lines, dtype=object), simplify_m=0.0)
    lens = np.array([g.length for g in lines])
    return shift_paths(pos, starts, sh[src], vertex_shift(pos, starts, src, sh, a, b, lens)).reshape(-1, 2), starts


def test_two_pieces_of_one_street_meet_at_their_join():
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)])]
    sh = np.array([3.0, -1.0])
    a, b, joins = join_shift(lines, np.array(["MAIN ST", "MAIN ST"]), sh, np.zeros(2, bool))
    assert joins == 1 and b[0] == a[1] == 1.0
    xy, st = _drawn(lines, sh, a, b)
    assert np.allclose(xy[st[1] - 1], xy[st[1]])                 # the first's end is the second's start


def test_a_piece_digitized_the_other_way_meets_on_the_same_side():
    lines = [LineString([(0, 0), (100, 0)]), LineString([(200, 0), (100, 0)])]   # the second runs west
    sh = np.array([3.0, -3.0])                                                     # both 3 m north
    a, b, joins = join_shift(lines, np.array(["A", "A"]), sh, np.zeros(2, bool))
    assert joins == 0 or (b[0] == 3.0 and b[1] == -3.0)        # already meeting: nothing to blend
    xy, st = _drawn(lines, sh, a, b)
    assert np.allclose(xy[st[1] - 1], xy[st[2] - 1])


def test_a_fixed_piece_keeps_its_place_and_the_street_comes_to_it():
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)])]
    sh = np.array([4.0, 0.0])
    a, b, _ = join_shift(lines, np.array(["A", "A"]), sh, np.array([False, True]))
    assert b[0] == 0.0 and a[1] == 0.0
    xy, _ = _drawn(lines, sh, a, b)
    assert np.allclose(xy[1], [100, 0]) and np.allclose(xy[0], [0, 4])


def test_a_cross_street_of_another_name_is_not_joined():
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)])]
    a, b, joins = join_shift(lines, np.array(["A", "B"]), np.array([3.0, -1.0]), np.zeros(2, bool))
    assert joins == 0 and b[0] == 3.0 and a[1] == -1.0


def test_a_narrow_loop_is_not_shifted_over_itself():
    t = np.linspace(0, 2 * np.pi * 0.9, 40)
    loop = LineString(np.column_stack([6 * np.cos(t), 6 * np.sin(t)]))   # a loop street 12 m across, anticlockwise
    sh, a, b = np.array([8.0]), np.array([8.0]), np.array([8.0])        # 8 m to the left: into the loop's inside
    cut = unfold_shift([loop], sh, a, b)
    assert cut == 1 and abs(sh[0]) < 8.0
    xy, _ = _drawn([loop], sh, a, b)
    assert LineString(xy).is_simple


def test_a_forks_branches_leave_from_their_side_of_the_trunk():
    from pipeline.network import fork_shift
    lines = [LineString([(0, 0), (100, 0)]),                  # the trunk, 20 m wide, east to the node
             LineString([(100, 0), (200, 30)]),               # a branch bearing left, 6 m
             LineString([(200, -5), (100, 0)])]               # a branch bearing right, 10 m, digitized toward the node
    width = np.array([20.0, 6.0, 10.0])
    a, b, blend = np.zeros(3), np.zeros(3), np.full(3, np.nan)
    rows = fork_shift(lines, np.array([6, 6, 6]), width, a, b, blend)
    assert len(rows) == 1 and rows[0]["branches"] == [1, 2]
    assert a[1] == 7.0                                         # left edge on the trunk's: 10 - 3
    assert b[2] == 5.0                                         # right edge on the trunk's: 10 - 5, left of its own way west
    xy, st = _drawn(lines, np.zeros(3), a, b)
    assert abs(np.hypot(*(xy[st[1]] - [100, 0])) - 7) < 1e-3 and xy[st[1]][1] > 6   # 7 m off the node, to the left
                                                               # (square to the branch's own line)
    assert abs(np.hypot(*(xy[st[3] - 1] - [100, 0])) - 5) < 1e-3 and xy[st[3] - 1][1] < -4.9   # 5 m off, to the right


def test_one_road_running_on_narrower_is_not_a_fork():
    from pipeline.network import fork_shift
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)])]
    a, b = np.zeros(2), np.zeros(2)
    assert fork_shift(lines, np.array([1, 1]), np.array([22.0, 14.6]), a, b, np.full(2, np.nan)) == []


def test_an_expressways_two_carriageways_on_one_line_are_set_side_by_side():
    import geopandas as gpd
    from pipeline.geom import to_scene_xy  # noqa: F401  (the pair rule reads lon/lat and works in scene metres)
    from pipeline.network import _HW_PAIRS, highway_apart
    line = LineString([(-75.20, 39.890), (-75.20, 39.900)])
    keep = gpd.GeoDataFrame({"class": [1, 1], "oneway": ["FT", "TF"], "stname": ["NB I-95", "SB I-95"]},
                            geometry=[line, line], crs=4326)
    _HW_PAIRS.clear()
    shift, apart, same = highway_apart(keep, np.array([14.0, 12.0]))
    assert same == 1 and apart == 0
    assert shift[0] == -7.0 and shift[1] == 6.0        # NB to its right (east), SB to its right of travel (west)


def test_an_expressways_overlapping_carriageways_are_moved_apart():
    import geopandas as gpd
    from pipeline.network import _HW_PAIRS, highway_apart
    dlon = 10 / (111320 * np.cos(np.radians(39.895)))                # about 10 m east
    nb = LineString([(-75.20 + dlon, 39.890), (-75.20 + dlon, 39.900)])  # NB, east of SB, both digitized north
    sb = LineString([(-75.20, 39.890), (-75.20, 39.900)])
    keep = gpd.GeoDataFrame({"class": [1, 1], "oneway": ["FT", "TF"], "stname": ["NB I-95", "SB I-95"]},
                            geometry=[nb, sb], crs=4326)
    _HW_PAIRS.clear()
    shift, apart, same = highway_apart(keep, np.array([14.0, 14.0]))
    assert apart == 1 and same == 0
    assert shift[0] < -1.5 and shift[1] > 1.5                 # NB moves east (its right), SB west (left of its line)
    assert abs(shift[0] + shift[1]) < 1e-6


def test_the_main_line_runs_on_past_a_ramp_and_only_the_ramp_moves():
    from pipeline.network import fork_shift
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)]), LineString([(100, 0), (200, -30)])]
    a, b, blend = np.zeros(3), np.zeros(3), np.full(3, np.nan)
    rows = fork_shift(lines, np.array([1, 1, 6]), np.array([14.6, 14.6, 6.0]), a, b, blend,
                      names=np.array(["I-95", "I-95", "I-95 RAMP"]))
    assert rows[0]["moved"] == [2]
    assert a[1] == 0.0 and abs(a[2] + 4.3) < 1e-9              # the ramp to the trunk's right edge: 7.3 - 3


def test_where_a_lane_leaves_with_the_ramp_the_ramp_leaves_from_beside_the_main_line():
    # the trunk is the main line's lanes and the ramp's (Vine Street at 17th): the main line runs on along the trunk's far
    # edge, its lanes in line, and the ramp starts beside its other edge, not over its lanes
    from pipeline.network import fork_shift
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)]), LineString([(100, 0), (200, -30)])]
    a, b, blend = np.zeros(3), np.zeros(3), np.full(3, np.nan)
    rows = fork_shift(lines, np.array([1, 1, 6]), np.array([18.0, 14.6, 6.0]), a, b, blend,
                      names=np.array(["I-95", "I-95", "I-95 RAMP"]))
    assert rows[0]["moved"] == [2]
    assert abs(a[1] - 1.7) < 1e-9 and abs(a[2] - 1.7 + 10.3) < 1e-9      # 9 - 7.3 left; 7.3 + 3 to the main line's right


def test_a_streets_branches_lie_side_by_side_across_it():
    # North 6th Street at the Vine Street Expressway's ramp: a 25 m street parts into a 14 m one and a 13 m ramp
    from pipeline.network import fork_shift
    lines = [LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)]), LineString([(100, 0), (200, -30)])]
    args = np.array([2, 2, 6]), np.array([25.0, 14.0, 13.0])
    a, b, blend = np.zeros(3), np.zeros(3), np.full(3, np.nan)
    rows = fork_shift(lines, *args, a, b, blend)
    assert rows[0]["moved"] == [1, 2] and a.tolist() == [0.0, 5.5, -6.0] and b.tolist() == [0.0, 0.0, 0.0]
    # a two-way street that goes on two-way keeps its place, so its yellow line runs straight on (Aramingo Avenue)
    a, b = np.zeros(3), np.zeros(3)
    assert fork_shift(lines, *args, a, b, blend, two_way=np.array([True, True, False]))[0]["moved"] == [2]
    assert a.tolist() == [0.0, 0.0, -6.0]
    # one on a bridge's deck keeps its line, and a road across the node makes it no fork
    a, b = np.zeros(3), np.zeros(3)
    assert fork_shift(lines, *args, a, b, blend, still=np.array([False, True, False]))[0]["moved"] == [2]
    across = lines + [LineString([(100, 0), (100, 80)])]
    assert fork_shift(across, np.array([2, 2, 6, 5]), np.array([25.0, 14.0, 13.0, 8.0]), np.zeros(4), np.zeros(4),
                      np.full(4, np.nan)) == []


def test_a_street_ending_at_the_city_limit_on_a_bridge_runs_on_to_the_far_bank():
    import shapely
    from pipeline.network import bridges_past_limits
    city = shapely.box(-1000, -1000, 0, 1000)                      # the limit runs down the river at x = 0
    street = LineString([(-200, 0), (0, 0)])
    bridge = LineString([(-40, 0.5), (60, 0.5)])                    # OSM's bridge, bank to bank
    out, rows = bridges_past_limits(np.array([street], dtype=object), np.array([3]), city, [bridge])
    assert len(rows) == 1 and abs(out[0].coords[-1][0] - 60) < 1e-6
    # a street that goes on (another segment shares its end), or a bridge running across it, is left
    other = LineString([(0, 0), (0, 100)])
    out, rows = bridges_past_limits(np.array([street, other], dtype=object), np.array([3, 3]), city, [bridge])
    assert rows == []
    across = LineString([(0, -50), (0, 50)])
    out, rows = bridges_past_limits(np.array([street], dtype=object), np.array([3]), city, [across])
    assert rows == []


def test_a_forks_shift_is_let_go_as_soon_as_the_ramps_own_line_is_clear():
    from pipeline.network import fork_shift, tighten_forks
    trunk, main = LineString([(-200, 0), (0, 0)]), LineString([(0, 0), (400, 0)])
    names = np.array(["I-95", "I-95", "I-95 RAMP", "OTHER RAMP"])
    cls, width, F = np.array([1, 1, 6, 6]), np.array([18.0, 14.6, 6.0, 6.0]), config.FORK_SHIFT

    def blend_of(ramp, other=LineString([(0, 500), (400, 500)])):
        lines = np.array([trunk, main, ramp, other], dtype=object)
        sh, a, b, bl = np.zeros(4), np.zeros(4), np.zeros(4), np.full(4, np.nan)
        forks = fork_shift(lines, cls, width, a, b, bl, sh, names)
        assert forks[0]["moved"] == [2] and bl[2] == F["blend_m"]
        tighten_forks(lines, cls, width, sh, a, b, bl, forks)
        return bl[2]

    sharp = LineString([(0, 0), (300, -150)])                    # bears away at about 27 degrees
    assert F["blend_min_m"] <= blend_of(sharp) < F["blend_m"]
    assert blend_of(LineString([(0, 0), (300, -6)])) == F["blend_m"]      # its own line never clears the lanes
    # another ramp on its own line's other side: coming back sooner would lay it over that one
    assert blend_of(sharp, LineString([(0, 4), (300, -146)])) > blend_of(sharp)


def gentle(lines, cls, width, a, b, forks, nodes, blend=20.0):
    from pipeline.network import gentle_forks
    n = len(lines)
    sh, bl = np.zeros(n), np.full(n, blend)
    a, b = np.array(a, float), np.array(b, float)
    out = gentle_forks(np.array(lines, dtype=object), np.array(cls), np.array(width, float), sh, a, b, bl, np.zeros(n), np.zeros(n), forks, nodes)
    return out, sh, a, b, bl


def test_a_branch_eases_over_the_length_its_speed_asks_or_moves_less():
    long, short = LineString([(0, 0), (400, 0)]).segmentize(5.0), LineString([(0, 0), (40, 0)]).segmentize(5.0)
    fork = [{"moved": [0], "ends": {0: 0}, "curbs": {}}]                    # a street's fork: a highway's has no curbs
    (longer, less), _, a, _, bl = gentle([long], [2], [8.0], [4.0], [0.0], fork, [(1, 2)])
    assert (longer, less) == (1, 0) and a[0] == 4.0 and bl[0] > 50          # room to ease: it goes all the way, gently
    (longer, less), _, a, _, _ = gentle([short], [2], [8.0], [4.0], [0.0], fork, [(1, 2)])
    assert (longer, less) == (0, 1) and a[0] < 2.0                          # no room: it moves less


def test_an_expressways_ramp_keeps_its_move_however_short_it_is():
    short = LineString([(0, 0), (40, 0)]).segmentize(5.0)
    _, _, a, _, _ = gentle([short], [6], [6.0], [4.0], [0.0], [{"moved": [0], "ends": {0: 0}}], [(1, 2)])
    assert a[0] == 4.0                                                      # any less and it would leave from the lanes


def test_a_main_line_does_not_move_over_the_other_carriageway():
    main, other = LineString([(0, 0), (600, 0)]).segmentize(5.0), LineString([(600, 12), (0, 12)]).segmentize(5.0)
    fork = [{"moved": [2], "main": [0], "ends": {0: 0, 2: 0}}]
    ramp = LineString([(0, 0), (300, -60)]).segmentize(5.0)
    (_, less), _, a, _, bl = gentle([main, other, ramp], [1, 1, 6], [11.0, 11.0, 6.0], [3.0, 0, -5.0], [0, 0, 0], fork,
                                   [(1, 2), (3, 4), (1, 5)], blend=120.0)
    assert less >= 1 and a[0] == 0.0 and a[2] <= -5.0                       # the main line stays, and the ramp moves out with it
    assert bl[2] <= config.FORK_SHIFT["blend_m"]                            # and is let go afresh from where it now leaves


def test_a_bridge_streets_roadway_and_sidewalks_fill_its_deck():
    # the forks beside a bridge are laid out on this width, the one drawn, and not on the width rule's
    lo, hi = config.SIDEWALK_RANGE_M
    road, walk = deck_roadway(np.array([8.0, 16.0, 60.0]))
    assert np.allclose(road + 2 * walk, [8.0, 16.0, 60.0])
    assert (walk >= lo).all() and (walk <= hi).all() and walk[2] == hi


def test_a_fork_is_laid_out_on_the_widths_drawn():
    # a 14.6 m expressway measured by hand at 12 m: its main line moves half the drawn change of width, not half the rule's
    w = drawn_widths(np.array([12.0, 10.9, 8.0, 14.0]), np.array([20.0, np.nan, np.nan, 12.0]), np.array([1, 1, 6, 3]))
    assert w[0] == 12.0 and w[1] == 10.9 and w[2] == 8.0 and np.isclose(w[3], deck_roadway(np.array([12.0]))[0][0])
    lines = [LineString([(-100, 0), (0, 0)]), LineString([(0, 0), (100, 0)]), LineString([(0, 0), (100, -30)])]
    a, b, bl = np.zeros(3), np.zeros(3), np.full(3, 120.0)
    fork_shift(np.array(lines, dtype=object), np.array([1, 1, 6]), w[:3], a, b, bl, np.zeros(3), np.array(["X", "X", "RAMP"]))
    assert np.isclose(abs(a[1]), 0.55)


def test_heights_are_taken_with_the_main_line_on_its_own_line_and_the_ramp_beside_it():
    lines = [LineString([(-100, 0), (0, 0)]), LineString([(0, 0), (100, 0)]), LineString([(0, 0), (100, -30)])]
    a, b, bl = np.zeros(3), np.zeros(3), np.full(3, 120.0)
    forks = fork_shift(np.array(lines, dtype=object), np.array([1, 1, 6]), np.array([14.6, 10.9, 6.0]), a, b, bl, np.zeros(3),
                       np.array(["X", "X", "RAMP"]))
    assert np.isclose(a[1], 1.85)                                           # the main line went to the trunk's far edge
    a1, b1, _ = undo_mains(forks, a, b, (np.zeros(3), np.zeros(3)), np.full(3, 120.0))
    assert a1[1] == 0.0 and np.isclose(a1[2], a[2] - 1.85) and a1[2] < 0


def test_a_street_at_a_tunnels_mouth_keeps_its_line():
    from pipeline.network import at_tunnel_mouth
    lines = [LineString([(0, 0), (50, 0)]), LineString([(50, 6), (90, 6)]), None]
    assert at_tunnel_mouth(lines, [LineString([(51, 0), (200, 0)])]).tolist() == [True, False, False]
    assert not at_tunnel_mouth(lines, []).any()
