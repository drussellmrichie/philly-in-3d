import { describe, expect, it } from 'vitest';
import { bedWidth, railFilterValues, railTracks, trackCode } from '../src/scene/look/rails';
import { RAIL_TRACK } from '../src/scene/palette';

/** Paths as one Float32Array of XY and their start indices. */
function paths(...ps: [number, number][][]): { pos: Float32Array; starts: Uint32Array } {
  const starts = [0];
  const xy: number[] = [];
  for (const p of ps) { for (const [x, y] of p) xy.push(x, y); starts.push(starts[starts.length - 1] + p.length); }
  return { pos: Float32Array.from(xy), starts: Uint32Array.from(starts) };
}

describe('track count (look/rails.ts railTracks, # heuristic)', () => {
  it('a line alone stands for the default two tracks', () => {
    const { pos, starts } = paths([[0, 0], [200, 0]]);
    expect([...railTracks(pos, starts, 1)]).toEqual([RAIL_TRACK.defaultTracks]);
  });

  it('two lines 4 m apart and parallel are one track each', () => {
    const { pos, starts } = paths([[0, 0], [200, 0]], [[0, 4], [100, 4.2], [200, 4]]);
    expect([...railTracks(pos, starts, 2)]).toEqual([1, 1]);
  });

  it('the same track drawn twice (tile edges) is not a neighbour', () => {
    const { pos, starts } = paths([[0, 0], [200, 0]], [[0, 0.3], [200, 0.3]]);
    expect([...railTracks(pos, starts, 2)]).toEqual([2, 2]);
  });

  it('a line crossing at an angle, or one far off, is not a neighbour', () => {
    const { pos, starts } = paths([[0, 0], [200, 0]], [[100, -100], [104, 100]], [[0, 30], [200, 30]]);
    expect([...railTracks(pos, starts, 3)]).toEqual([2, 2, 2]);
  });

  it('a line paralleled for under half its length keeps two tracks', () => {
    const { pos, starts } = paths([[0, 0], [400, 0]], [[0, 4], [100, 4]]);
    expect(railTracks(pos, starts, 2)[0]).toBe(2);
  });
});

describe('rail filter values', () => {
  it('carry each path\'s years, the distance along it, and its code at every vertex', () => {
    const { pos, starts } = paths([[0, 0], [3, 4], [3, 10]], [[0, 0], [1, 0]]);
    const v = railFilterValues(pos, starts, 2, [1850, 9999, 1900, 1950], [trackCode(2, false), trackCode(1, true)]);
    expect([...v.slice(0, 12)]).toEqual([1850, 9999, 0, 2, 1850, 9999, 5, 2, 1850, 9999, 11, 2]);
    expect([...v.slice(12)]).toEqual([1900, 1950, 0, 5, 1900, 1950, 1, 5]);
  });

  it('codes decode as the shader does: tracks, then transit gauge (+4), then no shoulder (+8)', () => {
    for (const tracks of [1, 2]) for (const transit of [false, true]) for (const sh of [false, true]) {
      const code = trackCode(tracks, transit, sh) + 0.5;
      const yard = code >= 8 ? 1 : 0, tr = code - 8 * yard >= 4 ? 1 : 0;
      expect([Math.floor(code - 8 * yard - 4 * tr), tr === 1, yard === 0]).toEqual([tracks, transit, sh]);
    }
  });
});

describe('bed width', () => {
  it('holds every tie of every track and the shoulders', () => {
    const T = RAIL_TRACK;
    expect(bedWidth(1)).toBeCloseTo(T.tieLengthM + 2 * T.shoulderM);
    expect(bedWidth(2)).toBeCloseTo(T.trackCentresM + T.tieLengthM + 2 * T.shoulderM);
    expect(bedWidth(1, false)).toBeCloseTo(T.tieLengthM);
    // two tracks' rails at the transit gauge lie inside the ties
    expect(T.trackCentresM / 2 + T.gaugeTransitM / 2 + T.headM + T.footM / 2).toBeLessThan(bedWidth(2) / 2);
  });
});
