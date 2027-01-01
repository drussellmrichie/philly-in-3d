"""pipeline.buildings.carry_fids: fid-keyed tables follow their buildings through `bin` when the footprints change."""
import geopandas as gpd
import pandas as pd
import shapely

from pipeline.buildings import carry_fids


def test_carry_fids(tmp_path):
    prev = pd.DataFrame({"fid": [0, 1, 2], "bin": ["a", "b", "c"]})
    new = pd.DataFrame({"fid": [0, 1, 2, 3], "bin": ["x", "c", "a", "b"]})     # "x" added in front; all others renumbered
    pd.DataFrame({"year": [2020, 2020, 2022], "cls": ["dark", "light", "mid"]},
                 index=pd.Index([0, 1, 2], name="fid")).to_parquet(tmp_path / "ortho_roofs.parquet")
    gpd.GeoDataFrame({"fid": [2, 2], "part_n": [0, 1]}, geometry=[shapely.box(0, 0, 1, 1)] * 2,
                     crs="EPSG:4326").to_parquet(tmp_path / "tower_parts.parquet")
    carry_fids(prev, new, tmp_path)
    o = pd.read_parquet(tmp_path / "ortho_roofs.parquet")
    assert o.index.name == "fid"
    assert dict(zip(o.index, o.cls)) == {2: "dark", 3: "light", 1: "mid"}
    t = gpd.read_parquet(tmp_path / "tower_parts.parquet")
    assert list(t.fid) == [1, 1] and t.crs.to_epsg() == 4326


def test_carry_fids_drops_gone_bins(tmp_path):
    prev = pd.DataFrame({"fid": [0, 1], "bin": ["a", "b"]})
    new = pd.DataFrame({"fid": [0], "bin": ["b"]})
    pd.DataFrame({"cls": ["dark", "light"]}, index=pd.Index([0, 1], name="fid")).to_parquet(tmp_path / "ortho_roofs.parquet")
    carry_fids(prev, new, tmp_path)
    o = pd.read_parquet(tmp_path / "ortho_roofs.parquet")
    assert list(o.index) == [0] and list(o.cls) == ["light"]


def test_numbering_file_is_read_first_and_written_after():
    """An archive unpacked over an older build brings its own numbering: `buildings` must go by the archive's file, not by
    the last build's table, and leave the file telling the new numbering."""
    import inspect

    from pipeline import buildings
    src = inspect.getsource(buildings)
    read, carry, write = (src.index(t) for t in ("before = BINS if BINS.exists() else OUT", "carry_fids(prev, fp[", ".to_parquet(BINS, index=False)"))
    assert read < carry < write
