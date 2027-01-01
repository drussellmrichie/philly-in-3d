"""The road sanity checks (pipeline/road_checks.py) on small hand-made cases: one that each check flags and one near it
that it does not."""
import json
import zlib

import numpy as np
import shapely

from pipeline import config, terrain
from pipeline import road_checks as rc
from pipeline.binio import scene_to_lonlat


def line(pts, z=0.0, o=0.0, g=0.0, cls=5, width=10.0, tunnel=False):
    """A road through `pts` with true heights `z` (a number or one per point), `o` the built part (its `tgo`)."""
    p = np.array(pts, float)
    z = np.broadcast_to(np.asarray(z, float), len(p))
    o = np.broadcast_to(np.asarray(o, float), len(p))
    g = np.broadcast_to(np.asarray(g, float), len(p))
    return {"x": p[:, 0], "y": p[:, 1], "z": z, "h": z * rc.EXAG - o * (rc.EXAG - 1), "g": g,
            "tunnel": np.broadcast_to(tunnel, len(p)), "cls": cls, "width": width}


def world(roads=(), rail=(), **kw):
    return rc.World(rc.build_lines(list(roads)), rc.build_lines(list(rail)), **kw)


def square(x, y, r):
    return shapely.polygons([[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]])


def box(set_, role, cx, cy, along, across, bottom, top, src=0, lvl=0):
    """A box running along x, its corners as elevated.ts orders a deck's (ends at corners 0-3 and 1-2)."""
    a, b = along / 2, across / 2
    xy = np.array([[cx - a, cy + b], [cx + a, cy + b], [cx + a, cy - b], [cx - a, cy - b]], float)
    return rc.Box(set_, role, src, xy, np.full(4, bottom, float), np.full(4, top, float), lvl)


def n(found):
    return len(found[0])


def test_lines_are_filled_between_their_vertices():
    L = rc.build_lines([line([(0, 0), (100, 0)], z=[0, 10])])
    assert len(L.x) == 21 and L.L[0] == 100
    assert np.isclose(L.z[L.s == 50][0], 5.0)


def test_road_on_water():
    river = np.array([square(100, 0, 50)])
    assert n(rc.check_water(world([line([(0, 0), (200, 0)], z=0.4)], water=river))) == 1
    assert n(rc.check_water(world([line([(0, 0), (200, 0)], z=8.0)], water=river))) == 0          # a bridge clears it
    assert n(rc.check_water(world([line([(0, 0), (200, 0)], z=-9.0, tunnel=True)], water=river))) == 0
    assert n(rc.check_water(world([line([(0, 0), (200, 0)], z=0.4)], water=np.array([square(100, 0, 3)])))) == 0


def test_grade_limit_depends_on_the_class():
    steep = [(0, 0), (100, 0)]
    assert n(rc.check_grade(world([line(steep, z=[0, 15], cls=5)]))) == 0       # 15%: a Manayunk street
    assert n(rc.check_grade(world([line(steep, z=[0, 15], cls=1)]))) == 1       # not an expressway
    assert n(rc.check_grade(world([line(steep, z=[0, 40], cls=5)]))) == 1


def test_jump_in_a_step_and_between_pieces():
    drop = line([(0, 0), (50, 0), (60, 0), (110, 0)], z=[12, 12, 2, 2], cls=1)
    assert n(rc.check_jump(world([drop]))) == 1
    two = [line([(0, 0), (50, 0)], z=5), line([(50, 0), (100, 0)], z=2)]
    found, _ = rc.check_jump(world(two))
    assert len(found) == 1 and "pieces" in found[0]["what"]
    turn = [line([(0, 0), (50, 0)], z=5), line([(50, 0), (50, 50)], z=2)]      # a corner, not one road
    assert n(rc.check_jump(world(turn))) == 0


