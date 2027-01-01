import { describe, expect, it } from 'vitest';
import { CITY_HALL, shadeBoxes } from '../src/scene/cityhall/model';
import { CITY_HALL_NEAR } from '../src/scene/cityhall/scene';
import { meshOf, placeOf } from '../src/scene/detail/near';

describe("City Hall's near model (docs/design/landmarks.md, City Hall in detail)", () => {
  const m = meshOf(CITY_HALL_NEAR) as unknown as Record<string, ArrayLike<number>>;
  const pos = m.positions, idx = m.indices;
  it('is whole and within its budget', () => {
    expect(idx.length / 3).toBeGreaterThan(100_000);
    expect(idx.length / 3).toBeLessThan(320_000);
    let bad = 0, top = 0, out = 0;
    for (let i = 0; i < pos.length; i += 3) {
      if (!Number.isFinite(pos[i] + pos[i + 1] + pos[i + 2])) bad++;
      top = Math.max(top, pos[i + 2]); out = Math.max(out, Math.abs(pos[i]), Math.abs(pos[i + 1]));
    }
    expect(bad).toBe(0);
    expect(top).toBeGreaterThan(160); expect(top).toBeLessThan(170);   // the statue's hat, about 167 m
    expect(out).toBeLessThan(80);
    let over = 0; for (let i = 0; i < idx.length; i++) if (idx[i] >= pos.length / 3) over++;
    expect(over).toBe(0);
  });
  it('has no more shade boxes than the shader holds', () => expect(shadeBoxes().length).toBeLessThanOrEqual(24));
  it('stands about 9 degrees off north, as the outline does', () => {
    const [, , c, s] = placeOf(CITY_HALL.place, CITY_HALL.place.origin);
    const turn = Math.abs(Math.atan2(s, c) * 180 / Math.PI);
    expect(turn).toBeGreaterThan(8.5); expect(turn).toBeLessThan(9.5);
  });
});
