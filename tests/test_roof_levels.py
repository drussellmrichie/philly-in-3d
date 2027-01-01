"""Large buildings drawn in the survey's levels (pipeline/roof_levels.py), the reviewed outlines, and the height check (pipeline/height_check.py)."""
import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
import shapely

from pipeline import building_steps, config, gone, height_check, roof_levels

FT = config.FT_TO_M


def grid(w, d, height):
    """The survey's cells (feet, metres) over a w x d m lot; `height(x, y)` in metres."""
    x, y = np.meshgrid(np.arange(-5, w + 5) + .5, np.arange(-5, d + 5) + .5)
    x, y = x.ravel(), y.ravel()
    z = np.where((x > 0) & (x < w) & (y > 0) & (y < d), height(x, y), 0.0)
    return x / FT, y / FT, z


def box(x0, y0, x1, y1):
    return shapely.box(x0 / FT, y0 / FT, x1 / FT, y1 / FT)


def split(monkeypatch, pts, outline, height, part=False, pier=False, now=None):
    monkeypatch.setattr(building_steps, "grid_points", lambda *a, **k: pts)
    return roof_levels.split((1, outline, height, part, pier, now))


def test_a_building_of_two_levels_is_split_and_covers_its_outline(monkeypatch):
    pts = grid(60, 40, lambda x, y: np.where(x < 40, 5.0, 20.0))
    _, parts, why = split(monkeypatch, pts, box(0, 0, 60, 40), 20.0)
    assert why == "" and sorted(h for _, h in parts) == [5.0, 20.0]
    assert sum(p.area for p, _ in parts) * FT ** 2 == pytest.approx(2400, rel=0.01)


def test_a_building_of_one_level_takes_the_surveys_height(monkeypatch):
    _, parts, _ = split(monkeypatch, grid(30, 30, lambda x, y: np.full(len(x), 9.0)), box(0, 0, 30, 30), 70.0)
    assert [h for _, h in parts] == [9.0]


def test_a_measured_roof_gives_way_only_to_levels_that_are_better(monkeypatch):
    pts = grid(60, 40, lambda x, y: np.where(x < 30, 12.0, 5.0) + (x + y) % 2)
    args = monkeypatch, pts, box(0, 0, 60, 40), 20.0
    assert len(split(*args, now=(3.0, 0.4))[1]) == 2
    assert split(*args, now=(0.5, 0.0))[2] == "no better in levels"


def test_a_height_that_is_right_is_left_alone(monkeypatch):
    _, parts, why = split(monkeypatch, grid(30, 30, lambda x, y: 9 + (x + y) % 2), box(0, 0, 30, 30), 9.6)
    assert parts == [] and why


def test_a_roof_the_survey_missed_is_filled_and_open_ground_is_cut_only_where_listed(monkeypatch):
    pts = grid(60, 40, lambda x, y: np.where(x < 45, 8.0, 0.0))
    _, whole, _ = split(monkeypatch, pts, box(0, 0, 60, 40), 15.0)
    _, cut, _ = split(monkeypatch, pts, box(0, 0, 60, 40), 15.0, part=True)
    assert sum(p.area for p, _ in whole) * FT ** 2 == pytest.approx(2400, rel=0.01)
    assert sum(p.area for p, _ in cut) * FT ** 2 == pytest.approx(1800, rel=0.05)


def test_a_piers_open_ground_is_its_deck(monkeypatch):
    pts = grid(100, 40, lambda x, y: np.where(x < 30, 8.0, 0.0))
    _, parts, _ = split(monkeypatch, pts, box(0, 0, 100, 40), 15.0, pier=True)
    assert sorted(h for _, h in parts) == [config.PIER_DECK_M, 8.0]


def test_an_outline_drawn_twice_is_drawn_once():
    g = gpd.GeoDataFrame(dict(fid=[1, 2, 3]), geometry=[box(0, 0, 60, 40), box(0, 0, 30, 40), box(100, 0, 130, 40)])
    out, n = roof_levels.without_overlaps(g)
    assert n == 1 and out.geometry.area.mul(FT ** 2).round().tolist() == [1200, 1200, 1200]


def test_faulty_needs_enough_cells_far_off():
    s = pd.DataFrame(dict(roof=[1000, 1000, 100, 10], wrong=[.3, .05, .1, 1.0], off=[0, .2, 0, 9.0]))
    assert height_check.faulty(s).tolist() == [True, False, False, False]


def test_far_off_is_faulty_and_far_on_average_or_at_the_middle():
    s = pd.DataFrame(dict(roof=[500, 500, 500, 20], wrong=[0.4, 0.4, 0.6, 1.0], off=[0.0, 0.0, -3.5, 9.0], mis=[2.0, 3.2, 2.5, 9.0]))
    assert height_check.far_off(s).tolist() == [False, True, True, False]      # the last has too few cells to say


