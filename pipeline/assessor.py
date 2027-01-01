"""Which building each of the assessor's records (OPA) is of: one rule for the year (pipeline/buildings.py) and the walls
(pipeline/materials.py).

A record is a point near the middle of its lot, so it can miss the house. In order:
1. a point inside a building: that building;
2. a point inside none: the building of the record's own address that no other record's point is in, up to
   config.OPA_ADDRESS_M away. The City's footprint table gives each outline its address. A garage shares its house's,
   so only outlines at least config.OPA_ADDRESS_MIN_SHARE of the largest such one count, and the nearest of them is taken;
3. else the nearest building within config.OPA_NEAR_M that no record's point is in, unless the two addresses are known and
   differ: then the record is a neighbour's.

`python -m pipeline.assessor [buildings_joined.parquet]` counts what the rule does over the city and looks for houses it misses
(reports/assessor_records.md); it exits 1 where a record would go to another address's building, or where a building of
house size is left without the record of its own address.
"""
from __future__ import annotations

import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

from . import config
from .paths import RAW, REPORTS, SCENE


def address_key(text: pd.Series) -> pd.Series:
    """"3805-07 THE OAK RD" and "3805 THE OAK RD # B" as "3805 THE OAK RD"; "" where there is no house number."""
    p = text.fillna("").astype(str).str.upper().str.extract(r"^\s*0*([1-9]\d*)[A-Z]?(?:-\d+)?(?:\s+1/2)?\s+([^#]+?)\s*(?:#.*|\bUNIT\b.*|\bAPT\b.*)?$")
    p = p.fillna("").astype(str)
    street = p[1].str.replace(r"\bSAINT\b", "ST", regex=True).str.split().str.join(" ")
    return (p[0] + " " + street).str.strip()


def record_addresses(parcels: pd.Series) -> pd.Series:
    """`address_key` of each parcel number, from the City's property table (config.OPA_RECORDS; its owner columns
    are never read); "" for all where the table is not on this machine."""
    if not config.OPA_RECORDS.exists():
        return pd.Series("", index=parcels.index)
    t = pd.read_csv(config.OPA_RECORDS, usecols=["parcel_number", "location"], dtype=str).drop_duplicates("parcel_number")
    return parcels.map(pd.Series(address_key(t.location).to_numpy(), index=t.parcel_number)).fillna("")


def building_addresses(bins: pd.Series) -> pd.Series:
    """`address_key` of each outline, by its `bin`, from the City's footprint table."""
    t = pd.read_parquet(RAW / config.FOOTPRINTS_FILE, columns=["bin", "address"])
    t = t.assign(bin=t["bin"].astype(str)).drop_duplicates("bin")
    return bins.astype(str).map(pd.Series(address_key(t.address).to_numpy(), index=t.bin)).fillna("")


def owners(pts: gpd.GeoSeries, b: gpd.GeoSeries, pts_adr: pd.Series | None = None, b_adr: pd.Series | None = None) -> pd.DataFrame:
    """One row per record that has a building: index as `pts`, `building` (index of `b`), and `by` (inside, address, near).
    `pts` and `b` are in feet, with unique indexes; the addresses (`address_key`) are aligned with them."""
    P, B = gpd.GeoDataFrame(geometry=pts.rename_axis(None)), gpd.GeoDataFrame(geometry=b.rename_axis(None))
    pa = pd.Series("", index=pts.index) if pts_adr is None else pts_adr
    ba = pd.Series("", index=b.index) if b_adr is None else b_adr
    inside = gpd.sjoin(P, B, predicate="within")["index_right"]
    out = [pd.DataFrame({"building": inside, "by": "inside"})]
    taken = set(inside)
    stray = P[~P.index.isin(inside.index)]
    free = B[~B.index.isin(taken)]

    c = pd.DataFrame({"p": stray.index, "a": pa.loc[stray.index].to_numpy()}).merge(
        pd.DataFrame({"f": free.index, "a": ba.loc[free.index].to_numpy(), "area": free.area.to_numpy()}), on="a")
    c = c[c.a != ""]
    c = c[c.area >= config.OPA_ADDRESS_MIN_SHARE * c.groupby("p").area.transform("max")]
    c["d"] = stray.geometry.loc[c.p].distance(gpd.GeoSeries(free.geometry.loc[c.f].to_numpy(), index=c.p, crs=b.crs), align=False).to_numpy()
    c = c[c.d <= config.OPA_ADDRESS_M / config.FT_TO_M].sort_values(["p", "d", "f"]).drop_duplicates("p").set_index("p")
    out.append(pd.DataFrame({"building": c.f, "by": "address"}))
    taken |= set(c.f)

    stray = stray[~stray.index.isin(c.index)]
    near = gpd.sjoin_nearest(stray, B, max_distance=config.OPA_NEAR_M / config.FT_TO_M)["index_right"]
    near = near[~near.isin(taken)]
    x, y = pa.loc[near.index].to_numpy(), ba.loc[near].to_numpy()
    out.append(pd.DataFrame({"building": near[(x == y) | (x == "") | (y == "")], "by": "near"}))
    return pd.concat([o for o in out if len(o)]) if any(len(o) for o in out) else out[0]


