"""Footprints that no longer stand (pipeline/gone.py): the evidence classes and the end years export reads."""
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from pipeline import config, gone


def _row(cells=100, roof=0, tree=0, void=0, done=np.nan, kind=None, pts=1, pier=False, local=0.9):
    return {"cells": cells, "roof_cells": roof, "tree_cells": tree, "void_cells": void, "done": done,
            "demo_kind": kind, "opa_pts": pts, "pier": pier, "local": local}


def classes(*rows):
    return list(gone.classify(pd.DataFrame(rows)))


def test_bare_ground_is_gone_and_a_roof_stands():
    assert classes(_row(roof=0), _row(roof=95)) == ["gone_lidar", "standing"]


def test_small_shed_with_a_roof_stands():
    # a shed of six cells, all roof
    assert classes(_row(cells=6, roof=6)) == ["standing"]


def test_too_small_or_in_a_hole_is_unmeasured():
    assert classes(_row(cells=config.GONE_MIN_CELLS - 1), _row(void=50)) == ["unmeasured", "unmeasured"]


def test_trees_partial_and_sparse_neighbourhood_are_uncertain():
    got = classes(_row(tree=80), _row(roof=25), _row(local=0.1))
    assert got == ["uncertain_trees", "uncertain_partial", "uncertain_local"]


def test_a_demolition_decides_unless_the_survey_shows_a_roof():
    got = classes(_row(roof=30, tree=80, done=2018.0, kind="CASE"), _row(roof=90, done=2018.0, kind="CASE"))
    assert got == ["gone_permit", "standing"]


def test_a_demolition_after_the_survey_ends_a_roofed_building_only_when_whole():
    after = config.MISSING_SURVEY_YEAR + 1
    got = classes(_row(roof=100, done=after, kind="CITY DEMOLITION"),
                  _row(roof=100, done=after, kind="MAJOR DEMOLITION"),
                  _row(roof=100, done=after, kind="CITY DEMOLITION", pts=3))
    assert got == ["gone_permit_after_survey", "uncertain_permit", "uncertain_permit"]


def test_piers_are_not_judged():
    assert classes(_row(roof=0, pier=True)) == ["pier"]


def test_ends_reads_only_gone_rows(tmp_path, monkeypatch):
    p = tmp_path / "gone.parquet"
    pd.DataFrame({"bin": ["1", "2", "3"], "cls": ["gone_lidar", "uncertain_trees", "gone_permit"],
                  "end": [config.MISSING_SURVEY_YEAR, config.FOREVER, 2018.5]}).to_parquet(p)
    monkeypatch.setattr(gone, "OUT", p)
    got = gone.ends(pd.Series(["3", "2", "1", "9"]))
    assert got.tolist() == [2018.5, config.FOREVER, config.MISSING_SURVEY_YEAR, config.FOREVER]


def test_a_lot_recorded_as_newly_built_is_not_ended():
    r = _row(roof=0) | {"year": 2024.0, "is_est": False}
    old = _row(roof=0) | {"year": 1925.0, "is_est": False}
    later_demo = _row(roof=0, done=2022.0, kind="FULL") | {"year": 2018.0, "is_est": False}
    assert classes(r, old, later_demo) == ["uncertain_new", "gone_lidar", "gone_permit"]


def test_a_large_roofless_outline_needs_the_records_to_agree():
    big = {"area_m2": 800.0, "opa_parking": 0}
    got = classes(_row(roof=0) | big | {"opa_vacant": 0, "opa_pts": 1, "height_src": "lidar"},
                  _row(roof=0) | big | {"opa_vacant": 1, "opa_pts": 1, "height_src": "lidar"},
                  _row(roof=0) | big | {"opa_vacant": 0, "opa_pts": 0, "height_src": "default"},
                  _row(roof=0) | {"cemetery": True})
    assert got == ["uncertain_large", "gone_lidar", "gone_lidar", "uncertain_cemetery"]


def test_a_lying_tank_in_a_hole_of_the_survey_is_gone_and_a_surveyed_one_stands():
    assert classes(_row(void=100) | {"lying": True}, _row(void=100) | {"lying": False}, _row() | {"lying": True})[:2] == ["gone_tank", "unmeasured"]


def test_a_round_outline_with_no_height_is_a_tanks_empty_base():
    row = {"round": True, "height_src": "default"}
    got = classes(_row(void=100) | row, _row(void=100) | row | {"round": False}, _row(void=100) | row | {"height_src": "lidar"},
                  _row(tree=80) | row, _row(roof=95) | row)
    assert got == ["gone_tank", "unmeasured", "unmeasured", "uncertain_trees", "standing"]


def test_a_later_demolition_ends_a_traced_building_with_no_year(tmp_path, monkeypatch):
    after = config.MISSING_SURVEY_YEAR + 0.5
    b = gpd.GeoDataFrame({"bin": ["1", "added:x:1", "traced:a:1", "traced:b:1", "traced:c:1"], "year": [1925, 1990, 2023.5, 2022, 2023.5],
                          "is_est": False, "added_conf": [np.nan, 2, 0, np.nan, 0], "building_name": None, "height_src": "lidar"},
                         geometry=[box(i * 100, 0, i * 100 + 60, 60) for i in range(5)], crs=config.CRS_WORK)
    j = gone.to_judge(b)
    assert j["bin"].tolist() == ["1", "traced:a:1", "traced:b:1", "traced:c:1"]      # the hand-added one is left alone
    monkeypatch.setattr(gone, "measured", lambda b, force: pd.DataFrame(
        {"bin": b["bin"], "cells": 100, "roof_cells": 98, "tree_cells": 0, "void_cells": 0}))
    monkeypatch.setattr(gone, "local_roof_rate", lambda m, xy, ok: np.ones(len(m)))
    monkeypatch.setattr(gone, "in_cemetery", lambda xy: np.zeros(len(xy), bool))
    monkeypatch.setattr(gone, "parcels", lambda b: pd.DataFrame({"bin": b["bin"], "opa_pts": 1, "opa_vacant": 0, "opa_vacant_noyear": 0,
                                                                "opa_parking": 0}))
    monkeypatch.setattr(gone, "demolitions", lambda: None)
    # one demolished after the survey, and one on a lot cleared before it was built
    monkeypatch.setattr(gone, "match_demolitions", lambda b, d: pd.DataFrame(
        {"bin": ["traced:a:1", "traced:c:1"], "done": [after, 2018.0], "demo_address": "", "demo_kind": "CITY DEMOLITION", "demo_how": "point"}))
    m = gone.decide(j)
    assert m["cls"].tolist() == ["standing", "gone_permit_after_survey", "standing", "standing"]
    m.to_parquet(tmp_path / "gone.parquet")
    monkeypatch.setattr(gone, "OUT", tmp_path / "gone.parquet")
    assert gone.ends(b["bin"]).tolist() == [config.FOREVER, config.FOREVER, after, config.FOREVER, config.FOREVER]
