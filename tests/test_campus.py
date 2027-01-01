"""The college campuses' sourced buildings and the rule for the rest (pipeline/campus.py)."""
import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import box

from pipeline import campus, config, materials, tall


def _b(rows):
    """Square buildings of `m2` on a line, 1,000 ft apart: (bin, kind, start, conf, m2, height)."""
    side = [np.sqrt(r[4]) / config.FT_TO_M for r in rows]
    return gpd.GeoDataFrame({"bin": [r[0] for r in rows], "kind": [r[1] for r in rows], "start": [float(r[2]) for r in rows],
                             "conf": [r[3] for r in rows], "height_m": [float(r[5]) for r in rows], "fid": np.arange(len(rows)),
                             "block_id": 0, "end": 9999.0},
                            geometry=[box(1000 * i, 0, 1000 * i + s, s) for i, s in enumerate(side)], crs=config.CRS_WORK)


GROUND = gpd.GeoDataFrame({"kind": ["university", "university", "park"], "name": ["Temple University", "Philadelphia Police Academy", "A park"]},
                          geometry=[box(-10, -10, 2900, 900), box(2990, -10, 3900, 900), box(3990, -10, 4900, 900)],
                          crs=config.CRS_WORK).to_crs(4326)


def test_every_entry_has_its_sources():
    rows = campus.load()
    assert len(rows) > 150
    assert all(r["year"] > 1700 for r in rows if "year" in r)
    assert all(len(w["quote"]) > 3 and w["source"].startswith("http") for w in campus.walls())


def test_unverified_facts_are_left_out():
    rows = campus.load()
    unsure_y = {r["bin"] for r in rows if r.get("year_status") == "needs_check"}
    unsure_w = {r["bin"] for r in rows if r.get("wall_status") == "needs_check"}
    assert unsure_y and unsure_w
    assert not unsure_y & {r["bin"] for r in campus.years()}
    assert not unsure_w & {r["bin"] for r in campus.walls()}


def test_years_and_walls_reach_the_shared_tables_once():
    man = tall.load_manual()
    assert not man["bin"].astype(str).duplicated().any()
    assert set(campus._load()[0]) and {r["bin"] for r in campus.years()} <= set(man["bin"].astype(str))
    bins = [str(r["bin"]) for r in materials.sourced_walls()]
    assert len(bins) == len(set(bins)) and {r["bin"] for r in campus.walls()} <= set(bins)


def test_apply_marks_colleges_and_gives_large_unknowns_a_use():
    b = _b([("x1", "unknown", 1960, 2, 2000, 12), ("x2", "unknown", 1900, 0, 90, 9), ("x3", "tower", 1970, 2, 900, 70),
            ("x4", "unknown", 1960, 2, 2000, 12), ("x5", "unknown", 1960, 2, 2000, 12)])
    c = campus.apply(b, GROUND)
    assert list(c["campus"]) == ["Temple University"] * 3 + ["", ""]   # a training ground is no college, nor is a park
    assert list(c["kind"]) == ["institutional", "unknown", "tower", "unknown", "unknown"]


def test_rule_is_deterministic_and_gives_low_buildings_no_glass():
    b = _b([(f"y{i}", "institutional", 1990, 2, 900, 6) for i in range(200)]).assign(campus="University of Pennsylvania")
    at, w = campus.rule_walls(b)
    assert (at == np.arange(200)).all() and (campus.rule_walls(b)[1] == w).all()
    assert materials.WALL["curtain_wall"] not in w and materials.WALL["brick_modern"] in w
    tall_ = campus.rule_walls(b.assign(height_m=20.0))[1]
    assert materials.WALL["curtain_wall"] in tall_


def test_large_building_with_inferred_year_takes_the_shares_of_all_years():
    e = campus.era(np.array([1900.0, 1900.0, 1900.0, 1960.0, 2022.0]), np.array([False, True, False, True, False]),
                   np.array([2000, 2000, 200, 200, 2000]))
    assert list(e) == ["undated", "before 1940", "before 1940", "1940 to 1979", "from 1980"]


def test_off_campus_institutions_are_unchanged():
    b = _b([("z1", "institutional", 1960, 2, 2000, 12)]).assign(campus="", tier=0)
    assert materials.assign(b)["wall"].iloc[0] == materials.WALL["stone_light"]


@pytest.mark.parametrize("name", [n for _, n in config.CAMPUS_ERAS])
def test_shares_follow_the_sourced_buildings(name):
    want = config.CAMPUS_WALL_SHARES[name]
    assert sum(want.values()) == pytest.approx(1)
    t = campus.shares()
    got = t.loc[t["era"] == name, "wall"].value_counts()
    got = got[got.index.isin(list(want))]
    for k, v in want.items():
        assert abs(got.get(k, 0) / got.sum() - v) < 0.05, (name, k, round(got.get(k, 0) / got.sum(), 2), v)


def test_a_wall_seen_as_bare_red_brick_never_takes_a_painted_tone():
    drawn = {w["bin"]: w["wall"] for w in campus.walls()}
    assert drawn["1376150"] == "brick_early"   # the Quadrangle
    assert "brick_pressed" not in drawn.values()
