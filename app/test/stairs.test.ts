import { describe, expect, it } from 'vitest';
import { headhouseMeshes } from '../src/scene/dilworth/headhouses';
import headhouses from '../src/scene/dilworth/headhouses.json';
import { MAT } from '../src/scene/detail/build';
import { stairFrames, stairLength } from '../src/scene/look/stairs';

describe('the stairs down to the subway and the trolleys', () => {
  // an opening 4 m long and 2 m wide going down to the east from its open end at x = 10, then a guard's box
  const ring = [10, 0, 10, 2, 14, 2, 14, 0, 10, 0], pos = [...ring, ...ring], start = [0, 5, 10];
  it('measures each opening from its open end, down the stair and across it', () => {
    const f = stairFrames(pos, start, [0, 1], 2), at = (v: number) => [...f.slice(v * 4, v * 4 + 4)];
    expect(at(0)).toEqual([0, -1, 0, 1]); expect(at(1)).toEqual([0, 1, 0, 1]);
    expect(at(2)).toEqual([4, 1, 0, 1]); expect(at(3)).toEqual([4, -1, 0, 1]);
    expect(stairLength(f)).toBe(4);
  });
  it('leaves an entrance\'s other parts without a stair', () => expect([...stairFrames(pos, start, [0, 1], 2).slice(20)].every(v => v === 0)).toBe(true));
  it('turns with the opening', () => {
    const north = [0, 5, -2, 5, -2, 9, 0, 9, 0, 5], f = stairFrames(north, [0, 5], [0], 1);
    expect(f[2]).toBeCloseTo(Math.PI / 2, 5); expect(f[2 * 4]).toBeCloseTo(4, 5); expect(f[1]).toBeCloseTo(-1, 5);
  });
  it('covers no stair of Dilworth Park with pavement, even where the survey saw into the stairwell', () => {
    const dip = (_x: number, y: number) => (y > 4 && y < 20 ? -3 : 0);
    const { solid } = headhouseMeshes(dip, [0.5, 0.4]);
    expect(headhouses.houses.length).toBe(2);
    const wells: number[][] = [], p = solid.positions;
    for (let v = 0; v < p.length / 3; v++) if (solid.normals[v * 4 + 3] === MAT.well) wells.push([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    expect(wells.length).toBe(8);
    for (const [x, y, z] of wells) expect(z).toBeGreaterThan(dip(x, y));
    // each starts past its landing, which is the plaza's own paving
    for (const h of headhouses.houses) {
      const ys = wells.map(w => w[1]).filter(y => Math.sign(y) === Math.sign(h.open));
      expect(Math.max(...ys.map(Math.abs))).toBeCloseTo(Math.abs(h.open) - h.landing, 3);
    }
  });
});
