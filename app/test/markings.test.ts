import { describe, expect, it } from 'vitest';
import { band, COVERAGE_GLSL, packMark, periodic } from '../src/scene/look/markings';
import { MARKING_RED, MARKING_WHITE, MARKING_YELLOW, MARKINGS_ZOOM, nearestZoom, SIDEWALK_ZOOM } from '../src/scene/palette';

describe('marking coverage (look/markings.ts)', () => {
  it('a line wider than the footprint covers fully inside and not at all outside', () => {
    expect(band(0, -0.5, 0.5, 0.1)).toBe(1);
    expect(band(1, -0.5, 0.5, 0.1)).toBe(0);
    expect(band(0.5, -0.5, 0.5, 0.1)).toBeCloseTo(0.5);
  });

  it('a line thinner than a pixel covers its true share of the pixel, so it dims instead of shimmering', () => {
    // a 6-inch line seen with 0.6 m per pixel: a quarter of the pixel wherever the line lies inside it
    for (const c of [-0.2, -0.1, 0, 0.1, 0.2]) expect(band(c, -0.075, 0.075, 0.6)).toBeCloseTo(0.25);
  });

  it('a dash pattern finer than the footprint blends to its mean (10 ft on, 30 ft off: a quarter)', () => {
    const p = 40 * 0.3048, on = 10 * 0.3048;
    for (const c of [0, 3.3, 7.1, 11]) expect(periodic(c, p, on, 4 * p)).toBeCloseTo(0.25, 2);
  });

  it('a dash pattern seen up close is on in its dashes and off in its gaps', () => {
    const p = 40 * 0.3048, on = 10 * 0.3048;
    expect(periodic(1, p, on, 0.05)).toBeCloseTo(1);
    expect(periodic(6, p, on, 0.05)).toBeCloseTo(0);
    expect(periodic(p + 1, p, on, 0.05)).toBeCloseTo(1);
  });

  it('crosswalk bars average to half the band', () => {
    let s = 0;
    for (let c = 0; c < 12; c += 0.01) s += periodic(c, 1.2, 0.6, 2.0);
    expect(s / 1200).toBeCloseTo(0.5, 2);
  });

  it('the GLSL and TypeScript coverage are the same functions', () => {
    expect(COVERAGE_GLSL).toContain('float mk_band(float c, float lo, float hi, float fw)');
    expect(COVERAGE_GLSL).toContain('float mk_periodic(float c, float period, float on, float fw)');
  });
});

describe('packMark', () => {
  it('unpacks as the shader does: style, rule, and width', () => {
    for (const [st, ru, w] of [[31, 1, 1.7], [24, 1, 0.4048], [1, 0, 0.1524], [3, 1, 0.4048], [8, 0, 3], [5, 0, 3.05], [4, 0, 0.9144]]) {
      const c = Math.fround(packMark(st, ru, w));
      const sr = Math.floor(c / 16), style = Math.floor(sr / 2);
      expect(style).toBe(st);
      expect(sr - style * 2).toBe(ru);
      expect(c - sr * 16).toBeCloseTo(w, 4);
    }
  });
});

describe('marking palette', () => {
  it('markings are drawn only where a crosswalk is at least a few pixels, after the sidewalks come in', () => {
    expect(MARKINGS_ZOOM[0]).toBeGreaterThanOrEqual(SIDEWALK_ZOOM[1]);
    expect(MARKINGS_ZOOM[1]).toBeGreaterThan(MARKINGS_ZOOM[0]);
    // by the nearest ground in the frame: a tilted view shows the paint from farther out than one straight down
    expect(nearestZoom(16.8)).toBe(16.8);
    expect(nearestZoom(16.8, 70)).toBeGreaterThan(MARKINGS_ZOOM[1]);
    expect(nearestZoom(14, 85)).toBeLessThan(MARKINGS_ZOOM[0]);
  });

  it('the red and the yellow are muted: less saturated than the street places\' bike-lane green', () => {
    const sat = (c: readonly number[]) => (Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))) / Math.max(...c.slice(0, 3));
    const green = [78, 160, 98];
    expect(sat(MARKING_RED)).toBeLessThan(sat(green));
    expect(sat(MARKING_YELLOW)).toBeLessThan(sat(green));
    expect(sat(MARKING_WHITE)).toBeLessThan(0.05);
  });
});
