"""Illustrative traffic (DESIGN.md 10.5): no kind is drawn before its first year, and routes carry their dates."""
import copy

import numpy as np

from pipeline import config, traffic

KINDS = [
    {"id": "sail", "class": "ship", "not_before": 1682, "status": "verified", "sources": [{"url": "https://a"}]},
    {"id": "steam", "class": "ship", "not_before": 1790, "displaces": ["sail"], "status": "verified", "sources": [{"url": "https://b"}]},
    {"id": "train", "class": "train", "not_before": 1832, "until": 1990, "status": "verified", "sources": [{"url": "https://c"}]},
    {"id": "motor", "class": "road", "not_before": 1899, "status": "verified", "sources": [{"url": "https://d"}]},
]


def weight(table, cls, kid, year):
    t = table[cls]
    return t["weights"][year - table["year0"]][t["kinds"].index(kid)]


def test_no_kind_before_its_first_year():
    t = traffic.kind_table(KINDS)
    assert weight(t, "ship", "sail", 1681) == 0 and weight(t, "ship", "sail", 1682) > 0
    assert weight(t, "ship", "steam", 1789) == 0 and weight(t, "ship", "steam", 1790) > 0
    assert weight(t, "train", "train", 1831) == 0 and weight(t, "train", "train", 1989) > 0
    assert weight(t, "train", "train", 1990) == 0
    assert t["road"]["density"][1898 - t["year0"]] == 0 and t["road"]["density"][1899 - t["year0"]] > 0
    errors = []
    traffic.check_table(t, KINDS, errors.append)
    assert errors == []


def test_newer_kind_displaces_older():
    t = traffic.kind_table(KINDS)
    assert weight(t, "ship", "sail", 1700) == 1.0
    assert weight(t, "ship", "steam", 1900) > weight(t, "ship", "sail", 1900)


def test_check_catches_a_kind_drawn_early():
    t = copy.deepcopy(traffic.kind_table(KINDS))
    t["ship"]["weights"][1700 - t["year0"]][t["ship"]["kinds"].index("steam")] = 0.5
    errors = []
    traffic.check_table(t, KINDS, errors.append)
    assert any("steam" in e and "1700" in e for e in errors)


def test_unverified_kind_is_not_drawn():
    ks = KINDS + [{"id": "zeppelin", "class": "ship", "not_before": 1700, "status": "needs_check", "sources": []}]
    assert "zeppelin" not in traffic.kind_table(traffic.drawable(ks))["ship"]["kinds"]


def test_routes_join_overlapping_pieces_and_keep_their_dates():
    a = np.array([[0.0, 0.0], [1000.0, 0.0]])
    b = np.array([[990.0, 0.0], [2000.0, 0.0]])     # overlaps a by 10 m, as tile-clipped pieces do
    routes = traffic.chain_routes([(a, 1840.0, config.FOREVER, 0.0), (b, 1900.0, config.FOREVER, 0.0)])
    assert len(routes) == 1
    r = routes[0]
    assert abs(r["s"][-1] - 2000) < 1
    x = (lambda s: s) if r["v"][0] < 1 else (lambda s: 2000 - s)   # the route may run either way
    span = lambda p: sorted((x(p[0]), x(p[1])))
    early = [span(p) for p in r["p"] if p[2] == 1840.0]
    late = [span(p) for p in r["p"] if p[2] == 1900.0]
    assert len(early) == 1 and early[0][0] < 1 and 990 <= early[0][1] <= 1020
    assert len(late) == 1 and 980 <= late[0][0] <= 1010 and late[0][1] > 1999


SHIPS = [
    {"id": "sail", "class": "ship", "not_before": 1682, "status": "verified", "sources": [{"url": "https://a"}]},
    {"id": "box", "class": "ship", "not_before": 1968, "reaches": ["port"], "status": "verified", "sources": [{"url": "https://b"}]},
    {"id": "tank", "class": "ship", "not_before": 1900, "reach_until": {"creek": 2020},
     "reach_until_sources": {"creek": [{"url": "https://c"}]},
     "share": {"creek": {"value": 0.1, "from": 2006, "sources": [{"url": "https://d"}]}},
     "status": "verified", "sources": [{"url": "https://c"}]},
]
REACHES = [{"id": "port", "line": "A"}, {"id": "creek", "line": "B",
            "density": [{"from": 2020, "factor": 0.25, "sources": [{"url": "https://e"}]}]}]


