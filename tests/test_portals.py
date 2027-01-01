"""The portals' cuts into the dated terrain (pipeline/portals.py apply_cuts; docs/terrain.md section 5, Portals)."""
import numpy as np

from pipeline import config
from pipeline.portals import MATERIALS, apply_cuts


def grid():
    today = np.full((3, 3), 10.0, np.float32)
    pre = today.copy()
    year = np.zeros((3, 3), np.float32)
    return today, pre, year


def test_cut_lowers_and_dates_an_undated_cell():
    today, pre, year = grid()
    stats = apply_cuts(today, pre, year, (np.array([4]), np.array([3.0]), np.array([1900.0])))
    assert stats == {"cells": 1, "redated": 0}
    assert today.ravel()[4] == 3.0
    assert pre.ravel()[4] == 10.0          # the ground before the cut is today's ground before it
    assert year.ravel()[4] == 1900.0


def test_lowest_floor_wins_and_shallower_cells_are_left():
    today, pre, year = grid()
    idx = np.array([0, 0, 1])
    floor = np.array([6.0, 4.0, 9.99])    # cell 1's floor is within 5 cm of the ground: not a cut
    yr = np.array([1880.0, 1880.0, 1880.0])
    stats = apply_cuts(today, pre, year, (idx, floor, yr))
    assert stats["cells"] == 1
    assert today.ravel()[0] == 4.0
    assert today.ravel()[1] == 10.0 and year.ravel()[1] == 0


def test_a_dated_cell_keeps_its_earlier_ground_and_takes_the_later_date():
    today, pre, year = grid()
    today.ravel()[2] = 8.0; pre.ravel()[2] = 12.0; year.ravel()[2] = 1950.0   # an earlier rule's dated cut
    stats = apply_cuts(today, pre, year, (np.array([2, 5]), np.array([5.0, 5.0]), np.array([1960.0, 1940.0])))
    assert today.ravel()[2] == 5.0 and pre.ravel()[2] == 12.0 and year.ravel()[2] == 1960.0
    assert stats["redated"] == 1


def test_never_drawn_early():
    today, pre, year = grid()
    year.ravel()[3] = 1990.0; today.ravel()[3] = 9.0
    apply_cuts(today, pre, year, (np.array([3]), np.array([2.0]), np.array([1900.0])))
    assert year.ravel()[3] == 1990.0      # a later dated change keeps its date: the cut is drawn late, not early


def test_materials_match_the_app():
    from pathlib import Path
    ts = (Path(__file__).resolve().parent.parent / "app" / "src" / "scene" / "portals.ts").read_text(encoding="utf-8")
    assert "['" + "', '".join(MATERIALS) + "']" in ts
    for c in config.PORTAL["class"].values():
        assert c["depth_m"] > c["clear_m"] > 0 and 0 < c["grade"] < 0.1


def test_tunnel_date_by_bbox_and_only_verified_entries_date():
    from pipeline.portals import load_tunnel_dates, tunnel_date
    dates = [{"id": "a", "bbox": [-75.2, 39.9, -75.1, 40.0], "year": 1921, "status": "verified"}]
    assert tunnel_date(-75.15, 39.95, dates)["year"] == 1921
    assert tunnel_date(-75.25, 39.95, dates) is None
    for e in load_tunnel_dates():
        assert e["status"] == "verified" and e["sources"] and len(e["bbox"]) == 4


def _run(h, z, tunnel):
    n = len(h)
    return {"xs": np.arange(n) * 10.0, "ys": np.zeros(n), "ss": np.arange(n) * 10.0, "h": np.array(h, float),
            "z": np.array(z, float), "zc": np.array(z, float), "tunnel": np.array(tunnel, bool)}


def test_an_open_trench_between_two_covers_splits_the_tunnel_and_lies_on_its_floor():
    from pipeline.portals import split_open_stretches
    # mouths on the floor at 3 m; a cover (10 m), an open trench (3.5 m) 60 m long, a cover; the tunnel's z set 7 m
    # under the ground, as the profile sets it
    h = [3, 10, 10, 3.5, 3.5, 3.4, 3.5, 3.5, 3.6, 3.5, 10, 10, 3]
    tun = [False] + [True] * 11 + [False]
    z = [hh - 7.0 if t else hh for hh, t in zip(h, tun)]
    r = _run(h, z, tun)
    n, mouths = split_open_stretches([r], [0])
    assert n == 1 and mouths == {(0, 3), (0, 9)}
    assert not r["tunnel"][3:10].any() and r["tunnel"][1:3].all() and r["tunnel"][10:12].all()
    assert np.allclose(r["z"][3:10], r["h"][3:10]) and np.allclose(r["zc"][3:10], r["h"][3:10])


