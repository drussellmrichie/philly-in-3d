import { describe, expect, it } from 'vitest';
import { GOV_CEILING_MS, GOV_FAST_FOR_MS, GOV_MIN_RATIO, GOV_SLOW_FOR_MS, GOV_START_MS, GOV_STEP, ResolutionGovernor } from '../src/scene/governor';

/** Frames every `dt` ms costing `cost` ms, from `t0` for `ms`; returns the time after the last. */
function run(g: ResolutionGovernor, t0: number, ms: number, dt: number, cost: number): number {
  let t = t0;
  for (; t < t0 + ms; t += dt) g.frame(t, cost);
  return t;
}

describe('resolution governor', () => {
  it('steps down after three seconds over budget, to the floor and no further', () => {
    const g = new ResolutionGovernor(true, 1, () => {});
    g.start(0);
    let t = run(g, GOV_START_MS, GOV_SLOW_FOR_MS + 200, 33, 40);
    expect(g.ratio).toBe(1 - GOV_STEP);
    t = run(g, t, 20000, 33, 40);
    expect(g.ratio).toBe(GOV_MIN_RATIO);
  });
  it('does nothing while frames are within budget, or when off', () => {
    const g = new ResolutionGovernor(true, 1.5, () => {});
    g.start(0);
    run(g, GOV_START_MS, 30000, 33, 20);
    expect(g.ratio).toBe(1.5);
    const off = new ResolutionGovernor(false, 1.5, () => {});
    off.start(0);
    run(off, GOV_START_MS, 30000, 33, 80);
    expect(off.ratio).toBe(1.5);
  });
  it('steps back up after twenty cheap seconds, but not soon to a ratio found too slow', () => {
    const g = new ResolutionGovernor(true, 2, () => {});
    g.start(0);
    let t = run(g, GOV_START_MS, GOV_SLOW_FOR_MS + 200, 33, 40);
    t = run(g, t + 1100, GOV_SLOW_FOR_MS + 200, 33, 40);
    expect(g.ratio).toBe(1.5);
    const slowAt = t;
    t = run(g, t + 1100, GOV_FAST_FOR_MS + 1000, 33, 10);
    expect(g.ratio).toBe(1.5);    // 1.75 was found too slow under a minute ago
    t = run(g, t, slowAt + GOV_CEILING_MS - t + GOV_FAST_FOR_MS, 33, 10);
    expect(g.ratio).toBe(1.75);   // once that has passed, one step up
    run(g, t, 2 * GOV_FAST_FOR_MS + 2000, 33, 10);
    expect(g.ratio).toBe(2);
  });
  it('a pause starts the count again', () => {
    const g = new ResolutionGovernor(true, 1, () => {});
    g.start(0);
    let t = GOV_START_MS;
    for (let k = 0; k < 10; k++) t = run(g, t + 1000, 2000, 33, 40);   // two seconds slow, then a pause, again and again
    expect(g.ratio).toBe(1);
  });
});
