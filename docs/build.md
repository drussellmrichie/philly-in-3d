# Building the map's files

`npm run map-files` downloads the finished map, and that is all you need to run or change the page. This is for making
those files again yourself: from newer records, or with a rule changed.

You need Python 3.12 or later, [uv](https://docs.astral.sh/uv/), about 15 GB of free disk, and 16 GB of memory. On an
older gaming laptop with a home connection, the downloads took an hour (about 3 GB) and the build about three and a half hours, using
6 GB of memory. A later build is shorter: it skips what hasn't changed.

From the folder you cloned:

```
uv sync
uv run pipeline fetch
uv run pipeline all
uv run pipeline building-cards
uv run pipeline validate
```

Then, in `app`, `npm run dev` shows the map you built. The build replaces the files in `app/public/scene`;
`npm run map-files` puts the finished ones back.

- **`fetch`** downloads the City's building outlines, property records, streets, parks, water, and aerial photographs;
  OpenStreetMap extracts; federal elevation, water, and shoreline data; and the archive described below. It keeps what it has, so if a
  server doesn't answer, run it again. `--only <name>` gets one source, and `--force` gets it afresh. Please keep the
  pauses in the code: the servers are shared.
- **`all`** runs every step in order. A step whose inputs and code haven't changed is skipped, so after a change you wait
  only for what it touches. `uv run pipeline <step>` runs one step, and `uv run pipeline --help` lists them.
- **`building-cards`** writes what the page shows when you click a building.
- **`validate`** checks the result and lists what looks wrong. It can end in `FAIL` with a few `road check` errors on newer
  data, because it compares the count of odd spots on roads with the count in the finished map. In a build from data
  downloaded on 30 December 2026 there were 13, or 14 once `npm install` has been run in `app`, which turns on the checks of
  decks and columns. All but one were along I-95, where OpenStreetMap had redrawn the ramps and bridges. The other, a
  `road joins` error, was on North 6th Street, where the City had added new houses.
  `uv run pipeline road-checks` writes `reports/road_checks.md`, which lists the worst places of each kind. An error of
  another kind is worth looking into.

Your map won't match the finished one exactly. The City's records and OpenStreetMap change daily, and `fetch` gets today's.
Two differences to expect:

- **Stretches of I-95 can look wrong.** OpenStreetMap has redrawn the highway's ramps and bridges since 7 December
  2026, the date of the copy behind the finished map, and the steps here don't yet handle all of the changes. At Bridge Street one side of the highway drops to the ground, and at
  Richmond Street its height jumps. The finished map files don't have this fault.
- **Some lane lines can differ.** The finished map also used PennDOT's record of state roads, which its terms don't let us pass on.
  This build works without it.

## What is measured once, and downloaded ready

Some inputs come from the City's April 2025 laser survey, hundreds of gigabytes of points, or from its aerial
photographs. `fetch` gets these as one archive (`pipeline/build_inputs.json` has its address and checksum):

| In the archive | What it is | Made by |
|---|---|---|
| `raw/trees_city2025/` | Height of trees and roofs over the city, one cell a metre, from the 2025 laser survey | `tools/make_tree_heights.py` |
| `raw/lidar_city2025_stadiums/` | The survey's points over the stadiums | cut from the same survey |
| `raw/parking_citywide/lots_2025.parquet` | Surface parking lots | a parking lot model run on the 2025 photographs; the model isn't here |
| `raw/curb_samples.parquet`, `raw/street_widths.parquet` | Street widths, measured on the City's curb lines | `tools/curb_coverage.py` |
| `raw/terrain_3dep/street_decks.npz`, `ramp_decks.npz` | Height of the decks of street bridges, footbridges, and ramps, from the same survey | `tools/make_street_decks.py` |
| `raw/osm_bridges.json`, `raw/osm_elevated_rail.json` | OpenStreetMap's lines of the Delaware River bridges and the elevated railways, where no trees are drawn (© OpenStreetMap contributors, ODbL) | an Overpass request |
| `raw/ctbuh_philadelphia.json` | Completed tall buildings, with their years, positions, and heights, from [The Skyscraper Center](https://www.skyscrapercenter.com/city/philadelphia) of the Council on Tall Buildings and Urban Habitat (CTBUH). Keep this credit if you use it | `uv run pipeline fetch --only ctbuh` gets today's list |
| `raw/epa_landcover/` | EPA EnviroAtlas land cover of Philadelphia, 2022 | as published |
| `scene/ortho_roofs.parquet` | Roof color of each building, from the aerial photographs | `uv run pipeline ortho` |
| `scene/tower_parts.parquet` | Tall buildings split into parts at their setbacks | `tools/make_tower_massing.py` |
| `scene/gone_lidar.parquet` | What the 2025 survey found on each outline | kept by `uv run pipeline gone` |
| `scene/sanborn1916_buildings.parquet` | Wall material of some older buildings, from the Library of Congress's scans of the 1916 Sanborn maps | the reader isn't here |
| `scene/topo_*.parquet` | How built up each block is on each USGS topographic map | `uv run pipeline topo`, after `fetch --only topo` |
| `scene/build_inputs_bins.parquet`, `scene/topo_blocks_at.parquet` | Which building or block each row above is about | |

## Where things are

- `pipeline/` has the steps. `pipeline/config.py` holds the numbers they use, and marks the guesses `# heuristic`.
- `data/manual/` is what was drawn, dated, or corrected by hand, with its sources. This is where to fix one building.
- `content/` is the text the page shows.
- `docs/sources.md` lists every source with its terms.
- `data/raw/` and `data/scene/` are downloads and results. They aren't kept in the repository, so don't edit them.

`uv run pytest` runs the checks. Those that need the downloads are skipped until you have them.
