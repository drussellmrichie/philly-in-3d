import { describe, expect, it } from 'vitest';
import { CROWN_LOBES, crownAt, crownFit, crownPicture, crownTree, indexed, meanHalfWidth } from '../src/scene/crown';
import { TREE_GREENS, TREE_KIND_GREENS } from '../src/scene/palette';

type V = [number, number, number];
const TURNS = [0, 0.7, 1.9, 3.1, 4.4, 5.6];

describe("the measured trees' crown (scene/crown.ts)", () => {
  it('stays inside the size the LiDAR gave it, and nearly fills it', () => {
    for (const [x, y, z, r] of CROWN_LOBES) {
      expect(Math.hypot(x, y, z) + r).toBeLessThanOrEqual(1.001);
      expect(Math.hypot(x, y, z)).toBeLessThan(r > 0.5 ? r : 0.6);   // the middle lies in every big ball, and a small one's miss stays inside them
    }
    const p = crownTree(1, 6).normals, c = crownTree(1, 6).colors;
    for (const turn of TURNS) {
      const width: number[] = [];
      for (let k = 0; k < 24; k++) {
        const a = k / 24 * Math.PI, u = [Math.cos(a), Math.sin(a)];
        let lo = 0, hi = 0;
        for (let i = 0; i < p.length / 3; i++) if (c[4 * i + 3] === 0) {
          const d: V = [p[3 * i], p[3 * i + 1], p[3 * i + 2]], s = (d[0] * u[0] + d[1] * u[1]) * crownAt(d, turn);
          lo = Math.min(lo, s); hi = Math.max(hi, s);
        }
        width.push((hi - lo) / 2);
      }
      expect(Math.max(...width)).toBeLessThanOrEqual(1.001);
      expect(width.reduce((a, b) => a + b) / width.length).toBeGreaterThan(0.88);
    }
  });

  it('is drawn on the page as wide and as tall as measured', () => {
    for (const m of [crownTree(1, 6), crownTree(0, 4)]) {
      const q: V[] = [];
      for (let i = 0; i < m.positions.length / 3; i++) if (m.colors[4 * i + 3] === 0) q.push([m.positions[3 * i], m.positions[3 * i + 1], m.positions[3 * i + 2]]);
      expect(meanHalfWidth(q)).toBeCloseTo(1, 3);
      expect(Math.max(...q.map(p => p[2]))).toBeCloseTo(1, 5);
      expect(Math.min(...q.map(p => p[2]))).toBeCloseTo(-1, 5);
    }
  });

  it('needs only a small fit to its measured size in a film', () => {
    const { across, up } = crownFit();
    expect(across).toBeGreaterThan(1); expect(across).toBeLessThan(1.08);
    expect(up).toBeGreaterThan(1); expect(up).toBeLessThan(1.12);
  });

  it('has a picture whose leaves face outward, the same each time', () => {
    const n = 32, a = crownPicture(n);
    expect(a).toEqual(crownPicture(n));
    const at = (i: number, j: number) => [...a.slice((j * n + i) * 4, (j * n + i) * 4 + 4)];
    expect(at(n / 2, n / 2)[2]).toBeGreaterThan(160);    // the top faces up
    expect(at(0, 0)[2]).toBeLessThan(110);               // the corners, the underside, down
    let open = 0; for (let k = 3; k < a.length; k += 4) open += a[k];
    expect(open / (n * n) / 255).toBeGreaterThan(0.5);
  });

  it('is the same mesh with its shared corners kept once', () => {
    for (const [cuts, sides, most] of [[1, 6, 70], [2, 8, 200], [3, 10, 690]]) {
      const m = crownTree(cuts, sides), q = indexed(m);
      expect(q.positions.length / 3).toBeLessThan(most);
      expect(q.indices.length).toBe(m.positions.length / 3);
      for (const [a, b, n] of [[m.positions, q.positions, 3], [m.normals, q.normals, 3], [m.colors, q.colors, 4]] as [Float32Array, Float32Array, number][])
        q.indices.forEach((k, i) => { for (let c = 0; c < n; c++) if (Math.abs(a[n * i + c] - b[n * k + c]) > 2e-5) throw new Error(`corner ${i} differs`); });
    }
  });

  it('takes no more triangles than a smooth crown did', () => {
    const tris = (cuts: number, sides: number) => crownTree(cuts, sides).positions.length / 9;
    expect(tris(1, 6)).toBeLessThanOrEqual(110);
    expect(tris(0, 4)).toBeLessThanOrEqual(28);
  });

  it("takes greens well under brick's saturation (DESIGN.md 10.2's saturation order, and its reason for the trees)", () => {
    const sat = (c: readonly number[]) => (Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))) / Math.max(...c.slice(0, 3));
    for (const t of [...TREE_GREENS, ...TREE_KIND_GREENS.flat()]) expect(sat(t)).toBeLessThan(0.4);
  });
});
