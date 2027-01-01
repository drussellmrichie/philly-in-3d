/**
 * Which street names a building stands in front of (street_labels.ts; DESIGN.md 11.3). A name lies on its street but is
 * drawn over everything, so one behind a building would seem painted on its wall or roof. The page asks here, for a
 * point on a street, whether the sight line from the eye to it is clear.
 *
 * The tops of the buildings are kept in a grid of coarse cells, a block of the city at a time, made the first time a
 * name's sight line crosses the block. Scene metres throughout: x east, y north, z up, with the ground's exaggeration
 * in z (terrain.ts).
 */
import type { LayerData } from '../load';
import { ringBase, standing, type Xyz } from './pick_building';
import type { TerrainData } from './terrain';
import type { TiledData } from './tiles';

/** A cell's side, and the cells along a block's side. # heuristic: the narrowest streets are about three cells wide */
const CELL_M = 3, N = 128, BLOCK_M = CELL_M * N;
/** A sight line is followed until it is this high over the street, over the city's tallest roof with
 *  room for a hill between. # heuristic */
const CLEAR_M = 400;
/** Blocks kept, the oldest dropped first: 64 kB each. # heuristic */
const KEEP = 400;

export interface SightScene { buildings: LayerData; terrain: TerrainData | null; year: number; exag: number }
type Block = { top: Float32Array; max: number };

let blocks = new Map<number, Block>();
let madeFor: unknown[] = [];
let left = Infinity, waiting = false;

/** What the next questions may spend making blocks (ms). Past it a point in a block not made yet counts as hidden, and
 *  `sightWaiting` says so: over a street seen for the first time that is many blocks, 0.1 s in one frame. */
export function sightBudget(ms: number): void { left = ms; waiting = false; }
export const sightWaiting = (): boolean => waiting;

/** The tops of the buildings in a block, -Infinity where none stands: each ring fills the cells whose middle it holds. */
function make(s: SightScene, bx: number, by: number): Block {
  const b = s.buildings as TiledData, top = new Float32Array(N * N).fill(-Infinity), x0 = bx * BLOCK_M, y0 = by * BLOCK_M, x1 = x0 + BLOCK_M, y1 = y0 + BLOCK_M;
  const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array, H = b.arrays.height as Float32Array;
  const tiles = b.tiles ?? [{ i0: 0, i1: b.count, box: [-Infinity, -Infinity, Infinity, Infinity] }];
  let max = -Infinity;
  for (const k of tiles) {
    if (k.box[0] > x1 || k.box[2] < x0 || k.box[1] > y1 || k.box[3] < y0) continue;
    for (let i = k.i0; i < k.i1; i++) {
      const v0 = si[i], v1 = si[i + 1];
      let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
      for (let v = v0; v < v1; v++) { const x = P[2 * v], y = P[2 * v + 1]; if (x < a0) a0 = x; if (x > a1) a1 = x; if (y < b0) b0 = y; if (y > b1) b1 = y; }
      if (v1 - v0 < 3 || a0 > x1 || a1 < x0 || b0 > y1 || b1 < y0 || !standing(b, i, s.year)) continue;
      const z = ringBase(b, s.terrain, i) + H[i];
      const r0 = Math.max(0, Math.ceil((b0 - y0) / CELL_M - 0.5)), r1 = Math.min(N - 1, Math.floor((b1 - y0) / CELL_M - 0.5));
      for (let r = r0; r <= r1; r++) {
        // the row's crossings with the ring, in order, fill it a pair at a time
        const y = y0 + (r + 0.5) * CELL_M, xs: number[] = [];
        for (let v = v0, w = v1 - 1; v < v1; w = v++) {
          const qy = P[2 * v + 1], py = P[2 * w + 1];
          if ((qy > y) !== (py > y)) xs.push(P[2 * v] + (P[2 * w] - P[2 * v]) * (y - qy) / (py - qy));
        }
        xs.sort((p, q) => p - q);
        for (let j = 0; j + 1 < xs.length; j += 2) {
          const c0 = Math.max(0, Math.ceil((xs[j] - x0) / CELL_M - 0.5)), c1 = Math.min(N - 1, Math.floor((xs[j + 1] - x0) / CELL_M - 0.5));
          for (let c = c0; c <= c1; c++) if (z > top[r * N + c]) { top[r * N + c] = z; if (z > max) max = z; }
        }
      }
    }
  }
  return { top, max };
}

