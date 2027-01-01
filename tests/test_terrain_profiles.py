"""Profile rules in pipeline/terrain.py: the street dip rule, a bridge's banks, street strokes, and a bridge's deck spine."""
import numpy as np
from shapely.geometry import LineString

from pipeline import config
from pipeline import terrain
import pytest

from pipeline.terrain import _deck_spine, _strokes, bank_rims, deck_clean, deck_own, line_on_own_deck, span_banks, street_deck, street_dip


def _line(width_m: float, depth: float, bank: float = 11.0, n: int = 61):
    s = np.arange(n) * 10.0
    mid = s[-1] / 2
    h = np.where(np.abs(s - mid) < width_m / 2, bank - depth, bank)
    return s, h.astype(float)


def test_street_dip_spans_a_flat_river_bank_to_bank():
    # a 150 m river with 11 m banks (Market Street's span): the whole river is spanned at the banks' height
    s, h = _line(150, 11.0)
    z = street_dip(s, h)
    assert np.allclose(z[np.abs(s - s[-1] / 2) < 70], 11.0)


def test_street_dip_leaves_a_wide_valley_and_a_shallow_dip():
    s, h = _line(config.TERRAIN_STREET_BRIDGE_MAX_M + 60, 11.0)
    assert np.allclose(street_dip(s, h), h)
    s, h = _line(100, config.TERRAIN_STREET_DIP_MIN_M - 1)
    assert np.allclose(street_dip(s, h), h)


def test_street_dip_leaves_a_street_that_goes_down_at_a_street_grade():
    # a V at 8%: deep enough within the window, but no bank steeper than a street
    s = np.arange(61) * 10.0
    h = 6 + 0.08 * np.abs(s - 300)                   # 30 m at the ends, 6 m at the bottom
    assert np.allclose(street_dip(s, h), h)


def test_strokes_join_straight_segments_and_stop_at_a_turn():
    a = np.array([[0.0, 0.0], [100.0, 0.0]])
    b = np.array([[200.0, 2.0], [100.0, 0.0]])      # runs on from a, drawn the other way
    c = np.array([[100.0, 0.0], [100.0, 100.0]])    # a cross street, at 90 degrees
    strokes = _strokes({0: a, 1: b, 2: c}, config.TERRAIN_STREET_JOIN_DEG)
    joined = [st for st in strokes if len(st) == 2][0]
    assert {i for i, _ in joined} == {0, 1}
    assert dict(joined)[1] is True                  # b is walked reversed
    assert [st for st in strokes if st[0][0] == 2] == [[(2, False)]]


def test_deck_spine_follows_the_deck_and_leaves_the_ramp():
    main = {"geom": LineString([(0, 0), (1000, 0)]), "free": [True, False]}
    on = {"geom": LineString([(1000, 0), (1500, 0)]), "free": [False, True]}
    ramp = {"geom": LineString([(1000, 0), (1200, 150)]), "free": [False, True]}
    sp = _deck_spine(0, [main, on, ramp], [0, 1, 2])
    assert sp.length == 1500
    assert tuple(sp.coords[-1]) == (1500.0, 0.0)


def _valley(slope_beyond: float = 0.03):
    # a creek valley: a 60 m floor at 15 m, banks rising at 30% for 50 m to 30 m, then the road climbing on gently
    s = np.arange(0, 1201, 10.0)
    d = np.abs(s - 600)
    h = np.where(d <= 30, 15.0, np.where(d <= 80, 15 + 0.3 * (d - 30), 30 + slope_beyond * (d - 80)))
    return s, h


def test_bank_rims_climb_to_the_tops_of_the_banks():
    s, h = _valley()
    a, b = bank_rims(s, h, 57, 63)                  # a bridge over the floor alone
    assert (s[a], s[b]) == (520.0, 680.0)            # 80 m out, where the 30% banks end


def test_span_banks_carries_a_short_bridge_to_its_bank_tops():
    s, h = _valley()
    z = span_banks(s, h, [(57, 63)])
    assert np.allclose(z[(s > 520) & (s < 680)], 30.0)
    assert np.allclose(z[(s <= 520) | (s >= 680)], h[(s <= 520) | (s >= 680)])


def test_street_dip_spans_a_valley_on_a_street_that_climbs_on_past_it():
    # the highest ground within reach lies far up the road on both sides; the banks' tops are the rims
    s, h = _valley(0.06)
    z = street_dip(s, h)
    assert np.allclose(z[(s > 520) & (s < 680)], 30.0)
    assert np.allclose(z[s < 500], h[s < 500])


