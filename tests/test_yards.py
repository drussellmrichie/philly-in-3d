"""Rail yards (pipeline/yards.py): the dates file's checks, and how a track takes its date."""
import geopandas as gpd
import numpy as np
import pytest
import yaml
from shapely.geometry import LineString, box

from pipeline import config, yards

GOOD = {"yards": [
    {"id": "a", "name": "A Yard", "osm": ["way/1"], "start": 1900, "status": "verified",
     "sources": [{"title": "t", "url": "https://example.org", "note": "'opened in 1900'"}],
     "parts": [{"bounds": [0, 0, 1, 1], "start": 1920}]},
    {"id": "b", "name": "B Yard", "bounds": [[0, 0, 1, 1]], "status": "needs_check"},
]}


def _check(monkeypatch, tmp_path, doc):
    (tmp_path / "rail_yards.yaml").write_text(yaml.safe_dump(doc), encoding="utf-8")
    monkeypatch.setattr(yards, "MANUAL", tmp_path)
    errs, warns = [], []
    yards.check_yards(errs.append, warns.append)
    return errs, warns


def test_good_file_passes(monkeypatch, tmp_path):
    errs, warns = _check(monkeypatch, tmp_path, GOOD)
    assert errs == []
    assert any("needs_check" in w for w in warns)


@pytest.mark.parametrize("change, msg", [
    (lambda y: y.pop("sources"), "no sources"),
    (lambda y: y["sources"][0].pop("url"), "no source has a url"),
    (lambda y: y.pop("start"), "no start"),
    (lambda y: y.pop("osm"), "osm refs or bounds"),
    (lambda y: y.update(status="sure"), "status must be"),
    (lambda y: y["parts"][0].pop("start"), "part needs"),
])
def test_bad_entries_fail(monkeypatch, tmp_path, change, msg):
    doc = yaml.safe_load(yaml.safe_dump(GOOD))
    change(doc["yards"][0])
    errs, _ = _check(monkeypatch, tmp_path, doc)
    assert any(msg in e for e in errs), errs


def test_needs_check_takes_no_start(monkeypatch, tmp_path):
    doc = yaml.safe_load(yaml.safe_dump(GOOD))
    doc["yards"][1]["start"] = 1900
    errs, _ = _check(monkeypatch, tmp_path, doc)
    assert any("give no start" in e for e in errs)


def _scene():
    """Two blocks (fill 1850 west, 1900 east), a railroad line of 1870 along y = 0, the city x < 1000."""
    bsc = np.array([box(0, 10, 100, 60), box(300, 10, 400, 60)], dtype=object)
    fb = np.array([1850.0, 1900.0])
    rail = ([np.array([[-100.0, 0.0], [2000.0, 0.0]])], np.array([1870.0]), np.array([1]))
    return bsc, fb, rail, box(-1000, -1000, 1000, 1000)


def test_inherited_start_reads_blocks_and_never_precedes_its_line():
    bsc, fb, rail, city = _scene()
    mid = np.array([[50.0, 5.0], [350.0, 5.0], [1500.0, 5.0]])
    s = yards.inherited_start(mid, bsc, fb, rail, city)
    # the west block fills in 1850, but the line came in 1870; the east block's 1900 stands; beyond the city, the line
    assert s.tolist() == [1870.0, 1900.0, 1870.0]


def test_a_dated_yard_dates_its_tracks_and_a_part_its_own(monkeypatch):
    bsc, fb, rail, city = _scene()
    monkeypatch.setattr(yards, "_box_scene", lambda b: box(*b))
    ys = [{"id": "y", "start": 1880, "status": "verified", "parts": [{"bounds": [300, 0, 400, 10], "start": 1925}]},
          {"id": "n", "status": "needs_check"}]
    areas = [box(0, 0, 400, 10), box(-500, -50, 1000, 50)]
    sc = gpd.GeoSeries([LineString([(20, 5), (80, 5)]), LineString([(320, 5), (380, 5)]),
                        LineString([(500, 5), (600, 5)])])
    d = yards.date_tracks(sc, ys, areas, bsc, fb, rail, city)
    assert d["yard"].tolist() == [0, 0, 1]
    assert d["start"].tolist()[:2] == [1880.0, 1925.0]
    assert d["conf"].tolist() == [1, 1, 0]
    assert d["start"].iloc[2] >= 1870.0          # needs_check: the rule, never before the line
    assert (d["end"] == config.FOREVER).all()


def test_bounds_hold_the_rule_and_need_sources(monkeypatch, tmp_path):
    bsc, fb, rail, city = _scene()
    ys = [{"id": "n", "status": "needs_check", "not_before": 1880, "in_use_by": 1890},
          {"id": "m", "status": "needs_check", "in_use_by": 1872}]
    areas = [box(0, 0, 200, 10), box(300, 0, 400, 10)]
    sc = gpd.GeoSeries([LineString([(20, 5), (80, 5)]), LineString([(320, 5), (380, 5)])])
    d = yards.date_tracks(sc, ys, areas, bsc, fb, rail, city)
    # the rule gives 1870 (west, the line) and 1900 (east, its block); the bounds hold them to 1880 and 1872
    assert d["start"].tolist() == [1880.0, 1872.0]
    assert d["conf"].tolist() == [0, 0]
    doc = {"yards": [{"id": "n", "name": "N", "bounds": [[0, 0, 1, 1]], "status": "needs_check", "in_use_by": 1890}]}
    errs, _ = _check(monkeypatch, tmp_path, doc)
    assert any("need sources" in e for e in errs)
    doc["yards"][0].update(sources=[{"title": "t", "url": "u"}], not_before=1900)
    errs, _ = _check(monkeypatch, tmp_path, doc)
    assert any("after in_use_by" in e for e in errs)
