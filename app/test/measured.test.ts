/** Measured roofs cut into the outlines at load (scene/measured.ts; pipeline/roof_shapes.py). */
import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { lodSets } from '../src/scene/lod';
import { buildingLookArrays, groupsOf, surfaceArrays } from '../src/scene/look/materials';
import { gableRoofs } from '../src/scene/look/roofs';
import { rooftops } from '../src/scene/look/rooftops';
import { cutRing, earTriangles, exportedSize, measureRoofs, ringArea, STEP_CODE } from '../src/scene/measured';
import { buildingRings } from '../src/scene/pick_building';
import { ringBases, type TerrainData } from '../src/scene/terrain';
import { tiled } from '../src/scene/tiles';

const rect = (x: number, y: number, w: number, d: number) => [x, y, x, y + d, x + w, y + d, x + w, y, x, y];   // clockwise, closed: edge 0 runs north
const FLAT = 0, GABLE_U = 3, GABLE_V = 4, CUT_U = 5;
const code = (...v: number[]) => v.flatMap(x => { const o = []; while (x > 127) { o.push((x & 127) | 128); x >>= 7; } o.push(x); return o; });
function bundle(rings: number[][], roofRing: number[], roofCode: number[], kind = 2, start = 1950): LayerData {
  const n = rings.length, si = [0];
  for (const r of rings) si.push(si[si.length - 1] + r.length / 2);
  return { count: n, arrays: {
    positions: new Float32Array(rings.flat()), startIndices: new Uint32Array(si), kind: new Uint8Array(n).fill(kind), tier: new Uint8Array(n), cont: new Uint8Array(n),
    start: new Float32Array(n).fill(start), end: new Float32Array(n).fill(9999), height: new Float32Array(n).fill(8), walls: new Uint8Array(si[n]).fill(1),
    triangles: new Uint16Array(Array.from({ length: n }, () => [0, 1, 2, 0, 2, 3]).flat()), triangleCount: new Uint16Array(n).fill(6),
    roofRing: new Uint32Array(roofRing), roofCode: new Uint8Array(roofCode) }, meta: {} };
}
/** Three houses 8 m wide and 14 deep; the middle one is 8 m tall for 9 m from the south, and 5 m tall behind. */
const cutHouse = () => bundle([rect(0, 0, 8, 14), rect(20, 0, 8, 14), rect(40, 0, 8, 14)], [1], code(0, CUT_U + 8 * 90, FLAT + 8 * 80, FLAT + 8 * 50));
/** One house, its ridge 8 m up along its long side, its eaves at 6. */
const gabled = () => bundle([rect(0, 0, 8, 14)], [0], code(0, GABLE_V + 8 * 80, 50, 0));
const zs = (r: { positions: Float32Array; owner: Uint32Array; startIndices: Uint32Array }, i: number) => [...r.owner].flatMap((o, p) => (o === i
  ? [...r.positions.subarray(r.startIndices[p] * 3, r.startIndices[p + 1] * 3)].filter((_, k) => k % 3 === 2) : []));