def reach_weight(t, kid, year):
    return t["weights"][year - t["year0"]][t["kinds"].index(kid)] if kid in t["kinds"] else 0.0


def test_a_kind_runs_only_on_its_reaches_and_within_its_years_there():
    port, creek = traffic.reach_tables(SHIPS, REACHES)
    assert reach_weight(port, "box", 2000) > 0
    assert "box" not in creek["kinds"]
    assert reach_weight(creek, "tank", 2019) > 0 and reach_weight(creek, "tank", 2020) == 0
    assert reach_weight(port, "tank", 2026) > 0
    errors = []
    traffic.check_table({"year0": port["year0"], "ship_reaches": [port, creek]}, SHIPS, errors.append)
    assert errors == []


def test_a_sourced_share_holds_from_its_year():
    _, creek = traffic.reach_tables(SHIPS, REACHES)
    assert abs(reach_weight(creek, "tank", 2010) - 0.1) < 1e-3
    assert reach_weight(creek, "tank", 1990) > 0.4          # before the blend: ramp weights, not the share


def test_reach_density_steps():
    _, creek = traffic.reach_tables(SHIPS, REACHES)
    assert creek["density"][2019 - creek["year0"]] == 1.0
    assert creek["density"][2020 - creek["year0"]] == 0.25


def test_check_catches_a_kind_on_a_reach_it_does_not_run_on():
    port, creek = traffic.reach_tables(SHIPS, REACHES)
    bad = copy.deepcopy(creek)
    bad["kinds"].append("box")
    for row in bad["weights"]:
        row.append(0.1)
    errors = []
    traffic.check_table({"year0": port["year0"], "ship_reaches": [port, bad]}, SHIPS, errors.append)
    assert any("box" in e and "creek" in e for e in errors)


def test_reach_spans_follow_the_line():
    from shapely.geometry import LineString
    from pipeline.binio import scene_to_lonlat
    line = LineString([(0, 0), (10000, 0)])
    lon, lat = scene_to_lonlat(4000.0, 50.0)
    spans = traffic.reach_spans("L", line, [{"id": "a", "line": "L"}, {"id": "x", "line": "M"},
                                            {"id": "b", "line": "L", "from": {"point": [float(lon), float(lat)]}}])
    assert spans[0] == [0.0, 0] and spans[1][1] == 2 and abs(spans[1][0] - 4000) < 1
    assert traffic.reach_at(spans, 3999) == 0 and traffic.reach_at(spans, 4001) == 2


def test_no_cargo_ship_beside_a_museum_ship():
    """A berth near a museum ship ends when the ship arrives; its row stays, so the other berths keep their ships."""
    import shapely
    from pipeline import traffic
    ship = shapely.box(0, 0, 100, 15)
    far = traffic.MUSEUM_CLEAR_M + 1
    rows = [[50.0, -20.0, 0, 0, 1, 1999.5, 9999.0, 130, 0], [50.0, -far, 0, 0, 1, 1999.5, 9999.0, 130, 0], [0.0, 30.0, 0, 0, 1, 1950.0, 9999.0, 130, 0]]
    assert traffic.clear_museum_ships(rows, [(1976.0, ship)]) == [0, 2]
    assert [r[5:7] for r in rows] == [[1999.5, 1999.5], [1999.5, 9999.0], [1950.0, 1976.0]]


def test_a_car_route_runs_on_where_a_lane_drops():
    """Two pieces of a road whose ends stand 2 m aside (network.fork_shift): one route, with no jump, and no break."""
    a, b = np.array([[0.0, 0.0], [100.0, 0.0]]), np.array([[100.0, 2.0], [200.0, 2.0]])
    pieces, mid = [(a, 1900.0, 9999.0, 12.0), (b, 1900.0, 9999.0, 8.0)], np.array([[100.0, 1.0]])
    assert traffic.route_breaks(traffic.chain_routes(pieces), mid) == 1
    routes = traffic.chain_routes(traffic.join_pieces(pieces, [7, 9], [(7, 1, 9, 0)]))
    assert len(routes) == 1 and traffic.route_breaks(routes, mid) == 0
    v = np.array(routes[0]["v"]).reshape(-1, 2)
    d = np.diff(v[np.argsort(v[:, 0])], axis=0)
    assert np.abs(d[:, 1] / np.maximum(d[:, 0], 1e-9)).max() < 0.06           # it eases over
    assert np.array_equal(pieces[0][0], a)
