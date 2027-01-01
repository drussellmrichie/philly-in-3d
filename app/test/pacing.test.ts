import { describe, expect, it } from 'vitest';
import { FramePacer, PACE_WINDOW, RefreshMeter } from '../src/scene/pacing';

/** Drive a pacer at 60 Hz refreshes for `n` refreshes; `cost(k)` is how many refreshes a drawn frame occupies
 *  (1: it fits in one; 2: the next refresh comes late, a whole refresh later). Returns the drawn times. */
function run(p: FramePacer, n: number, cost: () => number, t0 = 0): number[] {
  const drawn: number[] = [];
  let t = t0;
  for (let k = 0; k < n; k++) {
    if (p.allow(t)) { p.drew(t); drawn.push(t); t += cost() * 16.7; }
    else t += 16.7;
  }
  return drawn;
}

describe('FramePacer', () => {
  it('never holds a frame when off', () => {
    const p = new FramePacer('off');
    const d = run(p, 100, () => 2);
    expect(d.length).toBe(100);
    expect(p.capped).toBe(false);
  });

  it('caps at 30 when the frames miss refreshes, and the intervals are then even', () => {
    const p = new FramePacer('auto');
    let k = 0;
    // alternately one and two refreshes: 25 ms on average, the uneven 16.7 / 33 pattern
    const d = run(p, 200, () => (k++ % 2 ? 2 : 1));
    expect(p.capped).toBe(true);
    const late = d.slice(-20);
    const iv = late.slice(1).map((t, i) => t - late[i]);
    for (const x of iv) expect(x).toBeGreaterThan(30);
  });

  it('uncaps once each drawn frame is done within a refresh', () => {
    const p = new FramePacer('30');
    const q = new FramePacer('auto');
    // a forced cap stays
    run(p, 200, () => 1);
    expect(p.capped).toBe(true);
    // the rule: cap on slow frames, then lift it on fast ones
    let slow = true;
    run(q, 100, () => (slow ? 2 : 1));
    // slow frames of exactly two refreshes give a mean of 33 ms: capped
    expect(q.capped).toBe(true);
    slow = false;
    run(q, 4 * PACE_WINDOW + 10, () => 1, 10_000);
    expect(q.capped).toBe(false);
  });

  it('starts its count again after a pause', () => {
    const p = new FramePacer('auto');
    run(p, PACE_WINDOW - 2, () => 2);
    // a pause, then fast frames: the slow ones before the pause do not count
    run(p, PACE_WINDOW, () => 1, 5_000);
    expect(p.capped).toBe(false);
  });
});

describe('FramePacer, dated by the refresh', () => {
  it('capped, a draw whose calls end late in its refresh still lets the refresh two on draw', () => {
    const p = new FramePacer('30');
    const drawn: number[] = [];
    for (let k = 0; k < 60; k++) {
      const t = k * 16.7;
      if (p.allow(t)) { p.drew(t + 14); drawn.push(t); }   // the draw calls end 14 ms into the refresh
    }
    const iv = drawn.slice(1).map((t, i) => t - drawn[i]);
    for (const x of iv) expect(x).toBeCloseTo(33.4, 1);
  });
});

describe('RefreshMeter', () => {
  it('reads the refresh from the waits after a refresh with no draw', () => {
    const m = new RefreshMeter(); let t = 0;
    expect(m.ms).toBeCloseTo(16.67, 1);
    // a 50 Hz screen, capped: a drawn frame, then a refresh skipped; some drawn frames hold the next refresh back
    for (let i = 0; i < 400; i++) { const drew = i % 2 === 1; m.tick(t += drew ? 20 : i % 6 === 0 ? 40 : 20, drew); }
    expect(m.ms).toBeCloseTo(20, 5);
  });
  it('keeps 60 Hz where every refresh draws, however slowly', () => {
    const m = new RefreshMeter(); let t = 0;
    for (let i = 0; i < 400; i++) m.tick(t += 33.4, true);
    expect(m.ms).toBeCloseTo(16.67, 1);
  });
  it('holds the refresh after a drawn frame whose script ran past it, by the refresh\'s own time', () => {
    // refreshes 16.7 ms apart; each drawn frame's script takes 26 ms, so the next refresh's script begins 26 ms after the last began
    const by = (clock: boolean): number[] => {
      const p = new FramePacer('30'), drawn: number[] = []; let script = 0;
      for (let k = 0; k < 12; k++) { const frame = k * 16.7, now = Math.max(frame, script); if (p.allow(now, clock ? frame : now)) { p.drew(); drawn.push(k); script = now + 26; } }
      return drawn;
    };
    expect(by(false).some((k, i, a) => i > 0 && k - a[i - 1] === 1)).toBe(true);    // by the script's clock, two frames one refresh apart
    expect(by(true)).toEqual([0, 2, 4, 6, 8, 10]);
  });
});
