"""Treetops from the LiDAR tree-height grid (pipeline/treetops.py): tops, heights, crown widths, and the traps."""
import numpy as np

from pipeline import config
from pipeline.treetops import tile_trees


def _cone(shape, r0, c0, top, radius):
    """A crown's height grid: a cone of `top` metres at (r0, c0), falling to 0 at `radius` cells."""
    r, c = np.mgrid[0:shape[0], 0:shape[1]]
    d = np.hypot(r - r0, c - c0)
    return np.where(d < radius, top * (1 - 0.5 * d / radius), 0.0).astype(np.float32)


def test_two_separate_trees_are_found_with_their_heights_and_widths():
    h = np.maximum(_cone((60, 60), 15, 15, 12.0, 5), _cone((60, 60), 42, 44, 20.0, 7))
    t = tile_trees(h, np.zeros(h.shape, bool))
    assert len(t["h"]) == 2
    order = np.argsort(t["h"])
    assert np.allclose(t["h"][order], [12.0, 20.0], atol=0.6)
    assert np.allclose(t["r"][order], [15, 42], atol=1.0) and np.allclose(t["c"][order], [15, 44], atol=1.0)
    # a crown 2 x 5 cells and 2 x 7 cells across, held to the crown range
    assert 6 <= t["w"][order][0] <= 11 and 9 <= t["w"][order][1] <= 15


def test_one_tall_crown_is_one_tree_not_several():
    # a broad flat-topped crown with small bumps: the tall tree's window is wider than the bumps' spacing
    h = _cone((60, 60), 30, 30, 26.0, 9)
    h[28, 30] += 0.3
    h[32, 31] += 0.3
    t = tile_trees(h, np.zeros(h.shape, bool))
    assert len(t["h"]) == 1


def test_low_growth_and_points_on_a_tower_are_not_trees():
    h = _cone((60, 60), 15, 15, config.TREETOP_MIN_M - 1.0, 4)       # a shrub under the minimum height
    roof = np.zeros(h.shape, bool)
    roof[35:50, 35:50] = True                                        # a tall building
    h[34, 35:50] = config.PARK_TOWER_MIN_M + 20.0                    # points on its face classed as vegetation
    t = tile_trees(h, roof)
    assert len(t["h"]) == 0
    assert t["tower"] > 0


def test_a_tree_against_a_wall_is_found_at_its_crown_not_at_the_wall():
    h = _cone((60, 60), 20, 20, 10.0, 5)
    roof = np.zeros(h.shape, bool)
    roof[:, 26:] = True                                              # a house wall east of the tree
    h[18:23, 25] = 11.0                                              # facade points just higher than the crown
    t = tile_trees(h, roof)
    assert len(t["h"]) == 1
    assert abs(t["c"][0] - 20) <= 1.5


def test_trees_are_kept_out_of_the_roadway():
    """A street along y = 0: drawn band 10 m wide, City pavement 9.32 m wide (the band runs 0.34 m past each curb),
    an elevated railway crossing it at x = 100. (_on_roadway; config TREETOP_*)"""
    import shapely
    from pipeline.treetops import _on_roadway, road_bands
    bands = road_bands(np.array([shapely.linestrings([[0, 0], [200, 0]])], dtype=object), np.array([10.0]),
                       np.array([5]))
    pave = shapely.box(0, -4.66, 200, 4.66)
    pav = (np.array([pave], dtype=object), np.array([shapely.boundary(pave)], dtype=object))
    st = np.array([shapely.linestrings([[100, -50], [100, 50]])], dtype=object)
    canopy_x = 40.0    # the land cover has canopy over the road (12) at x < 45, open road (9) elsewhere
    lc = lambda x, y: np.where(x < 45, 12, 9).astype(np.uint8)
    x = np.array([20.0, 40.0, 60.0, 101.0, 30.0, 150.0])
    y = np.array([4.0, 1.5, 0.0, 3.0, 20.0, 4.9])
    #             curbside, deep under canopy, mid-street open road, by the El, off the street, in band past curb
    nx, ny, keep, s = _on_roadway(x, y, bands=bands, pav=pav, st=st, landcover=lc)
    assert list(s["step"]) == ["curb", "deep_snap", "deep_drop", "structure", "kept", "band_push"]
    assert list(keep) == [True, True, False, False, True, True]
    behind = 4.66 + config.TREETOP_CURB_BEHIND_M
    assert np.isclose(ny[0], behind, atol=0.01) and nx[0] == 20.0   # 0.5 m behind the curb is already off the band
    assert ny[1] > 5.0 and nx[1] == canopy_x
    assert ny[4] == 20.0 and np.isclose(ny[5], 5.0 + config.TREETOP_BAND_MARGIN_M, atol=0.01)
    # no kept trunk is left inside the band
    assert np.all(np.isnan(s["depth1"][keep]))


