import json

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import box

from pipeline import config, landmarks


def _parts(rows):
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=config.CRS_WORK)


def _buildings(rows):
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=config.CRS_WORK)


def test_standing_landmark_replaces_the_extant_building_it_is():
    parts = _parts([{"id": "x", "start": 1871.0, "end": config.FOREVER, "geometry": box(0, 0, 100, 100)}])
    b = _buildings([
        {"start": 1830.0, "end": config.FOREVER, "conf": 0, "tier": 0, "geometry": box(1, 1, 99, 99)},     # the landmark itself
        {"start": 1900.0, "end": config.FOREVER, "conf": 2, "tier": 0, "geometry": box(200, 0, 260, 50)},  # elsewhere
    ])
    out, adj = landmarks.apply_to_buildings(b, parts)
    assert adj.replaced == 1 and len(out) == 1 and out["start"].iat[0] == 1900.0


def test_nothing_else_stands_inside_a_demolished_landmark_during_its_life():
    parts = _parts([{"id": "shed", "start": 1893.0, "end": 1923.4, "geometry": box(0, 0, 100, 100)}])
    b = _buildings([
        {"start": 1860.0, "end": config.FOREVER, "conf": 0, "tier": 0, "geometry": box(50, 50, 60, 60)},   # no year: after 1923.4
        {"start": 1910.0, "end": config.FOREVER, "conf": 2, "tier": 0, "geometry": box(70, 70, 80, 80)},   # recorded: left, counted
        {"start": 1960.0, "end": config.FOREVER, "conf": 2, "tier": 0, "geometry": box(5, 60, 95, 95)},    # after the shed: untouched
    ])
    out, adj = landmarks.apply_to_buildings(b, parts)
    assert (adj.extant_delayed, adj.extant_conflicts, adj.replaced) == (1, 1, 0)
    assert len(out) == 3
    starts = sorted(zip(out["start"], out["end"]))
    assert (1923.4, config.FOREVER) in starts and (1960.0, config.FOREVER) in starts


def test_content_landmarks_have_consistent_footprints():
    errors, warnings = [], []
    landmarks.check(errors.append, warnings.append)
    assert errors == []


def test_city_hall_tower_is_staged_and_complete_by_1895():
    parts = landmarks.load_parts()
    tower = parts[parts["id"] == "city-hall-tower"]
    # the statue is raised boxes (bridge_block parts, drawn by pipeline/bridges.py), not in load_parts
    row = next(r for r in landmarks.load_rows() if r["id"] == "city-hall-tower")
    statue = [p for p in landmarks.read_parts(landmarks.footprint_path(row)) if p.get("form") == "bridge_block"]
    assert len(statue) > 10

    def height_at(year):
        alive = tower[(tower["start"] <= year) & (tower["end"] > year)]
        tops = [p["top"]["h"] for p in statue if p["start_year"] <= year < p["end_year"]]
        return max([alive["height_m"].max() if len(alive) else 0.0] + tops)

    assert height_at(1881) == 0.0
    assert 0 < height_at(1889) < height_at(1893) < height_at(1895)
    assert height_at(1895) == pytest.approx(548 * config.FT_TO_M, abs=0.1)


