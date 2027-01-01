/** deck.gl layers for the scene. All geometry is in meters relative to the scene origin (METER_OFFSETS). */
import type { TreesData } from './trees';
import { COORDINATE_SYSTEM, type Layer, type LayerExtension } from '@deck.gl/core';
import { BitmapLayer, PathLayer, ScatterplotLayer, SolidPolygonLayer, TextLayer } from '@deck.gl/layers';
import { DataFilterExtension } from '@deck.gl/extensions';
import type { LayerData } from '../load';
import { IMAGE_LOAD } from '../scene_files';
import { BuildingExtension } from './look/buildings';
import { GroundExtension, RoadToneExtension, SidewalkExtension, type GroundNear } from './look/ground';
import { seatsCovered, seatsData, seatsLayer, seatsOpacity, type SeatsMeta } from './seats';
import { ParkingExtension, parkingColor, type StallMeta } from './look/parking';
import { meshIndices, meshPolygons, parkingMeshState, runsFrom } from './parking_mesh';
import { isMeasured, isPiece, ringArea, roofOf } from './measured';
import { roofFilterValues, RoofRiseExtension } from './look/roofs';
import { rooftopFilterValues } from './look/rooftops';
import { buildingLookArrays, fringeOf, gableRoofs, rooftops, surfaceArrays } from './prep';
import type { FringeJob } from './prep_job';
import { LandmarkExtension, LandmarkFaceExtension, landmarkFace, landmarkSurfArray, ROOF_FROM_WALL } from './look/landmarks';
import { ShadowExtension } from './look/shadows';
import { ContactShadeExtension } from './look/ao';
import { type CanopyNear, NeighbourhoodTreesExtension, parkFringe, ParkFeatureExtension, type ParkMap, ParkTreesExtension, STREET_CROWN_Z_M } from './look/canopy';
import { SHORE_LINE_M, SHORE_LINE_PX, SHORE_LINE_ZOOM, WaterExtension } from './look/water';
import { LandCoverExtension, type LandCoverOpts } from './look/landcover';
import { RailsExtension, bedWidth, railFilterValues, railTracks, trackCode } from './look/rails';
import { MarkingsExtension, packMark, type MarkingsMeta } from './look/markings';
import { StairExtension, stairFrames, stairLength } from './look/stairs';
import { CemeteryExtension, cemeteryColor, metaOf } from './look/cemetery';
import { HazeExtension, lookState } from './look/uniforms';
import { bakeCopy, gbState, GroundBakeRingExtension, inGroundStack, staysLive } from './ground_bake';
import { trafficLayers, type PreparedTraffic, type TrafficView } from './traffic';

import { letGo } from '../let_go';
import { lean, type BinAttr } from './gpu_data';
import { spreadOwners, spreadRings } from './spread';
import { mergedFilterValues, mergeGeometries, polygonColors, slice, tileRanges, withIndices, type BinaryData, type LazyAttr, type Range, type Tile, type TiledData, type WholeData, TILE_NEW_MAX } from './tiles';
import { bundleTriangles, ownedTriangles } from './triangles';
import { livePolygons, liveRings, polygonLayer, setPassFade, setTileFilter, setTileMask, tileCount, type TileCount } from './live';
import { FarBuildingExtension, FarPolygonLayer, lodSets, setFarTone, tileBands, unitCounts, type LodOptions, type LodSet } from './lod';
import { farPaint, paintFor } from './far_paint';
import { sameLayer } from './same_layers';
import { slopedCorners, SUPPORT_ZOOM, withRiver, type Boxes, type ElevatedStructure, type RiverStructure } from './elevated';
import { rankedLandmarks } from './label_rank';
import { NEAR_ZOOM as BRIDGE_NEAR_ZOOM, BRIDGE_MATERIALS, type LandmarkBridgeBoxes } from './landmarkBridges';
import { PORTAL_MATERIALS } from './portals';
import { AIRFIELD_APRON, AIRFIELD_TAXIWAY, RUNWAY, RUNWAY_PAINT, RUNWAY_PAINT_ZOOM, AO_ZOOM_FROM, NEAR_ZOOM, buildingColors, CITY_LINE, SIDEWALK_ZOOM, nearestZoom, MARKINGS_MIN_PX, MARKINGS_ZOOM, ENTRANCE_GUARD, ENTRANCE_OPENING, ENTRANCE_STEPS, ISLAND_ASPHALT, ISLAND_PAVED, ISLAND_PLANTED, countryTone, farShade, SHADOW_ZOOM_FROM, WHARF, WHARF_DECK_M, STRUCTURE_COLORS, BRIDGE_COLORS, PORTAL_COLORS, type RGBA, EXPRESSWAY, LAND, LANDMARK, LANDMARK_MATERIALS, LANDMARK_MATERIAL_ORDER, LANDMARK_ROOFS, LANDMARK_ROOF_ORDER, PARK, PARK_COURT, PARK_EARTH, PARK_FIELD, PARK_PARKING, PARK_PAVED, PARK_STONE, PARK_TRACK, PARK_FLUSH_FOUNTAIN, PARK_POOL, PARK_POOL_LINE, PARK_BRICK, PARK_SAND, PARK_MEADOW, PARK_WETLAND, PARK_PLANTING, WATER_SHALLOW, PARK_CLEARED, PARK_SOFT_ALPHA, PARK_SHADE_DARK, PARK_SHADE_LIGHT, PARK_STILL_WATER, PARKING_LOT, RAIL, BALLAST, ROAD, SKY_LIGHT, STREAM, SUN_DIRECTION, SUN_LIGHT, WATER, WATER_LINE } from './palette';

export interface SceneData {
  origin: [number, number];
  buildings: LayerData;
  roads: LayerData;
  /** Road markings: lines along the streets, crosswalks and stop bars across them, recorded or by rule (pipeline/
   *  markings.py; docs/road_markings.md). Drawn from palette.ts MARKINGS_ZOOM. */
  markings?: LayerData;
  rail?: LayerData;
  /** Rail yards: today's yard, siding, and spur tracks, dated by yard (pipeline/yards.py; DESIGN.md 7, Rail yards), and
   *  the ballast under the yards (illustrative). Not part of `rail`: no trains run on them and the terrain cuts no
   *  corridor for them. */
  railYards?: LayerData;
  railYardGround?: LayerData;
  /** Cemeteries' grave fields and drives (illustrative; pipeline/osm_features.py, look/cemetery.ts). */
  cemeteries?: LayerData;
  /** Small islands in the streets and the paving round them (City data; the first `meta.islands` runs), then subway and El entrances: stair
   *  openings, guards, and El steps (illustrative; pipeline/osm_features.py). */
  entrances?: LayerData;
  /** Raised lines' decks and supports, on the terrain only (scene/elevated.ts; DESIGN.md 7): the recorded elevated
   *  railways (`rail`), the other raised rail runs (`railRuns`), expressways and ramps (`roads`), and the Delaware
   *  bridge decks (`bridges`). */
  structures?: { rail?: ElevatedStructure | null; railRuns?: ElevatedStructure | null; roads?: ElevatedStructure | null; streets?: ElevatedStructure | null; footbridges?: ElevatedStructure | null; bridges?: ElevatedStructure | null;
    /** Rail runs over water (scene/elevated.ts RAIL_RIVER): decks and river piers, trusses, each with its own dates. */
    railRiver?: RiverStructure | null;
    /** The major bridges' landmark structures (scene/landmarkBridges.ts; DESIGN.md 6.5, Bridges), by level. */
    landmarkBridges?: LandmarkBridgeBoxes | null;
    /** Tunnel portals: headwalls, openings, and the approach cuts' walls (scene/portals.ts; docs/terrain.md 5). */
    tunnelPortals?: LandmarkBridgeBoxes | null };
  /** Delaware River bridge decks, whole (data/manual/bridges.geojson); the street centerlines stop mid-river. */
  bridges?: LayerData;
  /** Buried streams (PWD Historic Streams), dated by the blocks built over them (DESIGN.md 7). */
  streams?: LayerData;
  /** The shore lines of the dated water, each dated as the water it bounds (pipeline/network.py; DESIGN.md 7). */
  shoreline?: LayerData;
  /** Rule-drawn land cover over the scene rectangle (pipeline/land.py; DESIGN.md 7, 10.2). */
  landcover?: { image: string; bounds: [number, number, number, number] } & LandCoverOpts;
  /** Present-day relief as a faint hillshade image over the scene rectangle (DESIGN.md 10). */
  relief?: { image: string; bounds: [number, number, number, number] };
  water: LayerData;
  /** Wharves and piers, dated as the water rules date them (pipeline/network.py; DESIGN.md 7). */
  wharves?: LayerData;
  /** Town ground: blocks with their fill interval (pipeline/land.py; DESIGN.md 7). */
  ground?: LayerData;
  /** Town ground is drawn only near buildings: the first year one stands near each cell (pipeline/land.py). */
  groundNear?: GroundNear;
  /** Street and yard canopy today, as a share per 10 m cell, drawn by rule (pipeline/land.py; DESIGN.md 7, Trees). */
  canopyNear?: CanopyNear;
  /** what stands inside today's parks (pipeline/park_map.py); optional, as older bundles and the sample have none */
  parkMap?: ParkMap;
  /** Paths, areas (plazas, parking, playgrounds, pools and ponds, monuments), and marks inside today's parks from
   *  OpenStreetMap (pipeline/park_paths.py); optional, as older bundles and the sample have none */
  parkPaths?: LayerData; parkAreas?: LayerData; parkMarks?: LayerData;
  /** The city's alleys and private drives (pipeline/ground_drives.py); optional, and left out alone */
  groundDrives?: LayerData;
  /** Footbridges, stairs, and boardwalks with heights of their own (pipeline/footbridges.py), drawn as structures
   *  (scene/elevated.ts footbridgeStructure); optional, as older bundles and the sample have none */
  footbridges?: LayerData;
  /** Today's surface parking lots, the parking model's 2025 marks fitted to the ground (pipeline/parking_lots.py);
   *  optional, as older bundles and the sample have none */
  parkingLots?: LayerData;
  /** The airports' runways, taxiways, aprons, mown ground, and runway paint (pipeline/airfields.py); optional, as older
   *  bundles and the sample have none */
  airfields?: LayerData;
  /** Rows of seats and aisles on the stadiums' stands, illustrative (pipeline/stadium_seats.py); optional, as older bundles
   *  and the sample have none */
  stadiumSeats?: LayerData;
  /** The measured trees (scene/trees.ts); the painted canopy gives way to them near the camera. Set when they arrive. */
  trees?: TreesData;
  parks: LayerData;
  land: LayerData;
  landmarks: Landmark[];
  /** Illustrative traffic: where ships, trains, and vehicles may run (pipeline/traffic.py; DESIGN.md 10.5). */
  traffic?: PreparedTraffic;
  /** A film's paved places (film_streets.ts; look/ground.ts). */
  pave?: [number, number, number][];
  /** Pitched roofs of landmark parts whose form is a gable (pipeline/landmarks.py roof_rows; DESIGN.md 6.5). */
  landmarkRoofs?: LandmarkRoof[];
}
/** One flat face of a landmark's pitched roof: a slope (drawn in the roof covering) or the wall under the ridge at an
 *  end (drawn in the wall material). Corners are scene metres and metres above the ground. */
export interface LandmarkRoof {
  id: string; part: string; start: number; end: number; kind: 'slope' | 'gable'; material: number;
  polygon: [number, number, number][]; normal: [number, number, number];
}
export interface Landmark { id: string; name: string; lon: number; lat: number; start_year: number; end_year: number; height_m: number }
export interface SceneOptions {
  year: number; fadeYears: number; labels: boolean;
  /** The ground bake (scene/ground_bake.ts; docs/ground_bake.md): the page's ground and its flat overlays drawn from a
   *  baked clipmap. The baked layers are handed over as `gb-` copies, which the page draws only into the bake, and the
   *  land cover's code on the rings is replaced by the clipmap's read. Never in a render. */
  groundBake?: boolean;
  /** Before the interactive page's first paint: leave out layers drawn too faintly to see (contact shading under
   *  AO_DEFER_BELOW), so their shader programs link after the map is up (DESIGN.md 14). Never in a render. */
  deferFaint?: boolean;
  /** While the interactive page waits for today's buildings: every layer whose shader program a later frame may need
   *  (zoom-gated layers, traffic, landmark roofs) is made too, hidden, so its program links behind the
   *  loading line instead of on first use (0.55 to 0.85 s each; reports/jitter.md). Programs are cached for the page's
   *  life (luma.gl's pipeline factory), so the hidden layers can be dropped afterwards. Never in a render. */
  warm?: boolean;
  /** On the page: a tile's box [x0, y0, x1, y1] in scene metres, up to `top` metres, against the view: negative when
   *  it cannot be on screen, else the metres a CSS pixel covers at its nearest corner to the camera (0 with the camera
   *  in it). With it, a tiled bundle (scene/tiles.ts) draws only the tiles in view; without it (a render), one layer
   *  per kind. */
  tileView?: (box: [number, number, number, number], top: number) => number;
  /** On the page: draw distant building tiles simplified, by band (scene/lod.ts). Never in a render. */
  lod?: LodOptions;
  /** On the page, once the scene is whole: how many vertices of tile layers not yet made (out of view, or zoom-gated)
   *  this frame may make, hidden, so a tile coming into view finds its buffers ready (tiles.ts TILE_WARM_VERTICES).
   *  `tilesWarming()` says whether some are left. Never in a render. */
  warmTiles?: number;
  /** The warm-up makes only the kinds that come in units of several tiles (scene/lod.ts); a tile's own layers are made
   *  when the tile is first shown. */
  warmUnitsOnly?: boolean;
  /** On the page: the vertices of near-band tile layers never made before that one frame may make (admitNear). */
  newTileVertices?: number;
  /** Screen position in CSS pixels of a lon/lat/z point under the current view, for decluttering labels. */
  project?: (p: [number, number, number]) => [number, number];
  /** Screen boxes [x0, y0, x1, y1] in CSS pixels that labels must stay out of (the HUD's cards). */
  avoid?: [number, number, number, number][];
  /** The place a search found, which wears its own name on the map: the label of the same place is left out. */
  found?: { name: string; lon: number; lat: number } | null;
  /** Name only these landmarks, each at its strength from 0 to 1 (render/flyover.mjs). */
  labelOnly?: Record<string, number>;
  /** The frame's size [width, height] in CSS pixels: a label whose box would cross its edge is not drawn. */
  frame?: [number, number];
  /** Clock time in seconds (motion of illustrative traffic; DESIGN.md 10.5). */
  seconds?: number;
  /** Camera zoom: drop shadows are under a pixel in wide views and are not drawn there (DESIGN.md 10.1, 10.4). */
  zoom?: number;
  /** The view's tilt in degrees: with `zoom`, how near the nearest ground is (palette.ts nearestZoom). */
  pitch?: number;
  /** The look of DESIGN.md 10 (default on). Off is the flat look, used by frame_cost.mjs to price the look (DESIGN.md 14). */
  look?: boolean;
  /** Illustrative detail on (DESIGN.md 2, rule 8); a scripted render always has it on. */
  illustrative?: boolean;
  /** With `illustrative` off: the buildings keep their tones by class and their roofs, so nothing of theirs is made again. The
   *  page's own lighter detail (scene/autodetail.ts level 3), never the visitor's switch. */
  surfaces?: boolean;
  /** The visible area, for placing traffic (DESIGN.md 10.5). */
  view?: TrafficView;
  /** On the page while the camera moves (scene/motion.ts): the strength of the drop shadows and the contact shading,
   *  0 to 1. The far shade stands in for what is not drawn. Absent (a render): both 1. */
  passFade?: { shadows: number; ao: number };
  /** On the page: draw the drop shadows' walls only (live.ts PrefixPolygonLayer `sidesOnly`). Their swept walls cover
   *  all the ground a building shades outside its own footprint, and the footprint is under the building. */
  shadowSidesOnly?: boolean;
  /** debug, page only (`?plain=buildings`, scene/debug.ts): the buildings drawn without the look's shader, with the
   *  same vertices and attributes, to measure what that shader costs. */
  plainBuildings?: boolean;
}

