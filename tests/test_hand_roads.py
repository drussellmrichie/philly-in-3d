"""The roads set by hand (data/manual/hand_roads.yaml, pipeline/hand_roads.py): beside 30th Street Station and single
ramps elsewhere."""
import numpy as np
import pytest
import yaml
from shapely.geometry import LineString

from pipeline import config, hand_roads
from pipeline.paths import MANUAL

ROADS = hand_roads.load()


def test_every_height_has_a_source_and_every_redrawn_road_a_basis():
    doc = yaml.safe_load((MANUAL / "hand_roads.yaml").read_text(encoding="utf-8"))
    for r in doc["roads"]:
        assert not r["redrawn"] or r["basis"], r["seg_id"]
        assert r.get("portal") in (None, "cover")
        for lon, lat, z, key in r["points"]:
            assert -75.29 < lon < -74.95 and 39.86 < lat < 40.14, r["seg_id"]          # inside the city
            assert (z is None) == (key is None) and (z is None or key in doc["sources"]), r["seg_id"]
        assert r["redrawn"] or any(p[2] is not None for p in r["points"]), r["seg_id"]   # it changes something


def test_roads_that_meet_meet_at_one_height():
    """Two hand roads' ends (or a ramp's end) at one place are at one height, within the survey's noise, or a whole deck
    apart (the Girard Point Bridge's two decks), and then each meets another road at its own height."""
    ends = [(k, r["x"][e], r["y"][e], r["z"][e]) for k, r in ROADS.items() for e in (0, -1) if np.isfinite(r["z"][e])]
    met = 0
    for i, (k, x, y, z) in enumerate(ends):
        for k2, x2, y2, z2 in ends[i + 1:]:
            if k2 != k and np.hypot(x - x2, y - y2) < 3.5:
                met += 1
                apart = abs(z - z2)
                assert apart <= 0.11 or apart > 6.0, (k, k2)
                for q, xq, yq, zq in ((k, x, y, z), (k2, x2, y2, z2)) if apart > 6.0 else ():
                    assert any(k3 not in (k, k2) and np.hypot(xq - x3, yq - y3) < 8.0 and abs(zq - z3) <= 0.2
                               for k3, x3, y3, z3 in ends), q
    assert met >= 6


def test_no_road_is_steeper_than_its_class_allows():
    for k, r in ROADS.items():
        ok = np.isfinite(r["z"])
        if ok.sum() < 2:
            continue
        s = np.r_[0, np.cumsum(np.hypot(np.diff(r["x"]), np.diff(r["y"])))][ok]
        assert np.max(np.abs(np.diff(r["z"][ok])) / np.diff(s)) < config.ROAD_CHECK_GRADE_MAX[1], k


ROAD = {7: {"seg_id": 7, "redrawn": True, "portal": "cover", "x": np.array([0.0, 0.0]), "y": np.array([100.0, 0.0]),
            "z": np.array([5.0, 4.0])}}


def profile(h):
    ys = np.arange(200.0, -1.0, -10.0)
    n = len(ys)
    return {"which": 0, "i": 0, "xs": np.zeros(n), "ys": ys, "ss": 200.0 - ys, "h": h(ys), "z": np.full(n, 8.0),
            "zc": np.full(n, 3.0), "tunnel": np.zeros(n, bool), "c": np.ones(n, int), "ch": np.zeros(n, int)}


def test_heights_are_set_covered_where_the_ground_is_over_them_and_fade_to_the_roads_own():
    r = profile(lambda y: np.where(y <= 50, 12.0, np.where(y <= 100, 4.8, 8.0)))
    other = {**profile(lambda y: np.zeros(len(y))), "i": 1}
    assert hand_roads.set_heights([r, other], np.array([7, 8]), ROAD) == 1
    assert other["z"][0] == 8.0 and "hand" not in other
    at = {float(y): v for v, y in enumerate(r["ys"])}
    assert r["z"][at[100.0]] == pytest.approx(5.0) and r["z"][at[0.0]] == pytest.approx(4.0)
    assert r["z"][at[60.0]] == pytest.approx(4.8)                 # ground just over the road's height: it lies on it
    assert r["z"][at[130.0]] == r["z"][0] == 8.0                  # its own again past the fade
    assert r["z"][at[110.0]] == 8.0                              # open there: never under the ground
    assert list(r["ys"][r["tunnel"]]) == [50.0, 40.0, 30.0, 20.0, 10.0, 0.0]
    assert r["mouth"] == {at[60.0]}
    assert np.allclose(r["zc"], r["z"])
    z = r["z"].copy()
    r["z"][:] = -3.0; r["tunnel"][:] = False
    hand_roads.hold([r, other])
    assert np.allclose(r["z"], z) and r["tunnel"].sum() == 6 and other["z"][0] == 8.0