describe('measured roofs', () => {
  it("keeps a commercial building's shopfront or its lack, whatever its roof measures", () => {
    const shop = (h: number, w: number, d: number, roofs: number[]) => {   // the shop bit without and with the measured roof
      const at = () => { const b = bundle([rect(0, 0, w, d)], [0], code(0, ...roofs), 4); (b.arrays.height as Float32Array).fill(h); return b; };
      const { roofRing: _r, roofCode: _c, ...arrays } = at().arrays, bit = (b: LayerData) => buildingLookArrays(b).look[0] % 2;
      return [bit({ ...at(), arrays }), bit(measureRoofs(at()))];
    };
    expect(shop(8, 10, 14, [FLAT + 8 * 55])).toEqual([1, 1]);                                     // measured under 6 m
    expect(shop(5.5, 10, 14, [FLAT + 8 * 80])).toEqual([0, 0]);                                   // measured over it
    // plant on a wide roof 6.1 m up takes the walls below 6 m, cut into pieces or not; a small roof carries none
    expect(shop(6.1, 30, 30, [FLAT + 8 * 65])).toEqual([0, 0]);
    expect(shop(6.1, 30, 30, [CUT_U + 8 * 90, FLAT + 8 * 65, FLAT + 8 * 50])).toEqual([0, 0]);
    expect(shop(6.1, 10, 14, [FLAT + 8 * 65])).toEqual([1, 1]);
  });
  it('cuts an outline in place, its pieces one building after its first ring', () => {
    const m = measureRoofs(cutHouse()), si = m.arrays.startIndices as Uint32Array, P = m.arrays.positions as Float32Array;
    expect(m.count).toBe(4);
    expect([...m.moved!]).toEqual([0, 1, 3]);
    expect([...m.arrays.height].slice(1, 3)).toEqual([8, 5]);
    expect([...m.arrays.cont]).toEqual([0, 0, 2, 0]);
    expect([1, 2].map(i => ringArea(P.subarray(si[i] * 2, si[i + 1] * 2)))).toEqual([72, 40]);
    for (let i = 0; i < 4; i++) expect([P[si[i] * 2], P[si[i] * 2 + 1]]).toEqual([P[si[i + 1] * 2 - 2], P[si[i + 1] * 2 - 1]]);
    expect(buildingRings(m, 2)).toEqual([1, 3]);
    expect(exportedSize(m)).toEqual({ count: 3, vertices: 15 });
    // the walls along the cut show windows over the lower roof on the tall side, and none on the low one
    expect([...(m.arrays.walls as Uint8Array).subarray(5, 9)].filter(w => w !== 1)).toEqual([9]);
    expect([...(m.arrays.walls as Uint8Array).subarray(10, 14)].filter(w => w !== 1)).toEqual([STEP_CODE]);
    expect([...m.arrays.triangleCount]).toEqual([6, 6, 6, 6]);
  });
  it('leaves the outlines as they are without them', () => {
    const m = measureRoofs(cutHouse(), false);
    expect(m.count).toBe(3);
    expect(m.arrays.roof).toBeUndefined();
    expect(m.arrays.roofRing).toBeUndefined();
  });
  it('cuts a U in its two arms, each on its own', () => {
    const u = [0, 0, 0, 10, 3, 10, 3, 4, 7, 4, 7, 10, 10, 10, 10, 0], p = { xy: u, w: u.slice(0, 8).map(() => 1) };
    const [lo, hi] = cutRing(p, (_, y) => y - 6, 0);
    expect(hi.map(r => ringArea(r.xy))).toEqual([12, 12]);
    expect(lo.map(r => ringArea(r.xy))).toEqual([52]);
    const t = earTriangles(u, 8);
    let s = 0;
    for (let k = 0; k < t.length; k += 3) s += ringArea([0, 1, 2].flatMap(j => [u[t[k + j] * 2], u[t[k + j] * 2 + 1]]));
    expect(t.length).toBe(18);
    expect(s).toBeCloseTo(76, 5);
  });
  it('stands a gable whose slopes meet on its walls, with illustrative detail on and off', () => {
    for (const byRule of [true, false]) {
      const r = gableRoofs(measureRoofs(gabled()), byRule);
      expect(r.count).toBe(4);   // two slopes and two ends
      expect(r.eave[0]).toBe(6);
      expect(Math.max(...zs(r, 0))).toBeCloseTo(8, 4);
      expect(new Set([...Array(r.positions.length / 3).keys()].filter(v => r.positions[v * 3 + 2] > 7.9).map(v => r.positions[v * 3].toFixed(3)))).toEqual(new Set(['4.000']));
    }
    expect(gableRoofs(measureRoofs(bundle([rect(0, 0, 8, 14)], [0], code(0, GABLE_U + 8 * 80, 25, 0)))).eave[0]).toBeCloseTo(6.25, 2);
  });
  it('draws no gable by rule on a roof measured flat', () => {
    const flat = bundle([rect(0, 0, 8, 14)], [0], code(0, FLAT + 8 * 70));
    expect(gableRoofs(measureRoofs(flat, false)).count).toBeGreaterThan(0);
    expect(gableRoofs(measureRoofs(flat)).count).toBe(0);
  });
  it('classes a building by the City\'s height, and puts no structures on a cut one', () => {
    const b = measureRoofs(cutHouse()), g = groupsOf(b);
    expect([g.top[1], g.top[2]]).toEqual([8, 8]);
    expect(g.split[1] && g.split[2]).toBe(1);
    expect(rooftops(b).structures).toBe(0);
  });
  it('stands plant on each large flat level of a measured roof, at the height the survey found', () => {
    const big = (ring: number[], codes: number[]) => rooftops(measureRoofs(bundle([rect(0, 0, 40, 60)], ring, codes, 4)));
    const one = big([0], code(0, FLAT + 8 * 80)), cut = big([0], code(0, CUT_U + 8 * 300, FLAT + 8 * 80, FLAT + 8 * 110));
    for (const r of [one, cut]) { expect(r.structures).toBeGreaterThan(1); expect(Math.max(...r.drop)).toBe(0); }
    expect(new Set(cut.owner)).toEqual(new Set([0, 1]));
    expect(Math.max(...zs(cut, 0))).toBeLessThan(11); expect(Math.min(...zs(cut, 1))).toBeGreaterThan(9.9);
  });
  it('gives the walls the same angle and offset to the last bit, which their awnings and shopfronts are hashed from', () => {
    const at = (v: number) => Math.round(v * 10) * 0.1, far = [rect(-8123.4, 9876.7, 8.3, 14.1), rect(-8113.3, 9871.9, 8.3, 14.1)].map(r => r.map(at));
    const make = () => bundle(far, [0, 1], code(0, CUT_U + 8 * 90, FLAT + 8 * 80, FLAT + 8 * 50, 0, CUT_U + 8 * 70, FLAT + 8 * 80, FLAT + 8 * 50));
    const a = buildingLookArrays(measureRoofs(make(), false)).look, m = measureRoofs(make()), b = buildingLookArrays(m).look;
    for (const i of [0, 1]) for (const k of [1, 2]) expect(b[m.moved![i] * 3 + k]).toBe(a[i * 3 + k]);
  });
  it('leaves the brick of a row as it was', () => {
    const rings = Array.from({ length: 12 }, (_, i) => rect(i * 5, 0, 5, 14));
    const b = bundle(rings, [0, 2, 4, 6, 8, 10], Array.from({ length: 6 }, () => code(0, CUT_U + 8 * 90, FLAT + 8 * 80, FLAT + 8 * 50)).flat(), 0, 1910);
    const m = measureRoofs(b), a = surfaceArrays(measureRoofs(b, false)).color, c = surfaceArrays(m).color;
    for (let i = 0; i < 12; i++) for (let k = m.moved![i]; k < (m.moved![i + 1] ?? m.count); k++) expect([...c.subarray(k * 4, k * 4 + 4)]).toEqual([...a.subarray(i * 4, i * 4 + 4)]);
  });
  it('is one outline in the far band', () => {
    const t = tiled(measureRoofs(cutHouse())), s = lodSets(t).low, plain = lodSets(tiled(measureRoofs(cutHouse(), false))).low;
    expect(s.count).toBe(3);
    expect([...s.positions].sort()).toEqual([...plain.positions].sort());
  });
  it('says where each exported ring went, through the tiles', () => {
    const b = measureRoofs(cutHouse()), t = tiled(b), at = (d: LayerData, i: number) => (d.arrays.positions as Float32Array)[(d.arrays.startIndices as Uint32Array)[i] * 2];
    for (let i = 0; i < 3; i++) expect(at(t, t.moved![i])).toBe(at(b, b.moved![i]));
    expect(groupsOf(t).whole.get(t.moved![1])).toEqual(new Float32Array(rect(20, 0, 8, 14)));
  });
  it('stands all the pieces of a building on its lowest ground', () => {
    const n = 40, cell = 10, rg = new Uint16Array(n * n * 2);   // rising 0.1 m a metre to the north
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) rg[(r * n + c) * 2] = Math.round(((-100 + (r + 0.5) * cell) * 0.1 + 20) * 100);
    const b = ringBases({ x0: -100, y0: -100, nx: n, ny: n, cell_m: cell, rg } as unknown as TerrainData, measureRoofs(cutHouse()));
    expect(b[2]).toBe(b[1]);
    expect(b[1]).toBeCloseTo(b[0], 5);
  });
});
