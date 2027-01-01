"""What the page's building card says (app/src/hud/building_card.ts; DESIGN.md 11.3): one record per building standing
today.

Run with `uv run pipeline building-cards` after `export`: the records point at buildings by their place in
`buildings.json` (the first ring of each), so they are made for one bundle and the page refuses them for another
(`bundle`).

Files, in data/scene and app/public/scene:
- `building_cards.json`: the index. `bundle` (count and vertices), `streets` (names), `labels` (kinds of building),
  `opa_date`, `chunks` (the first ring each piece starts at), the named landmarks with their rings (each with
  `built`, the years its source gives, where content/landmarks.csv has them).
- `building_cards_<nnn>.json`: config.BUILDING_CARD_CHUNK buildings each, in the bundle's order, which follows the
  Hilbert curve, so a piece is one part of the city. Columns: see `chunk_columns`.

What a record holds comes from buildings_joined.parquet (the City's footprints joined to its property records) and the
addresses and building descriptions in the City's property table (config.OPA_RECORDS). Owners, values, sales, and
the footprint layer's `building_name` (which names tenants) are never read.

How sure the year is (`yq`), kept apart so that an inferred year is never shown as a recorded one:
  0 the record has no year                        3 the City's record gives an estimate
  1 a recorded year                               4 a tall building's completion, sourced (pipeline/tall.py)
  2 a recorded year the scene does not believe    5 a building the City's outlines lack, dated by hand
                                                  (data/manual/added_buildings.geojson)
`y` is that source's year (0 none), and `ys` the year the scene draws the building from where that is its own
inference (0 where it follows `y`).
"""
from __future__ import annotations

import json
import re
import shutil
from datetime import date
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from . import config, traced_buildings
from .binio import read_layer
from .paths import RAW, SCENE
from .wayfinding import display_name

NONE, RECORDED, DOUBTED, ESTIMATE, SOURCED, ADDED = range(6)
OPA_COLS = ["the_geom", "parcel_number", "house_number", "house_extension", "street_direction", "street_name",
            "street_designation", "category_code_description", "building_code_description"]

# The kind of building in plain words, from the City's category and building description: first match wins.  # heuristic
_LABELS: list[tuple[str, str]] = [
    (r"^VACANT|\| ?VACANT|PARKING SPACE|PKG LOT", ""),        # the record is of land: it says nothing of a building
    (r"^MIXED USE|STR/OFF\+APT|OFF/STR|W/OFF STR|B/OFF-STR", "Homes with a shop or office"),
    (r"HSE WORSHIP|CHURCH", "House of worship"),
    (r"\bSCH", "School"),
    (r"HOTEL", "Hotel"),
    (r"HOSP", "Hospital or clinic"),
    (r"RES CONDO", "Condominiums"),
    (r"ROW CONV|S/D CONV|APT 2-4", "House or small building of 2 to 4 apartments"),
    (r"APTS?\b", "Apartment building"),
    (r"^SINGLE FAMILY.*(\bS/D|SEMI)", "Twin house (semi-detached)"),
    (r"^SINGLE FAMILY.*\bROW", "Rowhouse"),
    (r"^SINGLE FAMILY.*\bDET", "Detached house"),
    (r"^(GARAGE|.*\bGAR\b(?!.*OFF BLD))", "Garage"),
    (r"^INDUSTRIAL|\| ?IND", "Industrial building or warehouse"),
    (r"^OFFICES|OFF BLD", "Office building"),
    (r"^(COMMERCIAL|RETAIL)", "Commercial building"),
]
_RX = [(re.compile(p), v) for p, v in _LABELS]
# where its records disagree or say nothing, the scene's own kind (pipeline/kinds.py)
KIND_LABEL = {"row": "Rowhouse or twin", "detached": "Detached house", "apartment": "Apartment building",
              "commercial": "Commercial building", "industrial": "Industrial building or warehouse",
              "institutional": "Institutional building", "tower": "", "unknown": ""}


def building_label(category, building) -> str:
    text = f"{category if isinstance(category, str) else ''} | {building if isinstance(building, str) else ''}".upper()
    return next((v for rx, v in _RX if rx.search(text)), "")


