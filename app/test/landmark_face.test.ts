import { describe, expect, it } from 'vitest';
import { landmarkFace } from '../src/scene/look/landmarks';
import { LANDMARK_MATERIAL_ORDER, LANDMARK_ROOFS, LANDMARK_ROOF_ORDER } from '../src/scene/palette';

const code = (wall: string, roof?: string) => LANDMARK_MATERIAL_ORDER.indexOf(wall) + 1 + 16 * (roof ? LANDMARK_ROOF_ORDER.indexOf(roof) + 1 : 0);
const n: [number, number, number] = [0, 0.6, 0.8];

describe('glass on a landmark\'s sloping faces', () => {
  it('follows the covering on a slope and the wall elsewhere', () => {
    expect(landmarkFace({ kind: 'slope', material: code('glass', 'glass_roof'), normal: n })).toEqual([0, 0.6, 0.8, 1]);
    expect(landmarkFace({ kind: 'slope', material: code('glass_light'), normal: n })[3]).toBe(1);
    expect(landmarkFace({ kind: 'gable', material: code('glass', 'glass_roof'), normal: n })[3]).toBe(1);
    expect(landmarkFace({ kind: 'slope', material: code('glass', 'slate'), normal: n })[3]).toBe(0);
    expect(landmarkFace({ kind: 'slope', material: 0, normal: n })[3]).toBe(0);
  });
  it('every covering has a tone, and the code fits its four bits', () => {
    expect(LANDMARK_ROOF_ORDER.every(k => k in LANDMARK_ROOFS)).toBe(true);
    expect(LANDMARK_ROOF_ORDER.length).toBeLessThan(16);
  });
});