type LabelStyle = 'landmark';
/** A label ready to draw: its text, anchor (lon, lat, metres above ground), style, and box size for decluttering. */
export interface ScreenLabel { id: string; text: string; position: [number, number, number]; style: LabelStyle; color?: [number, number, number];
  /** A size held on screen (CSS px), and the size the layer is handed for it (`held`). */
  px?: number; size?: number }

// Sizes in CSS pixels of the 1920 px layout the renderer uses (DESIGN.md 10): 20 px landmark labels at 1080p.
const LABEL_SIZE = 20;
const STYLE: Record<LabelStyle, { size: number; charWidth: number }> = {
  landmark: { size: LABEL_SIZE, charWidth: 0.58 },  // Georgia
};
/**
 * The landmark names of the page with today's city only (DESIGN.md 10.1, "Labels"): few of them, each at a readable size.
 */
/** How many landmark names the map holds at a zoom. # heuristic */
export const labelCap = (zoom: number) => zoom < 12.5 ? 4 : zoom < 16.5 ? 5 : zoom < 17.5 ? 8 : Infinity;
/** The smallest and largest a name is drawn on screen (CSS px). deck.gl shrinks a label's pixels with its distance, so a
 *  far one (the bridge, from the opening view) comes out unreadable without this. # heuristic */
const LABEL_MIN_PX = 16, LABEL_MAX_PX = 22;
/** The names that claim space first, ahead of label_rank.ts's order (kept apart from it: the video's names go by that
 *  order). From CLOSE_ZOOM in, the places within NEAR_PX of the middle of the frame claim before all others, in rank order:
 *  what the camera is on keeps its name. There too, such a name that would stand above the frame's top, or under the
 *  page's headings, comes down its building to fit. # heuristic */
const LABEL_FIRST = ['city-hall-tower', 'comcast-technology-center', 'ben-franklin-bridge', 'one-liberty-place'];
const CLOSE_ZOOM = 15.5, NEAR_PX = 450;
/** How much a label at `p` is shrunk on screen, against one at the view's centre: screen px per metre of ground there
 *  (the larger axis of what a 100 m square projects to, a smaller one closer than zoom 18, down to 10 m from zoom 20: looking up beside
 *  a tower, 100 m can reach back to the camera) over the centre's. */
function shrinkAt(p: [number, number, number], zoom: number, project: NonNullable<SceneOptions['project']>): number {
  const [lon, lat, z] = p, k = Math.cos(lat * Math.PI / 180), o = project(p), m = 10 ** (2 - Math.max(0, Math.min(1, (zoom - 18) / 2)));
  const e = project([lon + m / (111_320 * k), lat, z]), n = project([lon, lat + m / 111_320, z]);
  const a = e[0] - o[0], b = e[1] - o[1], c = n[0] - o[0], d = n[1] - o[1];
  const sum = a * a + b * b + c * c + d * d, det = a * d - b * c;
  const major = Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2) / m;
  return major / (512 * 2 ** zoom / (40_075_016.7 * k));
}
/** The label with its size on screen held between the two (`px`), and the size to hand the layer for that (`size`). */
function held(l: ScreenLabel, zoom: number, project: NonNullable<SceneOptions['project']>): ScreenLabel {
  const r = shrinkAt(l.position, zoom, project);
  if (!(r > 0.01)) return l;
  const px = Math.min(LABEL_MAX_PX, Math.max(LABEL_MIN_PX, STYLE[l.style].size * r));
  return { ...l, px: Math.round(px), size: Math.round(px / r) };
}
/** The names kept, of `marks` in rank order (`visibleLabels`), in the order they claimed space. */
export function pickLabels(marks: ScreenLabel[], zoom: number, project: NonNullable<SceneOptions['project']>,
  avoid: [number, number, number, number][] = [], frame?: [number, number]): ScreenLabel[] {
  /** How far the foot of a label's building is from the middle of the frame (CSS px), from close in. */
  const off = (l: ScreenLabel) => {
    if (zoom < CLOSE_ZOOM || !frame) return Infinity;
    const [x, y] = project([l.position[0], l.position[1], 0]);
    return Math.hypot(x - frame[0] / 2, y - frame[1] / 2);
  };
  const clear = (l: ScreenLabel) => {
    const b = labelBox(l, project);
    const g = LABEL_GAP_PX;   // the room `declutter` will ask for
    return b[1] >= 0 && !avoid.some(o => b[0] - g < o[2] && o[0] < b[2] + g && b[1] - g < o[3] && o[1] < b[3] + g);
  };
  const fitted = (l: ScreenLabel) => {
    if (clear(l)) return l;
    const [lon, lat, z] = l.position;
    let lo = 0, hi = z;
    for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (clear({ ...l, position: [lon, lat, mid] })) lo = mid; else hi = mid; }
    return { ...l, position: [lon, lat, Math.floor(lo / 5) * 5] as [number, number, number] };
  };
  const first = (l: ScreenLabel) => (LABEL_FIRST.indexOf(l.id) + 1) || LABEL_FIRST.length + 1;
  // both sorts are stable: beyond the first few, the rank holds
  const marked = marks.map(l => held(l, zoom, project)).sort((a, b) => first(a) - first(b));
  const near = new Set(marked.filter(l => off(l) < NEAR_PX));
  const order = [...[...near].map(fitted), ...marked.filter(l => !near.has(l))];
  return declutter(order, project, avoid, frame).slice(0, labelCap(zoom));
}

/** Labels are drawn over buildings: a tower in front must not cut a name in half. */
const OVER_BUILDINGS = { depthCompare: 'always' as const, depthWriteEnabled: false };
/** Label boxes' padding (CSS px), one array each so the props stay the same from frame to frame. */
const PAD_LANDMARK: [number, number] = [5, 2];
/** The label list of each style as last handed to its layer. */
const lastLabels = new Map<LabelStyle, ScreenLabel[]>();
const sameLabel = (a: ScreenLabel, b: ScreenLabel) => a.id === b.id && a.text === b.text && a.style === b.style
  && a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.position[2] === b.position[2]
  && (a.color ?? null)?.join() === (b.color ?? null)?.join() && a.size === b.size;
/** `next`, or the list of that style handed over last when it holds the same labels in the same order. */
function sameLabels(style: LabelStyle, next: ScreenLabel[]): ScreenLabel[] {
  const prev = lastLabels.get(style);
  if (prev && prev.length === next.length && prev.every((l, i) => sameLabel(l, next[i]))) return prev;
  lastLabels.set(style, next);
  return next;
}
/** A fixed glyph set (printable ASCII): 'auto' would rebuild the font atlas whenever the set of labels on screen changes. */
const CHARSET = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));

/** deck.gl's lighting for a surface colour and a unit normal (ambient 0.45, diffuse 0.6), as look/roofs.ts lights its roofs. */
export function lit(rgb: readonly number[], n: readonly number[]): [number, number, number] {
  const ndl = Math.max(0, -(n[0] * SUN_DIRECTION[0] + n[1] * SUN_DIRECTION[1] + n[2] * SUN_DIRECTION[2]));
  return [0, 1, 2].map(k => Math.min(255, rgb[k] * (0.45 * SKY_LIGHT.intensity * SKY_LIGHT.color[k] / 255
    + 0.6 * SUN_LIGHT.intensity * SUN_LIGHT.color[k] / 255 * ndl))) as [number, number, number];
}

/**
 * A label's anchor in scene metres, the coordinates the geometry is drawn in. The terrain drape reads a vertex's x and
 * y as metres, so a lon/lat position takes the ground at the scene's origin, not under the label. `ScreenLabel.position`
 * stays lon/lat for decluttering. A module function, so the accessor holds nothing of the frame that made it.
 */
export function labelMetres(origin: [number, number]): (l: ScreenLabel) => [number, number, number] {
  const my = 111_320, mx = my * Math.cos(origin[1] * Math.PI / 180);
  return l => [(l.position[0] - origin[0]) * mx, (l.position[1] - origin[1]) * my, l.position[2]];
}

/** The landmark labels standing in `year`, in the order they claim screen space: the most recently built first, so a
 *  new one is always named; on the page with today's city only, the best known first (label_rank.ts). */
export function visibleLabels(landmarks: Landmark[], year: number): ScreenLabel[] {
  const standing = landmarks.filter(l => l.start_year <= year && year < l.end_year);
  return (rankedLandmarks(standing))
    .map((l): ScreenLabel => ({ id: l.id, text: l.name, position: [l.lon, l.lat, l.height_m + 20], style: 'landmark' }));
}

/** Is this label's place the one a search found? By name, or by standing within SAME_PLACE_M of it (heuristic). */
const SAME_PLACE_M = 90;
export function samePlace(l: ScreenLabel, found?: { name: string; lon: number; lat: number } | null): boolean {
  if (!found) return false;
  const dy = (l.position[1] - found.lat) * 111_320, dx = (l.position[0] - found.lon) * 111_320 * Math.cos(found.lat * Math.PI / 180);
  return l.text === found.name || Math.hypot(dx, dy) < SAME_PLACE_M;
}

/**
 * Drop any label whose box on screen would overlap a label already kept, in the given order. Box width is estimated
 * from the text length and the style's character width; the box sits above the anchor (labels are bottom-aligned).
 * Boxes in `avoid` (the HUD's cards) are taken before any label. With `frame`, a label whose box would cross the
 * frame's edge is dropped, not cut (frame review, 15 November 2026). Kept labels stay LABEL_GAP_PX apart, so two
 * stacked labels never touch.
 */
export const LABEL_GAP_PX = 6;
/** A label's box on screen [x0, y0, x1, y1] in CSS pixels, as `declutter` takes it (street names keep out of it too:
 *  scene/street_labels.ts). */
export function labelBox(l: ScreenLabel, project: NonNullable<SceneOptions['project']>): [number, number, number, number] {
  const [x, y] = project(l.position);
  const { size: nominal, charWidth } = STYLE[l.style], size = l.px ?? nominal;
  const w = [...l.text].length * size * charWidth + 10, h = size + 6;
  return [x - w / 2, y - h, x + w / 2, y];
}
export function declutter(labels: ScreenLabel[], project?: SceneOptions['project'], avoid: [number, number, number, number][] = [],
  frame?: [number, number]): ScreenLabel[] {
  if (!project) return labels;
  const kept: ScreenLabel[] = [], boxes: [number, number, number, number][] = [...avoid];
  for (const l of labels) {
    const b = labelBox(l, project);
    if (frame && (b[0] < 0 || b[1] < 0 || b[2] > frame[0] || b[3] > frame[1])) continue;
    const g = LABEL_GAP_PX;
    if (boxes.some(o => b[0] - g < o[2] && o[0] < b[2] + g && b[1] - g < o[3] && o[1] < b[3] + g)) continue;
    kept.push(l); boxes.push(b);
  }
  return kept;
}

const FAR = 1e5;
/** First year of the scene (pipeline/config.py YEAR_MIN). Features that start then were already there: they are
 *  shown at full strength from the first frame instead of fading in over the scene's first `fade` years. */
const SCENE_START = 1600;
const startValue = (s: number) => (s <= SCENE_START ? -FAR : s);
const filterExt = new DataFilterExtension({ filterSize: 2 });
/** Contact shading this faint waits for the first paint (SceneOptions.deferFaint): its two programs take about 0.5 s
 *  to link on an integrated GPU, and the home view (zoom 13.6) draws it at 0.1. # heuristic */
const AO_DEFER_BELOW = 0.25;
const hazeExt = new HazeExtension();
const hazeAlphaExt = new HazeExtension({ alpha: true });
let groundExt: GroundExtension | null = null;
let parkingExt: ParkingExtension | null = null;
let sidewalkExt: SidewalkExtension | null = null;
let nbTreesExt: NeighbourhoodTreesExtension | null = null;
const roadToneExt = new RoadToneExtension();
const buildingExt = new BuildingExtension();
const farExt = new FarBuildingExtension();
const landmarkExt = new LandmarkExtension();
const landmarkFaceExt = new LandmarkFaceExtension();
const shadowExt = new ShadowExtension();
const contactExt = new ContactShadeExtension();
// made on first use, with the scene's park map (one scene per page)
let parkTreesExt: ParkTreesExtension | null = null;
let parkFringeExt: ParkTreesExtension | null = null;
// the trees the painted-canopy extensions were made with: they are made again once the trees arrive
let extTrees: TreesData | undefined;
let parkFeatureExt: ParkFeatureExtension | null = null;
let parkPathExt: ParkFeatureExtension | null = null;
/** The tone of each kind of park area and mark (pipeline/park_paths.py AREA_KINDS: paved, earth, parking, playground,
 *  water, stone, and lawn: the land cover's lawn under the walks on institutional grounds outside parks,
 *  pipeline/campus_paths.py, in the parks' lawn tone, as a stadium's field is), a stadium's running track, a fountain level with its paving, a
 *  swimming pool, a reflecting pool, and a pool's lane lines; then a brick walk, sand, meadow, wetland, a planting bed, and a court. */
const PARK_FEATURE_TONES = [PARK_PAVED, PARK_EARTH, PARK_PARKING, PARK_COURT, WATER, PARK_STONE, PARK, PARK_TRACK, PARK_FLUSH_FOUNTAIN, PARK_POOL, PARK_STILL_WATER, PARK_POOL_LINE,
  PARK_BRICK, PARK_SAND, PARK_MEADOW, PARK_WETLAND, PARK_PLANTING, PARK_COURT, PARK_CLEARED,
  ...[PARK_CLEARED, PARK_WETLAND, PARK_MEADOW].map(c => [c[0], c[1], c[2], PARK_SOFT_ALPHA]), PARK_SHADE_DARK, PARK_SHADE_LIGHT, WATER_SHALLOW, ROAD, PARK_FIELD];   // pipeline/park_ground.py; the last two, a traced drive and a ball field outside parks
/** The tone of each kind of airfield surface (pipeline/airfields.py KINDS: grass, apron, taxiway, runway, paint), the
 *  drawing order. The first and the last are by rule and go with the illustrative switch. */
const AIRFIELD_TONES = [PARK, AIRFIELD_APRON, AIRFIELD_TAXIWAY, RUNWAY, RUNWAY_PAINT];
const AIRFIELD_GRASS = 0, AIRFIELD_PAINT = 4;
const roofRiseExt = new RoofRiseExtension();
const waterExt = new WaterExtension();
let landCoverExt: LandCoverExtension | null = null;
// made on first use, with the markings bundle's dash patterns (one scene per page)
let markingsExt: MarkingsExtension | null = null;
let cemeteryExt: CemeteryExtension | null = null;
let stairExt: StairExtension | null = null, stairAt: Float32Array | null = null;
/** The buildings' lighting material: one object, so that deck.gl, which compares this prop by identity, sees no change. */
const BUILDING_MATERIAL = { ambient: 0.45, diffuse: 0.6, shininess: 20, specularColor: [40, 40, 40] as [number, number, number] };
/** The look is on (set by makeLayers each frame). */
let LOOK_ON = true;
/** The data filter, plus the given look extensions when the look is on. */
const exts = (...look: LayerExtension[]): LayerExtension[] => (LOOK_ON ? [filterExt, ...look] : [filterExt]);

