/** Colors by building kind and tier. Kind ids match pipeline/kinds.py. */


export type RGBA = [number, number, number, number];

export const KIND_COLORS: RGBA[] = [
  [150, 140, 130, 255], // 0 unknown
  [168, 84, 62, 255],   // 1 row (brick)
  [196, 130, 96, 255],  // 2 detached
  [150, 110, 95, 255],  // 3 apartment
  [120, 135, 150, 255], // 4 commercial
  [160, 140, 90, 255],  // 5 industrial
  [150, 150, 140, 255], // 6 institutional
  [130, 150, 170, 255], // 7 tower
  [160, 120, 100, 255], // 8 (unused)
];

export const LAND: RGBA = [184, 190, 160, 255];
/** Outline of the city chartered in 1701, until Consolidation. */
export const CITY_LINE: RGBA = [96, 70, 48, 200];
/** Buried streams, while they still run in the open: a thin line, so a little darker than the water's body. */
export const STREAM: RGBA = [98, 132, 166, 235];
/** Every river, creek, and pond: one tone, less saturated than brick and no less than the greens (DESIGN.md 10.2). */
export const WATER: RGBA = [130, 157, 181, 255];
/** Park lawn; a park's trees take WOODLAND (look/canopy.ts), so a park reads as the woods do. */
export const PARK: RGBA = [164, 186, 136, 255];
/** Inside today's parks (the park map, pipeline/park_map.py; DESIGN.md 7, Parks): paths and plazas a pale paving, a
 *  little lighter than the town's sidewalks; ball fields a mown green, lighter than the lawn and no more saturated
 *  than the water (DESIGN.md 10.2); courts and tracks one calm grey-green whatever their paint. # heuristic tones */
export const PARK_PAVED: RGBA = [194, 190, 180, 255];
export const PARK_FIELD: RGBA = [176, 196, 142, 255];
export const PARK_COURT: RGBA = [152, 166, 156, 255];
/** Paths and structures in today's parks from OpenStreetMap (pipeline/park_paths.py): earth and gravel trails a pale
 *  brown, parking lots a pale asphalt (lighter than the streets', which carry traffic), monuments a stone; paved
 *  walks and plazas take PARK_PAVED, playgrounds PARK_COURT (a hard surface), pools and ponds WATER. # heuristic tones */
export const PARK_EARTH: RGBA = [190, 178, 154, 255];
export const PARK_PARKING: RGBA = [158, 156, 152, 255];
/** A stadium's running track (OpenStreetMap leisure=track, pipeline/campus_paths.py stadium_fields): a worn red, as the
 *  City's 2025 photo shows Franklin Field's, paler than brick. # heuristic tone */
export const PARK_TRACK: RGBA = [184, 146, 134, 255];
export const PARK_STONE: RGBA = [176, 172, 162, 255];
/** A fountain whose jets lie level with the paving (Dilworth Park, LOVE Park): wet granite, not a pool. # heuristic tone */
export const PARK_FLUSH_FOUNTAIN: RGBA = [164, 170, 172, 255];
/** Open ground and surfaces in parks from OpenStreetMap and tracing (pipeline/park_osm.py, tools/make_plaza_surfaces.py): a brick
 *  walk, paler and greyer than the brick buildings; sand and bare infields; meadow, a drier green than the lawn; wetland,
 *  between the meadow and the water; and planting beds, the lawn's green made deeper. # heuristic tones */
export const PARK_BRICK: RGBA = [190, 164, 148, 255];
export const PARK_SAND: RGBA = [212, 196, 162, 255];
export const PARK_MEADOW: RGBA = [180, 184, 134, 255];
export const PARK_WETLAND: RGBA = [156, 170, 140, 255];
/** Ground cleared for building (FDR Park's fields), a muted earth; and the see-through tones that loosen the edges of open ground
 *  and break up its tone (pipeline/park_ground.py). # heuristic tones */
export const PARK_CLEARED: RGBA = [180, 174, 148, 255];
export const PARK_SOFT_ALPHA = 92;
export const PARK_SHADE_DARK: RGBA = [92, 104, 74, 32];
export const PARK_SHADE_LIGHT: RGBA = [222, 214, 178, 44];
export const PARK_PLANTING: RGBA = [134, 160, 110, 255];
/** A swimming pool's painted basin and its lane lines, and a still, dark reflecting pool (the Barnes Foundation's). # heuristic tones */
export const PARK_POOL: RGBA = [152, 196, 204, 255];
export const PARK_POOL_LINE: RGBA = [96, 138, 156, 255];
export const PARK_STILL_WATER: RGBA = [78, 90, 98, 255];
/** Today's surface parking lots across the city (the parking model's 2025 marks, pipeline/parking_lots.py; DESIGN.md
 *  7, Parking lots): a pale asphalt, a shade darker than a park's lot so a big-box lot reads from the street, still
 *  lighter than the streets (which carry traffic) and than every wall (DESIGN.md 10.1). # heuristic tone */
