"""Tunables and heuristics. Anything marked `# heuristic` is a judgment call, not a measurement.

Change values here, not in the code that uses them. See DESIGN.md sections 6 and 7 for the reasoning.
"""
from pathlib import Path

from .paths import MANUAL
from .paths import RAW as _RAW

# ---------------------------------------------------------------------------
# Coordinate systems
# ---------------------------------------------------------------------------
CRS_WORK = "EPSG:2272"      # NAD83 / Pennsylvania South (US survey feet); city data is native in this
CRS_OUT = "EPSG:4326"       # lon/lat for the app
# Scene origin for METER_OFFSETS in deck.gl. All scene coordinates are meters east/north of this point.
SCENE_ORIGIN_LON = -75.16
SCENE_ORIGIN_LAT = 39.98
# The largest scene file written (pipeline/binio.py): Cloudflare Pages serves files up to 25 MiB; larger arrays are
# written in parts under this size.
SCENE_FILE_MAX_BYTES = 24 * 1024 * 1024
# Building outlines ship as whole steps of this many metres, delta- and varint-coded (binio QUANTIZED): about 13 MiB
# gzipped against 35 for float32, for a first visit's download. A vertex moves at most half a step on each axis
# (0.05 m; 0.07 m on the diagonal), below what the scene draws at any zoom it allows.
SCENE_POSITION_STEP = 0.1
# How write_layer stores a layer's arrays (pipeline/binio.py; sizes in reports/export_bytes.md). SCENE_FORMAT goes in each
# layer's JSON; raise it, with SCENE_FORMAT in app/src/load_decode.ts, when a page of today could not read what is written.
SCENE_FORMAT = 2
# Steps of the quantized arrays, by layer (a name or a pattern). A value moves by at most half its step:
# - positions, 0.05 m: a line or edge moves up to 2.5 cm on each axis, under a pixel at the closest view; the shortest
#   segments (stadium seats, 0.15 m) stay segments but for a handful.
#   Not the wharves: the page triangulates their outlines itself, and an outline moved by 2 cm can cross itself and fill
#   a false triangle over the water. The layers in SCENE_STEPS itself are all drawn as lines (PathLayer).
# - markings.dist, 0.05 m: where a dash starts along its line, up to 2.5 cm of a 3 m dash.
# - tgz, tgo (heights), 1/128 m: 4 mm, under the 0.1 m steps of the ground itself. A power of two, so heights in whole
#   and half metres, -9999 (draped), and the tunnels' -20,000 offset come back exactly, and a step the terrain rules
#   hold to 1.5 m is not read as over it (`pipeline validate`, rail check jump).
# - widths, 0.01 m: 5 mm.
# - buildings.start, 1/128 year (3 days), rounded down: the fraction is jitter by rule (DESIGN.md 6.2); whole and half
#   years, and so every recorded year, are exact.
_HEIGHTS = {"tgz": 1 / 128, "tgo": 1 / 128}
_LINE, _TRACK = {"positions": 0.05}, {"positions": 0.01}
# The layers the page builds the raised roads, rail, and footbridges from (app/src/scene/elevated.ts), exact or rounded.
# Its rules for where a deck, a river span, a pier, or a column goes are thresholds (a clearance, a clash, a point in
# water), so rounding their lines, heights, or widths, or the water's edge, by even a few millimetres tips some of them:
# spans and supports of a few dozen lines shift by up to 35 m along them, or come and go. So they are exact, for about
# 2 MiB more of a first visit (reports/export_bytes.md). False rounds them, with the steps below: roads, rail, and their
# profiles 0.01 m, since their points stand 5 to 10 m apart on a curve and 2.5 cm there reads as a tighter turn
# (`pipeline validate`, road check turn). A scene already written changes only when exported again.
# tools/compare_structures.py says whether any piece moves.
SCENE_EXACT_STRUCTURES = True
_STRUCTURE_STEPS = {
    "terrain_profiles": {**_TRACK, **_HEIGHTS},
    "roads": {**_TRACK, "width": 0.01, "walk": 0.01},
    "footbridges": {**_LINE, **_HEIGHTS},
    "rail": _TRACK,
}
SCENE_STEPS = {
    "buildings": {"start": ("floor", 1 / 128)},
    "markings": {**_LINE, "dist": 0.05, **_HEIGHTS},
    "streams": {**_LINE, "width": 0.01},
    "park_paths": _LINE, "ground_drives": _LINE, "shoreline": _LINE, "stadium_seats": _LINE, "rail_yards": _LINE,
    **({} if SCENE_EXACT_STRUCTURES else _STRUCTURE_STEPS),
}
# Arrays of few distinct values, stored as a table of them and each element's place in it: no value changes
SCENE_TABLES = {"buildings": ("height",)}
# Flat layers of triangles stored as one indexed mesh (pipeline/mesh_layers.py): the vertices' step (None: exact), and the tile its
# runs of triangles are cut by: 256 m, the page's own chunk for drawing only what is in view (CHUNK_M in
# app/src/scene/ground_bake.ts), or 1024 m where each feature is a run of its own (a block, a lot) and small already.
SCENE_MESH = {
    "water": {"step": None if SCENE_EXACT_STRUCTURES else 0.05, "tile_m": 256}, "parks": {"step": 0.05, "tile_m": 256},
    "park_areas": {"step": 0.05, "tile_m": 256}, "cemeteries": {"step": 0.05, "tile_m": 256},
    "rail_yard_ground": {"step": 0.05, "tile_m": 256}, "airfields": {"step": 0.05, "tile_m": 1024}, "ground": {"step": 0.05, "tile_m": 1024},
    "parking_lots": {"step": 0.05, "tile_m": 256, "sorted": True},   # lots do not lie over each other, so they go in tile order
}
# Scene bounding box (lon/lat). Covers the county with a margin so the camera never sees an edge.
SCENE_BBOX = (-75.35, 39.85, -74.95, 40.15)
# The plain land polygon under everything reaches far past the scene so a tilted camera never sees its edge.
LAND_BBOX = (-76.6, 39.1, -73.7, 40.9)

FT_TO_M = 0.3048

# ---------------------------------------------------------------------------
# Time
# ---------------------------------------------------------------------------
YEAR_MIN = 1600
YEAR_MAX = 2026
# Features that end before this leave the bundle (pipeline/trim.py): the page's clock starts at 2026, and the widest
# fade past an end is water's 2 x fadeYears (1.5) = 3 years, so a feature that ends after this may still show at 2026
TRIM_BEFORE = 2022.0
TRIM_LAYERS = ("water", "shoreline", "streams", "wharves")   # trimmed as written; nothing refers to them by place
# The scene fades a feature in over this many years (`fadeYears` in app/src/main.ts; keep the two equal). A feature from
# today's data starts at its data's date less this, so it is fully drawn by its data's year.
SCENE_FADE_YEARS = 1.5
# The City's building outlines and property records are of 2026, the year the page opens on. A building in them stands
# then, so it starts no later than this and is drawn whole that year.
OUTLINES_YEAR = 2026.0
# heuristic: an outline first recorded in that year or later, with a height from its planned stories and none measured,
# more than this many times as high as its longest side is the stair core of a building still going up, not a building
# (export.stair_cores).
STAIR_CORE_RATIO = 2.0
FOREVER = 9999.0            # end_year for things still standing

# ---------------------------------------------------------------------------
# OPA year_built cleaning (DESIGN.md 6.2)
# ---------------------------------------------------------------------------
ESTIMATE_WINDOW_BEFORE = 15  # heuristic: estimated year y is treated as uniform over [y-15, y+10]
ESTIMATE_WINDOW_AFTER = 10
UNKNOWN_YEAR_JITTER = 20     # heuristic: unknown years spread over first_built .. first_built + 20 (pipeline/fill.py)
FOUNDING_YEAR = 1682         # blocks of the earliest extent epoch start filling at the city's founding
DEFAULT_FIRST_BUILT = 1950   # blocks outside every extent polygon (DESIGN.md 6.3)
# Rule 5 (DESIGN.md 6.2): placeholder years on surviving rowhouses in old blocks.   # heuristic
ORIGINAL_KINDS = {"row", "unknown"}
ORIGINAL_GAP_YEARS = 30
PLACEHOLDER_RECORDED_RANGE = (1900, 1945)   # recorded multiples of five in this range behave like estimates
# Rule 6 (DESIGN.md 6.2): (year, metres). A building with an inferred start before `year` may be at most this tall
# (LiDAR approx_hgt). 15 m allows a 3.5-storey house with its roof; 22 m a five-storey loft; 30 m an eight-storey loft
# of the 1880s. 1897 is the year rule 7's peer test gives for any building of 22 to 50 m (three sourced buildings that
# tall standing).  # heuristic
PERIOD_MAX_HEIGHT_M = [(1830, 15.0), (1870, 22.0), (1897, 30.0)]
# The same for footprints (square metres). Among buildings with recorded years, 99% of those built before 1870 cover
# less than 1,500 m2, and 99% of those built before 1900 less than 4,000 m2
# (reports/year_built.md prints the table). A larger one with an inferred start is far more likely a later school,
# garage, or hospital on the block than a survivor of it.  # heuristic
PERIOD_MAX_FOOTPRINT_M2 = [(1870, 1500.0), (1900, 4000.0)]
# A recorded year is not believed when the building is far taller than its period allows: 1.5 times rule 6's bound.
# Such a year belongs to the institution or to an earlier building on the parcel (measured November 2026: seven
# buildings, among them a 50 m federal building recorded as 1750). It is then treated as inferred. Recorded years from
# 1870 are left to rule 7.  # heuristic
RECORDED_MAX_HEIGHT_M = [(1830, 22.5), (1870, 33.0)]

# Height fallbacks (meters) by kind when LiDAR and stories are both missing.  # heuristic
DEFAULT_HEIGHT_M = {
    "row": 9.0, "detached": 7.0, "apartment": 12.0, "commercial": 12.0, "industrial": 8.0,
    "institutional": 10.0, "tower": 60.0, "unknown": 8.0,
}
STORY_HEIGHT_M = 3.3         # heuristic
TOWER_MIN_HEIGHT_M = 60.0
# Tall buildings (DESIGN.md 6.2 rule 7, pipeline/tall.py)
TALL_MATCH_MIN_M = 40.0             # footprints this tall or more are matched to the CTBUH list
TALL_MATCH_DIST_M = 40.0            # heuristic: a CTBUH point this close to a footprint can be that footprint
TALL_MATCH_HEIGHT_RATIO = (0.7, 1.35)  # heuristic: LiDAR roof height / CTBUH height (roof, else architectural)
TALL_PEERS_REQUIRED = 3             # heuristic: an unsourced tall building waits until this many as tall stand
TALL_PEER_HEIGHT_SHARE = 0.9        # heuristic: a sourced building this share as tall counts as a peer (LiDAR roof vs CTBUH)
MIN_PLAUSIBLE_HEIGHT_M = 2.0

# ---------------------------------------------------------------------------
# Historic extent epochs (DESIGN.md 6.3)
# ---------------------------------------------------------------------------
EXTENT_EPOCHS = [1700, 1750, 1776, 1800, 1830, 1850, 1875, 1895, 1910, 1930, 1950, 1970]
EXTENT_COVER_FRACTION = 0.5  # a block belongs to an epoch when > 50% of its area is inside the polygon

# ---------------------------------------------------------------------------
# Inferred years of the oldest blocks' buildings (DESIGN.md 6.2)   # all heuristic
# ---------------------------------------------------------------------------
START_JITTER_YEARS = 12              # an inferred start lies within this many years after its block's epoch
ORIGINAL_MAX_BLOCK_EPOCH = 1910      # rule 5 takes placeholder years as originals only in blocks first built by this
# A block that is mostly park or water gets no town ground (DESIGN.md 7; land.py mostly_park_or_water).
BLOCK_BIG_PARK_SQFT = 2e6            # heuristic: parks this large count; small squares and playgrounds do not
BLOCK_MAX_PARK_SHARE = 0.5           # heuristic
BLOCK_MAX_WATER_SHARE = 0.3          # heuristic

# ---------------------------------------------------------------------------
# Streets
# ---------------------------------------------------------------------------
# Street classes. The City centerline's CLASS codes (Streets Department) are read into the scene's codes by
# pipeline/centerline.py: 1 expressway, 2 major arterial, 3 minor arterial, 4 collector, 5 local, 6 ramp, 8 private.
# The City files expressway ramps under 9 (115 of 116 segments named "... RAMP" or "SPUR") and 10 (163 of 163); its
# class 6 is 94 driveways ("DWY"), plazas, and terraces, which the scene does not draw (counts: the centerline fetched
# 2026, `st_type` by class). The City's own code stays in the column `city_class`.
STREET_CLASS_SCENE = {6: 8, 9: 6, 10: 6}   # City CLASS -> scene class; codes not listed keep their number
OSM_TURN_LANES_FILE = None            # None: data/raw/osm_turn_lanes.parquet (`pipeline fetch --only osm_turn_lanes`)
LANE_PLAN = {                         # heuristic, all: how a record is matched to a City segment
    "step_m": 4.0,                    # a street is sampled this often for the OSM way beside it,
    "reach_m": 10.0,                  # ... the nearest within this,
    "pair_m": 20.0,                   # ... and on a two-way street mapped as two one-way ways, the other within this,
    "square_m": 1.5,                  # ... whose nearest point lies square to the sample to within this,
    "bearing_deg": 25.0,              # ... running its way to within this
    "least_m": 12.0,                  # a stretch shorter than this joins its neighbour
    "through_share": 0.5,             # a ramp's or slip road's way is not read where a through road's is in reach too, on a
                                      # segment with one beside more than this share of its samples
    # a segment the City has as two-way is one roadway of a divided road where another of its name runs beside it, this
    # near and far, and nearly all of it lies on a one-way OSM way: within on_m, over on_share of its samples
    "twin_m": (6.0, 50.0), "on_m": 4.0, "on_share": 0.9,
    "twin_parallel": 0.94,            # a twin runs the same way or straight back (|cos| over this: about 20 degrees)
}

# Street widths (DESIGN.md 7): each street is drawn at its measured curb-to-curb width (tools/curb_coverage.py widths,
# data/raw/street_widths.parquet); these widths by class are the fallback for a segment the curbs do not measure, and
# the rule for expressways and ramps, whose curbs are mostly missing (one centreline per direction: about 11 m each,
# reports/curb_coverage.md).
STREET_WIDTH_M = {1: 12.0, 2: 16.0, 3: 12.0, 4: 10.0, 5: 8.0, 6: 8.0, 7: 4.0, 8: 5.0}
STREET_CLASSES_RENDERED = {1, 2, 3, 4, 5, 6}
CURB_SAMPLES_FILE = "curb_samples.parquet"   # in data/raw; tools/curb_coverage.py report, keyed by seg_id
STREET_WIDTH_RULE_CLASSES = {1, 6}      # drawn by rule whatever the curbs say: from OSM lanes (STREET_LANES), else STREET_WIDTH_M
# Expressway and ramp widths from OpenStreetMap's `lanes` (network.highway_lanes; data/raw/osm_markings_ways.parquet,
# the ways `pipeline markings` reads): the motorway, trunk, or link way along the segment (markings.osm_by_segment's
# match), its lanes times lane_m plus a shoulder each side. # heuristic, all: lane_m is the 12 ft Interstate lane
# (AASHTO's standard width, also MARKINGS_HIGHWAY lane_m); the shoulders are narrower than AASHTO's 10 ft right
# shoulder, as Philadelphia's older expressways mostly are; counts over max_lanes (toll plazas) are cut to it.
# Where two carriageways' strips would overlap, each gives up as much shoulder as it takes to meet (never its lanes).
STREET_LANES = {"lane_m": 12 * 0.3048, "shoulder_m": {1: 1.8, 6: 1.2}, "max_lanes": 6,
                "highways": ("motorway", "motorway_link", "trunk", "trunk_link")}
# At-grade ramps that run beside a street (pipeline/ramp_merge.py; docs/design/network.md, Roads). # heuristic, all: a
# ramp point (every step_m along it) is beside a street of classes `streets` where the two drawn strips overlap there
# (the ramp's centre less than the street's half width plus the ramp's half width less overlap_tol_m from the street's
# strip centre), the street runs its way (|cos| over `parallel`), and the point projects onto the street's middle, not
# past its end (end_m); a run of such points at least min_run_m long is a merge. A point within structure_m of an OSM
# bridge or tunnel way of an expressway, a ramp, or a street is not at grade and never part of one. In a merge the ramp
# is drawn beside the street on the side it parts to, its lane against the street's edge; its strip leaves the street
# where its own line does, and the striped gore runs from there to where the strips part (gore_stripe_m apart). Past the
# merge the ramp comes back to its own line over ease_run metres for each metre it was moved, the first of them that
# lays it over no other expressway or ramp and bends it no tighter than its speed allows (ramp_merge.clear_of).
RAMP_MERGE = {"step_m": 2.0, "streets": (2, 3, 4, 5), "overlap_tol_m": 0.5, "parallel": 0.94, "end_m": 1.0,
              "min_run_m": 10.0, "structure_m": 8.0, "gore_stripe_m": 3.0, "ease_run": (12.0, 8.0, 6.0, 4.0)}
STREET_WIDTH_MIN_POINTS = 2             # a segment's measured width is used if it rests on this many mid-block points (10 m apart)
# each road strip between its measured curbs, not centred on the centreline (network.centre_shift). heuristic: a shift
# under min_m is left (the curb probe's noise); the centreline stays at least inside_m within its strip
# Pieces of one street meet where they join (network.join_shift): at a node (ends within node_tol_m), two ends of the
# same street name whose directions away from it are within join_cos of opposite (heuristic: about 37 degrees off
# straight, each direction taken join_probe_m in) take the mean of their shifts, and each piece blends from its own
# shift to that over blend_m (at most half its length).
# Where a road goes on at another width with no cross street between (pipeline/width_tapers.py). # heuristic
WIDTH_TAPERS = {
    "joint_m": 1.5,         # two roads' ends this near are one joint ...
    "turn_deg": 35.0,       # ... of one road, where the line turns less than this
    "legs_m": 3.0,          # the other roads' ends this near the joint ...
    "cross_deg": 40.0,      # ... cross it where they run at more than this to it: the crossing hides the step
    "probe_m": 8.0,         # a road's direction at its end is taken over this length
    "least_m": 1.0,         # a change of width under this is left as it is
    "per_m": 5.0,           # the run's length per metre an edge moves over
    "most_m": 40.0, "shortest_m": 3.0,      # its length at most and at least
    "share": 0.5,           # and no more than this share of the narrower piece, whose other end may have a run too
    "rest_m": 0.3,          # what is left of a step past this is eased too, on its own side (`rest`), on expressways and at forks as well,
    "highway_per_m": 12.0, "highway_most_m": 90.0,      # ... over longer runs on an expressway or a ramp
    "between_m": 12.0,      # a fork's branches farther apart than this at the node have a median between them, not a gap to close
    "close_least_m": 0.1, "close_most_m": 3.0,     # a road's end is run on by this much to meet the next piece at a bend (`closed`)
    "most_left": 60,        # the validator's limit: joints left without a run
}
# A street no curb measures, between the buildings on its two sides (pipeline/wall_fit.py). # heuristic
WALL_FIT = {
    "step_m": 6.0,            # the walls are looked for at places this far apart along the street,
    "reach_m": 14.0,          # ... this far out from the City's line
    "near_q": 0.25,           # the wall is where a quarter of the places have it nearer: one porch or corner does not set it
    "clear_m": 1.0,           # the roadway stays this far from it,
    "least_m": 3.0,           # ... and is never narrower than this
    "least_change_m": 0.25,   # a smaller change is not made
    "building_m2": 15.0,      # a shed smaller than this is no wall
}
CENTRE_SHIFT = {"min_m": 0.5, "inside_m": 1.0, "blend_m": 30.0, "join_cos": 0.8, "join_probe_m": 10.0,
                "node_tol_m": 0.5}
# Forks of expressways and ramps (network.fork_shift). heuristic: a branch runs on from the trunk when its direction
# away from the node (taken probe_m in) is within run_on_cos of opposite the trunk's (about 66 degrees, so both arms
# of a Y count); each branch blends from its side of the trunk back to its own line over blend_m. A branch of the
# trunk's name keeps its own line; where it is narrower than the trunk by more than keep_m (a lane joins or leaves
# with the ramp), the other branches leave from beside its edge instead of from the trunk's.
# The blend is then cut to the shortest (from blend_min_m) at which the branch's strip lies no deeper, to within slack_m,
# over any expressway or ramp running its way within beside_deg, and bends no
# tighter than bend_margin times the radius its class's speed needs (network.tighten_forks).
# Where a street forks (network.street_forks), its branches are the roads within street_deg of straight on (directions
# taken street_probe_m in), and each eases to its own place over street_per_m for each metre it moves. A street that
# ends within mouth_m of a street tunnel is held by the walls of its mouth and keeps its line (network.at_tunnel_mouth).
FORK_SHIFT = {"run_on_cos": 0.4, "probe_m": 15.0, "blend_m": 80.0, "keep_m": 1.0, "blend_min_m": 20.0, "slack_m": 0.25, "beside_deg": 30.0,
              "bend_margin": 1.15, "street_deg": 40.0, "street_probe_m": 8.0, "street_per_m": 5.0,
              "mouth_m": 2.0}
# A street that the City's centreline ends at the city limit on an OSM street bridge is carried on along the bridge to
# its far end (network.bridges_past_limits). heuristic: an end within edge_m of the limit that no other segment shares,
# a bridge way within near_m of it running its way (|cos| at least cos), at least min_m of it left past the end, outside
# the city.
CITY_EDGE_BRIDGE = {"edge_m": 15.0, "near_m": 6.0, "cos": 0.9, "min_m": 5.0}
# The City's lines on the Delaware bridges, which end at the county line in mid-river (pipeline/river_decks.py).
RIVER_DECK = {
    "near_m": 12.0,         # heuristic: a line this near a deck's own, all along `look_m`, is on it (they run 0 to 7 m apart)
    "look_m": 300.0,        # heuristic: ... judged over this much of it before its end ...
    "skip_m": 40.0,         # heuristic: ... but its last metres, where it can stray
    "stray_m": 3.0,         # heuristic: an end this much farther to the side than the line's median has strayed
    "edge_m": 40.0,         # heuristic: a line ends at the county line within this of it (the Ben Franklin's stops 29 m short)
    "min_m": 50.0,          # heuristic: a deck with less than this left past the end is not carried on
}
# An expressway's two carriageways (network.highway_pairs, highway_apart). heuristic: a one-way expressway's other
# carriageway is one of the same name but its NB/SB or EB/WB, at `min_points` of `fractions` along it square to it
# (offset along it under `square` of the distance), running its way (|cos| over `parallel`), within max_sep_m; under
# same_m the two are one line. Strips still overlapping by more than overlap_tol_m after the shoulders give way are
# moved apart, half the overlap each. An expressway's shift changes over blend_m where its pieces join (network.join_shift).
HIGHWAY_PAIRS = {"fractions": (0.2, 0.35, 0.5, 0.65, 0.8), "min_points": 3, "square": 0.3, "parallel": 0.9,
                 "max_sep_m": 40.0, "same_m": 1.0, "min_len_m": 20.0, "overlap_tol_m": 0.5,
                 "blend_m": 120.0}
STREET_WIDTH_RANGE_M = (3.0, 30.0)      # measured widths are held to this range (a probe can run along a plaza)
# heuristic: a one-way street with a segment of the same name square to its middle, within max_sep_m and running the
# same line, is one carriageway of a divided road (tools/curb_coverage.py twins); segments shorter than min_len_m are
# not tested
STREET_TWIN_M = {"max_sep_m": 60.0, "min_len_m": 20.0}
# Divided roads (pipeline/divided.py): a street's parallel carriageway of the same name is its twin. # heuristic, all:
# the twin lies square to the segment at more than half of `fractions` along it, between min_sep_m and max_sep_m away,
# its offset along the segment under `square` of the distance, and runs the same line (|cos| over `parallel`); segments
# under min_len_m are not tested (centrelines nearer than min_sep_m are one roadway drawn twice, not a divided road).
# Strips overlapping by more than overlap_tol_m are fixed; a measured width more than span_tol_m past the separation
# spans the twin, unless that would leave less than own_min_m (a lane and a half). A median at least walk_min_gap_m
# wide between drawn roadways gives each side's sidewalk band at most walk_gap_share of it.
DIVIDED_ROAD = {"classes": (1, 2, 3, 4, 5), "fractions": (0.2, 0.35, 0.5, 0.65, 0.8), "min_sep_m": 6.0,
                "max_sep_m": 60.0, "min_len_m": 20.0, "square": 0.3, "parallel": 0.9, "overlap_tol_m": 0.5,
                "span_tol_m": 1.0, "own_min_m": 5.0, "walk_min_gap_m": 2.0, "walk_gap_share": 0.25}
# Sidewalks (illustrative, DESIGN.md 2 rule 8 and 10.2): a band along each street where there is town, its width a share
# of the street's. # heuristic: Philadelphia's sidewalks run from about a metre on the little streets to several on the
# avenues; no survey of their widths is used.
SIDEWALK_SHARE = 0.4
SIDEWALK_RANGE_M = (1.0, 5.0)
# A step this low between two parts of one college building (building_steps.py) shows no windows, as a roof's slope or a parapet has none.  # heuristic
CAMPUS_STEP_BLANK_M = 3.2

# Courtyards in the City's building outlines, opened by pipeline/geom.py open_courtyards. A smaller or narrower hole is a light shaft or a gap between
# two traced outlines, and is roofed over.  # heuristic, both
COURTYARD_MIN_M2 = 20.0
COURTYARD_MIN_WIDTH_M = 3.0

# Front and party walls (pipeline/walls.py; DESIGN.md 10.3, walls). They decide where windows, shop fronts, and doors are
# drawn, nothing else. # heuristic, 8 ft slack, 6 ft shortest front.
WALL_PARTY_PROBE_M = 0.75   # a point this far outside a wall, inside another footprint, marks it party (2 of 3 points)
WALL_FRONT_MIN_M = 1.8      # a shorter wall is never a front
WALL_FRONT_REACH_M = 30.0   # a front is no farther than this from the pavement (deep front gardens in the suburbs)
WALL_PODIUM_SHARE = 0.5    # heuristic: a lower neighbour along this share of a building's walls is its podium (pipeline/walls.py)
WALL_GLASS_TOWER_M = 60.0      # heuristic: a building part this tall with a curtain wall is glazed above any lower neighbour
WALL_FRONT_SLACK_M = 2.4   # fronts are the street-facing walls within this of the building's nearest one
PARK_DEFAULT_YEAR = 1900              # heuristic default for parks not in park_dates.yaml

# ---------------------------------------------------------------------------
# Data sources
# ---------------------------------------------------------------------------
CARTO_SQL = "https://phl.carto.com/api/v2/sql"
OPA_TABLE = "opa_properties_public"
OPA_COLUMNS = [
    "parcel_number", "pin", "year_built", "year_built_estimate", "number_stories",
    "category_code", "category_code_description", "building_code", "building_code_description",
    "total_livable_area", "total_area",
]
OPA_PAGE = 50000
# The property table's addresses, use, wall finish, and garages. Owners, values, and sales are never asked for.
OPA_RECORD_COLUMNS = ["the_geom", "parcel_number", "location", "house_number", "house_extension", "street_direction", "street_name",
                      "street_designation", "category_code_description", "building_code_description", "general_construction",
                      "garage_spaces", "year_built"]

# The City's live layer, fetched from its FeatureServer in pages (`pipeline fetch --only footprints_city`). It replaced the
# source.coop mirror above, which was 236 outlines short of the live layer on 2026-12-07. The folder is dated so that a
# refetch lands beside the copy the scene was built from; point FOOTPRINTS_FILE at the new one once it has been compared.
FOOTPRINTS_LAYER = "LI_BUILDING_FOOTPRINTS"
FOOTPRINTS_CITY_DIR = "li_footprints_city_2026-12-09"
FOOTPRINTS_FILE = f"{FOOTPRINTS_CITY_DIR}/li_building_footprints.parquet"   # relative to data/raw; read by `pipeline buildings`
ARCGIS_HUB = "https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services"
# USGS 3DEP elevation, one GeoTIFF over SCENE_BBOX at DEM_RES_M from the 3DEP image service (DESIGN.md 7)
DEM_SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
DEM_RES_M = 20.0
# Terrain (pipeline/terrain.py, docs/terrain.md): 3DEP bare earth at 5 m with dated made ground
TERRAIN_CELL_M = 5.0          # the scene grid's cell (the Vine trench is ~33 m wide, 7 m deep)
TERRAIN_STEP_M = 0.1          # the file keeps heights in 10 cm steps (deflates to ~18 MB; 1 cm: ~39 MB)
# The hosted site's copy (pipeline/terrain_pack.py, tools/assemble_site.py): full detail only near the county.
TERRAIN_SITE_DETAIL_M = 1000.0  # heuristic: tiles within this of the county keep every 5 m cell; the camera works there
TERRAIN_SITE_COARSE = 4         # beyond, a grid this many cells coarser (20 m, the clipmap's third ring's spacing)
TERRAIN_SITE_MAX_ERR_M = 3.0   # heuristic: and any tile where the 20 m grid would be off by more than this anywhere
TERRAIN_SITE_TILE = 64          # cells a side of a detail tile (320 m)
TERRAIN_TILE_PX = 1800       # the image service answers 502 to requests much over 2,000 px a side
# At the tiles' pixel (6.5 m in EPSG:3857) the image service serves by default an older 1/9 arc-second source, with faults
# tens of metres deep (docs/terrain.md, "Ground source"). This rule asks for its 1 m DEMs (catalog items of Category 1 and
# LowPS 1), the newest on top (StartDate nearest 9999-99-99); a cell none covers takes the default mosaic.
TERRAIN_DEM_MOSAIC_RULE = {"mosaicMethod": "esriMosaicAttribute", "where": "Category = 1 AND LowPS <= 1",
                           "sortField": "StartDate", "sortValue": "99999999", "ascending": True}
