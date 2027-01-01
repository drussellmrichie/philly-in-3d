import { describe, expect, it } from 'vitest';
import { MotionLite, MOTION_FADE_IN_MS, MOTION_FADE_OUT_MS, MOTION_SETTLE_MS, MovingScale, MOVING_RETRY_MS, MOVING_RUN, MOVING_SCALES, viewShiftPx, type MotionView } from '../src/scene/motion';

const V: MotionView = { longitude: -75.16, latitude: 39.95, zoom: 15, pitch: 50, bearing: 10 };
const SIZE: [number, number] = [1920, 1080];

/** Feed the camera one view per 16 ms frame from `t0`, for `ms`; returns the time after. */
function run(m: MotionLite, t0: number, ms: number, view: (t: number) => MotionView): number {
  let t = t0;
  for (; t < t0 + ms; t += 16) m.update(t, view(t), SIZE);
  return t;
}

describe('viewShiftPx', () => {
  it('is zero for the same view and grows with each kind of motion', () => {
    expect(viewShiftPx(V, V, SIZE)).toBe(0);
    expect(viewShiftPx(V, { ...V, zoom: V.zoom + 0.1 }, SIZE)).toBeGreaterThan(50);
    expect(viewShiftPx(V, { ...V, bearing: V.bearing + 1 }, SIZE)).toBeGreaterThan(10);
    expect(viewShiftPx(V, { ...V, pitch: V.pitch + 1 }, SIZE)).toBeGreaterThan(10);
    // 100 m east is 100 m over the metres per CSS px at the zoom
    const cos = Math.cos((V.latitude * Math.PI) / 180);
    const dLon = 100 / (111_319.49 * cos);
    expect(viewShiftPx(V, { ...V, longitude: V.longitude + dLon }, SIZE)).toBeCloseTo(100 / ((40075016.7 * cos) / (512 * 2 ** 15)), 3);
  });

  it('takes the short way round for a turn across north', () => {
    expect(viewShiftPx({ ...V, bearing: 359 }, { ...V, bearing: 1 }, SIZE)).toBeCloseTo(viewShiftPx(V, { ...V, bearing: V.bearing + 2 }, SIZE), 6);
  });
});

describe('MotionLite', () => {
  it('stays at full strength while the camera is still', () => {
    const m = new MotionLite(true);
    run(m, 0, 2000, () => V);
    expect(m.fade).toBe(1);
    expect(m.fading).toBe(false);
  });

  it('fades out while the camera moves and back in once it has settled', () => {
    const m = new MotionLite(true);
    let t = run(m, 0, 100, () => V);
    t = run(m, t, MOTION_FADE_OUT_MS + 50, s => ({ ...V, longitude: V.longitude + s * 1e-6 }));
    expect(m.fade).toBe(0);
    const stop = t, at = { ...V, longitude: V.longitude + t * 1e-6 };
    t = run(m, t, MOTION_SETTLE_MS - 40, () => at);
    expect(m.fade).toBe(0);   // still settling
    t = run(m, t, 40 + MOTION_FADE_IN_MS + 50, () => at);
    expect(m.fade).toBe(1);
    expect(t - stop).toBeGreaterThan(MOTION_SETTLE_MS);
  });

  it('does nothing when switched off (?motionlite=0)', () => {
    const m = new MotionLite(false);
    run(m, 0, 1000, s => ({ ...V, zoom: V.zoom + s * 1e-3 }));
    expect(m.fade).toBe(1);
    expect(m.fading).toBe(false);
  });

  it('a long gap between frames does not jump the fade', () => {
    const m = new MotionLite(true);
    m.update(0, V, SIZE);
    m.update(2000, { ...V, zoom: V.zoom + 1 }, SIZE);
    expect(m.fade).toBeCloseTo(1 - 100 / MOTION_FADE_OUT_MS, 6);
  });
});

describe('MovingScale', () => {
  const go = (m: MovingScale, t: number, gap: number, n: number, moving = true): number => { for (let i = 0; i < n; i++) m.frame(t += gap, moving); return t; };
  it('steps down while frames run over, to the last share, and keeps it for the next movement', () => {
    const m = new MovingScale(true);
    let t = go(m, 0, 45, MOVING_RUN + 1); expect(m.scale).toBe(MOVING_SCALES[1]);
    t = go(m, t, 45, MOVING_RUN * 5); expect(m.scale).toBe(MOVING_SCALES[2]);
    t = go(m, t, 16, 20, false); go(m, t, 33, 30); expect(m.scale).toBe(MOVING_SCALES[2]);
  });
  it('tries one step sharper after a while, at the start of a movement', () => {
    const m = new MovingScale(true);
    let t = go(m, 0, 45, MOVING_RUN + 1);
    t = go(m, t, 16, 2, false); go(m, t + MOVING_RETRY_MS, 16, 1); expect(m.scale).toBe(MOVING_SCALES[0]);
  });
  it('leaves a page that keeps up alone, and a single stall', () => {
    const m = new MovingScale(true);
    let t = go(m, 0, 33.3, 200); t = go(m, t, 900, 1); go(m, t, 33.3, 40); expect(m.scale).toBe(MOVING_SCALES[0]);
  });
  it('judges against two refreshes where they are longer than the bar (a 50 Hz screen)', () => {
    const at50 = new MovingScale(true); let t = 0;
    for (let i = 0; i < 200; i++) at50.frame(t += 40, true, 20);       // every frame two refreshes: on time
    expect(at50.scale).toBe(MOVING_SCALES[0]);
    for (let i = 0; i < 40; i++) at50.frame(t += i % 2 ? 60 : 40, true, 20);   // half of them miss one
    expect(at50.scale).not.toBe(MOVING_SCALES[0]);
    const at60 = new MovingScale(true); t = 0;
    for (let i = 0; i < 40; i++) at60.frame(t += 40, true, 16.7);      // 40 ms at 60 Hz is over
    expect(at60.scale).not.toBe(MOVING_SCALES[0]);
  });
  it('does nothing when off, and holds a fixed share', () => {
    const m = new MovingScale(false); go(m, 0, 60, 200); expect(m.scale).toBe(MOVING_SCALES[0]);
    expect(new MovingScale(true, 0.7).scale).toBe(0.7);
  });
});
