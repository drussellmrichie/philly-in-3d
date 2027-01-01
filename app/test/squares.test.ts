import { describe, expect, it } from 'vitest';
import { balustrade, inset, SquareBuilder } from '../src/scene/squares/parts';
import { SQUARES } from '../src/scene/squares';
import { franklinMesh } from '../src/scene/squares/franklin';
import { FRANKLIN_SQUARE_NEAR } from '../src/scene/squares/franklin_buildings';
import { loganMesh } from '../src/scene/squares/logan';
import logan from '../src/scene/squares/logan.json';
import frank from '../src/scene/squares/franklin.json';
import { Builder } from '../src/scene/detail/build';
import { GUARD_HOUSES_NEAR } from '../src/scene/squares/guard_houses';
import { rittenhouseMesh } from '../src/scene/squares/rittenhouse';
import plan from '../src/scene/squares/rittenhouse.json';
import { washingtonMesh } from '../src/scene/squares/washington';
import wash from '../src/scene/squares/washington.json';

const slope = (u: number, v: number) => 0.4 - 0.01 * Math.hypot(u, v);
describe('the squares modelled from measurement', () => {
  it('stand where their plans put them', () => { for (const q of SQUARES) expect(q.place).toEqual({ rittenhouse: plan, washington: wash, franklin: frank, logan }[q.id].place); });
  it('makes Rittenhouse Square, on its ground and inside its triangle budget', () => {
    const m = rittenhouseMesh(slope, [0.4, 0.3]);
    console.log(`Rittenhouse Square: ${m.triangles} triangles, ${m.vertices} vertices, ${m.balusters} balusters`);
    expect(m.triangles).toBeLessThan(110_000);
    for (let i = 0; i < m.vertices; i++) {
      const [u, v, z] = m.positions.subarray(i * 3, i * 3 + 3);
      if (!Number.isFinite(u + v + z) || Math.hypot(u, v) > 112 || z > slope(u, v) + 6.5 || z < slope(u, v) - 2.2) throw new Error(`a point out of place: ${u}, ${v}, ${z}`);
    }
    // the plaza's walls held 592 balusters when they were restored (docs/sources.md)
    expect(Math.abs(m.balusters - 592)).toBeLessThan(40);
  });
  it('makes Washington Square, on its ground and inside its triangle budget', () => {
    const m = washingtonMesh(slope, [0.4, 0.3]);
    console.log(`Washington Square: ${m.triangles} triangles, ${m.vertices} vertices`);
    expect(m.triangles).toBeLessThan(80_000);
    for (let i = 0; i < m.vertices; i++) {
      const [u, v, z] = m.positions.subarray(i * 3, i * 3 + 3);
      if (!Number.isFinite(u + v + z) || Math.max(Math.abs(u), Math.abs(v)) > 88 || z > slope(u, v) + 6 || z < slope(u, v) - 1.5) throw new Error(`a point out of place: ${u}, ${v}, ${z}`);
    }
  });
  it('makes Franklin Square and its buildings, on their ground and inside their triangle budgets', () => {
    const m = franklinMesh(slope, [0.4, 0.3]);
    console.log(`Franklin Square: ${m.triangles} triangles, ${m.vertices} vertices`);
    expect(m.triangles).toBeLessThan(130_000);
    for (let i = 0; i < m.vertices; i++) {
      const [u, v, z] = m.positions.subarray(i * 3, i * 3 + 3);
      if (!Number.isFinite(u + v + z) || Math.max(Math.abs(u), Math.abs(v)) > 88 || z > slope(u, v) + 7 || z < slope(u, v) - 1.5) throw new Error(`a point out of place: ${u}, ${v}, ${z}`);
    }
    for (const q of FRANKLIN_SQUARE_NEAR) {
      const b = new Builder(); for (const f of q.steps(b)) f();
      const h = b.mesh(); let top = 0;
      console.log(`${q.id}: ${h.triangles} triangles`);
      expect(h.triangles).toBeLessThan(q.id.endsWith('carousel') ? 20_000 : 3000);
      for (let i = 0; i < h.vertices; i++) { const p = h.positions.subarray(i * 3, i * 3 + 3); if (!Number.isFinite(p[0] + p[1] + p[2]) || Math.hypot(p[0], p[1]) > q.reach || p[2] < -0.6) throw new Error(`${q.id}: ${p}`); top = Math.max(top, p[2]); }
      expect(top).toBeLessThan(q.height);
    }
  });
  it('makes Logan Circle, on its ground and inside its triangle budget', () => {
    const m = loganMesh(slope, [0.4, 0.3]);
    console.log(`Logan Circle: ${m.triangles} triangles, ${m.vertices} vertices`);
    expect(m.triangles).toBeLessThan(60_000);
    for (let i = 0; i < m.vertices; i++) {
      const [u, v, z] = m.positions.subarray(i * 3, i * 3 + 3);
      if (!Number.isFinite(u + v + z) || Math.hypot(u, v) > 60 || z > slope(u, v) + 14.5 || z < slope(u, v) - 3) throw new Error(`a point out of place: ${u}, ${v}, ${z}`);
    }
  });
  it("holds the City's footprint of each guard house in its model's square, which it stands for", () => {
    wash.guard_houses.forEach((g, i) => {
      const [x0, y0, x1, y1] = GUARD_HOUSES_NEAR[i].square, u = g.block[0] - g.at[0], v = g.block[1] - g.at[1];
      expect(Math.min(u - x0, x1 - u, v - y0, y1 - v)).toBeGreaterThan(1);
    });
  });
  it('turns a wall and its ends outward', () => {
    const b = new SquareBuilder(() => 0); balustrade(b, [[0, 0], [0, 10]], 1, [0, 0]);
    const m = b.mesh(); let out = 0, all = 0;
    for (let t = 0; t < m.indices.length; t += 3) {
      const [i, j, k] = m.indices.subarray(t, t + 3), p = (n: number) => m.positions.subarray(n * 3, n * 3 + 3), [a, c, d] = [p(i), p(j), p(k)];
      const n = [(c[1] - a[1]) * (d[2] - a[2]) - (c[2] - a[2]) * (d[1] - a[1]), (c[2] - a[2]) * (d[0] - a[0]) - (c[0] - a[0]) * (d[2] - a[2]), (c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0])];
      if (Math.abs(n[1]) > 1e-4 && Math.abs(n[0]) + Math.abs(n[2]) < 1e-6 && (a[1] < 0.001 || a[1] > 9.999)) { all++; if (Math.sign(n[1]) === (a[1] > 5 ? 1 : -1)) out++; }
    }
    expect(all).toBeGreaterThan(4); expect(out).toBe(all);
  });
  it('moves an outline in', () => { expect(inset([[0, 0], [4, 0], [4, 4], [0, 4]], 1)).toEqual([[1, 1], [3, 1], [3, 3], [1, 3]]); });
});
