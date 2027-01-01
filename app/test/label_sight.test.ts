import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { behindBuilding, sightBudget, sightWaiting, type SightScene } from '../src/scene/label_sight';

// a house 20 m square and 30 m high, 10 m north of a street that runs along y = 0, and one of 2030 beside it
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const buildings = {
  count: 2, arrays: {
    positions: Float32Array.from([...box(-10, 10, 10, 30), ...box(40, 10, 60, 30)]), startIndices: Uint32Array.from([0, 4, 8]),
    height: Float32Array.from([30, 30]), start: Float32Array.from([1900, 2030]), end: Float32Array.from([9999, 9999]),
  },
} as unknown as LayerData;
const at = (year: number): SightScene => ({ buildings, terrain: null, year, exag: 1 });

describe('behindBuilding', () => {
  it('hides a point with a building between it and the eye, and only that one', () => {
    expect(behindBuilding(at(2026), [0, 200, 100], 0, 0, 0)).toBe(true);
    expect(behindBuilding(at(2026), [0, -200, 100], 0, 0, 0)).toBe(false);   // from the other side of the street
    expect(behindBuilding(at(2026), [30, 200, 100], 30, 0, 0)).toBe(false);  // past the house's end
  });
  it('sees over a roof from high up, and straight down', () => {
    expect(behindBuilding(at(2026), [0, 50, 300], 0, 0, 0)).toBe(false);
    expect(behindBuilding(at(2026), [0, 0, 300], 0, 0, 0)).toBe(false);
  });
  it('hides a point from an eye lower than its street', () => {
    expect(behindBuilding(at(2026), [0, 200, 2], 0, 0, 5)).toBe(true);
    expect(behindBuilding(at(2026), [0, -200, 2], 0, 0, 5)).toBe(false);
  });
  it('counts a building only in its years', () => {
    expect(behindBuilding(at(2026), [50, 200, 100], 50, 0, 0)).toBe(false);
    expect(behindBuilding(at(2031), [50, 200, 100], 50, 0, 0)).toBe(true);
  });
  it('puts off blocks past the time it is given, says so, and answers rightly later', () => {
    sightBudget(0);
    expect(behindBuilding(at(2027), [30, 200, 100], 30, 0, 0)).toBe(true);
    expect(sightWaiting()).toBe(true);
    sightBudget(Infinity);
    expect(behindBuilding(at(2027), [30, 200, 100], 30, 0, 0)).toBe(false);
    expect(sightWaiting()).toBe(false);
  });
  it('finds a building across the edge of a block of the grid', () => {
    expect(behindBuilding(at(2026), [-300, 20, 60], 20, 20, 0)).toBe(true);
  });
});
