import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { blocksOf } from '../src/scene/building_cut';
import { basesOf, liftOf, type TerrainData } from '../src/scene/ground_read';

// level ground at 5 m; a building, the part of it over a street (its underside 6.25 m up), and a landmark part whose byte is a material
const t: TerrainData = { x0: 0, y0: 0, nx: 8, ny: 8, cell_m: 5, rg: Uint16Array.from({ length: 128 }, (_, i) => (i % 2 ? 0 : 1500)) };
const square = (x: number) => [x, 10, x, 14, x + 4, 14, x + 4, 10];
const b: LayerData = {
  count: 3,
  arrays: {
    positions: new Float32Array([...square(8), ...square(12), ...square(20)]), startIndices: new Uint32Array([0, 4, 8, 12]),
    start: new Float32Array([1950, 1950, 1950]), height: new Float32Array([12, 5.75, 9]), tier: new Uint8Array([0, 0, 1]), material: new Uint8Array([0, 25, 3]),
  },
  meta: {},
};

describe('a part over a street (pipeline/over_street.py)', () => {
  it('starts at its underside, and nothing else is lifted', () => {
    expect([0, 1, 2].map(i => liftOf(b, i))).toEqual([0, 6.25, 0]);
    const base = basesOf(t, b, 2);
    expect(base[1] - base[0]).toBeCloseTo(6.25, 5);
    expect(base[2]).toBeCloseTo(base[0], 5);
    expect(base[1] + 5.75).toBeCloseTo(base[0] + 12, 5);   // one roof
  });
  it('fits the boxes of its tile when they are made from its shade', () => {
    const at = [8, 10, 8, 14, 12, 14, 12, 10], h = [6, 6, 6, 6], base = [0, 0, 0, 0];
    expect(blocksOf(1, [0, 4], at, 2, h, base, undefined, 16).boxes[5]).toBe(22);
    expect(blocksOf(1, [0, 4], at, 2, h, base).boxes[5]).toBe(6);
  });
});
