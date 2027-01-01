"""The hosted site's terrain file (tools/assemble_site.py; docs/deploy.md, docs/terrain.md): today's heights exactly as
the scene's file has them near the county, and on a coarser grid beyond it, so a first visit downloads about half.

The scene's terrain.bin (pipeline/terrain.py `encode`) keeps every 5 m cell of the whole scene in 10 cm steps; its
planar residuals are mostly sensor noise at that step, near what any lossless coding can do (about 2.5 bits a cell). The
site keeps that only in detail tiles: those within config.TERRAIN_SITE_DETAIL_M of the county, and any tile where the
coarser ground would be off anywhere by more than config.TERRAIN_SITE_MAX_ERR_M (mostly embankments and cuts). Elsewhere the page draws the ground bilinear between the cell centres of a grid
config.TERRAIN_SITE_COARSE times coarser, each the mean of the 5 m cells it covers. The G channel (dates and the
ground before) is kept whole, so a dated cut beyond the county still opens in its year, from the coarser
ground. The camera's target is in the county nearly always, and the clipmap draws ground beyond the finest two rings
(about 1.3 km from the target) at 20 m spacing anyway, so the coarser grid shows only when the camera goes there. The app decodes it in app/src/scene/terrain_data.ts (`decodeTerrainDetail`).

Payload (one zlib stream; every int16 residual zigzagged to uint16 and every uint16 array stored as its low-byte
plane then its high-byte plane, which deflates about a fifth smaller than interleaved bytes):
  1. the coarse grid, ncx x ncy, in step_m steps as planar residuals (pipeline/terrain.py `planar_residuals`);
  2. each detail tile in row-major tile order, its cells (clipped at the grid's edge) row by row, as planar residuals
     within the tile (the tile's first cell is its own height);
  3. G for every cell, as the scene's file has it.
The detail tiles are listed in terrain.json `detail.runs`: [first tile, count, first tile, count, ...] in row-major
tile order.
"""
from __future__ import annotations

import zlib

import numpy as np

from . import config
from .terrain import planar_residuals


def unplanar(res: np.ndarray) -> np.ndarray:
    """The inverse of `planar_residuals`: the residuals summed down the rows and along each row."""
    return np.cumsum(np.cumsum(res.astype(np.int64), axis=0), axis=1)


def split_scene_payload(payload: bytes, nx: int, ny: int) -> tuple[np.ndarray, np.ndarray]:
    """The scene file's inflated payload as today's height in steps (ny x nx int64) and G (ny x nx uint16)."""
    n = nx * ny
    res = np.frombuffer(payload, "<i2", n).reshape(ny, nx)
    g = np.frombuffer(payload, "<u2", n, 2 * n).reshape(ny, nx)
    return unplanar(res), g


def _planes16(a: np.ndarray) -> bytes:
    a = np.ascontiguousarray(a, dtype=np.uint16).reshape(-1)
    return (a & 0xFF).astype(np.uint8).tobytes() + (a >> 8).astype(np.uint8).tobytes()


def _zigzag(r: np.ndarray) -> np.ndarray:
    if r.size and (r.min() < -32768 or r.max() > 32767):
        raise ValueError(f"terrain_pack: residuals {r.min()}..{r.max()} do not fit int16")
    r = r.astype(np.int32)
    return ((r << 1) ^ (r >> 31)).astype(np.uint16)