TERRAIN_CORRIDOR_HALF_M = {"expressway": 30.0, "ramp": 18.0, "rail": 15.0}   # heuristic: half-width searched around a centreline
TERRAIN_GRADE_SIGMA_M = (20.0, 60.0)   # heuristic: the surrounding grade, from the ground outside the corridors (two passes)
TERRAIN_MADE_MIN_M = 2.0               # heuristic: a cut or fill shallower than this is not made ground
TERRAIN_WALL_MIN_GRADIENT = 0.5        # heuristic: made ground has a wall or bank at least this steep within 25 m
                                       # (natural valley sides that a corridor follows rarely are)
TERRAIN_CORRIDOR_MINOR_M = 0.5         # heuristic: before a line's date, the rest of its corridor (the bed, low banks,
                                       # a yard's tracks: too low or narrow to be made ground) is drawn at the grade
                                       # where it differs from it by this much
TERRAIN_CORRIDOR_MINOR_RAIL_HALF_M = 30.0   # heuristic: that rest of a rail corridor is searched this far either side,
                                       # since the scene's rail (OpenHistoricalMap at z13) can lie 25 m off the
                                       # tracks (TERRAIN_MATCH_M)
TERRAIN_RAIL_REACH_M = 70.0            # heuristic: a rail line's banks past that band (a yard's fill between two lines, a
                                       # wide embankment) are followed this far from the line, through raised ground
                                       # joined to its dated corridor, and take its date
TERRAIN_RAIL_REACH_OPEN_M = 105.0      # heuristic: ... if narrower than this (a grey opening of this size removes them;
                                       # a bluff or a hill is wider and stays)
TERRAIN_RAIL_REACH_MIN_M = 1.5         # heuristic: ... and standing at least this much over that opened ground
TERRAIN_FEATHER_CELLS = 2              # heuristic: ground drawn at the grade before its date eases into today's over this many cells
TERRAIN_UNDATED_BEFORE = 1830          # heuristic: made ground the scene cannot date (steep banks raised outside any
                                       # dated corridor) is drawn at the surrounding grade before this year: the
                                       # railroads, the waterworks, and the street grading that made most of it
                                       # came after (DESIGN.md 7.1 rule 3)
# Undated pits (quarries, dry docks, dug basins) are drawn filled to the surrounding grade before
# TERRAIN_UNDATED_BEFORE too (DESIGN.md 7.1 rule 3; pipeline/terrain.py closed_pits). A pit is a closed hollow in the
# earliest ground: no path runs from its floor down to today's water or the grid's edge, which a creek's channel always
# has. A ravine closed by a culverted fill is told from a pit by its walls, its depth, and the streams layer:
TERRAIN_PIT_MIN_M = 3.0                # heuristic: the hollow is at least this deep below the level it spills at
TERRAIN_PIT_WALL_SHARE = 0.25          # heuristic: ... at least this share of its cells is as steep as a wall
                                       # (TERRAIN_WALL_MIN_GRADIENT); a ravine's or a field's hollow has almost none
TERRAIN_PIT_DEEP_SHARE = 0.5           # heuristic: ... at least this share of it is TERRAIN_PIT_MIN_M deep (a dug
                                       # floor is deep throughout; the pool behind a fill tapers upstream)
TERRAIN_PIT_STREAM_M = 10.0            # heuristic: ... and no stream of the streams layer runs within this of it
TERRAIN_PIT_STEP_M = 0.5               # the hollows are found by flooding the ground in steps of this height
# A ballpark's bowl below the street (pipeline/sunken_fields.py): the ground is level this far past the backs of its lowest
# seats, one cell, so that the step up to the street falls outside them.  # heuristic
TERRAIN_SUNKEN_FIELD_M = 5.0
# Glass-roofed stairs that the survey saw into: a landmark file and how its parts' names start (pipeline/level_pads.py).
TERRAIN_LEVEL_PADS = [("dilworth-park.geojson", "headhouse")]
TERRAIN_LEVEL_PAD_M = 5.5              # heuristic: the pavement round an outline that takes the level with it: one ground
                                       # cell and a little, since a cell on the edge holds part of the stairwell
# Entrance steps that the survey took for ground: the page draws the ground's height doubled, so a flight 4 m high comes up
# over the columns at its head, and a near model draws the steps itself. Under each outline (longitude, latitude) the ground
# is only ever lowered, to the surface that the pavement round it carries across (pipeline/level_pads.py). The outline takes
# in the building's own ground behind the steps, which the survey fills with a slope up to them.
TERRAIN_STEP_PADS = {
    "the Franklin Institute, 20th Street steps": [[-75.173377, 39.958006], [-75.172453, 39.957889], [-75.172356, 39.958342], [-75.17328, 39.95846]],
    "Memorial Hall, the rear steps": [[-75.209353, 39.979468], [-75.209004, 39.97934], [-75.208724, 39.979785], [-75.209072, 39.979913]],
}
# A building that stands in a river with its deck level with the bank behind: the 5 m grid climbs the bank through its front, so
# the water, which lies on the ground, is drawn up its stone. Under each outline (longitude, latitude), from the river to a few
# metres behind the front, the ground is held at the river's level (pipeline/level_pads.py). The deck covers the rest.
TERRAIN_BANK_PADS = {
    "the Fairmount Water Works, the river fronts": [[-75.183664, 39.965995], [-75.183666, 39.965782], [-75.183585, 39.965795], [-75.183539, 39.965978], [-75.183511, 39.966029], [-75.183684, 39.966666], [-75.183791, 39.966658], [-75.184173, 39.966755], [-75.184208, 39.966678], [-75.183833, 39.966577]],     # heuristic: 4 to 8 m behind the fronts
}
# Buildings over a street (pipeline/over_street.py; data/manual/over_streets.yaml). `clear_m`: the underside over the road
# where nothing measures it - # heuristic, the one height the survey does measure (Fashion District over 9th Street).
# `thin_m`: the least thickness left above it. A building is a station of the El where `el_share` of its outline lies within
# `el_m` of the elevated railway and `min_m2` or more of it over a roadway; where `whole_share` or more is over roadways, all
# of it stands on the structure. `sliver_m`: a strip left on the ground nowhere this wide goes with the raised part. # heuristic
OVER_STREET = {"clear_m": 5.0, "thin_m": 1.0, "el_m": 14.0, "el_share": 0.6, "min_m2": 100.0, "part_m2": 5.0, "small_share": 0.9, "whole_share": 0.6,
               "sliver_m": 2.5, "step_m": 0.25,
               "track_m": 2.6}      # over a railway: the clear way each side of a track's middle, for a train about 3.2 m wide
# The checks of the ground and the buildings on it (pipeline/ground_checks.py): a roof counts as covered from `buried_share` or `buried_m2`,
# away from the water by `shore_m`, and more than `buried_max` of them fail the run; a building is across a street where it
# covers `across_m` of its middle; the painted trees are checked on one survey tile in `tile_every`, up to `bare_max` of them. # heuristic
GROUND_CHECKS = {"buried_share": 0.1, "buried_m2": 60.0, "shore_m": 10.0, "least_roof_m": 1.5, "buried_max": 500, "across_m": 3.0, "tile_every": 24, "bare_max": 0.002, "track_most": 0,
                 "street_most": 30}   # buildings across a street and not listed; the longest are the airport's terminals over their own drives
# Ground over a roof (pipeline/level_pads.py clear_roofs): under a building the bare earth is a slope drawn between the ground on
# its sides, and against an embankment or a hill, with heights doubled, it climbs through the roof.
TERRAIN_ROOF = {
    "exag": 2.0,          # app/src/scene/terrain.ts GROUND_EXAG: what the page multiplies the ground's height by
    "clear_m": 1.5,       # heuristic: the drawn ground stays this far under the roof's height (parts of a roof stand lower than the whole)
    "share": 0.1,         # heuristic: ... where the ground covers this share of a roof or more (GROUND_CHECKS buried_share)
    "area_m2": 60.0,      # heuristic: ... or this much of it, about a row house (GROUND_CHECKS buried_m2)
    "large_m2": 400.0,    # heuristic: from this size the ground inside a building is looked at even where its outline shows no fault
    "sample_m": 2.0,      # ... read at points this far apart
    "piece_share": 0.1,   # heuristic: a measured roof counts as its lowest piece with this share of its area or more
    "reach_m": 5.0,       # heuristic: cells whose centre is this near the outline are held too: one ground cell, since the ground
                          # inside the wall is drawn on the way to the next cell's height
    "line_m": 3.0,        # heuristic: ... but no cell within this of a drawn street's or railway's edge
    "drop_m": 0.5,        # heuristic: ... and none that would take another building's base down by more than this
    "passes": 4,          # the hold is repeated until no ground moves, this often at most: more passes clear no more roofs
}
TERRAIN_AREA_SMOOTH_M = 40.0           # heuristic: an area entry of made_ground_dates.yaml (a hilltop's works) is
                                       # drawn before its date as today's ground smoothed over this many metres
                                       # (the hill kept, its terraces and walls rounded off; its older form is
                                       # not recorded)
TERRAIN_WATER_DROP_M = 0.5             # the ground under water is drawn this far below the water's surface
TERRAIN_CUTS_LIST_MIN_M2 = 2000        # docs/terrain_cuts_to_date.md lists stretches at least this large (all go to the CSV)
# OpenStreetMap bridge and tunnel tags for expressways, ramps, and rail (pipeline/terrain.py profiles; ODbL)
OVERPASS_URL = "https://overpass.private.coffee/api/interpreter"   # overpass-api.de answered 502 (2026-12-07)
OVERPASS_FALLBACK_URLS = ("https://overpass-api.de/api/interpreter",)   # tried in turn when that mirror fails (its
                                                                        # database was missing on 2026-12-08)
OSM_STRUCTURE_HIGHWAYS = ("motorway", "motorway_link", "trunk", "trunk_link")
OSM_STRUCTURE_RAILWAYS = ("rail", "light_rail", "subway", "tram", "narrow_gauge", "disused", "abandoned", "construction")
# Rail yards (pipeline/yards.py, DESIGN.md 7): today's yard, siding, crossover, and spur tracks from OpenStreetMap,
# read from Geofabrik state extracts (Overpass did not answer on 2026-12-09). The extracts belong to another of the
# user's projects (philly-road-pricing, downloaded 2026-09-29/30); `pipeline fetch --only osm_rail_yards` records each
# file's date in MANIFEST.json. Railroad tracks only (`railway` rail or disused): transit yards are not drawn.
OSM_RAIL_EXTRACTS = (_RAW / "osm" / "pennsylvania-latest.osm.pbf",   # Geofabrik; `pipeline fetch --only osm_extracts`
                     _RAW / "osm" / "new-jersey-latest.osm.pbf")
OSM_EXTRACT_URL = "https://download.geofabrik.de/north-america/us/{name}"
YARD_OSM_SERVICES = ("yard", "siding", "crossover", "spur")
YARD_AREA_PAD_M = 40.0          # heuristic: a yard's area (OSM railway land, a box) is padded this much, so a yard's
                                # outer tracks and ladders just past the mapped land still belong to it
YARD_POINT_RADIUS_M = 300.0     # heuristic: a yard given only by its OSM point covers this radius (or the entry's radius_m)
YARD_BLOCK_NEAR_M = 60.0        # heuristic: the inheritance rule reads the blocks within this distance of a track's
                                # midpoint (the nearest block when none is this near)
YARD_TRACK_WIDTH_M = 2.6        # heuristic: a yard track is drawn as wide as its ties are long (8 ft 6 in); a main line
                                # of the `rail` layer, which stands for two tracks, is drawn 5 m wide
YARD_BRIDGE_BANK_M = 15.0       # heuristic: a yard track's bridge is carried this far onto the bank at each end, along the
                                # track it runs on to (pipeline/yard_bridges.py), and lies straight between the two
YARD_BRIDGE_MEET_M = 8.0        # heuristic: an end with no yard track past it takes the height of a railroad line this near
YARD_BRIDGE_STEP_MAX_M = 1.0    # heuristic: a bridge's end farther than this from the height of the ground it meets is a step
YARD_BALLAST_HALF_M = 2.5       # heuristic, illustrative: ballast this far either side of each yard track; at a yard's
                                # usual 13 to 15 ft between track centres the bands join into one bed
# OpenStreetMap bridges of city streets, every class the scene's streets (roads cls 2 to 5) can be: cached apart from the
# structures above in data/raw/osm_street_bridges.json; footways, paths, and service roads are left out, as a footbridge
# beside a street would lift it
OSM_STREET_BRIDGE_HIGHWAYS = ("primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link",
                              "unclassified", "residential", "living_street")
TERRAIN_MATCH_M = {"road": 15.0, "rail": 25.0}   # heuristic: an OSM structure this near a scene line and running its way
                                                 # is on it (rail is wider: the scene's rail is OpenHistoricalMap at z13)
TERRAIN_MATCH_SPLIT_M = 50.0          # heuristic: a line matched to an OSM structure that parts from it, the line going on
VIADUCT_BASE_GRADE = 0.01            # heuristic: how fast a viaduct's raised carrier eases off from a deck it crosses (terrain.base_over_decks)
                                      # with no structure under it while the structure goes on more than this past the
                                      # point, ran beside it (a branch's bridge), and is not on it
TERRAIN_MATCH_ANGLE_DEG = 35.0                   # heuristic: "running its way": directions within this angle
TERRAIN_STRUCTURE_MIN_M = 15.0                   # heuristic: a bridge or tunnel run shorter than this is a junction's noise
TERRAIN_LIVE_YEAR = 2026.0                       # a rail line whose end is after this is in use today ...
TERRAIN_RAIL_MATCH_ANGLE_DEG = 20.0              # heuristic: a rail line's own bridge or tunnel runs within this angle of it: 95% of
                                                 # the scene's matches are within 6 degrees; the bridges that lifted a line they cross lie at 24 and up
TERRAIN_RAILROAD_NOT_ON = ("tram", "subway")     # a railroad (rail kind 1) takes no trolley's or subway's structure (the trolley yard's
                                                 # bridges on South 49th Street, over the West Chester Line at 31 degrees)
TERRAIN_RAIL_GONE = ("abandoned", "disused")     # ... and takes no OSM structure of these railway values (no trains run)
TERRAIN_RAIL_OWN_M = 4.0                         # heuristic: nor a bridge this much farther off than running track that OSM
                                                 # has at grade: the bridge carries the track beside it
RAIL_NOT_RAISED_OVER_M = 3.0                     # raised: as the app builds a structure (elevated.ts RAISED_M)
RAIL_NOT_RAISED_MIN_M = 15.0                     # heuristic: the shortest raised stretch over its own at-grade track the rail check lists
TERRAIN_RAIL_END_GRADE = 0.022                   # a rail line comes up to a higher neighbour at this grade, not a step
                                                 # (ease_ends): the 2.2% the US Congress set for subsidised railroads, the
                                                 # ruling grade of many main lines (https://en.wikipedia.org/wiki/Ruling_gradient)
TERRAIN_RAIL_END_JUMP_M = 0.5                    # heuristic: ... where its height jumps more than this over that grade
TERRAIN_STREET_TUNNEL_TOE = (20.0, 0.1)          # heuristic: OSM ends a tunnel part way up its bank: its floor starts from
                                                 # the bank's foot, out along the street while the ground falls more
                                                 # steeply than the second number, up to the first in metres
TERRAIN_STREET_TUNNEL_COVER_M = 2.0              # heuristic: a city street in its own OSM tunnel (osm_street_tunnels.json)
                                                 # runs on a floor straight between its mouths, drawn under the ground where
                                                 # the ground stands this far over the floor, in the open elsewhere
                                                 # (terrain.street_tunnel_floor)
TERRAIN_BRIDGE_CLEAR_M = {"road": 5.5, "rail": 6.5}   # heuristic: a deck stands at least this far over the ground under it
                                                      # (per bridge crossed below: deck_levels), reached over TERRAIN_RAMP_M from each end
TERRAIN_TUNNEL_DEPTH_M = 8.0                     # heuristic: a tunnel runs at least this far under the ground, reached
                                                 # over TERRAIN_RAMP_M from each portal (it is drawn under the ground)
TERRAIN_RAMP_M = 100.0
TERRAIN_CROSS_MARGIN_M = 2.0                     # heuristic: a deck stands at its full clearance this far past the edge of a
                                                 # line it crosses near its end (terrain.crossed_reach): no deck reaches the
                                                 # ground over a carriageway (Woodhaven Road over Roosevelt Boulevard)
TERRAIN_PATH_STEP_M = 10.0                       # heuristic: expressways, ramps, and rail are followed every 10 m
TERRAIN_BRIDGE_MAX_M = 200.0                     # heuristic, where OSM has no bridge: a dip under the line narrower
                                                 # than this is a bridge (a street under it)
TERRAIN_TUNNEL_MAX_M = 300.0                     # heuristic, where OSM has no tunnel: a rise over the line narrower than
                                                 # this is a tunnel or a cap over it
TERRAIN_SEPARATION_MIN_M = 1.5
# heuristic: which bridges' approach fills the dip rule's cut test reads as no rise (pipeline/terrain.py ground_seen;
# docs/terrain.md 5): "river", the river bridges' (TERRAIN_RIVER_BRIDGE_CLEARANCE_FT), or "all", every bridge a line is on
TERRAIN_APPROACH_FILL_BRIDGES = "river"
UNDERPASS = {                        # pipeline/underpasses.py: a city street under a railroad's embankment
    "bank_m": 1.5,                   # heuristic: the ground over a street at a railroad bridge is a bank this far over its floor
    "reach_m": 80.0,                 # heuristic: ... the street's own ground is looked for this far each side of the bridge
    "near_m": 12.0,                  # heuristic: ... and the bank's top this near it
    "bank_max_m": 110.0,             # heuristic: a longer rise is a hill
    "grades": (0.12, 0.08, 0.05, 0.02),   # heuristic: the street's floor through the bank is no steeper than the first of
                                     # these that leaves ...
    "clear_m": 4.3,                  # heuristic: ... this much under the bank's top
    "open_m": 0.2,                   # heuristic: the bank ends where the ground is this near the floor
    "own_m": 6.0,                    # heuristic: a street with its own bridge or tunnel this near the crossing is left alone
    "walk_m": 3.0,                   # heuristic: a sidewalk's width where the roads layer has none
    "edge_m": 1.0,                   # heuristic: the opening's edge beyond the sidewalk
}
# Raised rail runs with their own dates (data/manual/raised_rail_dates.yaml; pipeline/terrain.py raised_runs): a run is a
# stretch of a rail profile more than TERRAIN_RAISED_RUN_M over the upper ground for TERRAIN_RAISED_RUN_MIN_M or more,
# the measure the file's runs were found by (reports/grade_audit.md, section 2; scene/elevated.ts RAISED_M). Before
# its entry's start_year it is drawn at grade, out to where the line comes within TERRAIN_RAISED_FOOT_M of the ground.
TERRAIN_RAISED_RUN_M = 3.0
TERRAIN_RAISED_RUN_MIN_M = 15.0
TERRAIN_RAISED_FOOT_M = 0.5                      # heuristic: the foot of a raised run's ramps
# City streets (roads cls 2 to 5) get a profile where they cross a bridge (pipeline/terrain.py profiles): an OSM bridge
# of a street (osm_street_bridges.json) or of an expressway the street runs on; its deck runs straight between the
# ground at its two ends, never under the ground, and adds no height of its own (it spans; DESIGN.md 7.1). Where OSM is
# silent (docs/terrain.md, "City streets on a bridge": the long bridges, such as the Walnut Street Bridge's 730 m in
# four ways, are tagged in OSM, while a window of 800 m and 3 m flags a few hundred streets in rolling ground and creek
# valleys):
TERRAIN_STREET_BRIDGE_MAX_M = 200.0   # heuristic: a dip under a street narrower than this is a bridge, if it is
TERRAIN_STREET_DIP_MIN_M = 5.0        # heuristic: ... at least this deep under the line between its rims, and
TERRAIN_STREET_BANK_GRADE = 0.25      # heuristic: ... with a bank under it steeper than this (10 m apart along the
                                      # street), where a street that goes down into a valley keeps to a street's grade
TERRAIN_STREET_JOIN_DEG = 30.0        # heuristic: centerline segments are read as one street across a joint that turns
                                      # less than this, so a bridge split into several segments is seen whole
TERRAIN_STREET_SNAP_M = 2.5           # heuristic: ... and ends this near each other are one joint (the centerline leaves
                                      # gaps of a metre or two: Market Street's, mid-river)
TERRAIN_STREET_CHORD_M = 0.5          # heuristic: a city street is followed every 10 m by the profiles where the ground
                                      # rises this far over the straight line between two of its vertices; it is draped
                                      # at its vertices, and the ground, drawn at twice its height, would hide it (a
                                      # long segment over a hill: N 48th Street from Market to Haverford)
TERRAIN_STREET_MATCH_M = 8.0          # heuristic: a city street is on an OSM bridge when its centerline lies this near
                                      # the bridge's way, or between two ways of the same bridge (a divided deck) within
                                      # TERRAIN_MATCH_M; a street beside the bridge, outside both, stays on the ground
# A bridge is carried out to the tops of the banks it crosses (pipeline/terrain.py bank_rims): OSM often tags only the
# main spans (Roosevelt Boulevard over the Pennypack: 84 m tagged, the valley's sides under the deck another ~50 m each
# side), and the bare earth leaves the deck out, so ground that climbs away from a bridge's end more steeply than any
# street or track is a valley's side under the deck. The same walk finds a street dip's rims where the highest ground
# within TERRAIN_STREET_BRIDGE_MAX_M lies further off, on a street that climbs on past the bridge.
TERRAIN_BANK_RIM_GRADE = 0.15         # heuristic: ground rising this steeply (per 10 m step) is a bank, not a road
TERRAIN_BANK_RIM_MAX_M = 150.0        # heuristic: a bank is followed at most this far from the bridge's end
TERRAIN_BANK_RIM_KINDS = ("road", "street", "rail")   # the OSM bridges carried to their banks (not the river bridges)
TERRAIN_STREET_END_M = 60.0           # heuristic: a street end that meets another street's deck from below begins on the
TERRAIN_STREET_END_LOW_M = 1.0        # heuristic: ... deck where its own ground comes this near the deck within this far
# A city street's span is set on the deck the City's 2025 LiDAR measured (class 17; tools/make_street_decks.py), where
# its tiles are fetched: the deck heights within TERRAIN_DECK_RADIUS_M of each sample, carried straight from the first
# and last of them to the span's ends. A deck the street reaches from its ends at no more than TERRAIN_DECK_GRADE is its
# own; a steeper one is a higher bridge over it (an expressway), and the span is left as the rule draws it.
TERRAIN_DECK_RADIUS_M = 3.0           # deck cells within this of a sample are its deck
TERRAIN_RIVER_DECK_RADIUS_M = 6.0     # heuristic: ... and within this of a river bridge's spine, whose roadways lie each side of it
TERRAIN_RIVER_DECK_BESIDE_M = 25.0    # heuristic: a line within this of the spine is on its deck; one further out is a ramp
TERRAIN_DECK_OUTLIER_M = 2.0          # heuristic: a sample's deck this far off the median of its 5 neighbours' is dropped
TERRAIN_JOINT_STEP_M = 1.0           # the validator warns where two road lines meet end to end this far apart in height
# heuristic: a road a fork moved aside takes the ground under its new line in full where it lies on the ground, and less the
# higher it stands, down to none this far over it (or under it, in a cut): there it keeps its deck's height
TERRAIN_CARRY_CLEAR_M = 1.0
TERRAIN_CARRY_MOST_M = 0.5            # heuristic: a change of more than this, over so short a move, is a wall beside the road: it takes none
TERRAIN_DECK_GRADE = 0.12             # heuristic: the steepest climb from a span's end to its measured deck
TERRAIN_DECK_FOLLOW_GRADE = 0.06       # heuristic: an expressway's or a ramp's deck changes by at most this grade (deck_own)
TERRAIN_DECK_FOLLOW_M = 0.5           # heuristic: ... plus this, from one sample to the next
TERRAIN_DECK_GAP_M = 30.0             # heuristic: deck points further apart than this along an expressway or a ramp are separate groups
TERRAIN_DECK_CUT_BESIDE_M = (10.0, 40.0)   # heuristic: an expressway or a ramp lies in a cut where the highest ground this
                                      # far out on each side stands TERRAIN_DECK_OVER_M or more over the ground under it; a
                                      # group of deck points wholly over it there is a street's bridge over the cut, not its
                                      # own deck (deck_over_cut; the cross streets over I-676's trench)
TERRAIN_DECK_REACH_M = 30.0           # heuristic: a span's end steps out this far at most over ground that stays under the
                                      # deck's grade line (a dip under the approach: a river wall, a track beside the bank)
TERRAIN_DECK_BUMP_M = 100.0           # heuristic: deck heights that jump TERRAIN_DECK_OVER_M or more over the street's
                                      # deck on both sides, for no longer than this, are a structure over it, and dropped
# A city street matched to an expressway's or a ramp's bridge (it runs within TERRAIN_STREET_MATCH_M of it, its way) is
# beside it, not on it, where the survey's fetched tiles show no deck under the street, and under it where the deck
# stands well over the street and the ground beside it while the street keeps to its own level: it is drawn on the
# ground (pipeline/terrain.py street_off_road_bridge)
TERRAIN_DECK_MIN_SHARE = 0.5          # heuristic: a street on a bridge has deck points at no fewer than this share of its
                                      # samples there
TERRAIN_DECK_OVER_M = 4.0             # heuristic: a deck this far over the street and the ground beside it is over it
TERRAIN_DECK_PIECE_MAX_M = 60.0      # heuristic: a street piece matched to a bridge its whole length and no longer than
                                      # this is tested against the ground at its own ends (street_off_road_bridge); a
                                      # longer one may be an approach running on from a raised neighbour
TERRAIN_DECK_LEVEL_M = 1.5            # heuristic: a street under a bridge lies no more than this below the ground beside
TERRAIN_RAMP_JOIN_M = 15.0            # heuristic: a ramp (cls 6) whose end lies this near a raised line takes its height
                                      # there, and runs straight to its other end
TERRAIN_RAMP_TOUCH_M = 1.5            # a ramp end this near a line's sample meets it: it takes that line's height, higher
                                      # or lower than its own
# A city street over today's water is on a bridge whatever OSM or the dip rule says (pipeline/terrain.py water_spans):
# each run of its samples in TIGER's area water, with the water on both sides of the street at the run's middle, is
# spanned straight between the tops of its banks (bank_rims). Market Street's river span is tagged in no OSM way and
# its rims lie further apart than TERRAIN_STREET_BRIDGE_MAX_M.
TERRAIN_STREET_WATER_SIDE_M = 15.0    # heuristic: the water lies this far out on both sides of the street (a crossing,
                                      # not a riverside road along the water's edge), or a street_bridges.yaml crossing's
                                      # `at` lies within TERRAIN_STREET_WATER_SEED_M of the run
TERRAIN_STREET_WATER_SEED_M = 60.0
TERRAIN_STREET_WATER_MIN_M = 20.0     # heuristic: a run in the water shorter than this is the water's edge drawn under a street
# Where a ramp (roads cls 6) crosses an expressway or another ramp nearer in height than TERRAIN_BRIDGE_CLEAR_M["road"],
# or runs in a tunnel the dip rule cut under one, one goes over the other (pipeline/terrain.py lift_ramps): the one OSM
# puts on the higher layer there, else the ramp, else the higher ramp. It clears the other by TERRAIN_BRIDGE_CLEAR_M
# ["road"], reached at TERRAIN_DECK_END_GRADE from both sides; a ramp never runs as a tunnel under an expressway without
# an OSM tunnel. OSM's ramp continuations over I-76 at the I-676 interchange are untagged.
TERRAIN_BRIDGE_ALONG_DEG = 30.0       # heuristic: a bridge within this angle of a river bridge beside it is on it; one at a
                                      # wider angle passes under or over it
TERRAIN_RAMP_CROSS_DEG = 20.0         # heuristic: lines that meet at a wider angle than this cross; narrower, they merge
TERRAIN_RAMP_CROSS_END_M = 30.0       # heuristic: a crossing this near either line's end is a junction, left as it is; so
                                      # is one whose lift would reach the line's end (where it meets another line)
# heuristic: an expressway or a ramp comes down from a structure no more steeply than this (pipeline/terrain.py
# ease_ends): along each line, joined across straight joints, where the height steps between two samples the lower side
# is raised to run down from the higher over a ramp, unless the line goes into a tunnel or a cut there. Steeper than the free ends' taper (TERRAIN_BRIDGE_CLEAR_M
# over TERRAIN_RAMP_M) and the river bridges' approach, so those are unchanged.
TERRAIN_DECK_END_GRADE = 0.06
# An expressway or a ramp off the ground needs a reason (terrain.settle_unbridged). # heuristic: a line under_m or more
# beneath it where it crosses holds it up, span_m each side of the crossing; a crossing within end_m of either line's end is a junction;
# two lines under_m apart in height or less where one ends beside the other are one road. A bridge viaduct_m long or
# more, or bare_m with nothing known beneath it, is a viaduct and keeps its height past the climb from its abutments: the City's
# 2025 LiDAR has decks on bridges under 250 m within 1 to 2 m of the least they need, and on longer ones far over it.
TERRAIN_SETTLE = {"under_m": 2.0, "span_m": 20.0, "end_m": 15.0, "viaduct_m": 250.0, "bare_m": 100.0}
TERRAIN_FRONTAGE_MIN_M = 40.0         # heuristic: a city street set at grade beside an expressway's bridge for at least this long
                                      # (terrain.frontage_samples); a shorter run is the street's own approach
