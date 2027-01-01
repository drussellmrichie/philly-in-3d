"""Which building an assessor's record is of (pipeline/assessor.py)."""
import geopandas as gpd
import pandas as pd
from shapely.geometry import Point, box

from pipeline import assessor

KEY = assessor.address_key


def _owners(points, boxes, p_adr=None, b_adr=None, name="fid"):
    p = gpd.GeoSeries([Point(*q) for q in points], crs="EPSG:2272")
    b = gpd.GeoSeries([box(*q) for q in boxes], index=pd.Index(range(10, 10 + len(boxes)), name=name), crs="EPSG:2272")
    got = assessor.owners(p, b, None if p_adr is None else KEY(pd.Series(p_adr)),
                          None if b_adr is None else pd.Series(KEY(pd.Series(b_adr)).to_numpy(), index=b.index))
    return {i: (r.building, r.by) for i, r in got.iterrows()}


def test_address_key():
    got = KEY(pd.Series(["3805-07 THE OAK RD", "12 SAINT PAUL ST # B", "0100 N  5TH ST UNIT 2", "THE OAK RD", None]))
    assert got.tolist() == ["3805 THE OAK RD", "12 ST PAUL ST", "100 N 5TH ST", "", ""]


def test_a_record_finds_the_house_of_its_own_address_past_a_nearer_one():
    got = _owners([(50, 20)], [(0, 0, 40, 40), (80, 0, 120, 40)], ["2 ELM ST"], ["1 ELM ST", "2 ELM ST"])
    assert got == {0: (11, "address")}


def test_a_neighbours_record_is_refused():
    assert _owners([(45, 20)], [(0, 0, 40, 40)], ["3 ELM ST"], ["1 ELM ST"]) == {}
    assert _owners([(45, 20)], [(0, 0, 40, 40)], ["3 ELM ST"], [""]) == {0: (10, "near")}      # its address not known


def test_the_garage_with_the_houses_address_is_not_the_house():
    got = _owners([(62, 5)], [(0, 0, 40, 40), (65, 0, 75, 10)], ["1 ELM ST"], ["1 ELM ST", "1 ELM ST"])
    assert got == {0: (10, "address")}


def test_a_building_with_a_record_inside_takes_no_other_and_far_ones_are_left():
    boxes = [(0, 0, 40, 40), (1000, 0, 1040, 40)]
    got = _owners([(20, 20), (45, 20), (500, 20)], boxes, ["1 ELM ST", "1 ELM ST", "9 ELM ST"], ["1 ELM ST", "9 ELM ST"])
    assert got == {0: (10, "inside")}
