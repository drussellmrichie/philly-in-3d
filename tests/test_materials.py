"""Wall and roof materials (pipeline/materials.py): the rules that keep later surfaces out of earlier years."""
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from pipeline import config, materials
from pipeline.materials import ROOF, SRC, WALL


def _buildings(rows):
    """rows: (start, kind, tier, height_m, finish or None). One 16 x 40 ft lot each, side by side, in CRS_WORK."""
    geoms = [box(2_690_000 + 20 * i, 230_000, 2_690_016 + 20 * i, 230_040) for i in range(len(rows))]
    b = gpd.GeoDataFrame({"start": [r[0] for r in rows], "end": config.FOREVER, "kind": [r[1] for r in rows],
                          "tier": [r[2] for r in rows], "height_m": [r[3] for r in rows], "block_id": 1},
                         geometry=geoms, crs=config.CRS_WORK)
    return b, pd.Series([r[4] for r in rows], dtype=object)


def _assign(rows, monkeypatch, in_city=False):
    b, fin = _buildings(rows)
    monkeypatch.setattr(materials, "opa_finish_per_building", lambda ext: fin.reindex(ext.index))
    city = box(2_680_000, 220_000, 2_800_000, 240_000) if in_city else box(0, 0, 1, 1)
    return b, materials.assign(b, city_proper=city)


def test_hash_is_stable_and_uniform():
    x = np.arange(20000)
    u = materials.hash01(x, x * 7)
    assert np.array_equal(u, materials.hash01(x, x * 7))
    assert 0 <= u.min() and u.max() < 1 and abs(u.mean() - 0.5) < 0.02
    assert not np.array_equal(u, materials.hash01(x, x * 7, salt=1))


def test_brick_by_year():
    start = np.array([1700.0, config.BRICK_EARLY_UNTIL - 1, config.BRICK_EARLY_UNTIL, 1880, 1910, 1910, config.BRICK_MODERN_FROM])
    u = np.array([0.5, 0.5, 0.5, 0.0, 0.0, 0.99, 0.0])
    got = materials.brick_by_year(start, u)
    assert list(got) == [WALL["brick_early"], WALL["brick_early"], WALL["brick_pressed"], WALL["brick_pressed"],
                         WALL["brick_buff"], WALL["brick_pressed"], WALL["brick_modern"]]


def test_observed_brick_stands_as_built(monkeypatch):
    b, m = _assign([(1925.0, "row", 0, 8.0, "brick")], monkeypatch)
    assert m.msrc[0] == SRC["observed"] and m.reface[0] == 0 and m.wall[0] == m.wallnow[0]


def test_siding_never_shows_before_the_siding_years(monkeypatch):
    b, m = _assign([(1890.0, "row", 0, 8.0, "frame"), (1975.0, "row", 0, 8.0, "frame")], monkeypatch)
    # the 1890 frame house is weatherboard when built and sided later; the 1975 one was built sided
    assert m.wall[0] == WALL["frame"] and m.wallnow[0] == WALL["siding"] and m.msrc[0] == SRC["observed_now"]
    assert config.REFACE_YEAR0 + int(m.reface[0]) >= config.SIDING_FROM
    assert m.wall[1] == WALL["siding"] and m.reface[1] == 0 and m.msrc[1] == SRC["observed"]


def test_stucco_on_an_old_house_is_a_later_coat(monkeypatch):
    b, m = _assign([(1860.0, "row", 0, 9.0, "stucco"), (1925.0, "row", 0, 8.0, "stucco")], monkeypatch)
    assert m.wall[0] != WALL["stucco"] and m.wallnow[0] == WALL["stucco"]
    assert config.REFACE_YEAR0 + int(m.reface[0]) >= 1860 + config.REFACE_MIN_AGE
    assert m.wall[1] == WALL["stucco"] and m.reface[1] == 0


