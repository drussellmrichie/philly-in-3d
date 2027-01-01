/**
 * Level of detail for distant buildings, on the interactive page only (DESIGN.md 10.1, 14; docs/lod_plan.md).
 *
 * The page is limited by the vertices it submits, by the buildings' shader, and by how many draw calls a frame makes
 * (reports/frame_split.md, reports/lod_split.md). A building far from the camera does not need its full outline, its
 * walls, or that shader: the difference is under a pixel. So each building tile (scene/tiles.ts) is in one of two
 * bands, by the metres a CSS pixel covers at the tile's nearest corner to the camera:
 *
 *   near   today's geometry and shader
 *   far    buildings under TALL_M as flat faces of their outline simplified to SIMPLIFY_M (no walls, no separate
 *          roofs, no shadows), in a shader that does the roof's tone in the vertex stage and nothing in the fragment
 *          stage but the haze
 *
 * Buildings of TALL_M and more keep their full geometry and shader in both bands, so the skyline never changes.
 *
 * Each tile's layer costs the frame its draw calls whatever it holds, so what the far band draws comes in larger
 * pieces than the tiles. The buildings under TALL_M (`low`, simplified) and the others (`tall`, in full) are two sets
 * of the tiled bundle, each ordered into units: the standing buildings of FAR_CELL_TILES by FAR_CELL_TILES tiles are
 * one unit, ordered by the year they appear, and each tile of ended buildings (already that large: live.ts) is one. A
 * unit is one layer:
 *
 *   low    drawn where any of its tiles is far, by FarPolygonLayer: both of its faces in one draw. The buildings of
 *          its tiles that are near are left out in the vertex stage (each vertex carries its tile's slot in the unit,
 *          and the draw a mask of the near slots), since the tile's own layers draw them in full.
 *   tall   drawn wherever the unit is in view, in both bands. The near tiles' own layers leave the tall buildings out
 *          (layers.ts: their filter values put them out of range there).
 *
 * Every polygon drawn is one building's, with its own start, end, and rise, under the same data filter as the near
 * band, and a unit draws only the prefix of its polygons that have appeared by the frame's year (live.ts): nothing is
 * merged, and no building is drawn outside its years. Every per-building value (tones, look values, heights, filter
 * values, the base on the terrain) is the full bundle's, taken by ring (`owner`); only the outline differs.
 *
 * A render does not tile, so none of this reaches a still.
 */
import { ROOF_LIGHT_GLSL, UP_LIGHT } from './look/roof_light';
import type { Layer } from '@deck.gl/core';
import { Model } from '@luma.gl/engine';
import { LIVE_MARGIN, PrefixPolygonLayer, tileFrame } from './live';
import { BuildingExtension, ROOF_PITCH_DEG, ROOF_WARM_MIX, SWITCH_YEARS } from './look/buildings';
import { SURF_YEAR0 } from './look/materials';
import { lookModule } from './look/uniforms';
import { letGo } from '../let_go';
import type { TiledData } from './tiles';
import { isPiece, roofOf, wholeRing, type Wholes } from './measured';

/** A tile is in the far band from this many metres to a CSS pixel with the camera still, and from FAR_MOVING_M while it
 *  moves (scene/motion.ts). # heuristic: a 10 m wall seen at the home view's pitch is under a pixel tall at 8, and up to
 *  about a pixel and a half at 5. */
export const FAR_FROM_M = 8;
export const FAR_MOVING_M = 5;
/** A tile changes band only once its scale is this share past a limit, so a tile at a limit does not flicker. # heuristic */
export const BAND_MARGIN = 0.1;
/** Buildings this tall (m) keep their full geometry in both bands. A building split into parts counts by its tallest
 *  part. # heuristic: about a million vertices citywide, and the skyline is what a far view is read by. */
export const TALL_M = 15;
/** The simplified outline stays within this distance (m) of the footprint (Douglas-Peucker). # heuristic */
export const SIMPLIFY_M = 1;
/** A unit of the sets is this many tiles wide and deep (8 km with 2 km tiles). # heuristic: a layer drawn costs the
 *  frame on the order of 0.1 ms whatever it holds (reports/lod_split.md), and a far view of the city is some 120 tiles;
 *  at 4 it is some 20 units. At most 4: a draw's mask of near tiles has 16 bits. */
