"""Geometric sanity checks on today's (2026) roads, as the scene draws them: a report of every offender and a ratchet.

Run: uv run pipeline road-checks [--update-baseline]      report reports/road_checks.md
`pipeline validate` runs the same checks and fails when a count rises above data/manual/road_checks_baseline.json.

It reads the exported scene (data/scene) and changes nothing in it. Two sets of heights are used:
- true: the profile's own metres (`tgz`, or the ground where a line drapes), for grades, jumps, and vertical gaps;
- drawn: what the app draws at the ground's default exaggeration (GROUND_EXAG), for anything that is about what is
  seen (decks, columns, buildings). A road path is drawn at max(tgz*e - tgo*(e-1), ground*e) (scene/terrain.ts), a
  draped one at the higher of today's ground and the ground before a dated cut, at each of its own vertices.
The raised lines' decks and columns are not re-derived here: app/render/road_structures.ts builds them with the app's
own code (scene/elevated.ts) and writes them to a temporary file, so they follow any change to that rule.

Each check is a function of a `World`, so tests can build small ones by hand (tests/test_road_checks.py).
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
import time
import zlib
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree

from . import config, deck_checks, river_decks, wall_checks
from .binio import lonlat_to_scene, read_layer, scene_to_lonlat
from .paths import MANUAL, RAW, REPORTS, ROOT, SCENE

YEAR = 2026.0
TUNNEL_OFFSET = 20000.0      # terrain.TUNNEL_CODE_OFFSET: a tunnel vertex's z is stored as z - this
STEP_M = 5.0                 # lines are sampled at this spacing
GRADE_STEP_M = 10.0          # ... and grades and jumps at the profiles' own spacing (config.TERRAIN_PATH_STEP_M)
EXAG = 2.0                   # scene/terrain.ts GROUND_EXAG
BASELINE = MANUAL / "road_checks_baseline.json"
CLASS_NAMES = {1: "expressway", 2: "major arterial", 3: "minor arterial", 4: "collector", 5: "local", 6: "ramp"}
RAIL_CLS = 0

CHECKS = {
    "water": "Road on water: its surface within a clearance of the water level",
    "grade": "Too steep: a grade over the class's limit",
    "jump": "Sudden jump: a height change in one step, or between two pieces of a road end to end",
    "deck": "Deck and road apart: two lines level in the data drawn at different heights, or a bridge deck with its road below it",
    "crossing": "Crossing without a junction, the two less than a clearance apart",
    "deck_edge": "Deck coming down within the strip of a road it crosses (its end or abutment in the carriageway)",
    "tunnel": "Road drawn under the ground where the data has no tunnel",
    "mouth": "Road going under the ground with no opening drawn where it goes in",
    "column_road": "Column standing on a drawn road or track",
    "column_deck": "Column passing through another deck",
    "overlap": "Two roads' surfaces lying on each other away from a junction",
    "building_water": "Footprint over today's water",
    "building_road": "Footprint across a drawn road surface",
    "turn": "Turn too tight for the road: a radius under the minimum for its speed, away from intersections",
    **deck_checks.CHECKS,
    **wall_checks.CHECKS,
}
PLACED_CHECKS = ("crossing", "deck_edge", "jump", "mouth", "head_road")    # held to the baseline by place, not only by count
STRUCTURE_CHECKS = ("deck", "column_road", "column_deck", "bare_deck", "no_deck")    # they need the app's structures (node)


# --- the world ----------------------------------------------------------------------------------------------------------

@dataclass
class Lines:
    """Lines sampled every STEP_M: one row per sample. `line` indexes `n_lines` lines; `s` is the distance along, `L`
    the line's length, (ux, uy) the unit direction; `z` true metres, `h` drawn metres, `g` today's ground (true)."""
    x: np.ndarray
    y: np.ndarray
    z: np.ndarray
    h: np.ndarray
    g: np.ndarray
    tunnel: np.ndarray
    line: np.ndarray
    s: np.ndarray
    L: np.ndarray
    ux: np.ndarray
    uy: np.ndarray
    cls: np.ndarray            # per line
    width: np.ndarray          # per line
    ends: np.ndarray           # per line: [x0, y0, x1, y1]
    src: np.ndarray            # per line: its index in its layer
    start: np.ndarray          # per line: index of its first sample (n_lines + 1 entries)

    @property
    def n_lines(self) -> int:
        return len(self.cls)

    def of(self, i: int) -> slice:
        return slice(int(self.start[i]), int(self.start[i + 1]))


@dataclass
class Box:
    """A deck or a support of the raised lines, drawn metres: per corner (x, y), bottom, and top."""
    set: str
    role: int                  # 0 deck, 1 support
    src: int                   # its line's index in that set's layer
    xy: np.ndarray
    bottom: np.ndarray
    top: np.ndarray
    lvl: int = 0


@dataclass
class World:
    roads: Lines
    rail: Lines
    water: np.ndarray = field(default_factory=lambda: np.empty(0, object))     # today's water polygons
    boxes: list[Box] | None = None                                             # None: structures not built
    buildings: tuple[np.ndarray, np.ndarray, np.ndarray] | None = None         # polygons, drawn base, height
    outlines: np.ndarray | None = None   # whole buildings' outlines, which `buildings` may hold in parts; None: each its own
    tunnels: np.ndarray = field(default_factory=lambda: np.empty(0, object))   # the data's tunnel ways
    openings: np.ndarray | None = None   # the portals' dark openings in plan (pipeline/portals.py); None: no such file
    names: "Names | None" = None
    speeds: np.ndarray | None = None     # per road line: OSM maxspeed, mph, nan where no way matches; None: not read
    source: Lines | None = None          # the City's own centerline, unshifted, to tell our kinks from its turns
    rail_kind: np.ndarray | None = None  # per rail line: the rail layer's kind (1 railroad, 2 transit); None: all railroad
    walls: "list[wall_checks.Wall] | None" = None             # the trenches' retaining walls
    heads: "list[wall_checks.Head] | None" = None             # the tunnel portals' headwalls and openings
    ground: "Callable[[float, float], float] | None" = None   # today's ground at a point, true metres
    yards: "tuple[dict, dict] | None" = None                 # the rail_yards layer and the profiles, for its bridges


class Names:
    """A street name for a point: the nearest City centerline (data/raw/streets.geojson), or nothing."""

    def __init__(self, geoms: np.ndarray | None = None, names: np.ndarray | None = None):
        self.names = names
        self.tree = shapely.STRtree(geoms) if geoms is not None and len(geoms) else None

    @classmethod
    def load(cls) -> "Names":
        p = RAW / "streets.geojson"
        if not p.exists():
            return cls()
        import geopandas as gpd
        from .geom import to_scene_xy
        s = gpd.read_file(p)
        return cls(np.asarray(to_scene_xy(s.geometry).values), s["stname"].fillna("").to_numpy())

    def at(self, x: float, y: float) -> str:
        if self.tree is None:
            return ""
        i = self.tree.query_nearest(shapely.Point(x, y), max_distance=30.0)
        return str(self.names[i[0]]) if len(i) else ""


def build_lines(parts: list[dict]) -> Lines:
    """Lines from their vertices. Each part: x, y, z (true, per vertex), h (drawn), g (ground), tunnel, cls, width,
    src. A vertex pair longer than STEP_M is filled by straight interpolation, which is what a path layer draws."""
    cols: dict[str, list] = defaultdict(list)
    cls, width, ends, src, start = [], [], [], [], [0]
    for k, p in enumerate(parts):
        x, y = np.asarray(p["x"], float), np.asarray(p["y"], float)
        seg = np.hypot(np.diff(x), np.diff(y))
        keep = np.r_[True, seg > 1e-6]
        x, y, seg = x[keep], y[keep], seg[seg > 1e-6]
        if len(x) < 2:
            continue
        vs = np.r_[0.0, np.cumsum(seg)]
        n = np.maximum(1, np.ceil(seg / STEP_M - 1e-9).astype(int))
        s = np.r_[np.concatenate([vs[i] + seg[i] * np.arange(n[i]) / n[i] for i in range(len(n))]), vs[-1]]
        out = {"x": np.interp(s, vs, x), "y": np.interp(s, vs, y)}
        for f in ("z", "h", "g"):
            out[f] = np.interp(s, vs, np.asarray(p[f], float)[keep])
        tun = np.asarray(p["tunnel"], bool)[keep]
        out["tunnel"] = np.interp(s, vs, tun.astype(float)) > 0.99
        j = np.clip(np.searchsorted(vs, s, side="right") - 1, 0, len(seg) - 1)
        out["ux"] = (np.diff(x) / seg)[j]
        out["uy"] = (np.diff(y) / seg)[j]
        out["s"] = s
        out["L"] = np.full(len(s), vs[-1])
        out["line"] = np.full(len(s), len(cls), np.int64)
        for f, v in out.items():
            cols[f].append(v)
        cls.append(int(p["cls"]))
        width.append(float(p["width"]))
        ends.append((x[0], y[0], x[-1], y[-1]))
        src.append(int(p.get("src", k)))
        start.append(start[-1] + len(s))
    names = ("x", "y", "z", "h", "g", "tunnel", "line", "s", "L", "ux", "uy")
    a = {f: np.concatenate(cols[f]) if cols[f] else np.empty(0, bool if f == "tunnel" else float) for f in names}
    a["line"] = a["line"].astype(np.int64)
    return Lines(**a, cls=np.array(cls, int), width=np.array(width, float),
                 ends=np.array(ends, float).reshape(-1, 4), src=np.array(src, np.int64), start=np.array(start, np.int64))


# --- loading ------------------------------------------------------------------------------------------------------------

class Terrain:
    """The exported ground (terrain.bin), bilinear as the app reads it (scene/terrain.ts groundAt)."""

    def __init__(self, scene: Path):
        m = json.loads((scene / "terrain.json").read_text())
        nx, ny = m["nx"], m["ny"]
        raw = zlib.decompress((scene / m["file"]).read_bytes())
        res = np.frombuffer(raw, "<i2", nx * ny).reshape(ny, nx)
        q = np.cumsum(res.astype(np.int32), axis=0, dtype=np.int32)
        np.cumsum(q, axis=1, dtype=np.int32, out=q)
        self.today = (q * m["step_m"]).astype(np.float32)
        gb = np.frombuffer(raw, "<u2", nx * ny, nx * ny * 2).reshape(ny, nx)
        year = gb >> 7
        d = (gb & 127).astype(np.int16)
        d[d > 63] -= 128
        self.upper = self.today + np.where(year > 0, np.maximum(d, 0) * 0.5, 0.0).astype(np.float32)
        self.meta = m

    def _at(self, a: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        m = self.meta
        gx, gy = (np.asarray(x) - m["x0"]) / m["cell_m"] - 0.5, (np.asarray(y) - m["y0"]) / m["cell_m"] - 0.5
        cx = np.clip(np.floor(gx).astype(int), 0, m["nx"] - 2)
        cy = np.clip(np.floor(gy).astype(int), 0, m["ny"] - 2)
        fx, fy = np.clip(gx - cx, 0, 1), np.clip(gy - cy, 0, 1)
        lo = a[cy, cx] * (1 - fx) + a[cy, cx + 1] * fx
        hi = a[cy + 1, cx] * (1 - fx) + a[cy + 1, cx + 1] * fx
        return lo * (1 - fy) + hi * fy

    def now(self, x, y) -> np.ndarray:
        return self._at(self.today, x, y)

    def over(self, x, y) -> np.ndarray:
        """The higher of today's ground and the ground before a dated cut: what an overlay drapes on."""
        return self._at(self.upper, x, y)


