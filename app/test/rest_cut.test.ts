import { describe, expect, it } from 'vitest';
import { RING_BLOCK, ringBlockStarts, structureBlocks } from '../src/scene/rest_cut';
import { ringMesh } from '../src/scene/terrain';

const triangles = (m: { positions: Float32Array; indices: Uint32Array }): string[] => {
  const out: string[] = [];
  for (let i = 0; i < m.indices.length; i += 3) out.push([0, 1, 2].map(k => { const v = m.indices[i + k] * 3; return `${m.positions[v]},${m.positions[v + 1]},${m.positions[v + 2]}`; }).join(' '));
  return out;
};

describe('the ground rings in blocks', () => {
  for (const hole of [false, true]) it(`holds the same triangles as by rows (hole ${hole})`, () => {
    const rows = ringMesh(64, hole, 4, false), blocks = ringMesh(64, hole, 4, true);
    expect(triangles(blocks as never).sort()).toEqual(triangles(rows as never).sort());
    expect(ringBlockStarts.get(rows.indices)).toBeUndefined();
  });
  it('keeps each block to its own cells, and covers the ring', () => {
    const n = 64, m = n / RING_BLOCK, mesh = ringMesh(n, false, 4, true), s = ringBlockStarts.get(mesh.indices)!;
    expect(s[0]).toBe(0); expect(s[m * m]).toBe(mesh.indices.length);
    for (let k = 0; k < m * m; k++) for (let q = s[k]; q < s[k + 1]; q++) {
      const v = mesh.indices[q], i = v % (n + 1), j = Math.floor(v / (n + 1)), bi = k % m, bj = Math.floor(k / m);
      expect(i >= bi * RING_BLOCK && i <= (bi + 1) * RING_BLOCK && j >= bj * RING_BLOCK && j <= (bj + 1) * RING_BLOCK).toBe(true);
    }
  });
});

describe('the structures in blocks', () => {
  it('has every box in one block, inside the block\'s rectangle', () => {
    const n = 10, starts = Array.from({ length: n + 1 }, (_, i) => i * 4), pos: number[] = [];
    for (let i = 0; i < n; i++) for (const [x, y] of [[0, 0], [5, 0], [5, 5], [0, 5]]) pos.push(i * 100 + x, y, 6);
    const b = structureBlocks(starts, n, pos, new Float32Array(n * 4).fill(2), new Float32Array(n * 4).fill(12), 12);
    expect([...b.first]).toEqual([0, 3, 6, 9, 10]);
    expect([...b.boxes.slice(0, 4)]).toEqual([0, 0, 205, 5]);
    expect(b.tall).toBe(8); expect([b.low, b.high]).toEqual([12, 12]);
  });
  it('leaves a tunnel\'s code out of the heights', () => {
    const b = structureBlocks([0, 3], 1, [0, 0, 1, 1, 0, 1, 1, 1, 1], null, [-9999, -9999, -9999], 12);
    expect(b.high).toBe(-Infinity); expect(b.low).toBe(Infinity);
  });
});
