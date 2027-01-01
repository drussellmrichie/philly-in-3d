import geopandas as gpd
import shapely

from pipeline import config, stale_use


def test_new_homes_with_an_industrial_record_are_not_sheds():
    boxes = [shapely.box(100 * i, 0, 100 * i + 50, 50) for i in range(5)]
    b = gpd.GeoDataFrame({"bin": list("12345"), "kind": ["industrial"] * 4 + ["institutional"], "year": [2020, 2020, 1920, 2020, 2020],
                          "area_sqft": [800.0, 9000, 9000, 9000, 9000]}, geometry=boxes, crs=config.CRS_WORK)
    # a home's record in each but the fourth, whose own is a works'; the first one's stands 3 m outside its outline
    at = [shapely.Point(25, -10), *(boxes[i].centroid for i in (1, 2, 3, 4))]
    recs = gpd.GeoDataFrame({"homes": [True, True, True, False, True]}, geometry=at, crs=config.CRS_WORK)
    out = stale_use.kinds(b, recs)
    # a small one and flats; a works of 1920 turned into flats, a new works, and a school stay
    assert out["kind"].tolist() == ["row", "apartment", "industrial", "industrial", "institutional"]
    assert b["kind"].iloc[0] == "industrial"