def line_parts(layer: dict, prof: dict | None, which: int, terrain: Terrain, cls_of, width_of) -> list[dict]:
    """The layer's lines standing in YEAR, with their profiles applied as scene/terrain.ts applyProfiles does."""
    a = layer
    si, pos = a["startIndices"], a["positions"].reshape(-1, 2)
    ks: dict[int, int] = {}
    if prof is not None:
        live = (prof["which"] == which) & (prof["from"] <= YEAR) & (prof["until"] > YEAR)
        for k in np.nonzero(live)[0]:
            ks[int(prof["src"][k])] = int(k)
        ppos, psi = prof["positions"].reshape(-1, 2), prof["startIndices"]
    out = []
    for i in np.nonzero((a["start"] <= YEAR) & (a["end"] > YEAR))[0]:
        i = int(i)
        k = ks.get(i)
        if k is None:
            q = pos[si[i]:si[i + 1]].astype(float)
            g = terrain.now(q[:, 0], q[:, 1])
            z = terrain.over(q[:, 0], q[:, 1])
            h, tun = z * EXAG, np.zeros(len(q), bool)
        else:
            q = ppos[psi[k]:psi[k + 1]].astype(float)
            tgz = prof["tgz"][psi[k]:psi[k + 1]].astype(float)
            tgo = prof["tgo"][psi[k]:psi[k + 1]].astype(float)
            g = terrain.now(q[:, 0], q[:, 1])
            drape, tun = (tgz > -10000) & (tgz <= -9000), tgz < -10000
            true = np.where(tun, tgz + TUNNEL_OFFSET, tgz)
            on = terrain.over(q[:, 0], q[:, 1])
            z = np.where(drape, on, np.where(tun, true, np.maximum(true, g)))
            h = np.where(drape, on * EXAG,
                         np.where(tun, true * EXAG - tgo * (EXAG - 1), np.maximum(true * EXAG - tgo * (EXAG - 1), g * EXAG)))
        out.append({"x": q[:, 0], "y": q[:, 1], "z": z, "h": h, "g": g, "tunnel": tun,
                    "cls": cls_of(i), "width": width_of(i), "src": i})
    return out


def water_polys(scene: Path) -> np.ndarray:
    _, a = read_layer(scene, "water")
    si, pos = a["startIndices"].astype(np.int64), a["positions"].reshape(-1, 2).astype(float)
    live = np.nonzero((a["start"] <= YEAR) & (a["end"] > YEAR))[0]
    n = (si[live + 1] - si[live]).astype(np.int64)
    idx = np.repeat(si[live], n) + (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n))
    return shapely.polygons(shapely.linearrings(pos[idx], indices=np.repeat(np.arange(len(live)), n)))


def read_boxes(path: Path) -> list[Box]:
    b = path.read_bytes()
    cut = b.index(b"\n")
    head = json.loads(b[:cut])
    a = np.frombuffer(b[cut + 1:], "<f4")
    out, o = [], 0
    for _ in range(head["boxes"]):
        s, role, src, lvl, y0, y1, n = a[o:o + 7]
        n = int(n)
        v = a[o + 7:o + 7 + 4 * n].reshape(n, 4).astype(float)
        o += 7 + 4 * n
        if y0 <= YEAR < y1:
            out.append(Box(head["sets"][int(s)], int(role), int(src), v[:, :2], v[:, 2], v[:, 3], int(lvl)))
    return out


def build_boxes(scene: Path) -> tuple[list[Box] | None, str]:
    """The raised lines' decks and supports by the app's own code (app/render/road_structures.ts), or why not."""
    app = ROOT / "app"
    npx = shutil.which("npx")
    if npx is None or not (app / "node_modules" / "vite-node").exists():
        return None, "node or app/node_modules is missing (run `npm install` in app/)"
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "structures.bin"
        r = subprocess.run([npx, "vite-node", "render/road_structures.ts", str(scene.resolve()), str(out)],
                           cwd=app, capture_output=True, text=True, timeout=600)
        if r.returncode or not out.exists():
            return None, f"road_structures.ts failed: {(r.stderr or r.stdout).strip()[-600:]}"
        return read_boxes(out), ""


def data_tunnels() -> np.ndarray:
    """The ways OpenStreetMap tags as tunnels (the profiles' own sources, data/raw/osm_structures.json and the city
    streets' osm_street_tunnels.json)."""
    els = []
    for f in ("osm_structures.json", "osm_street_tunnels.json"):
        if (RAW / f).exists():
            els += json.loads((RAW / f).read_text(encoding="utf-8"))["elements"]
    if not els:
        return np.empty(0, object)
    out = []
    for e in els:
        t = e.get("tags", {})
        if t.get("tunnel") not in (None, "no") or t.get("covered") == "yes":
            g = e.get("geometry") or []
            if len(g) > 1:
                x, y = lonlat_to_scene(np.array([q["lon"] for q in g]), np.array([q["lat"] for q in g]))
                out.append(shapely.LineString(np.c_[x, y]))
    return np.array(out, object)


def load_openings(scene: Path) -> np.ndarray | None:
    """The plan of every opening the tunnel portals draw (tunnel_portals.json, its `opening` boxes)."""
    p = scene / "tunnel_portals.json"
    if not p.exists():
        return None
    d = json.loads(p.read_text(encoding="utf-8"))
    xy, k = np.array(d["xy"], float).reshape(-1, 2), d["materials"].index("opening")
    return np.array([shapely.Polygon(xy[d["si"][b]:d["si"][b + 1]]) for b in range(d["count"]) if d["mat"][b] == k], object)


def load_buildings(scene: Path, terrain: Terrain) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    _, a = read_layer(scene, "buildings")
    si, pos = a["startIndices"].astype(np.int64), a["positions"].reshape(-1, 2).astype(float)
    live = np.nonzero((a["start"] <= YEAR) & (a["end"] > YEAR) & (a["height"] > 0))[0]
    live = live[(si[live + 1] - si[live]) >= 3]
    n = si[live + 1] - si[live]
    idx = np.repeat(si[live], n) + (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n))
    rings = shapely.linearrings(pos[idx], indices=np.repeat(np.arange(len(live)), n))
    polys = shapely.polygons(rings)
    first = pos[si[live]]
    lift = np.where(a["tier"][live] == 0, a["material"][live], 0) * config.OVER_STREET["step_m"]   # a part over a street
    return polys, terrain.over(first[:, 0], first[:, 1]) * EXAG + lift, a["height"][live].astype(float)


def speed_ways(scene: Path = SCENE) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    """OpenStreetMap's posted speeds: (scene x/y lines, mph, highway tag), read from the Pennsylvania extract
    (config.OSM_RAIL_EXTRACTS[0]) and cached in the scene folder. None if neither is there."""
    import geopandas as gpd
    import pandas as pd
    cache, src = scene / "road_check_maxspeed.parquet", Path(config.OSM_RAIL_EXTRACTS[0])
    if not cache.exists() or (src.exists() and src.stat().st_mtime > cache.stat().st_mtime):
        if not src.exists():
            return None
        import pyogrio
        pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
        w = pyogrio.read_dataframe(src, layer="lines", bbox=config.SCENE_BBOX,
                                   where="highway IS NOT NULL AND other_tags LIKE '%maxspeed%'")
        v = w.other_tags.str.extract(r'"maxspeed"=>"(\d+) ?mph"')[0]
        gpd.GeoDataFrame({"mph": pd.to_numeric(v), "highway": w.highway}, geometry=w.geometry,
                         crs="EPSG:4326").dropna(subset=["mph"]).to_parquet(cache)
    from .geom import to_scene_xy
    w = gpd.read_parquet(cache)
    return np.asarray(to_scene_xy(w.geometry).values), w.mph.to_numpy(float), w.highway.to_numpy(str)


def match_speeds(R: Lines, ways: tuple[np.ndarray, np.ndarray, np.ndarray]) -> np.ndarray:
    """Per road line, the median speed of the OSM ways beside its samples: a way of the same kind (motorway or trunk
    for an expressway, a link for a ramp, another road for a street), within reach and running the same way."""
    geoms, mph, highway = ways
    parts = []
    for i, g in enumerate(geoms):
        xy = shapely.get_coordinates(g)
        link = highway[i].endswith("_link")
        kind = 6 if link else 1 if highway[i] in ("motorway", "trunk") else 5
        parts.append({"x": xy[:, 0], "y": xy[:, 1], "z": np.zeros(len(xy)), "h": np.zeros(len(xy)), "g": np.zeros(len(xy)),
                      "tunnel": np.zeros(len(xy), bool), "cls": kind, "width": 0.0, "src": i})
    W = build_lines(parts)
    out = np.full(R.n_lines, np.nan)
    if not len(W.x) or not len(R.x):
        return out
    kind_r = np.where(np.isin(R.cls, (1, 6)), R.cls, 5)[R.line]
    lines, speeds = [], []
    cos = np.cos(np.radians(config.ROAD_CHECK_PARALLEL_DEG))
    for kind in (1, 5, 6):
        ia, ib, lat = neighbours(R, W, config.ROAD_CHECK_SPEED_NEAR_M, mask=kind_r == kind)
        ok = (W.cls[W.line[ib]] == kind) & (np.abs(R.ux[ia] * W.ux[ib] + R.uy[ia] * W.uy[ib]) >= cos)
        ia, ib, lat = ia[ok], ib[ok], lat[ok]
        near = np.lexsort((lat, ia))                              # the nearest way of each sample
        first = near[np.unique(ia[near], return_index=True)[1]]
        lines.append(R.line[ia[first]])
        speeds.append(mph[W.src[W.line[ib[first]]]])
    lines, speeds = np.concatenate(lines), np.concatenate(speeds)
    order = np.argsort(lines, kind="stable")
    ids, at = np.unique(lines[order], return_index=True)
    for k, v in zip(ids, np.split(speeds[order], at[1:])):
        out[k] = float(np.median(v))
    return out


