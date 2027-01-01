/**
 * Building materials, roof forms, and ridge lines (DESIGN.md 10.3). Wall and roof tones come from the classes the
 * pipeline gives each building (pipeline/materials.py; `surfaceArrays` below); the window pattern and the roof form
 * (pitched or flat) are computed at load from kind, start year, height, and footprint. Nothing here changes a
 * footprint, a height, or a date; it only decides how surfaces are toned.
 *
 * Per building the shader gets three floats (`buildingLook`):
 *   x  code = ((material * 4 + roofClass) * 2 + modelBit) + 64 * riseQuarters, where riseQuarters is the rise from a
 *      sourced construction start to completion, in quarter years (0: the building rises over the data filter's
 *      1.5-year soft edge instead; DESIGN.md 10.1)
 *   y  angle of the ridge's normal (radians, x east, y north)
 *   z  ridge offset: dot(normal, centroid), metres in scene offsets
 * A pitched roof is split along the line dot(normal, p) = offset.
 */
import { carriesPlant, KINDS, ROOFTOP_MAX_SHARE } from './roof_frame';
import { frontOf, LOCAL_M, rowOf, type RGB, type RowFronts } from './fronts';
import { rowCorners } from './rows';
import type { LayerData } from '../../load';
import { FORM, isMeasured, isPiece, ROOF_N, roofOf, wholeRings, type Wholes } from '../measured';

export const MATERIAL = { brick: 0, lightMasonry: 1, stone: 2, commercialMasonry: 3, curtainWall: 4, shed: 5, precast: 6 } as const;
export type Material = (typeof MATERIAL)[keyof typeof MATERIAL];
/** `surf` byte 0, bit 6: a building drawn with plain walls, no rule-drawn windows (places of worship and stadiums;
 *  pipeline/plain_walls.py). Its pattern code is PLAIN_PATTERN, which the shader draws as the wall tone alone. */
export const PLAIN_BIT = 64;
export const PLAIN_PATTERN = 7;
/** `surf` byte 0, bit 7: a house or flat building with a shop on the ground floor (pipeline/shop_below.py). It takes the
 *  commercial front's pattern (shop window, sign band) on its own wall tone. Illustrative detail (DESIGN.md 10.3). */
export const SHOP_BIT = 128;
export const ROOF = { pitched: 0, tar: 1, membrane: 2 } as const;
export type RoofClass = (typeof ROOF)[keyof typeof ROOF];

// kind ids (pipeline/kinds.py)
const K = { unknown: 0, row: 1, detached: 2, apartment: 3, commercial: 4, industrial: 5, institutional: 6, tower: 7, ghost: 8 };

/** The share of the window, door, and shopfront pattern's contrast on a building the shader draws in its plain tone. # heuristic */
export const MODEL_WINDOWS = 0.35;

/** Wall tones by window-pattern material, sRGB: the tone of a bundle without classes, and the reference for the
 *  figure-and-ground test (the tones drawn are WALL_TONES below). */
export const WALL: Record<Material, [number, number, number]> = {
  0: [168, 84, 62],    // brick
  1: [196, 130, 96],   // light masonry
  2: [150, 150, 140],  // stone
  3: [158, 140, 120],  // commercial masonry
  4: [124, 140, 158],  // curtain wall
  5: [160, 140, 90],   // shed
  6: [150, 148, 140],  // precast and concrete
};

/** The window pattern a wall class implies, where it implies one: postwar tall fronts are classed glass, precast, or
 *  masonry by the pipeline (config.TOWER_FRONT_SHARES), and the pattern follows the class. Otherwise -1. */
export function patternOfWallClass(wallClass: number): Material | -1 {
  switch (wallClass) {
    case 11: return MATERIAL.curtainWall;
    case 13: case 14: return MATERIAL.precast;   // brick and panel: the panel storeys' punched or ribbon windows
    case 10: return MATERIAL.commercialMasonry;
    default: return -1;
  }
}

/** Rows and houses of these kinds built before this year (and no taller than ROOF_PITCHED_MAX_M) have pitched
 *  roofs. # heuristic: the Rowhouse Manual (Philadelphia City Planning Commission, 2008) gives the colonial and early
 *  19th-century house a gable roof with its ridge parallel to the front (p. 6) and calls most rowhouse roofs flat
 *  (p. 16), but gives no year for the change. The Historical Commission's district inventories date it: gables are
 *  common on surviving houses built before 1830 and rare after.
 *  Set to 1830 on 14 November 2026 (DESIGN.md 10.3). */
export const ROOF_PITCHED_UNTIL = 1830;
export const ROOF_PITCHED_MAX_M = 15;
/** Commercial and tower buildings at least this tall, started from CURTAIN_FROM, are curtain wall. # heuristic */
export const CURTAIN_MIN_M = 25;
export const CURTAIN_FROM = 1950;
/** A building flagged a shop has a shop window and sign band (the sign's top at 3.9 m) where it is taller than this (m), and an unflagged
 *  commercial one over SHOP_COMMERCIAL_M: by the City's height, as every class of its walls is, whatever its roof measures. The shaders draw
 *  them on walls over SHOP_MIN_TOP_M, which have the room. # heuristic: the sign band's top and a little over. */
