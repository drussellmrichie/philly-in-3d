"""The smaller stored forms of a scene layer (binio's module docstring): each comes back as it was given, or within half
its step, and reading then writing again changes nothing."""
import json
from fnmatch import fnmatch

import numpy as np
import pytest

from pipeline import binio, config
from pipeline.mesh_layers import to_mesh


def _spec(d, name):
    return json.loads((d / f"{name}.json").read_text())


def _rings(n=300, seed=2):
    """Closed rings of 4 to 9 vertices in whole tenths of a metre."""
    rng = np.random.default_rng(seed)
    out, starts = [], [0]
    for _ in range(n):
        r = np.round(rng.uniform(-9000, 9000, 2) + rng.uniform(-20, 20, (rng.integers(3, 9), 2)), 1)
        out.append(np.vstack([r, r[:1]])); starts.append(starts[-1] + len(r) + 1)
    return np.concatenate(out).astype("float32").reshape(-1), np.array(starts, "uint32")


def test_closed_rings_leave_out_their_last_vertex(tmp_path):
    pos, starts = _rings()
    binio.write_layer(tmp_path, "t", len(starts) - 1, {"positions": (pos, 2, 0.1), "startIndices": (starts, 1)})
    s = _spec(tmp_path, "t")["arrays"]
    assert s["positions"]["closed"] and s["positions"]["length"] == pos.size and s["startIndices"]["codec"] == "delta-varint"
    m, a = binio.read_layer(tmp_path, "t")
    assert np.array_equal(a["startIndices"], starts) and a["startIndices"].dtype == np.uint32
    assert np.allclose(a["positions"], pos, atol=1e-3)
    xy = a["positions"].reshape(-1, 2)
    assert np.array_equal(xy[starts[:-1]], xy[starts[1:] - 1])
    with pytest.raises(ValueError, match="startIndices"):
        binio.read_array(tmp_path, m["arrays"]["positions"])


def test_an_open_ring_keeps_every_vertex(tmp_path):
    pos, starts = _rings()
    pos = pos.copy(); pos[-2] += 5
    binio.write_layer(tmp_path, "t", len(starts) - 1, {"positions": (pos, 2, 0.1), "startIndices": (starts, 1)})
    assert "closed" not in _spec(tmp_path, "t")["arrays"]["positions"]
    assert np.allclose(binio.read_layer(tmp_path, "t")[1]["positions"], pos, atol=1e-3)


@pytest.mark.parametrize("distinct,width", [(3, 1), (256, 1), (257, 2), (65536, 2)])
def test_table_is_lossless(tmp_path, monkeypatch, distinct, width):
    monkeypatch.setattr(config, "SCENE_TABLES", {"t": ("height",)})
    v = np.random.default_rng(1).permutation(np.repeat(np.arange(distinct) * 0.37, 2)).astype("float32")
    v[v == v.max()] = np.inf
    binio.write_layer(tmp_path, "t", len(v), {"height": (v, 1)})
    assert _spec(tmp_path, "t")["arrays"]["height"]["values"] == distinct
    assert (tmp_path / "t.height.bin").stat().st_size == distinct * 4 + len(v) * width
    assert np.array_equal(binio.read_layer(tmp_path, "t")[1]["height"], v)


def test_table_of_too_many_values_is_stored_as_it_is(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "SCENE_TABLES", {"t": ("height",)})
    v = np.arange(70000, dtype="float32")
    binio.write_layer(tmp_path, "t", len(v), {"height": (v, 1)})
    assert "codec" not in _spec(tmp_path, "t")["arrays"]["height"]
    assert np.array_equal(binio.read_layer(tmp_path, "t")[1]["height"], v)


def test_building_years_keep_their_whole_and_half_years(tmp_path):
    v = np.r_[np.random.default_rng(3).uniform(1690, 2034, 20000), 1925.9999, 1926, 2024.5, 1899.99].astype("float32")
    binio.write_layer(tmp_path, "buildings", len(v), {"start": (v, 1)})
    got = binio.read_layer(tmp_path, "buildings")[1]["start"]
    assert (got <= v).all() and (v - got).max() <= 1 / 128
    assert np.array_equal(np.floor(got), np.floor(v)) and np.array_equal(np.floor(got * 2), np.floor(v * 2))
    assert np.array_equal(got[v * 2 == np.round(v * 2)], v[v * 2 == np.round(v * 2)])


