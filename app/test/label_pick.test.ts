import { describe, expect, it } from 'vitest';

import { labelCap, pickLabels, type ScreenLabel } from '../src/scene/layers';

// a flat map seen from straight above: 100,000 px a degree, the middle of a 1920 x 1080 frame at (-75.16, 39.95)
const project = ([lon, lat]: number[]): [number, number] => [960 + (lon + 75.16) * 100_000, 540 - (lat - 39.95) * 100_000];
const frame: [number, number] = [1920, 1080];
const at = (id: string, dx: number, dy: number): ScreenLabel =>
  ({ id, text: id, position: [-75.16 + dx / 100_000, 39.95 - dy / 100_000, 50], style: 'landmark' });
const ids = (l: ScreenLabel[]) => l.map(x => x.id);
// in rank order, far from the middle and from each other
const marks = [at('art-museum', -700, -400), at('city-hall-tower', 700, -400), at('a', -700, 400), at('b', 700, 400), at('c', -700, 0),
  at('d', 700, 0), at('independence-hall', 100, 40)];

describe('the landmark names of today\'s city (scene/layers.ts, pickLabels)', () => {
  it('holds few names from far out, City Hall first among them', () => {
    const out = pickLabels(marks, 14, project, [], frame);
    expect(out.length).toBe(labelCap(14));
    expect(out[0].id).toBe('city-hall-tower');
    expect(ids(out)).not.toContain('independence-hall');
  });
  it('gives the place in the middle of the frame its name from close in', () => {
    expect(ids(pickLabels(marks, 16, project, [], frame))[0]).toBe('independence-hall');
  });
  it('lets the places near the middle claim in rank order, whichever is nearest', () => {
    // the two names collide, and the lesser place is the nearer: the better-ranked one is kept
    const out = ids(pickLabels([...marks, at('second-bank', 20, 10)], 16, project, [], frame));
    expect(out[0]).toBe('independence-hall');
    expect(out).not.toContain('second-bank');
  });
  it('brings a name above the frame down its building', () => {
    // a map where height raises a point on screen
    const tilted = ([lon, lat, z = 0]: number[]): [number, number] => { const [x, y] = project([lon, lat]); return [x, y - z * 4]; };
    const tower: ScreenLabel = { id: 'city-hall-tower', text: 'City Hall', position: [-75.16, 39.95, 187], style: 'landmark' };
    const [out] = pickLabels([tower], 17.3, tilted, [], frame);
    expect(out.position[2]).toBeLessThan(187);
    expect(tilted(out.position)[1]).toBeGreaterThan(0);
    // and below a heading over the middle of the frame
    const [under] = pickLabels([tower], 17.3, tilted, [[800, 0, 1120, 90]], frame);
    expect(tilted(under.position)[1] - 22).toBeGreaterThanOrEqual(90 + 6);
  });
});
