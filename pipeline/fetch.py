"""Download raw data into data/raw and record provenance in MANIFEST.json.

Every download is idempotent: an existing file with a recorded SHA-256 is skipped unless --force.
Partial downloads are written to a .part file and renamed only on success.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import requests

from . import config
from .paths import RAW

MANIFEST = RAW / "MANIFEST.json"
UA = {"User-Agent": "open-philly-pipeline/1.0"}


def _load_manifest() -> dict:
    if MANIFEST.exists():
        return json.loads(MANIFEST.read_text())
    return {}


def _save_manifest(m: dict) -> None:
    MANIFEST.write_text(json.dumps(m, indent=2, sort_keys=True))


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _record(m: dict, key: str, path: Path, url: str, note: str = "") -> None:
    m[key] = {
        "file": str(path.relative_to(RAW)).replace("\\", "/"),
        "url": url,
        "fetched_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "bytes": path.stat().st_size,
        "sha256": _sha256(path),
        "note": note,
    }
    _save_manifest(m)


def _record_set(m: dict, key: str, folder: Path, pattern: str, url: str, note: str = "") -> None:
    """Record a folder of many files (tiles, sheets) as one entry: count, bytes, and a SHA-256 over the sorted names and
    sizes. The manifest is re-read just before writing, so a long download does not overwrite entries made meanwhile."""
    files = sorted(folder.glob(pattern))
    h = hashlib.sha256()
    for f in files:
        h.update(f"{f.name}:{f.stat().st_size};".encode())
    fresh = _load_manifest()
    fresh[key] = {
        "file": str(folder.relative_to(RAW)).replace("\\", "/") + "/" + pattern,
        "url": url,
        "fetched_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "count": len(files),
        "bytes": sum(f.stat().st_size for f in files),
        "sha256": h.hexdigest(),
        "note": note,
    }
    m.clear(); m.update(fresh)
    _save_manifest(m)


def _stream_download(url: str, dest: Path, timeout: int = 600) -> None:
    part = dest.with_suffix(dest.suffix + ".part")
    with requests.get(url, headers=UA, stream=True, timeout=timeout) as r:
        r.raise_for_status()
        total = int(r.headers.get("content-length") or 0)
        done = 0
        t0 = time.time()
        with part.open("wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
                done += len(chunk)
                if total and time.time() - t0 > 5:
                    print(f"  {dest.name}: {done/1e6:.0f}/{total/1e6:.0f} MB", flush=True)
                    t0 = time.time()
    part.replace(dest)


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------

def fetch_footprints_city(m: dict, force: bool) -> None:
    """L&I building footprints from the City's own FeatureServer, paged by objectid (offset paging over half a million
    rows is not stable), into a dated folder (config.FOOTPRINTS_CITY_DIR) as GeoParquet in EPSG:4326, the mirror's
    columns."""
    import geopandas as gpd
    folder = RAW / config.FOOTPRINTS_CITY_DIR
    dest = folder / "li_building_footprints.parquet"
    if dest.exists() and not force and "footprints_city" in m:
        print("footprints_city: cached"); return
    folder.mkdir(parents=True, exist_ok=True)
    base = f"{config.ARCGIS_HUB}/{config.FOOTPRINTS_LAYER}/FeatureServer/0/query"
    total = requests.get(base, params={"where": "1=1", "returnCountOnly": "true", "f": "json"}, headers=UA, timeout=120).json()["count"]
    print(f"footprints_city: {total} features, paging by objectid")
    frames, last = [], -1
    while True:
        params = {"where": f"objectid > {last}", "orderByFields": "objectid", "outFields": "*", "outSR": "4326",
                  "f": "geojson", "resultRecordCount": 2000}
        for attempt in range(5):
            try:
                r = requests.get(base, params=params, headers=UA, timeout=300)
                r.raise_for_status()
                fc = r.json()
                if "features" not in fc:
                    raise RuntimeError(str(fc)[:200])
                break
            except Exception as e:  # noqa: BLE001
                print(f"  retry {attempt+1}: {e}")
                time.sleep(5 * (attempt + 1))
        else:
            raise RuntimeError(f"footprints_city download failed after objectid {last}")
        if not fc["features"]:
            break
        g = gpd.GeoDataFrame.from_features(fc["features"], crs="EPSG:4326")
        frames.append(g)
        last = int(g["objectid"].max())
        n = sum(len(f) for f in frames)
        if len(frames) % 20 == 0:
            print(f"  {n}/{total}", flush=True)
    import pandas as pd
    g = gpd.GeoDataFrame(pd.concat(frames, ignore_index=True), crs="EPSG:4326")
    if len(g) != total or g["objectid"].duplicated().any():
        raise RuntimeError(f"footprints_city: got {len(g)} rows ({g['objectid'].duplicated().sum()} duplicate ids), expected {total}")
    g.to_parquet(dest, write_covering_bbox=True)
    m = _load_manifest()   # re-read: other sessions may have written it during the download
    _record(m, "footprints_city", dest, base,
            f"City of Philadelphia L&I {config.FOOTPRINTS_LAYER} (OpenDataPhilly), live FeatureServer, {total} features, EPSG:4326.")


def fetch_opa(m: dict, force: bool) -> None:
    """Page the Carto SQL API as CSV. ~584k rows."""
    dest = RAW / "opa_properties.csv"
    if dest.exists() and not force and "opa" in m:
        print("opa: cached"); return
    cols = ", ".join(config.OPA_COLUMNS)
    count_q = f"SELECT count(*) AS n FROM {config.OPA_TABLE}"
    for attempt in range(5):
        j = requests.get(config.CARTO_SQL, params={"q": count_q}, headers=UA, timeout=120).json()
        if "rows" in j:
            n = j["rows"][0]["n"]
            break
        print(f"  carto count retry {attempt+1}: {str(j)[:200]}")
        time.sleep(5 * (attempt + 1))
    else:
        raise RuntimeError("Carto count query kept failing")
    print(f"opa: {n} rows, paging by {config.OPA_PAGE}")
    part = dest.with_suffix(".csv.part")
    with part.open("wb") as f:
        offset = 0
        first = True
        while offset < n:
            q = (f"SELECT {cols}, ST_X(the_geom) AS lng, ST_Y(the_geom) AS lat "
                 f"FROM {config.OPA_TABLE} ORDER BY cartodb_id LIMIT {config.OPA_PAGE} OFFSET {offset}")
            for attempt in range(4):
                try:
                    r = requests.get(config.CARTO_SQL, params={"q": q, "format": "csv"}, headers=UA, timeout=600)
                    r.raise_for_status()
                    break
                except Exception as e:  # noqa: BLE001
                    print(f"  retry {attempt+1}: {e}")
                    time.sleep(5 * (attempt + 1))
            else:
                raise RuntimeError("OPA download failed")
            body = r.content
            if not first:
                body = body.split(b"\n", 1)[1]  # drop header
            f.write(body)
            if not body.endswith(b"\n"):
                f.write(b"\n")
            first = False
            offset += config.OPA_PAGE
            print(f"  opa: {min(offset, n)}/{n}", flush=True)
    part.replace(dest)
    _record(m, "opa", dest, f"{config.CARTO_SQL}?q=SELECT ... FROM {config.OPA_TABLE}",
            "OPA Property Assessments (opa_properties_public) via Carto SQL API, selected columns, point coords in EPSG:4326.")


def fetch_arcgis_layer(m: dict, key: str, force: bool) -> None:
    name, layer = config.ARCGIS_LAYERS[key]
    dest = RAW / f"{key}.geojson"
    if dest.exists() and not force and key in m:
        print(f"{key}: cached"); return
    base = f"{config.ARCGIS_HUB}/{name}/FeatureServer/{layer}/query"
    meta = requests.get(f"{config.ARCGIS_HUB}/{name}/FeatureServer/{layer}", params={"f": "json"}, headers=UA, timeout=120).json()
    page = int(meta.get("maxRecordCount") or 1000)
    total = requests.get(base, params={"where": "1=1", "returnCountOnly": "true", "f": "json"}, headers=UA, timeout=120).json()["count"]
    print(f"{key}: {total} features from {name}/{layer}, paging by {page}")
    features = []
    offset = 0
    while offset < total:
        params = {"where": "1=1", "outFields": "*", "outSR": "4326", "f": "geojson",
                  "resultOffset": offset, "resultRecordCount": page}
        for attempt in range(4):
            try:
                r = requests.get(base, params=params, headers=UA, timeout=300)
                r.raise_for_status()
                fc = r.json()
                break
            except Exception as e:  # noqa: BLE001
                print(f"  retry {attempt+1}: {e}")
                time.sleep(5 * (attempt + 1))
        else:
            raise RuntimeError(f"{key} download failed at offset {offset}")
        features.extend(fc.get("features", []))
        offset += page
        if total > 5000:
            print(f"  {key}: {min(offset, total)}/{total}", flush=True)
    dest.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    _record(m, key, dest, base, f"City of Philadelphia ArcGIS Hub layer {name}/{layer}, EPSG:4326.")


def fetch_tiger_water(m: dict, force: bool, counties: list[str] | None = None) -> None:
    for fips in (counties or config.TIGER_COUNTIES):
        key = f"tiger_areawater_{fips}"
        dest = RAW / f"{key}.zip"
        if dest.exists() and not force and key in m:
            continue
        url = config.TIGER_AREAWATER.format(fips=fips)
        print(f"{key}: downloading")
        _stream_download(url, dest)
        _record(m, key, dest, url, "Census TIGER/Line 2024 area hydrography, public domain.")


def _saved(m: dict, key: str, dest: Path, force: bool) -> bool:
    if dest.exists() and not force:
        print(f"{key}: cached")
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    return False


def fetch_opa_records(m: dict, force: bool) -> None:
    """The property table's addresses, use, finish, and garages (config.OPA_RECORD_COLUMNS), paged from the Carto SQL API."""
    dest = config.OPA_RECORDS
    if _saved(m, "opa_records", dest, force):
        return
    part, last, n = dest.with_suffix(".csv.part"), 0, 0
    with part.open("wb") as f:
        while True:
            q = (f"SELECT cartodb_id, {', '.join(config.OPA_RECORD_COLUMNS)} FROM {config.OPA_TABLE} "
                 f"WHERE cartodb_id > {last} ORDER BY cartodb_id LIMIT {config.OPA_PAGE}")
            for attempt in range(4):
                try:
                    r = requests.get(config.CARTO_SQL, params={"q": q, "format": "csv"}, headers=UA, timeout=600)
                    r.raise_for_status()
                    break
                except requests.RequestException as e:
                    print(f"  retry {attempt + 1}: {e}")
                    time.sleep(5 * (attempt + 1))
            else:
                raise RuntimeError("opa_records: download failed")
            rows = list(csv.reader(io.StringIO(r.text)))
            if len(rows) < 2:
                break
            f.write(r.content if not n else r.content.split(b"\n", 1)[1])
            n += len(rows) - 1
            last = int(rows[-1][rows[0].index("cartodb_id")])
            print(f"  opa_records: {n}", flush=True)
    part.replace(dest)
    _record(m, "opa_records", dest, config.CARTO_SQL, "OPA property records: addresses, use, finish, and garages. No owners, values, or sales.")


