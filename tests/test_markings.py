"""The road markings' cross-section rules (pipeline/markings.py; docs/road_markings.md)."""
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
from shapely.geometry import LineString

from pipeline import config, markings
from pipeline.markings import (BUFFER_PARKED, CENTRE, DASHED, RED, SHARROW, SOLID, YELLOW, Side, bike_style, cross_section,
                               highway_section, lane_count, side_band, symbol_start)

S, H = config.MARKINGS_SOURCED, config.MARKINGS_HEURISTIC


def kinds(lines):
    return sorted(ln["kind"] for ln in lines)


def test_side_band_order():
    assert side_band(True, "") == [("park", S["parking_lane_m"])]
    assert [k for k, _ in side_band(True, "painted")] == ["park", "bike"]        # the lane between cars and traffic
    assert [k for k, _ in side_band(True, "separated")] == ["bike", "buffer", "park"]   # the lane at the curb
    assert [k for k, _ in side_band(True, "bus")] == ["bus"]


def test_a_bike_lane_that_took_the_parking_lies_at_the_curb():
    r = SimpleNamespace(parking=True, parking_sq=False, bike="painted", bike_two_way=False, bike_rev=False, bike_centre=False,
                        bike_dotted=False, sharrow=False)
    assert [k for k, _ in side_band(*markings.side_of(r))] == ["bike"]


def test_lane_count_osm_capped_by_width():
    assert lane_count(7.0, None) == 2
    assert lane_count(7.0, 4) == 2           # four lanes do not fit in 7 m
    assert lane_count(7.0, 1) == 1
    assert lane_count(2.0, None) == 1


def test_narrow_one_way_local_has_no_lines():
    # a 26 ft one-way rowhouse street, parking one side
    assert cross_section(4.0, 4.0, 5, "FT", (True, ""), (False, ""), None) == []


def test_two_way_arterial_gets_centre_and_lanes():
    lines = cross_section(9.0, 9.0, 2, "B", (True, ""), (True, ""), {"lanes": 4})
    centre = [ln for ln in lines if ln["style"] == CENTRE]
    assert len(centre) == 1 and abs(centre[0]["off"]) < 1e-9 and centre[0]["rule"] == 1
    assert sum(ln["style"] == DASHED for ln in lines) == 2              # one lane line each way
    assert sum(ln["kind"] == "park" for ln in lines) == 2               # parking edges, arterials only


def test_two_way_local_needs_room_for_a_centre_line():
    assert not any(ln["kind"] == "centre" for ln in cross_section(3.0, 3.0, 5, "B", (False, ""), (False, ""), None))
    assert any(ln["kind"] == "centre" for ln in cross_section(4.0, 4.0, 5, "B", (False, ""), (False, ""), None))


def test_painted_bike_lane_is_recorded_and_lies_between_parking_and_traffic():
    lines = cross_section(6.0, 6.0, 4, "FT", (True, "painted"), (True, ""), None)
    (bike,) = [ln for ln in lines if ln["kind"] == "bike"]
    assert bike["rule"] == 0 and bike["style"] == bike_style(True, True)      # a line toward the cars and the traffic
    assert abs(bike["off"] - (6.0 - S["parking_lane_m"] - S["bike_lane_m"] / 2)) < 1e-9
    assert abs(bike["width"] - S["bike_lane_m"] - S["line_m"]) < 1e-9         # its edge lines straddle its edges


def test_a_bike_lanes_line_is_on_its_riders_traffic_side():
    # drawn northward, riders keep right: the traffic is on every rider's left, whichever side of the street
    right = Side(False, "painted")
    left = Side(False, "painted", rev=True)
    lines = [ln for ln in cross_section(8.0, 8.0, 4, "B", left, right, None) if ln["kind"] == "bike"]
    assert [ln["style"] for ln in lines] == [bike_style(True, False)] * 2
    assert [ln["rev"] for ln in lines] == [True, False]
    # against the traffic (30th Street), the traffic is on the riders' right
    contra = Side(False, "painted", rev=True)
    (ln,) = [ln for ln in cross_section(6.0, 6.0, 4, "TF", Side(False), contra, None) if ln["kind"] == "bike"]
    assert ln["style"] == bike_style(False, True) and ln["rev"]