def test_check_reports_missing_file_and_inconsistent_years(tmp_path, monkeypatch):
    content, manual = tmp_path / "content", tmp_path / "data" / "manual"
    (manual / "landmarks").mkdir(parents=True)
    content.mkdir()
    feat = {"type": "Feature", "geometry": json.loads(json.dumps(box(-75.165, 39.952, -75.164, 39.953).__geo_interface__)),
            "properties": {"part": "base", "start_year": 1880, "end_year": 9999, "height_m": 10, "height_source": "x",
                           "footprint_method": "x", "position_error_m": 1, "confidence": 1, "status": "verified",
                           "sources": [{"title": "t", "url": "https://example.org"}]}}
    (manual / "landmarks" / "a.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [feat]}))
    (content / "landmarks.csv").write_text(
        "id,name,lon,lat,start_year,end_year,height_m,footprint_source,notes,source,status\n"
        "a,A,-75.1645,39.9525,1871,9999,10,manual:landmarks/a.geojson,,s,verified\n"
        "b,B,-75.1645,39.9525,1871,9999,10,manual:landmarks/missing.geojson,,s,verified\n")
    monkeypatch.setattr(landmarks, "CONTENT", content)
    monkeypatch.setattr(landmarks, "MANUAL", manual)
    errors, warnings = [], []
    landmarks.check(errors.append, warnings.append)
    assert any("a: start_year 1871.0 but its earliest part starts 1880.0" in e for e in errors)
    assert any("missing.geojson does not exist" in e for e in errors)


def _gable_setup(tmp_path, monkeypatch, parts):
    """A landmark `g` whose file holds `parts`: [(name, geometry in lon/lat, extra properties)]."""
    content, manual = tmp_path / "content", tmp_path / "data" / "manual"
    (manual / "landmarks").mkdir(parents=True)
    content.mkdir()
    feats = [{"type": "Feature", "geometry": geom.__geo_interface__,
              "properties": {"part": name, "start_year": 1900, "end_year": 9999, "height_m": 20, "height_source": "x",
                             "footprint_method": "x", "position_error_m": 1, "confidence": 1, "status": "verified",
                             "sources": [{"title": "t", "url": "https://example.org"}], **extra}}
             for name, geom, extra in parts]
    (manual / "landmarks" / "g.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    (content / "landmarks.csv").write_text(
        "id,name,lon,lat,start_year,end_year,height_m,footprint_source,notes,source,status\n"
        "g,G,-75.1645,39.9525,1900,9999,20,manual:landmarks/g.geojson,,s,verified\n")
    monkeypatch.setattr(landmarks, "CONTENT", content)
    monkeypatch.setattr(landmarks, "MANUAL", manual)


def test_gable_part_has_walls_to_the_eave_and_a_roof_to_the_ridge(tmp_path, monkeypatch):
    long_box = box(-75.1650, 39.9524, -75.1640, 39.9526)   # long east to west: the ridge runs that way
    _gable_setup(tmp_path, monkeypatch, [
        ("hall", long_box, {"form": "gable", "eave_m": 14}),
        ("wing", long_box, {"form": "gable", "eave_m": 14, "gable_ends": "none"}),
        ("tower", box(-75.1646, 39.9524, -75.1644, 39.9526), {"height_m": 30}),
    ])
    walls = landmarks.load_parts().set_index("part")["height_m"]
    assert walls["hall"] == 14 and walls["wing"] == 14 and walls["tower"] == 30
    rows = landmarks.roof_rows()
    hall = [r for r in rows if r["part"] == "hall"]
    assert [r["kind"] for r in hall] == ["slope", "slope", "gable", "gable"]
    assert [r["kind"] for r in rows if r["part"] == "wing"] == ["slope", "slope"]
    assert not [r for r in rows if r["part"] == "tower"]
    for r in hall:
        zs = [p[2] for p in r["polygon"]]
        assert min(zs) == 14 and max(zs) == 20
        assert sum(v * v for v in r["normal"]) == pytest.approx(1, abs=1e-3)
    for r in hall[:2]:
        assert r["normal"][2] > 0 and abs(r["normal"][0]) < 0.05   # slopes face up, and north or south
        ridge = [p for p in r["polygon"] if p[2] == 20]
        assert abs(ridge[0][0] - ridge[1][0]) > 50                    # the ridge runs the length of the hall
    errors = []
    landmarks.check(errors.append, lambda w: None)
    assert not errors


def test_check_rejects_a_gable_without_a_roof_or_a_rectangle(tmp_path, monkeypatch):
    ell = box(-75.1650, 39.9524, -75.1640, 39.9526).union(box(-75.1650, 39.9524, -75.1648, 39.9530))
    _gable_setup(tmp_path, monkeypatch, [
        ("flat", box(-75.1650, 39.9524, -75.1640, 39.9526), {"form": "gable", "eave_m": 20}),
        ("ell", ell, {"form": "gable", "eave_m": 14}),
        ("odd", box(-75.1650, 39.9524, -75.1640, 39.9526), {"form": "dome"}),
    ])
    errors = []
    landmarks.check(errors.append, lambda w: None)
    assert any("flat" in e and "eave_m" in e for e in errors)
    assert any("ell" in e and "rectangle" in e for e in errors)
    assert any("odd" in e and "form" in e for e in errors)


def test_a_platform_part_leaves_standing_buildings_alone():
    parts = _parts([{"id": "m", "start": 1928.0, "end": config.FOREVER, "ground": True, "geometry": box(0, 0, 200, 200)},
                    {"id": "m", "start": 1928.0, "end": config.FOREVER, "ground": False, "geometry": box(50, 50, 150, 150)}])
    b = _buildings([
        {"start": 1900.0, "end": config.FOREVER, "conf": 0, "tier": 0, "geometry": box(55, 55, 145, 145)},   # the landmark itself
        {"start": 1990.0, "end": config.FOREVER, "conf": 0, "tier": 0, "geometry": box(5, 5, 30, 30)},       # on the terrace: kept
    ])
    out, adj = landmarks.apply_to_buildings(b, parts)
    assert (adj.replaced, adj.extant_delayed, adj.extant_conflicts) == (1, 0, 0)
    assert sorted(zip(out["start"], out["end"])) == [(1990.0, config.FOREVER)]


def test_a_raised_part_keeps_its_base_and_check_rejects_a_bad_one(tmp_path, monkeypatch):
    b = box(-75.1650, 39.9524, -75.1640, 39.9526)
    _gable_setup(tmp_path, monkeypatch, [
        ("attic", b, {"base_m": 15, "base_source": "s"}),
        ("column", box(-75.1650, 39.9524, -75.1649, 39.9525), {"height_m": 15}),
    ])
    parts = landmarks.load_parts().set_index("part")
    assert parts.loc["attic", "base_m"] == 15 and parts.loc["column", "base_m"] == 0
    errors = []
    landmarks.check(errors.append, lambda w: None)
    assert not errors
    _gable_setup(tmp_path / "bad", monkeypatch, [
        ("high", b, {"base_m": 20, "base_source": "s"}),
        ("bare", b, {"base_m": 5}),
        ("roofed", b, {"base_m": 14, "base_source": "s", "form": "gable", "eave_m": 14}),
    ])
    errors = []
    landmarks.check(errors.append, lambda w: None)
    assert any("high" in e and "base_m" in e for e in errors)
    assert any("bare" in e and "base_source" in e for e in errors)
    assert any("roofed" in e and "base_m" in e for e in errors)


def test_hip_vault_and_loft_roofs_close_over_their_walls(tmp_path, monkeypatch):
    b = box(-75.1650, 39.9524, -75.1640, 39.9526)
    ring = list(b.exterior.coords)[:-1]
    w = {"bay_m": 3.0, "rows": 2, "width_m": 1.2, "height_m": 2.0, "basis": "a rule"}
    cx, cy = -75.1645, 39.9525
    top = [[cx + (x - cx) * 0.8, cy + (y - cy) * 0.8, 18.0 if x < cx else 20.0] for x, y in ring]
    _gable_setup(tmp_path, monkeypatch, [
        ("hip", b, {"form": "hip", "eave_m": 14, "windows": w}),
        ("vault", b, {"form": "vault", "eave_m": 14}),
        ("loft", b, {"form": "loft", "eave_m": 0, "top": top}),
    ])
    errors = []
    landmarks.check(errors.append, lambda m: None)
    assert not errors
    rows = landmarks.roof_rows()
    by = {p: [r for r in rows if r["part"] == p] for p in ("hip", "vault", "loft")}
    assert len(by["hip"]) == 4 and len(by["vault"]) == landmarks.VAULT_STRIPS + 2 and len(by["loft"]) == 10
    for r in rows:
        assert abs(np.linalg.norm(r["normal"]) - 1) < 1e-3
        assert r["normal"][2] > -0.2   # every face looks out or up
        # outward: away from the middle of the part
        c = np.mean([q[:2] for q in r["polygon"]], axis=0) - np.mean([q[:2] for s in rows for q in s["polygon"]], axis=0)
        assert r["kind"] == "slope" or np.dot(c, r["normal"][:2]) > 0
    assert max(q[2] for r in by["vault"] for q in r["polygon"]) == pytest.approx(20, abs=0.01)
    parts = landmarks.load_parts().set_index("part")
    assert parts.loc["loft", "height_m"] == 17.5 and parts.loc["loft"].geometry.area < parts.loc["hip"].geometry.area
    assert parts.loc["hip", "windows"] == (3.0, 2.0, 1.2, 2.0) and parts.loc["vault", "windows"] is None
    _gable_setup(tmp_path / "bad", monkeypatch, [("loft", b, {"form": "loft", "eave_m": 0, "top": top[:3]}),
                                                 ("win", b, {"windows": {**w, "width_m": 4.0}})])
    landmarks.check(errors.append, lambda m: None)
    assert any("loft" in e and "corner" in e for e in errors) and any("win" in e and "bays" in e for e in errors)


def test_tops_on_a_glass_vault_are_not_trees():
    from shapely.geometry import box
    from pipeline import treetops
    x, y = np.array([5.0, 50.0]), np.array([5.0, 5.0])
    assert list(treetops._in_glass_vault(x, y, [box(0, 0, 10, 10)])) == [True, False]
    assert not treetops._in_glass_vault(x, y, []).any()
    vaults = landmarks.vault_outlines()
    assert len(vaults) == 1
    c = vaults[0].centroid
    assert list(treetops._in_glass_vault(np.array([c.x, c.x + 500]), np.array([c.y, c.y]))) == [True, False]


def test_sourced_walls_have_known_classes_and_sources():
    from pipeline import materials
    assert {r["bin"] for r in materials.sourced_walls()} >= {"1546639", "1364807"}


def test_a_sourced_tone_reaches_only_todays_building():
    from pipeline import materials
    row = next(r for r in materials.sourced_walls() if r["bin"] == "1452451")      # The Murano
    bins, tier = np.array(["1", "1452451", "1452451", "1546639"], dtype=object), np.array([0, 0, 2, 0])   # the last has a class and no tone
    assert materials.sourced_tones(bins, tier) == {1: [*row["tone"], 0, 0, 0, 0.0]}


def test_a_sourced_top_colours_the_parts_from_its_height():
    import numpy as np
    from pipeline import materials
    top = next(r for r in materials.sourced_walls() if r["bin"] == "1408085")["top"]      # the Cathedral Basilica's dome
    bins = np.array(["1408085", "1408085", "1408085", "1546639"], dtype=object)
    height = np.array([28.0, top["from_m"], 60.0, 60.0])
    assert materials.sourced_tops(bins, np.array([0, 0, 2, 0]), height) == {1: [*top["tone"], 0]}     # the drum's walls stay
    assert materials.sourced_tops(bins, np.array([0, 0, 0, 0]), height)[2] == [*top["tone"], 1]


def test_gable_faces_reach_the_ridge_and_face_outward():
    # a 10 x 4 m house (scene metres are converted from lon/lat; build it in lon/lat near the origin)
    import numpy as np
    from shapely.geometry import Polygon
    from pipeline import landmarks
    from pipeline.binio import scene_to_lonlat
    x = np.array([0, 10, 10, 0, 0.0]); y = np.array([0, 0, 4, 4, 0.0])
    lon, lat = scene_to_lonlat(x, y)
    faces = landmarks.gable_faces(Polygon(zip(lon, lat)), eave=1.0, ridge=2.5)
    assert len(faces) == 4
    zs = [p[2] for pts, _ in faces for p in pts]
    assert min(zs) == 1.0 and max(zs) == 2.5
    slopes = [n for _, n in faces[:2]]
    assert all(n[2] > 0 for n in slopes)                      # the slopes face up
    assert abs(slopes[0][0] + slopes[1][0]) < 1e-9            # and away from each other
    ends = [n for _, n in faces[2:]]
    assert all(abs(n[2]) < 1e-9 for n in ends)                # the gable ends are vertical


def test_built_is_years_as_the_card_shows_them():
    for text in ("", "1824", "1732 to 1753", "1867, rebuilt 1915", "1907, rebuilt 1987 to 2000"):
        assert landmarks.BUILT.fullmatch(text), text
    for text in ("c. 1824", "1732-1753", "1732 to", "1902.5"):
        assert not landmarks.BUILT.fullmatch(text), text
    rows = {r["id"]: r for r in landmarks.load_rows()}
    assert all("built" in r for r in rows.values())
    assert [i for i, r in rows.items() if not r["built"]] == ["centre-square", "three-penn-center"]