export const SHOP_MIN_TOP_M = 4.0, SHOP_COMMERCIAL_M = 6;
/** Flat roofs from this year are membrane and gravel; before it, tar and tin. # heuristic */
export const MEMBRANE_FROM = 1950;

/** An industrial building begun before LOFT_UNTIL, at least LOFT_MIN_M tall, and no wider than LOFT_MAX_M2 is a loft: a
 *  brick or concrete factory or warehouse of several floors, with windows. It takes the pattern of MATERIAL.stone (its high
 *  floors, piers, and wide windows; the wall keeps its own class and tone), since the commercial one adds a shopfront. Any
 *  other is a shed, drawn blank.
 *  # heuristic: LOFT_UNTIL is the pipeline's SHED_FROM (config.py), the height is about three storeys, and the footprint
 *  leaves out the piers' and railroads' long one-floor sheds. */
export const LOFT_UNTIL = 1945, LOFT_MIN_M = 11, LOFT_MAX_M2 = 12_500;

/** `footprint`: its area in square metres, asked for only of an industrial building. */
export function materialOf(kind: number, start: number, height: number, footprint = 0): Material {
  switch (kind) {
    case K.detached: return MATERIAL.lightMasonry;
    case K.institutional: return MATERIAL.stone;
    case K.industrial:
      return start < LOFT_UNTIL && height >= LOFT_MIN_M && footprint <= LOFT_MAX_M2 ? MATERIAL.stone : MATERIAL.shed;
    case K.commercial: case K.tower:
      return start >= CURTAIN_FROM && height >= CURTAIN_MIN_M ? MATERIAL.curtainWall : MATERIAL.commercialMasonry;
    default: return MATERIAL.brick;   // row, apartment, unknown, ghost
  }
}

export function roofClassOf(kind: number, start: number, height: number): RoofClass {
  if (kind === K.detached) return ROOF.pitched;
  const house = kind === K.row || kind === K.apartment || kind === K.unknown || kind === K.ghost;
  if (house && start < ROOF_PITCHED_UNTIL && height <= ROOF_PITCHED_MAX_M) return ROOF.pitched;
  if (kind === K.tower || start >= MEMBRANE_FROM) return ROOF.membrane;
  return ROOF.tar;
}

/**
 * The ridge of a footprint ring (flat XY array, closed or not): the line through its centroid, along the footprint's
 * short axis for a row (parallel to the street front) or its long axis otherwise. Returns [normal angle, offset].
 */
export function ridgeOf(xy: ArrayLike<number>, start: number, end: number, alongShortAxis: boolean): [number, number] {
  const n = end - start;
  let cx = 0, cy = 0;
  for (let v = start; v < end; v++) { cx += xy[v * 2]; cy += xy[v * 2 + 1]; }
  cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let v = start; v < end; v++) {
    const dx = xy[v * 2] - cx, dy = xy[v * 2 + 1] - cy;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const major = 0.5 * Math.atan2(2 * sxy, sxx - syy);   // direction of the long axis
  // the ridge runs along the short axis for a row, so its normal is the long axis; and the other way round
  const normal = alongShortAxis ? major : major + Math.PI / 2;
  return [normal, Math.cos(normal) * cx + Math.sin(normal) * cy];
}

/** Added to a row's ridge angle to flag it as a row (cos and sin are unchanged); the shader tests angle > 8. */
export const ROW_FLAG = 4 * Math.PI;

export interface Groups {
  /** Per polygon: the first polygon of its building (itself unless it continues the one before; bundle `cont`). */
  rep: Uint32Array;
  /** Per polygon: the tallest height among its building's polygons, for rules that class a building by height. */
  top: Float32Array;
  /** Per polygon: 1 where its building is a tower split into parts by its LiDAR (`cont` 2), or in measured pieces. */
  split: Uint8Array;
  /** Per polygon: the point its building's tones are hashed from: its first polygon's first vertex, or for a split
   *  building its whole footprint's (bundle meta `anchors`), so splitting changes its shape and not its tones. */
  hx: Float32Array;
  hy: Float32Array;
  /** A split building's whole footprint ring (flat x, y), by its first polygon, for its ridge. */
  whole: { get(i: number): Float32Array | undefined };
}
const groupCache = new WeakMap<LayerData, Groups>();
/** The buildings of a layer whose bundle marks parts with `cont` (pipeline/export.py split_towers). A building split
 *  into parts is one building: its parts share its tones, hashes, and classes, and each keeps its own height. */