def source_lines() -> Lines | None:
    """The City's street centerline as it comes (data/raw/streets.geojson), for the classes the scene draws: what the
    drawn line was before the curb shift and simplification; and the Delaware bridges' own lines, which it follows past
    the county line (river_decks.carry). Flat: only its shape is used."""
    p = RAW / "streets.geojson"
    if not p.exists():
        return None
    import geopandas as gpd
    from .geom import to_scene_xy
    s = gpd.read_file(p)
    cls = s["class"].replace(config.STREET_CLASS_SCENE)
    keep = cls.isin(config.STREET_CLASSES_RENDERED)
    parts = []
    lines = [*zip(cls[keep], to_scene_xy(s.geometry[keep]).values), *((2, g) for g in river_decks.deck_lines())]
    for c, g in lines:
        for piece in shapely.get_parts(g):
            xy = shapely.get_coordinates(piece)
            zero = np.zeros(len(xy))
            parts.append({"x": xy[:, 0], "y": xy[:, 1], "z": zero, "h": zero, "g": zero, "tunnel": zero.astype(bool),
                          "cls": int(c), "width": 0.0})
    return build_lines(parts)


def load_world(scene: Path = SCENE, log=print) -> tuple[World, str]:
    """The world from an exported scene, and why the structures are missing ("" if they are not)."""
    t0 = time.time()
    terrain = Terrain(scene)
    _, roads = read_layer(scene, "roads")
    prof = read_layer(scene, "terrain_profiles")[1] if (scene / "terrain_profiles.json").exists() else None
    r = build_lines(line_parts(roads, prof, 0, terrain, lambda i: roads["cls"][i], lambda i: roads["width"][i]))
    if (scene / "rail.json").exists():
        _, rail = read_layer(scene, "rail")
        rl = build_lines(line_parts(rail, prof, 1, terrain, lambda i: RAIL_CLS, lambda i: config.ROAD_CHECK_RAIL_WIDTH_M))
        rail_kind = rail["kind"][rl.src].astype(int) if "kind" in rail else None
    else:
        rl, rail_kind = build_lines([]), None
    log(f"  lines read: {r.n_lines:,} road, {rl.n_lines:,} rail ({time.time() - t0:.0f} s)")
    boxes, why = build_boxes(scene)
    log(f"  structures: {len(boxes):,} boxes ({time.time() - t0:.0f} s)" if boxes is not None else f"  structures: {why}")
    w = World(r, rl, water_polys(scene), boxes, load_buildings(scene, terrain), tunnels=data_tunnels(), names=Names.load(),
              openings=load_openings(scene))
    if (scene / "buildings_joined.parquet").exists():
        import geopandas as gpd
        from .geom import to_scene_xy
        w.outlines = np.asarray(to_scene_xy(gpd.read_parquet(scene / "buildings_joined.parquet", columns=["geometry"]).geometry).values)
    w.source = source_lines()
    w.rail_kind = rail_kind
    if prof is not None and (scene / "rail_yards.json").exists():
        w.yards = (read_layer(scene, "rail_yards")[1], prof)
    w.walls = wall_checks.load(scene, EXAG)
    w.heads = wall_checks.load_heads(scene, EXAG)
    w.ground = lambda x, y: float(terrain.now(np.array([x]), np.array([y]))[0])
    ways = speed_ways(scene)
    w.speeds = match_speeds(r, ways) if ways is not None else None
    if w.speeds is not None:
        log(f"  speeds: OSM maxspeed on {np.isfinite(w.speeds).sum():,} of {r.n_lines:,} road lines")
    log(f"  water, buildings, names read ({time.time() - t0:.0f} s)")
    return w, why


# --- shared helpers -----------------------------------------------------------------------------------------------------

def inside(points_x, points_y, polys: np.ndarray) -> np.ndarray:
    """Which points fall in any of the polygons."""
    out = np.zeros(len(points_x), bool)
    if len(polys) and len(points_x):
        i, _ = shapely.STRtree(polys).query(shapely.points(points_x, points_y), predicate="intersects")
        out[i] = True
    return out


def runs(mask: np.ndarray, line: np.ndarray) -> list[tuple[int, int]]:
    """The [first, last] sample ranges of each unbroken stretch of `mask` within one line."""
    idx = np.nonzero(mask)[0]
    if not len(idx):
        return []
    cut = np.nonzero((np.diff(idx) > 1) | (np.diff(line[idx]) != 0))[0]
    return list(zip(idx[np.r_[0, cut + 1]], idx[np.r_[cut, len(idx) - 1]]))


def per_line(found: list[dict]) -> list[dict]:
    """One offender per line (or pair of lines), its worst."""
    best: dict = {}
    for f in found:
        k = f["key"]
        if k not in best or f["value"] > best[k]["value"]:
            best[k] = f
    return sorted(best.values(), key=lambda f: -f["value"])


def per_building(w: World, found: list[dict]) -> list[dict]:
    """One offender per building, its worst: a building drawn in parts (measured roof levels, a tower on its base) is one.
    Each offender's key is its polygon's place in `w.buildings`; a part belongs to the outline it stands in."""
    if w.outlines is not None and found:
        k = np.array([f["key"] for f in found])
        at, whole = shapely.STRtree(w.outlines).query(shapely.point_on_surface(w.buildings[0][k]), predicate="intersects")
        of = dict(zip(at[::-1].tolist(), whole[::-1].tolist()))
        found = [{**f, "key": ("outline", of[i]) if i in of else f["key"]} for i, f in enumerate(found)]
    return per_line(found)


def name_of(w: World, R: Lines, i: int) -> str:
    """A line's street name: the City centerline nearest its own middle."""
    if w.names is None:
        return ""
    s = R.of(i)
    m = (s.start + s.stop) // 2
    return w.names.at(R.x[m], R.y[m])


def place(w: World, x: float, y: float, value: float, key, what: str, cls: int | None = None,
          name: str | None = None) -> dict:
    lon, lat = scene_to_lonlat(np.array([x]), np.array([y]))
    return {"lon": float(lon[0]), "lat": float(lat[0]), "x": float(x), "y": float(y), "value": float(value),
            "key": key, "what": what, "name": name if name is not None else (w.names.at(x, y) if w.names else ""),
            "cls": "" if cls is None else CLASS_NAMES.get(int(cls), "rail")}


def grid_samples(R: Lines, step: float) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Each line taken every `step` (and at its end), in pairs: (first sample, next, distance, line). A sliver at a
    line's end is left in; the callers drop pairs shorter than ROAD_CHECK_GRADE_MIN_DS_M."""
    k = np.floor(R.s / step + 1e-6).astype(np.int64)
    new = np.r_[True, (k[1:] != k[:-1]) | (R.line[1:] != R.line[:-1])]
    last = np.r_[R.line[1:] != R.line[:-1], True]
    i = np.nonzero(new | last)[0]
    a, b = i[:-1], i[1:]
    same = R.line[a] == R.line[b]
    a, b = a[same], b[same]
    return a, b, R.s[b] - R.s[a], R.line[a]


# --- the checks ---------------------------------------------------------------------------------------------------------

def check_water(w: World) -> tuple[list[dict], dict]:
    R = w.roads
    wet = inside(R.x, R.y, w.water) & ~R.tunnel
    level = R.g + config.TERRAIN_WATER_DROP_M        # the water's surface over its bed (terrain.py)
    gap = R.z - level
    low = wet & (gap < config.ROAD_CHECK_WATER_CLEAR_M)
    for lon, lat, rad in config.ROAD_CHECK_FORDS:
        fx, fy = lonlat_to_scene(np.array([lon]), np.array([lat]))
        low &= np.hypot(R.x - fx[0], R.y - fy[0]) > rad
    out = []
    for a, b in runs(low, R.line):
        L = float(R.s[b] - R.s[a])
        if L < config.ROAD_CHECK_WATER_MIN_M:
            continue
        m = (a + b) // 2
        i = int(R.line[a])
        out.append(place(w, R.x[m], R.y[m], L, i, f"{L:.0f} m at {float(np.median(gap[a:b + 1])):.1f} m over the water",
                         R.cls[i], name_of(w, R, i)))
    return per_line(out), {"gap over water, m (wet road samples)": gap[wet]}


def grades(w: World) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    R = w.roads
    a, b, ds, line = grid_samples(R, GRADE_STEP_M)
    ok = ~(R.tunnel[a] | R.tunnel[b]) & (ds >= config.ROAD_CHECK_GRADE_MIN_DS_M)
    a, b, ds, line = a[ok], b[ok], ds[ok], line[ok]
    return a, b, ds, line, np.abs(R.z[b] - R.z[a])


def check_grade(w: World) -> tuple[list[dict], dict]:
    R = w.roads
    a, b, ds, line, dz = grades(w)
    g = dz / ds
    cls = R.cls[line]
    limit = np.array([config.ROAD_CHECK_GRADE_MAX.get(int(c), 1.0) for c in range(int(R.cls.max(initial=0)) + 1)])
    out = [place(w, R.x[a[k]], R.y[a[k]], g[k], int(line[k]), f"{g[k]:.0%} over {ds[k]:.0f} m ({dz[k]:.1f} m)", cls[k],
                 name_of(w, R, int(line[k])))
           for k in np.nonzero(g > limit[cls])[0]]
    dist = {f"grade, {CLASS_NAMES.get(int(c), c)}": g[cls == c] for c in np.unique(cls)}
    return per_line(out), dist


def joints(R: Lines):
    """Pairs of line ends that meet and run on into each other: (sample a, sample b)."""
    n = R.n_lines
    if n == 0:
        return []
    first, last = R.start[:-1], R.start[1:] - 1
    idx = np.r_[first, last]
    ux, uy = np.r_[-R.ux[first], R.ux[last]], np.r_[-R.uy[first], R.uy[last]]       # pointing out of the line
    owner = np.r_[np.arange(n), np.arange(n)]
    cos = np.cos(np.radians(config.ROAD_CHECK_JOINT_TURN_DEG))
    out = []
    for p, q in cKDTree(np.c_[R.x[idx], R.y[idx]]).query_pairs(config.ROAD_CHECK_JOINT_M):
        if owner[p] != owner[q] and -(ux[p] * ux[q] + uy[p] * uy[q]) >= cos:
            out.append((int(idx[p]), int(idx[q])))
    return out


