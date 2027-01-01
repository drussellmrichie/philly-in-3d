"""The elevated railways' dates file and how pipeline/network.py joins it to the traced lines (DESIGN.md 7, Rail)."""
import json

import pytest
import yaml

from pipeline import config, network


def _write(tmp_path, pieces, ids):
    (tmp_path / "rail_dates.yaml").write_text(yaml.safe_dump({"lines": pieces}), encoding="utf-8")
    feats = [{"type": "Feature", "properties": {"id": i},
              "geometry": {"type": "LineString", "coordinates": [[-75.20, 39.958], [-75.21, 39.959]]}} for i in ids]
    (tmp_path / "rail_elevated.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}), encoding="utf-8")


def _check(monkeypatch, tmp_path):
    monkeypatch.setattr(network, "MANUAL", tmp_path)
    errs, warns = [], []
    network.check_rail_dates(errs.append, warns.append)
    return errs, warns


OK = {"id": "el", "start": "1907-03-04", "end": None, "kind": 2, "elev": 1, "deck": "el", "status": "verified",
      "sources": [{"title": "x", "url": "https://example.org"}]}


def test_good_file_passes(monkeypatch, tmp_path):
    _write(tmp_path, [OK], ["el"])
    errs, warns = _check(monkeypatch, tmp_path)
    assert errs == [] and warns == []


@pytest.mark.parametrize("change, msg", [
    ({"status": "verified", "sources": [{"title": "book"}]}, "no source has a url"),
    ({"status": "needs_check", "confidence": 1, "sources": []}, "confidence 0"),
    ({"end": "1900"}, "not before end"),
    ({"elev": 4}, "elev must be"),
    ({"elev": 3}, "needs deck_z"),
    ({"deck": "tower"}, "needs deck_m or deck"),
    ({"end": "1939-05", "removed": "1939-01"}, "before end"),
    ({"removed": "1940-04-17"}, "without an end"),
    ({"kind": 1, "end": "1939-05", "removed": "1940-04-17"}, "removed is for kind 2"),
])
def test_bad_entries_fail(monkeypatch, tmp_path, change, msg):
    _write(tmp_path, [{**OK, **change}], ["el"])
    errs, _ = _check(monkeypatch, tmp_path)
    assert any(msg in e for e in errs), errs


def test_ids_must_match(monkeypatch, tmp_path):
    _write(tmp_path, [OK], ["other"])
    errs, _ = _check(monkeypatch, tmp_path)
    assert any("no geometry" in e for e in errs) and any("no entry" in e for e in errs)


def test_manual_rail_dates_and_structure(monkeypatch, tmp_path):
    gone = {**OK, "id": "gone", "start": "1908", "end": "1939-12", "kind": 2, "elev": 1, "deck_m": 7.5,
            "status": "needs_check", "confidence": 0, "sources": []}
    _write(tmp_path, [OK, gone], ["el", "gone"])
    monkeypatch.setattr(network, "MANUAL", tmp_path)
    g = network.manual_rail().set_index(network.manual_rail()["start"].round(2))
    el, dl = g.loc[1907.17], g.loc[1908.0]
    assert el["end"] == config.FOREVER and el["deck"] == config.RAIL_DECK_M["el"] and el["conf"] == 1
    assert el["type"] == "subway" and el["elev"] == 1   # rapid transit: kind 2 in the layer, so no trains yet
    assert abs(dl["end"] - 1939.92) < 0.01 and dl["deck"] == 7.5 and dl["conf"] == 0


def test_removed_keeps_the_structure_standing(monkeypatch, tmp_path):
    """`removed` (demolition begun) is the drawn end, not `end` (the last train); it may equal `end`."""
    stood = {**OK, "id": "stood", "start": "1908", "end": "1939-05", "removed": "1940-04-17"}
    same = {**OK, "id": "same", "start": "1910", "end": "1950", "removed": "1950"}
    _write(tmp_path, [stood, same], ["stood", "same"])
    errs, _ = _check(monkeypatch, tmp_path)
    assert errs == []
    g = network.manual_rail().set_index(network.manual_rail()["start"].round(2))
    assert abs(g.loc[1908.0, "end"] - 1940.29) < 0.01 and g.loc[1910.0, "end"] == 1950.0


def test_airport_line_is_its_own_track_from_1985():
    """The Airport Line's own track (data/manual/rail_dates.yaml septa-airport-line) is drawn from its opening, at grade
    for the terrain step to raise on its OSM bridge, and the dates file passes its checks."""
    from pipeline.timemodel import date_to_decimal
    errs = []
    network.check_rail_dates(errs.append, lambda _m: None)
    assert errs == []
    man = network.manual_rail()
    ap = man[man.index.isin([i for i, g in enumerate(man.geometry) if g.bounds[1] < 39.885 and g.bounds[0] < -75.24])]
    assert len(ap) == 1
    row = ap.iloc[0]
    assert row["start"] == pytest.approx(date_to_decimal("1985-04-28"))
    assert (row["type"], row["elev"], row["deck"]) == ("rail", 0, 0.0)


def test_river_bridge_layout_is_checked_and_its_tower_is_not_a_building(monkeypatch, tmp_path):
    from pipeline import network
    monkeypatch.setattr(network, "SCENE", tmp_path)   # no water_structures.json
    good = {"id": "x", "bbox": [0, 0, 1, 1], "status": "verified", "lift_towers": {"bin": "1", "start_year": 1959},
            "layout": [{"span_ft": 100, "truss": "petit", "depth_ft": 20}, {"pier_ft": 10, "tower": True},
                       {"span_ft": 100, "truss": "warren", "lift": True}],
            "sources": [{"cite": "http://example", "for": ["layout", "lift_towers"]}]}
    bad = dict(good, id="y", layout=[{"span_ft": 100, "truss": "bowstring"}, {"span_ft": 5, "pier_ft": 5}])
    monkeypatch.setattr(network, "load_rail_river_bridges", lambda: [good, bad])
    monkeypatch.setattr(network, "lift_tower_outline", lambda b: (None, 70.0) if b == "1" else None)
    errs: list[str] = []
    network.check_rail_river_bridges(errs.append, lambda m: None)
    assert not [e for e in errs if "rail_river_bridges x" in e]
    ys = [e for e in errs if "rail_river_bridges y" in e]
    assert any("truss must be" in e for e in ys) and any("is a span" in e for e in ys)
    assert any("needs a layout with a `tower` pier" in e for e in ys)
    assert network.structure_bins() == {"1"}
    (tmp_path / "water_structures.json").write_text('[{"bin": "7"}]')
    assert network.structure_bins() == {"1", "7"}
