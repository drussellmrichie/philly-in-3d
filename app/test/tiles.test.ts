import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { livePolygons } from '../src/scene/live';
import { mergedFilterValues, mergeGeometries, polygonColors, slice, tiled, tileRanges } from '../src/scene/tiles';

describe('mergeGeometries', () => {
  /** A geometry of triangles, one per owner given, each vertex at (owner, k, tag) and coloured by the tag. */
  const geom = (owners: number[], tag: number) => {
    const n = owners.length, positions = new Float32Array(n * 9), colors = new Uint8Array(n * 4), owner = new Uint32Array(n);
    const startIndices = new Uint32Array(n + 1);
    owners.forEach((o, p) => {
      for (let k = 0; k < 3; k++) positions.set([o, k, tag], (p * 3 + k) * 3);
      colors.set([tag, tag, tag, 255], p * 4); owner[p] = o;
      startIndices[p + 1] = (p + 1) * 3;
    });
    return { count: n, positions, startIndices, colors, owner };
  };
  it('orders the polygons of both by ring, the first geometry first for a ring, and keeps each vertex whole', () => {
    const a = geom([0, 2, 2, 5], 1), b = geom([1, 2, 6], 2);
    const m = mergeGeometries(a, b);
    expect(m.count).toBe(7);
    expect(Array.from({ length: m.count }, (_, p) => m.owner[p])).toEqual([0, 1, 2, 2, 2, 5, 6]);
    expect(Array.from({ length: m.count }, (_, p) => m.positions[m.startIndices[p] * 3 + 2])).toEqual([1, 2, 1, 1, 2, 1, 2]);
    for (let p = 0; p < m.count; p++) {
      const s = m.from[p], src = s < 4 ? a : b, k = s < 4 ? s : s - 4;
      expect([m.colors[p * 4], m.owner[p]]).toEqual([src.colors[k * 4], src.owner[k]]);
      expect([...m.positions.subarray(p * 9, p * 9 + 9)]).toEqual([...src.positions.subarray(k * 9, k * 9 + 9)]);
    }
    // one colour per vertex, for any run of them
    expect([...(polygonColors(m).of(1, 5, null as never) as Uint8Array)]).toEqual([1, 1, 1, 255, 1, 1, 1, 255, 2, 2, 2, 255, 2, 2, 2, 255]);
    expect(mergeGeometries(a, b)).toBe(m);
  });
  it('gathers the filter values of both parts', () => {
    const a = geom([0, 3], 1), b = geom([1], 2);
    const m = mergeGeometries(a, b);
    // each ring's start and end, and the second geometry's own years, later and shorter than its ring
    const fv = new Float32Array([100, 900, 110, 910, 120, 920, 130, 930]), since = new Float32Array([200, 300]);
    const f = mergedFilterValues(m, a.count, fv, since);
    expect(Array.from(f.subarray(0, 6))).toEqual([100, 900, 100, 900, 100, 900]);
    expect(Array.from(f.subarray(6, 12))).toEqual([200, 300, 200, 300, 200, 300]);
    expect(Array.from(f.subarray(12, 18))).toEqual([130, 930, 130, 930, 130, 930]);
    expect(Array.from(mergedFilterValues(m, a.count, fv, since, 4, 7))).toEqual(Array.from(f.subarray(8, 14)));
  });
  it('draws the polygons of both whose ring is in the prefix (live.ts livePolygons)', () => {
    const a = geom([0, 2, 4, 4, 7], 1), b = geom([1, 4, 5], 2);
    const m = mergeGeometries(a, b);
    const tiles = [{ i0: 0, i1: 8 }];
    const ranges = tileRanges(m, tiles as never);
    for (let n = 1; n <= 8; n++) {
      const want = [a, b].reduce((s, g) => s + [...Array(g.count).keys()].filter(p => g.owner[p] < n).length, 0);
      expect(livePolygons(m, tiles, ranges, new Int32Array([n]))[0]).toBe(want);
    }
  });
});

