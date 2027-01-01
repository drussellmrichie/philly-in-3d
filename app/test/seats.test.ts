import { describe, expect, it } from 'vitest';
import { seatsData, seatsOpacity, type SeatsMeta } from '../src/scene/seats';
import { SEAT_LOOK, SEATS_ZOOM } from '../src/scene/palette';
import type { LayerData } from '../src/load';

const meta: SeatsMeta = { start: 2023.5, stadiums: [{ name: 'a', bounds: [0, 0, 100, 100] }] };
const at = (x: number) => ({ bounds: [x, 0, x + 50, 50] as [number, number, number, number] });

describe('stadium seats (scene/seats.ts)', () => {
  it('shows only close up, from the survey on, with a stadium in view', () => {
    expect(seatsOpacity(meta, SEATS_ZOOM[1], 2026, 1.5, at(50))).toBe(1);
    expect(seatsOpacity(meta, SEATS_ZOOM[0], 2026, 1.5, at(50))).toBe(0);
    expect(seatsOpacity(meta, 19, 2020, 1.5, at(50))).toBe(0);
    expect(seatsOpacity(meta, 19, 2026, 1.5, at(500))).toBe(0);
  });
  it('lays each line on its part', () => {
    const d = { count: 2, arrays: { startIndices: new Uint32Array([0, 2, 4]), positions: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      height: new Float32Array([5, 9]), aisle: new Uint8Array([0, 1]), ring: new Uint32Array([7, 8]) } } as unknown as LayerData;
    const { attributes: a, rings } = seatsData(d);
    expect([...a.getPath.value].filter((_, i) => i % 3 === 2).map(z => +(z - SEAT_LOOK.liftM).toFixed(3))).toEqual([5, 5, 9, 9]);
    expect(a.getWidth.value[2]).toBeCloseTo(SEAT_LOOK.aisle.widthM);
    expect([...rings]).toEqual([7, 8]);
  });
});