def test_tops_on_track_without_canopy_are_dropped():
    """A main line along y = 0 and a yard track along y = 30; the land cover has canopy at x < 50. (_on_track; config
    TREETOP_TRACK_HALF_M)"""
    import shapely
    from pipeline.treetops import _on_track
    lines = np.array([shapely.linestrings([[0, 0], [200, 0]]), shapely.linestrings([[0, 30], [200, 30]])], dtype=object)
    half = np.array([config.TREETOP_TRACK_HALF_M["rail"], config.TREETOP_TRACK_HALF_M["yard"]])
    lc = lambda x, y: np.where(x < 50, 11, 9).astype(np.uint8)
    x = np.array([100.0, 20.0, 100.0, 100.0, 100.0])
    y = np.array([2.0, 2.0, 15.0, 31.0, 33.0])
    #             on the line, on the line under canopy, between them, on the yard track, past the yard track's half
    assert list(_on_track(x, y, tracks=(lines, half), landcover=lc)) == [True, False, False, True, False]


def test_tops_on_a_roof_are_dropped_and_a_grown_over_pier_keeps_its_trees():
    """A roof at x 0 to 50 and a pier at x 100 to 200, green up to x = 150 (_on_roof; config TREETOP_ROOF_IN_M, TREETOP_PIER_GREEN)."""
    import shapely
    from pipeline.treetops import _on_roof
    pier = shapely.box(100, 0, 200, 50)
    roofs = np.array([shapely.box(0, 0, 50, 50), pier], dtype=object)
    lc = lambda x, y: np.where(x < 150, 3, 8).astype(np.uint8)
    x = np.array([25.0, 1.0, 60.0, 120.0, 170.0, 185.0])
    y = np.full(6, 25.0)
    #             on the roof, at its wall, beside it, on the pier's green, a crane on the pier's deck, a planted tree there
    got = _on_roof(x, y, roofs=roofs, piers=np.array([pier], dtype=object), landcover=lc, planted=np.array([[186.0, 25.0]]))
    assert list(got) == [True, False, False, False, True, False]


def test_tops_in_a_stadiums_stands_are_dropped():
    """A bowl round an open field: a top in the stands is a seat or a light rack; one outside is a tree."""
    import shapely
    from pipeline.treetops import _in_stadium
    bowl = shapely.box(0, 0, 100, 100).difference(shapely.box(20, 20, 80, 80))
    assert list(_in_stadium(np.array([10.0, 50.0, 110.0]), np.array([50.0, 50.0, 50.0]), [bowl])) == [True, False, False]


def test_an_overhead_wire_is_not_a_tree_and_a_tall_crown_beside_it_is():
    """A wire 30 m up across open ground (one cell wide, one height) makes tops with nothing at half their height round
    them; a broad 30 m crown nearby is kept (TREETOP_SLIVER_*)."""
    h = np.zeros((80, 80), np.float32)
    h[10, 5:75] = 30.0                                               # the wire, west to east
    h = np.maximum(h, _cone(h.shape, 50, 40, 30.0, 9))               # a tall tree south of it
    t = tile_trees(h, np.zeros(h.shape, bool))
    assert len(t["h"]) == 1 and abs(t["r"][0] - 50) <= 1.5
    assert t["sliver"] >= 1


