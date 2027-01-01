"""Tall-building dating (pipeline/tall.py, DESIGN.md 6.2 rule 7)."""
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from pipeline import config
from pipeline.tall import match, plausible_start


def test_plausible_start_waits_for_peers():
    years = np.array([1901.0, 1932.0, 1970.0, 1973.0, 1987.0])
    heights = np.array([156.0, 150.0, 120.0, 150.0, 269.0])
    assert plausible_start(100.0, 1905.0, years, heights) == 1905.0      # City Hall already stood
    assert plausible_start(227.0, 1910.0, years, heights) == 1987.0      # only one peer ever; waits for it
    assert plausible_start(140.0, 1880.0, years, heights) == 1973.0      # third peer at least as tall


def test_match_takes_the_footprint_of_matching_height():
    crs = config.CRS_WORK
    tower = box(0, 0, 100, 100)               # 1 ft units; heights in metres
    low = box(110, 0, 210, 100)
    b = gpd.GeoDataFrame({"height_m": [200.0, 50.0]}, geometry=[tower, low], crs=crs)
    pt = gpd.GeoSeries(gpd.points_from_xy([150], [50]), crs=crs).to_crs(4326)   # inside the low one, beside the tower
    ct = pd.DataFrame({"id": [1], "name": ["T"], "year": [1990.0], "height": [210.0],
                       "lon": [pt.x.iloc[0]], "lat": [pt.y.iloc[0]], "url": ["u"], "demolished": [np.nan]})
    m = match(b, ct)
    assert list(m["idx"]) == [0] and m["year"].iloc[0] == 1990.0
