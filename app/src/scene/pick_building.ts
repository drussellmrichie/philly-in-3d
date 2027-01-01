/**
 * Which building a click is on (DESIGN.md 11.3): the click's line of sight against the walls and roofs of the buildings
 * standing in the shown year, on the ground they are drawn on. Worked out once per click on the main thread, from the
 * arrays the page already holds, so nothing is drawn for picking and a frame costs nothing.
 *
 * Scene metres throughout: x east, y north, z up, with the ground's exaggeration in z (terrain.ts).
 */
import type { LayerData } from '../load';
import { groundAt, groundRange, landmarkDatum, ringBases, terrainState, type TerrainData } from './terrain';
import type { TiledData } from './tiles';

export type Xyz = [number, number, number];
export interface Ray { from: Xyz; to: Xyz }
export interface PickScene { buildings: LayerData; terrain: TerrainData | null; year: number }

/** Whether a ring is drawn in `year`. */
export function standing(b: LayerData, i: number, year: number): boolean {
  const st = b.arrays.start as Float32Array, en = b.arrays.end as Float32Array;
  return st[i] <= year && en[i] > year;
}

/** The rings of the building ring `i` belongs to (`cont`: a tower's parts follow its first ring). */
export function buildingRings(b: LayerData, i: number): [number, number] {
  const cont = b.arrays.cont as Uint8Array | undefined;
  let a = i, z = i + 1;
  if (cont) { while (a > 0 && cont[a]) a--; while (z < b.count && cont[z]) z++; }
  return [a, z];
}

/** Landmark parts whose boxes come this near share a datum (terrain.ts LANDMARK_TOUCH_M). */
const TOUCH_M = 3;
const PLATFORM = 128;
const lmCache = new WeakMap<LayerData, { exag: number; base: Map<number, number> }>();
/** Where each landmark part stands: on the ground under the parts it touches (terrain.ts landmarkDatum), and lifted with the terrace it is
 *  on, as terrain.ts landmarkGroups draws it. */
function landmarkBases(b: LayerData, t: TerrainData): Map<number, number> {
  const hit = lmCache.get(b);
  if (hit && hit.exag === terrainState.exag) return hit.base;
  const rb = ringBases(t, b), tier = b.arrays.tier as Uint8Array, conf = b.arrays.conf as Uint8Array, H = b.arrays.height as Float32Array;
  const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array;
  const st = b.arrays.start as Float32Array, en = b.arrays.end as Float32Array;
  const ids: number[] = [], box: number[][] = [];
  for (let i = 0; i < b.count; i++) {
    if (tier[i] !== 1) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = si[i]; v < si[i + 1]; v++) { x0 = Math.min(x0, P[2 * v]); x1 = Math.max(x1, P[2 * v]); y0 = Math.min(y0, P[2 * v + 1]); y1 = Math.max(y1, P[2 * v + 1]); }
    ids.push(i); box.push([x0, y0, x1, y1]);
  }
  const up = ids.map((_, k) => k);
  const find = (k: number): number => { while (up[k] !== k) k = up[k] = up[up[k]]; return k; };
  const apart = (p: number[], q: number[]) => p[0] - TOUCH_M > q[2] || q[0] - TOUCH_M > p[2] || p[1] - TOUCH_M > q[3] || q[1] - TOUCH_M > p[3];
  ids.forEach((i, k) => { for (let m = k + 1; m < ids.length; m++) if (!apart(box[k], box[m]) && st[i] <= en[ids[m]] && st[ids[m]] <= en[i]) up[find(k)] = find(m); });
  const members = new Map<number, number[]>(), low = new Map<number, number>();
  ids.forEach((i, k) => members.set(find(k), [...(members.get(find(k)) ?? []), i]));
  for (const [r, of] of members) low.set(r, landmarkDatum(of.map(i => rb[i]), of.some(i => (conf[i] & PLATFORM) !== 0), terrainState.exag));
  const base = new Map<number, number>(), ex = terrainState.exag - 1;
  ids.forEach((i, k) => {
    let lift = 0;
    if (conf[i] & PLATFORM) lift = ex * H[i];
    else {
      const cx = (box[k][0] + box[k][2]) / 2, cy = (box[k][1] + box[k][3]) / 2;
      ids.forEach((j, m) => {
        if ((conf[j] & PLATFORM) && find(m) === find(k) && cx >= box[m][0] && cx <= box[m][2] && cy >= box[m][1] && cy <= box[m][3]) lift = Math.max(lift, ex * H[j]);
      });
    }
    base.set(i, low.get(find(k))! + lift);
  });
  lmCache.set(b, { exag: terrainState.exag, base });
  return base;
}

/** The height ring `i` stands at (0 on the flat scene). */
export function ringBase(b: LayerData, t: TerrainData | null, i: number): number {
  if (!t) return 0;
  return (b.arrays.tier as Uint8Array | undefined)?.[i] === 1 ? landmarkBases(b, t).get(i)! : ringBases(t, b)[i];
}

/** How far along the ray (0 to 1) it enters ring `i` extruded from `base` to `top`: through a wall, or down through the
 *  roof; Infinity if it misses. */
