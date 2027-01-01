import { describe, expect, it } from 'vitest';
import { landmarkSubset } from '../src/scene/layers';
import { SHADOW_MAX_M, SUN_DIRECTION } from '../src/scene/palette';
import { addBases, terrainState, type TerrainData } from '../src/scene/terrain';
import type { LayerData } from '../src/load';

/** Ground whose height, metres, is `f` of x. */
function ground(f: (x: number) => number): TerrainData {
  const n = 80, cell = 5, rg = new Uint16Array(n * n * 2);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) rg[(r * n + c) * 2] = Math.round((f(-200 + (c + 0.5) * cell) + 10) * 100);
  return { x0: -200, y0: -200, nx: n, ny: n, cell_m: cell, rg };
}
const square = (x: number, w = 20) => [x, 0, x, w, x + w, w, x + w, 0];
/** Landmark parts, each [x, underside, top], and what addBases makes of the layer `id`'s data. */
function cast(parts: [number, number, number][], t: TerrainData, id = 'landmark-shadows') {
  const n = parts.length, b = {
    count: n,
    arrays: {
      positions: new Float32Array(parts.flatMap(p => square(p[0]))), startIndices: Uint32Array.from({ length: n + 1 }, (_, i) => i * 4),
      start: new Float32Array(n).fill(1900), end: new Float32Array(n).fill(9999),
      height: new Float32Array(parts.map(p => p[2])), tier: new Uint8Array(n).fill(1), conf: new Uint8Array(n),
    },
    meta: { landmark_base: parts.flatMap((p, i) => (p[1] ? [[i, p[1]]] : [])) },
  } as unknown as LayerData;
  const lm = landmarkSubset(b), each = (a: Float32Array) => Float32Array.from({ length: n * 4 }, (_, v) => a[v >> 2]);
  const data = { length: n, startIndices: lm.arrays.startIndices as Uint32Array, raise: lm.arrays.base as Float32Array, attributes: {
    getPolygon: { value: lm.arrays.positions as Float32Array, size: 2 }, getElevation: { value: each(lm.arrays.span as Float32Array), size: 1 },
  } as Record<string, { value: Float32Array; size: number }> };
  addBases(t, id, data, b, () => null);
  const at = (i: number) => ({ x: data.attributes.getPolygon.value[i * 8], y: data.attributes.getPolygon.value[i * 8 + 1],
    span: data.attributes.getElevation.value[i * 4], base: data.attributes.getTgBase.value[i * 4] });
  return { data, lm, at };
}
// metres of shadow, east and north, per metre of height
const E = SUN_DIRECTION[0] / -SUN_DIRECTION[2], N = SUN_DIRECTION[1] / -SUN_DIRECTION[2], PER = Math.hypot(E, N);

describe('the shadow of a landmark part', () => {
  it('standing on another part reaches as far as its full height throws it, on the ground', () => {
    const { at } = cast([[0, 0, 10], [0, 10, 30]], ground(() => 3)), a = at(0), b = at(1);
    expect(b.base).toBeCloseTo(a.base, 4);                       // both on the ground
    expect(b.base).toBeCloseTo(3 * terrainState.exag, 1);
    expect(b.x).toBeCloseTo(10 * E, 3);                          // it starts where the lower part's shadow ends
    expect(b.y).toBeCloseTo(10 * N, 3);
    expect(b.y + b.span * N).toBeCloseTo(30 * N, 3);             // and ends where a 30 m wall's does
  });
  it('over open air lies clear of its foot and is as long as its own thickness', () => {
    const { at } = cast([[0, 0, 5], [40, 25, 25.5]], ground(() => 0)), yard = at(1);
    expect(yard.x).toBeCloseTo(40 + 25 * E, 3);
    expect(yard.y).toBeCloseTo(25 * N, 3);
    expect(yard.span).toBeCloseTo(0.5, 4);
    expect(yard.base).toBeCloseTo(0, 1);
  });
  it('on the ground is unchanged: its own outline, height, and base', () => {
    const t = ground(() => 3), { data, lm } = cast([[0, 0, 10], [40, 0, 20]], t), same = cast([[0, 0, 10], [40, 0, 20]], t, 'landmarks').data;
    expect(data.attributes.getPolygon.value).toBe(lm.arrays.positions);
    expect(data.attributes.getElevation.value).toEqual(same.attributes.getElevation.value);
    expect(data.attributes.getTgBase.value).toEqual(same.attributes.getTgBase.value);
  });
  it('over a slope is thrown from its height over the drawn ground under it', () => {
    // two parts touching: the ground falls 1 m under the second, 2 m as drawn
    const t = ground(x => (x < 25 ? 6 : 5)), { at } = cast([[0, 0, 10], [0, 0, 10], [0, 0, 10], [19, 10, 12]], t), up = at(0), low = at(3);
    expect(at(1).base - low.base).toBeLessThanOrEqual(1e-3);     // the group stands at its lowest ground
    expect(low.y - up.y).toBeCloseTo(10 * N, 3);
  });
  it('over a bank is cast on the ground there, from the drop too', () => {
    const t = ground(x => (x < 45 ? 12 : 2)), { at } = cast([[0, 0, 10], [0, 0, 10], [19, 0, 10], [38, 10, 12]], t);
    const drop = at(0).base - at(3).base;                        // 10 m of bank, doubled as the hills are
    expect(drop).toBeCloseTo(10 * terrainState.exag, 1);
    expect(at(3).y).toBeCloseTo((10 + drop) * N, 2);
    expect(at(3).span).toBeCloseTo(2, 3);
  });
  it('is pushed no farther than SHADOW_MAX_M, as every shadow is', () => {
    const { at } = cast([[0, 0, 40], [0, 40, 100], [0, 120, 150]], ground(() => 0));
    expect(Math.hypot(at(1).x, at(1).y) + at(1).span * PER).toBeCloseTo(SHADOW_MAX_M, 2);
    expect(Math.hypot(at(2).x, at(2).y)).toBeCloseTo(SHADOW_MAX_M, 2);
    expect(at(2).span).toBeCloseTo(0, 5);
  });
  it('leaves the outline the building itself is drawn and picked by where it is', () => {
    const { data, lm } = cast([[0, 0, 10], [0, 10, 30]], ground(() => 0));
    expect(data.attributes.getPolygon.value).not.toBe(lm.arrays.positions);
    expect(Array.from(lm.arrays.positions as Float32Array)).toEqual([...square(0), ...square(0)]);
    const drawn = cast([[0, 0, 10], [0, 10, 30]], ground(() => 0), 'landmarks');
    expect(drawn.data.attributes.getPolygon.value).toBe(drawn.lm.arrays.positions);
    expect(drawn.at(1).base).toBeCloseTo(10, 1);
  });
});
