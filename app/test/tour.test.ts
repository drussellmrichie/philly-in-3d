import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tourStops, type TourFile } from '../src/hud/tour';

describe('the tour (hud/tour.ts)', () => {
  it('leaves out a stop with no story', () => {
    const story = { id: 'a', place: 'A', caption: 'c', text: 't', sources: [] };
    const d: TourFile = { stories: [story], tour: [{ id: 'gone', view: [0, 0, 1, 0, 0] }, { id: 'a', view: [-75.16, 39.95, 17, 55, 20] }] };
    expect(tourStops(d)).toEqual([{ story, view: { longitude: -75.16, latitude: 39.95, zoom: 17, pitch: 55, bearing: 20 } }]);
    expect(tourStops(null)).toEqual([]);
  });
  it('has a story for every stop in the served file', () => {
    const d = JSON.parse(readFileSync(new URL('../public/place_stories.json', import.meta.url), 'utf8')) as TourFile;
    expect(tourStops(d).length).toBe(d.tour!.length);
    expect(d.tour!.length).toBeGreaterThan(5);
  });
});