def stone_evidence(d: pd.DataFrame) -> pd.DataFrame:
    """For materials.record_finish: houses built before 1950 on block faces of six or more, by the assessor's code and
    whether the description says STONE, with the share that have another stone record (either field) on their face.
    `d` has `code`, `desc`, `year`, and `adr` (address_key), one row per record."""
    h = d[(d.year < 1950) & (d.adr != "") & d.code.isin(list("ABCDEFHIJ")) & (d.desc != "")].copy()
    h["says"], h["coded"] = h.desc.str.contains(r"\bSTONE\b"), h.code.isin(["E", "J"])
    no = pd.to_numeric(h.adr.str.split(n=1).str[0])
    h["face"] = h.adr.str.split(n=1).str[1] + "|" + (no // 100).astype(str) + "|" + (no % 2).astype(str)
    h["stone"] = h.says | h.coded
    g = h.groupby("face").stone
    h["other"] = (g.transform("sum") - h.stone) > 0
    h = h[g.transform("size") >= 6]
    h["code"] = np.where(h.coded, "E or J, stone", np.where(h.code == "A", "A, common brick", "another"))
    return h.groupby(["code", "says"]).other.agg(["size", "mean"]).reset_index()


def report(joined: Path = SCENE / "buildings_joined.parquet") -> int:
    from . import materials
    b = gpd.read_parquet(joined, columns=["fid", "bin", "kind", "area_sqft", "geometry"]).set_index("fid")
    opa = materials.opa_exterior()
    pts = gpd.GeoSeries(gpd.points_from_xy(opa.lng, opa.lat), index=opa.index, crs="EPSG:4326").to_crs(b.crs)
    pa, ba = record_addresses(opa.parcel_number), building_addresses(b["bin"])
    own = owners(pts, b.geometry, pa, ba)
    own["same"] = [("not known" if not x or not y else "same" if x == y else "differs")
                   for x, y in zip(pa.loc[own.index], ba.loc[own.building])]
    t = own.groupby(["by", "same"]).size().unstack(fill_value=0).reindex(columns=["same", "differs", "not known"], fill_value=0)
    # the fault, looked for: an outline of house size with a record of its own address in reach and none joined
    left = b[~b.index.isin(own.building) & (ba != "")].assign(a=ba)
    left = left[left.area_sqft >= 400]                      # heuristic: the size of a small rowhouse's floor
    size = b.assign(a=ba).groupby("a").area_sqft.max()
    left = left[left.area_sqft >= config.OPA_ADDRESS_MIN_SHARE * left.a.map(size)]
    idle = pd.DataFrame({"a": pa[~pa.index.isin(own.index) & (pa != "")]}).reset_index(names="p").drop_duplicates("a")
    m = left.reset_index().merge(idle, on="a")
    m["d"] = gpd.GeoSeries(m.geometry, crs=b.crs).distance(gpd.GeoSeries(pts.loc[m.p].to_numpy(), crs=b.crs), align=False) * config.FT_TO_M
    missed = m[m.d <= config.OPA_ADDRESS_M]
    wrong = int(t.loc[t.index != "inside", "differs"].sum())

    raw = pd.read_csv(RAW / "opa_properties.csv", usecols=["parcel_number", "year_built"], dtype=str).drop_duplicates("parcel_number")
    ev = stone_evidence(pd.DataFrame({
        "code": opa.general_construction.str.strip().str.upper(), "adr": pa,
        "desc": materials.record_descriptions(opa.parcel_number).str.upper(),
        "year": pd.to_numeric(opa.parcel_number.map(raw.set_index("parcel_number").year_built), errors="coerce")}))
    out = ["# The assessor's records and their buildings", "",
           "Written by `python -m pipeline.assessor` (pipeline/assessor.py has the rule).", "",
           "| How the record was joined | Same address as the City gives the building | Another address | One not known |",
           "|---|---:|---:|---:|"]
    name = {"inside": "its point is inside the building", "address": "by its address, its point being outside",
            "near": f"the nearest building within {config.OPA_NEAR_M:g} m"}
    out += [f"| {name[k]} | {r['same']:,} | {r['differs']:,} | {r['not known']:,} |" for k, r in t.iterrows()]
    out += ["", f"{own.building.nunique():,} buildings have a record; {own[own.by != 'inside'].building.nunique():,} of them have only "
            "one whose point is outside. A record inside a building of another address stays with it: the lot holds "
            "several addresses, or the City's two tables differ.", "",
            f"Records given to a building of another address by the address or the distance: {wrong}. Outlines of house size left "
            f"without a record of their own address that no building took: {len(missed)}.", "",
            "## Records coded as brick whose description says stone", "",
            "Houses built before 1950, on block faces with six or more of them.", "",
            "| Assessor's code | Description says stone | Houses | Another stone record on the block face |", "|---|---|---:|---:|"]
    out += [f"| {r.code} | {'yes' if r.says else 'no'} | {r['size']:,} | {r['mean']:.0%} |" for _, r in ev.iterrows()]
    (REPORTS / "assessor_records.md").write_text("\n".join(out) + "\n", encoding="utf-8")
    print("\n".join(out))
    if len(missed):
        print(missed[["fid", "a", "d", "area_sqft"]].head(20).to_string())
    return 1 if wrong or len(missed) else 0


if __name__ == "__main__":
    raise SystemExit(report(*map(Path, sys.argv[1:2])))
