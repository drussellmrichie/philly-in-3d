import { describe, expect, it } from 'vitest';
import { cardOpacity } from '../src/time';

describe('cardOpacity', () => {
  it('fades in and out over the given seconds', () => {
    expect(cardOpacity(0, 0, 10, 1)).toBe(0);
    expect(cardOpacity(0.5, 0, 10, 1)).toBeCloseTo(0.5);
    expect(cardOpacity(5, 0, 10, 1)).toBe(1);
    expect(cardOpacity(9.5, 0, 10, 1)).toBeCloseTo(0.5);
  });
});