export const FAR_CELL_TILES = 4;
/** Far band, mean tone (what the page draws; `?lodtone=face` draws the second face below, for comparing):
 *  a far roof's tone is eased toward its building's wall tone by the share of the building's area on screen its walls
 *  would take, q / (1 + q) with q = tan(pitch) x height / FAR_WALL_DEPTH_M. # heuristic: 12 m is a row house's depth,
 *  whose front and back walls are the ones seen. On stills it is flatter than the walls it stands for
 *  (reports/lod_stills.md, grain). */
export const FAR_WALL_DEPTH_M = 12;
/** Far band: a wall's brightness against the lit wall tone, standing for its windows' mean and its share of shade.
 *  # heuristic, set on stills of the same view with the far band on and off. */
export const FAR_WALL_LIGHT = 0.8;
/** Far band, second face (`?lodtone=face`; about 7 ms slower in the widest views, reports/lod_split.md): each building's outline is drawn once more near the ground in its wall
 *  tone, under the roof, so the strip between the two stands where the facing wall would, and a neighbour's roof hides
 *  it where a neighbour would hide the wall. Lifted this far (m) off the building's base, at
 *  most half its height, so it does not lie in the ground. # heuristic */
export const FAR_FOOT_LIFT_M = 1.5;

/** A unit of a set: its polygons [i0, i1) and vertices [v0, v1), the bundle's tiles it is made of (a vertex's `slot`
 *  is its tile's place in this list), and the last end year of its rings. */
export interface LodUnit { i0: number; i1: number; v0: number; v1: number; tiles: number[]; end?: number }
/** A subset of a tiled bundle's rings with their outlines, in units. */
export interface LodSet {
  count: number;
  startIndices: Uint32Array;
  /** XY per vertex, scene metres. */
  positions: Float32Array;
  /** Per vertex: its ring in the bundle. */
  owner: Uint32Array;
  /** Per vertex: its vertex in the bundle (for the per-vertex wall codes). */
  vfrom: Uint32Array;
  /** Per vertex: its tile's place in its unit's `tiles`. */
  slot: Uint8Array;
  /** Per polygon: the year from which it may be drawn (tiles.ts `live`), rising within each unit. */
  key: Float32Array;
  units: LodUnit[];
  /** Per polygon: its ring in the bundle, and its tile's place (`owner` and `slot` of its vertices). */
  ring: Uint32Array;
  ringSlot: Uint8Array;
  /** Let go of the arrays per vertex (positions, owner, vfrom, slot): worked out again if one is read after all
   *  (`released` is false again from then). */
  release(): void;
  released: boolean;
}
const PER_VERTEX = ['positions', 'owner', 'vfrom', 'slot'] as const;
type PerVertex = Pick<LodSet, (typeof PER_VERTEX)[number]>;
/** Set the per-vertex arrays of a set to getters that work the bundle's sets out again, at the first read of any. (Out
 *  here, not in buildSets: a function made there would keep all of its arrays.) */
function forget(s: LodSet, b: TiledData, which: 'low' | 'tall'): void {
  s.released = true;
  letGo(s.owner, s.vfrom, s.slot);   // not the positions: a layer's data may be a view of them
  const put = (k: string, value: unknown) => Object.defineProperty(s, k, { value, writable: true, enumerable: true, configurable: true });
  for (const k of PER_VERTEX) Object.defineProperty(s, k, { enumerable: true, configurable: true,
    get: () => { const a: PerVertex = buildSets(b)[which]; s.released = false; for (const j of PER_VERTEX) put(j, a[j]); return a[k]; } });
}

/**
 * Douglas-Peucker on the closed ring at vertices [v0, v1) of `pos` (XY pairs; the last vertex repeats the first).
 * Sets `keep` to 1 on the vertices kept. A ring that would be left with fewer than four vertices keeps them all.
 * Returns how many are kept.
 */
