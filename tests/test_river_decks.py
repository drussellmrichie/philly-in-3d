"""The City's lines on the Delaware bridges (pipeline/river_decks.py)."""
import numpy as np
from shapely.geometry import LineString, Point, box

from pipeline import river_decks as rd

CITY = box(-1000, -1000, 500, 1000)                       # the county line at x = 500, in mid-river
DECK = (LineString([(0, 0), (1000, 0)]),)


def _carry(*pts, cls=2, decks=DECK):
    out, rows = rd.carry(np.array([LineString(pts)], object), np.array([cls]), CITY, decks)
    return np.asarray(out[0].coords), rows


def test_a_stray_end_goes_back_to_its_deck_and_on_to_the_far_bank():
    c, rows = _carry((0, 1), (480, 1), (500, 10))
    assert rows[0]["i"] == 0 and round(rows[0]["stray_m"]) == 9
    assert np.allclose(c[:, 1], 1.0)
    assert np.allclose(c[-1], (1000, 1.0))


def test_a_line_keeps_its_own_side_of_the_deck_whichever_way_either_runs():
    for deck in (DECK, (LineString([(1000, 0), (0, 0)]),)):
        c, _ = _carry((0, -6), (500, -6), decks=deck)
        assert np.allclose(c[:, 1], -6.0) and c[-1, 0] == 1000
        c, _ = _carry((500, -6), (0, -6), decks=deck)
        assert np.allclose(c[:, 1], -6.0) and c[0, 0] == 1000


def test_lines_off_the_bridge_and_short_of_the_county_line_stay():
    assert _carry((0, 60), (500, 60))[1] == []            # beside it
    assert _carry((0, 1), (300, 1))[1] == []              # ends on the deck inside the city
    assert _carry((500, -900), (500, 900))[1] == []       # crosses under it
    assert _carry((0, 1), (500, 1), cls=6)[1] == []


def test_the_check_finds_both_faults_and_passes_what_carry_makes():
    bad = [LineString([(0, 1), (480, 1), (500, 10)]), LineString([(0, 1), (500, 1)])]
    got = rd.astray(bad, CITY, DECK)
    assert len(got) == 2 and "off the deck" in got[0][3] and "mid-river" in got[1][3]
    good, _ = rd.carry(np.array(bad, object), np.array([2, 2]), CITY, DECK)
    assert rd.astray(list(good), CITY, DECK) == []
    assert Point(good[0].coords[-1]).distance(Point(1000, 1)) < 1e-6


def test_only_the_end_moves_and_no_line_is_added_or_reordered():
    """markings.load_streets carries the paint on by the vertices that did not move."""
    ls = np.array([LineString([(0, 80), (400, 80)]), LineString([(0, 1), (200, 1.3), (480, 1), (500, 10)])], object)
    out, rows = rd.carry(ls, np.array([3, 2]), CITY, DECK)
    assert len(out) == 2 and out[0] is ls[0] and out[1] is not ls[1] and [r["i"] for r in rows] == [1]
    assert list(out[1].coords)[:3] == list(ls[1].coords)[:3]


def test_the_paint_goes_back_on_the_deck_and_to_the_far_bank_with_its_line():
    """What `carry` makes of the City's line is what markings.carry_on carries the paint along."""
    from pipeline import markings
    city_line = LineString([(0, 1), (200, 1), (480, 1), (500, 10)])
    out, _ = rd.carry(np.array([city_line], object), np.array([2]), CITY, DECK)
    paint = [city_line.parallel_offset(3, "left"), LineString([(500, 7), (480, -2), (0, -2)])]      # the second runs back
    rec = [(1, 0.15, 1950.0, 0, 1, kind, 9999.0, 0) for kind in ("lane", "bike")]
    assert markings.carry_on(paint, rec, {0: city_line}, {0: out[0]}) == 2
    for g, y, far in ((paint[0], 4.0, -1), (paint[1], -2.0, 0)):
        c = np.asarray(g.coords)
        assert np.allclose(c[:, 1], y, atol=0.05) and abs(c[far, 0] - 1000) < 0.1
