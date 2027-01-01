"""pipeline/geom.py ring_triangles: each ring's roof triangles, local to the ring, for the page to hand to deck.gl
(DESIGN.md 14.1); and the trim of features gone before 2026 keeps the kept rings' triangles (pipeline/trim.py)."""
import numpy as np

from pipeline.geom import ring_triangles, triangle_arrays
from pipeline.trim import drop_gone

# a closed square (5 vertices), a closed L (7), and a degenerate ring (2)
SQUARE = [(0, 0), (10, 0), (10, 10), (0, 10), (0, 0)]
ELL = [(0, 0), (20, 0), (20, 5), (5, 5), (5, 20), (0, 20), (0, 0)]
LINE = [(0, 0), (1, 1)]


def _layer():
    rings = [SQUARE, ELL, LINE]
    pos = np.array([p for r in rings for p in r], dtype="float32").reshape(-1)
    si = np.r_[0, np.cumsum([len(r) for r in rings])].astype("uint32")
    return rings, pos, si


def _area(xy, tri):
    t = xy[tri.reshape(-1, 3)]
    u, v = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    return float(np.abs(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]).sum() / 2)


def test_triangles_cover_each_ring_with_local_indices():
    rings, pos, si = _layer()
    tri, count = ring_triangles(pos, si, 0.1)
    assert tri.dtype == np.uint16 and count.dtype == np.uint16
    assert count.tolist() == [6, 12, 0]
    off = np.r_[0, np.cumsum(count.astype(int))]
    for k, (r, area) in enumerate(zip(rings[:2], [100.0, 175.0])):
        t = tri[off[k]:off[k + 1]]
        assert t.max() < len(r)                       # local to the ring
        assert abs(_area(np.array(r, dtype=float), t) - area) < 1e-6


def test_trim_keeps_the_kept_rings_triangles():
    _, pos, si = _layer()
    end = np.array([1e9, 1950, 1e9], dtype="float32")
    arrays = {"positions": (pos, 2, 0.1), "startIndices": (si, 1), "end": (end, 1), **triangle_arrays(pos, si, 0.1)}
    n, a = drop_gone("water", 3, arrays)
    assert n == 2
    assert a["triangleCount"][0].tolist() == [6, 0]
    assert a["triangles"][0].tolist() == arrays["triangles"][0][:6].tolist()
    assert a["positions"][2:] == (0.1,)
