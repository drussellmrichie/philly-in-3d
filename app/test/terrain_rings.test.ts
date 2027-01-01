import { describe, expect, it } from 'vitest';
import { segmentPairs, ringMesh, ringsFor, RING_N, RING_SNAP, type TerrainData } from '../src/scene/terrain';

// the scene's size: about 40 km on a side in 5 m cells (ringsFor reads only the grid's size)
const t: TerrainData = { x0: -20000, y0: -20000, nx: 8000, ny: 8000, cell_m: 5, rg: new Uint16Array(2) };

describe('ringsFor', () => {
  const views: [number, number, number][] = [];
  for (let k = 0; k < 400; k++) views.push([((k * 7919.37) % 30000) - 15000, ((k * 3571.91) % 30000) - 15000, 13 + (k % 7) * 0.9]);

  it('keeps the focus well inside the finest ring', () => {
    for (const [x, y, z] of views) {
      const r = ringsFor(t, [x, y], z, 39.96)[0];
      const lo = (RING_N / 2 - 2 * RING_SNAP) * r.spacing;
      for (const [f, o] of [[x, r.origin[0]], [y, r.origin[1]]]) {
        expect(f - o).toBeGreaterThanOrEqual(lo);
        expect(o + RING_N * r.spacing - f).toBeGreaterThanOrEqual(lo);
      }
    }
  });

  it('puts each ring on its coarser ring\'s lattice, in the band ringMesh leaves', () => {
    for (const [x, y, z] of views) {
      const rings = ringsFor(t, [x, y], z, 39.96);
      expect(rings[0].hole).toEqual([0, 0, 0, 0]);
      for (let k = 1; k < rings.length; k++) {
        const c = rings[k], f = rings[k - 1];
        expect(c.spacing).toBe(2 * f.spacing);
        for (const h of c.hole.slice(0, 2)) expect([RING_N / 4, RING_N / 4 + RING_SNAP]).toContain(h);
        expect(c.hole[2] - c.hole[0]).toBe(RING_N / 2);
        expect(c.origin[0] + c.hole[0] * c.spacing).toBe(f.origin[0]);
        expect(c.origin[1] + c.hole[1] * c.spacing).toBe(f.origin[1]);
      }
      // the coarsest ring covers the whole grid
      const c = rings[rings.length - 1];
      expect(c.origin[0]).toBeLessThanOrEqual(t.x0);
      expect(c.origin[0] + RING_N * c.spacing).toBeGreaterThanOrEqual(t.x0 + t.nx * t.cell_m);
    }
  });
});

describe('ringMesh', () => {
  const n = RING_N;
  const m = ringMesh(n, true);
  // the cells the mesh draws: a grid cell by its first vertex, a band cell by its code
  const grid = new Set<number>(), band = new Set<number>();
  for (let q = 0; q < m.indices.length; q += 3) {
    const v = m.indices[q], code = m.positions[v * 3 + 2];
    const i = Math.min(m.positions[m.indices[q] * 3], m.positions[m.indices[q + 1] * 3], m.positions[m.indices[q + 2] * 3]);
    const j = Math.min(m.positions[m.indices[q] * 3 + 1], m.positions[m.indices[q + 1] * 3 + 1], m.positions[m.indices[q + 2] * 3 + 1]);
    if (code > 0) {
      for (let k = 0; k < 3; k++) expect(m.positions[m.indices[q + k] * 3 + 2]).toBe(code);
      expect(code).toBe(1 + i + 512 * j);
      band.add(i + 512 * j);
    } else grid.add(i + 512 * j);
  }

  it('tiles the ring around the finer ring at each of its places, once', () => {
    for (const hx of [n / 4, n / 4 + RING_SNAP]) for (const hy of [n / 4, n / 4 + RING_SNAP]) {
      const inHole = (i: number, j: number) => i >= hx && i < hx + n / 2 && j >= hy && j < hy + n / 2;
      const wrong: string[] = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const c = i + 512 * j;
        const drawn = grid.has(c) || (band.has(c) && !inHole(i, j));
        if (drawn === inHole(i, j) || (grid.has(c) && band.has(c))) wrong.push(`${i},${j}`);
      }
      expect(wrong, `hole ${hx},${hy}`).toEqual([]);
    }
  });

  it('draws every cell for the finest ring', () => {
    const f = ringMesh(16, false);
    expect(f.indices.length).toBe(16 * 16 * 6);
  });
});

describe('segmentPairs', () => {
  it('gives each segment its start and end vertex\'s values, the last its own twice', () => {
    expect(Array.from(segmentPairs(new Float32Array([1, 2, 3])))).toEqual([1, 2, 2, 3, 3, 3]);
  });
});