def test_a_swell_nothing_crosses_is_no_cover():
    from pipeline.portals import split_open_stretches
    h = [3, 5, 6, 6, 5, 3]
    r = _run(h, [3] * 6, [False] + [True] * 4 + [False])
    r["c"] = np.zeros(6, int)
    assert split_open_stretches([r], [0], None, lambda k, a, b: False)[0] == 1
    assert not r["tunnel"].any() and np.allclose(r["z"], h)
    for c, over in ((0, True), (2, False)):                            # a street over it, or OpenStreetMap's tunnel
        r = _run(h, [3] * 6, [False] + [True] * 4 + [False])
        r["c"] = np.full(6, c)
        split_open_stretches([r], [0], None, lambda k, a, b: over)
        assert r["tunnel"][1:5].all()


def test_a_run_open_from_mouth_to_mouth_is_no_tunnel():
    from pipeline.portals import split_open_stretches
    h = [-0.6, -0.4, 0.4, 1.0, 1.7, 2.4, 3.4]                          # the I-95 cap at Chestnut Street, not built yet
    r = _run(h, [-0.6] + [-8.0] * 5 + [3.4], [False] + [True] * 5 + [False])
    r["c"] = np.array([0] + [2] * 5 + [0])
    assert split_open_stretches([r], [0], None, lambda *a: True, lambda *a: True) == (1, set())
    assert not r["tunnel"].any() and np.allclose(r["z"], h)


def test_a_short_stretch_under_a_street_on_the_ground_stays_hidden():
    from pipeline.portals import split_open_stretches, trim_mouths
    h = [3, 3.1, 3.1, 3.1, 3.1, 3]
    r = _run(h, h, [False] + [True] * 4 + [False])
    r["c"] = np.zeros(6, int)
    street = lambda k, a, b: a <= 2 <= b  # noqa: E731
    assert split_open_stretches([r], [0], None, lambda *a: True, None, street)[0] == 0 and r["tunnel"][1:5].all()
    # and a run's end is drawn in only as far as the street
    h = [3, 3.1, 3.1, 3.1, 3.1, 10, 10, 10, 3]
    r = _run(h, [3, 3.1, 3.1, 3.1, 3.1, 1, 1, 1, 3], [False] + [True] * 7 + [False])
    assert trim_mouths(r, [(1, 7)], lambda a, b: a <= 3 <= b) == [(3, 7)]


def test_a_line_does_not_cross_itself():
    from shapely.geometry import LineString
    from pipeline.portals import crossing_test
    r = _run([3, 5, 5, 5, 3], [3] * 5, [False, True, True, True, False])
    r.update(which=0, i=7, xs=10.0 * np.arange(5), ys=np.zeros(5))
    itself = (0, 7, LineString([(0, 0.1), (15, -0.1), (40, 0.1)]))
    assert not crossing_test([r], [itself])(0, 1, 3)
    assert crossing_test([r], [itself, (0, 8, LineString([(20, -30), (20, 30)]))])(0, 1, 3)
    assert crossing_test([r], [itself, (1, 7, LineString([(20, -30), (20, 30)]))])(0, 1, 3)


def test_a_run_starts_where_its_cover_does():
    from pipeline.portals import trim_mouths
    h = np.array([2.0, 2.0, 2.0, 2.0, 4.0, 9.0, 9.0, 9.0, 4.0, 2.0, 2.0])
    r = {"h": h, "z": np.full(11, 1.0), "zc": np.full(11, 1.0), "ss": np.arange(11) * 5.0, "xs": np.arange(11) * 5.0,
         "tunnel": np.r_[False, np.ones(8, bool), False, False]}
    assert trim_mouths(r, [(1, 8)]) == [(4, 8)]                      # two samples out on the open floor
    assert not r["tunnel"][1:4].any() and r["tunnel"][4:9].all() and (r["z"][1:4] == 2.0).all()
    flat = {**r, "h": np.full(11, 2.0), "tunnel": np.r_[False, np.ones(8, bool), False, False]}
    assert trim_mouths(flat, [(1, 8)]) == [(1, 8)]                   # a building over the line: no cover in the ground


def test_a_covered_tunnel_and_a_short_gap_stay_whole():
    from pipeline.portals import split_open_stretches
    h = [3, 10, 10, 10, 10, 3.2, 3.2, 10, 10, 10, 3]   # a 20 m gap (two samples): under open_len_m
    tun = [False] + [True] * 9 + [False]
    r = _run(h, [hh - 7.0 if t else hh for hh, t in zip(h, tun)], tun)
    assert split_open_stretches([r], [0])[0] == 0 and r["tunnel"][1:10].all()