def test_a_two_way_track_takes_its_own_width():
    band = side_band(*Side(True, "separated", two_way=True))
    assert band == [("bike", S["bike_two_way_m"]), ("buffer", H["buffer_m"]), ("park", S["parking_lane_m"])]
    lines = cross_section(9.0, 9.0, 3, "B", Side(False), Side(True, "separated", two_way=True), None)
    bike = next(ln for ln in lines if ln["kind"] == "bike")
    assert bike["style"] == bike_style(True, False, two_way=True)
    assert abs(bike["off"] + 9.0 - S["bike_two_way_m"] / 2) < 1e-9
    assert next(ln for ln in lines if ln["kind"] == "buffer")["style"] == BUFFER_PARKED


def test_lanes_beside_the_middle_leave_the_curb_to_the_parked_cars():
    side = dict(parking=True, bike="separated", centre=True)
    lines = cross_section(11.0, 11.0, 4, "B", Side(**side, rev=True), Side(**side), {"lanes": 2})
    bike = [ln["off"] for ln in lines if ln["kind"] == "bike" and ln["width"] > 1]
    assert max(map(abs, bike)) < 2.0 and sum(bike) == 0
    assert not any(ln["kind"] == "buffer" for ln in lines)


def test_sharrows_are_by_rule_in_the_right_hand_lane_clear_of_parked_cars():
    s = Side(True, sharrow=True)
    lines = [ln for ln in cross_section(6.0, 6.0, 4, "B", s._replace(rev=True), s, None) if ln["kind"] == "sharrow"]
    assert [ln["style"] for ln in lines] == [SHARROW] * 2 and all(ln["rule"] == 1 for ln in lines)
    for ln in lines:
        assert 6.0 - abs(ln["off"]) >= S["parking_lane_m"] + S["sharrow_clear_m"] - 1e-6     # MUTCD: 11 ft from the curb


def test_no_symbol_is_cut_by_the_end_of_its_path():
    size, every = H["bike_symbol_m"], H["bike_symbol_every_m"]
    for length in [6.0, 13.0, 20.0, 75.0, 84.0, 88.0, 130.0, 160.0, 163.0, 400.0]:
        a = symbol_start(length, bike_style(True, False))
        at = [k * every for k in range(-1, 9) if k * every + size > a and k * every < a + length]
        assert all(a <= t and t + size <= a + length + 1e-6 for t in at), length
        assert len(at) >= (length > 14)


def test_the_apps_symbol_spacing_is_the_pipelines():
    ts = (Path(__file__).parents[1] / "app" / "src" / "scene" / "look" / "markings.ts").read_text(encoding="utf-8")
    assert "SYMBOL_EVERY_M = 250 * FT" in ts
    assert H["bike_symbol_every_m"] == S["sharrow_every_m"] == 250 * config.FT_TO_M


def test_osm_lane_markings_no_leaves_only_recorded_lines():
    lines = cross_section(9.0, 9.0, 2, "B", (True, "painted"), (True, ""), {"markings": "no"})
    assert set(kinds(lines)) == {"bike"}


def test_bus_lane_takes_the_right_hand_lane_and_red_fill():
    lines = cross_section(6.0, 6.0, 2, "FT", (False, ""), (False, ""), {"lanes": 3, "bus_fwd": True})
    red = [ln for ln in lines if ln["style"] == RED]
    bus = [ln for ln in lines if ln["kind"] == "bus" and ln["style"] == SOLID]
    assert len(red) == 1 and len(bus) == 1
    assert red[0]["off"] < 0 and bus[0]["off"] < 0                     # forward traffic keeps right


