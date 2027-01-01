import numpy as np
from shapely.geometry import box

from pipeline import park_paths


def test_water_under_a_traced_surface_is_left_out_and_other_areas_stay():
    geoms = [box(0, 0, 10, 10), box(0, 0, 10, 10), box(50, 0, 60, 10), box(8, 0, 18, 10)]
    kinds = np.array(["water", "lawn", "water", "water"], dtype=object)
    g, k, s = park_paths.drop_wet(geoms, kinds, np.arange(4.0), np.array([box(-5, -5, 12, 15)], dtype=object))
    assert list(k) == ["lawn", "water", "water"] and list(s) == [1.0, 2.0, 3.0] and len(g) == 3


def test_every_traced_surface_has_a_known_kind():
    g, kinds = park_paths.plaza_surfaces()
    assert len(g) == len(kinds) > 0 and set(kinds) <= set(park_paths.AREA_KINDS)
    assert all(x.is_valid and x.area > 5 for x in g)
