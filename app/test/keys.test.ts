import { describe, expect, it } from 'vitest';
import { FAST, isMapKey, PAN_PX_S, pushed, pushOf, TURN_DEG_S, ZOOM_S } from '../src/hud/keys';
const v = { longitude: -75.16, latitude: 39.95, zoom: 15, bearing: 0, pitch: 50, maxPitch: 80 };
const go = (keys: string[], view = v, ms = 100, shift = false) => pushed(view, pushOf(keys, shift), ms);
describe('the map by keyboard', () => {
  it('moves by W, A, S, and D, up the screen whatever way the view is turned', () => {
    expect(go(['KeyW']).latitude).toBeGreaterThan(v.latitude);
    expect(go(['KeyA']).longitude).toBeLessThan(v.longitude);
    const e = go(['KeyW'], { ...v, bearing: 90 });
    expect(e.longitude).toBeGreaterThan(v.longitude); expect(e.latitude).toBeCloseTo(v.latitude, 9);
    expect(go(['KeyD'], { ...v, bearing: 90 }).latitude).toBeLessThan(v.latitude);
    expect([e.bearing, e.pitch]).toEqual([90, 50]);
  });
  it('looks round by the arrows, without moving', () => {
    const l = go(['ArrowLeft', 'ArrowUp']);
    expect(l.bearing).toBeCloseTo(-TURN_DEG_S / 10); expect(l.pitch).toBeGreaterThan(50);
    expect([l.longitude, l.latitude]).toEqual([v.longitude, v.latitude]);
  });
  it('moves faster with Shift, a diagonal too', () => {
    const d = (shift: boolean, ...k: string[]) => { const g = go(k, v, 100, shift); return Math.hypot((g.longitude - v.longitude) * Math.cos(v.latitude * Math.PI / 180), g.latitude - v.latitude); };
    expect(d(true, 'KeyW') / d(false, 'KeyW')).toBeCloseTo(FAST); expect(d(true, 'KeyW', 'KeyD')).toBeCloseTo(d(true, 'KeyW'));
  });
  it('zooms by the up and down arrows with Shift, within the limits, and still turns by the other two', () => {
    const z = go(['ArrowUp'], v, 100, true);
    expect(z.zoom).toBeCloseTo(v.zoom + ZOOM_S / 10); expect([z.latitude, z.pitch]).toEqual([v.latitude, v.pitch]);
    expect(go(['ArrowDown'], v, 100, true).zoom).toBeLessThan(v.zoom);
    expect(go(['ArrowUp'], { ...v, maxZoom: 16 } as typeof v, 5000, true).zoom).toBe(16);
    expect(go(['ArrowLeft'], v, 100, true)).toEqual(go(['ArrowLeft'])); expect(go(['ArrowUp']).zoom).toBe(v.zoom);
  });
  it('keeps the tilt between straight down and its limit, and the turn within half a circle', () => {
    expect(go(['ArrowUp'], v, 5000).pitch).toBe(80); expect(go(['ArrowDown'], v, 5000).pitch).toBe(0);
    expect(go(['ArrowRight'], { ...v, bearing: 178 }).bearing).toBeCloseTo(178 + TURN_DEG_S / 10 - 360);
  });
  it('takes two keys together: no faster on a diagonal, still with opposites', () => {
    const p = pushOf(['KeyW', 'KeyD'], false);
    expect(Math.hypot(p.right, p.ahead)).toBeCloseTo(1);
    expect(pushOf(['KeyA', 'KeyD'], false)).toEqual({ right: 0, ahead: 0, turn: 0, tilt: 0, zoom: 0 });
    expect(PAN_PX_S).toBeGreaterThan(0);
  });
  it('leaves other keys alone', () => { expect(isMapKey('KeyQ')).toBe(false); expect(isMapKey('Equal')).toBe(false); });
});
