import { describe, expect, it } from 'vitest';
import { Grow, letGo } from '../src/let_go';
import { tiled } from '../src/scene/tiles';
import type { LayerData } from '../src/load';

describe('letGo', () => {
  it('empties the array and every other of its buffer, and takes one already empty or missing', () => {
    const a = new Float32Array(8), b = a.subarray(2);
    letGo(a, null, undefined);
    expect(a.length).toBe(0); expect(b.length).toBe(0);
    letGo(a);
  });
});
describe('Grow', () => {
  it('holds what a list given to the same kind of array would', () => {
    const xs = Array.from({ length: 1000 }, (_, i) => i * 0.77 - 3), f = new Grow(Float32Array, 4), u = new Grow(Uint8Array, 4);
    for (const x of xs) { f.push(x); u.push(x + 3); }
    expect(f.length).toBe(1000);
    expect(f.done()).toEqual(new Float32Array(xs));
    expect(u.done()).toEqual(new Uint8Array(xs.map(x => x + 3)));
  });
});
describe('tiled, the bundle spent', () => {
  const bundle = (): LayerData => {
    const n = 40, si = new Uint32Array(n + 1), pos: number[] = [];
    for (let i = 0; i < n; i++) { const x = (i * 37) % 300, y = (i * 53) % 300; pos.push(x, y, x + 5, y, x + 5, y + 5, x, y + 5, x, y); si[i + 1] = pos.length / 2; }
    return { count: n, meta: {}, arrays: { startIndices: si, positions: new Float32Array(pos), height: new Float32Array(n).map((_, i) => i), start: new Float32Array(n).fill(1900), end: new Float32Array(n).fill(9999),
      triangles: new Uint16Array(n * 6).map((_, i) => [0, 1, 2, 0, 2, 3][i % 6]), triangleCount: new Uint8Array(n).fill(2) } } as unknown as LayerData;
  };
  it('gives the same tiles and leaves the bundle empty', () => {
    const b = bundle(), kept = tiled(bundle(), 100), spent = tiled(b, 100, true);
    expect(spent).toEqual(kept);
    expect(b.count).toBe(0); expect(b.arrays).toEqual({});
  });
});
