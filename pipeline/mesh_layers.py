"""Flat layers of triangles stored as one indexed mesh (pipeline/binio.py, "Meshes"; config.SCENE_MESH).

The steps that make these layers give their triangles as 4-vertex closed polygons, each with its own copy of every
corner. A corner is shared by three to five triangles, so the file holds each once and the triangles as indices.

`to_mesh` groups the triangles into runs, the objects the page draws: consecutive triangles in the layer's own order
that carry the same values (dates, kind, angle), split by a grid of `tile` metres. The layer's order is kept between
stretches of different values, since they overlap (a pitch on a lawn, one year's river over another's) and the later
one is drawn on top; within a stretch the triangles look the same whatever their order, so they go in the tiles'
order, near ones together. Corners are shared within a run where their position (quantized, but for a layer with no step) and per-vertex values are equal.
A triangle with no area once quantized is left out: it draws nothing. A layer whose features do not lie over each other
(`sorted`) has its whole stretches put in the tiles' order instead, unsplit: today's parking lots, each its own stretch.

`to_triangles` is the way back, to what the layer's step gave (positions quantized, those empty triangles gone, the
order within a stretch changed), so a step that reads a layer finds polygons as before.
"""
from __future__ import annotations

import numpy as np


def _morton(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Interleaved bits of two small non-negative integers: near tiles get near keys."""
    k = np.zeros(len(x), dtype="int64")
    for b in range(16):
        k |= ((x >> b) & 1) << (2 * b) | ((y >> b) & 1) << (2 * b + 1)
    return k


def _runs(change: np.ndarray) -> np.ndarray:
    """Row -> its stretch, from a flag per row but the first that it differs from the row before."""
    return np.r_[0, np.cumsum(change)].astype("int64")


def to_mesh(count: int, arrays: dict[str, tuple], step: float | None, tile: float,
            whole: bool = False) -> tuple[int, dict[str, np.ndarray]]:
    """(runs, arrays): `positions` and any per-vertex array one per shared vertex, `startIndices` each run's first
    vertex, `indices` three per triangle, every other array one per run. `arrays` as `binio.write_layer` takes them,
    without the steps. `step` None: the positions as they are. `whole`: sort the stretches by tile instead of splitting them by it."""
    pos, starts = np.asarray(arrays["positions"][0], dtype="float64").reshape(-1, 2), np.asarray(arrays["startIndices"][0])
    if len(starts) != count + 1 or (np.diff(starts.astype("int64")) != 4).any():
        raise ValueError("a mesh layer's polygons must all be triangles of 4 vertices, the last closing the ring")
    per_tri, per_vert = {}, {}
    for k, (v, size) in arrays.items():
        if k in ("positions", "startIndices"):
            continue
        v = np.asarray(v).reshape(-1, size)
        if len(v) not in (count, len(pos)):
            raise ValueError(f"mesh: {k} has {len(v)} rows, neither the {count} triangles nor their {len(pos)} vertices")
        (per_tri if len(v) == count else per_vert)[k] = v
    q = (pos if step is None else np.round(pos / step).astype("int64")).reshape(-1, 4, 2)[:, :3]
    step = 1 if step is None else step
    e1, e2 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
    area = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
    # which stretch of equal values each triangle is in, in the layer's order
    change = np.zeros(max(count - 1, 0), dtype=bool)
    for v in per_tri.values():
        change |= (v[1:] != v[:-1]).any(axis=1)
    stretch = _runs(change)[:count]
    mid = q.mean(axis=1) * step
    if whole and count:
        n = np.bincount(stretch)
        mid = np.column_stack([np.bincount(stretch, mid[:, k]) / n for k in (0, 1)])[stretch]
    c = np.floor(mid / tile).astype("int64")
    tk = _morton(c[:, 0] - c[:, 0].min(), c[:, 1] - c[:, 1].min()) if count else np.zeros(0, dtype="int64")
    order = np.lexsort((stretch, tk) if whole else (tk, stretch))   # stable: the layer's order within a tile
    order = order[area[order] != 0]
    s, t = stretch[order], tk[order]
    run = _runs((s[1:] != s[:-1]) | (t[1:] != t[:-1])) if len(order) else np.zeros(0, dtype="int64")
    # every triangle counterclockwise, as deck.gl's tesselator leaves it
    corner = np.where((area[order] > 0)[:, None], [[0, 1, 2]], [[0, 2, 1]])
    at = (order[:, None] * 4 + corner).reshape(-1)          # the corner's row in the per-vertex arrays
    keys = [np.repeat(run, 3), *q.reshape(-1, 2)[(order[:, None] * 3 + corner).reshape(-1)].T]
    for v in per_vert.values():
        keys += list(v[at].T)
    # a vertex per distinct key, numbered by first use
    o = np.lexsort(keys[::-1])
    new = np.ones(len(o), dtype=bool)
    if len(o):
        new[1:] = np.any([k[o][1:] != k[o][:-1] for k in keys], axis=0)
    first = o[new]                                          # lexsort is stable: the key's first corner in the stream
    rank = np.empty(len(first), dtype="int64")
    by_use = np.argsort(first)
    rank[by_use] = np.arange(len(first))
    idx = np.empty(len(o), dtype="int64")
    idx[o] = rank[np.cumsum(new) - 1]
    src = first[by_use]
    n = int(run[-1]) + 1 if len(run) else 0
    out = {"positions": (np.column_stack([keys[1][src], keys[2][src]]) * step).astype("float32").reshape(-1),
           "startIndices": np.r_[0, np.cumsum(np.bincount(keys[0][src], minlength=n))].astype("uint32"),
           "indices": idx.astype("uint32")}
    head = order[np.flatnonzero(np.r_[True, run[1:] != run[:-1]])] if n else order
    out.update({k: v[head].reshape(-1) for k, v in per_tri.items()})
    out.update({k: v[at[src]].reshape(-1) for k, v in per_vert.items()})
    return n, out


def to_triangles(arrays: dict[str, np.ndarray], sizes: dict[str, int], vertex: list[str]) -> tuple[int, dict[str, np.ndarray]]:
    """The mesh's triangles as 4-vertex closed polygons again, with their run's values: (triangles, arrays). `vertex`:
    the per-vertex arrays besides the positions."""
    idx = arrays["indices"].reshape(-1, 3).astype("int64")
    run = np.searchsorted(arrays["startIndices"].astype("int64"), idx[:, 0], side="right") - 1
    corner = idx[:, [0, 1, 2, 0]].reshape(-1)
    out = {}
    for k, v in arrays.items():
        if k == "startIndices":
            out[k] = (np.arange(len(idx) + 1) * 4).astype("uint32")
        elif k != "indices":
            out[k] = v.reshape(-1, sizes[k])[corner if k == "positions" or k in vertex else run].reshape(-1)
    return len(idx), out