def fetch_tree_inventory(m: dict, force: bool) -> None:
    """Parks & Recreation's street and park tree inventory of 2022."""
    if _saved(m, "tree_inventory", config.TREE_INVENTORY, force):
        return
    fetch_arcgis_layer(m, "tree_inventory", True)


def fetch_osm_extracts(m: dict, force: bool) -> None:
    """Geofabrik's OpenStreetMap extracts of Pennsylvania and New Jersey (about 500 MB), which every osm_ source reads."""
    for path in config.OSM_RAIL_EXTRACTS:
        key = "osm_" + path.name.split("-latest")[0].replace("-", "_")
        if not _saved(m, key, path, force):
            url = config.OSM_EXTRACT_URL.format(name=path.name)
            _stream_download(url, path)
            _record(m, key, path, url, "OpenStreetMap contributors, ODbL, by way of Geofabrik.")


def fetch_zip_codes(m: dict, force: bool) -> None:
    dest = config.ZCTA_GAZETTEER
    if _saved(m, "zip_codes", dest, force):
        return
    packed = dest.with_suffix(".zip")
    _stream_download(config.ZCTA_GAZETTEER_URL, packed)
    with zipfile.ZipFile(packed) as z:
        dest.write_bytes(z.read(dest.name))
    packed.unlink()
    _record(m, "zip_codes", dest, config.ZCTA_GAZETTEER_URL, "Census Bureau 2023 Gazetteer, ZIP Code Tabulation Areas; public domain.")