def test_split_carriageway_draws_centre_once_on_the_middle():
    a = cross_section(2.0, 8.0, 2, "FT", (False, ""), (True, ""), None, middle=1, centre_on_middle=True)
    b = cross_section(2.0, 8.0, 2, "TF", (False, ""), (True, ""), None, middle=1, centre_on_middle=False)
    assert [ln["off"] for ln in a if ln["kind"] == "centre"] == [2.0]
    assert not any(ln["kind"] == "centre" for ln in b)
    assert not any(ln["kind"] == "park" and ln["off"] > 0 for ln in a)   # nothing against the middle


def test_highway_one_way_has_a_yellow_left_edge_and_recorded_lanes():
    lines = highway_section(12.0, 1, "FT", {"lanes": 3})
    edges = sorted((ln["off"], ln["style"]) for ln in lines if ln["kind"] == "edge")
    assert edges == [(-5.7, SOLID), (5.7, YELLOW)]                 # the driver's left is left of the digitized direction
    lanes = [ln for ln in lines if ln["style"] == DASHED]
    assert len(lanes) == 2 and all(ln["rule"] == 0 for ln in lanes)
    assert all(ln["rule"] == 0 for ln in lines if ln["kind"] == "edge")   # required on an expressway (MUTCD 3B.07)


def test_highway_lanes_by_rule_and_ramp_edges_by_rule():
    lines = highway_section(12.0, 6, "TF", None)
    assert [ln["style"] for ln in lines if ln["off"] < -5] == [YELLOW]    # TF: the driver's left is the right side
    lanes = [ln for ln in lines if ln["style"] == DASHED]
    assert len(lanes) == 2 and all(ln["rule"] == 1 for ln in lanes)       # 11.4 m over 12 ft: three lanes
    assert all(ln["rule"] == 1 for ln in lines)


def test_highway_two_way_has_a_centre_line():
    lines = highway_section(14.0, 1, "B", {"lanes": 4})
    assert sum(ln["style"] == CENTRE for ln in lines) == 1
    assert sum(ln["style"] == DASHED for ln in lines) == 2


def _band(x, y0, y1, seg, osm, node, style=6, rule=0):
    from shapely.geometry import LineString
    return {"geom": LineString([(x, y0), (x, y1)]), "osm": osm, "node": node,
            "rec": (style, 3.0, 1930.0, 0, rule, "crosswalk", 9999.0, seg)}


def test_merge_crosswalks_keeps_one_band_per_crossing_and_prefers_the_record():
    from pipeline.markings import merge_crosswalks
    names = ["WASHINGTON AVE", "WASHINGTON AVE", "PASSYUNK AVE"]
    cands = [
        _band(0.0, -10, 10, 0, False, 1, style=7, rule=1),   # by rule at a signal
        _band(4.0, -10, 10, 1, True, 2),                      # OSM, 4 m along at a nearby node: the same crossing
        _band(30.0, -10, 10, 0, True, 1),                     # the far side of the junction: a crossing of its own
        _band(2.0, -4, 4, 2, True, 1),                        # another street's band: never merged
        _band(0.0, 25, 45, 1, True, 3),                       # in line across the twin carriageway: its own
    ]
    kept, dropped = merge_crosswalks(cands, names, gap_m=3.0)
    assert len(kept) == 4 and cands[0] not in kept and cands[1] in kept
    assert dropped["nearby nodes"] == 1 and dropped["crossings"] == 1


def test_mid_block_osm_crossing_near_a_junction_band_is_that_crossing():
    from pipeline.markings import merge_crosswalks
    names = ["WASHINGTON AVE"]
    cands = [_band(0.0, -10, 10, 0, True, 1), _band(8.0, -10, 10, 0, True, -1), _band(30.0, -10, 10, 0, True, -1)]
    kept, dropped = merge_crosswalks(cands, names, gap_m=3.0)
    assert kept == [cands[0], cands[2]] and dropped["mid-block"] == 1