TERRAIN_HOLD_TWIN_M = 40.0            # heuristic: ... and the other direction of the same expressway, parallel within this, is held
                                      # to the same level (the City centerline draws each direction as its own line)
TERRAIN_HOLD_LEVEL_M = 1.0            # heuristic: ... except where another road within TERRAIN_HOLD_JOIN_M stands within this of it (a merge)
TERRAIN_HOLD_JOIN_M = 15.0            # heuristic: an expressway viaduct held level (terrain.hold_viaducts) keeps its height within
                                      # this of where another expressway line joins it (an interchange), and is held on each side
TERRAIN_DECK_END_JUMP_M = 1.0          # heuristic: ... where its height jumps more than this (over that grade) between samples
# The Delaware River bridges' navigation clearance, feet above mean high water at the main span (U.S. Coast Pilot 3,
# chapter 6, edition of 6 December 2026, p. 236 and paragraph 286; Tacony-Palmyra closed, also FR Doc. 2013-19356),
# and the Girard Point Bridge's over the Schuylkill, PennDOT's bridge inventory, BRKEY 38530, NAVVC 140 ft
# (https://gis.penndot.pa.gov/gis/rest/services/opendata/pennsylvaniabridges/MapServer/0, queried 2026-12-23);
# their decks peak this high over the water, up TERRAIN_APPROACH_GRADE from the land abutments (pipeline/terrain.py)
TERRAIN_RIVER_BRIDGE_CLEARANCE_FT = {"Benjamin Franklin Bridge": 135, "Walt Whitman Bridge": 150, "Betsy Ross Bridge": 140,
                                     "Tacony-Palmyra Bridge": 50, "Girard Point Bridge": 140}
TERRAIN_DECK_DEPTH_M = 3.0          # heuristic: from the clearance (the span's underside) to the roadway
TERRAIN_APPROACH_GRADE = 0.04       # heuristic: a long bridge's approach climbs at most this steeply from its abutment
SUN_AZIMUTH_DEG = 170.0      # the scene's one sun (DESIGN.md 10.4); must match app/src/scene/palette.ts
SUN_ALTITUDE_DEG = 42.0
RELIEF_SMOOTH_M = 60.0       # heuristic: smoothing so embankments and cuttings disappear (DESIGN.md 7)
RELIEF_EXAGGERATION = 1.5    # heuristic: vertical exaggeration; the city is low and gentle
RELIEF_GAIN = 0.7            # heuristic: overlay opacity per unit of shading off the level
RELIEF_MAX_ALPHA = 0.16      # heuristic: the overlay never covers more than this
# Land cover (DESIGN.md 7, 10.2). Illustrative (DESIGN.md 2, rule 8): a rule, not a record of any field or wood.
LANDCOVER_TIF = _RAW / "epa_landcover" / "phil_42101_landcover_2022.tif"   # in the build inputs (`pipeline fetch --only build_inputs`)
LANDCOVER_CANOPY_CLASSES = (3, 10, 11, 12)   # EnviroAtlas: tree canopy, and canopy over structures, other impervious, roads
LOWLAND_MAX_ELEV_M = 3.0      # heuristic: land this low that touches tidal water is drawn as marsh or meadow (draft)
# Open ground inside the city line (pipeline/open_ground.py): the land cover's classes that are paved (structures,
# other impervious, roads), bare (barren), and those that are green (canopy, scrub, low vegetation); the rest # heuristic: how far the shares are smoothed, how
# steeply a cell leans to the larger, how far the canopy is smoothed (inside the city the land cover is trusted
# to a stand of trees, not only to a hectare of them), and the least land in a cell that speaks for itself. `check_*`: `pipeline validate`'s.
OPEN_GROUND = {"paved_classes": (7, 8, 9), "bare_classes": (6,), "soft_classes": (3, 4, 5, 10, 11, 12), "smooth_cells": 0.6, "steep": 2.0, "wood_smooth_cells": 0.8, "land_min": 0.3,
               # the ground around buildings (`lots`): which side of it is open to the sky or under trees, less roofs and roadways, and
               # the least green patch drawn, about four house lots, so that a row-house block's back yards do not fleck it # heuristic
               "lot_paved": (6, 8, 11), "lot_green": (3, 4, 5), "lot_min_ha": 0.16,
               "check_hard": 0.95, "check_max": 0.02}
GROUND_NEAR_OLD_YEAR = 1904.0   # ground whole before the scene opens (2026) is stored as this one year, about the middle of the years it folds: one value keeps ground_near.png small
GROUND_NEAR_M = 30.0          # heuristic: town ground is drawn within this distance of a standing building (DESIGN.md 7)
WOOD_CANOPY_SHARE = 0.5       # heuristic: a 20 m cell with this much canopy today is woodland that lasts until built
# Woods and neighbourhood crowns are painted only where the City's 2025 LiDAR still finds trees (land.py `treeless`): a
# cell the survey covers for `covered` of its area or more, with trees on less than `trees` of the ground within `reach_m`
# of it, in a patch of `patch_ha` or more, has none. The survey was flown leaf-off and finds a crown as a net of branches, so the share is low.
CANOPY_SURVEY = {"covered": 0.9, "trees": 0.05, "reach_m": 15.0, "patch_ha": 0.25}   # heuristic
CANOPY_NEAR_CELL_M = 10.0    # neighbourhood canopy (illustrative; DESIGN.md 7, Trees): cells of the canopy-share grid
CANOPY_NEAR_TILE = 10         # the app draws the canopy over tiles of this many cells that hold any (100 m)
CANOPY_NEAR_YEARS = (1960, 2015)   # heuristic: each neighbourhood crown appears in a year spread over this window by
                             # hash (the tree inventory has no planting dates), and never before town ground there
CANOPY_NEAR_GROW_YEARS = 15  # heuristic: a crown grows to full size over this many years
# The park map (pipeline/park_map.py; DESIGN.md 7, Parks): trees from the 2025 LiDAR, the ground from the land cover,
# fields and courts from OSM, inside today's parks, baked into a texture atlas for the park shader.
PARK_MAP_CELL_M = 2.0         # the map's cell: a 3 m path is a cell or two, a tennis court about 6 by 12
PARK_MAP_TILE_CELLS = 32      # cells per atlas tile edge (64 m; smaller tiles waste less atlas on a park's edge)
PARK_MAP_PAD_CELLS = 1        # each tile is stored with a cell of its neighbours round it, so the GPU's filter never
                              # reads another tile
PARK_MAP_COARSE = 4           # a second atlas holds the map at this many cells to one (8 m), for views where a cell
                              # is under a pixel (the level-of-detail rule, DESIGN.md 10.1), padded by one of its cells
PARK_MAP_ATLAS_COLS = 120     # tiles per atlas row
PARK_TREE_MIN_M = 3.0         # heuristic: high vegetation this far above the ground is a tree (EnviroAtlas's canopy
                              # class is woody vegetation over about 3 m)
PARK_TREE_CLOSE_CELLS = 1     # heuristic: a leaf-off crown's holes this many 1 m cells across are closed
PARK_TOWER_NEAR_CELLS = 2     # heuristic: tree cells within this many metres of a roof cell, and taller than
PARK_TOWER_MIN_M = 25.0       # this, are points on a tower's face (reports/tree_heights.md), not trees
PARK_GAP_BLOCK_M = 32         # treetops_mask.png's cell (m): the 3D trees' ground is marked surveyed or not per block
PARK_GAP_COARSE_M = 4         # a survey gap is the largest empty rectangle of a tile, found on cells this wide
PARK_GAP_MIN_M = 100.0        # heuristic: ... at least this long and wide, or reaching three of the tile's edges, and
PARK_GAP_CONTACT_MIN = 0.30   # heuristic: with points in at least this share of the cells along each inner side: a short
                              # file ends in a ruled line, cleared ground in a ragged one (reports/park_map.md)
PARK_CODES = {"field": 0, "lawn": 85, "paved": 170, "court": 255}   # the ground's code: neighbours on this line mix
PARK_COURT_SPORTS = ("tennis", "basketball", "pickleball", "four_square", "roller_hockey", "american_handball",
                     "handball", "volleyball", "padel", "shuffleboard", "skateboard", "gaga", "hockey", "bocce",
                     "netball", "futsal", "running", "athletics")   # played on a hard surface (or a track's)
PARK_HARD_SURFACES = ("asphalt", "concrete", "acrylic", "paved", "tartan", "rubber", "clay", "paving_stones")
PARK_MEASURED_FROM = 2005     # heuristic: the park map is drawn in full from this year; before it, groves by rule
PARK_MEASURED_BLEND_YEARS = 10   # and the two are blended over this many years before it (DESIGN.md 7, Parks)
PARK_MAP_SITES = {            # the report's check sites: name -> regex on official_name
    "Rittenhouse Square": r"^Rittenhouse Square", "Washington Square": r"^Washington Square",
    "Franklin Square": r"^Franklin Square", "Logan Square": r"^Logan Square|^Logan Circle",
    "Hunting Park Recreation Center": r"^Hunting Park Rec", "Vare Recreation Center": r"Vare Rec",
    "Markward Playground": r"Markward", "Lawncrest Recreation Center": r"^Lawncrest Rec",
}
# Paths and structures inside today's parks (pipeline/park_paths.py; DESIGN.md 7, Parks): OpenStreetMap's lines,
# areas, and points, drawn as their own layers over the park map at their real lines and widths.
PARK_PATH_HIGHWAYS = ("footway", "path", "cycleway", "bridleway", "track", "steps", "pedestrian", "service")
# Footbridges, stairs, and boardwalks (pipeline/footbridges.py). # heuristic, all but the start year: no source gives
# a footbridge's clearance where the LiDAR has no deck points; a walk over a street or a railway clears it by about
# this, and a stair or ramp reaches its deck over about this much.
FOOTBRIDGE = {
    "clear_m": 5.0,          # heuristic: the deck over the ground under it, where the LiDAR does not measure it
    "ramp_m": 20.0,          # heuristic: ... reached over this from an abutment (an end no other bridged way meets)
    "step_m": 5.0,           # samples along a bridge
    "along_street_m": 8.0,   # heuristic: a way this near a road line for half its length is that street's sidewalk
    "min_len_m": 8.0,        # shorter bridged ways are a culvert's width: left out
    "join_m": 3.0,           # heuristic: a bridge's end this near another bridged way meets it (no abutment)
    "on_deck_m": 5.0,        # heuristic: ... and this near a landmark bridge's own deck line, on that deck
    "deck_share": 0.3,       # heuristic: the LiDAR deck is used where at least this share of the samples have points
    "on_bridge_m": 20.0,     # heuristic: a walk this near a named river bridge's line for half its length is on that bridge
    "start_year": 2026.30 - SCENE_FADE_YEARS,   # OSM's data date (the extract's header, 2026-04-18) less the fade
}
PARK_PATH_WIDTH_M = {         # heuristic: a way's width where OSM gives none (a measured `width` tag wins). A park
    "footway": 2.5, "path": 2.0, "cycleway": 3.0, "bridleway": 3.0,   # walk is mostly 2 to 3 m; Forbidden Drive, a
    "track": 4.0, "steps": 2.5, "pedestrian": 5.0, "service": 4.0,    # track, about 4 to 5 m; a park drive or
    "parking_aisle": 6.0,                                              # parking aisle a lane or two
}
PARK_PATH_EARTH_DEFAULT = ("path", "track", "bridleway")   # heuristic: an untagged way of these kinds is an earth
                              # or gravel trail (the Wissahickon's), any other untagged way paved
PARK_PATH_WIDTH_RANGE_M = (1.0, 12.0)   # a `width` tag outside this is a typo (feet, or the whole plaza) and is not used
PARK_PATH_SKIP_FOOTWAY = ("sidewalk", "crossing", "traffic_island", "access_aisle")   # along or across streets: the
                              # street layers draw those (the sidewalk band, the carriageway), not the park
PARK_FEATURE_NEAR_M = 2.0     # areas and points this near a park property count as inside it
PARK_POINT_FOUNTAIN_M = 3.0   # heuristic: the radius of a fountain mapped only as a point
PARK_MONUMENT_AREA_MAX_M2 = 400.0   # heuristic: a monument or memorial outline larger than this is its grounds (a memorial
                              # grove, a plaza with a statue), drawn as what OSM says it is otherwise, not as stone
PARK_MONUMENT_M = 2.5         # heuristic: a monument or memorial is marked by a stone disc this wide (m, across)
CAMPUS_PATHS = {              # paths, plazas, and lawns outside parks (pipeline/campus_paths.py; docs/design/network.md)
    "highways": ("footway", "path", "cycleway", "bridleway", "steps", "pedestrian"),   # not service roads or tracks
    "street_pad_m": 1.0,      # heuristic: a way this far past a street's drawn band (roadway + sidewalk) is the street's
    "sidewalk_near_m": 6.0,   # heuristic: a piece with `sidewalk_share` of its length within this of a street's band is
    "sidewalk_share": 0.75,   # an untagged sidewalk (reports/campus_paths.md counts what this leaves out)
    "min_piece_m": 2.0,       # shorter pieces left by the cuts are dropped
    "skip_memorial": ("plaque", "blue_plaque", "bench", "ghost_bike", "stolperstein", "staircase"),   # not a stone
    "lawn_grounds": ("hospital", "university", "school", "religious", "institutional", "park"),   # campus_paths.GROUND_KINDS
    "lawn_classes": (3, 4, 5),   # EnviroAtlas: tree canopy over ground, scrub, low vegetation (not canopy over paving)
    "lawn_cell_m": 2,         # the lawn's grid (a cell is lawn where half its 1 m cells are)
    "lawn_min_m2": 40.0,      # heuristic: smaller lawn patches (a tree pit, a verge) are dropped
    "sand_sports": ("beachvolleyball", "horseshoes", "equestrian"),   # OSM sports played on sand or bare dirt
    "sand_max_m2": 3000.0,    # heuristic: a larger pitch tagged `surface=sand` is a ball field named for its infield
    "track_m": 9.0,           # heuristic: a running track's lanes, seven or eight of 1.2 m
    "track_middle_m2": 2000.0,   # heuristic: more than this left inside the lanes is a filled oval's middle
    "pitch_min_m2": 10.0,     # smaller pieces left by the cuts are dropped
    "lawn_simplify_m": 1.5,   # about the grid's stair step; the lawn is most of the layer's triangles
    "start_year": 2026.30 - SCENE_FADE_YEARS,   # OSM's data date (the extract's header, 2026-04-18) less the fade
    "report_campuses": ("University of Pennsylvania", "Drexel University", "Temple University",
                        "Thomas Jefferson University", "Children's Hospital of Philadelphia", "Pennsylvania Hospital",
                        "Saint Joseph's University", "La Salle University", "The Navy Yard"),
}
GROUND_DRIVES = {             # the city's alleys and private drives (pipeline/ground_drives.py)
    "grounds": ("hospital", "university", "school", "religious", "institutional", "commercial",   # campus_paths.GROUND_KINDS
                "residential", "industrial", "none"),   # "none": no OSM area, most of the city. Not the parks, cemeteries, or airports: other layers'
    "station_m": 150.0,       # heuristic: a drive this near a big station's stop is the station's, whatever its ground
    "station_names": ("Transportation Center", "Transit Center", "Drexel Station at 30th", "30th Street Station", "Gray 30th", "North Philadelphia"),   # in SEPTA's stop names
    "services": ("", "alley", "drive-through", "bus", "busway"),   # OSM `service`: not parking aisles (the lots) or driveways to one door
    "unpaved": ("unpaved", "gravel", "fine_gravel", "compacted", "dirt", "ground", "earth", "grass", "sand", "pebblestone", "woodchips"),
    "width_m": 6.0, "width_range_m": (3.5, 8.0),   # heuristic: where the photo does not show it, and what it may be
    "alley_width_m": 3.5, "alley_width_range_m": (2.4, 6.0),   # heuristic: an alley's, where the land cover shows no road, and what it may be
    "shift_m": 2.5,           # heuristic: how far an alley's line may lie off its road, and be moved to run clear of a building
    "cell_m": 300.0,          # the drives are stored by cells of this size
    "min_m": 20.0, "piece_m": 8.0,   # heuristic: a way with less than this left by the cuts is a stub, and so is a piece of a longer one
    "wall_m": 0.5,            # heuristic: a drive stays this far from a wall, narrowed to `narrow_m` at the least, or is cut
    "narrow_m": 3.0, "alley_wall_m": 0.3,   # heuristic: and the middle of an alley this far
    "join_m": 4.0,            # heuristic: how far an end runs on under the lot or the sidewalk it meets
    "low": 5, "low_max": 0.3,   # EPA's land cover class of low vegetation; heuristic: a line with more of it than this is no paved drive by the photo alone
    "road": (9, 12), "hard": (8, 9, 11, 12), "hard_share": 0.8,   # its roads, and with them other paving, canopy over them too;
                              # heuristic: an alley on `hard` for this share is paved whatever the photo shows (shadow, tan concrete)
    "grey_near": 0.6,         # heuristic: a drive on `hard` is paved if the photo shows shadow, or grey along this share of it: the land cover is from 2022
    "shade": 45.0, "lit_share": 0.33,   # heuristic: darker than this (of 255) is shadow, which shows nothing; this share must be lit
    "trim_share": 0.7,        # heuristic: a drive with a wall by its edge is cut there if this share of it is left, and else narrowed
    "grey": 0.235, "grey_share": 0.7,   # paving on the 2025 photo: red less blue, over brightness, is under `grey` (it parts the drawn
                              # streets and lots from the lawns best, about nine in ten of each); heuristic: along this share of the line
}
PLAZA_WALK_NEAR_M = 2.0       # heuristic: an OSM walk this near a traced plaza's paving along four fifths of its length is that paving
PLAZA_SURFACES_FROM = 2025.0 - SCENE_FADE_YEARS   # data/manual/plaza_surfaces.geojson: the photos' year less the fade
PARK_POND_MAX_M2 = 40000.0    # natural=water inside a park smaller than this is a pond the park draws; TIGER's water
                              # layer draws the larger ones
# The look of meadow, marsh, and cleared ground (pipeline/park_ground.py). # heuristic, all of it: how loose an edge is, and how strong a patch
PARK_GROUND = {
    "round_m": 6.0, "step_m": 7.0, "wander_m": 3.5, "wander_len_m": (64.0, 27.0),   # the outline: corners rounded, then moved by up to this over these lengths
    "fade_m": (0.0, 3.5, 7.0, 11.0),       # the tone comes in at these depths, the last at full strength
    "patch_field_m2": 3000.0, "patch_cell_m": 3.0, "patch_smooth_m": 6.0,   # a smaller field keeps one tone; the photo is read each 3 m and smoothed
    "patch_sd": 0.6, "patch_min_m2": 150.0,   # a patch is this many spreads from the field's mean (twice that is drawn twice)
    "bank_m": (3.5, 1.6),                 # the wet edge of a marsh's channels
}
# What the City's 2025 aerial photo gives of parks (pipeline/park_photo.py; reports/park_photo.md has the checks)
PARK_PHOTO = {
    "year": 2025,
    "walk_kinds": ("footway", "path", "cycleway", "pedestrian"),   # not steps, or roads, which have their cars on them
    "walk_min_m": 36.0,       # a shorter walk is mostly its junctions
    "walk_range_m": (1.25, 8.0), "walk_off_m": 3.0,   # the strip's widths, and how far it may lie off the mapped line
    "walk_score": 2.5,        # heuristic: chosen on the first hand-measured sample, checked on the second
    # fitted on the City's tree inventory (tools/park_photo_check.py fit): mean, spread, and weight of crown_colours' four
    "evergreen": {"mean": (-0.10660000145435333, 0.10809999704360962, 0.02930000051856041, 4.686200141906738), "sd": (0.06920000165700912, 0.16220000386238098, 0.10409999638795853, 0.3702999949455261),
                  "weight": (0.276, 1.592, 0.289, -1.295), "cut": 4.394},
}
# The kinds of the measured trees (pipeline/tree_kinds.py; reports/tree_kinds.md)
TREE_INVENTORY = _RAW / "tree_inventory.geojson"   # `pipeline fetch --only tree_inventory`
TREE_KIND_MATCH = {"match_m": 3.0,        # heuristic: see the report's table of matches against chance
                   "thin": (4.0, 14.0),   # heuristic: a trunk of 4 in or less is not under a top over 14 m,
                   "thick": (20.0, 7.0)}  # and one of 20 in or more is not under a top below 7 m
TREE_KIND_SITES = {"Rittenhouse Square": r"^Rittenhouse Square", "Washington Square": r"^Washington Square",
                   "FDR Park": r"\(FDR\) Park", "Markward Playground": r"Markward", "Hunting Park": r"^Hunting Park",
                   "Wissahickon Valley Park": r"^Wissahickon Valley", "West Fairmount Park": r"^West Fairmount|^Fairmount Park West",
                   "Pennypack Park": r"^Pennypack Park"}
# Park furniture against the drawn walks (pipeline/park_seats.py). # heuristic, every value: phone and traced points lie a few
# metres off their walk (reports/park_furniture.md has the distances), and a bench is 1.8 m by 0.5 m.
PARK_FURNITURE = {
    "nudge_m": {"bench": 5.0, "lamp": 4.0, "picnic_table": 1.4},   # from the paving's edge: this near, it belongs to the walk
    "nudge_tagged_m": 2.5,                                          # as much for a bench whose mapper also gave its direction
    "off_m": {"bench": 0.55, "lamp": 0.45, "picnic_table": 1.4},    # its middle, off the edge of a walk
    "inside_m": {"bench": 0.6, "lamp": 0.6, "picnic_table": 1.4},   # its middle, inside the edge of wide paving
    "gap_m": {"bench": 2.2, "lamp": 1.0, "picnic_table": 2.4},      # between two of a kind
    "wide_m": 5.0,                                                  # paving this deep behind its edge is a plaza, not a walk
    "watch_m": 20.0}                                                # a bench by no walk faces a play area, court, field, or way this near
PARK_GARDEN_MAX_M2 = 2500.0   # heuristic: a garden larger than this is a whole garden with its lawns and walks, not a planting bed
PARK_EA_PAVED_ROAD_M = 12.0   # land-cover paving within this of a drawn road's edge is the road's verge or a shadow
                              # of the road on the 1 m photo (`bridge-girard-connecting`), not park paving: drawn as lawn
PARK_EA_PAVED_MIN_M2 = 300.0  # heuristic: land-cover paving that OSM does not map is kept only in patches at least
PARK_EA_PAVED_OSM_M = 4.0     # this large, and is dropped this near an OSM path (the path is drawn at its own width)
# Single trees from the 2025 LiDAR (pipeline/treetops.py; DESIGN.md 7, Trees), drawn in 3D near the camera
TREETOP_TREE_MIN_M = 3.0      # heuristic: a cell is a tree cell from this height (the park map's PARK_TREE_MIN_M)
TREETOP_SMOOTH_M = 1.0        # heuristic: the leaf-off height grid is closed over a cell and smoothed by this sigma (m)
TREETOP_WALL_CELLS = 1       # heuristic: tree cells this near a roof cell are not used to find tops (facade points)
TREETOP_MIN_M = 4.0           # heuristic: a top lower than this is a shrub or a young tree the 1 m grid cannot split
TREETOP_WINDOWS = ((2, 0.0, 8.0), (3, 8.0, 15.0), (4, 15.0, 25.0), (5, 25.0, 99.0))   # heuristic: (radius in m,
                              # from, to height in m): a top is the highest point within the radius; taller trees have
                              # wider crowns, so their tops lie farther apart (Popescu and Wynne 2004 use a window that
                              # grows with height)
TREETOP_CROWN_MAX_M = 10.0    # heuristic: a tree cell farther than this from every top belongs to none
TREETOP_CROWN_EDGE = 0.35     # heuristic: ... and one lower than this share of its top's height is not its crown
TREETOP_CROWN_RANGE_M = (2.0, 18.0)   # heuristic: crown widths are held to this range
TREETOP_CROWN_PER_H = 1.2     # heuristic: ... and to this many times the tree's height
# Tops that are not trees (pipeline/treetops.py, `_not_crowns`, `_beside_tower`; reports/treetops.md). The survey classes
# some returns off overhead wires, poles, crane masts and jibs, and tower faces as high vegetation; a top found on one
# stood as a tree tens of metres tall and two or three wide. A crown's top has branches round it: in the 2025 grid the
# 3 m disc round a real top is mostly at half its height or more (median share 1.0 for tops of 25 m or more; under 0.35
# for 0.1% of tops with crowns 10 m or wider), while a wire, a pole, or a wall's edge fills a line or a few cells.
TREETOP_SLIVER_MIN_M = 15.0   # heuristic: a top this high or higher is not a tree when its crown is more than
TREETOP_SLIVER_RATIO = 4.0    # this many times narrower than its height and
TREETOP_SLIVER_FILL = 0.35    # less than this share of the TREETOP_SLIVER_DISC_M disc round it stands at least
TREETOP_SLIVER_SHARE = 0.5    # this share of its height (raw grid)
TREETOP_SLIVER_DISC_M = 3     # (radius in 1 m cells)
TREETOP_THIN_MIN_M = 15.0     # heuristic: a top this high whose crown is more than TREETOP_THIN_RATIO times narrower
TREETOP_THIN_RATIO = 6.0      # than its height is not a tree whatever is round it (crane masts, tower corners)
TREETOP_TOWER_REACH_M = 12.0  # heuristic: a top of PARK_TOWER_MIN_M or more with a crown more than TREETOP_TOWER_RATIO
TREETOP_TOWER_RATIO = 3.0     # times narrower than its height, within this of a scene building standing in
TREETOP_TOWER_BELOW_M = 2.0   # TREETOP_ROAD_YEAR at least as tall as the top less this, is a point on its face: the
                              # survey's roof grid misses many glass towers, which the park map's tower rule relies on
TREETOP_POS_STEP_M = 0.01     # positions in the app's file, in steps of this from their 256 m tile's corner
# Trees out of the roadway (pipeline/treetops.py, _on_roadway; reports/treetops_roadway.md). A top is the crown's high
# point, which often leans over the street, so the trunk drawn under it stood in the carriageway.
TREETOP_ROAD_YEAR = 2026      # the drawn roads (roads layer) standing in this year are the roadway
TREETOP_STRUCT_NEAR_M = 8.0   # heuristic: a top in the roadway this near an elevated railway, a bridge, or a viaduct
                              # (OSM, and the scene's elevated rail) is the structure's face or deck, classed as
                              # vegetation, not a tree: dropped
TREETOP_DECK_EDGE_M = 3.0     # heuristic: a top this far or less outside the deck of a bridge or viaduct that carries a road, with no
                              # canopy in the land cover, is the deck's parapet, a light, or a sign
TREETOP_DECK_NARROW_M = 6.0   # heuristic: ... and up to this far outside it, where the real deck is wider than the drawn one, if the top is
TREETOP_DECK_NARROW_MIN_M = 8.0      # at least this high and
TREETOP_DECK_NARROW_RATIO = 2.5      # this many times as high as its crown is wide
TREETOP_DECK_ANGLE_DEG = 25.0 # heuristic: a road within this angle of a structure's line is the road it carries
TREETOP_CURB_SNAP_M = 1.5     # heuristic: a top on the City's street pavement (curbs_all fcode 1000) this near the
                              # curb is a curbside crown leaning over the street: its trunk goes behind the curb
TREETOP_CURB_BEHIND_M = 0.5   # heuristic: ... this far behind the curb, on the sidewalk
TREETOP_DEEP_SNAP_M = 4.0     # heuristic: a top deeper on the pavement where the 2022 land cover has canopy
                              # (TREETOP_ROAD_CANOPY_CLASSES) is a crown over the street from a sidewalk tree when the
                              # curb is this near: snapped behind the curb, and dropped deeper (merged crowns' peak
                              # mid-street); where the land cover has open paving (TREETOP_ROAD_OPEN_CLASSES) it is a
                              # wire, pole, or signal arm: dropped. Other land cover (ground, low vegetation) means the
                              # pavement polygon is off there: the top is left to the drawn road bands' rule
TREETOP_ROAD_CANOPY_CLASSES = (3, 10, 11, 12)   # EnviroAtlas canopy classes (LANDCOVER_CANOPY_CLASSES; 12 over roads)
TREETOP_ROAD_OPEN_CLASSES = (6, 7, 8, 9)        # EnviroAtlas barren, structures, other impervious, roads (9)
TREETOP_BAND_PUSH_M = 2.0     # heuristic: a trunk still inside a drawn road band at most this deep is pushed to the
                              # band's edge; deeper it is dropped, as is one the push leaves inside another band
TREETOP_BAND_MARGIN_M = 0.3   # heuristic: ... and set this far outside the band's edge
TREETOP_TRUCK_DECKS = {"convention-center": "truck deck"}   # landmark id: the words in its raised truck decks' part names;
# tops on them are parked trailers, which the 2025 aerial photo shows and the survey classes as vegetation
TREETOP_DECK_STREET_M = 2.0   # heuristic: a top this near the deck's edge and TREETOP_DECK_STREET_RISE_M or more over
TREETOP_DECK_STREET_RISE_M = 4.5   # the deck is a street tree leaning over it, and is kept (a trailer is about 4.1 m high)
TREETOP_ROOF_IN_M = 2.0      # heuristic: a top more than this far inside a building's outline stands on its roof; one nearer the wall
                              # can be a street tree that leans over it, or the outline's own error
