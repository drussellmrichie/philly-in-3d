"""Write scene layers as flat typed-array binaries plus a JSON manifest.

Format (one layer = one JSON file + N .bin files):
  <name>.json: {"format": 2, "count": n, "arrays": {"<attr>": {"file": "...", "dtype": "float32", "size": k, "length": L}}, "meta": {...}}
The app reads each .bin with fetch() into the matching TypedArray. No Arrow dependency on either side.
An array larger than config.SCENE_FILE_MAX_BYTES (the static host's per-file cap) is written as consecutive parts,
<name>.<attr>.<i>.bin, listed in order under "parts" in place of "file"; readers join them (`read_array`, app/src/load.ts).
An array given with a step (`write_layer` arrays value `(arr, size, step)`) is stored quantized: each value rounded to
whole steps, each element minus the one before it per component, zigzag-mapped and written as LEB128 varints
(`"codec": "delta-varint"`, `"step"`; `dtype` and `length` stay those of the decoded array). Readers join the files
before decoding, so parts may split a varint anywhere.

`write_layer` stores these smaller than their bytes, for a first visit's download (reports/export_bytes.md); `read_layer`
and the page's load worker (app/src/load_decode.ts) give the arrays back as they were, so nothing else knows of it:
- `startIndices`: delta-varint with step 1, which is each polygon's vertex count.
- The arrays config.SCENE_STEPS names: delta-varint with the step given there, or, for years (`"floor"`), each value
  rounded down to a step that is a power of two, so its whole year and its order among whole and half years stay.
- The arrays config.SCENE_TABLES names: `"codec": "table"`, the distinct values (`"values"` of them, in `dtype`), then
  each element's place among them in one byte, or two where there are over 256. Lossless; as they are where over 65,536.
- Quantized positions of a layer whose every ring ends on its first vertex: that vertex is left out (`"closed": true`),
  and put back from `startIndices`.

Meshes: a layer in config.SCENE_MESH, made of triangles as 4-vertex closed polygons, is stored as an indexed mesh
(pipeline/mesh_layers.py): `count` and `startIndices` are of its runs, consecutive triangles with the same values in one
tile; `indices` (three per triangle) are of the layer's vertices, which the triangles of a run share; `"mesh"` holds the
triangles' count and the names of the per-vertex arrays. The page draws the mesh; `read_layer` gives the triangles back
as polygons.

`"format"` (config.SCENE_FORMAT) is the version of all this: the page refuses a layer of another format, with an error
that says to export again. `read_layer` reads the older one too, and tools/reencode_scene.py rewrites a scene on disk.
Coordinates are meters east/north of config.SCENE_ORIGIN (deck.gl COORDINATE_SYSTEM.METER_OFFSETS).
"""
from __future__ import annotations

import json
import math
from fnmatch import fnmatch
from pathlib import Path

import numpy as np

from . import config
from .mesh_layers import to_mesh, to_triangles

# lists in the buildings layer's meta whose rows begin with a polygon's index (pipeline/export.py); what cuts the layer
# renumbers them (pipeline/sample.py; on the page app/src/scene/tiles.ts, the same list)
INDEXED_META = {"anchors", "landmark_base", "landmark_windows", "surveyed_walls", "sourced_tops"}

_DTYPES = {
    np.dtype("float32"): "float32", np.dtype("float64"): "float64",
    np.dtype("uint8"): "uint8", np.dtype("uint16"): "uint16", np.dtype("uint32"): "uint32",
    np.dtype("int32"): "int32",
}

# Local meter offsets. deck.gl METER_OFFSETS uses the same linear approximation around the origin.
_M_PER_DEG_LAT = 111_319.49
_M_PER_DEG_LON = _M_PER_DEG_LAT * math.cos(math.radians(config.SCENE_ORIGIN_LAT))


