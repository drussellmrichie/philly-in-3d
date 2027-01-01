import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { onLand } from '../src/scene/elevated';
import { meshIndices, meshPolygons } from '../src/scene/parking_mesh';

/** Two runs: a square of two triangles that share an edge, then one triangle with other dates (pipeline/mesh_layers.py). */
const mesh = (): LayerData => ({
  count: 2, meta: { a: 1 },
  arrays: {
    positions: new Float32Array([0, 0, 10, 0, 10, 10, 0, 10, 10, 10, 20, 10, 20, 20]),
    startIndices: new Uint32Array([0, 4, 7]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6]),
    start: new Float32Array([2000, 2010]), kind: new Uint8Array([3, 5]),
    shore: new Uint8Array([0, 1, 2, 3, 4, 5, 6]),
  },
});

describe('mesh layers (scene/parking_mesh.ts)', () => {
  it('hands deck.gl the indices of a mesh, and nothing for polygons', () => {
    const d = mesh();
    expect(meshIndices(d)).toEqual({ indices: { value: d.arrays.indices, size: 1 } });
    delete d.arrays.indices;
    expect(meshIndices(d)).toEqual({});
    expect(meshPolygons(d)).toBe(d);
  });

  it('expands to a polygon per triangle with its run\'s values', () => {
    const p = meshPolygons(mesh());
    expect(p.count).toBe(3);
    expect(p.meta).toEqual({ a: 1 });
    expect(Array.from(p.arrays.startIndices)).toEqual([0, 3, 6, 9]);
    expect(Array.from(p.arrays.positions)).toEqual([0, 0, 10, 0, 10, 10, 0, 0, 10, 10, 0, 10, 10, 10, 20, 10, 20, 20]);
    expect(Array.from(p.arrays.start)).toEqual([2000, 2000, 2010]);
    expect(p.arrays.kind).toEqual(new Uint8Array([3, 3, 5]));
    expect(p.arrays.shore).toBeUndefined();   // per vertex: not carried
  });

  it('is water in each triangle of a run and land between them (elevated.ts onLand, which places the piers)', () => {
    // one run of two triangles apart from each other, their vertices in no ring's order
    const water: LayerData = { count: 1, meta: {}, arrays: {
      positions: new Float32Array([0, 0, 40, 0, 10, 0, 50, 0, 0, 10, 40, 10]), startIndices: new Uint32Array([0, 6]),
      indices: new Uint32Array([0, 2, 4, 1, 3, 5]), start: new Float32Array([0]), end: new Float32Array([9999]) } };
    const near: LayerData = { count: 1, meta: {}, arrays: { positions: new Float32Array([0, 0, 50, 10]), startIndices: new Uint32Array([0, 2]) } };
    const dry = onLand(water, near);
    expect([dry(2, 2), dry(42, 2), dry(25, 2), dry(9, 9), dry(49, 9)]).toEqual([false, false, true, true, true]);
  });
});