def test_no_surface_before_its_time_on_any_building(monkeypatch):
    rng = np.random.default_rng(1)
    rows = [(float(y), k, t, 8.0, f) for y, k, t, f in zip(
        rng.integers(1690, 2026, 600), rng.choice(["row", "detached", "commercial", "industrial", "ghost"], 600),
        rng.choice([0, 2], 600), rng.choice(["brick", "frame", "stone", "stucco", None], 600))]
    b, m = _assign(rows, monkeypatch)
    start = b["start"].to_numpy()
    assert (start[m.wall == WALL["siding"]] >= config.SIDING_FROM).all()
    assert (start[m.wall == WALL["brick_modern"]] >= config.BRICK_MODERN_FROM).all()
    assert (start[m.wall == WALL["shed"]] >= config.SHED_FROM).all()
    assert (start[m.wall == WALL["curtain_wall"]] >= config.CURTAIN_FROM).all()
    modern_roofs = np.isin(m.roof, [ROOF["membrane_dark"], ROOF["reflective"], ROOF["gravel"]])
    assert (start[modern_roofs] >= 1950).all()
    # a later surface never arrives sooner than REFACE_MIN_AGE years after the building, and only on standing buildings
    changed = m.reface.to_numpy() > 0
    assert (config.REFACE_YEAR0 + m.reface.to_numpy().astype(int)[changed] >= start[changed] + config.REFACE_MIN_AGE - 0.5).all()
    assert not (changed & (b["tier"].to_numpy() == 2)).any()
    assert not ((m.roofre.to_numpy() > 0) & (b["tier"].to_numpy() == 2)).any()


def test_reconstructed_houses_follow_the_frame_share(monkeypatch):
    rows = [(1780.0, "ghost", 2, 6.5, None)] * 4000
    _, out = _assign(rows, monkeypatch, in_city=False)
    _, inside = _assign(rows, monkeypatch, in_city=True)
    assert abs((out.wall == WALL["frame"]).mean() - config.FRAME_SHARE[0][2]) < 0.006
    assert abs((inside.wall == WALL["frame"]).mean() - config.FRAME_SHARE[0][1]) < 0.006
    assert (out.msrc == SRC["fitted"]).all()


def test_same_answer_every_run(monkeypatch):
    rows = [(1850.0 + i % 100, "row", 0 if i % 3 else 2, 9.0, None) for i in range(300)]
    _, a = _assign(rows, monkeypatch)
    _, b = _assign(rows, monkeypatch)
    pd.testing.assert_frame_equal(a, b)


def test_white_roofs_come_after_1990(monkeypatch):
    rows = [(1900.0 + i % 80, "row", 0, 9.0, "brick") for i in range(2000)]
    _, m = _assign(rows, monkeypatch)
    white = m.roofnow.to_numpy() == ROOF["reflective"]
    assert white.mean() > 0.3
    years = config.REFACE_YEAR0 + m.roofre.to_numpy().astype(int)[white]
    assert years.min() >= config.ROOF_REFLECTIVE_FROM


def test_pack_round_trip(monkeypatch):
    rng = np.random.default_rng(2)
    rows = [(float(y), k, 0, 9.0, f) for y, k, f in zip(rng.integers(1700, 2026, 800), rng.choice(["row", "detached", "commercial"], 800),
                                                        rng.choice(["brick", "frame", "stone", "stucco", None], 800))]
    _, m = _assign(rows, monkeypatch)
    surf = materials.pack(m)
    assert surf.shape == (len(m), 3) and surf.dtype == np.uint8
    assert np.array_equal(surf[:, 0] & 15, m.wall.to_numpy())
    later = surf[:, 0] >> 4
    wallnow = np.where(later == 1, WALL["siding"], np.where(later == 2, WALL["stucco"], surf[:, 0] & 15))
    assert np.array_equal(wallnow, m.wallnow.to_numpy())
    assert np.array_equal(surf[:, 1] & 7, m.roof.to_numpy()) and np.array_equal((surf[:, 1] >> 3) & 7, m.roofnow.to_numpy())
    assert np.array_equal(surf[:, 1] >> 6, m.tone.to_numpy())
    # one change year per building: a re-fronted building is re-roofed in the same year
    both = (m.reface.to_numpy() > 0) & (m.roofre.to_numpy() > 0)
    assert np.array_equal(m.reface.to_numpy()[both], m.roofre.to_numpy()[both])
    assert np.array_equal(surf[:, 2], np.maximum(m.reface.to_numpy(), m.roofre.to_numpy()))


def test_landmark_parts_are_counted_as_sourced(monkeypatch):
    b, fin = _buildings([(1750.0, "institutional", 1, 20.0, None), (1750.0, "institutional", 1, 20.0, None)])
    b["material"] = [1, 0]
    monkeypatch.setattr(materials, "opa_finish_per_building", lambda ext: fin.reindex(ext.index))
    m = materials.assign(b, city_proper=box(0, 0, 1, 1))
    assert list(m.msrc) == [SRC["sourced"], SRC["era"]] and (m.reface == 0).all() and (m.roofre == 0).all()