export function groupsOf(d: LayerData): Groups {
  const hit = groupCache.get(d);
  if (hit) return hit;
  const n = d.count, cont = d.arrays.cont as Uint8Array | undefined, height = d.arrays.height as Float32Array;
  const rep = new Uint32Array(n), top = new Float32Array(n), split = new Uint8Array(n);
  for (let i = 0; i < n; i++) rep[i] = i > 0 && cont && cont[i] ? rep[i - 1] : i;
  for (let i = 0; i < n; i++) top[rep[i]] = Math.max(top[rep[i]], height[i]);
  for (let i = 0; i < n; i++) if (cont && cont[i] === 2) split[rep[i]] = 1;
  for (let i = 0; i < n; i++) { top[i] = top[rep[i]]; split[i] = split[rep[i]]; }
  const pos = d.arrays.positions as Float32Array, si = d.arrays.startIndices as Uint32Array;
  const hx = new Float32Array(n), hy = new Float32Array(n);
  const own = new Map<number, Float32Array>(), cut = d.meta?.wholes as Wholes | undefined, roof = roofOf(d);
  for (const [j, ring] of (d.meta?.anchors as [number, number[]][] | undefined) ?? []) own.set(j, Float32Array.from(ring));
  // the outline of a building cut into measured pieces, found by its first ring
  const at = cut ? new Int32Array(n).fill(-1) : null;
  cut?.of.forEach((i, k) => { at![i] = k; });
  let rings: Float32Array | null = null;   // made when first asked for
  const whole = { get: (i: number): Float32Array | undefined => {
    const k = at ? at[i] : -1;
    if (k < 0 || !cut!.d.length) return own.get(i);
    rings ??= wholeRings(cut!);
    return own.get(i) ?? rings.subarray(cut!.from[k] * 2, cut!.from[k + 1] * 2);
  } };
  for (let i = 0; i < n; i++) {
    const r = rep[i], w = own.size ? own.get(r) : undefined, k = at ? at[r] : -1;
    hx[i] = w ? w[0] : k >= 0 ? cut!.first[k * 2] : pos[si[r] * 2];
    hy[i] = w ? w[1] : k >= 0 ? cut!.first[k * 2 + 1] : pos[si[r] * 2 + 1];
  }
  // a building whose roof is measured keeps the classes of its whole height, and takes no structures by rule unless it is one flat roof
  if (roof) for (let i = 0; i < n; i++) if (isMeasured(roof, i)) { top[i] = roof[i * ROOF_N] / 100; if (roof[i * ROOF_N + 1] !== FORM.flat) split[i] = 1; }
  const out = { rep, top, split, hx, hy, whole };
  groupCache.set(d, out);
  return out;
}

/** The area of a footprint ring (flat XY array), in the array's square units. */
export function areaOf(xy: ArrayLike<number>, a: number, b: number): number {
  let s = 0;
  for (let v = a, w = b - 1; v < b; w = v++) s += (xy[w * 2] - xy[a * 2]) * (xy[v * 2 + 1] - xy[a * 2 + 1]) - (xy[v * 2] - xy[a * 2]) * (xy[w * 2 + 1] - xy[a * 2 + 1]);
  return Math.abs(s) / 2;
}

/** Per-building [code, ridge normal angle, ridge offset] for the shader, and wall colours when built (RGBA). */
export function buildingLookArrays(d: LayerData): { look: Float32Array; color: Uint8Array } {
  const kind = d.arrays.kind as Uint8Array, tier = d.arrays.tier as Uint8Array;
  const start = d.arrays.start as Float32Array, height = d.arrays.height as Float32Array;
  const rise = d.arrays.rise as Float32Array | undefined;
  const pos = d.arrays.positions as Float32Array, si = d.arrays.startIndices as Uint32Array;
  const surf = d.arrays.surf as Uint8Array | undefined;
  const { rep, top, whole, split } = groupsOf(d), measured = roofOf(d);
  const look = new Float32Array(d.count * 3), color = new Uint8Array(d.count * 4);
  // a building cut into measured pieces is a shed or not by its whole outline
  const outlineArea = (i: number): number => { const w = isMeasured(measured, i) ? whole.get(rep[i]) : undefined; return w ? areaOf(w, 0, w.length / 2) : areaOf(pos, si[i], si[i + 1]); };
  for (let i = 0; i < d.count; i++) {
    const byClass = surf ? patternOfWallClass(surf[i * 3] & 15) : -1;
    const plain = surf ? (surf[i * 3] & PLAIN_BIT) !== 0 : false;
    const shop = surf ? (surf[i * 3] & SHOP_BIT) !== 0 : false;
    const m = plain ? PLAIN_PATTERN : byClass >= 0 ? byClass : materialOf(kind[i], start[i], top[i], kind[i] === K.industrial ? outlineArea(i) : 0);
    // a shop below keeps its house's windows above; the shader adds the shop window and sign band to the ground floor
    // so does a commercial front of some height; the shaders draw either only where the wall has room for it (SHOP_MIN_TOP_M)
    const cityHeight = isMeasured(measured, i) ? measured![i * ROOF_N] / 100 : height[i];
    let front = cityHeight;
    // plant on a low roof stands within the City's height, so the walls are drawn that much lower (rooftops.ts)
    if (m === MATERIAL.commercialMasonry && front > SHOP_COMMERCIAL_M && front * (1 - ROOFTOP_MAX_SHARE) <= SHOP_COMMERCIAL_M && tier[i] === 0 && KINDS.has(kind[i])
      && (isMeasured(measured, i) || !split[i]) && roofClassOf(kind[i], start[i], cityHeight) !== ROOF.pitched) {
      const w = isMeasured(measured, i) ? whole.get(rep[i]) : undefined;
      if (w ? carriesPlant(w, 0, w.length / 2) : carriesPlant(pos, si[i], si[i + 1])) front *= 1 - ROOFTOP_MAX_SHARE;
    }
    const shopBit = (shop && !plain && cityHeight > SHOP_MIN_TOP_M) || (m === MATERIAL.commercialMasonry && front > SHOP_COMMERCIAL_M) ? 1 : 0;
    let roof: number = roofClassOf(kind[i], start[i], top[i]);
    if (roof === ROOF.pitched && isMeasured(measured, i) && measured![i * ROOF_N + 1] === FORM.flat) roof = ROOF.tar;   // measured flat: no ridge painted on it
    // a part takes its building's ridge, so its roof and wall coordinates and its seed (buildings.ts) are the building's
    const r = rep[i], w = whole.get(r);
    const [angle, offset] = w ? ridgeOf(w, 0, w.length / 2, kind[r] !== K.detached)
      : ridgeOf(pos, si[r], si[r + 1], kind[r] !== K.detached);
    const riseQ = rise && rise[i] > 0 ? Math.max(1, Math.round((start[i] - rise[i]) * 4)) : 0;
    look[i * 3] = (m * 4 + roof) * 2 + shopBit + 64 * riseQ;   // bit 0: a shop below (shop window and sign band on the ground floor)
    // rows are flagged by adding 4 pi to the angle (cos and sin are unchanged): their side walls, along the long axis,
    // are party walls and take no windows
    look[i * 3 + 1] = kind[i] === K.row ? angle + ROW_FLAG : angle;
    look[i * 3 + 2] = offset;
  }
  return { look, color: surfaceArrays(d).color };
}

