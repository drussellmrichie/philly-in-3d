/**
 * Reading the ground's height from the terrain's grid, and the base each building ring stands on (docs/terrain.md). Apart from terrain.ts, which
 * draws the ground, so that the preparation worker (prep_job.ts) can work the bases out without the drawing code.
 */
import type { LayerData } from '../load';
import { isPiece, roofOf } from './measured';
import { packedAt, packGrid, type CutMask, type PackedGrid } from './terrain_data';

export interface TerrainData {
  x0: number; y0: number; nx: number; ny: number; cell_m: number;
  /** RG16 per cell: R today's height in cm + 1000; G (year - 1600) << 7 | the ground before, as a change in 0.5 m steps. */
  rg: Uint16Array | null;   // null once it is on the GPU, where there is a packed copy
  /** The grid packed for the page's own reads (terrain_data.ts packGrid); made here where absent. */
  pack?: PackedGrid;
  /** Per block of cells, the earliest dated cut that can touch it (terrain_data.ts cutMask); made here where absent. */
  cut?: CutMask;
}

export const packOf = (t: TerrainData): PackedGrid => (t.pack ??= packGrid(t.rg!, t.nx, t.ny));
/** R and G of cell (c, r). */
export const cellR = (t: TerrainData, c: number, r: number): number => (t.rg ? t.rg[(r * t.nx + c) * 2] : packedAt(t.pack!.h, t.pack!.nbx, c, r));
export const cellG = (t: TerrainData, c: number, r: number): number => (t.rg ? t.rg[(r * t.nx + c) * 2 + 1] : packedAt(t.pack!.g, t.pack!.nbx, c, r));

/** terrain.ts `groundAt` for many points near one another, as a building's corners are: the same height, about twice as fast. `exag`: the vertical exaggeration.
 *  It keeps the grid cells it has read, whose unpacking is most of the work, in a small table by position. */
export function readerAt(t: TerrainData, exag: number): (x: number, y: number, year: number) => number {
  const N = 1 << 12, key = new Int32Array(N).fill(-1), h = new Float64Array(N), g = new Uint16Array(N);
  const { nx, ny, x0, y0, cell_m } = t;
  const at = (c: number, r: number, year: number): number => {
    const k = r * nx + c, s = ((r & 63) << 6) | (c & 63);
    if (key[s] !== k) { key[s] = k; g[s] = cellG(t, c, r); h[s] = cellR(t, c, r) * 0.01 - 10; }
    const v = g[s], yr = v >> 7;
    if (yr > 0 && year < yr + 1600) { let d = v & 127; if (d > 63) d -= 128; return h[s] + d * 0.5; }
    return h[s];
  };
  return (x, y, year) => {
    const gx = (x - x0) / cell_m - 0.5, gy = (y - y0) / cell_m - 0.5;
    const cx = Math.max(0, Math.min(nx - 2, Math.floor(gx))), cy = Math.max(0, Math.min(ny - 2, Math.floor(gy)));
    const fx = Math.max(0, Math.min(1, gx - cx)), fy = Math.max(0, Math.min(1, gy - cy));
    const a = at(cx, cy, year) * (1 - fx) + at(cx + 1, cy, year) * fx, b = at(cx, cy + 1, year) * (1 - fx) + at(cx + 1, cy + 1, year) * fx;
    return (a * (1 - fy) + b * fy) * exag;
  };
}

/** Steps of the `material` byte on an extant building: how far over its base a part over a street starts (pipeline/over_street.py OVER_STREET). */
const LIFT_STEP_M = 0.25;
/** Metres from the ground a building ring stands at to its underside: 0 but for a part that stands over a street. */
export function liftOf(b: LayerData, i: number): number {
  const m = b.arrays.material as Uint8Array | undefined, tier = b.arrays.tier as Uint8Array | undefined;
  return m && m[i] && tier && tier[i] === 0 ? m[i] * LIFT_STEP_M : 0;
}

/** Each building ring's base: the lowest ground under its outline in the year it was built (terrain.ts `ringBases` keeps it), and over a street
 *  its underside. */
export function basesOf(t: TerrainData, b: LayerData, exag: number): Float32Array {
  const si = b.arrays.startIndices as Uint32Array, pos = b.arrays.positions as Float32Array, start = b.arrays.start as Float32Array | undefined;
  const size = pos.length / si[b.count];
  const out = new Float32Array(b.count), at = readerAt(t, exag);
  for (let i = 0; i < b.count; i++) {
    const yr = start ? start[i] : 2026;
    let m = Infinity;
    for (let v = si[i]; v < si[i + 1]; v++) m = Math.min(m, at(pos[v * size], pos[v * size + 1], yr));
    out[i] = (Number.isFinite(m) ? m : 0) + liftOf(b, i);
  }
  // a measured building's pieces stand on one base, its lowest (scene/measured.ts), as its heights are its own
  const roof = roofOf(b);
  if (roof) for (let i = 1; i < b.count; i++) if (isPiece(b, roof, i)) {
    let low = out[i - 1], z = i;
    while (z < b.count && isPiece(b, roof, z)) low = Math.min(low, out[z++]);
    out.fill(low, i - 1, z);
    i = z;
  }
  return out;
}
