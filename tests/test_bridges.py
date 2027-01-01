"""pipeline/bridges.py: the bridge forms expanded into boxes, against a flat synthetic deck."""
import numpy as np
import pytest
import shapely

from pipeline import bridges
from pipeline.binio import scene_to_lonlat


def _ll(*pts):
    xs, ys = scene_to_lonlat(np.array([p[0] for p in pts], float), np.array([p[1] for p in pts], float))
    return list(zip(xs, ys))


def heights(deck_o=40.0, water=1.0, ground=5.0):
    x = np.arange(-50.0, 1051.0, 10.0)
    xy = np.column_stack([x, np.zeros_like(x)])
    return bridges.Heights(xy, np.full(len(x), water), np.full(len(x), deck_o), water, lambda x, y: ground)


def corners(B, b):
    a, e = B.si[b], B.si[b + 1]
    return [(B.bot[k * 2], B.bot[k * 2 + 1], B.top[k * 2], B.top[k * 2 + 1]) for k in range(a, e)]


def test_block_tower_true_over_water():
    H, B = heights(), bridges.Boxes()
    sq = shapely.Polygon(_ll((0, -2), (4, -2), (4, 2), (0, 2)))
    bridges.expand({"form": "bridge_block", "geometry": sq, "start_year": 1926.5, "end_year": 9999,
                    "bottom": {"ref": "ground", "h": 0}, "top": {"ref": "water", "h": 117.0}}, H, B)
    assert B.count == 1
    for cb, ob, ct, ot in corners(B, 0):
        assert cb == bridges.ON_GROUND and ob == 0
        assert (ct, ot) == (1.0, 117.0)


def test_cable_parabola_and_hangers():
    H, B = heights(), bridges.Boxes()
    line = shapely.LineString(_ll((0, 0), (500, 0), (1000, 0)))
    bridges.expand({"form": "bridge_cable", "geometry": line, "start_year": 1926.5, "end_year": 9999, "level": 1,
                    "anchors": [{"at": 0, "ref": "water", "h": 100.0}, {"at": 2, "ref": "water", "h": 100.0}],
                    "sags": [55.0], "diameter_m": 0.8, "hanger_m": 20.0, "hang": [0],
                    "hanger_bottom": {"ref": "deck", "h": 0.0}}, H, B)
    lv = np.array(B.lvl)
    assert (lv == 1).sum() == 250 and (lv == 2).sum() == 49
    # the lowest piece of cable is at mid-span, 55 m under the anchors
    tops = [min(c[3] for c in corners(B, b)) for b in range(B.count) if B.lvl[b] == 1]
    assert min(tops) == pytest.approx(100.0 - 55.0 + 0.4, abs=0.1)
    # hangers run from the deck (offset 40 over the water's carrier 1) up to the cable
    h = [corners(B, b)[0] for b in range(B.count) if B.lvl[b] == 2]
    assert all(c[0] == 1.0 and c[1] == 40.0 and c[3] >= 40.0 - 1e-6 for c in h)


def test_truss_counts():
    H, B = heights(), bridges.Boxes()
    line = shapely.LineString(_ll((0, 0), (100, 0)))
    bridges.expand({"form": "bridge_truss", "geometry": line, "start_year": 1976, "end_year": 9999, "level": 1,
                    "bottom": {"ref": "deck", "h": -10.0}, "depth_m": 10.0, "panels": 10, "pattern": "warren_verticals",
                    "chord_m": 0.8, "web_m": 0.4}, H, B)
    lv = np.array(B.lvl)
    assert (lv == 1).sum() == 20          # two chords of ten panels
    assert (lv == 2).sum() == 11 + 10     # verticals and diagonals


