"""pipeline/osm_features.py: the pure parts (track pieces, stair parts) and the start year."""
import math

import numpy as np
import shapely
from shapely.geometry import LineString

from pipeline import osm_features as of


def test_street_pieces_cut_where_the_street_changes_and_drop_off_street_track():
    segs = np.array([LineString([(0, 0), (100, 0)]), LineString([(100, 0), (200, 0)])], dtype=object)
    tree = shapely.STRtree(segs)
    # 2 m off the first street, then 2 m off the second, then 30 m away from both
    track = LineString([(10, 2), (190, 2), (190, 40)])
    out = of.street_pieces(track, tree, np.arange(2), near_m=6.0)
    owners = [j for _, j in out]
    assert owners == [0, 1]
    # the two pieces meet: the first ends where the second starts
    assert out[0][0].coords[-1] == out[1][0].coords[0]
    # nothing of the 38 m leg off the street is kept
    assert max(p.bounds[3] for p, _ in out) <= 6.0


def test_stair_parts_subway_and_el():
    sub = of.stair_parts(np.array([0.0, 0.0]), 0.0, elevated=False, flip=False)
    assert [k for _, _, k in sub] == [0, 1, 1, 1]
    opening = sub[0][0]
    L, W = of.E["stair_l_m"], of.E["stair_w_m"]
    assert math.isclose(opening.area, L * W, rel_tol=1e-6)
    # its long side runs along the street's direction (angle 0: x)
    x0, y0, x1, y1 = opening.bounds
    assert math.isclose(x1 - x0, L) and math.isclose(y1 - y0, W)
    el = of.stair_parts(np.array([0.0, 0.0]), math.pi / 2, elevated=True, flip=False)
    assert [k for _, _, k in el] == [2, 2, 2]
    assert [h for _, h, _ in el] == sorted(h for _, h, _ in el)


def test_features_start_at_the_extract_year_not_before():
    # the three start at their data's date, never at a researched earlier one
    assert of.FROM == 2026.0 - 1.5
    assert not (of.MANUAL / "osm_feature_dates.yaml").exists()


def test_config_fade_matches_the_app():
    # SCENE_FADE_YEARS mirrors fadeYears in app/src/main.ts: data-dated starts rely on the two being equal
    import re
    from pipeline import config
    from pipeline.paths import ROOT
    main = (ROOT / "app" / "src" / "main.ts").read_text(encoding="utf-8")
    assert float(re.search(r"fadeYears: ([0-9.]+)", main).group(1)) == config.SCENE_FADE_YEARS


def test_a_stair_stands_clear_of_buildings_roadways_and_other_stairs():
    from shapely.geometry import box
    E, half = of.E, of.E["stair_w_m"] / 2 + of.E["rail_t_m"]
    # a sidewalk 4 m wide between a building (north of y = 4) and a roadway (south of y = 0)
    wall, road = box(-50, 4, 50, 20), box(-50, -10, 50, 0)
    p, moved = of.clear_place(np.array([0.0, 2.0]), 0.0, [wall], [road])
    assert moved == 0 and np.allclose(p, [0, 2])                   # clear already: left where OSM has it
    p, moved = of.clear_place(np.array([0.0, 5.0]), 0.0, [wall], [road])
    assert moved > 0 and E["curb_gap_m"] + half <= p[1] <= 4 - half and abs(p[0]) < 1e-9
    # a stair already there: the next one goes along the sidewalk, not over it
    other = box(-2.5, 0.3, 2.5, 3.7)
    p, moved = of.clear_place(np.array([0.0, 2.0]), 0.0, [wall, other], [road])
    assert abs(p[0]) >= 2.5 + E["stair_l_m"] / 2
    # no sidewalk wide enough within reach
    assert of.clear_place(np.array([0.0, 2.0]), 0.0, [box(-50, 1, 50, 20)], [road]) is None


def test_no_grave_on_paths_buildings_water_woods_or_the_edge():
    from pipeline.config import CEMETERY as C
    poly = shapely.box(0, 0, 200, 100)
    path, house, pond = shapely.box(0, 48, 200, 50), shapely.box(20, 10, 40, 30), shapely.box(60, 60, 80, 80)
    tree, wood, lawn = shapely.Point(100, 25).buffer(8), shapely.box(140, 0, 200, 100), shapely.box(0, 80, 30, 100)
    trees = shapely.union(tree, wood)
    got = dict((k, g) for g, k in of.ground_parts(poly, trees, wood, path, house, pond, lawn))
    field = shapely.union(got[of.FIELD], got[of.FIELD_SHADED])
    for g, clear in ((path, C["clear_m"]), (house, C["clear_building_m"]), (poly.boundary, C["clear_edge_m"])):
        assert field.distance(g) > clear - 0.3
    for g in (pond, wood, lawn):
        assert field.intersection(g).area < 1
    assert got[of.FIELD_SHADED].intersection(tree).area > 0.9 * tree.area      # one tree is not a wood
    parts = list(got.values())
    assert abs(sum(p.area for p in parts) - shapely.union_all(parts).area) < 1            # no overlaps
    assert abs(sum(p.area for p in parts) - (poly.area - shapely.difference(shapely.union(pond, wood), path).area)) < 5


def test_row_direction_by_hand_measured_or_by_rule():
    lot = shapely.box(0, 0, 100, 40)
    assert of.rows_of(lot, None) == (0.0, "rule")
    assert of.rows_of(lot, (60, 5.0, 20))[1] == "measured"
    assert of.rows_of(lot, (60, 2.5, 20))[1] == "rule"          # not clear, and off the lot's own directions
    assert of.rows_of(lot, (93, 2.5, 20))[1] == "measured"
    h = of.hand_grounds()["way/571848217"]
    assert 0 < h["keep"] < 1 and h["wall"] and h["lawn"].area > 100 and h["sources"]
