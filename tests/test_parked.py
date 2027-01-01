"""Parked cars by rule (pipeline/parked.py; docs/parked_cars.md): placement on a made-up street side."""
import math

import numpy as np
import pandas as pd

from pipeline import config, parked



def side(**kw) -> pd.DataFrame:
    """One side of a straight east-west street, its curb line along y = side * 5, 100 m long."""
    r = dict(seg_id=7, side=1, line=[0.0, 5.0, 100.0, 5.0], parking_sq=True, bike="",
             legal=[6.0, 94.0], clear0=6.0, clear1=6.0, xw0=0.0, xw1=0.0,
             commercial=0.0, bldg_m=8.0, oneway="B")
    r.update(kw)
    if r["side"] == -1 and "line" not in kw:
        r["line"] = [0.0, -5.0, 100.0, -5.0]
    return pd.DataFrame([r])


def test_pack_stays_in_the_stretch_and_does_not_overlap():
    cars = parked.pack(10.0, 60.0, 123, 0)
    assert cars and cars[0][0] >= 10.0 and cars[-1][1] <= 60.0
    for (a0, a1, *_), (b0, b1, *_) in zip(cars, cars[1:]):
        assert b0 - a1 >= 0.6 * config.STREET_HEURISTIC["car_gap_m"]


def test_no_cars_on_an_open_arterial_side():
    c, why = parked.place(side(**{"class": 2, "bldg_m": float("nan")}), {}, set())
    assert c.empty and sum(why.values()) == 1
    c, _ = parked.place(side(**{"class": 2}), {}, set())
    assert len(c) > 5
    c, _ = parked.place(side(**{"class": 4, "bldg_m": float("nan"), "in_park": True}), {}, set())
    assert c.empty
    c, _ = parked.place(side(**{"class": 4, "in_park": True}), {}, set())
    assert len(c) > 5


def test_cars_stand_inside_the_street_facing_its_traffic():
    for sd, flow in ((1, -1), (-1, 1)):            # two-way: the left curb's lane runs against the line, the right with it
        c, _ = parked.place(side(side=sd), {}, set())
        street = c[~c.corner]
        assert len(street) > 5
        # the curb is at y = 5 * sd; every car is between it and the centreline
        assert np.all(np.abs(street.y) < 5.0) and np.all(np.abs(street.y) > 5.0 - 2.0)
        assert np.allclose(np.cos(street.heading), flow, atol=1e-6)


def test_corner_cars_by_share_and_none_on_profiled_streets():
    cs = [parked.place(side(seg_id=s), {}, set())[0] for s in range(40)]
    corners = pd.concat([c[c.corner] for c in cs])
    assert len(corners)
    share = len(corners) / (40 * 2)
    assert abs(share - config.PARKED_HEURISTIC["p_corner"]) < 0.2
    c, why = parked.place(side(), {}, {7})
    assert c.empty and sum(why.values()) == 1


def test_no_car_before_its_data_or_its_street():
    c, _ = parked.place(side(), {7: 2030.0}, set())
    assert (c["from"] == 2030).all()
    c, _ = parked.place(side(), {7: 1700.0}, set())
    assert (c["from"] == config.PARKED_DATA["from_year"]).all()


def test_kind_shares_sum_to_one():
    assert math.isclose(sum(w for _, w in config.PARKED_HEURISTIC["kinds"]), 1.0)


def test_no_car_stands_on_a_painted_crosswalk_and_the_corner_car_clears_one_painted_farther_out():
    import shapely
    band = shapely.LineString([(50.0, 0.0), (50.0, 6.0)])            # mid-block, across the side's curb at x = 50
    corner = shapely.LineString([(14.0, 0.0), (16.0, 6.0)])           # skewed, painted past the rule's clearance
    g = np.array([band, corner], dtype=object)
    xw = ({(7, 0): [corner]}, shapely.STRtree(g), g)
    kw = dict(side(**{"class": 4}).iloc[0])
    kw.update(clear0=6.0, xw0=1.0)
    c, why = parked.place(pd.DataFrame([kw]), {}, set(), xw)
    half = config.MARKINGS_HEURISTIC["crosswalk_m"] / 2
    assert why["cars left off a painted crosswalk"] > 0
    assert not ((c.x - 50.0).abs() < half + 2.0).any()
    assert parked.past_crosswalk([corner], shapely.LineString([(0, 5), (100, 5)]), 0) > 15.0