def _assign_with_photos(rows, photos, monkeypatch):
    """rows as in _buildings; photos: per row a dict {year: class} (empty if not measured), latest tone band 2."""
    b, fin = _buildings(rows)
    b["fid"] = np.arange(len(b), dtype=float)
    years = list(config.ORTHO_YEARS)
    o = pd.DataFrame({f"cls_{y}": [p.get(y) for p in photos] for y in years}, index=b.fid.astype(int))
    o["now"] = [p.get(years[-1]) for p in photos]
    o["tone"] = np.where(o.now.notna(), 2, 0).astype("uint8")
    o["first_reflective"] = [min([y for y, c in p.items() if c == "reflective"], default=np.nan) for p in photos]
    monkeypatch.setattr(materials, "ortho_classes", lambda: o)
    monkeypatch.setattr(materials, "opa_finish_per_building", lambda ext: fin.reindex(ext.index))
    return b, materials.assign(b, city_proper=box(0, 0, 1, 1))


def test_a_measured_white_roof_turns_white_before_the_first_photo_that_shows_it(monkeypatch):
    y0, y1, y2 = config.ORTHO_YEARS
    rows = [(1920.0, "row", 0, 9.0, "brick")] * 50
    _, m = _assign_with_photos(rows, [{y0: "other", y1: "reflective", y2: "reflective"}] * 50, monkeypatch)
    assert (m.roofnow == ROOF["reflective"]).all() and m.roof_obs.all()
    years = config.REFACE_YEAR0 + m.roofre.to_numpy().astype(int)
    assert (years >= y0).all() and (years <= y1).all()
    assert (m.roof != ROOF["reflective"]).all()   # today's surface never stands in for the roof of 1920
    assert (m.tone == 2).all()


def test_a_building_newer_than_the_first_photo_takes_the_next_photo_as_built(monkeypatch):
    y0, y1, y2 = config.ORTHO_YEARS
    rows = [(float(y0 + 2), "row", 0, 9.0, "brick")]
    _, m = _assign_with_photos(rows, [{y1: "dark", y2: "reflective"}], monkeypatch)
    assert m.roof[0] == ROOF["membrane_dark"] and m.roofnow[0] == ROOF["reflective"]
    assert y1 <= config.REFACE_YEAR0 + int(m.roofre[0]) <= y2


def test_pitched_roofs_read_red_as_tin_and_never_turn_white(monkeypatch):
    y0, y1, y2 = config.ORTHO_YEARS
    rows = [(1925.0, "detached", 0, 8.0, "stone"), (1925.0, "detached", 0, 8.0, "stone"), (1925.0, "row", 0, 8.0, "brick")]
    photos = [{y2: "red"}, {y2: "reflective"}, {}]
    _, m = _assign_with_photos(rows, photos, monkeypatch)
    assert m.roofnow[0] == ROOF["tin"]
    assert m.roofnow[1] in (ROOF["asphalt_shingle"], ROOF["slate"])
    assert not m.roof_obs[2] and m.tone[2] == 0   # not measured: the rule's class, no band


def test_a_sanborn_reading_sets_the_wall_it_was_built_with(monkeypatch):
    # three houses of 1890 the assessor records as brick, frame, and brick; the 1916 sheet reads frame, brick, stone
    b, fin = _buildings([(1890.0, "row", 0, 9.0, "brick"), (1890.0, "row", 0, 9.0, "frame"), (1890.0, "row", 0, 9.0, "brick")])
    b["fid"] = np.arange(3, dtype=float)
    sb = pd.DataFrame({"cls": ["frame", "brick", "stone"], "year": 1916}, index=[0, 1, 2])
    monkeypatch.setattr(materials, "sanborn_observations", lambda: sb)
    monkeypatch.setattr(materials, "ortho_classes", lambda: None)
    monkeypatch.setattr(materials, "opa_finish_per_building", lambda ext: fin.reindex(ext.index))
    m = materials.assign(b, city_proper=box(0, 0, 1, 1))
    assert m.wall[0] == WALL["frame"] and m.wallnow[0] == WALL["siding"]
    assert config.REFACE_YEAR0 + int(m.reface[0]) >= config.SIDING_FROM   # no siding before the siding years
    assert m.wall[1] in (WALL["brick_pressed"], WALL["brick_early"]) and m.wallnow[1] == m.wall[1] and m.reface[1] == 0
    assert m.wall[2] in (WALL["stone_schist"], WALL["stone_light"], WALL["brownstone"])
    assert m.sanborn.all() and (m.msrc == SRC["observed"]).all()
    materials.pack(m)   # every later surface is one the bundle can carry