def lonlat_to_scene(lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    x = (np.asarray(lon, dtype="float64") - config.SCENE_ORIGIN_LON) * _M_PER_DEG_LON
    y = (np.asarray(lat, dtype="float64") - config.SCENE_ORIGIN_LAT) * _M_PER_DEG_LAT
    return x, y


def scene_to_lonlat(x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    return (np.asarray(x) / _M_PER_DEG_LON + config.SCENE_ORIGIN_LON,
            np.asarray(y) / _M_PER_DEG_LAT + config.SCENE_ORIGIN_LAT)


def encode_delta_varint(arr: np.ndarray, size: int, step: float) -> bytes:
    """Values rounded to whole `step`s, each element minus the one before per component, zigzag, LEB128 varints."""
    q = np.round(np.asarray(arr, dtype="float64").reshape(-1, size) / step).astype("int64")
    d = np.diff(q, axis=0, prepend=np.zeros((1, size), dtype="int64")).reshape(-1)
    if d.size and np.abs(d).max() >= 2 ** 31:
        raise ValueError("delta-varint: a step of the quantized values does not fit 32 bits")
    z = ((d << 1) ^ (d >> 63)).astype("uint64")
    nb = 1 + sum((z >= (1 << (7 * k))).astype("int64") for k in range(1, 5))   # bytes per value, 1..5
    at = np.cumsum(nb) - nb
    out = np.zeros(int(nb.sum()), dtype="uint8")
    for k in range(5):
        m = nb > k
        out[at[m] + k] = ((z[m] >> np.uint64(7 * k)) & np.uint64(0x7F)).astype("uint8") | np.where(nb[m] > k + 1, 0x80, 0).astype("uint8")
    return out.tobytes()


def decode_delta_varint(data: bytes, size: int, step: float, dtype: str = "float32") -> np.ndarray:
    """The inverse of encode_delta_varint, as the app decodes it (app/src/load.ts deltaVarint): the running sum of
    whole steps times `step` in float64, then cast to `dtype`."""
    b = np.frombuffer(data, dtype="uint8")
    if not b.size:
        return np.zeros(0, dtype=dtype)
    end = b < 0x80
    first = np.r_[True, end[:-1]]
    idx = np.cumsum(first) - 1
    within = np.arange(b.size) - np.flatnonzero(first)[idx]
    z = np.zeros(int(idx[-1]) + 1, dtype="uint64")
    np.bitwise_or.at(z, idx, (b & 0x7F).astype("uint64") << (7 * within).astype("uint64"))
    d = (z >> np.uint64(1)).astype("int64") ^ -(z & np.uint64(1)).astype("int64")
    q = np.cumsum(d.reshape(-1, size), axis=0)
    return (q.astype("float64") * step).astype(dtype).reshape(-1)


def encode_table(arr: np.ndarray) -> tuple[bytes, int] | None:
    """(the distinct values, then each element's place among them; how many distinct values), or None for more of them
    than two bytes number."""
    values, at = np.unique(arr, return_inverse=True)
    if len(values) > 65536:
        return None
    return values.tobytes() + at.reshape(-1).astype("uint8" if len(values) <= 256 else "uint16").tobytes(), len(values)


def _named(table: dict[str, dict | tuple], name: str):
    """A layer's entry in a config table whose keys may be patterns (`fnmatch`), or None."""
    return next((v for k, v in table.items() if fnmatch(name, k)), None)


def _rings_closed(q: np.ndarray, starts: np.ndarray) -> bool:
    """Whether every ring of the quantized positions `q` (n x 2) has at least two vertices and ends on its first."""
    s = np.asarray(starts).astype("int64")
    return len(s) > 1 and s[-1] == len(q) and bool((np.diff(s) >= 2).all()) and bool((q[s[:-1]] == q[s[1:] - 1]).all())


def _encode(name: str, attr: str, arr: np.ndarray, size: int, step: float | None, starts: np.ndarray | None) -> tuple[bytes, dict]:
    """An array's stored bytes and what its spec says of them. `step`: the caller's own, before config's."""
    if attr in ("startIndices", "indices"):
        return encode_delta_varint(arr, size, 1), {"codec": "delta-varint", "step": 1.0}
    if step is None:
        step = (_named(config.SCENE_STEPS, name) or {}).get(attr)
    if isinstance(step, tuple):      # ("floor", step)
        step = float(step[1])
        arr = np.floor(np.asarray(arr, dtype="float64") / step) * step
    if step is not None:
        spec = {"codec": "delta-varint", "step": float(step)}
        if attr == "positions" and size == 2 and starts is not None:
            xy = np.asarray(arr, dtype="float64").reshape(-1, 2)
            if _rings_closed(np.round(xy / step), starts):
                keep = np.ones(len(xy), dtype=bool)
                keep[np.asarray(starts).astype("int64")[1:] - 1] = False
                arr, spec["closed"] = xy[keep], True
        return encode_delta_varint(arr, size, step), spec
    if attr in (_named(config.SCENE_TABLES, name) or ()) and (table := encode_table(arr)):
        return table[0], {"codec": "table", "values": table[1]}
    return arr.tobytes(), {}


def write_layer(out_dir: Path, name: str, count: int, arrays: dict[str, tuple], meta: dict | None = None) -> Path:
    """arrays: attr -> (flat ndarray, size per element), or (flat ndarray, size, step) to store it quantized to `step`
    (delta-varint). config's tables store more of them smaller (see the module docstring)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    if name in config.TRIM_LAYERS:   # features gone before the scene's first year (pipeline/trim.py)
        from .trim import drop_gone
        count, arrays = drop_gone(name, count, arrays)
    manifest = {"format": config.SCENE_FORMAT, "count": int(count), "arrays": {}, "meta": meta or {}}
    if name in config.SCENE_MESH:
        m = config.SCENE_MESH[name]
        nv = np.asarray(arrays["positions"][0]).size // 2
        vertex = [k for k, (v, size, *_) in arrays.items() if k != "positions" and np.asarray(v).size == nv * size and nv != count]
        runs, mesh = to_mesh(count, {k: v[:2] for k, v in arrays.items()}, m["step"], m["tile_m"], m.get("sorted", False))
        sizes = {k: v[1] for k, v in arrays.items()}
        arrays = {k: (v, sizes.get(k, 1), *([m["step"]] if k == "positions" and m["step"] else [])) for k, v in mesh.items()}
        manifest.update(count=runs, mesh={"triangles": len(mesh["indices"]) // 3, "vertex": vertex})
    starts = arrays["startIndices"][0] if "startIndices" in arrays and "indices" not in arrays else None
    for attr, (arr, size, *qstep) in arrays.items():
        arr = np.ascontiguousarray(arr)
        spec = {"dtype": _DTYPES[arr.dtype], "size": int(size), "length": int(arr.size)}
        for old in out_dir.glob(f"{name}.{attr}.*.bin"):   # parts of an earlier, larger write
            if old.stem.rsplit(".", 1)[-1].isdigit():
                old.unlink()
        data, how = _encode(name, attr, arr, size, qstep[0] if qstep else None, starts)
        spec.update(how)
        if len(data) <= config.SCENE_FILE_MAX_BYTES:
            spec["file"] = f"{name}.{attr}.bin"
            (out_dir / spec["file"]).write_bytes(data)
        else:
            (out_dir / f"{name}.{attr}.bin").unlink(missing_ok=True)
            # whole elements, or any byte for an encoded array (joined before decoding)
            step = config.SCENE_FILE_MAX_BYTES if how else config.SCENE_FILE_MAX_BYTES // (arr.itemsize * size) * (arr.itemsize * size)
            spec["parts"] = []
            for i, at in enumerate(range(0, len(data), step)):
                fname = f"{name}.{attr}.{i}.bin"
                (out_dir / fname).write_bytes(data[at:at + step])
                spec["parts"].append(fname)
        manifest["arrays"][attr] = spec
    p = out_dir / f"{name}.json"
    p.write_text(json.dumps(manifest))
    return p


def read_array(out_dir: Path, spec: dict, starts: np.ndarray | None = None) -> np.ndarray:
    """One array of a layer manifest, flat: from its file, or its parts joined in order, decoded as its codec says.
    `starts`: the layer's `startIndices`, which positions stored without their rings' closing vertices need."""
    files = spec["parts"] if "parts" in spec else [spec["file"]]
    data = b"".join((Path(out_dir) / f).read_bytes() for f in files)
    codec = spec.get("codec")
    if codec == "delta-varint":
        a = decode_delta_varint(data, spec["size"], spec["step"], spec["dtype"])
        if not spec.get("closed"):
            return a
        if starts is None:
            raise ValueError("these positions leave out each ring's closing vertex: pass the layer's startIndices, or use read_layer")
        s = np.asarray(starts).astype("int64")
        src = np.arange(s[-1]) - np.repeat(np.arange(len(s) - 1), np.diff(s))   # a vertex's row among the stored ones
        src[s[1:] - 1] = src[s[:-1]]
        return a.reshape(-1, spec["size"])[src].reshape(-1)
    if codec == "table":
        dt = np.dtype(spec["dtype"])
        values = np.frombuffer(data, dtype=dt, count=spec["values"])
        return values[np.frombuffer(data, dtype="uint8" if spec["values"] <= 256 else "uint16", offset=values.nbytes)]
    if codec:
        raise ValueError(f"unknown codec {codec!r}: written by a newer pipeline/binio.py")
    return np.frombuffer(data, dtype=spec["dtype"])


def read_layer(out_dir: Path, name: str) -> tuple[dict, dict[str, np.ndarray]]:
    """A layer's manifest and arrays as its step gave them to `write_layer`: a mesh as its triangles again, with the
    manifest's `count` and lengths of those."""
    manifest = json.loads((Path(out_dir) / f"{name}.json").read_text())
    specs = manifest["arrays"]
    starts = read_array(out_dir, specs["startIndices"]) if "startIndices" in specs else None
    arrays = {attr: starts if attr == "startIndices" else read_array(out_dir, spec, starts) for attr, spec in specs.items()}
    if "mesh" in manifest:
        sizes = {k: v["size"] for k, v in specs.items()}
        manifest["count"], arrays = to_triangles(arrays, sizes, manifest.pop("mesh")["vertex"])
        manifest["arrays"] = {k: {"dtype": _DTYPES[v.dtype], "size": sizes[k], "length": int(v.size)} for k, v in arrays.items()}
    return manifest, arrays