def test_a_car_gives_way_to_an_indego_station_in_the_lane():
    import shapely
    c, _ = parked.place(side(), {}, set())
    k = len(c) // 2
    plate = shapely.box(c.x[k] - 1, c.y[k] - 0.9, c.x[k] + 1, c.y[k] + 0.9)
    keep = parked.off_stations(c, np.array([plate], dtype=object))
    assert not keep[k] and 1 <= (~keep).sum() <= 2
    assert parked.off_stations(c, np.array([], dtype=object)).all()


def test_cars_outside_a_two_way_track_stand_farther_out():
    one, _ = parked.place(side(bike="separated", bike_m=2.44), {}, set())
    two, _ = parked.place(side(bike="separated", bike_m=3.96), {}, set())
    mid, _ = parked.place(side(bike="separated", bike_m=2.44, bike_centre=True), {}, set())
    none, _ = parked.place(side(), {}, set())
    y = lambda c: float(np.median(c.y))     # noqa: E731
    assert abs(abs(y(two) - y(one)) - 1.52) < 1e-6
    assert abs(y(mid) - y(none)) < 1e-6


def test_no_cars_on_a_median_side_or_where_the_photos_show_none():
    for flag in ("at_median", "none_seen"):
        c, why = parked.place(side(**{"class": 3, flag: True}), {}, set())
        assert c.empty and sum(why.values()) == 1
        c, _ = parked.place(side(**{"class": 3, flag: False}), {}, set())
        assert len(c) > 5


def test_the_photo_findings_are_one_per_side():
    d = pd.read_csv(parked.PHOTO_SIDES)
    assert set(d.side) == {1, -1} and not d.duplicated(["seg_id", "side"]).any()
    assert (d.photo_year == 2025).all() and set(d.cars) == {"none", "parked"}
    none, some = parked.photo_sides("none"), parked.photo_sides("parked")
    assert none and some and not none & some and len(none) + len(some) == len(d)


def test_median_sides_face_the_other_roadway(monkeypatch):
    import geopandas as gpd
    import shapely
    from pipeline import lane_plan, markings
    # two roadways 14 m apart, the south one running east with its line, the north one west against its line (TF)
    g = [shapely.LineString([(0, 0), (200, 0)]), shapely.LineString([(0, 14), (200, 14)]), shapely.LineString([(0, 90), (200, 90)])]
    keep = gpd.GeoDataFrame({"seg_id": [1, 2, 3], "stname": ["A AVE", "A AVE", "B ST"], "oneway": ["B", "TF", "B"], "class": [3, 3, 3]}, geometry=g)
    monkeypatch.setattr(markings, "load_streets", lambda: (keep, np.array([9.0, 9.0, 9.0]), None, None))
    monkeypatch.setattr(lane_plan, "osm_stretches", lambda k: ({}, {0: "FT"}))   # OSM has the first one-way
    assert parked.median_sides() == {(1, 1), (2, -1)}


def test_a_street_of_few_houses_parks_by_its_houses():
    xs = pd.concat([side(seg_id=s, line=[0.0, 5.0 + 40 * s, 400.0, 5.0 + 40 * s], legal=[6.0, 394.0]) for s in range(60)],
                   ignore_index=True)
    full = len(parked.place(xs, {}, set())[0]) / 60
    xs["thin"] = parked.thinned(xs, pd.Series(5.0, index=range(60)))
    few = len(parked.place(xs, {}, set())[0]) / 60
    assert full > 40 and 4.0 < few < 6.0
    xs["thin"] = parked.thinned(xs, pd.Series(500.0, index=range(30)))      # never more than the occupancy gives
    assert (xs.thin == 1).all()


def test_a_quiet_street_cut_up_by_driveways_still_gets_its_houses_cars():
    """Stretches of 9 m between driveways hold one car each, not the 1.7 their length divides into; and a street's cars
    go to its other side where one side is left out."""
    cut = [v for a in range(6, 390, 16) for v in (float(a), float(a + 9))]
    xs = pd.concat([side(seg_id=s, line=[0.0, 5.0 + 40 * s, 400.0, 5.0 + 40 * s], legal=cut) for s in range(120)], ignore_index=True)
    xs["thin"] = parked.thinned(xs, pd.Series(8.0, index=range(120)))
    assert 7.3 < len(parked.place(xs, {}, set())[0]) / 120 < 8.7
    two = pd.concat([side(seg_id=1, side=1), side(seg_id=1, side=-1)], ignore_index=True)
    both, one = (parked.thinned(two.assign(none_seen=n), pd.Series(5.0, index=[1])) for n in ([False, False], [True, False]))
    assert one[1] > 1.8 * both[1]
