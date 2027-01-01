"""Dating rules in pipeline/terrain.py: a rail line's banks past its band."""
import numpy as np

from pipeline import terrain


def test_rail_reach_dates_a_yard_fill_past_the_band_and_leaves_a_bluff():
    from rasterio.transform import Affine
    from shapely.geometry import LineString
    n, cell = 120, 5.0
    tr = Affine(cell, 0, -300.0, 0, cell, -300.0)                 # row 0 the south edge, as the scene grid
    ys = -300 + (np.arange(n) + 0.5) * cell
    xs = ys.copy()
    h = np.full((n, n), 10.0, np.float32)
    yard = (ys[:, None] > 10) & (ys[:, None] < 60) & (np.abs(xs)[None, :] < 150)
    h[yard] += 3.0                                                # a yard's fill beside the line, out to 60 m
    bluff = ys[:, None] < -40
    h[np.broadcast_to(bluff, h.shape)] += 10.0                    # an upland reaching off the grid south of it
    year = np.zeros((n, n), np.float32)
    band = np.broadcast_to(np.abs(ys)[:, None] <= 30, h.shape)
    year[band] = 1851.0
    pre = h.copy()
    wn = np.zeros((n, n), bool)
    line = LineString([(-300, 0), (300, 0)])
    mask = terrain.rail_reach(h, wn, year, pre, band.copy(), [(line.buffer(15), 1851.0)], ["rail"], (n, n), tr, cell)
    past = yard & ~band
    assert mask[past].mean() > 0.9 and np.all(year[mask] == 1851.0)
    assert np.all(pre[mask] < h[mask])
    assert not mask[np.broadcast_to(bluff, h.shape)].any()


def _plain(n=80):
    """A gently sloped plain, 10 m high, falling 0.05 m a cell to the east (x)."""
    return np.tile(10.0 - 0.05 * np.arange(n), (n, 1)).astype(np.float32)


def test_closed_pits_finds_a_dug_pit_and_leaves_a_creek_channel():
    z = _plain()
    z[20:32, 20:32] -= 8.0            # a pit with sheer walls: a quarry or a dry dock
    z[50:54, 10:80] -= 6.0            # a ravine as deep and as steep, open to the grid's east edge: a creek drains
    no_water = np.zeros(z.shape, bool)
    pit, spill = terrain.closed_pits(z, no_water, np.zeros(z.shape, bool), 5.0)
    assert pit[26, 26] and pit[21, 30]
    assert not pit[52, 40].any() and not pit[52, 79]
    assert not pit[5, 5]
    assert abs(spill[26, 26] - z[19, 26]) < 1.0 and spill[5, 5] == z[5, 5]   # filled to its rim


def test_closed_pits_leaves_a_ravine_closed_by_a_fill_where_a_stream_runs():
    z = _plain()
    z[50:54, 10:70] -= 6.0            # the ravine, closed at its east end by a culverted fill (the plain stands at 70+)
    no_water = np.zeros(z.shape, bool)
    stream = np.zeros(z.shape, bool)
    stream[51:53, 10:70] = True
    assert terrain.closed_pits(z, no_water, np.zeros(z.shape, bool), 5.0)[0][52, 40]   # unmarked, it reads as a pit
    assert not terrain.closed_pits(z, no_water, stream, 5.0)[0].any()


def test_closed_pits_leaves_a_hollow_that_drains_to_the_water():
    z = _plain()
    z[20:32, 20:32] -= 8.0
    water = np.zeros(z.shape, bool)
    water[26, 26] = True              # today's water in it: a pond or a basin open to the river
    assert not terrain.closed_pits(z, water, np.zeros(z.shape, bool), 5.0)[0].any()


def test_street_deck_sets_a_span_on_its_measured_deck_and_leaves_a_higher_bridge_alone():
    s = np.arange(0.0, 200.0, 10.0)
    h = np.full(len(s), 20.0)
    h[5:15] = 2.0                                  # a river 100 m wide between banks 20 m high
    z = h.copy()
    z[5:15] = 14.0                                 # the span the rule draws, 6 m under the deck
    dk = np.full(len(s), np.nan)
    dk[4:16] = 20.0                                # the measured deck, level with the banks
    out, car, runs = terrain.street_deck(s, z, h, dk)
    assert np.allclose(car[4:16], 20.0)   # level with its banks: no built height
    assert runs == 1 and np.allclose(out[4:16], 20.0) and np.allclose(out[:4], 20.0)
    dk[4:16] = 32.0                                # an expressway 12 m over the street's ends: not its deck
    out, car, runs = terrain.street_deck(s, z, h, dk)
    assert runs == 0 and np.allclose(out, z)


