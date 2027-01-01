"""The roof regions of tools/make_landmark_massing.py (DESIGN.md 6.5)."""
import sys
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("scipy")   # the tool's `lidar` dependency group
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import make_landmark_massing as mm  # noqa: E402
from pipeline import config  # noqa: E402


def grid(h):
    h = np.asarray(h, float)
    return h, np.isfinite(h)


def test_a_wall_between_two_roofs_splits_them():
    H = np.full((40, 40), 10.0)
    H[:, 20:] = 20.0
    lab, hts = mm.regions(*grid(H))
    assert sorted(hts.values()) == [10.0, 20.0]
    assert lab[0, 0] != lab[0, 39]


def test_a_dome_stays_one_region():
    i, j = np.meshgrid(np.arange(40), np.arange(40), indexing="ij")
    H = 30.0 - 0.02 * ((i - 20) ** 2 + (j - 20) ** 2)   # smooth: no step between neighbours over LIDAR_STEP_M
    lab, hts = mm.regions(*grid(H))
    assert len(hts) == 1


def test_a_ramp_of_cells_does_not_join_a_tower_to_the_roof():
    H = np.full((40, 40), 10.0)
    H[15:25, 15:25] = 30.0
    for n, j in enumerate(range(3, 15)):   # a one-cell ramp up to the tower, each step under LIDAR_STEP_M
        H[20, j] = 10.0 + 1.5 * (n + 1)
    lab, hts = mm.regions(*grid(H))
    assert lab[0, 0] != lab[20, 20]
    assert max(hts.values()) > 28


def test_two_roofs_at_nearly_the_same_height_across_a_ridge_are_one():
    H = np.full((40, 40), 15.0)
    H[:, 20:] = 15.5
    H[:, 19:21] = 18.0                     # a ridge line two cells wide
    lab, hts = mm.regions(*grid(H))
    assert lab[0, 0] == lab[0, 39]


def test_a_small_region_merges_into_its_nearest_neighbour_in_height():
    H = np.full((40, 40), 10.0)
    H[:, 20:] = 30.0
    side = int(np.sqrt(config.LIDAR_MIN_PART_M2) / config.LIDAR_CELL_M) - 1
    H[2:2 + side, 21:21 + side] = 26.0   # a small raised piece on the 30 m roof
    lab, hts = mm.regions(*grid(H))
    assert len(hts) == 2
    assert lab[3, 22] == lab[0, 39]


def test_a_narrow_sunken_strip_joins_the_roof_but_a_narrow_tower_stays():
    import shapely
    roof = shapely.box(0, 0, 40, 30)
    strip = shapely.box(10, 10, 30, 13)   # 3 m wide, 60 m², below the roof: a skylight well
    tower = shapely.box(32, 20, 35, 26)   # 3 m wide, 18 m², above the roof: a belfry
    pieces = [(0, roof.difference(strip).difference(tower)), (1, strip), (2, tower)]
    heights = {0: 30.0, 1: 25.0, 2: 40.0}
    out = mm.merge_small(pieces, heights)
    assert sorted(q for q, _ in out) == [0, 2]
    assert sum(p.area for _, p in out) == pytest.approx(roof.area)