export const PARKING_LOT: RGBA = [152, 151, 148, 255];
/** The stall lines painted in the lots (illustrative; look/parking.ts, config.PARKING_STALLS): worn white paint, laid
 *  over the asphalt at PARKING_LINE_ALPHA so they read as faint lines near the camera and blend away far off.
 *  # heuristic tone */
export const PARKING_LINE: RGBA = [222, 220, 212, 255];
export const PARKING_LINE_ALPHA = 0.6;
/** The two airports' airfields (pipeline/airfields.py; DESIGN.md 7, Airfields): the mown grass in the parks' lawn tone;
 *  aprons a pale concrete, lighter than a parking lot; taxiways a worn asphalt between the two; runways as dark as the
 *  streets, so they are the strongest lines of the field; worn white paint, drawn from RUNWAY_PAINT_ZOOM (under it the
 *  stripes are a fraction of a pixel). # heuristic tones and zooms */
export const AIRFIELD_APRON: RGBA = [172, 170, 163, 255];
export const AIRFIELD_TAXIWAY: RGBA = [134, 134, 134, 255];
export const RUNWAY: RGBA = [92, 92, 96, 255];
export const RUNWAY_PAINT: RGBA = [226, 225, 220, 255];
export const RUNWAY_PAINT_ZOOM = [13, 14];
export const ROAD: RGBA = [92, 92, 96, 255];
export const EXPRESSWAY: RGBA = [70, 70, 76, 255];
export const RAIL: RGBA = [60, 56, 54, 255];
/** A rail yard's ballast (illustrative, pipeline/yards.py): crushed stone, greyer than the bare ground beside it.
 *  # heuristic: a tone chosen to read as stone between the ties; no source gives it. */
export const BALLAST: RGBA = [118, 112, 104, 255];
/** An elevated railway's deck and supports (scene/elevated.ts): a rapid-transit El's steel, a railroad viaduct's
 *  masonry. # heuristic: tones chosen to read against the street under them; no source gives the paint. */
export const EL_STRUCTURE: Record<'el' | 'viaduct', RGBA> = { el: [104, 110, 108, 255], viaduct: [150, 136, 118, 255] };
/** Every raised line's deck and supports (scene/elevated.ts), by STRUCTURE_CODE: 1 a railroad viaduct's masonry, 2 a
 *  rapid-transit El's steel, 3 and 4 an expressway's or a ramp's concrete, 5 a Delaware bridge's deck and piers.
 *  # heuristic: tones chosen to read against the ground and the street under them; no source gives them. */
export const STRUCTURE_COLORS: RGBA[] = [
  [128, 128, 124, 255],          // 0 unused
  EL_STRUCTURE.viaduct,          // 1 railroad viaduct
  EL_STRUCTURE.el,               // 2 El
  [164, 162, 156, 255],          // 3 expressway (concrete)
  [164, 162, 156, 255],          // 4 ramp (concrete)
  [134, 138, 140, 255],          // 5 Delaware bridge
  [168, 164, 156, 255],          // 6 a city street's deck (concrete)
  [176, 170, 160, 255],          // 7 a footbridge (concrete; a walk's paving tone)
  [138, 72, 52, 255],            // 8 a lift bridge's steel (elevated.ts RUST_CODE; the Delair Bridge): a rust red
];

/** The major bridges' landmark structures (scene/landmarkBridges.ts) by the material a source states (pipeline/bridges.py
 *  MATERIALS): unpainted tones where no source read gives a bridge's paint; without a material, the landmark tint. The
 *  two paints are named by CBS Philadelphia (data/manual/landmarks/bridges.yaml, CBS_2016): the Ben Franklin Bridge's
 *  blue and the Walt Whitman Bridge's green. # heuristic: their tones, judged on photographs (docs/sources.md). */
export const BRIDGE_COLORS: Record<string, RGBA> = {
  landmark: [186, 180, 166, 255],
  steel: [118, 122, 126, 255],
  stone: [176, 166, 150, 255],
  concrete: [184, 180, 172, 255],
  steel_light: [150, 154, 156, 255],
  bronze: [72, 74, 80, 255],   // as LANDMARK_MATERIALS.metal_dark: City Hall's statue
  paint_blue: [132, 158, 176, 255],
  paint_green: [132, 152, 138, 255],
};

/** Tunnel portals (scene/portals.ts; pipeline/portals.py MATERIALS, same order): the portal's mass in the concrete of
 *  the raised lines' decks, its illustrative facing in stone or concrete by era, and the opening near black, as a
 *  tunnel's mouth reads in daylight. */