function timeFilterProps(year: number, fade: number) {
  return {
    filterRange: [[-FAR, year], [year, FAR]] as [number, number][],
    // fade 0: no soft range at all (equal soft and hard edges would make the shader's smoothstep undefined)
    filterSoftRange: (fade > 0 ? [[-FAR, year - fade], [year + fade, FAR]] : null) as [number, number][] | null,
    filterTransformSize: false,
    filterTransformColor: true,
    extensions: exts(hazeExt),
  };
}

/** The rail and yard layers' filter (look/rails.ts): the years as timeFilterProps, then the distance along the path and
 *  the track code, which pass always. Its own extension, of four values, with the rails' look. */
const railFilterExt = new DataFilterExtension({ filterSize: 4 });
const railsExt = new RailsExtension();
function railFilterProps(year: number, fade: number) {
  const all: [number, number] = [-FAR, FAR];
  return {
    filterRange: [[-FAR, year], [year, FAR], all, all] as [number, number][],
    filterSoftRange: (fade > 0 ? [[-FAR, year - fade], [year + fade, FAR], all, all] : null) as [number, number][] | null,
    filterTransformSize: false,
    filterTransformColor: true,
    extensions: LOOK_ON ? [railFilterExt, railsExt, hazeExt] : [railFilterExt, railsExt],
  };
}
/** Each rail path's track count (look/rails.ts railTracks), once per bundle. */
const tracksCache = new WeakMap<LayerData, Uint8Array>();
function railTracksOf(d: LayerData): Uint8Array {
  let t = tracksCache.get(d);
  if (!t) { t = railTracks(d.arrays.positions as Float32Array, d.arrays.startIndices as Uint32Array, d.count); tracksCache.set(d, t); }
  return t;
}

/** Interleave start/end into one Float32Array of size-2 filter values. Cached per layer. */
/** deck.gl reads binary attributes at vertex offsets (startIndices), so every per-object array
 *  (elevation, color, filter range, width) is expanded to one value per vertex here, once per layer. */
const expandCache = new WeakMap<LayerData, Map<string, Float32Array | Uint8Array>>();
function perVertex<T extends Float32Array | Uint8Array>(d: LayerData, key: string, src: T, size: number): T {
  let m = expandCache.get(d);
  if (!m) { m = new Map(); expandCache.set(d, m); }
  const hit = m.get(key);
  if (hit) return hit as T;
  const starts = d.arrays.startIndices as Uint32Array;
  const nv = starts[starts.length - 1];
  const out = new (src.constructor as new (n: number) => T)(nv * size);
  for (let i = 0; i < d.count; i++) {
    for (let v = starts[i]; v < starts[i + 1]; v++) for (let k = 0; k < size; k++) out[v * size + k] = src[i * size + k];
  }
  m.set(key, out);
  return out;
}

/** How many of the `entrances` layer's runs are drawn: with illustrative detail off, only the islands in the streets, which
 *  come first (pipeline/osm_features.py); none in a bundle made before them. */
export function entranceRuns(en: LayerData, illustrative: boolean): number {
  return illustrative ? en.count : Number((en.meta as { islands?: number } | undefined)?.islands ?? 0);
}

/** perVertex for a tile's layer: worked out for one tile's vertices when its layer wants them (tiles.ts LazyAttr), from the
 *  per-ring values `src`; `last`: a byte per vertex in place of the last of the `size` values (withWallCodes). */
function byRing(d: LayerData, src: Float32Array | Uint8Array, size: number, normalized = false, last?: Uint8Array): LazyAttr {
  const starts = d.arrays.startIndices as Uint32Array;
  return { owner: src, key: `ring${size}${last ? '-last' : ''}`, size, normalized, of: (v0, v1, r) => {
    const out = spreadRings(src, size, starts, r.i0, r.i1, v1 - v0);
    if (last) for (let v = v0, o = size - 1; v < v1; v++, o += size) out[o] = last[v];
    return out;
  } };
}

/** A per-vertex RGBA array with each vertex's wall code (`walls`, one byte per vertex: 0 not judged, 1 front, 2 party,
 *  3 other; pipeline/walls.py) in its alpha byte. The wall from vertex v to v + 1 is drawn by vertex v's instance, so
 *  the code reaches the wall it belongs to (look/buildings.ts). A bundle without codes keeps alpha 0. */
function withWallCodes(d: LayerData, rgba: Uint8Array): LazyAttr {
  const codes = d.arrays.walls as Uint8Array | undefined, starts = d.arrays.startIndices as Uint32Array;
  return byRing(d, rgba, 4, true, codes && codes.length === starts[starts.length - 1] ? codes : undefined);
}

/** perVertex for a level-of-detail set (scene/lod.ts): `src` holds `size` values per ring of the set's bundle, and each
 *  vertex of the set takes its ring's. `last`: a byte per vertex for the last of the `size` values, in place of the
 *  ring's (taken at `at[v]` where `at` is given). Worked out per unit (tiles.ts LazyAttr); `key` follows perVertex's. */
function owned(s: LodSet, key: string, src: Float32Array | Uint8Array, size: number, last?: Uint8Array, at?: Uint32Array): LazyAttr {
  return { owner: s, key, size, of: (v0, v1) => {
    const out = spreadOwners(src, size, s.owner, v0, v1);
    if (last) for (let v = v0, o = size - 1; v < v1; v++, o += size) out[o] = last[at ? at[v] : v];
    return out;
  } };
}

const filterCache = new WeakMap<LayerData, Float32Array>();
function filterValues(d: LayerData): Float32Array {
  let f = filterCache.get(d);
  if (!f) {
    const s = d.arrays.start as Float32Array, e = d.arrays.end as Float32Array;
    // a building with a sourced construction start enters then and rises to completion (DESIGN.md 10.1)
    const rise = d.arrays.rise as Float32Array | undefined;
    f = new Float32Array(d.count * 2);
    for (let i = 0; i < d.count; i++) {
      f[i * 2] = startValue(rise && rise[i] > 0 && rise[i] < s[i] ? rise[i] : s[i]); f[i * 2 + 1] = e[i];
    }
    filterCache.set(d, f);
  }
  return f;
}

/** What the parks' soft edge is made from (look/canopy.ts parkFringe): here, or ahead in a worker (prep.ts). */
export function fringeJob(parks: LayerData): FringeJob {
  const t = meshPolygons(parks);
  return { positions: t.arrays.positions as Float32Array, starts: t.arrays.startIndices as Uint32Array, filter: filterValues(t) };
}

/** The rail lines' filter values (filterValues) with the river runs' after them (elevated.ts RiverStructure.filter,
 *  raw years), each start encoded as filterValues does, so a run there from the scene's start does not fade in. */
const riverFilterCache = new WeakMap<Float32Array, Float32Array>();
function withRiverFilter(fv: Float32Array, raw: Float32Array): Float32Array {
  let f = riverFilterCache.get(raw);
  if (!f) {
    f = new Float32Array(fv.length + raw.length);
    f.set(fv);
    for (let i = 0; i < raw.length; i += 2) { f[fv.length + i] = startValue(raw[i]); f[fv.length + i + 1] = raw[i + 1]; }
    riverFilterCache.set(raw, f);
  }
  return f;
}

/**
 * Water states replace each other at survey boundaries: one state ends in the year the next begins. A feature fades
 * in over the `fade` years after its start and out over the `fade` years before its end, so at a boundary both states
 * would be part-transparent and the river would turn pale. Each water state that is replaced (end before FAR) is
 * therefore kept fully opaque for another `fade` years, until its successor has faded in, and then fades out: water
 * common to both states stays solid, water that is filled fades out after, new water fades in.
 */
export function waterFilterValues(start: Float32Array, end: Float32Array, fade: number): Float32Array {
  const f = new Float32Array(start.length * 2);
  for (let i = 0; i < start.length; i++) {
    f[i * 2] = startValue(start[i]);
    f[i * 2 + 1] = end[i] < FAR / 20 ? end[i] + 2 * fade : end[i];
  }
  return f;
}

/** waterFilterValues per vertex, made only when the cache has none (it is asked for every frame). */
function waterFilter(d: LayerData, fade: number): Float32Array {
  const key = `filter-water-${fade}`;
  const hit = expandCache.get(d)?.get(key);
  if (hit) return hit as Float32Array;
  return perVertex(d, key, waterFilterValues(d.arrays.start as Float32Array, d.arrays.end as Float32Array, fade), 2);
}

/**
 * deck.gl takes a new `data` object to be new data and rebuilds every attribute of the layer (for the buildings:
 * tesselation and a buffer upload of the whole city, about a second). The layers are remade on every frame, so each
 * one's `data` object is made once and handed back while the arrays it was made from are the same ones.
 */
const dataCache = new Map<string, { key: unknown[]; data: unknown }>();
function stable<T>(id: string, key: unknown[], make: () => T): T {
  const hit = dataCache.get(id);
  if (hit && hit.key.length === key.length && hit.key.every((k, i) => k === key[i])) return hit.data as T;
  const data = lean(make());
  dataCache.set(id, { key, data });
  return data;
}

/**
 * Layers drawn only from some zoom on (drop shadows, contact shading, sidewalks, the shore line, street trees) stay in
 * the layer list once made, with `visible: false` below their zoom. A layer left out of the list is finalized by
 * deck.gl, and coming back costs a tesselation and an upload of its whole buffer: 0.6 to 1.1 s each for the
 * buildings' shadows and contact shading, at every fly-in (reports/jitter.md). `keepAlive` says whether to push the
 * layer this frame: always once it has been drawn.
 */
const madeOnce = new Set<string>();
function keepAlive(id: string, shown: boolean, warm = false): boolean {
  if (shown || warm) madeOnce.add(id);
  return shown || madeOnce.has(id);
}
/** stable() for a layer that may be hidden (keepAlive): while hidden it keeps the data it was last drawn with, so a
 *  change of its arrays (a new bundle) is paid once it is shown again, not while nobody sees it. */
let warmLeft = 0, warmPending = false;
/** Debug: the tiles admitNear held back in the last frame. */
export let heldTiles = 0;
/**
 * The tiles that enter the near band this frame and whose layers were never made (a zoom out, a pan) are made at most
 * `budget` vertices and TILE_NEW_MAX tiles a frame, nearest first (SceneOptions.newTileVertices); the rest stay in the far band, drawn by their
 * unit, until a later frame makes them. Making a tile's layers is its models and its upload, some 50 to 100 ms each
 * on the reference laptop, and a zoom out brings several at once (reports/frame_work.md, change 3). Returns the
 * frame's bands, a copy where a tile is held back.
 */
const admitted = new WeakSet<Tile>();
function admitNear(band: Uint8Array, tiles: Tile[], scale: ArrayLike<number>, budget: number): Uint8Array {
  const fresh: number[] = [];
  // a tile of standing buildings (one of ended buildings has no cell, and draws nothing in most years), not yet made
  // and not let through before (a tile let through but not drawn, for want of buildings in the year, is not held again)
  for (let k = 0; k < tiles.length; k++) {
    if (band[k] === 0 && scale[k] >= 0 && tiles[k].cell && tiles[k].i1 > tiles[k].i0 && !madeOnce.has(`buildings#${k}`) && !admitted.has(tiles[k])) fresh.push(k);
  }
  // a frame that makes new tiles leaves the hidden warm-up (SceneOptions.warmTiles) for a later one
  if (fresh.length) warmLeft = 0;
  if (fresh.length < 2) { for (const k of fresh) admitted.add(tiles[k]); return band; }
  fresh.sort((a, b) => scale[a] - scale[b]);
  let left = budget, count = 0, out: Uint8Array | null = null;
  for (const k of fresh) {
    if (left > 0 && count < TILE_NEW_MAX) { left -= tiles[k].v1 - tiles[k].v0; count++; admitted.add(tiles[k]); continue; }
    (out ??= band.slice())[k] = 1;
    warmPending = true;
    heldTiles++;
  }
  return out ?? band;
}
/** Whether the last makeLayers left tile layers unmade that SceneOptions.warmTiles would make (main.ts asks for
 *  another frame while it does). */
export function tilesWarming(): boolean { return warmPending; }
/** A hidden layer whose data was made from other arrays (the bundle before a new bundle) is let go: its cache
 *  entry holds that bundle, and the arrays derived from it are cached by the bundle object, so one such layer keeps
 *  some 500 MB alive (reports/jitter.md). Says whether it was let go; the layer is made again when it is shown (a
 *  tile also by the warm-up, until the first switch: main.ts). */
function dropStale(id: string, shown: boolean, key: unknown[]): boolean {
  const hit = dataCache.get(id);
  if (shown || !hit || (hit.key.length === key.length && hit.key.every((k, i) => k === key[i]))) return false;
  dataCache.delete(id); madeOnce.delete(id);
  return true;
}
function stableShown<T>(id: string, shown: boolean, key: unknown[], make: () => T): T {
  const hit = dataCache.get(id);
  if (!shown && hit) return hit.data as T;
  return stable(id, key, make);
}

/**
 * The page's tile layers (several hundred, most hidden) are handed to deck.gl as the same objects from frame to frame
 * while what they are made from is the same (`key`): deck.gl then neither diffs nor updates them, where a new object
 * costs its making, a diff of its props, and, if any prop differs, an update (reports/jitter.md, "Tile layers that stay
 * the same"). What changes every frame (the year filter, a tile's prefix) is read at draw time (live.ts tileFrame).
 * Only the layers of the last frame are kept, so a tile let go (dropStale) does not hold its data here.
 */
let layerCache = new Map<string, { key: unknown[]; layer: Layer }>();
let layerNext = new Map<string, { key: unknown[]; layer: Layer }>();
function reuseLayer(id: string, key: unknown[], make: () => Layer): Layer {
  const hit = layerCache.get(id);
  const entry = hit && hit.key.length === key.length && hit.key.every((k, i) => k === key[i]) ? hit : { key, layer: make() };
  layerNext.set(id, entry);
  return entry.layer;
}

const materialCache = new WeakMap<LayerData, { look: Float32Array; color: Uint8Array }>();
/** Wall colours and the shader's per-building look values (look/materials.ts). Cached per layer. */
export function materialArrays(d: LayerData) {
  let m = materialCache.get(d);
  if (!m) { m = buildingLookArrays(d); materialCache.set(d, m); }
  return m;
}

const deckCache = new WeakMap<LayerData, Float32Array>();
/**
 * A raised line's structure (scene/elevated.ts) as two layers through the `rail-deck` and `rail-supports` layer types
 * (SolidPolygonLayer with the terrain's `pathSolid`: one shader program for every structure, linked once). A layer
 * id's suffix after '#' (`rail-deck#roads`) keeps the layers apart while the terrain treats them as one type.
 * - The deck, where `deckShown`, at every zoom.
 * - The supports, where `supportsShown` (illustrative detail on), and only from SUPPORT_ZOOM on. Below it they are
 *   in the list hidden, from the first frame the structure exists: the structures arrive with the terrain, after the
 *   page's warm-up (SceneOptions.warm), and making them at the first close view cost that frame some 35 ms (the
 *   jitter probe's zoom-in, reports/grade_audit.md). Hidden, they cost nothing to draw.
 * The data is made once per structure and per set of filter values (stable()); the switch for illustrative detail
 * only adds or drops a layer and changes none of its arrays.
 */