def test_osm_crossing_way_through_a_node_is_one_record():
    import geopandas as gpd
    from shapely.geometry import LineString, Point
    from pipeline.markings import one_record_per_crossing
    cx = gpd.GeoDataFrame({"osm_id": [1, 2, 3], "kind": ["node", "way", "way"],
                           "crossing": [None, "marked", "marked"], "markings": [None, "zebra", "lines"]},
                          geometry=[Point(-75.0, 40.0), LineString([(-75.0001, 40.0), (-74.9999, 40.0)]),
                                    LineString([(-75.01, 40.0), (-75.0098, 40.0)])], crs=4326)
    out, folded = one_record_per_crossing(cx)
    assert folded == 1 and list(out.osm_id) == [1, 3]
    assert out.crossing[0] == "marked" and out.markings[0] == "zebra"


def test_a_record_that_states_its_markings_wins_over_an_untagged_one():
    from pipeline.markings import merge_crosswalks
    untagged = dict(_band(0.0, -10, 10, 0, True, 1, style=7), tagged=False)
    zebra = dict(_band(5.0, -6, 6, 0, True, -1), tagged=True)
    kept, _ = merge_crosswalks([untagged, zebra], ["REED ST"], gap_m=3.0)
    assert kept == [zebra]


def test_a_crossing_way_keeps_its_line_on_the_node_it_folds_into():
    import geopandas as gpd
    from shapely.geometry import LineString, Point
    from pipeline.markings import one_record_per_crossing
    way = LineString([(-75.0001, 40.0), (-74.9999, 40.0)])
    alone = LineString([(-75.01, 40.0), (-75.0098, 40.0)])
    cx = gpd.GeoDataFrame({"osm_id": [1, 2, 3, 4], "kind": ["node", "way", "way", "node"],
                           "crossing": [None, "marked", "marked", "marked"], "markings": [None, "zebra", "lines", None]},
                          geometry=[Point(-75.0, 40.0), way, alone, Point(-75.02, 40.0)], crs=4326)
    out, _ = one_record_per_crossing(cx)
    assert out.line[0].equals(way) and out.line[1].equals(alone) and out.line[2] is None


def test_way_band_is_the_way_clipped_to_the_drawn_roadway_a_piece_each_side_of_a_median():
    from shapely.geometry import LineString, box
    from pipeline.markings import way_band
    road = box(-50, 0, 50, 8).union(box(-50, 12, 50, 20))          # two carriageways, a 4 m median between
    skew = LineString([(-3, -3), (3, 23)])                           # a skewed crossing from sidewalk to sidewalk
    parts = way_band(skew, road)
    assert len(parts) == 2
    assert all(0 - 1e-6 <= min(y for _, y in q.coords) and max(y for _, y in q.coords) <= 20 + 1e-6 for q in parts)
    assert way_band(LineString([(60, 0), (60, 20)]), road) == []                     # off the drawn road
    assert way_band(LineString([(49.5, -1), (51, 1)]), road) == []                   # grazes a corner: too short


def test_band_reach_is_the_far_edge_of_a_skewed_band_along_the_leg():
    from shapely.geometry import LineString
    from pipeline.markings import band_reach
    leg = LineString([(0, 0), (100, 0)])                             # end 0 at the junction, x = 0
    band = [LineString([(6, -5), (12, 5)])]                          # skewed across the leg's 10 m
    assert abs(band_reach(band, leg, 5.0, 0) - (12 + H["crosswalk_m"] / 2)) < 1e-6
    back = [LineString([(88, -5), (94, 5)])]
    assert abs(band_reach(back, leg, 5.0, 1) - (88 - H["crosswalk_m"] / 2)) < 1e-6
    assert band_reach([LineString([(-20, 30), (-10, 30)])], leg, 5.0, 0) is None      # over another street


