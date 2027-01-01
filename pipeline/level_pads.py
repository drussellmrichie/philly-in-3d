"""Level ground under glass-roofed stairs, and under entrance steps a near model draws (docs/terrain.md section 3).

The aerial survey sees through a glass roof, so its bare earth falls into the stairwell under it, and the pavement round
the glass is drawn as a dip. Under each outline of `config.TERRAIN_LEVEL_PADS`, and `TERRAIN_LEVEL_PAD_M` round it, the
ground is the surface that the pavement round it carries across (`terrain.rim_plane`). It only ever raises the ground.

Under each outline of `config.TERRAIN_STEP_PADS` the survey took a building's steps for ground; there the same surface only
ever lowers it (`level_steps`). Under each outline of `config.TERRAIN_BANK_PADS`, where a building's front stands in a river, the
ground is held at the river's level (`hold_banks`).

Under every building whose roof the drawn ground would climb over, `clear_roofs` holds the ground below the roof
(`config.TERRAIN_ROOF`): the survey has no ground there, only a slope drawn from one side of the building to the other."""
from __future__ import annotations

import json

import numpy as np

from . import config
from .paths import MANUAL


def pad_polygons() -> list:
    """The outlines, in scene metres: the parts of each listed landmark file whose name starts with the given words."""
    from shapely.geometry import Polygon
    from .binio import lonlat_to_scene
    out = []
    for name, starts in config.TERRAIN_LEVEL_PADS:
        found = [f for f in json.loads((MANUAL / "landmarks" / name).read_text(encoding="utf-8"))["features"]
                 if f["properties"]["part"].startswith(starts)]
        if not found:
            raise ValueError(f"level pads: no part of {name} starts with {starts!r}")
        for f in found:
            ring = np.array(f["geometry"]["coordinates"][0], float)
            out.append(Polygon(np.column_stack(lonlat_to_scene(ring[:, 0], ring[:, 1]))))
    return out


def bank_polygons() -> list:
    """The outlines of `config.TERRAIN_BANK_PADS`, in scene metres."""
    return _rings(config.TERRAIN_BANK_PADS)


def hold_banks(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict, polygons: list) -> int:
    """Lower the ground under `polygons` in place to the lowest ground under each; how many cells changed. The earlier
    ground of a cell that no work dated stays the same as today's."""
    from shapely import contains_xy
    n, cell = 0, m["cell_m"]
    for p in polygons:
        x0, y0, x1, y1 = p.bounds
        c0, r0 = int((x0 - m["x0"]) / cell), int((y0 - m["y0"]) / cell)
        sl = (slice(r0, int((y1 - m["y0"]) / cell) + 2), slice(c0, int((x1 - m["x0"]) / cell) + 2))
        h = today[sl]
        x, y = np.meshgrid(m["x0"] + (c0 + 0.5 + np.arange(h.shape[1])) * cell, m["y0"] + (r0 + 0.5 + np.arange(h.shape[0])) * cell)
        inside = contains_xy(p, x, y)
        if not inside.any():
            continue
        low = float(h[inside].min())
        down = inside & (h - low > config.TERRAIN_STEP_M / 2)
        still = down & (year[sl] == 0)
        h[down] = low
        pre[sl][still] = low
        n += int(down.sum())
    return n


def step_polygons() -> list:
    """The outlines of `config.TERRAIN_STEP_PADS`, in scene metres."""
    return _rings(config.TERRAIN_STEP_PADS)


def _rings(outlines: dict) -> list:
    from shapely.geometry import Polygon
    from .binio import lonlat_to_scene
    rings = [np.array(r, float) for r in outlines.values()]
    return [Polygon(np.column_stack(lonlat_to_scene(r[:, 0], r[:, 1]))) for r in rings]


def level_steps(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict, polygons: list) -> int:
    """Lower the ground under `polygons` in place to the surface round them; how many cells changed."""
    return level_pads(today, pre, year, m, polygons, pad=0.0, lower=True)