function structureLayers(layers: Layer[], common: object, suffix: string, es: ElevatedStructure | null | undefined, fv: Float32Array,
  deckShown: boolean, supportsShown: boolean, opt: SceneOptions, fade: number): void {
  if (!es) return;
  const near = (opt.zoom ?? 20) >= SUPPORT_ZOOM;
  for (const [base, bx, on] of [['rail-deck', es.deck, deckShown], ['rail-supports', es.supports, supportsShown]] as [string, Boxes, boolean][]) {
    const id = base + suffix, gated = base === 'rail-supports';
    if (!bx.count || !on) continue;
    layers.push(sameLayer(SolidPolygonLayer, {
      id, ...common, visible: !gated || near,
      data: stable(id, [bx, fv], () => {
        const nv = bx.startIndices[bx.count], f = new Float32Array(nv * 2), c = new Uint8Array(nv * 4);
        for (let v = 0; v < nv; v++) {
          // a box over a dated cut (Boxes.from) is drawn from the cut's year, not from its street's
          f[v * 2] = Math.max(fv[bx.src[v] * 2], bx.from?.[v] ?? 0); f[v * 2 + 1] = fv[bx.src[v] * 2 + 1];
          c.set(STRUCTURE_COLORS[bx.kind[v]] ?? STRUCTURE_COLORS[0], v * 4);
        }
        const q = slopedCorners(bx);
        return { length: bx.count, startIndices: bx.startIndices, attributes: {
          getPolygon: { value: q.positions, size: 3 },
          getElevation: { value: bx.elevation, size: 1 },
          getTgZ: { value: q.tgZ, size: 1 },
          getFillColor: { value: c, size: 4, normalized: true },
          getFilterValue: { value: f, size: 2 },
        } };
      }),
      positionFormat: 'XYZ', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      material: { ambient: 0.45, diffuse: 0.6, shininess: 8, specularColor: [20, 20, 20] as [number, number, number] },
      ...timeFilterProps(opt.year, fade), pickable: false,
    }));
  }
}

/**
 * The major bridges' landmark structures (scene/landmarkBridges.ts) through the same layer types as the raised lines'
 * structures (one shader program): level 0, the measured parts, always (`rail-deck#landmark-bridges`); level 1, the
 * members drawn by rule, with illustrative detail on (`rail-supports#landmark-bridges`); level 2, the fine members drawn
 * by rule, with illustrative detail on and only from its zoom on, kept in the list hidden below it (as the supports
 * are). Each box carries its own years; a bridge opens on a day, so there is no fade.
 */
function landmarkBridgeLayers(layers: Layer[], common: object, lb: LandmarkBridgeBoxes | null | undefined, illus: boolean, opt: SceneOptions,
  name = 'landmark-bridges', materials: readonly string[] = BRIDGE_MATERIALS, colors: Record<string, RGBA> = BRIDGE_COLORS): void {
  if (!lb) return;
  const near = (opt.zoom ?? 20) >= BRIDGE_NEAR_ZOOM;
  const ids = [`rail-deck#${name}`, `rail-supports#${name}`, `rail-supports#${name}-near`];
  for (let k = 0; k < 3; k++) {
    const bx = lb.levels[k], fv = lb.filter[k], id = ids[k];
    if (!bx.count || (k > 0 && !illus)) continue;
    layers.push(sameLayer(SolidPolygonLayer, {
      id, ...common, visible: k < 2 || near,
      data: stable(id, [bx, fv], () => {
        const nv = bx.startIndices[bx.count], c = new Uint8Array(nv * 4);
        const fallback = colors[materials[0]];
        for (let v = 0; v < nv; v++) c.set(colors[materials[bx.kind[v]]] ?? fallback, v * 4);
        const q = slopedCorners(bx);
        return { length: bx.count, startIndices: bx.startIndices, attributes: {
          getPolygon: { value: q.positions, size: 3 },
          getElevation: { value: bx.elevation, size: 1 },
          getTgZ: { value: q.tgZ, size: 1 },
          getFillColor: { value: c, size: 4, normalized: true },
          getFilterValue: { value: fv, size: 2 },
        } };
      }),
      positionFormat: 'XYZ', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      material: { ambient: 0.45, diffuse: 0.6, shininess: 8, specularColor: [20, 20, 20] as [number, number, number] },
      ...timeFilterProps(opt.year, 0), pickable: false,
    }));
  }
}

/** Changes to those wall heights for buildings that a model near by stands for (plaza_cafe/cafe_block.ts). */
export const deckFits: ((d: LayerData, heights: Float32Array) => void)[] = [];
/** Wall heights with illustrative detail on: the eave under a gable roof (look/roofs.ts), the roof deck under rooftop
 *  structures (look/rooftops.ts), else the building's height. Cached per layer. */
export function deckHeights(d: LayerData): Float32Array {
  let h = deckCache.get(d);
  if (!h) {
    const eave = gableRoofs(d).eave, drop = rooftops(d).drop, height = d.arrays.height as Float32Array;
    h = new Float32Array(d.count);
    for (let i = 0; i < d.count; i++) h[i] = Math.min(eave[i], height[i] - drop[i]);
    for (const fit of deckFits) fit(d, h);
    deckCache.set(d, h);
  }
  return h;
}

/** The walls' heights where a building is drawn whole. Measured slopes stand on their walls with the switch off too. */
const wallHeights = (d: LayerData, gables: boolean): Float32Array => gables ? deckHeights(d)
  : LOOK_ON && roofOf(d) ? gableRoofs(d, false).eave : d.arrays.height as Float32Array;
/** The heights in the far band, which draws no slopes and a building's measured pieces as one: a measured roof at its mean
 *  height, so that the building does not jump when it comes near. */
const farCache = new WeakMap<LayerData, Map<boolean, Float32Array>>();
function farHeights(d: LayerData, gables: boolean): Float32Array {
  const height = d.arrays.height as Float32Array, roof = roofOf(d);
  if (!roof) return gables ? deckHeights(d) : height;
  let m = farCache.get(d);
  if (!m) farCache.set(d, m = new Map());
  let h = m.get(gables);
  if (h) return h;
  h = (gables ? deckHeights(d) : height).slice();
  const si = d.arrays.startIndices as Uint32Array, P = d.arrays.positions as Float32Array;
  for (let i = 0; i < d.count; i++) {
    if (!isMeasured(roof, i)) continue;
    h[i] = height[i];
    if (isPiece(d, roof, i) || i + 1 >= d.count || !isPiece(d, roof, i + 1)) continue;
    let a = 0, q = 0;
    for (let k = i; k === i || (k < d.count && isPiece(d, roof, k)); k++) { const s = ringArea(P.subarray(si[k] * 2, si[k + 1] * 2)); a += s; q += s * height[k]; }
    if (a > 0) h[i] = q / a;
  }
  m.set(gables, h);
  return h;
}

const colorCache = new WeakMap<LayerData, Uint8Array>();
function buildingColorArray(d: LayerData): Uint8Array {
  let c = colorCache.get(d);
  if (!c) { c = buildingColors(d.arrays.kind as Uint8Array, d.arrays.tier as Uint8Array, d.arrays.material as Uint8Array | undefined); colorCache.set(d, c); }
  return c;
}

