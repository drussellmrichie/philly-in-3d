import { WebMercatorViewport } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';
import { isLabel, isTraffic, ripplesShow } from '../src/scene/keep_still';
import { skylineView } from '../src/view';

const view = (v: object, width = 1920, height = 1080) => new WebMercatorViewport({ longitude: -75.16, latitude: 39.95, zoom: 12, pitch: 0, bearing: 0, ...v, width, height });

describe('the kept still scene', () => {
  it('draws again the traffic and the labels, and nothing else', () => {
    for (const id of ['traffic-ship', 'traffic-train', 'traffic-road', 'traffic-warm']) expect(isTraffic(id)).toBe(true);
    for (const id of ['landmark-labels', 'project-labels', 'street-labels']) expect(isLabel(id)).toBe(true);
    for (const id of ['buildings#12', 'water', 'street-parked-cars-solid', 'trees-near', 'shadows#3', 'markings']) expect(isTraffic(id) || isLabel(id)).toBe(false);
  });
  it('knows when the water is near enough for ripples (look/water.ts)', () => {
    expect(ripplesShow(view({ zoom: 12 }), 1)).toBe(false);          // 14 m a pixel
    expect(ripplesShow(view({ zoom: 16 }), 1)).toBe(true);           // under a metre
    expect(ripplesShow(view({ ...skylineView(1920) }), 1)).toBe(true);
    // a sharper screen has them from further out
    expect(ripplesShow(view({ zoom: 14 }), 1)).toBe(false);
    expect(ripplesShow(view({ zoom: 14 }), 3)).toBe(true);
  });
});
