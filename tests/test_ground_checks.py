"""pipeline/ground_checks.py finds the faults it is for: ground over a roof, and a building across a street."""
import numpy as np
import pytest
import shapely

from pipeline import ground_checks, over_street, road_checks


def _layer(rings, **per):
    xy = np.concatenate([np.array(r, "float32") for r in rings])
    n = len(rings)
    base = {"start": np.full(n, 1950.0), "end": np.full(n, 9999.0)}
    return {}, {"positions": xy.ravel(), "startIndices": np.r_[0, np.cumsum([len(r) for r in rings])].astype("uint32"),
                **base, **{k: np.array(v) for k, v in per.items()}}


def _box(x, y, w, h):
    return [(x, y), (x, y + h), (x + w, y + h), (x + w, y), (x, y)]


@pytest.fixture
def scene(monkeypatch):
    # a slope of 1 in 5 to the east: 8 m under a building 40 m long, drawn as 16 m
    layers = {
        "buildings": _layer([_box(0, 0, 40, 20), _box(0, 50, 40, 20), _box(200, 0, 40, 20), _box(240, 0, 10, 20)],
                            height=[10.0, 20.0, 9.0, 9.0], tier=[0, 0, 0, 0], material=[0, 0, 0, 25]),
        "water": _layer([_box(900, 900, 10, 10)]),
        "roads": _layer([[(230, -50), (230, 80)], [(245, -50), (245, 80)]], width=[8.0, 8.0], walk=[2.0, 2.0]),
    }
    get = lambda scene, name: layers[name]
    monkeypatch.setattr(ground_checks, "read_layer", get)
    monkeypatch.setattr(over_street, "read_layer", get)
    monkeypatch.setattr(ground_checks, "scene_to_lonlat", lambda x, y: (x, y))
    monkeypatch.setattr(road_checks, "Terrain", lambda scene: type("T", (), {"now": staticmethod(lambda x, y: np.where(x < 100, x / 5, 0.0))})())


def test_a_roof_under_the_ground_is_found_and_a_tall_one_is_not(scene):
    got = ground_checks.buried_roofs()
    assert [round(v) for v in got[0][:2]] == [20, 10] and len(got) == 1
    assert got[0][2] == pytest.approx(15 / 40, abs=0.05)      # the ground passes 10 m at 25 of the 40 m


def test_a_building_across_a_street_is_found_and_one_opened_over_it_is_not(scene):
    assert [(round(x), round(m)) for x, _, m in ground_checks.shut_streets()] == [(220, 20)]


def test_a_measured_roof_counts_as_its_lowest_large_piece(tmp_path, monkeypatch):
    import pandas as pd
    from pipeline import roof_shapes as rs
    inf = np.inf
    flat = lambda v0, v1, h, n: [-inf, inf, v0, v1, rs.FLAT, 0, 0, h, 0, n]
    p = [flat(-inf, 0, 5.0, 30), flat(0, 8, 9.0, 65), flat(8, inf, 2.0, 5)]   # the last is under a tenth of the roof
    d = pd.DataFrame({"fid": [7], "state": [0], "centre": [np.array([2695240.0, 222569.0])], "e1": [np.array([1.0, 0.0])],
                      "size": [np.array([20.0, 20.0, 1.0])], "pieces": [np.array(p, float).ravel()]})
    d.to_parquet(tmp_path / "r.parquet")
    monkeypatch.setattr(rs, "OUT", tmp_path / "r.parquet")
    assert rs.low_roofs()[7] == 5.0
    roofs = rs.Roofs(np.array([7]))
    x, y = roofs.centre[0]
    assert roofs(7, np.array([x, x]), np.array([y - 4, y + 4]), 13.0).tolist() == [5.0, 9.0]
    assert roofs(8, np.array([x]), np.array([y]), 13.0).tolist() == [13.0]


def test_a_pier_in_parts_is_at_the_water_by_its_whole_outline(scene, monkeypatch, tmp_path):
    """The covered part lies 55 m from the river, and the pier it is part of reaches it."""
    import geopandas as gpd
    import shapely
    from pipeline import config, geom
    b = gpd.GeoDataFrame({"fid": [1], "bin": [config.PIER_DECK_BIN + "129"]}, geometry=[shapely.box(0, 0, 95, 20)])
    monkeypatch.setattr(ground_checks, "SCENE", tmp_path)
    monkeypatch.setattr(geom, "to_scene_xy", lambda g: g)
    b.to_parquet(tmp_path / "buildings_joined.parquet")
    get = ground_checks.read_layer
    river = _layer([_box(100, 0, 50, 100)])
    river[1]["end"][:] = 9999.0
    monkeypatch.setattr(ground_checks, "read_layer", lambda s, name: river if name == "water" else get(s, name))
    assert ground_checks.buried_roofs() == []
    b["bin"] = "1000001"
    b.to_parquet(tmp_path / "buildings_joined.parquet")
    assert len(ground_checks.buried_roofs()) == 1


def test_a_building_on_a_running_track_is_found(scene, monkeypatch):
    rail = np.array([shapely.LineString([(220, -50), (220, 80)]), shapely.LineString([(20, -50), (20, 80)])], dtype=object)
    monkeypatch.setattr(over_street, "_lines", lambda name: (rail, {"elev": np.array([0, 2]), "deck": np.zeros(2)}))
    assert [(round(x), round(m)) for x, _, m in ground_checks.on_tracks()] == [(220, 20)]      # the other line is raised