TREETOP_PIER_GREEN = (3, 4, 5, 10, 11, 12)   # on a pier's deck a top is a tree where the 2022 land cover has canopy, shrubs, or grass
TREETOP_ROOF_MOST = 100      # `pipeline validate` fails above this many trees on roofs
TREETOP_TRACK_HALF_M = {"rail": 4.0, "yard": 1.8}   # heuristic: a top this near a drawn rail line (half its bed
                              # for two tracks, app palette.ts RAIL_TRACK) or yard track (half its 2.6 m ties, plus a
                              # margin) where the 2022 land cover has no canopy (TREETOP_ROAD_CANOPY_CLASSES) is a
                              # catenary pole, a cross-span, or a parked car, not a tree: dropped (_on_track). Under
                              # canopy it is a tree at the edge of the right-of-way and stays
TREETOP_MOVED_FACADE_M = 0.5  # heuristic: a moved tree's crown reaches at most this far past the nearest building
                              # face standing in TREETOP_ROAD_YEAR (its width held to twice the trunk's distance to the
                              # face plus this), so a crown moved onto a narrow sidewalk does not stand in the houses;
                              # never below TREETOP_CROWN_RANGE_M's low end
WOOD_MIN_PATCH_M = 50.0      # heuristic: canopy share is smoothed over this (about a hectare) so street trees do not count
WOOD_SLOPE_DEG = 12.0         # heuristic: slopes this steep were left wooded (valley sides) until built
WOOD_CLEAR_BY = 1850          # ... and is cleared by this year: in 1850, 85% of farm acres were improved in the counties
                              # next to Philadelphia (PHMC, Pennsylvania Agricultural History Project, 1850 census tables,
                              # Delaware and Montgomery counties; docs/sources.md). The order of clearing is # heuristic.
WOOD_REMNANT_SHARE = 0.15     # woodlots left standing: the unimproved 15% of farm acres in the same tables (an upper
                              # bound: unimproved land also includes waste ground and meadow)
WOOD_RULE_ON = True           # woodland at contact: about 90% of Pennsylvania was forested in 1630 (Penn State, Forest
                              # Stewardship talking points; statewide, no local figure); docs/sources.md
STREAM_TODAY_GAP_M = 15.0    # historic stream pieces this close to today's water are drawn as water already
STREAM_PIECE_M = 60.0        # length of the pieces a buried stream is dated in
STREAM_BLOCK_SEARCH_M = 40.0 # heuristic: a piece ends when a block within this distance is first built
# How a buried stream is drawn (pipeline/stream_net.py). None of it is in the source, which gives lines only.
STREAM_JOIN_M = 2.0          # a line's end this near another line joins it
STREAM_ROUND_M = 8.0         # heuristic: corners are cut off within this distance, so straight digitised runs do not zigzag
STREAM_SIMPLIFY_M = 0.4      # the drawn line is simplified by this much
STREAM_WIDTH_M = (1.5, 7.0)  # heuristic: drawn width at a source, and where STREAM_WIDTH_FULL_KM of stream lies above
STREAM_WIDTH_FULL_KM = 12.0  # heuristic
ARCGIS_LAYERS = {
    "tree_inventory": ("PPR_Tree_Inventory_2022", 0),
    "curbs_all": ("Curbs", 0),
    "streets": ("Street_Centerline", 0),
    "hydro": ("Hydrographic_Features_Poly", 1),
    "parks": ("PPR_Properties", 0),
    "city_limits": ("City_Limits", 0),
    "historic_streams": ("HistoricStreams_Arc", 0),   # PWD, digitised from Ellet 1842 (DESIGN.md 7)
    "planning_districts": ("Planning_Districts", 0),  # the 18 planning districts, for reporting shares by district
    "bike_network": ("Bike_Network", 0),              # bike lanes that take the parking lane (`pipeline streets`)
    "hin": ("high_injury_network_2025", 0),           # Vision Zero High Injury Network, 2019-2023 crashes (S3 plank)
    "hqbn_planned": ("Planned_HQBN_view", 0),         # the City's planned High Quality Bike Network, its 2040 vision (S1)
    "intersection_controls": ("Intersection_Controls", 0),   # signal or stop at each centreline node (road markings)
}
# Indego bike share (`pipeline fetch --only indego`): stations with dock counts (Indego's GeoJSON), the GBFS station
# list, and Indego's station table with go-live dates (linked from rideindego.com/about/data, a dated upload).
INDEGO_FILES = {
    "stations.geojson": "https://bts-status.bicycletransit.workers.dev/phl",
    "station_information.json": "https://gbfs.bcycle.com/1/bcycle_indego/station_information.json",
    "stations.csv": "https://www.rideindego.com/wp-content/uploads/2026/10/indego-stations-2026-10-15.csv",
}
# Where each station is drawn (`pipeline indego`; pipeline/indego.py says how each is used). Most rows are read off the 2025
# aerials (data/manual/indego_rows.csv); these are the plate's size, the fit to the drawn street, and the rule for the rest.
INDEGO = {
    "fetched_year": 2026,       # the feeds' year (data/raw/MANIFEST.json, 5 December 2026)
    # NACTO, Bike Share Station Siting Guide (docs/streets_extensions_plan.md section C, pp. 17-21): the 15-dock standard
    # station is 6 ft x 40 ft, so 40 ft / 15 a dock, and 6 ft deep
    "pitch_m": 40 * FT_TO_M / 15,
    "depth_m": 6 * FT_TO_M,
    "walk_curb_m": 18 * 0.0254,     # the same guide's 18 in from the curb to a station on the walk
    "kiosk_m": 0.9,                 # heuristic: the plate's length past the docks for the kiosk
    "kiosk_at": 0.5,                # heuristic: where in the row a kiosk stands when the photograph does not show it; most that show stand mid-row
    "photo_year": 2025.15,          # heuristic: stations that opened by late February 2025 show in the City's 2025 photographs, later ones do not
    "line_to_middle_m": 0.45,       # heuristic: from the line of docks as read to the plate's middle, toward the bikes
    "grown": 1.4,                   # heuristic: docks for this many times the length that was read are drawn as two rows
    "adrift_m": 2.5,                # heuristic: a row read on a walk or in a plaza, but this far out in the drawn roadway, goes to the nearest curb
    "trunk_m": 0.3,                 # heuristic: from a drawn tree's middle to a plate, or to a dock's own length of it
    "trunk_slide_m": 1.5,           # heuristic: a row that was read moves at most this much more to clear a trunk; past that the docks at the trunk are left out
    "fit_m": 3.0,                   # heuristic: a row that was read moves across its line at most this far to fit the drawn street
    "street_curb_m": 0.15,          # heuristic: a station in the parking lane stands this far off the curb's face
    # heuristic (docs/indego.md): a point this far inside the City's roadway polygon is a
    # station in the parking lane. Nearer the curb, or past the lane's width (8 ft), where the photo shows parked cars,
    # the point is off and the station is on the walk.
    "street_depth_m": (0.5, 8 * FT_TO_M),
    "curbside_m": 7.0,              # heuristic: a point farther than this from a curb is in a plaza or a park
    "slide_m": 30.0,                # heuristic: a row slides along its curb at most this far to clear what it may not cover
    "path_m": 8.0,                  # heuristic: a station in a park runs along a walk this near, as benches face it,
    "wall_m": 4.0,                  # or along a wall this near,
    "path_clear_m": 1.0,            # and stands this far from the walk's middle where it can
    "other_kind_m": 5.0,            # heuristic: a row leaves the side of the curb its point is on only to save this much
    "crosswalk_clear_m": 0.5,       # heuristic: past the painted band's edge
    "wall_clear_m": 0.1,            # heuristic: from a building's outline
}
TIGER_AREAWATER = "https://www2.census.gov/geo/tiger/TIGER2024/AREAWATER/tl_2024_{fips}_areawater.zip"

# NOAA shoreline surveys (T-sheets) for dated water, DESIGN.md section 7. One NSDE download per digitising project
# (each zip carries its project's whole geodatabase). index_year is SURV_DATE from NOAA's T-sheet index
# (https://nsde.ngs.noaa.gov/tsheets/tsheetidx tiles, read 8 Nov 2026); it is used only where the vector lines carry
# no survey date.
NOAA_NSDE = "https://nsde.ngs.noaa.gov/downloads/{sheet}.zip"
SHORELINE_SURVEYS = [
    {"project": "ec7d08", "sheet": "T-01852", "index_year": 1890, "sheets": "T-01852, T-01927 (1889); T-01991 to T-01993 (1890)"},
    {"project": "ec7e06", "sheet": "T-03521", "index_year": 1915, "sheets": "T-03521"},
    {"project": "ph7", "sheet": "T-08748A", "index_year": 1947, "sheets": "T-08747A, T-08748A/B, T-08749A/B (1946 to 1950)"},
    {"project": "cm7707", "sheet": "TP-00241", "index_year": 1976, "sheets": "TP-00239 to TP-00243 (1975 to 1976)"},
]
SHORELINE_TODAY_YEAR = 2024        # TIGER/Line vintage
SHORELINE_MAIN_WATER_KM2 = 0.5     # heuristic: water bodies at least this big are "main rivers"
SHORELINE_TRUST_M = 80            # heuristic: a survey's land is trusted only this close to its drawn shorelines
SHORELINE_EDGE_CODES = [-1000, -9999, 139, 202, 205]  # map edge, user-added arc, correction line; 202 and 205 in
                                   # the 2004-2006 rescue schema (202 runs along the sheet edges; checked 8 Nov 2026)
SHORELINE_EDGE_TOUCH_M = 30        # heuristic: today's water this near a survey's edge or closure line is unmapped, not land
SHORELINE_BAND_M = 300            # heuristic: only this far around the main rivers does the shoreline change
PIER_OPENING_M = 40                # heuristic: land narrower than 2x this, attached to the bank, is a pier or wharf
PIER_MIN_AREA_M2 = 200             # heuristic: smaller slivers are digitising noise
PIER_BLOCK_SEARCH_M = 400          # heuristic: a pier inherits first_built from the nearest block within this
PIER_EARLIEST_YEAR = 1682          # no wharf before the city's founding
# pipeline/city_water.py: the City's hydrography where TIGER has no water and the 2022 land cover agrees that there is
CITY_WATER = {
    "least_m2": 400.0, "least_share": 0.6, "sliver_m": 6.0,      # heuristic: smaller, mostly dry, or narrower pieces are left out
    "join_m": 0.5,                                               # heuristic: a new pond this near a drawn one is the same water
    # pieces that the City's 2025 photos show dry (each looked at, 2026-12-29), by a point inside: two jetties grown over, a stone shore,
    # a wharf with a building, an old bridge's pier, and a field with a puddle
    "dry": [(-75.09248, 39.97819), (-75.07258, 39.98428), (-75.13553, 39.96041), (-75.05837, 40.00526), (-75.16758, 39.89614), (-75.09613, 39.97709)],
    "check_step_m": 10.0, "most_dry_ha": 10.0,                   # `check`: the spacing of its points, and how much agreed water may be drawn as land
}
WATER_GRID_M = 100                 # water is cut on this grid so that shore distance is carried inside wide rivers (DESIGN.md 7)
PARKS_GRID_M = 50                  # heuristic: parks are cut on this grid, so that on the terrain no triangle spans a hill
                                   # (only a polygon's corners lie on the ground; docs/terrain.md)
WATER_DEEP_M = 250                 # shore distance is capped here
WATER_SHORE_M = 12                 # heuristic: the pale band drawn inside the shore; water is cut at this distance from
                                   # it so the band's inner edge is a geometry edge (app palette WATER_SHORE_M must match)
WATER_SLIVER_M2 = 0.05             # pieces of cut water smaller than this are dropped
SHORE_BAND_SIMPLIFY_M = 0.6        # the band's inner edge is simplified by this much before the water is cut
SHORE_LINE_SIMPLIFY_M = 0.4        # the drawn shore line is simplified by this much
SHORE_SEAM_M = 0.5                 # gaps this narrow between cut water pieces are not shores (near shoreline_changes only)
WHARF_MAX_AREA_M2 = 15000          # heuristic: larger pieces that pass the pier test are island edges or fill, not decks
# heuristic: TIGER lakes/ponds (H2030), reservoirs (H2040) and canals (H3020) are taken as man-made, undated features:
# around Philadelphia they are park lakes, reservoirs, quarry ponds and basins. Each inherits first_built of the nearest
# block within STANDING_WATER_BLOCK_SEARCH_M (DESIGN.md rule 4); with no block that near, it is shown from the TIGER year.
STANDING_WATER_MTFCC = ["H2030", "H2040", "H3020"]
STANDING_WATER_BLOCK_SEARCH_M = 400
# Philadelphia and the counties that touch the scene bbox.
TIGER_COUNTIES = ["42101", "42045", "42091", "42017", "34007", "34015", "34005"]
# The locator map (pipeline/wayfinding.py) also draws the river below the scene, to New Castle: New Castle County,
# Delaware, and Salem County, New Jersey. Only the locator reads these.
TIGER_INSET_COUNTIES = ["10003", "34033"]
INSET_MIN_WATER_KM2 = 0.3        # water bodies smaller than this are left out of the locator (they would be specks)
INSET_SIMPLIFY_M = 60.0
OHM_TILE = "https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}.pbf"
# Elevated railways and viaducts (data/manual/rail_dates.yaml, tools/make_rail_elevated.py; DESIGN.md 7, Rail): the
# height of the rail over the street under it, by the `deck` class of each piece. # heuristic where a piece's own
# entry gives no sourced height: a rapid-transit El's rail about 30 ft up, a masonry railroad viaduct's about 20 ft.
RAIL_DECK_M = {"el": 9.0, "viaduct": 6.0}

# ---------------------------------------------------------------------------
# Structures under raised lines (app/src/scene/elevated.ts; DESIGN.md 7, Rail and Roads; grade audit steps 3 and 4)
# ---------------------------------------------------------------------------
# Every profiled line more than STRUCTURE_RAISED_M over the ground for STRUCTURE_RAISED_MIN_RUN_M or more gets a deck
# box under it and bents of columns, or a solid side where the clearance is low. Nothing in the pipeline reads these:
# the app draws the structures, and its STRUCTURE table in elevated.ts mirrors this one (tests/test_structure_mirror.py
# checks that the two agree). Apart from the recorded El pieces' decks, all of it is illustrative detail (DESIGN.md 2
# rule 8): it changes no height, date, or position, and no source gives these sizes for these lines.
STRUCTURE_RAISED_M = 3.0             # heuristic: a profiled vertex this far over the ground (true metres) is raised
STRUCTURE_STREET_RAISED_M = 2.0      # heuristic: a city street's (road cls 2-5) is on a deck slab (elevated.ts streetStructure)
STRUCTURE_PARAPET_M = (1.0, 0.3)     # heuristic: a street deck's parapet, high and thick (illustrative)
STRUCTURE_RAILING_M = (1.1, 0.1)     # heuristic: a footbridge's railing, high and thick (illustrative)
STRUCTURE_RAISED_MIN_RUN_M = 15.0    # heuristic: a raised stretch this long gets a structure (the audit's "raised run")
STRUCTURE_SOLID_BURY_M = 1.0         # heuristic: a solid side's foot reaches this far under the lowest ground beside it
STRUCTURE_SOLID_PIECE_M, STRUCTURE_SOLID_ACROSS_M, STRUCTURE_SOLID_MIN_W_M = 3.0, 0.75, 1.5   # heuristic: a solid side
                                     # with a road in its way is cut in pieces this long, tested this far apart across, and
                                     # kept where a strip at least this wide stands clear
STRUCTURE_SOLID_BELOW_M = 3.0        # heuristic: clearance under the girder below which the side is solid, not columns
STRUCTURE_SUPPORT_ZOOM = 14.0        # supports are left out below this zoom, where a column is under a pixel; decks stay
STRUCTURE_BRIDGE_PIER_MARGIN_M = 4.0  # heuristic: a road or rail vertex this near a Delaware deck's edge is on that deck
# heuristic: a bent or column never stands on a drawn road or track, nor through a lower deck (elevated.ts clashTest):
# it counts as standing on one within the line's half-width plus half the column's diagonal, at a drawn height from
# CLASH_BELOW_M under its foot to CLASH_ABOVE_M under its top. A clashing bent moves along its line by up to
# STRUCTURE_SHIFT_FRAC of its spacing, in STRUCTURE_SHIFT_STEP_M steps, to clear it, else its clashing columns are left
# out (the span is drawn unsupported there). A city street the structure runs along and over is no clash: the El
# over Market Street stands on its own street, as it does.
STRUCTURE_SHIFT_FRAC, STRUCTURE_SHIFT_STEP_M = 0.5, 1.0
STRUCTURE_CLASH_BELOW_M, STRUCTURE_CLASH_ABOVE_M = 2.5, 0.5   # a street can lie 1 to 2.4 m under the ground a support stands on
# heuristic: a City footprint this much inside today's water (TIGER area water) and this small is a structure standing
# in the river (a bridge pier, a dolphin, a navigation light) the City mapped as a building: it is left out of the
# buildings (network.water_structure_bins). Larger footprints over water are pier sheds and stay buildings.
WATER_STRUCTURE_SHARE = 0.8
WATER_STRUCTURE_MAX_M2 = 200.0
# heuristic, by class: deck width (m; an expressway's or a ramp's deck is its drawn width, OSM lanes plus shoulders per
# carriageway as network.highway_lanes sets it, since the City centerline draws each direction as its own line; a
# Delaware bridge's is its own width); bent_w, how far apart a bent's two columns stand at most (under a wider deck they
# keep to it, as a hammerhead pier stands under the middle: three 3.7 m lanes and 1.5 m shoulders, one 3.7 m lane and
# its shoulders), girder depth under the deck top, bent spacing along the line, and a column's side. Rail as the El has been
# drawn: steel columns for the rapid-transit El, masonry piers for a railroad viaduct. Roads on concrete columns.
# The Delaware bridges get a deck and piers on land only: their river spans hang from towers that are not drawn yet.
STRUCTURE = {
    "viaduct": {"deck_w": 10.0, "girder": 1.5, "bent": 15.0, "column": 2.0},    # railroad (rail kind 1)
    "steel": {"deck_w": 10.0, "girder": 1.5, "bent": 15.0, "column": 0.8},      # a railroad viaduct a source says is of steel (raised_rail_dates.yaml `structure`)
    "yard": {"deck_w": 4.5, "girder": 1.0, "bent": 15.0, "column": 1.0},        # one yard track's own bridge (rail_yards; pipeline/yard_bridges.py)
    "el": {"deck_w": 8.0, "girder": 1.5, "bent": 15.0, "column": 0.8},          # rapid transit (rail kind 2)
    "expressway": {"bent_w": 14.1, "girder": 2.0, "bent": 30.0, "column": 1.5},     # road cls 1
    "ramp": {"bent_w": 6.7, "girder": 2.0, "bent": 30.0, "column": 1.2},            # road cls 6
    "bridge": {"girder": 2.5, "bent": 60.0, "column": 3.0},                     # Delaware decks (bridges layer)
    "street": {"girder": 1.0, "bent": 25.0, "column": 1.0},                     # road cls 2-5 over a cut or a valley
    "footbridge": {"girder": 0.8, "bent": 15.0, "column": 0.5},                 # pipeline/footbridges.py
}
# Rail runs over water (elevated.ts railStructures; DESIGN.md 7, "Rail bridges over water"). A raised rail run that
# crosses today's water for RAIL_RIVER["min_wet_m"] or more is a river bridge: over the water it stands on piers at
# span spacing, not on 15 m bents, and its structure takes its own dates (data/manual/rail_river_bridges.yaml: a
# bridge that still stands after its line closed). A bridge with an entry takes its span and truss from its sources;
# every other size here is a heuristic, drawn as illustrative detail (DESIGN.md 2 rule 8).
RAIL_RIVER = {
    "min_wet_m": 25.0,        # heuristic: a raised run over water this long is a river crossing, not a bank or a pier
    "gap_m": 20.0,            # heuristic: dry gaps shorter than this inside a crossing (a mid-river bar) are spanned
    "span_m": 50.0,           # heuristic: river span where no source gives one (iron and steel railroad spans of
                              #   about 150 to 250 ft, as the sourced entries in rail_river_bridges.yaml run)
    "pier_along_m": 3.0,      # heuristic: a masonry river pier's thickness along the line
    "pier_overhang_m": 1.0,   # heuristic: how far a pier reaches past the deck on each side
    "truss_depth_m": 9.0,     # heuristic: a through truss's depth where its entry gives none
    "truss_panel_m": 8.0,     # heuristic: panel length of a drawn through truss
    "chord_m": 0.9,           # heuristic: a truss chord's side
    "web_m": 0.45,            # heuristic: a truss web member's side
    "arch_rise_frac": 0.35,   # heuristic: a drawn arch's rise as a share of its span (less where the ground is nearer)
    "arch_ring_m": 1.5,       # heuristic: a drawn arch ring's depth
    "spandrel_panel_m": 5.0,  # heuristic: spacing of an open-spandrel arch's posts
    "spandrel_post_m": 0.8,   # heuristic: an open-spandrel post's thickness along the line
    "petit_end_frac": 0.65,   # heuristic: a Petit truss's depth at its end posts as a share of its depth at mid-span
                              #   (its sources give the mid-span depth and a polygonal top chord, not the ends')
    "lift_depth_frac": 0.11,  # heuristic: a vertical-lift span's Warren truss depth as a share of its length, where
                              #   no source gives it
    "warren_panel_m": 15.0,   # heuristic: a Warren lift span's panel length where no source gives it
    "tower_leg_m": 1.2,       # heuristic: a lift tower's corner leg (square)
    "tower_bay_m": 9.0,       # heuristic: the height of a lift tower's braced bays
    "tower_house_m": 5.0,     # heuristic: the machinery house atop a lift tower (its source says the winding machinery
                              #   stands there, not its size)
}

# the roads set by hand (data/manual/hand_roads.yaml, pipeline/hand_roads.py)
HAND_ROADS = {
    "fade_m": 30.0,      # heuristic: past the last height set, the road comes back to its own over this
    "end_m": 2.0,        # heuristic: the drawn line may run this far past its first or last point (a centre shift)
    "cover_m": 0.5,      # heuristic: ground this far over the road covers it; less is the 5 m bare earth's blur at a wall
    "joint_m": 2.0,      # heuristic: another road's end this near a `carrier: rules` road's end is the road it continues ...
    "joint_dz_m": 1.0,   # heuristic: ... when their heights there are this near
}

# Tunnel portals and their approach cuts (pipeline/portals.py; docs/terrain.md section 5, "Portals"; DESIGN.md 7.1).
# A portal is each end of a line's tunnel in the profiles, a line that stops at an OpenStreetMap tunnel's end (a subway
# the scene does not draw), or a ramp that comes up from one. Place and date come from the data; every size here is a
# heuristic, since no source read gives these portals' dimensions.
PORTAL = {
    # by portal class: the floor's depth under the grade at the portal (the opening's clearance plus a roof slab), the
    # approach's grade where the bare earth shows no cut (the floor reaches the grade this far out: depth / grade), the
    # trench's width (two tracks, or one carriageway: a road takes its own drawn width when that is wider), and the
    # opening's clearance. The rapid-transit grade is the PRT's 5 per cent incline at Front Street (PRT 1908, as
    # data/manual/rail_dates.yaml quotes it); the rest are heuristics.
    "class": {
        "railroad": {"depth_m": 7.5, "grade": 0.02, "width_m": 12.0, "clear_m": 6.5},   # heuristic
        "rapid": {"depth_m": 6.0, "grade": 0.05, "width_m": 12.0, "clear_m": 4.5},      # heuristic (grade: PRT 1908)
        "trolley": {"depth_m": 5.5, "grade": 0.06, "width_m": 12.0, "clear_m": 4.2},    # heuristic
        "expressway": {"depth_m": 7.0, "grade": 0.04, "width_m": 15.0, "clear_m": 5.0},  # heuristic
        "ramp": {"depth_m": 7.0, "grade": 0.05, "width_m": 9.0, "clear_m": 5.0},        # heuristic
        # a city street in its own tunnel: only its least width and its clearance count, as no cut is laid out for one
        "street": {"depth_m": 5.8, "grade": 0.06, "width_m": 8.0, "clear_m": 4.3},      # heuristic (14 ft)
    },
    "cut_min_m": 2.0,          # heuristic: the bare earth shows the cut when the line lies this far under the grade at
                               #   the portal; then the floor follows the line's own profile and the walls the cut's edges
    "cut_end_m": 1.0,          # heuristic: an approach ends where the line comes within this of the grade
    "grade_off_m": 10.0,       # heuristic: the grade beside a portal is the upper ground this far past the trench's edge
    "edge_search_m": 40.0,     # heuristic: how far out from the line a cut's edge is looked for in the bare earth
    "max_approach_m": 400.0,   # heuristic: an approach is followed at most this far from its portal
    "underpass_m": 60.0,       # heuristic: an OSM tunnel shorter than this is a street or a building over the line,
                               #   unless the bare earth keeps its class's clearance of ground over it (a short earth
                               #   cover, such as the park on I-676 east of 19th Street: portals.earth_cover)
    "cover_len_m": 15.0,       # heuristic: ... along at least this much of the tunnel (the park on I-676: about 20 m; a
                               #   street's narrow fill over a railroad at Point Breeze, 9 m, stays an underpass)
    "rule_cover_m": 150.0,     # heuristic: a rule-made tunnel (the dip rule's rise) is a cover or an underpass, never a
                               #   portal; this splits the report's two kinds
    "group_m": 40.0,           # heuristic: portals this near, facing the same way, share one headwall (two tracks,
                               #   two carriageways)
    "open_m": 2.0,             # heuristic: a stretch of a tunnel run where the ground is no more than this over the
    "open_len_m": 30.0,        # line's floor (straight between the ground at the run's two mouths) for at least this
                               # long is open (a trench between two covers, such as I-676 at 19th Street, where the
                               # matching joins OSM's short tunnel ways into one run); a cover stands a clearance over it
    "on_ground_m": 1.0,        # heuristic: a tunnel run whose own line is within this of the bare earth has nothing over it
    "open_step_m": 2.5,        # heuristic: ... across a strip as wide as the class's trench (width_m) with the line in
                               #   it, the ground sampled this often (half a cell of the 5 m ground)
    "osm_end_m": 25.0,         # heuristic: a line's free end this near an OSM tunnel's free end stops at its portal
    "deck_roof_m": 1.2,   # heuristic: a portal under a deck the bare earth leaves out stands to clearance + this roof
    "wall_m": 2.5,             # heuristic: a retaining wall's top, with its coping and the fill behind it, across;
                               #   wide enough to cover the 5 m ground's slope from the cut floor up to the grade
    "parapet_m": 1.0,          # heuristic: parapet over the grade on the walls and the headwall
    "block_m": 8.0,            # heuristic: the portal's mass, back from its face over the tunnel
    "block_max_m": 20.0,       # heuristic: ... or as far back as the ground over the tunnel takes to reach the grade
    "mouth_floor_m": 0.5,      # heuristic: a tunnel run's end this near the trench's floor is open (portals.trim_mouths)
    "mouth_reach_m": 25.0,     # heuristic: ... where the ground this much further in
    "mouth_cover_m": 4.5,      # heuristic: ... stands this far over the floor
    "swell_m": 5.0,            # heuristic: ground this little over a hidden line, with nothing crossing it, is a swell and not a cover
    "beside_m": 45.0,          # heuristic: a trench has, within this of its edge (past the other roadway of a pair),
    "beside_up_m": 3.0,        # heuristic: ... ground this far over its floor on one side at least
    "level_m": 3.0,            # heuristic: a street this near the height a hidden line would open at crosses it on one level ...
    "under_street_m": 100.0,   # heuristic: ... and a stretch this short under one is its underpass, and stays hidden
    "street_skew_m": 10.0,     # heuristic: a street's mouth moves out this far to clear a bank that meets it at an angle
    "street_roof_m": 1.5,      # heuristic: a street's headwall stands this far over its opening, under the rest of the bank
    "street_back_m": 20.0,     # heuristic: ... and its mass runs back at most this far to where the bank covers it
    "street_walk_m": 3.0,      # heuristic: the sidewalk through a street's opening is no wider than this each side
    "street_wall_m": 2.0,      # heuristic: a street's wall stands where its trench's edge is this close to the sidewalk
    "street_wall_top_m": 9.0,  # heuristic: ... and is no higher than this: a higher side is a hillside or rock, with no wall
    "street_fork_deg": 60.0,   # heuristic: a tunnel goes on into each line that leaves its end within this of its own way
    "recess_m": 0.6,           # heuristic: how far the dark opening stands back from the face
    "face_m": 0.4,             # heuristic: the facing course's thickness (the era's material over the plain mass)
    "head_side_m": 2.0,        # heuristic: headwall past the outer openings, each side
    "head_jamb_m": 0.6,        # heuristic: ... and at least this much past its own carriageway or track, where an open road beside it takes the rest
    "head_least_m": 0.5,       # heuristic: ... a road the headwall takes less of than this is beside it
    "head_reach_m": 2.0,       # heuristic: ... and one that reaches further than this over the way that goes in crosses it
    "arch_before": 1920.0,     # heuristic: a railroad portal (rail kind 1) older than this has an arched opening
    "masonry_before": 1920.0,  # heuristic: a portal older than this is faced in stone, a newer one in concrete
    "arch_slices": 9,          # the steps an arch's curve is drawn in
    "station_m": 5.0,          # walls are laid out this often along the approach
    "wall_even_m": 100.0,      # heuristic: bends in a measured wall shorter than this are the 5 m ground's cells, and are evened out
    "wall_gap_m": 20.0,        # heuristic: a break in a measured wall up to this long is closed, and a wall no longer than this is left out
    "wall_clear_m": 0.5,       # heuristic: a wall stands this clear of a carriageway or a track, in the trench or at its top
    "wall_least_m": 0.6,       # heuristic: ... and gets as thin as this between two of them; with less room there is none
    "track_half_m": 2.5,       # heuristic: half the width a track takes
    "wall_turn_deg": 15.0,     # heuristic: a wall that would leave its trench's direction by more than this to get round a road stops there
    "wall_along_deg": 35.0,    # heuristic: a road or track at a smaller angle than this to the trench runs along it; any other crosses it
}