// ---------------------------------------------------------------------------------------------------------------------
// Wall and roof classes (pipeline/materials.py; DESIGN.md 10.3). The pipeline gives each building a wall class and a
// roof class for the year it was built, the class each has today where today's surface is a later one, and the year
// from which the later surfaces apply, packed in three bytes (`surf`). Here each class becomes a tone, one of a few
// variants picked by a hash of the building's position, so a row reads as houses and not as a slab.
// ---------------------------------------------------------------------------------------------------------------------

/** Wall classes (pipeline/materials.py WALL). */
export const WALL_CLASS = {
  brick_early: 0, brick_pressed: 1, brick_buff: 2, brick_modern: 3, brownstone: 4, stone_schist: 5, stone_light: 6, frame: 7,
  stucco: 8, siding: 9, commercial_masonry: 10, curtain_wall: 11, shed: 12, precast: 13, brick_and_panel: 14,
} as const;
/** Roof classes (pipeline/materials.py ROOF). */
export const ROOF_CLASS = {
  wood_shingle: 0, slate: 1, tin: 2, tar: 3, asphalt_shingle: 4, membrane_dark: 5, reflective: 6, gravel: 7,
} as const;
/** The kinds of later wall surface packed beside the wall class (pipeline/materials.py LATER_WALL). */
const LATER_WALL = [-1, WALL_CLASS.siding, WALL_CLASS.stucco];

/**
 * Wall tones by class, sRGB; a building takes one variant by hash. # heuristic: starting values, tuned on stills.
 * The pale classes (weatherboard, stucco, siding, light stone, light brick) are held darker than the darkest land
 * tone, so that every land tone stays lighter than every wall tone (DESIGN.md 10.1; app/test/contrast.test.ts).
 */
export const WALL_TONES: Record<number, RGB[]> = {
  // brick by house: brown reds, plum, orange, salmon, and tan, held under full red, since the sun's light adds to it. Paint and
  // stucco over brick are fronts.ts
  0: [[152, 80, 64], [160, 91, 72], [138, 73, 62], [160, 104, 84], [144, 89, 75]],   // hand-made brick: darker, uneven
  1: [[158, 80, 62], [165, 93, 72], [145, 73, 60], [158, 88, 74], [146, 86, 74], [168, 104, 82], [135, 73, 64], [164, 81, 58], [152, 98, 80]],   // pressed brick
  2: [[160, 143, 116], [152, 132, 108], [160, 147, 124], [148, 120, 100]],   // buff and light face brick
  3: [[156, 86, 67], [165, 97, 75], [142, 79, 66], [170, 108, 82], [148, 94, 78], [136, 77, 66], [164, 120, 92], [160, 79, 59]],   // twentieth-century brick
  4: [[110, 82, 68], [120, 88, 70], [100, 76, 66]],                         // brownstone
  5: [[136, 134, 126], [146, 140, 128], [122, 122, 118]],                   // Wissahickon schist
  6: [[150, 149, 142], [146, 146, 142], [152, 149, 138]],                   // marble, limestone, granite
  7: [[152, 148, 134], [150, 142, 120], [142, 148, 144], [154, 150, 140], [140, 128, 106]],   // painted weatherboard
  8: [[150, 144, 130], [144, 140, 130], [152, 146, 132], [138, 134, 126]],  // stucco
  9: [[150, 150, 146], [142, 148, 152], [150, 146, 132], [140, 146, 138]],  // aluminium and vinyl siding
  // commercial masonry: limestone, buff brick, warm grey, cream terra cotta, brown brick, and pink granite
  10: [[152, 148, 140], [156, 146, 128], [146, 141, 133], [155, 149, 136], [136, 114, 100], [148, 132, 124], [153, 142, 127]],
  // curtain wall: the tint of the glass itself (blue, green, bronze, grey, silver); the shader adds what it reflects
  11: [[96, 120, 146], [92, 124, 120], [118, 104, 88], [112, 118, 126], [128, 140, 152], [78, 104, 134]],
  12: [[160, 140, 90], [150, 148, 140], [140, 136, 128]],                   // shed
  13: [[150, 148, 140], [142, 140, 134], [156, 150, 138], [138, 136, 132]], // precast panels and exposed concrete
  // brick and panel: fibre-cement and metal panel over a brick base, which
  // reads as the panel at the city view's zooms: charcoal, mid grey, warm grey, and a muted brick-red panel
  14: [[104, 104, 106], [134, 132, 128], [146, 138, 124], [140, 100, 86]],
};
/** Brick on a building of TALL_BRICK_M and more: browner and paler than a house's, as the tall blocks' face brick is.
 *  # heuristic, by eye against photographs of Center City. */