def test_a_cover_runs_on_until_both_edges_are_clear():
    under = np.array([0, 0, 1, 1, 0, 0, 0, 0], bool)
    edge = np.array([0, 1, 1, 1, 1, 1, 0, 1], bool)
    assert list(hand_roads.carry_cover(under, edge)) == [False, True, True, True, True, True, False, False]


def test_a_redrawn_road_replaces_its_line_and_no_other():
    lines = np.array([LineString([(0, 0), (1, 1)]), LineString([(2, 2), (3, 3)])], dtype=object)
    out = hand_roads.redraw(lines, np.array([8, 7]), ROAD)
    assert out[0] is lines[0] and list(out[1].coords) == [(0.0, 100.0), (0.0, 0.0)]
    assert list(hand_roads.redrawn(np.array([8, 7]), ROAD)) == [False, True]


def test_measured_widths_take_the_rules_place():
    roads = {7: {"width_m": 12.0}, 8: {"deck_width_m": 24.0}}
    w, d = hand_roads.set_widths(np.array([7, 8, 9]), np.array([14.0, 16.0, 10.0]), np.full(3, np.nan), roads)
    assert list(w) == [12.0, 16.0, 10.0] and d[1] == 24.0 and np.isnan(d[[0, 2]]).all()


def test_a_redrawn_road_with_no_height_keeps_the_rules_heights():
    road = {7: {**ROAD[7], "z": np.array([np.nan, np.nan])}}
    r = profile(lambda y: np.zeros(len(y)))
    assert hand_roads.set_heights([r], np.array([7]), road) == 0
    assert (r["z"] == 8.0).all() and "hand" not in r


def test_the_ramps_outside_30th_street_meet_the_roads_they_join_at_their_height():
    """Ramp I's end on the Betsy Ross Bridge's deck is the height the LiDAR gives the bridge's lanes beside it, and its
    heights fall the whole way down the fill, as the measured surface does."""
    r = ROADS[661249]
    assert r["z"][0] == pytest.approx(21.19) and np.all(np.diff(r["z"]) < 0)


def test_a_raised_hand_road_takes_the_carrier_of_the_road_it_continues_at_the_joint():
    """A road the rules carried on the ground under a deck, set by hand onto the deck, is carried at its joint as the
    deck's piece it continues is, faded out across its points."""
    from pipeline.hand_roads import joint_carrier
    ss = np.arange(0.0, 101.0, 10.0)
    r = {"xs": ss.copy(), "ys": np.zeros_like(ss), "ss": ss, "z": np.full_like(ss, 10.0), "zc": np.full_like(ss, 1.5)}
    other = {"xs": np.array([-50.0, 0.0]), "ys": np.zeros(2), "z": np.array([10.0, 10.0]), "zc": np.array([3.8, 3.8])}
    ends = [(other["xs"][v], other["ys"][v], other["z"][v], other["zc"][v], id(other)) for v in (0, -1)]
    add = joint_carrier(r, np.ones(len(ss), bool), ends)
    assert abs(add[0] - 2.3) < 1e-9 and abs(add[-1]) < 1e-9 and np.all(np.diff(add) <= 0)



def test_a_raised_hand_road_on_another_roads_pavement_is_carried_as_the_lower_of_the_two():
    """Two roads on one deck at one height are drawn on one carrier: where a `carrier: rules` road lies on another's
    pavement it takes the lower carrier of the two, faded out beyond, and is never lowered beneath the drawn ground."""
    from pipeline.hand_roads import beside_carrier
    def road(i, n, y, zc):
        ss = np.arange(0.0, n + 1.0, 5.0)
        return {"i": i, "which": 0, "xs": ss.copy(), "ys": np.full_like(ss, y), "ss": ss, "z": np.full_like(ss, 10.0),
                "zc": np.full_like(ss, zc), "tunnel": np.zeros(len(ss), bool)}
    for ground, low in ((None, 3.0), (lambda x, y: np.full(len(x), 6.6), 3.2)):     # drawn ground 13.2: zc >= 3.2
        r, other = road(0, 200, 0.0, 4.0), road(1, 60, 3.0, 3.0)     # the other road shares the first 60 m only
        r["hand"] = (r["z"], r["tunnel"], r["zc"])
        beside_carrier([r], [r, other], np.array([8.0, 8.0]), ground)
        ss = r["ss"]
        assert np.allclose(r["zc"][ss <= 60], low) and np.allclose(r["zc"][ss >= 100], 4.0)
        assert np.all(np.diff(r["zc"]) >= -1e-9) and np.allclose(r["hand"][2], r["zc"])
        assert np.allclose(other["zc"], 3.0)