def test_a_band_by_rule_yields_to_an_osm_crossing_farther_out_on_its_leg_only():
    import shapely
    from shapely.geometry import LineString, Point
    from pipeline.markings import osm_on_leg
    leg = LineString([(0, 0), (100, 0)])                             # the junction at x = 0
    out = [Point(20, 0)]                                              # the leg's crossing, set back 20 m
    corner = [Point(1, 8)]                                            # the cross street's crossing at the corner
    far = [Point(60, 0)]                                              # a mid-block crossing
    for pts, want in ((out, True), (corner, False), (far, False)):
        assert osm_on_leg(leg, 0, 6.0, 5.0, 5.0, shapely.STRtree(pts), pts) is want
    assert osm_on_leg(leg, 1, 94.0, 5.0, 5.0, shapely.STRtree([Point(80, 0)]), [Point(80, 0)]) is True


def test_highway_lanes_from_their_width_stand_between_the_shoulders():
    # four OSM lanes at 12 ft plus 1.8 m shoulders (network.highway_lanes): edge lines at the shoulders' inner edges
    lane = config.STREET_LANES["lane_m"]
    w = 4 * lane + 2 * 1.8
    lines = highway_section(w, 1, "FT", {"lanes": 4}, shoulder=1.8)
    edges = sorted(ln["off"] for ln in lines if ln["kind"] == "edge")
    assert abs(edges[1] - edges[0] - 4 * lane) < 1e-6
    offs = sorted([ln["off"] for ln in lines if ln["style"] == DASHED])
    assert len(offs) == 3 and all(abs(b - a - lane) < 1e-6 for a, b in zip(offs, offs[1:]))


def test_a_separated_lane_and_its_buffer_share_one_line():
    left = Side(True, "separated")
    lines = cross_section(8.0, 8.0, 3, "FT", left, Side(False, ""), None)
    lane = next(ln for ln in lines if ln["kind"] == "bike")
    buffer = next(ln for ln in lines if ln["kind"] == "buffer")
    assert abs((lane["off"] - lane["width"] / 2) - (buffer["off"] + buffer["width"] / 2) + S["line_m"]) < 1e-9


def test_the_shift_runs_straight_between_the_drawn_roads_vertices():
    """The roads layer moves a path's vertices only: on a ramp with two of them the strip slides over its whole length,
    and the paint with it."""
    pos, starts, src = np.array([0, 0, 200, 0, 0, 50, 100, 50, 200, 50], float), np.array([0, 2, 5]), np.array([0, 1])
    turns = markings.strip_turns(pos, starts, src, np.array([10.0, 0.0, 6.0, 0.0, 0.0]), np.array([200.0, 200.0]))
    keep = pd.DataFrame({"shift": [0.0, 0.0], "shift_a": [10.0, 6.0], "shift_b": [0.0, 0.0], "shift_blend": [50.0, 50.0], "shift_turns": turns})
    at = [float(markings.shift_delta(keep, i, LineString([(0, 0), (200, 0)]))(np.array([100.0]))[0]) for i in (0, 1)]
    assert at == [5.0, 0.0]


def test_a_street_carried_on_past_the_city_limit_keeps_its_lines():
    from shapely.geometry import LineString
    street = LineString([(0, 0), (50, 0), (100, 0)])
    rec = lambda kind: (1, 0.15, 1950.0, 0, 1, kind, 9999.0, 3)      # noqa: E731
    made = lambda: [LineString([(10, 2), (100, 2)]), LineString([(100, -4), (10, -4)]), LineString([(10, 1), (60, 1)]),      # noqa: E731
                    LineString([(99.9, -3), (99.9, 3)])]
    kinds = [rec("lane"), rec("bike"), rec("lane"), rec("stop bar")]
    g = made()
    assert markings.carry_on(g, kinds, {3: street}, {3: LineString([(0, 0), (50, 0), (100, 0), (160, 0)])}) == 2
    assert g[0].coords[0] == (10, 2) and g[0].coords[-1] == (160, 2)
    assert g[1].coords[0] == (160, -4) and g[1].coords[-1] == (10, -4)          # still runs the way it did
    assert g[2].length == 50 and g[3].length == 6                              # stops short; has its own place
    # the added stretch at the line's start
    g = made()
    g[0] = LineString([(0, 2), (100, 2)])
    assert markings.carry_on(g, kinds, {3: street}, {3: LineString([(-60, 0), (0, 0), (50, 0), (100, 0)])}) == 1
    assert g[0].coords[0] == (-60, 2) and g[0].coords[-1] == (100, 2)
    # an end put back on its deck: the lines leave the City's line where the drawn one does
    g = made()
    markings.carry_on(g, kinds, {3: LineString([(0, 0), (50, 0), (100, 10)])}, {3: LineString([(0, 0), (50, 0), (100, 0), (160, 0)])})
    assert abs(g[0].coords[-1][1] - 2) < 0.1 and g[0].coords[-1][0] == 160


