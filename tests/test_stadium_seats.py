"""Rows of seats and aisles on a stadium's stands (pipeline/stadium_seats.py): only on slopes that rise from the field."""
import numpy as np
import shapely

from pipeline import config, stadium_seats


def _stand():
    """A stand along x = 0..60 rising north from a field south of it: a lower bank (y 0..20, 2 m up, 0.4 a metre), a 7 m
    wall, an upper bank (y 20..40, 0.6 a metre); a gap at x 28..32; behind it, a roof that falls away (y 45..60)."""
    i, j = np.mgrid[0:60, 0:60] + 0.5
    z = np.where(i < 20, 2 + 0.4 * i, np.where(i < 40, 17 + 0.6 * (i - 20), np.where(i > 45, 30 - 0.5 * (i - 45), 0)))
    ok = (z > 0) & ~((j > 28) & (j < 32))
    return np.where(ok, z, 0.0), ok


def test_rows_lie_on_the_banks_and_nowhere_else():
    z, ok = _stand()
    field = shapely.box(0, -60, 60, -5)
    parts = [shapely.box(0, 0, 28, 60), shapely.box(32, 0, 60, 60)]
    rows, aisles = stadium_seats.lines(z, ok, 0.0, 0.0, field, parts, [1.0, 2.0])
    r, a = (shapely.union_all([g for g, _ in x]) for x in (rows, aisles))
    assert r.intersection(shapely.box(0, 2, 60, 18)).length > 600      # the lower bank has its rows
    assert r.intersection(shapely.box(0, 22, 60, 38)).length > 600     # and the upper
    for lines in (r, a):
        assert lines.intersection(shapely.box(28.01, 0, 31.99, 60)).length == 0   # none crosses the gap
        assert lines.intersection(shapely.box(0, 42, 60, 60)).length == 0         # none on the roof behind
    assert {h for g, h in rows if g.bounds[0] > 30} == {2.0}           # each at the height of the part under it


def test_rows_are_a_rows_depth_apart_on_either_bank():
    z, ok = _stand()
    rows, _ = stadium_seats.lines(z, ok, 0.0, 0.0, shapely.box(0, -60, 60, -5), [shapely.box(0, 0, 60, 60)], [1.0])
    for lo, hi in ((3, 17), (23, 37)):
        n = shapely.union_all([g for g, _ in rows]).intersection(shapely.LineString([(14, lo), (14, hi)]))
        count = len(shapely.get_parts(n))
        assert abs((hi - lo) / count - config.SEATS["row_m"]) < 0.15