def test_the_city_height_gives_way_only_where_the_survey_differs(tmp_path, monkeypatch):
    pd.DataFrame(dict(fid=[1, 1, 2], height_m=[12.0, 6.0, 20.5], area_m2=[400.0, 400.0, 500.0])).to_parquet(tmp_path / "r.parquet")
    monkeypatch.setattr(roof_levels, "OUT", tmp_path / "r.parquet")
    b = roof_levels.survey_heights(pd.DataFrame(dict(fid=[1, 2, 3], height_m=[90.0, 21.0, 7.0], kind=["tower", "commercial", "row"])))
    assert b.height_m.tolist() == [12.0, 21.0, 7.0] and b.kind.tolist() == [config.ROOF_LEVELS["low_tower_kind"], "commercial", "row"]


def test_reviewed_outlines_are_well_formed_and_end_unless_newer(monkeypatch):
    r = roof_levels.reviewed()
    assert r and all(v["what"] in ("gone", "part", "low", "replaced", "stands", "sheds") and v["photo"] for v in r.values())
    monkeypatch.setattr(roof_levels, "reviewed", lambda: {"1": dict(what="gone"), "2": dict(what="gone"), "3": dict(what="part"), "4": dict(what="gone")})
    m = pd.DataFrame(dict(bin=["1", "2", "3", "4"], cls=["uncertain_large", "standing", "standing", "gone_permit"], year=[1950, 2026, 1950, 1950]))
    assert gone.seen_empty(m).tolist() == [True, False, False, False]


def test_a_strip_of_the_taller_building_next_door_is_given_back_and_a_row_houses_front_is_not():
    m = box
    gx, gy = np.meshgrid(np.arange(-10, 40) + 0.5, np.arange(-10, 30) + 0.5)
    x, y = gx.ravel() / FT, gy.ravel() / FT
    g = m(0, 0, 10, 20)
    # the next building, at 45 m, stands from x = 8 on; the City gave its 40 m to this one, whose own roof is at 12 m
    z = np.where(gx.ravel() > 8, 45.0, np.where(gx.ravel() > 0, 12.0, 0.0))
    parts = [(m(0, 0, 8, 20), 12.0), (m(8, 0, 10, 20), 40.0)]
    got, given = roof_levels.without_neighbours(parts, g, 40.0, x, y, z)
    assert [h for _, h in got] == [12.0] and got[0][0].area == pytest.approx(g.area) and len(given) == 1
    # a front as wide as the house, level with the houses beside it
    z = np.where(gy.ravel() > 14, 12.0, 4.0)
    parts = [(m(0, 0, 10, 14), 4.0), (m(0, 14, 10, 20), 12.0)]
    got, given = roof_levels.without_neighbours(parts, g, 12.0, x, y, z)
    assert len(got) == 2 and not given


def test_corners_that_say_nothing_are_left_out_and_the_parts_still_fit():
    # a join in one-metre steps, and an outer wall with a corner at every metre
    steps = [(20 + (i // 2) % 2, i) for i in range(41)]
    a = shapely.Polygon([(0, 0), *steps, (0, 40)])
    walls = shapely.segmentize(shapely.box(0, 0, 50, 40), 1.0)
    b = walls.difference(a)
    parts = [(shapely.affinity.scale(p, 1 / FT, 1 / FT, origin=(0, 0)), h) for p, h in ((a, 5.0), (b, 20.0))]
    got = roof_levels.without_spare_corners(parts)
    count = lambda ps: sum(shapely.get_num_coordinates(p) for p, _ in ps)
    assert sorted(h for _, h in got) == [5.0, 20.0] and count(got) < 0.15 * count(parts)
    whole = shapely.union_all([p for p, _ in got])
    assert whole.symmetric_difference(box(0, 0, 50, 40)).area * FT ** 2 < 0.5
    assert sum(p.area for p, _ in got) == pytest.approx(whole.area)       # no overlap
    for p, h in got:
        assert p.area * FT ** 2 == pytest.approx(820 if h == 5 else 1180, rel=0.03)


def test_a_round_wall_and_a_court_survive_the_leaving_out_of_corners():
    ring = shapely.Point(0, 0).buffer(15 / FT).difference(box(-4, -4, 4, 4))
    parts = [(q, 10.0) for q in building_steps.plain_rings(ring)]
    got = roof_levels.without_spare_corners(parts)
    assert shapely.union_all([p for p, _ in got]).symmetric_difference(ring).area < 0.02 * ring.area
    assert not any(p.interiors or p.exterior.is_ccw for p, _ in got)


def test_a_station_opened_over_its_tracks_is_drawn_in_levels_and_loses_no_roof(monkeypatch):
    """Its fitted roof cannot be drawn once it is cut open, and a platform roof the survey missed is no open ground."""
    monkeypatch.setattr(roof_levels.over_street, "listed", lambda: {"2": {"tracks": True}, "3": {"tracks": True, "whole": True}, "4": {}})
    assert roof_levels.over_tracks() == {"2"}
    assert not roof_levels.over_tracks() & roof_levels.listed("part")
