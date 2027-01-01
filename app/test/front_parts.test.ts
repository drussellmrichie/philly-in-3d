import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { FACADE, FACADE_GLSL, facadeParts } from '../src/scene/look/facade';
import { frontWalls, partsFrame, partsMesh, PARTS_BAND_M, withFrontParts } from '../src/scene/look/front_parts';

// two houses, 5 x 12 m and 1 x 12 m, their south walls on the street; a landmark (tier 1) beside them
const ring = (x: number, w: number): number[] => [x, 0, x, 12, x + w, 12, x + w, 0, x, 0];
const b = { count: 3, arrays: {
  positions: Float32Array.from([...ring(0, 5), ...ring(5, 1), ...ring(20, 8)]), startIndices: Uint32Array.from([0, 5, 10, 15]),
  walls: Uint8Array.from([2, 3, 2, 1, 0, 2, 3, 2, 1, 0, 2, 3, 2, 1, 0]), tier: Uint8Array.from([0, 0, 1]),
  start: Float32Array.from([1900, 1900, 1900]), end: Float32Array.from([9999, 9999, 9999]),
} } as unknown as LayerData;
const look = Float32Array.from([2, 0.5, 7, 2, 0.5, 8, 2, 0.5, 9]), deck = Float32Array.from([9, 9, 30]);
const brick = Uint8Array.from([140, 80, 60, 255, 140, 80, 60, 255, 150, 90, 70, 255]);

describe('what stands out from the fronts', () => {
  it('takes the street fronts long enough to carry anything, with their height, base, and look', () => {
    const w = frontWalls(b, [0, 1], look, deck, Float32Array.from([4, 5, 6]), brick);
    expect(w.length).toBe(12);
    expect([...w]).toEqual([5, 0, 0, 0, 9, 4, 2, 0.5, 7, 1900, 9999, 140 * 65536 + 80 * 256 + 60]);
  });
  it('gives nothing where the walls are not judged', () => {
    expect(frontWalls({ ...b, arrays: { ...b.arrays, walls: undefined } } as unknown as LayerData, [0], look, deck, null, brick).length).toBe(0);
  });
  it('is five boxes without the side on the wall', () => {
    const m = partsMesh(), parts = new Set<number>();
    for (let i = 3; i < m.positions.length; i += 4) parts.add(m.positions[i]);
    expect(parts.size).toBe(5);
    expect(m.positions.length / 4).toBe(m.normals.length / 3);
    for (let i = 1; i < m.normals.length; i += 3) expect(m.normals[i]).toBeGreaterThanOrEqual(0);   // none faces the wall
  });
  it('draws nothing from high up, with the switch off, or for a landmark, and one layer near a street', () => {
    const opt = { on: true, origin: [-75, 40], terrain: null, inView: () => true, look: () => look, deck: () => deck, brick: () => brick };
    expect(withFrontParts([], b, { ...opt, eye: [2, -30, PARTS_BAND_M + 1] })).toHaveLength(0);
    expect(withFrontParts([], b, { ...opt, on: false, eye: [2, -30, 10] })).toHaveLength(0);
    expect(withFrontParts([], b, { ...opt, eye: [2, -30, 10] }).map(l => l.id)).toEqual(['front-parts']);
    expect(partsFrame.walls).toBe(1);
  });
  it('leaves out a building that a landmark model stands for, and puts it back after', () => {
    const opt = { on: true, origin: [-75, 40], terrain: null, inView: () => true, look: () => look, deck: () => deck, brick: () => brick, eye: [2, -30, 10] as [number, number, number] };
    expect(withFrontParts([], b, { ...opt, without: { key: 'model', rings: [0] } })).toHaveLength(0);
    expect(withFrontParts([], b, { ...opt, without: { key: '', rings: [] } })).toHaveLength(1);
  });
});

describe('the fronts in the walls\' shader', () => {
  it('has every part on without ?facade=', () => { expect(Object.values(facadeParts).every(Boolean)).toBe(true); });
  it('keeps a parapet within its limits, and shares within one', () => {
    expect(FACADE.parapet.minM).toBeLessThan(FACADE.parapet.maxM);
    expect(FACADE.orders[0] + FACADE.orders[1]).toBeLessThan(1);
    expect(Math.max(FACADE.blinds, FACADE.awnings.shops, FACADE.awnings.walls)).toBeLessThan(1);
    expect(FACADE.cloth.reduce((s, [k]) => s + k, 0)).toBeCloseTo(1);
    expect(FACADE.awnings.spanM).toBeLessThan(FACADE.awnings.longM);
  });
  it('takes no derivative inside a branch, and has no flat varying', () => { expect(FACADE_GLSL).not.toMatch(/fwidth|dFdx|\bflat\b/); });
});