export const PORTAL_COLORS: Record<string, RGBA> = {
  plain: [164, 162, 156, 255],
  stone: [150, 140, 126, 255],
  concrete: [184, 180, 172, 255],
  opening: [22, 22, 24, 255],
  unverified: [214, 188, 120, 255],   // a portal whose tunnel no source dates (status needs_check): interactive scene only
};

/** Landmark parts (tier 1, data/manual/landmarks) with no sourced material share one tint: a quiet warm grey, as an
 *  unpainted part of a model is, so that a part whose material no source states never outshines the measured city
 *  around it (DESIGN.md 10.2, saturation order). */
export const LANDMARK: RGBA = [186, 180, 166, 255];
/** Landmark parts with a sourced exterior material (pipeline/landmarks.py MATERIALS, same order; DESIGN.md 10.3). */
export const LANDMARK_MATERIALS: Record<string, RGBA> = {
  brick: [168, 84, 62, 255],
  stone_light: [218, 210, 192, 255],
  stone_dark: [118, 110, 104, 255],
  painted_wood_white: [238, 234, 224, 255],
  painted_wood_other: [150, 128, 104, 255],
  copper_green: [112, 162, 142, 255],
  metal_dark: [72, 74, 80, 255],
  glass: [112, 134, 158, 255],
  glass_light: [176, 190, 204, 255],
  concrete: [184, 180, 172, 255],
  brick_dark: [76, 72, 74, 255],
  stone_golden: [200, 178, 136, 255],
};
export const LANDMARK_MATERIAL_ORDER = ['brick', 'stone_light', 'stone_dark', 'painted_wood_white', 'painted_wood_other',
  'copper_green', 'metal_dark', 'glass', 'glass_light', 'concrete', 'brick_dark', 'stone_golden'];
/** Roof coverings of landmark parts with a sourced one (pipeline/landmarks.py ROOF_MATERIALS, same order), packed in the
 *  high four bits of the bundle's material byte. Without one a landmark's roof takes its wall tone. */
export const LANDMARK_ROOFS: Record<string, RGBA> = {
  tile_glazed_blue: [104, 124, 120, 255],   // weathered: the Art Museum's reads grey-green in the 2025 photos
  slate: [84, 88, 98, 255],
  copper_green: [112, 162, 142, 255],
  metal_dark: [72, 74, 80, 255],
  // read from the City's 2025 aerial photos (each part's roof_material_note)
  metal_grey_green: [126, 138, 128, 255],
  shingle_brown: [124, 108, 94, 255],
  copper_brown: [152, 142, 130, 255],
  membrane_grey: [132, 130, 126, 255],
  glass_roof: [92, 102, 112, 255],
  pool_water: WATER,
  planting: PARK,
  membrane_white: [186, 185, 181, 255],   // drawn lit, as light as the City's other white roofs
  roof_red: [150, 100, 90, 255],
  sign_blue: [38, 92, 158, 255],   // the PSFS sign's board, not a roof: its faces lean, so they take a covering's tone
  gold_tile: [190, 160, 102, 255],   // the Ukrainian cathedral's domes
};
export const LANDMARK_ROOF_ORDER = ['tile_glazed_blue', 'slate', 'copper_green', 'metal_dark', 'metal_grey_green', 'shingle_brown',
  'copper_brown', 'membrane_grey', 'glass_roof', 'pool_water', 'planting', 'membrane_white', 'roof_red', 'sign_blue', 'gold_tile'];

/** Build a per-building RGBA array from kind and tier. Landmarks take
 *  their sourced material's tone (`material`, the bundle's code) or, without one, the pale landmark tint. */
export function buildingColors(kind: Uint8Array, tier: Uint8Array, material?: Uint8Array): Uint8Array {
  const out = new Uint8Array(kind.length * 4);
  for (let i = 0; i < kind.length; i++) {
    const code = material ? material[i] & 15 : 0;   // the high four bits are the roof (LANDMARK_ROOFS)
    const m = code > 0 ? LANDMARK_MATERIALS[LANDMARK_MATERIAL_ORDER[code - 1]] : undefined;
    const c = tier[i] === 1 ? (m ?? LANDMARK) : (KIND_COLORS[kind[i]] ?? KIND_COLORS[0]);
    let [r, g, b] = c;
    if (tier[i] === 2 || tier[i] === 3) {
      const grey = 0.3 * r + 0.59 * g + 0.11 * b;
      r = 0.55 * r + 0.45 * grey + 20; g = 0.55 * g + 0.45 * grey + 20; b = 0.55 * b + 0.45 * grey + 20;
    }
    out[i * 4] = Math.min(255, r); out[i * 4 + 1] = Math.min(255, g); out[i * 4 + 2] = Math.min(255, b); out[i * 4 + 3] = 255;
  }
  return out;
}

