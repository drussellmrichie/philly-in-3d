"""The profile rules for streets over water, structure ends, and ramp crossings (pipeline/terrain.py)."""
import numpy as np

from pipeline import config, terrain


def _line(i, x0, x1, z, h=None, step=10.0, y=0.0):
    xs = np.arange(x0, x1 + 1e-6, step if x1 > x0 else -step)
    n = len(xs)
    z = np.full(n, float(z)) if np.isscalar(z) else np.asarray(z, float)
    h = np.zeros(n) if h is None else np.asarray(h, float)
    return {"which": 0, "i": i, "xs": xs.astype(float), "ys": np.full(n, y), "ss": np.abs(xs - xs[0]),
            "h": h, "z": z.copy(), "zc": h.copy(), "c": np.zeros(n, np.int8), "ch": np.full(n, -1),
            "tunnel": np.zeros(n, bool), "under": np.zeros(n, bool)}


def test_a_street_over_water_is_spanned_between_its_banks():
    s = np.arange(0, 301, 10.0)
    h = np.where((s > 100) & (s < 200), -1.5, 10.0)
    wet = h < 0
    z, runs = terrain.water_spans(s, h, wet, lambda v: True, lambda a, b: False)
    assert runs == 1 and z[wet].min() > 9.9
    # a road along the water's edge (water on one side only) is left on the ground
    z, runs = terrain.water_spans(s, h, wet, lambda v: False, lambda a, b: False)
    assert runs == 0 and np.allclose(z, h)


def test_a_raised_end_comes_down_over_a_ramp():
    a = _line(1, 0, 200, 12.0)    # on a structure, ending raised
    b = _line(2, 200, 600, 0.0)   # the same road on, at grade
    road_cls = np.zeros(3, np.uint8); road_cls[[1, 2]] = 1
    terrain.ease_ends([a, b], road_cls)
    g = config.TERRAIN_DECK_END_GRADE
    assert abs(b["z"][0] - 12.0) < 1e-6
    assert np.all(np.diff(b["z"]) >= -g * 10 - 1e-6)   # no steeper than the grade
    assert b["z"][-1] == 0.0                           # down on the ground within the ramp's length


def test_a_rail_bridge_comes_up_to_its_neighbours_but_track_at_grade_stays():
    road_cls = np.zeros(1, np.uint8)
    # a bridge piece low on the banks, its neighbour on the embankment 6 m higher: the bridge comes up
    a = _line(1, 0, 300, 20.0); a["which"] = 1
    b = _line(2, 300, 600, 14.0); b["which"] = 1; b["c"][:] = 1
    terrain.ease_ends([a, b], road_cls)
    assert abs(b["z"][0] - 20.0) < 1e-6 and b["z"][-1] < 20.0
    # a deck over a street beside track at grade: the track is not raised to the deck
    c = _line(3, 0, 100, 8.0); c["which"] = 1; c["c"][:] = 1
    d = _line(4, 100, 600, 0.0); d["which"] = 1
    terrain.ease_ends([c, d], road_cls)
    assert np.all(d["z"] == 0.0)


def test_a_ramp_crossing_an_at_grade_expressway_goes_over_it():
    e = _line(1, -200, 200, 0.0)
    r = _line(2, -200, 200, 0.0, y=0.0)
    r["xs"], r["ys"] = np.zeros_like(r["xs"]), r["xs"].copy()   # north-south through the expressway
    r["tunnel"][18:23] = True                                    # a tunnel the dip rule cut
    road_cls = np.zeros(3, np.uint8); road_cls[1], road_cls[2] = 1, 6
    changed, kept = terrain.lift_ramps([e, r], road_cls, [])
    v = int(np.argmin(np.abs(r["ys"])))
    assert changed == 1 and kept == 0
    assert r["z"][v] >= config.TERRAIN_BRIDGE_CLEAR_M["road"] - 1e-6 and not r["tunnel"].any()


def _crossing_ramp(z):
    r = _line(2, -200, 200, z)
    r["xs"], r["ys"] = np.zeros_like(r["xs"]), r["xs"].copy()   # north-south through the expressway
    return r


def test_a_ramp_that_already_runs_under_an_expressway_stays_there():
    # an approach held up off its bridge, 4 m over a ramp on the ground: a clearance short, but the ramp is under it
    e, r = _line(1, -200, 200, 4.0), _crossing_ramp(0.0)
    road_cls = np.zeros(3, np.uint8); road_cls[1], road_cls[2] = 1, 6
    terrain.lift_ramps([e, r], road_cls, [])
    assert np.all(r["z"] == 0.0)
    assert e["z"][20] >= config.TERRAIN_BRIDGE_CLEAR_M["road"] - 1e-6