def test_raised_runs_finds_a_viaduct_with_its_ramps():
    # a line 6 m over flat ground for 40 m, reached by 1 m ramps; a 10 m stretch at 4 m is too short to be a run
    ss = np.arange(0, 300, 10.0)
    up = np.zeros(len(ss))
    z = np.zeros(len(ss))
    z[7] = z[13] = 1.0
    z[8:13] = 6.0
    z[20] = z[21] = 4.0
    assert terrain.raised_runs(ss, z, up) == [(7, 13, 10)]


def test_raised_periods_draw_a_later_viaduct_at_grade_until_its_date():
    far = terrain.FAR_YEAR
    # the High Line: the line opened 1838, its run came into use in 1904
    assert terrain.raised_periods(1838.0, 9999.0, [(0, 1904.29)]) == [(-far, 1904.29, [0]), (1904.29, far, [])]
    # two runs of one line raised in different years
    assert terrain.raised_periods(1838.0, 9999.0, [(0, 1904.29), (1, 1929.1)]) == [
        (-far, 1904.29, [0, 1]), (1904.29, 1929.1, [1]), (1929.1, far, [])]
    # a run built with its line changes nothing (rule 4 is already kept by the line's own start)
    assert terrain.raised_periods(1838.0, 9999.0, [(0, 1838.0)]) == []
    # a line that closed before its run's date stays at grade all its life
    assert terrain.raised_periods(1838.0, 1900.0, [(0, 1904.0)]) == [(-far, far, [0])]


def test_street_deck_sets_a_measured_deck_split_across_two_segments_as_one_span():
    """A deck the centerline cuts mid-span: run over the joined street, the measured deck holds to the far bank (the
    piece-by-piece run met the slipping bank at the piece's end and kept no deck there)."""
    from pipeline.terrain import street_deck
    ss = np.arange(41) * 5.0
    h = np.where((ss > 30) & (ss < 170), 0.0, 10.0)   # a river 140 m wide between banks 10 m up
    z = np.maximum(h, 10.0)                            # the span drawn level between the banks
    arch = 10.0 + 2.0 * np.sin(np.pi * (ss - 30) / 140)   # the deck crowns 2 m over its banks
    dk = np.where((ss >= 30) & (ss <= 170), arch, np.nan)
    out, car, runs = street_deck(ss, z, h, dk)
    assert runs == 1
    mid = (ss > 30) & (ss < 170)
    assert np.allclose(out[mid], arch[mid])
    assert (car[mid] <= out[mid]).all()


def test_deck_clean_drops_a_structure_crossing_over_the_street():
    s = np.arange(0.0, 200.0, 10.0)
    dk = 8.0 + 0.05 * s
    dk[9:12] += 7.0   # another span over the street, 30 m wide
    out = deck_clean(dk, s)
    assert np.isnan(out[9:12]).all()
    assert np.isfinite(out[:9]).all() and np.isfinite(out[12:]).all()
    assert np.isfinite(deck_clean(dk)[9:12]).all()   # without distances only single outliers go


def test_street_deck_steps_its_end_out_over_a_dip_under_the_approach():
    s = np.arange(0.0, 300.0, 10.0)
    h = np.full(len(s), 11.0)
    h[10] = 9.5                 # a dip beside the abutment (a river wall, a track)
    h[11:25] = 2.0              # the river
    z = np.where(h < 10.0, 9.0, h)
    dk = np.full(len(s), np.nan)
    dk[11:25] = 12.0
    out, _, runs = street_deck(s, z, h, dk)
    assert runs == 1
    assert out[15] == pytest.approx(12.0)
    assert out[10] >= 11.0


def test_street_deck_leaves_a_street_under_a_bridge_over_its_whole_length():
    s = np.arange(0.0, 60.0, 10.0)
    h = np.full(len(s), 8.5)
    z = h + 0.2
    dk = np.full(len(s), 36.5)
    out, _, runs = street_deck(s, z, h, dk)
    assert runs == 0
    assert np.allclose(out, z)


def test_street_deck_sets_a_street_that_ends_on_a_bridge():
    s = np.arange(0.0, 100.0, 10.0)
    h = np.r_[np.full(5, 12.0), np.full(5, 4.0)]
    z = np.r_[np.full(5, 12.0), np.full(5, 5.0)]   # drawn low under the deck it ends on
    dk = np.r_[np.full(4, np.nan), np.linspace(12.5, 14.0, 6)]
    out, _, runs = street_deck(s, z, h, dk)
    assert runs == 1
    assert out[-1] == pytest.approx(14.0)


