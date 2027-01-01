import { describe, expect, it } from 'vitest';
import { bearingDelta, ease } from '../src/hud/wayfinding';

describe('bearingDelta', () => {
  it('turns the short way around', () => {
    expect(bearingDelta(350, 0)).toBeCloseTo(10);
    expect(bearingDelta(10, 0)).toBeCloseTo(-10);
    expect(bearingDelta(-170, 0)).toBeCloseTo(170);
    expect(bearingDelta(0, 0)).toBe(0);
  });
  it('takes a half turn as positive', () => { expect(bearingDelta(180, 0)).toBe(180); });
});

describe('ease', () => {
  it('runs from 0 to 1 and clamps', () => {
    expect(ease(-1)).toBe(0); expect(ease(0)).toBe(0); expect(ease(0.5)).toBeCloseTo(0.5); expect(ease(2)).toBe(1);
  });
});

import { LOCATOR_AUTO_ZOOM, locatorPoints, locatorShows, type LocatorData } from '../src/hud/wayfinding';
describe('locatorPoints', () => {
  const d: LocatorData = { bbox: [-75.3, 39.85, -74.95, 40.15], width: 200, height: 220, svg: '' };
  it('maps degrees to the map linearly, north up', () => {
    const p = locatorPoints(d, [-75.3, 40.15], null);
    expect(p.target).toEqual([0, 0]);
    expect(locatorPoints(d, [-74.95, 39.85], null).target).toEqual([200, 220]);
  });
  it('keeps a small quad and drops one wider than the map', () => {
    const small: [number, number][] = [[-75.17, 39.96], [-75.15, 39.96], [-75.15, 39.95], [-75.17, 39.95]];
    expect(locatorPoints(d, [-75.16, 39.955], small).quad).toHaveLength(4);
    const big: [number, number][] = [[-76, 41], [-74, 41], [-74, 39], [-76, 39]];
    expect(locatorPoints(d, [-75.16, 39.955], big).quad).toBeNull();
    expect(locatorPoints(d, [-75.16, 39.955], [[NaN, 0], [0, 0], [0, 0], [0, 0]]).quad).toBeNull();
  });
});

describe('locatorShows', () => {
  it('stands the unfold button in for a folded map, and neither when the map is not wanted', () => {
    expect(locatorShows('auto', LOCATOR_AUTO_ZOOM, false)).toEqual({ map: true, button: false });
    expect(locatorShows('auto', LOCATOR_AUTO_ZOOM, true)).toEqual({ map: false, button: true });
    expect(locatorShows('auto', LOCATOR_AUTO_ZOOM - 1, true)).toEqual({ map: false, button: false });
    expect(locatorShows('on', 10, true)).toEqual({ map: false, button: true });
    expect(locatorShows('off', 17, false)).toEqual({ map: false, button: false });
  });
});