def test_a_ramp_matched_to_the_bridge_it_passes_under_is_not_on_it():
    from shapely.geometry import LineString
    way = LineString([(-200, 0), (200, 0)])
    chain = {"kind": "road", "st": 1, "layer": 1, "geom": way, "ways": [(way, 1)]}
    e, r = _line(1, -200, 200, 5.5), _crossing_ramp(0.0)
    for q, c in ((e, slice(None)), (r, slice(18, 23))):         # both within reach of the one OSM bridge
        q["c"][c], q["ch"][c] = 1, 0
    r["z"][18:23] = 5.5
    road_cls = np.zeros(3, np.uint8); road_cls[1], road_cls[2] = 1, 6
    assert terrain.crossing_layers(e, 20, (1.0, 0.0), r, 20, (0.0, 1.0), [chain]) == (1, 0)
    assert terrain.crossing_layers(r, 20, (0.0, 1.0), e, 20, (1.0, 0.0), [chain]) == (0, 1)
    terrain.lift_ramps([e, r], road_cls, [chain])
    assert e["z"][20] - r["z"][20] >= config.TERRAIN_BRIDGE_CLEAR_M["road"] - 1e-6


def test_an_expressway_viaduct_holds_its_deck_between_high_points():
    z = np.r_[np.full(5, 15.0), np.full(20, 8.0), np.full(5, 17.0)]
    a = _line(1, 0, 290, z)
    a["c"][:] = 1
    road_cls = np.zeros(2, np.uint8); road_cls[1] = 1
    n = terrain.hold_viaducts([a], road_cls)
    assert n == 20 and np.allclose(a["z"][5:25], 15.0) and a["z"][-1] == 17.0


def test_a_street_beside_an_expressway_bridge_is_at_grade_unless_osm_names_it():
    on = np.array([False, True, True, True])
    ch = np.array([-1, 0, 0, 0])
    chains = [{"kind": "road", "names": frozenset({"Delaware Expressway"})}]
    assert terrain.frontage_samples(on, ch, chains, terrain.name_key("TERMINAL AVE")).tolist() == [False, True, True, True]
    chains = [{"kind": "road", "names": frozenset({"Delaware Expressway", "Terminal Avenue"})}]
    assert not terrain.frontage_samples(on, ch, chains, terrain.name_key("TERMINAL AVE")).any()
    assert terrain.name_key("S BROAD ST") == terrain.name_key("South Broad Street") == "BROAD"


def _settle(lines, cls, streets=None):
    for r in lines:
        r["grp"], r["dz_dip"], r["dk"] = 0, np.zeros(len(r["xs"])), r.get("dk")
    road_cls = np.zeros(max(r["i"] for r in lines) + 1, np.uint8)
    for r, k in zip(lines, cls):
        road_cls[r["i"]] = k
    return terrain.settle_unbridged(lines, road_cls, streets)


def test_a_road_with_nothing_under_it_comes_down_from_its_bridge_at_the_grade():
    from shapely.geometry import LineString
    g, clear = config.TERRAIN_DECK_END_GRADE, config.TERRAIN_BRIDGE_CLEAR_M["road"]
    street = [LineString([(50, -50), (50, 50)])]
    a, b = _line(1, 0, 400, 9.0), _line(2, 400, 1000, 9.0)
    a["c"][3:8] = 1                                        # OSM's bridge over the street, flat ground all round
    n, rows = _settle([a, b], [1, 6], street)
    assert a["z"][5] == clear and abs(a["z"][27] - max(0, clear - g * 200)) < 1e-6
    assert a["z"][-1] == 0.0 and np.all(b["z"] == 0.0) and n > 60 and rows == []


def test_a_deck_between_embankments_needs_no_clearance_over_them():
    from shapely.geometry import LineString
    h = np.full(41, 6.0); h[19:22] = 0.0                  # an embankment 6 m high, cut through by a street
    r = _line(1, 0, 400, 11.5, h=h)
    r["c"][17:24] = 1
    _settle([r], [1], [LineString([(200, -50), (200, 50)])])
    assert np.allclose(r["z"], 6.0, atol=0.51)             # level with its banks, not 5.5 m over them
    # a viaduct stands higher than it must: it keeps its height past the climb from its abutments
    r = _line(1, 0, 1000, 12.0)
    r["c"][10:91] = 1
    _settle([r], [1], [LineString([(500, -50), (500, 50)])])
    assert r["z"][50] == 12.0 and r["z"][10] < 1e-6 and abs(r["z"][20] - 100 * config.TERRAIN_DECK_END_GRADE) < 1e-6


