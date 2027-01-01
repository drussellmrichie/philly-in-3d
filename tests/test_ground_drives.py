"""The alleys and private drives (pipeline/ground_drives.py)."""
import numpy as np
import pandas as pd
import pytest
import shapely

from pipeline import config, ground_drives as gd
from pipeline.binio import read_layer
from pipeline.paths import SCENE

C = config.GROUND_DRIVES


def test_an_end_at_a_lot_runs_on_under_it_and_a_free_end_does_not():
    lot = np.array([shapely.box(100, -20, 150, 20)], dtype=object)
    line, wall = shapely.LineString([(0, 0), (100, 0)]), np.array([shapely.box(102, -20, 150, 20)], dtype=object)
    assert np.allclose(shapely.get_coordinates(gd.meet(line, shapely.STRtree(lot), shapely.STRtree([]))),
                       [(0, 0), (100, 0), (100 + C["join_m"], 0)])
    assert gd.meet(line, shapely.STRtree(lot), shapely.STRtree(wall)).equals(line)      # a building stands there


def test_only_open_drives_are_asked_for():
    assert not {"parking_aisle", "driveway"} & set(C["services"])
    assert not {"park", "cemetery", "airport"} & set(C["grounds"])
    assert {"gravel", "dirt", "unpaved"} <= set(C["unpaved"])


def test_a_shaded_alley_passes_on_the_land_cover_and_a_lawn_on_neither():
    q = pd.DataFrame([dict(n=50, lit=2, grey=0, m=50, low=0, hard=45),       # shaded, on the land cover's road
                      dict(n=50, lit=50, grey=45, m=50, low=5, hard=20),     # grey on the photo
                      dict(n=50, lit=50, grey=45, m=50, low=40, hard=5),     # grey, but grass in the land cover
                      dict(n=50, lit=50, grey=5, m=50, low=30, hard=10),     # a lawn
                      dict(n=50, lit=0, grey=0, m=50, low=0, hard=10)])      # all in shadow, and nothing else known
    assert gd.passes(q.assign(alley=True)).tolist() == [True, True, False, False, False]


def test_a_drive_on_ground_cleared_since_the_land_cover_is_left_out():
    q = pd.DataFrame([dict(n=50, lit=50, grey=5, m=50, low=0, hard=50),      # paved in 2022, bare soil on the photo
                      dict(n=50, lit=50, grey=32, m=50, low=0, hard=50),     # the photo nearly shows paving
                      dict(n=50, lit=5, grey=0, m=50, low=0, hard=50)])      # shadow
    assert gd.passes(q.assign(alley=False)).tolist() == [False, True, True]
    assert gd.passes(q.assign(alley=True)).tolist() == [True, True, True]    # an alley may be tan concrete


def test_a_road_is_as_wide_as_its_unbroken_run_and_unknown_where_it_has_no_edge():
    on = np.zeros((4, 33), bool)
    on[0, 11:21] = True          # 5 m across the line
    on[1, 18:24] = True          # 3 m, beginning a metre beside it
    on[2] = True                 # a yard paved all across
    assert np.allclose(gd.strip(on, 0.5), [5.0, 3.0, np.nan, np.nan], equal_nan=True)


def test_an_alley_drawn_through_garages_is_moved_to_run_beside_them():
    walls = np.array([shapely.box(0, 0.5, 60, 10), shapely.box(0, -20, 60, -6)], dtype=object)
    inside, clear = shapely.LineString([(0, 1), (60, 1)]), shapely.LineString([(0, -3), (60, -3)])
    a, b = gd.cleared(np.array([inside, clear], dtype=object), walls)
    assert not a.intersects(walls[0]) and a.distance(inside) <= C["shift_m"]
    assert b.equals(clear)


@pytest.mark.skipif(not (SCENE / "ground_drives.json").exists(), reason="no drives built")
def test_no_drive_crosses_a_building_or_water():
    import geopandas as gpd
    from pipeline.geom import to_scene_xy
    _, a = read_layer(SCENE, "ground_drives")
    xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"].astype(int)
    lines = np.array([shapely.LineString(xy[st[i]:st[i + 1]]) for i in range(len(st) - 1)], dtype=object)
    walls = to_scene_xy(gpd.read_parquet(SCENE / "buildings_joined.parquet", columns=["geometry"]).geometry).values
    for shapes in (walls, gd.polygons("water")):
        i, j = shapely.STRtree(shapes).query(lines, predicate="intersects")
        cut = shapely.length(shapely.intersection(lines[i], shapely.make_valid(shapes[j])))
        assert (cut > 0.5).sum() == 0
    assert a["width"].min() >= min(C["narrow_m"], C["alley_width_range_m"][0]) - 0.1 and a["width"].max() <= C["width_range_m"][1] + 0.1
