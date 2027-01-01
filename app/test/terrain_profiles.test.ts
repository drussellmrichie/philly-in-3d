import { afterEach, describe, expect, it } from 'vitest';
import { applyProfiles, terrainState, trafficGroundFor, type TerrainData } from '../src/scene/terrain';
import { trafficProfiles } from '../src/scene/elevated';
import type { LayerData } from '../src/load';
import type { Route } from '../src/scene/traffic';

/** A flat terrain at height `h` (metres), nx x ny cells of 5 m from (0, 0). */
function flat(h: number, nx = 40, ny = 40): TerrainData {
  const rg = new Uint16Array(nx * ny * 2);
  for (let i = 0; i < nx * ny; i++) rg[i * 2] = Math.round((h + 10) * 100);
  return { x0: 0, y0: 0, nx, ny, cell_m: 5, rg };
}

/** One profile (which 1, src 0): a straight line along y = 50 with z and tgo per vertex. */
function profile(z: number[], o?: number[]): LayerData {
  const pos: number[] = [];
  z.forEach((_, i) => pos.push(10 + i * 10, 50));
  return { count: 1, meta: {}, arrays: { positions: Float32Array.from(pos), startIndices: Uint32Array.from([0, z.length]),
    tgz: Float32Array.from(z), ...(o ? { tgo: Float32Array.from(o) } : {}), src: Uint32Array.from([0]), which: Uint8Array.from([1]) } } as unknown as LayerData;
}

const rail2 = { count: 2, meta: {}, arrays: { positions: Float32Array.from([0, 0, 5, 0, 0, 9, 5, 9]), startIndices: Uint32Array.from([0, 2, 4]) } } as unknown as LayerData;

describe('applyProfiles: tgo', () => {
  it('copies tgo with tgz and gives the draped rings 0', () => {
    const d = applyProfiles(rail2, profile([5, 14, 14, 5], [0, 9, 9, 0]), 1);
    expect(Array.from(d.arrays.tgz as Float32Array)).toEqual([5, 14, 14, 5, -9999, -9999]);
    expect(Array.from(d.arrays.tgo as Float32Array)).toEqual([0, 9, 9, 0, 0, 0]);
  });
  it('gives 0 for a bundle made before tgo', () => {
    const d = applyProfiles(rail2, profile([5, 14]), 1);
    expect(Array.from(d.arrays.tgo as Float32Array)).toEqual([0, 0, 0, 0]);
  });
});

describe('applyProfiles: a raised run with its own date splits its line in time', () => {
  // line 0 opened 1838 and has two profiles: before 1904.29 its run at grade (draped), after it on its structure;
  // line 1 has none
  const rail = { count: 2, meta: {}, arrays: { positions: Float32Array.from([0, 0, 5, 0, 0, 9, 5, 9]), startIndices: Uint32Array.from([0, 2, 4]),
    start: Float32Array.from([1838, 1900]), end: Float32Array.from([9999, 9999]), kind: Uint8Array.from([1, 2]) } } as unknown as LayerData;
  const prof = { count: 2, meta: {}, arrays: { positions: Float32Array.from([0, 0, 5, 0, 0, 0, 5, 0]), startIndices: Uint32Array.from([0, 2, 4]),
    tgz: Float32Array.from([5, -9999, 5, 14]), tgo: Float32Array.from([0, 0, 0, 9]), src: Uint32Array.from([0, 0]), which: Uint8Array.from([1, 1]),
    from: Float32Array.from([-1e4, 1904.29]), until: Float32Array.from([1904.29, 1e4]) } } as unknown as LayerData;
  it('one ring per period, with the values of its line and its dates narrowed to the period', () => {
    const d = applyProfiles(rail, prof, 1);
    expect(d.count).toBe(3);
    expect(Array.from(d.arrays.tgz as Float32Array)).toEqual([5, -9999, 5, 14, -9999, -9999]);
    expect(Array.from(d.arrays.start as Float32Array)).toEqual([1838, Math.fround(1904.29), 1900]);
    expect(Array.from(d.arrays.end as Float32Array)).toEqual([Math.fround(1904.29), 9999, 9999]);
    expect(Array.from(d.arrays.kind as Uint8Array)).toEqual([1, 1, 2]);
    expect(Array.from(d.arrays.startIndices as Uint32Array)).toEqual([0, 2, 4, 6]);
  });
  it('a period outside the life of its line is dropped', () => {
    const closed = { ...rail, arrays: { ...rail.arrays, end: Float32Array.from([1890, 9999]) } } as LayerData;
    const d = applyProfiles(closed, prof, 1);
    expect(d.count).toBe(2);
    expect(Array.from(d.arrays.tgz as Float32Array)).toEqual([5, -9999, -9999, -9999]);
  });
});

describe('traffic on a profile: the structure stays true, the carrier scales', () => {
  afterEach(() => { terrainState.exag = 2; });
  const route: Route = { v: [10, 50, 20, 50, 30, 50, 40, 50], s: [0, 10, 20, 30], p: [], w: 1 };
  it('a 9 m deck over 5 m ground stands 9 m over the ground at 2x, as at 1x', () => {
    const t = flat(5);
    const g = trafficGroundFor(t, profile([5, 14, 14, 5], [0, 9, 9, 0]));
    terrainState.exag = 1;
    expect(g('train', route, 10, 20, 50, 2025)).toBeCloseTo(14, 4);
    terrainState.exag = 2;
    expect(g('train', route, 10, 20, 50, 2025)).toBeCloseTo(10 + 9, 4);   // ground 5 x 2, deck 9
  });
  it('takes no height from a yard track\'s bridge', () => {
    const p = profile([5, 14, 14, 5]); p.arrays.which = Uint8Array.from([3]);
    terrainState.exag = 1;
    expect(trafficGroundFor(flat(5), trafficProfiles(p))('train', route, 10, 20, 50, 2025)).toBeCloseTo(5, 4);
  });
  it('without tgo the whole height scales, as before', () => {
    terrainState.exag = 2;
    const g = trafficGroundFor(flat(5), profile([5, 14, 14, 5]));
    expect(g('train', route, 10, 20, 50, 2025)).toBeCloseTo(28, 4);
  });
  const long: Route = { v: [10, 50, 40, 50], s: [0, 30], p: [], w: 1 };
  it('a route with corners only at its ends follows the deck between them', () => {
    terrainState.exag = 1;
    expect(trafficGroundFor(flat(5), profile([5, 14, 14, 5]))('train', long, 10, 20, 50, 2025)).toBeCloseTo(14, 4);
  });
  it('a point without a profile between two that have one runs straight between them', () => {
    terrainState.exag = 1;
    expect(trafficGroundFor(flat(5), profile([14, -9999, 14, 14]))('train', long, 10, 20, 50, 2025)).toBeCloseTo(14, 4);
  });
  it('inside a tunnel there is no height: the vehicle is not drawn', () => {
    const g = trafficGroundFor(flat(5), profile([5, -20000, -20000, 5]));
    expect(g('train', long, 15, 25, 50, 2025)).toBeNaN();
    expect(g('train', long, 0, 10, 50, 2025)).not.toBeNaN();
  });
});
