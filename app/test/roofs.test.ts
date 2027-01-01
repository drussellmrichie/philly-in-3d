import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { GABLE_RISE_MAX_M, gableRoofs, roofFilterValues } from '../src/scene/look/roofs';

/** A buildings layer from footprints (flat XY rings, not closed) with kind, tier, start, and height per building. */
function layer(rings: number[][], kind: number[], tier: number[], start: number[], height: number[]): LayerData {
  const starts = [0];
  for (const r of rings) starts.push(starts[starts.length - 1] + r.length / 2);
  return {
    count: rings.length,
    arrays: {
      positions: new Float32Array(rings.flat()), startIndices: new Uint32Array(starts),
      kind: new Uint8Array(kind), tier: new Uint8Array(tier), start: new Float32Array(start), height: new Float32Array(height),
    },
    meta: {},
  };
}
const rect = (x: number, y: number, w: number, d: number) => [x, y, x + w, y, x + w, y + d, x, y + d];

describe('gable roofs (DESIGN.md 10.3)', () => {
  it('roofs a rectangular early row: ridge at the building height, eave lower, two slopes and two gables', () => {
    const r = gableRoofs(layer([rect(0, 0, 5, 12)], [1], [0], [1790], [10]));
    expect(r.roofed).toBe(1);
    expect(r.count).toBe(4);
    const z = Array.from({ length: r.positions.length / 3 }, (_, v) => r.positions[v * 3 + 2]);
    expect(Math.max(...z)).toBeCloseTo(10, 4);                 // nothing above the data's height
    expect(r.eave[0]).toBeLessThan(10);
    expect(10 - r.eave[0]).toBeLessThanOrEqual(GABLE_RISE_MAX_M + 1e-6);
    expect(Math.min(...z)).toBeCloseTo(r.eave[0], 4);
  });

  it('runs a row ridge along the street front (the short axis) and a detached ridge along the long axis', () => {
    const ridge = (kind: number) => {
      const r = gableRoofs(layer([rect(0, 0, 5, 12)], [kind], [0], [1790], [10]));
      const top: number[][] = [];
      for (let v = 0; v < r.positions.length / 3; v++) if (Math.abs(r.positions[v * 3 + 2] - 10) < 1e-4) top.push([r.positions[v * 3], r.positions[v * 3 + 1]]);
      const xs = top.map(p => p[0]), ys = top.map(p => p[1]);
      return { dx: Math.max(...xs) - Math.min(...xs), dy: Math.max(...ys) - Math.min(...ys) };
    };
    const row = ridge(1), det = ridge(2);
    expect(row.dx).toBeCloseTo(5, 3); expect(row.dy).toBeCloseTo(0, 3);    // along x, the 5 m front
    expect(det.dy).toBeCloseTo(12, 3); expect(det.dx).toBeCloseTo(0, 3);   // along y, the long axis
  });

  it('leaves flat roofs, landmarks, and footprints far from a rectangle alone', () => {
    const L = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
    const r = gableRoofs(layer([rect(0, 0, 5, 12), rect(20, 0, 5, 12), L, rect(40, 0, 5, 12)],
      [1, 1, 2, 1], [0, 1, 0, 0], [1880, 1790, 1790, 1790], [10, 10, 8, 20]));
    expect(r.roofed).toBe(0);
    expect(Array.from(r.eave)).toEqual([10, 10, 8, 20]);
  });

  it('gives each roof vertex its building\'s time filter values', () => {
    const r = gableRoofs(layer([rect(0, 0, 5, 12), rect(20, 0, 5, 12)], [1, 1], [0, 2], [1790, 1800], [10, 9]));
    const f = roofFilterValues(r, new Float32Array([1790, 1e5, 1800, 1900]), 't');
    for (let p = 0; p < r.count; p++) for (let v = r.startIndices[p]; v < r.startIndices[p + 1]; v++) {
      expect(f[v * 2]).toBe(r.owner[p] === 0 ? 1790 : 1800);
      expect(f[v * 2 + 1]).toBe(r.owner[p] === 0 ? 1e5 : 1900);
    }
  });
});
