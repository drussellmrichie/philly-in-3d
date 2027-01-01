"""Fit a building's measured roof cells with a few simple pieces: flat, sloping one way, or a gable (two slopes and one ridge).

The outline is cut by straight lines along its own axes (u along its long side, v along its short one, metres). A cut has to
earn its place: it lowers the error by a share of it, and the two roofs it parts stand far enough apart to show. A gable is one piece, its two
slopes the same and its ridge a line, so its halves always meet. Settings: config.MEASURED_ROOFS.
"""
from __future__ import annotations

from typing import NamedTuple

import numpy as np

from . import config

FLAT, SHED_U, SHED_V, GABLE_U, GABLE_V = range(5)   # _U: the height changes along u (a gable's ridge then runs along v)
RIDGES = (0.0, -0.12, 0.12)                          # where a gable's ridge is tried, from the piece's middle, in its widths


class Piece(NamedTuple):
    box: np.ndarray    # u0, u1, v0, v1 (infinite where the outline is the limit)
    form: int
    at: float          # a gable's ridge (m along its axis)
    slope: float       # rise per metre along the axis; a gable's fall per metre from its ridge
    c: float           # height where the axis is 0; a gable's ridge height; a flat roof's height
    sse: float
    n: int
    mean: float


def _regress(W, x, h, n, sh, shh):
    """Per row of the mask W: least squares of h on x: (error, slope, level). x is per cell, or per row and cell."""
    X = W * x
    sx, sxx, sxh = X.sum(1), (X * x).sum(1), X @ h
    var = sxx - sx ** 2 / n
    cov = sxh - sx * sh / n
    slope = np.where(var > 1e-6, cov / np.maximum(var, 1e-6), 0.0)
    return np.maximum(shh - sh ** 2 / n - slope * cov, 0), slope, (sh - slope * sx) / n


def leaves(W, q, h, lo, hi, P):
    """The best piece for each row of the mask W over the cells q (u, v): (error, form, at, slope, c). lo, hi: the piece's own
    limits along u and v, per row."""
    W = W.astype(float)
    n = np.maximum(W.sum(1), 1)
    sh, shh = W @ h, W @ (h * h)
    flat = np.maximum(shh - sh ** 2 / n, 0)
    best = np.column_stack([flat, np.zeros_like(n), np.zeros_like(n), np.zeros_like(n), sh / n])
    need = flat - np.maximum(P["slope_gain"] * flat, n * P["min_rms_m"] ** 2)      # what a slope's error has to be under
    for a in P.get("slope_axes", (0, 1)):
        x, wide = q[:, a], hi[:, a] - lo[:, a]
        tries = [(1 + a, None)] + [(3 + a, (lo[:, a] + hi[:, a]) / 2 + r * wide) for r in RIDGES]
        for form, at in tries:
            e, s, c = _regress(W, x if at is None else np.abs(x - at[:, None]), h, n, sh, shh)
            run = wide if at is None else wide / 2
            ok = (e < need) & (np.abs(s) <= P["max_slope"]) & (np.abs(s) >= P["min_slope"]) & (n >= P["slope_cells"]) & (wide >= P["slope_side_m"])
            ok &= np.abs(s) * run <= P["max_rise_m"]
            if at is not None:
                ok &= s < 0
            ok &= e < best[:, 0] * np.where(best[:, 1] > 0, 0.98 if at is None else 0.95, 1)     # a second slope has to be plainly better
            best[ok] = np.column_stack([e, np.full_like(e, form), at if at is not None else np.zeros_like(e), s if at is None else -s, c])[ok]
    return best


def _step_error(x, h):
    """The error of two flats with one step between them: what a wall between two roofs looks like to a slope."""
    o = np.argsort(x, kind="stable")
    x, h = x[o], h[o]
    i = np.flatnonzero(np.diff(x) > 1e-6) + 1
    if not len(i):
        return np.inf
    c, cc, n = np.cumsum(h), np.cumsum(h * h), len(h)
    return float((cc[i - 1] - c[i - 1] ** 2 / i + (cc[-1] - cc[i - 1]) - (c[-1] - c[i - 1]) ** 2 / (n - i)).min())