def fetch_gtfs(m: dict, force: bool) -> None:
    if _saved(m, "gtfs", config.GTFS_FILE, force):
        return
    _stream_download(config.GTFS_URL, config.GTFS_FILE)
    _record(m, "gtfs", config.GTFS_FILE, config.GTFS_URL, "SEPTA's published schedules, for the places of its stops.")


def fetch_curbs(m: dict, force: bool) -> None:
    if _saved(m, "curbs", RAW / "curbs_all.geojson", force):
        return
    fetch_arcgis_layer(m, "curbs_all", True)


def fetch_build_inputs(m: dict, force: bool) -> None:
    """What was measured once, by hours of work on surveys and photos too big to ask everyone to download
    (pipeline/build_inputs.json; docs/build.md lists the files and how each was made)."""
    from . import build_inputs
    build_inputs.fetch(_stream_download, _sha256, force)


SOURCES = {
    "build_inputs": fetch_build_inputs,
    "osm_extracts": fetch_osm_extracts,
    "opa_records": fetch_opa_records,
    "tree_inventory": fetch_tree_inventory,
    "zip_codes": fetch_zip_codes,
    "gtfs": fetch_gtfs,
    "curbs": fetch_curbs,
    "footprints_city": fetch_footprints_city,
    "opa": fetch_opa,
    "streets": lambda m, f: fetch_arcgis_layer(m, "streets", f),
    "hydro": lambda m, f: fetch_arcgis_layer(m, "hydro", f),
    "parks": lambda m, f: fetch_arcgis_layer(m, "parks", f),
    "city_limits": lambda m, f: fetch_arcgis_layer(m, "city_limits", f),
    "tiger_water": fetch_tiger_water,
    "topo": lambda m, f: _fetch_topo(m, f),
    "noaa": lambda m, f: _fetch_noaa(m, f),
    "ctbuh": lambda m, f: _fetch_ctbuh(m, f),
    "historic_streams": lambda m, f: fetch_arcgis_layer(m, "historic_streams", f),
    "dem": lambda m, f: fetch_dem(m, f),
    "terrain": lambda m, f: _fetch_terrain(m, f),
    "osm_structures": lambda m, f: fetch_osm_structures(m, f),
    "osm_street_bridges": lambda m, f: fetch_osm_street_bridges(m, f),
    "osm_street_tunnels": lambda m, f: fetch_osm_street_tunnels(m, f),
    "osm_rail_yards": lambda m, f: fetch_osm_rail_yards(m, f),
    "osm_pitches": lambda m, f: fetch_osm_pitches(m, f),
    "osm_park_features": lambda m, f: fetch_osm_park_features(m, f),
    "planning_districts": lambda m, f: fetch_arcgis_layer(m, "planning_districts", f),
    "bike_network": lambda m, f: fetch_arcgis_layer(m, "bike_network", f),
    "intersection_controls": lambda m, f: fetch_arcgis_layer(m, "intersection_controls", f),
    "osm_markings": lambda m, f: fetch_osm_markings(m, f),
    "osm_turn_lanes": lambda m, f: fetch_osm_turn_lanes(m, f),
    "osm_features": lambda m, f: fetch_osm_features(m, f),
    "indego": lambda m, f: fetch_indego(m, f),
    "ohm": lambda m, f: fetch_ohm(m, f),
    "tiger_inset": lambda m, f: fetch_tiger_water(m, f, config.TIGER_INSET_COUNTIES),   # the locator map's river below the scene (pipeline/wayfinding.py)
    "ortho": lambda m, f: _fetch_ortho(m, f, config.ORTHO_YEARS[-1:]),
    "ortho_older": lambda m, f: _fetch_ortho(m, f, config.ORTHO_YEARS[:-1]),   # only `pipeline ortho` reads these
    "vintages": lambda m, f: _fetch_vintages(m, f),
}


def fetch_ohm(m: dict, force: bool) -> None:
    """OpenHistoricalMap's rail and expressway lines with their dates, into data/raw/ohm_transport.parquet (CC0)."""
    from .network import OHM_FILE, fetch_ohm_transport
    if OHM_FILE.exists() and not force and "ohm" in m:
        print("ohm: cached"); return
    fetch_ohm_transport().to_parquet(OHM_FILE)
    _record(m, "ohm", OHM_FILE, config.OHM_TILE, "OpenHistoricalMap transport_lines over SCENE_BBOX, zoom 13; CC0.")


def fetch_indego(m: dict, force: bool) -> None:
    """Indego's stations (config.INDEGO_FILES) into data/raw/indego/, one manifest entry per file."""
    folder = RAW / "indego"
    folder.mkdir(parents=True, exist_ok=True)
    for name, url in config.INDEGO_FILES.items():
        key, dest = "indego_" + name.replace(".", "_"), folder / name
        if dest.exists() and not force and key in m:
            print(f"{key}: cached"); continue
        r = requests.get(url, headers=UA, timeout=120)
        r.raise_for_status()
        dest.write_bytes(r.content)
        print(f"{key}: {len(r.content):,} bytes")
        _record(m, key, dest, url, "Indego bike share (City of Philadelphia), station data.")