def test_two_level_lines_drawn_apart_are_a_deck_over_a_road():
    ground = [line([(0, 0), (100, 0)], z=10, o=8, g=0, cls=1),
              line([(20, 2), (80, 2)], z=10, o=0, g=0, cls=5)]                  # same height, no `tgo`: drawn 8 m higher
    found, _ = rc.check_deck(world(ground))
    assert len(found) == 1 and found[0]["value"] > 7
    same = [line([(0, 0), (100, 0)], z=10, o=8, cls=1), line([(20, 2), (80, 2)], z=10, o=8, cls=5)]
    assert n(rc.check_deck(world(same))) == 0


def test_a_bridge_deck_with_its_road_below_it():
    road = line([(-50, 0), (50, 0)], z=1.0)                                     # drawn at 2 m
    deck = box("landmark", 0, 0, 0, 20, 12, 5.0, 6.0)
    assert n(rc.check_deck(world([road], boxes=[deck]))) == 1
    on = line([(-50, 0), (50, 0)], z=3.0)                                       # drawn at 6 m, on the deck
    assert n(rc.check_deck(world([on], boxes=[deck]))) == 0
    high = box("landmark", 0, 0, 0, 20, 12, 29.0, 30.0)                         # a tower's strut far overhead
    assert n(rc.check_deck(world([road], boxes=[high]))) == 0
    cable = box("landmark", 0, 0, 0, 4, 0.8, 5.0, 6.0)                          # a suspension cable, low at mid-span
    assert n(rc.check_deck(world([road], boxes=[cable]))) == 0


def test_crossing_without_a_junction():
    over = line([(0, -100), (0, 100)], z=10, cls=2)
    assert n(rc.check_crossing(world([line([(-100, 0), (100, 0)], z=9, cls=1), over]))) == 1
    assert n(rc.check_crossing(world([line([(-100, 0), (100, 0)], z=2, cls=1), over]))) == 0     # clear
    ends = [line([(-100, 0), (0, 0)], cls=1), over]                                             # a junction
    assert n(rc.check_crossing(world(ends))) == 0
    gore = [line([(0, 0), (200, 0)], cls=1), line([(0, -5), (200, 5)], cls=6)]                  # a shallow merge
    assert n(rc.check_crossing(world(gore))) == 0
    streets = [line([(-100, 0), (100, 0)]), line([(0, -100), (0, 100)])]                        # two streets at grade
    assert n(rc.check_crossing(world(streets))) == 0


def test_a_deck_coming_down_within_the_road_it_crosses():
    # a deck 6 m over the street's centreline, ramping to the ground 12 m on: down within the 20 m street's strip
    street = line([(-100, 0), (100, 0)], z=0, cls=2, width=20)
    low = line([(0, -60), (0, 0), (0, 12)], z=[6, 6, 0], cls=1)
    found, _ = rc.check_deck_edge(world([street, low]))
    assert len(found) == 1 and "edge" in found[0]["what"]
    high = line([(0, -60), (0, 20), (0, 60)], z=[6, 6, 0], cls=1)                                  # down past the strip
    assert n(rc.check_deck_edge(world([street, high]))) == 0


def test_tunnel_where_the_data_has_none():
    buried = line([(0, 0), (100, 0)], z=-6, cls=6, tunnel=True)
    assert n(rc.check_tunnel(world([buried]))) == 1
    way = np.array([shapely.linestrings([[0, 5], [100, 5]])])
    assert n(rc.check_tunnel(world([buried], tunnels=way))) == 0