def coarse_grid(q: np.ndarray, k: int) -> np.ndarray:
    """Each k x k block's mean height in steps, rounded (the grid's last row and column repeat to fill a block)."""
    ny, nx = q.shape
    nyc, nxc = -(-ny // k), -(-nx // k)
    pad = np.pad(q, ((0, nyc * k - ny), (0, nxc * k - nx)), mode="edge")
    return np.round(pad.reshape(nyc, k, nxc, k).mean(axis=(1, 3))).astype(np.int64)


def upsample(c: np.ndarray, k: int, ny: int, nx: int) -> np.ndarray:
    """The coarse grid bilinear at the fine cells' centres, clamped at the edges (float steps). decodeTerrainDetail's
    twin: a fine cell i lies at (i + 0.5) / k - 0.5 coarse cells."""
    def axis(n: int, m: int):
        t = (np.arange(n) + 0.5) / k - 0.5
        i0 = np.clip(np.floor(t).astype(np.int64), 0, m - 1)
        i1 = np.minimum(i0 + 1, m - 1)
        f = np.clip(t - i0, 0.0, 1.0)
        return i0, i1, f
    y0, y1, fy = axis(ny, c.shape[0])
    x0, x1, fx = axis(nx, c.shape[1])
    cf = c.astype(np.float64)
    top = cf[y0][:, x0] * (1 - fx) + cf[y0][:, x1] * fx
    bot = cf[y1][:, x0] * (1 - fx) + cf[y1][:, x1] * fx
    return top * (1 - fy)[:, None] + bot * fy[:, None]


def detail_tiles(inside: np.ndarray, tile: int, cell_m: float, keep_m: float) -> np.ndarray:
    """Tiles (nty x ntx bool) kept at full detail: any within about `keep_m` of a cell inside the county."""
    from scipy import ndimage
    ny, nx = inside.shape
    nty, ntx = -(-ny // tile), -(-nx // tile)

    def per_tile(m: np.ndarray) -> np.ndarray:
        p = np.pad(m, ((0, nty * tile - ny), (0, ntx * tile - nx)))
        return p.reshape(nty, tile, ntx, tile).any(axis=(1, 3))
    near = per_tile(inside)
    reach = int(np.ceil(keep_m / (tile * cell_m)))
    yy, xx = np.mgrid[-reach:reach + 1, -reach:reach + 1]
    near = ndimage.binary_dilation(near, structure=(yy ** 2 + xx ** 2) <= (reach + 1) ** 2)
    return near


def tile_runs(mask: np.ndarray) -> list[int]:
    flat = np.r_[False, mask.reshape(-1), False].astype(np.int8)
    d = np.diff(flat)
    starts, ends = np.flatnonzero(d == 1), np.flatnonzero(d == -1)
    return [int(v) for s, e in zip(starts, ends) for v in (s, e - s)]


def runs_mask(runs: list[int], nty: int, ntx: int) -> np.ndarray:
    m = np.zeros(nty * ntx, dtype=bool)
    for s, n in zip(runs[::2], runs[1::2]):
        m[s:s + n] = True
    return m.reshape(nty, ntx)


def pack(q: np.ndarray, g: np.ndarray, mask: np.ndarray, tile: int, k: int) -> bytes:
    """The payload (module docstring) before deflate."""
    ny, nx = q.shape
    c = coarse_grid(q, k)
    parts = [_planes16(_zigzag(planar_residuals(c)))]
    res = []
    for ty, tx in zip(*np.nonzero(mask)):
        res.append(planar_residuals(q[ty * tile:(ty + 1) * tile, tx * tile:(tx + 1) * tile]).reshape(-1))
    parts.append(_planes16(_zigzag(np.concatenate(res) if res else np.zeros(0, np.int64))))
    parts.append(_planes16(g))
    return b"".join(parts)


def _unplanes16(b: bytes, n: int, at: int) -> tuple[np.ndarray, int]:
    lo = np.frombuffer(b, np.uint8, n, at).astype(np.uint16)
    hi = np.frombuffer(b, np.uint8, n, at + n).astype(np.uint16)
    return lo | (hi << 8), at + 2 * n


def _unzigzag(z: np.ndarray) -> np.ndarray:
    z = z.astype(np.int64)
    return (z >> 1) ^ -(z & 1)


def unpack(payload: bytes, nx: int, ny: int, mask: np.ndarray, tile: int, k: int) -> tuple[np.ndarray, np.ndarray]:
    """The payload back to today's height in steps (float: bilinear where coarse) and G, as the app decodes it."""
    nyc, nxc = -(-ny // k), -(-nx // k)
    zc, at = _unplanes16(payload, nyc * nxc, 0)
    c = unplanar(_unzigzag(zc).reshape(nyc, nxc))
    h = upsample(c, k, ny, nx)
    tiles = list(zip(*np.nonzero(mask)))
    sizes = [min(tile, ny - ty * tile) * min(tile, nx - tx * tile) for ty, tx in tiles]
    zd, at = _unplanes16(payload, sum(sizes), at)
    d = _unzigzag(zd)
    o = 0
    for (ty, tx), s in zip(tiles, sizes):
        th, tw = min(tile, ny - ty * tile), min(tile, nx - tx * tile)
        h[ty * tile:ty * tile + th, tx * tile:tx * tile + tw] = unplanar(d[o:o + s].reshape(th, tw))
        o += s
    g, at = _unplanes16(payload, nx * ny, at)
    if at != len(payload):
        raise ValueError(f"terrain_pack: {len(payload) - at} bytes left over")
    return h, g.reshape(ny, nx)


def county_mask(ring_xy: np.ndarray, meta: dict) -> np.ndarray:
    """Cells (ny x nx bool, row 0 the south edge) whose centre lies inside the county ring (scene metres)."""
    from rasterio import features
    from rasterio.transform import from_origin
    from shapely.geometry import Polygon
    nx, ny, c = meta["nx"], meta["ny"], meta["cell_m"]
    tr = from_origin(meta["x0"], meta["y0"] + ny * c, c, c)
    m = features.rasterize([(Polygon(ring_xy), 1)], out_shape=(ny, nx), transform=tr).astype(bool)
    return m[::-1]


def site_terrain(z: bytes, meta: dict, ring_xy: np.ndarray, report=print) -> tuple[bytes, dict]:
    """The scene's deflated terrain.bin and its terrain.json to the site's (module docstring); prints the size and
    the error of the coarse ground against the scene's heights."""
    nx, ny, step = meta["nx"], meta["ny"], meta["step_m"]
    tile, k = config.TERRAIN_SITE_TILE, config.TERRAIN_SITE_COARSE
    q, g = split_scene_payload(zlib.decompress(z), nx, ny)
    mask = detail_tiles(county_mask(ring_xy, meta), tile, meta["cell_m"], config.TERRAIN_SITE_DETAIL_M)
    off = np.abs(upsample(coarse_grid(q, k), k, ny, nx) - q) * step
    nty, ntx = mask.shape
    worst = np.pad(off, ((0, nty * tile - ny), (0, ntx * tile - nx))).reshape(nty, tile, ntx, tile).max(axis=(1, 3))
    mask |= worst > config.TERRAIN_SITE_MAX_ERR_M
    del off
    payload = pack(q, g, mask, tile, k)
    out = zlib.compress(payload, 9)
    h, g2 = unpack(payload, nx, ny, mask, tile, k)
    if not np.array_equal(g, g2):
        raise ValueError("terrain_pack: G does not round-trip")
    err = (h - q) * step
    fine = np.repeat(np.repeat(mask, tile, axis=0), tile, axis=1)[:ny, :nx]
    if np.abs(err[fine]).max() > 1e-9:
        raise ValueError("terrain_pack: a detail tile does not round-trip")
    e = np.abs(err[~fine])
    pct = np.percentile(e, [50, 90, 99, 99.9, 100]) if e.size else np.zeros(5)
    report(f"  terrain: {len(z) / 2**20:.1f} -> {len(out) / 2**20:.1f} MiB; {mask.mean():.0%} of tiles at full detail, "
           f"the rest on a {k * meta['cell_m']:g} m grid; |height error| there (m) 50/90/99/99.9/max% "
           + " / ".join(f"{v:.2f}" for v in pct))
    m2 = {**meta, "format": "planar-detail-zlib",
          "detail": {"tile": tile, "coarse": k, "ntx": int(mask.shape[1]), "nty": int(mask.shape[0]), "runs": tile_runs(mask),
                     "keep_m": config.TERRAIN_SITE_DETAIL_M,
                     "error_m": {"p50": round(float(pct[0]), 3), "p99": round(float(pct[2]), 3), "max": round(float(pct[4]), 3)}}}
    return out, m2
