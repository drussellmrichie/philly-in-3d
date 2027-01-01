"""pipeline/parking_lots.py: a lot is cut by what it touches and keeps the rest."""
import numpy as np
import shapely
import shapely.affinity

from pipeline import config
from pipeline.parking_lots import _cut


def test_cut_removes_only_what_the_cutters_cover():
    lot = shapely.box(0, 0, 100, 50)
    apart = shapely.box(500, 500, 600, 550)
    street = shapely.buffer(shapely.LineString([(50, -10), (50, 60)]), 6.0, cap_style="flat")
    park = shapely.box(90, 0, 120, 50)
    out, removed = _cut(np.array([lot, apart], dtype=object), [street, park], "test")
    assert abs(removed - (12 * 50 + 10 * 50)) < 1e-6
    assert out[1].equals(apart)
    assert not shapely.intersects(shapely.buffer(out[0], -1e-6), street)


def test_lots_start_at_the_photo_less_the_fade():
    assert config.PARKING_LOTS["photo_year"] - config.SCENE_FADE_YEARS == 2023.5
    assert config.PARKING_LOTS["min_m2"] >= 175.0


def test_stall_rows_follow_the_long_side_and_skip_thin_lots():
    from pipeline.parking_lots import stall_frame
    wide = shapely.affinity.rotate(shapely.box(0, 0, 100, 40), 30, origin=(0, 0))
    ang, code = stall_frame(wide)
    assert abs(ang - np.radians(30)) < 1e-6 and 1 <= code <= 255
    thin = shapely.box(0, 0, 100, config.PARKING_STALLS["min_width_m"] - 1)
    assert stall_frame(thin)[1] == 0


def test_a_place_whose_drives_are_traced_gives_no_lot():
    from pipeline.parking_lots import traced_ground
    from shapely.geometry import Point
    from pipeline.binio import lonlat_to_scene
    ground = shapely.union_all(traced_ground())
    x, y = lonlat_to_scene(np.array([-75.1826]), np.array([39.9556]))   # the station's west drive
    assert ground.distance(Point(x[0], y[0])) < 30