def leaf(q, h, lo, hi, P):
    e, form, at, s, c = leaves(np.ones((1, len(h)), bool), q, h, lo[None], hi[None], P)[0]
    # a slope has to do better than a wall between two flats, and a gable than a flat roof with a flat bump on it (a stair's head, a deck)
    x = q[:, (int(form) - 1) % 2]
    if form and e > P["over_step"] * _step_error(np.abs(x - at) if form >= GABLE_U else x, h):
        e, form, at, s, c = ((h - h.mean()) ** 2).sum(), 0, 0.0, 0.0, h.mean()
    return e, int(form), at, s, float(np.median(h)) if form == 0 else c


def height(p: Piece, u, v):
    if p.form == FLAT:
        return np.full(len(u), p.c)
    x = u if p.form in (SHED_U, GABLE_U) else v
    return p.c + p.slope * x if p.form < GABLE_U else p.c - p.slope * np.abs(x - p.at)


def _cut(q, h, lo, hi, now, P):
    """The straight cut that lowers the error most: (gain, axis, place)."""
    best = (0.0, None, 0.0)
    for a, side in ((0, P["min_side_m"]), (1, P["min_side_across_m"])):
        x = np.unique(np.round(q[:, a], 2))
        at = np.arange(max(lo[a] + side, x[0]), min(hi[a] - side, x[-1]) + 1e-6, P["cut_step_m"])
        if not len(at):
            continue
        L = q[:, a] <= at[:, None]
        nl = L.sum(1)
        ok = (nl >= P["min_cells"]) & (len(h) - nl >= P["min_cells"])
        if not ok.any():
            continue
        at, L = at[ok], L[ok]
        k = len(at)
        l1, h1 = np.repeat(lo[None], k, 0), np.repeat(hi[None], k, 0)
        h2, l2 = h1.copy(), l1.copy()
        h1[:, a] = at
        l2[:, a] = at
        A, B = leaves(L, q, h, l1, h1, P), leaves(~L, q, h, l2, h2, P)
        gain = now - A[:, 0] - B[:, 0]
        # the two roofs stand apart where they meet: by their mean heights there, or by the rise of either
        near = np.abs(q[:, a] - at[:, None]) <= P["beside_m"]
        m1, m2 = L & near, ~L & near
        d = np.abs((m1 @ h) / np.maximum(m1.sum(1), 1) - (m2 @ h) / np.maximum(m2.sum(1), 1))
        mean = np.abs((L @ h) / L.sum(1) - (~L @ h) / (~L).sum(1))
        gain[(np.maximum(d, mean) < P["min_step_m"])] = 0
        i = int(gain.argmax())
        if gain[i] > best[0]:
            best = (float(gain[i]), a, float(at[i]))
    return best


def fit(q: np.ndarray, h: np.ndarray, lu: float, lv: float, P: dict | None = None) -> list[Piece]:
    """The pieces of a roof from its cells: q (u, v) in metres from the outline's middle, h their heights; lu, lv the outline's sides."""
    P = P or config.MEASURED_ROOFS
    lo, hi = np.array([-lu / 2, -lv / 2]), np.array([lu / 2, lv / 2])
    def part(lo, hi, i):
        lf = leaf(q[i], h[i], lo, hi, P)
        return lo, hi, i, lf, _cut(q[i], h[i], lo, hi, lf[0], P)

    todo = [part(lo, hi, np.arange(len(h)))]
    while len(todo) < P["max_parts"]:
        k = int(np.argmax([t[4][0] for t in todo]))
        lo, hi, i, lf, (gain, a, at) = todo[k]
        if a is None or gain < P["min_gain"] * lf[0] or gain / len(h) < P["min_rms_m"] ** 2:
            break
        l2, h1 = lo.copy(), hi.copy()
        l2[a] = h1[a] = at
        s = q[i, a] <= at
        todo[k:k + 1] = [part(lo, h1, i[s]), part(l2, hi, i[~s])]
    out = []
    for lo, hi, i, (e, form, at, s, c), _ in todo:
        box = np.array([-np.inf if lo[0] <= -lu / 2 else lo[0], np.inf if hi[0] >= lu / 2 else hi[0],
                        -np.inf if lo[1] <= -lv / 2 else lo[1], np.inf if hi[1] >= lv / 2 else hi[1]])
        out.append(Piece(box, form, float(at), float(s), float(c), float(e), len(i), float(h[i].mean())))
    return out


def predict(ps: list[Piece], u, v):
    out = np.full(len(u), np.nan)
    for p in ps:
        b = p.box
        i = (u > b[0]) & (u <= b[1]) & (v > b[2]) & (v <= b[3])
        out[i] = height(p, u[i], v[i])
    return out