def year_codes(c: pd.DataFrame, sourced: np.ndarray, start: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(y, yq, ys) per building (module docstring). `c` is export.clean_years' table, `sourced` marks the buildings
    whose year pipeline/tall.py gives, `start` the start the bundle draws."""
    year, est, conf = c["year"].to_numpy(dtype=float), c["is_est"].to_numpy(dtype=bool), c["conf"].to_numpy()
    added = c["added_conf"].to_numpy(dtype=float) if "added_conf" in c else np.full(len(c), np.nan)
    has = np.isfinite(year) & ~(added == 0)   # confidence 0: the survey saw it and no record dates it
    whole = traced_buildings.is_traced(c["bin"]) if "bin" in c else np.zeros(len(c), bool)   # drawn whole by the survey, whatever year the record gives
    whole = whole | (start == config.OUTLINES_YEAR - config.SCENE_FADE_YEARS)   # drawn whole in the outlines' year (export.stand_today)
    q = np.where(~has, NONE, np.where(est, ESTIMATE, np.where((conf == 2) & ((np.abs(start - year) < 1) | (whole & (year > start))), RECORDED, DOUBTED)))
    q = np.where(has & (added > 0), ADDED, q)
    q = np.where(sourced, SOURCED, q)
    given = c["start_record"].to_numpy(dtype=float) if "start_record" in c else start   # the completion itself, not the start it is drawn from
    y = np.where(sourced, np.floor(given), np.where(has, year, 0))
    # the scene follows the City's estimate where it draws the building inside the estimate's window
    near = (q == ESTIMATE) & (start >= year - config.ESTIMATE_WINDOW_BEFORE - 1) & (start <= year + config.ESTIMATE_WINDOW_AFTER + 1)
    follows = np.isin(q, (RECORDED, SOURCED, ADDED)) | near
    ys = np.where(follows, 0, np.where(start < 1990, np.round(start / 10) * 10, np.round(start)))   # to the decade: it is a guess
    return y.astype(int), q.astype(int), ys.astype(int)


def read_addresses(src) -> pd.DataFrame:
    """The City's property records as `street`, `lo`, `no` (the number as written, "412-26"), `label`, and scene x, y."""
    d = pd.read_csv(src, usecols=OPA_COLS, dtype=str, low_memory=False)
    d = d[d.the_geom.notna()].reset_index(drop=True)
    pts = shapely.from_wkb(d.the_geom.to_numpy())
    from .binio import lonlat_to_scene
    x, y = lonlat_to_scene(shapely.get_x(pts), shapely.get_y(pts))
    num = pd.to_numeric(d.house_number, errors="coerce").fillna(0).astype(int)
    ext = d.house_extension.fillna("").str.strip().str.lstrip("0")
    street = (d.street_direction.fillna("") + " " + d.street_name.fillna("").str.strip() + " "
              + d.street_designation.fillna("")).str.split().str.join(" ")
    return pd.DataFrame({
        "parcel": d.parcel_number, "street": street, "lo": num,
        "no": np.where((ext != "") & ext.str.isdigit(), num.astype(str) + "-" + ext, num.astype(str)),
        "label": [building_label(a, b) for a, b in zip(d.category_code_description, d.building_code_description)],
        "x": x, "y": y})


def outline_addresses(bins: pd.Series, known: set[str]) -> pd.DataFrame:
    """The address the City gives each outline itself (its footprint table's `address`, by way of the parcel), as
    `street` and `no` in the property records' spelling; "" where it gives none."""
    f = pd.read_parquet(RAW / config.FOOTPRINTS_FILE, columns=["bin", "address"])
    adr = f.assign(bin=f["bin"].astype(str)).drop_duplicates("bin").set_index("bin")["address"]
    return split_addresses(bins.astype(str).map(adr).fillna(""), known)


def split_addresses(text: pd.Series, known: set[str]) -> pd.DataFrame:
    """"819-41 N 8TH ST # A" as `no` "819-41" and `street` "N 8TH ST"; `known` are the property records' streets, which
    write SAINT as ST."""
    p = text.str.upper().str.extract(r"^0*(?P<no>[1-9]\d*(?:-\d+)?)(?: 1/2)?\s+(?P<street>[^#]+?)\s*(?:#.*)?$").fillna("")
    short = p["street"].str.replace(r"\bSAINT\b", "ST", regex=True)
    p["street"] = np.where(~p["street"].isin(known) & short.isin(known), short, p["street"])
    return p.reset_index(drop=True)


def plausible_storeys(storeys: np.ndarray, height: np.ndarray) -> np.ndarray:
    """The record's storeys, 0 where the measured height cannot be theirs (a tower's one storage unit is recorded as "1
    storey"; a garage takes the count of the house beside it)."""
    lo, hi = config.BUILDING_CARD_STOREY_M
    each = np.divide(height, storeys, out=np.zeros(len(storeys)), where=storeys > 0)
    return np.where((storeys > 0) & (height > 0) & ((each < lo) | (each > hi)), 0, storeys)


def footprint_addresses(polys: np.ndarray, a: pd.DataFrame, given: pd.DataFrame | None = None) -> pd.DataFrame:
    """Per footprint (scene metres): `street`, `no` ("1234", or "1234 to 1240" where it holds several on that street),
    `more` (addresses beyond those), `aq` (0 the address's point lies in the footprint, 1 it is the nearest one, 2 no
    point lies in it but `given`, the outline's own address, names one: a house set off its point, or a garage), and
    `label` (the kind its records give, "" where they disagree). A footprint with no address within
    config.BUILDING_CARD_NEAR_M has `street` ""."""
    n = len(polys)
    pts = shapely.points(a["x"].to_numpy(), a["y"].to_numpy())
    ok = ((a["lo"] > 0) & (a["street"] != "")).to_numpy()
    fi, pi = shapely.STRtree(pts).query(polys, predicate="contains")
    inside = pd.DataFrame({"f": fi, "p": pi})
    inside = inside.assign(label=a["label"].to_numpy()[pi], ok=ok[pi])

    # the kind: what at least config.BUILDING_CARD_KIND_SHARE of the records that name one say
    named = inside[inside.label != ""]
    count = named.groupby(["f", "label"]).size().reset_index(name="n")
    count["share"] = count["n"] / count.groupby("f")["n"].transform("sum")
    top = count[count["share"] >= config.BUILDING_CARD_KIND_SHARE].sort_values("n").drop_duplicates("f", keep="last")
    label = np.full(n, "", dtype=object)
    label[top["f"].to_numpy()] = top["label"].to_numpy()

    adr = inside[inside.ok]
    adr = adr.assign(street=a["street"].to_numpy()[adr.p], no=a["no"].to_numpy()[adr.p], lo=a["lo"].to_numpy()[adr.p])
    adr = adr.drop_duplicates(["f", "street", "no"])
    size = adr.groupby(["f", "street"]).agg(n=("no", "size")).reset_index().sort_values(["f", "n", "street"], ascending=[True, False, True])
    main = size.drop_duplicates("f")
    total = adr.groupby("f").size()
    on = adr.merge(main[["f", "street"]], on=["f", "street"]).sort_values(["f", "lo", "no"])
    first, last, cnt = on.groupby("f")["no"].first(), on.groupby("f")["no"].last(), on.groupby("f").size()
    street, no = np.full(n, "", dtype=object), np.full(n, "", dtype=object)
    more, aq = np.zeros(n, int), np.zeros(n, int)
    f = first.index.to_numpy()
    street[main["f"].to_numpy()] = main["street"].to_numpy()
    lo0, lo1 = on.groupby("f")["lo"].first().to_numpy(), on.groupby("f")["lo"].last().to_numpy()
    no[f] = np.where(lo0 != lo1, first.to_numpy() + " to " + last.to_numpy(), last.to_numpy())   # one number written
                                                                              # two ways ("1501", "1501-39") is one
    more[f] = (total.loc[f] - cnt).to_numpy()

    if given is not None:
        own = (street == "") & (given["no"] != "").to_numpy()
        street[own], no[own], aq[own] = given["street"].to_numpy()[own], given["no"].to_numpy()[own], 2
    lost, pk = np.flatnonzero(street == ""), np.flatnonzero(ok)
    if len(lost) and len(pk):
        li, pj = shapely.STRtree(pts[pk]).query_nearest(polys[lost], max_distance=config.BUILDING_CARD_NEAR_M, all_matches=False)
        street[lost[li]], no[lost[li]] = a["street"].to_numpy()[pk[pj]], a["no"].to_numpy()[pk[pj]]
        aq[lost[li]] = 1
    return pd.DataFrame({"street": street, "no": no, "more": more, "aq": aq, "label": label})


def standing_rows() -> tuple[gpd.GeoDataFrame, np.ndarray]:
    """The buildings the bundle draws from the City's footprints, in the bundle's order, by the same steps as
    export.export_buildings: each with `start` as drawn, `sourced` and the tall list's name and link."""
    from . import campus, landmarks, roof_levels, stale_use, tall
    from .export import clean_years, not_buildings
    b = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    b = b[~not_buildings(b)].copy()
    c = campus.apply(clean_years(stale_use.kinds(roof_levels.survey_heights(b))))
    years, _, m, _ = tall.sourced_years(c)
    c["sourced"] = c.index.isin(years.index)
    c["name"], c["url"] = "", ""
    if len(m):
        c.loc[m["idx"], "name"], c.loc[m["idx"], "url"] = m["name"].to_numpy(), m["url"].to_numpy()
    man = tall.load_manual()
    by_bin = pd.Series(c.index, index=c["bin"].astype(str))
    for r in man.itertuples():
        if str(r.bin) in by_bin.index and getattr(r, "status", "verified") != "needs_check":
            # the list's name, without its note in brackets
            c.loc[by_bin[str(r.bin)], ["name", "url"]] = [re.sub(r"\s*\(.*\)$", "", str(r.name)), getattr(r, "url", "") or ""]
    c.attrs = {}
    c = c.assign(tier=0, at=np.arange(len(c)))
    kept, _ = landmarks.apply_to_buildings(c, landmarks.load_parts())
    kept = kept[kept["end"].to_numpy(dtype=float) >= config.TRIM_BEFORE]   # as export drops them (pipeline/trim.py)
    return kept.reset_index(drop=True), kept["at"].to_numpy()


def first_rings(a: dict, tier: int) -> np.ndarray:
    return np.flatnonzero((a["tier"] == tier) & (a["cont"] == 0))


def ring_starts(a: dict, rings: np.ndarray) -> np.ndarray:
    return a["positions"].reshape(-1, 2)[a["startIndices"].astype("int64")[rings]].astype("float64")


def check_join(rings: np.ndarray, a: dict, c: pd.DataFrame, polys: np.ndarray) -> None:
    """The records are laid over the bundle by order, so every one is checked against its ring: the same count, its
    first corner on the footprint, and the same start year."""
    if len(rings) != len(c):
        raise SystemExit(f"building cards: {len(c)} buildings for {len(rings)} in buildings.json; run `pipeline export` first")
    far = shapely.distance(polys, shapely.points(ring_starts(a, rings))) > 0.5
    year = np.abs(a["start"][rings] - c["start"].to_numpy(dtype="float32")) > 0.01
    if far.any() or year.any():
        raise SystemExit(f"building cards: {int(far.sum())} buildings away from their ring and {int(year.sum())} with "
                         "another start year; buildings.json is older than its inputs, run `pipeline export` first")


def chunk_columns(t: pd.DataFrame) -> dict:
    """One piece's columns. `ring` is each building's first ring, as steps from the one before; `st` an index into
    the index file's `streets` (-1 none); `no`, `more`, `aq`: footprint_addresses; `k` an index into `labels` (-1
    none); `y`, `yq`, `ys`: the module docstring; `s` storeys (0 not recorded, or not plausible); `h` height in metres, 0 unless the
    LiDAR measured it; `a` the footprint in whole square metres; `b` its block; `names`: [place, name, link] of the
    few that have one."""
    ring = t["ring"].to_numpy()
    out = {"ring": np.diff(ring, prepend=0).tolist()}
    for k in ("st", "no", "more", "aq", "k", "y", "yq", "ys", "s", "h", "a", "b"):
        out[k] = t[k].tolist()
    out["names"] = [[int(i), n, u] for i, (n, u) in enumerate(zip(t["name"], t["url"])) if n]
    return out


def landmark_entry(r: dict) -> dict:
    """A landmark's row of content/landmarks.csv as its card reads it; `built` only where a source gives the years."""
    d = {"id": r["id"], "name": r["name"], "year": int(float(r["start_year"])), "h": round(float(r["height_m"]), 1),
         "source": r["source"], "checked": r["status"] == "verified"}
    return d | ({"built": r["built"]} if r.get("built") else {})


def landmark_entries(a: dict) -> tuple[list[dict], list[list[int]]]:
    """The named landmarks standing today and [ring, landmark] for each of their parts' rings."""
    from . import building_steps, landmarks
    from .geom import exterior_rings, to_scene_xy
    parts = building_steps.landmark_steps(landmarks.load_parts())
    parts = parts[parts["end"].to_numpy(dtype=float) >= config.TRIM_BEFORE].reset_index(drop=True)   # as export
    _, _, src = exterior_rings(to_scene_xy(parts.geometry).values, simplify_m=0.3)
    rings = np.flatnonzero(a["tier"] == 1)
    if len(src) != len(rings):
        raise SystemExit(f"building cards: {len(src)} landmark rings for {len(rings)} in buildings.json; run `pipeline export` first")
    ids = parts["id"].to_numpy()[src]
    rows = {r["id"]: r for r in landmarks.load_rows()}
    out, link, at = [], [], {}
    for ring, i in zip(rings.tolist(), ids):
        if a["end"][ring] <= config.BUILDING_CARD_YEAR:
            continue
        if i not in at:
            r = rows[i]
            at[i] = len(out)
            out.append(landmark_entry(r))
        link.append([ring, at[i]])
    return out, link


def dumps(obj: dict) -> str:
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False)