def test_heights_keep_the_draped_mark_and_the_tunnel_offset(tmp_path):
    v = np.array([-9999, 12.345, -9999, -20000 + 3.25, 0, 135.7], "float32")
    pos = np.zeros(12, "float32") + np.repeat(np.arange(6), 2)
    binio.write_layer(tmp_path, "terrain_profiles", 1, {"positions": (pos.astype("float32"), 2), "startIndices": (np.array([0, 6], "uint32"), 1), "tgz": (v, 1)})
    got = binio.read_layer(tmp_path, "terrain_profiles")[1]["tgz"]
    assert (got[[0, 2]] == -9999).all() and np.abs(got - v).max() <= 0.0051


# --- meshes -----------------------------------------------------------------------------------------------------------

def _soup(n=40, seed=5):
    """Two sheets of n x n squares cut in triangles, the second over part of the first with another value."""
    tris, val, shore = [], [], []
    for sheet, (ox, v) in enumerate(((0, 1), (55, 2))):
        for i in range(n):
            for j in range(n):
                x, y = ox + i * 20.0, j * 20.0
                for t in (((x, y), (x + 20, y), (x + 20, y + 20)), ((x, y), (x, y + 20), (x + 20, y + 20))):
                    tris.append([*t, t[0]]); val.append(v); shore.append([int(p[1]) % 7 for p in (*t, t[0])])
    pos = np.array(tris, "float32")
    k = len(tris)
    return k, {"positions": (pos.reshape(-1), 2), "startIndices": ((np.arange(k + 1) * 4).astype("uint32"), 1),
               "start": (np.array(val, "float32"), 1), "shore": (np.array(shore, "uint8").reshape(-1), 1)}


def _tri_rows(a):
    """A layer's triangles as sorted rows: corners (in any order), each with its shore, and the value."""
    p, s = np.round(a["positions"].reshape(-1, 4, 2)[:, :3] / 0.05).astype(int), a["shore"].reshape(-1, 4)[:, :3]
    return sorted((float(v), *sorted((int(x), int(y), int(q)) for (x, y), q in zip(c, r))) for c, r, v in zip(p, s, a["start"]))


def test_mesh_gives_the_same_triangles_back(tmp_path):
    n, arrays = _soup()
    binio.write_layer(tmp_path, "water", n, {**arrays, "end": (np.full(n, 9999, "float32"), 1)})
    man = _spec(tmp_path, "water")
    assert man["mesh"] == {"triangles": n, "vertex": ["shore"]} and man["count"] < n / 10
    assert man["arrays"]["positions"]["length"] < arrays["positions"][0].size / 3
    assert "codec" not in man["arrays"]["positions"]
    m, a = binio.read_layer(tmp_path, "water")
    assert m["count"] == n and "mesh" not in m and len(a["startIndices"]) == n + 1 and "indices" not in m["arrays"]
    assert _tri_rows(a) == _tri_rows({k: v[0] for k, v in arrays.items()})
    # read and written again, the files are the same
    first = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    binio.write_layer(tmp_path, "water", m["count"], {k: (v, m["arrays"][k]["size"]) for k, v in a.items()})
    assert first == {p.name: p.read_bytes() for p in tmp_path.iterdir()}


def test_mesh_keeps_the_order_of_what_overlaps():
    n, arrays = _soup()
    runs, m = to_mesh(n, arrays, 0.05, 256)
    assert (np.diff(m["start"]) >= 0).all() and set(m["start"]) == {1, 2}   # the sheet over the other is still drawn after it
    # each run's triangles use its own vertices, and turn counterclockwise
    idx, st, xy = m["indices"].reshape(-1, 3).astype(int), m["startIndices"].astype(int), m["positions"].reshape(-1, 2)
    run = np.searchsorted(st, idx, side="right") - 1
    assert (run == run[:, :1]).all() and (np.diff(run[:, 0]) >= 0).all() and run.max() == runs - 1
    a, b, c = (xy[idx[:, k]] for k in range(3))
    assert (((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]) > 0).all()
    # and lie in one tile of the grid, by their middles
    tile = np.floor((a + b + c) / 3 / 256)
    assert all(len(np.unique(tile[run[:, 0] == r], axis=0)) == 1 for r in range(runs))


