import { describe, expect, it } from 'vitest';
import { WebMercatorViewport } from '@deck.gl/core';
import { dragged, groundAhead, LookUpController, tiltLimit, UP_PITCH } from '../src/look_up';
import { eyeDistance, type ViewState } from '../src/view';
import { parseView } from '../src/url_state';

const v: ViewState = { longitude: -75.164, latitude: 39.948, zoom: 20, pitch: 100, bearing: 0 };
/** The controller's map state for a view, as deck.gl makes it on an event. */
const stateOf = (view: ViewState) => {
  const c = new LookUpController({ timeline: {}, eventManager: {}, makeViewport: (p: object) => new WebMercatorViewport(p), onViewStateChange: () => {}, onStateChange: () => {} } as never) as unknown as { ControllerState: new (o: object) => any };
  return new c.ControllerState({ ...view, width: 1600, height: 900, maxZoom: 22, makeViewport: (p: object) => new WebMercatorViewport(p) });
};
const metres = (a: { longitude: number; latitude: number }, b: { longitude: number; latitude: number }) =>
  Math.hypot((a.longitude - b.longitude) * 111_320 * Math.cos(v.latitude * Math.PI / 180), (a.latitude - b.latitude) * 111_320);

describe('looking up from close to the ground (look_up.ts)', () => {
  it('opens the tilt only close in, a little at a time', () => {
    expect([12, 17, 18.5, 20, 22].map(z => tiltLimit(z, 75))).toEqual([75, 75, 92.5, 110, 110]);
  });
  it('lets a link look up close to the ground, and not from afar', () => {
    expect(parseView('-75.16,39.95,20,105,0')!.pitch).toBe(105);
    expect(parseView('-75.16,39.95,20,150,0')!.pitch).toBe(UP_PITCH);
    expect(parseView('-75.16,39.95,14,105,0')!.pitch).toBe(75);
  });
  it('moves the map by the drag, wherever the pointer is, the sky too', () => {
    const at = (y: number) => stateOf(v).panStart({ pos: [800, y] }).pan({ pos: [800, y + 50] }).getViewportProps();
    expect(at(50).latitude).toBeCloseTo(at(800).latitude, 9);
    expect(at(50).latitude).toBeGreaterThan(v.latitude);            // dragged down the frame: ahead, which is north
    expect(metres(at(50), v)).toBeLessThan(20);
    expect(metres(dragged([v.longitude, v.latitude], 100, 0, v), v)).toBeCloseTo(100 * 40_075_016.7 * Math.cos(v.latitude * Math.PI / 180) / (512 * 2 ** 20), 1);
  });
  it('zooms toward the middle, and brings the camera back down on the way out', () => {
    const p = stateOf(v).zoom({ pos: [800, 40], scale: 0.125 }).getViewportProps();
    expect([p.zoom, p.pitch, p.longitude, p.latitude]).toEqual([17, tiltLimit(17), v.longitude, v.latitude]);
  });
  it('leaves an ordinary view to deck.gl: the ground under the pointer stays under it', () => {
    const low = { ...v, pitch: 60 }, p = stateOf(low).panStart({ pos: [700, 500] }).pan({ pos: [760, 560] }).getViewportProps();
    const a = new WebMercatorViewport({ ...low, width: 1600, height: 900 }).unproject([700, 500]), b = new WebMercatorViewport({ ...p, width: 1600, height: 900 }).unproject([760, 560]);
    expect(b[0]).toBeCloseTo(a[0], 7); expect(b[1]).toBeCloseTo(a[1], 7);
  });
  it('counts the ground ahead as in view, from the camera on', () => {
    const d = eyeDistance(v, 900), [l, r, eye] = groundAhead(v, d, 16 / 9), m = (p: number[]) => (p[1] - v.latitude) * 111_320;
    expect(m(eye)).toBeCloseTo(-d * Math.sin(100 * Math.PI / 180), 3); expect(m(l) - m(eye)).toBeCloseTo(3000, 3); expect(l[0]).toBeLessThan(r[0]);
  });
});
