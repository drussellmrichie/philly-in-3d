"""CLI: `uv run pipeline <command>`. Each command is a module with a run() function."""
from __future__ import annotations

import argparse
import importlib
import sys
import time

COMMANDS = {
    "fetch": "Download raw data into data/raw (use --only to pick sources, --force to refetch)",
    "buildings": "Join footprints with OPA, clean years, write data/scene/buildings.*",
    "topo": "Measure built-up tint and street ink per block on the USGS historical topo sheets",
    "gone": "Find the City footprints that no longer stand (2025 LiDAR, L&I demolitions); export ends them (reports/gone_footprints.md)",
    "extent":"Resolve built-up extent spec to polygons; assign first_built to blocks",
    "network": "Streets, rail, water, and parks with dates",
    "wayfinding": "The interactive page's street-name labels and locator map (DESIGN.md 11.3); after network",
    "yards": "Rail yards: today's yard tracks from OSM with dates (data/manual/rail_yards.yaml), and their ballast",
    "terrain": "The ground's height from 3DEP bare earth, with dated cuts, embankments, and shore fill (docs/terrain.md)",
    "footbridges": "Footbridges, stairs, and boardwalks from OSM on heights of their own (pipeline/footbridges.py; after terrain)",
    "streets": "Each street side's cross-section: curb, building line, parking lane, corners",
    "markings": "Road markings: lines, crosswalks, stop bars, bike and bus lanes, recorded or by rule (docs/road_markings.md)",
    "osm-features": "Cemeteries and subway and El entrances from OSM, and the street trolley track markings draws (docs/osm_features.md)",
    "parked": "Parked cars along today's curbs by rule (illustrative; docs/parked_cars.md)",
    "indego": "Today's Indego bike share stations, set at the curb by rule (pipeline/indego.py; reports/indego.md); after `streets`, `markings`, `park-paths`, and `treetops`",
    "ortho": "Roof tone per footprint from the City's orthophotos (config.ORTHO_*; export uses it where measured)",
    "vintages": "Date footprints and find demolitions from the City's 1996, 2004, and 2015 footprint layers (export uses the table)",
    "land": "Relief (3DEP hillshade), buried streams (PWD Historic Streams), and town ground, with dates",
    "park-map": "Trees and ground inside today's parks from the 2025 LiDAR, land cover, and OSM pitches (pipeline/park_map.py)",
    "park-furniture": "Benches, lamps, picnic tables, play equipment, and statues in parks from OpenStreetMap (pipeline/park_osm.py); after `park-paths`",
    "treetops": "Single trees (place, height, crown width) from the 2025 LiDAR tree grid, for the 3D trees near the camera (pipeline/treetops.py)",
    "park-paths": "Paths, plazas, pools, playgrounds, parking, and monuments inside today's parks from OSM (pipeline/park_paths.py)",
    "roof-shapes": "The shape of each building's roof, fitted to the City's April 2025 LiDAR (pipeline/roof_shapes.py); after `extent` and before `terrain`, which holds the ground under these roofs",
    "airfields": "Runways, taxiways, aprons, and runway paint of PHL and Northeast Philadelphia airports from OSM (pipeline/airfields.py)",
    "ground-drives": "The city's paved alleys and private drives, from OSM checked on the 2025 photo and the 2022 land cover (pipeline/ground_drives.py); after `park-paths` and `parking-lots`",
    "parking-lots": "Today's surface parking lots from the parking model's 2025 run, fitted to the ground (pipeline/parking_lots.py)",
    "population": "The latest census count for the HUD (content/population.csv)",
    "place-stories": "The title card's place stories: content/place_stories.yaml's verified entries into app/public/place_stories.json",
    "road-checks": "Sanity checks on today's roads: report every offender, hold the counts to a baseline (pipeline/road_checks.py)",
    "validate": "Check content and scene consistency (must pass before any check or share)",
    "export": "Write the scene manifest consumed by the app (and copy into app/public/scene)",
    "building-cards": "The building card's records: address, year, and use; after export",
    "graph": "Show which steps feed which, from the records incremental runs keep in data/scene/.stamps",
    "all": "buildings, vintages, gone, extent, network, wayfinding, yards, roof-shapes, terrain, footbridges, streets, markings, osm-features, park-paths, airfields, parking-lots, ground-drives, indego, parked, land, population, export, validate; twice on a first build",
}

MODULES = {"park-map": "pipeline.park_map", "treetops": "pipeline.treetops", "park-furniture": "pipeline.park_osm",
           "park-paths": "pipeline.park_paths", "osm-features": "pipeline.osm_features",
           "parking-lots": "pipeline.parking_lots", "road-checks": "pipeline.road_checks"}

ALL = ("buildings", "vintages", "gone", "extent", "network", "wayfinding", "yards", "roof-shapes", "terrain", "footbridges",
       "streets", "markings", "osm-features", "park-paths", "airfields", "parking-lots", "ground-drives", "indego", "parked", "land", "population",
       "export", "validate")

# steps that skip themselves when their inputs and code are unchanged since their last run (pipeline/incremental.py);
# --force runs them anyway. validate always runs: it writes nothing, it checks.
INCREMENTAL = (set(ALL) - {"validate"}) | {"park-map", "park-furniture", "treetops", "building-cards"}


def module_of(cmd: str) -> str:
    return MODULES.get(cmd, f"pipeline.{cmd.replace('-', '_')}")


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="pipeline", description="Open Philly: builds the map's files from public records")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, help_ in COMMANDS.items():
        sp = sub.add_parser(name, help=help_)
        if name == "fetch":
            sp.add_argument("--only", nargs="*", help="subset of sources")
            sp.add_argument("--force", action="store_true")
        if name in ("validate",):
            sp.add_argument("--strict", action="store_true", help="treat warnings as errors")
        if name == "road-checks":
            sp.add_argument("--update-baseline", action="store_true", help="lower data/manual/road_checks_baseline.json")
        if name in INCREMENTAL or name == "all":
            sp.add_argument("--force", action="store_true", help="run even if inputs and code are unchanged")
    a = p.parse_args(argv)

    if a.cmd == "graph":
        from .incremental import print_graph
        print_graph()
        return
    from . import incremental
    if a.cmd in INCREMENTAL or a.cmd == "all":
        incremental.ENABLED = True
        incremental.FORCE = a.force
    if a.cmd == "all":
        t0 = time.perf_counter()
        from .paths import SCENE
        # Some steps read the finished buildings, which the last one writes (the trees leave out what stands on a roof):
        # a first build goes round again for those. The second round skips every step that nothing new reaches.
        first = not (SCENE / "buildings.json").exists()
        for step in [s for s in ALL if s != "validate"] + list(ALL) if first else ALL:
            print(f"\n=== {step} ===")
            module = module_of(step)
            fn = importlib.import_module(module).run
            if step in INCREMENTAL:
                incremental.run_step(step, module, fn)
            else:
                fn()
        print(f"\npipeline all: {time.perf_counter() - t0:.0f} s")
        return
    module = module_of(a.cmd)
    mod = importlib.import_module(module)
    if a.cmd in INCREMENTAL:
        incremental.run_step(a.cmd, module, mod.run)
    elif a.cmd == "fetch":
        mod.run(only=a.only, force=a.force)
    elif a.cmd == "validate":
        ok = mod.run(strict=a.strict)
        sys.exit(0 if ok else 1)
    elif a.cmd == "road-checks":
        mod.run(update_baseline=a.update_baseline)
    else:
        mod.run()


if __name__ == "__main__":
    main()