def test_deck_own_follows_its_deck_and_not_a_bridge_over_it():
    s = np.arange(0.0, 200.0, 10.0)
    z = np.full(len(s), 6.0)                                  # drawn low over the bank
    dk = np.r_[6.2, 6.6, 7.0, 7.4, 7.8, 8.2, 8.6, 9.0, 9.4, 9.8, 10.2, 10.6, 11.0, 11.4, 11.8, 12.0, 12.0, np.nan, np.nan, np.nan]
    own = deck_own(dk, z, s)
    assert np.isfinite(own[:17]).all()                        # climbs past TERRAIN_DECK_OVER_M over its own height
    over = np.full(len(s), np.nan); over[8:11] = 13.0         # a street's bridge 7 m over the line
    assert np.isnan(deck_own(over, z, s)).all()


def test_line_on_own_deck_only_where_measured():
    s = np.arange(0.0, 1000.0, 10.0)
    z = np.full(len(s), 18.0); h = np.zeros(len(s))
    dk = np.full(len(s), np.nan); dk[10:13] = 20.0; dk[80:83] = 16.0   # two crossings 700 m apart
    out = line_on_own_deck(s, z, h, dk)
    assert np.allclose(out[10:13], 20.0) and np.allclose(out[80:83], 16.0)
    assert np.allclose(out[40:50], 18.0)                       # untouched between them, not a straight line
    assert abs(out[30] - 18.0) < 1e-9 and 18.0 < out[13] < 20.0   # eased back at the deck grade


def _trench(n=81, step=5.0, floor=3.0, grade=10.0, half=20.0):
    """A straight line along x at y = 0 in a trench `half` m either side of it, `grade - floor` deep."""
    s = np.arange(n) * step
    x, y = s.copy(), np.zeros(n)
    ground = lambda gx, gy: np.where(np.abs(gy) < half, floor, grade)   # noqa: E731
    return s, x, y, ground


def test_in_cut_finds_a_trench_and_not_level_ground_or_a_shelf():
    s, x, y, ground = _trench()
    h = ground(x, y)
    assert terrain.in_cut(x, y, h, ground).all()
    level = lambda gx, gy: np.full(np.shape(gx), 10.0)   # noqa: E731
    assert not terrain.in_cut(x, y, level(x, y), level).any()
    shelf = lambda gx, gy: np.where(gy > 10, 20.0, 3.0)   # noqa: E731 (a bank on one side only)
    assert not terrain.in_cut(x, y, shelf(x, y), shelf).any()


def test_deck_over_cut_drops_a_street_bridge_over_a_trench_and_keeps_a_viaduct_out_of_it():
    s, x, y, ground = _trench()
    h = ground(x, y)
    cut = terrain.in_cut(x, y, h, ground)
    dk = np.full(len(s), np.nan)
    dk[40:44] = 10.0   # a cross street's deck, at the grade beside the trench
    assert np.isnan(terrain.deck_over_cut(s, dk, cut)).all()
    # a viaduct climbing out of the trench's end: its group reaches past the cut, and is kept whole
    cut2 = cut.copy(); cut2[60:] = False
    dk2 = np.full(len(s), np.nan); dk2[55:70] = np.linspace(6.0, 14.0, 15)
    kept = terrain.deck_over_cut(s, dk2, cut2)
    assert np.isfinite(kept[55:70]).all()
    # the line then stays on the trench floor at the bridge
    z = terrain.line_on_own_deck(s, h.astype(float), h, terrain.deck_over_cut(s, dk, cut))
    assert np.allclose(z, h)


def test_street_tunnel_stays_under_where_its_cover_thins():
    # the Spring Garden Tunnel: covered near both mouths, thin bare-earth cover under the terrace between them
    from pipeline.terrain import street_tunnel_runs
    tun = np.array([0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0], bool)
    ch = np.array([-1, 4, 4, 4, 4, 4, 4, 4, 4, 4, -1])
    out = street_tunnel_runs(tun, ch)
    assert out.tolist() == [False, False] + [True] * 7 + [False, False]
    assert tun[4] == 0   # the input is left as it was


def test_street_tunnel_runs_keep_each_chain_apart():
    from pipeline.terrain import street_tunnel_runs
    tun = np.array([1, 0, 1, 0, 0, 1], bool)
    ch = np.array([1, 1, 1, 2, 2, 2])
    assert street_tunnel_runs(tun, ch).tolist() == [True, True, True, False, False, True]


