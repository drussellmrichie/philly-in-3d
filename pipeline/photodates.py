"""Dating large undated buildings by the first aerial photograph that shows them (DESIGN.md 6.2 rule 6c).

Rule 6 keeps a large building with no assessor year from standing before buildings of its size were built, and rule 6b
keeps it from standing before the City's footprint layer that first shows it. Neither dates a large building that the
1996 layer already shows: it still takes its block's first epoch, often decades before it was built. For those, a
person (or a vision model checked on a blind set) looks at the
building in the 1928, 1959, 1975, 1996, and 2025 photographs and records the first one that shows it.

    uv run pipeline photodates        # the review set, its photo chips, and contact sheets in data/scene/photo_review/

The calls go into data/manual/photo_dates.yaml (one entry per `bin`), which `export.clean_years` reads
(`apply`). A sourced year goes into data/manual/tall_buildings.yaml instead, which rule 7 applies last.

The chips are cached in data/scene/photo_review/ (not committed: they are the City's imagery).
"""
from __future__ import annotations

import io
import math
import time
from pathlib import Path

import numpy as np
import pandas as pd
import yaml
from PIL import Image, ImageDraw

from . import config
from .paths import MANUAL, REPORTS, SCENE

MANUAL_FILE = MANUAL / "photo_dates.yaml"
CACHE = SCENE / "photo_review"
UA = {"User-Agent": "open-philly-pipeline/1.0"}


# ---------------------------------------------------------------------------
# The override file and the rule
# ---------------------------------------------------------------------------
def load() -> pd.DataFrame:
    """Entries of data/manual/photo_dates.yaml: bin, first_seen (a key of config.PHOTO_INTERVALS), and the rest."""
    if not MANUAL_FILE.exists():
        return pd.DataFrame(columns=["bin", "first_seen"])
    rows = yaml.safe_load(MANUAL_FILE.read_text(encoding="utf-8")).get("buildings") or []
    d = pd.DataFrame(rows)
    if len(d):
        d["bin"] = d["bin"].astype(str)
        bad = ~d["first_seen"].isin(list(config.PHOTO_INTERVALS))
        if bad.any():
            raise ValueError(f"{MANUAL_FILE.name}: unknown first_seen {sorted(set(d.first_seen[bad]))}")
        dup = d["bin"].duplicated()
        if dup.any():
            raise ValueError(f"{MANUAL_FILE.name}: duplicate bins {sorted(set(d.bin[dup]))}")
    return d


def apply(bins: pd.Series, start: np.ndarray, conf: np.ndarray, u: np.ndarray,
          entries: pd.DataFrame | None = None) -> np.ndarray:
    """Rule 6c. For inferred starts (conf 0 or 1) with an entry: a start outside the photo interval the building was
    first seen in is redrawn inside it by the building's hash (`u`), and conf becomes 0. "before 1928" only caps the
    start at the 1928 photo; "cannot tell" changes nothing. Returns a mask of the buildings moved; edits start and
    conf in place."""
    d = load() if entries is None else entries
    moved = np.zeros(len(start), dtype=bool)
    if d is None or not len(d):
        return moved
    call = pd.Series(d["first_seen"].values, index=d["bin"].astype(str)).reindex(bins.astype(str).values).values
    for key, (lo, hi) in config.PHOTO_INTERVALS.items():
        if hi is None:          # cannot tell
            continue
        sel = (call == key) & (conf <= 1)
        if lo is None:          # before the first photo: a cap only
            sel &= start > hi
            start[sel] = hi - u[sel] * config.START_JITTER_YEARS
        else:
            sel &= (start < lo) | (start > hi)
            start[sel] = lo + u[sel] * (hi - lo)
        conf[sel] = 0
        moved |= sel
    return moved


