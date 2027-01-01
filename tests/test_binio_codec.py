"""Quantized, delta-coded arrays (binio delta-varint): round trip, error bound, parts, and the app's decoder's input."""
import json

import numpy as np

from pipeline import binio, config


def _positions(n=5000, seed=1):
    rng = np.random.default_rng(seed)
    # buildings scattered over the scene's extent, each a handful of nearby vertices, with a few long jumps
    centres = rng.uniform(-14000, 18000, size=(n // 5, 2))
    return (centres[:, None, :] + rng.normal(0, 8, size=(n // 5, 5, 2))).reshape(-1).astype("float32")


def test_round_trip_within_half_a_step(tmp_path):
    pos = _positions()
    binio.write_layer(tmp_path, "t", len(pos) // 10, {"positions": (pos, 2, 0.1)})
    m, a = binio.read_layer(tmp_path, "t")
    spec = m["arrays"]["positions"]
    assert spec["codec"] == "delta-varint" and spec["dtype"] == "float32" and spec["length"] == pos.size
    assert a["positions"].dtype == np.float32 and a["positions"].shape == pos.shape
    err = np.abs(a["positions"].astype("float64") - pos.astype("float64"))
    assert err.max() <= 0.05 + 2e-3        # half a step, plus float32 rounding at 18 km
    # stable: encoding what was decoded gives the same values
    binio.write_layer(tmp_path, "u", 1, {"positions": (a["positions"], 2, 0.1)})
    assert np.array_equal(binio.read_layer(tmp_path, "u")[1]["positions"], a["positions"])


def test_extremes_and_empty():
    for vals in ([0.0, 0.0], [-0.05, 0.05, 1e5, -1e5, 3.0, -3.0], []):
        arr = np.asarray(vals, dtype="float32")
        out = binio.decode_delta_varint(binio.encode_delta_varint(arr, 2, 0.1), 2, 0.1)
        assert np.allclose(out, np.round(arr.astype("float64") / 0.1) * 0.1, atol=1e-2)   # rounded as encoded: in float64


def test_parts_may_split_a_varint(tmp_path, monkeypatch):
    pos = _positions(20000)
    monkeypatch.setattr(config, "SCENE_FILE_MAX_BYTES", 1001)   # an odd size, so cuts fall inside varints
    binio.write_layer(tmp_path, "t", 1, {"positions": (pos, 2, 0.1)})
    m = json.loads((tmp_path / "t.json").read_text())
    assert len(m["arrays"]["positions"]["parts"]) > 3
    whole = binio.decode_delta_varint(binio.encode_delta_varint(pos, 2, 0.1), 2, 0.1)
    assert np.array_equal(binio.read_layer(tmp_path, "t")[1]["positions"], whole)


def test_fixture_for_the_app(tmp_path):
    """The bytes and decoded values the app's test (app/test/load.test.ts) checks deltaVarint against."""
    pos = np.asarray([12.34, -5.66, 12.31, -5.70, -9876.54, 15432.1, 0.0, 0.0], dtype="float32")
    data = binio.encode_delta_varint(pos, 2, 0.1)
    assert list(data) == [246, 1, 113, 0, 0, 143, 137, 12, 148, 236, 18, 154, 135, 12, 161, 235, 18]
    out = binio.decode_delta_varint(data, 2, 0.1)
    assert out.tolist() == np.asarray([12.3, -5.7, 12.3, -5.7, -9876.5, 15432.1, 0.0, 0.0], dtype="float32").tolist()