def test_a_road_into_the_ground_needs_an_opening_of_its_own():
    road = line([(0, 0), (50, 0), (60, 0), (140, 0), (150, 0), (200, 0)], z=0, g=[0, 0, 6, 6, 0, 0],
                tunnel=np.array([0, 0, 1, 1, 0, 0], bool))
    at = lambda *x: np.array([shapely.box(q - 4, -5, q + 4, 5) for q in x] or [], object)     # noqa: E731
    assert n(rc.check_mouth(world([road], openings=at()))) == 2
    assert n(rc.check_mouth(world([road], openings=at(55)))) == 1
    assert n(rc.check_mouth(world([road], openings=at(55, 145)))) == 0
    beside = np.array([shapely.box(51, 6, 59, 16), shapely.box(141, 6, 149, 16)], object)     # a railroad's, next to it
    assert n(rc.check_mouth(world([road], openings=beside))) == 2
    thin = line([(0, 0), (50, 0), (60, 0), (140, 0), (150, 0)], z=0, g=1, tunnel=np.array([0, 0, 1, 1, 0], bool))
    assert n(rc.check_mouth(world([thin], openings=at()))) == 0                                # nothing over it to go under
    joined = [line([(0, 0), (50, 0)], z=0), line([(50, 0), (100, 0)], z=0, g=6, tunnel=True)]  # from one piece into the next
    assert n(rc.check_mouth(world(joined, openings=at()))) == 1


def test_an_underpass_the_photo_shows_is_not_a_false_tunnel(monkeypatch):
    buried = line([(0, 0), (100, 0)], z=-6, cls=6, tunnel=True)
    lon, lat = scene_to_lonlat(np.array([50.0]), np.array([0.0]))
    monkeypatch.setattr(config, "ROAD_CHECK_TUNNELS_SEEN", [(lat[0], lon[0], 25.0, "seen")])
    assert n(rc.check_tunnel(world([buried]))) == 0
    monkeypatch.setattr(config, "ROAD_CHECK_TUNNELS_SEEN", [(lat[0] + 0.01, lon[0], 25.0, "elsewhere")])
    assert n(rc.check_tunnel(world([buried]))) == 1


def test_column_on_a_road_and_through_a_deck():
    road = line([(-50, 0), (50, 0)], z=5, width=10)                             # drawn at 10 m
    column = box("road", 1, 0, 0, 1.2, 1.2, 0.0, 20.0, src=3)
    assert n(rc.check_column_road(world([road], boxes=[column]))) == 1
    beside = box("road", 1, 0, 9, 1.2, 1.2, 0.0, 20.0, src=3)
    assert n(rc.check_column_road(world([road], boxes=[beside]))) == 0
    railing = box("footbridge", 1, 0, 0, 4.0, 0.1, 0.0, 20.0, src=3)            # a steep stair's
    assert n(rc.check_column_road(world([road], boxes=[railing]))) == 0
    head = box("road", 1, 0, 0, 1.2, 1.2, 0.0, 10.5, src=3)                     # the road is the deck it holds
    assert n(rc.check_column_road(world([road], boxes=[head]))) == 0

    lower = box("street", 0, 0, 0, 20, 12, 9.0, 10.0, src=8)
    assert n(rc.check_column_deck(world(boxes=[column, lower]))) == 1
    beside = box("road", 0, 0, 0, 20, 12, 19.0, 20.0, src=4)                    # the next track's deck, on one level
    assert n(rc.check_column_deck(world(boxes=[column, beside]))) == 0
    street = box("street", 0, 0, 0, 20, 12, 19.0, 20.0, src=4)                  # or a street bridge's beside it
    assert n(rc.check_column_deck(world(boxes=[column, street]))) == 0
    own = box("road", 0, 0, 0, 20, 12, 9.0, 10.0, src=3)
    assert n(rc.check_column_deck(world(boxes=[column, own]))) == 0


def test_a_street_along_under_an_el_is_among_its_columns():
    street = line([(-50, 0), (50, 0)], z=0, cls=2, width=16)
    el = line([(-50, 0), (50, 0)], z=6, cls=rc.RAIL_CLS, width=4)
    deck = box("rail_el", 0, 0, 0, 20, 8, 11.0, 12.0, src=1)
    column = box("rail_el", 1, 0, 3, 0.8, 0.8, 0.0, 11.0, src=1)
    assert n(rc.check_column_road(world([street], [el], boxes=[deck, column]))) == 0
    across = line([(0, -50), (0, 50)], z=0, cls=2, width=16)
    assert n(rc.check_column_road(world([across], [el], boxes=[deck, column]))) == 1


