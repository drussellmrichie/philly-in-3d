"""Arrays over the per-file cap are written in parts and read back whole (pipeline/binio.py)."""
import json

import numpy as np

from pipeline import binio, config


def test_large_array_is_split_and_read_back(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "SCENE_FILE_MAX_BYTES", 100)
    pos = np.arange(60, dtype="float32")              # 240 bytes, 30 XY pairs
    small = np.arange(10, dtype="uint8")
    binio.write_layer(tmp_path, "t", 30, {"positions": (pos, 2), "kind": (small, 1)})
    man = json.loads((tmp_path / "t.json").read_text())
    parts = man["arrays"]["positions"]["parts"]
    assert len(parts) == 3 and "file" not in man["arrays"]["positions"]
    assert all((tmp_path / f).stat().st_size <= 100 for f in parts)
    assert all((tmp_path / f).stat().st_size % 8 == 0 for f in parts)   # whole XY pairs only
    assert man["arrays"]["kind"]["file"] == "t.kind.bin"
    _, arrays = binio.read_layer(tmp_path, "t")
    assert np.array_equal(arrays["positions"], pos) and np.array_equal(arrays["kind"], small)


def test_rewrite_removes_stale_files(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "SCENE_FILE_MAX_BYTES", 100)
    binio.write_layer(tmp_path, "t", 30, {"positions": (np.arange(60, dtype="float32"), 2)})
    monkeypatch.setattr(config, "SCENE_FILE_MAX_BYTES", 10_000)
    binio.write_layer(tmp_path, "t", 30, {"positions": (np.arange(60, dtype="float32"), 2)})
    assert sorted(p.name for p in tmp_path.glob("t.positions*.bin")) == ["t.positions.bin"]
    binio.write_layer(tmp_path, "t", 30, {"positions": (np.arange(60, dtype="float32"), 2)})
    monkeypatch.setattr(config, "SCENE_FILE_MAX_BYTES", 100)
    binio.write_layer(tmp_path, "t", 30, {"positions": (np.arange(60, dtype="float32"), 2)})
    assert not (tmp_path / "t.positions.bin").exists()
