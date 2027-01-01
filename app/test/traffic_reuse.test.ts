/** Traffic and boxes kept from frame to frame give what working them out afresh gives. */
import { readFileSync } from 'node:fs';
import { WebMercatorViewport } from '@deck.gl/core';
import { afterEach, describe, expect, it } from 'vitest';
import { hash01, placeTraffic, prepareTraffic, trafficGround, type TrafficData, type TrafficView } from '../src/scene/traffic';
import { TrafficBuffers } from '../src/scene/trafficBoxes';
import { boxCorners, squareBox } from '../src/scene/view_boxes';

const data = JSON.parse(readFileSync(new URL('../public/scene/traffic.json', import.meta.url), 'utf8')) as TrafficData;
const views: TrafficView[] = Array.from({ length: 24 }, (_, i) => {
  const x = (hash01(i, 1) - 0.5) * 16000, y = (hash01(i, 2) - 0.5) * 16000, w = 300 + hash01(i, 3) * 9000;
  return { bounds: [x - w, y - w, x + w, y + w], center: [x, y], metresPerPixel: 0.2 + hash01(i, 4) * 3 };
});
const hilly = (cls: string, _r: unknown, s: number, x: number, y: number) => (cls.length + s * 0.01 + x * 0.003 - y * 0.002);
afterEach(() => { trafficGround.at = null; });

describe('traffic kept from frame to frame', () => {
  const t = prepareTraffic(data);
  // the camera moving with the clock stopped, the clock moving, a change of year, and of the ground
  const frames = [...views.map(v => [2026, 0, v] as const), ...views.map((v, i) => [2026, i * 0.7, v] as const), ...views.map((v, i) => [i % 3 ? 2026 : 1950, 40, v] as const)];
  for (const ground of [false, true]) it(`is what a fresh page places, ${ground ? 'on the terrain' : 'on the flat scene'}`, () => {
    trafficGround.at = ground ? hilly : null;
    let seen = 0;
    for (const [year, seconds, view] of frames) {
      const a = placeTraffic(t, year, seconds, view);
      expect(a).toEqual(placeTraffic(prepareTraffic(data), year, seconds, view));
      seen += a.objects;
    }
    expect(seen).toBeGreaterThan(1000);
  });

  it('hands back the same boxes while the clock stands, and the buffers then upload nothing', () => {
    const a = placeTraffic(t, 2026, 5, views[0]), b = placeTraffic(t, 2026, 5, views[0]), c = placeTraffic(t, 2026, 6, views[0]);
    expect(a.road.length).toBeGreaterThan(0);
    expect(b.road.every((p, i) => p === a.road[i])).toBe(true);
    const buffers = new TrafficBuffers(16), first = buffers.fill(a.road);
    expect(buffers.fill(b.road)).toBe(first);
    const next = buffers.fill(c.road);
    expect(next).not.toBe(first);
    expect(next.attributes.getPosition.value[0]).toBe(Math.fround(c.road[0].x));
    expect(buffers.fill(a.road.slice(1))).not.toBe(next);
  });
});

describe('box corners', () => {
  it('are deck.gl\'s own, whatever the camera', () => {
    const origin: [number, number, number] = [-75.16, 39.95, 0], tile = {};
    for (const zoom of [10, 13.3, 17.6]) {
      const v = new WebMercatorViewport({ longitude: -75.2, latitude: 39.99, zoom, pitch: 50, bearing: 20, width: 800, height: 600 });
      const box = squareBox(tile, -3, 7, 250), at = boxCorners(box, origin, v);
      expect(squareBox(tile, -3, 7, 250)).toBe(box);
      let i = 0;
      for (const x of [box[0], box[2]]) for (const y of [box[1], box[3]]) {
        const p = v.projectPosition(v.addMetersToLngLat(origin, [x, y, 31]));
        expect([at[i], at[i + 1], 31 * at[i + 2]]).toEqual(p);
        i += 3;
      }
    }
  });
});
