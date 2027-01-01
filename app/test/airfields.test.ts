import { describe, expect, it } from 'vitest';
import { runsFrom } from '../src/scene/parking_mesh';
import { AIRFIELD_APRON, AIRFIELD_TAXIWAY, PARKING_LOT, RUNWAY, RUNWAY_PAINT } from '../src/scene/palette';

const light = (c: readonly number[]) => c[0] + c[1] + c[2];

describe('airfields', () => {
  it('the paint runs come out as a layer of their own', () => {
    const d = { count: 3, meta: {}, arrays: {
      positions: new Float32Array([0, 0, 1, 0, 0, 1, 5, 5, 6, 5, 5, 6, 6, 6, 9, 9, 10, 9, 9, 10]),
      startIndices: new Uint32Array([0, 3, 7, 10]), indices: new Uint32Array([0, 1, 2, 3, 4, 5, 4, 6, 5, 7, 8, 9]),
      kind: new Uint8Array([0, 3, 4]) } };
    const last = runsFrom(d, 2, 3), mid = runsFrom(d, 1, 2);
    expect([...last.arrays.indices!]).toEqual([0, 1, 2]);
    expect([...last.arrays.positions]).toEqual([9, 9, 10, 9, 9, 10]);
    expect([...last.arrays.kind]).toEqual([4]);
    expect([...mid.arrays.startIndices]).toEqual([0, 4]);
    expect([...mid.arrays.indices!]).toEqual([0, 1, 2, 1, 3, 2]);
  });
  it('runways are the darkest surface, aprons lighter than a parking lot, paint the lightest', () => {
    expect(light(RUNWAY)).toBeLessThan(light(AIRFIELD_TAXIWAY));
    expect(light(AIRFIELD_TAXIWAY)).toBeLessThan(light(PARKING_LOT));
    expect(light(PARKING_LOT)).toBeLessThan(light(AIRFIELD_APRON));
    expect(light(AIRFIELD_APRON)).toBeLessThan(light(RUNWAY_PAINT));
  });
});
