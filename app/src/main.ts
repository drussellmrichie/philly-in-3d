/** App entry: loads the scene bundle, runs the clock and camera, exposes window.__timelapse for the renderer. */
import { bridgeStructure, clashTest, footbridgeStructure, onBridgeDeck, onLand, railStructures, roadStructure, streetStructure, trafficProfiles, type RiverBridge } from './scene/elevated';
import { landmarkBridgeBoxes, landmarkSolids, onLandmarkBridge, onOwnPiers, type LandmarkBridgeData } from './scene/landmarkBridges';
import { portalBoxes, type TunnelPortalData } from './scene/portals';
import { farPaint, takeFarPaintChange } from './scene/far_paint';
import { applyProfiles, CAMERA_GROUND_R_M, cameraGround, groundAt, groundRange, RING_BAKES_PER_FRAME, surfaceAt, terrainState, trafficGroundFor, withTerrain, gridUpload, type TerrainData } from './scene/terrain';
import { meetEnds, meetProfileEnds, taperProfiles, withoutTapers, withTapers } from './scene/tapers';
import { loadTerrainGrid, type TerrainMeta } from './scene/terrain_data';
import { AutoDetail, detailNote, forgetChoiceIf, keptChoice } from './scene/autodetail';
import { gableRoofs, makeHalf, PrepWorker, rooftops } from './scene/prep';
import type { ParkMap } from './scene/look/canopy';
import { boxCorners } from './scene/view_boxes';
import { prepareTraffic, trafficGround, type TrafficData, type TrafficView } from './scene/traffic';
import { AmbientLight, Deck, DirectionalLight, LightingEffect, log, MapView, WebMercatorViewport, type Layer, type LayerExtension } from '@deck.gl/core';
import { Hud, type Credits } from './hud/hud';
import { drawsWithoutCard, showLoadFailed, showNoGraphics, showSlowDrawing } from './hud/no_graphics';
import { choosePacked, downloads, lineMbps } from './line_speed';
import { loadJson, loadLayer, loadLayerFrom, workerDownloads, type LayerData, type LayerManifest, type TypedArray } from './load';
import { cardShown } from './title_card';
import { normalizeWholeNumbers } from './scene/norm_attributes';
import { deckFits, deckHeights, fringeJob, labelBox, makeLayers, materialArrays, tilesWarming, heldTiles, type SceneData, type ScreenLabel } from './scene/layers';
import { prepareStreetLabels, STREET_LABEL_ZOOM, streetLabelLayer, streetLabelsPending, type StreetLabels, type StreetLabelsFile } from './scene/street_labels';
import { behindBuilding, inSight, roofNear, sightBudget, sightWaiting } from './scene/label_sight';
import './scene/empty_sides';   // no side-wall draw for an empty polygon layer (today's buildings while they load)
import { splitFilter } from './scene/debug';
import { liveOrder, topsOnlyKinds } from './scene/live';
import { buildingCut, hookBuildingDraws } from './scene/building_cut';
import { farWalls } from './scene/far_walls';
import { ownEdges } from './scene/own_edges';
import { allowDirectTiles, combineTiles, depthFirst, directTiles, noteTiles } from './scene/direct/tile_group';
import { LAND, MARKINGS_ZOOM, SKY_LIGHT, SUN_DIRECTION, SUN_LIGHT } from './scene/palette';
import { dumpSlot, gbState, initGroundBake, timeBake, updateGroundBake } from './scene/ground_bake';
import { exportedSize, measureRoofs } from './scene/measured';
import { mergeGeometries, tiled, TILE_M, TILE_NEW_VERTICES, TILE_WARM_VERTICES } from './scene/tiles';
import { lodSets } from './scene/lod';
import { FILM } from './film';
import { withNear } from './scene/detail/near';
import { PageModels } from './scene/detail/page_models';
import { allowKeepAwake, keepAwake } from './scene/keep_awake';
import { prepareWinter, withWinter } from './scene/dilworth/scene';
import { askSquares, withSquares } from './scene/squares';
import { cafeDistance, GLASS_ASK_M, sinkCafe } from './scene/plaza_cafe/cafe_block';
import { facadeParts } from './scene/look/facade';
import { surfaceArrays } from './scene/prep';
import { stoodFor } from './scene/detail/sink';
import { partsFrame, PARTS_NEW_PER_FRAME, withFrontParts } from './scene/look/front_parts';
import { loadParked, PARKED_BAND_M, parkedFrame, PARKED_NEW_PER_FRAME, withParked, type ParkedData } from './scene/parked';
import { loadIndego, withIndego, type IndegoData } from './scene/indego';
import { loadFurniture, withFurniture, type FurnitureData } from './scene/park_furniture';
import { withPosts } from './scene/bike_posts';
import { withHeadstones } from './scene/headstones';
import { loadTrees, TREE_BAND_M, treesFrame, TREE_NEW_PER_FRAME, withTrees } from './scene/trees';
import { MapKeys } from './hud/keys';
import { bearingDelta, ease, Wayfinding, type LocatorData } from './hud/wayfinding';
import { AddressBox, cameraDistance, chooseView, prepareAddresses, snapToBuilding, type AddressIndexFile } from './hud/address';
import { BuildingCard } from './hud/building_card';
import { drawnPlace } from './scene/drawn_place';
import { MOVING_TRAFFIC, TRAFFIC_CLOCK_S } from './edition';
import { FIRST_YEAR, yearAt, type Piece } from './time';
import { BESIDE_M, groundAhead, looksUp, LookUpController, tilt, tiltLimit } from './look_up';
import { CameraFloor, eyeDistance, farOf, groundRadius, HOME_VIEW, LINK_PITCH, MAX_PITCH, MAX_ZOOM, meanGround, skylineView, type ViewState } from './view';
import { inReach, parseFlags, parseView, stateUrl as stateUrlOf, UrlSync } from './url_state';
import { ReportBox } from './hud/report';
import { Tour, tourZoom } from './hud/tour';
import { addShareButton } from './hud/share';
import { addEarthLink, earthUrl, type EarthView } from './hud/earth';
import { MotionLite, MovingScale } from './scene/motion';
import { memoShaders } from './scene/shader_memo';
import { warmOff, warmShaders, warmsHere, type WarmStats } from './scene/warm_shaders';
import { LoadProgress } from './hud/load_progress';
import { FramePacer, framePerf, RefreshMeter, takeFramePerf, type PaceMode } from './scene/pacing';
import { diffKeys, keepSteady } from './scene/steady';
import { heldFrame, holdFilters } from './scene/held_filter';
import { sameLayers, startFrame } from './scene/same_layers';
import { KeepStill } from './scene/keep_still';
import { askFile, RULES, sceneUrl, type AskOptions } from './scene_files';
import { ResolutionGovernor } from './scene/governor';
import { phoneLimits, smallDevice } from './scene/phone_limits';
import { cullFlatLayers, flatCull } from './scene/flat_cull';
import { cutTheRest, restCut } from './scene/rest_cut';
import { allowModelFar, modelFar } from './scene/model_far';
import { cacheUniformBlocks } from './scene/gl_cache';
import { answerVaryings } from './scene/gl_varyings';
import { shareUniforms } from './scene/uniform_share';
import { parkingMeshState } from './scene/parking_mesh';
import { setSky } from './scene/look/sky';

const BASE = new URLSearchParams(location.search).get('scene') === 'sample' ? './scene-sample' : './scene';
const params = new URLSearchParams(location.search);
const RENDER_MODE = params.get('render') === '1';
/** `?look=0`: the flat look, for pricing the look in frame_cost.mjs (DESIGN.md 14). */
const LOOK = params.get('look') !== '0';
/** `?illustrative=0`: illustrative detail off (DESIGN.md 2 rule 8) in a scripted render too, for stills that show what
 *  the scene is without it. */
const ILLUSTRATIVE = params.get('illustrative') !== '0';
let film: typeof import('./scene/detail/film') | undefined;
/** A film's moving cars, people on the sidewalks, and paving (scene/film_streets.ts); `?filmstreets=0` leaves them out. */
const FILM_STREETS = new URLSearchParams(location.search).get('filmstreets') !== '0';
/** Dilworth Park's glass entrances and cafe, on the page without the film (asked for by `askGlass`, near them). */
let glass: typeof import('./scene/dilworth/page_glass') | undefined, glassAsked = -Infinity;
/** The landmarks' near models on the page, asked for near each (scene/detail/page_models.ts). */
const pageModels = new PageModels();
/** `?landmarks=0` keeps the page to City Hall's model and the plain blocks, to time the page with and without the rest. */
const PAGE_MODELS = params.get('landmarks') !== '0';
const askGlass = async (): Promise<void> => {
  if (performance.now() - glassAsked < 10_000) return;   // on its way, or it failed a moment ago
  glassAsked = performance.now();
  try { glass = await import('./scene/dilworth/page_glass'); pageModels.add(glass.PAGE_GLASS); } catch (e) { console.error(`Dilworth Park's glass not drawn yet: ${e}`); }
};
/** `?hud=0`: no HUD (the year and the credits), for stills that compare the scene alone.
 *  A review aid; the page always shows it. */
const HUD_OFF = params.get('hud') === '0';
/** The page draws the buildings by tile, only those in view (scene/tiles.ts; reports/jitter.md). A render draws the whole
 *  bundle in its own order, so its frames do not change; `?tiles=0` turns the tiles off on the page too. */
/** The scene on the measured ground (docs/terrain.md; DESIGN.md 7.1, 10.2): on by default, `?terrain=0` for the flat
 *  scene. A bundle with no terrain file (the Center City sample, an older export) is drawn flat. */
const TERRAIN = params.get('terrain') !== '0';
const TG_HIDE = (params.get('tghide') ?? '').split(',').filter(Boolean);
if (params.get('tgx')) terrainState.exag = Number(params.get('tgx'));
// debug (render/frame_split.mjs ringtaps): each ring vertex reads its heights once, without the coarse rings' four-tap average
if (!RENDER_MODE && params.get('ringtaps') === '1') terrainState.oneTap = true;
// debug (reports/ground_cost.md): the finest ring's cell in CSS pixels at the view's centre (scene/terrain.ts RING_PX)
if (!RENDER_MODE && params.get('ringpx')) terrainState.ringPx = Number(params.get('ringpx'));
// debug (reports/ground_cost.md): the rings neither test nor write depth (wrong pictures), to tell what depth costs
if (!RENDER_MODE && params.get('ringdepth') === '0') terrainState.ringDepth = false;
if (!RENDER_MODE && params.get('fpcull') === '0') terrainState.fpCull = false;
/** The page's ground rings, each worked out once when it moves or the year turns (scene/terrain.ts bakeRing); `?ringbake=0`
 *  works them out in every vertex every frame, as a scripted render does. */
const RING_BAKE = !RENDER_MODE && params.get('ringbake') !== '0';
/** The ground bake (scene/ground_bake.ts; docs/ground_bake.md): `?groundbake=1` draws the page's ground and its flat
 *  overlays from a baked clipmap. `?gbn=` texels a level side, `?gbpx=` texels a pixel's footprint may hold, `?gbbias=`
 *  the levels' centre toward the camera (0 to 1), `?gbmip=0` no mipmaps, `?gbbudget=` levels moved a frame,
 *  `?gbstrips=0` a moved level baked whole, `?gbcull=0` no culling, `?gbaniso=` the anisotropic filter (1 off). Never in
 *  a render. */
const GROUND_BAKE = !RENDER_MODE && params.get('groundbake') === '1';
if (GROUND_BAKE) {
  gbState.on = true; terrainState.gbOpen = true;
  if (params.has('gbn')) gbState.N = Number(params.get('gbn'));
  if (params.has('gbpx')) gbState.texPerPx = Number(params.get('gbpx'));
  if (params.has('gbbias')) gbState.bias = Number(params.get('gbbias'));
  if (params.has('gblod')) gbState.lodScale = Number(params.get('gblod'));
  if (params.get('gbmip') === '0') gbState.mip = false;
  if (params.has('gbbudget')) gbState.budget = Number(params.get('gbbudget'));
  if (params.get('gbstrips') === '0') gbState.strips = false;
  if (params.get('gbcull') === '0') gbState.cull = false;
  if (params.has('gbaniso')) gbState.aniso = Number(params.get('gbaniso'));
  if (params.has('gblevel')) gbState.debugLevel = Number(params.get('gblevel'));
  if (params.has('gbtint')) gbState.debugTint = Number(params.get('gbtint')) || 1;
}
/** The page bakes at most RING_BAKES_PER_FRAME rings a frame (scene/terrain.ts bakeRing); a ring waiting its turn draws
 *  with the per-frame code. `?ringbakes=<n>` another limit, `?ringbakes=0` none. */
const RING_BAKES = params.has('ringbakes') ? (Number(params.get('ringbakes')) || Infinity) : RING_BAKES_PER_FRAME;
/** The page's draped layers (roads, rail, parks, water, ...) take each vertex's ground from values worked out once
 *  (scene/terrain.ts drapeGround), not from eight reads of the heights every frame; `?drapebake=0` reads them as a
 *  render does. */
const DRAPE_BAKE = !RENDER_MODE && params.get('drapebake') !== '0';
/** The far band's small buildings painted into the ground (scene/far_paint.ts; `?farpaint=0` draws their faces). Page
 *  only: a render has no far band. */
const FAR_PAINT = !RENDER_MODE && LOOK && params.get('farpaint') !== '0';
/** debug (render/frame_split.mjs drapenofetch): the draped layers read no ground, to bound what their reads cost */
if (!RENDER_MODE && params.get('drapefetch') === '0') terrainState.drapeNoFetch = true;
/** Steady layers (scene/steady.ts): a layer whose props deck.gl would find unchanged is handed back as the frame before's
 *  object, so deck.gl passes over it. Off by default (it measured no gain, docs/lod_plan.md 13); `?steady=1` turns it on. */
const STEADY = !RENDER_MODE && params.get('steady') === '1';
/** The year filter's ranges read at draw time on every page layer (scene/held_filter.ts); `?holdfilters=0` turns it off. */
const HOLD_FILTERS = !RENDER_MODE && params.get('holdfilters') !== '0';
/** A layer given the props of the frame before is that frame's object, not made and copied again (scene/same_layers.ts);
 *  `?samelayers=0` turns it off. */
const SAME_LAYERS = !RENDER_MODE && params.get('samelayers') !== '0';
/** The still scene kept while only the traffic moves (scene/keep_still.ts); `?keepstill=0` turns it off, `=1` turns it on
 *  on a phone or tablet too, where its memory has not been weighed against its gain. */
const KEEP_STILL = !RENDER_MODE && !GROUND_BAKE && params.get('keepstill') !== '0'
  && (params.get('keepstill') === '1' || !matchMedia('(pointer: coarse)').matches);
/** debug: tally the props that change from frame to frame (window.__propDiff), to see what makes deck.gl update a layer. */
const PROP_DIFF = !RENDER_MODE && params.get('propdiff') === '1';
/** Even frame pacing (scene/pacing.ts): the page draws at a steady 30 frames a second when it cannot hold 60.
 *  `?pace=0` never caps, `?pace=30` always does. Page only. */
const PACE: PaceMode = params.get('pace') === '0' ? 'off' : params.get('pace') === '30' ? '30' : 'auto';
/** The pacer's hold and the refresh meter go by each refresh's own time (`?frameclock=1`; off, by when the page's script began). Page only. */
const frameClock = { on: params.get('frameclock') === '1' };
const TILES = !RENDER_MODE && params.get('tiles') !== '0';
/** `?tile=<metres>`: another tile size, for measuring (scene/tiles.ts TILE_M). */
const TILE_SIZE = Number(params.get('tile')) || undefined;
/** Level of detail for distant buildings, on the page (scene/lod.ts; DESIGN.md 14). `?lod=0`: none, and the view test
 *  as it was before it; `?lod=view`: the tighter view test alone. For
 *  comparing builds within one sitting (reports/frame_split.md). A render has none of it. */
const LOD = TILES ? params.get('lod') ?? 'on' : '0';
const LOD_FAR = LOD === 'on';
/** The far band is drawn in one face of a mean tone (scene/lod.ts); `?lodtone=face` draws its second face instead, for
 *  comparing; `?lodtone=<depth m>,<wall light>` is the mean tone with those two values (FAR_WALL_DEPTH_M, FAR_WALL_LIGHT). */
const LOD_TONE = (params.get('lodtone') ?? '').split(',').filter(Boolean);
/** `?lodmoving=1` keeps the far band where it is while the camera moves, for stills of it (render/lod_stills.mjs);
 *  `?lodmoving=0` keeps it where it is with the camera still, so the far limit does not come closer under a drag
 *  (scene/lod.ts FAR_FROM_M, FAR_MOVING_M), for comparing the two on the page. */
const LOD_MOVING = params.get('lodmoving');
/** With the level of detail on, after load the page makes only the far band's and the tall buildings' units in the
 *  background, and a tile's full-detail layers when the tile is first shown (docs/lod_plan.md 5.6). `?warm=all` makes
 *  every tile's full-detail layers in the background too, as without the level of detail, for comparing the two. */
const WARM_UNITS_ONLY = params.get('warm') !== 'all';
// the bundle's level-of-detail sets are made with its tiles, while the page loads, not on the first frame that needs them
/** `spend`: `b` is not read again (tiles.ts tiled). */
const tiledIf = (b: LayerData, spend = false): LayerData => { if (!TILES) return b; const t = tiled(b, TILE_SIZE, spend); if (LOD_FAR) lodSets(t); return t; };
const DEVICE = { coarse: matchMedia('(pointer: coarse)').matches, side: Math.min(screen.width, screen.height),
  memoryGB: (navigator as { deviceMemory?: number }).deviceMemory };
