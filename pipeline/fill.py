"""When a block's undated buildings appear (DESIGN.md 6.2 rule 3).

A block's `first_built` is the extent epoch at which the maps first show it built up. Its undated buildings appear
over the years after that epoch: the census check (`reports/census_check.md`) matches the census from 1850 on with
this rule, and runs well above it when they appear before. The one exception is the earliest epoch: the city was
founded in 1682 and the first map epoch is 1700, so blocks drafted for that epoch start filling at the founding.
"""
from __future__ import annotations

import numpy as np

from . import config


def fill_window(first_built, years: float) -> tuple[np.ndarray, np.ndarray]:
    """(lo, hi) of the years over which a block's undated buildings appear; `years` is the spread after the epoch."""
    fb = np.asarray(first_built, dtype=float)
    lo = np.where(fb <= min(config.EXTENT_EPOCHS), float(config.FOUNDING_YEAR), fb)
    return lo, fb + years


def fill_start(first_built) -> np.ndarray:
    """The year a block starts to fill (its streets open then)."""
    return fill_window(first_built, 0.0)[0]
