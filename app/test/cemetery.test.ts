import { describe, expect, it } from 'vitest';
import { CEMETERY, cemeteryAngle, cemeteryColor, cemeteryHash, type CemeteryMeta } from '../src/scene/look/cemetery';
import { FORMS, stoneArrays, STONES, stonesNear, wallArrays, wallPiece, type Graves } from '../src/scene/headstones';
import { packMark } from '../src/scene/look/markings';

describe('cemetery colour code', () => {
  it('carries the kind in red and the row angle, folded to [0, pi), in green', () => {
    expect(cemeteryColor(0, 0)).toEqual([0, 0, 80, 255]);
    expect(cemeteryColor(1, Math.PI / 2)).toEqual([60, 128, 80, 255]);
    expect(new Set([0, 1, 2, 3, 4].map(k => Math.floor(cemeteryColor(k, 0)[0] / 60 + 0.5))).size).toBe(5);
    // a direction and its reverse are the same rows
    expect(cemeteryColor(0, -Math.PI / 4)[1]).toBe(cemeteryColor(0, (3 * Math.PI) / 4)[1]);
  });
});

describe('standing headstones', () => {
  const meta: CemeteryMeta = { rowM: 3.2, pitchM: 1.3, stoneW: 0.8, stoneD: 0.25, keep: 0.8 };
  // a 60 by 40 m field in two triangles, and the same ground again as lawn
  const g = (kind: number[], angle = 0.4): Graves => ({ count: 2, meta, arrays: { startIndices: [0, 4, 8], indices: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
    positions: [0, 0, 60, 0, 60, 40, 0, 40, 100, 0, 160, 0, 160, 40, 100, 40], kind, start: [2024, 2024], end: [9999, 9999], angle: [angle, angle] } });

  it('stand in rows inside the grave field, and none on lawn or a drive', () => {
    const s = stonesNear(g([CEMETERY.field, CEMETERY.lawn]), 2026, 50, 20, 500);
    expect(s.every(([x, y]) => x >= 0 && x <= 60 && y >= 0 && y <= 40)).toBe(true);
    expect(s.length / 2400).toBeGreaterThan(0.8 * 0.8 / (3.2 * 1.3));
    expect(s.length / 2400).toBeLessThan(1.2 * 0.8 / (3.2 * 1.3));
    const a = cemeteryAngle(0.4);
    for (const [x, y, , row] of s) expect(-x * Math.sin(a) + y * Math.cos(a)).toBeCloseTo(row * 3.2 + 0.125, 6);
    expect(new Set(s.map(q => `${q[3]},${q[4]}`)).size).toBe(s.length);          // none twice on the triangles' shared side
    expect(stonesNear(g([CEMETERY.drive, CEMETERY.lawnShaded]), 2026, 50, 20, 500)).toHaveLength(0);
    expect(stonesNear(g([CEMETERY.fieldShaded, CEMETERY.lawn]), 2020, 50, 20, 500)).toHaveLength(0);
  });
  it('stand off their rows in an old ground, still inside the field and none twice', () => {
    const f = g([CEMETERY.field, CEMETERY.lawn]), s = stonesNear({ ...f, arrays: { ...f.arrays, share: [40, 40] } }, 2026, 50, 20, 500);
    expect(s.every(([x, y]) => x >= 0 && x <= 60 && y >= 0 && y <= 40)).toBe(true);
    expect(new Set(s.map(q => `${q[3]},${q[4]}`)).size).toBe(s.length);
    expect(s.length / 2400).toBeGreaterThan(0.8 * 0.4 / (3.2 * 1.3));
    expect(s.length / 2400).toBeLessThan(1.2 * 0.4 / (3.2 * 1.3));
  });
  it('are all alike where every place is filled', () => {
    const f = g([CEMETERY.field, CEMETERY.lawn]), s = stonesNear({ ...f, arrays: { ...f.arrays, share: [100, 100] } }, 2026, 50, 20, 500);
    expect(new Set(s.map(q => q.slice(5).join())).size).toBe(1);
    expect(Object.keys(stoneArrays(s, 30, 20, 160))).toEqual(['tablet']);
  });
  it('are the same stones wherever the eye is, and a slab each from farther off', () => {
    const f = g([CEMETERY.field, CEMETERY.fieldShaded]), key = (q: number[]) => q.join();
    const all = new Set(stonesNear(f, 2026, 80, 20, 500).map(key)), some = stonesNear(f, 2026, 20, 20, 30);
    expect(some.length).toBeGreaterThan(100);
    expect(some.every(q => all.has(key(q)))).toBe(true);
    const n = (d: ReturnType<typeof stoneArrays>) => Object.values(d).reduce((t, v) => t + v.length, 0);
    expect(n(stoneArrays(some, 20, 20, 160))).toBe(some.length);
    expect(Object.keys(stoneArrays(some, 120, 20, 160))).toEqual(['slab']);
  });
  it('have small meshes, and shares that add up', () => {
    for (const [k, m] of Object.entries(STONES)) expect(m().count / 3, k).toBeLessThanOrEqual(k === 'slab' ? 10 : 32);
    expect(FORMS.reduce((t, q) => t + q[1], 0)).toBeCloseTo(1);
    const h = Array.from({ length: 4000 }, (_, i) => cemeteryHash(i % 63 - 30, i));
    expect(h.reduce((a, b) => a + b) / h.length).toBeCloseTo(0.5, 1);
  });
});

describe('trolley rails in the markings code', () => {
  it('packs style 9 with a track width under 16 m', () => {
    const w = 1.581 + 2 * 0.075;
    const code = packMark(9, 0, w);
    const sr = Math.floor(code / 16);
    expect(Math.floor(sr / 2)).toBe(9);
    expect(sr - Math.floor(sr / 2) * 2).toBe(0);
    expect(code - sr * 16).toBeCloseTo(w, 5);
  });
});

describe('a ground\'s wall', () => {
  it('runs its line end to end in pieces, and its mesh is small', () => {
    const d = wallArrays([{ h: 1.1, t: 0.45, from: 2024, line: [[0, 0], [40, 0], [40, 30]] }]), s = d.attributes.instanceScales.value;
    expect(d.length).toBe(18);
    expect(Array.from({ length: d.length }, (_, i) => s[3 * i] - 0.02).reduce((a, b) => a + b)).toBeCloseTo(70, 3);
    const m = wallPiece();
    for (let i = 0; i < m.count; i++) {      // both faces are lit from outside
      if (Math.abs(m.normals[3 * i + 1]) > 0.9) expect(Math.sign(m.normals[3 * i + 1])).toBe(Math.sign(m.positions[3 * i + 1]));
    }
    expect(wallPiece().count / 3).toBeLessThanOrEqual(140);
  });
});
