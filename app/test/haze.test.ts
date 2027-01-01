import { MapView } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';
import { HAZE_HORIZON_FAR, HAZE_LAND_M, hazeHorizonFar } from '../src/scene/palette';

const view = (zoom: number, pitch: number) =>
  new MapView({ id: 'm' }).makeViewport({ width: 1280, height: 720, viewState: { longitude: -75.2, latitude: 39.95, zoom, pitch, bearing: 0 } })! as unknown as
    { height: number; metersPerPixel: number; cameraPosition: number[]; viewProjectionMatrix: number[]; projectPosition(p: number[]): number[] };

describe('the depth at which the haze is full', () => {
  it('is a distance on the ground from a low camera', () => {
    const v = view(17.2, 84), far = hazeHorizonFar(v);
    expect(far).toBeGreaterThan(HAZE_HORIZON_FAR * 2);
    // the depth the shaders see (clip w) at the view's centre is 1.5 screen heights, so a screen height is height * metersPerPixel
    const p = v.projectPosition([-75.2, 39.95, 0]), m = v.viewProjectionMatrix;
    expect(m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]).toBeCloseTo(1.5, 2);
    expect(far * v.height * v.metersPerPixel).toBeCloseTo(HAZE_LAND_M, 0);
  });
  it('is HAZE_HORIZON_FAR screen heights from high up', () => {
    expect(hazeHorizonFar(view(11, 60))).toBe(HAZE_HORIZON_FAR);
  });
});