export function simplifyRing(pos: ArrayLike<number>, v0: number, v1: number, tol: number, keep: Uint8Array, stack: number[] = []): number {
  const n = v1 - v0, tol2 = tol * tol;
  const whole = () => { keep.fill(1, v0, v1); return n; };
  if (n <= 4) return whole();
  // the ring is cut at its first vertex and the vertex farthest from it
  const ax = pos[v0 * 2], ay = pos[v0 * 2 + 1];
  let far = -1, best = tol2;
  for (let v = v0 + 1; v < v1 - 1; v++) {
    const dx = pos[v * 2] - ax, dy = pos[v * 2 + 1] - ay, d = dx * dx + dy * dy;
    if (d > best) { best = d; far = v; }
  }
  if (far < 0) return whole();
  keep.fill(0, v0, v1);
  keep[v0] = keep[v1 - 1] = keep[far] = 1;
  let kept = 3;
  stack.length = 0;
  stack.push(v0, far, far, v1 - 1);
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!;
    if (b - a < 2) continue;
    const x0 = pos[a * 2], y0 = pos[a * 2 + 1], ex = pos[b * 2] - x0, ey = pos[b * 2 + 1] - y0, len2 = ex * ex + ey * ey;
    let m = -1, worst = tol2;
    for (let v = a + 1; v < b; v++) {
      const px = pos[v * 2] - x0, py = pos[v * 2 + 1] - y0;
      const t = len2 > 0 ? Math.max(0, Math.min(1, (px * ex + py * ey) / len2)) : 0;
      const qx = px - t * ex, qy = py - t * ey, d = qx * qx + qy * qy;
      if (d > worst) { worst = d; m = v; }
    }
    if (m >= 0) { keep[m] = 1; kept++; stack.push(a, m, m, b); }
  }
  return kept < 4 ? whole() : kept;
}

/** The sets of a bundle: `low`, `tall`, and per ring of the bundle whether it is in `tall`. */
export interface LodSets { low: LodSet; tall: LodSet; tallRing: Uint8Array }
const setCache = new WeakMap<object, LodSets>();
/**
 * The two sets the bands draw of a tiled bundle: `low`, the buildings under TALL_M with simplified outlines, and
 * `tall`, the others with their own. Landmark parts (tier 1) are in neither: the tile layers never draw them
 * (layers.ts `hide`). Cached per bundle.
 */