// ---- Light and air (DESIGN.md 10.4). One sun for every year.
// The home camera looks west, so a sun to the south lights it from the side: roofs and south walls are lit, the walls
// that face the camera take a raking light, and shadows fall to the side where they can be seen (DESIGN.md 10.4).
export const SUN_AZIMUTH_DEG = 170;   // clockwise from north; pipeline/config.py SUN_* must match (tests/test_sun.py)
export const SUN_ALTITUDE_DEG = 42;
/** Light colours and strengths: a slightly warm sun and a slightly cool sky fill, so shade is cooler than light. */
export const SUN_LIGHT = { color: [255, 242, 218] as [number, number, number], intensity: 1.5 };
export const SKY_LIGHT = { color: [222, 231, 252] as [number, number, number], intensity: 1.35 };
/** The direction the sunlight travels (from the sun toward the ground), x east, y north, z up. */
export const SUN_DIRECTION: [number, number, number] = (() => {
  const az = (SUN_AZIMUTH_DEG * Math.PI) / 180, alt = (SUN_ALTITUDE_DEG * Math.PI) / 180;
  return [-Math.sin(az) * Math.cos(alt), -Math.cos(az) * Math.cos(alt), -Math.sin(alt)];
})();
/** Walls out of the sun (look/buildings.ts). The sky's fill is cool, so on a wall it takes back most of a warm tone's
 *  color (a stone front's red over blue falls from 1.32 to 1.16), and what is left is dark, so it reads as grey. In
 *  shade a wall's difference from grey is drawn CHROMA times as strong, and it takes a warm light thrown back by the
 *  sunlit street (BOUNCE, per channel); both ease out as the sun comes onto the wall (sunFull, the cosine at which it
 *  is a lit wall). The sunlit side stays about twice as bright. A pale wall (its tone's luminance, 0..1, from `from`, in
 *  full at `full`: above every brown brick) on a tall building takes `pale` in their place: buff or stone made stronger
 *  and dark reads as brown brick, so its color is left as it is and it is lit more, a tone under `hold` most. # heuristic */
export const SHADE = { sunFull: 0.35, chroma: 1.5, bounce: [1.16, 1.09, 1.0] as [number, number, number],
  pale: { from: 0.535, full: 0.57, hold: 0.68, chroma: 1.05, bounce: [1.50, 1.45, 1.37] as [number, number, number] } };
export const HAZE_COLOR: [number, number, number] = [204, 213, 216];
export const HAZE_MAX = 0.28;

/** Block scale: the zooms over which the near tier fades in, so nothing
 *  pops on a camera move. */
export const NEAR_ZOOM: [number, number] = [18.0, 18.5];
/** The near grade on walls (illustrative look, # heuristic): at block scale a wall fills 60 to 150 px and sunlit brick
 *  is the most saturated thing in the frame (art direction rule 4), so walls are pulled DESAT of the way toward their
 *  own luminance and darkened to DARK; and each building's tone spreads by SPREAD (total) in place of the 8% drawn
 *  farther out, so a row of houses reads as houses. */
export const NEAR_GRADE = { desat: 0.30, dark: 0.92, spread: 0.14 } as const;
/** The calm roof (look/roof_light.ts, look/buildings.ts). A white or coated roof lit by the sun and the sky runs past
 *  white and takes the sky light's blue. Above KNEE (lit luminance, 0..1) a roof's brightness rises at SLOPE of its rate,
 *  so the palest roof tops out near the sidewalk's tone, and the part above the knee gives up DESAT of its colour; darker
 *  roofs are unchanged. A flat roof's surface is sheets of newer and older covering laid square to the building (sheetM),
 *  with the cloudy stains and weathering held low, since over a store's roof they read as camouflage. # heuristic */
export const ROOF_CALM = { knee: 0.70, slope: 0.40, desat: 0.9, sheetM: [9, 22] as [number, number], sheet: 0.055, stain: 0.02, weather: 0.02 };
/** The near facade tier on punched windows (illustrative look, docs/art_direction_street.md), faded in with NEAR_ZOOM
 *  and each part drawn only where it covers 2 to 4 px or more (DESIGN.md 10.1). The window is set back REVEAL_M in the
 *  wall: its head always shades the top of the opening, and when the sun is on the wall the jamb on the sun's side
 *  shades a strip beside it, as wide as the sun's angle makes it (at most SHADOW_MAX_M), darkened by SHADE. Brick
 *  houses get a stone lintel and sill (LINTEL_M, SILL_M tall, EAR_M past the opening each side): the lit wall's
 *  luminance times STONE_LIFT, in STONE_TINT (light stone or paint against brick). The
 *  Philadelphia Rowhouse Manual (City Planning Commission, 2008, p. 10) names brownstone, granite, and marble window
 *  and door surrounds; it gives no sizes or shares. # heuristic: every size, the shade, and the one stone tone. */