def test_mesh_drops_triangles_with_no_area_and_refuses_polygons():
    n, arrays = _soup(3)
    pos = arrays["positions"][0].copy(); pos[:8] = [0, 0, 0.01, 0, 0.01, 0.01, 0, 0]
    _, m = to_mesh(n, {**arrays, "positions": (pos, 2)}, 0.05, 256)
    assert len(m["indices"]) == (n - 1) * 3
    with pytest.raises(ValueError, match="4 vertices"):
        to_mesh(1, {"positions": (np.zeros(10, "float32"), 2), "startIndices": (np.array([0, 5], "uint32"), 1)}, 0.05, 256)


def test_sorted_mesh_keeps_each_stretch_whole():
    tris = [[[x, 0], [x + 1, 0], [x, 1], [x, 0]] for x in (900.0, 901.0, 10.0, 11.0, 905.0)]
    ang = np.array([1, 1, 2, 2, 3], "float32")
    arrays = {"positions": (np.array(tris, "float32").reshape(-1), 2), "startIndices": ((np.arange(6) * 4).astype("uint32"), 1), "angle": (ang, 1)}
    runs, m = to_mesh(5, arrays, 0.05, 256, True)
    assert runs == 3 and m["angle"].tolist() == [2, 1, 3]


def test_an_empty_mesh_layer(tmp_path):
    e = np.zeros(0, "float32")
    binio.write_layer(tmp_path, "parks", 0, {"positions": (e, 2), "startIndices": (np.zeros(1, "uint32"), 1), "start": (e, 1), "end": (e, 1)})
    m, a = binio.read_layer(tmp_path, "parks")
    assert m["count"] == 0 and a["positions"].size == 0 and a["startIndices"].tolist() == [0]


def test_reads_the_older_format(tmp_path):
    pos, starts = _rings(5)
    pos.tofile(tmp_path / "o.positions.bin"); starts.tofile(tmp_path / "o.startIndices.bin")
    (tmp_path / "o.json").write_text(json.dumps({"count": 5, "meta": {}, "arrays": {
        "positions": {"file": "o.positions.bin", "dtype": "float32", "size": 2, "length": pos.size},
        "startIndices": {"file": "o.startIndices.bin", "dtype": "uint32", "size": 1, "length": 6}}}))
    _, a = binio.read_layer(tmp_path, "o")
    assert np.array_equal(a["positions"], pos) and np.array_equal(a["startIndices"], starts)


def test_outlines_the_page_triangulates_keep_their_vertices():
    """A quantized outline can cross itself and be filled wrongly (a Navy Yard pier)."""
    for name in ("wharves", "entrances", "bridges", "land"):
        assert not [p for p, by in config.SCENE_STEPS.items() if fnmatch(name, p) and "positions" in by]


def test_what_bridges_are_built_from_is_exact(tmp_path):
    """The page's rules for a pier or a span are thresholds, which rounding tips (config.SCENE_EXACT_STRUCTURES)."""
    rng = np.random.default_rng(4)
    pos, z, w = (rng.uniform(-20000, 20000, k).astype("float32") for k in (12, 6, 6))
    for name in ("roads", "rail", "terrain_profiles", "footbridges"):
        given = {"positions": (pos, 2), "startIndices": (np.array([0, 6], "uint32"), 1), "tgz": (z, 1), "tgo": (z, 1), "width": (w, 1), "walk": (w, 1)}
        binio.write_layer(tmp_path, name, 1, given)
        assert all(np.array_equal(binio.read_layer(tmp_path, name)[1][k], v) for k, (v, _) in given.items())


def test_a_mesh_with_no_step_keeps_every_corner_bit_for_bit():
    n, arrays = _soup(6)
    p = np.unique(arrays["positions"][0].reshape(-1, 2), axis=0, return_inverse=True)
    moved = (p[0] + np.random.default_rng(6).uniform(-3, 3, p[0].shape)).astype("float32")[p[1].reshape(-1)]
    runs, m = to_mesh(n, {**arrays, "positions": (moved.reshape(-1), 2)}, None, 256)
    got = m["positions"].reshape(-1, 2)[m["indices"]].reshape(-1, 6)
    rows = lambda t: sorted(tuple(sorted(map(tuple, r.reshape(3, 2).tolist()))) for r in t)
    assert m["positions"].dtype == np.float32 and len(m["positions"]) < moved.size / 3
    assert rows(got) == rows(moved.reshape(-1, 4, 2)[:, :3].reshape(-1, 6))