const TALL_BRICK_M = 25, TALL_BRICK: RGB[] = [[134, 104, 90], [126, 98, 86], [146, 122, 104], [138, 100, 86], [148, 132, 114]];
/** Commercial masonry of that height: limestone, granite, marble, and buff brick or terra cotta, and none of the class's
 *  browns, which on a tower read as brick. # heuristic, by the same photographs. Walls of this height never stand
 *  against open country, so the pale classes are drawn pale on them, up to TALL_MAX_LUM (DESIGN.md 10.1). */
const TALL_STONE: RGB[] = [[186, 183, 175], [184, 176, 160], [164, 161, 155], [188, 181, 164], [178, 164, 140], [172, 167, 157]];
/** The other pale classes at that height, by class: light stone, stucco, siding (as metal panel), and precast concrete.
 *  # heuristic, as TALL_STONE. */
const TALL_PALE: Record<number, RGB[]> = {
  [WALL_CLASS.stone_light]: TALL_STONE,
  [WALL_CLASS.stucco]: [[180, 174, 160], [170, 166, 156], [184, 176, 160]],
  [WALL_CLASS.siding]: [[176, 176, 172], [164, 170, 174], [178, 174, 162]],
  [WALL_CLASS.commercial_masonry]: TALL_STONE,
  [WALL_CLASS.precast]: [[180, 177, 168], [168, 165, 157], [184, 176, 162], [158, 156, 150]],
};
/** Every tone a wall of TALL_BRICK_M and more can take in place of its class's, and the lightest it may be. */
export const TALL_TONES: RGB[] = [...TALL_BRICK, ...Object.values(TALL_PALE).flat()], TALL_FROM_M = TALL_BRICK_M, TALL_MAX_LUM = 184;
/** Houses built together look alike: a row's houses (rows.ts) take one brick and shade, a little darker than its tone by up to
 *  ROW_JITTER; what has been done to single fronts since is fronts.ts. # heuristic, by eye against street photographs of
 *  South Philadelphia; no count of matching fronts was found. */
export const ROW_JITTER = 0.07;
/** A house of a row takes the brick class of the house that names the row, where the two were built within this many years:
 *  the pipeline draws the class (red or buff) house by house, by its share of the year's houses, and a row was built of one brick.
 *  The shares over the city stay the pipeline's. # heuristic; the assessor's years are too loose for a closer match. */
export const ROW_YEARS = 40;
/** Rows went up a few streets at a time, by one builder: BUILDER_TONE of the rows round one of a scatter of points, about
 *  BUILDER_M apart, take that builder's brick, and the rest their own. So brick still differs from the air, where a house
 *  or a row is too small to tell apart. # heuristic, by eye; no map of builders was found. */
export const BUILDER_TONE = 0.7, BUILDER_M = 170;
/** The classes that take a shade of their own: brick, and commercial masonry. */
const SHADED = new Set<number>([WALL_CLASS.brick_early, WALL_CLASS.brick_pressed, WALL_CLASS.brick_buff, WALL_CLASS.brick_modern, WALL_CLASS.commercial_masonry]);
const lum709 = (c: ArrayLike<number>): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** The luminance of the lightest wall class tone (glass aside, which is a tint): a surveyed colour is drawn no lighter
 */
export const WALL_TONE_MAX_LUM = Math.max(...Object.entries(WALL_TONES).filter(([k]) => Number(k) !== 11).flatMap(([, t]) => t.map(lum709)));
/**
 * A surveyed wall colour as it is drawn (pipeline/materials.py sourced_tones): its hue and saturation kept, scaled down where it is lighter than the lightest wall class tone, so a
 * pale paint reads as pale as the scene's pale walls and no lighter, and every wall stays darker than every land tone
 * (DESIGN.md 10.1, figure and ground). A surveyed colour is evidence for its one building, not detail drawn by rule,
 * so it is drawn with illustrative detail on and off.
 */
export function surveyedTone(rgb: ArrayLike<number>): RGB {
  const l = lum709(rgb), k = l > WALL_TONE_MAX_LUM ? WALL_TONE_MAX_LUM / l : 1;
  return [Math.round(rgb[0] * k), Math.round(rgb[1] * k), Math.round(rgb[2] * k)];
}
/** A painted base's height is carried in steps of this (m) in the spare alpha byte of `roofB` (1 to BASE_CODE_MAX;
 *  255 is the model flag), and drawn on the walls coded for it (look/buildings.ts). */
export const BASE_STEP_M = 0.05;
export const BASE_CODE_MAX = 200;

/** Roof tones by class, sRGB. # heuristic; the reflective and membrane tones follow the measured roofs of
 *  reports/ortho_roofs.md (most non-white roofs read mid-grey, not black). White and coated roofs are held about 15%
 *  below their measured brightness so that the rowhouse districts still read as brick from the home camera; their
 *  share is as measured. */