def fetch_dem(m: dict, force: bool) -> None:
    """USGS 3DEP elevation over the scene as one float32 GeoTIFF (EPSG:4326) from the 3DEP image service."""
    import math
    dest = RAW / "dem_3dep.tif"
    if dest.exists() and not force and "dem" in m:
        print("dem: cached"); return
    x0, y0, x1, y1 = config.SCENE_BBOX
    lat = (y0 + y1) / 2
    w = int((x1 - x0) * 111320 * math.cos(math.radians(lat)) / config.DEM_RES_M)
    h = int((y1 - y0) * 110540 / config.DEM_RES_M)
    params = {"bbox": f"{x0},{y0},{x1},{y1}", "bboxSR": 4326, "imageSR": 4326, "size": f"{w},{h}", "format": "tiff",
              "pixelType": "F32", "interpolation": "RSP_BilinearInterpolation", "f": "image"}
    r = requests.get(config.DEM_SERVICE, params=params, headers=UA, timeout=600)
    r.raise_for_status()
    if not r.content[:4] in (b"II*\x00", b"MM\x00*"):
        raise RuntimeError(f"dem: expected a GeoTIFF, got {r.headers.get('content-type')}: {r.content[:200]!r}")
    dest.write_bytes(r.content)
    _record(m, "dem", dest, config.DEM_SERVICE,
            f"USGS 3D Elevation Program (3DEP), {w}x{h} px over SCENE_BBOX (about {config.DEM_RES_M:.0f} m), float32 metres; public domain.")


def _fetch_terrain(m: dict, force: bool) -> None:
    """USGS 3DEP bare earth, 5 m, in tiles (pipeline/terrain.py); tiles already cached are kept (force has no effect:
    delete data/raw/terrain_3dep/m*.tif to refetch)."""
    from . import terrain
    got = terrain.fetch_tiles()
    print(f"terrain: {got} tiles downloaded")
    if got or "terrain" not in m:
        _record_set(m, "terrain", terrain.OUT, "m*_*.tif", config.DEM_SERVICE,
                    f"USGS 3D Elevation Program (3DEP) bare earth, {config.TERRAIN_CELL_M:g} m, EPSG:3857 tiles over SCENE_BBOX; public domain.")