def review_set(c: pd.DataFrame, after: np.ndarray | None, by: np.ndarray | None) -> np.ndarray:
    """The buildings to review: no assessor year, inferred start (conf 0 or 1) before PHOTO_REVIEW_BEFORE, footprint
    over PHOTO_REVIEW_MIN_AREA_M2, and present in the City's earliest footprint layer (so rule 6b does not date it).
    `c` carries the starts and confidences after rule 6b."""
    area = (c["area_sqft"].astype(float).values * config.FT_TO_M ** 2 if "area_sqft" in c
            else np.full(len(c), np.nan))
    first_vintage = config.VINTAGES[0][1]
    if after is None:
        seen = np.ones(len(c), dtype=bool)
    else:
        seen = ~np.isfinite(after) & np.isfinite(by) & (by <= first_vintage)
    return (c["year"].isna().values & (c["conf"].values <= 1) & (area > config.PHOTO_REVIEW_MIN_AREA_M2)
            & (c["start"].values < config.PHOTO_REVIEW_BEFORE) & seen)


# ---------------------------------------------------------------------------
# Photo chips
# ---------------------------------------------------------------------------
def _get(url: str, params: dict | None = None) -> bytes | None:
    import requests
    for attempt in range(5):
        try:
            r = requests.get(url, params=params, headers=UA, timeout=60)
            if r.status_code == 404 or not r.headers.get("content-type", "").startswith("image"):
                return None
            r.raise_for_status()
            return r.content
        except Exception as e:  # noqa: BLE001
            print(f"  retry {attempt + 1}: {e}", flush=True)
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"failed: {url}")


def window(geom, margin_m: float = None) -> tuple[float, float, float]:
    """(centre x, centre y, half side) of the square chip around a footprint, CRS_WORK feet."""
    m = (config.PHOTO_CHIP_MARGIN_M if margin_m is None else margin_m) / config.FT_TO_M
    minx, miny, maxx, maxy = geom.bounds
    return (minx + maxx) / 2, (miny + maxy) / 2, max(maxx - minx, maxy - miny) / 2 + m


def _chip_px(half: float) -> int:
    return int(round(2 * half * config.FT_TO_M / config.PHOTO_CHIP_M_PER_PX))


def chip_cache(year: int, bin_: str, half: float, cx: float, cy: float) -> np.ndarray:
    """One chip, RGB, on a north-up grid of PHOTO_CHIP_M_PER_PX centred on (cx, cy). Cached as a JPEG."""
    p = CACHE / str(year) / f"{bin_}.jpg"
    if p.exists():
        return np.asarray(Image.open(p).convert("RGB"))
    p.parent.mkdir(parents=True, exist_ok=True)
    n = _chip_px(half)
    caches = dict(config.FIRSTSEEN_CACHES)
    if year in caches:
        img = _from_cache(caches[year], cx, cy, half, n)
    else:
        layers = dict(config.FIRSTSEEN_FLIGHTS)[year]
        body = _get(config.ORTHO_SERVICE.format(year=year),
                    {"bbox": f"{cx - half},{cy - half},{cx + half},{cy + half}", "bboxSR": 2272, "imageSR": 2272,
                     "size": f"{n},{n}", "format": "jpg", "layers": layers, "f": "image"})
        img = (np.asarray(Image.open(io.BytesIO(body)).convert("RGB")) if body is not None
               else np.zeros((n, n, 3), np.uint8))
        time.sleep(config.ORTHO_REQUEST_PAUSE_S / 4)
    Image.fromarray(img).save(p, quality=90)
    return img