def test_overlapping_roads():
    a = line([(0, 0), (100, 0)], width=8)
    assert n(rc.check_overlap(world([a, line([(10, 2), (110, 2)], width=16)]))) == 1
    assert n(rc.check_overlap(world([a, line([(10, 14), (110, 14)], width=8)]))) == 0        # beside it
    assert n(rc.check_overlap(world([a, line([(10, 2), (110, 2)], z=9, width=16)]))) == 0    # another level
    assert n(rc.check_overlap(world([a, line([(100, 0), (200, 0)], width=8)]))) == 0         # it runs on


def arc(radius, turn_deg=90.0):
    a = np.linspace(0.0, np.radians(turn_deg), 60)
    return list(zip(radius * np.sin(a), radius * (1 - np.cos(a))))


def turns(*roads, speed=None):
    w = world(list(roads))
    w.speeds = np.full(w.roads.n_lines, np.nan if speed is None else speed)
    return rc.check_turn(w)[0]


def test_min_radius_is_aashtos():
    assert np.isclose(rc.min_radius(55, 1), 55 ** 2 / (15 * 0.19) * 0.3048)
    assert np.isclose(rc.min_radius(25, 5), 25 ** 2 / (15 * 0.23) * 0.3048)


def test_turn_too_tight_for_the_road():
    assert len(turns(line(arc(40.0), cls=1))) == 1                       # an expressway at 55 mph
    assert not turns(line(arc(60.0), cls=6))                             # a loop ramp at 25 mph is legitimately tight
    assert not turns(line(arc(60.0), cls=6), speed=55)                   # ... whatever its mainline is posted at
    assert len(turns(line(arc(30.0), cls=6), speed=55)) == 1             # tighter than a ramp's own speed allows
    assert not turns(line([(0, 0), (60, 0.5), (120, 0)], cls=1))         # vertex noise


def test_a_jog_in_a_road_and_at_a_join():
    jog = line([(0, 0), (60, 0), (66, 4), (130, 4)], cls=1)
    assert len(turns(jog)) == 1                                        # both bends of the step, listed once
    offset = [line([(0, 0), (60, 0)], cls=1), line([(60, 4), (130, 4)], cls=1)]      # two pieces that do not line up
    found = turns(*offset)
    assert len(found) == 1 and "join" in found[0]["what"]


def test_a_lane_dropped_at_a_join_is_no_turn_but_a_kink_there_is():
    wide = line([(0, 0), (60, 0)], cls=1, width=18)
    assert not turns(wide, line([(60, 2), (130, 2)], cls=1, width=14))               # the left curbs in line, a lane gone on the right
    assert not turns(line([(130, 2), (60, 2)], cls=1, width=14), wide)               # ... and drawn the other way
    assert len(turns(wide, line([(60, 5), (130, 5)], cls=1, width=14))) == 1         # neither curb in line: a jog
    assert len(turns(wide, line([(60, 2), (120, 32)], cls=1, width=14))) == 1        # the lane goes, and the road kinks
    assert len(turns(wide, line([(60, 4), (130, 4)], cls=1, width=18))) == 1         # no lane goes


def test_a_forks_two_arms_are_not_one_road():
    arms = [line([(0, 60), (0, 0)], cls=1), line([(8, 60), (0, 0)], cls=1)]
    assert not turns(*arms)


def test_a_street_corner_is_not_a_turn():
    legs = [line([(-60, 0), (0, 0)]), line([(0, 0), (0, 60)]), line([(0, 0), (60, 0)])]     # an intersection
    assert not turns(*legs)
    bent = [line([(-60, 0), (0, 0)]), line([(0, 0), (8, 0), (8, 60)]), line([(0, 0), (0, -60)])]
    assert not turns(*bent)                                              # the bend is at the intersection