/** Today's city only: the buildings' tiles, sets, and roofs, and the parks' soft edge, are made in a worker (scene/prep.ts),
 *  but not on a phone or a device low on memory, where the worker's own memory costs more than it gains
 *  (reports/load_prep.md), nor on any touch device or in WebKit, where it has not been tried. `?prep=0` turns it off,
 *  `?prep=1` on, on any device, and `?prep=one` leaves out its second worker. Off with `?bcut=0`, whose order of buildings the worker does not know. */
const PREP = TILES && !RENDER_MODE && params.get('prep') !== '0' && params.get('bcut') !== '0'
  && (params.has('prep') || !(smallDevice(DEVICE) || DEVICE.coarse || /^Apple/.test(navigator.vendor ?? '')));
/** With the preparation worker, today's buildings are asked for with the terrain and not after it (`?ask=after`), so that the worker has them
 *  sooner (reports/load_2.md). */
const ASK_TOGETHER = PREP && params.get('ask') !== 'after';
/** Shader programs at once under the title card, after the first frame. All at once took every thread that compiles, and when the browser needed
 *  a program of its own to draw the page's text, it waited for them, and the page for it: 2.8 s in one trace. With 8, reading the files and
 *  preparing the buildings went short of the processor: the city was whole 1 to 3 s sooner with 5, and later again with 3 (reports/load_2.md). # heuristic */
const WARM_CARD_CAP = 5;
/** The page fades the drop shadows and contact shading while its camera moves (scene/motion.ts); `?motionlite=0` draws
 *  them in every frame, for comparison. A render never fades them. */
const MOTION_LITE = !RENDER_MODE && params.get('motionlite') !== '0';
/** While the camera moves the page draws fewer pixels (`?movepx=0` keeps full sharpness); scene/motion.ts
 *  MOVING_PIXEL_SCALE. Page only. One ground ring fewer while moving was tried and gave nothing (reports/flyin_moving.md). */
/** The page's own last step to lighter detail keeps the buildings' colors and roofs (scene/autodetail.ts); `?light=0`: it turns
 *  illustrative detail off as the HUD's switch does. `light`: that step is taken. */
const LIGHT_STEP = params.get('light') !== '0';
let light = false;
const MOVE_PX = MOTION_LITE && params.get('movepx') !== '0';
/** `?movescale=auto`: fewer still while the frames run over (scene/motion.ts MovingScale); `?movescale=0.7`: that share. Off by default. */
/** The screen's refresh interval as measured (scene/pacing.ts): what the moving scale judges a frame's length against. */
const refreshMeter = new RefreshMeter();
const movingScale = new MovingScale(MOVE_PX && params.has('movescale'), Number(params.get('movescale')) || 0);
/** The page draws the drop shadows' walls only (layers.ts SceneOptions.shadowSidesOnly); `?shadowtop=1` draws their
 *  roofs too, for comparing stills. A render draws both, as before. */
const SHADOW_SIDES_ONLY = !RENDER_MODE && params.get('shadowtop') !== '1';
/** debug, page only: `?passoff=shadows,ao` leaves those passes out of every frame, as motion-lite does while the camera
 *  moves, to measure what each costs (render/jitter_probe.mjs) */
const PASS_OFF = RENDER_MODE ? [] : (params.get('passoff') ?? '').split(',').filter(Boolean);
/** Lighter detail when the page draws slowly (scene/autodetail.ts); never in a render. `?detail=full|auto|0..3`. */
forgetChoiceIf(params.get('detail'));
let detailChanged = (_level: number) => {};
/** The pixels the map draws to a CSS pixel: the device's, or less on a phone (scene/phone_limits.ts). */
const LIMITS = phoneLimits(RENDER_MODE ? '0' : params.get('phonelimits'), DEVICE);
farPaint.texels = LIMITS.farPaintTexels;
const mapRatio = (): number => Math.min(window.devicePixelRatio || 1, LIMITS.pixelRatio);
/** The resolution governor (scene/governor.ts): fewer pixels while frames are over budget. Never in a render, and off in
 *  a scripted browser unless `?governor=1`; `?governor=0` turns it off. */
const governor = new ResolutionGovernor(!RENDER_MODE && params.get('governor') !== '0' && (!navigator.webdriver || params.get('governor') === '1'),
  mapRatio(), () => { /* applied at the next tick */ });
/** `?pxratio=0.5`: a fixed share of the device's pixels, the view unchanged (the page only; for measuring what a frame
 *  costs per pixel, reports/frame_work_2.md). The quarter-size page of `halfsize` also shows less of the city. */
const fixedPx = { ratio: RENDER_MODE ? 0 : Number(params.get('pxratio') ?? 0) };   // changed on the page by render/frame_account.mjs
/** luma.gl's per-draw uniform-block lookups answered from a cache (scene/gl_cache.ts); the page only, `?glcache=0` off. */
if (!RENDER_MODE && params.get('glcache') !== '0' && typeof WebGL2RenderingContext !== 'undefined') cacheUniformBlocks();
/** luma.gl's reads of each program's transform feedback varyings answered on the page (scene/gl_varyings.ts); the page
 *  only, `?varyings=ask` off. */
if (!RENDER_MODE && params.get('varyings') !== 'ask' && typeof WebGL2RenderingContext !== 'undefined') answerVaryings();
if (params.get('ushare') !== '0') shareUniforms();   // each uniform block worked out once for all models, in renders too (scene/uniform_share.ts)
/** The flat ground layers drawn only where they meet the view (scene/flat_cull.ts); the page only.
 *  `?flatcull=0` turns it off; `?flatcull=areas` cuts the areas and not the lines, for timing. Off on a touch device
 *  unless asked (`?flatcull=1`), until it has been seen on a real phone. */
const FLATCULL = params.get('flatcull') ?? (matchMedia('(pointer: coarse)').matches ? '0' : '1');
if (!RENDER_MODE && FLATCULL !== '0' && typeof WebGL2RenderingContext !== 'undefined') cullFlatLayers(FLATCULL !== 'areas');
// the buildings' tiles cut to the view, and the walls facing away left out (scene/building_cut.ts); `?bcut=cut` cuts only, `?bcut=0` draws them whole and in order of year, `?bcut=order` whole in
// order of place. Not on a touch device unless asked (`?bcut=1`), until it has
// been seen on a real phone
const BCUT = params.get('bcut');
buildingCut.on = !RENDER_MODE && (BCUT ? BCUT !== '0' && BCUT !== 'order' : !matchMedia('(pointer: coarse)').matches);
buildingCut.cull = BCUT !== 'cut';
/** The two savers of the wide views (reports/wide_views.md): on on a computer; not on a touch device or in WebKit, where they have not been tried. `?directbuildings=` and `?farwalls=` with 1 or 0 turn each on or off anywhere. */
const WIDE_ON = !DEVICE.coarse && !/^Apple/.test(navigator.vendor ?? '') ? '1' : '0';
/** The browser kept from going idle while a visitor's pointer is about (scene/keep_awake.ts). Page only; on where `WIDE_ON` is, `?keepawake=` with 1 or 0 anywhere. */
if (!RENDER_MODE && (params.get('keepawake') ?? WIDE_ON) === '1') { keepAwake.everyMs = Number(params.get('keepawakems') ?? 500) || 0; keepAwake.forMs = Number(params.get('keepawakefor') ?? 0) || keepAwake.forMs; keepAwake.onBattery = params.get('keepawakebattery') !== '0'; allowKeepAwake(); }
/** `?directbuildings=1`: each kind of building tile layer drawn by one deck.gl layer (scene/direct/tile_group.ts). */
if (!RENDER_MODE && (params.get('directbuildings') ?? WIDE_ON) === '1') allowDirectTiles();
/** `?depthfirst=1`, on where `WIDE_ON` is: of those layers the tall walls near by drawn for their depth first, so that hidden walls are not shaded (tile_group.ts depthFirst); `?depthfirstm=`: near by to another size, in metres a pixel. */
if (!RENDER_MODE && (params.get('depthfirst') ?? WIDE_ON) === '1') { depthFirst.on = true; depthFirst.withinM = Number(params.get('depthfirstm') ?? depthFirst.withinM); }
/** `?ownedges=2`: edges smoothed in the page's own framebuffer, with so many samples a pixel while the camera moves (0: none) and four when it is still
 *  (scene/own_edges.ts, taken up through keep_still.ts, so not with that off). With `&ownsize=1` the canvas keeps its size and the moving frames are drawn
 *  smaller into that framebuffer, so the browser does not make the canvas anew at the start and end of every movement. Both on where `WIDE_ON` is; `?ownedges=off`: neither. */
const OWN_EDGES = params.get('ownedges') ?? (WIDE_ON === '1' ? '2' : 'off');
if (KEEP_STILL && OWN_EDGES !== 'off') { ownEdges.on = true; ownEdges.moving = Number(OWN_EDGES) || 0; ownEdges.sized = (params.get('ownsize') ?? WIDE_ON) === '1'; }
/** The raised lines' structures and the ground's rings cut to the view too (scene/rest_cut.ts): the same picture to the pixel (reports/frame_rate_2.md). `?restcut=0`: off. */
if (!RENDER_MODE && buildingCut.on && params.get('restcut') !== '0') cutTheRest();
/** `?modelfar=1`: the landmarks' near models drawn from a coarser copy far off (scene/model_far.ts); `&modelfarpx=`: the cell in pixels. Off by default. */
if (!RENDER_MODE && params.get('modelfar') === '1') { allowModelFar(); modelFar.px = Number(params.get('modelfarpx')) || modelFar.px; }
/** `?farwalls=1`: the low buildings' walls past `farWalls.fromM` metres a pixel drawn from a small copy of their own (scene/far_walls.ts); `&farroofs=1`: their roofs too, on where `WIDE_ON` is; `?farwallsm=`: from another size; `?farwallsline=`, `?farwallsleast=`: trials of fewer walls in the copy (far_walls.ts). */
if (!RENDER_MODE && buildingCut.on && (params.get('farwalls') ?? WIDE_ON) === '1') { farWalls.allowed = farWalls.on = true; farWalls.stoodFor = stoodFor; farWalls.roofs = (params.get('farroofs') ?? WIDE_ON) === '1'; farWalls.fromM = Number(params.get('farwallsm') ?? farWalls.fromM); farWalls.line = Number(params.get('farwallsline')) || 0; farWalls.least = Number(params.get('farwallsleast')) || 0; }
if (BCUT === '0') liveOrder.placedTo = -Infinity;
if (!RENDER_MODE && typeof WebGL2RenderingContext !== 'undefined') hookBuildingDraws();
/** `?pkmesh=0`: the parking lots drawn as one polygon per triangle, as before their shared-vertex mesh (scene/parking_mesh.ts;
 *  the page only, for timing). */
if (!RENDER_MODE && params.get('pkmesh') === '0') parkingMeshState.on = false;
/** The page's main-thread work since the last drawn frame (ms), for the governor. */
let workSinceDraw = 0;
const detail = new AutoDetail(!RENDER_MODE, params.get('detail'), keptChoice(), l => detailChanged(l), navigator.webdriver);
// the measured 3D trees near the camera (scene/trees.ts): ?trees=0 leaves them out; ?treeband= and ?treebudget= (m,
// trees) are for timing
const TREES = params.get('trees') !== '0';
const TREE_BAND = params.has('treeband') ? Number(params.get('treeband')) : undefined;
const TREE_BUDGET_Q = params.has('treebudget') ? Number(params.get('treebudget')) : undefined;
const TREE_NEAR_Q = params.has('treenear') ? Number(params.get('treenear')) : undefined;
/** `?bare=lon,lat,r0,r1` (a render only): trees without leaves round a point, for the video's ending (scene/bare_tree.ts). */
const BARE_Q = RENDER_MODE && params.has('bare') ? params.get('bare')!.split(',').map(Number) : null;
// parked cars near the camera (scene/parked.ts; illustrative): ?parked=0 leaves them out; ?parkedband= and
// ?parkedbudget= (m, cars) are for timing
const PARKED = params.get('parked') !== '0';
/** The page's address carries its view (url_state.ts), so a link opens what was shown; a render
 *  neither reads nor writes them. */
const URL_VIEW = RENDER_MODE ? null : inReach(parseView(params.get('view')));
/** The bar's switches a link names (`labels=0`, `illus=0`). */
const URL_FLAGS = parseFlags(params);
/** debug, page only: `?streetnames=0` leaves the street names out (scene/street_labels.ts), to time them (jitter probe). */
const STREET_NAMES = !RENDER_MODE && params.get('streetnames') !== '0';
const PARKED_BAND = params.has('parkedband') ? Number(params.get('parkedband')) : undefined;
const PARKED_BUDGET_Q = params.has('parkedbudget') ? Number(params.get('parkedbudget')) : undefined;
/** debug, page only (scene/debug.ts; docs/lod_plan.md step 0): `?hide=` and `?only=` leave layers out of every frame,
 *  `?tops=buildings` draws a tile kind without its walls, and `?plain=buildings` draws the buildings without the look's
 *  shader, to measure what each part of a frame costs (render/frame_split.mjs) */
const splitList = (k: string) => (RENDER_MODE ? [] : (params.get(k) ?? '').split(',').filter(Boolean));
const SPLIT_KEEP = splitFilter(splitList('hide'), splitList('only'));
for (const kind of splitList('tops')) topsOnlyKinds.add(kind);
const PLAIN_BUILDINGS = !RENDER_MODE && params.get('plain') === 'buildings';
if (RENDER_MODE) document.body.classList.add('render');
normalizeWholeNumbers();   // before the first layer is made
/** The page starts building every shader program it will need at once, in the background, while the scene downloads
 *  (scene/warm_shaders.ts); `?warmshaders=0` leaves each to luma.gl at first use, as a render always does, and
 *  `?warmcap=<n>` (the first paint's programs n at a time, 0: all) and `?warmrest=done` (the rest once those are done,
 *  not at the first frame) are for measuring. Off in WebKit unless `?warmshaders=1` (warmsHere). It runs in a worker; `?warmworker=0` runs it on the page, as it did. */
const CARD_SHOWN = !!document.getElementById('title-card') && cardShown(params, navigator.webdriver);
const WARM_SHADERS = !RENDER_MODE && warmsHere(navigator.vendor ?? '', params.get('warmshaders'));
const shaderWarm: WarmStats = WARM_SHADERS
  ? warmShaders({ cap: params.has('warmcap') ? Number(params.get('warmcap')) : undefined, rest: params.get('warmrest') === 'done' ? 'done' : 'frame',
    // under the title card a long frame is not seen, so more at once than while a visitor looks
    restCap: params.has('warmrestcap') ? Number(params.get('warmrestcap')) : CARD_SHOWN ? WARM_CARD_CAP : undefined, worker: params.get('warmworker') !== '0' })
  : warmOff();
/** The frame that adds every layer after the first paint waits until the warm-up has finished the load's programs, so
 *  its links are cache hits and the page keeps drawing meanwhile (reports/load_stalls.md); at most WARM_WAIT_MS, after
 *  which it links what is left itself, as it always did. `?warmgate=0` does not wait, for comparing. */
const WARM_GATE = WARM_SHADERS && params.get('warmgate') !== '0';
/** # heuristic: on the reference laptop the load's programs are done some 4 to 6 s after the first frame; a machine
 *  that takes far longer is better off linking the rest itself than showing a half-built scene. */
const WARM_WAIT_MS = 20000;
/** The load's steps on the browser's own timeline (`load:<step>`), which render/first_visit.mjs prints: the buildings and
 *  the ground in, the load's shaders ready, every other layer made, today's buildings in the scene, all handed over. */
const loadMark = (step: string) => { if (!RENDER_MODE) performance.mark(`load:${step}`); };
const FLUSH = !RENDER_MODE && params.get('flush') !== '0';
/** While the page loads, the layers new in a frame are handed to deck.gl a few at a time, at most about RAMP_BYTES of
 *  their arrays a frame (at least one layer), and the rest in the frames after. deck.gl uploads a new layer's buffers
 *  in the frame it first sees it, and luma.gl then reads each new program's status at once, which waits until the GPU
 *  process has taken every upload queued before it: one frame with every layer of the scene queued 0.5 to 1 GB and then
 *  waited 7 to 12 s on that (reports/load_stalls.md). Once the scene is whole and nothing is held back, a frame hands
 *  over all its layers again. `?ramp=0` hands them all over at once, as before. Never in a render.
 *  # heuristic: 48 MB of arrays (some 100 MB uploaded, after tesselation) took about 100 to 200 ms here. */
const RAMP = !RENDER_MODE && params.get('ramp') !== '0';
const RAMP_BYTES = Number(params.get('rampmb') ?? 48) * 2 ** 20;
/** ... and at most RAMP_LAYERS new layers a frame: many layers keep their arrays where layerBytes cannot see them.
 *  # heuristic, `?ramplayers=<n>` to try others. The page with today's city opens close to the towers, where a frame has
 *  many more layers and each frame costs more: 20 a frame had it whole about 3 s sooner than 3 (25.6 s against 28.5 s,
 *  means of 4 and 5 loads, 23 December 2026, no throttle, cold shaders), with no longer stall. */
const RAMP_LAYERS = Number(params.get('ramplayers') ?? (20));
/** While the title card covers the map, a long frame is behind it and the wait is what a visitor feels: the ramp then hands over
 *  this much a frame instead. `?ramplayers` and `?rampmb` hold in both cases. # heuristic: about a second sooner on the
 *  reference laptop than the values above (reports/load_stalls.md, "Shaders compiled at the first draw"). */