/** Squares of side 10 m at the given lower-left corners, with heights, walls per vertex, and a per-ring RGBA. */
function bundle(corners: [number, number][]): LayerData {
  const n = corners.length;
  const positions = new Float32Array(n * 4 * 2), startIndices = new Uint32Array(n + 1), walls = new Uint8Array(n * 4);
  const height = new Float32Array(n), surf = new Uint8Array(n * 4);
  corners.forEach(([x, y], i) => {
    positions.set([x, y, x, y + 10, x + 10, y + 10, x + 10, y], i * 8);
    startIndices[i + 1] = (i + 1) * 4;
    walls.set([i, i, i, i], i * 4);
    height[i] = 10 + i;
    surf.set([i, i + 1, i + 2, i + 3], i * 4);
  });
  return { count: n, arrays: { positions, startIndices, walls, height, surf }, meta: {} };
}

describe('tiled', () => {
  // rings 0 and 2 in the first 100 m cell, ring 1 in the next one east, ring 3 north of ring 0
  const b = bundle([[0, 0], [150, 0], [20, 20], [0, 150]]);
  const t = tiled(b, 100);

  it('groups rings by cell, keeping their order within a cell', () => {
    expect(Array.from(t.arrays.height)).toEqual([10, 12, 11, 13]);
    expect(t.tiles!.map(x => [x.i0, x.i1])).toEqual([[0, 2], [2, 3], [3, 4]]);
  });
  it('moves per-vertex and per-ring arrays with their rings', () => {
    expect(Array.from(t.arrays.walls)).toEqual([0, 0, 0, 0, 2, 2, 2, 2, 1, 1, 1, 1, 3, 3, 3, 3]);
    expect(Array.from(t.arrays.surf.subarray(4, 8))).toEqual([2, 3, 4, 5]);
    expect(Array.from(t.arrays.positions.subarray(8, 10))).toEqual([20, 20]);
    expect(Array.from(t.arrays.startIndices)).toEqual([0, 4, 8, 12, 16]);
  });
  it('says where each ring of the bundle went', () => {
    expect(Array.from(t.moved!)).toEqual([0, 2, 1, 3]);
  });
  it('gives each tile its vertex range, box, and tallest ring', () => {
    expect(t.tiles![0]).toMatchObject({ v0: 0, v1: 8, box: [0, 0, 30, 30], top: 12 });
    expect(t.tiles![2]).toMatchObject({ v0: 12, v1: 16, box: [0, 150, 10, 160], top: 13 });
  });
  it('slices binary data by a tile without copying its attributes', () => {
    const d = { length: t.count, startIndices: t.arrays.startIndices as Uint32Array,
      attributes: { getPolygon: { value: t.arrays.positions as Float32Array, size: 2 } } };
    const s = slice(d, t.tiles![1]);
    expect(s.length).toBe(1);
    expect(Array.from(s.startIndices)).toEqual([0, 4]);
    expect(s.attributes.getPolygon.value.buffer).toBe(d.attributes.getPolygon.value.buffer);
    expect(Array.from(s.attributes.getPolygon.value.subarray(0, 2))).toEqual([150, 0]);
  });
  it('finds the polygons of a geometry made in the bundle order', () => {
    // two roof polygons for ring 0, none for ring 1, one each for rings 2 and 3 (three vertices each)
    const owner = new Uint32Array([0, 0, 2, 3]);
    const g = { count: 4, startIndices: new Uint32Array([0, 3, 6, 9, 12]), owner };
    expect(tileRanges(g, t.tiles!)).toEqual([{ i0: 0, i1: 2, v0: 0, v1: 6 }, { i0: 2, i1: 3, v0: 6, v1: 9 }, { i0: 3, i1: 4, v0: 9, v1: 12 }]);
  });
  it('moves a building split into parts whole, and its anchor with it', () => {
    // ring 1 continues ring 0 (one building in two parts), though its own centre lies in the next cell
    const s = bundle([[150, 0], [95, 0], [0, 0]]);
    s.arrays.cont = new Uint8Array([0, 1, 0]);
    s.meta = { anchors: [[0, [1, 2]]] };
    const u = tiled(s, 100);
    expect(Array.from(u.arrays.height)).toEqual([12, 10, 11]);
    expect(Array.from(u.arrays.cont)).toEqual([0, 0, 1]);
    expect(u.meta.anchors).toEqual([[1, [1, 2]]]);
  });
  it('leaves a tiled bundle, or a copy of one, as it is', () => {
    const copy = { ...t };
    expect(tiled(copy, 100)).toBe(copy);
  });
  it('leaves an empty bundle as it is', () => {
    const e = bundle([]);
    expect(tiled(e)).toBe(e);
  });
});
