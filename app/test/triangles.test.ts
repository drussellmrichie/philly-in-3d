import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { slice, tiled, withIndices, type BinaryData } from '../src/scene/tiles';
import { bundleTriangles, indicesOf } from '../src/scene/triangles';

/** A closed square ring of side 10 at (x, y): 5 vertices, two triangles (local indices as the export writes them). */
const square = (x: number, y: number) => [x, y, x + 10, y, x + 10, y + 10, x, y + 10, x, y];
const SQ_TRIS = [3, 0, 1, 1, 2, 3];

/** A bundle of squares at the given x positions (metres apart, so they fall in different tiles), with triangles. */
function bundle(xs: number[], tris = true): LayerData {
  const pos = xs.flatMap(x => square(x, 0));
  const startIndices = Uint32Array.from({ length: xs.length + 1 }, (_, i) => i * 5);
  const arrays: LayerData['arrays'] = {
    positions: Float32Array.from(pos), startIndices,
    start: Float32Array.from(xs, () => 1900), end: Float32Array.from(xs, () => 9999),
    height: Float32Array.from(xs, (_, i) => 10 + i),
  };
  if (tris) {
    arrays.triangles = Uint16Array.from(xs.flatMap(() => SQ_TRIS));
    arrays.triangleCount = Uint16Array.from(xs, () => 6);
  }
  return { count: xs.length, arrays, meta: {} };
}

/** Every triangle of polygon p of binary data as its corners' XY, sorted, for comparison. */
function corners(d: BinaryData): number[][] {
  const idx = d.attributes.indices.value as Uint32Array, pos = d.attributes.getPolygon.value as Float32Array;
  const out: number[][] = [];
  for (let j = 0; j < idx.length; j += 3) {
    out.push([0, 1, 2].flatMap(k => [pos[idx[j + k] * 2], pos[idx[j + k] * 2 + 1]]));
  }
  return out;
}

describe('triangles from the export', () => {
  it('are read only when they fit the bundle', () => {
    expect(bundleTriangles(bundle([0, 50]))).not.toBeNull();
    expect(bundleTriangles(bundle([0, 50], false))).toBeNull();
    const bad = bundle([0, 50]);
    bad.arrays.triangleCount = Uint16Array.from([6, 3]);
    expect(bundleTriangles(bad)).toBeNull();
  });

  it('become absolute indices into the data, polygon after polygon, with each polygon\'s first index', () => {
    const b = bundle([0, 50, 100]);
    const t = bundleTriangles(b)!;
    const { indices, indexStarts } = indicesOf(t, b.arrays.startIndices as Uint32Array, 1, 3);
    expect(Array.from(indexStarts)).toEqual([0, 6, 12]);
    expect(Array.from(indices)).toEqual([...SQ_TRIS, ...SQ_TRIS.map(i => i + 5)]);
    expect(indicesOf(t, b.arrays.startIndices as Uint32Array, 1, 3).indices).toBe(indices);
  });

  it('move with their rings when the bundle is tiled, and a tile slice draws its own rings\' roofs', () => {
    const xs = [0, 5000, 20, 5040, 10000];
    const b = bundle(xs), tb = tiled(b);
    expect(tb.tiles!.length).toBeGreaterThan(1);
    const whole = (d: LayerData): BinaryData => ({ length: d.count, startIndices: d.arrays.startIndices as Uint32Array,
      triangles: bundleTriangles(d), attributes: { getPolygon: { value: d.arrays.positions as Float32Array, size: 2 } } });
    const w = whole(tb);
    for (const tile of tb.tiles!) {
      const s = slice(w, tile);
      expect(s.indexStarts!.length).toBe(tile.i1 - tile.i0 + 1);
      // each triangle's corners are corners of the tile's own squares
      const own = new Set<string>();
      for (let i = tile.i0; i < tile.i1; i++) { const p = tb.arrays.positions; for (let v = 0; v < 5; v++) own.add(`${p[(tb.arrays.startIndices[i] + v) * 2]},${p[(tb.arrays.startIndices[i] + v) * 2 + 1]}`); }
      for (const c of corners(s)) for (let k = 0; k < 3; k++) expect(own.has(`${c[k * 2]},${c[k * 2 + 1]}`)).toBe(true);
      expect(corners(s).length).toBe((tile.i1 - tile.i0) * 2);
    }
    // the whole data, untiled, gets the same triangles as the bundle's own
    expect(corners(withIndices(whole(b))).length).toBe(xs.length * 2);
  });
});
