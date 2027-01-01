import { describe, expect, it } from 'vitest';
import { landmarkSubset } from '../src/scene/layers';
import { landmarkDatum, LANDMARK_BANK_M } from '../src/scene/terrain';
import { tiled } from '../src/scene/tiles';
import type { LayerData } from '../src/load';

// three polygons: an extant building, a landmark column, and a landmark attic raised 21.64 m (meta landmark_base)
const square = (x: number) => [x, 0, x + 1, 0, x + 1, 1, x, 1];
const b: LayerData = {
  count: 3,
  arrays: {
    positions: new Float32Array([...square(0), ...square(2), ...square(4)]),
    startIndices: new Uint32Array([0, 4, 8, 12]),
    start: new Float32Array([1900, 1933, 1933]),
    end: new Float32Array([9999, 9999, 9999]),
    height: new Float32Array([10, 21.64, 34.4]),
    tier: new Uint8Array([0, 1, 1]),
  },
  meta: { landmark_base: [[2, 21.64]] },
};

describe('landmarkSubset', () => {
  const lm = landmarkSubset(b);
  it('keeps the landmark parts only', () => {
    expect(lm.count).toBe(2);
  });
  it('gives a raised part its base and extrudes it from there to its top', () => {
    expect(Array.from(lm.arrays.base)).toEqual([0, Math.fround(21.64)]);
    expect(lm.arrays.span[0]).toBeCloseTo(21.64, 4);
    expect(lm.arrays.span[1]).toBeCloseTo(34.4 - 21.64, 4);
  });
});

describe('landmark parts of a bundle sorted into tiles', () => {
  it('keep their base and their windows', () => {
    // the landmark part comes first in the bundle and last in the tiles: its cell is farther east
    const sq = (x: number) => [x, 0, x, 10, x + 10, 10, x + 10, 0];
    const bundle = {
      count: 2, arrays: {
        positions: new Float32Array([...sq(250), ...sq(0)]), startIndices: new Uint32Array([0, 4, 8]),
        tier: new Uint8Array([1, 0]), height: new Float32Array([30, 9]),
      }, meta: { landmark_base: [[0, 21.5]], landmark_windows: [[0, 3.5, 2, 1.25, 2.5]] },
    } as never;
    const t = tiled(bundle, 100);
    expect(Array.from(t.moved!)).toEqual([1, 0]);
    const lm = landmarkSubset(t);
    expect(Array.from(lm.arrays.base)).toEqual([21.5]);
    expect(Array.from(lm.arrays.win)).toEqual([3.5, 2, 1.25, 2.5]);
  });
});

describe('landmarkDatum', () => {
  it('is the lowest ground under the parts on a gentle slope', () => {
    expect(landmarkDatum([5.7, 3.2, 5.5, 6.4], false, 1)).toBe(3.2);
  });
  it('leaves out a corner over a bank, so the landmark does not sink with it (30th Street Station)', () => {
    expect(landmarkDatum([11.2, 11.1, 4.35, 11.0, 5.1, 11.3, 11.2], false, 1)).toBe(11.0);
  });
  it('measures the bank at true scale, whatever the exaggeration', () => {
    const own = [10, 10, 10, 10 - LANDMARK_BANK_M + 0.5];
    expect(landmarkDatum(own, false, 1)).toBe(own[3]);
    expect(landmarkDatum(own.map(g => g * 2), false, 2)).toBe(own[3] * 2);
  });
  it('keeps the lowest ground for a landmark with a terrace of its own (the Art Museum)', () => {
    expect(landmarkDatum([25, 25, 25, 15.7], true, 1)).toBe(15.7);
  });
});