def _from_cache(name: str, cx: float, cy: float, half: float, n: int) -> np.ndarray:
    """The chip from one of the City's tile caches: the zoom-FIRSTSEEN_CACHE_ZOOM tiles it touches (cached under
    data/scene/photo_review/tiles/), warped onto the chip grid."""
    from pyproj import Transformer
    from rasterio.transform import Affine, from_origin
    from rasterio.warp import Resampling, reproject

    z = config.FIRSTSEEN_CACHE_ZOOM
    to_ll = Transformer.from_crs(config.CRS_WORK, "EPSG:4326", always_xy=True)
    lons, lats = to_ll.transform([cx - half, cx + half, cx - half, cx + half], [cy - half, cy - half, cy + half, cy + half])
    N = 2 ** z
    tx = lambda lon: int((lon + 180) / 360 * N)  # noqa: E731
    ty = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * N)  # noqa: E731
    xa, xb, ya, yb = tx(min(lons)), tx(max(lons)), ty(max(lats)), ty(min(lats))
    src = np.zeros(((yb - ya + 1) * 256, (xb - xa + 1) * 256, 3), np.uint8)
    folder = CACHE / "tiles" / name
    folder.mkdir(parents=True, exist_ok=True)
    for y in range(ya, yb + 1):
        for x in range(xa, xb + 1):
            p = folder / f"{z}_{y}_{x}.jpg"
            if not p.exists():
                body = _get(config.FIRSTSEEN_CACHE_URL.format(name=name, z=z, y=y, x=x))
                if body is None:
                    continue
                p.write_bytes(body)
                time.sleep(config.FIRSTSEEN_CACHE_PAUSE_S)
            src[(y - ya) * 256:(y - ya + 1) * 256, (x - xa) * 256:(x - xa + 1) * 256] = \
                np.asarray(Image.open(p).convert("RGB"))[:256, :256]
    R = 6378137.0
    mt = 2 * math.pi * R / N
    src_tr = Affine(mt / 256, 0, -math.pi * R + xa * mt, 0, -mt / 256, math.pi * R - ya * mt)
    ft = 2 * half / n
    dst = np.zeros((3, n, n), np.uint8)
    reproject(np.moveaxis(src, 2, 0), dst, src_transform=src_tr, src_crs="EPSG:3857",
              dst_transform=from_origin(cx - half, cy + half, ft, ft), dst_crs=config.CRS_WORK,
              resampling=Resampling.bilinear)
    return np.moveaxis(dst, 0, 2)


def sheet(rows: pd.DataFrame, path: Path, chip: int = 200, years: list[int] | None = None) -> None:
    """One row per building (`rows` has bin, geometry, label), one column per photo, the footprint outlined."""
    years = years or config.PHOTO_REVIEW_YEARS
    lab_w = 230
    img = Image.new("RGB", (lab_w + chip * len(years), 16 + chip * len(rows)), "white")
    d = ImageDraw.Draw(img)
    for k, y in enumerate(years):
        d.text((lab_w + k * chip + 4, 2), str(y), fill="black")
    for r, row in enumerate(rows.itertuples()):
        cx, cy, half = window(row.geometry)
        geom = row.geometry if row.geometry.geom_type == "Polygon" else max(row.geometry.geoms, key=lambda g: g.area)
        xs, ys = geom.exterior.xy
        sc = chip / (2 * half)
        ring = [((x - cx + half) * sc, (cy + half - y) * sc) for x, y in zip(xs, ys)]
        for k, y in enumerate(years):
            a = chip_cache(y, str(row.bin), half, cx, cy)
            im = Image.fromarray(a).resize((chip, chip), Image.BILINEAR)
            ImageDraw.Draw(im).line(ring, fill=(255, 220, 0), width=1)
            img.paste(im, (lab_w + k * chip, 16 + r * chip))
        for ln, text in enumerate(str(row.label).splitlines()):
            d.text((4, 16 + r * chip + 4 + ln * 13), text, fill="black")
    img.save(path, quality=88)