def test_a_street_under_an_expressway_viaduct_or_beside_its_ramp_is_taken_off_the_bridge():
    s = np.arange(0.0, 120.0, 10.0)
    n = len(s)
    h = np.full(n, 11.0)                           # flat ground, the street's own level
    on = np.zeros(n, bool); on[3:9] = True         # matched to the expressway's bridge in plan
    inside = np.ones(n, bool)
    dk = np.full(n, np.nan); dk[3:9] = 18.5        # the viaduct's deck, 7.5 m over the street and the ground beside
    off, meet = terrain.street_off_road_bridge(s, h, h, dk, on, inside)
    assert off[3:9].all() and not off[:3].any() and not meet.any()
    # a street on its own deck over a trench (the bare earth dips 6 m under it): it stays on the bridge
    h2 = h.copy(); h2[3:9] = 5.0
    assert not terrain.street_off_road_bridge(s, h2, h2, dk, on, inside)[0].any()
    # a deck that meets the ground beside it (an abutment 2 m under the deck): its own bridge
    g = h.copy(); g[2] = 16.5
    assert not terrain.street_off_road_bridge(s, h, g, dk, on, inside)[0].any()
    # outside the survey's fetched tiles nothing is decided
    assert not terrain.street_off_road_bridge(s, h, h, dk, on, np.zeros(n, bool))[0].any()
    # a short piece matched along its whole length (Kelly Drive under US 1): the ground at its own ends stands for the
    # ground beside it
    k = np.arange(4)
    assert terrain.street_off_road_bridge(s[k], h[k], h[k], np.full(4, 30.0), np.ones(4, bool), np.ones(4, bool))[0].all()
    # beside a ramp, with deck points only where the street meets a crossing street's deck at its end
    dk = np.full(n, np.nan); dk[8] = 12.8
    off, meet = terrain.street_off_road_bridge(s, h, h, dk, on, inside)
    assert off[3:9].all() and meet[8] and meet.sum() == 1


def test_pit_cells_take_a_quarry_bench_the_bank_rule_dated_but_not_other_dated_ground():
    shape = (20, 20)
    pit = np.zeros(shape, bool); pit[8:12, 8:12] = True
    h = np.zeros(shape, np.float32)
    pre = h.copy()
    year = np.zeros(shape, np.int32)
    und = np.zeros(shape, bool)
    und[9, 9] = True; year[9, 9] = 1830; pre[9, 9] = -4.0      # a bench the raised-bank rule lowered to its grade
    year[10, 10] = 1850; pre[10, 10] = 3.0                       # a dated rail fill in the pit: its own rule
    year[11, 11] = 1850                                          # a corridor's bed left at today's height
    cells = terrain.pit_cells(pit, np.zeros(shape, bool), year, und, pre, h)
    assert cells[9, 9] and cells[11, 11] and not cells[10, 10]
    assert cells[6, 8] and not cells[5, 8]                       # two cells round the pit


def test_split_runs_drops_a_line_beside_a_branch_bridge_and_keeps_one_on_a_bridge():
    # samples every 10 m; a bridge chain 0 of 1,100 m; the line beside it from the chain's start for 350 m, then on at grade
    c = np.zeros(60, np.int8); ch = np.full(60, -1); tt = np.zeros(60)
    c[10:45] = 1; ch[10:45] = 0; tt[10:45] = np.arange(35) * 10.0
    assert terrain.split_runs(c, ch, tt, {0: 1100.0, 1: 300.0}, 50.0) == [(10, 44)]
    # a line on a 300 m bridge from abutment to abutment
    c2 = np.zeros(60, np.int8); ch2 = np.full(60, -1); tt2 = np.zeros(60)
    c2[10:41] = 1; ch2[10:41] = 1; tt2[10:41] = np.arange(31) * 10.0
    assert terrain.split_runs(c2, ch2, tt2, {0: 1100.0, 1: 300.0}, 50.0) == []
    # beside the middle of the bridge only, with nothing under it before or after (the railroad under the High Line)
    c4 = c.copy(); ch4 = ch.copy(); tt4 = tt.copy(); tt4[10:45] += 32.0
    assert terrain.split_runs(c4, ch4, tt4, {0: 1100.0, 1: 300.0}, 50.0, rail=True) == [(10, 44)]
    # ... but a ramp on a bridge keeps it: its match often fails at both ends
    assert terrain.split_runs(c4, ch4, tt4, {0: 1100.0, 1: 300.0}, 50.0) == []
    # a line that goes straight on onto the next structure (another chain) is on it
    c3 = c.copy(); ch3 = ch.copy(); c3[45:50] = 1; ch3[45:50] = 1
    assert terrain.split_runs(c3, ch3, tt, {0: 1100.0, 1: 300.0}, 50.0) == []


