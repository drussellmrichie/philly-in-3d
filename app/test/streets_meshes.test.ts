import { describe, expect, it } from 'vitest';
import { KINDS, TRI_BUDGET } from '../src/scene/streetsMeshes';

describe('street meshes', () => {
  it('every kind has a triangle budget and keeps within it', () => {
    for (const [kind, k] of Object.entries(KINDS)) {
      const tris = k.mesh().count / 3;
      expect(TRI_BUDGET[kind], kind).toBeDefined();
      expect(tris, kind).toBeLessThanOrEqual(TRI_BUDGET[kind]);
    }
  });

  it('meshes are finite, deterministic, and colour every vertex by one of the three sources', () => {
    for (const [kind, k] of Object.entries(KINDS)) {
      const a = k.mesh(), b = k.mesh();
      expect(Array.from(a.positions), kind).toEqual(Array.from(b.positions));
      expect(a.positions.every(Number.isFinite), kind).toBe(true);
      expect(a.normals.every(Number.isFinite), kind).toBe(true);
      for (let i = 3; i < a.colors.length; i += 4) expect([0, 0.5, 1], kind).toContain(a.colors[i]);
    }
  });

  it('the new figures stand on the ground and fit their footprints', () => {
    for (const kind of ['cargotrike', 'etrike', 'stroller', 'wheelchair', 'edelivery']) {
      const m = KINDS[kind].mesh(), [fl, fw] = KINDS[kind].foot;
      let zMin = Infinity, xMax = 0, yMax = 0;
      for (let i = 0; i < m.positions.length; i += 3) {
        xMax = Math.max(xMax, Math.abs(m.positions[i])); yMax = Math.max(yMax, Math.abs(m.positions[i + 1]));
        zMin = Math.min(zMin, m.positions[i + 2]);
      }
      expect(zMin, kind).toBeGreaterThanOrEqual(-1e-6);
      expect(zMin, kind).toBeLessThan(0.03);   // a hoop of k sides may not have a vertex at its very bottom
      expect(xMax, kind).toBeLessThanOrEqual(fl / 2 + 0.25);
      expect(yMax, kind).toBeLessThanOrEqual(fw / 2 + 0.25);
    }
  });
});
