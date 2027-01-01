"""OpenHistoricalMap's lines: read from the kept copy, a failed tile never passed over, street trolleys left out."""
import geopandas as gpd
import pytest
import requests
from shapely.geometry import LineString

from pipeline import network, rail_gaps


class _R:
    def __init__(self, code): self.status_code, self.content = code, b"x"


def test_a_failed_tile_stops_the_run_and_a_missing_one_does_not(monkeypatch):
    monkeypatch.setattr(network.time, "sleep", lambda s: None)
    monkeypatch.setattr(network.requests, "get", lambda *a, **k: _R(404))
    assert network._ohm_tile("u") is None
    monkeypatch.setattr(network.requests, "get", lambda *a, **k: _R(503))
    with pytest.raises(SystemExit):
        network._ohm_tile("u")

    def refuse(*a, **k): raise requests.ConnectionError("no")
    monkeypatch.setattr(network.requests, "get", refuse)
    with pytest.raises(SystemExit):
        network._ohm_tile("u")


def test_street_trolleys_are_left_to_openstreetmap(monkeypatch):
    line = LineString([(-75.22, 39.948), (-75.21, 39.949)])
    ohm = gpd.GeoDataFrame({"type": ["rail", "tram"], "start": [1900.0, 1923.0], "end": [None, None]},
                           geometry=[line, line], crs="EPSG:4326")
    none = gpd.GeoDataFrame({"type": [], "start": [], "end": [], "conf": [], "elev": [], "deck": []}, geometry=[], crs="EPSG:4326")
    got = {}
    monkeypatch.setattr(network, "manual_rail", lambda: none)
    monkeypatch.setattr(rail_gaps, "fill", lambda have: none)
    monkeypatch.setattr(network, "export_rail_river_bridges", lambda: None)
    monkeypatch.setattr(network, "write_layer", lambda d, name, n, arrays, meta=None: got.update({name: n}))
    network.export_rail(ohm)
    assert got == {"rail": 1}