export function lodSets(b: TiledData): LodSets {
  const hit = setCache.get(b);
  if (hit) return hit;
  return remember(b, buildSets(b));
}
function remember(b: TiledData, out: LodSets): LodSets {
  out.low.release = () => forget(out.low, b, 'low');
  out.tall.release = () => forget(out.tall, b, 'tall');
  setCache.set(b, out);
  return out;
}
/** Remember sets made elsewhere (prep.ts), as lodSets would its own. */
export function seedLodSets(b: TiledData, s: { low: Omit<LodSet, 'release' | 'released'>; tall: Omit<LodSet, 'release' | 'released'>; tallRing: Uint8Array }): void {
  const whole = (x: Omit<LodSet, 'release' | 'released'>): LodSet => ({ ...x, release: () => {}, released: false });
  remember(b, { low: whole(s.low), tall: whole(s.tall), tallRing: s.tallRing });
}
function buildSets(b: TiledData): LodSets {
  const n = b.count, si = b.arrays.startIndices as Uint32Array, pos = b.arrays.positions as Float32Array;
  const height = b.arrays.height as Float32Array | undefined, cont = b.arrays.cont as Uint8Array | undefined;
  const tier = b.arrays.tier as Uint8Array | undefined, live = b.live;
  const nv = si[n];
  // a building cut into measured pieces is one outline in the far band, its first ring's, at its roof's mean height (layers.ts farHeights): its
  // steps are under a pixel there. Its vertices follow the bundle's own here
  const cut = b.meta?.wholes as Wholes | undefined, roof = roofOf(b), wholeAt = cut ? new Int32Array(n).fill(-1) : null;
  cut?.of.forEach((i, k) => { wholeAt![i] = k; });
  // 0 low, 1 tall, 2 in neither; a building split into parts (a run of rings, `cont`) is tall when any part is
  const cls = new Uint8Array(n);
  for (let i = 0; i < n;) {
    let j = i + 1, top = height ? height[i] : 0;
    while (j < n && cont && cont[j]) { if (height && height[j] > top) top = height[j]; j++; }
    const c = top >= TALL_M ? 1 : 0;
    for (let k = i; k < j; k++) cls[k] = (tier && tier[k] === 1) || si[k + 1] - si[k] < 4 || (c === 0 && k > i && isPiece(b, roof, k)) ? 2 : c;
    i = j;
  }
  // The units: the standing tiles of each cell of FAR_CELL_TILES by FAR_CELL_TILES tiles together, each other tile
  // (ended rings, or a bundle with no tiles) alone.
  const tiles = b.tiles ?? [{ i0: 0, i1: n, end: undefined as number | undefined, cell: undefined as [number, number] | undefined }];
  const unitTiles: number[][] = [], byCell = new Map<number, number>();
  tiles.forEach((t, k) => {
    let u = -1;
    if (t.cell) {
      const id = Math.floor(t.cell[0] / FAR_CELL_TILES) + 65536 * Math.floor(t.cell[1] / FAR_CELL_TILES);
      u = byCell.get(id) ?? -1;
      if (u < 0) byCell.set(id, u = unitTiles.push([]) - 1);
    } else u = unitTiles.push([]) - 1;
    unitTiles[u].push(k);
  });
  // The bundle's rings unit by unit. A tile's rings are ordered by the year they appear (tiles.ts `live`), so a unit of
  // several tiles is their merge by that year. A building split into parts stays together: its rings share one tile
  // and one year, and a tie goes to the earlier tile.
  const order = new Uint32Array(n), ringSlot = new Uint8Array(n), unitFrom = new Uint32Array(unitTiles.length + 1);
  let o = 0;
  unitTiles.forEach((ks, u) => {
    unitFrom[u] = o;
    if (ks.length === 1) { for (let i = tiles[ks[0]].i0; i < tiles[ks[0]].i1; i++) order[o++] = i; return; }
    const head = ks.map(k => tiles[k].i0);
    for (;;) {
      let best = -1, bk = Infinity;
      for (let s = 0; s < ks.length; s++) {
        if (head[s] >= tiles[ks[s]].i1) continue;
        const key = live ? live[head[s]] : -Infinity;
        if (best < 0 || key < bk) { best = s; bk = key; }
      }
      if (best < 0) break;
      ringSlot[head[best]] = best;
      order[o++] = head[best]++;
    }
  });
  unitFrom[unitTiles.length] = o;
  const keep = new Uint8Array(nv), stack: number[] = [];
  const keepW = cut ? new Uint8Array(cut.from[cut.of.length]) : keep, cutXY = cut ? new Float32Array(keepW.length * 2) : pos;
  cut?.of.forEach((_, k) => { cutXY.set(wholeRing(cut, k), cut.from[k] * 2); });
  const counts = [0, 0], verts = [0, 0];
  for (let i = 0; i < n; i++) {
    const c = cls[i];
    if (c === 2) continue;
    counts[c]++;
    const w = wholeAt && c === 0 ? wholeAt[i] : -1;
    if (w >= 0) verts[0] += simplifyRing(cutXY, cut!.from[w], cut!.from[w + 1], SIMPLIFY_M, keepW, stack);
    else if (c === 0) verts[0] += simplifyRing(pos, si[i], si[i + 1], SIMPLIFY_M, keep, stack);
    else { keep.fill(1, si[i], si[i + 1]); verts[1] += si[i + 1] - si[i]; }
  }
  const make = (c: number): LodSet => {
    const startIndices = new Uint32Array(counts[c] + 1), positions = new Float32Array(verts[c] * 2);
    const owner = new Uint32Array(verts[c]), vfrom = new Uint32Array(verts[c]), slot = new Uint8Array(verts[c]);
    const key = new Float32Array(counts[c]), units: LodUnit[] = [], ring = new Uint32Array(counts[c]), slots = new Uint8Array(counts[c]);
    let p = 0, v = 0;
    unitTiles.forEach((ks, u) => {
      const i0 = p, v0 = v;
      for (let q = unitFrom[u]; q < unitFrom[u + 1]; q++) {
        const i = order[q];
        if (cls[i] !== c) continue;
        const at = wholeAt && c === 0 ? wholeAt[i] : -1, from = at >= 0 ? cut!.from[at] : si[i], to = at >= 0 ? cut!.from[at + 1] : si[i + 1];
        const P = at >= 0 ? cutXY : pos, K = at >= 0 ? keepW : keep;
        for (let w = from; w < to; w++) {
          if (!K[w]) continue;
          positions[v * 2] = P[w * 2]; positions[v * 2 + 1] = P[w * 2 + 1];
          owner[v] = i; vfrom[v] = at >= 0 ? si[i] : w; slot[v] = ringSlot[i]; v++;
        }
        key[p] = live ? live[i] : -Infinity; ring[p] = i; slots[p] = ringSlot[i];
        startIndices[++p] = v;
      }
      let end: number | undefined;
      for (const k of ks) { const e = tiles[k].end; if (e !== undefined && (end === undefined || e > end)) end = e; }
      units.push({ i0, i1: p, v0, v1: v, tiles: ks, end });
    });
    return { count: counts[c], startIndices, positions, owner, vfrom, slot, key, units, ring, ringSlot: slots, release: () => {}, released: false };
  };
  const tallRing = new Uint8Array(n);
  for (let i = 0; i < n; i++) tallRing[i] = cls[i] === 1 ? 1 : 0;
  const sets = { low: make(0), tall: make(1), tallRing };
  letGo(cls, keep, order);
  return sets;
}