export function makeLayers(scene: SceneData, opt: SceneOptions): Layer[] {
  if (scene.trees !== extTrees) { extTrees = scene.trees; parkTreesExt = null; nbTreesExt = null; }
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [scene.origin[0], scene.origin[1], 0] as [number, number, number] };
  const layers: Layer[] = [];
  LOOK_ON = opt.look ?? true;
  lookState.year = opt.year; lookState.seconds = opt.seconds ?? 0; lookState.illustrative = opt.illustrative ?? true;
  lookState.proposed = false;
  // while the camera moves, the page fades the shadows and contact shading of its tiles at draw time (scene/motion.ts)
  const fadeSh = opt.passFade?.shadows ?? 1, fadeAo = opt.passFade?.ao ?? 1;
  warmLeft = opt.warmTiles ?? 0; warmPending = false; heldTiles = 0;
  layerCache = layerNext; layerNext = new Map();
  setPassFade('shadows', fadeSh); setPassFade('contact-shade', fadeAo);
  lookState.farShade = LOOK_ON ? farShade(opt.zoom ?? 20, fadeAo, fadeSh) : 0;
  { const t = Math.max(0, Math.min(1, ((opt.zoom ?? 0) - NEAR_ZOOM[0]) / (NEAR_ZOOM[1] - NEAR_ZOOM[0]))); lookState.near = t * t * (3 - 2 * t); }

  // Land (DESIGN.md 7, 10.2): 0 the scene, filled; 1 the county, outlined.
  const scenePart = landPart(scene.land, 0);
  if (scenePart.count) {
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'land-0', ...common,
      data: stable('land-0', [scenePart], () => ({ length: scenePart.count, startIndices: scenePart.startIndices, attributes: {
        getPolygon: { value: scenePart.positions, size: 2 }, getFilterValue: { value: scenePart.filter, size: 2 } } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false,
      // with the look, the land beyond the land-cover image matches it by year (palette.ts countryTone)
      getFillColor: LOOK_ON && scene.landcover && opt.illustrative !== false ? countryTone(opt.year, scene.landcover.woodRuleOn) : LAND,
      updateTriggers: { getFillColor: [LOOK_ON, Math.round(opt.year)] },
      pickable: false, ...timeFilterProps(opt.year, opt.fadeYears),
    }));
  }
  if (scene.landcover && LOOK_ON) {
    const lc = scene.landcover;
    landCoverExt ??= new LandCoverExtension({ year0: lc.year0, yearSpan: lc.yearSpan, woodRuleOn: lc.woodRuleOn,
      size: [lc.bounds[2] - lc.bounds[0], lc.bounds[3] - lc.bounds[1]] });
    layers.push(sameLayer(BitmapLayer, {
      id: 'landcover', ...common, loadOptions: IMAGE_LOAD, image: lc.image, bounds: lc.bounds, pickable: false,
      extensions: [landCoverExt, hazeExt], parameters: { depthCompare: 'always' as const, depthWriteEnabled: false },
    }));
  }
  // land beyond today's city limits keeps the land cover's fields until the USGS sheets show town there; that town is
  // drawn by the ground layer below, from ground_near.png (DESIGN.md 7)
  if (scene.ground && LOOK_ON) {
    const gd = scene.ground;
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'ground', ...common,
      data: stable('ground', [gd], () => ({ length: gd.count, startIndices: gd.arrays.startIndices as Uint32Array, attributes: {
        getPolygon: { value: gd.arrays.positions as Float32Array, size: 2 }, ...meshIndices(gd),
        getFilterValue: { value: perVertex(gd, 'filter', filterValues(gd), 2), size: 2 },
        getGroundSpan: { value: perVertex(gd, 'span', groundSpans(gd), 2), size: 2 },
      } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false, getFillColor: [255, 255, 255, 255],
      pickable: false, parameters: { depthTest: false },
      ...timeFilterProps(opt.year, 0), extensions: exts(groundExt ??= new GroundExtension({ near: scene.groundNear, pave: scene.pave }), hazeExt),
    }));
  }
  {
    const part = landPart(scene.land, 1);
    if (part.count) layers.push(sameLayer(PathLayer, {
      id: 'county-line', ...common,
      data: stable('land-line-1', [part], () => ({ length: part.count, startIndices: part.startIndices, attributes: {
        getPath: { value: part.positions, size: 2 }, getFilterValue: { value: part.filter, size: 2 } } })),
      positionFormat: 'XY', _pathType: 'loop', widthUnits: 'pixels', getWidth: 3, getColor: CITY_LINE,
      capRounded: true, jointRounded: true, pickable: false, ...timeFilterProps(opt.year, opt.fadeYears),
    }));
  }

  if (scene.relief) {
    layers.push(sameLayer(BitmapLayer, {
      id: 'relief', ...common, loadOptions: IMAGE_LOAD, image: scene.relief.image, bounds: scene.relief.bounds, pickable: false, extensions: LOOK_ON ? [hazeAlphaExt] : [],
      parameters: { depthCompare: 'always' as const, depthWriteEnabled: false },
    }));
  }
  if (scene.streams) {
    const st = scene.streams;
    layers.push(sameLayer(PathLayer, {
      id: 'streams', ...common,
      data: stable('streams', [st], () => ({ length: st.count, startIndices: st.arrays.startIndices as Uint32Array, attributes: {
        getPath: { value: st.arrays.positions as Float32Array, size: 2 },
        getFilterValue: { value: perVertex(st, 'filter', filterValues(st), 2), size: 2 },
        // drawn width by the length of stream above each piece (pipeline/stream_net.py): a convention, not a measurement
        ...(st.arrays.width ? { getWidth: { value: perVertex(st, 'width', st.arrays.width as Float32Array, 1), size: 1 } } : {}),
      } })),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', ...(st.arrays.width ? {} : { getWidth: 5 }), widthMinPixels: 0.8, getColor: STREAM,
      capRounded: true, jointRounded: true, pickable: false, ...timeFilterProps(opt.year, opt.fadeYears),
    }));
  }

  // parks' soft edges (illustrative; look/canopy.ts parkFringe), under the water so a riverside park's edge stops at the bank
  if (opt.illustrative ?? true) {
    const pk = scene.parks;
    const fr = stable('park-fringe', [pk], () => fringeOf(pk) ?? (j => parkFringe(j.positions, j.starts, j.filter))(fringeJob(pk)));
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'park-fringe', ...common,
      data: stable('park-fringe-data', [fr], () => ({ length: fr.count, startIndices: fr.startIndices, attributes: {
        getPolygon: { value: fr.positions, size: 2 },
        getFillColor: { value: fr.colors, size: 4, normalized: true },
        getFilterValue: { value: fr.filter, size: 2 },
      } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false,
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, extensions: exts(parkFringeExt ??= new ParkTreesExtension({ fringe: true, map: scene.parkMap }), hazeExt),
      parameters: { depthTest: false },
    }));
  }
  // parks first, then water over them: a park property often takes in its lakes and creeks (East Park Reservoir,
  // Pennypack and Wissahickon Creeks, FDR Park's lakes), which the water layer draws (config.PARK_POND_MAX_M2)
  for (const [id, d, color] of [['parks', scene.parks, PARK], ['water', scene.water, WATER]] as const) {
    const fv = id === 'water'
      ? waterFilter(d, opt.fadeYears)
      : perVertex(d, 'filter', filterValues(d), 2);
    layers.push(sameLayer(SolidPolygonLayer, {
      id, ...common,
      data: stable(id, [d, fv], () => ({ length: d.count, startIndices: d.arrays.startIndices as Uint32Array, attributes: {
        getPolygon: { value: d.arrays.positions as Float32Array, size: 2 }, ...meshIndices(d),
        getFilterValue: { value: fv, size: 2 },
        // per vertex already (pipeline/network.py): metres to the shore of the vertex's own dated water
        ...(id === 'water' && d.arrays.shore ? { getShoreDist: { value: d.arrays.shore as Uint8Array, size: 1 } } : {}),
      } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false, getFillColor: color,
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false,
      ...(id === 'water' && d.arrays.shore ? { extensions: exts(waterExt, hazeExt) } : {}),
      ...(id === 'parks' ? { extensions: exts(parkTreesExt ??= new ParkTreesExtension({ map: scene.parkMap, trees: scene.trees }), hazeExt) } : {}),
      parameters: { depthTest: false },
    }));
  }

  // paths and structures inside today's parks (pipeline/park_paths.py; look/canopy.ts ParkFeatureExtension): drawn with
  // the park map, so only with the look on; data (OSM's lines and outlines), so with illustrative detail off too
  if (LOOK_ON && scene.parkMap) {
    const pfx = parkFeatureExt ??= new ParkFeatureExtension({ map: scene.parkMap });
    const pa = scene.parkAreas, pp = scene.parkPaths, pm = scene.parkMarks;
    const ways = (id: string, d: LayerData, tone: (i: number) => ArrayLike<number>) => sameLayer(PathLayer, {
      id, ...common,
      data: stable(id, [d], () => ({ length: d.count, startIndices: d.arrays.startIndices as Uint32Array, attributes: {
        getPath: { value: d.arrays.positions as Float32Array, size: 2 },
        getWidth: { value: perVertex(d, 'width', d.arrays.width as Float32Array, 1), size: 1 },
        getColor: { value: perVertex(d, 'color', (() => {
          const out = new Uint8Array(d.count * 4);
          for (let i = 0; i < d.count; i++) out.set(tone(i), i * 4);
          return out;
        })(), 4), size: 4, normalized: true },
        getFilterValue: { value: perVertex(d, 'filter', filterValues(d), 2), size: 2 },
      } })),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', capRounded: true, jointRounded: true,
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false,
      extensions: exts(parkPathExt ??= new ParkFeatureExtension({ map: scene.parkMap, path: true }), hazeExt), parameters: { depthTest: false },
    });
    if (pa?.count) {
      layers.push(sameLayer(SolidPolygonLayer, {
        id: 'park-areas', ...common,
        data: stable('park-areas', [pa], () => {
          const kind = pa.arrays.kind as Uint8Array, starts = pa.arrays.startIndices as Uint32Array;
          const col = new Uint8Array((starts[pa.count]) * 4);
          for (let i = 0; i < pa.count; i++) {
            const c = PARK_FEATURE_TONES[kind[i]] ?? PARK_PAVED;
            for (let v = starts[i]; v < starts[i + 1]; v++) col.set([c[0], c[1], c[2], c[3]], v * 4);
          }
          return { length: pa.count, startIndices: starts, attributes: {
            getPolygon: { value: pa.arrays.positions as Float32Array, size: 2 }, ...meshIndices(pa),
            getFillColor: { value: col, size: 4, normalized: true },
            getFilterValue: { value: perVertex(pa, 'filter', filterValues(pa), 2), size: 2 },
          } };
        }),
        positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false,
        ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, extensions: exts(pfx, hazeExt), parameters: { depthTest: false },
      }));
    }
    const gd = scene.groundDrives;
    if (gd?.count) layers.push(ways('ground-drives', gd, () => ROAD));   // under the walks, the lots, and the streets
    if (pp?.count) {
      const earth = pp.arrays.surface as Uint8Array;
      layers.push(ways('park-paths', pp, i => earth[i] ? PARK_EARTH : PARK_PAVED));
    }
    if (pm?.count) {
      layers.push(sameLayer(ScatterplotLayer, {
        id: 'park-marks', ...common,
        data: stable('park-marks', [pm], () => {
          const kind = pm.arrays.kind as Uint8Array, col = new Uint8Array(pm.count * 4);
          for (let i = 0; i < pm.count; i++) col.set(PARK_FEATURE_TONES[kind[i]] ?? PARK_STONE, i * 4);
          return { length: pm.count, attributes: {
            getPosition: { value: pm.arrays.positions as Float32Array, size: 2 },
            getRadius: { value: pm.arrays.radius as Float32Array, size: 1 },
            getFillColor: { value: col, size: 4, normalized: true },
            getFilterValue: { value: filterValues(pm), size: 2 },
          } };
        }),
        radiusUnits: 'meters', stroked: false, filled: true, antialiasing: true,
        ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, extensions: exts(pfx, hazeExt), parameters: { depthTest: false },
      }));
    }
  }

  // the airports (pipeline/airfields.py; DESIGN.md 7, Airfields), under the parking lots, which the pipeline cut by the
  // pavement: OSM's runways, taxiways, and aprons are data; the grass round them and the runways' paint are by rule, so
  // they go with the illustrative switch. The paint is the layer's last runs, drawn as its own layer to fade in by zoom.
  const af = scene.airfields;
  if (af?.count) {
    const ill = opt.illustrative ?? true, kinds = af.arrays.kind as Uint8Array;
    const paintFrom = kinds.indexOf(AIRFIELD_PAINT) < 0 ? af.count : kinds.indexOf(AIRFIELD_PAINT);
    const airfield = (id: string, from: number, to: number, grass: boolean) => stable(id, [af, grass], () => {
      const d = runsFrom(af, from, to), kind = d.arrays.kind as Uint8Array, col = new Uint8Array(d.count * 4);
      for (let i = 0; i < d.count; i++) {
        const c = AIRFIELD_TONES[kind[i]] ?? AIRFIELD_APRON;
        col.set([c[0], c[1], c[2], kind[i] === AIRFIELD_GRASS && !grass ? 0 : 255], i * 4);
      }
      return { length: d.count, startIndices: d.arrays.startIndices as Uint32Array, attributes: {
        getPolygon: { value: d.arrays.positions as Float32Array, size: 2 }, ...meshIndices(d),
        getFillColor: { value: perVertex(d, 'color', col, 4), size: 4, normalized: true },
        getFilterValue: { value: perVertex(d, 'filter', filterValues(d), 2), size: 2 },
      } };
    });
    const flat = { positionFormat: 'XY' as const, _normalize: false, _windingOrder: 'CW' as const, filled: true, extruded: false,
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, parameters: { depthTest: false } };
    layers.push(sameLayer(SolidPolygonLayer, { id: 'airfields', ...common, data: airfield('airfields', 0, paintFrom, ill), ...flat }));
    const op = Math.max(0, Math.min(1, ((opt.zoom ?? 20) - RUNWAY_PAINT_ZOOM[0]) / (RUNWAY_PAINT_ZOOM[1] - RUNWAY_PAINT_ZOOM[0])));
    const shown = ill && op > 0.01 && paintFrom < af.count;
    if (keepAlive('airfield-paint', shown)) layers.push(sameLayer(SolidPolygonLayer, { id: 'airfield-paint', ...common, opacity: op, visible: shown,
      data: airfield('airfield-paint', paintFrom, af.count, true), ...flat }));
  }

  // today's surface parking lots (pipeline/parking_lots.py; DESIGN.md 7, Parking lots): data (a model's reading of the
  // 2025 photo), so drawn with illustrative detail off too. One flat tone over the ground; the pipeline cut them by the
  // streets with their sidewalks, the parks, and the water, so they draw over none of them, and every building stands
  // over them. Under the roads, so a street's end cap is never covered. With the look on, look/parking.ts paints the
  // asphalt and its stall lines (illustrative: they follow the switch's uniform, so the data stays the same).
  const pl = scene.parkingLots;
  if (pl?.count) {
    const stalls = LOOK_ON && pl.arrays.angle && pl.arrays.stalls ? (pl.meta as { stalls?: StallMeta }).stalls : undefined;
    if (stalls) parkingExt ??= new ParkingExtension({ meta: stalls });
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'parking-lots', ...common,
      data: stable('parking-lots', [pl, !!stalls, parkingMeshState.on], () => {
        const d = parkingMeshState.on ? pl : meshPolygons(pl);
        let col: Uint8Array | null = null;
        if (stalls) {
          const ang = d.arrays.angle as Float32Array, code = d.arrays.stalls as Uint8Array;
          col = new Uint8Array(d.count * 4);
          for (let i = 0; i < d.count; i++) col.set(parkingColor(ang[i], code[i]), i * 4);
        }
        return { length: d.count, startIndices: d.arrays.startIndices as Uint32Array, attributes: {
          getPolygon: { value: d.arrays.positions as Float32Array, size: 2 }, ...meshIndices(d),
          ...(col ? { getFillColor: { value: perVertex(d, 'color', col, 4), size: 4, normalized: true } } : {}),
          getFilterValue: { value: perVertex(d, 'filter', filterValues(d), 2), size: 2 },
        } };
      }),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false,
      ...(stalls ? {} : { getFillColor: PARKING_LOT }),
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false,
      extensions: stalls ? exts(parkingExt!) : exts(hazeExt), parameters: { depthTest: false },
    }));
  }

  // the shore as a line, as a map draws it, dated and faded as the water it bounds; under the wharves' decks. It
  // fades out in wide views, where a creek would otherwise be two dark lines (look/water.ts SHORE_LINE_ZOOM).
  const shoreOp = Math.max(0, Math.min(1, ((opt.zoom ?? 20) - SHORE_LINE_ZOOM[0]) / (SHORE_LINE_ZOOM[1] - SHORE_LINE_ZOOM[0])));
  const shoreShown = shoreOp > 0.01;
  if (scene.shoreline && keepAlive('shoreline', shoreShown, opt.warm)) {
    const sl = scene.shoreline;
    const fv = waterFilter(sl, opt.fadeYears);
    layers.push(sameLayer(PathLayer, {
      id: 'shoreline', ...common, opacity: shoreOp, visible: shoreShown,
      data: stableShown('shoreline', shoreShown, [sl, fv], () => ({ length: sl.count, startIndices: sl.arrays.startIndices as Uint32Array, attributes: {
        getPath: { value: sl.arrays.positions as Float32Array, size: 2 },
        getFilterValue: { value: fv, size: 2 },
      } })),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', getWidth: SHORE_LINE_M,
      widthMinPixels: SHORE_LINE_PX[0], widthMaxPixels: SHORE_LINE_PX[1], getColor: WATER_LINE, capRounded: true, jointRounded: true,
      pickable: false, ...timeFilterProps(opt.year, opt.fadeYears), parameters: { depthTest: false },
    }));
  }
  if (scene.wharves) {
    const wh = scene.wharves;
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'wharves', ...common,
      data: stable('wharves', [wh], () => ({ length: wh.count, startIndices: wh.arrays.startIndices as Uint32Array, attributes: {
        getPolygon: { value: wh.arrays.positions as Float32Array, size: 2 },
        getFilterValue: { value: perVertex(wh, 'filter', filterValues(wh), 2), size: 2 },
      } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      getElevation: WHARF_DECK_M, getFillColor: WHARF, pickable: false,
      material: { ambient: 0.45, diffuse: 0.6, shininess: 8, specularColor: [20, 20, 20] as [number, number, number] },
      ...timeFilterProps(opt.year, opt.fadeYears),
    }));
  }

  // a rail yard's ballast (illustrative; pipeline/yards.py): under the roads, which cross a yard on their own deck
  if (scene.railYardGround && (opt.illustrative ?? true)) {
    const yg = scene.railYardGround;
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'rail-yard-ground', ...common,
      data: stable('rail-yard-ground', [yg], () => ({ length: yg.count, startIndices: yg.arrays.startIndices as Uint32Array, attributes: {
        getPolygon: { value: yg.arrays.positions as Float32Array, size: 2 }, ...meshIndices(yg),
        getFilterValue: { value: perVertex(yg, 'filter', filterValues(yg), 2), size: 2 },
      } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false, getFillColor: BALLAST,
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, parameters: { depthTest: false },
    }));
  }

  // cemeteries (illustrative; pipeline/osm_features.py, look/cemetery.ts): a mown lawn with headstones in rows over
  // the grave field, and the drives; under the roads. Near the eye the stones stand (headstones.ts). The shader hazes it itself.
  if (LOOK_ON && scene.cemeteries?.count && (opt.illustrative ?? true)) {
    const cm = scene.cemeteries;
    cemeteryExt ??= new CemeteryExtension({ meta: metaOf(cm.meta) });
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'cemeteries', ...common,
      data: stable('cemeteries', [cm], () => {
        const kind = cm.arrays.kind as Uint8Array, ang = cm.arrays.angle as Float32Array, st = cm.arrays.startIndices as Uint32Array, share = cm.arrays.share as Uint8Array | undefined;
        const col = new Uint8Array(st[cm.count] * 4);
        for (let i = 0; i < cm.count; i++) {
          const c = cemeteryColor(kind[i], ang[i], share?.[i]);
          for (let v = st[i]; v < st[i + 1]; v++) col.set(c, v * 4);
        }
        return { length: cm.count, startIndices: st, attributes: {
          getPolygon: { value: cm.arrays.positions as Float32Array, size: 2 }, ...meshIndices(cm),
          getFillColor: { value: col, size: 4, normalized: true },
          getFilterValue: { value: perVertex(cm, 'filter', filterValues(cm), 2), size: 2 },
        } };
      }),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: false,
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, extensions: exts(cemeteryExt), parameters: { depthTest: false },
    }));
  }

  const r = scene.roads;
  // sidewalks (illustrative; look/ground.ts SidewalkExtension): the streets again, a band wider each side, under them;
  // faded in by zoom, below which the band is under a pixel
  const swOp = Math.max(0, Math.min(1, ((opt.zoom ?? 20) - SIDEWALK_ZOOM[0]) / (SIDEWALK_ZOOM[1] - SIDEWALK_ZOOM[0])));
  const swShown = swOp > 0.01;
  if (LOOK_ON && (opt.illustrative ?? true) && scene.groundNear && r.arrays.walk && keepAlive('sidewalks', swShown, opt.warm)) {
    const near = scene.groundNear;
    layers.push(sameLayer(PathLayer, {
      id: 'sidewalks', ...common, opacity: swOp, visible: swShown,
      data: stableShown('sidewalks', swShown, [r], () => {
        const w = r.arrays.width as Float32Array, k = r.arrays.walk as Float32Array;
        const sw = new Float32Array(r.count).map((_, i) => (k[i] > 0 ? w[i] + 2 * k[i] : 0));
        return { length: r.count, startIndices: r.arrays.startIndices as Uint32Array, attributes: {
          getPath: { value: r.arrays.positions as Float32Array, size: 2 },
          getWidth: { value: perVertex(r, 'sidewalk-width', sw, 1), size: 1 },
          getFilterValue: { value: perVertex(r, 'filter', filterValues(r), 2), size: 2 },
        } };
      }),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', capRounded: true, jointRounded: true,
      getColor: [255, 255, 255, 255], ...timeFilterProps(opt.year, opt.fadeYears), pickable: false,
      extensions: exts(sidewalkExt ??= new SidewalkExtension({ near }), hazeExt), parameters: { depthTest: false },
    }));
  }
  // raised expressways' and ramps' structures (scene/elevated.ts), under the road, which lies on the deck; all
  // illustrative (DESIGN.md 2 rule 8)
  const illus = opt.illustrative ?? true;
  structureLayers(layers, common, '#roads', scene.structures?.roads, filterValues(r), illus, illus, opt, opt.fadeYears);
  // raised city streets' deck slabs, drawn always, and their parapets and bents, illustrative (scene/elevated.ts)
  structureLayers(layers, common, '#streets', scene.structures?.streets, filterValues(r), true, illus, opt, opt.fadeYears);
  // footbridges, stairs, and boardwalks: the slab is the walk, drawn always; railings and bents illustrative
  if (scene.footbridges) structureLayers(layers, common, '#footbridges', scene.structures?.footbridges, filterValues(scene.footbridges), true, illus, opt, opt.fadeYears);
  if (scene.bridges) {
    // bridge decks at their own width, over the water (DESIGN.md 7, Bridges); drawn flat, like the roads, and before
    // them, so the roads, their paint, and the rail on a deck lie on it. A bridge
    // opens on a day, so its deck switches on then, without the 1.5-year fade, as a landmark part does
    const br = scene.bridges;
    // the deck box and piers on land (scene/elevated.ts; illustrative), switching on with the deck
    structureLayers(layers, common, '#bridges', scene.structures?.bridges, filterValues(br), illus, illus, opt, 0);

    layers.push(sameLayer(PathLayer, {
      id: 'bridges', ...common,
      data: stable('bridges', [br], () => ({ length: br.count, startIndices: br.arrays.startIndices as Uint32Array, attributes: {
        getPath: { value: br.arrays.positions as Float32Array, size: 2 },
        getWidth: { value: perVertex(br, 'width', br.arrays.width as Float32Array, 1), size: 1 },
        getFilterValue: { value: perVertex(br, 'filter', filterValues(br), 2), size: 2 },
      } })),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', widthMinPixels: 1.5, getColor: EXPRESSWAY,
      ...timeFilterProps(opt.year, 0), pickable: false,
    }));
  }

  // the major bridges' towers, cables, arches, and trusses (scene/landmarkBridges.ts; DESIGN.md 6.5, Bridges), before
  // the roads: a deck's top lies just under the road drawn on it (pipeline/bridges.py DECK_SINK_M), so the road and its
  // paint show on the deck
  landmarkBridgeLayers(layers, common, scene.structures?.landmarkBridges, illus, opt);

  layers.push(sameLayer(PathLayer, {
    id: 'roads', ...common,
    data: stable('roads', [r], () => ({ length: r.count, startIndices: r.arrays.startIndices as Uint32Array, attributes: {
      getPath: { value: r.arrays.positions as Float32Array, size: 2 },
      getWidth: { value: perVertex(r, 'width', r.arrays.width as Float32Array, 1), size: 1 },
      getFilterValue: { value: perVertex(r, 'filter', filterValues(r), 2), size: 2 },
    } })),
    positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', widthMinPixels: 0.5, capRounded: false, jointRounded: false,
    getColor: (_: unknown, { index }: { index: number }) => ((r.arrays.cls as Uint8Array)[index] <= 1 ? EXPRESSWAY : ROAD),
    ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, extensions: exts(roadToneExt, hazeExt),
  }));

  // road markings (look/markings.ts; pipeline/markings.py), on the roads and under the shadows; faded in by zoom,
  // below which a line is a fraction of a pixel. Recorded markings stay with illustrative detail off (the shader).
  const mk = scene.markings;
  const mkOp = Math.max(0, Math.min(1, (nearestZoom(opt.zoom ?? 20, opt.pitch) - MARKINGS_ZOOM[0]) / (MARKINGS_ZOOM[1] - MARKINGS_ZOOM[0])));
  const mkShown = mkOp > 0.01;
  if (mk && keepAlive('markings', mkShown, opt.warm)) {
    const meta = mk.meta as { yellow_from: number; dash_m: [number, number]; dash_old_m: [number, number] };
    markingsExt ??= new MarkingsExtension({ meta: { yellowFrom: meta.yellow_from, dash: meta.dash_m, dashOld: meta.dash_old_m,
      fadeYears: opt.fadeYears } as MarkingsMeta });
    layers.push(sameLayer(PathLayer, {
      id: 'markings', ...common, opacity: mkOp, visible: mkShown,
      // made when the markings arrive, hidden or not: on the page they come after the layer (main.ts LATE), and made only
      // when first shown they would hold a frame of the first approach; no new bundle changes them
      data: stable('markings', [mk], () => {
        const st = mk.arrays.style as Uint8Array, ru = mk.arrays.rule as Uint8Array, w = mk.arrays.width as Float32Array;
        const t0 = mk.arrays.start as Float32Array, t1 = mk.arrays.end as Float32Array;
        // per vertex: style, rule, and true width packed; the distance along the path; the start and end years
        const si = mk.arrays.startIndices as Uint32Array, dist = mk.arrays.dist as Float32Array;
        const marks = new Float32Array(dist.length * 4);
        for (let i = 0; i < mk.count; i++) {
          const code = packMark(st[i], ru[i], w[i]);
          for (let v = si[i]; v < si[i + 1]; v++) { marks[v * 4] = code; marks[v * 4 + 1] = dist[v]; marks[v * 4 + 2] = t0[i]; marks[v * 4 + 3] = t1[i]; }
        }
        return { length: mk.count, startIndices: si, attributes: {
          getPath: { value: mk.arrays.positions as Float32Array, size: 2 },
          getWidth: { value: perVertex(mk, 'width', w, 1), size: 1 },
          getMarks: { value: marks, size: 4 },
        } };
      }),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', widthMinPixels: MARKINGS_MIN_PX,
      capRounded: false, jointRounded: false, getColor: [255, 255, 255, 255], pickable: false,
      // no DataFilterExtension: the shader draws each marking in its years (look/markings.ts), to keep under WebGL's
      // 16 attributes with the terrain's
      extensions: LOOK_ON ? [markingsExt, hazeExt] : [markingsExt], parameters: { depthTest: false },
    }));
  }

  // subway and El entrances (illustrative; pipeline/osm_features.py): a stair opening and its guard, or an El stair's
  // first steps, at OSM's point; faded in with the markings, below which an opening is a couple of pixels. Before them in
  // the layer, the small islands in the streets (pipeline/islands.py): recorded, so they stay with illustrative detail off
  const en = scene.entrances;
  const enShown = en ? entranceRuns(en, opt.illustrative ?? true) : 0;
  if (en && enShown && keepAlive('entrances', mkShown, opt.warm)) {
    stairAt ??= stairFrames(en.arrays.positions as Float32Array, en.arrays.startIndices as Uint32Array, en.arrays.kind as Uint8Array, en.count);
    stairExt ??= new StairExtension({ length: stairLength(stairAt) });
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'entrances', ...common, opacity: mkOp, visible: mkShown,
      data: stableShown('entrances', mkShown, [en, enShown], () => {
        const kind = en.arrays.kind as Uint8Array, h = en.arrays.height as Float32Array;
        const col = new Uint8Array(en.count * 4), elev = new Float32Array(en.count);
        for (let i = 0; i < en.count; i++) {
          col.set(kind[i] === 0 ? ENTRANCE_OPENING : kind[i] === 1 ? ENTRANCE_GUARD : kind[i] === 2 ? ENTRANCE_STEPS
            : kind[i] === 3 ? ISLAND_PLANTED : kind[i] === 4 ? ISLAND_PAVED : ISLAND_ASPHALT, i * 4);
          elev[i] = Math.max(h[i], 0.05);   // the opening a hair above the street, so it is not lost in the ground
        }
        // every run's values, cut to the runs shown (the first), so the switch makes no new arrays
        const si = en.arrays.startIndices as Uint32Array, nv = si[enShown];
        return { length: enShown, startIndices: si.subarray(0, enShown + 1), attributes: {
          getPolygon: { value: (en.arrays.positions as Float32Array).subarray(0, nv * 2), size: 2 },
          getFillColor: { value: perVertex(en, 'color', col, 4).subarray(0, nv * 4), size: 4, normalized: true },
          getElevation: { value: perVertex(en, 'elev', elev, 1).subarray(0, nv), size: 1 },
          getFilterValue: { value: perVertex(en, 'filter', filterValues(en), 2).subarray(0, nv * 2), size: 2 },
          getStairFrame: { value: stairAt!.subarray(0, nv * 4), size: 4 },
        } };
      }),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      material: { ambient: 0.5, diffuse: 0.6, shininess: 8, specularColor: [20, 20, 20] as [number, number, number] },
      ...timeFilterProps(opt.year, opt.fadeYears), pickable: false, extensions: exts(stairExt, hazeExt),
      parameters: { depthWriteEnabled: true, depthCompare: 'less-equal' },   // a guard hides the stair behind it (terrain.ts SOLID)
    }));
  }

  if (scene.rail) {
    const rl = scene.rail;
    // the raised railways' structures (scene/elevated.ts), drawn before the track, which lies on the deck. The recorded
    // elevated pieces' deck always; their bents and solid sides, and every other raised run, are illustrative detail
    // (DESIGN.md 2 rule 8)
    const fv = filterValues(rl);
    structureLayers(layers, common, '', scene.structures?.rail, fv, true, illus, opt, opt.fadeYears);
    // with them the rail bridges over water, in the same layers: deck and piers as the other runs, the truss with the
    // deck (seen from every zoom), each with its run's own dates
    const rr = scene.structures?.railRiver;
    structureLayers(layers, common, '#rail', rr ? withRiver(scene.structures?.railRuns ?? null, rr, rl.count) : scene.structures?.railRuns,
      rr ? withRiverFilter(fv, rr.filter) : fv, illus, illus, opt, opt.fadeYears);
    // the track (look/rails.ts): a 5 m band for the line; with illustrative detail on, as wide as the tracks it stands
    // for, with their rails and ties painted on it near the camera
    layers.push(sameLayer(PathLayer, {
      id: 'rail', ...common,
      data: stable('rail', [rl, illus], () => {
        const si = rl.arrays.startIndices as Uint32Array, pos = rl.arrays.positions as Float32Array;
        const tracks = railTracksOf(rl), kind = rl.arrays.kind as Uint8Array;
        const codes = Array.from(tracks, (n, i) => trackCode(n, kind[i] === 2));
        return { length: rl.count, startIndices: si, attributes: {
          getPath: { value: pos, size: 2 },
          getFilterValue: { value: railFilterValues(pos, si, rl.count, filterValues(rl), codes), size: 4 },
          ...(illus ? { getWidth: { value: perVertex(rl, 'bed', Float32Array.from(tracks, n => bedWidth(n)), 1), size: 1 } } : {}),
        } };
      }),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', ...(illus ? {} : { getWidth: 5 }), widthMinPixels: 1, getColor: RAIL,
      ...railFilterProps(opt.year, opt.fadeYears), pickable: false,
    }));
  }
  if (scene.railYards) {
    // yard, siding, and spur tracks (pipeline/yards.py), each as wide as its ties are long, so a yard reads as rows
    const ry = scene.railYards;
    // one track each, its rails and ties painted near the camera with illustrative detail on (look/rails.ts)
    layers.push(sameLayer(PathLayer, {
      id: 'rail-yards', ...common,
      data: stable('rail-yards', [ry], () => {
        const si = ry.arrays.startIndices as Uint32Array, pos = ry.arrays.positions as Float32Array;
        return { length: ry.count, startIndices: si, attributes: {
          getPath: { value: pos, size: 2 },
          getFilterValue: { value: railFilterValues(pos, si, ry.count, filterValues(ry),
            new Float32Array(ry.count).fill(trackCode(1, false, false))), size: 4 },
        } };
      }),
      positionFormat: 'XY', _pathType: 'open', widthUnits: 'meters', getWidth: (ry.meta?.width_m as number | undefined) ?? 2.6,
      widthMinPixels: 0.5, getColor: RAIL, ...railFilterProps(opt.year, opt.fadeYears), pickable: false,
    }));
  }
  // tunnel portals: the headwall's mass and dark opening always, its facing, arch, parapet, and the approach's walls
  // with illustrative detail on (scene/portals.ts; docs/terrain.md 5)
  landmarkBridgeLayers(layers, common, scene.structures?.tunnelPortals, illus, opt, 'portals', PORTAL_MATERIALS, PORTAL_COLORS);

  // street and yard trees (illustrative; look/canopy.ts NeighbourhoodTreesExtension): crowns on a surface at canopy
  // height over the tiles of the canopy map that hold any, depth-tested with the buildings. At block scale a crown on
  // a flat surface reads as a disc hanging in the air, so the surface fades out over NEAR_ZOOM (the street's trees are
  // solid there: scene/streets.ts, docs/art_direction_street.md). While it fades it writes no depth, so a half-faded
  // crown does not hide a car or a solid tree behind it.
  const nearTrees = 1 - Math.max(0, Math.min(1, ((opt.zoom ?? 0) - NEAR_ZOOM[0]) / (NEAR_ZOOM[1] - NEAR_ZOOM[0])));
  if (LOOK_ON && (opt.illustrative ?? true) && scene.groundNear && scene.canopyNear && keepAlive('neighbourhood-trees', nearTrees > 0, opt.warm)) {
    const cn = scene.canopyNear;
    layers.push(sameLayer(SolidPolygonLayer, {
      id: 'neighbourhood-trees', ...common, opacity: nearTrees, visible: nearTrees > 0,
      ...(nearTrees < 1 ? { parameters: { depthWriteEnabled: false } } : {}),
      data: stable('neighbourhood-trees', [cn], () => cn.tiles.map(([a, b, c, d]) => [[a, b, STREET_CROWN_Z_M], [c, b, STREET_CROWN_Z_M], [c, d, STREET_CROWN_Z_M], [a, d, STREET_CROWN_Z_M]] as [number, number, number][])),
      getPolygon: (t: [number, number, number][]) => t, filled: true, extruded: false, getFillColor: [255, 255, 255, 255], pickable: false,
      extensions: [nbTreesExt ??= new NeighbourhoodTreesExtension({ near: scene.groundNear, canopy: cn, trees: scene.trees }), hazeExt],
    }));
  }

  // The buildings, in a block of their own: closures made elsewhere in this function (label accessors, kept by
  // deck.gl for the life of a layer) then do not hold this frame's bundle, which would keep the bundle and every array
  // derived from it alive after a new bundle (reports/jitter.md). 
  function buildingLayers(): void {
    const b = scene.buildings;
    // the closures below push to `out`, so the function's own scope, which every closure in it shares, does not hold
    // this frame's layers: a label layer's accessors would otherwise keep an earlier bundle's old tile layers, and their
    // arrays, after a switch
    const out = layers;
    // Landmark parts (tier 1) are drawn by their own layer below, so they are always out of range here
    const hide = [1];
    const hideKey = hide.join('');
    const fv = hiddenTiers(b, hide);
    // On the page the buildings come in tiles (scene/tiles.ts): each kind below is one layer per tile, and a tile out of
    // view is hidden but kept, with its buffers. A render, and a bundle with no tiles, draws one layer per kind.
    const tiles = opt.tileView ? (b as TiledData).tiles : undefined;
    const scale = tiles ? tiles.map(t => opt.tileView!(t.box, t.top)) : null;
    const inView = scale ? scale.map(s => s >= 0) : null;
    // each tile's band (scene/lod.ts): 0 near, 1 far. Without the look, or with a debug shader, every tile is near.
    let band = tiles && scale && opt.lod && LOOK_ON && !opt.plainBuildings ? tileBands(tiles, scale, opt.lod) : null;
    if (band && tiles && scale && opt.newTileVertices) band = admitNear(band, tiles, scale, opt.newTileVertices);
    if (band && opt.lod) setFarTone(opt.lod);
    const nearOnly = band ? { show: (k: number) => band[k] === 0 } : undefined;
    // with the bands, the buildings of TALL_M and more are drawn by their own layers in both (below), and a tile's own
    // layer leaves them out: their filter values put them out of range there
    const sets = band ? lodSets(b as TiledData) : null;
    const fvLow = sets ? withoutRings(fv, sets.tallRing) : fv;
    // the tile layers read the frame's year filter at draw time, not from their props (live.ts tileFrame)
    if (tiles && inView) { const f = timeFilterProps(opt.year, opt.fadeYears); setTileFilter(f.filterRange, f.filterSoftRange); }
    // `look`: everything else a kind's props are made from that may change (a strength, a switch); with it, a tile's
    // data and visibility, the same layer object is handed back (reuseLayer)
    const tiledLayer = (id: string, shown: boolean, key: unknown[], ranges: Range[] | undefined, whole: () => WholeData,
      make: (id: string, data: BinaryData, visible: boolean, count?: TileCount) => Layer,
      geom?: { count: number; startIndices: Uint32Array; owner: Uint32Array }, look: unknown[] = [],
      // `show`: whether tile k draws this kind in its band. For a kind in units of several tiles (scene/lod.ts), k is
      // the unit: `view`, whether it is in view; `drawn`, each unit's polygons to draw; `mask`, its tiles left out
      // `done`: unit k is drawn some other way and its layer is let go, buffers and all
      at?: { show?: (k: number) => boolean; done?: (k: number) => boolean; view?: (k: number) => boolean; drawn?: Int32Array; mask?: (k: number) => number }) => {
      if (!ranges || !inView) {
        if (!dropStale(id, shown, key) && keepAlive(id, shown, opt.warm)) out.push(make(id, stableShown(id, shown, key, () => withIndices(whole())), shown));
        return;
      }
      // the kind's single layer from the frames before the bundle was tiled (the page's load) is not drawn again
      if (dataCache.delete(id)) madeOnce.delete(id);
      let w: WholeData | null = null;
      // only the polygons that can be standing at this year are drawn, a prefix of each tile (live.ts); none, hidden
      const live = (b as TiledData).live, rings = live && tiles ? liveRings(live, tiles, opt.year) : null;
      const drawn = at?.drawn ?? (rings && geom && tiles ? livePolygons(geom, tiles, ranges, rings) : rings);
      ranges.forEach((r, k) => {
        if (r.i1 === r.i0) return;
        const tid = `${id}#${k}`;
        if (at?.done?.(k)) { if (dataCache.delete(tid)) madeOnce.delete(tid); return; }
        const vis = shown && (at?.view ? at.view(k) : inView[k]) && (!at?.show || at.show(k)) && (!drawn || drawn[k] > 0);
        dropStale(tid, vis, key);
        let alive = keepAlive(tid, vis);
        // a tile not yet made is made hidden while this frame's warm-up budget lasts (SceneOptions.warmTiles)
        const warms = !opt.warmUnitsOnly || !!at?.view;
        if (!alive && warms && warmLeft > 0) { warmLeft -= r.v1 - r.v0; alive = keepAlive(tid, false, true); }
        else if (!alive && warms && opt.warmTiles) warmPending = true;
        if (!alive) return;
        const data = stableShown(tid, vis, key, () => slice(w ??= whole(), r));
        const count = tileCount(tid, drawn ? drawn[k] : -1);
        if (at?.mask) setTileMask(count, at.mask(k));
        out.push(reuseLayer(tid, [data, vis, ...look], () => make(tid, data, vis, count)));
      });
    };
    const footprint = (): WholeData => ({ length: b.count, startIndices: b.arrays.startIndices as Uint32Array, triangles: bundleTriangles(b), attributes: {
      getPolygon: { value: b.arrays.positions as Float32Array, size: 2 },
      getElevation: byRing(b, b.arrays.height as Float32Array, 1),
      getFilterValue: byRing(b, fv, 2),
    } });
    const shadowStrength = Math.max(0, Math.min(1, ((opt.zoom ?? 20) - SHADOW_ZOOM_FROM) / 1));
    const shadowShown = shadowStrength > 0;
    const shadowSides = !!opt.shadowSidesOnly;
    if (LOOK_ON) tiledLayer('shadows', shadowShown, [b, hideKey], tiles, footprint, (id, data, visible, count) => polygonLayer(count, {
      id, ...common, opacity: shadowStrength, visible, data, sidesOnly: shadowSides,
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      getFillColor: [0, 0, 0, 255], pickable: false,
      // each ground pixel is shaded once: the first shadow fragment passes where the stencil is still 0 and sets it,
      // so overlapping faces and neighbours' shadows do not stack (the canvas has a stencil buffer: main.ts)
      parameters: { depthTest: true, depthCompare: 'less-equal' as const, depthWriteEnabled: false, cullMode: 'none' as const,
        stencilCompare: 'equal' as const, stencilWriteMask: 0xff, stencilPassOperation: 'increment-clamp' as const,
        stencilFailOperation: 'keep' as const, stencilDepthFailOperation: 'keep' as const },
      ...timeFilterProps(opt.year, opt.fadeYears), extensions: [filterExt, shadowExt, hazeAlphaExt], filterTransformColor: false,
    }), undefined, [shadowStrength, shadowSides], nearOnly);
    const lm = landmarkSubset(b);
    // landmark parts cast shadows like other buildings; the shared stencil keeps them from darkening ground that a
    // building's shadow already covers. One layer, so the camera's motion fades it through its props.
    if (lm.count > 0 && LOOK_ON && keepAlive('landmark-shadows', shadowShown, opt.warm)) layers.push(sameLayer(SolidPolygonLayer, {
      id: 'landmark-shadows', ...common, opacity: shadowStrength * fadeSh, visible: shadowShown && fadeSh > 0,
      data: stableShown('landmark-shadows', shadowShown, [lm], () => ({ length: lm.count, startIndices: lm.arrays.startIndices as Uint32Array, raise: lm.arrays.base, attributes: {
        getPolygon: { value: lm.arrays.positions as Float32Array, size: 2 },
        getElevation: { value: perVertex(lm, 'span', lm.arrays.span as Float32Array, 1), size: 1 },
        getFilterValue: { value: perVertex(lm, 'filter', filterValues(lm), 2), size: 2 },
      } })),
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      getFillColor: [0, 0, 0, 255], pickable: false,
      parameters: { depthTest: true, depthCompare: 'less-equal' as const, depthWriteEnabled: false, cullMode: 'none' as const,
        stencilCompare: 'equal' as const, stencilWriteMask: 0xff, stencilPassOperation: 'increment-clamp' as const,
        stencilFailOperation: 'keep' as const, stencilDepthFailOperation: 'keep' as const },
      ...timeFilterProps(opt.year, 0), extensions: [filterExt, shadowExt, hazeAlphaExt], filterTransformColor: false,
    }));
    // contact shading on the ground at the foot of walls (look/ao.ts; DESIGN.md 10.4), over the shadows, under the buildings
    const aoStrength = Math.max(0, Math.min(1, ((opt.zoom ?? 20) - AO_ZOOM_FROM) / 1));
    const aoShown = aoStrength > 0 && !(opt.deferFaint && aoStrength < AO_DEFER_BELOW);
    // its shader drops every roof vertex (look/ao.ts), so the page's tiles draw the walls only (live.ts sidesOnly)
    if (LOOK_ON) tiledLayer('contact-shade', aoShown, [b, hideKey], tiles, footprint, (id, data, visible, count) => polygonLayer(count, {
      id, ...common, opacity: aoStrength, visible, data, sidesOnly: true,
      positionFormat: 'XY', _normalize: false, _windingOrder: 'CW', filled: true, extruded: true, wireframe: false,
      getFillColor: [0, 0, 0, 255], pickable: false,
      parameters: { depthTest: true, depthCompare: 'less-equal' as const, depthWriteEnabled: false, cullMode: 'none' as const },
      ...timeFilterProps(opt.year, opt.fadeYears), extensions: [filterExt, contactExt, hazeAlphaExt], filterTransformColor: false,
    }), undefined, [aoStrength], nearOnly);
    const extrudedProps = {
      positionFormat: 'XY' as const, _normalize: false, _windingOrder: 'CW' as const, filled: true, extruded: true, wireframe: false,
      material: BUILDING_MATERIAL, pickable: false,
    };
    // gable roofs (look/roofs.ts; DESIGN.md 10.3) are illustrative: with the switch off, every building is its extrusion
    const gables = LOOK_ON && (opt.illustrative !== false || !!opt.surfaces);
    const sk = gables ? '' : '-flat';   // perVertex cache keys for the two sets of surface tones
    const lowKey = hideKey + (sets ? '-low' : '');
    tiledLayer('buildings', true, [b, lowKey, LOOK_ON, gables], tiles, () => ({ length: b.count, startIndices: b.arrays.startIndices as Uint32Array, triangles: bundleTriangles(b), attributes: {
      getPolygon: { value: b.arrays.positions as Float32Array, size: 2 },
      // walls stop at the eave where a gable roof stands on them, and at the roof deck where rooftop structures do
      getElevation: byRing(b, wallHeights(b, gables), 1),
      getFillColor: byRing(b, LOOK_ON ? surfaceArrays(b, gables).color : buildingColorArray(b), 4, true),
      getBuildingLook: byRing(b, materialArrays(b).look, 3),
      // wall and roof tones by class, and the year a later surface comes in (look/buildings.ts, look/materials.ts);
      // classes drawn by hash and share are illustrative, so with the switch off these are flat tones by kind
      getSurfWall: byRing(b, surfaceArrays(b, gables).wall, 4, true),
      // its spare alpha byte carries each wall's code (front, party, other; pipeline/walls.py), per vertex
      getSurfRoofA: withWallCodes(b, surfaceArrays(b, gables).roofA),
      getSurfRoofB: byRing(b, surfaceArrays(b, gables).roofB, 4, true),
      getFilterValue: byRing(b, fvLow, 2),
    } }), (id, data, visible, count) => polygonLayer(count, {
      id, ...common, data, visible,
      ...extrudedProps, ...timeFilterProps(opt.year, opt.fadeYears), extensions: opt.plainBuildings ? [filterExt] : exts(buildingExt, hazeExt),
      // with the look, buildings rise and sink and stay opaque (DESIGN.md 10.1); flat, they fade
      filterTransformColor: !LOOK_ON || !!opt.plainBuildings,
    }), undefined, [LOOK_ON, gables, !!opt.plainBuildings], nearOnly);

    // The far band and the tall buildings (scene/lod.ts), in units of several tiles: a unit's buildings under TALL_M from
    // their simplified outlines as flat faces, where any of its tiles is far, and its taller buildings in full wherever
    // it is in view. Every per-building value is the bundle's own, by ring.
    if (!(band && tiles && sets && inView)) { farPaint.current = null; farPaint.boxes = []; farPaint.paintBoxes = []; }
    if (band && tiles && sets && inView) {
      const setData = (s: LodSet, far: boolean) => (): WholeData => {
        const sf = surfaceArrays(b, gables);
        // the tall buildings are whole rings of the bundle, with its triangles; the far faces' outlines are simplified
        return { length: s.count, startIndices: s.startIndices, triangles: far ? null : ownedTriangles(b, s), attributes: {
          getPolygon: { value: s.positions, size: 2 },
          getElevation: owned(s, (gables ? 'height-deck' : 'height') + (far ? '-far' : ''), far ? farHeights(b, gables) : wallHeights(b, gables), 1),
          getFillColor: { ...owned(s, 'material-color' + sk, sf.color, 4), normalized: true },
          getBuildingLook: owned(s, 'look', materialArrays(b).look, 3),
          getSurfWall: { ...owned(s, 'surf-wall' + sk, sf.wall, 4), normalized: true },
          // the spare byte: each vertex's wall code as in the tiles' layers (withWallCodes), or, for the far faces, which
          // have no walls, the slot of its tile in its unit (lod.ts FAR_VS_MAIN_END)
          getSurfRoofA: { ...(far || !b.arrays.walls ? owned(s, 'surf-roof-a' + sk, sf.roofA, 4, far ? s.slot : undefined)
            : owned(s, 'surf-roof-a' + sk, sf.roofA, 4, b.arrays.walls as Uint8Array, s.vfrom)), normalized: true },
          getSurfRoofB: { ...owned(s, 'surf-roof-b' + sk, sf.roofB, 4), normalized: true },
          getFilterValue: owned(s, 'filter-hide-' + hideKey, fv, 2),
        } };
      };
      const bandProps = { ...common, ...extrudedProps, ...timeFilterProps(opt.year, opt.fadeYears), filterTransformColor: false };
      const { low, tall } = sets;
      const seen = (s: LodSet) => (j: number) => s.units[j].tiles.some(k => inView[k]);
      const lowMask = (j: number) => low.units[j].tiles.reduce((m, k, slot) => (band[k] === 0 ? m | (1 << slot) : m), 0);
      // the far band's standing units painted into the ground once their paint is ready (scene/far_paint.ts): their
      // faces are then left out, and the paint takes the same values by building and the same mask of near tiles
      const paint = farPaint.active && farPaint.enabled ? paintFor(low, k => tiles[k].box) : null;
      farPaint.current = paint; farPaint.boxes = []; farPaint.paintBoxes = [];
      if (paint) {
        const sf = surfaceArrays(b, gables);
        paint.setValues(`${hideKey}|${gables}`, () => ({ color: sf.color, wall: sf.wall, roofA: sf.roofA, roofB: sf.roofB,
          look: materialArrays(b).look, height: farHeights(b, gables), filter: fv }));
        for (let j = 0; j < low.units.length; j++) paint.setMask(j, lowMask(j));
        const boxes: [number, number, number, number][] = [];
        const drawn: [number, number, number, number][] = [];
        for (let j = 0; j < low.units.length; j++) if (paint.painted(j)) for (const k of low.units[j].tiles) if (band[k] === 1) {
          drawn.push(tiles[k].box);
          if (inView[k]) boxes.push(tiles[k].box);
        }
        farPaint.boxes = boxes;
        farPaint.paintBoxes = drawn;
      }
      const standing = unitCounts(low, opt.year), painter = paint;
      const lowKeyed = [b, hideKey, gables], lowDone = (j: number): boolean => !!painter && (painter.painted(j) || painter.soon(j) || (standing[j] === 0));
      // every unit that can be is painted: the few that are not (tiles of buildings that end) are cut out of the set now,
      // and the set lets go of its outlines, which nothing reads again unless the key changes (lod.ts release)
      if (paint && !low.released && paint.readyCount === paint.list.length) {
        const w = setData(low, true)();
        low.units.forEach((u, j) => {
          if (u.i1 === u.i0 || lowDone(j)) return;
          const p = stable(`low#${j}`, lowKeyed, () => slice(w, u)).attributes.getPolygon;
          if (p.value) p.value = p.value.slice();   // not uploaded yet: a copy of its own, not a view of the set's
        });
        // today's city only draws nothing of the painted units again under this key, so their data goes with the outlines
        const outlines = low.positions;
        low.release();
        low.units.forEach((_, j) => { if (lowDone(j) && dataCache.delete(`low#${j}`)) madeOnce.delete(`low#${j}`); }); letGo(outlines);
      }
      tiledLayer('low', true, lowKeyed, low.units, setData(low, true), (id, data, visible, count) =>
        polygonLayer(count, { id, ...bandProps, data, visible, extensions: [filterExt, farExt, hazeExt] }, FarPolygonLayer),
        undefined, [gables], { view: seen(low), drawn: standing,
          // painted, its faces are not drawn again (far_paint.ts); about to be, on the first load, they are not made
          // (and in today's edition the buildings gone by today are never drawn)
          done: lowDone,
          show: j => low.units[j].tiles.some(k => inView[k] && band[k] === 1),
          mask: lowMask });
      tiledLayer('tall', true, [b, hideKey, gables], tall.units, setData(tall, false), (id, data, visible, count) =>
        polygonLayer(count, { id, ...bandProps, data, visible, extensions: [filterExt, buildingExt, hazeExt] }),
        undefined, [gables], { view: seen(tall), drawn: unitCounts(tall, opt.year) });
    }

    const roofLayer = (id: string, data: BinaryData, visible: boolean, count?: TileCount) => polygonLayer(count, {
      id, ...common, data, visible,
      positionFormat: 'XYZ', _normalize: false, _windingOrder: 'CW', _full3d: true, filled: true, extruded: false, pickable: false,
      ...timeFilterProps(opt.year, opt.fadeYears), extensions: [filterExt, roofRiseExt, hazeExt], filterTransformColor: false,
    });
    const gableData = (roofs: ReturnType<typeof gableRoofs>) => (): WholeData => ({ length: roofs.count, startIndices: roofs.startIndices, attributes: {
      getPolygon: { value: roofs.positions, size: 3 },
      getFillColor: polygonColors(roofs),
      getFilterValue: { value: roofFilterValues(roofs, fv, hideKey), size: 2 },
    } });
    // measured slopes (scene/measured.ts) are not illustrative: they stay, without the roofs drawn by rule
    if (!gables && LOOK_ON && roofOf(b)) {
      const roofs = gableRoofs(b, false);
      tiledLayer('measured-roofs', true, [roofs, hideKey], tiles && inView ? tileRanges(roofs, tiles) : undefined, gableData(roofs), roofLayer, roofs, [], nearOnly);
    }
    if (gables) {
      // penthouses, bulkheads, and plant on flat roofs (look/rooftops.ts) are illustrative like the gables
      const roofs = gableRoofs(b), tops = rooftops(b);
      if (tiles && inView) {
        // On the page a tile's gable roofs and rooftops are one layer, from one geometry ordered by building (tiles.ts
        // mergeGeometries): the two kinds have the same props and extensions, and each layer drawn costs the main thread
        // its share of the frame (reports/jitter.md, "Fewer layers per tile"). The frames before the bundle was tiled
        // drew them apart; those layers are not drawn again.
        for (const id of ['gable-roofs', 'rooftops']) if (dataCache.delete(id)) madeOnce.delete(id);
        const both = mergeGeometries(roofs, tops);
        // a tiled bundle's roofs are drawn from the merged geometry alone
        for (const g of [roofs, tops]) if (g.positions.length) { letGo(g.positions, g.colors); g.positions = new Float32Array(0); g.colors = new Uint8Array(0); }
        tiledLayer('roofs', true, [both, hideKey], tileRanges(both, tiles), () => ({ length: both.count, startIndices: both.startIndices, attributes: {
          getPolygon: { value: both.positions, size: 3 },
          getFillColor: polygonColors(both),
          getFilterValue: { owner: both, key: hideKey, size: 2, of: (v0, v1) => mergedFilterValues(both, roofs.count, fv, tops.since, v0, v1) },
        } }), roofLayer, both, [], nearOnly);
      } else {
        tiledLayer('gable-roofs', true, [roofs, hideKey], undefined, gableData(roofs), roofLayer);
        tiledLayer('rooftops', true, [tops, hideKey], undefined, () => ({ length: tops.count, startIndices: tops.startIndices, attributes: {
          getPolygon: { value: tops.positions, size: 3 },
          getFillColor: polygonColors(tops),
          getFilterValue: { value: rooftopFilterValues(tops, fv, hideKey), size: 2 },
        } }), roofLayer);
      }
    }

    // Landmarks change at sourced dates (a tower stage, a fire), so they switch without the fade: a stage that fades in
    // over 1.5 years would leave the earlier stage showing through after the handover.
    if (lm.count > 0) {
      layers.push(sameLayer(SolidPolygonLayer, {
        id: 'landmarks', ...common,
        data: stable('landmarks', [lm], () => ({ length: lm.count, startIndices: lm.arrays.startIndices as Uint32Array, raise: lm.arrays.base, attributes: {
          getPolygon: { value: lm.arrays.positions as Float32Array, size: 2 },
          getElevation: { value: perVertex(lm, 'span', lm.arrays.span as Float32Array, 1), size: 1 },
          getFillColor: { value: perVertex(lm, 'color', buildingColorArray(lm), 4), size: 4, normalized: true },
          // the roof's tone and the material byte for the surface drawn by rule (look/landmarks.ts)
          getLandmarkSurf: { value: perVertex(lm, 'landmark-surf', landmarkSurfArray(lm, buildingColorArray(lm)), 4), size: 4, normalized: true },
          getLandmarkWin: { value: perVertex(lm, 'landmark-win', lm.arrays.win as Float32Array, 4), size: 4 },
          getFilterValue: { value: perVertex(lm, 'filter', filterValues(lm), 2), size: 2 },
        } })),
        ...extrudedProps, ...timeFilterProps(opt.year, 0), extensions: exts(landmarkExt, hazeExt),
      }));
    }
  }
  buildingLayers();
  // rows of seats and aisles on the stadiums' stands (illustrative; scene/seats.ts): drawn only near a stadium, hidden elsewhere
  const seats = scene.stadiumSeats;
  if (LOOK_ON && illus && seats?.count) {
    const op = seatsOpacity(seats.meta as unknown as SeatsMeta, opt.zoom ?? 20, opt.year, opt.fadeYears, opt.view);
    if (keepAlive('stadium-seats', op > 0, opt.warm)) layers.push(seatsLayer(stable('stadium-seats', [seats, seatsCovered()], () => seatsData(seats)), op, common, [hazeExt]));
  }
  // The pitched roofs of gable parts stand on those walls from the eave to the ridge. They are measured, not
  // illustrative, so they are drawn with every switch; like the parts they switch at their dates without a fade.
  const allRoofs = scene.landmarkRoofs ?? [];
  if (allRoofs.length > 0) {
    const standing = allRoofs.map(r => (r.start <= opt.year && opt.year <= r.end ? '1' : '0')).join('');
    const roofs = stable('landmark-roofs', [allRoofs, standing], () => allRoofs.filter((_, i) => standing[i] === '1'));
    if (roofs.length > 0 || opt.warm) {
      layers.push(sameLayer(SolidPolygonLayer<LandmarkRoof>, {
        id: 'landmark-roofs', ...common, data: roofs, visible: roofs.length > 0, positionFormat: 'XYZ', _full3d: true, filled: true, extruded: false, pickable: false,
        getPolygon: r => r.polygon, getFillColor: landmarkRoofColor,
        ...(LOOK_ON ? { getLandmarkFace: landmarkFace, extensions: [landmarkFaceExt, hazeExt] } : { extensions: [] }),
      }));
    }
  }

  // illustrative traffic (DESIGN.md 10.5), with the look and illustrative detail on
  if (LOOK_ON && lookState.illustrative && scene.traffic && opt.view) {
    layers.push(...trafficLayers(scene.traffic, opt.year, opt.seconds ?? 0, opt.view, scene.origin, [hazeExt], opt.warm));
  }

  if (opt.labels) {
    const wanted = visibleLabels(scene.landmarks, opt.year).filter(l => !samePlace(l, opt.found) && (!opt.labelOnly || opt.labelOnly[l.id] > 0));
    let shown = declutter(wanted, opt.project, opt.avoid, opt.frame);
    // the video names its own places (opt.labelOnly)
    if (!opt.labelOnly && opt.project) shown = pickLabels(wanted, opt.zoom ?? 20, opt.project, opt.avoid, opt.frame);
    // the same labels as the frame before keep the same array, so their layer's data does not change (deck.gl would
    // lay out every character again)
    const of = (style: LabelStyle) => sameLabels(style, shown.filter(l => l.style === style));
    const text = { getPosition: (l: ScreenLabel) => l.position, getText: (l: ScreenLabel) => l.text,
      getTextAnchor: 'middle' as const, getAlignmentBaseline: 'bottom' as const, billboard: true, sizeUnits: 'pixels' as const };
    // the labels of landmarks, in scene metres
    const placed = { ...text, ...common, getPosition: labelMetres(scene.origin) };
    const landmarks = of('landmark'), only = opt.labelOnly;
    layers.push(new TextLayer<ScreenLabel>({
      id: 'landmark-labels', data: landmarks, ...placed,
      // a paper-toned box, as a label pasted on a map; an outline halo is not used (it broke thin strokes, see below)
      getSize: l => l.size ?? STYLE.landmark.size, background: true,
      getColor: only ? l => [30, 30, 30, 230 * only[l.id]] : [30, 30, 30, 230],
      getBackgroundColor: only ? l => [244, 240, 228, 190 * only[l.id]] : [244, 240, 228, 190],
      backgroundPadding: PAD_LANDMARK, fontFamily: 'Georgia, serif', parameters: OVER_BUILDINGS,
      updateTriggers: { getPosition: landmarks.map(l => l.id).join(','), getSize: landmarks.map(l => l.size).join(','), getColor: only, getBackgroundColor: only },
    }));
  }
  // the ground bake (scene/ground_bake.ts, `?groundbake=1`): the ground's stack as the bake's copies, from the bottom
  // up to the first layer that must stay live, which keeps itself and every baked layer after it on the page; the live
  // flat land stays beyond the rings
  if (opt.groundBake && LOOK_ON) {
    let live = false;
    gbState.live = [];
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (!inGroundStack(l.id)) continue;
      const copy = () => bakeCopy(l, { fade: opt.fadeYears, near: scene.groundNear });
      if (l.id === 'land-0') { layers.splice(++i, 0, copy()); continue; }
      if (l.id === 'landcover') { layers.splice(i, 1, l.clone({ extensions: [gbRingExt ??= new GroundBakeRingExtension(), hazeExt] } as never), copy()); i++; continue; }
      const why = live ? 'after a live layer' : staysLive(l);
      if (why) { live = true; gbState.live.push(`${l.id}: ${why}`); continue; }
      layers[i] = copy();
    }
  }
  // the last frame's layers that were not handed over again would otherwise stay alive, with their data, until the
  // next call: after a new bundle on a paused page, that is the other bundle's arrays
  layerCache = new Map();
  return layers;
}
let gbRingExt: GroundBakeRingExtension | null = null;

