"""The kind of each measured tree (pipeline/treetops.py), where a record or the photo tells it (docs/design/water_land.md,
Measured trees; reports/tree_kinds.md): the app gives a kind a crown form and a green (app/src/scene/trees.ts TREE_KINDS).

- The City's street and park tree inventory (Philadelphia Parks & Recreation, 2022; config.TREE_INVENTORY) names a
  species at a point. A point and a treetop are one tree when each is the other's nearest and they are within `match_m`,
  and the trunk's recorded diameter does not contradict the measured height. The species goes to a kind by its genus.
- The City's 2025 photo, flown before leaf-out, shows which trees are evergreen (pipeline/park_photo.py). The photo sees
  the tree itself, so where it says evergreen the kind is evergreen whatever the point says, and a point that says
  evergreen over a tree the photo shows bare is not that tree's.

A tree with neither is kind 0 and takes the scene's greens by hash, as before.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from . import config, park_photo
from .paths import REPORTS

C = config.TREE_KIND_MATCH
KINDS = ("unknown", "evergreen", "bald cypress and dawn redwood", "upright", "fine-leaved", "plane", "small flowering", "broad")
EVERGREEN = ("PINUS", "PICEA", "THUJA", "TSUGA", "ILEX", "JUNIPERUS", "CHAMAECYPARIS", "CEDRUS", "ABIES", "CRYPTOMERIA",
             "TAXUS", "PSEUDOTSUGA", "CUPRESSUS", "CUPRESSOCYPARIS")
GENUS = {
    **{g: 1 for g in EVERGREEN},
    **{g: 2 for g in ("TAXODIUM", "METASEQUOIA", "LARIX")},
    **{g: 3 for g in ("GINKGO", "PYRUS", "LIRIODENDRON", "LIQUIDAMBAR", "CARPINUS", "NYSSA")},
    **{g: 4 for g in ("GLEDITSIA", "SOPHORA", "STYPHNOLOBIUM", "ROBINIA", "GYMNOCLADUS", "KOELREUTERIA", "MAACKIA", "ALBIZIA")},
    "PLATANUS": 5,
    **{g: 6 for g in ("PRUNUS", "MALUS", "CRATAEGUS", "CERCIS", "CORNUS", "AMELANCHIER", "SYRINGA", "SYRINGIA", "MAGNOLIA",
                      "LAGERSTROEMIA", "CHIONANTHUS", "STYRAX", "HALESIA")},
    **{g: 7 for g in ("ACER", "QUERCUS", "TILIA", "ULMUS", "ZELKOVA", "FRAXINUS", "FAGUS", "AESCULUS", "CELTIS", "CATALPA",
                      "JUGLANS", "CARYA", "BETULA", "CLADRASTIS", "OSTRYA", "CERCIDIPHYLLUM", "PAULOWNIA", "AILANTHUS", "MORUS")},
}


def kind_of(name) -> int:
    """A kind (an index of KINDS) from the inventory's "GENUS SPECIES - COMMON NAME"; 0 where the genus has none."""
    s = str(name or "").upper()
    if s.startswith("MAGNOLIA GRANDIFLORA"):
        return 1
    return GENUS.get(s.split(" ")[0], 0)


def inventory() -> pd.DataFrame | None:
    """The inventory's points in scene metres with `kind`, `name`, and trunk diameter in inches; None without the file."""
    p = config.TREE_INVENTORY
    if not p.exists():
        return None
    import pyogrio
    from .binio import lonlat_to_scene
    g = pyogrio.read_dataframe(p, columns=["TREE_NAME", "TREE_DBH", "LOC_X", "LOC_Y"], read_geometry=False)
    g = g[np.isfinite(g.LOC_X) & np.isfinite(g.LOC_Y)]
    x, y = lonlat_to_scene(g.LOC_X.values, g.LOC_Y.values)
    return pd.DataFrame({"x": x, "y": y, "name": g.TREE_NAME.fillna("").values, "dbh": pd.to_numeric(g.TREE_DBH, errors="coerce").values,
                         "kind": [kind_of(n) for n in g.TREE_NAME]})


def match(ix, iy, x, y, within: float) -> tuple[np.ndarray, np.ndarray]:
    """(rows of the inventory, rows of the treetops) that are each other's nearest within a distance."""
    from scipy.spatial import cKDTree
    a, b = np.column_stack([ix, iy]), np.column_stack([x, y])
    d, i = cKDTree(b).query(a, distance_upper_bound=within)
    _, j = cKDTree(a).query(b, distance_upper_bound=within)
    k = np.flatnonzero(np.isfinite(d))
    k = k[j[i[k]] == k]
    return k, i[k]


def size_agrees(dbh_in: np.ndarray, h_m: np.ndarray) -> np.ndarray:
    """False where a thin trunk is under a tall top, or a thick one under a low top (C["thin"], C["thick"]); true with no
    diameter."""
    (t0, h0), (t1, h1) = C["thin"], C["thick"]
    return ~((dbh_in > 0) & (dbh_in <= t0) & (h_m > h0)) & ~((dbh_in >= t1) & (h_m < h1))