const countCache = new WeakMap<LodSet, { year: number; n: Int32Array }>();
/** The leading polygons of each unit that may be standing at `year` (as live.ts liveRings: 0, nothing of it is drawn).
 *  Cached for the last year asked of each set. */
export function unitCounts(s: LodSet, year: number): Int32Array {
  const hit = countCache.get(s);
  if (hit && hit.year === year) return hit.n;
  const y = year + LIVE_MARGIN, n = new Int32Array(s.units.length);
  s.units.forEach((u, j) => {
    if (u.end !== undefined && year > u.end + LIVE_MARGIN) return;
    let lo = u.i0, hi = u.i1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (s.key[m] <= y) lo = m + 1; else hi = m; }
    n[j] = lo - u.i0;
  });
  countCache.set(s, { year, n });
  return n;
}

/** What the bands are made from on a frame (layers.ts SceneOptions.lod). */
export interface LodOptions {
  /** 1 with the camera still, 0 while it moves (motion.ts MotionLite.fade). */
  still: number;
  /** The camera's pitch in degrees, for the far band's mean tone. */
  pitch: number;
  /** The far band's second face (FAR_FOOT_LIFT_M); false draws the mean tone in its place. */
  face?: boolean;
  /** Overrides of FAR_WALL_DEPTH_M and FAR_WALL_LIGHT, for setting them on stills (page only: `?lodtone=`). */
  wallDepth?: number;
  wallLight?: number;
}

const bandState = new WeakMap<object, Uint8Array>();
/**
 * Each tile's band (0 near, 1 far) from its scale: the metres a CSS pixel covers at its nearest corner, negative when
 * the tile is out of view (its band then stays what it was). `tiles` is the key the bands are remembered under, so that
 * a tile changes band only past the limit by BAND_MARGIN.
 */
export function tileBands(tiles: object, scale: ArrayLike<number>, o: LodOptions): Uint8Array {
  let at = bandState.get(tiles);
  if (!at || at.length !== scale.length) bandState.set(tiles, at = new Uint8Array(scale.length));
  const far = FAR_MOVING_M + (FAR_FROM_M - FAR_MOVING_M) * Math.max(0, Math.min(1, o.still));
  for (let k = 0; k < scale.length; k++) {
    const s = scale[k];
    if (s < 0) continue;
    if (at[k] === 0) { if (s > far * (1 + BAND_MARGIN)) at[k] = 1; }
    else if (s < far * (1 - BAND_MARGIN)) at[k] = 0;
  }
  return at;
}

/** The far band's uniforms for the frame, set by layers.ts before the layers are drawn. */
export const lodState = { wallQ: 0, wallLight: FAR_WALL_LIGHT, face: false, lift: FAR_FOOT_LIFT_M };
/** Set the far band's tone for the frame from its options. */
export function setFarTone(o: LodOptions): void {
  const face = !!o.face, light = o.wallLight ?? FAR_WALL_LIGHT;
  const q = face ? 0 : Math.tan((Math.max(0, Math.min(80, o.pitch)) * Math.PI) / 180) / (o.wallDepth ?? FAR_WALL_DEPTH_M);
  if (q === lodState.wallQ && light === lodState.wallLight && face === lodState.face) return;
  lodState.wallQ = q; lodState.wallLight = light; lodState.face = face;
  tileFrame.version++;
}