def level_pads(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict, polygons: list, pad: float | None = None,
               lower: bool = False) -> int:
    """Raise the hollows under `polygons` (or, with `lower`, take down what stands) in place; how many cells changed. The earlier ground of a cell that no work
    dated stays the same as today's."""
    from shapely import contains_xy, union_all
    from .terrain import rim_plane
    if not polygons:
        return 0
    region, cell = union_all([p.buffer(config.TERRAIN_LEVEL_PAD_M if pad is None else pad) for p in polygons]), m["cell_m"]
    n = 0
    for part in getattr(region, "geoms", [region]):
        x0, y0, x1, y1 = part.bounds
        c0, r0 = (max(int((v - o) / cell) - 1, 0) for v, o in ((x0, m["x0"]), (y0, m["y0"])))
        sl = (slice(r0, int((y1 - m["y0"]) / cell) + 3), slice(c0, int((x1 - m["x0"]) / cell) + 3))
        h = today[sl]
        x, y = np.meshgrid(m["x0"] + (c0 + 0.5 + np.arange(h.shape[1])) * cell, m["y0"] + (r0 + 0.5 + np.arange(h.shape[0])) * cell)
        inside = contains_xy(part, x, y)
        level = rim_plane(h, inside)
        up = inside & ((h - level if lower else level - h) > config.TERRAIN_STEP_M / 2)      # half a stored step is none
        still = up & (year[sl] == 0)
        h[up] = level[up]
        pre[sl][still] = level[still]
        n += int(up.sum())
    return n


