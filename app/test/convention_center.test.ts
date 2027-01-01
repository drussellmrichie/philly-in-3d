import { describe, expect, it } from 'vitest';
import { meshOf } from '../src/scene/detail/near';
import { CONVENTION_NEAR, ground } from '../src/scene/convention_center/model';
import spec from '../src/scene/convention_center/convention_center.json';

const g = meshOf(CONVENTION_NEAR), tri = (k: number) => [0, 1, 2].map(j => { const i = g.indices[k * 3 + j] * 3; return [g.positions[i], g.positions[i + 1], g.positions[i + 2]]; });

describe('the Convention Center (convention_center/model.ts)', () => {
  it('stays small: a tenth of the largest model', () => expect(g.triangles).toBeLessThan(60_000));
  it("puts its height 0 at the ground it is measured from, with the ground's rise doubled as the page draws it", () => {
    expect(ground(-50, 98)).toBeCloseTo(2 * (12.9 - spec.datum), 6); expect(ground(-240, -94)).toBeCloseTo(2 * (11.2 - spec.datum), 6);
  });
  it('leaves 12th and 13th Streets open from Arch to Race, 4 m clear over the middle of the road', () => {
    for (const [a, b] of spec.streets) {
      const c = (a + b) / 2, bad: number[][] = [];
      for (let k = 0; k < g.triangles; k++) {
        const t = tri(k), x0 = Math.min(...t.map(p => p[0])), x1 = Math.max(...t.map(p => p[0])), y = (t[0][1] + t[1][1] + t[2][1]) / 3, z0 = Math.min(...t.map(p => p[2]));
        if (x0 < c + 3 && x1 > c - 3 && Math.abs(y) < 95 && z0 < ground(c, y) + 4) bad.push(t.flat());
      }
      expect(bad.slice(0, 2)).toEqual([]);
    }
  });
  it('leaves Arch Street open under the bridge', () => {
    const [x0, x1, , y0] = spec.bridge;
    for (let k = 0; k < g.triangles; k++) { const t = tri(k); if (t.every(p => p[0] > x0 - 1 && p[0] < x1 + 1 && p[1] > y0 - 1 && p[1] < -95)) expect(Math.min(...t.map(p => p[2]))).toBeGreaterThan(ground(134, -106) + 6); }
  });
});
