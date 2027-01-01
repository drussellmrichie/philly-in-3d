import { describe, expect, it } from 'vitest';
import { carForm, parkedShare, VAN_MIX } from '../src/scene/parked';

const d = { fromYear: 1910, shareYears: [1900, 1910, 1950, 1995], share: [0.0002, 0.0044, 0.35, 1] };   // a made-up series, for the interpolation

describe('parked cars', () => {
  it('shows none before the floor and follows the series after it', () => {
    expect(parkedShare(d, 1909.9)).toBe(0);
    expect(parkedShare(d, 1910)).toBeCloseTo(0.0044);
    expect(parkedShare(d, 1930)).toBeCloseTo((0.0044 + 0.35) / 2);
    expect(parkedShare(d, 2026)).toBe(1);
    expect(parkedShare(d, 2060)).toBe(1);
  });

  it('has a saloon and a van of the same topology, low in triangles, facing out', () => {
    const a = carForm({ belt: 0.57, cab: [-0.31, 0.2], roof: [-0.22, 0.07] });
    const b = carForm({ belt: 0.41, cab: [-0.49, 0.34], roof: [-0.49, 0.3] });
    expect(a.positions.length).toBe(b.positions.length);
    expect(a.positions.length / 9).toBeLessThanOrEqual(80);
    // every face's normal points away from the car's axis (or up), so back faces cull
    for (let t = 0; t < a.positions.length / 9; t++) {
      const n = a.normals.slice(9 * t, 9 * t + 3);
      const cx = (a.positions[9 * t] + a.positions[9 * t + 3] + a.positions[9 * t + 6]) / 3;
      const cy = (a.positions[9 * t + 1] + a.positions[9 * t + 4] + a.positions[9 * t + 7]) / 3;
      expect(n[0] * cx + n[1] * cy + Math.max(n[2], 0)).toBeGreaterThan(-1e-6);
    }
    for (const v of Object.values(VAN_MIX)) expect(v >= 0 && v <= 1).toBe(true);
  });
});