def test_a_tunnel_sample_lifted_to_its_cover_goes_back_to_the_floor():
    from pipeline.portals import split_open_stretches
    h = [3, 3, 10, 10, 3, 3]
    tun = [False, False, True, True, False, False]
    r = _run(h, h, tun)   # the deck step leaves the line on the cover's top
    split_open_stretches([r], [0])
    assert np.allclose(r["z"][2:4], 3.0) and np.allclose(r["zc"][2:4], 3.0)


def test_a_short_tunnel_under_kept_ground_is_a_cover_and_one_under_a_deck_is_not():
    from pipeline.portals import earth_cover
    # a park over the line: the bare earth stands 6.5 m over the floor between the mouths
    r = _run([3, 9.5, 9.5, 9.5, 3], [3, 2.5, 2.5, 2.5, 3], [False, True, True, True, False])
    assert earth_cover(r, 1, 3, 5.0)
    # a narrow fill (under cover_len_m of it) is no cover
    r = _run([3, 3, 9.5, 3, 3], [3, 2.5, 2.5, 2.5, 3], [False, True, True, True, False])
    assert not earth_cover(r, 1, 3, 5.0)
    # a street's deck is left out of the bare earth: the ground there is the trench's floor
    r = _run([3, 3.1, 3.2, 3.1, 3], [3, -4, -4, -4, 3], [False, True, True, True, False])
    assert not earth_cover(r, 1, 3, 5.0)


def test_a_line_along_a_covers_edge_is_not_an_open_trench():
    # I-76 under the deck east of 30th Street Station: the centreline runs along the deck's river wall, so the ground
    # at the line dips toward the water, while across the line the deck stands over it
    from pipeline.portals import split_open_stretches
    h = [3, 10, 10, 3.5, 3.5, 3.4, 3.5, 3.5, 3.6, 3.5, 10, 10, 3]
    tun = [False] + [True] * 11 + [False]
    r = _run(h, [hh - 7.0 if t else hh for hh, t in zip(h, tun)], tun)
    off = np.arange(-6, 7) * 2.5
    H = np.where(off < 0, 10.0, np.where(off > 2.5, -1.0, r["h"][:, None]))   # the deck, the line, the bank to the water
    assert split_open_stretches([r], [0], lambda k: (H, off, 15.0))[0] == 0 and r["tunnel"][1:12].all()


def test_a_carriageway_beside_its_trenchs_wall_is_open():
    # I-676 at 19th Street: two carriageways in one trench, each centreline a few metres from the wall on its side
    from pipeline.portals import split_open_stretches
    h = [3, 10, 10, 3.5, 3.5, 3.4, 3.5, 3.5, 3.6, 3.5, 10, 10, 3]
    tun = [False] + [True] * 11 + [False]
    off = np.arange(-6, 7) * 2.5
    r = _run(h, [hh - 7.0 if t else hh for hh, t in zip(h, tun)], tun)
    H = np.where(off < -4, 10.0, r["h"][:, None])                             # the wall 5 m off, the trench beyond
    assert split_open_stretches([r], [0], lambda k: (H, off, 15.0))[0] == 1 and not r["tunnel"][3:10].any()
    # a slot narrower than the class's trench between two covers is not one
    r = _run(h, [hh - 7.0 if t else hh for hh, t in zip(h, tun)], tun)
    H = np.where(np.abs(off) > 5, 10.0, r["h"][:, None])
    assert split_open_stretches([r], [0], lambda k: (H, off, 15.0))[0] == 0


def test_a_run_whose_line_lies_on_open_ground_is_no_tunnel():
    from pipeline.portals import split_open_stretches
    # the dip rule marked a level stretch of expressway: the line is on the ground, and the ground at the floor
    r = _run([3, 3.2, 3.3, 3.3, 3], [3, 3.2, 3.3, 3.3, 3], [False, True, True, True, False])
    assert split_open_stretches([r], [0]) == (1, set()) and not r["tunnel"].any()
    # open from its mouth for 40 m, then under a cover: the portal moves in to the cover's edge
    h = [3, 3.1, 3.1, 3.1, 3.1, 3.1, 10, 10, 10, 3]
    r = _run(h, [3, 3.1, 3.1, 3.1, 3.1, 3.1, 1, 1, 1, 3], [False] + [True] * 8 + [False])
    n, mouths = split_open_stretches([r], [0])
    assert n == 1 and mouths == {(0, 5)} and not r["tunnel"][:6].any() and r["tunnel"][6:9].all()
    # under level ground, the line itself deep below it: a tunnel
    r = _run([3] * 12, [3] + [-7] * 10 + [3], [False] + [True] * 10 + [False])
    before = r["tunnel"].copy()
    split_open_stretches([r], [0])
    assert (r["tunnel"] == before).all()


