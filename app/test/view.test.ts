import { describe, expect, it } from 'vitest';
import { CameraFloor, eyeDistance, farOf, groundRadius, MAX_ZOOM, meanGround, type ViewState } from '../src/view';

const v: ViewState = { longitude: -75.16, latitude: 39.95, zoom: 22, pitch: 75, bearing: 0 };
const flat = () => 0, none = () => -Infinity;

describe('the camera close to the ground (view.ts)', () => {
  it('stands 19 m from its target at the closest, as the comments say', () => {
    expect(eyeDistance({ ...v, zoom: MAX_ZOOM }, 900)).toBeCloseTo(19.3, 0);
    expect(eyeDistance({ ...v, zoom: 20 }, 900) / eyeDistance({ ...v, zoom: 22 }, 900)).toBeCloseTo(4);
  });
  it('averages the ground widely from afar, and close by when close', () => {
    expect([groundRadius(12, 300), groundRadius(18, 300), groundRadius(20, 300)]).toEqual([300, 300, 75]);
  });
  it('takes the mean of the ground around the target', () => {
    expect(meanGround(() => 12.34, 75)).toBe(12.3);
    expect(meanGround(dx => dx, 75)).toBeCloseTo(0);
    let far = 0; meanGround((dx, dy) => { far = Math.max(far, Math.abs(dx), Math.abs(dy)); return 0; }, 75); expect(far).toBe(75);
  });
  it('leaves a camera over open, level ground where it is', () => {
    expect(new CameraFloor().step(v, 0, 900, 0, true, flat, none)).toBe(0);
  });
  it('lifts a camera out of a slope behind it, and over a roof, reading both where the camera stands', () => {
    const d = eyeDistance(v, 900), up = d * Math.cos(75 * Math.PI / 180), back = d * Math.sin(75 * Math.PI / 180), at: number[][] = [];
    expect(new CameraFloor().step(v, 0, 900, 0, true, (x, y) => { at.push([x, y]); return 20; }, none)).toBeCloseTo(20 + 1.7 - up);
    expect(at[0][0]).toBeCloseTo(0); expect(at[0][1]).toBeCloseTo(-back);          // facing north, it stands to the south
    expect(new CameraFloor().step({ ...v, bearing: 90 }, 0, 900, 0, true, flat, x => (Math.abs(x + back) < 0.01 ? 12 : -Infinity))).toBeCloseTo(12 + 3 - up);
  });
  it('climbs and sinks over several frames, and then is still', () => {
    const f = new CameraFloor(), roof = () => 12;
    f.step(v, 0, 900, 0, true, flat, none);
    const first = f.step(v, 0, 900, 33, false, flat, roof);
    expect(first).toBeGreaterThan(0); expect(first).toBeLessThan(10); expect(f.moving).toBe(true);
    let last = first;
    for (let t = 66; t < 1500; t += 33) { const n = f.step(v, 0, 900, t, false, flat, roof); expect(n).toBeGreaterThanOrEqual(last); last = n; }
    expect(last).toBeCloseTo(15 - eyeDistance(v, 900) * Math.cos(75 * Math.PI / 180)); expect(f.moving).toBe(false);
  });
  it('asks for no roof from high over the city', () => {
    new CameraFloor().step({ ...v, zoom: 12 }, 0, 900, 0, true, flat, () => { throw new Error('asked'); });
  });
  it('draws a close view to the skyline, and leaves a far one to deck.gl', () => {
    expect(farOf(v, 0, 900)! * eyeDistance(v, 900) / 1.5).toBeCloseTo(9000);
    expect(farOf({ ...v, zoom: 14 }, 0, 900)).toBeUndefined();
  });
});