export const ROOF_TONES: Record<number, RGB[]> = {
  0: [[128, 112, 92], [116, 104, 90], [136, 120, 100]],                     // wood shingle, weathered
  1: [[84, 88, 98], [92, 94, 102], [76, 80, 90]],                           // slate
  2: [[124, 78, 64], [112, 116, 118], [132, 86, 70], [98, 104, 106]],       // painted tin: red oxide and grey
  3: [[82, 78, 76], [94, 90, 86], [72, 70, 70]],                            // tar and gravel
  4: [[112, 106, 100], [90, 86, 84], [128, 116, 104]],                      // asphalt shingle
  5: [[96, 96, 100], [112, 112, 114], [84, 84, 88]],                        // membrane, weathered
  6: [[180, 182, 182], [160, 163, 167], [192, 192, 189], [145, 150, 155]],  // white membrane, aluminium coating
  7: [[150, 146, 138], [136, 134, 128]],                                    // ballast
};
/** The variant of a roof class for a measured tone band (1 darker, 2 middle, 3 lighter third of the measured roofs of
 *  that class; pipeline/materials.py ortho_classes): the class's variants ranked by brightness, darkest for band 1,
 *  lightest for band 3. */
const rankedTones = new Map<number, RGB[]>();
export function roofToneByBand(cls: number, band: number): RGB {
  const tones = ROOF_TONES[cls];
  if (!tones || !tones.length) return [150, 140, 130];
  let ranked = rankedTones.get(cls);
  if (!ranked) rankedTones.set(cls, ranked = [...tones].sort((a, b) => (0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]) - (0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2])));
  return ranked[Math.round(((Math.min(3, Math.max(1, band)) - 1) / 2) * (ranked.length - 1))];
}
/** Year bytes in the bundle count from here (pipeline/config.py REFACE_YEAR0). */
export const SURF_YEAR0 = 1800;

/** The classes of a building in a bundle without `surf`: by kind, start year, and height, as before the pipeline
 *  classed them. Only older bundles take this path. */
function eraClasses(kind: number, start: number, height: number): [number, number] {
  const m = materialOf(kind, start, height);
  const wall = m === MATERIAL.stone ? WALL_CLASS.stone_light : m === MATERIAL.commercialMasonry ? WALL_CLASS.commercial_masonry
    : m === MATERIAL.curtainWall ? WALL_CLASS.curtain_wall : m === MATERIAL.shed ? WALL_CLASS.shed
    : m === MATERIAL.lightMasonry ? WALL_CLASS.brick_buff
    : start < 1850 ? WALL_CLASS.brick_early : start < 1940 ? WALL_CLASS.brick_pressed : WALL_CLASS.brick_modern;
  const r = roofClassOf(kind, start, height);
  const roof = r === ROOF.pitched ? (start < 1800 ? ROOF_CLASS.wood_shingle : ROOF_CLASS.slate) : r === ROOF.tar ? ROOF_CLASS.tar : ROOF_CLASS.membrane_dark;
  return [wall, roof];
}

