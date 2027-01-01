"""Street-name labels for the interactive page (pipeline/wayfinding.py)."""
import geopandas as gpd
import pytest
from shapely.geometry import LineString, box

from pipeline import config
from pipeline.wayfinding import (LOCATOR_PARK_MIN_HA, PLACE_KINDS, address_index, display_name, locator_parks, merge_places, parcel_anchors, place_kind,
                                 place_labels)


@pytest.mark.parametrize("raw, shown", [
    ("S 22ND ST", "S 22nd St"), ("MCKEAN ST", "McKean St"), ("MC MICHAEL ST", "Mc Michael St"),
    ("JOHN F KENNEDY BLVD", "John F Kennedy Blvd"), ("AVENUE OF THE REPUBLIC", "Avenue of the Republic"),
    ("E WASHINGTON LN N", "E Washington Ln N"), ("41ST ST DR", "41st St Dr"), ("JFK BLVD", "JFK Blvd"),
])
def test_display_name(raw, shown):
    assert display_name(raw) == shown


def _to_ll(pts):
    return list(gpd.GeoSeries(pts, crs=config.CRS_WORK).to_crs(config.CRS_OUT).values)


def test_labels_along_a_straight_street():
    ft = 1 / 0.3048006
    # a street running east for 1 km in the state plane (feet), near City Hall
    x0, y0 = 2_694_000.0, 236_000.0
    line = LineString([(x0, y0), (x0 + 1000 * ft, y0)])
    pts = place_labels([line], _to_ll)
    assert len(pts) == round(1000 / config.STREET_LABEL_SPACING_M)
    # due east in the grid is within the grid's convergence (about 1.6 degrees here) of true east
    assert all(abs(a) < 3 for _, _, a in pts)
    assert all(-90 < a <= 90 for _, _, a in pts)


def test_no_label_on_a_sharp_bend_or_a_stub():
    ft = 1 / 0.3048006
    x0, y0 = 2_694_000.0, 236_000.0
    bend = LineString([(x0, y0), (x0 + 40 * ft, y0), (x0 + 40 * ft, y0 + 40 * ft)])   # 80 m, turning at its middle
    assert place_labels([bend], _to_ll) == []
    stub = LineString([(x0, y0), (x0 + 30 * ft, y0)])
    assert place_labels([stub], _to_ll) == []


def test_address_index_keeps_numbered_streets_and_their_lines():
    lon0, lat0 = config.SCENE_ORIGIN_LON, config.SCENE_ORIGIN_LAT
    line = LineString([(lon0, lat0), (lon0 + 0.001, lat0), (lon0 + 0.002, lat0 + 0.0005)])
    streets = gpd.GeoDataFrame({
        "stname": ["MARKET ST", "I 95 RAMP", "MARKET ST", "UNNUMBERED WAY"],
        "class": [2, 6, 2, 5],
        "l_f_add": [1500, 100, 1600, 0], "l_t_add": [1598, 198, 1698, 0],
        "r_f_add": [1501.0, 101.0, None, 0.0], "r_t_add": [1599.0, 199.0, None, 0.0],
    }, geometry=[line, line, line, line], crs=config.CRS_OUT)
    a = address_index(streets, opa=None)
    assert a["keys"] == ["MARKET ST"] and a["names"] == ["Market St"]
    assert a["lf"] == [1500, 1600] and a["rf"] == [1501, 0]
    assert a["n"] == [3, 3]
    # the first point at the origin, then whole-metre steps east, then north-east
    x0, y0, dx1, dy1, dx2, dy2 = a["xy"][:6]
    assert (x0, y0) == (0, 0) and dy1 == 0 and 80 < dx1 < 90 and 50 < dy2 < 60
    assert len(a["xy"]) == 2 * sum(a["n"])
    assert "pc" not in a   # no parcel points given: ranges only