def test_a_curve_drawn_with_long_straights_reads_as_its_own_radius():
    a = np.radians(np.arange(0, 61, 10))                                # a 400 m curve, a vertex every 70 m
    assert not turns(line(list(zip(400 * np.sin(a), 400 * (1 - np.cos(a)))), cls=1))


def test_a_streets_turn_is_flagged_only_if_the_drawing_made_it():
    drawn = line([(0, 0), (60, 0), (66, 6), (130, 6)])
    w = world([drawn])
    w.speeds = np.array([np.nan])
    w.source = rc.build_lines([line([(0, 0), (130, 0)])])
    assert len(rc.check_turn(w)[0]) == 1
    w.source = rc.build_lines([drawn])
    assert not rc.check_turn(w)[0]


def test_a_loop_ramp_as_tight_as_the_citys_own_line_is_not_flagged():
    loop = line(arc(30.0), cls=6)
    w = world([loop])
    w.speeds = np.array([np.nan])
    w.source = rc.build_lines([line([(0, 0), (130, 0)])])
    assert len(rc.check_turn(w)[0]) == 1
    w.source = rc.build_lines([loop])
    assert not rc.check_turn(w)[0]
    for kink in (line(arc(18.0, 180.0), cls=6), line(arc(40.0), cls=1)):      # tighter than a loop; an expressway's own lanes
        w = world([kink])
        w.speeds = np.array([np.nan])
        w.source = rc.build_lines([kink])
        assert len(rc.check_turn(w)[0]) >= 1


def test_footprints_on_water_and_across_a_road():
    polys = np.array([square(0, 0, 5), square(100, 0, 8)])
    base, height = np.zeros(2), np.array([19.0, 6.0])
    w = world([line([(50, 0), (150, 0)], width=8)], water=np.array([square(0, 0, 20)]), buildings=(polys, base, height))
    wet, _ = rc.check_building_water(w)
    assert [round(o["x"]) for o in wet] == [0]
    road, _ = rc.check_building_road(w)
    assert [round(o["x"]) for o in road] == [100]
    above = world([line([(50, 0), (150, 0)], z=8, width=8)], buildings=(polys, base, height))   # a viaduct over it
    assert n(rc.check_building_road(above)) == 0


def test_a_building_drawn_in_parts_counts_once():
    polys = np.array([square(0, 0, 5), square(10, 0, 5), square(100, 0, 8)])
    w = world([line([(-50, 0), (150, 0)], width=8)], buildings=(polys, np.zeros(3), np.array([19.0, 6.0, 6.0])))
    assert n(rc.check_building_road(w)) == 3
    w.outlines = np.array([shapely.box(-5, -5, 15, 5)])      # the first two are one building; the third has no outline
    assert n(rc.check_building_road(w)) == 2


def test_baseline_only_goes_down_and_the_ratchet():
    base = {"water": {"count": 3}, "grade": {"count": 2, "reason": "by hand"}}
    new = rc.lowered(base, {"water": 1, "grade": 9, "jump": 4})
    assert new == {"water": {"count": 1}, "grade": {"count": 2, "reason": "by hand"}, "jump": {"count": 4}}
    errs, warns = [], []
    rc.ratchet({"water": 2, "grade": 1, "jump": 1, "deck": 0}, {"water": {"count": 1}, "grade": {"count": 2}, "deck": {"count": 0}},
               errs.append, warns.append)
    assert any("water" in e and "baseline is 1" in e for e in errs) and any("no baseline" in e for e in errs)
    assert len(errs) == 2 and len(warns) == 1 and "lower the baseline" in warns[0]
    errs.clear()
    rc.ratchet({"deck": 1}, {"deck": {"count": 0}}, errs.append, warns.append)      # a zero is a hard zero
    assert len(errs) == 1


