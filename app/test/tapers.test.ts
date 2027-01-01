import { describe, expect, it } from 'vitest';
import { meetEnds, meetProfileEnds, taperProfiles, withoutTapers, withTapers } from '../src/scene/tapers';
import type { LayerData } from '../src/load';
import { applyProfiles } from '../src/scene/terrain';

/** Two roads end to end along x: the first 20 m wide, the second 10 m wide from x = 100. */
const roads = (tapers: number[][]): LayerData => ({ count: 2, meta: { tapers }, arrays: {
  positions: Float32Array.from([0, 0, 100, 0, 100, 0, 200, 0]), startIndices: Uint32Array.from([0, 2, 4]),
  width: Float32Array.from([20, 10]), walk: Float32Array.from([4, 2]), start: Float32Array.from([1900, 1950]), end: Float32Array.from([9999, 9999]),
  cls: Uint8Array.from([2, 3]),
} }) as unknown as LayerData;

describe('withTapers', () => {
  /** The outer edge of a strip at its two ends, x and y: half its width out from its line, square to it. */
  const outer = (d: LayerData, i: number, side: number) => {
    const p = d.arrays.positions as Float32Array, s = (d.arrays.startIndices as Uint32Array)[i], h = (d.arrays.width as Float32Array)[i] / 2;
    const [ax, ay, bx, by] = p.subarray(s * 2, s * 2 + 4), L = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / L * h * side, ny = (bx - ax) / L * h * side;
    return [ax + nx, ay + ny, bx + nx, by + ny];
  };
  it('eases the wide road into the narrow one along a straight edge, after the last road', () => {
    const d = withTapers(roads([[1, 0, 25, 10, 10, 4]]));
    expect(d.count).toBe(2 + 2);
    expect([...(d.arrays.width as Float32Array)]).toEqual([20, 10, 5.5, 5.5]);
    for (const [i, side] of [[2, 1], [3, -1]]) {
      const [ax, ay, , by] = outer(d, i, side);
      expect(ax).toBeCloseTo(100); expect(ay * side).toBeCloseTo(10); expect(by * side).toBeCloseTo(4.9, 1);        // the wide road's edge, then just inside the narrow one's
    }
    expect((d.arrays.start as Float32Array)[3]).toBe(1950); expect((d.arrays.cls as Uint8Array)[3]).toBe(3);
    expect((d.arrays.walk as Float32Array)[3]).toBe(2);
    expect(d.arrays.start.length).toBe(d.count);
  });
  it('widens only the side the wide road is on', () => {
    const d = withTapers(roads([[1, 0, 25, 15, 5, 4]]));
    expect(d.count).toBe(3);
    expect(outer(d, 2, 1)[0]).toBeCloseTo(100); expect(outer(d, 2, 1)[1]).toBeCloseTo(15);
  });
  it('runs back from a road\'s last end', () => {
    const d = withTapers(roads([[0, 1, 25, 12, 12, 4]])), s = (d.arrays.startIndices as Uint32Array)[2], p = d.arrays.positions as Float32Array;
    expect(p[s * 2]).toBeGreaterThan(100); expect(p[s * 2 + 2]).toBe(75);
  });
  it('leaves a layer without runs as it is', () => { const d = roads([]); expect(withTapers(d)).toBe(d); });
});

describe('meetEnds', () => {
  const r = { ...roads([]), meta: { closes: [[1, 0, 2], [0, 1, 1.5]] } } as unknown as LayerData;
  it('draws a road on past its end, along itself, and leaves the loaded roads alone', () => {
    expect([...(meetEnds(r).arrays.positions as Float32Array)]).toEqual([0, 0, 101.5, 0, 98, 0, 200, 0]);
    expect((r.arrays.positions as Float32Array)[2]).toBe(100);
  });
  it('moves a profile\'s end with its road\'s, but not a profile that stops short of it', () => {
    const p = { count: 2, meta: {}, arrays: { positions: Float32Array.from([100, 0, 200, 0, 120, 0, 200, 0]), startIndices: Uint32Array.from([0, 2, 4]),
      src: Uint32Array.from([1, 1]), which: Uint8Array.from([0, 0]) } } as unknown as LayerData;
    expect([...(meetProfileEnds(r, p).arrays.positions as Float32Array)]).toEqual([98, 0, 200, 0, 120, 0, 200, 0]);
  });
  it('leaves roads without such ends as they are', () => { const d = roads([]); expect(meetEnds(d)).toBe(d); });
});

describe('taperProfiles', () => {
  /** The narrow road on a bridge: 12 m up at the joint, 20 m at 110, level from there; the wide road has no heights of its own. */
  const prof = (z: number[]): LayerData => ({ count: 1, meta: {}, arrays: {
    positions: Float32Array.from([100, 0, 110, 0, 200, 0]), startIndices: Uint32Array.from([0, 3]), tgz: Float32Array.from(z), tgo: Float32Array.from([2, 4, 4]),
    src: Uint32Array.from([1]), which: Uint8Array.from([0]), from: Float32Array.from([-1e4]), until: Float32Array.from([1e4]),
  } }) as unknown as LayerData;
  const zs = (d: LayerData, i: number) => { const s = d.arrays.startIndices as Uint32Array; return [...(d.arrays.tgz as Float32Array).subarray(s[i], s[i + 1])]; };
  it('gives a strip on a bridge the bridge\'s heights, not the ground\'s', () => {
    const r = roads([[1, 0, 25, 10, 10, 4]]), d = applyProfiles(withTapers(r), taperProfiles(r, prof([12, 20, 20])), 0);
    expect(d.count).toBe(4);
    for (const i of [2, 3]) expect(zs(d, i)).toEqual([12, 12, 20, 20]);     // it starts a little before the joint
    expect(withoutTapers(d, r).count).toBe(2);
  });
  it('measures from the end the strip leaves', () => {
    const r = roads([[1, 1, 25, 10, 5, 4]]), d = applyProfiles(withTapers(r), taperProfiles(r, prof([12, 20, 30])), 0), z = zs(d, 2);
    expect(z[0]).toBeCloseTo(30); expect(z[z.length - 1]).toBeCloseTo(20 + 10 * 65 / 90, 4);
  });
  it('never mixes a tunnel\'s stored height, or a draped one, with a real one', () => {
    const r = roads([[1, 0, 25, 10, 10, 4]]);
    for (const c of [-19990, -9999]) for (const z of zs(applyProfiles(withTapers(r), taperProfiles(r, prof([12, c, c])), 0), 2)) expect([12, c]).toContain(z);
  });
  it('leaves a strip on a street without heights on the ground', () => {
    const r = roads([[0, 1, 25, 12, 12, 4]]), p = prof([12, 20, 20]);
    expect(taperProfiles(r, p)).toBe(p); expect(zs(applyProfiles(withTapers(r), p, 0), 2).every(z => z === -9999)).toBe(true);
  });
});