const RAMP_BYTES_COVERED = params.has('rampmb') ? RAMP_BYTES : 300 * 2 ** 20;
const RAMP_LAYERS_COVERED = params.has('ramplayers') ? RAMP_LAYERS : 80;
/** Whether the title card is still over the map (title_card.ts removes it, or marks it gone as it fades). */
const covered = () => { const c = document.getElementById('title-card'); return !!c && !c.classList.contains('tc-gone'); };
/** The opening view's near building tiles are all made under the title card, not two a frame (tiles.ts TILE_NEW_MAX): held to
 *  two, the scene counted as whole with some 20 still to come, and the frames that made them were the visitor's first
 *  (reports/load_stalls.md). `?openingtiles=0` holds them as before. */
const OPENING_TILES = params.get('openingtiles') !== '0';
/** A layer's arrays in bytes, for the ramp: the typed arrays of its binary data (deck.gl's `{ length, attributes }`),
 *  or 1 MB for any other data. */
function layerBytes(l: Layer): number {
  const d = (l.props as { data?: unknown }).data as { attributes?: Record<string, { value?: ArrayBufferView; buffer?: { byteLength: number } } | ArrayBufferView>; startIndices?: ArrayBufferView } | undefined;
  if (!d || typeof d !== 'object' || !d.attributes) return 2 ** 20;
  let n = d.startIndices?.byteLength ?? 0;
  for (const a of Object.values(d.attributes)) n += ArrayBuffer.isView(a) ? a.byteLength : (a?.value ?? a?.buffer)?.byteLength ?? 0;
  return n;
}

/** The texture formats the page asks luma.gl about while it loads: the pictures' (their mipmaps) and the picking buffer's
 *  and the ground bake's (scene/terrain.ts). One left out is only asked about later, as before. */
const LOAD_FORMATS = ['rgba8unorm', 'rgba32float'] as const;

/** Files the map can do without: fewer asks (download.ts), and where one never comes the map opens without what it draws. The rest, without
 *  which there is no map of the city to open, are the manifest, the buildings, the land, the water, and the streets. */
const MAYBE: AskOptions = { tries: RULES.optionalTries };
/** What the map opened without, by layer (`__timelapse.missing`). */
const missing: string[] = [];
/** `p`, or nothing where it fails: an error in the console, and the scene goes on. A render fails, rather than draw a picture with a part left out. */
const orWithout = <T>(what: string, p: Promise<T>): Promise<T | undefined> => (RENDER_MODE ? p
  : p.catch((e: unknown) => { missing.push(what); console.error(`${what} not drawn: ${e}`); return undefined; }));
/** A layer with nothing in it, in the place of one that did not come. */
const noRows = (): LayerData => ({ count: 0, meta: {}, arrays: { positions: new Float32Array(0), startIndices: new Uint32Array(1), start: new Float32Array(0), end: new Float32Array(0) } });

interface Manifest { origin: { lon: number; lat: number }; layers: string[] }