export const FACADE_NEAR = {
  revealM: 0.15, shadowMaxM: 0.25, shade: 0.62, lintelM: 0.24, sillM: 0.10, earM: 0.08,
  stoneLift: 1.8, stoneTint: [1.03, 1.00, 0.93] as [number, number, number],
} as const;
/** Haze rises from HAZE_NEAR to HAZE_FAR screen heights of view depth (1.5 is the centre of the frame). */
export const HAZE_NEAR = 0.9;
export const HAZE_FAR = 3.9;
/** Below pitch 60 nothing lies past HAZE_FAR. In a lower view the land runs on toward the horizon, and there the haze
 *  thickens from HAZE_MAX to HAZE_HORIZON, so the land meets the sky (look/sky.ts) without an edge. It is full
 *  HAZE_LAND_M metres away, short of where the drawn land ends, or at HAZE_HORIZON_FAR screen heights where that is
 *  farther (a view from high up). From a low camera a screen height is only a few hundred metres, so without the
 *  distance in metres a skyline 5 km away would be lost in it (`hazeHorizonFar`). # heuristic */
export const HAZE_HORIZON = 0.92;
export const HAZE_HORIZON_FAR = 14;
export const HAZE_LAND_M = 18000;
/** The view depth, in screen heights, at which the haze is full: a screen height at the view's centre is `height` px of `metersPerPixel`. */
export const hazeHorizonFar = (v: { height: number; metersPerPixel: number }): number =>
  Math.max(HAZE_HORIZON_FAR, HAZE_LAND_M / (v.height * v.metersPerPixel));
/** Drop shadows: tone, opacity, the longest push along the sun (m), and the height they are drawn at (m). */
export const SHADOW_COLOR: RGBA = [30, 36, 64, 255];
export const SHADOW_ALPHA = 0.34;
export const SHADOW_MAX_M = 60;
/** Contact shading at the foot of walls (look/ao.ts): opacity at the wall, and the strip's width (m). # heuristic */
export const AO_ALPHA = 0.30;
export const AO_MIN_M = 1.5;
export const AO_MAX_M = 7;
/** Contact shading fades in over one zoom level from here. */
export const AO_ZOOM_FROM = 13.5;
export const SHADOW_LIFT_M = 0.3;
/** Shadows fade in over one zoom level from here; below it a house's shadow is under a pixel at 1080p. */
export const SHADOW_ZOOM_FROM = 12.0;
/** Far shade (look/ground.ts; DESIGN.md 10.4): where contact shading or drop shadows are not drawn, town ground and
 *  roads darken by the share of light they would take away, as a mean tone (the level-of-detail rule, 10.1).
 *  # heuristic: about what the strips and shadows remove from the open ground of a rowhouse block. */
export const FAR_SHADE_AO = 0.12;
export const FAR_SHADE_SHADOW = 0.15;
/** The far-shade strength at a zoom: the mean of what is not drawn there. `aoOn` and `shadowOn` scale the two passes
 *  where something else holds them back (the page while its camera moves: scene/motion.ts); 1 leaves them to the zoom. */
export function farShade(zoom: number, aoOn = 1, shadowOn = 1): number {
  const ao = Math.max(0, Math.min(1, zoom - AO_ZOOM_FROM)), sh = Math.max(0, Math.min(1, zoom - SHADOW_ZOOM_FROM));
  return FAR_SHADE_AO * (1 - ao * aoOn) + FAR_SHADE_SHADOW * (1 - sh * shadowOn);
}

// ---- Town ground and roads (DESIGN.md 10.2). The easing from earth to paving is # heuristic (style, not a claim).
export const TOWN_EARTH: RGBA = [190, 181, 156, 255];
export const TOWN_PAVED: RGBA = [156, 152, 142, 255];
export const ROAD_EARTH: RGBA = [120, 110, 98, 255];
/** Towns beyond the county (DESIGN.md 7, 10.2): drawn with no buildings, so as a map draws a built-up area, a pale
 *  brick tint (the USGS sheets' own convention), not as bare ground; it takes no far shade, since nothing stands there. */
export const BEYOND_TOWN: RGBA = [204, 182, 166, 255];
export const TOWN_TONE_FROM = 1830;
export const TOWN_TONE_TO = 1920;
/** Block interiors (illustrative, DESIGN.md 10.2; look/ground.ts). With illustrative detail on, town ground is drawn as
 *  yards: an earth tone that varies from yard to yard toward a greyer, paved one (YARD_MOTTLE_M across), not the bare
 *  earth or paving of a street. # heuristic: style; no yard is recorded. */
export const YARD: RGBA = [180, 162, 136, 255];
export const YARD_PAVED: RGBA = [174, 168, 158, 255];
export const YARD_MOTTLE_M = 9;
/** Sidewalks (illustrative): a band along each street where there is town (pipeline/network.py `walk`), lighter than
 *  the street and the yards, easing from earth to paving over the town's years; drawn from SIDEWALK_ZOOM[0] and whole
 *  by SIDEWALK_ZOOM[1], below which the band is under a pixel. */
