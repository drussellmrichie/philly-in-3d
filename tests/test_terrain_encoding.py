"""The terrain file's encoding (pipeline/terrain.py `encode`), decoded as app/src/scene/terrain_data.ts does."""
import numpy as np

from pipeline import config
from pipeline.terrain import encode


def decode(payload: bytes, nx: int, ny: int) -> tuple[np.ndarray, np.ndarray]:
    n = nx * ny
    res = np.frombuffer(payload[: n * 2], "<i2").reshape(ny, nx).astype(np.int64)
    g = np.frombuffer(payload[n * 2:], "<u2").reshape(ny, nx)
    q = np.zeros((ny, nx), np.int64)
    for r in range(ny):
        for c in range(nx):
            p = (0 if c == 0 else q[r, c - 1]) if r == 0 else (q[r - 1, 0] if c == 0 else q[r, c - 1] + q[r - 1, c] - q[r - 1, c - 1])
            q[r, c] = p + res[r, c]
    return q, g


def test_round_trip():
    rng = np.random.default_rng(1)
    ny, nx = 9, 13
    today = (rng.normal(20, 8, (ny, nx))).astype(np.float32)
    pre = today.copy()
    year = np.zeros((ny, nx), np.float32)
    pre[3:5, 4:8] += 7.0
    year[3:5, 4:8] = 1959.4
    payload, g = encode(today, pre, year)
    assert len(payload) == ny * nx * 4
    q, g2 = decode(payload, nx, ny)
    assert np.abs(q * config.TERRAIN_STEP_M - today).max() <= config.TERRAIN_STEP_M / 2 + 1e-5
    assert (g2 == g).all()
    assert (g2[3, 4] >> 7) == 1959 - 1600
    d = int(g2[3, 4] & 127)
    assert (d - 128 if d > 63 else d) * 0.5 == 7.0
    assert (g2[0, 0] == 0)


def test_dip_rule_spans_dips_and_cuts_rises():
    from pipeline.terrain import dip_rule
    s = np.arange(0, 600, 10.0)
    h = np.full(len(s), 10.0)
    h[10:14] = 2.0          # a 40 m dip under the line: a street under a bridge
    h[30:40] = 16.0         # a 100 m rise over it: a cover
    z, under = dip_rule(s, h)
    assert np.allclose(z[10:14], 10.0)
    assert np.allclose(z[30:40], 10.0) and under[30:40].all()
    assert not under[:30].any() and not under[40:].any()
    h2 = np.full(len(s), 10.0)
    h2[5:50] = 2.0          # 450 m low: wider than TERRAIN_BRIDGE_MAX_M, so it is ground, not a bridge
    z2, _ = dip_rule(s, h2)
    assert np.allclose(z2[20:35], 2.0)


def test_made_ground_entry_matching():
    from pipeline.terrain import match_entry
    st = {"lon": -75.17, "lat": 39.961, "ids": {201910752, 5}}
    e_ok = {"id": "a", "status": "verified", "where": [{"bbox": [-75.175, 39.960, -75.164, 39.963], "ohm_ids": [201910752]}]}
    e_other_line = {"id": "b", "status": "verified", "where": [{"bbox": [-75.175, 39.960, -75.164, 39.963], "ohm_ids": [7]}]}
    e_elsewhere = {"id": "c", "status": "verified", "where": [{"bbox": [-75.20, 39.90, -75.19, 39.91], "ohm_ids": [201910752]}]}
    e_check = {"id": "d", "status": "needs_check", "where": e_ok["where"]}
    assert [e["id"] for e in match_entry(st, [e_other_line, e_elsewhere, e_check, e_ok])] == ["a"]


def test_area_entry_dates_its_land_and_smooths_before(monkeypatch):
    """An area entry (a `where` polygon) dates every land cell inside, smoothed before; a rail `where` item, a
    needs_check entry, water, and cells outside are left alone; a later entry wins where two overlap."""
    from pipeline import terrain
    from pipeline.binio import scene_to_lonlat
    m = {"x0": -500.0, "y0": -500.0, "nx": 200, "ny": 200, "cell_m": 5.0}
    yy, xx = np.mgrid[0:200, 0:200]
    today = np.where((abs(xx - 100) < 20) & (abs(yy - 100) < 20), 20.0, 0.0).astype(np.float32)   # a flat-topped hill
    pre, year = today.copy(), np.zeros_like(today)
    wn = np.zeros(today.shape, bool)
    wn[100:105, 100:105] = True

    def ring(x0, y0, x1, y1):   # scene metres to [lon, lat]
        lon, lat = scene_to_lonlat(np.array([x0, x1, x1, x0], float), np.array([y0, y0, y1, y1], float))
        return [[float(a), float(b)] for a, b in zip(lon, lat)]
    entries = [
        {"id": "hill", "status": "verified", "confidence": 2, "start_year": 1815, "where": [{"polygon": ring(-150, -150, 150, 150)}]},
        {"id": "late", "status": "verified", "confidence": 1, "start_year": 1928, "where": [{"polygon": ring(50, -150, 150, 150)}]},
        {"id": "unsure", "status": "needs_check", "confidence": 0, "start_year": 1700, "where": [{"polygon": ring(-400, -400, 400, 400)}]},
        {"id": "rail", "status": "verified", "confidence": 2, "start_year": 1900, "where": [{"bbox": [0, 0, 1, 1], "ohm_ids": [1]}]},
    ]
    monkeypatch.setattr(terrain, "load_made_ground_dates", lambda: entries)
    out = terrain.apply_area_dates(today, pre, year, wn, m)
    assert out["area_entries_used"] == ["hill", "late"]
    assert year[100, 80] == 1815 and year[100, 125] == 1928      # the later entry wins where they overlap
    assert year[101, 101] == 0 and year[5, 5] == 0               # water and cells outside are left alone
    assert 0 < pre[100, 81] < 20 and pre[100, 100] > 15          # the hill kept, its edge rounded off
    # written for a scene that starts after both works: plain ground, but a rail cut inside keeps its own year
    year[90, 90], pre[90, 90] = 1959.4, 27.0
    assert terrain.settle_areas(today, pre, year, m) > 0
    assert year[100, 80] == 0 and year[100, 125] == 0 and pre[100, 81] == today[100, 81]
    assert year[90, 90] == np.float32(1959.4) and pre[90, 90] == 27.0