def write_report(s: pd.DataFrame, before: np.ndarray, after: np.ndarray, sourced: dict[str, float], replaced: set[str]) -> None:
    """reports/photo_dates.md and reports/photo_dates_sample.jpg. `s` is the review set with clean_years starts without
    (`before`, after rule 6b) and with (`after`) rules 6c and 7; `sourced` the sourced year by bin from tall_buildings.yaml;
    `replaced` the bins a landmark replaces. Every number here is computed from those."""
    calls = load()
    call = pd.Series(calls["first_seen"].values, index=calls["bin"]).reindex(s["bin"].astype(str)).fillna("(none)").values
    conf = pd.Series(calls["confidence"].values, index=calls["bin"]).reindex(s["bin"].astype(str)).values
    is_src = s["bin"].astype(str).isin(set(sourced)).to_numpy()
    moved = (np.abs(after - before) > 0.5) & ~is_src     # moved by the photo rule
    moved_src = (np.abs(after - before) > 0.5) & is_src  # moved by a written date (rule 7)
    order = list(config.PHOTO_INTERVALS) + ["(none)"]
    lines = ["# Large undated buildings dated by the first aerial photo that shows them", "",
             "Generated by `uv run pipeline photodates` (`pipeline/photodates.py`; DESIGN.md 6.2 rule 6c). The calls are in "
             "`data/manual/photo_dates.yaml`; the review sheets, which contain the City's 1928, 1959, and 1975 tile caches, are "
             "in `data/scene/photo_review/` and are not committed.", "",
             f"The set: extant buildings with no assessor year, a footprint over {config.PHOTO_REVIEW_MIN_AREA_M2:,.0f} m2, "
             f"present in the City's 1996 footprint layer, that rules 1 to 6b stand before {config.PHOTO_REVIEW_BEFORE:.0f}: "
             f"**{len(s)}** buildings. With an entry in the file: {int((call != '(none)').sum())}.", "",
             "## Calls", "",
             "\"Moved\" counts the buildings whose start this rule changes (a sourced year, applied later by rule 7, is counted "
             "under sources below). Confidence is the reader's: 2 plain in the photos, 1 probable, 0 a guess.", "",
             "| first seen | buildings | confidence 2 / 1 / 0 | moved | start after the rule, median |", "|---|---|---|---|---|"]
    for k in order:
        m = call == k
        if not m.any():
            continue
        c = pd.Series(conf[m]).value_counts()
        med = f"{np.median(after[m & moved]):.0f}" if (m & moved).any() else ""
        lines.append(f"| {k} | {int(m.sum())} | {int(c.get(2, 0))} / {int(c.get(1, 0))} / {int(c.get(0, 0))} | "
                     f"{int((m & moved).sum())} | {med} |")
    lines.append(f"| all | {len(s)} | | {int(moved.sum())} | |")
    bins = s["bin"].astype(str)
    # the photo calls against the written dates: a call agrees when the sourced year lies in its interval (a year either
    # side for construction time and the photo's season)
    note = pd.Series(calls["photos"].values, index=calls["bin"]).reindex(bins).fillna("").values
    agree, checked, misses = 0, 0, []
    for i, b in enumerate(bins):
        if b not in sourced or call[i] in ("cannot tell", "(none)"):
            continue
        lo, hi = config.PHOTO_INTERVALS[call[i]]
        y = sourced[b]
        checked += 1
        if (lo is None or y >= lo - 1) and y <= hi + 1:
            agree += 1
        else:
            misses.append(f"{b} ({call[i]}, written {y:.0f})")
    lines += ["", "## Written sources", "",
              f"Buildings of the set with a sourced year in `data/manual/tall_buildings.yaml` (rule 7, applied last as a recorded "
              f"year): **{int(is_src.sum())}**, of which {int(moved_src.sum())} move. Each entry there cites the page it came "
              "from.", "",
              f"Against those years the photo call was right for {agree} of {checked} (the written year inside the call's "
              f"interval, a year either side). Misses: {', '.join(misses) if misses else 'none'}.", "",
              f"Buildings of the set that a landmark replaces in the scene (DESIGN.md 6.5), so their date here does not show: "
              f"{int(bins.isin(replaced).sum())}.", "",
              "## Flags", "",
              "Read from the calls, for whoever works on these next:", "",
              f"- Gone in the 2025 photo, still standing in the scene to the present: "
              f"{', '.join(b for b, n in zip(bins, note) if 'demolished' in n) or 'none'}.",
              f"- A new building on an outline the 1996 layer covers (rowhouses merged into one polygon there): "
              f"{', '.join(b for b, c in zip(bins, call) if c == 'after 1996') or 'none'}.",
              f"- Not readable: {', '.join(b for b, c in zip(bins, call) if c == 'cannot tell') or 'none'}.",
              "- No building of the set has an assessor year, so none of these dates corrects one.", "",
              "## Every building", "",
              "| bin | name | m2 | first seen | conf | start before | start after | photos |", "|---|---|---|---|---|---|---|---|"]
    for i, r in enumerate(s.itertuples()):
        nm = str(r.building_name).strip() if isinstance(r.building_name, str) else ""
        tag = " (sourced)" if str(r.bin) in sourced else (" (landmark)" if str(r.bin) in replaced else "")
        cf = "" if pd.isna(conf[i]) else f"{int(conf[i])}"
        lines.append(f"| {r.bin} | {nm}{tag} | {r.area_m2:,.0f} | {call[i]} | {cf} | {before[i]:.0f} | {after[i]:.0f} | {note[i]} |")
    (REPORTS / "photo_dates.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    # the figure: one moved building of each interval (the first of each), the 1996 and 2025 orthophotos only (the tile
    # caches are not republished; docs/sources.md)
    pick = []
    for k in order:
        idx = np.nonzero((call == k) & moved)[0][:2] if k not in ("before 1928", "by 1959", "cannot tell", "(none)") else []
        pick += list(idx)
    if pick:
        f = s.iloc[pick].copy()
        f["label"] = [f"bin {b}\n{(nm if isinstance(nm, str) else '')[:30]}\nfirst seen {call[i]}\n"
                      f"start {before[i]:.0f} -> {after[i]:.0f}" for i, b, nm in zip(pick, f.bin, f.building_name)]
        sheet(f, REPORTS / "photo_dates_sample.jpg", chip=150, years=[1996, 2025])
    print(f"wrote {REPORTS / 'photo_dates.md'} and photo_dates_sample.jpg")


def run() -> None:
    import geopandas as gpd

    from . import export, landmarks, tall
    j = gpd.read_parquet(SCENE / "buildings_joined.parquet")
    c = export.clean_years(j)   # carries the review set and the starts before rule 6c (`photo_review`, `start_6b`)
    c.attrs = {}
    s = c[c["photo_review"].to_numpy()].copy()
    s["area_m2"] = s["area_sqft"].astype(float) * config.FT_TO_M ** 2
    s = s.sort_values("start_6b", kind="stable")
    print(f"photodates: {len(s)} buildings to review", flush=True)
    calls = load()
    have = set(calls["bin"]) if len(calls) else set()
    s["reviewed"] = s["bin"].astype(str).isin(have)
    keep = ["bin", "fid", "building_name", "kind", "area_m2", "height_m", "first_built", "start_6b", "reviewed"]
    CACHE.mkdir(parents=True, exist_ok=True)
    s[keep + ["geometry"]].to_parquet(CACHE / "review_set.parquet")
    s["label"] = [f"#{n + 1}  bin {b}\n{nm[:30]}\n{k}, {a:,.0f} m2, {h:.0f} m\nscene start {st:.0f}\n"
                  f"block epoch {fb:.0f}"
                  for n, (b, nm, k, a, h, st, fb) in enumerate(zip(s.bin, s.building_name.fillna("").astype(str).str.strip(),
                                                                    s.kind, s.area_m2, s.height_m.fillna(0), s.start_6b,
                                                                    s.first_built))]
    per = config.PHOTO_REVIEW_ROWS_PER_SHEET
    for p in range(0, len(s), per):
        path = CACHE / f"sheet_{p // per + 1:02d}.jpg"
        if not path.exists():
            sheet(s.iloc[p:p + per], path)
            print(f"  {path.name}: rows {p + 1} to {min(p + per, len(s))}", flush=True)
    print(f"photodates: {int(s.reviewed.sum())} of {len(s)} have an entry in {MANUAL_FILE.name}")
    if not len(calls):
        return
    man = tall.load_manual()
    ok = man[man["status"] != "needs_check"] if len(man) else man
    sourced = dict(zip(ok["bin"].astype(str), ok["year"].astype(float))) if len(ok) else {}
    parts = landmarks.load_parts()
    standing = parts[parts["end"] >= config.FOREVER]
    replaced = set()
    if len(standing):
        u = standing.geometry.union_all()
        share = s.geometry.intersection(u).area / s.geometry.area
        replaced = set(s.loc[share >= config.LANDMARK_REPLACE_SHARE, "bin"].astype(str))
    write_report(s, s["start_6b"].to_numpy(), s["start"].to_numpy(), sourced, replaced)


if __name__ == "__main__":
    run()
