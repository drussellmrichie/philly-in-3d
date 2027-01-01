/** A shop below: a house or flat building the assessor records as mixed use takes the commercial front (pipeline/shop_below.py). */
import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { buildingLookArrays, MATERIAL, PLAIN_BIT, SHOP_BIT, surfaceArrays } from '../src/scene/look/materials';

const square = (x: number, y: number, s: number) => [x, y, x + s, y, x + s, y + s, x, y + s];

/** Two brick rows (kind 1); the second flagged as a shop below. */
function two(byte0 = 0): LayerData {
  return { count: 2, meta: { anchors: [] }, arrays: {
    positions: Float32Array.from([...square(0, 0, 10), ...square(20, 0, 10)]),
    startIndices: Uint32Array.from([0, 4, 8]),
    start: Float32Array.from([1900, 1900]), end: Float32Array.from([9999, 9999]), height: Float32Array.from([10, 10]),
    kind: Uint8Array.from([1, 1]), tier: Uint8Array.from([0, 0]), conf: Uint8Array.from([2, 2]), rise: new Float32Array(2),
    material: new Uint8Array(2), surf: Uint8Array.from([1, 3, 0, 1 | byte0, 3, 0]),
    cont: new Uint8Array(2), walls: Uint8Array.from([1, 2, 3, 2, 1, 2, 3, 2]),
  } };
}
const pattern = (code: number) => Math.floor(Math.floor((code % 64) / 2) / 4);

describe('shop below', () => {
  it('marks a flagged row for a ground-floor shop and keeps its own window pattern above', () => {
    const { look } = buildingLookArrays(two(SHOP_BIT));
    const plain = buildingLookArrays(two(0)).look;
    expect(look[0] % 2).toBe(0);
    expect(look[3] % 2).toBe(1);
    expect(pattern(look[3])).toBe(MATERIAL.brick);
    expect(look[3] - 1).toBe(plain[3]);   // the one bit is the only difference
    expect(look[1]).toBe(plain[1]);       // ridge, party-wall flag, and offset are unchanged
    expect(look[4]).toBe(plain[4]);
  });

  it('keeps the wall tones: the flag changes the pattern only', () => {
    const a = surfaceArrays(two(SHOP_BIT)), b = surfaceArrays(two(0));
    expect(Array.from(a.color)).toEqual(Array.from(b.color));
    expect(Array.from(a.wall)).toEqual(Array.from(b.wall));
  });

  it('does not override plain walls', () => {
    const { look } = buildingLookArrays(two(SHOP_BIT | PLAIN_BIT));
    expect(look[3] % 2).toBe(0);
  });
});
