import { describe, expect, it } from 'vitest';
import { samplesFor } from '../src/scene/own_edges';

describe('samplesFor', () => {
  const card = [8, 4, 2];
  it('takes the fewest at or over the ones wanted', () => { expect(samplesFor(4, card)).toBe(4); expect(samplesFor(3, card)).toBe(4); expect(samplesFor(2, [8, 4])).toBe(4); });
  it('takes none for none, and the most there are when more are wanted', () => { expect(samplesFor(0, card)).toBe(0); expect(samplesFor(1, card)).toBe(0); expect(samplesFor(16, card)).toBe(8); expect(samplesFor(4, [])).toBe(0); });
});
