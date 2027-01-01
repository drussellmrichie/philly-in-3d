import { describe, expect, it } from 'vitest';
import { horizonAt, skyCss, SKY_STOPS } from '../src/scene/look/sky';

describe('the sky behind the map (scene/look/sky.ts)', () => {
  it('puts the horizon where it always was, up to 89 degrees', () => {
    for (let p = 0; p <= 89; p += 0.5) expect(horizonAt(p)).toBe(0.5 - 1.5 * Math.tan(((90 - Math.min(89, p)) * Math.PI) / 180));
  });
  it('has it at the middle when level, and going down the frame past that', () => {
    expect(horizonAt(90)).toBeCloseTo(0.5); expect(horizonAt(100)).toBeCloseTo(0.7645, 3); expect(horizonAt(110)).toBeGreaterThan(1);
  });
  it('draws plain sky to the frame\'s foot once the horizon is below it, with the stops in order', () => {
    const at = [...skyCss(110).matchAll(/rgb\(([\d,]+)\) ([\d.]+)%/g)].map(m => ({ rgb: m[1], pct: Number(m[2]) }));
    const own = at.slice(0, SKY_STOPS.length);
    expect(own.map(s => s.pct)).toEqual([...own.map(s => s.pct)].sort((a, b) => a - b));
    expect(own[0]).toMatchObject({ rgb: SKY_STOPS.at(-1)![1].join(',') }); expect(own[0].pct).toBeLessThan(100);
    expect(own.at(-1)!.pct).toBeGreaterThan(100);     // the haze begins under the frame; CSS holds the closing stop to it
  });
});