const farBlock = /* glsl */ `\
layout(std140) uniform lodFarUniforms {
  float wallQ;
  float wallLight;
  float faces;
  float lift;
  float mask;
} lodFar;
`;
const lodFarModule = {
  name: 'lodFar',
  vs: farBlock,
  uniformTypes: { wallQ: 'f32', wallLight: 'f32', faces: 'f32', lift: 'f32', mask: 'f32' },
  getUniforms: (p?: Partial<{ wallQ: number; wallLight: number; faces: number; lift: number; mask: number }>) => (p ?? {}),
} as const;

const FAR_VS_DECL = /* glsl */ `${ROOF_LIGHT_GLSL}
in vec3 buildingLook;
in vec4 surfWall;
in vec4 surfRoofA;
in vec4 surfRoofB;
`;
/** The far band's faces: the tone the buildings' shader gives a roof where no pattern is drawn (look/buildings.ts
 *  VS_MAIN_END and the level-of-detail means of FS_MAIN_END), the rise, and the base on the terrain, all per vertex.
 *  Keep it in step with that shader: the two meet at the band's edge. With two faces the draw has two instances: the
 *  first is the face near the ground in the wall's tone, the second the roof. A far set's `surfRoofA` carries, in the
 *  byte the walls' codes take elsewhere, the slot of the vertex's tile in its unit; a building whose slot is in the
 *  draw's mask is left out (its tile is near, and draws it in full). */
const FAR_VS_MAIN_END = /* glsl */ `
  {
    float lf_roof = lodFar.faces > 1.5 ? float(gl_InstanceID) : 1.0;
    float lf_slot = floor(surfRoofA.a * 255.0 + 0.5);
    bool lf_cut = mod(floor(lodFar.mask / exp2(lf_slot)), 2.0) > 0.5;
    float code = buildingLook.x;
    float riseQ = floor(code / 64.0 + 0.0078);
    code -= riseQ * 64.0;
    float lf_k = dataFilter_value;
    if (riseQ > 0.5) lf_k = min(lf_k, clamp((look.year - filterValues.x) / (riseQ * 0.25), 0.0, 1.0));
    float rest = floor(code / 2.0 + 0.25);
    float roofClass = mod(rest, 4.0);
    float material = floor(rest / 4.0 + 0.0625);
    vec2 nn = vec2(cos(buildingLook.y), sin(buildingLook.y));
    float sf_seed = fract(sin(buildingLook.z * 0.0137 + buildingLook.y * 91.7) * 43758.5453);
    float sy = surfWall.a * 255.0;
    float wk = sy > 0.5 ? clamp((look.year - (${SURF_YEAR0.toFixed(1)} + sy)) / ${SWITCH_YEARS.toFixed(1)}, 0.0, 1.0) : 0.0;
    vec3 wallTone = mix(fillColors.rgb, surfWall.rgb, wk);
    vec3 roof = mix(surfRoofA.rgb, surfRoofB.rgb, wk);
    if (material < 0.5) roof = mix(roof, wallTone, ${ROOF_WARM_MIX.toFixed(2)});
    if (roofClass < 0.5) {
      // a pitched roof: the mean of its two slopes
      float p = radians(${ROOF_PITCH_DEG.toFixed(1)});
      vec3 L = -look.sunDir.xyz;
      float flat_ = 0.55 + 0.65 * max(L.z, 0.0);
      roof *= 0.5 * (0.55 + 0.65 * max(dot(vec3(nn * sin(p), cos(p)), L), 0.0)
                   + 0.55 + 0.65 * max(dot(vec3(-nn * sin(p), cos(p)), L), 0.0)) / flat_;
    }
    float vary = look.illustrative > 0.5 ? sf_seed - 0.5 : 0.0;
    roof *= 1.0 + vary * 0.22;
    vec3 wall = wallTone * lodFar.wallLight * (1.0 + vary * 0.08);
    float lf_h = elevations * lf_k;
    float q = lodFar.wallQ * lf_h;
    vec3 lf_light = vec3(${UP_LIGHT.map(v => v.toFixed(4)).join(', ')});
    vColor.rgb = lf_roof > 0.5 ? mix(roof_lit(roof), wall * lf_light, q / (1.0 + q)) : wall * lf_light;
    vec3 lf_p = vertexPositions;
    lf_p.z = lf_roof > 0.5 ? lf_h : min(lodFar.lift, 0.5 * lf_h);
#ifdef TG_BASE
    lf_p.z += tgBase;   // the building's base on the terrain (scene/terrain.ts)
#endif
    gl_Position = dataFilter_value == 0.0 || lf_cut ? vec4(0.0)
      : project_position_to_clipspace(lf_p, vertexPositions64Low, vec3(0.0), geometry.position);
  }
`;