def test_a_bridges_approach_fill_is_no_rise_to_cut_through():
    # the Betsy Ross Bridge's westbound line: up its approach fill to the abutment, then onto the bridge over ground
    # 12 m lower; the bare earth alone reads the fill's end as a hill narrower than TERRAIN_TUNNEL_MAX_M
    s = np.arange(0.0, 400.0, 10.0)
    h = np.where(s < 200, 12 + 6 * s / 200, 6.0)
    c = np.where(s >= 200, 1, 0)
    assert terrain.dip_rule(s, h)[1].any()
    assert not terrain.dip_rule(s, terrain.ground_seen(s, h, c == 1))[1].any()


def test_ground_seen_keeps_a_hill_between_two_bridges_a_cut():
    # a real rise over the line, the line on bridges on both sides of it whose abutments stand lower than the hill
    s = np.arange(0.0, 600.0, 10.0)
    h = np.full(len(s), 5.0)
    h[(s >= 250) & (s < 350)] = 12.0
    c = np.where((s < 150) | (s >= 450), 1, 0)
    under = terrain.dip_rule(s, terrain.ground_seen(s, h, c == 1))[1]
    assert under[(s >= 250) & (s < 350)].all()


def _street(i, xs, h, z):
    xs = np.array(xs, float)
    return {"which": 0, "grp": 3, "i": i, "xs": xs, "ys": np.zeros(len(xs)), "ss": np.abs(xs - xs[0]), "h": np.array(h, float),
            "z": np.array(z, float), "zc": np.array(z, float), "tunnel": np.zeros(len(xs), bool)}


def test_a_street_that_branches_off_a_deck_begins_on_it():
    # City Avenue over Ridge: the deck at 16.4 m ends its piece mid-bridge; the branch's ground is Ridge's, then the bank
    deck = _street(1, [-30, -20, -10, 0], [16.4, 11, 10, 10], [16.4] * 4)
    branch = _street(2, [0, 10, 20, 30, 40, 50], [10, 10, 11, 14, 16.5, 16.3], [10, 10, 11, 14, 16.5, 16.3])
    out = terrain.street_ends_on_decks([deck, branch])
    assert [(a, b) for a, b, _ in out] == [(2, 1)]
    assert np.allclose(branch["z"], [16.4, 16.425, 16.45, 16.475, 16.5, 16.3]) and np.allclose(deck["z"], 16.4)


def test_a_street_that_stays_low_passes_under_the_deck():
    deck = _street(1, [-30, -20, -10, 0], [16.4, 11, 10, 10], [16.4] * 4)
    low = _street(2, [0, 10, 20, 30], [10, 10, 10, 10], [10, 10, 10, 10])
    assert terrain.street_ends_on_decks([deck, low]) == [] and np.allclose(low["z"], 10)


def test_a_river_bridge_follows_its_measured_deck():
    s = np.arange(0, 101, 10.0)
    dk = np.array([np.nan, 11, 12, 13, np.nan, 15, 14, 13, 12, 11, np.nan])
    z = terrain.deck_along(s, dk, (10.0, 9.0))
    assert z[0] == 10 and z[-1] == 9 and z[4] == 14 and z[5] == 15
    assert terrain.deck_along(s, np.where(s < 40, dk, np.nan), (10.0, 9.0)) is None      # too little of it measured


def test_a_bridge_stands_a_level_higher_only_over_a_bridge_it_crosses():
    from shapely.geometry import LineString
    c = lambda pts, layer: {"st": 1, "layer": layer, "geom": LineString(pts)}   # noqa: E731
    low, over = c([(0, 0), (200, 0)], 1), c([(100, -100), (100, 100)], 2)
    beside, leaving = c([(0, 50), (90, 50)], 3), c([(20, -5), (90, 10)], 3)   # crosses none; leaves `low` at 12 degrees
    top = c([(50, 80), (150, 80)], 3)                                            # crosses `over`, which crosses `low`
    assert terrain.deck_levels([low, over, beside, leaving, top]) == [[], [(100, 2)], [], [], [(50, pytest.approx(2.42, abs=0.01))]]
    # two ramps that each reach layer 3 somewhere: the one on the higher layer where they cross is over the other
    a, b = c([(0, 0), (200, 0)], 3), c([(100, -100), (100, 100)], 3)
    a["ways"] = [(LineString([(0, 0), (150, 0)]), 2), (LineString([(150, 0), (200, 0)]), 3)]
    marks = terrain.deck_levels([a, b])
    assert marks == [[], [(100, 2)]]
    assert [terrain.level_at(marks[1], t, 5.0) for t in (100, 150)] == [2, 1.6]         # and eases off along it


