/**
 * Rooftop structures (DESIGN.md 10.3, rooftops): on the flat roofs of larger buildings, a penthouse (elevator machinery
 * and stairs) on tall ones, a stair bulkhead on mid-rise ones, and mechanical plant (air handlers, condensers, fans)
 * scattered over the roof. None is a record of any one roof: they are illustrative detail (DESIGN.md 2, rule 8),
 * placed by hash inside the footprint, and gone with the switch off.
 *
 * They never raise a building: the city's LiDAR height is taken as the top of the roof's highest structure (as for
 * gable roofs, roofs.ts), so where structures stand, the roof deck is drawn below the measured height by the tallest of
 * them (`deck`), and the tallest reaches the measured height exactly. Every size, share, and year here is # heuristic.
 *
 * A measured roof (scene/measured.ts) has its deck where the survey found it, so there they stand on it instead, on each flat level large
 * enough; one with pieces of its own has its penthouse among them, and takes only plant.
 *
 * Built at load as flat polygons in three dimensions with their lit tones worked out here (the layer is not lit), the
 * way the gable roofs are; they rise with their building (RoofRiseExtension).
 */
import type { LayerData } from '../../load';
import { SKY_LIGHT, SUN_DIRECTION, SUN_LIGHT } from '../palette';
import { Grow } from '../../let_go';
import { FACADE } from './facade';
import { FORM, isMeasured, ROOF_N, roofOf } from '../measured';
import { BULKHEAD_MIN_M, KINDS, plantAt, PLANT_TRIES, plantWanted, ROOFTOP_MAX_SHARE, ROOFTOP_MIN_AREA_M2, ROOFTOP_MIN_HEIGHT_M, roofFrame } from './roof_frame';
import { groupsOf, ROOF, roofClassOf, surfaceArrays, WALL_CLASS } from './materials';

/** A penthouse from this height (m), on buildings started from PENTHOUSE_FROM (the passenger elevator); a stair
 *  bulkhead from BULKHEAD_MIN_M up to it. */
export const PENTHOUSE_MIN_M = 20;
export const PENTHOUSE_FROM = 1890;
/** Packaged rooftop plant spread from these years: a building older than PLANT_FROM gets its plant in a year drawn
 *  between PLANT_FROM and PLANT_TO; a newer one is built with it. */
export const PLANT_FROM = 1955;
export const PLANT_TO = 1990;
export { BULKHEAD_MIN_M, PLANT_M2_EACH, PLANT_MAX, ROOFTOP_EDGE_M, ROOFTOP_MAX_SHARE, ROOFTOP_MIN_AREA_M2, ROOFTOP_MIN_HEIGHT_M } from './roof_frame';

export interface Rooftops {
  count: number;
  positions: Float32Array;       // xyz per vertex
  startIndices: Uint32Array;
  colors: Uint8Array;            // rgba per polygon
  /** [start, end] per polygon, before the tier filter (`rooftopFilterValues`). */
  since: Float32Array;
  owner: Uint32Array;
  /** Per building: how far the roof deck is drawn below the measured height (m; 0 where there is no structure). */
  drop: Float32Array;
  structures: number;
}

/** deck.gl's lighting for a surface colour and a unit normal (as roofs.ts). */
function lit(rgb: readonly number[], n: [number, number, number]): number[] {
  const ndl = Math.max(0, -(n[0] * SUN_DIRECTION[0] + n[1] * SUN_DIRECTION[1] + n[2] * SUN_DIRECTION[2]));
  return [0, 1, 2].map(k => Math.min(255, rgb[k] * (0.45 * SKY_LIGHT.intensity * SKY_LIGHT.color[k] / 255
    + 0.6 * SUN_LIGHT.intensity * SUN_LIGHT.color[k] / 255 * ndl)));
}