def test_a_sanborn_reading_is_ignored_for_a_building_put_up_after_the_sheet(monkeypatch):
    b, fin = _buildings([(1925.0, "row", 0, 9.0, "brick")])
    b["fid"] = [0.0]
    monkeypatch.setattr(materials, "sanborn_observations", lambda: pd.DataFrame({"cls": ["frame"], "year": 1916}, index=[0]))
    monkeypatch.setattr(materials, "ortho_classes", lambda: None)
    monkeypatch.setattr(materials, "opa_finish_per_building", lambda ext: fin.reindex(ext.index))
    m = materials.assign(b, city_proper=box(0, 0, 1, 1))
    assert not m.sanborn[0] and m.wall[0] != WALL["frame"]


def test_a_tall_building_with_no_recorded_year_takes_no_glass_by_rule(monkeypatch):
    n = 60
    b, fin = _buildings([(2015.0, "tower", 0, 80.0, None)] * n)
    b["bin"], b["year"] = [str(9000000 + i) for i in range(n)], 2015.0
    monkeypatch.setattr(materials, "opa_finish_per_building", lambda ext: fin.reindex(ext.index))
    glass = materials.WALL["curtain_wall"]
    dated = materials.assign(b, city_proper=box(0, 0, 1, 1)).wall.to_numpy()
    b["year"] = np.nan
    undated = materials.assign(b, city_proper=box(0, 0, 1, 1)).wall.to_numpy()
    assert (dated == glass).any() and not (undated == glass).any()
    assert (undated[dated == glass] == materials.WALL[config.UNDATED_TALL_WALL]).all()
    assert (undated[dated != glass] == dated[dated != glass]).all()
    b["bin"] = [f"added:test:{i}" for i in range(n)]   # dated by its photograph
    assert (materials.assign(b, city_proper=box(0, 0, 1, 1)).wall.to_numpy() == dated).all()


def test_a_record_just_outside_its_house_still_gives_its_walls(monkeypatch):
    import geopandas as gpd
    from shapely.geometry import Point, box
    b = gpd.GeoDataFrame(geometry=[box(0, 0, 40, 40), box(100, 0, 140, 40), box(300, 0, 340, 40)], crs="EPSG:2272")
    pts = gpd.GeoSeries([Point(20, 47), Point(120, 20), Point(120, 45), Point(320, 80)], crs="EPSG:2272").to_crs(4326)
    monkeypatch.setattr(materials, "opa_exterior", lambda: pd.DataFrame(
        {"parcel_number": list("abcd"), "general_construction": ["E", "A", "E", "E"], "lng": pts.x, "lat": pts.y}))
    got = materials.opa_finish_per_building(b)
    assert got[0] == "stone"        # 7 ft outside the first house, and inside no other
    assert got[1] == "brick"        # a record inside the house stands before a stray one beside it
    assert pd.isna(got[2])          # 40 ft away: not this house's record


def test_an_outbuilding_takes_the_walls_of_the_one_detached_house_on_its_lot():
    lot = pd.Series(["a", "a", "b", "b", "c", "c", "c", "d", "d", None, None])
    kind = np.array(["detached", "unknown", "row", "unknown", "detached", "detached", "unknown", "detached", "unknown", "detached", "unknown"])
    rec = kind != "unknown"
    area = np.array([250, 70, 250, 70, 250, 250, 70, 50, 70, 250, 70], dtype=float)
    # with its house; a row house's; two houses on the lot; bigger than the house; no lot known
    assert materials.lot_house(lot, kind, rec, area).tolist() == [-1, 0] + [-1] * 9


def test_a_description_of_stone_outweighs_only_the_forms_default():
    code = pd.Series(["A", "A", "a ", "F", "C", "A"])
    text = pd.Series(["DET W/D GAR 3 STY STONE", "ROW 2 STY MASONRY", "S/D STONE", "DET STONE", "DET STONE", None])
    assert materials.record_finish(code, text).tolist() == ["stone", "brick", "stone", "stucco", "frame", "brick"]


def test_no_tall_old_building_is_clad_as_frame(monkeypatch):
    """A slip in the assessor's record put siding on the Franklin Institute and on schools and hospitals."""
    h, y = config.FRAME_TALL_M, config.FRAME_TALL_FROM
    rows = [(1932.0, k, 0, h + 7, "frame") for k in ("institutional", "industrial", "apartment", "unknown") for _ in range(20)]
    _, m = _assign(rows, monkeypatch)
    assert not m.wall.isin([WALL["frame"], WALL["siding"]]).any() and not m.wallnow.isin([WALL["frame"], WALL["siding"]]).any()
    # a low old house keeps its frame, and a new block as tall keeps its siding
    _, m = _assign([(1932.0, "row", 0, h - 8, "frame"), (y + 5.0, "apartment", 0, h + 2, "frame")], monkeypatch)
    assert list(m.wallnow) == [WALL["siding"], WALL["siding"]]
