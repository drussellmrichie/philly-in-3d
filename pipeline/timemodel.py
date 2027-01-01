"""Dates in the content and date files as decimal years (the scene's start and end years)."""
from __future__ import annotations


def date_to_decimal(date) -> float:
    """'2024-07-04' -> 2024.5; '2024-08' -> 2024.58; 1890 -> 1890.0; -3563 -> -3563.0"""
    if isinstance(date, (int, float)):
        return float(date)
    s = str(date)
    neg = s.startswith("-")
    if neg:
        s = s[1:]
    parts = s.split("-")
    y = int(parts[0])
    m = int(parts[1]) if len(parts) > 1 else 1
    d = int(parts[2]) if len(parts) > 2 else 1
    frac = ((m - 1) * 30.44 + (d - 1)) / 365.25
    return -(y + frac) if neg else y + frac
