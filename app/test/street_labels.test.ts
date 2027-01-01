import { describe, expect, it } from 'vitest';
import { placeStreetNames, prepareStreetLabels, segmentDistance, STREET_LABEL_ZOOM, streetLabelLayer, streetLabelsPending, type StreetLabelFrame } from '../src/scene/street_labels';

describe('segmentDistance', () => {
  it('is zero for crossing segments and the gap otherwise', () => {
    expect(segmentDistance([0, 0], [10, 10], [0, 10], [10, 0])).toBe(0);
    expect(segmentDistance([0, 0], [10, 0], [0, 5], [10, 5])).toBeCloseTo(5);
    expect(segmentDistance([0, 0], [10, 0], [13, 4], [20, 4])).toBeCloseTo(5);
  });
});

// three labels on an east-west street and one on a north-south one, in metres from the origin; a flat top-down view
// at 1 m a pixel, centred on the origin
const file = {
  origin: [-75.16, 39.98] as [number, number], m_per_deg: [85_300, 111_320] as [number, number],
  names: ['Market St', 'S 15th St', 'Ludlow St'],
  name: [0, 0, 1, 2], x: [0, 300, 0, 150], y: [0, 0, 150, -60], angle: [0, 180 - 180, 90, 0], start: [1700, 1700, 1700, 2030], cls: [2, 2, 3, 5],
};
const d = prepareStreetLabels(file);
const frame = (over: Partial<StreetLabelFrame> = {}): StreetLabelFrame => ({
  year: 2026, zoom: 17, centre: [-75.16, 39.98], metresPerPixel: 1, frame: [1920, 1080], avoid: [], key: '',
  project: p => [960 + (p[0] - -75.16) * 85_300, 540 - (p[1] - 39.98) * 111_320], ...over,
});

describe('placeStreetNames', () => {
  it('draws nothing below its zoom', () => {
    expect(placeStreetNames(d, frame({ zoom: STREET_LABEL_ZOOM - 0.1 }))).toEqual([]);
  });
  it('keeps one of a name close together, arterials first, and no street before its year', () => {
    const names = placeStreetNames(d, frame());
    expect(names.map(n => n.text)).toEqual(['Market St', 'S 15th St']);
    expect(placeStreetNames(d, frame({ year: 2031 })).map(n => n.text)).toContain('Ludlow St');
  });
  it('gives each name in metres on the ground, as the terrain drape reads it, not in lon/lat', () => {
    const n = placeStreetNames(d, frame()).find(n => n.text === 'S 15th St')!;
    expect(n.position.slice(0, 2)).toEqual([0, 150]);
    expect(n.position[2]).toBeLessThan(0.5);
  });
  it('leaves out a name with any part behind a building, and draws the same street further on', () => {
    const names = placeStreetNames(d, frame({ hidden: (x, y) => y === 0 && x > 10 && x < 100 }));
    expect(names.filter(n => n.text === 'Market St').map(n => n.position[0])).toEqual([300]);
  });
  it('turns a name half round where it would read right to left', () => {
    const turned = placeStreetNames(d, frame({ project: p => [960 - (p[0] - -75.16) * 85_300, 540 + (p[1] - 39.98) * 111_320] }));
    expect(turned.find(n => n.text === 'Market St')!.angle).toBeCloseTo(180);
  });
  it('keeps out of a box already taken', () => {
    const names = placeStreetNames(d, frame({ avoid: [[900, 520, 1020, 560]] }));
    expect(names.map(n => n.i)).not.toContain(0);
  });
});

describe('streetLabelLayer', () => {
  it('keeps the names it has while the buildings in front are still being looked up, and then places them', async () => {
    const count = (waiting: boolean) => (streetLabelLayer(d, frame({ waiting: () => waiting, hidden: () => waiting }))!.props.data as unknown[]).length;
    const rest = () => new Promise(r => setTimeout(r, 400));
    count(false); await rest();                       // the first call of a year is drawn at once
    const all = count(false);
    expect(all).toBeGreaterThan(0);
    await rest();
    expect((streetLabelLayer(d, frame({ key: 'moved', waiting: () => true, hidden: () => true }))!.props.data as unknown[]).length).toBe(all);
    await rest();
    expect(streetLabelsPending()).toBe(true);
    expect((streetLabelLayer(d, frame({ key: 'moved', waiting: () => false, hidden: () => true }))!.props.data as unknown[]).length).toBe(0);
  });
});