/** A stable [0, 1) per building from the first vertex of its footprint. */
function hash01(x: number, y: number, salt: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}
/** Many hashes [0, 1) from one, by a salt: whole-number steps, far quicker than a sine for each. */
const hashes = (h: number): ((salt: number) => number) => {
  const a = Math.floor(h * 4294967296) | 0;
  return salt => { let x = Math.imul(a ^ Math.imul(salt, 0x9e3779b1), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
};
/** The point of the scatter nearest (x, y): one in each square of BUILDER_M, anywhere in it, so its edges follow no grid.
 *  `seen` keeps the points already worked out, for a caller that asks for many places. */
export function builderOf(x: number, y: number, seen: Map<number, [number, number]> = new Map()): [number, number] {
  const a = Math.floor(x / BUILDER_M), b = Math.floor(y / BUILDER_M);
  let best = Infinity, at: [number, number] = [x, y];
  for (let p = a - 1; p <= a + 1; p++) for (let q = b - 1; q <= b + 1; q++) {
    const key = p * 65536 + q;
    let c = seen.get(key);
    if (!c) seen.set(key, c = [(p + hash01(p, q, 11)) * BUILDER_M, (q + hash01(p, q, 12)) * BUILDER_M]);
    const m = (c[0] - x) ** 2 + (c[1] - y) ** 2;
    if (m < best) { best = m; at = c; }
  }
  return at;
}
const pick = (tones: RGB[] | undefined, u: number): RGB => (tones && tones.length ? tones[Math.min(tones.length - 1, Math.floor(u * tones.length))] : [150, 140, 130]);

export interface SurfaceArrays {
  /** Wall tone when built (RGBA), the layer's fill colour. */
  color: Uint8Array;
  /** Wall tone today (RGB) and the year byte of the change (A); with no year and a finish or base in `roofB`, that finish's tone. */
  wall: Uint8Array;
  /** Roof tone when built (RGB; A unused). */
  roofA: Uint8Array;
  /** Roof tone today (RGB), and what the front carries (A: 0 nothing, to BASE_CODE_MAX a surveyed base, FINISH a finish by rule). */
  roofB: Uint8Array;
}

const surfaceCache = new WeakMap<LayerData, SurfaceArrays>();
const flatSurfaceCache = new WeakMap<LayerData, SurfaceArrays>();
/** Per-building tones from the bundle's classes (`surf`), or from kind and date in a bundle without them. */
export function surfaceArrays(d: LayerData, byRule = true): SurfaceArrays {
  const cache = byRule ? surfaceCache : flatSurfaceCache;
  const hit = cache.get(d);
  if (hit) return hit;
  // With illustrative detail off (byRule false; DESIGN.md 2 rule 8, 10.1), a building takes the first tone of the class
  // its kind, date, and height give, and no later surface: flat tones by kind, with nothing drawn by hash or share.
  const surf = byRule ? (d.arrays.surf as Uint8Array | undefined) : undefined;
  const kind = d.arrays.kind as Uint8Array;
  const start = d.arrays.start as Float32Array, height = d.arrays.height as Float32Array;
  const pos = d.arrays.positions as Float32Array, si = d.arrays.startIndices as Uint32Array;
  const n = d.count;
  const { top, hx, hy, whole } = groupsOf(d);
  const color = new Uint8Array(n * 4), wall = new Uint8Array(n * 4), roofA = new Uint8Array(n * 4), roofB = new Uint8Array(n * 4);
  const rowHouse = (i: number): boolean => top[i] < TALL_BRICK_M && kind[i] <= 3 && kind[i] !== 2;
  // a building in measured pieces stands in its row once, by its whole outline, so its row is the one it has undivided
  const measured = roofOf(d);
  const row = byRule ? rowCorners(d, i => rowHouse(i) && !isPiece(d, measured, i), hx, hy, i => (isMeasured(measured, i) ? whole.get(i) : undefined)) : null;
  if (row && measured) for (let i = 1; i < n; i++) if (isPiece(d, measured, i)) { row.x[i] = row.x[i - 1]; row.y[i] = row.y[i - 1]; row.of[i] = row.of[i - 1]; }
  const put = (to: Uint8Array, i: number, t: RGB, a: number): void => { const o = i * 4; to[o] = t[0]; to[o + 1] = t[1]; to[o + 2] = t[2]; to[o + 3] = a; };
  const bricks = new Set<number>([WALL_CLASS.brick_early, WALL_CLASS.brick_pressed, WALL_CLASS.brick_buff, WALL_CLASS.brick_modern]);
  // the recorded share of siding and stucco among the row houses of each square of LOCAL_M (fronts.ts)
  const local = new Float32Array(surf ? n : 0), rowTones = new Map<number, { a: RGB; k: RGB; fronts: RowFronts | null }>();
  let lastKey = -1, lastTone: { a: RGB; k: RGB; fronts: RowFronts | null } | undefined;   // neighbours in the file mostly stand in one row
  if (surf) {
    const cells = new Map<number, number>(), of = new Int32Array(n).fill(-1), all: number[] = [], clad: number[] = [];
    let last = NaN, at = -1;   // neighbours in the file mostly stand in one square
    for (let i = 0; i < n; i++) if (rowHouse(i)) {
      const key = Math.floor(hx[i] / LOCAL_M) * 65536 + Math.floor(hy[i] / LOCAL_M), b = surf[i * 3];
      if (key !== last) { last = key; at = cells.get(key) ?? -1; if (at < 0) { cells.set(key, at = all.length); all.push(0); clad.push(0); } }
      of[i] = at; all[at]++;
      if (((b >> 4) & 3) > 0 || (b & 15) === WALL_CLASS.siding || (b & 15) === WALL_CLASS.stucco) clad[at]++;
    }
    for (let i = 0; i < n; i++) if (of[i] >= 0 && all[of[i]] >= 20) local[i] = clad[of[i]] / all[of[i]];   // too few to tell from: none
  }
  const isBrick = (w: number): boolean => w === WALL_CLASS.brick_pressed || w === WALL_CLASS.brick_modern;
  const builders = new Map<number, [number, number]>();
  for (let i = 0; i < n; i++) {
    let w0: number, w1: number, r0: number, r1: number, year = 0, tone = 0;
    if (surf) {
      const b0 = surf[i * 3], b1 = surf[i * 3 + 1];
      w0 = b0 & 15; const later = (b0 >> 4) & 3; w1 = later > 0 ? LATER_WALL[later] : w0;
      // plain walls (PLAIN_BIT): a glass class's tone is the glass's tint, its reflections drawn by the pattern, so a
      // plain building classed glass takes exposed concrete's tones
      if (b0 & PLAIN_BIT) { if (w0 === WALL_CLASS.curtain_wall) w0 = WALL_CLASS.precast; if (w1 === WALL_CLASS.curtain_wall) w1 = WALL_CLASS.precast; }
      r0 = b1 & 7; r1 = (b1 >> 3) & 7; tone = b1 >> 6; year = surf[i * 3 + 2];
    } else {
      [w0, r0] = eraClasses(kind[i], start[i], top[i]); w1 = w0; r1 = r0;
    }
    // a row's brick is one class (ROW_YEARS)
    if (row && surf && rowHouse(i) && bricks.has(w0)) {
      const r = row.of[i], c = surf[r * 3] & 15;
      if (r !== i && bricks.has(c) && Math.abs(start[r] - start[i]) <= ROW_YEARS) { if (w1 === w0) w1 = c; w0 = c; }
    }
    let finish = 0;
    const x = hx[i], y = hy[i];   // a part takes its building's hash
    const u = byRule && !(w1 === w0 && rowHouse(i)) ? hash01(x, y, 1) : 0, v = byRule ? hash01(x, y, 2) : 0;   // one hash for both wall states (a row's brick has the row's, below), one for both roof states
    let a = pick(WALL_TONES[w0], u), b = pick(WALL_TONES[w1], u);
    if (byRule) {
      const tall = top[i] >= TALL_BRICK_M;
      if (tall && isBrick(w0)) a = pick(TALL_BRICK, u);
      if (tall && isBrick(w1)) b = pick(TALL_BRICK, u);
      if (tall && TALL_PALE[w0]) a = pick(TALL_PALE[w0], u);
      if (tall && TALL_PALE[w1]) b = pick(TALL_PALE[w1], u);
      // a row's houses share a hash (rows.ts); every other building has its own
      const inRow = rowHouse(i);
      const px = inRow ? row!.x[i] : x, py = inRow ? row!.y[i] : y;
      const same = w1 === w0, darker = (t: RGB, k: RGB): RGB => [Math.round(t[0] * k[0]), Math.round(t[1] * k[1]), Math.round(t[2] * k[2])];
      // a little darker, each channel by itself (a tall building's together, or its stone would take a tint): rows of one tone still differ, and the shader takes a row's paint from
      // it (look/facade.ts fc_row)
      const jitter = (): RGB => { const k0 = 1 - ROW_JITTER * hash01(px, py, 6); return tall ? [k0, k0, k0] : [k0, 1 - ROW_JITTER * hash01(px, py, 7), 1 - ROW_JITTER * hash01(px, py, 8)]; };
      let k: RGB;
      if (inRow) {
        // the row's brick, the same for all its houses of one class, so worked out once
        const r = row!.of[i], key = r * 16 + w0;
        let t = key === lastKey ? lastTone : rowTones.get(key);
        if (!t) {
          const e = hash01(px, py, 9) < BUILDER_TONE ? builderOf(px, py, builders) : null;
          const tone = pick(WALL_TONES[w0], e ? hash01(e[0], e[1], 5) : hash01(px, py, 5)), by = jitter(), made = SHADED.has(w0) ? darker(tone, by) : tone;
          rowTones.set(key, t = { a: made, k: by, fronts: surf && bricks.has(w0) ? rowOf(start[r], made, hashes(hash01(px, py, 13))) : null });
        }
        lastKey = key; lastTone = t;
        a = t.a; k = t.k;
        // what has been done to a brick front since: `wall` carries its tone with no year, as a surveyed base's does (below)
        if (same && t.fronts && !(surf![i * 3] & PLAIN_BIT) && year < 226) {
          const f = frontOf(t.fronts, top[i], local[i], hashes(hash01(x, y, 14)));
          if (f) { b = f.tone; finish = f.code; }
        }
      } else { k = jitter(); if (SHADED.has(w0)) a = darker(a, k); }
      if (!same) { if (SHADED.has(w1)) b = darker(b, k); } else if (!finish) b = a;
    }
    // a roof measured on the orthophotos takes the variant of its class whose brightness matches its measured band;
    // the roof when built takes the same one if it is the same covering
    const rb = tone > 0 ? roofToneByBand(r1, tone) : pick(ROOF_TONES[r1], v);
    const ra = tone > 0 && r0 === r1 ? rb : pick(ROOF_TONES[r0], v);
    put(color, i, a, 255); put(wall, i, b, finish ? 0 : year); put(roofA, i, finish ? rb : ra, 0); put(roofB, i, rb, finish);
  }
  // a wall in a sourced tone (bundle meta `surveyed_walls`; pipeline/materials.py sourced_tones): its wall in its sourced
  // colour, when built and today, with illustrative detail on or off. A painted base rides in the slots of a later
  // surface, which such a building does not have: `wall` carries the base's colour with no
  // year, so the wall never switches to it, and roofA takes today's roof, as the roof no longer switches either; the
  // base's height is in roofB's spare byte (BASE_STEP_M), and the shader paints the base with it (look/buildings.ts).
  for (const [i, r, g, bl, br, bg, bb, bh] of (d.meta?.surveyed_walls ?? []) as number[][]) {
    if (!(i < n)) continue;
    const t = surveyedTone([r, g, bl]);
    color.set([t[0], t[1], t[2], 255], i * 4);
    const code = Math.min(BASE_CODE_MAX, Math.round(bh / BASE_STEP_M));
    if (code > 0) {
      const u = surveyedTone([br, bg, bb]);
      wall.set([u[0], u[1], u[2], 0], i * 4);
      roofA.set(roofB.subarray(i * 4, i * 4 + 3), i * 4);
      roofB[i * 4 + 3] = code;
    } else {
      wall.set([t[0], t[1], t[2]], i * 4);
      roofB[i * 4 + 3] = 0;   // no finish by rule over a surveyed one
    }
  }
  // a dome or crown in a sourced colour (bundle meta `sourced_tops`; pipeline/materials.py): its roof, and its walls where marked, whatever the switch
  for (const [i, r, g, bl, walls] of (d.meta?.sourced_tops ?? []) as number[][]) {
    if (!(i < n)) continue;
    for (const a of walls ? [color, wall, roofA, roofB] : [roofA, roofB]) a.set([r, g, bl], i * 4);
  }
  const out = { color, wall, roofA, roofB };
  cache.set(d, out);
  return out;
}
