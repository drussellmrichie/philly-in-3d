"""The buildings of the city's college campuses: sourced years, walls, and uses, and a rule for the rest
(docs/design/campuses.md).

- `data/manual/campus_buildings.yaml` gives a building's year, wall, and use from a named page. The years join
  data/manual/tall_buildings.yaml's (tall.load_manual, rule 7 of DESIGN.md 6.2) and the walls join wall_materials.yaml's
  (materials.sourced_walls); where both files name a building, those files win. The use replaces the kind the
  assessor's record gave (`apply`), in the export and on the building card only: buildings_joined.parquet keeps it.
- Every other building that stands on a college's ground in OpenStreetMap (campus_paths.grounds, kind `university`) is
  marked with the college's name (`apply`, column `campus`). One the assessor gives no use, and too large for a house, is
  taken to be institutional; and materials.assign draws the wall of an institutional one by `rule_walls`, by year and
  size, in place of the pale stone other institutions get. # heuristic: config.CAMPUS_*
- `report` writes reports/campus_buildings.md: how many buildings of each campus are sourced, by rule, and unverified.
"""
from __future__ import annotations

import functools
import hashlib

import geopandas as gpd
import numpy as np
import pandas as pd

from . import config
from .paths import MANUAL, REPORTS

FILE = MANUAL / "campus_buildings.yaml"
REPORT = REPORTS / "campus_buildings.md"
USES = ("institutional", "apartment", "commercial")


def _url(v) -> bool:
    return str(v or "").startswith("http")


@functools.lru_cache(maxsize=1)
def _load() -> tuple[dict, ...]:
    import yaml

    from .materials import WALL
    rows, seen = [], set()
    for r in yaml.safe_load(FILE.read_text(encoding="utf-8"))["buildings"]:
        name = f"campus_buildings.yaml: {r.get('name')}"
        for b in r.get("bins") or [r.get("bin")]:
            if not b or str(b) in seen:
                raise ValueError(f"{name}: no bin, or {b} given twice")
            seen.add(str(b))
            rows.append({**r, "bin": str(b)})
        if "year" in r and not _url(r.get("year_source")):
            raise ValueError(f"{name}: a year needs year_source")
        if "wall" in r and (r["wall"] not in WALL or not _url(r.get("wall_source"))
                            or not (r.get("wall_words") or r.get("wall_seen"))):
            raise ValueError(f"{name}: a wall needs a known class, wall_source, and wall_words or wall_seen")
        t = r.get("tone", [0, 0, 0])
        if not (len(t) == 3 and all(isinstance(v, int) and 0 <= v <= 255 for v in t)):
            raise ValueError(f"{name}: tone is three numbers from 0 to 255")
        if r.get("use", USES[0]) not in USES:
            raise ValueError(f"{name}: use is one of {USES}")
        for k in ("year_status", "wall_status"):
            if r.get(k, "needs_check") != "needs_check":
                raise ValueError(f"{name}: {k} is needs_check or absent")
    return tuple(rows)


def load() -> list[dict]:
    """The rows of campus_buildings.yaml, one per bin. Raises ValueError for a row without its source."""
    return [dict(r) for r in _load()]


def years() -> list[dict]:
    """The checked years, in the form of tall_buildings.yaml's rows."""
    return [{"bin": r["bin"], "year": r["year"], "name": r["name"], "source": r.get("year_words", "the page's year"),
             "url": r["year_source"], "status": "verified"}
            for r in load() if "year" in r and r.get("year_status") != "needs_check"]


# The class a checked wall is drawn in, where not its own. One of the page's tones for pressed brick is brick painted over (look/materials.ts
# WALL_TONES), which no wall seen bare may take; hand-made brick has the same reds and no paint.
DRAWN_AS = {"brick_pressed": "brick_early"}


def walls() -> list[dict]:
    """The checked walls, in the form of wall_materials.yaml's rows."""
    return [{"bin": r["bin"], "name": r["name"], "wall": DRAWN_AS.get(r["wall"], r["wall"]), "source": r["wall_source"],
             "quote": r.get("wall_words") or f"photograph: {r['wall_seen']}", **({"tone": r["tone"]} if "tone" in r else {})}
            for r in load() if "wall" in r and r.get("wall_status") != "needs_check"]


def names_at(b: gpd.GeoDataFrame, ground: gpd.GeoDataFrame | None = None) -> np.ndarray:
    """The college whose ground each building stands on ('' for none), by a point inside its outline."""
    if ground is None:
        from .campus_paths import grounds
        ground = grounds()
    g = ground[(ground["kind"] == "university").to_numpy()]
    name = g["name"].fillna("(unnamed)").astype(str)
    g = g[~name.str.contains(config.CAMPUS_NOT_COLLEGES, case=False, regex=True).to_numpy()]
    out = np.full(len(b), "", dtype=object)
    if g.empty:
        return out
    p = gpd.GeoDataFrame({"at": np.arange(len(b))}, geometry=b.geometry.representative_point().values, crs=b.crs).to_crs(g.crs)
    j = gpd.sjoin(p, g[["name", "geometry"]], predicate="within").drop_duplicates("at")
    out[j["at"].to_numpy()] = j["name"].fillna("(unnamed)").to_numpy()
    return out