def test_arch_meets_crown():
    H, B = heights(deck_o=0.0, water=20.0), bridges.Boxes()
    line = shapely.LineString(_ll((0, 0), (70, 0)))
    bridges.expand({"form": "bridge_arch", "geometry": line, "start_year": 1908, "end_year": 9999,
                    "spring": [{"ref": "ground", "h": 0}, {"ref": "ground", "h": 0}], "crown": {"ref": "deck", "h": -2.0},
                    "rib_w_m": 3.0, "rib_d_m": 1.5, "links": "columns", "link_m": 7.0}, H, B)
    mains = [b for b in range(B.count) if B.lvl[b] == 0]
    # the rib's centre at mid-span: deck carrier 20, offset -2, in (c, o) pairs from springings at ground 5
    mid = corners(B, mains[len(mains) // 2])[0]
    assert mid[0] == pytest.approx(20.0, abs=0.5)
    cols = [b for b in range(B.count) if B.lvl[b] == 2]
    assert len(cols) == 9


def test_arcade_piers_stand_on_ground():
    H, B = heights(deck_o=0.0, water=12.0), bridges.Boxes()
    line = shapely.LineString(_ll((0, 0), (200, 0)))
    bridges.expand({"form": "bridge_arcade", "geometry": line, "start_year": 1867, "end_year": 9999,
                    "spans": [20.0, 20.0, 20.0], "piers": [4.0, 4.0], "rise_m": [6.0, 6.0, 6.0], "width_m": 9.0,
                    "spring_h": 1.0, "top": {"ref": "deck", "h": 0.0}}, H, B)
    piers = [b for b in range(B.count) if corners(B, b)[0][0] == bridges.ON_GROUND]
    assert len(piers) == 2


def test_check_part_catches_missing_refs():
    msgs = []
    line = shapely.LineString(_ll((0, 0), (10, 0)))
    bridges.check_part("x", {"form": "bridge_cable", "geometry": line, "anchors": [{"at": 0, "ref": "sky"}], "sags": []}, msgs.append)
    assert any("two or more anchors" in m for m in msgs) and any("height reference" in m for m in msgs)


def test_navd88_and_frac_refs():
    H = heights(deck_o=40.0, water=1.0)
    # a height over the datum scales with the ground: all carrier, no offset
    assert H.at({"ref": "navd88", "h": 3.3}, 100.0, 0.0) == (3.3, 0.0)
    # a quarter of the way from the river (carrier 1, offset 0) up to the deck (carrier 1, offset 40), less 1 m
    c, o = H.at({"ref": "frac", "lo": {"ref": "navd88", "h": 1.0}, "hi": {"ref": "deck", "h": 0.0}, "f": 0.25, "h": -1.0}, 100.0, 0.0)
    assert c == pytest.approx(1.0) and o == pytest.approx(9.0)


def test_truss_top_at_its_own_reference():
    H, B = heights(deck_o=40.0, water=1.0), bridges.Boxes()
    line = shapely.LineString(_ll((0, 0), (60, 0)))
    bridges.expand({"form": "bridge_truss", "geometry": line, "start_year": 1874, "end_year": 1970, "level": 0,
                    "bottom": {"ref": "deck", "h": -12.0}, "top": {"ref": "deck", "h": -1.0}, "depth_m": 99.0,
                    "panels": 5, "pattern": "pratt", "chord_m": 0.8, "web_m": 0.4, "web_level": 2}, H, B)
    tops = [max(c[3] for c in corners(B, b)) for b in range(B.count)]
    # the top chord follows `top`, not `depth_m`
    assert max(tops) == pytest.approx(40.0 - 1.0 + 0.4, abs=0.05)


def test_arcade_hangs_from_its_crowns():
    H, B = heights(deck_o=20.0, water=1.0), bridges.Boxes()
    line = shapely.LineString(_ll((0, 0), (200, 0)))
    bridges.expand({"form": "bridge_arcade", "geometry": line, "start_year": 1915, "end_year": 9999, "level": 0,
                    "spans": [30.0, 18.0], "piers": [6.0], "rise_m": [9.0, 5.4], "width_m": 10.0, "start_m": 10.0,
                    "crown": {"ref": "deck", "h": -2.0}, "top": {"ref": "deck", "h": 0.0}, "crown_d_m": 1.7,
                    "haunch_level": 1}, H, B)
    lv = np.array(B.lvl)
    soffits = [corners(B, b)[0][1] for b in range(B.count) if corners(B, b)[0][0] != bridges.ON_GROUND and B.lvl[b] == 1]
    # every arch's soffit reaches its crown 2 m under the deck and springs `rise` lower
    assert max(soffits) == pytest.approx(20.0 - 2.0, abs=0.3)
    assert 20.0 - 2.0 - 9.0 <= min(soffits) < 20.0 - 2.0 - 7.5   # each slice takes the soffit at its middle
    # the part over the crowns' soffit is at the arcade's level; the haunches under it are illustrative
    assert (lv == 0).sum() > 0 and (lv == 1).sum() > 0
    piers = [b for b in range(B.count) if corners(B, b)[0][0] == bridges.ON_GROUND]
    assert len(piers) == 1 and B.lvl[piers[0]] == 0


def test_deck_taken_at_the_station_on_the_axis():
    # the bridge's deck along y = 0 at 40 m, and a ramp's vertex beside it at 60 m
    xy = np.array([[x, 0.0] for x in np.arange(0.0, 201.0, 10.0)] + [[100.0, 18.0]])
    o = np.array([40.0] * 21 + [60.0])
    H = bridges.Heights(xy, np.ones(len(xy)), o, 1.0, lambda x, y: 5.0, axis=(np.array([0.0, 0.0]), np.array([1.0, 0.0])))
    # a corner 15 m across the deck, nearer the ramp's vertex than the deck's, takes the deck at its station
    assert H.deck(100.0, 15.0) == (1.0, 40.0)


def test_arcade_rise_scales_with_the_valley():
    """With `rise_scales` the arches' rises are carrier (relief): at 1x the soffits are where they would be in true
    metres, and the ground's exaggeration stretches them with the valley."""
    line = shapely.LineString(_ll((0, 0), (200, 0)))
    part = {"form": "bridge_arcade", "geometry": line, "start_year": 1915, "end_year": 9999, "level": 0,
            "spans": [30.0], "piers": [], "rise_m": [9.0], "width_m": 10.0, "start_m": 10.0,
            "crown": {"ref": "deck", "h": -2.0}, "top": {"ref": "deck", "h": 0.0}}
    drawn = {}
    for scales in (False, True):
        H, B = heights(deck_o=20.0, water=1.0), bridges.Boxes()
        bridges.expand(dict(part, rise_scales=scales), H, B)
        bot = [corners(B, b)[0][:2] for b in range(B.count) if corners(B, b)[0][0] != bridges.ON_GROUND]
        drawn[scales] = [[c * ex + o for c, o in bot] for ex in (1.0, 2.0)]
    assert drawn[True][0] == pytest.approx(drawn[False][0])          # the same at 1x
    lo1, lo2 = min(drawn[True][0]), min(drawn[True][1])
    hi1, hi2 = max(drawn[True][0]), max(drawn[True][1])
    assert (hi2 - lo2) == pytest.approx(2.0 * (hi1 - lo1), rel=0.05)  # the rise doubles at 2x
    assert (max(drawn[False][1]) - min(drawn[False][1])) == pytest.approx(hi1 - lo1)   # without it, it stays true


def test_carrier_ref_and_a_landmark_with_no_deck():
    # a structure on a landmark that is not a bridge (City Hall's statue): no deck axis, a given carrier
    part = {"form": "bridge_block", "geometry": shapely.Polygon(_ll((0, 0), (1, 0), (1, 1), (0, 1))),
            "start_year": 1894.91, "end_year": 9999, "bridge_material": "bronze", "material_note": "bronze",
            "bottom": {"ref": "carrier", "c": 13.2, "h": 155.8}, "top": {"ref": "carrier", "c": 13.2, "h": 167.0}}
    B, sup, summary = bridges.build([{"id": "city-hall-tower", "name": "City Hall"}], lambda r: [part], {}, lambda x, y: 5.0)
    assert B.count == 1 and summary[0]["boxes"] == 1
    for cb, ob, ct, ot in corners(B, 0):
        assert (cb, ob, ct, ot) == (13.2, 155.8, 13.2, 167.0)
    assert B.mat[0] == bridges.MATERIALS.index("bronze")
    msgs = []
    bridges.check_part("x", {**part, "top": {"ref": "carrier", "h": 1.0}}, msgs.append)
    assert any("height reference" in m for m in msgs)
    with pytest.raises(ValueError):   # no water on a landmark that is not a bridge
        bridges.build([{"id": "x", "name": "x"}], lambda r: [{**part, "top": {"ref": "water", "h": 1.0}}], {}, lambda x, y: 5.0)


def _open_arcade(**kw):
    line = shapely.LineString(_ll((0, 0), (120, 0)))
    return {"form": "bridge_open_arcade", "geometry": line, "start_year": 1918, "end_year": 9999, "start_m": 10.0,
            "spans": [30.0, 30.0], "piers": [0.0, 5.0, 0.0], "foot_m": [0.0, 12.0, 0.0], "rise_m": [10.0, 10.0], "crown_m": [4.0, 4.0],
            "back_drop_m": [6.0, 6.0], "back_crown_m": 2.5, "width_m": 9.0, "deck_depth_m": 0.9, "shaft_in_m": 0.75, "shaft_w_m": 10.0,
            "wall_m": 1.0, "bay_m": 4.75, "head_m": 1.0, **kw}


def test_open_arcade_is_open_under_its_arches_and_stands_on_its_pier():
    H, B = heights(), bridges.Boxes()
    p = _open_arcade()
    bridges.expand(p, H, B)
    boxes = [(np.array(B.xy[B.si[b] * 2:B.si[b + 1] * 2]).reshape(-1, 2), corners(B, b)[0]) for b in range(B.count)]
    # only the pier between the two arches reaches the ground
    feet = [xy for xy, c in boxes if c[0] == bridges.ON_GROUND]
    assert len(feet) == 1 and feet[0][:, 0].min() == pytest.approx(40.0, abs=0.05) and feet[0][:, 0].max() == pytest.approx(45.0, abs=0.05)
    # the drop under the deck (offset 40 over the carrier 1) of whatever hangs lowest at a station
    def lowest(x):
        return max(41.0 - (c[0] + c[1]) for xy, c in boxes if c[0] > bridges.ON_GROUND and xy[:, 0].min() < x < xy[:, 0].max())
    assert lowest(25.03) == pytest.approx(4.0, abs=0.1)       # the crown's soffit
    assert lowest(10.5) > 9.0                                 # low by the springing
    # and nothing rises over the deck
    assert all(c[2] + c[3] <= 41.0 for _, c in boxes)


def test_open_arcade_turns_with_its_skew():
    H, B = heights(), bridges.Boxes()
    bridges.expand(_open_arcade(skew_deg=25.0), H, B)
    xy = np.array(B.xy[:8]).reshape(-1, 2)
    left, right = xy[xy[:, 1] > 0][:, 0].min(), xy[xy[:, 1] < 0][:, 0].min()
    assert left - right == pytest.approx(9.0 * np.tan(np.radians(25.0)), abs=0.05)


def test_open_arcade_check():
    errs = []
    bridges.check_part("a", _open_arcade(), errs.append)
    assert not errs
    bridges.check_part("a", _open_arcade(piers=[5.0]), errs.append)
    bridges.check_part("a", {**_open_arcade(), "wall_m": None}, errs.append)
    bridges.check_part("a", _open_arcade(deck_z=[1.0]), errs.append)
    assert len(errs) == 3


def test_a_bridge_with_its_own_deck():
    line = shapely.LineString(_ll((0, 0), (100, 0)))
    part = {"form": "bridge_deck", "geometry": line, "start_year": 1918, "end_year": 9999, "width_m": 10.0, "depth_m": 1.0,
            "deck_z": [20.0, 30.0], "water_z": 3.0}
    B, _, summary = bridges.build([{"id": "x", "name": "X"}], lambda r: [part], {}, lambda x, y: 5.0)
    c = corners(B, B.count - 1)[1]   # the last piece's far end
    assert c[2] == pytest.approx(30.0, abs=0.05) and c[3] == pytest.approx(-bridges.DECK_SINK_M, abs=0.01)
    assert summary[0]["water_m"] == 3.0


def test_a_deck_is_drawn_along_its_line_at_its_depth():
    # pieces shorter than the deck is wide lie along a line that runs askew to the axes, and meet at its bend
    from shapely.geometry import LineString, Polygon
    from shapely.ops import unary_union
    lon0, lat0 = -75.16, 39.98
    line = LineString([(lon0, lat0), (lon0 + 0.0004, lat0 + 0.00012), (lon0 + 0.0008, lat0 + 0.00012)])
    H, B = heights(deck_o=10.0, water=1.0), bridges.Boxes()
    bridges.expand({"form": "bridge_deck", "geometry": line, "start_year": 1950, "end_year": 9999, "width_m": 24.0, "depth_m": 1.5}, H, B)
    rings = [Polygon(np.array(B.xy[2 * B.si[i]:2 * B.si[i + 1]]).reshape(-1, 2)) for i in range(B.count)]
    whole, xy = unary_union([r.buffer(1e-6) for r in rings]), bridges._scene(line)
    want = LineString(xy).buffer(12.0, cap_style="flat", join_style="mitre")
    assert B.count > 10 and whole.symmetric_difference(want).area < 0.01 * want.area
    top, bot = np.array(B.top).reshape(-1, 2).sum(axis=1), np.array(B.bot).reshape(-1, 2).sum(axis=1)
    assert np.allclose(top - bot, 1.5 - bridges.DECK_SINK_M)


def test_an_x_truss_draws_both_diagonals_and_one_piece_chords():
    H, B = heights(deck_o=40.0, water=1.0), bridges.Boxes()
    part = {"form": "bridge_truss", "geometry": shapely.LineString(_ll((0, 0), (24, 0))), "start_year": 1926, "end_year": 9999,
            "level": 0, "bottom": {"ref": "water", "h": 50.0}, "top": {"ref": "water", "h": 55.0}, "depth_m": 5.0, "panels": 6,
            "pattern": "x", "chord_m": 1.0, "chord_w_m": 2.4, "web_m": 0.7, "web_w_m": 1.2, "web_level": 2}
    bridges.expand(part, H, B)
    assert B.count == 2 + 2 * 6 and B.lvl.count(0) == 2 and B.lvl.count(2) == 12
    # the chord is 2.4 m wide across its line and 1 m deep
    ys = B.xy[1:8:2]
    assert max(ys) - min(ys) == pytest.approx(2.4, abs=0.05)
    B2 = bridges.Boxes()
    bridges.expand({**part, "panels": 1, "chord_m": 0.0}, H, B2)   # no chords: the two diagonals alone
    assert B2.count == 2
