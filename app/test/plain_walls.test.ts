/** Plain walls: places of worship and stadiums take no rule-drawn windows (pipeline/plain_walls.py, look/materials.ts). */
import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { buildingLookArrays, PLAIN_BIT, PLAIN_PATTERN, surfaceArrays, WALL_CLASS, WALL_TONES } from '../src/scene/look/materials';

const square = (x: number, y: number, s: number) => [x, y, x + s, y, x + s, y + s, x, y + s];

/** Two brick buildings with a later stucco front (wall class 1, later 2); the second flagged plain. */
function two(): LayerData {
  return { count: 2, meta: { anchors: [] }, arrays: {
    positions: Float32Array.from([...square(0, 0, 10), ...square(20, 0, 10)]),
    startIndices: Uint32Array.from([0, 4, 8]),
    start: Float32Array.from([1900, 1900]), end: Float32Array.from([9999, 9999]), height: Float32Array.from([12, 12]),
    kind: Uint8Array.from([6, 6]), tier: Uint8Array.from([0, 0]), conf: Uint8Array.from([2, 2]), rise: new Float32Array(2),
    material: new Uint8Array(2), surf: Uint8Array.from([1 | (2 << 4), 3, 0, 1 | (2 << 4) | PLAIN_BIT, 3, 0]),
    cont: new Uint8Array(2), walls: Uint8Array.from([1, 2, 3, 2, 1, 2, 3, 2]),
  } };
}

const pattern = (code: number) => Math.floor(Math.floor((code % 64) / 2) / 4);

describe('plain walls', () => {
  it('gives a flagged building the plain pattern and leaves the other alone', () => {
    const { look } = buildingLookArrays(two());
    expect(pattern(look[0])).not.toBe(PLAIN_PATTERN);
    expect(pattern(look[3])).toBe(PLAIN_PATTERN);
  });

  it('keeps the flagged building\'s wall tones, later surface included', () => {
    const s = surfaceArrays(two());
    const d = two();   // the same bundle with the flag cleared
    d.arrays.surf[3] &= ~PLAIN_BIT;
    const t = surfaceArrays(d);
    expect(Array.from(s.color)).toEqual(Array.from(t.color));
    expect(Array.from(s.wall)).toEqual(Array.from(t.wall));
  });

  it('draws a plain building classed glass in exposed concrete\'s tones', () => {
    const d = two();
    d.arrays.surf[3] = WALL_CLASS.curtain_wall | PLAIN_BIT;
    const c = Array.from(surfaceArrays(d).color.subarray(4, 7)).join();
    expect(WALL_TONES[WALL_CLASS.precast].map(t => t.join())).toContain(c);
  });
});
