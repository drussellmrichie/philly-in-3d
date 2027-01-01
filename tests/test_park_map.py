"""The park map's pure parts (pipeline/park_map.py): the ground's code line, pitches as fields or courts, and the
survey's tile names."""
import re
import sys
from pathlib import Path

import numpy as np

from pipeline import config, park_map
from pipeline.park_map import is_court, lidar_tile_name, LIDAR_TILE_FT, LIDAR_Y_OFFSET_FT

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))


def test_codes_lie_on_one_evenly_spaced_line():
    # the shader decodes the ground as field - lawn - paving - court at equal steps (look/canopy.ts pm_ground), and
    # the GPU's filter between two neighbours on the line is a mix of the two
    c = config.PARK_CODES
    seq = [c["field"], c["lawn"], c["paved"], c["court"]]
    assert seq == sorted(seq) and seq[0] == 0 and seq[-1] == 255
    assert len({b - a for a, b in zip(seq, seq[1:])}) == 1


def test_pitches_are_courts_by_sport_surface_or_track():
    got = is_court(["pitch", "pitch", "pitch", "pitch", "track", "pitch", "pitch"],
                   ["tennis", "baseball", "soccer;basketball", "soccer", None, None, "Basketball"],
                   [None, "grass", None, "asphalt", None, None, None])
    assert got.tolist() == [True, False, True, True, True, False, True]


def test_lidar_tile_names_match_the_survey_grid():
    import make_tower_massing as tm
    for key in [(1002, 77), (1017, 83), (1005, 79)]:
        name = lidar_tile_name(key)
        x0, y0, _, _ = tm.tile_box(name[:-4])
        assert (x0, y0) == (key[0] * LIDAR_TILE_FT, key[1] * LIDAR_TILE_FT + LIDAR_Y_OFFSET_FT)
        assert re.fullmatch(r"\d{5}E\d{6}N\.npz", name)


def _points(n=804):
    """A survey tile full of scattered points (about one coarse cell in two holds one)."""
    return np.random.default_rng(3).random((n, n)) < 0.05


def test_a_short_survey_file_is_a_gap():
    p = _points()
    p[152:, 416:] = False                     # as tile 27086E259512N: the file ends, on ruled lines
    gap = park_map.survey_gap(p)
    assert gap[200:, 420:].all() and not gap[:, :410].any() and not gap[:148].any()


def test_cleared_ground_is_not_a_gap():
    p = _points()
    y, x = np.mgrid[0:804, 0:804]
    p[np.hypot(y - 400, x - 420) < 260 + 40 * np.sin(np.arctan2(y - 400, x - 420) * 9)] = False
    (r0, r1, c0, c1), _, _ = park_map.empty_rectangle(p)
    assert min(r1 - r0, c1 - c0) >= 100       # large enough to be asked about
    assert not park_map.survey_gap(p).any()


def test_a_tile_with_no_points_is_all_gap():
    assert park_map.survey_gap(np.zeros((804, 804), bool)).all()
