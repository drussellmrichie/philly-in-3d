"""The hosted site's terrain file (pipeline/terrain_pack.py), and the fixture app/test/terrain_data.test.ts decodes."""
import base64
import json
from pathlib import Path

import numpy as np

from pipeline import terrain_pack as tp

FIXTURE = Path(__file__).resolve().parents[1] / "app" / "test" / "terrain_detail_fixture.json"


def sample():
    """A 19 x 23 grid (partial tiles at both edges) of 4-cell tiles, coarse factor 3, detail in three tiles."""
    rng = np.random.default_rng(3)
    ny, nx, tile, k = 19, 23, 4, 3
    yy, xx = np.mgrid[0:ny, 0:nx]
    q = (200 + 7 * xx - 3 * yy + rng.integers(-4, 5, (ny, nx))).astype(np.int64)
    q[0, 0] = -40
    g = np.where(rng.random((ny, nx)) < 0.2, ((1960 - 1600) << 7) | 14, 0).astype(np.uint16)
    mask = np.zeros((-(-ny // tile), -(-nx // tile)), bool)
    mask[0, 0] = mask[2, 3] = mask[4, 5] = True       # [4, 5] is the corner tile, 3 x 3 cells
    return q, g, mask, tile, k


def test_round_trip():
    q, g, mask, tile, k = sample()
    ny, nx = q.shape
    h, g2 = tp.unpack(tp.pack(q, g, mask, tile, k), nx, ny, mask, tile, k)
    assert (g2 == g).all()
    fine = np.repeat(np.repeat(mask, tile, 0), tile, 1)[:ny, :nx]
    assert (h[fine] == q[fine]).all()
    up = tp.upsample(tp.coarse_grid(q, k), k, ny, nx)
    assert np.allclose(h[~fine], up[~fine])
    assert np.abs(h - q).max() < 12        # a plane plus +-4 noise, read from 3-cell means


def test_unplanar_inverts_planar_residuals():
    q, *_ = sample()
    from pipeline.terrain import planar_residuals
    assert (tp.unplanar(planar_residuals(q)) == q).all()


def test_runs():
    _, _, mask, *_ = sample()
    runs = tp.tile_runs(mask)
    assert runs == [0, 1, 2 * 6 + 3, 1, 4 * 6 + 5, 1]
    assert (tp.runs_mask(runs, *mask.shape) == mask).all()


def test_upsample_of_a_plane_is_the_plane():
    c = np.add.outer(np.arange(5) * 4.0, np.arange(6) * 2.0)      # coarse cells of 3: centres at fine 1, 4, 7, ...
    up = tp.upsample(c, 3, 15, 18)
    yy, xx = np.mgrid[0:15, 0:18]
    inner = (yy >= 1) & (yy <= 13) & (xx >= 1) & (xx <= 16)
    assert np.allclose(up[inner], ((yy - 1) / 3 * 4.0 + (xx - 1) / 3 * 2.0)[inner])


def fixture() -> dict:
    q, g, mask, tile, k = sample()
    ny, nx = q.shape
    payload = tp.pack(q, g, mask, tile, k)
    h, _ = tp.unpack(payload, nx, ny, mask, tile, k)
    return {"nx": nx, "ny": ny, "step_m": 0.1,
            "detail": {"tile": tile, "coarse": k, "ntx": int(mask.shape[1]), "nty": int(mask.shape[0]), "runs": tp.tile_runs(mask)},
            "payload": base64.b64encode(payload).decode(), "cm": [int(v) for v in np.round(h * 10).reshape(-1) + 1000],
            "g": [int(v) for v in g.reshape(-1)]}


def test_fixture_is_current():
    """The app's test decodes this fixture; re-make it with `uv run python tests/test_terrain_pack.py` after a change."""
    assert json.loads(FIXTURE.read_text()) == fixture()


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(fixture()))
    print(f"wrote {FIXTURE}")
