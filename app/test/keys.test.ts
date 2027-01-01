import { describe, expect, it } from 'vitest';
import { CEILING_M, EYE_M, FAST, isMapKey, PAN_PX_S, pushed, pushOf, TURN_DEG_S, ZOOM_S } from '../src/hud/keys';
import { tilt } from '../src/look_up';
import { eyeDistance } from '../src/view';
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
    expect(pushOf(['KeyA', 'KeyD'], false)).toEqual({ right: 0, ahead: 0, turn: 0, tilt: 0, zoom: 0, rise: 0 });
    expect(PAN_PX_S).toBeGreaterThan(0);
  });
  /** The camera's own place: metres east and north of v's target, and its height over the ground looked at. */
  const eye = (g: { longitude: number; latitude: number; zoom: number; pitch?: number; bearing?: number }) => {
    const d = eyeDistance(g, 900), p = (g.pitch ?? 0) * Math.PI / 180, b = (g.bearing ?? 0) * Math.PI / 180, back = d * Math.sin(p);
    return [(g.longitude - v.longitude) * 111_320 * Math.cos(v.latitude * Math.PI / 180) - back * Math.sin(b), (g.latitude - v.latitude) * 111_320 - back * Math.cos(b), d * Math.cos(p)];
  };
  tilt.base = 75;   // the public page's limit from afar; the full edition's is less
  it('lowers the camera by Q and raises it by E, over the same spot and looking the same way', () => {
    for (const bearing of [0, 130]) for (const pitch of [0, 50, 74]) {
      const at = { ...v, bearing, pitch }, [x, y, h] = eye(at), up = go(['KeyE'], at), down = go(['KeyQ'], at);
      expect(eye(up)[2]).toBeGreaterThan(h * 1.1); expect(eye(down)[2]).toBeLessThan(h * 0.9);
      for (const g of [up, down]) { expect(Math.hypot(eye(g)[0] - x, eye(g)[1] - y)).toBeLessThan(h * 0.002); expect(g.pitch).toBeCloseTo(pitch); expect(g.bearing).toBeCloseTo(bearing); }
    }
    expect(go(['KeyQ', 'KeyE'])).toEqual(go([]));
  });
  it('tips a camera that looks up down to the city as it rises, with no jump', () => {
    let g = { ...v, zoom: 20, pitch: 105, maxPitch: 110 } as typeof v, last = eye(g);
    for (let i = 0; i < 200; i++) { const n = { ...g, ...go(['KeyE'], g, 16) }, e = eye(n); expect(n.pitch).toBeLessThanOrEqual(g.pitch + 1e-9); expect(g.pitch - n.pitch).toBeLessThan(2);
      expect(Math.hypot(e[0] - last[0], e[1] - last[1])).toBeLessThan(2); expect(e[2]).toBeGreaterThan(last[2]); g = n; last = e; }
    expect(g.pitch).toBeLessThanOrEqual(75);
  });
  it('stops at eye height, at the closest zoom, and over the whole city', () => {
    const long = (k: string, at: typeof v) => { let g = { ...at, maxZoom: 22 }; for (let i = 0; i < 200; i++) g = { ...g, ...go([k], g) }; return g; };
    expect(eye(long('KeyE', v))[2]).toBeCloseTo(CEILING_M, -1); expect(long('KeyQ', v).zoom).toBeCloseTo(22);
    expect(eye(long('KeyQ', { ...v, pitch: 88, zoom: 19.9, maxPitch: 110 }))[2]).toBeCloseTo(EYE_M, 1);
  });
  it('leaves other keys alone', () => { expect(isMapKey('KeyR')).toBe(false); expect(isMapKey('Equal')).toBe(false); });
});
