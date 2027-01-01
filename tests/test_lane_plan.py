"""Lanes each way and where they change (pipeline/lane_plan.py), the lines drawn from them (pipeline/markings.py), and the
gores where highways part (pipeline/gores.py)."""
import numpy as np
from shapely.geometry import LineString

from pipeline import config
from pipeline.gores import chevrons, gap, neutral
from pipeline.lane_plan import LEFT, RIGHT, THROUGH, Plan, carriageway, fit, off_links, pair_plan, runs, turns, way_plan
from pipeline.markings import (ARROW, CENTRE, DASHED, SOLID, TURN_EDGE, along_knots, approach, arrow_places, centre_knots,
                               cross_section, directions, facing_places, join_stretches, stripe_places, visible)

S, H = config.MARKINGS_SOURCED, config.MARKINGS_HEURISTIC
OPEN = (False, "")


def test_turn_lanes_are_read_left_to_right():
    assert turns("left|through|") == (LEFT, THROUGH, 0)
    assert turns("left;through|slight_right") == (LEFT | THROUGH, RIGHT)
    assert turns("through|merge_to_left") == (THROUGH, 0)
    assert turns(None) == ()


def test_way_plan_follows_the_segment_not_the_way():
    r = {"lanes": "3", "lanes_forward": "2", "lanes_backward": "1", "turn_lanes_forward": "left|through"}
    p = way_plan(r, True)
    assert (p.fwd, p.back, p.mid, p.turns_fwd) == (2, 1, 0, (LEFT, THROUGH))
    q = way_plan(r, False)
    assert (q.fwd, q.back, q.turns_back) == (1, 2, (LEFT, THROUGH))


def test_a_lane_of_neither_direction_is_the_middle_turning_lane():
    assert way_plan({"lanes": "5", "lanes_forward": "2", "lanes_backward": "2"}, True).mid == 1
    assert way_plan({"lanes": "3", "lanes_both_ways": "1"}, True)[:3] == (1, 1, 1)
    # three lanes and no direction: which way the third runs is not recorded, so nothing is assumed
    assert way_plan({"lanes": "3"}, True) == Plan()


def test_two_one_way_ways_make_one_street():
    a, b = way_plan({"lanes": "2", "oneway": "yes"}, True), way_plan({"lanes": "3", "oneway": "yes"}, False)
    assert pair_plan(a, b)[:3] == (2, 3, 0) == pair_plan(b, a)[:3]
    assert pair_plan(a, a) == Plan()                # both run the same way


def test_lanes_are_cut_to_what_fits_and_the_middle_lane_goes_last():
    assert fit(Plan(2, 2, 1), 9.0, 3.0)[:3] == (1, 1, 1)
    p = fit(Plan(3, 1, 0, (LEFT, THROUGH, 0)), 9.0, 3.0)
    assert p[:3] == (2, 1, 0) and p.turns_fwd == ()  # which lane went is unknown


def test_short_stretches_join_their_neighbours():
    s = np.arange(2.0, 100, 4)
    keys = ["a"] * 12 + ["b"] + ["a"] * 6 + [None] * 2 + ["c"] * 4
    out = runs(keys, s, 100.0, 12.0)
    assert [k for *_, k in out] == ["a", "c"] and out[0][0] == 0 and out[-1][1] == 100 and out[0][1] == out[1][0]


def test_one_roadway_of_a_divided_road_has_a_direction():
    d, one = np.full(20, 1.0), np.ones(20, bool)
    assert carriageway(d, one, np.ones(20, bool)) == "FT" and carriageway(d, one, np.zeros(20, bool)) == "TF"
    assert carriageway(d + 9, one, one) is None                  # the one-way way is another road
    assert carriageway(d, one, np.arange(20) % 2 == 0) is None


def test_the_centre_line_stands_where_the_lanes_put_it():
    # forward traffic keeps right, so two lanes forward and one back put the line left of the middle
    f, k, c0, c1 = directions(-4.5, 4.5, {"fwd": 2, "back": 1, "mid": 0})
    assert (f, k) == (2, 1) and abs(c0 - 1.5) < 1e-9 and c0 == c1
    lines = cross_section(4.5, 4.5, 3, "B", OPEN, OPEN, {"fwd": 2, "back": 1})
    assert [round(ln["off"], 2) for ln in lines if ln["style"] == CENTRE] == [1.5]
    assert [round(ln["off"], 2) for ln in lines if ln["style"] == DASHED] == [-1.5]


def test_a_middle_turning_lane_has_two_edges_facing_out_and_no_centre_line():
    lines = cross_section(4.5, 4.5, 3, "B", OPEN, OPEN, {"fwd": 1, "back": 1, "mid": 1})
    edges = {round(ln["off"], 2): bool(ln.get("rev")) for ln in lines if ln["style"] == TURN_EDGE and ln["kind"] == "centre"}
    # solid is on a path's left: toward the traffic, which lies outside the lane
    assert edges == {1.5: False, -1.5: True} and not any(ln["style"] == CENTRE for ln in lines)
    assert sum(bool(ln.get("facing")) for ln in lines) == 2