def test_a_road_over_another_or_on_a_measured_deck_stays_up_and_is_listed():
    from shapely.geometry import LineString
    r = _line(1, 0, 1000, 7.0)
    n, rows = _settle([r], [1], [LineString([(500, -50), (500, 50)])])   # a street on the ground, crossing under it
    assert r["z"][50] == config.TERRAIN_BRIDGE_CLEAR_M["road"] and r["z"][0] == 0.0 and r["z"][-1] == 0.0
    assert len(rows) == 1 and rows[0]["crossing"] and abs(rows[0]["x"] - 500) <= 10
    r = _line(1, 0, 1000, 7.0)
    r["dk"] = np.where((r["xs"] > 300) & (r["xs"] < 400), 7.5, np.nan)
    n, rows = _settle([r], [1])
    assert r["z"][35] == 7.0 and r["z"][0] == 0.0 and rows[0]["deck"] and not rows[0]["crossing"]


def test_a_ramp_that_splits_over_an_expressway_does_not_hold_it_up():
    def lines():                                                                   # noqa: E301
        e, r, s = _line(1, -400, 400, 8.0), _line(2, -300, 10, 9.0), _line(3, 10, 300, 9.0)
        r["xs"], r["ys"] = np.zeros_like(r["xs"]), r["xs"].copy()                  # over it, to a split just past it
        s["xs"], s["ys"] = np.zeros_like(s["xs"]), s["xs"].copy()
        for q in (r, s):
            q["dk"] = np.full(len(q["xs"]), 9.0)                                   # the survey has the ramps' deck
        return e, r, s
    e, r, s = lines()
    _settle([e, r, s], [1, 6, 6])
    assert e["z"].max() == 0.0 and r["z"].min() == 9.0
    e, r, s = lines()
    _settle([e, s], [1, 6])                                                        # a ramp that only meets it does
    assert e["z"].max() > 5.0


def test_a_crossing_the_wrong_way_round_is_put_right_by_osms_layers():
    chains = [{"layer": 2, "bname": ""}, {"layer": 3, "bname": ""}]
    a, b = _line(1, -400, 400, 26.0), _line(2, -400, 400, 21.0)      # two ramps: the one OSM has under is over
    b["xs"], b["ys"] = np.zeros_like(b["xs"]), b["xs"].copy()
    for r, k in ((a, 0), (b, 1)):
        r["c"][:], r["ch"][:] = 1, k
    road_cls = np.zeros(3, np.uint8); road_cls[[1, 2]] = 6
    terrain.lift_ramps([a, b], road_cls, chains)
    v = 40
    assert b["z"][v] - a["z"][v] >= config.TERRAIN_BRIDGE_CLEAR_M["road"] - 1e-6
    assert a["z"][0] == 26.0 and a["z"][-1] == 26.0                  # its ends where they were


def test_a_viaduct_over_a_street_bridge_is_based_on_its_deck():
    from pipeline import terrain
    s = np.linspace(0, 1000, 101)
    rail = {"which": 1, "i": 7, "xs": s, "ys": s * 0, "z": s * 0 + 25.0, "zc": s * 0 + 16.0}
    low = {"which": 0, "i": 1, "xs": s * 0 + 505, "ys": s - 500, "z": s * 0 + 20.0, "zc": s * 0 + 20.0}
    high = {"which": 0, "i": 2, "xs": s * 0 + 805, "ys": s - 500, "z": s * 0 + 40.0, "zc": s * 0 + 40.0}
    assert terrain.base_over_decks([rail, low, high], {7}) == 1
    assert abs(np.interp(505, s, rail["zc"]) - 20.0) < 0.1   # drawn gap at any exaggeration: the true 5 m or more
    assert rail["zc"][0] == 16.0 and rail["zc"][-1] == 16.0 and (rail["z"] == 25.0).all()
    assert (low["zc"] == 20.0).all()


def test_a_track_at_grade_does_not_take_the_bridge_of_the_track_beside_it():
    ln, br = np.array([0, 0, 0, 1, 1, 2]), np.array([5, 5, 5, 5, 5, 5])
    on = np.array([True, True, False, True, False, False])
    d, own = np.array([9.0, 9.0, 15.0, 1.0, 12.0, 12.0]), np.array([0.0, 0.0, 0.0, 9.0, 0.0, 0.0])
    # line 0 runs beside the bridge on its own ground, line 1 on it, and line 2 starts where it ends (its approach)
    assert terrain.other_tracks_bridge(ln, br, on, d, own).tolist() == [True, True, True, False, False, False]
