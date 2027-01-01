import { describe, expect, it } from 'vitest';
import { waterFilterValues } from '../src/scene/layers';

describe('waterFilterValues', () => {
  const start = new Float32Array([1600, 1918, 1918]);
  const end = new Float32Array([1918, 1960, 9999]);
  const f = waterFilterValues(start, end, 1.5);
  it('shows water present at the scene start from the first frame', () => {
    expect(f[0]).toBeLessThan(-1000);
  });
  it('keeps a replaced state until its successor has faded in', () => {
    expect(f[1]).toBeCloseTo(1921, 5);   // 1918 + 2 x 1.5
    expect(f[2]).toBeCloseTo(1918, 5);
    expect(f[3]).toBeCloseTo(1963, 5);
  });
  it('leaves standing water open-ended', () => {
    expect(f[5]).toBeCloseTo(9999, 5);
  });
});