def write(name: str, obj: dict) -> int:
    text = dumps(obj)
    p = SCENE / name
    p.write_text(text, encoding="utf-8")
    from .export import APP_SCENE
    if APP_SCENE.exists():
        shutil.copy2(p, APP_SCENE / name)
    return len(text)


def run() -> None:
    from .export import APP_SCENE
    from .geom import to_scene_xy
    src = Path(config.OPA_RECORDS)
    if not src.exists():
        raise SystemExit(f"building cards: {src} not found (the City's property table; docs/sources.md)")
    man, a = read_layer(SCENE, "buildings")
    c, _ = standing_rows()
    polys = to_scene_xy(c.geometry).values
    rings = first_rings(a, 0)
    check_join(rings, a, c, polys)
    records = read_addresses(src)
    adr = footprint_addresses(polys, records, outline_addresses(c["bin"], set(records["street"])))

    stand = ((a["end"][rings] > config.BUILDING_CARD_YEAR) & (a["start"][rings] <= config.BUILDING_CARD_YEAR + 1))
    y, yq, ys = year_codes(c, c["sourced"].to_numpy(dtype=bool), c["start"].to_numpy(dtype=float))
    streets = sorted(set(adr["street"]) - {""})
    street_at = {s: i for i, s in enumerate(streets)}
    # a tall building's one record can be of its garage
    said = np.where((adr["label"] == "Garage") & (c["kind"] == "tower").to_numpy(), "", adr["label"])
    label = np.where(said != "", said, c["kind"].map(KIND_LABEL).fillna(""))
    labels = sorted(set(label) - {""})
    height = np.where((c["height_src"] == "lidar") & ~c["bin"].astype(str).isin(config.CARD_NO_HEIGHT), c["height_m"], 0).round(1)
    label_at = {s: i for i, s in enumerate(labels)}
    t = pd.DataFrame({
        "ring": rings, "st": [street_at.get(s, -1) for s in adr["street"]], "no": adr["no"], "more": adr["more"],
        "aq": adr["aq"], "k": [label_at.get(s, -1) for s in label], "y": y, "yq": yq, "ys": ys,
        "s": plausible_storeys(c["stories"].fillna(0).round().astype(int).to_numpy(), height), "h": height,
        "a": (c["area_sqft"] * config.FT_TO_M ** 2).round().astype(int), "b": c["block_id"].astype(int),
        "name": c["name"].fillna(""), "url": c["url"].fillna("")})[stand].reset_index(drop=True)

    for d in {SCENE, APP_SCENE}:
        for p in (d.glob("building_cards*.json") if d.exists() else []):
            p.unlink()
    size = config.BUILDING_CARD_CHUNK
    total, starts = 0, []
    for i, at in enumerate(range(0, len(t), size)):
        piece = t.iloc[at:at + size]
        starts.append(int(piece["ring"].iloc[0]))
        total += write(f"building_cards_{i:03d}.json", chunk_columns(piece))
    marks, mark_rings = landmark_entries(a)
    write("building_cards.json", {
        "bundle": {"count": man["count"], "vertices": int(a["startIndices"][-1])}, "year": config.BUILDING_CARD_YEAR,
        "opa_date": date.fromtimestamp(src.stat().st_mtime).isoformat(), "streets": [display_name(s) for s in streets],
        "labels": labels, "chunks": starts, "landmarks": marks, "landmark_rings": mark_rings})
    print(f"building cards: {len(t)} buildings in {len(starts)} pieces, {total / 1e6:.1f} MB; year "
          f"{dict(zip(['none', 'recorded', 'doubted', 'estimate', 'sourced', 'added'], np.bincount(t['yq'], minlength=6).tolist()))}; "
          f"address in the footprint {(t['aq'] == 0).mean():.1%}, none {(t['st'] < 0).sum()}; kind given {(t['k'] >= 0).mean():.1%}")