def test_a_railroad_takes_neither_a_bridge_that_crosses_it_nor_a_trolleys():
    cos = np.cos(np.radians([1.0, 15.0, 31.0, 1.0, 1.0]))
    rway = np.array(["rail", "rail", "rail", "tram", "subway"], object)
    assert terrain.rail_own(cos, rway, np.ones(5, bool)).tolist() == [True, True, False, False, False]
    assert terrain.rail_own(cos, rway, np.zeros(5, bool)).tolist() == [True, True, False, True, True]


def test_a_bridge_ends_where_the_one_it_meets_leaves_the_same_way():
    from shapely.geometry import LineString, Point
    a, p = LineString([(0, 0), (30, 0)]), Point(0, 0)
    assert not terrain.goes_on(a, LineString([(0, 0), (30, 4)]), p)            # a siding from a switch on the bank
    assert terrain.goes_on(a, LineString([(0, 0), (-30, 1)]), p)               # the next span
    assert terrain.goes_on(a, LineString([(-20, -3), (0, 0), (20, 3)]), p)     # a ramp that joins a viaduct mid-way


def _forked(tmp_path, monkeypatch, z, h, ground):
    """One road of three vertices whose far end a fork moved 4 m aside, its heights carried to the line drawn."""
    from pipeline import network
    monkeypatch.setattr(terrain, "SCENE", tmp_path)
    old = np.array([[0.0, 0.0], [50.0, 0.0], [100.0, 0.0]], "float32")
    new = old + np.array([[0, 0], [0, 0], [0, 4.0]], "float32")
    si = np.array([0, 3], "uint32")
    np.savez_compressed(tmp_path / network.BEFORE_FORKS, positions=old.reshape(-1), startIndices=si)
    xs, ys, ss = terrain._sample(old.astype(float), 10.0)
    r = {"which": 0, "i": 0, "xs": xs, "ys": ys, "ss": ss, "z": np.full(len(xs), z), "h": np.full(len(xs), h), "zc": np.full(len(xs), h),
         "c": np.array([1] * 6 + [0] * (len(xs) - 6), np.int8), "tunnel": np.zeros(len(xs), bool)}
    n = terrain.to_drawn([r], {"startIndices": si, "positions": new}, ground)
    return n, r


def test_a_deck_keeps_its_height_where_a_fork_moved_the_road(tmp_path, monkeypatch):
    n, r = _forked(tmp_path, monkeypatch, 12.0, 4.0, lambda x, y: 4.0 - y)      # the ground falls away beside it
    assert n == 1 and np.isclose(r["ys"][-1], 4.0) and np.allclose(r["ys"][:6], 0.0)
    assert np.allclose(r["z"], 12.0) and np.allclose(r["zc"], 4.0)
    assert np.isclose(r["ss"][-1], 50 + np.hypot(50, 4))
    assert (r["c"] == 1).all()                                                  # still in the air: still the bridge's


def test_a_road_on_the_ground_takes_the_ground_under_its_new_line(tmp_path, monkeypatch):
    _, r = _forked(tmp_path, monkeypatch, 4.0, 4.0, lambda x, y: 4.0 - y / 10)
    assert np.isclose(r["z"][0], 4.0) and np.isclose(r["z"][-1], 3.6) and np.allclose(r["z"], r["zc"])
    assert (r["c"][6:] == 0).all()
    _, r = _forked(tmp_path, monkeypatch, 4.0, 4.0, lambda x, y: np.where(y > 3.9, 9.0, 4.0))
    assert np.allclose(r["z"], 4.0)                                             # a wall's top beside it is not its ground


def test_a_road_layer_that_is_not_the_one_the_forks_moved_is_refused(tmp_path, monkeypatch):
    from pipeline import network
    monkeypatch.setattr(terrain, "SCENE", tmp_path)
    np.savez_compressed(tmp_path / network.BEFORE_FORKS, positions=np.zeros(4, "float32"), startIndices=np.array([0, 2], "uint32"))
    with pytest.raises(SystemExit):
        terrain.before_forks({"startIndices": np.array([0, 3], "uint32"), "positions": np.zeros((3, 2))})


def test_a_street_tunnels_floor_starts_at_the_foot_of_its_bank():
    from pipeline.terrain import bank_foot
    assert bank_foot(np.array([8.1, 6.0, 4.0, 2.1, 2.0, 1.9]), 2.5, 0.1) == 2.1     # down the bank, not down the street past it
    assert bank_foot(np.array([5.0, 4.9, 4.8]), 2.5, 0.1) == 5.0                    # no bank