# The checks of the approaches' walls (pipeline/wall_checks.py). All heuristic.
WALL_CHECKS = {
    "wander_deg": 60.0,        # a wall whose turns take back more than this, per 100 m, wanders
    "least_points": 5,         # ... looked at on walls of this many stations or more
    "margin_m": 0.3,           # a wall this little into a carriageway's edge is beside it
    "track_half_m": 1.5,       # half the width of a track's ties
    "over_m": 0.2,             # a wall whose top is less than this over the road does not show in it
    "under_m": 3.0,            # a wall that starts higher than this over the road stands clear of it
    "least_m": 10.0,           # shorter stretches (two samples of a line) are the corner of a crossing
    "reach_m": 20.0,           # how far from a line's middle its own width is looked at
    "own_floor_m": 3.0,        # a road this little over the bottom of a dark opening (drawn metres) goes into it
    "head_least_m": 0.5,       # a headwall this little across a carriageway's edge is beside it
}

# ---------------------------------------------------------------------------
# USGS historical topographic maps (pipeline/topo.py)
# ---------------------------------------------------------------------------
TNM_PRODUCTS = "https://tnmaccess.nationalmap.gov/api/v1/products"
TOPO_BBOX = (-75.30, 39.86, -74.95, 40.14)   # city limits plus a little; quads are selected by overlap with the city
TOPO_SCALES = {24000, 62500}                  # 7.5' and 15' series (1:31,680 Lansdowne 1942/46 skipped: survey 1940, same as 15')
TOPO_DOWNSAMPLE = {24000: 2, 62500: 1}        # read 7.5' sheets at half resolution (~4 m pixels); 15' at full (~5 m)
# Colour classes, measured on the Nov 2026 samples (Philadelphia quad 1949, 1967, 1967 pr 1985; 15' 1898, 1943).
TOPO_LIGHT_MIN_LUM = 170     # heuristic: paper and area tints are lighter than this; ink, red roads, contour brown are darker
TOPO_LIGHT_MIN_G = 130       # heuristic: excludes saturated red road casing and purple revision ink
TOPO_DARK_MAX_LUM = 100      # heuristic: black ink

# Bands of tint score r - (g+b)/2 on light pixels; counts per band are stored so thresholds can be set from the report.
TOPO_MIN_INSIDE = 0.8           # use a block on a sheet only if >= 80% of it is inside the neatline
TOPO_MIN_PX = 30                # and it covers at least this many (downsampled) pixels
TOPO_MIN_BLOCKS_PER_SHEET = 150 # sheets that touch fewer city blocks are not thresholded
TOPO_MIN_ASHMAN_D = 3.0         # a sheet whose blocks do not split cleanly into two classes is not used. Splitting a
                                # single normal at its mean already gives D ~= 2.66, so the bar has to sit above that.
TOPO_LATER_MIN_EPOCH = 1910    # heuristic: tint can move first_built later only for blocks drafted at this epoch or after
TOPO_REMEASURE = False          # True forces `pipeline topo` to re-read the rasters
TOPO_SCORE_BANDS = [("neg", -255, 0), ("paper", 0, 25), ("faint", 25, 40), ("buff", 40, 60), ("pink", 60, 256)]
# Towns beyond the county (DESIGN.md 7): the same sheets measured on a square grid outside today's city limits.
TOPO_CELL_M = 100.0             # cell size of the grid beyond the county
TOPO_CELL_MIN_INSIDE = 0.5      # a cell is measured on a sheet that covers at least half of it (no gaps at quad edges)
TOPO_CELL_MIN_TINT = 25.0       # heuristic: a 7.5' sheet whose threshold falls inside the paper band (TOPO_SCORE_BANDS) has
                                # split paper from woodland, not tint from paper, and is not used for cells
TOPO_CELL_MIN_ASHMAN_D_15 = 2.8 # heuristic: ink splits less cleanly than tint; 15' sheets are used for cells from here,
                                # since ink counts only where a later tint confirms it
TOPO_CELL_MIN_NEIGHBOURS = 4    # heuristic: a cell reads as built on a sheet only if this many of its 8 neighbours do too,
                                # which drops roads, rail lines, and isolated works
TOPO_CELL_EARLY_EASE_Y = 40     # heuristic: a cell already town on the earliest sheet that covers it has no start; it eases
                                # in over this many years before that sheet (confidence 0; the start is the map's date)
TOPO_CELL_NOISE_M = 300.0       # heuristic: within a cell's interval, town ground arrives in patches about this size
TOPO_CELL_SMOOTH_M = 60.0       # heuristic: the town outline is smoothed over this, so it does not follow the 100 m grid


# ---------------------------------------------------------------------------
# Landmarks (DESIGN.md 6.5; pipeline/landmarks.py)
# ---------------------------------------------------------------------------
# An extant building with at least this share of its area inside a standing landmark's footprint is the landmark
# itself (or part of it) and is replaced by the landmark's dated parts.   # heuristic
LANDMARK_REPLACE_SHARE = 0.5
# A landmark's lon/lat (label anchor) must lie within this distance of its footprint.
LANDMARK_ANCHOR_MAX_M = 300.0
# Landmark massing from the USGS 3DEP LiDAR survey of 2024 (tools/make_landmark_massing.py; DESIGN.md 6.5). The landmarks
# split, each a single block with no OpenStreetMap building parts, standing today in its built form. Eastern
# State's cellblocks are tools/make_landmark_roofs.py's. # heuristic sizes below
LIDAR_MASSING_LANDMARKS = ["art-museum", "girard-college", "gloria-dei", "memorial-hall", "thirtieth-street-station"]
# Landmarks whose parts a tool of their own makes from the same tiles (pitched roofs, a terrace): `parts` leaves them alone.
LIDAR_OWN_TOOL = {"art-museum": "tools/make_art_museum.py", "thirtieth-street-station": "tools/make_thirtieth_street.py",
                  "girard-college": "tools/make_landmark_roofs.py", "gloria-dei": "tools/make_gloria_dei.py",
                  "memorial-hall": "tools/make_landmark_roofs.py"}
LIDAR_CELL_M = 0.6          # grid cell (about 2 ft), several points a cell at the survey's density
LIDAR_STEP_M = 1.8          # heuristic: a step between neighbouring cells over this is a wall; roofs whose medians are closer join
LIDAR_MIN_PART_M2 = 14.0    # heuristic: smaller levels merge into the nearest in height
LIDAR_MIN_WIDTH_M = 5.0     # heuristic: a part nowhere this wide (about a room; a gutter, a skylight well) joins its longest neighbour
LIDAR_MIN_HEIGHT_M = 2.0    # roof cells lower than this above the ground are not roof (courtyards, steps)
LIDAR_SIMPLIFY_M = 1.2      # heuristic: tolerance for simplifying the edges between parts (two cells)
LIDAR_MIN_COVER = 0.4       # heuristic: a footprint with roof cells over less than this share is left whole
# tools/make_tower_massing.py: extant buildings this tall are split into parts by roof height where the tiles reach them
TOWER_MASSING_MIN_M = 30.0
TOWER_MASSING_MAX_MISMATCH = 0.3   # heuristic: a tallest part that differs from the City's height by more than this share leaves the
                                   # building whole, at the City's height, and lists it in the report; except these, whose
                                   # photos and sources agree with the survey (docs/landmark_check_2026-12.md):
TOWER_MASSING_SURVEY_WINS = {"1546639": "Inquirer Building", "1364807": "United States Custom House"}   # by `bin`
# pipeline/pier_decks.py: the City's pier outlines (its `bin`s for piers start so) that the 2025 survey finds no roof on
PIER_DECK_BIN = "3998"
PIER_DECK_MAX_ROOF_SHARE = 0.10    # heuristic: as GONE_MAX_ROOF_SHARE, under this share of roof cells the outline is an open deck
PIER_DECK_MIN_COVERED = 0.55       # heuristic: an outline with more of it than the rest far from any survey point (a hole in the files, or
                                   # open water) is not judged; Penn's Landing's quay has 0.57, and a roof on 0.06 of it
PIER_DECK_WALL = "precast"          # heuristic: a deck's edge is drawn in the tone of concrete (pipeline/materials.py WALL)
PIER_LOW_M = 5.5                   # heuristic: a piece of a pier's outline this low is deck, or gear on it, and not a building's wall
PIER_HELD_SHARE = 0.5              # heuristic: a raised piece of a pier is a building where another building's outline, or an older survey's,
                                   # covers this much of it; the rest are stacks of containers, cranes, and wrecks (the shares are
                                   # printed by pier_decks: most are under 0.1 or over 0.7)
YARD_CHECK = {"least_m2": 2000, "most_roof": 0.3, "least_covered": 0.6}   # heuristic: a standing outline this large with this little roof is
                                   # listed by `pipeline validate` until someone has looked at it (data/manual/building_review.yaml)
PIER_DECK_M = 3.7                  # the median of the City's own heights for those open decks (above the water; printed by pier_decks)
# tools/make_bridge_landmarks.py parts: sizes no source gives for the landmark bridges' members. Parts drawn with them
# are marked in their `footprint_method` or `height_source`; those sized only by these are illustrative (level 1 or 2,
# off with the toggle).   # heuristic, all
BRIDGE_HEURISTICS = {
    "deck_depth_m": 1.2,          # a deck slab under a street bridge's roadway, where no source gives its depth
    "hanger_m": 15.0,             # suspenders along a suspension cable, where no source gives their spacing
    "hanger_w_m": 0.4,            # a suspender's drawn width (several wire ropes together)
    "arch_rise_ratio": 0.3,       # an approach arch's rise over its clear span, where no source gives it
    "arch_rib_d_m": 1.2,          # an approach arch's rib depth at the crown, where no source gives it
    "arch_crown_gap_m": 0.5,      # between an approach arch's crown and the deck's underside
    "spandrel_column_m": 3.66,    # spandrel columns on an approach arch (12 ft), where no source gives them
    "spandrel_column_w_m": 0.8,
    "truss_chord_m": 0.9,         # a truss chord's drawn section (square)
    "truss_web_m": 0.45,          # a truss web member's drawn section
    "truss_depth_m": 6.0,         # a railway deck truss's depth, where no source gives it
    "truss_panel_m": 7.5,         # its panel length, where no source gives it
    "steel_arch_rib_w_m": 1.2,    # a steel through arch's rib width, where the survey sees only its outer face
    "steel_arch_rib_d_m": 3.0,    # its depth, where the survey sees only its top
    "river_truss_panel_m": 12.0,  # a river through truss's panel length, where no source gives it (the Betsy Ross
                                  # Bridge's points repeat at about 10 to 12 m, too faintly to measure)
    "river_truss_chord_m": 1.2,   # a long continuous river truss's chords and end posts (the Betsy Ross Bridge)
    "river_truss_web_m": 0.8,     # its web members, drawn with verticals at every panel point
    "pier_side_m": 1.5,           # a river pier reaches this far past the truss lines on each side, where the survey
                                  # sees only part of the pier across the bridge (a shaft under one truss, a fender)
}
STREET_BRIDGE = {
    "street_on_deck_m": 8.0,      # pipeline/network.py: a street segment lying mostly this near a deck's line is on it
    "raised_m": 2.0,              # a profiled street vertex this far over the ground is on the bridge (its extent)
    "girder_depth_ratio": 1 / 22, # a girder span's depth: this much of the longest span (steel and concrete girders)
    "depth_min_m": 1.0,           # held between these
    "depth_max_m": 3.5,
    "arch_deck_depth_m": 1.0,     # the floor over an arch's spandrels
    "pier_along_m": 2.5,          # a pier's thickness along the deck
    "pier_inset_m": 1.0,          # a pier stops this far inside each edge of the deck
    "abutment_along_m": 4.0,      # an abutment's length along the deck, from the end of the span into the bank
    "parapet_rise_m": 1.1,        # a parapet's height over the roadway (illustrative)
    "parapet_w_m": 0.45,          # its thickness
    "lamp_every_m": 30.0,         # lamp standards along each parapet (illustrative, fine)
    "lamp_h_m": 7.0,
    "lamp_w_m": 0.3,
    "arch_rise_ratio": 0.22,      # a closed-spandrel arch's rise, of its span, under the crown's soffit
    "arch_crown_m": 1.2,          # the ring and fill over an arch's crown, under the deck
    "rib_inset_m": 3.0,           # an open-spandrel rib's centre, inside the deck's edge
    "rib_w_m": 3.0,               # a rib's width and depth at the crown, and its depth at the springings
    "rib_d_m": 2.0,
    "rib_d_spring_m": 3.5,
    "column_every_m": 7.0,        # spandrel columns from a rib to the deck (illustrative, level 1)
    "column_w_m": 0.9,
    "truss_depth_ratio": 1 / 7,   # a through truss's depth, of its span
    "truss_panel_m": 7.5,         # its panel length
    "truss_chord_m": 0.7,
    "truss_web_m": 0.4,           # web members (illustrative, level 1)
    "truss_pattern": "pratt",
    "cantilever_pier_ratio": 1 / 6,   # a cantilever truss's depth over its inner piers, of its longest span
    "cantilever_end_ratio": 1 / 14,   # and at its ends and mid-span
    "earlier_deck_m": 0.8,        # an earlier bridge's deck: a floor, not a girder (illustrative)
    "covered_h_m": 5.5,           # a covered bridge's walls and roof over its floor (illustrative)
    "deck_truss_depth_ratio": 1 / 9,   # a deck truss's depth, of its span (illustrative)
    "approach_min_m": 15.0,       # an approach span is no shorter than this
    "earlier_span_m": 45.0,       # an earlier bridge's spans, where no source gives them (illustrative)
    "deck_width_pct": (3, 97),    # the deck's width: these percentiles across of the LiDAR deck cells along the span
}
# pipeline/building_steps.py: buildings whose form slopes or rises in a tower, dome, crown, or open bowl, drawn in
# bands of roof height from the City's 2025 LiDAR roof grid (reports/landmark_review.md). The tower massing's splitter
# (LIDAR_*) joins a sloping roof into one level and skips buildings under TOWER_MASSING_MIN_M, so these are listed by
# name. Keyed by the footprint's `bin`: (name, band in metres, open below in metres or None). A band of roof height is
# one part at the median of its cells; with "open below", cells lower than it are open ground (a stadium's field, the
# space under its stands' rim), else cells without a roof point (glass, dark membranes) take the nearest roof's height.
# A stadium's lower rows, which the survey leaves unclassified, are read from its points (building_steps.bowl); its
# 1.5 m bands draw the rake as terraces of a row or two. # heuristic: band and open-below heights
# pipeline/stadium_parts.py: a stadium with a measured plan is drawn in even steps of its decks.   # heuristic, all five
STADIUM_STEP_M = 2.2                   # a step of a bank of seats: three or four rows
STADIUM_WALL_M = 1.0                   # half an outer wall's thickness
STADIUM_SLIT_M = 5.0                   # a gap between two pieces no wider than this is closed
STADIUM_MIN_PART_M2 = 4.0              # a smaller scrap between two pieces is left out
STADIUM_MIN_TOP_M = 0.5                # a piece no higher over the ground than this is the ground
STEPS_BUILDINGS = {
    "1451152": ("Lincoln Financial Field", 1.5, 1.0),
    "1537103": ("Citizens Bank Park", 1.5, 1.0),
    "1466955": ("Franklin Field", 1.5, 1.0),
    "1484689": ("BNY Mellon Center", 3.0, None),
    "1408085": ("Cathedral Basilica of SS. Peter and Paul", 3.0, None),
    "1482947": ("Sparks Shot Tower (with the recreation centre's building)", 3.0, None),
    "1500895": ("Masonic Temple", 3.0, None),
    "1038186": ("Philadelphia Temple (LDS)", 3.0, None),
    "1542154": ("Arch Street United Methodist Church", 3.0, None),
    "1485910": ("St Augustine Church", 3.0, None),
    "1472619": ("Church of the Holy Trinity", 3.0, None),
    "1509835": ("First Presbyterian Church", 3.0, None),
    "1371943": ("Tenth Presbyterian Church", 3.0, None),
    "1366148": ("St Mark's Church", 3.0, None),
    "1411013": ("St Peter's Church", 3.0, None),
    # sloped roofs, towers, and roofs in many small steps, from the ranked table of docs/landmark_check_2026-12.md
    "1067355": ("Congregation Rodeph Shalom", 3.0, None),
    "1385695": ("College Hall, Penn", 3.0, None),
    "1538800": ("Penn Museum", 3.0, None),
    "1370681": ("Independence Visitor Center", 3.0, None),
    "1526773": ("Academy of Natural Sciences", 3.0, None),
    "1466956": ("Palestra", 2.0, None),
    "1543261": ("Temple University Hospital", 3.0, None),
    "1491276": ("Schuylkill steam plant (Veolia)", 3.0, None),
    "1472622": ("Independence Blue Cross (IBX) tower", 3.0, None),
    "1436707": ("FMC Tower", 3.0, None),
}
# Buildings of flat roofs at several heights, split where neighbouring roof cells step by a wall's height (the landmark
# massing's splitter, tools/make_landmark_massing.py split_footprint, on the same roof grid). A band's edge falls
# anywhere on a flat roof that sits near a multiple of the band, so these take levels, not bands. {bin: name}
LEVELS_BUILDINGS = {
    "1466481": "National Constitution Center",
    "1081495": "Barnes Foundation",
    "1529755": "US Mint",
    "3000607": "Live! Casino and hotel",
    "1454617": "801 Market Street",
    "1486706": "Robert Wood Johnson Pavilion, Penn",
    "1488376": "Franklin Building Annex, Penn",
    "1385697": "Irvine Auditorium",                    # its tower's point is one of STEPS_SPIRES
    "1545548": "Penn medical school, John Morgan Building",
}
# Buildings whose card gives no height: the City's one height for the outline is a taller neighbour's. {bin: why}
CARD_NO_HEIGHT = {"1488376": "Franklin Building Annex, 3 floors; the height is the Franklin Building's beside it"}
# Everyday names the place search also takes, for places listed under another name (matched, never shown). # heuristic
PLACE_NICKNAMES = {
    "Bok": ["Bok Building", "Bok Bar"], "City Hall": ["Cityhall"], "Philadelphia City Hall": ["Cityhall"],
    "Lincoln Financial Field": ["The Linc", "Linc"], "Xfinity Mobile Arena": ["Wells Fargo Center"],
    "Philadelphia Live! Casino": ["Live Casino"], "Comcast Center": ["Comcast Tower"],
    "Philadelphia International Airport": ["PHL Airport"], "United States Mint": ["US Mint"],
    "Saint Joseph’s University in Philadelphia": ["St Joes", "St Joe's"], "Fashion District Philadelphia": ["The Gallery"],
}
# Places visitors look for that the search's rule for OpenStreetMap's tags leaves out (wayfinding.place_kind), by their name there. # heuristic
PLACE_ALSO = ("Geno's Steaks", "Jim's South St.", "Jim's South Street", "Jim's Steaks", "The Palestra", "Palestra", "IKEA", "Municipal Services Building")
# The splitter's settings for them, on the grid's 1 m cells. # heuristic: as the LIDAR_* above, for the coarser cell
LEVELS_SETTINGS = {"LIDAR_CELL_M": 1.0, "LIDAR_STEP_M": 1.8, "LIDAR_MIN_PART_M2": 25.0, "LIDAR_MIN_WIDTH_M": 3.0,
                   "LIDAR_SIMPLIFY_M": 1.2, "LIDAR_MIN_COVER": 0.2}
# Landmark files whose body part ("building") is drawn in the same bands: {landmark id: band in metres}. The parts keep
# the body's dates and material; all but the first are marked as continuing it, so the building is counted once.
STEPS_LANDMARKS = {"comcast-technology-center": 3.0}
# pipeline/plain_walls.py: buildings drawn with plain walls, no rule-drawn windows (DESIGN.md 10.3, walls). The
# assessor's building description of an OPA record inside the footprint (or nearest within PLAIN_WALL_NEAR_M, as the
# buildings step joins records) matches this: houses of worship of every faith ("HSE WORSHIP ALL 2 STY MAS") and
# stadiums and arenas ("AMUSE STAD ETC MASONRY": the Linc, the Wells Fargo and Liacouras Centers). The stadiums of
# STEPS_BUILDINGS are added, since their parcels' points fall outside their stands.
PLAIN_WALL_OPA = r"HSE WORSHIP|AMUSE STAD"
PLAIN_WALL_NEAR_M = 5.0
# A house of worship's record on a building this tall or taller is an office or apartment tower on the parish's or
# diocese's parcel (the Archdiocese's offices and the 2021 tower beside the Cathedral Basilica), which keeps its windows;
# STEPS_BUILDINGS (the Cathedral) and stadium records are not capped. # heuristic: the tower massing's threshold
PLAIN_WALL_WORSHIP_MAX_M = 30.0
# A parish's record often falls in its school, convent, or day care rather than its church; a footprint whose City
# name says so keeps its windows. # heuristic: words read from the names of the matched footprints
PLAIN_WALL_NOT_NAMES = r"SCHOOL|ACADEMY|PREP|COLLEGE|CONVENT|RECTORY|DAY CARE|CHILD CARE|CHILD DEVELOPMENT|PRE-K|PRE-SCHOOL|NURSERY|LEARNING CENTER|EDUCATION|RECOVERY|ATHLETIC|BANQUET"
# A round footprint of a building the assessor gives no use is a storage tank (pipeline/plain_walls.py): of those seen on
# the City's 2025 orthophotos nearly all are, at the refinery, the fuel depots, and the water works. Round is 4 pi area
# over the squared perimeter of at least this (a circle 1, a regular octagon 0.95), drawn with this many corners or more.
# Its walls are plain, in the tones of pale sheet metal: most tanks are painted white. # heuristic
TANK_ROUND, TANK_MIN_CORNERS, TANK_KINDS = 0.96, 10, ("unknown", "industrial")
TANK_WALL = "siding"
# A tank lying on its side is a long, narrow outline with rounded ends (gas and chemical tanks, and tank cars standing in a
# yard): `width_m` wide, `least_long` times as long or more, with no height recorded over `max_h_m`, and filling no more than
# `corner_max` of what a square end has beyond a round one. Of those on the City's 2025 photos nearly all are tanks. One
# with no height stands as high as it is wide. # heuristic
TANK_LYING = {"width_m": (2.0, 4.2), "least_long": 3.0, "max_h_m": 6.0, "corner_max": 0.6, "least_same": 0.9}
# pipeline/shop_below.py: a shop on the ground floor of a house or flat building (DESIGN.md 10.3, shopfronts). The
# assessor's category "MIXED USE" (14k records: "ROW W/OFF STR", "STR/OFF+APT") or a building description of a shop or
# office below (these patterns) on an OPA record inside the footprint, or nearest within SHOP_BELOW_NEAR_M as the
# buildings step joins records. kinds.py calls these rows and apartments, so the look gives them a commercial front by
# this flag and not by a new kind (the roof, the party walls, and the card are the row's).
SHOP_BELOW_CATEGORY = r"^MIXED USE"
SHOP_BELOW_OPA = r"STR/OFF|OFF/STR|OFF-STR|OFF STR|OFF/STORE"
SHOP_BELOW_NEAR_M = 5.0
# Drawn only on buildings of these drawn kinds; a tower, an industrial or institutional building, or one already drawn
# commercial is left as it is.
SHOP_BELOW_KINDS = ("row", "apartment", "detached", "unknown")
# Where records share a footprint (a block of flats with one shop), the shop records' share must reach this.
# heuristic: set from the distribution printed by `python -m pipeline.shop_below`
SHOP_BELOW_MIN_SHARE = 0.5
# Not above this height: a taller building's ground-floor shop is one entrance among many. # heuristic
SHOP_BELOW_MAX_M = 25.0
# The buildings above whose spires or lanterns are thinner than a band's smallest piece and are added as narrowing parts read
# from the same grid (building_steps.spires).
STEPS_SPIRES = ("1408085", "1500895", "1038186", "1542154", "1485910", "1472619", "1509835", "1366148", "1411013", "1037604", "1385697")
SPIRE_MIN_M = 4.0         # heuristic: a grid cell this far over every part near it belongs to a spire
SPIRE_NEAR_CELLS = 5      # heuristic: "near", and the farthest a spire's cells reach from its tip, in 1 m cells
SPIRE_BAND_M = 3.0        # heuristic: the height of each narrowing part, as the bands'
STEPS_MIN_PART_M2 = 6.0    # heuristic: smaller pieces merge into the neighbour they share the most edge with
STEPS_MIN_WIDTH_M = 2.5     # heuristic: a piece nowhere this wide that stands lower than its neighbour joins it (a wall's edge cells)
STEPS_SIMPLIFY_M = 0.8      # heuristic: tolerance for the parts' shared edges (under one cell)
STEPS_MAJORITY_PASSES = 0    # heuristic: 3 x 3 majority passes over the bands (each pass erodes rings a cell or two wide, a dome's upper bands)
STEPS_BOWL_SIMPLIFY_M = 2.0  # heuristic: the same for a stadium, whose long straight rows run across the grid in 1 m stairs
STEPS_BOWL_BUILT_SHARE = 0.1  # heuristic: a patch off the stands with building points in a smaller share of its cells stays open
STEPS_BOWL_NECK_CELLS = 4    # heuristic: a neck under twice this many cells wide does not join a patch to the stands
STEPS_BOWL_TERRACE_CELLS = 500   # heuristic: and only a patch this large is judged so (the lower rows break into small ones)
STEPS_BOWL_SIEVE_CELLS = 20   # heuristic: a stadium's patches of one band under this many cells join their largest neighbour
SEATS = {                     # rows of seats and aisles on the stadiums' stands, illustrative (pipeline/stadium_seats.py; DESIGN.md 2 rule 8)
    "row_m": 0.85,            # heuristic: a row's depth, front to back; no stadium's own was looked up
    "aisle_m": 10.0,          # heuristic: between aisles, about twenty seats
    "cliff_m": 1.6,           # heuristic: a step this high between two 1 m cells is a wall or a deck's front, not a slope
    "smooth_rounds": 4,       # heuristic: rounds of averaging along a deck before its slope is taken
    "rake": (0.12, 1.1),      # heuristic: rise per metre of a bank of seats, from nearly flat to 48 degrees
    "facing": 0.6,            # heuristic: the cosine between the slope and the way from the field (within 53 degrees)
    "min_patch_m2": 100.0,    # heuristic: a smaller slope is a roof's edge or a stair
    "far_m": 50.0,            # heuristic: a patch whose cells lie farther than this from the field, on average, is an outer roof
    "level_m": 1.5,           # heuristic: each row's step is taken from the slope over this much height above it
    "simplify_m": 0.15, "min_row_m": 3.0, "min_aisle_m": 3, "min_piece_m": 0.4,   # heuristic: line clean-up
    "start_year": 2025.0 - SCENE_FADE_YEARS,   # the survey's year less the fade
}
STEPS_BOWL_MEDIAN_CELLS = 5  # heuristic: a stadium's heights are smoothed by a median over this many cells square before banding
STEPS_BOWL_RIM_CELLS = 3     # heuristic: a stadium's open strip under twice this many cells wide along the City's outline is closed, and its rim's cells take the height this far in (0 leaves both)
STEPS_MIN_ROOF_M = 2.0      # roof cells lower than this hold no roof point (a dropout) unless the building is open below
# Buildings the 2025 survey saw and no footprint holds, traced by rule (tools/make_traced_buildings.py, pipeline/traced_buildings.py;
# DESIGN.md 6.1).   # heuristic, all: chosen on samples judged beside the 2025 photo
TRACED = {
    "large_m2": 150.0, "small_m2": 40.0, "min_part_m2": 34.0,   # a roof's area; a part's
    "min_width_m": 3.5, "core_share": 0.75,      # this share of a part is at least that wide
    "max_beside": 0.45, "alone": 0.12,           # the most of a part (with 2 m round it) under other footprints: any part; one with weak grounds
    "small_box": 0.78, "small_beside": 0.40,     # a small part fills this share of its rectangle, and is less wedged in
    "max_rough": 0.18,                           # metres: the roof's roughness, where its grounds are weak
    "least_roof": 0.6,                           # of a part, that is roof in the survey, unless the map shows the building
    "lot_drawn": 0.4,                            # of the roofs on its lot, drawn already: the part is a piece of that building
    "take_small": False,                         # roofs under large_m2: too many are pieces of drawn buildings (docs/traced_buildings.md)
    "small_in_lot": 0.66,                        # of a small attached part, inside one lot
    "street_arm_m": 10.0,                        # an arm narrower than this, of an outline that reaches a street, is cut
    "street_m": 20.0,                            # an outline over this much of a drawn street's centreline is cut along the street, and its
    "street_half_m": 5.0,                        # largest piece kept: this far either side of the centreline is left open
    # an old outline that a new building stands across (`replaced`): the building traced beside it lies on the same lot, the
    # record of the ground is newer than `new_from` or missing, and either the survey finds roof on less than `old_roof` of
    # the outline or the roof carries on over the line between the two, at one height within `same_m`, along `same_share` of it
    "old_touch_m": 5.0, "old_least_m2": 40.0, "old_lot": 0.5, "old_roof": 0.65, "same_m": 0.4, "same_share": 0.35,
    "mixed_m": 1.0,                              # and the most for any part: more is a cut across several roofs
    "leftover": 0.4,                             # of the mapped building it lies in, drawn already: the part is a leftover of it
    # the survey alone: a wide, smooth, large roof, or a tall one. Stacks of containers are flat and up to about 13 m high,
    # and most smaller roofs that nothing else speaks for are such stacks
    "bare_width_m": 10.0, "bare_m2": 1000.0, "bare_rough": 0.12, "bare_tall_m": 20.0,
    # a round roof (a storage tank) of this radius is drawn as its full circle: a roof's edge on this share of the way
    # round, and roof on this share of it (the survey leaves holes in wide flat roofs)
    "disc_min_r_m": 15.0, "disc_max_r_m": 100.0, "disc_edge": 0.85, "disc_roof": 0.6,
    "permit_before": 2025,                       # a permit issued the year of the survey does not vouch for what stood in it
    "new_from": 2015, "roof_share": 0.25,        # a record's year this late, or a permit, vouches for a roof on this share of it
    "new_h_m": 5.0, "known_h_m": 3.0, "bare_h_m": 6.0, "small_h_m": 5.5,   # the least height: new, mapped or known, the survey alone, small
    "undated_start": 2025.0 - SCENE_FADE_YEARS,   # the survey's year less the fade
    "homes_stories": 3,          # a new building recorded as industrial with this many storeys is homes: the category is the old use's
    "record_slack_years": 1,     # a record's year this much before `not_before` still fits (assessor's year is the permit's or the sale's)
}
MISSING_SURVEY_YEAR = 2025.3   # the City's LiDAR was flown in April 2025: a landmark part covers a roof only if it stands then

