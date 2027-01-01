"""The street's rules (pipeline/streets.py)."""
import numpy as np
import pandas as pd

from pipeline import config, streets

FT = config.FT_TO_M


def test_parking_lanes_by_width():
    # a 26 ft one-way street parks both sides; 20 ft parks one; 14 ft none
    w = np.array([26, 20, 14]) * FT
    n = streets.parking_sides(w, np.zeros(3, bool), np.ones(3, bool))
    assert n.tolist() == [2, 1, 0]
    # a two-way local street at 29 ft parks both sides; a two-way collector of the same width parks one
    w = np.array([29, 29]) * FT
    n = streets.parking_sides(w, np.ones(2, bool), np.array([True, False]))
    assert n.tolist() == [2, 1]


def test_hash_is_deterministic_and_spread():
    a = streets.h01(np.arange(1000))
    assert np.array_equal(a, streets.h01(np.arange(1000)))
    assert 0 <= a.min() and a.max() < 1 and 0.4 < a.mean() < 0.6


def test_cut_and_count():
    iv = [(0.0, 30.0)]
    assert streets.cut(iv, 10.0, 12.0) == [(0.0, 10.0), (12.0, 30.0)]
    assert streets.cut(iv, -5.0, 5.0) == [(5.0, 30.0)]
    assert streets.cut(iv, 40.0, 50.0) == iv
    # 20 ft spaces: a 30 m stretch holds 4; cut at 10-12 m, 1 + 2 = 3
    assert streets.n_spaces(iv) == 4
    assert streets.n_spaces(streets.cut(iv, 10.0, 12.0)) == 3


def test_a_side_the_photos_show_parked_keeps_its_cars():
    xs = pd.DataFrame({"seg_id": [1, 1], "side": [1, -1], "parking": [True, True], "width_m": [8.0, 8.0],
                       "oneway": ["FT", "FT"], "class": [3, 3]})
    bw, bus = np.array([config.STREET_SOURCED["bike_lane_m"][0], 0.0]), np.array([False, False])
    assert list(streets.lane_takes_parking(xs, bw, bus)) == [True, False]
    assert list(streets.lane_takes_parking(xs, bw, bus, frozenset({(1, 1)}))) == [False, True]     # the other side goes
    assert not streets.lane_takes_parking(xs, bw, bus, frozenset({(1, 1), (1, -1)})).any()


def test_lane_takes_parking_bike_side_first():
    import pandas as pd
    ft = config.FT
    # one two-way collector 36 ft wide, both sides parked: two 7 ft lanes and two 9 ft lanes fit (32 ft)
    xs = pd.DataFrame({"seg_id": [1, 1], "side": [1, -1], "parking": [True, True], "width_m": [36 * ft] * 2,
                       "oneway": ["B", "B"], "class": [4, 4]})
    none = streets.lane_takes_parking(xs, np.array([0.0, 0.0]), np.array([False, False]))
    assert not none.any()
    # a protected lane (5 ft + 3 ft buffer) on the left side leaves 28 ft: one parking lane, and the left one goes
    lane = 8 * ft
    drop = streets.lane_takes_parking(xs, np.array([lane, 0.0]), np.array([False, False]))
    assert drop.tolist() == [True, False]
    # a Bus/Bike lane takes its side's curb lane outright
    bus = streets.lane_takes_parking(xs, np.array([0.0, 0.0]), np.array([False, True]))
    assert bus.tolist() == [False, True]


def test_crosswalk_edge_is_the_cross_streets_building_line():
    """At a square crossing, the crosswalk's far edge lies the cross street's sidewalk past its curb line, so past the
    point of curvature by the sidewalk less the corner radius; a marked crossing is at least the marked band wide."""
    import geopandas as gpd
    import pandas as pd
    from shapely.geometry import LineString
    # a four-way node at the origin: street 0 east, 1 north, 2 west, 3 south; curbs 5 m out on both sides
    lines = [LineString([(0, 0), (100, 0)]), LineString([(0, 0), (0, 100)]),
             LineString([(0, 0), (-100, 0)]), LineString([(0, 0), (0, -100)])]
    st = gpd.GeoDataFrame({"fnode_": [1, 1, 1, 1], "tnode_": [2, 3, 4, 5], "class": [5, 5, 3, 5],
                           "st_code": [10, 20, 10, 20]}, geometry=lines)
    off = pd.DataFrame({"left": [5.0] * 4, "right": [5.0] * 4})
    walk = pd.Series(4.0, index=pd.MultiIndex.from_product([range(4), (1, -1)]))
    walk[(1, -1)] = 1.0                      # street 1's east sidewalk is narrow, and both west ones
    walk[(1, 1)] = walk[(3, -1)] = 1.0
    c = streets.corners(st, off, walk)
    r = config.STREETS_SOURCED["corner_radius_m"]
    # street 0 (east), its left (north) side: the cross street is street 1, whose east (right) sidewalk is 1 m
    row = c[(c.street == 0) & (c.side == 1) & (c.end == 0)].iloc[0]
    assert np.isclose(row.pc_m, 5 + r)
    assert np.isclose(row.xw_m, 1.0 - r)
    # street 0's right (south) side faces street 3's east side, 4 m
    row = c[(c.street == 0) & (c.side == -1) & (c.end == 0)].iloc[0]
    assert np.isclose(row.xw_m, 4.0 - r)
    # street 2 is an arterial: its crossings are marked, so at least the marked band wide
    row = c[(c.street == 2) & (c.end == 0)]
    assert len(row) == 2 and np.allclose(row.xw_m, config.STREET_HEURISTIC["crosswalk_width_m"] - r)


def test_record_sides_reads_the_bike_networks_grouping():
    f = streets.record_sides
    # a two-way street with a lane each way, though the record's side is Right
    assert f("B", "painted", "one-way, both sides", "Right", "Flow") == [(1, True), (-1, False)]
    assert f("B", "painted", "one-way, one side", "Right", "Flow") == [(-1, False)]
    assert f("B", "separated", "two-way, one side", "Left", "Both") == [(1, True)]
    assert f("B", "painted", "two-way, one side", "Right", "Both") == [(1, True), (-1, False)]    # not a track
    # a one-way carriageway: one lane at the driver's right, both ways drawn
    assert f("FT", "painted", "one-way, both sides", "Both", "Flow") == [(-1, False)]
    assert f("TF", "painted", "one-way, both sides", "Both", "Flow") == [(1, True)]
    assert f("TF", "separated", "one-way, one side", "Left", "Flow") == [(-1, True)]
    # Both ways on a one-way street: the second runs against the cars, at their left (30th Street)
    assert f("FT", "painted", "one-way, both sides", "Both", "Both") == [(-1, False), (1, True)]
    assert f("FT", "separated", "one-way, one side", "Left", "Contra") == [(1, True)]
    # no side recorded: nothing for a lane, the right-hand lane for sharrows, or the side set by hand
    assert f("FT", "painted", "one-way, one side", "N/A", "Flow") == []
    assert f("TF", "sharrow", "one-way, one side", "N/A", "Flow") == [(1, True)]
    assert f("FT", "painted", "one-way, one side", "N/A", "Flow", (-1,)) == [(-1, False)]


def test_hand_corrections_are_of_segments_with_a_record():
    import yaml
    from pipeline.paths import MANUAL
    d = yaml.safe_load((MANUAL / "road_markings.yaml").read_text(encoding="utf-8"))
    ids = [i for k in ("bike_sides", "bike_paths") for e in d[k] for i in e["segs"]]
    assert len(ids) == len(set(ids))
    assert all(e["sources"] for k in ("bike_sides", "bike_paths") for e in d[k])
