"""Front and party walls (pipeline/walls.py)."""
import numpy as np
from shapely.geometry import box
from shapely.geometry.polygon import orient

from pipeline import walls
from pipeline.geom import exterior_rings


def codes_by_side(polys, pavement, years=None):
    pos, starts, _ = exterior_rings(np.array([orient(p, -1) for p in polys], dtype=object), simplify_m=0)
    n = len(starts) - 1
    start, end = (np.array(years, float).T if years else (None, None))
    codes = walls.wall_codes(pos, starts, np.ones(n, bool), np.arange(n), np.array(pavement, dtype=object), start, end)
    xy = pos.reshape(-1, 2)
    out = []
    for i in range(n):
        sides = {}
        for v in range(starts[i], starts[i + 1] - 1):
            (x0, y0), (x1, y1) = xy[v], xy[v + 1]
            side = "south" if y0 == y1 == polys[i].bounds[1] else "north" if y0 == y1 else \
                   "west" if x0 == x1 == polys[i].bounds[0] else "east"
            sides[side] = int(codes[v])
        assert codes[starts[i + 1] - 1] == walls.UNJUDGED   # the closing vertex
        out.append(sides)
    return out


def test_fronts_party_and_corner():
    street = box(-30, -10, 40, -2)          # pavement south of the houses, a 2 m sidewalk between
    cross = box(-10, -10, -2, 30)           # a cross street west of the corner house
    a, b, c = box(0, 0, 5, 10), box(5, 0, 10, 10), box(20, 0, 25, 10)
    A, B, C = codes_by_side([a, b, c], [street, cross])
    F, P, O = walls.FRONT, walls.PARTY, walls.OTHER
    assert A == {"south": F, "west": F, "east": P, "north": O}    # the corner house fronts two streets
    assert B == {"south": F, "west": P, "east": O, "north": O}
    assert C == {"south": F, "west": O, "east": O, "north": O}


def test_building_between_is_not_a_front():
    street = box(-30, -10, 40, -2)
    front_house, back_house = box(0, 0, 5, 10), box(0, 14, 5, 24)   # a yard between them
    _, back = codes_by_side([front_house, back_house], [street])
    assert back["south"] == walls.OTHER


def test_set_back_house_still_fronts():
    street = box(-30, -10, 40, -2)
    house = box(0, 12, 8, 20)                # a 14 m front garden
    (h,) = codes_by_side([house], [street])
    assert h["south"] == walls.FRONT and h["north"] == walls.OTHER


def test_no_curbs_judges_nothing():
    pos, starts, _ = exterior_rings(np.array([orient(box(0, 0, 5, 10), -1)], dtype=object), simplify_m=0)
    codes = walls.wall_codes(pos, starts, np.ones(1, bool), np.arange(1), None)
    assert not codes.any()


def test_unjudged_rings_keep_zero():
    pos, starts, _ = exterior_rings(np.array([orient(box(0, 0, 5, 10), -1)], dtype=object), simplify_m=0)
    codes = walls.wall_codes(pos, starts, np.zeros(1, bool), np.arange(1),
                             np.array([box(-30, -10, 40, -2)], dtype=object))
    assert not codes.any()


def test_neighbour_gone_before_is_not_party():
    street = box(-30, -10, 40, -2)
    old, new = box(0, 0, 5, 10), box(5, 0, 10, 10)
    _, n = codes_by_side([old, new], [street], years=[(1850, 1950), (1970, 9999)])
    assert n["west"] == walls.OTHER
    _, n = codes_by_side([old, new], [street], years=[(1850, 1990), (1970, 9999)])   # they stood together
    assert n["west"] == walls.PARTY


def podium_codes(tower, base, base_h=20.0, tower_h=70.0):
    pos, starts, _ = exterior_rings(np.array([orient(p, -1) for p in (tower, base)], dtype=object), simplify_m=0)
    return pos, starts, walls.wall_codes(pos, starts, np.ones(2, bool), np.arange(2),
                                         np.array([box(-60, -60, 60, -40)], dtype=object),
                                         height=np.array([tower_h, base_h]))


def test_tower_on_podium_is_blank_only_to_the_podium():
    tower = box(0, 0, 10, 10)
    base = box(-20, -20, 30, 30).difference(tower)          # wraps the tower on all sides
    _, starts, codes = podium_codes(tower, base)
    t = codes[starts[0]:starts[1] - 1]
    assert (t == walls.PODIUM0 + 20).all()


def test_lower_neighbour_on_one_side_stays_lot_line():
    tower, low = box(0, 0, 10, 10), box(10, 0, 20, 10)       # a lower building on one of four sides
    _, starts, codes = podium_codes(tower, low)
    t = codes[starts[0]:starts[1] - 1]
    assert (t == walls.PARTY).sum() == 1 and not (t >= walls.PODIUM0).any()


def test_glass_tower_is_glazed_above_any_lower_neighbour():
    tower, low = box(0, 0, 10, 10), box(10, 0, 20, 10)
    pos, starts, _ = exterior_rings(np.array([orient(p, -1) for p in (tower, low)], dtype=object), simplify_m=0)
    codes = walls.wall_codes(pos, starts, np.ones(2, bool), np.arange(2), np.array([box(-60, -60, 60, -40)], dtype=object),
                             height=np.array([70.0, 20.0]), glass_tower=np.array([True, False]))
    t = codes[starts[0]:starts[1] - 1]
    assert (t == walls.PODIUM0 + 20).sum() == 1 and not (t == walls.PARTY).any()
    low_codes = codes[starts[1]:starts[2] - 1]
    assert (low_codes == walls.PARTY).sum() == 1             # the lower building's wall against the tower stays blank