def test_arrows_only_in_lanes_that_turn():
    osm = {"lanes": 3, "turns_fwd": (LEFT, THROUGH, THROUGH | RIGHT)}
    lines = cross_section(5.0, 5.0, 3, "FT", OPEN, OPEN, osm)
    arrows = [ln for ln in lines if ln["kind"] == "arrow"]
    assert [ln["style"] for ln in arrows] == [ARROW + LEFT] and arrows[0]["off"] > 3       # the driver's left is the line's left
    back = cross_section(5.0, 5.0, 3, "TF", OPEN, OPEN, {"lanes": 3, "turns_back": (LEFT, 0, 0)})
    assert [ln["off"] < -3 and ln["rev"] for ln in back if ln["kind"] == "arrow"] == [True]
    assert sum(ln["turn"] for ln in lines if ln["kind"] == "lane") == 1                    # the line beside the turning lane


def test_lane_lines_turn_solid_at_a_signal():
    ln = {"dir": 1, "turn": False, "style": DASHED}
    out = approach(ln, 0, 100, 0, 100, (False, True), (False, True))
    assert [(q["style"], a, b) for q, a, b in out] == [(DASHED, 0, 70), (SOLID, 70, 100)]
    assert approach(ln, 0, 100, 0, 100, (True, False), (True, False)) == [(ln, 0, 100)]    # its traffic does not stop there
    turn = {**ln, "turn": True}
    assert approach(turn, 55, 100, 0, 100, (False, False), (False, True))[0][0]["style"] == SOLID


def test_arrow_places():
    (a, b), = arrow_places(1, 60, 100, 0, 100, (False, True))
    assert abs(b - (100 - H["arrow_back_m"])) < 1e-9 and abs(b - a - S["arrow_m"]) < 1e-9
    assert arrow_places(1, 20, 60, 0, 100, (True, True)) == [] == arrow_places(-1, 0, 40, 0, 100, (False, True))
    f, k = facing_places(1, 0, 60), facing_places(-1, 0, 60)
    assert len(f) == len(k) == 1 and f[0][1] < k[0][0]           # each driver comes to the other's arrow second
    assert len(facing_places(1, 0, 200)) == 2 and facing_places(1, 0, 15) == []


def test_lines_run_on_through_stretches_and_the_centre_line_moves_over():
    q = {"kind": "park", "style": SOLID, "off": 3.0, "width": 0.1, "rule": 1}
    assert join_stretches([(0, 40, [q]), (40, 90, [dict(q)])]) == [(q, 0, 90)]
    out = centre_knots([(0, 60, 0.0, 2), (60, 100, 1.5, 3)], 20.0)
    assert out == [[(0, 0.0), (40.0, 0.0), (60, 1.5), (100, 1.5)]]          # over in the stretch with fewer lanes
    g = along_knots(LineString([(0, 0), (100, 0)]), out[0])
    ys = [y for _, y in g.coords]
    assert ys[0] == 0 and abs(ys[-1] - 1.5) < 1e-9 and all(b >= a - 1e-9 for a, b in zip(ys, ys[1:]))


def test_a_stretch_cut_short_by_the_junction_joins_the_next():
    a, b = Plan(1, 1, 1), Plan(2, 2)
    assert visible([(0, 14, b), (14, 100, a)], 10, 95) == [(10, 95, a)]
    assert visible([(0, 40, b), (40, 100, a)], 10, 95) == [(10, 40, b), (40, 95, a)]


def test_a_gore_runs_from_where_the_edges_part_to_where_the_paving_ends():
    x = np.arange(0.0, 100.0)
    a = np.column_stack([x, np.zeros(100)])
    b = np.column_stack([x, 2 - 0.05 * x])           # crosses a at 40 m, then lies to its right
    sep, near = gap(a, b)
    assert sep[10] < 0 < sep[60]
    k0, k1 = neutral(sep, 1.5)
    assert 40 <= k0 <= 48 and 68 <= k1 <= 73
    c = chevrons(a[k0:k1 + 1], b[near][k0:k1 + 1], True)
    assert c and all(q.coords[1][0] < q.coords[0][0] for q in c)          # the point leads, toward the traffic
    assert neutral(np.full(50, 9.0), 1.5) is None


def test_a_painted_median_stands_between_the_lanes():
    assert directions(-8.8, 8.8, {"fwd": 3, "back": 3, "median": True}) == (2, 2, -1.5, 1.5)
    lines = cross_section(9.0, 9.0, 2, "B", OPEN, OPEN, {"fwd": 2, "back": 2, "median": True})
    assert sorted(round(ln["off"], 2) for ln in lines if ln["style"] == CENTRE) == [-1.5, 1.5]
    assert not any(ln["style"] == TURN_EDGE for ln in lines)
    assert len([ln for ln in cross_section(4.0, 4.0, 2, "B", OPEN, OPEN, {"fwd": 2, "back": 2, "median": True}) if ln["style"] == CENTRE]) == 1
    assert len(stripe_places(0, 100, 3.0)) == 6 and len(stripe_places(0, 20, 3.0)) == 3 and stripe_places(0, 8, 3.0) == []


def test_a_ramps_way_is_not_read_where_the_street_has_its_own():
    # a ramp's way lies nearer than the street's over the last two of five samples
    dist = np.array([[1.0, 1.0, 1.0, 3.0, 4.0], [np.inf, 9.0, 5.0, 1.0, 0.5]])
    links, one, with_it = np.array([False, True]), np.array([True, True]), np.ones((2, 5), dtype=bool)
    assert off_links(dist, links, one, with_it)[1].all() and not off_links(dist, links, one, with_it)[0].any()
    # not where the street's way runs against it, nor where no through road lies along the segment
    assert not off_links(dist, links, one, np.array([[False] * 5, [True] * 5])).any()
    assert not off_links(np.array([[1.0, 12.0, 12.0, 12.0, 12.0], [5.0] * 5]), links, one, with_it).any()
