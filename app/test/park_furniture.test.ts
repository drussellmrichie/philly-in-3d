import { describe, expect, it } from 'vitest';
import { near, withFurniture, type FurnitureData } from '../src/scene/park_furniture';
import { KINDS } from '../src/scene/streetsMeshes';

const D: FurnitureData = { from: 2024.5, items: { bench: [[0, 0, 1], [5000, 0, 0]], lamp: [[10, 10, 0]] } };
const OPT = { year: 2026, look: true, illustrative: true, origin: [-75.16, 39.95] as [number, number], eye: [0, 0, 50] as [number, number, number], shadows: 1 };

describe('park furniture', () => {
  it('draws only what stands near the eye, with its heading', () => {
    const a = near(D.items.bench, [[1, 2, 3], [4, 5, 6]], 0, 0, 700);
    expect(a.length).toBe(1);
    expect(a.attributes.instanceHeadings.value[0]).toBe(1);
  });

  it('is off with the illustrative switch, before its date, and from high up', () => {
    expect(withFurniture([], D, { ...OPT, illustrative: false })).toEqual([]);
    expect(withFurniture([], D, { ...OPT, year: 2020 })).toEqual([]);
    expect(withFurniture([], D, { ...OPT, eye: [0, 0, 5000] })).toEqual([]);
    expect(withFurniture([], D, OPT).map(l => l.id).sort()).toEqual(['street-park-bench-shadow', 'street-park-bench-solid', 'street-park-lamp-shadow', 'street-park-lamp-solid']);
  });

  it('keeps its arrays while the camera moves less than a step', () => {
    const at = (x: number) => withFurniture([], D, { ...OPT, eye: [x, 0, 50] }).find(l => l.id === 'street-park-bench-solid')!.props.data;
    expect(at(0)).toBe(at(20));
  });

  it('every piece stands on the ground', () => {
    for (const k of ['bench', 'lamp', 'picnic_table', 'play_structure', 'play_swing', 'statue']) {
      const z = KINDS[k].mesh().positions.filter((_, i) => i % 3 === 2);
      expect(Math.min(...z), k).toBeCloseTo(0, 1);
    }
  });
});
