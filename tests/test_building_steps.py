"""Buildings drawn in bands of roof height (pipeline/building_steps.py, DESIGN.md 6.5)."""
import geopandas as gpd
import numpy as np
import pytest
import shapely

from pipeline import building_steps, config

STEPS = building_steps.OUT


def _parts() -> gpd.GeoDataFrame:
    if not STEPS.exists():
        pytest.skip("no data/scene/building_steps.parquet (run pipeline export)")
    return gpd.read_parquet(STEPS)


def test_every_listed_building_has_parts_and_no_other_is_drawn():
    assert set(_parts()["bin"]) == set(config.STEPS_BUILDINGS) | set(config.LEVELS_BUILDINGS)
    assert not set(config.STEPS_BUILDINGS) & set(config.LEVELS_BUILDINGS)


def test_parts_are_numbered_from_zero_have_heights_and_do_not_overlap():
    for b, parts in _parts().groupby("bin"):
        assert (parts["height_m"] > 0).all(), b
        assert sorted(parts["part_n"]) == list(range(len(parts))), b
        assert not parts["spire"].any() or b in config.STEPS_SPIRES, b
        geoms = list(parts.geometry)
        assert all(g.is_valid and g.geom_type == "Polygon" for g in geoms), b
        geoms = list(parts[~parts["spire"]].geometry)   # a spire stands inside the part under it
        assert shapely.union_all(geoms).area > 0.99 * sum(g.area for g in geoms), f"{b}: parts overlap"


def test_a_stadium_is_open_over_its_field():
    """The field is not drawn: the parts leave the middle of the stadium open."""
    st = _parts()
    for b, (name, _, open_below) in config.STEPS_BUILDINGS.items():
        if open_below is None:
            continue
        u = shapely.union_all(list(st[st["bin"] == b].geometry))
        hull = u.convex_hull
        assert u.area < 0.8 * hull.area, f"{name}: no open field"
        assert not u.contains(hull.centroid), f"{name}: the field's centre is covered"


def test_levels_split_a_roof_at_its_wall_and_not_on_a_flat_roof(monkeypatch):
    """Two flat roofs, one of them a band's edge high with a little noise: one part each, at its own height."""
    import numpy as np
    ft = building_steps.FT
    ii, jj = np.meshgrid(np.arange(-10, 50), np.arange(-10, 90), indexing="ij")
    x, y = (jj + 0.5).ravel(), (ii + 0.5).ravel()
    inside = (x > 0) & (x < 80) & (y > 0) & (y < 40)
    z = np.where(inside, np.where(x < 50, 15.0 + 0.2 * np.sin(x + y), 27.0), 0.0)
    monkeypatch.setattr(building_steps, "grid_points", lambda b, vegetation=False: (x / ft, y / ft, z))
    before = config.LIDAR_CELL_M
    parts = building_steps.levels(shapely.box(0, 0, 80 / ft, 40 / ft))
    assert config.LIDAR_CELL_M == before
    assert len(parts) == 2 and sorted(round(h) for _, h in parts) == [15, 27]
    assert abs(sum(p.area for p, _ in parts) * ft * ft - 3200) < 1


def test_landmark_steps_keep_the_body_dates_and_count_once(monkeypatch):
    """The body becomes bands with its dates, only the first counted; the crown stays and the bands are cut under it."""
    body = shapely.box(0, 0, 100, 100)
    crown = shapely.box(40, 40, 60, 60)
    parts = gpd.GeoDataFrame(
        [{"id": "x", "part": "building", "start": 2018.0, "end": 9999.0, "height_m": 300.0, "conf": 1, "status": "verified",
          "material": 3, "ground": False, "continues": False, "geometry": body},
         {"id": "x", "part": "crown", "start": 2018.0, "end": 9999.0, "height_m": 340.0, "conf": 1, "status": "verified",
          "material": 3, "ground": False, "continues": False, "geometry": crown},
         {"id": "y", "part": "building", "start": 1900.0, "end": 9999.0, "height_m": 10.0, "conf": 1, "status": "verified",
          "material": 1, "ground": False, "continues": False, "geometry": shapely.box(200, 0, 210, 10)}],
        geometry="geometry", crs=config.CRS_WORK)
    monkeypatch.setattr(config, "STEPS_LANDMARKS", {"x": 3.0})
    monkeypatch.setattr(building_steps, "steps", lambda foot, band, open_below: [
        (shapely.box(0, 0, 100, 50), 300.0), (shapely.box(0, 50, 100, 100), 280.0)])
    out = building_steps.landmark_steps(parts, verbose=False)
    x = out[out["id"] == "x"]
    bands = x[x["part"].str.startswith("lidar step")]
    assert "building" not in set(x["part"]) and "crown" in set(x["part"])
    assert set(zip(bands["start"], bands["end"])) == {(2018.0, 9999.0)}
    assert int((~bands["continues"]).sum()) == 1 and not bands["continues"].iloc[0]
    assert all(g.intersection(crown).area < 1e-6 for g in bands.geometry)
    assert len(out[out["id"] == "y"]) == 1   # other landmarks untouched