def test_a_crane_mast_is_not_a_tree():
    """A 4 m square block 60 m up with nothing under it (a crane's mast top): too narrow for its height (TREETOP_THIN_*),
    though its own cells fill the disc round its top."""
    h = np.zeros((40, 40), np.float32)
    h[18:22, 18:22] = 60.0
    t = tile_trees(h, np.zeros(h.shape, bool))
    assert len(t["h"]) == 0
    assert t["sliver"] + t["thin"] >= 1


def test_narrow_tops_beside_a_tower_are_its_face():
    """A narrow 60 m top 5 m or 10 m off a 120 m tower is a point on its face; the same top beside a
    20 m building, and a wide
    crown beside the tower, are trees (TREETOP_TOWER_*)."""
    import shapely
    from pipeline.treetops import _beside_tower
    towers = ([shapely.box(0, 0, 40, 40), shapely.box(200, 0, 240, 40)], [120.0, 20.0])
    x = np.array([45.0, 50.0, 245.0, 45.0])
    y = np.array([20.0, 20.0, 20.0, 20.0])
    ht = np.array([60.0, 60.0, 60.0, 28.0])
    wd = np.array([8.0, 8.0, 8.0, 15.0])
    assert list(_beside_tower(x, y, ht, wd, towers)) == [True, True, False, False]


def test_a_wide_decks_edges_are_not_trees():
    """A bridge along y = 0 carrying a 30 m road, over a street along x = 0: points at the deck's edge are the deck's,
    a tree there under mapped canopy is kept, and so is one beside the street below."""
    import shapely
    from pipeline.treetops import _on_roadway, road_bands
    deck, street = shapely.linestrings([[-100, 0], [100, 0]]), shapely.linestrings([[0, -100], [0, 100]])
    bands = road_bands(np.array([deck, street], dtype=object), np.array([30.0, 10.0]), np.array([1, 5]))
    pav = (np.array([shapely.box(900, 900, 901, 901)], dtype=object), np.array([shapely.box(900, 900, 901, 901).exterior], dtype=object))
    lc = lambda x, y: np.where(x > 60, 3, 9).astype(np.uint8)   # canopy (3) at x > 60, open road (9) elsewhere
    x = np.array([-50.0, -50.0, 80.0, 6.0, -50.0])
    y = np.array([13.0, 16.5, 16.5, 60.0, 25.0])
    _, _, keep, s = _on_roadway(x, y, bands=bands, pav=pav, st=np.array([deck], dtype=object), landcover=lc)
    assert list(keep) == [False, False, True, True, True]
    assert list(s["step"][:2]) == ["structure", "structure"]
    # 5 m past the edge only a tall narrow top goes; a round one, and one farther off, stay
    x, y = np.array([-50.0, -40.0, -30.0]), np.array([20.0, 20.0, 25.0])
    _, _, keep, _ = _on_roadway(x, y, bands=bands, pav=pav, st=np.array([deck], dtype=object), landcover=lc,
                                ht=np.array([30.0, 10.0, 30.0]), wd=np.array([7.0, 8.0, 7.0]))
    assert list(keep) == [False, True, True]


def test_trailers_on_a_truck_deck_are_dropped_and_street_trees_at_its_edge_kept():
    import shapely
    from pipeline.treetops import _on_truck_deck
    x, y = np.array([50.0, 50.0, 50.0, 50.0]), np.array([20.0, 1.0, 1.0, -3.0])
    ht = np.array([8.5, 8.5, 15.0, 15.0])   # trailer inside, trailer at the edge, street tree at the edge, one outside
    out = _on_truck_deck(x, y, ht, [(shapely.box(0, 0, 100, 40), 9.3)])
    assert out.tolist() == [True, True, False, False]
