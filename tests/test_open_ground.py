"""pipeline/open_ground.py: the measured cover decides the open ground inside the city, and the check finds what it does not."""
from pathlib import Path

import numpy as np

from pipeline import open_ground as og


def test_hard_share_follows_the_larger_and_runs_to_the_waters_edge():
    hard, soft = np.zeros((20, 30)), np.zeros((20, 30))
    hard[:, :10], soft[:, 10:20] = 0.9, 0.9          # a yard, then grass, then the river
    hard[:, 10:20] = 0.05
    s = og.hard_share(hard, soft)
    assert (s[:, :9] == 1).all() and (s[:, 11:] == 0).all()
    hard, soft = np.zeros((20, 30)), np.zeros((20, 30))
    hard[:, :10] = 0.9                               # a wharf, then the river: no strip of grass between them
    assert (og.hard_share(hard, soft) == 1).all()
    assert abs(og.hard_share(np.full((5, 5), 0.4), np.full((5, 5), 0.4)) - 0.5).max() < 1e-6


def test_faults_finds_fields_and_green_paving_inside_the_city_only():
    city = np.zeros((40, 40), bool)
    city[:, :20] = True
    hard = np.zeros((40, 40))
    hard[10:20, :] = 1.0
    lc = np.zeros((40, 40, 3), np.uint8)
    lc[:, :20, 2] = og.GRASS
    lc[10:20, :20, 1] = 255
    ok = og.faults(lc, city, hard)
    assert ok["field"][0] == 0 and ok["green"][0] == 0 and ok["green"][1] > 0
    lc[10:20, 5:10, 1] = 0                           # paving drawn as grass
    lc[25:30, 5:10, 2] = og.FIELD                    # a farm field
    got = og.faults(lc, city, hard)
    assert got["green"][0] == 50 and got["field"][0] == 25


def test_lots_leave_out_small_patches(monkeypatch):
    from rasterio.transform import from_origin
    green, paved = np.zeros((40, 40), "float32"), np.full((40, 40), 0.8, "float32")
    for s in (np.s_[5:25, 5:25], np.s_[33, 33]):     # a neighbourhood of lawns, and one green cell among row houses
        green[s], paved[s] = 0.8, 0.0
    green[15, 15], paved[15, 15] = 0.0, 0.8           # one paved cell among the lawns
    monkeypatch.setattr(og, "_shares", lambda *a: [green, paved])
    monkeypatch.setattr(og.config, "LANDCOVER_TIF", Path(__file__))   # any file that is there: `_shares` stands in for its reading
    monkeypatch.setattr(og, "_city", lambda *a: np.ones((40, 40), bool))
    g = og.lots((40, 40), from_origin(-75.1, 40.0, 0.00023, 0.00018), None) >= 0.5
    assert g[8:22, 8:22].all() and not g[30:, 30:].any()
    assert set(np.unique(og.steps(np.linspace(0, 1, 50)))) == {0, 51, 102, 153, 204, 255}