const spanCache = new WeakMap<LayerData, Float32Array>();
/** Per-block [start, full] of the town ground's fill interval. */
function groundSpans(d: LayerData): Float32Array {
  let f = spanCache.get(d);
  if (!f) {
    const s = d.arrays.start as Float32Array, u = (d.arrays.full ?? d.arrays.start) as Float32Array;
    f = new Float32Array(d.count * 2);
    for (let i = 0; i < d.count; i++) { f[i * 2] = s[i]; f[i * 2 + 1] = u[i]; }
    spanCache.set(d, f);
  }
  return f;
}

const hiddenCache = new WeakMap<LayerData, Map<string, Float32Array>>();
/** Filter values with the given tiers pushed out of range (never drawn by this layer). Cached per tier set. */
function hiddenTiers(b: LayerData, tiers: number[]): Float32Array {
  let m = hiddenCache.get(b);
  if (!m) { m = new Map(); hiddenCache.set(b, m); }
  const key = tiers.join(',');
  let f = m.get(key);
  if (!f) {
    f = new Float32Array(filterValues(b));
    const tier = b.arrays.tier as Uint8Array;
    for (let i = 0; i < b.count; i++) if (tiers.includes(tier[i])) { f[i * 2] = FAR * 2; f[i * 2 + 1] = FAR * 2; }
    m.set(key, f);
  }
  return f;
}

