"""The City's street lines put right from its 2025 photos (data/manual/road_lines.yaml, pipeline/centerline.py)."""
import geopandas as gpd
import pytest
from shapely.geometry import LineString

from pipeline import centerline


def test_every_entry_has_a_basis_and_lies_in_the_city():
    for seg, r in centerline.road_lines().items():
        assert r["basis"] and bool(r.get("hide")) != bool(r.get("line")), seg
        for lon, lat in r.get("line", []):
            assert -75.3 < lon < -74.9 and 39.85 < lat < 40.15, seg


def test_a_line_is_replaced_between_its_ends_and_a_hidden_one_is_not_drawn(tmp_path, monkeypatch):
    city = gpd.GeoDataFrame({"seg_id": [1, 2, 3], "class": [2, 2, 2]}, crs=4326, geometry=[
        LineString([(-75.1, 40.0), (-75.1, 40.01)]), LineString([(-75.2, 40.0), (-75.2, 40.01)]),
        LineString([(-75.15, 40.0), (-75.15, 40.01)])])
    city.to_file(tmp_path / "streets.geojson", driver="GeoJSON")
    monkeypatch.setattr(centerline, "RAW", tmp_path)
    monkeypatch.setattr(centerline, "road_lines", lambda: {1: {"line": [[-75.101, 40.005]]}, 2: {"hide": True}})
    s = centerline.read_streets()
    assert [tuple(c) for c in s.geometry[0].coords] == [(-75.1, 40.0), (-75.101, 40.005), (-75.1, 40.01)]
    assert s["class"][1] == centerline.HIDDEN and s["city_class"][1] == 2
    assert s["class"][2] == 2 and s.geometry[2].equals(city.geometry[2])
    assert centerline.read_streets(city_lines=True).geometry.equals(city.geometry)   # the blocks keep the City's
    assert "geometry" not in centerline.read_streets(columns=["seg_id", "class"], ignore_geometry=True)
