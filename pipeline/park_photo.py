"""What the City's 2025 aerial photo says about parks (docs/design/network.md, Park photo; reports/park_photo.md):

- `walk_widths`: how wide a mapped walk is, where the photo shows it plainly. Across each walk, the photo is read every
  0.25 m along 20 m of its middle, and the median taken along it, so that a branch or a passer-by drops out. Paving is
  greyer than winter turf and bare earth (less red against blue), so the walk is the strip, 1.25 to 8 m wide and within
  3 m of the mapped line, that is greyest against the 2.5 m on each side. The score is that difference over its spread;
  a strip under PARK_PHOTO["walk_score"], or at the widest the search allows, is not read, and the walk keeps the
  typical width of its kind.
- `evergreen`: which of the treetops (pipeline/treetops.py) stood in leaf when the photo was flown, before the leaves were
  out: a linear score of the greenness and darkness of the photo inside each crown.

What the photo does not give is in the report: on a leaf-off photo, planting beds and bare ground are not told from
dormant lawn (data/manual/park_photo/ground_labels.csv), so the ground keeps the park map's classes.

The tiles are pipeline/ortho.py's (data/raw/ortho/2025), read and never redistributed.
"""
from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from . import config, ortho

C = config.PARK_PHOTO
_tiles: OrderedDict = OrderedDict()


def _tile(i: int, k: int) -> np.ndarray | None:
    from PIL import Image
    if (i, k) in _tiles:
        _tiles.move_to_end((i, k))
        return _tiles[(i, k)]
    p = ortho.tile_path(C["year"], i, k)
    a = np.asarray(Image.open(p).convert("RGB")) if p.exists() else None
    _tiles[(i, k)] = a
    while len(_tiles) > 6:
        _tiles.popitem(last=False)
    return a


def available() -> bool:
    return any(ortho.ORTHO.joinpath(str(C["year"])).glob("*.jpg"))