# ---------------------------------------------------------------------------
# Illustrative traffic (DESIGN.md 10.5; pipeline/traffic.py, app/src/scene/traffic.ts)
# ---------------------------------------------------------------------------
TRAFFIC_FILE = "traffic.yaml"          # content/traffic.yaml: kinds, first dates, sources
CHANNEL_FILE = "channel.geojson"       # data/manual/channel.geojson: the ships' line down the rivers (tools/make_channel.py)
SHIP_BERTH_M = 120.0                   # heuristic: one berth to about this much pier edge
SHIP_BERTH_KEEP = 0.55                 # heuristic: share of berths with a ship in them
SHIP_BERTH_CHANNEL_M = 900.0           # heuristic: ships berth only at wharves this near the channel line (port wharves,
                                       # not boathouses above the Fairmount Dam)
SHIP_CHANNEL_EVERY_KM = 5.0            # heuristic: one moving ship to about this much channel
SHIP_SPEED_MPS = 14.0                  # heuristic: drawn metres per second of the page's clock (a ship crosses a close view in about 30 s)
SHIP_LANE_M = 70.0                     # heuristic: ships keep this far to either side of the channel line
TRAIN_EVERY_KM = 4.0                   # heuristic: one train to about this much open line
TRAIN_SPEED_MPS = 60.0                 # heuristic: drawn metres per second
ROAD_VEHICLES_PER_KM = 24.0            # heuristic: vehicles per km of expressway or major arterial at the peak
ROAD_PEAK_YEAR = 1960.0                # heuristic: vehicle density rises from the kind's first year to this year
ROAD_SPEED_MPS = 25.0                  # heuristic: drawn metres per second
ROAD_CLASSES = (1, 2)                  # expressway, major arterial (roads.cls)
KIND_RAMP_YEARS = 40.0                 # heuristic: a new kind of ship takes this long to become common
KIND_DISPLACE = 0.9                    # heuristic: share of the older kind a newer one displaces once common
SHIP_SHARE_BLEND_YEARS = 10.0          # heuristic: a sourced share of a reach's ships is blended in over this many years
                                       # before the source's year (content/traffic.yaml `share`)
SHIP_SCHUYLKILL_UPPER_SHARE = 0.2      # heuristic: above the Passyunk Avenue bridge, after the canal era, this share of
                                       # the usual ship density ("an occasional barge", USCG 2015; content/traffic.yaml)
SHIP_REACH_POINT_MAX_M = 300.0         # a reach's first point must lie this near its channel line (validator)
ROUTE_TURN_MAX_DEG = 50.0              # a route continues through a node onto the straightest piece within this turn
TRAFFIC_MAX = 300                      # at most this many objects in view (DESIGN.md 10.5)

# ---------------------------------------------------------------------------
# Building materials (pipeline/materials.py; DESIGN.md 10.3; reports/building_textures_2026-11-13.md)   # all heuristic
# ---------------------------------------------------------------------------
OPA_RECORDS = _RAW / "opa_records.csv"   # `pipeline fetch --only opa_records`; its columns are OPA_RECORD_COLUMNS
# Brick by the year built. The evidence for each boundary is in the report's "extension method" section.
BRICK_EARLY_UNTIL = 1850        # hand-made brick in Flemish bond before; pressed brick fronts after. In the Old City,
                                # Society Hill, and Spring Garden inventories Flemish bond is named on 38 to 52% of
                                # fronts built before 1850 and on 2% of those built 1850 to 1874.
BRICK_BUFF_FROM = 1890          # light face brick appears among new fronts
BRICK_BUFF_SHARE = 0.20         # share of new brick fronts in light brick from BRICK_BUFF_FROM to BRICK_MODERN_FROM
BRICK_MODERN_FROM = 1940
BROWNSTONE_FROM, BROWNSTONE_UNTIL = 1850, 1900   # a stone-fronted house outside the stone belt, built in these years
# Brownstone fronts among houses built in those years and at least BROWNSTONE_MIN_M tall (three storeys): 10% of the
# inventories' entries built 1850 to 1874 and 16% of those built 1875 to 1899 name brownstone. The districts surveyed
# were well-off, so the share is applied to the taller houses only.
BROWNSTONE_SHARE, BROWNSTONE_MIN_M = 0.12, 10.0
# Share of houses built of wood (frame), by the year built: (built before, in the city of 1701, elsewhere).
#   to 1850: the frame share of OPA's recorded finish among surviving houses of that date, by the year the scene gives
#            them: 108 of 13,217 with a finish outside the city of 1701 and 1 of 1,810 inside it (6 of 1,000 outside where the
#            year itself is recorded). The scene draws today's city, so the share wanted is the survivors', not that of
#            all the houses once built.
#   1850 on: in the city of 1701, none: it lies inside the fire limits of the 1894 ordinance, which take in the 2nd
#            to 20th wards whole (Center City is the 5th to 10th, as the ward atlases name them), and within which no
#            frame building could be put up or enlarged (Bureau of Building Inspection, Laws and Ordinances, 1907,
#            pp. 78-83). The ordinance refers back to the Act of May 7, 1855, whose own limits were not read. Elsewhere, the frame share of OPA's recorded finish among surviving
#            houses of that date: 1.4% (1850-74), 0.2% (1875-99), 0.35% (1900-49). Survivors understate it, since
#            frame houses were demolished first; the share among a block's own recorded houses is used when higher.
#   1900 on, outside the city of 1701: where the 1916-1922 Sanborn sample measures the house frame share of a planning
#            district on SANBORN_DISTRICT_MIN_BLOCKS blocks or more (data/manual/material_counts_sanborn1916.csv;
#            pipeline/materials.py sanborn_district_frame), that share replaces the last row's value. The online
#            volumes do not reach the Northeast, Germantown, Chestnut Hill, Roxborough, or most of West and Southwest
#            Philadelphia; those keep the last row.
FRAME_SHARE = [(1850, 0.0, 0.008), (1875, 0.0, 0.014), (1900, 0.0, 0.002), (1950, 0.0, 0.0035)]
MATERIAL_NEIGHBOUR_BEFORE = 1950   # neighbours' shares are taken from recorded houses built before this year
MATERIAL_NEIGHBOUR_MIN = 8         # at least this many recorded houses in the block (else the grid cell, else none)
MATERIAL_CELL_FT = 2000.0          # grid cell for the fallback, in CRS_WORK feet (about 600 m)
OPA_NEAR_M = 5.0                   # heuristic: an assessor record belongs to a building this near its point, when the
                                   # point is inside no building and their addresses do not differ (pipeline/assessor.py)
OPA_ADDRESS_M = 60.0               # heuristic: the farthest a record's own address is looked for. Of the records inside no
                                   # building and 5 to 60 m from the nearest, 4 in 5 or more carry that building's own address
OPA_ADDRESS_MIN_SHARE = 0.5        # heuristic: of the outlines with one address, those this share of the largest or more
                                   # can be the house; the smaller ones are garages and sheds
STONE_BELT_MIN_SHARE = 0.08        # where this share of recorded old houses is stone, stone is local schist
COMMERCIAL_MASONRY_FROM, COMMERCIAL_MASONRY_MIN_M = 1870, 18.0   # stone and terracotta commercial fronts
CURTAIN_FROM, CURTAIN_MIN_M = 1950, 25.0                         # as app/src/scene/look/materials.ts
# Fronts of commercial buildings and towers from CURTAIN_FROM and CURTAIN_MIN_M up, and of apartment blocks as tall:
# (from year, glass curtain-wall share, precast and concrete share); the rest are masonry (commercial masonry for
# commerce, modern brick for flats). Apartments take no glass before 1990. # heuristic: no count of Philadelphia's
# postwar fronts was found; the shares follow the national turn from concrete and masonry to glass, judged on stills.
TOWER_FRONT_SHARES = [(1950, 0.30, 0.35), (1970, 0.45, 0.35), (1990, 0.65, 0.20), (2005, 0.80, 0.10)]
APARTMENT_FRONT_SHARES = [(1950, 0.0, 0.45), (1970, 0.0, 0.55), (1990, 0.25, 0.40), (2005, 0.55, 0.25)]
# A tall building the assessor gives no year for: no record says when or of what it was built, so it takes no glass wall
# from the shares above, but this class, whose pale panels and windows stand out least. A sourced wall
# (data/manual/wall_materials.yaml, campus_buildings.yaml) goes before it. Buildings added from a photograph keep the
# shares: the photograph dates them. # heuristic
UNDATED_TALL_WALL = "precast"
# --- college campuses (pipeline/campus.py; docs/design/campuses.md). # heuristic: a building on a college's ground with no
# sourced wall takes one by its year, in the shares counted among the sourced buildings of the city's colleges in
# data/manual/campus_buildings.yaml, rounded (reports/campus_buildings.md has the counts; tests/test_campus.py holds
# the two together). A large building whose year is inferred takes the shares of all years together.
CAMPUS_NOT_COLLEGES = r"police|fire academy|prison|job corps"   # training grounds OSM tags as colleges
CAMPUS_INSTITUTIONAL_MIN_M2 = 300   # of no recorded use and at least this large: institutional, not a house. # heuristic:
#                                     the sourced campus houses are smaller, and the teaching buildings larger
CAMPUS_UNDATED_MIN_M2 = 1000        # an inferred year on a building this large is not used: most were built after 1940
CAMPUS_GLASS_MIN_M = 10.0           # lower buildings take no glass wall
CAMPUS_ERAS = [(0, "before 1940"), (1940, "1940 to 1979"), (1980, "from 1980")]
CAMPUS_WALL_SHARES = {
    "before 1940": {"brick_pressed": 0.61, "brick_buff": 0.13, "stone_schist": 0.19, "stone_light": 0.07},
    "1940 to 1979": {"brick_modern": 0.60, "precast": 0.33, "brick_buff": 0.07},
    "from 1980": {"brick_modern": 0.59, "curtain_wall": 0.19, "precast": 0.13, "stone_light": 0.09},
    "undated": {"brick_modern": 0.43, "brick_pressed": 0.18, "precast": 0.17, "curtain_wall": 0.07, "brick_buff": 0.08,
                "stone_schist": 0.07},
}
# a college whose sourced buildings differ from the others': Temple built in pale concrete after the war, and in grey
# stone before it
CAMPUS_OWN_SHARES = {
    "Temple University": {"1940 to 1979": {"precast": 0.55, "brick_modern": 0.35, "brick_buff": 0.10},
                          "before 1940": {"stone_schist": 0.75, "stone_light": 0.25}},
}
SHED_FROM = 1945                   # industrial buildings from this year are sheet metal and block; brick mills before
# No standing building this tall and older than this is of wood: "C, frame and siding" and "D, frame and shingle" on one is a
# slip in the assessor's record (the 22 of them in December 2026 are schools, hospitals, a museum, and an armory), and is not
# used. Newer blocks as tall do carry siding or panels over a frame, and keep it. # heuristic
FRAME_TALL_M, FRAME_TALL_FROM = 18.0, 2000
SIDING_FROM, SIDING_COMMON_BY = 1950, 1990    # aluminium, then vinyl, siding is applied to frame houses in these years
STUCCO_AS_BUILT_FROM = 1900        # a stuccoed building from this year was built stuccoed; an older one was coated later
STUCCO_REFACE_FROM, STUCCO_REFACE_TO = 1900, 2000
REFACE_MIN_AGE = 25                # no later surface sooner than this many years after the building went up
REFACE_YEAR0 = 1800                # year bytes in the bundle count from here
# Roofs. Form (pitched or flat) follows DESIGN.md 10.3; these are the coverings.
ROOF_PITCHED_UNTIL, ROOF_PITCHED_MAX_M = 1830, 15.0             # as app/src/scene/look/materials.ts
ROOF_PITCHED = [(1800, {"wood_shingle": 1.0}), (1850, {"wood_shingle": 0.5, "slate": 0.25, "tin": 0.25}),
                (1900, {"slate": 0.6, "tin": 0.2, "wood_shingle": 0.2}), (1930, {"slate": 0.6, "asphalt_shingle": 0.4}),
                (9999, {"asphalt_shingle": 1.0})]
ROOF_FLAT = [(1850, {"tin": 1.0}), (1900, {"tin": 0.6, "tar": 0.4}), (1950, {"tar": 0.8, "tin": 0.2}),
             (2010, {"membrane_dark": 1.0}), (9999, {"reflective": 0.7, "membrane_dark": 0.3})]
ROOF_GRAVEL_FROM, ROOF_GRAVEL_MIN_M = 1950, 12.0                # large flat roofs of commerce and industry
ROOF_RENEWED_BUILT_BEFORE = 1990   # a standing building older than this has had its roof covering renewed
ROOF_RENEWED_FROM, ROOF_RENEWED_TO = 1960, 2020
# Share of renewed flat roofs that are white or aluminium-coated today, and the years they turned so. Measured on the
# City's orthophotos over the Center City subset (pipeline/ortho.py, reports/ortho_roofs.md): 32% of roofs under 20 m
# read as reflective in 2004, 50% in 2015, 66% in 2025. A change year drawn evenly over 1990 to 2025 reproduces that
# curve (26%, 47%, 66% of the final share). The 2004 class shares are rough: that flight has a green cast.
ROOF_NOW_REFLECTIVE_SHARE = 0.60
ROOF_REFLECTIVE_FROM, ROOF_REFLECTIVE_TO = 1990, 2025
ROOF_NOW_PITCHED_SLATE_KEPT = 0.25 # share of old pitched roofs that keep their covering
# Present-day roof tone from the City's orthophotos (pipeline/ortho.py; `uv run pipeline ortho`)
ORTHO_SERVICE = "https://imagery.pasda.psu.edu/arcgis/rest/services/pasda/PhiladelphiaImagery{year}/MapServer/export"
ORTHO_YEARS = [2004, 2015, 2025] # 2004 is the first colour year (1996 is greyscale)
ORTHO_M_PER_PX = 0.5
ORTHO_TILE_PX = 2048             # the service's maxImageWidth is 4096, but requests that large fail
ORTHO_GRID_ORIGIN = (2660000.0, 305000.0)   # north-west corner of the tile grid, CRS_WORK feet (just outside the city limits)
ORTHO_REQUEST_PAUSE_S = 1.0      # after each tile, per year (pipeline/ortho.py fetches the years side by side)
ORTHO_INSET_M = 1.0              # shrink the footprint so leaning walls and the parapet edge do not count
ORTHO_MIN_PX = 12                # at least this many pixels inside (3 square metres at 0.5 m)
ORTHO_MAX_HEIGHT_M = 20.0        # taller roofs are displaced from their footprints in a photo that is not true-ortho
ORTHO_DARK_MAX_LUM = 0.22        # heuristic, from the luminance table in reports/ortho_roofs.md
ORTHO_REFLECTIVE_MIN_LUM = 0.55  # heuristic, same
ORTHO_GREY_MAX_SAT = 0.18        # heuristic: a white or aluminium roof is nearly grey
# Per-flight colour balance before classing (pipeline/ortho.py color_balance): each channel scaled so the year's median
# roof is grey. Measured on the county: it takes the 2004 flight's green cast from 34% of roofs to 5% and moves the
# reflective share by under 2 points in any year (reports/ortho_roofs.md).   # heuristic
ORTHO_BALANCE = True

# ---------------------------------------------------------------------------
# The City's orthophoto flights and tile caches that the photo-dating review sheets read (pipeline/photodates.py)
# ---------------------------------------------------------------------------
# One entry per flight: key (the folder under data/raw/ortho/ and the year of the photo), and the `layers` value that
# draws the imagery alone (the group layer 0 also draws the mosaic's tile outlines). The services are the yearly
# PhiladelphiaImagery<year> map services on PASDA (ORTHO_SERVICE), read from each service's layer list on 15 Nov 2026.
FIRSTSEEN_FLIGHTS = [
    (1996, "show:3"), (2000, "show:3"), (2004, "show:3"), (2005, "show:3"), (2008, "show:3"), (2009, "show:3"),
    (2010, "show:3"), (2012, "show:3"), (2014, "show:3"), (2015, "show:3"), (2016, "show:9"), (2017, "show:5"),
    (2018, "show:3"), (2019, "show:3"), (2020, "show:3"), (2022, "show:3"), (2023, "show:3"), (2024, "show:0,1,2,3"),
    (2025, "show:3"),
]
# Earlier flights from the City's tile caches on ArcGIS Online (owner basemaps.phl; public, no login; Web Mercator JPEG
# tiles), each fetched at FIRSTSEEN_CACHE_ZOOM around the building a sheet shows. (year, service name).
# The 1928 survey is the Regional Planning Federation's (credit "City of Philadelphia, PhilaGeoHistory Network"); 1959
# and 1975 are DVRPC's (credit "City of Philadelphia, Delaware Valley Regional Planning Commission").
FIRSTSEEN_CACHE_URL = "https://tiles.arcgis.com/tiles/fLeGjb7u4uXqeF9q/arcgis/rest/services/{name}/MapServer/tile/{z}/{y}/{x}"
FIRSTSEEN_CACHES = [(1928, "CityImagery_1928_RPF"), (1959, "CityImagery_1959_DVRPC"), (1975, "CityImagery_1975_DVRPC")]
FIRSTSEEN_CACHE_ZOOM = 18        # about 0.6 m per pixel at Philadelphia's latitude
FIRSTSEEN_CACHE_PAUSE_S = 0.3    # between tile requests

# ---------------------------------------------------------------------------
# Earlier vintages of the City's building footprints (pipeline/vintages.py; reports/vintages.md),
# used by DESIGN.md 6.2 rule 7 (export.clean_years)
# ---------------------------------------------------------------------------
# (key, photo date the footprints were drawn from, PASDA URL). The dates are those the City's metadata gives for the
# imagery behind each vintage: stereo-plotted from aerial photography of 24 March 1996; that layer updated from photography
# of 25 March to 23 April 2004; outlines from Pictometry's leaf-off flight of spring 2015.
VINTAGES = [
    ("1996", 1996.23, "https://www.pasda.psu.edu/download/philacity/data/historic/Buildings/phila-buildings_shp.zip"),
    ("2004", 2004.27, "https://www.pasda.psu.edu/download/philacity/data/historic/Buildings/PhiladelphiaBuildings200712.zip"),
    ("2015", 2015.30, "https://www.pasda.psu.edu/download/philacity/data/PhiladelphiaBuildings2017.zip"),
]
# A footprint of one vintage "has a match" in another when this share of its area is covered by the other's footprints
# (rowhouses are merged into one polygon in the 1996 layer, so the test is area covered, not polygon to polygon).
VINTAGE_MATCH_SHARE = 0.5        # heuristic
VINTAGE_INSET_M = 0.5            # heuristic: shrink each footprint first, so that shared party walls do not count as cover
# Smaller footprints are not dated by the vintages: the 1996 and 2004 layers miss about a fifth of sheds and garages
# under 40 m2, while larger buildings recorded before 1990 are missing from a layer 0 to 1.7% of the time
# (reports/vintages.md).  # heuristic
VINTAGE_MIN_AREA_M2 = 40.0
# ---------------------------------------------------------------------------
# Dating large undated buildings by the first aerial photo that shows them (DESIGN.md 6.2 rule 6c; pipeline/photodates.py,
# data/manual/photo_dates.yaml)
# ---------------------------------------------------------------------------
# The photos on the review sheet: the City's 1928, 1959, and 1975 tile caches (FIRSTSEEN_CACHES) and its 1996 and 2025
# orthophotos (FIRSTSEEN_FLIGHTS).
PHOTO_REVIEW_YEARS = [1928, 1959, 1975, 1996, 2025]
# Which buildings are reviewed: no assessor year, footprint over this, standing in the scene before this year, and
# present in the 1996 footprint layer (rule 6b dates the rest).
PHOTO_REVIEW_MIN_AREA_M2 = 1000.0
PHOTO_REVIEW_BEFORE = 1900.0
PHOTO_REVIEW_ROWS_PER_SHEET = 10
PHOTO_CHIP_MARGIN_M = 15.0       # ground shown around the footprint on each chip
PHOTO_CHIP_M_PER_PX = 0.4        # the chips are drawn at this scale (the caches are about 0.46 m per pixel at zoom 18)
# The interval each call stands for: (after, by) in years, the building first seen in the photo of year `by` and not in
# the one before. A start outside the interval is redrawn inside it by hash. "before 1928" caps the start at 1928 (None
# after); "cannot tell" leaves the start alone.
PHOTO_INTERVALS = {
    "before 1928": (None, 1928.0),
    # present in 1959, the 1928 photo too soft to read: a cap only, like "before 1928"
    "by 1959": (None, 1959.0),
    "1928-1959": (1928.0, 1959.0),
    "1959-1975": (1959.0, 1975.0),
    "1975-1996": (1975.0, 1996.0),
    # not standing in 1959; the 1975 photo does not decide (cleared ground and a new flat roof look alike in it)
    "1959-1996": (1959.0, 1996.0),
    # the 1996 photo shows the frame going up  # heuristic: in use within two years
    "under way 1996": (1996.0, 1998.0),
    # a different building stands there in 2025 than in 1996, on an outline the 1996 layer covers (rows merged in it)
    "after 1996": (1996.0, 2025.0),
    "cannot tell": (None, None),
}
DEMOLITIONS_TABLE = "demolitions" # L&I completed demolitions on the Carto SQL API, 2007 on

# ---------------------------------------------------------------------------
# Sanborn atlas of Philadelphia, 1916 to 1929, Library of Congress (the build inputs' table)
# ---------------------------------------------------------------------------
# The 1916 shares in materials (pipeline/materials.py sanborn_district_frame)
SANBORN_SHARE_COLUMN = "frame_share_weighted"   # which share of material_counts_sanborn1916.csv the houses of 1900 on take
SANBORN_DISTRICT_MIN_BLOCKS = 30                # a district's share is used only with at least this many measured blocks

# ---------------------------------------------------------------------------------------------------------------------
# The street at the scale of a block. Sourced values were read in the source's own text on 2026-12-05; everything
# else is `# heuristic`.
#   PSES: Philadelphia Streets Engineering Standards, 2025-03-11, section 2.5 (pp. 2-20 to 2-22),
#     https://www.phila.gov/media/20250314091313/Philadelphia-streets-engineering-standards-PSES-2025-03-11.pdf
#   75 Pa.C.S. 3353(a): https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/75/00.033.053.000..HTM
FT = FT_TO_M
STREET_SOURCED = {
    "parking_space_m": (20 * FT, 7 * FT),   # the City's standard on-street space, 20 ft by 7 ft (OTIS, Bicycle Corral Guidelines, 2016, p. 5)
    "parking_lane_m": (7 * FT, 8 * FT),     # PSES 2.5.3: "7 feet (minimum), 8 feet (Recommended)"
    "bike_lane_m": (5 * FT, 6 * FT),        # PSES 2.5.3: one-way "5 feet (Minimum), 6 feet (Recommended)"
    "bike_two_way_m": (10 * FT, 12 * FT),   # PSES 2.5.3: two-way "10 feet (Minimum), 12 feet (Recommended)"
    "daylight_m": 20 * FT,                  # 75 Pa.C.S. 3353(a)(2)(iii): not "within 20 feet of a crosswalk at an intersection"
    "stop_bar_signal_m": 12 * FT,           # PSES 2.5.2 C: "at 12 feet from the edge of the crosswalk" at a signal
    "long_line_m": 6 * 0.0254,              # PSES 2.5.2 B: "All long lines should be 6-inch white"
}
# heuristic: sizes of things no opened source gives (metres). Tuned by eye. A car kind is (length, width, height); the mesh's proportions are in app/src/scene/streetsMeshes.ts.
STREET_HEURISTIC = {
    "crosswalk_width_m": 3.0,       # heuristic: the band people cross in
    "crosswalk_bar_m": 0.6,         # heuristic: continental bars 0.6 m wide, 0.6 m apart
    "stop_bar_m": 0.45,             # heuristic
    "car_gap_m": 0.9,               # heuristic: space between parked cars, bumper to bumper
    "car_from_curb_m": 0.25,        # heuristic: a parked car's side from the curb face
    "sidewalk_fallback_m": 3.0,     # heuristic: sidewalk width where no parcel line is known
    "curb_height_m": 0.15,          # heuristic: about 6 in
    "curb_top_m": 0.18,             # heuristic: the curb's top, drawn as a lighter band
}


