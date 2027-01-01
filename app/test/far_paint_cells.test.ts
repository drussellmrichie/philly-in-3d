import { describe, expect, it } from 'vitest';
import { cellsMeeting, ringMesh } from '../src/scene/terrain';

// the far paint's ring copies draw only the cells near painted tiles (terrain.ts cellsMeeting): the triangles they keep
// must be the mesh's own, in its order, so the pixels drawn there are the whole mesh's
const tris = (idx: Uint32Array) => Array.from({ length: idx.length / 3 }, (_, t) => `${idx[3 * t]},${idx[3 * t + 1]},${idx[3 * t + 2]}`);

describe('cellsMeeting', () => {
  const n = 16, s = 10, origin: [number, number] = [100, 200];
  for (const hole of [false, true]) {
    const mesh = ringMesh(n, hole);
    it(`a box over the whole ring keeps every triangle (hole ${hole})`, () => {
      const out = cellsMeeting(mesh.indices, n, origin, s, [[0, 0, 1000, 1000]], 0);
      expect(Array.from(out)).toEqual(Array.from(mesh.indices));
    });
    it(`a small box keeps a run of the mesh's own triangles, in order (hole ${hole})`, () => {
      // cells i 2..3, j 1..2 (the box's edges inside them), and nothing else
      const out = cellsMeeting(mesh.indices, n, origin, s, [[125, 215, 135, 225]], 0);
      expect(out.length).toBe(4 * 6);
      const all = tris(mesh.indices), kept = tris(out);
      let at = -1;
      for (const t of kept) { const k = all.indexOf(t, at + 1); expect(k).toBeGreaterThan(at); at = k; }
      // every kept vertex lies in the cells' corners
      const xs = new Set<number>(), ys = new Set<number>();
      for (const v of out) { xs.add(mesh.positions[v * 3]); ys.add(mesh.positions[v * 3 + 1]); }
      expect([...xs].sort()).toEqual([2, 3, 4]);
      expect([...ys].sort()).toEqual([1, 2, 3]);
    });
    it(`the margin grows the box by whole cells it reaches (hole ${hole})`, () => {
      expect(cellsMeeting(mesh.indices, n, origin, s, [[125, 215, 135, 225]], 6).length).toBe(4 * 4 * 6);
    });
    it(`no box, no cells (hole ${hole})`, () => {
      expect(cellsMeeting(mesh.indices, n, origin, s, [], 10).length).toBe(0);
      expect(cellsMeeting(mesh.indices, n, origin, s, [[0, 0, 50, 50]], 0).length).toBe(0);
    });
  }
  it('leaves out the cells a finer ring always covers', () => {
    const mesh = ringMesh(n, true);
    const out = cellsMeeting(mesh.indices, n, origin, s, [[100 + 8 * s, 200 + 8 * s, 100 + 9 * s - 1, 200 + 9 * s - 1]], 0);
    expect(out.length).toBe(0);
  });
});