def to_feet(x, y) -> tuple[np.ndarray, np.ndarray]:
    from pyproj import Transformer
    from .binio import scene_to_lonlat
    lon, lat = scene_to_lonlat(np.asarray(x, float), np.asarray(y, float))
    return Transformer.from_crs(config.CRS_OUT, config.CRS_WORK, always_xy=True).transform(lon, lat)


def kinds(x: np.ndarray, y: np.ndarray, h: np.ndarray, w: np.ndarray) -> np.ndarray:
    """Each treetop's kind (uint8); writes reports/tree_kinds.md."""
    out = np.zeros(len(x), np.uint8)
    inv = inventory()
    photo = np.zeros(len(x), bool)
    seen = np.zeros(len(x), bool)
    if park_photo.available():
        fx, fy = to_feet(x, y)
        s = park_photo.evergreen_score(park_photo.crown_colours(fx, fy, w))
        seen, photo = s > -9, s > config.PARK_PHOTO["evergreen"]["cut"]
    n = {}
    if inv is not None:
        i, t = match(inv.x.values, inv.y.values, x, y, C["match_m"])
        n["matched"] = len(i)
        ok = size_agrees(inv.dbh.values[i], h[t])
        n["size"] = int((~ok).sum())
        wrong = (inv.kind.values[i] == 1) & seen[t] & ~photo[t]
        n["bare"] = int((wrong & ok).sum())
        n["leaf"] = int((ok & photo[t] & (inv.kind.values[i] != 1)).sum())
        ok &= ~wrong
        out[t[ok]] = inv.kind.values[i[ok]]
    out[photo] = 1
    _report(x, y, inv, out, photo, n)
    return out


def _report(x, y, inv, out, photo, n) -> None:
    import shapely
    from .park_map import _parks_scene
    sp, union = _parks_scene()
    shapely.prepare(union)
    park = shapely.contains_xy(union, x, y)
    L = ["# Kinds of the measured trees", "",
         "Generated by `uv run pipeline treetops` (pipeline/tree_kinds.py) from the City's 2022 tree inventory and the 2025 "
         "aerial photo. How well each works is in reports/park_photo.md and below.", "",
         "| | in parks | elsewhere |", "|---|---|---|",
         f"| measured trees | {int(park.sum()):,} | {int((~park).sum()):,} |",
         f"| with a kind | {int((out[park] > 0).sum()):,} ({(out[park] > 0).mean():.0%}) | {int((out[~park] > 0).sum()):,} ({(out[~park] > 0).mean():.0%}) |",
         f"| evergreen on the photo | {int(photo[park].sum()):,} | {int(photo[~park].sum()):,} |"]
    for k in range(1, len(KINDS)):
        L.append(f"| {KINDS[k]} | {int((out[park] == k).sum()):,} | {int((out[~park] == k).sum()):,} |")
    if inv is not None:
        ip = shapely.contains_xy(union, inv.x.values, inv.y.values)
        L += ["", "## The inventory against the treetops", "",
              "A point and a top match when each is the other's nearest. By chance: the same count with every point moved 60 m, "
              "the mean of four directions, which is the share a match would have with no relation between the two.", "",
              "| within | points in parks matched | by chance | points elsewhere matched | by chance |", "|---|---|---|---|---|"]
        for r in (2.0, 3.0, 4.0):
            row = []
            got = np.zeros(len(inv), bool); got[match(inv.x.values, inv.y.values, x, y, r)[0]] = True
            ch = np.zeros((4, len(inv)), bool)
            for q, (a, b) in enumerate(((60, 0), (-60, 0), (0, 60), (0, -60))):
                ch[q, match(inv.x.values + a, inv.y.values + b, x, y, r)[0]] = True
            for m in (ip, ~ip):
                row += [f"{got[m].mean():.0%}", f"{ch[:, m].mean():.0%}"]
            L.append(f"| {r:.0f} m{' (used)' if r == C['match_m'] else ''} | " + " | ".join(row) + " |")
        L += ["", f"The inventory has {len(inv):,} points, {int(ip.sum()):,} of them in parks. Of {n['matched']:,} matches, {n['size']:,} are dropped because "
              f"the trunk and the height disagree, and {n['bare']:,} because the point says evergreen and the photo shows a bare tree; "
              f"{n['leaf']:,} deciduous points are overruled by an evergreen on the photo.", "",
              "| park | measured trees | inventory points | trees with a kind |", "|---|---|---|---|"]
        for name, rx in config.TREE_KIND_SITES.items():
            g = sp[sp["official_name"].fillna("").str.contains(rx, regex=True)].geometry.union_all()
            if g.is_empty:
                continue
            a, b = shapely.contains_xy(g, x, y), shapely.contains_xy(g, inv.x.values, inv.y.values)
            L.append(f"| {name} | {int(a.sum()):,} | {int(b.sum()):,} | {int((out[a] > 0).sum()):,} ({(out[a] > 0).mean() if a.any() else 0:.0%}) |")
    (REPORTS / "tree_kinds.md").write_text("\n".join(L) + "\n", encoding="utf-8")