export const SIDEWALK_EARTH: RGBA = [200, 190, 164, 255];
export const SIDEWALK_PAVED: RGBA = [198, 194, 184, 255];
export const SIDEWALK_ZOOM: [number, number] = [14.5, 15.5];
/** Road markings (look/markings.ts, pipeline/markings.py; docs/road_markings.md): paint white as the street places draw
 *  it (streets.ts STREET_TONES.white), a muted ochre for centre lines and a muted brick for red bus lanes, so neither
 *  stands out over the rest. Drawn from MARKINGS_ZOOM[0] and whole by
 *  MARKINGS_ZOOM[1]: below it a 6-inch line is under a fifth of a pixel and a crosswalk under two. */
export const MARKING_WHITE: RGBA = [236, 234, 226, 255];
export const MARKING_YELLOW: RGBA = [200, 178, 112, 255];
export const MARKING_RED: RGBA = [158, 94, 82, 255];
export const MARKINGS_ZOOM: [number, number] = [16.5, 17.5];
/** The zoom at which the nearest ground in the frame is drawn, at the middle of its lower edge: the view's own looking
 *  straight down, and more the more it tilts, as the ground at the bottom comes nearer than the middle. The markings fade
 *  by it, so a road close to the eye keeps its paint in a tilted view (the far roads' lines dim by their own width in
 *  pixels). deck.gl's camera stands 1.5 frame heights off, so the frame's lower edge is 1/3 (as a tangent) off its middle. */
export const nearestZoom = (zoom: number, pitch = 0): number =>
  zoom + Math.log2(1 + Math.tan(Math.min(Math.max(pitch, 0), 85) * Math.PI / 180) / 3);
/** Every marking path is drawn at least this wide; its pattern carries its true width as coverage (look/markings.ts). */
export const MARKINGS_MIN_PX = 1.5;
/** Rows of seats and aisles on the stadiums' stands (illustrative; scene/seats.ts): a dark warm grey laid over the part's
 *  own tone, so it darkens the brick stands and the pale ones alike. Faded in over SEATS_ZOOM: below it the rows, 0.85 m
 *  apart (config.SEATS), are too few pixels apart to draw without shimmer. # heuristic tones and widths */
export const SEATS_ZOOM: [number, number] = [17, 17.8];
export const SEAT_LOOK = {
  row: { color: [58, 54, 52, 110] as RGBA, widthM: 0.3 },
  aisle: { color: [58, 54, 52, 130] as RGBA, widthM: 1.0 },
  minPx: 0.75, liftM: 0.2,
};
export const MARKINGS_LOOK = {
  lineM: 6 * 0.0254,      // PSES 2.5.2 B: 6-inch long lines (pipeline config MARKINGS_SOURCED line_m)
  doubleGapM: 0.10,       // # heuristic: as config MARKINGS_HEURISTIC double_gap_m
  barM: 0.6,              // # heuristic: crosswalk bars 0.6 m wide and apart, as the street places (crosswalk_bar_m)
  hatchM: 3.0,            // # heuristic: the buffer's hatching, one stripe every 3 m along it
  alpha: 0.9,             // # heuristic: paint a little worn into the asphalt
};
/** Trolley rails in the street (markings style 9; pipeline/osm_features.py): the polished head of each rail and the
 *  dark flangeway inside it (TRAM_TRACK head_m, groove_m in pipeline config). */
export const RAIL_HEAD: RGBA = [204, 202, 196, 255];
export const RAIL_GROOVE: RGBA = [52, 50, 48, 255];
export const RAIL_LOOK = { headM: 0.075, grooveM: 0.04 };

/** Rails and ties on the rail lines and yard tracks (illustrative, DESIGN.md 2 rule 8; look/rails.ts). Each drawn
 *  track gets two rails at its gauge and a tie every `tieSpacingM`, on a ballast bed; none of it is a record of any one
 *  track. Sources in docs/sources.md ("Track dimensions"). */
