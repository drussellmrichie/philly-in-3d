"""The Indego stations' placing rule (pipeline/indego.py), on a made-up street: 10 m of road along the x axis."""
import math

import numpy as np
import pandas as pd
import pytest
import shapely

from pipeline import indego as I

ROAD = shapely.box(-100, 0, 100, 10)
XS = pd.DataFrame({"line": [[-100.0, 0.0, 100.0, 0.0], [-100.0, 10.0, 100.0, 10.0]], "side": [-1, 1], "parking_sq": [True, True]})


def put(points, buildings=(), crosswalks=(), docks=15, kiosk=True, xs=XS, seen=None):
    d = pd.DataFrame([{"id": k + 1, "name": "", "x": x, "y": y, "docks": docks, "kiosk": kiosk} for k, (x, y) in enumerate(points)])
    depth = I.roadway_depth(d.x.values, d.y.values, np.array([ROAD], dtype=object))
    out = I.place(d, xs, depth, I.Ground(buildings, crosswalks, [ROAD]), seen)
    return out.assign(shape=[shapely.from_wkb(f) if f else None for f in out.footprint])


def test_a_point_on_the_walk_keeps_its_distance_from_the_curb():
    r = put([(0, -3)]).iloc[0]
    assert (r.kind, r.moved) == ("walk", pytest.approx(0))
    assert r["shape"].intersection(ROAD).area == 0
    assert r.length == pytest.approx(15 * I.C["pitch_m"] + I.C["kiosk_m"])


def test_a_point_in_the_curb_lane_stands_in_it():
    r = put([(0, 1.5)]).iloc[0]
    assert r.kind == "street"
    assert r["shape"].within(shapely.box(-100, 0, 100, 2.6))          # inside the lane


def test_the_riders_side_is_the_walk_on_both_sides():
    for y, walk in ((-2.0, -1), (12.0, 1)):
        r = put([(0, y)]).iloc[0]
        assert math.copysign(1, math.cos(r.heading)) == walk           # the walk at the row's left
        assert math.sin(r.heading + math.pi / 2) == pytest.approx(walk, abs=1e-6)


def test_it_moves_off_a_crosswalk_and_a_wall():
    wall, cross = shapely.box(-100, -8, 100, -2.6), shapely.LineString([(0, 0), (0, 10)])
    r = put([(0, 1.5)], [wall], [cross]).iloc[0]
    assert r["shape"].distance(cross) > 1.5 and 5 < r.moved < 12
    r = put([(0, -2.5)], [wall]).iloc[0]                               # nearer the curb rather than along the street
    assert r.kind == "walk" and r["shape"].distance(wall) >= I.C["wall_clear_m"] and r.moved < 1.5


def test_no_parking_lane_means_the_walk():
    r = put([(0, 1.5)], xs=XS.assign(parking_sq=False)).iloc[0]
    assert (r.want, r.kind) == ("street", "walk")


def test_two_stations_do_not_overlap_and_the_result_repeats():
    a = put([(0, -3), (2, -3)])
    assert a["shape"].iloc[0].distance(a["shape"].iloc[1]) > 0.5
    assert a.footprint.tolist() == put([(0, -3), (2, -3)]).footprint.tolist()


def read(a, b, bikes, place="walk", kiosk_m=float("nan")):
    return {"a": np.array(a, float), "b": np.array(b, float), "bikes": bikes, "rows": 2 if bikes == "both" else 1, "place": place, "kiosk_m": kiosk_m, "seen": "yes"}


def test_a_row_that_was_read_stays_where_it_was_read():
    r = put([(0, -3)], seen={1: [read((3, -15), (16, -15), "N", "open", 3)]}).iloc[0]
    assert (r.px, r.kind, r.seen) == (pytest.approx(9.5), "open", "yes")
    assert r.py == pytest.approx(-15 + I.C["line_to_middle_m"])
    assert math.sin(r.heading + math.pi / 2) == pytest.approx(1)           # the riders at its left, north
    assert r.kiosk_before == round(3 / 13 * 15)
    s = put([(0, -3)], seen={1: [read((3, -15), (16, -15), "S", "open", 3)]}).iloc[0]
    assert math.sin(s.heading + math.pi / 2) == pytest.approx(-1) and s.kiosk_before == 15 - r.kiosk_before