/** Whether there are buildings to ask about; blocks made for another year or bundle are dropped. */
function current(s: SightScene): boolean {
  if (!s.buildings.count || !s.buildings.arrays.positions) return false;
  const f = [s.buildings, s.terrain, Math.floor(s.year), s.exag];
  if (f.some((v, i) => v !== madeFor[i])) { blocks = new Map(); madeFor = f; }
  return true;
}

function add(s: SightScene, bx: number, by: number, key: number): Block {
  if (blocks.size >= KEEP) blocks.delete(blocks.keys().next().value!);
  const k = make(s, bx, by);
  blocks.set(key, k);
  return k;
}

/** The highest roof within `r` metres of a point, by the grid's cells; -Infinity where no building stands. What keeps the camera
 *  out of the buildings (view.ts). */
export function roofNear(s: SightScene, x: number, y: number, r: number): number {
  if (!current(s)) return -Infinity;
  let z = -Infinity;
  for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
    const px = x + dx, py = y + dy, bx = Math.floor(px / BLOCK_M), by = Math.floor(py / BLOCK_M), key = bx * 65536 + by, k = blocks.get(key) ?? add(s, bx, by, key);
    z = Math.max(z, k.top[Math.min(N - 1, Math.floor((py - by * BLOCK_M) / CELL_M)) * N + Math.min(N - 1, Math.floor((px - bx * BLOCK_M) / CELL_M))]);
  }
  return z;
}

/** How far short of a landmark its sight line ends (m): its own roof does not hide its name. # heuristic: half a large building */
const OWN_M = 100;
/** Those of `marks` (x, y, and z of the name) with no building in front of them. Looking up from a street the names of the whole city
 *  would otherwise stand along the horizon, over the walls. Followed from the eye out, which soon meets a wall or rises over the roofs. */
export function inSight<T>(s: SightScene, eye: Xyz, marks: T[], at: (m: T) => Xyz): T[] {
  return marks.filter(m => {
    const p = at(m), L = Math.hypot(p[0] - eye[0], p[1] - eye[1]), k = L > OWN_M ? (L - OWN_M) / L : 0;
    return !k || !behindBuilding(s, [eye[0] + (p[0] - eye[0]) * k, eye[1] + (p[1] - eye[1]) * k, eye[2] + (p[2] - eye[2]) * k], eye[0], eye[1], eye[2]);
  });
}

/** Whether a building standing in the shown year is between the eye and a point (x, y, z). */
export function behindBuilding(s: SightScene, eye: Xyz, x: number, y: number, z: number): boolean {
  if (!current(s)) return false;
  const dx = eye[0] - x, dy = eye[1] - y, dz = eye[2] - z, L = Math.hypot(dx, dy);
  if (!L) return false;   // straight down
  // an eye lower than the street (close to the ground, the street climbing away) is followed all the way
  const far = dz > 0 ? Math.min(L, CLEAR_M * L / dz) : L, ux = dx / L, uy = dy / L, rise = dz / L;
  for (let t = CELL_M / 2; t < far; t += CELL_M) {
    const px = x + ux * t, py = y + uy * t, bx = Math.floor(px / BLOCK_M), by = Math.floor(py / BLOCK_M), key = bx * 65536 + by;
    let k = blocks.get(key);
    if (!k) {
      if (left <= 0) { waiting = true; return true; }
      const t0 = performance.now();
      k = add(s, bx, by, key);
      left -= performance.now() - t0;
    }
    const h = z + rise * t;
    if (h > k.max) continue;
    if (k.top[Math.min(N - 1, Math.floor((py - by * BLOCK_M) / CELL_M)) * N + Math.min(N - 1, Math.floor((px - bx * BLOCK_M) / CELL_M))] > h) return true;
  }
  return false;
}
