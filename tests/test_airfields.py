"""pipeline/airfields.py: runway widths, designators, paint, and the creeks an airfield buried."""
import numpy as np
import pytest
import shapely
from shapely.geometry import LineString, Point

from pipeline import airfields as af, config
from pipeline.land import buried_by_airfields


def test_width_is_the_published_one_then_osms_then_the_default():
    spec = {"06/24": {"width_ft": 100, "pavement_m": 42.5}, "09/27": {"width_ft": 150}}
    assert af.runway_width("06/24", spec, "46") == (42.5, pytest.approx(30.48))
    assert af.runway_width("09/27", spec, "61") == (pytest.approx(45.72), pytest.approx(45.72))
    assert af.runway_width("01/19", {}, "61") == (61.0, 61.0)
    assert af.runway_width("01/19", {}, None)[0] == config.AIRFIELD["runway_m"]


def test_a_designator_stands_where_its_landing_begins():
    east = LineString([(0, 0), (3000, 300)])
    assert af.end_names("09L/27R", east) == ("09L", "27R")
    assert af.end_names("09L/27R", east.reverse()) == ("27R", "09L")
    assert af.end_names("17/35", LineString([(0, 0), (-400, 2000)])) == ("35", "17")


def test_threshold_stripes_follow_the_width():
    count = lambda w: len(af.end_paint("9", w, 3000, False)[0]) - len(af.end_paint("9", w, 3000, True)[0])
    assert [count(w) for w in (100, 150, 200)] == [8, 12, 16]


@pytest.mark.parametrize("end", ["09R", "27L", "08", "17"])
def test_every_glyph_has_a_shape_and_the_leading_zero_is_dropped(end):
    shapes, start = af.end_paint(end, 150, 9000, True)
    assert all(s.is_valid and s.area > 0 for s in shapes)
    glyphs = len(end.lstrip("0"))
    assert len(shapes) == glyphs + 2        # and the two aiming bars
    assert start > 60


def test_paint_stays_on_the_runway_and_past_a_displaced_threshold():
    ax = LineString([(0, 0), (2100, 0)])
    spec = {"09/27": {"width_ft": 150, "displaced_ft": {"09": 500}}}
    paint = shapely.union_all(af.runway_paint("09/27", ax, 45.72, spec))
    assert paint.within(ax.buffer(45.72 / 2, cap_style="flat"))
    assert paint.bounds[0] >= 500 * config.FT_TO_M and paint.bounds[2] > 2090


def test_surfaces_do_not_overlap():
    import geopandas as gpd
    lines = gpd.GeoDataFrame({"kind": ["runway", "runway", "taxiway", "stopway"], "ref": ["09/27", "09/27", "A", None], "width": [None] * 4},
                             geometry=[LineString([(0, 0), (900, 0)]), LineString([(900, 0), (2000, 0)]),
                                       LineString([(500, -200), (500, 200)]), LineString([(2000, 0), (2060, 0)])])
    osm = {"lines": lines, "aprons": np.array([shapely.box(400, 100, 700, 300)], dtype=object), "apron_kind": np.array(["apron"])}
    s = af.surfaces(osm, {"taxiway_m": 24, "runways": {"09/27": {"width_ft": 150}}})
    assert s["axes"]["09/27"].length == pytest.approx(2000)
    for a, b in (("runway", "taxiway"), ("runway", "apron"), ("taxiway", "apron")):
        assert s[a].intersection(s[b]).area < 1e-6
    assert s["taxiway"].contains(Point(2030, 10))       # the stopway, as wide as its runway


def test_grid_keeps_the_area():
    p = shapely.box(3, 5, 203, 99).difference(shapely.box(50, 20, 80, 60))
    t = af.gridded([p], 64.0)
    assert sum(shapely.Polygon(r).area for r in t) == pytest.approx(p.area, rel=1e-4)
    assert np.ptp(t[:, :, 0], axis=1).max() <= 64


def test_a_creek_on_the_airfield_stays_only_where_one_runs_today():
    land, water = shapely.box(0, 0, 1000, 1000), LineString([(0, 500), (1000, 500)])
    mid = shapely.points([(500, 510), (500, 700), (1500, 700)])
    assert buried_by_airfields(mid, land, water).tolist() == [False, True, False]


def test_airfields_start_at_the_extract_less_the_fade():
    assert config.OSM_FEATURES_FROM + config.SCENE_FADE_YEARS == 2026


def test_no_tree_stands_on_the_pavement():
    from pipeline.treetops import _on_airfield
    paved = [shapely.box(0, 0, 100, 100), shapely.box(200, 0, 300, 100)]
    assert _on_airfield(np.array([50.0, 150.0, 250.0]), np.array([50.0, 50.0, 50.0]), paved).tolist() == [True, False, True]
