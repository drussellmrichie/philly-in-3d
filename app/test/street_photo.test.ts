import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { streetPhoto } from '../src/hud/street_photo';

const house = (walls?: number[]) => ({ count: 1, arrays: {
  positions: Float32Array.from([1000, 500, 1000, 512, 1006, 512, 1006, 500, 1000, 500]), startIndices: Uint32Array.from([0, 5]),
  ...(walls ? { walls: Uint8Array.from(walls) } : {}) } }) as unknown as LayerData;
/** The point asked for, in metres from the origin. */
const at = (url: string, o: number[]) => {
  const [lat, lon] = decodeURIComponent(new URL(url).searchParams.get('viewpoint')!).split(',').map(Number);
  return [(lon - o[0]) * 111319.49 * Math.cos(o[1] * Math.PI / 180), (lat - o[1]) * 111319.49];
};

describe('the link to a street photo', () => {
  const o = [-75.1635, 39.9526];
  it("points at the middle of the building's longest wall on a street", () => {
    const [x, y] = at(streetPhoto(house([1, 3, 2, 1, 0]), 0, o), o);   // west 12 m and south 6 m
    expect(Math.hypot(x - 1000, y - 506)).toBeLessThan(0.2);
  });
  it('points at the building where no wall is on a street, or none is judged', () => {
    for (const w of [[2, 2, 2, 2, 0], undefined]) {
      const [x, y] = at(streetPhoto(house(w), 0, o), o);
      expect(Math.hypot(x - 1003, y - 506)).toBeLessThan(0.2);
    }
  });
  it('is the address Google documents, with no key', () => {
    expect(streetPhoto(house(), 0, o)).toMatch(/^https:\/\/www\.google\.com\/maps\/@\?api=1&map_action=pano&viewpoint=39\.\d{6}%2C-75\.\d{6}$/);
  });
});
