"""The City's street lines on the Delaware bridges, kept on their decks and carried to the far bank (docs/terrain.md 5,
"Roads on the Delaware bridges").

The City's centerline ends at the county line, in the middle of the river, so past it a bridge would be a bare deck with
no lane lines. And a line's last vertex, drawn to the county line, can lie off the deck. `carry` (pipeline/network.py
export_streets) puts such an end back beside the deck, as far off it as the rest of the line runs, and carries the line on
along the deck (data/manual/bridges.geojson) to the deck's end or its first fork in New Jersey. `astray`
(pipeline/deck_checks.py `off_deck`) finds a line on a bridge with an end off its deck, or that stops short of the far
bank."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
import shapely
from shapely.geometry import LineString, Point
from shapely.ops import substring

from . import config
from .paths import MANUAL


@lru_cache(maxsize=1)
def deck_lines() -> tuple:
    """The bridges' decks, scene metres, each bridge's ways joined end to end as far as they do not fork."""
    import geopandas as gpd
    from .geom import to_scene_xy
    g = gpd.read_file(MANUAL / "bridges.geojson")
    sc = np.asarray(to_scene_xy(g.geometry).values, dtype=object)
    out = []
    for n in sorted(set(g["bridge"])):
        out += [p for p in shapely.get_parts(shapely.line_merge(shapely.MultiLineString(list(sc[(g["bridge"] == n).values]))))]
    return tuple(out)


def side(deck, xy: np.ndarray) -> np.ndarray:
    """How far each point lies to the left (+) or right (-) of the deck's line, m."""
    out = np.zeros(len(xy))
    for k, p in enumerate(xy):
        s = deck.project(Point(p))
        a, b = deck.interpolate(max(s - 2.0, 0.0)), deck.interpolate(min(s + 2.0, deck.length))
        v = np.array([b.x - a.x, b.y - a.y]) / max(np.hypot(b.x - a.x, b.y - a.y), 1e-9)
        q = deck.interpolate(s)
        out[k] = v[0] * (p[1] - q.y) - v[1] * (p[0] - q.x)
    return out


def along(line, deck, from_end: bool) -> tuple[np.ndarray, np.ndarray]:
    """The line's last RIVER_DECK["look_m"] before an end (its last few metres left out), sampled: distance from the end,
    and side of the deck."""
    P = config.RIVER_DECK
    s = np.arange(P["skip_m"], min(P["look_m"], line.length) + 0.1, 10.0)
    at = line.length - s if from_end else s
    return s, side(deck, shapely.get_coordinates(shapely.line_interpolate_point(line, at)))


def _own_deck(line, end: bool, decks) -> tuple[object, float] | None:
    """The deck a line runs along up to this end, and how far to its side (the median): one within RIVER_DECK["near_m"]
    all the way; the nearest, if two."""
    P, best = config.RIVER_DECK, None
    if line.length < P["skip_m"] + 50.0:
        return None
    for d in decks:
        if d.distance(line) > P["near_m"]:
            continue
        o = along(line, d, end)[1]
        if np.abs(o).max() <= P["near_m"] and (best is None or abs(np.median(o)) < abs(best[1])):
            best = (d, float(np.median(o)))
    return best


def carry(lines: np.ndarray, cls: np.ndarray, city, decks=None) -> tuple[np.ndarray, list[dict]]:
    """The street lines (scene metres), each that ends on a Delaware bridge at the county line (within
    RIVER_DECK["edge_m"] of `city`'s edge) put back beside its deck and carried on to the deck's far end. None is
    added or renumbered. Returns the lines and a row per line changed: its index, how far its end had strayed, and the
    metres added."""
    P, out, rows = config.RIVER_DECK, np.array(lines, dtype=object), []
    decks = deck_lines() if decks is None else decks
    if not len(decks):
        return out, rows
    edge = city.boundary
    band = shapely.union_all(list(decks)).buffer(P["near_m"])
    shapely.prepare(band)
    for i, g in enumerate(lines):
        if g is None or g.geom_type != "LineString" or cls[i] not in (1, 2, 3, 4, 5) or not band.intersects(g):
            continue
        for end in (False, True):
            c = np.asarray(out[i].coords)
            p = c[-1] if end else c[0]
            if edge.distance(Point(p)) > P["edge_m"]:
                continue
            own = _own_deck(out[i], end, decks)
            if own is None:
                continue
            deck, off = own
            q = out[i].interpolate(P["skip_m"] if not end else out[i].length - P["skip_m"])
            s_in, s_end = deck.project(q), deck.project(Point(p))
            ahead = s_end > s_in
            rest = substring(deck, s_end, deck.length) if ahead else shapely.reverse(substring(deck, 0.0, s_end))
            if rest.length < P["min_m"] or city.contains(Point(rest.coords[-1])):
                continue
            stray = abs(float(side(deck, np.array([p]))[0]) - off)
            # beside the deck at the same distance: `off` is measured along the deck's own direction
            more = np.asarray(rest.offset_curve(off if ahead else -off, join_style="mitre").coords) if abs(off) > 0.05 else np.asarray(rest.coords)
            if np.hypot(*(more[0] - p)) > np.hypot(*(more[-1] - p)):
                more = more[::-1]
            body = c[:-1] if end else c[1:]
            if stray <= P["stray_m"]:
                body, more = c, more[1:]
            new = np.vstack([body, more]) if end else np.vstack([more[::-1], body])
            out[i] = LineString(new)
            rows.append({"i": int(i), "stray_m": stray, "added_m": float(rest.length)})
    return out, rows


def astray(lines: list, city, decks=None) -> list[tuple[float, float, float, str]]:
    """(x, y, metres, what) of each line whose end on a Delaware bridge is off its deck, or is in the river at the county
    line with deck left to run."""
    P, out = config.RIVER_DECK, []
    decks = deck_lines() if decks is None else decks
    band = shapely.union_all(list(decks)).buffer(P["near_m"])
    edge = city.boundary
    for g in lines:
        if not band.intersects(g):
            continue
        for end in (False, True):
            p = np.asarray(g.coords)[-1 if end else 0]
            if edge.distance(Point(p)) > P["edge_m"] or (own := _own_deck(g, end, decks)) is None:
                continue
            deck, off = own
            stray = abs(float(side(deck, np.array([p]))[0]) - off)
            s = deck.project(Point(p))
            if stray > P["stray_m"]:
                out.append((p[0], p[1], stray, f"its end is {stray:.1f} m off the deck it runs along"))
            elif min(s, deck.length - s) > P["min_m"]:
                out.append((p[0], p[1], 0.0, "stops at the county line, in mid-river"))
    return out
