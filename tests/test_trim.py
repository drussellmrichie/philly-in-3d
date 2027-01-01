"""pipeline/trim.py: features gone before the scene's first year leave the layers written through binio, with their
vertices; and the lists of building numbers the page renumbers are the ones binio declares."""
import re
from pathlib import Path

import numpy as np

from pipeline import config
from pipeline.binio import INDEXED_META, read_layer, write_layer
from pipeline.trim import drop_gone

ROOT = Path(__file__).resolve().parents[1]


def test_drop_gone_cuts_features_and_vertices():
    # three lines of 2, 3, and 2 vertices; the middle one ended in 1950
    pos = np.arange(14, dtype="float32")
    si = np.array([0, 2, 5, 7], dtype="uint32")
    end = np.array([config.FOREVER, 1950, config.TRIM_BEFORE], dtype="float32")
    shore = np.arange(7, dtype="uint8")
    n, out = drop_gone("water", 3, {"positions": (pos, 2), "startIndices": (si, 1), "end": (end, 1), "shore": (shore, 1)})
    assert n == 2
    assert out["startIndices"][0].tolist() == [0, 2, 4]
    assert out["positions"][0].tolist() == [0, 1, 2, 3, 10, 11, 12, 13]
    assert out["shore"][0].tolist() == [0, 1, 5, 6]
    assert out["end"][0].tolist() == [config.FOREVER, config.TRIM_BEFORE]


def test_write_layer_trims_only_the_trimmed_layers(tmp_path):
    si = np.array([0, 2, 4], dtype="uint32")
    arrays = {"positions": (np.zeros(8, dtype="float32"), 2), "startIndices": (si, 1),
              "end": (np.array([1900, 9999], dtype="float32"), 1)}
    assert "shoreline" in config.TRIM_LAYERS and "roads" not in config.TRIM_LAYERS
    write_layer(tmp_path, "shoreline", 2, arrays)
    write_layer(tmp_path, "roads", 2, arrays)
    assert read_layer(tmp_path, "shoreline")[0]["count"] == 1
    assert read_layer(tmp_path, "roads")[0]["count"] == 2


def test_nothing_to_drop_leaves_the_arrays_alone():
    arrays = {"end": (np.array([9999.0], dtype="float32"), 1)}
    assert drop_gone("streams", 1, arrays) == (1, arrays)


def test_the_page_renumbers_the_same_lists():
    """app/src/scene/tiles.ts sorts the buildings into tiles and renumbers the same lists of their meta."""
    text = (ROOT / "app" / "src" / "scene" / "tiles.ts").read_text(encoding="utf-8")
    names = re.search(r"const INDEXED_META = \[(.*?)\]", text).group(1)
    assert set(re.findall(r"'(\w+)'", names)) == INDEXED_META