def _node(*legs, ctrl=None):
    """carried_ends of roads meeting at the origin, node 0: each leg is (far end, name, class, oneway), drawn outward."""
    geoms = np.array([LineString([(0, 0), far]) for far, *_ in legs], dtype=object)
    n = np.arange(len(legs))
    return markings.carried_ends(geoms, np.array([q[1] for q in legs]), np.array([q[2] for q in legs]), np.array([q[3] for q in legs]),
                                 np.zeros(len(legs), int), n + 1, np.ones(len(legs), bool), ctrl or {})


def test_a_streets_lines_carry_on_where_a_ramp_only_leaves_it():
    avenue = [((-100, 0), "A", 2, "B"), ((100, 0), "A", 2, "B")]
    off = ((-90, 40), "RAMP", 6, "FT")             # leaves on the right of the westbound lanes
    got = _node(*avenue, off)
    assert set(got) == {(0, 0), (1, 0)} and got[(0, 0)].to == 1 and got[(0, 0)].joining == ((2, 0),)
    # its mouth is on the right of the piece drawn west, and on the left of the one drawn east
    assert got[(0, 0)].mouths == {-1} and got[(1, 0)].mouths == {1}
    assert not _node(*avenue, off, ctrl={0: "Signalized"})
    assert not _node(*avenue, ((-90, -40), "RAMP", 6, "FT"))      # across the eastbound lanes
    assert _node(*avenue, ((-90, -40), "RAMP", 6, "TF"))          # brings traffic into them


def test_a_cross_street_keeps_its_gap():
    avenue = [((-100, 0), "A", 2, "B"), ((100, 0), "A", 2, "B")]
    assert not _node(*avenue, ((0, 90), "B", 4, "B"), ((0, -90), "B", 4, "B"))
    assert not _node(*avenue, ((0, 90), "B", 4, "FT"))            # a square side street
    assert not _node(*avenue, ((90, 40), "B", 4, "B"))            # a two-way fork
    assert not _node(*avenue, ((0, 90), "RAMP", 6, "FT"))         # a square ramp off a two-way street: left turns cross
    one = [((-100, 0), "A", 2, "TF"), ((100, 0), "A", 2, "FT")]
    assert _node(*one, ((0, 90), "RAMP", 6, "FT"))                # ... off a one-way street none do
    assert not _node(*one, ((0, 90), "RAMP", 6, "FT"), ((0, -90), "RAMP", 6, "TF"))      # one road crossing it
    assert not _node(avenue[0], one[1], ((90, 40), "A", 2, "TF"))      # a two-way street parting into two roadways


def test_only_the_paint_beside_the_mouth_is_held_back():
    mouths = (frozenset({1}), frozenset())
    line = lambda kind, off: ({"kind": kind, "off": off}, 0.0, 100.0)   # noqa: E731
    assert markings.hold_back(line("lane", 3.0), 30.0, 90.0, mouths, 0.0)[1:] == (0.0, 100.0)
    assert markings.hold_back(line("park", 5.0), 30.0, 90.0, mouths, 0.0)[1:] == (30.0, 100.0)
    assert markings.hold_back(line("park", -5.0), 30.0, 90.0, mouths, 0.0)[1:] == (0.0, 100.0)
    ln, knots = markings.hold_back(({"kind": "traced", "off": 0.0, "edge": True}, [(0.0, 4.0), (100.0, 5.0)]), 50.0, 90.0, mouths, 0.0)
    assert knots == [(50.0, 4.5), (100.0, 5.0)]
    assert [q[1:] for q in markings.without(line("lane", 3.0), [(40.0, 45.0)])] == [(0.0, 40.0), (45.0, 100.0)]


