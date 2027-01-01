import { describe, expect, it } from 'vitest';
import { postsOf, SPACING_M, type MarkingArrays } from '../src/scene/bike_posts';

const m = (style: number[], start = [2009, 2009]): MarkingArrays => ({ count: 2, arrays: {
  style, start, end: [9999, 9999], startIndices: [0, 3, 5], positions: [0, 0, 30, 0, 50, 0, 0, 10, 50, 10],
} });

describe('bike lane posts (bike_posts.ts)', () => {
  it('stand along the buffers only, at each style\'s spacing', () => {
    const posts = postsOf(m([4, 1]), 2026);
    expect(posts).toHaveLength(11);
    for (let i = 1; i < posts.length; i++) expect(posts[i][0] - posts[i - 1][0]).toBeCloseTo(SPACING_M[4]);
    expect(posts[0][0]).toBeCloseTo(50 - posts[10][0]);          // the row is centred
    expect(postsOf(m([1, 23]), 2026)).toHaveLength(6);
  });
  it('stand only in the buffer\'s years', () => {
    expect(postsOf(m([4, 23], [2030, 2030]), 2026)).toHaveLength(0);
  });
});