# The street by rule (`pipeline streets`). Sourced:
#   CSH: Philadelphia Complete Streets Design Handbook (2024): 4.7.1 Lane Width (p.124),
#     4.9.3 Curb/Corner Radii (p.144).
STREETS_CLASSES = (2, 3, 4, 5)          # arterials, collectors, and locals; expressways (1) and ramps (6) have no curb life
STREETS_SOURCED = {
    "travel_lane_min_m": 9 * FT,        # CSH p.124: "many streets throughout the City have 9' travel lanes"
    "corner_radius_m": 10 * FT,         # CSH p.144: "Many existing curb radii are 10 to 12' or smaller"
}
STREETS_HEURISTIC = {
    "yield_two_way_m": 14 * FT,         # heuristic: a two-way local street's shared travel width between parked cars
    "lanes_two_way": 2,                 # heuristic: travel lanes, at least, on a two-way street above a local
    "building_probe_m": 30.0,           # heuristic: how far past the curb a building line is looked for
    "front_max_m": 8.0,                 # heuristic: a building within this of the curb fronts the sidewalk
    "front_share_min": 0.4,             # heuristic: a side with buildings at fewer of its points has no building line
    "corner_angle_deg": (30.0, 150.0),  # heuristic: corners outside this range are skewed; their angle is held to it
}
# heuristic: how full the curb is. No source gives how often a corner has a car on it; tuned by eye against counts on
# orthophotos.
STREETS_DRESS = {
    "occupancy": {"commercial": 0.8, "residential": 0.9, "open": 0.55},   # share of legal spaces with a car
    "commercial_min": 0.3,          # a side is commercial where this share of its fronting buildings are
    "p_corner": 0.3,                # a car parked into a corner's clearance, per clearance
}
# Parked cars along today's curbs citywide (`pipeline parked`, docs/parked_cars.md; app/src/scene/parked.ts). Illustrative
# detail (DESIGN.md 2 rule 8): placed by rule in the legal stretches of `pipeline streets`, counted nowhere.
PARKED_DATA = {
    # The cars stand on today's curbs, so they start at that data's date less the scene's 1.5-year fade-in: the street centreline and OPA extracts `pipeline streets` reads
    # were fetched in November 2026 (data/raw/MANIFEST.json), so the cars are whole in 2026 and absent before 2024.5.
    "from_year": 2024.5,
}
PARKED_HEURISTIC = {
    # A parked car's kind by hash: the street places' shares (tools/make_streets_trial.py CAR_SHARE) with a few vans.
    "kinds": (("suv", 0.40), ("car", 0.40), ("hatch", 0.14), ("van", 0.06)),
    # (length, width) of each kind, metres, for spacing: the street places' (tools/make_streets_trial.py CAR_SIZE); the
    # app's mesh takes the rest of its form from streetsMeshes.ts KINDS.
    "sizes": {"car": (4.75, 1.85), "suv": (4.85, 1.95), "hatch": (4.30, 1.80), "van": (5.95, 2.05)},
    "start_gap_m": 0.5,     # the first car's bumper past the start of a legal stretch
    # Occupancy, the share of legal spaces with a car, by kind of side (commercial, residential, or open): the street
    # places' STREETS_DRESS occupancy, tuned on counts from orthophotos at one junction. A City count on Washington Avenue
    # (2023) found average hourly occupancy of 59 to 85% on its parking spaces, and over 90% in 2017 (docs/sources.md).
    "occupancy": STREETS_DRESS["occupancy"],
    # Quiet streets: a local street (class 5) whose buildings are detached houses, this share of them or more, parks by its
    # houses and not by its curb: `per_building` cars a building, up to the occupancy above. Measured on the City's 2025
    # aerial photos over the 51 blocks this thins, of three random samples (data/manual/parked_quiet_counts.csv; 287 cars,
    # 484 buildings; 90% range by resampling the blocks 0.51 to 0.68). heuristic: one photo by day, and evenings may be fuller.
    # A building is of the nearest street within `reach_m`, if its outline is `min_sqft` or more (not a garage).
    "quiet": {"detached_min": 0.7, "per_building": 0.6, "reach_m": 60.0, "min_sqft": 500.0},
    "p_corner": STREETS_DRESS["p_corner"],   # a car parked into a corner's clearance, per clearance of a parked side
    "corner_gap_m": (0.3, 1.5),              # its bumper this far past the crosswalk's far edge (uniform by hash)
    "station_gap_m": 0.3,                    # a car nearer than this to an Indego station in the parking lane is left out
    "pos_step_m": 0.005,                     # positions in the app's file, in steps of this from their tile's corner
    "tile_m": 256.0,                         # the app loads and draws cars by these scene tiles
    # heuristic: no cars on a side of these street classes (2, the major arterials) with no building along it. The
    # cross-section allows parking there by width alone, and drawn cars read as parked along the park drives and the
    # Boulevard in the review shots.
    "open_side_classes": (2,),
    # Cars stand on the drawn ground, so a street with a height profile of its own (a bridge, a dip) has none. These
    # segments keep theirs: their profile lies on the ground (47th Street's block at 320285: within 1 cm at every vertex).
    "level_profile_segs": (320285,),
    # heuristic: nor on a side of any class with no building along it on a road through a park, where every side's
    # curb has its middle in PPR Properties (data/raw/parks.geojson): the drives through Fairmount, Pennypack, and the
    # other parks. A street that only borders a park keeps its cars.
}
# Legal curb parking supply: what is removed from each curb, applied in this order by
# `pipeline streets` (reports/streets.md gives the total after each). Sourced:
#   75 Pa.C.S. 3353(a)(2)(iv): not "within 30 feet upon the approach to any flashing signal, stop sign, yield sign or
#     traffic-control signal"; (ii): not "within 15 feet of a fire hydrant".
#   PSES 2025: "Typical curbside bus zone length is 90 feet for far-side stops, 100 feet
#     for near-side stops, and 150 feet for midblock stops".
STREETS_SUPPLY_SOURCED = {
    "approach_m": 30 * FT,
    "hydrant_m": 15 * FT,               # each way along the curb
    "bus_zone_m": {"far": 90 * FT, "near": 100 * FT, "mid": 150 * FT},
}
STREETS_SUPPLY_HEURISTIC = {
    # an approach is controlled (stop sign or signal) unless its street outranks every street it crosses there; a node
    # where two or more different arterials (classes 2 and 3) meet is signalled. No control layer was found.
    "signal_classes": (2, 3),
    "bus_stop_max_m": 12.0,             # a stop farther than this from every curb line is not on one
    # SEPTA's stop names end "- FS" (far side) or "- MBFS"/"- MBNS" (mid-block); the rest are taken as near side
    # Hydrants: the Cityworks copy of PWD's layer has no confirmed licence, so hydrants are placed by length: its count
    # of active hydrants (25,978) over the curb length of the street sides here, one per this many
    # metres of side, at a hashed position.
    "hydrant_every_m": 285.0,
    # Driveways: a residential parcel with a sheltered garage space (OPA garage_spaces > 0) built in or after this year
    # has a curb cut at its front; older garages are taken to be on rear alleys.
    "garage_front_from_year": 1945,
    "apron_m": 10 * FT,                 # one garage's curb cut
    "parcel_curb_max_m": 40.0,          # a parcel point farther than this from every curb line fronts none
    # Bike lanes (City Bike Network, streets.bike_lanes; docs/road_markings.md section 3): `grouping` says whether a
    # two-way street has a lane on each side or on one, and `bikeside` which side, relative to the direction of traffic
    # (on a two-way street, to the drawn direction). Checked against PPA's surveys (Chestnut's Bus/Bike lane and Pine's
    # lane fall on the sides PPA counts as parked) and OpenStreetMap's `cycleway` tags. A lane in the roadway takes its
    # width (PSES minimum, STREET_SOURCED bike_lane_m and bike_two_way_m) plus this buffer where separated by posts;
    # where the rest no longer leaves room for a parking lane, the bike side's parking goes first. A Bus/Bike lane is
    # the curb lane, so that side never parks. Sidepaths and lanes on the sidewalk's level are off the roadway.
    "bike_separated_buffer_m": 3 * FT,
    "bike_in_roadway": ("Painted Bike Lane", "On-Street Separated Bike Lane", "Advisory Bike Lane"),
    "bike_orphan_m": 8.0,   # heuristic: a record whose segment the City has since renumbered goes to the segments of its
                            # street with no record of their own whose middle lies within this of its line
    "bike_curb_lane": ("Bus/Bike Lane",),
}


