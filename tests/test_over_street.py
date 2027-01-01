"""pipeline/over_street.py: a building over a street is cut along it, and the part over the road starts above it."""
import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
import yaml
from shapely.geometry import LineString, box

from pipeline import config, over_street


def test_cut_leaves_the_wings_and_takes_slivers_with_the_span():
    ground, up = over_street.cut(box(0, 0, 100, 20), box(40, -5, 55, 25))
    assert [round(p.area) for p in shapely.get_parts(ground)] == [800, 900]
    assert up.area == 15 * 20
    # a strip narrower than sliver_m would stand on the pavement as a wall of its own
    ground, up = over_street.cut(box(0, 0, 100, 20), box(1, -5, 55, 25))
    assert ground.area == 45 * 20 and up.area == 55 * 20
    assert over_street.cut(box(0, 0, 10, 10), box(1, 1, 9, 9)) == (None, box(0, 0, 10, 10))


def test_split_marks_one_building_and_keeps_its_roof(monkeypatch):
    g = gpd.GeoDataFrame({"tier": [0, 0], "end": [9999.0, 9999.0], "bin": ["1", "2"], "height_m": [12.0, 9.0],
                          "geometry": [box(0, 0, 100, 20), box(200, 0, 210, 10)]}, crs=config.CRS_WORK)
    mat = pd.DataFrame({"wall": [3, 4]})
    monkeypatch.setattr(over_street, "to_scene_xy", lambda s: s)
    monkeypatch.setattr(over_street, "_from_scene", lambda q, crs: q)
    monkeypatch.setattr(over_street, "rise_under", lambda q: 0.6)
    monkeypatch.setattr(over_street, "plan", lambda outlines, bins: {0: (*over_street.cut(outlines[0], box(40, -5, 55, 25)), 5.0, None)})
    out, m, cont = over_street.split(g, mat, np.zeros(2, bool))
    assert out["lift_m"].tolist() == [0.0, 5.5, 0.0]          # 5 m over the road's highest ground, down to a step
    assert out["height_m"].tolist() == [12.0, 6.5, 9.0]       # from the underside to the same roof
    assert cont.tolist() == [False, True, False] and m["wall"].tolist() == [3, 3, 4]
    assert out["whole"].iloc[0].equals(g.geometry.iloc[0]) and out["part"].tolist()[1] == 1.0


def test_every_listed_building_says_what_shows_it():
    rows = yaml.safe_load(over_street.LISTED.read_text(encoding="utf-8"))["buildings"]
    assert len({r["bin"] for r in rows}) == len(rows)
    for r in rows:
        assert (r.get("streets") or r.get("tracks")) and r["sources"]
        assert ("underside_m" in r) == ("underside_source" in r)
    assert (config.OVER_STREET["clear_m"] + 11) / config.OVER_STREET["step_m"] < 256   # the byte, and the page's LIFT_ROOM_M


def test_no_door_over_a_street():
    codes, starts = np.array([1, 2, 0, 0, 1, 0, 1, 1, 9, 0], dtype=np.uint8), np.array([0, 4, 6, 10])
    n = over_street.no_doors(codes, starts, np.array([5.0, 0.0, 5.0]), np.array(["1", "1", "1528106"]))
    assert n == 2 and codes.tolist() == [3, 2, 3, 0, 1, 0, 2, 2, 2, 0]   # each closing vertex keeps 0


def test_a_stations_parts_are_judged_together(monkeypatch):
    road = np.array([LineString([(0, -50), (0, 50)])], dtype=object)
    el = np.array([LineString([(-60, 0), (60, 0)])], dtype=object)
    lines = {"roads": (road, {"width": np.array([12.0]), "walk": np.array([3.0]), "name": np.array(["ARROTT ST"])}),
             "rail": (el, {"deck": np.array([8.0])})}
    monkeypatch.setattr(over_street, "_lines", lambda name: lines[name])
    monkeypatch.setattr(over_street, "listed", dict)
    half = config.OVER_STREET["el_m"]
    # the platform house over most of the roadway, a low part over the rest and out from under the line, and a shop alone
    parts = np.array([box(-20, -half, 20, half), box(-6, half, 6, half + 5), box(-6, half + 5, 6, half + 12)], dtype=object)
    got = over_street.plan(parts, np.array(["1", "1", "2"]))
    assert set(got) == {0, 1}


def test_a_stations_footbridge_is_opened_over_the_tracks(monkeypatch):
    rail = np.array([LineString([(-2.5, -50), (-2.5, 50)]), LineString([(2.5, -50), (2.5, 50)])], dtype=object)
    lines = {"roads": (np.array([], dtype=object), {"width": np.array([]), "walk": np.array([])}),
             "rail": (rail, {"deck": np.zeros(2)}), "rail_yards": (np.array([], dtype=object), {})}
    monkeypatch.setattr(over_street, "_lines", lambda name: lines[name])
    monkeypatch.setattr(over_street, "listed", lambda: {"7": {"bin": "7", "tracks": True}})
    got = over_street.plan(np.array([box(-30, 0, 30, 5), box(-30, 60, -10, 80)], dtype=object), np.array(["7", "7"]))
    ground, up, under, _ = got[0]
    assert set(got) == {0} and under == config.OVER_STREET["clear_m"]
    assert abs(up.area - 5 * 10.2) < 0.5 and abs(ground.area - 5 * 49.8) < 0.5