def test_bowl_is_the_top_of_seat_points_above_the_ground(monkeypatch):
    """A stadium cell's bowl height is the top of its building and unclassified points above the ground (the mean
    ground point of its 5 m cell, else the nearest such cell's); a cell with no point is NaN inside the tiles kept,
    -inf outside them; a lone tall point (a mast) is dropped by the 3 x 3 median."""
    import numpy as np
    ft = building_steps.FT
    xs, ys, zs, ks = [], [], [], []
    for i in range(20):          # metres: a 20 x 20 m patch, ground at 10 m everywhere
        for j in range(20):
            xs.append((j + 0.5) / ft); ys.append((i + 0.5) / ft); zs.append(10.0 / ft); ks.append(2)
            if j < 10 and i < 19:  # seats rising 0.5 m a row westward, rows 0..9; row 19 left unseen
                xs.append((j + 0.5) / ft); ys.append((i + 0.5) / ft); zs.append((10.0 + 5.0 - 0.5 * j) / ft); ks.append(1)
    xs.append(5.5 / ft); ys.append(5.5 / ft); zs.append(40.0 / ft); ks.append(1)   # a mast in one cell
    pts = (np.array(xs), np.array(ys), np.array(zs), np.array(ks), shapely.box(0, 0, 20 / ft, 20 / ft))
    monkeypatch.setattr(building_steps, "bowl_points", lambda bounds: pts)
    b = building_steps.bowl(0.0, 0.0, 22, 22, (0, 0, 22 / ft, 22 / ft))
    assert abs(b[5, 2] - 4.0) < 0.6 and abs(b[5, 8] - 1.0) < 0.6   # 5 - 0.5 j above the ground
    assert b[5, 5] < 3.0                                              # the mast is gone
    assert np.isnan(b[5, 15])                                         # a ground-only cell holds no seat
    assert b[21, 21] == -np.inf                                       # outside the tiles kept


def test_a_stadium_draws_its_lower_rows_and_leaves_a_flat_deck_off_the_stands_open(monkeypatch):
    """Rows the roof grid has no point over are drawn beside the stand; a large low patch joined to the stands by a
    narrow neck, with no building points, stays open."""
    import numpy as np
    ft = building_steps.FT
    ii, jj = np.meshgrid(np.arange(-10, 70), np.arange(-10, 120), indexing="ij")   # 1 m cells
    x, y = (jj + 0.5).ravel(), (ii + 0.5).ravel()
    foot = shapely.union_all([shapely.box(0, 0, 40, 60), shapely.box(40, 28, 60, 32), shapely.box(60, 10, 100, 50)])
    stand = (x > 0) & (x < 20) & (y > 0) & (y < 60)          # building points: 15 m
    monkeypatch.setattr(building_steps, "grid_points", lambda b, vegetation=False: (x / ft, y / ft, np.where(stand, 15.0, 0.0)))
    monkeypatch.setattr(building_steps, "bowl", lambda x0, y0, ny, nx, b: np.fromfunction(
        lambda i, j: np.where(x0 + j < 40, np.clip(6 - 0.2 * (x0 + j - 20), 2, 6), 2.5), (ny, nx)))
    parts = building_steps.steps(shapely.affinity.scale(foot, 1 / ft, 1 / ft, origin=(0, 0)), 1.5, 1.0)
    at = lambda px, py: [h for p, h in parts if p.contains(shapely.Point(px / ft, py / ft))]
    assert at(10, 30) == [15.0]
    assert at(25, 30) and 2 < at(25, 30)[0] < 6.1 and at(25, 30)[0] > at(37, 30)[0]   # the rows fall to the field
    assert at(80, 30) == []                                                             # the deck stays open


def test_a_spire_narrows_to_the_grids_highest_cell():
    """A one-cell-wide tip on a 6 m square tower, which the bands leave out, becomes parts inside one another."""
    z = np.full((21, 21), 10.0)
    z[7:14, 7:14] = 30.0
    z[9:12, 9:12] = 38.0
    z[10, 10] = 45.0
    ft = building_steps.FT
    sq = lambda a, b: shapely.box(a / ft, a / ft, b / ft, b / ft)
    parts = [(shapely.difference(sq(0, 21), sq(7, 14)), 10.0), (sq(7, 14), 30.0)]
    got = building_steps.spires(parts, {"z": z, "solid": np.ones_like(z, bool), "x0": 0.0, "y0": 0.0})
    heights, areas = [h for _, h in got], [p.area * ft * ft for p, _ in got]
    assert heights == [33.0, 36.0, 39.0, 42.0, 45.0]
    assert all(a >= b - 1e-6 for a, b in zip(areas, areas[1:])) and areas[0] == pytest.approx(9.0) and areas[-1] == pytest.approx(1.0)
    assert all(a.buffer(0.01).contains(b) for (a, _), (b, _) in zip(got, got[1:]))
    assert building_steps.spires(parts, {"z": np.minimum(z, 33.0), "solid": np.ones_like(z, bool), "x0": 0.0, "y0": 0.0}) == []