export const RAIL_TRACK = {
  gaugeM: 1.435,          // standard gauge, 4 ft 8 1/2 in (Wikipedia, Standard-gauge railway): the railroads
  gaugeTransitM: 1.581,   // Pennsylvania trolley gauge as OSM tags SEPTA's trolley track (config TRAM_TRACK gauge_m;
                          // Wikipedia, Track gauge in the United States). # heuristic: every transit line (OHM light
                          // rail, subway, tram; the Els) takes it, though the Broad Street and Norristown lines are standard
  headM: 0.075,           // a rail's head seen from above (as RAIL_LOOK, config TRAM_TRACK head_m)
  footM: 0.15,            // # heuristic: its rusty foot either side of the head, about 6 in across
  tieLengthM: 2.6,        // 8 ft 6 in, as config YARD_TRACK_WIDTH_M (Wikipedia, Railroad tie, gives 8 ft 6 in)
  tieWidthM: 0.23,        // # heuristic: about 9 in
  tieSpacingM: 0.61,      // 2,640 ties a mile on North American main lines (Wikipedia, Railroad tie): 0.61 m apart
  trackCentresM: 4.0,     // # heuristic: 13 ft between the two tracks a line stands for (Wikipedia, Track spacing,
                          // gives 4 m as narrow track centres; no source read gives SEPTA's or Amtrak's)
  shoulderM: 0.6,         // # heuristic: ballast past the ties' ends on a main line
  detailFromPx: [0.45, 0.18] as [number, number],   // # heuristic: the detail fades in as a pixel goes from 0.45 to
                          // 0.18 m across the track; farther off the line keeps its plain band (RAIL)
  // # heuristic, the track count: OpenHistoricalMap draws some lines one way per track and some one way for the whole
  // line. A line with another line beside it (siblingM apart, within siblingDeg of parallel) for at least half its
  // length is one track; any other line is drawn as two tracks. Lines nearer than siblingM[0] are the same track
  // drawn twice (tile edges), not a neighbour.
  siblingM: [2.5, 6.5] as [number, number],
  siblingDeg: 20,
  defaultTracks: 2,
};
export const RAIL_TIE: RGBA = [78, 64, 54, 255];        // # heuristic: creosoted wood (Wikipedia, Railroad tie)
export const RAIL_FOOT: RGBA = [104, 80, 64, 255];      // # heuristic: rust on the rail's foot and web

/** Cemeteries (illustrative; look/cemetery.ts, pipeline/osm_features.py): a mown lawn over the grave field, light
 *  headstones in rows, and the drives in gravel-grey asphalt. The lawn is laid over the ground's own tone at
 *  CEMETERY_LAWN_ALPHA, so the land's season and haze still show through. */
export const CEMETERY_LAWN: RGBA = [132, 148, 104, 255];
export const CEMETERY_LAWN_ALPHA = 0.55;
export const CEMETERY_STONE: RGBA = [196, 194, 186, 255];
export const CEMETERY_DRIVE: RGBA = [160, 156, 146, 255];

/** Subway and El entrances (illustrative; pipeline/osm_features.py): a dark stair opening, its painted metal guard,
 *  and an El stair's steps in the El's grey steel. */
export const ENTRANCE_OPENING: RGBA = [38, 38, 40, 255];
export const ENTRANCE_GUARD: RGBA = [74, 88, 76, 255];
export const ENTRANCE_STEPS: RGBA = [118, 118, 114, 255];
/** Small islands in the streets (City data; pipeline/islands.py): grass and beds, and concrete. */
export const ISLAND_PLANTED: RGBA = [138, 154, 111, 255];
export const ISLAND_PAVED: RGBA = [190, 187, 178, 255];
/** The street's paving round them, to match ROAD once lit. */
export const ISLAND_ASPHALT: RGBA = [74, 74, 78, 255];

// ---- Roofs (DESIGN.md 10.3). Pitched roofs are covered in painted metal or shingles (Rowhouse Manual, p. 16).
export const ROOF_SHINGLE: RGBA = [140, 122, 108, 255];
export const ROOF_TAR: RGBA = [92, 86, 82, 255];
export const ROOF_MEMBRANE: RGBA = [128, 130, 134, 255];

// ---- Water and wharves (DESIGN.md 10.2). Water is drawn as a map draws it: one flat tone (WATER, above) for every
// river, creek, and pond; a paler band WATER_SHORE_M wide inside the shore; and the shore itself as a line.
export const WATER_SHALLOW: RGBA = [166, 192, 208, 255];
export const WATER_LINE: RGBA = [64, 96, 132, 255];
/** Must match pipeline/config.py WATER_SHORE_M: the water is cut at this distance from its shore, so the band's inner
 *  edge is an edge of the geometry and stays crisp at every zoom. */
export const WATER_SHORE_M = 12;
export const WHARF: RGBA = [150, 128, 104, 255];
/** Must match pipeline/config.py WHARF_DECK_M. */
export const WHARF_DECK_M = 1.5;

// ---- Land cover (DESIGN.md 10.2). Every land tone stays lighter than every extant wall tone (test/contrast.test.ts).
/** Fields: two pastures, hay and stubble, plough; a quarter each by hash. */
export const FIELD_TONES: RGBA[] = [[176, 196, 140, 255], [190, 204, 150, 255], [214, 204, 150, 255], [204, 184, 150, 255]];
export const WOODLAND: RGBA = [158, 176, 128, 255];
/** The greens a tree takes by hash, one crown to the next (scene/trees.ts, look/canopy.ts): a warm mid green, a deeper
 *  one, a yellow green, and a blue green, so a street or a square reads as trees of several kinds and not as one
 *  dark mass. Deeper than the woodland's ground tone, since trees stand over the town as objects, as the buildings do. A rule (DESIGN.md 2 rule 8): no source gives a tree's color here. # heuristic */
