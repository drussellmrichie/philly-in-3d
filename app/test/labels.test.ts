import { describe, expect, it } from 'vitest';
import { declutter, labelMetres, visibleLabels, type Landmark } from '../src/scene/layers';

const lm = (id: string, start: number, lon = 0): Landmark => ({ id, name: id, lon, lat: 0, start_year: start, end_year: 9999, height_m: 10 });
// Screen x = lon * 1000 px, y = 0: labels at the same lon overlap, labels 1 apart do not.
const project = (p: [number, number, number]): [number, number] => [p[0] * 1000, 0];

describe('labels', () => {
  it('shows a landmark only while it stands', () => {
    expect(visibleLabels([{ ...lm('a', 2030), end_year: 2040 }], 2035).map(l => l.id)).toEqual(['a']);
    expect(visibleLabels([{ ...lm('a', 2030), end_year: 2040 }], 2040)).toEqual([]);
    expect(visibleLabels([lm('a', 2030)], 2026)).toEqual([]);
  });

  it('orders landmarks newest first', () => {
    const out = visibleLabels([lm('old', 1640), lm('new', 1650)], 2026);
    expect(out.map(l => l.id)).toEqual(['new', 'old']);
    expect(out.map(l => l.style)).toEqual(['landmark', 'landmark']);
  });

  it('declutters overlapping labels', () => {
    const all = visibleLabels([lm('a', 1650), lm('b', 1640), lm('far', 1630, 1)], 2026);
    expect(declutter(all, project).map(l => l.id)).toEqual(['a', 'far']);
  });

  it('drops a label whose box would cross the frame edge', () => {
    const all = visibleLabels([lm('fort', 1640), lm('far', 1630, 1)], 2026);
    const at = (p: [number, number, number]): [number, number] => [400 + p[0] * 100, 500];   // both well inside a big frame
    const [fx] = at(all[0].position), [sx] = at(all[1].position);
    expect(declutter(all, at, [], [4000, 1000]).map(l => l.id)).toEqual(['fort', 'far']);
    // a frame whose right edge falls just right of the fort's anchor cuts the fort's box: it goes, the other stays
    const edge = Math.max(fx, sx) + 2;
    const cut = declutter(all, at, [], [edge, 1000]).map(l => l.id);
    expect(cut).not.toContain(fx > sx ? 'fort' : 'far');
    expect(cut).toContain(fx > sx ? 'far' : 'fort');
  });

});

describe('labelMetres', () => {
  it('puts a label in scene metres, so the terrain drape reads the ground under it', () => {
    const at = labelMetres([-75.16, 39.98]);
    const [x, y, z] = at({ id: 'a', text: 'A', position: [-75.17, 39.958, 45], style: 'landmark' });
    expect(x).toBeCloseTo(-853.0, 0);
    expect(y).toBeCloseTo(-2449.0, 0);
    expect(z).toBe(45);
  });
});