const withoutCache = new WeakMap<Float32Array, Float32Array>();
/** Filter values `fv` with the rings marked in `out` put out of range, as hiddenTiers does a tier. Cached per `fv`
 *  (whose rings are one bundle's, as `out` is). */
function withoutRings(fv: Float32Array, out: Uint8Array): Float32Array {
  let f = withoutCache.get(fv);
  if (!f) {
    f = new Float32Array(fv);
    for (let i = 0; i < out.length; i++) if (out[i]) { f[i * 2] = FAR * 2; f[i * 2 + 1] = FAR * 2; }
    withoutCache.set(fv, f);
  }
  return f;
}

/** The land polygons of one kind, with their own positions and start indices. */
type LandPart = { count: number; positions: Float32Array; startIndices: Uint32Array; filter: Float32Array };
const landCache = new WeakMap<LayerData, Map<number, LandPart>>();
/** The polygons of one land kind, with their own positions, start indices and per-vertex [start, end] filter values. */
function landPart(land: LayerData, kind: number): LandPart {
  let m = landCache.get(land);
  if (!m) { m = new Map(); landCache.set(land, m); }
  const hit = m.get(kind);
  if (hit) return hit;
  const kinds = land.arrays.kind as Uint8Array, si = land.arrays.startIndices as Uint32Array, pos = land.arrays.positions as Float32Array;
  const st = land.arrays.start as Float32Array | undefined, en = land.arrays.end as Float32Array | undefined;
  const chunks: Float32Array[] = [], starts = [0], spans: [number, number][] = [];
  for (let i = 0; i < land.count; i++) {
    if (kinds[i] !== kind) continue;
    chunks.push(pos.subarray(si[i] * 2, si[i + 1] * 2));
    starts.push(starts[starts.length - 1] + (si[i + 1] - si[i]));
    spans.push([st ? startValue(st[i]) : -FAR, en ? en[i] : FAR]);
  }
  const nv = starts[starts.length - 1];
  const positions = new Float32Array(nv * 2), filter = new Float32Array(nv * 2);
  let o = 0;
  for (const c of chunks) { positions.set(c, o); o += c.length; }
  spans.forEach(([a, b], k) => { for (let v = starts[k]; v < starts[k + 1]; v++) { filter[v * 2] = a; filter[v * 2 + 1] = b; } });
  const part = { count: starts.length - 1, positions, startIndices: new Uint32Array(starts), filter };
  m.set(kind, part);
  return part;
}