def to_px(x_ft: np.ndarray, y_ft: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Pixel columns and rows on the whole photo grid of points in CRS_WORK feet."""
    ox, oy = ortho.grid_origin()
    r = ortho.tile_ft() / config.ORTHO_TILE_PX
    return (np.asarray(x_ft) - ox) / r, (oy - np.asarray(y_ft)) / r


def window(c0: int, r0: int, c1: int, r1: int) -> np.ndarray:
    """The photo between two pixel corners (rows, columns, rgb), black where there is no tile."""
    T = config.ORTHO_TILE_PX
    out = np.zeros((r1 - r0, c1 - c0, 3), np.float32)
    for i in range(c0 // T, (c1 - 1) // T + 1):
        for k in range(r0 // T, (r1 - 1) // T + 1):
            a = _tile(i, k)
            if a is None:
                continue
            a0, a1, b0, b1 = max(c0, i * T), min(c1, (i + 1) * T), max(r0, k * T), min(r1, (k + 1) * T)
            out[b0 - r0:b1 - r0, a0 - c0:a1 - c0] = a[b0 - k * T:b1 - k * T, a0 - i * T:a1 - i * T]
    return out


# --- walks -----------------------------------------------------------------------------------------------------------

STEP = 0.25
ACROSS = np.arange(-12, 12 + STEP / 2, STEP)


def _strips() -> tuple[np.ndarray, ...]:
    """Every strip the search tries: (width, offset), and the shares of the profile's samples that make the mean inside it and beside it."""
    w, o = (a.ravel() for a in np.meshgrid(np.arange(C["walk_range_m"][0], C["walk_range_m"][1] + 0.1, STEP),
                                           np.arange(-C["walk_off_m"], C["walk_off_m"] + 0.1, STEP), indexing="ij"))
    d = np.abs(ACROSS[None] - o[:, None])
    i, j = d <= w[:, None] / 2, (d > w[:, None] / 2) & (d <= w[:, None] / 2 + 2.5)
    return w, o, i / i.sum(1, keepdims=True), j / j.sum(1, keepdims=True), np.sqrt(np.minimum(i.sum(1), 12) / 12)


_STRIPS = _strips()


def strip(red_blue: np.ndarray) -> tuple[float, float, float]:
    """(score, width, offset) of the greyest strip of a profile of (red - blue) / brightness across a walk (at ACROSS)."""
    w, o, i, j, few = _STRIPS
    a, b, aa, bb = i @ red_blue, j @ red_blue, i @ red_blue ** 2, j @ red_blue ** 2
    s = (b - a) / np.sqrt(np.maximum(aa - a ** 2, 0) + np.maximum(bb - b ** 2, 0) + 2e-4) * few
    k = int(s.argmax())
    return float(s[k]), float(w[k]), float(o[k])


def profile(line) -> np.ndarray:
    """The median across a walk (a line in CRS_WORK feet) of (red - blue) / brightness, along 20 m of its middle."""
    from scipy.ndimage import map_coordinates
    m = 1 / config.FT_TO_M
    L = line.length
    mid = line.interpolate(L / 2)
    pc, pr = to_px(np.array([mid.x]), np.array([mid.y]))
    c0, r0, n = int(pc[0]) - 50, int(pr[0]) - 50, 100
    a = window(c0, r0, c0 + n, r0 + n)
    v = a.mean(2) + 8
    rb = (a[..., 0] - a[..., 2]) / v
    rows = []
    for d in np.arange(-10, 10.1, 0.5):
        at = L / 2 + d * m
        p0, p, p1 = line.interpolate(max(at - 3, 0)), line.interpolate(at), line.interpolate(min(at + 3, L))
        u = np.array([p1.x - p0.x, p1.y - p0.y])
        u /= np.hypot(*u) + 1e-9
        c, r = to_px(p.x - u[1] * ACROSS * m, p.y + u[0] * ACROSS * m)
        rows.append(map_coordinates(rb, [r - r0 - 0.5, c - c0 - 0.5], order=1, mode="nearest"))
    return np.median(np.array(rows), 0)


def measured(score: float, width: float) -> bool:
    return score >= C["walk_score"] and width < C["walk_range_m"][1] - STEP / 2


def walk_widths(lines: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(width in metres or NaN where the photo does not show it, score) of walks in CRS_WORK feet. A walk shorter than
    `walk_min_m` is not read."""
    width, score = np.full(len(lines), np.nan, np.float32), np.full(len(lines), np.nan, np.float32)
    k = [i for i, g in enumerate(lines) if g is not None and g.geom_type == "LineString" and g.length * config.FT_TO_M >= C["walk_min_m"]]
    t = ortho.tile_ft()
    k.sort(key=lambda i: (lines[i].centroid.x // t, lines[i].centroid.y // t))   # by photo tile, so each is opened once
    for i in k:
        s, w, _ = strip(profile(lines[i]))
        score[i] = s
        if measured(s, w):
            width[i] = w
    return width, score


# --- evergreens ------------------------------------------------------------------------------------------------------

def crown_colours(x_ft: np.ndarray, y_ft: np.ndarray, w_m: np.ndarray) -> np.ndarray:
    """Per treetop, the photo inside 0.6 of its crown's width: mean (green - red) and (green - blue) over brightness,
    the share of green pixels, and the log of brightness. NaN off the photo."""
    from PIL import Image
    T = config.ORTHO_TILE_PX
    c, r = to_px(x_ft, y_ft)
    out = np.full((len(c), 4), np.nan, np.float32)
    size = np.clip(0.3 * np.asarray(w_m) / config.ORTHO_M_PER_PX, 2, 10).astype(int)   # half the box, px
    key = (c // T).astype(int) * 1000 + (r // T).astype(int)
    order = np.argsort(key, kind="stable")

    def tile(q: np.ndarray) -> None:
        i, k = divmod(int(key[q[0]]), 1000)
        p = ortho.tile_path(C["year"], i, k)
        if i < 0 or k < 0 or not p.exists():
            return
        f = np.asarray(Image.open(p).convert("RGB")).astype(np.float32)
        cc, rr, h = c[q].astype(int) % T, r[q].astype(int) % T, size[q]
        c0, c1, r0, r1 = np.maximum(cc - h, 0), np.minimum(cc + h + 1, T), np.maximum(rr - h, 0), np.minimum(rr + h + 1, T)
        v = f.sum(2) / 3 + 8
        line = (f[..., 1] > 200) & (f[..., 0] < 150) & (f[..., 2] < 150)   # the photo index's drawn grid
        gr, gb = (f[..., 1] - f[..., 0]) / v, (f[..., 1] - f[..., 2]) / v
        gr[line] = gb[line] = 0
        for b, band in enumerate((gr, gb, gr > 0.03, v)):
            # sums over every box from the corner, so a crown's mean is four look-ups whatever its size
            t = np.zeros((T + 1, T + 1))
            t[1:, 1:] = band
            np.add.accumulate(t, axis=0, out=t)
            np.add.accumulate(t, axis=1, out=t)
            out[q, b] = (t[r1, c1] - t[r0, c1] - t[r1, c0] + t[r0, c0]) / ((r1 - r0) * (c1 - c0))

    with ThreadPoolExecutor(3) as ex:   # numpy lets go of the interpreter; each tile writes its own rows
        list(ex.map(tile, np.split(order, np.flatnonzero(np.diff(key[order])) + 1)))
    out[:, 3] = np.log(out[:, 3])
    return out


def evergreen_score(f: np.ndarray) -> np.ndarray:
    e = C["evergreen"]
    return np.nan_to_num(((f - np.array(e["mean"])) / np.array(e["sd"])) @ np.array(e["weight"]), nan=-9.0)


def evergreen(x_ft: np.ndarray, y_ft: np.ndarray, w_m: np.ndarray) -> np.ndarray:
    return evergreen_score(crown_colours(x_ft, y_ft, w_m)) > C["evergreen"]["cut"]
