import { describe, expect, it } from 'vitest';
import { samePlace, type ScreenLabel } from '../src/scene/layers';

const label = (text: string, lon: number, lat: number): ScreenLabel => ({ id: text, text, position: [lon, lat, 20], style: 'landmark' });

describe('the label of a place a search found', () => {
  const found = { name: "Founder's Hall Museum", lon: -75.1707, lat: 39.9737 };
  it('gives way by name, or by standing on the same spot', () => {
    expect(samePlace(label("Founder's Hall Museum", -75.18, 39.98), found)).toBe(true);
    expect(samePlace(label("Girard College Founder's Hall", -75.1709, 39.9739), found)).toBe(true);
  });
  it('stays for any other place, and with nothing found', () => {
    expect(samePlace(label('Eastern State Penitentiary', -75.1726, 39.9683), found)).toBe(false);
    expect(samePlace(label("Founder's Hall Museum", -75.1707, 39.9737), null)).toBe(false);
  });
});