def test_parcel_anchors_thin_a_straight_row_and_keep_a_bend():
    import pandas as pd
    # even side of one street: 400 to 420 in a straight row 5 m apart, then 422 to 430 turning north
    rows = [("S 13TH ST", n, (n - 400) * 2.5, 0.0) for n in range(400, 422, 2)]
    rows += [("S 13TH ST", n, 50.0, (n - 420) * 2.5) for n in range(422, 432, 2)]
    rows += [("S 13TH ST", 411, 7.0, 20.0)]
    a = parcel_anchors(pd.DataFrame(rows, columns=["key", "num", "x", "y"]), ["PINE ST", "S 13TH ST"])
    # per key: even anchors, then odd
    assert a["pc"][:2] == [0, 0] and a["pc"][3] == 1
    nums = list(pd.Series(a["pn"][:a["pc"][2]]).cumsum())
    assert nums[0] == 400 and nums[-1] == 430 and 420 in nums and len(nums) <= 4
    assert len(a["pxy"]) == 2 * sum(a["pc"])


@pytest.mark.parametrize("tags, kind", [
    ({"place": "neighbourhood"}, "neighborhood"), ({"railway": "station"}, "station"), ({"leisure": "park"}, "park"),
    ({"amenity": "townhall"}, "landmark"), ({"historic": "building", "wikidata": "Q1"}, "landmark"),
    ({"amenity": "school"}, "school"), ({"amenity": "theatre"}, "landmark"),
    ({"building": "yes", "wikipedia": "en:X"}, "landmark"), ({"leisure": "garden"}, None), ({"amenity": "restaurant"}, None), ({"shop": "convenience", "building": "yes", "wikidata": "Q1"}, None),
    ({"railway": "stop"}, None), ({"aeroway": "aerodrome"}, "landmark"), ({"aeroway": "helipad"}, None),
])
def test_place_kind(tags, kind):
    got = place_kind(tags)
    assert (None if got is None else PLACE_KINDS[got]) == kind


def test_a_place_named_twice_nearby_is_one():
    rows = [("Philadelphia City Hall", [], 1, 0.0, 0.0, 70.0), ("City Hall", ["Public Buildings"], 3, 50.0, 0.0, 0.0),
            ("City Hall", [], 3, 5000.0, 0.0, 0.0)]
    out = merge_places(rows)
    assert [(r[0], r[1], r[3]) for r in out] == [("Philadelphia City Hall", ["Public Buildings"], 0.0), ("City Hall", [], 5000.0)]
    assert out[0][5] == 70.0   # the area's size stays


def test_zip_codes_are_the_census_areas_whose_point_is_in_the_city(tmp_path):
    from shapely.geometry import box

    from pipeline.wayfinding import zip_places
    f = tmp_path / "gaz.txt"
    f.write_text("GEOID\tALAND\tAWATER\tALAND_SQMI\tAWATER_SQMI\tINTPTLAT\tINTPTLONG  \n"
                 "19147\t4000000\t0\t1.5\t0.\t39.936404\t-75.154729   \n19004\t4000000\t0\t1.5\t0.\t40.012\t-75.233\n", encoding="utf-8")
    rows = zip_places(box(-75.2, 39.9, -75.1, 40.0), 85_000.0, f)
    assert [(r[0], PLACE_KINDS[r[2]], r[5]) for r in rows] == [("19147", "ZIP code", 1000.0)]
    assert zip_places(box(-75.2, 39.9, -75.1, 40.0), 85_000.0, tmp_path / "none.txt") == []


def test_locator_parks_keep_what_a_small_map_can_show():
    ft = 1 / 0.3048006
    x0, y0 = 2_694_000.0, 236_000.0
    at = lambda x, y, w, h: box(x0 + x * ft, y0 + y * ft, x0 + (x + w) * ft, y0 + (y + h) * ft)   # noqa: E731
    # two halves of one park with a road's gap between, a square too small to show, and a park past the city's edge
    parks = [at(0, 0, 400, 800), at(420, 0, 400, 800), at(3000, 0, 60, 60), at(9000, 0, 800, 800)]
    g = gpd.GeoDataFrame(geometry=parks, crs=config.CRS_WORK).to_crs(config.CRS_OUT)
    city = gpd.GeoSeries([at(-1000, -1000, 6000, 4000)], crs=config.CRS_WORK).to_crs(config.CRS_OUT).iloc[0]
    out = locator_parks(g, city)
    assert out.geom_type == "Polygon"
    area = gpd.GeoSeries([out], crs=config.CRS_OUT).to_crs(config.CRS_WORK).area.iloc[0] / ft ** 2 / 1e4
    assert LOCATOR_PARK_MIN_HA < 60 < area < 70
