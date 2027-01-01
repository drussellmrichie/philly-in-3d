import { describe, expect, it } from 'vitest';
import { FAR_PAINT_TEXELS } from '../src/scene/far_paint';
import { PHONE_LIMITS, phoneLimits, smallDevice } from '../src/scene/phone_limits';

describe('what a phone draws less of (scene/phone_limits.ts)', () => {
  const none = { pixelRatio: Infinity, terrainStep: 1, farPaintTexels: FAR_PAINT_TEXELS };
  it('holds a phone and a device with little memory', () => {
    expect(phoneLimits(null, { coarse: true, side: 390 })).toBe(PHONE_LIMITS);
    expect(phoneLimits(null, { coarse: false, side: 768, memoryGB: 2 })).toBe(PHONE_LIMITS);
  });
  it('leaves a desktop, a small window on one, and a tablet alone', () => {
    expect(phoneLimits(null, { coarse: false, side: 1080, memoryGB: 8 })).toEqual(none);
    expect(phoneLimits(null, { coarse: false, side: 390 })).toEqual(none);
    expect(phoneLimits(null, { coarse: true, side: 820 })).toEqual(none);
  });
  it('says which device it counts as one, whatever the address says', () => {
    expect([{ coarse: true, side: 390 }, { coarse: false, side: 768, memoryGB: 2 }].map(smallDevice)).toEqual([true, true]);
    expect([{ coarse: false, side: 1080, memoryGB: 8 }, { coarse: false, side: 390 }, { coarse: true, side: 820 }].map(smallDevice)).toEqual([false, false, false]);
  });
  it('is switched by the address', () => {
    expect(phoneLimits('0', { coarse: true, side: 390 })).toEqual(none);
    expect(phoneLimits('1', { coarse: false, side: 1080 })).toBe(PHONE_LIMITS);
  });
  it('has the limits still to be chosen off, and turns each on by name with the rest', () => {
    expect(PHONE_LIMITS).toEqual({ pixelRatio: 2, terrainStep: 1, farPaintTexels: FAR_PAINT_TEXELS });
    expect(phoneLimits('terrain', { coarse: false, side: 1080 })).toEqual({ ...PHONE_LIMITS, terrainStep: 2 });
    expect(phoneLimits('paint', { coarse: true, side: 390 })).toEqual({ ...PHONE_LIMITS, farPaintTexels: FAR_PAINT_TEXELS / 2 });
    expect(phoneLimits('terrain,paint', { coarse: true, side: 390 })).toEqual({ pixelRatio: 2, terrainStep: 2, farPaintTexels: FAR_PAINT_TEXELS / 2 });
  });
});
