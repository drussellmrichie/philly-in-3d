import { WebMercatorViewport } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';
import { earthUrl, truePlace } from '../src/hud/earth';

const o = [-75.16, 39.9526], M = 111_319.49, mLon = M * Math.cos(o[1] * Math.PI / 180);
const parts = (u: string) => u.split('@')[1].split(',').map(parseFloat);

describe('the Google Earth link (hud/earth.ts)', () => {
  it('has the form Earth writes itself', () => {
    expect(earthUrl({ longitude: o[0], latitude: o[1], zoom: 16, pitch: 45, bearing: -30 }, 900, 12.34, o))
      .toMatch(/^https:\/\/earth\.google\.com\/web\/@39\.952600,-75\.160000,12\.3a,[\d.]+d,36\.87y,330h,45t,0r$/);
  });
  it('stands as far off as the map\'s camera, at any window height', () => {
    for (const height of [600, 1080]) {
      const v = { longitude: o[0], latitude: o[1], zoom: 15.3, pitch: 50, bearing: 20 };
      const vp = new WebMercatorViewport({ ...v, width: 1000, height });
      const s = vp.getDistanceScales().unitsPerMeter, c = vp.cameraPosition, t = vp.projectPosition([o[0], o[1], 0]);
      const far = Math.hypot((c[0] - t[0]) / s[0], (c[1] - t[1]) / s[1], (c[2] - t[2]) / s[2]);
      expect(Math.abs(parts(earthUrl(v, height, 0, o))[3] / far - 1)).toBeLessThan(0.005);
    }
  });
  it('gives the true place of what deck.gl draws at the middle, to a metre, across the city', () => {
    for (const [x, y] of [[0, 0], [14000, 14000], [-9000, -9000]]) {
      const vp = new WebMercatorViewport({ longitude: o[0], latitude: o[1], zoom: 12, width: 100, height: 100 });
      const { unitsPerMeter: u, unitsPerMeter2: w } = vp.getDistanceScales(o) as unknown as { unitsPerMeter: number[]; unitsPerMeter2: number[] };
      const c = vp.projectFlat(o as [number, number]);
      const [lon, lat] = truePlace(...vp.unprojectFlat([c[0] + x * (u[0] + w[0] * y), c[1] + y * (u[1] + w[1] * y)]) as [number, number], o);
      expect(Math.hypot((lon - o[0]) * mLon - x, (lat - o[1]) * M - y)).toBeLessThan(1);
    }
  });
});
