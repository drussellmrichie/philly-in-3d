"""The stadiums' measured plans (pipeline/stadium_plans.py) and the ground inside a sunken ballpark (sunken_fields.py)."""
import numpy as np
from shapely.geometry import Polygon, box

from pipeline import config
from pipeline.stadium_plans import PLANS
from pipeline.sunken_fields import outlines, sink


def test_each_deck_is_a_bank_that_rises_from_its_front_to_its_back():
    for name, plan in PLANS.items():
        for d in plan["decks"]:
            assert len(d["front"]) == len(d["back"]) >= 2, (name, d["name"])
            for f, b in zip(d["front"], d["back"]):
                run = np.hypot(b[0] - f[0], b[1] - f[1])
                assert 0.05 < (b[2] - f[2]) / run < 0.9, (name, d["name"], f, b)


def test_each_mass_is_a_simple_outline_with_a_top():
    for name, plan in PLANS.items():
        for m in plan["masses"]:
            p = Polygon(m["ring"])
            assert p.is_valid and p.area > 20 and m["z"] > m.get("z0", -8), (name, m["name"])


def test_the_ground_in_a_bowl_is_level_and_nothing_else_moves():
    m = {"x0": 0.0, "y0": 0.0, "cell_m": 5.0}
    today = np.full((40, 40), 5.0, np.float32)
    today[20, 20] = -3.0             # lower already
    pre, year, was = today.copy(), np.zeros_like(today), today.copy()
    pre[19, 20], year[19, 20] = 8.0, 1950.0      # a dated cell keeps its earlier ground
    n = sink(today, pre, year, m, [(box(80, 80, 120, 120), -1.9)])
    assert n == (today != was).sum() > 60
    assert np.isclose(today[20, 20], -1.9) and np.isclose(today[18, 18], -1.9) and today[5, 5] == 5.0
    assert pre[19, 20] == 8.0 and np.isclose(pre[18, 20], -1.9)


def test_the_two_bowls_made_level():
    got = outlines()
    assert len(got) == 2 and all(r.is_valid and 15_000 < r.area < 30_000 for r, _ in got), [r.area for r, _ in got]
    assert config.TERRAIN_SUNKEN_FIELD_M >= 5.0      # one ground cell


def test_a_plans_parts_are_clean_steps_that_do_not_cross_and_leave_the_field_open():
    from pipeline.stadium_parts import FT, parts, pieces
    for name, plan in ((n, p) for n, p in PLANS.items() if p["decks"]):
        assert all(p.is_valid and p.area > 0 for p, _ in pieces(plan)), name
        got = parts(plan, box(2.6e6, 2.0e5, 2.8e6, 2.6e5))
        area = sum(p.area for p, _ in got)
        import shapely
        u = shapely.union_all([p for p, _ in got])
        assert area - u.area < 0.002 * area, name                      # no two cross
        assert len(got) < 220 and max(h for _, h in got) < 75, (name, len(got))
        assert not any(p.interiors for p, _ in got)
        assert (u.convex_hull.area - u.area) * FT * FT > 5000, name    # the field