def test_a_fault_at_a_new_place_is_an_error_though_the_count_falls():
    def at(x, y):
        lon, lat = scene_to_lonlat(np.array([float(x)]), np.array([float(y)]))
        return {"x": float(x), "y": float(y), "lon": float(lon[0]), "lat": float(lat[0]), "what": "0.0 m apart"}
    base = rc.lowered_places({"crossing": {"count": 3}}, {"crossing": [at(0, 0), at(500, 0), at(900, 0)]})
    assert len(base["crossing"]["places"]) == 3
    errs = []
    rc.ratchet_places({"crossing": [at(5, 5), at(500, 0)]}, base, errs.append)       # fewer, at places it lists
    assert errs == []
    rc.ratchet_places({"crossing": [at(0, 0), at(200, 0)]}, base, errs.append)       # fewer, one of them new
    assert len(errs) == 1 and "a new place" in errs[0]
    # --update-baseline drops what is mended and takes in nothing new
    assert len(rc.lowered_places(base, {"crossing": [at(0, 0), at(200, 0)]})["crossing"]["places"]) == 1


def test_the_worst_list_names_one_to_a_place():
    found = [{"x": 0.0, "y": 0.0}, {"x": 5.0, "y": 0.0}, {"x": 500.0, "y": 0.0}]
    assert rc.spread(found, 20) == [found[0], found[2]]


def test_terrain_read_back_as_the_pipeline_writes_it(tmp_path):
    rng = np.random.default_rng(1)
    today = np.round(rng.uniform(-3, 60, (40, 30)), 1)
    pre = today.copy()
    pre[10:14, 5:9] += 6.0                                                          # a dated cut
    year = np.zeros_like(today)
    year[10:14, 5:9] = 1960
    payload, _ = terrain.encode(today, pre, year)
    (tmp_path / "terrain.bin").write_bytes(zlib.compress(payload))
    (tmp_path / "terrain.json").write_text(json.dumps({"x0": 0.0, "y0": 0.0, "nx": 30, "ny": 40, "cell_m": 5.0,
                                                       "step_m": config.TERRAIN_STEP_M, "file": "terrain.bin"}))
    t = rc.Terrain(tmp_path)
    x, y = (np.arange(30) + 0.5) * 5.0, (np.arange(40) + 0.5) * 5.0
    X, Y = np.meshgrid(x, y)
    assert np.allclose(t.now(X, Y), today, atol=1e-4)
    assert np.allclose(t.over(X, Y), pre, atol=1e-4)


class Flat:
    """A terrain that is flat at `z`."""

    def __init__(self, z):
        self.z = z

    def now(self, x, y):
        return np.full(len(x), float(self.z))

    over = now


def test_profiles_are_drawn_as_the_app_draws_them():
    layer = {"startIndices": np.array([0, 2, 4]), "positions": np.array([0, 0, 100, 0, 0, 9, 100, 9], np.float32),
             "start": np.array([1900.0, 2050.0]), "end": np.array([9999.0, 9999.0])}
    prof = {"startIndices": np.array([0, 3]), "positions": np.array([0, 0, 50, 0, 100, 0], np.float32),
            "tgz": np.array([12.0, 1.0, 2.0 - rc.TUNNEL_OFFSET], np.float32), "tgo": np.array([5.0, 0.0, -3.0], np.float32),
            "which": np.array([0]), "src": np.array([0]), "from": np.array([-1e4]), "until": np.array([1e4])}
    parts = rc.line_parts(layer, prof, 0, Flat(4.0), lambda i: 1, lambda i: 12.0)
    assert len(parts) == 1                                                          # the second is not built yet
    p = parts[0]
    assert np.allclose(p["z"], [12, 4, 2]) and list(p["tunnel"]) == [False, False, True]
    assert np.allclose(p["h"], [12 * 2 - 5, 8, 2 * 2 + 3])                          # tgz*e - tgo*(e-1), never under ground