export function hitPrism(P: ArrayLike<number>, v0: number, v1: number, base: number, top: number, r: Ray): number {
  const [ax, ay, az] = r.from, dx = r.to[0] - ax, dy = r.to[1] - ay, dz = r.to[2] - az;
  let best = Infinity;
  if (dz < 0) {   // the roof, from above
    const u = (top - az) / dz;
    if (u >= 0 && u <= 1) {
      const x = ax + dx * u, y = ay + dy * u;
      let inside = false;
      for (let v = v0, w = v1 - 1; v < v1; w = v++) {
        const qx = P[2 * v], qy = P[2 * v + 1], px = P[2 * w], py = P[2 * w + 1];
        if ((qy > y) !== (py > y) && x < ((px - qx) * (y - qy)) / (py - qy) + qx) inside = !inside;
      }
      if (inside) best = u;
    }
  }
  for (let v = v0, w = v1 - 1; v < v1; w = v++) {
    const px = P[2 * w], py = P[2 * w + 1], ex = P[2 * v] - px, ey = P[2 * v + 1] - py, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const wx = px - ax, wy = py - ay, u = (wx * ey - wy * ex) / den, s = (wx * dy - wy * dx) / den;
    if (u < 0 || u > 1 || u >= best || s < 0 || s > 1) continue;
    const z = az + dz * u;
    if (z >= base && z <= top) best = u;
  }
  return best;
}

/** Does the ray's ground track between `u0` and `u1` cross this box? */
function crosses(x0: number, y0: number, x1: number, y1: number, r: Ray, u0: number, u1: number): boolean {
  for (const [a, d, lo, hi] of [[r.from[0], r.to[0] - r.from[0], x0, x1], [r.from[1], r.to[1] - r.from[1], y0, y1]]) {
    if (Math.abs(d) < 1e-12) { if (a < lo || a > hi) return false; continue; }
    const p = (lo - a) / d, q = (hi - a) / d;
    u0 = Math.max(u0, Math.min(p, q)); u1 = Math.min(u1, Math.max(p, q));
    if (u0 > u1) return false;
  }
  return true;
}

/** Steps along the ray when looking for the ground, metres. # heuristic: the terrain's cells are 10 m and up */
const GROUND_STEP_M = 8;
/** A wall or roof this much under the drawn ground still counts as in front of it: the drawn ground's grid is coarser
 *  than the heights read here. # heuristic */
const GROUND_SLACK_M = 1.5;
/** ... looked for this far along the ray past the ground. # heuristic */
const PAST_GROUND_M = 15;

/** How far along the ray it goes into the ground, Infinity if it does not. */
export function hitGround(t: TerrainData | null, r: Ray, year: number): number {
  const dz = r.to[2] - r.from[2];
  if (!t) { const u = -r.from[2] / dz; return dz < 0 && u >= 0 && u <= 1 ? u : Infinity; }
  if (dz >= 0) return Infinity;
  const [, hi] = groundRange(t);
  const at = (u: number) => r.from[2] + dz * u - groundAt(t, r.from[0] + (r.to[0] - r.from[0]) * u, r.from[1] + (r.to[1] - r.from[1]) * u, year);
  const len = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1], dz), step = GROUND_STEP_M / len;
  let u = Math.max(0, (hi - r.from[2]) / dz);
  if (at(u) < 0) return u;
  while (u < 1) {
    const n = Math.min(1, u + step);
    if (at(n) < 0) { let a = u, b = n; for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (at(m) < 0) b = m; else a = m; } return b; }
    u = n;
  }
  return Infinity;
}

/** The ring the ray meets first among those standing, unless the ground is in front of it; -1 for the ground or
 *  nothing. */
export function pickBuilding(s: PickScene, r: Ray): number {
  const b = s.buildings as TiledData, t = s.terrain;
  const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array, H = b.arrays.height as Float32Array;
  if (!b.count || !P) return -1;
  const dz = r.to[2] - r.from[2], len = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1], dz);
  const ground = hitGround(t, r, s.year);
  const last = Math.min(1, ground + PAST_GROUND_M / len);
  const bases = t ? ringBases(t, b) : null;
  const hi = t ? groundRange(t)[1] : 0;
  let best = Infinity, ring = -1;
  const tiles = b.tiles ?? [{ i0: 0, i1: b.count, box: [-Infinity, -Infinity, Infinity, Infinity], top: Infinity }];
  for (const k of tiles) {
    // the part of the ray low enough to meet this tile's tallest building
    const u0 = dz < 0 && Number.isFinite(k.top) ? Math.max(0, (hi * 2 + k.top + 1 - r.from[2]) / dz) : 0;
    if (u0 > last || !crosses(k.box[0], k.box[1], k.box[2], k.box[3], r, u0, last)) continue;
    for (let i = k.i0; i < k.i1; i++) {
      const v0 = si[i], v1 = si[i + 1];
      if (v1 - v0 < 3 || !standing(b, i, s.year)) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let v = v0; v < v1; v++) { const x = P[2 * v], y = P[2 * v + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (!crosses(x0, y0, x1, y1, r, u0, last)) continue;
      const base = bases ? ringBase(b, t, i) : 0, u = hitPrism(P, v0, v1, base, base + H[i], r);
      if (u < best) { best = u; ring = i; }
    }
  }
  if (ring < 0) return -1;
  // under the hill in front of it: the click is on the hill
  if (best > ground) {
    const z = r.from[2] + dz * best, x = r.from[0] + (r.to[0] - r.from[0]) * best, y = r.from[1] + (r.to[1] - r.from[1]) * best;
    if (!t || groundAt(t, x, y, s.year) - z > GROUND_SLACK_M) return -1;
  }
  return ring;
}