def test_a_row_that_was_read_fits_the_drawn_street():
    r = put([(0, 0)], seen={1: [read((-7, 1.6), (7, 2.2), "S", "street")]}).iloc[0]
    assert r["shape"].within(shapely.box(-100, 0, 100, 2.6)) and r.fits      # square to the curb and inside the lane
    r = put([(0, 0)], seen={1: [read((-7, 0.2), (7, 0.2), "S")]}).iloc[0]
    assert r["shape"].intersection(ROAD).area < 0.15 * r["shape"].area and r.fit < 1.5


def test_a_row_read_where_the_scene_draws_open_road_goes_to_the_curb():
    wide = pd.DataFrame({"line": [[-100.0, 0.0, 100.0, 0.0], [-100.0, 30.0, 100.0, 30.0]], "side": [-1, 1], "parking_sq": [True, True]})
    d = pd.DataFrame([{"id": 1, "name": "", "x": 0.0, "y": 9.0, "docks": 10, "kiosk": False}])
    road = shapely.box(-100, 0, 100, 30)
    r = I.place(d, wide, np.array([9.0]), I.Ground(roads=[road]), {1: [read((-4, 9), (4, 9), "N", "open")]}).iloc[0]
    assert (r.kind, r.seen, r.back) == ("walk", "yes", True) and shapely.from_wkb(r.footprint).intersection(road).area == 0


def at_trees(points, seen=None, xy=(0.0, -3.0)):
    d = pd.DataFrame([{"id": 1, "name": "", "x": xy[0], "y": xy[1], "docks": 10, "kiosk": True}])
    g = I.Ground(roads=[ROAD], trunks=[shapely.Point(p) for p in points])
    return I.place(d, XS, np.array([xy[1]]), g, seen).iloc[0], g


def test_a_row_moves_off_a_tree():
    free, _ = at_trees([])
    r, g = at_trees([(0.0, -3.0)])                                    # by the rule: along the curb
    assert free.moved == pytest.approx(0) and r.kind == "walk" and not g.trunk_in(shapely.from_wkb(r.footprint))
    row = {1: [read((-4, -3), (4, -3), "S", "walk")]}
    r, g = at_trees([(0.0, -4.0)], row)                               # as read: a little, and every dock kept
    assert 0 < r.slid <= I.C["trunk_slide_m"] and r["skip"] == [] and not g.trunk_in(shapely.from_wkb(r.footprint))


def test_a_row_among_trees_leaves_out_the_docks_they_stand_in():
    row = {1: [read((-4, -3), (4, -3), "S", "walk")]}
    r, g = at_trees([(x, y) for x in (-3.0, 0.0, 3.0) for y in (-5.0, -4.2, -3.4, -2.6, -1.8)], row)
    docks, kiosk = I.dock_plates(r.px, r.py, r.heading, 10, int(r.rows), int(r.kiosk_before))
    assert r.slid == 0 and 0 < len(r["skip"]) < 10 and not g.trunk_in(kiosk)
    assert all(g.trunk_in(q) == (i in r["skip"]) for i, q in enumerate(docks))


def test_a_split_station_shares_its_docks_by_length():
    r = put([(0, -3)], seen={1: [read((-12, -5), (-4, -5), "S"), read((4, -5), (8, -5), "S")]})
    assert r.part_docks.tolist() == [10, 5]
    assert (r.kiosk_before >= 0).tolist() == [True, False]


def test_the_file_of_rows_reads():
    rows = I.read_rows()
    assert len(rows) > 200
    assert all(e["place"] in ("street", "walk", "open") and 2 < math.dist(e["a"], e["b"]) < 45 for v in rows.values() for e in v)


def test_a_station_with_no_clear_place_is_left_out():
    r = put([(0, -40)], [shapely.box(-99, -99, 99, -1)]).iloc[0]
    assert r.kind == "" and r.footprint is None
