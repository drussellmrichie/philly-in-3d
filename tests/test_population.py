import pandas as pd

from pipeline.population import display_anchors, load


def test_the_latest_count_is_the_2020_census():
    a = display_anchors(load())
    assert a.year.iloc[-1] == 2020 and a.value.iloc[-1] == 1603797
    assert set(a.regime) == {"census"}


def test_unverified_rows_never_reach_the_readout():
    df = pd.DataFrame({"year": [2010, 2020], "value": [1, 2], "scope": ["city", "city"], "basis": ["census", "census"],
                       "unverified": [False, True]})
    assert list(display_anchors(df).year) == [2010]