def check_jump(w: World) -> tuple[list[dict], dict]:
    R = w.roads
    a, b, ds, line, dz = grades(w)
    out = [place(w, R.x[a[k]], R.y[a[k]], dz[k], ("in", int(line[k])), f"{dz[k]:.1f} m in one {ds[k]:.0f} m step",
                 R.cls[line[k]], name_of(w, R, int(line[k]))) for k in np.nonzero(dz > config.ROAD_CHECK_JUMP_M)[0]]
    steps = []
    for p, q in joints(R):
        if R.tunnel[p] or R.tunnel[q]:
            continue
        d = abs(R.z[p] - R.z[q])
        steps.append(d)
        if d > config.ROAD_CHECK_JOINT_JUMP_M:
            i, j = int(R.line[p]), int(R.line[q])
            out.append(place(w, R.x[p], R.y[p], d, ("joint", min(i, j), max(i, j)), f"{d:.1f} m where two pieces meet",
                             R.cls[i], name_of(w, R, i)))
    return per_line(out), {"height change in one step, m": dz, "step between pieces end to end, m": np.array(steps)}


def neighbours(A: Lines, B: Lines, radius: float, k: int = 12, mask: np.ndarray | None = None):
    """For A's samples (those in `mask`), the samples of B beside them: (ia, ib, lateral distance). A B sample is
    beside an A sample when the offset along B's direction is at most STEP_M, so the lateral offset is the distance to
    B's line."""
    ia = np.nonzero(mask)[0] if mask is not None else np.arange(len(A.x))
    if not len(ia) or not len(B.x):
        return np.empty(0, int), np.empty(0, int), np.empty(0)
    _, j = cKDTree(np.c_[B.x, B.y]).query(np.c_[A.x[ia], A.y[ia]], k=k, distance_upper_bound=radius)
    j = j.reshape(len(ia), k)
    ia = np.repeat(ia, k)
    j = j.ravel()
    ok = j < len(B.x)
    ia, j = ia[ok], j[ok]
    dx, dy = A.x[ia] - B.x[j], A.y[ia] - B.y[j]
    along = np.abs(dx * B.ux[j] + dy * B.uy[j])
    lat = np.abs(dx * B.uy[j] - dy * B.ux[j])
    ok = along <= STEP_M
    return ia[ok], j[ok], lat[ok]


def at_shared_node(R: Lines, ia: np.ndarray, ib: np.ndarray) -> np.ndarray:
    """Which sample pairs lie within ROAD_CHECK_JUNCTION_M of a point where their two lines meet end to end."""
    out = np.zeros(len(ia), bool)
    ea, eb = R.ends[R.line[ia]], R.ends[R.line[ib]]
    for p in (0, 2):
        for q in (0, 2):
            meet = np.hypot(ea[:, p] - eb[:, q], ea[:, p + 1] - eb[:, q + 1]) <= config.ROAD_CHECK_NODE_M
            out |= meet & (np.hypot(R.x[ia] - ea[:, p], R.y[ia] - ea[:, p + 1]) <= config.ROAD_CHECK_JUNCTION_M)
    return out


def check_overlap(w: World) -> tuple[list[dict], dict]:
    R = w.roads
    ia, ib, lat = neighbours(R, R, config.ROAD_CHECK_NEAR_M, mask=~R.tunnel)
    la, lb = R.line[ia], R.line[ib]
    depth = (R.width[la] + R.width[lb]) / 2 - lat    # how far the two surfaces lie over each other
    par = np.abs(R.ux[ia] * R.ux[ib] + R.uy[ia] * R.uy[ib]) >= np.cos(np.radians(config.ROAD_CHECK_PARALLEL_DEG))
    ok = (la != lb) & ~R.tunnel[ib] & par & (depth > 0) & (np.abs(R.z[ia] - R.z[ib]) < config.ROAD_CHECK_LEVEL_M)
    k = np.nonzero(ok)[0]
    ok[k] = ~at_shared_node(R, ia[k], ib[k])
    seen = depth[ok]
    ok &= depth > config.ROAD_CHECK_OVERLAP_M
    deep = np.zeros(len(R.x))
    other = np.full(len(R.x), -1)
    order = np.argsort(depth[ok])
    deep[ia[ok][order]] = depth[ok][order]
    other[ia[ok][order]] = lb[ok][order]
    out = []
    for a, b in runs(deep > 0, R.line):
        L = float(R.s[b] - R.s[a])
        if L < config.ROAD_CHECK_OVERLAP_MIN_M:
            continue
        m = (a + b) // 2
        i, j = int(R.line[a]), int(other[m])
        d = float(np.median(deep[a:b + 1]))
        out.append(place(w, R.x[m], R.y[m], L, (min(i, j), max(i, j)),
                         f"{L:.0f} m, {d:.1f} m deep, with {name_of(w, R, j)} "
                         f"({CLASS_NAMES.get(int(R.cls[j]), '?')})", R.cls[i], name_of(w, R, i)))
    return per_line(out), {"overlap depth of parallel surfaces on one level, m": seen}


def segments(R: Lines) -> tuple[np.ndarray, np.ndarray]:
    """Every sample pair of a line as a segment: the first sample's index, and the geometry."""
    a = np.nonzero(R.line[:-1] == R.line[1:])[0]
    xy = np.stack([np.c_[R.x[a], R.y[a]], np.c_[R.x[a + 1], R.y[a + 1]]], axis=1)
    return a, shapely.linestrings(xy)


def road_crossings(R: Lines):
    """Where two roads' centrelines cross away from a junction and a tunnel, steeply, and one of them is an expressway,
    a ramp, or off the ground: (p, q, t, u, X, Y, za, zb), p and q the two lines' samples before the crossing, t and u
    the fractions to it, za and zb their heights there. None when there are no segments."""
    a, seg = segments(R)
    if not len(a):
        return None
    p, q = shapely.STRtree(seg).query(seg, predicate="intersects")
    keep = (p < q) & (R.line[a[p]] != R.line[a[q]])
    p, q = a[p[keep]], a[q[keep]]
    ax, ay = R.x[p], R.y[p]
    bx, by = R.x[p + 1] - ax, R.y[p + 1] - ay
    cx, cy = R.x[q] - ax, R.y[q] - ay
    dx, dy = R.x[q + 1] - R.x[q], R.y[q + 1] - R.y[q]
    den = bx * dy - by * dx
    ok = np.abs(den) > 1e-9
    p, q, ax, ay, bx, by, cx, cy, dx, dy, den = (v[ok] for v in (p, q, ax, ay, bx, by, cx, cy, dx, dy, den))
    t = (cx * dy - cy * dx) / den
    u = (cx * by - cy * bx) / den
    X, Y = ax + t * bx, ay + t * by
    i, j = R.line[p], R.line[q]

    def at_end(line):
        e = R.ends[line]
        return np.minimum(np.hypot(X - e[:, 0], Y - e[:, 1]), np.hypot(X - e[:, 2], Y - e[:, 3]))

    junction = (at_end(i) <= config.ROAD_CHECK_CROSS_END_M) | (at_end(j) <= config.ROAD_CHECK_CROSS_END_M)
    tun = R.tunnel[p] | R.tunnel[p + 1] | R.tunnel[q] | R.tunnel[q + 1]
    za, zb = R.z[p] * (1 - t) + R.z[p + 1] * t, R.z[q] * (1 - u) + R.z[q + 1] * u
    # two streets on the ground crossing without a node is how the centerline draws many junctions; only a crossing
    # with an expressway or a ramp, or with a line off the ground, is a structure's business
    off = (np.abs(za - (R.g[p] * (1 - t) + R.g[p + 1] * t)) > 0.5) | (np.abs(zb - (R.g[q] * (1 - u) + R.g[q + 1] * u)) > 0.5)
    hard = np.isin(R.cls[i], (1, 6)) | np.isin(R.cls[j], (1, 6)) | off
    # lines meeting at a shallow angle are a merge or a gore drawn a little across, not a crossing
    steep = np.abs(den) / (np.hypot(bx, by) * np.hypot(dx, dy)) > np.sin(np.radians(config.ROAD_CHECK_PARALLEL_DEG))
    real = ~junction & ~tun & hard & steep
    return tuple(v[real] for v in (p, q, t, u, X, Y, za, zb))


def check_crossing(w: World) -> tuple[list[dict], dict]:
    R = w.roads
    cr = road_crossings(R)
    if cr is None:
        return [], {}
    p, q, t, u, X, Y, za, zb = cr
    i, j = R.line[p], R.line[q]
    dz = np.abs(za - zb)
    out = [place(w, X[k], Y[k], config.ROAD_CHECK_CLEARANCE_M - dz[k], (min(int(i[k]), int(j[k])), max(int(i[k]), int(j[k]))),
                 f"{dz[k]:.1f} m apart: {CLASS_NAMES.get(int(R.cls[i[k]]))} with {name_of(w, R, int(j[k]))} "
                 f"({CLASS_NAMES.get(int(R.cls[j[k]]))})", R.cls[i[k]], name_of(w, R, int(i[k])))
           for k in np.nonzero(dz < config.ROAD_CHECK_CLEARANCE_M)[0]]
    return per_line(out), {"vertical gap at a crossing with no junction, m": dz}


def check_deck_edge(w: World) -> tuple[list[dict], dict]:
    """A deck that clears the road it crosses at the centreline (else `crossing` has it) but comes down within that
    road's strip: its end, or its abutment, stands in the carriageway. The upper line is taken over the lower's width
    (half of it each side, along the upper at the angle between them, at most ROAD_CHECK_EDGE_REACH_M)."""
    R = w.roads
    cr = road_crossings(R)
    if cr is None:
        return [], {}
    p, q, t, u, X, Y, za, zb = cr
    out, gaps = [], []
    for k in np.nonzero(np.abs(za - zb) >= config.ROAD_CHECK_CLEARANCE_M)[0]:
        up, lo, tu = (p[k], q[k], t[k]) if za[k] > zb[k] else (q[k], p[k], u[k])
        i, j = int(R.line[up]), int(R.line[lo])
        sin = abs(float(R.ux[up] * R.uy[lo] - R.uy[up] * R.ux[lo]))
        reach = min(float(R.width[j]) / 2 / max(sin, 1e-3), config.ROAD_CHECK_EDGE_REACH_M)
        s0 = R.s[up] + tu * (R.s[up + 1] - R.s[up])
        sl = R.of(i)
        near = np.nonzero(np.abs(R.s[sl] - s0) <= reach)[0] + sl.start
        if not len(near) or R.tunnel[near].any():
            continue
        zl = min(za[k], zb[k])
        gap = float(R.z[near].min() - zl)
        gaps.append(gap)
        if gap < config.ROAD_CHECK_CLEARANCE_M:
            out.append(place(w, X[k], Y[k], config.ROAD_CHECK_CLEARANCE_M - gap, (i, j),
                             f"{gap:.1f} m over the edge of {name_of(w, R, j)} ({CLASS_NAMES.get(int(R.cls[j]))}), "
                             f"{abs(za[k] - zb[k]):.1f} m over its centreline", R.cls[i], name_of(w, R, i)))
    return per_line(out), {"least gap over a crossed road's strip, m": np.array(gaps)}