def _overpass_ways(key: str, sel: list[str]) -> dict:
    """One Overpass query of the given way selectors, with tags and geometry; retried, as Overpass is often busy."""
    q = f"[out:json][timeout:600];({''.join(sel)});out tags geom;"
    urls = (config.OVERPASS_URL, *config.OVERPASS_FALLBACK_URLS)
    for attempt in range(8):
        url = urls[attempt % len(urls)]
        try:
            r = requests.post(url, data={"data": q}, headers=UA, timeout=900)
            r.raise_for_status()
            return r.json()   # an error page (HTML) is not JSON: retried
        except (requests.RequestException, ValueError) as ex:
            print(f"{key}: retry ({url}: {str(ex)[:120]})")
            time.sleep(30 * (attempt // len(urls) + 1))
    raise RuntimeError(f"{key}: Overpass did not answer")


def fetch_osm_structures(m: dict, force: bool) -> None:
    """OpenStreetMap ways of expressways, ramps, and rail that carry a bridge, tunnel, or layer tag, over SCENE_BBOX,
    from Overpass (config.OVERPASS_URL), with their geometry: data/raw/osm_structures.json. ODbL."""
    dest = RAW / "osm_structures.json"
    if dest.exists() and not force and "osm_structures" in m:
        print("osm_structures: cached"); return
    w, s_, e, n = config.SCENE_BBOX
    bb = f"{s_},{w},{n},{e}"
    hw = "|".join(config.OSM_STRUCTURE_HIGHWAYS)
    rw = "|".join(config.OSM_STRUCTURE_RAILWAYS)
    sel = []
    for key, vals in (("highway", hw), ("railway", rw)):
        for tag in ("bridge", "tunnel", "layer", "covered"):
            sel.append(f'way["{key}"~"^({vals})$"]["{tag}"]({bb});')
    js = _overpass_ways("osm_structures", sel)
    dest.write_text(json.dumps(js))
    print(f"osm_structures: {len(js.get('elements', [])):,} ways")
    _record(m, "osm_structures", dest, config.OVERPASS_URL,
            "OpenStreetMap (c) OpenStreetMap contributors, ODbL: expressway, ramp, and rail ways with bridge, tunnel, "
            "layer, or covered tags, with geometry.")


def fetch_osm_rail_yards(m: dict, force: bool) -> None:
    """Today's yard, siding, crossover, and spur tracks as OpenStreetMap maps them (OpenHistoricalMap keeps only the
    main lines), with the railway land (`landuse=railway`) and the named yards (`railway=yard`), over SCENE_BBOX, read
    from the Geofabrik state extracts in config.OSM_RAIL_EXTRACTS (Overpass did not answer on 2026-12-09; the
    extracts were downloaded by another of the user's projects, so their dates are recorded here):
    data/raw/osm_rail_yards.parquet (tracks) and data/raw/osm_rail_areas.parquet (areas and yard points). ODbL.
    pipeline/yards.py dates them."""
    import geopandas as gpd
    import pandas as pd
    import pyogrio
    dest, dest_a = RAW / "osm_rail_yards.parquet", RAW / "osm_rail_areas.parquet"
    if dest.exists() and dest_a.exists() and not force and "osm_rail_yards" in m:
        print("osm_rail_yards: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    bb = config.SCENE_BBOX
    svc = "|".join(config.YARD_OSM_SERVICES)
    tracks, areas, notes = [], [], []
    for path in config.OSM_RAIL_EXTRACTS:
        path = Path(path)
        if not path.exists():
            raise SystemExit(f"osm_rail_yards: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
        mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()
        notes.append(f"{path.name} ({mtime})")
        ln = pyogrio.read_dataframe(path, layer="lines", where="railway IN ('rail', 'disused')", bbox=bb)
        tags = ln["other_tags"].fillna("")
        ln["service"] = tags.str.extract(r'"service"=>"([^"]*)"')[0]
        for k in ("usage", "operator", "electrified", "bridge", "tunnel", "layer"):
            ln[k] = tags.str.extract(rf'"{k}"=>"([^"]*)"')[0]
        ln = ln[ln["service"].fillna("").str.fullmatch(svc)]
        ln["extract"] = path.name
        tracks.append(ln[["osm_id", "name", "railway", "service", "usage", "operator", "electrified", "bridge",
                          "tunnel", "layer", "extract", "geometry"]])
        pa = pyogrio.read_dataframe(path, layer="multipolygons",
                                    where="landuse = 'railway' OR other_tags LIKE '%\"railway\"=>\"yard\"%'", bbox=bb)
        pa["osm_id"] = pa["osm_id"].fillna("r0").astype(str)
        pa["osm_way_id"] = pa["osm_way_id"].fillna("").astype(str)
        pa["ref"] = [f"way/{w}" if w else f"relation/{r}" for w, r in zip(pa["osm_way_id"], pa["osm_id"])]
        pt = pyogrio.read_dataframe(path, layer="points", where="other_tags LIKE '%\"railway\"=>\"yard\"%'", bbox=bb)
        pt["ref"] = "node/" + pt["osm_id"].astype(str)
        for g in (pa, pt):
            g["operator"] = g["other_tags"].fillna("").str.extract(r'"operator"=>"([^"]*)"')[0]
            g["extract"] = path.name
            areas.append(g[["ref", "name", "operator", "extract", "geometry"]])
    t = gpd.GeoDataFrame(pd.concat(tracks, ignore_index=True), crs="EPSG:4326").drop_duplicates("osm_id")
    a = gpd.GeoDataFrame(pd.concat(areas, ignore_index=True), crs="EPSG:4326").drop_duplicates("ref")
    t.to_parquet(dest); a.to_parquet(dest_a)
    print(f"osm_rail_yards: {len(t):,} tracks, {len(a)} areas and yard points")
    note = ("OpenStreetMap (c) OpenStreetMap contributors, ODbL, from Geofabrik extracts " + ", ".join(notes) +
            f": rail and disused ways with service in {config.YARD_OSM_SERVICES}; landuse=railway and railway=yard.")
    _record(m, "osm_rail_yards", dest, "https://download.geofabrik.de/north-america/us/", note)
    _record(m, "osm_rail_areas", dest_a, "https://download.geofabrik.de/north-america/us/", note)


def fetch_osm_pitches(m: dict, force: bool) -> None:
    """Ball fields, courts, and running tracks as OpenStreetMap maps them (`leisure` pitch or track, with `sport` and
    `surface`), over SCENE_BBOX, read from the Pennsylvania Geofabrik extract of config.OSM_RAIL_EXTRACTS : data/raw/osm_pitches.parquet. ODbL. pipeline/park_map.py draws them inside parks."""
    import geopandas as gpd
    import pyogrio
    dest = RAW / "osm_pitches.parquet"
    if dest.exists() and not force and "osm_pitches" in m:
        print("osm_pitches: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        raise SystemExit(f"osm_pitches: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()
    g = pyogrio.read_dataframe(path, layer="multipolygons", where="leisure IN ('pitch', 'track')", bbox=config.SCENE_BBOX)
    tags = g["other_tags"].fillna("")
    for k in ("surface", "access"):   # sport is a column of its own in GDAL's OSM schema
        g[k] = tags.str.extract(rf'"{k}"=>"([^"]*)"')[0]
    g["osm_way_id"] = g["osm_way_id"].fillna("").astype(str)
    g["ref"] = [f"way/{w}" if w else f"relation/{r}" for w, r in zip(g["osm_way_id"], g["osm_id"].fillna("").astype(str))]
    g = gpd.GeoDataFrame(g[["ref", "name", "leisure", "sport", "surface", "access", "geometry"]], crs="EPSG:4326")
    g.to_parquet(dest)
    print(f"osm_pitches: {len(g):,} pitches and tracks")
    _record(m, "osm_pitches", dest, "https://download.geofabrik.de/north-america/us/",
            f"OpenStreetMap (c) OpenStreetMap contributors, ODbL, from the Geofabrik extract {path.name} ({mtime}): "
            "areas tagged leisure=pitch or leisure=track, with sport and surface.")


def fetch_osm_turn_lanes(m: dict, force: bool) -> None:
    """The middle turning lanes and turning lanes at junctions of the motor roads of osm_markings_ways.parquet
    (pipeline/lane_plan.py), by way: `lanes:both_ways`, `turn:lanes:forward`, `:backward`, and `:both_ways`, into
    data/raw/osm_turn_lanes.parquet, from the same Geofabrik extract (on disk; no download; under a minute). ODbL."""
    import pyogrio
    from .lane_plan import TURN_TAGS
    dest = RAW / "osm_turn_lanes.parquet"
    if dest.exists() and not force and "osm_turn_lanes" in m:
        print("osm_turn_lanes: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        raise SystemExit(f"osm_turn_lanes: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()
    hw = ", ".join(f"'{h}'" for h in config.MARKINGS_OSM_HIGHWAYS)
    w = pyogrio.read_dataframe(path, layer="lines", where=f"highway IN ({hw})", bbox=config.SCENE_BBOX, read_geometry=False)
    cols = [k.replace(":", "_") for k in TURN_TAGS]
    for k, c in zip(TURN_TAGS, cols):
        w[c] = w["other_tags"].fillna("").str.extract(rf'"{k}"=>"([^"]*)"')[0]
    w = w.loc[w[cols].notna().any(axis=1), ["osm_id", *cols]].reset_index(drop=True)
    w.to_parquet(dest)
    print(f"osm_turn_lanes: {len(w):,} road ways")
    _record(m, "osm_turn_lanes", dest, "https://download.geofabrik.de/north-america/us/",
            f"OpenStreetMap (c) OpenStreetMap contributors, ODbL, from the Geofabrik extract {path.name} ({mtime}): "
            + ", ".join(TURN_TAGS) + " of motor roads.")


def fetch_osm_markings(m: dict, force: bool) -> None:
    """What OpenStreetMap records about painted markings (docs/road_markings.md), over SCENE_BBOX, read from the
    Pennsylvania Geofabrik extract of config.OSM_RAIL_EXTRACTS. Two files, ODbL:
    data/raw/osm_markings_ways.parquet, the motor roads (`highway` of config.MARKINGS_OSM_HIGHWAYS) with their `lanes`,
    `lanes:forward`, `lanes:backward`, `lane_markings`, `oneway`, `turn:lanes`, and `bus:lanes` (also `:forward`, `:backward`); and data/raw/osm_crossings.parquet,
    every crossing node (`highway=crossing`) and crossing way (`footway=crossing`) with `crossing` and
    `crossing:markings`."""
    import geopandas as gpd
    import pandas as pd
    import pyogrio
    dest_w, dest_c = RAW / "osm_markings_ways.parquet", RAW / "osm_crossings.parquet"
    if dest_w.exists() and dest_c.exists() and not force and "osm_markings" in m:
        print("osm_markings: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        raise SystemExit(f"osm_markings: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()

    def tag(g, k):
        return g["other_tags"].fillna("").str.extract(rf'"{k}"=>"([^"]*)"')[0]

    hw = ", ".join(f"'{h}'" for h in config.MARKINGS_OSM_HIGHWAYS)
    w = pyogrio.read_dataframe(path, layer="lines", where=f"highway IN ({hw})", bbox=config.SCENE_BBOX)
    keys = ("lanes", "lanes:forward", "lanes:backward", "lane_markings", "oneway", "turn:lanes", "bus:lanes",
            "bus:lanes:forward", "bus:lanes:backward")
    for k in keys:
        w[k.replace(":", "_")] = tag(w, k)
    w = gpd.GeoDataFrame(w[["osm_id", "highway", "name", *(k.replace(":", "_") for k in keys), "geometry"]],
                         crs="EPSG:4326")
    w.to_parquet(dest_w)
    p = pyogrio.read_dataframe(path, layer="points", where="highway = 'crossing'", bbox=config.SCENE_BBOX)
    ln = pyogrio.read_dataframe(path, layer="lines", where="highway = 'footway'", bbox=config.SCENE_BBOX)
    ln = ln[tag(ln, "footway") == "crossing"]
    parts = []
    for g, kind in ((p, "node"), (ln, "way")):
        g = g.copy()
        g["crossing"], g["markings"] = tag(g, "crossing"), tag(g, "crossing:markings")
        g["kind"] = kind
        parts.append(g[["osm_id", "kind", "crossing", "markings", "geometry"]])
    c = gpd.GeoDataFrame(pd.concat(parts, ignore_index=True), crs="EPSG:4326")
    c.to_parquet(dest_c)
    print(f"osm_markings: {len(w):,} road ways, {len(p):,} crossing nodes, {len(ln):,} crossing ways")
    note = (f"OpenStreetMap (c) OpenStreetMap contributors, ODbL, from the Geofabrik extract {path.name} ({mtime})")
    _record(m, "osm_markings", dest_w, "https://download.geofabrik.de/north-america/us/",
            note + ": motor roads with lanes, lane_markings, oneway, turn:lanes; crossings in osm_crossings.parquet.")


def fetch_osm_features(m: dict, force: bool) -> None:
    """Street trolley track, cemeteries, and subway and El entrances as OpenStreetMap maps them, over SCENE_BBOX, from
    the Pennsylvania Geofabrik extract of config.OSM_RAIL_EXTRACTS. Three files, ODbL:
    data/raw/osm_trams.parquet, every `railway=tram` way (disused and abandoned track is tagged otherwise and left
    out) with `service`, `tunnel`, `bridge`, `layer`, and `gauge`; data/raw/osm_cemeteries.parquet, the areas tagged
    `landuse=cemetery` or `amenity=grave_yard`, with `religion`; and data/raw/osm_entrances.parquet, the
    `railway=subway_entrance` nodes and the station nodes (`railway=station` or `public_transport=station`) with
    `station`, `network`, and `name`, `what` saying which. pipeline/osm_features.py draws them."""
    import geopandas as gpd
    import numpy as np
    import pyogrio
    dests = [RAW / f"osm_{k}.parquet" for k in ("trams", "cemeteries", "entrances")]
    if all(d.exists() for d in dests) and not force and "osm_features" in m:
        print("osm_features: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        raise SystemExit(f"osm_features: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()
    bb = config.SCENE_BBOX

    def tag(g, k):
        return g["other_tags"].fillna("").str.extract(rf'"{k}"=>"([^"]*)"')[0]

    t = pyogrio.read_dataframe(path, layer="lines", where="railway = 'tram'", bbox=bb)
    for k in ("service", "tunnel", "bridge", "layer", "gauge"):
        t[k] = tag(t, k)
    t = gpd.GeoDataFrame(t[["osm_id", "service", "tunnel", "bridge", "layer", "gauge", "geometry"]], crs="EPSG:4326")
    t.to_parquet(dests[0])
    c = pyogrio.read_dataframe(path, layer="multipolygons", where="landuse = 'cemetery' OR amenity = 'grave_yard'", bbox=bb)
    c["religion"] = tag(c, "religion")
    c["osm_way_id"] = c["osm_way_id"].fillna("").astype(str)
    c["ref"] = [f"way/{w}" if w else f"relation/{r}" for w, r in zip(c["osm_way_id"], c["osm_id"].fillna("").astype(str))]
    c = gpd.GeoDataFrame(c[["ref", "name", "landuse", "amenity", "religion", "geometry"]], crs="EPSG:4326")
    c.to_parquet(dests[1])
    e = pyogrio.read_dataframe(path, layer="points", bbox=bb, where=(
        "other_tags LIKE '%\"railway\"=>\"subway_entrance\"%' OR other_tags LIKE '%\"railway\"=>\"station\"%' "
        "OR other_tags LIKE '%\"public_transport\"=>\"station\"%'"))
    e["railway"], e["station"], e["network"] = tag(e, "railway"), tag(e, "station"), tag(e, "network")
    e["what"] = np.where(e["railway"] == "subway_entrance", "entrance", "station")
    e = gpd.GeoDataFrame(e[["osm_id", "what", "name", "railway", "station", "network", "geometry"]], crs="EPSG:4326")
    e.to_parquet(dests[2])
    print(f"osm_features: {len(t):,} tram ways, {len(c):,} cemeteries, "
          f"{(e.what == 'entrance').sum():,} entrances and {(e.what == 'station').sum():,} stations")
    note = f"OpenStreetMap (c) OpenStreetMap contributors, ODbL, from the Geofabrik extract {path.name} ({mtime})"
    for key, d, what in (("osm_features", dests[0], "railway=tram ways"),
                         ("osm_cemeteries", dests[1], "landuse=cemetery and amenity=grave_yard areas"),
                         ("osm_entrances", dests[2], "railway=subway_entrance and station nodes")):
        _record(m, key, d, "https://download.geofabrik.de/north-america/us/", f"{note}: {what}.")


def fetch_osm_park_features(m: dict, force: bool) -> None:
    """Paths and structures as OpenStreetMap maps them, over SCENE_BBOX, from the Pennsylvania Geofabrik extract of
    config.OSM_RAIL_EXTRACTS: data/raw/osm_park_features.parquet, one row per feature
    with `layer` (lines, multipolygons, or points), the tags the park map reads, and its geometry (EPSG:4326). Lines are
    footways, paths, cycleways, bridleways, tracks, steps, pedestrian streets, and service roads; areas are pedestrian
    areas and squares, playgrounds, pools, fountains, parking, water, and monuments; points are fountains and historic
    monuments and memorials. pipeline/park_paths.py keeps those inside parks. ODbL."""
    import geopandas as gpd
    import pandas as pd
    import pyogrio
    dest = RAW / "osm_park_features.parquet"
    if dest.exists() and not force and "osm_park_features" in m:
        print("osm_park_features: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        raise SystemExit(f"osm_park_features: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()
    bb = config.SCENE_BBOX
    hw = "', '".join(config.PARK_PATH_HIGHWAYS)
    ln = pyogrio.read_dataframe(path, layer="lines", where=f"highway IN ('{hw}')", bbox=bb)
    ln["layer"] = "lines"
    ln["osm_way_id"] = ln["osm_id"].astype(str)
    ar = pyogrio.read_dataframe(path, layer="multipolygons", bbox=bb, where=(
        "leisure IN ('playground', 'swimming_pool', 'fountain') OR amenity IN ('fountain', 'parking') "
        "OR natural = 'water' OR place = 'square' OR historic IN ('monument', 'memorial') "
        "OR other_tags LIKE '%\"highway\"=>\"pedestrian\"%' OR other_tags LIKE '%\"area:highway\"=>\"footway\"%'"))
    ar["layer"] = "multipolygons"
    ar["osm_way_id"] = ar["osm_way_id"].fillna("").astype(str)
    pt = pyogrio.read_dataframe(path, layer="points", bbox=bb, where=(
        "other_tags LIKE '%\"historic\"=>\"monument\"%' OR other_tags LIKE '%\"historic\"=>\"memorial\"%' "
        "OR other_tags LIKE '%\"amenity\"=>\"fountain\"%'"))
    pt["layer"] = "points"
    pt["osm_way_id"] = ""
    rows = []
    for g in (ln, ar, pt):
        tags = g["other_tags"].fillna("") if "other_tags" in g else pd.Series("", index=g.index)
        g["ref"] = [(("way/" if lyr == "lines" else "node/") + str(o)) if lyr != "multipolygons" else
                    (f"way/{w}" if w else f"relation/{o}") for lyr, o, w in zip(g["layer"], g["osm_id"], g["osm_way_id"])]
        for k in ("highway", "amenity", "leisure", "natural", "historic", "place", "water"):
            if k not in g:
                g[k] = tags.str.extract(rf'"{k}"=>"([^"]*)"')[0]
            else:
                g[k] = g[k].fillna(tags.str.extract(rf'"{k}"=>"([^"]*)"')[0])
        for k in ("footway", "service", "surface", "width", "area", "bridge", "tunnel", "layer_tag", "access",
                  "indoor", "memorial", "parking"):
            src = "layer" if k == "layer_tag" else k
            g[k] = tags.str.extract(rf'"{src}"=>"([^"]*)"')[0]
        rows.append(g[["ref", "layer", "name", "highway", "footway", "service", "amenity", "leisure", "natural", "water",
                       "historic", "memorial", "place", "parking", "surface", "width", "area", "bridge", "tunnel",
                       "layer_tag", "access", "indoor", "geometry"]])
    out = gpd.GeoDataFrame(pd.concat(rows, ignore_index=True), crs="EPSG:4326").drop_duplicates("ref")
    out.to_parquet(dest)
    print(f"osm_park_features: {len(out):,} features ({out['layer'].value_counts().to_dict()})")
    _record(m, "osm_park_features", dest, "https://download.geofabrik.de/north-america/us/",
            f"OpenStreetMap (c) OpenStreetMap contributors, ODbL, from the Geofabrik extract {path.name} ({mtime}): "
            f"highway in {config.PARK_PATH_HIGHWAYS} (lines); pedestrian areas, squares, playgrounds, pools, "
            "fountains, parking, water, and monuments (areas); fountains and historic monuments and memorials (points).")


def fetch_osm_street_bridges(m: dict, force: bool) -> None:
    """OpenStreetMap ways of city streets (config.OSM_STREET_BRIDGE_HIGHWAYS) that carry a bridge tag, over SCENE_BBOX,
    from Overpass, with their geometry: data/raw/osm_street_bridges.json. ODbL."""
    dest = RAW / "osm_street_bridges.json"
    if dest.exists() and not force and "osm_street_bridges" in m:
        print("osm_street_bridges: cached"); return
    w, s_, e, n = config.SCENE_BBOX
    hw = "|".join(config.OSM_STREET_BRIDGE_HIGHWAYS)
    js = _overpass_ways("osm_street_bridges", [f'way["highway"~"^({hw})$"]["bridge"]({s_},{w},{n},{e});'])
    dest.write_text(json.dumps(js))
    print(f"osm_street_bridges: {len(js.get('elements', [])):,} ways")
    _record(m, "osm_street_bridges", dest, config.OVERPASS_URL,
            "OpenStreetMap (c) OpenStreetMap contributors, ODbL: city street ways (primary to residential) with a "
            "bridge tag, with geometry.")


def fetch_osm_street_tunnels(m: dict, force: bool) -> None:
    """OpenStreetMap ways of city streets (config.OSM_STREET_BRIDGE_HIGHWAYS) tagged `tunnel=yes` below the ground
    (layer under 0, or none), over SCENE_BBOX, read from the Pennsylvania Geofabrik extract of config.OSM_RAIL_EXTRACTS: data/raw/osm_street_tunnels.json, laid out as Overpass gives ways (id, tags, geometry), so
    terrain._structure_chains reads it as it reads osm_street_bridges.json. A building passage is not a tunnel under
    the ground and is left out. ODbL."""
    import pandas as pd
    import pyogrio
    dest = RAW / "osm_street_tunnels.json"
    if dest.exists() and not force and "osm_street_tunnels" in m:
        print("osm_street_tunnels: cached"); return
    pyogrio.set_gdal_config_options({"OSM_USE_CUSTOM_INDEXING": "YES"})
    path = Path(config.OSM_RAIL_EXTRACTS[0])
    if not path.exists():
        raise SystemExit(f"osm_street_tunnels: {path} missing; download it from Geofabrik (see config.OSM_RAIL_EXTRACTS)")
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).date().isoformat()
    hw = ", ".join(f"'{h}'" for h in config.OSM_STREET_BRIDGE_HIGHWAYS)
    w = pyogrio.read_dataframe(path, layer="lines", where=f"highway IN ({hw})", bbox=config.SCENE_BBOX)
    other = w["other_tags"].fillna("")
    tunnel = other.str.extract(r'"tunnel"=>"([^"]*)"')[0]
    layer = pd.to_numeric(other.str.extract(r'"layer"=>"([^"]*)"')[0], errors="coerce")
    keep = (tunnel == "yes") & ~(layer >= 0)
    elements = []
    for r, lay in zip(w[keep].itertuples(), layer[keep]):
        tags = {"highway": r.highway, "tunnel": "yes", "layer": str(int(lay)) if pd.notna(lay) else "-1"}
        if isinstance(r.name, str) and r.name:
            tags["name"] = r.name
        g = r.geometry
        if g is None or g.geom_type != "LineString":
            continue
        elements.append({"type": "way", "id": int(r.osm_id), "tags": tags,
                         "geometry": [{"lat": float(y), "lon": float(x)} for x, y in g.coords]})
    dest.write_text(json.dumps({"elements": elements}))
    print(f"osm_street_tunnels: {len(elements):,} ways")
    _record(m, "osm_street_tunnels", dest, "https://download.geofabrik.de/north-america/us/",
            f"OpenStreetMap (c) OpenStreetMap contributors, ODbL, from the Geofabrik extract {path.name} ({mtime}): "
            "city street ways (primary to residential) tagged tunnel=yes below the ground, with geometry.")


def _fetch_ctbuh(m: dict, force: bool) -> None:
    from . import tall
    tall.fetch(m, force, _record, _stream_download)


def _fetch_noaa(m: dict, force: bool) -> None:
    from . import shoreline
    shoreline.fetch(m, force, _record, _stream_download)


def _fetch_topo(m: dict, force: bool) -> None:
    from . import topo  # needs city_limits, fetched above
    topo.fetch(m, force, _record, _stream_download)


def _fetch_ortho(m: dict, force: bool, years: list[int]) -> None:
    from . import ortho  # needs city_limits, fetched above
    ortho.fetch(m, force, _record_set, years)


def _fetch_vintages(m: dict, force: bool) -> None:
    """Earlier vintages of the City's building footprints (config.VINTAGES) and L&I's completed demolitions."""
    folder = RAW / "footprint_vintages"
    folder.mkdir(exist_ok=True)
    for key, _, url in config.VINTAGES:
        dest = folder / f"buildings_{key}.zip"
        mk = f"footprints_{key}"
        if dest.exists() and not force and mk in m:
            print(f"{mk}: cached"); continue
        print(f"{mk}: downloading")
        _stream_download(url, dest)
        _record(m, mk, dest, url, f"City of Philadelphia building footprints, vintage {key}, via PASDA "
                "(pipeline/vintages.py). City open data; not redistributed.")
    dest = folder / "demolitions.csv"
    if not (dest.exists() and not force and "demolitions" in m):
        q = (f"SELECT cartodb_id, address, opa_account_num, typeofwork, record_type, city_demo, start_date, completed_date, "
             f"status, ST_X(the_geom) AS lng, ST_Y(the_geom) AS lat FROM {config.DEMOLITIONS_TABLE}")
        import pandas as pd
        r = requests.get(config.CARTO_SQL, params={"q": q}, headers=UA, timeout=600)   # CSV format answers 400 here
        r.raise_for_status()
        j = r.json()
        if "rows" not in j:
            raise RuntimeError(f"demolitions: unexpected reply {str(j)[:200]}")
        pd.DataFrame(j["rows"]).to_csv(dest, index=False)
        _record(m, "demolitions", dest, f"{config.CARTO_SQL}?q=SELECT ... FROM {config.DEMOLITIONS_TABLE}",
                "L&I Building Demolitions (OpenDataPhilly), selected columns, point coords in EPSG:4326. City open data.")


# The USGS's old maps, 1 GB of scans whose measurements are in the build inputs: fetched when named with --only.
# The older photos are read only to measure roof color again. The Skyscraper Center's list of
# completed buildings is in the build inputs too; `--only ctbuh` gets today's.
OPT_IN = {"topo", "ortho_older", "ctbuh"}


def run(only: list[str] | None = None, force: bool = False) -> None:
    m = _load_manifest()
    names = only or [n for n in SOURCES if n not in OPT_IN]
    for name in names:
        if name not in SOURCES:
            print(f"unknown source {name}; choices: {', '.join(SOURCES)}", file=sys.stderr)
            sys.exit(2)
        SOURCES[name](m, force)
    print(f"manifest: {MANIFEST}")
