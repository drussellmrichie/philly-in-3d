"""The footprint vintages' pure parts: footprint cover and first appearance (pipeline/vintages.py)."""
import geopandas as gpd
import numpy as np
from shapely.geometry import box

from pipeline import config, vintages


def test_covered_share_and_first_seen(monkeypatch):
    monkeypatch.setattr(config, "VINTAGE_INSET_M", 0.0)
    monkeypatch.setattr(config, "VINTAGES", [("1996", 1996.2, ""), ("2004", 2004.3, ""), ("2015", 2015.3, "")])
    now = gpd.GeoSeries([box(0, 0, 10, 10), box(20, 0, 30, 10), box(40, 0, 50, 10), box(60, 0, 70, 10)])
    v96 = gpd.GeoSeries([box(0, 0, 10, 10), box(60, 0, 70, 10)])
    v04 = gpd.GeoSeries([box(0, 0, 10, 10), box(20, 0, 30, 4)])          # covers 40% of the second: not present
    v15 = gpd.GeoSeries([box(0, 0, 10, 10), box(20, 0, 30, 10), box(40, 0, 50, 10), box(60, 0, 70, 10)])
    share = {k: vintages.covered_share(now, v) for k, v in (("1996", v96), ("2004", v04), ("2015", v15))}
    assert np.allclose(share["2004"], [1.0, 0.4, 0.0, 0.0])
    after, by = vintages.first_seen(share)
    assert np.isnan(after[0]) and by[0] == 1996.2          # standing in every vintage
    assert after[1] == 2004.3 and by[1] == 2015.3          # first covered in 2015
    assert after[2] == 2004.3 and by[2] == 2015.3
    assert after[3] == 2004.3 and by[3] == 2015.3          # in 1996, gone in 2004, back in 2015: the later building


def test_first_seen_table_is_skipped_for_other_footprints(tmp_path, monkeypatch):
    import pandas as pd
    from pipeline import export
    monkeypatch.setattr(export, "SCENE", tmp_path)
    pd.DataFrame({"fid": [0, 1], "bin": ["a", "b"], "after": [np.nan, 2004.27], "by": [1996.23, 2015.3]}).to_parquet(
        tmp_path / "vintages_firstseen.parquet")
    after, by = export._first_seen(pd.DataFrame({"fid": [0, 1], "bin": ["a", "b"]}))
    assert after is not None and after[1] == 2004.27
    after, _ = export._first_seen(pd.DataFrame({"fid": [0, 1], "bin": ["a", "x"]}))   # renumbered footprints
    assert after is None
