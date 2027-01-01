"""Buildings the footprints leave out (pipeline/added.py) and the two checks' cover and survey-gap rules."""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import shapely

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from pipeline import added, config  # noqa: E402


def _write(tmp_path, props: dict) -> Path:
    fc = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": props, "geometry": {
        "type": "Polygon", "coordinates": [[[-75.16, 39.95], [-75.159, 39.95], [-75.159, 39.951], [-75.16, 39.95]]]}}]}
    p = tmp_path / "added.geojson"
    p.write_text(json.dumps(fc), encoding="utf-8")
    return p


def test_load_and_bins(tmp_path):
    p = _write(tmp_path, {"id": "x", "part": 2, "parts": 2, "name": "X", "kind": "apartment", "height_m": 20,
                          "start_year": 2020, "status": "verified", "confidence": 2, "sources": []})
    g = added.load_added(p)
    assert len(g) == 1 and g["start_year"].iloc[0] == 2020
    assert list(added.bins(g)) == ["added:x:2"]


def test_the_file_validates():
    errs, warns = [], []
    added.check(errs.append, warns.append)
    assert errs == []


def test_check_refuses_needs_check_with_a_year(tmp_path, monkeypatch):
    p = _write(tmp_path, {"id": "y", "part": 1, "parts": 1, "name": "Y", "kind": "row", "height_m": 9,
                          "start_year": 2019, "status": "needs_check", "confidence": 0, "sources": []})
    monkeypatch.setattr(added, "FILE", p)
    errs = []
    added.check(errs.append, lambda m: None)
    assert any("hard rule 4" in e for e in errs)


def test_one_wall_for_all_parts_of_an_added_building():
    from pipeline import materials
    from pipeline.export import one_wall_per_added
    W, S = materials.WALL, materials.SRC
    b = pd.DataFrame([("added:a:1", "tower", 20.0), ("added:a:2", "tower", 60.0), ("added:ab:1", "tower", 90.0),
                      ("added:r:1", "row", 9.0), ("added:r:2", "row", 10.0), ("123", "tower", 80.0), (None, "tower", 70.0),
                      ("added:s:1", "tower", 10.0), ("added:s:2", "tower", 50.0)], columns=["bin", "kind", "height_m"])
    walls = [W["brick_modern"], W["stucco"], W["stone_light"], W["frame"], W["stucco"], W["frame"], W["brownstone"],
             W["stone_light"], W["brick_modern"]]
    m = pd.DataFrame({"wall": walls, "wallnow": walls, "reface": 0, "roofre": 0, "msrc": S["era"], "roof": range(9)})
    m.loc[0, ["reface", "roofre"]] = 60
    m.loc[7, "msrc"] = S["sourced"]
    out = one_wall_per_added(b, m)
    assert list(out["wallnow"][:2]) == [W["stucco"]] * 2 and list(out["reface"][:2]) == [0, 0]   # the tallest part's
    assert list(out["wallnow"][7:]) == [W["stone_light"]] * 2                                      # a sourced part's
    pd.testing.assert_frame_equal(out.iloc[2:7], m.iloc[2:7])                                      # nothing else
    assert list(out["roof"]) == list(range(9))
