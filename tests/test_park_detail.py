"""Park detail: walk widths and evergreens from the photo (pipeline/park_photo.py), tree kinds (pipeline/tree_kinds.py), and
OpenStreetMap's ground and furniture (pipeline/park_osm.py)."""
import numpy as np
import pandas as pd
import shapely

from pipeline import config, park_ground, park_osm, park_paths, park_photo, tree_kinds


def test_the_greyest_strip_is_the_walk():
    p = np.where(np.abs(park_photo.ACROSS - 1.0) <= 1.5, 0.05, 0.2) + 0.005 * np.sin(np.arange(len(park_photo.ACROSS)))
    score, width, off = park_photo.strip(p)
    assert park_photo.measured(score, width) and abs(width - 3.0) <= 0.5 and abs(off - 1.0) <= 0.25


def test_a_profile_with_no_walk_and_one_at_the_limit_are_not_read():
    flat = 0.2 + 0.03 * np.sin(np.arange(len(park_photo.ACROSS)) * 1.7)
    assert not park_photo.measured(*park_photo.strip(flat)[:2])
    assert not park_photo.measured(9.0, config.PARK_PHOTO["walk_range_m"][1])


def test_a_tree_off_the_photo_is_not_evergreen():
    assert list(park_photo.evergreen_score(np.full((2, 4), np.nan))) == [-9.0, -9.0]
    assert config.PARK_PHOTO["evergreen"]["cut"] > -9


def test_kinds_go_by_genus():
    k = tree_kinds.KINDS
    assert k[tree_kinds.kind_of("TAXODIUM DISTICHUM - BALD CYPRESS")] == "bald cypress and dawn redwood"
    assert k[tree_kinds.kind_of("MAGNOLIA GRANDIFLORA - SOUTHERN MAGNOLIA")] == "evergreen"
    assert k[tree_kinds.kind_of("MAGNOLIA X SOULANGEANA - SAUCER MAGNOLIA")] == "small flowering"
    assert tree_kinds.kind_of(None) == tree_kinds.kind_of("UNKNOWN") == 0


def test_a_match_is_mutual_and_within_reach():
    i, t = tree_kinds.match(np.array([0.0, 1.0, 50.0]), np.zeros(3), np.array([0.2, 60.0]), np.zeros(2), 3.0)
    assert list(i) == [0] and list(t) == [0]   # the second point's nearest top is nearer the first point


def test_trunk_and_height_must_not_contradict():
    assert list(tree_kinds.size_agrees(np.array([3.0, 3.0, 30.0, np.nan]), np.array([20.0, 5.0, 4.0, 20.0]))) == [False, True, False, True]


def test_open_ground_and_furniture_kinds():
    assert park_osm.ground({"natural": "sand"}) == "sand" and park_osm.ground({"leisure": "garden"}) == "planting"
    assert park_osm.ground({"natural": "wood"}) is None
    assert park_osm.furniture({"amenity": "bench"}) == "bench" and park_osm.furniture({"playground": "basketswing"}) == "play_swing"
    assert park_osm.furniture({"playground": "springy"}) is None and park_osm.furniture({"artwork_type": "mural"}) is None
    # the kinds made after the sort (pipeline/park_ground.py), and the one only traced, have no place in it
    made = {*park_ground.SOFT.values(), "shade_dark", "shade_light", "cleared"}
    assert set(park_paths.AREA_ORDER) == set(park_paths.AREA_KINDS) - made


def test_a_bench_faces_its_tag_or_the_nearest_walk():
    assert np.isclose(park_osm.bearing("90"), 0) and np.isclose(park_osm.bearing("N"), np.pi / 2) and park_osm.bearing("up") is None
    h = park_osm.toward(np.array([shapely.Point(0, 2), shapely.Point(0, 99)]), np.array([shapely.LineString([(-9, 0), (9, 0)])]), 8.0)
    assert np.isclose(h[0], 1.5 * np.pi) and np.isnan(h[1])


def test_community_gardens_are_not_drawn():
    tags = pd.Series(['"garden:type"=>"community"', '"garden:type"=>"botanical"', None, None])
    names = pd.Series([None, "Rose Garden", "Elm Street Community Garden", None])
    assert list(park_osm.community_garden(tags, names)) == [True, False, True, False]


def test_a_marsh_gets_a_loose_edge_and_wet_banks_and_a_court_stays_as_it_is():
    marsh, creek, court = shapely.box(0, 0, 200, 150), shapely.box(50, 0, 56, 150), shapely.box(300, 0, 320, 40)
    g, k, s, row = park_ground.dress([marsh, court], ["wetland", "court"], [1.0, 2.0], [creek])
    assert list(k[row == 1]) == ["court"] and g[-1].equals(court) and s[-1] == 2.0
    kinds = list(k[row == 0])
    n = len(config.PARK_GROUND["fade_m"])
    assert kinds[:n] == ["wetland_soft"] * (n - 1) + ["wetland"]          # from the outside in
    a = [x.area for x in g[:n]]
    assert a == sorted(a, reverse=True) and g[0].within(marsh.buffer(2 * config.PARK_GROUND["wander_m"]))
    banks = [x for x, q in zip(g, k) if q == "shade_dark" and x.intersects(creek)]
    assert banks and all(x.intersection(creek).area < 1e-6 for x in banks)   # beside the channel, never over it


def test_neighbours_that_share_an_edge_still_share_it_when_it_wanders():
    ring = np.array([[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 0.0]])
    assert np.allclose(park_ground._wander(ring)[1:3], park_ground._wander(ring[1:3]))


def test_a_marsh_runs_under_channels_cut_out_of_it():
    creek = shapely.box(50, 20, 60, 130)
    g, k, _, _ = park_ground.dress([shapely.box(0, 0, 200, 150).difference(creek)], ["wetland"], [1.0], [creek])
    full = [x for x, q in zip(g, k) if q == "wetland"]
    assert full and full[0].contains(creek)   # full tone at the water: no pale rim where the edge would have faded in


def test_a_channel_drawn_from_the_photo_replaces_the_mapped_one():
    traced, kind = park_paths.plaza_surfaces()
    new = [t for t, k in zip(traced, kind) if k == "channel"]
    assert len(new) == 1 and len(new[0].interiors) == 1 and new[0].is_valid   # the island
    old = new[0].centroid.buffer(400)
    g, k, _ = park_paths.drop_wet([old, shapely.box(0, 0, 1, 1)], np.array(["channel", "channel"], dtype=object), np.zeros(2), np.array(new, dtype=object))
    assert len(g) == 1 and k[0] == "channel"