def test_lines_of_two_widths_meet_at_the_node():
    lines = np.array([LineString([(-100, 0), (0, 0)]), LineString([(0, 0), (100, 0)])], dtype=object)
    carried = {(0, 1): markings.Carried(1, 0, frozenset({1}), ((2, 0),)), (1, 0): markings.Carried(0, 1, frozenset({1}), ((2, 0),))}
    rec = lambda style, kind, seg: (style, 0.15, 1950.0, 0, 1, kind, 9999.0, seg)      # noqa: E731
    geoms = [LineString([(-100, 0), (0, 0)]), LineString([(-100, -3), (0, -3)]),
             LineString([(0, 1), (100, 1)]), LineString([(0, -3.5), (100, -3.5)]), LineString([(0, -7), (100, -7)])]
    kinds = [rec(CENTRE, "centre", 0), rec(DASHED, "lane", 0), rec(CENTRE, "centre", 1), rec(DASHED, "lane", 1), rec(DASHED, "lane", 1)]
    assert markings.meet(geoms, kinds, lines, np.array([10.0, 20.0]), carried) == 2
    assert geoms[0].coords[-1] == (0, 1) and geoms[0].coords[0] == (-100, 0)          # the narrower piece's lines move
    assert geoms[1].coords[-1] == (0, -3.5)
    assert geoms[4].coords[0] == (0, -7)                                              # a lane that begins at the node
    assert markings.short_ends(geoms, kinds, lines, carried).short_m.max() == 0


def test_a_joining_roads_lines_end_at_the_streets_edge():
    rec = lambda kind, seg: (1, 0.15, 1950.0, 0, 1, kind, 9999.0, seg)      # noqa: E731
    ramp = LineString([(0, 0), (0, 50), (40, 50), (40, -50)])               # leaves to the north, and passes over the street later
    lines = np.array([LineString([(-50, 0), (0, 0)]), LineString([(0, 0), (50, 0)]), ramp], dtype=object)
    geoms = [ramp, LineString([(-50, 1), (0, 1)])]
    strips = {k: lines[k].buffer(5, cap_style="flat") for k in (0, 1)}
    carried = {(0, 1): markings.Carried(1, 0, frozenset({1}), ((2, 0),))}
    g, r, n = markings.end_at_street(geoms, [rec("edge", 2), rec("lane", 0)], lines, np.array([10.0, 10.0, 6.0]), carried, strips)
    assert n == 1 and len(g) == 2 and g[0].coords[0] == (0, 5) and g[0].length == ramp.length - 5 and g[1].length == 50


def test_a_line_beside_a_street_that_hardly_bends_is_whole():
    street = LineString([(-5444.45, 925.07), (-5474.74, 902.96), (-5554.07, 845.06)])
    assert abs(markings.along(street, 0.0, 115.9, -2.96).length - 115.9) < 0.1


def test_a_crosswalk_follows_a_strip_that_a_fork_moved(monkeypatch):
    """A way mapped across a street from curb to curb; a fork moves the strip 5 m left: the crosswalk goes with it, whole."""
    street = LineString([(0, 0), (100, 0)])
    monkeypatch.setattr(markings, "_STRIPS", [(0, LineString([(0, 5), (100, 5)]), 10.0)])
    monkeypatch.setattr(markings, "_STRIP_TREE", {})
    way = LineString([(50, -6), (50, 6)])
    still = markings.way_on_strip(way, street, None, 0)
    moved = markings.way_on_strip(way, street, lambda s: np.full(len(s), 5.0), 0)
    assert np.isclose(still[0].length, 6.0) and np.isclose(moved[0].length, 10.0)
    assert np.isclose(moved[0].centroid.y, 5.0)