def read_ground(today: np.ndarray, m: dict, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """The ground at points, bilinear between the cells' centres, as the page reads it."""
    cell = m["cell_m"]
    gx, gy = (x - m["x0"]) / cell - 0.5, (y - m["y0"]) / cell - 0.5
    c = np.clip(np.floor(gx).astype(int), 0, today.shape[1] - 2)
    r = np.clip(np.floor(gy).astype(int), 0, today.shape[0] - 2)
    fx, fy = np.clip(gx - c, 0, 1), np.clip(gy - r, 0, 1)
    return ((today[r, c] * (1 - fx) + today[r, c + 1] * fx) * (1 - fy)
            + (today[r + 1, c] * (1 - fx) + today[r + 1, c + 1] * fx) * fy)


def standing_buildings() -> tuple:
    """Today's buildings as `pipeline export` draws them (scene metres), their heights, and which building each is of: a
    building split by its measured roof heights (building_steps, roof_levels) is its parts, each on its own base and at its own height; one with a measured
    roof has the height of its lowest piece (roof_shapes.low_roofs), as the page draws that roof and not the City's height.
    A pier is left out where it is a bare deck or is drawn in levels: the survey's ground there is the deck.
    Last, the measured roofs at points (roof_shapes.Roofs), or None."""
    import geopandas as gpd
    from . import gone, pier_decks, roof_levels, roof_shapes
    from .geom import to_scene_xy
    from .paths import SCENE
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    b = b[(gone.ends(b["bin"]) > 2026) & ~b["bin"].astype(str).isin(pier_decks.deck_walls()).to_numpy()]
    b = b[~(b["bin"].astype(str).str.startswith(config.PIER_DECK_BIN) & b["fid"].isin(roof_levels.fids()))]
    h = b["height_m"].astype(float).to_numpy()
    default = b["kind"].map(config.DEFAULT_HEIGHT_M).fillna(config.DEFAULT_HEIGHT_M["unknown"]).to_numpy()
    g, h, of = to_scene_xy(b.geometry).values, np.where(np.isnan(h) | (h < config.MIN_PLAUSIBLE_HEIGHT_M), default, h), b["fid"].to_numpy()
    roofs, measured = None, roof_shapes.OUT.exists()
    if measured:
        low = roof_shapes.low_roofs().reindex(of).to_numpy()
        h = np.where(np.isnan(low), h, np.minimum(low, h))
    if (SCENE / "tower_parts.parquet").exists():
        import pandas as pd
        from .building_steps import OUT
        tp = gpd.read_parquet(SCENE / "tower_parts.parquet")
        if OUT.exists():   # the buildings in bands of roof height, as the last export drew them
            st = gpd.read_parquet(OUT).to_crs(tp.crs)
            tp = pd.concat([tp[~tp["fid"].isin(st["fid"])], st], ignore_index=True)
        if roof_levels.OUT.exists():   # and the large ones in the survey's levels
            st = gpd.read_parquet(roof_levels.OUT).to_crs(tp.crs)
            tp = pd.concat([tp[~tp["fid"].isin(st["fid"])], st], ignore_index=True)
        tp = tp[tp["fid"].isin(of)]
        rest = ~np.isin(of, tp["fid"])
        g = np.concatenate([g[rest], to_scene_xy(tp.geometry).values])
        h, of = np.r_[h[rest], tp["height_m"]], np.r_[of[rest], tp["fid"]]
        measured = measured and of[:rest.sum()]
    if measured is not False:
        roofs = roof_shapes.Roofs(of if measured is True else measured)
    return g, h, of, roofs


def drawn_lines() -> list:
    """Today's streets and railways as drawn, each widened by `TERRAIN_ROOF["line_m"]`: ground that must stay."""
    import shapely
    from .binio import read_layer
    from .paths import SCENE
    out = []
    for name, half in (("roads", None), ("rail", 2.5)):
        _, a = read_layer(SCENE, name)
        xy, st = a["positions"].reshape(-1, 2).astype(float), a["startIndices"].astype(int)
        for i in np.flatnonzero((a["start"] <= 2026) & (a["end"] > 2026) & (np.diff(st) >= 2)):
            w = float(a["width"][i]) / 2 if half is None else half
            out.append(shapely.buffer(shapely.LineString(xy[st[i]:st[i + 1]]), w + config.TERRAIN_ROOF["line_m"], quad_segs=2))
    return out


def clear_roofs(today: np.ndarray, pre: np.ndarray, year: np.ndarray, m: dict, polygons: np.ndarray, height: np.ndarray, whole: np.ndarray,
                lines: list, wet: np.ndarray, roofs=None) -> tuple[int, int]:
    """Lower the ground in place where, drawn at `exag` times its height, it stands over `share` or `area_m2` or more of the roof of
    one of `polygons`: to `clear_m` under the roof there, never below the building's base (the lowest ground on its outline).
    `height` is each one's lowest roof, and `roofs` the measured ones at points. Holds the cells under the building and
    those within `reach_m` of it that lie under no other building and on no drawn line (`whole` says which polygons are
    parts of one).
    A building with its base in the water (`wet` cells) is left alone: its deck is the ground. The earlier ground of a
    cell that no work dated stays the same as today's. Returns the buildings and the cells changed.

    A part of a split building stands on its own base, which comes down, and its roof with it, when the ground under the
    part beside it is held. So the hold is repeated until it changes nothing, `passes` times at most; what another
    building's base may lose (`drop_m`) is measured from the ground as it came in."""
    import shapely
    k = config.TERRAIN_ROOF
    polygons, height = np.asarray(polygons, dtype=object), np.asarray(height, float)
    parts, of = shapely.get_parts(polygons, return_index=True)
    ring, at = shapely.get_coordinates(shapely.get_exterior_ring(parts), return_index=True)
    came = today.copy()
    z = read_ground(today, m, ring[:, 0], ring[:, 1])
    first = np.flatnonzero(np.r_[True, np.diff(at) > 0])
    last = np.r_[first[1:], len(z)]
    base0 = np.minimum.reduceat(z, first)
    roof_at = lambda i, x, y: np.maximum(np.full(len(x), height[of[i]]), 0 if roofs is None else roofs(whole[of[i]], x, y, height[of[i]]))
    tree, line_tree, cell = shapely.STRtree(parts), shapely.STRtree(lines), m["cell_m"]
    held: set[int] = set()
    for _ in range(k["passes"]):
        base, top = np.minimum.reduceat(z, first), np.maximum.reduceat(z, first)
        # a large building's ground can stand higher inside than on its outline, so it is looked at from half the rise
        todo = np.flatnonzero(k["exag"] * (top - base) > height[of] * np.where(shapely.area(parts) >= k["large_m2"], 0.5, 1.0))
        cap: dict[tuple[int, int], tuple[float, int]] = {}   # the height wanted, and the building that wants it
        for i in todo:
            g = parts[i]
            x0, y0, x1, y1 = g.bounds
            step = max(k["sample_m"], np.sqrt(g.area / 4000))
            x, y = (v.ravel() for v in np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step)))
            on = shapely.contains_xy(g, x, y)
            if not on.any():
                continue
            covered = (k["exag"] * (read_ground(today, m, x[on], y[on]) - base[i]) > roof_at(i, x[on], y[on])).mean()
            if covered < k["share"] and covered * g.area < k["area_m2"]:
                continue
            x0, y0, x1, y1 = g.buffer(k["reach_m"]).bounds
            c, r = (np.arange(max(int((a - o) / cell), 0), min(int((b - o) / cell) + 1, n)) for a, b, o, n in
                    ((x0, x1, m["x0"], today.shape[1]), (y0, y1, m["y0"], today.shape[0])))
            c, r = (v.ravel() for v in np.meshgrid(c, r))
            bx, by = ring[first[i] + int(np.argmin(z[first[i]:last[i]]))]
            if wet[int(np.clip((by - m["y0"]) / cell, 0, today.shape[0] - 1)), int(np.clip((bx - m["x0"]) / cell, 0, today.shape[1] - 1))]:
                continue
            p = shapely.points(m["x0"] + (c + 0.5) * cell, m["y0"] + (r + 0.5) * cell)
            inside = shapely.intersects(g, p)
            q = shapely.get_coordinates(shapely.shortest_line(g, p))[::2]     # the roof over a cell, or the nearest to it
            limit = base[i] + np.maximum(roof_at(i, q[:, 0], q[:, 1]) - k["clear_m"], 0) / k["exag"]
            over = today[r, c] > limit
            near = over & ~inside & (shapely.distance(g, p) <= k["reach_m"])
            if near.any():
                q, other = tree.query(p, predicate="intersects")
                near[q[whole[of[other]] != whole[of[i]]]] = False
            hold = (inside & over) | near
            if hold.any() and len(lines):
                hold[np.unique(line_tree.query(p, predicate="intersects")[0])] = False
            for a, b, v in zip(r[hold].tolist(), c[hold].tolist(), limit[hold].tolist()):
                cap[a, b] = min(cap.get((a, b), (np.inf, 0)), (v, int(whole[of[i]])))
            if hold.any():
                held.add(int(i))
        if not cap:
            break
        rr, cc = np.array(list(cap)).T
        want, owner = np.array([v[0] for v in cap.values()], dtype=today.dtype), np.array([v[1] for v in cap.values()])
        # a cell that carries another building's base down with it keeps its height, until none does. (Another part of the same
        # building may come down: the wall between two parts stands on no surveyed ground either.)
        keep = np.zeros(len(rr), bool)
        where = np.full(today.shape, -1, np.int32)
        where[rr, cc] = np.arange(len(rr))
        gx, gy = (ring[:, 0] - m["x0"]) / cell - 0.5, (ring[:, 1] - m["y0"]) / cell - 0.5
        vc, vr = np.floor(gx).astype(int).clip(0, today.shape[1] - 2), np.floor(gy).astype(int).clip(0, today.shape[0] - 2)
        corner = np.stack([where[vr + a, vc + b] for a in (0, 1) for b in (0, 1)])
        touched = (corner >= 0).any(0)
        old = today[rr, cc].copy()
        for _ in range(20):
            today[rr, cc] = np.where(keep, old, want)
            now = np.minimum.reduceat(np.where(touched, read_ground(today, m, ring[:, 0], ring[:, 1]), z), first)
            sunk = touched & (now < base0 - k["drop_m"])[at] & (read_ground(today, m, ring[:, 0], ring[:, 1]) < base0[at] - k["drop_m"])
            bad = corner[:, sunk]
            bad = np.unique(bad[(bad >= 0) & (owner[bad] != whole[of[at[sunk]]])])
            bad = bad[~keep[bad]]
            if not len(bad):
                break
            keep[bad] = True
        z = read_ground(today, m, ring[:, 0], ring[:, 1])
        if not ((old - today[rr, cc]) > config.TERRAIN_STEP_M / 2).any():
            break
    down = came - today > config.TERRAIN_STEP_M / 2      # half a stored step is none
    still = down & (year == 0)
    pre[still] = today[still]
    return len(held), int(down.sum())
