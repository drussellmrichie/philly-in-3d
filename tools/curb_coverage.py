"""How much of the street network the City's curb polygons cover.

    uv run python tools/curb_coverage.py fetch    # all curb polygons, every fcode, into data/raw/curbs_all.geojson
    uv run python tools/curb_coverage.py report   # reports/curb_coverage.md, curb_coverage_by_class.csv, and a check
                                                  # image, reports/curb_coverage_check.png (not committed); also widths
    uv run python tools/curb_coverage.py widths   # data/raw/street_widths.parquet (each segment's measured width, for
                                                  # pipeline/network.py) from the saved samples

The City's `Curbs` layer (OpenDataPhilly "Curbs") holds polygons drawn from orthophotography: blocks out to the curb,
and the drivable pavement between them. The layer publishes no meaning for its `fcode` codes, so the report infers it
from where each code's polygons lie against the street centrelines. The fetch takes every code; nothing is filtered
until the report.

The measure: points every SAMPLE_M along the centrelines the scene draws (config.STREET_CLASSES_RENDERED). At each
point, is it on the curb layer's pavement (fcode 1000, within ON_TOL_M), and along a line square to the street,
PROBE_M each way, does the pavement end at a curb on both sides? Where it does, the pavement's width there is measured
and compared with the width the scene draws for that class (config.STREET_WIDTH_M). A divided road is measured on the
carriageway its centreline lies on.

This is a measurement for planning step 4 (sidewalks from the curbs); it changes nothing in the scene, and the fetch
leaves data/raw/MANIFEST.json alone.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
import shapely

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline import config  # noqa: E402
from pipeline.centerline import read_streets  # noqa: E402
from pipeline.paths import RAW, REPORTS  # noqa: E402

SERVICE = f"{config.ARCGIS_HUB}/Curbs/FeatureServer/0"
FIELDS = "objectid,curbs_poly_id,fcode,update_,add_date,chg_src"
DEST = RAW / "curbs_all.geojson"
UA = {"User-Agent": "open-philly-pipeline/1.0"}
CRS_M = 32618            # UTM 18N: metres on the ground, for lengths and widths
PAVEMENT = 1000          # fcode of the drivable pavement (the layer's description: "the area of drivable pavement")
SAMPLE_M = 10.0          # spacing of sample points along a centreline
ON_TOL_M = 2.0           # a point this near the pavement counts as on it (centrelines are not drawn to the curb data)
PROBE_M = 40.0           # half-length of the line square to the street; wider pavement counts as "no curb found"
END_M = 15.0             # widths are measured only this far from a segment's ends: nearer, the probe runs down the cross street
GRID_M = 300.0           # the pavement is cut into tiles this size, so one city-wide polygon can be indexed


def fetch() -> None:
    features, offset = [], 0
    while True:
        params = {"where": "1=1", "outFields": FIELDS, "outSR": "4326", "f": "geojson", "orderByFields": "objectid",
                  "resultOffset": offset, "resultRecordCount": 2000}
        for attempt in range(4):
            try:
                fc = requests.get(f"{SERVICE}/query", params=params, headers=UA, timeout=300).json()
                if "features" in fc:
                    break
            except Exception as e:  # noqa: BLE001
                print(f"  retry {attempt + 1}: {e}")
            time.sleep(5 * (attempt + 1))
        else:
            raise RuntimeError(f"Curbs download failed at offset {offset}")
        features += fc["features"]
        offset += 2000
        print(f"  {len(features)}", flush=True)
        if len(fc["features"]) < 2000:
            break
    DEST.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    print(f"{DEST}: {len(features)} polygons")


def tiles(geoms: np.ndarray) -> np.ndarray:
    """Cut polygons into GRID_M tiles (only the large ones need it)."""
    out = []
    for g in geoms:
        x0, y0, x1, y1 = g.bounds
        if max(x1 - x0, y1 - y0) <= GRID_M:
            out.append(g); continue
        xs, ys = np.arange(x0, x1, GRID_M), np.arange(y0, y1, GRID_M)
        boxes = shapely.box(*[a.ravel() for a in np.meshgrid(xs, ys)], *[a.ravel() + GRID_M for a in np.meshgrid(xs, ys)])
        parts = shapely.intersection(g, boxes)
        out += [p for p in parts if not p.is_empty]
    out = shapely.get_parts(np.array(out))
    return out[shapely.get_dimensions(out) == 2]


def samples(streets: gpd.GeoDataFrame) -> pd.DataFrame:
    """Points every SAMPLE_M along each centreline, with the local direction."""
    rows = []
    for i, g in enumerate(streets.geometry.values):
        for line in shapely.get_parts(g):
            n = max(int(line.length // SAMPLE_M), 1)
            d = (np.arange(n) + 0.5) * line.length / n
            a, b = shapely.line_interpolate_point(line, np.maximum(d - 1, 0)), shapely.line_interpolate_point(line, np.minimum(d + 1, line.length))
            dx, dy = shapely.get_x(b) - shapely.get_x(a), shapely.get_y(b) - shapely.get_y(a)
            p = shapely.line_interpolate_point(line, d)
            rows.append(pd.DataFrame({"street": i, "x": shapely.get_x(p), "y": shapely.get_y(p), "dx": dx, "dy": dy,
                                      "len": line.length / n, "mid": np.minimum(d, line.length - d) >= END_M}))
    s = pd.concat(rows, ignore_index=True)
    norm = np.hypot(s.dx, s.dy).replace(0, np.nan)
    s["nx"], s["ny"] = -s.dy / norm, s.dx / norm
    return s


def widths(s: pd.DataFrame, pave: np.ndarray, tree: shapely.STRtree) -> pd.DataFrame:
    """Pavement width square to the street at each point, and whether a curb ends it on each side within PROBE_M."""
    ok = s.nx.notna().values
    x0, y0 = s.x.values, s.y.values
    nx, ny = s.nx.fillna(0).values, s.ny.fillna(0).values
    probe = shapely.linestrings(np.stack([np.stack([x0 - nx * PROBE_M, y0 - ny * PROBE_M], 1),
                                          np.stack([x0 + nx * PROBE_M, y0 + ny * PROBE_M], 1)], 1))
    li, pi = tree.query(probe, predicate="intersects")
    cut = shapely.intersection(probe[li], pave[pi])
    # Position of each cut piece along the probe, from -PROBE_M to +PROBE_M; pieces of one probe are merged where they
    # touch (the tiles split the pavement), and the piece holding the street's own point is kept.
    parts = shapely.get_parts(cut, return_index=True)
    geoms, idx = parts
    keep = shapely.get_type_id(geoms) == 1
    geoms, src = geoms[keep], li[idx[keep]]
    c = shapely.get_coordinates(geoms)
    n = shapely.get_num_coordinates(geoms)
    first, last = c[np.r_[0, np.cumsum(n)[:-1]]], c[np.cumsum(n) - 1]
    ta = (first[:, 0] - x0[src]) * nx[src] + (first[:, 1] - y0[src]) * ny[src]
    tb = (last[:, 0] - x0[src]) * nx[src] + (last[:, 1] - y0[src]) * ny[src]
    seg = pd.DataFrame({"p": src, "a": np.minimum(ta, tb), "b": np.maximum(ta, tb)}).sort_values(["p", "a"])
    lo = np.full(len(s), np.nan); hi = np.full(len(s), np.nan)
    for p, g in seg.groupby("p", sort=False):
        a, b = g.a.values, g.b.values
        # merge runs that touch (gap under 5 cm), then take the run nearest the street's point
        brk = np.r_[True, a[1:] > np.maximum.accumulate(b)[:-1] + 0.05]
        run = np.cumsum(brk) - 1
        ra = np.array([a[run == k].min() for k in range(run.max() + 1)])
        rb = np.array([b[run == k].max() for k in range(run.max() + 1)])
        dist = np.where((ra <= ON_TOL_M) & (rb >= -ON_TOL_M), 0, np.minimum(abs(ra), abs(rb)))
        k = int(np.argmin(dist))
        if dist[k] == 0:
            lo[p], hi[p] = ra[k], rb[k]
    out = pd.DataFrame({"on": ~np.isnan(lo) & ok, "lo": lo, "hi": hi})
    edge = PROBE_M - 0.05
    out["both"] = out.on & (out.lo > -edge) & (out.hi < edge)
    out["width"] = np.where(out.both, out.hi - out.lo, np.nan)
    return out


CHECK_AREAS = {"10th, Reed, Passyunk": (-75.1612, 39.9318, 220), "City Hall": (-75.1636, 39.9526, 300),
               "I-95 at Penn's Landing": (-75.1410, 39.9470, 350)}   # (lon, lat, half-size in m)


def check_image(curbs: gpd.GeoDataFrame, streets: gpd.GeoDataFrame, s: pd.DataFrame) -> None:
    """reports/curb_coverage_check.png: polygons by fcode, centrelines dashed, each measured width as a green line
    from curb to curb, and a red x where a mid-block point found no curb on one side."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from pyproj import Transformer
    to_m = Transformer.from_crs(4326, CRS_M, always_xy=True)
    cmap = plt.get_cmap("tab20")
    colour = {f: cmap(i) for i, f in enumerate(sorted(curbs.fcode.unique()))}
    fig, axs = plt.subplots(1, len(CHECK_AREAS), figsize=(8 * len(CHECK_AREAS), 8.5))
    for ax, (name, (lon, lat, r)) in zip(axs, CHECK_AREAS.items()):
        x, y = to_m.transform(lon, lat)
        box = shapely.box(x - r, y - r, x + r, y + r)
        for f, g in curbs[curbs.intersects(box)].groupby("fcode"):
            g.plot(ax=ax, color=colour[f], edgecolor="k", linewidth=0.3, label=str(f))
        streets[streets.intersects(box)].plot(ax=ax, color="k", linewidth=0.6, linestyle="--")
        p = s[(abs(s.x - x) < r) & (abs(s.y - y) < r) & s.mid & s.on]
        b = p[p.both]
        ax.plot(np.stack([b.x + b.nx * b.lo, b.x + b.nx * b.hi]), np.stack([b.y + b.ny * b.lo, b.y + b.ny * b.hi]),
                color="lime", lw=0.8)
        n = p[~p.both]
        ax.plot(n.x, n.y, "rx", ms=3)
        ax.set_xlim(x - r, x + r); ax.set_ylim(y - r, y + r); ax.set_aspect("equal")
        ax.set_xticks([]); ax.set_yticks([]); ax.set_title(name); ax.legend(fontsize=7, loc="upper right", title="fcode")
    plt.tight_layout()
    plt.savefig(REPORTS / "curb_coverage_check.png", dpi=110)
    plt.close(fig)