def check_tunnel(w: World) -> tuple[list[dict], dict]:
    R = w.roads
    tree = shapely.STRtree(w.tunnels) if len(w.tunnels) else None
    seen = []
    for lat, lon, rad, _ in config.ROAD_CHECK_TUNNELS_SEEN:
        sx, sy = lonlat_to_scene(np.array([lon]), np.array([lat]))
        seen.append((sx[0], sy[0], rad))
    out, lengths = [], []
    for a, b in runs(R.tunnel, R.line):
        x, y = R.x[a:b + 1], R.y[a:b + 1]
        near = np.zeros(len(x), bool)
        if tree is not None:
            hit, _ = tree.query(shapely.points(x, y), predicate="dwithin", distance=config.ROAD_CHECK_TUNNEL_NEAR_M)
            near[hit] = True
        L = float(R.s[b] - R.s[a]) + STEP_M
        lengths.append(L)
        if near.mean() >= config.ROAD_CHECK_TUNNEL_SHARE:
            continue
        m = (a + b) // 2
        if any(np.hypot(R.x[m] - sx, R.y[m] - sy) <= rad for sx, sy, rad in seen):
            continue
        i = int(R.line[a])
        depth = float(np.max(R.g[a:b + 1] - R.z[a:b + 1]))
        out.append(place(w, R.x[m], R.y[m], L, i, f"{L:.0f} m under the ground (up to {depth:.0f} m down), "
                         f"{near.mean():.0%} of it near a tunnel the data has", R.cls[i], name_of(w, R, i)))
    return per_line(out), {"length drawn under the ground, m": np.array(lengths)}


def check_mouth(w: World) -> tuple[list[dict], dict]:
    """Each place where a road goes from the open to under the ground, with no portal's opening on its line there: the road is drawn
    running into the landscape. A road whose line ends under the ground counts where another goes on from there in the
    open, running its way. Ground that stands less than ROAD_CHECK_MOUTH_COVER_M over the hidden stretch hides nothing."""
    R = w.roads
    if w.openings is None:
        return [], {}
    tree = shapely.STRtree(w.openings) if len(w.openings) else None
    first, last = R.start[:-1].astype(int), R.start[1:].astype(int) - 1
    ends = np.r_[first, last]
    at = cKDTree(np.c_[R.x[ends], R.y[ends]]) if len(ends) else None
    cosmin = np.cos(np.radians(config.ROAD_CHECK_PARALLEL_DEG))
    out, gaps = [], []
    for a, b in runs(R.tunnel, R.line):
        if (R.g[a:b + 1] - R.z[a:b + 1]).max() < config.ROAD_CHECK_MOUTH_COVER_M:
            continue
        i = int(R.line[a])
        for e, edge in ((a, first[i]), (b, last[i])):
            if e == edge:
                on = [int(ends[j]) for j in at.query_ball_point((R.x[e], R.y[e]), config.ROAD_CHECK_JOINT_M)]
                if not any(R.line[q] != i and not R.tunnel[q] and abs(R.ux[q] * R.ux[e] + R.uy[q] * R.uy[e]) >= cosmin for q in on):
                    continue
            # an opening the road itself runs through: a railroad's beside it is not its own
            p = shapely.Point(R.x[e], R.y[e])
            k = slice(max(e - int(config.ROAD_CHECK_MOUTH_M / STEP_M), first[i]), min(e + int(config.ROAD_CHECK_MOUTH_M / STEP_M), last[i]) + 1)
            way = shapely.LineString(np.c_[R.x[k], R.y[k]])
            near = w.openings[tree.query(way, predicate="intersects")] if tree is not None else []
            d = float(shapely.distance(p, near).min()) if len(near) else np.inf
            gaps.append(min(d, 1000.0))
            if d > config.ROAD_CHECK_MOUTH_M:
                up = float((R.g[a:b + 1] - R.z[a:b + 1]).max())
                out.append(place(w, R.x[e], R.y[e], up, (i, int(e)), f"goes {up:.0f} m under the ground for {R.s[b] - R.s[a] + STEP_M:.0f} m; "
                                 "no opening within " + f"{config.ROAD_CHECK_MOUTH_M:g} m", R.cls[i], name_of(w, R, i)))
    return per_line(out), {"from where a road goes under the ground to the nearest opening, m": np.array(gaps)}


def in_poly(xy: np.ndarray, px: np.ndarray, py: np.ndarray) -> np.ndarray:
    x0, y0 = xy[:, 0], xy[:, 1]
    x1, y1 = np.roll(x0, -1), np.roll(y0, -1)
    with np.errstate(divide="ignore", invalid="ignore"):
        cross = ((y0[None, :] > py[:, None]) != (y1[None, :] > py[:, None])) & \
                (px[:, None] < (x1 - x0) * (py[:, None] - y0) / (y1 - y0) + x0)
    return cross.sum(axis=1) % 2 == 1