# --- Road markings (pipeline/markings.py; docs/road_markings.md) ------------------------------------------------------
# OSM highway classes read for lane counts and `lane_markings` (pipeline fetch --only osm_markings)
MARKINGS_OSM_HIGHWAYS = ("motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
                         "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "living_street")
MARKINGS_CLASSES = (2, 3, 4, 5)       # roads classes that take city-street markings (the cross-section, crosswalks, stop bars)
# Expressways (roads cls 1) and ramps (cls 6) take edge and lane lines along their whole length (markings.highway_section)
MARKINGS_HIGHWAY = {
    "classes": (1, 6),
    "edge_required": (1,),            # MUTCD 11th edition 3B.10 (2009: 3B.07 para 01): edge lines "shall be placed" on freeways and expressways;
                                      # ramps are not named there, so a ramp's edge lines are drawn by rule
    "edge_inset_m": 0.3,              # heuristic: an edge line this far in from the drawn road's edge
    "lane_m": 12 * FT_TO_M,           # heuristic: travel lane width used to count lanes where OSM has none
}
# The striped gore where expressways and ramps part or join (pipeline/gores.py). heuristic, all but what the MUTCD's
# 11th edition says of the lines (3B.08) and chevrons (3B.25): the edges are compared every step_m, reach_m from the fork
# at most; they have parted once parted_m apart; one broken line divides the lanes before that where it is at least
# divide_min_m long; a chevron every chevron_m where the gore is at least least_m wide, its stroke stripe_m wide.
MARKINGS_GORE = {"step_m": 1.0, "reach_m": 260.0, "parted_m": 0.3, "divide_min_m": 12.0, "chevron_m": 5.0,
                 "least_m": 0.8, "stripe_m": 0.3}
# Traced paint (pipeline/traced.py, docs/road_markings.md 7).
# heuristic: set on the tuning blocks
MARKINGS_TRACED = {
    "line_conf": 0.6,                 # the share of a line's length that must have been seen
    "join_m": 25.0, "join_off_m": 0.35,   # two pieces this near, and this nearly in line, are one line
    "least_m": 12.0,                  # a shorter line is left out
    "reach_m": 14.0,                  # a line that stops this near the block's end goes on to it
    "block_share": 0.7,               # a block is used when its lines run along this share of it ...
    "share_of_rule": 0.6,             # ... and are at least this share of the number the rule would draw
    "lane_m": (2.3, 4.8),             # the width of a lane between two traced lines
    "median_side_m": 3.5,             # a one-way roadway's yellow line lies this near its left edge
    "edge_room_m": 1.0, "edge_share": 0.5,   # ... and one further than this from it runs along this share of the block
    "track_share": 0.35,              # on a trolley street, a yellow line between the tracks runs along this share of the block
    "seen_m": 1.0,                    # ... and lies this near where the block's colour shows yellow
    "strip_m": 1.4,                   # between such a line and the median, a strip this wide has yellow diagonals
    "smooth_m": 20.0,                 # a line's course is its running middle over this length
    "band_m": 1.0,                    # a white line this near a recorded bike lane or buffer is that lane's or its buffer's edge
}
# Yellow lines looked for in the 2025 photos at half a metre a pixel (tools/read_yellow_lines.py, pipeline/yellow_lines.py;
# docs/road_markings.md 8). heuristic: set on blocks looked at by eye and on the pilot streets' 3-inch readings
YELLOW_READ = {
    "along_m": 0.5, "across_m": 0.25,  # the photo is sampled this finely along the street and across it
    "beside_m": 2.5,                  # a place's colour is set against the paving this far either side
    "shade": 70.0,                    # darker than this (of 255) is shade, a dark car, or a dark roof
    "clip": 0.12,                     # one place counts for this much at most, so a yellow car is not a line
    "slope": 0.02,                    # a line runs at most this far aslant of the drawn roadway, a metre along
    "piece_m": 6.0, "piece_tint": 0.012,   # the block's pieces, and the tint a piece shows a line by
    "sun": 0.35,                      # less of the block than this in the sun: not read
    "least_m": 20.0, "corner_m": 10.0,     # the shortest street read, and the length left out at each corner
    "curb_m": 2.2, "within_m": 3.5,   # a centre line is looked for clear of the curb lanes, this near the middle
    "edge_out_m": 2.0, "edge_in_m": 4.5,   # a median's line is looked for from outside the drawn edge to inside it
    "seen_tint": 0.022, "seen_share": 0.65,    # a line is there: this much yellower, along this share of the block's pieces
    "off_m": 2.0, "seen_tint_off": 0.035,      # ... or, on a quiet street, this much where it is this far off the middle
    "none_tint": 0.016, "none_share": 0.5,     # ... and not there under either; between the two, the photo cannot tell
    "main_classes": (2, 3), "none_tint_main": 0.012,   # a main street has none only where the photo shows next to nothing
    "edge_tint": 0.028,               # the line beside a median is there from this tint
    "carry": 3,                       # a block the photo cannot tell is taken from its street's blocks this many away
}
# Where a street's lines carry on through a node because nothing crosses the street there (markings.carried_ends).
# heuristic, all: set on the City's junctions counted by angle and looked at in the 2025 photos
MARKINGS_CARRY = {
    "probe_m": 15.0,                  # a road's direction at its end is taken over this length
    "turn_deg": 30.0,                 # the street goes on within this of straight ahead
    "slip_deg": 45.0,                 # a road that meets the street at this or less joins or leaves it; at more it may be crossed to
    "meet_most_m": 2.5,               # a line of one piece and one of the next this near each other at the node are one line
    "meet_per_m": 10.0,               # ... which eases over along this many metres for each metre between them
    "meet_at_m": 1.0,                 # ... where both reach the node to within this
    "short_m": 5.0, "most_short": 15,     # the validator's: how many ends' lines may stop farther than this from the node
}
# How well a road's pieces meet at a node (pipeline/road_joins.py): what is measured, not what is drawn. # heuristic
ROAD_JOINS = {
    "turn_deg": 35.0,       # a road goes on through a node where it turns less than this
    "beside_deg": 40.0,     # another road there runs along with it within this angle (a fork's branch), and crosses or leaves it at more
    "probe_m": 8.0,         # a road's direction at its end is taken over this length
    "look_m": 80.0,         # a line that ends farther than this from the node does not belong to the join
    "same_line_m": 1.8,     # two pieces' lines within half a lane are one line: farther apart, one stops and another starts
    "reach_m": 0.5,         # a lane line that ends farther than this from the node is carried on to it (`join_lines`) ...
    "clear_m": 0.9,         # ... unless it would come this near a crosswalk, a stop bar, or another road's line
    "ease_per_m": 10.0, "ease_least": 3.0,      # a line eases over to its other half along this many metres for each metre between them, or on a short piece along no less than the second
    "step_m": 1.0, "jump_m": 0.5, "gap_m": 5.0,     # a join is abrupt where a curb steps this far, a line jumps this far sideways, or stops this far short of its other half
    "most": {"curb step, plain": 8, "curb step, fork": 30, "curb step, ramp": 0, "line jump": 8, "line gap": 390},     # the joins that are: `validate` fails above these; lower them when the counts fall
}
MARKINGS_SOURCED = {
    "line_m": 6 * 0.0254,             # PSES 2.5.2 B: "All long lines should be 6-inch white"; MUTCD 11th edition 3A.04: normal line 4 to 6 in
    "dash_m": 10 * FT_TO_M,           # MUTCD 11th edition 3A.04: broken lines "10-foot line segments and 30-foot gaps"
    "gap_m": 30 * FT_TO_M,
    # MUTCD 11th edition (2023) Figure 3B-12: lettering and arrows "8' TYP.". One arrow to a
    # turning lane, as painted on the streets looked at (3B.23 para 04 asks for two; the second is the word ONLY there)
    "arrow_m": 8 * FT_TO_M,
    "stop_bar_signal_m": 12 * FT_TO_M,  # PSES 2.5.2 C: the stop bar "at 12 feet from the edge of the crosswalk" at a signal
    "parking_lane_m": 7 * FT_TO_M,    # PSES: "assume the parking lane is 7 feet wide"
    "bike_lane_m": 5 * FT_TO_M,       # PSES minimum, as `pipeline streets` takes it
    "bike_two_way_m": 10 * FT_TO_M,   # PSES 2.5.3: the two-way minimum, as `pipeline streets` takes it
    # MUTCD 2009 9C.07 para 06: shared lane markings "spaced at intervals not greater than 250 feet"
    "sharrow_every_m": 250 * FT_TO_M,
    "sharrow_clear_m": 4 * FT_TO_M,   # MUTCD 9C.07 (11 ft from the curb beside a 7 ft parking lane, 4 ft where none);
                                      # Handbook 4.5.10: 4 ft from the parking lane's edge
    "sharrow_m": 40 * 0.0254,         # MUTCD Figure 9C-9: 40 in wide, 112 in long
    "dash_old_m": 15 * FT_TO_M,       # 1948 and 1961 MUTCD: broken lines "a 15-foot stripe with a 25-foot gap" (NCHRP 4-28, TTI, pp. 4, 6)
    "gap_old_m": 25 * FT_TO_M,
    # The 1971 MUTCD established yellow for centre lines between opposing traffic; "white could no longer be used for a
    # centerline" (NCHRP 4-28, TTI, p. 6). When Philadelphia repainted is not sourced: yellow_from is a heuristic year.
    "yellow_from": 1974,
}
MARKINGS_OSM_YEAR = 2026 - SCENE_FADE_YEARS   # a marking known only from the OSM extract (2026-09-30) and with no other date:
                                      # the extract's year less the scene's fade, so it is whole by 2026
MARKINGS_HEURISTIC = {
    "from_year": 1930,                # heuristic: no painted marking is drawn before this year (docs/road_markings.md 4)
    "double_gap_m": 0.10,             # heuristic: the space between the two lines of a double centre line
    "lane_m": 11 * FT_TO_M,           # heuristic: travel lane width used to count lanes where OSM has none
    "lane_min_m": 2.6,                # heuristic: a recorded lane count is cut so no lane is narrower than this (parking by rule takes 7 ft a side)
    "two_way_min_m": 2 * 10 * FT_TO_M,  # heuristic: a two-way local street gets a centre line only if its travel width holds two 10 ft lanes
    "parking_line_classes": (2, 3),   # heuristic: the parking lane's edge line is drawn on arterials only
    "buffer_m": 3 * FT_TO_M,          # as `bike_separated_buffer_m`: the separated lane's buffer
    "bus_lane_m": 11 * FT_TO_M,       # heuristic: a bus lane's width
    "bike_symbol_every_m": 250 * FT_TO_M,   # heuristic: MUTCD 9C.04 gives "periodic intervals" and no number for the lane symbol;
                                      # the shared lane marking's 250 ft
    "bike_symbol_lead_m": 4.0,        # heuristic: the first symbol this far past where the lane starts at a corner
    "bike_symbol_m": 18 * 0.3048,     # MUTCD Figure 9C-3: symbol, gap, and arrow of 72 in each
    "bike_centre_gap_m": 0.4,         # heuristic: from a street's middle to a lane beside it (American Street)
    "raised_buffer_m": 1 * FT_TO_M,   # Handbook 4.5.7: a raised lane's least buffer beside a travel lane
    "crosswalk_m": 3.0,               # as the street places' crosswalk_width_m
    "stop_bar_m": 0.45,               # as the street places' stop_bar_m
    # MUTCD 11th edition 3B.06 para 07: a solid white lane line on the approach to an intersection beside a turning lane.
    # Between through lanes Philadelphia paints it too: 27 to 31 m on the approaches looked at on Market Street, Broad
    # Street, and JFK Boulevard in the 2025 photos.
    "solid_approach_m": 30.0,         # heuristic: a lane line is solid this far back from a signal's stop bar,
    "solid_turn_max_m": 60.0,         # heuristic: ... and beside a turning lane as far as the lane is recorded, up to this
    "arrow_back_m": 9.0,              # heuristic: a turning lane's arrow ends this far back from where the lines stop (4 to 15 m in the photos)
    "facing_gap_m": 7.0,              # heuristic: a middle turning lane's two facing arrows stand this far apart (6 to 10 m in the photos),
    "facing_back_m": 12.0,            # heuristic: ... a pair this far in from each end of the lane,
    "facing_apart_m": 40.0,           # heuristic: ... where that leaves this much between the pairs; else one pair in the middle
    # A painted median, where the state records one (lane_plan.with_median): a double yellow line each side and yellow
    # diagonals (MUTCD 11th edition 3J.03 para 02), as wide and spaced as on North Broad Street in the 2025 photos.
    "median_m": 3.0,                  # heuristic: its width,
    "median_lane_m": 3.0,             # heuristic: ... beside lanes at least this wide: two each way on North Broad Street, as in
                                      # the photos, where OSM has three, with the parking lanes
    "median_stripes": 3,              # heuristic: this many diagonals near each end of a block,
    "median_stripe_apart_m": 2.8,     # heuristic: ... this far apart along the street,
    "median_stripe_m": 0.4,           # heuristic: ... each this wide,
    "median_back_m": 8.0,             # heuristic: ... the first this far in from the median's end
    "least_travel_m": 2.4,            # heuristic: a street with less than this between its bike lanes and parked cars has no lane for traffic
    "most_crowded": 15,               # ... and how many such street segments the validator lets pass
    "centre_taper_m": 20.0,           # heuristic: where a turning lane opens, the centre line moves over to it across this length
    "stop_bar_stop_m": 4 * FT_TO_M,   # heuristic: a stop bar 4 ft before the crosswalk at a stop sign
    "crossing_snap_m": 12.0,          # heuristic: an OSM crossing this near a crosswalk's band, along the leg, is its record
    "crosswalk_merge_gap_m": 3.0,     # heuristic: crosswalks on one street with less than this between their bands are one crossing (markings.merge_crosswalks)
    "way_moves_m": 0.5,               # heuristic: ... and moves with a strip that a fork moved by this much or more (network.fork_shift);
    "way_share": 0.6,                 # heuristic: ... drawn square across the street where it then crosses less than this share of what it did
    "way_min_m": 1.5,                 # heuristic: a crosswalk along an OSM crossing way keeps its pieces on the drawn roadway this long or longer
    "rule_yield_m": 30.0,             # heuristic: no crosswalk by rule at a signal end where OSM records a crossing across the leg this near the junction
    "clear_share": 0.5,               # heuristic: a line by rule that a trolley's path leaves less than this of is left out whole
    "arrow_box_m": 1.7,               # heuristic: the width of the path a lane's arrow is painted in (look/markings.ts draws the arrow)
    "stop_gap_m": 1.0,                # heuristic: lines end this short of a stop bar or crosswalk
}

# --- Running track OpenHistoricalMap lacks (pipeline/rail_gaps.py, tools/make_rail_running.py). Of OSM's running track in
# the scene, three quarters lies within 15 m of the rail layer's lines and nearly all the rest over 100 m from any.
RAIL_GAP = {
    "missing_m": 40.0,       # heuristic: OSM running track farther than this from every scene rail is missing from the scene
    "join_m": 15.0,          # heuristic: a filled stretch is carried on until it is this near the scene's own track ...
    "carry_m": 400.0,        # heuristic: ... but not farther than this past the stretch that is missing
    "min_m": 60.0,           # heuristic: shorter stretches are left out
    "tunnel_m": 300.0,       # heuristic: a tunnel this long is a subway's kind, not drawn; a shorter one is an underpass
    "grade": 0.045,          # heuristic: the added track leaves its bridges, and reaches its ends, no steeper than this (under RAIL_CHECK_GRADE_MAX)
    "beside_m": 15.0,        # heuristic: two lines whose centres are this near, ...
    "level_m": 1.0,          # heuristic: ... and whose heights are this near, are drawn on one level (rail_gaps.ease_base)
    "end_m": 30.0,           # heuristic: a piece's end this short is held off the slope it runs out on (the bank beside a bridge)
}

# --- Small islands in the middle of a street (pipeline/islands.py), from the City's Curbs layer (tools/curb_coverage.py)
ISLANDS = {
    "fcode": 1032,           # the layer's islands
    "from_year": 2026 - SCENE_FADE_YEARS,   # the layer has no dates: drawn whole by 2026, and never before its street
    "classes": (2, 3, 4, 5),  # the road classes whose strip may hide one; not expressways, whose medians are barriers
    "min_m2": 6.0,           # heuristic: smaller ones are signal and sign bases, hardly seen
    "max_long_m": 40.0,      # heuristic: a longer one is a divided road's median (pipeline/divided.py)
    "on_road_min": 0.6,      # heuristic: this share of it lies on the drawn strips, or it is a corner or a verge, not in the road
    "warm_min": 0.045,       # heuristic: planted where its colour on the 2025 photo, (red - blue) / brightness, is this much warmer than
                             # the asphalt round it (soil, grass, and mulch are; concrete is not); by eye on every island, about 4 wrong
    "ring_m": (1.0, 4.0),    # heuristic: the asphalt round it: from this far to this far outside its edge
    "paved_classes": (6, 7, 8, 9),   # EnviroAtlas: barren, structures, other impervious, roads: paved, where there is no photo
    "height_m": 0.15,        # heuristic: a kerb's height (STREET_HEURISTIC curb_height_m)
    "pave_m": 14.0,          # heuristic: the street's own paving is drawn this far round an island, where the strip leaves it out
    "pave_lap_m": 0.8,       # heuristic: ... running this far over the strip's edge, so no ground shows between them on a slope
    "pave_sliver_m": 0.2,    # heuristic: paving that passes the strip by less than this is the two outlines' own difference, and goes
    "lane_m": 3.0,           # heuristic: no parked car this near an island: a lane's width to pass it
    "line_gap_m": 1.0,       # heuristic: a painted line ends this far from an island ...
    "line_min_m": 3.0,       # heuristic: ... and a piece shorter than this is left out ...
    "stop_bar_min_m": 1.0,   # heuristic: ... or, of a stop bar, a piece shorter than this
    "car_half_m": 0.9,       # half a car's width, for the check that none runs over an island
    "car_clear_m": 0.4,      # heuristic: a moving car passes an island with this much to spare
    "steer_ease_m": 25.0,    # heuristic: its line eases aside over this length before an island, and back after it
    "steer_max_m": 4.0,      # heuristic: where it would have to move farther than this, no car is drawn beside the island
    "line_width_max_m": 0.5,  # the check's painted lines are the thin ones: not crosswalks
    "tree_cells_min": 12,    # heuristic: an island with fewer 1 m survey cells is too small to say it has a tree ...
    "tree_cover_min": 0.4,   # heuristic: ... and this share of its cells must have a tree over them
    "tree_q": 0.75,          # heuristic: its height is what this quantile of those cells reaches, not a neighbour's branch at the edge
    "tree_crown_per_h": 0.6,  # heuristic: its crown's width for its height, an open-grown shade tree's; meets its neighbours'
}

# --- OpenStreetMap layers the scene drew nothing of: street trolley track, cemeteries, subway and El entrances
# (pipeline/osm_features.py; docs/osm_features.md). Read from the PA extract of OSM_RAIL_EXTRACTS (`pipeline fetch
# --only osm_features`).
OSM_FEATURES_FROM = 2026 - SCENE_FADE_YEARS   # each of the three starts at the extract's year (Geofabrik, 30 September
                                      # 2026) less the fade, so it is whole by 2026; confidence 0; never before its street
TRAM_TRACK = {
    "street_m": 6.0,                  # heuristic: a tram way within this of a City centreline (reports/osm_coverage_unused.md 4) runs in the street
    "min_piece_m": 4.0,               # heuristic: street-running pieces shorter than this are dropped
    "services": ("", "crossover", "siding", "spur"),   # tram ways kept by `service`; yard (depot) track is off the street
    "gauge_m": 1.581,                 # OSM `gauge` on SEPTA's trolley track (1581 mm); used where a way has none
    "head_m": 0.075,                  # heuristic: the rail head's width, about 3 in, as drawn
    "groove_m": 0.04,                 # heuristic: the flangeway of a grooved girder rail, inside the head
    "envelope_m": 1.3,                # heuristic: half a trolley car's width (about 2.6 m); a lane line by rule inside it is dropped
}
CEMETERY = {
    "cell_m": 2.0,                    # the grid the LiDAR tree mask is read on inside a cemetery
    "min_field_m2": 40.0,             # heuristic: open ground smaller than this takes no grave rows
    "simplify_m": 0.8,                # the outlines of the field, the lawn, and the drives, simplified together
    "woods_m": 24.0,                  # heuristic: tree cover more than twice this across is a wood and takes no graves; less is one or a few big trees over graves
    "shade_m": 2.0,                   # the outline of the tree cover, simplified: it says only where the lawn gives way to the trees' green far off
    "clear_m": 0.5,                   # heuristic: no grave nearer than this to a drive or a walk
    "clear_building_m": 1.2,          # heuristic: nor than this to a building
    "row_clear": 3.5, "row_windows": 8,           # heuristic: a measured row direction (tools/measure_grave_rows.py) is taken when this clear over this many windows,
    "row_near_deg": 8, "row_clear_near": 2.0, "row_windows_near": 4,   # or when this near one of the lot's own two directions and this clear
    "keep": 0.8, "keep_small": 0.5,   # heuristic: the share of places along a row that have a stone, and in a small ground, where rows are old and broken
    "small_ha": 3.0,                  # heuristic: a ground under this is small
    "clear_edge_m": 1.0,              # heuristic: no grave nearer than this to the ground's own edge, where its wall or fence stands
    "row_m": 3.2,                     # heuristic: rows of graves this far apart (a plot about 8 ft long, and the walk behind its stones)
    "stone_pitch_m": 1.3,             # heuristic: stones along a row this far apart (a plot about 4 ft wide)
    "stone_w_m": 0.8,                 # heuristic: a headstone's width
    "stone_d_m": 0.25,                # heuristic: a headstone's depth, seen from above
    "drive_m": {"service": 3.5, "track": 3.0, "unclassified": 4.0, "residential": 4.5},   # heuristic: a drive's width where OSM gives none
    "walk_m": 1.5,                    # heuristic: a footway's or path's width where OSM gives none
    "drive_kinds": ("service", "track", "unclassified", "residential", "footway", "path", "pedestrian"),
}
SUBWAY_ENTRANCE = {
    "stair_w_m": 6 * FT_TO_M,         # heuristic: a stair opening 6 ft wide
    "stair_l_m": 15 * FT_TO_M,        # heuristic: and 15 ft long, its long side along the nearest street
    "rail_h_m": 42 * 0.0254,          # heuristic: its guard 42 in high (the usual guard height of US building codes)
    "rail_t_m": 0.10,                 # heuristic: the guard's thickness as drawn
    "el_lines": ("frankford-el", "mfl-el-west", "mfl-69th-approach", "mfl-ramp-west", "mfl-i95"),   # today's El (data/manual/rail_elevated.geojson ids from OSM)
    "el_m": 40.0,                     # heuristic: an entrance within this of today's El is an El stair (rising steps), else a subway stair
    "street_m": 40.0,                 # the nearest street within this sets the stair's direction (else it runs north-south)
    "curb_gap_m": 0.2,                # heuristic: a stair and its guard stand at least this far from the drawn roadway
    "clear_m": 8.0,                   # heuristic: a stair that would stand in a building, a roadway, or another stair moves up to this far
}

# --- Footprints that no longer stand (pipeline/gone.py; DESIGN.md 6.2 rule 9; reports/gone_footprints.md) ---
GONE_INSET_M = 0.5               # heuristic: footprints shrink this much before measuring, so a neighbour's wall in an edge cell does not count
GONE_ROOF_MIN_M = 2.0            # a cell with a building point this high above the ground is roof (as LIDAR_MIN_HEIGHT_M)
GONE_TREE_MIN_M = 2.0            # a cell with a tree point this high (and no building point) is under trees
GONE_MIN_CELLS = 4               # heuristic: fewer one-metre cells than this (after the inset) is too small to measure
GONE_MAX_ROOF_SHARE = 0.10       # heuristic: under this share of roof cells the footprint stood on bare ground in the survey
GONE_PARTIAL_ROOF_SHARE = 0.40   # heuristic: between the two shares the evidence is mixed (listed, kept standing)
GONE_MAX_TREE_SHARE = 0.50       # heuristic: a roofless footprint with this share of tree cells or more may be hidden by branches (listed, kept)
GONE_PERMIT_MAX_ROOF_SHARE = 0.40  # heuristic: a recorded demolition ends the footprint unless the survey shows a roof over this share
GONE_DEMO_KINDS = ("FULL", "FULLC", "CASE", "FULL DEMOLITION", "MAJOR DEMOLITION", "CITY DEMOLITION")   # L&I typeofwork codes of a whole building's demolition (CASE: City demolitions of unsafe buildings before 2020)
GONE_DEMO_AFTER = 2015.3         # heuristic: a demolition completed before the City's outlines were last redrawn (the 2015 flight) took down an earlier building
GONE_DATA_REACH_M = 25.0         # heuristic: a grid cell farther than this from any roof or tree point is a hole in the survey's files, not ground
GONE_MIN_COVERED = 0.8           # heuristic: a footprint with less than this share of its cells outside such holes is not measured
GONE_PIER = r"\b(?:PIERS?|WHARF)\b"  # piers and wharves are decks: their outlines are not judged by roof points (listed, kept)
GONE_LOCAL_K = 40                # neighbours (nearest measurable footprints) for the local roof rate
GONE_MIN_LOCAL_ROOF = 0.5        # heuristic: a roofless footprint where fewer of its neighbours show a roof is listed, not ended (the survey's building class may be missing there)
GONE_DEMO_WHOLE = ("FULL", "FULLC", "CASE", "FULL DEMOLITION", "CITY DEMOLITION")   # of those, the codes that take the whole building down (a major demolition may leave part)
GONE_LIDAR_ALONE_MAX_M2 = 150.0  # heuristic: a roofless outline this large is ended only when the City's records show no building either (reports/gone_footprints.md)
# Wayfinding on the interactive page (DESIGN.md 11.3; pipeline/wayfinding.py).
# Street names: today's centerline names (`stname`), one label every STREET_LABEL_SPACING_M along each named street's
# merged line, so about one per block or two; the page thins them further against each other. # heuristic
STREET_LABEL_CLASSES = {2, 3, 4, 5}   # arterials, collectors, and local streets; no expressways (1), ramps (6, 9, 10)
STREET_LABEL_SPACING_M = 220.0        # heuristic: Center City blocks are about 120 m
STREET_LABEL_MIN_M = 45.0             # heuristic: a named piece shorter than this gets no label (a stub, a short court)
STREET_LABEL_TANGENT_M = 12.0         # the label's direction is the line's over this far either side of its point
STREET_LABEL_MAX_BEND_DEG = 25.0      # heuristic: a point where the line turns more than this over that span gets no label
# The locator map: the city outline, the rivers (TIGER area water), and the expressways and
# arterials, drawn once as SVG. Width in CSS px; lines simplified to about half a pixel.
LOCATOR_WIDTH_PX = 220
LOCATOR_PAD_DEG = 0.012
LOCATOR_ROAD_CLASSES = {1: "expressway", 2: "major", 3: "minor"}
LOCATOR_SIMPLIFY_M = 60.0
# The address search's parcel anchors (pipeline/wayfinding.py parcel_anchors): kept so that straight-line
# interpolation by house number between two anchors puts every parcel between them within this many metres of its
# point, and never more than this many numbers apart. # heuristic
ADDRESS_ANCHOR_TOL_M = 3.0
ADDRESS_ANCHOR_MAX_NUMBERS = 100
# Named places the search lists: a name given twice within this many metres (a park and its label, two entrances of
# one station) is one place. # heuristic
PLACE_SAME_M = 400.0
# The Census Bureau's 2023 Gazetteer file of ZIP Code Tabulation Areas (each area's internal point and land area), in a
# the address search's ZIP codes (pipeline/wayfinding.py zip_places).
ZCTA_GAZETTEER = _RAW / "2023_Gaz_zcta_national.txt"   # `pipeline fetch --only zip_codes`
ZCTA_GAZETTEER_URL = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_zcta_national.zip"
# SEPTA's published stop lists, release v202611220 (`pipeline fetch --only gtfs`): bus stops along the curb, and the big stations
GTFS_FILE = _RAW / "gtfs_public.zip"
GTFS_URL = "https://github.com/septadev/GTFS/releases/download/v202611220/gtfs_public.zip"

# ---------------------------------------------------------------------------
# Today's surface parking lots on the ground (pipeline/parking_lots.py; DESIGN.md 7, Parking lots). The lots are the
# parking model's 2025 marks (tools/parking_citywide.py; reports/parking_2025_citywide.md), fitted to the scene's
# other ground layers.
# ---------------------------------------------------------------------------
PARKING_LOTS = {
    "photo_year": 2025.0,   # the City's 2025 orthophotos the model read; a lot starts at this less SCENE_FADE_YEARS
    "year": 2026.0,         # the streets, parks, and water standing in this year cut the lots
    "open_m": 0.75,         # heuristic: opening radius that drops the slivers the cuts leave along curbs and banks
    "simplify_m": 0.5,      # the photo's pixel: the marks' stair steps are simplified away at this tolerance
    "min_m2": 175.0,        # the run's own smallest piece (tools/parking_citywide.py MIN_PIECE_M2), after the cuts
}
# Stall lines inside the lots (illustrative detail, DESIGN.md 2 rule 8; look/parking.ts): painted by rule in the lot
# layer's fragment shader, never a record of any lot's striping. Rows run along each lot's long axis (its minimum
# rotated rectangle), starting at the rectangle's edge: two rows of stalls back to back, then an aisle, repeated.
# heuristic: typical stall and aisle sizes, not taken from any one lot or code.
PARKING_STALLS = {
    "stall_w_m": 2.7,       # heuristic: a stall's width along the row
    "stall_d_m": 5.5,       # heuristic: a stall's depth
    "aisle_m": 6.5,         # heuristic: a two-way aisle between rows
    "line_m": 0.12,         # heuristic: a painted line's width (about 4 to 5 in)
    "min_width_m": 12.0,    # heuristic: a lot narrower than one row and its aisle (its rectangle's short side) gets none
    "min_m2": 400.0,        # heuristic: a lot smaller than this gets none
}

# --- Airfields (pipeline/airfields.py; docs/design/network.md, Airfields): runways, taxiways, aprons, and the mown ground
# round them, from the PA extract of OSM_RAIL_EXTRACTS and data/manual/airfields.yaml. They start at OSM_FEATURES_FROM.
AIRFIELD = {
    "runway_m": 46.0,        # heuristic: a runway with no width in airfields.yaml or OSM (150 ft, five of the six drawn)
    "grass_m": 150.0,        # heuristic: airport land this near a runway's or taxiway's centre line is drawn as mown grass
    "wood_cell_m": 8,        # heuristic: ... but not where the 2022 land cover has trees: read in cells this wide,
    "wood_min_m2": 1500.0,   # heuristic: ... in patches of at least this
    "grid_m": 64.0,          # the areas are cut by a grid this wide, so that a triangle's corners follow the ground
    "simplify_m": 0.3,       # the outlines are simplified by this much
    "min_m2": 20.0,          # pieces smaller than this are dropped
    "stream_near_m": 25.0,   # heuristic: a historic stream on airport land stays only where OSM maps an open waterway
                             # this near (pipeline/land.py): the airfields were graded over the 1842 creeks
}
# Runway paint, by rule (illustrative, DESIGN.md 2 rule 8). Lengths in feet, as the sources give them (docs/sources.md):
# centre stripes, threshold stripes, their count by the runway's width, numerals' height, and the aiming point's size and
# usual place are typical dimensions of the FAA's marking standard; the rest is marked
RUNWAY_PAINT_FT = {
    "centre": (120.0, 80.0, 3.0),        # stripe, gap, width
    "threshold": (150.0, 5.75),          # stripe length, width; the gaps between stripes are as wide as a stripe
    "threshold_count": {60: 4, 75: 6, 100: 8, 150: 12, 200: 16},
    "threshold_from": 20.0,              # heuristic: the stripes start this far past the threshold
    "numeral": (60.0, 20.0, 5.0),        # height, width; heuristic: stroke
    "numeral_gap": 40.0,                 # heuristic: clear pavement before and after each row of numerals
    "digit_gap": 15.0,                   # heuristic: between the two digits
    "aiming": (1000.0, 150.0, 20.0),     # from the threshold, length, width
    "aiming_inner": 36.0,                # heuristic: from the centre line to each bar's inner edge
    "aiming_min": 4000.0,                # heuristic: a runway shorter than this gets no aiming point
}

# --- road checks (pipeline/road_checks.py): sanity limits on today's drawn roads. The report prints each distribution. ---
ROAD_CHECK_WATER_CLEAR_M = 1.5       # heuristic: a road over water with its surface under this far over the water is on it
ROAD_CHECK_WATER_MIN_M = 15.0        # heuristic: ... for at least this long (a bank's edge, a culvert's mouth are shorter)
ROAD_CHECK_FORDS: list[tuple[float, float, float]] = []   # (lon, lat, radius m) of recorded fords; none are recorded
# Expressways (1) and ramps (6) are built to about 6% or less; the limits sit above that so that a short profile wiggle
# is not an offender (the report's distribution: expressway p99 near 12%, local streets' p99.9 near 13%).
ROAD_CHECK_GRADE_MAX = {1: 0.08, 2: 0.20, 3: 0.20, 4: 0.20, 5: 0.25, 6: 0.10}   # heuristic: by road class
ROAD_CHECK_GRADE_MIN_DS_M = 5.0      # heuristic: a shorter step's grade is noise
ROAD_CHECK_JUMP_M = 3.0              # heuristic: a change over this in one 10 m step is a jump, whatever the class
ROAD_CHECK_JOINT_M = 1.5             # heuristic: road ends this near are one joint ...
ROAD_CHECK_JOINT_TURN_DEG = 35.0     # heuristic: ... where the line turns less than this
ROAD_CHECK_JOINT_JUMP_M = 1.0        # heuristic: two pieces end to end this far apart in height
ROAD_CHECK_NEAR_M = 20.0             # heuristic: how far a road or track surface is searched for around a point
ROAD_CHECK_NODE_M = 5.0              # heuristic: two lines' ends this near are a junction they share ...
ROAD_CHECK_JUNCTION_M = 15.0         # heuristic: ... and this near it their surfaces may lie on each other
ROAD_CHECK_PARALLEL_DEG = 30.0       # heuristic: two lines within this of one another run the same way
DECK_CHECK = {                       # pipeline/deck_checks.py
    "cover_m": 2.5,                  # heuristic: a hidden line with less ground than this over it is not covered (PORTAL open_step_m)
    "roof_m": 30.0,                  # another line's deck over it covers it: looked for this far ...
    "roof_pad_m": 8.0,               # heuristic: ... and counted within its half width and this much more (a pavement, a parapet)
    "trench_m": 20.0,                # heuristic: ... for at least this far
    "up_m": 3.0,                     # heuristic: a line this far over the ground is raised
    "bare_m": 25.0,                  # heuristic: a deck piece this far past its own half-length from any support is bare ...
    "bare_run_m": 60.0,              # heuristic: ... and a line with this much of it is an offender
    "deck_pad_m": 3.0,               # heuristic: a raised line this far past every deck piece has no deck
    "no_deck_m": 15.0,               # heuristic: ... for at least this far, (elevated.ts RAISED_MIN_RUN_M)
    "no_deck_end_m": 5.0,            # heuristic: ... or this far where the line ends so
    "end_near_m": 15.0,              # heuristic: a line runs on to another this near its end, at its height
    "landmark_up_m": 1.5,            # heuristic: a landmark's deck ends in the air this far over the ground
    "step_m": 1.0,                   # heuristic: ends that meet may differ by this much
    "smooth_grade": 0.1,             # heuristic: a line that climbs less than this (true metres) is smooth ...
    "drawn_grade": 0.25,             # heuristic: ... and one drawn this much steeper than its own slope is off it ...
    "drawn_m": 3.0,                  # heuristic: ... and a stretch drawn this far off is a step
}
ROAD_CHECK_LEVEL_M = 4.0             # heuristic: surfaces nearer than this vertically are on one level
ROAD_CHECK_LEVEL_SAME_M = 1.0        # heuristic: true heights this near are the same height in the data
ROAD_CHECK_OVERLAP_M = 1.5           # heuristic: surfaces lying this far over each other
ROAD_CHECK_OVERLAP_MIN_M = 30.0      # heuristic: ... for this long
ROAD_CHECK_CROSS_END_M = 3.0         # heuristic: a crossing this near either line's end is a junction
ROAD_CHECK_CLEARANCE_M = 4.0         # heuristic: a crossing without a junction needs this much between the two, true metres
ROAD_CHECK_EDGE_REACH_M = 40.0       # heuristic: a deck is checked over a crossed road's strip at most this far along it
ROAD_CHECK_TUNNEL_NEAR_M = 20.0      # heuristic: a tunnel way this near a buried sample accounts for it
ROAD_CHECK_TUNNEL_SHARE = 0.5        # heuristic: ... for at least this share of the buried run
ROAD_CHECK_MOUTH_M = 15.0            # heuristic: a road going under the ground has its portal's opening this near
ROAD_CHECK_MOUTH_COVER_M = 2.0       # heuristic: ... where the ground over it stands this high somewhere along the stretch
ROAD_CHECK_TUNNELS_SEEN = [          # underpasses OSM has no tunnel tag for, seen on the City's 2025 aerial photo
    # (PASDA PhiladelphiaImagery2025, read with tools/junction_photos.py): lat, lon, radius m, what the photo shows
    (39.95807, -75.16575, 25.0, "Vine Street Expressway ramp 8059A under Vine Street and 15th Street"),
    (39.95833, -75.16435, 25.0, "Vine Street Expressway ramp 8059C under Vine Street"),
    (39.95849, -75.16543, 25.0, "Vine Street Expressway ramp 8059B under Vine Street"),
    (40.05904, -75.04442, 30.0, "Roosevelt Boulevard's inner lanes, both ways, under Cottman Avenue"),
]
ROAD_CHECK_RAIL_WIDTH_M = 4.0        # heuristic: a rail line's surface (one track's bed)
ROAD_CHECK_COLUMN_MIN_M = 1.5        # heuristic: a support shorter than this is a parapet or a rail, not a column
ROAD_CHECK_COLUMN_THIN_M = 0.3       # heuristic: ... and so is one thinner than this: a stair's railing (0.1 m) slopes, so it spans more height; the thinnest column is 0.4 m
ROAD_CHECK_COLUMN_MARGIN_M = 0.5     # heuristic: a column this far inside a surface's edge stands on it
ROAD_CHECK_COLUMN_HEAD_M = 1.0       # heuristic: a surface this near the column's top is the deck it holds
ROAD_CHECK_COLUMN_IN_M = 0.5         # heuristic: a column that ends no higher than this over a deck's top (drawn) ends in the deck, not through it
ROAD_CHECK_DECK_MAX_M = 4.5          # heuristic: a thicker box is a tower or a pier, not a deck
ROAD_CHECK_DECK_MIN_W_M = 2.0        # heuristic: a narrower box of a landmark bridge is a cable or a truss member (0.1 to 1.9 m), not a deck
ROAD_CHECK_DECK_BELOW_M = 1.0        # heuristic: a road this far under its deck is not on it
ROAD_CHECK_BUILDING_WET_SHARE = 0.8  # heuristic: a footprint with this share of its corners and edges in water
ROAD_CHECK_BUILDING_MARGIN_M = 1.0   # heuristic: a road's surface less this each side is tested against footprints
ROAD_CHECK_BUILDING_MIN_M = 8.0      # heuristic: this much road through a footprint (less is a corner clip)
# Turns too tight for the road. Minimum radius R = V^2 / (15 (e + f)), V in mph, R in feet (AASHTO's point-mass curve
# formula; f_max by design speed is AASHTO Green Book 2018 Table 3-7 as the Iowa DOT Design Manual 2B reproduces it,
# docs/sources.md). V is OpenStreetMap's maxspeed where a way matches the road, else the design speed by class.
# A ramp is taken at its design speed even where OpenStreetMap posts more (the posted figure is often the mainline's).
ROAD_CHECK_DESIGN_MPH = {1: 55, 2: 35, 3: 30, 4: 30, 5: 25, 6: 25}   # heuristic: by road class, where OSM has no speed
ROAD_CHECK_SUPERELEVATION = {1: 0.06, 2: 0.0, 3: 0.0, 4: 0.0, 5: 0.0, 6: 0.06}   # heuristic: e; city streets are not banked
ROAD_CHECK_SIDE_FRICTION = {15: 0.32, 20: 0.27, 25: 0.23, 30: 0.20, 35: 0.18, 40: 0.16, 45: 0.15, 50: 0.14, 55: 0.13,
                            60: 0.12, 65: 0.11, 70: 0.10}   # f_max by mph (AASHTO, above)
ROAD_CHECK_TURN_HALF_M = 15.0        # heuristic: the radius is the circle through points this far behind and ahead, and the point
ROAD_CHECK_TURN_REACH_M = 60.0       # heuristic: ... or as far as that side's straight run, up to this
ROAD_CHECK_TURN_SOURCE_M = 20.0      # heuristic: a street's turn is the City's own if its centerline, this near, ...
ROAD_CHECK_TURN_TIGHTER = 0.67       # heuristic: ... turns nearly as tight (the drawn radius at least this share of the City's)
ROAD_CHECK_LANE_DROP_M = 0.4     # heuristic: at a join of two widths, a curb that runs on in line to within this shows a lane dropped, not a turn
ROAD_CHECK_LOOP_MPH = 20             # heuristic: a loop ramp as tight as this speed allows (25 m) can be built so
ROAD_CHECK_TURN_BACK_DEG = 120.0     # heuristic: two ends that would turn more than this are a fork's arms, not one road
ROAD_CHECK_TURN_MIN_DEG = 4.0        # heuristic: the two chords turn at least this (0.5 m of vertex noise turns them less)
ROAD_CHECK_TURN_JUNCTION_M = 20.0    # heuristic: a turn this near an intersection with a street is a corner, meant to be sharp
ROAD_CHECK_SPEED_NEAR_M = 20.0       # heuristic: an OSM way this near a road, running the same way, gives its speed
ROAD_CHECK_SAME_PLACE_M = 40.0        # heuristic: an offender this near a place of the baseline is that one
ROAD_CHECK_LIST_APART_M = 80.0       # the report's worst lists name one offender to a place
ROAD_CHECK_CASES = [                 # places with a defect found on 13 December 2026: name, lat, lon, radius m
    ("Market Street Bridge", 39.9544, -75.1795, 200.0), ("I-95 by FDR Park", 39.8985, -75.1823, 250.0),
    ("I-95 at South Broad", 39.8992, -75.1752, 200.0), ("I-76/I-676 ramps", 39.9600, -75.1800, 300.0),
    ("Vine Street overpasses, 18th to 22nd", 39.9600, -75.1720, 450.0), ("Spring Garden by the Art Museum", 39.9644, -75.1836, 220.0),
    ("Ramp over 6th Street", 39.9573, -75.1497, 120.0), ("Footprint BIN 1517241", 39.95597, -75.17943, 30.0),
    ("Art Museum steps, Spring Garden Tunnel", 39.9646, -75.1800, 200.0), ("Vine Expressway east of 17th", 39.9587, -75.1665, 120.0),
    ("US 1 bridges at the Falls", 40.0064, -75.1932, 250.0), ("Manayunk, Green Lane", 40.0265, -75.2262, 300.0),
    ("Woodhaven Road over Roosevelt Boulevard", 40.1082, -74.9971, 150.0),
]

# Rail sanity checks (pipeline/rail_checks.py; reports/rail_checks.md; baseline data/manual/rail_checks_baseline.json).
# The grade limits are real railways' steepest, so a drawn line steeper than them is the drawing's fault:
# kind 1 (railroads): 4.9%, the steepest stretch of the Saluda Grade, "the steepest standard-gauge mainline railway grade
#   in the United States" (https://en.wikipedia.org/wiki/Saluda_Grade, citing Loy, Hillman & Cates 2004, p. 19);
# kind 2 (transit: light rail, trolley, subway, the Els): 9.0%, Muni Metro's J Church in San Francisco, the steepest
#   United States line in the list of steep adhesion lines in https://en.wikipedia.org/wiki/Grade_(slope).
RAIL_CHECK_GRADE_MAX = {1: 0.049, 2: 0.090}
RAIL_CHECK_JUMP_M = 1.5              # heuristic: a change over this in one 10 m step is a jump (15%, three times any limit)
RAIL_CHECK_JOINT_JUMP_M = 0.5        # heuristic: two pieces end to end this far apart in height
RAIL_CHECK_LEVEL_M = 0.75            # heuristic: a line and a road this near in height, both on the ground, meet at a level crossing
RAIL_CHECK_CLEARANCE_M = 4.0         # heuristic: otherwise a crossing needs this much between them (ROAD_CHECK_CLEARANCE_M)
UNDERPASS_CHECK_CLEAR_M = 3.5        # heuristic: a street and a railroad on separate levels are drawn at least this far apart
UNDERPASS_CHECK_NEAR_M = 8.0         # heuristic: OpenStreetMap's bridge is the crossing's within this
RAIL_CHECK_TWIN_M = 2.0              # heuristic: two lines' centres nearer than this lie on each other (tracks are 4 m apart)
RAIL_CHECK_SWITCH_M = 40.0           # heuristic: two lines that meet end to end part within this of the switch
RAIL_CHECK_CASES = [                 # places with a defect found on 14 December 2026: name, lat, lon, radius m
    ("US 1 bridges at the Falls", 40.0064, -75.1932, 250.0), ("Manayunk, Green Lane", 40.0265, -75.2262, 300.0),
]

# The building card (pipeline/building_cards.py; DESIGN.md 11.3)
BUILDING_CARD_YEAR = 2026            # buildings standing this year have a record
BUILDING_CARD_CHUNK = 2048           # buildings per file; the page loads the piece around a click
BUILDING_CARD_NEAR_M = 100.0         # heuristic: a building with no address of its own names the nearest within this
BUILDING_CARD_STOREY_M = (2.0, 6.0)  # heuristic: metres of height per storey outside which the recorded storeys are left out
BUILDING_CARD_KIND_SHARE = 0.6       # heuristic: the share of a footprint's records that must agree on its kind




# Roof shapes measured from the City's April 2025 LiDAR (pipeline/roof_shapes.py, roof_fit.py; DESIGN.md 10.3; reports/roof_shapes.md).
# Every value but the survey's year is # heuristic.
MEASURED_ROOFS = {
    "survey_year": 2025,
    "max_height_m": 30.0,       # taller buildings are cut into parts already (tools/make_tower_massing.py)
    # a roof cell; the share of the outline's cells the survey must have found, and how many
    "min_roof_m": 1.5, "min_cover": 0.7, "min_roof_cells": 8,
    # pieces a building; the least cells of one, its length, and its width across the building (narrower is a neighbour's roof over the party wall)
    # (a big roof may have more: one for each cells_a_part cells of 1 m over the first, to max_parts_big)
    "max_parts": 4, "cells_a_part": 800, "max_parts_big": 12, "min_cells": 4, "min_side_m": 1.2, "min_side_across_m": 1.8,
    "cut_step_m": 0.5, "beside_m": 2.0,   # places tried for a cut; how near one its two sides' heights are compared
    "min_step_m": 1.0,          # the two sides of a cut stand at least this far apart, or no step is drawn
    # what a cut, and a slope over a flat roof, must take off the mean square error: a share of it, and this height squared
    "min_gain": 0.25, "slope_gain": 0.5, "min_rms_m": 0.25,
    "over_step": 1.0,           # a slope's error is less than this times that of two flats with one step between them
    # a slope: its rise over run, the least cells and length it is fitted on, and the most it rises
    "min_slope": 0.2, "max_slope": 1.2, "slope_cells": 12, "slope_side_m": 3.0, "max_rise_m": 6.0,
    # a house narrower than this between party walls slopes only toward its street and its yard, and by this at least
    "row_width_m": 7.5, "row_min_slope": 0.3, "row_slope_cells": 20, "row_slope_rms_m": 0.35,
    "low_eave_m": 2.2, "low_fall_m": 3.0, "low_rms_m": 0.35,     # a loose slope this long down to an eave this low runs over a porch
    "big_slope_rms_m": 0.8,     # on a roof of cells_a_part cells or more, a slope must lie this near its cells
    "square_share": 0.85,       # an outline with less of its length than this along its axes takes flat pieces only
    # a narrow piece this far over its building, beside another that reaches it to within wall_reach_m, is that neighbour's wall
    "wall_up_m": 2.0, "wall_side_m": 3.0, "wall_reach_m": 3.0, "beside_wall_m": 1.0,
    "spike_up_m": 20.0, "spike_side_m": 4.0,      # and one this narrow and this far up is no roof, whatever stands by it
    "merge_m": 0.35,            # flat pieces side by side and nearer in height than this are one level (the fit is about 0.3 m from its cells)
    "min_face_m2": 10.0,        # and where the wall a step leaves is smaller than this (height by length): the small ones are most of the memory, and read as clutter
    "min_height_change_m": 0.3, # a flat roof nearer than this to the City's height is drawn as it was
    "max_turn_deg": 4.0,        # how far a wall may turn from the fitted axes and still carry the cuts
    "landmark_m": 10.0, "label_m": 45.0,   # left alone: this near a landmark's part, and this near its label
    # left alone too: buildings with a false piece the rules above miss, each looked at in the aerial photo and the survey (a point inside the building)
    "left_out": [(-75.159160, 39.970543), (-75.155291, 39.948447),   # the edge of the taller building next door
                 (-75.201852, 39.938089)],                       # stray returns, wires or a pole
}

# Large buildings drawn in the levels of roof the April 2025 survey finds (pipeline/roof_levels.py; docs/height_check.md). Every value is # heuristic.
ROOF_LEVELS = {
    "min_area_m2": 60.0,        # smaller outlines are left to the City's height and the measured roofs
    "rough_rms_m": 2.5,         # a measured roof further than this from its own cells has more levels than its cuts can say
    # which outlines stand wrong: over this share of their roof cells, and this many, the height is more than 3 m off; or this many whatever the
    # share; or the middle cell is this far off
    "min_cells": 30, "wrong_share": 0.2, "wrong_cells": 40, "wrong_cells_any": 400, "off_m": 3.0,
    "measured_wrong": 0.25,     # and this share where a measured roof is drawn, whose slopes are worth more than a level's flat roof
    "gain": 0.65,               # the levels are drawn only where they leave at most this share of the mean error
    "min_seen": 0.6,            # the share of the outline's cells the survey must show as roof, but for the outlines reviewed by eye
    # where it shows less, but this share of the outline or more, this many times out of one within 1.5 m of the middle height, and that is this far
    # from the City's: one level at the survey's height (a big white roof that the laser saw only near its edges). Only from `seen_m2`: what is seen
    # of a smaller one is as often a wall, a tree, or the neighbour's edge
    "seen_least": 0.12, "seen_level": 0.6, "seen_off_m": 2.5, "seen_m2": 5000.0,
    "step_m": 1.8, "min_cover": 0.2,
    # a part this far over the City's height (or, where it is nowhere as wide as neighbour_strip_m, over the rest of the building) and under this
    # share of the outline is the next building's where this share of the cells just past the outline stand as tall, to within neighbour_off_m, or taller
    "neighbour_up_m": 5.0, "neighbour_share": 0.3, "neighbour_past": 0.5, "neighbour_off_m": 4.0, "neighbour_strip_m": 3.5,
    # the least part: this share of the outline, between these
    "part_share": 0.005, "part_min_m2": 25.0, "part_max_m2": 150.0,
    "cells": 8000, "coarse_cell_m": 3.0,            # an outline of more metre cells than this is split on a coarser grid, for time, to this
    "overlap_share": 0.8, "rim_m": 2.0,             # an outline lies in another when this share of it does; what is left narrower than twice rim_m is dropped
    # open ground in the outlines listed as `part` and between the sheds of a pier: patches opened by gap_open_m, and at least this large
    "gap_open_m": 2.0, "gap_min_m2": 20.0, "keep_min_m2": 15.0, "deck_min_m2": 200.0,
    "deck_inside_share": 0.02,       # and a patch with roof all round it is a court only over this share of the outline; a smaller one is roof the survey missed
    # corners left out (Visvalingam: the root of the area a corner spans): along the joins between parts, where the survey's cells are 1 m, and
    # along the outer wall; and the least piece that stands by itself
    "join_simplify_m": 2.0, "outline_simplify_m": 0.3, "crumb_m2": 2.0,
    "low_tower_kind": "apartment",   # what a building is whose height by the City made it a tower, where the survey finds it lower
}
# A flat level drawn whole and on one ground (pipeline/one_level.py). `near_m`: pieces this close touch; `same_m`: heights this close are one level;
# `wall_m`: the wall two pieces must share; `hole_m2`: a smaller hole in a joined level is closed; `ground_step_m`: how far apart the ground under a
# level is read; `against`: a part with this share of its wall along a joined level goes up or down with it; `deck_m`: how far a
# pier's open deck is drawn over the ground, which is the deck. `step_m`, `most`: `pipeline validate`
# fails where more pairs of pieces of one level than `most` are drawn this far apart. # heuristic
ONE_LEVEL = {"near_m": 0.1, "same_m": 0.06, "wall_m": 2.0, "hole_m2": 5.0, "ground_step_m": 5.0, "against": 0.5, "deck_m": 0.3, "step_m": 1.0, "most": 5}

# `pipeline validate` measures every drawn outline this large against the survey, and fails where more than `most` are far off: `faulty`, and the
# roof this far from the survey's on average or at its middle cell. The rest of the faulty are mostly one flat roof, or a few levels, standing for
# a pitched or cluttered one (docs/height_check.md). `most` is a little over what the rules leave today. # heuristic
HEIGHT_CHECK = {"least_m2": 60.0, "workers": 4, "far_m": 3.0, "most": 400}

# New homes whose record keeps the old works' use (pipeline/stale_use.py): from this year, with a record of one of these categories inside (heuristic)
STALE_USE = {"from": 2015, "categories": ("SINGLE FAMILY", "MULTI FAMILY", "APARTMENTS", "MIXED USE")}
