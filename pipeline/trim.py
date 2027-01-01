"""Features that end before the scene's first year leave the bundle.

The page's clock starts at 2026, so a feature whose end year is before `config.TRIM_BEFORE` is never drawn. The margin
under 2026 covers the fade past an end: buildings fade over `fadeYears` (1.5 years, `app/src/main.ts`) and water over
twice that (`waterFilterValues` in `app/src/scene/layers.ts`), so a feature that ends after TRIM_BEFORE may still show
at 2026 and is kept.

- The layers in `config.TRIM_LAYERS` (water, shoreline, streams, wharves) are trimmed as they are written
  (`binio.write_layer` calls `drop_gone`): nothing refers to their features by place.
- Buildings and landmark parts are dropped in `export.export_buildings` before their arrays are built, since the
  stadium seats and the building card refer to buildings by place.
- Rail is dropped in `network.export_rail` before its paths are built, since the terrain profiles and the viaducts'
  deck heights refer to its paths by place.
"""
from __future__ import annotations

import numpy as np

from . import config


def drop_gone(name: str, count: int, arrays: dict[str, tuple]) -> tuple[int, dict[str, tuple]]:
    """The layer's features whose `end` is at or after config.TRIM_BEFORE, with every per-feature and per-vertex array
    (and the triangles of a ring layer) cut to match. `arrays` as `binio.write_layer` takes them."""
    end = np.asarray(arrays["end"][0])
    keep = np.flatnonzero(end >= config.TRIM_BEFORE)
    if len(keep) == count:
        return count, arrays
    kept = np.zeros(count, dtype=bool)
    kept[keep] = True
    si = arrays.get("startIndices")
    nv = None
    if si is not None:
        starts = np.asarray(si[0]).astype("int64")
        nv = int(starts[-1])
        lens = np.diff(starts)
        vkeep = np.repeat(kept, lens)
    out = {}
    for k, (v, size, *rest) in arrays.items():
        v = np.asarray(v)
        els = v.size // size
        if k == "startIndices":
            v = np.r_[0, np.cumsum(lens[keep])].astype(v.dtype)
        elif k == "triangles":   # per triangle corner, local to its ring (pipeline/geom.py ring_triangles)
            v = v.reshape(-1, size)[np.repeat(kept, np.asarray(arrays["triangleCount"][0], dtype=np.int64))].reshape(-1)
        elif els == count:
            v = v.reshape(-1, size)[keep].reshape(-1)
        elif nv is not None and els == nv:
            v = v.reshape(-1, size)[vkeep].reshape(-1)
        else:
            raise ValueError(f"trim: {name}.{k} has {els} elements, neither the layer's {count} features nor {nv} vertices")
        out[k] = (np.ascontiguousarray(v), size, *rest)
    print(f"  {name}: {count:,} -> {len(keep):,} features (ended before {config.TRIM_BEFORE:g} dropped)")
    return len(keep), out