async function main() {
  const hud = new Hud(document.getElementById('hud')!, RENDER_MODE);
  if (HUD_OFF) document.getElementById('hud')!.style.display = 'none';
  if (TERRAIN && terrainState.exag !== 1) hud.setExaggeration(`ground heights ×${terrainState.exag}`);
  // the first request goes out before anything that can hold the page (reports/load_start.md)
  const pManifest = loadJson<Manifest>(BASE, 'manifest');
  pManifest.catch(() => {});   // a failure is reported where it is awaited, below
  hud.setStatus('loading scene');
  // the load's progress bar under the status line (hud/load_progress.ts), until the scene is whole
  const progress = RENDER_MODE ? null : new LoadProgress(document.getElementById('hud')!)
    .part('files', 4).part('buildings', 3).part('ground', 1.5).part('shaders', 2).part('frames', 1.5);
  const countFiles = <T extends readonly unknown[] | []>(ps: T): T => (progress ? progress.count('files', ps) : ps);
  const shaderPoll = progress ? setInterval(() => progress.set('shaders',
    shaderWarm.state === 'running' ? (shaderWarm.load ? shaderWarm.prefix / shaderWarm.load : 0) : 1), 250) : 0;

  // deck.gl and its WebGL 2 context, made while the first files download. No WebGL 2: the page says so and stops
  // (`noGraphics`, checked after each wait below), rather than an empty map under working controls. The context is not
  // tried out on a canvas of its own first: that held the page for up to half a second before the first request.
  const lighting = new LightingEffect({
    ambient: new AmbientLight(SKY_LIGHT),
    // one sun for every year, shared with the relief and the drop shadows (DESIGN.md 10.4)
    sun: new DirectionalLight({ ...SUN_LIGHT, direction: SUN_DIRECTION }),
  });
  // the page opens on the linked view, else on the home view (today's city only: on the skyline)
  tilt.base = Math.max(MAX_PITCH, Math.min(LINK_PITCH, URL_VIEW?.pitch ?? 0));
  const openView = { ...(URL_VIEW ?? (!RENDER_MODE ? skylineView(innerWidth) : HOME_VIEW)), maxPitch: Math.max(MAX_PITCH, URL_VIEW?.pitch ?? 0), maxZoom: MAX_ZOOM } as ViewState;
  let deviceUp = false, failed = false;
  const noGraphics = () => failed;
  if (params.get('shadermemo') !== '0') memoShaders();   // each program's text put together once (scene/shader_memo.ts)
  const deck = new Deck({
    parent: document.getElementById('map') as HTMLDivElement,
    views: new MapView({ repeat: false, farZMultiplier: 3 }),
    initialViewState: openView,
    controller: false,     // the page's controller comes on once today's buildings are in (below)
    // Two fingers: which gesture it is waits until they have clearly spread or twisted (a pinch) or have both moved the
    // same way (a tilt). Without this the least unevenness counts as a pinch, and a tilt never starts.  # heuristic
    eventRecognizerOptions: {
      pinch: { coherent: [{ scale: 0.06 }, { rotation: 6 }] },          // share of the distance between them; degrees
      multipan: { threshold: 8, coherent: [{ distancePerPointer: 6 }] },   // px, of their middle and of each
    },
    // a stencil buffer for the drop shadows (DESIGN.md 10.4); WebGL contexts have none unless asked. The page is parsed
    // by now (this is a module script), so the context need not wait for the window's load event
    // (`?aa=0`: no smoothed edges, to measure what they cost)
    deviceProps: { webgl: { stencil: true, ...(!RENDER_MODE && (params.get('aa') === '0' || ownEdges.on) ? { antialias: false } : {}) }, waitForPageLoad: false },
    effects: [lighting],
    layers: [],
    // The renderer lays the page out at 1920 CSS px and sets the device scale factor to the output width / 1920
    // (app/render/scene.mjs), so drawing at device pixels gives the output resolution with the 1080p framing.
    useDevicePixels: mapRatio() < (window.devicePixelRatio || 1) ? mapRatio() : true,
    // the arrays deck.gl makes itself: a fifth over what is asked for, for lists that grow, where its own rule is twice
    // and as many as a hundred let go ones are kept for the next; it sizes their GPU buffers by them (reports/phone_memory.md)
    _typedArrayManagerProps: { overAlloc: 1.2, poolSize: 0 },
    onDeviceInitialized: device => {
      deviceUp = true;
      if (!RENDER_MODE && (params.get('slownotice') === '1' || drawsWithoutCard(device.info.renderer))) showSlowDrawing(document.getElementById('hud')!);
      // luma.gl tries each texture format out the first time it is asked for, ending in a read that waits behind every
      // upload queued by then, and keeps the answer: asked for here, before anything is uploaded, it costs next to nothing
      for (const f of LOAD_FORMATS) device.isTextureFormatRenderable(f);
    },
    onError: (e: Error) => {
      if (deviceUp || failed) { log.error(e.message, e.cause)(); return; }   // as deck.gl does by default
      failed = true;
      console.warn(`no WebGL 2: ${e.message}`);
      showNoGraphics(document.getElementById('hud')!, false);
      progress?.done();
      clearInterval(shaderPoll);
    },
  });
  // the drawing context lost later (memory, a graphics process crash): the map would freeze or go blank without a word
  // (deck.gl makes its canvas once its device is up, so the event is caught on the way down from the map's element)
  document.getElementById('map')!.addEventListener('webglcontextlost', () => showNoGraphics(document.getElementById('hud')!, true), true);

  const manifest = await pManifest;
  if (noGraphics()) return;
  // today's buildings with their measured roofs cut into them (scene/measured.ts); `?roofs=plain`: without, to compare
  const MEASURED = params.get('roofs') !== 'plain';
  const optLayer = (n: string) => manifest.layers.includes(n) ? orWithout(n, loadLayer(BASE, n, MAYBE)) : Promise.resolve(undefined);
  // Today's buildings are most of the bytes. A render waits for them. The page draws its first frames with an empty
  // buildings layer of the same shape while they download, which makes every layer's shader programs then (the longest
  // wait after the download: docs/deploy.md, First-visit load). The map shows meanwhile, under the loading line, with
  // the camera and the clock held until the buildings are in. On the page they are asked for
  // once the rest has arrived, so the rest is not slowed by sharing the connection with them; they download while the
  // first frame makes its shader programs.
  // The measured ground (docs/terrain.md) and its line profiles are asked for with everything else and decoded in a
  // worker. A render waits for them before its first frame; the page draws the scene flat first and lays it on the
  // ground when they arrive (useTerrain below).
  //
  // What the first view does not need is asked for later on the page (reports/first_visit.md; `?nearlate=0` asks for
  // all of it with everything else, as a render does, and so does the ground bake, which bakes what it has):
  // - the terrain (and its line profiles) once the first paint's files are in, as the first frame is drawn flat anyway;
  // - today's buildings and the parking lots with it, where a worker prepares the buildings (ASK_TOGETHER), since that takes longest of all that
  //   follows a download; without the worker (a phone), once the terrain is in, since the frame that adds every other layer waits for the terrain and makes its shader
  //   programs while they download;
  // - the road markings (an empty layer of the same shape until then, so its program is made with the rest), the measured
  //   trees, and the parked cars (with illustrative detail on), all drawn only near the camera: in the background once the
  //   scene is whole (loadNear), or sooner when the camera comes towards where they are drawn (nearWanted).
  const LATE = !RENDER_MODE && !GROUND_BAKE && params.get('nearlate') !== '0';
  let askToday: () => void = () => {};
  const firstIn = LATE ? new Promise<void>(r => { askToday = r; }) : Promise.resolve();
  // the terrain's JSON with everything else, so its worker starts in the same task as the first paint's files arrive,
  // not after the first frame (which holds the page for seconds)
  const pTerrainMeta = TERRAIN ? loadJson<TerrainMeta>(BASE, 'terrain') : null;
  pTerrainMeta?.catch(() => {});   // reported where it is awaited; the page may stop before then
  const prep = PREP && !FILM ? new PrepWorker(undefined, params.get('prep') === 'one' ? undefined : makeHalf) : null;
  // the terrain's bytes in (or failed): on the page (LATE) today's buildings and the parking lots are asked for then,
  // in that task, before the terrain's own work on the page (useTerrain) can hold it; else once the rest is in
  let terrainBytes: () => void = () => {}, askAfter: () => void = () => {};
  const terrainIn = new Promise<void>(r => { terrainBytes = LATE ? r : () => {}; askAfter = LATE ? () => {} : r; });
  // which form of the two largest files to ask for, by the line's speed over the first paint's files (line_speed.ts)
  let packed: boolean | null = null, line: { mbps: number | null; packed: boolean } | null = null;
  const packedForm = (): boolean => {
    if (packed === null) {
      const mbps = lineMbps([...downloads(performance.timeOrigin), ...workerDownloads]);
      packed = choosePacked('buildings.pack.bin', mbps, params.get('pack'));
      line = { mbps, packed };
    }
    return packed;
  };
  const pTerrain: Promise<{ t: TerrainData; prof: LayerData | null } | null> = TERRAIN ? firstIn.then(async () => {
    const pProf = loadLayer(BASE, 'terrain_profiles', MAYBE).catch(() => null);
    const m = await pTerrainMeta!;
    const device = RENDER_MODE ? null : (deck as unknown as { device?: Parameters<typeof gridUpload>[0] }).device;
    const step = LIMITS.terrainStep, nx = Math.floor(m.nx / step), ny = Math.floor(m.ny / step);
    const up = device ? gridUpload(device, nx, ny) : null;   // straight to the GPU, a strip at a time
    const small = m.packed && packedForm() ? m.packed : undefined;
    const { rg, cut, pack } = await loadTerrainGrid(sceneUrl(BASE, small ?? m.file), m.nx, m.ny, m.step_m, m.detail, terrainBytes, up?.take, step, !!small).finally(terrainBytes);
    const t: TerrainData = { x0: m.x0, y0: m.y0, nx, ny, cell_m: m.cell_m * step, rg, cut, pack };
    up?.for(t);
    void prep?.ground({ t, exag: terrainState.exag });
    return { t, prof: await pProf };
  }).catch(e => { terrainBytes(); void prep?.ground(null); console.warn('terrain: none in this scene bundle, drawn flat', e); return null; }) : Promise.resolve(null);
  if (!TERRAIN) void firstIn.then(terrainBytes);
  const pTodaySpec = RENDER_MODE ? null : loadJson<LayerManifest>(BASE, 'buildings');
  let todaySpec: LayerManifest | null = null;
  void pTodaySpec?.then(sp => { todaySpec = sp; }, () => {});   // a failure is reported where it is awaited
  // with the preparation worker, today's buildings are asked for with the terrain (ASK_TOGETHER). Without it (a phone), after: the page makes
  // everything itself, and holds one of the two at a time
  // asked for in the task the terrain arrives in (todaySpec is in hand by then: it is asked for before anything big)
  // the landmarks' models that only a film draws (scene/detail/film.ts), and the ordinary buildings inside them fitted to them
  if (FILM && LOOK && ILLUSTRATIVE) film = await import('./scene/detail/film');
  else if (LOOK && ILLUSTRATIVE) {
    deckFits.push((d, h) => sinkCafe(d, h, [manifest.origin.lon, manifest.origin.lat]));
    if (RENDER_MODE) await Promise.all([askGlass(), askSquares(), PAGE_MODELS ? pageModels.askAll() : null]);
  }
  const under = <T extends LayerData>(b: T): T => (film ? film.lowerBlocks(b, film.FILM_MODELS, [manifest.origin.lon, manifest.origin.lat]) : b);
  const pToday = (RENDER_MODE ? loadLayer(BASE, 'buildings')
    : (ASK_TOGETHER ? firstIn : terrainIn).then(() => (todaySpec ? loadLayerFrom(BASE, todaySpec, packedForm()) : pTodaySpec!.then(sp => loadLayerFrom(BASE, sp, packedForm()))))).then(b => (prep ? b : under(measureRoofs(b, MEASURED, true))));
  // ... and tiled, with what is drawn from them, as soon as they are in (null: on the page, once the ground is in too)
  const pTiled = prep && pToday.then(b => prep.buildings(b, { measured: MEASURED, size: TILE_SIZE ?? TILE_M, lod: LOD_FAR, look: LOOK, roofs: ILLUSTRATIVE && URL_FLAGS.illustrative },
    async () => loadLayerFrom(BASE, await pTodaySpec!, packedForm()), TERRAIN).then(t => measureRoofs(t, MEASURED, true)));
  // a failure is reported where it is awaited; the page may stop before then (another file it cannot do without)
  pToday.catch(() => {}); if (pTiled) pTiled.catch(() => {});
  // Every file is asked for at once, so the requests overlap instead of waiting on each other (docs/deploy.md,
  // First-visit load). Optional parts of newer scene bundles resolve to nothing where a bundle has none.
  // rail yards and their ballast (pipeline/yards.py); optional, as older bundles have none
  const pYards = Promise.all([optLayer('rail_yards'), optLayer('rail_yard_ground')]);
  // road markings (pipeline/markings.py); optional, as older bundles have none
  let askMarkings: () => void = () => {};
  const markingsAsked = LATE ? new Promise<void>(r => { askMarkings = r; }) : Promise.resolve();
  const pMarkingsSpec = LATE && manifest.layers.includes('markings') ? orWithout('markings', loadJson<LayerManifest>(BASE, 'markings', MAYBE)) : null;
  const pMarkings = pMarkingsSpec ? markingsAsked.then(() => pMarkingsSpec).then(sp => (sp ? loadLayerFrom(BASE, sp) : undefined))
    .catch((e: unknown) => { console.error(`road markings not drawn: ${e}`); return undefined; }) : optLayer('markings');
  // cemeteries and subway entrances (pipeline/osm_features.py); optional, as older bundles have none
  const pCemeteries = optLayer('cemeteries');
  const pEntrances = optLayer('entrances');
  // paths and structures in today's parks (pipeline/park_paths.py); optional, as older bundles and the sample have none
  const pParkFeatures = Promise.all([optLayer('park_paths'), optLayer('park_areas'), optLayer('park_marks')]);
  // the city's alleys and private drives (pipeline/ground_drives.py); optional
  const pGroundDrives = optLayer('ground_drives');
  // the airports' airfields (pipeline/airfields.py); optional, as older bundles and the sample have none
  const pAirfields = optLayer('airfields');
  // footbridges, stairs, and boardwalks (pipeline/footbridges.py); optional, as older bundles and the sample have none
  const pFootbridges = optLayer('footbridges');
  // today's surface parking lots (pipeline/parking_lots.py); optional, as older bundles and the sample have none
  // (the scene is whole only once this settles)
  const pParkingLots = LATE ? (ASK_TOGETHER ? firstIn : terrainIn).then(() => optLayer('parking_lots')) : optLayer('parking_lots');
  // rows of seats and aisles on the stadiums' stands (pipeline/stadium_seats.py); optional, as older bundles have none
  const pStadiumSeats = optLayer('stadium_seats');
  // the measured trees (pipeline/treetops.py); optional, as older bundles and the sample have none
  // The measured trees and the parked cars are drawn only near the camera; on the page they are asked for when the
  // camera first comes near enough once the scene is whole (LATE above; nearWanted below), so their 10 MiB do not share
  // the connection with what the first view needs (reports/load_stalls.md, reports/first_visit.md).
  let askTrees: () => void = () => {}, askParked: () => void = () => {};
  const treesAsked = LATE ? new Promise<void>(r => { askTrees = r; }) : Promise.resolve();
  const parkedAsked = LATE ? new Promise<void>(r => { askParked = r; }) : Promise.resolve();
  const pTrees = LOOK && TREES && manifest.layers.includes('treetops') ? treesAsked.then(() => loadTrees(BASE)) : Promise.resolve(undefined);
  // parked cars (pipeline/parked.py); optional, as older bundles and the sample have none
  const pParked = LOOK && PARKED && manifest.layers.includes('parked_cars') ? parkedAsked.then(() => loadParked(BASE)) : Promise.resolve(undefined);
  // benches, lamps, play equipment, and statues in parks (pipeline/park_osm.py); with the parked cars, when the camera comes near
  const pFurniture = LOOK && manifest.layers.includes('park_furniture') ? parkedAsked.then(() => loadFurniture(BASE)) : Promise.resolve(undefined);
  // bike share stations (pipeline/indego.py), the same way
  const pIndego = LOOK && manifest.layers.includes('indego') ? parkedAsked.then(() => loadIndego(BASE)) : Promise.resolve(undefined);
  // what stands inside today's parks (pipeline/park_map.py; look/canopy.ts ParkMap): data images, decoded without
  // conversion; optional, as older bundles and the sample have none
  const bitmap = async (name: string) => createImageBitmap(await (await askFile(sceneUrl(BASE, name), MAYBE)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const pParkMap = loadJson<{ origin: [number, number]; tiles: [number, number]; tile_m: number; cell_m: number; tile_cells: number; pad: number;
    atlas_cols: number; atlas: [number, number]; coarse: number; coarse_atlas: [number, number]; codes: ParkMap['codes'];
    uniform: ParkMap['uniform']; first_slot: number; measured_from: number; blend_years: number }>(BASE, 'park_map', MAYBE)
    .then(async r => {
      const [index, atlas, coarse] = await Promise.all(['park_map_index.webp', 'park_map_atlas.webp', 'park_map_coarse.webp'].map(bitmap));
      return { index, atlas, coarse, origin: r.origin, tiles: r.tiles, tileM: r.tile_m, cellM: r.cell_m, tileCells: r.tile_cells,
        pad: r.pad, atlasCols: r.atlas_cols, atlasSize: r.atlas, coarseK: r.coarse, coarseSize: r.coarse_atlas, codes: r.codes,
        uniform: r.uniform, firstSlot: r.first_slot, measuredFrom: r.measured_from, blendYears: r.blend_years } as ParkMap;
    })
    .catch(() => undefined);
  // what the first paint (FIRST_PAINT below) does not draw and the frame that adds every other layer does: asked for on
  // the page once the first paint's files are in, after the terrain, and put in the scene before that frame (`grounded`
  // below). A render, and the page without LATE, asks for it with everything else and waits for it (reports/load_start.md)
  const pSecond = firstIn.then(() => Promise.all([
    // street and yard canopy (pipeline/land.py export_canopy_near): its grey is a share, so decoded without conversion
    loadJson<{ bounds: [number, number, number, number]; tiles: [number, number, number, number][]; years: [number, number]; grow_years: number }>(BASE, 'canopy_near', MAYBE)
      .then(async r => ({ bounds: r.bounds, tiles: r.tiles, years: r.years, growYears: r.grow_years,
        image: await bitmap('canopy_near.webp') }))
      .catch(() => undefined),
    loadJson<TrafficData>(BASE, 'traffic', MAYBE).then(prepareTraffic).catch(() => undefined),
    loadJson<SceneData['landmarkRoofs']>(BASE, 'landmark_roofs', MAYBE).catch(() => []),
    // the major bridges' landmark structures (pipeline/bridges.py); optional, as older bundles have none
    loadJson<LandmarkBridgeData>(BASE, 'landmark_bridges', MAYBE).catch(() => null),
    // the rail bridges over water with sourced spans, trusses, or years (pipeline/network.py); optional
    loadJson<RiverBridge[]>(BASE, 'rail_river_bridges', MAYBE).catch(() => null),
    // tunnel portals' headwalls and the approach cuts' walls (pipeline/portals.py); optional, as older bundles have none
    loadJson<TunnelPortalData>(BASE, 'tunnel_portals', MAYBE).catch(() => null),
  ]));
  let edged: Promise<void> | null = null;   // the parks' soft edge, on its way from the worker
  const parksEdged = (d: LayerData): LayerData => { if (prep && ILLUSTRATIVE && URL_FLAGS.illustrative) edged = prep.fringe(d, fringeJob(d)); return d; };
  const [[roads, water, parks, land, rail], landmarks,
    credits, streams, ground, wharves, shoreline, bridges, landcover, groundNear, relief] = await Promise.all(countFiles([
    Promise.all([loadLayer(BASE, 'roads'), loadLayer(BASE, 'water'), orWithout('parks', loadLayer(BASE, 'parks', MAYBE)).then(p => parksEdged(p ?? noRows())),
      loadLayer(BASE, 'land'), optLayer('rail')]),
    orWithout('landmarks', loadJson<SceneData['landmarks']>(BASE, 'landmarks', MAYBE)).then(l => l ?? []),
    loadJson<Credits>(BASE, 'credits', MAYBE).catch(() => null),
    // buried streams, the town ground, wharves, the dated shoreline, bridges
    optLayer('streams'), optLayer('ground'), optLayer('wharves'), optLayer('shoreline'), optLayer('bridges'),
    loadJson<{ bounds: [number, number, number, number]; year0: number; year_span: number; wood_rule_on: boolean }>(BASE, 'landcover', MAYBE)
      .then(r => ({ image: sceneUrl(BASE, 'landcover.webp'), bounds: r.bounds, year0: r.year0, yearSpan: r.year_span, woodRuleOn: r.wood_rule_on }))
      .catch(() => undefined),
    // town ground near buildings (pipeline/land.py): decoded without colour conversion, since its grey is a year code
    loadJson<{ bounds: [number, number, number, number]; year0: number; year_span: number }>(BASE, 'ground_near', MAYBE)
      .then(async r => ({ bounds: r.bounds, year0: r.year0, yearSpan: r.year_span,
        image: await bitmap('ground_near.webp') }))
      .catch(() => undefined),
    loadJson<{ bounds: [number, number, number, number] }>(BASE, 'hillshade', MAYBE)
      .then(r => ({ image: sceneUrl(BASE, 'hillshade.webp'), bounds: r.bounds })).catch(() => undefined),
  ]));
  if (noGraphics()) return;
  hud.setCredits(credits);
  const [railYards, railYardGround] = await pYards;
  // on the page (LATE), an empty layer of the markings' shape until the camera first comes near them
  const markingsSpec = await pMarkingsSpec;
  const markings = markingsSpec ? emptyLayer(markingsSpec) : pMarkingsSpec ? undefined : await pMarkings;
  const cemeteries = (await pCemeteries) ?? undefined;
  const entrances = (await pEntrances) ?? undefined;
  const [parkPaths, parkAreas, parkMarks] = await pParkFeatures;
  const footbridges = await pFootbridges;
  askToday(); askAfter();
  let today: LayerData = RENDER_MODE ? await pToday : emptyLayer(await pTodaySpec!);
  const parkMap = await pParkMap;
  // the hillshade is drawn only while the scene is flat (scene/terrain.ts DROP), which today's city is only before the terrain is in. So its image
  // is left out of the load, and asked for once the scene is whole if the terrain did not come. A link to a view has it with the rest
  const reliefLater = LATE && !URL_VIEW ? relief : undefined;
  const scene: SceneData = { pave: film && FILM_STREETS ? film.FILM_PAVE : undefined, origin: [manifest.origin.lon, manifest.origin.lat], buildings: today, roads, markings, cemeteries, entrances, rail, railYards, railYardGround, water, parks, land, landmarks, streams, shoreline, relief: reliefLater ? undefined : relief, ground, groundNear, parkMap, parkPaths: parkPaths ?? undefined, parkAreas: parkAreas ?? undefined, parkMarks: parkMarks ?? undefined, groundDrives: (await pGroundDrives) ?? undefined, footbridges: footbridges ?? undefined, parkingLots: LATE ? undefined : (await pParkingLots) ?? undefined, stadiumSeats: (await pStadiumSeats) ?? undefined, airfields: (await pAirfields) ?? undefined, wharves, bridges, landcover };
  // the second frame's files (pSecond), empty until they are in
  let traffic: Awaited<typeof pSecond>[1], landmarkBridges: LandmarkBridgeData | null = null,
    riverBridges: RiverBridge[] | null = null, tunnelPortals: TunnelPortalData | null = null;
  const takeSecond = (got: Awaited<typeof pSecond>) => {
    [scene.canopyNear, traffic, scene.landmarkRoofs, landmarkBridges, riverBridges, tunnelPortals] = got;
    scene.traffic = traffic;
  };
  if (!LATE) takeSecond(await pSecond);
  // a render draws the trees from its first frame; the page adds them when they arrive (the painted canopy meanwhile)
  if (RENDER_MODE) scene.trees = await pTrees; else if (!LATE) void pTrees.then(t => { scene.trees = t; });
  let parked: ParkedData | undefined;
  if (RENDER_MODE) parked = await pParked; else if (!LATE) void pParked.then(p => { parked = p; });
  let furniture: FurnitureData | undefined;
  if (RENDER_MODE) furniture = await pFurniture; else if (!LATE) void pFurniture.then(f => { furniture = f; });
  let indego: IndegoData | undefined;
  if (RENDER_MODE) indego = await pIndego; else if (!LATE) void pIndego.then(s => { indego = s; });
  /** a frame for what arrived after the scene was whole (set once apply is defined, below) */
  let redrawLate = () => {};
  // on the page, what came later goes into the scene when it arrives (the parking lots before the scene is whole; the
  // markings, the trees, and the parked cars when the camera first comes near them: nearWanted)
  let cameNear: () => void = () => {};
  const near = new Promise<void>(r => { cameNear = r; });
  if (LATE) {
    void pParkingLots.then(p => { scene.parkingLots = p ?? undefined; redrawLate(); });
    // each near layer goes in by itself, a moment after the one before: at once when the camera is near, else in a quiet
    // moment (whenQuiet), since taking one in is work for the page (the markings' arrays; the parks' programs, for the trees)
    let placed: Promise<unknown> = Promise.resolve();
    const place = (put: () => void) => {
      placed = placed.then(() => Promise.race([near, whenQuiet()])).then(() => { put(); redrawLate(); })
        .catch((e: unknown) => console.error(e)).then(() => new Promise(r => setTimeout(r, 100)));
    };
    void pMarkings.then(m => { if (m) place(() => { scene.markings = m; }); });
    void pTrees.then(t => { if (t) place(() => { scene.trees = t; }); });
    void pParked.then(p => { if (p) place(() => { parked = p; }); });
    void pFurniture.then(f => { if (f) place(() => { furniture = f; }); });
    void pIndego.then(s => { if (s) place(() => { indego = s; }); });
  }
  /** Asks for the near layers (LATE above) while the camera is still on its way to where they are drawn, so on a fast
   *  connection they arrive before they are due and their making does not land in the frame that first draws them
   *  (reports/first_visit.md): the markings from 3 zoom levels below MARKINGS_ZOOM; the trees and the parked cars, once
   *  the scene is whole, when the eye is within 8 bands (TREE_BAND_M, PARKED_BAND_M) of the ground under it, about zoom
   *  13.5 at 1080p. # heuristic: far below the home view (zoom 11.3), and 1 to 2 s ahead of need in a 6 s fly-in. */
  const TOUCH = matchMedia('(pointer: coarse)').matches;
  let rampedIn = false;   // every layer is in and drawn (`whole` below)
  const nearWanted = (zoom: number, eyeHeight: number) => {
    if (!LATE) return;
    // the page's own opening view (today's city only) is near enough to ask, but needs none of it: the whole scene comes
    // first, its layers' ramp included (`wholeNow` is already set while that runs), or they share the line and the thread
    if (!rampedIn && !((URL_VIEW?.zoom ?? 0) > 15.5)) return;   // a link to a street does need them
    if (zoom >= MARKINGS_ZOOM[0] - 3) { cameNear(); askMarkings(); }
    if (!wholeNow) return;
    const AHEAD = TOUCH ? 2 : 8;   // bands; a phone opens within 8, and should not pay for close views until it goes to one
    if (eyeHeight < AHEAD * (TREE_BAND ?? TREE_BAND_M)) askTrees();
    if (eyeHeight < AHEAD * (PARKED_BAND ?? PARKED_BAND_M) && ILLUSTRATIVE && state.illustrative) askParked();
  };
  // the scene on the ground; grade-separated lines follow their own profiles there (pipeline/terrain.py profiles;
  // scene/terrain.ts). Until then (on the page, the first frames) the scene is drawn flat.
  let ground_: TerrainData | null = null;
  // `pause` between the steps: on the page each step is its own task (some take a second; together they held the page
  // for about 3 s: reports/load_stalls.md), and the scene takes their results at once at the end, so no frame draws half
  // of them. A render does them in one go.
  const useTerrain = async (got: { t: TerrainData; prof: LayerData | null } | null, pause: () => Promise<void> | void = () => {}) => {
    if (!got) return;
    const { t, prof } = got;
    if (prof) {
      const met = meetEnds(roads), sceneRoads = applyProfiles(withTapers(met), taperProfiles(met, meetProfileEnds(roads, prof)), 0);     // with the changes of width, after the last road
      const ownRoads = withoutTapers(sceneRoads, roads);      // a change of width has no deck or piers of its own
      const sceneRail = rail ? applyProfiles(rail, prof, 1) : scene.rail;
      const sceneBridges = bridges ? applyProfiles(bridges, prof, 2) : scene.bridges;
      const sceneYards = railYards ? applyProfiles(railYards, prof, 3) : scene.railYards;   // its tracks on bridges
      await pause();
      // raised lines' decks and supports, at their profiles' heights (scene/elevated.ts); a road or rail line on a
      // Delaware deck is carried by the bridge's, whose piers stand on land only
      const onDeck = sceneBridges ? onBridgeDeck(sceneBridges) : undefined;
      // where a landmark bridge draws its own towers, piers, or arches, no generic support stands
      const onLandmark = onLandmarkBridge(landmarkBridges), ownPiers = onOwnPiers(landmarkBridges);
      const lmS = landmarkBridges ? landmarkBridgeBoxes(landmarkBridges, t) : null;
      // no bent stands on a drawn road or track, or through a lower one, a raised street's sidewalk, or a landmark
      // bridge's deck or pier (scene/elevated.ts clashTest)
      const clash = clashTest(ownRoads, sceneRail ?? null, t, landmarkSolids(lmS));
      await pause();
      // a rail run over water stands on river piers, with its own dates (scene/elevated.ts, RAIL_RIVER)
      const railS = sceneRail ? railStructures(sceneRail, t, onDeck, (x, y) => !onLandmark(x, y), { water, bridges: riverBridges, yards: sceneYards }, clash, prof.meta?.steel_viaducts as number[][] | undefined)
        : { recorded: null, runs: null, river: null };
      await pause();
      const land = sceneBridges ? onLand(water, sceneBridges) : null;
      const roadS = roadStructure(ownRoads, t, onDeck, clash, (x, y) => !onLandmark(x, y), water);
      await pause();
      const streetS = streetStructure(ownRoads, t, (x, y) => !!onDeck?.(x, y) || onLandmark(x, y), clash, (x, y) => !ownPiers(x, y));
      await pause();
      const footS = scene.footbridges ? footbridgeStructure(scene.footbridges, t, clash) : null;
      const bridgeS = sceneBridges && land ? bridgeStructure(sceneBridges, t, (x, y) => land(x, y) && !onLandmark(x, y), clash) : null;
      await pause();
      const portalS = tunnelPortals ? landmarkBridgeBoxes(portalBoxes(tunnelPortals, RENDER_MODE, true), t) : null;
      await pause();
      scene.roads = sceneRoads;
      if (rail) scene.rail = sceneRail;
      if (railYards) scene.railYards = sceneYards;
      if (bridges) scene.bridges = sceneBridges;
      scene.structures = { rail: railS.recorded, railRuns: railS.runs, railRiver: railS.river, roads: roadS, streets: streetS,
        footbridges: footS, bridges: bridgeS, landmarkBridges: lmS, tunnelPortals: portalS };
    }
    trafficGround.at = trafficGroundFor(t, prof && trafficProfiles(prof));
    ground_ = t;
  };
  if (RENDER_MODE) await useTerrain(await pTerrain);

  // the clock: it stays on the first year and moves the traffic (edition.ts)
  const pieces: Piece[] = [{ t0: 0, t1: TRAFFIC_CLOCK_S, y0: FIRST_YEAR, y1: FIRST_YEAR }];
  /** The clock's last second. */
  const endT = pieces[pieces.length - 1].t1;
  // a linked year opens the clock there
  const state = {
    t: 0, playing: false, speed: 1, labels: RENDER_MODE || URL_FLAGS.labels, illustrative: RENDER_MODE || URL_FLAGS.illustrative,
    view: openView,
  };
  /** The page's address follows its view (url_state.ts); written only once the scene is whole. */
  const urlSync = RENDER_MODE ? null : new UrlSync(url => history.replaceState(history.state, '', url), () => location.href);
  /** What the address keeps, at `year`. Illustrative detail turned off by the lighter detail (below) is the visitor's
   *  own choice before it, so a link does not keep a slow machine's setting. */
  const pageState = () => ({ view: state.view,
    flags: { labels: state.labels, illustrative: illusBefore ?? state.illustrative } });
  /** Set while a report waits for its picture: called once, straight after the next draw (onAfterRender). */
  let reportCapture: (() => void) | null = null;
  /** The credits card opened from the page's "sources" link (below). */
  let creditsOpen = false;

  /** The scene's buildings are today's, by tile. */
  function retile() { scene.buildings = tiledIf(today); }
  retile();

  let viewMoved = false;   // the visitor moved the camera since the last tick (onViewStateChange)
  /** A move of the view eased over a few hundred ms (the compass, the locator map: hud/wayfinding.ts); any drag of
   *  the visitor's cancels it. */
  let easing: { from: ViewState; to: Partial<ViewState>; t0: number; ms: number; dip?: number } | null = null;
  let movedAt = performance.now();   // when the camera last moved (whenQuiet waits for a still camera)
  const motion = new MotionLite(MOTION_LITE, Number(params.get('motionfade')) || undefined);   // `?motionfade=<ms>`: a trial of a shorter fade out (reports/frame_rate_2.md)
  let gbReady = false;   // the ground bake's years are set (initGroundBake)
  deck.setProps({
    // the ground bake's copies are drawn only into the bake (scene/ground_bake.ts)
    ...(GROUND_BAKE ? { layerFilter: ({ layer, renderPass }: { layer: Layer; renderPass: string }) => renderPass === 'ground-bake' || !layer.id.startsWith('gb-'),
      onBeforeRender: () => { if (gbReady) updateGroundBake(deck as never, { ...state.view, height: (deck as unknown as { canvas: HTMLCanvasElement | null }).canvas?.clientHeight || innerHeight }, ILLUSTRATIVE && state.illustrative); } } : {}),
    // a camera moved by hand while the clock stands still remakes the frame's layers on the next tick (zoom-gated
    // layers, traffic, labels), with the moved view kept; a playing clock remakes them every tick anyway
    onViewStateChange: ({ viewState }: { viewState: unknown }) => { easing = null; movedAt = performance.now(); state.view = { ...(viewState as ViewState), farZ: state.view.farZ }; deck.setProps({ viewState: state.view }); viewMoved = true; },
  });

  // The page's frame pacing (scene/pacing.ts) and its main-thread time by part (pacing.ts framePerf), read by the timing
  // probes. deck.gl calls redraw() at every refresh and draws when something changed; a refresh the pacer holds back
  // leaves the redraw flags set, so the next one draws. A render calls redraw('frame') and is never held.
  const pacer = RENDER_MODE ? null : new FramePacer(PACE);
  if (!RENDER_MODE) {
    const dk = deck as unknown as { redraw(reason?: string): void };
    const redraw = dk.redraw.bind(deck);
    let drewLast = true;
    dk.redraw = (reason?: string) => {
      const t0 = performance.now();
      // The refresh's own time, not when this script began: a frame whose script outlasts one refresh starts the next refresh's script late, and by
      // the script's clock that refresh looked a whole interval on, so a capped page drew in it (two frames one refresh apart, then a long one).
      const at = frameClock.on ? Number(document.timeline?.currentTime ?? t0) || t0 : t0;
      refreshMeter.tick(at, drewLast); drewLast = false;
      if (!reason && pacer && !pacer.allow(t0, at)) return;
      const drawsBefore = framePerf.draws;
      redraw(reason);
      const t1 = performance.now();
      framePerf.draw += t1 - t0;
      if (framePerf.draws !== drawsBefore) { drewLast = true; governor.frame(t1, workSinceDraw + (t1 - t0)); workSinceDraw = 0; }
    };
  }
  ownEdges.isMoving = () => motion.isMoving;
  const keepStill = KEEP_STILL ? new KeepStill(deck, () => rampedIn && state.playing && !motion.isMoving && motion.fade === 1) : null;
  // deck.gl seals its layer manager, so its update is timed on the class (once; there is one deck on the page)
  let timedUpdates = false;
  const timeUpdates = () => { try { timeUpdatesOnce(); } catch { timedUpdates = true; } };
  const timeUpdatesOnce = () => {
    const lm = (deck as unknown as { layerManager: object | null }).layerManager;
    if (!lm || timedUpdates) return;
    timedUpdates = true;
    const proto = Object.getPrototypeOf(lm) as { updateLayers(this: unknown): void };
    const up = proto.updateLayers;
    proto.updateLayers = function (this: unknown) { const t0 = performance.now(); try { up.call(this); } finally { framePerf.update += performance.now() - t0; } };
  };

  // deck.gl queues new layers in setProps and applies them on its next animation frame, so a redraw right after
  // setProps still shows the previous frame's layers. A frame is done when the layers drawn are the ones `apply` made.
  let lastFrameDone: (() => void) | null = null;
  let madeLayers: Layer[] = [];
  let lastLayers: Layer[] = [];   // the list handed to deck.gl last (STEADY)
  let propDiffLast: Layer[] = [];
  const sameLayersOn = { on: SAME_LAYERS };   // switched on the page by render/script_ab.mjs
  let heldDrawn = -1;   // heldFrame.version as last asked to redraw (HOLD_FILTERS)
  const propDiff: Record<string, number> = {};
  (window as unknown as { __propDiff: unknown }).__propDiff = propDiff;
  // layerManager is protected in deck.gl's types; reading it is the only way to know what the last draw used.
  const drawn = () => (deck as unknown as { layerManager: { getLayers(): Layer[] } | null }).layerManager?.getLayers() ?? [];
  const drawnIsCurrent = () => madeLayers.length === 0 || drawn().includes(madeLayers[0]);
  // the first frame with the scene's layers in it; until then faint layers wait (SceneOptions.deferFaint), then the
  // frame is made again with them, so their programs link after the map is up. A render never defers.
  let painted = RENDER_MODE;
  /** The ramp (RAMP above): each layer handed to deck.gl so far, as last handed over, with its extensions' key; and
   *  whether the last frame held some back. */
  let ramping = RAMP;
  const admitted = new Map<string, { layer: Layer; ext: string }>();
  let rampHeld = false;
  let rampEnd = () => {};
  const rampDone = ramping ? new Promise<void>(r => { rampEnd = r; }) : Promise.resolve();
  let wholeIn = false;   // today's buildings and the terrain in, and the frame with them made (the ramp may go on)
  /** A layer's extensions, as a key: a layer handed over again with others (the terrain's, once the ground is in) has
   *  new programs and new buffers, so the ramp counts it as new. */
  const extKey = (l: Layer) => ((l.props as { extensions?: LayerExtension[] }).extensions ?? [])
    .map(e => {
      // the options that pick a variant (mode, bake, ...); not the data some carry (the terrain's heights)
      const o = (e as unknown as { opts?: Record<string, unknown> }).opts ?? {};
      const flags = Object.keys(o).filter(k => o[k] === null || typeof o[k] !== 'object').sort().map(k => `${k}=${String(o[k])}`);
      return `${(e.constructor as { extensionName?: string }).extensionName ?? e.constructor.name}(${flags.join(',')})`;
    }).join('|');
  const admit = (l: Layer) => { admitted.set(l.id, { layer: l, ext: extKey(l) }); };
  /** layers already handed over once more with new extensions: later changes go straight through, so the ramp ends */
  const reExt = new Set<string>();
  /** # heuristic: the ramp ends at the latest this long after the scene is in, whatever it still holds */
  const RAMP_MAX_MS = 15000;
  let wholeAt = Infinity;
  function endRamp() { ramping = false; rampHeld = false; admitted.clear(); reExt.clear(); rampEnd(); }
  function rampFilter(layers: Layer[]): Layer[] {
    if (wholeIn && performance.now() - wholeAt > RAMP_MAX_MS) { endRamp(); return layers; }
    const under = covered(), most = under ? RAMP_LAYERS_COVERED : RAMP_LAYERS;
    let budget = under ? RAMP_BYTES_COVERED : RAMP_BYTES, took = 0;
    rampHeld = false;
    const out: Layer[] = [];
    for (const l of layers) {
      const was = admitted.get(l.id);
      const ext = extKey(l);
      if (was && (was.ext === ext || reExt.has(l.id))) { was.layer = l; was.ext = ext; out.push(l); continue; }
      const b = layerBytes(l);
      if (took > 0 && (b > budget || took >= most)) {
        rampHeld = true;
        // held back: a layer already on screen stays as it was, and a line to be draped on the ground keeps its flat
        // copy, so the map never lacks it
        const keep = was ?? admitted.get(`${l.id}#flat`);
        if (keep) out.push(keep.layer);
        continue;
      }
      if (was) reExt.add(l.id);
      admitted.set(l.id, { layer: l, ext }); budget -= b; took++; out.push(l);
    }
    if (!rampHeld && wholeIn) endRamp();
    return out;
  }
  let firstDrawn = RENDER_MODE;
  /** resolves once the frame that adds every other layer has been made (the scene is whole only after it) */
  let secondPhaseMade = () => {};
  const secondPhase = RENDER_MODE ? Promise.resolve() : new Promise<void>(r => { secondPhaseMade = r; });
  let firstFrame = 0;     // ms from navigation to the first frame drawn with `apply`'s layers (render/first_visit.mjs)
  // Whether a frame made with SceneOptions.warm has been drawn. The warm-up runs until one has, even when today's
  // buildings are in by then: when the terrain arrives last, the scene is whole before the frame that adds every other
  // layer, and without this the hidden layers that link their programs at load were never made, so each linked on its
  // first use instead (the sidewalks, the street furniture: half a second or more each; reports/jitter.md).
  let madeWarm = false, warmDrawn = RENDER_MODE;
  deck.setProps({ onAfterRender: () => {
    if (pacer) { pacer.drew(performance.now()); framePerf.draws++; }
    setSky(document.getElementById('map'), state.view.pitch);   // the sky behind the map (look/sky.ts)
    // a report's picture (hud/report.ts): read straight after the draw, while the drawing buffer still holds it, so
    // the canvas needs no preserveDrawingBuffer and other frames cost nothing
    if (reportCapture) { const done = reportCapture; reportCapture = null; done(); }
    // the frame's commands go to the GPU process now rather than when the browser next gets to them: without it, turning the
    // camera over Center City left frames of 60 ms and more, the page idle and waiting (docs/speed_backlog.md). Not while the
    // page loads, where it made the wait about a second longer. `?flush=0` leaves it out
    if (FLUSH && rampedIn) ((deck as unknown as { device?: { gl?: WebGL2RenderingContext } }).device?.gl)?.flush();
    // traffic moving under a still camera is slow by itself, and the last step down would take it away: only those before it then
    if (wholeNow) detail.drew(performance.now(), document.hidden, state.playing ? 2 : undefined);
    // deck.gl binds each layer's async-prop callback to the layer's first instance and keeps it for the layer's life,
    // and with it that instance's props: the first data a tile ever drew, slices of arrays that would then stay alive (reports/jitter.md, memory). Bound to the current instance instead. The
    // scene has no async props, so the callback never runs and nothing drawn changes.
    for (const l of madeLayers) {
      const st = (l as unknown as { internalState?: { layer: unknown; onAsyncPropUpdated: () => void } }).internalState;
      if (st && st.layer === l) st.onAsyncPropUpdated = (l as unknown as { _onAsyncPropUpdated: () => void })._onAsyncPropUpdated.bind(l);
    }
    if (!firstFrame && madeLayers.length > 0 && drawnIsCurrent() && !rampHeld) { firstFrame = performance.now(); shaderWarm.release(); }
    if (madeWarm && drawnIsCurrent()) warmDrawn = true;
    // the next frame adds every other layer once the terrain has arrived (or failed), so their programs are made once,
    // for the ground they will stand on, and not again when it comes
    if (!firstDrawn && madeLayers.length > 0 && drawnIsCurrent() && !rampHeld) {
      firstDrawn = true;
      progress?.set('frames', 0.3);
      const gate = WARM_GATE ? Promise.race([shaderWarm.loadWarm, new Promise<void>(r => setTimeout(r, WARM_WAIT_MS))]) : Promise.resolve();
      void Promise.all([grounded, gate]).then(() => requestAnimationFrame(() => { painted = true; for (const l of madeLayers) admit(l); apply(state.t); progress?.set('frames', 0.7); secondPhaseMade(); }));
    }
    if (lastFrameDone && drawnIsCurrent()) { const f = lastFrameDone; lastFrameDone = null; f(); }
  } });

  // the first frame draws only the map under the city (FIRST_PAINT); the next adds every other layer, whose programs
  // then link while today's buildings download. A render draws everything from its first frame.
  const FIRST_PAINT = /^(land-0|landcover|ground(-tint)?|county-line|city-1701|relief|streams|park-fringe|water|parks|park-areas|ground-drives|park-paths|park-marks|airfields|airfield-paint|shoreline|wharves|rail-yard-ground|cemeteries|roads|rail|rail-yards)$/;
  /** The first paint's layers that follow profiles once the terrain is in (applyProfiles; see the first-paint filter). */
  const FLAT_FIRST = /^(roads|rail|rail-yards)$/;

  // until today's buildings are in, the page holds its camera and clock, so nobody moves into a
  // half-loaded scene
  let wholeNow = RENDER_MODE;
  // after the frame that adds every other layer (painted), so a layer that came late makes its programs while loading
  redrawLate = () => { nearFill = ''; if (painted && !(wholeNow && state.playing)) apply(state.t); };
  // The trees and the parked cars add a few tiles a frame (TREE_NEW_PER_FRAME, PARKED_NEW_PER_FRAME). When they arrive
  // under a still camera, or the camera stops (or jumps) before they are all in, nothing else asks for frames, so frames
  // go on until one adds nothing. Every frame drawn for another reason starts that again (tick). null: nothing to fill in.
  let nearFill: string | null = null;
  const nearFilling = () => {
    if (nearFill === null) return false;
    const drawn = [treesFrame, parkedFrame].map(f => `${f.tiles},${f.count},${f.band}`).join(';') + `;${partsFrame.cells},${partsFrame.waiting}`;
    nearFill = drawn === nearFill ? null : drawn;
    return nearFill !== null;
  };
  let winterAsked = false;
  /** Time a frame may give to the grid of roofs that hides street names behind buildings (label_sight.ts). # heuristic */
  const SIGHT_MS = 10;
  /** Today's city only: the clock only moves the traffic, which is illustrative, so it stops when that goes off, and the
   *  button that starts it brings that back (`showIllus`, set with the lighter detail's switch below). */
  const stopTraffic = () => { if (state.playing) { state.playing = false; hud.setPlaying(false); } };
  let showIllus: () => void = () => {};
  // on a touch screen, two fingers also turn (twist) and tilt (drag together); deck.gl leaves that off
  const CONTROLLER = { type: LookUpController, multiTouchDrag: 'rotate' as const };
  function holdControls(hold: boolean) {
    wholeNow = !hold;
    document.querySelector('.wf-home')?.toggleAttribute('disabled', hold);
    for (const id of ['btn-play', 'btn-tour', 'slider']) (document.getElementById(id) as HTMLButtonElement | HTMLInputElement | null)?.toggleAttribute('disabled', hold);
    deck.setProps({ controller: (!hold || early) && !RENDER_MODE ? CONTROLLER : false });
  }
  // a load that stands still lets the visitor in before the scene is whole (title_card.ts): the map moves from then on
  let early = false;
  document.addEventListener('timelapse-early', () => { early = true; if (!RENDER_MODE) deck.setProps({ controller: CONTROLLER }); });

  // wayfinding (hud/wayfinding.ts; DESIGN.md 11.3), on the page only: the compass eases the view back to north.
  const easeView = (to: Partial<ViewState>, ms = 700, dip = 0) => {
    if (!wholeNow) return;
    // a visitor who asks for less motion gets a cut
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    easing = { from: { ...state.view }, to, t0: performance.now(), ms: still ? 1 : ms, dip: still ? 0 : dip };
  };
  const stepEase = (now: number) => {
    if (!easing) return;
    const { from, to, t0, ms, dip } = easing, u = ease((now - t0) / ms);
    const v = { ...state.view } as ViewState;
    if (to.longitude !== undefined) v.longitude = from.longitude + (to.longitude - from.longitude) * u;
    if (to.latitude !== undefined) v.latitude = from.latitude + (to.latitude - from.latitude) * u;
    if (to.bearing !== undefined) v.bearing = (from.bearing ?? 0) + bearingDelta(from.bearing ?? 0, to.bearing) * u;
    if (to.pitch !== undefined) v.pitch = from.pitch + (to.pitch - from.pitch) * u;
    // a long move rises out and comes back down (`dip` zoom levels at its middle), so the city passes under the view
    // rather than smearing across it
    if (to.zoom !== undefined || dip) v.zoom = from.zoom + ((to.zoom ?? from.zoom) - from.zoom) * u - (dip ?? 0) * Math.sin(Math.PI * u);
    v.pitch = Math.min(v.pitch, tiltLimit(v.zoom));
    state.view = v;
    deck.setProps({ viewState: state.view });
    viewMoved = true;
    movedAt = now;   // an eased move is a moving camera too (whenQuiet waits for a still one)
    if (now - t0 >= ms) easing = null;
  };
  /** A move across the city rises out on the way, about a zoom level per doubling past half a kilometre. */
  const dipTo = (lon: number, lat: number) => {
    const [vx, vy] = [(state.view.longitude - lon) * 111320 * Math.cos(lat * Math.PI / 180), (state.view.latitude - lat) * 111320];
    return Math.max(0, Math.min(4, Math.log2(Math.hypot(vx, vy) / 500)));
  };
  // the map by its keys (hud/keys.ts); a key pressed during an eased move takes over from it, as a drag does
  const mapKeys = RENDER_MODE ? null : new MapKeys(document.getElementById('map')!, () => wholeNow || early, () => { easing = null; });
  const stepKeys = (now: number) => {
    const v = mapKeys?.step(now, { ...state.view, maxPitch: tiltLimit(state.view.zoom), height: deck.height || innerHeight });
    if (!v) return;
    v.pitch = Math.min(v.pitch, tiltLimit(v.zoom));   // zooming out brings a camera that looks up back down
    state.view = { ...state.view, ...v };
    deck.setProps({ viewState: state.view });
    viewMoved = true; movedAt = now;
  };
  const controlsBar = document.getElementById('hud-controls');

  // the tour (hud/tour.ts), on the page with today's city only: a slower flight than the search's, or a cut for a visitor
  // who asks for less motion
  const tour = !RENDER_MODE ? new Tour(document.getElementById('hud')!, document.getElementById('btn-play')!, v => {
    const dip = dipTo(v.longitude, v.latitude), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    buildingCard?.close();
    easeView({ ...v, zoom: tourZoom(v.zoom, innerWidth) }, still ? 1 : 1600 + 500 * dip, still ? 0 : dip);
  }, () => { if (wholeNow) apply(state.t); }) : null;
  if (tour) addShareButton(document.getElementById('btn-tour')!, () => { urlSync?.flush(); return stateUrlOf(location.href, pageState()); });
  const methodology = controlsBar?.querySelector('a[href="methodology.html"]');
  if (tour && methodology) addEarthLink(methodology, () => earthUrl(state.view as EarthView, deck.height || innerHeight,
    ground_ ? ((state.view as { position?: number[] }).position?.[2] ?? 0) / terrainState.exag : 0, scene.origin));

  // the address search (hud/address.ts; DESIGN.md 11.3), on the page only: the index loads the first time the box is
  // used; a pick flies the view to the address, looking at its front from over its street, with a ring on it a while
  let labelOnly: Record<string, number> | undefined;   // the video's names (render/flyover.mjs), or the map's own choice
  let addressMark: { name: string; lon: number; lat: number; z: number; zoom: number; until: number } | null = null;
  /** The last search's result, for the probes (render/wayfinding_stills.mjs). */
  let lastAddress: unknown = null;
  const ADDRESS_MARK_MS = 6000;
  const searchBox = RENDER_MODE ? null : new AddressBox(document.querySelector<HTMLElement>('#hud .hud-tr')!, document.getElementById('hud')!,
    () => loadJson<AddressIndexFile>(BASE, 'addresses').then(f => prepareAddresses(f, scene.origin)),
    (hit, ix) => {
      const year = yearAt(pieces, state.t);
      const snap = snapToBuilding(scene.buildings, hit, year);
      const x = snap?.x ?? hit.x, y = snap?.y ?? hit.y, h = snap?.h ?? 0;
      const [lon, lat] = drawnPlace(scene.origin).lonLat(x, y);
      const view = chooseView(scene.buildings, year, { x, y, ring: snap?.ring ?? -1 }, hit, Math.min(8, Math.max(2, h * 0.5)),
        z => cameraDistance(z, lat, window.innerHeight));
      const dip = dipTo(lon, lat);
      lastAddress = { hit, snap, view, lon, lat };
      buildingCard?.found(hit, snap?.ring ?? null);
      easeView({ longitude: lon, latitude: lat, zoom: view.zoom, pitch: view.pitch, bearing: view.bearing }, 900 + 350 * dip, dip);
      addressMark = { name: hit.label, lon, lat, z: h, zoom: view.zoom, until: performance.now() + ADDRESS_MARK_MS + 900 + 350 * dip };
      // twice: the second frame clears the map's labels from where the first put the name
      for (const late of [1000, 1100]) setTimeout(() => { if (wholeNow) apply(state.t); }, ADDRESS_MARK_MS + late + 350 * dip);
    });
  // the building card (hud/building_card.ts; DESIGN.md 11.3), on the page only: a click on a building opens it, and the
  // address search offers it; it makes no layer and does nothing while closed
  let reportBox: ReportBox | null = null;   // made once the page is up (below)
  const buildingCard = RENDER_MODE ? null : new BuildingCard({
    report: () => reportBox && (about => reportBox?.open(about)),
    base: BASE, map: document.getElementById('map')!, hud: document.getElementById('hud')!,
    now: () => ({ buildings: scene.buildings, terrain: ground_, year: yearAt(pieces, state.t),
      view: state.view, origin: scene.origin, whole: wholeNow && today.count > 0,
      today: exportedSize(today) }),
    repaint: () => { if (wholeNow) apply(state.t); }, ease: (to, ms) => easeView(to, ms),
  }, searchBox?.el ?? null);
  /** The street names (pipeline/wayfinding.py), loaded on the page once the scene is whole; none in a render. */
  let streetNames: StreetLabels | null = null;
  const wayfind = RENDER_MODE ? null : new Wayfinding(document.getElementById('hud')!, () => easeView({ bearing: 0 }),
    // today's city only: back to the skyline, as a flight or, for a visitor who asks for less motion, a cut
    () => {
      const { longitude, latitude, zoom, pitch, bearing } = skylineView(innerWidth), dip = dipTo(longitude, latitude);
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      tour?.close(); buildingCard?.close();
      easeView({ longitude, latitude, zoom, pitch, bearing }, still ? 1 : 1200 + 400 * dip, still ? 0 : dip);
    });
  // the locator map (pipeline/wayfinding.py); optional, as older bundles and the sample have none
  if (wayfind) void loadJson<LocatorData>(BASE, 'locator').then(d => {
    wayfind.addLocator(d, controlsBar, (lon, lat) => easeView({ longitude: lon, latitude: lat }, 900), () => { if (wholeNow) apply(state.t); });
  }).catch(() => console.warn('locator map: none in this scene bundle'));

  const cameraFloor = new CameraFloor();
  let namesWaiting = false;   // landmark names whose sight lines are not all followed yet, looking up (the next frame goes on)
  let viewSet = true;   // the view was set outright (the opening view, a script), so the camera does not ease to its height
  /** Make the frame at clock time `t` (seconds). */
  function apply(t: number) {
    const a0 = performance.now();
    const terrain = ground_;   // the ground this frame stands on (null: flat, or on the page until it arrives)
    state.t = Math.max(0, Math.min(endT, t));
    const year = yearAt(pieces, state.t);
    namesWaiting = false;
    if (terrain) {
      // the camera's target stands on the ground (smoothed over a few hundred metres, so the camera does not bob over
      // each kerb), and a view keeps the framing it had on the flat scene. Set before the frame's viewport is
      // made, so the first frame of a new place picks its trees, parked cars, and tiles from where the camera ends up
      let z: number, farZ = state.view.farZ;
      if (RENDER_MODE) z = cameraGround(terrain, scene.origin, state.view, year);
      else {
        // the page's camera stays out of the ground and the buildings, and a close view is drawn to the skyline (view.ts)
        const v = state.view, h = (deck as unknown as { canvas: HTMLCanvasElement | null }).canvas?.clientHeight || innerHeight;
        const [x, y] = drawnPlace(scene.origin).metres(v.longitude, v.latitude), sight = { buildings: scene.buildings, terrain, year, exag: terrainState.exag };
        const ground = (dx: number, dy: number) => groundAt(terrain, x + dx, y + dy, year);
        z = meanGround(ground, groundRadius(v.zoom, CAMERA_GROUND_R_M));
        z += cameraFloor.step(v, z, h, a0, viewSet, ground, (dx, dy, r) => roofNear(sight, x + dx, y + dy, r));
        viewSet = false;
        farZ = farOf(v, z, h);
      }
      if (Math.abs((state.view.position?.[2] ?? 0) - z) > 0.05 || farZ !== state.view.farZ) {
        state.view = { ...state.view, position: [0, 0, z], farZ };
        deck.setProps({ viewState: state.view });
      }
    }
    const canvas = (deck as unknown as { canvas: HTMLCanvasElement | null }).canvas;
    const frameSize: [number, number] = [canvas?.clientWidth || innerWidth, canvas?.clientHeight || innerHeight];
    // On the page the HUD's boxes are read before the HUD is written, from the last frame's layout: labels keep out of
    // where the cards were a frame ago, and reading never forces a layout (reports/jitter.md). A render reads them
    // after, so each frame stays a function of its own time.
    const hudBoxes = () => { return [...hud.labelAvoidBoxes([wayfind?.col ?? null, searchBox?.el ?? null, tour?.el ?? null, (searchBox?.mark.firstElementChild ?? null) as HTMLElement | null])]; };
    const boxesBefore = RENDER_MODE ? null : hudBoxes();
    wayfind?.place([controlsBar]);
    const viewport = new WebMercatorViewport({ ...state.view, width: frameSize[0], height: frameSize[1] });
    // A tile against the view (layers.ts SceneOptions.tileView), from the corners of its box, which stands from the ground
    // to its tallest building. It is out of view when every corner lies beyond one side of the frame (with a margin) or
    // behind the camera. Its scale is the metres a CSS pixel covers at its nearest corner: a pixel's size grows with
    // the depth from the camera (clip w), and at the view's centre it is the zoom's.
    const vp = viewport.viewProjectionMatrix as number[], origin: [number, number, number] = [scene.origin[0], scene.origin[1], 0];
    // on the terrain the box stands between the lowest and the highest ground
    const [tgLo, tgHi] = terrain ? groundRange(terrain) : [0, 0];
    flatCull.ground = [tgLo, tgHi]; restCut.exag = terrain ? terrainState.exag : 1;
    const clipW = (c: number[]) => vp[3] * c[0] + vp[7] * c[1] + vp[11] * c[2] + vp[15];
    const centreW = clipW(viewport.projectPosition([state.view.longitude, state.view.latitude, (state.view as { position?: number[] }).position?.[2] ?? 0]));
    const centreMetres = 40075016.7 * Math.cos(state.view.latitude * Math.PI / 180) / (512 * 2 ** state.view.zoom);
    const M = 1.1;   // the frame's margin, in half frames
    const tileView = TILES ? (box: [number, number, number, number], top: number): number => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, near = Infinity;
      let left = true, right = true, below = true, above = true, behind = true;
      const at = boxCorners(box, origin, viewport);
      for (let i = 0; i < 12; i += 3) for (let k = 0; k < 2; k++) {
        const X = at[i], Y = at[i + 1], Z = (k ? top + tgHi : tgLo) * at[i + 2];
        const w = vp[3] * X + vp[7] * Y + vp[11] * Z + vp[15];
        const cx = vp[0] * X + vp[4] * Y + vp[8] * Z + vp[12], cy = vp[1] * X + vp[5] * Y + vp[9] * Z + vp[13];
        if (w < near) near = w;
        if (LOD === '0') {
          // before the level of detail: a tile with any corner behind the camera counts as in view, and the others by
          // the box their corners make on screen
          if (w <= 1e-6) return 0;
          const nx = cx / w, ny = cy / w;
          if (nx < x0) x0 = nx; if (nx > x1) x1 = nx; if (ny < y0) y0 = ny; if (ny > y1) y1 = ny;
          continue;
        }
        left &&= cx < -M * w; right &&= cx > M * w; below &&= cy < -M * w; above &&= cy > M * w; behind &&= w <= 1e-6;
      }
      if (LOD === '0' ? !(x1 >= -M && x0 <= M && y1 >= -M && y0 <= M) : left || right || below || above || behind) return -1;
      return Math.max(0, near) * centreMetres / centreW;
    } : undefined;
    // a box (scene metres) from the ground to `top` in the frame, by the tiles' rule above without the level of detail
    const boxInView = (box: [number, number, number, number], top: number): boolean => {
      let left = true, right = true, below = true, above = true, behind = true;
      const at = boxCorners(box, origin, viewport);
      for (let i = 0; i < 12; i += 3) for (let k = 0; k < 2; k++) {
        const X = at[i], Y = at[i + 1], Z = (k ? top + tgHi : tgLo) * at[i + 2];
        const w = vp[3] * X + vp[7] * Y + vp[11] * Z + vp[15];
        const cx = vp[0] * X + vp[4] * Y + vp[8] * Z + vp[12], cy = vp[1] * X + vp[5] * Y + vp[9] * Z + vp[13];
        left &&= cx < -M * w; right &&= cx > M * w; below &&= cy < -M * w; above &&= cy > M * w; behind &&= w <= 1e-6;
      }
      return !(left || right || below || above || behind);
    };
    // on the terrain a label is drawn on the ground under it, so it is decluttered there
    const flatProject = terrain
      ? (p: [number, number, number]) => viewport.project([p[0], p[1], p[2] + surfaceAt(terrain, scene.origin, p[0], p[1], year)]) as [number, number]
      : (p: [number, number, number]) => viewport.project(p) as [number, number];
    // looking up from the street (look_up.ts): what is behind the camera is kept out of the frame, where the projection would mirror it; the
    // names a building hides are left out, or the whole city's would stand along the horizon; and the ground in view is a wedge ahead
    const up = !RENDER_MODE && looksUp(state.view);
    const depth = (p: [number, number, number]) => clipW(viewport.projectPosition(p)) / centreW * eyeDistance(state.view, frameSize[1]);   // m from the camera's plane
    const project = up ? (p: [number, number, number]): [number, number] => depth(p) > 0.1 ? flatProject(p) : [-1e5, -1e5] : flatProject;
    const ahead = up ? groundAhead(state.view, eyeDistance(state.view, frameSize[1]), frameSize[0] / frameSize[1]) : null;
    if (!up) scene.landmarks = landmarks;
    else if (state.labels) {
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[], place = drawnPlace(scene.origin);
      sightBudget(SIGHT_MS);
      scene.landmarks = inSight({ buildings: scene.buildings, terrain, year, exag: terrain ? terrainState.exag : 1 },
        [(cam[0] - o[0]) * mpu[0], (cam[1] - o[1]) * mpu[1], cam[2] * mpu[2]], landmarks,
        l => { const [x, y] = place.metres(l.lon, l.lat); return [x, y, l.height_m + 20 + (terrain ? groundAt(terrain, x, y, year) : 0)]; }).filter(l => depth([l.lon, l.lat, l.height_m + 20]) > BESIDE_M);
      namesWaiting = sightWaiting();
    }
    // the visible area in scene metres and the size of a device pixel at the centre, for traffic (DESIGN.md 10.5)
    let view: TrafficView | undefined;
    if (traffic) {
      const P = traffic.data.params, [o0, o1] = scene.origin;
      const [w, s_, e, n] = ahead ? [Math.min(...ahead.map(p => p[0])), Math.min(...ahead.map(p => p[1])), Math.max(...ahead.map(p => p[0])), Math.max(...ahead.map(p => p[1]))]
        : viewport.getBounds({ z: 0 });
      const mx = (lon: number) => (lon - o0) * P.M_PER_DEG_LON, my = (lat: number) => (lat - o1) * P.M_PER_DEG_LAT;
      const cssMetres = 40075016.7 * Math.cos(state.view.latitude * Math.PI / 180) / (512 * 2 ** state.view.zoom);
      view = { bounds: [mx(w), my(s_), mx(e), my(n)], center: [mx(state.view.longitude), my(state.view.latitude)],
        metresPerPixel: cssMetres / mapRatio() };
    }
    // the HUD first, so the cards' boxes are known and labels can keep out from under them
    hud.update(year);
    const avoid = boxesBefore ?? hudBoxes();
    // SceneOptions.warm: the frames while today's buildings download, and at least one drawn (warmDrawn above)
    const warm = painted && !RENDER_MODE && (!wholeNow || !warmDrawn);
    madeWarm = warm;
    farPaint.active = FAR_PAINT && !!terrain;
    // once the page has loaded: while it loads, the ramp and the first paint hold layers back and make others of them
    sameLayers.on = sameLayersOn.on && painted && !ramping && wholeNow;
    startFrame();
    madeLayers = makeLayers(scene, { year, fadeYears: 1.5, seconds: state.t, deferFaint: !painted,
      warm, tileView, lod: LOD_FAR ? { still: LOD_MOVING === '1' ? 0 : LOD_MOVING === '0' ? 1 : detail.lodStill(motion.fade), pitch: state.view.pitch ?? 0, face: LOD_TONE[0] === 'face',
        wallDepth: Number(LOD_TONE[0]) || undefined, wallLight: Number(LOD_TONE[1]) || undefined } : undefined, warmTiles: wholeNow && TILES ? TILE_WARM_VERTICES : 0, warmUnitsOnly: WARM_UNITS_ONLY, newTileVertices: wholeNow && TILES && params.get('tilebudget') !== '0' && !(OPENING_TILES && ramping && covered()) ? TILE_NEW_VERTICES : 0,
      illustrative: ILLUSTRATIVE && (RENDER_MODE || state.illustrative), surfaces: light, zoom: state.view.zoom, pitch: state.view.pitch, look: LOOK, view,
      labels: state.labels, labelOnly, project, avoid, found: addressMark,
      frame: frameSize,
      passFade: { shadows: PASS_OFF.includes('shadows') ? 0 : detail.passFade(motion.fade), ao: PASS_OFF.includes('ao') ? 0 : detail.passFade(motion.fade) },
      shadowSidesOnly: SHADOW_SIDES_ONLY, plainBuildings: PLAIN_BUILDINGS, groundBake: GROUND_BAKE,
    });
    if (LATE) {
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const ex = (cam[0] - o[0]) * mpu[0], ey = (cam[1] - o[1]) * mpu[1];
      nearWanted(state.view.zoom, cam[2] * mpu[2] - (terrain ? groundAt(terrain, ex, ey, year) : 0));
    }
    if (scene.trees) {
      // the eye in scene metres, and its height above the ground under it
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const ex = (cam[0] - o[0]) * mpu[0], ey = (cam[1] - o[1]) * mpu[1];
      const eh = cam[2] * mpu[2] - (terrain ? groundAt(terrain, ex, ey, year) : 0);
      madeLayers = withTrees(madeLayers, scene.trees, { year, look: LOOK, origin: scene.origin, eye: [ex, ey, Math.max(eh, 1)],
        inView: boxInView, terrain, exag: terrainState.exag, shadows: PASS_OFF.includes('shadows') ? 0 : detail.passFade(motion.fade), band: TREE_BAND, budget: TREE_BUDGET_Q, near: TREE_NEAR_Q,
        bare: BARE_Q ? [(BARE_Q[0] - scene.origin[0]) * 111320 * Math.cos(scene.origin[1] * Math.PI / 180), (BARE_Q[1] - scene.origin[1]) * 111132, BARE_Q[2], BARE_Q[3]] : undefined,
        newPerFrame: RENDER_MODE ? undefined : TREE_NEW_PER_FRAME });
    }
    if (furniture || indego) {
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const ex = (cam[0] - o[0]) * mpu[0], ey = (cam[1] - o[1]) * mpu[1];
      const opt: Parameters<typeof withIndego>[2] = { year, look: LOOK, illustrative: ILLUSTRATIVE && (RENDER_MODE || state.illustrative), origin: scene.origin,
        eye: [ex, ey, cam[2] * mpu[2] - (terrain ? groundAt(terrain, ex, ey, year) : 0)], shadows: PASS_OFF.includes('shadows') ? 0 : detail.passFade(motion.fade) };
      madeLayers = withIndego(withFurniture(madeLayers, furniture, opt), indego, opt);
    }
    if (scene.cemeteries) {    // the standing headstones near the eye (scene/headstones.ts)
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const ex = (cam[0] - o[0]) * mpu[0], ey = (cam[1] - o[1]) * mpu[1];
      madeLayers = withHeadstones(madeLayers, scene.cemeteries, { year, look: LOOK, illustrative: ILLUSTRATIVE && (RENDER_MODE || state.illustrative), origin: scene.origin,
        eye: [ex, ey, cam[2] * mpu[2] - (terrain ? groundAt(terrain, ex, ey, year) : 0)], shadows: PASS_OFF.includes('shadows') ? 0 : detail.passFade(motion.fade) });
    }
    if (scene.markings) {      // the posts of separated bike lanes, from their buffers' paths (scene/bike_posts.ts)
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const ex = (cam[0] - o[0]) * mpu[0], ey = (cam[1] - o[1]) * mpu[1];
      madeLayers = withPosts(madeLayers, scene.markings, { year, look: LOOK, illustrative: ILLUSTRATIVE && (RENDER_MODE || state.illustrative), origin: scene.origin,
        eye: [ex, ey, cam[2] * mpu[2] - (terrain ? groundAt(terrain, ex, ey, year) : 0)] });
    }
    if (parked) {
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const ex = (cam[0] - o[0]) * mpu[0], ey = (cam[1] - o[1]) * mpu[1];
      const eh = cam[2] * mpu[2] - (terrain ? groundAt(terrain, ex, ey, year) : 0);
      madeLayers = withParked(madeLayers, parked, { year, look: LOOK, illustrative: ILLUSTRATIVE && (RENDER_MODE || state.illustrative),
        platform: false, origin: scene.origin, eye: [ex, ey, Math.max(eh, 1)], inView: boxInView,
        shadows: PASS_OFF.includes('shadows') ? 0 : detail.passFade(motion.fade), hole: null,
        band: PARKED_BAND, budget: PARKED_BUDGET_Q, newPerFrame: RENDER_MODE ? undefined : PARKED_NEW_PER_FRAME });
    }
    // the street names (scene/street_labels.ts; DESIGN.md 11.3), on the page in close views: after the map labels, and
    // kept out of their boxes and the HUD's
    if (streetNames) {
      const labelsOn = state.labels;
      const taken = [...avoid];
      if (labelsOn && state.view.zoom >= STREET_LABEL_ZOOM) for (const l of madeLayers) {
        const p = l.props as { visible?: boolean; data?: unknown };
        if (l.id.endsWith('-labels') && p.visible !== false && Array.isArray(p.data)) for (const s of p.data as ScreenLabel[]) taken.push(labelBox(s, project));
      }
      const v = state.view as ViewState & { position?: number[] };
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const eye: [number, number, number] = [(cam[0] - o[0]) * mpu[0], (cam[1] - o[1]) * mpu[1], cam[2] * mpu[2]];
      const sight = { buildings: scene.buildings, terrain, year, exag: terrain ? terrainState.exag : 1 };
      if (!RENDER_MODE) sightBudget(SIGHT_MS);
      const sl = streetLabelLayer(streetNames, { waiting: sightWaiting, year, zoom: labelsOn ? state.view.zoom : -1, centre: [v.longitude, v.latitude],
        metresPerPixel: centreMetres, frame: frameSize, project, avoid: taken,
        hidden: (x, y) => behindBuilding(sight, eye, x, y, terrain ? groundAt(terrain, x, y, year) : 0),
        // the view to well under a pixel; the camera's height over the ground is left out, as it is set again after
        // this from the ground under the target and would change the key in a still view
        key: JSON.stringify([v.longitude.toFixed(7), v.latitude.toFixed(7), v.zoom.toFixed(3), v.pitch.toFixed(2), v.bearing.toFixed(2),
          frameSize, taken.map(b => b.map(Math.round)), !!terrain]) });
      if (sl) madeLayers.push(sl);
    }
    const m2 = performance.now();
    framePerf.make += m2 - a0;
    // the ground bake's copies stay flat (scene/ground_bake.ts), so they go round the terrain
    const gbCopies = GROUND_BAKE ? madeLayers.filter(l => l.id.startsWith('gb-')) : [];
    if (gbCopies.length) madeLayers = madeLayers.filter(l => !l.id.startsWith('gb-'));
    // today's city only: the clock never leaves its first year, so there is no fade to play and that year's ground is baked
    if (GROUND_BAKE && !gbReady) { initGroundBake(scene.origin, FIRST_YEAR, FIRST_YEAR, LAND as number[]); gbReady = true; }
    if (terrain) madeLayers = withTerrain(madeLayers, { data: terrain, buildings: scene.buildings, origin: scene.origin,
      view: state.view, landColor: LAND as number[], landcoverImage: scene.landcover?.image, keepRings: !RENDER_MODE, ringPlain: !RENDER_MODE && params.get('ringplain') === '1',
      ringBake: RING_BAKE, drapeBake: DRAPE_BAKE, farPaint: FAR_PAINT ? { draw: !!farPaint.current && (farPaint.current.readyCount > 0 || farPaint.current.waiting), upload: !!farPaint.current?.waiting } : undefined,
      illustrative: ILLUSTRATIVE && (RENDER_MODE || state.illustrative),
      // the sidewalks are the streets' own paths, so a street on a bridge keeps them on its deck
      paths: { roads: scene.roads.arrays.tgz as Float32Array, sidewalks: scene.roads.arrays.tgz as Float32Array,
        ...(scene.rail ? { rail: scene.rail.arrays.tgz as Float32Array } : {}),
        ...(scene.railYards?.arrays.tgz ? { 'rail-yards': scene.railYards.arrays.tgz as Float32Array } : {}),
        ...(scene.bridges?.arrays.tgz ? { bridges: scene.bridges.arrays.tgz as Float32Array } : {}),
        // the markings carry their street's profile where it has one (pipeline/markings.py profile_z), so they lie on the road
        ...(scene.markings?.arrays.tgz ? { markings: scene.markings.arrays.tgz as Float32Array } : {}) },
      pathOffsets: { roads: scene.roads.arrays.tgo as Float32Array, sidewalks: scene.roads.arrays.tgo as Float32Array,
        ...(scene.rail?.arrays.tgo ? { rail: scene.rail.arrays.tgo as Float32Array } : {}),
        ...(scene.railYards?.arrays.tgo ? { 'rail-yards': scene.railYards.arrays.tgo as Float32Array } : {}),
        ...(scene.bridges?.arrays.tgo ? { bridges: scene.bridges.arrays.tgo as Float32Array } : {}),
        ...(scene.markings?.arrays.tgo ? { markings: scene.markings.arrays.tgo as Float32Array } : {}) },
      owners: id => id === 'measured-roofs' ? gableRoofs(scene.buildings, false).owner : id === 'gable-roofs' ? gableRoofs(scene.buildings).owner : id === 'rooftops' ? rooftops(scene.buildings).owner
        : id === 'roofs' ? mergeGeometries(gableRoofs(scene.buildings), rooftops(scene.buildings)).owner
        : id === 'low' ? lodSets(scene.buildings).low.owner : id === 'tall' ? lodSets(scene.buildings).tall.owner : null });
    {
      const cam = viewport.cameraPosition as number[], o = viewport.projectPosition(origin), mpu = viewport.distanceScales.metersPerUnit as number[];
      const near = { on: LOOK && ILLUSTRATIVE && (RENDER_MODE || state.illustrative), origin: scene.origin, inView: boxInView,
        eye: [(cam[0] - o[0]) * mpu[0], (cam[1] - o[1]) * mpu[1], cam[2] * mpu[2]] as [number, number, number] };
      const ground = (x: number, y: number) => (terrain ? groundAt(terrain, x, y, year) : 0);
      // (not while the opening view still comes in, unless the link is to a street: nearWanted)
      const ask = !film && near.on && wholeNow && (rampedIn || (URL_VIEW?.zoom ?? 0) > 15.5);
      if (ask && PAGE_MODELS) pageModels.askNear(near.eye, near.origin, () => { if (!state.playing) apply(state.t); });
      if (ask && !glass && cafeDistance(near.eye, near.origin) < GLASS_ASK_M) void askGlass().then(() => { if (glass && !state.playing) apply(state.t); });
      madeLayers = withNear(madeLayers, film?.FILM_MODELS ?? pageModels.models, { ...near, now: RENDER_MODE, ready: () => { if (!state.playing) apply(state.t); }, ground, exag: terrain ? terrainState.exag : 1,
        sink: { buildings: scene.buildings, heights: deckHeights, film: !!film } });
      madeLayers = withSquares(madeLayers, { ...near, ground, groundKey: terrain, ask, ready: () => { if (!state.playing) apply(state.t); } });
      const winter = { ...near, year, seconds: state.t, groundKey: terrain, ground };
      madeLayers = withWinter(madeLayers, winter);
      // made in a quiet moment, not in the frame that first comes near it (0.14 s; reports/load_stalls.md)
      if (ask && !winterAsked) { winterAsked = true; void whenQuiet().then(() => prepareWinter(winter)); }
      if (film && FILM_STREETS) madeLayers = film.withFilmStreets(madeLayers, { ...near, year, seconds: state.t, ground, others: traffic && view ? film.roadPieces(traffic, year, state.t, view) : [] });
      if (film) madeLayers = film.withHeadhouses(madeLayers, { ...near, ground, groundKey: terrain, near: film.HEADHOUSE_M });
      else if (glass) madeLayers = glass.withHeadhouses(madeLayers, { ...near, ground, groundKey: terrain, near: glass.ENTRANCES_M });
      // what stands out from the fronts near the camera (look/front_parts.ts; illustrative)
      if (facadeParts.parts) madeLayers = withFrontParts(madeLayers, scene.buildings, { ...near, terrain, look: b => materialArrays(b).look, deck: deckHeights, brick: b => surfaceArrays(b).color,
        eye: [near.eye[0], near.eye[1], Math.max(near.eye[2] - (terrain ? groundAt(terrain, near.eye[0], near.eye[1], year) : 0), 1)], newPerFrame: RENDER_MODE ? undefined : PARTS_NEW_PER_FRAME, without: stoodFor });
    }
    framePerf.terrain += performance.now() - m2;
    if (gbCopies.length) madeLayers.push(...gbCopies);
    if (TG_HIDE.length) madeLayers = madeLayers.filter(l => !TG_HIDE.includes(l.id));   // debug: ?tghide=roads,ground
    if (SPLIT_KEEP) madeLayers = madeLayers.filter(SPLIT_KEEP);   // debug: ?hide=, ?only=
    // A line that will follow its own profile (roads, rail, yard tracks) is drawn flat here under another id, so that the layer
    // drawn on the ground is a new one. The terrain extension adds a layer's profile attributes (tgZ, tgO) when the
    // layer is first made; a flat layer reused once the terrain arrives never gets them, and its streets lie on the
    // ground, on the water under every bridge.
    if (!painted) madeLayers = madeLayers.filter(l => FIRST_PAINT.test(l.id))
      .map(l => (FLAT_FIRST.test(l.id) && !ground_ ? l.clone({ id: `${l.id}#flat` }) : l));
    // the first paint is handed over whole: its programs are the warm-up's first, and its frame releases the rest
    if (ramping && painted) madeLayers = rampFilter(madeLayers);
    if (HOLD_FILTERS) {
      madeLayers = holdFilters(madeLayers);
      if (heldFrame.version !== heldDrawn) { heldDrawn = heldFrame.version; (deck as unknown as { layerManager?: { setNeedsRedraw(r: string): void } }).layerManager?.setNeedsRedraw('year'); }
    }
    if (directTiles.allowed) madeLayers = directTiles.on && painted && !ramping ? combineTiles(madeLayers) : noteTiles(madeLayers);
    if (STEADY) { framePerf.kept += keepSteady(lastLayers, madeLayers); lastLayers = madeLayers; }
    else if (PROP_DIFF) {
      // debug: count, per layer kind and prop, the frames in which a layer's props differ from the frame before's
      const before = new Map(propDiffLast.map(l => [l.id, l]));
      for (const l of madeLayers) {
        const o = before.get(l.id); if (!o) continue;
        const kind = l.id.replace(/#.*$/, '');
        for (const k of diffKeys(l, o)) propDiff[`${kind}.${k}`] = (propDiff[`${kind}.${k}`] ?? 0) + 1;
      }
      propDiffLast = madeLayers;
    }
    deck.setProps({ layers: madeLayers });
    
    if (wayfind) {
      wayfind.setBearing(state.view.bearing ?? 0);
      // the frame's corners on the ground, for the locator map
      const [fw, fh] = frameSize;
      const quad = ahead ?? ([[0, 0], [fw, 0], [fw, fh], [0, fh]] as [number, number][]).map(c => viewport.unproject(c) as [number, number]);
      wayfind.setLocator(state.view.zoom, [state.view.longitude, state.view.latitude], quad);
    }
    if (searchBox) {
      // the searched address's ring, on its building's roof, until it times out
      // then a small dot with its name stays, until the view goes well out from it or away (hud/address.ts .still)
      const pulse = addressMark !== null && performance.now() < addressMark.until;
      if (addressMark && !pulse && (state.view.zoom < addressMark.zoom - 1.5 || tour?.isOpen())) addressMark = null;
      const on = addressMark !== null;
      searchBox.mark.classList.toggle('still', !pulse);
      const p = on ? project([addressMark!.lon, addressMark!.lat, addressMark!.z]) : null;
      const st = searchBox.mark.style;
      if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) { st.display = 'block'; st.left = `${p[0]}px`; st.top = `${p[1]}px`; } else st.display = 'none';
    }
    buildingCard?.frame();
    hud.showCredits(creditsOpen ? 1 : 0);
    hud.setSlider(state.t);
    if (urlSync && wholeNow) urlSync.note(pageState());
    framePerf.apply += performance.now() - a0;
    workSinceDraw += performance.now() - a0;
  }

  hud.bind({
    onScrub: t => { if (!wholeNow) return; state.playing = false; hud.setPlaying(false); apply(t); },
    // play at the slider's end starts again from the first year
    onPlay: p => { if (!wholeNow || !MOVING_TRAFFIC) { hud.setPlaying(state.playing); return; } if (p && state.t >= endT) apply(0); if (p && !state.illustrative) showIllus(); state.playing = p; last = performance.now(); },
    onSpeed: x => { state.speed = x; },
    onLabels: s => { state.labels = s; apply(state.t); },
    onIllustrative: s => { light = false; illusBefore = null; state.illustrative = s; if (!s) stopTraffic(); retile(); apply(state.t); },
  }, endT);
  if (!URL_FLAGS.illustrative && !RENDER_MODE) { const b = document.getElementById('chk-illus') as HTMLInputElement | null; if (b) b.checked = false; }
  if (!URL_FLAGS.labels && !RENDER_MODE) { const b = document.getElementById('chk-labels') as HTMLInputElement | null; if (b) b.checked = false; }
  // "report a problem" (hud/report.ts): on the page only, and not on a scripted page unless it asks (`?report=1`), so
  // no render, review, or smoke picture shows it
  if (!RENDER_MODE && (!navigator.webdriver || params.get('report') === '1')) {
    const canvasOf = () => (deck as unknown as { canvas: HTMLCanvasElement | null }).canvas;
    reportBox = new ReportBox(document.getElementById('hud')!, () => {
      const year = yearAt(pieces, state.t);
      urlSync?.flush();
      const link = new URL(location.href);
      const st = pageState();
      const c = canvasOf();
      return { link: stateUrlOf(link.href, st), view: { longitude: state.view.longitude, latitude: state.view.latitude, zoom: state.view.zoom,
        pitch: state.view.pitch ?? 0, bearing: state.view.bearing ?? 0 }, year, flags: st.flags,
        window: { width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1 },
        canvas: { width: c?.width ?? 0, height: c?.height ?? 0 }, detail: detail.level };
    }, () => new Promise<string | null>(resolve => {
      let settled = false;
      const finish = (url: string | null) => { if (!settled) { settled = true; resolve(url); } };
      setTimeout(() => { reportCapture = null; finish(null); }, 2000);
      reportCapture = () => { try { finish(canvasOf()?.toDataURL('image/png') ?? null); } catch { finish(null); } };
      deck.redraw('report');
    }));
  }
  // the credits card opens from a link in the control bar; a click on the card, the link again, or Escape closes it
  if (!RENDER_MODE && credits) {
    const card = document.getElementById('hud-credits')!;
    const link = document.createElement('a');
    link.href = '#'; link.id = 'lnk-credits'; link.textContent = 'sources';
    link.title = "the sources of the scene's data, and their licences";
    const method = controlsBar?.querySelector('a[href="methodology.html"]');
    if (method) method.after(link); else controlsBar?.append(link);
    const setCreditsOpen = (open: boolean) => {
      creditsOpen = open;
      card.style.pointerEvents = open ? 'auto' : '';
      card.style.cursor = open ? 'pointer' : '';
      card.title = open ? 'click to close' : '';
      // over the wayfinding aids and the tint's box, which come later in the HUD, and under the control bar
      card.style.zIndex = open ? '5' : '';
      if (controlsBar) controlsBar.style.zIndex = open ? '6' : '';
      hud.showCredits(open ? 1 : 0);
    };
    link.addEventListener('click', e => { e.preventDefault(); setCreditsOpen(!creditsOpen); });
    card.addEventListener('click', e => { if (!(e.target as HTMLElement).closest('a')) setCreditsOpen(false); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && creditsOpen) setCreditsOpen(false); });
  }
  // lighter detail by frame rate (scene/autodetail.ts): level 3 leaves out what illustrative detail adds, but the buildings
  // keep their colors and roofs (`light`), since making them all again stops a slow computer for seconds. The HUD's switch
  // stays as the visitor left it, and moving it ends this; full detail restores what it was
  let illusBefore: boolean | null = null;
  const setIllus = (on: boolean) => {
    light = LIGHT_STEP && !on;
    state.illustrative = on; nearFill = '';
    if (!on) stopTraffic();
    const box = document.getElementById('chk-illus') as HTMLInputElement | null;
    if (box) box.checked = on || light;
    if (!light) retile();
  };
  showIllus = () => { illusBefore = null; setIllus(true); };
  const note = detailNote(detail, () => {});
  detailChanged = level => {
    if (level >= 3 && illusBefore === null) { illusBefore = state.illustrative; setIllus(false); }
    if (level === 0 && illusBefore !== null) { setIllus(illusBefore); illusBefore = null; }
    note(level);
    if (wholeNow) apply(state.t);
  };
  if (detail.level > 0) detailChanged(detail.level);

  let last = performance.now();
  let drawnPxScale = mapRatio();   // the pixel ratio deck.gl draws at
  function tick(now: number) {
    if (!RENDER_MODE) { detail.tick(now); timeUpdates(); terrainState.bakesLeft = RING_BAKES; }
    // the camera's motion since the last tick fades the shadows and contact shading (scene/motion.ts); the view read is
    // the last frame's, so a fade starts one frame after the camera does
    const canvas = (deck as unknown as { canvas: HTMLCanvasElement | null }).canvas;
    const faded = wholeNow && motion.update(now, state.view, [canvas?.clientWidth || innerWidth, canvas?.clientHeight || innerHeight]);
    movingScale.frame(now, motion.isMoving, refreshMeter.ms);
    // the pixel ratio: the lighter detail's or the motion's share of the device's, and the governor's, whichever is lower
    const dpr = mapRatio();
    const pxRatio = RENDER_MODE ? dpr : fixedPx.ratio > 0 ? dpr * fixedPx.ratio : Math.min(dpr * detail.pixelScale(MOVE_PX && motion.isMoving, MOVE_PX ? movingScale.scale : 1), governor.ratio);
    // with the canvas kept one size (own_edges.ts `sized`), the motion's share goes to the page's own framebuffer instead
    const stillRatio = Math.min(dpr * detail.pixelScale(false, MOVE_PX ? movingScale.scale : 1), governor.ratio), ownSized = ownEdges.sized && !RENDER_MODE && !(fixedPx.ratio > 0);
    ownEdges.share = ownSized ? pxRatio / stillRatio : 1;
    if (ownSized) { if (stillRatio !== drawnPxScale) { drawnPxScale = stillRatio; deck.setProps({ useDevicePixels: stillRatio < (window.devicePixelRatio || 1) ? stillRatio : true }); } }
    else if (pxRatio !== drawnPxScale) { drawnPxScale = pxRatio; deck.setProps({ useDevicePixels: pxRatio < (window.devicePixelRatio || 1) ? pxRatio : true }); }
    stepEase(now); stepKeys(now);
    // (in the today edition the clock only moves the traffic, so it waits while illustrative detail is off)
    if (state.playing && !RENDER_MODE && (state.illustrative)) {
      const dt = (now - last) / 1000;
      apply(Math.min(endT, state.t + dt * state.speed));
      if (state.t >= endT) { state.playing = false; hud.setPlaying(false); }
    } else if ((viewMoved || tilesWarming() || streetLabelsPending() || cameraFloor.moving || namesWaiting || faded || takeFarPaintChange()) && wholeNow && !RENDER_MODE) { nearFill = ''; apply(state.t); }
    else if (wholeNow && !RENDER_MODE && nearFilling()) apply(state.t);
    else if (rampHeld && ramping) apply(state.t);   // the layers the ramp held back, in the next frame
    viewMoved = false;
    last = now;
    requestAnimationFrame(tick);
  }

  // the browser sends a fetch's request from a later task, and the first frame holds the page for seconds while it makes
  // its shader programs: one short pause first, so today's buildings download during that frame, not after it
  if (!RENDER_MODE) await Promise.all([new Promise(r => setTimeout(r, 50)), edged]);
  if (RENDER_MODE) hud.setStatus('');
  else {
    hud.setStatus('loading buildings');
    holdControls(true);
  }
  apply(state.t);
  requestAnimationFrame(tick);
  // the page: today's buildings in when they arrive; then the model's buildings start to load in the background, so
  // they are likely there by the time the clock passes the record
  // the page: the scene goes onto the ground when the terrain arrives; the frame that adds every other layer, and the
  // one that adds today's buildings, wait for it (onAfterRender above), so the first frame is the only one drawn flat
  const grounded = RENDER_MODE ? Promise.resolve() : Promise.all([pTerrain, LATE ? pSecond.then(takeSecond) : null])
    .then(([got]) => useTerrain(got, () => new Promise<void>(r => setTimeout(r, 0))));
  void firstIn.then(() => loadMark('first files'));
  void terrainIn.then(() => loadMark('terrain bytes'));
  void pTerrain.then(() => loadMark('terrain'));
  void pToday.then(() => { loadMark('buildings'); progress?.set('buildings', 1); }, () => {});
  void grounded.then(() => { loadMark('ground'); progress?.set('ground', 1); });
  void shaderWarm.loadWarm.then(() => loadMark('shaders'));
  void secondPhase.then(() => loadMark('layers'));
  const whole = RENDER_MODE ? Promise.resolve() : Promise.all([pTiled || pToday, grounded, secondPhase, pParkingLots]).then(async ([b]) => {
    // where the buildings are in before the other layers are, a frame between the two: together they held the page for over 2 s
    await new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0)));
    // today's city only: nothing is merged into the bundle as it came, so its tiled copy stands for it from here on
    today = tiledIf(b, true);
    retile();
    wholeIn = true; wholeAt = performance.now(); loadMark('today');
    holdControls(false);
    apply(state.t);
    return rampDone;
  }).then(() => {
    hud.setStatus('');
    rampedIn = true; loadMark('handed');
    progress?.done();
    clearInterval(shaderPoll);
    detail.start(performance.now());
    governor.start(performance.now());
    // the street names after the scene, so they never delay it; optional, as older bundles and the sample have none
    if (STREET_NAMES) void loadJson<StreetLabelsFile>(BASE, 'street_labels').then(f => { streetNames = prepareStreetLabels(f); if (!state.playing) apply(state.t); })
      .catch(() => console.warn('street names: none in this scene bundle'));
  });

  // Work that can wait goes on while the page is quiet after load (clock stopped, camera still), each step in an idle moment.
  // a step is up to a second of script; a visitor who has left the camera still this long is taken not to be about to
  // move it (# heuristic: lod_flyin, whose legs rest 2 s, times the same at 1 s and 3 s, and 1 s has the arrays made sooner)
  const PREPARE_STILL_MS = 1000;
  /** A playing clock that stands on one year for this long yet (stopped at its end) counts as quiet: a step's frame
   *  then changes nothing on screen (# heuristic: a step is at most about a second). */
  const PREPARE_HOLD_S = 2.5;
  const holding = () => state.playing
    && yearAt(pieces, Math.min(endT, state.t + PREPARE_HOLD_S * state.speed)) === yearAt(pieces, state.t);
  function whenQuiet(): Promise<void> {
    return new Promise(res => {
      const check = () => {
        if ((state.playing && !holding()) || !wholeNow || performance.now() - movedAt < PREPARE_STILL_MS) { setTimeout(check, 250); return; }
        if ('requestIdleCallback' in window) requestIdleCallback(() => res()); else setTimeout(res, 50);   // Safari has none by default
      };
      check();
    });
  }
  whole.catch(loadFailed);   // today's buildings did not arrive: nothing else says so
  /** What comes after a whole scene, and not where it never was (said once, above). */
  const afterWhole = (then: () => unknown): void => { void whole.then(then, () => {}); };
  // The near layers in the background (LATE above), one at a time, once the scene is whole,
  // so a later approach finds them ready; not where the browser asks to save data, nor on a phone or tablet, whose
  // memory is short and which may be on a metered connection (an iPhone does not report data saver). `?nearbg=0` leaves
  // them to nearWanted, as those do. The parked cars are left to it too while illustrative detail is off.
  const SAVE_DATA = (navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData === true;
  async function loadNear() {
    if (!LATE || SAVE_DATA || TOUCH || params.get('nearbg') === '0') return;
    
    askMarkings(); await pMarkings;
    askTrees(); await pTrees;
    if (ILLUSTRATIVE && state.illustrative) askParked();
  }
  afterWhole(loadNear);
  if (reliefLater) afterWhole(() => whenQuiet().then(() => { scene.relief = reliefLater; redrawLate(); }));

  // Renderer API (render/render.mjs drives this through Playwright).
  // `ready`: the scene is whole (on the page, once today's buildings and the terrain are in); `firstFrame`: ms from
  // navigation to the first frame (render/first_visit.mjs)
  const api = (window as unknown as { __timelapse: Record<string, unknown> }).__timelapse = {
    ready: RENDER_MODE,
    missing,
    get firstFrame() { return firstFrame; },
    layerIds: () => madeLayers.map(l => l.id),       // the layers of the last frame made (tests, first_visit)
    // today's buildings, and those the scene draws
    buildings: () => ({ today: today.count, scene: scene.buildings.count }),
    // the ground bake (scene/ground_bake.ts; render/ground_bake_probe.mjs)
    groundBake: { state: () => ({ ...gbState, slots: gbState.slots.map(s => ({ ...s })) }), time: (s: number, reps?: number, strip?: number) => timeBake(deck as never, s, reps, strip), dump: (s: number, t: string) => dumpSlot(deck as never, s, t as never), rebake: () => { for (const sl of gbState.slots) sl.key = ''; deck.redraw('rebake'); } },
    // debug: the far band's paint (scene/far_paint.ts)
    farPaint: () => ({ active: farPaint.active, enabled: farPaint.enabled, units: farPaint.current?.list.length ?? -1,
      ready: farPaint.current?.readyCount ?? -1, waiting: farPaint.current?.waiting ?? null,
      copies: madeLayers.filter(l => l.id.startsWith('far-paint')).map(l => `${l.id}:${(l.props as { visible?: boolean }).visible}`).join(' '),
      low: madeLayers.filter(l => l.id.startsWith('low#') && (l.props as { visible?: boolean }).visible).length, held: heldTiles, warming: tilesWarming() }),
    deck,                                            // debug (terrain prototype)
    restCut,                                         // debug (render/direct_ab.mjs --switch restCut)
    modelFar,                                        // debug (render/frame_account.mjs off:modelFar)
    keepAwake,                                       // debug (render/move_start.mjs --mouse 1)
    frameClock,                                      // debug (render/frame_account.mjs set:frameClock.on=0)
    fixedPx,                                         // debug (render/frame_account.mjs)
    buildingCut,                                     // debug (render/building_draw.mjs)
    movingScale, ownEdges, directTiles, depthFirst,   // debug (render/direct_ab.mjs)
    farWalls,                                        // debug (render/direct_ab.mjs --switch farWalls)
    // bytes of GPU memory luma.gl holds (render/memory_probe.mjs)
    gpuMemory: () => (deck as unknown as { device?: { statsManager: { getStats(n: string): { get(k: string): { count: number } } } } }).device?.statsManager.getStats('GPU Time and Memory').get('GPU Memory').count ?? NaN,
    total: endT,
    fps: 30,
    renderFrame: (i: number, fps = 30) => new Promise<void>(resolve => { lastFrameDone = resolve; apply(i / fps); deck.redraw('frame'); }),
    gotoYear: (y: number) => new Promise<void>(resolve => {
      const p = pieces.find(p => p.y0 <= y && y <= p.y1) ?? pieces[pieces.length - 1];
      const f = p.y1 > p.y0 ? (y - p.y0) / (p.y1 - p.y0) : 0;
      lastFrameDone = resolve; apply(p.t0 + f * (p.t1 - p.t0)); deck.redraw('frame');
    }),
    // name only these landmarks, each at its strength from 0 to 1 (render/flyover.mjs); null: the map's own choice
    setLabels: (only: Record<string, number> | null) => { labelOnly = only ?? undefined; },
    // open or close the credits card in a scripted render (the smoke check that it fits the frame)
    showCredits: (open: boolean) => new Promise<void>(resolve => { creditsOpen = open; lastFrameDone = resolve; apply(state.t); deck.redraw('frame'); }),
    creditsFit: () => hud.creditsFit(),
    address: () => lastAddress,
    buildingCard,                                    // the building card (render/building_card_stills.mjs)
    // a scripted view may tilt past deck.gl's default 60 degrees (block-scale street views); the limit
    // follows the asked pitch so the interactive controller's limit is unchanged otherwise
    setView: (v: Partial<ViewState>) => { viewSet = viewMoved = true; state.view = { ...state.view, ...v, ...(v.pitch !== undefined && v.pitch > MAX_PITCH ? { maxPitch: v.pitch } : {}) }; deck.setProps({ viewState: state.view }); },
    state,
    warm: shaderWarm,                                // the shader warm-up's progress (render/jitter_probe.mjs)
    detail,                                          // lighter detail by frame rate (render/autodetail_probe.mjs)
    line,                                            // the line's speed and the form of the largest files asked for (line_speed.ts)
    prep: prep?.times ?? null,                       // when the preparation worker was asked and answered (render/load_prep.mjs)
    keepStill,                                       // the still scene kept under the traffic (render/keep_still_check.mjs)
    sameLayers: sameLayersOn, sameCount: sameLayers, // layers handed back unchanged (render/script_ab.mjs)
    flatCull,                                        // the flat layers cut to the view (render/flat_layers.mjs)
    governor,                                        // the resolution governor (scene/governor.ts): its ratio
    // which near layers the scene has (render/near_load.mjs)
    near: () => ({ markings: (scene.markings?.count ?? 0) > 0, trees: !!scene.trees, parked: !!parked }),
    trees: treesFrame,                               // the 3D trees drawn in the last frame (band, count, tiles)
    parked: parkedFrame,                             // the parked cars drawn in the last frame (band, count, tiles)
    // the main thread's time by part since the last call (scene/pacing.ts framePerf), and whether the pacer caps
    perf: () => ({ ...takeFramePerf(), capped: pacer?.capped ?? false, refresh: refreshMeter.ms }),
  };
  afterWhole(() => { api.ready = true; });
}

/** A layer of the same shape with no rows: what the page draws in place of today's buildings until they arrive. */
function emptyLayer(spec: LayerManifest): LayerData {
  const CTOR: Record<string, new (n: number) => TypedArray> = {
    float32: Float32Array, float64: Float64Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, int32: Int32Array,
  };
  const arrays: Record<string, TypedArray> = {};
  for (const [k, a] of Object.entries(spec.arrays)) arrays[k] = new CTOR[a.dtype](k === 'startIndices' ? 1 : 0);
  return { count: 0, arrays, meta: spec.meta };
}

/** The scene cannot be drawn: the status line says why, for the scripts that wait on it, and the page says it in plain words. */
function loadFailed(err: unknown): void {
  console.error(err);
  const s = document.getElementById('hud-status'), hud = document.getElementById('hud');
  if (s) s.textContent = 'failed: ' + err;
  if (hud && !RENDER_MODE) showLoadFailed(hud);
}

main().catch(loadFailed);
