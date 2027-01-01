import { describe, expect, it } from 'vitest';
import { cellFor, CELLS_M, coarser } from '../src/scene/model_far';

describe('a near model\'s coarser copy', () => {
  // a wall 10 m by 6 m with a moulding 0.1 m high along its top, and a knob 0.2 m across standing off it
  const positions = Float32Array.from([
    0, 0, 0, 10, 0, 0, 10, 0, 6, 0, 0, 6,                 // the wall
    0, 0, 6, 10, 0, 6, 10, 0, 6.1, 0, 0, 6.1,             // the moulding: long, and thin
    5.3, 0, 3.3, 5.45, 0, 3.3, 5.45, 0, 3.45, 5.3, 0, 3.45,   // the knob
  ]);
  const quad = (v: number) => [v, v + 1, v + 2, v, v + 2, v + 3], indices = Uint32Array.from([...quad(0), ...quad(4), ...quad(8)]);
  const mesh = { positions, indices, normals: new Int8Array(48), colors: Uint8Array.from({ length: 48 }, (_, i) => i), aux: new Float32Array(24) };
  it('keeps what is larger than a cell and leaves out what lies in one', () => {
    const c = coarser(mesh, 1);
    expect([...c.indices]).toEqual(quad(0));
    expect(c.positions.length).toBe(12);                 // only the wall's four corners
    expect([...c.colors]).toEqual([...mesh.colors.subarray(0, 16)]);
  });
  it('moves no corner by more than half a cell each way, and corners that met still meet', () => {
    const c = coarser(mesh, 0.05);                       // fine enough that every triangle stays, in the mesh's own order
    expect(c.positions.length).toBe(positions.length);
    for (let i = 0; i < positions.length; i++) expect(Math.abs(c.positions[i] - positions[i])).toBeLessThanOrEqual(0.025 + 1e-6);
    // the wall's top corners and the moulding's bottom ones are the same places
    expect([...c.positions.subarray(6, 9)]).toEqual([...c.positions.subarray(15, 18)]);
    expect([...c.positions.subarray(9, 12)]).toEqual([...c.positions.subarray(12, 15)]);
  });
  it('keeps a thin part that is long while its thickness spans two cells, and drops the triangles that fall flat', () => {
    // at 0.25 m the moulding (6 to 6.1 m) lies in one layer of cells: both its triangles have two corners together
    expect(coarser(mesh, 0.25).indices.length).toBe(6);
    expect(coarser(mesh, 0.05).indices.length).toBe(18);
  });
});

describe('the copy a model draws from', () => {
  it('is the whole model near, and coarser by steps with the distance', () => {
    expect(cellFor(0.5, 0.25, -1)).toBe(-1);
    expect(cellFor(1.5, 0.25, -1)).toBe(0);
    expect(cellFor(6, 0.25, -1)).toBe(2);
    expect(cellFor(1000, 0.25, -1)).toBe(CELLS_M.length - 1);
  });
  it('goes coarser only past a margin, and finer at once', () => {
    const at = CELLS_M[1] / (0.25 * 0.8);   // where the second cell just fits
    expect(cellFor(at * 1.05, 0.25, 0)).toBe(0);
    expect(cellFor(at * 1.05, 0.25, 1)).toBe(1);
    expect(cellFor(at * 1.2, 0.25, 0)).toBe(1);
    expect(cellFor(at * 0.95, 0.25, 1)).toBe(0);
  });
});