/** A roof face's colour: its tone (the sourced covering on a slope, else the wall material, else the landmark tint)
 *  under the scene's sun, as deck.gl lights the walls. */
function landmarkRoofColor(r: LandmarkRoof): [number, number, number, number] {
  const wall = r.material & 15, cover = r.material >> 4;
  const wallTone = wall > 0 ? LANDMARK_MATERIALS[LANDMARK_MATERIAL_ORDER[wall - 1]] : LANDMARK;
  const tone = r.kind === 'slope' && cover > 0 ? LANDMARK_ROOFS[LANDMARK_ROOF_ORDER[cover - 1]]
    : r.kind === 'slope' ? wallTone.map(v => v * ROOF_FROM_WALL) : wallTone;
  return [...lit(tone, r.normal), 255];
}

const landmarkCache = new WeakMap<LayerData, LayerData>();
/** The tier-1 (landmark) polygons of the buildings layer as a small layer of their own. */
export function landmarkSubset(b: LayerData): LayerData {
  const hit = landmarkCache.get(b);
  if (hit) return hit;
  const tier = b.arrays.tier as Uint8Array;
  const starts = b.arrays.startIndices as Uint32Array;
  const pos = b.arrays.positions as Float32Array;
  const idx: number[] = [];
  for (let i = 0; i < b.count; i++) if (tier[i] === 1) idx.push(i);
  const nv = idx.reduce((n, i) => n + starts[i + 1] - starts[i], 0);
  const positions = new Float32Array(nv * 2);
  const startIndices = new Uint32Array(idx.length + 1);
  let v = 0;
  idx.forEach((i, k) => {
    startIndices[k] = v;
    positions.set(pos.subarray(starts[i] * 2, starts[i + 1] * 2), v * 2);
    v += starts[i + 1] - starts[i];
  });
  startIndices[idx.length] = v;
  const arrays: LayerData['arrays'] = { positions, startIndices };
  for (const key of ['start', 'end', 'height', 'kind', 'tier', 'conf', 'material']) {
    const src = b.arrays[key];
    if (!src) continue;
    const out = new (src.constructor as new (n: number) => typeof src)(idx.length);
    idx.forEach((i, k) => { out[k] = src[i]; });
    arrays[key] = out;
  }
  // a part raised off the ground (pipeline/landmarks.py base_m; export.py meta landmark_base): `base`, metres from its
  // landmark's base to its underside, which terrain.ts addBases adds to the part's base, and `span`, the part's own
  // extrusion from there to its top
  const at = new Map(idx.map((i, k) => [i, k]));
  const base = new Float32Array(idx.length);
  for (const [i, m] of (b.meta?.landmark_base ?? []) as [number, number][]) { const k = at.get(i); if (k !== undefined) base[k] = m; }
  const height = arrays.height as Float32Array | undefined;
  arrays.base = base;
  // windows drawn by rule on a part's walls (export.py meta landmark_windows; look/landmarks.ts)
  const win = new Float32Array(idx.length * 4);
  for (const [i, ...w] of (b.meta?.landmark_windows ?? []) as number[][]) { const k = at.get(i); if (k !== undefined) win.set(w, k * 4); }
  arrays.win = win;
  if (height) arrays.span = height.map((h, k) => h - base[k]);
  const out: LayerData = { count: idx.length, arrays, meta: b.meta };
  landmarkCache.set(b, out);
  return out;
}