const cache = new WeakMap<LayerData, Rooftops>();
export function rooftops(d: LayerData): Rooftops {
  const hit = cache.get(d);
  if (hit) return hit;
  const kind = d.arrays.kind as Uint8Array, tier = d.arrays.tier as Uint8Array;
  const start = d.arrays.start as Float32Array, end = d.arrays.end as Float32Array, height = d.arrays.height as Float32Array;
  const pos = d.arrays.positions as Float32Array, si = d.arrays.startIndices as Uint32Array;
  const tones = surfaceArrays(d);
  const surf = d.arrays.surf as Uint8Array | undefined;
  const drop = new Float32Array(d.count);
  const P = new Grow(Float32Array), C = new Grow(Uint8Array), O = new Grow(Uint32Array), T = new Grow(Float32Array), S = new Grow(Uint32Array);
  S.push(0);
  let structures = 0;
  const poly = (i: number, pts: number[][], rgb: number[], t0: number) => {
    for (const p of pts) { P.push(p[0]); P.push(p[1]); P.push(p[2]); }
    C.push(rgb[0]); C.push(rgb[1]); C.push(rgb[2]); C.push(255); O.push(i); T.push(t0); T.push(end[i]); S.push(P.length / 3);
  };
  // a tower split into parts by its LiDAR has its penthouses and bulkheads as parts already, and takes none by rule
  const { split } = groupsOf(d), roof = roofOf(d);
  for (let i = 0; i < d.count; i++) {
    const h = height[i];
    const measured = isMeasured(roof, i);
    if (measured ? roof![i * ROOF_N + 1] !== FORM.flat : split[i]) continue;
    if (tier[i] !== 0 || !KINDS.has(kind[i]) || h < ROOFTOP_MIN_HEIGHT_M) continue;
    if (!measured && roofClassOf(kind[i], start[i], h) === ROOF.pitched) continue;
    const f = roofFrame(pos, si[i], si[i + 1]);
    if (!f || f.area < ROOFTOP_MIN_AREA_M2) continue;
    const { area, ux, uy, u0, u1, v0, v1, lu, lv, world, fits, r } = f;
    type Box = { pu: number; pv: number; hu: number; hv: number; bh: number; rgb: number[]; t0: number };
    const boxes: Box[] = [];
    const overlaps = (q: Omit<Box, 'bh' | 'rgb' | 't0'>) =>
      boxes.some(o => Math.abs(o.pu - q.pu) < o.hu + q.hu + 1.0 && Math.abs(o.pv - q.pv) < o.hv + q.hv + 1.0);
    const ou = (u0 + u1) / 2, ov = (v0 + v1) / 2;
    // a penthouse is clad like its walls, a little darker; on a glass tower it is a grey metal box
    const glass = surf ? (surf[i * 3] & 15) === WALL_CLASS.curtain_wall : false;
    const wall = glass ? [104, 108, 112] : [...tones.color.subarray(i * 4, i * 4 + 3)];
    const builtWith = start[i];
    // a penthouse or a stair bulkhead, built with the building, near the middle of the roof
    if (split[i]) { /* its penthouse is a piece, where the survey found one */ } else if (h >= PENTHOUSE_MIN_M && start[i] >= PENTHOUSE_FROM) {
      let hu = Math.min(9, Math.max(2.5, 0.18 * lu)), hv = Math.min(7, Math.max(2.5, 0.18 * lv));
      const pu = ou + (r(1) - 0.5) * 0.3 * lu, pv = ov + (r(2) - 0.5) * 0.3 * lv;
      for (let k = 0; k < 3 && !fits(pu, pv, hu, hv); k++) { hu *= 0.7; hv *= 0.7; }
      if (fits(pu, pv, hu, hv) && hu >= 1.5 && hv >= 1.5) {
        boxes.push({ pu, pv, hu, hv, bh: Math.min(3 + 0.02 * h, 6), rgb: wall.map(c => c * 0.9), t0: builtWith });
      }
    } else if (h >= BULKHEAD_MIN_M) {
      const pu = ou + (r(1) - 0.5) * 0.5 * lu, pv = ov + (r(2) - 0.5) * 0.5 * lv;
      if (fits(pu, pv, 1.6, 1.3)) boxes.push({ pu, pv, hu: 1.6, hv: 1.3, bh: 2.6, rgb: wall.map(c => c * 0.9), t0: builtWith });
    }
    // plant: grey metal cabinets, scattered
    const plantYear = start[i] >= PLANT_FROM ? builtWith : PLANT_FROM + (PLANT_TO - PLANT_FROM) * r(3);
    const want = plantWanted(area);
    let placed = 0;
    for (let k = 0; k < want * PLANT_TRIES && placed < want; k++) {
      const { pu, pv, hu, hv } = plantAt(f, k);
      if (overlaps({ pu, pv, hu, hv }) || !fits(pu, pv, hu, hv)) continue;
      const g = 128 + 26 * r(14 + k * 5);
      boxes.push({ pu, pv, hu, hv, bh: 1.2 + 0.8 * r(15 + k * 5), rgb: [g, g + 2, g + 2], t0: plantYear });
      placed++;
    }
    if (!boxes.length) continue;
    // the deck sits below the measured height by the tallest structure; none is taller than ROOFTOP_MAX_SHARE of h
    const cap = ROOFTOP_MAX_SHARE * h;
    for (const o of boxes) o.bh = Math.min(o.bh, cap);
    const deck = measured ? h : h - Math.max(...boxes.map(o => o.bh));
    drop[i] = h - deck;
    for (const o of boxes) {
      const z0 = deck - FACADE.parapet.maxM, z1 = deck + o.bh;
      const c = (ku: number, kv: number, z: number) => { const [x, y] = world(o.pu + ku * o.hu, o.pv + kv * o.hv); return [x, y, z]; };
      poly(i, [c(-1, -1, z1), c(1, -1, z1), c(1, 1, z1), c(-1, 1, z1)], lit(o.rgb, [0, 0, 1]), o.t0);
      poly(i, [c(-1, -1, z0), c(1, -1, z0), c(1, -1, z1), c(-1, -1, z1)], lit(o.rgb, [uy, -ux, 0]), o.t0);
      poly(i, [c(1, -1, z0), c(1, 1, z0), c(1, 1, z1), c(1, -1, z1)], lit(o.rgb, [ux, uy, 0]), o.t0);
      poly(i, [c(1, 1, z0), c(-1, 1, z0), c(-1, 1, z1), c(1, 1, z1)], lit(o.rgb, [-uy, ux, 0]), o.t0);
      poly(i, [c(-1, 1, z0), c(-1, -1, z0), c(-1, -1, z1), c(-1, 1, z1)], lit(o.rgb, [-ux, -uy, 0]), o.t0);
      structures++;
    }
  }
  const out: Rooftops = { count: S.length - 1, positions: P.done(), startIndices: S.done(),
    colors: C.done(), since: T.done(), owner: O.done(), drop, structures };
  cache.set(d, out);
  return out;
}

const filterCache = new WeakMap<Rooftops, Map<string, Float32Array>>();
/** Per-vertex [start, end]: the structure's own year, but never before its building's filter start (a hidden tier
 *  stays hidden, and a building with a sourced rise gets its structures when it is complete). */
export function rooftopFilterValues(r: Rooftops, fv: Float32Array, key: string): Float32Array {
  let m = filterCache.get(r);
  if (!m) { m = new Map(); filterCache.set(r, m); }
  let f = m.get(key);
  if (!f) {
    const si = r.startIndices;
    f = new Float32Array(si[r.count] * 2);
    for (let p = 0; p < r.count; p++) {
      const o = r.owner[p], a = Math.max(fv[o * 2], r.since[p * 2]), b = Math.min(fv[o * 2 + 1], r.since[p * 2 + 1]);
      for (let v = si[p]; v < si[p + 1]; v++) { f[v * 2] = a; f[v * 2 + 1] = b; }
    }
    m.set(key, f);
  }
  return f;
}