def apply(b: gpd.GeoDataFrame, ground: gpd.GeoDataFrame | None = None) -> gpd.GeoDataFrame:
    """`b` (after export.clean_years) with the column `campus`, and with the kind of a campus building from the file, or
    institutional where the assessor gives none and it is too large for a house. A tower keeps its kind."""
    b = b.copy()
    b["campus"] = names_at(b, ground)
    kind = b["kind"].astype(object).to_numpy().copy()
    m2 = b.geometry.area.to_numpy() * config.FT_TO_M ** 2
    kind[(b["campus"] != "").to_numpy() & (kind == "unknown") & (m2 >= config.CAMPUS_INSTITUTIONAL_MIN_M2)] = "institutional"
    use = {r["bin"]: r["use"] for r in load() if "use" in r}
    said = b["bin"].astype(str).map(use).to_numpy(dtype=object)
    m = pd.notna(said) & (kind != "tower")
    kind[m] = said[m]
    b["kind"] = kind
    return b


def era(start: np.ndarray, sure: np.ndarray, m2: np.ndarray) -> np.ndarray:
    """The row of config.CAMPUS_WALL_SHARES for each building: by its year, or `undated` for a large building whose year is
    inferred (the block's first year says little about it). An inferred year in the last period stands: it comes from the
    photographs that first show the building."""
    out = np.full(len(start), "undated", dtype=object)
    for y0, name in config.CAMPUS_ERAS:
        out[start >= y0] = name
    out[~sure & (m2 >= config.CAMPUS_UNDATED_MIN_M2) & (start < config.CAMPUS_ERAS[-1][0])] = "undated"
    return out