def _street(i, xs, h, z, tunnel, chain=0):
    """A city street along x as the profiles hold it: in a street's tunnel (chain 0) at every sample `tunnel` marks."""
    t = np.array(tunnel, bool)
    return {"which": 0, "i": i, "xs": np.array(xs, float), "ys": np.zeros(len(xs)), "ss": np.abs(np.array(xs, float) - xs[0]),
            "h": np.array(h, float), "z": np.array(z, float), "zc": np.array(z, float), "tunnel": t,
            "c": np.where(t, 2, 0), "ch": np.where(t, chain, -1)}


CHAINS = [{"kind": "street", "st": 2}]
bank = lambda x, y: np.interp(x, [0, 23, 29, 71, 77, 200], [5, 5, 10, 10, 5, 5]) + 0.0 * np.asarray(y)   # noqa: E731


def test_a_streets_mouth_is_where_its_bank_rises():
    from pipeline.portals import street_mouths
    xs = np.arange(0, 101, 10.0)
    r = _street(0, xs, bank(xs, 0), np.full(11, 5.0), (xs >= 30) & (xs <= 70))
    assert street_mouths([r], CHAINS, [4], lambda i: 5.0, bank) == [0]
    hid = np.flatnonzero(r["tunnel"])
    near, far = r["xs"][hid[0] - 1], r["xs"][hid[-1] + 1]          # the open samples at its two mouths
    assert 23 <= near <= 24.5 and 75.5 <= far <= 77
    assert np.allclose(r["h"][[hid[0] - 1, hid[-1] + 1]], bank(np.array([near, far]), 0))
    assert len({len(v) for v in r.values() if isinstance(v, np.ndarray)}) == 1      # every array took the new samples


def test_a_bank_met_at_an_angle_moves_the_mouth_out():
    from pipeline.portals import street_mouths
    skew = lambda x, y: bank(np.asarray(x) + np.asarray(y), y)     # noqa: E731   the bank's foot runs at 45 degrees
    xs = np.arange(0, 101, 10.0)
    r = _street(0, xs, skew(xs, 0 * xs), np.full(11, 5.0), (xs >= 30) & (xs <= 70))
    street_mouths([r], CHAINS, [4], lambda i: 5.0, skew)
    hid = np.flatnonzero(r["tunnel"])
    assert r["xs"][hid[0] - 1] <= 19.0 and r["xs"][hid[-1] + 1] >= 81.0


def test_a_tunnel_goes_on_into_the_next_line_and_a_street_over_it_does_not():
    from pipeline.portals import carry_street_tunnels
    # the first line ends inside the bank at x = 72; the next starts there and comes down to the floor
    a = _street(0, [10, 20, 30, 50, 72], bank(np.array([10, 20, 30, 50, 72]), 0), [5] * 5, [0, 0, 1, 1, 1])
    b = _street(1, [72, 74, 84, 94], bank(np.array([72, 74, 84, 94]), 0), bank(np.array([72, 74, 84, 94]), 0), [0] * 4)
    assert carry_street_tunnels([a, b], CHAINS, [4, 4], bank) == 0
    assert b["tunnel"].tolist() == [True, True, False, False] and b["z"][0] == 5.0
    # a street on top of the bank, matched to the tunnel under it from end to end, with streets on the top at both ends
    top = _street(0, [40, 50, 60], [10] * 3, [5] * 3, [1] * 3)
    w, e = _street(1, [40, 30], [10] * 2, [10] * 2, [0] * 2), _street(2, [60, 69], [10] * 2, [10] * 2, [0] * 2)
    flat = lambda x, y: np.full(np.shape(x), 10.0)                 # noqa: E731
    assert carry_street_tunnels([top, w, e], CHAINS, [4, 4, 4], flat) == 1
    assert not top["tunnel"].any() and np.allclose(top["z"], 10.0)


def test_a_streets_class_is_its_own_pass():
    from pipeline.portals import _cls_of
    assert _cls_of({"which": 0, "i": 0, "grp": 3}, [4], None, CHAINS) is None     # the other classes' pass leaves streets alone
    c = config.PORTAL["class"]["street"]
    assert 4.0 <= c["clear_m"] <= 5.0