export const TREE_GREENS: RGBA[] = [[131, 159, 98, 255], [108, 145, 91, 255], [144, 161, 99, 255], [112, 151, 109, 255]];
/** A measured tree's two greens by its kind, from the second kind on (scene/trees.ts TREE_KINDS; pipeline/tree_kinds.py):
 *  evergreen, a dark blue green; bald cypress and dawn redwood, a soft yellow green; upright (ginkgo, pear, tulip tree,
 *  sweetgum); fine-leaved (honey locust, scholar tree), the lightest; plane, a pale grey green; small flowering trees; and
 *  the broad crowns (oak, maple, linden, elm). The order of light and dark is the kinds' own; the tones are chosen to sit
 *  among TREE_GREENS. # heuristic */
export const TREE_KIND_GREENS: [RGBA, RGBA][] = [
  [[84, 116, 86, 255], [94, 126, 100, 255]],
  [[136, 158, 100, 255], [126, 152, 98, 255]],
  [[134, 160, 98, 255], [118, 150, 94, 255]],
  [[156, 172, 108, 255], [144, 164, 104, 255]],
  [[138, 160, 112, 255], [126, 150, 104, 255]],
  [[140, 156, 104, 255], [124, 146, 98, 255]],
  [[108, 142, 88, 255], [122, 152, 94, 255]],
];
/** Open grass inside the city line, mown or rough (look/landcover.ts): between the first pasture and the parks' lawn, so it
 *  meets both without an edge. # heuristic */
export const OPEN_GRASS: RGBA = [170, 190, 138, 255];
export const LOWLAND: RGBA = [170, 186, 162, 255];
/** Must match pipeline/config.py BEYOND_COUNTY_FLAT. */
export const BEYOND_COUNTY_FLAT: [number, number] = [1850, 1900];

/** The land beyond the land-cover image, by year (DESIGN.md 10.2), so the image has no visible edge: woodland while the
 *  woodland rule holds the land; easing, as it is cleared (WOOD_CLEAR_FROM to WOOD_CLEAR_BY), to the country's mean
 *  (fields with WOOD_REMNANT_SHARE of woodlots); then to LAND over BEYOND_COUNTY_FLAT, so the picture fades out at its edge. */
export const WOOD_CLEAR_FROM = 1682;
export const WOOD_CLEAR_BY = 1850;
export const WOOD_REMNANT_SHARE = 0.15;
export function countryTone(year: number, woodRuleOn: boolean): RGBA {
  const fields = [0, 1, 2].map(k => FIELD_TONES.reduce((a, t) => a + t[k], 0) / FIELD_TONES.length);
  const farmed = [0, 1, 2].map(k => (woodRuleOn ? WOODLAND[k] * WOOD_REMNANT_SHARE + fields[k] * (1 - WOOD_REMNANT_SHARE) : fields[k]));
  const before = woodRuleOn ? WOODLAND : LAND;
  const u = Math.max(0, Math.min(1, (year - WOOD_CLEAR_FROM) / (WOOD_CLEAR_BY - WOOD_CLEAR_FROM)));
  const v = Math.max(0, Math.min(1, (year - BEYOND_COUNTY_FLAT[0]) / (BEYOND_COUNTY_FLAT[1] - BEYOND_COUNTY_FLAT[0])));
  return [0, 1, 2].map(k => Math.round((before[k] + (farmed[k] - before[k]) * u) * (1 - v) + LAND[k] * v)).concat(255) as RGBA;
}


/** Illustrative traffic (DESIGN.md 10.5). Train cars are lighter than the track they run on, or they vanish into it. */
export const TRAFFIC = {
  hull: { sail: [78, 58, 44], steam: [44, 44, 50], container: [44, 54, 72], tanker: [92, 40, 36], tug_barge: [70, 66, 60] } as Record<string, [number, number, number]>,
  tug: [150, 50, 40] as [number, number, number],
  deckPipe: [120, 112, 100] as [number, number, number],
  mast: [70, 56, 44] as [number, number, number],
  sail: [238, 232, 214] as [number, number, number],
  house: [226, 226, 220] as [number, number, number],
  funnel: [64, 34, 30] as [number, number, number],
  boxes: [[176, 72, 52], [62, 102, 142], [204, 164, 64], [92, 114, 84], [150, 150, 146]] as [number, number, number][],
  trainCar: [150, 122, 100] as [number, number, number],
  trainEngine: [212, 202, 172] as [number, number, number],
  vehicles: [[226, 226, 220], [208, 208, 204], [196, 70, 58], [70, 92, 148], [232, 204, 96], [64, 64, 70]] as [number, number, number][],
};