/** Set while a FarPolygonLayer asks for its far model's shaders. */
let farShaders = false;

/** The buildings' extension for a FarPolygonLayer: the same attributes and, for the layer's far model, the far band's
 *  vertex code and no fragment code (the walls and roofs deck.gl's layer makes besides are never drawn). */
export class FarBuildingExtension extends BuildingExtension {
  static extensionName = 'FarBuildingExtension';
  getShaders(this: Layer): object {
    if (!farShaders) return BuildingExtension.prototype.getShaders.call(this);
    return { modules: [lookModule, lodFarModule], inject: { 'vs:#decl': FAR_VS_DECL, 'vs:#main-end': FAR_VS_MAIN_END } };
  }
}

type FarModel = { isInstanced: boolean; setVertexCount(n: number): void; setInstanceCount(n: number): void; shaderInputs: { setProps(p: object): void }; draw(r: unknown): void };

/**
 * A unit of the `low` set, drawn as the far band draws it: each building's outline as flat faces, through one more model
 * on the layer's buffers with the far band's shader, in one draw. With the second face (lodState.face) the draw has
 * two instances, the face near the ground and the roof; with the mean tone, one. `count.mask` leaves out the buildings
 * of the unit's tiles that are near.
 */
export class FarPolygonLayer<D = unknown> extends PrefixPolygonLayer<D> {
  static layerName = 'FarPolygonLayer';
  // deck.gl's SolidPolygonLayer makes its models here (9.4, solid-polygon-layer.js `_getModels`); the far model is made
  // as its top model is, from the same attributes. It is not an instanced model to deck.gl, which would then step every
  // attribute per instance (attribute-manager.js `getBufferLayouts`): every attribute steps per vertex, and the draw
  // alone is instanced (drawGeometry), the instance only choosing the face.
  protected _getModels(): ReturnType<PrefixPolygonLayer['_getModels']> {
    const m = super._getModels();
    farShaders = true;
    let shaders: Record<string, unknown> & { defines?: object };
    try { shaders = (this.getShaders as (type: string) => typeof shaders)('top'); } finally { farShaders = false; }
    const farModel = new Model(this.context.device, {
      ...shaders, defines: { ...shaders.defines, NON_INSTANCED_MODEL: 1 },
      id: `${this.props.id}-far`, topology: 'triangle-list',
      bufferLayout: this.getAttributeManager()!.getBufferLayouts({ isInstanced: false }), isIndexed: true, isInstanced: false,
      userData: { excludeAttributes: { vertexValid: true, instanceVertexValid: true, nextVertexPositions: true } },
    } as never);
    return { ...m, models: [...m.models, farModel], farModel } as never;
  }
  protected drawsWalls(): boolean { return false; }
  protected drawGeometry(): void {
    const st = this.state as unknown as { farModel?: FarModel; polygonTesselator: { vertexCount: number } };
    if (!st.farModel || !this.props.filled) return;
    const faces = lodState.face ? 2 : 1;
    st.farModel.setVertexCount(st.polygonTesselator.vertexCount);
    st.farModel.setInstanceCount(faces);
    st.farModel.shaderInputs.setProps({
      solidPolygon: { extruded: true, elevationScale: this.props.elevationScale, isWireframe: false },
      lodFar: { wallQ: lodState.wallQ, wallLight: lodState.wallLight, lift: lodState.lift, faces, mask: this.props.count?.mask ?? 0 },
    });
    st.farModel.isInstanced = true;
    try { st.farModel.draw(this.context.renderPass); } finally { st.farModel.isInstanced = false; }
  }
}
