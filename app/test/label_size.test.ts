import { describe, expect, it } from 'vitest';
import { WebMercatorViewport } from '@deck.gl/core';
import { pickLabels, type ScreenLabel } from '../src/scene/layers';

/** How much a name's size is scaled in a view (what pickLabels divides its size by), and the size held on screen. */
type View = { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number };
const at = (lon: number, lat: number, z: number): ScreenLabel => ({ id: 'x', text: 'x', position: [lon, lat, z], style: 'landmark' });
const viewport = (v: View) => new WebMercatorViewport({ ...v, width: 1536, height: 735, position: [0, 0, 20] } as never);
const scale = (v: View, l: ScreenLabel) => { const vp = viewport(v), [s] = pickLabels([l], v.zoom, p => vp.project(p) as [number, number]); return { r: s.px! / s.size!, px: s.px! }; };
/** The same by the 100 m square alone. */
const by100 = (v: View, l: ScreenLabel) => {
  const vp = viewport(v), [lon, lat, z] = l.position, k = Math.cos(lat * Math.PI / 180), o = vp.project([lon, lat, z]);
  const e = vp.project([lon + 100 / (111_320 * k), lat, z]), n = vp.project([lon, lat + 100 / 111_320, z]), a = e[0] - o[0], b = e[1] - o[1], c = n[0] - o[0], d = n[1] - o[1];
  const s = a * a + b * b + c * c + d * d, det = a * d - b * c;
  return Math.sqrt((s + Math.sqrt(Math.max(0, s * s - 4 * det * det))) / 2) / 100 / (512 * 2 ** v.zoom / (40_075_016.7 * k));
};
const PSFS = at(-75.16032, 39.95142, 170), HALL = at(-75.1636, 39.9526, 187), MARKET: View = { longitude: -75.16, latitude: 39.9515, zoom: 20, pitch: 105, bearing: 280 };
const sized = (l: ScreenLabel, r: number) => { const px = Math.round(Math.min(22, Math.max(16, 20 * r))); return { px, size: Math.round(Math.min(22, Math.max(16, 20 * r)) / r) }; };

describe('a landmark name\'s size (scene/layers.ts, shrinkAt)', () => {
  it('is not thrown off beside a tower, looking up', () => {
    expect(by100(MARKET, PSFS)).toBeGreaterThan(2);
    const { r } = scale(MARKET, PSFS); expect(r).toBeGreaterThan(0.45); expect(r).toBeLessThan(0.75);
  });
  it('is as it was out to zoom 18', () => {
    for (const zoom of [11, 13.9, 15.3, 16.5, 17.9, 18]) for (const pitch of [0, 46, 74]) {
      const v = { ...MARKET, zoom, pitch }, vp = viewport(v), [s] = pickLabels([HALL], zoom, p => vp.project(p) as [number, number]);
      expect({ px: s.px, size: s.size }).toEqual(sized(HALL, by100(v, HALL)));
    }
  });
  it('does not jump as the zoom crosses 18', () => {
    for (const pitch of [46, 75]) for (let z = 17.5; z < 20.5; z += 0.05) {
      const a = scale({ ...MARKET, latitude: 39.9482, longitude: -75.16446, bearing: 16.8, zoom: z, pitch }, HALL), b = scale({ ...MARKET, latitude: 39.9482, longitude: -75.16446, bearing: 16.8, zoom: z + 0.05, pitch }, HALL);
      expect(Math.abs(a.px - b.px)).toBeLessThanOrEqual(1); expect(Math.abs(a.r / b.r - 1)).toBeLessThan(0.12);
    }
  });
});