def test_a_surveyed_deck_runs_between_its_heights_and_never_under_the_ground():
    xs = np.arange(0, 110, 10.0); ys = np.zeros(11); h = np.full(11, 5.0); h[6] = 30.0
    z = terrain.surveyed_deck(xs, ys, xs, h, [[80, 2, 24.0], [20, -2, 12.0]])   # in any order along the line
    assert z[0] == z[1] == z[9] == z[10] == 5.0
    assert z[2] == 12.0 and z[5] == 18.0 and z[6] == 30.0 and z[8] == 24.0


def test_a_chain_of_ramp_ways_is_a_ramp_and_a_chain_with_an_expressway_way_is_not():
    def way(i, lons, hw):
        return {"type": "way", "id": i, "tags": {"highway": hw, "bridge": "yes", "layer": "2"},
                "geometry": [{"lon": x, "lat": 39.95} for x in lons]}
    js = {"elements": [way(1, [-75.200, -75.199], "motorway_link"), way(2, [-75.199, -75.198], "motorway_link"),
                       way(3, [-75.190, -75.189], "motorway"), way(4, [-75.189, -75.188], "motorway_link")]}
    chains = terrain._structure_chains(js)
    assert len(chains) == 2
    assert sorted(c["link"] for c in chains) == [False, True]


def test_a_short_bridge_across_a_river_bridge_is_not_on_it():
    def way(i, pts, tags):
        return {"type": "way", "id": i, "tags": {"bridge": "yes", **tags}, "geometry": [{"lon": x, "lat": y} for x, y in pts]}
    river = "Benjamin Franklin Bridge"
    js = {"elements": [
        way(1, [(-75.150, 39.954), (-75.130, 39.954)], {"highway": "motorway", "layer": "3", "name": river}),
        way(2, [(-75.1416, 39.9537), (-75.1416, 39.9543)], {"highway": "motorway", "layer": "1", "name": "Delaware Expressway"}),
        way(3, [(-75.1417, 39.9537), (-75.1417, 39.9543)], {"railway": "subway", "layer": "1", "name": "Market-Frankford Line"}),
        way(4, [(-75.148, 39.95405), (-75.132, 39.95405)], {"railway": "subway", "layer": "3", "name": "PATCO High Speed Line"}),
        way(5, [(-75.140, 39.954), (-75.139, 39.9525)], {"highway": "motorway_link", "layer": "3"})]}   # leaves it
    on = {n: c["bname"] for c in terrain._structure_chains(js) for n in (c["own_names"] or {"ramp"})}
    assert on == {river: river, "PATCO High Speed Line": river, "ramp": river,
                  "Delaware Expressway": None, "Market-Frankford Line": None}


def test_off_bridges_leaves_out_a_bridge_along_the_line_and_keeps_one_across_it():
    from shapely.geometry import LineString
    line = LineString([(0, 0), (1000, 0)])
    along = LineString([(400, 3), (600, 3)])          # the line's own bridge over a valley
    across = LineString([(800, -50), (800, 50)])      # a street's bridge over the line
    parts = terrain.off_bridges(line, [along, across], 25.0)
    assert len(parts) == 2
    (a0, a1), (b0, b1) = [(p.coords[0][0], p.coords[-1][0]) for p in parts]
    assert a0 == 0 and 395 <= a1 <= 405 and 595 <= b0 <= 605 and b1 == 1000
    assert terrain.off_bridges(line, [across], 25.0)[0].equals(line)
    assert terrain.off_bridges(line, [], 25.0)[0].equals(line)


def test_span_banks_spans_a_bridge_run_that_reaches_the_path_end_over_a_dip():
    s = np.arange(0.0, 200.0, 10.0)
    h = np.full(len(s), 11.0)
    h[3:15] = 5.5                    # a dip under the deck
    h[15:] = 13.0
    z = terrain.span_banks(s, h, [(2, len(s) - 1)])   # the bridge's run runs on to the path's last sample
    assert (z[3:15] > 9.0).all() and np.all(np.diff(z[2:]) >= -1e-9)
    z2 = terrain.span_banks(s, h, [(2, 16)])           # its own ends inside the path: left as it is
    assert np.allclose(z2, h)


def test_rim_plane_runs_straight_across_a_band_on_a_slope():
    h = np.tile(np.arange(20, dtype=np.float32) * 2.0, (12, 1))   # a slope rising 2 m a cell to the east
    h[:, 6:14] = 5.0                                               # a band cut into it (a bluff's foot)
    band = np.zeros(h.shape, bool)
    band[:, 6:14] = True
    z = terrain.rim_plane(h, band)
    # the rims are at 10 m (col 5) and 28 m (col 14): straight between them, 2 m a cell
    assert np.allclose(z[6, 6:14], 10.0 + 2.0 * np.arange(1, 9), atol=0.05)
    assert np.array_equal(z[~band], h[~band])
    assert z[band].max() <= 28.0 + 1e-3
