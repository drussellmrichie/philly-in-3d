import { describe, expect, it } from 'vitest';
import { rasterize } from '../src/scene/far_paint_worker';

// a 4 x 4 grid of 10 m texels from (0, 0)
const job = (rings: number[][], first = 0) => {
  const si = [0];
  const pos: number[] = [];
  for (const r of rings) { pos.push(...r); si.push(pos.length / 2); }
  return rasterize({ key: 1, n: 4, x0: 0, y0: 0, m: 10, startIndices: Uint32Array.from(si), positions: Float32Array.from(pos), first });
};
const at = (ids: Uint32Array, r: number, c: number) => [ids[(r * 4 + c) * 2], ids[(r * 4 + c) * 2 + 1]];

describe('far paint raster', () => {
  it('fills the texels whose centre a ring covers, earliest and latest', () => {
    const a = [0, 0, 20, 0, 20, 20, 0, 20, 0, 0];     // texels (0..1, 0..1)
    const b = [12, 12, 40, 12, 40, 40, 12, 40, 12, 12]; // texels (1..3, 1..3)
    const ids = job([a, b], 100);
    expect(at(ids, 0, 0)).toEqual([101, 101]);
    expect(at(ids, 1, 1)).toEqual([101, 102]);   // both cover (15, 15): the first and the last
    expect(at(ids, 3, 3)).toEqual([102, 102]);
    expect(at(ids, 0, 3)).toEqual([0, 0]);
  });
  it('gives a ring that covers no texel centre the texel of its vertices', () => {
    const small = [31, 1, 33, 1, 33, 3, 31, 3];   // no repeated last vertex, inside texel (0, 3)
    const ids = job([small]);
    expect(at(ids, 0, 3)).toEqual([1, 1]);
    expect(ids.filter(v => v !== 0).length).toBe(2);
  });
});
