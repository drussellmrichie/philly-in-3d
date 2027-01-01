import numpy as np

from pipeline import paint_check as C


def test_paint_on_its_road_passes_and_paint_at_an_old_height_does_not():
    pos = np.array([[0.0, 0.0], [100.0, 0.0]])
    xy, z = C.samples(np.array([0, 2]), pos, np.array([10.0, 20.0]), np.array([True]))
    paint = np.array([[50.0, 5.0], [50.0, 5.0], [50.0, 90.0]])
    d = C.off_road(paint, np.array([15.0, 19.0, 15.0]), xy, z)
    assert d[0] < C.OFF_M < d[1]
    assert np.isinf(d[2])


def test_a_draped_stretch_gives_no_height():
    xy, z = C.samples(np.array([0, 3]), np.array([[0.0, 0.0], [10.0, 0.0], [20.0, 0.0]]),
                      np.array([10.0, -9999.0, 12.0]), np.array([True]))
    assert len(z) == 0 or z.min() > 0