class BoxGrid:
    CELL = 50.0

    def __init__(self, boxes: list[Box]):
        self.boxes = boxes
        self.cells: dict[tuple[int, int], list[int]] = defaultdict(list)
        for k, b in enumerate(boxes):
            (x0, y0), (x1, y1) = b.xy.min(axis=0) // self.CELL, b.xy.max(axis=0) // self.CELL
            for cx in range(int(x0), int(x1) + 1):
                for cy in range(int(y0), int(y1) + 1):
                    self.cells[cx, cy].append(k)

    def at(self, x: float, y: float) -> list[int]:
        return self.cells.get((int(x // self.CELL), int(y // self.CELL)), [])


class Surfaces:
    """The drawn road and rail surfaces near a point."""

    def __init__(self, w: World):
        self.sets = [(w.roads, "road"), (w.rail, "rail")]
        self.trees = [cKDTree(np.c_[R.x, R.y]) if len(R.x) else None for R, _ in self.sets]

    def under(self, x: float, y: float, margin: float = 0.0):
        """(Lines, sample, lateral distance, kind) for every surface covering (x, y)."""
        for (R, kind), tree in zip(self.sets, self.trees):
            if tree is None:
                continue
            for j in tree.query_ball_point((x, y), r=config.ROAD_CHECK_NEAR_M):
                if R.tunnel[j]:
                    continue
                dx, dy = x - R.x[j], y - R.y[j]
                if abs(dx * R.ux[j] + dy * R.uy[j]) > STEP_M / 2 + 0.01:
                    continue
                lat = abs(dx * R.uy[j] - dy * R.ux[j])
                if lat <= R.width[R.line[j]] / 2 - margin:
                    yield R, j, lat, kind


def along_axis(box: Box, ux: float, uy: float) -> bool:
    """Whether a direction runs along a deck box (a ring of four corners: ends at corners 0-3 and 1-2)."""
    if len(box.xy) != 4:
        return False
    a, b = (box.xy[0] + box.xy[3]) / 2, (box.xy[1] + box.xy[2]) / 2
    d = b - a
    n = float(np.hypot(*d))
    return n > 1e-6 and abs(d[0] * ux + d[1] * uy) / n >= np.cos(np.radians(config.ROAD_CHECK_PARALLEL_DEG))


def thickness(b: Box) -> float:
    """A box's shortest side in plan, m."""
    return float(np.hypot(*(np.roll(b.xy, -1, axis=0) - b.xy).T).min())


def columns(w: World) -> list[Box]:
    return [b for b in w.boxes or [] if b.role == 1 and b.top.max() - b.bottom.min() >= config.ROAD_CHECK_COLUMN_MIN_M
            and thickness(b) >= config.ROAD_CHECK_COLUMN_THIN_M]


def check_column_road(w: World) -> tuple[list[dict], dict]:
    if w.boxes is None:
        return [], {}
    S = Surfaces(w)
    decks = BoxGrid([b for b in w.boxes if b.role == 0])
    out = []
    for c in columns(w):
        cx, cy = c.xy.mean(axis=0)
        zb, zt = float(c.bottom.min()), float(c.top.max())
        probes = np.vstack([[cx, cy], c.xy * 0.8 + 0.2 * np.array([cx, cy])])
        # the deck this column holds up: a street running along under an elevated line stands among its columns
        own = [decks.boxes[k] for k in decks.at(cx, cy) if decks.boxes[k].set == c.set and decks.boxes[k].src == c.src
               and in_poly(decks.boxes[k].xy, np.array([cx]), np.array([cy]))[0]]
        hit = None
        for px, py in probes:
            for R, j, lat, kind in S.under(px, py, config.ROAD_CHECK_COLUMN_MARGIN_M):
                z = float(R.h[j])
                if not zb - 0.5 <= z <= zt - config.ROAD_CHECK_COLUMN_HEAD_M:
                    continue
                i = int(R.line[j])
                if (c.set in ("rail", "rail_el") and kind == "road" and R.cls[i] not in (1, 6) and own
                        and along_axis(own[0], R.ux[j], R.uy[j])):
                    continue
                hit = (R, j, i, kind, z)
                break
            if hit:
                break
        if hit:
            R, j, i, kind, z = hit
            out.append(place(w, cx, cy, zt - zb, (c.set, c.src, round(cx), round(cy)),
                             f"{c.set} column on a {CLASS_NAMES.get(int(R.cls[i]), 'rail')} surface at {z:.1f} m "
                             f"(column {zb:.1f} to {zt:.1f} drawn)", R.cls[i],
                             name_of(w, R, i) if kind == "road" else None))
    return sorted(out, key=lambda f: -f["value"]), {}


def check_column_deck(w: World) -> tuple[list[dict], dict]:
    if w.boxes is None:
        return [], {}
    decks = BoxGrid([b for b in w.boxes if b.role == 0 and b.top.max() - b.bottom.min() <= config.ROAD_CHECK_DECK_MAX_M])
    out = []
    for c in columns(w):
        cx, cy = c.xy.mean(axis=0)
        zb, zt = float(c.bottom.min()), float(c.top.max())
        for k in decks.at(cx, cy):
            d = decks.boxes[k]
            if d.set == c.set and d.src == c.src:
                continue
            lo, hi = float(d.bottom.mean()), float(d.top.mean())
            if lo > zt - config.ROAD_CHECK_COLUMN_HEAD_M or hi < zb + 0.5:
                continue
            if c.set == "street" and d.set == "landmark" and zt <= hi:
                continue   # a street bridge's own column: it ends inside the measured deck, which the street's slab lies on
            level = c.set == d.set or {c.set, d.set} == {"street", "road"}   # a street's bridge beside a ramp's or an expressway's
            if level and zt <= hi + config.ROAD_CHECK_COLUMN_IN_M:
                continue   # two lines side by side on one level: the column ends in its neighbour's slab, and holds up both
            if not in_poly(d.xy, np.array([cx]), np.array([cy]))[0]:
                continue
            out.append(place(w, cx, cy, zt - zb, (c.set, c.src, round(cx), round(cy)),
                             f"{c.set} column through a {d.set} deck at {hi:.1f} m (column {zb:.1f} to {zt:.1f} drawn)"))
            break
    return sorted(out, key=lambda f: -f["value"]), {}


def check_deck(w: World) -> tuple[list[dict], dict]:
    """Two ways a deck and a road come apart. (1) Two lines the data puts level (true heights within
    ROAD_CHECK_LEVEL_SAME_M) that lie on each other in plan but are drawn apart: at the ground's exaggeration a height
    with no `tgo` scales and a structure's does not, so one is drawn metres over the other, a bare deck over a road.
    (2) A landmark's or street bridge's deck box with a road running along it more than ROAD_CHECK_DECK_BELOW_M under
    its top (less than the clearance of a bridge over it: deeper is a road passing under), and none on its top.
    The raised lines' own decks are built from their road's heights, so they cannot part from it."""
    R = w.roads
    ia, ib, lat = neighbours(R, R, config.ROAD_CHECK_NEAR_M)
    la, lb = R.line[ia], R.line[ib]
    over = (la != lb) & (lat < (R.width[la] + R.width[lb]) / 2 - config.ROAD_CHECK_OVERLAP_M) & ~R.tunnel[ia] & ~R.tunnel[ib]
    over &= np.abs(R.z[ia] - R.z[ib]) < config.ROAD_CHECK_LEVEL_SAME_M
    gap = R.h[ia] - R.h[ib]
    built = gap - EXAG * (R.z[ia] - R.z[ib])      # the part the exaggeration puts there (a difference of `tgo`)
    seen = np.abs(built[over])
    over &= (gap > config.ROAD_CHECK_DECK_BELOW_M) & (built > config.ROAD_CHECK_DECK_BELOW_M)
    apart = np.zeros(len(R.x))
    order = np.argsort(gap[over])
    apart[ia[over][order]] = gap[over][order]
    out = []
    for a, b in runs(apart > 0, R.line):
        m = a + int(np.argmax(apart[a:b + 1]))
        i = int(R.line[a])
        out.append(place(w, R.x[m], R.y[m], apart[m], ("level", i),
                         f"drawn {apart[m]:.1f} m over a road level with it in the data, {R.s[b] - R.s[a]:.0f} m",
                         R.cls[i], name_of(w, R, i)))
    below = []
    if w.boxes is not None:
        S = Surfaces(w)
        for d in w.boxes:
            if d.set != "landmark" or d.role != 0 or d.lvl != 0 or len(d.xy) != 4:
                continue
            if d.top.max() - d.bottom.min() > config.ROAD_CHECK_DECK_MAX_M or thickness(d) < config.ROAD_CHECK_DECK_MIN_W_M:
                continue
            cx, cy = d.xy.mean(axis=0)
            top = float(d.top.mean())
            on, under = False, []
            for Q, j, _, _ in S.under(cx, cy):
                if not along_axis(d, Q.ux[j], Q.uy[j]):
                    continue
                gap_ = top - float(Q.h[j])
                below.append(gap_)
                if abs(gap_) <= config.ROAD_CHECK_DECK_BELOW_M:
                    on = True
                elif 0 < gap_ < config.ROAD_CHECK_CLEARANCE_M * EXAG:
                    under.append((gap_, Q, j))
            if under and not on:
                g, Q, j = max(under, key=lambda u: u[0])
                out.append(place(w, cx, cy, g, ("landmark", round(cx / 100), round(cy / 100)),
                                 f"bridge deck at {top:.1f} m with its road {g:.1f} m under it", Q.cls[Q.line[j]],
                                 name_of(w, Q, int(Q.line[j])) if Q is R else None))
    return per_line(out), {"of the drawn gap between lines level in the data, the part the exaggeration makes, m": seen,
                           "road under a landmark deck's top, m": np.array(below)}


def check_building_water(w: World) -> tuple[list[dict], dict]:
    if w.buildings is None:
        return [], {}
    polys, _, height = w.buildings
    wet = shapely.STRtree(w.water) if len(w.water) else None
    if wet is None:
        return [], {}
    c = shapely.centroid(polys)
    hit, _ = wet.query(c, predicate="intersects")
    out, shares = [], []
    for k in np.unique(hit):
        ring = shapely.get_coordinates(polys[k])
        pts = np.vstack([ring[:-1], (ring[:-1] + ring[1:]) / 2, shapely.get_coordinates(c[k])])
        share = float(inside(pts[:, 0], pts[:, 1], w.water[wet.query(polys[k])]).mean())
        shares.append(share)
        if share >= config.ROAD_CHECK_BUILDING_WET_SHARE:
            cx, cy = shapely.get_coordinates(c[k])[0]
            out.append(place(w, cx, cy, float(shapely.area(polys[k])), int(k),
                             f"{shapely.area(polys[k]):.0f} m2, {share:.0%} over water, {height[k]:.0f} m high"))
    return per_building(w, out), {"share of a footprint over water (centre wet)": np.array(shares)}


def check_building_road(w: World) -> tuple[list[dict], dict]:
    if w.buildings is None:
        return [], {}
    polys, base, height = w.buildings
    R = w.roads
    use = np.nonzero(~R.tunnel)[0]
    half = R.width[R.line[use]] / 2 - config.ROAD_CHECK_BUILDING_MARGIN_M
    px = np.concatenate([R.x[use] + side * half * R.uy[use] for side in (-1, 0, 1)])
    py = np.concatenate([R.y[use] - side * half * R.ux[use] for side in (-1, 0, 1)])
    j = np.concatenate([use] * 3)
    pi, bi = shapely.STRtree(polys).query(shapely.points(px, py), predicate="intersects")
    j = j[pi]
    h = R.h[j]
    hits = (h >= base[bi] - 0.5) & (h <= base[bi] + height[bi] - 0.5)
    got: dict[tuple[int, int], list[int]] = defaultdict(list)
    for b, s in zip(bi[hits], j[hits]):
        got[int(b), int(R.line[s])].append(int(s))
    out, lengths = [], []
    for (b, i), s in got.items():
        L = float(R.s[s].max() - R.s[s].min()) + STEP_M
        lengths.append(L)
        if L < config.ROAD_CHECK_BUILDING_MIN_M:
            continue
        m = sorted(s)[len(s) // 2]
        out.append(place(w, R.x[m], R.y[m], L, b, f"{L:.0f} m of road through a {height[b]:.0f} m footprint "
                         f"of {shapely.area(polys[b]):.0f} m2", R.cls[i], name_of(w, R, i)))
    return per_building(w, out), {"length of road through a footprint, m": np.array(lengths)}


def road_nodes(R: Lines) -> list[list[tuple[int, int]]]:
    """Line ends grouped where they meet: each node a list of (line, 0 for its first end or 1 for its last)."""
    pts = R.ends.reshape(-1, 2)
    parent = list(range(len(pts)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    if len(pts):
        for p, q in cKDTree(pts).query_pairs(config.ROAD_CHECK_NODE_M):
            if p // 2 != q // 2:
                parent[root(p)] = root(q)
    nodes: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for i in range(len(pts)):
        nodes[root(i)].append((i // 2, i % 2))
    return list(nodes.values())


def chains(R: Lines, names: list[str]) -> tuple[list[list[tuple[int, bool]]], np.ndarray]:
    """The roads as one would drive them: lists of (line, reversed), and the intersections (points where three or more
    ends meet, one of them a street's). Two ends join where they are the only two (two streets only under one name: a
    change of name there is a street corner); at a fork, an expressway runs on along its straightest pair."""
    link: dict[tuple[int, int], tuple[int, int]] = {}
    corners = []
    fast = np.isin(R.cls, (1, 6))
    first, last = R.start[:-1], R.start[1:] - 1

    def out_of(e):                 # the unit direction pointing out of the line at that end
        i, side = e
        k = first[i] if side == 0 else last[i]
        s = -1.0 if side == 0 else 1.0
        return s * R.ux[k], s * R.uy[k]

    for node in road_nodes(R):
        if len(node) >= 3 and any(not fast[i] for i, _ in node):
            i, side = node[0]
            corners.append(R.ends[i, 2 * side:2 * side + 2])
        if len(node) == 2:
            a, b = node
            (ax, ay), (bx, by) = out_of(a), out_of(b)
            back = ax * bx + ay * by > -np.cos(np.radians(config.ROAD_CHECK_TURN_BACK_DEG))    # a fork's two arms
            if not back and fast[a[0]] == fast[b[0]] and (fast[a[0]] or names[a[0]] == names[b[0]]):
                link[a], link[b] = b, a
        elif len(node) >= 3:
            main = [e for e in node if R.cls[e[0]] == 1]
            best, pair = -1.0, None
            for n, a in enumerate(main):
                for b in main[n + 1:]:
                    (ax, ay), (bx, by) = out_of(a), out_of(b)
                    straight = -(ax * bx + ay * by)
                    if straight > best:
                        best, pair = straight, (a, b)
            if pair and best >= np.cos(np.radians(config.ROAD_CHECK_JOINT_TURN_DEG)):
                link[pair[0]], link[pair[1]] = pair[1], pair[0]
    seen = np.zeros(R.n_lines, bool)
    out = []
    # from the open ends first, then whatever is left (rings)
    starts = [(i, s) for i in range(R.n_lines) for s in (0, 1) if (i, s) not in link] + [(i, 0) for i in range(R.n_lines)]
    for i, side in starts:
        if seen[i]:
            continue
        chain = []
        while not seen[i]:
            seen[i] = True
            chain.append((i, side == 1))
            nxt = link.get((i, 1 - side))
            if nxt is None:
                break
            i, side = nxt
        out.append(chain)
    return out, np.array(corners, float).reshape(-1, 2)


def circle(ax, ay, bx, by, cx, cy) -> tuple[np.ndarray, np.ndarray]:
    """The radius of the circle through three points (inf if in line), and the turn from chord ab to chord bc, degrees."""
    ux, uy, vx, vy = bx - ax, by - ay, cx - bx, cy - by
    cross = ux * vy - uy * vx
    a, b, c = np.hypot(vx, vy), np.hypot(cx - ax, cy - ay), np.hypot(ux, uy)
    with np.errstate(divide="ignore", invalid="ignore"):
        r = np.where(np.abs(cross) > 1e-9, a * b * c / (2 * np.abs(cross)), np.inf)
    return r, np.degrees(np.abs(np.arctan2(cross, ux * vx + uy * vy)))


def min_radius(mph: float, cls: int) -> float:
    """The tightest curve (m) for the speed: R = V^2 / (15 (e + f)) feet."""
    table = config.ROAD_CHECK_SIDE_FRICTION
    f = float(np.interp(mph, sorted(table), [table[k] for k in sorted(table)]))
    return mph ** 2 / (15.0 * (config.ROAD_CHECK_SUPERELEVATION[int(cls)] + f)) * 0.3048


def turns_along(x: np.ndarray, y: np.ndarray, line: np.ndarray):
    """The bends of one chain of samples: (x, y, line, radius, turn in degrees) at each of its vertices. The circle
    goes through the vertex and a point each way along the line, both as far off as the shorter of the two straight runs
    there: at least ROAD_CHECK_TURN_HALF_M, so that noise does not count, and at most ROAD_CHECK_TURN_REACH_M, so that
    a curve drawn with long straights reads as its own radius."""
    half, reach = config.ROAD_CHECK_TURN_HALF_M, config.ROAD_CHECK_TURN_REACH_M
    d = np.hypot(np.diff(x), np.diff(y))
    keep = np.r_[True, d > 1e-6]
    x, y, line = x[keep], y[keep], line[keep]
    if len(x) < 3:
        return (np.empty(0),) * 5
    s = np.r_[0.0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
    _, bend = circle(x[:-2], y[:-2], x[1:-1], y[1:-1], x[2:], y[2:])
    v = np.r_[0, np.flatnonzero(bend > 0.2) + 1, len(x) - 1]        # the vertices: where the direction changes
    i = v[1:-1]
    h = np.clip(np.minimum(s[i] - s[v[:-2]], s[v[2:]] - s[i]), half, reach)
    fits = (s[i] - half >= -1e-6) & (s[i] + half <= s[-1] + 1e-6)
    i = i[fits]
    h = np.minimum(h[fits], np.minimum(s[i], s[-1] - s[i]))
    r, turn = circle(np.interp(s[i] - h, s, x), np.interp(s[i] - h, s, y), x[i], y[i],
                     np.interp(s[i] + h, s, x), np.interp(s[i] + h, s, y))
    return x[i], y[i], line[i], r, turn


def chain_xy(R: Lines, chain: list[tuple[int, bool]]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    xs = [R.x[R.of(i)][::-1 if rev else 1] for i, rev in chain]
    ys = [R.y[R.of(i)][::-1 if rev else 1] for i, rev in chain]
    return np.concatenate(xs), np.concatenate(ys), np.concatenate([np.full(len(v), i) for v, (i, _) in zip(xs, chain)])


def lane_drops(R: Lines, chain: list[tuple[int, bool]]) -> np.ndarray:
    """For each sample of `chain_xy`, how far (x, y) its piece stands aside of the chain's first piece because lanes were
    dropped or added on one side at the joins between: where one piece ends beside the next's start, one curb of the two
    runs on in line and the other steps, the middle line steps by half the change of width, though no car turns. Only
    that much is taken: a step that leaves neither curb in line, or a bend, is the road's own. (Two ends within the same
    tolerance of each other are taken as one point: a gap of centimetres would have the bend there read over a metre.)"""
    off, out = np.zeros(2), []
    for n, (i, rev) in enumerate(chain):
        if n:
            j, jrev = chain[n - 1]
            p = R.ends[j, 0:2] if jrev else R.ends[j, 2:4]
            q = R.ends[i, 2:4] if rev else R.ends[i, 0:2]
            k, m = (R.start[j] if jrev else R.start[j + 1] - 1), (R.start[i + 1] - 1 if rev else R.start[i])
            u = np.array([R.ux[k], R.uy[k]]) * (-1 if jrev else 1) + np.array([R.ux[m], R.uy[m]]) * (-1 if rev else 1)
            u /= max(np.hypot(*u), 1e-9)
            left = np.array([-u[1], u[0]])
            step, half = float((q - p) @ left), (R.width[i] - R.width[j]) / 2
            drop = abs(abs(step) - abs(half)) <= config.ROAD_CHECK_LANE_DROP_M and abs(float((q - p) @ u)) <= config.ROAD_CHECK_LANE_DROP_M
            if drop or np.hypot(*(q - p)) <= config.ROAD_CHECK_LANE_DROP_M:
                off = off + (q - p)
        out.append(np.tile(off, (R.start[i + 1] - R.start[i], 1)))
    return np.concatenate(out)


def source_turns(S: Lines) -> tuple[np.ndarray, np.ndarray]:
    """The bends of the City's own centerline: their points and radii."""
    none = [""] * S.n_lines
    pts, radii = [np.empty((0, 2))], [np.empty(0)]
    for chain in chains(S, none)[0]:
        x, y, _, r, turn = turns_along(*chain_xy(S, chain))
        ok = turn >= config.ROAD_CHECK_TURN_MIN_DEG
        pts.append(np.c_[x[ok], y[ok]])
        radii.append(r[ok])
    return np.concatenate(pts), np.concatenate(radii)


def check_turn(w: World) -> tuple[list[dict], dict]:
    """Turns tighter than the road's speed allows, on the centreline as drawn, away from intersections. On a street,
    only a turn the drawing made: the City's own centerline is not as tight there. So too on a ramp, down to the radius
    of ROAD_CHECK_LOOP_MPH (and a middle line that steps where a lane is dropped is no turn: `lane_drops`): the City's 2025 aerial photos show loops built tighter than the class's speed allows
    (tools/junction_photos.py). A tighter ramp, or an expressway's own lanes, is flagged whoever drew the kink."""
    R = w.roads
    names = [name_of(w, R, i) for i in range(R.n_lines)]
    runs_on, corners = chains(R, names)
    near_corner = cKDTree(corners) if len(corners) else None
    speed = w.speeds if w.speeds is not None else np.full(R.n_lines, np.nan)
    src_xy, src_r = source_turns(w.source) if w.source is not None else (np.empty((0, 2)), np.empty(0))
    src = cKDTree(src_xy) if len(src_r) else None
    found: list[dict] = []
    radii: dict[int, list[np.ndarray]] = defaultdict(list)
    for chain in runs_on:
        x, y, line = chain_xy(R, chain)
        aside = lane_drops(R, chain)
        px, py, lm, r, turn = turns_along(x - aside[:, 0], y - aside[:, 1], line)      # the lanes' path, not the middle line's
        if not len(px):
            continue
        by = {int(i): aside[k] for k, i in enumerate(line)}
        px, py = (v + np.array([by[int(i)][c] for i in lm]) for c, v in enumerate((px, py)))
        lm = lm.astype(int)
        cls = R.cls[lm]
        free = np.ones(len(px), bool)
        if near_corner is not None:
            free = near_corner.query(np.c_[px, py])[0] > config.ROAD_CHECK_TURN_JUNCTION_M
        posted = speed[lm]
        mph = np.where(np.isfinite(posted), posted, [config.ROAD_CHECK_DESIGN_MPH[int(c)] for c in cls])
        mph = np.where(cls == 6, np.minimum(mph, config.ROAD_CHECK_DESIGN_MPH[6]), mph)    # a loop ramp is meant to be tight
        need = np.array([min_radius(v, c) for v, c in zip(mph, cls)])
        turning = free & (turn >= config.ROAD_CHECK_TURN_MIN_DEG)
        for c in np.unique(cls[turning]):
            radii[int(c)].append(r[turning & (cls == c)])
        bad = turning & (r < need)
        if src is not None:
            loop = (cls == 6) & (r >= min_radius(config.ROAD_CHECK_LOOP_MPH, 6))
            for k in np.flatnonzero(bad & (loop | ~np.isin(cls, (1, 6)))):
                near = src.query_ball_point((px[k], py[k]), config.ROAD_CHECK_TURN_SOURCE_M)
                bad[k] = not any(src_r[j] <= r[k] / config.ROAD_CHECK_TURN_TIGHTER for j in near)
        # one offender to a bend: flagged vertices within a window of the last one belong to it
        group: list[int] = []
        for k in [*np.flatnonzero(bad), None]:
            if group and (k is None or np.hypot(px[k] - px[group[-1]], py[k] - py[group[-1]]) > 2 * config.ROAD_CHECK_TURN_HALF_M):
                m = min(group, key=lambda j: r[j] / need[j])
                how = "posted" if np.isfinite(posted[m]) and mph[m] == posted[m] else "assumed"
                joined = len(chain) > 1 and np.hypot(R.ends[lm[m], [0, 2]] - px[m], R.ends[lm[m], [1, 3]] - py[m]).min() \
                    <= config.ROAD_CHECK_TURN_HALF_M
                found.append(place(w, px[m], py[m], need[m] / r[m], (int(lm[m]), round(float(px[m])), round(float(py[m]))),
                                   f"radius {r[m]:.0f} m, {mph[m]:.0f} mph ({how}) needs {need[m]:.0f} m"
                                   + (", at a join of two pieces" if joined else ""), int(cls[m]), names[lm[m]]))
                group = []
            if k is not None:
                group.append(int(k))
    found.sort(key=lambda o: -o["value"])
    dist = {f"radius where turning, {CLASS_NAMES[c]} (m)": np.concatenate(v) for c, v in sorted(radii.items())}
    return found, dist


FUNCS = {"turn": check_turn, "water": check_water, "grade": check_grade, "jump": check_jump, "deck": check_deck, "crossing": check_crossing, "deck_edge": check_deck_edge,
         "tunnel": check_tunnel, "mouth": check_mouth, "column_road": check_column_road, "column_deck": check_column_deck,
         "overlap": check_overlap, "building_water": check_building_water, "building_road": check_building_road, **deck_checks.FUNCS, **wall_checks.FUNCS}


def run_checks(w: World, log=lambda s: None) -> dict[str, dict]:
    """Every check that can run on this world: {id: {count, offenders, dist, seconds}}."""
    out = {}
    for cid, f in FUNCS.items():
        if cid in STRUCTURE_CHECKS and w.boxes is None and cid != "deck":
            continue
        if cid == "turn" and w.speeds is None:        # counts with and without the posted speeds would differ
            continue
        t = time.time()
        offenders, dist = f(w)
        out[cid] = {"count": len(offenders), "offenders": offenders, "dist": dist, "seconds": time.time() - t}
        log(f"  {cid}: {len(offenders):,} ({out[cid]['seconds']:.1f} s)")
    return out


# --- the baseline, the report, the ratchet ------------------------------------------------------------------------------

def read_baseline(path: Path = BASELINE) -> dict[str, dict]:
    return json.loads(path.read_text(encoding="utf-8"))["checks"] if path.exists() else {}


def lowered(base: dict[str, dict], counts: dict[str, int]) -> dict[str, dict]:
    """The baseline after --update-baseline: new checks take their count, others only go down (a count that went up
    keeps the old baseline: raising one is an edit by hand, with a reason)."""
    out = {k: dict(v) for k, v in base.items()}
    for k, n in counts.items():
        if k not in out:
            out[k] = {"count": n}
        elif n < out[k]["count"]:
            out[k]["count"] = n
    return out


def new_places(offenders: list[dict], places: list[list[float]]) -> list[dict]:
    """The offenders that stand more than ROAD_CHECK_SAME_PLACE_M from every place (longitude, latitude) of the baseline."""
    if not offenders:
        return []
    if not places:
        return list(offenders)
    bx, by = lonlat_to_scene(np.array([p[0] for p in places]), np.array([p[1] for p in places]))
    return [o for o in offenders if np.hypot(bx - o["x"], by - o["y"]).min() > config.ROAD_CHECK_SAME_PLACE_M]


def lowered_places(base: dict[str, dict], found: dict[str, list[dict]]) -> dict[str, dict]:
    """The baseline's places after --update-baseline: a check with none takes today's; the others only lose the places
    that are mended. A new place is added by hand, with a reason."""
    out = {k: dict(v) for k, v in base.items()}
    for k in PLACED_CHECKS:
        if k not in found or k not in out:
            continue
        old = out[k].get("places")
        keep = found[k] if old is None else [o for o in found[k] if o not in new_places(found[k], old)]
        out[k]["places"] = sorted({(round(float(o["lon"]), 5), round(float(o["lat"]), 5)) for o in keep})
    return out


def ratchet_places(found: dict[str, list[dict]], base: dict[str, dict], err) -> None:
    """A count can fall while a new fault appears (four were mended for each one made): a fault at a place the baseline
    does not list is an error whatever the count."""
    for k in PLACED_CHECKS:
        if k in found and "places" in base.get(k, {}):
            for o in new_places(found[k], base[k]["places"]):
                err(f"road check {k}: a new place, {o['lon']:.5f},{o['lat']:.5f}: {o['what']}")


def write_baseline(base: dict[str, dict], path: Path = BASELINE) -> None:
    note = ("Offenders of pipeline/road_checks.py on today's roads that validate allows. `--update-baseline` only lowers "
            "them. To raise one, edit its count here by hand and give a `reason`. `places` (longitude, latitude) are "
            "where the offenders stand: one anywhere else is an error whatever the count.")
    text = json.dumps({"note": note, "checks": {k: base[k] for k in CHECKS if k in base}}, indent=1)
    text = re.sub(r"\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]", r"[\1, \2]", text)    # a place to a line
    path.write_text(text + "\n", encoding="utf-8")


def ratchet(counts: dict[str, int], base: dict[str, dict], err, warn) -> None:
    for k, n in counts.items():
        if k not in base:
            err(f"road check {k}: {n} offenders and no baseline (run `pipeline road-checks --update-baseline`)")
            continue
        limit = base[k]["count"]
        if n > limit:
            err(f"road check {k}: {n} offenders, the baseline is {limit} (reports/road_checks.md)")
        elif n:
            warn(f"road check {k}: {n} offenders (baseline {limit})" + (": lower the baseline with --update-baseline" if n < limit else ""))


def stats(v: np.ndarray) -> str:
    v = np.asarray(v, float)
    v = v[np.isfinite(v)]
    if not len(v):
        return "| 0 | | | | | | |"
    q = np.percentile(v, [1, 50, 90, 99, 99.9])
    return f"| {len(v):,} | " + " | ".join(f"{x:.3g}" for x in q) + f" | {v.max():.3g} |"


def thresholds() -> list[str]:
    return [f"- `{k}` = {getattr(config, k)!r}" for k in sorted(vars(config)) if k.startswith("ROAD_CHECK_") and k != "ROAD_CHECK_CASES"]


def spread(offenders: list[dict], n: int) -> list[dict]:
    """The worst `n`, one to a place: an offender within ROAD_CHECK_LIST_APART_M of a worse one listed is passed over."""
    out: list[dict] = []
    for o in offenders:
        if all(np.hypot(o["x"] - q["x"], o["y"] - q["y"]) > config.ROAD_CHECK_LIST_APART_M for q in out):
            out.append(o)
            if len(out) == n:
                break
    return out


def report(res: dict, base: dict, why: str, seconds: float, worst: int = 20) -> str:
    out = ["# Road checks", "", "Generated by `uv run pipeline road-checks` (pipeline/road_checks.py); do not edit by "
           "hand. Today's (2026) roads in data/scene, as drawn. Heights: true metres for grades, jumps, and gaps; drawn "
           f"metres (ground x{EXAG:g}) for decks, columns, and footprints. A count is of places (mostly one per road "
           "piece or pair), not of samples. Every limit is a heuristic in pipeline/config.py.", ""]
    if why:
        out += [f"**The structure checks did not run: {why}**", ""]
    out += [f"Run time: {seconds:.0f} s.", "", "| check | what it flags | offenders | baseline |", "|---|---|---|---|"]
    for k, title in CHECKS.items():
        n = res[k]["count"] if k in res else "not run"
        out.append(f"| {k} | {title} | {n} | {base.get(k, {}).get('count', '')} |")
    out += ["", "## Where the cases of 13 December 2026 are", "",
            f"Offenders within each place's radius (config.ROAD_CHECK_CASES; the lists below show only the worst 20 of each "
            "check; `uv run pipeline road-checks` rewrites this).", "",
            "| case | lat, lon | " + " | ".join(CHECKS) + " |", "|---|---|" + "---|" * len(CHECKS)]
    for name, lat, lon, radius in config.ROAD_CHECK_CASES:
        x, y = lonlat_to_scene(np.array([lon]), np.array([lat]))
        cells = [str(sum(np.hypot(o["x"] - x[0], o["y"] - y[0]) <= radius for o in res[k]["offenders"])) if k in res else "-"
                 for k in CHECKS]
        out.append(f"| {name} | {lat}, {lon} | " + " | ".join(cells) + " |")
    out += ["", "## Limits", "", *thresholds()]
    for k, title in CHECKS.items():
        if k not in res:
            continue
        r = res[k]
        out += ["", f"## {k}: {title}", "", f"{r['count']} offenders."]
        if r["dist"]:
            out += ["", "| quantity | n | p1 | p50 | p90 | p99 | p99.9 | max |", "|---|---|---|---|---|---|---|---|"]
            out += [f"| {name} {stats(v)}" for name, v in r["dist"].items()]
        if r["offenders"]:
            top = spread(r["offenders"], worst)
            out += ["", f"Worst {len(top)}, one to a place (none within {config.ROAD_CHECK_LIST_APART_M:g} m of a worse one):",
                    "", "| lat, lon | street | class | what |", "|---|---|---|---|"]
            out += [f"| {o['lat']:.5f}, {o['lon']:.5f} | {o['name']} | {o['cls']} | {o['what']} |" for o in top]
    return "\n".join(out) + "\n"


def measure(scene: Path = SCENE, log=print) -> tuple[dict, str, float]:
    t = time.time()
    w, why = load_world(scene, log)
    res = run_checks(w, log)
    from . import rail_checks
    res["_rail"] = rail_checks.run_checks(w, log)     # the rail lines' own checks, held to their own baseline
    return res, why, time.time() - t


def check(err, warn, scene: Path = SCENE) -> None:
    """validate's part: the checks on the scene, held to the baseline."""
    if not all((scene / f"{n}.json").exists() for n in ("roads", "terrain", "water", "buildings")):
        warn("road checks skipped: no exported roads, terrain, water, and buildings in data/scene")
        return
    res, why, seconds = measure(scene, log=lambda s: None)
    rail = res.pop("_rail", {})
    if why:
        warn(f"road checks of decks and columns skipped: {why}")
    if "turn" not in res:
        warn("road check of tight turns skipped: no OSM speeds (config.OSM_RAIL_EXTRACTS)")
    base = read_baseline()
    ratchet({k: v["count"] for k, v in res.items() if not (why and k in STRUCTURE_CHECKS)}, base, err, warn)
    ratchet_places({k: v["offenders"] for k, v in res.items()}, base, err)
    from . import rail_checks
    rail_checks.ratchet({k: v["count"] for k, v in rail.items()}, rail_checks.read_baseline(), err, warn)
    print(f"road and rail checks: {seconds:.0f} s")


def run(update_baseline: bool = False) -> None:
    from . import rail_checks
    res, why, seconds = measure(SCENE)
    rail = res.pop("_rail")
    counts = {k: v["count"] for k, v in res.items() if not (why and k in STRUCTURE_CHECKS)}
    rail_counts = {k: v["count"] for k, v in rail.items()}
    base, rail_base = read_baseline(), rail_checks.read_baseline()
    if update_baseline:
        base = lowered_places(lowered(base, counts), {k: v["offenders"] for k, v in res.items()})
        write_baseline(base)
        rail_base = lowered(rail_base, rail_counts)
        rail_checks.write_baseline(rail_base)
        print(f"baselines written: {BASELINE}, {rail_checks.BASELINE}")
    (REPORTS / "rail_checks.md").write_text(rail_checks.report(rail, rail_base, sum(v["seconds"] for v in rail.values())),
                                            encoding="utf-8")
    for k, n in rail_counts.items():
        print(f"rail {k:11s} {n:6,d}   baseline {rail_base.get(k, {}).get('count', '-')}")
    (REPORTS / "road_checks.md").write_text(report(res, base, why, seconds), encoding="utf-8")
    for k, n in counts.items():
        print(f"{k:16s} {n:6,d}   baseline {base.get(k, {}).get('count', '-')}")
    print(f"road checks: {seconds:.0f} s -> {REPORTS / 'road_checks.md'}")