def report() -> None:
    curbs = gpd.read_file(DEST).to_crs(CRS_M)
    streets = read_streets().to_crs(CRS_M)
    streets = streets[streets["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
    limits = gpd.read_file(RAW / "city_limits.geojson").to_crs(CRS_M).union_all()
    districts = gpd.read_file(RAW / "planning_districts.geojson").to_crs(CRS_M)

    # What each fcode is: count, area, and how often a drawn centreline runs through its polygons.
    curbs["ha"] = curbs.area / 1e4
    sidx = shapely.STRtree(streets.geometry.values)
    ci, _ = sidx.query(curbs.geometry.values, predicate="intersects")
    curbs["crossed"] = np.isin(np.arange(len(curbs)), ci)
    curbs["in_city"] = curbs.geometry.representative_point().within(limits)
    codes = curbs.groupby("fcode").agg(polygons=("ha", "size"), hectares=("ha", "sum"), median_m2=("ha", "median"),
                                       largest_ha=("ha", "max"), crossed=("crossed", "mean"), in_city=("in_city", "mean"))
    codes["median_m2"] *= 1e4

    pave = tiles(curbs.loc[curbs.fcode == PAVEMENT].geometry.values)
    other = curbs.loc[curbs.fcode != PAVEMENT].reset_index(drop=True)
    s = samples(streets)
    s["class"] = streets["class"].values[s.street]
    w = widths(s, pave, shapely.STRtree(pave))
    s = pd.concat([s, w], axis=1)
    s["both"] &= s.mid
    s.loc[~s.mid, "width"] = np.nan

    # Points off the pavement: inside which other code, or in none.
    pts = shapely.points(s.x.values, s.y.values)
    off = ~s.on.values
    pi, oi = shapely.STRtree(other.geometry.values).query(pts[off], predicate="within")
    where = np.full(off.sum(), "no polygon", dtype=object)
    where[pi] = other.fcode.values[oi].astype(str)
    s["where"] = "pavement"
    s.loc[off, "where"] = where
    s["in_city"] = shapely.within(pts, limits)
    di, dj = shapely.STRtree(districts.geometry.values).query(pts, predicate="within")
    s["district"] = None
    s.loc[di, "district"] = districts.iloc[dj][[c for c in districts.columns if c.lower().startswith("dist_name")][0]].values

    km = lambda m: m.sum() / 1000  # noqa: E731
    by_class = s.groupby("class").apply(lambda g: pd.Series({
        "km": km(g.len), "on_pavement": (g.len * g.on).sum() / g.len.sum(),
        "mid_block": (g.len * g.mid).sum() / g.len.sum(),
        "curb_both_sides": (g.len * g.both).sum() / (g.len * g.mid).sum(),
        "width_p25_m": g.width.quantile(0.25), "width_median_m": g.width.median(), "width_p75_m": g.width.quantile(0.75),
        "drawn_width_m": config.STREET_WIDTH_M.get(int(g.name), np.nan)}), include_groups=False)
    allrow = pd.Series({"km": km(s.len), "on_pavement": (s.len * s.on).sum() / s.len.sum(),
                        "mid_block": (s.len * s.mid).sum() / s.len.sum(),
                        "curb_both_sides": (s.len * s.both).sum() / (s.len * s.mid).sum(), "width_p25_m": s.width.quantile(0.25),
                        "width_median_m": s.width.median(), "width_p75_m": s.width.quantile(0.75), "drawn_width_m": np.nan},
                       name="all")
    by_class = pd.concat([by_class, allrow.to_frame().T])
    by_class.index.name = "class"
    by_class.round(3).to_csv(REPORTS / "curb_coverage_by_class.csv")

    off_where = s.loc[off].groupby("where").len.sum().sort_values(ascending=False) / s.len.sum()
    by_dist = s.groupby("district").apply(lambda g: pd.Series({
        "km": km(g.len), "on_pavement": (g.len * g.on).sum() / g.len.sum(),
        "curb_both_sides": (g.len * g.both).sum() / (g.len * g.mid).sum()}), include_groups=False).sort_values("curb_both_sides")
    outside = s.loc[~s.in_city, "len"].sum() / s.len.sum()

    names = {1: "expressway", 2: "major arterial", 3: "minor arterial", 4: "collector", 5: "local", 6: "ramp"}
    pct = lambda v: f"{100 * v:.1f}%"  # noqa: E731
    L = ["# City curb polygons: what share of the streets they cover", "",
         "Generated by `uv run python tools/curb_coverage.py report` from `data/raw/curbs_all.geojson` (the City's "
         "`Curbs` layer, every fcode, fetched by `... fetch`) and `data/raw/streets.geojson` (the City centreline). "
         "Do not edit by hand.", "",
         f"Measured at points every {SAMPLE_M:.0f} m along the centrelines the scene draws (classes "
         f"{sorted(config.STREET_CLASSES_RENDERED)}). A point is *on pavement* when it lies within {ON_TOL_M:.0f} m of "
         f"an fcode {PAVEMENT} polygon. *Curb both sides* means that, along a line square to the street, the pavement "
         f"holding the point ends within {PROBE_M:.0f} m on each side; the width is the distance between those ends. "
         f"Both are measured only at *mid-block* points, at least {END_M:.0f} m from either end of a centreline segment "
         "(segments end at intersections, where the square line runs down the cross street), and *curb both sides* is "
         "a share of mid-block length. A divided road is measured on the carriageway its centreline lies on; "
         "expressways have one centreline per direction.", "",
         "## The fcodes", "",
         "The layer publishes no meaning for `fcode` (no domain on the field; the metadata catalog page did not load). "
         "*Crossed* is the share of the code's polygons that a drawn centreline runs into; *in city* the share whose "
         "inside point is within the city limits.", "",
         "| fcode | polygons | hectares | median m² | largest ha | crossed | in city |", "|---|---|---|---|---|---|---|"]
    for f, r in codes.iterrows():
        L.append(f"| {f} | {r.polygons:,.0f} | {r.hectares:,.0f} | {r.median_m2:,.0f} | {r.largest_ha:,.1f} | "
                 f"{pct(r.crossed)} | {pct(r.in_city)} |")
    L += ["", f"City limits: {limits.area / 1e4:,.0f} ha.", "", "## Coverage by street class", "",
          "| class | km | on pavement | mid-block | curb both sides | width p25 / median / p75 (m) | width drawn now (m) |",
          "|---|---|---|---|---|---|---|"]
    for c, r in by_class.iterrows():
        label = f"{int(c)} {names.get(int(c), '')}" if c != "all" else "**all**"
        L.append(f"| {label} | {r.km:,.0f} | {pct(r.on_pavement)} | {pct(r.mid_block)} | {pct(r.curb_both_sides)} | "
                 f"{r.width_p25_m:.1f} / {r.width_median_m:.1f} / {r.width_p75_m:.1f} | "
                 f"{'' if np.isnan(r.drawn_width_m) else f'{r.drawn_width_m:.0f}'} |")
    L += ["", f"Centreline length outside the city limits: {pct(outside)}.", "",
          "## Where the points off the pavement fall", "", "Share of all sampled length.", "",
          "| inside | share |", "|---|---|"]
    L += [f"| {'fcode ' + k if k != 'no polygon' else 'no polygon'} | {pct(v)} |" for k, v in off_where.items()]
    L += ["", "## By planning district", "", "| district | km | on pavement | curb both sides |", "|---|---|---|---|"]
    L += [f"| {d} | {r.km:,.0f} | {pct(r.on_pavement)} | {pct(r.curb_both_sides)} |" for d, r in by_dist.iterrows()]
    (REPORTS / "curb_coverage.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    s["seg_id"] = streets.seg_id.values[s.street]
    s.to_parquet(RAW / config.CURB_SAMPLES_FILE)
    segment_widths(s, streets)
    check_image(curbs, streets, s)
    print("\n".join(L))


def twins(streets: gpd.GeoDataFrame) -> dict[int, tuple[float, float, float]]:
    """The one-way city streets (class 2 to 5) of a divided road: each segment whose middle has, square to it within
    config.STREET_TWIN_M["max_sep_m"], a segment of the same name running the same line (its other carriageway).
    Returns {seg_id: (x, y, sep)}: the twin's nearest point to the middle (CRS_M) and how far it is."""
    st = streets[(streets.oneway != "B") & streets["class"].between(2, 5)]
    G, names, ids = st.geometry.values, st.stname.values, st.seg_id.values
    tree = shapely.STRtree(G)
    out = {}
    for k, g in enumerate(G):
        if g.length < config.STREET_TWIN_M["min_len_m"]:
            continue
        m, a, b = (g.interpolate(f, normalized=True) for f in (0.5, 0.45, 0.55))
        u = np.array([b.x - a.x, b.y - a.y]); u /= np.linalg.norm(u) + 1e-9
        for j in tree.query(m, predicate="dwithin", distance=config.STREET_TWIN_M["max_sep_m"]):
            if j == k or names[j] != names[k]:
                continue
            t = G[j].project(m); q = G[j].interpolate(t)
            v = np.array([q.x - m.x, q.y - m.y]); d = float(np.linalg.norm(v))
            if d < 2.0 or abs(v @ u) > 0.3 * d:   # square to it, not the next segment along the street
                continue
            q1, q2 = G[j].interpolate(max(t - 5, 0)), G[j].interpolate(min(t + 5, G[j].length))
            uj = np.array([q2.x - q1.x, q2.y - q1.y]); uj /= np.linalg.norm(uj) + 1e-9
            if abs(uj @ u) >= 0.9:
                out[int(ids[k])] = (q.x, q.y, d)
                break
    return out


def own_widths(out: pd.DataFrame, streets: gpd.GeoDataFrame) -> pd.Series:
    """The width of a divided road's own carriageway, by seg_id, for the twins (`twins`) whose measured width (`out`,
    the median across the segment) exceeds the twins' separation: the probe ran from the outer curb across a paved or
    missing median to the far curb, so the carriageway is that width less the separation. # heuristic: both
    centrelines run down the middle of their carriageways."""
    tw = twins(streets)
    sep = pd.Series({k: v[2] for k, v in tw.items()}, dtype=float)
    w = out.width_m.reindex(sep.index)
    own = (w - sep)[w > sep]
    return own[own >= config.STREET_WIDTH_RANGE_M[0]]


def segment_widths(s: pd.DataFrame | None = None, streets: gpd.GeoDataFrame | None = None) -> None:
    """data/raw/street_widths.parquet: each centreline segment's measured curb-to-curb width (the median of its mid-block
    points with a curb on both sides) and how many points it rests on, keyed by `seg_id`. `pipeline/network.py` draws
    each street at this width (DESIGN.md 7). From the saved samples when run on its own (`... widths`)."""
    if s is None:
        s = pd.read_parquet(RAW / config.CURB_SAMPLES_FILE)
    if streets is None:
        streets = read_streets().to_crs(CRS_M)
        streets = streets[streets["class"].isin(config.STREET_CLASSES_RENDERED)].reset_index(drop=True)
    b = s[s.both & s.width.notna()]
    out = b.groupby("seg_id").width.agg(width_m="median", points="size")
    out["width_own_m"] = own_widths(out, streets).reindex(out.index)
    out.reset_index().to_parquet(RAW / "street_widths.parquet")
    print(f"street_widths.parquet: {len(out):,} segments, median of medians {out.width_m.median():.1f} m; "
          f"{out.width_own_m.notna().sum():,} divided-road carriageways measured on their own side")


if __name__ == "__main__":
    {"fetch": fetch, "report": report, "widths": segment_widths}[sys.argv[1]]()