def rule_walls(b: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """(rows, wall class) for the institutional buildings on college grounds, by the shares of config.CAMPUS_WALL_SHARES
    for their year, with the college's own where it has one. A low building takes no glass. # heuristic"""
    from .materials import WALL
    kind = b["kind"].to_numpy()
    at = np.flatnonzero((b["campus"].fillna("") != "").to_numpy() & (kind == "institutional"))
    if not len(at):
        return at, np.zeros(0, dtype="uint8")
    s = b.iloc[at]
    m2 = s.geometry.area.to_numpy() * config.FT_TO_M ** 2
    e = era(s["start"].to_numpy(dtype=float), s["conf"].to_numpy(dtype=float) >= 2, m2)
    # the parts of one hand-made building (added:<name>:<part>) share a hash
    keys = s["bin"].astype(str).str.replace(r"^(added:.*):\d+$", r"\1", regex=True)
    u = np.array([int(hashlib.blake2b(f"campus wall {k}".encode(), digest_size=6).hexdigest(), 16) / 2 ** 48 for k in keys])
    low = s["height_m"].to_numpy(dtype=float) < config.CAMPUS_GLASS_MIN_M
    out = np.empty(len(at), dtype="uint8")
    for i in range(len(at)):
        own = next((t for k, t in config.CAMPUS_OWN_SHARES.items() if k in str(s["campus"].iloc[i])), {})
        t = dict(own.get(e[i]) or config.CAMPUS_WALL_SHARES[e[i]])
        if low[i]:
            t.pop("curtain_wall", None)
        edge = np.cumsum(list(t.values())) / sum(t.values())
        out[i] = WALL[list(t)[int(min(np.searchsorted(edge, u[i], side="right"), len(t) - 1))]]
    return at, out


GROUPS = (("Penn", r"University of Pennsylvania"), ("Temple Health Sciences", r"^Temple.*(Health Sciences|School of Medicine)"),
          ("Drexel", r"^Drexel"), ("Temple", r"^Temple|Howard Gittis|Klein Law|TECH Center|Ritter Hall|Tyler School"),
          ("Saint Joseph's", r"^Saint Joseph"), ("La Salle", r"^La Salle"), ("Jefferson", r"^Thomas Jefferson"),
          ("Chestnut Hill College", r"^Chestnut Hill College"), ("Community College of Philadelphia", r"^Community College"),
          ("Holy Family", r"^Holy Family"), ("PCOM", r"Osteopathic"))


def group(names: pd.Series) -> pd.Series:
    """The college of the report's table for each ground name ("other" for the small ones)."""
    out = pd.Series("other", index=names.index, dtype=object)
    for g, rx in reversed(GROUPS):
        out[names.str.contains(rx, regex=True)] = g
    return out


def shares() -> pd.DataFrame:
    """Sourced walls by period of the building's sourced year (rows) and class (columns), one per entry of the file."""
    from . import tall
    man = {str(r.bin): float(r.year) for r in tall.load_manual().itertuples() if r.status != "needs_check"}
    rows = {(r["name"], r["campus"]): (r["campus"], man.get(r["bin"]), r["wall"])
            for r in load() if "wall" in r and r.get("wall_status") != "needs_check"}
    t = pd.DataFrame(rows.values(), columns=["campus", "year", "wall"]).dropna()
    t["era"] = era(t["year"].to_numpy(), np.ones(len(t), dtype=bool), np.zeros(len(t)))
    return t


def report(b: gpd.GeoDataFrame, mat: pd.DataFrame) -> None:
    """`b` as the export draws it (tier 0 rows, with `campus`), `mat` its materials (materials.assign)."""
    from . import tall
    from .materials import SRC, WALL
    here = ((b["tier"] == 0) & (b["campus"].fillna("") != "")).to_numpy() if "tier" in b else (b["campus"].fillna("") != "").to_numpy()
    c = b[here].copy()
    m = mat[here]
    c["m2"] = c.geometry.area * config.FT_TO_M ** 2
    c["college"] = group(c["campus"].astype(str))
    rows = {r["bin"]: r for r in load()}
    sure_y = {str(r.bin) for r in tall.load_manual().itertuples() if r.status != "needs_check"}
    bins = c["bin"].astype(str)
    src = m["msrc"].to_numpy()
    c["wall"] = np.select([src == SRC["sourced"], np.isin(src, [SRC["observed"], SRC["observed_now"]]),
                           c["kind"].to_numpy() == "institutional"], ["source", "record", "campus rule"], "other rule")
    c["year"] = np.where(bins.isin(sure_y), "source", np.where(c["conf"].to_numpy(dtype=float) >= 2, "record", "inferred"))
    inv = {v: k for k, v in WALL.items()}
    c["cls"] = [inv[int(w)] for w in m["wallnow"]]
    n = lambda q: f"{int(q.sum()):,}"   # noqa: E731
    out = ["# The buildings of the college campuses", "",
           "Generated by `pipeline export` (pipeline/campus.py). Buildings standing on a college's ground in OpenStreetMap. "
           "A wall comes from a named page or a photograph on it (source), from the assessor or the 1916 Sanborn atlas "
           "(record), from the campus rule, or, for houses, shops, and towers, from the city's own rules (other rule). A "
           "year comes from a page (source; this file or `tall_buildings.yaml`), the assessor or the list of tall buildings "
           "(record), or is inferred. An outline cut into parts by height counts once per part.", "",
           "| college | buildings | over 1,000 m² | wall: source | record | campus rule | other rule | year: source | record | inferred |",
           "|---|---|---|---|---|---|---|---|---|---|"]
    for big in (False, True):
        if big:
            out += ["", "The same for the buildings over 1,000 m² alone:", "", out[4].replace(" over 1,000 m² |", ""), "|---|---|---|---|---|---|---|---|---|"]
        for g in [k for k, _ in GROUPS] + ["other"]:
            q = c[(c["college"] == g) & ((c["m2"] >= 1000) | (not big))]
            if len(q):
                out.append(f"| {g} | {len(q):,} | " + ("" if big else f"{n(q['m2'] >= 1000)} | ")
                           + " | ".join(n(q["wall"] == k) for k in ("source", "record", "campus rule", "other rule")) + " | "
                           + " | ".join(n(q["year"] == k) for k in ("source", "record", "inferred")) + " |")
    t = shares()
    x = pd.crosstab(t["era"], t["wall"])
    out += ["", "## Sourced walls by the period of the building", "",
            "One per entry of `data/manual/campus_buildings.yaml` with both a year and a wall. `config.CAMPUS_WALL_SHARES` "
            "rounds these.", "", "| period | " + " | ".join(x.columns) + " |", "|---" * (len(x.columns) + 1) + "|"]
    out += [f"| {i} | " + " | ".join(str(v) for v in r) + " |" for i, r in zip(x.index, x.to_numpy())]
    out += ["", "## Needs a source", "", "Entries of the file marked `needs_check`: their year or wall is not used.", ""]
    for r in {(r["name"], r["campus"]): r for r in rows.values()}.values():
        miss = [k for k in ("year", "wall") if r.get(f"{k}_status") == "needs_check"]
        if miss:
            out.append(f"- {r['campus']}: {r['name']} ({', '.join(miss)})" + (f". {r['note']}" if r.get("note") else ""))
    out += ["", "Buildings over 1,000 m² with no entry in the file:", "",
            "| college | building number | wall drawn | from | year drawn | from | m² |", "|---|---|---|---|---|---|---|"]
    q = c[c["college"].isin([g for g, _ in GROUPS]) & (c["m2"] >= 1000) & ~bins.isin(list(rows))].sort_values(["college", "m2"], ascending=[True, False])
    out += [f"| {r.college} | {r.bin} | {r.cls} | {r.wall} | {r.start:.0f} | {r.year} | {r.m2:,.0f} |" for r in q.itertuples()]
    out += ["", "## One outline, several buildings", "",
            "The City draws these as one footprint, so they can have only one wall and one year.", ""]
    out += [f"- {r['campus']}: {r['name']}. {r['note']}" for r in rows.values() if "one outline" in str(r.get("note", ""))]
    REPORT.write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")
